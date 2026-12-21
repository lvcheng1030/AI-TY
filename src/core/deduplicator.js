/**
 * 同类短时重复合并 —— "防刷屏"的核心。
 *
 * 合并键：类别 + 子类 + 声源名 + 盲道状态 + 方向箭头。
 * 注意：盲道脚步与普通脚步属于不同 category / blindPathStatus，键必然不同，
 *       所以它们永远不会被合并 —— 需求里的"同时存在必须分别显示"由键本身保证。
 */

export const DEFAULT_DEDUPE_WINDOW_MS = 900;

export class Deduplicator {
  /**
   * @param {{windowMs?:number, now?:()=>number}} [options]
   */
  constructor(options = {}) {
    this.defaultWindowMs = Number.isFinite(options.windowMs)
      ? options.windowMs
      : DEFAULT_DEDUPE_WINDOW_MS;
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    /** @type {Map<string, {eventId:string, lastAt:number}>} */
    this._last = new Map();
  }

  /**
   * 计算合并键。
   * @param {Object} event
   * @returns {string}
   */
  keyOf(event) {
    const status = event.blindPathStatus
      || (event.isBlindPathFootstep ? 'confirmed' : 'normal');
    return [
      event.category || '',
      event.subCategory || '',
      event.sourceName || '',
      status,
      event.directionArrow || ''
    ].join('|');
  }

  /**
   * 上一次同键事件是否还在合并窗口内。
   * @param {string} key
   * @param {number} now
   * @param {number} [windowMs]
   * @returns {{eventId:string, lastAt:number}|null}
   */
  lookup(key, now = this.now(), windowMs = this.defaultWindowMs) {
    const rec = this._last.get(key);
    if (!rec) return null;
    if (now - rec.lastAt > windowMs) return null;
    return rec;
  }

  /**
   * 记录一次出现（刷新窗口）。
   * @param {string} key
   * @param {string} eventId
   * @param {number} now
   */
  record(key, eventId, now = this.now()) {
    this._last.set(key, { eventId, lastAt: now });
  }

  /** 清理过期记录（避免长时间运行后 Map 无限增长） */
  prune(now = this.now(), maxAgeMs = 60000) {
    for (const [key, rec] of this._last) {
      if (now - rec.lastAt > maxAgeMs) this._last.delete(key);
    }
  }

  reset() {
    this._last.clear();
  }
}

export default Deduplicator;
