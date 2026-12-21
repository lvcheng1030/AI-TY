import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeBraille,
  BRAILLE_TABLE,
  init,
  open,
  close,
  toggle,
  isOpen
} from '../src/ui/braille-chart.js';

const CAPITAL = '⠠';
const NUMBER = '⠼';
const SPACE = ' ';

/** 某字符是否是一个 Unicode 盲文点字（U+2800–U+28FF） */
function isBrailleCell(ch) {
  const cp = ch.codePointAt(0);
  return cp >= 0x2800 && cp <= 0x28ff;
}

function bits(ch) {
  return ch.codePointAt(0) - 0x2800;
}

test('BRAILLE_TABLE：a–z 全部 26 个字母与标准点位一致', () => {
  const expected = {
    a: '⠁', b: '⠃', c: '⠉', d: '⠙', e: '⠑', f: '⠋', g: '⠛', h: '⠓',
    i: '⠊', j: '⠚', k: '⠅', l: '⠇', m: '⠍', n: '⠝', o: '⠕', p: '⠏',
    q: '⠟', r: '⠗', s: '⠎', t: '⠞', u: '⠥', v: '⠧', w: '⠺', x: '⠭',
    y: '⠽', z: '⠵'
  };

  assert.deepEqual(Object.keys(BRAILLE_TABLE.letters).sort(), Object.keys(expected).sort());
  for (const [letter, cell] of Object.entries(expected)) {
    assert.equal(BRAILLE_TABLE.letters[letter], cell, `字母 ${letter} 的点位不对`);
    assert.ok(isBrailleCell(cell), `${letter} 不是 U+2800–U+28FF 内的盲文字符`);
  }
  assert.equal(new Set(Object.values(BRAILLE_TABLE.letters)).size, 26, '26 个字母应各不相同');

  // 抽查点位：位 0 = 点 1，位 1 = 点 2 … 位 5 = 点 6
  assert.equal(bits('⠁'), 1 << 0);                              // a：点 1
  assert.equal(bits('⠃'), (1 << 0) | (1 << 1));                 // b：点 1、2
  assert.equal(bits('⠉'), (1 << 0) | (1 << 3));                 // c：点 1、4
  assert.equal(bits('⠚'), (1 << 1) | (1 << 3) | (1 << 4));      // j：点 2、4、5
  assert.equal(bits('⠺'), (1 << 1) | (1 << 3) | (1 << 4) | (1 << 5)); // w：点 2、4、5、6
});

test('BRAILLE_TABLE：数字 0–9、符号与常用标点齐全', () => {
  assert.equal(BRAILLE_TABLE.digits[0], '⠚', '0 用 j 的点位');
  for (let n = 1; n <= 9; n += 1) {
    assert.equal(BRAILLE_TABLE.digits[n], BRAILLE_TABLE.letters['abcdefghi'[n - 1]],
      `${n} 应使用 ${'abcdefghi'[n - 1]} 的点位`);
  }

  assert.equal(BRAILLE_TABLE.signs.capital, '⠠');
  assert.equal(BRAILLE_TABLE.signs.number, '⠼');
  assert.equal(BRAILLE_TABLE.signs.space, ' ');
  assert.equal(BRAILLE_TABLE.signs.openDoubleQuote, '⠦');
  assert.equal(BRAILLE_TABLE.signs.closeDoubleQuote, '⠴');

  const punctuation = {
    ',': '⠂',
    '.': '⠲',
    '?': '⠦',
    '!': '⠖',
    "'": '⠄',
    '-': '⠤',
    ':': '⠒',
    ';': '⠆',
    '/': '⠸⠌',
    '(': '⠐⠣',
    ')': '⠐⠜',
    '[': '⠨⠣',
    ']': '⠨⠜'
  };
  for (const [mark, cell] of Object.entries(punctuation)) {
    assert.equal(BRAILLE_TABLE.punctuation[mark], cell, `标点 ${mark} 的映射不对`);
    for (const ch of cell) assert.ok(isBrailleCell(ch), `${mark} 的映射含非盲文字符`);
  }
  assert.equal(BRAILLE_TABLE.punctuation['"'], BRAILLE_TABLE.signs.openDoubleQuote);

  assert.ok(Object.isFrozen(BRAILLE_TABLE));
  assert.ok(Object.isFrozen(BRAILLE_TABLE.letters));
  assert.ok(Object.isFrozen(BRAILLE_TABLE.digits));
  assert.ok(Object.isFrozen(BRAILLE_TABLE.punctuation));
  assert.ok(Object.isFrozen(BRAILLE_TABLE.signs));
});

