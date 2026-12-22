# 第三关音频资产实施记录（task-10）

- 负责人：audio-assets
- 日期：2026-12-22
- 写入范围（仅这些）：`AI-TY-3act/assets/**`、`AI-TY-3act/src/audio/materials.js`、`implementation/audio.md`
- 未改动：`content/`、其他 `src/`、`assets/voice` 里原有 27 个 mp3
- 结论：**语音 107/107，音效 7/7，`materials.js` 兼容 mp3/wav，全部校验 ALL PASS，无失败需重试**

---

## 1. 交付结果

### 1.1 语音（`content/lines.csv` → `assets/voice/{id}.mp3`）

| 项 | 结果 |
|---|---|
| lines.csv | 107 条（id 无重复；表头 `id,text,voice,scene`） |
| 原已有 mp3 | 27 个，**未覆盖、未重出**（mtime 仍为 2026-12-21 23:19:13） |
| 本次新合成 | **80 个**（S1 7 / S2 21 / S3 52），mtime 02:11:36–02:15:37 |
| 现在 mp3 | **107 个**，`assets/voice` 共 3.69 MB（3,869,136 B） |
| manifest.json | 107 条（18,222 B），`text / hash / voice` 与 lines.csv 完全同步 |
| 失败 | **0**（`tts_build.py` 内置每条 3 次重试；本次一次跑通，无需手动重试） |
| 空文件 / 过小 / 坏帧头 | 0 / 0 / 0（最小 mp3 7.7 KB） |

执行命令与结果：

```powershell
$py = 'C:\Users\Zhang\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'
cd AI-TY-3act
& $py tools/tts_build.py
# 台词共 107 条，需要合成 80 条
# 完成：新增/重出 80 条，跳过 27 条，失败 0 条
# assets/voice 总体积：3.69 MB（107 个文件）   ← exit 0
& $py tools/tts_build.py --list
# 完成：新增/重出 0 条，跳过 107 条，失败 0 条  ← 幂等，说明 manifest 已同步
```

- 音色：沿用 lines.csv 的 `voice` 列（绝大部分 xiaoxiao；陈老师/磁带/旧盲文为 yunjian）。
- 新 id 覆盖：`L_S1_IN_01..06`、`L_SIGN_SLIP`；`L_S2_IN_01..07`、`L_S2_OUT_01..14`；`L_S3_IN_01..06`、`L_S3_GREEN`、`L_S3_OUT_01..11`、8 块牌（`L_S3_GATE…L_S3_WEST`）、任务/提示/缺章/录音/where 等。
- manifest 结构未变（`{id: {hash, voice, text}}`，hash = `sha256(text)[:16]`），旧 27 条内容原样保留。

### 1.2 第三关 7 个音效（WAV，44.1 kHz / 16-bit PCM / mono）

| 文件 | 时长 | 峰值（dBFS） | RMS（dBFS） | 大小 | 用途 |
|---|---:|---:|---:|---:|---|
| `assets/amb/spring_drip.wav` | 12.000 s | 0.620（-4.15） | 0.0897（-20.9） | 1,034 KB | 涌泉池水声，**无缝循环** |
| `assets/sfx/hall_echo.wav` | 6.800 s | 0.920（-0.72） | 0.0745（-22.6） | 586 KB | 大礼堂：敲一下 → 还半拍 → 三下渐弱 + 长混响 |
| `assets/sfx/pine_hollow.wav` | 8.000 s | 0.800（-1.94） | 0.2715（-11.3） | 689 KB | 六朝松：空树腔风，一次明显起伏 |
| `assets/sfx/meian_beats.wav` | 6.800 s | 0.900（-0.92） | 0.0920（-19.8） | 586 KB | 梅庵点拍：3 拍 → 2 拍 → 1 拍 |
| `assets/sfx/meian_last_beat.wav` | 0.600 s | 0.920（-0.72） | 0.1472（-16.6） | 52 KB | 接上的最后一拍（与点拍同音色） |
| `assets/sfx/crossing_green.wav` | 3.000 s | 0.860（-1.31） | 0.1655（-15.6） | 258 KB | 两声过街提示（**纯提示音，无人声**） |
| `assets/sfx/record_click.wav` | 0.600 s | 0.880（-1.11） | 0.0594（-24.5） | 52 KB | 录音键：按下 → 锁扣 → 磁带起转 |

