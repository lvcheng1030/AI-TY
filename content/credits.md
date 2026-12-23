# 《循声而至》· 素材、文案与鸣谢

> **v3 现实向修订（2026-12-23）**：剧情、语音与声明按 B-lite 再修；本条记录里的语音/测试数字已同步为 v3 的 121 条；详见 `../story-design/realism-20261223/00-realism-synthesis.md` 与 `../implementation/v3-realism-test-report.md`。

> 文件所有者：T3（第 1 关阶段，见 `docs/tasks.md`）；2026-12-22 三关版 / 合并 main 后补记：〇、七节。
> 对接：`content/scene1.json` 由 `src/world/scene.js` 载入；台词 id 与 `content/lines.csv`
> 交叉核对（T5 的管线先落地，本文的牌子台词以它为准）。
> **评审会逐条核对本文件。素材没有来源和许可证 = 硬伤。**
>
> **读法**：一～六节是 2026-11-22/25 第 1 关阶段（当时只有场景 1、27 条语音）的原始登记，
> 保留作为核对记录与设计历史；三关版 / 合并 main 后的声明、新增语音 / 音效、校史来源与鸣谢见 **〇**、**七**。
> 文中「27 条」「只有场景 1」等数字与范围是当时的记录，不是三关版现状。

---

## 〇、三关版总览、声明与鸣谢（2026-12-22）

### 0.1 三关与范围

《循声而至》共 **三关主线 + 一个可选隐藏关**：

| 关 | 标题 | 场景 id | 地点 |
| --- | --- | --- | --- |
| 第 1 关 | 《夜路》 | `dorm_to_teach` | 宿舍 → 教学楼 |
| 第 2 关 | 《最后一页》 | `braille_reading_room` | 旧资料室（曾兼盲文阅览）· 夜 |
| 第 3 关 | 《最后一拍》 | `sipailou_last_beat` | 四牌楼 · 夜（南大门 → 中央大道 → 涌泉池 · 大礼堂 → 六朝松 → 梅庵 → 西门） |
| 隐藏关 | 「那一声」 | `horror_crossroad` | 西门外 · 十字路口（第 1 关草地可选暗线） |

三关衔接：第 1 关取 321 号借阅条 → 第 2 关用 321 开旧资料室的门、听磁带、得旧资料与四牌楼便条 → 第 3 关听回声 / 风 / 点拍三处、集三格听印，到西门在空白续页上补一行、翻 B 面按下录音键。完整剧情见 `../story-design/README.md`、`../story-design/final-plot.md`。

### 0.2 虚构与引用声明（全作口径）

