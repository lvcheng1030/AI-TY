/**
 * 盲道脚步声分类器 —— 区分「导盲砖 / 凸点盲道」与普通水泥、砖面、草地脚步。
 *
 * 原则（防止把普通脚步误报成盲道，比反过来更严重）：
 *   - 路面信息已知时以路面为准：tactile → 盲道；其它已知路面 → 普通脚步。
 *   - 路面未知时才看音频特征打分（短促高频瞬态、敲击感、节奏稳定、反射脆）。
 *   - 路面未知时，无论音频证据多强都只判「疑似」，不判确认 ——
 *     "不确定时明确说疑似"是需求硬性要求。
 *   - 阈值、权重全部来自 sound_map.yaml 的 classifier 段。
 */

const KNOWN_NORMAL_SURFACES = new Set([
  'concrete', 'brick', 'pavement', 'tile', 'asphalt', 'grass', 'soil', 'dirt'
]);

export class BlindPathClassifier {
  /**
   * @param {Object} [config] sound_map.yaml 的 classifier 段
   */
  constructor(config = {}) {
    this.config = config || {};
    this.suspectThreshold = Number.isFinite(config.suspectThreshold) ? config.suspectThreshold : 0.55;
    this.confirmThreshold = Number.isFinite(config.confirmThreshold) ? config.confirmThreshold : 0.80;
    const w = config.weights || {};
    this.weights = {
      transientSharp: Number.isFinite(w.transientSharp) ? w.transientSharp : 0.30,
      frequencyHigh: Number.isFinite(w.frequencyHigh) ? w.frequencyHigh : 0.25,
      clickiness: Number.isFinite(w.clickiness) ? w.clickiness : 0.20,
      rhythmStability: Number.isFinite(w.rhythmStability) ? w.rhythmStability : 0.15,
      reflectionCrisp: Number.isFinite(w.reflectionCrisp) ? w.reflectionCrisp : 0.10
    };
    this.tactileConfidence = Number.isFinite(config.tactileConfidence) ? config.tactileConfidence : 0.96;
    this.tactileCaneConfidence = Number.isFinite(config.tactileCaneConfidence)
      ? config.tactileCaneConfidence : 0.98;
    this.nonTactileConfidence = Number.isFinite(config.nonTactileConfidence)
      ? config.nonTactileConfidence : 0.03;
  }

  /**
   * @param {Object} [features]
   * @param {string} [features.surfaceType]    'tactile' | 'concrete' | ... | 'unknown'
   * @param {string} [features.transientType]  'sharp' | 'burst' | 'soft' | 'sustained'
   * @param {string} [features.frequencyBand]  'high' | 'mid' | 'low' | 'broad'
   * @param {number} [features.clickiness]     0~1 敲击感
   * @param {number} [features.rhythmStability] 0~1 节奏稳定度
   * @param {string} [features.reflection]     'crisp' | 'dull' | 'bright'
   * @param {boolean} [features.isCaneTap]     是否拐杖敲击
   * @returns {{isBlindPathFootstep:boolean, blindPathStatus:'confirmed'|'suspected'|'normal', confidence:number, reasons:string[]}}
   */
  classify(features = {}) {
    const surface = String(features.surfaceType || 'unknown').toLowerCase();
    const isCaneTap = Boolean(features.isCaneTap);
    const reasons = [`surface:${surface}`];

    // 1) 路面已知：直接按路面判定，不靠音频猜
    //   tactile_turn = 盲道拐角的圆点提示砖，同样确定是盲道，只是纹理不同
    if (surface === 'tactile' || surface === 'tactile_turn') {
      return {
        isBlindPathFootstep: true,
        blindPathStatus: 'confirmed',
        confidence: isCaneTap ? this.tactileCaneConfidence : this.tactileConfidence,
        reasons: [isCaneTap ? `surface:${surface}+cane` : `surface:${surface}`]
      };
    }
    if (KNOWN_NORMAL_SURFACES.has(surface)) {
      return {
        isBlindPathFootstep: false,
        blindPathStatus: 'normal',
        confidence: this.nonTactileConfidence,
        reasons
      };
    }

    // 2) 路面未知：音频特征打分
    let score = 0;
    if (String(features.transientType || '').toLowerCase() === 'sharp') {
      score += this.weights.transientSharp;
      reasons.push('transient:sharp');
    }
    if (String(features.frequencyBand || '').toLowerCase() === 'high') {
      score += this.weights.frequencyHigh;
      reasons.push('band:high');
    }
    const clickiness = clamp01(features.clickiness);
    if (clickiness > 0) {
      score += this.weights.clickiness * clickiness;
      reasons.push('clickiness:' + clickiness.toFixed(2));
    }
    const rhythm = clamp01(features.rhythmStability);
    if (rhythm > 0) {
      score += this.weights.rhythmStability * rhythm;
      reasons.push('rhythm:' + rhythm.toFixed(2));
    }
    const reflection = String(features.reflection || '').toLowerCase();
    if (reflection === 'crisp' || reflection === 'bright') {
      score += this.weights.reflectionCrisp;
      reasons.push('reflection:' + reflection);
    }
    score = clamp01(score);

    // 路面未知 → 最高只到"疑似"。音频再强也不确认（避免误报）。
    if (score >= this.suspectThreshold) {
      if (score >= this.confirmThreshold) reasons.push('strongAudioEvidence:surfaceUnconfirmed');
      return {
        isBlindPathFootstep: true,
        blindPathStatus: 'suspected',
        confidence: score,
        reasons
      };
    }

    return {
      isBlindPathFootstep: false,
      blindPathStatus: 'normal',
      confidence: score,
      reasons: [...reasons, 'scoreBelowSuspect']
    };
  }
}

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

export default BlindPathClassifier;
