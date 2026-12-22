# 第 3 关《最后一拍》场景设计｜四牌楼 · 夜（`sipailou_last_beat`）

> 依据：`final-plot.md`（FP）、`research-seu.md`（R，[Sxx] 同号）、`current-game.md` 与 `AI-TY-current/AI-TY-main` 源码。只做设计，不改源码。技能：`router` → `level-design` / `game-docs` / `audio-design`。  
> **一句话**：南大门→中央大道→涌泉池·大礼堂→六朝松→梅庵→西门（虚构），105 m 盲道；三个听点用「敲一下 / 站定不敲 / 接一拍」听回声、风、点拍；三枚举印满了，才在路沿前「写下最后一页」。

## 0. 速览

| 项 | 定稿值 |
|---|---|
| scene id / 标题 | `sipailou_last_beat`｜`四牌楼 · 最后一拍`（story `最后一拍`）；`content/scene3.json`，`?scene=scene3` 可直接载入（`main.js:335` 映射） |
| `duration` / 实际 | `[150, 270]`；首通约 230–270 s，熟手 150–180 s；步行 87.5 s；**S3 关闭 `S_TIMEOUT`、不按 45 s 扣分**（§10 D4） |
| `start` | `{ "x": 0, "z": 0, "heading": 0 }`：南大门内，朝北，脚下即盲道 |
| 规模 | 6 tiles｜21 obstacles｜8 emitters｜8 signs（4 必读 + 4 可选）｜5 tasks｜+ `listening` 扩展 |
| 路线 | 盲道折线 `42 m 北 + 20 m 西 + 14 m 北 + 29 m 西 = 105.0 m`，宽 1.2 m，3 个 90° 拐角（左→右→左） |
| 核心 3 交互 | **回声**（大礼堂：读牌→面向礼堂敲空格→6.8 s 长混响）／**风**（六朝松：读牌→站定 2.5 s、不敲树→8 s 空树风）／**点拍**（梅庵：读牌→3-2-1→敲一下接最后一拍） |
| 终章 | 3 印 + 读 `sign_west` →「绿灯，请通行」→ `story3.outro` 17 句 → 录音 → `write_last_page` → 结算 5/5 |
| 增量 | 新 `src/game/listening.js`（约 200–260 行，数据驱动）；新 `story3.json`；`story.js` 支持逐句 `{text,voice}`；**不新增按键/任务类型** |
| 资产 | P0：53 条语音 + 7 个音效 = **60 个新音频**；P1：4 条语音 + 3 个声景；**0 张新图** |
| 待主笔拍板 | D1 新模块；D2 占位 reach + `session.end()`；D3 终章拆法 + 逐句人声；D4 时长与不计分；D5 异说与「西门」虚构；D6 校训体悟/录音只叙事（§10） |

## 1. 场景 id、时长、起点与落盘数据

`content/scene3.json` 照下面全量落盘。字段只用现有 `tiles/obstacles/emitters/signs/tasks`；`listening` 是可选顶层扩展，与 `scene2.json` 的 `braille` 同法（`scene.load` 不解析、`getCurrent().json` 透传，不向 `schema.md` 的冻结字段动刀）。x 东为正、z 南为正；heading 0＝北，顺时针。

