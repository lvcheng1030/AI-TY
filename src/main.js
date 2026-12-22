/**
 * 装配入口。
 *
 * 职责边界（重要）：
 *   本文件【只做接线】，不实现业务逻辑。
 *   所有功能都在各自的模块里，由各任务负责人填充（见 docs/tasks.md）。
 *
 * T0 阶段的目标只有三个：
 *   1. 所有模块都能被 import 且不报错
 *   2. 循环能跑起来
 *   3. 控制台能打出 ready
 */

import { bus, emit } from './core/bus.js';
import { createLoop } from './core/loop.js';
import * as perf from './core/perf.js';
import { EVENTS, INTENTS, SURFACES, CONFIDENCE } from './core/contracts.js';

// —— T1 空间音频 ——
import * as audio from './audio/engine.js';
import * as probe from './audio/probe.js';
// —— T2 移动 / 碰撞 / 场景 ——
import * as player from './world/player.js';
import * as scene from './world/scene.js';
import * as collision from './world/collision.js';
// —— T4 语音识别与意图 ——
import * as asr from './speech/asr.js';
import * as nlu from './nlu/intents.js';
import * as input from './ui/input.js';
// —— T5 台词播放 ——
import * as voice from './speech/voice.js';
// —— T6 界面与无障碍 ——
import * as screens from './ui/screens.js';
import * as a11y from './ui/a11y.js';
import * as sonar from './ui/sonar.js';
import * as minimap from './ui/minimap.js';
// —— T7 任务与单局 ——
import * as tasks from './game/tasks.js';
import * as session from './game/session.js';
import * as weather from './game/weather.js';
// —— 随机车辆事件 ——
import * as traffic from './world/traffic.js';
// —— 阅览室里的翻书 / 写字声 ——
import * as readingRoom from './world/readingRoom.js';
// —— 隐藏剧情 ——
import * as horror from './game/horror.js';
// —— 盲文关卡 ——
import * as braille from './game/braille.js';
// —— 第三关听点（四牌楼：三枚听印 + 西门终章门控）——
import * as listening from './game/listening.js';
// —— 盲文对照表（H 键；主关卡盲文告示牌答题时自己对照用）——
import * as brailleChart from './ui/braille-chart.js';
// —— 主关卡告示牌：盲文点阵 + 3 选 1 答题 ——
import * as brailleSigns from './game/braille-signs.js';
// —— E 键「触摸」：附近有牌就读牌，否则摸最近的障碍物并播报触感 ——
import * as touch from './game/touch.js';
// —— 语音指令回应层（5 条原先是哑的指令）——
import * as responder from './game/responder.js';
// —— 321 剧情字幕 ——
import * as story from './ui/story.js';
// —— 双模态环境声音显示 ——
import * as sounds from './audio/soundEvents.js';
import * as soundHud from './ui/soundHud.js';
// —— 双模态声音辅助显示 v2（YAML 配置驱动；默认启用，?sound=legacy 切回旧版）——
import { mountSoundDisplay } from './sound/mount-sound-display.js';

/**
 * 双模态辅助显示层选择（两套共用事件源，但只初始化其中一套，避免重复 HUD）：
 *   - 默认 v2：本项目的 YAML 配置驱动实现（Alt+1/2/3/4，带单元测试）
 *   - ?sound=legacy：队友的 src/ui/soundHud.js（V/B/N/M，原有实现）
 *
 * 两套互不干扰；legacy 的代码保留，随时可以切回去对比。
 */
const USE_SOUND_V2 = (() => {
  try {
    return new URLSearchParams(location.search).get('sound') !== 'legacy';
  } catch (_) {
    return true;
  }
})();

/** 全局上下文，方便调试时在控制台查看 */
export const ctx = {
  loop: null,
  scene: null,
  ready: false
};

