/**
 * 敲杖声波（3D 投影的视觉回显）
 *
 * 敲一下杖，会发生三件事：
 *   1. 一个半球冲击波从脚下向外膨胀（地面一圈环 + 三条经线撑出"球壳"的厚度）
 *   2. 波扫过的地面**亮起来**：盲道是暖色带、草地是暗绿块、水泥是很淡的灰
 *      —— 盲道只亮脚边一小片（GROUND_TACTILE_R），不让它变成一张地图
 *   3. 打到东西时，在那个物体的**世界坐标**上浮出轮廓：
 *      障碍物是一个线框盒子，告示牌是浮在 0.85~1.62 米的牌面
 *
 * 所有轮廓都锚在世界坐标上，每帧按当前朝向重新投影。
 * 这一点必须说清楚：早期版本把轮廓画在相机空间里，
 * 结果玩家一边敲一边转身时，轮廓会跟着屏幕走 —— 那不是场景里的东西在动，
 * 是渲染时根本没考虑朝向。现在改成世界锚定，转身时它会正确地移出视野。
 *
 * 不想要这一层：把 main.js 里的 sonar.init() 注释掉即可。
 */

import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as scene from '../world/scene.js';

/** 版本标记：控制台会打出来，用来确认浏览器跑的是不是最新代码 */
const BUILD = 'sonar-v4 世界锚定';

/* ------------------------- 参数 ------------------------- */

const CAM_HEIGHT = 1.6;       // 相机高度（米）——人的眼高
const CAM_PITCH_DEG = 12;     // 相机俯角。平视时脚边的地面永远在画面外
const FOV_DEG = 62;           // 垂直视野
const CANE_RANGE = 8;         // 敲杖探测距离（米），波的最大半径
const RING_MS = 950;          // 波从 0 扩到 8 米的时间

const WAVE_ALPHA = 0.13;      // 波纹最亮时的透明度
const OUTLINE_ALPHA = 0.45;   // 命中轮廓最亮时的透明度
const OUTLINE_LIFE = 850;     // 轮廓停留时长

// 盲道回显只在脚边一小片，不做成地图。
const GROUND_TACTILE_R = 3.2; // 米
const GROUND_TACTILE_ALPHA = 0.20;

const GRID_CELL = 2.0;        // 矩形路面切成 2 米一格来投影
const STRIP_STEP = 0.5;       // 盲道带状区域的分段长度

// 竖向压扁系数：真半球在 8 米半径高达 8 米，经线会冲出屏幕。
const HEIGHT_SCALE = 0.35;
const MERIDIAN_ANGLES = [0, Math.PI / 5, -Math.PI / 5];
const MERIDIAN_STEPS = 26;
const MERIDIAN_PHI_MIN = Math.PI / 3;   // 经线只画靠近地面那一段

/** 各地面的回显颜色与强度 */
const GROUND_LOOK = {
  tactile: { rgb: '255, 214, 130', alpha: GROUND_TACTILE_ALPHA },
  grass: { rgb: '110, 200, 140', alpha: 0.15 },
  concrete: { rgb: '150, 170, 190', alpha: 0.05 }
};

/** 线框颜色（蓝白，略带层次） */
const C_STRONG = (a) => `rgba(180, 228, 255, ${a})`;
const C_MID = (a) => `rgba(180, 228, 255, ${a * 0.6})`;
const C_SOFT = (a) => `rgba(180, 228, 255, ${a * 0.3})`;

/* ------------------------- 状态 ------------------------- */

let canvas = null;
let c2d = null;
let dpr = 1;
let inited = false;
let rafId = 0;

let wave = null;      // { t0 }
let probe = null;     // 最近一次探测结果
let target = null;    // 命中物体的世界几何 { kind, base, top, geo, dist, t0 }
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
    target = resolveTarget(probe, lastAt);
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

/* ------------------------- 命中目标解析 ------------------------- */

/**
 * 把探测结果翻译成"世界坐标里的几何"。
 *
 * 敲杖结果是相对当时的朝向算的（左/前/右 + 距离），
 * 直接拿去画就会跟着屏幕转；所以这里回到场景数据里把物体本身找出来，
 * 之后每一帧都用物体自己的坐标重新投影。
 */
function resolveTarget(p, t0) {
  if (!p || !p.hit || !Number.isFinite(p.distance) || !p.obstacleId) return null;

  const s = scene.getCurrent();
  if (!s) return null;

  const baseY = Number.isFinite(p.base) ? p.base : 0;
  const topY = Number.isFinite(p.top) ? p.top : 1.0;

  if (p.kind === 'sign') {
    const sign = (s.signs || []).find((x) => x.id === p.obstacleId);
    if (!sign) return null;
    return { kind: 'sign', sign, baseY, topY, dist: p.distance, t0 };
  }

  const obstacle = (s.obstacles || []).find((o) => o.id === p.obstacleId);
  if (!obstacle) return null;
  return { kind: 'obstacle', rect: obstacle.rect, baseY, topY, dist: p.distance, t0 };
}

