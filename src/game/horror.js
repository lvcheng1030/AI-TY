/**
 * 隐藏剧情：「那一声」
 *
 * ── 触发（不破坏正常流程）─────────────────────────────────
 *   1. 玩家走到路灯附近的人行道上，敲杖（空格 / F）时，
 *      西侧草地里会传来一个明显不一样的、带方向的声音（低频呻吟 + 耳语噪声）。
 *      敲的位置离草地越近，那声音越清楚。
 *   2. 顺着声音往西走，跨过草地边界（x ≤ -4.75，z 在 -18.6 ~ -11.4 之间），
 *      直接进入隐藏关卡 —— 不加载页面、不切场景、没有过渡动画。
 *
 * ── 隐藏关卡 ──────────────────────────────────────────────
 *   · 进入后：背景声全部清空，只剩一段失真的低频嗡鸣，随着你走远越来越大
 *   · 走满 12 米（或满 20 秒）：巨大的撞车声
 *   · 2.2 秒死寂
 *   · 警报、议论、车流一起炸开；屏幕开始剧烈抖动；血迹溅上屏幕；大字「跑！！」
 *   · 玩家被随机抛到附近 2.5 米内的某处（不会落在盲道上）
 *   · 目标：原路返回 —— 踩回盲道，或回到你走进来的那个点
 *   · 到达后：结局卡片（愧疚 / 逃离），只能重新开始
 *
 * ── 为什么这么做 ──────────────────────────────────────────
 *   触发点只靠"声音不一样"来暗示，没有任何 UI 提示 —— 好奇心才是入口。
 *   撞车后的静音是整段演出里最贵的一秒：先抽掉所有声音，再让混乱砸下来。
 *
 * ── 与其它模块的关系 ──────────────────────────────────────
 *   进入隐藏关卡时会：
 *     · tasks.dispose()   —— 冻结任务，避免普通流程的结算把这段演出掐断
 *     · traffic.reset()    —— 不再随机来车（main 的 tick 里也会跳过）
 *     · voice.stopAll()    —— 掐掉普通提示音
 *     · audio.stopAmbience() / audio.stop() —— 清空环境声，为"死寂"让路
 *   以上在隐藏关卡结束（或刷新）前不会恢复。
 */

import { bus, emit } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as player from '../world/player.js';
import * as scene from '../world/scene.js';
import * as audio from '../audio/engine.js';
import * as tasks from './tasks.js';
import * as traffic from '../world/traffic.js';
import * as voice from '../speech/voice.js';

/* ------------------------- 触发区 ------------------------- */

/** 敲杖能听到异常声的区域（路灯附近的人行道） */
const HINT = Object.freeze({ x: 0, z: -12.8, r: 3.3 });

/** 西侧草地的缺口：走进去就进入隐藏关卡 */
const PORTAL = Object.freeze({ xMin: -7.3, xMax: -4.75, zMin: -18.6, zMax: -11.4 });

/** 异常声的声源（草地深处） */
const ANOMALY_AT = Object.freeze({ x: -6.4, z: -15.2 });

const CRASH_WALK = 12;      // 走这么多米就撞车
const CRASH_TIME = 20;      // 或者走这么久
const SILENCE_SEC = 2.2;    // 撞车后的死寂
const CHAOS_GRACE = 1.6;    // 撞车后多久才允许"回到盲道"判定
const RETURN_R = 2.6;       // 回到入口点的判定半径

const STATE = Object.freeze({
  IDLE: 'idle',
  GROW: 'grow',
  SILENCE: 'silence',
  CHAOS: 'chaos',
  ESCAPED: 'escaped'
});

/* ------------------------- 状态 ------------------------- */

let inited = false;
let phase = STATE.IDLE;
let hinted = false;

let entry = null;        // 进入隐藏关卡时的位置（原路返回的目标）
let lastPos = { x: 0, z: 0 };
let grew = 0;            // 进入后走过的距离
let grewTime = 0;
let silenceT = 0;
let chaosT = 0;

