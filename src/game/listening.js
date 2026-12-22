/**
 * 第三关「四牌楼 · 最后一拍」的听点运行时：三枚听印 + 西门终章门控。
 *
 * 数据只读 content/scene3.json 顶层的 `listening` 字段（与 scene2.braille 同法，
 * 不改 schema.md / contracts.js；没有这个字段的场景 S1/S2/隐藏关一律不激活）：
 *
 *   stamps[3]  echo(大礼堂) / wind(六朝松) / beat(梅庵)
 *   hints      barrier 的一次性围挡教学提示
 *   allDoneLine / westGate
 *
 * 为什么需要这个模块：
 *   S3 的 4 个 reach 任务全是 [999,999] 占位，tasks.js 永远判不到；
 *   三枚听印与 write_last_page 的 TASK_DONE 只能由这里发。
 *
 * 硬约束（改之前先读）：
 *   - 不直接调用 session.end()：发 TASK_DONE(write_last_page) + SPEAK(L_S3_RECORD)，
 *     由 session 的 pendingEndLine 自动结算。该 TASK_DONE 必须等 outro 播完/跳过后再发，
 *     否则 5 秒上限会把 12 句结局掐断。
 *   - 每个 taskId 只发一次 TASK_DONE（screens 的 stats.tasksDone 不去重）。
 *   - SESSION_END 不 reset（结算页还要读 getStampProgress()）；SESSION_START / SCENE_LOADED 才 reset。
 *   - 时间只用 update(dt) 的累计 clock（不用 setTimeout 计时），重开/切图不留残余。
 *     异步的 outro promise 用 epoch 做代际守卫。
 *   - 静音 / 无 AudioContext 时也能靠 update 计时走完（playFx 只在 audio.isReady() 时建声源）。
 *   - listening 里不是台词、不能进 voiceLineIds() 的字符串：
 *       greenFx / recordFx 是音效名，outro 是场景 id（对应 content/story3.json）。
 *
 * 事件时序要点：
 *   INTENT(read_sign) 由 tasks.onIntent 先处理（它先 SPEAK 牌文，priority 2），
 *   本模块随后用 player.getState() + scene.nearestSign(pos, 4) 判断读的是哪块牌；
 *   牌文播报不归 listening 管，不要重复播。
 */

import { bus, emit } from '../core/bus.js';
import { EVENTS, INTENTS } from '../core/contracts.js';
import { inCone } from '../core/vec.js';
import * as scene from '../world/scene.js';
import * as player from '../world/player.js';
import * as audio from '../audio/engine.js';
import * as voice from '../speech/voice.js';
import * as story from '../ui/story.js';
import * as session from './session.js';
import * as tasks from './tasks.js';

/** 读牌后等这块牌语音结束的观察窗口（秒）。与 audit §3.4 的 20s 兜底一致。 */
const VOICE_CAP_S = 20;

/**
 * 长牌文续窗次数上限：L_S3_MEIAN 138 字，实际 TTS 约 30s+，20s 一刀切会把
 * 牌文拦腰截断（audit 的 20s 上限与它自己写的 ~30s e2e 预期冲突）。
 * 到点仍在念「这块牌自己的那句」时续一个 20s 窗口，最多续 2 次（总 60s）；
 * 念的是别的句子、或续满，就照旧放行，保证不会永远卡住。
 */
const VOICE_CAP_MAX_RENEWALS = 2;

/** 语音说完了 / 兜底放行。 */
function voiceIdle(s) {
  if (!voice.isSpeaking()) return true;
  if (clock < s.voiceCapAt) return false;
  if (s.voiceCapRenewals < VOICE_CAP_MAX_RENEWALS &&
      s.signLine &&
      typeof voice.currentLine === 'function' &&
      voice.currentLine() === s.signLine) {
    s.voiceCapRenewals += 1;
    s.voiceCapAt = clock + VOICE_CAP_S;
    return false;
  }
  return true;
}

