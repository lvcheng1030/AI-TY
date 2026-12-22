/**
 * 主关卡 · 盲文告示牌（盲文点阵 + 3 选 1 答题）
 *
 * 玩法：
 *   · 玩家在 scene1 的三块告示牌旁说「帮我读一下前方告示牌」或点右下角「读牌」。
 *   · tasks.js 发现 sign 带 braille 字段 → 不再念中文（那等于念答案），
 *     而是 emit(EVENTS.SIGN_BRAILLE, { signId }) 请求打开本面板。
 *   · 面板把 sign.braille（拼音字母 / 数字）经 braille-chart 的 encodeBraille()
 *     转成 Unicode 点字，再按 2×3 的凸点点阵画出来；玩家按 H 看对照表，
 *     自己把拼音读出来，再从 3 个中文选项里选出它的意思。
 *   · 答对 → 显示「对了」→ tasks.completeReadSign(signId) → 1 秒后自动关。
 *     答错 → 「不对，再对照一下」，可重试（不重排，避免刚才看到的选项位置变掉）。
 *   · Esc / 关闭按钮：关面板，不算完成；走远（> WALK_AWAY_RADIUS 米）自动关。
 *
 * 边界：
 *   · 只处理带 braille 字段的 sign（scene1）。scene2 的 321 盲文关走
 *     braille.js 的 E 键面板，本模块不碰。
 *   · 面板开着时，数字键 1/2/3 与 Esc 在 window 的捕获阶段截住，
 *     不会被 screens.js 当成「前进/向左/向右/结束本局」。
 *   · 盲文对照表（braille-chart）开着时，按键全部让给它；e.defaultPrevented 也不抢。
 *
 * 纯逻辑（buildOptions / 点阵拆解 / 走远判定）在 braille-signs-logic.js，可在 Node 直接测。
 */

import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as scene from '../world/scene.js';
import { completeReadSign } from './tasks.js';
import { encodeBraille, isOpen as isChartOpen } from '../ui/braille-chart.js';
import {
  buildOptions,
  cellBits,
  splitBrailleWords,
  countBrailleCells,
  shouldAutoClose,
  isBrailleSign
} from './braille-signs-logic.js';

/* ------------------------- 常量 ------------------------- */

/** 答对后停留多久再自动关面板（毫秒）——让「对了」和正确选项被看清 */
const CORRECT_CLOSE_MS = 1000;

/* ------------------------- 状态 ------------------------- */

let inited = false;
let styleEl = null;
let panelEl = null;
let titleEl = null;
let cellsEl = null;
let optionsEl = null;
let feedbackEl = null;
let closeHintEl = null;
let liveEl = null;

/** 当前面板对应的 sign；null = 面板关着 */
let openSign = null;
/** 当前显示的选项文本（按显示顺序；下标 0/1/2 对应数字键 1/2/3） */
let options = [];
/** 正确项在当前 options 里的下标 */
let correctIndex = -1;
let solved = false;
let attempts = 0;
let closeTimer = null;
let hintTimer = 0;
let hintShown = false;
let lastLive = '';

const offBus = [];

/* ------------------------- 初始化 ------------------------- */

/**
 * 建样式/DOM、绑事件与答题键。由 main.js 调一次；重复调用安全。
 * Node 里（没有 document）直接 return，方便 import 做静态检查。
 */
export function init() {
  if (inited || typeof document === 'undefined') return;
  inited = true;

  ensureStyle();
  ensureDom();

  // 捕获阶段：必须比 screens.js 的全局 keydown（冒泡、后注册）先拿到 1/2/3/Esc，
  // 否则按 1 会变成「前进」、按 Esc 会变成「结束本局」。
  window.addEventListener('keydown', onKeyDown, true);

  offBus.push(bus.on(EVENTS.SIGN_BRAILLE, onSignBraille));
  offBus.push(bus.on(EVENTS.PLAYER_MOVED, onPlayerMoved));
  offBus.push(bus.on(EVENTS.SESSION_START, () => closePanel({ silent: true })));
  offBus.push(bus.on(EVENTS.SESSION_END, () => closePanel({ silent: true })));
  offBus.push(bus.on(EVENTS.SCENE_LOADED, () => closePanel({ silent: true })));

  if (typeof window !== 'undefined') {
    window.__brailleSigns = { getState, debugState, close };
  }

  console.info('[braille-signs] 告示牌盲文答题面板已就位（sign 带 braille 字段时生效）');
}