/** 恐怖地图（content/scene_horror.json）与触发参数 */
let horrorScene = null;
let horrorSceneReq = null;
let prevScene = null;    // 进入前的那张地图（scene1 / scene2）的 json
let crashWalk = CRASH_WALK;
let crashTime = CRASH_TIME;

/** 预取恐怖地图 JSON（进入前就备好，切换时零等待） */
function preloadHorrorScene() {
  if (horrorSceneReq) return horrorSceneReq;
  horrorSceneReq = fetch('./content/scene_horror.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => { if (j) horrorScene = j; return j; })
    .catch((err) => { console.warn('[horror] 恐怖地图载入失败：', err.message); return null; });
  return horrorSceneReq;
}

/* ------------------------- 初始化 ------------------------- */

export function init() {
  if (inited || typeof document === 'undefined') return;
  inited = true;

  ensureLayer();

  bus.on(EVENTS.CANE_PROBE, onProbe);
  bus.on(EVENTS.SESSION_START, reset);
  bus.on(EVENTS.SESSION_END, () => { if (phase !== STATE.IDLE) reset(); });

  preloadHorrorScene();

  console.info('[horror] 隐藏关卡已就位（正常流程中可触发）');
}

/* ------------------------- 每帧 ------------------------- */

/**
 * 由 main 的 tick 在主循环末尾调用。
 * @param {number} dt 秒
 * @param {{x:number,z:number}} p 玩家位置
 */
export function update(dt, p) {
  if (!p) return;

  if (phase === STATE.IDLE) {
    if (!inTriggerScene()) return;
    if (inPortal(p)) {
      if (horrorScene) enter(p);
      else preloadHorrorScene();   // 地图还没到，下一帧再进
    }
    return;
  }

  if (phase === STATE.GROW) {
    const step = Math.hypot(p.x - lastPos.x, p.z - lastPos.z);
    if (step < 5) grew += step;          // 忽略 teleport 造成的跳变
    lastPos.x = p.x;
    lastPos.z = p.z;
    grewTime += dt;

    const level = Math.min(1, Math.max(grew / crashWalk, grewTime / crashTime));
    setDroneLevel(level);

    if (grew >= crashWalk || grewTime >= crashTime) triggerCrash(p);
    return;
  }

  if (phase === STATE.SILENCE) {
    silenceT += dt;
    if (silenceT >= SILENCE_SEC) startChaos(p);
    return;
  }

  if (phase === STATE.CHAOS) {
    chaosT += dt;
    applyShake();

    if (chaosT > 4 && runEl && runEl.style.opacity !== '0') runEl.style.opacity = '0';
    if (chaosT > 2.6 && objEl) objEl.style.opacity = '1';

    if (chaosT > CHAOS_GRACE) {
      const back = scene.onTactile(p) ||
        Math.hypot(p.x - entry.x, p.z - entry.z) < RETURN_R;
      if (back) escape();
    }
  }
}

/** 隐藏关卡是否正在进行（供 main 判断要不要屏蔽普通提示、车辆） */
export function isActive() {
  return phase === STATE.GROW || phase === STATE.SILENCE || phase === STATE.CHAOS;
}

export function debugState() {
  return { phase, hinted, grew: Math.round(grew * 10) / 10, grewTime, entry };
}

/* ------------------------- 触发 ------------------------- */

function inPortal(p) {
  return p.x <= PORTAL.xMax && p.x >= PORTAL.xMin &&
         p.z <= PORTAL.zMax && p.z >= PORTAL.zMin;
}

/**
 * 隐藏关是否允许在本场景里触发。
 *
 * 只允许在场景 1（宿舍→教学楼）：那片「西侧草地」只存在于它的地图上。
 * 盲文阅览室（321 关）的走廊和西侧地面恰好落在同一组坐标上，
 * 如果不限定场景，在阅览室里敲杖会听到「西侧草地」的异常回声，
 * 往西走还会直接被拉进恐怖关 —— 那是误触，不是设计。
 */
function inTriggerScene() {
  const cur = scene.getCurrent();
  return !!cur && cur.id === 'dorm_to_teach';
}

/** 在异常区敲杖：西边传来不一样的声音 */
function onProbe() {
  if (phase !== STATE.IDLE) return;
  if (!inTriggerScene()) return;

  const p = player.getState();
  const d = Math.hypot(p.x - HINT.x, p.z - HINT.z);
  if (d > HINT.r) return;

  if (!hinted) {
    hinted = true;
    console.info('[horror] 异常回声：来自西侧草地');
  }

  playAnomaly(1 - d / (HINT.r * 1.6));
}

/* ------------------------- 进入隐藏关卡 ------------------------- */

function enter(p) {
  phase = STATE.GROW;
  grew = 0;
  grewTime = 0;

  // 让普通流程让路
  try { voice.stopAll(); } catch (_) {}
  try { tasks.dispose(); } catch (_) {}
  try { traffic.reset(); } catch (_) {}
  try { audio.stopAmbience(); } catch (_) {}

  // —— 无缝切到恐怖地图「西门外 · 十字路口」——
  // 不刷新页面、不换场景类型，只是 scene.load 另一份 JSON
  const from = scene.getCurrent();
  prevScene = from ? from.json : null;

  let parsed = null;
  try { parsed = scene.load(horrorScene); } catch (_) { parsed = null; }

  if (parsed) {
    emit(EVENTS.SCENE_LOADED, { sceneId: parsed.id, title: parsed.title });

    const st = parsed.start || { x: 0, z: 0, heading: 0 };
    player.teleport(st.x, st.z, st.heading || 0);
    entry = { x: st.x, z: st.z };
    lastPos = { x: st.x, z: st.z };

    const hc = horrorScene.horror || {};
    crashWalk = Number.isFinite(hc.crashWalk) ? hc.crashWalk : CRASH_WALK;
    crashTime = Number.isFinite(hc.crashTime) ? hc.crashTime : CRASH_TIME;

    // 新地图的环境声（车流 / 风）；撞车时会被一并掐掉
    try { audio.playAmbience(parsed.emitters || []); } catch (_) {}
  } else {
    // 地图载不出来：留在原地把演出走完
    entry = { x: p.x, z: p.z };
    lastPos = { x: p.x, z: p.z };
    crashWalk = CRASH_WALK;
    crashTime = CRASH_TIME;
  }

  startDrone();
  console.info('[horror] 进入了隐藏关卡' + (parsed ? '：' + parsed.title : ''));

  // 这里不弹任何 UI —— 只有声音
}

function triggerCrash() {
  phase = STATE.SILENCE;
  silenceT = 0;

  stopDrone();
  try { audio.stop(); } catch (_) {}
  playCrash();
  flash();

  console.info('[horror] 撞车');
}

function startChaos(p) {
  phase = STATE.CHAOS;
  chaosT = 0;

  startChaosAudio(p);
  showBlood();
  showRunText();
  randomizePosition(p);

  console.info('[horror] 冲突声四起 —— 跑');
}

function escape() {
  phase = STATE.ESCAPED;
  stopChaosAudio();
  if (typeof document !== 'undefined') document.body.style.transform = '';
  hideLayer();
  showEnding();

  console.info('[horror] 回到盲道，演出结束');
}

/** 撞车后把玩家丢在附近一小块随机区域；避免直接落在盲道 / 入口上 */
function randomizePosition(p) {
  let target = null;

  for (let i = 0; i < 12; i++) {
    const ang = Math.random() * Math.PI * 2;
    const r = 2.4 + Math.random() * 1.6;
    const x = p.x + Math.cos(ang) * r;
    const z = p.z + Math.sin(ang) * r;

    if (scene.onTactile({ x, z })) continue;
    if (Math.hypot(x - entry.x, z - entry.z) < 3.2) continue;
    target = { x, z };
    break;
  }

  if (!target) {
    const ang = Math.random() * Math.PI * 2;
    target = { x: p.x + Math.cos(ang) * 3, z: p.z + Math.sin(ang) * 3 };
  }

  const heading = p.heading + (Math.random() - 0.5) * 40;
  player.teleport(target.x, target.z, heading);
}

/* ------------------------- 重置 ------------------------- */

export function reset() {
  stopDrone();
  stopChaosAudio();

  if (typeof document !== 'undefined') document.body.style.transform = '';
  hideLayer();

  // 万一在恐怖地图里被重置（重开一局之类），把原来的地图还回去
  const cur = scene.getCurrent();
  if (cur && cur.id === 'horror_crossroad' && prevScene) {
    const back = scene.load(prevScene);
    if (back) emit(EVENTS.SCENE_LOADED, { sceneId: back.id, title: back.title });
    prevScene = null;
  }

  phase = STATE.IDLE;
  hinted = false;
  entry = null;
  grew = 0;
  grewTime = 0;
  silenceT = 0;
  chaosT = 0;
}

/* ============================================================
 * 音频合成
 * ========================================================== */

let ac = null;
let noiseBuffer = null;

function ensureCtx() {
  const c = audio.getContext();
  if (!c) return null;
  ac = c;
  if (ac.state === 'suspended') { try { ac.resume(); } catch (_) {} }
  return ac;
}

function getNoise() {
  if (!ac) return null;
  if (!noiseBuffer || noiseBuffer.sampleRate !== ac.sampleRate) {
    const len = Math.floor(ac.sampleRate * 2);
    noiseBuffer = ac.createBuffer(1, len, ac.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }
  return noiseBuffer;
}

function makeCurve(amount) {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  return curve;
}

function makePanner(x, y, z) {
  const p = ac.createPanner();
  p.panningModel = 'HRTF';
  p.distanceModel = 'inverse';
  p.refDistance = 1.5;
  p.rolloffFactor = 1.3;
  p.maxDistance = 60;

  if (p.positionX) {
    p.positionX.value = x;
    p.positionY.value = y;
    p.positionZ.value = z;
  } else if (typeof p.setPosition === 'function') {
    p.setPosition(x, y, z);
  }
  return p;
}

/* ---- 异常回声 ---- */

function playAnomaly(strength) {
  if (!ensureCtx()) return;

  const s = Math.max(0.25, Math.min(1, strength));
  const t = ac.currentTime;

  const panner = makePanner(ANOMALY_AT.x, 1.1, ANOMALY_AT.z);
  panner.connect(ac.destination);

  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.30 * s, t + 0.22);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 2.6);
  g.connect(panner);

  // 低吟：两个略微失谐的正弦，往下滑
  const o1 = ac.createOscillator();
  o1.type = 'sine';
  o1.frequency.setValueAtTime(207, t);
  o1.frequency.exponentialRampToValueAtTime(138, t + 2.4);

  const o2 = ac.createOscillator();
  o2.type = 'triangle';
  o2.frequency.setValueAtTime(103.5, t);
  o2.frequency.exponentialRampToValueAtTime(69, t + 2.4);

  const vib = ac.createOscillator();
  vib.type = 'sine';
  vib.frequency.value = 4.6;
  const vibG = ac.createGain();
  vibG.gain.value = 5;
  vib.connect(vibG);
  vibG.connect(o1.detune);

  const moanG = ac.createGain();
  moanG.gain.value = 0.55;
  o1.connect(moanG);
  o2.connect(moanG);
  moanG.connect(g);

  // 耳语：带通噪声，慢颤
  const n = ac.createBufferSource();
  n.buffer = getNoise();
  n.loop = true;

  const nf = ac.createBiquadFilter();
  nf.type = 'bandpass';
  nf.frequency.value = 1150;
  nf.Q.value = 0.9;

  const ng = ac.createGain();
  ng.gain.setValueAtTime(0.0001, t);
  ng.gain.exponentialRampToValueAtTime(0.085 * s, t + 0.35);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 2.5);

  const trem = ac.createOscillator();
  trem.type = 'sine';
  trem.frequency.value = 5.4;
  const tremG = ac.createGain();
  tremG.gain.value = 0.04 * s;
  trem.connect(tremG);
  tremG.connect(ng.gain);

  n.connect(nf);
  nf.connect(ng);
  ng.connect(panner);

  o1.start(t); o2.start(t); vib.start(t); n.start(t); trem.start(t);
  o1.stop(t + 2.7); o2.stop(t + 2.7); vib.stop(t + 2.7);
  n.stop(t + 2.7); trem.stop(t + 2.7);

  o1.onended = () => {
    try { panner.disconnect(); g.disconnect(); moanG.disconnect(); nf.disconnect(); ng.disconnect(); } catch (_) {}
  };
}

