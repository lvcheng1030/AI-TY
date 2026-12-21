/**
 * 触觉交互 · E 键「触摸」
 *
 * 需求（用户原话）：
 *   「设置 E 按键不仅为盲文阅读键，可以说是触摸键，当玩家遇到障碍物时，
 *     可以通过触摸来分辨面前事物」
 *
 * 所以 E 在《循声而至》里不再只是「盲文阅览室开牌 / 门禁」，而是统一的「伸手摸一摸」：
 *   1. 附近有告示牌（≤ 4m，与 tasks.js 的 READ_RADIUS 一致）→ 走读牌流程：
 *      发 INTENT read_sign，由 tasks.js 交给 braille-signs 打开盲文答题面板。
 *      为防 lastPos 尚未随传送更新，带 braille 的牌会再兜底补发一次 SIGN_BRAILLE。
 *   2. 否则摸最近的障碍物（到矩形外沿 ≤ 1.8m）→ 屏幕 toast + 中文语音 + a11y 播报，
 *      按障碍物 id 给出一句触感描述。
 *   3. 都没摸到 → 「前面什么也没摸到。」（1.2s 内最多一次，避免连按刷屏）。
 *
 * 边界（不抢别人的按键）：
 *   · 只在游戏屏（documentElement.dataset.t6Screen === 'game'）生效；
 *   · scene2（当前场景带 braille 数据）的 E 完全归 braille.js，直接 return；
 *   · 盲文答题面板 / 盲文对照表 / 剧情字幕打开时一律不处理；
 *   · 输入框 / textarea / select / contentEditable 里打字时不处理；
 *   · 按住不放的自动重复（e.repeat）、已被前面模块 preventDefault 的事件、
 *     带 ctrl/alt/meta 的组合键不处理；
 *   · 捕获阶段监听，注册在 brailleChart / braille / brailleSigns 之后（见 main.js）：
 *     它们先拿到 E；scene2 由 braille.js 直接处理（含 stopImmediate），
 *     答题面板 / 对照表开着时本模块的守卫也会让开，不抢键。
 *
 * 语音：优先走全游戏统一的预渲染音色 voice.speak(lineId, { priority: HINT })——
 * 7 条 S_TOUCH_* 台词（见 content/lines.csv / assets/voice）与触感文案一一对应。
 * 同一 lineId 0.8s 去重、排队或等 mp3 加载时 voice.speak 会返回 false：按约定静默，
 * 不再叠浏览器 TTS（voice 会在加载完 / 队列轮到时自己播）。只有 voice 不可用或
 * 未就绪（音频未解锁、没有 AudioContext、speak 抛错）时，才用浏览器 speechSynthesis
 * 念描述文本兜底。toast 与 a11y.announce 始终照常，保证「听得到」也「读得到」。
 *
 * 纯函数（distanceToRect / pickTouchTarget / describeObstacle / isWithinDebounce）
 * 不依赖 DOM，可在 Node 里直接测；init() / debugState() 才碰浏览器环境。
 */

import { emit } from '../core/bus.js';
import { EVENTS, INTENTS } from '../core/contracts.js';
import { headingToVec } from '../core/vec.js';
import * as scene from '../world/scene.js';
import * as player from '../world/player.js';
import * as a11y from '../ui/a11y.js';
import { isOpen as isChartOpen } from '../ui/braille-chart.js';
import { isActive as isStoryActive } from '../ui/story.js';
import { isBrailleSign } from './braille-signs-logic.js';
import * as voice from '../speech/voice.js';

/* ------------------------- 可调常量 ------------------------- */

/** 「附近有告示牌」的半径（米）——与 tasks.js 的 READ_RADIUS 保持一致。 */
export const SIGN_RADIUS = 4;

/** 到障碍物矩形外沿多近才算「摸得到」（米）。 */
export const TOUCH_RADIUS = 1.8;

/** 离得这么近就忽略朝向（米）：贴着脸的东西，背对着也能摸到。 */
export const CLOSE_IGNORE_HEADING = 0.9;

/** 连按 E 的最小间隔（毫秒）。 */
export const DEBOUNCE_MS = 400;

