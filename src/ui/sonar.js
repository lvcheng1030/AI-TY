/**
 * 敲杖显像 —— 软件渲染器版
 *
 * ── 玩法 ──────────────────────────────────────────────────
 *   空格 = 普通敲杖：只有声音
 *   F    = 显像敲杖：声音一样，消耗 1 点「注意力」（每局 6 点）
 *   F9 / 左下角双击 = 调试用无限注意力
 *
 * ── 渲染 ──────────────────────────────────────────────────
 *   这里不是"画线框"，是一个极小的软件渲染器：
 *     顶点 → 相机变换 → 透视投影 → 法线朝向相机
 *           → 光照着色 + 边缘光 + 距离雾 → 按深度排序 → 填充多边形
 *
 *   自行车是实体（轮胎环面、车架圆柱管），盲道是一块块带纵向凸棱的
 *   导盲砖，而不是一条色带。
 *
 *   画法用画家算法：不做背面剔除，全部按深度从远到近铺。
 *   代价是多重画一半的面，好处是不会因为顶点绕序写反而露出内壁。
 */

import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as scene from '../world/scene.js';

const BUILD = 'sonar-v7 实体渲染';

/* ------------------------- 参数 ------------------------- */

const CAM_HEIGHT = 1.6;
const CAM_PITCH = (12 * Math.PI) / 180;
const FOV_DEG = 62;
const CANE_RANGE = 8;
const RING_MS = 950;

const WAVE_ALPHA = 0.13;
const OUTLINE_ALPHA = 0.9;
const OUTLINE_LIFE = 1000;

const GROUND_TACTILE_R = 4.2;
const STRIP_STEP = 0.5;

const HEIGHT_SCALE = 0.35;
const MERIDIAN_ANGLES = [0, Math.PI / 5, -Math.PI / 5];
const MERIDIAN_STEPS = 26;
const MERIDIAN_PHI_MIN = Math.PI / 3;

const ATTENTION_MAX = 6;

const DEBUG = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('debug') === '1';

/** 主光（相机空间，指向光源） */
const LIGHT = norm3([-0.38, 0.62, -0.68]);
/** 边缘光（侧后方） */
const RIM_LIGHT = norm3([0.75, 0.25, 0.6]);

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
let cheat = false;

const player = { x: 0, z: 0, heading: 0 };

let tactileCache = { id: null, items: null };
const modelCache = new Map();

/* ------------------------- 向量 ------------------------- */

function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}
function dot3(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function norm3(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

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
  bus.on(EVENTS.SCENE_LOADED, () => {
    tactileCache = { id: null, items: null };
    modelCache.clear();
  });
  bus.on(EVENTS.PLAYER_MOVED, (p) => {
    if (!p || typeof p.x !== 'number') return;
    player.x = p.x;
    player.z = p.z;
    if (typeof p.heading === 'number') player.heading = p.heading;
  });

  installCheatHotspot();

  console.info(`[sonar] 已启用：${BUILD}（空格=只出声，F=显像 -1，每局 ${ATTENTION_MAX} 次）`);
}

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
    cursor: 'crosshair',
    userSelect: 'none',
    WebkitTapHighlightColor: 'transparent'
  });

  document.body.appendChild(spot);

  let taps = [];
  spot.addEventListener('pointerdown', () => {
    const now = performance.now();
    taps = taps.filter((t) => now - t < 1500);
    taps.push(now);
    if (taps.length >= 2) { taps = []; toggleCheat(); }
  });

  window.addEventListener('keydown', (e) => {
    if (e.code !== 'F9') return;
    e.preventDefault();
    toggleCheat();
  }, { passive: false });
}

function toggleCheat() {
  cheat = !cheat;
  console.info(cheat
    ? '[sonar] 作弊模式：开。注意力无限（F9 或左下角双击）'
    : '[sonar] 作弊模式：关。恢复正常消耗');
}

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

/* ------------------------- 相机 ------------------------- */

