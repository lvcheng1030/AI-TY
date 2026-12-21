/**
 * SoundEvent 的统一结构与归一化。
 *
 * Part A（字幕列表）与 Part B（声纹 HUD）都只消费这一种结构。
 * 字段名固定；新增类别只通过配置提供默认值，不改这里。
 */

/** 角度归一到 [-180, 180]，0 = 正前，正 = 右 */
export function normalizeAngle(deg) {
  const n = Number(deg);
  if (!Number.isFinite(n)) return 0;
  return ((n + 180) % 360 + 360) % 360 - 180;
}

export function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

/**
 * 角度 → 方向分桶。
 * @param {number} angleDeg 相对听者：0 = 正前，90 = 右，-90 = 左，±180 = 后
 * @param {{centerDeg?:number, sideDeg?:number}} [cfg]
 * @returns {{key:'front'|'right'|'back'|'left', label:'L'|'C'|'R', arrow:'^'|'>'|'v'|'<'}}
 */
export function directionFromAngle(angleDeg, cfg = {}) {
  const center = Number.isFinite(cfg.centerDeg) ? cfg.centerDeg : 45;
  const side = Number.isFinite(cfg.sideDeg) ? cfg.sideDeg : 135;
  const a = normalizeAngle(angleDeg);
  const abs = Math.abs(a);

  if (abs <= center) return { key: 'front', label: 'C', arrow: '^' };
  if (a > 0) {
    if (a < side) return { key: 'right', label: 'R', arrow: '>' };
    return { key: 'back', label: 'C', arrow: 'v' };
  }
  if (abs < side) return { key: 'left', label: 'L', arrow: '<' };
  return { key: 'back', label: 'C', arrow: 'v' };
}

function firstDefined(...values) {
  for (const v of values) if (v !== undefined && v !== null) return v;
  return undefined;
}

/**
 * 把任意来源（游戏适配器 / 测试 / 外部）的数据归一化成完整 SoundEvent。
 *
 * @param {Object} input
 * @param {Object} ctx
 * @param {Object} [ctx.soundMap] sound_map.yaml 解析结果
 * @param {Function} [ctx.now]
 * @param {Function} [ctx.nextId]
 * @returns {Object}
 */
export function normalizeSoundEvent(input = {}, ctx = {}) {
  const soundMap = ctx.soundMap || {};
  const defaults = soundMap.defaults || {};
  const categories = soundMap.categories || {};
  const directionCfg = soundMap.direction || {};
  const category = String(input.category || 'unknown');
  const cat = categories[category] || {};
  const now = typeof ctx.now === 'function' ? ctx.now : () => Date.now();
  const nextId = typeof ctx.nextId === 'function' ? ctx.nextId : () => `se_${now()}`;

  const subCategory = String(firstDefined(input.subCategory, cat.defaultSubCategory, 'default'));
  const isBlindPathFootstep = Boolean(
    firstDefined(input.isBlindPathFootstep, cat.isBlindPath, false)
  );
  const blindPathStatus = firstDefined(
    input.blindPathStatus,
    isBlindPathFootstep ? 'confirmed' : 'normal'
  );

  const directionAngle = normalizeAngle(firstDefined(input.directionAngle, 0));
  const dir = directionFromAngle(directionAngle, directionCfg);

  const rawDistance = firstDefined(input.distance, defaults.distance, Infinity);
  const distance = Number.isFinite(Number(rawDistance)) ? Number(rawDistance) : Infinity;

  const event = {
    eventId: firstDefined(input.eventId, undefined) || nextId(),
    category,
    subCategory,
    sourceName: String(firstDefined(
      input.sourceName,
      cat.sourceName,
      cat.label,
      ''
    )),
    actionText: String(firstDefined(
      input.actionText,
      cat.labelsBySubCategory ? cat.labelsBySubCategory[subCategory] : undefined,
      cat.defaultActionText,
      ''
    )),
    subtitleTag: String(firstDefined(
      input.subtitleTag,
      isBlindPathFootstep ? '盲道' : ''
    )),
    directionAngle,
    directionLabel: firstDefined(input.directionLabel, dir.label),
    directionArrow: firstDefined(input.directionArrow, dir.arrow),
    distance,
    intensity: clamp01(firstDefined(input.intensity, cat.intensity, defaults.intensity, 0.6)),
    confidence: clamp01(firstDefined(input.confidence, defaults.confidence, 1)),
    waveformProfile: String(firstDefined(
      input.waveformProfile,
      cat.waveformProfile,
      defaults.waveformProfile,
      'pulse'
    )),
    frequencyBand: String(firstDefined(
      input.frequencyBand,
      cat.frequencyBand,
      defaults.frequencyBand,
      'mid'
    )),
    transientType: String(firstDefined(
      input.transientType,
      cat.transientType,
      defaults.transientType,
      'soft'
    )),
    duration: Number(firstDefined(
      input.duration,
      input.durationMs,
      cat.durationMs,
      defaults.durationMs,
      280
    )),
    surfaceType: String(firstDefined(
      input.surfaceType,
      cat.surfaceType,
      defaults.surfaceType,
      'unknown'
    )),
    isBlindPathFootstep,
    priority: Number(firstDefined(input.priority, cat.priority, defaults.priority, 30)),
    timestamp: Number(firstDefined(input.timestamp, now())),
    sourcePosition: input.sourcePosition || { x: 0, z: 0 },
    ttl: Number(firstDefined(input.ttl, cat.ttlMs, defaults.ttlMs, 3200)),
    // 以下为辅助字段（不影响必填契约）
    blindPathStatus,
    mergeWindowMs: Number(firstDefined(
      input.mergeWindowMs,
      cat.mergeWindowMs,
      defaults.mergeWindowMs,
      900
    )),
    mergeCount: Number(firstDefined(input.mergeCount, 0))
  };

  return { ...input, ...event };
}

export default { normalizeSoundEvent, directionFromAngle, normalizeAngle, clamp01 };
