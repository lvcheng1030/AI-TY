import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSoundEventAdapter,
  tactileDirectionAngle
} from '../src/sound/sound-event-adapter.js';
import { SoundEventBus } from '../src/core/sound-event-bus.js';
import { EVENTS } from '../src/core/contracts.js';
import { loadRepoConfigs } from './sound-test-helpers.js';

const { soundMap } = loadRepoConfigs();

/** 模拟 core/bus.js 的最小事件总线（adapter 只用到 on） */
function makeFakeBus() {
  const listeners = new Map();
  return {
    on(evt, fn) {
      if (!listeners.has(evt)) listeners.set(evt, new Set());
      listeners.get(evt).add(fn);
      return () => listeners.get(evt).delete(fn);
    },
    emit(evt, payload) {
      const set = listeners.get(evt);
      if (!set) return;
      for (const fn of Array.from(set)) fn(payload);
    }
  };
}

function setup(adapterOptions = {}) {
  let now = 5_000_000;
  const soundBus = new SoundEventBus({ soundMap, now: () => now });
  const coreBus = makeFakeBus();
  const playerState = { x: 0, z: 0, heading: 0, surface: 'concrete', speed: 1.2 };
  const sceneState = {
    tactilePaths: [],
    emitters: [
      { id: 'crowd_fork', pos: [-6, -10], audio: 'crowd', loop: true, gain: 0.5 }
    ]
  };
  const adapter = createSoundEventAdapter({
    soundBus,
    soundMap,
    bus: coreBus,
    playerModule: { getState: () => ({ ...playerState }) },
    sceneModule: { getCurrent: () => sceneState },
    now: () => now,
    random: () => 0.5,
    ...adapterOptions
  });
  return {
    soundBus, coreBus, playerState, sceneState, adapter,
    now: () => now,
    advance: (ms) => { now += ms; }
  };
}

/** 先向北 10m、再向东 10m 的 L 形盲道（scene.js 的内部点结构 {x,z}） */
const L_TACTILE_PATH = {
  points: [
    { x: 0, z: 0 },
    { x: 0, z: -10 },
    { x: 10, z: -10 }
  ],
  width: 1.2
};

/** 把玩家放到指定位置/朝向，发一次真实脚步事件，返回当前活跃事件 */
function stepAt(ctx, { x, z, heading, surface = 'tactile' }) {
  Object.assign(ctx.playerState, { x, z, heading });
  ctx.coreBus.emit(EVENTS.SESSION_START, { sceneId: 'tactile_test' });
  ctx.coreBus.emit('sound:footstep', { surface });
  return ctx.soundBus.getActive(ctx.now());
}

function assertAngle(actual, expected, message) {
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) < 0.01,
    `${message}：期望 ${expected}°，实际 ${actual}°`
  );
}

test('脚步声：真实 sound:footstep 事件直接映射；盲道/普通按路面分类', () => {
  const { coreBus, soundBus, adapter, now } = setup();
  // 未开始单局时不产生事件
  coreBus.emit('sound:footstep', { surface: 'tactile' });
  assert.equal(soundBus.getActive(now()).length, 0);

  coreBus.emit(EVENTS.SESSION_START, { sceneId: 'x' });
  coreBus.emit('sound:footstep', { surface: 'tactile' });
  let active = soundBus.getActive(now());
  const blind = active.find((e) => e.category === 'footstep_blind');
  assert.ok(blind);
  assert.equal(blind.isBlindPathFootstep, true);
  assert.equal(blind.blindPathStatus, 'confirmed');

  coreBus.emit('sound:footstep', { surface: 'concrete' });
  active = soundBus.getActive(now());
  const normal = active.find((e) => e.category === 'footstep_normal');
  assert.ok(normal);
  assert.equal(normal.isBlindPathFootstep, false);
  // 两者同时存在（方向盘面不同则不会合并；这里同向，类别不同仍不合并）
  assert.ok(active.some((e) => e.category === 'footstep_blind'));

  adapter.dispose();
});

