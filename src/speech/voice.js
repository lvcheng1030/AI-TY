/**
 * T5 · 台词播放
 *
 * 负责人：T5（见 docs/tasks.md）
 *
 * 设计：台词在构建期全部合成为 mp3（见 tools/tts_build.py），运行时只播放。
 * 换来零延迟、断网可用、音色统一。
 *
 * 本模块负责三件事：
 *   1. 播放队列与【优先级打断】—— 紧急提示不能被旁白堵住
 *   2. 缺文件时回退到浏览器 TTS，并明确报告缺哪个
 *   3. 播放状态广播（供 UI 显示"正在播报"）
 */

import { bus, emit } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';

/** 优先级：数字越大越优先 */
export const PRIORITY = Object.freeze({
  NARRATION: 0,   // 旁白
  HINT: 1,        // 提示
  URGENT: 2       // 紧急（碰撞、偏离）
});

/** 同一句连续播报的最小间隔（秒）——防止被事件风暴瞬间重复触发 */
const REPEAT_GUARD = 0.8;

const BASE = './assets/voice';
const EXT = '.mp3';

/* ------------------------- 状态 ------------------------- */

let ctx = null;
let master = null;
const buffers = new Map();   // lineId -> AudioBuffer
const missing = new Set();

/** 当前正在播放：{ lineId, priority, source, startedAt } */
let current = null;

/** 等待播放的队列 */
let queue = [];

let lastSpokenAt = 0;
let lastSpokenId = null;
let inited = false;

/* ------------------------- 文字兜底（缺 mp3 时） ------------------------- */

/**
 * 缺 mp3 时给浏览器 TTS 念的台词文本：lineId -> text。
 * 来自构建产物 content/lines.json（与 lines.csv 同源，由 tools/tts_build.py 写出）。
 */
let lineTexts = new Map();
let lineTextsPromise = null;

/** 文字 TTS 的兜底计时器（onend/onerror 不来时也要发 SPEAK_ENDED）。 */
let ttsGuard = 0;

function loadLineTexts() {
  if (lineTextsPromise || typeof fetch !== 'function') {
    return lineTextsPromise || Promise.resolve(lineTexts);
  }
  try {
    lineTextsPromise = fetch('./content/lines.json', { cache: 'force-cache' })
      .then((r) => (r && r.ok ? r.json() : {}))
      .catch(() => ({}))
      .then((j) => {
        for (const [id, text] of Object.entries(j || {})) {
          if (typeof text === 'string' && text) lineTexts.set(id, text);
        }
        return lineTexts;
      });
  } catch (_) {
    lineTextsPromise = Promise.resolve(lineTexts);
  }
  return lineTextsPromise;
}

/* ------------------------- 初始化 ------------------------- */

/**
 * 初始化。可传入已有的 AudioContext 复用 ——
 * 浏览器对同时存在的 AudioContext 数量有限制（通常 6 个），
 * 所以必须复用 T1 创建的那个，而不是自己再建一个。
 *
 * @param {AudioContext} [audioContext]
 */
export function init(audioContext = null) {
  if (inited) {
    if (audioContext) attachContext(audioContext);
    return { ok: true, reused: true };
  }

  if (audioContext) {
    attachContext(audioContext);
  }
  // 刻意【不】在这里自建 AudioContext。
  //
  // 曾经的实现会在 init 时 new 一个 context，等 T1 解锁后再由主线��注入它的 context：
  // attachContext 只改 ctx 变量、不重建 master，于是 master 留在旧 context 上，
  // 播放时 src（新 context）连 master（旧 context）→ InvalidAccessError。
  // 本机试运行（Edge 158，2026-11-24）里这条错误让【所有任务台词都播不出来】。

  bus.on(EVENTS.SPEAK, (p) => {
    if (p && p.lineId) speak(p.lineId, { priority: p.priority });
  });

  // 文字兜底用的台词文本：异步拿，拿不到也不阻塞启动（缺 mp3 时只是没文本可念）。
  loadLineTexts();

  inited = true;

  if (!ctx) {
    console.warn('[T5] 尚未注入 AudioContext，台词暂时回退到浏览器 TTS');
    return { ok: false, reason: 'no-context' };
  }
  return { ok: true };
}