/* ---- 逐渐变大的失真背景音乐 ---- */

let drone = null;

function startDrone() {
  if (!ensureCtx() || drone) return;

  const t = ac.currentTime;

  const out = ac.createGain();
  out.gain.value = 0.0001;

  const lp = ac.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 180;
  lp.Q.value = 3;

  const shaper = ac.createWaveShaper();
  shaper.curve = makeCurve(6);
  shaper.oversample = '2x';

  const o1 = ac.createOscillator();
  o1.type = 'sawtooth';
  o1.frequency.value = 55;

  const o2 = ac.createOscillator();
  o2.type = 'sawtooth';
  o2.frequency.value = 55.9;

  const o3 = ac.createOscillator();
  o3.type = 'sine';
  o3.frequency.value = 36.7;
  const g3 = ac.createGain();
  g3.gain.value = 0.5;

  const lfo = ac.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 0.11;
  const lfoG = ac.createGain();
  lfoG.gain.value = 12;
  lfo.connect(lfoG);
  lfoG.connect(o1.detune);
  lfoG.connect(o2.detune);

  const n = ac.createBufferSource();
  n.buffer = getNoise();
  n.loop = true;

  const nf = ac.createBiquadFilter();
  nf.type = 'bandpass';
  nf.frequency.value = 1300;
  nf.Q.value = 1.1;

  const ng = ac.createGain();
  ng.gain.value = 0.0001;

  o1.connect(lp);
  o2.connect(lp);
  o3.connect(g3);
  g3.connect(lp);
  lp.connect(shaper);
  shaper.connect(out);
  n.connect(nf);
  nf.connect(ng);
  ng.connect(out);
  out.connect(ac.destination);

  o1.start(t); o2.start(t); o3.start(t); lfo.start(t); n.start(t);

  drone = { out, lp, ng, o1, o2, o3, lfo, n, dead: false };
}

