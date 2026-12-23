# 参考修订 v3（现实向 B-lite）· 三关 e2e 适配与回归报告

- 日期：2026-12-23 12:45–13:06（UTC+8）
- 工作树：`AI-TY-story-v2/`（v3 现实向 B-lite 已落盘：lines 115→121、story321 7/17、story3 6/15、`L_S3_GREEN_AFTER` 等）
- 服务器：`http://127.0.0.1:8011/` 服务该树（`content/lines.csv` SHA-256 与磁盘比对一致）
- 结论：**全部通过，0 失败；未发现产品 bug。** 只改 `AI-TY-story-v2/tools/e2e_3act.mjs`（v3 断言适配）并新增本报告；**未改 src / content / assets / tests / check_scene3 / package.json**。
- 环境：Windows 11，Node v24.22.3，Edge 159.0.4402.72（`--headless=new` + 独立临时 profile + 9335 + `--mute-audio --autoplay-policy=no-user-gesture-required --disable-gpu`，1280×900）。`TEMP`/`TMP` 指向 `artifacts/tmp`；本机无 npm，用随附 pnpm 执行 package.json `test`。
- 必带参数：e2e 默认 base 仍是旧 8010，**所有 e2e 命令必须带 `--base=http://127.0.0.1:8011/`**。

## 1. 实跑结果

| 命令 | 结果 |
|---|---|
| `pnpm test`（=package.json `test`，12 文件） | **105/105 pass，exit 0** |
| `node tools/check_scene3.mjs` | **200/200 ALL PASS** |
| `node tools/e2e_3act.mjs --only=s3 --base=http://127.0.0.1:8011/` | **215 项 / 0 失败 / 238.5s / 7 截图** |
| `node tools/e2e_3act.mjs --only=s1,s2 --s2-hold --base=http://127.0.0.1:8011/` | **123 项 / 0 失败 / 91.0s / 4 截图** |
| `node tools/e2e_3act.mjs --only=regress --base=http://127.0.0.1:8011/` | **167 项 / 0 失败 / 223.7s / 3 截图** |
| 全链路 `node tools/e2e_3act.mjs --base=http://127.0.0.1:8011/` | **298 项 / 0 失败 / 282.1s / 10 截图** |

- 预载 voice：**S1 40/40、S2 53/53、S3 78/78**（missing 0、missingIds []；v3 新增 6 个 voice ID 已进入 expected）；materials 各 14/14；AudioContext ready。
- 错误：console error 0、Runtime exception 0、HTTP≥400 0、Log error 0、非取消 loadingFailed 0。console warning：s3 2 条、s12 2 条、regress 3 条（均为各页首次 boot 的 `[T5] 尚未注入 AudioContext…` 预期项）。
- 日志/截图（`artifacts/tmp/`，未入库）：`v3-e2e-s3-124832.log`（`e2e-shots/v3-s3-124832/`）、`v3-e2e-s12-125240.log`（`v3-s12-125240/`）、`v3-e2e-regress-125436.log`（`v3-regress-125436/`）、`v3-e2e-full-125839.log`（`v3-full-125839/`）。

## 2. 本轮 e2e 的 v3 适配（`tools/e2e_3act.mjs`）

1. **S3 resultLine 新文案**：`最后那张续页上，写下了今晚听见的这一行。三格听印都满了；明天要交的《校园夜路》调查，可以交了。`（`S3_LINE` 常量已换；`dom.line === S3_LINE`、a11y summary startsWith 均通过）。S1/S2 resultLine 未变。
2. **新声明（FICTION_NOTE v3）**：原「夜间入校为剧情设定」已删。改为断言 v3 口径：
   - `dom.noteText` / `dom.a11y` 含「**四牌楼与西门为真实地名**」「**旧资料室与西门外路口事故均为虚构**」；
   - 二者 **不含「夜间入校」**；
   - 开始页 `#t6-start-note` 同样含以上 v3 真实/虚构口径与「路线」；正文含「旧资料室」「续页」。
3. **story 句数 / 新行顺序（静态，assertStartPage 每次启动都跑）**：
   - `story1` **6 / 0**、`story321` **7 / 17**、`story3` **6 / 15**；
   - `story3.outro[0..1]` = **`L_S3_GREEN` → `L_S3_GREEN_AFTER`**；
   - story321：`10B` 紧跟 `10`、`11B` 紧跟 `11`、`13B` 紧跟 `13`；story3：`07B` 紧跟 `07`、`09B` 紧跟 `09`；
   - 6 个新 ID（`L_S2_OUT_10B/11B/13B`、`L_S3_OUT_07B/09B`、`L_S3_GREEN_AFTER`）都在 lines.json；`lines.json` 共 **121** 条。
