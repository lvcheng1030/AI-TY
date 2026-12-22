# 《循声而至》三关实现 · 独立 Bug 审查（task-15）

- 审查人：bug-reviewer（独立唱反调；只读，不改 `src/**`、`content/**`、`assets/**`）
- 审查时间：2026-12-22 02:54–03:20（UTC+8）
- 工作源码：`AI-TY-3act/`；基线：`AI-TY-current/AI-TY-main/`（用 `git diff --no-index` 核对过 7 个 src 文件 + content）
- 服务器 `http://127.0.0.1:8010/` 全程未停；自启无头 Edge 用独立端口 9455 / 独立临时 profile，跑完已关闭（已确认无残留进程、端口已释放）
- 参考：`implementation/audit.md`、`core-runtime.md`、`ui-flow.md`、`audio.md`、`test-report.md`，以及 `tools/e2e_3act.mjs`、`tests/listening.test.js`、`tools/check_scene3.mjs` 源码与结果
- 本次新增：`implementation/bug-review.md`（仅此文件）
- **第二轮（03:15–03:40）**：lead 修复 **H1 / H2 / H3 / M1**（并附带修 M3 的 story guard）后，我做了独立复测 → **H1/H2/H3/M1/M3 均 Fixed，未发现回归**；修复后全链路 e2e **241/241 PASS**（285.1s，H1a 测试自身的陈旧事件 bug 也已被 test-engineer 修掉并复跑）；M2 / L1 / L2 仍为开放项。详见 **§0.1**（前文 §2/§3 的初检记录保留原文，只加「复测」标记）。

---

## 0. 结论（先看这里）

**没有发现会让「照 e2e 脚本路径走三关」失败的阻断级缺陷**：test-engineer 的 211 项全链路、140 项 only-s3 均通过，我复跑静态/单测/资产校验也全绿；三听点、缺印门控、终章 5/5 的**正向路径**在代码与我的独立探针里都成立。

但按「真实玩家会怎么按」走，有 **3 个高优先级问题**（3 个都已用无头浏览器 + 真实键/点击部分或完整复现；H3 的另外 3 个听点为几何 + 代码确认）。**（第二轮复测后：H1/H2/H3/M1/M3 已 Fixed；M2/L1/L2 仍开放；初检表保留原文，见 §0.1。）**

| 级别 | 编号 | 一句话 | 证据 |
|---|---|---|---|
| 高 | **H1** | S3 中途按 **Esc / 点「结束本局」** 后，听点/终章状态机仍在后台跑：结算页先显示 0/3 或 4/5，随后又发 `TASK_DONE`、播 `L_TASK_ECHO`/`L_S3_RECORD`、改 `a11y-live`，甚至把**终章剧情字幕盖在结算页上**继续播 | **已独立复现 ×2**（echo fx 中途 Esc；三印后读西门 voice 中途 Esc） |
| 高 | **H2** | S1 没读「共享单车」告示牌就到教学楼 → 2/3、`completed=false` → **「下一关」不出现**，玩家只看到「没走完，换一局再来」；而「必须读车旁告示牌」在 S1 任务说明/途中没有任何提示 | **已独立复现**（绕行+到终点、不按 4） |
| 高 | **H3** | S3 每到听点，进区提示说「读一读听点牌」，但**按 4 时牌还不在 4m 读牌半径内**：wind/beat/west 区边按 4 完全没声音（无 `S_NO_SIGN` 反馈，a11y 却播「读告示牌」）；echo 区边按 4 会**读成更近的「涌泉池」牌**，再往前还有约 1.5m 的「哪块牌都读不到」空窗 | **已独立复现 echo**（真 4 读到 `L_S3_SPRING`）；wind/beat/west 为逐米几何计算 + 代码确认 |
| 中 | M1 | S1 终点句 `L_SIGN_SLIP` 被同级语音/队列挤占时，`session` 的 5s 上限仍然会提前结算（test-report §5.1 初跑实测）；「先读牌（已开播）再进 reach」也是同一缺口（几何存在，未实跑） | test-report 实测 + 代码/几何 |
| 中 | M2 | 读牌/缺印提示的**语音队列不清不重**：缺印读西门后立刻回梅庵，旧的「还差梅庵的点拍」仍排在 `L_S3_MEIAN` 后面播（e2e 实测读梅庵 → 起拍约 55s）；重复按 4 会把整段牌文再排一遍（同一句也不去重）；我的探针里 `L_S3_HALL` 因同优先级 `L_S3_SPRING` 还占着而 >5s 没起播 | test-report §5.2 + 探针 + 代码 |
| 中 | M3 | 无 mp3 走浏览器 TTS 时，story 的 `voiceGuard`（`2400+220×字数`）恒小于 TTS 自己的估时（`3000+240×字数`），长句可能在 TTS 念完前被 guard 切掉 | 仅代码/算术，**未在真 TTS 实跑**（推测） |
| 低 | L1 | S1 重复 `TASK_DONE(bypass_barrier)`（tasks 与 listening 各发一次）时 `screens.S.stats.tasksDone` 可到 6/5（session 去重，结果页仍 5/5） | 代码 + core-runtime §4 已知 |
| 低 | L2 | `whereLine` 在梅庵—六朝松之间几段 0.5m 小缝说「盲道往北」（实际往西）；`844×390` 横屏开始页 `scrollHeight 474 > 390`（旧问题，可滚） | 代码/几何 + 探针量测 |

**给 lead 的优先级建议**：先修 **H1**（改动最小、收益最大：`listening.update` 在 `!session.isRunning()` 时直接 return / `SESSION_END` 置 halt，不 reset 听印），再处理 **H3**（读牌半径/提示与 `S_NO_SIGN` 反馈，或挪 `sign_spring`/延迟 zone 提示）和 **H2**（S1 的「下一关」门控或任务提示），其后是 M1/M2 的 `session`/`voice` 队列边界。**不需要回滚三关实现**：正向主线、三听点、终章 5/5、S3 不计分/不写 best、Alt、剧情 Esc、collision、107 语音/7 sfx 都成立。

> **第二轮复测更新（2026-12-22 03:15–03:40）**：上述 H1/H2/H3/M1 与顺带修的 M3 均已 Fixed；下面是修复后的独立复测矩阵，正文 §2/§3 的初检原文保留作对照。

---

## 0.1 第二轮：lead 修复后的独立复测（H1/H2/H3/M1/M3 → Fixed）

**复测环境**：仍只读 `AI-TY-3act/`（当前 8010 即新代码）；自启无头 Edge（端口 9455 / 独立临时 profile / 各自关停）；长距离用 `teleport` 缩短、读牌/敲杖/Esc 用真实 CDP 键、开始流程用真实 CDP 鼠标点击（与第一轮一致）。本轮只新增了 `implementation/bug-review.md` 的这段更新，未改源码。

### 0.1.1 修复改动（读当前源码确认）

| 项 | 当前源码位置 | 修复要点 |
|---|---|---|
| H1 | `src/game/listening.js:220-237`、`416,444,481` | `update()` 先清理 `liveFx`，然后 `if (!session.isRunning()) return;`；`onIntent` / `onCaneRequest` / `onPineHit` 加 running 守卫 |
| H2 | `src/ui/screens.js:1047-1069`、`1166-1181` | S1 未完成但 `tasks.isDone('reach_teach')` → 也显示下一关；`resultLine` 到达即用到达句；仍如实显示 2/3、评级 C·40、**不写 best** |
| H3 | `src/game/tasks.js:192-198`、`src/game/listening.js:258-265,281-286` | 无牌时 `tasks.onIntent` 播 `S_NO_SIGN`；三听点与西门的 zoneLine 改为「`inZone` 且本牌是 4m 内最近牌」才播 |
| M1 | `src/game/session.js:21,150-161` | `onTick`：到点时若 `pendingEndLine && (voice.isSpeaking() || voice.queueLength()>0)` → `autoEndAt = now()+1000` 顺延，不再 5s 硬切 |
| M3（附带） | `src/ui/story.js:323-325` | `guardMs = max(6000, 3000 + 250×字数)`，与 voice 的 `ttsGuard` 对齐（不再短于 fallback 的 `3000+240×字数`） |