function toCam3(wx, wy, wz) {
  const rad = (player.heading * Math.PI) / 180;
  const cy = Math.cos(rad);
  const sy = Math.sin(rad);

  const dx = wx - player.x;
  const dy = wy - CAM_HEIGHT;
  const dz = wz - player.z;

  const X = dx * cy + dz * sy;
  const Z0 = dx * sy - dz * cy;

  const cp = Math.cos(CAM_PITCH);
  const sp = Math.sin(CAM_PITCH);

  return {
    x: X,
    y: dy * cp + Z0 * sp,
    z: -dy * sp + Z0 * cp
  };
}

function projectCam(c) {
  if (c.z <= 0.1) return null;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const f = (h / 2) / Math.tan((FOV_DEG * Math.PI) / 180 / 2);
  return { x: w / 2 + (f * c.x) / c.z, y: h / 2 - (f * c.y) / c.z };
}

/* ------------------------- 循环 ------------------------- */

function requestDraw() {
  if (!rafId) rafId = requestAnimationFrame(loop);
}

function loop() {
  const now = performance.now();
  const alive = now - lastAt < RING_MS + OUTLINE_LIFE + 160;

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
  drawTarget(now);
}

/* ------------------------- 网格构建 ------------------------- */

function mesh(verts, faces, mat) {
  return { verts, faces, mat };
}

/** 轴对齐盒子 */
function boxMesh(cx, cy, cz, sx, sy, sz, mat) {
  const hx = sx / 2;
  const hy = sy / 2;
  const hz = sz / 2;

  const v = [
    [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz],
    [cx + hx, cy - hy, cz + hz], [cx - hx, cy - hy, cz + hz],
    [cx - hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz - hz],
    [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz]
  ];

  const f = [
    [0, 1, 2, 3],
    [4, 7, 6, 5],
    [0, 4, 5, 1],
    [3, 2, 6, 7],
    [1, 5, 6, 2],
    [0, 3, 7, 4]
  ];

  return mesh(v, f, mat);
}

/** 沿任意水平方向的长条（盲道凸棱走这里） */
function beamMesh(cx, cy, cz, ux, uz, len, width, height, mat) {
  const px = -uz;
  const pz = ux;
  const hl = len / 2;
  const hw = width / 2;

  const corner = (su, sp, y) => [
    cx + ux * su * hl + px * sp * hw,
    y,
    cz + uz * su * hl + pz * sp * hw
  ];

  const v = [
    corner(-1, -1, cy), corner(1, -1, cy), corner(1, 1, cy), corner(-1, 1, cy),
    corner(-1, -1, cy + height), corner(1, -1, cy + height),
    corner(1, 1, cy + height), corner(-1, 1, cy + height)
  ];

  const f = [
    [0, 1, 2, 3],
    [4, 7, 6, 5],
    [0, 4, 5, 1],
    [3, 2, 6, 7],
    [1, 5, 6, 2],
    [0, 3, 7, 4]
  ];

  return mesh(v, f, mat);
}

/** 圆柱 / 圆台 */
function tubeMesh(p1, p2, r1, r2, segs, mat) {
  const axis = norm3(sub3(p2, p1));
  const up = Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = norm3(cross3(axis, up));
  const v = cross3(axis, u);

  const verts = [];
  for (const [p, r] of [[p1, r1], [p2, r2]]) {
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      verts.push([
        p[0] + (u[0] * c + v[0] * s) * r,
        p[1] + (u[1] * c + v[1] * s) * r,
        p[2] + (u[2] * c + v[2] * s) * r
      ]);
    }
  }

  const faces = [];
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    faces.push([i, j, segs + j, segs + i]);
  }

  return mesh(verts, faces, mat);
}

/** 水平圆面 */
function diskMeshY(cx, cy, cz, r, segs, mat) {
  const verts = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    verts.push([cx + Math.cos(a) * r, cy, cz + Math.sin(a) * r]);
  }
  return mesh(verts, [Array.from({ length: segs }, (_, i) => i)], mat);
}