function boot() {
  console.info('[main] 启动装配…');

  // 0) 性能采样（FPS/慢帧/longtask/heap）+ 弱机自动降级；?perf=1 显示左下角小浮层。
  try {
    const perfOverlay = typeof location !== 'undefined' && /[?&]perf=1\b/.test(location.search);
    perf.init({ overlay: !!perfOverlay });
  } catch (_) {}

  // 1) 无障碍最先：后面所有模块都可能要播报或切换屏幕
  a11y.init();

  // 1.1) 321 剧情字幕：点击推进，剧情期间吃掉键盘。
  //      必须放在 screens.init() 之前：它的 window 捕获监听先注册，
  //      剧情中按 Esc 就不会落到 screens 的「全局 Esc = 提前结算」上
  //      （screens 里另有 story.isActive() 守卫，两层保险）。
  story.init();

  // 1.2) 界面与键盘闸门
  screens.init();

  // 1.5) 敲杖声波：敲一下才荡开一圈光，命中的东西浮出一小段轮廓。
  //      刻意做得很淡 —— 这是给旁观者看的回显，不是给玩家用的雷达。
  sonar.init();

  // 随机听觉环境：每局开场随机 晴 / 雾 / 雨 / 风（只改显像范围与叠加声层）
  weather.init();

  // 1.6) 左上角小地图：只画朝向与最近 5 米走过的轨迹，免费不消耗注意力。
  //      刻意不画障碍和告示牌 —— 那些信息仍然只能靠敲杖听到。
  minimap.init();

  // 2) 单局与任务状态
  session.init();
  tasks.init();

  // 2.5) 随机车辆：右侧马路上偶尔会有车开过去
  traffic.init();

  // 2.55) 阅览室环境声：隔一会儿从屋里某个位置传来翻书 / 写字声
  readingRoom.init();

  // 2.6) 隐藏剧情：在路灯附近敲杖会听到西边草地里异常的声音
  horror.init();

  // 2.65) 盲文对照表（H 键开关）：必须在 braille / brailleSigns 之前注册 keydown，
  //       这样对照表打开时按键先被它截住，不会在浮层下面误答题或误触 E 键面板。
  brailleChart.init();

  // 2.7) 盲文关卡（场景带 braille 字段时生效）
  braille.init();

  // 2.71) 主关卡告示牌盲文答题（sign 带 braille 字段时生效；与 321 关的 E 键面板互不干扰）
  brailleSigns.init();

  // 2.72) E 键「触摸」：必须在 brailleChart / braille / brailleSigns 之后注册，
  //       它们的捕获监听先拿到 E；scene2 的 E 仍归 braille.js，本模块只服务主关卡。
  //       附近有告示牌 → 走读牌；否则摸最近的障碍物并播报触感。
  touch.init();

  // 2.73) 第三关听点（场景带 listening 字段时生效；S1/S2/隐藏关自动休眠）
  //       三听点 + 西门终章门控在 listening.js 里，这里只做接线。
  listening.init();

  // 2.75) 语音指令回应层：接上「我在哪 / 走快点 / 走慢点 / 看看前面 / 再说一遍」
  responder.init();

  // 2.76) 任何切图（初次载入、隐藏关进入/返回）后刷新碰撞体。
  //       隐藏关的 bug：horror.enter()/reset() 只 scene.load + emit，而
  //       collision.loadObstacles 原本只在 player.init()（有 inited 守卫）里调一次，
  //       于是隐藏关仍沿用场景 1 的 bikes 障碍。订阅 SCENE_LOADED 一并修掉。
  //       顺带：若音频早于场景解锁，这里补一次台词预载（见 preloadVoice 的注释）。
  bus.on(EVENTS.SCENE_LOADED, () => {
    const c = scene.getCurrent();
    collision.loadObstacles(c ? c.obstacles : []);
    if (audio.isReady()) preloadVoice();
  });

  // 2.8) 双模态环境声音显示（默认 v2，?sound=legacy 用旧版；各自开关：
  //      v2 Alt+1/2/3/4，legacy V/B/N/M）
  //      仅 legacy 模式初始化 soundHud 与事件接线；v2 由 mountSoundDisplay()
  //      里的适配器消费同一批声音事件。两套 HUD 不会同时出现。
  if (!USE_SOUND_V2) {
    soundHud.init();

    // 声音事件源：脚步（engine 发） / 喇叭（traffic 发） / 盲杖（CANE_PROBE）
    bus.on('sound:footstep', (p) => {
      try { sounds.footstepEvent(player.getState(), p && p.surface); } catch (_) {}
    });
    bus.on('sound:horn', (p) => {
      try { sounds.hornEvent(player.getState(), p || {}); } catch (_) {}
    });
    bus.on(EVENTS.CANE_PROBE, () => {
      try { sounds.caneEvent(player.getState()); } catch (_) {}
    });
  }

  // 撞到人：把人推回人行道，再播一句提示。
  // 不做扣血/结束——这一杖只是难听，不是失败。
  bus.on('traffic:hit', () => {
    if (horror.isActive()) return;   // 隐藏关卡里不再有"被车撞了推回去"
    const p = player.getState();
    player.teleport(Math.min(3.4, Math.max(3.0, p.x - 3.0)), p.z, p.heading);
    voice.speak('S_BLOCKED', { priority: voice.PRIORITY.URGENT });
  });

  // 3) 台词模块（只做准备，不创建 AudioContext）
  voice.init();

  // 4) 语音识别：不支持也不影响启动，只是走降级通道
  const asrState = asr.init();
  if (!asrState || asrState.ok !== true) {
    emit(EVENTS.DEGRADE_ON, { reason: asrState?.reason || 'unsupported' });
  }

  // 4.5) 输入通道接线：把语音/按钮/打字三种入口统一到 input.submit()。
  //      这是 T4 交付后必须补的一环 —— asr.handleText() 原本无人调用，
  //      三态里的「回述确认」与「拒答」也没有代码消费。
  input.init();

  // 4.6) 把 ASSIST 事件接到播报上。
  //
  //      这是一条断掉的链路：player.js 在偏离盲道 / 撞到东西时发 ASSIST
  //      并带上要念的 lineId，但 session.js 与 screens.js 只拿它做计数，
  //      【没有任何代码真的去播那句台词】—— 所以提示从来没响过。
  //
  //      放在 main.js 而不是 voice.js，是因为这属于"模块之间接线"，
  //      语音模块只需要管好自己的播放队列。
  bus.on(EVENTS.ASSIST, (p) => {
    if (!p || !p.lineId) return;
    // 隐藏关卡里不再念「你偏离了盲道」这类普通提示
    if (horror.isActive()) return;

    // 撞到东西、偏离盲道这类是【当下必须知道】的事实：
    // 用 URGENT 立刻打断正在说的话，否则会被开场旁白压到后面，
    // 等玩家听到时人早就撞完了，提示就失去意义。
    // 其余提示用 HINT，只排队、不硬切。
    const urgent = p.reason === 'obstacle' || p.reason === 'deviation';
    voice.speak(p.lineId, {
      priority: urgent ? voice.PRIORITY.URGENT : voice.PRIORITY.HINT
    });
  });

  // 5) 音频解锁：浏览器禁止无用户手势出声，所以挂一次性监听。
  //    必须在载入场景【之前】把探测函数注入好，否则第一次敲杖会落空。
  audio.setProbeFunction(probe.probeCone);
  armAudioUnlock();

  // 6) 载入场景，然后初始化玩家。
  //    顺序不能反：player.init() 要读场景起点与障碍物。
  //    场景文件由 T3 提供；还没有时保持 null，游戏仍能启动（只是没有关卡）。
  loadScene().then((loaded) => {
    if (loaded) {
      player.init();
      const s = scene.getCurrent();
      console.info('[main] 场景就绪，可操作', {
        起点: s?.start,
        障碍物数: s?.obstacles.length,
        告示牌数: s?.signs.length,
        任务数: s?.tasks.length
      });

      // 环境声：此时音频可能还没解锁，交给 startAmbienceWhenPossible() 决定时机
      ambienceEmitters = s?.emitters || [];
      startAmbienceWhenPossible();
    } else {
      console.info('[main] 尚无场景数据（content/scene1.json），' +
                   '移动与音频模块不会启动。这是 T3 尚未交付时的正常状态。');
    }

    startLoop();
  });

  // 7) 双模态声音辅助显示 v2：默认启用；?sound=legacy 时走 legacy。
  //    与听觉主流程解耦，读配置失败也只是没有辅助层，不影响游戏启动。
  //    默认全部关闭，Alt+1/2/3/4 打开字幕/声纹/振动/提示音。
  if (USE_SOUND_V2) {
    mountSoundDisplay({
      onEvent: (event) => emit(EVENTS.SOUND_EVENT, event)
    }).then((handle) => {
      ctx.soundDisplay = handle;
      if (typeof window !== 'undefined') window.__soundDisplay = handle;
      // 把 v2 的事件总线交给阅览室，翻书/写字也能进入默认声层的字幕与声纹
      if (handle && handle.soundBus) readingRoom.setSoundBus(handle.soundBus);
      console.info('[main] 声音辅助显示 v2 已就绪（默认关闭，Alt+1 字幕 / Alt+2 声纹）');
    }).catch((err) => {
      console.warn('[main] 声音辅助显示 v2 不可用（不影响游戏）：', err && err.message);
    });
  }
}

