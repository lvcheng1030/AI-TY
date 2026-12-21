/**
 * 性能采样 + 弱机降级（v10 #6「性能·防失稳」的落地）。
 *
 * 只做观测、不做业务：
 *   · rAF 帧间隔 → FPS（EMA）、慢帧数、最差帧
 *   · PerformanceObserver longtask → 长任务次数/总时长
 *   · performance.memory → JS 堆
 *   · 连续低帧率 → 自动弱机降级（html[data-perf-low="1"]，关掉动画/阴影）
 *
 * 入口：
 *   window.__perf.summary()   →  当前快照（调试/测试用）
 *   window.__perf.reset()     →  清零重新采样
 *   ?perf=1                   →  左下角小浮层（不挡游戏）
 */

const state = {
  started: false,
  startedAt: 0,
  frames: 0,
  fps: 0,          // EMA
  slowFrames: 0,   // > 34ms 的帧数
  worstFrameMs: 0,
  longTasks: 0,
  longTaskMs: 0,
  heapMB: 0,
  weak: false
};

let rafId = 0;
let lastAt = 0;
let overlayEl = null;
let overlayTimer = 0;
let styleAdded = false;

function addStyle(doc) {
  if (styleAdded) return;
  styleAdded = true;
  const st = doc.createElement('style');
  st.id = 'perf-low-style';
  st.textContent =
    'html[data-perf-low="1"] *, html[data-perf-low="1"] *::before, html[data-perf-low="1"] *::after {' +
    ' animation-duration: .001s !important; transition-duration: .001s !important; }' +
    'html[data-perf-low="1"] [style*="text-shadow"] { text-shadow: none !important; }' +
    '#perf-hud { position: fixed; left: 14px; bottom: 12px; z-index: 9998; pointer-events: none;' +
    ' font: 11px/1.5 ui-monospace, Consolas, monospace; color: #9fb0c4; background: rgba(4,7,11,.62);' +
    ' border: 1px solid rgba(255,255,255,.12); border-radius: 6px; padding: 4px 7px; white-space: pre; }';
  (doc.head || doc.documentElement).appendChild(st);
}

function ensureOverlay(doc) {
  if (overlayEl) return overlayEl;
  overlayEl = doc.createElement('div');
  overlayEl.id = 'perf-hud';
  overlayEl.setAttribute('aria-hidden', 'true');
  doc.body.appendChild(overlayEl);
  return overlayEl;
}

function heapMB() {
  try {
    const m = performance.memory;
    if (m && Number.isFinite(m.usedJSHeapSize)) return +(m.usedJSHeapSize / 1048576).toFixed(1);
  } catch (_) {}
  return 0;
}

function snapshot() {
  return {
    fps: Math.round(state.fps),
    frames: state.frames,
    slowFrames: state.slowFrames,
    worstFrameMs: Math.round(state.worstFrameMs * 10) / 10,
    longTasks: state.longTasks,
    longTaskMs: Math.round(state.longTaskMs),
    heapMB: state.heapMB,
    weak: state.weak
  };
}

function refreshOverlay() {
  if (!overlayEl) return;
  const s = snapshot();
  overlayEl.textContent =
    `FPS ${s.fps} · 慢帧 ${s.slowFrames} · 最差 ${s.worstFrameMs}ms\n` +
    `longtask ${s.longTasks} (${s.longTaskMs}ms) · heap ${s.heapMB}MB${s.weak ? ' · 弱机降级' : ''}`;
}

/** 连续低帧率 → 弱机降级（只做一次，不来回抖）。 */
function checkWeak() {
  if (state.weak) return;
  if (state.frames < 90) return;              // 至少采样 ~1.5 秒
  if (state.fps > 0 && state.fps < 45) {
    state.weak = true;
    try {
      if (typeof document !== 'undefined') document.documentElement.dataset.perfLow = '1';
    } catch (_) {}
    console.info('[perf] 帧率偏低（' + Math.round(state.fps) + 'fps），开启弱机降级（关动画/阴影）');
  }
}

export function init(opts = {}) {
  if (state.started) return state.started;
  if (typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') return false;
  state.started = true;
  state.startedAt = (typeof performance !== 'undefined' ? performance.now() : Date.now());

  try { if (document && document.body) addStyle(document); } catch (_) {}

  // —— long task ——
  try {
    if (typeof PerformanceObserver === 'function') {
      const po = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          state.longTasks += 1;
          state.longTaskMs += Number(e.duration) || 0;
        }
      });
      po.observe({ entryTypes: ['longtask'] });
    }
  } catch (_) {}

  // —— rAF 帧间隔采样（独立循环：不改游戏循环） ——
  function frame(now) {
    if (lastAt) {
      const dt = now - lastAt;
      if (dt > 0 && dt < 1000) {
        state.frames += 1;
        const inst = 1000 / dt;
        state.fps = state.fps ? state.fps * 0.9 + inst * 0.1 : inst;
        if (dt > state.worstFrameMs) state.worstFrameMs = dt;
        if (dt > 34) state.slowFrames += 1;
        if (state.frames % 30 === 0) { state.heapMB = heapMB(); checkWeak(); }
      }
    }
    lastAt = now;
    rafId = requestAnimationFrame(frame);
  }
  rafId = requestAnimationFrame(frame);

  if (opts.overlay) {
    try {
      ensureOverlay(document);
      refreshOverlay();
      overlayTimer = setInterval(refreshOverlay, 500);
    } catch (_) {}
  }

  try {
    window.__perf = {
      summary: snapshot,
      reset() {
        state.frames = 0;
        state.fps = 0;
        state.slowFrames = 0;
        state.worstFrameMs = 0;
        state.longTasks = 0;
        state.longTaskMs = 0;
        state.weak = false;
        try { delete document.documentElement.dataset.perfLow; } catch (_) {}
      }
    };
  } catch (_) {}

  return true;
}

export function summary() { return snapshot(); }
export function isWeak() { return state.weak; }
export function stop() {
  if (rafId) { try { cancelAnimationFrame(rafId); } catch (_) {} rafId = 0; }
  if (overlayTimer) { clearInterval(overlayTimer); overlayTimer = 0; }
  state.started = false;
}

export default { init, summary, isWeak, stop };
