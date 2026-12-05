/**
 * 敲杖声波（3D 投影的视觉回显）
 *
 * 敲一下杖，会发生三件事：
 *   1. 一个半球冲击波从脚下向外膨胀（地面一圈环 + 三条经线撑出"球壳"的厚度）
 *   2. 波扫过的地面**亮起来**：盲道是暖色带、草地是暗绿块、水泥是很淡的灰
 *   3. 打到东西时，波扩到那个距离停住，在对应方位浮出轮廓
 *      —— 障碍物贴地，告示牌浮在 0.85~1.62 米的牌面高度
 *
 * 用真实透视投影：相机在 1.6 米眼高、俯 12°、62° 视野。
 * 所有点都按 3D 坐标算屏幕位置，所以近处铺得很开、远处收拢到地平线。
 *
 * 设计原则：**克制**。透明度压得很低，敲完就消失，不留常驻元素。
 * 不想要这一层：把 main.js 里的 sonar.init() 注释掉即可。
 */

import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as scene from '../world/scene.js';

/** 版本标记：控制台会打出来，用来确认浏览器跑的是不是最新代码 */
const BUILD = 'sonar-v3 地形回显';

/* ------------------------- 参数 ------------------------- */

const CAM_HEIGHT = 1.6;       // 相机高度（米）——人的眼高
const CAM_PITCH_DEG = 12;     // 相机俯角。平视时脚边的地面永远在画面外
const FOV_DEG = 62;           // 垂直视野
const CANE_RANGE = 8;         // 敲杖探测距离（米），波的最大半径
const RING_MS = 950;          // 波从 0 扩到 8 米的时间

const WAVE_ALPHA = 0.15;      // 波纹最亮时的透明度
const OUTLINE_ALPHA = 0.40;   // 命中轮廓最亮时的透明度
const OUTLINE_LIFE = 700;     // 轮廓停留时长
const OUTLINE_SPAN = 0.42;    // 轮廓横向张角（弧度，约 ±12°）

// 竖向压扁系数：真半球在 8 米半径高达 8 米，经线会冲出屏幕。
const HEIGHT_SCALE = 0.35;
const MERIDIAN_ANGLES = [0, Math.PI / 5, -Math.PI / 5];
const MERIDIAN_STEPS = 26;
const MERIDIAN_PHI_MIN = Math.PI / 3;   // 经线只画靠近地面那一段

/** 各地面的回显颜色与强度 */
const GROUND_LOOK = {
  tactile: { rgb: '255, 214, 130', alpha: 0.26 },   // 暖黄：最该被看见的东西
  grass: { rgb: '110, 200, 140', alpha: 0.16 },     // 暗绿
  concrete: { rgb: '150, 170, 190', alpha: 0.055 }  // 很淡的灰，只勾出人行道范围
};

const GRID_CELL = 2.0;        // 矩形路面切成 2 米一格来投影
const STRIP_STEP = 0.6;       // 盲道带状区域的分段长度

/* ------------------------- 状态 ------------------------- */

let canvas = null;
let c2d = null;
let dpr = 1;
let inited = false;
let rafId = 0;

let wave = null;      // { t0 }
let probe = null;     // 最近一次探测结果
let lastAt = 0;

/** 玩家世界坐标与朝向：把场景坐标换算到相机空间时要用 */
const player = { x: 0, z: 0, heading: 0 };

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

  bus.on(EVENTS.PLAYER_MOVED, (p) => {
    if (!p || typeof p.x !== 'number') return;
    player.x = p.x;
    player.z = p.z;
    if (typeof p.heading === 'number') player.heading = p.heading;
  });

  console.info('[sonar] 已启用：' + BUILD);
}

function resize() {
  if (!canvas) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
}

/* ------------------------- 坐标变换 ------------------------- */

/**
 * 世界坐标 → 相机坐标（右为 +x，前为 +z）。
 * 与 engine 的朝向约定一致：heading 0 = 正北 = -z。
 */
function toCam(wx, wz) {
  const rad = (player.heading * Math.PI) / 180;
  const dx = wx - player.x;
  const dz = wz - player.z;
  return {
    x: dx * Math.cos(rad) + dz * Math.sin(rad),
    z: dx * Math.sin(rad) - dz * Math.cos(rad)
  };
}

