/**
 * Part B · 声纹包络（Waveform Envelope）。
 *
 * 不同声源用不同包络形状表达，而不是只靠颜色：
 *   spike         汽车喇叭：高振幅尖峰 / 中间长条爆发
 *   cloud         同学喧闹：宽而密集的低中振幅波纹云
 *   pulse         普通脚步：短促低矮脉冲
 *   tactile_spike 盲道脚步：尖锐高频瞬态脉冲 + 规律刻点
 *   tactile_tap   拐杖敲击：单尖峰 + 小回波
 *
 * 纯函数、可复现（种子来自 eventId），无 DOM/音频依赖。
 */

function hashString(str) {
  let h = 2166136261 >>> 0;
  const s = String(str ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function bump(t, center, width) {
  const d = (t - center) / width;
  return Math.exp(-d * d);
}

export class WaveformEnvelope {
  /**
   * @param {Object} [options]
   * @param {string} [options.profile] spike|cloud|pulse|tactile_spike|tactile_tap
   * @param {number} [options.samples]
   * @param {number} [options.amplitude] 0~1
   * @param {number} [options.intensity] 0~1
   * @param {string} [options.seed]
   */
  constructor(options = {}) {
    this.profile = String(options.profile || 'pulse');
    this.samples = Math.max(4, Math.min(128, Math.round(Number(options.samples) || 24)));
    this.amplitude = clamp01(options.amplitude === undefined ? 0.5 : options.amplitude);
    this.intensity = clamp01(options.intensity === undefined ? 0.6 : options.intensity);
    this.seed = String(options.seed || '');
  }

  /**
   * @returns {number[]} 归一化包络（长度 = samples，0~1）
   */
  build() {
    const n = this.samples;
    const rnd = mulberry32(hashString(this.seed) ^ hashString(this.profile));
    const gain = this.amplitude * (0.55 + 0.45 * this.intensity);
    const vals = new Array(n).fill(0);

    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1);
      let v = 0;
      switch (this.profile) {
        case 'spike': {
          const burst = bump(t, 0.5, 0.13);
          const alternate = i % 2 === 0 ? 1 : 0.32;
          v = 0.06 + 0.94 * burst * alternate;
          break;
        }
        case 'cloud': {
          const raw = 0.18 + 0.32 * rnd();
          const prev = i === 0 ? raw : vals[i - 1] / Math.max(gain, 1e-6);
          v = 0.55 * raw + 0.45 * Math.min(1, prev);
          break;
        }
        case 'tactile_spike': {
          const centers = [0.16, 0.5, 0.84];
          const spike = Math.max(...centers.map((c) => bump(t, c, 0.03)));
          v = 0.03
            + 0.97 * spike
            + (i % 3 === 0 ? 0.07 : 0);
          break;
        }
        case 'tactile_tap': {
          v = 0.03 + 0.97 * bump(t, 0.5, 0.022) + 0.22 * bump(t, 0.72, 0.03);
          break;
        }
        case 'pulse':
        default: {
          v = 0.04 + 0.58 * bump(t, 0.22, 0.045) + 0.48 * bump(t, 0.68, 0.045);
          break;
        }
      }
      vals[i] = clamp01(v * gain);
    }
    return vals;
  }

  /**
   * 包络 → SVG 折线路径（以基线为 y=0，向上为负 y，x 居中）。
   * @param {{width?:number, height?:number}} [options]
   */
  toPath(options = {}) {
    const width = Number.isFinite(options.width) ? options.width : 9;
    const height = Number.isFinite(options.height) ? options.height : 3.6;
    const vals = this.build();
    const n = vals.length;
    return vals.map((v, i) => {
      const x = (i / Math.max(1, n - 1) - 0.5) * width;
      const y = -v * height;
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`;
    }).join(' ');
  }
}

export default WaveformEnvelope;