/* ------------------------- 坐标变换 ------------------------- */

/** 世界坐标 → 相机坐标（右为 +x，前为 +z）。heading 0 = 正北 = -z */
function toCam(wx, wz) {
  const rad = (player.heading * Math.PI) / 180;
  const dx = wx - player.x;
  const dz = wz - player.z;
  return {
    x: dx * Math.cos(rad) + dz * Math.sin(rad),
    z: dx * Math.sin(rad) - dz * Math.cos(rad)
  };
}

/** 相机坐标 → 屏幕坐标 */
function project(x, y, z, w, h) {
  const y0 = y - CAM_HEIGHT;
  const pitch = (CAM_PITCH_DEG * Math.PI) / 180;

  const yc = y0 * Math.cos(pitch) + z * Math.sin(pitch);
  const zc = -y0 * Math.sin(pitch) + z * Math.cos(pitch);

  if (zc <= 0.12) return null;

  const f = (h / 2) / Math.tan((FOV_DEG * Math.PI) / 180 / 2);
  return { x: w / 2 + (f * x) / zc, y: h / 2 - (f * yc) / zc };
}

/** 相机空间的点序列 → 描线，遇剔除点断开 */
function strokeCam(points, style, width) {
  c2d.beginPath();
  c2d.strokeStyle = style;
  c2d.lineWidth = width;
  c2d.lineCap = 'round';
  c2d.lineJoin = 'round';

  let drawing = false;
  for (const p of points) {
    const q = project(p[0], p[1], p[2], window.innerWidth, window.innerHeight);
    if (!q) { drawing = false; continue; }
    if (!drawing) { c2d.moveTo(q.x, q.y); drawing = true; }
    else c2d.lineTo(q.x, q.y);
  }
  c2d.stroke();
}

/** 世界坐标点序列（[wx, y, wz]）→ 描线 */
function strokeWorld(points, style, width) {
  const cam = points.map(([wx, y, wz]) => {
    const c = toCam(wx, wz);
    return [c.x, y, c.z];
  });
  strokeCam(cam, style, width);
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
    target = null;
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

  // ① 波扫过的地面亮起来（普通混合，别把地面叠成发光板）
  drawGroundReveal(R, 1 - t, w, h);

  // ② 波本身用叠加混合 —— 在纯黑底上，这才是"光"而不是"颜料"
  c2d.save();
  c2d.globalCompositeOperation = 'lighter';

  drawGroundRing(R, alpha, w, h, 2.0, true);
  drawGroundRing(R * 0.94, alpha * 0.5, w, h, 1.1, false);
  drawGroundRing(R * 1.02, alpha * 0.28, w, h, 1.0, false);   // 最外一道很淡的冲击边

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
    strokeCam(pts, `rgba(150, 210, 255, ${alpha * 0.5})`, 1.1);
  }

  c2d.restore();
}

/** 地面环：辉光 + 近侧提亮 */
function drawGroundRing(R, alpha, w, h, width, glow) {
  const N = 140;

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
    c2d.shadowColor = 'rgba(110, 195, 255, 0.7)';
    c2d.shadowBlur = 10;
  }
  c2d.strokeStyle = `rgba(160, 215, 255, ${alpha})`;
  c2d.lineWidth = width;
  c2d.stroke();
  c2d.restore();

  // 近侧那半圈再提亮一点：波是从脚边推出去的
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
    c2d.strokeStyle = `rgba(195, 232, 255, ${Math.min(0.8, alpha * 2.2)})`;
    c2d.stroke();
  }
  c2d.restore();
}

/* ------------------------- 地形回显 ------------------------- */

/**
 * 波扫到哪，哪一块地面亮起来。
 * 亮度由"波是否已经越过这一块"决定：没到 → 全黑；刚越过 → 最亮；之后随波衰减。
 */
function revealAlpha(dist, R, fade) {
  const lead = R - dist;
  if (lead <= 0) return 0;
  return Math.min(1, lead / 1.2) * fade;
}

function drawGroundReveal(R, fade, w, h) {
  const s = scene.getCurrent();
  if (!s) return;

  // 盲道：只亮脚边一小片，不做成地图
  for (const path of s.tactilePaths || []) {
    drawStrip(path, GROUND_LOOK.tactile, Math.min(R, GROUND_TACTILE_R), fade, w, h);
  }

  // 草地与水泥：跟着波走
  for (const tile of s.rects || []) {
    const look = GROUND_LOOK[tile.type];
    if (!look) continue;
    drawRectCells(tile.rect, look, R, fade, w, h);
  }
}

