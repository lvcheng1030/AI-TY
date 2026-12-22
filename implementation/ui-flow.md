# 界面流程实现报告（task-12）

- 日期：2026-12-22
- 改动文件：`AI-TY-3act/src/ui/screens.js`（唯一源码改动）、`implementation/ui-flow.md`（本报告）
- 未改动：content、story.js、listening.js、main.js、voice.js 等其它源码

一句话：三关入口、下一关导航、S3 不计分结算、读屏播报与键盘守卫已落到 `screens.js`；依赖的 `story.hasStoryFor` / `story.isActive` 与 `listening.getStampProgress` 已由 core-runtime 落地并在无头 Edge 中联调通过。

## 1. 逐项改动（对应 task-12 ①–⑧）

### ① 开始页（模板 / CSS / `enterStart`）

- 首屏 `.t6-lead` 明写主角身份：`屏幕一直是黑的。这不是故障 —— 你是一名视障学生，靠耳朵、一根手杖和脚下的盲道走校园。`
- 三关说明（step 0 列表，替换旧「整局大约一分钟」）：
  `第一关《夜路》从宿舍走到教学楼，取 321 号借阅条；第二关《最后一页》进盲文阅览室，摸盲文牌、解门禁、听磁带；第三关《最后一拍》到四牌楼，听满三格听印，写下最后一页。`
  并说明「三关可以顺着走，也可以用页面下方的三个链接直达任意一关」。
- step 1 标题改为「走路 · 敲杖 · 读牌 · 互动 · 说话」，新增两条教学：
  - 读牌：走近告示牌（约 4 米内），按 `4`、点右下角面板里的「读牌」，或按住 `T` 说「帮我读一下前方告示牌」。
  - 互动：盲文阅览室里，走近盲文牌或门禁按 `E` 摸牌、输入三位密码；再按 `E` 或 `Esc` 收回手。
- 三个直达链接（位置仍在开始页底部，始终可见）：
  - `#t6-level-1` `href="./"` → 「第一关 · 夜路」
  - `#t6-level-2` `href="?scene=scene2"` → 「第二关 · 最后一页」
  - `#t6-level-3` `href="?scene=scene3"` → 「第三关 · 最后一拍」
- 虚构/路线压缩声明：`#t6-start-note` 显示 `FICTION_NOTE`（`本关人物、旧资料、磁带与事故均为虚构；校史与校园信息参考公开资料；路线为压缩设计，非实景测绘。`），与 S3 结算的 DOM 声明、`summaryText` 共用同一常量。
- `enterStart` 首次 announce 改为包含视障学生身份、读牌（4）、互动（E）与「三关链接直达」提示。
- 布局实测：1280×900 / 1024×600 / 390×844 下 `scrollHeight === innerHeight`（无新增溢出）；844×390 横屏的旧问题未动。

### ② 结算页「下一关」

- 模板：`<button type="button" id="t6-next" class="t6-primary" hidden>下一关</button>`（排在 again/home 之前）；`S.els.nextBtn` 接线。
- 点击：读 `dataset.href`，`location.href = href` 整页跳转（新场景重新 fetch / 解锁音频 / 重置 session、tasks、listening、story）。
- `updateNextButton(r)`（`enterResult` 中调用）：**仅 `r.completed` 时显示**。
  - `dorm_to_teach` → `?scene=scene2`，文案「下一关 · 最后一页」
  - `braille_reading_room` → `?scene=scene3`，文案「下一关 · 最后一拍」
  - `sipailou_last_beat` / 未知场景 / 未完成 → `hidden = true`、清掉 `dataset.href`
- 焦点：有下一关时聚焦 `#t6-next`；否则仍聚焦 `#t6-again`。
- 实测：S1 结果 `nextHref==='?scene=scene2'`、点击后 URL `?scene=scene2` 且场景为 `braille_reading_room`；S2 结果 `nextHref==='?scene=scene3'`、点击后场景 `sipailou_last_beat`；S2 未完成时 `nextHidden===true`；S3 始终隐藏。

### ③ S3 不计分 / 不写 best / 听印 / 三关 resultLine