/** 竖立圆环（轮胎） */
function torusMeshZ(cx, cy, cz, R, r, major, minor, mat) {
  const verts = [];
  for (let i = 0; i < major; i++) {
    const a = (i / major) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let j = 0; j < minor; j++) {
      const b = (j / minor) * Math.PI * 2;
      const rr = R + Math.cos(b) * r;
      verts.push([cx, cy + sa * rr, cz + ca * rr]);
    }
  }

  const faces = [];
  for (let i = 0; i < major; i++) {
    for (let j = 0; j < minor; j++) {
      const i2 = (i + 1) % major;
      const j2 = (j + 1) % minor;
      faces.push([
        i * minor + j,
        i2 * minor + j,
        i2 * minor + j2,
        i * minor + j2
      ]);
    }
  }

  return mesh(verts, faces, mat);
}

/* ------------------------- 材质 ------------------------- */

const MAT = {
  metal: { rgb: [92, 138, 186], glow: 0.3 },
  tire: { rgb: [44, 56, 72], glow: 0.12 },
  stone: { rgb: [102, 122, 144], glow: 0.14 },
  panel: { rgb: [84, 148, 196], glow: 0.35 },
  post: { rgb: [118, 130, 146], glow: 0.18 },
  foliage: { rgb: [56, 122, 90], glow: 0.12 },
  lamp: { rgb: [170, 216, 255], glow: 1.0 },
  brick: { rgb: [158, 138, 98], glow: 0.28 },
  concrete: { rgb: [94, 102, 116], glow: 0.1 }
};

/* ------------------------- 渲染 ------------------------- */

/**
 * 画家算法渲染一组网格。
 * 不做背面剔除：全部按深度从远到近画，避免绕序问题导致露内壁。
 */
function renderMeshes(meshes, alpha, fogNear = 2, fogFar = 14) {
  if (!meshes || meshes.length === 0 || alpha <= 0.01) return;

  const faces = [];

  for (const m of meshes) {
    if (!m || !m.verts || !m.faces) continue;

    const cam = m.verts.map((v) => toCam3(v[0], v[1], v[2]));

    for (const f of m.faces) {
      let ok = true;
      let zSum = 0;
      let cx = 0;
      let cyy = 0;
      let czz = 0;

      const pts = [];
      for (const idx of f) {
        const c = cam[idx];
        if (!c || c.z <= 0.1) { ok = false; break; }
        const s = projectCam(c);
        if (!s) { ok = false; break; }
        pts.push(s);
        zSum += c.z;
        cx += c.x;
        cyy += c.y;
        czz += c.z;
      }
      if (!ok || pts.length < 3) continue;

      const n0 = f.length;
      cx /= n0;
      cyy /= n0;
      czz /= n0;

      const a0 = cam[f[0]];
      const b0 = cam[f[1]];
      const c0 = cam[f[2]];
      let n = norm3(cross3(sub3(b0, a0), sub3(c0, a0)));

      // 法线翻到朝向相机的一侧（不依赖顶点绕序）
      if (dot3(n, [cx, cyy, czz]) > 0) n = [-n[0], -n[1], -n[2]];

      faces.push({
        pts,
        depth: zSum / n0,
        diff: Math.max(0, dot3(n, LIGHT)),
        rim: Math.max(0, dot3(n, RIM_LIGHT)),
        mat: m.mat
      });
    }
  }

  faces.sort((p, q) => q.depth - p.depth);

  for (const face of faces) {
    const fog = Math.min(1, Math.max(0.1, 1 - (face.depth - fogNear) / (fogFar - fogNear)));
    const m = face.mat || MAT.stone;

    const light = 0.22 + 0.9 * face.diff;
    const edge = 0.55 * face.rim * face.rim;

    const r = Math.min(255, m.rgb[0] * light + 140 * edge);
    const g = Math.min(255, m.rgb[1] * light + 185 * edge);
    const b = Math.min(255, m.rgb[2] * light + 232 * edge);

    const a = Math.min(1, alpha * fog * (0.5 + 0.5 * m.glow));

    c2d.beginPath();
    c2d.moveTo(face.pts[0].x, face.pts[0].y);
    for (let i = 1; i < face.pts.length; i++) c2d.lineTo(face.pts[i].x, face.pts[i].y);
    c2d.closePath();

    c2d.fillStyle = `rgba(${r | 0}, ${g | 0}, ${b | 0}, ${a})`;
    c2d.fill();
  }
}

