# 三关实现自动化测试与端到端试玩报告（task-13）

- 负责人：test-engineer（task-13）
- 日期：2026-12-22 02:26–03:45（UTC+8）
  - 第一轮：02:26–03:05（三关实现验收，发现 H1/H2/H3/M1 提交 bug-review / lead）；
  - **第二轮回归：03:13–03:45（lead 修 H1/H2/H3/M1 后加回归并全量重跑）**。
- 工作源码：`AI-TY-3act/`；目标服务：`http://127.0.0.1:8010/`（lead 启动，**全程未停止/未重启**）
- 结论（**第二轮最终**）：**全部通过，0 失败。** `tests/listening.test.js` 18/18、`tests/session-regression.test.js` 1/1、`npm test` 54/54、`test:coverage` 54/54、静态校验 183/183、三关全链路 e2e **241 项 0 失败（285.1s）**、`--only=s3` **170 项 0 失败（236.8s）**、`--only=regress` **131 项 0 失败（212.1s）**、`--only=s2` 49 项 0 失败（12.9s）。未改 `src/`、`content/`、`assets/`。
- 状态：第一轮上报的 **H1（中途结束本局后 listening 仍推进/叠终章）、H2（S1 漏读告示牌 2/3 无下一关）、H3（区边读不到听点牌且无反馈）、M1（S1 终点被语音队列挤占时 5s 硬切）已由 lead 修复**；本轮新增单测/静态/e2e 回归锁定，全部通过（见 §3.5、§5.1）。bug-reviewer 复查指出的 **e2e H1a 等待命中上一局同名事件**（测试脚本问题，非产品回归）也已修复（§3.5.3）。
- 仍保留的观察：M2 类语音队列体验（§5.2）与 §5.3 已知 `tasks.isDone` 限制；未覆盖项见 §6。

## 1. 交付文件（只写了这些）

| 文件 | 说明 |
|---|---|
| `AI-TY-3act/tests/listening.test.js` | 新：**18** 条 Node 单测（原 14 条 + 第二轮 H1 ×2、H3 ×2；真实 `content/scene3.json` fixture；无 DOM / 无 AudioContext；假 session 时钟） |
| `AI-TY-3act/tests/session-regression.test.js` | 新（第二轮）：**M1** 回归（真 `voice` + 假 speechSynthesis；S1 终点队列挤占 / 已在播两种场景：不 5s 硬切、到达句完整播完才 end） |
| `AI-TY-3act/tools/check_scene3.mjs` | 新：静态/数据校验（无第三方依赖），183 项检查 |
| `AI-TY-3act/tools/e2e_3act.mjs` | 新：CDP + 无头 Edge + 临时 profile 的三关端到端试玩；`--only=s1,s2,s3` 可拆跑；第二轮加 `--only=regress`（=h2+h3h1b）/`h2`/`h3h1b`，S3 末尾加 H1a；H2/M1/H3/H1b 在 `--only=regress` |
| `AI-TY-3act/package.json` | 只把 `tests/listening.test.js` 与 `tests/session-regression.test.js` 追加进 `test` / `test:coverage` 两条显式清单（脚本其它内容未动） |
| `implementation/test-report.md` | 本文件 |

未改：`src/**`、`content/**`、`assets/**`、其它测试/工具。e2e 截图与运行日志写在 **OS 临时目录**（见 §3.4），不写入仓库。第二轮 lead 另改了 `src/game/listening.js`、`src/game/session.js`、`src/game/tasks.js`、`src/ui/screens.js`、`src/ui/story.js`（本报告只做回归，未改 src）。

## 2. 环境与命令

- OS：Windows 11 家庭版（中文）；Node **v24.22.3**（`C:\Users\Zhang\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`）；Edge **159.0.4402.72**（`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`）。
- 本机 `node`/`npm` 不在默认 PATH：用上面的绝对 node，`test`/`test:coverage` 用随附 pnpm（`...\dependencies\pnpm\bin\pnpm.mjs`）执行 **package.json 里的同名脚本**（脚本内容与 `npm test` 等价）。`npm`/`pnpm` 只作为 runner，未安装任何依赖。
- 服务 `http://127.0.0.1:8010/` 提供的是 `AI-TY-3act` 当前磁盘内容（已用 content/scene3.json 的 SHA-256 与 listening.js 字节数比对一致）。
- e2e 用 Edge `--headless=new`、独立临时 `--user-data-dir`、端口 9335、`--mute-audio --autoplay-policy=no-user-gesture-required --disable-gpu --no-first-run`、1280×900；结束后脚本自己关 Edge / 删 profile（**未触碰其它 Edge 进程与 8010 服务**）。

### 2.1 实际执行的命令与结果

**第一轮（02:26–03:05，修复前）**：`listening` 14/14、`npm test` 49/49、静态 183/183、全链路 e2e 211 项（255.3s）、`--only=s3` 140 项（206.5s）、`--only=s2` 49 项（12.9s）；第一轮报告见本文件历史版本（git 无仓库，历史数字保留在 §5.1 的叙述里）。

**第二轮（03:13–03:45，lead 修 H1/H2/H3/M1 之后，最终数字）**：

