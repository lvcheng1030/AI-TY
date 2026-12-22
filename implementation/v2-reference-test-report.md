# 参考修订 v2 · 三关 e2e 适配与回归报告（test-engineer）

- 日期：2026-12-22 14:46–15:10（UTC+8）
- 工作树：`AI-TY-story-v2/`（最新 main `965d978` tarball 解出 + 参考修订 v2 修改；**非旧 merge3act**）
- 服务器：`http://127.0.0.1:8011/` 服务 `AI-TY-story-v2`（已用 `content/lines.csv` SHA-256 与磁盘比对一致：`41D35355…D7C0`）
- 结论：**全部通过，0 失败；未发现产品 bug。** 只改 `AI-TY-story-v2/tools/e2e_3act.mjs`（v2 断言适配）并新增本报告；**未改 src / content / assets / package.json / tests**。
- 环境：Windows 11，Node v24.22.3，Edge 159.0.4402.72（`--headless=new` + 独立临时 profile + 9335 + `--mute-audio --autoplay-policy=no-user-gesture-required --disable-gpu`，1280×900）。本机无 npm：用随附 pnpm 执行 package.json 同名 `test` 脚本。`TEMP`/`TMP` 指向 `artifacts/tmp`（避免 mkdtemp EPERM），日志/截图均在其中。

## 1. 实跑结果（v2 树）

| 命令 | 结果 |
|---|---|
| `pnpm test`（=package.json `test`，12 文件） | **105/105 pass，exit 0**（0.54s） |
| `node tools/check_scene3.mjs` | **185/185 ALL PASS** |
| `node tools/e2e_3act.mjs --only=s3 --base=http://127.0.0.1:8011/` | **187 项 / 0 失败 / 238.4s / 7 截图** |
| `node tools/e2e_3act.mjs --only=s1,s2 --s2-hold --base=http://127.0.0.1:8011/` | **101 项 / 0 失败 / 90.0s / 4 截图** |
| `node tools/e2e_3act.mjs --only=regress --base=http://127.0.0.1:8011/` | **145 项 / 0 失败 / 226.4s / 3 截图** |
| 全链路 `node tools/e2e_3act.mjs --base=http://127.0.0.1:8011/` | **270 项 / 0 失败 / 281.9s / 10 截图** |

- 预载：**S3 75/75、S1 40/40、S2 50/50**（`expectedVoiceIds` 动态加入 `westGate.goLine` → S3 从 74→75）；missing 0 / missingIds []；materials 14/14；AudioContext ready。
- 错误：console error 0、Runtime exception 0、HTTP≥400 0、Log error 0、非取消 loadingFailed 0。console warning：s3 2 条、s12 2 条、regress 3 条（全是各页首次 boot 的 `[T5] 尚未注入 AudioContext…` 预期项）。
- 日志/截图（`artifacts/tmp/`，未入库）：`v2-e2e-s3b-145406.log`（shots `e2e-shots/v2-s3b-145406/`）、`v2-e2e-s12-145831.log`（`v2-s12-145831/`）、`v2-e2e-regress-150023.log`（`v2-regress-150023/`）、`v2-e2e-full-150433.log`（`v2-full-150433/`）。
- **注意 base**：`e2e_3act.mjs` 默认 base 仍是 `http://127.0.0.1:8010/`（旧 merge 树）。第一次没有加 `--base` 时打到了 8010：开场句是旧文案「旧资料里的人和事是虚构的…」，`S3 开场第 1 句 = story3.intro[0]` 等 2 项按预期失败——**不是 v2 失败**，加 `--base=http://127.0.0.1:8011/` 后 187/187 全过。v2 的 e2e 命令必须带 `--base=http://127.0.0.1:8011/`。

## 2. v2 断言适配（`tools/e2e_3act.mjs` 本轮改动）