/** 「什么也没摸到」的最小重复间隔（毫秒）。 */
export const EMPTY_COOLDOWN_MS = 1200;

/** toast 停留多久后开始淡出（毫秒）；淡出动画 0.26s 见 CSS。 */
export const TOAST_MS = 2600;

/* ------------------------- 文案表 ------------------------- */

/**
 * 障碍物 id → 一句「指尖摸到了什么」。
 * 只写有明确实物设定的；h_* 等其它障碍走通用句（见 describeObstacle）。
 */
export const OBSTACLE_DESCRIPTIONS = Object.freeze({
  bikes: '指尖碰到冰凉的车架和橡胶轮胎——是一排自行车。',
  lamp: '一根冰凉的金属圆杆，表面有细细的漆纹——是路灯杆。',
  bin: '一个带竖棱的塑料桶，盖子是松的——是垃圾桶。',
  planter: '粗糙的水泥池边，里面是松软的土和叶子——是花坛。',
  teach_wall: '粗糙的砖墙，砖缝有点潮——是教学楼的外墙。'
});

/** 没有专门文案的障碍物（例如 scene_horror 里的 h_*）。 */
export const GENERIC_OBSTACLE_DESCRIPTION = '摸到一件坚硬冰凉的东西，说不上是什么。';

/** 1.8m 内没有任何东西时说的话。 */
export const NOTHING_TOUCH_DESCRIPTION = '前面什么也没摸到。';

/**
 * 障碍物 id → 预渲染台词 id（assets/voice/S_TOUCH_*.mp3，content/lines.csv 末尾）。
 * 台词文本与 OBSTACLE_DESCRIPTIONS 一一对应；音频走全游戏统一的 xiaoxiao 音色。
 * 通用的两处（未知障碍 / 空手）用下面单独的常量：
 *   S_TOUCH_GENERIC ← GENERIC_OBSTACLE_DESCRIPTION
 *   S_TOUCH_NOTHING ← NOTHING_TOUCH_DESCRIPTION
 */
export const OBSTACLE_LINE_IDS = Object.freeze({
  bikes: 'S_TOUCH_BIKES',
  lamp: 'S_TOUCH_LAMP',
  bin: 'S_TOUCH_BIN',
  planter: 'S_TOUCH_PLANTER',
  teach_wall: 'S_TOUCH_WALL'
});

/** 没有专属文案的障碍物（h_* 等）的预渲染台词 id。 */
export const GENERIC_TOUCH_LINE_ID = 'S_TOUCH_GENERIC';

/** 1.8m 内什么都没摸到时的预渲染台词 id。 */
export const NOTHING_TOUCH_LINE_ID = 'S_TOUCH_NOTHING';

/** 全部 7 条触摸台词 id（main.js 的 preloadVoice() 用）。 */
export const TOUCH_LINE_IDS = Object.freeze([
  ...Object.values(OBSTACLE_LINE_IDS),
  GENERIC_TOUCH_LINE_ID,
  NOTHING_TOUCH_LINE_ID
]);

/* ------------------------- 纯函数 ------------------------- */

/**
 * 点到矩形外沿的最短距离（米）；点在矩形内为 0。
 *
 * 注意与 tasks.js 的 distanceToRect(pos, rect) 参数顺序不同：
 * 这里按「(px, pz, rect)」的标量入参，方便在纯 Node 测试里直接写数字。
 *
 * @param {number} px 玩家 x（东为正）
 * @param {number} pz 玩家 z（南为正；本关前进方向是 -z）
 * @param {[number,number,number,number]} rect [x, z, 宽, 高]
 * @returns {number} 距离（米）；脏数据返回 Infinity
 */
export function distanceToRect(px, pz, rect) {
  if (!Number.isFinite(px) || !Number.isFinite(pz)) return Infinity;
  if (!Array.isArray(rect) || rect.length < 4) return Infinity;

  const x = Number(rect[0]);
  const z = Number(rect[1]);
  const w = Number(rect[2]);
  const h = Number(rect[3]);
  if (![x, z, w, h].every(Number.isFinite)) return Infinity;

  const dx = Math.max(x - px, 0, px - (x + w));
  const dz = Math.max(z - pz, 0, pz - (z + h));
  return Math.hypot(dx, dz);
}