```powershell
cd C:\Users\Zhang\Documents\deepseek-harness\default-workspace\AI-TY-3act
$node = 'C:\Users\Zhang\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'

# ① 两份新单测
& $node --test tests/listening.test.js
# → tests 18 / pass 18 / fail 0      （原 14 + 新增 H1 14/15、H3 16/17）
& $node --test tests/session-regression.test.js
# → tests 1 / pass 1 / fail 0        （M1：队列挤占 + 已在播 两种场景，共 40+ 断言）

# ② npm test 的同一条脚本（经随附 pnpm 执行）
$env:Path = 'C:\Users\Zhang\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin;' + $env:Path
pnpm test            # 等价：node --test <7 个旧文件> tests/listening.test.js tests/session-regression.test.js
# → tests 54 / pass 54 / fail 0 / exit 0

# ③ 覆盖率脚本
pnpm run test:coverage
# → tests 54 / pass 54 / fail 0 / exit 0
#    src/game/listening.js  line 95.27% / branch 72.97% / funcs 93.48%
#    src/game/session.js    line 95.83% / branch 76.47% / funcs 89.29%
#    src/game/tasks.js      line 98.94% / branch 69.86% / funcs 95.00%
#    all files              line 69.60% / branch 64.00% / funcs 61.87%

# ④ 静态 / 数据校验
& $node tools/check_scene3.mjs
# → 检查项 183 / 通过 183 / 失败 0 / ALL PASS / exit 0

# ⑤ 三关全链路 e2e（S1 → S2 → S3 → 再来一局 → H1a，同一 profile）
& $node tools/e2e_3act.mjs
# → 通过检查 241 / 失败 0 / 总耗时 285.1s / 10 张截图 / E2E RESULT: PASS / exit 0

# ⑥ 仅第三关 e2e（从开始页第三关链接进入，全新 profile）
& $node tools/e2e_3act.mjs --only=s3
# → 通过检查 170 / 失败 0 / 总耗时 236.8s / 7 张截图 / E2E RESULT: PASS / exit 0

# ⑦ 回归专项（H2/M1 + H3 + H1b；全新 profile）
& $node tools/e2e_3act.mjs --only=regress
# → 通过检查 131 / 失败 0 / 总耗时 212.1s / 3 张截图 / E2E RESULT: PASS / exit 0
#    （H2/M1 部分 ≈31.7s；H3+H1b 部分 ≈180s；--only=h3h1b 单跑亦 92 项 PASS / 181.9s）

# ⑧ 仅第二关（直接 ?scene=scene2）
& $node tools/e2e_3act.mjs --only=s2
# → 49 项 / 0 失败 / 12.9s / PASS
```

e2e 其它参数：`--only=s1,s2` 等逗号列表（s1/s2/s3 可与 `--only=s2`/`s3` 单跑）；回归模式 `--only=regress`（= `h2` + `h3h1b`，可单独 `--only=h2` / `--only=h3h1b` 调试，不能与 s1/s2/s3 混用）；`--shots=<dir>` 指定截图目录；`--base=<url>`；`--port=<n>`；`--keep-open`（失败时保留 Edge/临时 profile 排障）。失败时脚本会打印最近事件、voice/listening debug，并保存 `FAILED.png`。

## 3. 测试内容与证据

### 3.1 `tests/listening.test.js`（18 用例，映射 audit §3.7 + 第二轮 H1/H3 回归）

用真实 `content/scene3.json`；`scene.load` → `session.init(); tasks.init(); listening.init()` → `session.start()`；`session.__setClock(假时钟)` + 手写 `tick(ms)`（每步 `fakeNow += dt` → `PLAYER_MOVED` → `listening.update(1/60,p)`）；事件用 `bus.on` 全量记录（TASK_DONE / SPEAK / SPEAK_STARTED/ENDED / SESSION_END / INTENT…）；Node 无 AudioContext（`audio.isReady()===false`，`voice` 未 init ⇒ `isSpeaking()===false`，语音门直接放行）。

| 用例 | 覆盖（§3.7） | 关键断言 |
|---|---|---|
| 01 纯函数 | #1 | `inZone` 圆心/边界/外侧/NaN；`isFacing` 180° 恒真；60° fixture：heading 0 真 / 180 假 / 90 假；`missingStampIds` 按 stamps 顺序 |
| 02 voiceLineIds | §3.6 | 18 条、无重复、全在 `lines.json`；不含 `crossing_green/record_click/sipailou_last_beat` |
| 03 echo 正常 | #2 | read→cane→6.8s fx→`listen_echo` 恰 1 次；TASK_DONE 先于 SPEAK `L_TASK_ECHO`；进度 1/3、session.tasksDone=1；并断言 `tasks.isDone('listen_echo')===false`（已知限制） |
| 04 echo 负向 | #3 | 未读敲 / 区外读+敲（7m 外、仍能读牌）/ fx 中连敲 3 次 / 完成后重读重敲 → 0 或恰 1 次 |
| 05 echo 60° | #4 | 背对敲→立即 `L_S3_HINT_ECHO`、不盖章；面向→fx→盖章 |
| 06 wind 站定 | #6 | hold 0.5s → 走 0.3s 清零 → 站 0.9s 不盖 → 满 1.0s 进 fx → 8s 后恰 1 次 |
| 07 wind 敲树 | #7 | `CANE_PROBE pine` / `PLAYER_BLOCKED pine` → 立即 `L_S3_DONT_KNOCK` + hold=0 + 2.5s 去抖；其它障碍 / 未读 不触发 |
| 08 beat | #8 | 读牌自动起拍；拍点中敲无效；fx 6.8s 只进 armed；armed 后敲→0.5s→恰 1 次 + `L_TASK_BEAT` → `L_S3_ALL_STAMPS`（单枚时 allDone 仍 false） |
| 09 beat 离区 | #9 | armed 离区→idle；回区自动重播（不重读）；拍完不敲不盖；再敲才盖 |
| 10 缺印西门 | #10 | 2 印读西门→`L_S3_WEST`→`L_S3_WEST_MISSING`→`L_S3_MISS_BEAT`（按 stamps 顺序，不提示已有两枚）；west 仍 idle；等 6.5s 仍 running、无 write_last_page、无 session:end；全缺时按 echo→wind→beat 顺序 |
| 11 三印+终章 | #11/#12/#13/#16 | 补发 `bypass_barrier`→voice→green 3s→outro→record→`write_last_page`→`L_S3_RECORD`→5s 上限→end：completed、5/5、恰 1 次；TASK_DONE 顺序 `echo→wind→beat→bypass→write`；终章后再读西门/敲不重复结算；`liveFx=0`、`audio.isReady()===false` 仍可通 |
| 12 avoid 已做 | #12 | 手推 tasks 的 avoid 状态机（near→off→returned）→ `L_TASK_BARRIER` 只由 tasks 播 1 次、读西门不补发；终章仍 5/5 |
| 13 重开重置 | #14 | 在 outro pending 时 `session.start()`：三印/west/zoneSeen/allDoneSpoken 清空；`flush()` 后旧 promise 被 epoch 丢弃（不 record、无 write、无 end）；重开后 echo 可再次盖章 |
| 14 **H1** echo fx 中途结束本局 | H1 回归 | fx 走到 1.0s → `session.end()` → 等 **9s**：无新 TASK_DONE / 无 `L_TASK_ECHO` / `echo.got=false` / `phase` 冻结 `fx` / west idle / 只 1 次 session:end；之后读牌+敲杖也不得再动 fx、不得入队 |
| 15 **H1** 三印后读西门 voice 中途结束本局 | H1 回归 | `west='voice'` 时 `session.end()` → 等 9s：west 仍 `voice`（不 green/outro/record/done）、无 `write_last_page`、无 `L_S3_RECORD`、无新 TASK_DONE/SPEAK、只 1 次 end；进度仍 3/3（结算页可读）；之后再读西门/敲杖也不推进 |
| 16 **H3** echo 区边 zone 门控 | H3 回归 | `(0,-37)` 在 echo zone 内但 sign_hall 6.55m、最近牌 spring 2.5m → 不播 `L_S3_ZONE_HALL`、`read=false`；按 4 → 只播 `L_S3_SPRING`、不算 read、不是 S_NO_SIGN；到 `(0,-42)` → zone 提示出现 → 按 4 read=true → 正常盖章 |
| 17 **H3** 区边 S_NO_SIGN + 中心恢复 | H3 回归 | wind `(-34.5,-56)` / beat `(-36,-56)` / west `(-44.5,-56)` 均在 zone 边界内、4m 内无牌 → 不播 zone、按 4 → `S_NO_SIGN`、不 read、不推进；到中心 → 各自 zone 提示/zoneLine 恢复、read 正常（west 缺印提示也恢复） |
| 18 语音占用排队 | #5 | 最后一条：真 `voice` + 假 `speechSynthesis`/假 `fetch(lines.json)`（仍无 AudioContext）：读牌时 `L_S3_HALL` 在播，空格→`queued=true, phase=idle`；2s 后仍 idle；`onend` 后下一帧 fx→6.8s→盖章；`L_S3_MEIAN` 超过 20s 时续窗（21s/41s 仍 idle），真结束才自动起拍 |

