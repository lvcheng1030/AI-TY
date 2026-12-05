/**
 * 敲杖显像（3D 投影的视觉回显）
 *
 * ── 玩法规则（B 方案：显像是一种资源）──────────────────────────
 *   空格 = 普通敲杖：只有声音，屏幕上什么都不显示
 *   F    = 带显像的敲杖：声音完全一样，但消耗 1 点「注意力」
 *   每局 6 点，用完就只能靠耳朵走完剩下的路
 *
 *   为什么做成资源而不是开关：
 *   纯听觉太难、常开又太简单。改成有限次数的"看一眼"，
 *   玩家就得自己决定这一杖值不值得花。用得越省，越接近真实处境。
 *
 * ── 渲染 ──────────────────────────────────────────────────
 *   相机在 1.6 米眼高、俯 12°、62° 视野，全部走透视投影。
 *   物体按真实几何搭线框（自行车有辐条、路灯是锥形杆身、
 *   垃圾桶有桶箍、花坛是叠石），并按远近分三档线宽与明度。
 *
 *   调试：`?debug=1` 让注意力无限，方便反复看模型。
 */

import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as scene from '../world/scene.js';

const BUILD = 'sonar-v6 注意力资源';

/* ------------------------- 参数 ------------------------- */

const CAM_HEIGHT = 1.6;
const CAM_PITCH_DEG = 12;
const FOV_DEG = 62;
const CANE_RANGE = 8;
const RING_MS = 950;

const WAVE_ALPHA = 0.13;
const OUTLINE_ALPHA = 0.52;
const OUTLINE_LIFE = 900;

const GROUND_TACTILE_R = 3.2;
const GROUND_TACTILE_ALPHA = 0.20;
const GRID_CELL = 2.0;
const STRIP_STEP = 0.5;

const HEIGHT_SCALE = 0.35;
const MERIDIAN_ANGLES = [0, Math.PI / 5, -Math.PI / 5];
const MERIDIAN_STEPS = 26;
const MERIDIAN_PHI_MIN = Math.PI / 3;

/** 每局可用的显像次数 */
const ATTENTION_MAX = 6;

const DEBUG = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('debug') === '1';

const GROUND_LOOK = {
  tactile: { rgb: '255, 214, 130', alpha: GROUND_TACTILE_ALPHA },
  grass: { rgb: '110, 200, 140', alpha: 0.15 },
  concrete: { rgb: '150, 170, 190', alpha: 0.05 }
};

/* ------------------------- 状态 ------------------------- */

let canvas = null;
let c2d = null;
let dpr = 1;
let inited = false;
let rafId = 0;

let wave = null;
let probe = null;
let target = null;
let lastAt = 0;

let attention = ATTENTION_MAX;

/** 作弊模式：注意力无限。只为调试，正常玩法里不该出现 */
let cheat = false;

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

  bus.on(EVENTS.CANE_PROBE, onProbe);
  bus.on(EVENTS.SESSION_START, () => {
    attention = ATTENTION_MAX;
    console.info(`[sonar] 新的一局：注意力 ${attention}/${ATTENTION_MAX}`);
  });
  bus.on(EVENTS.PLAYER_MOVED, (p) => {
    if (!p || typeof p.x !== 'number') return;
    player.x = p.x;
    player.z = p.z;
    if (typeof p.heading === 'number') player.heading = p.heading;
  });

  console.info(`[sonar] 已启用：${BUILD}（空格=只出声，F=显像 -1，每局 ${ATTENTION_MAX} 次）`);

  installCheatHotspot();
}

/**
 * 隐藏的作弊开关。
 *
 * 位置：屏幕左下角一个 44×44 的透明区域——看不见、没边框、光标也不变。
 * 触发：1.2 秒内连点 3 次；再连点 3 次关闭。
 *
 * 为什么用"透明热区 + 连点"而不是按钮：
 * 它在界面上完全不存在，误触概率接近零，也不影响任何布局；
 * 但知道位置的人一秒钟就能开。
 *
 * 开挂内容：注意力不再消耗。碰撞、声音、任务判定全部照常。
 */