### 0.1.2 复测矩阵（全部独立实跑）

**新探针 probe4（R1+R2+R3）：36/36 PASS；probe5（R4a+R4b）：12/12 PASS；probe6（R5「再来一局」后重播 + echo fx 中 Esc）：8/8 PASS；CDP error/exception/HTTP 0。**
**静态回归：`node --test`（8 文件）49/49（含 listening 14/14）；`node tools/check_scene3.mjs` 183/183 ALL PASS。**

| 修复项 | 复测步骤 | 实际结果（关键读值） | 判定 |
|---|---|---|---|
| **H1** echo fx 中 Esc（R2） | S3 → 跳 intro → 等预载 → `teleport(0,-42)` → 面板「读牌」真点击 → 真空格 → `phase='fx'` 后 0.6s 真 Esc → 观察 8s | 结算页 `听印 0/3、完成 0/5`；Esc 后 8s 内事件只有 `S_END` started/ended + `session:end`（+6ms），**无 `task:done` / 无 `L_TASK_ECHO` / 无 story**；echo 停在 `{read:true,got:false,phase:'fx'}`、进度 0/3、a11y 保持结算 summary；`liveFx=0`（回声源已收）；点「再来一局」→ 三听点全清、story 重播、session running | **Fixed** |
| **H1** 西门 voice 阶段 Esc（R3） | 真 4/空格 走完 echo→wind→beat（3/3）→ `teleport(-45.4,-56)` 读 `sign_west` → `west='voice'` 后 1.2s 真 Esc → 观察 10s | 结算页 `听印 3/3、完成 4/5`（如实，未写页）；**10s 后 `storyOn=false`、`west` 停在 `'voice'`**、无 `L_S3_GREEN` / `L_S3_OUT_*` / `write_last_page` / `L_S3_RECORD`，仅 `S_END` + `session:end`；progress 仍 3/3；「再来一局」全清 | **Fixed** |
| **H2** S1 不读车旁牌到终点（R1） | 绕行（不按 4）→ 到 `reach_teach` → 等 18.9s `L_SIGN_SLIP` 播完自动结算 | `completed=false,2/3`（如实）；`resultLine` = 到达句「你到了教学楼…陈老师。」；**`#t6-next` 可见、`?scene=scene2`、焦点在 next**；stats 仍「2 / 3」「C·40」；**best=null（未完成不写）**；真点击 `#t6-next` → 新页 `braille_reading_room` + 开始页 | **Fixed** |
| **H3** zone 提示与读牌对齐（R3） | 在旧入区点（echo `(0,-37.5)`、wind `(-34.5,-56)`、beat `(-36.0,-56)`、west `(-44.5,-56)`）各停 1.5s；再到可读点 `(0,-41)`、`(-32.5,-56)`、`(-36.3,-56)`、`(-45.4,-56)` | 旧点**不再播** zone 提示（`zoneSeen` 未置位）；到可读点即播 zone 提示；真 4 读牌 `read=true`；随后 echo→wind→beat 正常盖章 1/3→2/3→3/3；west 提示→真 4→`west='voice'` | **Fixed** |
| **H3** 无牌拒答（R1） | S1 在 `(0,-14)`（4m 内无牌）真 4 | `SPEAK S_NO_SIGN` → `speak:started` → 约 5.7s 自然 `speak:ended`（不再是静默） | **Fixed** |
| **M1** 队列挤占变体（R4a） | 读 `sign_bikes`（`L_SIGN_03`）→ 立刻绕行 → 立刻到 `reach_teach`（不等语音空闲） | 到 reach 时 `voice=L_SIGN_03, queued=2`；实际顺序 `L_SIGN_03 → S_DEVIATION → L_TASK_AVOID → L_SIGN_SLIP → S_END`；`L_SIGN_SLIP` 在 reach 后 **+8.95s 才起播、+27.84s 播完、+28.25s `session:end`**（= 起播后 19.3s，**不是 5s**）；completed 3/3，next 可见 | **Fixed** |
| **M1** 先读牌再进 reach（R4b） | 在 `(-15.9,-18.6)`（`nearestSign=sign_slip` 3.47m；距 `reach_teach` 4.49m >4）真 4 → 0.8s 后 `teleport(-11.4,-23)` 进 reach | 读句子先开播；reach 后 `autoEndAt` 到点被顺延；`session:end` 在**读句开始后 19.26s**（= reach 后 18.29s），且在 `L_SIGN_SLIP` 自然结束（18.85s）之后；next 可见（H2）；`completed=false,1/3` 如实 | **Fixed** |

