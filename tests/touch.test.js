/**
 * E 键「触摸」—— 纯 Node 测试（不依赖 DOM）
 *
 * 运行：node --test tests/touch.test.js
 *
 * 覆盖：
 *   - distanceToRect：矩形内 = 0、外沿 / 对角 / 1.8m 边界 / 脏数据
 *   - pickTouchTarget：告示牌优先、最近告示牌、障碍物、1.8m 半径、
 *     朝向偏好（前方 ±90° 优先 / 0.9m 内忽略朝向 / 无前方候选时退回最近）、
 *     scene2（braille 数据）不归触摸管、无目标、脏入参
 *   - describeObstacle：五件障碍各有专属文案；h_* / 未知 / null / 原型链键走通用句
 *   - lineIdForObstacle / OBSTACLE_LINE_IDS：文案与 S_TOUCH_* 预渲染台词的映射
 *   - content/lines.csv 的 7 条 S_TOUCH_* 文本与文案一致，assets/voice 的 mp3 存在
 *   - 真实场景数据：scene1 的 3 块牌与 5 个障碍物都能从合理位置摸到；scene_horror 走通用句
 *   - isWithinDebounce：400ms 去抖与 1.2s「没摸到」冷却的边界
 *   - Node 下 init() 安全返回、debugState() 可读
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import * as scene from '../src/world/scene.js';
import {
  distanceToRect,
  pickTouchTarget,
  describeObstacle,
  lineIdForObstacle,
  isWithinDebounce,
  OBSTACLE_DESCRIPTIONS,
  OBSTACLE_LINE_IDS,
  GENERIC_OBSTACLE_DESCRIPTION,
  GENERIC_TOUCH_LINE_ID,
  NOTHING_TOUCH_DESCRIPTION,
  NOTHING_TOUCH_LINE_ID,
  TOUCH_LINE_IDS,
  SIGN_RADIUS,
  TOUCH_RADIUS,
  CLOSE_IGNORE_HEADING,
  DEBOUNCE_MS,
  EMPTY_COOLDOWN_MS,
  TOAST_MS
} from '../src/game/touch.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const readJson = (name) => JSON.parse(readFileSync(resolve(HERE, `../content/${name}`), 'utf8'));

const scene1Json = readJson('scene1.json');
const scene2Json = readJson('scene2.json');
const horrorJson = readJson('scene_horror.json');

/** 渲染用的近似比较（浮点距离） */
function near(actual, expected, eps = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= eps, `期望 ${expected}，实际 ${actual}`);
}

/* ------------------------- distanceToRect ------------------------- */

test('distanceToRect：矩形内 / 边上为 0，外沿按最短距离算', () => {
  const bikes = [-1.3, -7.45, 2.6, 1.1]; // x∈[-1.3,1.3], z∈[-7.45,-6.35]

  assert.equal(distanceToRect(0, -7.0, bikes), 0, '矩形内 → 0');
  assert.equal(distanceToRect(-1.3, -6.35, bikes), 0, '角上 → 0');
  assert.equal(distanceToRect(1.3, -7.45, bikes), 0, '另一角上 → 0');

  near(distanceToRect(0, -5.2, bikes), 1.15, 1e-9);       // 正北侧，只差 z
  near(distanceToRect(-2.3, -7.0, bikes), 1.0, 1e-9);     // 西侧，只差 x
  near(distanceToRect(3.0, -5.0, bikes), Math.hypot(1.7, 1.35), 1e-9); // 东北角，斜着
  near(distanceToRect(0, -8.5, bikes), 1.05, 1e-9);       // 南侧
});

