# 核心运行时实现报告（task-11）

- 日期：2026-12-22 02:16–02:35（UTC+8）
- 范围：`src/game/listening.js`（新）、`src/main.js`、`src/game/session.js`、`src/speech/voice.js`、`src/game/responder.js`
- 未改：screens.js、story.js、content、materials.js、assets、tasks.js；未新增按键/任务类型。
- 结论：**已完成并通过验证**。`node --check` 5/5；`npm test` 显式清单 35/35；3 组临时 Node 断言（162 + 52 + 33 条）全过；无头 Edge 实测 S3：boot/预载 67 条 0 缺失 → 剧情自动推进 → 真 Esc 跳过不结算 → echo 语音未完排队、语音毕起 fx、6.8s 后 `listen_echo` 恰好一次；隐藏关 `SCENE_LOADED` 碰撞刷新 14 个 `h_*`、无 `bikes`。**无 console error / 页面异常。**

---

## 1. 改动清单

### 1.1 `src/game/listening.js`（新建，639 行）

只读 `scene.getCurrent()?.json?.listening`（无此字段即不激活，S1/S2/隐藏关自动休眠）。
导出：`init / update / reset / dispose / getStampProgress / voiceLineIds / debugState` + 测试纯函数 `inZone / isFacing / missingStampIds`；模块底部挂 `window.__sipailou = { debug: debugState, getStampProgress }`。

状态机（`update(dt,p)` 推进的 `clock`，**不用 setTimeout 计时**）：

| 听点 | 读牌 | 触发 | 盖章 |
|---|---|---|---|
| echo 大礼堂 | `INTENT read_sign` → `nearestSign(pos,4)===sign_hall` → `read` | `CANE_REQUEST` 在 zone(0,−42,r5) 内，`read && inZone && idle`；`isFacing` 走 `inCone`（JSON 180° ⇒ 恒真，改 60 立刻恢复面向门+即时 retry）；语音未完 → `queued`，语音毕且仍在区内才 `startFx` | `fx.ms=6800` 到点 `grant(listen_echo)` |
| wind 六朝松 | `sign_pine` | 读牌后 `update` 累计 `p.speed<0.05` 连续 `holdMs=1000`（`holdSec` 从 JSON 读）；`CANE_PROBE`/`PLAYER_BLOCKED` 命中 `pine` → `hold=0` + `L_S3_DONT_KNOCK`（2.5s 去抖）；离区 hold=0 | `fx.ms=8000` 到点 `grant(listen_wind)` |
| beat 梅庵 | `sign_meian` | 读牌 + 语音毕 + 在区 → 自动 `startFx`（`meian_beats` 6800）；到点只进 `armed`；`armed` 时第一次 `CANE_REQUEST` → `answer`（`answerFx` + 0.5s）→ `grant`；拍点中按 = 普通敲杖；`armed` 离区 → `idle`，回区自动重播 | `answer` 0.5s 到点 `grant(listen_beat)`，同时发 `L_TASK_BEAT` + `L_S3_ALL_STAMPS` |

- **听点区首入**发 `lines.zone`（一次）；**retry** `hintAt=0` 起算，`read && idle && inZone` 时 `hintAt=clock+retryAfterMs/1000`，到点播 `lines.retry` 并续期；失败动作（朝向失败、撞 pine）立即 retry + 重置 `hintAt`。
- **西门终章**：`sign_west` 的 `INTENT` → 缺印时按 stamps 顺序 `SPEAK missingLine + missing[每个缺的 id]`，**不盖章、不结算、`west.phase` 保持 idle**；三印齐 → 若 `bypass_barrier` 的 avoid 没被 tasks 完成则**补发一次** `TASK_DONE(bypass_barrier)` + `L_TASK_BARRIER`（`tasks.isDone` 为 true 则不补）→ `voice`（等 `L_S3_WEST` 播完 / 20s cap）→ `green`（`crossing_green` 3s）→ `outro`（`story.playOutro('sipailou_last_beat')`，resolve/跳过/失败都继续，期间 `update` 因 `story.isActive()` 不弹提示不盖章）→ `record` → `finishEnding()`：`record_click`（仅 `audio.isReady()`）→ `TASK_DONE(write_last_page)` → `SPEAK(L_S3_RECORD)`；**绝不直接 `session.end()`**，由 `session` 的 `pendingEndLine` 自动结算。
- **防重**：`grant` 先 `got=true` 再 emit；`finishEnding` 仅 `west.phase==='record'`；`onWestRead` 仅 `idle`；`bypass` 仅 `!tasks.isDone`；到 `done` 后读牌/敲杖无效果。每次 `TASK_DONE` 恰一次（162 条断言里逐条覆盖）。
- **重置 / 代际**：`SESSION_START`、`SCENE_LOADED` → `sync()+reset()`（epoch++、停 liveFx、clock=0、重建 st）；**`SESSION_END` 不订阅、不 reset**（`getStampProgress()` 在结算页仍可读）。outro promise 回调带 `epoch` 守卫（重开/切图后旧回调丢弃，已测）。
- **liveFx**：空间 fx（hall_echo/pine_hollow/meian_beats/meian_last_beat/crossing_green）用 `audio.createSource` 建，压入 `liveFx`，`update` 到 `stopAt` / `reset` 时 `audio.stopSource(id)` 并移除；无 AudioContext 时 `playFx` 直接 return，仍靠 update 计时完成。
- `voiceLineIds()` = 18 条（3 zone + 3 done + 3 retry + `L_S3_DONT_KNOCK` + barrier hint + allDone + west zone/missing/record + 3 missing），**不含** `greenFx/recordFx/outro`；全部 ∈ `content/lines.json`。
- `debugState()`：`active, sceneId, clock, epoch, stamps[{id,read,got,phase,hold,queued}], zoneSeen, hintsSeen, allDoneSpoken, west, liveFx`（含 audit 要求的全部字段 + 少量调试字段）。
- `getStampProgress()`：`{done,total,ids,missing}`（`ids`=已得听印 id，`missing`=尚缺 id；screens 只用 `done/total`）。