- 新增 `isLastBeat()`：`scene.getCurrent().id === 'sipailou_last_beat'`。
- `fillResult(r)`：
  - S3 分支**不调用 `computeGrade`、不调用 `readBest` / `writeBest`**，不显示「评级」「最佳成绩」；
  - 行改为 `用时 / 听印 / 完成任务 / 敲杖次数 / 被提示次数 / 语音识别失败`，听印取 `stampProgress()`（`listening.getStampProgress()` 的 `done`/`total`，格式 `x / 3`）；
  - 显示 `#t6-res-note`（`FICTION_NOTE`）；非 S3 保持原行（含评级、最佳成绩），隐藏 `#t6-res-note`。
  - 非 S3 的写 best 逻辑原样保留（只在 `r.completed` 且刷新分数时写 `blindbox.best.v1`）。
- `summaryText(r)`：S3 走单独一句——`本局结束。用时 …，听印 N 个，共 3 个，完成任务 …，敲杖 …，被提示 …，语音识别失败 …。` + `FICTION_NOTE`；**不含评级/得分/最佳**。`done`/`total` 与 `fillResult` 同用 `stampProgress()`，声明与 DOM 同一 `FICTION_NOTE`，保证「同步」。
- `resultLine(r)` 三关定稿：
  - S1：`你到了教学楼。值班室没有人，窗台上压着 321 号借阅条：借阅人，陈老师。`
  - S2：`磁带停了。最后一页还空着；背面的便条，指向四牌楼。`
  - S3：`最后一页写完了。三格听印都满了；明天要交的《校园夜路》，可以交了。`
  - 未完成仍为：`这一局在这里结束。没走完也没关系 —— 换一局再来。`
- 实测：S3 未完成（1/5，0/3）与完成（5/5，3/3）两条路径：`#t6-res-stats` 含「听印 N / 3」、不含「评级 / 最佳成绩 / 得分」；`#t6-res-note` 可见；`#t6-next` 隐藏；`a11y-live` 的 summary 含听印与声明；`blindbox.best.v1` 在 S3 结算前后保持 S1 写入的原值不变。

### ④ `speakIntro` 跳过 + `enterGame` 读屏提示

- `import * as story from './story.js'`；`speakIntro()` 的跳过条件改为 `cur && story.hasStoryFor(cur.id)`（三关全部跳过；旧 `L_INTRO_01..03` 只留作遗留数据）。无剧情场景行为不变。
- `enterGame` 末尾不再无条件 announce。新函数 `announceGameStart(hasStory)`：
  - 无剧情场景：立即播报原「游戏开始…」（并补上 4 读牌 / E 互动一句）；
  - 有剧情场景：**不立即播**，先让 `story` 的开场（有预录人声；无音频时 story 会自己 `a11y.announce` 全文）走完；每 500ms 观察 `story.isActive()`，等它结束后把「游戏开始 + 场景 + 操作」补进 `aria-live`。
    - 刚 `emit(SESSION_START)` 后 story 是在 `setTimeout 0` 之后才 `play` 的，所以有 2.5s 宽限（200ms 轮询）：若 2.5s 内一直没看到 active（例如剧情 fetch 失败），也会补播，避免读屏用户完全没有提示。
    - 用 `after()` 计时器，切屏时会被 `clearTimers()` 统一清掉（`check` 里也校验 `S.screen === 'game'`）。
- 实测（S1，音频就绪）：story active 时 `a11y-live` 仍为上一屏「校准完成…」且不含「游戏开始」；用合成 `window.dispatchEvent(Escape)` / 真 Esc 跳过剧情后约 0.5s 内 `a11y-live` 变为「游戏开始。场景：宿舍 → 教学楼。…走近告示牌按 4 读牌；盲文牌和门禁按 E 互动。」。
- 实测（S3，无音频直入）：story 每句走 story 的 a11y 兜底；Esc 后同样补播游戏开始提示。

### ⑤ `TASK_DONE` 的 S3 读屏「听印 N / 3」