/** 注入 AudioContext。T1 解锁音频后调用，避免创建第二个 context。 */
export function attachContext(audioContext) {
  if (!audioContext || ctx === audioContext) return;

  // 换 context 时必须重建 master：AudioNode 不能跨 context 连接。
  if (master) {
    try { master.disconnect(); } catch (_) { /* 已断开 */ }
    master = null;
  }

  ctx = audioContext;
  master = ctx.createGain();
  master.gain.value = 0.9;
  master.connect(ctx.destination);
}

/* ------------------------- 加载 ------------------------- */

/**
 * 预加载指定台词。
 * @param {string[]} ids
 * @returns {Promise<{loaded:string[], missing:string[]}>}
 */
export async function preload(ids) {
  if (!ctx) return { loaded: [], missing: [] };
  loadLineTexts();

  const loaded = [];
  const failed = [];
  const list = Array.from(new Set(ids || []));

  // 串行加载，不并发。
  //
  // 为什么不用 Promise.all：decodeAudioData 在不同浏览器里对同一份
  // ArrayBuffer 的消费时机不一致，并发解码时会出现"解码完成但 Promise 不落定"
  // 的情况（实测踩到：buffers 里已有数据，await 却永远不返回）。
  // 27 条串行约 1.5 秒，换来的是确定性 —— 这个代价值得。
  for (const id of list) {
    const ok = await loadOne(id);
    if (ok) loaded.push(id);
    else failed.push(id);
  }

  if (failed.length > 0) {
    console.warn(`[T5] ${failed.length} 条台词文件缺失，将回退到浏览器 TTS：${failed.join(', ')}`);
  }
  return { loaded, missing: failed };
}

/** 正在加载中的 id -> Promise，避免同一条被重复 fetch + decode */
const loadingIds = new Map();

/**
 * 加载单条台词。
 *
 * 单独抽出来，是因为【播报时也需要它】：speak() 可能在 preload 还没跑完时
 * 就被调用（开场旁白、第一次偏离提示都可能早于加载结束）。
 * 以前那种情况会被当成"文件缺失"，反而对着一份存在的 mp3 播
 * 「语音资源缺失」—— 玩家听到的是一句错误的报错。
 *
 * @param {string} id
 * @returns {Promise<boolean>} 是否可用
 */
function loadOne(id) {
  if (!ctx) return Promise.resolve(false);
  if (buffers.has(id)) return Promise.resolve(true);
  if (missing.has(id)) return Promise.resolve(false);
  if (loadingIds.has(id)) return loadingIds.get(id);

  const p = (async () => {
    try {
      const res = await fetch(`${BASE}/${id}${EXT}`, { cache: 'force-cache' });
      if (!res.ok) { missing.add(id); return false; }

      const arr = await res.arrayBuffer();
      const buf = await decode(ctx, arr);
      if (!buf) { missing.add(id); return false; }

      buffers.set(id, buf);
      return true;
    } catch (_) {
      missing.add(id);
      return false;
    } finally {
      loadingIds.delete(id);
    }
  })();

  loadingIds.set(id, p);
  return p;
}

/**
 * 解码音频，只走一条路径。
 *
 * 关键：不能同时挂回调与 Promise。两者都会触发，
 * 而 Promise 形式的 decodeAudioData 在回调被调用后可能不再落定，
 * 导致 await 永久挂起。先探测是否返回 Promise，再二选一。
 */
function decode(audioCtx, arrayBuffer) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (buf) => { if (!settled) { settled = true; resolve(buf || null); } };

    try {
      const maybePromise = audioCtx.decodeAudioData(
        arrayBuffer,
        (buf) => done(buf),                    // 回调形式（旧版 Safari）
        () => done(null)
      );

      // 只有确认返回了 Promise 才用 then 形式
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(done, () => done(null));
      }
    } catch (_) {
      done(null);
    }
  });
}

/* ------------------------- 播放 ------------------------- */

/**
 * 播放一句台词。
 *
 * @param {string} lineId 对应 content/lines.csv 的 id
 * @param {Object} [opts]
 * @param {number} [opts.priority] 见 PRIORITY，默认旁白
 * @param {boolean} [opts.interrupt] 同级是否允许打断
 * @returns {boolean} 是否立即开始播放
 */