test('distanceToRect：1.8m 边界与脏数据（Infinity）', () => {
  // rect = [x, z, w, h]，z 范围是 [z, z+h]；正北侧外沿在 z+h。
  const exact = [-0.2, -2.2, 0.4, 0.4]; // z∈[-2.2,-1.8] → 玩家 (0,0) 到外沿 1.8m
  near(distanceToRect(0, 0, exact), 1.8);

  const beyond = [-0.2, -2.21, 0.4, 0.4]; // z∈[-2.21,-1.81] → 1.81m
  near(distanceToRect(0, 0, beyond), 1.81);

  assert.equal(distanceToRect(NaN, 0, exact), Infinity);
  assert.equal(distanceToRect(0, 0, null), Infinity);
  assert.equal(distanceToRect(0, 0, [1, 2, 3]), Infinity);
  assert.equal(distanceToRect(0, 0, [1, 2, NaN, 4]), Infinity);
  assert.equal(distanceToRect(undefined, undefined, exact), Infinity);
});

/* ------------------------- describeObstacle ------------------------- */

test('describeObstacle：五件障碍各有专属触感文案（与需求原文一致）', () => {
  assert.equal(describeObstacle('bikes'), '指尖碰到冰凉的车架和橡胶轮胎——是一排自行车。');
  assert.equal(describeObstacle('lamp'), '一根冰凉的金属圆杆，表面有细细的漆纹——是路灯杆。');
  assert.equal(describeObstacle('bin'), '一个带竖棱的塑料桶，盖子是松的——是垃圾桶。');
  assert.equal(describeObstacle('planter'), '粗糙的水泥池边，里面是松软的土和叶子——是花坛。');
  assert.equal(describeObstacle('teach_wall'), '粗糙的砖墙，砖缝有点潮——是教学楼的外墙。');

  assert.equal(Object.keys(OBSTACLE_DESCRIPTIONS).length, 5);
  assert.equal(new Set(Object.values(OBSTACLE_DESCRIPTIONS)).size, 5, '五条文案互不相同');
  for (const text of Object.values(OBSTACLE_DESCRIPTIONS)) {
    assert.match(text, /[\u4e00-\u9fff]/, '应当是中文触感描述');
    assert.ok(text.length >= 12, '应当是一句完整的触感描述');
  }
});

test('describeObstacle：h_* / 未知 id / 空值 / 原型链键都落通用句', () => {
  assert.equal(GENERIC_OBSTACLE_DESCRIPTION, '摸到一件坚硬冰凉的东西，说不上是什么。');
  assert.equal(NOTHING_TOUCH_DESCRIPTION, '前面什么也没摸到。');

  for (const id of ['h_lamp_a', 'h_bench', 'h_wreck', 'h_guard_e', 'unknown', '', 'bikes_2']) {
    assert.equal(describeObstacle(id), GENERIC_OBSTACLE_DESCRIPTION, `${JSON.stringify(id)} → 通用句`);
  }
  assert.equal(describeObstacle(null), GENERIC_OBSTACLE_DESCRIPTION);
  assert.equal(describeObstacle(undefined), GENERIC_OBSTACLE_DESCRIPTION);
  assert.equal(describeObstacle(123), GENERIC_OBSTACLE_DESCRIPTION);
  assert.equal(describeObstacle('toString'), GENERIC_OBSTACLE_DESCRIPTION, '不能误命中原型链');
  assert.equal(describeObstacle('constructor'), GENERIC_OBSTACLE_DESCRIPTION);
  assert.equal(describeObstacle('__proto__'), GENERIC_OBSTACLE_DESCRIPTION);
});

/* ------------------------- 预渲染台词（S_TOUCH_*）映射 ------------------------- */

