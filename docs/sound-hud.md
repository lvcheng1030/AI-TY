# 双模态环境声音显示系统（Sound HUD）

> Part A：字幕列表（Minecraft 式） · Part B：声纹方向 HUD（三角洲式）
> 两者共享同一条 `SoundEventBus`，都是**可独立开关、默认关闭**的辅助显示层。
> 关掉时游戏照常运行 —— 纯听觉，没有任何纯视觉依赖。

---

## 1. 总体架构

```
  游戏世界（脚步 / 盲杖 / 汽车喇叭 / 环境声源）
        │
        ▼   bus.emit('sound:footstep' | 'sound:horn' | EVENTS.CANE_PROBE)
   ┌───────────────────────────────────────────────┐
   │  SoundEventBus  (src/audio/soundEvents.js)     │
   │   · 规范化 SoundEvent                            │
   │   · 去重合并 / TTL 过期 / 优先级上限淘汰            │
   │   · BlindPathClassifier（盲道 vs 普通脚步）        │
   │   · SubtitleMapper（数据驱动文本）                 │
   │   · WaveformEnvelope（按 profile 产包络）          │
   └───────────────────────────────────────────────┘
        │ 发布 / subscribe(events[])
        ├───────────────────────────┐
        ▼                           ▼
   Part A SubtitleListRenderer   Part B SoundprintRenderer
   （DOM 竖排字幕，8 行）          （Canvas 360° 方向弧 + 波形包络）
        │                           │
        └───────────┬───────────────┘
                    ▼
            AccessibilityLayer（4 个开关 / localStorage / 快捷键）
```

文件：

| 文件 | 职责 |
|---|---|
| `src/audio/soundEvents.js` | SoundEventBus、BlindPathClassifier、SubtitleMapper、WaveformEnvelope、事件构造器 |
| `src/ui/soundHud.js` | SubtitleListRenderer、SoundprintRenderer、AccessibilityLayer |
| `content/sound-config.json` | 映射 / 阈值 / 颜色 / 图标 / 最大行数 / TTL / 优先级（全部外置） |
| `src/audio/engine.js` | 每次脚步触发 `bus.emit('sound:footstep', { surface })` |
| `src/world/traffic.js` | 鸣笛时 `emit('sound:horn', {x,z,long})` |
| `src/main.js` | 事件源接线 + 环境声源 1.2s 采样 + 每帧 `tick` |

---

## 2. 统一 SoundEvent Schema

```ts
interface SoundEvent {
  eventId: string;          // 'se_1'…
  category: string;         // crowd | traffic | horn | footstep | blindpath | tactile_turn | cane | wind | bell | door | page_turn | writing
  subCategory: string;
  sourceName: string;       // 汽车 / 同学 / 盲道 / 人行道
  actionText: string;
  subtitleTag: string;      // '' | '（疑似）'
  directionAngle: number;   // -180..180，0=正前，正=右
  directionLabel: 'L'|'C'|'R';
  distance: number;
  intensity: number;        // 0..1
  confidence: number;       // 0..1
  waveformProfile: string;  // spike | cloud | pulse | sharpPulse | ripple | ping
  frequencyBand: string;    // low | low-mid | mid | high | broad
  transientType: string;    // short | sustained | spike
  duration: number;         // ms
  surfaceType: string|null; // tactile | concrete | grass
  isBlindPathFootstep: boolean;
  priority: number;         // 0..100
  timestamp: number;
  sourcePosition: {x,z}|null;
  ttl: number;              // ms
}
```

## 3. 盲道脚步声：强制区分规则

`classifyFootstep(surfaceType)`：

| 输入 | isBlindPathFootstep | confidence | 字幕 |
|---|---|---|---|
| `tactile` | `true` | 0.92 | `盲道：脚步声` / `【盲道】脚步声` … |
| `concrete` / `grass` | `false` | 0.88 | `人行道：脚步声` |
| 未知表面 | `true`（疑似） | < 0.6 | `盲道：疑似脚步声`（带「（疑似）」标签） |

- 声学特征：盲道 = 硬质导盲砖、短促高频瞬态（`frequencyBand: high`, `transientType: short`）；
  普通水泥 = `low-mid`
- 盲道脚步 **priority 72 > 普通脚步 30**
- 去重 key = `category|subCategory|方向桶` → **盲道和普通脚步永远不会被合并**
- Part A 的独立视觉编码：黄色粗体 + 左边框 + `【盲道】` 前缀文字（不只靠颜色）
- Part B 的独立视觉编码：**双环弧 + 菱形刻度 + 「盲道」文字标签**；疑似用虚线弧 + `盲道 · 疑似`

## 4. Part A · 字幕列表

