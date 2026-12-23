# 循声而至

一款**纯音频驱动**的无障碍主题互动游戏。你是视障学生，戴上耳机、默认面对黑屏，靠一根手杖、脚下的盲道和一双耳朵，走完三段校园夜路。

> 与其告诉玩家盲道很重要，不如让他在黑暗里自己走一次。

**🎮 在线直接玩：** <https://lvcheng1030.github.io/AI-TY/> — 无需安装，浏览器直接运行；建议戴耳机。三关直达：<https://lvcheng1030.github.io/AI-TY/?scene=scene2> · <https://lvcheng1030.github.io/AI-TY/?scene=scene3>

> **2026-12-23 · 现实向修订 v3（B-lite）**：按《失明日记》《地久天长》《一次别离》《三块广告牌》《寂静人生》等新参照再修一次剧情——**老师没有派你，是你选了、他劝过你换题；旧事有公开后果；最后一页另起空白续页；磁带翻 B 面录音；三人当年都是学生，都看不见**。共 121 条语音。详见 [现实向研讨总综合](story-design/realism-20261223/00-realism-synthesis.md)、[v3 剧情走读](story-design/realism-20261223/00-v3-story-walkthrough.md) 与 [v3 测试报告](implementation/v3-realism-test-report.md)。（v2 说明见 [08-web-informed-v2.md](story-design/optimization-20261222/08-web-informed-v2.md)）

## 三关

| 关 | 标题 | 地图 | 这一关做什么 | 交给下一关 |
| --- | --- | --- | --- | --- |
| 第一关 | 《夜路》 | `dorm_to_teach` 宿舍 → 教学楼 | 三块**盲文告示牌**（`sign_guide` / `sign_bikes` / `sign_corner`）：按 `E` 读牌 → 按 `H` 翻盲文对照表 → 3 选 1 答出牌意（答对 `sign_bikes` 才算读牌）；绕开占道的自行车、重新踩回盲道；到教学楼值班室窗台按 `E` 读 321 号借阅条（借阅人陈砚、逾期未还、背面三格空白）。陈老师的电话里说：「拿了条就走。到了，给我发个消息。只到路沿，别过街。别走西门。」 | 321 号借阅条；草地里「那一声」的暗线 |
| 第二关 | 《最后一页》 | `braille_reading_room` 旧资料室（曾兼盲文阅览）· 夜 | 按 `E` 摸三块盲文数字牌（`H` 可开对照表），输入 321 开门的密码；听陈老师的磁带（留了两秒二空白、A 面到头）；读旧资料末页「西门外 · 十字路口」、封皮三个名字（阿宁、阿遥、陈砚；三十年前都是学生，都看不见）、旧系刊与空白续页；四牌楼便条 | 旧资料、磁带里那两秒二、三格听印与四牌楼三处听点 |
| 第三关 | 《最后一拍》 | `sipailou_last_beat` 四牌楼 · 夜 | 南大门 → 中央大道 → 涌泉池 · 大礼堂 → 六朝松 → 梅庵 → 西门（真实地名）。按 `E` 读听点牌并完成三处「听」：**回声**（大礼堂前敲杖）、**风**（六朝松前站定、不敲树）、**点拍**（梅庵听三拍两拍一拍，再敲一下接最后一拍），各得一枚听印；三印齐后读西门牌、按过街按钮等一个灯次，听「绿灯，请通行」，在空白续页上扎下新行，翻 B 面按下录音键 | 无下一关；单结局，321 号借阅条夹回书里 |

三关是一条线：**取条 → 开锁 → 接棒**，也是 **路 → 听 → 接**。第 1 关借阅条上的「别走西门」，到第 2 关旧资料末页变成「西门外 · 十字路口」；第 2 关那卷留了两秒二空白的磁带，在第 3 关被「绿灯，请通行」接上；三处听点与「三、二、一——录音」接住 321 的倒数。隐藏关「那一声」（`content/scene_horror.json`）是第 1 关草地里的可选暗线，不进也能通关，第 3 关不读它的状态。

三关可直接进入：第一关 `./`，第二关 `?scene=scene2`，第三关 `?scene=scene3`（开始页底部也有三个链接）。第一关走到教学楼后结算页就会出现「下一关」——**即使漏读车旁旧告示牌（2/3、评级 C）也能进第二关**；仍推荐读牌拿全 3/3（2/3 如实显示、不写最佳）。第二关完成（`braille_solved`）后出现「下一关」，第三关无下一关。

