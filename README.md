# 盲盒校园：暗夜探险

一款**纯音频驱动**的无障碍主题互动游戏。戴上耳机、屏幕全黑，玩家只能靠听和说走完一段校园路。

> 与其告诉玩家盲道很重要，不如让他在黑暗里自己走一次。

## 现状

2026-12-22 更新。**三张地图全部可玩**，一局约 1 分钟（另加 30 秒方位校准）：

- **主关卡 · 夜路**（`scene1`）：宿舍 → 教学楼。三块**盲文告示牌** + 3 选 1 翻译题 + 绕开自行车 + 到达。
- **盲文阅览室**（`?scene=scene2`）：三块盲文数字牌 → 门禁 321 → 321 剧情字幕（7 句开场 + 12 句结局）。
- **西门外 · 十字路口**（隐藏）：主关卡路灯附近敲杖听异常回声 → 往西走进草地触发；恐怖演出后原路返回。

**操作速查**：`W`/`S` 前进/后退，`A`/`D` 左转/右转（方向键同效）｜`空格` 敲杖｜`F` 显像（每局 6 次，左上角 `显像 ●●●●●● 6/6`）｜`E` 触摸 / 读牌｜`H` 盲文对照表（5 页翻页手册）｜按住 `T` 说话｜`Esc` 结束本局。

主关卡的三块告示牌是**盲文点阵**（拼音字母 + 数字），不朗读中文：按 `E`（或说「帮我读一下前方告示牌」或点「读牌」）后弹出点阵面板；按 `H` 翻开「盲文对照表」（再按 `H` 或 `Esc` 收起），自己对照翻译，再从 3 个中文选项里选出它的意思。

| 已具备 | 仍待做 |
| --- | --- |
| 三张地图 + 三关剧情串线（夜路 → 321 → 西门外） | Android / iOS 真机未测 |
| 12 条语音指令全部接通 + 三态置信 | 噪音环境数据、真人试听 |
| 34 条台词预渲染（统一 xiaoxiao 音色）、断网可播 | 演示视频、展板、承诺书 |
| 盲文对照表（H）+ 3 块盲文告示牌 + 3 选 1 答题 | 更多随机事件 / 重玩变化 |
| E 触摸键（触感描述语音）+ 显像 + 小地图 + 评级 | |
| 四屏界面 + 无障碍 + 键盘/点击降级 | |

单局实测约 **1 分 40 秒**（含 30 秒方位校准）。游园会讲解脚本见 [`docs/demo-script.md`](docs/demo-script.md)。

## 快速开始

**不需要 `npm install`，没有构建步骤。**

```bash
# 任选一种方式起本地静态服务器
python -m http.server 8000
npx --yes serve . -l 8000
```

然后浏览器打开 **http://localhost:8000**

> **必须用 `localhost`，不要双击 HTML 文件。** 麦克风权限只在安全上下文可用，
> `localhost` 算安全上下文，`file://` 不算。做语音功能一定会踩这个坑。

## 双模态声音辅助显示（Part A 字幕 + Part B 声纹）

默认体验仍是「全黑 + 听觉/触觉」。辅助显示**默认关闭**、可各自独立开关、也可同时开启；
都关掉时游戏照常运行 —— 不是纯视觉依赖。

仓库里现在有两套可切换的双模态实现。它们共用同一批声音事件源，但**只初始化一套**，
不会叠出两层字幕/声纹：

| 实现 | 代码 | 启用方式 | 开关 | 说明 |
| --- | --- | --- | --- | --- |
| **v2（默认）** | `src/core/` + `src/part-a-subtitles/` + `src/part-b-soundprint/` + `src/sound/` + `src/config/` | 直接打开游戏 | `Alt`+`1/2/3/4` | YAML 配置驱动、带 32 个 Node 单测与 CI、右上角控制面板 |
| **legacy** | `src/ui/soundHud.js` + `src/audio/soundEvents.js` + `content/sound-config.json` | 地址后加 `?sound=legacy` | `V` / `B` / `N` / `M` | 小组 `main` 原有实现，保留可切换回对比 |

> 下文架构、规范文档与「新增声音类别」教程描述的是 **v2**；legacy 的说明在
> [docs/sound-hud.md](docs/sound-hud.md)。两套不会同时挂载，所以不会重复显示。
> 默认用 v2；`?sound=legacy` 可切回原有实现。

