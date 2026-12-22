# 《循声而至》三关实现前代码审计

- 审计对象：`AI-TY-3act/`（最新 main 的只读工作副本）
- 审计日期：2026-12-22 02:00–02:25（UTC+8）
- 方式：只读；逐文件读过 `src/main.js`、`src/ui/screens.js`、`src/ui/story.js`、`src/speech/voice.js`、`src/game/session.js`、`src/game/tasks.js`、`src/game/braille.js`、`src/game/responder.js`、`src/world/player.js`、`src/world/scene.js`、`src/audio/engine.js`、`src/audio/materials.js`、`src/world/readingRoom.js`、`src/core/contracts.js`、`content/*.json`、`content/lines.csv`、`schema.md`、`tools/e2e_smoke.mjs`、`tests/*`、`gamedev-review/{audio-ui,playtest,level-design}.md`；并用无头 Edge 159 实测了 Esc 与 Alt+1（见 §8）。
- **本文档只写方案，未改任何源码。** 行号以审计时磁盘上的文件为准。

> **审计期间发生的两件事（先看）**
> 1. `task-9` 的内容已落盘（02:00–02:03）：`content/scene3.json`、`story3.json`、新 `story1/321`、新 `scene1`、`lines.csv` 均已改成定稿。本文按**已落盘**的 content 核对过（附录 A）。
> 2. `src/ui/story.js` 在审计中被改了两版：01:57 的 408 行版 → **02:10 的 469 行版**（`pendingAdvance`/`voiceGuard`/`voiceDone`/`audioReady`/`hasStoryFor`/`voiceLineIds` 都已进来，基本就是 §4.3 的方案）。其余 `src/` 仍是 main 原样。**469 行版还剩 3 个点**（最要命的是一个新 bug：`audioReady===false` 时 story 不自动推进、空格也无效）——§4 按 469 行版行号给修法。
> 3. 基线：`npm test` 35/35 通过；`tests/world.test.js` 静态 38 个 `ok()`（浏览器页，未在 npm test 里）；新三关 80/107 条语音与 7 个新音效**均未生成**（§5）。→ 现在跑 S1：story 靠 `voiceGuard` 的按字数超时还能动，但会念「语音资源缺失」且字幕与 TTS 各走各的；`voice.js` 的 TTS fallback 补上事件后才顺（§5.1）。

---

## 0. 一页结论（先照这个顺序改）

| 序 | 做什么 | 为什么现在必须做 | 主要位置 |
|---|---|---|---|
| 1 | **修 `story.js`（469 行版）剩下的 3 个点**：`audioReady===false` 分支要把 `voiceDone/currentVoiceId` 复位（否则卡死）、超时支路 `stopCurrent()`、`voice.js` TTS 发事件 | 02:10 版已修「空格截断/自动推进/双读/导出」；但无 AudioContext 时会停在有声句上（空格也无效），缺 mp3 时 TTS 与字幕各走各的 | `src/ui/story.js`（§4.2） |
| 2 | **`session` 的 5 秒上限改成按音频时长**（`SPEAK_STARTED` 带 `durationMs`） | S1 `reach_teach.line = L_SIGN_SLIP`（72 字，约 15–17 秒）> 现在 `AUTO_END_MAX_MS=5000` → 台词放到一半就进结算 | `src/game/session.js:188–192`、`src/speech/voice.js:314`（§4.5） |
| 3 | **新建 `src/game/listening.js`**，`main` 接 `init()` / 每帧 `update(dt,p)` / 预载 | 三听点 + 西门门控；占位 `reach` 只能靠它发 `TASK_DONE` | 新文件 + `src/main.js`（§3、§7） |
| 4 | **`screens.js`**：第三关入口、结算下一关、S3 不计分/不写 best、`speakIntro` 跳过、`TASK_DONE` 改「听印 N/3」、resultLine/summary | 否则 S3 会报「评级 D·0 分」并写进全局最佳；旧 `L_INTRO_01..03` 会压着新剧情念 | `src/ui/screens.js`（§6） |
| 5 | **`voice.js` 文本兜底**：`content/lines.json` + `speechSynthesis` 读真文本 + 发 `SPEAK_STARTED/ENDED` | 现在缺 mp3 会念给玩家「语音资源缺失，请检查素材文件。」；且不发 ended | `src/speech/voice.js`、`tools/tts_build.py`（§5） |
| 6 | **预渲染补齐**：80 条新语音 + 7 个新 sfx；7 个新 sfx 进 `materials.MANIFEST` | 不入清单的 `createSource` 会退化成 220 Hz 合成嗡鸣 | `assets/voice/*`、`assets/sfx|amb/*`、`src/audio/materials.js:36–39`（§5.3） |
| 7 | **已知 bug**：Alt+1..4、剧情 Esc、隐藏关碰撞不刷新、按键闸门 `stopPropagation` | 都可复现；前两个直接破坏三关可玩性/无障碍 | `screens.js:864–881,1183–1204`、`main.js`、`story.js`（§8） |
| 8 | **`responder.js` 的 S3 方位 + `session.timeLimitSec` 对 S3 返回 Infinity** | `S_WHERE_AM_I` 在四牌楼会撒谎（「车流在右边」）；`duration[150,600]` 仍会在 600s 念 `S_TIMEOUT` | `src/game/responder.js:52–54`、`src/game/session.js:82–87`（§7/§8） |

**不做（避免过度设计）**：不改 `tasks.js` 的 reach/read/avoid 判定；不改 `schema.md` 冻结字段；不给 S3 做新按键/新任务类型/新面板/UI 计数；不直接 `session.end()`；不把 `read` 任务挂到听点牌；不给 S1 加 `read_slip`；不做听辨题/倒计时/真录音；隐藏关不加前置、不改触发。

---

## 1. 现有机制里必须先记住的 6 条硬事实

### 1.1 自动结算链（决定 S3 的一切写法）

```
TASK_DONE(taskId)
  → session.doneTaskIds.add(taskId)；tasksDone += 1
  → reaches = scene.tasks.filter(t => t.type === 'reach')
  → 只有 reaches.every(done) 才：
        pendingEndLine = reaches[reaches.length - 1].line || null
        autoEndAt = now() + AUTO_END_MAX_MS(5000)
SPEAK_STARTED(p.lineId === pendingEndLine) → autoEndAt = now() + 5000
SPEAK_ENDED(p.lineId === pendingEndLine)   → autoEndAt = now() + 400
每帧 PLAYER_MOVED → session.onTick() → if now >= autoEndAt → end() → SESSION_END → screens.showResult
```
（`src/game/session.js:119–131, 134–149, 159–165, 188–198`）

由此得到 5 条铁律：

1. **S3 的 4 个 reach 全是 `[999, 999]` 占位**，`tasks.js` 永远判不到；只能 `listening.js` 发 `TASK_DONE`。`bypass_barrier` 是 avoid，不参与自动结算。
2. **`write_last_page` 必须是 `tasks[]` 里最后一个 `reach`**，且要有 `line: "L_S3_RECORD"` → `pendingEndLine` 才是录音句。已落盘的 `scene3.json:57–63` 正是这个顺序（echo → wind → beat → write_last_page 最后）——**实现时不要重排**。
3. **`write_last_page` 的 `TASK_DONE` 只能等 outro 播完（或跳过）后发**：提前发 → 5 秒后自动结算，outro 被结算页掐断。三印完成时 `reaches` 还差 `write_last_page`，所以三印 `TASK_DONE` 不会触发结算（`reaches` 有 4 个）。
4. **`TASK_DONE` 要在对应的 `SPEAK` 之前发**（同 tick 内）；`SPEAK_STARTED` 才重置计时；`SPEAK_ENDED` 后 0.4 秒进结算。
5. **每发一次 `TASK_DONE`，`screens` 的 `S.stats.tasksDone` 就 +1，它不去重**（`screens.js:501–506`；`session` 自己会去重）。所以 listening 必须严格 once-guard，否则结算页/播报会数成 6/5。

> **额外坑（已确认）**：`SPEAK_STARTED` 把上限重置成 5000 ms。S1 的 `L_SIGN_SLIP` 是 72 个汉字（约 15–17 秒）→ 放到第 5 秒就被结算页切断。`session.js` 的 `AUTO_END_MAX_MS` 修法见 §4.5（`SPEAK_STARTED` 带 `durationMs`，`Math.max(5000, durationMs + 2000)`）。

### 1.2 读牌（`tasks.onIntent`）与 listening 的观察点

`src/game/tasks.js:189–209`：`INTENT{name:'read_sign'}` → `scene.nearestSign(lastPos, READ_RADIUS=4)` → **无论有没有对应 `read` 任务**都会 `emit(SPEAK, sign.line, priority 2)`；然后才遍历 `read` 任务。S3 的 8 块牌**没有** `read` 任务。

→ 对 `listening.js` 的含义：
- 读 `sign_hall / sign_pine / sign_meian / sign_west` 的**牌文播报已由 tasks 完成**，listening 不要再播一遍；
- listening 自己重算 `scene.nearestSign(player.getState(), 4)` 判断「读的是哪块牌」，不要从 `SPEAK` 猜；`INTENT` 只在 `execute` 时发出（`asr.js:222–235`），置信阈值无需重复判断；
- `tasks.onIntent` 用 `lastPos`（PLAYER_MOVED 的缓存）；listening 用 `player.getState()`，两者同帧一致，可接受。

### 1.3 voice：优先级 / 队列 / 两种"不再响"的大坑

- `PRIORITY = {NARRATION:0, HINT:1, URGENT:2}`（`voice.js:19–23`）；当前正在播时，低优先级会**排队**，同级不 `interrupt` 也排队；高优先级会 `stopCurrent()` 打断（`voice.js:217–244`）。
- 牌文是 **priority 2**（tasks 发）；任务完成句是 **priority 1**；listening 的 zone / hint / 完成句建议统一 `priority: 1`（用 `emit(EVENTS.SPEAK, {lineId, priority:1})` 即可，与 `tasks.complete` 一致）。
- `voice.stopCurrent()`（`voice.js:343–348`）**不发 `SPEAK_ENDED`**：被打断的句子不会给 story / session 任何 ended。所以：
  - **不要只靠 `SPEAK_ENDED` 判定"语音说完了"**；用 `voice.isSpeaking()` 轮询 + 20s 上限（§3.4）；
  - story 的自动推进必须有超时兜底（§4）；
  - `stopAll()` 也不发 ended（`voice.js:350–356`）。
- `voice.speak()` 在三级情况返回 `false`：排队、正在加载（`current` 为 pending token，`isSpeaking()` 为 true）、`!ctx`/缺文件走 fallback。**不要拿返回值当"已开始"**。
- `voice.preload()` 在 `!ctx` 时直接 `{loaded:[],missing:[]}`；`preload` 串行；`loadOne` 有 `loadingIds` 去重。`SPEAK_ENDED` 只在 `startBuffer` 的 `src.onended` 里、且 `current.source === src` 时发（`voice.js:298–304`）。
- 现在 `voice.fallbackTts()` 只念「语音资源缺失，请检查素材文件。」且**不发任何事件**（`voice.js:331–340`）——三条链（story 自动推进 / listening 的"语音毕"门 / session 的 pendingEndLine）都会因此卡住或只能等兜底（§5）。

### 1.4 键盘 / 事件时序（bug 的根）

- `screens.init()`（main `82`）先注册 `window` 的 **冒泡** `keydown`（`screens.js:493` → `onGlobalKeyDown` 864–881）；`story.init()`（main `87`）后注册 `window` 的**捕获** `keydown`（`story.js:68`，469 行版）。真实键盘事件：window 捕获先于 window 冒泡 → story 先吃 Esc，所以**真实按键下剧情 Esc 不会结算**（实测见 §8.2）；但 `window.dispatchEvent(new KeyboardEvent(...))` 目标是 window，两个监听按注册顺序跑（screens 先）→ 会结算。这是 audio-ui `P0-3` 与 playtest 结论不一致的原因。
- `player.js` 的 keydown 在 **window 冒泡**、`screens` 的按键闸门用 **window 捕获 + `stopPropagation()`**（`screens.js:1183–1204`）→ 同 target 的其他 window 监听不会被拦（audio-ui `P1-1`）：开始页按 W 仍会走。改 `stopImmediatePropagation()` 即可。
- `Alt+Digit1` 的 `e.key === '1'`：`screens.onGlobalKeyDown` 不检查 `altKey` → 既 `sendCommand('往前走')` 又切字幕（实测 §8.1）。`accessibility-layer.handleKeyDown`（233–251）只在命中后 `preventDefault`，无法撤销已发出的 intent。
- `player.js` 发 `PLAYER_MOVED {x,z,heading,surface,speed}`（199–202）；`CANE_REQUEST` 来自 `Space`（301–305）或 `F`（306–311）或 responder「看看前面」。`PLAYER_BLOCKED` 有 1.2s 冷却（158–171）；`CANE_PROBE` 的 `obstacleId` 可以是障碍物 id（如 `pine`）或牌 id（`probe.js:46–85`）。

### 1.5 场景/循环/关卡切换

- `main.loadScene()`（329–350）按 `?scene=` 通用映射 `./content/${q}.json` → **`?scene=scene3` 已天然可载入**；`scene.load()` 把整份 JSON 原样放在 `cur.json`（`scene.js:55–66`）→ `cur.json.listening` 可读。`listening` 不必改 `scene.js` / `schema.md`。
- `main` 循环（366–456）每帧：`player.update(dt)` → `audio.setListener` → `traffic.update` → `horror.update` → `braille.update` → `readingRoom.update` → `audio.updateFootsteps`。**`listening.update(dt,p)` 插在 `braille.update` 之后**即可，不用订阅 PLAYER_MOVED 做帧循环（事件仍用于读牌/敲杖/撞树）。
- `player.init()` 的 `inited` 守卫（241–244）只载一次 `collision.loadObstacles()`（250）。`horror.enter()` 直接 `scene.load(horrorScene)` + `player.teleport()`（`horror.js:216–261`）→ 障碍不换 → 隐藏关被场景 1 的 `bikes` 卡住（§8.3）。
- `screens.enterGame()`（720–754）：`safeStopAll` → `player.init()` → `player.teleport()` → `SESSION_START` → `speakIntro()` → `announce('游戏开始…')`。`speakIntro` 只对 scene1 放旧 `L_INTRO_01..03`、对 scene2 直接 return（763–785）——**现在三关都有自己的 story voice，旧旁白会和新剧情叠播**（§6.4）。
- `screens.show('game')` 在**已是 game 屏**时直接 return（`if (S.screen === name) return;` 174），所以「再来一局」走 `show('game')` 只在 result → game 时生效；「下一关」建议 `location.href` 整页重载。
- `braille.submitCode()`（334–363）：`story.playOutro(cur.id).then(() => emit(TASK_DONE braille_solved))` —— **这正是 S3 终章要复用的顺序**（先 outro，后 TASK_DONE）。
- `session.end()` 后 `screens.showResult`（`SESSION_END` 533–535）；`enterResult` 没有 `safeStopAll()`（早退时上句还在播——可顺手在 enterResult 开头补 `safeStopAll()`，非阻塞）。

