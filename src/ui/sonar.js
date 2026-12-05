/**
 * 敲杖声波（3D 投影的视觉回显）
 *
 * 效果：以玩家为球心，一个半球的冲击波向外膨胀。
 *   - 地面上是一圈扩散的环（近大远小，自然形成椭圆）
 *   - 另外三条经线从地面升到球顶，让轮廓看得出"厚度"
 *   - 打到东西：波扩到那个距离时，在对应方位立起一小块弧形"墙"作轮廓
 *
 * 用真实的透视投影而不是画一个圆：
 *   相机在玩家眼睛高度（1.6 米）朝前看，视野 62°。
 *   所有点都按 3D 坐标 → 透视投影算屏幕位置，
 *   所以近处的波在屏幕下方铺得很大、远处收拢到地平线附近 —— 这是"立体"的来源。
 *
 * 设计原则没变：**克制**。透明度压得很低，只画必要的几条线，
 * 敲完就消失，不留任何常驻元素。
 *
 * 不想要这一层：把 main.js 里的 sonar.init() 注释掉即可。
 */

import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';

/* ------------------------- 参数 ------------------------- */

const CAM_HEIGHT = 1.6;       // 相机高度（米）——人的眼高
const CAM_PITCH_DEG = 12;     // 相机俯角。平视时脚边的地面永远在画面外，
                              // 俯 12° 才能让波从脚前展开
const FOV_DEG = 62;           // 垂直视野
const CANE_RANGE = 8;         // 敲杖探测距离（米），波的最大半径
const RING_MS = 950;          // 波从 0 扩到 8 米的时间

const WAVE_ALPHA = 0.15;      // 波纹最亮时的透明度
const OUTLINE_ALPHA = 0.40;   // 命中轮廓最亮时的透明度
const OUTLINE_LIFE = 700;     // 轮廓停留时长
const OUTLINE_SPAN = 0.42;    // 轮廓横向张角（弧度，约 ±12°）
const OUTLINE_HEIGHT = 1.0;   // 轮廓高度（米），大致是自行车的高度

const MERIDIAN_ANGLES = [0, Math.PI / 5, -Math.PI / 5];   // 三条经线：正前、左右各 36°
const MERIDIAN_STEPS = 26;

// 竖向压扁系数。
// 真正的半球在 8 米半径时高达 8 米，经线会直接冲出屏幕，
// 屏幕上只剩几根乱七八糟的斜线。压到 0.35（最高约 2.8 米），
// 既看得出"这是个球壳"，又落在视野里。
const HEIGHT_SCALE = 0.35;

// 经线只画靠近地面的那一段（φ 从 90° 到 60°）。
const MERIDIAN_PHI_MIN = Math.PI / 3;

/* ------------------------- 状态 ------------------------- */

let canvas = null;
let c2d = null;
let dpr = 1;
let inited = false;
let rafId = 0;

let wave = null;      // { t0 }
let probe = null;     // 最近一次探测结果
let lastAt = 0;

/* ------------------------- 初始化 ------------------------- */

export function init() {
  if (inited || typeof document === 'undefined') return;
  inited = true;

  canvas = document.createElement('canvas');
  canvas.id = 'cane-sonar';
  canvas.setAttribute('aria-hidden', 'true');

  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: '50'
  });

  document.body.appendChild(canvas);
  c2d = canvas.getContext('2d');

  resize();
  window.addEventListener('resize', resize, { passive: true });

  bus.on(EVENTS.CANE_PROBE, (p) => {
    probe = p || null;
    lastAt = performance.now();
    wave = { t0: lastAt };
    requestDraw();
  });
}

function resize() {
  if (!canvas) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
}

/* ------------------------- 3D → 屏幕 ------------------------- */

/**
 * 世界坐标（相对玩家）→ 屏幕坐标。
 *
 * @param {number} x 右为正（米）
 * @param {number} y 上为正（米，0 = 地面）
 * @param {number} z 前为正（米）
 * @returns {{x:number,y:number}|null} 在相机背后返回 null
 */