| 层 | 像什么 | 打开方式 |
| --- | --- | --- |
| Part A 字幕列表 | 《我的世界》声音字幕：`< 同学：喧闹`、`汽车：鸣笛 >`、`【盲道】脚步声 >` | `Alt`+`1` |
| Part B 声纹 HUD | 《三角洲行动》方向声纹：360° 方位弧 + 波形包络 + 距离衰减 | `Alt`+`2` |

另有 `Alt`+`3` 盲道振动、`Alt`+`4` 高优先级/盲道提示音（同样默认关闭）。
开关状态保存在 `localStorage`（v2 键 `aity.soundA11y.v1`；legacy 键 `blindbox.a11y.v1`）。
浏览器控制台里可用 `window.__soundDisplay` 直接操作 `soundBus` / `accessibility`。

### 架构

```
player / cane / scene emitters + engine 的 sound:footstep + traffic 的 sound:horn
                │  SoundEventAdapter → publish(SoundEvent)
                ▼
        SoundEventBus  ── Deduplicator（同类短时合并）/ TTL / 事件上限
                │ getActive()
        ┌───────┴──────────────────────────┐
        ▼                                  ▼
Part A 字幕列表                      Part B 声纹 HUD
SubtitleMapper                      SoundprintRenderer
  + SubtitleListRenderer              + WaveformEnvelope
        ▲                                  ▲
        └──── AccessibilityLayer（开关/快捷键/振动/提示音）────┘
```

Part A 与 Part B 只共享 `SoundEventBus`，互不 import；开哪个、开不开互不影响。
盲道脚步在两边都有独立编码：字幕用 `【盲道】` 文本 + 粗体/左边框，声纹用双环 +
点阵凸点纹理 + 菱形图标 + 「盲道」标签（见 `docs/blind-path-classifier.md`）。

### 文件一览

| 目录 | 职责 |
| --- | --- |
| `src/core/` | `SoundEventBus` / `BlindPathClassifier` / `Deduplicator` / `PriorityScheduler` / `sound-event-schema` |
| `src/part-a-subtitles/` | `SubtitleMapper` / `SubtitleListRenderer` |
| `src/part-b-soundprint/` | `WaveformEnvelope` / `SoundprintRenderer` |
| `src/accessibility/` | `AccessibilityLayer`（4 个开关 + 快捷键 + 持久化） |
| `src/sound/` | 游戏事件适配器 + 装配入口（`main.js` 只调用这一个） |
| `src/config/` | `sound_map.yaml` / `subtitle_map.yaml` / `soundprint_style.json` + YAML 子集解析器 / 加载器 |
| `tests/` | Node 单测 + `dual-mode-lab.html` 手动测试台 |
| `.github/workflows/ci.yml` | CI：自动跑单测与覆盖率 |

### 运行与测试

```bash
python -m http.server 8000
# 游戏（v2 声层）: http://localhost:8000
# legacy 声层: http://localhost:8000/?sound=legacy
# 手动验证台: http://localhost:8000/tests/dual-mode-lab.html

npm test               # 只用 Node 内置 test runner，无需 npm install
npm run test:coverage  # 带覆盖率
```

### 新增声音类别（3 步，不改核心代码）

1. **`src/config/sound_map.yaml`** → `categories` 加一项
   （`label / priority / ttlMs / waveformProfile / frequencyBand / transientType /
   defaultSubCategory / labelsBySubCategory` 等）。如果声音来自场景 emitter，
   在 `emitter_map` 里把 `emitter.audio` 映射到新类别。
2. **`src/config/subtitle_map.yaml`** → `categories` 加同名类别的字幕模板
   （至少一个 `default`；盲道类请保留 `【盲道】` / `盲道：` 文本标记，不能只靠颜色）。
3. **`src/config/soundprint_style.json`** → `categories` 加同名声纹样式
   （颜色、`waveform`、`arcSpanDeg`、`icon`、`label`…）；不写会退回 `default`，
   也能显示，只是样式通用。

刷新页面即可；建议在 `tests/dual-mode-lab.html` 和 `npm test` 里各验证一次。

### 规范文档

| 文档 | 内容 |
| --- | --- |
| [docs/subtitle-list.md](docs/subtitle-list.md) | Part A 字幕规范 |
| [docs/soundprint-hud.md](docs/soundprint-hud.md) | Part B 声纹规范 |
| [docs/blind-path-classifier.md](docs/blind-path-classifier.md) | 盲道脚步分类与双模态差异化规则 |

