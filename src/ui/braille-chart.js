/**
 * 盲文对照表 —— 英语一级盲文编码 + H 键浮层参照表
 *
 * 负责人：braille-chart（协作子任务）
 * 文件归属：src/ui/braille-chart.js（只新增本文件与 tests/braille-chart.test.js）
 *
 * 两件事：
 *   1. 纯函数 encodeBraille() / BRAILLE_TABLE：标准英语一级盲文（Grade 1）的
 *      字母、大写符、数字符、空格与常用标点。纯逻辑，可在 node 里直接测试。
 *   2. 浮层 UI：init() 建 DOM 并挂 window keydown（capture）。H 开关，Esc 关闭，
 *      Tab 焦点留在浮层内，点关闭按钮或背景也能收起。
 *
 * 编码约定（按任务约定；不是完整的 UEB 转译器）：
 *   · a–z：标准 6 点字母；A–Z：每个字母前各加一个大写符 ⠠（点 6）。
 *   · 数字：连续数字串只加一次数字符 ⠼（点 3、4、5、6）；1–9 用 a–i，0 用 j。
 *     数字串结束即退出数字状态；按本项目约定，数字后紧跟字母时不补字母符 ⠰。
 *   · 空格原样保留；换行 / 制表符等其它空白统一为一个空格。
 *   · 常用标点按 UEB 基础符号；ASCII 双引号按出现顺序配对（开 ⠦ / 合 ⠴）。
 *     弯引号 “ ” ‘ ’ 各自直接映射到对应的开 / 合引号。
 *   · 未收录的字符（中文、emoji、带音标的字母等）直接跳过，不报错。
 *
 * 模块顶层不访问 document / window：node 里 import 本文件安全。
 */

/* ------------------------- 盲文表 ------------------------- */

const CAPITAL_SIGN = '⠠';
const NUMBER_SIGN = '⠼';
const OPEN_DOUBLE_QUOTE = '⠦';
const CLOSE_DOUBLE_QUOTE = '⠴';
const SPACE = ' ';

const LETTERS = Object.freeze({
  a: '⠁', b: '⠃', c: '⠉', d: '⠙', e: '⠑', f: '⠋', g: '⠛', h: '⠓',
  i: '⠊', j: '⠚', k: '⠅', l: '⠇', m: '⠍', n: '⠝', o: '⠕', p: '⠏',
  q: '⠟', r: '⠗', s: '⠎', t: '⠞', u: '⠥', v: '⠧', w: '⠺', x: '⠭',
  y: '⠽', z: '⠵'
});

/** 数字本身的点位（数字符 ⠼ 由 encodeBraille 在每段连续数字前加一次） */
const DIGITS = Object.freeze({
  0: '⠚', 1: '⠁', 2: '⠃', 3: '⠉', 4: '⠙',
  5: '⠑', 6: '⠋', 7: '⠛', 8: '⠓', 9: '⠊'
});

const PUNCTUATION = Object.freeze({
  ',': '⠂',        // 逗号，点 2
  '.': '⠲',        // 句号，点 2、5、6
  '?': '⠦',        // 问号，点 2、3、6
  '!': '⠖',        // 感叹号，点 2、3、5
  "'": '⠄',        // 撇号，点 3
  '-': '⠤',        // 连字符，点 3、6
  ':': '⠒',        // 冒号，点 2、5
  ';': '⠆',        // 分号，点 2、3
  '/': '⠸⠌',      // 斜杠，点 4、5、6 + 3、4
  '(': '⠐⠣',      // 左括号，点 5 + 1、2、6
  ')': '⠐⠜',      // 右括号，点 5 + 3、4、5
  '[': '⠨⠣',      // 左方括号，点 4、6 + 1、2、6
  ']': '⠨⠜',      // 右方括号，点 4、6 + 3、4、5
  // ASCII 双引号按开 / 合配对；此处记录开引号，闭引号见 SIGNS.closeDoubleQuote。
  '"': '⠦',
  '“': '⠦',
  '”': '⠴',
  '‘': '⠠⠦',
  '’': '⠠⠴'
});

const SIGNS = Object.freeze({
  capital: CAPITAL_SIGN,
  number: NUMBER_SIGN,
  space: SPACE,
  openDoubleQuote: OPEN_DOUBLE_QUOTE,
  closeDoubleQuote: CLOSE_DOUBLE_QUOTE
});

/**
 * 盲文对照表（供测试与 UI 使用）。结构：
 *   {
 *     letters:     { a: '⠁', …, z: '⠵' },
 *     digits:      { 0: '⠚', 1: '⠁', …, 9: '⠊' },  // 数字本身的点位
 *     punctuation: { ',': '⠂', … },                   // 含多格符号（如 '/' → '⠸⠌'）
 *     signs:       { capital, number, space, openDoubleQuote, closeDoubleQuote }
 *   }
 */
export const BRAILLE_TABLE = Object.freeze({
  letters: LETTERS,
  digits: DIGITS,
  punctuation: PUNCTUATION,
  signs: SIGNS
});

/* ------------------------- 编码器 ------------------------- */

/**
 * 把文本编码为 Unicode 盲文字符（U+2800–U+28FF）。
 *
 * 规则见文件头。要点：连续数字只加一次数字符；未知字符跳过；不修改入参。
 * 纯函数，不依赖 DOM，node 可直接测试。
 *
 * @param {string} text
 * @returns {string}
 */