/** 取消订阅（测试/热重载用） */
export function dispose() {
  for (const off of offBus.splice(0)) {
    try { off(); } catch (_) {}
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onKeyDown, true);
  }
  clearCloseTimer();
  closePanel({ silent: true });
  inited = false;
}

/* ------------------------- 样式 / DOM ------------------------- */

function ensureStyle() {
  if (styleEl) return;
  styleEl = document.createElement('style');
  styleEl.id = 'bs-braille-style';
  styleEl.textContent = `
#bs-braille-panel {
  position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%);
  z-index: 88; display: none; box-sizing: border-box;
  width: min(1000px, 98vw); max-height: 92vh; overflow-y: auto;
  padding: 20px 26px 14px;
  background: rgba(8,12,18,.97);
  border: 1px solid rgba(255,209,102,.30);
  border-radius: 14px;
  color: #eef2f7;
  font: 15px/1.6 system-ui, "Segoe UI", "Microsoft YaHei", sans-serif;
  box-shadow: 0 0 70px rgba(0,0,0,.75);
}
#bs-braille-panel.on { display: block; }
#bs-braille-panel h3 {
  margin: 0 0 2px; font-size: 16px; font-weight: 600;
  color: #ffd166; letter-spacing: .08em;
}
.bs-braille-lead { margin: 0 0 10px; font-size: 13px; color: #8892a0; }
#bs-braille-cells {
  display: flex; flex-wrap: wrap; gap: 10px 20px; align-items: center;
  box-sizing: border-box; min-height: 64px;
  margin: 0 0 10px; padding: 12px 14px;
  background: rgba(255,255,255,.025);
  border: 1px dashed rgba(255,209,102,.16);
  border-radius: 10px;
}
.bs-braille-word {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  max-width: 100%;
}
.bs-braille-cell {
  display: grid; grid-template-columns: repeat(2, 16px); grid-auto-rows: 16px;
  gap: 5px 7px; flex: none;
}
.bs-braille-dot {
  width: 16px; height: 16px; border-radius: 50%;
  background: rgba(255,255,255,.10);
}
.bs-braille-dot.on {
  background: #ffd166;
  box-shadow: 0 0 8px rgba(255,209,102,.5);
}
.bs-braille-empty { margin: 4px 0; font-size: 13px; color: #f0a0a0; }
#bs-braille-hint { margin: 0 0 10px; font-size: 13px; color: #cfd8e3; }
#bs-braille-hint kbd {
  display: inline-block; min-width: 18px; padding: 0 5px; text-align: center;
  font: 600 12px/18px ui-monospace, "Cascadia Mono", Consolas, monospace;
  color: #ffd166; background: rgba(255,209,102,.10);
  border: 1px solid rgba(255,209,102,.35); border-radius: 5px;
}
#bs-braille-options { display: grid; gap: 8px; }
.bs-braille-option {
  display: flex; align-items: flex-start; gap: 10px; width: 100%;
  box-sizing: border-box; min-height: 44px; padding: 9px 12px;
  text-align: left; font: inherit; line-height: 1.5;
  color: #eef2f7; background: #111923;
  border: 1px solid #2c3948; border-radius: 9px; cursor: pointer;
  transition: background .15s, border-color .15s;
}
.bs-braille-option:hover:not(:disabled) { background: #172230; border-color: #3d5166; }
.bs-braille-option:active:not(:disabled) { background: #1c2a3a; }
.bs-braille-option:disabled { cursor: default; }
.bs-braille-option:disabled:not(.correct) { opacity: .5; }
.bs-braille-key {
  flex: none; display: inline-block; min-width: 22px; padding: 0 5px;
  text-align: center; font: 600 13px/22px ui-monospace, Consolas, monospace;
  color: #9fb0c4; background: #0b1119;
  border: 1px solid #2c3948; border-radius: 5px;
}
.bs-braille-option-text { flex: 1 1 auto; }
.bs-braille-option.wrong {
  border-color: rgba(240,160,160,.65);
  background: rgba(80,30,30,.38);
}
.bs-braille-option.wrong .bs-braille-key { color: #f0a0a0; border-color: rgba(240,160,160,.45); }
.bs-braille-option.correct {
  border-color: rgba(255,209,102,.8);
  background: rgba(255,209,102,.14);
}
.bs-braille-option.correct .bs-braille-key { color: #ffd166; border-color: rgba(255,209,102,.6); }
#bs-braille-feedback {
  min-height: 22px; margin-top: 9px; font-size: 14px; font-weight: 600;
}
#bs-braille-feedback.ok { color: #8fe3a8; }
#bs-braille-feedback.bad { color: #f0a0a0; }
.bs-braille-foot {
  display: flex; align-items: center; justify-content: space-between;
  gap: 12px; margin-top: 4px;
}
#bs-braille-close-hint { font-size: 12px; color: #7c8794; }
#bs-braille-close-btn {
  flex: none; min-height: 32px; padding: 4px 10px;
  font: inherit; font-size: 12px; color: #9aa6b5;
  background: transparent; border: 1px solid #2c3948; border-radius: 7px;
  cursor: pointer;
}
#bs-braille-close-btn:hover { color: #cfd8e3; border-color: #3d5166; }
#bs-braille-live {
  position: absolute; width: 1px; height: 1px; overflow: hidden;
  clip: rect(0 0 0 0); white-space: nowrap;
}
@media (max-width: 700px) {
  #bs-braille-panel { padding: 16px 14px 12px; }
  #bs-braille-cells { padding: 10px; gap: 10px 16px; }
  .bs-braille-word { gap: 9px; }
}
`;
  document.head.appendChild(styleEl);
}