test('盲道拐角：tactile_turn 仍归盲道，子类是 turn（提示砖），不混成普通脚步', () => {
  const { coreBus, soundBus, adapter, now } = setup();
  coreBus.emit(EVENTS.SESSION_START, { sceneId: 'x' });
  coreBus.emit('sound:footstep', { surface: 'tactile_turn' });
  const active = soundBus.getActive(now());
  const turn = active.find((e) => e.category === 'footstep_blind' && e.subCategory === 'turn');
  assert.ok(turn, '应有 footstep_blind / turn 事件');
  assert.equal(turn.isBlindPathFootstep, true);
  assert.equal(turn.actionText, '提示砖');
  assert.ok(turn.confidence >= 0.9);
  adapter.dispose();
});

test('汽车喇叭：sound:horn 事件带真实位置 → car_horn 带方向/距离/长按子类', () => {
  const { coreBus, soundBus, adapter, now } = setup();
  coreBus.emit(EVENTS.SESSION_START, { sceneId: 'x' });
  coreBus.emit('sound:horn', { x: 10, z: -5, long: true });
  const active = soundBus.getActive(now());
  const horn = active.find((e) => e.category === 'car_horn');
  assert.ok(horn);
  assert.equal(horn.subCategory, 'long');
  assert.ok(horn.directionAngle > 0, '右侧的喇叭方向角应为正');
  assert.ok(horn.directionLabel === 'R');
  assert.ok(horn.distance > 10 && horn.distance < 12);
  assert.equal(horn.priority, 80);
  adapter.dispose();
});

test('环境声：PLAYER_MOVED 时按 emitter_map 采样同学/车流（v2 自己负责）', () => {
  const { coreBus, soundBus, playerState, adapter, now, advance } = setup();
  coreBus.emit(EVENTS.SESSION_START, { sceneId: 'x' });
  // emitter 首次采样有 600~2000ms 随机延迟；random=0.5 → 1300ms
  coreBus.emit(EVENTS.PLAYER_MOVED, { ...playerState });
  assert.equal(soundBus.getActive(now()).filter((e) => e.category === 'classmates').length, 0);
  advance(1400);
  coreBus.emit(EVENTS.PLAYER_MOVED, { ...playerState });
  const crowd = soundBus.getActive(now()).find((e) => e.category === 'classmates');
  assert.ok(crowd);
  assert.equal(crowd.priority, 35);
  assert.ok(crowd.directionAngle < 0, '位于左侧的同学方向角应为负');
  assert.ok(crowd.distance > 11 && crowd.distance < 12);
  adapter.dispose();
});

test('盲道声纹方向：沿脚下盲道切线换算为相对朝向（北向 0、东向 ±90、转向后跟随朝向）', () => {
  function blindAt(x, z, heading) {
    const ctx = setup();
    ctx.sceneState.tactilePaths = [L_TACTILE_PATH];
    const active = stepAt(ctx, { x, z, heading });
    const blind = active.find((e) => e.category === 'footstep_blind');
    assert.ok(blind, `(${x}, ${z}) heading=${heading} 应发布盲道脚步`);
    ctx.adapter.dispose();
    return blind;
  }

  // 沿北段朝北走：切线朝北，正前 0°；sourcePosition 落在盲道前方 0.5m
  const north = blindAt(0, -9, 0);
  assertAngle(north.directionAngle, 0, '朝北走在北向盲道');
  assert.ok(Math.abs(north.sourcePosition.x - 0) < 1e-9);
  assert.ok(Math.abs(north.sourcePosition.z - (-9.5)) < 1e-9);

  // 站在东段上、面朝北：东向盲道在右手边 → +90°
  const eastFromNorth = blindAt(9, -10, 0);
  assertAngle(eastFromNorth.directionAngle, 90, '面向北时东向盲道在右');
  assert.equal(eastFromNorth.directionArrow, '>');
  assert.ok(Math.abs(eastFromNorth.sourcePosition.x - 9.5) < 1e-9);
  assert.ok(Math.abs(eastFromNorth.sourcePosition.z - (-10)) < 1e-9);

  // 面朝东、沿东向盲道走：切线朝东与朝向一致 → 0°
  assertAngle(blindAt(9, -10, 90).directionAngle, 0, '面向东走在东向盲道');

  // 面朝东、站在北向盲道上：北向盲道在左手边 → -90°
  const northFromEast = blindAt(0, -9, 90);
  assertAngle(northFromEast.directionAngle, -90, '面向东时北向盲道在左');
  assert.equal(northFromEast.directionArrow, '<');

  // 面朝西、站在东段上：取与朝向夹角更小的反向（朝西）切线 → 仍为 0°
  assertAngle(blindAt(9, -10, 270).directionAngle, 0, '反向走盲道仍沿切线指向前方');

  // 盲道向西延伸、玩家面朝北：在左手边 → -90°
  const westCtx = setup();
  westCtx.sceneState.tactilePaths = [{
    points: [{ x: 0, z: 0 }, { x: -10, z: 0 }], width: 1.2
  }];
  const west = stepAt(westCtx, { x: -9, z: 0, heading: 0 })
    .find((e) => e.category === 'footstep_blind');
  assertAngle(west.directionAngle, -90, '面向北时西向盲道在左');
  westCtx.adapter.dispose();
});