export function encodeBraille(text) {
  if (text == null) return '';

  let out = '';
  let inNumber = false;
  let doubleQuoteOpen = false;

  for (const ch of String(text)) {
    if (ch >= '0' && ch <= '9') {
      if (!inNumber) {
        out += NUMBER_SIGN;
        inNumber = true;
      }
      out += DIGITS[ch];
      continue;
    }

    // 数字状态只延续到数字串末尾；任何非数字字符都会结束它。
    inNumber = false;

    if (ch >= 'a' && ch <= 'z') {
      out += LETTERS[ch];
      continue;
    }
    if (ch >= 'A' && ch <= 'Z') {
      out += CAPITAL_SIGN + LETTERS[ch.toLowerCase()];
      continue;
    }

    // 直双引号没有开 / 合之分：按出现顺序配对。
    if (ch === '"') {
      out += doubleQuoteOpen ? CLOSE_DOUBLE_QUOTE : OPEN_DOUBLE_QUOTE;
      doubleQuoteOpen = !doubleQuoteOpen;
      continue;
    }

    const punct = PUNCTUATION[ch];
    if (punct !== undefined) {
      out += punct;
      continue;
    }

    if (ch === ' ') {
      out += SPACE;
      continue;
    }

    // 换行、制表等其它空白统一为一个空格，免得词粘在一起。
    if (/\s/.test(ch)) {
      out += SPACE;
      continue;
    }

    // 未收录的字符：跳过。
  }

  return out;
}

/* ------------------------- 浮层：状态 ------------------------- */

let inited = false;
let styleEl = null;
let root = null;
let panelEl = null;
let closeBtn = null;
let lastFocused = null;
let lastClosedAt = 0;

/* 翻页状态：把对照表做成一页一页的「盲文对照手册」 */
let bookPage = 0;
let pageEls = [];
let bodyEl = null;
let prevBtn = null;
let nextBtn = null;
let pageNoEl = null;
let compareEl = null;
let compareCells = null;
let compareTimer = 0;

const KEY_H = 'KeyH';
const STYLE_ID = 'braille-chart-style';
const ROOT_ID = 'braille-chart';

/* ------------------------- 浮层：样式 ------------------------- */