/**
 * 当前场景是否带盲文关卡数据（scene2 的 E 归 braille.js 管）。
 * 兼容内部结构里的 `json.braille` 与测试快照里的顶层 `braille`。
 *
 * @param {Object|null} world
 * @returns {boolean}
 */
function hasBrailleData(world) {
  if (!world) return false;
  return Boolean(world.braille || (world.json && world.json.braille));
}

/** 点到矩形上最近的点（用于判断障碍在不在玩家前方）。 */
function closestPointOnRect(px, pz, rect) {
  const [x, z, w, h] = rect;
  return {
    x: Math.min(Math.max(px, x), x + w),
    z: Math.min(Math.max(pz, z), z + h)
  };
}

/**
 * 障碍物是否在玩家「前方 ±90°」内（含边界）。站在障碍里 / 重叠时视为在前方。
 *
 * @param {number} px
 * @param {number} pz
 * @param {number} heading 0=正北(-z)，顺时针增大（全项目约定）
 * @param {[number,number,number,number]} rect
 * @returns {boolean}
 */
function isInFront(px, pz, heading, rect) {
  const near = closestPointOnRect(px, pz, rect);
  const dx = near.x - px;
  const dz = near.z - pz;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return true;

  const fwd = headingToVec(heading);
  const dot = (dx * fwd.x + dz * fwd.z) / len;
  return dot >= -1e-9; // ±90°（含边界）
}

/**
 * 纯选择：这次按 E 应该摸到什么？
 *
 * 规则（按优先级）：
 *   1. 场景带盲文数据 → 不归触摸管：{ kind: null, reason: 'braille-scene' }。
 *   2. 4m 内最近的告示牌 → { kind: 'sign', id, signId, sign, distance }。
 *      只看距离不看朝向（与 scene.nearestSign 的约定一致：背对着牌子也能读）。
 *   3. 1.8m 内最近的障碍物 → { kind: 'obstacle', id, obstacleId, obstacle, distance }。
 *      朝向只做「偏好」：前方 ±90° 或离得极近（≤ 0.9m）的候选优先，在其中取最近；
 *      没有这类候选时退回最近的障碍（贴着东西不该什么都摸不到）。
 *   4. 都没有 → { kind: null, reason: 'none' }。
 *
 * @param {Object|null} world 场景快照（至少含 signs / obstacles；scene.getCurrent() 即可）
 * @param {{x:number,z:number,heading?:number}} pos 玩家位置
 * @param {{signRadius?:number,touchRadius?:number,closeRadius?:number}} [opts]
 * @returns {{kind:'sign'|'obstacle'|null, reason?:string,
 *   id?:string, signId?:string, sign?:Object, obstacleId?:string, obstacle?:Object, distance?:number}}
 */
