/**
 * T1 · 音频素材探查与兜底合成
 *
 * 负责人：T1
 *
 * 设计原则：【缺素材不能表现为"没声音"】。
 *
 * 游园会现场可能只带了部分素材，甚至完全没带音频文件。
 * 若缺文件就静音，玩家会以为设备坏了 —— 而现场无法排查。
 * 所以本模块在缺少素材时【合成】替代音：
 *
 *   - 三种路面的脚步声：全部现场合成，保证音色差异稳定可辨
 *   - 敲击声：由 engine.js 合成
 *   - 环境声与音效：优先用真实素材，缺失时报告缺哪些并合成兜底
 *
 * 于是"有没有素材"只影响音色丰富度，不影响游戏能否玩。
 */

import { SURFACES } from '../core/contracts.js';

/** 已加载的素材：name -> AudioBuffer */
const buffers = new Map();
/** 找不到的素材名 */
const missingSet = new Set();

/** 各路面脚步的合成参数：盲道最脆、水泥中等、草地最闷 */
const STEP_PROFILE = {
  [SURFACES.TACTILE]:  { freq: 2100, decay: 1100, noise: 0.30, body: 0.55, dur: 0.055 },
  // 圆点提示砖：比条形砖更碎、更密，像脚底压过一排凸点 —— 两下短促的「嗒嗒」
  [SURFACES.TACTILE_TURN]: { freq: 2800, decay: 1500, noise: 0.50, body: 0.42, dur: 0.085, taps: 2, tapGap: 0.026 },
  [SURFACES.CONCRETE]: { freq: 900,  decay: 680,  noise: 0.45, body: 0.60, dur: 0.085 },
  [SURFACES.GRASS]:    { freq: 420,  decay: 360,  noise: 0.70, body: 0.25, dur: 0.130 }
};

/** 素材清单（相对 assets/）。有则用，无则合成兜底。 */
export const MANIFEST = Object.freeze({
  amb: ['traffic_low', 'crowd', 'wind', 'bike_bell', 'spring_drip'],
  sfx: ['blocked', 'success', 'hint', 'hall_echo', 'pine_hollow', 'meian_beats',
        'meian_last_beat', 'crossing_green', 'record_click']
});

const BASE = './assets';
const MP3_EXT = '.mp3';
const WAV_EXT = '.wav';

/**
 * 第三关新音效（assets/_audio_src/make_sfx.py 合成）是 WAV；
 * 原有素材保持 mp3 不动。名字不在表里时仍按 .mp3 找。
 */
const WAV_NAMES = new Set([
  'spring_drip', 'hall_echo', 'pine_hollow', 'meian_beats',
  'meian_last_beat', 'crossing_green', 'record_click'
]);

/** 一个名字的候选地址：先按约定扩展名，再兜底另一种（mp3 ⇄ wav 都兼容）。 */
function audioUrls(dir, name) {
  const primary = WAV_NAMES.has(name) ? WAV_EXT : MP3_EXT;
  const fallback = primary === WAV_EXT ? MP3_EXT : WAV_EXT;
  return [`${BASE}/${dir}/${name}${primary}`, `${BASE}/${dir}/${name}${fallback}`];
}

/**
 * 阅览室里的一次性环境声：翻书、写字。
 * 和脚步声一样现场合成 —— 不增加素材文件，也不依赖网络。
 */
const SYNTH_AMBIENT = new Set(['page_turn_a', 'page_turn_b', 'writing_a', 'writing_b']);

/* ------------------------- 加载 ------------------------- */

/**
 * 预加载素材。缺失的记录下来，绝不抛错。
 * @param {AudioContext} ctx
 * @returns {Promise<{loaded:string[], missing:string[]}>}
 */
export async function preload(ctx) {
  if (!ctx) return { loaded: [], missing: [] };

  const tasks = [];
  for (const [dir, names] of Object.entries(MANIFEST)) {
    for (const name of names) tasks.push(loadOne(ctx, dir, name));
  }
  const results = await Promise.all(tasks);

  const loaded = results.filter(r => r.ok).map(r => r.name);
  const failed = results.filter(r => !r.ok).map(r => r.name);

  if (failed.length > 0) {
    console.info(`[T1] ${failed.length} 个素材缺失，使用合成音兜底：${failed.join(', ')}`);
  }
  return { loaded, missing: failed };
}