const CSS_TEXT = `
#braille-chart {
  position: fixed;
  inset: 0;
  z-index: 95;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  box-sizing: border-box;
  /* 只压一层很淡的暗幕：右侧小窗之外的游戏画面保持可见。 */
  padding: 2vh 2vw;
  background: rgba(3, 5, 9, .25);
  color: #eef2f7;
  font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
  -webkit-tap-highlight-color: transparent;
}
#braille-chart[hidden] { display: none; }

/* 桌面：右侧悬浮小窗（1280×720 下 520px 宽，不再铺满屏幕）。
   760–900px 的左窄桌面下用 380px 下限，避免点阵页被挤成过长的竖条。 */
.bc-panel {
  box-sizing: border-box;
  width: min(520px, max(380px, 42vw));
  max-height: 78vh;
  overflow: auto;
  overscroll-behavior: contain;
  background: rgba(8, 12, 18, .97);
  border: 1px solid rgba(255, 209, 102, .28);
  border-radius: 14px;
  box-shadow: 0 16px 48px rgba(0, 0, 0, .55), 0 0 0 1px rgba(255, 255, 255, .03) inset;
  scrollbar-color: rgba(255, 209, 102, .4) transparent;
  scrollbar-width: thin;
  outline: none;
  /* 供下方 @container 查询使用：窄小窗里把第 1 页两栏叠起来。 */
  container-type: inline-size;
}
.bc-panel::-webkit-scrollbar { width: 8px; height: 8px; }
.bc-panel::-webkit-scrollbar-thumb {
  background: rgba(255, 209, 102, .32);
  border: 2px solid transparent;
  border-radius: 999px;
  background-clip: padding-box;
}
.bc-panel::-webkit-scrollbar-track { background: transparent; }

.bc-head {
  position: sticky;
  top: 0;
  z-index: 3;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px 8px;
  /* 吸顶标题栏必须不透明：半透明会让滚到下面的字母点阵透出来。 */
  background: #080c12;
  border-bottom: 1px solid rgba(255, 255, 255, .06);
}
.bc-heading { min-width: 0; }
.bc-title {
  margin: 0;
  color: #ffd166;
  font-size: 17px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: .12em;
}
.bc-hint {
  margin: 3px 0 0;
  color: #9aa4b2;
  font-size: 11px;
  line-height: 1.4;
  letter-spacing: .02em;
}
.bc-hint-sub { color: #6c7785; }
.bc-close {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 8px;
  border: 1px solid rgba(255, 209, 102, .32);
  border-radius: 8px;
  background: rgba(255, 209, 102, .07);
  color: #ffd166;
  font: 600 12px/1 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
  letter-spacing: .03em;
  cursor: pointer;
}
.bc-close:hover {
  background: rgba(255, 209, 102, .14);
  border-color: rgba(255, 209, 102, .55);
}
.bc-close:active { transform: translateY(1px); }
.bc-close:focus-visible { outline: 3px solid #5aa9ff; outline-offset: 2px; }

.bc-body {
  padding: 9px 12px 4px;
  border-radius: 8px;
}
.bc-body:focus-visible { outline: 2px solid rgba(90, 169, 255, .7); outline-offset: -2px; }

.bc-intro {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.16fr);
  gap: 8px;
  margin: 0 0 10px;
}
.bc-box {
  box-sizing: border-box;
  padding: 8px 9px;
  border: 1px solid rgba(255, 255, 255, .07);
  border-radius: 9px;
  background: rgba(255, 255, 255, .028);
}
.bc-box .bc-section-title { margin-bottom: 6px; font-size: 12px; }
.bc-legend-row { display: flex; align-items: center; gap: 9px; }
.bc-legend-grid {
  flex: none;
  display: grid;
  grid-template-columns: repeat(2, 22px);
  grid-auto-rows: 22px;
  gap: 4px 5px;
}
.bc-legend-num {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  box-sizing: border-box;
  border: 1px dashed rgba(255, 209, 102, .62);
  border-radius: 50%;
  background: rgba(255, 209, 102, .05);
  color: #ffd166;
  font: 600 10px/1 ui-monospace, "SFMono-Regular", Consolas, monospace;
}
.bc-legend-text { margin: 0; color: #99a3b1; font-size: 11px; line-height: 1.6; }
.bc-legend-text b { color: #d7dee8; font-weight: 600; }

.bc-sign-list { display: flex; flex-direction: column; gap: 5px; }
.bc-sign-row { display: flex; align-items: center; gap: 6px; min-height: 22px; }
.bc-sign-text { margin: 0; color: #99a3b1; font-size: 11px; line-height: 1.55; }
.bc-sign-text b { color: #d7dee8; font-weight: 600; }
.bc-inline-cells { display: inline-flex; flex: none; align-items: center; gap: 3px; }
.bc-space-chip {
  flex: none;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  box-sizing: border-box;
  border: 1px dashed rgba(255, 209, 102, .5);
  border-radius: 6px;
  color: #ffd166;
  font: 600 12px/1 ui-monospace, "SFMono-Regular", Consolas, monospace;
}
.bc-glyph {
  color: #ffd166;
  font-family: "Segoe UI Symbol", "Apple Symbols", "Noto Sans Symbols", "Noto Sans Symbols 2", "DejaVu Sans", sans-serif;
  font-size: 1.1em;
  letter-spacing: .04em;
}

.bc-section { margin: 0 0 10px; }
.bc-section:last-child { margin-bottom: 2px; }
.bc-section-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 6px;
  color: #e3e9f1;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: .06em;
}
.bc-section-title::before {
  content: "";
  flex: none;
  width: 3px;
  height: 11px;
  border-radius: 2px;
  background: #ffd166;
  box-shadow: 0 0 8px rgba(255, 209, 102, .35);
}
.bc-count { color: #768190; font-size: 10px; font-weight: 400; letter-spacing: .04em; }

.bc-note {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0 0 7px;
  color: #99a3b1;
  font-size: 11px;
  line-height: 1.55;
}
.bc-note b { color: #d7dee8; font-weight: 600; }

.bc-grid { display: grid; gap: 6px; }
.bc-grid-letters,
.bc-grid-digits { grid-template-columns: repeat(auto-fill, minmax(48px, 1fr)); }
.bc-grid-punct { grid-template-columns: repeat(auto-fill, minmax(74px, 1fr)); }

.bc-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  gap: 4px;
  min-width: 0;
  box-sizing: border-box;
  padding: 6px 3px 5px;
  border: 1px solid rgba(255, 255, 255, .065);
  border-radius: 8px;
  background: rgba(255, 255, 255, .03);
}
.bc-card:hover { border-color: rgba(255, 209, 102, .3); background: rgba(255, 209, 102, .045); }

.bc-cell {
  display: grid;
  flex: none;
  grid-template-columns: repeat(2, 9px);
  grid-auto-rows: 9px;
  gap: 3px 4px;
  width: 22px;
}
.bc-dot { width: 9px; height: 9px; border-radius: 50%; background: rgba(255, 255, 255, .10); }
.bc-dot.on { background: #ffd166; box-shadow: 0 0 6px rgba(255, 209, 102, .5); }

.bc-cell.bc-mini {
  grid-template-columns: repeat(2, 6px);
  grid-auto-rows: 6px;
  gap: 2px 3px;
  width: 15px;
}
.bc-cell.bc-mini .bc-dot { width: 6px; height: 6px; }
.bc-cell.bc-mini .bc-dot.on { box-shadow: 0 0 5px rgba(255, 209, 102, .42); }

.bc-cells { display: flex; align-items: center; justify-content: center; gap: 3px; min-height: 33px; }
.bc-cells-sep { color: #5d6877; font: 500 9px/1 ui-monospace, "SFMono-Regular", Consolas, monospace; }

.bc-label { display: block; }
.bc-label-letter,
.bc-label-digit,
.bc-label-char {
  color: #f5f1e6;
  font: 700 15px/1 ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  letter-spacing: .02em;
}
.bc-label-digit,
.bc-label-char { color: #ffd166; }
.bc-name { color: #8e99a8; font-size: 10px; line-height: 1.3; letter-spacing: .03em; text-align: center; }
.bc-digit-alias { margin-top: -2px; }

.bc-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 10px;
  padding: 7px 12px 9px;
  border-top: 1px solid rgba(255, 255, 255, .055);
  color: #6f7b8a;
  font-size: 10px;
  line-height: 1.5;
  letter-spacing: .02em;
}
.bc-foot-keys { color: #9aa4b2; white-space: nowrap; }

/* —— 翻页：像翻书一样一页一页对照 —— */
.bc-page { padding: 2px 0 0; }
.bc-page[hidden] { display: none; }
.bc-page.bc-turn-next { animation: bcTurnNext .34s cubic-bezier(.2, .72, .25, 1); }
.bc-page.bc-turn-prev { animation: bcTurnPrev .34s cubic-bezier(.2, .72, .25, 1); }
@keyframes bcTurnNext {
  from { opacity: .12; transform: perspective(1000px) rotateY(-10deg) translateX(20px); filter: brightness(.65); }
  to { opacity: 1; transform: none; filter: none; }
}
@keyframes bcTurnPrev {
  from { opacity: .12; transform: perspective(1000px) rotateY(10deg) translateX(-20px); filter: brightness(.65); }
  to { opacity: 1; transform: none; filter: none; }
}

.bc-compare {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0 0 8px;
  padding: 5px 7px;
  border: 1px dashed rgba(255, 209, 102, .35);
  border-radius: 8px;
  background: rgba(255, 209, 102, .05);
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  white-space: nowrap;
  font-size: 11px;
  color: #b9c2cf;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 209, 102, .4) transparent;
}
.bc-compare::-webkit-scrollbar { height: 6px; }
.bc-compare::-webkit-scrollbar-thumb { background: rgba(255, 209, 102, .36); border-radius: 999px; }
.bc-compare[hidden] { display: none; }
.bc-compare-label { flex: none; color: #ffd166; font-weight: 600; letter-spacing: .06em; }
.bc-compare-cells { display: flex; align-items: center; gap: 6px; flex-wrap: nowrap; }
.bc-compare-hint { flex: none; color: #6c7785; }

/* 从读牌面板克隆来的点阵在「对照条」里缩成 mini 格，只占一行 */
.bc-compare-cells .bs-braille-word { display: inline-flex; flex-wrap: nowrap; align-items: center; gap: 4px; }
.bc-compare-cells .bs-braille-cell {
  display: grid;
  grid-template-columns: repeat(2, 7px);
  grid-auto-rows: 7px;
  gap: 2px 3px;
  width: 17px;
  flex: none;
}
.bc-compare-cells .bs-braille-dot { width: 7px; height: 7px; }
.bc-compare-cells .bs-braille-dot.on { box-shadow: 0 0 5px rgba(255, 209, 102, .42); }

.bc-pager { display: flex; align-items: center; gap: 5px; }
.bc-pagebtn {
  padding: 4px 8px;
  border: 1px solid rgba(255, 209, 102, .32);
  border-radius: 7px;
  background: rgba(255, 209, 102, .07);
  color: #ffd166;
  font: 600 11px/1.2 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
  letter-spacing: .03em;
  cursor: pointer;
  white-space: nowrap;
}
.bc-pagebtn:hover:not(:disabled) { background: rgba(255, 209, 102, .16); border-color: rgba(255, 209, 102, .55); }
.bc-pagebtn:disabled { opacity: .28; cursor: default; }
.bc-pagebtn:focus-visible { outline: 3px solid #5aa9ff; outline-offset: 2px; }
.bc-pageno { color: #cfd6e1; font-size: 11px; font-variant-numeric: tabular-nums; letter-spacing: .04em; white-space: nowrap; }

/* 小窗变窄时（约 470px 以下）：第 1 页的两栏改为上下排，避免挤成细条。 */
@container (max-width: 470px) {
  .bc-intro { grid-template-columns: 1fr; }
}

/* 窄屏：回退为贴底的全宽 bottom-sheet，内容多时可纵向滚动。 */
@media (max-width: 760px) {
  #braille-chart {
    align-items: flex-end;
    justify-content: center;
    padding: 3vh 0 0;
  }
  .bc-panel {
    width: 100%;
    max-width: 100%;
    max-height: 88vh;
    border-radius: 14px 14px 0 0;
    border-bottom: 0;
    box-shadow: 0 -12px 40px rgba(0, 0, 0, .5);
  }
  .bc-head { padding: 10px 14px 8px; }
  .bc-body { padding: 9px 14px 4px; }
  .bc-foot { padding: 7px 14px 10px; }
  .bc-title { font-size: 16px; }
  .bc-grid-letters,
  .bc-grid-digits { grid-template-columns: repeat(auto-fill, minmax(46px, 1fr)); }
  .bc-grid-punct { grid-template-columns: repeat(auto-fill, minmax(72px, 1fr)); }
}
`;