test('盲道声纹方向：拐角/提示砖按朝向选入弯或出弯切线；普通脚步仍为 0', () => {
  function eventsAtCorner(heading, surface = 'tactile_turn') {
    const ctx = setup();
    ctx.sceneState.tactilePaths = [L_TACTILE_PATH];
    const active = stepAt(ctx, { x: 0, z: -10, heading, surface });
    ctx.adapter.dispose();
    return active;
  }

  // 正在拐角（0,-10）：面朝北 → 沿入弯北向段；面朝东 → 沿出弯东向段
  const intoTurn = eventsAtCorner(0).find((e) => e.category === 'footstep_blind');
  assert.ok(intoTurn);
  assert.equal(intoTurn.subCategory, 'turn');
  assert.equal(intoTurn.isBlindPathFootstep, true);
  assertAngle(intoTurn.directionAngle, 0, '拐角上面朝北沿入弯切线');

  const outOfTurn = eventsAtCorner(90).find((e) => e.category === 'footstep_blind');
  assert.ok(outOfTurn);
  assert.equal(outOfTurn.subCategory, 'turn');
  assertAngle(outOfTurn.directionAngle, 0, '拐角上面朝东沿出弯切线');

  // 朝东北偏北 60°：东向切线点积更大（0.866 > 0.5）→ 方位角 +30°
  const turning = eventsAtCorner(60).find((e) => e.category === 'footstep_blind');
  assert.ok(turning);
  assertAngle(turning.directionAngle, 30, '拐角处取更同向的出弯切线');

  // 同一位置/朝向的普通水泥脚步不参与切线，保持 0，sourcePosition 仍是脚下
  const normal = eventsAtCorner(60, 'concrete').find((e) => e.category === 'footstep_normal');
  assert.ok(normal);
  assert.equal(normal.directionAngle, 0);
  assert.deepEqual(normal.sourcePosition, { x: 0, z: -10 });
});