/** 线段（辐条等） */
function renderLines(segs, alpha, color = [150, 200, 240]) {
  if (!segs || segs.length === 0) return;

  const w = window.innerWidth;
  const h = window.innerHeight;
  const f = (h / 2) / Math.tan((FOV_DEG * Math.PI) / 180 / 2);

  const near = [];
  const far = [];

  for (const [a, b] of segs) {
    const ca = toCam3(a[0], a[1], a[2]);
    const cb = toCam3(b[0], b[1], b[2]);
    if (ca.z <= 0.1 || cb.z <= 0.1) continue;

    const qa = { x: w / 2 + (f * ca.x) / ca.z, y: h / 2 - (f * ca.y) / ca.z };
    const qb = { x: w / 2 + (f * cb.x) / cb.z, y: h / 2 - (f * cb.y) / cb.z };
    const d = (ca.z + cb.z) / 2;

    (d < 4 ? near : far).push([qa, qb]);
  }

  for (const [list, mul] of [[near, 1], [far, 0.45]]) {
    if (list.length === 0) continue;
    c2d.beginPath();
    for (const [qa, qb] of list) {
      c2d.moveTo(qa.x, qa.y);
      c2d.lineTo(qb.x, qb.y);
    }
    c2d.strokeStyle = `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${alpha * mul})`;
    c2d.lineWidth = 1;
    c2d.stroke();
  }
}

/* ------------------------- 目标 ------------------------- */

function resolveTarget(p, t0) {
  if (!p || !p.hit || !Number.isFinite(p.distance) || !p.obstacleId) return null;

  const s = scene.getCurrent();
  if (!s) return null;

  const baseY = Number.isFinite(p.base) ? p.base : 0;
  const topY = Number.isFinite(p.top) ? p.top : 1.0;

  if (p.kind === 'sign') {
    const sign = (s.signs || []).find((x) => x.id === p.obstacleId);
    if (!sign) return null;
    const t = { kind: 'sign', sign, baseY, topY, dist: p.distance, t0 };
    t.model = modelFor(t);
    return t;
  }

  const obstacle = (s.obstacles || []).find((o) => o.id === p.obstacleId);
  if (!obstacle) return null;

  const t = {
    kind: 'obstacle', id: obstacle.id, rect: obstacle.rect,
    baseY, topY, dist: p.distance, t0
  };
  t.model = modelFor(t);
  return t;
}

function drawTarget(now) {
  if (!target || !target.model) return;

  const dist = Math.max(0.3, Math.min(target.dist, CANE_RANGE));

  const ease = dist / CANE_RANGE;
  const tArrive = (1 - Math.pow(1 - ease, 1 / 2.4)) * RING_MS;
  const since = now - target.t0 - tArrive;

  if (since < 0 || since > OUTLINE_LIFE) return;

  const fadeIn = Math.min(1, since / 90);
  const fadeOut = 1 - Math.max(0, (since - 90) / (OUTLINE_LIFE - 90));
  const alpha = OUTLINE_ALPHA * fadeIn * fadeOut;
  if (alpha <= 0.01) return;

  c2d.save();
  c2d.globalCompositeOperation = 'lighter';
  renderMeshes(target.model.meshes, alpha);
  renderLines(target.model.lines, alpha * 0.8);
  c2d.restore();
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

  drawGroundReveal(R, 1 - t);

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
    const q = projectCam({ x: R * Math.sin(a), y: 0, z: R * Math.cos(a) });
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

    const p0 = projectCam({ x: R * Math.sin(a0), y: 0, z: R * Math.cos(a0) });
    const p1 = projectCam({ x: R * Math.sin(a1), y: 0, z: R * Math.cos(a1) });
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
    const q = projectCam(p);
    if (!q) { drawing = false; continue; }
    if (!drawing) { c2d.moveTo(q.x, q.y); drawing = true; }
    else c2d.lineTo(q.x, q.y);
  }
  c2d.stroke();
}

