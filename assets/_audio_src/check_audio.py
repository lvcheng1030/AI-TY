#!/usr/bin/env python3
"""《循声而至》第三关音频资产校验（只读）

    python assets/_audio_src/check_audio.py

检查：
  A. 7 个 WAV：wave 可读；44.1 kHz / 16-bit / mono；时长；峰值（无削波、有足够响度）；
     DC / 首尾淡入淡出；循环接缝（spring_drip）；点拍 3-2-1 的时间轴；回声次数与尾音；
     过街提示两遍；空树风单次起伏；录音键瞬态。
  B. 107 条 lines.csv ↔ assets/voice/{id}.mp3 ↔ manifest.json（存在、非空、MP3 帧头、hash 同步）。
  C. 静态服务器路径：起一个 127.0.0.1 的 http.server（临时端口），实际 GET 所有新音频的
     `./assets/...` 相对路径（相对 index.html），确认 200、字节数一致、Content-Type 合理。

失败退出码 = 1。依赖：numpy（已有）。
"""

from __future__ import annotations

import csv
import functools
import hashlib
import http.server
import json
import math
import pathlib
import sys
import threading
import urllib.error
import urllib.request
import wave

import numpy as np

# Windows 控制台默认非 UTF-8：显式转 UTF-8，中文报告不乱码
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass

HERE = pathlib.Path(__file__).resolve().parent
ASSETS = HERE.parent
ROOT = ASSETS.parent                      # AI-TY-3act/
SR = 44100

EXPECTED = {
    # rel path: (时长, 峰值下限, 峰值上限, 类型)
    "amb/spring_drip.wav":      (12.0, 0.50, 0.75, "loop"),
    "sfx/hall_echo.wav":        (6.8,  0.80, 0.95, "oneshot"),
    "sfx/pine_hollow.wav":      (8.0,  0.70, 0.90, "oneshot"),
    "sfx/meian_beats.wav":      (6.8,  0.80, 0.95, "oneshot"),
    "sfx/meian_last_beat.wav":  (0.6,  0.80, 0.95, "oneshot"),
    "sfx/crossing_green.wav":   (3.0,  0.75, 0.95, "oneshot"),
    "sfx/record_click.wav":     (0.6,  0.75, 0.95, "oneshot"),
}

FAILS: list[str] = []
INFOS: list[str] = []


def check(cond: bool, msg: str) -> bool:
    if cond:
        print(f"  PASS  {msg}")
    else:
        print(f"  FAIL  {msg}")
        FAILS.append(msg)
    return cond


def info(msg: str) -> None:
    INFOS.append(msg)
    print(f"  info  {msg}")


# --------------------------------------------------------------------------
# WAV 读取 / 信号工具
# --------------------------------------------------------------------------

def read_wav(path: pathlib.Path):
    with wave.open(str(path), "rb") as w:
        meta = {
            "channels": w.getnchannels(),
            "sampwidth": w.getsampwidth(),
            "framerate": w.getframerate(),
            "frames": w.getnframes(),
            "comptype": w.getcomptype(),
        }
        raw = w.readframes(meta["frames"])
    pcm = np.frombuffer(raw, dtype="<i2").astype(np.int32)
    return meta, pcm, pcm.astype(np.float64) / 32768.0


def rms_env(y: np.ndarray, win_s: float = 0.02, hop_s: float = 0.01):
    """滑动 RMS 包络；返回值第 k 项对应 [k*hop, k*hop+win) 的 RMS。"""
    w = max(1, int(round(win_s * SR)))
    h = max(1, int(round(hop_s * SR)))
    cs = np.concatenate([[0.0], np.cumsum(y * y)])
    starts = np.arange(0, max(1, len(y) - w + 1), h)
    return np.sqrt(np.maximum((cs[starts + w] - cs[starts]) / w, 0.0))


def band_share(y: np.ndarray, bands=((0, 120), (120, 800), (800, 2000), (2000, 5000), (5000, 22050))):
    spec = np.abs(np.fft.rfft(y)) ** 2
    f = np.fft.rfftfreq(len(y), 1.0 / SR)
    tot = float(spec.sum()) or 1.0
    return [round(float(100.0 * spec[(f >= a) & (f < b)].sum() / tot), 1) for a, b in bands]


def rms(y: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(y)))) if len(y) else 0.0


