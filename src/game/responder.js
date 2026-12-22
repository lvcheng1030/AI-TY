/**
 * 语音指令的「回应层」
 *
 * 12 条指令里原本有 5 条是哑的：识别出来了，但没有任何代码接（玩家说了没反应）。
 * 这里把最后 5 条接上：
 *
 *   where_am_i  → S_WHERE_AM_I
 *   faster      → 步速倍率 +1 档，播 S_FASTER
 *   slower      → 步速倍率 −1 档，播 S_SLOWER
 *   repeat      → voice.repeatLast()（重播上一句）
 *   look_ahead  → 触发一次敲杖探测，再按距离档位播 S_CANE_HIT_NEAR / MID / FAR / CLEAR
 *
 * 只监听 EVENTS.INTENT，不抢别的模块的活（移动/读牌仍在 player.js / tasks.js）。
 */

import { bus, emit } from '../core/bus.js';
import { EVENTS, INTENTS, CANE_BANDS } from '../core/contracts.js';
import * as voice from '../speech/voice.js';
import * as player from '../world/player.js';
import * as scene from '../world/scene.js';

/** 5 档步速倍率，index = speedStep + 2 */
const SPEED_LEVELS = [0.7, 0.85, 1, 1.25, 1.5];

/** 第三关「我在哪」的 7 条方位台词（preloadVoice 用） */
export const S3_WHERE_IDS = Object.freeze([
  'S3_WHERE_GATE',
  'S3_WHERE_AVE',
  'S3_WHERE_HALL',
  'S3_WHERE_LANE',
  'S3_WHERE_PINE',
  'S3_WHERE_MEIAN',
  'S3_WHERE_WEST'
]);

let inited = false;
let speedStep = 0;
let awaitingAhead = false;
let clearAheadTimer = 0;

export function init() {
  if (inited) return;
  inited = true;

  bus.on(EVENTS.INTENT, onIntent);
  bus.on(EVENTS.CANE_PROBE, onProbe);
  bus.on(EVENTS.SESSION_START, reset);

  console.info('[responder] 指令回应层已接上：我在哪 / 走快点 / 走慢点 / 看看前面 / 再说一遍');
}

function reset() {
  speedStep = 0;
  player.setSpeedScale(1);
  awaitingAhead = false;
}

/**
 * 「我在哪」的台词 id。
 *
 * 第三关（四牌楼）的地图与第一关完全不同：第一关那句「车流在右边，说明你还在人行道上」
 * 在四牌楼是撒谎。S3 按玩家所在区域给 7 条方位台词；其他场景仍用 S_WHERE_AM_I。
 */
export function whereLine() {
  const cur = scene.getCurrent();
  if (!cur || cur.id !== 'sipailou_last_beat') return 'S_WHERE_AM_I';

  const p = player.getState();
  if (Math.hypot(p.x + 49, p.z + 56) <= 5.5) return 'S3_WHERE_WEST';
  if (Math.hypot(p.x + 40, p.z + 56) <= 5.0) return 'S3_WHERE_MEIAN';
  if (Math.hypot(p.x + 29.5, p.z + 56) <= 5.0) return 'S3_WHERE_PINE';
  if (p.x < -8 && p.z < -46) return 'S3_WHERE_LANE';
  if (p.z < -34 && Math.abs(p.x) < 9) return 'S3_WHERE_HALL';
  if (p.z < -8) return 'S3_WHERE_AVE';
  return 'S3_WHERE_GATE';
}

function onIntent(payload) {
  if (!payload || typeof payload.name !== 'string') return;
  // 与 player.js 同一条规矩：置信度不够的由 T4 负责追问，这里不抢答
  if (typeof payload.confidence === 'number' && payload.confidence < 0.85) return;

  switch (payload.name) {
    case INTENTS.WHERE_AM_I:
      voice.speak(whereLine(), { priority: voice.PRIORITY.HINT });
      break;

    case INTENTS.FASTER:
      if (speedStep < 2) speedStep += 1;
      player.setSpeedScale(SPEED_LEVELS[speedStep + 2]);
      voice.speak('S_FASTER', { priority: voice.PRIORITY.HINT });
      break;

    case INTENTS.SLOWER:
      if (speedStep > -2) speedStep -= 1;
      player.setSpeedScale(SPEED_LEVELS[speedStep + 2]);
      voice.speak('S_SLOWER', { priority: voice.PRIORITY.HINT });
      break;

    case INTENTS.REPEAT:
      voice.repeatLast();
      break;

    case INTENTS.LOOK_AHEAD: {
      awaitingAhead = true;
      const s = player.getState();
      emit(EVENTS.CANE_REQUEST, { x: s.x, z: s.z, heading: s.heading });
      clearTimeout(clearAheadTimer);
      clearAheadTimer = setTimeout(() => { awaitingAhead = false; }, 500);
      break;
    }

    default:
      break;
  }
}

/** 「看看前面」的敲杖结果 → 按距离档位播报 */
function onProbe(p) {
  if (!awaitingAhead) return;
  awaitingAhead = false;
  clearTimeout(clearAheadTimer);
  if (!p) return;

  if (!p.hit) {
    voice.speak('S_CANE_CLEAR', { priority: voice.PRIORITY.HINT });
    return;
  }

  const line =
    p.band === CANE_BANDS.NEAR ? 'S_CANE_HIT_NEAR' :
    p.band === CANE_BANDS.MID ? 'S_CANE_HIT_MID' :
    'S_CANE_HIT_FAR';

  voice.speak(line, { priority: voice.PRIORITY.HINT });
}

export function debugState() {
  return { speedStep, speedScale: player.getSpeedScale(), awaitingAhead };
}

export default { init, debugState, whereLine, S3_WHERE_IDS };