/* ------------------------- 状态 ------------------------- */

let inited = false;
let cfg = null;        // 当前场景的 listening 配置（无则 null）
let sceneId = null;
let active = false;
let clock = 0;         // 本局累计秒（只由 update(dt) 推进）
let epoch = 0;         // 每局/每次切图 +1；异步回调靠它判断是否过期
let st = null;         // 本局状态；未激活为 null

/** 需要用 audio.stopSource 收尾的空间声源：[{ id, stopAt }] */
let liveFx = [];

const offs = [];

function newStampState(def) {
  return {
    def,
    read: false,
    got: false,
    hold: 0,
    voiceCapAt: 0,
    voiceCapRenewals: 0,
    hintAt: 0,
    phase: 'idle',          // idle | fx | armed(仅 beat) | answer(仅 beat) | done
    fxEndsAt: 0,
    answerEndsAt: 0,
    queued: false,
    signLine: null,         // 这块听点牌自己的台词 id（长牌文续窗用）
    lastKnockAt: -Infinity
  };
}

function sync() {
  const cur = scene.getCurrent();
  cfg = (cur && cur.json && cur.json.listening) || null;
  sceneId = cur ? cur.id : null;
  active = !!cfg;
}

/* ------------------------- 纯函数（给单测） ------------------------- */

/** 点是否在圆形听点区内（含边界）。 */
export function inZone(p, zone) {
  if (!p || !zone || !Array.isArray(zone.pos) || zone.pos.length < 2) return false;
  const r = Number(zone.radius);
  if (!Number.isFinite(r) || r < 0) return false;
  const dx = Number(p.x) - Number(zone.pos[0]);
  const dz = Number(p.z) - Number(zone.pos[1]);
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return false;
  return Math.hypot(dx, dz) <= r;
}

/**
 * 朝向门：用 core/vec.js 的 inCone，不自己写三角函数。
 * echo 当前 halfAngleDeg = 180 ⇒ 恒真（不做朝向门）；以后把 JSON 改成 60 就恢复「面向」语义。
 */
export function isFacing(pos, heading, trig) {
  if (!pos || !trig || !Array.isArray(trig.target) || trig.target.length < 2) return true;
  const half = Number.isFinite(Number(trig.halfAngleDeg)) ? Number(trig.halfAngleDeg) : 60;
  const h = Number.isFinite(Number(heading)) ? Number(heading) : 0;
  return inCone(
    { x: Number(pos.x), z: Number(pos.z) },
    h,
    { x: Number(trig.target[0]), z: Number(trig.target[1]) },
    half
  );
}

/** 按 stamps 顺序返回还没拿到的听点 id；doneSet 可传 Set 或 id 数组。 */
export function missingStampIds(stamps, doneSet) {
  const done = typeof doneSet === 'string'
    ? new Set([doneSet])
    : (doneSet && typeof doneSet.has === 'function')
      ? doneSet
      : new Set(Array.isArray(doneSet) ? doneSet : []);
  if (!Array.isArray(stamps)) return [];
  return stamps.filter(s => s && !done.has(s.id)).map(s => s.id);
}

/** retryAfterMs 从数据读（毫秒）→ 秒；缺省 5000ms。 */
function retrySec(def) {
  const ms = Number(def && def.retryAfterMs);
  return (Number.isFinite(ms) && ms > 0 ? ms : 5000) / 1000;
}

/**
 * 请求播报一句台词：只发 SPEAK 事件（与 tasks.js 同一接口），由 voice 决定怎么播。
 * 台词统一 priority 1（HINT），与 tasks 的任务完成句一致；牌文是 tasks 发的 priority 2，不在这里重复。
 */
function speak(lineId, priority = 1) {
  if (typeof lineId === 'string' && lineId) emit(EVENTS.SPEAK, { lineId, priority });
}

/* ------------------------- 生命周期 ------------------------- */