function setDroneLevel(level) {
  if (!drone || !ac) return;

  const t = ac.currentTime;
  const g = 0.035 + 0.33 * level;

  drone.out.gain.setTargetAtTime(g, t, 0.25);
  drone.lp.frequency.setTargetAtTime(190 + 1100 * level * level, t, 0.3);
  drone.ng.gain.setTargetAtTime(0.012 + 0.10 * level, t, 0.3);
  drone.o1.frequency.setTargetAtTime(55 * (1 + 0.12 * level), t, 0.4);
  drone.o2.frequency.setTargetAtTime(55.9 * (1 + 0.12 * level), t, 0.4);
}

function stopDrone() {
  if (!drone || !ac) return;

  const d = drone;
  drone = null;
  d.dead = true;

  try {
    const t = ac.currentTime;
    d.out.gain.cancelScheduledValues(t);
    d.out.gain.setTargetAtTime(0.0001, t, 0.02);

    setTimeout(() => {
      try {
        d.o1.stop(); d.o2.stop(); d.o3.stop(); d.lfo.stop(); d.n.stop();
        d.out.disconnect();
      } catch (_) {}
    }, 200);
  } catch (_) {}
}

/* ---- 撞车 ---- */

function playCrash() {
  if (!ensureCtx()) return;

  const t = ac.currentTime;
  const master = ac.createGain();
  master.gain.value = 1.0;
  master.connect(ac.destination);

  // 1) 白噪冲击
  const n = ac.createBufferSource();
  n.buffer = getNoise();
  n.loop = true;

  const nf = ac.createBiquadFilter();
  nf.type = 'lowpass';
  nf.frequency.setValueAtTime(7000, t);
  nf.frequency.exponentialRampToValueAtTime(140, t + 1.3);

  const ng = ac.createGain();
  ng.gain.setValueAtTime(0.0001, t);
  ng.gain.exponentialRampToValueAtTime(1.0, t + 0.012);
  ng.gain.exponentialRampToValueAtTime(0.0008, t + 1.7);

  n.connect(nf); nf.connect(ng); ng.connect(master);
  n.start(t); n.stop(t + 1.8);

  // 2) 低频轰
  const o = ac.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(95, t);
  o.frequency.exponentialRampToValueAtTime(26, t + 0.55);

  const og = ac.createGain();
  og.gain.setValueAtTime(0.0001, t);
  og.gain.exponentialRampToValueAtTime(1.1, t + 0.02);
  og.gain.exponentialRampToValueAtTime(0.0008, t + 1.6);

  o.connect(og); og.connect(master);
  o.start(t); o.stop(t + 1.7);

  // 3) 金属撞击
  for (let i = 0; i < 6; i++) {
    const m = ac.createOscillator();
    m.type = 'square';
    m.frequency.value = 240 + Math.random() * 900;

    const mg = ac.createGain();
    const tt = t + Math.random() * 0.08;
    mg.gain.setValueAtTime(0.0001, tt);
    mg.gain.exponentialRampToValueAtTime(0.2, tt + 0.004);
    mg.gain.exponentialRampToValueAtTime(0.0005, tt + 0.25 + Math.random() * 0.4);

    m.connect(mg); mg.connect(master);
    m.start(tt); m.stop(tt + 0.8);
  }

  setTimeout(() => { try { master.disconnect(); } catch (_) {} }, 2600);
}

