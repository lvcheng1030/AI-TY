/**
 * 双模态环境声音显示（辅助层，默认关闭，可独立开关）
 *
 *   Part A —— SubtitleListRenderer
 *     模仿 Minecraft 声音字幕：左下角竖排窄框，最多 8 行，
 *     `< 同学：喧闹` / `汽车：鸣笛 >` / `【盲道】脚步声 >`
 *     同类短时重复由 SoundEventBus 合并刷新 TTL，不刷屏。
 *
 *   Part B —— SoundprintRenderer
 *     模仿战术射击游戏的声纹 HUD：屏幕外围的一圈 360° 方向弧。
 *     每个声源有方向弧、波形包络（WaveformEnvelope）、距离衰减。
 *     盲道脚步：双环 + 菱形刻度 + 「盲道」文字标签（不只靠颜色）；
 *     疑似：虚线弧 + 「疑似」。
 *
 *   AccessibilityLayer
 *     4 个开关：字幕 / 声纹 / 振动 / 音频提示。localStorage 记住选择。
 *     通过键盘快捷键或左下角小面板切换。
 *
 * 这两个渲染层完全可选，关掉时游戏照常运行（纯听觉）。
 */

import * as sounds from '../audio/soundEvents.js';
import * as audio from '../audio/engine.js';

/* ------------------------- 状态 ------------------------- */

let inited = false;
let raf = 0;

const S = {
  subtitles: false,
  soundprint: false,
  vibration: false,
  audioCue: false
};

let cfg = null;
let styleEl = null;
let listEl = null;
let canvas = null;
let ctx = null;
let panelEl = null;
let liveEl = null;

let lastEvents = [];
let lastSig = '';

/* ------------------------- 初始化 ------------------------- */

export async function init() {
  if (inited || typeof document === 'undefined') return;
  inited = true;

  await sounds.loadConfig();
  cfg = sounds.getConfig();

  ensureStyle();
  ensureList();
  ensureCanvas();
  ensurePanel();

  loadPrefs();
  applyAll();

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('resize', resizeCanvas, { passive: true });
  sounds.subscribe(onEvents);

  lastEvents = sounds.getActive();
  startLoop();

  console.info('[soundHud] 双模态声音显示已就绪（默认关闭；V=字幕 B=声纹 N=振动 M=音频提示）');
}

function ensureStyle() {
  if (styleEl) return;
  styleEl = document.createElement('style');
  styleEl.textContent = `
#sound-subtitles {
  position: fixed; left: 18px; bottom: 18px; z-index: 60;
  width: min(340px, 46vw);
  margin: 0; padding: 6px 10px;
  list-style: none;
  background: rgba(0,0,0,.58);
  border: 1px solid rgba(255,255,255,.08);
  border-radius: 6px;
  font: 500 15px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #f2f2f2; letter-spacing: .01em;
  display: none;
  pointer-events: none;
  text-shadow: 0 1px 2px rgba(0,0,0,.9);
}
#sound-subtitles.on { display: block; }
#sound-subtitles li {
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  padding: 1px 2px; transition: opacity .25s linear;
}
#sound-subtitles li.blindpath {
  color: #ffe08a; font-weight: 700;
  border-left: 2px solid rgba(255,214,102,.75);
  padding-left: 6px; margin-left: -2px;
}
#sound-subtitles li.suspected { opacity: .65; font-style: italic; }
#sound-subtitles li.horn { color: #ff8a8a; font-weight: 700; }

#soundprint-canvas {
  position: fixed; inset: 0; z-index: 48;
  width: 100%; height: 100%; pointer-events: none;
  display: none;
}
#soundprint-canvas.on { display: block; }

#sound-a11y-panel {
  position: fixed; right: 14px; top: 14px; z-index: 70;
  display: flex; gap: 10px; align-items: center;
  padding: 5px 10px;
  background: rgba(0,0,0,.45);
  border: 1px solid rgba(255,255,255,.08);
  border-radius: 6px;
  font: 12px/1.4 system-ui, sans-serif;
  color: #b8b8c0;
  pointer-events: auto;
}
#sound-a11y-panel label { display: inline-flex; gap: 4px; align-items: center; cursor: pointer; }
#sound-a11y-panel input { accent-color: #6fb3ff; }
#sound-a11y-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
`;
  document.head.appendChild(styleEl);
}

