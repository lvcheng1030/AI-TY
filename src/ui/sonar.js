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
const BUILD = 'sonar-v5 双版本';

/**
 * 运行模式（由 URL 参数决定）：
 *
 *   （默认）       player      玩家版：屏幕全黑。只有连续失败时才临时给 20 秒视觉扶手
 *   ?spectator=1   spectator   观众版：全程可见，给评委/旁观看"游戏里在发生什么"
 *   ?visual=1      always      调试：强制常开（等同于观众版）
 *   ?visual=0      off         强制关闭
 *
 * 为什么分成两版：这个作品的立意是"看不见"，但评委需要一个能看懂的窗口。
 * 把"看得见的"放到第二块屏上，两边的需求就不冲突了。
 */
const MODE = (() => {
  if (typeof location === 'undefined') return 'off';
  const q = new URLSearchParams(location.search);
  if (q.get('spectator') === '1') return 'spectator';
  if (q.get('visual') === '0') return 'off';
  if (q.get('visual') === '1') return 'always';
  return 'player';
})();

/** 扶手时长：新手连续失败后，视觉辅助临时出现这么久 */
const ASSIST_MS = 20000;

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

/** 扶手到期时间（performance.now 基准）。玩家版里，未到期才会显示视觉 */
let assistUntil = 0;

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

  // ---- 扶手：连续失败才给，不给设置项 ----
  // 熟练玩家永远碰不到这两条路径；新手不会卡死在原地。
  const blockHits = new Map();
  let deviationHits = 0;

  bus.on(EVENTS.PLAYER_BLOCKED, (p) => {
    if (MODE !== 'player' || !p || !p.obstacleId) return;
    const n = (blockHits.get(p.obstacleId) || 0) + 1;
    blockHits.set(p.obstacleId, n);
    if (n >= 2) {
      grantAssist('连续撞到 ' + p.obstacleId);
      blockHits.clear();
    }
  });

  bus.on(EVENTS.ASSIST, (p) => {
    if (MODE !== 'player' || !p || p.reason !== 'deviation') return;
    deviationHits += 1;
    if (deviationHits >= 2) {
      grantAssist('连续偏离盲道');
      deviationHits = 0;
    }
  });

  console.info(`[sonar] 已启用：${BUILD}，模式=${MODE}`);
}

function grantAssist(why) {
  assistUntil = performance.now() + ASSIST_MS;
  console.info(`[sonar] 临时扶手 ${ASSIST_MS / 1000} 秒：${why}`);
  requestDraw();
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
  return {
    kind: 'obstacle', id: obstacle.id, rect: obstacle.rect,
    baseY, topY, dist: p.distance, t0
  };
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

  // 观众版 / 扶手期：只要还有目标，就一直画（否则轮廓一闪就没了，看不清）
  const persistent = MODE === 'spectator' || MODE === 'always' || now < assistUntil;
  const waveAlive = wave && now - wave.t0 < RING_MS + 60;
  const keep = shouldRender() && (waveAlive || (persistent && target));

  draw(now);

  if (keep) {
    rafId = requestAnimationFrame(loop);
  } else {
    rafId = 0;
    wave = null;
    target = null;
    c2d.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
}

/** 这一帧该不该画出任何东西 */
function shouldRender() {
  if (MODE === 'off') return false;
  if (MODE === 'spectator' || MODE === 'always') return true;
  return performance.now() < assistUntil;   // 玩家版：只有扶手期
}

function draw(now) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  c2d.clearRect(0, 0, w, h);

  if (!shouldRender()) return;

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

  let alpha = 0;
  if (since >= 0 && since <= OUTLINE_LIFE) {
    const fadeIn = Math.min(1, since / 120);
    const fadeOut = 1 - Math.max(0, (since - 120) / (OUTLINE_LIFE - 120));
    alpha = OUTLINE_ALPHA * fadeIn * fadeOut;
  }

  // 观众版与扶手期：轮廓不熄灭，留一个会呼吸的淡底。
  // 这两版的用途不同：观众版是给评委看"那边有什么"，
  // 扶手期是给卡住的人一点参照 —— 都不是给熟练玩家的常驻 HUD。
  const persistent = MODE === 'spectator' || MODE === 'always' || now < assistUntil;
  if (persistent) alpha = Math.max(alpha, 0.15 + 0.035 * Math.sin(now / 430));

  if (alpha <= 0.01) return;

  const model = buildModel(target);
  if (!model) return;

  c2d.save();
  c2d.globalCompositeOperation = 'lighter';

  strokeSegments(model.strong, C_STRONG(alpha), 1.7);
  strokeSegments(model.mid, C_MID(alpha), 1.15);
  strokeSegments(model.soft, C_SOFT(alpha), 0.9);

  c2d.restore();
}

/* ------------------------- 线框模型 ------------------------- */