/* ---- 混乱 ---- */

const chaosNodes = [];
let chaosSources = [];

function startChaosAudio(p) {
  if (!ensureCtx()) return;

  stopChaosAudio();

  const t = ac.currentTime;

  // 警笛：锯齿波被一个方波 LFO 来回推
  const sirenOsc = ac.createOscillator();
  sirenOsc.type = 'sawtooth';
  sirenOsc.frequency.value = 760;

  const sirenLfo = ac.createOscillator();
  sirenLfo.type = 'square';
  sirenLfo.frequency.value = 1.15;
  const sirenLfoG = ac.createGain();
  sirenLfoG.gain.value = 210;
  sirenLfo.connect(sirenLfoG);
  sirenLfoG.connect(sirenOsc.frequency);

  const sirenF = ac.createBiquadFilter();
  sirenF.type = 'bandpass';
  sirenF.frequency.value = 900;
  sirenF.Q.value = 1.2;

  const sirenG = ac.createGain();
  sirenG.gain.value = 0.09;

  sirenOsc.connect(sirenF);
  sirenF.connect(sirenG);
  sirenG.connect(ac.destination);

  sirenOsc.start(t);
  sirenLfo.start(t);

  chaosNodes.push({ osc: sirenOsc, lfo: sirenLfo, gain: sirenG, filter: sirenF });

  // 议论声：用现成的 crowd 素材，几个人围在附近
  const spots = [
    { x: p.x + 3.0, z: p.z - 2.5, gain: 0.95 },
    { x: p.x - 2.5, z: p.z + 3.0, gain: 0.8 },
    { x: p.x + 1.0, z: p.z + 4.0, gain: 0.7 }
  ];

  for (const sp of spots) {
    const id = audio.createSource({
      pos: { x: sp.x, z: sp.z },
      audio: 'crowd',
      loop: true,
      gain: sp.gain,
      allowBehind: true
    });
    if (id) chaosSources.push(id);
  }

  const carId = audio.createSource({
    pos: { x: p.x + 5, z: p.z - 1 },
    audio: 'traffic_low',
    loop: true,
    gain: 0.7,
    allowBehind: true
  });
  if (carId) chaosSources.push(carId);
}