function project(x, y, z, w, h) {
  const y0 = y - CAM_HEIGHT;
  const pitch = (CAM_PITCH_DEG * Math.PI) / 180;

  // 相机俯视：把世界绕 x 轴转一下再投影
  const yc = y0 * Math.cos(pitch) + z * Math.sin(pitch);
  const zc = -y0 * Math.sin(pitch) + z * Math.cos(pitch);

  if (zc <= 0.12) return null;                   // 太近或背后，直接剔除

  const f = (h / 2) / Math.tan((FOV_DEG * Math.PI / 180) / 2);
  return {
    x: w / 2 + (f * x) / zc,
    y: h / 2 - (f * yc) / zc
  };
}

/** 把一串 3D 点投影后描出来，遇到剔除点就断开 */
function stroke3D(points, w, h, style, width) {
  c2d.beginPath();
  c2d.strokeStyle = style;
  c2d.lineWidth = width;
  c2d.lineCap = 'round';
  c2d.lineJoin = 'round';

  let drawing = false;
  for (const p of points) {
    const q = project(p[0], p[1], p[2], w, h);
    if (!q) { drawing = false; continue; }
    if (!drawing) { c2d.moveTo(q.x, q.y); drawing = true; }
    else c2d.lineTo(q.x, q.y);
  }
  c2d.stroke();
}

/* ------------------------- 动画 ------------------------- */

function requestDraw() {
  if (!rafId) rafId = requestAnimationFrame(loop);
}

function loop() {
  const now = performance.now();
  const alive = now - lastAt < RING_MS + OUTLINE_LIFE + 120;

  draw(now);

  if (alive) {
    rafId = requestAnimationFrame(loop);
  } else {
    rafId = 0;
    wave = null;
    c2d.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
}

/* ------------------------- 绘制 ------------------------- */

function draw(now) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  c2d.clearRect(0, 0, w, h);

  if (wave) drawWave(now, w, h);
  drawOutline(now, w, h);
}

/** 半球冲击波 */
function drawWave(now, w, h) {
  const t = (now - wave.t0) / RING_MS;
  if (t < 0 || t > 1) return;

  const ease = 1 - Math.pow(1 - t, 2.4);
  const R = CANE_RANGE * ease;
  if (R < 0.05) return;

  const alpha = WAVE_ALPHA * (1 - t);
  if (alpha <= 0.004) return;

  const rgb = '150, 210, 255';

  // ① 地面主环：带辉光，整圈一次描完
  drawGroundRing(R, alpha, w, h, 1.8, true);
  // 尾环：略小一圈，让这层波有厚度，而不是一条线
  drawGroundRing(R * 0.93, alpha * 0.45, w, h, 1.1, false);

  // ② 三条经线：从地面升起来一小段，给轮廓一个"厚度"
  for (const theta of MERIDIAN_ANGLES) {
    const pts = [];
    for (let i = 0; i <= MERIDIAN_STEPS; i++) {
      const f = i / MERIDIAN_STEPS;
      const phi = Math.PI / 2 - (Math.PI / 2 - MERIDIAN_PHI_MIN) * f;  // π/2 → π/3
      const rho = R * Math.sin(phi);
      pts.push([
        rho * Math.sin(theta),
        R * Math.cos(phi) * HEIGHT_SCALE,
        rho * Math.cos(theta)
      ]);
    }
    stroke3D(pts, w, h, `rgba(${rgb}, ${alpha * 0.55})`, 1.2);
  }
}

/**
 * 地面环。
 *
 * 两个细节让它不像"屏幕上画了个圆"：
 *   1. 整圈加一层辉光（shadowBlur）—— 一根 1px 的线看起来像制图
 *   2. 近侧那半圈单独提亮 —— 波是从脚边推出去的，越远越融进黑暗
 */