function installCheatHotspot() {
  const spot = document.createElement('div');
  spot.id = 'cheat-spot';
  spot.setAttribute('aria-hidden', 'true');

  Object.assign(spot.style, {
    position: 'fixed',
    left: '0',
    bottom: '0',
    width: '80px',
    height: '80px',
    opacity: '0',
    zIndex: '9999',
    // 只有鼠标真的移进来才会变成十字准星 —— 界面上其余时候完全看不出来
    cursor: 'crosshair',
    userSelect: 'none',
    WebkitTapHighlightColor: 'transparent'
  });

  document.body.appendChild(spot);

  let taps = [];
  spot.addEventListener('pointerdown', () => {
    // 故意不 stopPropagation：这一下也要能当用户手势去解锁音频
    const now = performance.now();
    taps = taps.filter((t) => now - t < 1500);
    taps.push(now);

    if (taps.length >= 2) {
      taps = [];
      toggleCheat();
    }
  });

  // 键盘通道：F9 直接切换。
  // 热区藏在角落不好瞄，F9 是给"知道有这回事的人"用的备用开关。
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'F9') return;
    e.preventDefault();
    toggleCheat();
  }, { passive: false });
}

function toggleCheat() {
  cheat = !cheat;
  console.info(
    cheat
      ? '[sonar] 作弊模式：开。注意力无限（F9 或左下角双击）'
      : '[sonar] 作弊模式：关。恢复正常消耗'
  );
}

/** 只有"要显像"的那一杖才画，而且扣点数 */
function onProbe(p) {
  probe = p || null;
  if (!probe || !probe.visual) return;

  if (!cheat && attention <= 0) {
    console.info('[sonar] 注意力已用尽，这一杖只有声音');
    return;
  }

  if (!DEBUG && !cheat) {
    attention -= 1;
    console.info(`[sonar] 显像 -1，剩余 ${attention}/${ATTENTION_MAX}`);
  }

  lastAt = performance.now();
  wave = { t0: lastAt };
  target = resolveTarget(probe, lastAt);
  requestDraw();
}

function resize() {
  if (!canvas) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
}

/* ------------------------- 目标解析 ------------------------- */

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

/* ------------------------- 坐标 ------------------------- */

function toCam(wx, wz) {
  const rad = (player.heading * Math.PI) / 180;
  const dx = wx - player.x;
  const dz = wz - player.z;
  return {
    x: dx * Math.cos(rad) + dz * Math.sin(rad),
    z: dx * Math.sin(rad) - dz * Math.cos(rad)
  };
}

function project(x, y, z, w, h) {
  const y0 = y - CAM_HEIGHT;
  const pitch = (CAM_PITCH_DEG * Math.PI) / 180;

  const yc = y0 * Math.cos(pitch) + z * Math.sin(pitch);
  const zc = -y0 * Math.sin(pitch) + z * Math.cos(pitch);

  if (zc <= 0.12) return null;

  const f = (h / 2) / Math.tan((FOV_DEG * Math.PI) / 180 / 2);
  return { x: w / 2 + (f * x) / zc, y: h / 2 - (f * yc) / zc };
}

/* ------------------------- 循环 ------------------------- */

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

  drawGroundReveal(R, 1 - t, w, h);

  c2d.save();
  c2d.globalCompositeOperation = 'lighter';

  drawGroundRing(R, alpha, w, h, 2.0, true);
  drawGroundRing(R * 0.94, alpha * 0.5, w, h, 1.1, false);
  drawGroundRing(R * 1.02, alpha * 0.28, w, h, 1.0, false);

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

/* ------------------------- 地形回显 ------------------------- */

function revealAlpha(dist, R, fade) {
  const lead = R - dist;
  if (lead <= 0) return 0;
  return Math.min(1, lead / 1.2) * fade;
}