**未在 Node 单测覆盖**：§3.7 #15（`story.isActive()` 时 `listening.update` 不弹 zone/提示、不盖章）——`story.isActive()` 需要 DOM 才能置真（`story.init()`/`play()` 依赖 `document`）。e2e 覆盖了 story 活跃时的真实行为（真实 Esc 不结算、outro 期间 `write_last_page` 未发、outro 正常推进 record），但没有对「story 活跃时 listening 不盖章」做直接断言。
另：#4 的「半角」用改过的 fixture 验证；#5 的 TTS 只在 Node 假 speechSynthesis 下验证，浏览器真 TTS 未跑（见 §6）。

### 3.1b `tests/session-regression.test.js`（1 用例，M1 回归）

真 `voice` 模块 + 假 `speechSynthesis` / 假 `fetch(content/lines.json)`（走 text-aware TTS 兜底，仍无 AudioContext）；`session.__setClock` 假时钟 + `PLAYER_MOVED` 驱动 `session.onTick`/`tasks.onMove`。一个用例顺序跑两个场景：

- **A 队列挤占**（第一轮 §5.1 命中的原场景）：`bypass_bikes` 完成 → `L_TASK_AVOID` 开始播 → **不等它播完**立刻进 `reach_teach` → `pendingEndLine='L_SIGN_SLIP'`、`autoEndAt=+5000`，`L_SIGN_SLIP` 排在 `L_TASK_AVOID` 后。断言：T+5.1s / T+6.6s 仍 `running`（旧逻辑此时已 end）、无 session:end、无新的 `SPEAK_STARTED L_SIGN_SLIP`；`L_TASK_AVOID` onend → `L_SIGN_SLIP` 才开播（`SPEAK_STARTED` 带 durationMs）；开播 6s 后仍 running；`L_SIGN_SLIP` onend → 0.3s 仍 running → +0.5s 后 `session.end()`；`completed=false`, `tasksDone=2/3`；事件序 `TASK_DONE(reach) < started L_SIGN_SLIP < ended L_SIGN_SLIP < session:end`，到达句被排队 ≥5s（实测 6.0s）。
- **B 已在播**（bug-review M1.2）：先在 reach 圈外 `(-15.9,-18.6)` 读 `sign_slip`（`L_SIGN_SLIP` 已在播）→ 再进 `reach_teach` → 5.6s / 10.6s 后仍 running；`SPEAK_ENDED` 后 0.3s 仍 running、+0.5s 才 end（≈+400ms 余量）；`completed=false`, tasksDone=1/3。**不锁定**重复播（已知 M1.3/M2：`tasks.complete` 会再 SPEAK 一次同句 → 队列多一条），只锁「不提前结算」。

### 3.2 `tools/check_scene3.mjs`（183 项，7 组）

1. **scene3 主结构**：id、title；5 个 task、4 个 reach 全是 `[999,999]`；`write_last_page` 是最后一个 reach 且 `line=L_S3_RECORD`；`bypass_barrier` 是 avoid、obstacle `barrier` 存在、位于 tasks[0]；obstacles 21 / signs 8 / emitters 8 / stamps 3。
2. **listening 引用闭合**：stamp 的 taskId/signId ∈ tasks/signs；fx.ms 6800/8000/6800、holdMs 1000、halfAngleDeg 180、retryAfterMs 5000、answerFx=meian_last_beat；zone/done/retry/forbidLine/hints/allDoneLine/westGate 全字段台词 ∈ `lines.csv`（18 条去重，与 `voiceLineIds()` 一致）；`westGate` 的 taskId/signId/outro/recordLine/missing keys 闭合；`greenFx`/`recordFx` ∈ MANIFEST；所有 listening 音效 ∈ MANIFEST。
3. **剧情**：story1/321/3 的 sceneId、intro/outro 句数（6 / 7+14 / 6+12）、每项 `text` + `voice` 且 voice ∈ lines.csv；全 18+21+6 句当前都有 voice；story1 含「视障学生」；story3.intro[0] 含「虚构」；outro[0] 文本与 `L_S3_GREEN`。
4. **scene1 回归锁**：tasks=3、无 read_slip、只有 1 个 read 任务；`sign_slip` 存在、`reach_teach.line=L_SIGN_SLIP`、sign_slip 距 reach 中心 1.02m（≤4）、偏离盲道中心线 1.02m（>0.6，不挡盲道）。
5. **资产**：lines.csv 107 条 / 无重复 / 无空；107 个 mp3 存在且非空、帧头正常（ID3 / MPEG sync）、无多余；`lines.json` 107 条且 id→text 与 CSV 完全一致；`assets/voice/manifest.json` 107 条、text/voice/sha256(text) 前 16 位一致；MANIFEST = 旧 amb 4 + spring_drip、旧 sfx 3 + 新 6，共 14 个且文件都在对应目录；scene3 引用的 9 个音效（3 旧 + 6 新）全在 MANIFEST；scene1/2 emitters 音效也在 MANIFEST。
6. **几何**：盲道 5 点 / 总长 105.0m / 3 个 90° 拐角；4 块听点牌都在各自 zone 内；`sign_meian` 不在 `meian` 矩形内；4 个 zone 圆心 `nearestSign(4m)` 分别唯一命中 sign_hall / sign_pine / sign_meian / sign_west；沿盲道 0.25m 采样（421 点）**4m 读牌窗重叠数 = 0**；scene1 (1.1,-5.6) 仍唯一命中 sign_bikes。
7. **scene2 锁定**：id、`tasks[0]=braille_solved`、`braille.code='321'`、3 块牌、门禁 (0,-16)、「百位是 3 / 十位是 2 / 个位是 1」。

