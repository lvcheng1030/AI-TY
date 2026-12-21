/**
 * AccessibilityLayer —— 辅助显示层的总开关。
 *
 * 四个独立开关（默认全部关闭）：
 *   subtitles    Part A 字幕列表
 *   soundprint   Part B 声纹 HUD
 *   vibration    盲道/疑似盲道时的触觉振动
 *   audioCue     高优先级/盲道事件的短促提示音
 *
 * 另外负责：
 *   - 键盘快捷键（默认 Alt+1/2/3/4，配置可改）
 *   - localStorage 记住开关状态
 *   - 监听 SoundEventBus，不依赖任何具体渲染器实现
 *
 * 字幕与声纹可以任意组合开启，也可以同时关闭 —— 默认的听觉体验不受影响。
 */

const TOGGLES = ['subtitles', 'soundprint', 'vibration', 'audioCue'];

const DEFAULT_STORAGE_KEY = 'aity.soundA11y.v1';

function safeStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch (_) {
    return null;
  }
}

function isEditable(target) {
  if (!target) return false;
  const tag = String(target.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable === true;
}

/**
 * "Alt+Digit1" → { alt:true, ctrl:false, shift:false, meta:false, code:"Digit1" }
 * 也接受 "Alt+1" / "Alt+KeyS" 这类简写。
 */
export function parseShortcut(spec) {
  if (typeof spec !== 'string' || spec.trim() === '') return null;
  const parts = spec.split('+').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const codeRaw = parts[parts.length - 1];
  const mods = new Set(parts.slice(0, -1).map((m) => m.toLowerCase()));
  let code = codeRaw;
  if (/^[0-9]$/.test(codeRaw)) code = 'Digit' + codeRaw;
  else if (/^[a-zA-Z]$/.test(codeRaw)) code = 'Key' + codeRaw.toUpperCase();
  return {
    alt: mods.has('alt'),
    ctrl: mods.has('ctrl') || mods.has('control'),
    shift: mods.has('shift'),
    meta: mods.has('meta') || mods.has('cmd') || mods.has('win'),
    code
  };
}

export class AccessibilityLayer {
  /**
   * @param {Object} [options]
   * @param {import('../core/sound-event-bus.js').SoundEventBus|null} [options.soundBus]
   * @param {{setEnabled?:Function}|null} [options.subtitleRenderer]
   * @param {{setEnabled?:Function}|null} [options.soundprintRenderer]
   * @param {Object} [options.config] sound_map.yaml 的 accessibility 段
   * @param {Storage|null} [options.storage]
   * @param {Function} [options.vibrate]
   * @param {Function} [options.audioCue]
   * @param {Function} [options.onChange]
   */
  constructor(options = {}) {
    this.soundBus = options.soundBus || null;
    this.subtitleRenderer = options.subtitleRenderer || null;
    this.soundprintRenderer = options.soundprintRenderer || null;
    this.config = options.config || {};
    this.storage = options.storage !== undefined ? options.storage : safeStorage();
    this.onChange = typeof options.onChange === 'function' ? options.onChange : null;

    this._vibrate = typeof options.vibrate === 'function'
      ? options.vibrate
      : (pattern) => {
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            return navigator.vibrate(pattern);
          }
        } catch (_) { /* 忽略：无振动硬件的环境 */ }
        return false;
      };
    this._audioCue = typeof options.audioCue === 'function'
      ? options.audioCue
      : (event) => this._beep(event);

    this._state = { subtitles: false, soundprint: false, vibration: false, audioCue: false };
    const defaults = this.config.defaults || {};
    for (const name of TOGGLES) {
      if (typeof defaults[name] === 'boolean') this._state[name] = defaults[name];
    }
    this._load();
    this._applyRenderers();

    this._unsub = null;
    if (this.soundBus && typeof this.soundBus.subscribe === 'function') {
      this._unsub = this.soundBus.subscribe((event) => this.handleEvent(event));
    }
    this._keyHandler = null;
    this._audioCtx = null;
  }

  getState() {
    return { ...this._state };
  }

  isEnabled(name) {
    return Boolean(this._state[name]);
  }

  /**
   * @param {'subtitles'|'soundprint'|'vibration'|'audioCue'} name
   * @param {boolean} on
   * @returns {boolean} 是否设置成功
   */
  setEnabled(name, on) {
    if (!TOGGLES.includes(name)) return false;
    this._state[name] = Boolean(on);
    this._applyRenderers();
    this._save();
    if (this.onChange) {
      try { this.onChange(this.getState()); } catch (_) { /* 回调不应影响开关 */ }
    }
    return true;
  }

  toggle(name) {
    if (!TOGGLES.includes(name)) return false;
    return this.setEnabled(name, !this._state[name]);
  }

  _applyRenderers() {
    if (this.subtitleRenderer && typeof this.subtitleRenderer.setEnabled === 'function') {
      this.subtitleRenderer.setEnabled(Boolean(this._state.subtitles));
    }
    if (this.soundprintRenderer && typeof this.soundprintRenderer.setEnabled === 'function') {
      this.soundprintRenderer.setEnabled(Boolean(this._state.soundprint));
    }
  }

  _storageKey() {
    return this.config.storageKey || DEFAULT_STORAGE_KEY;
  }

  _load() {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(this._storageKey());
      if (!raw) return;
      const saved = JSON.parse(raw);
      for (const name of TOGGLES) {
        if (typeof saved[name] === 'boolean') this._state[name] = saved[name];
      }
    } catch (_) { /* 坏数据或禁用的存储 → 用默认值 */ }
  }

  _save() {
    if (!this.storage) return;
    try {
      this.storage.setItem(this._storageKey(), JSON.stringify(this._state));
    } catch (_) { /* 存储满/被禁用：忽略，不影响游戏 */ }
  }

  _isBlindEvent(event) {
    return event.isBlindPathFootstep === true || event.blindPathStatus === 'suspected';
  }

  /**
   * 被 soundBus 调用。也可在测试/演示里直接调用。
   * @param {Object} event
   */
  handleEvent(event) {
    if (!event) return;
    const blind = this._isBlindEvent(event);

    if (this._state.vibration && blind) {
      const patterns = this.config.vibrationPatterns || {};
      const pattern = event.blindPathStatus === 'suspected'
        ? patterns.blindSuspected
        : patterns.blindConfirmed;
      if (Array.isArray(pattern) && pattern.length > 0) {
        this._vibrate(pattern.map((n) => Number(n) || 0));
      }
    }

    if (this._state.audioCue) {
      const cfg = this.config.audioCue || {};
      const threshold = Number.isFinite(cfg.priorityThreshold) ? cfg.priorityThreshold : 60;
      if (blind || Number(event.priority) >= threshold) {
        this._audioCue(event);
      }
    }
  }

  /** 默认提示音：短促正弦 beep（懒创建 AudioContext，只在真正触发时） */
  _beep() {
    try {
      const AC = typeof AudioContext !== 'undefined'
        ? AudioContext
        : (typeof webkitAudioContext !== 'undefined' ? webkitAudioContext : null);
      if (!AC) return false;
      if (!this._audioCtx) this._audioCtx = new AC();
      const ctx = this._audioCtx;
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') ctx.resume();
      const cfg = this.config.audioCue || {};
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = Number(cfg.frequencyHz) || 880;
      gain.gain.value = Number(cfg.gain) || 0.05;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t0 = ctx.currentTime;
      osc.start(t0);
      osc.stop(t0 + (Number(cfg.durationMs) || 70) / 1000);
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * 处理键盘事件（可直接用于测试）。
   * @param {KeyboardEvent|Object} ev
   * @returns {boolean} 是否命中并处理
   */
  handleKeyDown(ev) {
    if (!ev) return false;
    if (isEditable(ev.target) && !ev.altKey) return false;
    const shortcuts = this.config.shortcuts || {};
    for (const name of TOGGLES) {
      const parsed = parseShortcut(shortcuts[name]);
      if (!parsed) continue;
      if (!!ev.altKey === parsed.alt
        && !!ev.ctrlKey === parsed.ctrl
        && !!ev.shiftKey === parsed.shift
        && !!ev.metaKey === parsed.meta
        && ev.code === parsed.code) {
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        if (!ev.repeat) this.toggle(name);
        return true;
      }
    }
    return false;
  }

  /**
   * 挂到 window 上。
   * @param {Window|EventTarget|null} win
   * @returns {() => void}
   */
  attachKeyboard(win) {
    if (!win || typeof win.addEventListener !== 'function') return () => {};
    if (this._keyHandler) return () => {};
    this._keyHandler = (ev) => this.handleKeyDown(ev);
    win.addEventListener('keydown', this._keyHandler);
    return () => {
      if (!this._keyHandler) return;
      win.removeEventListener('keydown', this._keyHandler);
      this._keyHandler = null;
    };
  }

  destroy() {
    if (typeof this._unsub === 'function') this._unsub();
    this._unsub = null;
    if (this._keyHandler) this._keyHandler = null;
    if (this._audioCtx && typeof this._audioCtx.close === 'function') {
      try { this._audioCtx.close(); } catch (_) { /* ignore */ }
    }
    this._audioCtx = null;
  }
}

export default AccessibilityLayer;