### 主关卡盲文告示牌：E 读牌 · H 对照 · 3 选 1

主关卡的三块告示牌是**盲文点阵**（拼音字母 + 数字），不朗读中文：按 `E`（或说「帮我读一下前方告示牌」、点右下角「读牌」）弹出点阵面板；按 `H` 翻开 5 页「盲文对照表」（`←` / `→` 翻页，`Shift`+`←/→` 横向滚「正在对照」条，`Esc` 或再按 `H` 收起），自己对照翻译，再按 `1 / 2 / 3` 或点击 3 个中文选项选出它的意思。

- 答对 → 显示「对了」→ 1 秒后自动关；答错可重试（不重排选项）；**答错一次或 25 秒未答**会给出「先对第一个词」的部位提示。
- 只有自行车旁 `sign_bikes` 那块推进 `read_bikes_sign` 任务（答对才完成）；三块牌都不念中文，`L_SIGN_*` 原台词留作旧数据。`sign_slip` 的 321 号借阅条不走盲文题，按 `E` 直接读全文。
- 降难度后牌面是**小写拼音**（不再逐字加 ⠠ 大写符）：三块牌约 **23 / 33 / 19 格**（原 53 / 74 / 58）。
- 盲文对照表是标准英语一级盲文（Grade 1）的字母、数字符、大写符与常用标点（5 页）；项目内自实现编码，不依赖外部字表或图片。

## 操作

**开始页 3 步**：① 先戴上耳机（点「左耳」「右耳」各听一声，选「都听到了」）→ ② 怎么走，怎么听（按键表）→ ③ 盲文告示牌 · 当心车 →「开始（会打开声音）」。之后是 3 步方位校准（左 / 前 / 右各响一次）；三关直达链接一直在开始页底部。

| 按键 | 做什么 |
| --- | --- |
| `W` / `A` / `S` / `D`（或方向键） | 前进 / 左转 / 后退 / 右转，按住连续走 |
| `Space` | 敲杖（纯听觉）；剧情里也可用作推进 / 跳过 |
| `F` | **可选**：带显像的敲杖，每局 6 次「注意力」，用完只剩声音；与空格声音相同 |
| `E` | **触摸 / 读牌 / 交互**：告示牌 4 米内读牌（盲文牌弹点阵面板；借阅条等直接念）；不在牌旁时摸 1.8 米内障碍物（5 种专属触感 + 通用 / 空手，7 条 `S_TOUCH_*` 预录）；第二关摸盲文牌 / 门禁，再按一次或 `Esc` 收回手 |
| `H` | 盲文对照表（5 页；`←` / `→` 翻页，`Esc` 或再按 `H` 收起） |
| `T`（按住） | 语音说话；也可用右下角指令面板或打字 |
| `1` / `2` / `3` | 盲文告示牌 3 选 1 答题（面板开着时）；`0`–`9` 用于第二关门禁输入密码 |
| `Esc` | 关闭面板 / 结束本局 / 跳过剧情 |

另有 `Alt`+`1/2/3/4` 切换可选的辅助显示（字幕列表 / 声纹 / 盲道振动 / 提示音），默认关闭。旧的全局数字 `1`–`4` 指令已取消；右下角指令面板的按钮仍可点击 / 打字发「前进 / 向左 / 向右 / 读牌」。

## 现状

项目初始化于 2026-11-20。**2026-11-24 时只有场景 1**（中期检查交付的是场景 1 的 100 秒可玩切片）；**2026-12-22 三关主线 + 隐藏关落盘**，并已把上游 `origin/main`（`8a6f338`）合入本工作树：保留三关剧情，同时带回 3 步开始页、`E` 触摸 / 读牌、`H` 盲文对照表、主关卡三块盲文告示牌 3 选 1、性能观测等新功能。