/** 带状区域（盲道）：分段填色，边缘用内外两层做柔化 */
function drawStrip(path, look, limitR, fade, w, h) {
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
      if (dist > limitR) continue;

      const near = 1 - dist / Math.max(limitR, 0.001);   // 近处更亮，向外淡掉
      const alpha = revealAlpha(dist, limitR, fade) * look.alpha * (0.45 + 0.55 * near);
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

/** 矩形路面：切成小格再投影填色 */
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

/** 世界坐标四边形 → 投到地面并填充 */
function fillGroundQuad(worldCorners, style, w, h) {
  const screen = [];
  for (const [x, z] of worldCorners) {
    const c = toCam(x, z);
    const q = project(c.x, 0, c.z, w, h);
    if (!q) return;
    screen.push(q);
  }

  c2d.beginPath();
  c2d.moveTo(screen[0].x, screen[0].y);
  for (let i = 1; i < screen.length; i++) c2d.lineTo(screen[i].x, screen[i].y);
  c2d.closePath();
  c2d.fillStyle = style;
  c2d.fill();
}

/* ------------------------- 命中轮廓（世界锚定） ------------------------- */

/**
 * 轮廓画在物体的世界坐标上，每帧按当前朝向重新投影。
 *
 * 所以：转身时它会跟着世界移动（该出画就出画），而不是钉在屏幕上。
 * 出现时机也跟着波走 —— 波先到近处的东西，后到远处的。
 */
function drawOutline(now, w, h) {
  if (!target) return;

  const dist = Math.max(0.3, Math.min(target.dist, CANE_RANGE));

  // 波扩到 dist 的时刻
  const ease = dist / CANE_RANGE;
  const tArrive = (1 - Math.pow(1 - ease, 1 / 2.4)) * RING_MS;
  const since = now - target.t0 - tArrive;

  if (since < 0 || since > OUTLINE_LIFE) return;

  const fadeIn = Math.min(1, since / 120);
  const fadeOut = 1 - Math.max(0, (since - 120) / (OUTLINE_LIFE - 120));
  const alpha = OUTLINE_ALPHA * fadeIn * fadeOut;
  if (alpha <= 0.01) return;

  c2d.save();
  c2d.globalCompositeOperation = 'lighter';

  if (target.kind === 'sign') {
    drawSignPanel(target, alpha);
  } else {
    drawBox(target.rect, target.baseY, target.topY, alpha);
  }

  c2d.restore();
}

/** 障碍物：地面一圈 + 顶部一圈 + 四条竖棱，画成一个轻线框盒子 */
function drawBox(rect, baseY, topY, alpha) {
  const [x, z, rw, rh] = rect;
  const corners = [
    [x, z], [x + rw, z], [x + rw, z + rh], [x, z + rh]
  ];

  const ground = corners.map(([cx, cz]) => [cx, baseY, cz]);
  const top = corners.map(([cx, cz]) => [cx, topY, cz]);

  strokeWorld([...ground, ground[0]], C_STRONG(alpha), 1.7);
  strokeWorld([...top, top[0]], C_MID(alpha), 1.2);

  for (let i = 0; i < 4; i++) {
    strokeWorld([ground[i], top[i]], C_SOFT(alpha), 1);
  }
}

/** 告示牌：一块立在牌面上的薄板 + 一根立杆 */
function drawSignPanel(target, alpha) {
  const sign = target.sign;
  const [sx, sz] = sign.pos;
  const baseY = target.baseY;
  const topY = target.topY;

  // 牌面沿 sign.facing 的垂直方向展开
  const dir = ((typeof sign.facing === 'number' ? sign.facing : 270) * Math.PI) / 180;
  const hw = 0.45;
  const ax = Math.cos(dir) * hw;
  const az = Math.sin(dir) * hw;

  const p1 = [sx - ax, baseY, sz - az];
  const p2 = [sx + ax, baseY, sz + az];
  const p3 = [sx + ax, topY, sz + az];
  const p4 = [sx - ax, topY, sz - az];

  strokeWorld([p1, p2], C_STRONG(alpha), 1.8);           // 下沿
  strokeWorld([p4, p3], C_MID(alpha), 1.2);              // 上沿
  strokeWorld([p1, p4], C_MID(alpha), 1.2);              // 左竖
  strokeWorld([p2, p3], C_MID(alpha), 1.2);              // 右竖

  // 立杆
  strokeWorld([[sx, 0, sz], [sx, baseY, sz]], C_SOFT(alpha), 1);
}

export default { init };
