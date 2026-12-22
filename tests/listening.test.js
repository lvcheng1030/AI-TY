/**
 * tests/listening.test.js —— 第三关「最后一拍」听点状态机单测（Node，无 DOM / 无 AudioContext）。
 *
 * 用真实 content/scene3.json 做 fixture，接上 session / tasks / listening 三个模块，
 * 用假的 session 时钟 + 手动的 update(dt) 推进（除终章 playOutro 的 Promise 外不用真定时器）。
 *
 * 重要约定（见 implementation/core-runtime.md §2.1）：
 *   - tasks.isDone() 不认 listening 发出的占位 reach（listen_echo / listen_wind /
 *     listen_beat / write_last_page）；权威完成信号是 TASK_DONE 事件、
 *     session.getStats().tasksDone、listening.getStampProgress()。
 *   - Node 里 voice 未 init ⇒ voice.isSpeaking() 恒 false ⇒ 语音门直接放行（静音也能通）。
 *     唯一的例外是最后一条「语音占用排队」用例：它用假 speechSynthesis + 假 fetch
 *     初始化真 voice 模块（仍然没有 AudioContext），验证 queued → 语音毕 → fx。
 *
 * 运行：node --test tests/listening.test.js（也进了 npm test 的显式清单）
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { bus } from '../src/core/bus.js';
import { EVENTS, INTENTS } from '../src/core/contracts.js';
import * as scene from '../src/world/scene.js';
import * as player from '../src/world/player.js';
import * as session from '../src/game/session.js';
import * as tasks from '../src/game/tasks.js';
import * as listening from '../src/game/listening.js';
import * as voice from '../src/speech/voice.js';
import * as audio from '../src/audio/engine.js';

const SCENE3 = JSON.parse(readFileSync(new URL('../content/scene3.json', import.meta.url), 'utf8'));
const LINES = JSON.parse(readFileSync(new URL('../content/lines.json', import.meta.url), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));

/* ------------------------------ 测试夹具 ------------------------------ */

let fakeNow = 1000;
/** 玩家位置 + 本帧速度（listening 的 wind 站定判定读 p.speed）。 */
let world = { x: 0, z: 0, heading: 0, speed: 0 };
let rec = null;
let active = false;

function record() {
  rec = {
    seq: 0, events: [], done: [], speak: [], starts: [], ended: [],
    ends: [], intents: [], assists: [], probes: [], canes: []
  };
  const push = (kind, payload) => { rec.events.push({ seq: ++rec.seq, kind, payload }); };
  bus.on(EVENTS.TASK_DONE, (p) => { rec.done.push(p.taskId); push('task:done', p); });
  bus.on(EVENTS.SPEAK, (p) => { rec.speak.push(p.lineId); push('speak', p); });
  bus.on(EVENTS.SPEAK_STARTED, (p) => { rec.starts.push(p.lineId); push('speak:started', p); });
  bus.on(EVENTS.SPEAK_ENDED, (p) => { rec.ended.push(p.lineId); push('speak:ended', p); });
  bus.on(EVENTS.SESSION_END, (p) => { rec.ends.push(p); push('session:end', p); });
  bus.on(EVENTS.INTENT, (p) => { rec.intents.push(p); push('intent', p); });
  bus.on(EVENTS.ASSIST, (p) => { rec.assists.push(p); });
  bus.on(EVENTS.CANE_REQUEST, (p) => { rec.canes.push(p); });
  bus.on(EVENTS.CANE_PROBE, (p) => { rec.probes.push(p); });
}

function teardown() {
  try { listening.dispose(); } catch (_) {}
  try { tasks.dispose(); } catch (_) {}
  try { session.dispose(); } catch (_) {}
  bus.clearAll();
  scene.reset();
  try { session.__setClock(null); } catch (_) {}
  active = false;
  rec = null;
}

/** 用真实 scene3（或其修改副本）重建整套模块状态，并开始一局。 */
function setup(sceneJson = SCENE3) {
  teardown();
  scene.load(clone(sceneJson));
  session.init();
  tasks.init();
  listening.init();

  record();
  fakeNow = 1000;
  world = { x: 0, z: 0, heading: 0, speed: 0 };
  session.__setClock(() => fakeNow);
  session.start();               // → SESSION_START → tasks/listening reset
  player.teleport(0, 0, 0);      // 回到 start（0,0）
  bus.emit(EVENTS.PLAYER_MOVED, { ...world, surface: 'tactile' });
  active = true;
}

afterEach(() => { teardown(); });

/** 传送到 (x,z,heading)，并像下一帧 player.update 那样广播一次 PLAYER_MOVED。 */
function teleport(x, z, heading = 0) {
  world = { x, z, heading, speed: 0 };
  player.teleport(x, z, heading);
  bus.emit(EVENTS.PLAYER_MOVED, { ...world, surface: player.getState().surface });
}

/** 手动推进 ms：每步先走 session 的假时钟，再发 PLAYER_MOVED + listening.update(1/60)。 */
function tick(ms, over = null) {
  if (over) world = { ...world, ...over };
  const steps = Math.max(1, Math.round(ms / (1000 / 60)));
  const stepMs = ms / steps;
  for (let i = 0; i < steps; i++) {
    fakeNow += stepMs;
    const p = { x: world.x, z: world.z, heading: world.heading, speed: world.speed };
    bus.emit(EVENTS.PLAYER_MOVED, { ...p, surface: 'tactile' });
    listening.update(stepMs / 1000, p);
  }
}

function readSign() {
  bus.emit(EVENTS.INTENT, {
    name: INTENTS.READ_SIGN,
    confidence: 0.99,
    utterance: '帮我读一下前方告示牌',
    source: 'button'
  });
}

function cane(heading = world.heading) {
  bus.emit(EVENTS.CANE_REQUEST, { x: world.x, z: world.z, heading, source: 'keyboard' });
}

function dBg() { return listening.debugState(); }
function stampById(id) { return dBg().stamps.find((s) => s.id === id); }
function count(list, value) { return list.filter((x) => x === value).length; }

/** 让 Node 的 fetch 相对路径失败 → story.playOutro 的 Promise 落定（静音兜底）。 */
async function flush() {
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
}

/* ------------------------- 快捷流程：拿到三枚听印 ------------------------- */