/**
 * 把物体画成"能认出来是什么"的线框，而不是一个盒子。
 *
 * 全部用世界坐标的线段表示，投影时自然得到正确透视；
 * 分 strong / mid / soft 三档线宽，让主体结构比辅助线更实。
 */

/** 把一组线段一次性描出来（每条独立，不连成折线） */
function strokeSegments(segs, style, width) {
  if (!segs || segs.length === 0) return;

  const w = window.innerWidth;
  const h = window.innerHeight;

  c2d.beginPath();
  for (const [a, b] of segs) {
    const ca = toCam(a[0], a[2]);
    const cb = toCam(b[0], b[2]);
    const qa = project(ca.x, a[1], ca.z, w, h);
    const qb = project(cb.x, b[1], cb.z, w, h);
    if (!qa || !qb) continue;
    c2d.moveTo(qa.x, qa.y);
    c2d.lineTo(qb.x, qb.y);
  }
  c2d.strokeStyle = style;
  c2d.lineWidth = width;
  c2d.lineCap = 'round';
  c2d.stroke();
}

/** 竖直平面里的圆（车轮）：绕 x 轴展开 */
function circleZ(cx, cy, cz, r, n = 20) {
  const segs = [];
  let prev = null;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const p = [cx, cy + Math.sin(a) * r, cz + Math.cos(a) * r];
    if (prev) segs.push([prev, p]);
    prev = p;
  }
  return segs;
}

/** 水平圆（桶底/桶口）：绕 y 轴展开 */
function circleY(cx, cy, cz, r, n = 16) {
  const segs = [];
  let prev = null;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const p = [cx + Math.cos(a) * r, cy, cz + Math.sin(a) * r];
    if (prev) segs.push([prev, p]);
    prev = p;
  }
  return segs;
}

/** 根据探测目标挑模型 */
function buildModel(target) {
  if (target.kind === 'sign') return signModel(target);

  const [x, z, rw, rh] = target.rect || [];
  if (!Number.isFinite(rw)) return null;

  const id = target.id || '';
  if (id === 'bikes') return bikesModel(x, z, rw, rh);
  if (id === 'lamp') return lampModel(x, z, rw, rh);
  if (id === 'bin') return binModel(x, z, rw, rh);
  if (id === 'planter') return planterModel(x, z, rw, rh);
  if (id === 'teach_wall') return wallModel(x, z, rw, rh);

  return boxModel(target.rect, target.baseY, target.topY);
}

/** 一排共享单车：三个，各自两个轮子 + 车架三角 + 车把车座 */
function bikesModel(x, z, rw, rh) {
  const strong = [];
  const mid = [];
  const soft = [];

  const cz = z + rh / 2;
  const wheelR = 0.31;
  const count = 3;

  for (let i = 0; i < count; i++) {
    const bx = x + (rw * (i + 0.5)) / count;

    const fz = cz + 0.40;   // 前轮
    const bz = cz - 0.40;   // 后轮

    mid.push(...circleZ(bx, wheelR, fz, wheelR));
    mid.push(...circleZ(bx, wheelR, bz, wheelR));

    const seat = [bx, 0.66, cz - 0.10];
    const crank = [bx, 0.28, cz + 0.05];
    const head = [bx, 0.80, cz + 0.34];

    strong.push([[bx, wheelR, bz], seat]);        // 座管
    strong.push([seat, crank]);                   // 立管
    strong.push([crank, [bx, wheelR, bz]]);       // 下叉
    strong.push([seat, head]);                    // 上管
    strong.push([head, [bx, wheelR, fz]]);        // 前叉

    soft.push([[bx - 0.17, 0.84, cz + 0.36], [bx + 0.17, 0.84, cz + 0.36]]);   // 车把
    soft.push([[bx - 0.09, 0.70, cz - 0.12], [bx + 0.09, 0.70, cz - 0.12]]);   // 车座
  }

  return { strong, mid, soft };
}

/** 告示牌：牌面四周 + 两根立杆 + 一根横档 */
function signModel(target) {
  const sign = target.sign;
  const [sx, sz] = sign.pos;
  const baseY = target.baseY;
  const topY = target.topY;

  const dir = ((typeof sign.facing === 'number' ? sign.facing : 270) * Math.PI) / 180;
  const hw = 0.50;
  const ax = Math.cos(dir) * hw;
  const az = Math.sin(dir) * hw;

  const lb = [sx - ax, baseY, sz - az];
  const rb = [sx + ax, baseY, sz + az];
  const lt = [sx - ax, topY, sz - az];
  const rt = [sx + ax, topY, sz + az];

  const strong = [[lb, rb], [lt, rt]];          // 上下沿
  const mid = [[lb, lt], [rb, rt]];             // 两侧
  const soft = [
    [[sx - ax * 0.55, 0, sz - az * 0.55], [sx - ax * 0.55, baseY, sz - az * 0.55]],
    [[sx + ax * 0.55, 0, sz + az * 0.55], [sx + ax * 0.55, baseY, sz + az * 0.55]],
    [[lb, [sx - ax, baseY + 0.12, sz - az]]]    // 牌面下缘的厚度暗示
  ];

  // 牌面中间一条横档，让"这是一块牌子"更明确
  soft.push([[sx - ax, (baseY + topY) / 2, sz - az], [sx + ax, (baseY + topY) / 2, sz + az]]);

  return { strong, mid, soft };
}

