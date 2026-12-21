/**
 * 显示优先级调度。
 *
 * 规则（Part A 的字幕列表与 Part B 的声纹层共用排序语义）：
 *   1) priority 大的在前
 *   2) 同优先级，剩余 TTL 大的（更新鲜）在前
 *   3) 同优先级，intensity 大的在前
 *   4) 再按 timestamp 新的在前
 *
 * 调度器只负责"排序 + 截断"，不做合并；同类合并由 Deduplicator/Bus 负责。
 */

export function remainingTtl(event, now = Date.now()) {
  const ttl = Number.isFinite(event && event.ttl) ? event.ttl : 0;
  const ts = Number.isFinite(event && event.timestamp) ? event.timestamp : 0;
  return Math.max(0, ts + ttl - now);
}

export function compareEvents(a, b, now = Date.now()) {
  const pa = Number(a && a.priority) || 0;
  const pb = Number(b && b.priority) || 0;
  if (pb !== pa) return pb - pa;

  const ta = remainingTtl(a, now);
  const tb = remainingTtl(b, now);
  if (tb !== ta) return tb - ta;

  const ia = Number(a && a.intensity) || 0;
  const ib = Number(b && b.intensity) || 0;
  if (ib !== ia) return ib - ia;

  const sa = Number(a && a.timestamp) || 0;
  const sb = Number(b && b.timestamp) || 0;
  return sb - sa;
}

export class PriorityScheduler {
  /**
   * @param {{maxLines?:number}} [options]
   */
  constructor(options = {}) {
    this.maxLines = Number.isFinite(options.maxLines) ? options.maxLines : 8;
  }

  /**
   * 返回排好序的新数组（不修改入参）。
   * @param {Object[]} events
   * @param {number} [now]
   */
  sort(events, now = Date.now()) {
    return Array.from(events || []).sort((a, b) => compareEvents(a, b, now));
  }

  /**
   * 排序后截取前 max 条。
   * @param {Object[]} events
   * @param {{max?:number, now?:number}} [options]
   */
  select(events, options = {}) {
    const max = Number.isFinite(options.max) ? options.max : this.maxLines;
    const now = Number.isFinite(options.now) ? options.now : Date.now();
    return this.sort(events, now).slice(0, Math.max(0, max));
  }
}

export default PriorityScheduler;
