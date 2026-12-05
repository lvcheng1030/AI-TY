/**
 * 敲杖声波（视觉回显）
 *
 * 设计原则：**克制**。
 *
 * 这个游戏的立意是"屏幕全黑，只靠耳朵"。所以这里不做地图、不做 HUD，
 * 只做一件事：把你敲的那一杖，画成一圈荡开的光。
 *   - 没打到东西 → 只有一圈淡淡的波，什么信息都不给
 *   - 打到东西   → 波在对应距离和方位停住，浮出一小段弧线轮廓，然后散掉
 *
 * 关键是"少"：透明度压得很低、只画一小段弧、停留不到一秒。
 * 它的作用是让旁观者（评委、同学）看见"你在听什么"，
 * 而不是让玩家多一个可以依赖的雷达。
 *
 * 如果不想要这一层，把 main.js 里的 sonar.init() 注释掉即可，
 * 其余模块不依赖本模块的任何数据。
 */

import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';

/* ------------------------- 参数 ------------------------- */

const RING_MS = 900;          // 单圈波纹从中心扩散到边缘的时长
const MAX_FRACTION = 0.42;    // 最大半径占屏幕短边的比例（越小越克制）
const CANE_RANGE = 8;         // 与 engine 的 CANE_RANGE 一致：8 米对应最外圈
const WAVE_ALPHA = 0.16;      // 波纹本身的透明度上限（很淡）
const OUTLINE_ALPHA = 0.42;   // 轮廓最亮时的透明度
const OUTLINE_LIFE = 620;     // 轮廓出现后消散的时长
const OUTLINE_SPAN = 0.30;    // 轮廓弧长（弧度，约 ±8.6°）—— 只是"一小段"

/* ------------------------- 状态 ------------------------- */

let canvas = null;
let c2d = null;
let dpr = 1;
let inited = false;
let rafId = 0;

/** 正在扩散的波：[{ t0 }] */
let waves = [];

/** 最近一次敲杖结果 */
let probe = null;

/** 最近的敲杖时间，用来决定整层何时收工 */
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
    pointerEvents: 'none',      // 纯装饰，绝不挡点击
    zIndex: '50',
    opacity: '1'
  });

  document.body.appendChild(canvas);
  c2d = canvas.getContext('2d');

  resize();
  window.addEventListener('resize', resize, { passive: true });

  bus.on(EVENTS.CANE_PROBE, (p) => {
    probe = p || null;
    lastAt = performance.now();
    waves = [{ t0: lastAt }];           // 只有一圈：多圈会像雷达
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

/* ------------------------- 动画 ------------------------- */

function requestDraw() {
  if (!rafId) rafId = requestAnimationFrame(loop);
}

function loop() {
  const now = performance.now();
  const alive = now - lastAt < RING_MS + OUTLINE_LIFE + 80;

  draw(now);

  if (alive) {
    rafId = requestAnimationFrame(loop);
  } else {
    rafId = 0;
    waves = [];
    c2d.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
}

/* ------------------------- 绘制 ------------------------- */

function draw(now) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const cx = w / 2;
  const cy = h / 2;
  const rmax = Math.min(w, h) * MAX_FRACTION;

  c2d.clearRect(0, 0, w, h);

  // 1) 波纹
  const aliveWaves = [];
  for (const wave of waves) {
    const t = (now - wave.t0) / RING_MS;
    if (t < 0) { aliveWaves.push(wave); continue; }
    if (t > 1) continue;

    const ease = 1 - Math.pow(1 - t, 2.4);   // 先快后慢，像水波
    const r = rmax * ease;
    const alpha = WAVE_ALPHA * (1 - t);

    if (alpha <= 0.004) continue;

    c2d.beginPath();
    c2d.arc(cx, cy, r, 0, Math.PI * 2);
    c2d.strokeStyle = `rgba(140, 205, 255, ${alpha})`;
    c2d.lineWidth = 1.6;
    c2d.stroke();

    aliveWaves.push(wave);
  }
  waves = aliveWaves;

  // 2) 打到东西时的一小段轮廓
  drawOutline(now, cx, cy, rmax);
}

/**
 * 轮廓：只画"波刚碰到它的那一刻"该看到的东西。
 *
 * 出现的时机由距离决定 —— 波先到近的东西，后到远的东西。
 * 这一点很重要：如果一敲就全部显示，玩家会把它当成雷达；
 * 让它跟着波的节奏出现，才像"听见了"。
 */
function drawOutline(now, cx, cy, rmax) {
  const p = probe;
  if (!p || !p.hit || !Number.isFinite(p.distance)) return;

  const dist = Math.max(0.2, Math.min(p.distance, CANE_RANGE));
  const hitR = (dist / CANE_RANGE) * rmax;

  // 波到达该距离的时刻
  const tArrive = timeAtRadius(hitR, rmax) * RING_MS;
  const since = now - lastAt - tArrive;
  if (since < 0 || since > OUTLINE_LIFE) return;

  // 淡入 120ms，然后淡出
  const fadeIn = Math.min(1, since / 120);
  const fadeOut = 1 - Math.max(0, (since - 120) / (OUTLINE_LIFE - 120));
  const alpha = OUTLINE_ALPHA * fadeIn * fadeOut;
  if (alpha <= 0.01) return;

  // bearing 只有 left / ahead / right（不含正后方，见 test-log T-001）
  const center = p.bearing === 'left' ? -Math.PI / 3
    : p.bearing === 'right' ? Math.PI / 3
      : 0;

  const from = center - OUTLINE_SPAN / 2;
  const to = center + OUTLINE_SPAN / 2;

  c2d.save();

  // 主轮廓
  c2d.beginPath();
  c2d.arc(cx, cy, hitR, from, to);
  c2d.strokeStyle = `rgba(170, 220, 255, ${alpha})`;
  c2d.lineWidth = 1.8;
  c2d.lineCap = 'round';
  c2d.stroke();

  // 里面再描一道更淡的，暗示"它有厚度"而不是一道光
  c2d.beginPath();
  c2d.arc(cx, cy, hitR * 0.965, from + 0.02, to - 0.02);
  c2d.strokeStyle = `rgba(170, 220, 255, ${alpha * 0.35})`;
  c2d.lineWidth = 1;
  c2d.stroke();

  c2d.restore();
}

/** 反解缓动：半径到达 r 时的归一化时间 t */
function timeAtRadius(r, rmax) {
  if (rmax <= 0) return 0;
  const ease = Math.max(0, Math.min(1, r / rmax));
  // ease = 1 - (1-t)^2.4  →  t = 1 - (1-ease)^(1/2.4)
  return 1 - Math.pow(1 - ease, 1 / 2.4);
}

export default { init };