/** 路灯：杆 + 挑臂 + 灯头 */
function lampModel(x, z, rw, rh) {
  const cx = x + rw / 2;
  const cz = z + rh / 2;
  const H = 3.4;

  const strong = [[[cx, 0, cz], [cx, H, cz]]];
  const mid = [
    [[cx, H, cz], [cx + 0.55, H, cz]],
    [[cx + 0.55, H, cz], [cx + 0.55, H - 0.18, cz]]
  ];
  const soft = [
    [[cx + 0.38, H - 0.18, cz], [cx + 0.72, H - 0.18, cz]],
    [[cx + 0.72, H - 0.18, cz], [cx + 0.72, H - 0.30, cz]],
    [[cx + 0.72, H - 0.30, cz], [cx + 0.38, H - 0.30, cz]],
    [[cx + 0.38, H - 0.30, cz], [cx + 0.38, H - 0.18, cz]]
  ];

  return { strong, mid, soft };
}

/** 垃圾桶：圆柱 */
function binModel(x, z, rw, rh) {
  const cx = x + rw / 2;
  const cz = z + rh / 2;
  const r = Math.min(rw, rh) * 0.42;
  const H = 0.85;

  const strong = circleY(cx, H, cz, r).concat(circleY(cx, 0.06, cz, r));
  const mid = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    mid.push([[cx + Math.cos(a) * r, 0.06, cz + Math.sin(a) * r],
              [cx + Math.cos(a) * r, H, cz + Math.sin(a) * r]]);
  }

  return { strong, mid, soft: [] };
}

/** 花坛：矮箱 + 边沿 + 几根草叶 */
function planterModel(x, z, rw, rh) {
  const H = 0.45;
  const inset = 0.1;

  const outer = [
    [x, z], [x + rw, z], [x + rw, z + rh], [x, z + rh]
  ];
  const inner = [
    [x + inset, z + inset], [x + rw - inset, z + inset],
    [x + rw - inset, z + rh - inset], [x + inset, z + rh - inset]
  ];

  const loop = (pts, y) => {
    const segs = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      segs.push([[a[0], y, a[1]], [b[0], y, b[1]]]);
    }
    return segs;
  };

  const strong = loop(outer, H);
  const mid = loop(inner, H).concat(loop(outer, 0));
  const soft = [];

  // 四角竖棱
  for (const [px, pz] of outer) {
    soft.push([[px, 0, pz], [px, H, pz]]);
  }

  // 草叶：几根短斜线
  const cx = x + rw / 2;
  const cz = z + rh / 2;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const bx = cx + Math.cos(a) * rw * 0.28;
    const bz = cz + Math.sin(a) * rh * 0.28;
    soft.push([[bx, H, bz], [bx + Math.cos(a) * 0.12, H + 0.35, bz + Math.sin(a) * 0.12]]);
  }

  return { strong, mid, soft };
}

/** 教学楼外墙：一整面墙的线框 */
function wallModel(x, z, rw, rh) {
  const H = 2.8;
  const corners = [[x, z], [x + rw, z], [x + rw, z + rh], [x, z + rh]];

  const strong = [];
  const mid = [];
  const soft = [];

  // 地面线与檐口线
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    strong.push([[a[0], 0, a[1]], [b[0], 0, b[1]]]);
    mid.push([[a[0], H, a[1]], [b[0], H, b[1]]]);
    soft.push([[a[0], 0, a[1]], [a[0], H, a[1]]]);
  }

  // 门洞：中间挖一个矩形
  const dx0 = x + rw * 0.25;
  const dx1 = x + rw * 0.75;
  const dz = z + rh;         // 朝向玩家的一侧
  const doorH = 2.1;
  mid.push([[dx0, 0, dz], [dx0, doorH, dz]]);
  mid.push([[dx1, 0, dz], [dx1, doorH, dz]]);
  mid.push([[dx0, doorH, dz], [dx1, doorH, dz]]);

  return { strong, mid, soft };
}

/** 兜底：盒子（未知物体） */
function boxModel(rect, baseY, topY) {
  const [x, z, rw, rh] = rect;
  const corners = [[x, z], [x + rw, z], [x + rw, z + rh], [x, z + rh]];

  const strong = [];
  const mid = [];
  const soft = [];

  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    strong.push([[a[0], baseY, a[1]], [b[0], baseY, b[1]]]);
    mid.push([[a[0], topY, a[1]], [b[0], topY, b[1]]]);
    soft.push([[a[0], baseY, a[1]], [a[0], topY, a[1]]]);
  }

  return { strong, mid, soft };
}

export default { init };