### 1.6 已经落盘的数字（对照用）

- `scene3.json`：6 tiles / 21 obstacles / 8 emitters / 8 signs / **5 tasks** / `listening` 3 stamps + 1 hint + westGate；`duration [150,600]`。
- `listening` 的实际值（**不是** scene3-design 的初稿）：`echo.trigger.halfAngleDeg = 180`（等于不做朝向门）；`wind.trigger.holdMs = 1000`；三个 `retryAfterMs = 5000`；`sign_meian` 已挪到 `(-40,-57.0)`；`write_last_page` 末位且 `line: L_S3_RECORD`。
- 故事：`story1` 6 句 / `story321` 7+14 句 / `story3` 6+12 句，**全部** `{text, voice}`；`story3.outro[0]` 的 voice 是 `L_S3_GREEN`（不是 null！见 §3.5 的 `crossing_green` 契约）；`story3.intro[0]` 就是可听的虚构声明。
- `lines.csv` 107 行（unique 107）；**80 条新语音无 mp3**（旧 27 条有）；7 个新 sfx **全部没有文件**；`L_SIGN_SLIP` 72 字；`L_S3_HALL/PINE/MEIAN/WEST` = 84/111/138/60 字；S3 intro 133 字、outro 238 字。
- 内容引用校验：`scene1`、`story1/321/3` 的 voice id 全在 `lines.csv`；`scene3.listening` 里除了 `greenFx='crossing_green'`、`recordFx='record_click'`、`outro='sipailou_last_beat'` 三个**物料/场景 id 不是台词 id**，其余都在。

---

## 2. 改动总表（文件 / 函数 / 当前行号）

> 行号是审计时磁盘上的行号；`story.js` 是 **469 行版**（02:10），其余为 main 原版。`P0` = 不做就跑不通；`P1` = 该做，能显著降风险。

| 优先 | 文件 | 函数 / 位置（当前行号） | 改动（详见对应 §） |
|---|---|---|---|
| P0 | `src/game/listening.js` | **新建**，约 260–320 行 | 三听点 + 西门门控 + 占位 reach 的 `TASK_DONE`（§3） |
| P0 | `src/main.js` | imports 14–54；boot 82–114；loop 385–404；`preloadVoice` 302–321；`loadScene` 329–350 | `import listening`(及 `collision`)；`listening.init()` 于 `braille.init()` 后；`onTick` 加 `listening.update(dt,p)`；`preloadVoice` 加 listening/故事/where 的 id；`bus.on(SCENE_LOADED)` 同步 `collision.loadObstacles`（§7、§8.3） |
| P0 | `src/ui/story.js`（469 行版） | 52–56；214–235；275–336；338–392；446–469 | 只剩 3 点：`audioReady===false` 分支复位 `voiceDone/currentVoiceId`（**卡死 bug**）、guard 支路 `stopCurrent()`、配套 voice.js（§4.2） |
| P0 | `src/game/session.js` | 34–40；82–87；188–198 | `SPEAK_STARTED` 用 `durationMs` 算上限（救 `L_SIGN_SLIP`）；`timeLimitSec()` 对 S3 → `Infinity`（§4.5、§7） |
| P0 | `src/speech/voice.js` | 57–84；217–286；289–316；331–356 | text-aware TTS 兜底（读 `lines.json`）+ 发 STARTED/ENDED + `durationMs`；`stopCurrent` 取消 TTS（§5） |
| P0 | `src/ui/screens.js` | 28–39；266–303；501–506；720–785；864–881；887–995；1183–1204；1344–1348；1404–1407 | 第三关入口+声明；下一关；S3 不计分/不写 best；`speakIntro`/`enterGame` 跳过；TASK_DONE「听印 N/3」；resultLine/summary；键盘 bug（§6、§8） |
| P0 | `src/game/responder.js` | 16–19；46–54 | 加 `scene` 引用；`WHERE_AM_I` 在 S3 走 `S3_WHERE_*`（§7.2） |
| P0 | `src/audio/materials.js` | 36–39 | `MANIFEST`：amb 加 `spring_drip`；sfx 加 `hall_echo, pine_hollow, meian_beats, meian_last_beat, crossing_green, record_click`（§5.3） |
| P0 | `package.json`；`tests/listening.test.js`（新）；`tools/`（新） | `package.json:8–9` | 新单测文件要手动加入 `test`/`test:coverage` 两条串；`check_scene3`、`e2e_3act`（§9） |
| P1 | `tools/tts_build.py` | 44–46；148–223 | 同时写 `content/lines.json`（id→text，供 voice fallback）+ 缺 mp3 检查（§5.2） |
| P1 | `src/world/player.js` | 404–417 | 备选修法：`teleport()` 里 `collision.loadObstacles(scene.getCurrent()?.obstacles||[])`；**主修在 main 的 SCENE_LOADED**（§8.3） |
| P1 | `src/audio/materials.js` 的 `getSfxBuffer` | 302–304 | 新音效缺失时 `playSfx` 会落到 `clickBuf` 合成音：可接受，但要让 `check` 抓到 missing（§5.3） |
| P1 | `screens.enterResult` | 887–900 | 开头补 `safeStopAll()`（早退时上一句还在播） |
| P2 | `tasks.onIntent` | 189–195 | 无牌时补播 `S_NO_SIGN`（已有录音，playtest P4）；与三关主线无冲突 |
| P2 | `docs/` `credits.md` | — | 新音频「非现场/非历史录音」声明；不计分口径 | 

---

## 3. ①⑦ `listening.js` —— 最小完整设计

### 3.1 数据契约（**已落盘**，实现只读它，不另写常量）

`scene3.json:64–113` 的 `listening`：

```
stamps[3]:
  { id, taskId, signId, zone:{pos:[x,z],radius}, trigger:{...}, fx:{audio,ms,pos,gain},
    lines:{zone,done,retry}, retryAfterMs }
    echo : trigger {type:'cane_facing', target:[0,-54.25], halfAngleDeg:180}
    wind : trigger {type:'stand_still', holdMs:1000, forbidObstacle:'pine', forbidLine:'L_S3_DONT_KNOCK'}
    beat : trigger {type:'beat_answer', fxMs:6800, answerFx:'meian_last_beat'}
hints[1]: {id:'barrier', pos:[0,-17.5], radius:4.0, line:'L_S3_HINT_BARRIER'}
allDoneLine: 'L_S3_ALL_STAMPS'
westGate: { signId:'sign_west', taskId:'write_last_page', zone:{pos:[-49,-56], radius:4.5},
            zoneLine:'L_S3_ZONE_WEST', greenFx:'crossing_green', outro:'sipailou_last_beat',
            missingLine:'L_S3_WEST_MISSING', missing:{echo,wind,beat}, recordFx:'record_click',
            recordLine:'L_S3_RECORD' }
```

读取方式：`scene.getCurrent()?.json?.listening`。**没有 `listening` 的场景（S1/S2/隐藏关）一律不激活**。`listening` 是可选顶层扩展（与 `scene2.braille` 同法，`schema.md` 不动）。

实现约定（写进代码注释，免得后来人改坏）：
- `greenFx` / `recordFx` 是**音效名**，不是台词；`outro` 是场景 id，不是台词；`missing` 的 key 是 stamp.id，value 是台词。
- `echo.trigger.halfAngleDeg = 180` ⇒ 朝向门等价于关闭（`absBearingTo <= 180` 恒真）。实现仍走 `inCone`，**不要写死 35°**；以后把 JSON 改 60 就恢复「面向」语义，不用改代码。
- `trigger.fxMs` 与 `fx.ms` 都是 6800；取 `fx.ms`（`trigger.fxMs || fx.ms` 兜底）。
- 阈值不要写死：`holdMs=1000`、`retryAfterMs=5000` 都从 JSON 读；如果读到旧值（2500/12000）也不要紧（只是慢），但**当前 JSON 已是评审后的值**。

### 3.2 建议接口 / 状态

```js
// src/game/listening.js —— 建议导出
export function init()                    // 订阅 bus；幂等
export function update(dt, p)             // main 每帧调用；p = player.getState()（含 speed）
export function reset()                   // SESSION_START / SCENE_LOADED 时清状态（epoch++）
export function dispose()                 // 测试用：取消订阅、清状态
export function getStampProgress()        // {done,total,ids} —— 结算页/播报用；SESSION_END 后仍可读
export function voiceLineIds()            // 本关 listening 引用到的全部台词 id（给 main.preloadVoice）
export function debugState()              // window.__sipailou.debug()（e2e 断言）
// 纯函数（给单测）
export function inZone(p, zone)           // Math.hypot(...) <= zone.radius
export function isFacing(pos, heading, trigger) // 用 core/vec.js 的 inCone（180° 恒真）
export function missingStampIds(stamps, doneSet) // 按 stamps 顺序：['echo',...]
```

内部状态（`st` 每次 `reset()` 重建，**不要跨局保留**）：

```js
let cfg = null, sceneId = null, active = false, clock = 0, epoch = 0;
let st = null;
// st = {
//   stamps: [{ def, read:false, got:false, hold:0, voiceCapAt:0, hintAt:0,
//              phase:'idle'|'fx'|'armed'|'answer'|'done',   // armed 只用于 beat
//              fxEndsAt:0, answerEndsAt:0, queued:false, lastKnockAt:-Infinity }],
//   zoneSeen:Set, hintsSeen:Set, allDoneSpoken:false,
//   west: { phase:'idle'|'voice'|'green'|'outro'|'record'|'done', capAt:0, until:0,
//           zoneSeen:false, outroStarted:false }
// };
let liveFx = [];   // [{id, stopAt}] 需要用 audio.stopSource 收尾的空间声源
let offs = [];     // bus 退订
```

订阅（`init()` 一次）：`SESSION_START → reset`；`SCENE_LOADED → sync()+reset`；`INTENT`；`CANE_REQUEST`；`CANE_PROBE`；`PLAYER_BLOCKED`。`init()` 里先 `sync()`（此时可能 scene=null，没事；`SCENE_LOADED` 会再来一次）。

```js
function sync() {
  const cur = scene.getCurrent();
  cfg = (cur && cur.json && cur.json.listening) || null;
  sceneId = cur ? cur.id : null;
  active = !!cfg;
}
function reset() {
  epoch++; stopLiveFx(); clock = 0; st = null;
  if (!cfg) return;
  st = { stamps: (cfg.stamps || []).map(def => ({ def, read:false, got:false, hold:0,
          voiceCapAt:0, hintAt:0, phase:'idle', fxEndsAt:0, answerEndsAt:0,
          queued:false, lastKnockAt:-Infinity })),
        zoneSeen:new Set(), hintsSeen:new Set(), allDoneSpoken:false,
        west:{ phase:'idle', capAt:0, until:0, zoneSeen:false, outroStarted:false } };
}
```

> 不要订阅 `PLAYER_MOVED` 当帧循环：`update(dt,p)` 拿到的 `p` 就是 `player.getState()`（有 `speed`），单测可以手动喂 `dt/p`，时间完全确定（**不要用 `setTimeout` 做印章计时**——重开一局/隐藏关切图会残留）。

### 3.3 `update(dt,p)` 的骨架（可直接照着写）

```js
export function update(dt, p) {
  if (!inited || !active || !cfg || !p || !st) return;
  clock += dt;

  // 1) 还活着的 fx 声源到期就 stopSource（否则 engine.sources 只增不减）
  for (let i = liveFx.length - 1; i >= 0; i--) {
    if (clock >= liveFx[i].stopAt) { try { audio.stopSource(liveFx[i].id); } catch (_) {} liveFx.splice(i, 1); }
  }

  // 2) 剧情/outro 期间不弹 zone/提示；clock 继续走（fx 到期也要能收）
  if (story.isActive()) return;

  // 3) 一次性 barrier 教学提示
  for (const h of cfg.hints || []) {
    if (!st.hintsSeen.has(h.id) && Math.hypot(p.x - h.pos[0], p.z - h.pos[1]) <= h.radius) {
      st.hintsSeen.add(h.id); speak(h.line);
    }
  }

  // 4) 三听点
  for (const s of st.stamps) tickStamp(s, p, dt);

  // 5) 西门 zoneLine + 终章状态机
  const wg = cfg.westGate;
  if (wg) {
    if (!st.west.zoneSeen && inZone(p, wg.zone)) { st.west.zoneSeen = true; speak(wg.zoneLine); }
    tickWest(p);
  }
}
```

`tickStamp(s,p,dt)`（按这个顺序，别乱）：

```js
function tickStamp(s, p, dt) {
  if (s.got) return;
  const def = s.def, trig = def.trigger || {};
  const inz = inZone(p, def.zone || {});
  if (inz && !st.zoneSeen.has(def.id)) { st.zoneSeen.add(def.id); speak(def.lines && def.lines.zone); }

  // A) 正在放 fx / 等 answer：到点就盖章（beat 的 fx 到点只进 armed）
  if (s.phase === 'fx' || s.phase === 'answer') {
    if (clock < (s.phase === 'fx' ? s.fxEndsAt : s.answerEndsAt)) return;
    if (s.phase === 'fx' && trig.type === 'beat_answer') { s.phase = 'armed'; return; }
    s.phase = 'idle'; grant(s); return;
  }
  if (s.phase === 'armed' && !inz) s.phase = 'idle';   // 离开梅庵 → 重进自动重播拍点

  const idle = voiceIdle(s);          // = !voice.isSpeaking() || clock >= s.voiceCapAt

  // B) 语音还没播完时按的空格/敲杖 → 排队；语音一结束、人还在区内就起播
  if (s.queued) {
    if (!s.read || !inz) { s.queued = false; return; }
    if (idle) { s.queued = false; startFx(s); }
    return;
  }

  // C) 自动触发：wind 站定累计；beat 语音毕且仍在区内 → 自动放 3-2-1
  if (s.phase === 'idle') {
    if (trig.type === 'stand_still') {
      s.hold = (s.read && idle && inz && (p.speed || 0) < 0.05) ? s.hold + dt : 0;
      if (s.hold >= (Number(trig.holdMs) || 1000) / 1000) { s.hold = 0; startFx(s); return; }
    } else if (trig.type === 'beat_answer') {
      if (s.read && idle && inz) { startFx(s); return; }
    }
  }

  // D) 重试提示：语音闲下来以后才开始计时（否则长牌文一读完就立刻催），按 retryAfterMs 重复
  if (s.read && idle && inz) {
    if (!s.hintAt) s.hintAt = clock + retryMs(def);     // 第一次语音毕（或首次在区可操作）才起算
    else if (clock >= s.hintAt) { speak(def.lines && def.lines.retry); s.hintAt = clock + retryMs(def); }
  }
}
```