/**
 * 相机坐标 → 屏幕坐标。
 *
 * @param {number} x 右为正（米）
 * @param {number} y 上为正（米，0 = 地面）
 * @param {number} z 前为正（米）
 * @returns {{x:number,y:number}|null} 在相机背后返回 null
 */
function project(x, y, z, w, h) {
  const y0 = y - CAM_HEIGHT;
  const pitch = (CAM_PITCH_DEG * Math.PI) / 180;

  const yc = y0 * Math.cos(pitch) + z * Math.sin(pitch);
  const zc = -y0 * Math.sin(pitch) + z * Math.cos(pitch);

  if (zc <= 0.12) return null;

  const f = (h / 2) / Math.tan((FOV_DEG * Math.PI) / 180 / 2);
  return { x: w / 2 + (f * x) / zc, y: h / 2 - (f * yc) / zc };
}

/** 把一串相机空间点描成线，遇到剔除点断开 */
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
  const alive = now - lastAt < RING_MS + OUTLINE_LIFE + 140;

  draw(now);

  if (alive) {
    rafId = requestAnimationFrame(loop);
  } else {
    rafId = 0;
    wave = null;
    c2d.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
}

function draw(now) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  c2d.clearRect(0, 0, w, h);

  if (wave) drawWave(now, w, h);
  drawOutline(now, w, h);
}

/* ------------------------- 波 ------------------------- */

function drawWave(now, w, h) {
  const t = (now - wave.t0) / RING_MS;
  if (t < 0 || t > 1) return;

  const ease = 1 - Math.pow(1 - t, 2.4);
  const R = CANE_RANGE * ease;
  if (R < 0.05) return;

  const alpha = WAVE_ALPHA * (1 - t);
  if (alpha <= 0.004) return;

  const rgb = '150, 210, 255';

  // ① 波扫过的地面亮起来（先画，让波压在它上面）
  drawGroundReveal(R, 1 - t, w, h);

  // ② 地面主环：带辉光
  drawGroundRing(R, alpha, w, h, 1.8, true);
  drawGroundRing(R * 0.93, alpha * 0.45, w, h, 1.1, false);

  // ③ 三条经线：给球壳一点厚度
  for (const theta of MERIDIAN_ANGLES) {
    const pts = [];
    for (let i = 0; i <= MERIDIAN_STEPS; i++) {
      const f = i / MERIDIAN_STEPS;
      const phi = Math.PI / 2 - (Math.PI / 2 - MERIDIAN_PHI_MIN) * f;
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
 * 地面环。加辉光 + 近侧提亮，避免看起来像"屏幕上画了个圆"。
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
    if (zMid > R * 0.45) continue;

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

/* ------------------------- 地形回显 ------------------------- */

/**
 * 波扫到哪，哪一块地面就亮起来。
 *
 * 亮度由"波是否已经越过这一块"决定：没到 → 全黑；刚越过 → 最亮；之后随波一起衰减。
 * 这样看起来是"照亮"而不是"整片地图同时刷出来"。
 */
function revealAlpha(dist, R, fade) {
  const lead = R - dist;
  if (lead <= 0) return 0;
  return Math.min(1, lead / 1.2) * fade;
}

function drawGroundReveal(R, fade, w, h) {
  const s = scene.getCurrent();
  if (!s) return;

  // 盲道（带状）
  for (const path of s.tactilePaths || []) {
    drawStrip(path, GROUND_LOOK.tactile, R, fade, w, h);
  }

  // 矩形路面：草地与水泥
  for (const tile of s.rects || []) {
    const look = GROUND_LOOK[tile.type];
    if (!look) continue;
    drawRectCells(tile.rect, look, R, fade, w, h);
  }
}

/** 带状区域（盲道）：分段成小四边形填色，宽度按世界单位换算 */
function drawStrip(path, look, R, fade, w, h) {
  const pts = path.points || [];
  if (pts.length < 2) return;

  const halfW = (path.width || 1.2) / 2;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1e-6) continue;

    const steps = Math.max(1, Math.round(len / STRIP_STEP));
    const nx = -(b.z - a.z) / len;
    const nz = (b.x - a.x) / len;

    for (let k = 0; k < steps; k++) {
      const t0 = k / steps;
      const t1 = (k + 1) / steps;
      const x0 = a.x + (b.x - a.x) * t0;
      const z0 = a.z + (b.z - a.z) * t0;
      const x1 = a.x + (b.x - a.x) * t1;
      const z1 = a.z + (b.z - a.z) * t1;

      const cx = (x0 + x1) / 2;
      const cz = (z0 + z1) / 2;
      const dist = Math.hypot(cx - player.x, cz - player.z);
      const alpha = revealAlpha(dist, R, fade) * look.alpha;
      if (alpha <= 0.004) continue;

      fillGroundQuad([
        [x0 + nx * halfW, z0 + nz * halfW],
        [x1 + nx * halfW, z1 + nz * halfW],
        [x1 - nx * halfW, z1 - nz * halfW],
        [x0 - nx * halfW, z0 - nz * halfW]
      ], `rgba(${look.rgb}, ${alpha})`, w, h);
    }
  }
}

/** 矩形路面：切成小格再投影填色（一整块大矩形在透视下无法直接填充） */
function drawRectCells(rect, look, R, fade, w, h) {
  const [rx, rz, rw, rh] = rect;
  const cols = Math.max(1, Math.ceil(rw / GRID_CELL));
  const rows = Math.max(1, Math.ceil(rh / GRID_CELL));
  const cw = rw / cols;
  const ch = rh / rows;

  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const x0 = rx + i * cw;
      const z0 = rz + j * ch;

      const cx = x0 + cw / 2;
      const cz = z0 + ch / 2;
      const dist = Math.hypot(cx - player.x, cz - player.z);
      if (dist > R + GRID_CELL) continue;

      const alpha = revealAlpha(dist, R, fade) * look.alpha;
      if (alpha <= 0.004) continue;

      fillGroundQuad([
        [x0, z0],
        [x0 + cw, z0],
        [x0 + cw, z0 + ch],
        [x0, z0 + ch]
      ], `rgba(${look.rgb}, ${alpha})`, w, h);
    }
  }
}

