/**
 * 跨关卡剧情——点击类交互叙事
 *
 * 每一关都可以有一份 content/story*.json：
 *   · dorm_to_teach          → story1.json（夜路开场：去教学楼取借阅条）
 *   · braille_reading_room   → story321.json（321：去阅览室查旧资料）
 *
 * 触发：
 *   · 进入游戏（SESSION_START）时自动播该关的 intro
 *   · 需要结局字幕的关卡由业务模块调用 playOutro(sceneId)
 *
 * 形式模仿点击类交互游戏：
 *   · 每句字幕逐字出现，点一下补全，再点一下换下一句
 *   · 任意处点击 / 空格 / 回车 / → 都能推进；Esc 或「跳过剧情」跳过
 *   · 播放期间拦下键盘，玩家不会在字幕播放时走开
 *
 * 剧情文本在 content/ 下（换文案不必改代码）。
 */

import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as a11y from './a11y.js';
import * as voice from '../speech/voice.js';

const STORIES = {
  dorm_to_teach: './content/story1.json',
  braille_reading_room: './content/story321.json',
  sipailou_last_beat: './content/story3.json'
};

/* ------------------------- 状态 ------------------------- */

let inited = false;
const dataByScene = new Map();
const loadingByScene = new Map();
let currentData = null;

let root = null;
let titleEl = null;
let textEl = null;
let progressEl = null;
let skipEl = null;

let active = false;
let queue = [];
let idx = 0;
let resolveDone = null;

let typing = 0;
let fullLine = '';
let shown = 0;
let autoAdvanceTimer = 0;
let currentVoiceId = null;
let voiceDone = true;
let pendingAdvance = false;
let voiceGuard = 0;
let currentHoldMs = 0;

/* —— 开场剧情结束通知（给「字幕播完再播语音旁白」用）—— */
let introFinishedFor = null;
const introWaiters = new Map();

/* ------------------------- 初始化 ------------------------- */

export function init() {
  if (inited || typeof document === 'undefined') return;
  inited = true;

  ensureDom();

  // 捕获阶段：字幕播放时，所有键盘事件都在这里被吃掉，
  // 玩家不会在剧情看到一半时走开、或者按下 Esc 把这一局结束掉。
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);

  // 剧情数据提前取，免得开局时字幕还要等网络
  for (const sid of Object.keys(STORIES)) loadStory(sid);

  bus.on(EVENTS.SESSION_START, onSessionStart);

  // 一句预录人声读完：若它仍是当前剧情句，稍等片刻就自动推进。
  // 这既是纯音频玩家的主要推进方式，也避免了"读完还要再点一下"的空拍。
  bus.on(EVENTS.SPEAK_ENDED, onSpeakEnded);
}