- **虚构**：陈老师（陈砚）、阿宁、阿遥、旧资料室、旧系刊、321 号旧借阅条、旧资料《校园夜路》、磁带、西门外路口事故，全部为剧情虚构，不对应真实人物、馆藏、校史档案或校史事件。**四牌楼与西门为真实地名**；路线、时间与门禁为压缩设计。
- **校史事实**：建筑与校史信息参考公开资料（`../story-design/research-seu.md`，**56 条来源**，2026-12-22 访问）：南大门 1933 · 杨廷宝；大礼堂 1930-03 动工 / 1931-04 竣工；孟芳图书馆 1923、张謇题「图书馆」、今行政办公；六朝松为桧柏、相传六朝遗株、树心已空；梅庵 1916 / 1933、王燕卿设帐授古琴、梅庵琴派；校训「止于至善」出处与 2002-03-29 确定。
- **路线为压缩设计，非实景测绘**：第三关盲道约 105 m（对应现实约 200 米中央大道等），方位顺序据公开资料整理，不是校园实测距离。
- **不出现校徽**：不重绘、不变形、不做谜题、不拟声。
- **不播校歌音频**：仅引「六朝松下听箫韶」一句，署名「王步高词《东南大学校歌》」；不改编旋律、不做恐怖触发、不混入提示音。
- **合成拟音**：第三关新增 7 条音效（`spring_drip`、`hall_echo`、`pine_hollow`、`meian_beats`、`meian_last_beat`、`crossing_green`、`record_click`）全部为程序合成，不是实景 / 历史录音；未使用古琴、校歌、非遗或真实路口采样。`crossing_green` 为两声纯提示音（无人声），「绿灯，请通行。」由 `L_S3_GREEN` 预录语音负责。
- **校训事实与克制表述**：「止于至善」按公开校史资料写（校训牌为可选读牌 `L_S3_MOTTO`，注明出自《礼记·大学》、2002-03-29 确定），不引申为校方释义；「六朝松只听风不敲」「孟芳只作可选读牌、不设借阅台 / 还书箱」「梅庵不是庙」。
- **语音**：`content/lines.csv` 的 **121 条**台词由 **edge-tts 预渲染** 为 `assets/voice/*.mp3`（构建期合成，不是真人录音；114 条三关版 + 7 条 `S_TOUCH_*`；陈老师 / 磁带 / 旧盲文为 `yunjian` 音色）。
- **盲文**：`H` 盲文对照表按标准英语一级盲文（Grade 1）的字母 / 数字符 / 大写符 / 常用标点自实现（`src/ui/braille-chart.js`），不复制第三方字表或图片；主关卡三块牌面为自写小写拼音，答案为自写中文。
- **素材**：旧声景 7 条来自 freesound.org，均为 CC0（逐条来源见第三节）；新增语音 / 音效为本项目自制，无第三方素材许可。
- **致谢**：东南大学官网、校史馆、四牌楼校区管委会、校友总会、图书馆等公开资料（完整 56 条来源与访问记录见 `../story-design/research-seu.md` §10）；freesound.org 的 7 位原作者（见第三节）；以及为本作资料核对、设计评审与测试出力的每位成员。

### 0.3 相关文档

- 三关剧情：`../story-design/README.md`、`../story-design/final-plot.md`、`../story-design/scene3-design.md`
- 校史资料与 56 条来源：`../story-design/research-seu.md`
- 实现报告：`../implementation/audit.md`、`core-runtime.md`、`ui-flow.md`、`audio.md`
- 独立 Bug 审查与第二轮复测：`../implementation/bug-review.md`（H1/H2/H3/M1/M3 Fixed；M2/L1/L2 开放）
- 合并后的最终测试结果：`../implementation/merge-test-report.md`（2026-12-22，0 失败、无阻断性合并回归：`pnpm test` 105/105、`check_scene3` 183/183、全链路 e2e 243 项 0 失败（279.7s）、`--only=s3` 170 项 0 失败）
- 合并前三关版测试记录（历史）：`../implementation/test-report.md`（2026-12-22 03:40 左右，0 失败）
- 3 分钟讲解员手册：`docs/demo-script.md`；演示视频观看页：`video/index.html`

---

## 一、告示牌文案（以 T5 已生成的台词为准）

原本 T3 写的是三块"真实校园标牌"（无障碍通道指引 / 共享单车禁停区 / 教学楼方向指示）。
但 T5 在 T3 之前就已经用 edge-tts 生成了 27 条台词并合入 main，**牌子能念什么由
`content/lines.csv` 决定**，其中原三块牌子的台词只有三条（三关版新增的借阅条 `L_SIGN_SLIP` 见第二节）：

| 台词 id | 文本 |
| --- | --- |
| `L_SIGN_01` | 此处为盲道，请勿占用。 |
| `L_SIGN_02` | 无障碍通道，前方五十米。 |
| `L_SIGN_03` | 共享单车请停放在线内。 |

补第四条台词要重跑 TTS（`pip install edge-tts` 在 11-22 当时的环境装不上），所以这里
**让场景去适配已经生成的台词**，而不是反过来。三块牌与台词的对应关系（坐标为三关版现状）：

