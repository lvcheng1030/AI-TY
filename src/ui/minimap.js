/**
 * 左上角小地图（视觉辅助层）
 *
 * 需求（12-13 定）：
 *   · 地图固定朝北，不随玩家旋转 —— 转身时地图不动，只有箭头转
 *   · 轨迹按【距离】保留，只留最近约 5 米
 *   · 免费常驻：不消耗「注意力」，与 F 键的显像是两套东西
 *   · 停下 2 秒后淡出
 *
 * 为什么只画「朝向 + 走过的轨迹」，不画障碍和告示牌：
 *   这个作品的立意是「屏幕全黑，只能靠听」。旧版小地图（d82a800 已删除）
 *   会把 8 米内的盲道、障碍、牌子全画出来，等于把答案摊开。
 *   这里只画"我刚从哪儿走来、现在朝哪"——是记忆辅助，不是空间透视。
 *   障碍与牌子的信息仍然只能靠敲杖听到。
 *
 * 图层：声波画布 z-index 50，本层 60，作弊热区 9999。
 */

import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as player from '../world/player.js';

/* ------------------------- 参数 ------------------------- */

const SIZE = 124;            // 画布边长（CSS 像素）
const TRAIL_METERS = 5;      // 轨迹保留的总路程（米）
const PPM = 9;               // 每米多少像素（5 米 → 45px，圆半径 61px，放得下）
const MIN_STEP = 0.12;       // 采样阈值：走过这么多米才记一个点
const FADE_AFTER_MS = 2000;  // 停下多久后开始淡出
const FADE_MS = 450;         // 淡出时长（与 CSS transition 一致）
const OFF_LEFT = 14;         // 距左
const OFF_TOP = 36;          // 距顶（让开已有的「场景 · 已用时」状态行）

/* ------------------------- 状态 ------------------------- */

let canvas = null;
let c2d = null;
let dpr = 1;
let inited = false;
let active = false;          // 只在单局进行中工作
let trail = [];              // [{x, z}]，从旧到新
let last = null;             // {x, z, heading} 最新一帧
let fadeTimer = 0;
let lastDrawAt = 0;

/* ------------------------- 初始化 ------------------------- */

export function init() {
  if (inited || typeof document === 'undefined') return;
  inited = true;

  canvas = document.createElement('canvas');
  canvas.id = 'cane-minimap';
  canvas.setAttribute('aria-hidden', 'true');

  Object.assign(canvas.style, {
    position: 'fixed',
    left: `${OFF_LEFT}px`,
    top: `${OFF_TOP}px`,
    width: `${SIZE}px`,
    height: `${SIZE}px`,
    pointerEvents: 'none',
    zIndex: '60',
    opacity: '0',
    transition: `opacity ${FADE_MS}ms ease`
  });

  document.body.appendChild(canvas);
  c2d = canvas.getContext('2d');
  resize();
  window.addEventListener('resize', resize, { passive: true });

  bus.on(EVENTS.PLAYER_MOVED, onMove);
  bus.on(EVENTS.SESSION_START, onStart);
  bus.on(EVENTS.SESSION_END, onEnd);
  bus.on(EVENTS.SCENE_LOADED, () => { trail = []; });
}

function resize() {
  if (!canvas || !c2d) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(SIZE * dpr);
  canvas.height = Math.round(SIZE * dpr);
  c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (last) draw();
}

/* ------------------------- 事件 ------------------------- */

function onStart() {
  active = true;
  trail = [];
  last = null;
  if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = 0; }

  // 开局先把小地图亮出来（带当前朝向箭头），2 秒后再让位给黑屏；
  // 之前只有「动一下」才会出现，很多玩家根本没发现左上角有这个东西。
  try {
    const p = player.getState();
    last = { x: p.x, z: p.z, heading: typeof p.heading === 'number' ? p.heading : 0 };
    pushPoint(p.x, p.z);
    draw();
  } catch (_) {}

  if (canvas) canvas.style.opacity = '1';
  fadeTimer = setTimeout(() => {
    fadeTimer = 0;
    if (canvas) canvas.style.opacity = '0';
  }, FADE_AFTER_MS + 400);
}

function onEnd() {
  active = false;
  if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = 0; }
  if (canvas) canvas.style.opacity = '0';
}

