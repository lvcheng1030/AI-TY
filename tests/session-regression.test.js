/**
 * tests/session-regression.test.js —— M1 回归（S1 终点被语音队列挤占时不再 5s 硬切）。
 *
 * 为什么单独一个文件：这一条必须让真 voice 模块「正在播 / 队列非空」，
 * 用假 speechSynthesis + 假 fetch(content/lines.json) 走 text-aware TTS 兜底（仍然没有 AudioContext）。
 * voice.init() 是不可逆的全局初始化，所以整条回归放在同一进程里的一个用例、顺序跑两个场景：
 *   A. L_SIGN_SLIP 被排在仍在播的 L_TASK_AVOID 之后（队列挤占）→ 5s 后不得结算，等 L_SIGN_SLIP 真播完才 end；
 *   B. 先在 reach 外读 sign_slip（L_SIGN_SLIP 已在播）再进 reach → 同样不得 5s 硬切。
 * 两份都是 lead 修 M1（session.onTick 在 pendingEndLine 且 voice 仍在播/队列非空时延后）之后的期望行为。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { bus } from '../src/core/bus.js';
import { EVENTS, INTENTS } from '../src/core/contracts.js';
import * as scene from '../src/world/scene.js';
import * as player from '../src/world/player.js';
import * as session from '../src/game/session.js';
import * as tasks from '../src/game/tasks.js';
import * as voice from '../src/speech/voice.js';

const SCENE1 = JSON.parse(readFileSync(new URL('../content/scene1.json', import.meta.url), 'utf8'));
const LINES = JSON.parse(readFileSync(new URL('../content/lines.json', import.meta.url), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));

let fakeNow = 1000;
let world = { x: 0, z: 0, heading: 0 };
let rec = null;

function clearRec() {
  if (!rec) return;
  rec.events.length = 0;
  rec.done.length = 0;
  rec.speak.length = 0;
  rec.starts.length = 0;
  rec.ended.length = 0;
  rec.ends.length = 0;
}

/** 只注册一次；闭包捕获 rec 对象本身（两个场景之间 clearRec 清空，不重复挂监听）。 */
function installRecorder() {
  const r = { events: [], done: [], speak: [], starts: [], ended: [], ends: [] };
  rec = r;
  const push = (n, extra = {}) => r.events.push({ n, at: fakeNow, ...extra });
  bus.on(EVENTS.TASK_DONE, (p) => { r.done.push(p.taskId); push('task:done', { id: p.taskId }); });
  bus.on(EVENTS.SPEAK, (p) => { r.speak.push(p.lineId); push('speak', { id: p.lineId }); });
  bus.on(EVENTS.SPEAK_STARTED, (p) => { r.starts.push(p.lineId); push('speak:started', { id: p.lineId, durationMs: p.durationMs }); });
  bus.on(EVENTS.SPEAK_ENDED, (p) => { r.ended.push(p.lineId); push('speak:ended', { id: p.lineId }); });
  bus.on(EVENTS.SESSION_END, (p) => { r.ends.push(p); push('session:end', { p }); });
}

/** 用 scene1 重建 session/tasks（不动 voice —— 它的 SPEAK 订阅要保持）。 */
function setupS1() {
  try { tasks.dispose(); } catch (_) {}
  try { session.dispose(); } catch (_) {}
  scene.reset();
  scene.load(clone(SCENE1));
  session.init();
  tasks.init();
  fakeNow = 1000;
  world = { x: 0, z: 0, heading: 0 };
  session.__setClock(() => fakeNow);
  session.start();
  player.teleport(0, 0, 0);
  bus.emit(EVENTS.PLAYER_MOVED, { x: 0, z: 0, heading: 0, speed: 0, surface: 'tactile' });
}

/** 手动推进假时钟；每步发 PLAYER_MOVED（等价于主循环 player.update → session.onTick / tasks.onMove）。 */
function tick(ms) {
  const steps = Math.max(1, Math.round(ms / (1000 / 60)));
  const stepMs = ms / steps;
  for (let i = 0; i < steps; i++) {
    fakeNow += stepMs;
    bus.emit(EVENTS.PLAYER_MOVED, { ...world, speed: 0, surface: 'tactile' });
  }
}

function teleport(x, z) {
  world = { x, z, heading: 0 };
  player.teleport(x, z, 0);
}

function readSign() {
  bus.emit(EVENTS.INTENT, {
    name: INTENTS.READ_SIGN,
    confidence: 0.99,
    utterance: '帮我读一下前方告示牌',
    source: 'button'
  });
}

const count = (arr, v) => arr.filter((x) => x === v).length;
const evIndex = (n, id) => rec.events.findIndex((e) => e.n === n && (id === undefined || e.id === id));
const findEv = (n, id) => rec.events.find((e) => e.n === n && e.id === id);

