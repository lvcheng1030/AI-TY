#!/usr/bin/env node
/**
 * 第三关音频资产联调校验（Node，无依赖）
 *
 *   node assets/_audio_src/validate_assets.mjs
 *
 * 1. materials.MANIFEST 是否保留旧名字 + 加上 7 个新名字；
 * 2. 清单里每个名字是否都能在 assets/amb|sfx 下找到 .mp3 或 .wav（fs 检查）；
 * 3. 用 mock fetch + mock AudioContext 真跑一遍 materials.preload()：
 *    13 个素材全部 loaded、0 个 missing（即 mp3/wav 扩展名路由与兜底都工作）；
 * 4. 107 条 lines.csv 的 id 是否全部有 assets/voice/{id}.mp3，manifest.json 哈希是否同步；
 * 5. scene3.json 的 emitter / listening fx 名字是否都在 MANIFEST 里。
 *
 * 失败时退出码 = 1。只读，不写任何文件。
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');            // AI-TY-3act/
const ASSETS = path.join(ROOT, 'assets');
const VOICE_DIR = path.join(ASSETS, 'voice');

const materials = await import('../../src/audio/materials.js');

let failures = 0;
const ok = (msg) => console.log(`  PASS  ${msg}`);
const fail = (msg) => { failures++; console.error(`  FAIL  ${msg}`); };
const assert = (cond, msg) => (cond ? ok(msg) : fail(msg));

const OLD_AMB = ['traffic_low', 'crowd', 'wind', 'bike_bell'];
const OLD_SFX = ['blocked', 'success', 'hint'];
const NEW_AMB = ['spring_drip'];
const NEW_SFX = ['hall_echo', 'pine_hollow', 'meian_beats', 'meian_last_beat', 'crossing_green', 'record_click'];
const WAV_NAMES = new Set([...NEW_AMB, ...NEW_SFX]);

/* ---------- tiny CSV parser (handles quoted commas) ---------- */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.length > 1 || row[0].trim() !== '') rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.length > 1 || row[0].trim() !== '') rows.push(row);
  return rows;
}

/* ---------- 1. MANIFEST ---------- */
console.log('\n[1] MANIFEST');
const M = materials.MANIFEST;
assert(Array.isArray(M.amb) && Array.isArray(M.sfx), 'MANIFEST 仍有 amb / sfx 两个数组');
assert(JSON.stringify(M.amb.slice(0, 4)) === JSON.stringify(OLD_AMB), '旧 amb 名字与顺序保留：' + OLD_AMB.join(', '));
assert(JSON.stringify(M.sfx.slice(0, 3)) === JSON.stringify(OLD_SFX), '旧 sfx 名字与顺序保留：' + OLD_SFX.join(', '));
for (const n of NEW_AMB) assert(M.amb.includes(n), `amb 含新名字 ${n}`);
for (const n of NEW_SFX) assert(M.sfx.includes(n), `sfx 含新名字 ${n}`);
assert(M.amb.filter((n) => n === 'spring_drip').length === 1 && M.sfx.filter((n) => n === 'spring_drip').length === 0,
  'spring_drip 只在 amb（不在 sfx）');
assert(new Set([...M.amb, ...M.sfx]).size === M.amb.length + M.sfx.length, '清单内没有重名');
console.log(`  info  amb ${M.amb.length} 个，sfx ${M.sfx.length} 个`);

/* ---------- 2. 文件存在性（fs） ---------- */
console.log('\n[2] 清单 → 文件（fs）');
const resolved = new Map();   // name -> {rel, ext}
let fsMissing = 0;
for (const [dir, names] of Object.entries(M)) {
  for (const name of names) {
    const wantWav = WAV_NAMES.has(name);
    const cands = wantWav ? ['.wav', '.mp3'] : ['.mp3', '.wav'];
    const hit = cands.map((e) => path.join(ASSETS, dir, name + e)).find((p) => fs.existsSync(p) && fs.statSync(p).size > 0);
    if (!hit) { fsMissing++; fail(`${dir}/${name}: 找不到 ${cands.join(' 或 ')}`); continue; }
    const ext = path.extname(hit);
    if ((wantWav && ext !== '.wav') || (!wantWav && ext !== '.mp3')) {
      fail(`${dir}/${name}: 扩展名 ${ext} 与预期 ${wantWav ? '.wav' : '.mp3'} 不符（${path.basename(hit)}）`);
      continue;
    }
    resolved.set(name, { rel: path.relative(ROOT, hit).replaceAll('\\', '/'), ext, size: fs.statSync(hit).size });
    console.log(`  ok    ${dir}/${name} → ${path.basename(hit)}  (${(fs.statSync(hit).size / 1024).toFixed(0)} KB)`);
  }
}
assert(fsMissing === 0, `MANIFEST 里 ${M.amb.length + M.sfx.length} 个名字的文件全部存在`);
const extCount = [...resolved.values()].reduce((a, v) => ((a[v.ext] = (a[v.ext] || 0) + 1), a), {});
console.log('  info  扩展名分布:', JSON.stringify(extCount));