/** 把世界坐标的四边形投到地面并填充 */
function fillGroundQuad(worldCorners, style, w, h) {
  const screen = [];
  for (const [x, z] of worldCorners) {
    const c = toCam(x, z);
    const q = project(c.x, 0, c.z, w, h);
    if (!q) return;              // 有一个角在相机背后就整块跳过
    screen.push(q);
  }

  c2d.beginPath();
  c2d.moveTo(screen[0].x, screen[0].y);
  for (let i = 1; i < screen.length; i++) c2d.lineTo(screen[i].x, screen[i].y);
  c2d.closePath();
  c2d.fillStyle = style;
  c2d.fill();
}

/* ------------------------- 命中轮廓 ------------------------- */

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
  // 用 ±30° 而不是 ±60°：±60° 落在水平视野外。
  const center = p.bearing === 'left' ? -Math.PI / 6
    : p.bearing === 'right' ? Math.PI / 6
      : 0;

  // 上下沿来自探测结果：障碍物贴地（0~1m），告示牌浮在 0.85~1.62m
  const baseY = Number.isFinite(p.base) ? p.base : 0;
  const topY = Number.isFinite(p.top) ? p.top : 1.0;

  const a0 = center - OUTLINE_SPAN / 2;
  const a1 = center + OUTLINE_SPAN / 2;
  const strong = `rgba(175, 225, 255, ${alpha})`;
  const faint = `rgba(175, 225, 255, ${alpha * 0.4})`;

  const bottom = [];
  for (let i = 0; i <= 12; i++) {
    const a = a0 + (a1 - a0) * (i / 12);
    bottom.push([dist * Math.sin(a), baseY, dist * Math.cos(a)]);
  }
  stroke3D(bottom, w, h, strong, 1.8);

  const top = bottom.map(([x, , z]) => [x, topY, z]);
  stroke3D(top, w, h, faint, 1.2);

  for (const a of [a0, a1]) {
    const x = dist * Math.sin(a);
    const z = dist * Math.cos(a);
    stroke3D([[x, baseY, z], [x, topY, z]], w, h, strong, 1.2);
  }

  // 告示牌是立杆撑起来的：补一根淡杆，解释它为什么浮在半空
  if (p.kind === 'sign' && baseY > 0.1) {
    const cx = dist * Math.sin(center);
    const cz = dist * Math.cos(center);
    stroke3D([[cx, 0, cz], [cx, baseY, cz]], w, h, `rgba(175, 225, 255, ${alpha * 0.28})`, 1);
  }
}

export default { init };