**e2e 回归（修复后重跑 `tools/e2e_3act.mjs`）**：
- 我第一次重跑（3:23:41，使用 3:22:19 版新增 H1a 的脚本）：**207 项 / 206 通过 / 1 失败**，唯一失败在 **H1a 回归测试自身**的陈旧事件匹配，不是产品回归（见 §0.1.2a）。
- 该测试 bug 已被 test-engineer 于 3:29:37 修复（新增 `waitEventAfter(...)`，H1a 只匹配 `since` 之后的新事件）；修复后全链路重跑 `fullc-032942`：**241 项检查 / 0 失败 / 285.1s / E2E RESULT PASS**，console error / runtime exception / HTTP≥400 / loadingFailed 均 0；预载 voice 33/43/67 且 missing 0；materials 14/14；10 张截图（日志：`%TEMP%\ai-ty-3act-e2e-fullc-032942.log`，截图：`...\ai-ty-3act-e2e-shots\fullc-032942\`）。
- test-engineer 的新增回归模式也全过（`%TEMP%` 日志）：`--only=h3h1b` **92/92 PASS**（h3h1b-032221.log）、`--only=regress`（H2/M1+H3+H1b）**131/131 PASS**（regress2-032546.log，3:29:20）。
- 我自己随后用**正确的事件时间过滤**独立复现了同一「再来一局→重播→echo fx 中 Esc」路径（probe6 / R5）：**8/8 PASS**（见 §0.1.2a）。
- 其余 206 项全过（S1/S2 全流程、S3 三印/缺印/终章 5/5/again、预载、materials、错误 0）。**独立全新页面的 H1 复测（probe4 R2）通过**。

#### 0.1.2a 本轮 e2e 唯一失败 = 测试脚本的「陈旧事件」匹配 bug（非 src 回归，建议 test-engineer 修）

- **位置**：`tools/e2e_3act.mjs:1094-1101` 的 H1a 块（**3:22:19 版**行号；我在 3:23:41 用该版 96KB 脚本跑全链路时命中）。
- **现状态（已修）**：test-engineer 在 **3:29:37 版**给 H1a 增加了 `waitEventAfter(name, pred, since, ...)`（`e2e_3act.mjs:326-336`），`h1aSince = performance.now()` 之后才匹配；随后全链路 `fullc-032942` **241/241 PASS**；我的 probe6 也用同样「只匹配 since 之后新事件」的办法独立复测 8/8 PASS。下面保留这次失败的分析，供以后写累积事件日志的 e2e 引以为戒。
- **原因**：H1a 发生在 S3「再来一局」之后，而 `waitEvent()/waitStarted()/waitEnded()` 是在**整页累积**的 `window.__ev` 里找**第一条**匹配事件。`waitEnded('L_S3_HALL', 30000)` 命中了**上一局**早已结束的 `L_S3_HALL`（上一局 echo 时也读过 hall 牌），于是立刻当「语音已结束」；随后等 `phase==='fx'` 只给了 4s，而本局新的 `L_S3_HALL`（19.2s）才播到 ~5s → `WAIT TIMEOUT 4000ms: H1a：语音毕 → echo fx 开始`。`waitStarted('L_S3_ZONE_HALL' / 'L_S3_HALL')` 同样会先命中上一局的旧事件（这次因 tap 时序仍落对了，但同样不稳）。
- **失败瞬间的页面状态（证明产品行为正确）**：`clock=5.8s`、`echo {read:true, got:false, queued:true, phase:'idle'}`、`voice.current='L_S3_HALL'`、`speakingNow=true`、`storyOn=false`、`screen='game'` —— 正是「新 L_S3_HALL 还在播、空格 queued、等语音毕再进 fx」的正确中间态；旧 H1 bug（结算页后补发）并未出现。
- **修法（测试侧）**：H1a 的 4 个 `waitStarted/waitEnded` 改成「tap 前记录 `__ev.length` 或 `performance.now()`，只匹配之后的事件」（例如 `waitEnded` 的 `afterT` 过滤），或把 `phase==='fx'` 的 timeout 放到 30000ms 并使用「本次 started 之后」的 ended；不要动 src。
- **补充独立证据（probe6 / R5，8/8 PASS）**：我用**正确的事件时间过滤**（只匹配 `t > t0` 的新事件）在同一页面走完「echo fx 中 Esc → 再来一局 → 重播 intro 并跳过 → 第二次 echo 读牌/空格 → 等新 `L_S3_HALL` 真结束 → fx → Esc」：第二次 `L_S3_HALL` 的 ended 是 **tHall2 之后的新事件**；Esc 后 9s 只有 `S_END` + `session:end`，`echo` 冻结在 `{read:true,got:false,phase:'fx'}`、`liveFx=0`、`storyOn=false`、a11y 保持「听印 0 个」、结算 0/3 0/5 不变；`again` 后状态也确实清零。→ **H1 在「再来一局」后同样成立；e2e H1a 的失败只是脚本匹配了旧事件。**
- 其余 **206 项全过**。独立 probe4 的 R2 在**全新页面**对同一 H1 场景（echo fx 中 Esc → 8s 无新事件）**全过**；R3 的西门 voice 中 Esc 也全过 → H1 修复无回归。

**M3**：`guardMs` 现已 ≥ voice fallback 自己的估时（`max(6000,3000+250n)` vs `max(1500,3000+240n)`），且 voice 的 `ttsGuard` 先注册，正常/TTS 兜底两条路径都不会再被 story guard 提前切。**仅代码 + 算术核对，仍未在真实 `speechSynthesis` 实跑**（无头环境无中文 TTS），保留「待真机确认」字样。

### 0.1.3 回归检查（未发现阻断/新 bug）

- **zone 提示延后没有把听点卡住**：R3 用「旧边界不提示 → 可读点提示 → 真 4 → 盖章」完整走完三听点 1/3→2/3→3/3，并读西门；`zoneSeen` 只在本牌「在区内且 4m 内最近」时置位，与 `tasks.onIntent` 的 `nearestSign` 判定一致。旧 e2e 的 teleport 点（四个听点圆心）都仍满足门槛（R2/R3 与 e2e 均可）。
- **H1 只停推进、不清听印**：R2/R3 结算页听印分别为 0/3、3/3，`getStampProgress()`/结果 DOM 一致；`SESSION_START` 后复位正常。
- **M1 顺延不影响同一局其他事件**：R4a 中 `S_DEVIATION`/`L_TASK_AVOID` 仍正常播报，`completed=3/3`；S3 三印/next/结算未受影响。
- **无 voice 的 test 环境**：`session.js` 新 import `voice`（只读 `isSpeaking/queueLength`，未 inited 时 false/0）；49/49 单测、listening 14/14 全过 → 测试环境行为未变。
- **`S_NO_SIGN`** 未导致多余预载/404：它本来就在 base 15 条预载清单里；R1 实测正常播出并结束。
- **重开**：R2/R3 的「再来一局」都把三听点 read/got/phase、west、zoneSeen 清空，story 重播、session running。
- **错误**：probe4/probe5/probe6 全程 console error 0 / exception 0 / HTTP≥400 0 / loadingFailed 0；修复后全链路 e2e 也是 0。

### 0.1.4 新观察（非回归；低优先，供以后挑）

1. **提示点后移的体感**：echo 从旧入区点 `(0,-37.5)` 到首次提示点 `(0,-41)` 约 3.5m（wind ~2m、beat ~0.3m、west ~0.9m）没有提示音；沿盲道直走没问题（R3 三印均拿到），但若玩家恰停在这段，会先无提示、按 4 得到 `S_NO_SIGN`（现在是明确拒答）。建议真人走位时留意体感。
2. **先从区外读牌再进区会补播 zone 提示**（`zoneSeen` 只在 inZone&signNear 时置位）：如 echo 的 `(3.4,-46.6)` 可读 `sign_hall` 但不在 zone；读后进区仍会听到一次「大礼堂到了…读一读它」。无害的重复提示，低。
3. **`S_NO_SIGN` 与 `screens` 的 a11y「读告示牌」会同时出现**（一个语音、一个 live 标签）；不是错，但读屏用户会听到「读告示牌」+「我这边没有可以读的牌子…」，可接受。
4. **M1 修复后 `L_SIGN_SLIP` 仍可能被 `TASK_DONE→SPEAK` 排第二次**（R4b：`speak:started` ×2；第二句在结算前 0.4s 开始即被 `safeStopAll` 停掉，玩家第一遍完整听完）——是 M2 的旧行为，非新回归。
5. R1 的 `hints=1` 是探针 `teleport` 到非盲道引出一次 `S_DEVIATION`，属探针人工因素，不是 bug。

### 0.1.5 仍开放的项（未修，非阻塞）

- **M2（仍开放，最值得下一步）**：`voice.speak` 同优先级入队不去重、无 `dropQueued`；`tasks.onIntent` 读牌不去重；`onWestRead` 缺印重复发提示无 guard。上一轮证据（test-report §5.2 缺印→回梅庵 ~55s 才起拍；重复按 4 整段重排；到达后按 4 重播 18.9s）仍成立——本轮未改 `voice.js`/读牌语义。建议：同句不重复排队 + 读牌时清掉旧缺印/重试提示 + 读牌可打断提示。
- **L1（仍开放）**：补发 `bypass_barrier` 后若又实际完成 tasks avoid → `screens.S.stats.tasksDone` 可到 6/5（`session` 去重，结果页仍 5/5）。
- **L2（仍开放）**：`whereLine` 小缝方向；`844×390` 开始页 `scrollHeight 474 > 390`（旧横屏问题）。
- **M3**：已按代码对齐（Fixed by code），真实 `speechSynthesis` 路径仍未实跑。

### 0.1.6 本轮总评

- **H1 / H2 / H3 / M1 / M3 → Fixed**，独立探针（36/36 + 12/12 + 8/8）与修复后全链路 e2e（241/241）均通过；静态（49/49、183/183）无回归。
- 期间唯一「失败」是 e2e 新增 H1a 的**测试脚本陈旧事件匹配**（已由 test-engineer 用 `waitEventAfter` 修掉，fullc 241/241）；**不是产品回归**，详见 §0.1.2a。
- 剩余：**M2**（voice 队列去重/清队，最值得下一步）、**L1**、**L2**，以及 M3 的真 TTS 实机确认。均不阻塞三关。
- 总体：**阻断 0、高 0（已清零）**，三关主线与修复后的真实玩家路径可交付。

---

## 1. 审查方式与独立证据

### 1.1 我实际跑过的

| 命令 / 探针 | 结果 |
|---|---|
| `node --check` × 8（`main.js`、`screens.js`、`story.js`、`voice.js`、`listening.js`、`session.js`、`responder.js`、`materials.js`） | 全 OK |
| `node --test tests/listening.test.js` | **14/14 pass**（含 echo/wind/beat、缺印、终章 5/5、重开、语音排队/续窗） |
| `node --test` 8 个显式文件（`package.json` 的 test 清单） | **49/49 pass** |
| `node tools/check_scene3.mjs` | **183/183，ALL PASS** |
| `node assets/_audio_src/validate_assets.mjs` | **ALL PASS**：MANIFEST 14（amb 5 + sfx 9），真缓冲 mock preload 14/14；107 条 voice ↔ manifest ↔ lines.csv 对齐；scene3 引用 9 个音效全在 MANIFEST |
| `python assets/_audio_src/check_audio.py` | **ALL PASS**：7 个 WAV 的格式/时长/峰值/循环；107 个 mp3 存在、帧头正常、无多余；对照 404 正确 |
| 独立无头 Edge + CDP 探针（自己写、未入库；3 个临时脚本 / 端口 9455 / 临时 profile） | 5 组：**Probe D**（4 个视口布局）、**Probe A**（S1 不读牌到终点）、**Probe B**（S3 面板按钮读牌 + echo fx 中 Esc）、**Probe 2**（三听点真 4/空格 → 三印 → 读西门 → voice 中 Esc）、**Probe 3**（zone 边按 4 的落点 + 重复读牌） |
| 阅读 test-engineer 的 `e2e_3act.mjs`（1151 行）与 `test-report.md` | 211/211、140/140、49 项 `--only=s2` 全过；核对过断言点与「未覆盖」清单，未发现报告夸大（它已主动写明 3 个边界/观察） |

### 1.2 没有做的（限制）

- **没有真人耳机听感 / 没有真实读屏器 / 没有 Firefox/Safari**；只到事件、时长、`a11y-live` 文本、状态与截图级别。
- **长距离走路均用 `player.teleport()` 缩短**（与 test-engineer 相同）；没有从头用真键走完 105m 的 S3 全程。因此「读牌 / 敲杖 / 数字 / E / Esc / 面板点击」是真 CDP 输入，「沿盲道走到每一个点」的碰撞可达性是**静态几何核算**（见 §4），不是实走。
- 未重跑整条 4.3 分钟 e2e（test-engineer 已跑并留报告）；未单独实跑「无 teleport 全程」。
- 未实跑真实 `speechSynthesis`（M3 因此标为推测）。

---

## 2. 高优先级问题（已确认）

### H1【高 · 已独立复现 ×2】S3 中途结束本局后，listening 仍在后台推进 —— 结算页被追加播报，甚至叠出终章剧情

> **复测（2026-12-22）：Fixed** — R2（echo fx 中 Esc）与 R3（西门 voice 阶段 Esc）均通过：结算页冻结、无 TASK_DONE/语音/story 叠加、`liveFx` 已清；见 §0.1.2。

**位置**
- `src/game/listening.js:220-259`：`update()` 只判 `inited/active/cfg/st/p` 和 `story.isActive()`，**不判 `session.isRunning()` / 是否已结算**；`clock` 在结算页继续走。
- `src/game/listening.js:275-285`（fx 到点 → `grant`）、`380-396`（`grant` → `TASK_DONE` + `SPEAK`）、`504-541`（`tickWest`：voice → green → outro → record）、`544-559`（`finishEnding` → `TASK_DONE(write_last_page)` + `SPEAK L_S3_RECORD`）。
- `src/game/session.js:247-260`：`end()` 只把 `running=false` 并发 `SESSION_END`；`src/game/listening.js` **没有订阅 `SESSION_END`**（为保留听印读数），也没有 halt 标记。
- `src/ui/screens.js:1198-1209` `finishSession()`（Esc 与面板「结束本局」共用）。

**复现 A（echo fx 中途按 Esc）** —— 真实键 + teleport：
1. `?scene=scene3` → 开始页 4 次下一步 → 耳机检查 → 校准 3 次 → 进入校园 → 真 Esc 跳过 intro → 等预载（67 条）。
2. `teleport(0,-42)` → 真实点击「指令面板」→ 真实点击「读牌」→ 听到 `L_S3_HALL`（19.2s）→ 真空格（`queued=true`）→ `L_S3_HALL` 播完 → `phase='fx'`（6.8s 回声）。
3. `fx` 开始约 0.6s 后按 **Esc**（等价于点「结束本局」）。
4. 观察 8s。

**实际（探针日志）**
- Esc 后 0.5s：`screen=result`，`sessionRunning=false`，`storyOn=false`；结果页 `听印 0 / 3，完成任务 0 / 5`，`a11y` 为「本局结束…」。
- **Esc 后 +6.2s**：`task:done listen_echo` → `speak:started L_TASK_ECHO` → 结算页上开始播 8.6s 任务语音；`a11y-live` 被改成「听印 1 / 3」；`listening.debug()` 显示 `echo.got=true, phase='done'`，而结果页 DOM 仍是 `听印 0 / 3`。
- 8s 时：`screen=result`、`voice.speakingNow=true (L_TASK_ECHO)`、`a11y="听印 1 / 3"`；运行中无 console error。

**复现 B（三印后读西门、voice 阶段按 Esc；更严重）**：
1. 同上进 S3，真 4 / 真空格 依次走完 echo → wind → beat（听印 3/3，`listening.debug()` 三印全 `got`，本探针实测 3/3）。
2. `teleport(-49,-56)` → 真 4 读 `sign_west`（三印齐，west 进入 `voice`；`L_S3_WEST` 14.3s 正播，队列里还排着补发的 `L_TASK_BARRIER`）。
3. 约 1.2s 后按 **Esc**。
4. 观察 22s。

**实际（探针日志）**
- Esc 后：`screen=result`，`sessionRunning=false`；结果页 **听印 3/3、完成任务 4/5、resultLine「这一局在这里结束…」**、`next` 隐藏、`a11y` 说「本局结束…」。
- **+7s 起**：`storyOn=true` —— `#t6-story` 的终章字幕（`「绿灯，请通行。」` → `三十年前，这里没有这一声。` → …）**盖在结算页上**开始自动播；`west='outro'`，`speakingNow=true`；随后还会走 `record` → `write_last_page` → `L_S3_RECORD`（此时 session 已 `running=false`，`TASK_DONE` 被 session 忽略，但 `screens` 的 `S.stats.tasksDone` 仍 `+=1`）。
- 22s 时仍 `screen=result, storyOn=true, west=outro`，结算页被剧情层完整遮住。