test('lineIdForObstacle：五件障碍一一对应 S_TOUCH_*，其余落 S_TOUCH_GENERIC', () => {
  assert.deepEqual({ ...OBSTACLE_LINE_IDS }, {
    bikes: 'S_TOUCH_BIKES',
    lamp: 'S_TOUCH_LAMP',
    bin: 'S_TOUCH_BIN',
    planter: 'S_TOUCH_PLANTER',
    teach_wall: 'S_TOUCH_WALL'
  });

  for (const [id, lineId] of Object.entries(OBSTACLE_LINE_IDS)) {
    assert.equal(lineIdForObstacle(id), lineId, `${id} → ${lineId}`);
    assert.equal(typeof describeObstacle(id), 'string');
  }

  for (const id of ['h_lamp_a', 'h_bench', 'h_wreck', 'unknown', '', 'bikes_2', null, undefined, 0, 'toString', '__proto__']) {
    assert.equal(lineIdForObstacle(id), GENERIC_TOUCH_LINE_ID, `${JSON.stringify(id)} → S_TOUCH_GENERIC`);
  }

  assert.equal(GENERIC_TOUCH_LINE_ID, 'S_TOUCH_GENERIC');
  assert.equal(NOTHING_TOUCH_LINE_ID, 'S_TOUCH_NOTHING');
  assert.deepEqual([...TOUCH_LINE_IDS].sort(), [
    'S_TOUCH_BIKES', 'S_TOUCH_BIN', 'S_TOUCH_GENERIC', 'S_TOUCH_LAMP',
    'S_TOUCH_NOTHING', 'S_TOUCH_PLANTER', 'S_TOUCH_WALL'
  ]);
  assert.equal(new Set(TOUCH_LINE_IDS).size, 7, '7 条台词 id 不重复');
  assert.equal(Object.keys(OBSTACLE_DESCRIPTIONS).length, Object.keys(OBSTACLE_LINE_IDS).length);
});

test('真实素材：lines.csv 的 7 条 S_TOUCH_* 文本与文案逐字一致，mp3 均存在', () => {
  const csv = readFileSync(resolve(HERE, '../content/lines.csv'), 'utf8').replace(/^\uFEFF/, '');
  const rows = new Map();
  for (const raw of csv.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const a = line.indexOf(',');
    if (a < 0) continue;
    const b = line.indexOf(',', a + 1);
    const id = line.slice(0, a).trim();
    const text = (b < 0 ? line.slice(a + 1) : line.slice(a + 1, b)).trim();
    rows.set(id, text);
  }

  const pairs = [
    ...Object.entries(OBSTACLE_DESCRIPTIONS).map(([id, text]) => [lineIdForObstacle(id), text]),
    [GENERIC_TOUCH_LINE_ID, GENERIC_OBSTACLE_DESCRIPTION],
    [NOTHING_TOUCH_LINE_ID, NOTHING_TOUCH_DESCRIPTION]
  ];

  for (const [lineId, text] of pairs) {
    assert.equal(rows.get(lineId), text, `${lineId} 的 lines.csv 文本应与 touch.js 文案逐字一致`);
    const mp3 = resolve(HERE, `../assets/voice/${lineId}.mp3`);
    assert.ok(existsSync(mp3), `缺少预渲染台词 ${lineId}.mp3`);
    assert.ok(statSync(mp3).size > 1000, `${lineId}.mp3 不应为空`);
  }

  const touchRows = [...rows.keys()].filter((id) => id.startsWith('S_TOUCH_'));
  assert.deepEqual(touchRows.sort(), [...TOUCH_LINE_IDS].sort(), 'lines.csv 的 S_TOUCH_* 正好 7 条');
});

test('真实数据：scene1 的每个障碍物都有专属文案；scene_horror 的 h_* 全走通用句', () => {
  assert.equal(scene1Json.obstacles.length, 5);
  for (const o of scene1Json.obstacles) {
    assert.notEqual(describeObstacle(o.id), GENERIC_OBSTACLE_DESCRIPTION, `${o.id} 应有专属文案`);
    assert.ok(Object.prototype.hasOwnProperty.call(OBSTACLE_DESCRIPTIONS, o.id));
  }

  assert.ok(horrorJson.obstacles.length >= 10);
  for (const o of horrorJson.obstacles) {
    assert.match(o.id, /^h_/);
    assert.equal(describeObstacle(o.id), GENERIC_OBSTACLE_DESCRIPTION, `${o.id} → 通用句`);
  }
});

/* ------------------------- pickTouchTarget：真实 scene1 ------------------------- */