def db(x: float) -> float:
    return 20.0 * math.log10(max(x, 1e-12))


# --------------------------------------------------------------------------
# A. WAV
# --------------------------------------------------------------------------

def check_wavs() -> None:
    print("\n[A] 7 个 WAV（44.1k / 16-bit / mono）")
    wavs = sorted(str(p.relative_to(ASSETS)).replace("\\", "/") for p in ASSETS.rglob("*.wav"))
    check(wavs == sorted(EXPECTED), f"assets 下 WAV 清单正好是这 7 个（实际 {len(wavs)} 个）")

    rows = []
    for rel, (want_dur, pmin, pmax, kind) in EXPECTED.items():
        p = ASSETS / rel
        print(f"\n  --- {rel} ---")
        if not check(p.is_file(), "文件存在"):
            continue
        meta, pcm, y = read_wav(p)
        n = len(y)
        dur = n / SR
        check(meta["channels"] == 1, f"mono（channels={meta['channels']}）")
        check(meta["sampwidth"] == 2, f"16-bit PCM（sampwidth={meta['sampwidth']}）")
        check(meta["framerate"] == SR, f"采样率 {SR}（实际 {meta['framerate']}）")
        check(meta["comptype"] == "NONE", "未压缩 PCM")
        check(abs(dur - want_dur) <= 0.0005, f"时长 {dur:.3f}s（目标 {want_dur}s）")
        peak_i = int(np.max(np.abs(pcm)))
        peak = float(np.max(np.abs(y)))
        r = rms(y)
        clipped = int(np.sum(np.abs(pcm) >= 32767))
        check(peak_i < 32767 and clipped == 0, f"无削波样本（peak int16={peak_i} < 32767，= {db(peak):.2f} dBFS）")
        check(pmin <= peak <= pmax, f"峰值在 [{pmin:.2f}, {pmax:.2f}] 内（{peak:.3f}）")
        check(abs(float(y.mean())) < 1e-3, f"DC 偏移 < 1e-3（{y.mean():+.6f}）")
        check(not np.any(np.isnan(y)) and not np.any(np.isinf(y)), "无 NaN/Inf")
        bd = band_share(y)
        info(f"rms={r:.4f} ({db(r):.1f} dBFS)  crest={db(peak) - db(r):.1f} dB  频段% [<120,120-800,800-2k,2-5k,5k+]={bd}")

        if kind == "loop":
            # —— 无缝循环：接缝两侧的样本跳变 & RMS 连续 ——
            d = np.abs(np.diff(y))
            seam_jump = abs(float(y[0] - y[-1]))
            p99 = float(np.percentile(d, 99))
            med = float(np.median(d))
            check(seam_jump < 0.02 and seam_jump <= 0.5 * p99,
                  f"循环接缝跳变 {seam_jump:.5f} < 0.02 且 ≤ 0.5×p99 相邻差 {p99:.5f}（中位 {med:.5f}）")
            first = rms(y[: int(0.1 * SR)])
            last = rms(y[-int(0.1 * SR):])
            check(0.5 * r <= first <= 2.0 * r and 0.5 * r <= last <= 2.0 * r,
                  f"接缝两端 0.1s RMS 连续：first={first:.4f}, last={last:.4f}, 全体={r:.4f}")
            env = rms_env(y, 0.1, 0.05)
            check(float(env.min()) > 0.25 * r, f"整段无死寂：100ms RMS 最小 {env.min():.4f} > 0.25×全体 ({0.25 * r:.4f})")
            check(abs(float(y[0])) < 0.2 and abs(float(y[-1])) < 0.2, "循环首尾样本幅度正常（未 fade 到静音）")
            info(f"接缝：|y0-y_{n - 1}|={seam_jump:.5f}，首 0.1s RMS={first:.4f}，末 0.1s RMS={last:.4f}")

        elif rel.endswith("hall_echo.wav"):
            env = rms_env(y, 0.02, 0.01)
            mx = float(env.max())
            # 干敲（0.04s）与半拍后的第一声（0.34s）+ 三下渐弱（1.30 / 2.15 / 3.00）
            for t0, label in [(0.34, "还半拍"), (1.30, "第2下"), (2.15, "第3下"), (3.00, "第4下")]:
                pre = float(env[int((t0 - 0.22) * 100): int((t0 - 0.04) * 100)].max())
                pk = float(env[int(t0 * 100): int((t0 + 0.18) * 100)].max())
                check(pk > pre * 1.25, f"{label} @ {t0:.2f}s 可辨：峰值 {pk:.3f} > 1.25× 前段 {pre:.3f}（{pk / max(pre, 1e-9):.2f}×）")
            check(int(np.argmax(env[: int(0.3 * 100)])) < 30, "干敲（0.04s）是全场最强点")
            tail = rms(y[int(5.5 * SR): int(6.5 * SR)])
            late = rms(y[int(6.0 * SR): int(6.7 * SR)])
            check(tail > 0.001, f"5.5–6.5s 尾音仍在（RMS {tail:.5f} = {db(tail):.1f} dBFS > -60）")
            check(late < tail, f"尾音在衰减：6.0–6.7s RMS {late:.5f} < 5.5–6.5s {tail:.5f}")
            check(float(env[-5:].max()) < mx * 0.05, f"结尾已收干净（末 50ms 包络 {float(env[-5:].max()):.4f} < 5% 峰值）")
            info("包络峰（10ms RMS，0.25s 窗最大值）: " + str([round(float(env[int(s * 100): int((s + .25) * 100)].max()), 3) for s in np.arange(0, 6.8, 0.25)]))

        elif rel.endswith("meian_beats.wav"):
            env = rms_env(y, 0.02, 0.01)
            mx = float(env.max())
            peaks = []
            i = 1
            while i < len(env) - 1:
                if env[i] >= env[i - 1] and env[i] > env[i + 1] and env[i] > 0.25 * mx:
                    peaks.append(i * 0.01)
                    i += 25       # 至少 250ms 才认下一拍
                else:
                    i += 1
            want = [0.85, 1.60, 2.35, 3.65, 4.40, 6.05]
            check(len(peaks) == 6, f"检出 6 拍（实际 {len(peaks)}: {[round(x, 2) for x in peaks]}）")
            if len(peaks) == 6:
                check(all(abs(a - b) <= 0.08 for a, b in zip(peaks, want)),
                      f"拍点落在设计时间 ±80ms：{[round(x, 2) for x in peaks]} vs {want}")
                gaps = [round(peaks[i + 1] - peaks[i], 2) for i in range(5)]
                groups = 1 + sum(1 for g in gaps if g > 1.0)
                sizes = []
                cur = 1
                for g in gaps:
                    if g > 1.0:
                        sizes.append(cur); cur = 1
                    else:
                        cur += 1
                sizes.append(cur)
                check(groups == 3 and sizes == [3, 2, 1], f"结构 = 三拍 / 两拍 / 一拍（sizes={sizes}, gaps={gaps}）")
                check(5.9 <= peaks[-1] <= 6.2, f"最后一拍 {peaks[-1]:.2f}s 贴近 6.8s 尾（等它拍完≈6.8s 可接）")
            info(f"拍点 RMS 相对强度: {[round(float(env[int(x * 100)] / env.max()), 2) for x in (peaks if peaks else want)]}")
            info("包络峰（相对）: " + str([(round(i * .01, 2), round(float(env[i] / mx), 2)) for i in range(1, len(env) - 1) if env[i] >= env[i - 1] and env[i] > env[i + 1] and env[i] > 0.25 * mx]))

        elif rel.endswith("meian_last_beat.wav"):
            env = rms_env(y, 0.01, 0.005)
            t_pk = int(np.argmax(env)) * 0.005
            check(t_pk < 0.03, f"起音快：包络峰在 {t_pk:.3f}s（<30ms）")
            check(rms(y[int(0.25 * SR): int(0.5 * SR)]) < 0.25 * r, "0.25–0.5s 已明显衰减（收尾）")
            info(f"前 10ms RMS {rms(y[:441]):.3f}；全段 rms {r:.3f}")

        elif rel.endswith("crossing_green.wav"):
            env = rms_env(y, 0.02, 0.01)
            mx = float(env.max())
            active = env > 0.06 * mx
            runs = []
            i = 0
            while i < len(active):
                if active[i]:
                    j = i
                    while j < len(active) and active[j]:
                        j += 1
                    runs.append((i * 0.01, j * 0.01))
                    i = j
                else:
                    i += 1
            # 合并间隔 < 250ms 的 run（双音提示内部的换音）
            merged = []
            for a, b in runs:
                if merged and a - merged[-1][1] < 0.25:
                    merged[-1] = (merged[-1][0], b)
                else:
                    merged.append((a, b))
            check(len(merged) == 2, f"检出 2 声过街提示（实际 {len(merged)}: {[(round(a,2),round(b,2)) for a,b in merged]}）")
            if len(merged) == 2:
                check(abs(merged[0][0] - 0.18) <= 0.06 and abs(merged[1][0] - 1.65) <= 0.06,
                      f"两声起点 ≈0.18s / 1.65s（{merged[0][0]:.2f} / {merged[1][0]:.2f}）")
                check(merged[1][0] - merged[0][1] >= 0.4, f"两声之间静空 {merged[1][0] - merged[0][1]:.2f}s（>=0.4s）")
            check(float(env[-5:].max()) < 0.1 * mx, "3.0s 前已收干净")

        elif rel.endswith("pine_hollow.wav"):
            env = rms_env(y, 0.05, 0.025)
            mx = float(env.max())
            tm = int(np.argmax(env)) * 0.025
            check(3.4 <= tm <= 5.0, f"唯一主起伏的峰值在 {tm:.2f}s（3.4–5.0s）")
            envw = rms_env(y, 0.25, 0.05)          # 0.25s 平滑包络，避免噪声抖动被当成多段起伏
            mw = float(envw.max())
            hot = envw > 0.75 * mw
            runs = 0
            prev = False
            for v in hot:
                if v and not prev:
                    runs += 1
                prev = v
            check(runs == 1, f"0.25s 平滑包络 >75% 峰值的区段只有 1 段（实际 {runs}）")
            check(float(env[int(0.15 * 100): int(0.5 * 100)].max()) < 0.45 * mx,
                  f"起头安静（0.15–0.5s 最大 {float(env[int(0.15 * 100): int(0.5 * 100)].max()) / mx:.2f}×峰值）")
            check(float(env[-8:].max()) < 0.12 * mx, "尾部已收（末 0.2s < 12% 峰值）")
            bd = band_share(y)
            check(bd[1] >= 60.0 and bd[4] <= 5.0, f"风以 120–800Hz 空腔为主（{bd[1]}%），高频叶声克制（5k+ {bd[4]}%）")
            info(f"主起伏峰 {tm:.2f}s；0.25s 平滑包络（每 0.2s 取一点，相对峰值）: "
                 + str([round(float(v / mw), 2) for v in envw[::4]]))

        elif rel.endswith("record_click.wav"):
            env = rms_env(y, 0.01, 0.005)
            mx = float(env.max())
            t_pk = int(np.argmax(env)) * 0.005
            check(t_pk <= 0.05, f"按键主瞬态在 {t_pk:.3f}s（<=50ms）")
            early = rms(y[: int(0.05 * SR)])
            late = rms(y[int(0.30 * SR): int(0.55 * SR)])
            check(early > late * 1.5, f"按键瞬态强于尾部机构声（{early:.3f} vs {late:.4f}）")
            check(rms(y[-int(0.03 * SR):]) < 0.01, "结尾已收干净")

        rows.append((rel, dur, peak, r, bd))

    print("\n  汇总：")
    print("  " + "-" * 118)
    print(f"  {'file':<28} {'dur':>6} {'peak':>7} {'dBFS':>7} {'RMS':>7} {'crest':>6}   band% [<120,120-800,800-2k,2-5k,5k+]")
    for rel, dur, peak, r, bd in rows:
        print(f"  {rel:<28} {dur:6.2f} {peak:7.3f} {db(peak):7.2f} {r:7.4f} {db(peak) - db(r):6.1f}   {bd}")


