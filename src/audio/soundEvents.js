/**
 * SoundEventBus —— 双模态环境声音显示的统一事件总线
 *
 * Part A（字幕列表）和 Part B（声纹/方向 HUD）消费的是【同一个】事件对象。
 * 这个模块不碰 DOM、不碰渲染，只做四件事：
 *
 *   1. SoundEvent 的规范化（schema 见下方 makeEvent）
 *   2. 事件注册 / 去重合并 / TTL 过期
 *   3. BlindPathClassifier：普通脚步 vs 盲道脚步
 *   4. SubtitleMapper：数据驱动的字幕文本
 *   6. WaveformEnvelope：按 waveformProfile 产出包络采样点
 *
 * 所有阈值/映射/颜色/TTL/优先级都在 content/sound-config.json 里。
 */

import { bearingTo, distToSegment, vecToHeading, angleDiff } from '../core/vec.js';
import * as scene from '../world/scene.js';

/* ------------------------- 配置 ------------------------- */

const CONFIG_URL = new URL('../../content/sound-config.json', import.meta.url);

let config = null;
let configPromise = null;

/** 内置兜底：配置文件加载失败时仍能工作 */
const FALLBACK = {
  events: {
    crowd: { priority: 45, ttlMs: 2400, waveformProfile: 'cloud', frequencyBand: 'low-mid', transientType: 'sustained', duration: 1800, intensity: 0.4, confidence: 0.8, diffuse: true },
    traffic: { priority: 40, ttlMs: 2200, waveformProfile: 'ripple', frequencyBand: 'low', transientType: 'sustained', duration: 1800, intensity: 0.35, confidence: 0.8 },
    horn: { priority: 90, ttlMs: 2600, waveformProfile: 'spike', frequencyBand: 'broad', transientType: 'spike', duration: 700, intensity: 0.95, confidence: 0.95 },
    footstep: { priority: 30, ttlMs: 800, waveformProfile: 'pulse', frequencyBand: 'low-mid', transientType: 'short', duration: 180, intensity: 0.35, confidence: 0.85, isBlindPathFootstep: false },
    blindpath: { priority: 72, ttlMs: 1100, waveformProfile: 'sharpPulse', frequencyBand: 'high', transientType: 'short', duration: 140, intensity: 0.8, confidence: 0.92, isBlindPathFootstep: true },
    cane: { priority: 82, ttlMs: 1200, waveformProfile: 'sharpPulse', frequencyBand: 'high', transientType: 'spike', duration: 120, intensity: 0.85, confidence: 0.95, isBlindPathFootstep: true },
    wind: { priority: 20, ttlMs: 2000, waveformProfile: 'ripple', frequencyBand: 'low', transientType: 'sustained', duration: 1600, intensity: 0.2, confidence: 0.7 },
    bell: { priority: 65, ttlMs: 1600, waveformProfile: 'ping', frequencyBand: 'high', transientType: 'short', duration: 400, intensity: 0.7, confidence: 0.9 },
    door: { priority: 55, ttlMs: 1800, waveformProfile: 'pulse', frequencyBand: 'low-mid', transientType: 'short', duration: 500, intensity: 0.6, confidence: 0.85 },
    page_turn: { priority: 36, ttlMs: 1400, waveformProfile: 'cloud', frequencyBand: 'high', transientType: 'short', duration: 550, intensity: 0.32, confidence: 0.75 },
    writing: { priority: 34, ttlMs: 2200, waveformProfile: 'ripple', frequencyBand: 'high', transientType: 'sustained', duration: 1600, intensity: 0.3, confidence: 0.75 },
    tactile_turn: { priority: 76, ttlMs: 1200, waveformProfile: 'sharpPulse', frequencyBand: 'high', transientType: 'short', duration: 180, intensity: 0.85, confidence: 0.95, isBlindPathFootstep: true }
  },
  classifier: {
    suspicionConfidence: 0.6,
    blindPath: { surfaces: ['tactile', 'tactile_turn'] },
    plain: { surfaces: ['concrete', 'grass'] }
  },
  subtitle: {
    enabledByDefault: false, maxRows: 8, defaultTtlMs: 2400, mergeWindowMs: 900, directionDeadzoneDeg: 20,
    arrows: { left: '<', right: '>', front: '^', back: 'v', center: '' },
    lines: {
      crowd: ['同学：喧闹', '人群：交谈', '同学：笑声'],
      traffic: ['汽车：车流'],
      horn: ['汽车：鸣笛', '汽车：长按喇叭', '汽车：警示鸣笛'],
      footstep: ['人行道：脚步声', '人行道：多人脚步'],
      blindpath: ['盲道：脚步声', '盲道：导盲砖敲击', '【盲道】脚步声', '盲道：疑似脚步声'],
      tactile_turn: ['盲道：提示砖', '盲道：拐角提示砖', '【盲道】提示砖'],
      cane: ['盲道：导盲砖敲击', '【盲道】盲杖敲击'],
      wind: ['风：风声'], bell: ['自行车：铃'], door: ['门：锁芯转动', '门：打开'],
      page_turn: ['阅览室：翻书声'], writing: ['阅览室：写字声']
    }
  },
  soundprint: {
    enabledByDefault: false, maxEvents: 8, clusterAngleDeg: 18, ringRadiusFrac: 0.33, arcSpanDeg: 26,
    nearDistance: 2.0, farDistance: 14.0,
    colors: { crowd: '#59c9c0', traffic: '#c98b52', horn: '#ff4a4a', footstep: '#aebdd0', blindpath: '#ffd166', tactile_turn: '#f5a65b', cane: '#ffe08a', wind: '#6f93c4', bell: '#b79cff', door: '#8fd6a4', page_turn: '#d9c7a3', writing: '#cdb98a' },
    profiles: {
      spike: { bars: 14, width: 0.9, attack: 0.15 }, cloud: { bars: 24, width: 0.55, attack: 0.4 },
      pulse: { bars: 8, width: 0.8, attack: 0.2 }, sharpPulse: { bars: 10, width: 0.5, attack: 0.08 },
      ripple: { bars: 18, width: 0.6, attack: 0.35 }, ping: { bars: 10, width: 0.6, attack: 0.1 }
    }
  },
  a11y: { storageKey: 'blindbox.a11y.v1', defaults: { subtitles: false, soundprint: false, vibration: false, audioCue: false }, keys: { subtitles: 'F2', soundprint: 'F3', vibration: 'F4', audioCue: 'F6' } }
};