**期望**
- 「结束本局（Esc）」= 立即、彻底结束：结果页冻结在结束瞬间的听印/任务数；之后**不得**再发 `TASK_DONE`、不得再起任何语音、不得再改 `a11y-live`、不得弹出终章字幕。若玩家在终章中想跳，应继续走 story 的 Esc=跳过（现状正确），而不是按 Esc 变成「结束本局」。

**建议修法（改一处即可覆盖大部分）**
- `listening.js` 增加 `halted`（或直接判 `session.isRunning()`）：`update()` 开头 `if (!session.isRunning()) return;`（放在处理 `liveFx` 收尾之后亦可）；`SESSION_END` 时只置 `halted=true`/停 `liveFx`，**不要 reset `st`**（结果页还要读 `getStampProgress()`）；`SESSION_START`/`SCENE_LOADED` 的现有 `reset()` 里清 `halted`。
- 或在 `screens.finishSession()` 里在 `session.end()` 前调一个新的 `listening.halt()`（但 `!session.isRunning()` 的守卫更稳，也防 session 超时等其他 `SESSION_END` 来源）。
- 顺带：`onIntent`/`onCaneRequest` 也可加 `halted` 守卫（Esc 后键位已被 gate 挡住，属防御）。
- 验证：`tests/listening.test.js` 可加一例「grant 前 `session.end()` → 再 tick 30s 不再有 TASK_DONE/SPEAK」；e2e 在 echo fx 中按 Esc，断言 result 后 8s 无新事件、a11y 不变。

---

### H2【高 · 已独立复现】S1 没读「共享单车」告示牌就走到教学楼 → 2/3、无「下一关」；任务本身没有任何提示