function ensureDom() {
  if (panelEl && panelEl.isConnected) return;

  // 挂进游戏屏内部（而不是 body）：Tab 焦点陷阱才够得到选项按钮；
  // 切到结算/开始页时随 section[hidden] 一起隐藏。没有 screens 时退回 body。
  const host = document.querySelector('.t6-screen[data-screen="game"]') || document.body;

  panelEl = document.createElement('div');
  panelEl.id = 'bs-braille-panel';
  panelEl.setAttribute('role', 'dialog');
  panelEl.setAttribute('aria-labelledby', 'bs-braille-title');
  panelEl.setAttribute('aria-hidden', 'true');
  panelEl.innerHTML = [
    '<h3 id="bs-braille-title">盲文告示牌</h3>',
    '<p class="bs-braille-lead">牌面是用拼音字母和数字写成的盲文。对照盲文表，把点阵读出来。</p>',
    '<div id="bs-braille-cells" role="img" aria-label="盲文点阵"></div>',
    '<div id="bs-braille-hint">按 <kbd>H</kbd> 查看盲文对照表</div>',
    '<div id="bs-braille-options" role="group" aria-label="选出这块告示牌的意思"></div>',
    '<div id="bs-braille-feedback"></div>',
    '<div class="bs-braille-foot">',
    '  <span id="bs-braille-close-hint">数字键 1 / 2 / 3 或点击选项作答 · Esc 关闭</span>',
    '  <button type="button" id="bs-braille-close-btn">关闭</button>',
    '</div>',
    '<div id="bs-braille-live" aria-live="polite" aria-atomic="true"></div>'
  ].join('\n');
  host.appendChild(panelEl);

  titleEl = panelEl.querySelector('#bs-braille-title');
  cellsEl = panelEl.querySelector('#bs-braille-cells');
  optionsEl = panelEl.querySelector('#bs-braille-options');
  feedbackEl = panelEl.querySelector('#bs-braille-feedback');
  closeHintEl = panelEl.querySelector('#bs-braille-close-hint');
  liveEl = panelEl.querySelector('#bs-braille-live');

  optionsEl.addEventListener('click', (e) => {
    const target = e.target;
    const btn = target && typeof target.closest === 'function'
      ? target.closest('.bs-braille-option')
      : null;
    if (!btn || !optionsEl.contains(btn)) return;
    choose(Number(btn.dataset.index));
  });

  const closeBtn = panelEl.querySelector('#bs-braille-close-btn');
  if (closeBtn) closeBtn.addEventListener('click', () => closePanel());
}

/* ------------------------- 事件入口 ------------------------- */