`voiceIdle(s)` 与 `onIntent` / `onCaneRequest`：

```js
const VOICE_CAP_S = 20;   // 设计里的“SPEAK_ENDED，20 s 兜底”
const VOICE_LINES = new Set();  // voiceLineIds() 的结果；或每次 emit 时查
const retryMs = (def) => (Number.isFinite(def && def.retryAfterMs) ? def.retryAfterMs : 5000) / 1000;
const speak = (lineId, priority = 1) => { if (lineId) emit(EVENTS.SPEAK, { lineId, priority }); };
function voiceIdle(s) { return !voice.isSpeaking() || clock >= s.voiceCapAt; }
export function inZone(p, zone) {
  if (!p || !zone || !Array.isArray(zone.pos)) return false;
  return Math.hypot(p.x - zone.pos[0], p.z - zone.pos[1]) <= zone.radius;
}
function stopLiveFx() { for (const x of liveFx.splice(0)) { try { audio.stopSource(x.id); } catch (_) {} } }
```

（`speak()` 用 `emit(SPEAK)` 而不是直接 `voice.speak`，与 `tasks.js` 同一接口，Node 单测才能只订阅事件；`VOICE_LINES` 这一段可省。）

```js
function onIntent(p) {                    // 只认 read_sign
  if (!active || !p || p.name !== INTENTS.READ_SIGN || story.isActive()) return;
  const pos = player.getState();
  const sign = scene.nearestSign(pos, 4);  // 与 tasks.js READ_RADIUS=4 一致
  if (!sign) return;
  if (cfg.westGate && sign.id === cfg.westGate.signId) { onWestRead(); return; }
  const s = st.stamps.find(x => x.def.signId === sign.id);
  if (!s || s.got) return;
  s.read = true; s.voiceCapAt = clock + VOICE_CAP_S;
  s.hintAt = 0;                            // 0 → 等语音闲下来后 tickStamp D 才起算 retryAfterMs
}

function onCaneRequest(payload) {
  if (!active || story.isActive()) return;
  const pos = player.getState();
  const heading = payload && Number.isFinite(payload.heading) ? payload.heading : pos.heading;
  for (const s of st.stamps) {
    if (s.got || !s.read || !inZone(pos, s.def.zone)) continue;
    const trig = s.def.trigger || {};
    if (trig.type === 'cane_facing') {
      if (s.phase !== 'idle') return;               // 正在放回声 → 再敲忽略
      if (!voiceIdle(s)) { s.queued = true; return; }   // 语音没完 → 排队，不丢输入
      if (!isFacing(pos, heading, trig)) {          // 180° 时恒真；若改 60°，这里失败要立刻提示
        speak(s.def.lines && s.def.lines.retry);
        s.hintAt = clock + retryMs(s.def);
        return;
      }
      startFx(s); return;
    }
    if (trig.type === 'beat_answer') {
      if (s.phase === 'armed') {                    // 拍完后的第一次敲杖 = 最后一拍
        s.phase = 'answer'; s.answerEndsAt = clock + 0.5;
        playFx(trig.answerFx || 'meian_last_beat', s.def.fx, 0.7, 500);
      }
      return;                                        // 拍点中按 = 普通敲杖，不盖章
    }
  }
}
```

`isFacing` 直接用 `src/core/vec.js` 现成的 `inCone(from, fromHeading, to, halfAngleDeg)`（`vec.js:101–104`），不要自己再写三角函数：

```js
import { inCone } from '../core/vec.js';
export function isFacing(pos, heading, trig) {
  if (!trig || !Array.isArray(trig.target)) return true;
  const half = Number.isFinite(trig.halfAngleDeg) ? trig.halfAngleDeg : 60;
  return inCone(pos, heading, { x: trig.target[0], z: trig.target[1] }, half);
}
```

`startFx / grant / playFx`：

```js
function startFx(s) {
  const fx = s.def.fx || {};
  s.phase = 'fx'; s.fxEndsAt = clock + (Number(fx.ms) || 0) / 1000;
  s.hold = 0; s.queued = false;
  playFx(fx.audio, fx, fx.gain, fx.ms);
}
function playFx(name, fx, gain, ms) {              // 有 pos → 空间声源；没有 → playSfx
  if (!name || !audio.isReady()) return;           // 静音也要能靠 update 的计时完成
  try {
    if (fx && Array.isArray(fx.pos)) {
      const id = audio.createSource({ pos: { x: fx.pos[0], z: fx.pos[1] }, audio: name,
                                      loop: false, gain: Number.isFinite(gain) ? gain : 0.6 });
      if (id) liveFx.push({ id, stopAt: clock + (Number(ms) || 3000) / 1000 + 0.5 });
    } else audio.playSfx(name, { gain: Number.isFinite(gain) ? gain : 0.7 });
  } catch (_) {}
}
function grant(s) {                                 // 只发一次 → 只计数一次
  if (s.got) return;
  s.got = true; s.hold = 0; s.queued = false;
  emit(EVENTS.TASK_DONE, { taskId: s.def.taskId, elapsed: session.getElapsed() });
  if (s.def.lines && s.def.lines.done) emit(EVENTS.SPEAK, { lineId: s.def.lines.done, priority: 1 });
  if (!st.allDoneSpoken && st.stamps.length && st.stamps.every(x => x.got)) {
    st.allDoneSpoken = true;
    if (cfg.allDoneLine) emit(EVENTS.SPEAK, { lineId: cfg.allDoneLine, priority: 1 });
  }
}
```

**撞/敲 pine 清零**（`wind` 专用）：

```js
function onPineHit(id) {
  if (!active || !st) return;
  const s = st.stamps.find(x => x.def.trigger && x.def.trigger.type === 'stand_still');
  if (!s || s.got || !s.read || id !== s.def.trigger.forbidObstacle) return;
  s.hold = 0;
  if (s.phase !== 'idle') return;                  // 风已经在放 → 不打断
  if (clock - s.lastKnockAt < 2.5) return;         // 去抖
  s.lastKnockAt = clock;
  speak(s.def.trigger.forbidLine);
}
bus.on(EVENTS.CANE_PROBE, p => { if (p && p.obstacleId) onPineHit(p.obstacleId); });
bus.on(EVENTS.PLAYER_BLOCKED, p => { if (p && p.obstacleId) onPineHit(p.obstacleId); });
```

> `CANE_PROBE` 的 `obstacleId` 就是 `'pine'`（probe.js 把障碍 id 原样带出）；`PLAYER_BLOCKED` 也是。`onPineHit` 只在 `read` 之后才响 `L_S3_DONT_KNOCK`；没读牌撞树不提示（不抢）。

### 3.4 三个听点的最终判定（对着已落盘数据）

| 听点 | 读牌（INTENT read_sign → nearestSign） | 触发 | 起播条件 | 盖章 | 说明 |
|---|---|---|---|---|---|
| echo · 大礼堂 | `sign_hall` → `s.read=true` | `CANE_REQUEST` 在 zone(0,−42,r5.0) 内 | `read && inZone && phase==='idle' && voiceIdle`；`isFacing`（180°→恒真）；语音没完 → `queued` | `startFx` 后 `fx.ms=6800` 到点 → `grant(listen_echo)` | 不读不盖；区外不盖；queued 只在语音结束后且仍在区内起播；`phase!=='idle'` 时连敲忽略 |
| wind · 六朝松 | `sign_pine` | `update` 累计 `p.speed<0.05` | `read && voiceIdle && inZone` 连续 `holdMs=1000`（`p.speed` 来自 `PLAYER_MOVED`；原地转向 speed=0，允许） | `hold` 满 → `startFx` → `fx.ms=8000` → `grant(listen_wind)` | 走动 → hold=0；`CANE_PROBE` 或 `PLAYER_BLOCKED` 撞 pine → hold=0 + `L_S3_DONT_KNOCK`（2.5s 去抖）；离区 → hold=0 |
| beat · 梅庵 | `sign_meian` | 语音毕自动起 `meian_beats`；拍完后的**第一次** `CANE_REQUEST` | `read && voiceIdle && inZone && phase==='idle'` → `startFx`（放 6800ms 拍点）→ `phase='armed'` | `armed` 时 `CANE_REQUEST` → `answerFx` + 0.5s → `grant(listen_beat)`；同时 `allDoneLine` | 拍点中按（`phase==='fx'`）= 普通敲杖，不盖不提示；`armed` 时离区 → `phase='idle'`，重进自动重播；全程不需要重读 |

- `queued` 只用 echo；wind/beat 是"语音毕后自动开始"，不需要排队。
- 读牌那一刻 `tasks.onIntent` 已 `SPEAK` 了牌文（priority 2）。**listening 不要再播 `sign.line`**。
- 「语音毕」以 `voice.isSpeaking()` 为准 + `voiceCapAt = 读牌时刻 + 20s`；**不要只等 `SPEAK_ENDED`**（`stopCurrent` 打断不发 ended；缺 mp3 的 fallback 也不发）。
- `retry` 提示：`hintAt=0` 表示还没起算；等 `read && voiceIdle && inZone` 第一次成立时设 `hintAt = clock + retryAfterMs/1000`，到点播一次后再续。失败动作（朝向失败、撞 pine）立即播 retry 并 `hintAt = clock + retryAfterMs/1000`（防连播）。
- `read` 不因离开 zone 清零；`got` 永不清零（本局内）。

### 3.5 西门门控 + 占位 reach + `pendingEndLine` 结算（最关键的一段）

```js
function onWestRead() {
  const wg = cfg.westGate;
  if (!wg || st.west.phase !== 'idle') return;     // 终章进行中/已结束：重复读无效（防二次 TASK_DONE）
  const missing = st.stamps.filter(s => !s.got);
  if (missing.length) {                              // 缺印：只提示，不盖章、不结算
    speak(wg.missingLine);
    for (const s of missing) speak(wg.missing && wg.missing[s.def.id]);
    return;
  }
  // 兜底：完全绕过围挡、tasks 的 avoid 没走状态机 → 补发一次 bypass_barrier
  const cur = scene.getCurrent();
  const avoid = cur && cur.tasks && cur.tasks.find(t => t.type === 'avoid');
  if (avoid && !tasks.isDone(avoid.id)) {
    emit(EVENTS.TASK_DONE, { taskId: avoid.id, elapsed: session.getElapsed() });
    if (avoid.line) emit(EVENTS.SPEAK, { lineId: avoid.line, priority: 1 });
  }
  st.west.phase = 'voice'; st.west.capAt = clock + 20;   // 等 L_S3_WEST (+ 补发的 L_TASK_BARRIER) 播完
}

function tickWest(p) {
  const wg = cfg.westGate, w = st.west;
  if (w.phase === 'voice') {
    if (!voice.isSpeaking() || clock >= w.capAt) {
      w.phase = 'green'; w.until = clock + 3.0;          // crossing_green 3s
      playFx(wg.greenFx, { pos: wg.zone.pos }, 0.7, 3000);
    }
    return;
  }
  if (w.phase === 'green') {
    if (clock < w.until) return;
    w.phase = 'outro'; w.outroStarted = true;
    const myEpoch = epoch;
    Promise.resolve(story.playOutro(wg.outro || sceneId)).then(() => {   // 结局 12 句；Esc 跳过也会 resolve
      if (epoch !== myEpoch || !st || st.west.phase !== 'outro') return;
      st.west.phase = 'record';
    });
    return;
  }
  if (w.phase === 'record') finishEnding();
}

function finishEnding() {                              // 只进一次
  const wg = cfg.westGate;
  st.west.phase = 'done';
  if (wg.recordFx) { try { audio.playSfx(wg.recordFx, { gain: 0.7 }); } catch (_) {} }
  emit(EVENTS.TASK_DONE, { taskId: wg.taskId, elapsed: session.getElapsed() });  // → pendingEndLine=L_S3_RECORD
  if (wg.recordLine) emit(EVENTS.SPEAK, { lineId: wg.recordLine, priority: 1 }); // SPEAK_STARTED → 计时；ENDED → +0.4s → end
}
```

时序（S3 完整终章）：

1. 读完 `sign_west`：`tasks.onIntent` 已 `SPEAK L_S3_WEST`（priority 2）。
2. listening 看到 `INTENT` → `onWestRead` → 三印齐？→ 补 `bypass_barrier`（若缺）→ `phase='voice'`。
3. `voice.isSpeaking()` 变 false（或 20s 上限）→ 播 `crossing_green`（3s，**纯提示音，不含人声**，见下）。
4. 3s 后 `story.playOutro('sipailou_last_beat')`：12 句自动逐句播（`story.js` 的 `SPEAK_ENDED` + 480ms → `advance`）。此时**还没有发 `write_last_page` 的 TASK_DONE**，所以不会提前结算。
5. outro 结束/被 Esc 跳过 → `playOutro` resolve → `phase='record'` → `finishEnding()`：`record_click` → `TASK_DONE(write_last_page)` → `SPEAK(L_S3_RECORD)`。
6. `session` 收到 `TASK_DONE`：`reaches` 全齐 → `pendingEndLine = write_last_page.line = 'L_S3_RECORD'`、`autoEndAt=+5s`；`SPEAK_STARTED` 重置上限（`Math.max(5000, durationMs+2000)`）；`SPEAK_ENDED` → `+400ms` → `session.end()` → `completed = 5/5` → 结果页。