### 1.2 `src/main.js`（531 行）

- import `collision`（world）与 `listening`（game）。
- **boot 顺序**：`a11y.init()` → `story.init()` → `screens.init()`（原为 screens → a11y → story），story 的 window 捕获监听先注册，配合 screens 的 `story.isActive()` 守卫双保险。
- `braille.init()` 之后、`responder.init()` 之前 `listening.init()`。
- `SCENE_LOADED` handler：`collision.loadObstacles(scene.getCurrent()?.obstacles || [])`；`audio.isReady()` 时 `preloadVoice()` 补一次（同一 listener 里，位于 listening 的 `sync()` 之后 → `voiceLineIds()` 已是新场景）。**修掉隐藏关碰撞不刷新**（horror.enter/reset 都走 SCENE_LOADED）。
- 每帧循环：`braille.update(dt,p)` 之后 `listening.update(dt,p)`。
- `preloadVoice()` 新增：`listening.voiceLineIds()`、`responder.S3_WHERE_IDS`、`await story.voiceLineIds(s.id)`（try/catch）；原 base 15 + signs + tasks 保留。S3 实测加载 **67 条，missing 0**（base15+signs8+tasks5+listening18+where7+story18 去重后 67）。
- 既有 `armAudioUnlock` → `voice.attachContext` → `preloadVoice()` 的路径保留（“音频早于场景就绪”由 SCENE_LOADED 的补载兜底；“场景早于音频就绪”走原有 unlock 路径）。

### 1.3 `src/speech/voice.js`（531 行）

- 新增 `loadLineTexts()`：`init()` / `preload()` 时 fetch `./content/lines.json`（force-cache），`lineTexts: Map`；fetch 失败/无 fetch 不影响启动。`debugState()` 增 `texts`、`tts` 两个可读字段（旧字段不变）。
- **`fallbackTts(lineId, priority)` 重写**：缺 mp3 时读 `lines.json` 的真实文本 → `speechSynthesis`（zh-CN，rate .95）；**占住 `current`**（`isSpeaking()` 为真，排队/优先级/去重与 mp3 同一条链）；`speak()` 后同步发 `SPEAK_STARTED {lineId, priority, durationMs: max(1500, len*240+3000)}`；`onend` / `onerror` / 兜底 timer（`max(6000, 3000+len*250)`，到点先 `cancel()`）都会 `finish` 一次 → `SPEAK_ENDED` + `drainQueue()`。无文本/无 speechSynthesis → `console.warn` 返回 false，调用方继续队列。
- `playNow` 三条缺 mp3 路径（missing / !ctx / loadOne 失败）都改走 `fallbackTts(lineId, priority)`，不再“发完通用音就清 current”；失败时 `current=null; drainQueue()`；buffer `start()` 抛错也退到 TTS。
- `startBuffer`：`SPEAK_STARTED` 增 `durationMs = round(buf.duration*1000)`（既有 `lineId/priority` 不变）。
- `stopCurrent()`：先清 `current`（保证 `stop()/cancel()` 的异步 onend 不再发 ENDED，与旧行为一致）；`tts` → `clearTimeout(ttsGuard)` + `speechSynthesis.cancel()`；buffer → `stop()`+`disconnect()`。`stopAll` 不变（走 stopCurrent）。
- 既有 API 全部保留（init/attachContext/preload/speak/stopCurrent/stopAll/isSpeaking/currentLine/queueLength/missingLines/loadedLines/debugState/PRIORITY/lastSpokenLine/repeatLast）。