| 已完成（代码 / 数据 / 资产已落盘） | 仍待验证 / 仍缺 |
| --- | --- |
| 三张主地图 + 隐藏关；三关剧情与衔接；开始页三关入口、结算页「下一关」 | 合并后 e2e 未覆盖：H 对照表、盲文答错分支、`S_TOUCH` 触摸（仅单测）、S2 负向、perf / video 页（`implementation/merge-test-report.md` §4） |
| 3 步开始页（耳机检查在第一步）+ 3 步方位校准；`E` 触摸 / 读牌（7 条 `S_TOUCH_*`）；`H` 盲文对照表（5 页）；三块盲文告示牌 3 选 1 | 无 `teleport` 的全程真实键走位、真人听感、真实读屏、浏览器真 TTS（`implementation/merge-test-report.md` §4） |
| 121 条台词预渲染（`assets/voice/*.mp3`，约 5.07 MB；114 条三关版 + 7 条 `S_TOUCH_*`） | Android / iOS 真机未测；真实读屏软件未听 |
| 第三关：回声 / 风 / 点拍三听点、三格听印、缺印提示、西门终章（绿灯 → 旧盲文 → 录音键） | 全流程人耳试听与噪音环境数据未做 |
| 第三关不计分、不写全局最佳、无超时；结算显示「听印 N / 3」 | 演示视频本体待上传 GitHub Release（观看页 `video/index.html` 已落盘） |
| 双模态声音辅助显示（默认 v2，`?sound=legacy` 可切回）；`?perf=1` 性能浮层 / 弱机降级 | 合并后回归：0 失败、无阻断性合并回归（`implementation/merge-test-report.md`） |

**现实向修订 v3（最新，2026-12-23）**：`npm test` **105/105**、`check_scene3` **200/200**、全链路 e2e **298 项 0 失败（282.1s，10 张截图）**、`--only=s3` 215、`--only=s1,s2 --s2-hold` 123、`--only=regress` 167；预载 S1 40/40、S2 53/53、S3 78/78，console / runtime / HTTP 0。详见 [`implementation/v3-realism-test-report.md`](implementation/v3-realism-test-report.md)。

**前一轮参考修订 v2（2026-12-22 晚，历史）**：`npm test` **105/105**、`check_scene3` **185/185**、全链路 e2e **270 项 0 失败（281.9s，10 张截图）**、`--only=s3` 187、`--only=s1,s2` 101、`--only=regress` 145；预载 S1 40/40、S2 50/50、S3 75/75，console / runtime / HTTP 0。详见 [`implementation/v2-reference-test-report.md`](implementation/v2-reference-test-report.md)。下文凡写「合并后」的数字，是 v2 前主版本的历史记录。

实现证据：`implementation/audit.md`、`core-runtime.md`、`ui-flow.md`、`audio.md`、`bug-review.md`。**合并后（merge `origin/main`=`8a6f338`）的最终回归见 `implementation/merge-test-report.md`（2026-12-22，0 失败、无阻断性合并回归）**：`pnpm test` **105/105**、`check_scene3` **183/183**、全链路 e2e **243 项 0 失败（279.7s）**、`--only=s3` **170 项 0 失败（237.1s）**、`--only=s1` 55 项、`--only=h2` 55 项；预载 S1 40/40、S2 50/50、S3 74/74，materials 14/14、missing 0，console / runtime / HTTP 0。合并前最后一轮记录在 `implementation/test-report.md`（2026-12-22 03:40 左右，**历史**）：`tests/listening.test.js` 18/18、`tests/session-regression.test.js` 1/1、`npm test` 54/54、`check_scene3` 183/183、全链路 e2e 241 项 0 失败（285.1s）、`--only=s3` 170 项、`--only=regress` 131 项——**这些是合并前数字**。无参数 `node --test` 的 107 tests / 105 pass / 2 fail 是 2 个旧浏览器页测试（`tests/intents.test.js`、`tests/world.test.js`，`document is not defined`），不在 `npm test` 清单，非合并回归。合并前第一轮审查的 H1 / H2 / H3 / M1 / M3 已修复并由 bug-reviewer 复测 Fixed（`implementation/bug-review.md` §0.1）；仍开放的 M2 / L1 / L2 与合并后新观察见「已知边界」。

交付材料：`docs/作品说明.md`、`docs/demo-script.md`、`docs/venue-setup.md`、`materials/README.md`、`video/index.html`（观看页）。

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

开始页共 3 步：**先戴上耳机**（左耳 / 右耳试听）→ **怎么走，怎么听**（按键表）→ **盲文告示牌 · 当心车** →「开始（会打开声音）」，之后再完成 3 步方位校准。也可在开始页底部直达三关：`?scene=scene2`、`?scene=scene3`；性能浮层加 `?perf=1`；演示视频观看页在 `/video/`。

## 双模态声音辅助显示（Part A 字幕 + Part B 声纹）

默认体验仍是「全黑 + 听觉/触觉」。辅助显示**默认关闭**、可各自独立开关、也可同时开启；
都关掉时游戏照常运行 —— 不是纯视觉依赖。