| 牌子 id | 位置 | 台词 id | 玩家听到 | 作用 |
| --- | --- | --- | --- | --- |
| `sign_guide` | `(1.0, -2.5)` | `L_SIGN_02` | 无障碍通道，前方五十米。 | 刚出门，确认自己走在正确的路上 |
| `sign_bikes` | `(1.1, -5.6)` | `L_SIGN_03` | 共享单车请停放在线内。 | 在自行车堆前解释这片障碍，也是 `read` 任务的目标 |
| `sign_corner` | `(-0.75, -22)` | `L_SIGN_01` | 此处为盲道，请勿占用。 | 路口那块牌——**不提供方向信息**，见下 |
| `sign_slip` | `(-15.2, -22.0)` | `L_SIGN_SLIP` | 夜间借阅条，第 321 号…… | 三关版新增：第 1 关终点的 321 号借阅条（`reach_teach.line` 同用此句） |

### 差一条"路口左转"的台词，以及为什么还能玩

理想情况下路口那块牌应该说"教学楼在左手边"，但 `lines.csv` 里没有这句，
而重跑 TTS 在 11-22 当时的这个环境做不到（没有 edge-tts）。

替代方案是让**环境本身提供方向**，这在纯音频游戏里是更常见的做法：

1. 盲道在路口**真的向左折**——玩家脚下的触感变化就是最直接的方向信息
2. 继续直走会离开盲道，1.5 米后触发 `S_DEVIATION`「你偏离了盲道。」
3. 西侧有 `crowd`（路口人群）和 `wind`（草地风声）两个声源，左转方向**本来就有声音**

所以缺这条台词不是断链，只是少了一次明确的告知。**如果有人能装好 edge-tts，
补一句 `L_SIGN_04` 并把 `sign_corner` 指过去，体验会更好**——这一步留给 T5 或队长决定。

> 三关版补记（2026-12-22）：第 1 关已新增 `sign_slip` → `L_SIGN_SLIP`（321 号借阅条）；`L_SIGN_04` 仍未补，本段关于路口牌缺少方向信息的记录保留作历史。三关版 `lines.csv` 共 107 条（旧 27 + 新 80），合入 main 后为 114 条（+7 条 `S_TOUCH_*`），现实向 v2/v3 后为 121 条，见第七节。

---

## 二、台词 id 清单（已与 lines.csv 交叉核对）

`scene1.json` 里引用的 id 全部列在这里。`main.js` 的 `preloadVoice()` 会按
`signs[].line` 和 `tasks[].line` 预加载，**id 不存在就会在控制台报"缺失"，
玩家说"读一下牌子"时静默无声**——这种失败很难查，所以提交前必须核对。

| id | 引用位置 | 台词内容 | 在 lines.csv 中 |
| --- | --- | --- | --- |
| `L_SIGN_01` | `signs[sign_corner].line` | 此处为盲道，请勿占用。 | ✅ |
| `L_SIGN_02` | `signs[sign_guide].line` | 无障碍通道，前方五十米。 | ✅ |
| `L_SIGN_03` | `signs[sign_bikes].line` | 共享单车请停放在线内。 | ✅ |
| `L_SIGN_SLIP` | `signs[sign_slip].line`、`tasks[reach_teach].line` | 夜间借阅条，第 321 号。借阅人：陈老师…… | ✅ |
| `L_TASK_AVOID` | `tasks[bypass_bikes].line` | 你绕过了自行车，又踩回了盲道。做得好。 | ✅ |

以上 5 条是三关版 `scene1.json` 实际引用的 id，全部命中，无缺失。

> 早先版本里 `L_TASK_SIGN`（原 `read_bikes_sign.line`）与 `L_TASK_01`（原 `reach_teach.line`）曾在表中；三关版 `read_bikes_sign` 已不带 `line`、`reach_teach.line` 改为 `L_SIGN_SLIP`。这两条台词与 mp3 仍保留在 `lines.csv` / `assets/voice` 中（属既有遗留，不是缺失）。
>
> 合并 main 后，`sign_guide` / `sign_bikes` / `sign_corner` 三块改为**盲文告示牌**：按 `E` 读牌不再直接播 `L_SIGN_01..03`，而是打开点阵 + `H` 对照 + 3 选 1 作答（答对才完成 `read_bikes_sign`）；这 3 条台词与 mp3 仍保留作旧数据，见 7.5。

---

## 三、声景素材登记

### 实际需要的文件