function drawGroundReveal(R, fade, w, h) {
  const s = scene.getCurrent();
  if (!s) return;

  for (const path of s.tactilePaths || []) {
    drawStrip(path, GROUND_LOOK.tactile, Math.min(R, GROUND_TACTILE_R), fade, w, h);
  }

  for (const tile of s.rects || []) {
    const look = GROUND_LOOK[tile.type];
    if (!look) continue;
    drawRectCells(tile.rect, look, R, fade, w, h);
  }
}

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

      const near = 1 - dist / Math.max(limitR, 0.001);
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

/* ------------------------- 命中显像 ------------------------- */

function drawOutline(now, w, h) {
  if (!target) return;

  const dist = Math.max(0.3, Math.min(target.dist, CANE_RANGE));

  const ease = dist / CANE_RANGE;
  const tArrive = (1 - Math.pow(1 - ease, 1 / 2.4)) * RING_MS;
  const since = now - target.t0 - tArrive;

  if (since < 0 || since > OUTLINE_LIFE) return;

  const fadeIn = Math.min(1, since / 110);
  const fadeOut = 1 - Math.max(0, (since - 110) / (OUTLINE_LIFE - 110));
  const alpha = OUTLINE_ALPHA * fadeIn * fadeOut;
  if (alpha <= 0.01) return;

  const model = buildModel(target);
  if (!model) return;

  c2d.save();
  c2d.globalCompositeOperation = 'lighter';
  c2d.lineCap = 'round';
  c2d.lineJoin = 'round';

  drawGroup(model.strong, 1.8, alpha);
  drawGroup(model.mid, 1.15, alpha * 0.62);
  drawGroup(model.soft, 0.9, alpha * 0.34);

  c2d.restore();
}

/**
 * 按远近分三档画同一组线段。
 *
 * 这是"精致感"的关键：远处的线更细更淡、近处更实，
 * 与真实透视的明暗衰减一致，眼睛会立刻读出"这是空间里的东西"。
 */
function drawGroup(segs, width, alpha) {
  if (!segs || segs.length === 0) return;

  const w = window.innerWidth;
  const h = window.innerHeight;
  const near = [];
  const mid = [];
  const far = [];

  for (const [a, b] of segs) {
    if (!a || !b) continue;
    const ca = toCam(a[0], a[2]);
    const cb = toCam(b[0], b[2]);
    const qa = project(ca.x, a[1], ca.z, w, h);
    const qb = project(cb.x, b[1], cb.z, w, h);
    if (!qa || !qb) continue;

    const d = (Math.hypot(ca.x, ca.z) + Math.hypot(cb.x, cb.z)) / 2;
    (d < 3.5 ? near : d < 6 ? mid : far).push([qa, qb]);
  }

  strokeBucket(near, width * 1.15, alpha);
  strokeBucket(mid, width, alpha * 0.72);
  strokeBucket(far, width * 0.85, alpha * 0.45);
}

function strokeBucket(list, width, alpha) {
  if (list.length === 0) return;
  const a = Math.min(1, alpha);

  c2d.beginPath();
  for (const [qa, qb] of list) {
    c2d.moveTo(qa.x, qa.y);
    c2d.lineTo(qb.x, qb.y);
  }
  c2d.strokeStyle = `rgba(186, 231, 255, ${a})`;
  c2d.lineWidth = width;
  c2d.stroke();
}

/* ------------------------- 线框模型 ------------------------- */

function buildModel(target) {
  if (target.kind === 'sign') return signModel(target);

  const [x, z, rw, rh] = target.rect || [];
  if (!Number.isFinite(rw)) return null;

  switch (target.id) {
    case 'bikes': return bikesModel(x, z, rw, rh);
    case 'lamp': return lampModel(x, z, rw, rh);
    case 'bin': return binModel(x, z, rw, rh);
    case 'planter': return planterModel(x, z, rw, rh);
    case 'teach_wall': return wallModel(x, z, rw, rh);
    default: return boxModel(target.rect, target.baseY, target.topY);
  }
}

