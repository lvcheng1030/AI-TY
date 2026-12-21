/**
 * 随机车辆事件
 *
 * 右侧是马路（x ≈ 6.4）。每隔 9~17 秒，会有一辆车从前方驶来、
 * 从玩家右手边经过、一直开到身后。
 *
 * 声音怎么表达"车在靠近"：
 *   1. 车本身是一个【移动的定位声源】—— 它从正前方慢慢移到右后方，
 *      距离越近越响（inverse 距离模型），所以闭着眼也听得出"有东西在逼近"
 *   2. 进入 12 米时会按一次喇叭（playHorn），把"这辆车"和"背景车流"区分开
 *   3. 开过去之后声源回收，不会一直挂着
 *
 * 撞人：如果玩家正走在马路上（离车头 1.4 米内），会发 traffic:hit，
 * 由 main.js 把人推回人行道并播一句提示。不掉命、不结束，只是难听。
 *
 * 事件（新增，不改动冻结契约）：
 *   traffic:spawn  { z }
 *   traffic:hit    { x, z }
 *   traffic:passed { z }
 */

import { bus, emit } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as audio from '../audio/engine.js';
import * as scene from './scene.js';

const ROAD_X = 6.4;        // 车道中心（人行道右缘在 4.5）
const SPEED = 8.0;         // 米/秒，约 29 km/h
const SPAWN_AHEAD = 30;    // 在前方多少米生成
const GAP_MIN = 9000;      // 两次车的最小间隔（毫秒）
const GAP_MAX = 17000;
const HORN_AT = 12;        // 进入这个距离按喇叭
const HIT_DX = 1.5;
const HIT_DZ = 1.4;

let timer = 0;
let nextGap = 6000;
let car = null;
let inited = false;

export function init() {
  if (inited) return;
  inited = true;

  bus.on(EVENTS.SESSION_START, reset);
  bus.on(EVENTS.SCENE_LOADED, reset);

  reset();
}

export function reset() {
  if (car && car.sourceId) {
    try { audio.stopSource(car.sourceId); } catch (_) {}
  }
  car = null;
  timer = 0;
  // 开局稍早来一辆，让玩家在还没走远时就能听到一次
  nextGap = 6000 + Math.random() * 4000;
}

/**
 * 每帧推进。
 * @param {number} dt 秒
 * @param {{x:number,z:number,heading:number}} p 玩家
 */
export function update(dt, p) {
  if (!p || !audio.isReady()) return;

  // 车只属于室外的「宿舍 → 教学楼」场景。
  // 盲文阅览室是室内，之前这里没做场景判断，玩家会听见车从阅览室穿墙而过。
  const cur = scene.getCurrent();
  if (!cur || cur.id !== 'dorm_to_teach') return;

  timer += dt * 1000;

  if (!car) {
    if (timer >= nextGap) spawn(p);
    return;
  }

  car.z += SPEED * dt;
  audio.updateSource(car.sourceId, { x: ROAD_X, z: car.z });

  const dz = car.z - p.z;
  const dx = Math.abs(p.x - ROAD_X);

  // 喇叭：接近时叫一次。要求车还在前方，避免刚好在你耳朵边上炸响。
  if (!car.honked && dz > 3 && dz < HORN_AT) {
    car.honked = true;
    audio.playHorn({ x: ROAD_X, z: car.z });
    emit('sound:horn', { x: ROAD_X, z: car.z, long: false });
  }

  // 撞人：只有玩家真的走到马路上才会发生
  if (!car.hit && dx < HIT_DX && Math.abs(dz) < HIT_DZ) {
    car.hit = true;
    audio.playSfx('blocked', { gain: 0.9 });
    emit('traffic:hit', { x: ROAD_X, z: car.z });
  }

  // 已经开到身后 34 米，回收
  if (dz > 34) {
    const goneZ = car.z;
    try { audio.stopSource(car.sourceId); } catch (_) {}
    car = null;
    timer = 0;
    nextGap = GAP_MIN + Math.random() * (GAP_MAX - GAP_MIN);
    emit('traffic:passed', { z: goneZ });
  }
}

function spawn(p) {
  const z = p.z - SPAWN_AHEAD;

  const sourceId = audio.createSource({
    pos: { x: ROAD_X, z },
    audio: 'traffic_low',
    loop: true,
    gain: 1.0
  });

  if (!sourceId) return;

  car = { z, sourceId, honked: false, hit: false };
  emit('traffic:spawn', { z });
}

/** 当前是否有车在跑（调试/测试用） */
export function state() {
  return car ? { z: car.z, honked: car.honked, hit: car.hit } : null;
}

export default { init, reset, update, state };