### 1.4 `src/game/session.js`（303 行）

- `timeLimitSec()`：`cur.id === 'sipailou_last_beat' || cur.json?.listening` → `Infinity`（S3 不再 600s 念 `S_TIMEOUT`；S1/S2 原逻辑不变）。
- `SPEAK_STARTED`：`autoEndAt = now() + Math.max(AUTO_END_MAX_MS, durationMs + 2000)`（无 `durationMs` 的旧事件仍 5000 兜底）。S1 `L_SIGN_SLIP` 18.9s 不再被 5s 截断（Node 断言用 `durationMs:15000` 验证 6s/16s 仍在跑、ENDED 后 0.4s 才结算）。

### 1.5 `src/game/responder.js`（142 行）

- import `scene`；`export const S3_WHERE_IDS`（7 条）；`export function whereLine()`：非 S3 → `S_WHERE_AM_I`；S3 按 audit §7 的 7 个圆形/矩形区域 → `S3_WHERE_WEST / MEIAN / PINE / LANE / HALL / AVE / GATE`。`WHERE_AM_I` case 改用 `whereLine()`。
- `debugState` 不变；default export 增 `whereLine, S3_WHERE_IDS`。

---

## 2. 对 audit 的核对：发现并修正的 4 处（重要）

1. **`tasks.isDone('listen_echo') === true` 不成立（audit §3.7 #2 有误）**。`tasks.isDone` 只看 tasks 自己 `complete()` 写入的 `doneIds`；听点 `TASK_DONE` 是本模块 `emit` 的，tasks 不订阅，所以 `tasks.isDone('listen_echo'/'wind'/'beat'/'write_last_page')` 永远是 false，只有 tasks 自己完成的 `bypass_barrier` 会 true。**权威完成信号 = `TASK_DONE` 事件 / `session.getStats().tasksDone` / `listening.getStampProgress()`**。未改 `tasks.js`（不在范围）。`listening.onWestRead` 用 `tasks.isDone(avoid.id)` 判「avoid 是否由 tasks 完成」是成立的（avoid 正是 tasks 自己 complete 的）。
2. **20s `voiceCapAt` 与长牌文冲突（audit 内部矛盾）**：audit 一边写“读牌+20s 上限”，一边写 e2e 等 `L_S3_MEIAN` “~30s 语音结束→拍点自动开始”。实测 mp3（48kbps/6KB/s，buffer.duration 与字节数吻合：`L_S3_HALL` 115200B=19.2s 已验证 durationMs=19200）：
   `L_S3_MEIAN` 201888B ≈ **33.6s**、`L_S3_PINE` 169776B ≈ **28.3s**、`L_SIGN_SLIP` 113328B ≈ 18.9s。
   若 20s 硬切，beat 会在牌文念到 20s 时自动起拍、wind 也会提前 hold。**修法**：`voiceIdle(s)` 到 20s 时若 `voice.isSpeaking()` 且 `voice.currentLine() === s.signLine`（念的还是这块牌自己的牌文）→ 续一个 20s 窗口（每个听点最多续 2 次，总 60s）；念别的句/续满 → 照旧放行。`signLine` 在 `onIntent` 读牌时从 `sign.line` 记下。Node 假音频 35s 测试验证：21s/26s 仍 idle，语音 ended 后才起 fx→armed→cane→grant。
3. **e2e 配方坑（不是代码 bug，但会影响 e2e 时序）**：`teleport(3.4,-42.6)` 在盲道外 3.45m，`player.checkDeviation` 每 6s 发一次 `ASSIST S_DEVIATION`（URGENT）→ 语音队列被 `S_DEVIATION` 灌满（实测一次跑出 7 条 hints），读牌后 `L_S3_HALL` 被排在 S_DEVIATION 后面、echo 的 queued 要等队列都空/20s cap 才起 fx（仍只完成一次，但 `voice.isSpeaking()===false`/`task:done` 的时限断言会不稳）。
   **建议**：echo 用 `teleport(0,-42,0)` —— 在盲道中线上（不偏离）、在 echo zone（圆心）、离 `sign_hall` 3.45m（<4m，`nearestSign` 仍是 sign_hall）。实测该位置：`L_S3_HALL` 立刻起播（19200ms）→ 立刻空格 → `queued:true` 且 `phase:'idle'` → 语音毕下一帧 `phase:'fx'` → 6.8s 后 `task:done listen_echo` 恰一次 → progress 1/3、tasksDone 1、liveFx 回 0。wind(-29.5,-56)/beat(-40,-56)/west(-49,-56) 都在盲道上，无需改。
