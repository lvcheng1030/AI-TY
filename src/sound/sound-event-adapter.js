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
 *
 * 方向约定（与 core/sound-event-schema.js 一致）：
 *   directionAngle 0 = 正前，+90 = 右，-90 = 左，±180 = 后。
 *   盲道脚步（含疑似）与提示砖的声纹方向沿脚下盲道的切线；
 *   普通脚步仍是正前 0。找不到盲道/不在盲道上时也回退 0。
 */

import { bus as gameBus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import {
  angleDiff, bearingTo, dist, distToSegment, headingToVec, vecToHeading
} from '../core/vec.js';
import { directionFromAngle, normalizeAngle } from '../core/sound-event-schema.js';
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

/** 脚步事件的距离（米）；盲道声纹的 sourcePosition 也按这个距离放在盲道前方 */
const FOOTSTEP_DISTANCE = 0.5;
const TACTILE_DEFAULT_WIDTH = 1.2;
const EPS = 1e-6;

function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** scene.js 的点的内部结构是 {x,z}；这里也接受 JSON 里的 [x,z]，防止注入数据格式不同时误判无盲道 */
function pathPoint(point) {
  if (Array.isArray(point)) {
    return { x: finiteOrNull(point[0]), z: finiteOrNull(point[1]) };
  }
  if (!point || typeof point !== 'object') return null;
  return { x: finiteOrNull(point.x), z: finiteOrNull(point.z) };
}

/**
 * 玩家脚下盲道切线 → 相对玩家朝向的方位角。
 *
 * 做法：
 *   1. 读出 scene.tactilePaths 的折线；玩家到某线段中心线的距离必须在该盲道
 *      半宽内才算法「在盲道上」。
 *   2. 盲道带内（含拐角处重叠的两条臂）的线段都作为候选，取与玩家朝向点积最大
 *      的切线（即朝前/朝后有歧义时选夹角较小的那端）；点积恰为 0 时保留折线原方向。
 *   3. 切线方向角 - 玩家 heading，归一到 [-180, 180)。
 *
 * 不在盲道上 / 无 tactilePaths / 无场景 / 数据异常 → null（调用方回退 0，不抛异常）。
 *
 * @param {{x:number,z:number,heading?:number}} player
 * @param {Object|null} scene scene.js getCurrent() 返回的场景
 * @returns {{angle:number, tangent:{x:number,z:number}}|null}
 */
export function tactileDirectionInfo(player, scene) {
  try {
    if (!player || typeof player !== 'object' || !scene || typeof scene !== 'object') return null;
    const px = finiteOrNull(player.x);
    const pz = finiteOrNull(player.z);
    if (px === null || pz === null) return null;
    const headingValue = finiteOrNull(player.heading);
    const playerHeading = headingValue === null ? 0 : headingValue;

    const paths = Array.isArray(scene.tactilePaths) ? scene.tactilePaths : null;
    if (!paths || paths.length === 0) return null;

    const pos = { x: px, z: pz };
    const segments = [];
    for (const path of paths) {
      if (!path || !Array.isArray(path.points) || path.points.length < 2) continue;
      const rawWidth = finiteOrNull(path.width);
      const width = rawWidth !== null && rawWidth > 0 ? rawWidth : TACTILE_DEFAULT_WIDTH;
      const halfWidth = width / 2;
      for (let i = 0; i < path.points.length - 1; i++) {
        const a = pathPoint(path.points[i]);
        const b = pathPoint(path.points[i + 1]);
        if (!a || !b || a.x === null || a.z === null || b.x === null || b.z === null) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const length = Math.hypot(dx, dz);
        if (!(length > EPS)) continue;
        segments.push({
          distance: distToSegment(pos, a, b).distance,
          halfWidth,
          tangent: { x: dx / length, z: dz / length }
        });
      }
    }
    if (segments.length === 0) return null;

    // 必须在盲道带内：到中心线的距离不超过该盲道的半宽。
    // 拐角处两条臂的带子重叠，会同时成为候选，因此转向时能自然切到出弯的那条臂。
    const onPath = segments.filter((s) => s.distance <= s.halfWidth + EPS);
    if (onPath.length === 0) return null;

    const forward = headingToVec(playerHeading);

    let bestAlign = -Infinity;
    let bestTangent = null;
    for (const s of onPath) {
      let align = s.tangent.x * forward.x + s.tangent.z * forward.z;
      let tx = s.tangent.x;
      let tz = s.tangent.z;
      // 前/后两种走向里取与玩家朝向夹角更小的一端（点积 > 0）；
      // 恰好垂直（点积 0）时保留折线原始走向，保证结果确定。
      if (align < 0) {
        align = -align;
        tx = -tx;
        tz = -tz;
      }
      if (align > bestAlign) {
        bestAlign = align;
        bestTangent = { x: tx, z: tz };
      }
    }
    if (!bestTangent) return null;

    const targetHeading = vecToHeading(bestTangent);
    return {
      angle: normalizeAngle(angleDiff(targetHeading, playerHeading)),
      tangent: bestTangent
    };
  } catch (_) {
    return null;
  }
}

/**
 * 盲道声纹方向（相对玩家朝向的方位角）。
 * 0 = 正前，+90 = 右，-90 = 左，±180 = 后；不在盲道上 / 无数据时回退 0。
 * @param {{x:number,z:number,heading?:number}} player
 * @param {Object|null} scene
 * @returns {number}
 */
export function tactileDirectionAngle(player, scene) {
  const info = tactileDirectionInfo(player, scene);
  return info ? info.angle : 0;
}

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

  /**
   * 每帧刷新活跃的盲道脚步方向（v2 声层）。
   *
   * 玩家原地转身时不必等下一步脚步声：PLAYER_MOVED 每帧都会来，
   * 这里按当前位置/朝向重算盲道切线，同步 directionAngle / 方向桶 / sourcePosition。
   * 拐杖事件（subCategory: 'cane'）保留探测方位（左/前/右），不覆盖。
   * 离开盲道 / 无数据时按边界回退正前 0（与发布时一致）。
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

    const info = tactileDirectionInfo(p, safeScene());
    const angle = info ? info.angle : 0;
    const dir = directionFromAngle(angle, soundMap.direction || {});
    const sourcePosition = info
      ? {
          x: Number(p.x) + info.tangent.x * FOOTSTEP_DISTANCE,
          z: Number(p.z) + info.tangent.z * FOOTSTEP_DISTANCE
        }
      : { x: p.x, z: p.z };

    let changed = 0;
    for (const ev of list) {
      if (!ev.isBlindPathFootstep || ev.subCategory === 'cane') continue;
      const sameSource = ev.sourcePosition
        && Math.abs(Number(ev.sourcePosition.x) - sourcePosition.x) < 1e-9
        && Math.abs(Number(ev.sourcePosition.z) - sourcePosition.z) < 1e-9;
      if (ev.directionAngle === angle
          && ev.directionLabel === dir.label
          && ev.directionArrow === dir.arrow
          && sameSource) continue;

      // 方向桶变了的话，把去重键也迁到新方向；否则下一次同向脚步会被当成新事件。
      const dedup = soundBus.deduplicator;
      const canDedup = dedup && typeof dedup.keyOf === 'function'
        && typeof dedup.record === 'function';
      let keyBefore = null;
      if (canDedup) {
        try { keyBefore = dedup.keyOf(ev); } catch (_) { keyBefore = null; }
      }

      ev.directionAngle = angle;
      ev.directionLabel = dir.label;
      ev.directionArrow = dir.arrow;
      ev.sourcePosition = sourcePosition;

      if (keyBefore !== null) {
        try {
          const keyAfter = dedup.keyOf(ev);
          if (keyAfter !== keyBefore) {
            const stamp = typeof soundBus.now === 'function' ? soundBus.now() : now();
            dedup.record(keyAfter, ev.eventId, stamp);
          }
        } catch (_) { /* 去重键迁移失败不影响方向刷新 */ }
      }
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
    // 盲道脚步（tactile / tactile_turn / 疑似）沿脚下盲道切线；普通脚步仍为正前 0。
    // 不在盲道上 / 无 tactilePaths / 数据异常时 info 为 null → 回退正前 0，不抛异常。
    const tactileInfo = (blind || isTurn) ? tactileDirectionInfo(p, safeScene()) : null;
    const directionAngle = tactileInfo ? tactileInfo.angle : 0;
    // 可选：把声源位置放到盲道前方一点（距离与 distance 一致），方向与切线一致；
    // 普通脚步 / 回退时保持玩家脚下位置。
    const sourcePosition = tactileInfo
      ? {
          x: Number(p.x) + tactileInfo.tangent.x * FOOTSTEP_DISTANCE,
          z: Number(p.z) + tactileInfo.tangent.z * FOOTSTEP_DISTANCE
        }
      : { x: p.x, z: p.z };
    emit({
      category: blind ? 'footstep_blind' : 'footstep_normal',
      subCategory: isTurn ? 'turn' : (blind ? (suspected ? 'suspected' : 'footstep') : 'single'),
      sourceName: isTurn ? '盲道提示砖' : (blind ? '盲道' : '人行道'),
      actionText: isTurn ? '提示砖' : (suspected ? '疑似脚步声' : '脚步声'),
      subtitleTag: blind ? '盲道' : '',
      directionAngle,
      distance: FOOTSTEP_DISTANCE,
      intensity: blind ? 0.85 : 0.4,
      confidence: cls.confidence,
      surfaceType: surface,
      isBlindPathFootstep: blind,
      blindPathStatus: cls.blindPathStatus,
      frequencyBand: base.frequencyBand,
      transientType: base.transientType,
      sourcePosition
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