/* ------------------------- 浮层：内容 ------------------------- */

const SKELETON_HTML = `
<section class="bc-panel" role="dialog" aria-modal="true" aria-labelledby="bc-title" aria-describedby="bc-hint" tabindex="-1">
  <header class="bc-head">
    <div class="bc-heading">
      <h2 class="bc-title" id="bc-title">盲文对照表</h2>
      <p class="bc-hint" id="bc-hint">← → 翻页对照 · 按 H 关闭<span class="bc-hint-sub"> · Esc 也可关闭</span></p>
    </div>
    <button type="button" class="bc-close" aria-label="关闭盲文对照表">关闭 <span aria-hidden="true">×</span></button>
  </header>
  <div class="bc-body" tabindex="0" role="region" aria-label="盲文对照内容">
    <div class="bc-compare" id="bc-compare" hidden>
      <span class="bc-compare-label">正在对照</span>
      <span class="bc-compare-cells" id="bc-compare-cells"></span>
      <span class="bc-compare-hint">← → 翻页找对应字符 · Shift + ← → 滚对照条</span>
    </div>

    <section class="bc-page" data-page="0" aria-label="第 1 页：六点编号与符号">
      <div class="bc-intro">
        <section class="bc-box" aria-labelledby="bc-legend-title">
          <h3 class="bc-section-title" id="bc-legend-title">六点编号</h3>
          <div class="bc-legend-row">
            <div class="bc-legend-grid" role="img" aria-label="六点编号：左列从上到下是 1、2、3，右列从上到下是 4、5、6">
              <span class="bc-legend-num" aria-hidden="true">1</span>
              <span class="bc-legend-num" aria-hidden="true">4</span>
              <span class="bc-legend-num" aria-hidden="true">2</span>
              <span class="bc-legend-num" aria-hidden="true">5</span>
              <span class="bc-legend-num" aria-hidden="true">3</span>
              <span class="bc-legend-num" aria-hidden="true">6</span>
            </div>
            <p class="bc-legend-text">每个盲文字符都是 <b>2×3 的点阵</b>：左列 1、2、3，右列 4、5、6。亮起的琥珀色圆点表示凸起。</p>
          </div>
        </section>
        <section class="bc-box" aria-labelledby="bc-signs-title">
          <h3 class="bc-section-title" id="bc-signs-title">大写符 · 数字符 · 空格</h3>
          <div class="bc-sign-list">
            <div class="bc-sign-row">
              <span class="bc-inline-cells" data-cells="⠠⠁" aria-hidden="true"></span>
              <p class="bc-sign-text"><b>大写符 <span class="bc-glyph">⠠</span></b>：每个大写字母前各加一次。A → <span class="bc-glyph">⠠⠁</span>，AI → <span class="bc-glyph">⠠⠁⠠⠊</span>。</p>
            </div>
            <div class="bc-sign-row">
              <span class="bc-inline-cells" data-cells="⠼⠁⠃⠉" aria-hidden="true"></span>
              <p class="bc-sign-text"><b>数字符 <span class="bc-glyph">⠼</span></b>：连续数字串前只加一次。123 → <span class="bc-glyph">⠼⠁⠃⠉</span>。</p>
            </div>
            <div class="bc-sign-row">
              <span class="bc-space-chip" aria-hidden="true">␣</span>
              <p class="bc-sign-text"><b>空格</b>：词与词之间留一格空白，原样写一个空格，不用盲文字符。</p>
            </div>
          </div>
        </section>
      </div>
    </section>

    <section class="bc-page" data-page="1" aria-label="第 2 页：字母 a 到 m" hidden>
      <h3 class="bc-section-title">字母 a–m <span class="bc-count">13 个</span></h3>
      <div class="bc-grid bc-grid-letters" data-grid="letters-a"></div>
    </section>

    <section class="bc-page" data-page="2" aria-label="第 3 页：字母 n 到 z" hidden>
      <h3 class="bc-section-title">字母 n–z <span class="bc-count">13 个</span></h3>
      <div class="bc-grid bc-grid-letters" data-grid="letters-b"></div>
    </section>

    <section class="bc-page" data-page="3" aria-label="第 4 页：数字 0 到 9" hidden>
      <h3 class="bc-section-title">数字 0–9 <span class="bc-count">10 个</span></h3>
      <p class="bc-note">
        <span class="bc-inline-cells" data-cells="⠼" aria-hidden="true"></span>
        <span><b>数字符 <span class="bc-glyph">⠼</span></b>（点 3、4、5、6）写在连续数字串前，只写一次；<b>1–9</b> 用 a–i 的点位，<b>0</b> 用 j 的点位。例：123 → <span class="bc-glyph">⠼⠁⠃⠉</span>。</span>
      </p>
      <div class="bc-grid bc-grid-digits" data-grid="digits"></div>
    </section>

    <section class="bc-page" data-page="4" aria-label="第 5 页：常用标点" hidden>
      <h3 class="bc-section-title">常用标点 <span class="bc-count">14 个</span></h3>
      <div class="bc-grid bc-grid-punct" data-grid="punctuation"></div>
    </section>
  </div>
  <footer class="bc-foot">
    <div class="bc-pager" role="group" aria-label="翻页">
      <button type="button" class="bc-pagebtn" id="bc-prev-page" aria-label="上一页">‹ 上一页</button>
      <span class="bc-pageno" id="bc-page-no" aria-live="polite">第 1 / 5 页</span>
      <button type="button" class="bc-pagebtn" id="bc-next-page" aria-label="下一页">下一页 ›</button>
    </div>
    <span class="bc-foot-note">标准英语一级盲文（UEB Grade 1）</span>
    <span class="bc-foot-keys">← → 翻页 · H 或 Esc 关闭</span>
  </footer>
</section>
`;