function earnEcho() {
  teleport(0, -42, 0);
  tick(120);
  readSign();
  tick(60);
  cane();
  tick(7000);
}

function earnWind() {
  teleport(-29.5, -56, 0);
  tick(120);
  readSign();
  tick(9300); // 站定 1.0s + fx 8.0s
}

function earnBeat() {
  teleport(-40, -56, 0);
  tick(120);
  readSign();
  tick(300);   // 语音毕（Node 静音）→ 自动起拍点
  tick(7000);  // fx 6.8s → armed
  assert.equal(stampById('beat').phase, 'armed', 'earnBeat: 拍点后应 armed');
  cane();
  tick(700);   // answer 0.5s → grant
}

function earnAll() {
  earnEcho();
  earnWind();
  earnBeat();
}

/* ============================== 用例 ============================== */

test('01 纯函数：inZone 圆心/边界/外侧、isFacing 180° 恒真与 60° 朝向门、missingStampIds 顺序', () => {
  const zone = { pos: [0, -42], radius: 5 };
  assert.equal(listening.inZone({ x: 0, z: -42 }, zone), true, '圆心');
  assert.equal(listening.inZone({ x: 5, z: -42 }, zone), true, '边界含在内');
  assert.equal(listening.inZone({ x: 5.0001, z: -42 }, zone), false, '边界外');
  assert.equal(listening.inZone({ x: 0, z: -42 }, { pos: [0, -42], radius: 0 }), true, '半径 0 的圆心');
  assert.equal(listening.inZone(null, zone), false);
  assert.equal(listening.inZone({ x: NaN, z: -42 }, zone), false);
  assert.equal(listening.inZone({ x: 0, z: -42 }, null), false);

  const trig180 = { target: [0, -54.25], halfAngleDeg: 180 };
  assert.equal(listening.isFacing({ x: 0, z: -42 }, 0, trig180), true, '180°: 面向礼堂');
  assert.equal(listening.isFacing({ x: 0, z: -42 }, 180, trig180), true, '180°: 背对也为真');
  assert.equal(listening.isFacing({ x: 0, z: -42 }, 123.4, trig180), true, '180°: 任意朝向');
  assert.equal(listening.isFacing({ x: 0, z: -42 }, 0, undefined), true, '缺 trigger → 不设朝向门');

  const trig60 = { target: [0, -54.25], halfAngleDeg: 60 };
  assert.equal(listening.isFacing({ x: 0, z: -42 }, 0, trig60), true, '60°: heading 0 面向礼堂');
  assert.equal(listening.isFacing({ x: 0, z: -42 }, 180, trig60), false, '60°: heading 180 背对');
  assert.equal(listening.isFacing({ x: 0, z: -42 }, 90, trig60), false, '60°: heading 90 侧对');

  const stamps = SCENE3.listening.stamps;
  assert.deepEqual(stamps.map((s) => s.id), ['echo', 'wind', 'beat']);
  assert.deepEqual(listening.missingStampIds(stamps, new Set(['echo', 'beat'])), ['wind']);
  assert.deepEqual(listening.missingStampIds(stamps, ['wind']), ['echo', 'beat']);
  assert.deepEqual(listening.missingStampIds(stamps, new Set()), ['echo', 'wind', 'beat']);
  assert.deepEqual(listening.missingStampIds(stamps, new Set(['echo', 'wind', 'beat'])), []);
});

test('02 voiceLineIds：19 条全在 lines.json，且排除 greenFx / recordFx / outro', () => {
  setup();
  const ids = listening.voiceLineIds();
  assert.equal(ids.length, 19, 'listening voiceLineIds 应为 19 条（去重后）');
  for (const id of ids) assert.ok(Object.hasOwn(LINES, id), `voiceLineIds 含非台词 id: ${id}`);
  for (const bad of ['crossing_green', 'record_click', 'sipailou_last_beat']) {
    assert.equal(ids.includes(bad), false, `${bad} 不是台词，不应进 voiceLineIds`);
  }
  for (const want of ['L_S3_ZONE_HALL', 'L_TASK_ECHO', 'L_S3_WEST_MISSING', 'L_S3_MISS_ECHO', 'L_S3_RECORD', 'L_S3_DONT_KNOCK', 'L_S3_WEST_GO']) {
    assert.ok(ids.includes(want), `voiceLineIds 应含 ${want}`);
  }
  assert.equal(new Set(ids).size, ids.length, 'voiceLineIds 无重复');
  assert.deepEqual(listening.getStampProgress(), { done: 0, total: 3, ids: [], missing: ['echo', 'wind', 'beat'] });
});

test('03 echo 正常：读牌→敲杖→6.8s fx→listen_echo 恰好 1 次；TASK_DONE 先于 SPEAK；进度与 session 一致', () => {
  setup();
  teleport(0, -42, 0);
  tick(150);
  assert.ok(rec.speak.includes('L_S3_ZONE_HALL'), '首入听点区应播 zone 提示');
  readSign();
  assert.equal(stampById('echo').read, true, '读 sign_hall 后 read=true');
  assert.equal(rec.speak[rec.speak.length - 1], 'L_S3_HALL', '读牌先播牌文（tasks 发 priority 2）');
  assert.equal(count(rec.done, 'listen_echo'), 0, '读牌本身不盖章');

  cane();
  assert.equal(stampById('echo').phase, 'fx', '敲杖后进入 fx');
  tick(3000);
  assert.equal(count(rec.done, 'listen_echo'), 0, '6.8s 未到不应盖章');
  tick(3900);
  assert.equal(count(rec.done, 'listen_echo'), 1, '6.9s 后 listen_echo 恰好 1 次');
  assert.equal(stampById('echo').got, true);

  // 事件序：TASK_DONE(seq) < SPEAK L_TASK_ECHO(seq)
  const doneEv = rec.events.find((e) => e.kind === 'task:done' && e.payload.taskId === 'listen_echo');
  const speakEv = rec.events.find((e) => e.kind === 'speak' && e.payload.lineId === 'L_TASK_ECHO');
  assert.ok(doneEv && speakEv, '应有 TASK_DONE 与 SPEAK L_TASK_ECHO');
  assert.ok(doneEv.seq < speakEv.seq, 'TASK_DONE 必须在 SPEAK 之前（screens 读 getStampProgress 才拿到新值）');

  assert.deepEqual(listening.getStampProgress(), { done: 1, total: 3, ids: ['echo'], missing: ['wind', 'beat'] });
  assert.equal(session.getStats().tasksDone, 1, 'session.tasksDone = 1');
  assert.equal(session.isRunning(), true);
  // core-runtime §2.1：tasks.isDone 不认 listening 的占位任务 —— 不能拿它做断言
  assert.equal(tasks.isDone('listen_echo'), false, 'tasks.isDone 不认 listening 占位任务（已知限制）');
  assert.equal(dBg().liveFx, 0, 'Node 无 audio → 不应建立声源');
  assert.equal(audio.isReady(), false, 'Node 下 audio 未就绪');
});

