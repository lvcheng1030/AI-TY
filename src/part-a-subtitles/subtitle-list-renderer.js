/**
 * Part A · 类似《我的世界》的可配置声音字幕列表。
 *
 * - 竖向窄框、深色半透明底、白色无衬线字体
 * - 行格式 `< 同学：喧闹` / `汽车：鸣笛 >` / `【盲道】脚步声 >`
 * - 最多 maxLines（默认 8，可配 6~10）行
 * - 同方向、同文案的重复事件只占一行（刷新 TTL）
 * - 盲道用文本标记（【盲道】/盲道）+ 左边框 + 粗体，疑似再加虚线框与斜体
 *
 * 本模块只负责"把事件画成行"，不依赖 DOM 也能在测试里用 getRows() 断言。
 */

import { PriorityScheduler, remainingTtl } from '../core/priority-scheduler.js';

const DEFAULT_DISPLAY = {
  maxLines: 8,
  position: 'bottom-left',
  widthPx: 340,
  maxWidthPx: 360,
  topPx: 18,
  leftPx: 18,
  paddingPx: 8,
  gapPx: 4,
  background: 'rgba(8, 10, 14, 0.62)',
  borderColor: 'rgba(255, 255, 255, 0.16)',
  textColor: '#f2f4f8',
  fontSizePx: 16,
  lineHeight: 1.5,
  fadeMs: 500
};

const STYLE_ID = 'snd-subtitle-style';

export class SubtitleListRenderer {
  /**
   * @param {Object} options
   * @param {HTMLElement|null} [options.mount]
   * @param {Object} [options.config] subtitle_map.yaml
   * @param {import('./subtitle-mapper.js').SubtitleMapper} options.mapper
   * @param {PriorityScheduler} [options.scheduler]
   * @param {Document} [options.doc]
   */
  constructor(options = {}) {
    this.config = options.config || {};
    this.display = { ...DEFAULT_DISPLAY, ...(this.config.display || {}) };
    this.mapper = options.mapper;
    this.scheduler = options.scheduler || new PriorityScheduler({ maxLines: this.display.maxLines });
    this.doc = options.doc || (typeof document !== 'undefined' ? document : null);
    this.mount = options.mount || null;
    this.enabled = false;
    this.rows = [];
    this._el = null;
    if (this.mount && this.doc) this._build();
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    if (this._el) this._el.hidden = !this.enabled;
  }

  getRows() {
    return this.rows;
  }