export function pickTouchTarget(world, pos, opts = {}) {
  if (!world || !pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) {
    return { kind: null, reason: 'invalid' };
  }
  if (hasBrailleData(world)) return { kind: null, reason: 'braille-scene' };

  const signRadius = Number.isFinite(opts.signRadius) ? opts.signRadius : SIGN_RADIUS;
  const touchRadius = Number.isFinite(opts.touchRadius) ? opts.touchRadius : TOUCH_RADIUS;
  const closeRadius = Number.isFinite(opts.closeRadius) ? opts.closeRadius : CLOSE_IGNORE_HEADING;

  // 1) 告示牌优先：牌子比旁边的障碍更「值得读」。
  let bestSign = null;
  let bestSignD = Infinity;
  for (const sign of Array.isArray(world.signs) ? world.signs : []) {
    if (!sign || !Array.isArray(sign.pos) || sign.pos.length < 2) continue;
    const sx = Number(sign.pos[0]);
    const sz = Number(sign.pos[1]);
    if (!Number.isFinite(sx) || !Number.isFinite(sz)) continue;
    const d = Math.hypot(sx - pos.x, sz - pos.z);
    if (d <= signRadius && d < bestSignD) {
      bestSignD = d;
      bestSign = sign;
    }
  }
  if (bestSign) {
    return {
      kind: 'sign',
      id: bestSign.id,
      signId: bestSign.id,
      sign: bestSign,
      distance: bestSignD
    };
  }

  // 2) 障碍物：到矩形外沿的距离。
  const candidates = [];
  for (const obstacle of Array.isArray(world.obstacles) ? world.obstacles : []) {
    if (!obstacle || !Array.isArray(obstacle.rect)) continue;
    const d = distanceToRect(pos.x, pos.z, obstacle.rect);
    if (d <= touchRadius) candidates.push({ obstacle, distance: d });
  }
  if (candidates.length === 0) return { kind: null, reason: 'none' };

  // 3) 朝向偏好：前方 ±90° 或贴得很近的优先；没有则退回全部候选。
  let pool = candidates;
  if (Number.isFinite(pos.heading)) {
    const preferred = candidates.filter((c) =>
      c.distance <= closeRadius || isInFront(pos.x, pos.z, pos.heading, c.obstacle.rect)
    );
    if (preferred.length > 0) pool = preferred;
  }

  // 稳定排序：距离相同按场景里的原始顺序。
  pool.sort((a, b) => a.distance - b.distance);
  const chosen = pool[0];

  return {
    kind: 'obstacle',
    id: chosen.obstacle.id,
    obstacleId: chosen.obstacle.id,
    obstacle: chosen.obstacle,
    distance: chosen.distance
  };
}

/**
 * 障碍物 id → 触感描述文案。
 *
 * @param {string} id 障碍物 id
 * @returns {string} 专属文案；没有专门设定（含 null / 未知 id / 原型链键）一律通用句
 */
export function describeObstacle(id) {
  if (typeof id === 'string' &&
      Object.prototype.hasOwnProperty.call(OBSTACLE_DESCRIPTIONS, id)) {
    return OBSTACLE_DESCRIPTIONS[id];
  }
  return GENERIC_OBSTACLE_DESCRIPTION;
}

/**
 * 障碍物 id → 预渲染台词 id。与 describeObstacle 同一套匹配规则：
 * 五件有专属文案的障碍各有 S_TOUCH_*；其它（h_* / 未知 / 空值）一律 S_TOUCH_GENERIC。
 *
 * @param {string} id 障碍物 id
 * @returns {string} content/lines.csv 里的台词 id
 */
export function lineIdForObstacle(id) {
  if (typeof id === 'string' &&
      Object.prototype.hasOwnProperty.call(OBSTACLE_LINE_IDS, id)) {
    return OBSTACLE_LINE_IDS[id];
  }
  return GENERIC_TOUCH_LINE_ID;
}

/**
 * 纯时间判定：now 是否还在 lastAt 之后的 gap 内。
 * 用来做 E 键 400ms 去抖与「没摸到」1.2s 冷却，方便单测。
 *
 * @param {number} now 当前毫秒时间戳
 * @param {number|null|undefined} lastAt 上次触发时间；没触发过传 null
 * @param {number} [gap=DEBOUNCE_MS]
 * @returns {boolean}
 */
export function isWithinDebounce(now, lastAt, gap = DEBOUNCE_MS) {
  if (!Number.isFinite(now) || !Number.isFinite(lastAt) || !Number.isFinite(gap)) return false;
  const dt = now - lastAt;
  return dt >= 0 && dt < gap;
}

/* ------------------------- 运行状态（仅浏览器） ------------------------- */

let inited = false;
let styleEl = null;
let toastEl = null;
let toastHideTimer = 0;