WAV 合计 **3,334,268 B（3.18 MB）**。全部为 16-bit PCM mono、44100 Hz、无削波样本（最大 int16 30146 < 32767）、|DC| < 1e-3、无 NaN/Inf。
**全部是合成拟音**（不是实景/历史录音；未使用古琴、校歌、非遗或真实路口采样）。

生成脚本（可复现，固定随机种子）：

- `AI-TY-3act/assets/_audio_src/make_sfx.py` —— 唯一的 WAV 生成器（numpy + wave，零第三方音频库）
  - `python assets/_audio_src/make_sfx.py` 重出全部；`--only hall_echo pine_hollow` 只重出指定项
- `AI-TY-3act/assets/_audio_src/check_audio.py` —— WAV/语音/HTTP 静态路径校验
- `AI-TY-3act/assets/_audio_src/validate_assets.mjs` —— MANIFEST / `materials.preload()`（mock）/ lines↔voice / scene3 引用校验

> `_audio_src/` 只是可复现的来源脚本，不在 `MANIFEST` 里，不影响网页加载。

---

## 2. 音效生成参数与时间轴

公共约定：SR = 44100；内部 float64 合成 → 归一化峰值 → 四舍五入写 `<i2` PCM；一阶相位/包络均确定性（`np.random.default_rng(seed)`）。
峰值策略：sfx 峰值 0.80–0.92（-1.94 ~ -0.72 dBFS，留 ≥0.7 dB 余量）；amb 峰值 0.62（-4.15 dBFS，水声是底噪，峰值留给水滴）。
所有一次性音效首尾 sin²/cos² 淡入淡出，首尾样本为 0；循环音效不做首尾 fade。

### 2.1 `spring_drip` —— 12.0 s 循环水声（amb）

- 长度：12.0 s = 529,200 帧。
- 水床：380–3600 Hz 带通噪声（0.083 Hz 慢呼吸）× 0.44 + 120–620 Hz 低音鼓泡（慢随机包络 4.2 Hz 成团）× 0.58；整体 RMS 定在 0.085。
- **无缝循环**：水床多生成 0.45 s，首 0.45 s 与尾部做**等功率**交叉淡化
  `out[:xf] = bed[:xf]*sqrt(w) + bed[n:n+xf]*sqrt(1-w)`（w = i/xf）；不是淡到静音。
- 事件全部按**环形时间取模**写入（跨接缝的水滴尾巴自然出现在开头）：26 颗主水滴（f 1350–2300 → 0.52–0.68× 下滑，decay 34–58/s，amp 0.09–0.24，splash 0.05–0.16；35% 带一个水面回弹小声）＋ 55 颗低音小鼓泡（300–620 Hz，amp 0.025–0.07）＋ 42 个细碎水花 tick（2.2–7 kHz，amp 0.008–0.025）。
- 实测：接缝跳变 `|y[0]-y[529199]| = 0.00162`，远小于相邻样本差 p99 = 0.0762（中位 0.0160）；首 0.1 s RMS 0.1050、末 0.1 s RMS 0.0892、全体 0.0897；100 ms RMS 最小 0.0511（无死寂、无接缝爆音）。
- 频段能量% [<120, 120–800, 800–2k, 2–5k, 5k+] = **[1.8, 54.0, 23.3, 16.9, 4.0]**。
- 接入：`scene3.json` 的 `e_spring` 已是 `loop:true, gain:0.28`，`createSource` 会把 `src.loop` 设为 true，可直接循环。