### 3.3 e2e 全链路（`--only=all`）：**241** 项检查、0 失败、**285.1s**（第二轮：含 S3 末尾 H1a）

同一 profile 走完 S1→S2→S3。**真实输入**：开始页全部是 CDP 鼠标点击（下一步×4、左耳试听、都听到了、开始、校准下一步×3、进入校园、下一关、再来一局）；W / 空格 / Digit4 / E / Digit1-3 / Enter / Esc / Alt+Digit1-4 是 CDP `Input.dispatchKeyEvent`。**长距离走路用 `player.teleport(x,z,heading)` 缩短**（不改判定/事件；见 §6），只有 S1 的 W 是真按键走了 0.7s。

关键证据（均为本次全链路实跑值）：

- **开始页**：3 个链接 href 与绝对 URL 正确（`./`→`http://127.0.0.1:8010/`；`?scene=scene2`；`?scene=scene3`）；文案「第一关 · 夜路 / 第二关 · 最后一页 / 第三关 · 最后一拍」；虚构/路线压缩声明；「视障学生」；三关说明含第三关《最后一拍》。
- **开始流程**：下一步实际点 4 次后出现 `#t6-start-btn`；未试听前不显示「都听到了吗？」；左耳→都听到了→开始→校准 next 实际点 3 次→进入校园。
- **S1**：story 第 1 句正确；**合成 Esc**（`window.dispatchEvent(KeyboardEvent)`）→ 关闭剧情、screen=game、session running、无 session:end、随后补播「游戏开始…」；真 W 0.7s → z 0.00→−0.86；真 4 → `L_SIGN_03` + `read_bikes_sign`；teleport 走 near→off→returned → `bypass_bikes`；等 `L_TASK_AVOID` 播完 → 到终点 → `L_SIGN_SLIP` **实际 18.9s**、`session:end` 在 `speak:started` 后 **19.3s**（不被 5s 截断）；`completed:true, 3/3`；结算含「评级 S · 100 分」「最佳成绩 S · 100 分」「3 / 3」，next 可见 `?scene=scene2`、焦点在 next；`#t6-res-note` 隐藏；`blindbox.best.v1` 写入。真点击 next → 新页面 `braille_reading_room`。
- **S2**：真 Esc 跳 intro 后仍 game/running、无 end；预载 43/43、missing 0；真 E → 盲文牌面板「百位是 3。」，再按 E 收起；门禁真 E → 数字键盘；真 3,2,1 → 显示 `3 2 1`；真 Enter → outro「咔哒。」→ 真 Esc → `braille_solved` → `session:end` `completed:true, 1/1`（elapsed 7.8s）；结算有评级/最佳、`1 / 1`、next 可见 `?scene=scene3`、焦点 next；真点击 next → 新页面 `sipailou_last_beat`。
- **S3 剧情**：`L_S3_IN_01` 真语音 **8.3s** 自然结束 → **+0.49s 自动翻到 idx 1**（期间 Node 侧计数：发送按键 0 次；`a11y-live` 仍是校准那句，不双读）；真 Esc → story off、screen game、running、无 end。
- **S3 预载/材料**：voice **67/67** loaded、missing 0、missingIds []；materials **14/14**、missing []；AudioContext ready/running。
- **Alt 冲突**：初始 4 项辅助显示全 false；Alt+1→subtitles、Alt+2→soundprint、Alt+3→vibration、Alt+4→audioCue 依次 true（其它保持）；期间 intent 0 增、位置/朝向不变、player input 全 false；再按一遍全关。
- **echo**：teleport(0,−42) → zone 提示 `L_S3_ZONE_HALL` → 真 4 → `L_S3_HALL` 打断 zone（135ms）并播 **19.2s**；语音中真空格 → `queued=true, phase=idle`；语音结束 → 下一帧 `fx` → 6.8s → `listen_echo` 恰 1 次；听印 1/3、a11y「听印 1 / 3」；TASK_DONE 先于 `L_TASK_ECHO`（8.6s）→ 等播完。
- **wind**：读 sign_pine → `L_S3_PINE` 播 **28.3s** → 语音毕站定 1s → fx → 8s → `listen_wind` 恰 1 次；听印 2/3；`L_TASK_WIND` 播完后继续。
- **缺印西门（负向）**：已有 echo+wind，读 sign_west → `L_S3_WEST`、`L_S3_WEST_MISSING`、`L_S3_MISS_BEAT`（不提示缺 echo/wind）；west=idle、无 `write_last_page`；**等 6.5s 仍 running、仍 game、无 session:end、进度仍 2/3**。
- **beat**：紧接着 teleport 梅庵真 4 → 等 `L_S3_MEIAN` 与排队语音（见 §5 观察；等待约 55s）→ 自动 `fx`；拍点中（0.4s）真空格 → 仍 `fx`、无 `listen_beat`；`armed` 后真空格 → 0.5s → `listen_beat` 恰 1 次；听印 3/3、a11y「听印 3 / 3」；`L_TASK_BEAT`→`L_S3_ALL_STAMPS` 播完。
- **终章**：三印齐读西门 → west=voice、**补发 `bypass_barrier` 恰 1 次**（本次没走 avoid 状态机）+ `L_TASK_BARRIER`；outro 前无 `write_last_page`；wait → outro 首句「绿灯，请通行。」且 `L_S3_GREEN` 只 `speak:started` **1 次**（当前正播 `L_S3_GREEN`）；真 Esc 跳 outro → `write_last_page` → `L_S3_RECORD` → **3.5s** 后 `session:end`；`completed:true, tasksDone 5, tasksTotal 5`；TASK_DONE 顺序 `listen_echo → listen_wind → listen_beat → bypass_barrier → write_last_page`（各 1 次）；`west=done`、进度仍 3/3；`liveFx=0`。
- **S3 结果页**：`#t6-res-stats` = 用时 3:20 | 听印 3 / 3 | 完成任务 5 / 5 | 敲杖 3 | 被提示 0 | 语音失败 0；**无「评级」「得分」「最佳」**；resultLine 为 S3 定稿；`#t6-next` 隐藏且无 dataset.href；`#t6-res-note` 可见含声明；a11y summary 含「听印 3 个，共 3 个」+ 声明，不含评级/得分/最佳；焦点 `t6-again`；`blindbox.best.v1` 与进 S3 前完全一致（`{score:100,grade:"S",elapsed:33.7}`，S3 未改写）；a11y 日志按序含「听印 1/3、2/3、3/3」、**无「任务完成」**、无评级/最佳；未按 F → `sonar.getAttention()` = 6/6。
- **重开**：点 `#t6-again` → screen game、story 重播 idx 0；三听点 read/got/phase 全清、west=idle、allDoneSpoken=false、进度 0/3、session 重新 running；`write_last_page` 事件仍只有上一局 1 次。
- **H1a（第二轮新增，S3 末尾「再来一局」后）**：新一局 echo 读牌→语音中真空格 queued→`L_S3_HALL` 播完（**新事件**：since 后 19.3s 才 ended）→ fx 走 0.6s → **真 Esc** → 结算页：`听印 0 / 3｜完成任务 0 / 5`；**等 9s**：无新 TASK_DONE / 无 `L_TASK_ECHO`（也未 `speak:started`）、echo.got=false 且 phase 冻结 `fx`、west 仍 idle、无新 session:end、无剧情层、a11y-live 仍为「听印 0 个，共 3 个…」、结算页统计/文案不变、9s 后 voice 空闲（仅多了一条结算旁白 `S_END`）。§3.5.3 记录了「只认 since 之后的新事件」的脚本修正。
- **错误**：console error 0、Runtime exception 0、HTTP≥400 0、Log error 0、非取消的 loadingFailed 0。
- **预载**：S1 33/33、S2 43/43、S3 67/67（与 `main.preloadVoice` 的 id 并集一致：base15 + signs + tasks + listening18 + S3_WHERE 7 + story intro+outro）；三关 materials 各 14/14、missing 0。
- **console warning（非错误，仅记录 4 条）**：3× `[T5] 尚未注入 AudioContext，台词暂时回退到浏览器 TTS`（每页 boot 时 `voice.init()` 早于首次手势，预期）+ 1× `[T1] 声源位于听者正后方，已自动夹到前向半平面…`（S1 校准/听点，预期）。