const state = {
  lastActionAt: null,
  lastEmptyAt: null,
  lastOutcome: null,      // 'sign' | 'obstacle' | 'empty' | null
  lastTarget: null,       // { kind, id, distance }
  lastDescription: '',
  lastSpoken: '',
  spokenCount: 0,         // 成功触发播报的次数（voice 起播 true 或 speechSynthesis 兜底）
  speechError: null,
  lastSource: null,       // 'voice' | 'voice-pending' | 'speechSynthesis' | 'none' | null
  lastLineId: null,
  fallbackCount: 0,       // 走 speechSynthesis 兜底的次数
  voice: {
    calls: 0,             // 调用 voice.speak 的次数
    started: 0,           // voice.speak 返回 true（立即起播）的次数
    pending: 0,           // voice.speak 返回 false（去重 / 排队 / 等加载）的次数
    lastLineId: null,
    lastResult: null
  },
  accepted: 0,
  ignored: {
    debounce: 0,
    notGame: 0,
    editable: 0,
    repeat: 0,
    prevented: 0,
    modifier: 0,
    brailleScene: 0,
    panelOpen: 0,
    chartOpen: 0,
    storyActive: 0,
    emptyCooldown: 0
  }
};

/* ------------------------- 初始化 ------------------------- */

/**
 * 建样式、挂 E 键监听。由 main.js 在 brailleSigns.init() 之后调一次；幂等。
 * 没有 DOM 的环境（纯 Node 测试）安全返回 { ok:false }。
 */
export function init() {
  if (inited) return { ok: true };
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { ok: false, reason: 'no-dom' };
  }

  inited = true;
  ensureStyle();
  window.addEventListener('keydown', onKeyDown, true);

  if (typeof window !== 'undefined') {
    window.__touch = {
      debugState,
      describeObstacle,
      pickTouchTarget,
      distanceToRect,
      getState: debugState
    };
  }

  console.info('[touch] E 键触摸已就位：附近有牌 → 读牌；否则摸最近的障碍物');
  return { ok: true };
}

/** 取消监听（测试/热重载用；正常一局结束不需要）。 */
export function dispose() {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onKeyDown, true);
  }
  if (toastHideTimer) {
    clearTimeout(toastHideTimer);
    toastHideTimer = 0;
  }
  if (toastEl) toastEl.classList.remove('on');
  inited = false;
}

/* ------------------------- 小工具 ------------------------- */

function currentScreen() {
  if (typeof document === 'undefined' || !document.documentElement) return '';
  const ds = document.documentElement.dataset;
  return (ds && ds.t6Screen) || '';
}

function isEditableTarget(target) {
  if (!target || !target.tagName) return false;
  const tag = String(target.tagName).toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable === true;
}

function isSpeechSupported() {
  return typeof window !== 'undefined' &&
    !!window.speechSynthesis &&
    typeof window.SpeechSynthesisUtterance === 'function';
}

function roundDistance(d) {
  return Number.isFinite(d) ? Math.round(d * 100) / 100 : null;
}

/* ------------------------- 键盘入口 ------------------------- */

/**
 * window keydown（capture）。
 * E 是「触摸」：读牌 / 摸障碍 / 空手。其余键一概不碰。
 */
function onKeyDown(e) {
  if (!inited || e.code !== 'KeyE') return;

  if (e.repeat) { state.ignored.repeat += 1; return; }
  if (e.defaultPrevented) { state.ignored.prevented += 1; return; }
  if (e.ctrlKey || e.altKey || e.metaKey) { state.ignored.modifier += 1; return; }

  // 只在游戏屏生效：开始页 / 校准页 / 结算页的 E 不是触摸。
  if (currentScreen() !== 'game') { state.ignored.notGame += 1; return; }

  // 正在输入框里打字：E 归输入框。
  if (isEditableTarget(e.target)) { state.ignored.editable += 1; return; }

  // scene2（盲文阅览室）：E 是 braille.js 的开牌 / 门禁 / 关面板键，本模块完全不碰。
  const cur = scene.getCurrent();
  if (cur && hasBrailleData(cur)) { state.ignored.brailleScene += 1; return; }

  // 主关卡盲文答题面板开着：E 不抢（面板用 1/2/3 作答、Esc 关闭）。
  if (isBrailleSignsPanelOpen()) { state.ignored.panelOpen += 1; return; }

  // 盲文对照表开着：按键全归它（它的 capture 一般已 stopImmediate，这里是第二道保险）。
  let chartOpen = false;
  try { chartOpen = isChartOpen() === true; } catch (_) { chartOpen = false; }
  if (chartOpen) { state.ignored.chartOpen += 1; return; }

  // 剧情字幕进行中：story 的 capture 已 stopImmediate，这里再防一手（直接派发事件的场景）。
  let storyOn = false;
  try { storyOn = isStoryActive() === true; } catch (_) { storyOn = false; }
  if (storyOn) { state.ignored.storyActive += 1; return; }

  // E 连按去抖：400ms 内只响应一次。
  const now = Date.now();
  if (isWithinDebounce(now, state.lastActionAt, DEBOUNCE_MS)) {
    state.ignored.debounce += 1;
    return;
  }
  state.lastActionAt = now;
  state.accepted += 1;

  // 是触摸键的地盘了：别再让同一个 E 落到别的监听器上。
  e.preventDefault();
  e.stopImmediatePropagation();

  performTouch(now);
}