**`crossing_green` 的契约（content 已经定了）**：`story3.outro[0]` 是 `{text:'「绿灯，请通行。」', voice:'L_S3_GREEN'}` —— story 会逐字播这一句。因此 **`assets/amb|sfx/crossing_green.mp3` 必须只是两声提示音（+ 可能的「嘀—嘀—」），绝不能再含「绿灯，请通行」的人声**；否则同一句被放两遍。若音频已经做进了人声：把 `story3.outro[0].voice` 改成 `null`（story 会走 `a11y.announce` 播字幕），二者只能留一个。同理 `meian_beats` 只放拍点、`hall_echo` 只放回声、`pine_hollow` 只放风声。
另外 `L_S3_GREEN` / `L_S3_OUT_*` 在 story JSON 里，不在 listening 的 `voiceLineIds()` 里 → 由 story 的 `voiceLineIds()` 或 main 的 preload 覆盖（§7）。

**缺印路径**：`sign_west` 读 → 三印不齐 → 依次 `SPEAK` `L_S3_WEST_MISSING` + 每个缺的 `L_S3_MISS_*`（都进 voice 队列，order 按 stamps 顺序）；`west.phase` 保持 `idle`，不 `TASK_DONE`，不会结算。之后原路补印，**再次读 `sign_west`** → 走通。重复读、重复 `INTENT` 均安全。
**防重**：`west.phase !== 'idle'` 时 `onWestRead` 直接 return；`grant` 里 `s.got` 先置 true 再 emit；`bypass_barrier` 补发只在 `tasks.isDone` 为 false 时；`finishEnding` 只在 `phase==='record'` 进。
**重置**：`SESSION_START` → `reset()`（清三印、west、集合、clock、停 fx 声源、epoch++）；`SESSION_END` **不 reset**（`getStampProgress()` 还要给结算页用）。`reset()` 后 `if (epoch !== myEpoch)` 的 promise 回调必须丢弃（防「最后一局」的 outro resolve 污染新一局）。

### 3.6 建议的 `voiceLineIds()`（给预先加载）

```js
export function voiceLineIds() {
  if (!cfg) return [];
  const ids = new Set();
  const add = v => { if (typeof v === 'string' && v) ids.add(v); };
  for (const st of cfg.stamps || []) {
    add(st.lines && st.lines.zone); add(st.lines && st.lines.done); add(st.lines && st.lines.retry);
    add(st.trigger && st.trigger.forbidLine);
  }
  for (const h of cfg.hints || []) add(h.line);
  add(cfg.allDoneLine);
  const wg = cfg.westGate || {};
  add(wg.zoneLine); add(wg.missingLine); add(wg.recordLine);
  for (const v of Object.values(wg.missing || {})) add(v);
  return Array.from(ids);
}
```
（`greenFx \ recordFx \ outro` 不是台词，不要 add。）
`debugState()` 返回 `{ active, sceneId, clock, stamps:[{id,read,got,phase,hold}], west:st.west.phase, liveFx:liveFx.length }`；底部 `if (typeof window !== 'undefined') window.__sipailou = { debug: debugState, getStampProgress };`。

### 3.7 校验矩阵（`tests/listening.test.js`，Node，建议逐条写）

用真实 `content/scene3.json` 做 fixture（`fs.readFileSync` + `scene.load`）能同时锁住数据；测试里 `session.init(); tasks.init(); listening.init()` → `session.start()`（会触发 `SESSION_START` → 各模块 reset）→ 手动 `player.teleport(x,z,heading)` + 每步 `bus.emit(PLAYER_MOVED,{...})` + `listening.update(dt,p)`（`dt=1/60`）。`voice` 没 init ⇒ `isSpeaking()===false`，语音门直接放行；`story.playOutro` 在 Node 下 fetch 相对路径失败会 resolve `false` → 终章照样能走到 record（这是有意的静音兜底）。

| # | 场景 | 断言 |
|---|---|---|
| 1 | `inZone` / `isFacing` 纯函数 | 圆心/边界；`halfAngleDeg:180` 下 heading 任意都 true；改成 60 时 heading 0（面向礼堂）true、heading 180 false |
| 2 | echo 正常 | teleport 到 sign_hall 附近 → `INTENT read_sign` → `CANE_REQUEST` → tick `6800ms` → `task:done {taskId:'listen_echo'}` **恰好 1 次**，`tasks.isDone('listen_echo')` true，`SPEAK L_TASK_ECHO` |
| 3 | echo 未读/区外/连敲 | 没读就敲 → 7s 后无 `task:done`；区外读+敲 → 无；`phase='fx'` 中再敲 → 无第二次 `task:done` |
| 4 | echo 朝向（可选 fixture：`halfAngleDeg:60`） | heading=180 敲 → 立即 `SPEAK L_S3_HINT_ECHO`、不盖章；heading=0 → 盖章 |
| 5 | echo 语音占用排队 | 用假的 `voice` 不可注入时，可跳过；或实际让 `voice.init()` + `speak` mock（见下）→ 读后立刻敲 → 不应在语音未毕时进 fx，语音结束后才盖章 |
| 6 | wind 站定 | 读 sign_pine → 静止（speed 0）1.0s → 进入 fx → 8s 后 `task:done listen_wind`；中途走 0.3s → hold 归零 → 再静止 0.9s 不盖章、1.0s 才盖章 |
| 7 | wind 敲树/撞树 | hold 中途 `CANE_PROBE {obstacleId:'pine'}` → 立即 `SPEAK L_S3_DONT_KNOCK`、hold=0、不盖章；`PLAYER_BLOCKED {obstacleId:'pine'}` 同理 |
| 8 | beat 早按不盖 | 读 sign_meian → update 自动进 fx（拍点 6800）→ 第 2s 发 `CANE_REQUEST` → 无 `task:done`；6.8s 后 phase `armed` → 发 `CANE_REQUEST` → 0.5s 后 `task:done listen_beat` **1 次** + `SPEAK L_TASK_BEAT` + `SPEAK L_S3_ALL_STAMPS` |
| 9 | beat 离开 | fx 结束后离区 → `armed` 清掉；回区后自动重播拍点（不用重读）；拍点结束后仍不盖章直到敲一次 |
| 10 | 缺印西门 | 只拿 echo+wind，teleport 到 sign_west → `INTENT read_sign` → `SPEAK` 含 `L_S3_WEST_MISSING` + `L_S3_MISS_BEAT`（顺序按 stamps）；tick 6s → **无 `task:done write_last_page`**；`session.isRunning()` true；`getStampProgress()={done:2,total:3}` |
| 11 | 三印西门 + 结算 | 三印都盖后读 sign_west → tick 到 `west.phase==='green'`（3s）→ outro（Node 下 playOutro 立即 false）→ `task:done write_last_page` → `SPEAK L_S3_RECORD` → tick 5s（无 voice → 5s 上限）→ `session:end`，`completed:true`、`tasksDone:5`、`tasksTotal:5` |
| 12 | bypass 补发 | 不触发 avoid 直接完成三印+读西门 → 事件里先出现 `task:done bypass_barrier` 1 次，最后 `completed:true` 5/5；若 avoid 已 done 则不补发 |
| 13 | 只结算一次 | 终章后再读 sign_west / 再敲 → `task:done write_last_page` 仍然 1 次、`session:end` 1 次 |
| 14 | 重开重置 | `session.start()` 再来一次 → `getStampProgress().done===0`、`west.phase==='idle'`、`zoneSeen` 清空、`allDoneSpoken=false`；上一局 pending 的 promise 回调不生效 |
| 15 | 不因跳过剧情丢状态 | 在 `story.isActive()` 时推进 clock：`update` 不弹 zone/提示、不盖章；outro 之后照常 record |
| 16 | 静音/无 audio | `audio.isReady()` false 时全程靠 update 计时可完成；`liveFx.length===0`（没有创建声源） |

> 测试用具：`voice` 在 Node 里 `speak()` 不会真的播（没有 `voice.init()` 的 SPEAK 订阅）；若要测「语音占用/语音毕」，可以只 `bus.on(EVENTS.SPEAK, ...)` 记录，或直接 `voice.init()` 后再用 `voice.attachContext(fakeCtx)` 不可行（需要 AudioContext）——**不要为单测造 AudioContext**；语音门用 `voiceCapAt` 20s + `isSpeaking()` 的语义已由 #2/#8 的「无语音直接通过」与 e2e 的真人声流程覆盖即可。

---

## 4. ② `story.js`：逐句 voice / 自动推进 / 空格 / a11y

> **更新（02:10）**：`story.js` 已在本审计进行中被改到 **469 行**（`hasStoryFor/voiceLineIds`、`pendingAdvance`、`voiceGuard`、`voiceDone`、`audioReady` 分支、`stopAll` 都已进来，基本就是 §4.3 的方案）。**§4.1 记的是它的现状（按 469 行版行号）；§4.2 只剩 3 个要补的点**（第 1 个是新的真 bug：没有 AudioContext 时 story 反而不自动推进、空格也无效）。§4.3 的草图保留为对照。下面 old 行号只作理解，请以 469 行版为准。

### 4.1 现在的 469 行版做了什么（按当前行号）

- `STORIES` 已含 `sipailou_last_beat: './content/story3.json'`（25–29）；`import * as voice`（23）；state 52–56 有 `autoAdvanceTimer/currentVoiceId/voiceDone/pendingAdvance/voiceGuard`。
- `normalizeLine()`（245–254）支持 `{text,voice}` 与旧字符串；`play()`（258–273）统一 `queue = lines.map(normalizeLine)`。
- `renderLine()`（275–336）：有 `voice` 的句子不走逐字动画（297）；`audioReady = voice.debugState().ready`（313–314）；`item.voice && audioReady` → `voice.speak(...)` + `voiceGuard = setTimeout(...)`（316–331）；否则只 `a11y.announce(fullLine)`（332–335）→ 双读已处理。
- `onSpeakEnded`（214–218）：清 `currentVoiceId` → `onVoiceDone()`（220–235）：`voiceDone=true`、`pendingAdvance` 则立刻 `goNext()`，否则 480ms 后 `goNext()`。
- `advance()`（338–358）：`currentVoiceId && !voiceDone` → `pendingAdvance=true; return`（**不截语音**，已修）；`goNext()`（360–372）翻页；`finish()`（374–392）`voice.stopAll()` 跳过整段。
- `hasStoryFor`（446–448）、`voiceLineIds`（451–461）、`debugState` 新增 `voiceId/voiceDone/pendingAdvance`（463–469）都已导出。

### 4.2 现在只剩 3 个要补的点（469 行版）

1. **【新 bug，会卡死】没有 AudioContext 时 story 反而不会自动推进、空格也无效**：`renderLine` 284–285 先设 `currentVoiceId = item.voice; voiceDone = !item.voice;`（有声句 → `voiceDone=false`）；313–316 若 `audioReady` 为 false，只走 else 的 `a11y.announce`（333–334），**既没起 `voiceGuard`，也没把 `voiceDone` 置 true / `currentVoiceId` 置 null**。于是 `advance()` 的 `if (currentVoiceId && !voiceDone) { pendingAdvance=true; return; }` 会把空格吃掉 → 只能 Esc。触发场景：设备不支持 Web Audio、`audio.init()` 失败、未手势解锁的自动化（如 `__screens.show('game')` 直接进 game）、或 `voice.debugState().ready===false`。**修法（两行）**：
   ```js
   // renderLine 的 else 分支里（332–335）：
   currentVoiceId = null;
   voiceDone = true;
   try { a11y.announce(fullLine); } catch (_) {}
   ```
   等价地：在 313–316 算出 `audioReady` 后 `if (!audioReady) { currentVoiceId = null; voiceDone = true; }`。
2. **超时兜底那一支没有 `stopCurrent()`**（325–331）：现在 `voiceGuard` 到点只做 `currentVoiceId=null; onVoiceDone()`。若此时 voice 其实还在响（TTS 无 `SPEAK_ENDED` 的旧 fallback / 估算偏短），下一句 `voice.speak` 会以同级排队 → 旧句继续、新句延后、字幕先走。**建议**在 `onVoiceDone()` 开头（或 guard 回调里）`try { voice.stopCurrent(); } catch (_) {}`——正常 `SPEAK_ENDED` 路径不会走到（`onVoiceDone` 先被 ended 调用时 current 已是 null），不影响正常听感。等 §5 的 text-aware TTS 发 `SPEAK_ENDED` 后这条支路只剩"设备真没声音"。
3. **`voice.js` 的 TTS fallback 仍不发事件**（`voice.js:331–340` 未动）：现在 80 条新 mp3 还缺，story 靠 `voiceGuard` 按字数估时推进（能动，但 TTS 与字幕会各走各的、or 重复念开发提示语）。**必须做 §5**；修好后 `SPEAK_ENDED` 正常，guard 只作兜底。

### 4.3 推荐的状态机（469 行版基本就是它；保留作对照）

```js
let voiceDone = false;       // 当前句的语音是否已“毕”（SPEAK_ENDED 或超时）
let pendingAdvance = false;  // 玩家在语音未完时按过空格：语音一结束立即翻页
let voiceGuard = 0;          // 兜底超时 timer id
let currentVoiceId = null;   // 保留
let autoAdvanceTimer = 0;
```

`renderLine()` 里（替换 300–310 的 voice 分支）：

```js
clearTimeout(voiceGuard); voiceGuard = 0; pendingAdvance = false;
if (item.voice) {
  voiceDone = false;
  try { voice.speak(item.voice, { priority: voice.PRIORITY.NARRATION }); } catch (_) {}
  const ms = Math.max(6000, 2400 + fullLine.length * 220);  // 中文 ~4.5字/秒 + 余量
  voiceGuard = setTimeout(() => { if (active && currentVoiceId === item.voice) onVoiceDone(); }, ms);
  // 可选：voice.preload(本场 voice ids)（不 await，speak 自己会 loadOne）
} else {
  voiceDone = true;
  try { a11y.announce(fullLine); } catch (_) {}
}
```

`onSpeakEnded`：

```js
function onSpeakEnded(p) {
  if (!active || !p || !currentVoiceId || p.lineId !== currentVoiceId) return;
  currentVoiceId = null;          // ← 关键：清了之后 advance 才不会再 stopCurrent
  onVoiceDone();
}
function onVoiceDone() {
  if (!active) return;
  clearTimeout(voiceGuard); voiceGuard = 0;
  voiceDone = true;
  clearAutoAdvance();
  if (pendingAdvance) { pendingAdvance = false; goNext(); return; }
  autoAdvanceTimer = setTimeout(() => { autoAdvanceTimer = 0; if (active) goNext(); }, 480);
}
```

