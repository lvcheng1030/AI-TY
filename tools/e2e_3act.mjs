#!/usr/bin/env node
/**
 * tools/e2e_3act.mjs —— 《循声而至》三关端到端试玩（CDP + 无头 Edge + 临时 profile）。
 *
 * 覆盖（对 implementation/audit.md §9.4 / task-13）：
 *   1. 开始页三关直达链接与目标 href、虚构声明、视障学生文案；
 *   2. S1 完成（3/3、评级/最佳、下一关可见）→ 点 #t6-next 真跳转进 S2；
 *   3. S2：E 摸盲文牌 / E 开门禁 / 真数字 321 + Enter → 真 Esc 跳 outro →
 *      braille_solved 1/1 → 结果页「下一关」→ 点 #t6-next 进 S3；
 *   4. S3 一局完整：真语音自动推进一句开场 → 真 Esc 不结算 → Alt+Digit1..4 不产生
 *      intent/移动、只切辅助显示 → echo（语音未完 queued、语音毕才 fx）→ wind 站定 →
 *      缺印读西门不结算（等 6.5s 仍 running）→ 补印 beat（拍点中按无效 → armed 后真空格）→
 *      再读西门 → voice→green→outro（真 Esc 跳）→ write_last_page + L_S3_RECORD →
 *      5s 内自动结算 5/5 → 无评级/无最佳/听印 3/3/声明 → 重开重置；
 *   5. console error=0 / Runtime exception=0 / HTTP>=400=0 / 预载 voice 缺失=0 / materials missing=0。
 *   6. 回归（bug-review H1/H2/H3/M1，见 `--only=regress` 与 S3 末尾的 H1a）：
 *      - H1：echo fx 中途真 Esc → 9s 无新 TASK_DONE/无 L_TASK_ECHO/结算页不变（S3 末尾，全链路与 --only=s3 都跑）；
 *      - H1：三印后读西门 voice 中途真 Esc → 9s 无终章 story / 无 write_last_page / 无 L_S3_RECORD；
 *      - H2：S1 不读 sign_bikes 直接走完 reach → 2/3、resultLine 用到达句、next 可见且真能进 S2；
 *      - H3：echo 区边 (0,-37) 不播 zone 提示（按 4 读到 spring 不算 read）；wind/beat/west 区边按 4 → S_NO_SIGN；
 *        中心处 zone 提示与 read 仍正常；M1：队列挤占时 5s 不硬切（与 H2 同一段）。
 *
 * 真实输入：开始页按钮用 CDP 鼠标点击；W / 空格 / Digit4 / E / 数字 / Enter / Esc /
 * Alt+Digit 都用 CDP Input.dispatchKeyEvent。**长距离走路用 player.teleport() 缩短**
 * （不改变任何判定/事件：读牌、敲杖、E、数字、Alt、Esc 都是真键盘事件）。
 *
 * 用法（在 AI-TY-3act 目录）：
 *   node tools/e2e_3act.mjs                    # 全链路 S1 → S2 → S3（约 4–6 分钟，含真语音等待）
 *   node tools/e2e_3act.mjs --only=s3          # 只跑 S3（用开始页第三关链接进入）
 *   node tools/e2e_3act.mjs --only=s1,s2       # 只跑 S1 → S2
 *   node tools/e2e_3act.mjs --only=regress     # H2/M1 + H3 + H1b 回归（全新 profile，约 4 分钟）
 *   node tools/e2e_3act.mjs --shots=<dir>      # 截图输出目录（默认 OS 临时目录）
 *   node tools/e2e_3act.mjs --keep-open        # 失败时保留 Edge 排障（默认一律清理）
 *
 * 需要：Node 22+（内置 fetch / WebSocket）、已安装的 Edge、已在运行的目标服务器
 * （默认 http://127.0.0.1:8010/，可用 --base=... 覆盖；本脚本不会停止/启动服务器）。
 * 自己启动的 Edge 与临时 profile 一律在 finally 里关闭（只杀自己 spawn 的进程树）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const T0 = Date.now();
const args = process.argv.slice(2);
const opt = { only: 'all', shots: '', keepOpen: false, port: 9335, base: 'http://127.0.0.1:8010/', quiet: false, s2Hold: false };
for (const a of args) {
  if (a.startsWith('--only=')) opt.only = a.slice(7).trim().toLowerCase();
  else if (a.startsWith('--shots=')) opt.shots = a.slice(8);
  else if (a.startsWith('--base=')) opt.base = a.slice(7);
  else if (a.startsWith('--port=')) opt.port = Number(a.slice(7)) || 9335;
  else if (a === '--keep-open') opt.keepOpen = true;
  else if (a === '--quiet') opt.quiet = true;
  else if (a === '--s2-hold') opt.s2Hold = true; // S2 outro 不立刻 Esc，等自动翻到 L_S2_OUT_07 量 holdAfterMs(2200ms) 留白
  else if (a === '--help' || a === '-h') { console.log('用法见文件头注释'); process.exit(0); }
}
const BASE = opt.base.endsWith('/') ? opt.base : opt.base + '/';
const ONLY = opt.only === 'all' ? ['s1', 's2', 's3'] : opt.only.split(',').map((s) => s.trim()).filter(Boolean);
const REG_MODES = ['regress', 'h2', 'h3h1b'];
for (const s of ONLY) if (!['s1', 's2', 's3', ...REG_MODES].includes(s)) { console.error(`未知 --only 项: ${s}`); process.exit(2); }
if (ONLY.some((s) => REG_MODES.includes(s)) && ONLY.some((s) => ['s1', 's2', 's3'].includes(s))) {
  console.error('回归模式（regress / h2 / h3h1b）请单独使用，不要与 s1/s2/s3 混用'); process.exit(2);
}

const content = (f) => JSON.parse(readFileSync(path.join(ROOT, 'content', f), 'utf8'));
const story1 = content('story1.json');
const story321 = content('story321.json');
const story3 = content('story3.json');
const scene1 = content('scene1.json');
const scene2 = content('scene2.json');
const scene3 = content('scene3.json');
const lineTexts = content('lines.json');

const S1_LINE = '你到了教学楼。值班室没有人，窗台上压着 321 号借阅条：借阅人，陈砚。';
const S2_LINE = '磁带停了。最后一页还空着；书里的便条，指向四牌楼。';
const S3_LINE = '最后那张续页上，写下了今晚听见的这一行。三格听印都满了；明天要交的《校园夜路》调查，可以交了。';

/* ------------------------------ 日志 / 断言 ------------------------------ */
const log = (...a) => { if (!opt.quiet) console.log(`[${((Date.now() - T0) / 1000).toFixed(1).padStart(6)}s]`, ...a); };
let checks = 0;
const failedChecks = [];
const milestones = {};
function check(cond, msg, detail) {
  checks += 1;
  if (cond) {
    if (!opt.quiet) console.log(`  ✓ ${msg}${detail !== undefined ? ' — ' + short(detail) : ''}`);
    return true;
  }
  failedChecks.push(msg);
  console.log(`  ✗ ${msg}${detail !== undefined ? ' — ' + short(detail) : ''}`);
  throw new Error(`CHECK FAILED: ${msg}${detail !== undefined ? ' — ' + short(detail) : ''}`);
}
function short(v) {
  if (typeof v === 'string') return v.length > 220 ? v.slice(0, 220) + '…' : v;
  try { const s = JSON.stringify(v); return s.length > 400 ? s.slice(0, 400) + '…' : s; } catch (_) { return String(v); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function section(title) { console.log(`\n[${((Date.now() - T0) / 1000).toFixed(1)}s] ═══ ${title} ═══`); }

/* ------------------------------ 进程 / CDP ------------------------------ */
let edgeProc = null;
let profileDir = null;
let ws = null;
let browserWs = null;
let seq = 0;
const pending = new Map();
const cdpEvents = { consoleErrors: [], consoleWarnings: [], exceptions: [], httpErrors: [], failedRequests: [], logErrors: [] };
const shotsDir = opt.shots ? path.resolve(opt.shots) : path.join(tmpdir(), 'ai-ty-3act-e2e-shots', String(Date.now()));
const shotList = [];
let ops = { keys: 0, clicks: 0 };

function findEdge() {
  const cands = [
    process.env.EDGE_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  ].filter(Boolean);
  return cands.find((p) => existsSync(p)) || null;
}

function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(port, '127.0.0.1');
  });
}

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.json();
}

function wireWs(socket) {
  socket.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) {
      const { resolve, reject, method } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(`${method}: ${JSON.stringify(m.error)}`)); else resolve(m.result);
      return;
    }
    onCdpEvent(m);
  };
  socket.onclose = () => {};
  socket.onerror = () => {};
}

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== 1) { reject(new Error('CDP ws not open: ' + method)); return; }
    const i = ++seq;
    pending.set(i, { resolve, reject, method });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
}
function sendBrowser(method, params = {}) {
  return new Promise((resolve) => {
    if (!browserWs || browserWs.readyState !== 1) { resolve(null); return; }
    const i = 1_000_000 + (++seq);
    pending.set(i, { resolve, reject: () => resolve(null), method });
    browserWs.send(JSON.stringify({ id: i, method, params }));
  });
}

function onCdpEvent(m) {
  const p = m.params || {};
  if (m.method === 'Runtime.consoleAPICalled') {
    const text = (p.args || []).map((a) => (a.value !== undefined ? String(a.value) : (a.description || a.type))).join(' ');
    if (p.type === 'error') cdpEvents.consoleErrors.push(text);
    else if (p.type === 'warning') cdpEvents.consoleWarnings.push(text);
  } else if (m.method === 'Runtime.exceptionThrown') {
    const d = p.exceptionDetails || {};
    cdpEvents.exceptions.push(d.exception?.description || d.text || 'exception');
  } else if (m.method === 'Log.entryAdded') {
    const e = p.entry || {};
    if (e.level === 'error') cdpEvents.logErrors.push(`${e.source || ''}: ${e.text || ''}`);
    else if (e.level === 'warning') cdpEvents.consoleWarnings.push(`[log] ${e.text || ''}`);
  } else if (m.method === 'Network.responseReceived') {
    const r = p.response || {};
    if (typeof r.status === 'number' && r.status >= 400) {
      cdpEvents.httpErrors.push(`${r.status} ${r.url}`);
    }
  } else if (m.method === 'Network.loadingFailed') {
    if (!p.canceled) cdpEvents.failedRequests.push(`${p.errorText || 'failed'} ${p.requestId || ''}`);
  }
}

async function launch() {
  const edge = findEdge();
  if (!edge) throw new Error('找不到 Edge/Chrome 可执行文件（可用 EDGE_PATH 指定）');
  try {
    const r = await fetch(BASE);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  } catch (e) {
    throw new Error(`目标服务器不可达: ${BASE} (${e.message})。请确认 8010 上的服务仍在运行；本脚本不会启动服务器。`);
  }
  mkdirSync(shotsDir, { recursive: true });
  let port = opt.port;
  if (!(await portFree(port))) {
    for (let i = 0; i < 20; i++) { const p = 9400 + Math.floor(Math.random() * 300); if (await portFree(p)) { port = p; break; } }
  }
  profileDir = mkdtempSync(path.join(tmpdir(), 'ai-ty-3act-e2e-profile-'));
  const edgeArgs = [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--mute-audio',
    '--autoplay-policy=no-user-gesture-required',
    '--window-size=1280,900',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--disable-extensions',
    'about:blank'
  ];
  log(`启动无头 Edge（port ${port}，临时 profile ${path.basename(profileDir)}）`);
  edgeProc = spawn(edge, edgeArgs, { stdio: 'ignore', windowsHide: true });
  edgeProc.on('error', (e) => { console.error('Edge spawn error:', e.message); });

  let target = null;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const list = await getJson(`http://127.0.0.1:${port}/json/list`);
      target = list.find((t) => t.type === 'page') || null;
      if (target && target.webSocketDebuggerUrl) break;
    } catch (_) { /* not up yet */ }
    await sleep(300);
  }
  if (!target) throw new Error('Edge CDP 未就绪（等待 /json/list 超时）');

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP WebSocket 连接失败')); });
  wireWs(ws);

  // 浏览器级 ws：结束时优雅关闭 Browser
  try {
    const ver = await getJson(`http://127.0.0.1:${port}/json/version`);
    if (ver.webSocketDebuggerUrl) {
      browserWs = new WebSocket(ver.webSocketDebuggerUrl);
      await new Promise((res) => { browserWs.onopen = res; browserWs.onerror = () => res(); setTimeout(res, 1500); });
      if (browserWs.readyState === 1) {
        browserWs.onmessage = (ev) => {
          try { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const q = pending.get(m.id); pending.delete(m.id); q.resolve(m.result); } } catch (_) {}
        };
      }
    }
  } catch (_) {}

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  log(`CDP 已连接（${target.title || 'about:blank'}）`);
}

async function cleanup() {
  try { if (ws) ws.close(); } catch (_) {}
  try { if (browserWs && browserWs.readyState === 1) browserWs.close(); } catch (_) {}
  let killed = false;
  if (edgeProc && edgeProc.pid) {
    try { await sendBrowser('Browser.close', {}); } catch (_) {}
    await sleep(600);
    try { process.kill(edgeProc.pid, 0); } catch (_) { killed = true; }
    if (!killed) {
      try { spawnSync('taskkill', ['/PID', String(edgeProc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch (_) {}
    }
  }
  await sleep(400);
  if (profileDir && !(opt.keepOpen && failedChecks.length)) {
    for (let i = 0; i < 6; i++) {
      try { rmSync(profileDir, { recursive: true, force: true }); break; } catch (_) { await sleep(400); }
    }
  }
}

/* ------------------------------ 页面辅助 ------------------------------ */
async function evalJs(expression, awaitPromise = false) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise, userGesture: false });
  if (r.exceptionDetails) {
    throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'exception'));
  }
  return r.result?.value;
}
let lastEvalError = '';
async function waitFor(fn, desc, { timeout = 15000, interval = 120 } = {}) {
  const t = Date.now();
  let lastErr = null;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) { lastErr = e; lastEvalError = e.message; }
    if (Date.now() - t > timeout) {
      throw new Error(`WAIT TIMEOUT ${timeout}ms: ${desc}${lastErr ? ' | lastErr=' + lastErr.message : ''}`);
    }
    await sleep(interval);
  }
}
async function waitJs(expression, desc, opts = {}) {
  return waitFor(async () => (await evalJs(expression)) === true, desc, opts);
}
async function waitEvent(name, pred, desc, timeout = 30000) {
  return waitFor(async () => {
    const evs = await getEv();
    return evs.find((e) => e.n === name && (!pred || pred(e.p))) || null;
  }, desc, { timeout, interval: 120 });
}
const waitDone = (taskId, timeout = 15000) => waitEvent('task:done', (p) => p && p.taskId === taskId, `task:done ${taskId}`, timeout);
const waitSpeak = (lineId, timeout = 8000) => waitEvent('speak', (p) => p && p.lineId === lineId, `speak ${lineId}`, timeout);
const waitStarted = (lineId, timeout = 30000) => waitEvent('speak:started', (p) => p && p.lineId === lineId, `speak:started ${lineId}`, timeout);
const waitEnded = (lineId, timeout = 40000) => waitEvent('speak:ended', (p) => p && p.lineId === lineId, `speak:ended ${lineId}`, timeout);
const waitEnd = (timeout = 15000) => waitFor(async () => {
  const evs = await getEv();
  const ends = evs.filter((e) => e.n === 'session:end');
  return ends.length ? ends : null;
}, 'session:end', { timeout, interval: 120 });

/**
 * 只匹配「since 之后」的新事件（页面 performance.now() 时间戳，与 recorder 的 e.t 同源）。
 * 用于同一页面里重复出现的同一句话：比如「再来一局」后的 echo 又要播一次 L_S3_HALL，
 * 累计的全量 __ev 里还留着上一局的 SPEAK_STARTED/ENDED，必须按时间过滤才不会提前命中。
 */