### 2.2 `hall_echo` —— 6.8 s 大礼堂回响（sfx）

- 5 下干声（同一 `_hall_knock` 音色，亮度/幅度递减）：
  | 事件 | 时刻 | 幅度 | 亮度 |
  |---|---:|---:|---:|
  | 干敲 | 0.040 s | 1.00 | 1.00 |
  | 还半拍（+0.30 s） | 0.340 s | 0.62 | 0.72 |
  | 再下 1 | 1.300 s | 0.50 | 0.60 |
  | 再下 2 | 2.150 s | 0.38 | 0.52 |
  | 再下 3（末次） | 3.000 s | 0.27 | 0.44 |
- 干敲：86 / 163 / 297 / 514 / 780 / 1180 Hz 阻尼正弦 + 700–5200 Hz 短噪声 click（decay 150/s），2 ms 起音，tanh 软饱和；`0.55 s` 长度内收尾。
- 混响 IR：长度 4.6 s，25 ms 预延迟 + 8 个早期反射（13/26/41/58/79/104/137/171 ms）+ 3 层扩散尾：
  - 70–900 Hz：RT60 ≈ 8.0 s；700–2600 Hz：RT60 ≈ 6.0 s；2200–6500 Hz：RT60 ≈ 3.2 s（暗长尾，高频先没）
  - 单位能量；湿声能量 = 1.35 × 干声能量；最终 `0.80 × dry + wet`，末端 0.35 s 收干净 → 峰值 0.92。
- 实测（10 ms RMS 包络）：
  - 4 个回响窗峰值/前段峰值 = **1.49× / 1.41× / 2.09× / 2.38×**（在 0.34 / 1.30 / 2.15 / 3.00 s 可辨）；
  - 干敲（0.04–0.05 s）为全场最强点；5.5–6.5 s 尾音 RMS 0.00447（-47.0 dBFS），6.0–6.7 s 0.00261（仍可测、在衰减）；
  - 末 50 ms 包络 0.0001 < 5% 峰值（不截断）；频段% **[43.6, 47.5, 3.8, 4.0, 1.1]**（低中频为主；297/514/780/1180 Hz 成分保证小喇叭也听得到敲击点）。
- 接入：一次性，`loop:false`；`fx.ms = 6800`，`fx.pos=[0,-48.5]`，gain 0.6（content 已定）。
- 备注：时间轴按 task-10 的「约 6.8s」；相比 scene3-design 草稿的“300ms 后再三下”把后三下放宽到 1.30/2.15/3.00 s，使长尾能真正拖到 6.8 s，且回声节奏仍清晰可数（0.30 s 先“还半拍”）。

### 2.3 `pine_hollow` —— 8.0 s 六朝松空树风（sfx）

- 阵风包络：`0.10 + 0.90·exp(-((t-4.05)/1.22)²) + 0.16·exp(-((t-6.45)/0.72)²)`，再乘 0.85–1.15 的慢随机起伏。
- 层次：110–640 Hz 空腔主体 ×0.42 + 4 个窄带腔体共鸣（150–212 / 238–318 / 360–472 / 590–760 Hz）×0.34；气柱“呜呜”音 f0≈168 Hz（±13 Hz@0.085 Hz + ±5 Hz@0.23 Hz 缓慢游移，1–5 次泛音）×0.22×gust^1.6；远处叶声 1700–5200 Hz ×0.19×gust²×4 Hz 颤动。
- tanh(×1.6) 软饱和 → 70 ms 淡入（0.70 s 淡入段）/1.35 s 淡出 → 峰值 0.80（RMS 0.2715；持续风声的 RMS 偏高是刻意的，gain 0.6 用于三个听点之一）。
- 实测：主起伏峰在 **4.25 s**（0.25 s 平滑包络）；>75% 峰值的平滑包络只有 **1 段**（单次明显起伏）；起头 0.15–0.5 s 仅 0.21×峰值；末尾 0.2 s < 12% 峰值。
- 频段% **[3.8, 82.5, 10.9, 2.0, 0.8]**（120–800 Hz 空腔风占 82.5%；高频叶声极轻，5k+ 仅 0.8%）。
- 接入：一次性 `fx.ms=8000`、gain 0.6（`loop:false`）。