仓库里现在有两套可切换的双模态实现。它们共用同一批声音事件源，但**只初始化一套**，
不会叠出两层字幕/声纹：

| 实现 | 代码 | 启用方式 | 开关 | 说明 |
| --- | --- | --- | --- | --- |
| **v2（默认）** | `src/core/` + `src/part-a-subtitles/` + `src/part-b-soundprint/` + `src/sound/` + `src/config/` | 直接打开游戏 | `Alt`+`1/2/3/4` | YAML 配置驱动、带 Node 单测与 CI、右上角控制面板 |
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
# 三关直达: http://localhost:8000/ （第一关） / ?scene=scene2（第二关） / ?scene=scene3（第三关）
# 性能浮层: http://localhost:8000/?perf=1
# 视频观看页: http://localhost:8000/video/
# legacy 声层: http://localhost:8000/?sound=legacy
# 手动验证台: http://localhost:8000/tests/dual-mode-lab.html

npm test                     # 只用 Node 内置 test runner，无需 npm install；现含 12 个测试文件
npm run test:coverage        # 带覆盖率
node tools/check_scene3.mjs  # 第三关场景 / 台词 / 资产静态校验
node tools/e2e_3act.mjs      # 三关端到端（需先起服务；默认 http://127.0.0.1:8010/，可 --only=s3|s2|regress|h2|h3h1b）
```

**合并后（`implementation/merge-test-report.md`，2026-12-22）**：`pnpm test` **105/105**、`check_scene3` **183/183**、全链路 e2e **243 项 0 失败（279.7s）**、`--only=s3` **170 项 0 失败（237.1s）**、`--only=s1` 55 项、`--only=h2` 55 项；预载 S1 40/40、S2 50/50、S3 74/74，materials 14/14、missing 0；console / runtime / HTTP 0。无参数 `node --test` 的 107 tests / 105 pass / 2 fail 为 2 个旧浏览器页测试（`document is not defined`，不在 `npm test` 清单，非合并回归）。合并前最后一轮记录在 `implementation/test-report.md`（2026-12-22 03:40 左右，**历史**）；各模块的定向验证记录见 `implementation/core-runtime.md`、`ui-flow.md`、`audio.md`，独立审查见 `implementation/bug-review.md`。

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
| 盲文告示牌 3 选 1 答题 + H 对照表 | `tests/braille-chart.test.js`、`tests/braille-signs.test.js`；合并后 e2e 只覆盖正确答题路径（答错 / 25 秒提示 / H 表 / 1-2-3 键盘仅单测，见 `implementation/merge-test-report.md` §4） |
| E 触摸（7 条 `S_TOUCH_*`）与 E 读牌分工 | `tests/touch.test.js`（触摸 `S_TOUCH_*` 仅单测）；合并后 e2e 覆盖 E 读牌（含 3 选 1） |
| 3 步开始页 / 性能浮层 / 弱机降级 | 3 步开始页已由合并后 e2e 覆盖；`?perf=1` / 弱机降级 / `video/` 页未 e2e 覆盖（`implementation/merge-test-report.md` §4） |

**合并前三关版（历史）**的验收脚本：`tests/listening.test.js`、`tests/session-regression.test.js`、`tools/check_scene3.mjs`、`tools/e2e_3act.mjs`；第二轮最终（2026-12-22 03:40 左右）：listening 18/18、session-regression 1/1、`npm test` 54/54、静态校验 183/183、三关全链路 e2e 241 项 0 失败（285.1s）、`--only=s3` 170 项通过、`--only=regress` 131 项 0 失败（212.1s）、`--only=h3h1b` 92 项通过（详见 `implementation/test-report.md`）。**合并后（2026-12-22）**：`pnpm test` 105/105、静态 183/183、全链路 e2e 243 项 0 失败（279.7s）、`--only=s3` 170 项 0 失败（237.1s）；见 `implementation/merge-test-report.md`。实现依据与审查见 `implementation/audit.md`、`core-runtime.md`、`ui-flow.md`、`audio.md`、`bug-review.md`。

### 已知边界（如实记录）

- **两套实现共存方式是"切换"而不是"叠加"**：`main.js` 用 `?sound=legacy` 判断只初始化一套；
  v2 会消费 `engine.js` 的 `sound:footstep` 与 `traffic.js` 的 `sound:horn` 事件，
  所以游戏里真实响起的脚步/喇叭会同步出现在 v2 字幕与声纹里，不会出现"有提示没声音"。
  默认看到的是 v2；加 `?sound=legacy` 看到的才是 legacy（快捷键/配置/存储键不同）。
- **实时游戏流程里不会自然出现「疑似」**：玩家路面由 `player.js` 直接给出（tactile / concrete / grass），
  分类器按路面即可确认；「疑似」只在路面未知（例如未来的纯音频识别）时出现，测试台里可手动验证。
- Part A 的 `aria-live` 设为 `off`：它面向视觉辅助，屏幕阅读器播报仍走原来的 `ui/a11y.js`，
  避免两个通道同时打断玩家。
- **默认是黑屏，但有少量视觉辅助**：`F` 显像（每局 6 次注意力，可选）、左上角小地图（移动 / 转身时亮起，只画朝向与最近约 5 米的轨迹，停约 2 秒后淡出；无开关，但不显示障碍或牌子）、以及上面的双模态声音辅助（默认关闭）。读牌时按 `E` 弹出的盲文点阵面板、按 `H` 打开的盲文对照表是主动唤出的读牌工具，不是常驻画面。不按 `F`、不开声音辅助仍可完成三关。
- **第三关的三枚听印不是 `tasks.isDone()` 能查的**：`listen_*` 的 `reach` 是 `[999, 999]` 占位，由 `src/game/listening.js` 发放 `TASK_DONE`；进度看 `listening.getStampProgress()` 与结算页「听印 N / 3」（实现细节见 `implementation/core-runtime.md`）。
- **第三关不计分**：不走 `computeGrade`，不写 `blindbox.best.v1`，不显示评级 / 最佳；保留用时、听印、完成任务数等行。`scene3.json` 的 `duration [150, 600]` 只是预期，`timeLimitSec()` 对第三关返回 `Infinity`（不念 `S_TIMEOUT`）。
- **三关整链 e2e（合并前记录）已通过，但走路用了 `teleport`**：`tools/e2e_3act.mjs` 用无头 Edge + CDP 跑通 S1→S2→S3，并在 S3 末尾做了「再来一局 + echo fx 中 Esc」的 H1a 回归（全链路 241 项 0 失败，285.1s；`--only=s3` 170 项通过；回归专项 `--only=regress` 131 项 0 失败，含 H2/M1 与 H3/H1b；`--only=h3h1b` 单跑 92 项通过）；长距离走路用 `player.teleport()` 缩短，读牌 / 敲杖 / `E` / 数字 / `Alt` / `Esc` 为真实键盘事件，开始页与结算按钮为真实鼠标点击。无 `teleport` 的全程真实键走位、真人听感（e2e 用 `--mute-audio`）、真实读屏、浏览器真 TTS 未测（见 `implementation/test-report.md` §6）。隐藏关只做了切图碰撞修复的定向验证，未做全程走位。**合并后全链路 e2e 243 项 0 失败（279.7s；`--only=s3` 170 项）见 `implementation/merge-test-report.md`。**
- **第一轮 H1 / H2 / H3 / M1 / M3 已修复（合并前第二轮回归）**：H1 中途 Esc 结束本局后听点 / 终章不再后台推进或叠字幕；H2 第一关漏读车旁告示牌（2/3、C）到教学楼也显示「下一关」（推荐读牌拿 3/3，未完成不写最佳）；H3 听点 zone 提示只在 4 米内本牌可读时出现、区边按 `E` 无牌会播 `S_NO_SIGN`；M1 终点句被同级语音占用时不再 5 秒硬切；M3 story guard 与浏览器 TTS 估时对齐（真 TTS 仍未实跑）。独立复测见 `implementation/bug-review.md` §0.1，回归见 `implementation/test-report.md` §3.5 / §5.1；合并后回归无阻断性回归（`implementation/merge-test-report.md`）。
- **合并后回归通过（2026-12-22，`implementation/merge-test-report.md`）**：`pnpm test` 105/105、`check_scene3` 183/183、全链路 e2e **243 项 0 失败（279.7s）**、`--only=s3` 170 项、`--only=s1` 55 项、`--only=h2` 55 项；未发现阻断性合并回归。合并后 e2e 覆盖 3 步开始页、E 读牌（含 3 选 1 正确路径）、S3 读牌真 E、预载 S1 40/40、S2 50/50、S3 74/74 与 materials 14/14。
- **合并后新观察（不阻断，旧优先级设计）**：`S_DEVIATION` / `S_BLOCKED` 的 urgent（priority 2）会打断 priority 1 的 `L_TASK_AVOID` 且不重排队——「绕行完成后 4.9s 内又立刻偏离盲道」会听不到「你绕过了自行车…」；未改 src（`implementation/merge-test-report.md` §3）。
- **合并后 e2e 未覆盖**：H 对照表、盲文答错 / 25 秒提示 / 1-2-3 键盘答题、`S_TOUCH_*` 触摸（仅单测）、S2 负向、perf 浮层 / 弱机降级 / video 页、手机窄屏；真实听感 / 真实读屏 / 无 `teleport` 全程真实键走位未测（`implementation/merge-test-report.md` §4）。`--only=regress` 合并后未单跑（H2 用 `--only=h2`，H3/H1b/H1a 含在 `--only=s3`）。**合并前 M2 / L1 / L2 在合并后未重测，仍按开放项列出。**
- **M2（合并前审查开放，中风险，不阻断）**：读牌 / 缺印提示的语音队列不清队、同句不去重。缺印读西门后立刻回梅庵，旧缺印提示与牌文一起排队，实测约 55 秒才起拍；重复按 `E` 会把同一段牌文再排一遍。逻辑正确、可完成（`implementation/test-report.md` §5.2、`implementation/bug-review.md` §0.1.5）。
- **L1（合并前审查开放，低风险）**：第三关 `bypass_barrier` 补发后若玩家又实际触发 tasks 的 avoid，`screens` 的局内「完成任务」统计可短暂到 6/5；`session` 去重，结算结果仍是 5/5。
- **L2（合并前审查开放，低风险）**：`whereLine` 在梅庵—六朝松间几段 0.5 m 小缝会报错方向；844×390 横屏开始页 `scrollHeight 474 > 390`（需滚屏，旧问题）。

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
| 语音合成 | 构建期全量预渲染（121 条，edge-tts 转 mp3）；缺 mp3 时用 `content/lines.json` 的文本走浏览器 TTS 兜底，不会静音卡死 |
| 第三关听点 | `src/game/listening.js` 读取 `content/scene3.json` 的 `listening` 数据：三处「读牌 + 动作」→ 三枚听印；三印齐 + 读西门牌 → 西门终章（绿灯 → 旧盲文 → 录音键 → 结算） |
| 盲文与触摸 | 主关卡三块告示牌是盲文点阵（拼音字母 + 数字）：`E` 读牌 → `H` 5 页对照表 → `3 选 1`；`E` 也摸 1.8 m 内障碍物（7 条 `S_TOUCH_*` 触感描述）；第二关 `E` 仍用于数字牌 / 门禁 |

**有意不用大模型做意图理解**：实测延迟 1.8 秒且依赖网络，一局里每句话多等 2 秒就毁掉沉浸感，现场还没有可靠 wifi。
把"能听懂任何话"换成"听不懂就说不懂"，这个取舍会写进《AI 使用说明》。

## 三个必须出现的判断瞬间

1. **拒答**：听不懂就说不懂 → `S_NO_UNDERSTAND`（"我没听清。你可以说往前走、向左走、向右走，或者让我读一下前面的牌子。"）
2. **回述确认**：置信度不足 → 播通用预录句 `S_ASK_AGAIN`（"你是说，往前走吧？"），等玩家按 `Y` / `N` 或按钮回答；6 秒未答按放弃处理
3. **降级**：连续两次未识别 → `S_TOO_NOISY`（"这里有点吵。可以按一二三，或者直接打字。"）

> 另有「附近没有告示牌时拒答」：4 米内无牌按 `E` → `S_NO_SIGN`（"我这边没有可以读的牌子。你正前方有一块，要读吗？"）。2026-12-22 已接线（第一轮 H3 修复）；听点 zone 提示也会等本牌进入 4 米读牌范围才播。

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
video/index.html        演示视频观看页（/video/；先试 GitHub Release demo.mp4，再试 ./demo.mp4）
src/
  main.js               装配入口：只做接线；三关场景载入与预载
  core/                 【已冻结】bus.js 事件总线 / loop.js 固定步长循环
                        vec.js 几何工具 / contracts.js 接口契约
                        sound-event-bus.js / blind-path-classifier.js
                        deduplicator.js / priority-scheduler.js / sound-event-schema.js
                        perf.js 性能采样 / ?perf=1 浮层 / 弱机降级
  audio/                空间音频引擎、materials 清单、probe、车流
  world/                移动 / 碰撞 / 场景加载 / 盲文阅览室（readingRoom.js）
  speech/               语音识别（asr.js）、预渲染台词播放与 TTS 兜底（voice.js）
  nlu/                  意图解析（12 条指令 + 同义词）
  ui/                   四屏界面与无障碍（screens.js）、剧情（story.js）、
                        显像（sonar.js / webgl.js）、小地图（minimap.js）、
                        盲文对照表（braille-chart.js）、输入（input.js）、读屏（a11y.js）
  game/                 tasks 任务 / session 单局结算 / braille 盲文门禁
                        braille-signs.js 主关卡盲文告示牌 3 选 1 / touch.js E 触摸
                        listening.js 第三关三听点 + 西门终章门控 / horror 隐藏关 / responder 应答
  part-a-subtitles/     Part A 字幕映射与列表渲染
  part-b-soundprint/    Part B 声纹包络与方向 HUD
  accessibility/        辅助显示总开关（字幕/声纹/振动/提示音）
  sound/                游戏状态 → SoundEvent 适配器；双模态装配入口
  config/               sound_map.yaml / subtitle_map.yaml / soundprint_style.json
content/                三关场景（scene1/2/3）、隐藏关（scene_horror）、
                        剧情（story1/321/3）、台词（lines.csv / lines.json）、意图用例
assets/                 语音 121 条（voice/）、声景与音效（amb/ sfx/）、_audio_src 生成脚本
tools/                  tts_build.py 台词预渲染、check_scene3.mjs、e2e_3act.mjs、e2e_smoke.mjs
docs/                   开发文档（见下）；demo-script.md 为 3 分钟讲解员手册
implementation/         审计、实现报告、Bug 审查、测试报告（合并前 test-report、合并后 merge-test-report）
story-design/           三关剧情设计、场景设计、校史资料与 56 条来源
spike/                  技术验证页（一次性工具，双击即可运行）
.github/workflows/      CI（Node 内置测试 + 覆盖率）
```