function ensureDom() {
  if (root) return;

  const style = document.createElement('style');
  style.textContent = `
#t6-story {
  position: fixed; inset: 0; z-index: 90;
  display: none; flex-direction: column; align-items: center; justify-content: flex-end;
  padding-bottom: 11vh;
  background: rgba(0, 0, 0, .52);
  cursor: pointer;
  font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
  user-select: none;
}
#t6-story.on { display: flex; }

#t6-story-title {
  position: absolute; top: 12vh; left: 0; right: 0;
  text-align: center; color: #7f8896;
  font-size: 15px; letter-spacing: .5em; text-indent: .5em;
  pointer-events: none;
}

#t6-story-box {
  width: min(760px, 86vw);
  box-sizing: border-box;
  padding: 24px 30px 16px;
  background: rgba(6, 8, 12, .84);
  border: 1px solid rgba(255, 255, 255, .12);
  border-radius: 14px;
  box-shadow: 0 10px 50px rgba(0, 0, 0, .55);
}

#t6-story-text {
  margin: 0 0 18px;
  min-height: 2.2em;
  color: #f2f2f5;
  font-size: 22px;
  line-height: 1.85;
  letter-spacing: .04em;
  text-align: center;
}

#t6-story-foot {
  display: flex; align-items: center; justify-content: space-between;
  gap: 16px;
  color: #8d8d96; font-size: 12px;
}

#t6-story-hint { flex: 1; text-align: center; opacity: .75; }

#t6-story-skip {
  padding: 4px 12px;
  background: transparent;
  border: 1px solid rgba(255, 255, 255, .18);
  border-radius: 8px;
  color: #8d8d96;
  font-size: 12px;
  cursor: pointer;
}
#t6-story-skip:hover { color: #dfe5ee; border-color: rgba(255, 255, 255, .35); }
`;
  document.head.appendChild(style);

  root = document.createElement('div');
  root.id = 't6-story';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', '剧情');
  root.innerHTML =
    '<div id="t6-story-title"></div>' +
    '<div id="t6-story-box">' +
      '<p id="t6-story-text"></p>' +
      '<div id="t6-story-foot">' +
        '<span id="t6-story-progress"></span>' +
        '<span id="t6-story-hint">点击 / 空格 继续 ▸</span>' +
        '<button type="button" id="t6-story-skip">跳过剧情</button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(root);

  titleEl = root.querySelector('#t6-story-title');
  textEl = root.querySelector('#t6-story-text');
  progressEl = root.querySelector('#t6-story-progress');
  skipEl = root.querySelector('#t6-story-skip');

  root.addEventListener('click', (e) => {
    if (e.target === skipEl || (skipEl && skipEl.contains(e.target))) return;
    advance();
  });

  skipEl.addEventListener('click', (e) => {
    e.stopPropagation();
    finish();
  });
}

/* ------------------------- 数据 ------------------------- */