### 2.4 `meian_beats` —— 6.8 s 梅庵点拍 3+2+1（sfx）

| 组 | 时刻（s） | 相对幅度 |
|---|---|---:|
| 三拍 | 0.85 / 1.60 / 2.35 | 0.86 / 0.82 / 0.78 |
| 两拍 | 3.65 / 4.40 | 0.86 / 0.80 |
| 一拍 | 6.05 | 0.92 |

- 组内拍间隔 **0.75 s**；组间静空 **1.30 s / 1.65 s**（前组末拍到后组首拍）；最后一拍 6.05 s，尾音在 6.7 s 前收尽，文件 6.8 s。
- 单拍音色：440 Hz 主音 + 非谐泛音 1.52×/2.36×/3.31×（木质感）+ 110 Hz 木体 + 800–5000 Hz 极短 click（decay 150/s）；衰减 14/s，tanh 软饱和；**合成木/拍点拟音，不是古琴录音**。
- 实测拍点（10 ms RMS 包络峰）≈ **0.85 / 1.60 / 2.35 / 3.65 / 4.40 / 6.05 s**；相对强度 [0.92, 0.88, 0.83, 0.92, 0.86, 1.00]；结构检定为 **3 / 2 / 1**；频段% [28.9, 60.0, 4.4, 4.3, 2.4]。
- **为什么不是设计草稿的 420 ms 拍距 / 760 ms 组距**：`content/scene3.json` 的 beat 听点 `fx.ms=6800`、`trigger.fxMs=6800`，按 `implementation/audit.md` §3.4 的状态机，`fx` 会在 6.8 s 到点后才进入 `armed`，第一次 `CANE_REQUEST` 才允许接最后一拍。若按 420/760 ms，3-2-1 约 3.3 s 就结束，后面 3.4 s 空等才接受输入，玩家会以为“按早了/没反应”。因此把三组拉宽铺满 6.8 s，让**最后一拍落在 6.05 s**，尾音结束≈6.7 s，`armed` 在 6.8 s 正好打开 → 玩家自然接上 `meian_last_beat`。仍是 3 拍、2 拍、1 拍、组间留白清晰。请保持 `fx.ms=6800` 与音频一致；若要改 ms，请同步通知。
- 接入：`meian_beats` 使用 `fx.pos=[-40.5,-58.4]`，gain 0.62（content 已定）；`answerFx = meian_last_beat`。

### 2.5 `meian_last_beat` —— 0.6 s 接上的最后一拍（sfx）

- 与 `meian_beats` 同一 `_wood_beat(f0=440)` 音色，略厚（body 1.22、bright 1.08、0.60 s、seed 321）→ 峰值 0.92。
- 实测：起音在 0 ms；前 10 ms RMS 0.575，0.25–0.5 s 已明显衰减；频段% [36.2, 55.3, 3.8, 3.0, 1.7]。
- 时长按 task-10 取 **0.6 s**（scene3-design 草稿写 0.5 s；audit 的 answer 状态窗 `+0.5 s` 到点即 grant，最后 0.1 s 小尾音会压在任务语音起头，音量很小，不冲突）。
- 接入：`trigger.answerFx`；`playFx(answerFx, ..., 0.7, 500)` 无 pos → 走 `playSfx`。

### 2.6 `crossing_green` —— 3.0 s 两声过街提示（sfx，**无人声**）

