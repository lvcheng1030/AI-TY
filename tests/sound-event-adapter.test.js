import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSoundEventAdapter } from '../src/sound/sound-event-adapter.js';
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
    soundBus, coreBus, playerState, adapter,
    now: () => now,
    advance: (ms) => { now += ms; }
  };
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
