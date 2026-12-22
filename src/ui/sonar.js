/**
 * 敲杖显像 —— 2D 声波层 + WebGL 实体层
 *
 * 分工：
 *   webgl.js   实体模型与导盲砖（三角网格、光照、雾）—— 画在 z=49
 *   本文件     声波环、经线、扫描感 —— 画在 z=50 的 2D 画布上
 *
 * 玩法（B 方案：显像是一种资源）：
 *   空格 = 普通敲杖，只有声音，屏幕全黑
 *   F    = 显像敲杖，声音一样，消耗 1 点「注意力」（每局 6 点）
 *   F9 / 左下角双击 = 调试用无限注意力
 */

import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as scene from '../world/scene.js';
import * as webgl from './webgl.js';

const BUILD = 'sonar-v8 WebGL';

/* ------------------------- 参数 ------------------------- */

const CAM_HEIGHT = 1.6;
const CAM_PITCH = (12 * Math.PI) / 180;
const FOV_DEG = 62;

let CANE_RANGE = 5.5;   // 天气可改（雾夜/雨夜缩小显像范围）
const RING_MS = 950;
const WAVE_ALPHA = 0.13;

const OUTLINE_ALPHA = 0.95;
const OUTLINE_LIFE = 1000;

const GROUND_TACTILE_R = 3.0;

const HEIGHT_SCALE = 0.35;
const MERIDIAN_ANGLES = [0, Math.PI / 5, -Math.PI / 5];
const MERIDIAN_STEPS = 26;
const MERIDIAN_PHI_MIN = Math.PI / 3;

const ATTENTION_MAX = 6;

/** 随机天气改「能见度」：显像范围按倍率缩放（1 = 默认 5.5 米）。 */
export function setCaneRange(mult) {
  const m = Number(mult);
  CANE_RANGE = Number.isFinite(m) && m > 0 ? 5.5 * m : 5.5;
}

export function getCaneRange() {
  return CANE_RANGE;
}

const DEBUG = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('debug') === '1';

/* ------------------------- 状态 ------------------------- */

let canvas = null;
let c2d = null;
let dpr = 1;
let inited = false;
let rafId = 0;
let webglOk = false;

let wave = null;
let probe = null;
let target = null;
let lastAt = 0;

let attention = ATTENTION_MAX;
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

  try {
    webglOk = webgl.init();
  } catch (err) {
    webglOk = false;
    console.warn('[sonar] WebGL 初始化失败，只保留声波层：', err);
  }

  bus.on(EVENTS.CANE_PROBE, onProbe);
  bus.on(EVENTS.SESSION_START, () => {
    attention = ATTENTION_MAX;
    console.info(`[sonar] 新的一局：注意力 ${attention}/${ATTENTION_MAX}`);
  });
  bus.on(EVENTS.SCENE_LOADED, () => { target = null; });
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
  // 名字故意起得像页脚占位，别在 DOM 里写着"cheat"
  spot.id = 'page-corner';
  spot.setAttribute('aria-hidden', 'true');

  Object.assign(spot.style, {
    position: 'fixed',
    left: '0',
    bottom: '0',
    width: '80px',
    height: '80px',
    opacity: '0',
    zIndex: '9999',
    cursor: 'default',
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

/** 静默切换：不给任何提示，控制台里也不留痕迹 */
function toggleCheat() {
  cheat = !cheat;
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
    if (webglOk) webgl.clear();
  }
}

function draw(now) {
  const w = window.innerWidth;
  const h = window.innerHeight;

  c2d.clearRect(0, 0, w, h);

  if (webglOk) {
    webgl.clear();
    webgl.setCamera(player);
  }

  if (wave) {
    drawGroundReveal(now);
    drawWave(now, w, h);
  }

  drawTarget(now);
}

/* ------------------------- 声波 ------------------------- */

/** 近平面：比这更近的点投影会飞到无穷远 */
const NEAR_Z = 0.35;

/**
 * 玩家相对坐标 (x, y, z) → 相机空间。
 *
 * 关键：眼睛在 1.6 米高、俯 12°，所以地面是 y = 0 的世界坐标，
 * 对应相机空间的 y = -1.6 再俯仰一次。
 * 之前把地面点直接当成相机空间的 y = 0，等于把圆环画在眼平高度上，
 * 投影出来就是屏幕正中间的一条横线。
 */
function toCamPoint(x, y, z) {
  const dy = y - CAM_HEIGHT;
  const cp = Math.cos(CAM_PITCH);
  const sp = Math.sin(CAM_PITCH);
  return {
    x,
    y: dy * cp + z * sp,
    z: -dy * sp + z * cp
  };
}

function projectCam(c) {
  if (c.z <= NEAR_Z) return null;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const f = (h / 2) / Math.tan((FOV_DEG * Math.PI) / 180 / 2);
  return { x: w / 2 + (f * c.x) / c.z, y: h / 2 - (f * c.y) / c.z };
}

/**
 * 把一条二维线段裁到画布内（Liang–Barsky）。
 *
 * 这是"屏幕中间一条蓝横线"的根治手段之一：
 * 地面圆环从相机两侧掠过时，端点会投影到极远的地方，
 * 两个端点都在视口外时直接连线，就会横贯整个屏幕。
 * 裁剪之后，这种线段根本不会落笔。
 */
function clipToScreen(x0, y0, x1, y1, w, h) {
  let t0 = 0;
  let t1 = 1;
  const dx = x1 - x0;
  const dy = y1 - y0;

  const p = [-dx, dx, -dy, dy];
  const q = [x0, w - x0, y0, h - y0];

  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }

  return {
    x0: x0 + t0 * dx,
    y0: y0 + t0 * dy,
    x1: x0 + t1 * dx,
    y1: y0 + t1 * dy
  };
}