4. **`answerFx` 走空间声源**：audit §3.3 代码是 `playFx(trig.answerFx || 'meian_last_beat', s.def.fx, 0.7, 500)`，`s.def.fx.pos` 存在 → 我的 `playFx` 走 `createSource`（从梅庵位置出声）；`implementation/audio.md` 写“无 pos → 走 playSfx”只是它的假设。按 audit 骨架保留空间化（更合理：最后一拍来自拍点位置）；两者都出声，仅空间化差异。

其它较小取舍（不影响行为）：`init()` 里 `sync(); reset();`（audit 只写 sync；这样“场景已载入再 init”也能直接工作，`SESSION_START/SCENE_LOADED` 仍会重置）；`onPineHit` 在 `story.isActive()` 时不打断剧情；`finishEnding` 的 `record_click` 包 `audio.isReady()` 判断（避免 Node/静音时 `playSfx` 的 warn）；`getStampProgress` 多回一个 `missing` 字段（screens 只读 done/total）。

---

## 3. 验证证据

### 3.1 静态

- `node --check src/game/listening.js src/main.js src/game/session.js src/speech/voice.js src/game/responder.js` → **5/5 OK**（Node v24.22.3）。
- `npm test` 的显式清单（7 个 test 文件）→ **35/35 pass**（改动前后一致）。
- 无参数 `node --test` 会把两个**浏览器页测试** `tests/world.test.js`、`tests/intents.test.js` 也当 Node 测试跑 → 35 pass / 2 fail（`document is not defined`）；**改前基线就如此**，与本次改动无关，`npm test` 不包含它们。

### 3.2 临时 Node 断言（未提交，已删）

1. `_tmp_listening_check.mjs`（真实 `content/scene3.json` fixture + `session/tasks/listening` 全接线 + 假时钟；**162 断言全过**）：inZone 边界 / isFacing 180° 与 60° / missingStampIds / voiceLineIds(18) 排除 fx&outro；echo 正常/未读/区外/重读跨区/朝向失败/防连敲/事件顺序（TASK_DONE 先于 SPEAK）；retry 5s 提示与重复；wind 站定 1.0s 阈值、走动清零、离区清零、CANE_PROBE/PLAYER_BLOCKED pine 清零+去抖、其他障碍不触发、未读不盖章；beat 自动起拍、拍点中按无效、armed 离区清、重进重播、armed 敲→0.5s→1 次完成+allDone(3/3)；barrier hint 一次性；缺印西门（`L_S3_WEST_MISSING`+`L_S3_MISS_BEAT` 按序、6s 不结算、progress 2/3）；三印西门→bypass 补发→voice→green→outro→record→write_last_page→L_S3_RECORD→5s 后 SESSION_END（completed 5/5，仅一次）；avoid 已由 tasks 完成不重复补发；不绕过 avoid 直接走西门则补发一次；重开清状态且旧 outro promise 被 epoch 丢弃；S3 700s 不念 S_TIMEOUT（S1 61s 仍念作对照）；S1 durationMs 15s 的 6s/16s 仍在跑、ENDED+0.4s 才结束；无 durationMs 旧事件仍 5s；responder 7 区 whereLine + 非 S3 fallback。
2. `_tmp_voice_check.mjs`（假 `window.speechSynthesis`/`SpeechSynthesisUtterance` + 假 `fetch` 读真实 lines.json + 假 AudioContext；**52 断言全过**）：107 条文本加载；缺 mp3 → TTS 读真实文本（`L_S3_RECORD`）、同步 `SPEAK_STARTED{durationMs=len*240+3000}`、`isSpeaking`、onend→ENDED；同级排队→drain；`stopCurrent` cancel+不发 ENDED+迟到 onend 忽略；**6s+ 兜底 timer 到点自动 ENDED**；无文本返回 false；buffer 路径 `durationMs=buffer.duration*1000`（12.34s→12340）、stopCurrent 停源；`session` 收到该 `SPEAK_STARTED` 后 13s/14s 仍在跑、14.34s 才 end；S3 700s 无 S_TIMEOUT。
3. `_tmp_voice_listening_check.mjs`（假 AudioContext 真 buffer + 真 voice.init/preload；**33 断言全过**）：echo 语音（12s buffer）播放中空格 → `queued=true, phase=idle`；语音 ended 后下一帧 `fx`；wind 语音播放中 hold 恒 0，语音毕后才 1.0s 累计→fx；**beat 35s buffer：21s/26s 仍 idle（续窗生效），ended 后才自动 fx→armed→cane→0.5s→done**；`liveFx` 无 AudioContext 时为 0。

