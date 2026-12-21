import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYaml } from '../src/config/simple-yaml.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '..');

export function loadRepoConfigs() {
  const soundMap = parseYaml(fs.readFileSync(path.join(repoRoot, 'src/config/sound_map.yaml'), 'utf8'));
  const subtitleMap = parseYaml(fs.readFileSync(path.join(repoRoot, 'src/config/subtitle_map.yaml'), 'utf8'));
  const soundprintStyle = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'src/config/soundprint_style.json'), 'utf8')
  );
  return { soundMap, subtitleMap, soundprintStyle };
}

/** 内存版 Storage，用于测试开关持久化 */
export function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
    _dump() { return Object.fromEntries(data); }
  };
}
