/**
 * 主关卡 · 盲文告示牌（3 选 1）—— 纯 Node 测试
 *
 * 运行：node --test tests/braille-signs.test.js
 *
 * 覆盖：
 *   - scene1.json 三块牌的 braille / answer 数据
 *   - buildOptions：3 项、含正确项、不重复、干扰项来自另两块牌、不修改入参
 *   - Unicode 盲文 → 行优先 2×3 点阵的纯函数
 *   - 走远自动关闭的距离判定
 *   - tasks.js 接线：带 braille → 只发 sign:braille（不念中文、不立即完成）；
 *     completeReadSign(signId) 才完成对应 read 任务且只完成一次；
 *     没有 braille 的牌子仍走旧逻辑。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import {
  buildOptions,
  shuffle,
  cellBits,
  splitBrailleWords,
  countBrailleCells,
  distanceToSign,
  shouldAutoClose,
  isBrailleSign,
  DOT_ORDER,
  WALK_AWAY_RADIUS
} from '../src/game/braille-signs-logic.js';
import { EVENTS, INTENTS } from '../src/core/contracts.js';
import { bus, emit } from '../src/core/bus.js';
import * as scene from '../src/world/scene.js';
import * as tasks from '../src/game/tasks.js';
import { encodeBraille } from '../src/ui/braille-chart.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const scene1 = JSON.parse(readFileSync(resolve(HERE, '../content/scene1.json'), 'utf8'));
const allSigns = scene1.signs;
// 三关版在 scene1 新增了一张非盲文的「夜间借阅条」告示牌（sign_slip）；
// 只把带 braille 字段的三块告示牌送入盲文答题测试。
const signs = allSigns.filter(isBrailleSign);

/** 小而稳的带种子 PRNG，用来证明「洗牌不是永远同一个位置」。 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------- 场景数据 ------------------------- */

test('scene1：3 块告示牌都有盲文拼音（非汉字）与中文原意', () => {
  assert.equal(allSigns.length, 4);
  const slip = allSigns.find((s) => s.id === 'sign_slip');
  assert.ok(slip && !isBrailleSign(slip), '第三关剧情用的 sign_slip 仍是普通读牌，不进入盲文答题');
  assert.equal(slip.line, 'L_SIGN_SLIP');
  assert.equal(signs.length, 3);
  assert.deepEqual(signs.map((s) => s.id), ['sign_guide', 'sign_bikes', 'sign_corner']);

  for (const sign of signs) {
    assert.ok(isBrailleSign(sign), `${sign.id} 应带 braille`);
    assert.match(sign.braille, /^[A-Za-z0-9 ]+$/, `${sign.id} 的 braille 应是大写/小写拼音/数字/空格`);
    assert.ok(!/[\u4e00-\u9fff]/.test(sign.braille), `${sign.id} 的 braille 不能夹汉字`);
    assert.ok(sign.braille.includes(' '), `${sign.id} 的 braille 应空格分词`);

    assert.equal(typeof sign.answer, 'string');
    assert.ok(sign.answer.trim().length > 0, `${sign.id} 应有 answer`);
    assert.match(sign.answer, /[\u4e00-\u9fff]/, `${sign.id} 的 answer 应是中文原意`);

    // 旧字段保留（非盲文场景/旧逻辑兼容）
    assert.equal(typeof sign.line, 'string');
    assert.ok(Array.isArray(sign.pos) && sign.pos.length === 2);
  }

  // 三个原意互不相同，才能互为干扰项
  assert.equal(new Set(signs.map((s) => s.answer)).size, 3);

  // lead 确认：总任务数保持 3；唯一的 read 任务仍是 sign_bikes
  assert.equal(scene1.tasks.length, 3);
  const readTasks = scene1.tasks.filter((t) => t.type === 'read');
  assert.deepEqual(readTasks.map((t) => t.signId), ['sign_bikes']);
  assert.equal(readTasks[0].id, 'read_bikes_sign');
});

/* ------------------------- buildOptions ------------------------- */