/** 投影 + 近平面剔除 + 屏幕裁剪，返回可画的线段 */
function projectPolyline(points, w, h) {
  const segs = [];

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a.z <= NEAR_Z || b.z <= NEAR_Z) continue;

    const qa = projectCam(a);
    const qb = projectCam(b);
    if (!qa || !qb) continue;

    const s = clipToScreen(qa.x, qa.y, qb.x, qb.y, w, h);
    if (s) segs.push(s);
  }

  return segs;
}

function drawWave(now, w, h) {
  const t = (now - wave.t0) / RING_MS;
  if (t < 0 || t > 1) return;

  const ease = 1 - Math.pow(1 - t, 2.4);
  const R = CANE_RANGE * ease;
  if (R < 0.05) return;

  const alpha = WAVE_ALPHA * (1 - t);
  if (alpha <= 0.004) return;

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
      pts.push(toCamPoint(
        rho * Math.sin(theta),
        R * Math.cos(phi) * HEIGHT_SCALE,
        rho * Math.cos(theta)
      ));
    }
    strokeCam(pts, `rgba(150, 210, 255, ${alpha * 0.5})`, 1.1, w, h);
  }

  c2d.restore();
}

function drawGroundRing(R, alpha, w, h, width, glow) {
  const N = 140;

  const pts = [];
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    pts.push(toCamPoint(R * Math.sin(a), 0, R * Math.cos(a)));
  }

  // 按远近分三档：远端（贴着地平线的那一段）几乎不画，
  // 否则椭圆的顶边会在屏幕中间连成一条横线。
  const bands = [[], [], []];
  for (let i = 0; i < N; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (a.z <= NEAR_Z || b.z <= NEAR_Z) continue;

    const qa = projectCam(a);
    const qb = projectCam(b);
    if (!qa || !qb) continue;

    const s = clipToScreen(qa.x, qa.y, qb.x, qb.y, w, h);
    if (!s) continue;

    const zMid = (a.z + b.z) / 2;
    bands[zMid < 1.6 ? 0 : zMid < 3.4 ? 1 : 2].push(s);
  }

  const MUL = [1.0, 0.42, 0.14];

  for (let bi = 0; bi < 3; bi++) {
    const list = bands[bi];
    if (list.length === 0) continue;

    c2d.save();
    c2d.lineCap = 'round';

    c2d.beginPath();
    for (const s of list) {
      c2d.moveTo(s.x0, s.y0);
      c2d.lineTo(s.x1, s.y1);
    }

    if (glow && bi === 0) {
      c2d.shadowColor = 'rgba(110, 195, 255, 0.7)';
      c2d.shadowBlur = 10;
    }

    c2d.strokeStyle = `rgba(160, 215, 255, ${alpha * MUL[bi]})`;
    c2d.lineWidth = width * (bi === 0 ? 1 : 0.8);
    c2d.stroke();
    c2d.restore();
  }

  // 靠近脚下的一段再提一点亮度
  c2d.save();
  c2d.lineCap = 'round';
  c2d.lineWidth = width;
  c2d.strokeStyle = `rgba(195, 232, 255, ${Math.min(0.8, alpha * 2.2)})`;
  c2d.beginPath();

  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2;
    const a1 = ((i + 1) / N) * Math.PI * 2;

    const c0 = toCamPoint(R * Math.sin(a0), 0, R * Math.cos(a0));
    const c1 = toCamPoint(R * Math.sin(a1), 0, R * Math.cos(a1));
    if (c0.z <= NEAR_Z || c1.z <= NEAR_Z) continue;
    if (c0.z > 1.6 && c1.z > 1.6) continue;

    const q0 = projectCam(c0);
    const q1 = projectCam(c1);
    if (!q0 || !q1) continue;

    const s = clipToScreen(q0.x, q0.y, q1.x, q1.y, w, h);
    if (!s) continue;

    c2d.moveTo(s.x0, s.y0);
    c2d.lineTo(s.x1, s.y1);
  }

  c2d.stroke();
  c2d.restore();
}