> **复测（2026-12-22）：Fixed** — R1：2/3 仍如实显示、resultLine 改用到达句、`#t6-next` 可见（`?scene=scene2`）并可点击进入 S2；见 §0.1.2。

**位置**
- `content/scene1.json:31-35`：3 个任务 = `bypass_bikes`(avoid，有 `L_TASK_AVOID`) / `read_bikes_sign`(read，**无 line**) / `reach_teach`(reach，`L_SIGN_SLIP`)。
- `src/game/tasks.js:189-209`：`read` 任务只由 `INTENT read_sign` 完成；`tasks.js:35,192` `READ_RADIUS=4`；**无 `SIGN_NEARBY` 提示**（`src/core/contracts.js:47` 定义了事件，但全仓无人 emit），无「任务目标」播报。
- `src/ui/screens.js:1046-1061` `updateNextButton()`：**只认 `r.completed`** 才显示 `#t6-next`；`session.js:119-120` `completed = tasksTotal>0 && tasksDone>=tasksTotal`；`screens.js:1158-1166` 未完成时 resultLine 固定为「这一局在这里结束。没走完也没关系 —— 换一局再来。」；`screens.js:533-550` 只报「任务完成 N / 3」。
- `src/ui/screens.js:100-107` `NEXT_LEVELS`（S1 → `?scene=scene2`）。

**复现（Probe A，真实键 + teleport）**
1. 进入 S1 → 真 Esc 跳过 intro。
2. 不按 4。`teleport(2.0,-6.5,0)`（进入 `bikes` 3m 内、离开盲道）→ 0.3s → `teleport(0.0,-9.5,0)`（回到盲道）→ `task:done bypass_bikes`（等价于玩家绕开单车、但没读牌）。
3. 等 `L_TASK_AVOID` 播完 → `teleport(-11.4,-23,0)`（进 `reach_teach` 4m 内）→ 真实触发 `task:done reach_teach` → `L_SIGN_SLIP` 播 18.9s → 自动结算。

**实际（Probe A 日志）**
- `tasksProgress` = `{done:2,total:3}`，`task:done` = `["bypass_bikes","reach_teach"]`，`session` = `{completed:false, tasksDone:2, tasksTotal:3}`。
- 结算页：`line="这一局在这里结束。没走完也没关系 —— 换一局再来。"`；`stats` =「评级 C · 40 分 / 完成任务 2 / 3」；**`#t6-next` hidden=true、没有 href、焦点在「再来一局」**；**没有说明还差哪一项**。
- 玩家此时已经听到「任务完成 1 / 3」「任务完成 2 / 3」（a11y/`announce`），却从头到尾没听过「要读一次车旁的告示牌」；起点只有泛泛的「读牌：走近告示牌（约 4 米内）按 4」，S1 的三关说明也只说「从宿舍走到教学楼，取 321 号借阅条」。
- 结果：**顺着走的三关链在 S1 断掉**，只能重开 S1 并把没被提示的读牌补上；test-engineer 的 e2e 之所以通过，是脚本第 596-603 行**主动** `teleport(1.1,-5.6)` + `Digit4` 完成了 `read_bikes_sign`，没有覆盖「不读牌」分支。

**期望**（任一即可，建议同时做 1+2）
1. **让「下一关」不依赖未提示的读牌**：`updateNextButton` 对 `dorm_to_teach` 改为「到达终点（`reach_teach` 完成）即可显示下一关」；`completed`/评级可仍保留 2/3 的真实判定。或把 `read_bikes_sign` 从 `completed` 的必要条件里去掉。
2. **或把任务说清楚**：S1 开始读屏/开场提示里明确「本关三件事：绕开单车、读车旁的告示牌、走到教学楼」；在 `sign_bikes` 4m 内发一次 `SIGN_NEARBY` 提示（「附近有告示牌，按 4 读牌」）；结算页未完成时列出缺的任务名（如「还差：读共享单车告示牌」）。
3. 任务卡的 `read_bikes_sign` 没有 `line`，完成时**没有任何语音反馈**（只有 a11y「任务完成 2/3」），这也是它容易被忽略的原因之一。

> 注：`session.completed` 的判定与 read 任务本身是旧 main 就有的设计；本次新增的 `#t6-next` 只认 `completed`，把旧的「扣分」变成了「无下一关」，所以这是三关链新引入的真实可达性风险。

---

### H3【高 · echo 已独立复现；其余 3 处为几何+代码】进入听点后按提示「读牌」，却读不到听点牌（echo 读成涌泉池；wind/beat/west 静默）

> **复测（2026-12-22）：Fixed** — zoneLine 改为「本牌在 4m 内且为最近牌」才播（R3：旧边界静默、可读点提示、三印均拿到）；`S_NO_SIGN` 已接线（R1 实测播出）；见 §0.1.2。

**位置**
- `content/scene3.json:47-56`（8 块牌）、`64-96`（三个听点 zone：echo r5、wind r5、beat r4；`99-112` westGate zone r4.5）。
- `src/game/tasks.js:35,189-193`：`READ_RADIUS = 4`，`nearestSign(lastPos, 4)`；**无牌时直接 return**，不播 `S_NO_SIGN`（该语音存在但未接线；README 亦列为已知缺口）。
- `src/game/listening.js:400-425`：读牌时只看 `nearestSign(pos,4)` 是不是本听点的 `signId`；不是则什么都不做；`stamps[n].read` 保持 false。
- `src/ui/screens.js:931-947`：`sendCommand()` 对 `READ_SIGN` 的 execute 一律 `announce(label)`（=「读告示牌」，940 行）+ `input.submit` 的 hint 音——即使附近没有牌。

**几何（沿盲道真实走进 zone 的点）**

| 听点 | 进区触发点（沿盲道） | 该点到「本听点牌」距离 | 按 4 的结果 |
|---|---|---|---|
| echo `(0,-42) r5` | `(0,-37.0)` | `sign_hall` 6.55m（>4） | **读到 `sign_spring`**（`(2,-35.5)`，2.50m）→ 播 `L_S3_SPRING`（涌泉池，10.2s）；继续走到 z≈−40.0：spring 4.92 / hall 4.28 **都 >4 → 静默**；z≤−40.49 才可读 `sign_hall` |
| wind `(-29.5,-56) r5` | `(-34.5,-56)` | `sign_pine` 5.90m | `nearestSign(4)`=无 → **静默**；走到 x≈−32.55 才入窗 |
| beat `(-40,-56) r4` | `(-36.0,-56)` | `sign_meian` 4.12m | 无 → **静默**；再走约 0.2m 才入窗 |
| west `(-49,-56) r4.5` | `(-44.5,-56)` | `sign_west` 4.81m | 无 → **静默**；再走约 0.8m 才入窗 |

**复现（Probe 3，真实键）**
1. 进 S3、跳 intro、等预载；`teleport(0,-37.5,0)`（zone 边，进去即触发 zone 提示）。
2. 听到 `L_S3_ZONE_HALL`「大礼堂到了。前面有一块听点牌，读一读它。」并播完（5.2s）。
3. 按 **Digit4** → 实际 `SPEAK L_S3_SPRING`；`stamps[0] = {read:false}`；`a11y = "读告示牌"`；`voice.current = L_S3_SPRING`（10.2s）。
4. （此步为**几何 + 代码推算，未在探针里实按**）在 `z=-40.0`（两牌窗口之间的空窗）按 4 → 按 `tasks.js:192-193` 的提前 return **不会发任何 `SPEAK`**，但 `screens.sendCommand` 仍会 `announce('读告示牌')` 并响 hint 音（label 是无条件 announce 的）。
5. 另外：打开「指令面板」点「读牌」按钮，在上述点会再次 `SPEAK L_S3_SPRING`（探针 `speaks` 里出现两条，`L_S3_SPRING` 被**再排一整句 10.2s**）；读牌按钮本身是通的，但同样没有「没读到 / 读错牌」的反馈。a11y「读告示牌」的**假确认**只出现在「4m 内确实没有牌」的位置（按 §`sendCommand` 代码；探针在 zone 边有牌所以显示的是真确认）。