test('盲道声纹边界：普通脚步保持 0；不在盲道上 / 无 tactilePaths / 坏数据都回退 0 且不抛异常', () => {
  // 普通脚步：即使站在盲道上、朝向与盲道不一致，也保持 0
  const plainCtx = setup();
  plainCtx.sceneState.tactilePaths = [L_TACTILE_PATH];
  const plain = stepAt(plainCtx, { x: 9, z: -10, heading: 0, surface: 'concrete' })
    .find((e) => e.category === 'footstep_normal');
  assert.ok(plain);
  assert.equal(plain.directionAngle, 0);
  plainCtx.adapter.dispose();

  // 站在盲道带外（距中心线 0.7m > 半宽 0.6m）：回退 0，sourcePosition 不动
  const edgeCtx = setup();
  edgeCtx.sceneState.tactilePaths = [{
    points: [{ x: 0, z: 0 }, { x: 0, z: -10 }], width: 1.2
  }];
  const off = stepAt(edgeCtx, { x: 0.7, z: -5, heading: 90 })
    .find((e) => e.category === 'footstep_blind');
  assert.ok(off);
  assertAngle(off.directionAngle, 0, '偏离半宽之外回退正前');
  assert.deepEqual(off.sourcePosition, { x: 0.7, z: -5 });

  // 带内边缘（0.55m ≤ 0.6m）：仍沿盲道走向（面朝东，北向盲道在左 → -90°）
  const edge = stepAt(edgeCtx, { x: 0.55, z: -5, heading: 90 })
    .find((e) => e.category === 'footstep_blind' && e.directionArrow === '<');
  assert.ok(edge);
  assertAngle(edge.directionAngle, -90, '盲道带内边缘仍沿切线');
  edgeCtx.adapter.dispose();

  // 没有 tactilePaths（默认 sceneState 只有 emitters）：回退 0
  const noPaths = setup();
  const fallback = stepAt(noPaths, { x: 0, z: 0, heading: 90 })
    .find((e) => e.category === 'footstep_blind');
  assert.ok(fallback);
  assert.equal(fallback.directionAngle, 0);
  noPaths.adapter.dispose();

  // 盲道数据损坏（空段、零长段、非数字坐标）：不抛异常，回退 0
  const broken = setup({
    sceneModule: {
      getCurrent: () => ({
        emitters: [],
        tactilePaths: [
          null, {}, { points: [[0, 0]] }, { points: [[0, 0], [0, 0]] },
          { points: [[0, 'x'], [0, -5]] }
        ]
      })
    }
  });
  const brokenEvent = stepAt(broken, { x: 0, z: 0, heading: 0 })
    .find((e) => e.category === 'footstep_blind');
  assert.ok(brokenEvent);
  assert.equal(brokenEvent.directionAngle, 0);
  broken.adapter.dispose();

  // 场景查询抛异常：safeScene 兜底，事件照发、方向回退 0
  const throwing = setup({
    sceneModule: { getCurrent: () => { throw new Error('scene boom'); } }
  });
  const throwingEvent = stepAt(throwing, { x: 0, z: 0, heading: 0 })
    .find((e) => e.category === 'footstep_blind');
  assert.ok(throwingEvent);
  assert.equal(throwingEvent.directionAngle, 0);
  throwing.adapter.dispose();

  // 纯函数边界：无场景 / 无盲道 / 玩家数据缺失
  assert.equal(tactileDirectionAngle({ x: 0, z: 0, heading: 0 }, null), 0);
  assert.equal(tactileDirectionAngle({ x: 0, z: 0, heading: 0 }, { tactilePaths: [] }), 0);
  assert.equal(tactileDirectionAngle(null, { tactilePaths: [L_TACTILE_PATH] }), 0);
  assert.equal(
    tactileDirectionAngle({ x: 'nope', z: 0, heading: 0 }, { tactilePaths: [L_TACTILE_PATH] }),
    0
  );
});

test('疑似盲道脚步：同样沿盲道方向；不在盲道上仍回退 0', () => {
  const suspectedClassifier = {
    classify: () => ({
      isBlindPathFootstep: true,
      blindPathStatus: 'suspected',
      confidence: 0.66
    })
  };

  const onCtx = setup({ classifier: suspectedClassifier });
  onCtx.sceneState.tactilePaths = [L_TACTILE_PATH];
  const on = stepAt(onCtx, { x: 9, z: -10, heading: 0, surface: 'unknown' })
    .find((e) => e.category === 'footstep_blind');
  assert.ok(on);
  assert.equal(on.subCategory, 'suspected');
  assert.equal(on.blindPathStatus, 'suspected');
  assertAngle(on.directionAngle, 90, '疑似盲道脚步也沿盲道切线');
  assert.equal(on.directionArrow, '>');
  onCtx.adapter.dispose();

  const offCtx = setup({ classifier: suspectedClassifier });
  offCtx.sceneState.tactilePaths = [L_TACTILE_PATH];
  const off = stepAt(offCtx, { x: 4, z: -4, heading: 0, surface: 'unknown' })
    .find((e) => e.category === 'footstep_blind');
  assert.ok(off);
  assert.equal(off.blindPathStatus, 'suspected');
  assert.equal(off.directionAngle, 0, '疑似但不在盲道上时回退正前');
  offCtx.adapter.dispose();
});

