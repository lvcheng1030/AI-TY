# Part B · 方向声纹 / 声波 HUD（三角洲行动风格）

> 对应需求：Part B。360° 方向环 / 指向弧、声纹包络、距离衰减、多声源聚类；
> 不遮挡中心视野；默认关闭，可用 `Alt+2` 打开（v2 默认启用；`?sound=legacy` 才切回 `src/ui/soundHud.js`）。

## 1. 形态与安全区

- 全屏覆盖层（`pointer-events:none`，不挡操作），中间是一个以屏幕中心为圆心的
  **方位环**。几何参数在 `soundprint_style.json` 的 `geometry`：
  - `center = [50, 50]`（viewBox 100×100）
  - `safeZoneRadius = 28`：中心 28% 半径内不画任何东西，保证中心视野干净
  - 弧半径随距离在 `baseRadius=32`（近）到 `maxRadius=42`（远）之间变化
- 角度约定：`0° = 正前（屏幕上方）`，顺时针为正；`90°` 在右，`-90°` 在左，`±180°` 在正后。
- 方向弧的跨度、颜色、线宽、波形形状、图标、标签全部来自 `soundprint_style.json`。

## 2. 每个声源画什么

| 元素 | 说明 |
| --- | --- |
| 方向弧 | SVG 圆弧，起止角 = `angle ± span/2`；近则更靠内、更粗、更亮 |
| 声纹包络 | `WaveformEnvelope` 生成的折线，切向放在弧外侧，按类别形状不同 |
| 距离衰减 | `t=(distance-3)/(18-3)`：越近 `radius` 越小、`scale` 越大、`opacity` 越高 |
| 强度 | 改变包络振幅与优先级；优先级决定绘制层级（高的盖在上面） |
| 图标 | 盲道菱形、喇叭三角、普通脚步圆点、喧闹三点 |
| 标签 | 盲道显示 `盲道`；疑似显示 `盲道（疑似）`；同类聚类显示 `×N` |

## 3. 声纹差异化（不只靠颜色）

| 类别 | 波形 profile | 弧度 | 图标 | 备注 |
| --- | --- | --- | --- | --- |
| 汽车喇叭 | `spike`：中间高振幅尖峰/长条爆发 | 42° | 三角 | 红色系、优先级 80 |
| 同学喧闹 | `cloud`：宽而密集的低中振幅 | 80° | 三点 | 方向较弥散，优先级 35 |
| 普通脚步 | `pulse`：低矮短脉冲 | 30° | 圆点 | 优先级 20 |
| 盲道脚步 | `tactile_spike`：多个尖锐高频瞬态 + 规律刻点 | 40° | 菱形 | **双环 + 点阵凸点纹理**，优先级 70 |
| 盲道拐杖 | 同 `footstep_blind`（`subCategory=cane`） | 40° | 菱形 | 标签“盲道”，字幕“导盲砖敲击” |
| 疑似盲道 | `tactile_spike`/同类别形状 | 40° | 菱形 | **虚线弧 + 半透明 + 标签含“疑似”** |

- 盲道与普通脚步除了颜色不同，还同时满足：
  - 双环（`doubleRing=true`，内环半径 +2.4）
  - 内环中线的点阵纹理（`dotTexture=true`，`stroke-dasharray` 点线）
  - 图标形状不同（菱形 vs 圆点）
  - 标签不同（`盲道` vs `脚步`）
  - 优先级不同（70 vs 20）
- 疑似：所有弧改用 `suspected.dashArray`（默认 `4 3`），整体透明度乘 0.55，标签带“（疑似）”。
  它仍是独立的盲道类别，不会被普通脚步吸收。

## 4. 多声源、聚类与过载保护

- **聚类**：同 `category`、同 `blind`、同 `suspected` 状态、角度差 ≤ `clustering.angleToleranceDeg`（16°）
  的事件合并成一个方向项，`count` 累加、标签显示 `×N`，距离取最近、强度/优先级取最大。
  不同类别（尤其盲道 vs 普通脚步）永不合并。