function onMove(p) {
  if (!active || !canvas || !c2d) return;
  if (!p || typeof p.x !== 'number' || typeof p.z !== 'number') return;

  const prevHeading = last ? last.heading : null;
  last = {
    x: p.x,
    z: p.z,
    heading: typeof p.heading === 'number' ? p.heading : 0
  };

  pushPoint(p.x, p.z);

  // 注意：PLAYER_MOVED 是每帧都发的，站着不动也在发。
  // 所以不能一收到事件就重置淡出计时器，否则计时器永远被重置、永不淡出。
  // 必须判断"真的在动"或"真的在转身"。
  const speed = typeof p.speed === 'number' ? p.speed : 0;
  const moving = speed > 0.05;

  let turned = false;
  if (prevHeading !== null) {
    let dh = Math.abs(last.heading - prevHeading) % 360;
    if (dh > 180) dh = 360 - dh;
    turned = dh > 0.5;
  }

  if (moving || turned) {
    canvas.style.opacity = '1';
    if (fadeTimer) clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => {
      fadeTimer = 0;
      if (canvas) canvas.style.opacity = '0';
    }, FADE_AFTER_MS);
    // 节流：这块 124px 的小画布 20fps 就够顺了 —— 没必要每帧重画几十段轨迹
    const tNow = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (tNow - lastDrawAt >= 45) {
      lastDrawAt = tNow;
      draw();
    }
  }
}

/**
 * 记一个轨迹点，并按【总路程】裁剪。
 *
 * 为什么按距离而不是按时间或点数：
 *   走快了不该拖出一条长线，走慢了也不该只剩两个点。
 *   按路程留 5 米，屏幕上永远是「最近这几步」，跟你的说法一致。
 */
function pushPoint(x, z) {
  const n = trail.length;
  if (n > 0) {
    const q = trail[n - 1];
    if (Math.hypot(x - q.x, z - q.z) < MIN_STEP) return;
  }
  trail.push({ x, z });

  // 从最新往回累加，超过上限就把更旧的丢掉
  let total = 0;
  for (let i = trail.length - 1; i > 0; i--) {
    total += Math.hypot(trail[i].x - trail[i - 1].x, trail[i].z - trail[i - 1].z);
    if (total > TRAIL_METERS) {
      trail = trail.slice(i);
      break;
    }
  }
}

/* ------------------------- 绘制 ------------------------- */

function draw() {
  if (!c2d || !last) return;

  const s = SIZE;
  const cx = s / 2;
  const cy = s / 2;

  c2d.clearRect(0, 0, s, s);

  // 底：压暗一层，免得轨迹和后面荡开的声波糊在一起
  c2d.beginPath();
  c2d.arc(cx, cy, s / 2 - 1, 0, Math.PI * 2);
  c2d.fillStyle = 'rgba(0, 0, 0, 0.42)';
  c2d.fill();
  c2d.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  c2d.lineWidth = 1;
  c2d.stroke();

  // 正北刻度：地图是固定朝北的，得有个不变的参照
  c2d.beginPath();
  c2d.moveTo(cx, 4);
  c2d.lineTo(cx, 10);
  c2d.strokeStyle = 'rgba(255, 255, 255, 0.30)';
  c2d.lineWidth = 1.5;
  c2d.stroke();

  // 轨迹：越旧越淡、越细
  if (trail.length >= 2) {
    c2d.lineCap = 'round';
    for (let i = 1; i < trail.length; i++) {
      const a = i / trail.length;                 // 0 = 最旧, 1 = 最新
      const p = trail[i - 1];
      const q = trail[i];
      c2d.beginPath();
      c2d.moveTo(cx + (p.x - last.x) * PPM, cy + (p.z - last.z) * PPM);
      c2d.lineTo(cx + (q.x - last.x) * PPM, cy + (q.z - last.z) * PPM);
      c2d.strokeStyle = `rgba(122, 200, 255, ${(0.10 + a * 0.55).toFixed(3)})`;
      c2d.lineWidth = 1 + a * 1.6;
      c2d.stroke();
    }
  }

  // 朝向箭头：heading 0 = 正北 = 屏幕向上，角度顺时针
  const rad = (last.heading * Math.PI) / 180;
  const dx = Math.sin(rad);      // 屏幕 x 分量
  const dy = -Math.cos(rad);     // 屏幕 y 分量（世界 -z 是北，屏幕向上是负 y）

  const TIP = 10;   // 箭头尖端长度
  const BACK = 3.2; // 底边后撤
  const HALF = 4.8; // 底边半宽

  c2d.beginPath();
  c2d.moveTo(cx + dx * TIP, cy + dy * TIP);
  c2d.lineTo(cx - dx * BACK - dy * HALF, cy - dy * BACK + dx * HALF);
  c2d.lineTo(cx - dx * BACK + dy * HALF, cy - dy * BACK - dx * HALF);
  c2d.closePath();
  c2d.fillStyle = 'rgba(255, 255, 255, 0.92)';
  c2d.fill();
}

/** 调试用：当前内部状态（不参与渲染） */
export function debugState() {
  let meters = 0;
  for (let i = 1; i < trail.length; i++) {
    meters += Math.hypot(trail[i].x - trail[i - 1].x, trail[i].z - trail[i - 1].z);
  }
  return {
    active,
    points: trail.length,
    meters: +meters.toFixed(2),
    last: last ? { x: +last.x.toFixed(2), z: +last.z.toFixed(2), heading: Math.round(last.heading) } : null,
    opacity: canvas ? canvas.style.opacity : null
  };
}

export default { init, debugState };