async function waitEventAfter(name, pred, since, desc, timeout = 30000) {
  return waitFor(async () => {
    const evs = await getEv();
    return evs.find((e) => e.n === name && e.t > since && (!pred || pred(e.p))) || null;
  }, desc, { timeout, interval: 120 });
}

/**
 * H3 用：新版 E 是「触摸」，所以在「4m 内无牌」的位置改点指令面板的「读牌」按钮
 * （等于语音说「帮我读一下前方告示牌」）→ 必须来一条新的 SPEAK S_NO_SIGN，
 * 并等这一条 5.74s 的 S_NO_SIGN 播完（voice 空闲）再继续。
 */
async function tapNoSign(desc) {
  const before = (await evOf('speak')).filter((e) => e.p.lineId === 'S_NO_SIGN').length;
  const clicked = await evalJs(`(() => {
    const b = document.querySelector('#t6-cmds button[data-cmd="帮我读一下前方告示牌"]');
    if (!b) return false;
    b.click();
    return true;
  })()`);
  check(clicked === true, `${desc}：指令面板「读牌」按钮可点击`);
  await waitFor(async () => (await evOf('speak')).filter((e) => e.p.lineId === 'S_NO_SIGN').length > before,
    `${desc} → 新 SPEAK S_NO_SIGN`, { timeout: 3000, interval: 80 });
  await sleep(220);
  await waitFor(async () => (await voiceState()).speakingNow === false, `${desc} S_NO_SIGN 播完`, { timeout: 12000, interval: 150 });
  return before + 1;
}

async function installRecorder() {
  await evalJs(`(() => {
    window.__ev = [];
    window.__a11yLog = [];
    const names = ['task:done','speak','speak:started','speak:ended','session:end','session:start','intent','assist','cane:request','cane:probe','scene:loaded'];
    for (const n of names) window.__bus.on(n, (p) => {
      let q = null; try { q = JSON.parse(JSON.stringify(p ?? null)); } catch (_) { q = String(p); }
      window.__ev.push({ n, p: q, t: performance.now() });
    });
    const live = document.getElementById('a11y-live');
    if (live && window.MutationObserver) new MutationObserver(() => window.__a11yLog.push(live.textContent)).observe(live, { childList: true, characterData: true, subtree: true });
    return true;
  })()`);
}
async function getEv() { return (await evalJs('window.__ev || []')) || []; }
async function evOf(name) { const evs = await getEv(); return evs.filter((e) => e.n === name); }
const speakIds = async () => (await evOf('speak')).map((e) => e.p.lineId);
const startedIds = async () => (await evOf('speak:started')).map((e) => e.p.lineId);
const endedIds = async () => (await evOf('speak:ended')).map((e) => e.p.lineId);
const doneIds = async () => (await evOf('task:done')).map((e) => e.p.taskId);

const screen = () => evalJs('document.documentElement.dataset.t6Screen || null');
const storyOn = () => evalJs("!!document.getElementById('t6-story') && document.getElementById('t6-story').classList.contains('on')");
const storyText = () => evalJs("document.getElementById('t6-story-text')?.textContent || ''");
const a11yText = () => evalJs("document.getElementById('a11y-live')?.textContent || ''");
const sceneId = () => evalJs('window.__ctx && window.__ctx.scene ? window.__ctx.scene.id : null');
const debug = () => evalJs('window.__sipailou ? window.__sipailou.debug() : null');
const stampProgress = () => evalJs('window.__sipailou ? window.__sipailou.getStampProgress() : null');
const voiceState = () => evalJs(`import('/src/speech/voice.js').then(m => ({...m.debugState(), speakingNow: m.isSpeaking(), current: m.currentLine()}))`, true);
const storyDebug = () => evalJs(`import('/src/ui/story.js').then(m => m.debugState())`, true);
const sessionRunning = () => evalJs(`import('/src/game/session.js').then(m => m.isRunning())`, true);
const sessionStats = () => evalJs(`import('/src/game/session.js').then(m => m.getStats())`, true);
const tasksProgress = () => evalJs(`import('/src/game/tasks.js').then(m => m.getProgress())`, true);
const playerState = () => evalJs(`import('/src/world/player.js').then(m => ({...m.getState(), input: m.getInput()}))`, true);
const attention = () => evalJs(`import('/src/ui/sonar.js').then(m => m.getAttention())`, true);
const isVisible = (sel) => evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el || el.hidden) return false; const r = el.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) return false; const cs = getComputedStyle(el); return cs.display !== 'none' && cs.visibility !== 'hidden'; })()`);

/** 长距离走路用 player.teleport 缩短（不模拟按键）；之后等几帧让 PLAYER_MOVED 把 lastPos 同步。 */
async function teleport(x, z, heading = 0) {
  await evalJs(`import('/src/world/player.js').then(m => { m.teleport(${JSON.stringify(x)}, ${JSON.stringify(z)}, ${JSON.stringify(heading)}); return m.getState(); })`, true);
  await sleep(120);
}

async function clickSel(sel, why = '') {
  const info = await evalJs(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight,
             top: (document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) || {}).id || '' };
  })()`);
  if (!info) throw new Error(`clickSel: 找不到 ${sel} ${why}`);
  if (info.w <= 0 || info.h <= 0) throw new Error(`clickSel: ${sel} 尺寸为 0 ${why}`);
  if (info.x < 1 || info.y < 1 || info.x > info.vw - 1 || info.y > info.vh - 1) throw new Error(`clickSel: ${sel} 不在视口内 ${short(info)} ${why}`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', buttons: 0, clickCount: 1 });
  ops.clicks += 1;
  await sleep(90);
  return info;
}