- 左下角，深色半透明窄框，最多 8 行（`subtitle.maxRows`）
- 行格式：

```
< 同学：喧闹
汽车：鸣笛 >
【盲道】脚步声 >
盲道：疑似脚步声
^ 风：风声
```

- 箭头：左 `<` 在**行首**，右 `>` 在**行尾**，正前省略，正后 `v`
- 排序：priority ↓ → 剩余 TTL ↓ → intensity ↓；超出 `maxRows` 淘汰
- 合并：同 `category|subCategory|方向桶` 在 `mergeWindowMs`(900ms) 内重复 → 刷新 `timestamp/ttl`、`count++`，不新增行

## 5. Part B · 声纹方向 HUD

- 屏幕中心留空，只在半径 `min(w,h)*0.33` 的环上画方位弧（360°）
- 每个声源：
  - **方向弧**：方位角 ± 弧长（弧长随 intensity/距离）
  - **波形包络**：沿弧向外的小柱，`envelopeFor(profile, phase, seed)`
  - **距离衰减**：`nearness = 1 - (d-near)/(far-near)` → 弧长 / 柱高 / 透明度 / 线宽都随它变
- 多源：按方向 ±18° 聚类；按 priority 升序绘制（高的覆盖在上）；最多 8 组
- 各 profile 差异：

| 类型 | profile | 颜色 |
|---|---|---|
| 汽车喇叭 | `spike` 高振幅尖峰 | 红 `#ff4a4a`，priority 90 |
| 同学喧闹 | `cloud` 宽而密 | 青 `#59c9c0` |
| 普通脚步 | `pulse` 短促低弧 | 灰蓝 `#aebdd0`，priority 30 |
| 盲道脚步 | `sharpPulse` 尖峰 + 双环菱形 | 黄 `#ffd166`，priority 72 |
| 盲杖敲击 | `sharpPulse` | 亮黄 `#ffe08a`，priority 82 |
| 风 / 车流 / 门 / 铃 | `ripple` / `ripple` / `pulse` / `ping` | 见 config |

## 6. AccessibilityLayer

| 开关 | 快捷键 | 说明 |
|---|---|---|
| 字幕 | `V` | Part A |
| 声纹 | `B` | Part B |
| 振动 | `N` | `navigator.vibrate`，priority ≥ 70 时触发 |
| 音频提示 | `M` | 新事件 priority ≥ 60 时短促提示音 |

- 默认全部 **false**（配置 `a11y.defaults`）
- 状态存 `localStorage['blindbox.a11y.v1']`
- 右上角有一个 4 复选框的小面板，也可用键盘切换
- 两个渲染层互不依赖：可只开 A、只开 B、全开、全关

## 7. 事件源

| 来源 | 事件 |
|---|---|
| 脚步（引擎 `playFootstep`） | `bus.emit('sound:footstep', { surface })` → `sounds.footstepEvent`；`surface=tactile_turn` 时类别为 `tactile_turn`（「盲道：提示砖」） |
| 盲杖（`CANE_PROBE`） | `sounds.caneEvent(state)` |
| 汽车喇叭（traffic） | `bus.emit('sound:horn', {x,z,long})` → `sounds.hornEvent` |
| 环境声源（emitters） | main 每 1.2 秒采样：crowd→同学，traffic_low→车流，wind→风，bike_bell→铃 |
| 阅览室翻书 / 写字（`readingRoom.js`） | 发生时才发：page_turn→阅览室翻书，writing→阅览室写字 |

要加新声源：`sounds.publish({ category, directionAngle, distance, ... })` 即可，两个渲染层自动显示。

---

## 8. 测试

- `_snd_test.mjs`：13 项（分类 / 去重 / 方向箭头 / TTL / 包络 / schema）全过
- `_hud_test.mjs`：8 项（开关默认关闭、字幕文本、盲道 class、单独关闭）全过

---

## 9. 盲道声纹的方向（2026-12-21，legacy 声层）

盲道脚步（`blindpath` / `tactile_turn`）和在盲道上敲杖（`cane`）的方向弧不再固定指正前，
而是顺着最近一段盲道的走向（相对玩家朝向折回 -90°..90°）。

- 实现：`sounds.blindPathAngle(playerState)`；在 `footstepEvent`（盲道与提示砖）和
  `caneEvent`（站在盲道上时）里使用；
- 反应速度：`main.js` 每帧调用 `sounds.refreshBlindDirections(playerState)` 重算活跃盲道事件的方向，
  原地转身时声纹下一帧就跟上，不再等下一步脚步声（此前最多滞后 1.1 秒）；
- 普通脚步、离盲道时的敲杖仍为 0（不表达方向）。