test('04 echo 负向：未读敲 / 区外读+敲 / fx 中连敲 / 完成后重读重敲 都只盖 0 或 1 枚', () => {
  // A) 没读就敲
  setup();
  teleport(0, -42, 0);
  tick(100);
  cane();
  tick(7000);
  assert.equal(count(rec.done, 'listen_echo'), 0, '未读牌敲杖不盖章');
  assert.equal(stampById('echo').phase, 'idle');

  // B) 能读到 sign_hall（3.6m）但在 echo 听点区外（7.03m > 5m）
  setup();
  teleport(7, -42.6, 0);
  tick(100);
  assert.equal(scene.nearestSign(world, 4)?.id, 'sign_hall', '测试点应仍能读到 sign_hall');
  readSign();
  assert.equal(stampById('echo').read, true, '区外也能读牌（read=true）');
  tick(200);
  cane();
  tick(7000);
  assert.equal(count(rec.done, 'listen_echo'), 0, '区外读+敲不盖章');
  assert.equal(stampById('echo').phase, 'idle');

  // C) fx 中连敲 + 完成后重读重敲（防连击 / once-guard）
  setup();
  teleport(0, -42, 0);
  tick(120);
  readSign();
  tick(60);
  cane();
  tick(1000);
  cane();
  tick(1000);
  cane();
  assert.equal(stampById('echo').phase, 'fx', '连敲不能重置/重入 fx');
  tick(5000); // 累计 > 6.8s → 盖章
  assert.equal(count(rec.done, 'listen_echo'), 1, '连敲后仍只 1 次');
  readSign();
  cane();
  tick(1500);
  assert.equal(count(rec.done, 'listen_echo'), 1, '完成后重读重敲不重复盖章');
  assert.equal(session.getStats().tasksDone, 1);
});

test('05 echo 朝向 60° fixture：背对敲→立即 retry 不盖章；面向后敲→6.8s 盖章', () => {
  const mod = clone(SCENE3);
  mod.listening.stamps[0].trigger.halfAngleDeg = 60;
  setup(mod);

  teleport(0, -42, 180);
  tick(120);
  readSign();
  tick(60);
  assert.equal(stampById('echo').read, true);
  cane(180);
  assert.equal(stampById('echo').phase, 'idle', '背对礼堂敲杖不得进入 fx');
  assert.equal(count(rec.speak, 'L_S3_HINT_ECHO'), 1, '朝向失败应立即播 retry 提示');
  assert.equal(count(rec.done, 'listen_echo'), 0);

  world = { ...world, heading: 0 };
  cane(0);
  assert.equal(stampById('echo').phase, 'fx', '面向礼堂（heading=0）敲杖进入 fx');
  tick(7000);
  assert.equal(count(rec.done, 'listen_echo'), 1, '面向后正常盖章');
});

test('06 wind 站定：1.0s 阈值、走动清零、0.9s 不盖章、8s fx 后 listen_wind 恰好 1 次', () => {
  setup();
  teleport(-29.5, -56, 0);
  tick(120);
  assert.ok(rec.speak.includes('L_S3_ZONE_PINE'), '首入六朝松听点区应播 zone 提示');
  readSign();
  tick(500, { speed: 0 });
  assert.ok(stampById('wind').hold > 0.3 && stampById('wind').hold < 0.8, '静止 0.5s → hold≈0.5');
  assert.equal(stampById('wind').phase, 'idle');

  tick(300, { speed: 1.2 }); // 走动 → hold 归零
  assert.equal(stampById('wind').hold, 0, '走 0.3s → hold 归零');
  assert.equal(stampById('wind').phase, 'idle');

  tick(900, { speed: 0 });
  assert.equal(stampById('wind').phase, 'idle', '重新站定 0.9s 还不能盖章');
  tick(150, { speed: 0 });
  assert.equal(stampById('wind').phase, 'fx', '站定满 1.0s → 起 8s 风声 fx');

  tick(4000);
  assert.equal(count(rec.done, 'listen_wind'), 0, 'fx 未满 8s 不盖章');
  tick(4100);
  assert.equal(count(rec.done, 'listen_wind'), 1, 'fx 到点 → listen_wind 恰好 1 次');
  assert.equal(count(rec.speak, 'L_TASK_WIND'), 1);
  assert.equal(listening.getStampProgress().done, 1);
});

test('07 wind 敲树/撞树：CANE_PROBE / PLAYER_BLOCKED pine → 立即 DONT_KNOCK + hold 清零 + 2.5s 去抖；其它障碍无效', () => {
  // A) CANE_PROBE pine
  setup();
  teleport(-29.5, -56, 0);
  tick(120);
  readSign();
  tick(500, { speed: 0 });
  assert.ok(stampById('wind').hold >= 0.4, '先累计一点 hold');
  bus.emit(EVENTS.CANE_PROBE, { obstacleId: 'pine', hit: true });
  assert.equal(count(rec.speak, 'L_S3_DONT_KNOCK'), 1, '敲到 pine 立刻播 L_S3_DONT_KNOCK');
  assert.equal(stampById('wind').hold, 0, '敲 pine → hold 清零');
  tick(300);
  bus.emit(EVENTS.CANE_PROBE, { obstacleId: 'pine', hit: true });
  assert.equal(count(rec.speak, 'L_S3_DONT_KNOCK'), 1, '2.5s 内重复敲 pine 去抖，不重复播');
  assert.equal(stampById('wind').phase, 'idle');
  tick(900, { speed: 0 });
  assert.equal(stampById('wind').phase, 'idle', '被敲醒后 0.9s 不盖章');
  tick(150, { speed: 0 });
  assert.equal(stampById('wind').phase, 'fx');
  tick(8100);
  assert.equal(count(rec.done, 'listen_wind'), 1);

  // B) PLAYER_BLOCKED pine + 其它障碍 / 未读 不触发
  setup();
  teleport(-29.4, -56, 0);
  tick(120);
  bus.emit(EVENTS.CANE_PROBE, { obstacleId: 'pine' });
  assert.equal(count(rec.speak, 'L_S3_DONT_KNOCK'), 0, '未读牌时敲 pine 不播提示');
  readSign();
  tick(500, { speed: 0 });
  bus.emit(EVENTS.CANE_PROBE, { obstacleId: 'hedge_e' });
  assert.equal(count(rec.speak, 'L_S3_DONT_KNOCK'), 0, '其它障碍不触发');
  assert.ok(stampById('wind').hold >= 0.4, '其它障碍不重置 hold');
  bus.emit(EVENTS.PLAYER_BLOCKED, { obstacleId: 'pine', x: -30, z: -57 });
  assert.equal(count(rec.speak, 'L_S3_DONT_KNOCK'), 1, '撞 pine 同样触发 DONT_KNOCK');
  assert.equal(stampById('wind').hold, 0, '撞 pine → hold 清零');
});