async function loadOne(ctx, dir, name) {
  // .wav 与 .mp3 都试：约定扩展名优先，失败（404 或解码失败）再换另一种。
  for (const url of audioUrls(dir, name)) {
    try {
      const res = await fetch(url, { cache: 'force-cache' });
      if (!res.ok) continue;
      const arr = await res.arrayBuffer();
      const buf = await decode(ctx, arr);
      if (!buf) continue;
      buffers.set(name, buf);
      missingSet.delete(name);
      return { ok: true, name };
    } catch (_) {
      // 这个地址不可用，换下一种扩展名再试
    }
  }
  missingSet.add(name);
  return { ok: false, name };
}

/**
 * 解码音频，只走一条路径。
 *
 * 关键：不能同时挂回调与 Promise。两者都会触发，
 * 而 Promise 形式的 decodeAudioData 在回调被调用后可能不再落定，
 * 导致 await 永久挂起（实测踩到：缓冲已生成，Promise 却不返回）。
 * 所以先探测返回值是不是 Promise，再二选一。
 */
function decode(audioCtx, arrayBuffer) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (buf) => { if (!settled) { settled = true; resolve(buf || null); } };

    try {
      const maybePromise = audioCtx.decodeAudioData(
        arrayBuffer,
        (buf) => done(buf),                    // 回调形式（旧版 Safari）
        () => done(null)
      );
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(done, () => done(null));
      }
    } catch (_) {
      done(null);
    }
  });
}

/* ------------------------- 查询 ------------------------- */

/** 取一个已加载的素材；没有则返回 null，调用方自行兜底 */
export function getBuffer(ctx, name) {
  if (!ctx) return null;
  if (buffers.has(name)) return buffers.get(name);

  // 翻书 / 写字：现场合成，第一次用到时生成并缓存
  if (SYNTH_AMBIENT.has(name)) {
    const buf = synthAmbient(ctx, name);
    buffers.set(name, buf);
    return buf;
  }

  return null;
}

/** 是否已加载某素材 */
export function has(name) {
  return buffers.has(name);
}

/** 还缺哪些素材 */
export function missingList() {
  return Array.from(missingSet);
}

/** 已加载的素材名（不含内部合成缓冲） */
export function loadedList() {
  return Array.from(buffers.keys()).filter(k => !k.startsWith('__') && !SYNTH_AMBIENT.has(k));
}

/**
 * 素材总览。供调试与现场排查：一眼看出哪些有、哪些没有。
 */
export function scan() {
  const out = { amb: [], foot: {}, sfx: [] };
  for (const name of MANIFEST.amb) out.amb.push({ name, loaded: has(name) });
  for (const name of MANIFEST.sfx) out.sfx.push({ name, loaded: has(name) });
  for (const name of SYNTH_AMBIENT) out.amb.push({ name, loaded: true, synthesized: true });
  for (const s of Object.values(SURFACES)) out.foot[s] = 'synthesized';
  return out;
}

/* ------------------------- 脚步（保证非 null） ------------------------- */

/**
 * 取脚步音频。**始终返回有效 AudioBuffer** —— 全部现场合成。
 *
 * 各种路面的差异是作品的核心信息之一（踩到盲道、踩到拐角提示砖都要能听出来），
 * 所以这一步不能依赖外部素材，否则一旦缺文件整个机制就失效。
 *
 * 条形引导砖 = 一声清脆的「嗒」；圆点提示砖 = 两声更短促的「嗒嗒」。
 * 这个区分模拟的是脚底压过不同凸起（条 vs 圆点）的触感差异。
 *
 * @param {AudioContext} ctx
 * @param {string} surface 取自 SURFACES
 */
