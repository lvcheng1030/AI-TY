/**
 * Part A · 声音事件 → 字幕文本
 *
 * 文案全部来自 subtitle_map.yaml；方向箭头格式也来自配置。
 * 找不到模板时退回「声源：动作」，保证新增类别至少能显示，不会空白。
 */

import { directionFromAngle } from '../core/sound-event-schema.js';

const DEFAULT_FORMAT = {
  left: '< {text}',
  right: '{text} >',
  front: '^ {text}',
  back: '{text} v'
};

const ARROW_TO_KEY = { '<': 'left', '>': 'right', '^': 'front', 'v': 'back' };

export class SubtitleMapper {
  /**
   * @param {Object} options
   * @param {Object} [options.subtitleMap] subtitle_map.yaml
   * @param {Object} [options.soundMap] sound_map.yaml
   */
  constructor(options = {}) {
    this.subtitleMap = options.subtitleMap || {};
    this.soundMap = options.soundMap || {};
    this.format = { ...DEFAULT_FORMAT, ...(this.subtitleMap.format || {}) };
    this.directionCfg = this.soundMap.direction || {};
  }

  /**
   * @param {Object} event SoundEvent
   * @returns {{category:string, subCategory:string, text:string, formatted:string,
   *   arrowKey:'left'|'right'|'front'|'back', arrow:string, directionAngle:number,
   *   blindPath:boolean, suspected:boolean, priority:number}}
   */
  map(event = {}) {
    const category = event.category || 'unknown';
    const subCategory = event.subCategory || 'default';
    const suspected = event.blindPathStatus === 'suspected';
    const catTemplates = (this.subtitleMap.categories || {})[category] || {};

    let template = null;
    if (suspected) {
      // 盲道疑似：优先专用模板（如 suspected_cane），再退回通用 suspected
      const specific = catTemplates['suspected_' + subCategory];
      template = specific !== undefined ? specific : catTemplates.suspected;
    }
    if (template === undefined || template === null) {
      template = catTemplates[subCategory];
    }
    if (template === undefined || template === null) {
      template = catTemplates.default;
    }
    if (template === undefined || template === null) {
      const cat = (this.soundMap.categories || {})[category] || {};
      const source = event.sourceName || cat.label || '声音';
      const action = event.actionText || subCategory;
      template = suspected ? `${source}：疑似${action}` : `${source}：${action}`;
    }

    const dir = directionFromAngle(event.directionAngle, this.directionCfg);
    const arrowKey = ARROW_TO_KEY[event.directionArrow] || dir.key;
    const arrow = event.directionArrow || dir.arrow;
    const fmt = this.format[arrowKey] !== undefined ? this.format[arrowKey] : '{text}';
    const formatted = String(fmt).replace('{text}', String(template));

    return {
      category,
      subCategory,
      text: String(template),
      formatted,
      arrowKey,
      arrow,
      directionAngle: Number.isFinite(Number(event.directionAngle)) ? Number(event.directionAngle) : 0,
      blindPath: Boolean(event.isBlindPathFootstep),
      suspected,
      priority: Number(event.priority) || 0
    };
  }
}

export default SubtitleMapper;