test('08 beat：读牌自动起拍；拍点中敲无效；fx 6.8s→armed→敲→0.5s→listen_beat 1 次 + allDone', () => {
  setup();
  teleport(-40, -56, 0);
  tick(120);
  assert.ok(rec.speak.includes('L_S3_ZONE_MEIAN'));
  readSign();
  tick(200);
  assert.equal(stampById('beat').phase, 'fx', '读牌+语音毕 → 自动进 fx（无需敲）');
  tick(2000);
  cane();
  tick(100);
  assert.equal(stampById('beat').phase, 'fx', '拍点中敲杖不改变 phase');
  assert.equal(count(rec.done, 'listen_beat'), 0, '拍点中敲杖不盖章');
  tick(4900); // 累计 ~7.2s → armed
  assert.equal(stampById('beat').phase, 'armed', 'fx 到点只进 armed，不自动盖章');
  assert.equal(count(rec.done, 'listen_beat'), 0, 'armed 未敲不得盖章');

  cane();
  assert.equal(stampById('beat').phase, 'answer', 'armed 后第一次敲 → answer');
  tick(300);
  assert.equal(stampById('beat').phase, 'answer', 'answer 0.5s 未到不盖章');
  assert.equal(count(rec.done, 'listen_beat'), 0);
  tick(350);
  assert.equal(stampById('beat').phase, 'done');
  assert.equal(count(rec.done, 'listen_beat'), 1, 'answer 0.5s 到点 → listen_beat 恰好 1 次');

  assert.equal(count(rec.speak, 'L_TASK_BEAT'), 1, '应播 L_TASK_BEAT');
  // 本用例只拿了 beat 一枚：还没齐三印 → 不播 allDone
  assert.equal(count(rec.speak, 'L_S3_ALL_STAMPS'), 0, '未齐三印不播 L_S3_ALL_STAMPS');
  const doneEv = rec.events.find((e) => e.kind === 'task:done' && e.payload.taskId === 'listen_beat');
  assert.ok(doneEv.seq < rec.events.find((e) => e.kind === 'speak' && e.payload.lineId === 'L_TASK_BEAT').seq,
    'TASK_DONE 先于 L_TASK_BEAT');
  assert.equal(dBg().allDoneSpoken, false, '只有 beat 一枚 → allDoneSpoken 仍 false');
  assert.deepEqual(listening.getStampProgress().ids, ['beat']);
});

test('09 beat 离区：armed 离区→idle；回区自动重播拍点（不用重读）；拍点结束仍须再敲一次', () => {
  setup();
  teleport(-40, -56, 0);
  tick(120);
  readSign();
  tick(300);
  tick(6900);
  assert.equal(stampById('beat').phase, 'armed');
  assert.equal(count(rec.done, 'listen_beat'), 0);

  teleport(-34, -56, 0); // 距 ( -40,-56 ) 6m > 4m，离开听点区（仍在盲道上）
  tick(200);
  assert.equal(stampById('beat').phase, 'idle', 'armed 离区 → 清回 idle');

  teleport(-40, -56, 0); // 回区，不重读
  tick(200);
  assert.equal(stampById('beat').phase, 'fx', '回区自动重播拍点（read 仍为 true，无需重读）');
  tick(7000);
  assert.equal(stampById('beat').phase, 'armed', '拍点结束只到 armed');
  assert.equal(count(rec.done, 'listen_beat'), 0, '不敲就不盖章');
  cane();
  tick(700);
  assert.equal(count(rec.done, 'listen_beat'), 1, '再敲一次才接上最后一拍');
});

test('10 缺印西门：只 echo+wind 时读 sign_west 只提示、不盖章、6s+ 不结算；三缺按 stamps 顺序提示', () => {
  setup();
  earnEcho();
  earnWind();
  assert.deepEqual(rec.done, ['listen_echo', 'listen_wind']);
  assert.equal(listening.getStampProgress().done, 2);

  teleport(-49, -56, 0);
  tick(120);
  assert.ok(rec.speak.includes('L_S3_ZONE_WEST'), '首入西门区应播 zone 提示');
  readSign();
  const wIdx = rec.speak.indexOf('L_S3_WEST');
  const missIdx = rec.speak.indexOf('L_S3_WEST_MISSING');
  const beatIdx = rec.speak.indexOf('L_S3_MISS_BEAT');
  assert.ok(wIdx >= 0, '读 sign_west 先播牌文 L_S3_WEST');
  assert.ok(missIdx > wIdx, '随后播 L_S3_WEST_MISSING');
  assert.ok(beatIdx > missIdx, '再播缺的那枚 L_S3_MISS_BEAT（按 stamps 顺序）');
  assert.equal(rec.speak.includes('L_S3_WEST_GO'), false, '缺印不得播 L_S3_WEST_GO');
  assert.equal(rec.speak.includes('L_S3_MISS_ECHO'), false, '已拿到 echo，不应提示缺 echo');
  assert.equal(rec.speak.includes('L_S3_MISS_WIND'), false, '已拿到 wind，不应提示缺 wind');
  assert.equal(stampById('beat').got, false);
  assert.equal(dBg().west, 'idle', '缺印 → west 阶段保持 idle');
  assert.equal(count(rec.done, 'write_last_page'), 0);
  assert.equal(session.isRunning(), true);

  tick(6500); // 超过 5s 自动结算上限，仍不得结算
  assert.equal(session.isRunning(), true, '缺印读西门 6.5s 后仍 running');
  assert.equal(rec.ends.length, 0, '不得发 session:end');
  assert.equal(count(rec.done, 'write_last_page'), 0, '不得发 write_last_page');
  assert.equal(listening.getStampProgress().done, 2);
  assert.equal(dBg().west, 'idle');

  // 三枚全缺时按 stamps 顺序提示（echo → wind → beat）
  setup();
  teleport(-49, -56, 0);
  tick(120);
  readSign();
  const order = rec.speak.filter((id) => id.startsWith('L_S3_MISS_'));
  assert.deepEqual(order, ['L_S3_MISS_ECHO', 'L_S3_MISS_WIND', 'L_S3_MISS_BEAT'], '缺印提示按 stamps 顺序');
  assert.equal(session.isRunning(), true);
});