/* ------------------------- 盲道 ------------------------- */

function drawGroundReveal(R, fade) {
  const s = scene.getCurrent();
  if (!s) return;

  if (tactileCache.id !== s.id) {
    tactileCache = { id: s.id, items: buildTactileItems(s) };
  }

  const limitR = Math.min(R, GROUND_TACTILE_R);
  const near = tactileCache.items.filter(
    (it) => Math.hypot(it.cx - player.x, it.cz - player.z) <= limitR
  );

  const alpha = 0.6 * fade;
  if (near.length && alpha > 0.01) {
    c2d.save();
    c2d.globalCompositeOperation = 'lighter';
    renderMeshes(near.map((it) => it.mesh), alpha, 0.5, 6);
    c2d.restore();
  }

  for (const tile of s.rects || []) {
    if (tile.type !== 'grass') continue;
    drawGrassCells(tile.rect, R, fade);
  }
}

/** 盲道：底板 + 4 条纵向凸棱，按 1 米切段 */
function buildTactileItems(s) {
  const items = [];
  const paths = s.tactilePaths || [];

  for (const path of paths) {
    const pts = path.points || [];
    if (pts.length < 2) continue;

    const width = path.width || 1.2;
    const halfW = width / 2;

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;

      const ux = dx / len;
      const uz = dz / len;
      const px = -uz;
      const pz = ux;

      const segs = Math.max(1, Math.round(len));
      for (let k = 0; k < segs; k++) {
        const t0 = k / segs;
        const t1 = (k + 1) / segs;
        const cx = a.x + dx * (t0 + t1) / 2;
        const cz = a.z + dz * (t0 + t1) / 2;
        const sl = len / segs;

        const v = [
          [cx - ux * sl / 2 + px * halfW, 0.012, cz - uz * sl / 2 + pz * halfW],
          [cx + ux * sl / 2 + px * halfW, 0.012, cz + uz * sl / 2 + pz * halfW],
          [cx + ux * sl / 2 - px * halfW, 0.012, cz + uz * sl / 2 - pz * halfW],
          [cx - ux * sl / 2 - px * halfW, 0.012, cz - uz * sl / 2 - pz * halfW]
        ];

        items.push({
          cx, cz,
          mesh: mesh(v, [[0, 1, 2, 3]], MAT.brick)
        });
      }

      // 四条凸棱
      for (let r = 0; r < 4; r++) {
        const off = -halfW + (r + 0.5) * width / 4;
        const cx = a.x + dx / 2 + px * off;
        const cz = a.z + dz / 2 + pz * off;

        items.push({
          cx, cz,
          mesh: beamMesh(cx, 0.012, cz, ux, uz, len, 0.055, 0.012, MAT.brick)
        });
      }
    }
  }

  return items;
}

function drawGrassCells(rect, R, fade) {
  const [rx, rz, rw, rh] = rect;
  const step = 2;
  const meshes = [];

  for (let x = rx; x < rx + rw; x += step) {
    for (let z = rz; z < rz + rh; z += step) {
      const cx = x + step / 2;
      const cz = z + step / 2;
      const d = Math.hypot(cx - player.x, cz - player.z);
      if (d > R) continue;

      const v = [
        [x, 0.01, z], [x + step, 0.01, z],
        [x + step, 0.01, z + step], [x, 0.01, z + step]
      ];
      meshes.push(mesh(v, [[0, 1, 2, 3]], MAT.foliage));
    }
  }

  if (meshes.length === 0) return;

  c2d.save();
  c2d.globalCompositeOperation = 'lighter';
  renderMeshes(meshes, 0.5 * fade, 0.5, 8);
  c2d.restore();
}

/* ------------------------- 模型 ------------------------- */

function modelFor(t) {
  const key = t.kind === 'sign' ? 'sign:' + t.sign.id : 'obs:' + t.id;
  if (modelCache.has(key)) return modelCache.get(key);

  const m = buildModel(t);
  modelCache.set(key, m);
  return m;
}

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

/* ---- 自行车 ---- */

const WHEEL_R = 0.325;