function isBrailleSignsPanelOpen() {
  try {
    const api = typeof window !== 'undefined' ? window.__brailleSigns : null;
    const st = api && typeof api.getState === 'function' ? api.getState() : null;
    return !!(st && st.open === true);
  } catch (_) {
    return false;
  }
}

function openedBrailleSignId() {
  try {
    const api = typeof window !== 'undefined' ? window.__brailleSigns : null;
    const st = api && typeof api.getState === 'function' ? api.getState() : null;
    return st && st.open ? st.signId || null : null;
  } catch (_) {
    return null;
  }
}

/* ------------------------- 触摸行为 ------------------------- */

/**
 * 执行一次触摸：读牌 → 摸障碍 → 空手。
 * @param {number} now
 */
function performTouch(now) {
  const p = player.getState();
  const cur = scene.getCurrent();

  const target = pickTouchTarget(cur, p);

  if (target.kind === 'sign') {
    handleSign(target);
    return;
  }

  if (target.kind === 'obstacle') {
    const text = describeObstacle(target.id);
    state.lastTarget = { kind: 'obstacle', id: String(target.id), distance: roundDistance(target.distance) };
    state.lastOutcome = 'obstacle';
    state.lastDescription = text;
    deliverFeedback(text, lineIdForObstacle(target.id));
    return;
  }

  // 什么也没摸到：1.2s 内只响一次，避免连按 E 刷屏。
  if (isWithinDebounce(now, state.lastEmptyAt, EMPTY_COOLDOWN_MS)) {
    state.ignored.emptyCooldown += 1;
    return;
  }
  state.lastEmptyAt = now;
  state.lastTarget = null;
  state.lastOutcome = 'empty';
  state.lastDescription = NOTHING_TOUCH_DESCRIPTION;
  deliverFeedback(NOTHING_TOUCH_DESCRIPTION, NOTHING_TOUCH_LINE_ID);
}

/**
 * 附近有告示牌：走 tasks.js 的读牌意图。
 *
 * 为什么还要兜底 SIGN_BRAILLE：
 *   tasks.onIntent 用的是它自己的 lastPos（由 PLAYER_MOVED 更新）。正常走路时二者一致；
 *   但调试传送 / 刚载入时 lastPos 可能还停在上一处，INTENT 会读错牌或什么也读不到。
 *   本模块刚刚用 player.getState() 算出了「眼前这块牌」，所以发现面板没开在它上面时，
 *   直接按 signId 补发一次 SIGN_BRAILLE，保证打开的就是摸到的这块。
 *   （braille-signs 的 onSignBraille 对同一块已开的牌是幂等的，不会重洗选项。）
 */
function handleSign(target) {
  state.lastTarget = { kind: 'sign', id: String(target.id), distance: roundDistance(target.distance) };
  state.lastOutcome = 'sign';
  state.lastDescription = '';

  emit(EVENTS.INTENT, { name: INTENTS.READ_SIGN, confidence: 1 });

  // 非盲文牌：tasks 会念牌面并完成 read 任务；盲文牌：tasks 会发 SIGN_BRAILLE。
  // 如果它没发 / 发的是另一块牌（lastPos 过期），用已确定的目标牌兜底。
  const sign = target.sign || (target.id ? scene.signById(target.id) : null);
  if (sign && isBrailleSign(sign) && openedBrailleSignId() !== sign.id) {
    emit(EVENTS.SIGN_BRAILLE, { signId: sign.id });
  }
}