test('buildOptions：真实数据永远是 3 项、含正确项、不重复、干扰项来自另两块牌', () => {
  const before = JSON.stringify(signs);
  const allAnswers = new Set(signs.map((s) => s.answer));
  const seenPositions = new Set();

  for (const sign of signs) {
    for (let seed = 1; seed <= 40; seed++) {
      const rng = mulberry32(seed * 7919);
      const { options, correctIndex } = buildOptions(signs, sign, rng);

      assert.equal(options.length, 3);
      assert.equal(new Set(options).size, 3, '三个选项必须互不相同');
      assert.ok(options.includes(sign.answer), '必须含正确项');
      assert.equal(options[correctIndex], sign.answer);
      assert.ok(correctIndex >= 0 && correctIndex < 3);
      for (const opt of options) {
        assert.ok(allAnswers.has(opt), `选项「${opt}」应来自三块牌的中文原意`);
      }
      // 正确项 + 另外两个原意，正好是全集
      assert.deepEqual(new Set(options), allAnswers);
      seenPositions.add(correctIndex);
    }
  }

  assert.deepEqual([...seenPositions].sort(), [0, 1, 2], '洗牌后正确项应能出现在任意位置');
  assert.equal(JSON.stringify(signs), before, 'buildOptions 不得修改入参');
});

test('buildOptions：自带 wrong 优先；重复/不足时兜底仍给 3 个不重复选项；缺 answer 返回空', () => {
  const base = [
    { id: 'a', answer: '甲' },
    { id: 'b', answer: '乙' },
    { id: 'c', answer: '丙' }
  ];

  const withWrong = { ...base[0], wrong: ['错误一', '错误二'] };
  const r1 = buildOptions(base, withWrong, mulberry32(1));
  assert.equal(r1.options.length, 3);
  assert.deepEqual(new Set(r1.options), new Set(['甲', '错误一', '错误二']));
  assert.equal(r1.options[r1.correctIndex], '甲');

  const withOneWrong = { ...base[0], wrong: '错误一' };
  const r2 = buildOptions(base, withOneWrong, mulberry32(2));
  assert.equal(r2.options.length, 3);
  assert.equal(new Set(r2.options).size, 3);
  assert.ok(r2.options.includes('错误一'));
  assert.ok(r2.options.includes('甲'));

  // 其它牌子答案全跟正确项重复 → 用兜底补足 3 个，而不是给出重复项
  const duplicated = [
    { id: 'a', answer: '甲' },
    { id: 'b', answer: '甲' },
    { id: 'c', answer: '甲' }
  ];
  const r3 = buildOptions(duplicated, duplicated[0], mulberry32(3));
  assert.equal(r3.options.length, 3);
  assert.equal(new Set(r3.options).size, 3);
  assert.equal(r3.options[r3.correctIndex], '甲');

  // 正常三选一：正确项放中间时也是同样三个选项
  const r4 = buildOptions(base, base[1], mulberry32(4));
  assert.equal(r4.options[r4.correctIndex], '乙');
  assert.deepEqual(new Set(r4.options), new Set(['甲', '乙', '丙']));

  // 没有 answer：不猜、不崩，返回空
  assert.deepEqual(buildOptions(base, { id: 'x' }), { options: [], correctIndex: -1 });
  assert.deepEqual(buildOptions([], null), { options: [], correctIndex: -1 });
});

test('shuffle：返回新数组、是原数组的排列、不改原数组；rng 异常也不越界', () => {
  const src = [1, 2, 3, 4, 5];
  const snapshot = src.slice();
  const out = shuffle(src, mulberry32(42));
  assert.notEqual(out, src);
  assert.deepEqual(src, snapshot);
  assert.deepEqual(out.slice().sort((a, b) => a - b), snapshot.slice().sort((a, b) => a - b));

  // rng 返回 1（边界）时不能取到 out[i+1]
  const edge = shuffle([1, 2, 3], () => 1);
  assert.equal(edge.length, 3);
  assert.equal(new Set(edge).size, 3);

  assert.deepEqual(shuffle([], Math.random), []);
  assert.deepEqual(shuffle(null, Math.random), []);
});

/* ------------------------- 盲文点阵纯函数 ------------------------- */