export function init() {
  if (inited) return;
  inited = true;

  // 场景在 boot 时还没载入：SCENE_LOADED 到来时 sync() + reset() 会重建状态。
  // SESSION_START 也 sync 一次，允许「先载场景、直接开一局」的测试路径。
  offs.push(bus.on(EVENTS.SESSION_START, () => { sync(); reset(); }));
  offs.push(bus.on(EVENTS.SCENE_LOADED, () => { sync(); reset(); }));
  offs.push(bus.on(EVENTS.INTENT, onIntent));
  offs.push(bus.on(EVENTS.CANE_REQUEST, onCaneRequest));
  offs.push(bus.on(EVENTS.CANE_PROBE, (p) => { if (p && p.obstacleId) onPineHit(p.obstacleId); }));
  offs.push(bus.on(EVENTS.PLAYER_BLOCKED, (p) => { if (p && p.obstacleId) onPineHit(p.obstacleId); }));

  sync();
  reset();
}

/**
 * 清状态。SESSION_START / SCENE_LOADED 时调用；epoch++ 让上一局未落定的
 * outro promise 回调失效（避免污染新一局）。SESSION_END 不调用 —— 结算页还要读听印。
 */
export function reset() {
  epoch += 1;
  stopLiveFx();
  clock = 0;
  st = null;
  if (!cfg) return;

  st = {
    stamps: (cfg.stamps || []).map(newStampState),
    zoneSeen: new Set(),
    hintsSeen: new Set(),
    allDoneSpoken: false,
    west: { phase: 'idle', capAt: 0, until: 0, zoneSeen: false, outroStarted: false }
  };
}

/** 取消订阅并清状态（测试 / 热重载用）。 */
export function dispose() {
  for (const off of offs.splice(0)) {
    try { off(); } catch (_) {}
  }
  inited = false;
  epoch += 1;
  stopLiveFx();
  clock = 0;
  st = null;
  cfg = null;
  sceneId = null;
  active = false;
}

/* ------------------------- 每帧推进 ------------------------- */

export function update(dt, p) {
  if (!inited || !active || !cfg || !st || !p) return;

  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  clock += step;

  // 1) 还活着的 fx 声源到期就 stopSource（否则 engine.sources 只增不减）
  for (let i = liveFx.length - 1; i >= 0; i--) {
    if (clock >= liveFx[i].stopAt) {
      try { audio.stopSource(liveFx[i].id); } catch (_) {}
      liveFx.splice(i, 1);
    }
  }

  // 本局已经结束（Esc / 结束本局）后，绝不能再推进听点/终章：
  // 否则结算页会先显示 0/3，几秒后又收到 TASK_DONE、播听印提示，
  // 甚至在结算页上方弹出终章剧情。听印状态保留给结算页读取，只停止推进。
  if (!session.isRunning()) return;

  // 2) 剧情/outro 期间不弹 zone/提示、不盖章；clock 继续走（上面的 fx 到期照样收）
  if (story.isActive()) return;

  // 3) 一次性 barrier 教学提示
  for (const h of cfg.hints || []) {
    if (!h || !Array.isArray(h.pos)) continue;
    if (st.hintsSeen.has(h.id)) continue;
    if (Math.hypot(p.x - h.pos[0], p.z - h.pos[1]) <= h.radius) {
      st.hintsSeen.add(h.id);
      speak(h.line);
    }
  }

  // 4) 三听点
  for (const s of st.stamps) tickStamp(s, p, step);

  // 5) 西门 zoneLine + 终章状态机
  const wg = cfg.westGate;
  if (wg) {
    // 与 tasks.js 的读牌判定保持完全一致：读到的必须是“最近的这块牌”。
    // 否则两块牌都在 4m 内时，玩家按 4 会读到另一块，zone 提示却已经喊了读牌。
    const nearestWest = wg.signId ? scene.nearestSign(p, 4) : null;
    const westSignNear = !!(nearestWest && nearestWest.id === wg.signId);
    if (!st.west.zoneSeen && inZone(p, wg.zone) && westSignNear) {
      st.west.zoneSeen = true;
      speak(wg.zoneLine);
    }
    tickWest(p);
  }
}

