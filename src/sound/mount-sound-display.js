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
    storage,
    onChange: options.onAccessibilityChange
  });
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
      subtitleRenderer.destroy();
      soundprintRenderer.destroy();
      mounted = null;
    }
  };
  return mounted;
}

export default mountSoundDisplay;