/** 收到 SIGN_BRAILLE：按 signId 找牌、打开面板。 */
function onSignBraille(payload) {
  const signId = payload && payload.signId;
  if (!signId) return;

  const sign = scene.signById(signId);
  if (!sign || !isBrailleSign(sign)) return;

  // 同一块牌已经开着：重复「读牌」不清空进度、不重新洗牌。
  if (openSign && openSign.id === sign.id && isPanelOpen()) return;

  openForSign(sign);
}

/** 玩家走开：超过 WALK_AWAY_RADIUS 米就关闭面板（不算完成）。 */
function onPlayerMoved(payload) {
  if (!openSign || !payload) return;
  if (typeof payload.x !== 'number' || typeof payload.z !== 'number') return;
  if (shouldAutoClose({ x: payload.x, z: payload.z }, openSign)) {
    closePanel({ message: '你走开了，盲文告示牌已关闭。' });
  }
}

/* ------------------------- 打开 / 关闭 ------------------------- */

function isPanelOpen() {
  return !!(openSign && panelEl && panelEl.classList.contains('on'));
}

/**
 * 打开某块盲文牌的面板（一般由 SIGN_BRAILLE 触发；导出给调试/测试用）。
 * @param {Object} sign
 * @returns {boolean} 是否成功打开（缺 answer 等脏数据时返回 false）
 */
export function openForSign(sign) {
  if (!panelEl || !isBrailleSign(sign)) return false;

  const current = scene.getCurrent();
  const signs = (current && current.signs) || [];
  const built = buildOptions(signs, sign);
  if (!built.options.length) {
    console.warn('[braille-signs] 告示牌缺少 answer，无法生成选项：', sign.id);
    return false;
  }

  clearCloseTimer();
  openSign = sign;
  options = built.options;
  correctIndex = built.correctIndex;
  solved = false;
  attempts = 0;

  // 降难度：开局 25 秒还没答出来 → 自动给一条「先对第一个词」的提示
  hintShown = false;
  clearHintTimer();
  hintTimer = setTimeout(() => { hintTimer = 0; showHint(); }, HINT_AFTER_MS);

  let encoded = '';
  try {
    encoded = encodeBraille(String(sign.braille));
  } catch (err) {
    console.warn('[braille-signs] encodeBraille 失败：', err);
  }
  if (typeof encoded !== 'string') encoded = '';

  const cellCount = renderBraille(encoded);
  if (cellCount === 0) {
    cellsEl.textContent = '';
    const msg = document.createElement('p');
    msg.className = 'bs-braille-empty';
    msg.textContent = '盲文点阵暂时没有生成出来。请按 Esc 关闭后再试一次。';
    cellsEl.appendChild(msg);
    cellsEl.setAttribute('aria-label', '盲文点阵生成失败');
  }

  panelEl.dataset.signId = sign.id;
  titleEl.textContent = '盲文告示牌';
  optionsEl.textContent = '';
  renderOptions();
  setFeedback('', '');
  panelEl.classList.remove('solved');
  panelEl.classList.add('on');
  panelEl.setAttribute('aria-hidden', 'false');
  if (closeHintEl) closeHintEl.textContent = '数字键 1 / 2 / 3 或点击选项作答 · Esc 关闭';

  live('盲文告示牌。请摸读点阵，按数字键 1、2、3 或点击选项，选出它的意思。按 H 可以打开盲文对照表。');
  return true;
}

/**
 * 关闭面板（Esc / 关闭按钮 / 走远 / 答对后自动关）。
 * 关闭本身不完成任务；任务只在 choose() 答对时经 completeReadSign() 推进。
 *
 * @param {{silent?: boolean, message?: string}} [opts]
 */
export function closePanel(opts = {}) {
  const { silent = false, message = '已关闭盲文告示牌。' } = opts || {};
  const wasOpen = isPanelOpen();

  clearCloseTimer();
  clearHintTimer();
  hintShown = false;
  openSign = null;
  options = [];
  correctIndex = -1;
  solved = false;
  attempts = 0;

  if (panelEl) {
    panelEl.classList.remove('on', 'solved');
    panelEl.setAttribute('aria-hidden', 'true');
  }

  if (wasOpen && !silent) live(message);
}

/** 对外别名：关闭面板（调试/测试用）。 */
export function close() {
  closePanel();
}