**实际/期望**
- 实际：每个听点的提示语都把你带到「距牌 4–6.5m」的位置；盲人玩家听完「读一读它」后最自然的动作就是按 4，结果要么完全沉默（连「附近没牌」都没有），要么先听 10 秒「涌泉池」；a11y 却报「读告示牌」。
- 期望：读到本听点牌才进入听点状态；至少按 4 必须有明确反馈（`S_NO_SIGN` 或「再往前走两步」），zone 提示时应保证听点牌在可读范围内、或提示「沿盲道再往前，靠近牌子再按 4」。

**建议修法（择轻量组合）**
1. **接线拒答**：`tasks.onIntent` 在 `nearestSign(pos,4)` 为 null 时 `emit(SPEAK, {lineId:'S_NO_SIGN', priority:1})`（已有预渲染语音；并给 a11y 一个同义 announce）。这一条同时修掉三关的「按 4 无反馈」。
2. **别让提示把人带到读牌范围外**：把 zone 的提示触发改到「进入 zone 且本听点牌在可读范围内」（或把 4 个 zone 半径缩到 ≤4；或把 `sign_hall/sign_pine/sign_meian/sign_west` 往 zone 内移 1–2m），并把 echo 的 `sign_spring` 挪出 echo zone 边缘（例如移到 z≈−33.5 以外）或让 `nearestSign` 在 listening zone 里优先返回听点牌。
3. `listening.onIntent`：若附近最近牌是 `sign_spring` 而 `sign_hall` 已在 4m 内，应读 `sign_hall`；若两块都不在 4m，走 1 的 `S_NO_SIGN` 路径。
4. `screens.sendCommand` 的 `announce(label)` 不应在「实际上什么都没读到」时播「读告示牌」；`S_NO_SIGN` 接线后由其覆盖。

---

## 3. 中 / 低优先级问题

### M1【中 · test-report 实测 + 代码/几何；读牌变体未实跑】S1 终点 5s 边界仍有两处可提前结算

> **复测（2026-12-22）：Fixed** — `session.onTick` 在 `pendingEndLine` 且 voice 正在播/有队列时顺延 1s；R4a（队列挤占变体）与 R4b（先读牌再进 reach）均不再 5s 截断（R4b 在读句开始 19.26s 后结算）；见 §0.1.2。注意：本项第 3 点「到达后按 4 的重播」仍属 M2 未修。

`src/game/session.js:125-135,201-219`；`content/scene1.json:34`；`src/speech/voice.js:253-280`。

1. **已被 test-engineer 初跑命中**（见 `implementation/test-report.md` §5.1）：`bypass_bikes` 的 `L_TASK_AVOID`(4.9s)/`L_SIGN_03`(3.1s) 还在播时立刻进 `reach_teach` → `TASK_DONE` 立刻 `pendingEndLine='L_SIGN_SLIP'`、`autoEndAt=now+5000`；`L_SIGN_SLIP`(priority 1) 被**入队**，`SPEAK_STARTED` 要等它真开播才来；5s 到点 → `session.end()`，终点句根本没开始。正常步速 12s 来得及，所以复现条件是「到达前 0–5s 还有同级语音在播/排队」（如很快走到、或读牌后马上走）。
2. **几何存在（未实跑）**：`sign_slip` 的 4m 读牌圈与 `reach_teach` 的 4m 圈几乎重合但不同心。在 e.g. **`(-15.9,-18.6)`**（距 sign 3.47m ≤4，距 target 4.49m >4；无障碍、可行走）先按 4 读 `L_SIGN_SLIP` → 18.9s 已开播；再走进 reach → `TASK_DONE` 设 `autoEndAt=now+5000`，但**不会再有一句新的 `SPEAK_STARTED`**（voice 正在播同一句），5s 后照旧切结算页，把 18.9s 的借阅条拦腰截断。
3. 另（代码）：走进 reach 自动起播 `L_SIGN_SLIP`（priority 1）后再按 4 → `tasks.onIntent` 以 priority 2 再 `SPEAK L_SIGN_SLIP`，高于当前 → `stopCurrent()` 后**从头重播**；session 收到新的 `SPEAK_STARTED` 又续 20.9s，整句 18.9s 白放第二遍（不是去重/续播）；此后再按 4 则同级入队，继续叠。

**建议**：`maybeScheduleEnd` 在 `pendingEndLine` **尚未开播**时不要用 5s 硬上限（记「等 STARTED」；给 20–30s 的等待窗）；若 `voice.currentLine()===pendingEndLine` 已在播，应按「剩余时长」或一个 ≥30s 的宽限起算；`SPEAK_STARTED` 到达后再按 `durationMs+2000` 重起算。`voice.speak` 对「同一句正在播 / 已在队列」直接返回（见 M2）。

### M2【中 · test-report 实测 + 探针 + 代码】读牌/缺印提示的语音队列不会取消、不会去重 → 返回补印时先听旧的「还差…」，再等很久才起拍

`src/speech/voice.js:253-280,282-285,372-376`（同级入队、不去重）；`src/game/tasks.js:202`（读牌 `SPEAK` priority 2）；`src/game/listening.js:480-499`（缺印时每次读西门都再发一条 missingLine + 每个缺印提示，且不设 guard）、`160-162`。

- test-report §5.2 实测时间线：缺印读西门后 6.5s 到梅庵按 4 → 队列依次 `L_S3_WEST` → `L_S3_MEIAN`(33.6s) → `L_S3_WEST_MISSING`(5.7s) → `L_S3_MISS_BEAT`(5.2s) → `L_S3_ZONE_MEIAN`(3.6s) → 站定 1s → 6.8s 拍点，**读梅庵到 fx 约 55s**。也就是玩家已经按提示回到梅庵、读了牌，还会听到「还差梅庵的点拍」「梅庵到了。读一读听点牌」这些已经过时的提示（且此时 `L_S3_MEIAN` 已读完）。
- 重复按 4：`tasks.onIntent` 每次都会 `SPEAK` 同一 `sign.line`；>`0.8s` 去重窗之外，`voice.speak` 在 current 同优先级时会**入队**一句完整重复。19.2s 的 `L_S3_HALL` / 33.6s 的 `L_S3_MEIAN` 被按两次就是「从头再读一遍」。我的 Probe 3 已看到 `L_S3_SPRING` 被排了两条；且读 `L_S3_HALL` 时因同为 priority 2 的 `L_S3_SPRING` 还占着，`L_S3_HALL` 等 >5s 都没起播（`voice.queued=1`）。
- 缺印读西门若连按 2–3 次，`onWestRead` 每次都往队列追加 2–4 条提示（无 `missingGuard`），队列会越来越长；后续补印/终章的 `voiceIdle` 20s 续窗和 `tickWest` 20s cap 都会受影响（详见 §5 的联动风险：排得够长时 `L_S3_GREEN` 的 6s story guard 会提前把话切掉）。

**建议（轻量）**
- `voice.speak`：若 `lineId === current?.lineId` 或已在队列里 → 直接 return（同一句不重复排队）；读牌时传 `interrupt:true`（或新增「读牌可打断提示、不可打断同牌文」的语义），让新问题优先回答；
- `listening.onWestRead` 的缺印分支加一次性去抖（如 `west.missingAt` 2–5s 内不重复发同一批提示），并在读新听点牌时丢掉队列里旧的 `L_S3_WEST_MISSING`/`L_S3_MISS_*`/`L_S3_HINT_*`（给 voice 加 `dropQueued(pred)` 或 `priority` 更高的清队）；
- 或 `tickWest` 进入 `green` 前先 `voice.stopAll()` 只清残留提示，再起 `crossing_green`。
- 这些都不改「长牌文不被 20s 截断」的续窗设计。

