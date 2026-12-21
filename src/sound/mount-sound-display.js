/**
 * 双模态辅助显示的唯一装配入口（只做接线）。
 *
 * 读外部配置 → 建 SoundEventBus → 建 Part A/B 渲染器 → 建 AccessibilityLayer
 * → 建游戏事件适配器。默认所有辅助层关闭，玩家用 Alt+1/2/3/4 打开。
 */

import { loadConfigs } from '../config/config-loader.js';
import { SoundEventBus } from '../core/sound-event-bus.js';
import { BlindPathClassifier } from '../core/blind-path-classifier.js';
import { PriorityScheduler } from '../core/priority-scheduler.js';
import { SubtitleMapper } from '../part-a-subtitles/subtitle-mapper.js';
import { SubtitleListRenderer } from '../part-a-subtitles/subtitle-list-renderer.js';
import { SoundprintRenderer } from '../part-b-soundprint/soundprint-renderer.js';
import { AccessibilityLayer } from '../accessibility/accessibility-layer.js';
import { createSoundEventAdapter } from './sound-event-adapter.js';

let mounted = null;

/**
 * v2 辅助层的屏幕开关面板（右上角）。
 * legacy 有它自己的面板；v2 启用时 legacy 不初始化，所以这里补一个等价入口，
 * 键盘 Alt+1/2/3/4 仍然可用。
 */
function createControlPanel(doc, accessibility, config, onChange) {
  const styleId = 'snd-a11y-panel-style';
  if (!doc.getElementById(styleId)) {
    const style = doc.createElement('style');
    style.id = styleId;
    style.textContent = `
.snd-a11y-panel {
  position: fixed; top: 12px; right: 12px; z-index: 80;
  margin: 0; padding: 6px 8px 7px;
  display: flex; flex-wrap: wrap; gap: 4px 10px;
  align-items: center;
  background: rgba(8, 10, 14, 0.62);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 6px;
  color: #f2f4f8;
  font: 12px/1.4 -apple-system, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
  pointer-events: auto;
}
.snd-a11y-panel legend {
  padding: 0 4px; font-size: 11px; color: rgba(242, 244, 248, 0.72);
}
.snd-a11y-panel label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
.snd-a11y-panel input { margin: 0; }
`;
    doc.head.appendChild(style);
  }

  const shared = config || {};
  const shortcuts = shared.shortcuts || {};
  const panel = doc.createElement('fieldset');
  panel.className = 'snd-a11y-panel';
  panel.setAttribute('aria-label', '声音辅助显示开关');
  const legend = doc.createElement('legend');
  legend.textContent = '声音辅助';
  panel.appendChild(legend);

  const boxes = {};
  const items = [
    ['subtitles', '字幕'],
    ['soundprint', '声纹'],
    ['vibration', '振动'],
    ['audioCue', '提示音']
  ];
  for (const [name, label] of items) {
    const wrap = doc.createElement('label');
    const input = doc.createElement('input');
    input.type = 'checkbox';
    input.dataset.sndToggle = name;
    input.title = shortcuts[name] || '';
    input.addEventListener('change', () => accessibility.setEnabled(name, input.checked));
    wrap.appendChild(input);
    wrap.appendChild(doc.createTextNode(label));
    panel.appendChild(wrap);
    boxes[name] = input;
  }

  function sync(state) {
    for (const name of Object.keys(boxes)) boxes[name].checked = !!state[name];
  }
  sync(accessibility.getState());
  accessibility.onChange = (state) => {
    sync(state);
    if (typeof onChange === 'function') onChange(state);
  };
  doc.body.appendChild(panel);

  return {
    el: panel,
    sync,
    destroy() {
      if (panel.parentNode) panel.parentNode.removeChild(panel);
    }
  };
}

/**
 * @param {Object} [options]
 * @param {Document} [options.doc]
 * @param {Window} [options.win]
 * @param {string} [options.baseUrl]
 * @param {Function} [options.fetchImpl]
 * @param {Function} [options.onEvent]
 * @param {Storage|null} [options.storage]
 * @returns {Promise<Object>}
 */
export async function mountSoundDisplay(options = {}) {
  const doc = options.doc || (typeof document !== 'undefined' ? document : null);
  const win = options.win || (typeof window !== 'undefined' ? window : null);
  if (!doc) return { ok: false, reason: 'no-dom' };
  if (mounted) return mounted;

  const configs = await loadConfigs({
    baseUrl: options.baseUrl,
    fetchImpl: options.fetchImpl
  });

  const soundBus = new SoundEventBus({ soundMap: configs.soundMap });
  const classifier = new BlindPathClassifier(configs.soundMap.classifier || {});
  const mapper = new SubtitleMapper({
    subtitleMap: configs.subtitleMap,
    soundMap: configs.soundMap
  });
  const scheduler = new PriorityScheduler({
    maxLines: (configs.subtitleMap.display || {}).maxLines
  });

  const subtitleRenderer = new SubtitleListRenderer({
    mount: doc.body,
    config: configs.subtitleMap,
    mapper,
    scheduler,
    doc
  });
  const soundprintRenderer = new SoundprintRenderer({
    mount: doc.body,
    style: configs.soundprintStyle,
    doc
  });
  subtitleRenderer.setEnabled(false);
  soundprintRenderer.setEnabled(false);

  let storage = options.storage;
  if (storage === undefined) {
    try { storage = typeof localStorage !== 'undefined' ? localStorage : null; } catch (_) { storage = null; }
  }

  const accessibility = new AccessibilityLayer({
    soundBus,
    subtitleRenderer,
    soundprintRenderer,
    config: configs.soundMap.accessibility || {},
    storage
  });
  const controlPanel = createControlPanel(
    doc,
    accessibility,
    configs.soundMap.accessibility || {},
    options.onAccessibilityChange
  );
  const detachKeyboard = accessibility.attachKeyboard(win);

  const adapter = createSoundEventAdapter({
    soundBus,
    classifier,
    soundMap: configs.soundMap
  });

  let unsubMirror = null;
  if (typeof options.onEvent === 'function') {
    unsubMirror = soundBus.subscribe((event) => {
      if (event) options.onEvent(event);
    });
  }

  // 100ms 轮询：处理 TTL 过期 / 淡出，不依赖每帧 rAF
  const timer = setInterval(() => {
    const active = soundBus.getActive();
    subtitleRenderer.update(active);
    soundprintRenderer.update(active);
  }, 100);

  mounted = {
    ok: true,
    soundBus,
    classifier,
    mapper,
    scheduler,
    subtitleRenderer,
    soundprintRenderer,
    accessibility,
    controlPanel,
    adapter,
    configs,
    update() {
      const active = soundBus.getActive();
      subtitleRenderer.update(active);
      soundprintRenderer.update(active);
    },
    stop() {
      clearInterval(timer);
      if (typeof unsubMirror === 'function') unsubMirror();
      detachKeyboard();
      adapter.dispose();
      accessibility.destroy();
      controlPanel.destroy();
      subtitleRenderer.destroy();
      soundprintRenderer.destroy();
      mounted = null;
    }
  };
  return mounted;
}

export default mountSoundDisplay;