function ensureList() {
  if (listEl) return;
  listEl = document.createElement('ul');
  listEl.id = 'sound-subtitles';
  listEl.setAttribute('aria-live', 'polite');
  listEl.setAttribute('aria-label', '环境声音字幕');
  document.body.appendChild(listEl);
}

function ensureCanvas() {
  if (canvas) return;
  canvas = document.createElement('canvas');
  canvas.id = 'soundprint-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  ctx = canvas.getContext('2d');
  resizeCanvas();
}

function ensurePanel() {
  if (panelEl) return;
  panelEl = document.createElement('div');
  panelEl.id = 'sound-a11y-panel';
  panelEl.innerHTML =
    '<label><input type="checkbox" data-a11y="subtitles"> 字幕 V</label>' +
    '<label><input type="checkbox" data-a11y="soundprint"> 声纹 B</label>' +
    '<label><input type="checkbox" data-a11y="vibration"> 振动 N</label>' +
    '<label><input type="checkbox" data-a11y="audioCue"> 提示音 M</label>' +
    '<span id="sound-a11y-live" aria-live="polite"></span>';

  panelEl.addEventListener('change', (e) => {
    const cb = e.target.closest('input[data-a11y]');
    if (!cb) return;
    setToggle(cb.dataset.a11y, cb.checked);
  });

  document.body.appendChild(panelEl);
  liveEl = panelEl.querySelector('#sound-a11y-live');

  for (const cb of panelEl.querySelectorAll('input[data-a11y]')) {
    cb.checked = !!S[cb.dataset.a11y];
  }
}

/* ------------------------- 偏好 & 开关 ------------------------- */

function loadPrefs() {
  const d = (cfg.a11y && cfg.a11y.defaults) || {};
  for (const k of Object.keys(S)) {
    S[k] = typeof d[k] === 'boolean' ? d[k] : false;
  }
  try {
    const raw = localStorage.getItem((cfg.a11y && cfg.a11y.storageKey) || 'blindbox.a11y.v1');
    if (raw) {
      const saved = JSON.parse(raw);
      for (const k of Object.keys(S)) if (typeof saved[k] === 'boolean') S[k] = saved[k];
    }
  } catch (_) {}
}

function savePrefs() {
  try {
    localStorage.setItem((cfg.a11y && cfg.a11y.storageKey) || 'blindbox.a11y.v1', JSON.stringify(S));
  } catch (_) {}
}

function applyAll() {
  if (listEl) listEl.classList.toggle('on', !!S.subtitles);
  if (canvas) canvas.classList.toggle('on', !!S.soundprint);
  if (panelEl) {
    for (const cb of panelEl.querySelectorAll('input[data-a11y]')) {
      cb.checked = !!S[cb.dataset.a11y];
    }
  }
  if (S.subtitles) renderSubtitles();
}

export function setToggle(name, on) {
  if (!(name in S)) return;
  S[name] = !!on;
  savePrefs();
  applyAll();

  if (liveEl) liveEl.textContent = name + (on ? ' 开' : ' 关');

  // 音频提示：切换时也给一声
  if (S.audioCue) {
    try { audio.playSfx('hint', { gain: 0.12 }); } catch (_) {}
  }
  console.info('[soundHud] ', name, on ? 'on' : 'off');
}

export function getToggles() { return { ...S }; }