4. **v3 文案断言（静态）**：`L_S3_HALL` / `L_S3_MEIAN` **不含「按空格」**；系统提示 `L_S3_HINT_ECHO` / `L_S3_HINT_BEAT` **仍含「按空格」**；`L_S2_OUT_11` 含「都看不见」；`L_S2_OUT_13` 不含「私人的托付」；`L_S3_OUT_05` 不含「不是秘密」；`L_S3_OUT_09` 不含「翻回正面」；`L_S3_OUT_11` 不含「空白磁带」；`L_S3_IN_01` 不含「夜间入校」；`L_S3_GREEN_AFTER` 含「电动车」；`L_S3_WEST_GO` 含「等了一个灯次」；`L_S2_OUT_09` 含「A 面到头」；`L_SIGN_SLIP` 含「旧借阅条」。
5. **`L_S3_GREEN_AFTER` 与「green 后立即 Esc 不误伤」**：
   - 终章 outro 出现时 `storyDebug`：**idx=0、total=15**（`L_S3_GREEN`，下一句为 `L_S3_GREEN_AFTER`）；Esc 前仍 idx 0。
   - 照旧在 `L_S3_GREEN` 开始后约 0.7s 内真 Esc（`shot`+250ms）→ **`L_S3_GREEN_AFTER` 从未 `speak:started`**（该次 started 末段 = `…L_S3_WEST_GO, L_S3_GREEN, L_S3_RECORD`）→ `write_last_page`、`L_S3_RECORD`、5/5 正常结算；9s/结果页断言不受影响。
6. **时长按 v3 实测调阈值/超时**：`L_S3_HALL` 18.24s（判定 17.8–22s，原 18–22）；H1a「since 后 ≥17.5s」；`L_S3_IN_01` 15.24s（`waitEnded` 30s，实测自动翻页 +0.50s）；`L_S3_MEIAN` 35.88s（H3 `waitEnded` 已 50s）；`L_SIGN_SLIP` 19.10s；`L_S3_WEST_GO` 7.63s（满印序列仍通过：`L_S3_WEST → L_TASK_BARRIER → L_S3_WEST_GO → L_S3_GREEN`；`storyOn` 45s 超时仍够）。H1b 0.9s 时 `L_S3_WEST` 仍在播（5.93s）不变。
7. **`--s2-hold` 复测**：`L_S2_OUT_07` 新文本（更长约 12.0s）下，`L_S2_OUT_07 ended → L_S2_OUT_08 started` 实测 **2207ms**（设计 2200ms；≥2000ms 断言通过）。等待窗口 60s 仍够（前 6 句 + 6×480ms ≈ 31.7s 才到 OUT_07）。因等 2.2s，S2 用时变长 → `评级 A · 89 分，超时 9 秒`（默认全链路立即 Esc 时正常计时）。
8. **其它**：`assertStartPage` 的三关链接/文案断言继续通过（step0 仍含「听满三格听印」；教程新句含「续页」）；S1 braille 答题、S2 摸牌/门禁 321、S3 echo/wind/缺印/早敲/西门终章/again/H1a、H2/H3/H1b 的 v2 断言全部沿用并通过；`L_S3_HALL`/`MEIAN` 文案变化不影响「读牌→听点」状态机断言（只认 lineId 与 duration）。

## 3. 关键 v3 证据（日志摘录）

- `--only=s3`：`v3 story1 句数 6 / 0`、`v3 story321 句数 7 / 17`、`v3 story3 句数 6 / 15`；`story3 outro[0..1] = L_S3_GREEN → L_S3_GREEN_AFTER`；`v3 六个新 voice ID 都在 lines.json`；`v3 lines.json 共 121 条`；`S3 预载 voice 78/78`；`L_S3_HALL 实际播放 18.2s`；`S3 语音结束后约 0.48s 自动翻页（观测 0.50s）`；`终章 outro 共 15 句、当前 idx=0`；`green 开始后立即 Esc → L_S3_GREEN_AFTER 未开始 — ["L_TASK_BARRIER","L_S3_WEST_GO","L_S3_GREEN","L_S3_RECORD"]`；S3 hero `is-stamp` 听印 3/3、resultLine 新文案、a11y 以新 resultLine 开头、v3 声明三断言、H1a 仍全过。
- `--only=s1,s2 --s2-hold`：`s1 预载 40/40`、`s2 预载 53/53`；`S2 holdAfterMs … = 2207ms`，当前句 = `outro[6]`（新 L_S2_OUT_07 文本「…馆里早销了账。你来了，就看看吧。」）；S1 hero S·100「提前 15 秒到校」；S2 hero A·89「超时 9 秒」；S2 resultLine 仍为「…书里的便条…」。
- `--only=regress`：M1 到达句排队 **5985ms** → `L_SIGN_SLIP` 19.1s → 结算 19.5s；H2 2/3 · hero C·40 · 提前 18 秒到校 · a11y 以 S1 到达句开头；H3 beat 中心早敲 `L_S3_HINT_BEAT`；H1b 0.9s 时 `L_S3_WEST` speaking、`L_S3_WEST_GO` 未 started、Esc 后 9s 无 GO started/无终章/无 write_last_page，结算冻结 听印 3/3 · 完成 4/5；S3 预载 78/78。