- `TASK_DONE` handler 保留 `S.stats.tasksDone += 1` 与 `updateStatus()`；S1/S2（以及隐藏关等非 S3）仍播 `任务完成 N / M`，不改。
- S3：用 `scene.getCurrent().json.listening.stamps[].taskId` 判是否为听印任务（`listen_echo` / `listen_wind` / `listen_beat`）：
  - 是 → `announce('听印 ' + done + ' / ' + total)`（取 `listening.getStampProgress()`；core-runtime 的 `grant()` 先 `got=true` 再 emit，所以读到的是新值）；
  - 否（`bypass_barrier` / `write_last_page`）→ 静默（它们各自有人声 `L_TASK_BARRIER` / `L_S3_RECORD`），不再出现「任务完成 N / 5」。
- 实测（真实 `INTENT read_sign` + `CANE_REQUEST` 流程走三听点）：`a11y-live` 依次变为「听印 1 / 3」「听印 2 / 3」「听印 3 / 3」，`S.stats.tasksDone` 1→2→3，`getStampProgress()` done 同步 1→2→3；另手动 emit 非听印 `TASK_DONE(bypass_barrier)` 后 `a11y-live` 文本不变。
- `stampProgress()` 是带兜底的读取：`listening.getStampProgress()` 缺失/抛错时退回 `{done:0, total: scene.listening.stamps.length}`，不让结算页因读数失败整体不显示。

### ⑥ 键盘 bug（§8.1 / §8.2 / §8.4）

- `onGlobalKeyDown` 顶部依次：`e.defaultPrevented` → `e.altKey || e.ctrlKey || e.metaKey || e.isComposing` → `story.isActive()` → `isEditable(e.target)` → `S.screen !== 'game'` → `e.repeat`。
- 数字指令改为按物理键：`e.code === 'Digit1..4' || 'Numpad1..4'`（`e.code` 为空时回退 `e.key`；`Shift+数字` 不触发）；Esc 仍看 `e.key === 'Escape'`。
- `installKeyGate`：keydown/keyup 同一 handler 的 `stopPropagation()` 改为 `stopImmediatePropagation()`（注释同步改）。
- 实测（无头 Edge 真键盘）：开始页按 W 0.9s 位置 (0,0)→(0,0)；游戏内 `Alt+Digit1` 只切换字幕复选框（true→再按→false），位置/朝向不变、`intent` 事件为 []、`player.getInput()` 无移动；普通 `Digit1` 正常产生 `move_forward`；剧情中 `window.dispatchEvent(Escape)` 后 `screen==='game'`、`session.isRunning()===true`。

### ⑦ `enterResult` 的 `safeStopAll`

- `enterResult` 开头（`fillResult` 之前）调用 `safeStopAll()`，停掉可能残留的上一句，再 `fillResult` → `updateNextButton` → `announce(summaryText)` → 聚焦 → `safeSpeak('S_END')`。
- 已实测正常结算/合成 `showResult` 不报错；`S_END` 仍会发起。

### ⑧ 元素 id

- 保留：`t6-ear-left/right`、`t6-ear-answer`、`t6-ear-msg`、`t6-start-btn`、`t6-step-prev/next/dots`、`t6-cal-*`、`t6-panel-toggle/body`、`t6-cmds`、`t6-talk`、`t6-type-form/input`、`t6-end`、`t6-res-line/stats`、`t6-again`、`t6-home`、`t6-level-1/2` 及 story/braille 等其它模块的 id。
- 新增：`t6-level-3`、`t6-next`、`t6-res-note`、`t6-start-note`。
- 顺带在 `debugState()` 增加了 `lastBeat` 与 `stamps`（给 e2e/排障用；原有字段不变）。

## 2. 依赖 core-runtime / 其它模块的接口（均已落地）