- 两遍完全相同的双音提示，起点 **0.18 s / 1.65 s**；每遍 = A5 **880 Hz**（0.185 s）→ E5 **659.25 Hz**（0.60 s），4 ms 起音、指数衰减（9.0 / 6.2 /s）、2–4 次泛音（铃音感）。
- 实测活动区间：[0.17–0.84] 与 [1.64–2.31]（10 ms RMS 包络 > 6% 峰值并合并 <250 ms 间隙）；两遍之间静空 0.80 s；3.0 s 前收干净。频段% [0.0, 61.3, 38.1, 0.6, 0.0]（全在 800–2 kHz 以下，不走极高频）。
- **不含任何人声/语音**：`「绿灯，请通行。」` 由 `L_S3_GREEN` 的 mp3 负责（story3.outro 逐句播），避免同句读两遍；`crossing_green` 只管“嘀—咚”提示。
- 接入：`westGate.greenFx`，`playFx(name, {pos: zone.pos}, 0.7, 3000)` → 有 pos → `createSource` 空间声源，`loop:false`。

### 2.7 `record_click` —— 0.6 s 录音键（sfx）

- 0.018 s：主触点噪声（1300–6000 Hz，decay 170/s）+ 165/295 Hz 低频“咚” + 2320 Hz 塑料键帽 ping；
- 0.112 s：锁扣到位第二声（1100–4800 Hz + 218 Hz）；
- 0.15–0.60 s：很轻的磁带机构起转（500–3200 Hz 带噪 + 76→102 Hz 电机 gliss）；
- 末 0.16 s 淡出 → 峰值 0.88。
- 实测：主瞬态在 **0.020 s**（前 50 ms RMS 0.178），尾部机构声 RMS 0.0149；频段% [7.0, 57.9, 4.4, 18.9, 11.8]（click 的 2–5 kHz 质感在）。
- 接入：`westGate.recordFx` → `audio.playSfx('record_click', {gain: 0.7})`；随后 `TASK_DONE(write_last_page)` + `SPEAK L_S3_RECORD`（content 已定）。

---

## 3. `src/audio/materials.js` 改动（只改这一个 src 文件）

**之前**：`MANIFEST` 只有 `amb: 4 个` + `sfx: 3 个`；`loadOne` 写死 `const EXT = '.mp3'`，新 wav 会 404 并被记为 missing。

**现在**（`src/audio/materials.js` L35–111 附近）：

1. `MANIFEST` 保留旧名字与顺序，追加新名字（`spring_drip` 进 amb；其余 6 个进 sfx）：
   ```js
   amb: ['traffic_low', 'crowd', 'wind', 'bike_bell', 'spring_drip'],
   sfx: ['blocked', 'success', 'hint', 'hall_echo', 'pine_hollow', 'meian_beats',
         'meian_last_beat', 'crossing_green', 'record_click']
   ```
2. 新增 `MP3_EXT = '.mp3'`、`WAV_EXT = '.wav'`、`WAV_NAMES = new Set([7 个新名字])`。
3. 新增 `audioUrls(dir, name)`：约定扩展名优先（`WAV_NAMES` → `.wav`，其余 → `.mp3`），另一种作为 fallback。**WAV_NAMES 只决定优先顺序**：未列出的名字也会在 mp3 失败后试 wav，反之亦然；以后换成 mp3 也能自动找到。
4. `loadOne(ctx, dir, name)` 改为遍历候选 URL：`fetch → res.ok → arrayBuffer → decode` 成功就 `buffers.set`、`missingSet.delete` 并返回；某一扩展名 404 或解码失败就试下一个；全失败才 `missingSet.add(name)` 并 `{ok:false}`。
   - 正常情况每个名字只 fetch 一次（旧 mp3 不会先去试 wav）。
   - `preload` 的返回结构 `{loaded, missing}`、`getBuffer` / `getSfxBuffer` / `has` / `scan` / `loadedList` / `missingList` / 脚步合成 / 阅览室合成逻辑**均未动**。
