/**
 * 主关卡 · 盲文告示牌答题 —— 纯逻辑
 *
 * 这里不碰 DOM、不碰事件总线，方便在 Node 里直接跑断言。
 * 渲染、键盘、事件绑定都在 braille-signs.js 里；本文件只放能独立验证的部分：
 *
 *   - buildOptions(signs, sign)  3 选 1 的选项生成与洗牌
 *   - cellBits / splitBrailleWords  把 encodeBraille() 产出的 Unicode 盲文
 *     拆成 2×3 点阵可用的行优先六位布尔数组
 *   - distanceToSign / shouldAutoClose  玩家走远时自动关面板的判定
 *
 * 答题的干扰项不硬编码在 JS 里：默认取另外两块牌子的 answer（见 scene1.json）。
 * 只有当场景里凑不够两个不重复的干扰项时，才用 FALLBACK_DISTRACTORS 补齐，
 * 保证面板永远给出 3 个互不相同的选项。
 */

/** 面板打开后，玩家离牌子超过这个距离（米）就自动关闭。读牌半径是 4 米，留 1.5 米余量。 */
export const WALK_AWAY_RADIUS = 5.5;

/** 正常数据（3 块牌、答案各不相同）用不到；仅用于「凑不够 3 个不重复选项」时的兜底。 */
const FALLBACK_DISTRACTORS = [
  '请勿在此停留',
  '前方施工，请绕行',
  '请保持安静',
  '小心台阶，注意脚下',
  '此处禁止通行'
];

/* ------------------------- 选项生成 ------------------------- */

/**
 * Fisher–Yates 洗牌（返回新数组，不改原数组）。
 *
 * @template T
 * @param {T[]} items
 * @param {() => number} [rng] 返回 [0,1) 的随机函数；测试里可传带种子的 PRNG
 * @returns {T[]}
 */