test('pickTouchTarget：告示牌优先于更近的障碍物（真实 scene1）', () => {
  scene.load(scene1Json);
  const cur = scene.getCurrent();

  // (1.0, -6.0)：离 sign_bikes 0.41m，离 bikes 外沿 0.35m —— 障碍更近，但牌优先。
  const atSign = { x: 1.0, z: -6.0, heading: 0 };
  near(distanceToRect(atSign.x, atSign.z, scene1Json.obstacles.find((o) => o.id === 'bikes').rect), 0.35, 1e-9);

  const picked = pickTouchTarget(cur, atSign);
  assert.equal(picked.kind, 'sign');
  assert.equal(picked.id, 'sign_bikes');
  assert.equal(picked.signId, 'sign_bikes');
  assert.ok(picked.sign && picked.sign.id === 'sign_bikes');
  near(picked.distance, Math.hypot(0.1, 0.4), 1e-9);

  // 与 scene.nearestSign(…, SIGN_RADIUS) 的选择一致（读牌半径 4m 不另立一套）。
  assert.equal(SIGN_RADIUS, 4);
  assert.equal(picked.id, scene.nearestSign(atSign, SIGN_RADIUS).id);

  // (-0.75, -21.0)：离 sign_corner 1.0m，离 planter 外沿 1.65m —— 同样牌优先。
  const nearCorner = pickTouchTarget(cur, { x: -0.75, z: -21.0, heading: 0 });
  assert.equal(nearCorner.kind, 'sign');
  assert.equal(nearCorner.id, 'sign_corner');
  assert.ok(nearCorner.distance < 1.8);
});

test('pickTouchTarget：附近多块牌时选最近的；4m 边界含等号', () => {
  scene.load(scene1Json);
  const cur = scene.getCurrent();

  // (1.05, -4.0)：sign_guide 1.5m，sign_bikes 1.6m → guide。
  const two = pickTouchTarget(cur, { x: 1.05, z: -4.0, heading: 0 });
  assert.equal(two.kind, 'sign');
  assert.equal(two.id, 'sign_guide');

  // (1.0, 1.5)：离 sign_guide (1.0, -2.5) 正好 4.0m → 仍算附近。
  const edge = pickTouchTarget(cur, { x: 1.0, z: 1.5, heading: 0 });
  assert.equal(edge.kind, 'sign');
  assert.equal(edge.id, 'sign_guide');
  near(edge.distance, 4.0, 1e-9);

  // 再远 1cm：没有牌、也没有障碍物。
  const outside = pickTouchTarget(cur, { x: 1.0, z: 1.51, heading: 0 });
  assert.equal(outside.kind, null);
  assert.equal(outside.reason, 'none');
});

test('pickTouchTarget：scene1 的四个可摸障碍物能从合理位置摸到（且不在牌 4m 内）', () => {
  scene.load(scene1Json);
  const cur = scene.getCurrent();

  const approaches = [
    { id: 'bikes', pos: { x: -1.4, z: -9.0, heading: 0 } },
    { id: 'lamp', pos: { x: -2.35, z: -10.9, heading: 180 } },
    { id: 'bin', pos: { x: 2.0, z: -17.0, heading: 180 } },
    { id: 'planter', pos: { x: -4.8, z: -20.8, heading: 270 } }
  ];

  for (const { id, pos } of approaches) {
    const sign = scene.nearestSign(pos, SIGN_RADIUS);
    assert.equal(sign, null, `${id} 的测试点不应落在任何牌 4m 内`);

    const got = pickTouchTarget(cur, pos);
    assert.equal(got.kind, 'obstacle', `${id} 应摸到障碍`);
    assert.equal(got.id, id);
    assert.equal(got.obstacleId, id);
    assert.ok(got.obstacle && got.obstacle.id === id);
    assert.ok(got.distance > 0.5 && got.distance <= TOUCH_RADIUS, `${id} 距离应 ≤1.8m：${got.distance}`);
  }
});

test('pickTouchTarget：教学楼窗台新增 sign_slip，E 优先读借阅条而不是摸墙', () => {
  scene.load(scene1Json);
  const cur = scene.getCurrent();
  const got = pickTouchTarget(cur, { x: -15.0, z: -23.0, heading: 270 });
  assert.equal(got.kind, 'sign');
  assert.equal(got.id, 'sign_slip');
  assert.equal(got.sign.line, 'L_SIGN_SLIP');
});