```json
{
  "id": "sipailou_last_beat",
  "title": "四牌楼 · 最后一拍",
  "duration": [150, 270],
  "start": { "x": 0, "z": 0, "heading": 0 },
  "tiles": [
    { "type": "tactile", "points": [[0, 0], [0, -42], [-20, -42], [-20, -56], [-49, -56]], "width": 1.2 },
    { "type": "concrete", "rect": [-7, -42, 14, 46] },
    { "type": "concrete", "rect": [-22, -49.5, 36, 7.5] },
    { "type": "grass", "rect": [7.8, -40, 10, 30] },
    { "type": "grass", "rect": [-24.6, -55.4, 7, 13.2] },
    { "type": "grass", "rect": [-49.6, -62.9, 32.2, 8.4] }
  ],
  "obstacles": [
    { "id": "gate_w", "rect": [-4.2, 1.0, 1.0, 1.0], "sfx": "blocked" },
    { "id": "gate_e", "rect": [3.2, 1.0, 1.0, 1.0], "sfx": "blocked" },
    { "id": "gate_back", "rect": [-4.2, 2.3, 8.4, 0.5], "sfx": "blocked" },
    { "id": "hedge_w", "rect": [-7.7, -41.0, 0.7, 38.0], "sfx": "blocked" },
    { "id": "hedge_e", "rect": [7.0, -41.0, 0.7, 38.0], "sfx": "blocked" },
    { "id": "mengfang", "rect": [-17.0, -36.0, 9.0, 14.0], "sfx": "blocked" },
    { "id": "plane_1", "rect": [3.6, -8.3, 0.6, 0.6], "sfx": "blocked" },
    { "id": "plane_2", "rect": [-3.6, -14.0, 0.6, 0.6], "sfx": "blocked" },
    { "id": "barrier", "rect": [-1.1, -20.6, 2.2, 1.2], "sfx": "blocked" },
    { "id": "barrier_w", "rect": [-7.0, -22.2, 3.9, 4.0], "sfx": "blocked" },
    { "id": "barrier_e", "rect": [3.1, -22.2, 3.9, 4.0], "sfx": "blocked" },
    { "id": "plane_3", "rect": [3.6, -28.5, 0.6, 0.6], "sfx": "blocked" },
    { "id": "plane_4", "rect": [-3.6, -35.0, 0.6, 0.6], "sfx": "blocked" },
    { "id": "hall", "rect": [-7.5, -59.0, 15.0, 9.5], "sfx": "blocked" },
    { "id": "hedge_wlane_w", "rect": [-25.0, -54.5, 0.7, 13.0], "sfx": "blocked" },
    { "id": "garden_wlane", "rect": [-17.6, -54.4, 4.0, 6.5], "sfx": "blocked" },
    { "id": "hedge_nw_s", "rect": [-49.5, -54.6, 28.0, 0.7], "sfx": "blocked" },
    { "id": "hedge_nw_n", "rect": [-50.0, -62.6, 42.5, 0.7], "sfx": "blocked" },
    { "id": "pine", "rect": [-31.4, -58.8, 1.8, 1.6], "sfx": "blocked" },
    { "id": "meian", "rect": [-44.0, -61.4, 5.5, 4.2], "sfx": "blocked" },
    { "id": "kerb_west", "rect": [-52.0, -62.0, 0.5, 12.0], "sfx": "blocked" }
  ],
  "emitters": [
    { "id": "e_gate_traffic", "pos": [11, -2], "audio": "traffic_low", "loop": true, "gain": 0.3 },
    { "id": "e_ave_wind_a", "pos": [3.4, -12], "audio": "wind", "loop": true, "gain": 0.28 },
    { "id": "e_ave_wind_b", "pos": [-3.4, -30], "audio": "wind", "loop": true, "gain": 0.26 },
    { "id": "e_spring", "pos": [2.6, -46.5], "audio": "spring_drip", "loop": true, "gain": 0.28 },
    { "id": "e_pine", "pos": [-30.5, -57.9], "audio": "wind", "loop": true, "gain": 0.14 },
    { "id": "e_meian", "pos": [-40.5, -58.4], "audio": "wind", "loop": true, "gain": 0.12 },
    { "id": "e_west_traffic_a", "pos": [-55.5, -53.5], "audio": "traffic_low", "loop": true, "gain": 0.42 },
    { "id": "e_west_traffic_b", "pos": [-55.5, -59.0], "audio": "traffic_low", "loop": true, "gain": 0.36 }
  ],
  "signs": [
    { "id": "sign_gate", "pos": [2.2, -3.5], "facing": 270, "line": "L_S3_GATE" },
    { "id": "sign_motto", "pos": [-2.2, -11.5], "facing": 90, "line": "L_S3_MOTTO" },
    { "id": "sign_mengfang", "pos": [-3.0, -27.5], "facing": 90, "line": "L_S3_MENGFANG" },
    { "id": "sign_spring", "pos": [2.0, -35.5], "facing": 270, "line": "L_S3_SPRING" },
    { "id": "sign_hall", "pos": [3.4, -42.6], "facing": 270, "line": "L_S3_HALL" },
    { "id": "sign_pine", "pos": [-28.7, -57.1], "facing": 180, "line": "L_S3_PINE" },
    { "id": "sign_meian", "pos": [-40.0, -57.3], "facing": 180, "line": "L_S3_MEIAN" },
    { "id": "sign_west", "pos": [-49.2, -55.0], "facing": 180, "line": "L_S3_WEST" }
  ],
  "tasks": [
    { "id": "bypass_barrier", "type": "avoid", "obstacleId": "barrier", "line": "L_TASK_BARRIER" },
    { "id": "listen_echo", "type": "reach", "target": [999, 999], "radius": 0.5, "line": "L_TASK_ECHO" },
    { "id": "listen_wind", "type": "reach", "target": [999, 999], "radius": 0.5, "line": "L_TASK_WIND" },
    { "id": "listen_beat", "type": "reach", "target": [999, 999], "radius": 0.5, "line": "L_TASK_BEAT" },
    { "id": "write_last_page", "type": "reach", "target": [999, 999], "radius": 0.5 }
  ],
  "listening": {
    "stamps": [
      {
        "id": "echo", "taskId": "listen_echo", "signId": "sign_hall",
        "zone": { "pos": [0, -42], "radius": 5.0 },
        "trigger": { "type": "cane_facing", "target": [0, -54.25], "halfAngleDeg": 35 },
        "fx": { "audio": "hall_echo", "ms": 6800, "pos": [0, -48.5], "gain": 0.6 },
        "lines": { "zone": "L_S3_ZONE_HALL", "done": "L_TASK_ECHO", "retry": "L_S3_HINT_ECHO" },
        "retryAfterMs": 12000
      },
      {
        "id": "wind", "taskId": "listen_wind", "signId": "sign_pine",
        "zone": { "pos": [-29.5, -56], "radius": 5.0 },
        "trigger": { "type": "stand_still", "holdMs": 2500, "forbidObstacle": "pine", "forbidLine": "L_S3_DONT_KNOCK" },
        "fx": { "audio": "pine_hollow", "ms": 8000, "pos": [-30.5, -57.9], "gain": 0.6 },
        "lines": { "zone": "L_S3_ZONE_PINE", "done": "L_TASK_WIND", "retry": "L_S3_HINT_WIND" },
        "retryAfterMs": 12000
      },
      {
        "id": "beat", "taskId": "listen_beat", "signId": "sign_meian",
        "zone": { "pos": [-40, -56], "radius": 4.0 },
        "trigger": { "type": "beat_answer", "fxMs": 6800, "answerFx": "meian_last_beat" },
        "fx": { "audio": "meian_beats", "ms": 6800, "pos": [-40.5, -58.4], "gain": 0.62 },
        "lines": { "zone": "L_S3_ZONE_MEIAN", "done": "L_TASK_BEAT", "retry": "L_S3_HINT_BEAT" },
        "retryAfterMs": 12000
      }
    ],
    "hints": [
      { "id": "barrier", "pos": [0, -17.5], "radius": 4.0, "line": "L_S3_HINT_BARRIER" }
    ],
    "allDoneLine": "L_S3_ALL_STAMPS",
    "westGate": {
      "signId": "sign_west", "taskId": "write_last_page",
      "zone": { "pos": [-49, -56], "radius": 4.5 }, "zoneLine": "L_S3_ZONE_WEST",
      "greenFx": "crossing_green", "outro": "sipailou_last_beat",
      "missingLine": "L_S3_WEST_MISSING",
      "missing": { "echo": "L_S3_MISS_ECHO", "wind": "L_S3_MISS_WIND", "beat": "L_S3_MISS_BEAT" },
      "recordFx": "record_click", "recordLine": "L_S3_RECORD"
    }
  }
}
```

**`listening` 字段**（只 scene3 生效）：`stamps[].zone/signId/taskId`＝听点半径、必读牌（读牌 4 m 内且 `nearestSign` 命中）、盖章的 `TASK_DONE` id；`trigger.type`＝`cane_facing`（面朝 target ±35° 的 `CANE_REQUEST`）／`stand_still`（`PLAYER_MOVED.speed<0.05` 连续 `holdMs`，敲 `forbidObstacle` 清零）／`beat_answer`（拍完后的下一次 `CANE_REQUEST`）；`fx.ms` 定时盖章（**不依赖音频是否真的响**）；`lines`＝进区／盖章／12 s 重试提示；`westGate`＝终章门控；`hints`＝围挡教学。全程无时限。

