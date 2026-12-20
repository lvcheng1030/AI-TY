# 隐藏恐怖关卡 & 盲文关卡

## A. 隐藏恐怖关卡「那一声」—— `src/game/horror.js`

就藏在**正常流程**里，不加载页面、不切场景：

1. **异常回声**：在路灯附近（x≈0，z≈-12.8，半径 3.3m）敲杖 →
   西侧草地传来一个"不一样的"声音：低频下行的呻吟 + 带通耳语噪声（HRTF 定位）。
   敲得越近声音越清楚。没有任何 UI 提示。
2. **进入**：顺着声音往西走进草地（x ∈ [-7.3,-4.75]，z ∈ [-18.6,-11.4]）→ 立刻进入隐藏关卡。
   进入时会：`tasks.dispose()` 冻结任务、`traffic.reset()` 停掉随机车、`voice.stopAll()`、
   `audio.stopAmbience()`。
3. **失真音乐**：一段 55Hz 锯齿波 + 失谐 + 低通 + 波形整形的嗡鸣，
   随「走过的距离 / 时间」逐渐变大（12m 或 20s 封顶）。
4. **撞车**：白噪冲击 + 低频轰 + 6 个金属方波，`audio.stop()` 全静音。
5. **2.2 秒死寂**。
6. **混乱**：警笛（方波 LFO 摆频锯齿）+ 3 个 crowd 声源 + traffic_low；
   屏幕开始 **剧烈抖动**（`document.body.style.transform` 每帧随机 ±16px / ±1.1°）；
   血迹溅上屏幕（Canvas 程序化血点 / 飞溅 / 流挂）；大字 **「跑！！」**；
   玩家被 `player.teleport` 到随机 2.4~4m 处（避开盲道与入口）；1.6s 后开始判定。
7. **原路返回**：踩回盲道（`scene.onTactile`）或回到进入点 2.6m 内 → 逃出 →
   结局卡片（愧疚 / 逃离）+「重新开始」。

状态机：`idle → grow → silence → chaos → escaped`。
`main.js` 的 tick 里调用 `horror.update(dt, p)`；`horror.isActive()` 时屏蔽普通 ASSIST 提示与车辆。

### A.1 恐怖地图「西门外 · 十字路口」 —— `content/scene_horror.json`

走进草地缺口的那一刻，`horror.enter()` 会 **`scene.load(horrorScene)` + `emit(SCENE_LOADED)` + `player.teleport(start)`**：
不刷新页面，无缝把场景换成一张独立的十字路口地图（地图 JSON 在 init 时预取好）。

```
z = 0        起点（南侧人行道）
z = -12.6    盲道结束，路缘在 -13.1
z = -13.35   护栏 h_guard_w / h_guard_e —— 中间留出 3.8m 的斑马线缺口
z = -13.1 ~ -22.6   东西向马路（80m 宽），斑马线 8 条白条，中线虚线 z=-17.85
z = -22.6    北侧路缘，盲道从 -22.9 接到 -28.6
z = -33      教学楼外墙 h_building（28×3，9m 高，亮着窗）
```

- **撞车点**：走满 `horror.crashWalk = 17` 米（或 `crashTime = 24s`）→ 正好在斑马线中间 z≈-17
- **原路返回**：踩回盲道（两段盲道各自在 z>-12.6 / z<-22.9）或回到起点 2.6m 内 → 逃出
- 环境声：`h_traffic_w` / `h_traffic_e`（traffic_low）、`h_wind`（wind）→ 进图后 `audio.playAmbience(emitters)`，撞车时被 `audio.stop()` 一并掐掉

**14 个道具**（全部按 `h_` 前缀分派到 `buildHorrorModel`）：

