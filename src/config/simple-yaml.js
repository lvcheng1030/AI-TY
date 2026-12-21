/**
 * 极小的 YAML 子集解析器。
 *
 * 为什么需要它：本项目没有构建步骤、也不允许 npm install，
 * 而声音映射表必须以 YAML 形式外部化（策划可直接改）。
 * 所以这里只实现配置文件真正用到的 YAML 子集：
 *   - 缩进嵌套的映射（map）
 *   - 映射的值可以是嵌套 map、标量、行内数组
 *   - 标量列表（`- a`）与"列表里放映射"（`- key: v`）
 *   - 单/双引号字符串、整数/小数、true/false/null
 *   - `#` 注释（引号里的 # 不算）
 *
 * 不支持：锚点、标签、多文档、块标量（| / >）、复杂 flow 语法。
 * 遇到不支持的写法不要依赖它 —— 配置文件保持简单即可。
 */

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\' && quote === '"') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

/** 在引号之外找第一个「冒号 + 空白/行尾」，切出 key / rest */
function splitKey(text) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\' && quote === '"') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === ':' && (i === text.length - 1 || /\s/.test(text[i + 1]))) {
      return { key: text.slice(0, i).trim(), rest: text.slice(i + 1).trim() };
    }
  }
  return null;
}

function parseScalar(raw) {
  const s = String(raw).trim();
  if (s === '') return '';
  if (s === 'null' || s === '~' || s === 'Null' || s === 'NULL') return null;
  if (s === 'true' || s === 'True' || s === 'TRUE') return true;
  if (s === 'false' || s === 'False' || s === 'FALSE') return false;

  if (s.startsWith('[') && s.endsWith(']')) {
    return splitFlow(s.slice(1, -1)).map((part) => parseScalar(part));
  }
  if (s.startsWith('{') && s.endsWith('}')) {
    const obj = {};
    for (const part of splitFlow(s.slice(1, -1))) {
      const kv = splitKey(part);
      if (kv) obj[parseKey(kv.key)] = parseScalar(kv.rest);
    }
    return obj;
  }

  if (s.startsWith('"') && s.endsWith('"')) {
    try { return JSON.parse(s); } catch (_) { return s.slice(1, -1); }
  }
  if (s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(s)) return Number(s);
  return s;
}

function parseKey(raw) {
  const s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"')) { try { return JSON.parse(s); } catch (_) { return s.slice(1, -1); } }
  if (s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1);
  return s;
}

function splitFlow(text) {
  const parts = [];
  let cur = '';
  let quote = null;
  let depth = 0;
  for (const ch of text) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '[' || ch === '{') depth++;
    if (ch === ']' || ch === '}') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim() !== '') parts.push(cur);
  return parts;
}

/**
 * 解析 YAML 子集。
 * @param {string} text
 * @returns {any}
 */
export function parseYaml(text) {
  const source = String(text ?? '');
  const lines = [];
  for (const rawLine of source.split(/\r?\n/)) {
    const noComment = stripComment(rawLine);
    if (noComment.trim() === '') continue;
    if (/^\s*(---|\.\.\.)\s*$/.test(noComment)) continue;
    const indent = noComment.match(/^ */)[0].length;
    lines.push({ indent, content: noComment.slice(indent).trimEnd() });
  }
  if (lines.length === 0) return {};

  let i = 0;

  function parseBlock(indent) {
    if (i >= lines.length) return null;
    const line = lines[i];
    if (line.indent < indent) return null;
    if (isSeq(line.content)) return parseSeq(line.indent);
    return parseMap(line.indent);
  }

  function isSeq(content) {
    return content === '-' || content.startsWith('- ');
  }

  function readValue(key, rest, keyIndent, siblingIndent) {
    // 当前行已经走到下一个 token
    if (rest !== '') return parseScalar(rest);
    if (i < lines.length && lines[i].indent > keyIndent) {
      // 如果是列表项的第一个 key，兄弟 key 缩进与 item 内部缩进可能相同，
      // 因此由 siblingIndent 决定：只有比它更深的才是本 key 的子块。
      const nextIndent = lines[i].indent;
      if (siblingIndent === null || nextIndent > siblingIndent || isSeq(lines[i].content)) {
        return parseBlock(nextIndent);
      }
    }
    return null;
  }

  function parseMap(indent) {
    const obj = {};
    while (i < lines.length && lines[i].indent === indent && !isSeq(lines[i].content)) {
      const kv = splitKey(lines[i].content);
      if (!kv) { i++; continue; }
      i++;
      obj[parseKey(kv.key)] = readValue(kv.key, kv.rest, indent, null);
    }
    return obj;
  }

  /** 列表项 `- key: value` 形式的映射，继续读取同缩进的兄弟 key */
  function parseSeqMapItem(firstKey, firstRest, seqIndent) {
    const obj = {};
    const childIndent = seqIndent + 2;
    obj[parseKey(firstKey)] = readValue(firstKey, firstRest, seqIndent, childIndent);
    while (i < lines.length && lines[i].indent === childIndent && !isSeq(lines[i].content)) {
      const kv = splitKey(lines[i].content);
      if (!kv) { i++; continue; }
      i++;
      obj[parseKey(kv.key)] = readValue(kv.key, kv.rest, childIndent, null);
    }
    return obj;
  }

  function parseSeq(indent) {
    const arr = [];
    while (i < lines.length && lines[i].indent === indent && isSeq(lines[i].content)) {
      const content = lines[i].content;
      const after = content === '-' ? '' : content.slice(1).trim();
      i++;
      if (after === '') {
        if (i < lines.length && lines[i].indent > indent) arr.push(parseBlock(lines[i].indent));
        else arr.push(null);
        continue;
      }
      const kv = splitKey(after);
      if (kv) arr.push(parseSeqMapItem(kv.key, kv.rest, indent));
      else arr.push(parseScalar(after));
    }
    return arr;
  }

  const value = parseBlock(lines[0].indent);
  return value === null ? {} : value;
}

export default parseYaml;