**占位任务的用意**：4 个 `reach` 的 `[999,999]` 沿用 S2 `braille_solved` 先例——`tasks.js` 永远走不到，由 `listening.js` 调 `TASK_DONE`；`session.maybeScheduleEnd` 只看 reach 是否全完成，因此不会提前结算。`write_last_page` 排最后且**无 `line`**——`pendingEndLine` 为空，结尾不会被「到达台词」提前掐。`tasks[].line`（4 条）会被 `preloadVoice` 顺带预载；`tasks.js` 不会替这 4 项发声。**与 FP 的改名**：FP 表里的 `reach_hall/reach_pine/reach_meian` 与 `read_echo/read_wind/read_qin`，合并成 3 个占位 `listen_echo/listen_wind/listen_beat`——读牌不再挂 `read` 任务（否则只读不做手势也能完成），改由 `listening.js` 一并判「读牌＋手势」。**不新增按键/任务类型**：输入仍只用 W/S/A/D、空格（F 亦可）、`4`/语音「读牌」、面板按钮、打字。

## 2. ASCII 草图、路线与计时

**平面示意（2 m 网格，北 ↑，非实景比例）**

```
 [图 A] 南大门—中央大道—大礼堂（x −28…+8，z +2…−46）
       x →  -28  -24  -20  -16  -12  -8   -4   0    4    8
   z=  0              S(0,0)
      -2              #
      -4              #①          =   =   =   =   =   =
      -6              #           =   =   =   =   =   =
      -8              # T         =   =   =   =   =   =
     -12              ②#          =   =   =   =   =   =
     -14            T #           =   =   =   =   =   =
     -18            b # b         =   =   =   =   =   =
     -20            bX#Xb         =   =   =   =   =   =
     -22        MMMMM b # b        =   =   =   =   =   =
     -28        MMMMM ③# T         =   =   =   =   =   =
     -34        MMMMM T #          =   =   =   =   =   =
     -36        MMMMM   #④         =   =   =   =   =   =
     -42  = ###########⑤          ← 拐角(0,−42)，转向西
     -44  = #          [hall 大礼堂 x −7.5…7.5, z −59…−49.5 在拐角以北]
 [图 B] 西北角：六朝松—梅庵—西门（x −54…−14，z −50…−64）
       x →  -54  -50  -46  -42  -38  -34  -30  -26  -22  -18  -14
    -54   K⑧==============
    -56   K################   ← 盲道 z=−56，向西 29 m
    -58   K   NN⑦N  PP⑥
    -62   K===NNNN============
```

图例：`#` 盲道中心线｜`=` 绿篱/围挡侧板｜`b` `barrier_w/e`（图中简化成 `b`，实为两侧围挡）｜`X` 围挡 `barrier`（占 x −1.1…1.1，盖住 `#`）｜`T` 悬铃木｜`M` 孟芳｜`A` 大礼堂（图 A 未画全，坐标见 §1）｜`K` `kerb_west`｜`P` 六朝松（桧柏）｜`N` 梅庵｜`S` 起点｜`①–④` 可选牌（gate/motto/mengfang/spring）｜`⑤` sign_hall｜`⑥` sign_pine｜`⑦` sign_meian｜`⑧` sign_west。

**路线与用时**：`S(0,0) ──42 m 北──▶ (0,−42) ──20 m 西──▶ (−20,−42) ──14 m 北──▶ (−20,−56) ──29 m 西──▶ 终点(−49,−56)`。盲道 **105.0 m**，1.2 m/s 下纯步行 **87.5 s**；3 个拐角（`tactile_turn` 半径 0.66 m）：(0,−42) 左 → (−20,−42) 右 → (−20,−56) 左。首通 ≈ 开场 15 s + 步行/围挡 45 s + 三听点约 105 s + 终章约 70 s + 结算 8 s ≈ **243 s**（读牌细听可到 270 s；熟手 150–180 s）。`duration [150,270]` 只作预期，不作失败条件。

**真实方位顺序（压缩、非测绘）**：南大门（南端）→ 中央大道向北（西侧孟芳、东侧草坪）→ 尽头涌泉池·大礼堂 → 礼堂西侧向北 → 校园西北角六朝松、梅庵 → 梅庵以西的虚构路口。六朝松／梅庵在**西北角**，六朝松在梅庵旁，西邻进香河路（今为路，不写成河）。42 m 大道压自现实约 200 m 的「最美 200 米」；**不要写「实景 1:1」**。

## 3. 盲道、门控与可达性

### 3.1 从起点到终点的步骤（失败均无扣分、无时间窗）

| 步 | 位置 / 动作 | 判定与反馈 | 失败 → 重试 |
|---:|---|---|---|
| 0 | `story3.intro` 7 句（可跳过）；W 上盲道向北 | 跳过 S1 旧 intro；`tactile` 脚步；S3 不回 `S_WHERE_AM_I` | 走偏 >1.5 m → 既有 `S_DEVIATION`（6 s 冷却），回盲道即可 |
| 1 | z≈−14 听 `L_S3_HINT_BARRIER`；z=−20 遇 `barrier` | 撞上 → `blocked`+`S_BLOCKED`；`avoid` 进入 `near` | 左右缺口各 1.29 m 宽（中心 x∈[1.46,2.75] 或 [−2.75,−1.46]） |
| 2 | 绕围挡 → 重踩盲道 → `bypass_barrier` | `near→off→returned` → `TASK_DONE` + `L_TASK_BARRIER` | 必须 `near` 后离道再回；绕太远可能不触发（§3.3-6 兜底） |
| 3 | 听点一·大礼堂：进区→`L_S3_ZONE_HALL`；读 `sign_hall`；面向礼堂空格 | 读牌＋区内＋朝向 ±35° → `hall_echo` 6.8 s → `listen_echo` + `L_TASK_ECHO` | 没读牌不盖；敲偏不盖；12 s → `L_S3_HINT_ECHO`；无限重敲 |
| 4 | 西 20→北 14→西 10；读 `sign_pine`；**不敲树、站定 2.5 s** | 读牌＋语音毕＋静立 2.5 s → `pine_hollow` 8 s → `listen_wind` + `L_TASK_WIND` | 敲/撞 `pine` → `L_S3_DONT_KNOCK` 并清零；走动清零；重读可重来 |
| 5 | 西 10 到梅庵；读 `sign_meian`；听 3-2-1；拍完敲一下 | 拍完＋区内＋一次 `CANE_REQUEST` → `meian_last_beat` → `listen_beat` + `L_TASK_BEAT` + `L_S3_ALL_STAMPS` | 拍点中按＝普通敲杖；离开区→重读牌重播；无限次 |
| 6 | 西 9 到西门；进区 `L_S3_ZONE_WEST`；读 `sign_west` | 3 印齐 → `L_S3_WEST` → `crossing_green` → `outro`；不齐 → `L_S3_WEST_MISSING` + `L_S3_MISS_*`，**不结算** | 沿盲道原路回去补；无单向门、无消耗品；补完再读即可 |
| 7 | 结局 17 句（可跳过）→ `record_click` + `L_S3_RECORD` → `write_last_page` → `session.end()` | 5/5；`resultLine`；既有 `S_END` | 跳过剧情不影响判定 |