`advance()`（玩家按空格/点击/回车）：

```js
function advance() {
  if (!active) return;
  if (typing) {                       // 无语音句：补全逐字
    clearInterval(typing); typing = 0; textEl.textContent = fullLine; return;
  }
  if (currentVoiceId && !voiceDone) { // 有语音且没播完：只记“想快进”，不截
    pendingAdvance = true;
    return;
  }
  clearAutoAdvance();
  goNext();
}
function goNext() {                    // 只翻页，不再 stopCurrent（voice 已自然结束）
  clearTimeout(voiceGuard); voiceGuard = 0;
  currentVoiceId = null; voiceDone = true; pendingAdvance = false;
  idx += 1;
  if (idx >= queue.length) { finish(); return; }
  renderLine();
}
```

`finish()`（跳过整段剧情）：

```js
function finish() {
  if (!active) return;
  active = false;
  clearInterval(typing); typing = 0;
  clearAutoAdvance(); clearTimeout(voiceGuard); voiceGuard = 0;
  currentVoiceId = null; voiceDone = true; pendingAdvance = false;
  try { voice.stopAll(); } catch (_) {}   // ← stopAll：跳过时把已排队的其它台词也清掉
  if (root) root.classList.remove('on');
  const done = resolveDone; resolveDone = null; if (done) done(true);
}
```
（`onKeyDown` 的 Esc 走 `finish`；空格/Enter/→/PageDown 走 `advance`，不用改结构。）
> **超时兜底触发时**（说明 `SPEAK_ENDED` 链坏了 / 设备没声音）：在 `onVoiceDone()` 里先 `try { voice.stopCurrent(); } catch (_) {}` 再推进——否则下一句的 `voice.speak` 可能排在一条"还在播但不会有 ended 的"旧句后面。`voice` 正常 ended 路径不会走到这里，不影响正常听感。
> **静音取舍**：有 voice 的句子跳过 `a11y.announce` 的前提是「这句真能出声」。`voice.debugState().ready === false`（无 AudioContext）时不要跳过 announce，否则读屏用户也听不到。可在 `renderLine` 用 `const canVoice = item.voice && voice.debugState().ready !== false;` 决定 `voiceDone`/announce 分支。

### 4.4 导出给 screens / main（已落地：446–469）

```js
export function hasStoryFor(sceneId) { return Object.prototype.hasOwnProperty.call(STORIES, sceneId); }
export function voiceLineIds(sceneId) {       // 异步，内部 loadStory
  return loadStory(sceneId).then(d => {
    if (!d) return [];
    return [...(d.intro || []), ...(d.outro || [])]
      .map(normalizeLine).map(x => x.voice).filter(Boolean);
  }).then(list => Array.from(new Set(list)));
}
```
`debugState()` 建议加 `voiceId: currentVoiceId, voiceDone, pendingAdvance`，e2e 断言用。

### 4.5 顺手必须改的 `session` 上限（不是 story 的锅，但不改 S1 必被截）

`src/game/session.js:188–192` 当前：

```js
bus.on(EVENTS.SPEAK_STARTED, (p) => {
  if (!running || !pendingEndLine || !p || p.lineId !== pendingEndLine) return;
  autoEndAt = now() + AUTO_END_MAX_MS;    // 5000 —— L_SIGN_SLIP 72 字必被切
});
```

最小修法（推荐）：`voice.startBuffer` 的 `SPEAK_STARTED` 带上真实时长，`session` 用时长算上限：

```js
// voice.js:314
emit(EVENTS.SPEAK_STARTED, { lineId, priority, durationMs: Math.round(buf.duration * 1000) });
// session.js:191
autoEndAt = now() + Math.max(AUTO_END_MAX_MS, (Number(p.durationMs) || 0) + 2000);
```
（`SPEAK_STARTED` 的 JSDoc 可以补一个可选 `durationMs`；不删不改既有字段。fallback TTS 的 `SPEAK_STARTED` 也给估算值：`text.length*240 + 3000`。）
备选（少改一行但更粗）：`const AUTO_END_AFTER_START_MAX_MS = 15000`，`SPEAK_STARTED` 用它——缺点是台词被打断时也要等 15s 才结算；且不随文本长度自适应。**推荐 durationMs 方案**。
另外 `session.js:82–87` `timeLimitSec()` 顶部加：`if (cur && cur.id === 'sipailou_last_beat') return Infinity;`（当前 `duration[150,600]` → 600s 会念一次温和的 `S_TIMEOUT`；S3 定稿「无时限」，这一行最省）。

---

## 5. ③ `voice.js`：缺 mp3 的兜底（现在就必须做，不只是"以后"）

### 5.1 现状 / 实况

- 现有 `fallbackTts()`（331–340）只 `speechSynthesis.speak('语音资源缺失，请检查素材文件。')`，**不发 `SPEAK_STARTED`/`SPEAK_ENDED`**。
- 当前 107 条 lines 里 **80 条没有 `assets/voice/{id}.mp3`**（旧 27 条有）。新 story 的 45 条、S3 的牌/提示/where 都缺 → 不预渲染就：
  - story：469 行版靠 `voiceGuard` 按字数超时还能往下走，但每句都触发 fallback → 浏览器不断念「语音资源缺失…」，且 TTS 与字幕/计时各走各的（`voice.isSpeaking()` 是 false）；
  - listening 的「语音毕」门：`voice.isSpeaking()` 永远 false → 不影响（反而放行），但玩家听到的是「语音资源缺失…」，体验直接崩；
  - session 的 `pendingEndLine`：fallback 不发 ended → 等 5s 上限。
  - **所以：不修 `voice.js` 就上 e2e/人工，听到的全是开发提示语。**（§4/§5 都修完后才顺）
- 结论：**两件事都要做**——(a) 把 80 条全部预渲染（`tools/tts_build.py` 增量即可；新 sfx 另做）；(b) 保留 text-aware fallback 作为安全网（网差/漏文件/单测/静音环境），否则一缺文件就念开发提示语。

### 5.2 text-aware fallback（约 40 行）

1. **`content/lines.json`（新，构建产物）**：`tts_build.py` 每次运行后写 `{ "L_S3_HALL": "听点一，大礼堂。…", … }`（全部 rows，**要在 `--only` 过滤之前用全量 rows 写**，否则会把文件写残）。`check_scene3` 里校验它和 `lines.csv` 的 id→text 一致。
2. `voice.js` 顶部：`let lineTexts = new Map(); let lineTextsPromise = null;`
   ```js
   function loadLineTexts() {
     if (lineTextsPromise || typeof fetch !== 'function') return lineTextsPromise || Promise.resolve(lineTexts);
     lineTextsPromise = fetch('./content/lines.json', { cache: 'force-cache' })
       .then(r => r.ok ? r.json() : {}).catch(() => ({}))
       .then(j => { for (const [id, t] of Object.entries(j || {})) if (typeof t === 'string') lineTexts.set(id, t); return lineTexts; });
     return lineTextsPromise;
   }
   ```
   `init()` 里 `loadLineTexts();`（不 await，失败也只是没文本）。测试/Node 下没 `fetch` 也没关系。
3. 改造 `fallbackTts(lineId, priority)`，**发事件 + 占住 `current` + 超时保护**：
   ```js
   let ttsGuard = 0;
   function fallbackTts(lineId, priority = PRIORITY.NARRATION) {
     const text = lineTexts.get(lineId);
     if (!text || typeof window === 'undefined' || !window.speechSynthesis) {
       console.warn(`[T5] 缺 ${lineId}.mp3，且没有可用文本/浏览器 TTS`); return false;
     }
     const token = { lineId, priority, source: null, startedAt: performance.now(), tts: true };
     current = token;
     const finish = () => { if (current !== token) return; clearTimeout(ttsGuard); current = null;
       emit(EVENTS.SPEAK_ENDED, { lineId }); drainQueue(); };
     const u = new SpeechSynthesisUtterance(text);
     u.lang = 'zh-CN'; u.rate = 0.95;
     u.onend = finish; u.onerror = finish;
     try { window.speechSynthesis.speak(u); } catch (_) { finish(); return false; }
     emit(EVENTS.SPEAK_STARTED, { lineId, priority, durationMs: Math.max(1500, text.length * 240 + 3000) });
     ttsGuard = setTimeout(finish, Math.max(6000, 3000 + text.length * 250));
     return true;
   }
   ```
   - 调用点（`playNow` 256–285、`!ctx` 268）改为 `return fallbackTts(lineId, priority);`（**不要**再 `current=null; drainQueue()`；`fallbackTts` 自己占 current）；`missing` 分支同理。
   - `stopCurrent()`：若 `current.tts` → `window.speechSynthesis.cancel()`、`clearTimeout(ttsGuard)`，然后清 current；`stopAll()` 沿用 `stopCurrent`。
   - **事件顺序**：`SPEAK_STARTED` 在 `speak(u)` 之后**同步发**（不依赖 `onstart`，它并不可靠），带时长估算；`onend`/`onerror`/`ttsGuard` 到点都会 `finish` → `SPEAK_ENDED`。这样 story 的自动推进、session 的 `pendingEndLine`（`durationMs` 上限）和 listening 的 `isSpeaking()` 三条链在缺 mp3 时也成立。
4. 注意：`speak()` 在 `current.tts` 被打断时走 `stopCurrent()` → `speechSynthesis.cancel()` 是全局的（会取消所有排队 utterance，但我们只用的到一条）；可以接受。`REPEAT_GUARD`/`lastSpokenId` 逻辑不变。

### 5.3 预渲染 / 音频清单 / 校验

- `python tools/tts_build.py`（先 `python -m pip install edge-tts`；已可生成；`--only` 可分批；`manifest.json` 记录 hash）。80 条新语音 → `assets/voice/*.mp3`。跑完检查：`window.__voiceDebug` / `voice.missingLines()` 为空、`ctx.voiceReady` true。
- **7 个新音效都在 `assets/` 里还没落**：`hall_echo(6.8s)`, `pine_hollow(8s)`, `meian_beats(6.8s)`, `meian_last_beat(0.5s)`, `crossing_green(3s)`, `record_click(0.6s)` → `assets/sfx/`；`spring_drip`(loop) → `assets/amb/`。
- **必须加进 `src/audio/materials.js:36–39` 的 MANIFEST**，否则 `materials.preload` 不会取它们，`createSource` 找不到 buffer → 合成 220Hz 嗡鸣（`engine.js:234–246`），`playSfx` 落到 `clickBuf`（641–660）。
  ```js
  amb: ['traffic_low', 'crowd', 'wind', 'bike_bell', 'spring_drip'],
  sfx: ['blocked', 'success', 'hint', 'hall_echo', 'pine_hollow', 'meian_beats',
        'meian_last_beat', 'crossing_green', 'record_click']
  ```
- 新 ambient `spring_drip` 的 emitter 在 `scene3.json:41`；`main.startAmbienceWhenPossible` 会在 `materialsReady` 后自动建（`main.js:239–253`），无需改。
- **验收前跑一次** `window.__audioDebug.missing`（应为空）、`materials.missingList()`；`check_scene3` 里断言：所有 `lines.csv` 的 id 有 mp3、所有 `scene3.emitters[].audio` 与 listening 的 fx/greenFx/recordFx 都有对应文件（或至少在 `MANIFEST`）。
- `credits.md`：新音效注明「新录/合成拟音，非现场、非历史录音」；古琴/点拍不用非遗录音；校歌不播旋律。

---

## 6. ④ `screens.js` 改动（按函数列）

> 现状：`screens.js` 未被改过（main 版，1500 行）。以下行号是当前行号。

### 6.1 开始页第三关入口 + 声明（模板 1344–1348）

把
```html
<a id="t6-level-1" href="./">主关卡 · 夜路</a> · <a id="t6-level-2" href="?scene=scene2">盲文阅览室</a>
```
改成三个链接：`第一关 · 夜路` / `第二关 · 最后一页` / `<a id="t6-level-3" href="?scene=scene3">第三关 · 最后一拍</a>`，并在此行下面加一行可见的声明（`.t6-note`）：`本关人物、旧资料、磁带与事故均为虚构；校史与校园信息参考公开资料；路线为压缩设计，非实景测绘。`（可被读屏读到；S3 的可听声明在 `story3.intro[0]` = `L_S3_IN_01`，已落盘）。`enterStart` 的开场 announce（564–568）可顺带加一句「也可用页面下方的三关链接直达」。

### 6.2 结算页「下一关」（模板 1404–1408、`enterResult` 887–900）

- 模板加 `<button type="button" id="t6-next" class="t6-primary">下一关</button>`（放在 again/home 之间或前面）；`S.els`（266–303）加 `nextBtn: byId('t6-next')`；`wireEvents` 里加 `E.nextBtn.addEventListener('click', () => { const h = E.nextBtn.dataset.href; if (h) location.href = h; });`（整页重载最干净：新场景要重新 fetch、解锁音频、reset 所有模块）。
- `enterResult` 里按当前场景设置：
  - `dorm_to_teach` → `?scene=scene2`，文案「下一关 · 最后一页」，显示；
  - `braille_reading_room` → `?scene=scene3`，文案「下一关 · 最后一拍」，显示；
  - `sipailou_last_beat` 或未知 → `hidden = true`。
- 不放链接进 `againBtn`（它是同关重开）；`nextBtn` 只在 `r.completed` 时显示更友好（未完成时隐藏；可选）。
- e2e_smoke 旧脚本不受影响（它不点 next）。

### 6.3 S3 不计分 / 不写 global best（`fillResult` 902–935、`computeGrade` 955–969、`summaryText` 990–995）

加 helper：`const isLastBeat = () => (scene.getCurrent() || {}).id === 'sipailou_last_beat';`