test('encodeBraille：小写字母逐个对应，整段字母表无遗漏', () => {
  assert.equal(encodeBraille('abc'), '⠁⠃⠉');
  assert.equal(encodeBraille('hello'), '⠓⠑⠇⠇⠕');
  assert.equal(encodeBraille('braille'), '⠃⠗⠁⠊⠇⠇⠑');
  assert.equal(
    encodeBraille('abcdefghijklmnopqrstuvwxyz'),
    '⠁⠃⠉⠙⠑⠋⠛⠓⠊⠚⠅⠇⠍⠝⠕⠏⠟⠗⠎⠞⠥⠧⠺⠭⠽⠵'
  );
});

test('encodeBraille：A–Z 每个大写字母前各加一个大写符 ⠠', () => {
  assert.equal(encodeBraille('A'), '⠠⠁');
  assert.equal(encodeBraille('ABC'), '⠠⠁⠠⠃⠠⠉');
  assert.equal(encodeBraille('Hello'), '⠠⠓⠑⠇⠇⠕');
  assert.equal(encodeBraille('A B'), '⠠⠁ ⠠⠃');

  const lower = 'abcdefghijklmnopqrstuvwxyz';
  const expectedUpper = [...lower].map((ch) => CAPITAL + BRAILLE_TABLE.letters[ch]).join('');
  assert.equal(encodeBraille(lower.toUpperCase()), expectedUpper);
});

test('encodeBraille：连续数字只加一个数字符 ⠼，1–9 用 a–i、0 用 j', () => {
  assert.equal(encodeBraille('123'), '⠼⠁⠃⠉');
  assert.equal(encodeBraille('0'), '⠼⠚');
  assert.equal(encodeBraille('50'), '⠼⠑⠚');
  assert.equal(encodeBraille('0123456789'), '⠼⠚⠁⠃⠉⠙⠑⠋⠛⠓⠊');

  // 空格 / 标点 / 字母打断数字串 → 新的一段数字重新加数字符
  assert.equal(encodeBraille('12 34'), '⠼⠁⠃ ⠼⠉⠙');
  assert.equal(encodeBraille('12,345'), '⠼⠁⠃⠂⠼⠉⠙⠑');
  assert.equal(encodeBraille('A1B2'), '⠠⠁⠼⠁⠠⠃⠼⠃');
  assert.equal(encodeBraille('Room 101'), '⠠⠗⠕⠕⠍ ⠼⠁⠚⠁');

  // 本项目约定：数字串结束即回到字母，不额外补字母符 ⠰（见模块头注释）
  assert.equal(encodeBraille('1a'), '⠼⠁⠁');
});

test('encodeBraille：空格原样保留，其它空白归一为一个空格', () => {
  assert.equal(encodeBraille('a b'), '⠁ ⠃');
  assert.equal(encodeBraille('  a  b  '), '  ⠁  ⠃  ');
  // 全大写时每个大写字母前各有一个 ⠠（不是只有词首）
  assert.equal(encodeBraille('WU ZHANG'), '⠠⠺⠠⠥ ⠠⠵⠠⠓⠠⠁⠠⠝⠠⠛');
  assert.equal(encodeBraille('a\nb\tc'), '⠁ ⠃ ⠉');
});