/** 水平圆 */
function circleY(cx, cy, cz, r, n = 18) {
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

/** 四点闭环 */
function quad(p1, p2, p3, p4) {
  return [[p1, p2], [p2, p3], [p3, p4], [p4, p1]];
}

/* ---- 自行车 ---- */

function bikeSegs(cx, cz, yaw) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const P = (x, y, z) => [cx + x * cos + z * sin, y, cz - x * sin + z * cos];

  const strong = [];
  const mid = [];
  const soft = [];

  const R = 0.32;
  const zRear = -0.42;
  const zFront = 0.42;

  for (const zc of [zRear, zFront]) {
    // 轮圈
    const rim = [];
    for (let i = 0; i <= 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      rim.push(P(0, R + Math.sin(a) * R, zc + Math.cos(a) * R));
    }
    for (let i = 0; i < rim.length - 1; i++) mid.push([rim[i], rim[i + 1]]);

    // 花鼓
    const hub = [];
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      hub.push(P(0, R + Math.sin(a) * 0.035, zc + Math.cos(a) * 0.035));
    }
    for (let i = 0; i < hub.length - 1; i++) soft.push([hub[i], hub[i + 1]]);

    // 辐条
    const hubC = P(0, R, zc);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      soft.push([hubC, P(0, R + Math.sin(a) * R * 0.94, zc + Math.cos(a) * R * 0.94)]);
    }
  }

  const rHub = P(0, R, zRear);
  const bracket = P(0, 0.30, -0.02);
  const seatTop = P(0, 0.74, -0.13);
  const headTop = P(0, 0.80, 0.33);
  const fHub = P(0, R, zFront);

  strong.push([rHub, seatTop]);
  strong.push([rHub, bracket]);
  strong.push([bracket, seatTop]);
  strong.push([bracket, headTop]);
  strong.push([seatTop, headTop]);
  strong.push([headTop, fHub]);

  // 前叉两片
  soft.push([P(-0.035, 0.80, 0.33), P(-0.035, R, zFront)]);
  soft.push([P(0.035, 0.80, 0.33), P(0.035, R, zFront)]);

  // 车把 + 握把
  mid.push([P(-0.17, 0.86, 0.36), P(0.17, 0.86, 0.36)]);
  soft.push([P(-0.17, 0.86, 0.36), P(-0.19, 0.84, 0.30)]);
  soft.push([P(0.17, 0.86, 0.36), P(0.19, 0.84, 0.30)]);

  // 坐垫
  mid.push(...quad(
    P(-0.055, 0.78, -0.18), P(0.055, 0.78, -0.18),
    P(0.035, 0.775, -0.04), P(-0.035, 0.775, -0.04)
  ));

  // 牙盘 + 曲柄 + 脚踏
  const ring = [];
  for (let i = 0; i <= 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    ring.push(P(Math.cos(a) * 0.09, 0.30 + Math.sin(a) * 0.09, -0.02));
  }
  for (let i = 0; i < ring.length - 1; i++) soft.push([ring[i], ring[i + 1]]);
  soft.push([P(0, 0.30, -0.02), P(0.11, 0.24, -0.02)]);
  soft.push([P(0.11, 0.24, -0.02), P(0.11, 0.24, 0.06)]);

  return { strong, mid, soft };
}

function bikesModel(x, z, rw, rh) {
  const strong = [];
  const mid = [];
  const soft = [];

  const cz = z + rh / 2;
  const count = 3;

  for (let i = 0; i < count; i++) {
    const bx = x + (rw * (i + 0.5)) / count;
    const one = bikeSegs(bx, cz, (i - 1) * 0.10);
    strong.push(...one.strong);
    mid.push(...one.mid);
    soft.push(...one.soft);
  }

  return { strong, mid, soft };
}

/* ---- 告示牌 ---- */