`fillResult(r)` 改成：
```js
const s3 = isLastBeat();
const g = s3 ? null : computeGrade(r);
const stamp = listening.getStampProgress();
const rows = s3 ? [
  ['用时', formatTime(r.elapsed)],
  ['听印', `${stamp.done} / ${stamp.total}`],
  ['完成任务', done],
  ['敲杖次数', String(r.caneProbes)],
  ['被提示次数', String(r.hints)],
  ['语音识别失败', String(r.asrFailures)]
] : [ ...原 rows... ];
let best = s3 ? null : readBest();
if (!s3 && r.completed && (!best || g.score > best.score)) { ... writeBest ... }
if (!s3 && best) rows.push(['最佳成绩', ...]);
```
- S3 **不要调用 `computeGrade`、不 `writeBest`、不显示 best/评级**（`blindbox.best.v1` 保持原值不动；用新 profile 测时它应仍为 null）。
- `summaryText(r)`：S3 走另一句，**不提评级/得分**：
  ```js
  if (isLastBeat()) {
    const st = listening.getStampProgress();
    return `本局结束。用时 ${formatTime(r.elapsed)}，听印 ${st.done} 个，共 ${st.total} 个，` +
      `完成任务 ${r.tasksDone} 个，共 ${r.tasksTotal} 个，敲杖 ${r.caneProbes} 次，` +
      `被提示 ${r.hints} 次，语音识别失败 ${r.asrFailures} 次。` +
      '本关人物与事故为虚构；路线为压缩设计，非实景测绘。';
  }
  ```
  （`enterResult` 895 的 `announce(summaryText(r), {urgent:true})` 因此会把声明读出来；再在结算页 DOM 加一行 `.t6-note` 同名声明 `#t6-res-note`。）
- S3 的 `completed` 仍由 session 的 5/5 决定；未完成时 `resultLine` 走原句「这一局在这里结束…」，`听印 x/3` 照实显示。

### 6.4 `speakIntro` 跳过 + `enterGame` 的 announce（763–785、720–754）

问题：旧 `L_INTRO_01..03`（「你正站在宿舍门口…」）会被 `speakIntro()` 在 S1 播放，**与新 `story1` 的 voice 叠**；`enterGame` 末尾 `announce('游戏开始。场景：…屏幕是黑的…')` 也会和 story 第一句/读屏双读。三关现在都有 story intro。
- `import * as story from './story.js';`（screens 已 import a11y 等；story 不 import screens，无环）。
- `speakIntro()` 开头（或 `const cur=...` 后）加：`if (cur && story.hasStoryFor(cur.id)) return;` —— 三关全跳过；`L_INTRO_01..03` 以后只当历史遗留（可留 lines.csv）。
- `enterGame()`：`const hasStory = story.hasStoryFor(cur && cur.id);` → `if (!hasStory) { ...原 announce('游戏开始...')... }`；或者把 announce 挪到 story 结束之后（不引新事件的话就跳过）。**不要三关都还念**。
- `enterGame` 里 `emit(SESSION_START)` 之后 `speakIntro()` 的调用保留（它自己会 early return）。`story.onSessionStart` 在 `setTimeout 0` 后 play。
- **静音设备取舍**：`voice.debugState().ready === false`（没有 AudioContext）时，story 若照样「有 voice 就跳过 a11y.announce」，读屏用户会一句都听不到。建议 `renderLine` 里用 `const voiced = item.voice && voice.debugState().ready !== false;`：只有真的能出声才跳过 announce，否则走 `a11y.announce(fullLine)`。`voice.debugState().ready` 现在是 `ctx !== null`（`voice.js:383`），无需新接口。

### 6.5 `TASK_DONE` 播报改「听印 N/3」（501–506）

```js
bus.on(EVENTS.TASK_DONE, (p) => {
  S.stats.tasksDone += 1;
  if (isLastBeat()) {
    const stamps = (scene.getCurrent()?.json?.listening?.stamps) || [];
    const isStamp = p && stamps.some(s => s.taskId === p.taskId);
    if (isStamp) announce(`听印 ${listening.getStampProgress().done} / ${listening.getStampProgress().total}`);
    // bypass_barrier / write_last_page：静默（L_TASK_BARRIER / L_S3_RECORD 已有人声）
  } else {
    const total = S.stats.tasksTotal ? ` / ${S.stats.tasksTotal}` : '';
    announce(`任务完成 ${S.stats.tasksDone}${total}`);
  }
  updateStatus();
});
```
- **顺序依赖**：listening 的 `grant()` 先 `s.got=true` 再 `emit(TASK_DONE)` → `getStampProgress()` 已是新值（1/3、2/3、3/3）。
- 听印 3/3 时，listening 还会发 `L_TASK_BEAT` + `L_S3_ALL_STAMPS`（两段 HINT）；读屏用户会先听「听印 3 / 3」再听人声，内容不重复。
- 若觉得读屏双通道还是重叠：把这里的 announce 改成静默即可（README 允许「或静默」）；但不要保留“任务完成 N/5”。
- `S.stats.tasksDone` 仍要 `+= 1`（`updateStatus`/本地兜底用）；`r.tasksDone` 最终来自 session。

### 6.6 `resultLine`（975–988）

```js
if (sid === 'dorm_to_teach') return '你到了教学楼。值班室没有人，窗台上压着 321 号借阅条：借阅人，陈老师。';
if (sid === 'braille_reading_room') return '磁带停了。最后一页还空着；背面的便条，指向四牌楼。';
if (sid === 'sipailou_last_beat') return '最后一页写完了。三格听印都满了；明天要交的《校园夜路》，可以交了。';
```
未完成句保留原样。S1 文案注意与新剧情自洽（当前 S1 结局「你走到了教学楼门口…资料在盲文阅览室」也可保留，但上面的定稿更顺）。

### 6.7 键盘 bug（与 §8 合一）

- `onGlobalKeyDown`（864–881）顶部：
  ```js
  if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
  if (story.isActive()) return;        // 剧情中不抢 Esc / 数字
  ```
  （`e.defaultPrevented` 已在 865；`isEditable` 已有。）
- `installKeyGate`（1183–1204）：`e.stopPropagation()` → **`e.stopImmediatePropagation()`**（keydown 与 keyup 同一 handler，两处都是它）。
- 可选：`if (e.repeat) return;`（按住 1/2/3/4 不重复触发脉冲）；并把 `e.key` 匹配收紧为 `e.code === 'Digit1'…` / `Numpad1`（别用 `e.key`，Alt 组合下个别布局会变）。

---

## 7. ⑤ `main.js` 接线

| 位置（当前行号） | 加什么 |
|---|---|
| imports 14–54 | `import * as listening from './game/listening.js';`；`import * as collision from './world/collision.js';`（§8.3） |
| boot 82–114 | `braille.init()`（111）之后、`responder.init()`（114）之前 → `listening.init();`（它在 `SCENE_LOADED` 时自己 `sync()`；放在 `braille.init` 后是因为两者都读 `cur.json`，互不依赖） |
| boot 末 / `loadScene` 之前 | `bus.on(EVENTS.SCENE_LOADED, () => { const c = scene.getCurrent(); collision.loadObstacles(c ? c.obstacles : []); });` —— **隐藏关碰撞体修复**（§8.3）。首次 `loadScene` 的 SCENE_LOADED 也会走；随后 `player.init()` 再 load 一次无害。 |
| `onTick`（384–427） | `braille.update(dt, p)`（401）之后插 `listening.update(dt, p);`（`p` 已是 `player.getState()`，含 `speed`） |
| `preloadVoice()`（302–321） | `ids` 里加：`...listening.voiceLineIds()`；当前场景的 `story` voice（`await story.voiceLineIds(s.id)`，`story` 已 import）；S3 的 7 条 `S3_WHERE_*`（由 responder 导出 `S3_WHERE_IDS`，或直接列 7 个 id）。`await` 放在 `voice.preload(Array.from(ids))` 前即可（`preloadVoice` 已是 async）。**注意**：`preloadVoice` 只在解锁时跑一次，若那时 `scene.getCurrent()` 还是 null，它只加载系统句——可顺手在 `SCENE_LOADED` 之后 `if (audio.isReady()) preloadVoice()` 再跑一次（现有代码的隐患，与三关无关，但 S3 预载多，建议补）。 |
| `loadScene()`（329–350） | 无需改：`?scene=scene3` → `./content/scene3.json` 已通用。失败/404 只 console warn。 |
| 文件末尾 `window.__ctx` 区 460–482 | `listening` 自己挂 `window.__sipailou` 即可；无需改 main |
| boot 顺序（82–87） | 可选但建议：把 `story.init()` 挪到 `screens.init()` **之前**（这样 `story` 的捕获监听先注册，不再依赖「捕获先于冒泡」的偶然）；配合 6.7 的 `story.isActive()` guard 双保险。若移，注意 `a11y.init()` 要在 `screens.init()` 前（`story` 的 announce 会用到）——建议顺序 `a11y.init(); story.init(); screens.init();`。 |

`preloadVoice` 建议形态：

```js
const ids = new Set([/* 原 15 个 S_* */]);
const s = scene.getCurrent();
if (s) {
  for (const sign of s.signs) if (sign.line) ids.add(sign.line);
  for (const task of s.tasks) if (task.line) ids.add(task.line);
  for (const id of listening.voiceLineIds()) ids.add(id);
  for (const id of responder.S3_WHERE_IDS || []) ids.add(id);
  for (const id of await story.voiceLineIds(s.id)) ids.add(id);
}
const r = await voice.preload(Array.from(ids));
```
（`story.voiceLineIds` 内部 `loadStory` 若 fetch 失败 → `[]`，不抛。）

**`responder.js` 的 S3 方位**（`responder.js:52–54`）：import `scene`；抽
```js
function whereLine() {
  const cur = scene.getCurrent();
  if (!cur || cur.id !== 'sipailou_last_beat') return 'S_WHERE_AM_I';
  const p = player.getState();
  if (Math.hypot(p.x + 49, p.z + 56) <= 5.5) return 'S3_WHERE_WEST';
  if (Math.hypot(p.x + 40, p.z + 56) <= 5.0) return 'S3_WHERE_MEIAN';
  if (Math.hypot(p.x + 29.5, p.z + 56) <= 5.0) return 'S3_WHERE_PINE';
  if (p.x < -8 && p.z < -46) return 'S3_WHERE_LANE';
  if (p.z < -34 && Math.abs(p.x) < 9) return 'S3_WHERE_HALL';
  if (p.z < -8) return 'S3_WHERE_AVE';
  return 'S3_WHERE_GATE';
}
```
`case INTENTS.WHERE_AM_I: voice.speak(whereLine(), {...})`。导出 `S3_WHERE_IDS = ['S3_WHERE_GATE', ... 'S3_WHERE_WEST']` 给预载。7 条都在 `lines.csv:102–108`。

---

## 8. ⑥ 已知 bug 的修法与影响（含实测）

### 8.1 Alt+1..4 与数字指令冲突（P0，已实测）

- 根因：`screens.onGlobalKeyDown`（864–881）只看 `e.key`，没有 `altKey`；`accessibility-layer.handleKeyDown`（233–251）在后注册、命中后 `preventDefault()` 也拦不住已派发的 intent。
- 实测（无头 Edge 159，真 CDP 键盘，`Alt+Digit1`）：`player.getInput().forward === true`、`pulses.forward≈3.75s`、`z 0 → −0.3`（250ms 内），同时 `accessibility.getState().subtitles === true`。
- 修法：`onGlobalKeyDown` 最前 `if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;`；`accessibility-layer` 命中时可选 `ev.stopImmediatePropagation()`（不必须，因为 screens 已 early return；但若在 screens 前注册需加）；数字匹配建议用 `e.code`（`Digit1..4` / `Numpad1..4`）。
- 影响：S3 里按 Alt+1 开字幕会让人先走 4.8m / 左转，直接破坏盲道对齐甚至触发 `barrier`。回归：e2e 断言按 `Alt+1..4` 后 `intent` 空、`player.getInput()` 无变化、位置不变，同时 HUD 开关变化。

### 8.2 剧情中 Esc「提前结算」（P0；真/假事件结论不同，必须两种都防）

- **真实键盘**：实测（本审计用 CDP 真键盘 + `story.active` 断言）——剧情第 1 句按 Esc：`#t6-story` 关、`story.active=false`、仍在 `game`、`session.isRunning()===true`。因为 story 的 `window` **捕获**监听先于 screens 的 `window` 冒泡监听（且 `stopImmediatePropagation`）。
- **window 目标的合成事件**（`window.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape'...}))`，部分自动化/辅助技术走法）：实测 → `screen='result'`、`running=false`。因为 at-target 时两监听按注册顺序（screens 先）——这就是 `audio-ui P0-3` 的复现方式，也是它和 playtest「真实 Esc 跳过剧情」不一致的原因。
- 修法（双保险，1 行 + 1 行）：
  1. `screens.onGlobalKeyDown` 顶部 `if (story.isActive()) return;`（+ `import * as story`）；
  2. `main.boot` 把 `story.init()` 移到 `screens.init()` 之前（§7 表）。
- 顺带：`screens.onGlobalKeyDown` 对 `e.defaultPrevented` 的检查已有（865）；剧情里按 `1..4` 真键盘实测也不会改 `player.getInput()`（story 捕获吃掉了）。修完两条后，真/合成两种 Esc 都应保持 `game` + `session.isRunning()`。e2e 两种都测（§9.5）。
- 影响：改动只影响「story 激活时」的键盘分发；不改变游戏内 Esc 结原本局（`finishSession`）的行为。

### 8.3 隐藏关碰撞体不随切图重载（P1，影响 S1 隐藏关）

- 根因：`collision.loadObstacles` 只在 `player.init()` 调（`player.js:250`，有 `inited` 守卫）；`horror.enter()`（216–261）只 `scene.load` + `player.teleport` → 碰撞还是场景 1 的 5 个障碍，玩家在 `z=−6` 被隐形 `bikes` 卡住（playtest P2）。
- 修法（推荐）：`main.js` 订阅 `EVENTS.SCENE_LOADED` → `collision.loadObstacles(scene.getCurrent()?.obstacles || [])`。它覆盖：初次 `loadScene`、`horror.enter()`、`horror.reset()`（`horror.js:306–311` 的 `scene.load(prevScene)` + emit）、以及以后任何切图。**比只改 `player.teleport()` 更全**（horror.reset 没有 teleport）。
- 备选/叠加：`player.teleport()` 里也 `collision.loadObstacles(...)`（`player.js:404–417`），一行；不与前者冲突（幂等）。
- 影响：不影响 S1/S2/S3 正常路线（loadScene 的 SCENE_LOADED 里加载的是同一份 obstacles，`player.init()` 之后还会再 load 一次）。e2e：进入隐藏关后 `collision.getObstacles().map(o=>o.id)` 应含 `h_*` 的 14 个、不再含 `bikes`；能走到 z≈−17 触发撞车。