/**
 * 环境声的启动条件有两个：音频已解锁、场景已载入。两者谁先完成都可能，
 * 所以统一走这个函数，谁后到谁触发。
 *
 * 以前只在解锁回调里建一次：如果那一刻场景还没载入完，pendingAmbience 是空数组，
 * 环境声永远不会有 —— 玩家听到的是"没有车流"，而车流是这个场景唯一的方向参照。
 */
let ambienceEmitters = [];
let ambienceStarted = false;

function startAmbienceWhenPossible() {
  if (ambienceStarted || ambienceEmitters.length === 0) return;
  if (!audio.isReady()) return;

  ambienceStarted = true;
  const emitters = ambienceEmitters;

  // 等素材加载完再建。见 engine.whenMaterialsReady()：
  // 不等的话每个声源都会退化成 220Hz 合成嗡鸣（听起来像"没声音"）。
  audio.whenMaterialsReady().then(() => {
    const amb = audio.playAmbience(emitters);
    console.info(`[main] 已建立环境声源 ${amb.created} 个` +
                 (amb.missing.length ? `（缺失素材：${amb.missing.join(', ')}）` : ''));
  });
}

/**
 * 挂一次性监听，在首次用户交互时解锁音频。
 *
 * 用三个事件是因为不同浏览器的"可信手势"定义不同：
 * 桌面多为 click / keydown，移动端可能是 touchstart。
 * once + 手动清理，确保只解锁一次。
 */