test('M1：pendingEndLine 被语音队列挤占 / 已在播时，session 延后结算（不 5s 硬切），到达句完整播完才 end', async () => {
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  const synth = { last: null, speak(u) { this.last = u; }, cancel() {} };
  class FakeUtterance {
    constructor(text) { this.text = text; this.lang = ''; this.rate = 1; this.onend = null; this.onerror = null; }
  }
  globalThis.fetch = async (url) => (String(url).includes('lines.json') ? { ok: true, json: async () => LINES } : { ok: false, status: 404 });
  globalThis.window = { speechSynthesis: synth, SpeechSynthesisUtterance: FakeUtterance };
  console.warn = () => {};

  try {
    installRecorder();
    voice.init(); // 订阅 SPEAK；loadLineTexts 走上面的假 fetch
    for (let i = 0; i < 80 && voice.debugState().texts === 0; i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(voice.debugState().texts > 0, '假 fetch 应把 lines.json 文本喂给 voice');

    /* ============================================================
     * 场景 A：L_SIGN_SLIP 排在仍在播的 L_TASK_AVOID 之后（队列挤占）
     *   绕行完成 → SPEAK L_TASK_AVOID 开始播 → 不等它播完立刻进 reach
     *   → TASK_DONE reach_teach：pendingEndLine=L_SIGN_SLIP、autoEndAt=+5000
     *   → L_SIGN_SLIP 入队（还没有 SPEAK_STARTED）。
     *   旧行为：5s 到点直接 end，到达句被掐。
     *   修复后：onTick 发现 pendingEndLine 且 voice 仍在播/队列非空 → 延后。
     * ============================================================ */
    clearRec();
    setupS1();
    // scene1 的 avoid 是绕 bikes（rect z -7.45..-6.35）：靠近 → 离开盲道 → 回盲道
    teleport(0, -6); tick(60);
    teleport(2, -6.5); tick(60);
    teleport(0, -9); tick(120);
    assert.equal(tasks.isDone('bypass_bikes'), true, 'A: 绕行完成（bypass_bikes）');
    assert.equal(tasks.isDone('reach_teach'), false);
    assert.equal(voice.isSpeaking(), true, 'A: bypass 完成 → L_TASK_AVOID 正在播（TTS）');
    assert.equal(voice.currentLine(), 'L_TASK_AVOID');

    // 不等 L_TASK_AVOID 播完，立刻到 reach（这就是原 test-report §5.1 命中的队列场景）
    teleport(-15, -23); tick(120);
    assert.equal(tasks.isDone('reach_teach'), true, 'A: reach_teach 完成');
    assert.equal(session.isRunning(), true);
    assert.equal(rec.starts.includes('L_SIGN_SLIP'), false, 'A: 此刻 L_SIGN_SLIP 仍在队列里，尚未 SPEAK_STARTED');
    assert.equal(voice.currentLine(), 'L_TASK_AVOID', 'A: 当前还在播 L_TASK_AVOID');
    const reachAt = findEv('task:done', 'reach_teach').at;

    // 旧逻辑 5s 到点就 end —— 修复后必须先延后
    tick(5100);
    assert.equal(session.isRunning(), true, 'A: T+5.1s 仍 running（旧逻辑此时已 end）');
    assert.equal(rec.ends.length, 0, 'A: T+5.1s 无 session:end');
    assert.equal(rec.starts.includes('L_SIGN_SLIP'), false, 'A: 5.1s 时到达句仍未开播（确实被队列挤占）');
    tick(1500);
    assert.equal(session.isRunning(), true, 'A: T+6.6s 仍 running（继续延后，不 5s 硬切）');
    assert.equal(rec.ends.length, 0);

    // L_TASK_AVOID 播完 → drainQueue → L_SIGN_SLIP 真正开始播 → SPEAK_STARTED 按 durationMs 重起算
    synth.last.onend();
    assert.equal(voice.currentLine(), 'L_SIGN_SLIP', 'A: L_TASK_AVOID 播完 → 队列里的 L_SIGN_SLIP 开播');
    assert.equal(rec.starts.includes('L_SIGN_SLIP'), true, 'A: SPEAK_STARTED L_SIGN_SLIP 已发');
    const startedEv = findEv('speak:started', 'L_SIGN_SLIP');
    assert.ok(startedEv && Number(startedEv.durationMs) > 15000, 'A: SPEAK_STARTED 带 durationMs（L_SIGN_SLIP 长句）');
    assert.equal(session.isRunning(), true);
    tick(6000);
    assert.equal(session.isRunning(), true, 'A: L_SIGN_SLIP 开播 6s 后仍 running（durationMs 延长）');
    assert.equal(rec.ends.length, 0);

    // 到达句真正播完 → SPEAK_ENDED → +0.4s 才 end
    synth.last.onend();
    assert.equal(voice.isSpeaking(), false);
    assert.equal(count(rec.ended, 'L_SIGN_SLIP'), 1, 'A: SPEAK_ENDED L_SIGN_SLIP 恰好 1 次');
    tick(300);
    assert.equal(session.isRunning(), true, 'A: SPEAK_ENDED 后 0.3s 仍 running（+400ms 余量）');
    tick(200);
    assert.equal(session.isRunning(), false, 'A: SPEAK_ENDED +0.5s 之后才 end');
    assert.equal(rec.ends.length, 1, 'A: session:end 恰好 1 次');
    assert.equal(rec.ends[0].completed, false, 'A: 没读 sign_bikes → completed=false（2/3）');
    assert.equal(rec.ends[0].tasksDone, 2, 'A: tasksDone=2（bypass_bikes + reach_teach）');
    assert.equal(rec.ends[0].tasksTotal, 3);
    assert.ok(evIndex('task:done', 'reach_teach') < evIndex('speak:started', 'L_SIGN_SLIP'), 'A: TASK_DONE 先于到达句 SPEAK_STARTED');
    assert.ok(evIndex('speak:started', 'L_SIGN_SLIP') < evIndex('speak:ended', 'L_SIGN_SLIP'));
    assert.ok(evIndex('speak:ended', 'L_SIGN_SLIP') < evIndex('session:end'), 'A: session:end 在到达句播完之后');
    const endEvA = rec.events.find((e) => e.n === 'session:end');
    assert.ok(startedEv.at - reachAt >= 5000, `A: 到达句确实被排队 ≥5s（${Math.round(startedEv.at - reachAt)}ms）`);
    assert.ok(endEvA.at - startedEv.at >= 6000, 'A: 到达句开播后至少又过了我们 tick 的 6s 才 end');

    /* ============================================================
     * 场景 B：先在 reach 圈外读 sign_slip（L_SIGN_SLIP 已在播），再进 reach
     *   （bug-review M1.2）→ 5s 后旧逻辑会切；现在延后到该句真正结束。
     *   （注：这里仍会因 tasks.complete 再 SPEAK 一次同句而多排一条（已知 M1.3），
     *    本用例只锁「不提前结算」，不锁重复播。）
     * ============================================================ */
    clearRec();
    voice.stopAll(); // 清 current/queue 与 0.8s 重复保护，重开一局
    setupS1();
    teleport(-15.9, -18.6); // 距 sign_slip 3.47m ≤4；距 reach_teach 4.49m >4
    tick(120);
    assert.equal(tasks.isDone('reach_teach'), false, 'B: (-15.9,-18.6) 在 reach 圈外（4.49m）');
    readSign();
    assert.equal(voice.currentLine(), 'L_SIGN_SLIP', 'B: 先在 reach 外读 sign_slip → L_SIGN_SLIP 已开播');
    assert.equal(count(rec.starts, 'L_SIGN_SLIP'), 1, 'B: L_SIGN_SLIP 只开始了 1 次（读牌）');
    tick(300);

    teleport(-15, -23); // 再走进 reach
    tick(120);
    assert.equal(tasks.isDone('reach_teach'), true, 'B: 进 reach → reach_teach 完成');
    assert.equal(session.isRunning(), true);
    assert.equal(voice.currentLine(), 'L_SIGN_SLIP', 'B: L_SIGN_SLIP 仍在播（不是新开始）');
    assert.equal(count(rec.starts, 'L_SIGN_SLIP'), 1, 'B: 没有新的 SPEAK_STARTED（同一句已在播）');

    tick(5600);
    assert.equal(session.isRunning(), true, 'B: 进 reach 5.6s 后仍 running（旧逻辑 5s 已 end）');
    assert.equal(rec.ends.length, 0, 'B: 5.6s 时无 session:end');
    tick(5000);
    assert.equal(session.isRunning(), true, 'B: 进 reach 10.6s 后仍 running（延后到该句播完）');
    assert.equal(rec.ends.length, 0);

    synth.last.onend(); // L_SIGN_SLIP 第一遍播完 → SPEAK_ENDED → pendingEndLine=null、+400ms
    const firstEndedAt = findEv('speak:ended', 'L_SIGN_SLIP').at;
    tick(300);
    assert.equal(session.isRunning(), true, 'B: SPEAK_ENDED 后 0.3s 仍 running');
    tick(200);
    assert.equal(session.isRunning(), false, 'B: SPEAK_ENDED +0.4s 后才 end');
    assert.equal(rec.ends.length, 1, 'B: session:end 恰好 1 次');
    assert.equal(rec.ends[0].completed, false, 'B: 只完成 reach_teach → completed=false');
    assert.equal(rec.ends[0].tasksDone, 1);
    assert.equal(rec.ends[0].tasksTotal, 3);
    const endEvB = rec.events.find((e) => e.n === 'session:end');
    assert.ok(endEvB.at - firstEndedAt >= 300, 'B: end 发生在 SPEAK_ENDED 之后（+400ms 余量）');
    assert.ok(endEvB.at - firstEndedAt <= 600, 'B: end 不是无限延后（≈ +400ms）');
    assert.ok(evIndex('speak:ended', 'L_SIGN_SLIP') < evIndex('session:end'));
  } finally {
    try { voice.stopAll(); } catch (_) {}
    try { tasks.dispose(); } catch (_) {}
    try { session.dispose(); } catch (_) {}
    bus.clearAll();
    scene.reset();
    try { session.__setClock(null); } catch (_) {}
    console.warn = realWarn;
    globalThis.fetch = realFetch;
    delete globalThis.window;
  }
});
