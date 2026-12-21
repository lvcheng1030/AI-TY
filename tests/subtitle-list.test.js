import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SoundEventBus } from '../src/core/sound-event-bus.js';
import { SubtitleMapper } from '../src/part-a-subtitles/subtitle-mapper.js';
import { SubtitleListRenderer } from '../src/part-a-subtitles/subtitle-list-renderer.js';
import { loadRepoConfigs } from './sound-test-helpers.js';

const { soundMap, subtitleMap } = loadRepoConfigs();

function setup() {
  let now = 2_000_000;
  const bus = new SoundEventBus({ soundMap, now: () => now });
  const mapper = new SubtitleMapper({ subtitleMap, soundMap });
  const renderer = new SubtitleListRenderer({ mapper });
  return {
    bus, mapper, renderer,
    advance: (ms) => { now += ms; },
    now: () => now
  };
}

test('四类声音映射为 Minecraft 风格字幕（方向箭头在左/右/前）', () => {
  const { bus, mapper } = setup();
  const a = mapper.map(bus.publish({ category: 'classmates', subCategory: 'chatter', directionAngle: -90 }));
  assert.equal(a.formatted, '< 同学：喧闹');

  const b = mapper.map(bus.publish({ category: 'car_horn', subCategory: 'short', directionAngle: 90 }));
  assert.equal(b.formatted, '汽车：鸣笛 >');

  const c = mapper.map(bus.publish({ category: 'footstep_normal', subCategory: 'single', directionAngle: 0 }));
  assert.equal(c.formatted, '^ 人行道：脚步声');

  const d = mapper.map(bus.publish({
    category: 'footstep_blind', subCategory: 'cane', directionAngle: 0,
    surfaceType: 'tactile', isBlindPathFootstep: true
  }));
  assert.equal(d.formatted, '^ 盲道：导盲砖敲击');
  assert.equal(d.blindPath, true);
});

test('盲道各字幕变体：脚步声/导盲砖敲击/疑似/疑似敲击', () => {
  const { mapper, bus } = setup();
  const plain = mapper.map(bus.publish({
    category: 'footstep_blind', subCategory: 'footstep_plain', directionAngle: 90,
    surfaceType: 'tactile', isBlindPathFootstep: true
  }));
  assert.equal(plain.formatted, '盲道：脚步声 >');

  const suspected = mapper.map(bus.publish({
    category: 'footstep_blind', subCategory: 'footstep', directionAngle: -90,
    isBlindPathFootstep: true, blindPathStatus: 'suspected'
  }));
  assert.equal(suspected.formatted, '< 盲道：疑似脚步声');
  assert.equal(suspected.suspected, true);

  const suspectedCane = mapper.map(bus.publish({
    category: 'footstep_blind', subCategory: 'cane', directionAngle: 60,
    isBlindPathFootstep: true, blindPathStatus: 'suspected'
  }));
  assert.equal(suspectedCane.formatted, '盲道：疑似导盲砖敲击 >');
});

test('普通脚步与盲道脚步同时出现：两行都在，按优先级盲道在前且不合并', () => {
  const { bus, renderer, now } = setup();
  bus.publish({
    category: 'footstep_normal', subCategory: 'single', sourceName: '人行道',
    surfaceType: 'concrete', directionAngle: 0
  });
  bus.publish({
    category: 'footstep_blind', subCategory: 'footstep', sourceName: '盲道',
    surfaceType: 'tactile', isBlindPathFootstep: true, directionAngle: 0
  });
  const rows = renderer.update(bus.getActive(now()), now());
  assert.equal(rows.length, 2);
  assert.equal(rows[0].category, 'footstep_blind');
  assert.equal(rows[0].formatted, '^ 【盲道】脚步声');
  assert.equal(rows[0].blindPath, true);
  assert.equal(rows[1].category, 'footstep_normal');
  assert.equal(rows[1].formatted, '^ 人行道：脚步声');
  assert.equal(rows[1].blindPath, false);
});

test('同类短时重复合并为一行，TTL 过期后从列表消失', () => {
  const { bus, renderer, advance, now } = setup();
  bus.publish({ category: 'classmates', subCategory: 'chatter', directionAngle: -60, distance: 8 });
  advance(400);
  bus.publish({ category: 'classmates', subCategory: 'chatter', directionAngle: -70, distance: 7 });
  let rows = renderer.update(bus.getActive(now()), now());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].formatted, '< 同学：喧闹');

  advance(3700);
  rows = renderer.update(bus.getActive(now()), now());
  assert.equal(rows.length, 0);
});

test('最多 maxLines 行（默认 8），高优先级优先保留', () => {
  const { bus, renderer, now } = setup();
  const directions = [-90, 90, 0, 180];
  const specs = [
    { category: 'footstep_normal', subCategory: 'single', sourceName: '人行道' },
    { category: 'classmates', subCategory: 'chatter', sourceName: '同学' },
    { category: 'footstep_blind', subCategory: 'footstep', sourceName: '盲道', isBlindPathFootstep: true, surfaceType: 'tactile' },
    { category: 'car_horn', subCategory: 'short', sourceName: '汽车' }
  ];
  for (const spec of specs) {
    for (const directionAngle of directions) {
      bus.publish({ ...spec, directionAngle });
    }
  }
  const rows = renderer.update(bus.getActive(now()), now());
  assert.equal(rows.length, subtitleMap.display.maxLines);
  assert.ok(rows.every((r) => r.category === 'car_horn' || r.category === 'footstep_blind'));
});
