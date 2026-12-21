import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SoundEventBus } from '../src/core/sound-event-bus.js';
import { BlindPathClassifier } from '../src/core/blind-path-classifier.js';
import { SubtitleMapper } from '../src/part-a-subtitles/subtitle-mapper.js';
import { SubtitleListRenderer } from '../src/part-a-subtitles/subtitle-list-renderer.js';
import { SoundprintRenderer } from '../src/part-b-soundprint/soundprint-renderer.js';
import { AccessibilityLayer } from '../src/accessibility/accessibility-layer.js';
import { loadRepoConfigs, memoryStorage } from './sound-test-helpers.js';

const { soundMap, subtitleMap, soundprintStyle } = loadRepoConfigs();

function setup() {
  let now = 4_000_000;
  const soundBus = new SoundEventBus({ soundMap, now: () => now });
  const mapper = new SubtitleMapper({ subtitleMap, soundMap });
  const subtitleRenderer = new SubtitleListRenderer({ mapper });
  const soundprintRenderer = new SoundprintRenderer({ style: soundprintStyle, now: () => now });
  const storage = memoryStorage();
  const calls = { vibrate: [], audioCue: [] };
  const accessibility = new AccessibilityLayer({
    soundBus,
    subtitleRenderer,
    soundprintRenderer,
    config: soundMap.accessibility,
    storage,
    vibrate: (pattern) => { calls.vibrate.push(pattern); return true; },
    audioCue: (event) => { calls.audioCue.push(event); return true; }
  });
  return {
    soundBus, mapper, subtitleRenderer, soundprintRenderer, accessibility, storage, calls,
    now: () => now,
    advance: (ms) => { now += ms; }
  };
}

test('四个开关默认全关；字幕与声纹可独立开关并持久化', () => {
  const { accessibility, subtitleRenderer, soundprintRenderer, storage } = setup();
  assert.deepEqual(accessibility.getState(), {
    subtitles: false, soundprint: false, vibration: false, audioCue: false
  });
  assert.equal(subtitleRenderer.enabled, false);
  assert.equal(soundprintRenderer.enabled, false);

  accessibility.setEnabled('subtitles', true);
  assert.equal(subtitleRenderer.enabled, true);
  assert.equal(soundprintRenderer.enabled, false);
  accessibility.setEnabled('soundprint', true);
  assert.equal(subtitleRenderer.enabled, true);
  assert.equal(soundprintRenderer.enabled, true);
  accessibility.setEnabled('subtitles', false);
  assert.equal(subtitleRenderer.enabled, false);
  assert.equal(soundprintRenderer.enabled, true);

  const restored = new AccessibilityLayer({
    soundBus: null,
    subtitleRenderer: null,
    soundprintRenderer: null,
    config: soundMap.accessibility,
    storage
  });
  assert.equal(restored.getState().soundprint, true);
  assert.equal(restored.getState().subtitles, false);
});

test('键盘快捷键 Alt+1/2/3/4 切换对应开关', () => {
  const { accessibility } = setup();
  let prevented = 0;
  const press = (code) => accessibility.handleKeyDown({
    altKey: true, ctrlKey: false, shiftKey: false, metaKey: false,
    code, preventDefault: () => { prevented += 1; }, target: null
  });
  assert.equal(press('Digit1'), true);
  assert.equal(accessibility.getState().subtitles, true);
  assert.equal(press('Digit2'), true);
  assert.equal(accessibility.getState().soundprint, true);
  assert.equal(press('Digit3'), true);
  assert.equal(accessibility.getState().vibration, true);
  assert.equal(press('Digit4'), true);
  assert.equal(accessibility.getState().audioCue, true);
  assert.equal(prevented, 4);
  // 非快捷键不拦截
  assert.equal(accessibility.handleKeyDown({ altKey: false, code: 'Digit1', preventDefault() {} }), false);
});