test('pickTouchTarget：1.8m 外摸不到、空地摸不到', () => {
  scene.load(scene1Json);
  const cur = scene.getCurrent();

  // bin 外沿 z=-17.7；站到 z=-15.5 → 2.2m；附近也没有牌。
  const far = pickTouchTarget(cur, { x: 2.0, z: -15.5, heading: 180 });
  assert.equal(far.kind, null);
  assert.equal(far.reason, 'none');

  // (0, -10)：离 sign_bikes 4.53m、离 lamp 外沿 2.05m、离 bikes 3.65m → 空手。
  const empty = pickTouchTarget(cur, { x: 0, z: -10.0, heading: 0 });
  assert.equal(empty.kind, null);
  assert.equal(empty.reason, 'none');

  // 起点 (0,0)：虽没动，但 sign_guide 在 2.69m 内 → E 能读牌。
  const start = pickTouchTarget(cur, { x: 0, z: 0, heading: 0 });
  assert.equal(start.kind, 'sign');
  assert.equal(start.id, 'sign_guide');
});

/* ------------------------- pickTouchTarget：朝向 / 半径合成用例 ------------------------- */

/**
 * 合成场景：玩家在 (0,0)，heading 0 = 向北（-z）。
 * rect = [x, z, w, h]：正前方（北）的障碍，外沿在 z+h，要让外沿离玩家 d 米则 z = -(d+0.4)。
 * 后方（南）的障碍外沿就是 z，所以 z 直接写 d。
 */
const ahead = { id: 'ahead', rect: [-0.2, -2.1, 0.4, 0.4] };             // 前方 1.7m
const aheadNear = { id: 'ahead_near', rect: [-0.2, -1.4, 0.4, 0.4] };    // 前方 1.0m
const behindFar = { id: 'behind_far', rect: [-0.2, 1.3, 0.4, 0.4] };     // 后方 1.3m（>0.9m，不算“极近”）
const behindClose = { id: 'behind_close', rect: [-0.2, 0.6, 0.4, 0.4] }; // 后方 0.6m（≤0.9m，忽略朝向）

const synthetic = (obstacles, signs = []) => ({ signs, obstacles });
const atOrigin = (heading) => ({ x: 0, z: 0, ...(heading === undefined ? {} : { heading }) });

test('pickTouchTarget：朝向是“偏好”——前方 ±90° 优先于更近的后方障碍', () => {
  // 前方 1.7m（ahead） vs 后方 1.3m（behindFar）：朝北时选前方更远的那件。
  const north = pickTouchTarget(synthetic([ahead, behindFar]), atOrigin(0));
  assert.equal(north.kind, 'obstacle');
  assert.equal(north.id, 'ahead');
  near(north.distance, 1.7);

  // 转身朝南（heading 180）：behindFar 变成前方 → 选它。
  const south = pickTouchTarget(synthetic([ahead, behindFar]), atOrigin(180));
  assert.equal(south.id, 'behind_far');
  near(south.distance, 1.3);

  // 朝东（heading 90）：两件都在 ±90° 边界上（算前方候选）→ 取更近的 behind_far。
  const east = pickTouchTarget(synthetic([ahead, behindFar]), atOrigin(90));
  assert.equal(east.id, 'behind_far');
});

test('pickTouchTarget：0.9m 内忽略朝向（贴着的东西背对着也摸得到）', () => {
  // 后方 0.6m 的 behind_close 比前方 1.0m 的 aheadNear 更近 → 选 close。
  const got = pickTouchTarget(synthetic([aheadNear, behindClose]), atOrigin(0));
  assert.equal(got.kind, 'obstacle');
  assert.equal(got.id, 'behind_close');
  near(got.distance, 0.6);

  // 只放 behind_close：仍能摸到（不是“前面什么也没摸到”）。
  const onlyClose = pickTouchTarget(synthetic([behindClose]), atOrigin(0));
  assert.equal(onlyClose.id, 'behind_close');

  // 只放 behindFar（1.3m，超过 0.9m）：没有前方候选 → 退回最近障碍，仍能摸到。
  const onlyFar = pickTouchTarget(synthetic([behindFar]), atOrigin(0));
  assert.equal(onlyFar.id, 'behind_far');
});