test('11 三印 + 西门：补发 bypass_barrier → voice→green(3s)→outro→record→write_last_page→L_S3_RECORD→5s 后 5/5 结算（恰好一次）', async () => {
  setup();
  earnAll();
  assert.deepEqual(rec.done, ['listen_echo', 'listen_wind', 'listen_beat']);
  assert.equal(dBg().allDoneSpoken, true);
  assert.equal(count(rec.speak, 'L_S3_ALL_STAMPS'), 1, '三印齐 → 应播 L_S3_ALL_STAMPS 恰好 1 次');
  assert.ok(rec.speak.indexOf('L_TASK_BEAT') < rec.speak.indexOf('L_S3_ALL_STAMPS'),
    '顺序：最后一枚的 L_TASK_BEAT → L_S3_ALL_STAMPS');
  assert.equal(session.getStats().tasksDone, 3);
  // 无 audio 的静音路径：整个流程没有建立任何声源
  assert.equal(audio.isReady(), false);
  assert.equal(dBg().liveFx, 0);

  teleport(-49, -56, 0);
  tick(120);
  readSign();

  // 绕过围挡（没走 avoid 状态机）→ 读西门时补发一次 bypass_barrier + L_TASK_BARRIER
  assert.equal(count(rec.done, 'bypass_barrier'), 1, '应补发 bypass_barrier 1 次');
  assert.equal(count(rec.speak, 'L_TASK_BARRIER'), 1, '应播 L_TASK_BARRIER');
  assert.equal(count(rec.speak, 'L_S3_WEST_GO'), 1, '满印读西门应播 L_S3_WEST_GO 恰好 1 次');
  assert.ok(rec.speak.indexOf('L_S3_WEST_GO') > rec.speak.indexOf('L_S3_WEST'), '顺序：L_S3_WEST → L_S3_WEST_GO');
  assert.equal(dBg().west, 'voice', '读西门后进入 voice 阶段（等 L_S3_WEST 收尾）');
  assert.equal(count(rec.done, 'write_last_page'), 0, 'outro 之前不得发 write_last_page');
  assert.equal(session.isRunning(), true);

  tick(50);
  assert.equal(dBg().west, 'green', 'voice 空闲 → green（crossing_green 3s）');
  assert.equal(count(rec.done, 'write_last_page'), 0, 'green 阶段不结算');

  tick(3100);
  assert.equal(dBg().west, 'outro', 'green 3s 后 → story.playOutro（Node 下 fetch 失败会 resolve false）');
  assert.equal(count(rec.done, 'write_last_page'), 0, 'outro（剧情）期间不得发 write_last_page');
  await flush(); // 让 playOutro 的 Promise 落定 → west.phase='record'

  tick(60); // tickWest record → finishEnding
  assert.equal(dBg().west, 'done');
  assert.equal(count(rec.done, 'write_last_page'), 1, 'outro 之后才发 write_last_page 恰好 1 次');
  assert.equal(rec.speak[rec.speak.length - 1], 'L_S3_RECORD', 'finishEnding 先 TASK_DONE 后 SPEAK L_S3_RECORD');
  const writeEv = rec.events.find((e) => e.kind === 'task:done' && e.payload.taskId === 'write_last_page');
  const recEv = rec.events.find((e) => e.kind === 'speak' && e.payload.lineId === 'L_S3_RECORD');
  assert.ok(writeEv.seq < recEv.seq, 'TASK_DONE(write_last_page) 先于 SPEAK L_S3_RECORD（session 才记到 pendingEndLine）');
  assert.equal(session.isRunning(), true, 'TASK_DONE 之后由 session 的 pendingEndLine 自动结算，不是立刻');

  tick(4500);
  assert.equal(session.isRunning(), true, 'L_S3_RECORD 未结束（5s 上限内）仍 running');
  assert.equal(rec.ends.length, 0);
  tick(700);
  assert.equal(session.isRunning(), false, '5s 上限到点 → session.end()');
  assert.equal(rec.ends.length, 1, 'session:end 恰好 1 次');
  const end = rec.ends[0];
  assert.equal(end.completed, true, 'completed:true');
  assert.equal(end.tasksDone, 5, 'tasksDone 5');
  assert.equal(end.tasksTotal, 5, 'tasksTotal 5');
  assert.ok(end.elapsed > 0);
  assert.deepEqual(rec.done, ['listen_echo', 'listen_wind', 'listen_beat', 'bypass_barrier', 'write_last_page'],
    'TASK_DONE 顺序 = 三印 → bypass → write_last_page，无重复');
  assert.equal(listening.getStampProgress().done, 3, 'SESSION_END 不 reset：进度仍 3/3');
  assert.equal(dBg().west, 'done');
  assert.equal(dBg().liveFx, 0);

  // 终章结束后再读 sign_west / 再敲：不得重复结算
  readSign();
  tick(80);
  cane();
  tick(500);
  assert.equal(count(rec.done, 'write_last_page'), 1, '终章后再读西门不重复 write_last_page');
  assert.equal(rec.ends.length, 1, '终章后再读不重复 session:end');
});