export function speak(lineId, { priority = PRIORITY.NARRATION, interrupt = false } = {}) {
  if (!lineId) return false;

  const now = performance.now() / 1000;

  // 去重：同一句被极短时间内重复触发（事件风暴），忽略后一次
  if (lineId === lastSpokenId && now - lastSpokenAt < REPEAT_GUARD) return false;

  if (current) {
    // 低优先级不能打断高优先级，排队等待
    if (priority < current.priority) {
      enqueue(lineId, priority);
      return false;
    }
    // 同级且未声明可打断 → 排队
    if (priority === current.priority && !interrupt) {
      enqueue(lineId, priority);
      return false;
    }
    // 更高优先级，或同级且允许打断 → 掐掉当前
    stopCurrent();
  }

  lastSpokenId = lineId;
  lastSpokenAt = now;

  return playNow(lineId, priority);
}

function enqueue(lineId, priority) {
  queue.push({ lineId, priority });
  queue.sort((a, b) => b.priority - a.priority);   // 高优先级先出队
}

function playNow(lineId, priority) {
  // ① 已加载：直接播
  const buf = buffers.get(lineId);
  if (buf) {
    const started = startBuffer(lineId, priority, buf);
    if (!started) drainQueue();
    return started;
  }

  // ② 确认缺失（404 或解码失败）：只有这种才是真的"素材缺失"。
  //    走 text-aware 的浏览器 TTS 兜底：它会占住 current 并自己发 STARTED/ENDED。
  if (missing.has(lineId)) {
    const started = fallbackTts(lineId, priority);
    if (!started) { current = null; drainQueue(); }
    return started;
  }

  // ③ 既没在缓冲区、也不在缺失名单 —— 说明它还没加载完，
  //    而不是不存在。以前这里直接当成缺失，于是对着一份确实存在的
  //    mp3 播「语音资源缺失，请检查素材文件」，玩家听到的是假报错。
  //    正确做法：等它加载完再播，加载期间占住 current 防止句子插队。
  if (!ctx) {
    const started = fallbackTts(lineId, priority);
    if (!started) { current = null; drainQueue(); }
    return started;
  }

  const token = { lineId, priority, source: null, startedAt: 0, pending: true };
  current = token;

  loadOne(lineId).then((ok) => {
    if (current !== token) return;      // 等待期间被更高优先级打断，放弃本次
    current = null;

    if (ok) {
      const started = startBuffer(lineId, priority, buffers.get(lineId));
      if (!started) drainQueue();
    } else {
      // 缺 mp3：用 content/lines.json 的文本走浏览器 TTS（发 STARTED/ENDED）
      const started = fallbackTts(lineId, priority);
      if (!started) drainQueue();
    }
  });

  return false;
}

/** 真正起播一条已在缓冲区里的台词 */
function startBuffer(lineId, priority, buf) {
  if (!buf || !ctx) return fallbackTts(lineId, priority);

  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(master);

  current = { lineId, priority, source: src, startedAt: performance.now() };

  src.onended = () => {
    if (current && current.source === src) {
      current = null;
      emit(EVENTS.SPEAK_ENDED, { lineId });
      drainQueue();
    }
  };

  try {
    src.start();
  } catch (err) {
    console.warn('[T5] 播放失败：', err);
    current = null;
    try { src.disconnect(); } catch (_) {}
    return fallbackTts(lineId, priority);
  }

  // durationMs：session 用它算 pendingEndLine 的等待上限（L_SIGN_SLIP 等长句不能被 5s 截断）。
  // 只新增可选字段，lineId / priority 等既有字段不变。
  emit(EVENTS.SPEAK_STARTED, {
    lineId,
    priority,
    durationMs: Math.round((Number(buf.duration) || 0) * 1000)
  });
  return true;
}

/** 队列里还有就接着播 */
function drainQueue() {
  if (current || queue.length === 0) return;
  const next = queue.shift();
  playNow(next.lineId, next.priority);
}

/**
 * 缺 mp3 时的文字兜底：读 content/lines.json 的台词文本，交给浏览器 speechSynthesis。
 *
 * 以前这里只念一句「语音资源缺失，请检查素材文件。」，而且不发 SPEAK_STARTED/ENDED：
 * story 自动推进、listening 的「语音毕」门、session 的 pendingEndLine 三条链都会断。
 * 现在：
 *   - 占住 current（isSpeaking() 为真），与正常 mp3 共用同一套队列 / 优先级 / 去重；
 *   - 同步发 SPEAK_STARTED（带 durationMs 估算）；onend / onerror / 兜底计时器都会
 *     发一次 SPEAK_ENDED 并 drainQueue；
 *   - stopCurrent() 会 cancel() 并清掉计时器（被打断的句子故意不发 ENDED，与 mp3 一致）。
 *
 * 没有文本 / 没有 speechSynthesis（Node、无 TTS 的浏览器）时返回 false，由调用方继续队列。
 */