test('cellBits：Unicode 盲文 → 行优先 6 位点阵（dot1 dot4 / dot2 dot5 / dot3 dot6）', () => {
  assert.deepEqual([...DOT_ORDER], [0, 3, 1, 4, 2, 5]);

  // ⠁ = dot1
  assert.deepEqual(cellBits('⠁'), [true, false, false, false, false, false]);
  // ⠿ = 六点全亮
  assert.deepEqual(cellBits('⠿'), [true, true, true, true, true, true]);
  // ⠼ = 数字符，dots 3-4-5-6（第 2 列三格 + 第 3 行左）
  assert.deepEqual(cellBits('⠼'), [false, true, false, true, true, true]);
  // ⠚ = j，dots 2-4-5：第 1 行 dot4 亮 / 第 2 行 dot2、dot5 亮 / 第 3 行全灭
  assert.deepEqual(cellBits('⠚'), [false, true, true, true, false, false]);
  // 空盲文格 = 全不亮
  assert.deepEqual(cellBits('\u2800'), [false, false, false, false, false, false]);

  assert.equal(cellBits('A'), null);
  assert.equal(cellBits(' '), null);
  assert.equal(cellBits(''), null);
  assert.equal(cellBits(null), null);
  for (const ch of ['⠁', '⠿', '⠼', '⠚', '\u2800']) {
    assert.equal(cellBits(ch).length, 6);
  }
});

test('splitBrailleWords / countBrailleCells：空格与 U+2800 分词，忽略非盲文字符', () => {
  assert.deepEqual(splitBrailleWords('⠁ ⠃'), [['⠁'], ['⠃']]);
  assert.deepEqual(splitBrailleWords('⠁\u2800⠃'), [['⠁'], ['⠃']]);
  assert.deepEqual(splitBrailleWords('⠁⠃  ⠉\n⠙'), [['⠁', '⠃'], ['⠉'], ['⠙']]);
  assert.deepEqual(splitBrailleWords('  '), []);
  assert.deepEqual(splitBrailleWords(''), []);
  assert.deepEqual(splitBrailleWords(null), []);
  // 非盲文字符（例如编码器漏出来的字母）不画成假点阵
  assert.deepEqual(splitBrailleWords('⠁ X ⠃'), [['⠁'], ['⠃']]);

  assert.equal(countBrailleCells('⠁ ⠃ ⠉'), 3);
  assert.equal(countBrailleCells(''), 0);
  assert.equal(countBrailleCells(null), 0);
});

/* ------------------------- 与 braille-chart 的编码集成 ------------------------- */

test('encodeBraille 集成：三块牌的拼音/数字 → 非空点阵，词数与字母/数字格数符合对照表约定', () => {
  for (const sign of signs) {
    const encoded = encodeBraille(sign.braille);
    assert.equal(typeof encoded, 'string');
    assert.ok(encoded.length > 0, `${sign.id} 应能编码出盲文`);
    assert.match(encoded, /^[\u2800-\u28FF ]+$/, '只应出现 Unicode 盲文字符与空格');
    assert.ok(encoded.includes(' '), '词间空格应保留');

    const words = sign.braille.trim().split(/\s+/);
    const cells = splitBrailleWords(encoded);
    assert.equal(cells.length, words.length, `${sign.id}：编码后的词数应与原文一致`);
    assert.equal(countBrailleCells(encoded), cells.reduce((n, w) => n + w.length, 0));

    // braille-chart 约定：大写字母前加一个大写符（2 格）；小写字母就是 1 格；
    // 连续数字串只加一次数字符（1 格 + 位数）；空格不占格。
    // 牌面已统一改成小写拼音（降难度：不再每格带 ⠠ 大写符，格数约砍一半）。
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const expected = /^\d+$/.test(w)
        ? 1 + w.length
        : [...w].reduce((n, ch) => n + (/[A-Z]/.test(ch) ? 2 : 1), 0);
      assert.equal(cells[i].length, expected, `${sign.id} 第 ${i + 1} 个词「${w}」的格数`);
    }

    // 每个字符都能拆成 6 位点阵（没有混进未知字符）
    for (const w of cells) {
      for (const ch of w) {
        const bits = cellBits(ch);
        assert.ok(Array.isArray(bits) && bits.length === 6, `坏的点阵字符：${ch}`);
      }
    }
  }

  // 「50 M」这一块同时含数字与字母：必须出现数字符与字母；牌面全小写 → 不再有大写符
  const guideEncoded = encodeBraille(signs.find((s) => s.id === 'sign_guide').braille);
  assert.ok(guideEncoded.includes('⠼'), '50 应编码出数字符 ⠼');
  assert.ok(!guideEncoded.includes('⠠'), '小写拼音牌面不应再有大写符 ⠠（降难度）');
  assert.ok(/[a-z]/.test(signs.find((s) => s.id === 'sign_guide').braille), '牌面应是小写拼音');
});