test('12 avoid 已由 tasks 完成 → 读西门不补发 bypass；终章仍 5/5 且 bypass 只出现 1 次', async () => {
  setup();
  // 手走一遍 tasks 的 avoid 状态机：靠近 barrier → 离开盲道 → 回到盲道
  teleport(0, -17, 0);
  tick(60);
  teleport(3, -19, 0);
  tick(60);
  teleport(0, -19, 0);
  tick(120);
  assert.equal(tasks.getAvoidPhase('bypass_barrier'), 'returned', 'avoid 状态机应到 returned');
  assert.equal(tasks.isDone('bypass_barrier'), true, 'tasks 自己完成的 avoid 可被 isDone 看到');
  assert.equal(count(rec.done, 'bypass_barrier'), 1);

  earnAll();
  assert.equal(count(rec.done, 'bypass_barrier'), 1, '三印期间不重复 bypass');
  assert.deepEqual(rec.done, ['bypass_barrier', 'listen_echo', 'listen_wind', 'listen_beat']);
  teleport(-49, -56, 0);
  tick(120);
  readSign();
  assert.equal(count(rec.done, 'bypass_barrier'), 1, 'avoid 已完成 → 读西门不得补发');
  assert.equal(count(rec.speak, 'L_TASK_BARRIER'), 1,
    'L_TASK_BARRIER 只由 tasks 播过 1 次 → 读西门不得补发/重复播');
  assert.equal(dBg().west, 'voice');

  tick(50);
  tick(3100);
  await flush();
  tick(60);
  assert.equal(count(rec.done, 'write_last_page'), 1);
  tick(4600);
  assert.equal(session.isRunning(), true);
  tick(700);
  assert.equal(rec.ends.length, 1);
  assert.equal(rec.ends[0].completed, true);
  assert.equal(rec.ends[0].tasksDone, 5);
  assert.deepEqual(rec.done, ['bypass_barrier', 'listen_echo', 'listen_wind', 'listen_beat', 'write_last_page']);
});

test('13 重开重置：SESSION_START 清三印/west/zoneSeen/allDoneSpoken；上一局 pending 的 outro 回调不污染新局', async () => {
  setup();
  earnAll();
  teleport(-49, -56, 0);
  tick(120);
  readSign();
  tick(50);
  tick(3100); // green → outro（playOutro 的 Promise 还未落定）
  assert.equal(dBg().west, 'outro');
  assert.equal(count(rec.done, 'write_last_page'), 0);

  // 在上一局 outro 还 pending 时立刻重开
  session.start();
  assert.deepEqual(listening.getStampProgress().done, 0, '重开 → 听印清零');
  assert.equal(dBg().west, 'idle', '重开 → west 回 idle');
  assert.deepEqual(dBg().zoneSeen, [], '重开 → zoneSeen 清空');
  assert.equal(dBg().allDoneSpoken, false, '重开 → allDoneSpoken 清空');
  assert.equal(dBg().stamps.every((s) => !s.got && !s.read && s.phase === 'idle'), true);
  assert.equal(tasks.getProgress().done, 0, '重开 → tasks 进度清零');
  assert.equal(session.getStats().tasksDone, 0, '重开 → session 计数清零');
  assert.equal(session.isRunning(), true);

  await flush();  // 上一局 playOutro 的 Promise 此时才落定 —— epoch 不匹配，必须被丢弃
  tick(500);
  assert.equal(dBg().west, 'idle', '旧 outro 回调不得把新局推进到 record');
  assert.equal(count(rec.done, 'write_last_page'), 0, '旧局不要发 write_last_page');
  assert.equal(rec.ends.length, 0, '旧局不发 session:end');
  assert.equal(session.isRunning(), true);

  // 重开后还能正常拿第一枚听印
  earnEcho();
  assert.equal(listening.getStampProgress().done, 1);
  assert.equal(count(rec.done, 'listen_echo'), 2, '两局各 1 次 listen_echo');
  assert.equal(dBg().allDoneSpoken, false);
});

test('14 H1：echo fx 中途结束本局 → 等 9s 不再 TASK_DONE / 无 L_TASK_ECHO / 不盖章 / west 不推进；之后读牌敲杖也无效', () => {
  setup();
  teleport(0, -42, 0);
  tick(120);
  readSign();
  tick(60);
  cane();
  assert.equal(stampById('echo').phase, 'fx');
  tick(1000); // fx 走到 1.0s（还剩 5.8s）
  const snap = { done: rec.done.length, speak: rec.speak.length, ends: rec.ends.length };

  // 等价于 Esc / 面板「结束本局」：session.end() → running=false, SESSION_END
  session.end();
  assert.equal(session.isRunning(), false);
  assert.equal(rec.ends.length, snap.ends + 1);

  tick(9000); // 本应 fx 到点盖章（再过 5.8s）+ 播 L_TASK_ECHO + a11y 听印 1/3
  assert.equal(rec.done.length, snap.done, '结束本局后 9s 内不得有新 TASK_DONE');
  assert.equal(count(rec.done, 'listen_echo'), 0, 'listen_echo 不得在结算后补发');
  assert.equal(rec.speak.length, snap.speak, '结束本局后 9s 内不得有新 SPEAK（含 L_TASK_ECHO）');
  assert.equal(rec.speak.includes('L_TASK_ECHO'), false);
  assert.equal(stampById('echo').got, false, '听印不得在结算后补盖');
  assert.equal(stampById('echo').phase, 'fx', 'phase 冻结在 fx（update 早退，不推进）');
  assert.equal(dBg().west, 'idle', 'west 不推进');
  assert.equal(rec.ends.length, snap.ends + 1, '不得重复 session:end');
  assert.equal(listening.getStampProgress().done, 0, '听印进度仍 0/3（结算页读到的值）');

  // 结算后即使又发 INTENT / CANE_REQUEST：listening 的 running 守卫也要挡住
  readSign();
  tick(200);
  cane();
  tick(2000);
  assert.equal(stampById('echo').phase, 'fx', '结算后读牌/敲杖不得再动 fx');
  assert.equal(stampById('echo').queued, false, '结算后敲杖不得入队');
  assert.equal(count(rec.done, 'listen_echo'), 0, '结算后仍无 listen_echo');
  assert.equal(rec.ends.length, snap.ends + 1, '仍只有 1 次 session:end');
});