### 3.4 e2e 截图（在 OS 临时目录，未入库）

- 全链路（第二轮）：`C:/Users/Zhang/AppData/Local/Temp/ai-ty-3act-e2e-shots/fullc-032942/`（10 张：原 9 张 + `h1a-result-frozen`；第一轮 `fullb-025431` 的 9 张也还在）
- `--only=s3`（第二轮）：`C:/Users/Zhang/AppData/Local/Temp/ai-ty-3act-e2e-shots/s3c-033443/`（7 张，含 `h1a-result-frozen`）
- `--only=regress`：`C:/Users/Zhang/AppData/Local/Temp/ai-ty-3act-e2e-shots/regress2-032546/`（3 张：`01-start`、`h2-result-noread`、`h1b-result-frozen`）；`--only=h3h1b` 单跑：`.../h3h1b-032221/`（2 张）
- 人工看过（第一轮）：开始页、S1 结算、S2 盲文牌、S2 结算、S3 开场字幕、S3 三印后（游戏屏）、S3 终章首句、S3 结算、再来一局后。整体无遮挡/截断：S1/S2 结算有评级+最佳+下一关（焦点在下一关）；S3 结算只有用时/听印 3/3/任务 5/5/敲杖/提示/失败 + 声明 + 再来一局/回到开始页，焦点在「再来一局」；S3 开场/终章字幕在底部居中，无溢出。第二轮新增的 `h1a-result-frozen` / `h1b-result-frozen` / `h2-result-noread` 是结算页状态截图，以断言校验 DOM 文本（未逐张目检）。
- 截图是临时产物；`e2e_3act.mjs` 默认每次写到新的临时目录并打印路径（`--shots=<dir>` 可指定）。

### 3.5 第二轮回归专项（`--only=regress`，131 项、0 失败、212.1s）

全新 profile：先默认 `/` 的 S1 做 **H2 + M1**（≈31.7s），再新开 `?scene=scene3` 做 **H3 + H1b**（≈180s）。

#### 3.5.1 H2（S1 不读 sign_bikes 也能继续）+ M1（队列挤占不硬切）

- 不读牌：只做 bypass（`(2,-6.5)` → `(0,-9.5)`，触发了 1 次 `S_DEVIATION`，`hints=1`）→ 进度 1/3；**不等 `L_TASK_AVOID` 播完**立刻 teleport `(-11.4,-23)` → `reach_teach` 完成 → 进度 **2/3**、`read_bikes_sign` 仍未完成。
- **M1**：reach 后 5.5s 仍 running / 仍 game / 无 session:end / `L_SIGN_SLIP` 尚未开始（`SPEAK_STARTED` 在 TASK_DONE 后 **6.0s** 才来）→ `L_SIGN_SLIP` 完整播 **18.9s** → 结算在其开始后 **19.3s**（不是 5s）。`session:end`: `elapsed 26.7, tasksDone 2, tasksTotal 3, completed false`；TASK_DONE 恰为 `['bypass_bikes','reach_teach']`。
- **H2 结果页**：`#t6-res-stats` = 用时 0:26｜**评级 C · 40 分**｜**完成任务 2 / 3**｜敲杖 0｜被提示 1｜失败 0（全新 profile 无历史最佳 → 无「最佳成绩」行）；`resultLine` = **「你到了教学楼。值班室没有人，窗台上压着 321 号借阅条：借阅人，陈老师。」**（到达叙事，不是「这一局在这里结束…」）；`#t6-next` **可见**、`dataset.href='?scene=scene2'`、文案「下一关 · 最后一页」、焦点在 next；`#t6-res-note` 隐藏。
- 真点击 `#t6-next` → 导航 `?scene=scene2` → 场景 `braille_reading_room`（**2/3 也能顺着进 S2**）。

