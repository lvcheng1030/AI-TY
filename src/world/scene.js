/**
 * T2 · 场景加载与空间查询
 *
 * 负责人：T2（见 docs/tasks.md）
 * 字段定义：content/schema.md 与 src/core/contracts.js 的 SceneJson
 *
 * 本模块是【纯逻辑】：不碰 DOM、不碰音频、不发事件。
 * 这样几何与判定能在 Node 或测试页里直接跑断言，不必启动浏览器。
 */

import { distToPolyline, pointInRect, vec } from '../core/vec.js';
import { SURFACES } from '../core/contracts.js';

/** 折线拐角达到这个角度才算“要转弯”，避免把共线的采样点误当提示砖 */
const TURN_ANGLE_MIN_DEG = 20;

/** 当前场景的内部结构 */
let current = null;

/**
 * 解析并载入场景。
 * @param {Object} sceneJson 见 content/schema.md
 * @returns {Object|null} 内部结构；失败返回 null
 */
export function load(sceneJson) {
  if (!sceneJson || typeof sceneJson !== 'object') {
    console.error('[T2] load() 收到空场景');
    return null;
  }

  // 盲道：折线 + 宽度。单独存是因为它要参与「偏离距离」计算，
  // 而矩形区域只需要判断点是否落在范围内。
  const tactilePaths = [];
  // 矩形区域按 JSON 原顺序保存，查询时逆序遍历（后定义的覆盖先定义的）
  const rects = [];

  for (const tile of (sceneJson.tiles || [])) {
    if (!tile || !tile.type) continue;

    if (tile.type === 'tactile' && Array.isArray(tile.points) && tile.points.length >= 2) {
      const points = tile.points.map(([x, z]) => vec(x, z));
      const width = typeof tile.width === 'number' ? tile.width : 1.2;
      tactilePaths.push({
        points,
        width,
        // 拐角处现实里铺的是圆点提示砖；这里把它同时做成一块“提示砖路面”。
        turnNodes: findTurnNodes(points),
        turnRadius: Math.max(0.45, width * 0.55)
      });
    } else if (Array.isArray(tile.rect) && tile.rect.length === 4) {
      rects.push({ type: tile.type, rect: tile.rect });
    }
  }

  current = {
    json: sceneJson,
    id: sceneJson.id || 'unknown',
    title: sceneJson.title || '',
    start: sceneJson.start || { x: 0, z: 0, heading: 0 },
    tactilePaths,
    rects,
    obstacles: (sceneJson.obstacles || []).filter(o => o && o.id && Array.isArray(o.rect)),
    emitters: (sceneJson.emitters || []).filter(e => e && Array.isArray(e.pos)),
    signs: (sceneJson.signs || []).filter(s => s && Array.isArray(s.pos)),
    tasks: (sceneJson.tasks || []).filter(t => t && t.id)
  };

  return current;
}

/** 当前场景内部结构；未载入时为 null */
export function getCurrent() {
  return current;
}

/**
 * 该点是什么路面。
 *
 * 优先级：盲道 > 矩形区域（后定义覆盖先定义）> 默认 concrete。
 *
 * 盲道优先是有意为之：物理上它就铺在路面之上；
 * 而且如果靠 JSON 顺序去保证优先级，迟早会有人填错顺序。
 *
 * @param {{x:number,z:number}} pos
 * @returns {string} 'tactile' | 'concrete' | 'grass'
 */
export function surfaceAt(pos) {
  if (!current) return 'concrete';

  for (const path of current.tactilePaths) {
    if (distToPolyline(pos, path.points) > path.width / 2) continue;

    // 走到拐角附近（圆点提示砖铺的那一块）时，路面是另一种触感
    for (const node of path.turnNodes) {
      if (Math.hypot(pos.x - node.x, pos.z - node.z) <= path.turnRadius) {
        return SURFACES.TACTILE_TURN;
      }
    }

    return SURFACES.TACTILE;
  }

  for (let i = current.rects.length - 1; i >= 0; i--) {
    if (pointInRect(pos, current.rects[i].rect)) return current.rects[i].type;
  }

  return 'concrete';
}

/**
 * 找出折线里真正需要转弯的顶点（不含起点、终点）。
 * 转向角 = 进入方向与离开方向的夹角；共线直行是 0°。
 */
function findTurnNodes(points) {
  const out = [];
  for (let i = 1; i < points.length - 1; i++) {
    const ax = points[i].x - points[i - 1].x;
    const az = points[i].z - points[i - 1].z;
    const bx = points[i + 1].x - points[i].x;
    const bz = points[i + 1].z - points[i].z;
    const la = Math.hypot(ax, az);
    const lb = Math.hypot(bx, bz);
    if (la < 1e-6 || lb < 1e-6) continue;

    const cosine = Math.max(-1, Math.min(1, (ax * bx + az * bz) / (la * lb)));
    const angle = Math.acos(cosine) * 180 / Math.PI;
    if (angle >= TURN_ANGLE_MIN_DEG) {
      out.push({ x: points[i].x, z: points[i].z });
    }
  }
  return out;
}

/**
 * 该点偏离盲道【中心线】多远（米）。
 *
 * 注意是到中心线的距离，不是到边缘的距离：
 * 盲道宽 1.2 米，站在正中返回 0，站在边缘返回 0.6。
 * 提示阈值取 1.5 米，意味着玩家已经明显走出盲道。
 *
 * @param {{x:number,z:number}} pos
 * @returns {number} 距离；场景内没有盲道时返回 Infinity
 */
export function deviationFromPath(pos) {
  if (!current || current.tactilePaths.length === 0) return Infinity;

  let best = Infinity;
  for (const path of current.tactilePaths) {
    const d = distToPolyline(pos, path.points);
    if (d < best) best = d;
  }
  return best;
}

/** 是否站在盲道带内 */
export function onTactile(pos) {
  if (!current) return false;
  for (const path of current.tactilePaths) {
    if (distToPolyline(pos, path.points) <= path.width / 2) return true;
  }
  return false;
}

/**
 * 附近的告示牌。
 *
 * 用距离而不是朝向判断：玩家背对着牌子也应该能问"这附近有牌子吗"。
 * 真实场景里盲人也是先问有没有，再转身去听。
 *
 * @param {{x:number,z:number}} pos
 * @param {number} [radius=3] 米
 */
export function nearestSign(pos, radius = 3) {
  if (!current) return null;
  let best = null;
  let bestD = radius;
  for (const sign of current.signs) {
    const d = Math.hypot(pos.x - sign.pos[0], pos.z - sign.pos[1]);
    if (d <= bestD) { bestD = d; best = sign; }
  }
  return best;
}

/** 按 id 找告示牌 */
export function signById(id) {
  if (!current) return null;
  return current.signs.find(s => s.id === id) || null;
}

/** 复位（测试用） */
export function reset() {
  current = null;
}

export default {
  load, getCurrent, surfaceAt, deviationFromPath,
  onTactile, nearestSign, signById, reset
};