### 3.2 门控图

```
read sign_hall ─► 面朝礼堂敲杖 ─► [echo] ─┐
read sign_pine ─► 站定 2.5 s 不敲 ─► [wind] ─┼─► stamps=3 ─► read sign_west ─► 绿灯 ─► outro ─► 录音 ─► write_last_page ─► 结算
read sign_meian ─► 3-2-1 后敲一下 ─► [beat] ─┘                        └─ stamps<3 ─► 缺项提示（不结算）─► 原路回补
bypass_barrier（avoid）：靠近≤3 m → 离盲道 → 回盲道；终章门控通过时若仍缺，listening.js 先补发一次 TASK_DONE（§3.3-6）
```

### 3.3 软锁 / 卡死检查

1. **不提前结算**：4 个 reach 全是 `[999,999]` 占位；`session` 只会在 `listen_echo/wind/beat/write_last_page` 全被 `TASK_DONE` 后才排结算。三印不齐或跳过任一处 → `write_last_page` 不发。`bypass_barrier` 是 avoid，不参与 `maybeScheduleEnd` 的 reach 判断。
2. **不锁死**：无单向门、无消耗品、无掉落；听印只增不减。缺章在西门 → 原路沿盲道折返（西门→梅庵 9 m→六朝松 10 m→大礼堂 44 m），双向可走；再读听点牌重播牌文，不丢已得印。
3. **不被障碍卡死**：除 `barrier` 外，全部障碍中心线距离 ≥1.0 m（`hedge_w` 拐角 1.0 m；`pine`/`meian` 1.2 m；`hedge_nw_s` 1.4 m；其余 ≥1.5 m），扣 0.35 m 玩家半径后余量 ≥0.65 m；`barrier` 两侧缺口可走（实算 1.29 m 宽中心通道）。无 <0.7 m 的「进得去出不来」夹角。
4. **不读错牌**：`READ_RADIUS=4 m`（`tasks.js:35`）内，8 牌的可读窗口沿盲道互不重叠（中心线采样，实测 0 个采样点同时落在两牌 4 m 内）：图 A `sign_gate` z −6.8…−0.2｜`sign_motto` −14.8…−8.2｜`sign_mengfang` −30.1…−24.9｜`sign_spring` −39.0…−32.0｜`sign_hall` −42.0…−40.5；图 B `sign_pine` x −32.5…−24.9｜`sign_meian` −43.8…−36.3｜`sign_west` −49.0…−45.4。读牌位置都落在对应 `zone` 内；`sign_hall` 偏东放在 (3.4,−42.6)，读牌窗内朝北敲杖不会先敲到牌（±45° 锥内无牌）。
5. **不误盖章**：读牌≠盖章；三动作完成后才发 `TASK_DONE`；`stamped` 后重复触发被忽略，`TASK_DONE` 只发一次。
6. **极端绕行兜底**：若完全绕绿篱外侧越过围挡，`avoid` 的 `near` 可能未触发 → 终章门控通过（3 印 + `sign_west`）时若 `tasks.isDone('bypass_barrier')` 为 false，先补发 `TASK_DONE('bypass_barrier')` + `L_TASK_BARRIER` 再进 ending。正常路线由 `near→off→returned` 完成，不重复。
7. **「我在哪」不再撒谎**：S3 时 `responder.js` 改回 `S3_WHERE_*`（§8），不再说「车流在右边」。

### 3.4 可选支线（不挂任务、不影响通关）

`sign_gate`（南大门·五校名）／`sign_motto`（止于至善）／`sign_mengfang`（孟芳·今行政办公）／`sign_spring`（涌泉池）＋ `e_spring` 水声、悬铃木、绿篱、路沿：顺路可读可听，不读不影响。**不做**：校史馆、吴健雄纪念馆、大草坪独立听点、九龙湖／校歌墙、听辨题；隐藏关不设前置、S3 不读其状态。

## 4. 三个核心交互与终章门控

| 听点 | 听到（读牌全文 §6.3） | 按什么 | 何时盖印 | 提示 / 重试 |
|---|---|---|---|---|
| ① 回声·大礼堂 | `L_S3_HALL`（1930-03 动工／1931-04 竣工；阿听旧记）+ `hall_echo` 6.8 s | **读牌 → 面向礼堂按空格**（`CANE_REQUEST`；F 亦可但不必） | 读牌后，语音毕（`SPEAK_ENDED`，20 s 兜底），在 zone(0,−42,r5.0) 内且 `inCone(player,heading,[0,−54.25],35°)` → 播 6.8 s → `TASK_DONE listen_echo` | 不读/背向/敲偏→不盖；12 s 后 `L_S3_HINT_ECHO`（20 s 去抖）；无限重敲；无失败 |
| ② 风·六朝松 | `L_S3_PINE`（桧柏、逾千年、空心、校歌一句）+ `pine_hollow` 8 s | **读牌 → 站定，不敲树**（不按方向键） | 读牌+语音毕后，在 zone(−29.5,−56,r5.0) 内 `PLAYER_MOVED.speed<0.05` 连续 **2500 ms**（可原地转向）→ 8 s → `TASK_DONE listen_wind` | 敲/撞 `pine` → `L_S3_DONT_KNOCK`、清零（15 s 去抖）；走动清零；重读可重来 |
| ③ 点拍·梅庵 | `L_S3_MEIAN`（1916/1933、王燕卿、梅庵琴派、不是庙）+ `meian_beats` 6.8 s（3 拍→2 拍→1 拍） | **读牌 → 等拍完 → 按空格 1 次**「接上最后一拍」 | 语音毕 → `meian_beats` 播完 → 区内第一次 `CANE_REQUEST` → `meian_last_beat` 0.5 s → `TASK_DONE listen_beat` + `L_S3_ALL_STAMPS` | 拍点中按＝普通敲杖；离开区回 `armed`、重读重播；12 s → `L_S3_HINT_BEAT`；**不考节奏、无时限** |
| 终章·西门 | `L_S3_WEST` + `crossing_green` 3 s + 旧盲文（outro） | **读 `sign_west`**（＝叙事上「按下过街按钮」） | 3 印齐 → `L_S3_WEST` 毕 → 绿灯 → `page_turn_a` → `story.playOutro`（17 句）→ `record_click` + `L_S3_RECORD` → `write_last_page` → 1.2 s 后 `session.end()` | 缺印：`L_S3_WEST_MISSING` + 逐条 `L_S3_MISS_*`，**不发 TASK、不结算**；原路回补后重读；`ending` 置位去重 |