/** 一次完整反馈：toast + 屏幕阅读器 + 语音（voice 优先，speechSynthesis 兜底）。 */
function deliverFeedback(text, lineId) {
  const msg = String(text || '');
  if (!msg) return;
  state.lastSpoken = msg;

  flashToast(msg);
  try { a11y.announce(msg); } catch (_) { /* 屏幕阅读器失败不影响视觉/语音 */ }
  speakFeedback(msg, lineId || null);
}

/* ------------------------- 语音：voice 优先，speechSynthesis 兜底 ------------------------- */

/** 预渲染语音是否已就绪（AudioContext 已注入；voice.debugState().ready）。 */
function isVoiceReady() {
  try {
    if (!voice || typeof voice.speak !== 'function') return false;
    const st = typeof voice.debugState === 'function' ? voice.debugState() : null;
    return !!(st && st.ready === true);
  } catch (_) {
    return false;
  }
}

/**
 * 播报一条触摸反馈。
 *
 * 1) voice 就绪（音频已解锁、AudioContext 已注入）→ voice.speak(lineId, {priority: HINT})，
 *    和全游戏其他台词同一条 xiaoxiao 预渲染音轨、同一套队列与优先级。
 *    - 返回 true：已经起播。
 *    - 返回 false：可能是同 lineId 0.8s 去重（本模块 400ms 去抖可能撞上）、
 *      正在等 mp3 加载、或前一句 HINT 还在播而排队。按约定「静默即可」：
 *      不再叠一层浏览器 TTS（否则会双声）；voice 会在加载 / 队列轮到时自己播。
 * 2) voice 不可用 / 未就绪（还没解锁音频、没有 AudioContext，或 speak 抛错）
 *    → 浏览器 speechSynthesis 兜底念描述文本。toast / a11y 始终照常。
 */
function speakFeedback(text, lineId) {
  if (lineId && isVoiceReady()) {
    let started = false;
    let failed = false;
    try {
      started = voice.speak(lineId, { priority: voice.PRIORITY.HINT }) === true;
      state.speechError = null;
    } catch (err) {
      failed = true;
      state.speechError = String((err && err.message) || err);
    }

    state.voice.calls += 1;
    state.voice.lastLineId = lineId;
    state.voice.lastResult = started;
    state.lastLineId = lineId;

    if (failed) return fallbackSpeak(text, lineId);

    if (started) {
      state.voice.started += 1;
      state.spokenCount += 1;
      state.lastSource = 'voice';
    } else {
      state.voice.pending += 1;
      state.lastSource = 'voice-pending';
    }
    return state.lastSource;
  }

  return fallbackSpeak(text, lineId);
}

/** voice 不可用 / 未就绪时的浏览器 TTS 兜底。 */
function fallbackSpeak(text, lineId) {
  state.lastLineId = lineId || null;
  const ok = speakText(text);
  state.lastSource = ok ? 'speechSynthesis' : 'none';
  if (ok) {
    state.fallbackCount += 1;
    state.spokenCount += 1;
  }
  return state.lastSource;
}

function speakText(text) {
  if (!isSpeechSupported()) {
    state.speechError = 'unsupported';
    return false;
  }
  try {
    const synth = window.speechSynthesis;
    const utter = new window.SpeechSynthesisUtterance(text);
    utter.lang = 'zh-CN';
    utter.rate = 1;
    utter.pitch = 1;
    utter.volume = 1;

    // 新的触摸应立刻接上：先掐掉上一次还没念完的触摸描述。
    try { synth.cancel(); } catch (_) {}
    synth.speak(utter);
    state.speechError = null;
    return true;
  } catch (err) {
    state.speechError = String((err && err.message) || err);
    return false;
  }
}

/* ------------------------- toast ------------------------- */