T1 的 `src/audio/materials.js` 里 `MANIFEST` 是**冻结的清单**，
只认下面这些名字，文件放在 `assets/amb/` 与 `assets/sfx/`，都是 `.mp3`。
（这是第 1 关阶段的 7 条；三关版新增 7 条 `.wav` 合成拟音，`materials.js` 已兼容 mp3 / wav，见第七节。）

| 素材名 | 目录 | 用途 | 来源链接 | 许可证 | 作者 | 大小 / 时长 |
| --- | --- | --- | --- | --- | --- | --- |
| `traffic_low` | `assets/amb/` | 右侧车流，玩家靠它判断有没有走偏 | https://freesound.org/people/thesfxcompany/sounds/612272/ | CC0 | thesfxcompany | 472 KB / 57 s |
| `crowd` | `assets/amb/` | 路口人群，给"快到教学楼了"的氛围 | https://freesound.org/people/anturium.studio/sounds/818064/ | CC0 | anturium.studio | 1.25 MB / 149 s |
| `wind` | `assets/amb/` | 西侧草地风声，区分"走错方向" | https://freesound.org/people/Garuda1982/sounds/852236/ | CC0 | Garuda1982 | 1.24 MB / 156 s |
| `bike_bell` | `assets/amb/` | 自行车铃（可选，场景里暂未放置） | https://freesound.org/people/newagesoup/sounds/383631/ | CC0 | newagesoup | 21 KB / 3.4 s |
| `blocked` | `assets/sfx/` | 撞到障碍物的碰撞音 | https://freesound.org/people/Osiruswaltz/sounds/457741/ | CC0 | Osiruswaltz | 10 KB / 1.3 s |
| `success` | `assets/sfx/` | 任务完成音 | https://freesound.org/people/1bob/sounds/717771/ | CC0 | 1bob | 8 KB / 0.8 s |
| `hint` | `assets/sfx/` | 偏离提示音 | https://freesound.org/people/chungus43A/sounds/580789/ | CC0 | chungus43A | 19 KB / 2.7 s |

**素材原始标题**（点链接核对时用，标题和文件名对不上是正常的）：

| 文件名 | freesound 上的原标题 |
| --- | --- |
| `traffic_low.mp3` | AMBTraf_Distant Traffic Ambience, Kids, Birds, 7 am, Morning, Mumbai, INDIA |
| `crowd.mp3` | 09. AMBIENCE Jarmark Jakubowy Return Walk Crowd Festival Market Cathedral Street Old Town |
| `wind.mp3` | Abandoned Railway Embankment: Urban Midday Ambience with Wind |
| `bike_bell.mp3` | bicycle-bell_19.wav |
| `blocked.mp3` | Wall Bump 1.wav |
| `success.mp3` | victory chime |
| `hint.mp3` | Notification 1 |

**许可证核实方式**：全部经 freesound 搜索页的 `license:"Creative Commons 0"` 过滤取得，
并且**逐个打开原始页面确认页面内标注为 CC0**（7/7 命中），不是只看过滤器。
CC0 不要求署名，但署名是更好的实践，所以照样登记。

> ⚠️ **两点如实说明**
>
> 1. 下载的是 freesound 的**预览版 mp3**（URL 里的 `-lq`，码率较低，64–128 kbps）。
>    现场够用；若想要高音质，用账号重新下原文件、覆盖同名文件即可，代码不用改。
> 2. **这 7 条音色没有人试听过**（做这件事的是 AI，听不了）。
>    `traffic_low` 里带着晨间的鸟叫和小孩声、`crowd` 是集市人群、
>    `wind` 是废弃铁路路基的午后风声——按标题是贴的，但**必须由人戴耳机过一遍**，
>    不合适的换掉，别等现场才发现车流听起来像瀑布。

### 脚步三种材质：不需要素材

任务卡里把"脚步三种材质"算进了 8 条素材，但 T1 已经决定**脚步全部现场合成**
（`materials.js` 的 `STEP_PROFILE`：盲道 2.1kHz 脆响、水泥 900Hz 中等、草地 420Hz 闷响）。
理由是缺文件时不能静音，否则核心机制直接失效。所以 `assets/foot/` 里放文件也不会被加载。

