/**
 * 盲文阅览室的环境小事件：翻书声、写字声
 *
 * 阅览室在图书馆里，不该听见马路上的车。
 * 这里在游戏开始后，隔几秒从房间某个位置随机传来一次翻书或写字声，
 * 用 HRTF 定位 —— 玩家可以靠它确认「这屋里还有别人」，但不会看到人。
 *
 * 声音本身在 src/audio/materials.js 里现场合成（page_turn_a/b、writing_a/b），
 * 不增加素材文件；双模态 HUD 开着时也会收到一条对应字幕/声纹。
 */

import { bus } from '../core/bus.js';
import { EVENTS } from '../core/contracts.js';
import * as scene from './scene.js';
import * as audio from '../audio/engine.js';
import * as sounds from '../audio/soundEvents.js';
import * as story from '../ui/story.js';

const SCENE_ID = 'braille_reading_room';

// 房间里的两个位置（x,z）：左右两侧书架边。
// 不要求精确落在某个模型上 —— 只要听起来「从那边传来」就够了。
// 只留翻书声：L_S2_IN_05 听见的是翻书，S2 outro 也把「刚才的翻书声」归到磁带上。
const SPOTS = [
  { audio: 'page_turn_a', pos: [2.5, -5.3], gain: 0.62 },
  { audio: 'page_turn_b', pos: [-2.6, -10.8], gain: 0.56 }
];

const FIRST_MIN = 3.5;   // 进场后多久传来第一声（秒）
const FIRST_MAX = 7.5;
const GAP_MIN = 5.0;     // 之后每两声之间的间隔（秒）
const GAP_MAX = 11.0;

let inited = false;
let armed = false;
let clock = 0;
let nextAt = FIRST_MIN;
let lastSpot = null;
let live = [];
/** v2 双模态声层的 SoundEventBus（默认声层；由 main 在挂载后注入） */
let v2Bus = null;

const stats = { played: 0, last: null };

/* ------------------------- 生命周期 ------------------------- */

export function init() {
  if (inited) return;
  inited = true;

  bus.on(EVENTS.SCENE_LOADED, disarm);
  bus.on(EVENTS.SESSION_START, arm);
  bus.on(EVENTS.SESSION_END, disarm);

  disarm();

  if (typeof window !== 'undefined') window.__readingRoomDebug = debugState;
}

function arm() {
  disarm();
  armed = true;
  clock = 0;
  nextAt = FIRST_MIN + Math.random() * (FIRST_MAX - FIRST_MIN);
}

function disarm() {
  armed = false;
  for (const it of live) {
    clearTimeout(it.timer);
    try { audio.stopSource(it.id); } catch (_) {}
  }
  live = [];
}

/* ------------------------- 每帧 ------------------------- */

export function update(dt, p) {
  if (!armed) return;

  const cur = scene.getCurrent();
  if (!cur || cur.id !== SCENE_ID) return;
  if (!audio.isReady()) return;
  // 开场字幕/outro 期间不盖环境小事件；门开后 braille.js 会 quiet()。
  let storyOn = false;
  try { storyOn = story.isActive() === true; } catch (_) {}
  if (storyOn) return;

  clock += dt;
  if (clock < nextAt) return;

  clock = 0;
  nextAt = GAP_MIN + Math.random() * (GAP_MAX - GAP_MIN);
  playOne(p);
}

function playOne(p) {
  if (!SPOTS.length) return;

  // 尽量不连着两次响在同一个位置
  let pick = SPOTS[Math.floor(Math.random() * SPOTS.length)];
  if (SPOTS.length > 1) {
    let guard = 0;
    while (pick === lastSpot && guard++ < 3) {
      pick = SPOTS[Math.floor(Math.random() * SPOTS.length)];
    }
  }
  lastSpot = pick;

  const id = audio.createSource({
    pos: { x: pick.pos[0], z: pick.pos[1] },
    audio: pick.audio,
    loop: false,
    gain: pick.gain
  });
  if (!id) return;

  // 一次性声音：等它自然播完后，从引擎的声源表里移除
  const timer = setTimeout(() => {
    live = live.filter((x) => x.id !== id);
    try { audio.stopSource(id); } catch (_) {}
  }, 3200);
  live.push({ id, timer });

  // legacy 双模态声音显示（若开着）也记一条
  let legacyEvent = null;
  try {
    legacyEvent = sounds.emitterEvent(p, { audio: pick.audio, pos: pick.pos, gain: pick.gain });
  } catch (_) {}

  // 默认的 v2 声层（?sound=legacy 时 v2Bus 为 null，不会重复）
  if (v2Bus) {
    const isPage = pick.audio.startsWith('page_turn');
    try {
      v2Bus.publish({
        category: isPage ? 'page_turn' : 'writing',
        subCategory: isPage ? 'page' : 'writing',
        sourceName: '阅览室',
        actionText: isPage ? '翻书声' : '写字声',
        directionAngle: legacyEvent ? legacyEvent.directionAngle : 0,
        distance: legacyEvent ? legacyEvent.distance : 8,
        intensity: legacyEvent ? legacyEvent.intensity : 0.35,
        confidence: legacyEvent ? legacyEvent.confidence : 0.8,
        sourcePosition: { x: pick.pos[0], z: pick.pos[1] }
      });
    } catch (_) {}
  }

  stats.played += 1;
  stats.last = { audio: pick.audio, pos: pick.pos, at: Date.now() };
}

/* ------------------------- 调试 ------------------------- */

/**
 * 把 v2 双模态声层的 SoundEventBus 注入进来（默认声层）。
 * legacy 模式不调用，翻书/写字仍由上面的 legacy 通道接收。
 */
export function setSoundBus(bus) {
  v2Bus = bus || null;
}

/** 门解成功后立即静音：屋里没有人，翻书声只是刚才录在磁带里的那一段。 */
export function quiet() {
  disarm();
}

export function debugState() {
  const cur = scene.getCurrent();
  return {
    armed,
    sceneId: cur ? cur.id : null,
    clock,
    nextAt,
    live: live.length,
    played: stats.played,
    last: stats.last
  };
}

export default { init, update, setSoundBus, quiet, debugState };