  /**
   * 用当前活动事件刷新列表。
   * @param {Object[]} events
   * @param {number} [now]
   * @returns {Object[]} 渲染后的行（最多 maxLines）
   */
  update(events = [], now = Date.now()) {
    const active = Array.isArray(events) ? events : [];
    const mapped = [];

    for (const event of active) {
      if (!event || !this.mapper) continue;
      if (Number.isFinite(event.ttl) && event.timestamp + event.ttl <= now) continue;
      const m = this.mapper.map(event);
      mapped.push({ event, mapped: m });
    }

    // 行级合并：同类别 + 同盲道状态 + 同箭头 + 同文案 → 一行
    // 盲道与普通脚步的类别/状态不同，永远不会被合并到同一行。
    const byKey = new Map();
    for (const { event, mapped: m } of mapped) {
      const status = event.blindPathStatus
        || (event.isBlindPathFootstep ? 'confirmed' : 'normal');
      const key = [event.category, status, m.arrowKey, m.text].join('|');
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, {
          key,
          text: m.text,
          formatted: m.formatted,
          arrow: m.arrow,
          arrowKey: m.arrowKey,
          blindPath: m.blindPath,
          suspected: m.suspected,
          category: event.category,
          subCategory: event.subCategory,
          priority: Number(event.priority) || 0,
          timestamp: Number(event.timestamp) || 0,
          ttl: Number(event.ttl) || 0,
          intensity: Number(event.intensity) || 0,
          count: 1,
          eventIds: [event.eventId]
        });
      } else {
        existing.count += 1;
        existing.eventIds.push(event.eventId);
        existing.priority = Math.max(existing.priority, Number(event.priority) || 0);
        existing.intensity = Math.max(existing.intensity, Number(event.intensity) || 0);
        existing.timestamp = Math.max(existing.timestamp, Number(event.timestamp) || 0);
        existing.ttl = Math.max(existing.ttl, Number(event.ttl) || 0);
      }
    }

    const rows = this.scheduler
      .sort(Array.from(byKey.values()), now)
      .slice(0, Math.max(0, Number(this.display.maxLines) || 0))
      .map((row) => {
        const ttlLeft = remainingTtl(row, now);
        return {
          ...row,
          remainingTtl: ttlLeft,
          fading: ttlLeft <= (Number(this.display.fadeMs) || 0)
        };
      });

    this.rows = rows;
    this._renderRows();
    return rows;
  }

  _build() {
    const doc = this.doc;
    if (!doc.getElementById(STYLE_ID)) {
      const style = doc.createElement('style');
      style.id = STYLE_ID;
      style.textContent = `
.snd-subtitles {
  position: fixed;
  z-index: 60;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  border-radius: 6px;
  pointer-events: none;
  font-family: -apple-system, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
  backdrop-filter: blur(2px);
  -webkit-backdrop-filter: blur(2px);
}
.snd-subtitles[hidden] { display: none !important; }
.snd-sub-row {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: opacity 0.18s linear;
}
.snd-sub-row.is-blind {
  font-weight: 700;
  border-left: 3px solid #ffd166;
  padding-left: 6px;
}
.snd-sub-row.is-suspected {
  font-style: italic;
  outline: 1px dashed rgba(255, 255, 255, 0.55);
  outline-offset: -1px;
  border-radius: 3px;
}
`;
      doc.head.appendChild(style);
    }

    const wrap = doc.createElement('div');
    wrap.className = 'snd-subtitles';
    wrap.setAttribute('role', 'log');
    wrap.setAttribute('aria-live', 'off');
    wrap.setAttribute('aria-label', '声音字幕（辅助显示）');

    const d = this.display;
    const position = String(d.position || 'top-left');
    wrap.style.width = `${Number(d.widthPx) || 340}px`;
    wrap.style.maxWidth = `min(${Number(d.maxWidthPx) || 360}px, calc(100vw - 24px))`;
    wrap.style.padding = `${Number(d.paddingPx) || 8}px`;
    wrap.style.gap = `${Number(d.gapPx) || 4}px`;
    wrap.style.background = d.background;
    wrap.style.border = `1px solid ${d.borderColor}`;
    wrap.style.color = d.textColor;
    wrap.style.fontSize = `${Number(d.fontSizePx) || 16}px`;
    wrap.style.lineHeight = String(d.lineHeight || 1.5);
    if (position.includes('right')) wrap.style.right = `${Number(d.leftPx) || 18}px`;
    else wrap.style.left = `${Number(d.leftPx) || 18}px`;
    if (position.includes('bottom')) wrap.style.bottom = `${Number(d.topPx) || 18}px`;
    else wrap.style.top = `${Number(d.topPx) || 18}px`;

    wrap.hidden = !this.enabled;
    this.mount.appendChild(wrap);
    this._el = wrap;
    this._renderRows();
  }

  _renderRows() {
    if (!this._el || !this.doc) return;
    const doc = this.doc;
    while (this._el.firstChild) this._el.removeChild(this._el.firstChild);
    for (const row of this.rows) {
      const el = doc.createElement('div');
      el.className = 'snd-sub-row';
      if (row.blindPath) el.classList.add('is-blind');
      if (row.suspected) el.classList.add('is-suspected');
      el.dataset.category = row.category;
      el.dataset.arrow = row.arrowKey;
      el.dataset.blind = row.blindPath ? '1' : '0';
      el.dataset.suspected = row.suspected ? '1' : '0';
      el.textContent = row.formatted;
      if (row.fading) el.style.opacity = '0.62';
      this._el.appendChild(el);
    }
  }

  destroy() {
    if (this._el && this._el.parentNode) this._el.parentNode.removeChild(this._el);
    this._el = null;
    this.rows = [];
  }
}

export default SubtitleListRenderer;
