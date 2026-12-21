/**
 * 游戏世界 → SoundEvent 的适配器。
 *
 * 现在的游戏还没有"声音事件"这一层，音频是 engine.js 直接合成的。
 * 该适配器把已有的可观察状态翻译成 SoundEvent，喂给 SoundEventBus：
 *   - player:moved  → 脚步声（按路面分类：tactile → 盲道；concrete/grass → 普通）
 *                     以及场景 emitters 的环境声采样
 *   - cane:probe    → 敲在盲道上的拐杖（导盲砖敲击）
 *   - 场景 emitters → 同学喧嚣 / 车流 / 风（按 sound_map.emitter_map）
 *   - sound:footstep / sound:horn（engine / traffic 已发出的声音事件）→ 脚步 / 汽车喇叭
 *
 * 最后两项是接入小组 main 的兼容路径：v2 声层直接复用已有的
 * 游戏事件源（engine.js 的每个真实脚步、traffic.js 的真实喇叭），
 * 因此上线的音频和辅助显示严格同步；不用等自己的节拍器去猜。
 *
 * 它只读状态、只发布事件；不会影响原有音频。默认只在单局进行中产生事件。
 */

import { bus as gameBus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import { bearingTo, dist, distToSegment, vecToHeading, angleDiff } from '../core/vec.js';
import { directionFromAngle } from '../core/sound-event-schema.js';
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
  // 盲道拐角的圆点提示砖：更硬、更脆、更碎，仍是确认的盲道
  tactile_turn: {
    transientType: 'sharp', frequencyBand: 'high',
    clickiness: 1.0, rhythmStability: 0.95, reflection: 'crisp'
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
 * @param {boolean} [options.useEngineSoundEvents] 默认 true；false 时退回自己的脚步节拍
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
  // true：脚步由 engine 的 sound:footstep 驱动（与真实音频严格同步）
  // false：退回到按速度估算步频（无 engine 的环境/历史用法）
  const useEngineSoundEvents = options.useEngineSoundEvents !== false;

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

  /** 盲道声纹方向：最近一段盲道的走向相对玩家朝向（折回 ±90°） */
  function blindPathAngle(p) {
    if (!p) return 0;
    const cur = safeScene();
    if (!cur || !Array.isArray(cur.tactilePaths) || cur.tactilePaths.length === 0) return 0;

    let best = null;
    for (const path of cur.tactilePaths) {
      const pts = path.points || [];
      for (let i = 0; i < pts.length - 1; i++) {
        const d = distToSegment(p, pts[i], pts[i + 1]).distance;
        if (!best || d < best.distance) best = { distance: d, a: pts[i], b: pts[i + 1] };
      }
    }
    if (!best) return 0;

    const dx = best.b.x - best.a.x;
    const dz = best.b.z - best.a.z;
    if (Math.hypot(dx, dz) < 1e-6) return 0;

    let rel = angleDiff(vecToHeading({ x: dx, z: dz }), Number(p.heading) || 0);
    if (rel > 90) rel -= 180;
    else if (rel < -90) rel += 180;
    return Math.round(rel * 100) / 100;
  }

  /**
   * 每帧刷新活跃的盲道脚步方向（v2 声层）。
   * 拐杖事件（subCategory: 'cane'）保留探测方位，不覆盖。
   */
  function refreshActiveBlindDirections(p) {
    if (!p || !soundBus || typeof soundBus.getActive !== 'function') return 0;
    const list = soundBus.getActive();
    if (!list || list.length === 0) return 0;

    let hasBlind = false;
    for (const ev of list) {
      if (ev.isBlindPathFootstep && ev.subCategory !== 'cane') { hasBlind = true; break; }
    }
    if (!hasBlind) return 0;

    const angle = blindPathAngle(p);
    const dirCfg = soundMap.direction || {};
    let changed = 0;
    for (const ev of list) {
      if (!ev.isBlindPathFootstep || ev.subCategory === 'cane') continue;
      if (ev.directionAngle === angle) continue;
      const dir = directionFromAngle(angle, dirCfg);
      ev.directionAngle = angle;
      ev.directionLabel = dir.label;
      ev.directionArrow = dir.arrow;
      changed++;
    }
    return changed;
  }

  function clampNumber(value, min, max) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
  }

  function publishFootstep(p, nowMs, surfaceOverride) {
    const surface = String(surfaceOverride || p.surface || 'concrete');
    const base = SURFACE_FEATURES[surface] || SURFACE_FEATURES.concrete;
    const features = { ...base, surfaceType: surface };
    const cls = classifier.classify(features);
    const blind = cls.isBlindPathFootstep;
    const suspected = cls.blindPathStatus === 'suspected';
    const isTurn = surface === 'tactile_turn';
    emit({
      category: blind ? 'footstep_blind' : 'footstep_normal',
      subCategory: isTurn ? 'turn' : (blind ? (suspected ? 'suspected' : 'footstep') : 'single'),
      sourceName: isTurn ? '盲道提示砖' : (blind ? '盲道' : '人行道'),
      actionText: isTurn ? '提示砖' : (suspected ? '疑似脚步声' : '脚步声'),
      subtitleTag: blind ? '盲道' : '',
      directionAngle: blind ? blindPathAngle(p) : 0,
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

    // 脚步：
    //   默认由 engine 的 sound:footstep 触发（与真实脚步音频一一对应）；
    //   只有 useEngineSoundEvents=false 时才用按速度估算的节拍。
    if (!useEngineSoundEvents) {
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
    }

    tickEmitters(p, nowMs);

    // 盲道声纹方向每帧对齐盲道走向（原地转身时下一帧跟上）
    refreshActiveBlindDirections(p);
  }

  /** engine.js 每次真正播放一步时发出 → 直接映射成盲道/普通脚步事件 */
  function onEngineFootstep(payload) {
    if (!active) return;
    const p = safePlayer();
    if (!p) return;
    publishFootstep(p, now(), payload && payload.surface);
  }

  /** traffic.js 的喇叭事件 → 汽车喇叭 SoundEvent（带真实位置/方向） */
  function onHorn(payload) {
    if (!active) return;
    const p = safePlayer();
    if (!p) return;
    const car = payload || {};
    const pos = {
      x: Number.isFinite(Number(car.x)) ? Number(car.x) : p.x,
      z: Number.isFinite(Number(car.z)) ? Number(car.z) : p.z - 5
    };
    const nowMs = now();
    emit({
      category: 'car_horn',
      subCategory: car.long ? 'long' : 'short',
      sourceName: '汽车',
      actionText: car.long ? '长按喇叭' : '鸣笛',
      directionAngle: bearingTo({ x: p.x, z: p.z }, Number(p.heading) || 0, pos),
      distance: dist({ x: p.x, z: p.z }, pos),
      intensity: 0.95,
      confidence: 0.95,
      surfaceType: 'unknown',
      sourcePosition: pos
    }, nowMs);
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
    if (p.surface !== 'tactile' && p.surface !== 'tactile_turn') return;
    const nowMs = now();
    const pos = safePlayer() || { x: 0, z: 0 };
    const features = {
      surfaceType: p.surface,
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
  if (useEngineSoundEvents) {
    // 兼容小组 main 的既有事件源（engine.js / traffic.js）。
    // v2 声层直接消费这两个事件，不另外造一份脚步声/喇叭声。
    offs.push(bus.on('sound:footstep', onEngineFootstep));
    offs.push(bus.on('sound:horn', onHorn));
  }

  return {
    get active() { return active; },
    /** 供外部（测试/装配层）手动刷新盲道声纹方向 */
    refreshBlindDirections(p) {
      return refreshActiveBlindDirections(p || safePlayer());
    },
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