const VK = { Escape: 27, Enter: 13, Space: 32, Tab: 9, KeyW: 87, KeyE: 69, Digit1: 49, Digit2: 50, Digit3: 51, Digit4: 52 };
const KEYNAME = { Escape: 'Escape', Enter: 'Enter', Space: ' ', KeyW: 'w', KeyE: 'e', Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4', Tab: 'Tab' };
async function keyEvent(type, code, modifiers = 0, keyText) {
  const key = keyText !== undefined ? keyText : KEYNAME[code];
  await send('Input.dispatchKeyEvent', {
    type, code, key, windowsVirtualKeyCode: VK[code], nativeVirtualKeyCode: VK[code],
    modifiers, ...(type === 'keyDown' && key.length === 1 ? { text: key } : {})
  });
}
/** 真实按键（rawKeyDown + keyUp）。修饰键用 CDP bitmask：Alt=1。 */
async function tap(code, modifiers = 0) {
  await keyEvent('rawKeyDown', code, modifiers);
  await keyEvent('keyUp', code, modifiers);
  ops.keys += 1;
  await sleep(60);
}
async function hold(code, ms, modifiers = 0) {
  await keyEvent('rawKeyDown', code, modifiers);
  ops.keys += 1;
  await sleep(ms);
  await keyEvent('keyUp', code, modifiers);
  await sleep(80);
}

async function shot(name) {
  try {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    const f = path.join(shotsDir, `${name}.png`);
    writeFileSync(f, Buffer.from(r.data, 'base64'));
    shotList.push(f);
    log(`截图 ${name} → ${f}`);
  } catch (e) { log(`截图失败 ${name}: ${e.message}`); }
}

async function waitForApp() {
  await waitJs("document.readyState === 'complete' && !!window.__bus && !!window.__ctx && window.__ctx.ready === true && !!document.querySelector('.t6-root')", 'app boot 完成（loop 已启动）', { timeout: 30000 });
  await waitJs("document.documentElement.dataset.t6Screen === 'start'", '开始页出现（dataset.t6Screen=start）', { timeout: 8000 });
}
async function waitNavigation(substr, desc) {
  await waitFor(async () => {
    try { return (await evalJs('location.href')).includes(substr); } catch (_) { return false; }
  }, desc || `导航到 ${substr}`, { timeout: 15000, interval: 100 });
  await waitForApp();
  await installRecorder();
}

/* ------------------------------ 预载断言 ------------------------------ */
const BASE_TAIL_IDS = ['S_DEVIATION', 'S_BLOCKED', 'S_CANE_CLEAR', 'S_CANE_HIT_NEAR', 'S_CANE_HIT_MID', 'S_CANE_HIT_FAR',
  'S_ASK_AGAIN', 'S_NO_UNDERSTAND', 'S_TOO_NOISY', 'S_NO_SIGN', 'S_WHERE_AM_I', 'S_STOP', 'S_FASTER', 'S_SLOWER', 'S_END'];
const TOUCH_IDS = ['S_TOUCH_BIKES', 'S_TOUCH_LAMP', 'S_TOUCH_BIN', 'S_TOUCH_PLANTER', 'S_TOUCH_WALL',
  'S_TOUCH_GENERIC', 'S_TOUCH_NOTHING'];
const S3_WHERE_IDS = ['S3_WHERE_GATE', 'S3_WHERE_AVE', 'S3_WHERE_HALL', 'S3_WHERE_LANE', 'S3_WHERE_PINE', 'S3_WHERE_MEIAN', 'S3_WHERE_WEST'];
function expectedVoiceIds(sceneJson, storyJson) {
  const ids = new Set(BASE_TAIL_IDS);
  for (const id of TOUCH_IDS) ids.add(id);
  for (const s of sceneJson.signs || []) if (s.line) ids.add(s.line);
  for (const t of sceneJson.tasks || []) if (t.line) ids.add(t.line);
  const L = sceneJson.listening;
  if (L) {
    for (const s of L.stamps || []) {
      for (const k of ['zone', 'done', 'retry']) if (s.lines?.[k]) ids.add(s.lines[k]);
      if (s.trigger?.forbidLine) ids.add(s.trigger.forbidLine);
    }
    for (const h of L.hints || []) if (h.line) ids.add(h.line);
    if (L.allDoneLine) ids.add(L.allDoneLine);
    const w = L.westGate || {};
    for (const k of ['zoneLine', 'missingLine', 'recordLine', 'goLine']) if (w[k]) ids.add(w[k]);
    for (const v of Object.values(w.missing || {})) if (v) ids.add(v);
  }
  for (const id of S3_WHERE_IDS) ids.add(id);
  for (const arr of [storyJson.intro || [], storyJson.outro || []]) for (const it of arr) if (it && it.voice) ids.add(it.voice);
  return ids;
}
const EXPECTED = {
  s1: expectedVoiceIds(scene1, story1),
  s2: expectedVoiceIds(scene2, story321),
  s3: expectedVoiceIds(scene3, story3)
};
const voiceReport = {};

/**
 * 等 main.preloadVoice 完成 → 断言 voice 预载缺失 0 / loaded===期望数 / materials missing 0。
 * （__ctx.voiceReady 是 main.preloadVoice 在 voice.preload 返回后写的布尔值）
 */
async function assertPreload(tag) {
  await waitJs("typeof window.__ctx.voiceReady === 'boolean'", `${tag} preloadVoice 完成（__ctx.voiceReady 有值）`, { timeout: 60000, interval: 250 });
  const ready = await evalJs('window.__ctx.voiceReady');
  const vs = await voiceState();
  check(ready === true, `${tag} __ctx.voiceReady === true（预载无缺失）`, { ready, missing: vs.missingIds });
  check(vs.missing === 0 && vs.missingIds.length === 0, `${tag} voice 预载缺失 0（missing=0, missingIds=[]）`, { missing: vs.missing, missingIds: vs.missingIds });
  check(vs.loaded === EXPECTED[tag].size, `${tag} voice 预载 loaded=${EXPECTED[tag].size}（与 main.preloadVoice 的 id 并集一致）`, { loaded: vs.loaded, expected: EXPECTED[tag].size });
  const mat = await evalJs("import('/src/audio/engine.js').then(m => m.whenMaterialsReady()).then(r => ({loaded: r.loaded.length, missing: r.missing}))", true);
  check(mat.missing.length === 0, `${tag} materials 缺失 0`, mat);
  check(mat.loaded === 14, `${tag} materials loaded=14（5 amb + 9 sfx）`, mat.loaded);
  const ad = await evalJs('window.__audioDebug ? window.__audioDebug() : null');
  check(!!ad && ad.ready === true, `${tag} audio 已就绪（AudioContext ready）`, ad && { ready: ad.ready, state: ad.contextState });
  check(ad.missing.length === 0, `${tag} audio debug missing=[]`, ad.missing);
  voiceReport[tag] = { loaded: vs.loaded, expected: EXPECTED[tag].size, missing: vs.missing, missingIds: vs.missingIds, materialsLoaded: mat.loaded, materialsMissing: mat.missing };
  log(`${tag} 预载：voice ${vs.loaded}/${EXPECTED[tag].size}，missing=0；materials ${mat.loaded}/14，missing=0`);
}

/* ------------------------------ 开始页 / 开始流程 ------------------------------ */
async function assertStartPage() {
  const info = await evalJs(`(() => ({
    screen: document.documentElement.dataset.t6Screen,
    links: ['t6-level-1','t6-level-2','t6-level-3'].map((id) => {
      const a = document.getElementById(id);
      return a ? { id, href: a.getAttribute('href'), abs: a.href, text: a.textContent.trim(), visible: a.getClientRects().length > 0 } : { id, missing: true };
    }),
    note: document.getElementById('t6-start-note')?.textContent || '',
    lead: document.querySelector('.t6-lead')?.textContent || '',
    body: document.body.innerText || ''
  }))()`);
  check(info.screen === 'start', '开始页可见');
  const L = Object.fromEntries(info.links.map((l) => [l.id, l]));
  check(L['t6-level-1']?.href === './' && L['t6-level-1'].abs === new URL('./', BASE).href, `第一关链接 → ./（${new URL('./', BASE).href}）`, L['t6-level-1']);
  check(L['t6-level-2']?.href === '?scene=scene2' && L['t6-level-2'].abs === new URL('?scene=scene2', BASE).href, '第二关链接 → ?scene=scene2', L['t6-level-2']);
  check(L['t6-level-3']?.href === '?scene=scene3' && L['t6-level-3'].abs === new URL('?scene=scene3', BASE).href, '第三关链接 → ?scene=scene3', L['t6-level-3']);
  check(L['t6-level-1'].text.includes('第一关') && L['t6-level-1'].text.includes('夜路'), '第一关链接文案「第一关 · 夜路」', L['t6-level-1'].text);
  check(L['t6-level-2'].text.includes('第二关') && L['t6-level-2'].text.includes('最后一页'), '第二关链接文案「第二关 · 最后一页」', L['t6-level-2'].text);
  check(L['t6-level-3'].text.includes('第三关') && L['t6-level-3'].text.includes('最后一拍'), '第三关链接文案「第三关 · 最后一拍」', L['t6-level-3'].text);
  check(info.links.every((l) => l.visible), '三关链接在开始页可见');
  check(info.note.includes('虚构') && info.note.includes('路线'), '开始页有虚构/路线压缩声明', info.note);
  check(info.body.includes('视障学生'), '开始页明写主角是视障学生');
  check(info.body.includes('第三关《最后一拍》') && info.body.includes('听满三格听印'), '开始页三关说明含第三关《最后一拍》');
  check(info.body.includes('续页') && info.body.includes('旧资料室'), '开始页 v3 文案含「旧资料室」「续页」');
  check(info.note.includes('四牌楼与西门为真实地名') && info.note.includes('旧资料室与西门外路口事故均为虚构') && !info.note.includes('夜间入校'),
    '开始页 v3 声明：四牌楼与西门为真实地名 / 旧资料室与路口事故虚构 / 无「夜间入校」', info.note);
  // ---- v3 现实向 B-lite：story 句数/新增行顺序/关键新文案（静态 check_scene3 200 项已覆盖，e2e 也锁）----
  check(story1.intro.length === 6 && !story1.outro, 'v3 story1 句数 6 / 0', { intro: story1.intro.length });
  check(story321.intro.length === 7 && story321.outro.length === 17, 'v3 story321 句数 7 / 17', { intro: story321.intro.length, outro: story321.outro.length });
  check(story3.intro.length === 6 && story3.outro.length === 15, 'v3 story3 句数 6 / 15', { intro: story3.intro.length, outro: story3.outro.length });
  check(story3.outro[0].voice === 'L_S3_GREEN' && story3.outro[1].voice === 'L_S3_GREEN_AFTER',
    'v3 story3 outro[0..1] = L_S3_GREEN → L_S3_GREEN_AFTER', story3.outro.slice(0, 3).map((x) => x.voice));
  const o321 = story321.outro.map((x) => x.voice);
  check(o321.indexOf('L_S2_OUT_10B') === o321.indexOf('L_S2_OUT_10') + 1
    && o321.indexOf('L_S2_OUT_11B') === o321.indexOf('L_S2_OUT_11') + 1
    && o321.indexOf('L_S2_OUT_13B') === o321.indexOf('L_S2_OUT_13') + 1,
    'v3 story321：10B / 11B / 13B 分别紧跟 10 / 11 / 13', o321.join(','));
  const o3 = story3.outro.map((x) => x.voice);
  check(o3.indexOf('L_S3_OUT_07B') === o3.indexOf('L_S3_OUT_07') + 1 && o3.indexOf('L_S3_OUT_09B') === o3.indexOf('L_S3_OUT_09') + 1,
    'v3 story3：07B 紧跟 07、09B 紧跟 09', o3.join(','));
  const newIds = ['L_S2_OUT_10B', 'L_S2_OUT_11B', 'L_S2_OUT_13B', 'L_S3_OUT_07B', 'L_S3_OUT_09B', 'L_S3_GREEN_AFTER'];
  check(newIds.every((id) => typeof lineTexts[id] === 'string' && lineTexts[id].length > 0), 'v3 六个新 voice ID 都在 lines.json', newIds.filter((id) => !lineTexts[id]));
  check(Object.keys(lineTexts).length === 121, 'v3 lines.json 共 121 条', Object.keys(lineTexts).length);
  check(!lineTexts.L_S3_HALL.includes('按空格') && !lineTexts.L_S3_MEIAN.includes('按空格'), 'v3 世界内牌文 L_S3_HALL / L_S3_MEIAN 不含「按空格」');
  check(lineTexts.L_S3_HINT_ECHO.includes('按空格') && lineTexts.L_S3_HINT_BEAT.includes('按空格'), 'v3 系统提示 L_S3_HINT_ECHO / L_S3_HINT_BEAT 仍含「按空格」');
  check(lineTexts.L_S2_OUT_11.includes('都看不见'), 'v3 L_S2_OUT_11 含「都看不见」');
  check(!lineTexts.L_S2_OUT_13.includes('私人的托付'), 'v3 L_S2_OUT_13 不含「私人的托付」');
  check(!lineTexts.L_S3_OUT_05.includes('不是秘密'), 'v3 L_S3_OUT_05 不含「不是秘密」');
  check(!lineTexts.L_S3_OUT_09.includes('翻回正面'), 'v3 L_S3_OUT_09 不含「翻回正面」');
  check(!lineTexts.L_S3_OUT_11.includes('空白磁带'), 'v3 L_S3_OUT_11 不含「空白磁带」');
  check(!lineTexts.L_S3_IN_01.includes('夜间入校'), 'v3 L_S3_IN_01 不含「夜间入校」');
  check(lineTexts.L_S3_GREEN_AFTER.includes('电动车'), 'v3 L_S3_GREEN_AFTER 含「电动车」');
  check(lineTexts.L_S3_WEST_GO.includes('等了一个灯次'), 'v3 L_S3_WEST_GO 含「等了一个灯次」');
  check(lineTexts.L_S2_OUT_09.includes('A 面到头'), 'v3 L_S2_OUT_09 = 「A 面到头。磁带停了。」');
  check(lineTexts.L_SIGN_SLIP.includes('旧借阅条'), 'v3 L_SIGN_SLIP = 「旧借阅条，第 321 号…」');
  log('开始页：三关链接 href/文案/声明 检查通过');
}

/** 开始页 → 第一步耳机检查（左耳 → 都听到了）→ 2 次下一步 → 开始 → 校准 3 次 next → 进入校园。 */
async function advanceStartToGame() {
  // 新版 3 步开始页把耳机检查放在第一步（旧版是最后一步）。
  check(!(await isVisible('#t6-ear-answer')), '耳机检查：未点试听前不显示「都听到了吗？」');
  await clickSel('#t6-ear-left', 'ear left');
  await waitFor(async () => isVisible('#t6-ear-answer'), '耳机检查：点「左耳」后出现回答选项', { timeout: 3000 });
  await sleep(220);
  await clickSel('[data-answer="both"]', 'ear answer both');
  await waitJs("(document.getElementById('t6-ear-msg')?.textContent || '').includes('可以开始')", '耳机检查：选「都听到了」后出现可以开始', { timeout: 2500 });

  let nextClicks = 0;
  for (let i = 0; i < 10; i++) {
    if (await isVisible('#t6-start-btn')) break;
    await clickSel('#t6-step-next', 'step next');
    nextClicks += 1;
    await sleep(140);
  }
  check(await isVisible('#t6-start-btn'), '开始页：点「下一步」直到「开始」按钮出现');
  check(nextClicks === 2, `开始页：点「下一步」2 次（实际 ${nextClicks}）`, nextClicks);
  await clickSel('#t6-start-btn', 'start');
  await waitJs("document.documentElement.dataset.t6Screen === 'calibrate'", '进入校准页', { timeout: 5000 });
  await sleep(200);

  let calClicks = 0;
  for (let i = 0; i < 5; i++) {
    if (await isVisible('#t6-cal-finish')) break;
    await clickSel('#t6-cal-next', 'cal next');
    calClicks += 1;
    await sleep(380);
  }
  check(calClicks === 3, `校准：点「听清了，下一步」3 次（实际 ${calClicks}）`, calClicks);
  await waitFor(async () => isVisible('#t6-cal-finish'), '校准：完成 3 步后出现「进入校园」', { timeout: 3000 });
  await clickSel('#t6-cal-finish', 'cal finish');
  await waitJs("document.documentElement.dataset.t6Screen === 'game'", '进入游戏屏（进入校园）', { timeout: 5000 });
  log('开始流程：耳机检查 → 下一步×2 → 开始 → 校准×3 → 进入校园');
}

async function waitStoryOpen(timeout = 15000) {
  await waitFor(async () => (await storyOn()) === true, '剧情字幕 #t6-story.on 出现', { timeout, interval: 100 });
}

/** 12 个字段的结果页 DOM 快照。 */
async function resultDom() {
  return evalJs(`(() => {
    const next = document.getElementById('t6-next');
    const note = document.getElementById('t6-res-note');
    const stats = document.getElementById('t6-res-stats');
    const hero = document.getElementById('t6-res-hero');
    const grade = document.getElementById('t6-res-grade');
    const score = document.getElementById('t6-res-score');
    const heroSub = document.getElementById('t6-res-hero-sub');
    return {
      screen: document.documentElement.dataset.t6Screen,
      line: document.getElementById('t6-res-line')?.textContent || '',
      stats: stats ? stats.innerText : '',
      statsText: stats ? stats.textContent : '',
      // v2 结算页：评分 hero（前两关：大字母 + 分数；第三关：听印 n/total）
      heroHidden: hero ? hero.hidden : null,
      heroClass: hero ? hero.className : '',
      heroAria: hero ? (hero.getAttribute('aria-label') || '') : '',
      grade: grade ? grade.textContent.trim() : '',
      score: score ? score.textContent.trim() : '',
      heroSub: heroSub ? heroSub.textContent.trim() : '',
      nextHidden: next ? next.hidden : null,
      nextHref: next && next.dataset ? (next.dataset.href || null) : null,
      nextText: next ? next.textContent.trim() : '',
      nextVisible: next ? (!next.hidden && next.getClientRects().length > 0) : false,
      noteHidden: note ? note.hidden : null,
      noteText: note ? note.textContent : '',
      a11y: document.getElementById('a11y-live')?.textContent || '',
      best: localStorage.getItem('blindbox.best.v1'),
      focusId: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : ''
    };
  })()`);
}

/* ============================== S1 ============================== */
async function scenarioS1() {
  section('S1《夜路》：开始页 → 剧情(合成 Esc 守卫) → W 走 → 真 4 读牌 → 绕行 → 终点长台词 → 3/3');
  check((await sceneId()) === 'dorm_to_teach', 'S1 场景 id = dorm_to_teach', await sceneId());

  await advanceStartToGame();
  await waitStoryOpen();
  const text0 = await storyText();
  check(text0 === story1.intro[0].text, 'S1 开场第 1 句 = story1.intro[0]', text0);
  check((await a11yText()) !== text0, 'S1 有预录人声的剧情句没有再写 aria-live（不双读）', await a11yText());

  // 合成 Esc（window.dispatchEvent）：§8.2 的合成事件路径也不得结算
  await evalJs("window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true })); true");
  await waitFor(async () => (await storyOn()) === false, 'S1 合成 Esc 关闭剧情', { timeout: 3000 });
  await sleep(250);
  check((await screen()) === 'game', 'S1 合成 Esc 后仍在游戏屏（未结算）', await screen());
  check((await sessionRunning()) === true, 'S1 合成 Esc 后 session 仍 running');
  check((await evOf('session:end')).length === 0, 'S1 合成 Esc 未发 session:end');
  await waitFor(async () => (await a11yText()).includes('游戏开始'), 'S1 剧情结束后补播「游戏开始…」读屏提示', { timeout: 4000 });
  log('S1 合成 Esc：闭剧情、不结算、补播开始提示 ✓');

  await assertPreload('s1');

  // 真 W 走（验证 keydown 真能移动）
  const p0 = await playerState();
  await hold('KeyW', 700);
  await sleep(220);
  const p1 = await playerState();
  check(p1.z < p0.z - 0.3, `S1 真实按住 W 0.7s → z 减小（${p0.z.toFixed(2)} → ${p1.z.toFixed(2)}）`, { p0: { x: p0.x, z: p0.z }, p1: { x: p1.x, z: p1.z } });

  // 新版主关卡：真 E 读 sign_bikes → 盲文点阵 3 选 1 → 答对才完成 read 任务
  await teleport(1.1, -5.6, 0);
  await sleep(350);
  await tap('KeyE');
  await waitJs("document.getElementById('bs-braille-panel')?.classList.contains('on') === true", 'S1 真 E 打开盲文告示牌面板', { timeout: 3000 });
  const bs0 = await evalJs("window.__brailleSigns ? window.__brailleSigns.getState() : null");
  check(bs0 && bs0.open === true && bs0.signId === 'sign_bikes', 'S1 盲文面板打开的是 sign_bikes', bs0);
  check(Array.isArray(bs0?.options) && bs0.options.length === 3 && Number.isInteger(bs0.correctIndex), 'S1 盲文面板有 3 个选项与正确项', bs0 && { options: bs0.options, correctIndex: bs0.correctIndex });
  const clickCorrect = await evalJs(`(() => { const b = document.querySelectorAll('#bs-braille-options .bs-braille-option')[${Number(bs0?.correctIndex)}]; if (!b) return false; b.click(); return true; })()`);
  check(clickCorrect === true, 'S1 盲文题点击正确选项');
  await waitDone('read_bikes_sign', 4000);
  await waitFor(async () => (await evalJs("window.__brailleSigns?.getState?.().open === true")) === false, 'S1 答对后面板自动关闭', { timeout: 3000 });
  check((await tasksProgress()).done === 1, 'S1 读牌后 tasks 进度 1/3', await tasksProgress());

  // 绕行：读牌时站在 sign_bikes (1.1,-5.6)（离盲道中心 1.1m > 0.6m → avoid 相位已 near→off），
  // 回到盲道 (0,-6) 即 returned → bypass_bikes 完成。
  // 合并后读牌不再有 3.1s 的 L_SIGN_03 语音：若照旧再 teleport 到 (2,-6.5)，会立刻触发
  // S_DEVIATION（priority 2）把刚起播的 L_TASK_AVOID（priority 1）打断、且 stopCurrent 不发 ENDED
  // → waitEnded('L_TASK_AVOID') 永远等不到。所以回到盲道后直接等 L_TASK_AVOID 自然播完再走。
  await teleport(0, -6, 0); await sleep(350);
  await waitDone('bypass_bikes', 4000);
  check((await tasksProgress()).done === 2, 'S1 绕行后 tasks 进度 2/3', await tasksProgress());
  // 等绕行完成台词 L_TASK_AVOID（4.9s）自然播完再走向终点：
  // 一方面贴近真人步速；另一方面终点台词 L_SIGN_SLIP 是 priority 1，若此时仍有
  // 同级语音在播会被排队，而 session 的 5s 自动结算窗口从 TASK_DONE 就开始计时。
  await waitEnded('L_TASK_AVOID', 9000);
  await waitFor(async () => (await voiceState()).speakingNow === false, 'S1 绕行完成语音播完（等它自然播完再走向终点）', { timeout: 6000 });

  // 到终点：reach_teach → L_SIGN_SLIP（18.9s）—— 校验不会被 5s 上限截断
  await teleport(-15, -23, 0);
  await waitDone('reach_teach', 5000);
  const started = await waitStarted('L_SIGN_SLIP', 6000);
  const ended = await waitEnded('L_SIGN_SLIP', 30000);
  const ends = await waitEnd('session:end', 15000);
  const endEv = ends[0];
  const end = endEv.p;
  check(endEv.t - started.t >= 15000, `S1 结算时刻 − L_SIGN_SLIP 开始 ≥ 15s（实际 ${((endEv.t - started.t) / 1000).toFixed(1)}s，不被 5s 上限截断）`, { start: Math.round(started.t), end: Math.round(endEv.t) });
  check(ended.t - started.t >= 15000, `S1 L_SIGN_SLIP 语音播完（${((ended.t - started.t) / 1000).toFixed(1)}s）`);
  check(end.completed === true, 'S1 session:end completed=true', end);
  check(end.tasksDone === 3 && end.tasksTotal === 3, 'S1 session:end 3/3', { done: end.tasksDone, total: end.tasksTotal });
  check((await evOf('session:end')).length === 1, 'S1 session:end 恰好 1 次');
  const doneS1 = await doneIds();
  check(doneS1.length === 3 && ['bypass_bikes', 'read_bikes_sign', 'reach_teach'].every((id) => doneS1.filter((x) => x === id).length === 1),
    'S1 TASK_DONE = 绕行 + 读牌 + 到达 各 1 次', doneS1);

  await waitJs("document.documentElement.dataset.t6Screen === 'result'", 'S1 结算页出现', { timeout: 4000 });
  const dom = await resultDom();
  // v2：评级/得分在 hero（#t6-res-hero），不在 #t6-res-stats 里；新增「时间评价」行
  check(dom.heroHidden === false && !dom.heroClass.includes('is-stamp'), 'S1 结算显示评分 hero（非听印版）', dom.heroClass);
  check(/^[SABCD]$/.test(dom.grade) && Number(dom.score) > 0, 'S1 结算 hero 显示评级与得分', { grade: dom.grade, score: dom.score });
  check(dom.heroAria.startsWith(`评级 ${dom.grade}，${dom.score} 分`), 'S1 hero aria-label 含「评级 X，N 分」', dom.heroAria);
  check(/提前 \d+ 秒到校|超时 \d+ 秒/.test(dom.heroSub), 'S1 时间评价为「提前 N 秒到校」', dom.heroSub);
  check(dom.stats.includes('时间评价') && dom.stats.includes('最佳成绩'), 'S1 结算 stats 有「时间评价」「最佳成绩」', dom.stats.replace(/\n/g, ' | '));
  check(dom.stats.includes('3 / 3'), 'S1 结算显示完成任务 3 / 3', dom.stats);
  check(dom.line === S1_LINE, 'S1 结算 resultLine 为定稿文案', dom.line);
  check(dom.a11y.includes(S1_LINE), 'S1 a11y 结算 summary 以 resultLine 开头（含新「陈砚」）', dom.a11y.slice(0, 80));
  check(dom.nextVisible === true && dom.nextHidden === false, 'S1 完成后「下一关」可见');
  check(dom.nextHref === '?scene=scene2', 'S1「下一关」dataset.href = ?scene=scene2', dom.nextHref);
  check(dom.nextText.includes('下一关') && dom.nextText.includes('最后一页'), 'S1「下一关」文案指向《最后一页》', dom.nextText);
  check(dom.noteHidden === true, 'S1 不显示第三关虚构声明 note');
  check(dom.focusId === 't6-next', 'S1 结算页焦点落在 #t6-next', dom.focusId);
  check(!!dom.best, 'S1 完成后写入 blindbox.best.v1', dom.best);
  log('S1 结果：3/3、评级/最佳、下一关 → ?scene=scene2 ✓');
  await shot('s1-result');

  // 真点击「下一关」→ 整页跳到 ?scene=scene2
  await clickSel('#t6-next', 'S1 next');
  await waitNavigation('scene=scene2', 'S1 下一关 → ?scene=scene2');
  check((await sceneId()) === 'braille_reading_room', 'S1→S2：新页面场景 id = braille_reading_room', await sceneId());
  log('S1→S2：真点击 #t6-next 跳转成功 ✓');
}

/* ============================== S2 ============================== */
async function scenarioS2({ expectPrevBest = null } = {}) {
  section('S2《最后一页》：剧情(真 Esc 不结算) → 真 E 摸牌 → 真 E 门禁 → 真 321+Enter → 真 Esc 跳 outro → 1/1 → 下一关 → S3');
  check((await sceneId()) === 'braille_reading_room', 'S2 场景 id = braille_reading_room', await sceneId());
  check((await screen()) === 'start', 'S2 新页面停在开始页');

  await advanceStartToGame();
  await waitStoryOpen();
  const text0 = await storyText();
  check(text0 === story321.intro[0].text, 'S2 开场第 1 句 = story321.intro[0]', text0);

  // 真实 Esc：剧情中只跳字幕，不结算
  await tap('Escape');
  await waitFor(async () => (await storyOn()) === false, 'S2 真 Esc 关闭 intro', { timeout: 3000 });
  await sleep(250);
  check((await screen()) === 'game', 'S2 真 Esc 后仍在游戏屏（未结算）', await screen());
  check((await sessionRunning()) === true, 'S2 真 Esc 后 session 仍 running');
  check((await evOf('session:end')).length === 0, 'S2 真 Esc 未发 session:end');
  log('S2 真 Esc 跳 intro：不结算 ✓');

  await assertPreload('s2');

  // 真 E 摸盲文牌：bp1（1.25,-4.0）
  await teleport(1.25, -4.0, 0);
  await sleep(400);
  await tap('KeyE');
  await waitJs("document.getElementById('t6-braille-panel')?.classList.contains('on') === true", 'S2 真 E 打开盲文牌面板', { timeout: 3000 });
  const plate = await evalJs("({ title: document.getElementById('t6-braille-title')?.textContent || '', text: document.getElementById('t6-braille-text')?.textContent || '' })");
  check(plate.text.includes('百位是 3'), 'S2 真 E 摸盲文牌显示「百位是 3」', plate.text);
  await shot('s2-braille-plate');
  await tap('KeyE');
  await waitJs("document.getElementById('t6-braille-panel')?.classList.contains('on') === false", 'S2 再按 E 收回盲文牌面板', { timeout: 2000 });

  // 真 E 开门禁 → 真数字 3,2,1 → 真 Enter
  await teleport(0, -16, 0);
  await sleep(400);
  await tap('KeyE');
  await waitJs("document.getElementById('t6-braille-panel')?.classList.contains('on') === true", 'S2 真 E 打开门禁面板', { timeout: 3000 });
  check((await evalJs("document.getElementById('t6-braille-keypad')?.classList.contains('on') || false")) === true, 'S2 门禁数字键盘出现');
  await tap('Digit3'); await sleep(120);
  await tap('Digit2'); await sleep(120);
  await tap('Digit1'); await sleep(150);
  const shown = await evalJs("document.getElementById('t6-braille-code')?.textContent || ''");
  check(shown.replace(/\s+/g, '') === '321', 'S2 真数字 3,2,1 输入显示 321', shown);
  await tap('Enter');
  await waitFor(async () => (await storyOn()) === true, 'S2 Enter 正确 → outro 剧情字幕出现', { timeout: 5000, interval: 80 });
  check((await storyText()) === '咔哒。', 'S2 outro 第 1 句 = 「咔哒。」', await storyText());

  if (opt.s2Hold) {
    // v2：S2 outro 的 L_S2_OUT_07 带 holdAfterMs=2200 —— 等 story 自动翻到 07，量 07 ended → 08 started 的留白。
    // 从 OUT_01 到 OUT_07 开始约 31.7s（6 次 480ms 自动翻页 + 前 6 句语音）。
    log('S2 holdAfterMs：等 outro 自动播到 L_S2_OUT_07（约 32s）…');
    const out07Start = await waitStarted('L_S2_OUT_07', 60000);
    check((await storyText()) === story321.outro[6].text, 'S2 holdAfterMs：story 当前句 = outro[6]（L_S2_OUT_07）', await storyText());
    const out07End = await waitEnded('L_S2_OUT_07', 30000);
    const out08Start = await waitStarted('L_S2_OUT_08', 9000);
    const holdMs = out08Start.t - out07End.t;
    check(holdMs >= 1900 && holdMs <= 2900, `S2 holdAfterMs：L_S2_OUT_07 ended → L_S2_OUT_08 started = ${Math.round(holdMs)}ms（设计 2200ms）`, Math.round(holdMs));
    check(holdMs >= 2000, 'S2 2.2 秒留白 ≥ 2000ms（不是旧的 480ms 自动翻页）', Math.round(holdMs));
    await sleep(150);
  } else {
    await sleep(200);
  }
  // 真实 Esc 跳 outro → TASK_DONE braille_solved → 5s 上限 → 1/1 结算
  await tap('Escape');
  await waitFor(async () => (await storyOn()) === false, 'S2 真 Esc 关闭 outro', { timeout: 3000 });
  await waitDone('braille_solved', 5000);
  const ends = await waitEnd(12000);
  const end = ends[0].p;
  check(end.completed === true, 'S2 session:end completed=true', end);
  check(end.tasksDone === 1 && end.tasksTotal === 1, 'S2 session:end 1/1', { done: end.tasksDone, total: end.tasksTotal });
  await waitJs("document.documentElement.dataset.t6Screen === 'result'", 'S2 结算页出现', { timeout: 4000 });

  const dom = await resultDom();
  check(dom.heroHidden === false && !dom.heroClass.includes('is-stamp'), 'S2 结算显示评分 hero（非听印版）', dom.heroClass);
  check(/^[SABCD]$/.test(dom.grade) && Number(dom.score) > 0, 'S2 结算 hero 显示评级与得分', { grade: dom.grade, score: dom.score });
  check(dom.heroAria.startsWith(`评级 ${dom.grade}，${dom.score} 分`), 'S2 hero aria-label 含「评级 X，N 分」', dom.heroAria);
  check(/提前 \d+ 秒读完|超时 \d+ 秒/.test(dom.heroSub), 'S2 时间评价按「读完」（提前 N 秒读完）', dom.heroSub);
  check(dom.stats.includes('时间评价') && dom.stats.includes('最佳成绩'), 'S2 结算 stats 有「时间评价」「最佳成绩」', dom.stats.replace(/\n/g, ' | '));
  check(dom.stats.includes('1 / 1'), 'S2 结算显示完成任务 1 / 1', dom.stats);
  check(dom.line === S2_LINE, 'S2 结算 resultLine 为定稿文案', dom.line);
  check(dom.a11y.includes(S2_LINE), 'S2 a11y 结算 summary 以 resultLine 开头（含「书里的便条」）', dom.a11y.slice(0, 80));
  check(dom.nextVisible === true && dom.nextHidden === false, 'S2 完成后「下一关」可见');
  check(dom.nextHref === '?scene=scene3', 'S2「下一关」dataset.href = ?scene=scene3', dom.nextHref);
  check(dom.nextText.includes('下一关') && dom.nextText.includes('最后一拍'), 'S2「下一关」文案指向《最后一拍》', dom.nextText);
  check(dom.noteHidden === true, 'S2 不显示第三关虚构声明 note');
  check(dom.focusId === 't6-next', 'S2 结算页焦点落在 #t6-next', dom.focusId);
  check(!!dom.best, 'S2 完成后 blindbox.best.v1 有值', dom.best);
  if (expectPrevBest !== null) {
    const before = JSON.parse(expectPrevBest);
    const after = JSON.parse(dom.best);
    check(after.score >= before.score, 'S2 按现规则计分：最佳成绩 >= S1 的值（更高分时更新）', { before, after });
  }
  log('S2 结果：1/1、E+321、评级/最佳、下一关 → ?scene=scene3 ✓');
  await shot('s2-result');
  return { best: dom.best };
}

async function clickNextToS3() {
  await clickSel('#t6-next', 'S2 next');
  await waitNavigation('scene=scene3', 'S2 下一关 → ?scene=scene3');
  check((await sceneId()) === 'sipailou_last_beat', 'S2→S3：新页面场景 id = sipailou_last_beat', await sceneId());
  log('S2→S3：真点击 #t6-next 跳转成功 ✓');
}

/* ============================== S3 ============================== */
async function scenarioS3({ bestBeforeS3 = null } = {}) {
  section('S3《最后一拍》：auto-advance → Esc 守卫 → Alt 冲突 → echo → wind → 缺印西门 → beat → 西门终章 5/5');
  check((await sceneId()) === 'sipailou_last_beat', 'S3 场景 id = sipailou_last_beat', await sceneId());
  check((await screen()) === 'start', 'S3 新页面停在开始页');

  await advanceStartToGame();
  await waitStoryOpen(12000);
  await sleep(120);

  // ---- 真实语音自动推进（不按任何键）----
  const s0 = await storyDebug();
  check(s0.active === true && s0.idx === 0, 'S3 剧情从第 1 句开始（idx=0）', s0);
  const intro0 = await storyText();
  check(intro0 === story3.intro[0].text, 'S3 开场第 1 句 = story3.intro[0]（虚构声明）', intro0);
  const a11y0 = await a11yText();
  check(!a11y0.includes('这个故事里的人和事'), 'S3 有预录人声的剧情句不写 aria-live（不双读）', a11y0);
  await shot('s3-intro');

  const stStart = await waitStarted('L_S3_IN_01', 15000);
  const enEvent = await waitEnded('L_S3_IN_01', 30000); // v3：L_S3_IN_01 ≈15.2s
  const keysBeforeAuto = ops.keys;
  const idxObs = await waitFor(async () => { const d = await storyDebug(); return d.idx === 1 ? d : null; }, 'S3 无按键自动推进 idx 0 → 1', { timeout: 5000, interval: 80 });
  const idxAt = await evalJs('performance.now()');
  check(ops.keys === keysBeforeAuto, 'S3 自动推进期间没有发送任何按键（纯语音推进）', { before: keysBeforeAuto, after: ops.keys });
  const autoDelay = (idxAt - enEvent.t) / 1000;
  check(autoDelay >= 0.25 && autoDelay <= 2.0, `S3 语音结束后约 0.48s 自动翻页（观测 ${autoDelay.toFixed(2)}s）`, autoDelay);
  await sleep(100);
  check((await storyText()) === story3.intro[1].text, 'S3 自动推进后显示 intro[1]', await storyText());
  check(idxObs.total === 6, 'S3 intro 共 6 句', idxObs.total);
  log(`S3 真实语音自动推进：L_S3_IN_01 ${(((enEvent.t - stStart.t) / 1000)).toFixed(1)}s → 自动 idx 1（+${autoDelay.toFixed(2)}s，无按键）✓`);

  // ---- 真实 Esc 在剧情中不结算 ----
  await tap('Escape');
  await waitFor(async () => (await storyOn()) === false, 'S3 真 Esc 关闭 intro', { timeout: 3000 });
  await sleep(250);
  check((await screen()) === 'game', 'S3 真 Esc 后仍在游戏屏（未结算）', await screen());
  check((await sessionRunning()) === true, 'S3 真 Esc 后 session 仍 running');
  check((await evOf('session:end')).length === 0, 'S3 真 Esc 未发 session:end');
  const sd = await storyDebug();
  check(sd.active === false, 'S3 真 Esc 后 story.isActive=false', sd);
  await waitFor(async () => (await a11yText()).includes('游戏开始'), 'S3 剧情结束后补播「游戏开始…」读屏提示', { timeout: 4000 });
  log('S3 真 Esc 跳 intro：不结算 ✓');

  await assertPreload('s3');

  // ---- Alt+Digit1..4：只切辅助显示，不产生 intent / 移动 ----
  await waitFor(async () => !!(await evalJs('window.__soundDisplay && window.__soundDisplay.accessibility && typeof window.__soundDisplay.accessibility.getState === "function"')), '__soundDisplay 就绪', { timeout: 8000 });
  await teleport(0, 0, 0);
  await sleep(250);
  const altBefore = { p: await playerState(), intents: (await evOf('intent')).length, state: await evalJs('window.__soundDisplay.accessibility.getState()') };
  check(altBefore.state.subtitles === false, 'Alt 测试前字幕默认关闭', altBefore.state);
  const altExpect = [['subtitles', 'Digit1'], ['soundprint', 'Digit2'], ['vibration', 'Digit3'], ['audioCue', 'Digit4']];
  let altState = altBefore.state;
  for (const [name, code] of altExpect) {
    await tap(code, 1); // CDP modifiers: Alt=1
    await sleep(220);
    altState = await evalJs('window.__soundDisplay.accessibility.getState()');
    check(altState[name] === true, `Alt+${code.slice(-1)} → ${name}=true（字幕等辅助显示切换）`, altState);
  }
  const altAfter = { p: await playerState(), intents: (await evOf('intent')).length };
  check(altAfter.intents === altBefore.intents, 'Alt+1..4 不产生 intent 事件', { before: altBefore.intents, after: altAfter.intents });
  check(altAfter.p.x === altBefore.p.x && altAfter.p.z === altBefore.p.z && altAfter.p.heading === altBefore.p.heading,
    'Alt+1..4 后位置/朝向不变', { before: altBefore.p, after: altAfter.p });
  const inp = altAfter.p.input;
  check(inp.forward === false && inp.back === false && inp.turnLeft === false && inp.turnRight === false, 'Alt+1..4 后 player 输入全 false（无移动）', inp);
  check((await tasksProgress()).done === 0, 'Alt+1..4 未完成任何任务', await tasksProgress());
  // 关掉辅助显示，回到全关（避免字幕面板遮挡后续截图）
  for (const [name, code] of altExpect) { await tap(code, 1); await sleep(180); }
  const altOff = await evalJs('window.__soundDisplay.accessibility.getState()');
  check(altOff.subtitles === false && altOff.soundprint === false && altOff.vibration === false && altOff.audioCue === false, 'Alt+1..4 再按一次 → 辅助显示全关', altOff);
  log('Alt+Digit1..4：只切辅助显示；intent 0 增、位置/输入不变 ✓');

  // ---------------------------------------------------------------
  // echo：teleport 到盲道中线 (0,-42)（不偏离；距 sign_hall 3.45m 可读）
  // ---------------------------------------------------------------
  log('echo：teleport(0,-42) → 等 zone 提示 → 真 4 读牌 → 语音中真空格（queued）→ 语音毕 fx 6.8s');
  await teleport(0, -42, 0);
  const zHall = await waitStarted('L_S3_ZONE_HALL', 6000);
  check((await debug()).stamps[0].read === false, 'echo 区提示时尚未读牌');
  await tap('KeyE');
  const sHall = await waitStarted('L_S3_HALL', 5000);
  const vHall = await voiceState();
  check(vHall.current === 'L_S3_HALL' && vHall.speakingNow === true, '真 4 读牌 → 正播 L_S3_HALL', { current: vHall.current });
  check((await debug()).stamps[0].read === true, '读 sign_hall 后 listening.stamps[0].read=true');
  check(sHall.t - zHall.t < 4000, 'L_S3_HALL 通过 priority 2 打断 zone 提示（未等 zone 播完）', Math.round(sHall.t - zHall.t));
  check(!(await doneIds()).includes('listen_echo'), '读牌本身不盖印');

  // 语音未完 → 真空格：必须只 queued，不进 fx
  await tap('Space');
  await sleep(280);
  let dEcho = await debug();
  check(dEcho.stamps[0].queued === true, 'echo 语音未完时真空格 → queued=true', dEcho.stamps[0]);
  check(dEcho.stamps[0].phase === 'idle', 'echo queued 时 phase 仍 idle（未提前起 fx）', dEcho.stamps[0]);
  check(!(await doneIds()).includes('listen_echo'), 'echo 语音未完未发 listen_echo TASK_DONE');
  let vEcho = await voiceState();
  check(vEcho.speakingNow === true && vEcho.current === 'L_S3_HALL', '真空格后 L_S3_HALL 仍在播（未被打断）', { current: vEcho.current });
  log(`echo：语音中空格 → queued（voice ${vEcho.current}）✓`);

  const hallEnd = await waitEnded('L_S3_HALL', 30000);
  const hallDur = (hallEnd.t - sHall.t) / 1000;
  check(hallDur >= 17.8 && hallDur <= 22, `L_S3_HALL 实际播放 ${hallDur.toFixed(1)}s（v3 去掉「按空格」后 ≈18.2s）`, hallDur);
  await waitFor(async () => (await debug()).stamps[0].phase === 'fx', 'echo 语音结束后 → phase fx', { timeout: 4000, interval: 80 });
  log('echo：语音毕 → 自动进 fx ✓');
  await waitDone('listen_echo', 12000);
  dEcho = await debug();
  check(dEcho.stamps[0].got === true && dEcho.stamps[0].phase === 'done', 'echo fx 6.8s 到点 → 听印盖章（got/done）', dEcho.stamps[0]);
  const echoDoneCount = (await doneIds()).filter((x) => x === 'listen_echo').length;
  check(echoDoneCount === 1, 'listen_echo TASK_DONE 恰好 1 次', echoDoneCount);
  check((await stampProgress()).done === 1, '听印进度 1 / 3', await stampProgress());
  check((await sessionStats()).tasksDone === 1, 'session.tasksDone = 1', await sessionStats());
  check((await a11yText()).includes('听印 1 / 3'), 'a11y-live 播报「听印 1 / 3」', await a11yText());
  let sp = await speakIds();
  check(sp.includes('L_TASK_ECHO'), 'SPEAK 列含 L_TASK_ECHO', sp.slice(-3));
  const evNow = await getEv();
  const doneIx = evNow.findIndex((e) => e.n === 'task:done' && e.p.taskId === 'listen_echo');
  const spIx = evNow.findIndex((e) => e.n === 'speak' && e.p.lineId === 'L_TASK_ECHO');
  check(doneIx >= 0 && spIx > doneIx, 'echo：TASK_DONE 先于 SPEAK L_TASK_ECHO（screens 报数读新值）');
  await waitEnded('L_TASK_ECHO', 20000);
  await waitFor(async () => (await voiceState()).speakingNow === false, 'echo 完成后语音空闲', { timeout: 5000 });
  log('echo ✓：听印 1/3');

  // ---------------------------------------------------------------
  // wind：(-29.5,-56) 站定 1s → fx 8s
  // ---------------------------------------------------------------
  log('wind：teleport(-29.5,-56) → 真 4 → 等 L_S3_PINE 播完 → 站定 1s → fx 8s');
  await teleport(-29.5, -56, 0);
  await waitStarted('L_S3_ZONE_PINE', 6000);
  await tap('KeyE');
  const sPine = await waitStarted('L_S3_PINE', 5000);
  check((await debug()).stamps[1].read === true, '读 sign_pine 后 listening.stamps[1].read=true');
  const pineEnd = await waitEnded('L_S3_PINE', 40000);
  const pineDur = (pineEnd.t - sPine.t) / 1000;
  check(pineDur >= 26 && pineDur <= 31, `L_S3_PINE 实际播放 ${pineDur.toFixed(1)}s（≈28.3s）`, pineDur);
  await waitFor(async () => (await debug()).stamps[1].phase === 'fx', 'wind 语音完毕 + 站定 1s → phase fx', { timeout: 4000, interval: 80 });
  log('wind：语音毕 → 站定 1s → fx ✓');
  await waitDone('listen_wind', 12000);
  check((await debug()).stamps[1].got === true, 'wind 听印盖章');
  check((await doneIds()).filter((x) => x === 'listen_wind').length === 1, 'listen_wind TASK_DONE 恰好 1 次');
  check((await stampProgress()).done === 2, '听印进度 2 / 3', await stampProgress());
  check((await a11yText()).includes('听印 2 / 3'), 'a11y-live 播报「听印 2 / 3」', await a11yText());
  check((await speakIds()).includes('L_TASK_WIND'), 'SPEAK 列含 L_TASK_WIND');
  await waitEnded('L_TASK_WIND', 20000);
  await waitFor(async () => (await voiceState()).speakingNow === false, 'wind 完成后语音空闲', { timeout: 5000 });
  log('wind ✓：听印 2/3');

  // ---------------------------------------------------------------
  // 缺印西门（负向门控）：只有 echo+wind → 真 4 读 sign_west → 只提示不结算；等 6.5s 仍 running
  // ---------------------------------------------------------------
  log('缺印西门：teleport(-49,-56) → 真 4 → L_S3_WEST_MISSING + L_S3_MISS_BEAT → 等 6.5s 仍不结算');
  await teleport(-49, -56, 0);
  await waitStarted('L_S3_ZONE_WEST', 6000);
  await tap('KeyE');
  await waitFor(async () => (await speakIds()).includes('L_S3_WEST_MISSING'), '缺印：SPEAK L_S3_WEST_MISSING', { timeout: 4000 });
  let spMiss = await speakIds();
  check(spMiss.includes('L_S3_WEST'), '缺印读 sign_west 仍先播牌文 L_S3_WEST');
  check(spMiss.includes('L_S3_WEST_MISSING'), '缺印提示 L_S3_WEST_MISSING');
  check(spMiss.includes('L_S3_MISS_BEAT'), '缺印提示 L_S3_MISS_BEAT（只缺 beat）', spMiss.slice(-4));
  check(!spMiss.includes('L_S3_MISS_ECHO') && !spMiss.includes('L_S3_MISS_WIND'), '已得 echo/wind → 不提示缺它们');
  check(!spMiss.includes('L_S3_WEST_GO'), '缺印读西门：不得播 L_S3_WEST_GO（满印才播）', spMiss.slice(-6));
  let dMiss = await debug();
  check(dMiss.stamps[2].got === false, '缺印时 beat 未盖章');
  check(dMiss.west === 'idle', '缺印读西门后 west 阶段仍 idle（不进终章）', dMiss.west);
  check((await stampProgress()).done === 2, '缺印时听印进度仍 2 / 3');
  check(!(await doneIds()).includes('write_last_page'), '缺印读西门未发 write_last_page');
  check((await sessionRunning()) === true, '缺印读西门后 session 仍在运行');
  const missAt = Date.now();
  await sleep(6500); // > 5s 自动结算上限
  check((await sessionRunning()) === true, '缺印读西门 6.5s 后仍 running（未自动结算）');
  check((await screen()) === 'game', '缺印读西门 6.5s 后仍在游戏屏', await screen());
  check(!(await doneIds()).includes('write_last_page'), '缺印 + 6.5s 仍无 write_last_page');
  check((await evOf('session:end')).length === 0, '缺印 + 6.5s 无 session:end');
  check((await stampProgress()).done === 2, '缺印 + 6.5s 听印仍 2 / 3');
  check(((await debug()).west) === 'idle', '缺印 + 6.5s west 仍 idle');
  check(!(await speakIds()).includes('L_S3_WEST_GO'), '缺印 + 6.5s 仍无 L_S3_WEST_GO');
  log(`缺印西门 ✓：只提示不结算（等 ${((Date.now() - missAt) / 1000).toFixed(1)}s 仍 running）`);

  // ---------------------------------------------------------------
  // 补印 beat：到梅庵读牌 → 语音毕自动起拍 6.8s → 拍点中真空格无效 → armed 后真空格 → 0.5s → 3/3
  // ---------------------------------------------------------------
  log('beat：teleport(-40,-56) → 真 4 → 等 L_S3_MEIAN（33.6s，前一句的队列可能排在前面）→ 自动拍点 → 早按无效 → armed 后真空格');
  await teleport(-40, -56, 0);
  await sleep(300);
  await tap('KeyE');
  await waitFor(async () => (await debug()).stamps[2].read === true, '读 sign_meian 后 listening.stamps[2].read=true', { timeout: 3000 });
  const beatWaitStart = Date.now();
  let beatPhase = 'idle';
  let lastLog = 0;
  while (Date.now() - beatWaitStart < 95000) {
    const d = await debug();
    beatPhase = d.stamps[2].phase;
    const v = await voiceState();
    if (Date.now() - lastLog > 6000) {
      lastLog = Date.now();
      log(`  beat 等待：phase=${beatPhase} voice=${v.current || '—'} q=${v.q ?? v.queued ?? '?'} 已等 ${((Date.now() - beatWaitStart) / 1000).toFixed(0)}s`);
    }
    if (beatPhase === 'fx') break;
    await sleep(400);
  }
  check(beatPhase === 'fx', 'beat 语音毕 → 自动起拍点 phase=fx', beatPhase);
  check(!(await doneIds()).includes('listen_beat'), '拍点开始前无 listen_beat');
  await sleep(400); // 拍点中（6.8s 的 0.4s）
  await tap('Space'); // 早按：不应盖章
  await sleep(350);
  let dBeat = await debug();
  check(dBeat.stamps[2].phase === 'fx', '拍点中真空格 → 仍处 fx（未进 armed/不盖章）', dBeat.stamps[2]);
  check(!(await doneIds()).includes('listen_beat'), '拍点中真空格 → 无 listen_beat');
  check((await speakIds()).includes('L_S3_HINT_BEAT'), '早敲点拍 → SPEAK L_S3_HINT_BEAT 提示（v2 新行为）', (await speakIds()).slice(-4));
  log('beat：拍点中早敲 → 只给 L_S3_HINT_BEAT 提示、不盖章 ✓');
  await waitFor(async () => (await debug()).stamps[2].phase === 'armed', 'beat 拍点 6.8s 播完 → armed', { timeout: 10000, interval: 100 });
  check(!(await doneIds()).includes('listen_beat'), 'armed 后未敲前仍不得盖章');
  await tap('Space'); // 接最后一拍
  await waitDone('listen_beat', 3000);
  dBeat = await debug();
  check(dBeat.stamps[2].got === true, 'armed 后真空格 → 0.5s → listen_beat 盖章');
  check((await doneIds()).filter((x) => x === 'listen_beat').length === 1, 'listen_beat TASK_DONE 恰好 1 次');
  check((await stampProgress()).done === 3, '三印齐 → 听印 3 / 3', await stampProgress());
  check((await a11yText()).includes('听印 3 / 3'), 'a11y-live 播报「听印 3 / 3」', await a11yText());
  check((await startedIds()).includes('L_S3_HINT_BEAT'), '早敲的 L_S3_HINT_BEAT 确实开始播（提示已落到 voice）', (await startedIds()).slice(-5));
  sp = await speakIds();
  check(sp.includes('L_TASK_BEAT') && sp.includes('L_S3_ALL_STAMPS'), '三印齐 SPEAK 含 L_TASK_BEAT 与 L_S3_ALL_STAMPS', sp.slice(-4));
  check(sp.lastIndexOf('L_TASK_BEAT') < sp.lastIndexOf('L_S3_ALL_STAMPS'), 'L_TASK_BEAT 先于 L_S3_ALL_STAMPS');
  await shot('s3-three-stamps');
  await waitEnded('L_S3_ALL_STAMPS', 40000); // v2：L_TASK_BEAT 7.7s + L_S3_ALL_STAMPS 11.8s + 前面队列
  await waitFor(async () => (await voiceState()).speakingNow === false, '三印语音播完后空闲', { timeout: 6000 });
  const beatStartedAll = await startedIds();
  check(beatStartedAll.lastIndexOf('L_S3_HINT_BEAT') < beatStartedAll.lastIndexOf('L_TASK_BEAT'),
    '早敲提示 L_S3_HINT_BEAT 先于 L_TASK_BEAT（顺序：提示 → 接拍成功）', beatStartedAll.slice(-6));
  log('beat ✓：听印 3/3、L_TASK_BEAT + L_S3_ALL_STAMPS 播完');

  // ---------------------------------------------------------------
  // 西门终章：三印齐后真 4 读 sign_west → voice → green 3s → outro（真 Esc）→ record → 5/5
  // ---------------------------------------------------------------
  log('终章：teleport(-49,-56) → 真 4 读 sign_west → L_S3_WEST → bypass 补发 → green → outro → 真 Esc → write_last_page → 自动结算');
  await teleport(-49, -56, 0);
  await sleep(320);
  await tap('KeyE');
  await waitStarted('L_S3_WEST', 6000);
  await waitFor(async () => (await speakIds()).includes('L_S3_WEST_GO'), '满印读西门 → SPEAK L_S3_WEST_GO（满印才播）', { timeout: 3000 });
  const spWest = await speakIds();
  check(spWest.lastIndexOf('L_S3_WEST') < spWest.lastIndexOf('L_S3_WEST_GO'),
    '满印读西门：SPEAK 顺序 L_S3_WEST → L_S3_WEST_GO', spWest.slice(-6));
  let dWest = await debug();
  check(dWest.stamps.every((s) => s.got), '读西门时三印齐（got 全 true）', dWest.stamps.map((s) => [s.id, s.got]));
  check(dWest.west === 'voice', '三印齐读西门 → west 阶段 voice', dWest.west);
  await waitFor(async () => (await doneIds()).includes('bypass_barrier'), '三印齐读西门 → 补发 bypass_barrier', { timeout: 3000 });
  check((await doneIds()).filter((x) => x === 'bypass_barrier').length === 1, 'bypass_barrier 补发恰好 1 次（没走 avoid 状态机）');
  check((await speakIds()).includes('L_TASK_BARRIER'), '补发 bypass 同时 SPEAK L_TASK_BARRIER');
  check(!(await doneIds()).includes('write_last_page'), 'outro 之前无 write_last_page');
  check((await sessionRunning()) === true, '读西门后 session 仍 running（未立即结算）');

  await waitFor(async () => (await storyOn()) === true, '终章 outro 剧情字幕出现（green 3s 后）', { timeout: 45000, interval: 150 });
  await waitStarted('L_S3_GREEN', 6000);
  const outroDbg = await storyDebug();
  check(outroDbg.idx === 0 && outroDbg.total === 15, '终章 outro 共 15 句、当前 idx=0（L_S3_GREEN；下一句 L_S3_GREEN_AFTER）', outroDbg);
  const westStarts = await startedIds();
  const iWest = westStarts.lastIndexOf('L_S3_WEST');
  const iGo = westStarts.lastIndexOf('L_S3_WEST_GO');
  const iGreen = westStarts.lastIndexOf('L_S3_GREEN');
  check(iWest >= 0 && iGo > iWest, '满印终章 SPEAK_STARTED 顺序：L_S3_WEST → L_S3_WEST_GO', westStarts.slice(-6));
  check(iGreen > iGo, '满印终章 SPEAK_STARTED 顺序：L_S3_WEST_GO → L_S3_GREEN（→ outro）', westStarts.slice(-4));
  check(westStarts.filter((x) => x === 'L_S3_WEST_GO').length === 1, 'L_S3_WEST_GO 恰好开始 1 次');
  check((await endedIds()).filter((x) => x === 'L_S3_WEST_GO').length === 1, 'L_S3_WEST_GO 播完（ended 1 次）后 green 才来');
  const outroText0 = await storyText();
  check(outroText0 === story3.outro[0].text, '终章 outro 第 1 句 = 「绿灯，请通行。」', outroText0);
  const greenStarts = (await startedIds()).filter((x) => x === 'L_S3_GREEN').length;
  // story 的逐句人声是直接 voice.speak()（不走 SPEAK 总线事件），所以看 speak:started。
  // 期望：L_S3_GREEN 只开始 1 次（若 crossing_green 音效也含这句人声，听感会重复，e2e 只能锁 1 次人声）。
  check(greenStarts === 1, 'L_S3_GREEN 人声只开始 1 次（crossing_green 约定为纯提示音）', { starts: greenStarts });
  const vGreen = await voiceState();
  check(vGreen.current === 'L_S3_GREEN' && vGreen.speakingNow === true, '终章第 1 句正播 L_S3_GREEN', { current: vGreen.current });
  check((await storyDebug()).idx === 0, 'Esc 前仍在 outro[0]（L_S3_GREEN）');
  await shot('s3-outro');
  await sleep(250);
  await tap('Escape'); // 真 Esc 跳 outro
  await waitFor(async () => (await storyOn()) === false, '终章真 Esc 关闭 outro', { timeout: 3000 });
  check(!(await startedIds()).includes('L_S3_GREEN_AFTER'), 'green 开始后立即 Esc → L_S3_GREEN_AFTER 未开始（v3 新句不被误伤）', (await startedIds()).slice(-4));
  log('终章 outro 真 Esc 跳过 ✓（outro 之前 write_last_page 未发）');
  await waitDone('write_last_page', 5000);
  const recStart = await waitStarted('L_S3_RECORD', 4000);
  check((await speakIds()).slice(-1)[0] === 'L_S3_RECORD', 'finishEnding：TASK_DONE(write_last_page) 后 SPEAK L_S3_RECORD', (await speakIds()).slice(-2));
  const ends = await waitEnd(12000);
  const endEv = ends[0];
  const end = endEv.p;
  check(ends.length === 1, 'S3 session:end 恰好 1 次', ends.length);
  check(end.completed === true, 'S3 session:end completed=true', end);
  check(end.tasksDone === 5 && end.tasksTotal === 5, 'S3 session:end 5/5', { done: end.tasksDone, total: end.tasksTotal });
  check(endEv.t - recStart.t <= 8000, `S3 L_S3_RECORD 起 → 结算 ≤ 8s（实际 ${((endEv.t - recStart.t) / 1000).toFixed(1)}s）`, Math.round(endEv.t - recStart.t));
  const allDone = await doneIds();
  check(JSON.stringify(allDone) === JSON.stringify(['listen_echo', 'listen_wind', 'listen_beat', 'bypass_barrier', 'write_last_page']),
    'S3 TASK_DONE 顺序 = echo → wind → beat → bypass_barrier → write_last_page（各 1 次）', allDone);
  check((await debug()).west === 'done', 'S3 终章 west phase=done');
  check((await stampProgress()).done === 3, 'SESSION_END 后听印进度仍 3 / 3', await stampProgress());

  await waitJs("document.documentElement.dataset.t6Screen === 'result'", 'S3 结算页出现', { timeout: 5000 });
  const dom = await resultDom();
  // v2：S3 也有 hero —— 大字「听印」+ n/total（is-stamp），不是评分/最佳
  check(dom.heroHidden === false && dom.heroClass.includes('is-stamp'), 'S3 结算 hero 为听印版（is-stamp）', dom.heroClass);
  check(dom.grade === '听印' && dom.score === '3/3', 'S3 结算 hero：听印 3/3', { grade: dom.grade, score: dom.score });
  check(dom.heroAria.includes('听印 3 / 3') && dom.heroAria.includes('三格听印集齐'), 'S3 hero aria-label：听印 3 / 3，三格听印集齐', dom.heroAria);
  check(dom.heroSub.includes('三格听印集齐'), 'S3 hero 副题「三格听印集齐 · 最后一拍」', dom.heroSub);
  check(!dom.heroAria.includes('评级') && !dom.stats.includes('时间评价'), 'S3 无评级/得分 hero、无「时间评价」行', { aria: dom.heroAria, stats: dom.stats.replace(/\n/g, ' | ') });
  check(dom.stats.includes('听印') && dom.stats.includes('3 / 3'), 'S3 结算行「听印 3 / 3」', dom.stats.replace(/\n/g, ' | '));
  check(dom.stats.includes('5 / 5'), 'S3 结算显示完成任务 5 / 5', dom.stats);
  check(!dom.stats.includes('评级') && !dom.stats.includes('得分') && !dom.stats.includes('最佳'), 'S3 结算无「评级 / 得分 / 最佳成绩」', dom.stats.replace(/\n/g, ' | '));
  check(dom.line === S3_LINE, 'S3 结算 resultLine 为定稿文案', dom.line);
  check(dom.a11y.startsWith(S3_LINE), 'S3 a11y 结算 summary 以 resultLine 开头（v2 summaryText）', dom.a11y.slice(0, 60));
  check(dom.nextHidden === true && dom.nextVisible === false && dom.nextHref === null, 'S3 完成后「下一关」隐藏（无下一关）', { hidden: dom.nextHidden, href: dom.nextHref });
  check(dom.noteHidden === false && dom.noteText.includes('虚构') && dom.noteText.includes('路线'), 'S3 结算显示虚构/路线压缩声明', dom.noteText);
  check(dom.noteText.includes('四牌楼与西门为真实地名') && dom.noteText.includes('旧资料室与西门外路口事故均为虚构') && !dom.noteText.includes('夜间入校'),
    'S3 结算 DOM 声明为 v3 口径（真实地名/虚构范围/无「夜间入校」）', dom.noteText);
  check(dom.a11y.includes('听印 3 个') && dom.a11y.includes('共 3 个'), 'S3 a11y 结算播报含「听印 3 个，共 3 个」', dom.a11y);
  check(!dom.a11y.includes('评级') && !dom.a11y.includes('得分') && !dom.a11y.includes('最佳'), 'S3 a11y 结算播报不含评级/得分/最佳', dom.a11y);
  check(dom.a11y.includes('虚构'), 'S3 a11y 结算播报带虚构声明', dom.a11y);
  check(dom.a11y.includes('四牌楼与西门为真实地名'), 'S3 a11y 含 v3 声明「四牌楼与西门为真实地名」', dom.a11y);
  check(dom.a11y.includes('旧资料室与西门外路口事故均为虚构'), 'S3 a11y 含 v3 声明「旧资料室与西门外路口事故均为虚构」', dom.a11y);
  check(!dom.a11y.includes('夜间入校'), 'S3 a11y 不再含旧声明「夜间入校为剧情设定」', dom.a11y);
  check(dom.focusId === 't6-again', 'S3 结算页焦点落在 #t6-again', dom.focusId);
  if (bestBeforeS3 !== null) {
    check(dom.best === bestBeforeS3, 'S3 不写 blindbox.best.v1（与进关前一致）', { before: bestBeforeS3, after: dom.best });
    check(dom.best !== null, 'blindbox.best.v1 仍是 S1/S2 写入的旧值（S3 未清空）', dom.best);
  } else {
    check(dom.best === null, 'S3 全新 profile 直达：blindbox.best.v1 仍为 null（不写最佳）', dom.best);
  }

  // 读屏日志：三枚听印报数、无「任务完成」、无评级/最佳
  const a11yLog = await evalJs('window.__a11yLog || []');
  check(a11yLog.some((t) => t.includes('听印 1 / 3')) && a11yLog.some((t) => t.includes('听印 2 / 3')) && a11yLog.some((t) => t.includes('听印 3 / 3')), 'S3 a11y 日志依次出现 听印 1/3、2/3、3/3');
  check(!a11yLog.some((t) => t.includes('任务完成')), 'S3 全程 a11y 无「任务完成 N / M」旧播报', a11yLog.filter((t) => t.includes('任务完成')));
  check(!a11yLog.some((t) => t.includes('最佳') || t.includes('评级') || t.includes('得分')), 'S3 全程 a11y 无评级/最佳/得分');

  const att = await attention();
  check(att && att.remaining === att.max, 'S3 全程未按 F：显像注意力仍满格', att);
  const dbgEnd = await debug();
  check(dbgEnd.liveFx === 0, 'S3 结束时 listening 空间声源 liveFx=0（全部收尾）', dbgEnd.liveFx);
  log('S3 结果：5/5、听印 3/3、无评级/最佳、声明、next 隐藏、best 未改 ✓');
  await shot('s3-result');

  // ---- 重开（#t6-again）：listening 状态全清、story 重播 ----
  await clickSel('#t6-again', 'again');
  await waitJs("document.documentElement.dataset.t6Screen === 'game'", 'S3 点「再来一局」→ 游戏屏', { timeout: 4000 });
  await waitStoryOpen(6000);
  const dAgain = await debug();
  check(dAgain.stamps.every((s) => !s.got && !s.read && s.phase === 'idle'), 'S3 再来一局：三听点 read/got/phase 全清', dAgain.stamps);
  check(dAgain.west === 'idle' && dAgain.allDoneSpoken === false, 'S3 再来一局：west=idle、allDoneSpoken=false', { west: dAgain.west, allDone: dAgain.allDoneSpoken });
  check((await stampProgress()).done === 0, 'S3 再来一局：听印进度 0 / 3', await stampProgress());
  check((await sessionRunning()) === true, 'S3 再来一局：session 重新 running');
  check((await storyDebug()).idx === 0, 'S3 再来一局：story 从 intro[0] 重播', await storyDebug());
  check((await doneIds()).filter((x) => x === 'write_last_page').length === 1, '再来一局不产生新的 write_last_page（上一局仍只有 1 次）');
  await sleep(300);
  await tap('Escape'); // 收尾：跳过重播的 intro
  await sleep(400);
  log('S3 再来一局：状态重置、story 重播 ✓');
  await shot('s3-again');

  // ---- H1 回归（H1a）：echo fx 中途真 Esc（结束本局）→ 等 9s ----
  // 旧 bug：fx 到点后会补发 TASK_DONE(listen_echo) + 播 L_TASK_ECHO，把结算页的 a11y「听印 0/3」
  // 改成「听印 1 / 3」；修复后 listening.update 在 !session.isRunning() 时早退，一切冻结。
  section('H1a：echo fx 中途真 Esc → 等 9s：无新 task:done / 无 L_TASK_ECHO / 不盖章 / 结算页不变');
  await waitFor(async () => (await storyOn()) === false, 'H1a：重播 intro 的 Esc 已关闭 story', { timeout: 3000 });
  await sleep(200);
  // 注意：这是「再来一局」后的同一页面，累计 window.__ev 里还留着上一局的
  // SPEAK_STARTED/ENDED L_S3_HALL / L_S3_ZONE_HALL。必须按 performance.now 时间戳只认
  // since 之后的新事件（bug-reviewer 复查指出；否则 waitEnded 会提前命中旧的 ended）。
  const h1aSince = await evalJs('performance.now()');
  await teleport(0, -42, 0);
  await waitEventAfter('speak:started', (p) => p.lineId === 'L_S3_ZONE_HALL', h1aSince, 'H1a：新一局 echo zone 提示开始', 6000);
  await tap('KeyE');
  const h1aHallStart = await waitEventAfter('speak:started', (p) => p.lineId === 'L_S3_HALL', h1aSince, 'H1a：新一局 L_S3_HALL 开始', 5000);
  check(h1aHallStart.t > h1aSince, 'H1a：新 L_S3_HALL 的 SPEAK_STARTED 在 since 之后（不是上一局旧的）', Math.round(h1aHallStart.t - h1aSince));
  await tap('Space'); // 语音未完 → queued
  await sleep(300);
  check((await debug()).stamps[0].queued === true, 'H1a：echo 语音中空格 → queued（等语音毕自动进 fx）');
  const h1aHallEnd = await waitEventAfter('speak:ended', (p) => p.lineId === 'L_S3_HALL', h1aSince, 'H1a：新一局 L_S3_HALL 播完', 30000);
  check(h1aHallEnd.t - h1aSince >= 17500, `H1a：等到的是本次新播的 L_S3_HALL（since 后 ${((h1aHallEnd.t - h1aSince) / 1000).toFixed(1)}s 才 ended，≈18.2s）`, Math.round(h1aHallEnd.t - h1aSince));
  await waitFor(async () => (await debug()).stamps[0].phase === 'fx', 'H1a：语音毕 → echo fx 开始', { timeout: 4000, interval: 80 });
  await sleep(600); // fx 6.8s 已走 ~0.6s
  check((await debug()).stamps[0].got === false, 'H1a：Esc 前 echo 尚未盖章');

  const h1aBeforeEsc = {
    ends: (await evOf('session:end')).length,
    done: (await evOf('task:done')).length,
    speak: (await evOf('speak')).length,
    starts: (await evOf('speak:started')).length
  };
  await tap('Escape'); // 真实 Esc = 结束本局（fx 中途）
  await waitJs("document.documentElement.dataset.t6Screen === 'result'", 'H1a：fx 中真 Esc → 结算页', { timeout: 4000 });
  await sleep(350);
  check((await sessionRunning()) === false, 'H1a：Esc 后 session 已停止');
  check((await screen()) === 'result', 'H1a：Esc 后 screen=result', await screen());
  check((await evOf('session:end')).length === h1aBeforeEsc.ends + 1, 'H1a：Esc 产生恰好 1 次 session:end');
  check((await evOf('task:done')).length === h1aBeforeEsc.done, 'H1a：Esc 后无新 TASK_DONE');
  check((await evOf('speak')).length === h1aBeforeEsc.speak, 'H1a：Esc 后无新 SPEAK');
  check((await evOf('speak:started')).length === h1aBeforeEsc.starts + 1, 'H1a：Esc 后只多了一次结算旁白 S_END（+1）');
  check((await startedIds()).at(-1) === 'S_END', 'H1a：新增的 started 是结算旁白 S_END', (await startedIds()).slice(-3));
  const h1aResult = await resultDom();
  check(h1aResult.stats.includes('听印') && h1aResult.stats.includes('0 / 3'), 'H1a：结算页冻结为「听印 0 / 3」', h1aResult.stats.replace(/\n/g, ' | '));
  check(h1aResult.stats.includes('0 / 5'), 'H1a：结算页冻结为「完成任务 0 / 5」', h1aResult.stats.replace(/\n/g, ' | '));
  let h1aDbg = await debug();
  check(h1aDbg.stamps[0].got === false, 'H1a：Esc 后 echo.got 仍 false');
  check(h1aDbg.stamps[0].phase === 'fx', 'H1a：Esc 后 echo.phase 冻结在 fx（不推进到盖章）', h1aDbg.stamps[0]);
  check(h1aDbg.west === 'idle', 'H1a：west 仍 idle');
  check((await stampProgress()).done === 0, 'H1a：Esc 后听印进度 0 / 3');

  // 旧 bug 会在 Esc 后 +6s 左右补发 listen_echo TASK_DONE + L_TASK_ECHO（8.6s）；等 9s 看有没有
  const h1aAtResult = {
    ends: (await evOf('session:end')).length,
    done: (await evOf('task:done')).length,
    speak: (await evOf('speak')).length,
    starts: (await evOf('speak:started')).length,
    ended: (await evOf('speak:ended')).length
  };
  let h1aStorySeen = false;
  for (let i = 0; i < 30; i++) { await sleep(300); if (await storyOn()) h1aStorySeen = true; }
  check(!h1aStorySeen, 'H1a：Esc 后 9s 内无剧情层出现');
  check((await screen()) === 'result', 'H1a：9s 后仍在结算页', await screen());
  check((await evOf('session:end')).length === h1aAtResult.ends, 'H1a：9s 内无新的 session:end（不重复结算）');
  check((await evOf('task:done')).length === h1aAtResult.done, 'H1a：9s 内无新 TASK_DONE（listen_echo 未补发）', (await doneIds()).slice(-3));
  check((await evOf('speak')).length === h1aAtResult.speak, 'H1a：9s 内无新 SPEAK（无 L_TASK_ECHO）');
  check((await evOf('speak:started')).length === h1aAtResult.starts, 'H1a：9s 内无新 SPEAK_STARTED（L_TASK_ECHO 未开始）');
  h1aDbg = await debug();
  check(h1aDbg.stamps[0].got === false, 'H1a：9s 后 echo 仍未盖章（听印 0 / 3）');
  check(h1aDbg.stamps[0].phase === 'fx', 'H1a：9s 后 echo.phase 仍冻结在 fx', h1aDbg.stamps[0]);
  check(h1aDbg.west === 'idle', 'H1a：9s 后 west 仍 idle', h1aDbg.west);
  check((await stampProgress()).done === 0, 'H1a：9s 后听印进度仍 0 / 3');
  const h1aResult2 = await resultDom();
  check(h1aResult2.stats === h1aResult.stats && h1aResult2.line === h1aResult.line, 'H1a：9s 后结算页统计/文案未被改');
  check(h1aResult2.a11y === h1aResult.a11y, 'H1a：9s 后 a11y-live 未被改（无「听印 1 / 3」追加）', h1aResult2.a11y);
  check((await voiceState()).speakingNow === false, 'H1a：9s 后 voice 已空闲（S_END 早已播完，未被追加语音占用）');
  log('H1a ✓：echo fx 中途真 Esc → 9s 无新 task:done / 无 L_TASK_ECHO / west 不推进 / 结算页不变');
  await shot('h1a-result-frozen');
}

/* ============================== H2 / M1 回归（--only=regress） ============================== */
/**
 * H2 + M1：S1 不读 sign_bikes，只做 bypass_bikes + reach_teach → 2/3 但 next 可见/可进 S2、
 * resultLine 仍为「到达教学楼」句；而且 bypass 完成后不等 L_TASK_AVOID 播完就进 reach
 * （L_SIGN_SLIP 排在它后面）→ M1 修复后不得在第 5 秒硬切，要等到达句真正播完才结算。
 */
async function scenarioH2() {
  section('H2 + M1 回归：S1 不读 sign_bikes 走到终点 → 2/3、到达句、next 可见/可进 S2；语音排队不再 5s 硬切');
  check((await sceneId()) === 'dorm_to_teach', 'H2 场景 id = dorm_to_teach', await sceneId());
  await advanceStartToGame();
  await waitStoryOpen();
  check((await storyText()) === story1.intro[0].text, 'H2 开场第 1 句 = story1.intro[0]');
  await tap('Escape');
  await waitFor(async () => (await storyOn()) === false, 'H2 真 Esc 关闭 S1 intro', { timeout: 3000 });
  await sleep(250);
  check((await screen()) === 'game', 'H2 真 Esc 后仍在游戏屏');
  check((await sessionRunning()) === true, 'H2 真 Esc 后 session 仍 running');
  await assertPreload('s1');

  // 不读 sign_bikes：只做 bypass_bikes（靠近 bikes → 离开盲道 → 回盲道）
  await teleport(2.0, -6.5, 0);
  await sleep(350);
  await teleport(0, -9.5, 0);
  await sleep(350);
  await waitDone('bypass_bikes', 4000);
  check((await tasksProgress()).done === 1, 'H2 不读牌：bypass_bikes 完成，进度 1 / 3', await tasksProgress());
  check(!(await doneIds()).includes('read_bikes_sign'), 'H2 不读牌：read_bikes_sign 仍未完成');

  // 关键：不等 L_TASK_AVOID（4.9s）播完，立刻到 reach → L_SIGN_SLIP 排在它后面（队列挤占）
  await teleport(-11.4, -23, 0);
  await waitDone('reach_teach', 4000);
  const reachEv = (await evOf('task:done')).find((e) => e.p.taskId === 'reach_teach');
  check((await tasksProgress()).done === 2, 'H2 不读牌：reach_teach 完成，进度 2 / 3', await tasksProgress());
  check((await sessionRunning()) === true, 'H2：reach 后 session 仍 running');

  // 旧行为：TASK_DONE 起 5s 硬切；M1 修复后：pendingEndLine 还在排队/播时延后
  await sleep(5500);
  check((await sessionRunning()) === true, 'M1：reach 后 5.5s 仍 running（语音排队时不再 5s 硬切）');
  check((await screen()) === 'game', 'M1：5.5s 时仍在游戏屏', await screen());
  check((await evOf('session:end')).length === 0, 'M1：5.5s 时无 session:end');
  check(!(await startedIds()).includes('L_SIGN_SLIP'), 'M1：5.5s 时 L_SIGN_SLIP 尚未开始（确实被同级语音排队）');

  const slipStart = await waitStarted('L_SIGN_SLIP', 14000);
  check(slipStart.t - reachEv.t >= 4000, `M1：到达句被排队 ${((slipStart.t - reachEv.t) / 1000).toFixed(1)}s 后才开播`, Math.round(slipStart.t - reachEv.t));
  const slipEnd = await waitEnded('L_SIGN_SLIP', 30000);
  check(slipEnd.t - slipStart.t >= 15000, `M1：L_SIGN_SLIP 完整播放 ${((slipEnd.t - slipStart.t) / 1000).toFixed(1)}s`, Math.round(slipEnd.t - slipStart.t));
  const ends = await waitEnd(15000);
  const endEv = ends[0];
  check(endEv.t - slipStart.t >= 15000, `M1：结算在到达句开始后 ${((endEv.t - slipStart.t) / 1000).toFixed(1)}s（不被 5s 硬切）`, Math.round(endEv.t - slipStart.t));
  check(endEv.p.completed === false, 'H2：session:end completed=false（2 / 3，不是 3/3）', endEv.p);
  check(endEv.p.tasksDone === 2 && endEv.p.tasksTotal === 3, 'H2：session:end tasksDone=2 / tasksTotal=3', { done: endEv.p.tasksDone, total: endEv.p.tasksTotal });
  const h2done = await doneIds();
  check(JSON.stringify(h2done) === JSON.stringify(['bypass_bikes', 'reach_teach']),
    'H2：TASK_DONE = bypass_bikes → reach_teach（没有 read_bikes_sign）', h2done);
  await waitJs("document.documentElement.dataset.t6Screen === 'result'", 'H2 结算页出现', { timeout: 4000 });

  const dom = await resultDom();
  check(dom.stats.includes('2 / 3'), 'H2：结算如实显示完成任务 2 / 3', dom.stats.replace(/\n/g, ' | '));
  check(dom.heroHidden === false && !dom.heroClass.includes('is-stamp'), 'H2：未完成仍显示评分 hero（非听印版）', dom.heroClass);
  check(dom.grade === 'C' && dom.score === '40', 'H2：未完成评级 C · 40 分（hero，未完成最多 C）', { grade: dom.grade, score: dom.score });
  check(dom.heroAria.includes('评级 C，40 分'), 'H2：hero aria-label 含「评级 C，40 分」', dom.heroAria);
  check(/提前 \d+ 秒到校|超时 \d+ 秒/.test(dom.heroSub) && dom.stats.includes('时间评价'), 'H2：有「时间评价」行与 hero 副题', { heroSub: dom.heroSub, stats: dom.stats.replace(/\n/g, ' | ') });
  check(!dom.stats.includes('最佳成绩'), 'H2：全新 profile 未完成 → 没有最佳成绩行（不写 best）', dom.stats.replace(/\n/g, ' | '));
  check(dom.line === S1_LINE, 'H2：resultLine 按「到达教学楼」叙事收束（不是「这一局在这里结束…」）', dom.line);
  check(dom.a11y.includes(S1_LINE), 'H2：a11y 结算 summary 以到达 resultLine 开头', dom.a11y.slice(0, 60));
  check(dom.nextVisible === true && dom.nextHidden === false, 'H2：completed=false 但已到达 → 「下一关」仍可见');
  check(dom.nextHref === '?scene=scene2', 'H2：「下一关」href = ?scene=scene2', dom.nextHref);
  check(dom.nextText.includes('下一关') && dom.nextText.includes('最后一页'), 'H2：「下一关」文案指向《最后一页》', dom.nextText);
  check(dom.focusId === 't6-next', 'H2：结算页焦点落在 #t6-next', dom.focusId);
  check(dom.noteHidden === true, 'H2：S1 不显示第三关声明 note');
  log('H2 ✓：不读 sign_bikes 到终点 → 2/3、到达句、next 可见；M1 队列挤占未提前结算 ✓');
  await shot('h2-result-noread');

  // 下一关真的能进 S2
  await clickSel('#t6-next', 'H2 next');
  await waitNavigation('scene=scene2', 'H2 下一关 → ?scene=scene2');
  check((await sceneId()) === 'braille_reading_room', 'H2：点「下一关」进入 S2 场景 braille_reading_room', await sceneId());
  log('H2 → S2：真点击 #t6-next 跳转成功 ✓');
}

/**
 * H3 + H1b 回归（在 `?scene=scene3` 新页面上）：
 *   H3：echo 区边 (0,-37) 不播 zone 提示（按 4 读到 spring，不算 read）；wind/beat/west 区边按 4 → S_NO_SIGN；
 *       中心位置 zone 提示 + read 恢复正常，并正常拿满三印。
 *   H1b：三印后读西门，voice 阶段中途真 Esc → 等 9s：无终章 story、west 冻结在 voice、无 write_last_page、
 *        无 L_S3_RECORD、结算页（听印 3/3、完成 4/5）不被改。
 */
async function scenarioH3H1b() {
  section('H3 回归：区边不误报 zone / 无牌 S_NO_SIGN / 中心 zone+read；H1b：三印后读西门 voice 中 Esc → 等 9s 无终章');
  check((await sceneId()) === 'sipailou_last_beat', 'H3/H1b 场景 id = sipailou_last_beat', await sceneId());
  check((await screen()) === 'start', 'H3/H1b 新页面停在开始页');
  await advanceStartToGame();
  await waitStoryOpen(12000);
  await sleep(150);
  await tap('Escape');
  await waitFor(async () => (await storyOn()) === false, 'H3/H1b 真 Esc 关闭 intro', { timeout: 3000 });
  await sleep(250);
  check((await screen()) === 'game' && (await sessionRunning()) === true, 'H3/H1b 跳过 intro 后仍在游戏屏/running');
  await assertPreload('s3');

  // ---------- H3: echo 区边 (0,-37)：zone 内但 sign_hall 6.55m；最近牌是 sign_spring 2.50m ----------
  await teleport(0, -37, 0);
  await sleep(700);
  let d = await debug();
  check(d.zoneSeen.includes('echo') === false, 'H3 echo 区边 (0,-37)：未播 zone 提示（听点牌 6.55m > 4m）', d.zoneSeen);
  check(!(await speakIds()).includes('L_S3_ZONE_HALL'), 'H3 echo 区边：SPEAK 里没有 L_S3_ZONE_HALL');
  check(d.stamps[0].read === false, 'H3 echo 区边：尚未 read');
  await tap('KeyE');
  await waitSpeak('L_S3_SPRING', 3000);
  await sleep(200);
  d = await debug();
  check(d.stamps[0].read === false, 'H3 echo 区边按 4：读到 spring 但不算 read');
  const sp0 = await speakIds();
  check(sp0.includes('L_S3_SPRING'), 'H3 echo 区边按 4：SPEAK L_S3_SPRING（涌泉池牌）');
  check(!sp0.includes('L_S3_HALL'), 'H3 echo 区边按 4：没有读到 sign_hall');
  check(!sp0.includes('S_NO_SIGN'), 'H3 echo 区边有 spring 牌可读 → 不是 S_NO_SIGN');
  check(!(await debug()).zoneSeen.includes('echo'), 'H3 echo 区边读 spring 后仍不播本听点 zone 提示');
  await waitEnded('L_S3_SPRING', 15000);
  await waitFor(async () => (await voiceState()).speakingNow === false, 'H3 spring 语音播完', { timeout: 5000 });

  // echo 中心 (0,-42)：zone 提示 + read 恢复，并正常拿第一枚听印
  await teleport(0, -42, 0);
  await waitStarted('L_S3_ZONE_HALL', 6000);
  check((await debug()).zoneSeen.includes('echo'), 'H3 echo 中心：zone 提示出现');
  await tap('KeyE');
  await waitStarted('L_S3_HALL', 5000);
  check((await debug()).stamps[0].read === true, 'H3 echo 中心按 4：read=true');
  await tap('Space');
  await sleep(350);
  const dd = await debug();
  check(dd.stamps[0].queued === true && dd.stamps[0].phase === 'idle', 'H3 echo 中心：语音中空格 → queued（与主流程一致）');
  await waitEnded('L_S3_HALL', 30000);
  await waitFor(async () => (await debug()).stamps[0].phase === 'fx', 'H3 echo 中心：语音毕 → fx', { timeout: 4000 });
  await waitDone('listen_echo', 12000);
  check((await stampProgress()).done === 1, 'H3 echo 中心：正常盖章 1 / 3', await stampProgress());
  await waitEnded('L_TASK_ECHO', 20000);
  await waitFor(async () => (await voiceState()).speakingNow === false, 'echo 完成后语音空闲', { timeout: 5000 });

  // ---------- H3: wind 区边 (-34.5,-56)：zone 边界内，sign_pine 5.9m → 4m 内无牌 → S_NO_SIGN ----------
  await teleport(-34.5, -56, 0);
  await sleep(650);
  d = await debug();
  check(d.zoneSeen.includes('wind') === false, 'H3 wind 区边 (-34.5,-56)：未播 zone 提示（sign_pine 5.9m）', d.zoneSeen);
  check(!(await speakIds()).includes('L_S3_ZONE_PINE'), 'H3 wind 区边：无 L_S3_ZONE_PINE');
  await tapNoSign('H3 wind 区边');
  d = await debug();
  check(d.stamps[1].read === false, 'H3 wind 区边按 4：S_NO_SIGN 反馈、仍不 read');
  check(!(await speakIds()).includes('L_S3_PINE'), 'H3 wind 区边按 4：没有读 sign_pine');

  await teleport(-29.5, -56, 0);
  await waitStarted('L_S3_ZONE_PINE', 6000);
  await tap('KeyE');
  await waitStarted('L_S3_PINE', 5000);
  check((await debug()).stamps[1].read === true, 'H3 wind 中心按 4：read=true');
  await waitEnded('L_S3_PINE', 40000);
  await waitFor(async () => (await debug()).stamps[1].phase === 'fx', 'H3 wind 中心：语音毕站定 → fx', { timeout: 4000 });
  await waitDone('listen_wind', 12000);
  check((await stampProgress()).done === 2, 'H3 wind 中心：正常盖章 2 / 3', await stampProgress());
  await waitEnded('L_TASK_WIND', 20000);
  await waitFor(async () => (await voiceState()).speakingNow === false, 'wind 完成后语音空闲', { timeout: 5000 });

  // ---------- H3: beat 区边 (-36,-56)：zone 边界内，sign_meian 4.12m → 无牌 → S_NO_SIGN ----------
  await teleport(-36, -56, 0);
  await sleep(650);
  d = await debug();
  check(d.zoneSeen.includes('beat') === false, 'H3 beat 区边 (-36,-56)：未播 zone 提示（sign_meian 4.12m）', d.zoneSeen);
  check(!(await speakIds()).includes('L_S3_ZONE_MEIAN'), 'H3 beat 区边：无 L_S3_ZONE_MEIAN');
  await tapNoSign('H3 beat 区边');
  d = await debug();
  check(d.stamps[2].read === false, 'H3 beat 区边按 4：S_NO_SIGN 反馈、仍不 read');
  check(!(await speakIds()).includes('L_S3_MEIAN'), 'H3 beat 区边按 4：没有读 sign_meian');

  await teleport(-40, -56, 0);
  await waitStarted('L_S3_ZONE_MEIAN', 6000);
  await tap('KeyE');
  await waitStarted('L_S3_MEIAN', 5000);
  check((await debug()).stamps[2].read === true, 'H3 beat 中心按 4：read=true');
  await waitEnded('L_S3_MEIAN', 50000); // v2：L_S3_MEIAN 加长到 ≈36.9s
  await waitFor(async () => (await debug()).stamps[2].phase === 'fx', 'H3 beat 中心：语音毕 → 自动拍点', { timeout: 4000 });
  await sleep(400);
  await tap('Space'); // 拍点中 → 无效
  await sleep(350);
  check((await debug()).stamps[2].phase === 'fx', 'H3 beat 中心：拍点中空格无效（仍 fx、不盖章）');
  check((await speakIds()).includes('L_S3_HINT_BEAT'), 'H3 beat 中心：早敲给 L_S3_HINT_BEAT 提示（v2）');
  await waitFor(async () => (await debug()).stamps[2].phase === 'armed', 'H3 beat 中心：拍点完 → armed', { timeout: 10000 });
  await tap('Space');
  await waitDone('listen_beat', 3000);
  check((await stampProgress()).done === 3, 'H3 beat 中心：三印齐 3 / 3', await stampProgress());
  await waitEnded('L_S3_ALL_STAMPS', 40000);
  await waitFor(async () => (await voiceState()).speakingNow === false, '三印语音播完', { timeout: 6000 });

  // ---------- H3: west 区边 (-44.5,-56)：zone 边界内，最近牌 4.61m → 无牌 → S_NO_SIGN；中心才 zoneLine ----------
  await teleport(-44.5, -56, 0);
  await sleep(650);
  d = await debug();
  check(d.west === 'idle', 'H3 west 区边 (-44.5,-56)：west 仍 idle');
  check(!(await speakIds()).includes('L_S3_ZONE_WEST'), 'H3 west 区边：未播 zoneLine（最近牌 4.61m）');
  check(!(await speakIds()).includes('L_S3_WEST'), 'H3 west 区边：没有读 sign_west');
  await tapNoSign('H3 west 区边');
  check((await debug()).west === 'idle', 'H3 west 区边按 4：S_NO_SIGN 反馈、west 仍 idle');
  check(!(await speakIds()).includes('L_S3_WEST'), 'H3 west 区边按 4：仍没有读 sign_west');
  check(!(await doneIds()).includes('write_last_page'), 'H3 west 区边：无 write_last_page');

  // ---------- H1b：中心读西门 → 三印齐、west=voice → 约 0.9s 后真 Esc → 等 9s ----------
  await teleport(-49, -56, 0);
  await waitStarted('L_S3_ZONE_WEST', 6000);
  await tap('KeyE');
  await waitStarted('L_S3_WEST', 6000);
  d = await debug();
  check(d.west === 'voice', 'H1b：三印齐读西门 → west=voice（L_S3_WEST 播 5.9s）');
  check((await speakIds()).includes('L_S3_WEST_GO'), 'H1b：读西门已 SPEAK L_S3_WEST_GO（满印，排入队列）');
  check(d.stamps.every((s) => s.got), 'H1b：三印齐（got 全 true）', d.stamps.map((s) => [s.id, s.got]));
  await waitFor(async () => (await doneIds()).includes('bypass_barrier'), 'H1b：读西门补发 bypass_barrier', { timeout: 3000 });
  check((await doneIds()).filter((x) => x === 'bypass_barrier').length === 1, 'H1b：bypass_barrier 补发 1 次');
  check((await evOf('task:done')).length === 4, 'H1b：读西门后 TASK_DONE 共 4 个（三印 + bypass）', await doneIds());
  await sleep(900);
  check((await sessionRunning()) === true, 'H1b：voice 阶段仍 running');
  check((await screen()) === 'game', 'H1b：voice 阶段仍在游戏屏');
  const h1bVoice = await voiceState();
  check(h1bVoice.speakingNow === true && h1bVoice.current === 'L_S3_WEST',
    'H1b：0.9s 时 L_S3_WEST 仍在播（v2 变短到 5.9s，仍 >0.9s）', { current: h1bVoice.current, speakingNow: h1bVoice.speakingNow });
  check(!(await startedIds()).includes('L_S3_WEST_GO'), 'H1b：0.9s 时 L_S3_WEST_GO 尚未开始（仍在队列）');

  const h1bBefore = {
    ends: (await evOf('session:end')).length,
    done: (await evOf('task:done')).length,
    speak: (await evOf('speak')).length,
    starts: (await evOf('speak:started')).length
  };
  await tap('Escape'); // 三印后读西门 voice 中途真 Esc = 结束本局
  await waitJs("document.documentElement.dataset.t6Screen === 'result'", 'H1b：voice 中真 Esc → 结算页', { timeout: 4000 });
  await sleep(350);
  check((await sessionRunning()) === false, 'H1b：Esc 后 session 已停止');
  check((await evOf('session:end')).length === h1bBefore.ends + 1, 'H1b：Esc 产生恰好 1 次 session:end');
  check((await evOf('task:done')).length === h1bBefore.done, 'H1b：Esc 后无新 TASK_DONE');
  check((await evOf('speak')).length === h1bBefore.speak, 'H1b：Esc 后无新 SPEAK');
  check((await evOf('speak:started')).length === h1bBefore.starts + 1, 'H1b：Esc 后只多了一次结算旁白 S_END（+1）');
  check((await startedIds()).at(-1) === 'S_END', 'H1b：新增的 started 是结算旁白 S_END', (await startedIds()).slice(-3));
  check((await startedIds()).filter((x) => x === 'L_S3_WEST_GO').length === 0,
    'H1b：Esc 后没有 L_S3_WEST_GO 的 SPEAK_STARTED（stopAll 清队，v2 回归）');
  let h1bResult = await resultDom();
  check(h1bResult.stats.includes('听印') && h1bResult.stats.includes('3 / 3'), 'H1b：结算页冻结听印 3 / 3', h1bResult.stats.replace(/\n/g, ' | '));
  check(h1bResult.stats.includes('4 / 5'), 'H1b：结算页冻结完成任务 4 / 5', h1bResult.stats.replace(/\n/g, ' | '));
  check(h1bResult.heroClass.includes('is-stamp') && h1bResult.grade === '听印' && h1bResult.score === '3/3',
    'H1b：未完成 S3 hero 仍是听印 3/3（is-stamp）', { grade: h1bResult.grade, score: h1bResult.score });
  check(h1bResult.line === '这一局在这里结束。没走完也没关系 —— 换一局再来。', 'H1b：未完成 resultLine 为通用收束句', h1bResult.line);
  check(h1bResult.nextHidden === true, 'H1b：未完成 S3 无「下一关」');
  check(h1bResult.a11y.includes('听印 3 个') && h1bResult.a11y.includes('完成任务 4 个，共 5 个'), 'H1b：结算 a11y 与页面一致（3/3、4/5）', h1bResult.a11y);
  const h1bDbg = await debug();
  check(h1bDbg.west === 'voice', 'H1b：Esc 后 west 冻结在 voice（不推进 green/outro/record/done）', h1bDbg.west);
  check(h1bDbg.stamps.every((s) => s.got), 'H1b：Esc 后听印状态保留 3 / 3');

  const h1bAtResult = {
    ends: (await evOf('session:end')).length,
    done: (await evOf('task:done')).length,
    speak: (await evOf('speak')).length,
    starts: (await evOf('speak:started')).length
  };
  // 旧 bug：Esc 后 ~7s 起会叠出终章字幕（story.on）→ … → write_last_page → L_S3_RECORD；等 9s 看有没有
  let h1bStorySeen = false;
  for (let i = 0; i < 30; i++) { await sleep(300); if (await storyOn()) h1bStorySeen = true; }
  check(!h1bStorySeen, 'H1b：Esc 后 9s 内 #t6-story 从未出现（不叠终章）');
  check((await screen()) === 'result', 'H1b：9s 后仍在结算页', await screen());
  check((await evOf('session:end')).length === h1bAtResult.ends, 'H1b：9s 内无新的 session:end（不重复结算）');
  check((await evOf('task:done')).length === h1bAtResult.done, 'H1b：9s 内无新 TASK_DONE（无 write_last_page）');
  check(!(await doneIds()).includes('write_last_page'), 'H1b：无 write_last_page');
  check(!(await speakIds()).includes('L_S3_RECORD'), 'H1b：无 L_S3_RECORD');
  check((await evOf('speak')).length === h1bAtResult.speak, 'H1b：9s 内无新 SPEAK');
  check((await evOf('speak:started')).length === h1bAtResult.starts, 'H1b：9s 内无新 SPEAK_STARTED（无 L_S3_GREEN 等）');
  check(!(await startedIds()).includes('L_S3_WEST_GO'), 'H1b：9s 后仍无 L_S3_WEST_GO 的 speak:started');
  const h1bDbg2 = await debug();
  check(h1bDbg2.west === 'voice', 'H1b：9s 后 west 仍冻结在 voice', h1bDbg2.west);
  check(h1bDbg2.stamps.every((s) => s.got) && (await stampProgress()).done === 3, 'H1b：9s 后听印仍 3 / 3');
  const h1bResult2 = await resultDom();
  check(h1bResult2.stats === h1bResult.stats && h1bResult2.line === h1bResult.line, 'H1b：9s 后结算页统计/文案未被改');
  check(h1bResult2.a11y === h1bResult.a11y, 'H1b：9s 后 a11y-live 未被改（无「听印 3/3」追加播报）', h1bResult2.a11y);
  log('H1b ✓：三印后读西门 voice 中途真 Esc → 9s 无终章 / 无 write_last_page / 无 L_S3_RECORD / 结算页冻结');
  await shot('h1b-result-frozen');
}

/* ============================== 错误汇总 ============================== */
function assertNoErrors() {
  section('console / runtime / HTTP 错误检查');
  check(cdpEvents.consoleErrors.length === 0, 'console error = 0', cdpEvents.consoleErrors.slice(0, 10));
  check(cdpEvents.exceptions.length === 0, 'Runtime exception = 0', cdpEvents.exceptions.slice(0, 10));
  check(cdpEvents.httpErrors.length === 0, 'HTTP >= 400 = 0', cdpEvents.httpErrors.slice(0, 10));
  check(cdpEvents.logErrors.length === 0, 'Log error = 0', cdpEvents.logErrors.slice(0, 10));
  check(cdpEvents.failedRequests.length === 0, 'network loadingFailed（非取消）= 0', cdpEvents.failedRequests.slice(0, 10));
  if (cdpEvents.consoleWarnings.length) log(`console warnings（非错误，仅记录 ${cdpEvents.consoleWarnings.length} 条）: ${short(cdpEvents.consoleWarnings.slice(0, 12))}`);
}

/* ============================== 主流程 ============================== */
let initialBest = null;
let s1Best = null;

async function main() {
  await launch();
  await send('Page.navigate', { url: BASE });
  await waitForApp();
  await installRecorder();
  await assertStartPage();
  await shot('01-start');

  if (ONLY[0] === 's2') {
    section('仅 S2：直接打开 ?scene=scene2');
    await send('Page.navigate', { url: new URL('?scene=scene2', BASE).href });
    await waitForApp();
    await installRecorder();
    check((await sceneId()) === 'braille_reading_room', '直接入口 ?scene=scene2 → braille_reading_room', await sceneId());
  } else if (ONLY[0] === 's3') {
    section('仅 S3：开始页第三关链接直达 ?scene=scene3');
    await clickSel('#t6-level-3', 'level3 link');
    await waitNavigation('scene=scene3', '开始页第三关链接 → ?scene=scene3');
    check((await sceneId()) === 'sipailou_last_beat', '开始页第三关链接 → sipailou_last_beat', await sceneId());
  }

  if (ONLY.some((s) => REG_MODES.includes(s))) {
    // 回归专项（全新 profile）：先默认 / 的 S1 做 H2/M1；再新开 ?scene=scene3 做 H3 + H1b。
    //   --only=regress = h2 + h3h1b；--only=h2 / --only=h3h1b 可单跑调试。
    if (ONLY.includes('regress') || ONLY.includes('h2')) await scenarioH2();
    if (ONLY.includes('regress') || ONLY.includes('h3h1b')) {
      await send('Page.navigate', { url: new URL('?scene=scene3', BASE).href });
      await waitForApp();
      await installRecorder();
      await scenarioH3H1b();
    }
  } else {
    if (ONLY.includes('s1')) {
      await scenarioS1();
      s1Best = await evalJs("localStorage.getItem('blindbox.best.v1')");
    }

    if (ONLY.includes('s2')) {
      // 从 S1 进来时，上一场景（S1）已写完 best；仅 s2 时当前值可能为 null。
      const prevBest = ONLY.includes('s1') ? s1Best : null;
      const res = await scenarioS2({ expectPrevBest: prevBest });
      if (ONLY.includes('s3')) {
        await clickNextToS3();
        await scenarioS3({ bestBeforeS3: res.best });
      }
    } else if (ONLY.includes('s3')) {
      // 仅 s3（或 s1+s3 不经过 s2）：读当前 localStorage 的 best 作为「进关前值」
      const before = await evalJs("localStorage.getItem('blindbox.best.v1')");
      await scenarioS3({ bestBeforeS3: before });
    }
  }

  assertNoErrors();

  section('汇总');
  console.log(`通过检查：${checks} 项；失败：${failedChecks.length} 项`);
  const dur = ((Date.now() - T0) / 1000).toFixed(1);
  console.log(`总耗时：${dur}s；截图：${shotsDir}（${shotList.length} 张）`);
  if (failedChecks.length) console.log('失败项：\n' + failedChecks.map((x, i) => `  ${i + 1}. ${x}`).join('\n'));
  console.log('E2E RESULT: ' + (failedChecks.length ? 'FAIL' : 'PASS'));
  return { ok: failedChecks.length === 0, checks, failures: failedChecks, seconds: Number(dur), shots: shotList, voice: voiceReport, consoleWarnings: cdpEvents.consoleWarnings };
}

let finalSummary = null;
try {
  finalSummary = await main();
} catch (e) {
  console.error(`\nE2E 中断: ${e.stack || e.message}`);
  try {
    console.error(' 当前状态:', short(await evalJs(`(() => ({ url: location.href, screen: document.documentElement.dataset.t6Screen, storyOn: !!document.getElementById('t6-story')?.classList.contains('on'), debug: window.__sipailou ? window.__sipailou.debug() : null }))()`)));
    console.error(' voice:', short(await voiceState()));
    try {
      const evs = await getEv();
      console.error(' 最近事件:', short(evs.slice(-24).map((e) => [e.n, e.p && (e.p.lineId || e.p.taskId || e.p.name) || ''])));
    } catch (_) {}
  } catch (e2) { console.error(' 状态读取失败:', e2.message); }
  try { await shot('FAILED'); } catch (_) {}
  failedChecks.push('中断: ' + e.message);
} finally {
  try {
    console.log('\n错误汇总：', short({ consoleErrors: cdpEvents.consoleErrors, exceptions: cdpEvents.exceptions, httpErrors: cdpEvents.httpErrors, logErrors: cdpEvents.logErrors, failedRequests: cdpEvents.failedRequests }));
  } catch (_) {}
  try { await cleanup(); } catch (e) { console.error('cleanup error:', e.message); }
}
console.log(`\nE2E SUMMARY ${JSON.stringify({ checks, failed: failedChecks.length, voice: voiceReport, shots: shotList.length })}`);
process.exitCode = failedChecks.length ? 1 : 0;