function ensureStyle() {
  if (styleEl && styleEl.isConnected) return;
  if (typeof document === 'undefined' || !document.head) return;

  styleEl = document.createElement('style');
  styleEl.id = 't6-touch-style';
  styleEl.textContent = `
#t6-touch-toast {
  position: fixed; left: 50%; bottom: 88px;
  transform: translate(-50%, 8px);
  z-index: 70;
  box-sizing: border-box;
  max-width: min(88vw, 640px);
  padding: 9px 18px;
  border-radius: 999px;
  background: rgba(10, 11, 15, .9);
  border: 1px solid rgba(255, 209, 102, .34);
  color: #ffd166;
  font: 15px/1.55 system-ui, "Segoe UI", "Microsoft YaHei", sans-serif;
  letter-spacing: .04em;
  text-align: center;
  box-shadow: 0 6px 24px rgba(0, 0, 0, .5);
  pointer-events: none;
  opacity: 0;
  transition: opacity .26s ease, transform .26s ease;
  white-space: normal;
}
#t6-touch-toast.on {
  opacity: 1;
  transform: translate(-50%, 0);
}
@media (prefers-reduced-motion: reduce) {
  #t6-touch-toast { transition-duration: .001ms; }
}
`;
  document.head.appendChild(styleEl);
}

function ensureToast() {
  ensureStyle();
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.id = 't6-touch-toast';
    // 同一条文字已经交给 #a11y-live（a11y.announce）朗读；toast 只管视觉，避免读两遍。
    toastEl.setAttribute('aria-hidden', 'true');
  }
  const host = document.querySelector('.t6-screen[data-screen="game"]') || document.body;
  if (host && toastEl.parentNode !== host) host.appendChild(toastEl);
  return toastEl;
}

function flashToast(text) {
  if (typeof document === 'undefined') return;
  const el = ensureToast();
  if (!el) return;

  if (toastHideTimer) {
    clearTimeout(toastHideTimer);
    toastHideTimer = 0;
  }
  el.textContent = text;
  el.classList.add('on');

  // 约 2.6s 后去掉 .on，由 CSS 用 0.26s 淡出。
  toastHideTimer = setTimeout(() => {
    toastHideTimer = 0;
    if (toastEl) toastEl.classList.remove('on');
  }, TOAST_MS);
}

/* ------------------------- 调试快照 ------------------------- */

/** 供 QA / 控制台查看的当前状态（不返回 DOM 节点）。 */
export function debugState() {
  let toastVisible = false;
  let toastText = '';
  let toastExists = false;
  try {
    if (toastEl) {
      toastExists = !!toastEl.isConnected;
      toastVisible = toastEl.classList.contains('on');
      toastText = toastEl.textContent || '';
    }
  } catch (_) {}

  return {
    inited,
    screen: currentScreen(),
    accepted: state.accepted,
    lastOutcome: state.lastOutcome,
    lastTarget: state.lastTarget ? { ...state.lastTarget } : null,
    lastDescription: state.lastDescription,
    lastSpoken: state.lastSpoken,
    lastActionAt: state.lastActionAt,
    lastEmptyAt: state.lastEmptyAt,
    debounceMs: DEBOUNCE_MS,
    emptyCooldownMs: EMPTY_COOLDOWN_MS,
    toastMs: TOAST_MS,
    speech: {
      supported: isSpeechSupported(),
      spokenCount: state.spokenCount,
      lastError: state.speechError,
      lastSource: state.lastSource,
      lastLineId: state.lastLineId,
      fallbackCount: state.fallbackCount,
      voiceReady: isVoiceReady(),
      voice: { ...state.voice }
    },
    toast: {
      exists: toastExists,
      visible: toastVisible,
      text: toastText
    },
    ignored: { ...state.ignored }
  };
}

export default {
  init,
  dispose,
  debugState,
  distanceToRect,
  pickTouchTarget,
  describeObstacle,
  lineIdForObstacle,
  isWithinDebounce,
  OBSTACLE_DESCRIPTIONS,
  OBSTACLE_LINE_IDS,
  GENERIC_OBSTACLE_DESCRIPTION,
  GENERIC_TOUCH_LINE_ID,
  NOTHING_TOUCH_DESCRIPTION,
  NOTHING_TOUCH_LINE_ID,
  TOUCH_LINE_IDS
};