- **回声细节**：`hall_echo` 在干敲后约 **300 ms（≈半拍）** 先还一下，再三下渐弱，尾音拖 6.8 s；`e_spring` 水声 0.28 在前偏右提供「涌泉池边」定位。
- **风细节**：`pine_hollow` 为中低频 180–800 Hz 空腔风（+ 远处叶声），与中央大道悬铃木宽频风明显不同；`pine` 在盲道北侧 1.2 m，**别敲** = 真实的尊重。
- **点拍细节**：拍间隔约 420 ms、组间隔约 760 ms；「3+2+1」与 321 母题同构；之后玩家那一下＝「最后一拍」，与终点「录音」同题。
- **触发时机**：读牌后即可操作；若牌文语音还在播，已完成的触发排队到 `SPEAK_ENDED`（20 s 兜底）后起播——不丢输入、不与语音叠响。
- **不靠**：精确距离、正后方声源、F 显像、音频是否真的响（`trigger` 用 `CANE_REQUEST` + 几何/计时；静音也能完成）。`listening.js` 用纯逻辑 helper（`inZone / isFacing / nextStamp / missingStamps`）便于 Node 单测；为什么值得加这 1 个模块见 §10 D1。

## 5. 声音设计（每地标的声音地标 / 复用 / 新增）

| 地标 | 持续底噪（emitters） | 独有「声音地标」 | 复用 | 新增 |
|---|---|---|---|---|
| 南大门 | `e_gate_traffic` [11,−2] `traffic_low` 0.30（车流在右）+ wind | 门柱/门楼石木回声（既有敲杖）；读 `sign_gate` 五校名 | `traffic_low`、`wind`、`blocked` | — |
| 中央大道 | `e_ave_wind_a` [3.4,−12] 0.28 + `e_ave_wind_b` [−3.4,−30] 0.26 | 悬铃木叶声＋大道；围挡 `blocked`；脚步 tactile/tactile_turn/concrete | `wind`、`blocked`、`success`、脚步合成 | P1：`leaves` 0.18、`office_hum` 0.16（孟芳）、`hall_air` 0.16 |
| 涌泉池·大礼堂 | `e_spring` [2.6,−46.5] `spring_drip` 0.28 + wind | **`hall_echo` 6.8 s**：敲一下，多还半拍，长尾；水声定位在前偏右 | `wind`、`success` | `spring_drip`、`hall_echo` |
| 六朝松 | `e_pine` [−30.5,−57.9] `wind` 0.14 | **`pine_hollow` 8.0 s**：空腔风；只风听，不敲树 | `wind`、`blocked` | `pine_hollow` |
| 梅庵 | `e_meian` [−40.5,−58.4] `wind` 0.12 | **`meian_beats` 6.8 s**（3+2+1）＋ **`meian_last_beat` 0.5 s**（接拍） | `wind`、`success` | `meian_beats`、`meian_last_beat` |
| 西门（虚构） | `e_west_traffic_a` [−55.5,−53.5] 0.42 + `_b` [−55.5,−59.0] 0.36 | **`crossing_green` 3.0 s**（两声提示音＋「绿灯，请通行。」）；**`record_click` 0.6 s**；翻页 | `traffic_low`、`page_turn_a`（合成） | `crossing_green`、`record_click` |

混音沿用既有 0.34 主增益、不加总线；关键音效都在读牌语音结束后起播；`hall_echo` 中低频、`pine_hollow` 留一次明显起伏、`meian_beats` 组间留 760 ms 静空、`crossing_green` 字头清晰；关键音效 ≥0.5 s、不走极高频。**全部新录或合成拟音**，不冒称实景/历史录音；`meian_*` 若用古琴须授权新录，不用非遗录音。

## 6. 台词（开场 / 结局 / 任务播报）

> 文风照 `current-game.md §2.5`：第二人称、现在时、短句；`x`＝`xiaoxiao`，`j`＝`yunjian`（陈老师旧盲文四句）；全部写入 `lines.csv`，并 `a11y.announce` 作读屏字幕。**story 结构**：`intro/outro` 的项可为字符串（旧关）或 `{ "text", "voice": "L_S3_IN_01" | null }`；`story.js` 的 `play()` 统一成 `{text, voice}`，显示后 `voice.speak`，推进/跳过/结束时 `voice.stopCurrent()`；`STORIES` 加 `sipailou_last_beat`。

**`story3.intro`（7 句；FP 6 句 + 1 句教学，逐句预录 `L_S3_IN_01…07`）**

1. 十点差一刻。四牌楼，南大门。
2. 悬铃木把路灯遮得只剩一线。
3. 旧资料在包里。借阅条背面，三格听印还空着。
4. 第一处，大礼堂；第二处，六朝松；第三处，梅庵。
5. 到了听点，读一读那块牌。听完，盖一格。
6. 三十年前，也有人这样走过。
7. 你把手杖点上盲道，走了进去。

**`story3.outro`（17 句；首句由 `crossing_green` 出声，其余 16 句 `L_S3_OUT_01…16`）**

1. 「绿灯，请通行。」〔voice=null；`crossing_green` 播；字幕＋a11y〕
2. 三十年前，这里没有这一声。
3. 你翻开旧资料的最后一页。
4. 背面，扎着几行很深的旧盲文：
5. 「三十年前，西门外。过街提示音没有响。」〔j〕
6. 「我走在前面，回头喊：这边，跟上。」〔j〕
7. 「他们跟上来。两个人没回来。」〔j〕
8. 「我一个人，记了三十年。」〔j〕
9. 三格听印，都满了。
10. 你在「西门外 · 十字路口」下面，扎下新的一行：
11. 「二〇二六年，绿灯，请通行。」
12. 你把 321 号借阅条夹回书里。
13. 校训牌上说，止于至善。
14. 止不是停。是把这一页，写到可以交出去。
15. 你按下录音键。
16. 三、二、一——
17. 录音。

**听点牌（必读 4）**

| id | 文本（预录＋`lines.csv`） |
|---|---|
| `L_S3_HALL` | 听点一，大礼堂。1930 年 3 月动工，1931 年 4 月竣工。你敲一下，它多还你半拍。旧资料上，阿听记着：「我敲了三下。礼堂还了三下。」面向礼堂，按空格，敲一下。 |
| `L_S3_PINE` | 听点二，六朝松。学名桧柏，不是松。相传六朝遗株，树龄逾千年。树心已空，靠树皮活着。别敲它，听风。校歌里有一句：「六朝松下听箫韶」——王步高《东南大学校歌》。旧资料上，阿遥记着：「空着，也还站着。」站定，别动。风会自己来。 |
| `L_S3_MEIAN` | 听点三，梅庵。1916 年，江谦为纪念李瑞清——号梅庵——建茅屋三间；1933 年，这里改为音乐教室。王燕卿曾在这里设帐授古琴，梅庵琴派由此发祥。梅庵不是庙，是一个人的号。梅庵琴谱，开点拍之先河。听：三拍，两拍，一拍。听完，敲一下杖，接上最后一拍。 |
| `L_S3_WEST` | 西门到了。盲道在路沿前停下。旧资料最后一页的页脚，只写着「西门外 · 十字路口」。三格听印都满了，就伸手，按下过街按钮。 |