test('15 H1：三印后读西门 voice 阶段结束本局 → 等 9s west 仍 voice、无 write_last_page / L_S3_RECORD / 终章推进', () => {
  setup();
  earnAll();
  teleport(-49, -56, 0);
  tick(120);
  readSign();
  assert.equal(dBg().west, 'voice', '三印齐读西门 → voice（L_S3_WEST 开始播）');
  assert.equal(count(rec.done, 'bypass_barrier'), 1, '读西门时补发 bypass_barrier');
  const endsBefore = rec.ends.length;
  const speakBefore = rec.speak.length;
  const doneBefore = rec.done.length;

  session.end(); // 等价于 voice 阶段中途按 Esc
  assert.equal(session.isRunning(), false);
  tick(9000); // 本应 voice→green(3s)→outro→record→write_last_page→L_S3_RECORD→done
  assert.equal(dBg().west, 'voice', '结束本局后 west 必须冻结在 voice（不推进 green/outro/record/done）');
  assert.equal(count(rec.done, 'write_last_page'), 0, '不得发 write_last_page');
  assert.equal(rec.speak.includes('L_S3_RECORD'), false, '不得播 L_S3_RECORD');
  assert.equal(rec.done.length, doneBefore, '不得有新 TASK_DONE');
  assert.equal(rec.speak.length, speakBefore, '不得有新 SPEAK');
  assert.equal(rec.ends.length, endsBefore + 1, '恰好 1 次 session:end');
  assert.deepEqual(listening.getStampProgress().ids, ['echo', 'wind', 'beat'], '结算页仍能读到 3/3 听印');
  assert.equal(listening.getStampProgress().done, 3);

  // 结算后再读西门 / 敲杖也不得把终章推进起来
  readSign();
  tick(200);
  cane();
  tick(500);
  assert.equal(dBg().west, 'voice');
  assert.equal(count(rec.done, 'write_last_page'), 0);
  assert.equal(rec.ends.length, endsBefore + 1);
});

test('16 H3：echo 区边 (0,-37) 不播 zone 提示；按 4 读到 spring 不算 read；到 (0,-42) 才 zone + read', () => {
  setup();
  teleport(0, -37, 0); // echo zone (r=5) 边界内，但 sign_hall 6.55m；最近牌是 sign_spring (2.50m)
  tick(600);
  assert.equal(scene.nearestSign(world, 4)?.id, 'sign_spring', '区边 4m 内最近牌是 sign_spring');
  assert.equal(dBg().zoneSeen.includes('echo'), false, '本听点牌不在 4m 内 → 不播 zone 提示');
  assert.equal(rec.speak.includes('L_S3_ZONE_HALL'), false, '区边没有 L_S3_ZONE_HALL');
  assert.equal(stampById('echo').read, false);

  readSign(); // 真按 4 的等价 INTENT：读到的是 spring 牌，不是听点牌
  assert.equal(rec.speak.includes('L_S3_SPRING'), true, '读到的是涌泉池牌 L_S3_SPRING');
  assert.equal(rec.speak.includes('L_S3_HALL'), false, '不得把 spring 当听点牌读');
  assert.equal(rec.speak.includes('S_NO_SIGN'), false, '有牌可读（spring）→ 不是 S_NO_SIGN');
  assert.equal(stampById('echo').read, false, '读错牌 → 听点不进入 read');
  tick(200);
  assert.equal(dBg().zoneSeen.includes('echo'), false, '仍在区边且未读对牌 → 仍无 zone 提示');

  // 走到正常中心位置 (0,-42)：sign_hall 3.45m → zone 提示 + read 都恢复
  teleport(0, -42, 0);
  tick(120);
  assert.equal(dBg().zoneSeen.includes('echo'), true, '到中心（本牌 3.45m）→ 播 zone 提示');
  assert.equal(count(rec.speak, 'L_S3_ZONE_HALL'), 1, 'L_S3_ZONE_HALL 恰好 1 次');
  readSign();
  assert.equal(stampById('echo').read, true, '中心处按 4 → 正确读到 sign_hall');
  assert.equal(count(rec.speak, 'L_S3_HALL'), 1);
  cane();
  tick(7000);
  assert.equal(count(rec.done, 'listen_echo'), 1, '中心处正常流程仍可盖章');
});

test('17 H3：wind/beat/west 区边读不到牌 → S_NO_SIGN 反馈、不 zone 不 read；中心处 zone + read 仍正常', () => {
  setup();
  assert.equal(rec.speak.includes('S_NO_SIGN'), false);

  // wind 区边 (-34.5,-56)：wind zone 边界内，sign_pine 5.9m → 4m 内无牌
  teleport(-34.5, -56, 0);
  tick(400);
  assert.equal(scene.nearestSign(world, 4), null, 'wind 区边 4m 内无牌');
  assert.equal(dBg().zoneSeen.includes('wind'), false, 'wind 区边不播 zone 提示');
  assert.equal(rec.speak.includes('L_S3_ZONE_PINE'), false);
  readSign();
  assert.equal(count(rec.speak, 'S_NO_SIGN'), 1, 'wind 区边按 4 → S_NO_SIGN 反馈');
  assert.equal(stampById('wind').read, false);
  assert.equal(rec.speak.includes('L_S3_PINE'), false);
  tick(100);
  assert.equal(dBg().zoneSeen.includes('wind'), false);
  teleport(-29.5, -56, 0); // 中心：sign_pine 1.36m
  tick(120);
  assert.equal(rec.speak.includes('L_S3_ZONE_PINE'), true, 'wind 中心 → zone 提示');
  readSign();
  assert.equal(stampById('wind').read, true, 'wind 中心 → read 正常');

  // beat 区边 (-36,-56)：beat zone 边界内，sign_meian 4.12m → 4m 内无牌
  teleport(-36, -56, 0);
  tick(400);
  assert.equal(scene.nearestSign(world, 4), null, 'beat 区边 4m 内无牌');
  assert.equal(dBg().zoneSeen.includes('beat'), false, 'beat 区边不播 zone 提示');
  assert.equal(rec.speak.includes('L_S3_ZONE_MEIAN'), false);
  readSign();
  assert.equal(count(rec.speak, 'S_NO_SIGN'), 2, 'beat 区边按 4 → S_NO_SIGN');
  assert.equal(stampById('beat').read, false);
  assert.equal(rec.speak.includes('L_S3_MEIAN'), false);
  teleport(-40, -56, 0); // 中心：sign_meian 1.0m
  tick(120);
  assert.equal(rec.speak.includes('L_S3_ZONE_MEIAN'), true, 'beat 中心 → zone 提示');
  readSign();
  assert.equal(stampById('beat').read, true, 'beat 中心 → read 正常');

  // west 区边 (-44.5,-56)：west zone 边界内，最近牌 sign_meian 4.61m / sign_west 4.80m → 无牌
  teleport(-44.5, -56, 0);
  tick(400);
  assert.equal(scene.nearestSign(world, 4), null, 'west 区边 4m 内无牌');
  assert.equal(dBg().west, 'idle');
  assert.equal(rec.speak.includes('L_S3_ZONE_WEST'), false, 'west 区边不播 zoneLine');
  readSign();
  assert.equal(count(rec.speak, 'S_NO_SIGN'), 3, 'west 区边按 4 → S_NO_SIGN');
  assert.equal(rec.speak.includes('L_S3_ZONE_WEST'), false);
  assert.equal(rec.speak.includes('L_S3_WEST'), false);
  assert.equal(dBg().west, 'idle', 'west 区边读不到牌 → 不进终章');
  assert.equal(count(rec.done, 'write_last_page'), 0);
  teleport(-49, -56, 0); // 中心：sign_west 1.02m
  tick(120);
  assert.equal(rec.speak.includes('L_S3_ZONE_WEST'), true, 'west 中心 → zoneLine 恢复');
  readSign();
  assert.equal(rec.speak.includes('L_S3_WEST_MISSING'), true, 'west 中心可读 → 缺印提示正常');
});