test('encodeBraille：常用标点按标准盲文编码', () => {
  assert.equal(encodeBraille(','), '⠂');
  assert.equal(encodeBraille('.'), '⠲');
  assert.equal(encodeBraille('?'), '⠦');
  assert.equal(encodeBraille('!'), '⠖');
  assert.equal(encodeBraille("'"), '⠄');
  assert.equal(encodeBraille('-'), '⠤');
  assert.equal(encodeBraille(':'), '⠒');
  assert.equal(encodeBraille(';'), '⠆');
  assert.equal(encodeBraille('/'), '⠸⠌');
  assert.equal(encodeBraille('('), '⠐⠣');
  assert.equal(encodeBraille(')'), '⠐⠜');

  assert.equal(encodeBraille('Hi, A!'), '⠠⠓⠊⠂ ⠠⠁⠖');
  assert.equal(encodeBraille('(Yes?)'), '⠐⠣⠠⠽⠑⠎⠦⠐⠜');
  assert.equal(encodeBraille("don't"), '⠙⠕⠝⠄⠞');
  assert.equal(encodeBraille('well-known'), '⠺⠑⠇⠇⠤⠅⠝⠕⠺⠝');
  assert.equal(encodeBraille('a:b;c/d'), '⠁⠒⠃⠆⠉⠸⠌⠙');
  assert.equal(encodeBraille('left [right]'), '⠇⠑⠋⠞ ⠨⠣⠗⠊⠛⠓⠞⠨⠜');
});

test('encodeBraille：双引号按开 / 合配对，弯引号直接映射', () => {
  assert.equal(encodeBraille('"Hi"'), '⠦⠠⠓⠊⠴');
  assert.equal(encodeBraille('"a" and "b"'), '⠦⠁⠴ ⠁⠝⠙ ⠦⠃⠴');
  assert.equal(encodeBraille('“Hi”'), '⠦⠠⠓⠊⠴');
  assert.equal(encodeBraille('‘hi’'), '⠠⠦⠓⠊⠠⠴');
});

test('encodeBraille：未知字符跳过，不报错、不产生半个代理对', () => {
  assert.equal(encodeBraille('a你b好c'), '⠁⠃⠉');
  assert.equal(encodeBraille('你好，世界！'), '');
  assert.equal(encodeBraille('a😀b'), '⠁⠃');
  assert.equal(encodeBraille('café'), '⠉⠁⠋'); // 带音标的 é 未收录 → 跳过
  assert.equal(encodeBraille(''), '');
  assert.equal(encodeBraille(null), '');
  assert.equal(encodeBraille(undefined), '');
});

test('encodeBraille：pinyin 句子不报错、含数字符 ⠼、只出现一次', () => {
  const sentence = 'WU ZHANG AI TONG DAO 50 M';
  const encoded = encodeBraille(sentence);

  assert.equal(
    encoded,
    '⠠⠺⠠⠥ ⠠⠵⠠⠓⠠⠁⠠⠝⠠⠛ ⠠⠁⠠⠊ ⠠⠞⠠⠕⠠⠝⠠⠛ ⠠⠙⠠⠁⠠⠕ ⠼⠑⠚ ⠠⠍'
  );
  assert.ok(encoded.includes(NUMBER), '应含数字符 ⠼');
  assert.equal((encoded.match(/⠼/g) || []).length, 1, '一串连续数字只加一次数字符');

  // 输出只由盲文字符和空格组成，且是合法码点（不含代理对残片）
  for (const ch of encoded) {
    assert.ok(ch === SPACE || isBrailleCell(ch), `出现了非法字符：${ch}`);
  }
});

test('encodeBraille：纯函数，不修改 BRAILLE_TABLE', () => {
  const before = JSON.stringify(BRAILLE_TABLE);
  encodeBraille('ABC xyz 123 ,.!?');
  assert.equal(JSON.stringify(BRAILLE_TABLE), before);
  assert.equal(encodeBraille('abc'), encodeBraille('abc'), '同样输入应得到同样输出');
});

test('无 DOM 的 node 环境：可 import，UI 导出安全返回且不抛错', () => {
  assert.equal(typeof document, 'undefined', '本测试刻意跑在纯 node 环境');
  assert.equal(typeof encodeBraille, 'function');
  assert.equal(typeof BRAILLE_TABLE, 'object');
  for (const fn of [init, open, close, toggle, isOpen]) {
    assert.equal(typeof fn, 'function');
  }

  assert.equal(isOpen(), false);
  assert.equal(init(), false);
  assert.equal(isOpen(), false);
  assert.equal(toggle(), false);
  assert.equal(open(), false);
  assert.equal(close(), false);
  assert.equal(isOpen(), false);
  assert.equal(init(), false, '无 DOM 时重复 init 也应安全');
});
