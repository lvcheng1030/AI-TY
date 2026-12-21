/**
 * Part B · 类《三角洲行动》的方向声纹 / 声波指示层。
 *
 *  - 围绕屏幕中心的 360° 方位环（中心留出安全区，不遮中心视野）
 *  - 每个声源：方向弧 + 波形包络 + 距离衰减 + 图标/标签
 *  - 盲道脚步：双环 + 点阵凸点纹理 + 菱形图标 + "盲道"标签（不只靠颜色）
 *  - 疑似盲道：虚线弧 + 半透明 + "疑似"标签
 *  - 多声源按方向聚类（同类别、同盲道状态、角度接近）合并，避免 HUD 过载
 *  - 盲道与普通脚步类别/状态不同，永远不会被聚成一类
 *
 * 渲染器在无 DOM 的 Node 测试里也能工作：update() 会生成视图模型 items，
 * getItems() 返回它；只有传入 mount 时才创建 SVG。
 */

import { WaveformEnvelope } from './waveform-envelope.js';
import { normalizeAngle, clamp01 } from '../core/sound-event-schema.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const STYLE_ID = 'snd-soundprint-style';

const DEFAULT_GEOMETRY = {
  viewBox: 100,
  center: [50, 50],
  safeZoneRadius: 28,
  baseRadius: 32,
  maxRadius: 42,
  arcWidth: 1.2,
  doubleRingOffset: 2.4,
  dotDash: '0.6 1.8',
  dotStrokeWidth: 1.5,
  envelopeRadiusOffset: 3.2,
  envelopeWidth: 9,
  envelopeHeight: 3.6,
  labelRadiusOffset: 5.8,
  labelFontSize: 1.55,
  iconSize: 1.4
};

const DEFAULT_DISTANCE = {
  near: 3,
  far: 18,
  nearScale: 1,
  farScale: 0.45,
  nearOpacity: 1,
  farOpacity: 0.35
};

const DEFAULT_CATEGORY = {
  color: '#d0d4dc',
  waveform: 'pulse',
  arcSpanDeg: 40,
  opacity: 0.7,
  icon: 'dot',
  label: '',
  samples: 16,
  amplitude: 0.4,
  lineWidth: 1
};

const DEFAULT_LABELS = { blind: '盲道', suspected: '疑似' };
const DEFAULT_SUSPECT = { dashArray: '4 3', opacityMultiplier: 0.55 };
const DEFAULT_CLUSTERING = { maxItems: 12, angleToleranceDeg: 16 };

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** 相对角度差，结果在 [0, 180] */
function angularDistance(a, b) {
  const d = Math.abs(normalizeAngle(a - b));
  return Math.min(d, 360 - d);
}

/**
 * 圆上某角度（0 = 上/正前，顺时针为正）的点。
 */
export function pointOnCircle(cx, cy, radius, angleDeg) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + radius * Math.sin(rad),
    y: cy - radius * Math.cos(rad)
  };
}

/**
 * 画一段圆弧的 SVG path。
 */
