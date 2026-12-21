/**
 * 游戏世界 → SoundEvent 的适配器。
 *
 * 现在的游戏还没有"声音事件"这一层，音频是 engine.js 直接合成的。
 * 该适配器把已有的可观察状态翻译成 SoundEvent，喂给 SoundEventBus：
 *   - player:moved  → 脚步声（按路面分类：tactile → 盲道；concrete/grass → 普通）
 *   - cane:probe    → 敲在盲道上的拐杖（导盲砖敲击）
 *   - 场景 emitters → 同学喧嚣 / 车流 / 风（按 sound_map.emitter_map）
 *
 * 它只读状态、只发布事件；不会影响原有音频。默认只在单局进行中产生事件。
 */

import { bus as gameBus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import { bearingTo, dist } from '../core/vec.js';
import * as defaultPlayer from '../world/player.js';
import * as defaultScene from '../world/scene.js';
import { BlindPathClassifier } from '../core/blind-path-classifier.js';

const SOURCE_NAMES = {
  classmates: '同学',
  car_horn: '汽车',
  footstep_normal: '人行道',
  footstep_blind: '盲道',
  vehicle_traffic: '车道',
  wind: '风'
};

const SURFACE_FEATURES = {
  tactile: {
    transientType: 'sharp', frequencyBand: 'high',
    clickiness: 0.95, rhythmStability: 0.9, reflection: 'crisp'
  },
  concrete: {
    transientType: 'soft', frequencyBand: 'mid',
    clickiness: 0.3, rhythmStability: 0.85, reflection: 'dull'
  },
  grass: {
    transientType: 'soft', frequencyBand: 'low',
    clickiness: 0.15, rhythmStability: 0.6, reflection: 'dull'
  }
};

const EMITTER_INTERVALS = {
  classmates: [2400, 4600],
  car_horn: [5000, 11000],
  vehicle_traffic: [5200, 9200],
  wind: [3600, 7200]
};

/**
 * @param {Object} options
 * @param {import('../core/sound-event-bus.js').SoundEventBus} options.soundBus
 * @param {import('../core/blind-path-classifier.js').BlindPathClassifier} [options.classifier]
 * @param {Object} [options.soundMap]
 * @param {Function} [options.now]
 * @param {Function} [options.random]
 * @param {Object} [options.bus] 事件总线（默认 core/bus.js，测试可注入）
 * @param {Object} [options.playerModule]
 * @param {Object} [options.sceneModule]
 */
export function createSoundEventAdapter(options = {}) {
  const soundBus = options.soundBus;
  if (!soundBus) throw new Error('createSoundEventAdapter 需要 soundBus');
  const soundMap = options.soundMap || {};
  const categories = soundMap.categories || {};
  const emitterMap = soundMap.emitter_map || {};
  const classifier = options.classifier
    || new BlindPathClassifier(soundMap.classifier || {});
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const random = typeof options.random === 'function' ? options.random : Math.random;
  const bus = options.bus || gameBus;
  const playerModule = options.playerModule || defaultPlayer;
  const sceneModule = options.sceneModule || defaultScene;

  let active = false;
  let lastStepAt = 0;
  const emitterStates = new Map();
  const offs = [];

  function emit(input, nowMs) {
    try {
      return soundBus.publish({ ...input, timestamp: nowMs });
    } catch (err) {
      console.warn('[sound adapter] 发布事件失败：', err);
      return null;
    }
  }

  function safePlayer() {
    try { return playerModule.getState(); } catch (_) { return null; }
  }

  function safeScene() {
    try { return sceneModule.getCurrent(); } catch (_) { return null; }
  }

  function clampNumber(value, min, max) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
  }

  function publishFootstep(p, nowMs) {
    const surface = String(p.surface || 'concrete');
    const base = SURFACE_FEATURES[surface] || SURFACE_FEATURES.concrete;
    const features = { ...base, surfaceType: surface };
    const cls = classifier.classify(features);
    const blind = cls.isBlindPathFootstep;
    const suspected = cls.blindPathStatus === 'suspected';
    emit({
      category: blind ? 'footstep_blind' : 'footstep_normal',
      subCategory: blind ? (suspected ? 'suspected' : 'footstep') : 'single',
      sourceName: blind ? '盲道' : '人行道',
      actionText: suspected ? '疑似脚步声' : '脚步声',
      subtitleTag: blind ? '盲道' : '',
      directionAngle: 0,
      distance: 0.5,
      intensity: blind ? 0.85 : 0.4,
      confidence: cls.confidence,
      surfaceType: surface,
      isBlindPathFootstep: blind,
      blindPathStatus: cls.blindPathStatus,
      frequencyBand: base.frequencyBand,
      transientType: base.transientType,
      sourcePosition: { x: p.x, z: p.z }
    }, nowMs);
  }

  function onPlayerMoved(payload) {
    if (!active) return;
    const p = payload || safePlayer();
    if (!p) return;
    const nowMs = now();

    // 脚步节拍与 engine.js 一致（0.62s 慢速 → 0.34s 快速）
    const speed = Number(p.speed) || 0;
    if (speed > 0.05) {
      const interval = 0.62 - 0.28 * Math.min(1, speed / 1.2);
      if (!lastStepAt || nowMs - lastStepAt >= interval * 1000) {
        lastStepAt = nowMs;
        publishFootstep(p, nowMs);
      }
    } else {
      lastStepAt = 0;
    }

    tickEmitters(p, nowMs);
  }

  function emitterSubCategory(category, state) {
    if (category === 'classmates') {
      const seq = ['chatter', 'chatter', 'talk', 'chatter', 'laugh'];
      return seq[state.count % seq.length];
    }
    if (category === 'wind') return state.count % 4 === 3 ? 'strong' : 'gentle';
    if (category === 'car_horn') {
      const seq = ['short', 'short', 'warning', 'long'];
      return seq[state.count % seq.length];
    }
    const cat = categories[category] || {};
    return cat.defaultSubCategory || 'default';
  }

  function nextInterval(category) {
    const range = EMITTER_INTERVALS[category] || [3000, 6000];
    return range[0] + random() * (range[1] - range[0]);
  }

  function tickEmitters(p, nowMs) {
    const scene = safeScene();
    if (!scene || !Array.isArray(scene.emitters)) return;
    for (const emitter of scene.emitters) {
      const category = emitterMap[emitter.audio];
      if (!category) continue;

      let state = emitterStates.get(emitter.id);
      if (!state) {
        state = { count: 0, nextAt: nowMs + 600 + random() * 1400 };
        emitterStates.set(emitter.id, state);
      }
      if (nowMs < state.nextAt) continue;

      const pos = { x: Number(emitter.pos[0]) || 0, z: Number(emitter.pos[1]) || 0 };
      const distance = dist({ x: p.x, z: p.z }, pos);
      if (distance > 30) {
        state.nextAt = nowMs + 1200;
        continue;
      }
      const angle = bearingTo({ x: p.x, z: p.z }, Number(p.heading) || 0, pos);
      const cat = categories[category] || {};
      const gain = Number.isFinite(Number(emitter.gain)) ? Number(emitter.gain) : 0.5;
      emit({
        category,
        subCategory: emitterSubCategory(category, state),
        sourceName: SOURCE_NAMES[category] || cat.label || '声音',
        directionAngle: angle,
        distance,
        intensity: clampNumber((Number(cat.intensity) || 0.5) * (0.7 + 0.6 * gain), 0.05, 1),
        confidence: 0.9,
        surfaceType: 'unknown',
        sourcePosition: pos
      }, nowMs);
      state.count += 1;
      state.nextAt = nowMs + nextInterval(category);
    }
  }

  function onCaneProbe(p) {
    if (!active || !p) return;
    // 只有敲在盲道上才生成「盲道拐杖」事件；普通路面敲击不占用盲道显示
    if (p.surface !== 'tactile') return;
    const nowMs = now();
    const pos = safePlayer() || { x: 0, z: 0 };
    const features = {
      surfaceType: 'tactile',
      isCaneTap: true,
      transientType: 'sharp',
      frequencyBand: 'high',
      clickiness: 0.9,
      rhythmStability: 0.9,
      reflection: 'crisp'
    };
    const cls = classifier.classify(features);
    const bearing = p.bearing === 'left' ? -45 : (p.bearing === 'right' ? 45 : 0);
    emit({
      category: 'footstep_blind',
      subCategory: 'cane',
      sourceName: '盲道',
      actionText: '导盲砖敲击',
      subtitleTag: '盲道',
      directionAngle: bearing,
      distance: Number.isFinite(Number(p.distance)) ? Number(p.distance) : 2,
      intensity: 0.95,
      confidence: cls.confidence,
      surfaceType: 'tactile',
      isBlindPathFootstep: true,
      blindPathStatus: 'confirmed',
      sourcePosition: { x: Number(pos.x) || 0, z: Number(pos.z) || 0 }
    }, nowMs);
  }

  offs.push(bus.on(EVENTS.SESSION_START, () => {
    active = true;
    lastStepAt = 0;
    emitterStates.clear();
  }));
  offs.push(bus.on(EVENTS.SESSION_END, () => {
    active = false;
    lastStepAt = 0;
  }));
  offs.push(bus.on(EVENTS.SCENE_LOADED, () => {
    emitterStates.clear();
  }));
  offs.push(bus.on(EVENTS.PLAYER_MOVED, onPlayerMoved));
  offs.push(bus.on(EVENTS.CANE_PROBE, onCaneProbe));

  return {
    get active() { return active; },
    dispose() {
      for (const off of offs) {
        try { off(); } catch (_) { /* ignore */ }
      }
      offs.length = 0;
      emitterStates.clear();
    }
  };
}

export default createSoundEventAdapter;