function armAudioUnlock() {
  const unlock = () => {
    const r = audio.init();
    if (r && r.ok) {
      console.info('[main] 音频已解锁', { sampleRate: r.sampleRate, state: r.state });

      // 把 AudioContext 交给台词模块复用。
      // 不能让它自己再建一个：浏览器限制同时存在的 context 数量，
      // 且多个 context 的声音无法统一混合。
      voice.attachContext(audio.getContext());
      preloadVoice();

      startAmbienceWhenPossible();
    } else {
      console.warn('[main] 音频解锁失败：', r && r.reason);
    }
    cleanup();
  };

  const cleanup = () => {
    for (const evt of EVENTS_TO_UNLOCK) window.removeEventListener(evt, unlock);
  };

  for (const evt of EVENTS_TO_UNLOCK) {
    window.addEventListener(evt, unlock, { once: false, passive: true });
  }
}

const EVENTS_TO_UNLOCK = ['pointerdown', 'keydown', 'touchstart'];

/**
 * 预加载本次要用到的台词。
 *
 * id 来源都必须覆盖：
 *   1. 场景数据里引用的（signs[].line、tasks[].line）
 *   2. 系统提示（偏离、碰撞、敲杖反馈、降级提示）
 *   3. 第三关听点（listening.voiceLineIds）与 S3 的 7 条方位台词
 *   4. 本关剧情 intro/outro 的逐句人声（story.voiceLineIds）
 *
 * 只加载用得到的，而不是把 assets/voice 全部拉下来 ——
 * 场景变多后全量加载会拖慢启动。
 *
 * 调用时机：音频解锁时（audio.init 成功）与 SCENE_LOADED 时（若音频已就绪）。
 * 两者谁先到都可能：只有解锁时场景还没载入 → 先载系统句，SCENE_LOADED 再补一次全量。
 */