/** 数字 0–9 对应的字母点位：1–9 → a–i，0 → j */
const DIGIT_LETTERS = ['j', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];

/** 标点卡片（按显示顺序）；" 用两个格子标出开引号 / 闭引号 */
const PUNCTUATION_CARDS = Object.freeze([
  { char: ',', name: '逗号' },
  { char: '.', name: '句号' },
  { char: '?', name: '问号' },
  { char: '!', name: '感叹号' },
  { char: "'", name: '撇号' },
  { char: '-', name: '连字符' },
  { char: ':', name: '冒号' },
  { char: ';', name: '分号' },
  { char: '/', name: '斜杠' },
  { char: '(', name: '左括号' },
  { char: ')', name: '右括号' },
  { char: '[', name: '左方括号' },
  { char: ']', name: '右方括号' },
  { char: '"', name: '双引号（开/合）', cells: [OPEN_DOUBLE_QUOTE, CLOSE_DOUBLE_QUOTE] }
]);

/* ------------------------- 浮层：小工具 ------------------------- */

function isBrailleChar(ch) {
  const cp = ch.codePointAt(0);
  return cp >= 0x2800 && cp <= 0x28ff;
}

/** 取一个盲文字符的点号（1–6，升序） */
function dotsOf(brailleChar) {
  const cp = typeof brailleChar === 'number'
    ? brailleChar
    : String(brailleChar || '').codePointAt(0);
  if (!(cp >= 0x2800 && cp <= 0x28ff)) return [];
  const bits = cp - 0x2800;
  const dots = [];
  for (let i = 0; i < 6; i += 1) {
    if ((bits >> i) & 1) dots.push(i + 1);
  }
  return dots;
}