### 验收自检

| 验收项 | 证据 |
| --- | --- |
| Part A 输出 `声源：动作` + `<` `>` 字幕 | `tests/subtitle-list.test.js`、测试台 |
| Part B 方向声纹/波纹/距离衰减/波形包络 | `tests/soundprint-renderer.test.js`、测试台 |
| 同学喧嚣 / 汽车喇叭 / 普通脚步 / 盲道脚步 四类都显示 | 上述测试 + `dual-mode-lab.html` 的「四类同时出现」 |
| 盲道在文本、声纹形状/纹理/优先级上都不同于普通脚步 | `tests/subtitle-list.test.js`、`tests/soundprint-renderer.test.js` |
| 不确定时显示「疑似」 | `tests/blind-path-classifier.test.js`、`tests/subtitle-list.test.js`、`tests/soundprint-renderer.test.js` |
| 双模态可独立开关、同时运行、不刷屏、不挡中心视野 | `tests/dual-mode.test.js`、`tests/sound-event-bus.test.js`；`safeZoneRadius=28` |
| 配置外部化，新增类别不改核心代码 | 三份配置文件 + `tests/sound-config.test.js` |
| CI 自动测试与覆盖率 | `.github/workflows/ci.yml`（`npm test` / `npm run test:coverage`） |

### 已知边界（如实记录）

- **两套实现共存方式是"切换"而不是"叠加"**：`main.js` 用 `?sound=legacy` 判断只初始化一套；
  v2 会消费 `engine.js` 的 `sound:footstep` 与 `traffic.js` 的 `sound:horn` 事件，
  所以游戏里真实响起的脚步/喇叭会同步出现在 v2 字幕与声纹里，不会出现"有提示没声音"。
  默认看到的是 v2；加 `?sound=legacy` 看到的才是 legacy（快捷键/配置/存储键不同）。
- **实时游戏流程里不会自然出现「疑似」**：玩家路面由 `player.js` 直接给出（tactile / concrete / grass），
  分类器按路面即可确认；「疑似」只在路面未知（例如未来的纯音频识别）时出现，测试台里可手动验证。
- Part A 的 `aria-live` 设为 `off`：它面向视觉辅助，屏幕阅读器播报仍走原来的 `ui/a11y.js`，
  避免两个通道同时打断玩家。

## 技术栈

**原生 ES 模块 + 浏览器原生 API，零运行时依赖，无构建步骤。**

这是刻意的选型，不是省事：

| 理由 | 说明 |
| --- | --- |
| 现场必须离线可用 | 游园会草坪的网络不可靠。零依赖意味着现场没有任何东西会加载失败 |
| 多人并行不会卡在安装 | 没有运行时依赖与 `node_modules`；根目录 `package.json` 只放测试脚本，不需要 `npm install` |
| 少一层调试对象 | 空间音频是核心机制，中间垫一层兼容层会让"声音不对"变得难以归因（详见 `docs/references.md`） |

> 本文档原写「Vite + TypeScript」。在 T0 阶段修正为原生 ES 模块 + JSDoc：
> TypeScript 的类型收益可以用 JSDoc 得到，但构建步骤会同时牺牲「现场直接可跑」
> 和「新人零配置上手」两个更重要的性质。

选型调研与取舍过程见 **docs/references.md**。

## 核心机制

玩家全程只能依赖 AI 的耳朵和嘴——这正是视障者面对信息世界的日常。

| 层 | 实现 |
| --- | --- |
| 空间音频 | Web Audio `PannerNode`（HRTF），靠方位与材质判断环境 |
| 语音识别 | 浏览器 `webkitSpeechRecognition`，锁定 12 条指令 |
| 意图理解 | 本地规则 + 同义词表，**三态置信**：直接执行 / 回述确认 / 拒答降级 |
| 语音合成 | 构建期全量预渲染（edge-tts 转 mp3），运行时零延迟 |

**有意不用大模型做意图理解**：实测延迟 1.8 秒且依赖网络，5 分钟一局里每句话多等 2 秒就毁掉沉浸感，现场还没有可靠 wifi。
把"能听懂任何话"换成"听不懂就说不懂"，这个取舍会写进《AI 使用说明》。