function bikeModel(cx, cz, yaw) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const P = (x, y, z) => [cx + x * cos + z * sin, y, cz - x * sin + z * cos];

  const meshes = [];
  const lines = [];

  // 轮胎
  for (const zc of [-0.42, 0.42]) {
    const c = P(0, WHEEL_R, zc);
    meshes.push(torusMeshZ(c[0], c[1], c[2], WHEEL_R, 0.028, 16, 5, MAT.tire));

    const hub = P(0, WHEEL_R, zc);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      lines.push([hub, P(0, WHEEL_R + Math.sin(a) * WHEEL_R * 0.92, zc + Math.cos(a) * WHEEL_R * 0.92)]);
    }
  }

  const rHub = P(0, WHEEL_R, -0.42);
  const bracket = P(0, 0.30, -0.02);
  const seatTop = P(0, 0.74, -0.13);
  const headTop = P(0, 0.80, 0.33);
  const fHub = P(0, WHEEL_R, 0.42);

  const tube = (p1, p2, r1, r2) => meshes.push(tubeMesh(p1, p2, r1, r2, 6, MAT.metal));

  tube(rHub, seatTop, 0.014, 0.012);
  tube(rHub, bracket, 0.013, 0.016);
  tube(bracket, seatTop, 0.016, 0.014);
  tube(bracket, headTop, 0.018, 0.015);
  tube(seatTop, headTop, 0.015, 0.014);
  tube(headTop, fHub, 0.016, 0.012);

  tube(P(-0.036, 0.80, 0.33), P(-0.036, WHEEL_R, 0.42), 0.008, 0.007);
  tube(P(0.036, 0.80, 0.33), P(0.036, WHEEL_R, 0.42), 0.008, 0.007);

  tube(P(-0.17, 0.86, 0.36), P(0.17, 0.86, 0.36), 0.012, 0.012);
  tube(P(-0.17, 0.86, 0.36), P(-0.19, 0.84, 0.30), 0.011, 0.011);
  tube(P(0.17, 0.86, 0.36), P(0.19, 0.84, 0.30), 0.011, 0.011);

  const s = P(0, 0.775, -0.11);
  meshes.push(boxMesh(s[0], s[1], s[2], 0.10, 0.035, 0.17, MAT.tire));

  const ring = P(0.06, 0.30, -0.02);
  meshes.push(diskMeshY(ring[0], ring[1], ring[2], 0.09, 14, MAT.metal));

  return { meshes, lines };
}

function bikesModel(x, z, rw, rh) {
  const meshes = [];
  const lines = [];
  const cz = z + rh / 2;

  for (let i = 0; i < 3; i++) {
    const bx = x + (rw * (i + 0.5)) / 3;
    const one = bikeModel(bx, cz, (i - 1) * 0.09);
    meshes.push(...one.meshes);
    lines.push(...one.lines);
  }

  return { meshes, lines };
}

/* ---- 告示牌 ---- */

function signModel(target) {
  const sign = target.sign;
  const [sx, sz] = sign.pos;
  const baseY = target.baseY;
  const topY = target.topY;

  const dir = ((typeof sign.facing === 'number' ? sign.facing : 270) * Math.PI) / 180;
  const nx = Math.cos(dir);
  const eastWest = Math.abs(nx) > 0.5;

  const w = 1.1;
  const h = topY - baseY;
  const cy = (baseY + topY) / 2;

  const meshes = [];

  meshes.push(boxMesh(
    sx, cy, sz,
    eastWest ? 0.05 : w, h, eastWest ? w : 0.05,
    MAT.panel
  ));

  for (const u of [-0.35, 0.35]) {
    const px = sx + (eastWest ? 0 : u);
    const pz = sz + (eastWest ? u : 0);
    meshes.push(tubeMesh([px, 0, pz], [px, baseY, pz], 0.032, 0.028, 8, MAT.post));
    meshes.push(boxMesh(px, 0.02, pz, 0.14, 0.04, 0.14, MAT.post));
  }

  return { meshes, lines: [] };
}

/* ---- 路灯 ---- */