### M3【中 · 仅代码推算，未真 TTS 实跑】无 mp3 时 story 的 guard 比 TTS 估时短

> **复测（2026-12-22）：Fixed（代码对齐）** — `story.js:323-325` 已把 `guardMs` 改为 `max(6000, 3000 + 字数*250)`，与 voice 的 `ttsGuard` 一致、不再短于 fallback 的 `durationMs`。仍未在真实 `speechSynthesis` 实跑。

`src/ui/story.js:323-332`：`guardMs = max(6000, 2400 + 字数*220)`；`src/speech/voice.js:404`：fallback 自己的 `durationMs = max(1500, 3000 + 字数*240)`；`voice.js:437-441` 的 `ttsGuard = 3000 + 字数*250`。

对任意带 voice 的句子：`guardMs − ttsDur = −600 − 20×字数 < 0`。也就是说**只要走 TTS 兜底**，story 的 guard 一定先于 TTS 的估时到点：到点会 `voice.stopCurrent()` → `speechSynthesis.cancel()` → 直接 `onVoiceDone()` 翻页，最后一段会被切。13 字以内的短句 guard=6000 可能够用（实际 TTS 约 3s），但 48–111 字的长句（`L_S3_OUT_09`/`L_S1_IN_03` 等）风险明显。test-report §6.5 已注明「真浏览器 TTS 未跑」。**建议**：`guardMs` 改为 `max(6000, duration 同一公式 + 2000)`（至少不比 fallback 自己的 durationMs 短），或让 voice 在开始 fallbackTts 时回发一个「实际估时」给 story。**证据级别：推测**（算术与代码路径确定，未实跑）。

### L1【低 · 代码 + core-runtime 已知】`bypass_barrier` 补发后若玩家又实际完成 tasks 的 avoid → `S.stats.tasksDone` 可到 6/5

`src/game/listening.js:491-498` 补发 `TASK_DONE(bypass_barrier)` 不回写 `tasks.doneIds`；之后 `tasks.complete` 再发一次；`session` 用 `doneTaskIds` 去重（结果 5/5 不受影响），但 `src/ui/screens.js:533-550` 的 `S.stats.tasksDone += 1` 不去重。极低概率（三印后绕回围挡→回盲道）。**建议**：screens 侧用 `Set` 去重，或 listening 补发时记一个 `补发` 标志让 tasks 跳过。core-runtime §4 已列出；我复核代码属实。

### L2【低】`whereLine` 在几段小缝里给错方向；844×390 开始页仍溢出

- `src/game/responder.js:49`：`p.x < -8 && p.z < -46 → S3_WHERE_LANE`（「盲道往北，前面是六朝松」）。在梅庵—六朝松之间 x≈−34.5..−35.0 的 0.5m 缝、以及 x≈−24.5 附近的缝会落回 LANE，但该处盲道实际是往西/刚过拐角；另外 `HALL` 的 `|p.x|<9` 边角也会落到 AVE。影响小（「我在哪」不是必答），本次未用真实键验证「我在哪」；**建议**：把 LANE 文案改成不指方向，或把区域用路径投影/分段更准确。
- 探针量测开始页：1280×900、1024×600、390×844 均 `scrollHeight === innerHeight`（无溢出、三关链接可见）；**844×390** `scrollHeight=474 > 390`（链接/声明在 y≈373–450，需滚屏），是 ui-flow §4 已注明的旧横屏问题，本次未改，不算回归。

---

## 4. 已验证通过 / 未发现问题的项

> 标「e2e」= test-engineer 的 `tools/e2e_3act.mjs` 实跑（211/211 全链路、140/140 only-s3、`--only=s2` 49 项）；我核读过断言与 `test-report.md`。标「我」= 本轮独立复跑/探针。

**数据 / 资产 / 静态**
- 107 条语音：`lines.csv` = `lines.json` = `assets/voice/manifest.json` = 107 个 mp3；无重复/无空/无多余；id→text 一致（我，`validate_assets.mjs` + `check_audio.py` ALL PASS）。
- 7 个新 WAV（spring_drip 12s、hall_echo 6.8s、pine_hollow 8s、meian_beats 6.8s、meian_last_beat 0.6s、crossing_green 3s、record_click 0.6s）全部可读、无削波；`materials.MANIFEST` = amb 5 + sfx 9，新名全在且 `preload` mock 14/14、回退扩展 OK；scene3 引用的 9 个音频名闭合（我）。
- `check_scene3.mjs` 183 项：scene3 结构、5 tasks/4 reach 占位、8 牌、3 听点、listening 引用闭合、story 三份、scene1 回归锁（3 任务 / 无 read_slip / sign_slip 距 reach 1.02m）、几何无读牌窗重叠、scene2 锁定（我）。
- `node --test` 49/49（其中 listening 14/14：echo/wind/beat 正负向、缺印、终章 5/5、avoid 已做不补发、重开 epoch、长语音续窗、假 TTS）。