## 性能与稳定性

> 以下基线来自上游 `origin/main`（2026-12-22，合并前）；合并后完整验收见 `implementation/merge-test-report.md`，本轮未重跑性能基线。

- **基线实测**（无头 Edge 1280×720）：稳定 60 fps（p95 帧间隔 16.8 ms）；heap 2–3 MB；GC 后 DOM 节点回落（无泄漏）。
- **`?perf=1`**：左下角小浮层显示 FPS / 慢帧 / 最差帧 / longtask / heap；控制台 `window.__perf.summary()` 随时取快照。
- **弱机自动降级**：连续低帧率（<45 fps，采样 ≥90 帧）→ `html[data-perf-low="1"]`，自动关掉动画与阴影。
- **WebGL 上下文丢失恢复**：`webglcontextlost` → `preventDefault` 等恢复；`webglcontextrestored` → 清缓存、重建着色器与缓冲。
- **小地图 20 fps 节流**：124px 的轨迹画布不再每帧重画。

## 演示视频与现场材料

- **视频观看页**：`video/index.html`（本地 `/video/`；线上 `https://lvcheng1030.github.io/AI-TY/video/`）。页面先尝试 GitHub Release（tag `demo-video` 的 `demo.mp4`），失败回退 `video/demo.mp4`；都没有时显示「演示视频即将上线」占位，不出现坏播放器。当前仓库 `video/` 只有 `index.html`，视频本体待上传。
- **讲解员手册**：`docs/demo-script.md`（3 分钟：立意 → 玩法 → 盲文 → 隐藏高光 → 结局）；其中条数与旧操作仍为上游合并前口径，**现行操作以本 README 为准**。
- **现场方案与材料**：`docs/venue-setup.md`、`materials/README.md`。