/* ------------------------- 三听点 ------------------------- */

function tickStamp(s, p, dt) {
  if (s.got) return;
  const def = s.def || {};
  const trig = def.trigger || {};
  const inz = inZone(p, def.zone || {});

  // 进入区域还只是"快到了"。听点牌只有在 4 米内才读得到（tasks.js 的
  // READ_RADIUS），所以 zone 提示也要等牌子进入读牌半径再播；否则玩家会
  // 按提示读牌，却读成旁边的涌泉池牌，或完全没反馈。等靠近再提示。
  const nearest = def.signId ? scene.nearestSign(p, 4) : null;
  const signNear = !!(nearest && nearest.id === def.signId);
  if (inz && signNear && !st.zoneSeen.has(def.id)) {
    st.zoneSeen.add(def.id);
    speak(def.lines && def.lines.zone);
  }

  // A) 正在放 fx / 等最后一拍：到点就盖章（beat 的 fx 到点只进 armed，要再敲一次）
  if (s.phase === 'fx' || s.phase === 'answer') {
    const endsAt = s.phase === 'fx' ? s.fxEndsAt : s.answerEndsAt;
    if (clock < endsAt) return;
    if (s.phase === 'fx' && trig.type === 'beat_answer') {
      s.phase = 'armed';
      return;
    }
    s.phase = 'idle';
    grant(s);
    return;
  }

  // 梅庵：拍点放完后处于「等最后一下」；离开听点就撤销，重进自动重播拍点
  if (s.phase === 'armed' && !inz) s.phase = 'idle';

  const idle = voiceIdle(s);

  // B) 语音没播完时按的敲杖：排队；语音一结束、人还在区内就起播。
  //    只在 echo 上会出现（wind/beat 是语音毕自动开始，不需要排输入）。
  if (s.queued) {
    if (!s.read || !inz || s.phase !== 'idle') { s.queued = false; return; }
    if (idle) {
      s.queued = false;
      startFx(s);
    }
    return;
  }

  // C) 自动触发
  if (s.phase === 'idle') {
    if (trig.type === 'stand_still') {
      const holdMs = Number(trig.holdMs);
      const holdSec = (Number.isFinite(holdMs) && holdMs > 0 ? holdMs : 1000) / 1000;
      const still = s.read && idle && inz && Math.abs(Number(p.speed) || 0) < 0.05;
      s.hold = still ? s.hold + dt : 0;
      if (s.hold >= holdSec - 1e-9) {
        s.hold = 0;
        startFx(s);
        return;
      }
    } else if (trig.type === 'beat_answer') {
      if (s.read && idle && inz) {
        startFx(s);
        return;
      }
    }
  }

  // D) 重试提示：语音闲下来以后才开始计时（否则长牌文一读完就立刻催），
  //    按 retryAfterMs 重复。失败动作会立即播一次并重置 hintAt（见 onCaneRequest / onPineHit）。
  if (s.read && idle && inz) {
    if (!s.hintAt) {
      s.hintAt = clock + retrySec(def);
    } else if (clock >= s.hintAt) {
      speak(def.lines && def.lines.retry);
      s.hintAt = clock + retrySec(def);
    }
  }
}

function startFx(s) {
  const fx = s.def.fx || {};
  const trig = s.def.trigger || {};
  // trigger.fxMs 与 fx.ms 都是 6800；优先 fx.ms，其次 trigger.fxMs 兜底。
  const rawMs = Number(fx.ms);
  const ms = Number.isFinite(rawMs) && rawMs > 0 ? rawMs : (Number(trig.fxMs) || 0);

  s.phase = 'fx';
  s.fxEndsAt = clock + ms / 1000;
  s.hold = 0;
  s.queued = false;
  s.hintAt = 0;   // 新一轮听点：重试计时等这一轮语音/音效结束再从头算

  playFx(fx.audio, fx, fx.gain, ms);
}