function loadStory(sceneId) {
  if (dataByScene.has(sceneId)) return Promise.resolve(dataByScene.get(sceneId));
  if (loadingByScene.has(sceneId)) return loadingByScene.get(sceneId);

  const url = STORIES[sceneId];
  if (!url) return Promise.resolve(null);

  const loading = fetch(url, { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => { dataByScene.set(sceneId, j); return j; })
    .catch((err) => {
      console.warn('[story] 剧情载入失败：', err.message);
      return null;
    });

  loadingByScene.set(sceneId, loading);
  return loading;
}

/* ------------------------- 触发 ------------------------- */

function onSessionStart(p) {
  const sid = (p && p.sceneId) || '';
  if (!STORIES[sid]) return;

  introFinishedFor = null;

  // 等一拍，让切屏、音频初始化先完成
  setTimeout(() => {
    loadStory(sid).then((d) => {
      if (!d || !Array.isArray(d.intro) || !d.intro.length) { resolveIntroWaiters(sid); return; }
      play(d.intro, d).then(() => {
        introFinishedFor = sid;
        resolveIntroWaiters(sid);
      });
    });
  }, 0);
}

function onSpeakEnded(p) {
  if (!active || !p || !currentVoiceId || p.lineId !== currentVoiceId) return;
  currentVoiceId = null;
  onVoiceDone();
}

function onVoiceDone() {
  if (!active) return;
  clearTimeout(voiceGuard);
  voiceGuard = 0;
  voiceDone = true;
  clearAutoAdvance();
  if (pendingAdvance) {
    pendingAdvance = false;
    goNext();
    return;
  }
  autoAdvanceTimer = setTimeout(() => {
    autoAdvanceTimer = 0;
    if (active) goNext();
  }, currentHoldMs > 0 ? currentHoldMs : 480);
}

function clearAutoAdvance() {
  if (autoAdvanceTimer) {
    clearTimeout(autoAdvanceTimer);
    autoAdvanceTimer = 0;
  }
}

/** 把故事数据里的字符串 / {text, voice} 统一成可播放的条目。 */
function normalizeLine(item) {
  if (typeof item === 'string') return { text: item, voice: null };
  if (item && typeof item === 'object') {
    return {
      text: item.text == null ? '' : String(item.text),
      voice: typeof item.voice === 'string' && item.voice ? item.voice : null,
      // 可选：这句念完后刻意留白（毫秒）。S2 的 2.2 秒磁带空白靠它真的停下来。
      holdAfterMs: Number(item.holdAfterMs) > 0 ? Number(item.holdAfterMs) : 0
    };
  }
  return { text: '', voice: null };
}

function resolveIntroWaiters(sceneId) {
  const list = introWaiters.get(sceneId) || [];
  introWaiters.delete(sceneId);
  for (const fn of list) { try { fn(true); } catch (_) {} }
}

/** 这一关有没有开场剧情字幕 */
export function hasStory(sceneId) {
  return !!STORIES[sceneId];
}

/**
 * 等这一关的开场剧情播完（玩家点完 / 跳过 / Esc 都算播完）。
 * 没有开场剧情的关卡立刻 resolve(false)。
 * 用于「字幕播完再播语音旁白」，避免两层开场叠在一起。
 */
export function whenIntroDone(sceneId) {
  if (!STORIES[sceneId]) return Promise.resolve(false);
  if (introFinishedFor === sceneId) return Promise.resolve(true);
  return new Promise((resolve) => {
    const list = introWaiters.get(sceneId) || [];
    list.push(resolve);
    introWaiters.set(sceneId, list);
  });
}

/* ------------------------- 播放 ------------------------- */

function play(lines, storyData = null) {
  if (!Array.isArray(lines) || !lines.length) return Promise.resolve(false);
  if (active) return Promise.resolve(false);

  return new Promise((resolve) => {
    active = true;
    queue = lines.map(normalizeLine);
    idx = 0;
    resolveDone = resolve;
    currentData = storyData;

    if (titleEl) titleEl.textContent = (currentData && currentData.title) || '';
    root.classList.add('on');
    renderLine();
  });
}

function renderLine() {
  if (!textEl) return;

  clearAutoAdvance();
  clearTimeout(voiceGuard);
  voiceGuard = 0;
  pendingAdvance = false;
  const item = queue[idx] || { text: '', voice: null };
  fullLine = item.text;
  currentVoiceId = item.voice;
  currentHoldMs = Number(item.holdAfterMs) > 0 ? Number(item.holdAfterMs) : 0;
  voiceDone = !item.voice;
  shown = 0;
  textEl.textContent = '';

  clearInterval(typing);

  const reduced = typeof a11y.prefersReducedMotion === 'function'
    ? a11y.prefersReducedMotion()
    : false;

  // 有预录人声的句子不做逐字动画：屏幕上的字一出现就开始播，
  // 语音结束自动翻页；没有语音的句子仍沿用原来的逐字 + 点击体验。
  if (reduced || fullLine.length === 0 || item.voice) {
    textEl.textContent = fullLine;
  } else {
    // 逐字出现（点击类交互游戏的手感）；点一下会立刻补全
    typing = setInterval(() => {
      shown += 1;
      textEl.textContent = fullLine.slice(0, shown);
      if (shown >= fullLine.length) {
        clearInterval(typing);
        typing = 0;
      }
    }, 22);
  }

  if (progressEl) progressEl.textContent = `${idx + 1} / ${queue.length}`;

  let audioReady = false;
  try { audioReady = !!(voice.debugState && voice.debugState().ready); } catch (_) {}

  if (item.voice && audioReady) {
    // 有游戏人声时不再同时 aria-live 读屏，避免同一句被读两遍。
    try {
      voice.speak(item.voice, { priority: voice.PRIORITY.NARRATION });
    } catch (err) {
      console.warn('[story] 剧情语音播放失败：', err);
    }
    // mp3 / TTS 都不回 SPEAK_ENDED 时也能继续；按字数估一个上限。
    // 与 voice.js 的 TTS 兜底估时保持一致；mp3 正常时 SPEAK_ENDED 会提前清掉它。
    const guardMs = Math.max(6000, 3000 + fullLine.length * 250);
    voiceGuard = setTimeout(() => {
      voiceGuard = 0;
      if (active && currentVoiceId === item.voice) {
        try { voice.stopCurrent(); } catch (_) {}
        currentVoiceId = null;
        onVoiceDone();
      }
    }, guardMs);
  } else {
    // 有 voice 但没有可用音频：仍让读屏把全文读完；不要再等一个永远不会来的
    // SPEAK_ENDED（否则空格会被 pendingAdvance 吃掉，玩家只能跳过整段）。
    if (item.voice) {
      currentVoiceId = null;
      voiceDone = true;
    }
    // 没有可用音频时仍要让读屏用户拿到全文；有 voice 但音频未就绪也走这里。
    try { a11y.announce(fullLine); } catch (_) {}
  }
}

function advance() {
  if (!active) return;

  // 正在逐字出现：先补全这一句，不急着翻页
  if (typing) {
    clearInterval(typing);
    typing = 0;
    textEl.textContent = fullLine;
    return;
  }

  // 有语音且还没读完：只记下“想快进”，不截断当前语音。
  // 语音结束后会立刻 goNext；整段跳过用 Esc / 跳过剧情。
  if (currentVoiceId && !voiceDone) {
    pendingAdvance = true;
    return;
  }

  clearAutoAdvance();
  goNext();
}

function goNext() {
  clearTimeout(voiceGuard);
  voiceGuard = 0;
  currentVoiceId = null;
  voiceDone = true;
  pendingAdvance = false;
  idx += 1;
  if (idx >= queue.length) {
    finish();
    return;
  }
  renderLine();
}

function finish() {
  if (!active) return;

  active = false;
  clearInterval(typing);
  typing = 0;
  clearAutoAdvance();
  clearTimeout(voiceGuard);
  voiceGuard = 0;
  currentVoiceId = null;
  voiceDone = true;
  pendingAdvance = false;
  try { voice.stopAll(); } catch (_) {}
  if (root) root.classList.remove('on');

  const done = resolveDone;
  resolveDone = null;
  if (done) done(true);
}

/* ------------------------- 键盘 ------------------------- */

function onKeyDown(e) {
  if (!active) return;

  if (e.code === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    clearAutoAdvance();
    finish();
    return;
  }

  if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter' ||
      e.code === 'ArrowRight' || e.code === 'PageDown') {
    e.preventDefault();
    e.stopImmediatePropagation();
    advance();
    return;
  }

  // 其余按键一律吃掉：剧情没播完，别让玩家走动或触发别的功能
  e.preventDefault();
  e.stopImmediatePropagation();
}