function stopChaosAudio() {
  for (const n of chaosNodes.splice(0)) {
    try {
      n.osc.stop();
      n.lfo.stop();
      n.gain.disconnect();
      n.filter.disconnect();
    } catch (_) {}
  }

  for (const id of chaosSources.splice(0)) {
    try { audio.stopSource(id); } catch (_) {}
  }
}

/* ============================================================
 * 画面
 * ========================================================== */

let layer = null;
let bloodCv = null;
let runEl = null;
let objEl = null;
let endEl = null;
let flashEl = null;

function ensureLayer() {
  if (layer || typeof document === 'undefined') return;

  layer = document.createElement('div');
  layer.id = 'horror-layer';
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText =
    'position:fixed;inset:0;z-index:95;pointer-events:none;overflow:hidden;';

  flashEl = document.createElement('div');
  flashEl.style.cssText =
    'position:absolute;inset:0;background:#fff4e6;opacity:0;transition:opacity .5s ease;';
  layer.appendChild(flashEl);

  bloodCv = document.createElement('canvas');
  bloodCv.id = 'horror-blood';
  bloodCv.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;opacity:0;transition:opacity .35s ease;';
  layer.appendChild(bloodCv);

  runEl = document.createElement('div');
  runEl.textContent = '跑！！';
  runEl.style.cssText =
    'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;' +
    'font-size:clamp(72px,15vw,190px);font-weight:900;letter-spacing:.08em;' +
    'color:#d21f1f;text-shadow:0 0 24px rgba(255,0,0,.85),0 0 80px rgba(180,0,0,.6);' +
    'opacity:0;transition:opacity .2s ease;user-select:none;';
  layer.appendChild(runEl);

  objEl = document.createElement('div');
  objEl.textContent = '原路返回 —— 回到盲道';
  objEl.style.cssText =
    'position:absolute;left:0;right:0;bottom:8vh;text-align:center;' +
    'font:600 15px/1.4 system-ui,sans-serif;letter-spacing:.18em;' +
    'color:rgba(230,200,200,.72);opacity:0;transition:opacity .6s ease;';
  layer.appendChild(objEl);

  endEl = document.createElement('div');
  endEl.style.cssText =
    'position:absolute;inset:0;display:none;align-items:center;justify-content:center;' +
    'background:rgba(3,1,1,.92);pointer-events:auto;';
  endEl.innerHTML =
    '<div style="max-width:min(560px,86vw);text-align:center;font:16px/1.9 system-ui,sans-serif;color:#b9a3a3;">' +
      '<div style="font-size:13px;letter-spacing:.3em;color:#7b4a4a;margin-bottom:18px;">你 跑 回 了 盲 道</div>' +
      '<div style="font-size:26px;font-weight:700;color:#e3cccc;letter-spacing:.06em;margin-bottom:22px;">' +
        '那一声刹车，没有跟着你回来。' +
      '</div>' +
      '<p style="margin:0 0 10px;">你只是多走了几步。</p>' +
      '<p style="margin:0 0 26px;color:#c98f8f;">他们却没能再站起来。</p>' +
      '<p style="margin:0 0 30px;color:#7d6868;font-size:14px;">' +
        '警笛、议论、脚步声 —— 都留在了身后。<br>可你知道，它们不会真的消失。' +
      '</p>' +
      '<button id="horror-restart" type="button" ' +
        'style="pointer-events:auto;padding:10px 28px;border:1px solid #6b3232;background:#1a0c0c;' +
        'color:#d9b3b3;font-size:15px;letter-spacing:.2em;cursor:pointer;">重新开始</button>' +
    '</div>';

  layer.appendChild(endEl);
  document.body.appendChild(layer);

  const btn = endEl.querySelector('#horror-restart');
  if (btn) btn.addEventListener('click', () => location.reload());
}