#### 3.5.2 H3（区边不误报 zone / 无牌给 S_NO_SIGN / 中心仍正常）+ H1b（终章 voice 中 Esc 不叠终章）

- **echo 区边 `(0,-37)`**（echo zone 内、sign_hall 6.55m、最近牌 sign_spring 2.50m）：不播 `L_S3_ZONE_HALL`、`zoneSeen` 无 echo、`read=false`；真 4 → 只 `SPEAK L_S3_SPRING`，**不算 read**、没有 `L_S3_HALL`、不是 S_NO_SIGN、仍不播 zone 提示。
- 等 spring 语音播完 → `(0,-42)` 中心：`L_S3_ZONE_HALL` 出现 → 真 4 `read=true` → 真空格 queued → 语音毕 fx → `listen_echo` → **1/3**。
- **wind 区边 `(-34.5,-56)`**（sign_pine 5.9m）：不播 zone；真 4 → 新 `SPEAK S_NO_SIGN`（5.74s 播完）→ `read=false`、无 `L_S3_PINE`；中心 `(-29.5,-56)` → zone 出现 → 4 → read → PINE 28.3s → 站定 → fx → **2/3**。
- **beat 区边 `(-36,-56)`**（sign_meian 4.12m）：不播 zone；真 4 → `S_NO_SIGN`、`read=false`；中心 `(-40,-56)` → zone → 4 → read → `L_S3_MEIAN` → 自动拍点 → 拍点中空格无效 → armed → 空格 → **3/3**、`L_S3_ALL_STAMPS` 播完。
- **west 区边 `(-44.5,-56)`**（最近牌 4.61m）：west 仍 idle、不播 zoneLine、无 `L_S3_WEST`；真 4 → `S_NO_SIGN`、west 仍 idle、无 write_last_page；中心 `(-49,-56)` → `L_S3_ZONE_WEST` 恢复。
- **H1b**：中心真 4 读 sign_west → `west='voice'`、三印 got 全 true、补发 `bypass_barrier` 1 次（TASK_DONE 共 4 个）→ 约 0.9s 后**真 Esc**（L_S3_WEST 14.3s 仍在播）→ 结算页：**听印 3 / 3｜完成任务 4 / 5**、通用未完成 resultLine、无「下一关」、a11y 同步「听印 3 个，共 3 个，完成任务 4 个，共 5 个…」；`west` 冻结在 `voice`。
- **等 9s**：`#t6-story` **从未出现**（旧 bug 会在 Esc 后 ~7s 叠出终章）→ 无新 TASK_DONE（**无 `write_last_page`**）、无 `L_S3_RECORD`、无新 SPEAK / SPEAK_STARTED（无 `L_S3_GREEN` 等）、无新 session:end、west 仍 `voice`、听印仍 3/3、结算页统计/文案与 a11y 未被改。（Esc 后仅多 1 条 `S_END` 结算旁白 started，属正常。）

#### 3.5.3 测试脚本自身的修正（bug-reviewer 复查指出，**非产品回归**）

第一版 H1a 在「再来一局」后仍用全量 `window.__ev` 的 `waitStarted/waitEnded('L_S3_HALL')` 匹配 → 会命中上一局同名的 `SPEAK_STARTED/ENDED`，导致把新一句 19.2s 的 `L_S3_HALL` 误判为「已播完」，随后 `waitFor(phase==='fx', 4000)` 超时（当时实际状态是正确中间态：`read=true, queued=true, voice=L_S3_HALL` 正在播）。
已改为新增 `waitEventAfter(name, pred, since, …)`：`tap` 前取 `performance.now()`，只认 `e.t > since` 的新事件；并断言「新 `L_S3_HALL` 的 started 在 since 后 128ms」、「ended 在 since 后 19.3s（≈19.2s）」。修正后全链路 **241/241**、`--only=s3` **170/170** 全过。

## 4. 覆盖清单（对照 lead 的 ①–⑤）

| 要求 | 结果 | 位置 |
|---|---|---|
| ① 开始页三关链接与目标 href | ✅ | e2e（全链路 + `--only=s3` 都跑） |
| ② S1 完成（3/3、下一关可见）、进入 S2（#t6-next） | ✅ | 全链路（`--only=s1` 也跑通） |
| ② S2 完成（E+321、任务完成、下一关可见）、进入 S3 | ✅ | 全链路 + `--only=s2` |
| ③ S3 一局完整：三听点、缺印读西门不结算、补印读西门、终章 5/5、无评级/最佳、3/3、结果页 | ✅ | 全链路 + `--only=s3` |
| ④ Alt+Digit1 不触发移动/intent 但字幕切换；真实 Esc 在剧情中不结算 | ✅ | 全链路 + `--only=s3`（Alt+1..4 全测；S1 合成 Esc + S2/S3 真 Esc） |
| ⑤ console/runtime/HTTP 错误 0；voice preload 缺失 0；materials missing 0 | ✅ | 全链路（241 项里；三关预载均断言 loaded=期望 且 missing=0） |
| 至少一次真实语音自动推进 | ✅ | S3 开场 `L_S3_IN_01` 8.3s → 0.49s 后 idx 1，无按键（Node 计数 keys 不变） |
| `--only=s3` 等加速 | ✅ | `--only=s3|s1|s2|s1,s2`；`--shots`、`--port`、`--base`、`--keep-open` |
| 用事件/`voice.isSpeaking()`/`__sipailou.debug()` 轮询，非只 sleep | ✅ | 全部等待用 waitFor 轮询事件/状态；唯一固定等待是「6.5s 负向窗口」与 `sleep` 的短 UI 间隔 |
| 不停止 8010；自己的 Edge/profile 关闭 | ✅ | 8010 未动；每次 run 后无 9335 监听、无残留 profile 目录（已验） |
| **H1** echo fx 中途真 Esc → 9s 无新 TASK_DONE / 无 L_TASK_ECHO / 不盖章 / west 不推进 / 结算页不变 | ✅ | 单测 14 + e2e 全链路/`--only=s3` 的 H1a（241/170 项内） |
| **H1** 三印后读西门 voice 中途真 Esc → 9s 无终章 / 无 write_last_page / 无 L_S3_RECORD | ✅ | 单测 15 + e2e `--only=regress` H1b |
| **H2** S1 不读 sign_bikes 直接走完 reach → 2/3、next 可见可进 S2、resultLine 到达句 | ✅ | e2e `--only=regress`（H2 段） |
| **H3** echo 区边不播 zone（读到 spring 不算 read）；wind/beat/west 区边按 4 → S_NO_SIGN；中心 zone+read 正常 | ✅ | 单测 16/17 + e2e `--only=regress`（H3 段，含三印） |
| **M1** 队列挤占 / 已在播时不再 5s 硬切，到达句完整播完才结算 | ✅ | `tests/session-regression.test.js`（A/B 两场景）+ e2e H2/M1 段（6.0s 排队 → 18.9s → 19.3s 结算） |