test('振动开关：确认/疑似盲道给出不同模式，普通脚步不振动', () => {
  const { soundBus, accessibility, calls, now } = setup();
  accessibility.setEnabled('vibration', true);
  soundBus.publish({
    category: 'footstep_blind', subCategory: 'footstep', directionAngle: 0,
    surfaceType: 'tactile', isBlindPathFootstep: true, blindPathStatus: 'confirmed'
  });
  assert.deepEqual(calls.vibrate[0], [30, 20, 30]);

  soundBus.publish({
    category: 'footstep_blind', subCategory: 'cane', directionAngle: -60,
    isBlindPathFootstep: true, blindPathStatus: 'suspected', timestamp: now() + 1
  });
  assert.deepEqual(calls.vibrate[1], [18]);

  const before = calls.vibrate.length;
  soundBus.publish({
    category: 'footstep_normal', subCategory: 'single', directionAngle: 90,
    surfaceType: 'concrete', isBlindPathFootstep: false
  });
  assert.equal(calls.vibrate.length, before);
});

test('音频提示开关：只在高优先级/盲道事件响，普通脚步不响', () => {
  const { soundBus, accessibility, calls } = setup();
  accessibility.setEnabled('audioCue', true);
  soundBus.publish({ category: 'footstep_normal', subCategory: 'single', directionAngle: 0, distance: 2 });
  assert.equal(calls.audioCue.length, 0);
  soundBus.publish({ category: 'classmates', subCategory: 'chatter', directionAngle: -90, distance: 8 });
  assert.equal(calls.audioCue.length, 0);
  soundBus.publish({ category: 'car_horn', subCategory: 'short', directionAngle: 90, distance: 6 });
  assert.equal(calls.audioCue.length, 1);
  soundBus.publish({
    category: 'footstep_blind', subCategory: 'footstep', directionAngle: 30, distance: 3,
    surfaceType: 'tactile', isBlindPathFootstep: true
  });
  assert.equal(calls.audioCue.length, 2);
});

test('双模态同时开启：四类事件在字幕列表与声纹 HUD 中同时可见', () => {
  const { soundBus, subtitleRenderer, soundprintRenderer, accessibility, now } = setup();
  accessibility.setEnabled('subtitles', true);
  accessibility.setEnabled('soundprint', true);
  soundBus.publish({ category: 'classmates', subCategory: 'chatter', directionAngle: -90, distance: 8 });
  soundBus.publish({ category: 'car_horn', subCategory: 'short', directionAngle: 90, distance: 6 });
  soundBus.publish({ category: 'footstep_normal', subCategory: 'single', directionAngle: 0, distance: 3 });
  soundBus.publish({
    category: 'footstep_blind', subCategory: 'footstep', directionAngle: 45, distance: 3,
    surfaceType: 'tactile', isBlindPathFootstep: true
  });
  const active = soundBus.getActive(now());
  const rows = subtitleRenderer.update(active, now());
  const items = soundprintRenderer.update(active, now());

  assert.equal(rows.length, 4);
  assert.equal(items.length, 4);
  const texts = rows.map((r) => r.formatted);
  assert.ok(texts.includes('< 同学：喧闹'));
  assert.ok(texts.includes('汽车：鸣笛 >'));
  assert.ok(texts.includes('^ 人行道：脚步声'));
  assert.ok(texts.some((t) => t.includes('【盲道】脚步声')));

  const print = Object.fromEntries(items.map((i) => [i.category, i]));
  assert.equal(print.footstep_blind.doubleRing, true);
  assert.equal(print.footstep_normal.doubleRing, false);

  // 关掉字幕，声纹仍可用；再关声纹，两者都隐藏但事件总线仍在
  accessibility.setEnabled('subtitles', false);
  assert.equal(subtitleRenderer.enabled, false);
  assert.equal(soundprintRenderer.enabled, true);
  accessibility.setEnabled('soundprint', false);
  assert.equal(subtitleRenderer.enabled, false);
  assert.equal(soundprintRenderer.enabled, false);
});