**流程（正常路径）**
- 开始页：三关链接 href/文案/可见、视障学生文案、虚构声明、下一步×4→耳机检查→开始→校准×3→进入校园（e2e；我复用了同一流程 4 次均正常）。视口 1280×900 / 1024×600 / 390×844 无文档级溢出（我）。
- S1 正常路径（读 `sign_bikes` → 绕行 → 到终点）：`L_SIGN_SLIP` 实测 18.9s，`session:end` 在 `speak:started` 后 19.3s（不是 5s）；`completed=true,3/3`、评级/最佳、`#t6-next` 可见且 `dataset.href='?scene=scene2'`，真实点击进入 S2（e2e）；我的 Probe A 也确认走到终点时 18.9s 的 `L_SIGN_SLIP` 能完整播完再结算（那一步没有队列干扰）。
- S2：`?scene=scene2` 直达；真 E 摸牌「百位是 3」→ 真 E 开门禁 → 真 3/2/1 + Enter → outro `咔哒。`；Esc 不结算；`braille_solved` → 1/1；真实点击 `#t6-next` → S3（e2e）。S2 未完成不显示 next：`ui-flow.md` 报告实测，且代码 `updateNextButton` 只在 `r.completed` 时显示（test-report 的 §6.8 把 S2 负向列为未测）。
- S3 三听点（我的 Probe 2 用真 Digit4/真空格 + teleport，独立跑通）：echo 读牌→空格入队→fx 6.8→`listen_echo` 1 次；wind 读牌→站定 1s→fx 8→`listen_wind` 1 次；beat 读牌→自动拍点→armed→空格→0.5s→`listen_beat`；`getStampProgress()` = 1→2→3/3。e2e 还验证了「拍点中空格无效」「缺印读西门 6.5s 仍 running、无 write_last_page、west=idle」。
- S3 终章（e2e）：读西门→补发 bypass→voice→green→outro（首句 `L_S3_GREEN` 只 start 1 次）→Esc 跳 outro→`write_last_page`→`L_S3_RECORD`→3.5s 后 `session:end`，`completed,5/5`，TASK_DONE 顺序 echo→wind→beat→bypass→write 各 1 次，`west=done`、`liveFx=0`。
- S3 结算：`听印 3/3、完成 5/5`、**无评级/得分/最佳**、`#t6-next` 隐藏、声明显示、a11y summary 同步无评级/最佳、`blindbox.best.v1` 未改（e2e；我 Probe 2 的 Esc 结算也显示 S3 无评级/最佳）；`#t6-again` 重开后三印/read/got/phase/west 全清、story 从 intro[0] 重播（e2e）。
- 预载：S1 33、S2 43、S3 67 与 `main.preloadVoice` 并集一致、missing 0；materials 14/14；我的 Probe B / Probe 2 里 `voice.loaded=67, missing=0, texts=107`（我 + e2e）。并发解锁/SCENE_LOADED 两路调用未看到重复加载或缺失。
- 真按钮路径：开始页所有按钮/链接为 CDP 真鼠标（e2e）；**S3「指令面板→读牌」真点击也通**（我的 Probe B：面板可见→点读牌→`L_S3_HALL` 起播、`stamps[0].read=true`；随后真空格 `queued=true`；fx 6.8s 到点后 `listen_echo` 1 次——这次 fx 到点发生在 Esc 之后，正是 H1 的证据）。
- 键盘：Alt+Digit1..4 只切辅助显示、无 intent/移动/输入（e2e）；剧情中真 Esc 不结算、story 捕获先于 screens、`stopImmediatePropagation` 闸门有效（e2e S1 合成 Esc + S2/S3 真 Esc）；数字键按 `e.code` 兼容 Numpad、Shift 不算（代码）；`e.repeat` 忽略（代码）。
- 剧情自动推进：S3 `L_S3_IN_01` 实测 8.3s → 0.49s 后 idx 0→1、期间零按键（e2e）；逐句 voice 的 `SPEAK_ENDED` 链 + 480ms；空格只 `pendingAdvance` 不截断（代码 + e2e 的 queued/自动推进）。
- 故事 guard 与真实 mp3 时长：我把三份 story 的全部 39 条 voice 按 mp3 大小（48kbps≈6KB/s）与 guard 逐一对比，**全部 guard > 估时**（最紧的 `L_S1_IN_03` 估 8.9s / guard 10.76s、`L_S3_IN_03` 8.6/9.88、`L_S3_OUT_09` 10.6/12.96），正常 mp3 路径不会因 guard 提前翻页（我，算术）。
- 隐藏关 collision：`main.js:127-136` 在 `SCENE_LOADED` 里 `collision.loadObstacles(scene.getCurrent()?.obstacles)`，`horror.js:233-236`（enter）与 `308-309`（reset）都会 `scene.load` 后 `emit(SCENE_LOADED)`；core-runtime §3.3 实测 scene3→horror 14 个 `h_*`、无 bikes → scene1 5 个 → scene3 21 个。**我复核了代码路径；未独立复跑切图**。
- 隐藏关入口只限 `dorm_to_teach`（`horror.js:192-195`），S3 不会误入；隐藏关结束页只给「重新开始」（`horror.js:773-782` → `location.reload()`），所以 `tasks.dispose()` 冻结 S1 任务的旧问题不会成为常规续玩路径（未实走隐藏关，仅代码）。
- 计时：S3 `timeLimitSec()=Infinity`（`session.js:82-91`，id 与 listening 双判）；e2e 单局 3:20 未念 `S_TIMEOUT`；S1/S2 时长上限未改；700s 单测在 core-runtime（我未重跑）。
- 检查 `S3_WHERE_*` 7 条在预载集合；`responder.whereLine` 主体区域基本正确（小缝见 L2）。
- 错误：全链路 console error 0 / Runtime exception 0 / HTTP≥400 0 / loadingFailed 0（e2e）；我的 5 组探针（3 个脚本）也 0 error/exception/HTTP（仅预期 warning）。无 404；新 WAV/语音都 200。
- 可玩性静态核算（S3 全程碰撞）：玩家半径 0.35、步速 1.2m/s；围挡三段之间留 2.0m 通道（`barrier` 右 1.1 ↔ `barrier_e` 左 3.1；左侧对称）、外侧 hedge 在 7.0；盲道其余路段中心线到 pine（1.2m）/meian（1.2m）/hedge（1.4m）均大于半径；`plane_*` 都不在盲道中心线上；到四个牌/听点的距离都可达（见 H3 的读牌窗问题另计）。**未实走**。
- 源码改动面与声明一致：7 个 src 文件 + content + package.json + 新 tests/tools；未发现未声明的破坏性改动（`horror.js`/`sonar.js`/`player.js` 相对 `tmp-cur` 的差异在基线 `AI-TY-current` 中已存在，不是本任务引入）。

---

## 5. 联动风险与给 lead 的修复顺序（不改代码建议）

> **第二轮更新**：以下第 1–3 项（H1 / H3 / H2）与第 4 项的 M1 已由 lead 修复并经 §0.1 独立复测 **Fixed**；第 5 项 M3 也已代码对齐；**只余 M2（队列去重/清队）与 L1/L2 未修**。下面保留初检时的建议原文。

1. **H1（最重要）**：`listening.update` 加 `!session.isRunning()` 守卫 / `SESSION_END` 置 halt（不 reset `st`）—— 约 5–10 行，修掉「结算页后仍响/叠终章」；同时在 `tests/listening.test.js` 加「grant 前 end → 后续无事件」用例，e2e 在 echo fx 中按 Esc 后断言 8s 无新事件。
2. **H3**：先接 `S_NO_SIGN`（`tasks.onIntent` 找不到牌时播/announce），再处理读牌半径与 zone 提示的错位（改 zone 半径/牌位或在 zone 提示时确保本牌可读；echo 的 `sign_spring` 冲突要专门看）。这条直接决定盲人玩家在每个听点入口能不能知道「该干什么」。
3. **H2**：S1 `#t6-next` 的 `completed` 门控 vs `reach_teach` 改条件 + 缺项提示（或 S1 开头明确三目标 + 到 `sign_bikes` 附近给提示）。改动很小，但直接救「三关顺着走」。
4. **M1 / M2**（`session` 的 5s 等待、`voice` 同级去重/读牌打断、缺印提示去抖/清队）：建议 lead 至少修「TASK_DONE 时 `pendingEndLine` 尚在队列里」这一5s 边界（test-report 已复现）与「同一句不重复排队」，其余可留作已知限制。
5. **M3 / L1 / L2**：见上，可后置；M3 若要成立需真实 TTS 实跑确认。

**结论**：三关正向主线扎实（e2e 211/140 通过属实；我独立验证三听点、终章读西门、面板读牌、预载、结算不计分）。阻断级 = 0；**高 = H1/H2/H3（均会影响真实玩家，不是风格问题）**；优先修 H1（最小改动、直接消除「已结束还在演终章」），其次 H3、H2。未发现需要回滚或架构重做的缺陷。

---

## 附录：我这次独立探针的关键原始输出（临时目录，未入库）

- Probe A：`S1 (no read) result = {"screen":"result","line":"这一局在这里结束。没走完也没关系 —— 换一局再来。","stats":"…评级 C · 40 分…完成任务 2 / 3…","nextHidden":true,"nextVisible":false}`；`tasksProgress {done:2,total:3}`；`session {completed:false}`。
- Probe B：`events AFTER Esc = [["speak:started","S_END",7],["session:end","",7],["speak:ended","S_END",4425],["task:done","listen_echo",6206],["speak:started","L_TASK_ECHO",6206],["speak","L_TASK_ECHO",6206]]`；8s 后 `a11y="听印 1 / 3"`、`voice.speakingNow=true (L_TASK_ECHO)`、结果页仍 `听印 0 / 3`。
- Probe 2：`before Esc: west=voice voice=L_S3_WEST` → Esc → `screen=result`，`stats 听印 3/3 完成任务 4/5`；`+7s: screen=result storyOn=true storyText="「绿灯，请通行。」" west=outro voice=L_S3_GREEN`；`events AFTER Esc` 见 `S_END→L_S3_GREEN→L_S3_OUT_01→L_S3_OUT_02→L_S3_OUT_03`。
- Probe 3：`at (0,-37.5) after 4: speaks=["L_S3_SPRING"] stamps0={read:false} a11y="读告示牌"`；`panel 读牌 … speaks=["L_S3_ZONE_HALL","L_S3_SPRING","L_S3_SPRING"]`。
- 探针用无头 Edge、`--mute-audio --autoplay-policy=no-user-gesture-required`、端口 9455、临时 profile；开始页按钮/读牌按钮为真实 CDP 鼠标点击，Digit4/Space/Esc 为真实 CDP 键盘，长距离走动用 `player.teleport()` 缩短（已在 §1.2 说明）。探针脚本与日志在 `%TEMP%\bug-review\`，未写入仓库。