function lampModel(x, z, rw, rh) {
  const cx = x + rw / 2;
  const cz = z + rh / 2;
  const H = 3.4;

  const meshes = [
    boxMesh(cx, 0.05, cz, 0.34, 0.10, 0.34, MAT.post),
    tubeMesh([cx, 0.08, cz], [cx, H, cz], 0.105, 0.07, 10, MAT.metal),
    tubeMesh([cx, H, cz], [cx + 0.62, H + 0.02, cz], 0.05, 0.045, 8, MAT.metal),
    boxMesh(cx + 0.53, H - 0.06, cz, 0.40, 0.14, 0.24, MAT.metal),
    boxMesh(cx + 0.53, H - 0.14, cz, 0.34, 0.02, 0.18, MAT.lamp)
  ];

  return { meshes, lines: [] };
}

/* ---- 垃圾桶 ---- */

function binModel(x, z, rw, rh) {
  const cx = x + rw / 2;
  const cz = z + rh / 2;
  const r = Math.min(rw, rh) * 0.42;
  const H = 0.86;

  const meshes = [
    tubeMesh([cx, 0.04, cz], [cx, H, cz], r, r, 14, MAT.metal),
    torusMeshZ(cx, H, cz, r, 0.02, 14, 4, MAT.metal),
    torusMeshZ(cx, 0.05, cz, r, 0.02, 14, 4, MAT.metal),
    diskMeshY(cx, H + 0.02, cz, r * 1.02, 14, MAT.metal)
  ];

  return { meshes, lines: [] };
}

/* ---- 花坛 ---- */

function planterModel(x, z, rw, rh) {
  const H = 0.48;
  const meshes = [];

  const courses = [
    { y: 0.08, inset: 0.00, h: 0.16 },
    { y: 0.24, inset: 0.03, h: 0.16 },
    { y: 0.40, inset: 0.06, h: 0.14 }
  ];

  for (const c of courses) {
    meshes.push(boxMesh(
      x + rw / 2, c.y, z + rh / 2,
      rw - c.inset * 2, c.h, rh - c.inset * 2, MAT.stone
    ));
  }

  meshes.push(boxMesh(x + rw / 2, H - 0.01, z + rh / 2, rw - 0.2, 0.02, rh - 0.2, MAT.tire));

  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.3;
    const bx = x + rw / 2 + Math.cos(a) * rw * 0.24;
    const bz = z + rh / 2 + Math.sin(a) * rh * 0.24;

    const v = [
      [bx - 0.02, H, bz], [bx + 0.02, H, bz],
      [bx + Math.cos(a) * 0.05 + 0.02, H + 0.38, bz + Math.sin(a) * 0.05],
      [bx + Math.cos(a) * 0.05 - 0.02, H + 0.38, bz + Math.sin(a) * 0.05]
    ];
    meshes.push(mesh(v, [[0, 1, 2, 3]], MAT.foliage));
  }

  return { meshes, lines: [] };
}

/* ---- 教学楼外墙 ---- */

function wallModel(x, z, rw, rh) {
  const H = 3.0;
  const meshes = [];

  meshes.push(boxMesh(x + rw / 2, H / 2, z + rh / 2, rw, H, rh, MAT.concrete));
  meshes.push(boxMesh(x + rw * 0.5, 1.05, z + rh + 0.02, rw * 0.40, 2.1, 0.06, MAT.tire));

  for (const u of [0.16, 0.84]) {
    meshes.push(boxMesh(x + rw * u, 1.55, z + rh + 0.02, rw * 0.16, 0.8, 0.05, MAT.panel));
  }

  meshes.push(boxMesh(x + rw / 2, H + 0.06, z + rh / 2, rw + 0.12, 0.12, rh + 0.12, MAT.stone));

  return { meshes, lines: [] };
}

/* ---- 兜底 ---- */

function boxModel(rect, baseY, topY) {
  const [x, z, rw, rh] = rect;
  return {
    meshes: [boxMesh(x + rw / 2, (baseY + topY) / 2, z + rh / 2, rw, topY - baseY, rh, MAT.stone)],
    lines: []
  };
}

export default { init };