test('每帧刷新：原地转身时活跃盲道声纹方向/方向桶同步跟上，不覆盖拐杖方位', () => {
  const ctx = setup();
  ctx.sceneState.tactilePaths = [{
    points: [{ x: 0, z: 0 }, { x: 0, z: -10 }], width: 1.2
  }];
  Object.assign(ctx.playerState, { x: 0, z: -5, heading: 0, surface: 'tactile', speed: 0 });
  ctx.coreBus.emit(EVENTS.SESSION_START, { sceneId: 'refresh' });
  ctx.coreBus.emit('sound:footstep', { surface: 'tactile' });

  let blind = ctx.soundBus.getActive(ctx.now()).find((e) => e.category === 'footstep_blind');
  assert.ok(blind);
  assertAngle(blind.directionAngle, 0, '初始朝北');
  assert.equal(blind.directionLabel, 'C');
  assert.equal(blind.directionArrow, '^');

  // 没有新的脚步声，只原地转身朝东：下一帧 PLAYER_MOVED 就把声纹方向扳到 -90°
  Object.assign(ctx.playerState, { heading: 90 });
  ctx.coreBus.emit(EVENTS.PLAYER_MOVED, { ...ctx.playerState });
  blind = ctx.soundBus.getActive(ctx.now()).find((e) => e.category === 'footstep_blind');
  assert.ok(blind);
  assertAngle(blind.directionAngle, -90, '原地转身后下一帧对齐北向盲道（在左侧）');
  assert.equal(blind.directionLabel, 'L');
  assert.equal(blind.directionArrow, '<');
  assert.ok(Math.abs(blind.sourcePosition.x - 0) < 1e-9);
  assert.ok(Math.abs(blind.sourcePosition.z - (-5.5)) < 1e-9, 'sourcePosition 仍在盲道前方 0.5m');

  // 转身后的新脚步仍应合并进同一条盲道事件（方向桶迁移），而不是多出一条重复声纹
  ctx.coreBus.emit('sound:footstep', { surface: 'tactile' });
  let blinds = ctx.soundBus.getActive(ctx.now()).filter((e) => e.category === 'footstep_blind');
  assert.equal(blinds.length, 1, '转身刷新后同向脚步应继续合并');
  assertAngle(blinds[0].directionAngle, -90, '合并后的方向仍是盲道走向');

  // 拐杖探测方位（左 -45°）不被盲道走向覆盖
  ctx.coreBus.emit(EVENTS.CANE_PROBE, { surface: 'tactile', bearing: 'left', distance: 1.5 });
  let cane = ctx.soundBus.getActive(ctx.now()).find((e) => e.subCategory === 'cane');
  assert.ok(cane);
  assert.equal(cane.directionAngle, -45);

  // 转回朝南：切线折回朝南的一端 → 正前 0°；拐杖保持 -45°
  Object.assign(ctx.playerState, { heading: 180 });
  assert.ok(ctx.adapter.refreshBlindDirections() >= 1, '手动刷新应返回被更新的事件数');
  blind = ctx.soundBus.getActive(ctx.now()).find(
    (e) => e.category === 'footstep_blind' && e.subCategory !== 'cane'
  );
  cane = ctx.soundBus.getActive(ctx.now()).find((e) => e.subCategory === 'cane');
  assertAngle(blind.directionAngle, 0, '面朝南时取反向切线 → 正前');
  assert.equal(blind.directionArrow, '^');
  assert.equal(cane.directionAngle, -45, '拐杖事件的探测方位不被刷新覆盖');

  // 走出盲道带（距中心线 2m > 半宽 0.6m）：活跃声纹回退正前，sourcePosition 回到脚下
  Object.assign(ctx.playerState, { x: 2, z: -5, heading: 90 });
  assert.ok(ctx.adapter.refreshBlindDirections() >= 1);
  blind = ctx.soundBus.getActive(ctx.now()).find(
    (e) => e.category === 'footstep_blind' && e.subCategory !== 'cane'
  );
  assert.equal(blind.directionAngle, 0, '离开盲道后刷新回退正前');
  assert.equal(blind.directionLabel, 'C');
  assert.equal(blind.directionArrow, '^');
  assert.deepEqual(blind.sourcePosition, { x: 2, z: -5 });
  assert.equal(ctx.adapter.refreshBlindDirections(), 0, '状态没变时刷新返回 0');
  cane = ctx.soundBus.getActive(ctx.now()).find((e) => e.subCategory === 'cane');
  assert.equal(cane.directionAngle, -45, '拐杖事件仍不被覆盖');
  ctx.adapter.dispose();

  // 没有事件 / 不在单局中：刷新安全返回 0
  const empty = setup();
  assert.equal(empty.adapter.refreshBlindDirections(), 0);
  assert.equal(empty.adapter.refreshBlindDirections(null), 0);
  empty.adapter.dispose();
});