**结论**：第 1 关阶段实际需要的是 **4 条环境音 + 3 条音效 = 7 个文件，已全部到位**（共 3.01 MB，单个最大 1.25 MB）。
三关版 `MANIFEST` 合计 14 条（旧 7 + 第三关新增 7，见第七节）。任务卡说的 8 条是按"每种材质一条"数出来的，跟当前实现已经对不上——以本文为准。

> 📌 **文件归属提醒**：任务卡给 T3 的文件清单只写了 `content/scene1.json` 和 `content/credits.md`，
> 但"声景素材 8 条"只能落在 `assets/amb/` 与 `assets/sfx/`。
> 这两个目录不在任何人的清单里，所以 T3 补上——**请在群里说一声**，
> 避免和 T1（`src/audio/*`）、T5（`assets/voice/*`）撞车。

---

## 四、两处接口不一致（11-22 记录，已处理）

### 1. `avoid` 任务缺 `obstacleId` 的定义

`content/schema.md` 写的是：

> `avoid`：绕过障碍后**重新回到盲道**，必填字段 `obstacleId`

但 `src/core/contracts.js` 的 `Task` typedef 只声明了
`id / type / target / radius / signId / line`，**没有 `obstacleId`**。

schema.md 自己规定"若发现不一致，以 contracts.js 为准并立即修正本文件"，
照这条字面执行，`avoid` 任务就没法知道要绕过哪个障碍——T7 的判定必然写不出来。

我在 `scene1.json` 里按 schema.md 写了 `"obstacleId": "bikes"`。
**这是我的判断，不是替 T0 改契约**：`contracts.js` 是冻结文件，我没动它。
建议 T0 负责人补一行 typedef，顺手在 schema.md 里标注一句。

> **后续（2026-12-22 复核）**：`src/core/contracts.js` 的 `Task` typedef 已补上 `obstacleId`（T0 补记，见 `contracts.js` 的「关于 obstacleId」注释），本条已解决。

### 2. 素材条数

见上一节。以 `materials.js` 的 `MANIFEST` 为准。

> **后续（2026-12-22 复核）**：三关版 `MANIFEST` 在保留旧 7 条的基础上新增 7 条（`spring_drip` 进 amb；`hall_echo`、`pine_hollow`、`meian_beats`、`meian_last_beat`、`crossing_green`、`record_click` 进 sfx），共 amb 5 + sfx 9 = 14 条，详见第七节。

---

## 五、几何与节奏（给 T8 真机测试用）

| 项 | 数值 | 说明 |
| --- | --- | --- |
| 路线长度 | 38 米 | 北段 23 米 + 西段 15 米（11-25 按 0.5 等比缩短，见 test-log T-011） |
| 纯直走耗时 | 约 32 秒 | 1.2 m/s（T2 的 `WALK_SPEED`） |
| 含交互耗时 | 约 45–55 秒 | 读牌、敲杖、绕行、重新找盲道 |
| 起点朝向 | `heading: 0`（正北） | 填错就是一开局朝反方向走，见 schema 的警告 |
| 车流位置 | `x = +7`（右手边） | 朝北走时右手是东，这是"靠车流保方向"的依据 |
| 障碍覆盖 | `x ∈ [-0.8, 0.8]` | 盲道只有 `x ∈ [-0.6, 0.6]`，含玩家半径 0.35 后绕行至少要偏 1.15 米 |

> **绕行时是否听到偏离提示，取决于绕多远，这是预期行为。**
> T2 的偏离阈值 1.5 米、冷却 6 秒。缩短后的场景绕行只需偏 1.15 米，
> 实测点 `(1.40, -16.95)` 偏离 1.40 米，**不会**触发提示；
> 若绕到 2 米开外就会听到「你偏离了盲道。」——那也是对的，
> 它确实是在提醒你偏离了。记录时按这个理解写，别记成缺陷。

---

## 六、自测记录