# --------------------------------------------------------------------------
# B. 语音
# --------------------------------------------------------------------------

def text_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def check_voice() -> None:
    print("\n[B] lines.csv ↔ assets/voice/*.mp3 ↔ manifest.json")
    lines_csv = ROOT / "content" / "lines.csv"
    voice_dir = ASSETS / "voice"
    with lines_csv.open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    ids = [r["id"].strip() for r in rows]
    check(len(rows) == 107, f"lines.csv 共 {len(rows)} 条（应 107）")
    check(len(set(ids)) == len(ids), "line id 无重复")

    manifest = json.loads((voice_dir / "manifest.json").read_text(encoding="utf-8"))
    check(set(manifest) == set(ids), f"manifest.json 的 key 与 lines.csv id 一一对应（manifest {len(manifest)} / csv {len(ids)}）")

    missing, tiny, badmagic, badhash = [], [], [], []
    total = 0
    for r in rows:
        i = r["id"].strip()
        p = voice_dir / f"{i}.mp3"
        if not p.is_file() or p.stat().st_size == 0:
            missing.append(i); continue
        sz = p.stat().st_size
        total += sz
        if sz < 2000:
            tiny.append(f"{i}:{sz}")
        with p.open("rb") as f:
            b = f.read(3)
        if not (b[:3] == b"ID3" or (b[0] == 0xFF and (b[1] & 0xE0) == 0xE0)):
            badmagic.append(i)
        m = manifest.get(i)
        if not m or m.get("hash") != text_hash(r["text"].strip()) or m.get("voice") != r["voice"].strip() or m.get("text") != r["text"].strip():
            badhash.append(i)

    check(not missing, f"107 条全部有非空 assets/voice/{{id}}.mp3（缺 {len(missing)}: {missing[:5]}）")
    check(not tiny, f"没有过小（<2KB）的 mp3（{len(tiny)}）")
    check(not badmagic, f"mp3 文件头都是 ID3 或 MPEG 帧同步（异常 {len(badmagic)}）")
    check(not badhash, f"manifest 的 text/hash/voice 与 lines.csv 完全同步（异常 {len(badhash)}）")
    extra = sorted(f.name for f in voice_dir.glob("*.mp3") if f.stem not in set(ids))
    check(not extra, f"没有多余 mp3（{extra[:5]}）")
    check(len(list(voice_dir.glob("*.mp3"))) == 107, f"assets/voice 共 {len(list(voice_dir.glob('*.mp3')))} 个 mp3")
    info(f"voice 总计 {total / 1024 / 1024:.2f} MB；新增 80 个 + 保留 27 个（旧 27 个未重出）")
    names = sorted(p.name for p in voice_dir.glob("*.mp3"))
    info("新增样例: " + ", ".join(names[-5:]))