test('每帧刷新：提示砖（tactile_turn）与疑似盲道事件也跟随盲道方向', () => {
  const suspectedClassifier = {
    classify: () => ({
      isBlindPathFootstep: true,
      blindPathStatus: 'suspected',
      confidence: 0.66
    })
  };
  const ctx = setup({ classifier: suspectedClassifier });
  ctx.sceneState.tactilePaths = [L_TACTILE_PATH];
  Object.assign(ctx.playerState, { x: 9, z: -10, heading: 0, surface: 'unknown', speed: 0 });
  ctx.coreBus.emit(EVENTS.SESSION_START, { sceneId: 'refresh2' });
  ctx.coreBus.emit('sound:footstep', { surface: 'unknown' });
  let ev = ctx.soundBus.getActive(ctx.now()).find((e) => e.category === 'footstep_blind');
  assert.ok(ev);
  assert.equal(ev.blindPathStatus, 'suspected');
  assertAngle(ev.directionAngle, 90, '疑似盲道：面向北，东向盲道在右');

  // 原地转身朝东 → 疑似事件也一帧对齐
  Object.assign(ctx.playerState, { heading: 90 });
  ctx.coreBus.emit(EVENTS.PLAYER_MOVED, { ...ctx.playerState });
  ev = ctx.soundBus.getActive(ctx.now()).find((e) => e.category === 'footstep_blind');
  assertAngle(ev.directionAngle, 0, '疑似盲道转身后沿东向盲道');
  assert.equal(ev.directionArrow, '^');

  // 提示砖（tactile_turn）：拐角处朝东北 60° → 沿出弯东向切线 +30°；转身朝北后回到 0°
  const turnCtx = setup();
  turnCtx.sceneState.tactilePaths = [L_TACTILE_PATH];
  Object.assign(turnCtx.playerState, { x: 0, z: -10, heading: 60 });
  turnCtx.coreBus.emit(EVENTS.SESSION_START, { sceneId: 'refresh3' });
  turnCtx.coreBus.emit('sound:footstep', { surface: 'tactile_turn' });
  let turn = turnCtx.soundBus.getActive(turnCtx.now()).find((e) => e.subCategory === 'turn');
  assert.ok(turn);
  assertAngle(turn.directionAngle, 30, '提示砖初始：沿出弯切线 +30°');
  Object.assign(turnCtx.playerState, { heading: 0 });
  turnCtx.coreBus.emit(EVENTS.PLAYER_MOVED, { ...turnCtx.playerState });
  turn = turnCtx.soundBus.getActive(turnCtx.now()).find((e) => e.subCategory === 'turn');
  assertAngle(turn.directionAngle, 0, '提示砖转身朝北后沿入弯切线 0°');
  assert.ok(Math.abs(turn.sourcePosition.x - 0) < 1e-9);
  assert.ok(Math.abs(turn.sourcePosition.z - (-10.5)) < 1e-9, '提示砖 sourcePosition 也沿切线提前 0.5m');
  turnCtx.adapter.dispose();
  ctx.adapter.dispose();
});
