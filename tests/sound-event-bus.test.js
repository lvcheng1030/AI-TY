import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SoundEventBus } from '../src/core/sound-event-bus.js';
import { loadRepoConfigs } from './sound-test-helpers.js';

const { soundMap } = loadRepoConfigs();

function makeBus(options = {}) {
  let now = 1_000_000;
  const bus = new SoundEventBus({ soundMap, now: () => now, ...options });
  return { bus, setNow: (v) => { now = v; }, advance: (ms) => { now += ms; } };
}

test('publish 填充默认值（方向/优先级/TTL/波形），TTL 到期自动移除', () => {
  const { bus, advance } = makeBus();
  const e = bus.publish({ category: 'car_horn', directionAngle: 90, distance: 5 });
  assert.equal(e.category, 'car_horn');
  assert.equal(e.directionLabel, 'R');
  assert.equal(e.directionArrow, '>');
  assert.equal(e.priority, 80);
  assert.equal(e.ttl, 2200);
  assert.equal(e.waveformProfile, 'spike');
  assert.equal(bus.size, 1);

  advance(2000);
  assert.equal(bus.getActive().length, 1);
  advance(300);
  assert.equal(bus.getActive().length, 0);
});

test('同类同向短时重复合并：同一 eventId、mergeCount 增加、TTL 刷新', () => {
  const { bus, advance } = makeBus();
  const a = bus.publish({
    category: 'classmates', subCategory: 'chatter', sourceName: '同学',
    directionAngle: -60, distance: 8, intensity: 0.5
  });
  advance(500);
  const b = bus.publish({
    category: 'classmates', subCategory: 'chatter', sourceName: '同学',
    directionAngle: -70, distance: 6, intensity: 0.9
  });
  assert.equal(b.eventId, a.eventId);
  assert.equal(b.mergeCount, 1);
  assert.equal(b.intensity, 0.9);
  assert.equal(bus.size, 1);

  // 过了原事件 TTL，但合并刷新过，仍然存活
  advance(1500);
  assert.equal(bus.getActive().length, 1);
  advance(4000);
  assert.equal(bus.getActive().length, 0);
});

test('方向不同不合并；超过合并窗口后另起新事件', () => {
  const { bus, advance } = makeBus();
  const left = bus.publish({ category: 'classmates', directionAngle: -90 });
  const right = bus.publish({ category: 'classmates', directionAngle: 90 });
  assert.notEqual(left.eventId, right.eventId);
  assert.equal(bus.size, 2);

  advance(2000); // 默认 classmates 合并窗口 1200ms，已超
  const again = bus.publish({ category: 'classmates', directionAngle: -90 });
  assert.notEqual(again.eventId, left.eventId);
});

test('普通脚步与盲道脚步同时存在：分别保留、不合并，盲道优先级更高', () => {
  const { bus } = makeBus();
  const normal = bus.publish({
    category: 'footstep_normal', subCategory: 'single', sourceName: '人行道',
    surfaceType: 'concrete', directionAngle: 0
  });
  const blind = bus.publish({
    category: 'footstep_blind', subCategory: 'footstep', sourceName: '盲道',
    surfaceType: 'tactile', isBlindPathFootstep: true, directionAngle: 0
  });
  assert.notEqual(normal.eventId, blind.eventId);
  assert.equal(normal.isBlindPathFootstep, false);
  assert.equal(blind.isBlindPathFootstep, true);
  assert.ok(blind.priority > normal.priority);
  const active = bus.getActive();
  assert.equal(active.length, 2);
  assert.deepEqual(active.map((e) => e.category).sort(), ['footstep_blind', 'footstep_normal']);

  // 再发一次盲道脚步 → 合并到盲道事件，不会影响普通脚步
  const again = bus.publish({
    category: 'footstep_blind', subCategory: 'footstep', sourceName: '盲道',
    surfaceType: 'tactile', isBlindPathFootstep: true, directionAngle: 0
  });
  assert.equal(again.eventId, blind.eventId);
  assert.equal(bus.getActive().length, 2);
});

test('超过 maxEvents 时淘汰优先级最低/最早的事件', () => {
  const { bus } = makeBus({ maxEvents: 3 });
  bus.publish({ category: 'footstep_normal', subCategory: 'single', sourceName: 'A', directionAngle: 0 });
  bus.publish({ category: 'classmates', subCategory: 'chatter', sourceName: 'B', directionAngle: 0 });
  bus.publish({ category: 'car_horn', subCategory: 'short', sourceName: 'C', directionAngle: 0 });
  bus.publish({
    category: 'footstep_blind', subCategory: 'footstep', sourceName: 'D',
    isBlindPathFootstep: true, directionAngle: 0
  });
  const cats = bus.getActive().map((e) => e.category);
  assert.equal(cats.length, 3);
  assert.ok(!cats.includes('footstep_normal'));
  assert.ok(cats.includes('footstep_blind'));
});

test('订阅者能收到 publish 与 merge 通知，订阅者抛错不影响 bus', () => {
  const { bus } = makeBus();
  const metaTypes = [];
  const off = bus.subscribe((ev, meta) => { metaTypes.push(meta.type); throw new Error('boom'); });
  bus.publish({ category: 'car_horn', directionAngle: 90 });
  bus.publish({ category: 'car_horn', directionAngle: 90 });
  assert.deepEqual(metaTypes, ['publish', 'merge']);
  off();
});