export function getFootstepBuffer(ctx, surface) {
  if (!ctx) return null;

  const key = '__step_' + surface;
  if (buffers.has(key)) return buffers.get(key);

  const p = STEP_PROFILE[surface] || STEP_PROFILE[SURFACES.CONCRETE];
  const len = Math.max(1, Math.floor(ctx.sampleRate * p.dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);

  for (let i = 0; i < len; i++) {
    const t = i / ctx.sampleRate;
    const env = Math.exp(-t * p.decay);
    const noise = (Math.random() * 2 - 1) * p.noise;

    // taps > 1：同一只脚落在一排凸点上，压出几声连续的「嗒」
    const taps = p.taps || 1;
    const tapGap = p.tapGap || 0;
    let body = 0;
    for (let k = 0; k < taps; k++) {
      const tk = t - k * tapGap;
      if (tk < 0) continue;
      body += Math.sin(2 * Math.PI * p.freq * tk) *
              Math.exp(-tk * p.decay) *
              (k === 0 ? 1 : 0.7);
    }

    d[i] = noise * env + body * p.body;
  }

  buffers.set(key, buf);
  return buf;
}

/**
 * 合成一次性的阅览室环境声（翻书 / 写字）。
 *
 * 没有对应 mp3 素材 —— 和脚步声一样由浏览器现场生成，
 * 第一次用到时合成并缓存。参数只影响听感，不影响玩法机制。
 *
 * @param {AudioContext} ctx
 * @param {'page_turn_a'|'page_turn_b'|'writing_a'|'writing_b'} name
 * @returns {AudioBuffer}
 */
function synthAmbient(ctx, name) {
  const sr = ctx.sampleRate;
  const variant = name.endsWith('_b') ? 1 : 0;
  const isPage = name.startsWith('page_turn');
  const dur = isPage ? (variant ? 0.62 : 0.52) : (variant ? 1.85 : 1.55);
  const len = Math.max(1, Math.floor(sr * dur));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);

  // 纸面摩擦：白噪声削成一条偏高频的窄带
  const hpHz = isPage ? 1100 : 1700;
  const lpHz = isPage ? 6200 : 4800;
  const hpA = 1 / (1 + (2 * Math.PI * hpHz) / sr);
  const lpB = 1 - Math.exp((-2 * Math.PI * lpHz) / sr);

  let hpOut = 0;
  let hpPrevIn = 0;
  let lpOut = 0;

  // 写字：先排出每一笔的起止，笔与笔之间留一点停顿
  const strokes = [];
  if (!isPage) {
    let t0 = 0.06 + Math.random() * 0.05;
    while (t0 < dur - 0.15) {
      const sl = 0.09 + Math.random() * 0.16;
      strokes.push([t0, Math.min(dur, t0 + sl)]);
      t0 += sl + 0.035 + Math.random() * 0.08;
    }
  }

  let peak = 1e-6;

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const u = t / dur;

    const x = Math.random() * 2 - 1;
    const hp = hpA * (hpOut + x - hpPrevIn);
    hpOut = hp;
    hpPrevIn = x;
    lpOut += lpB * (hp - lpOut);
    let y = lpOut;

    if (isPage) {
      // 翻书：一下掀起、一下落下，纸页边缘还带一点抖动
      const lift = Math.exp(-Math.pow((u - 0.28) / 0.20, 2));
      const drop = 0.7 * Math.exp(-Math.pow((u - 0.66) / 0.18, 2));
      const flutter = 0.78 + 0.22 * Math.sin(2 * Math.PI * (31 + 9 * variant) * t + variant);
      const fadeIn = Math.min(1, t / 0.02);
      const fadeOut = Math.min(1, (dur - t) / 0.05);
      y *= (lift + drop) * flutter * fadeIn * fadeOut;
    } else {
      // 写字：一笔一笔的沙沙声
      let env = 0;
      for (let s = 0; s < strokes.length; s++) {
        const a = strokes[s][0];
        const b = strokes[s][1];
        if (t >= a && t < b) {
          const k = (t - a) / (b - a);
          env = Math.pow(Math.sin(Math.PI * k), 0.55);
          break;
        }
      }
      const scratch = 0.75 + 0.25 * Math.sin(2 * Math.PI * 42 * t + variant);
      y *= env * scratch;
    }

    d[i] = y;
    const ay = Math.abs(y);
    if (ay > peak) peak = ay;
  }

  // 统一响度，距离由定位器的 inverse 模型和 gain 决定
  const norm = 0.45 / peak;
  for (let i = 0; i < len; i++) d[i] *= norm;

  return buf;
}

/** 取音效；缺失返回 null，调用方退化为合成提示音 */
export function getSfxBuffer(ctx, name) {
  return buffers.get(name) || null;
}

/**
 * 路面变化钩子。
 * 目前无状态可维护（脚步缓冲按需合成并缓存）；保留此接口是为了
 * 以后接入真实素材时能在这里做交叉淡入。
 */
export function onSurfaceChanged(ctx, type) {
  if (!ctx) return;
  getFootstepBuffer(ctx, type);   // 预热，避免第一次踩上去时卡顿
}

export default {
  preload, getBuffer, getFootstepBuffer, getSfxBuffer,
  onSurfaceChanged, scan, has, missingList, loadedList, MANIFEST
};