**可选牌（P1，4 条）**：`L_S3_GATE`「南大门。1933 年，杨廷宝设计。门楼上换过五个名字：国立中央大学、国立南京大学、南京大学、南京工学院、东南大学。门还站在原地。」／`L_S3_MOTTO`「校训：止于至善。出自《礼记·大学》。2002 年 3 月 29 日，经校领导集体会议审议通过，确定为东南大学校训。」／`L_S3_MENGFANG`「孟芳图书馆。1923 年落成。张謇题『图书馆』三字。如今这里是行政办公用房，不再借阅。书搬走了，字还在。」／`L_S3_SPRING`「涌泉池。2002 年百年校庆建在大礼堂前。涌泉，取『受人滴水之恩，当以涌泉相报』。」

**任务 / 提示 / 缺章 / 录音（19 条）**：`L_TASK_BARRIER`「你绕过围挡，又踩回了盲道。」｜`L_S3_HINT_BARRIER`「盲道被临时围挡挡住了。往边上让一步，绕过去，再踩回盲道。」（进 (0,−17.5) r4 一次）｜`L_TASK_ECHO`「第一枚听印，回声。你敲一下，它多还你半拍。沿盲道往西，到路口往北。」｜`L_TASK_WIND`「第二枚听印，风。空着的那棵树，还站着。沿盲道往西，前面是梅庵。」｜`L_TASK_BEAT`「第三枚听印，点拍。三、二、一——接上了。」｜`L_S3_ALL_STAMPS`「三格听印，都满了。沿盲道往西，到路沿前，读一读那块牌。」｜`L_S3_ZONE_HALL`「大礼堂到了。前面有一块听点牌，读一读它。」｜`L_S3_ZONE_PINE`「六朝松到了。读一读听点牌。别敲树，听风。」｜`L_S3_ZONE_MEIAN`「梅庵到了。读一读听点牌。」｜`L_S3_ZONE_WEST`「西门到了。盲道在路沿前停下。路沿前有一块牌，读一读它。」｜`L_S3_HINT_ECHO`「面向大礼堂，按空格，敲一下。」｜`L_S3_HINT_WIND`「站定，别动，听风。」｜`L_S3_HINT_BEAT`「等它拍完，再敲一下杖，接上最后一拍。」｜`L_S3_DONT_KNOCK`「别敲它。听风。」｜`L_S3_WEST_MISSING`「先听完，再写。借阅条背面，还有格子空着。」｜`L_S3_MISS_ECHO`「还差大礼堂的回声。沿盲道往回走，回大礼堂。」｜`L_S3_MISS_WIND`「还差六朝松的风。沿盲道往回走，回六朝松。」｜`L_S3_MISS_BEAT`「还差梅庵的点拍。沿盲道往回走，回梅庵。」｜`L_S3_RECORD`「三、二、一——录音。」

**「我在哪」7 条**（`responder.js` 按区选，不再复用 `S_WHERE_AM_I`）：`S3_WHERE_GATE / AVE / HALL / LANE / PINE / MEIAN / WEST`，依次对应南大门、中央大道、大礼堂前、礼堂西侧小路、六朝松、梅庵、西门。例：`S3_WHERE_PINE`「你在六朝松旁。盲道往西，前面是梅庵。」`S3_WHERE_WEST`「你在西门的盲道尽头。路沿前有一块牌。往东，可以原路回去。」（全文入 `lines.csv`，同构、不赘列。）

> **双通道**：每条＝预录 mp3＋`lines.csv` 文本＋`a11y.announce`（读屏）；story 段是可见字幕。关键线索（三听点牌、三枚听印、缺章、绿灯、旧盲文四句、录音）全部有人声与文字。建议由构建脚本从 `lines.csv` 生成 `content/lines3.json`（id→text）供 announce，免手抄两份。文风自检：每句 3–36 字，无感叹号，`「」`只给旧资料/牌面/声音。

## 7. 节拍表（teach → test → twist → rest → climax）

| # | 类型 | 位置与内容 | 强度 | 秒 |
|---:|---|---|---:|---:|
| B1 | teach | 南大门：intro 7 句→手杖点盲道 | 0.15 | 18 |
| B2 | teach | 中央大道 42 m：围挡→离道绕行→回盲道；可读 ①②③④ | 0.30 | 40 |
| B3 | teach | 听点一·大礼堂：读牌→敲→6.8 s 长混响→印 1 | 0.45 | 38 |
| B4 | test | 听点二·六朝松：44 m 路→读牌→站定不敲→8 s 风→印 2 | 0.55 | 58 |
| B5 | test | 听点三·梅庵：10 m→读牌→3-2-1→接一拍→印 3＋三格满 | 0.65 | 38 |
| B6 | twist | 梅庵→西门 9 m→读牌→「绿灯，请通行」→纸背旧盲文 | 0.85 | 30 |
| B7 | rest | 写新一行→夹回 321 借条→止于至善（角色体悟） | 0.35 | 22 |
| B8 | climax | 按下录音键→三、二、一——→录音。 | 1.00 | 14 |
| B9 | rest | 结算 `resultLine` | 0.20 | 8 |
|  |  | **合计 ≈ 266 s** |  |  |

首拍 teach、climax 前有 rest（B7）、≥0.7 只有 B6/B8 且不相邻——通过 `level-design` 节拍检查。若实测稳定 >270 s，把 `duration[1]` 调到 300（只改预期，不加倒计时/失败）。

## 8. 与第 1 / 2 关的衔接

**进入**：沿用 FP 的 S2 结尾增补——「旧资料的封皮内侧，有三个名字：阿听、阿遥、陈老师。」「书里夹着一张盲文便条，是陈老师的字：『三处听完，再写这一页。四牌楼：南大门—大礼堂—六朝松—梅庵。』」；S2 `resultLine` 改指四牌楼；开始页/结算页加第 3 关入口「下一关」→ `?scene=scene3`。**带入**：旧资料（末页空白）、321 号借阅条（背面三格听印）、盲文笔、磁带里陈老师的声音与 2.2 秒空白、陈老师三个字。