/** 放一个 listening 的音效：fx 带 pos → 空间声源（并记入 liveFx）；否则 playSfx。 */
function playFx(name, fx, gain, ms) {
  if (!name || !audio.isReady()) return;   // 静音也要能靠 update 的计时完成
  try {
    if (fx && Array.isArray(fx.pos)) {
      const id = audio.createSource({
        pos: { x: fx.pos[0], z: fx.pos[1] },
        audio: name,
        loop: false,
        gain: Number.isFinite(gain) ? gain : 0.6
      });
      if (id) {
        liveFx.push({ id, stopAt: clock + (Number(ms) || 3000) / 1000 + 0.5 });
      }
    } else {
      audio.playSfx(name, { gain: Number.isFinite(gain) ? gain : 0.7 });
    }
  } catch (err) {
    console.warn('[sipailou] 播放听点音效失败：', name, err && err.message);
  }
}

function stopLiveFx() {
  for (const x of liveFx.splice(0)) {
    try { audio.stopSource(x.id); } catch (_) {}
  }
}

/** 盖一枚听印：先置 got 再发事件（screens 读 getStampProgress 时已是新值）。 */
function grant(s) {
  if (s.got) return;
  s.got = true;
  s.hold = 0;
  s.queued = false;
  s.phase = 'done';

  emit(EVENTS.TASK_DONE, { taskId: s.def.taskId, elapsed: session.getElapsed() });
  if (s.def.lines && s.def.lines.done) {
    emit(EVENTS.SPEAK, { lineId: s.def.lines.done, priority: 1 });
  }

  if (!st.allDoneSpoken && st.stamps.length && st.stamps.every(x => x.got)) {
    st.allDoneSpoken = true;
    if (cfg.allDoneLine) emit(EVENTS.SPEAK, { lineId: cfg.allDoneLine, priority: 1 });
  }
}

/* ------------------------- 输入事件 ------------------------- */

function onIntent(payload) {
  if (!inited || !active || !st || !cfg) return;
  if (!session.isRunning()) return;
  if (!payload || payload.name !== INTENTS.READ_SIGN) return;
  // 与 player/responder 同一条规矩：置信度不够的由 T4 追问，这里不抢答
  if (typeof payload.confidence === 'number' && payload.confidence < 0.85) return;
  if (story.isActive()) return;

  const pos = player.getState();
  // 与 tasks.js 的 READ_RADIUS = 4 一致；牌文由 tasks.onIntent 播，不在这里重复播
  const sign = scene.nearestSign(pos, 4);
  if (!sign) return;

  if (cfg.westGate && sign.id === cfg.westGate.signId) {
    onWestRead();
    return;
  }

  const s = st.stamps.find(x => x.def.signId === sign.id);
  if (!s || s.got) return;

  s.read = true;
  s.signLine = sign.line || null;
  s.voiceCapAt = clock + VOICE_CAP_S;
  s.voiceCapRenewals = 0;
  s.hintAt = 0;   // 0 → 等语音闲下来后 tickStamp D 才起算 retryAfterMs
}

function onCaneRequest(payload) {
  if (!inited || !active || !st || !cfg) return;
  if (!session.isRunning()) return;
  if (story.isActive()) return;

  const pos = player.getState();
  const heading = payload && Number.isFinite(payload.heading) ? payload.heading : pos.heading;

  for (const s of st.stamps) {
    if (s.got || !s.read || !inZone(pos, s.def.zone)) continue;
    const trig = s.def.trigger || {};

    if (trig.type === 'cane_facing') {
      if (s.phase !== 'idle') return;               // 正在放回声 → 再敲忽略
      if (!voiceIdle(s)) { s.queued = true; return; } // 语音没完 → 排队，不丢输入
      if (!isFacing(pos, heading, trig)) {
        // 180° 时恒真；若以后把 JSON 改成 60°，朝向失败要立刻提示
        speak(s.def.lines && s.def.lines.retry);
        s.hintAt = clock + retrySec(s.def);
        return;
      }
      startFx(s);
      return;
    }

    if (trig.type === 'beat_answer') {
      if (s.phase === 'armed') {                    // 拍完后的第一次敲杖 = 最后一拍
        s.phase = 'answer';
        s.answerEndsAt = clock + 0.5;
        playFx(trig.answerFx || 'meian_last_beat', s.def.fx, 0.7, 500);
      } else if (s.phase === 'fx') {
        // 早敲：不盖章，但给一句明确口令；等余音落下、进入 armed 后再敲才算数。
        speak(s.def.lines && s.def.lines.retry);
      }
      return;
    }
  }
}