> 以下是 2026-11-22/25 第 1 关阶段的自测；三关阶段的静态校验、Node 单测与端到端测试见 `../implementation/test-report.md`（合并前，2026-12-22 03:40 左右，0 失败）；合并后的最终结果见 `../implementation/merge-test-report.md`（2026-12-22，0 失败：`pnpm test` 105/105、全链路 e2e 243 项 0 失败）。

| 日期 | 测什么 | 结果 | 据此改了什么 |
| --- | --- | --- | --- |
| 2026-11-22 | JSON 语法与字段完整性（46 项脚本校验） | 46 项全过 | 无需改动 |
| 2026-11-22 | 用 T2 的 `scene.js` 真加载器解析 | `load()` 返回 OK；1 盲道 / 3 矩形 / 1 障碍 / 4 声源 / 3 牌 / 3 任务全部解析 | 无需改动 |
| 2026-11-25 | 缩短后重新沿路线采样（北段 23 米 + 西段 15 米，每 0.5 米一点） | 78 个采样点**全部** `tactile`，最大偏离 0.0000 米 | 无需改动 |
| 2026-11-25 | 缩短后绕行点偏离是否触发提示 | `(1.40,-16.95)` 偏离 1.40 米 **低于** 1.5 米阈值，不触发；绕到 2 米开外则触发 | 判定符合预期，非缺陷 |
| 2026-11-22 | 三块牌的可达性（`nearestSign` 半径 3 米） | `(0,-12)`→sign_access、`(0,-31)`→sign_bikes、`(0,-44.5)`→sign_fork，全部命中 | 无需改动 |
| 2026-11-22 | 下载 7 条声景素材并核对许可证 | 7/7 到位，共 3.01 MB，单个最大 1.25 MB；逐个打开原始页面确认 CC0 | 无需改动 |
| 2026-11-22 | 文件名与 `materials.js` 的 `MANIFEST` 对齐 | 7 个名字全部命中，无遗漏无多余 | 无需改动 |
| 待办 | 起服务器后 `scene:loaded` 是否触发、按住 W 5 秒是否仍在盲道 | 未测 | 需要浏览器，留给 T8 |

> 以上为第 1 关阶段的历史记录；其中 `sign_access` / `sign_fork` 是缩短前的旧牌子 id，三关版 `scene1.json` 的牌 id 已是 `sign_guide` / `sign_bikes` / `sign_corner` / `sign_slip`（4 块牌），任务仍为 3 个。

---

## 七、三关版 / 合并 main 新增语音、音效与鸣谢（2026-12-22）

### 7.1 语音：121 条（旧 27 + 三关新 80 + 合并 main 7 + v2/v3 增补 7）

- `content/lines.csv` / `content/lines.json`：121 条，id 无重复；`lines.json` 是 id → 文本，供缺 mp3 时浏览器 TTS 兜底，也用于读屏字幕。
- `assets/voice/`：121 个 mp3，共 **5.07 MB**（5,311,296 B）；`assets/voice/manifest.json` 记录 `{text, hash, voice}`，与 CSV 同步。
- 原有 27 条未覆盖（mtime 仍为 2026-12-21 23:19:13）；三关版新增 80 条（S1 7 / S2 21 / S3 52）；合入 main 再增 7 条 `S_TOUCH_*`（`S_TOUCH_BIKES`、`S_TOUCH_LAMP`、`S_TOUCH_BIN`、`S_TOUCH_PLANTER`、`S_TOUCH_WALL`、`S_TOUCH_GENERIC`、`S_TOUCH_NOTHING`）。均由 `tools/tts_build.py` 调用 **edge-tts** 生成；音色以 `xiaoxiao` 为主，陈老师 / 磁带 / 旧盲文用 `yunjian`。
- 复现：`python tools/tts_build.py`（幂等，只补缺失 / 变更）；`python tools/tts_build.py --list` 应为「需要合成 0 条 / 跳过 121 / 失败 0」。
- 运行期缺 mp3 时的兜底：`src/speech/voice.js` 读 `content/lines.json` 的真实文本走 `speechSynthesis`（`fallbackTts`），仍按同一队列发 `SPEAK_STARTED / SPEAK_ENDED`；不会静音卡死。
- 说明：121 条中有 4 条是既有遗留（`L_TASK_01`、`L_TASK_SIGN`、`L_TRAFFIC_HINT`、`L_ARRIVE`），三关版 `src/` 与 `content/` 未再引用，但台词与 mp3 原样保留（总数仍按 121 计）；`S_TOUCH_*` 7 条与 `src/game/touch.js` 的触感文案一一对应（5 种障碍 + 通用 + 空手）。