function signModel(target) {
  const sign = target.sign;
  const [sx, sz] = sign.pos;
  const baseY = target.baseY;
  const topY = target.topY;

  const dir = ((typeof sign.facing === 'number' ? sign.facing : 270) * Math.PI) / 180;
  const hw = 0.55;
  const ax = Math.cos(dir) * hw;
  const az = Math.sin(dir) * hw;

  const at = (u, v) => [sx + ax * u, v, sz + az * u];

  const lb = at(-1, baseY);
  const rb = at(1, baseY);
  const lt = at(-1, topY);
  const rt = at(1, topY);

  const strong = [[lb, rb], [lt, rt]];
  const mid = [[lb, lt], [rb, rt]];

  // 内框
  const inset = 0.06;
  mid.push(...quad(
    at(-0.9, baseY + inset), at(0.9, baseY + inset),
    at(0.9, topY - inset), at(-0.9, topY - inset)
  ));

  const soft = [];

  // 四角铆钉（小十字）
  for (const u of [-0.94, 0.94]) {
    for (const v of [baseY + 0.10, topY - 0.10]) {
      const c = at(u, v);
      soft.push([[c[0] - ax * 0.015, v, c[2] - az * 0.015], [c[0] + ax * 0.015, v, c[2] + az * 0.015]]);
    }
  }

  // 两根立杆 + 底板
  for (const u of [-0.62, 0.62]) {
    const p = at(u, 0);
    const q = at(u, baseY);
    soft.push([p, q]);
    soft.push([
      [p[0] - ax * 0.06, 0.01, p[2] - az * 0.06],
      [p[0] + ax * 0.06, 0.01, p[2] + az * 0.06]
    ]);
  }

  return { strong, mid, soft };
}

/* ---- 路灯 ---- */

function lampModel(x, z, rw, rh) {
  const cx = x + rw / 2;
  const cz = z + rh / 2;
  const H = 3.4;
  const rBottom = 0.11;
  const rTop = 0.075;

  const strong = [];
  const mid = [];
  const soft = [];

  // 底座
  const base = [];
  for (let i = 0; i <= 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    base.push([cx + Math.cos(a) * 0.20, 0.02, cz + Math.sin(a) * 0.20]);
  }
  for (let i = 0; i < base.length - 1; i++) mid.push([base[i], base[i + 1]]);

  // 锥形杆身：四根竖棱
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    strong.push([
      [cx + Math.cos(a) * rBottom, 0.02, cz + Math.sin(a) * rBottom],
      [cx + Math.cos(a) * rTop, H, cz + Math.sin(a) * rTop]
    ]);
  }

  // 挑臂
  mid.push([[cx, H, cz], [cx + 0.62, H + 0.02, cz]]);

  // 灯头
  const h1 = [cx + 0.34, H - 0.02, cz - 0.10];
  const h2 = [cx + 0.72, H - 0.02, cz - 0.10];
  const h3 = [cx + 0.72, H - 0.02, cz + 0.10];
  const h4 = [cx + 0.34, H - 0.02, cz + 0.10];
  mid.push(...quad(h1, h2, h3, h4));

  const b1 = [h1[0], H - 0.20, h1[2]];
  const b2 = [h2[0], H - 0.20, h2[2]];
  const b3 = [h3[0], H - 0.20, h3[2]];
  const b4 = [h4[0], H - 0.20, h4[2]];
  soft.push(...quad(b1, b2, b3, b4));
  soft.push([h1, b1]);
  soft.push([h2, b2]);
  soft.push([h3, b3]);
  soft.push([h4, b4]);

  return { strong, mid, soft };
}

/* ---- 垃圾桶 ---- */

function binModel(x, z, rw, rh) {
  const cx = x + rw / 2;
  const cz = z + rh / 2;
  const r = Math.min(rw, rh) * 0.42;
  const H = 0.86;

  const strong = circleY(cx, H, cz, r, 20).concat(circleY(cx, 0.05, cz, r, 20));
  const mid = circleY(cx, H + 0.06, cz, r * 1.04, 20);

  const soft = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    soft.push([
      [cx + Math.cos(a) * r, 0.05, cz + Math.sin(a) * r],
      [cx + Math.cos(a) * r, H, cz + Math.sin(a) * r]
    ]);
  }

  // 盖沿上的把手
  const gy = H + 0.06;
  const gz = cz - r * 1.04;
  soft.push([[cx - 0.10, gy, gz], [cx - 0.10, gy + 0.05, gz]]);
  soft.push([[cx + 0.10, gy, gz], [cx + 0.10, gy + 0.05, gz]]);
  soft.push([[cx - 0.10, gy + 0.05, gz], [cx + 0.10, gy + 0.05, gz]]);

  return { strong, mid, soft };
}