/** 例：'⠸⠌' → '点 4、5、6；点 3、4'（读屏 / title 用） */
function dotsLabel(braille) {
  const chunks = [];
  for (const ch of String(braille || '')) {
    const dots = dotsOf(ch);
    if (dots.length) chunks.push(`点 ${dots.join('、')}`);
  }
  return chunks.join('；');
}

/**
 * 一个 2×3 点阵。
 * DOM 顺序按视觉行优先：[1, 4, 2, 5, 3, 6]，对应位 0, 3, 1, 4, 2, 5。
 * 与 src/game/braille.js 的点阵渲染一致，但类名独立（bc-*）。
 */
function makeCell(brailleChar, mini = false) {
  const cp = typeof brailleChar === 'number'
    ? brailleChar
    : String(brailleChar || '').codePointAt(0);
  const bits = cp >= 0x2800 && cp <= 0x28ff ? cp - 0x2800 : 0;

  const cell = document.createElement('span');
  cell.className = mini ? 'bc-cell bc-mini' : 'bc-cell';
  cell.setAttribute('aria-hidden', 'true');

  for (const bit of [0, 3, 1, 4, 2, 5]) {
    const dot = document.createElement('span');
    dot.className = 'bc-dot' + ((bits >> bit) & 1 ? ' on' : '');
    cell.appendChild(dot);
  }
  return cell;
}

function makeText(tag, className, text, ariaHidden = false) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  if (ariaHidden) el.setAttribute('aria-hidden', 'true');
  return el;
}

function makeCard(className, ariaLabel, title) {
  const card = document.createElement('div');
  card.className = `bc-card ${className}`;
  card.setAttribute('role', 'img');
  card.setAttribute('aria-label', ariaLabel);
  if (title) card.title = title;
  return card;
}

/** 把骨架里 data-cells="⠠⠁" 的占位填成 mini 点阵 */
function hydrateInlineCells() {
  for (const holder of root.querySelectorAll('[data-cells]')) {
    const raw = holder.getAttribute('data-cells') || '';
    holder.textContent = '';
    for (const ch of raw) {
      if (isBrailleChar(ch)) holder.appendChild(makeCell(ch, true));
    }
  }
}

function populateCards() {
  const lettersA = root.querySelector('[data-grid="letters-a"]');
  const lettersB = root.querySelector('[data-grid="letters-b"]');
  const digitsBox = root.querySelector('[data-grid="digits"]');
  const punctBox = root.querySelector('[data-grid="punctuation"]');

  // 手册把 26 个字母拆成两页：a–m 在第 2 页，n–z 在第 3 页。
  const fillLetters = (box, chars) => {
    if (!box) return;
    const frag = document.createDocumentFragment();
    for (const ch of chars) {
      const braille = LETTERS[ch];
      const dots = dotsLabel(braille);
      const card = makeCard(
        'bc-letter-card',
        `字母 ${ch}，${dots}`,
        `${ch} → ${braille} · ${dots}`
      );
      card.appendChild(makeCell(braille));
      card.appendChild(makeText('span', 'bc-label bc-label-letter', ch, true));
      frag.appendChild(card);
    }
    box.appendChild(frag);
  };
  fillLetters(lettersA, 'abcdefghijklm');
  fillLetters(lettersB, 'nopqrstuvwxyz');

  if (digitsBox) {
    const frag = document.createDocumentFragment();
    for (let n = 0; n <= 9; n += 1) {
      const ch = String(n);
      const braille = DIGITS[ch];
      const dots = dotsLabel(braille);
      const letter = DIGIT_LETTERS[n];
      const card = makeCard(
        'bc-digit-card',
        `数字 ${ch}，${dots}，同字母 ${letter}`,
        `${ch} → ${braille} · ${dots}（同字母 ${letter}）`
      );
      card.appendChild(makeCell(braille));
      card.appendChild(makeText('span', 'bc-label bc-label-digit', ch, true));
      card.appendChild(makeText('span', 'bc-name bc-digit-alias', `同 ${letter}`, true));
      frag.appendChild(card);
    }
    digitsBox.appendChild(frag);
  }

  if (punctBox) {
    const frag = document.createDocumentFragment();
    for (const row of PUNCTUATION_CARDS) {
      const rawCells = row.cells || Array.from(PUNCTUATION[row.char] || '');
      const braille = rawCells.join('');
      const dots = dotsLabel(braille);
      const card = makeCard(
        'bc-punct-card',
        `${row.name}，${dots}`,
        `${row.char} → ${braille} · ${dots}`
      );

      const cellsWrap = document.createElement('div');
      cellsWrap.className = 'bc-cells';
      cellsWrap.setAttribute('aria-hidden', 'true');
      rawCells.forEach((cellChar, i) => {
        if (i > 0) cellsWrap.appendChild(makeText('span', 'bc-cells-sep', '+', true));
        cellsWrap.appendChild(makeCell(cellChar));
      });
      card.appendChild(cellsWrap);
      card.appendChild(makeText('span', 'bc-label bc-label-char', row.char, true));
      card.appendChild(makeText('span', 'bc-name', row.name, true));
      frag.appendChild(card);
    }
    punctBox.appendChild(frag);
  }
}

