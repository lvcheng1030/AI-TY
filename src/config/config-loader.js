/**
 * 配置加载器 —— 运行时从 ./src/config/ 读取外部化配置。
 *
 * 浏览器里用 fetch（必须通过 http://localhost 访问，file:// 不行）；
 * 测试里可以传入自己的 fetchImpl 或直接读文件。
 */

import { parseYaml } from './simple-yaml.js';

async function fetchText(url, fetchImpl) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch 不可用：' + url);
  const res = await fetchImpl(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`加载失败 ${res.status} ${url}`);
  return res.text();
}

/**
 * 加载三份配置。
 * @param {Object} [options]
 * @param {string} [options.baseUrl] 配置目录 URL（以 / 结尾）
 * @param {Function} [options.fetchImpl]
 * @returns {Promise<{soundMap:Object, subtitleMap:Object, soundprintStyle:Object}>}
 */
export async function loadConfigs(options = {}) {
  const baseUrl = options.baseUrl || new URL('./', import.meta.url).href;
  const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl) throw new Error('没有可用的 fetch，无法加载声音配置');

  const [soundYaml, subtitleYaml, styleJson] = await Promise.all([
    fetchText(baseUrl + 'sound_map.yaml', fetchImpl),
    fetchText(baseUrl + 'subtitle_map.yaml', fetchImpl),
    fetchText(baseUrl + 'soundprint_style.json', fetchImpl)
  ]);

  return {
    soundMap: parseYaml(soundYaml),
    subtitleMap: parseYaml(subtitleYaml),
    soundprintStyle: JSON.parse(styleJson)
  };
}

export default { loadConfigs };