- `clustering.maxItems`（12）限制最多显示项数，超出时保留优先级高的。
- 绘制顺序按优先级升序 → 高优先级叠在最上面（视觉不打架）。
- 每个方向项只画一条弧+一个包络+一个图标+一个标签，多源重叠时不会变成"一坨"。

## 5. 配置（src/config/soundprint_style.json）

| 段 | 说明 |
| --- | --- |
| `geometry` | 中心、安全区、基半径/最大半径、弧宽、双环偏移、点阵 dash、包络位置与尺寸、标签字号、图标尺寸 |
| `distance` | 远近阈值、近/远缩放、近/远透明度 |
| `clustering` | `maxItems`、角度容差 |
| `suspected` | 虚线 dash、透明度倍数 |
| `labels` | `blind: "盲道"`、`suspected: "疑似"`（本地化时改这里） |
| `categories.<类别>` | 颜色、波形 profile、弧跨、基础透明度、图标、标签、采样数、振幅、线宽、是否双环/点阵 |
| `default` | 未配置类别时的兜底样式（新增类别可暂用） |

## 6. 代码结构

- `WaveformEnvelope`（`src/part-b-soundprint/waveform-envelope.js`）
  - 纯函数、可复现（seed=eventId）。
  - `build()` 返回 0~1 数组；`toPath({width,height})` 返回 SVG 折线。
  - profile：`spike` / `cloud` / `pulse` / `tactile_spike` / `tactile_tap`。
- `SoundprintRenderer`（`src/part-b-soundprint/soundprint-renderer.js`）
  - `update(events, now)` 生成视图模型并渲染；`getItems()` 供测试检查。
  - 无 DOM 环境（Node 测试）也能生成 items；传入 `mount` 才创建 SVG。

## 7. 开关

- 默认关闭；`AccessibilityLayer` 打开 `soundprint` 时调用 `setEnabled(true)`。
- `Alt+2` 切换；可以单独开 Part B 或与 Part A 同时开，也可两者都关。
- 覆盖层 `aria-hidden="true"`、`pointer-events:none`，不影响键盘/鼠标/屏幕阅读器。

## 8. 把手动验证

```bash
python -m http.server 8000
# 打开 http://localhost:8000/tests/dual-mode-lab.html
```

在测试台里勾选 Part B，点「同学喧嚣 / 汽车鸣笛 / 普通脚步 / 盲道脚步 / 疑似盲道 / 四类同时出现」。

相关测试：`tests/soundprint-renderer.test.js`、`tests/dual-mode.test.js`。

---

## 9. 盲道声纹的方向（2026-12-21，v2 默认声层）

默认 v2 声层里，盲道脚步（`category: footstep_blind`、`isBlindPathFootstep: true`，含 `tactile_turn` 提示砖）的
声纹方向不再固定指正前，而是顺着盲道走向：

- `src/sound/sound-event-adapter.js` 的 `tactileDirectionInfo(player, scene)` / `tactileDirectionAngle(player, scene)`：
  只取玩家所在盲道带内的线段（拐角处取与朝向最同向的一条臂），换算为相对玩家朝向的方位角（±90° 内）；
  发布时写入 `directionAngle`，并把 `sourcePosition` 放到盲道前方 0.5m；不在盲道上 / 无数据时回退 0；
- **反应速度**：适配器在 `player:moved` 每帧调用 `refreshActiveBlindDirections(p)`，
  对活跃中的盲道脚步事件同步更新 `directionAngle / directionLabel / directionArrow / sourcePosition`；
  原地转身时声纹下一帧就跟上，无需等下一步脚步（此前最多滞后 1.1 秒）；离开盲道时回退正前；
- 拐杖事件（`subCategory: 'cane'`）保留探测方位（左/前/右），不覆盖。