function scheduleClose(ms) {
  clearCloseTimer();
  closeTimer = setTimeout(() => {
    closeTimer = null;
    closePanel({ silent: true });
  }, ms);
}

function clearCloseTimer() {
  if (closeTimer !== null) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
}

/* ------------------------- 提示（降难度） ------------------------- */

/** 答错一次、或 25 秒还没答出来 → 给一条「先对第一个词」的部位提示。 */
const HINT_AFTER_MS = 25000;

function clearHintTimer() {
  if (hintTimer) { clearTimeout(hintTimer); hintTimer = 0; }
}

function hintText() {
  return (openSign && typeof openSign.hint === 'string' && openSign.hint) ||
    '按 H 打开盲文对照表，一个词一个词对。';
}

function showHint() {
  if (!openSign || solved || hintShown) return;
  hintShown = true;
  clearHintTimer();
  setFeedback(`提示：${hintText()}`, '');
  live(`提示：${hintText()}`);
}

/* ------------------------- 渲染 ------------------------- */

/**
 * 画 2×3 点阵。每个盲文字符一格：2 列 × 3 行、16px 圆点，
 * DOM 顺序行优先 dot1 dot4 / dot2 dot5 / dot3 dot6（与 braille.js 的 .t6-braille-cell 一致）。
 *
 * @param {string} encoded encodeBraille() 的返回值
 * @returns {number} 画出的点阵格数
 */
function renderBraille(encoded) {
  cellsEl.textContent = '';
  const words = splitBrailleWords(encoded);
  let cells = 0;

  for (const word of words) {
    const wordEl = document.createElement('div');
    wordEl.className = 'bs-braille-word';

    for (const ch of word) {
      const bits = cellBits(ch);
      if (!bits) continue;

      const cell = document.createElement('div');
      cell.className = 'bs-braille-cell';
      for (const on of bits) {
        const dot = document.createElement('span');
        dot.className = 'bs-braille-dot' + (on ? ' on' : '');
        cell.appendChild(dot);
      }
      wordEl.appendChild(cell);
      cells += 1;
    }

    if (wordEl.children.length) cellsEl.appendChild(wordEl);
  }

  const total = countBrailleCells(encoded);
  cellsEl.setAttribute('aria-label', `盲文点阵，共 ${total} 格`);
  return cells;
}

function renderOptions() {
  optionsEl.textContent = '';
  options.forEach((text, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bs-braille-option';
    btn.dataset.index = String(index);
    btn.dataset.key = String(index + 1);
    btn.disabled = solved;

    const key = document.createElement('span');
    key.className = 'bs-braille-key';
    key.setAttribute('aria-hidden', 'true');
    key.textContent = String(index + 1);

    const label = document.createElement('span');
    label.className = 'bs-braille-option-text';
    label.textContent = text;

    btn.append(key, label);
    optionsEl.appendChild(btn);
  });
}

function setFeedback(text, kind) {
  if (!feedbackEl) return;
  feedbackEl.textContent = text;
  feedbackEl.classList.toggle('ok', kind === 'ok');
  feedbackEl.classList.toggle('bad', kind === 'bad');
}

function live(msg) {
  if (!liveEl) return;
  // 同一句话连说两次时补一个零宽空格，屏幕阅读器才会再读一遍。
  liveEl.textContent = msg === lastLive ? msg + '\u200B' : msg;
  lastLive = msg;
}

/* ------------------------- 答题 ------------------------- */

/**
 * 选第 index 个选项（0 起）。答对：标正确、反馈「对了」、完成任务、1 秒后关；
 * 答错：反馈「不对，再对照一下」、标红、可继续选（不重排）。
 *
 * @param {number} index
 * @returns {boolean} 是否答对
 */