/** 撞/敲 pine：wind 的站定计时清零，并提醒「别敲它，听风」。 */
function onPineHit(id) {
  if (!inited || !active || !st || !cfg) return;
  if (!session.isRunning()) return;
  if (story.isActive()) return;                      // 剧情中不抢话
  const s = st.stamps.find(x => x.def.trigger && x.def.trigger.type === 'stand_still');
  if (!s || s.got || !s.read) return;
  const trig = s.def.trigger;
  if (!trig.forbidObstacle || id !== trig.forbidObstacle) return;

  s.hold = 0;
  if (s.phase !== 'idle') return;                    // 风已经在放 → 不打断
  if (clock - s.lastKnockAt < 2.5) return;           // 去抖
  s.lastKnockAt = clock;
  speak(trig.forbidLine);
}

/* ------------------------- 西门门控 + 终章 ------------------------- */

function onWestRead() {
  const wg = cfg && cfg.westGate;
  if (!wg || !st || st.west.phase !== 'idle') return; // 终章进行中/已结束：重复读无效

  const missing = st.stamps.filter(s => !s.got);
  if (missing.length) {                               // 缺印：只提示，不盖章、不结算
    speak(wg.missingLine);
    for (const s of missing) speak(wg.missing && wg.missing[s.def.id]);
    return;
  }

  // 兜底：完全绕过围挡、tasks 的 avoid 没走状态机 → 补发一次 bypass_barrier
  // （把 tasks 的 avoid 状态机跳过时的 5/5 补齐；已经完成了就不重复发）。
  const cur = scene.getCurrent();
  const avoid = cur && cur.tasks && cur.tasks.find(t => t.type === 'avoid');
  if (avoid && !tasks.isDone(avoid.id)) {
    emit(EVENTS.TASK_DONE, { taskId: avoid.id, elapsed: session.getElapsed() });
    if (avoid.line) emit(EVENTS.SPEAK, { lineId: avoid.line, priority: 1 });
  }

  st.west.phase = 'voice';
  st.west.capAt = clock + 30;   // 等 L_S3_WEST、L_S3_WEST_GO（+ 可能补发的 L_TASK_BARRIER）播完
  // 满印才播的「你伸手，按下了过街按钮」：缺印时绝不出现。
  if (wg.goLine) speak(wg.goLine);
}

function tickWest(_p) {
  const wg = cfg && cfg.westGate;
  const w = st && st.west;
  if (!wg || !w) return;

  if (w.phase === 'voice') {
    if (!voice.isSpeaking() || clock >= w.capAt) {
      w.phase = 'green';
      w.until = clock + 3.0;      // crossing_green 约 3s（纯提示音，不含人声）
      playFx(wg.greenFx, { pos: wg.zone && wg.zone.pos }, 0.7, 3000);
    }
    return;
  }

  if (w.phase === 'green') {
    if (clock < w.until) return;
    w.phase = 'outro';
    w.outroStarted = true;
    const myEpoch = epoch;
    let pending;
    try {
      pending = story.playOutro(wg.outro || sceneId);
    } catch (_) {
      pending = Promise.resolve(false);
    }
    // outro 自动播完 / Esc 跳过都会 resolve；Node 下 fetch 失败也 resolve false → 照常进 record。
    Promise.resolve(pending).then(() => {
      if (epoch !== myEpoch || !st || st.west.phase !== 'outro') return;
      st.west.phase = 'record';
    }, () => {
      if (epoch !== myEpoch || !st || st.west.phase !== 'outro') return;
      st.west.phase = 'record';
    });
    return;
  }

  if (w.phase === 'record') finishEnding();
}