async function preloadVoice() {
  const ids = new Set([
    // 系统提示（代码里直接引用的固定 id）
    'S_DEVIATION', 'S_BLOCKED', 'S_CANE_CLEAR',
    'S_CANE_HIT_NEAR', 'S_CANE_HIT_MID', 'S_CANE_HIT_FAR',
    'S_ASK_AGAIN', 'S_NO_UNDERSTAND', 'S_TOO_NOISY',
    'S_NO_SIGN', 'S_WHERE_AM_I', 'S_STOP', 'S_FASTER', 'S_SLOWER',
    'S_END'
  ]);
  const s = scene.getCurrent();
  if (s) {
    for (const sign of s.signs) if (sign.line) ids.add(sign.line);
    for (const task of s.tasks) if (task.line) ids.add(task.line);

    // 第三关听点引用的全部台词（听点牌文、zone/done/retry/缺章/录音/禁敲…）
    for (const id of listening.voiceLineIds()) ids.add(id);

    // 「我在哪」在第三关按区域换 7 条 S3_WHERE_*（responder.whereLine）
    for (const id of responder.S3_WHERE_IDS || []) ids.add(id);

    // 本关剧情（intro + outro）逐句人声：story3 的 L_S3_GREEN / L_S3_OUT_* 不在
    // listening.voiceLineIds() 里，必须从这里进预载（fetch 失败时返回 []，不抛）。
    try {
      for (const id of await story.voiceLineIds(s.id)) ids.add(id);
    } catch (_) {}
  }

  // E 键「触摸」的 7 条预渲染台词（S_TOUCH_*）：和系统提示一起预载，
  // 这样第一个触摸就能直接用统一音色起播，不用等 mp3 现加载。
  for (const id of touch.TOUCH_LINE_IDS) ids.add(id);

  const r = await voice.preload(Array.from(ids));
  console.info(`[main] 台词已加载 ${r.loaded.length} 条` +
               (r.missing.length ? `，缺失 ${r.missing.length} 条：${r.missing.join(', ')}` : ''));
  ctx.voiceReady = r.missing.length === 0;
}

/**
 * 载入 content/scene1.json。
 *
 * 用 fetch 而不是 import：场景是【数据】不是代码，
 * 这样 T3 改 JSON 不需要碰任何 .js 文件（符合文件归属约定）。
 */
async function loadScene() {
  try {
    // 选关：?scene=scene2 → content/scene2.json；缺省 scene1
    let file = './content/scene1.json';
    try {
      const q = new URLSearchParams(location.search).get('scene');
      if (q && /^[a-z0-9_-]+$/i.test(q)) file = `./content/${q}.json`;
    } catch (_) {}

    const res = await fetch(file, { cache: 'no-cache' });
    if (!res.ok) return false;
    const json = await res.json();
    const parsed = scene.load(json);
    if (!parsed) return false;
    ctx.scene = parsed;
    emit(EVENTS.SCENE_LOADED, { sceneId: parsed.id, title: parsed.title });
    return true;
  } catch (err) {
    console.warn('[main] 载入场景失败：', err.message);
    return false;
  }
}

let ambienceSampleTimer = 0;

/** 双模态声音显示的「环境声源」：靠近的 emitters 每 1.2 秒发一条 SoundEvent */
function sampleAmbientSounds(p) {
  const cur = scene.getCurrent();
  if (!cur || !cur.emitters) return;
  for (const e of cur.emitters) {
    if (!Array.isArray(e.pos)) continue;
    const d = Math.hypot(e.pos[0] - p.x, e.pos[1] - p.z);
    if (d > 14) continue;
    try { sounds.emitterEvent(p, e); } catch (_) {}
  }
}