## 三个必须出现的判断瞬间

1. **拒答**：左侧没有告示牌 → "我这边没有可读的告示牌。你正前方有一块，要读吗？"
2. **回述确认**：置信度不足 → "你是说，向左走吗？"
3. **降级**：连续两次未识别 → "这里有点吵。可以按 1/2/3，或者直接打字。"

## 一条来自实测的设计约束

**正后方不放需要玩家分辨的声源。**

实测确认人耳分不出正前与正后（混淆锥现象），完整记录与三条设计改动见
**docs/test-log.md 的 T-001**。因此：

- 所有定位声源限制在**前向半平面**
- 敲杖探测只覆盖**前向 ±45° 锥形**（与真实盲杖一致）
- 需要表达"身后"时改用**语义**（AI 直接说"在你右后方有人"），不依赖声像
- 因此必须提供**30 秒方位校准页**——空间音频的个体差异极大

## 目录结构

```
index.html              唯一入口，统一 import 所有模块
src/
  main.js               装配入口：只做接线，不含业务逻辑
  core/                 【已冻结】bus.js 事件总线 / loop.js 固定步长循环
                        vec.js 几何工具 / contracts.js 接口契约
                        sound-event-bus.js / blind-path-classifier.js
                        deduplicator.js / priority-scheduler.js / sound-event-schema.js
  audio/                T1 空间音频引擎
  world/                T2 移动 / 碰撞 / 场景加载
  speech/               T4 语音识别、T5 台词播放
  nlu/                  T4 意图解析
  ui/                   T6 屏幕与无障碍
  game/                 T7 任务判定与单局结算
  part-a-subtitles/     Part A 字幕映射与列表渲染
  part-b-soundprint/    Part B 声纹包络与方向 HUD
  accessibility/        辅助显示总开关（字幕/声纹/振动/提示音）
  sound/                游戏状态 → SoundEvent 适配器；双模态装配入口
  config/               sound_map.yaml / subtitle_map.yaml / soundprint_style.json
content/                关卡数据、台词表、意图测试用例
assets/                 音频素材
tools/                  tts_build.py 台词预渲染
docs/                   开发文档（见下）
spike/                  技术验证页（一次性工具，双击即可运行）
.github/workflows/      CI（Node 内置测试 + 覆盖率）
```

## 性能与稳定性

- **基线实测**（无头 Edge 1280×720）：稳定 60 fps（p95 帧间隔 16.8 ms）；heap 2–3 MB；GC 后 DOM 节点回落（无泄漏）。
- **`?perf=1`**：左下角小浮层显示 FPS / 慢帧 / 最差帧 / longtask / heap；控制台 `window.__perf.summary()` 随时取快照。
- **弱机自动降级**：连续低帧率（<45 fps，采样 ≥90 帧）→ `html[data-perf-low="1"]`，自动关掉动画与阴影。
- **WebGL 上下文丢失恢复**：`webglcontextlost` → `preventDefault` 等恢复；`webglcontextrestored` → 清缓存、重建着色器与缓冲。
- **小地图 20 fps 节流**：124px 的轨迹画布不再每帧重画。

## 文档

| 文档 | 内容 |
| --- | --- |
| **docs/tasks.md** | **开发任务分解（10 张任务卡，含验收标准）** |
| docs/onboarding.txt | 给新人的操作指南，可直接复制发群 |
| docs/references.md | 调研与借鉴记录，含选型取舍 |
| docs/test-log.md | 测试记录（评审"验证与迭代"维度的证据） |
| docs/CONVENTIONS.md | 开发约定与文件归属 |
| docs/subtitle-list.md | Part A 字幕列表规范 |
| docs/soundprint-hud.md | Part B 声纹 HUD 规范 |
| docs/blind-path-classifier.md | 盲道脚步分类与双模态差异化规则 |

## 环境

- 浏览器：桌面 Chrome / Edge 优先，Android Chrome 次之，iOS 尽力支持
- Python 3.12（**仅**用于 `tools/tts_build.py` 预渲染台词，不参与游戏运行）
- Node.js 22+（**仅**用于 `npm test` 运行单测，不参与游戏运行；不需要 `npm install`）

## 许可与素材

音频素材的来源与许可记录在 `content/credits.md`，提交前逐条核对。
**只用 CC0 或明确允许商用的素材**——这项会被评审核查。