## 5. 第一轮发现的问题与观察（**H1/H2/H3/M1 已由 lead 修复；本轮回归确认 Fixed**；测试方未改 src）

### 5.1 【已修复 · 第一轮 e2e 初跑命中】S1 终点台词被语音队列挤占时，5s 自动结算会提前把终点句掐掉（M1）

- **第一轮现象**：`bypass_bikes` 完成（`task:done` 刚发、`L_TASK_AVOID` 4.92s 还没播完、`L_SIGN_03` 3.1s 还在播）时立刻 teleport 到终点 `(-15,-23)` → `reach_teach` 的 `TASK_DONE` 把 `pendingEndLine='L_SIGN_SLIP'`、`autoEndAt=now+5000`；`L_SIGN_SLIP`（priority 1）与正在播的 `L_SIGN_03`/排队的 `L_TASK_AVOID` 同级 → 被入队；`SPEAK_STARTED` 没来 → 5s 到点 `session.end()`，结局句被掐。同源边界还有「先在 reach 圈外读 sign_slip 再进 reach」（不会再有新 SPEAK_STARTED）与「终点句开播后被 URGENT 打断」。
- **lead 修复（`src/game/session.js`，M1）**：`onTick` 到 `autoEndAt` 时，若 `pendingEndLine` 还在且 `voice.isSpeaking() || voice.queueLength() > 0` → 不结算，`autoEndAt = now()+1000` 继续等；`SPEAK_STARTED` 到达仍按 `durationMs+2000` 重起算；`SPEAK_ENDED` 后 `+400ms` 结算。另有 H1 的 `!session.isRunning()` 守卫（listening.update / onIntent / onCaneRequest / onPineHit）、H3 的 zone 门控（本牌为 4m 内最近牌才播）+ `S_NO_SIGN` 接线、H2 的 S1 next/resultLine、M3 的 story guard。
- **本轮回归（绿灯）**：
  - 单测 `session-regression.test.js` 场景 A（队列挤占）：5.1s / 6.6s 仍 running；`L_TASK_AVOID` 播完 → `L_SIGN_SLIP` 才 start；开播 6s 后仍 running；ended 后 0.3s 仍 running、+0.5s 才 end；`completed=false`、2/3。
  - 单测场景 B（已在播）：先在 reach 圈外 `(-15.9,-18.6)` 读 `sign_slip` 再进 reach → 5.6s / 10.6s 仍 running → `SPEAK_ENDED` 后 ≈400ms 才 end。
  - e2e `--only=regress` H2/M1 段：reach 后 5.5s 仍 running，`L_SIGN_SLIP` 在 TASK_DONE 后 6.0s 才开播，播 18.9s，19.3s 后结算（2/3、到达句、next 可见）。
  - 全链路 / `--only=s3` 原有 3/3 正常路径仍：`L_SIGN_SLIP` 19.3s，不被截。
- **仍属边界（未实测，不在 M1 回归内）**：终点句开播后被 URGENT（`S_DEVIATION` 等 priority 2）打断时，`stopCurrent()` 不发 `SPEAK_ENDED`，只能等 `started+duration+2000` 的上限（约 20.9s 后）才结算（可能结算慢 / 句被截）。M1.3（`tasks.complete` 对已在播的同一句再 SPEAK 一次 → 队列多一条重复）仍未修，见 §5.2 的 M2 类队列问题。

### 5.2 【观察，非失败；本轮未改（M2 类队列问题）】缺印读完西门后立刻到梅庵，beat 起拍要等约 55s 的语音队列

- 本次实测：缺印读西门 → 6.5s 后 teleport 梅庵真 4：
  - 正在播 `L_S3_WEST`（14.3s），`L_S3_WEST_MISSING`、`L_S3_MISS_BEAT` 已排队；到梅庵后 `L_S3_ZONE_MEIAN` 与 `L_S3_MEIAN` 也被入队（`L_S3_MEIAN` priority 2 排到最前，但前面还有 `L_S3_WEST`）。
  - 队列依次：`L_S3_WEST` → `L_S3_MEIAN`(33.6s) → `L_S3_WEST_MISSING`(5.7s) → `L_S3_MISS_BEAT`(5.2s) → `L_S3_ZONE_MEIAN`(3.6s)；全部播完才 voice idle → 站定 1s → 6.8s 拍点 → armed。从读梅庵到 fx 开始约 **55s**（实测时间线 104.4s→159.8s）。
  - 逻辑正确、可完成（`voiceCap` 续窗生效：21s/41s 未硬切 33.6s 的 `L_S3_MEIAN`）；e2e 用事件/`debug()` 轮询等到了，没有超时。
- 是否要优化（可选，非必须）：读牌语音（priority 2）遇到同级正在播的牌文时是「入队」而不是「interrupt」。若希望「新问题立刻得到回答」，可在 tasks 读牌 SPEAK 加 `interrupt` 语义，或读牌优先级高于提示；但这会改变「长牌文不被打断」的设计，请 lead 决定。正常步速下从西门走回梅庵（约 10–20s）会先消耗掉部分队列，体感比 teleport 快。
- 附带：S3 前一句任务播报（`L_TASK_WIND` 等）未播完就 teleport 也会让新的 zone 提示排队（e2e 均在 `voice.isSpeaking()===false` 后才切下一个听点，所以没有等很久）。

### 5.3 【已知，非新问题】`tasks.isDone()` 不认 listening 的占位任务