test('pickTouchTarget：±90° 边界含等号；没有 heading 时只按距离', () => {
  // 正东一面长墙：最近点 (1.5, 0)，与朝北方向点积为 0（正好 90°）。
  const eastWall = { id: 'east_wall', rect: [1.5, -5, 0.4, 10] };
  const northNear = { id: 'north_near', rect: [-0.2, -2.0, 0.4, 0.4] }; // 正前方 1.6m

  const boundary = pickTouchTarget(synthetic([eastWall, northNear]), atOrigin(0));
  assert.equal(boundary.id, 'east_wall', '±90° 边界算前方，1.5m 的侧墙优先于 1.6m 的正前');

  // 没有 heading：不做朝向偏好，只取最近（behindFar 1.3m < ahead 1.7m）。
  const noHeading = pickTouchTarget(synthetic([ahead, behindFar]), atOrigin(undefined));
  assert.equal(noHeading.id, 'behind_far');

  // heading 为非有限数（NaN）时同样退化为只按距离。
  const nanHeading = pickTouchTarget(synthetic([ahead, behindFar]), { x: 0, z: 0, heading: NaN });
  assert.equal(nanHeading.id, 'behind_far');
});

test('pickTouchTarget：1.8m 内可摸到、2m 外摸不到；更近的障碍优先；不修改入参', () => {
  // 用二进制可精确表示的距离（1.75m）验证 1.8m 半径「以内可摸」，
  // 避免 -2.2+0.4 这类浮点误差落在 1.8 边界上导致断言不稳定。
  const inRange = { id: 'in_range', rect: [-0.2, -2.0, 0.4, 0.25] }; // z∈[-2.0,-1.75] → 1.75m
  const outRange = { id: 'out_range', rect: [-0.2, -2.4, 0.4, 0.4] }; // z∈[-2.4,-2.0] → 2.0m
  near(distanceToRect(0, 0, inRange.rect), 1.75, 1e-12);
  near(distanceToRect(0, 0, outRange.rect), 2.0, 1e-12);
  assert.equal(pickTouchTarget(synthetic([inRange]), atOrigin(0)).id, 'in_range');
  assert.equal(pickTouchTarget(synthetic([outRange]), atOrigin(0)).kind, null);

  // 最近优先：先列远的、后列近的，仍选近的。
  const nearCrate = { id: 'near_crate', rect: [-0.2, -1.4, 0.4, 0.4] }; // 前方 1.0m
  const got = pickTouchTarget(synthetic([ahead, nearCrate]), atOrigin(0));
  assert.equal(got.id, 'near_crate');

  const world = synthetic([ahead, behindFar], [{ id: 's', pos: [5, 5] }]);
  const before = JSON.stringify(world);
  const pos = atOrigin(0);
  const posBefore = JSON.stringify(pos);
  pickTouchTarget(world, pos);
  assert.equal(JSON.stringify(world), before, '不修改场景数据');
  assert.equal(JSON.stringify(pos), posBefore, '不修改玩家位置');
});

test('pickTouchTarget：告示牌优先于任何更近的障碍物（合成）', () => {
  const world = synthetic(
    [{ id: 'crate', rect: [-0.2, -0.6, 0.4, 0.4] }], // 0.6m，比牌近
    [{ id: 'sign_x', pos: [0, -1] }]                // 1.0m
  );
  const got = pickTouchTarget(world, atOrigin(0));
  assert.equal(got.kind, 'sign');
  assert.equal(got.id, 'sign_x');
  assert.equal(got.signId, 'sign_x');
});

/* ------------------------- pickTouchTarget：scene2 / 脏入参 ------------------------- */