function drawGroundRing(R, alpha, w, h, width, glow) {
  const N = 120;

  c2d.save();
  c2d.lineCap = 'round';

  c2d.beginPath();
  let started = false;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    const q = project(R * Math.sin(a), 0, R * Math.cos(a), w, h);
    if (!q) { started = false; continue; }
    if (!started) { c2d.moveTo(q.x, q.y); started = true; }
    else c2d.lineTo(q.x, q.y);
  }

  if (glow) {
    c2d.shadowColor = 'rgba(120, 200, 255, 0.55)';
    c2d.shadowBlur = 8;
  }
  c2d.strokeStyle = `rgba(150, 210, 255, ${alpha})`;
  c2d.lineWidth = width;
  c2d.stroke();
  c2d.restore();

  // 近侧提亮
  c2d.save();
  c2d.lineCap = 'round';
  c2d.lineWidth = width;
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2;
    const a1 = ((i + 1) / N) * Math.PI * 2;
    const zMid = (R * Math.cos(a0) + R * Math.cos(a1)) / 2;
    if (zMid > R * 0.45) continue;                 // 只看近侧

    const p0 = project(R * Math.sin(a0), 0, R * Math.cos(a0), w, h);
    const p1 = project(R * Math.sin(a1), 0, R * Math.cos(a1), w, h);
    if (!p0 || !p1) continue;

    c2d.beginPath();
    c2d.moveTo(p0.x, p0.y);
    c2d.lineTo(p1.x, p1.y);
    c2d.strokeStyle = `rgba(185, 228, 255, ${Math.min(0.85, alpha * 2.4)})`;
    c2d.stroke();
  }
  c2d.restore();
}

/**
 * 命中轮廓：一小块立在那个方位的弧形"墙"。
 *
 * 出现的时机跟着波走 —— 波先到近处的东西，后到远处的。
 * 这样它像"听见之后浮现"，而不是一敲就把答案亮出来。
 */
function drawOutline(now, w, h) {
  const p = probe;
  if (!p || !p.hit || !Number.isFinite(p.distance)) return;

  const dist = Math.max(0.3, Math.min(p.distance, CANE_RANGE));

  // 波扩到 dist 的时刻
  const ease = dist / CANE_RANGE;
  const tArrive = (1 - Math.pow(1 - ease, 1 / 2.4)) * RING_MS;
  const since = now - lastAt - tArrive;

  if (since < 0 || since > OUTLINE_LIFE) return;

  const fadeIn = Math.min(1, since / 130);
  const fadeOut = 1 - Math.max(0, (since - 130) / (OUTLINE_LIFE - 130));
  const alpha = OUTLINE_ALPHA * fadeIn * fadeOut;
  if (alpha <= 0.01) return;

  // bearing 只有 left / ahead / right（不含正后方，见 docs/test-log.md T-001）。
  // 用 ±30° 而不是 ±60°：±60° 落在水平视野外，画出来会跑到屏幕边缘之外。
  const center = p.bearing === 'left' ? -Math.PI / 6
    : p.bearing === 'right' ? Math.PI / 6
      : 0;

  // 轮廓的上下沿来自探测结果：障碍物贴地（0~1m），
  // 告示牌是浮在 0.85~1.62m 的牌面 —— 所以敲到牌子时轮廓在胸口高度
  const baseY = Number.isFinite(p.base) ? p.base : 0;
  const topY = Number.isFinite(p.top) ? p.top : OUTLINE_HEIGHT;

  const a0 = center - OUTLINE_SPAN / 2;
  const a1 = center + OUTLINE_SPAN / 2;
  const base = `rgba(175, 225, 255, ${alpha})`;
  const faint = `rgba(175, 225, 255, ${alpha * 0.4})`;

  // 下沿
  const bottom = [];
  for (let i = 0; i <= 12; i++) {
    const a = a0 + (a1 - a0) * (i / 12);
    bottom.push([dist * Math.sin(a), baseY, dist * Math.cos(a)]);
  }
  stroke3D(bottom, w, h, base, 1.8);

  // 上沿
  const top = bottom.map(([x, , z]) => [x, topY, z]);
  stroke3D(top, w, h, faint, 1.2);

  // 两条竖边，把轮廓闭合起来
  for (const a of [a0, a1]) {
    const x = dist * Math.sin(a);
    const z = dist * Math.cos(a);
    stroke3D([[x, baseY, z], [x, topY, z]], w, h, base, 1.2);
  }

  // 告示牌是立杆撑起来的：补一根很淡的杆，解释它为什么浮在半空
  if (p.kind === 'sign' && baseY > 0.1) {
    const cx = dist * Math.sin(center);
    const cz = dist * Math.cos(center);
    stroke3D([[cx, 0, cz], [cx, baseY, cz]], w, h, `rgba(175, 225, 255, ${alpha * 0.28})`, 1);
  }
}

export default { init };