| 伏笔 / 物件 | 第三关落地 |
|---|---|
| 「别走西门」 | 你还是走到西门——这次灯杆响了「绿灯，请通行」。老师的禁令不是规矩，是他三十年没敢走完的那一步。 |
| **321** | 3 枚听印、3 拍 2 拍 1 拍、「三、二、一——录音」、「三个人出门，两个人没回来，一个人记了三十年」；不再作门锁（不重复 S2 门禁）。 |
| 「先听完，再写」 | 3 印齐＋读 `sign_west` 才写；不齐只报缺项、不结算。 |
| 2.2 秒空白 | 由「绿灯，请通行」＋录音键接上；没进隐藏关也听得到。隐藏关不作前置，S3 不读其状态。 |
| 旧资料 / 阿听 / 阿遥 / 陈老师 | 背面旧盲文＝陈老师的「我」；听点牌里的阿听、阿遥旧记是**虚构**人物手记，不是校史引文。正面由你写下「二〇二六年，绿灯，请通行」。 |
| 借阅条 | 三格盖满 → 夹回书里；不设还书箱/借阅台/藏书章，孟芳只作可选读牌（今行政办公）。 |
| 磁带 / 录音 | 结尾「三、二、一——／录音。」接住「今晚，轮到你了」；不真录音、不申请麦克风。 |
| 收尾 | S3 `resultLine`：「最后一页写完了。三格听印都满了；明天要交的《校园夜路》，可以交了。」无下一关；重开时 `SESSION_START` 重置 `listening` 状态。 |

**关卡外最小联动**：`screens.js` 加第 3 入口、S3 `resultLine`、`speakIntro` 跳过 S3、S3 只计完成、可选「下一关」；`story.js` 加 `STORIES` 映射；`preloadVoice()` 追加 `listening` 剩余 15 条（4 条 task 线已自动收）＋7 条 `S3_WHERE_*`＋story 23 条（或由 listening/story 各自预载）；`responder.js` 的 `WHERE_AM_I` 按 `scene.id` 分支；`story321.json` 按 FP 加便条句；`scene_horror`/`horror.js` 不动。

## 9. 新增资产、实现拆分、测试与验收

### 9.1 新增资产（P0 60 个新音频；P1 7；0 张图；合计 67）

| 类别 | P0 | P1 | 说明 |
|---|---:|---:|---|
| 语音 | **53** | 4 | 30 条牌面/提示/我在哪＋23 条 story 人声（intro 7＋outro 16）；P1 4 条可选牌。`xiaoxiao` 为主（-8% 语速），旧盲文 4 句 `yunjian`。全进 `lines.csv`；重跑 `tools/tts_build.py`。 |
| 音效/声景 | **7** | 3 | `hall_echo`(6.8 s)、`spring_drip`(loop)、`pine_hollow`(8 s)、`meian_beats`(6.8 s)、`meian_last_beat`(0.5 s)、`crossing_green`(3 s)、`record_click`(0.6 s)；P1 `leaves`、`office_hum`、`hall_air`。`sfx/` 5 + `amb/` 2；加入 `materials.MANIFEST`。 |
| 图/显像/模型 | 0 | 0 | 默认黑屏；不新增 img/svg/canvas；无 F 依赖；可选发既有 v2 `SOUND_EVENT`（不必须）。 |

新音效全部**新录或合成拟音**；credits 注明「非现场、非历史录音」；`meian_*` 古琴须授权新录，不用非遗录音；`crossing_green` 不对应任何真实路口。

### 9.2 实现拆分

**必须（P0）**：① `content/scene3.json`、`content/story3.json`；② `lines.csv` +53 行＋`assets/voice` 53 条；③ `assets/sfx|amb` 7 个＋`materials.MANIFEST`；④ **`src/game/listening.js`（新，约 200–260 行）**：只读 `.json.listening`，订阅 `SESSION_START`/`INTENT`/`PLAYER_MOVED`/`CANE_REQUEST`/`CANE_PROBE`/`PLAYER_BLOCKED`/`SPEAK_ENDED`，纯函数 helper 可测，`window.__sipailou` debug；⑤ `main.js` 接 `listening.init()` 与预载；⑥ `story.js`：`STORIES` + `{text,voice}` + `voice.preload` + 跳过/结束停语音；⑦ `screens.js`：开始页第 3 入口、S3 `resultLine`、`speakIntro` 跳过、`computeGrade` 对 S3 只计完成（不记最佳分）、结算页声明；⑧ `responder.js` 的 `WHERE_AM_I`；⑨ `session.js`：`timeLimitSec()` 对 S3 返回 `Infinity`（关 `S_TIMEOUT`）；⑩ `credits.md`＋`docs/作品说明.md` 状态。

**可选（P1）**：4 条可选牌语音＋3 个可选 emitter（`leaves`[4.2,−23.5] 0.18、`office_hum`[−6.4,−29] 0.16、`hall_air`[0,−48] 0.16）；S1→S2→S3「下一关」与 S2 文案；3 个听点发既有 `SOUND_EVENT`；参数试玩微调；视障玩家试玩。

**砍掉**：`listen`/`record` 长按或录音权限、真麦克风；二度 321 门禁/点拍门禁/复用 `braille`；校史馆、吴健雄纪念馆、大草坪、九龙湖/校歌墙；F 显像/声呐新资产；校徽、校歌旋律/录音、古琴非遗录音、真实路口采样；敲树/爬树/摘枝；听辨题/倒计时/扣分/二结局；精确距离/正后方；新 UI 面板；真录音。

### 9.3 测试与验收

**自动/脚本**：① `tools/check_scene3.mjs`：JSON 合法、id 唯一、`line` 全在 `lines.csv`；盲道 105.0 m/3 个 90° 拐点；除 `barrier` 外障碍中心 clearance ≥0.65 m；围挡两侧可行区间各 1.29 m；8 牌可读窗口不重叠且在 zone 内；5 任务、4 reach 占位、`write_last_page` 最后。② `tests/listening.test.mjs`（Node）：读牌→敲→6800 ms→只一次 `TASK_DONE`；未读/背向不盖；静立 2500 ms 成立、走动/敲树清零；拍中按不算、拍完一次算；离开区重读可重来；缺印读 `sign_west` 不发 `write_last_page`；3 印只触发一次 ending；`bypass_barrier` 补发只一次；`session` 仅 5/5 后 `completed:true`。③ 浏览器 E2E（沿用 `e2e_smoke.mjs` 或手测）：`?scene=scene3` **全键盘**（W/S/A/D/空格/`4`）从开场到结算，**F 一次不按**、不用麦克风/鼠标；断言 5/5、三印、F 注意力仍 6/6、game 屏 `img/svg/canvas=0`。④ 静音：`voice` 缺失不崩；静音下仍能靠「读牌→空格/停步」完成（不依赖音频回调）。⑤ 回归：S1/S2 可玩，原 38/38 world 测试过；`scene1/2`、`scene_horror` 不受影响。