test('18 语音占用排队（真 voice 模块 + 假 speechSynthesis，无 AudioContext）：语音未完 queued 不起 fx；语音毕才 fx→盖章；长语音续窗', async () => {
  // 最后一条：voice.init() 是不可逆的全局初始化，且会订阅 SPEAK，所以放最后。
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  const utts = [];
  class FakeUtterance {
    constructor(text) { this.text = text; this.lang = ''; this.rate = 1; this.onend = null; this.onerror = null; }
  }
  const synth = {
    last: null,
    speak(u) { utts.push(u); this.last = u; },
    cancel() {}
  };
  globalThis.fetch = async (url) => {
    if (String(url).includes('lines.json')) return { ok: true, json: async () => LINES };
    return { ok: false, status: 404 };
  };
  globalThis.window = { speechSynthesis: synth, SpeechSynthesisUtterance: FakeUtterance };
  console.warn = () => {};

  try {
    setup();
    voice.init(); // 订阅 SPEAK；loadLineTexts 走上面的假 fetch
    for (let i = 0; i < 60 && voice.debugState().texts === 0; i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(voice.debugState().texts > 0, '假 fetch 应把 lines.json 文本喂给 voice');
    assert.equal(audio.isReady(), false, '仍无 AudioContext');

    teleport(0, -42, 0);
    tick(120); // zone 提示 → voice.speak(L_S3_ZONE_HALL) → fallbackTts 占住 current
    assert.equal(voice.isSpeaking(), true, 'zone 提示开始播放（TTS 兜底占住 current）');
    assert.equal(voice.currentLine(), 'L_S3_ZONE_HALL');
    readSign(); // tasks 发 L_S3_HALL（priority 2）→ 打断 zone 提示
    assert.equal(voice.currentLine(), 'L_S3_HALL', '牌文 L_S3_HALL 开始播（priority 2 打断 zone 提示）');
    assert.equal(stampById('echo').read, true);
    assert.equal(rec.starts.includes('L_S3_HALL'), true, 'SPEAK_STARTED L_S3_HALL 已发');
    assert.equal(rec.starts.includes('L_S3_ZONE_HALL'), true);

    // 语音未毕 → 敲杖只排队，不进 fx
    cane();
    assert.equal(stampById('echo').queued, true, '语音未完敲杖 → queued=true');
    assert.equal(stampById('echo').phase, 'idle', 'queued 不是 fx');
    tick(2000);
    assert.equal(stampById('echo').phase, 'idle', '语音播放中 2s 仍 idle');
    assert.equal(count(rec.done, 'listen_echo'), 0);
    assert.equal(rec.ended.includes('L_S3_HALL'), false, '语音未结束不应有 SPEAK_ENDED');

    // 让 L_S3_HALL 播完 → SPEAK_ENDED → 下一帧 queued 起 fx
    synth.last.onend();
    assert.equal(voice.isSpeaking(), false, 'onend 后 voice 空闲');
    assert.equal(rec.ended.includes('L_S3_HALL'), true, 'SPEAK_ENDED L_S3_HALL 已发');
    tick(60);
    assert.equal(stampById('echo').phase, 'fx', '语音毕下一帧 → queued 起 fx');
    assert.equal(stampById('echo').queued, false);
    assert.equal(count(rec.done, 'listen_echo'), 0, '刚进 fx 不盖章');
    tick(7000);
    assert.equal(count(rec.done, 'listen_echo'), 1, 'fx 6.8s 后盖章恰 1 次');
    assert.equal(rec.starts.includes('L_TASK_ECHO'), true, 'L_TASK_ECHO 开始播');
    synth.last.onend(); // 结束 L_TASK_ECHO

    // 长牌文续窗：L_S3_MEIAN 念超过 20s 也不能硬起拍点（否则语音被拍点盖掉）
    teleport(-40, -56, 0);
    tick(120); // zone 提示 → TTS 占住 current
    readSign(); // L_S3_MEIAN priority 2 → 打断 zone 提示
    assert.equal(voice.currentLine(), 'L_S3_MEIAN');
    tick(21000); // 越过 20s 的 voiceCapAt → 因仍在念牌文本身 → 续窗，仍 idle
    assert.equal(stampById('beat').phase, 'idle', '21s 时仍在念 L_S3_MEIAN → 不得起拍点');
    tick(21000); // 41s：再续一次，仍 idle
    assert.equal(stampById('beat').phase, 'idle', '41s 仍续窗 → 仍 idle');
    synth.last.onend(); // 语音真正结束
    assert.equal(rec.ended.includes('L_S3_MEIAN'), true);
    tick(120);
    assert.equal(stampById('beat').phase, 'fx', '语音真结束后才自动起拍点');
  } finally {
    try { voice.stopAll(); } catch (_) {}
    console.warn = realWarn;
    globalThis.fetch = realFetch;
    delete globalThis.window;
  }
});