/* ------------------------- 浮层：建 DOM ------------------------- */

function ensureStyle() {
  if (styleEl) return;
  const existing = document.getElementById(STYLE_ID);
  if (existing) {
    styleEl = existing;
    return;
  }
  styleEl = document.createElement('style');
  styleEl.id = STYLE_ID;
  styleEl.textContent = CSS_TEXT;
  (document.head || document.documentElement).appendChild(styleEl);
}

function ensureDom() {
  if (root) return;

  ensureStyle();

  const host = document.body || document.documentElement;
  if (!host) return;

  root = document.createElement('div');
  root.id = ROOT_ID;
  root.className = 'bc-overlay';
  root.hidden = true;
  root.innerHTML = SKELETON_HTML;

  panelEl = root.querySelector('.bc-panel');
  closeBtn = root.querySelector('.bc-close');

  hydrateInlineCells();
  populateCards();

  bodyEl = root.querySelector('.bc-body');
  pageEls = Array.from(root.querySelectorAll('.bc-page'));
  prevBtn = root.querySelector('#bc-prev-page');
  nextBtn = root.querySelector('#bc-next-page');
  pageNoEl = root.querySelector('#bc-page-no');
  compareEl = root.querySelector('#bc-compare');
  compareCells = root.querySelector('#bc-compare-cells');

  if (prevBtn) prevBtn.addEventListener('click', () => turnPage(-1));
  if (nextBtn) nextBtn.addEventListener('click', () => turnPage(1));
  showPage(0, 0);

  if (closeBtn) closeBtn.addEventListener('click', () => close());
  // 只有点在遮罩本身（不是面板内部）才关闭。
  root.addEventListener('click', (e) => {
    if (e.target === root) close();
  });

  host.appendChild(root);
}

/* ------------------------- 浮层：翻页 ------------------------- */

function updatePager() {
  const n = pageEls.length || 1;
  if (pageNoEl) pageNoEl.textContent = `第 ${bookPage + 1} / ${n} 页`;
  if (prevBtn) prevBtn.disabled = bookPage <= 0;
  if (nextBtn) nextBtn.disabled = bookPage >= n - 1;
}

/**
 * 翻到第 index 页（0 起）。dir: +1 往后翻 / -1 往前翻 / 0 直接显示。
 * 加一个 transform+opacity 的「翻页」动画：往后翻从右侧转进来，往前翻从左侧转回来。
 */
function showPage(index, dir = 0) {
  if (!pageEls.length) return;
  const i = Math.max(0, Math.min(pageEls.length - 1, index));
  const changed = i !== bookPage || pageEls[i].hidden;
  bookPage = i;

  for (let k = 0; k < pageEls.length; k++) {
    const el = pageEls[k];
    const on = k === i;
    el.hidden = !on;
    el.classList.remove('bc-turn-next', 'bc-turn-prev');
    if (on && changed && dir) {
      // 触发一次重排，好让动画每次都从头播
      void el.offsetWidth;
      el.classList.add(dir > 0 ? 'bc-turn-next' : 'bc-turn-prev');
    }
  }

  try { panelEl.scrollTop = 0; } catch (_) {}
  try { if (bodyEl) bodyEl.scrollTop = 0; } catch (_) {}
  updatePager();
}

function turnPage(delta) {
  if (!pageEls.length) return;
  showPage(bookPage + delta, delta);
}

/** 「正在对照」条：读牌面板开着时，把它那块牌的盲文点阵摆在书页顶上，方便边看边翻。 */
function refreshCompare() {
  if (!compareEl || !compareCells) return;
  let src = null;
  try { src = document.querySelector('#bs-braille-panel.on #bs-braille-cells'); } catch (_) {}
  if (!src || !src.children.length) {
    compareEl.hidden = true;
    return;
  }
  const clone = src.cloneNode(true);
  for (const n of clone.querySelectorAll('[id]')) n.removeAttribute('id');
  compareCells.textContent = '';
  while (clone.firstChild) compareCells.appendChild(clone.firstChild);
  compareEl.hidden = false;
}

/* ------------------------- 浮层：键盘 ------------------------- */

function isEditableTarget(target) {
  let el = target;
  if (!el) return false;
  if (el.nodeType !== 1) el = el.parentElement || null;
  if (!el || typeof el.tagName !== 'string') return false;

  const tag = el.tagName.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable === true) return true;

  // 某些环境里 isContentEditable 不可用：退回属性检查。
  if (typeof el.closest === 'function') {
    try {
      return Boolean(el.closest('[contenteditable]:not([contenteditable="false"])'));
    } catch (_) {
      return false;
    }
  }
  return false;
}

function getFocusable() {
  if (!panelEl) return [];
  const selector = [
    'button:not([disabled])',
    'a[href]',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])'
  ].join(',');
  return Array.from(panelEl.querySelectorAll(selector)).filter((el) => {
    if (el.hidden) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    if (el.closest('[hidden]')) return false;
    return el.getClientRects().length > 0;
  });
}

