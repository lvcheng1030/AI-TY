/**
 * 321 剧情——点击类交互叙事
 *
 * 在「盲文阅览室」这一关里，用字幕讲一个「321」的故事：
 *   · 开局（SESSION_START）先播开场字幕 intro
 *   · 门开之后（braille.js 上报任务完成前）播结局字幕 outro
 *
 * 形式模仿点击类交互游戏：
 *   · 每句字幕逐字出现，点一下补全，再点一下换下一句
 *   · 任意处点击 / 空格 / 回车 / → 都能推进；Esc 或「跳过剧情」跳过
 *   · 播放期间拦下键盘，玩家不会在字幕播放时走开
 *
 * 剧情文本在 content/story321.json（换文案不必改代码）。
 */

import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as a11y from './a11y.js';

const STORY_URL = './content/story321.json';
const SCENE_ID = 'braille_reading_room';

/* ------------------------- 状态 ------------------------- */

let inited = false;
let data = null;
let loading = null;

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
  load();

  bus.on(EVENTS.SESSION_START, onSessionStart);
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

function load() {
  if (data) return Promise.resolve(data);
  if (loading) return loading;

  loading = fetch(STORY_URL, { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => { data = j; return j; })
    .catch((err) => {
      console.warn('[story] 剧情载入失败：', err.message);
      return null;
    });

  return loading;
}

/* ------------------------- 触发 ------------------------- */

function onSessionStart(p) {
  const sid = (p && p.sceneId) || '';
  if (sid !== SCENE_ID) return;

  // 等一拍，让切屏、音频初始化先完成
  setTimeout(() => {
    load().then((d) => {
      if (!d || !Array.isArray(d.intro) || !d.intro.length) return;
      play(d.intro);
    });
  }, 0);
}

/* ------------------------- 播放 ------------------------- */

function play(lines) {
  if (!Array.isArray(lines) || !lines.length) return Promise.resolve(false);
  if (active) return Promise.resolve(false);

  return new Promise((resolve) => {
    active = true;
    queue = lines.map((l) => String(l || ''));
    idx = 0;
    resolveDone = resolve;

    if (titleEl) titleEl.textContent = (data && data.title) || '';
    root.classList.add('on');
    renderLine();
  });
}

function renderLine() {
  if (!textEl) return;

  fullLine = queue[idx] || '';
  shown = 0;
  textEl.textContent = '';

  clearInterval(typing);

  const reduced = typeof a11y.prefersReducedMotion === 'function'
    ? a11y.prefersReducedMotion()
    : false;

  if (reduced || fullLine.length === 0) {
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

  // 读屏用户同样能听到这一句（只播完整的一句，不念逐字动画）
  try { a11y.announce(fullLine); } catch (_) {}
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
  return load().then((d) => {
    if (!d || d.sceneId !== sceneId) return false;
    if (!Array.isArray(d.outro) || !d.outro.length) return false;
    return play(d.outro);
  });
}

export function isActive() {
  return active;
}

export function debugState() {
  return { active, idx, total: queue.length, typing: !!typing };
}
