/**
 * 盲文关卡（盲文阅览室）
 *
 * 玩法：
 *   · 走廊两侧有三块盲文牌。走近后按 E 触摸。
 *   · 面板上会显示「读到的盲文」——每个字符按 2×3 的凸点点阵画出来，
 *     下面给出翻译（中文）。
 *   · 三块牌子各给一位数（百位 / 十位 / 个位）。
 *   · 走廊尽头是阅览室的门。按 E 打开门禁，用数字键输入三位密码，回车确认。
 *   · 正确 → 门开 → 完成本关；错误 → 清除重输。
 *
 * 数据全部来自 content/scene2.json 的 "braille" 字段（不硬编码在 JS 里）。
 * 键盘：E 交互 / 数字键输入 / Enter 确认 / Backspace 退格 / Esc 叫回（面板开着时）。
 */

import { bus, emit } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as scene from '../world/scene.js';
import * as player from '../world/player.js';
import * as audio from '../audio/engine.js';
import * as story from '../ui/story.js';
import * as readingRoom from '../world/readingRoom.js';

/* ------------------------- 状态 ------------------------- */

let inited = false;
let styleEl = null;
let panelEl = null;
let hintEl = null;
let liveEl = null;
let cellsEl = null;
let textEl = null;
let titleEl = null;
let keypadEl = null;
let keypadDisplay = null;
let closeHintEl = null;

let data = null;         // scene.json.braille
let sceneId = null;

const read = new Set();
let solved = false;
let panelMode = null;     // null | 'plate' | 'keypad'
let entry = '';
let near = null;          // { kind:'plate'|'door', plate? }

/* ------------------------- 初始化 ------------------------- */

export function init() {
  if (inited || typeof document === 'undefined') return;
  inited = true;

  ensureStyle();
  ensureDom();

  window.addEventListener('keydown', onKeyDown, true);
  bus.on(EVENTS.SESSION_START, resetState);

  console.info('[braille] 盲文关卡模块已就位（场景里带 braille 字段时生效）');
}

function resetState() {
  read.clear();
  solved = false;
  panelMode = null;
  entry = '';
  near = null;
  // 只通过 .on 类控制显隐：这里曾经写过内联 style.display = 'none'，
  // 内联样式优先级比 #t6-braille-panel.on { display:block } 高，
  // 导致按 E 后面板“打开”了却永远看不见。
  if (panelEl) panelEl.classList.remove('on');
  if (hintEl) { hintEl.textContent = ''; hintEl.classList.remove('on'); }
}

function ensureStyle() {
  if (styleEl) return;
  styleEl = document.createElement('style');
  styleEl.textContent = `
#t6-braille-hint {
  position: fixed; left: 50%; bottom: 46px; transform: translateX(-50%);
  z-index: 64; padding: 4px 12px; border-radius: 12px;
  background: rgba(0,0,0,.55); color: #cfd8e3;
  font: 13px/1.5 system-ui, sans-serif; letter-spacing: .04em;
  pointer-events: none; opacity: 0; transition: opacity .2s;
  white-space: nowrap;
}
#t6-braille-hint.on { opacity: 1; }

#t6-braille-panel {
  position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%);
  z-index: 80; display: none; box-sizing: border-box;
  width: min(540px, 88vw); padding: 22px 26px 18px;
  background: rgba(8,12,18,.96);
  border: 1px solid rgba(255,209,102,.28);
  border-radius: 12px;
  color: #eef2f7;
  font: 15px/1.6 system-ui, sans-serif;
  box-shadow: 0 0 60px rgba(0,0,0,.7);
}
#t6-braille-panel.on { display: block; }
#t6-braille-panel h3 { margin: 0 0 4px; font-size: 15px; font-weight: 600; color: #ffd166; letter-spacing: .08em; }
#t6-braille-cells { display: flex; gap: 18px; flex-wrap: wrap; padding: 16px 0 8px; align-items: center; }
.t6-braille-cell { display: grid; grid-template-columns: repeat(2, 16px); grid-auto-rows: 16px; gap: 5px 7px; }
.t6-braille-dot { width: 16px; height: 16px; border-radius: 50%; background: rgba(255,255,255,.10); }
.t6-braille-dot.on { background: #ffd166; box-shadow: 0 0 8px rgba(255,209,102,.5); }
#t6-braille-raw { font-size: 26px; letter-spacing: .25em; color: #ffd166; }
#t6-braille-text { font-size: 20px; padding: 10px 0 4px; color: #fff; font-weight: 600; }
#t6-braille-sub { font-size: 13px; color: #8892a0; padding-bottom: 10px; }
#t6-braille-close { font-size: 12px; color: #7c8794; }
#t6-braille-keypad { display: none; grid-template-columns: repeat(3, 64px); gap: 8px; padding: 12px 0; }
#t6-braille-keypad.on { display: grid; }
#t6-braille-keypad button {
  padding: 10px 0; font-size: 18px; background: #131b26; color: #dfe8f3;
  border: 1px solid #2c3948; border-radius: 8px; cursor: pointer;
}
#t6-braille-keypad button:hover { background: #1c2836; }
#t6-braille-code { font: 700 30px/1 ui-monospace, monospace; letter-spacing: 14px; color: #ffd166; padding: 6px 0 2px; min-height: 34px; }
#t6-braille-msg { font-size: 13px; color: #c98888; min-height: 18px; }
#t6-braille-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
`;
  document.head.appendChild(styleEl);
}