/**
 * 载入 content/sound-config.json。
 * 失败（file:// / 离线缺文件）就退回内置兜底，不影响游戏。
 */
export function loadConfig() {
  if (config) return Promise.resolve(config);
  if (configPromise) return configPromise;

  configPromise = (async () => {
    try {
      const res = await fetch(CONFIG_URL, { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      config = mergeDeep(structuredClone(FALLBACK), json);
    } catch (err) {
      console.warn('[sound] 配置加载失败，使用内置默认值：', err.message);
      config = structuredClone(FALLBACK);
    }
    return config;
  })();

  return configPromise;
}

export function setConfig(cfg) { config = cfg; }
export function getConfig() { return config || FALLBACK; }

function mergeDeep(base, over) {
  if (!over || typeof over !== 'object') return base;
  for (const k of Object.keys(over)) {
    const v = over[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      mergeDeep(base[k], v);
    } else {
      base[k] = v;
    }
  }
  return base;
}

/* ------------------------- 方向 ------------------------- */

/** 把角度归一化到 (-180, 180] */
export function normalizeAngle(a) {
  let x = ((a + 180) % 360 + 360) % 360 - 180;
  if (x === -180) x = 180;
  return x;
}

/** 从玩家指向声源的相对方位角（度；0=正前，正=右，负=左） */
export function bearingDeg(player, target) {
  if (!player || !target) return 0;
  return normalizeAngle(bearingTo(
    { x: player.x, z: player.z },
    player.heading || 0,
    { x: target.x, z: target.z }
  ));
}

export function directionLabel(angle, deadzone = null) {
  const cfg = getConfig();
  const dz = deadzone == null ? (cfg.subtitle && cfg.subtitle.directionDeadzoneDeg) || 20 : deadzone;
  const a = normalizeAngle(angle);
  if (Math.abs(a) <= dz) return 'C';
  return a > 0 ? 'R' : 'L';
}

function arrowFor(angle) {
  const cfg = getConfig();
  const arrows = (cfg.subtitle && cfg.subtitle.arrows) || { left: '<', right: '>', front: '^', back: 'v', center: '' };
  const dz = (cfg.subtitle && cfg.subtitle.directionDeadzoneDeg) || 20;
  const a = normalizeAngle(angle);
  if (Math.abs(a) <= dz) return arrows.center || '';
  if (Math.abs(a) >= 180 - dz) return arrows.back || 'v';
  return a < 0 ? arrows.left : arrows.right;
}

/* ------------------------- Bus ------------------------- */

let seq = 0;
const active = new Map();   // key -> SoundEvent
const subscribers = new Set();

function nowMs() {
  return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}

function notify() {
  for (const fn of subscribers) {
    try { fn(getActive()); } catch (err) { console.warn('[sound] subscriber error', err); }
  }
}

export function subscribe(fn) {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

/**
 * 规范化 + 合并 + 入队。
 * @param {Partial<SoundEvent>} partial
 * @returns {SoundEvent|null}
 */
export function publish(partial) {
  if (!partial || !partial.category) return null;

  const cfg = getConfig();
  const preset = (cfg.events && cfg.events[partial.category]) || {};

  const t = nowMs();
  const angle = Number.isFinite(partial.directionAngle) ? normalizeAngle(partial.directionAngle) : 0;
  const distance = Number.isFinite(partial.distance) ? partial.distance : 0;

  const ev = {
    eventId: 'se_' + (++seq),
    category: partial.category,
    subCategory: partial.subCategory || 'default',
    sourceName: partial.sourceName || '',
    actionText: partial.actionText || '',
    subtitleTag: partial.subtitleTag || '',
    directionAngle: angle,
    directionLabel: partial.directionLabel || directionLabel(angle),
    distance,
    intensity: clamp01(num(partial.intensity, preset.intensity, 0.5)),
    confidence: clamp01(num(partial.confidence, preset.confidence, 0.8)),
    waveformProfile: partial.waveformProfile || preset.waveformProfile || 'pulse',
    frequencyBand: partial.frequencyBand || preset.frequencyBand || 'mid',
    transientType: partial.transientType || preset.transientType || 'short',
    duration: num(partial.duration, preset.duration, 300),
    surfaceType: partial.surfaceType || null,
    isBlindPathFootstep: partial.isBlindPathFootstep != null
      ? !!partial.isBlindPathFootstep
      : !!preset.isBlindPathFootstep,
    priority: num(partial.priority, preset.priority, 50),
    timestamp: t,
    sourcePosition: partial.sourcePosition || null,
    ttl: num(partial.ttl, preset.ttlMs, (cfg.subtitle && cfg.subtitle.defaultTtlMs) || 2400),
    count: 1,
    variantSeed: partial.variantSeed != null ? partial.variantSeed : (seq * 7 + 3)
  };

  // —— 去重合并：同类同方向，短时重复只刷新 TTL ——
  const mergeWindow = (cfg.subtitle && cfg.subtitle.mergeWindowMs) || 900;
  const bucket = Math.round(angle / 45);
  const key = `${ev.category}|${ev.subCategory}|${bucket}`;
  const prev = active.get(key);

  if (prev && t - prev.timestamp < mergeWindow) {
    prev.timestamp = t;
    prev.ttl = ev.ttl;
    prev.distance = ev.distance;
    prev.directionAngle = angle;
    prev.directionLabel = ev.directionLabel;
    prev.intensity = Math.max(prev.intensity, ev.intensity);
    prev.confidence = Math.max(prev.confidence, ev.confidence);
    prev.count += 1;
    prev.eventId = ev.eventId;
    notify();
    return prev;
  }

  active.set(key, ev);

  // 上限：按优先级淘汰过多的活跃事件
  const maxActive = Math.max(cfg.soundprint?.maxEvents || 8, cfg.subtitle?.maxRows || 8) + 4;
  if (active.size > maxActive) {
    const sorted = [...active.values()].sort((a, b) => a.priority - b.priority || a.timestamp - b.timestamp);
    while (active.size > maxActive) {
      const victim = sorted.shift();
      for (const [k, v] of active) if (v === victim) { active.delete(k); break; }
    }
  }

  notify();
  return ev;
}

function num(a, b, c) {
  if (Number.isFinite(a)) return a;
  if (Number.isFinite(b)) return b;
  return c;
}
function clamp01(v) { return Math.max(0, Math.min(1, v)); }

/** 每帧调用：过期清理 */
export function tick() {
  const t = nowMs();
  let changed = false;
  for (const [k, ev] of active) {
    if (t - ev.timestamp > ev.ttl) {
      active.delete(k);
      changed = true;
    }
  }
  if (changed) notify();
}

export function getActive() {
  return [...active.values()];
}

export function getRemaining(ev) {
  return Math.max(0, ev.ttl - (nowMs() - ev.timestamp));
}

export function clear() {
  active.clear();
  notify();
}

/* ------------------------- BlindPathClassifier ------------------------- */

/**
 * 脚步分类。
 *
 * 输入的是脚步产生时的路面、以及可选的声学特征（frequencyBand / transientType）。
 * 规则来自配置 classifier：
 *   · surfaceType === 'tactile' → 盲道脚步（high confidence）
 *   · surfaceType 属于普通路面 → 普通脚步
 *   · 特征不足或互相矛盾 → isBlindPathFootstep=true 但 confidence < 阈值（「疑似」）
 */
export function classifyFootstep(surfaceType, extras = {}) {
  const cfg = getConfig();
  const df = (cfg.classifier && cfg.classifier.suspicionConfidence) || 0.6;
  const blindSurfaces = cfg.classifier?.blindPath?.surfaces || ['tactile', 'tactile_turn'];
  const plainSurfaces = cfg.classifier?.plain?.surfaces || ['concrete', 'grass'];

  const isTactile = blindSurfaces.includes(surfaceType);
  const isPlain = plainSurfaces.includes(surfaceType);

  if (isTactile) {
    return {
      isBlindPathFootstep: true,
      confidence: extras.confidence != null ? extras.confidence : 0.92,
      surfaceType,
      suspected: false
    };
  }

  if (isPlain) {
    return { isBlindPathFootstep: false, confidence: 0.88, surfaceType, suspected: false };
  }

  // 不知道是什么路面：给一个低置信度，UI 上显示「疑似」
  return { isBlindPathFootstep: true, confidence: df * 0.6, surfaceType, suspected: true };
}

/* ------------------------- SubtitleMapper ------------------------- */

const hashes = new WeakMap();

function hashString(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/**
 * SoundEvent → 字幕文本（不含箭头）。
 * 映射完全由 config.subtitle.lines 决定；同一 category 可给多条候选轮换。
 */
export function subtitleText(ev) {
  const cfg = getConfig();
  const lines = (cfg.subtitle && cfg.subtitle.lines) || {};
  const list = lines[ev.category] || [ev.sourceName + '：' + ev.actionText];
  const idx = (ev.variantSeed + hashString(ev.subCategory)) % list.length;
  return list[idx];
}

/** 完整一行：`< 同学：喧闹`（左）/ `汽车：鸣笛 >`（右）/ `人声 … v`（后） */
export function formatSubtitle(ev) {
  const text = subtitleText(ev) + (ev.subtitleTag ? ' ' + ev.subtitleTag : '');
  const cfg = getConfig();
  const arrows = (cfg.subtitle && cfg.subtitle.arrows) || { left: '<', right: '>', front: '^', back: 'v', center: '' };
  const dz = (cfg.subtitle && cfg.subtitle.directionDeadzoneDeg) || 20;
  const a = normalizeAngle(ev.directionAngle);

  if (Math.abs(a) <= dz) return text;                 // 正前：省略箭头
  if (Math.abs(a) >= 180 - dz) return text + ' ' + (arrows.back || 'v');
  return a < 0 ? (arrows.left || '<') + ' ' + text : text + ' ' + (arrows.right || '>');
}

/* ------------------------- WaveformEnvelope ------------------------- */

/**
 * 按 waveformProfile 返回一组 0..1 的包络采样。
 * @param {string} profile 'spike'|'cloud'|'pulse'|'sharpPulse'|'ripple'|'ping'
 * @param {number} phase  相位（毫秒或秒，用于轻微呼吸）
 * @param {number} seed   变体种子（不同事件形状略有不同）
 * @param {number} [bars] 采样条数（默认取配置）
 * @returns {number[]}
 */
export function envelopeFor(profile, phase = 0, seed = 0, bars = null) {
  const cfg = getConfig();
  const meta = (cfg.soundprint && cfg.soundprint.profiles && cfg.soundprint.profiles[profile]) || { bars: 10 };
  const n = bars || meta.bars || 10;
  const out = new Array(n).fill(0.3);
  const rnd = (i) => frac(Math.sin((seed * 12.9898 + i * 78.233) * 43758.5453));
  const t = phase;

  for (let i = 0; i < n; i++) {
    const u = n === 1 ? 0.5 : i / (n - 1);
    const center = 1 - Math.abs(u * 2 - 1);       // 0 两端 → 1 中间

    switch (profile) {
      case 'spike':
        out[i] = Math.max(0.08, Math.pow(center, 3) + 0.12 * Math.sin(t * 0.02 + i));
        break;
      case 'cloud':
        out[i] = 0.25 + 0.3 * Math.abs(Math.sin(i * 0.9 + t * 0.006 + seed)) + 0.18 * rnd(i);
        break;
      case 'pulse':
        out[i] = Math.max(0.05, center * (0.75 + 0.25 * Math.sin(t * 0.03 + i * 0.5)));
        break;
      case 'sharpPulse':
        out[i] = Math.max(0.06, Math.pow(center, 7) * 1.35 + 0.08 * (i % 2));
        break;
      case 'ripple':
        out[i] = 0.35 + 0.22 * Math.sin(u * Math.PI * 3 + t * 0.004 + seed);
        break;
      case 'ping':
        out[i] = Math.max(0.04, Math.pow(center, 2) * (0.6 + 0.4 * Math.cos(t * 0.01 + i * 0.6)));
        break;
      default:
        out[i] = 0.4;
    }
    out[i] = Math.max(0, Math.min(1, out[i]));
  }

  return out;
}

function frac(x) { return x - Math.floor(x); }

/* ------------------------- 常用事件构造器 ------------------------- */

/**
 * 盲道声纹的方向：取离玩家最近的一段盲道，把它的走向换算成相对玩家朝向的角度。
 * 盲道是一条可以双向行走的带，所以把走向折回前向半平面（-90°..90°）。
 */
export function blindPathAngle(playerState) {
  if (!playerState) return 0;
  const cur = scene.getCurrent();
  if (!cur || !Array.isArray(cur.tactilePaths) || cur.tactilePaths.length === 0) return 0;

  let best = null;
  for (const path of cur.tactilePaths) {
    const pts = path.points || [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const d = distToSegment(playerState, a, b).distance;
      if (!best || d < best.distance) best = { distance: d, a, b };
    }
  }
  if (!best) return 0;

  const dx = best.b.x - best.a.x;
  const dz = best.b.z - best.a.z;
  if (Math.hypot(dx, dz) < 1e-6) return 0;

  let rel = angleDiff(vecToHeading({ x: dx, z: dz }), playerState.heading || 0);
  if (rel > 90) rel -= 180;
  else if (rel < -90) rel += 180;
  return Math.round(rel * 100) / 100;
}

/** 每帧刷新活跃的盲道声纹方向（legacy 声层用） */
export function refreshBlindDirections(playerState) {
  if (!playerState) return 0;

  let hasBlind = false;
  for (const ev of active.values()) {
    if (ev.isBlindPathFootstep || ev.category === 'cane') { hasBlind = true; break; }
  }
  if (!hasBlind) return 0;

  const angle = blindPathAngle(playerState);
  const onPath = !!(scene.getCurrent() && scene.onTactile(playerState));
  let changed = 0;

  for (const ev of active.values()) {
    let next = null;
    if (ev.category === 'cane') next = onPath ? angle : 0;
    else if (ev.isBlindPathFootstep) next = angle;
    if (next !== null && ev.directionAngle !== next) {
      ev.directionAngle = next;
      changed++;
    }
  }
  return changed;
}

export function footstepEvent(playerState, surfaceType) {
  const cls = classifyFootstep(surfaceType);
  const isBlind = cls.isBlindPathFootstep;
  // 提示砖单独一类：字幕里能看出「我踩到的是圆点提示砖了」
  const cat = surfaceType === 'tactile_turn' && isBlind
    ? 'tactile_turn'
    : (isBlind ? 'blindpath' : 'footstep');

  return publish({
    category: cat,
    subCategory: cat === 'tactile_turn' ? 'turn' : (isBlind ? (cls.suspected ? 'suspected' : 'step') : 'step'),
    sourceName: cat === 'tactile_turn' ? '盲道提示砖' : (isBlind ? '盲道' : '人行道'),
    actionText: '脚步声',
    // 普通脚步在脚下（不表达方向）；盲道 / 提示砖的方向 = 盲道本身的走向
    directionAngle: isBlind ? blindPathAngle(playerState) : 0,
    distance: 0,
    intensity: isBlind ? 0.8 : 0.35,
    confidence: cls.confidence,
    surfaceType,
    isBlindPathFootstep: isBlind,
    subtitleTag: cls.suspected ? '（疑似）' : '',
    waveformProfile: isBlind ? 'sharpPulse' : 'pulse',
    frequencyBand: isBlind ? 'high' : 'low-mid',
    transientType: 'short',
    sourcePosition: { x: playerState.x, z: playerState.z }
  });
}

export function caneEvent(playerState) {
  const onPath = !!(playerState && (playerState.surface === 'tactile' || scene.onTactile(playerState)));
  return publish({
    category: 'cane',
    subCategory: 'cane-tap',
    sourceName: '盲道',
    actionText: '盲杖敲击',
    // 站在盲道上敲杖时，声纹顺着盲道走向；不在盲道上就指正前
    directionAngle: onPath ? blindPathAngle(playerState) : 0,
    distance: 0,
    intensity: 0.85,
    confidence: 0.95,
    surfaceType: playerState.surface || null,
    isBlindPathFootstep: true,
    waveformProfile: 'sharpPulse',
    frequencyBand: 'high',
    transientType: 'spike'
  });
}

export function hornEvent(playerState, car) {
  const angle = bearingDeg(playerState, { x: car.x, z: car.z });
  const distance = Math.hypot(car.x - playerState.x, car.z - playerState.z);
  return publish({
    category: 'horn',
    subCategory: car.long ? 'long' : 'short',
    sourceName: '汽车',
    actionText: '鸣笛',
    directionAngle: angle,
    distance,
    intensity: 0.95,
    confidence: 0.95,
    waveformProfile: 'spike',
    frequencyBand: 'broad',
    transientType: 'spike',
    sourcePosition: { x: car.x, z: car.z }
  });
}

/**
 * 环境声源采样：emitter = { id, pos:[x,z], audio, gain }
 */
export function emitterEvent(playerState, emitter) {
  const map = {
    crowd: 'crowd', traffic_low: 'traffic', wind: 'wind', bike_bell: 'bell',
    // 阅览室的一次性环境声
    page_turn_a: 'page_turn', page_turn_b: 'page_turn',
    writing_a: 'writing', writing_b: 'writing'
  };
  const cat = map[emitter.audio];
  if (!cat) return null;

  const pos = { x: emitter.pos[0], z: emitter.pos[1] };
  const distance = Math.hypot(pos.x - playerState.x, pos.z - playerState.z);
  const angle = bearingDeg(playerState, pos);

  const sourceNames = {
    crowd: '同学', traffic_low: '汽车', wind: '风', bike_bell: '自行车',
    page_turn_a: '阅览室', page_turn_b: '阅览室', writing_a: '阅览室', writing_b: '阅览室'
  };
  const actionTexts = {
    crowd: '喧闹', traffic_low: '车流', wind: '风声', bike_bell: '铃声',
    page_turn_a: '翻书声', page_turn_b: '翻书声', writing_a: '写字声', writing_b: '写字声'
  };

  return publish({
    category: cat,
    subCategory: 'ambient',
    sourceName: sourceNames[emitter.audio],
    actionText: actionTexts[emitter.audio],
    directionAngle: angle,
    distance,
    intensity: Math.min(1, 0.25 + (emitter.gain || 0.5) * 0.7),
    confidence: 0.8,
    waveformProfile: cat === 'crowd' ? 'cloud' : cat === 'wind' ? 'ripple' : cat === 'bell' ? 'ping' : cat === 'page_turn' ? 'cloud' : 'ripple',
    frequencyBand: cat === 'crowd' ? 'low-mid' : cat === 'wind' ? 'low' : cat === 'bell' ? 'high' : (cat === 'page_turn' || cat === 'writing') ? 'high' : 'low',
    transientType: cat === 'page_turn' ? 'short' : 'sustained',
    sourcePosition: pos
  });
}

export default {
  loadConfig, setConfig, getConfig,
  publish, tick, getActive, getRemaining, subscribe, clear,
  classifyFootstep, subtitleText, formatSubtitle, envelopeFor,
  directionLabel, bearingDeg, blindPathAngle, refreshBlindDirections,
  footstepEvent, caneEvent, hornEvent, emitterEvent
};