/* ------------------------- 自动关闭距离 ------------------------- */

test('distanceToSign / shouldAutoClose：离开读牌范围后自动关，数据无效不误关', () => {
  const sign = { id: 's', pos: [1.0, -2.5] };
  assert.equal(distanceToSign({ x: 1.0, z: -2.5 }, sign), 0);
  assert.equal(distanceToSign({ x: 1.0, z: -5.5 }, sign), 3);

  // 阈值为半径本身：等于 5.5 不算走开，超过才算
  assert.equal(WALK_AWAY_RADIUS, 5.5);
  assert.equal(shouldAutoClose({ x: 1.0, z: -8.0 }, sign), false);
  assert.equal(shouldAutoClose({ x: 1.0, z: -8.01 }, sign), true);
  assert.equal(shouldAutoClose({ x: 7.0, z: -2.5 }, sign), true);
  assert.equal(shouldAutoClose({ x: 1.0, z: 0 }, sign), false);

  // 无效数据：距离 Infinity，但不因此关闭面板
  assert.equal(distanceToSign(null, sign), Infinity);
  assert.equal(distanceToSign({ x: 0, z: 0 }, null), Infinity);
  assert.equal(distanceToSign({ x: 0, z: 0 }, { pos: [1] }), Infinity);
  assert.equal(shouldAutoClose(null, sign), false);
  assert.equal(shouldAutoClose({ x: 0, z: 0 }, {}), false);

  assert.equal(isBrailleSign({ braille: 'A B' }), true);
  assert.equal(isBrailleSign({ braille: '' }), false);
  assert.equal(isBrailleSign({ braille: '   ' }), false);
  assert.equal(isBrailleSign({}), false);
  assert.equal(isBrailleSign(null), false);
});

/* ------------------------- tasks.js 接线 ------------------------- */

/**
 * 每个用例从干净的总线与场景开始；返回 cleanup 供 finally 调用。
 * （tasks.init() 幂等；init() 里的 rebuild 会让 reset() 读到新场景。）
 */
function setup(json = scene1) {
  bus.clearAll();
  tasks.dispose();
  scene.reset();
  scene.load(json);
  tasks.init();
  tasks.reset();
  return () => {
    tasks.dispose();
    bus.clearAll();
    scene.reset();
  };
}

function readIntent() {
  return {
    name: INTENTS.READ_SIGN,
    confidence: 1,
    utterance: '帮我读一下前方告示牌',
    source: 'voice'
  };
}

test('tasks：带 braille 的牌子 → 只发 sign:braille，不念中文、不立即完成', () => {
  const cleanup = setup();
  try {
    assert.equal(typeof EVENTS.SIGN_BRAILLE, 'string');
    assert.equal(EVENTS.SIGN_BRAILLE, 'sign:braille');

    const log = [];
    bus.on(EVENTS.SIGN_BRAILLE, (p) => log.push(['braille', p && p.signId]));
    bus.on(EVENTS.SPEAK, (p) => log.push(['speak', p && p.lineId]));
    bus.on(EVENTS.TASK_DONE, (p) => log.push(['done', p && p.taskId]));

    // 起点 (0,0)：最近的牌是 sign_guide（带 braille）
    emit(EVENTS.PLAYER_MOVED, { x: 0, z: 0, heading: 0, surface: 'tactile' });
    emit(EVENTS.INTENT, readIntent());

    assert.deepEqual(log, [['braille', 'sign_guide']]);
    assert.equal(tasks.getProgress().done, 0);
    assert.equal(tasks.isDone('read_bikes_sign'), false);
    assert.equal(tasks.completeReadSign('sign_guide'), 0, 'sign_guide 没有 read 任务，不推进');
    assert.equal(tasks.getProgress().done, 0);
  } finally {
    cleanup();
  }
});