/* ---------- 3. mock fetch + AudioContext 真跑 preload ---------- */
console.log('\n[3] materials.preload()（mock fetch + mock ctx，读取真实文件）');
const fetchLog = [];
let denyFirstWavOnce = null;      // 用来演练“wav 404 → 回退 mp3”
let serveAltBytesOnce = null;     // 回退 .mp3 的请求：拿 record_click.wav 的字节冒充（只为走通 fallback 分支）
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  fetchLog.push(String(url));
  if (denyFirstWavOnce && String(url).endsWith(denyFirstWavOnce + '.wav')) {
    denyFirstWavOnce = null;
    return { ok: false, status: 404, async arrayBuffer() { return new ArrayBuffer(0); } };
  }
  if (serveAltBytesOnce && String(url).endsWith(serveAltBytesOnce + '.mp3')) {
    const data = await fsp.readFile(path.join(ASSETS, 'sfx', serveAltBytesOnce + '.wav'));
    return {
      ok: true,
      status: 200,
      async arrayBuffer() { return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength); },
    };
  }
  const rel = String(url).replace(/^\.\//, '');
  const full = path.join(ROOT, rel);
  try {
    const data = await fsp.readFile(full);
    return {
      ok: true,
      status: 200,
      async arrayBuffer() { return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength); },
    };
  } catch {
    return { ok: false, status: 404 };
  }
};

const decoded = [];
const mockCtx = {
  sampleRate: 44100,
  decodeAudioData(arrayBuffer, cb, errCb) {
    const b = Buffer.from(arrayBuffer);
    const looksWav = b.subarray(0, 4).toString('latin1') === 'RIFF';
    const looksMp3 = b.subarray(0, 3).toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    decoded.push({ bytes: b.length, looksWav, looksMp3 });
    if (looksWav || looksMp3) return Promise.resolve({ sampleRate: 44100, duration: 0, length: 1 });
    return Promise.resolve(null);
  },
};

const r = await materials.preload(mockCtx);
assert(r.missing.length === 0, `preload missing = []（实际 ${JSON.stringify(r.missing)}）`);
assert(r.loaded.length === M.amb.length + M.sfx.length, `preload loaded ${r.loaded.length} / ${M.amb.length + M.sfx.length}`);
assert(fetchLog.length === r.loaded.length,
  `每个名字只请求约定扩展名一次：fetch ${fetchLog.length} 次 / ${r.loaded.length} 个名字（没有多余 404 探测）`);
for (const n of [...NEW_AMB, ...NEW_SFX]) assert(materials.has(n), `buffers 里有 ${n}`);
assert(materials.missingList().length === 0, 'materials.missingList() = []');
assert(materials.loadedList().length === r.loaded.length, `loadedList() = ${materials.loadedList().length}`);
const scan = materials.scan();
assert(scan.amb.some((x) => x.name === 'spring_drip' && x.loaded) && scan.sfx.length === 9 && scan.sfx.every((x) => x.loaded),
  'scan(): amb 里 spring_drip 已加载，sfx 9 个全部已加载');
assert(decoded.length === 14 && decoded.filter((x) => x.looksWav).length === 7 && decoded.filter((x) => x.looksMp3).length === 7,
  `解码到的字节头正确：7 个 WAV(RIFF) + 7 个 mp3（MPEG 帧同步字）`);

// 演练 fallback：把 record_click 的 .wav 404 掉，应自动尝试 .mp3 并成功
// （用 record_click.wav 的字节冒充回退请求的响应，只为走通 fallback 分支）
denyFirstWavOnce = 'record_click';
serveAltBytesOnce = 'record_click';
const fetchBefore = fetchLog.length;
const r2 = await materials.preload(mockCtx);
const fallbackReq = fetchLog.slice(fetchBefore).filter((u) => u.includes('record_click'));
assert(r2.missing.length === 0 && fallbackReq.some((u) => u.endsWith('record_click.wav')) && fallbackReq.some((u) => u.endsWith('record_click.mp3')),
  `fallback：record_click.wav 404 → 自动请求 record_click.mp3（${fallbackReq.join(' → ')}）`);
