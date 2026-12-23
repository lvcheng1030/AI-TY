#!/usr/bin/env node
/**
 * tools/check_scene3.mjs —— 第三关「最后一拍」静态 / 数据校验（无第三方依赖）。
 *
 * 对应 implementation/audit.md §9.3：把 content/scene3.json、story*.json、
 * scene1/scene2 回归锁、content/lines.csv|lines.json、assets/voice 与音效清单、
 * 盲道几何/读牌窗抽查一次跑完。不启动浏览器、不写文件。
 *
 * 运行：node tools/check_scene3.mjs   （从任意 cwd 均可；退出码 0=全过，1=有失败）
 */
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = (...parts) => path.join(ROOT, ...parts);

let passCount = 0;
const failures = [];

function ok(cond, msg, detail) {
  if (cond) {
    passCount += 1;
    return true;
  }
  const extra = detail === undefined ? '' : `  ← ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`;
  failures.push(`${msg}${extra}`);
  return false;
}

function eq(actual, expected, msg) {
  return ok(Object.is(actual, expected), msg, `actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
}

function section(title) {
  console.log(`\n[${title}]`);
}

function readJson(rel) {
  return JSON.parse(readFileSync(P(rel), 'utf8'));
}

/* ------------------------------ 小工具 ------------------------------ */

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') {
      row.push(field); field = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); if (row.some((x) => x !== '')) rows.push(row); }
  return rows;
}

const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function distToSegment(p, a, b) {
  const abx = b[0] - a[0], abz = b[1] - a[1];
  const l2 = abx * abx + abz * abz;
  let t = l2 > 0 ? ((p[0] - a[0]) * abx + (p[1] - a[1]) * abz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + abx * t), p[1] - (a[1] + abz * t));
}

function distToPolyline(p, points) {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i++) best = Math.min(best, distToSegment(p, points[i], points[i + 1]));
  return best;
}

function nearestSign(signs, p, radius = 4) {
  let best = null, bestD = Infinity;
  for (const s of signs) {
    const d = dist2(s.pos, p);
    if (d <= radius && d < bestD) { bestD = d; best = s; }
  }
  return best;
}

function inRect(p, rect) {
  return p[0] >= rect[0] && p[0] <= rect[0] + rect[2] && p[1] >= rect[1] && p[1] <= rect[1] + rect[3];
}

function fileSize(rel) {
  const f = P(rel);
  return existsSync(f) ? statSync(f).size : -1;
}

function audioFileFor(dir, name) {
  for (const ext of ['.wav', '.mp3']) {
    const rel = `assets/${dir}/${name}${ext}`;
    if (existsSync(P(rel))) return rel;
  }
  return null;
}

/* ------------------------------ 读入数据 ------------------------------ */

const scene3 = readJson('content/scene3.json');
const scene1 = readJson('content/scene1.json');
const scene2 = readJson('content/scene2.json');
const story1 = readJson('content/story1.json');
const story321 = readJson('content/story321.json');
const story3 = readJson('content/story3.json');
const linesJson = readJson('content/lines.json');
const voiceManifest = readJson('assets/voice/manifest.json');
const { MANIFEST } = await import(pathToFileURL(P('src/audio/materials.js')).href);

const csvRows = parseCsv(readFileSync(P('content/lines.csv'), 'utf8'));
const csvHeader = csvRows[0];
const csv = csvRows.slice(1).map((r) => ({ id: r[0], text: r[1], voice: r[2], scene: r[3] }));
const csvById = new Map(csv.map((r) => [r.id, r]));
const lineIds = new Set(csv.map((r) => r.id));

console.log('==== 第三关静态 / 数据校验（check_scene3.mjs）====');
console.log(`根目录: ${ROOT}`);

/* ============================== 1. scene3 主结构 ============================== */
section('1. scene3.json 主结构与任务顺序');
eq(scene3.id, 'sipailou_last_beat', 'scene3.id === sipailou_last_beat');
ok(typeof scene3.title === 'string' && scene3.title.includes('最后一拍'), 'scene3.title 含「最后一拍」');
ok(Array.isArray(scene3.tasks) && scene3.tasks.length === 5, 'scene3.tasks 共 5 个', scene3.tasks?.length);
ok(new Set(scene3.tasks.map((t) => t.id)).size === 5, 'scene3.tasks id 无重复');

const reaches = scene3.tasks.filter((t) => t.type === 'reach');
eq(reaches.length, 4, 'reach 任务 4 个（三听点 + write_last_page）');
eq(reaches[reaches.length - 1]?.id, 'write_last_page', 'write_last_page 必须是最后一个 reach');
eq(reaches[reaches.length - 1]?.line, 'L_S3_RECORD', 'write_last_page.line === L_S3_RECORD');
for (const r of reaches) {
  ok(Array.isArray(r.target) && r.target.length === 2 && r.target[0] === 999 && r.target[1] === 999,
    `reach ${r.id}.target === [999,999]（占位，靠 listening 发 TASK_DONE）`, r.target);
}
const avoid = scene3.tasks.find((t) => t.id === 'bypass_barrier');
ok(!!avoid, 'bypass_barrier 任务存在');
eq(avoid?.type, 'avoid', 'bypass_barrier.type === avoid');
eq(avoid?.obstacleId, 'barrier', 'bypass_barrier.obstacleId === barrier');
ok((scene3.obstacles || []).some((o) => o.id === 'barrier'), 'obstacles 里有 barrier');
eq(scene3.tasks[0]?.id, 'bypass_barrier', 'bypass_barrier 在 tasks 第 1 位（其余 reach 顺序与 listening 一致）');
ok((scene3.obstacles || []).length === 21, 'scene3 obstacles 21 个', scene3.obstacles?.length);
ok((scene3.signs || []).length === 8, 'scene3 signs 8 块', scene3.signs?.length);
ok((scene3.emitters || []).length === 8, 'scene3 emitters 8 个', scene3.emitters?.length);
ok(Array.isArray(scene3.listening?.stamps) && scene3.listening.stamps.length === 3, 'listening.stamps 3 枚');

/* ============================== 2. listening 引用闭合 ============================== */
section('2. listening 引用闭合（台词 / 告示牌 / 任务 / 音效）');
const L = scene3.listening;
const signIds = new Set((scene3.signs || []).map((s) => s.id));
const taskIds = new Set((scene3.tasks || []).map((t) => t.id));
const stampIds = L.stamps.map((s) => s.id);
const expectStamps = ['echo', 'wind', 'beat'];
eq(JSON.stringify(stampIds), JSON.stringify(expectStamps), 'stamps 顺序 echo → wind → beat');
eq(JSON.stringify(L.stamps.map((s) => s.taskId)), JSON.stringify(['listen_echo', 'listen_wind', 'listen_beat']),
  'stamps[].taskId 一一对应 listen_echo/wind/beat');

for (const s of L.stamps) {
  ok(taskIds.has(s.taskId), `stamp ${s.id}.taskId ∈ scene3.tasks`, s.taskId);
  ok(signIds.has(s.signId), `stamp ${s.id}.signId ∈ scene3.signs`, s.signId);
  ok(Array.isArray(s.zone?.pos) && Number.isFinite(s.zone?.radius) && s.zone.radius > 0, `stamp ${s.id}.zone 合法`);
  ok(Number.isFinite(s.fx?.ms) && s.fx.ms > 0, `stamp ${s.id}.fx.ms > 0`);
  eq(s.fx?.ms, s.id === 'wind' ? 8000 : 6800, `stamp ${s.id}.fx.ms 与音效一致`);
  ok(Number.isFinite(s.retryAfterMs) && s.retryAfterMs === 5000, `stamp ${s.id}.retryAfterMs === 5000`);
  for (const k of ['zone', 'done', 'retry']) {
    ok(lineIds.has(s.lines?.[k]), `stamp ${s.id}.lines.${k} 台词 ∈ lines.csv`, s.lines?.[k]);
  }
  ok(s.fx?.audio && (MANIFEST.amb.includes(s.fx.audio) || MANIFEST.sfx.includes(s.fx.audio)),
    `stamp ${s.id}.fx.audio 在 MANIFEST`, s.fx?.audio);
  if (s.trigger?.forbidLine) ok(lineIds.has(s.trigger.forbidLine), `stamp ${s.id}.trigger.forbidLine ∈ lines.csv`);
}

// 已落盘的关键数值（防止被误改回审计前的值）
eq(L.stamps[0].trigger?.type, 'cane_facing', 'echo trigger.type === cane_facing');
eq(L.stamps[0].trigger?.halfAngleDeg, 180, 'echo trigger.halfAngleDeg === 180（不做朝向门）');
eq(L.stamps[1].trigger?.type, 'stand_still', 'wind trigger.type === stand_still');
eq(L.stamps[1].trigger?.holdMs, 1000, 'wind trigger.holdMs === 1000');
eq(L.stamps[1].trigger?.forbidObstacle, 'pine', 'wind forbidObstacle === pine');
eq(L.stamps[2].trigger?.type, 'beat_answer', 'beat trigger.type === beat_answer');
eq(L.stamps[2].trigger?.answerFx, 'meian_last_beat', 'beat answerFx === meian_last_beat');
ok(MANIFEST.sfx.includes(L.stamps[2].trigger?.answerFx), 'answerFx ∈ MANIFEST.sfx');

for (const h of L.hints || []) {
  ok(lineIds.has(h.line), `hint ${h.id}.line ∈ lines.csv`, h.line);
  ok(Array.isArray(h.pos) && h.pos.length === 2, `hint ${h.id}.pos 合法`);
  ok(Number.isFinite(h.radius) && h.radius > 0, `hint ${h.id}.radius > 0`);
}

const wg = L.westGate;
ok(!!wg, 'westGate 存在');
ok(signIds.has(wg.signId), 'westGate.signId ∈ signs', wg.signId);
ok(taskIds.has(wg.taskId), 'westGate.taskId ∈ tasks', wg.taskId);
eq(wg.taskId, 'write_last_page', 'westGate.taskId === write_last_page');
eq(wg.signId, 'sign_west', 'westGate.signId === sign_west');
  eq(wg.recordLine, 'L_S3_RECORD', 'westGate.recordLine === L_S3_RECORD');
  eq(wg.goLine, 'L_S3_WEST_GO', 'westGate.goLine === L_S3_WEST_GO');
eq(wg.recordLine, reaches[reaches.length - 1].line, 'recordLine 与 write_last_page.line 一致');
eq(wg.outro, scene3.id, 'westGate.outro === scene3.id（story.playOutro 的键）');
eq(story3.sceneId, wg.outro, 'story3.sceneId === westGate.outro');
ok(lineIds.has(wg.zoneLine), 'westGate.zoneLine ∈ lines.csv', wg.zoneLine);
ok(lineIds.has(wg.missingLine), 'westGate.missingLine ∈ lines.csv', wg.missingLine);
  ok(lineIds.has(wg.recordLine), 'westGate.recordLine ∈ lines.csv', wg.recordLine);
  ok(lineIds.has(wg.goLine), 'westGate.goLine ∈ lines.csv', wg.goLine);
eq(JSON.stringify(Object.keys(wg.missing || {}).sort()), JSON.stringify([...stampIds].sort()),
  'westGate.missing 的 key === stamp ids（echo/wind/beat）');
for (const [k, v] of Object.entries(wg.missing || {})) ok(lineIds.has(v), `westGate.missing.${k} ∈ lines.csv`, v);
ok(MANIFEST.sfx.includes(wg.greenFx), 'greenFx crossing_green ∈ MANIFEST.sfx', wg.greenFx);
ok(MANIFEST.sfx.includes(wg.recordFx), 'recordFx record_click ∈ MANIFEST.sfx', wg.recordFx);
ok(Array.isArray(wg.zone?.pos) && Number.isFinite(wg.zone?.radius), 'westGate.zone 合法');
ok(lineIds.has(L.allDoneLine), 'allDoneLine ∈ lines.csv', L.allDoneLine);

// 所有 listening 台词 id（按字段显式枚举；greenFx/recordFx/outro 是音效名/场景 id，不是台词）都在 lines.csv
const listeningLineIds = new Set();
for (const s of L.stamps || []) {
  for (const k of ['zone', 'done', 'retry']) if (s.lines?.[k]) listeningLineIds.add(s.lines[k]);
  if (s.trigger?.forbidLine) listeningLineIds.add(s.trigger.forbidLine);
}
for (const h of L.hints || []) if (h.line) listeningLineIds.add(h.line);
if (L.allDoneLine) listeningLineIds.add(L.allDoneLine);
for (const k of ['zoneLine', 'missingLine', 'recordLine', 'goLine']) if (wg[k]) listeningLineIds.add(wg[k]);
for (const v of Object.values(wg.missing || {})) if (v) listeningLineIds.add(v);
let badLine = [];
for (const id of listeningLineIds) if (!lineIds.has(id)) badLine.push(id);
ok(badLine.length === 0, 'listening 的所有台词 id 都在 lines.csv', badLine);
eq(listeningLineIds.size, 19, 'listening 台词 id 去重后 19 条（与 listening.voiceLineIds() 一致）');
ok(listeningLineIds.has('L_S3_ZONE_HALL') && listeningLineIds.has('L_S3_RECORD') && listeningLineIds.has('L_S3_MISS_BEAT'),
  'listening 台词集合覆盖 zone / record / missing');

/* ============================== 3. 剧情（story1 / 321 / 3） ============================== */
section('3. 剧情 JSON：sceneId、条目结构、voice 闭合');
const storySpecs = [
  ['story1', story1, 'dorm_to_teach', 6, 0],
  ['story321', story321, 'braille_reading_room', 7, 17],
  ['story3', story3, 'sipailou_last_beat', 6, 15]
];
for (const [name, st, sceneId, introN, outroN] of storySpecs) {
  eq(st.sceneId, sceneId, `${name}.sceneId === ${sceneId}`);
  eq(st.intro.length, introN, `${name}.intro ${introN} 句`);
  eq((st.outro || []).length, outroN, `${name}.outro ${outroN} 句`);
  let bad = 0, voiced = 0, nullVoice = 0;
  for (const arr of [st.intro, st.outro || []]) {
    for (const item of arr) {
      if (!item || typeof item.text !== 'string' || !item.text.trim()) bad += 1;
      if (!item || !('voice' in item)) { bad += 1; continue; }
      if (item.voice == null) nullVoice += 1;
      else if (typeof item.voice !== 'string' || !lineIds.has(item.voice)) bad += 1;
      else voiced += 1;
    }
  }
  eq(bad, 0, `${name}: 每项都有 text 字符串 + voice(string|null) 且 voice ∈ lines.csv`);
  ok(voiced === introN + outroN, `${name}: 当前内容全部有 voice（${introN + outroN} 句）`, { voiced, nullVoice });
}
ok(story1.intro[1].text.includes('视障学生'), 'story1 明写「视障学生」');
ok(story3.intro[0].text.includes('虚构'), 'story3.intro[0] 是可听的虚构声明');
eq(story3.outro[0].text, '「绿灯，请通行。」', 'story3.outro[0].text === 「绿灯，请通行。」');
eq(story3.outro[0].voice, 'L_S3_GREEN', 'story3.outro[0].voice === L_S3_GREEN（crossing_green 不得再含人声）');
eq(story3.outro[1].voice, 'L_S3_GREEN_AFTER', 'story3.outro[1].voice === L_S3_GREEN_AFTER');
for (const id of ['L_S2_OUT_10B','L_S2_OUT_11B','L_S2_OUT_13B','L_S3_OUT_07B','L_S3_OUT_09B','L_S3_GREEN_AFTER']) {
  ok(lineIds.has(id), `v3 新增台词 ${id} ∈ lines.csv`);
}
for (const id of ['L_S3_HALL','L_S3_MEIAN']) ok(!linesJson[id].includes('按空格'), `${id} 世界内文本不含「按空格」`);
ok(linesJson.L_S2_OUT_11.includes('都看不见'), 'L_S2_OUT_11 写明三人看不见');
ok(!linesJson.L_S2_OUT_13.includes('私人的托付'), 'L_S2_OUT_13 去「私人的托付」');
ok(!linesJson.L_S3_OUT_05.includes('不是秘密'), 'L_S3_OUT_05 旧盲文不自证「不是秘密」');
ok(!linesJson.L_S3_OUT_09.includes('翻回正面'), 'L_S3_OUT_09 不再「翻回正面」');
ok(!linesJson.L_S3_OUT_11.includes('空白磁带'), 'L_S3_OUT_11 不再「空白磁带」');
ok(!linesJson.L_S3_IN_01.includes('夜间入校'), 'L_S3_IN_01 不再说「夜间入校」');


/* ============================== 4. 场景 1 回归锁 ============================== */
section('4. scene1 回归锁（3 个任务 / 无 read_slip / sign_slip 可读）');
eq(scene1.id, 'dorm_to_teach', 'scene1.id === dorm_to_teach');
eq(scene1.tasks.length, 3, 'scene1.tasks.length === 3（不加 read_slip 必做任务）');
ok(!scene1.tasks.some((t) => t.id === 'read_slip' || t.signId === 'sign_slip'),
  'scene1 没有 read_slip / 也没有把 sign_slip 挂成 read 任务');
eq(scene1.tasks.filter((t) => t.type === 'read').length, 1, 'scene1 只有 read_bikes_sign 一个 read 任务');
const slipTask = scene1.tasks.find((t) => t.id === 'reach_teach');
const slipSign = (scene1.signs || []).find((s) => s.id === 'sign_slip');
ok(!!slipTask, 'scene1 有 reach_teach');
ok(!!slipSign, 'scene1 有 sign_slip');
eq(slipTask?.line, 'L_SIGN_SLIP', 'reach_teach.line === L_SIGN_SLIP');
ok(lineIds.has(slipTask?.line), 'L_SIGN_SLIP ∈ lines.csv');
ok(slipTask && slipSign && Array.isArray(slipTask.target) && dist2(slipTask.target, slipSign.pos) <= 4,
  'sign_slip 在 reach_teach 的 4m 读牌窗内', slipTask && slipSign ? dist2(slipTask.target, slipSign.pos) : 'n/a');
const s1t = scene1.tiles.find((t) => t.type === 'tactile');
ok(slipSign && distToPolyline(slipSign.pos, s1t.points) > 0.6,
  'sign_slip 不在盲道带内（偏离中心线 > 0.6m，不挡盲道）', slipSign ? distToPolyline(slipSign.pos, s1t.points) : 'n/a');
ok((scene1.tasks || []).every((t) => t.id !== 'sign_slip'), 'sign_slip 不是任务 id（只作告示牌）');

/* ============================== 5. lines / 语音 / 音效资产 ============================== */
section('5. lines.csv / lines.json / manifest / 语音 mp3 / 音效 MANIFEST');
eq(JSON.stringify(csvHeader), JSON.stringify(['id', 'text', 'voice', 'scene']), 'lines.csv 表头 id,text,voice,scene');
eq(csv.length, 121, 'lines.csv 121 条');
eq(lineIds.size, 121, 'lines.csv id 无重复');
ok(csv.every((r) => r.id && r.text.trim() && r.voice), 'lines.csv 每行 id/text/voice 非空');

const voiceFiles = readdirSync(P('assets/voice')).filter((f) => f.endsWith('.mp3'));
eq(voiceFiles.length, 121, 'assets/voice 下 121 个 mp3');
const missingVoice = [];
const badVoice = [];
for (const r of csv) {
  const f = P('assets/voice', `${r.id}.mp3`);
  if (!existsSync(f)) { missingVoice.push(r.id); continue; }
  if (statSync(f).size < 1024) badVoice.push(r.id);
  else {
    const fd = readFileSync(f).subarray(0, 3);
    if (!(fd[0] === 0x49 && fd[1] === 0x44 && fd[2] === 0x33 || fd[0] === 0xff)) badVoice.push(r.id);
  }
}
ok(missingVoice.length === 0, '每条 lines.csv 都有 assets/voice/{id}.mp3', missingVoice.slice(0, 10));
ok(badVoice.length === 0, '所有 mp3 非空且帧头正常（ID3 / MPEG sync）', badVoice.slice(0, 10));
const extraMp3 = voiceFiles.filter((f) => !lineIds.has(f.slice(0, -4)));
ok(extraMp3.length === 0, 'assets/voice 没有 lines.csv 之外的多余 mp3', extraMp3.slice(0, 10));

eq(Object.keys(linesJson).length, 121, 'content/lines.json 121 条');
ok(csv.every((r) => linesJson[r.id] === r.text), 'lines.json 与 lines.csv 的 id→text 完全一致');
ok(Object.keys(linesJson).every((id) => lineIds.has(id)), 'lines.json 没有多余 id');

eq(Object.keys(voiceManifest).length, 121, 'assets/voice/manifest.json 121 条');
let manifestBad = [];
for (const r of csv) {
  const m = voiceManifest[r.id];
  if (!m) { manifestBad.push(`${r.id}:missing`); continue; }
  if (m.text !== r.text) manifestBad.push(`${r.id}:text`);
  if (m.voice !== r.voice) manifestBad.push(`${r.id}:voice`);
  const hash = createHash('sha256').update(r.text, 'utf8').digest('hex').slice(0, 16);
  if (m.hash !== hash) manifestBad.push(`${r.id}:hash`);
}
ok(manifestBad.length === 0, 'voice manifest 的 text/voice/hash 与 lines.csv 同步', manifestBad.slice(0, 10));

// 音效 MANIFEST：旧名字保留 + 7 个新名字就位
const ambSet = new Set(MANIFEST.amb);
const sfxSet = new Set(MANIFEST.sfx);
for (const name of ['traffic_low', 'crowd', 'wind', 'bike_bell']) ok(ambSet.has(name), `MANIFEST.amb 保留旧音效 ${name}`);
for (const name of ['blocked', 'success', 'hint']) ok(sfxSet.has(name), `MANIFEST.sfx 保留旧音效 ${name}`);
ok(ambSet.has('spring_drip'), 'MANIFEST.amb 新增 spring_drip');
for (const name of ['hall_echo', 'pine_hollow', 'meian_beats', 'meian_last_beat', 'crossing_green', 'record_click']) {
  ok(sfxSet.has(name), `MANIFEST.sfx 新增 ${name}`);
}
const manifestNames = [...MANIFEST.amb, ...MANIFEST.sfx];
eq(manifestNames.length, 14, 'MANIFEST 合计 14 个名字');
eq(new Set(manifestNames).size, 14, 'MANIFEST 无重名');
let audioMissing = [];
for (const [dir, names] of Object.entries(MANIFEST)) {
  for (const name of names) {
    const rel = audioFileFor(dir, name);
    if (!rel || statSync(P(rel)).size <= 0) audioMissing.push(`${dir}/${name}`);
  }
}
ok(audioMissing.length === 0, 'MANIFEST 的 14 个音效文件都在 assets/{amb,sfx} 且非空', audioMissing);
eq(JSON.stringify(MANIFEST.amb), JSON.stringify(['traffic_low', 'crowd', 'wind', 'bike_bell', 'spring_drip']),
  'MANIFEST.amb 顺序 = 旧 4 + spring_drip');
eq(JSON.stringify(MANIFEST.sfx), JSON.stringify(['blocked', 'success', 'hint', 'hall_echo', 'pine_hollow',
  'meian_beats', 'meian_last_beat', 'crossing_green', 'record_click']), 'MANIFEST.sfx 顺序 = 旧 3 + 新 6');

// scene3 引用的音效名（emitters + listening）全部 ∈ MANIFEST
const scene3Audio = new Set();
for (const e of scene3.emitters || []) scene3Audio.add(e.audio);
for (const s of L.stamps) scene3Audio.add(s.fx.audio);
scene3Audio.add(L.stamps[2].trigger.answerFx);
scene3Audio.add(wg.greenFx);
scene3Audio.add(wg.recordFx);
const unknownAudio = [...scene3Audio].filter((n) => !ambSet.has(n) && !sfxSet.has(n));
ok(unknownAudio.length === 0, 'scene3 引用的全部音效都在 MANIFEST', unknownAudio);
const expectAudio = ['traffic_low', 'wind', 'spring_drip', 'hall_echo', 'pine_hollow', 'meian_beats',
  'meian_last_beat', 'crossing_green', 'record_click'];
ok(expectAudio.every((n) => scene3Audio.has(n)), 'scene3 引用覆盖 9 个场景音效（3 个旧 + 新 6）',
  { missing: expectAudio.filter((n) => !scene3Audio.has(n)) });
eq(scene3Audio.size, 9, 'scene3 实际引用的音效数 = 9', [...scene3Audio]);

// 其余场景 emitter 的音频也在 MANIFEST（避免回归）
for (const [nm, sc] of [['scene1', scene1], ['scene2', scene2]]) {
  const bad = (sc.emitters || []).map((e) => e.audio).filter((a) => !ambSet.has(a) && !sfxSet.has(a));
  ok(bad.length === 0, `${nm}.emitters 的音频都在 MANIFEST`, bad);
}

/* ============================== 6. 几何抽查 ============================== */
section('6. 几何抽查：盲道长度 / 转角 / 听点牌位置 / 4m 读牌窗不重叠');
const tpath = scene3.tiles.find((t) => t.type === 'tactile');
ok(!!tpath, 'scene3 有 tactile 盲道');
eq(tpath.points.length, 5, '盲道折线 5 个点（4 段）');
let pathLen = 0;
for (let i = 1; i < tpath.points.length; i++) pathLen += dist2(tpath.points[i - 1], tpath.points[i]);
ok(Math.abs(pathLen - 105) < 0.01, '盲道总长 ≈ 105m', +pathLen.toFixed(3));
const turnAngles = [];
for (let i = 1; i < tpath.points.length - 1; i++) {
  const a = tpath.points[i - 1], b = tpath.points[i], c = tpath.points[i + 1];
  const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]];
  const cos = (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v));
  turnAngles.push(Math.round(Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI));
}
eq(JSON.stringify(turnAngles), JSON.stringify([90, 90, 90]), '盲道 3 个 90° 拐角（(0,-42)→(-20,-42)→(-20,-56)）');

// 四块听点牌在各自 zone 内
const zoneChecks = [
  ['echo', L.stamps[0].zone, L.stamps[0].signId],
  ['wind', L.stamps[1].zone, L.stamps[1].signId],
  ['beat', L.stamps[2].zone, L.stamps[2].signId],
  ['west', wg.zone, wg.signId]
];
for (const [name, zone, signId] of zoneChecks) {
  const sg = (scene3.signs || []).find((s) => s.id === signId);
  ok(!!sg, `${name}: 告示牌 ${signId} 存在`);
  if (sg) ok(dist2(sg.pos, zone.pos) <= zone.radius, `${name}: ${signId} 在 zone 内（${dist2(sg.pos, zone.pos).toFixed(2)} ≤ ${zone.radius}）`);
}

// sign_meian 不在 meian 障碍矩形里
const meianObs = (scene3.obstacles || []).find((o) => o.id === 'meian');
const meianSign = (scene3.signs || []).find((s) => s.id === 'sign_meian');
ok(meianObs && meianSign && !inRect(meianSign.pos, meianObs.rect), 'sign_meian 不在 meian 矩形内（不会读不到/站不进）',
  { rect: meianObs?.rect, pos: meianSign?.pos });

// 读牌锚点：站在每个 zone 圆心，nearestSign(4m) 唯一命中对应的听点牌
const anchors = [
  ['echo', [0, -42], 'sign_hall'],
  ['wind', [-29.5, -56], 'sign_pine'],
  ['beat', [-40, -56], 'sign_meian'],
  ['west', [-49, -56], 'sign_west']
];
for (const [name, p, expect] of anchors) {
  const hit = nearestSign(scene3.signs, p, 4);
  eq(hit?.id, expect, `${name} 区圆心 nearestSign(4m) === ${expect}`);
}

// 四块听点牌的 4m 读牌窗沿盲道采样不重叠（任意采样点至多一块听点牌可读；不会读错牌）
const listenSignSet = new Set(['sign_hall', 'sign_pine', 'sign_meian', 'sign_west']);
const samples = [];
for (let i = 0; i < tpath.points.length - 1; i++) {
  const a = tpath.points[i], b = tpath.points[i + 1];
  const LEN = Math.hypot(b[0] - a[0], b[1] - a[1]);
  for (let d = 0; d <= LEN; d += 0.25) {
    samples.push([a[0] + (b[0] - a[0]) * d / LEN, a[1] + (b[1] - a[1]) * d / LEN]);
  }
}
let overlaps = 0, readable = 0, missingBeatAtReadable = 0;
for (const p of samples) {
  const near = scene3.signs.filter((s) => dist2(s.pos, p) <= 4);
  const ls = near.filter((s) => listenSignSet.has(s.id));
  if (ls.length > 1) overlaps += 1;
  if (ls.length > 0) readable += 1;
}
eq(overlaps, 0, `盲道 ${samples.length} 个 0.25m 采样点上，4m 读牌窗无重叠（听点牌不会互相抢）`);
ok(readable > 0, '盲道采样中存在可读听点牌的区段', readable);

// 场景 1 的 sign_bikes 读牌锚点仍唯一（S1 e2e 依赖）
eq(nearestSign(scene1.signs, [1.1, -5.6], 4)?.id, 'sign_bikes', 'scene1 (1.1,-5.6) nearestSign(4m) === sign_bikes');

/* ============================== 7. scene2 锁定（S2 e2e 依赖） ============================== */
section('7. scene2 锁定：盲文 321 / 门禁 / 任务');
eq(scene2.id, 'braille_reading_room', 'scene2.id === braille_reading_room');
eq(scene2.tasks?.[0]?.id, 'braille_solved', 'scene2.tasks[0].id === braille_solved');
eq(scene2.braille?.code, '321', 'scene2.braille.code === 321');
eq((scene2.braille?.plates || []).length, 3, 'scene2 盲文牌 3 块');
eq(scene2.braille?.door?.pos?.[0], 0, 'scene2 门禁 x=0');
eq(scene2.braille?.door?.pos?.[1], -16, 'scene2 门禁 z=-16');
ok((scene2.braille?.plates || []).some((p) => p.text.includes('百位是 3')), '盲文牌含「百位是 3」');
ok((scene2.braille?.plates || []).some((p) => p.text.includes('十位是 2')), '盲文牌含「十位是 2」');
ok((scene2.braille?.plates || []).some((p) => p.text.includes('个位是 1')), '盲文牌含「个位是 1」');

/* ============================== 汇总 ============================== */
console.log('\n==== 汇总 ====');
console.log(`检查项：${passCount + failures.length}  ｜  通过：${passCount}  ｜  失败：${failures.length}`);
if (failures.length) {
  console.log('\n失败项：');
  failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`));
  process.exitCode = 1;
} else {
  console.log('ALL PASS');
}