export function describeArc(cx, cy, radius, startDeg, endDeg) {
  const start = pointOnCircle(cx, cy, radius, startDeg);
  const end = pointOnCircle(cx, cy, radius, endDeg);
  const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} ` +
    `A ${radius.toFixed(2)} ${radius.toFixed(2)} 0 ${largeArc} 1 ` +
    `${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export class SoundprintRenderer {
  /**
   * @param {Object} [options]
   * @param {HTMLElement|null} [options.mount]
   * @param {Object} [options.style] soundprint_style.json
   * @param {Document} [options.doc]
   * @param {() => number} [options.now]
   */
  constructor(options = {}) {
    this.style = options.style || {};
    this.geometry = { ...DEFAULT_GEOMETRY, ...(this.style.geometry || {}) };
    this.distanceCfg = { ...DEFAULT_DISTANCE, ...(this.style.distance || {}) };
    this.clustering = { ...DEFAULT_CLUSTERING, ...(this.style.clustering || {}) };
    this.suspectCfg = { ...DEFAULT_SUSPECT, ...(this.style.suspected || {}) };
    this.labels = { ...DEFAULT_LABELS, ...(this.style.labels || {}) };
    this.defaultCategory = { ...DEFAULT_CATEGORY, ...(this.style.default || {}) };
    this.doc = options.doc || (typeof document !== 'undefined' ? document : null);
    this.mount = options.mount || null;
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.enabled = false;
    this.items = [];
    this._wrap = null;
    this._svg = null;
    if (this.mount && this.doc) this._build();
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    if (this._wrap) this._wrap.hidden = !this.enabled;
  }

  getItems() {
    return this.items;
  }

  _catStyle(category) {
    const custom = (this.style.categories || {})[category] || {};
    return { ...this.defaultCategory, ...custom };
  }

  _describe(event, now) {
    const s = this._catStyle(event.category);
    const suspected = event.blindPathStatus === 'suspected';
    const blind = event.isBlindPathFootstep === true;
    const angle = normalizeAngle(event.directionAngle);
    const distance = Number.isFinite(Number(event.distance))
      ? Math.max(0, Number(event.distance))
      : this.distanceCfg.far;

    return {
      eventId: event.eventId,
      category: event.category,
      sourceName: event.sourceName,
      angle,
      distance,
      intensity: clamp01(event.intensity === undefined ? 0.5 : event.intensity),
      priority: Number(event.priority) || 0,
      timestamp: Number(event.timestamp) || 0,
      ttl: Number(event.ttl) || 0,
      blind,
      suspected,
      labelBase: blind
        ? (this.labels.blind || s.label || '盲道')
        : (s.label || event.sourceName || ''),
      color: s.color,
      waveform: s.waveform || 'pulse',
      arcSpanDeg: Number(s.arcSpanDeg) || 40,
      categoryOpacity: Number.isFinite(Number(s.opacity)) ? Number(s.opacity) : 0.7,
      icon: s.icon || 'dot',
      samples: Number(s.samples) || 16,
      amplitude: Number.isFinite(Number(s.amplitude)) ? Number(s.amplitude) : 0.4,
      lineWidth: Number(s.lineWidth) || 1,
      doubleRing: Boolean(s.doubleRing) && blind,
      dotTexture: Boolean(s.dotTexture) && blind,
      count: 1,
      eventIds: [event.eventId]
    };
  }

  _toItem(c, now) {
    const g = this.geometry;
    const dcfg = this.distanceCfg;
    const [cx, cy] = g.center;
    const near = Number(dcfg.near);
    const far = Number(dcfg.far);
    const t = far > near ? clamp01((c.distance - near) / (far - near)) : 1;

    const radius = lerp(g.baseRadius, g.maxRadius, t);
    const scale = lerp(dcfg.nearScale, dcfg.farScale, t);
    let opacity = lerp(dcfg.nearOpacity, dcfg.farOpacity, t) * c.categoryOpacity;
    if (c.suspected) opacity *= this.suspectCfg.opacityMultiplier;

    const remain = c.timestamp + c.ttl - now;
    if (remain > 0 && remain < 400) opacity *= 0.65;
    opacity = clamp01(opacity);

    const span = c.arcSpanDeg * (0.7 + 0.3 * scale);
    const startDeg = c.angle - span / 2;
    const endDeg = c.angle + span / 2;
    const arcPath = describeArc(cx, cy, radius, startDeg, endDeg);
    const innerRadius = radius + Number(g.doubleRingOffset);
    const innerArcPath = c.doubleRing
      ? describeArc(cx, cy, innerRadius, startDeg, endDeg)
      : null;
    const textureRadius = radius + Number(g.doubleRingOffset) / 2;
    const texturePath = c.dotTexture
      ? describeArc(cx, cy, textureRadius, startDeg, endDeg)
      : null;

    const envRadius = Math.min(48.5, radius + Number(g.envelopeRadiusOffset));
    const envPoint = pointOnCircle(cx, cy, envRadius, c.angle);
    const envelope = new WaveformEnvelope({
      profile: c.waveform,
      samples: c.samples,
      amplitude: c.amplitude,
      intensity: c.intensity,
      seed: c.eventId || c.category
    });
    const envelopeWidth = Number(g.envelopeWidth) * (0.65 + 0.35 * scale);
    const envelopeHeight = Number(g.envelopeHeight) * scale;
    const envelopePath = envelope.toPath({ width: envelopeWidth, height: envelopeHeight });
    const envelopeTransform =
      `translate(${envPoint.x.toFixed(2)} ${envPoint.y.toFixed(2)}) rotate(${c.angle.toFixed(2)})`;

    const iconPoint = pointOnCircle(cx, cy, radius, c.angle);
    const labelRadius = Math.min(49, radius + Number(g.labelRadiusOffset));
    const labelPoint = pointOnCircle(cx, cy, labelRadius, c.angle);

    let labelText = c.labelBase;
    if (c.suspected) labelText = `${labelText}（${this.labels.suspected || '疑似'}）`;
    if (c.count > 1) labelText += ` ×${c.count}`;

    const strokeWidth = Number(g.arcWidth) * Number(c.lineWidth) * (0.65 + 0.35 * scale);
    const dashArray = c.suspected ? this.suspectCfg.dashArray : null;

    return {
      ...c,
      labelText,
      opacity,
      scale,
      radius,
      arcSpanDeg: span,
      arcPath,
      innerArcPath,
      texturePath,
      textureRadius,
      envelopePath,
      envelopeTransform,
      envelopeRadius: envRadius,
      envelopeWidth,
      envelopeHeight,
      iconPoint,
      labelPoint,
      strokeWidth,
      dashArray,
      iconSize: Number(g.iconSize) || 1.4,
      labelFontSize: Number(g.labelFontSize) || 1.55
    };
  }

  /**
   * @param {Object[]} events
   * @param {number} [now]
   * @returns {Object[]} 视图模型
   */
  update(events = [], now = this.now()) {
    const list = (Array.isArray(events) ? events : []).filter((event) => {
      if (!event) return false;
      if (Number.isFinite(event.ttl) && event.timestamp + event.ttl <= now) return false;
      return true;
    });

    const described = list
      .map((event) => this._describe(event, now))
      .sort((a, b) => (b.priority - a.priority)
        || (b.timestamp - a.timestamp)
        || String(a.eventId).localeCompare(String(b.eventId)));

    // 按方向聚类：同类别 + 同盲道/疑似状态 + 角度接近
    // （盲道与普通脚步类别不同，永不合并）
    const tolerance = Number(this.clustering.angleToleranceDeg) || 16;
    const clusters = [];
    for (const d of described) {
      const found = clusters.find((c) => c.category === d.category
        && c.blind === d.blind
        && c.suspected === d.suspected
        && angularDistance(c.angle, d.angle) <= tolerance);
      if (found) {
        found.count += 1;
        found.eventIds.push(...d.eventIds);
        found.distance = Math.min(found.distance, d.distance);
        found.intensity = Math.max(found.intensity, d.intensity);
        found.priority = Math.max(found.priority, d.priority);
        found.timestamp = Math.max(found.timestamp, d.timestamp);
        found.ttl = Math.max(found.ttl, d.ttl);
      } else {
        clusters.push({ ...d, eventIds: [...d.eventIds] });
      }
    }

    const items = clusters
      .map((c) => this._toItem(c, now))
      .sort((a, b) => (b.priority - a.priority) || (b.timestamp - a.timestamp));

    const maxItems = Number(this.clustering.maxItems) || 12;
    this.items = items.slice(0, Math.max(0, maxItems));
    this._render();
    return this.items;
  }

  _build() {
    const doc = this.doc;
    if (!doc.getElementById(STYLE_ID)) {
      const style = doc.createElement('style');
      style.id = STYLE_ID;
      style.textContent = `
.snd-soundprint {
  position: fixed;
  inset: 0;
  z-index: 55;
  pointer-events: none;
}
.snd-soundprint[hidden] { display: none !important; }
.snd-soundprint svg { display: block; width: 100%; height: 100%; }
`;
      doc.head.appendChild(style);
    }
    const wrap = doc.createElement('div');
    wrap.className = 'snd-soundprint';
    wrap.setAttribute('aria-hidden', 'true');
    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${Number(this.geometry.viewBox) || 100} ${Number(this.geometry.viewBox) || 100}`);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    wrap.appendChild(svg);
    wrap.hidden = !this.enabled;
    this.mount.appendChild(wrap);
    this._wrap = wrap;
    this._svg = svg;
    this._render();
  }

  _render() {
    if (!this._svg || !this.doc) return;
    const doc = this.doc;
    const g = doc.createElementNS(SVG_NS, 'g');
    const [centerX, centerY] = this.geometry.center;

    // 低优先级先画，高优先级后画（叠在上面）
    const ordered = [...this.items].sort((a, b) => (a.priority - b.priority)
      || (a.timestamp - b.timestamp));

    for (const item of ordered) {
      const group = doc.createElementNS(SVG_NS, 'g');
      group.setAttribute('data-category', item.category);
      group.setAttribute('data-blind', item.blind ? '1' : '0');
      group.setAttribute('data-suspected', item.suspected ? '1' : '0');
      group.setAttribute('data-count', String(item.count));
      group.setAttribute('opacity', item.opacity.toFixed(3));

      const addPath = (d, opts = {}) => {
        if (!d) return;
        const path = doc.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', d);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', item.color);
        path.setAttribute('stroke-width', (opts.width || item.strokeWidth).toFixed(2));
        path.setAttribute('stroke-linecap', 'round');
        if (opts.dash) path.setAttribute('stroke-dasharray', opts.dash);
        if (opts.className) path.setAttribute('class', opts.className);
        group.appendChild(path);
      };

      addPath(item.arcPath, { dash: item.dashArray, className: 'snd-arc' });
      if (item.doubleRing && item.innerArcPath) {
        addPath(item.innerArcPath, { dash: item.dashArray, className: 'snd-arc-inner' });
      }
      if (item.dotTexture && item.texturePath) {
        addPath(item.texturePath, {
          width: Number(this.geometry.dotStrokeWidth) || 1.5,
          dash: String(this.geometry.dotDash || '0.6 1.8'),
          className: 'snd-arc-dots'
        });
      }

      // 声纹包络
      const env = doc.createElementNS(SVG_NS, 'path');
      env.setAttribute('d', item.envelopePath);
      env.setAttribute('fill', 'none');
      env.setAttribute('stroke', item.color);
      env.setAttribute('stroke-width', '0.45');
      env.setAttribute('stroke-linecap', 'round');
      env.setAttribute('stroke-linejoin', 'round');
      env.setAttribute('transform', item.envelopeTransform);
      env.setAttribute('class', 'snd-envelope');
      group.appendChild(env);

      // 图标（盲道菱形；喇叭三角；普通脚步圆点；喧闹三点）
      const s = Number(item.iconSize) || 1.4;
      const { x, y } = item.iconPoint;
      if (item.icon === 'diamond' || item.icon === 'triangle' || item.icon === 'dot') {
        let shape;
        if (item.icon === 'diamond') {
          shape = doc.createElementNS(SVG_NS, 'polygon');
          shape.setAttribute('points',
            `${x},${y - s} ${x + s},${y} ${x},${y + s} ${x - s},${y}`);
        } else if (item.icon === 'triangle') {
          shape = doc.createElementNS(SVG_NS, 'polygon');
          shape.setAttribute('points',
            `${x},${y - s} ${x + s},${y + s} ${x - s},${y + s}`);
        } else {
          shape = doc.createElementNS(SVG_NS, 'circle');
          shape.setAttribute('cx', x.toFixed(2));
          shape.setAttribute('cy', y.toFixed(2));
          shape.setAttribute('r', (s * 0.6).toFixed(2));
        }
        shape.setAttribute('fill', item.color);
        shape.setAttribute('class', 'snd-icon');
        group.appendChild(shape);
      } else if (item.icon === 'dots') {
        for (let k = -1; k <= 1; k++) {
          const dot = doc.createElementNS(SVG_NS, 'circle');
          const p = pointOnCircle(centerX, centerY, item.radius, item.angle + k * 3);
          dot.setAttribute('cx', p.x.toFixed(2));
          dot.setAttribute('cy', p.y.toFixed(2));
          dot.setAttribute('r', (s * 0.5).toFixed(2));
          dot.setAttribute('fill', item.color);
          dot.setAttribute('class', 'snd-icon');
          group.appendChild(dot);
        }
      }

      // 标签
      if (item.labelText) {
        const text = doc.createElementNS(SVG_NS, 'text');
        text.setAttribute('x', item.labelPoint.x.toFixed(2));
        text.setAttribute('y', item.labelPoint.y.toFixed(2));
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('dominant-baseline', 'middle');
        text.setAttribute('fill', item.color);
        text.setAttribute('font-size', (Number(item.labelFontSize) || 1.55).toFixed(2));
        text.setAttribute('font-family', '-apple-system, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif');
        if (item.blind) text.setAttribute('font-weight', '700');
        text.setAttribute('class', 'snd-label');
        text.textContent = item.labelText;
        group.appendChild(text);
      }

      g.appendChild(group);
    }

    while (this._svg.firstChild) this._svg.removeChild(this._svg.firstChild);
    this._svg.appendChild(g);
  }

  destroy() {
    if (this._wrap && this._wrap.parentNode) this._wrap.parentNode.removeChild(this._wrap);
    this._wrap = null;
    this._svg = null;
    this.items = [];
  }
}

export default SoundprintRenderer;