/* ---- 花坛 ---- */

function planterModel(x, z, rw, rh) {
  const H = 0.48;
  const strong = [];
  const mid = [];
  const soft = [];

  const loopAt = (inset, y) => quad(
    [x + inset, y, z + inset],
    [x + rw - inset, y, z + inset],
    [x + rw - inset, y, z + rh - inset],
    [x + inset, y, z + rh - inset]
  );

  strong.push(...loopAt(0, H));
  mid.push(...loopAt(0, H * 0.66));
  mid.push(...loopAt(0.05, H * 0.33));
  soft.push(...loopAt(0.02, 0.02));

  for (const [px, pz] of [[x, z], [x + rw, z], [x + rw, z + rh], [x, z + rh]]) {
    soft.push([[px, 0.02, pz], [px, H, pz]]);
  }

  // 草叶：每片两段，带一点弯
  const cx = x + rw / 2;
  const cz = z + rh / 2;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    const bx = cx + Math.cos(a) * rw * 0.26;
    const bz = cz + Math.sin(a) * rh * 0.26;
    const mx = bx + Math.cos(a) * 0.06;
    const mz = bz + Math.sin(a) * 0.06;
    soft.push([[bx, H, bz], [mx, H + 0.20, mz]]);
    soft.push([[mx, H + 0.20, mz], [bx + Math.cos(a) * 0.16, H + 0.42, bz + Math.sin(a) * 0.16]]);
  }

  return { strong, mid, soft };
}

/* ---- 教学楼外墙 ---- */

function wallModel(x, z, rw, rh) {
  const H = 3.0;
  const strong = [];
  const mid = [];
  const soft = [];

  const corners = [[x, z], [x + rw, z], [x + rw, z + rh], [x, z + rh]];

  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    strong.push([[a[0], 0, a[1]], [b[0], 0, b[1]]]);
    mid.push([[a[0], H, a[1]], [b[0], H, b[1]]]);
    soft.push([[a[0], 0.02, a[1]], [a[0], H, a[1]]]);
  }

  // 横向分层
  for (let y = 0.9; y < H; y += 0.9) {
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      soft.push([[a[0], y, a[1]], [b[0], y, b[1]]]);
    }
  }

  const frontZ = z + rh;
  const dx0 = x + rw * 0.30;
  const dx1 = x + rw * 0.70;
  const doorH = 2.1;

  mid.push([[dx0, 0, frontZ], [dx0, doorH, frontZ]]);
  mid.push([[dx1, 0, frontZ], [dx1, doorH, frontZ]]);
  mid.push([[dx0, doorH, frontZ], [dx1, doorH, frontZ]]);
  soft.push([[dx0 + 0.06, 0, frontZ], [dx0 + 0.06, doorH - 0.06, frontZ]]);
  soft.push([[dx1 - 0.06, 0, frontZ], [dx1 - 0.06, doorH - 0.06, frontZ]]);

  for (const [u0, u1] of [[0.08, 0.24], [0.76, 0.92]]) {
    const wx0 = x + rw * u0;
    const wx1 = x + rw * u1;
    const wy0 = 1.15;
    const wy1 = 1.95;

    mid.push([[wx0, wy0, frontZ], [wx1, wy0, frontZ]]);
    mid.push([[wx1, wy0, frontZ], [wx1, wy1, frontZ]]);
    mid.push([[wx1, wy1, frontZ], [wx0, wy1, frontZ]]);
    mid.push([[wx0, wy1, frontZ], [wx0, wy0, frontZ]]);

    soft.push([[(wx0 + wx1) / 2, wy0, frontZ], [(wx0 + wx1) / 2, wy1, frontZ]]);
    soft.push([[wx0, (wy0 + wy1) / 2, frontZ], [wx1, (wy0 + wy1) / 2, frontZ]]);
  }

  return { strong, mid, soft };
}

/* ---- 兜底盒子 ---- */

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
