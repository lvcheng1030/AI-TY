/**
 * 随机听觉环境：每一局开场随机一种「夜况」——晴夜 / 雾夜 / 雨夜 / 风夜。
 *
 * 只改「听觉与能见度」，不改玩法流程、不扣分：
 *   · 雾夜：显像范围 5.5m → 3.4m（看不清远处，得靠听）
 *   · 雨夜：叠加一层合成的雨声（会盖住一部分细响）；显像 4.5m
 *   · 风夜：叠加一层合成的风声（阵风 LFO）；显像不变
 *   · 晴夜：基准，无叠加
 *
 * 状态展示：游戏状态行标题后缀（`夜路 · 雾夜`）、结算页「本局天气」一行。
 * 调试：`?weather=fog|rain|wind|clear` 可强制本局天气（演示/测试用）。
 * 只在主关卡（dorm_to_teach）生效；盲文阅览室 / 隐藏关恢复默认。
 */
import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as sonar from '../ui/sonar.js';
import * as audio from '../audio/engine.js';
import * as a11y from '../ui/a11y.js';

const BASE_RANGE = 5.5;

export const WEATHERS = [
  {
    id: 'clear', name: '晴夜', icon: '✦', range: 1.0, weight: 30,
    desc: '无风无雨，最适合听声辨位。'
  },
  {
    id: 'fog', name: '雾夜', icon: '≡', range: 0.62, weight: 22,
    desc: '雾很大 —— 显像只照得到 3.4 米。'
  },
  {
    id: 'rain', name: '雨夜', icon: '☂', range: 0.82, weight: 24,
    desc: '下着雨 —— 雨声会盖住一部分细响，显像 4.5 米。'
  },
  {
    id: 'wind', name: '风夜', icon: '〰', range: 1.0, weight: 24,
    desc: '风在耳边响 —— 风声会干扰方向感。'
  }
];

let inited = false;
let current = null;        // 本局天气对象（只在主关卡时非空）
let lastId = '';
let synth = null;          // { stop() } 叠加的雨/风声

const FORCE = (() => {
  try {
    const q = new URLSearchParams(location.search).get('weather');
    return q && WEATHERS.some((w) => w.id === q) ? q : '';
  } catch (_) {
    return '';
  }
})();

function byId(id) {
  return WEATHERS.find((w) => w.id === id) || null;
}

function pick() {
  if (FORCE) return byId(FORCE);
  const pool = WEATHERS.filter((w) => w.id !== lastId);
  const total = pool.reduce((n, w) => n + w.weight, 0);
  let r = Math.random() * total;
  for (const w of pool) {
    r -= w.weight;
    if (r <= 0) return w;
  }
  return pool[pool.length - 1] || WEATHERS[0];
}

/* ------------------------- 叠加声层（雨 / 风） ------------------------- */

function stopSynth() {
  if (!synth) return;
  try { synth.stop(); } catch (_) {}
  synth = null;
}

/** 2 秒白噪声 → 滤波 → 增益。雨=带通嘶声；风=低通 + 慢 LFO 阵风。 */
function startSynth(id) {
  stopSynth();
  if (id !== 'rain' && id !== 'wind') return;

  let ctx = null;
  try { ctx = audio.getContext && audio.getContext(); } catch (_) {}
  if (!ctx || typeof ctx.createBuffer !== 'function') return;

  try {
    const sr = ctx.sampleRate || 48000;
    const len = Math.floor(sr * 2);
    const buf = ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const filt = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const extra = [];

    if (id === 'rain') {
      filt.type = 'bandpass';
      filt.frequency.value = 1300;
      filt.Q.value = 0.55;
      gain.gain.value = 0.05;
    } else {
      filt.type = 'lowpass';
      filt.frequency.value = 360;
      filt.Q.value = 0.9;
      gain.gain.value = 0.07;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.13;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.035;
      lfo.connect(lfoGain).connect(gain.gain);
      lfo.start();
      extra.push(lfo);
    }

    src.connect(filt);
    filt.connect(gain);
    gain.connect(ctx.destination);
    src.start();
    extra.push(src);

    synth = {
      stop() {
        for (const n of extra) { try { n.stop(); } catch (_) {} }
      }
    };
  } catch (err) {
    console.warn('[weather] 叠加声层启动失败：', err && err.message);
  }
}

/* ------------------------- 应用 / 复位 ------------------------- */

function applyWeather(w) {
  current = w;
  lastId = w.id;
  try { sonar.setCaneRange(w.range); } catch (_) {}
  try { document.documentElement.dataset.weather = w.id; } catch (_) {}
  startSynth(w.id);
  try {
    if (w.id !== 'clear') {
      a11y.announce(`今晚是${w.name}。${w.desc}`, { urgent: false });
    }
  } catch (_) {}
}

function resetWeather() {
  current = null;
  stopSynth();
  try { sonar.setCaneRange(1); } catch (_) {}
  try { document.documentElement.dataset.weather = 'clear'; } catch (_) {}
}

export function init() {
  if (inited || typeof window === 'undefined') return false;
  inited = true;

  bus.on(EVENTS.SESSION_START, (p) => {
    const sid = (p && p.sceneId) || null;
    if (sid === 'dorm_to_teach') applyWeather(pick());
    else resetWeather();
  });
  bus.on(EVENTS.SCENE_LOADED, (p) => {
    const sid = (p && p.sceneId) || null;
    if (sid && sid !== 'dorm_to_teach') resetWeather();
  });

  try {
    window.__weather = {
      list: WEATHERS,
      current: () => (current ? { ...current } : null),
      force: (id) => { const w = byId(id); if (w) applyWeather(w); return w ? w.id : null; }
    };
  } catch (_) {}
  return true;
}

/** 当前天气（没有则 null） */
export function getCurrent() {
  return current;
}

/** 状态行后缀，如「 · 雾夜」；无天气返回 '' */
export function label() {
  return current ? ` · ${current.name}` : '';
}

/** 结算行文案，如「雾夜 · 显像 3.4 米」 */
export function summary() {
  if (!current) return '';
  const range = (BASE_RANGE * current.range).toFixed(1).replace(/\.0$/, '');
  if (current.id === 'clear') return '晴夜';
  return `${current.name} · 显像 ${range} 米`;
}

export default { init, getCurrent, label, summary, WEATHERS };