**人工验收（通过线）**：A. 不看屏、不按 F：能从南门走到结算，三印各有 `L_TASK_*` 语音，三种音色可区分。B. 在西门故意缺 1 印：读 `sign_west` 得缺项句，**30 s 内不结算**；原路回补后可继续并 5/5。C. 三种错误（背向敲 / 敲树 / 拍中敲）都有提示且仍能完成。D. 首通 230–270 s；无 `S_TIMEOUT`、无倒计时/扣分；`hints` 不扣分。E. 关键线索逐条有预录语音＋文本＋`a11y.announce`；`WHERE_AM_I` 在 7 区正确；无正后方/精确距离要求；阈值宽容（4–5 m、35°、2.5 s、任意等待）。F. 抽读牌面与结尾逐条对上 R；声明出现；无校徽/校歌音频/未授权古琴；梅庵不称庙、六朝松不称松且不敲、孟芳不设借阅。G. 重复读牌、连敲空格、跳剧情、再来一局：三印清零，无残留定时器/重复播报。

## 10. 事实边界、待核实与主笔决断

### 10.1 事实与虚构（建议原样放进片头/尾注）

- **片头（开始页第 3 关入口下）**：「本关人物、旧资料、磁带、听点与事故均为虚构；校史与校园信息参考公开资料。夜间入校为剧情设定，非现实开放指引。」
- **尾注（结算页页脚＋`credits.md`）**：「『西门外 · 十字路口』、陈老师、阿听、阿遥、旧资料与事故为虚构，不对应真实校门或校史事件；建筑与校史信息参考东南大学官网、校史馆、四牌楼校区管委会等公开资料（2026-12-22 访问）。校歌只引『六朝松下听箫韶』一句（王步高《东南大学校歌》），不播旋律；不使用校徽；不使用未授权古琴或路口录音；回声、松风、点拍、过街提示音为新录/合成拟音。『止于至善』两句为角色体悟，非校方释义。」
- **已核事实**（牌面/旁白所据，全出自 R）：南大门 1933·杨廷宝·五校名次序 [S20]；止于至善·出《礼记·大学》·2002-03-29 校领导会议确定 [S04][S06][S07]；大礼堂 1930-03 动工·1931-04 竣工、涌泉池 2002·堂前·涌泉相报 [S16]；孟芳 1923·张謇题「图书馆」·今行政办公 [S17]；六朝松＝桧柏·相传六朝遗株·逾千年·空心 [S18][S34–S37]；梅庵 1916 茅屋三间·1933 音乐教室·王燕卿设帐授古琴·梅庵琴派·梅庵琴谱点拍 [S19][S38][S42][S43]；校歌一句＋王步高 [S09][S10]；中轴·悬铃木·约 200 米 [S15][S30][S31]；西北角 [S15][S19]。
- **红线**：**校徽**不出图/不重绘/不变形/不拟声 [S08]；**校歌**不播 mp3、不改编、不做恐怖触发，只引短句＋署名；**古琴/点拍**新录或授权、不用非遗录音、不写具体曲目；**六朝松**不敲不摸不爬不折，不写「1500 年」；**孟芳**不设借阅台/还书箱；**梅庵**不是庙；**真人**（李瑞清、江谦、王燕卿、王步高、杨廷宝、张謇等）不编第一人称台词；**敏感史**（1931 国民会议、团二大、院系调整等）不上牌、不做谜题；**事故/旧资料**不冒充校史档案；**无障碍**不神化视障、不用调侃语。
- **待核实项**：正文取最稳写法，异说只进尾注：梅庵 1914/1932 异说（正文取 1916/1933）[Q9]；孟芳 1924 说（取 1923）[Q7]；六朝松不写细数 [Q10]；大礼堂不写「4 月 30 日」；校训不写「1921 沿用至今」[Q1]；五校名照官方次序、不把「国立东南大学」塞进五名 [Q25]；梅庵 1920 年代会议史不上牌 [Q20]；吴健雄/校史馆/体育馆不写，故其争议项 [Q16][Q17][Q21][Q27] 不涉及。发布前再核 R §8；2026-12-22 之后以校方最新公布为准。

### 10.2 需要主笔决断的冲突

> FP 的「零新系统」、终章写法、`duration` 240，以及「西门」和异说口径，均收进下表；末列是「若否决」的最小改法，不需要推翻重来。

| # | 问题 | 本文建议 | 若否决 |
|---|---|---|---|
| D1 | 接受 1 个新模块 `listening.js`＋`listening` 数据块？ | **接受**：三交互＋终章门控才成立；无新按键/新任务类型 | 降级为纯 `read` 三牌盖印（删模块与三手势；「别敲树」变纯提示） |
| D2 | 占位 reach＋`listening` 发 `TASK_DONE`＋结尾 `session.end()`？ | **接受**（S2 先例，不改 `tasks.js`） | 改 `session.js` 加显式门控，或接受西门自动结算风险（不推荐） |
| D3 | 终章拆成「读 `sign_west`→绿灯→outro」＋ `story.js` 逐句 `{text,voice}`？ | **接受**；首句 subtitle-only＋`crossing_green` 出声 | 保留 FP 原 outro，绿灯只能靠 TTS/读屏 |
| D4 | `duration [150,270]`；S3 无 `S_TIMEOUT`、不计分、不计最佳？ | **接受**；若首通均 <240 s 可回写 240 | 保留 240＋45 s 基准会误伤「认真读牌」的人 |
| D5 | 正文 1916/1933、1923、「逾千年」；异说只进尾注；「西门」虚构不指真址 | **接受** | 若校方要加「一说」，只改 `L_S3_MEIAN`/`L_S3_MENGFANG` 两处，不动地图 |
| D6 | 「止不是停」为非校方释义；录音键只叙事＋预录，不真录 | **接受** | 真录音/长按需重开需求、工期另计 |

---

**交付摘要**：第 3 关《最后一拍》｜`sipailou_last_beat`；盲道 105 m、3 拐；首通约 230–270 s（`duration [150,270]`）；核心交互＝**回声 / 风 / 点拍**＋西门终章门控；P0 新增 **53 语音 + 7 音效＝60 个新音频**（P1 +7，合计 67），**0 张新图**；新模块 `listening.js`；待主笔拍板 D1–D6。