- 重申 core-runtime §2.1：`tasks.isDone('listen_echo'/'listen_wind'/'listen_beat'/'write_last_page')` 永远 false（只有 tasks 自己 `complete()` 的 `bypass_barrier` 会 true）。单测里明确断言了这个事实并改用 `TASK_DONE` 事件 / `session.getStats().tasksDone` / `listening.getStampProgress()` / `session.getStats().completed` 作权威信号；e2e 同样如此。**不要**把 `tasks.isDone` 用于三印判断。

### 5.4 其它观察（都不算 bug）

- 抬 `S_DEVIATION`：e2e 为绕行 teleport 到 `(2,-6.5)`（偏离盲道中心线 1.9m）会触发一次 `ASSIST S_DEVIATION`（voice 播报告，`session.hints=1`）。这是 S1 绕行的正常代价，S1 结果「被提示 1 次」不是异常。
- 每次页面 boot 时 `[T5] 尚未注入 AudioContext，台词暂时回退到浏览器 TTS` 的 warning 属预期（`voice.init()` 在首次手势前；音频解锁后才 attachContext）。console warning 不计为 error；第二轮全链路 4 条（3×T5 + 1×T1 后向夹紧）、`--only=regress` 3 条、`--only=s3` 2 条。
- `L_S3_GREEN` 只由 story 直接 `voice.speak()` 播（不走 `SPEAK` 总线），e2e 用 `speak:started` 计数=1 断言；`crossing_green` 是否含人声无法由状态断言（audio.md 已声明纯提示音；听感需人工）。
- S3 结算耗时 3:20（e2e 因等待真语音 + 缺印队列），不是性能问题；`--mute-audio` 下 AudioContext 时钟仍正常走。

## 6. 未覆盖 / 限制（如实）

1. **没有真人听感**：`--mute-audio` 无头 Edge，不验证音色/可辨度、`crossing_green` 是否重复人声、`hall_echo` / `meian_beats` 的听感；只验证了事件、时长（`speak:started/ended` 实测 19.2/28.3/8.3s 等）与状态。
2. **没有真实读屏器**：只断言 `#a11y-live` 文本 / `__a11yLog` / 焦点 id；NVDA/VoiceOver 实际播报节奏未测。
3. **长距离走路用 teleport 缩短**：`e2e_3act.mjs` 的 S3 盲道 105m 全程未用真键走完（仅 S1 真 W 0.7s 验证移动）；读牌 / 敲杖 / E / 数字 / Enter / Esc / Alt+数字 全是真 CDP 键盘，开始页与结算按钮全是真鼠标点击。**无 teleport 的全程真实键走位**（约 3–4 分钟）留作人工/夜间冒烟未跑。
4. **story 活跃时 listening 不盖章（§3.7 #15）**：Node 单测未覆盖（需 DOM 才能置 `story.isActive()` 为真）；e2e 只覆盖「story 活跃时按 Esc 不结算 / outro 期间无 write_last_page / outro 后正常 record」。
5. **缺 mp3 的浏览器 TTS 兜底**：单测用假 speechSynthesis 验证了 text-aware fallback 的排队/续窗/ENDED 链；**浏览器真 TTS** 未跑（无头环境无中文语音），`voice` 缺 mp3 的实机路径未验证。`--mute-audio` 下声音能解码，缺 mp3 场景会触发 TTS 分支但 e2e 未做 `Network.setBlockedURLs` 实验。
6. **未跑浏览器页旧测试**：`tests/world.test.js` / `tests/intents.test.js`（既不在 `npm test` 清单里，需浏览器页）。`npm test` 沿用显式 **7+2** 文件（旧 7 + `listening.test.js` + `session-regression.test.js`）。
7. **只测 1280×900 无头 Edge**：未测 Firefox/Safari、手机/窄屏（390×844）、844×390 横屏旧问题。
8. **S2 负向未测**：S2 只测正确 `321`，未测密码错误/退格/Esc 关面板等；S1 的 `#t6-level-2` 链接只校验 href，未实际点击（`--only=s3` 点了第三关链接；第一关用默认 `/` 进入）。
9. **S3 的若干单元已覆盖但 e2e 未逐条重做**：wind 走动清零、wind 敲 pine、beat armed 离区重播、echo 60° 朝向、avoid 已完成的 bypass 不补发（仅单测）。e2e 的 S3 三印按「echo→wind→beat→西门」单线 + 缺印负向走。
10. **`--only=s1` / `--only=s1,s2` 第二轮未单独重跑**（第一轮跑过 S1 全段；全链路已覆盖 S1/S2；第二轮 `--only=s2`、`--only=s3`、`--only=regress`、`--only=h3h1b` 均 PASS；`--only=h2` 未单独跑，包含在 regress 里）。`--only=s1` 单独跑会以 S2 开始页收尾，属预期。
11. **真机/网络**：全部 loopback；未测真实网络/时延、未测 600s 长时（单局 3:20 已覆盖 S3 无超时；`timeLimitSec=Infinity` 的 700s 单测由 core-runtime 覆盖，本单测未重做 700s）。
12. 其余 §3.7 #1–14、#16 的 Node 单测全部覆盖；#4 用改 fixture、#5 用假 TTS。

## 7. 复现提示

```powershell
# 1) 确认 8010 在跑（lead 的 server，勿关）
Invoke-WebRequest -Uri 'http://127.0.0.1:8010/' -UseBasicParsing | Select-Object StatusCode

# 2) 静态 + 单测
cd AI-TY-3act
& $node tools/check_scene3.mjs
& $node --test tests/listening.test.js
& $node --test tests/session-regression.test.js

# 3) e2e（第二轮：全链路约 4.8 分钟；--only=s3 约 4 分钟；--only=regress 约 3.5 分钟）
& $node tools/e2e_3act.mjs
& $node tools/e2e_3act.mjs --only=s3
& $node tools/e2e_3act.mjs --only=regress

# 任何失败：脚本会把 FAILED.png、最近事件、listening/voice/session 状态打印出来；
# --keep-open 可保留 Edge 与临时 profile 现场；默认 finally 里关闭 self-spawn Edge 并删 profile。
```

**最终状态（第二轮）：通过（0 失败）。** 第一轮上报的 H1/H2/H3/M1 已由 lead 修复并由本轮单测 + e2e 回归锁定；bug-reviewer 指出的 e2e H1a 旧事件匹配问题已修。上线前只剩「人工听感 / 真实读屏 / 无 teleport 全程走位 / 浏览器真 TTS」这类非自动化项（§6），以及 §5.2 的 M2 类语音队列体感观察。