export function shuffle(items, rng = Math.random) {
  const out = Array.isArray(items) ? items.slice() : [];
  const random = typeof rng === 'function' ? rng : Math.random;

  for (let i = out.length - 1; i > 0; i--) {
    const r = Number(random());
    const j = Number.isFinite(r)
      ? Math.min(i, Math.max(0, Math.floor(r * (i + 1))))
      : i;
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/**
 * 生成一块牌子的 3 个中文选项（已洗牌）与正确项下标。
 *
 * 干扰项优先取 sign.wrong（字符串或数组），再从其它 sign 的 answer 里补；
 * 若仍不足两个不重复的干扰项，用通用兜底句补齐（真实数据不会走到这里）。
 * 不修改 signs / sign。
 *
 * @typedef {{ options: string[], correctIndex: number }} BrailleOptions
 * @param {Array<Object>} signs 场景里全部告示牌
 * @param {Object} sign 当前要答的牌子（需有非空 answer）
 * @param {() => number} [rng]
 * @returns {BrailleOptions}
 */
export function buildOptions(signs, sign, rng = Math.random) {
  const answer = sign && typeof sign.answer === 'string' ? sign.answer.trim() : '';
  if (!answer) return { options: [], correctIndex: -1 };

  const wrong = [];
  const seen = new Set([answer]);
  const add = (value) => {
    if (typeof value !== 'string') return;
    const text = value.trim();
    if (!text || seen.has(text)) return;
    seen.add(text);
    wrong.push(text);
  };

  // 1) 牌子自带干扰项（可选，string 或 string[]）
  if (Array.isArray(sign.wrong)) {
    for (const w of sign.wrong) add(w);
  } else {
    add(sign.wrong);
  }

  // 2) 默认：另外两块牌子的中文原意
  for (const other of Array.isArray(signs) ? signs : []) {
    if (!other || other === sign) continue;
    if (sign.id && other.id === sign.id) continue;
    add(other.answer);
  }

  // 3) 兜底：补足 2 个不重复干扰项
  for (const fallback of FALLBACK_DISTRACTORS) {
    if (wrong.length >= 2) break;
    add(fallback);
  }

  const distractors = wrong.slice(0, 2);
  const options = shuffle([answer, ...distractors], rng);
  const correctIndex = options.indexOf(answer);

  return { options, correctIndex };
}

/* ------------------------- 盲文点阵 ------------------------- */

/**
 * DOM 行优先顺序对应的 Unicode 盲文 bit 下标：
 * 第 1 行 dot1 dot4 / 第 2 行 dot2 dot5 / 第 3 行 dot3 dot6。
 * Unicode 的 bit 定义为：dot1=bit0, dot2=bit1, dot3=bit2, dot4=bit3, dot5=bit4, dot6=bit5。
 */
export const DOT_ORDER = Object.freeze([0, 3, 1, 4, 2, 5]);

/**
 * 单个 Unicode 盲文字符 → 行优先的 6 个布尔值（true = 凸点）。
 * 非盲文字符返回 null。U+2800（空盲文格）返回 6 个 false。
 *
 * @param {string} ch 单个字符（用 for...of 取出的 code point）
 * @returns {boolean[]|null}
 */
export function cellBits(ch) {
  if (typeof ch !== 'string' || ch.length === 0) return null;
  const cp = ch.codePointAt(0);
  if (cp < 0x2800 || cp > 0x28FF) return null;

  const bits = cp - 0x2800;
  return DOT_ORDER.map((bit) => ((bits >> bit) & 1) === 1);
}

/**
 * 把 encodeBraille() 的结果拆成「词 → 字符数组」。
 *
 * 空格（以及 U+2800 空盲文格，如果编码器用它表示词间距）作为词分隔；
 * 其它非盲文字符忽略，避免画出一格全空的"假盲文"。
 * 返回的词数组交给渲染层按词分组换行；也方便数一共有多少格。
 *
 * @param {string} encoded encodeBraille() 的返回值
 * @returns {string[][]}
 */
export function splitBrailleWords(encoded) {
  if (typeof encoded !== 'string' || !encoded) return [];

  const words = [];
  let word = [];
  for (const ch of encoded) {
    if (/\s/.test(ch) || ch === '\u2800') {
      if (word.length) {
        words.push(word);
        word = [];
      }
      continue;
    }
    if (cellBits(ch)) word.push(ch);
  }
  if (word.length) words.push(word);
  return words;
}

/** 一共会画出多少个 2×3 点阵格（不含词间距）。 */
export function countBrailleCells(encoded) {
  let n = 0;
  for (const word of splitBrailleWords(encoded)) n += word.length;
  return n;
}

/* ------------------------- 距离 / 自动关闭 ------------------------- */

/**
 * 玩家到牌子的平面距离（米）。数据不完整时返回 Infinity。
 *
 * @param {{x:number,z:number}} pos
 * @param {{pos:number[]}} sign
 * @returns {number}
 */
export function distanceToSign(pos, sign) {
  if (!pos || !sign || !Array.isArray(sign.pos) || sign.pos.length < 2) return Infinity;
  const dx = pos.x - sign.pos[0];
  const dz = pos.z - sign.pos[1];
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return Infinity;
  return Math.hypot(dx, dz);
}

/**
 * 面板打开时，玩家走开多远算「离开告示牌」→ 自动关闭。
 * 位置无效时返回 false（不因脏数据误关面板）。
 *
 * @param {{x:number,z:number}} pos
 * @param {{pos:number[]}} sign
 * @param {number} [radius]
 * @returns {boolean}
 */
export function shouldAutoClose(pos, sign, radius = WALK_AWAY_RADIUS) {
  const d = distanceToSign(pos, sign);
  if (!Number.isFinite(d)) return false;
  return d > radius;
}

/** 某块牌子是否走「盲文点阵 + 选择题」流程。 */
export function isBrailleSign(sign) {
  return !!(sign && typeof sign.braille === 'string' && sign.braille.trim() !== '');
}

export default {
  WALK_AWAY_RADIUS, DOT_ORDER,
  shuffle, buildOptions,
  cellBits, splitBrailleWords, countBrailleCells,
  distanceToSign, shouldAutoClose, isBrailleSign
};
