import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SoundEventBus } from '../src/core/sound-event-bus.js';
import { SoundprintRenderer } from '../src/part-b-soundprint/soundprint-renderer.js';
import { WaveformEnvelope } from '../src/part-b-soundprint/waveform-envelope.js';
import { loadRepoConfigs } from './sound-test-helpers.js';

const { soundMap, soundprintStyle } = loadRepoConfigs();

function setup(styleOverride = null) {
  let now = 3_000_000;
  const bus = new SoundEventBus({ soundMap, now: () => now });
  const style = styleOverride || soundprintStyle;
  const renderer = new SoundprintRenderer({ style, now: () => now });
  return { bus, renderer, now: () => now };
}

test('四类声源均生成声纹项，盲道与普通脚步的纹理/图标/形状明显不同', () => {
  const { bus, renderer, now } = setup();
  bus.publish({ category: 'classmates', subCategory: 'chatter', directionAngle: -90, distance: 8 });
  bus.publish({ category: 'car_horn', subCategory: 'short', directionAngle: 90, distance: 6 });
  bus.publish({ category: 'footstep_normal', subCategory: 'single', directionAngle: 0, distance: 3 });
  bus.publish({
    category: 'footstep_blind', subCategory: 'footstep', directionAngle: 45, distance: 3,
    surfaceType: 'tactile', isBlindPathFootstep: true
  });
  const items = renderer.update(bus.getActive(now()), now());
  assert.equal(items.length, 4);
  const byCat = Object.fromEntries(items.map((i) => [i.category, i]));
  for (const cat of ['classmates', 'car_horn', 'footstep_normal', 'footstep_blind']) {
    assert.ok(byCat[cat], `缺少 ${cat}`);
    assert.ok(byCat[cat].envelopePath && byCat[cat].arcPath);
  }
  // 盲道：双环 + 点阵 + 菱形 + "盲道" 标签（不是只靠颜色）
  assert.equal(byCat.footstep_blind.doubleRing, true);
  assert.equal(byCat.footstep_blind.dotTexture, true);
  assert.equal(byCat.footstep_blind.icon, 'diamond');
  assert.ok(byCat.footstep_blind.labelText.includes('盲道'));
  assert.notEqual(byCat.footstep_blind.texturePath, null);
  // 普通脚步：单环、无点阵、圆点图标
  assert.equal(byCat.footstep_normal.doubleRing, false);
  assert.equal(byCat.footstep_normal.dotTexture, false);
  assert.equal(byCat.footstep_normal.icon, 'dot');
  assert.notEqual(byCat.footstep_normal.color, byCat.footstep_blind.color);
  // 喇叭：三角图标、高振幅尖峰
  assert.equal(byCat.car_horn.icon, 'triangle');
  assert.equal(byCat.car_horn.waveform, 'spike');
  // 喧闹：范围更宽的云状
  assert.equal(byCat.classmates.icon, 'dots');
  assert.equal(byCat.classmates.waveform, 'cloud');
});

test('距离衰减：越近越亮、越大、越靠近中心；越远越淡、越小、越靠外', () => {
  const { bus, renderer, now } = setup();
  bus.publish({ category: 'footstep_normal', subCategory: 'single', directionAngle: -90, distance: 3 });
  bus.publish({ category: 'footstep_normal', subCategory: 'single', directionAngle: 90, distance: 18 });
  const items = renderer.update(bus.getActive(now()), now());
  const near = items.find((i) => i.angle < 0);
  const far = items.find((i) => i.angle > 0);
  assert.ok(near && far);
  assert.ok(near.opacity > far.opacity);
  assert.ok(near.scale > far.scale);
  assert.ok(near.radius < far.radius);
  assert.ok(near.envelopeHeight > far.envelopeHeight);
});