test('tasks：sign_bikes → 只发 sign:braille；答对调 completeReadSign 才完成 read_bikes_sign 一次', () => {
  const cleanup = setup();
  try {
    const log = [];
    bus.on(EVENTS.SIGN_BRAILLE, (p) => log.push(['braille', p && p.signId]));
    bus.on(EVENTS.SPEAK, (p) => log.push(['speak', p && p.lineId]));
    bus.on(EVENTS.TASK_DONE, (p) => log.push(['done', p && p.taskId]));

    // 站在 sign_bikes 旁：它也是 READ_RADIUS 内最近的牌
    emit(EVENTS.PLAYER_MOVED, { x: 0, z: -5.6, heading: 0, surface: 'tactile' });
    emit(EVENTS.INTENT, readIntent());

    assert.deepEqual(log, [['braille', 'sign_bikes']], '盲文牌：既不念 L_SIGN_03 也不念 L_TASK_SIGN');
    assert.equal(tasks.isDone('read_bikes_sign'), false, '打开面板时不能提前完成任务');
    assert.equal(tasks.getProgress().done, 0);

    // 模拟玩家选对 → 面板调用 completeReadSign
    assert.equal(tasks.completeReadSign('sign_bikes'), 1);
    assert.equal(tasks.isDone('read_bikes_sign'), true);
    assert.equal(tasks.getProgress().done, 1);
    assert.equal(log.filter((e) => e[0] === 'done').length, 1);
    assert.equal(log[log.length - 1][0], 'done');
    assert.equal(log[log.length - 1][1], 'read_bikes_sign');

    // 重复作答/重复调用安全：不重复发 task:done
    assert.equal(tasks.completeReadSign('sign_bikes'), 0);
    assert.equal(log.filter((e) => e[0] === 'done').length, 1);

    // 没任务的牌 / 空值：静默返回 0
    assert.equal(tasks.completeReadSign('sign_guide'), 0);
    assert.equal(tasks.completeReadSign('sign_corner'), 0);
    assert.equal(tasks.completeReadSign('no_such_sign'), 0);
    assert.equal(tasks.completeReadSign(''), 0);
    assert.equal(tasks.getProgress().done, 1);
  } finally {
    cleanup();
  }
});

test('tasks：没有 braille 的牌子仍走旧逻辑（念 line + 立刻完成对应 read 任务）', () => {
  // 造一个旧场景：拿掉 sign_guide 的 braille，并给它补一个 read 任务
  const legacy = JSON.parse(JSON.stringify(scene1));
  const guide = legacy.signs.find((s) => s.id === 'sign_guide');
  delete guide.braille;
  delete guide.answer;
  legacy.tasks.push({ id: 'read_guide_sign', type: 'read', signId: 'sign_guide' });

  const cleanup = setup(legacy);
  try {
    const log = [];
    bus.on(EVENTS.SIGN_BRAILLE, (p) => log.push(['braille', p && p.signId]));
    bus.on(EVENTS.SPEAK, (p) => log.push(['speak', p && p.lineId, p && p.priority]));
    bus.on(EVENTS.TASK_DONE, (p) => log.push(['done', p && p.taskId]));

    emit(EVENTS.PLAYER_MOVED, { x: 0, z: 0, heading: 0, surface: 'tactile' });
    emit(EVENTS.INTENT, readIntent());

    assert.equal(log.some((e) => e[0] === 'braille'), false, '无 braille 不应弹答题面板');
    assert.deepEqual(log[0], ['speak', 'L_SIGN_02', 2], '仍旧念牌子的 line（priority 2）');
    assert.ok(log.some((e) => e[0] === 'done' && e[1] === 'read_guide_sign'));
    assert.equal(tasks.isDone('read_guide_sign'), true);
  } finally {
    cleanup();
  }
});