| 接口 | 用途 | 现状 |
|---|---|---|
| `story.hasStoryFor(sceneId)` | `speakIntro` 跳过、`enterGame` announce 延后判定 | 已在 `src/ui/story.js`，三关 true |
| `story.isActive()` | 键盘守卫、announce 延后轮询 | 已在 `src/ui/story.js` |
| `listening.getStampProgress()` → `{done,total,ids,missing}` | S3 `TASK_DONE` 播报、`fillResult` 听印行、`summaryText`、`debugState` | 已在 `src/game/listening.js`；`SESSION_END` 后仍可读（不清 `st`） |
| `listening.init()` + `main` 接线 | 让 `getStampProgress()` 有 `st`（否则 `total` 为 0） | core-runtime 已在 `main.js`：`braille.init()` 后、`responder.init()` 前 `listening.init()`，boot 顺序 `a11y.init → story.init → screens.init` |
| `scene.getCurrent().json.listening.stamps[].taskId` | S3 判断 TASK_DONE 是否听印 | content/scene3.json 已落盘 |
| `EVENTS.TASK_DONE` 的 `{taskId}` 载荷；`grant` 先 `got=true` 再 emit | 听印报数 | listening.js / tasks.js / braille.js 已按此发出 |
| `EVENTS.SESSION_START` → story `setTimeout 0` play | announce 延后时序 | 现状；`story` 在 `screens.init` 前 init |
| `voice.stopAll()` | `enterResult` 的 `safeStopAll` | 既有 API |

## 3. 验证记录

- `node --check src/ui/screens.js` → OK（全部改动后重跑仍 OK）。
- 无头 Edge 159 + CDP 真键盘 + `http://127.0.0.1:8803`（本机 `tools/test_serve.py` 临时实例），全程 console/runtime 错误为 0。测试脚本放在系统临时目录，未提交。
- 已覆盖：
  1. 开始页：视障学生文案、三关说明、3 链接 href/文案、`#t6-start-note` 声明、读牌/E 教学均渲染；1280×900 / 1024×600 / 390×844 无溢出。
  2. 开始页 W 闸门、`Alt+Digit1` 不移动、普通 `Digit1` 生效、剧情中合成 Esc 不结算。
  3. S1：真流程（下一步→耳机→校准→story）→ 合成 Esc 跳剧情 → 延后 announce；`showResult` 出评级/最佳/下一关，点击下一关→ `?scene=scene2`。
  4. S2：完成结算有评级/最佳/下一关 → 点击 → `?scene=scene3`；未完成时下一关隐藏。
  5. S3：真实 `INTENT`/`CANE_REQUEST` 走完 echo→wind→beat（`listening.debug()` 三印 `got`，`TASK_DONE` 仅 listen_* 三次），`a11y-live` 依次「听印 1 / 3」「2 / 3」「3 / 3」；结算行「听印 3 / 3」、无评级/最佳/得分、`next` 隐藏、`res-note` 可见、summary 同步含声明；`blindbox.best.v1` 未被改写。
  6. S3 未完成路径：`听印 0 / 3`、`resultLine` 用原句、无评级、next 隐藏、声明照常。

## 4. 未验证 / 风险

- **S3 5/5 完整终章**（西门门控 → outro → `record_click` → `L_S3_RECORD` → 自动结算）我没有整段跑；我只用真实听点事件跑满 3/3 并用 `showResult` 带 `completed:true, 5/5` 验证了完成态结算。终章整段留给 lead 的 e2e。
- **真实读屏器**未听（只检查了 `#a11y-live` 内容与 `a11y.focusOn/focus()` 的 activeElement）；aria-live 在 NVDA/VoiceOver 下的实际节奏需人工确认。
- 延后的「游戏开始」announce：剧情结束时立即补播；若之后马上有 `SURFACE_CHANGED` 等读屏播报，可能盖掉这条提示（不影响可玩性）。若剧情 data 慢于 2.5s 才 play，理论上会先播提示再叠开场语音（story 数据在 boot 即预取，实际未观察到）。
- `e.code` 数字匹配依赖真实键位；若某辅助技术只发 `key` 不发 `code`，已回退到 `e.key`。
- `safeStopAll` 在结算瞬间会停掉任何仍在播的台词（audit 明确推荐；`S_END` 随后发起）。
- 结算页不持久化：在结算页手动刷新会回到开始页（既有设计，未改）。
- 844×390 横屏 / 390×844 下 `声音辅助` 面板与标题的旧重叠问题不在本任务范围，未处理。