export function choose(index) {
  if (openSign === null || solved) return false;
  if (!Number.isInteger(index) || index < 0 || index >= options.length) return false;

  attempts += 1;
  const buttons = Array.from(optionsEl.querySelectorAll('.bs-braille-option'));
  const chosen = buttons.find((b) => Number(b.dataset.index) === index) || null;

  if (index === correctIndex) {
    solved = true;
    clearHintTimer();
    for (const b of buttons) {
      b.disabled = true;
      b.classList.remove('wrong');
      delete b.dataset.wrong;
    }
    if (chosen) chosen.classList.add('correct');
    panelEl.classList.add('solved');
    setFeedback('对了', 'ok');
    if (closeHintEl) closeHintEl.textContent = '答对了，正在关闭…';

    let completed = 0;
    try {
      completed = completeReadSign(openSign.id);
    } catch (err) {
      console.error('[braille-signs] completeReadSign 失败：', err);
    }
    live(completed > 0 ? '对了。任务完成。' : '对了。');
    scheduleClose(CORRECT_CLOSE_MS);
    return true;
  }

  if (chosen) {
    chosen.classList.add('wrong');
    chosen.dataset.wrong = '1';
  }
  // 答错一次就给出「先对第一个词」的部位提示（降难度）
  if (!hintShown) { hintShown = true; clearHintTimer(); }
  setFeedback(`不对，再对照一下。提示：${hintText()}`, 'bad');
  if (closeHintEl) closeHintEl.textContent = '数字键 1 / 2 / 3 或点击选项再选一次 · Esc 关闭';
  live(`不对，再对照一下。提示：${hintText()}`);
  return false;
}

/* ------------------------- 键盘 ------------------------- */

function optionIndexFromEvent(e) {
  if (e.key === '1' || e.key === '2' || e.key === '3') return Number(e.key) - 1;
  switch (e.code) {
    case 'Digit1': case 'Numpad1': return 0;
    case 'Digit2': case 'Numpad2': return 1;
    case 'Digit3': case 'Numpad3': return 2;
    default: return -1;
  }
}

function isEditableTarget(target) {
  if (!target || !target.tagName) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable === true;
}

function onKeyDown(e) {
  // 面板没开：完全不碰键盘（不 preventDefault，不拦 Esc）
  if (openSign === null) return;
  // 别的模块/对照表已经处理过这个事件
  if (e.defaultPrevented) return;
  // 不抢浏览器/系统快捷键
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // 只在游戏屏生效（没有 screens 的测试页里 dataset 可能是空的，也放行）
  const screen = document.documentElement && document.documentElement.dataset
    ? document.documentElement.dataset.t6Screen
    : '';
  if (screen && screen !== 'game') return;
  // 正在打字（例如右下角输入框）：数字与 Esc 归输入框
  if (isEditableTarget(e.target)) return;

  // 盲文对照表开着：按键归它。它的 capture 监听一般已经截住；
  // 这里再加一道保险，保证不会在对照表下面把题答了。
  let chartOpen = false;
  try {
    chartOpen = typeof isChartOpen === 'function' && isChartOpen() === true;
  } catch (_) {
    chartOpen = false;
  }
  if (chartOpen) return;

  const index = optionIndexFromEvent(e);
  const isEsc = e.key === 'Escape' || e.code === 'Escape';
  if (index < 0 && !isEsc) return;

  // 面板开着时，1/2/3 与 Esc 只服务于答题：
  // 不能再落到 screens.js（1=前进 2=向左 3=向右、Esc=结束本局）或 player.js（WASD/空格）。
  e.preventDefault();
  e.stopImmediatePropagation();

  if (e.repeat) return;

  if (isEsc) {
    closePanel();
    return;
  }

  if (solved) return;
  choose(index);
}

/* ------------------------- 调试 / 状态 ------------------------- */

/** 当前面板状态快照（QA / 调试用；不往 DOM 里暴露答案）。 */
export function getState() {
  return {
    open: isPanelOpen(),
    signId: openSign ? openSign.id : null,
    options: options.slice(),
    correctIndex,
    solved,
    attempts
  };
}

/** 与 getState 同义（沿用 screens/input 模块的 debugState 命名）。 */
export function debugState() {
  return getState();
}

/* 纯逻辑一并再导出，方便从本模块直接 import（测试也可以直接引 logic 文件） */
export {
  buildOptions,
  shuffle,
  cellBits,
  splitBrailleWords,
  countBrailleCells,
  distanceToSign,
  shouldAutoClose,
  isBrailleSign,
  DOT_ORDER,
  WALK_AWAY_RADIUS
} from './braille-signs-logic.js';

export default {
  init,
  dispose,
  openForSign,
  close,
  closePanel,
  choose,
  getState,
  debugState
};
