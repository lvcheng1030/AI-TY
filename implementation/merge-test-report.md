# 合并最新 main 后的三关回归报告（task-16）

- 负责人：test-engineer（task-16）
- 日期：2026-12-22 10:52–11:06（UTC+8）
- 工作树：`AI-TY-merge3act/`（branch `feat/three-act-story`，正在 merge `origin/main` = `8a6f338`，未提交/未 commit；**本轮未 commit / push / reset，未停 8010**）
- 服务器：`http://127.0.0.1:8010/` 服务于 `AI-TY-merge3act`（已用 `content/scene1.json` SHA-256 与磁盘比对一致）
- 结论：**全部通过，0 失败。未发现阻断性合并回归。** 只需修 e2e 的一处旧时序假设（S1 绕行/偏离，见 §3），已改 `tools/e2e_3act.mjs`；未改 `src/`、`content/`、`assets/`、`package.json`、`README`。

## 1. 合并后最终数字（本轮实跑）

| 命令 | 结果 |
|---|---|
| `node --test`（无参数，含 2 个浏览器页旧测试） | tests 107 / pass 105 / fail 2（`tests/intents.test.js`、`tests/world.test.js`：`document is not defined`——浏览器页测试，基线即不在 `npm test` 清单；非合并回归） |
| `pnpm test`（= package.json `test` 脚本，12 文件，含 braille-chart / braille-signs / touch / listening / session-regression） | **105/105 pass，exit 0**（约 0.51s） |
| `node tools/check_scene3.mjs` | **183/183 ALL PASS** |
| `node tools/e2e_3act.mjs --only=h2` | **55 项 / 0 失败 / 32.1s** |
| `node tools/e2e_3act.mjs --only=s1` | **55 项 / 0 失败 / 34.3s** |
| `node tools/e2e_3act.mjs --only=s3` | **170 项 / 0 失败 / 237.1s** |
| `node tools/e2e_3act.mjs`（全链路 S1→S2→S3→again→H1a） | **243 项 / 0 失败 / 279.7s / 10 张截图 / PASS** |

- 三关 voice 预载：**S1 40/40、S2 50/50、S3 74/74**（expectedVoiceIds 已含 `TOUCH_IDS` 7 条；missing 0 / missingIds []）；`content/lines.json` texts=114；materials 各 14/14、missing []；AudioContext ready/running。
- 全链路错误计数：console error 0、Runtime exception 0、HTTP≥400 0、Log error 0、非取消 loadingFailed 0；console warning 4 条（3× `[T5] 尚未注入 AudioContext…` 每页 boot 预期 + 1× `[T1] 声源位于听者正后方…`）。
- 环境：Windows 11，Node v24.22.3，Edge 159.0.4402.72，`--headless=new` + 独立临时 profile + 9335 + `--mute-audio --autoplay-policy=no-user-gesture-required --disable-gpu`，1280×900。本机 `npm` 不在 PATH，用随附 pnpm 执行 package.json 同名脚本（`npm test` 等价）。
- 日志/截图（OS 临时目录，未入库）：全链路 `.../ai-ty-merge-e2e-shots/fullb-110220/`（10 张）与 `.../ai-ty-merge-e2e-fullb-110220.log`；`--only=h2` → `h2-105352`；`--only=s3` → `s3-105441`；`--only=s1` → `s1-110141`。

## 2. 新 UI 下已跑通的三关覆盖（合并后）

- 开始页（3 步）：耳机检查在 step0（左耳→都听到了）→ 下一步×2 → 开始 → 校准×3 → 进入校园；三关链接 href/文案、虚构声明、视障学生文案仍通过。
- **S1**：真 W 走 0.86m；真 E 在 `sign_bikes` 打开 `#bs-braille-panel` → `window.__brailleSigns.getState()` 显示是 `sign_bikes`、3 个选项、`correctIndex=1` → 点击正确选项 → `read_bikes_sign` TASK_DONE → 面板 ~1s 后自动关 → 进度 1/3；回盲道完成 `bypass_bikes` → 2/3；等 `L_TASK_AVOID`(4.9s) 播完；到终点 `L_SIGN_SLIP` 18.9s / 结算在 started 后 19.3s → 3/3、评级/最佳、next → 真点击进 S2。
  - 合并后 `sign_guide/sign_bikes/sign_corner` 都是盲文点阵+3选1；读 `sign_bikes` 不再播 `L_SIGN_03`（`tasks.onIntent` 发 `SIGN_BRAILLE` 后 return），e2e 旧的 `L_SIGN_03` 断言已删除/改为面板断言（lead 已改）。