function showEnding() {
  if (!endEl) return;
  endEl.style.display = 'flex';
  const btn = endEl.querySelector('#horror-restart');
  if (btn) btn.focus();
}

/** 撞车瞬间的白闪 */
function flash() {
  if (!flashEl) return;
  flashEl.style.transition = 'opacity .05s ease';
  flashEl.style.opacity = '0.85';
  setTimeout(() => {
    flashEl.style.transition = 'opacity .7s ease';
    flashEl.style.opacity = '0';
  }, 70);
}

function showRunText() {
  if (!runEl) return;
  runEl.style.opacity = '1';
  if (objEl) objEl.style.opacity = '0';
}

function hideLayer() {
  if (!layer) return;
  if (bloodCv) { bloodCv.style.opacity = '0'; }
  if (runEl) runEl.style.opacity = '0';
  if (objEl) objEl.style.opacity = '0';
  if (endEl) endEl.style.display = 'none';
  if (flashEl) flashEl.style.opacity = '0';
}

/* ---- 血迹 ---- */

function showBlood() {
  if (!bloodCv) return;
  drawBloodSplatter(bloodCv);
  bloodCv.style.opacity = '1';
}

function drawBloodSplatter(cv) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  cv.width = Math.round(w * dpr);
  cv.height = Math.round(h * dpr);

  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);

  const cx = w * (0.58 + Math.random() * 0.10);
  const cy = h * (0.34 + Math.random() * 0.08);
  const base = Math.min(w, h);

  const red = () =>
    `rgba(${72 + Math.floor(Math.random() * 46)}, ${Math.floor(Math.random() * 9)}, ${Math.floor(Math.random() * 6)}, ${0.8 + Math.random() * 0.18})`;

  // 主血块
  for (let i = 0; i < 70; i++) {
    const ang = Math.random() * Math.PI * 2;
    const dist = Math.pow(Math.random(), 0.7) * base * 0.13;
    const rad = base * (0.02 + Math.random() * 0.07);
    g.fillStyle = red();
    g.beginPath();
    g.ellipse(
      cx + Math.cos(ang) * dist,
      cy + Math.sin(ang) * dist * 0.8,
      rad * (0.7 + Math.random() * 0.6),
      rad,
      Math.random() * Math.PI,
      0,
      Math.PI * 2
    );
    g.fill();
  }

  // 飞溅的细点
  for (let i = 0; i < 260; i++) {
    const ang = Math.random() * Math.PI * 2;
    const dist = base * (0.05 + Math.pow(Math.random(), 1.8) * 0.55);
    const rad = Math.max(0.6, base * 0.011 * (1 - dist / (base * 0.6)) * Math.random());
    g.fillStyle = red();
    g.beginPath();
    g.arc(cx + Math.cos(ang) * dist * 1.4, cy + Math.sin(ang) * dist * 0.9, rad, 0, Math.PI * 2);
    g.fill();
  }

  // 往下淌的
  for (let i = 0; i < 6; i++) {
    const x = cx + (Math.random() - 0.5) * base * 0.24;
    const y0 = cy + base * 0.03;
    const len = base * (0.08 + Math.random() * 0.3);
    const wd = base * (0.004 + Math.random() * 0.012);

    g.fillStyle = red();
    g.beginPath();
    if (typeof g.roundRect === 'function') g.roundRect(x - wd / 2, y0, wd, len, wd / 2);
    else g.rect(x - wd / 2, y0, wd, len);
    g.fill();

    g.beginPath();
    g.arc(x, y0 + len, wd * 0.8, 0, Math.PI * 2);
    g.fill();
  }
}

/* ---- 抖动 ---- */

function applyShake() {
  if (typeof document === 'undefined') return;

  const s = 16;
  const dx = (Math.random() * 2 - 1) * s;
  const dy = (Math.random() * 2 - 1) * s * 0.7;
  const rot = (Math.random() * 2 - 1) * 1.1;

  document.body.style.transform =
    `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) rotate(${rot.toFixed(2)}deg)`;
}

export default { init, update, isActive, reset, debugState };
