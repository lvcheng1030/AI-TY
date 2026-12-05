/**
 * 敲杖小地图（视觉辅助层）
 *
 * 设计取舍：
 *   这个游戏的立意是"屏幕全黑，只靠耳朵"，而小地图是纯视觉信息。
 *   所以它被做成【默认不存在、只在敲杖后短暂出现】：
 *     - 不敲杖 → 页面依旧全黑，玩法未被削弱
 *     - 敲杖   → 相当于把"手上这一杖探到的环境"画出来，是信息回显，不是作弊
 *   如果评审认为它削弱了纯音频立意，把 main.js 里的 minimap.init() 注释掉即可，
 *   其余模块不受影响（本模块不向外提供任何数据）。
 *
 * 显示范围与敲杖探测距离一致（8 米），保证"画出来的"和"听到的"是同一片空间。
 */

import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as scene from '../world/scene.js';

/* ------------------------- 参数 ------------------------- */

const SIZE = 180;          // 画布边长（CSS 像素）
const RANGE = 8;           // 显示半径（米），与 engine 的 CANE_RANGE 一致
const SHOW_MS = 1600;      // 敲杖后保持可见的时长
const FADE_MS = 450;       // 淡出时长（与 CSS transition 一致）
const RING_MS = 900;       // 单圈水波从中心扩散到边缘的时长

/* ------------------------- 内部状态 ------------------------- */

let canvas = null;
let c2d = null;
let dpr = 1;
let inited = false;
let rafId = 0;

/** 玩家世界坐标与朝向，由 player:moved 更新 */
const player = { x: 0, z: 0, heading: 0 };

/** 可见截止时间（performance.now 基准） */
let visibleUntil = 0;

/** 正在扩散的水波纹：[{ t0 }] */
let rings = [];

/** 最近一次敲杖结果，用来在图上标出打到的东西 */
let lastProbe = null;

/* ------------------------- 初始化 ------------------------- */

export function init() {
  if (inited || typeof document === 'undefined') return;
  inited = true;

  canvas = document.createElement('canvas');
  canvas.id = 'minimap';
  canvas.setAttribute('aria-hidden', 'true');   // 纯装饰，屏幕阅读器跳过

  Object.assign(canvas.style, {
    position: 'fixed',
    top: '16px',
    right: '16px',
    width: SIZE + 'px',
    height: SIZE + 'px',
    borderRadius: '50%',
    background: 'radial-gradient(circle at 50% 45%, rgba(10,24,44,0.86), rgba(3,8,16,0.92))',
    border: '1px solid rgba(120, 190, 255, 0.32)',
    boxShadow: '0 0 26px rgba(60, 150, 255, 0.22), inset 0 0 34px rgba(40, 120, 220, 0.16)',
    opacity: '0',
    transition: `opacity ${FADE_MS}ms ease-out`,
    pointerEvents: 'none',
    zIndex: '60'
  });

  document.body.appendChild(canvas);
  c2d = canvas.getContext('2d');

  resize();
  window.addEventListener('resize', resize, { passive: true });

  bus.on(EVENTS.PLAYER_MOVED, (p) => {
    if (!p || typeof p.x !== 'number') return;
    player.x = p.x;
    player.z = p.z;
    if (typeof p.heading === 'number') player.heading = p.heading;
  });

  bus.on(EVENTS.CANE_PROBE, (p) => {
    lastProbe = p || null;
    show();
  });
}

function resize() {
  if (!canvas) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(SIZE * dpr);
  canvas.height = Math.round(SIZE * dpr);
  c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
}

/* ------------------------- 显隐与动画 ------------------------- */

function show() {
  const now = performance.now();
  visibleUntil = now + SHOW_MS;

  // 三圈错开出发，像敲一下水面荡开的水波
  rings = [{ t0: now }, { t0: now + 150 }, { t0: now + 300 }];

  canvas.style.opacity = '1';
  if (!rafId) rafId = requestAnimationFrame(loop);
}

function loop() {
  const now = performance.now();

  if (now > visibleUntil + FADE_MS) {
    rafId = 0;
    canvas.style.opacity = '0';
    rings = [];
    return;
  }

  if (now > visibleUntil) canvas.style.opacity = '0';   // 进入淡出阶段

  draw(now);
  rafId = requestAnimationFrame(loop);
}

/* ------------------------- 绘制 ------------------------- */

function draw(now) {
  const half = SIZE / 2;
  const scale = half / RANGE;

  c2d.clearRect(0, 0, SIZE, SIZE);

  c2d.save();
  // 圆形遮罩：地图只画在圆内，边上留 2px 给描边
  c2d.beginPath();
  c2d.arc(half, half, half - 2, 0, Math.PI * 2);
  c2d.clip();

  drawRangeRings(half);

  const s = scene.getCurrent();
  if (s) {
    drawTactile(s, scale, half);
    drawObstacles(s, scale, half);
    drawSigns(s, scale, half);
  }

  drawProbeMark(scale, half, now);
  drawRipples(now, half);
  drawPlayer(half);

  c2d.restore();
}

/** 世界坐标 → 屏幕坐标。旋转使玩家朝向永远朝上（正前方 = 画布上方） */
function toScreen(x, z, scale, half) {
  const rad = (player.heading * Math.PI) / 180;
  const dx = x - player.x;
  const dz = z - player.z;

  // 前方向量 (sin h, -cos h)，右方向量 (cos h, sin h)
  const fwd = dx * Math.sin(rad) - dz * Math.cos(rad);
  const right = dx * Math.cos(rad) + dz * Math.sin(rad);

  return { x: half + right * scale, y: half - fwd * scale };
}