- **S2（旧流程）**：真 Esc 跳 intro → 预载 50/50 → 真 E 摸盲文牌（「百位是 3。」）→ E 收回 → 真 E 开门禁 → 真 3,2,1 → Enter → outro「咔哒。」→ 真 Esc → `braille_solved` 1/1 → 评级/最佳 → next → 真点击进 S3。全部通过（braille.js 的 E 捕获优先于新 touch）。
- **S3**：真语音自动推进（8.3s→+0.49s）、Alt+1..4 仍只切 4 项辅助显示且 0 intent、echo 语音中空格 queued→语音毕 fx→1/3、wind 空 28.3s→站定→2/3、缺印读西门 6.5s 不结算、beat 拍点早按无效→armed→3/3、终章、5/5、无评级/最佳、听印 3/3、声明、again 重置、H1a（fx 中 Esc→9s 无新 TASK_DONE/无 L_TASK_ECHO/结算页不变）——与合并前一致，全部通过。S3 读牌仍是真 E（touch → INTENT read_sign）。
- **回归专项**：`--only=h2`/`--only=regress` 的 H2（S1 不读 sign_bikes → 2/3、到达 resultLine、next 可进 S2）、M1（队列挤占 6.0s 后开播 / 18.9s / 19.3s 结算）、H3（echo 区边 `(0,-37)` 真 E 读 spring 不算 read；wind/beat/west 区边点面板「读牌」→ S_NO_SIGN；中心 zone+read 恢复）均通过（`--only=s3` 已含 H3/H1b/H1a；`--only=h2` 单跑 55 项 PASS）。
- **H3 面板读牌**：数字键 1–4 全局指令移除后，`tapNoSign` 用 `#t6-cmds button[data-cmd="帮我读一下前方告示牌"]` 的 `.click()`（等价语音读牌）→ 新 `SPEAK S_NO_SIGN`；不再用旧 Digit4。

## 3. 本轮修的唯一 e2e 旧假设（S1 绕行/偏离时序；**非产品 bug，不阻断**）

合并后 S1 读 `sign_bikes`（盲文题）**不再有 3.1s 的 `L_SIGN_03` 语音**，旧 e2e 的 S1 绕行步骤（读完牌后 `(0,-6)→(2,-6.5)→(0,-9)`）在首轮全链路里失败：`WAIT TIMEOUT 9000ms: speak:ended L_TASK_AVOID`。

- 实测事件序：`task:done read_bikes_sign` → `task:done bypass_bikes` → `speak:started L_TASK_AVOID` → `speak:started S_DEVIATION` → `assist S_DEVIATION` → `speak:ended S_DEVIATION`，之后 voice 空闲、`L_TASK_AVOID` 再没出现。
- 原因：读牌时站在 `sign_bikes` `(1.1,-5.6)`（离盲道中心 1.1m > 0.6m → `onTactile=false`，但 1.1 ≤ 1.5 → 不触发 deviation）→ avoid 相位已是 `near→off`；随后 teleport `(0,-6)` 回盲道即 `returned` → **`bypass_bikes` 提前完成**并起播 `L_TASK_AVOID`（priority 1）。旧 e2e 接着立刻 teleport `(2,-6.5)`（偏离 2m）→ 触发 `S_DEVIATION`（priority 2，urgent，按设计打断同级以下语音）→ `stopCurrent()` 不发 `SPEAK_ENDED`、且不会把被打断的 `L_TASK_AVOID` 重新入队 → `waitEnded('L_TASK_AVOID')` 超时。合并前有 `L_SIGN_03`(priority 2) 在前顶着，`S_DEVIATION` 排在它后面，恰好在 `L_TASK_AVOID` 之前播完，所以旧脚本没暴露。
- 修正（仅 `tools/e2e_3act.mjs`）：读完盲文题后直接 teleport `(0,-6)` → `waitDone('bypass_bikes')` → `waitEnded('L_TASK_AVOID')`（4.9s）→ voice idle → teleport `(-15,-23)` → `L_SIGN_SLIP`。不再在 `L_TASK_AVOID` 播放中 teleport 到 `(2,-6.5)`。S1 仍验证了 avoid 的 `near→off→returned`（读牌点即 off），`--only=s1` 55/55、全链路 243/243 通过。