### 7.2 第三关新增 7 条合成拟音

| 文件 | 目录 | 时长 | 用途 | 性质 |
| --- | --- | ---: | --- | --- |
| `spring_drip.wav` | `assets/amb/` | 12.0 s（无缝循环） | 涌泉池水声 | 合成拟音 |
| `hall_echo.wav` | `assets/sfx/` | 6.8 s | 大礼堂：敲一下 → 还半拍 → 三下渐弱 + 长混响 | 合成拟音 |
| `pine_hollow.wav` | `assets/sfx/` | 8.0 s | 六朝松：空树腔风 | 合成拟音 |
| `meian_beats.wav` | `assets/sfx/` | 6.8 s | 梅庵点拍：3 拍 → 2 拍 → 1 拍 | 合成拟音 |
| `meian_last_beat.wav` | `assets/sfx/` | 0.6 s | 接上的最后一拍 | 合成拟音 |
| `crossing_green.wav` | `assets/sfx/` | 3.0 s | 西门：两声过街提示（**纯提示音，无人声**） | 合成拟音 |
| `record_click.wav` | `assets/sfx/` | 0.6 s | 录音键：按下 → 锁扣 → 磁带起转 | 合成拟音 |

- 生成脚本：`assets/_audio_src/make_sfx.py`（numpy + wave，固定随机种子，可逐字节复现；`--only` 可重出单项）。
- 校验：`assets/_audio_src/check_audio.py`、`assets/_audio_src/validate_assets.mjs`；`src/audio/materials.js` 现在兼容 mp3 / wav，`MANIFEST` 中 amb 5 + sfx 9 = 14 个名字。
- 不是实景 / 历史录音；未使用古琴、校歌、非遗或真实路口采样；`crossing_green` 不对应任何真实路口。
- **已知边界**：以上为波形 / 包络 / 频段 / 时长 / 真实 `AudioContext` 解码层面的校验（`../implementation/audio.md`）；**未做人耳试听**，音色是否合适需由人戴耳机过一遍。

### 7.3 校史与东南大学文化来源（完整 56 条见 `../story-design/research-seu.md`）

`../story-design/research-seu.md` 于 2026-12-22 访问并核对 **56 条来源**（正文以 [S01]–[S56] 标号；含官方来源与媒体来源，未把百科列为证据）。本作实际用到的关键来源：

| 用途 | 来源 | 链接 |
| --- | --- | --- |
| 学校沿革 / 校训 / 校风 | [S01] 东南大学《学校简介》、[S04] 校史馆《校训、校风》 | https://www.seu.edu.cn/2023/0519/c47217a446087/page.htm · https://history.seu.edu.cn/18738/main.psp |
| 历史沿革 | [S02] 东南大学《历史沿革（概览）》 | https://www.seu.edu.cn/28444/ |
| 校歌歌词 / 释义 | [S09]《东南大学校歌歌词》（王步高）、[S10]《东南大学校歌释义》 | https://www.seu.edu.cn/2009/1027/c5a8305/page.psp · https://www.seu.edu.cn/2023/0527/c47312a446812/page.htm |
| 校标与标识声明 | [S08] 东南大学《校标》 | https://www.seu.edu.cn/2017/0531/c47218a446691/page.htm |
| 四牌楼校区 / 地标 | [S14] 校友总会《四牌楼校区》、[S15] 校区管委会《校区简介》 | https://seuaa.seu.edu.cn/2023/1228/c51495a477423/page.psp · https://splgwh.seu.edu.cn/25023/list.htm |
| 大礼堂 | [S16] 四牌楼校区《大礼堂》 | https://splgwh.seu.edu.cn/2019/0923/c25044a287192/page.htm |
| 孟芳图书馆 | [S17] 四牌楼校区《孟芳图书馆》 | https://splgwh.seu.edu.cn/2021/0426/c25044a369498/page.htm |
| 六朝松 | [S18] 四牌楼校区《六朝松》 | https://splgwh.seu.edu.cn/2021/0426/c25044a369505/page.htm |
| 梅庵 | [S19] 四牌楼校区《梅庵》 | https://splgwh.seu.edu.cn/2021/0426/c25044a369506/page.htm |
| 南大门 | [S20] 四牌楼校区《南大门》 | https://splgwh.seu.edu.cn/2021/0426/c25044a369507/page.htm |
| 梅庵琴派（非遗名录，仅作背景） | [S42] 中国非物质文化遗产网《古琴艺术（梅庵琴派）》 | https://www.ihchina.cn/art/detail/id/12489.html |