### 8.4 开始页/校准页按键闸门无效（P1-1，影响三关入口的 e2e 与盲人玩家）

- 根因：`installKeyGate`（1183–1204）在 window 捕获用 `stopPropagation()`；`player.js` 的 `onDown` 在 **同一 window** 冒泡注册（`player.js:328`）→ 同 target 的其他监听照跑。实测（audio-ui）：开始页按 W，`z 0→−1.32`，屏幕仍 start。
- 修法：`e.stopPropagation()` → `e.stopImmediatePropagation()`（keydown + keyup 同一 handler）；保留 `Space` 在 `isInteractive(e.target)` 上放行。
- 影响：只影响非 game 屏的按键；`player`/`input` 的监听本来就在 `screens` 之后注册（`screens.init` 82 → `player.init` 在 loadScene 后），capture 的 immediate 能拦住。e2e：开始页按住 W 1s，位置不动；校准页空格不敲杖。

### 8.5 其它顺带（不阻塞，按性价比）

| 项 | 修法 | 备注 |
|---|---|---|
| `S_NO_SIGN` 从没人播（tasks.onIntent 找不到牌直接 return，`tasks.js:192–193`） | 找不到牌时 `emit(SPEAK,{lineId:'S_NO_SIGN',priority:1})` | 已有录音；S3 可选牌很多，读空时会静默。S3 路线上读牌基本都能命中，P2 |
| `screens.enterResult` 不 `safeStopAll()`（887–900） | 开头 `safeStopAll()` | 早退（Esc）时上一句仍在播，S_END 会排队 |
| `voice.stopCurrent/stopAll` 不发 `SPEAK_ENDED` | 可不改；若要改，`stopCurrent` 发 `{lineId, interrupted:true}` 时 story 的 `onSpeakEnded` 要忽略 interrupted（否则会多跳一句） | 本次不依赖它 |
| `session` 超时/自动结算等待计时 | 未改；S3 用 `Infinity` 即可；计时含剧情是旧问题 | 别扩大范围 |
| `speakIntro` 的旧 `L_INTRO_01..03` | 由 6.4 统一跳过 | 三关都有 story；旧 ids 留在 lines.csv 不碍事 |

---

## 9. ⑧⑨ 测试：既有影响、新增单测、三关端到端

### 9.1 既有测试影响（先跑一次再改）

| 测试 | 现状 | 三关改动后 |
|---|---|---|
| `npm test`（7 个文件，35 条） | **35/35 通过**（审计时实跑，Node v24） | 不受影响；**新测试文件必须手加到 `package.json:8–9` 的两条显式清单**（test / test:coverage），CI 只看 `npm test` |
| `tests/world.test.js`（浏览器页，38 个 `ok()`） | 自造 TEST_SCENE，不读 content；38/38 基线报告 | 不受影响（`scene.load` 忽略未知顶层 `listening`；不改 world 代码）。建议顺手在页里加一条 `scene.load(scene3.json)` 的 `surfaceAt` 冒烟（可选） |
| `tests/intents.test.js`（浏览器页，不在 npm test） | — | 不受影响（`intents.cases.json` 未动） |
| `tests/dual-mode* · sound-* · subtitle · soundprint` | 35 条里 | 不受影响（不改这些模块） |
| `tools/e2e_smoke.mjs`（不在 npm test） | 走 S1：开始→校准→等 story→Esc→W→敲杖→读牌→teleport 绕行→到终点→等 20s 出结算 | **要小改**：① 等结算循环 40×500ms=20s 仍可能不够（L_SIGN_SLIP 15–17s + 0.4s）；建议改 40s/60s；② `resultText` 断言更新为新 S1 文案、`#t6-next` 可见且 href `?scene=scene2`；③ `state.afterReach` 仍应 3/3（不加 read task）——这是「S1 不加 `read_slip`」的回归锁；④ Esc 跳过剧情仍应成功（依赖 §8.2 的 guard） |

**没有既有测试会因 content 变更/新任务顺序而失败**（它们不读 content）。真正会「坏」的是人工/脚本流程：`e2e_smoke` 的 20s 等待、以及任何不 skip story 的脚本（会等 voice 自动推进 ~30–60s）。

### 9.2 新增 `tests/listening.test.js`（Node，`node --test`）

- 用例 = §3.7 的 1–16。要点：用真实 `content/scene3.json` 做 fixture；`session.init(); tasks.init(); listening.init()`；`session.start()` 后逐 tick：`bus.emit(PLAYER_MOVED,{x,z,heading,speed})` + `listening.update(dt,p)`；**不要用真定时器**（除 `await` promise 的微任务，如终章 `playOutro` 在 Node 下 fetch 失败会 resolve false）。
- 建议一个 `tick(ms, p)` helper：`for (let i=0;i<Math.round(ms/1000*60);i++){ bus.emit(PLAYER_MOVED,{...p}); listening.update(1/60, p); }`；`teleport(x,z,h)` 用 `player.teleport`（`player` 不需要 init；`teleport` 会读 scene 的 start；不设玩家 `speed` 也可，`speed` 由你传入的 `p` 决定）。
- 事件收集：`bus.on(EVENTS.TASK_DONE, p => ev.push(['task',p.taskId]))`、`SPEAK`、`SESSION_END`。`voice` 不起（没有 `voice.init` 的 SPEAK 订阅）→ 所有 `voiceIdle()` 立即 true；这正好覆盖「静音也能通」。
- 别忘了 `after`/`afterEach` 清理：`listening.dispose(); tasks.dispose(); session.dispose(); bus.clearAll(); scene.reset();`（`bus.clearAll()` 只在测试进程里用）。`node:test` 每个文件独立进程，但同文件多 test 共用模块——用 `beforeEach` 重建。
- 可选 `tests/story-lines.test.mjs`（若把 `normalizeLine/voiceLineIds` 导出）：纯函数测试字符串/对象/空 voice、去重；story 的 DOM 行为交给 e2e。

### 9.3 静态/数据校验（建议 `tools/check_scene3.mjs`，可无依赖 Node）

1. `scene3.json` 合法、id=`sipailou_last_beat`；`tasks` 里 `write_last_page` 是**最后一个 reach** 且 `line==='L_S3_RECORD'`；4 个 reach 的 `target` 都是 `[999,999]`；`bypass_barrier` 存在且是 avoid（且 `barrier` 障碍存在）。
2. `listening` 的引用闭合：stamps 的 `taskId` ∈ tasks、`signId` ∈ signs；`westGate.taskId`；所有 **台词 id** ∈ `lines.csv`（排除 `greenFx/recordFx/outro`）；`missing` 的 key = stamp ids；`hints` 的 `line`。
3. `story3.json`：`sceneId === 'sipailou_last_beat'`；intro/outro 每项有 `text` 字符串 + `voice`（string|null）；voice ∈ `lines.csv`；story1/321 同。
4. `scene1`：`tasks.length===3`、无 `read_slip`、有 `sign_slip`、`reach_teach.line==='L_SIGN_SLIP'`、`sign_slip` 在 `reach_teach` 4m 内。
5. 资产：`lines.csv` 每个 id 有 mp3（`assets/voice/{id}.mp3` 存在且非空）；scene3 的 emitters/lastening 音效在 `materials.MANIFEST` 且在 `assets/{amb,sfx}/`；`content/lines.json` 与 `lines.csv` 的 id→text 一致。
6. 几何（可沿用设计稿的抽查）：盲道长度/拐点、`sign_meian` 不在 `meian` 矩形内、四块听点牌在对应 zone 内、`nearestSign` 4m 读牌窗不重叠（对盲道采样）。

### 9.4 三关 e2e 方案（`tools/e2e_3act.mjs`，可基于 `e2e_smoke.mjs` 的 CDP 骨架）

**环境**：`python -m http.server 8000`（或 `tools/test_serve.py`）+ 无头 Edge/Chrome：`msedge --headless=new --remote-debugging-port=9333 --user-data-dir=<临时> --mute-audio --no-first-run http://127.0.0.1:8000/`。用 CDP `Input.dispatchKeyEvent`（真实按键）、`Runtime.evaluate`（读状态/teleport）。`--mute-audio` 下 AudioContext 仍走时钟 → `speak:ended` 正常。

**按键 helper**：`key(code,key,vk,modifiers=0)` 连发 `rawKeyDown`+`keyUp`；`hold(code,key,vk,ms)`；`tap4 = key('Digit4','4',52)`；`space`；`E=KeyE`；数字 3/2/1；`Enter`；`Escape`。**读牌、敲杖、E、数字码、Esc、Alt+1..4 全部用真实按键**；只有长距离走路用 `player.teleport(x,z,heading)` 缩短（并注明；留一条不 teleport 的「全程真实键」手动/夜间冒烟：S3 105m≈90s）。

**公共**：进游戏：`/?scene=...` → 等 `#t6-step-next` → 点 4 次下一步 → `#t6-start-btn` → 等 calibrate → 点 3 次 `#t6-cal-next` → `#t6-cal-finish` → 等 `#t6-story.on`（或直接 `__screens.show('game')` 仅用于无音频的快速单元探测）。事件采集：
```js
window.__ev=[]; ['task:done','speak','speak:started','speak:ended','session:end','intent','assist'].forEach(...)
```
`__story=import('/src/ui/story.js')`, `__voice`, `__player`, `__session`, `__tasks`, `__sipailou`(listening debug)。

**S3 直接入口（独立 profile，先测"不计分/不写 best"；新 profile 下 `localStorage` 为空）**
1. `/?scene=scene3` → 进入 game；断言：`#t6-story.on`，第 1 句是 `L_S3_IN_01` 的文本（声明）；**自动推进**：等 `speak:started L_S3_IN_01` 与 `speak:ended` 后 ~1s，`story.debugState().idx === 1`（不按键）；同时 `a11y.lastAnnouncement()` **不是**该句全文（双读已跳过，最新一条是「游戏开始…」不再出现/空）。
2. 剧情第 1 句真实按 Esc → `#t6-story` 关、`screen=game`、`session.isRunning()===true`。再验证 window 合成 Esc：先 `show('game')`（在 game 屏无效，要 reload 或 result→again）——最简 reload，重进 game 后 `window.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape',key:'Escape',bubbles:true,cancelable:true}))` → 仍 `game`、running（§8.2 的 guard）。然后真正的 Esc 跳完整段 intro。
3. **Alt 冲突**：`window.__soundDisplay` 就绪后，记录 `z/heading/getInput`；真 `Alt+Digit1` → 断言 `intent` 事件无新增、`player.getInput()` 全 false、位置不变、`__soundDisplay.accessibility.getState().subtitles===true`；Alt+2/3/4 同（不清字幕）。
4. **听点一（echo）**：`teleport(3.4,-42.6,0)`（读牌窗内、zone 内）→ 等 150ms → 真 `4` → 断言 `speak:started L_S3_HALL` 且 `listening.debug().stamps[0].read`；**语音占用排队**：读后马上真 `Space`（语音还在播）→ 断言 `stamps[0].phase` 仍 `idle`（queued 不是 fx）且未 TASK_DONE；等 `voice.isSpeaking()===false`（≤30s）→ 再等 `task:done listen_echo`（≤12s，含 6.8s fx）→ 恰好 1 次；`L_TASK_ECHO` 在 speak 列表；`a11y-live` 之后应见 `听印 1 / 3`。
5. **听点二（wind）**：`teleport(-29.5,-56,0)` → 150ms → `4` → `speak:started L_S3_PINE`；不按键；等 `voice.isSpeaking()===false` + `holdMs 1000` + 8s fx → `task:done listen_wind`（≤45s）；期间有一个「先动一下」场景可另测（按 W 200ms → hold 归零 → 结果仍在 1s 后成立）。可选负例：读后立刻真 Space 朝 pine 敲 → `PLAYER...` `CANE_PROBE pine` → `speak L_S3_DONT_KNOCK` 且不盖章（需站对朝向；halfAngle 180 只需撞 pine）。
6. **听点三（beat）**：`teleport(-40,-56,0)` → 150ms → `4` → 等 `speak:started L_S3_MEIAN`；等语音结束（~30s）→ 拍点自动开始 → 此时（`stamps[2].phase==='fx'`）真 `Space` → 断言无 `task:done listen_beat`；等 `phase==='armed'`（`__sipailou.debug()`）→ 真 `Space` → 等 `task:done listen_beat`（≤3s）；speak 列表尾部含 `L_TASK_BEAT`、`L_S3_ALL_STAMPS`。
7. **缺印西门（负向门控）**：此时 3 印齐会直接过；要测缺印就**另开一局**（或先只在 2 印时去西门）。推荐：在 echo+wind 完成后（beat 之前）`teleport(-49,-56,0)` → `4` → 断言 `speak` 含 `L_S3_WEST_MISSING`、`L_S3_MISS_BEAT`；等 6s（>5s 自动结算上限）→ 断言 `session.isRunning()===true`、`screen==='game'`、`task:done` 无 `write_last_page`；再回梅庵完成 beat → 再回西门 `4`。
8. **终章**：三印齐后在西门 `4` → `speak:started L_S3_WEST` → 等 `#t6-story.on`（约 13s + 3s green）→ 断言第一句仍是 `「绿灯，请通行。」` 且恰好一次 `L_S3_GREEN`（不出现「绿灯」两次的人声/字幕；若 `crossing_green` 含人声会在此暴露）→ **真 Esc 跳 outro** → 等 `task:done write_last_page`（≤5s）→ 等 `speak:started L_S3_RECORD` → 等 `session:end`（≤8s）→ 断言 `completed:true`、`tasksDone:5`、`tasksTotal:5`；`screen==='result'`。
   - 结果 DOM：`#t6-res-stats` 含「听印 3 / 3」，**不含「评级」/「得分」/「最佳成绩」**；`localStorage.getItem('blindbox.best.v1')===null`（新 profile）；`#t6-next.hidden===true`；`summaryText` 含声明（`a11y-live` 可读）；`resultLine` 为 S3 文案。
   - 额外：全程 **F 一次没按** → `sonar.getAttention()` 仍 6/6；`a11y-live` 无「任务完成」；TASK_DONE 顺序 = echo/wind/beat/…/write_last_page；无重复。