serveAltBytesOnce = null;
globalThis.fetch = realFetch;

/* ---------- 4. lines.csv / voice / manifest ---------- */
console.log('\n[4] 107 条语音');
const csvText = fs.readFileSync(path.join(ROOT, 'content', 'lines.csv'), 'utf8');
const rows = parseCsv(csvText);
const head = rows.shift();
assert(head.join(',') === 'id,text,voice,scene', 'lines.csv 表头 id,text,voice,scene');
const ids = rows.map((x) => x[0]);
assert(ids.length === 107, `lines.csv 共 ${ids.length} 条（应 107）`);
assert(new Set(ids).size === ids.length, 'line id 无重复');
const h = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16);
const vmanifest = JSON.parse(fs.readFileSync(path.join(VOICE_DIR, 'manifest.json'), 'utf8'));
const vkeys = Object.keys(vmanifest);
assert(vkeys.length === 107 && ids.every((id) => vkeys.includes(id)),
  `voice/manifest.json 恰有 ${vkeys.length} 条，与 lines.csv id 一一对应`);

let missingVoice = [], badManifest = [], badMagic = [], tiny = [];
for (const [id, text, voice] of rows) {
  const p = path.join(VOICE_DIR, id + '.mp3');
  if (!fs.existsSync(p) || fs.statSync(p).size === 0) { missingVoice.push(id); continue; }
  const sz = fs.statSync(p).size;
  if (sz < 2000) tiny.push(`${id}:${sz}B`);
  const b = fs.readFileSync(p).subarray(0, 3);
  if (!(b.toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0))) badMagic.push(id);
  const e = vmanifest[id];
  if (!e || e.hash !== h(text) || e.voice !== voice || e.text !== text) badManifest.push(id);
}
assert(missingVoice.length === 0, `107 条 id 全部有非空 assets/voice/{id}.mp3（缺失 ${missingVoice.length}）`);
assert(tiny.length === 0, `没有过小（<2 KB）的 mp3（异常：${tiny.join(', ') || '无'}）`);
assert(badMagic.length === 0, `mp3 文件头都是 ID3 或 MPEG 帧同步（异常 ${badMagic.length}）`);
assert(badManifest.length === 0, `manifest 的 hash/voice/text 与 lines.csv 完全同步（异常 ${badManifest.length}）`);
const extraMp3 = fs.readdirSync(VOICE_DIR).filter((f) => f.endsWith('.mp3') && !ids.includes(f.slice(0, -4)));
assert(extraMp3.length === 0, `assets/voice 没有多余 mp3（多出 ${extraMp3.length}：${extraMp3.join(', ') || '无'}）`);
const totalMb = fs.readdirSync(VOICE_DIR).filter((f) => f.endsWith('.mp3')).reduce((s, f) => s + fs.statSync(path.join(VOICE_DIR, f)).size, 0) / 1024 / 1024;
console.log(`  info  voice 总计 ${totalMb.toFixed(2)} MB，${ids.length} 个 mp3，manifest ${vkeys.length} 条`);

/* ---------- 5. scene3 引用 ---------- */
console.log('\n[5] scene3.json 的音频引用');
const scene3 = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'scene3.json'), 'utf8'));
const refs = new Set();
for (const e of scene3.emitters || []) refs.add(e.audio);
for (const st of scene3.listening?.stamps || []) {
  if (st.fx?.audio) refs.add(st.fx.audio);
  if (st.trigger?.answerFx) refs.add(st.trigger.answerFx);
}
if (scene3.listening?.westGate?.greenFx) refs.add(scene3.listening.westGate.greenFx);
if (scene3.listening?.westGate?.recordFx) refs.add(scene3.listening.westGate.recordFx);
const allManifest = new Set([...M.amb, ...M.sfx]);
const notInManifest = [...refs].filter((n) => !allManifest.has(n));
const notResolved = [...refs].filter((n) => !resolved.has(n));
assert(notInManifest.length === 0, `scene3 引用的 ${refs.size} 个音频名都在 MANIFEST 里（缺 ${notInManifest.join(', ') || '无'}）`);
assert(notResolved.length === 0, `scene3 引用的 ${refs.size} 个音频名都有文件（缺 ${notResolved.join(', ') || '无'}）`);
console.log('  info  引用:', [...refs].sort().join(', '));

/* ---------- summary ---------- */
console.log(`\n===== ${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'} =====`);
process.exit(failures === 0 ? 0 : 1);