> 事实口径以 `research-seu.md` §8 的待核实清单为准：梅庵年代取 1916 / 1933（异说见来源）；孟芳取 1923；六朝松不写具体岁数；校训写 2002-03-29 确定；五校名按官方次序。引用短句均来自公开来源；未使用校徽图形、校歌音频或未授权古琴 / 路口录音。

### 7.4 旧登记中仍需保留的说明

- 第一至六节的旧素材来源（freesound 7 条 CC0）、第 1 关文案与几何数据仍然有效；其中「27 条台词」是 11-22 的状态，三关版为 114 条，现实向 v3 后为 121 条。
- 第一节里「当时装不上 edge-tts」是 11-22 的环境；12-22 三关版已用 edge-tts 补齐 80 条，合并 main 后再加 7 条 `S_TOUCH_*`，并新增 `content/lines.json`。
- 第四节的两处「待团队确认」已处理：`contracts.js` 已补 `obstacleId`；`materials.MANIFEST` 已扩展到 14 条（旧 7 + 新 7）。
- 三关版 / 合并 main 后涉及的实现细节与已知限制，以 `../implementation/` 的报告（含 `bug-review.md`）与 `../implementation/test-report.md`（合并前历史）、`../implementation/merge-test-report.md`（2026-12-22，0 失败）为准。

### 7.5 合并 main（8a6f338）带来的盲文、触摸与展示内容

- **主关卡三块盲文告示牌**：`content/scene1.json` 的 `sign_guide` / `sign_bikes` / `sign_corner` 新增 `braille`（小写拼音）、`answer`、`hint` 字段；`E` 读牌后打开点阵面板，`H` 打开 5 页盲文对照表（`src/ui/braille-chart.js`，标准英语一级盲文 Grade 1 自实现），`1/2/3` 3 选 1 作答；答对 `sign_bikes` 才完成 `read_bikes_sign`（`src/game/braille-signs.js`）。降难度后牌面约 23 / 33 / 19 格（原 53 / 74 / 58）；答错一次或 25 秒给部位提示。
- **E 触摸**：`src/game/touch.js` 在告示牌 4 m 外时摸 1.8 m 内最近障碍物，输出 5 种专属触感 + 通用 / 空手（7 条 `S_TOUCH_*`，`xiaoxiao`）；盲文牌 / 门禁仍走 `E`（scene2 由 `braille.js` 处理）。
- **3 步开始页与性能**：开始页 3 步（耳机检查在第一步）；`?perf=1` 浮层、弱机自动降级、WebGL 上下文恢复、小地图 20 fps 节流（详见 README「性能与稳定性」）。
- **视频观看页 / 演示脚本**：`video/index.html`、`docs/demo-script.md`、`docs/venue-setup.md` 已随 main 落盘；视频本体走 GitHub Release（tag `demo-video`，附件 `demo.mp4`），当前仓库内无 `video/demo.mp4`。
- **来源**：以上内容来自上游 main；未新增第三方素材（7 条 `S_TOUCH_*` 由 edge-tts 生成，盲文编码自实现）。`docs/demo-script.md` 仍含合并前口径（34 条语音、旧操作说明）；现行口径以 README 与 `docs/作品说明.md` 为准。