# --------------------------------------------------------------------------
# C. 静态服务器路径（真实 GET）
# --------------------------------------------------------------------------

def check_http() -> None:
    print("\n[C] 静态服务器路径（http.server 临时端口，真实 GET）")

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a, **k):    # 静音
            pass

    handler = functools.partial(Quiet, directory=str(ROOT))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = srv.server_address[1]
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    base = f"http://127.0.0.1:{port}/"
    try:
        paths = [
            "index.html",
            "src/audio/materials.js",
            "assets/voice/manifest.json",
            "assets/voice/L_S3_HALL.mp3",
            "assets/amb/wind.mp3",
            "assets/amb/spring_drip.wav",
            *["assets/" + rel for rel in EXPECTED if rel.startswith("sfx/")],
        ]
        for rel in paths:
            url = base + rel
            try:
                with urllib.request.urlopen(url, timeout=10) as res:
                    body = res.read()
                    ctype = res.headers.get("Content-Type", "")
                    status = res.status
                want = (ROOT / rel).stat().st_size
                check(status == 200 and len(body) == want, f"GET /{rel} → {status}, {len(body)}B, {ctype}")
            except Exception as e:  # noqa: BLE001
                check(False, f"GET /{rel} 异常：{type(e).__name__}: {e}")
        # 旧路径（_audio_src 不应被当作音频引用）：确认错目录会 404，路径拼错能暴露
        try:
            urllib.request.urlopen(base + "assets/sfx/spring_drip.wav", timeout=5)
            check(False, "错放路径 assets/sfx/spring_drip.wav 竟然 200（应 404）")
        except urllib.error.HTTPError as e:
            check(e.code == 404, "对照：assets/sfx/spring_drip.wav 不存在（404），说明 audioUrls 的目录归属必须正确")
    finally:
        srv.shutdown()
        srv.server_close()


def main() -> int:
    print("=" * 70)
    print("《循声而至》第三关音频资产校验")
    print("=" * 70)
    check_wavs()
    check_voice()
    check_http()
    print("\n" + "=" * 70)
    if FAILS:
        print(f"RESULT: {len(FAILS)} FAILURE(S)")
        for f in FAILS:
            print("  -", f)
        return 1
    print("RESULT: ALL PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
