import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseYaml } from '../src/config/simple-yaml.js';
import { loadRepoConfigs } from './sound-test-helpers.js';

test('外部配置能解析：类别、字幕模板、声纹样式三处齐全', () => {
  const { soundMap, subtitleMap, soundprintStyle } = loadRepoConfigs();
  const categories = Object.keys(soundMap.categories);
  assert.ok(categories.includes('classmates'));
  assert.ok(categories.includes('car_horn'));
  assert.ok(categories.includes('footstep_normal'));
  assert.ok(categories.includes('footstep_blind'));
  for (const category of categories) {
    assert.ok(subtitleMap.categories[category], `subtitle_map 缺少类别 ${category}`);
    assert.ok(soundprintStyle.categories[category], `soundprint_style 缺少类别 ${category}`);
  }
  assert.equal(subtitleMap.display.maxLines, 8);
  assert.ok(soundMap.direction.centerDeg > 0);
});

test('新增类别：阅览室翻书 / 写字，以及盲道提示砖子类', () => {
  const { soundMap, subtitleMap } = loadRepoConfigs();
  assert.ok(soundMap.categories.page_turn);
  assert.ok(soundMap.categories.writing);
  assert.ok(subtitleMap.categories.page_turn);
  assert.ok(subtitleMap.categories.writing);
  assert.ok(subtitleMap.categories.footstep_blind.turn.includes('提示砖'));
});

test('subtitle_map 含需求要求的四条盲道文案', () => {
  const { subtitleMap } = loadRepoConfigs();
  const blind = subtitleMap.categories.footstep_blind;
  const all = Object.values(blind);
  for (const required of ['盲道：脚步声', '盲道：导盲砖敲击', '【盲道】脚步声', '盲道：疑似脚步声']) {
    assert.ok(all.includes(required), `缺少表情：${required}`);
  }
});

test('YAML 子集解析器支持行内数组与注释', () => {
  const parsed = parseYaml(`
    # 注释
    a: [30, 20, 30]
    b:
      - concrete
      - grass
    c: "同学：喧闹"  # 行尾注释
    flag: true
  `);
  assert.deepEqual(parsed.a, [30, 20, 30]);
  assert.deepEqual(parsed.b, ['concrete', 'grass']);
  assert.equal(parsed.c, '同学：喧闹');
  assert.equal(parsed.flag, true);
});