function startLoop() {
  // 循环：把「移动」「音频听者」「脚步节拍」绑在同一个 tick 上。
  //
  // 为什么必须同一个 tick：听者位置落后于玩家位置哪怕一帧，
  // 声像就会偏；而脚步声如果用自己的计时器，会与移动速度脱节，
  // 玩家就会听到"没在走却有脚步声"。
  //
  // 关于脚步声的速度来源（这里曾出过一个 bug，两边同时修，合并时统一）：
  //   速度由 player.js 自己算好、随 PLAYER_MOVED 事件带出，
  //   engine.js 订阅该事件并调 setSpeed()。本函数不需要再做任何事。
  //
  //   为什么不用"在这里记录上一帧位置、反推速度"：
  //     1. teleport 会让反推值变成几十上百，脚步瞬间失控；
  //     2. player.js 知道确切的 dt 与碰撞修正后的真实位移，
  //        反推只能拿到帧间差值，撞墙时会误判成"还在走"；
  //     3. main.js 的定位是"只做接线"，业务计算不该放这里。
  ctx.loop = createLoop({
    fps: 60,
    onTick: (dt) => {
      player.update(dt);

      const p = player.getState();
      audio.setListener({ x: p.x, z: p.z, heading: p.heading });

      // 盲道声纹的方向每帧对齐盲道走向：玩家转身时不必等下一步脚步声。
      sounds.refreshBlindDirections(p);

      // 随机车辆：推进位置、更新定位声源、必要时按喇叭/判定撞人
      // 隐藏关卡进行中不再刷车
      if (!horror.isActive()) traffic.update(dt, p);

      // 隐藏剧情：触发 / 失真音乐 / 撞车 / 逃跑
      horror.update(dt, p);

      // 盲文关卡：靠近盲文牌/门禁的提示与交互
      braille.update(dt, p);

      // 第三关听点：三枚听印的计时/门控 + 西门终章（只读 update 的 clock，不用定时器）
      listening.update(dt, p);

      // 阅览室环境声：翻书、写字
      readingRoom.update(dt, p);

      // legacy 双模态声音显示：环境声源周期性采样（同学 / 车流 / 风 / 铃）
      // v2 的环境声由 sound-event-adapter 在 PLAYER_MOVED 上自己采样
      if (!USE_SOUND_V2) {
        ambienceSampleTimer += dt;
        if (ambienceSampleTimer >= 1.2) {
          ambienceSampleTimer = 0;
          sampleAmbientSounds(p);
        }
      }

      // 路面也每帧同步一次，而不是只依赖 surface:changed 事件。
      //
      // 原因：player.init() 在音频解锁之前就跑了（解锁要等用户手势），
      // 那次 surface:changed 事件没有任何订阅者，引擎于是停在默认的
      // concrete —— 玩家明明站在盲道上，听到的却是水泥脚步。
      //
      // setSurface() 内部有"相同就返回"的短路，所以每帧调用没有开销，
      // 却能让"声音里的路面"永远跟"实际路面"一致。
      audio.setSurface(p.surface);

      audio.updateFootsteps(dt);
    }
  });
  ctx.loop.start();

  ctx.ready = true;
  console.info('[main] ready', {
    意图数: Object.values(INTENTS).length,
    路面类型: Object.values(SURFACES).length,
    置信阈值: CONFIDENCE
  });

  // 启动确认：循环是否真的在推进。
  // 只看 loop.running 不够 —— 它只表示"已请求启动"，
  // 而 rAF 在后台标签页、无头模式、或用户切走窗口时都不触发。
  setTimeout(() => {
    const stepped = ctx.loop.ticks;
    const expected = 60;
    if (stepped === 0) {
      console.warn('[main] 循环未推进：rAF 可能被挂起（后台标签页、无头模式，或窗口不可见）。' +
                   '逻辑本身没问题，可用 loop.tick(dt) 手动驱动来测试。');
    } else if (stepped < expected * 0.5) {
      // 无头模式与 virtual-time 下会走到这里：虚拟时钟推进但 rAF 只触发很少几次。
      console.info(`[main] 循环步进 ${stepped} 次（1 秒内预期约 ${expected} 次）。` +
                   '若在无头/虚拟时间环境下运行，这是正常的；' +
                   '若在真实浏览器里出现，说明有长任务阻塞了主线程。');
    } else {
      console.info(`[main] 循环正常：1 秒内步进 ${stepped} 次（预期约 ${expected}）`);
    }
  }, 1000);
}

// 事件契约的自检：把关键事件打出来，方便各模块接入时确认是否收到。
// 这是 T0 的验收要求之一 —— 控制台要能看到循环在跑。
if (typeof window !== 'undefined') {
  window.__ctx = ctx;
  window.__bus = bus;

  // 输入通道的调试入口：现场排查语音问题时要能直接喂一句话
  // 例如：__input.submit('向左走')  —— 不必真的对着麦克风说
  window.__input = input;
  window.__asr = asr;
  window.__nlu = nlu;

  // 调试用：把几个关键事件镜像到控制台（正式版可以关掉）
  const TRACE = [
    EVENTS.SCENE_LOADED,
    EVENTS.SURFACE_CHANGED,
    EVENTS.CANE_PROBE,
    EVENTS.INTENT,
    EVENTS.TASK_DONE,
    EVENTS.DEGRADE_ON
  ];
  for (const evt of TRACE) {
    bus.on(evt, (payload) => console.debug(`[event] ${evt}`, payload));
  }
}

// DOM 就绪后启动
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