function ensureDom() {
  if (panelEl) return;

  hintEl = document.createElement('div');
  hintEl.id = 't6-braille-hint';
  document.body.appendChild(hintEl);

  panelEl = document.createElement('div');
  panelEl.id = 't6-braille-panel';
  panelEl.setAttribute('role', 'dialog');
  panelEl.setAttribute('aria-label', '盲文');
  panelEl.innerHTML =
    '<h3 id="t6-braille-title"></h3>' +
    '<div id="t6-braille-cells"></div>' +
    '<div id="t6-braille-raw"></div>' +
    '<div id="t6-braille-text"></div>' +
    '<div id="t6-braille-sub"></div>' +
    '<div id="t6-braille-code"></div>' +
    '<div id="t6-braille-keypad"></div>' +
    '<div id="t6-braille-msg"></div>' +
    '<div id="t6-braille-close"></div>' +
    '<div id="t6-braille-live" aria-live="polite"></div>';
  document.body.appendChild(panelEl);

  titleEl = panelEl.querySelector('#t6-braille-title');
  cellsEl = panelEl.querySelector('#t6-braille-cells');
  textEl = panelEl.querySelector('#t6-braille-text');
  keypadEl = panelEl.querySelector('#t6-braille-keypad');
  keypadDisplay = panelEl.querySelector('#t6-braille-code');
  closeHintEl = panelEl.querySelector('#t6-braille-close');
  liveEl = panelEl.querySelector('#t6-braille-live');

  // 数字键盘按钮（鼠标 / 触屏也能用）
  for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✓']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = k;
    b.addEventListener('click', () => {
      if (k === '⌫') entry = entry.slice(0, -1);
      else if (k === '✓') submitCode();
      else entry = (entry + k).slice(0, 3);
      refreshKeypad();
    });
    keypadEl.appendChild(b);
  }
}

/* ------------------------- 场景数据 ------------------------- */

function syncScene() {
  const cur = scene.getCurrent();
  const d = cur && cur.json && cur.json.braille;
  if (!d) { data = null; sceneId = null; return; }
  if (sceneId === cur.id) return;

  sceneId = cur.id;
  data = d;
  read.clear();
  solved = false;
  panelMode = null;
  entry = '';
  if (panelEl) panelEl.classList.remove('on');
}

/* ------------------------- 每帧：找最近的可交互物 ------------------------- */

export function update(dt, p) {
  if (!inited) return;
  syncScene();
  if (!data || !p) {
    if (hintEl && hintEl.classList.contains('on')) hintEl.classList.remove('on');
    return;
  }

  const radius = data.interactRadius || 1.9;
  const doorR = data.doorRadius || 2.0;

  let best = null;

  for (const plate of data.plates || []) {
    const d = Math.hypot(p.x - plate.pos[0], p.z - plate.pos[1]);
    if (d <= radius && (!best || d < best.d)) best = { kind: 'plate', plate, d };
  }

  if (data.door) {
    const d = Math.hypot(p.x - data.door.pos[0], p.z - data.door.pos[1]);
    if (d <= doorR && (!best || d < best.d)) best = { kind: 'door', d };
  }

  near = best;

  if (hintEl) {
    if (panelMode) {
      hintEl.classList.remove('on');
    } else if (near && near.kind === 'plate') {
      hintEl.textContent = `盲文牌 · 按 E 触摸（${read.has(near.plate.id) ? '已读' : '未读'}）· 按 H 看盲文对照表`;
      hintEl.classList.add('on');
    } else if (near && near.kind === 'door' && !solved) {
      hintEl.textContent = solved ? '' : '门禁 · 按 E 输入三位密码';
      hintEl.classList.add('on');
    } else {
      hintEl.classList.remove('on');
    }
  }
}

/* ------------------------- 交互 ------------------------- */

