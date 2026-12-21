import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BlindPathClassifier } from '../src/core/blind-path-classifier.js';
import { loadRepoConfigs } from './sound-test-helpers.js';

const { soundMap } = loadRepoConfigs();
const classifier = new BlindPathClassifier(soundMap.classifier);

test('路面是导盲砖 → 直接确认盲道，不依赖音频猜', () => {
  const r = classifier.classify({ surfaceType: 'tactile' });
  assert.equal(r.isBlindPathFootstep, true);
  assert.equal(r.blindPathStatus, 'confirmed');
  assert.ok(r.confidence >= 0.9);
});

test('圆点提示砖（tactile_turn）也确认盲道，不误判成普通路面', () => {
  const r = classifier.classify({ surfaceType: 'tactile_turn' });
  assert.equal(r.isBlindPathFootstep, true);
  assert.equal(r.blindPathStatus, 'confirmed');
  assert.ok(r.confidence >= 0.9);
});

test('水泥/草地普通路面 → 普通脚步，不误报', () => {
  for (const surfaceType of ['concrete', 'grass']) {
    const r = classifier.classify({ surfaceType });
    assert.equal(r.isBlindPathFootstep, false);
    assert.equal(r.blindPathStatus, 'normal');
    assert.ok(r.confidence < 0.1);
  }
});

test('路面未知 + 较强高频瞬态/敲击特征 → 只能判疑似，不能确认', () => {
  const r = classifier.classify({
    surfaceType: 'unknown',
    transientType: 'sharp',
    frequencyBand: 'high',
    clickiness: 0.6,
    rhythmStability: 0.6
  });
  assert.equal(r.isBlindPathFootstep, true);
  assert.equal(r.blindPathStatus, 'suspected');
  assert.ok(r.confidence >= 0.55 && r.confidence < 0.80);
  assert.ok(r.reasons.includes('surface:unknown'));
  assert.ok(r.reasons.includes('transient:sharp'));
});

test('路面未知且特征弱 → 普通，不报盲道', () => {
  const r = classifier.classify({
    surfaceType: 'unknown',
    transientType: 'soft',
    frequencyBand: 'low',
    clickiness: 0.1,
    rhythmStability: 0.2,
    reflection: 'dull'
  });
  assert.equal(r.isBlindPathFootstep, false);
  assert.equal(r.blindPathStatus, 'normal');
});

test('拐杖敲击：导盲砖上置信度更高；未知路面仍只判疑似', () => {
  const tactile = classifier.classify({ surfaceType: 'tactile', isCaneTap: true });
  assert.equal(tactile.blindPathStatus, 'confirmed');
  assert.ok(tactile.confidence > 0.97);

  const unknown = classifier.classify({
    surfaceType: 'unknown', isCaneTap: true,
    transientType: 'sharp', frequencyBand: 'high',
    clickiness: 0.9, rhythmStability: 0.9, reflection: 'crisp'
  });
  assert.equal(unknown.blindPathStatus, 'suspected');
  assert.equal(unknown.isBlindPathFootstep, true);
});