function onKeyUp(e) {
  if (!active) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}

/* ------------------------- 对外接口 ------------------------- */

/**
 * 播结局字幕。由 braille.js 在门开之后、上报任务完成之前调用。
 * 没有结局文本时立刻 resolve —— 不耽误原来的结算流程。
 * @returns {Promise<boolean>}
 */
export function playOutro(sceneId) {
  return loadStory(sceneId).then((d) => {
    if (!d || d.sceneId !== sceneId) return false;
    if (!Array.isArray(d.outro) || !d.outro.length) return false;
    return play(d.outro, d);
  });
}

export function isActive() {
  return active;
}

/** 该场景是否有剧情文本（入场的旧旁白 / 读屏播报不应与它重叠）。 */
export function hasStoryFor(sceneId) {
  return Object.prototype.hasOwnProperty.call(STORIES, sceneId);
}

/** 某场景剧情里引用的全部预录人声 id（给 main.preloadVoice 用）。 */
export function voiceLineIds(sceneId) {
  return loadStory(sceneId).then((d) => {
    if (!d) return [];
    return Array.from(new Set(
      [...(d.intro || []), ...(d.outro || [])]
        .map(normalizeLine)
        .map((x) => x.voice)
        .filter(Boolean)
    ));
  });
}

export function debugState() {
  return {
    active, idx, total: queue.length, typing: !!typing,
    sceneId: currentData ? currentData.sceneId : null,
    voiceId: currentVoiceId, voiceDone, pendingAdvance
  };
}
