/**
 * SoundEventBus —— Part A 与 Part B 共享的唯一声音事件源。
 *
 * 职责：
 *   - 事件归一化（默认值来自 sound_map.yaml）
 *   - 注册（publish）与更新（update）
 *   - 同类短时重复合并（Deduplicator）并刷新 TTL
 *   - TTL 过期清理（sweep / getActive）
 *   - 数量上限与淘汰（低优先级、最早事件先走）
 *
 * 两个渲染器都只是订阅者 / 轮询者，彼此不直接依赖。
 */

import { normalizeSoundEvent } from './sound-event-schema.js';
import { Deduplicator } from './deduplicator.js';

let fallbackSeq = 0;

export class SoundEventBus {
  /**
   * @param {Object} [options]
   * @param {Object} [options.soundMap]
   * @param {Function} [options.now]
   * @param {number} [options.maxEvents]
   * @param {number} [options.dedupeWindowMs]
   */
  constructor(options = {}) {
    this.soundMap = options.soundMap || {};
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.maxEvents = Number.isFinite(options.maxEvents) ? options.maxEvents : 64;
    this.dedupeWindowMs = Number.isFinite(options.dedupeWindowMs)
      ? options.dedupeWindowMs
      : (this.soundMap.defaults && this.soundMap.defaults.mergeWindowMs) || 900;
    this.deduplicator = new Deduplicator({ windowMs: this.dedupeWindowMs, now: this.now });
    /** @type {Map<string, Object>} */
    this._active = new Map();
    /** @type {Set<Function>} */
    this._subs = new Set();
    this._seq = 0;
  }

  get size() {
    return this._active.size;
  }

  _generateId() {
    this._seq += 1;
    fallbackSeq += 1;
    return `se_${this.now().toString(36)}_${this._seq}_${fallbackSeq}`;
  }

  /**
   * 发布一个声音事件。同键短时重复会合并进已有事件（不产生新行）。
   * @param {Object} input
   * @returns {Object} 归一化后的事件（可能是被合并后的已有事件）
   */
  publish(input = {}) {
    const now = this.now();
    const event = normalizeSoundEvent(input, {
      soundMap: this.soundMap,
      now: () => now,
      nextId: () => this._generateId()
    });

    const key = this.deduplicator.keyOf(event);
    const windowMs = Number.isFinite(event.mergeWindowMs)
      ? event.mergeWindowMs
      : this.dedupeWindowMs;
    const rec = this.deduplicator.lookup(key, now, windowMs);

    if (rec && this._active.has(rec.eventId)) {
      const existing = this._active.get(rec.eventId);
      this._mergeInto(existing, event, now);
      this.deduplicator.record(key, existing.eventId, now);
      this._notify(existing, { type: 'merge', key, now });
      return existing;
    }

    // 清理过期事件，避免旧条目占着上限
    this.sweep(now);
    if (this._active.size >= this.maxEvents) this._evictOne(now);

    this._active.set(event.eventId, event);
    this.deduplicator.record(key, event.eventId, now);
    this._notify(event, { type: 'publish', key, now });
    return event;
  }

  _mergeInto(existing, incoming, now) {
    existing.timestamp = now;
    existing.ttl = Math.max(existing.ttl, incoming.ttl);
    existing.priority = Math.max(existing.priority, incoming.priority);
    existing.intensity = Math.max(existing.intensity, incoming.intensity);
    existing.confidence = Math.max(existing.confidence, incoming.confidence);
    existing.mergeCount = (existing.mergeCount || 0) + 1;
    existing.directionAngle = incoming.directionAngle;
    existing.directionLabel = incoming.directionLabel;
    existing.directionArrow = incoming.directionArrow;
    existing.distance = Number.isFinite(incoming.distance)
      ? incoming.distance
      : existing.distance;
    existing.sourcePosition = incoming.sourcePosition;
    existing.isBlindPathFootstep = existing.isBlindPathFootstep || incoming.isBlindPathFootstep;
    existing.blindPathStatus = incoming.blindPathStatus || existing.blindPathStatus;
  }

  _evictOne(now) {
    let victim = null;
    for (const ev of this._active.values()) {
      if (!victim) { victim = ev; continue; }
      const p = ev.priority - victim.priority;
      if (p < 0) victim = ev;
      else if (p === 0 && ev.timestamp < victim.timestamp) victim = ev;
    }
    if (victim) this._active.delete(victim.eventId);
    this.deduplicator.prune(now);
  }

  /**
   * 更新指定事件的若干字段（不改变 eventId）。
   * @param {string} eventId
   * @param {Object} patch
   * @returns {Object|null}
   */
  update(eventId, patch = {}) {
    const existing = this._active.get(eventId);
    if (!existing) return null;
    const now = this.now();
    Object.assign(existing, patch, { eventId: existing.eventId });
    if (patch.timestamp === undefined) existing.timestamp = now;
    this._notify(existing, { type: 'update', now });
    return existing;
  }

  /**
   * 删除一条事件（不会通知查询型订阅者，调用方下次 getActive 时自然消失）。
   * @param {string} eventId
   */
  remove(eventId) {
    return this._active.delete(eventId);
  }

  /**
   * 清理 TTL 过期事件。
   * @param {number} [now]
   * @returns {string[]} 被清掉的 eventId
   */
  sweep(now = this.now()) {
    const removed = [];
    for (const [id, ev] of this._active) {
      if (ev.timestamp + ev.ttl <= now) {
        this._active.delete(id);
        removed.push(id);
      }
    }
    if (removed.length > 0) this.deduplicator.prune(now);
    return removed;
  }

  /**
   * 当前仍然有效（未过 TTL）的事件。
   * @param {number} [now]
   */
  getActive(now = this.now()) {
    this.sweep(now);
    return Array.from(this._active.values());
  }

  /**
   * 订阅发布/合并/更新。回调异常不会影响其它订阅者。
   * @param {(event:Object, meta:{type:string, now:number})=>void} fn
   * @returns {() => void}
   */
  subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    this._subs.add(fn);
    return () => this._subs.delete(fn);
  }

  _notify(event, meta) {
    for (const fn of Array.from(this._subs)) {
      try {
        fn(event, meta);
      } catch (err) {
        console.error('[SoundEventBus] 订阅者出错：', err);
      }
    }
  }

  clear() {
    this._active.clear();
    this.deduplicator.reset();
    this._notify(null, { type: 'clear', now: this.now() });
  }
}

export default SoundEventBus;