test('pickTouchTarget：scene2 带 braille 数据 → 完全不归触摸管（即使旁边有障碍）', () => {
  // 合成：带顶层 braille 的测试快照。
  const fake = {
    braille: { plates: [] },
    signs: [],
    obstacles: [{ id: 'crate', rect: [-0.2, -0.6, 0.4, 0.4] }]
  };
  const got = pickTouchTarget(fake, atOrigin(0));
  assert.equal(got.kind, null);
  assert.equal(got.reason, 'braille-scene');

  // 真实 scene2：scene.getCurrent() 把 braille 放在 json.braille 下。
  scene.load(scene2Json);
  const cur2 = scene.getCurrent();
  assert.ok(cur2.json && cur2.json.braille, 'scene2 应带 braille 数据');
  const real2 = pickTouchTarget(cur2, { x: 1.25, z: -3.0, heading: 0 });
  assert.equal(real2.kind, null);
  assert.equal(real2.reason, 'braille-scene');
});

test('pickTouchTarget：null / 无效坐标安全返回 invalid', () => {
  for (const [world, pos] of [
    [null, atOrigin(0)],
    [undefined, atOrigin(0)],
    [synthetic([]), null],
    [synthetic([]), undefined],
    [synthetic([]), { x: NaN, z: 0 }],
    [synthetic([]), { x: 0, z: Infinity }]
  ]) {
    const got = pickTouchTarget(world, pos);
    assert.equal(got.kind, null);
    assert.equal(got.reason, 'invalid');
  }

  // 空场景（无 signs / obstacles 字段）也不崩。
  const empty = pickTouchTarget({}, atOrigin(0));
  assert.equal(empty.kind, null);
  assert.equal(empty.reason, 'none');
});

/* ------------------------- 去抖 / 冷却 ------------------------- */

test('isWithinDebounce：400ms 内忽略、满 400ms 放行', () => {
  assert.equal(DEBOUNCE_MS, 400);
  assert.equal(EMPTY_COOLDOWN_MS, 1200);
  assert.equal(TOAST_MS, 2600);

  assert.equal(isWithinDebounce(1000, 1000), true, '同一毫秒 → 去抖');
  assert.equal(isWithinDebounce(1200, 1000), true);
  assert.equal(isWithinDebounce(1399, 1000), true);
  assert.equal(isWithinDebounce(1400, 1000), false, '正好 400ms → 放行');
  assert.equal(isWithinDebounce(1401, 1000), false);

  assert.equal(isWithinDebounce(999, 1000), false, '时钟倒流时不压制');
  assert.equal(isWithinDebounce(1000, null), false, '从未触发过');
  assert.equal(isWithinDebounce(1000, undefined), false);
  assert.equal(isWithinDebounce(NaN, 1000), false);
  assert.equal(isWithinDebounce(1000, NaN), false);
});

test('isWithinDebounce：同一个判定复用于「没摸到」1.2s 冷却', () => {
  assert.equal(isWithinDebounce(2000, 1000, EMPTY_COOLDOWN_MS), true);
  assert.equal(isWithinDebounce(2199, 1000, EMPTY_COOLDOWN_MS), true);
  assert.equal(isWithinDebounce(2200, 1000, EMPTY_COOLDOWN_MS), false);
  assert.equal(isWithinDebounce(2500, 1000, EMPTY_COOLDOWN_MS), false);
});

/* ------------------------- Node 环境安全 ------------------------- */

test('Node 无 DOM：init() 安全返回、debugState() 可读、不抛错', async () => {
  // 在纯 Node 里 init() 不应假装成功，也不应崩。
  const mod = await import('../src/game/touch.js');
  const r = mod.init();
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-dom');

  const st = mod.debugState();
  assert.equal(st.inited, false);
  assert.equal(st.accepted, 0);
  assert.equal(st.lastOutcome, null);
  assert.equal(st.lastTarget, null);
  assert.equal(st.toast.exists, false);
  assert.equal(st.toast.visible, false);
  assert.equal(st.speech.supported, false);
  assert.equal(typeof st.ignored.debounce, 'number');
  assert.equal(st.ignored.debounce, 0);
  assert.equal(st.debounceMs, DEBOUNCE_MS);
  assert.equal(st.emptyCooldownMs, EMPTY_COOLDOWN_MS);
});