## 4. 未覆盖 / 限制

1. 没有真人听感 / 真读屏器（无头 --mute-audio；只验 DOM / a11y-live / 事件 / voice 状态）；`readingRoom` 静音（去 writing、story.isActive 不响、门开后 quiet）仍只由源码 + `npm test` 单测覆盖，**e2e 未做 room 声事件计数断言**。
2. v3 新加的整段剧情（`L_S2_OUT_10B/11B/13B`、`L_S3_OUT_07B/09B`、`L_S3_GREEN_AFTER`）只做了静态校验（story 句数/顺序/文本、lines 121 条）；e2e 在 S2 outro 与 S3 终章均立即 Esc，**没有逐句播完这些新加句**。`L_S3_GREEN_AFTER` 确认「不会被误播」，但未验证它播完后自动跳到 `L_S3_OUT_01` 的浏览器时序（由 story 通用自动翻页逻辑保证，单测/静态覆盖）。
3. H 盲文对照表、盲文答错分支、触摸障碍物 `S_TOUCH_*` 等只在 `npm test` 单测；e2e 仍走正确选项/读牌路径。
4. 仍用 teleport 缩路（S1 有真 W 0.7s）；读牌/敲杖/E/数字/Enter/Esc/Alt 均为真 CDP 键盘；开始页/结算页按钮真点击；无 teleport 全程走位未跑。
5. 只测 1280×900 无头 Edge 159；未测 Firefox/Safari/手机/窄屏；未测 perf 浮层。
6. 未单独重跑 `--only=h2` / `--only=h3h1b`（已含在 `--only=regress` 167 项里）；未单独跑 `--only=s1` / `--only=s2`（`--only=s1,s2 --s2-hold` 已含）。
7. `--only=s1,s2 --s2-hold` 时 S2 用时 ~0:54 → 评级 A·89（超时 9 秒）；默认全链路立即 Esc 才是 S2 的正常计时（见 §6）。

## 5. 本轮改动的文件

- `AI-TY-story-v2/tools/e2e_3act.mjs`：v3 适配（§2 全部；仅测试脚本，未改产品逻辑）。
- `implementation/v3-realism-test-report.md`（本文件，详细版）与 `AI-TY-story-v2/implementation/v3-realism-test-report.md`（同内容副本）。
- 未改 `src/`、`content/`、`assets/`、`tests/`、`tools/check_scene3.mjs`、`package.json`、README。

## 6. 全链路（all）实跑

`node tools/e2e_3act.mjs --base=http://127.0.0.1:8011/`（默认 all，不带 `--only`、不带 `--s2-hold`）：

- **298 项通过 / 0 失败 / 282.1s / 10 张截图 / PASS**；`v3-e2e-full-125839.log`、`e2e-shots/v3-full-125839/`。
- 全链：`/` 开始页（v3 静态检查）→ S1（braille 答题 → bypass → reach → 3/3、hero S·100、新纪录·提前 15 秒到校、`下一关`）→ 真点击进 S2 → 真 E 摸牌 → 门禁 321 → Enter → outro 立即 Esc → 1/1、hero S·100、`提前 37 秒读完` → 真点击进 S3 → 三听点 / 缺印 / 早敲 HINT_BEAT / 满印 WEST→WEST_GO→GREEN → Esc 于 GREEN（GREEN_AFTER 未开始）→ record → 5/5、S3 hero 听印 3/3、新 resultLine + v3 声明 → again → H1a（fx 中 Esc → 9s 无新 TASK_DONE / 无 L_TASK_ECHO / 结算页不变、0/3、0/5）。
- 预载：S1 40/40、S2 53/53、S3 78/78；materials 各 14/14；console error 0、Runtime exception 0、HTTP≥400 0、Log error 0、loadingFailed 0；warning 3 条（3×T5 boot，预期）。
- 关键 v3 断言在全链路同样全过：story 句数 6/17(7 intro)/15 + GREEN→GREEN_AFTER；`green 开始后立即 Esc → L_S3_GREEN_AFTER 未开始 — ["L_TASK_BARRIER","L_S3_WEST_GO","L_S3_GREEN","L_S3_RECORD"]`；S3 a11y 以新 resultLine 开头；v3 真实地名/虚构范围声明。