1. **结果页 v2 的评分 hero**（v2 新布局）：`#t6-res-hero` 是评分 hero（`#t6-res-grade` 大字评级、`#t6-res-score` 分数、`#t6-res-hero-sub` 时间评价/新纪录），`#t6-res-stats` 里**不再有**「评级/得分」；前两关新增「时间评价」「本局天气」行；S3 的 hero 是 `is-stamp` 版（`听印` + `3/3` + 副题「三格听印集齐 · 最后一拍」）。`resultDom()` 增读 `heroHidden/heroClass/heroAria/grade/score/heroSub`。
   - S1：hero `S · 100`、aria「评级 S，100 分，新纪录，提前 16 秒到校」、hero 副题「🏆 新纪录 · 提前 16 秒到校」、stats 含「时间评价」「最佳成绩」「本局天气」（`用时 | 0:29 | 时间评价 | 提前 16 秒到校 | 完成任务 | 3 / 3 | … | 最佳成绩 | S · 100 分 | 本局天气 | 风夜 · 显像 5.5 米`）。
   - S2（`--s2-hold` 跑，见 §3）：hero `A · 89`、aria「评级 A，89 分，超时 7 秒」（因等 2.2s 留白，用时 0:52 → 超时 7 秒）；最佳仍为 S1 的 `S · 100`（`after.score >= before.score` 通过）。**默认全链路（不 hold，立即 Esc）**：hero `S · 100`、aria「评级 S，100 分，提前 37 秒读完」、时间评价「提前 37 秒读完」。
   - S3：hero `is-stamp`、`grade=听印`、`score=3/3`、aria「听印 3 / 3，三格听印集齐」、副题「三格听印集齐 · 最后一拍」；无评级/得分/最佳/时间评价。stats=`用时 | 3:21 | 听印 | 3 / 3 | 完成任务 | 5 / 5 | 敲杖次数 | 3 | 被提示次数 | 0 | 语音识别失败 | 0`。
   - H1a（0/3）：S3 hero 仍是 `is-stamp`、听印 0/3、`还差 3 格听印`；H1b（3/3 未完成）：hero `听印 3/3` 仍显示，`next` 隐藏。
   - H2（S1 2/3 未完成）：hero `C · 40`、aria「评级 C，40 分，提前 18 秒到校」、stats `用时 | 0:26 | 时间评价 | 提前 18 秒到校 | 完成任务 | 2 / 3 | 敲杖次数 | 0 | 被提示次数 | 1 | 语音识别失败 | 0 | 本局天气 | 雾夜 · 显像 3.4 米`（无最佳成绩行）。
2. **新 resultLine / summaryText**：`S1_LINE`（借阅人→**陈砚**）、`S2_LINE`（**书里的**便条）、`S3_LINE`（「**最后一页，写下了今晚听见的这一行。三格听印都满了；明天要交的《校园夜路》调查，可以交了。**」）——lead 已改常量；e2e 另加断言：S1/S2/S3/H2 的 `a11y` 结算 summary **以 resultLine 开头**（v2 `summaryText` 改成 `${resultLine(r)} 本局结束。…`），S3 a11y 还含新声明「**夜间入校为剧情设定**」，narrative 声明含「西门与西门外路口…不对应真实校门或校史事件」。
3. **`L_S3_WEST_GO`（满印/缺印/早 Esc）**：
   - 满印（S3 主流程终章）：`SPEAK` 顺序 `L_S3_WEST → L_TASK_BARRIER → L_S3_WEST_GO`；`SPEAK_STARTED` 顺序 `L_S3_WEST → L_TASK_BARRIER → L_S3_WEST_GO → L_S3_GREEN →(outro)`；`L_S3_WEST_GO` 恰好 started 1 次、ended 1 次后才 green。
   - 缺印：读西门后 `SPEAK` 只有 `L_S3_WEST → L_S3_WEST_MISSING → L_S3_MISS_BEAT`，**无 `L_S3_WEST_GO`**；6.5s 后仍无（且 west 仍 idle、未结算）。
   - H1b（三印后 0.9s Esc）：0.9s 时 `voice.speakingNow=true && current==='L_S3_WEST'`（新 L_S3_WEST 5.9s 仍 >0.9s）；`L_S3_WEST_GO` 已在 SPEAK 队列但 **0.9s 时尚未 started**；Esc 后结算页与 9s 内 **从未出现 `L_S3_WEST_GO` 的 `speak:started`**（`stopAll` 清队，无产品 bug）；9s 内无新 SPEAK_STARTED（除 `S_END`）、无 TASK_DONE、无 `write_last_page`/`L_S3_RECORD`。