/** 终章收尾：只进一次（调用前 west.phase 必须是 record）。 */
function finishEnding() {
  const wg = cfg && cfg.westGate;
  if (!wg || !st || st.west.phase !== 'record') return;

  st.west.phase = 'done';

  if (wg.recordFx) {
    try {
      if (audio.isReady()) audio.playSfx(wg.recordFx, { gain: 0.7 });
    } catch (_) {}
  }

  // 顺序不能反：先 TASK_DONE（session 记下 pendingEndLine=L_S3_RECORD），再 SPEAK。
  emit(EVENTS.TASK_DONE, { taskId: wg.taskId, elapsed: session.getElapsed() });
  if (wg.recordLine) emit(EVENTS.SPEAK, { lineId: wg.recordLine, priority: 1 });
}

/* ------------------------- 对外查询 ------------------------- */

/**
 * 听印进度。SESSION_END 后仍可读（本模块不订阅 SESSION_END）。
 * @returns {{done:number,total:number,ids:string[],missing:string[]}}
 *   ids = 已拿到的听点 id（按 stamps 顺序）；missing = 还缺的。
 */
export function getStampProgress() {
  const all = st ? st.stamps.map(s => s.def.id) : ((cfg && cfg.stamps) || []).map(s => s.id);
  if (!st) return { done: 0, total: all.length, ids: [], missing: all.slice() };
  const ids = st.stamps.filter(s => s.got).map(s => s.def.id);
  return {
    done: ids.length,
    total: st.stamps.length,
    ids,
    missing: missingStampIds(st.stamps.map(s => s.def), new Set(ids))
  };
}

/**
 * 本关 listening 引用到的全部台词 id（给 main.preloadVoice）。
 * greenFx / recordFx / outro 不是台词，绝不能加进来。
 */
export function voiceLineIds() {
  if (!cfg) return [];
  const ids = new Set();
  const add = (v) => { if (typeof v === 'string' && v) ids.add(v); };

  for (const s of cfg.stamps || []) {
    add(s.lines && s.lines.zone);
    add(s.lines && s.lines.done);
    add(s.lines && s.lines.retry);
    add(s.trigger && s.trigger.forbidLine);
  }
  for (const h of cfg.hints || []) add(h.line);
  add(cfg.allDoneLine);

  const wg = cfg.westGate || {};
  add(wg.zoneLine);
  add(wg.goLine);
  add(wg.missingLine);
  add(wg.recordLine);
  for (const v of Object.values(wg.missing || {})) add(v);

  return Array.from(ids);
}

/** 调试快照（window.__sipailou.debug() / e2e 断言）。 */
export function debugState() {
  return {
    inited,
    active,
    sceneId,
    clock: Math.round(clock * 1000) / 1000,
    epoch,
    stamps: st ? st.stamps.map(s => ({
      id: s.def.id,
      read: !!s.read,
      got: !!s.got,
      phase: s.phase,
      hold: Math.round(s.hold * 1000) / 1000,
      queued: !!s.queued
    })) : [],
    zoneSeen: st ? Array.from(st.zoneSeen) : [],
    hintsSeen: st ? Array.from(st.hintsSeen) : [],
    allDoneSpoken: st ? st.allDoneSpoken : false,
    west: st ? st.west.phase : 'idle',
    liveFx: liveFx.length
  };
}

if (typeof window !== 'undefined') {
  window.__sipailou = { debug: debugState, getStampProgress };
}

export default {
  init, update, reset, dispose,
  getStampProgress, voiceLineIds, debugState,
  inZone, isFacing, missingStampIds
};