9. **重开**：点 `#t6-again` → `screen=game`，`listening.getStampProgress().done===0`，`west.phase==='idle'`，story 重播（或断言 `SESSION_START` 后重置）。
10. **静音/缺 mp3 分支**（可选第二遍）：`Network.setBlockedURLs(['*assets/voice/*'])` 后重载 `?scene=scene3` → 剧情靠超时自动推进（每句 ≤ 文本估算），三听点靠 `update` 计时仍可完成，结尾靠 5s 上限结算。**这一步会暴露 story 没有超时兜底 / voice fallback 不发 ended**——在 §4/§5 修完前不要期待通过。

**S1 → S2 → S3 串联（同一 profile，`/` 开始）**
- S1：`/` → 开始页 4 次下一步 → 耳机/开始 → 校准 → story（第 1 句 `L_S1_IN_01`，按 Esc 跳过）→ 真 W 1s 断言 z 减少（移动正常）→ `teleport(1.1,-5.6,0)` → `4` → `read_bikes_sign` done；`teleport(0,-6,0)` → `teleport(2,-6.5,0)` → `teleport(0,-9,0)`（触发 avoid 状态机 near→off→returned）→ `bypass_bikes`；`teleport(-15,-23,0)` → 等 `task:done reach_teach` → 等 `speak:started L_SIGN_SLIP` → **等它真的 `speak:ended` 再出现结算页**（断言 `session:end` 时刻 ≥ `speak:started` 后 ~13s；这是 `durationMs` 上限的回归！）→ `completed:true`、3/3；结果页有「评级」（S1 仍计分）、有「最佳成绩」、有 `#t6-next` 且 `dataset.href==='?scene=scene2'`、无「三格听印」。
- 点 `#t6-next`（或 `/?scene=scene2`）→ S2：story 7 句（第一句 `L_S2_IN_01`）→ Esc 跳过 → `teleport(0,-4,0)` → 真 `E` → 面板可见 → `E` 关；`teleport(0,-8.6,0)`、`teleport(0,-13,0)` 可省（不要求摸三牌）→ `teleport(0,-16,0)` → `E` → 真数字 `3`、`2`、`1` → Enter → 断言 `#t6-story.on` 开场为「咔哒。」（`L_S2_OUT_01`）；按 Esc 跳过 outro（或等自动：14 句 ~60s）→ `task:done braille_solved` → 等 `session:end`（**5s 上限**，因为没有 pendingEndLine；`L_S2` 的 TASK_DONE 后没有 line）→ `completed:true`、1/1；`#t6-next` → `?scene=scene3`；`blindbox.best.v1` 被写（S2 仍按现规则计分——若产品不想，另议，本次不改）。
- 点 `#t6-next` → 进入 S3（**经 next 的 `?scene=scene3` 入口**）→ 快速走完 8 的终章（或只验证 `screen=game`、`listening.debug().active===true`、故事开始）；再另用 1 的「直接 `?scene=scene3`」入口验证 boot。
- 全程 `console error=0`、`Runtime.exceptionThrown=0`、`HTTP≥400=0`（`assets` 全在时）。

**验收命令（实现者的顺序）**
1. `node --test tests/listening.test.js`（+ `npm test` 35+新）
2. `node tools/check_scene3.mjs`
3. `node tools/e2e_3act.mjs`（或分 `--only=s3`）
4. 人工：带耳机走一遍 S3 全程（不按 F、不看屏），确认回声/风声/点拍音色能区分、方向不要求精确、`crossing_green` 不重复、结算无评级无分数。

---

## 10. 风险 / 取舍 / 最可能踩的 5 个坑

### 10.1 五个最可能踩的坑（按概率 × 破坏力）

1. **`pendingEndLine` 的 5 秒上限**：S1 `reach_teach.line = L_SIGN_SLIP`（72 字 ≈15–17s）> `AUTO_END_MAX_MS=5000` → 读到第 5 秒就被结算页切断。修：`SPEAK_STARTED` 带 `durationMs`，session 用 `Math.max(5000, durationMs+2000)`（§4.5）；否则至少把 `AUTO_END_AFTER_START_MAX_MS` 设 15000。S3 则是 **`write_last_page` 的 TASK_DONE 必须在 outro 之后**，否则 5s 后把 12 句结局掐掉；`write_last_page` 必须最后且 `line=L_S3_RECORD`。
2. **`SPEAK_ENDED` 不可靠 + 双读**：`voice.stopCurrent`/TTS fallback 都不发 ended；80/107 条 mp3 还缺 → 当前 story 会卡第一句。必须「超时兜底 + TTS fallback 发事件 + `voice.isSpeaking()` 判语音毕」三手都上；同时「有 voice 的句子不 `a11y.announce`、`speakIntro` 不再播旧 `L_INTRO`、`enterGame` 的 announce 不和 intro 叠、S3 的 TASK_DONE 改听印 N/3」。注意 `a11y` 只在「voice 真能出声」时跳过；否则 `!S.audioReady` 时读屏用户会什么都听不到（可选：audio 不可用时仍 announce）。
3. **content 与代码对不上**：`story3.sceneId` 必须 = `sipailou_last_beat`（= scene3.id = STORIES key）否则 `playOutro` 静默 false；`crossing_green` **不能再含「绿灯，请通行」**（`story3.outro[0]` 已用 `L_S3_GREEN` 播）；`sign_meian` 已挪；`halfAngleDeg` 已是 180（别再写死 35）；`holdMs=1000`、`retryAfterMs=5000`；`write_last_page` 末位；`listening` 里 3 个不是台词的字符串（greenFx/recordFx/outro）。改 content 后要重跑 `check_scene3`。
4. **新音频/清单**：7 个新 sfx 不入 `materials.MANIFEST` → 合成 220Hz 嗡鸣（像故障）；`preloadVoice` 不加 listening/story/where 的 id → 每条首次播报现加载（可能 0.5–1s 延迟，甚至错过 `pendingEndLine` 的 5s 窗口）；80 条 mp3 没预渲染就上 e2e → 满屏「语音资源缺失」/ 卡 story。`materials.missingList()`、`voice.missingLines()` 要为空。
5. **状态残留 / 键盘 / 切图**：`listening` 的 `clock`/`fxEndsAt`/`epoch` 必须 `SESSION_START` 清、`SESSION_END` 不清（结算页还要读听印）；`TASK_DONE` 的 once-guard（`screens` 不去重）；`liveFx` 的 `audio.stopSource` 不清理就漏声源；`Alt+1..4`、剧情 Esc（真+合成两种）、`stopImmediatePropagation` 闸门、隐藏关 `collision` 在 `SCENE_LOADED` 时刷新——这四件是审计实测/复现过的，别当"顺手"跳过。

### 10.2 取舍 / 明确不做

- **不做 ±35° 朝向**：content 已把 `halfAngleDeg` 定为 180，代码按 `inCone` 走（恒真）；文案 `L_S3_HINT_ECHO` 已改成「在礼堂前，按空格，敲一下。」。若以后要"面向"，改 JSON 为 60 即可，且失败要即时 `retry`（代码已留）。
- **不做 `read` 任务**：S3 的 3 个 `listen_*` 是 reach 占位；S1 不加 `read_slip`（`tasksTotal` 保持 3，`e2e_smoke` 才不 3/4）。
- **不直接 `session.end()`**：`write_last_page` → `TASK_DONE` + `SPEAK L_S3_RECORD` → `pendingEndLine`（批评意见）。也不改 `tasks.js`。
- **不新增 schema 字段 / 不改 `contracts.js` 既有字段**：`listening` 与 `braille` 同法；`SPEAK_STARTED.durationMs` 只是可选新增。
- **S3 不计分**：`computeGrade` 不调、`writeBest` 不写、不显示 best/评级；保留「完成/用时/听印/敲键/被提示」；未完成句照旧。S1/S2 仍按原规则计分（若要 S2 也不计分，是产品决定，本次不改）。
- **story 的 `voice:null` 句**：当前 content 全部有 voice；代码仍要支持（无 voice → 逐字 + `a11y.announce` + 点击推进，不自动）。
- **`S_TIMEOUT`**：`timeLimitSec()` 对 S3 返回 `Infinity`（同时 `duration[150,600]` 继续作预期值）；否则 600s 会念 `S_TIMEOUT`（温和、不结束，但违背「S3 无时限」）。
- **隐藏关**：不改触发/文案；只修碰撞（§8.3）与（可选）Esc/键位收益。`?scene=scene3` 不在隐藏关的 `inTriggerScene()` 里（`dorm_to_teach` 限定），安全。
- **不测真实读屏/真机**：e2e 只到 DOM/aria-live 文本；`a11y` 双读规则用 `a11y.lastAnnouncement()` 断言；真读屏人工验收另列。

### 10.3 审计未做/限制

- 未在真实扬声器听感验证（只代码+无头 Edge 状态）；`--mute-audio` 下 audio 时钟可走但听不到音色；`hall_echo` 与 `meian_beats` 的时长/听感由音频作者负责。
- 未逐一运行 `world.test.html`（浏览器页）：38 为之静态 `ok()` 计数（playtest 报告 38/38）；`npm test` 是实跑的 35/35。
- 未验证真实读屏软件（NVDA/VoiceOver）下的 `a11y-live` 行为；未验证 Firefox/Safari。
- 新音频、`content/lines.json`（若采用）在审计时均不存在；`content/scene3.json` 的最终版以 task-9 落盘为准（本文按 02:03 版核对）。

---

## 附录 A：审计时已经落盘的 content 事实（02:03）

- `content/scene3.json`：`id=sipailou_last_beat`，`duration [150,600]`，6 tiles / 21 obstacles / 8 emitters / 8 signs / **5 tasks**。tasks 顺序：`bypass_barrier(avoid)` → `listen_echo/listen_wind/listen_beat(reach,[999,999],line L_TASK_*)` → `write_last_page(reach,[999,999],line L_S3_RECORD)`。listening = 3 stamps + barrier hint + allDone + westGate；echo `halfAngleDeg=180`，wind `holdMs=1000`，三个 `retryAfterMs=5000`。
- `content/story1.json`：6 句，voice `L_S1_IN_01..06`（`L_S1_IN_05` yunjian 陈老师）；`content/story321.json`：intro 7 / outro 14（`L_S2_*`；OUT_04–07、OUT_13 yunjian）；`content/story3.json`：intro 6 / outro 12（`L_S3_IN_01..06`，outro 第一句 `L_S3_GREEN`，其余 `L_S3_OUT_01..11`；OUT_03–06 yunjian）。
- `content/scene1.json`：加 `sign_slip (-15.2,-22.0, line L_SIGN_SLIP)`；tasks 仍 3 项，`reach_teach.line` 已改 `L_SIGN_SLIP`。
- `content/lines.csv`：107 条（旧 27 + 新 80）；含 `L_S3_WHERE_*` 7 条（102–108）、`L_S3_HINT_*` 4 条、缺章 4 条、录音 `L_S3_RECORD` 等。**无 `L_S3_OUT_12`**（outro 只 12 句）；`L_S3_GREEN` 是 outro 第 1 句；`L_TASK_BARRIER`/`L_TASK_ECHO` 等均在。
- `assets/voice`：只有旧 27 条 mp3；新 80 条缺。新 sfx 7 个（含 `spring_drip`）无文件。`assets/voice/manifest.json` 还是旧 27 条。
- 校验（本审计脚本）：`story1/321/3` 的 `voice` 全在 lines.csv；`scene3` 的所有台词引用在 lines.csv（仅 3 个非台词字符串例外，见 §3.5）；`scene1` 引用全在。

## 附录 B：当前行号速查（实现时对照）

| 文件 | 关键位置 |
|---|---|
| `src/main.js` | imports 14–54；boot 82–114；loop 384–427；`preloadVoice` 302–321；`loadScene` 329–350；window 入口 460–482 |
| `src/ui/story.js`（**469 行版，02:10**） | STORIES 25–29；state 52–56；init 60；`onSpeakEnded` 214–218；`onVoiceDone` 220–235；`normalizeLine` 245–254；play 258–273；renderLine 275–336；advance 338–358；goNext 360–372；finish 374–392；onKeyDown 396–418；playOutro 433–439；isActive 441；`hasStoryFor` 446–448；`voiceLineIds` 451–461；debugState 463–469（旧 408 行 v1 行号已过时） |
| `src/ui/screens.js` | imports 28–39；buildUi els 266–303；TASK_DONE 501–506；SESSION_END 533–535；enterGame 720–754；speakIntro 763–785；onGlobalKeyDown 864–881；enterResult 887–900；fillResult 902–935；computeGrade 955–969；resultLine 975–988；summaryText 990–995；finishSession 1003–1014；mergeStats 1034–1061；installKeyGate 1183–1204；start 链接 1344–1348；result 按钮 1404–1407 |
| `src/game/session.js` | 常量 34–37；timeLimitSec 82–87；maybeScheduleEnd 119–131；onTick 134–149；bind 151–199（TASK_DONE 159–165，SPEAK_STARTED 188–192，SPEAK_ENDED 194–198） |
| `src/game/tasks.js` | READ_RADIUS 35；complete 147–156；onMove 158–181；onIntent 189–209；isDone 260 |
| `src/speech/voice.js` | init 57–84；preload 109–132；loadOne 148–175；speak 217–244；playNow 251–286；startBuffer 289–316；drainQueue 319–323；fallbackTts 331–340；stopCurrent 342–348；stopAll 350–356 |
| `src/game/responder.js` | init 29–38；onIntent 46–84；WHERE 52–54 |
| `src/world/player.js` | init 241–260；CANE_REQUEST 301–311；PLAYER_MOVED 199–202；teleport 404–417 |
| `src/world/scene.js` | load 25–69；nearestSign 173–182 |
| `src/core/vec.js` | `inCone` 100–104；`absBearingTo` 95–98 |
| `src/audio/materials.js` | MANIFEST 36–39；preload 57–73；getSfxBuffer 302–304 |
| `src/audio/engine.js` | createSource 214–272；stopSource 303–309；playAmbience 367–383；playSfx 641–660 |
| `src/game/horror.js` | enter 216–261；reset 298–320 |
| `src/game/braille.js` | submitCode 334–363（playOutro→TASK_DONE 349–356） |
| `src/accessibility/accessibility-layer.js` | handleKeyDown 233–251；attachKeyboard 258–268 |
| `content/scene3.json` | tasks 57–63；listening 64–113 |
| `content/lines.csv` | 107 条；S3 从 57 行起；where 102–108 |