function handleTab(e) {
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();

  const list = getFocusable();
  if (!list.length) {
    if (panelEl) panelEl.focus();
    return;
  }

  const active = document.activeElement;
  const index = list.indexOf(active);
  let next;
  if (index === -1) {
    next = e.shiftKey ? list.length - 1 : 0;
  } else if (e.shiftKey) {
    next = (index - 1 + list.length) % list.length;
  } else {
    next = (index + 1) % list.length;
  }
  try { list[next].focus(); } catch (_) {}
}

/**
 * window keydown（capture）。
 *
 * 关闭时：只认 H（无 ctrl/alt/meta、非输入框、非输入法组合中）。
 * 打开时：Esc 关闭；H 再按关闭；Tab 在浮层内循环；其余按键只拦传播、
 * 不改默认行为 —— 这样背后的答题选项 / 移动 / 数字键都不会被误触，
 * 而方向键滚动、按钮回车仍然正常。
 */
function onKeyDown(e) {
  if (!root) return;

  const code = e.code || '';
  const key = e.key || '';
  const isEscape = key === 'Escape' || code === 'Escape';
  const editable = isEditableTarget(e.target);
  const inOverlay = !!(e.target && e.target.nodeType && root.contains(e.target));

  if (root.hidden) {
    if (editable || e.isComposing) return;

    // 关闭瞬间的 Esc 自动重复不要漏给下面的面板（例如把本局直接结束掉）。
    if (e.repeat && isEscape && Date.now() - lastClosedAt < 1000) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      return;
    }

    if (code !== KEY_H || e.ctrlKey || e.altKey || e.metaKey) return;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (!e.repeat) open();
    return;
  }

  // —— 浮层已打开 ——
  // 焦点若停在浮层外的输入框里，不抢它的输入；但 Escape 仍先关浮层。
  if (editable && !inOverlay && !isEscape) return;

  if (isEscape) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    close();
    return;
  }

  if (code === KEY_H && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (!e.repeat) close();
    return;
  }

  if (key === 'Tab') {
    handleTab(e);
    return;
  }

  // Shift + ←/→：超宽的「正在对照」条用键盘横向滚动（纯键盘也能看完长牌）
  if (e.shiftKey && (code === 'ArrowRight' || code === 'ArrowLeft') && compareEl && !compareEl.hidden) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    compareEl.scrollLeft += code === 'ArrowRight' ? 140 : -140;
    return;
  }

  // 翻页：← 上一页 / → 下一页（PageUp / PageDown / Home / End 也可用）。
  if (code === 'ArrowRight' || code === 'PageDown' || code === 'End') {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (code === 'End') showPage(pageEls.length - 1, 1);
    else turnPage(1);
    return;
  }
  if (code === 'ArrowLeft' || code === 'PageUp' || code === 'Home') {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (code === 'Home') showPage(0, -1);
    else turnPage(-1);
    return;
  }

  // 模态浮层：拦住其余按键的传播，别让背后的面板 / 游戏同时响应。
  e.stopPropagation();
  e.stopImmediatePropagation();
}

/* ------------------------- 对外接口 ------------------------- */

/**
 * 挂 DOM 并绑定 H 键（window keydown，capture）。
 * 幂等；没有 document 时安全返回 false。
 * @returns {boolean} 是否已就绪
 */
export function init() {
  if (typeof document === 'undefined') return false;
  if (inited) return Boolean(root);

  inited = true;
  ensureDom();

  if (root && typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown, true);
  }

  if (root) console.info('[braille-chart] 盲文对照表已就绪：按 H 开关，Esc 关闭');
  return Boolean(root);
}

/** 对照表是否打开（node 无 DOM 时恒为 false） */
export function isOpen() {
  return Boolean(root && !root.hidden);
}

/**
 * 打开对照表并把焦点移进对话框（记住打开前的焦点，关闭时还回去）。
 * @returns {boolean} 操作后的开关状态
 */
export function open() {
  if (typeof document === 'undefined') return false;
  if (!root) init();
  if (!root || !panelEl) return false;
  if (!root.hidden) return true;

  const active = document.activeElement;
  lastFocused = active && active !== document.body ? active : null;

  root.hidden = false;
  try {
    panelEl.scrollTop = 0;
  } catch (_) {}

  // 若此刻正开着一块盲文告示牌，把它的点阵压到书页顶上，边翻边对照。
  refreshCompare();
  if (!compareTimer) compareTimer = setInterval(refreshCompare, 500);

  try {
    panelEl.focus({ preventScroll: true });
  } catch (_) {
    try { panelEl.focus(); } catch (_) {}
  }
  return true;
}

/**
 * 关闭对照表；若打开前有焦点元素且仍在文档中，把焦点还回去。
 * @returns {boolean} 操作后的开关状态（关闭即 false）
 */
export function close() {
  if (typeof document === 'undefined') return false;
  if (!root || root.hidden) return false;

  root.hidden = true;
  lastClosedAt = Date.now();
  if (compareTimer) { clearInterval(compareTimer); compareTimer = 0; }

  const target = lastFocused;
  lastFocused = null;
  if (target && target.isConnected && !root.contains(target) && typeof target.focus === 'function') {
    try {
      target.focus({ preventScroll: true });
    } catch (_) {
      try { target.focus(); } catch (_) {}
    }
  }
  return false;
}

/**
 * 开关对照表。无 DOM 时安全返回 false。
 * @returns {boolean} 操作后的开关状态
 */
export function toggle() {
  if (typeof document === 'undefined') return false;
  if (isOpen()) {
    close();
    return false;
  }
  open();
  return isOpen();
}

export default {
  encodeBraille,
  BRAILLE_TABLE,
  init,
  open,
  close,
  toggle,
  isOpen
};