test('方向聚类：同类别同方向合并并标注 ×N；盲道与普通脚步仍各自独立', () => {
  const { bus, renderer, now } = setup();
  bus.publish({ category: 'classmates', subCategory: 'chatter', directionAngle: -10, distance: 8 });
  bus.publish({ category: 'classmates', subCategory: 'talk', directionAngle: 5, distance: 8 });
  bus.publish({ category: 'footstep_normal', subCategory: 'single', directionAngle: 0, distance: 2 });
  bus.publish({
    category: 'footstep_blind', subCategory: 'footstep', directionAngle: 0, distance: 2,
    surfaceType: 'tactile', isBlindPathFootstep: true
  });
  const items = renderer.update(bus.getActive(now()), now());
  assert.equal(items.length, 3);
  const chatter = items.find((i) => i.category === 'classmates');
  assert.equal(chatter.count, 2);
  assert.ok(chatter.labelText.includes('×2'));
  assert.equal(items.filter((i) => i.category === 'footstep_normal').length, 1);
  assert.equal(items.filter((i) => i.category === 'footstep_blind').length, 1);
});

test('疑似盲道：虚线弧、半透明、带“疑似”标签；与确认盲道分开显示', () => {
  const { bus, renderer, now } = setup();
  bus.publish({
    category: 'footstep_blind', subCategory: 'suspected', directionAngle: 10, distance: 6,
    isBlindPathFootstep: true, blindPathStatus: 'suspected'
  });
  bus.publish({
    category: 'footstep_blind', subCategory: 'footstep', directionAngle: 20, distance: 6,
    surfaceType: 'tactile', isBlindPathFootstep: true, blindPathStatus: 'confirmed'
  });
  const items = renderer.update(bus.getActive(now()), now());
  assert.equal(items.length, 2);
  const suspected = items.find((i) => i.suspected);
  const confirmed = items.find((i) => !i.suspected);
  assert.ok(suspected.dashArray);
  assert.ok(suspected.labelText.includes('疑似'));
  assert.ok(suspected.opacity < confirmed.opacity);
  assert.equal(confirmed.dashArray, null);
});

test('超过 maxItems 时按优先级保留；声纹包络形状按类别不同', () => {
  const style = {
    ...soundprintStyle,
    clustering: { ...soundprintStyle.clustering, maxItems: 2 }
  };
  const { bus, renderer, now } = setup(style);
  bus.publish({ category: 'footstep_normal', subCategory: 'single', directionAngle: 0, distance: 3 });
  bus.publish({ category: 'classmates', subCategory: 'chatter', directionAngle: -90, distance: 8 });
  bus.publish({ category: 'car_horn', subCategory: 'short', directionAngle: 90, distance: 6 });
  bus.publish({
    category: 'footstep_blind', subCategory: 'footstep', directionAngle: 30, distance: 3,
    surfaceType: 'tactile', isBlindPathFootstep: true
  });
  const items = renderer.update(bus.getActive(now()), now());
  assert.equal(items.length, 2);
  assert.deepEqual(items.map((i) => i.category).sort(), ['car_horn', 'footstep_blind']);

  const spike = new WaveformEnvelope({ profile: 'spike', samples: 24, amplitude: 1, intensity: 0.8, seed: 'x' }).build();
  const cloud = new WaveformEnvelope({ profile: 'cloud', samples: 24, amplitude: 1, intensity: 0.8, seed: 'x' }).build();
  const pulse = new WaveformEnvelope({ profile: 'pulse', samples: 24, amplitude: 1, intensity: 0.8, seed: 'x' }).build();
  const tactile = new WaveformEnvelope({ profile: 'tactile_spike', samples: 24, amplitude: 1, intensity: 0.8, seed: 'x' }).build();
  assert.ok(Math.max(...spike) > Math.max(...pulse));
  assert.ok(Math.max(...tactile) > Math.max(...cloud));
  assert.ok(tactile.filter((v) => v > 0.5).length >= 2, '盲道包络应有多个尖锐瞬态峰');
});