function fallbackTts(lineId, priority = PRIORITY.NARRATION) {
  const text = lineTexts.get(lineId);
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
  const Utterance = (typeof window !== 'undefined' && window.SpeechSynthesisUtterance)
    || (typeof globalThis !== 'undefined' && globalThis.SpeechSynthesisUtterance)
    || null;

  if (!text || !synth || typeof synth.speak !== 'function' || !Utterance) {
    console.warn(`[T5] 缺 ${lineId}.mp3，且没有可用文本/浏览器 TTS`);
    return false;
  }

  // 中文 TTS 约 4 字/秒；估宽一点。session 会拿它算 pendingEndLine 的上限。
  const durationMs = Math.max(1500, Math.round(text.length * 240 + 3000));
  const token = { lineId, priority, source: null, startedAt: performance.now(), tts: true };
  current = token;

  let finished = false;
  const finish = () => {
    if (finished || current !== token) return;
    finished = true;
    clearTimeout(ttsGuard);
    ttsGuard = 0;
    current = null;
    emit(EVENTS.SPEAK_ENDED, { lineId });
    drainQueue();
  };

  try {
    const u = new Utterance(text);
    u.lang = 'zh-CN';
    u.rate = 0.95;
    u.onend = finish;
    u.onerror = finish;
    synth.speak(u);
  } catch (err) {
    console.warn('[T5] 浏览器 TTS 播放失败：', err);
    if (current === token) current = null;
    clearTimeout(ttsGuard);
    ttsGuard = 0;
    return false;
  }

  // 与 mp3 一致：同步发 STARTED（onstart 并不可靠）；durationMs 让 session 延长等待。
  emit(EVENTS.SPEAK_STARTED, { lineId, priority, durationMs });
  clearTimeout(ttsGuard);
  ttsGuard = setTimeout(() => {
    if (current !== token) return;
    try { synth.cancel(); } catch (_) {}   // 超时兜底：别让上一句继续念到下一句上
    finish();
  }, Math.max(6000, 3000 + text.length * 250));
  return true;
}

/** 停掉当前播报 */
export function stopCurrent() {
  if (!current) return;
  const cur = current;
  // 先清 current：stop()/cancel() 触发的 onended 不该再发 SPEAK_ENDED（与旧行为一致）
  current = null;
  if (cur.tts) {
    clearTimeout(ttsGuard);
    ttsGuard = 0;
    try { window.speechSynthesis.cancel(); } catch (_) {}
    return;
  }
  if (cur.source) {
    try { cur.source.stop(); } catch (_) {}
    try { cur.source.disconnect(); } catch (_) {}
  }
}

/** 停止一切（含队列）。重开一局必须调用，否则会有上一局残留的播报。 */
export function stopAll() {
  stopCurrent();
  queue = [];
  lastSpokenId = null;
  lastSpokenAt = 0;
}

export function isSpeaking() {
  return current !== null;
}

export function currentLine() {
  return current ? current.lineId : null;
}

export function queueLength() {
  return queue.length;
}

/** 还缺哪些台词文件（现场排查用） */
export function missingLines() {
  return Array.from(missing);
}

/** 已加载的台词 id */
export function loadedLines() {
  return Array.from(buffers.keys());
}

/** 调试快照 */
export function debugState() {
  return {
    ready: ctx !== null,
    loaded: buffers.size,
    missing: missing.size,
    speaking: current ? current.lineId : null,
    queued: queue.length,
    missingIds: Array.from(missing),
    texts: lineTexts.size,
    tts: !!(current && current.tts)
  };
}

if (typeof window !== 'undefined') {
  window.__voiceDebug = debugState;
}

/** 上一次真正开口的台词 id（没有则 null） */
export function lastSpokenLine() {
  return lastSpokenId;
}

/**
 * 「再说一遍」：把上一句立刻重播。
 * 故意绕过 speak() 的 0.8s 去重窗口（这是玩家主动要求，不是误触）。
 */
export function repeatLast() {
  if (!lastSpokenId) return false;
  lastSpokenAt = -1e9;
  return speak(lastSpokenId, { priority: PRIORITY.HINT, interrupt: true });
}

export default {
  init, attachContext, preload, speak,
  stopCurrent, stopAll, isSpeaking, currentLine, queueLength,
  missingLines, loadedLines, debugState, PRIORITY,
  lastSpokenLine, repeatLast
};