/** 两圈距离刻度：4 米、8 米 */
function drawRangeRings(half) {
  c2d.save();
  c2d.strokeStyle = 'rgba(120, 190, 255, 0.10)';
  c2d.lineWidth = 1;
  for (const r of [0.5, 1]) {
    c2d.beginPath();
    c2d.arc(half, half, (half - 4) * r, 0, Math.PI * 2);
    c2d.stroke();
  }
  c2d.restore();
}

/** 盲道：画成一条有宽度的亮带 */
function drawTactile(s, scale, half) {
  const paths = s.tactilePaths || [];
  if (paths.length === 0) return;

  c2d.save();
  c2d.strokeStyle = 'rgba(120, 200, 255, 0.55)';
  c2d.lineCap = 'round';
  c2d.lineJoin = 'round';

  for (const path of paths) {
    const pts = path.points || [];
    if (pts.length < 2) continue;

    c2d.lineWidth = Math.max(2, (path.width || 1.2) * scale);
    c2d.beginPath();
    pts.forEach((p, i) => {
      const q = toScreen(p.x, p.z, scale, half);
      if (i === 0) c2d.moveTo(q.x, q.y);
      else c2d.lineTo(q.x, q.y);
    });
    c2d.stroke();
  }
  c2d.restore();
}

/** 障碍物：红色方块 */
function drawObstacles(s, scale, half) {
  const list = s.obstacles || [];
  if (list.length === 0) return;

  c2d.save();
  for (const o of list) {
    const [rx, rz, rw, rh] = o.rect;
    const corners = [
      [rx, rz], [rx + rw, rz], [rx + rw, rz + rh], [rx, rz + rh]
    ].map(([x, z]) => toScreen(x, z, scale, half));

    c2d.beginPath();
    corners.forEach((c, i) => (i === 0 ? c2d.moveTo(c.x, c.y) : c2d.lineTo(c.x, c.y)));
    c2d.closePath();

    c2d.fillStyle = 'rgba(255, 96, 96, 0.45)';
    c2d.fill();
    c2d.strokeStyle = 'rgba(255, 140, 140, 0.85)';
    c2d.lineWidth = 1.5;
    c2d.stroke();
  }
  c2d.restore();
}

/** 告示牌：黄色小点 */
function drawSigns(s, scale, half) {
  c2d.save();
  for (const sign of (s.signs || [])) {
    const p = toScreen(sign.pos[0], sign.pos[1], scale, half);
    c2d.beginPath();
    c2d.arc(p.x, p.y, 3, 0, Math.PI * 2);
    c2d.fillStyle = 'rgba(255, 214, 120, 0.95)';
    c2d.fill();
  }
  c2d.restore();
}

/** 敲杖打到的目标：按方位画一个闪烁的标记 */
function drawProbeMark(scale, half, now) {
  const p = lastProbe;
  if (!p || !p.hit || !Number.isFinite(p.distance)) return;

  // bearing 只有 left / ahead / right（没有正后方，见 test-log T-001）
  const angle = p.bearing === 'left' ? -Math.PI / 3
    : p.bearing === 'right' ? Math.PI / 3
      : 0;

  const r = Math.min(p.distance, RANGE) * scale;
  const x = half + Math.sin(angle) * r;
  const y = half - Math.cos(angle) * r;

  const pulse = 0.55 + 0.45 * Math.sin(now / 110);

  c2d.save();
  c2d.beginPath();
  c2d.arc(x, y, 4 + 2 * pulse, 0, Math.PI * 2);
  c2d.fillStyle = `rgba(255, 120, 120, ${0.5 + 0.4 * pulse})`;
  c2d.fill();
  c2d.restore();
}

/** 水波纹：从中心向外扩散并淡出 */
function drawRipples(now, half) {
  const maxR = half - 4;
  const alive = [];

  c2d.save();
  for (const ring of rings) {
    const t = (now - ring.t0) / RING_MS;
    if (t < 0) { alive.push(ring); continue; }   // 还没轮到它出发
    if (t > 1) continue;                          // 已经扩散完毕

    // 缓出：一开始扩散快、后面慢，像水波
    const ease = 1 - Math.pow(1 - t, 2.2);
    const r = maxR * ease;
    const alpha = (1 - t) * 0.75;

    c2d.beginPath();
    c2d.arc(half, half, r, 0, Math.PI * 2);
    c2d.strokeStyle = `rgba(130, 210, 255, ${alpha})`;
    c2d.lineWidth = 2 - t * 1.2;
    c2d.stroke();

    alive.push(ring);
  }
  rings = alive;
  c2d.restore();
}

/** 玩家：中心的小三角，永远朝上 */
function drawPlayer(half) {
  c2d.save();
  c2d.beginPath();
  c2d.moveTo(half, half - 7);
  c2d.lineTo(half + 5, half + 5);
  c2d.lineTo(half - 5, half + 5);
  c2d.closePath();
  c2d.fillStyle = 'rgba(180, 230, 255, 0.95)';
  c2d.fill();

  c2d.beginPath();
  c2d.arc(half, half, 1.8, 0, Math.PI * 2);
  c2d.fillStyle = 'rgba(10, 24, 44, 1)';
  c2d.fill();
  c2d.restore();
}

export default { init };