## 文档

| 文档 | 内容 |
| --- | --- |
| **docs/作品说明.md** | **合并 main 后的作品说明：完成范围、自主设计、验证与限制** |
| docs/demo-script.md | 游园会 3 分钟演示脚本（讲解员手册） |
| docs/venue-setup.md | 现场布置与设备清单 |
| docs/ai-usage.md | AI 使用说明（早期记录，部分数字待更新） |
| docs/tasks.md | 早期开发任务分解（10 张任务卡，含验收标准） |
| docs/onboarding.txt | 给新人的操作指南，可直接复制发群 |
| docs/references.md | 调研与借鉴记录，含选型取舍 |
| docs/test-log.md | 测试记录（评审"验证与迭代"维度的证据） |
| docs/CONVENTIONS.md | 开发约定与文件归属 |
| docs/subtitle-list.md | Part A 字幕列表规范 |
| docs/soundprint-hud.md | Part B 声纹 HUD 规范 |
| docs/blind-path-classifier.md | 盲道脚步分类与双模态差异化规则 |

三关实现、合并验收与剧情文档（均在仓库内）：

| 文档 | 内容 |
| --- | --- |
| [story-design/README.md](story-design/README.md) | 三关剧情讨论结论与三关衔接链 |
| [story-design/final-plot.md](story-design/final-plot.md) | 三关统合剧情《最后一拍》 |
| [story-design/scene3-design.md](story-design/scene3-design.md) | 第三关场景设计（数据、听点、事实边界） |
| [story-design/research-seu.md](story-design/research-seu.md) | 东南大学文化资料与 56 条来源 |
| [implementation/audit.md](implementation/audit.md) | 三关实现前代码审计与改动方案 |
| [implementation/core-runtime.md](implementation/core-runtime.md) | listening / voice / session / main 实现报告 |
| [implementation/ui-flow.md](implementation/ui-flow.md) | 三关入口 / 结算 / 无障碍实现报告 |
| [implementation/audio.md](implementation/audio.md) | 第三关语音与音效资产实施记录 |
| [implementation/bug-review.md](implementation/bug-review.md) | 第一轮独立 Bug 审查与复测（H1/H2/H3/M1/M3 Fixed；M2/L1/L2 开放） |
| [implementation/test-report.md](implementation/test-report.md) | **合并前**三关版测试记录（2026-12-22 03:40 左右；历史） |
| [implementation/merge-test-report.md](implementation/merge-test-report.md) | 合并后最终回归（2026-12-22，0 失败、无阻断性合并回归；含 1 条非阻断观察与未覆盖项） |