5. 未改 `engine.js`、`voice.js`、`main.js` 等任何其他 src / content 文件。

---

## 4. 校验与证据（全部实跑，ALL PASS）

### 4.1 命令

```powershell
cd AI-TY-3act
$node = 'C:\Users\Zhang\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
$py   = 'C:\Users\Zhang\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'

& $node --check src/audio/materials.js          # exit 0
& $py   assets/_audio_src/check_audio.py         # RESULT: ALL PASS（exit 0）
& $node assets/_audio_src/validate_assets.mjs    # ===== ALL PASS =====（exit 0）
& $py   tools/tts_build.py --list               # 需要合成 0 条 / 跳过 107 / 失败 0
```

### 4.2 `check_audio.py`（WAV + 语音 + HTTP）

- **A. WAV**：7 个文件全为 mono / 16-bit / 44100 Hz / PCM；时长精确 12.0 / 6.8 / 8.0 / 6.8 / 0.6 / 3.0 / 0.6 s；无削波、峰值在区间内、DC≈0、无 NaN。
  - loop：接缝跳变 0.00162、首尾 0.1 s RMS 0.1050/0.0892 vs 全体 0.0897、无死寂。
  - hall：0.34/1.30/2.15/3.00 s 四声回响相对前段 1.49×/1.41×/2.09×/2.38×；5.5–6.5 s 尾音 RMS 0.00447；结尾收干净。
  - pine：主起伏峰 4.25 s、>75% 平滑包络 1 段、120–800 Hz 占 82.5%。
  - meian_beats：6 个拍点 0.85/1.60/2.35/3.65/4.40/6.05 s，结构 3/2/1。
  - crossing_green：2 声 [0.17–0.84] / [1.64–2.31]，静空 0.80 s。
  - record_click：主瞬态 0.020 s、前 50 ms RMS 0.178 vs 尾段 0.0149。
- **B. 语音**：lines.csv 107 条；manifest key = ids（107）；107 个 mp3 存在且非空；全部 MPEG 帧头正常；manifest 的 `text/hash/voice` 与 CSV 完全一致；没有多余 mp3；共 3.69 MB。
  - `27 old + 80 new`：旧 27 个 mtime 仍是 12-21 23:19:13（未被覆盖），新 80 个 mtime 02:11:36–02:15:37。
- **C. 静态服务器**：临时起 `http.server`（127.0.0.1 随机端口，根 = AI-TY-3act），真实 GET：
  - `/assets/amb/spring_drip.wav` → **200，1,058,444 B，audio/wav**
  - `/assets/sfx/hall_echo.wav` 等 6 个 → **200，audio/wav**，字节数=磁盘大小
  - `/assets/voice/L_S3_HALL.mp3` → **200，115,200 B，audio/mpeg**；`/assets/voice/manifest.json` → 200
  - `/assets/amb/wind.mp3` → 200，1,302,360 B，audio/mpeg；`/index.html`、`/src/audio/materials.js` → 200
  - 对照 `/assets/sfx/spring_drip.wav` → 404（确认目录归属由 `MANIFEST` 的 amb/sfx 决定，wav 不会放错目录）

### 4.3 `validate_assets.mjs`（MANIFEST / loader / 引用）

- `MANIFEST`：旧 amb 4 个、旧 sfx 3 个名字与顺序保留；7 个新名字都在；`spring_drip` 只在 amb；无重名。amb 5 + sfx 9 = 14。
- fs：14 个名字全部找到文件（`.mp3` 7 + `.wav` 7）。
- **mock fetch + mock AudioContext 真跑 `materials.preload()`**：
  - `loaded = 14 / 14`，`missing = []`；每个名字只 fetch 约定扩展名一次（14 次，没有多余 404 探测）；
  - `materials.has(新名字)` 全 true；`missingList()=[]`；`loadedList()=14`；`scan()` 中 `spring_drip` loaded，sfx 9 个全 loaded；
  - **fallback 演练**：让 `record_click.wav` 返回 404 → 自动再请求 `record_click.mp3` 并成功（`./assets/sfx/record_click.wav → ./assets/sfx/record_click.mp3`）。
