# 盲道脚步声分类与双模态差异化规则

> 对应需求：三、盲道脚步声强制区分规则。
> 目标：在字幕文本、声纹形状/纹理/优先级上都与普通脚步明显不同；
> 不确定时明确标记“疑似”，不能把普通脚步误报成盲道。

## 1. 输入特征

`BlindPathClassifier.classify(features)` 接收：

| 字段 | 取值 | 来源 |
| --- | --- | --- |
| `surfaceType` | `tactile` / `concrete` / `grass` / ... / `unknown` | 玩家当前路面（`player.getState().surface`）或场景探测结果 |
| `transientType` | `sharp` / `burst` / `soft` / `sustained` | 瞬态特性：短促硬质敲击为 `sharp` |
| `frequencyBand` | `high` / `mid` / `low` / `broad` | 反射声主要频段；导盲砖/凸点为 `high` |
| `clickiness` | 0~1 | 敲击感（拐杖 0.9，水泥脚步 0.3，草地 0.15） |
| `rhythmStability` | 0~1 | 节奏稳定度（均匀步频/拐杖节奏高） |
| `reflection` | `crisp` / `dull` / `bright` | 硬质表面反射脆，松散表面发闷 |
| `isCaneTap` | boolean | 拐杖敲击（盲道/导盲砖敲击） |

适配器（`src/sound/sound-event-adapter.js`）在游戏里按真实状态填充这些特征：
tactile → sharp/high/clickiness 0.95；concrete → soft/mid/0.3；grass → soft/low/0.15。
脚步由 `engine.js` 的 `sound:footstep` 事件驱动（与真实脚步音频严格同步），
喇叭由 `traffic.js` 的 `sound:horn` 驱动 —— 这是 v2 与小组 `main` 现有事件源的兼容接线。

## 2. 决策规则（宁可不报，不可误报）

1. **路面已知时以路面为准**
   - `surfaceType === 'tactile'` → 确认盲道（`confirmed`），confidence ≈ 0.96（拐杖 0.98）。
   - 已知普通路面（concrete / brick / grass / soil / …）→ `normal`，confidence ≈ 0.03。
   - 音频特征不覆盖已知路面：水泥面即使声音很脆，也不会被标成盲道。
2. **路面未知时看音频特征，但最高只判"疑似"**
   ```
   score = 0.30·[transient=sharp]
         + 0.25·[band=high]
         + 0.20·clickiness
         + 0.15·rhythmStability
         + 0.10·[…reflection crisp/bright]
   ```
   - `score >= 0.55` → `isBlindPathFootstep=true, blindPathStatus='suspected'`，confidence = score。
   - `score < 0.55` → `normal`（不是盲道）。
   - 即使 `score >= 0.80`，也仍只标 `suspected`（surface 未确认，不冒进）；`reasons` 加
     `strongAudioEvidence:surfaceUnconfirmed`。
3. 阈值/权重都来自 `sound_map.yaml` 的 `classifier` 段，可调；代码不写死。

输出：
```js
{ isBlindPathFootstep: true|false, blindPathStatus: 'confirmed'|'suspected'|'normal',
  confidence: 0..1, reasons: string[] }
```
`isBlindPathFootstep=true` 时，`blindPathStatus` 区分确认/疑似。

## 3. 场景对照

| 场景 | surface | 结果 | 字幕 | HUD |
| --- | --- | --- | --- | --- |
| 踩在导盲砖上 | tactile | 确认 盲道 | `【盲道】脚步声` | 双环 + 点阵 + 菱形 + 标签「盲道」+ 高优先级 |
| 水泥/草地脚步 | concrete/grass | 普通 | `人行道：脚步声` | 单环 + 脉冲 + 圆点 + 标签「脚步」+ 低优先级 |
| 未知路面，强高频瞬态 | unknown | **疑似** | `盲道：疑似脚步声` | 虚线弧 + 半透明 + 菱形 + 标签「盲道（疑似）」 |
| 未知路面，特征弱 | unknown | 普通 | 由适配器按普通处理 | 同普通 |
| 盲道上拐杖敲击 | tactile + isCaneTap | 确认 盲道 | `盲道：导盲砖敲击` | 双环 + 点阵 + 菱形 |
| 拐杖、表面未知 | unknown + isCaneTap | 疑似 | `盲道：疑似导盲砖敲击` | 虚线 + 「疑似」 |

## 4. 双重强制编码

### Part A（文本，不只颜色）
- 盲道字幕含 `【盲道】` 或 `盲道：` 文本前缀；
- 行有左边框 + 粗体；疑似再加虚线描边 + 斜体，文案含“疑似”；
- 普通脚步文案是 `人行道：脚步声`，与盲道不同类别、不同合并键。

### Part B（形状/纹理/优先级，不只颜色）
- 盲道：双环 (`doubleRing`)、点阵弧 (`dotTexture`)、菱形图标、标签「盲道」、优先级 70；
- 普通：单环、无点阵、圆点图标、标签「脚步」、优先级 20；
- 疑似：虚线 (`dashArray`)、透明度 ×0.55、标签带「疑似」；
- 聚类永不跨类别/状态合并（盲道与普通同时出现时各自独立）。

## 5. 防误报与已知限制

- 已知路面上音频特征不会推翻路面判断 —— 避免"水泥地声音很脆被误标盲道"。
- 未知路面只给疑似 —— 宁可让工程师复核，也不制造假确认。
- 当前实现依赖游戏中 `player.js` 给出的 `surface`；若未来加入纯音频设备识别，
  必须重新评估阈值并补充噪音样本测试。
- 真实场景中的雨声、鞋底材质等会改变瞬态与反射特征；目前 `clickiness/rhythmStability`
  是适配器近似值，不是声学信号实时测量。这一限制应在后续工作中标注。

## 6. 测试

`tests/blind-path-classifier.test.js` 覆盖：
- tactile 确认、concrete/grass 普通；
- unknown 强特征 → 只判疑似（不确认）；
- unknown 弱特征 → 普通；
- 拐杖：盲道上确认、未知路面疑似。

`tests/subtitle-list.test.js` 与 `tests/soundprint-renderer.test.js` 覆盖双模态差异化；
`tests/dual-mode.test.js` 覆盖同时出现与开关独立性。