4. **早敲点拍新行为（`L_S3_HINT_BEAT`）**：`phase==='fx'` 中真 Space → `SPEAK L_S3_HINT_BEAT`（新文案）、`phase` 仍 `fx`、无 `listen_beat`、不盖章；随后 `started` 顺序 `… → L_S3_HINT_BEAT → L_TASK_BEAT → L_S3_ALL_STAMPS`，等 `armed` 后真 Space 仍正常 3/3。主 S3 与 H3 beat 中心两处都断言；HINT 5.38s 不改变 fx 6.8s 时序。
5. **S2 `holdAfterMs`（2200ms）**：新增 `--s2-hold` 选项（默认不启用；默认仍 Enter→outro 立即 Esc）。`--only=s1,s2 --s2-hold` 时让 outro 自动翻到 `L_S2_OUT_07`（约 32s），量到 **`L_S2_OUT_07 ended → L_S2_OUT_08 started = 2202ms`**（设计 2200ms，旧的 480ms 翻页不成立），并断言当前字幕 = `outro[6].text`（「借阅条上的陈砚，就是我。…」）。
6. **时长/超时适配**：`L_S3_IN_01` 现 13.1s（waitEnded 18→25s；自动翻页实测 +0.54s，纯语音、0 按键）；`L_S3_MEIAN` 36.9s（H3 `waitEnded` 40→50s）；`L_TASK_ECHO` 10.6s / `L_TASK_WIND` 10.3s（waitEnded→20s）；`L_TASK_BEAT` 7.7s + `L_S3_ALL_STAMPS` 11.8s（waitEnded→40s）；`L_S3_HALL` 19.3s 仍过（19.3–19.6s 实测）；`L_SIGN_SLIP` 18.8s 仍过；`L_S3_WEST` 5.9s、`L_S3_WEST_GO` 5.7s、`L_S3_HINT_BEAT` 5.4s。
7. **其它 v2 文案**：S3 开场 a11y 不双读的检查改为新词「这个故事里的人和事」（旧词已不存在，被检文本换成 `story3.intro[0].text` 动态比对）；`assertStartPage` 旧「听满三格听印」仍能在 step0 找到（step2 tutorial 已改「听满回声、风、点拍三格听印；最后一页写什么，由你听完再定。」）——已通过。
8. 未改：开始页流程、S1 braille 答题、S2 真 E 摸牌/门禁 321、S3 echo/wind/缺印等主路径断言（v2 未动这些行为）。

## 3. 关键新断言实测摘录

- `--only=s3`：`S3 预载 loaded=75/75`；`S3 语音结束后约 0.48s 自动翻页（观测 0.54s）`；`L_S3_HALL 19.3s`；`缺印读西门：不得播 L_S3_WEST_GO` / `缺印 + 6.5s 仍无 L_S3_WEST_GO`；`早敲点拍 → SPEAK L_S3_HINT_BEAT 提示`（`["L_S3_MISS_BEAT","L_S3_ZONE_MEIAN","L_S3_MEIAN","L_S3_HINT_BEAT"]`）；`早敲提示 L_S3_HINT_BEAT 先于 L_TASK_BEAT`；`满印终章 SPEAK_STARTED 顺序 L_S3_WEST → L_S3_WEST_GO → L_S3_GREEN`；`L_S3_WEST_GO 恰好开始 1 次`、`ended 1 次后 green 才来`；S3 结算 hero `is-stamp` `听印 3/3`、resultLine 新文案、a11y 以 resultLine 开头 +「夜间入校为剧情设定」。
- `--only=s1,s2 --s2-hold`：S1 hero `S·100`、`提前 16 秒到校`、`最佳成绩 S · 100 分`、resultLine「…借阅人，陈砚。」、a11y 以 resultLine 开头；S2 `holdAfterMs` **2202ms**；S2 resultLine「…书里的便条…」、a11y 以其开头；S1→S2 真点击 `#t6-next` 通过；S1 预载 40/40、S2 50/50。
- `--only=regress`：H2 `2/3`、hero `C·40`、`提前 18 秒到校`、a11y 以 S1 到达句开头、next 可见→真点击进 S2；M1 `L_SIGN_SLIP 排队 6.0s 后开播`（5977ms）/ 播放 18.8s / 结算在开播后 19.2s；H3 echo 区边→spring 不算 read、wind/beat/west 区边→S_NO_SIGN、中心正常；H1b 0.9s 时 `L_S3_WEST` 仍在播、GO 尚未 started、Esc 后 9s 无 GO started、无终章/无 write_last_page/无 L_S3_RECORD、结算冻结 听印 3/3 · 完成 4/5。