## 环境

- 浏览器：桌面 Chrome / Edge 优先，Android Chrome 次之，iOS 尽力支持
- Python 3.12（**仅**用于 `tools/tts_build.py` 预渲染台词与 `assets/_audio_src/` 音效生成，不参与游戏运行）
- Node.js 22+（**仅**用于 `npm test` 及 `tools/` 下的校验 / e2e 脚本，不参与游戏运行；不需要 `npm install`）

## 许可与素材

- **语音**：`content/lines.csv` 的 **121 条**台词由 **edge-tts 预渲染** 为 `assets/voice/*.mp3`（约 5.07 MB；114 条三关版 + 7 条 `S_TOUCH_*`；构建期生成，不是运行时依赖）；运行期只在 mp3 缺失时退回浏览器 TTS 读 `content/lines.json`。
- **声景 / 音效**：原有 7 条声景 / 音效来自 freesound.org（CC0，逐条有来源链接、作者与许可证）；第三关新增 7 条（`spring_drip`、`hall_echo`、`pine_hollow`、`meian_beats`、`meian_last_beat`、`crossing_green`、`record_click`）**全部为合成拟音**（`assets/_audio_src/make_sfx.py`，固定种子可复现），不是实景或历史录音。
- **盲文**：`H` 盲文对照表按标准英语一级盲文（Grade 1）的字母 / 数字符 / 大写符 / 常用标点自实现（`src/ui/braille-chart.js`），不复制第三方字表或图片；三块牌面为自写小写拼音，答案为自写中文。
- **校史与东南大学文化**：参考 `story-design/research-seu.md` 的 **56 条** 公开来源（2026-12-22 访问；含东南大学官网、校史馆、四牌楼校区管委会、校友总会、图书馆等）；关键引用与事实边界见 `story-design/scene3-design.md` §10。
- **虚构声明**：陈老师（陈砚）、阿宁、阿遥、旧资料室、旧系刊、321 号旧借阅条、旧资料《校园夜路》、磁带、西门外路口事故均为虚构，不对应真实人物、馆藏或校史事件；**四牌楼与西门为真实地名**；校史与校园信息参考公开资料；**路线、时间与门禁为压缩设计，非实景测绘**。
- **引用红线**：不出现校徽；**不播校歌音频**，仅引用「六朝松下听箫韶」一句并署名王步高《东南大学校歌》；校训牌按公开校史资料写「止于至善」与 2002-03-29 确定；古琴点拍、回声、松风、过街提示音与录音键都是合成拟音，未使用非遗、校歌或真实路口录音。
- 完整登记与致谢见 `content/credits.md`，提交前逐条核对。**只用 CC0 或明确允许商用的素材**——这项会被评审核查。