**产品观察（不阻断，未改 src，供 lead 决定是否另开小 commit）**：
1. `S_DEVIATION`/`S_BLOCKED` 的 `URGENT`（priority 2）按设计会打断正在播的 priority 1 台词且 `stopCurrent()` 不发 `SPEAK_ENDED`；被它打断的 `L_TASK_AVOID` 不会重播。合并后 S1 读 braille 牌没有语音占位，玩家若「绕行完成后的 4.9s 内又立刻偏离盲道」会听不到「你绕过了自行车…」这句（旧版因 L_SIGN_03 挡在前面较少遇到）。属旧的优先级/队列设计，非合并新增逻辑；可考虑把 ASSIST 打断的台词重新入队，或对 `L_TASK_AVOID` 用更稳的播报顺序。**不阻断上线**。
2. `sign_bikes` 等三块主关卡牌走 `braille-signs` 后不再播原 `L_SIGN_03/L_SIGN_02/L_SIGN_01`（`tasks.onIntent` 盲文牌只发 `SIGN_BRAILLE` 并 return）——按上游设计；任何旧测试/文档里「读牌即念牌文」的假设需同步（e2e 已按新 UI 改；`check_scene3` 183/183 仍过）。
3. `node --test` 无参数时 2 个浏览器页测试（`intents.test.js`、`world.test.js`）报 `document is not defined`：与合并前相同、不在 `npm test` 清单，非回归。

## 4. 未覆盖 / 限制

1. **没有真人听感 / 真实读屏器**（--mute-audio 无头 Edge；只验 DOM/a11y-live/事件；未测 NVDA/VoiceOver）。
2. **长距离走路仍用 teleport 缩短**：仅 S1 真 W 0.7s；读牌 / 敲杖 / E / 数字 / Enter / Esc / Alt+数字 均是真 CDP 键盘，开始页/结算按钮是真鼠标点击；无 teleport 全程真实走位未跑。
3. **新 UI 只 e2e 覆盖了正确路径的盲文答题**：答错→提示→再选、25s 自动提示、H 键盲文对照表、触摸障碍物的 7 条 `S_TOUCH_*` 反馈、`braille-signs` 键盘 1/2/3 答题等只在 `npm test` 的 `braille-chart.test.js` / `braille-signs.test.js` / `touch.test.js` 单测里；e2e 没有按 H、没走答错路径、没测触摸障碍物。
4. **S2 负向未测**（错误密码/退格/Esc 关面板）；`--only=s1,s2` 未单跑（全链路已覆盖）；`--only=regress` 未在合并后单跑（其中 H2 用 `--only=h2` 跑过；H3/H1b/H1a 在 `--only=s3` 中覆盖）。
5. 只测 1280×900 无头 Edge 159；未测 Firefox/Safari/手机/窄屏；未测 perf 浮层 / 弱机降级 / video 页。
6. 合并树仍有未提交的 merge 状态（lead 的 staged 改动 + 我改的 `tools/e2e_3act.mjs` 未暂存）——**本轮没有 commit/push/reset**；提交由 lead 完成。
7. 未覆盖 `--only=regress` 的 H1b 部分在合并后单独重跑（但它在 `--only=s3` 的 170 项里通过，且全链路 243 项包含）。
8. 未测真实网络/长时（本轮单局 S3 约 3:20 / 全链路 279.7s；`timeLimitSec=Infinity` 由单测覆盖）。

## 5. 本轮写过的文件

- `AI-TY-merge3act/tools/e2e_3act.mjs`（仅修 S1 绕行/偏离时序；其余为 lead 先前的新 UI 适配）
- `implementation/merge-test-report.md`（本文件；另在 `AI-TY-merge3act/implementation/merge-test-report.md` 放同一副本，供 README/docs 的「仓库内」链接）
- 未改 `src/`、`content/`、`assets/`、`package.json`、`README`；未改 unit tests；未 commit/push/reset；8010 未动；自起 Edge / 临时 profile 均已关闭删除。