- lines.csv → assets/voice：107 条、无缺失、无多余、MP3 头正常、manifest hash/voice/text 同步（同 4.2）。
- scene3.json 引用：`crossing_green, hall_echo, meian_beats, meian_last_beat, pine_hollow, record_click, spring_drip, traffic_low, wind` 共 9 个，全在 MANIFEST 且有文件。

### 4.4 真实浏览器 WebAudio 解码（headless Edge 159 + CDP）

在 `http://127.0.0.1:8899/index.html`（应用真实根页面）上 `import('/src/audio/materials.js')`，用**真实 `AudioContext`** 跑 `materials.preload(ctx)`：

- `AudioContext.state = running`（DevTools 允许自动播放），设备 `sampleRate = 48000`（Chromium 自动重采样）；
- **`loaded = 14`，`missing = []`**；页面无 JS 异常（`Runtime.exceptionThrown` 0 条）；
- 真实 `decodeAudioData` 解出的 7 个 WAV buffer 时长与文件一致：`spring_drip 12.0 / hall_echo 6.8 / pine_hollow 8.0 / meian_beats 6.8 / meian_last_beat 0.6 / crossing_green 3.0 / record_click 0.6`（`channels=1`）；旧 `wind 155.998` / `hint 2.727` / `traffic_low 56.68` 也正常解码（2ch）。
- 说明：这是针对 materials 加载/解码的定向探针，不是整关游戏 e2e（整关流程/听感由 lead 与 e2e 负责）；探针用的临时 server、Edge 进程、profile 已全部关闭清理。

### 4.5 没做 / 已知边界（如实说明）

- **未做主观耳机试听**（本环境无人耳监听）：上述为波形/包络/频段/时长/解码层面的客观验证；音色（“空树风是否够空”“回声是否够礼堂”）建议 lead 或人工用耳机试听一次三个听点 + crossing_green + record_click。
- 未在真机/手机外放试听；设计上已把 297/514/780/1180 Hz（hall）与 880/659 Hz（crossing）、440 Hz（meian）作为可听主体，避开极高频。
- 未改 `content/`、未改其他 `src/`；`scene3.json` 对音效名/时长的引用与本次资产一致。
- 若后续有人换了 `lines.csv` 文本或 `voice`，需重跑 `tools/tts_build.py`（本次跑完后再 `--list` 为 0 条待合成）。

---

## 5. 复现步骤（交给 lead / 后续维护）

```powershell
cd C:\Users\Zhang\Documents\deepseek-harness\default-workspace\AI-TY-3act
$py   = 'C:\Users\Zhang\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'
$node = 'C:\Users\Zhang\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'

# 1) 语音（幂等；只补缺失/变更）
& $py tools/tts_build.py

# 2) 重出 7 个 WAV（可选；固定种子，逐字节可复现）
& $py assets/_audio_src/make_sfx.py

# 3) 校验
& $py assets/_audio_src/check_audio.py
& $node assets/_audio_src/validate_assets.mjs
& $node --check src/audio/materials.js
```

## 6. 本次新增/修改文件清单

- 新增：`assets/amb/spring_drip.wav`
- 新增：`assets/sfx/{hall_echo,pine_hollow,meian_beats,meian_last_beat,crossing_green,record_click}.wav`（6 个）
- 新增：`assets/voice/{80 个新 id}.mp3`；更新 `assets/voice/manifest.json`（107 条）
- 新增（来源/校验工具，非运行时）：`assets/_audio_src/{make_sfx.py, check_audio.py, validate_assets.mjs}`
- 修改：`src/audio/materials.js`（MANIFEST + wav/mp3 兼容 loader，仅此文件）
- 新增：`implementation/audio.md`（本文件）