### 3.3 无头 Edge（本机 CDP，真键盘/真 AudioContext；测试脚本临时、已删）

- **boot `?scene=scene3`**：`readyState complete`、无 console error/异常；`sceneId=sipailou_last_beat`、`collision 21`、`listening.active=true`、`stamps 3`、`voiceLineIds 18`、`S3_WHERE_IDS 7`、`story.hasStoryFor=true`、`voice.debugState().texts=107`；`screens.show('game')` → SESSION_START → `running=true`、`listening.epoch 2→3`、`storyActive=true`。
- **完整 S3 真实流程**（导航 → 真鼠标点击解锁 → show('game')）：`audioReady=true`、`voice.ready`、**预载 67 loaded / 0 missing**；`L_S3_IN_01` 8304ms 自然播完 → 480ms 后 story **自动** `idx 0→1`（`L_S3_IN_02`，无需按键）；真实 Esc（CDP rawKeyDown）→ `storyActive=false`、`screen=game`、`session.isRunning()===true`（不结算）；`teleport(0,-42)` → zone 提示 1 次 → 发 INTENT read_sign → `speaking=L_S3_HALL`、`durationMs=19200` → 立刻真空格 → `phase idle, queued true` → 语音 ended 后 `phase fx` → `task:done listen_echo` 恰 1 次 → `progress 1/3`、`tasksDone 1`、`liveFx 0`、`audio sources 8`、`audioMissing []`、**ERRORS []**。
  - 对照：若 `teleport(3.4,-42.6)`，同流程会出现 7 条 `S_DEVIATION`（hints=7）灌队列，echo 仍只完成一次但明显延后（FINAL clock≈37–40s）；故建议 e2e 用 `(0,-42)`（见 §2.3）。
- **隐藏关碰撞 + 切图**（boot 后 fetch 各 scene JSON → `scene.load` + `bus.emit('scene:loaded')`）：`scene3→horror`：collision **14 个 h_\***、`bikes=false`，listening `active=false`；→ `scene1`：5 个含 `bikes`，listening inactive；→ `scene3`：21 个，listening 恢复 `active=true`、3 stamps。**ERRORS []**。

---

## 4. 未做 / 剩余风险

- **未改 `tasks.js`**：`tasks.isDone` 对 listening 的占位 reach 仍为 false（见 §2.1）；不要用 `tasks.getProgress()` 判 S3 听印，用 `listening.getStampProgress()` / `session.getStats().tasksDone`（e2e 注意）。
- **bypass 补发不回写 `tasks.doneIds`**：补发后若玩家在结算前又实际触发 tasks 的 avoid 状态机，tasks 会再发一次 `TASK_DONE(bypass_barrier)`；`session` 用 `doneTaskIds` 去重（终局仍是 5/5、不受影响），但 `screens.S.stats.tasksDone` 不去重会 +1（仅局内状态行可能短暂 6/5，结算 payload 来自 session）。概率很低（需三印后不回西门、绕回围挡再回盲道）；彻底修需 tasks.js，超出范围。
- **真实长牌文（33.6s）的续窗**只在假 buffer（35s）验证，未用真 `L_S3_MEIAN` 完整跑完 beat 终章；按字节估算的真实时长与假测试吻合（19.2s 的 HALL 已验证 durationMs 一致）。建议 lead 的 e2e 对 beat 按「等 `speak:ended L_S3_MEIAN` 后再等 `phase==='fx'`」断言（我的续窗会让它在语音毕才起拍点；不要期待 20s 时自动开始）。
- `answerFx` 空间化与 `audio.md` 文字假设不同（见 §2.4），只是声像差异；若要求非空间，改一行 `playFx(..., null, ...)` 即可。
- 未跑：全浏览器 S3 终章（green→outro→record→SESSION_END 全链只有 Node 事件测试）、真实读屏、Firefox/Safari、隐藏关实际走位（只验证了 collision 数据切换）。全链 Node 断言通过（含 SESSION_END 5/5、一次、听印仍可读、重开清空）。
- `node --test` 无参数时 2 个浏览器页测试失败为基线即有；`npm test` 35/35 不受影响。
- 本报告之外**没有**遗留临时脚本/文件（`_tmp_*.mjs` 已删）。