## 4. 未覆盖 / 限制

1. 没有真人听感 / 真读屏器（无头 --mute-audio；只验 DOM / a11y-live / 事件 / voice 状态）。`readingRoom` 的「去 writing、story.isActive 不响、门开后 quiet」只由源码审阅与 `npm test` 单测覆盖——e2e **没有**监听 room 声事件做断言。
2. 新 UI 的 H 盲文对照表、盲文答题**答错分支**、触摸障碍物 `S_TOUCH_*` 反馈、盲文键盘 1/2/3 答题等仍只在 `npm test` 单测（105 项）里；e2e 走正确选项（correctIndex）与读牌路径。
3. 仍用 teleport 缩短走路（S1 有真 W 0.7s）；读牌/敲杖/E/数字/Enter/Esc/Alt 均为真 CDP 键盘；开始页/结算页按钮为真鼠标点击；无 teleport 全程走位未跑。
4. 只测 1280×900 无头 Edge 159；未测 Firefox/Safari/手机/窄屏/弱机降级；未测 perf 浮层。
5. 未覆盖 `--only=h2`/`--only=h3h1b` 单独重跑（已在 `--only=regress` 里合并跑）；`--only=s1` 单独未跑（`--only=s1,s2` 已含 S1）；`--only=s2` 单独未跑（`--s2-hold` 并入 s1,s2 跑）。
6. `--s2-hold` 使 S2 用时 0:52 → 评级 A · 89（超时 7 秒）；默认全链路不等待，S2 应仍是提前读完/S·100（见 §6 全链路结果）。
7. readingRoom quiet 的「门开后无新 room 声」未以事件计数断言；`story.isActive()` 不响也未单独测（只靠单测/源码）。
8. 仅验证 8011 的静态服务器；未验证其它部署路径。

## 5. 本轮改动文件

- `AI-TY-story-v2/tools/e2e_3act.mjs`：v2 适配（§2；含新增 `--s2-hold` 选项）——仅测试脚本。
- 本文件同时作为仓库 `implementation/v2-reference-test-report.md` 的详细版。
- 未改 `src/`、`content/`、`assets/`、`package.json`、`tests/`、README；未声称测试方改产品代码。

## 6. 全链路（all）实跑

`node tools/e2e_3act.mjs --base=http://127.0.0.1:8011/`（默认 all，不带 `--only`、不带 `--s2-hold`）：

- **270 项通过 / 0 失败 / 281.9s / 10 张截图 / PASS**；`v2-e2e-full-150433.log`、`e2e-shots/v2-full-150433/`。
- 全链：`/` 开始页 → S1（braille 答题→bypass→reach→3/3、hero S·100、`提前 16 秒到校`、下一关）→ 真点击进 S2 → 真 E 摸牌→门禁 321→outro 立即 Esc→1/1、hero S·100、`提前 37 秒读完`、`书里的便条` → 真点击进 S3 → 三听点/缺印/早敲提示/满印 WEST→WEST_GO→GREEN→outro→record→5/5、S3 hero 听印 3/3 → again → H1a（fx 中 Esc→9s 无新 TASK_DONE/无 L_TASK_ECHO/结算页不变）。
- 预载：S1 40/40、S2 50/50、S3 75/75（missing 0），materials 各 14/14；console error 0、Runtime exception 0、HTTP≥400 0、Log error 0、loadingFailed 0；warning 3 条（3×T5 boot）。
- 关键 v2 断言在此次全链路中同样全过：缺印无 `L_S3_WEST_GO`；早敲 `L_S3_HINT_BEAT`；满印 `L_S3_WEST → L_TASK_BARRIER → L_S3_WEST_GO → L_S3_GREEN`，GO 恰好 1 次；S3 a11y summary 以新 resultLine 开头 +「夜间入校为剧情设定」；H1a 冻结 0/3、0/5。
- 备注：仓库内 `AI-TY-story-v2/implementation/v2-reference-test-report.md` 是 lead 汇总版（同数字），本轮已同步把「全链路 270 项」补进该文件（及 §4 未覆盖项）。本文件是测试方详细版（根目录 `implementation/`）。