function onKeyDown(e) {
  if (typeof document !== 'undefined' && document.documentElement.dataset.t6Screen !== 'game') return;
  if (!data) return;

  const code = e.code;

  if (panelMode === 'keypad') {
    if (e.key >= '0' && e.key <= '9') {
      entry = (entry + e.key).slice(0, 3);
      refreshKeypad();
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }
    if (code === 'Backspace') {
      entry = entry.slice(0, -1);
      refreshKeypad();
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }
    if (code === 'Enter' || code === 'NumpadEnter') {
      submitCode();
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }
    if (code === 'Escape') {
      closePanel();
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }
    if (code === 'KeyE') {
      closePanel();
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }
  } else if (panelMode === 'plate') {
    if (code === 'Escape' || code === 'KeyE') {
      closePanel();
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }
  }

  if (code === 'KeyE') {
    if (panelMode) { closePanel(); e.preventDefault(); e.stopPropagation(); return; }
    if (!near) return;

    if (near.kind === 'plate') {
      openPlate(near.plate);
      e.preventDefault(); e.stopPropagation();
    } else if (near.kind === 'door') {
      openKeypad();
      e.preventDefault(); e.stopPropagation();
    }
  }
}

function openPlate(plate) {
  panelMode = 'plate';
  read.add(plate.id);

  titleEl.textContent = '盲文牌 · 你摸到的点字';
  renderBraille(plate.braille || '');

  textEl.textContent = plate.text || '';
  keypadEl.classList.remove('on');
  panelEl.querySelector('#t6-braille-sub').textContent =
    '手指从左到右摸过 2×3 的凸点：上面亮的是摸到的点。下面是翻译。';
  closeHintEl.textContent = '按 E 或 Esc 收回手 · 按 H 看盲文对照表';

  keypadDisplay.textContent = '';
  panelEl.querySelector('#t6-braille-msg').textContent = '';

  panelEl.classList.add('on');
  announce(`盲文牌。${plate.text || ''}`);
}

function openKeypad() {
  if (solved) return;

  panelMode = 'keypad';
  entry = '';

  titleEl.textContent = '旧资料室的门 · 门禁';
  cellsEl.innerHTML = '';
  panelEl.querySelector('#t6-braille-raw').textContent = '';
  textEl.textContent = '请输入三位密码';
  panelEl.querySelector('#t6-braille-sub').textContent =
    '用数字键输入（或点下面的按钮），回车确认。';
  closeHintEl.textContent = '按 Esc 或 E 收回手 · 按 H 看盲文对照表';
  panelEl.querySelector('#t6-braille-msg').textContent = '';

  keypadEl.classList.add('on');
  refreshKeypad();
  panelEl.classList.add('on');
  announce('门禁。请输入三位密码。');
}

function refreshKeypad() {
  if (!keypadDisplay) return;
  const shown = (entry + '___').slice(0, 3).split('').join(' ');
  keypadDisplay.textContent = shown;
}

function submitCode() {
  if (solved) return;
  const code = String(data.code || '').trim();
  if (entry.length < 3) {
    panelEl.querySelector('#t6-braille-msg').textContent = '还差数字。';
    return;
  }
  if (entry === code) {
    solved = true;
    try { readingRoom.quiet(); } catch (_) {}
    closePanel();
    panelEl.querySelector('#t6-braille-msg').textContent = '';

    announce('咔哒。门开了。');
    try { audio.playSfx('success', { gain: 0.5 }); } catch (_) {}

    const cur = scene.getCurrent();
    const task = cur && cur.tasks && cur.tasks[0];
    const taskId = task ? task.id : 'braille_solved';

    // 门开之后先把「321」的结局字幕播完，再上报任务完成。
    // 否则 session 会在 5 秒后自动结算，字幕放到一半就被掐掉。
    const finish = () => emit(EVENTS.TASK_DONE, { taskId });
    story.playOutro(cur && cur.id).then(finish, finish);
  } else {
    panelEl.querySelector('#t6-braille-msg').textContent = '密码不对。再摸一遍盲文牌。';
    entry = '';
    refreshKeypad();
    announce('密码不对。');
  }
}

function closePanel() {
  panelMode = null;
  if (panelEl) panelEl.classList.remove('on');
}

/* ------------------------- 盲文渲染 ------------------------- */

/** Unicode Braille 点字 → 2×3 点阵 */
function renderBraille(str) {
  cellsEl.innerHTML = '';

  for (const ch of str) {
    const cp = ch.codePointAt(0);
    if (cp < 0x2800 || cp > 0x28FF) continue;

    const bits = cp - 0x2800;
    const cell = document.createElement('div');
    cell.className = 't6-braille-cell';

    // DOM 顺序 = 行优先：dot1 dot4 / dot2 dot5 / dot3 dot6
    for (const bitIndex of [0, 3, 1, 4, 2, 5]) {
      const dot = document.createElement('span');
      dot.className = 't6-braille-dot' + (((bits >> bitIndex) & 1) ? ' on' : '');
      cell.appendChild(dot);
    }
    cellsEl.appendChild(cell);
  }

  panelEl.querySelector('#t6-braille-raw').textContent = str;
}

function announce(msg) {
  if (liveEl) liveEl.textContent = msg;
}

export default { init, update };