| id | rect | 模型 |
|---|---|---|
| h_lamp_a / h_lamp_b | 路灯 ×2 | 复用 buildLamp |
| h_bin | 垃圾桶 | 复用 buildBin |
| h_bench | 2.1,-8.2, 0.6×1.8 | 坐面+靠背+4 腿 |
| h_roadsign | -2.7,-11.7 | 立杆+蓝白方牌+十字 |
| h_guard_w / h_guard_e | 路缘护栏 ×2 | 立柱 + 2 道横杆 |
| h_cone_a / h_cone_b | 路锥 ×2 | 方底座+锥体+白反光带 |
| h_wreck | 3.6,-19.2, 4.4×2.0 | 撞毁车：缺一轮、车头塌、车尾翘、冒烟 |
| h_debris | -2.3,-18.9 | 9 块散落玻璃/车壳碎片 |
| h_light | -2.6,-22.2 | 信号灯：杆+挑臂+灯箱+红黄绿 |
| h_busstop | -2.8,-27.6 | 站牌+候车亭顶 |
| h_building | -14,-33, 28×3 | 楼体+檐口+3 排亮窗 |

**地面标线**：`scene_horror.json` 的 `marks`：

- `crosswalk` → 8 条白条（`Builder.beam`）
- `laneDashes` → 车道虚线

`webgl.buildTactile()` 在收尾时检测 `scene.json.marks`，生成白/黄两个额外 part（所以恐怖地图的 tactileMesh 有 5 个 part，场景 1 仍是 3 个）。

### A.2 建模流程（给这张图加新道具的 4 步）

1. `content/scene_horror.json` → `obstacles` 里加一条：`{ "id": "h_xxx", "rect": [x,z,w,h], "sfx": "blocked" }`
2. `src/ui/webgl.js` → 写一个 `buildXxx(rect)`：
   - `const P = new Parts();`
   - `const b = P.begin(C.color, glow);` → 用 `Builder` 的图元：
     `box(cx,cy,cz,sx,sy,sz)` / `tube(p1,p2,r1,r2,segs)` / `torusY` / `torusZ` / `disk` / `cylinder` / `beam(cx,cy,cz,ux,uz,len,width,height)`
   - `return P.finish();` → 返回 `[{ mesh, color, glow }]`
3. 在 `buildHorrorModel(id, rect)` 里按 id 分派（`h_wreck`→buildCar(rect,true) 等）
4. 跑 `_horror_models_test.mjs` 确认 parts>0、无异常

渲染路径：`sonar.resolveTarget`（敲杖命中）→ `webgl.modelFor(target)` → `buildHorrorModel` →
`webgl.drawMesh(part.mesh, part.color, part.glow, alpha)`（预乘加色 + 光照 + 雾）。

---

## B. 盲文关卡「盲文阅览室」—— `src/game/braille.js` + `content/scene2.json`

**入口**：起始页底部「换一个关卡：盲文阅览室 →」链接（`?scene=scene2`）。
`main.loadScene()` 读 `?scene=` 参数决定载入 `content/sceneN.json`。

**玩法**：

1. 走廊两侧有三块盲文牌（`scene2.json.braille.plates`）。
   走近 1.9m 内 → 底部出现「盲文牌 · 按 E 触摸」。
2. 按 **E** → 面板显示：
   - **点阵**：每个 Unicode 盲文字符拆成 2×3 的凸点（实心 = 摸到的点）
   - 原始盲文串（大字）
   - **翻译**（中文）：`百位是 3。` / `十位是 2。` / `个位是 1。`
3. 走廊尽头是阅览室的门（z≈-16）。走近 → 按 **E** → 门禁键盘（数字键 0-9 / Enter / Backspace，也可点按钮）。
4. 输入 **321** → 「咔哒」→ `emit(EVENTS.TASK_DONE, { taskId: 'braille_solved' })` → 本关结算。
   输错 → 「密码不对。再摸一遍盲文牌。」

实现细节：
- 数据全部来自 `scene2.json` 的 `braille` 字段（code / plates / interactRadius / doorRadius）
- 键盘用 capture 阶段 + `stopImmediatePropagation` 抢在 screens.js 的数字快捷键之前
- 盲文 Unicode：`⠼`=数字符，`⠉`=3，`⠃`=2，`⠁`=1
- 门禁打开时只有数字 / Enter / Backspace / Esc / E 被吞掉，WASD 照常可以走

## 测试

- `_horror_test.mjs`：19 项（提示区判定 / 进入 / 冻结任务 / 撞车静音 / 随机化 / 宽限期 / 逃出 / reset）全过
- `_braille_test.mjs`：14 项（靠近提示 / E 打开 / 点阵 / 翻译 / 门禁 / 错误与正确密码）全过
