# Part A · 声音字幕列表（Minecraft 风格）

> 对应需求：Part A。竖排滚动窄框，`声源：动作`，`<` `>` 方向箭头，淡出/合并防刷屏。
> 默认关闭，可用 `Alt+1` 或 `AccessibilityLayer` 打开（v2 需在地址后加 `?sound=v2`；默认是 legacy 的 `src/ui/soundHud.js`）。

> 在游戏里 v2 的字幕由真实事件驱动：`engine.js` 的 `sound:footstep` →
> `sound-event-adapter` → `SoundEventBus`；`traffic.js` 的 `sound:horn` → 汽车喇叭事件。
> 独立手动验证用 `tests/dual-mode-lab.html`。

## 1. 数据流

```
游戏状态 / 适配器
      │ publish(SoundEvent)
      ▼
SoundEventBus  ──去重(Deduplicator)/TTL/上限──▶  活动事件
      │                                           │
      │ getActive()                               ├─▶ SubtitleMapper  (subtitle_map.yaml 文案)
      ▼                                           │
SubtitleListRenderer ◀── PriorityScheduler ───────┘
      │ 行级合并 + 最多 maxLines 行
      ▼
DOM 竖向窄框
```

Part A 与 Part B 只共享 `SoundEventBus`，彼此不 import。

## 2. 行格式

`[方向箭头] 声源：动作/状态 [特殊标记]`

- 方向约定（相对听者）：`0°=正前`、`90°=右`、`-90°=左`、`±180°=正后`。
- 箭头：左 `<` 放行首，右 `>` 放行尾，正前用 `^`，正后用 `v`（可在 `format` 里改成省略）。
- 四类必需声源示例：

| 事件 | 输出 |
| --- | --- |
| 同学喧嚣（左） | `< 同学：喧闹` |
| 汽车短鸣笛（右） | `汽车：鸣笛 >` |
| 人行道普通脚步（前） | `^ 人行道：脚步声` |
| 盲道脚步声（右） | `【盲道】脚步声 >` |
| 盲道拐杖（左） | `< 盲道：导盲砖敲击` |
| 疑似盲道（左） | `< 盲道：疑似脚步声` |

> `format` 段由 `subtitle_map.yaml` 控制，例如改成省略正前箭头只需把 `front` 设为 `{text}`。

## 3. 盲道脚步的独立视觉编码（不只靠颜色）

- 正文里带 `【盲道】` 或 `盲道：` 文本标记；
- 行左边框 3px 黄色（`is-blind`）；
- 整行加粗；
- 疑似时再加虚线描边 + 斜体（`is-suspected`），文案里带 `疑似`。

因此色觉障碍或黑白显示下仍然可分辨。普通脚步永远不带 `is-blind`、不带 `【盲道】`。

## 4. 防刷屏

1. **总线级去重**（`Deduplicator`）：合并键
   `category | subCategory | sourceName | blindPathStatus | directionArrow`。
   窗口内（默认 900ms，类别可覆盖；同学喧闹 1200ms）重复事件合入同一 `eventId`，
   `mergeCount++` 并刷新 TTL，不产生新行。
2. **行级合并**（`SubtitleListRenderer`）：同 `category + 状态 + 箭头 + 文案` 的多条事件
   只画一行，保留最高优先级/最高强度/最新时间。
3. **排序与截断**：
   `priority 降序 → 剩余 TTL 降序 → intensity 降序 → timestamp 降序`，
   超过 `display.maxLines`（默认 8，可配 6~10）的条目丢弃。
4. **盲道与普通脚步永远不进同一行**：类别不同、状态不同，合并键必然不同（测试覆盖）。

## 5. 配置（src/config/subtitle_map.yaml）

| 键 | 说明 |
| --- | --- |
| `display.maxLines` | 最大行数，默认 8 |
| `display.position` | `top-left` / `top-right` / `bottom-left` / `bottom-right` |
| `display.widthPx` / `maxWidthPx` | 窄框宽度 |
| `display.background` / `borderColor` / `textColor` | 深色半透明背景、白色无衬线字 |
| `display.fontSizePx` / `lineHeight` | 字号与行高 |
| `display.fadeMs` | 剩余 TTL 小于该值时整行淡出（0.62 透明度） |
| `format.left/right/front/back` | 箭头与正文排版，`{text}` 是占位符 |
| `categories.<类别>.<子类>` | 文案模板；缺失时用 `default`，再缺失用 `声源：动作` 兜底 |

当前文案见 `subtitle_map.yaml`，已包含需求要求的：
`同学：喧闹 / 人群：交谈 / 同学：笑声`、
`汽车：鸣笛 / 汽车：长按喇叭 / 汽车：警示鸣笛`、
`人行道：脚步声 / 人行道：多人脚步`、
`盲道：脚步声 / 盲道：导盲砖敲击 / 【盲道】脚步声 / 盲道：疑似脚步声`
（另有 `盲道：疑似导盲砖敲击`）。

### 本地化

文案全部在 YAML 中，没有硬编码中文。复制一份 `subtitle_map.en.yaml` 并在
`config-loader.js` 里按语言切换，即可本地化（也可直接把文案改成英文）。
箭头/布局属于同一份配置，可一起换。

## 6. 开关与无障碍

- 默认关闭；`AccessibilityLayer` 打开 `subtitles` 时调用 `renderer.setEnabled(true)`。
- `Alt+1` 切换（快捷键在 `sound_map.yaml` 的 `accessibility.shortcuts` 中改）。
- 字幕是**辅助显示**，不是唯一通道：关闭后游戏仍靠空间音频与语音完成。
- 容器 `role="log" aria-live="off"`，避免与屏幕阅读器播报互相打断；
  屏幕阅读器播报仍走原 `ui/a11y.js`。
- 系统开启"减少动效"时，本模块没有动画，安全。

## 7. 相关文件

- `src/part-a-subtitles/subtitle-mapper.js`
- `src/part-a-subtitles/subtitle-list-renderer.js`
- `src/config/subtitle_map.yaml`
- 测试：`tests/subtitle-list.test.js`
- 手动演示：`tests/dual-mode-lab.html`