function strokeCam(points, style, width, w, h) {
  const segs = projectPolyline(points, w, h);
  if (segs.length === 0) return;

  c2d.beginPath();
  for (const s of segs) {
    c2d.moveTo(s.x0, s.y0);
    c2d.lineTo(s.x1, s.y1);
  }

  c2d.strokeStyle = style;
  c2d.lineWidth = width;
  c2d.lineCap = 'round';
  c2d.lineJoin = 'round';
  c2d.stroke();
}

/* ------------------------- 盲道 ------------------------- */

function drawGroundReveal(now) {
  if (!webglOk) return;

  const s = scene.getCurrent();
  if (!s) return;

  const t = (now - wave.t0) / RING_MS;
  if (t < 0 || t > 1) return;

  const parts = webgl.tactileMeshFor(s);
  if (!parts || parts.length === 0) return;

  const fade = 1 - t;
  const alpha = 0.62 * fade;
  if (alpha <= 0.01) return;

  const ease = 1 - Math.pow(1 - t, 2.4);
  const radius = Math.min(CANE_RANGE * ease, GROUND_TACTILE_R);

  for (const part of parts) {
    // 地面（混凝土/草地）照满整圈；盲道砖只在脚边 3 米内亮
    const r = part.ground ? CANE_RANGE * ease : Math.min(CANE_RANGE * ease, GROUND_TACTILE_R);
    webgl.drawMesh(part.mesh, part.color, part.glow, alpha * (part.alphaMul || 1), r);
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
    return { kind: 'sign', sign, baseY, topY, dist: p.distance, t0 };
  }

  const obstacle = (s.obstacles || []).find((o) => o.id === p.obstacleId);
  if (!obstacle) return null;
  return {
    kind: 'obstacle', id: obstacle.id, rect: obstacle.rect,
    baseY, topY, dist: p.distance, t0
  };
}

function drawTarget(now) {
  if (!target || !webglOk) return;

  const dist = Math.max(0.3, Math.min(target.dist, CANE_RANGE));

  const ease = dist / CANE_RANGE;
  const tArrive = (1 - Math.pow(1 - ease, 1 / 2.4)) * RING_MS;
  const since = now - target.t0 - tArrive;

  if (since < 0 || since > OUTLINE_LIFE) return;

  const fadeIn = Math.min(1, since / 90);
  const fadeOut = 1 - Math.max(0, (since - 90) / (OUTLINE_LIFE - 90));
  const alpha = OUTLINE_ALPHA * fadeIn * fadeOut;
  if (alpha <= 0.01) return;

  const parts = webgl.modelFor(target);
  if (!parts || parts.length === 0) return;

  for (const part of parts) {
    webgl.drawMesh(part.mesh, part.color, part.glow, alpha);
  }
}

/** 剩余「注意力」（显像次数）。状态行用它显示：显像 5/6 */
export function getAttention() {
  return { remaining: attention, max: ATTENTION_MAX };
}

export default { init, getAttention };