function onKeyDown(e) {
  const keys = (cfg.a11y && cfg.a11y.keys) || { subtitles: 'V', soundprint: 'B', vibration: 'N', audioCue: 'M' };
  const code = e.code || '';
  for (const [name, key] of Object.entries(keys)) {
    const wantCode = key.length === 1 ? 'Key' + key.toUpperCase() : key;
    if (code === wantCode) {
      setToggle(name, !S[name]);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
  }
}

/* ------------------------- 事件 → 辅助提示 ------------------------- */

function onEvents(events) {
  lastEvents = events;

  if (S.vibration && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    const strong = events.find((ev) => ev.priority >= 70);
    if (strong) {
      try { navigator.vibrate(strong.priority >= 80 ? 60 : 25); } catch (_) {}
    }
  }

  if (S.audioCue) {
    const newest = events.reduce((a, b) => (b.timestamp > (a ? a.timestamp : -1) ? b : a), null);
    if (newest && newest.priority >= 60 && Date.now() - (onEvents.lastCue || 0) > 500) {
      onEvents.lastCue = Date.now();
      try { audio.playSfx('hint', { gain: 0.1 }); } catch (_) {}
    }
  }
}

/* ------------------------- 渲染循环 ------------------------- */

function startLoop() {
  if (raf) return;
  const loop = (now) => {
    raf = requestAnimationFrame(loop);

    sounds.tick();

    if (S.subtitles) renderSubtitles();
    if (S.soundprint) renderSoundprint(now);
  };
  raf = requestAnimationFrame(loop);
}

/* ------------------------- Part A · 字幕列表 ------------------------- */

function renderSubtitles() {
  if (!listEl) return;

  const events = sounds.getActive().slice();

  events.sort((a, b) =>
    (b.priority - a.priority) ||
    (sounds.getRemaining(b) - sounds.getRemaining(a)) ||
    (b.intensity - a.intensity)
  );

  const max = (cfg.subtitle && cfg.subtitle.maxRows) || 8;
  const top = events.slice(0, max);

  let html = '';
  for (const ev of top) {
    const rem = sounds.getRemaining(ev);
    const fade = Math.min(1, rem / 450);
    const line = sounds.formatSubtitle(ev);
    const cls = ev.isBlindPathFootstep ? 'blindpath' : (ev.category === 'horn' ? 'horn' : '');
    const susp = ev.subtitleTag ? ' suspected' : '';
    html += `<li class="${cls}${susp}" style="opacity:${fade.toFixed(2)}">${escapeHtml(line)}</li>`;
  }

  if (html !== lastSig) {
    lastSig = html;
    listEl.innerHTML = html;
  }

  listEl.classList.toggle('on', S.subtitles);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ------------------------- Part B · 声纹 HUD ------------------------- */

function resizeCanvas() {
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function nearnessFor(distance) {
  const sp = cfg.soundprint || {};
  const near = sp.nearDistance || 2;
  const far = sp.farDistance || 14;
  if (!Number.isFinite(distance)) return 0.6;
  return Math.max(0.12, Math.min(1, 1 - (distance - near) / Math.max(0.001, far - near)));
}

/** 颜色 + 透明度：把 #rrggbb 变成 rgba() */
function rgba(hex, alpha) {
  const h = String(hex || '#ffffff').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function renderSoundprint(nowMs) {
  if (!ctx) return;

  const w = window.innerWidth;
  const h = window.innerHeight;
  ctx.clearRect(0, 0, w, h);

  const sp = cfg.soundprint || {};
  const maxEvents = sp.maxEvents || 8;
  const events = sounds.getActive();

  if (events.length === 0) {
    drawGuideRing(w, h, 0.06);
    return;
  }

  // —— 方向聚类：同方向（±clusterAngleDeg）的声源合成一组，避免 HUD 过载 ——
  const sorted = events.slice().sort((a, b) => a.directionAngle - b.directionAngle);
  const clusters = [];
  const clusterDeg = sp.clusterAngleDeg || 18;

  for (const ev of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(ev.directionAngle - last.angle) <= clusterDeg) {
      last.items.push(ev);
      last.angle = (last.angle * (last.items.length - 1) + ev.directionAngle) / last.items.length;
      last.priority = Math.max(last.priority, ev.priority);
      last.intensity = Math.max(last.intensity, ev.intensity);
      last.distance = Math.min(last.distance, ev.distance);
    } else {
      clusters.push({
        angle: ev.directionAngle, items: [ev],
        priority: ev.priority, intensity: ev.intensity, distance: ev.distance
      });
    }
  }

  clusters.sort((a, b) => a.priority - b.priority);  // 低优先级先画，高优先级盖上面
  const drawList = clusters.slice(-maxEvents);

  drawGuideRing(w, h, 0.05);
  for (const c of drawList) drawCluster(c, w, h, nowMs);
}

function drawGuideRing(w, h, alpha) {
  const sp = cfg.soundprint || {};
  const R = Math.min(w, h) * (sp.ringRadiusFrac || 0.33);
  ctx.save();
  ctx.strokeStyle = rgba('#ffffff', alpha);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, R, 0, Math.PI * 2);
  ctx.stroke();

  // 12 个小刻度，帮助定位「正前/右/后/左」
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const x1 = w / 2 + Math.sin(a) * (R - 4);
    const y1 = h / 2 - Math.cos(a) * (R - 4);
    const x2 = w / 2 + Math.sin(a) * (R + 4);
    const y2 = h / 2 - Math.cos(a) * (R + 4);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawCluster(cluster, w, h, nowMs) {
  const sp = cfg.soundprint || {};
  const R = Math.min(w, h) * (sp.ringRadiusFrac || 0.33);
  const cx = w / 2;
  const cy = h / 2;

  // 主导事件：优先级最高
  const items = cluster.items.slice().sort((a, b) => b.priority - a.priority);
  const ev = items[0];
  const isBlind = ev.isBlindPathFootstep;
  const color = (sp.colors && sp.colors[ev.category]) || '#ffffff';
  const near = nearnessFor(cluster.distance);
  const fade = Math.min(1, sounds.getRemaining(ev) / 500);

  const theta = (cluster.angle * Math.PI) / 180;
  const spanDeg = (sp.arcSpanDeg || 26) * (0.6 + 0.8 * near) * (isBlind ? 0.7 : 1);
  const span = (spanDeg * Math.PI) / 180;
  const start = theta - span / 2 - Math.PI / 2;   // canvas 的 0 在 +x
  const end = theta + span / 2 - Math.PI / 2;

  const alpha = (0.35 + 0.65 * near) * fade * (0.5 + ev.intensity * 0.5);

  ctx.save();
  ctx.lineCap = 'round';

  // —— 方向弧 ——
  ctx.beginPath();
  ctx.arc(cx, cy, R, start, end);
  // 疑似盲道：虚线弧（颜色之外的第二重编码）
  if (ev.subtitleTag || (ev.confidence != null && ev.confidence < 0.6 && ev.category === 'blindpath')) {
    ctx.setLineDash([6, 7]);
  }
  ctx.strokeStyle = rgba(color, alpha);
  ctx.lineWidth = isBlind ? 5 : 4;
  ctx.stroke();
  ctx.setLineDash([]);

  // 盲道：第二层环 + 菱形刻度（不只靠颜色）
  if (isBlind) {
    ctx.beginPath();
    ctx.arc(cx, cy, R - 9, start, end);
    ctx.strokeStyle = rgba(color, alpha * 0.75);
    ctx.lineWidth = 1.6;
    ctx.stroke();

    const mid = theta - Math.PI / 2;
    for (const da of [-span / 2, 0, span / 2]) {
      const a = mid + da;
      const px = cx + Math.cos(a) * (R - 15);
      const py = cy + Math.sin(a) * (R - 15);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillStyle = rgba(color, alpha);
      ctx.beginPath();
      ctx.moveTo(0, -4.5); ctx.lineTo(4.5, 0); ctx.lineTo(0, 4.5); ctx.lineTo(-4.5, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // —— 波形包络：沿弧线向外的小柱 ——
  const prof = sp.profiles && sp.profiles[ev.waveformProfile];
  const bars = prof ? prof.bars : 10;
  const env = sounds.envelopeFor(ev.waveformProfile, nowMs * 0.002, ev.variantSeed || 1, bars);
  const ampMax = (isBlind ? 24 : 18) * near * (0.45 + ev.intensity * 0.75);

  for (let i = 0; i < bars; i++) {
    const u = bars === 1 ? 0.5 : i / (bars - 1);
    const a = start + span * u;
    const amp = env[i] * ampMax * fade;
    if (amp < 0.5) continue;
    const x1 = cx + Math.cos(a) * R;
    const y1 = cy + Math.sin(a) * R;
    const x2 = cx + Math.cos(a) * (R + amp);
    const y2 = cy + Math.sin(a) * (R + amp);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = rgba(color, alpha * 0.9);
    ctx.lineWidth = (prof ? prof.width : 0.7) * (isBlind ? 2.2 : 1.6);
    ctx.stroke();
  }

  // —— 标签（盲道要独立文字标签）——
  const labelAngle = theta - Math.PI / 2;
  const lx = cx + Math.cos(labelAngle) * (R + 30);
  const ly = cy + Math.sin(labelAngle) * (R + 30);
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = rgba(color, Math.min(1, alpha * 1.2));

  const label = isBlind ? (ev.subtitleTag ? '盲道 · 疑似' : '盲道') : (ev.category === 'horn' ? '鸣笛' : '');
  if (label) ctx.fillText(label, lx, ly);

  ctx.restore();
}

export default { init, setToggle, getToggles };
