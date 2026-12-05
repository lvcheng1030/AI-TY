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
const FOV_DEG = 62;

const CANE_RANGE = 8;
const RING_MS = 950;
const WAVE_ALPHA = 0.13;

const OUTLINE_ALPHA = 0.95;
const OUTLINE_LIFE = 1000;

const GROUND_TACTILE_R = 4.2;

const HEIGHT_SCALE = 0.35;
const MERIDIAN_ANGLES = [0, Math.PI / 5, -Math.PI / 5];
const MERIDIAN_STEPS = 26;
const MERIDIAN_PHI_MIN = Math.PI / 3;

const ATTENTION_MAX = 6;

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

function projectCam(c) {
  if (c.z <= 0.1) return null;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const f = (h / 2) / Math.tan((FOV_DEG * Math.PI) / 180 / 2);
  return { x: w / 2 + (f * c.x) / c.z, y: h / 2 - (f * c.y) / c.z };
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

function drawGroundReveal(now) {
  if (!webglOk) return;

  const s = scene.getCurrent();
  if (!s) return;

  const t = (now - wave.t0) / RING_MS;
  if (t < 0 || t > 1) return;

  const mesh = webgl.tactileMeshFor(s);
  if (!mesh) return;

  const fade = 1 - t;
  const alpha = 0.55 * fade;
  if (alpha <= 0.01) return;

  const ease = 1 - Math.pow(1 - t, 2.4);
  const radius = Math.min(CANE_RANGE * ease, GROUND_TACTILE_R);

  webgl.drawMesh('tactile', mesh, [0.55, 0.48, 0.34], 0.2, alpha, radius);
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

  const model = webgl.modelFor(target);
  if (model) {
    webgl.drawMesh('m:' + (target.id || target.sign.id), model.mesh, model.color, model.glow, alpha);
  }

  const glow = webgl.lampGlowFor(target);
  if (glow) {
    webgl.drawMesh('g:' + target.id, glow.mesh, glow.color, glow.glow, alpha * 1.2);
  }
}

export default { init };
