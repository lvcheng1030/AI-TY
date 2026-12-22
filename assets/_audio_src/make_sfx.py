#!/usr/bin/env python3
"""《循声而至》第三关 · 7 个音效的离线合成脚本（numpy + wave，零第三方音频库）

产物（44.1 kHz / 16-bit / mono PCM WAV）：
  assets/amb/spring_drip.wav      12.0 s  涌泉池水声（无缝循环）
  assets/sfx/hall_echo.wav         6.8 s  大礼堂：干敲 → 300 ms 还半拍 → 再三下渐弱 + 长混响
  assets/sfx/pine_hollow.wav       8.0 s  六朝松：空树腔风（一次明显起伏 + 远处叶声）
  assets/sfx/meian_beats.wav       6.8 s  梅庵点拍：3 拍 → 2 拍 → 1 拍
  assets/sfx/meian_last_beat.wav   0.6 s  接上的最后一拍（与点拍同音色）
  assets/sfx/crossing_green.wav    3.0 s  两声过街提示（两遍双音提示，**无人声**）
  assets/sfx/record_click.wav      0.6 s  录音键：按下 → 锁扣 → 磁带起转

全部是**合成拟音**：不是实景录音，也不是历史录音；不使用任何非遗/古琴/校歌素材。
固定随机种子，逐字节可复现。脚本位于 assets/_audio_src/，不参与网页加载。

用法：
    python assets/_audio_src/make_sfx.py            # 重出全部 7 个
    python assets/_audio_src/make_sfx.py --only hall_echo pine_hollow
"""

from __future__ import annotations

import argparse
import wave
from pathlib import Path

import numpy as np

SR = 44100
ASSETS = Path(__file__).resolve().parents[1]
AMB_DIR = ASSETS / "amb"
SFX_DIR = ASSETS / "sfx"

# 标的峰值（dBFS = 20*log10(peak)）：
#   sfx 0.84–0.92（-1.5 ~ -0.7 dBFS，留 0.7 dB 余量，绝不削波）；
#   amb 0.62（水声是底噪，峰值留给水滴，主增益 0.28 后更轻）。
PEAK_AMB = 0.62
PEAK_SFX = 0.90


# --------------------------------------------------------------------------
# 基础工具
# --------------------------------------------------------------------------

def seconds(n: int) -> np.ndarray:
    return np.arange(n, dtype=np.float64) / SR


def band_noise(n: int, rng: np.random.Generator, lo: float, hi: float,
               order: int = 2) -> np.ndarray:
    """频域 Butterworth 带通白噪声；零均值、单位标准差。"""
    x = rng.standard_normal(n)
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(n, 1.0 / SR)
    f = np.maximum(f, 1e-3)
    mag = 1.0 / np.sqrt(1.0 + (lo / f) ** (2 * order))
    mag *= 1.0 / np.sqrt(1.0 + (f / hi) ** (2 * order))
    y = np.fft.irfft(spec * mag, n)
    y -= y.mean()
    sd = y.std()
    return y / sd if sd > 0 else y


def smooth_curve(n: int, rng: np.random.Generator, rate_hz: float) -> np.ndarray:
    """慢速随机控制曲线（≈N(0,1)），用来做自然的起伏/颤动。"""
    return band_noise(n, rng, 0.02, rate_hz, order=1)


def fft_convolve(x: np.ndarray, h: np.ndarray) -> np.ndarray:
    """FFT 卷积（numpy 自带的 np.convolve 对 30 万样本太慢）。"""
    n = len(x) + len(h) - 1
    nfft = 1 << (n - 1).bit_length()
    y = np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(h, nfft), nfft)
    return y[:n]


def fade_edges(y: np.ndarray, in_s: float, out_s: float) -> np.ndarray:
    """sin² 淡入 + cos² 淡出；首尾样本严格为 0，避免“咔”声。"""
    n = len(y)
    ni = min(n, int(round(in_s * SR)))
    no = min(n, int(round(out_s * SR)))
    if ni > 0:
        y[:ni] *= np.sin(np.linspace(0.0, np.pi / 2, ni)) ** 2
    if no > 0:
        y[n - no:] *= np.cos(np.linspace(0.0, np.pi / 2, no)) ** 2
    return y


def normalize(y: np.ndarray, peak: float) -> np.ndarray:
    m = float(np.max(np.abs(y)))
    if m <= 0:
        raise ValueError("空信号")
    return y * (peak / m)


def rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(x))))


def write_wav(path: Path, y: np.ndarray) -> None:
    """写 16-bit PCM mono WAV。y 为 [-1,1] 浮点。"""
    if y.ndim != 1:
        raise ValueError("只写 mono")
    if float(np.max(np.abs(y))) >= 0.999:
        raise ValueError(f"{path.name}: 峰值过高，可能削波")
    pcm = np.round(np.clip(y, -1.0, 1.0) * 32767.0).astype("<i2")
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


# --------------------------------------------------------------------------
# 1) spring_drip —— 12.0 s 无缝循环：涌泉池水声
# --------------------------------------------------------------------------

def make_spring_drip() -> np.ndarray:
    """细流 + 低音鼓泡的水床，叠加 26 颗主水滴 / 55 个小泡 / 42 个细碎水花。

    无缝循环的做法：
      · 水床多生成 0.45 s，首 0.45 s 与尾部做**等功率**交叉淡化（cos/sin），
        循环接缝两侧都是同一段连续噪声（不是简单 fade 到静音）；
      · 所有水滴/水泡按环形时间取模写入，跨过接缝的水滴尾巴会自然出现在开头。
    """
    rng = np.random.default_rng(4101)
    dur = 12.0
    n = int(round(SR * dur))
    xf = int(round(0.45 * SR))
    m = n + xf
    t = seconds(m)

    # 表层细流：380–3600 Hz，缓慢的呼吸
    flow = band_noise(m, rng, 380.0, 3600.0, 2)
    flow *= (0.62 + 0.22 * np.sin(2 * np.pi * 0.083 * t + 0.4)
             + 0.16 * np.tanh(smooth_curve(m, rng, 0.6)))

    # 低音鼓泡：120–620 Hz，用慢速随机包络做出“咕嘟”的成团感
    bub = band_noise(m, rng, 120.0, 620.0, 2)
    bub *= 0.38 + 0.62 * (0.5 + 0.5 * np.tanh(smooth_curve(m, rng, 4.2) * 1.25)) ** 2

    bed = 0.44 * flow + 0.58 * bub
    bed *= 0.085 / rms(bed)          # 水床 RMS 定在约 0.085，把峰值留给水滴

    out = np.zeros(n)
    w = np.arange(xf) / xf
    out[:xf] = bed[:xf] * np.sqrt(w) + bed[n:n + xf] * np.sqrt(1.0 - w)
    out[xf:] = bed[xf:n]

    def add(seg: np.ndarray, at_s: float) -> None:
        i0 = int(round(at_s * SR)) % n
        idx = (i0 + np.arange(len(seg))) % n
        out[idx] += seg

    def plink(f_hi: float, f_lo: float, amp: float, decay: float,
              splash: float = 0.0) -> np.ndarray:
        """一颗水滴：短促下滑的“嘀嗒”+ 一点高频水花。"""
        nd = int(0.42 * SR)
        tt = seconds(nd)
        glide = 0.010 + 0.006 * rng.random()
        phase = 2 * np.pi * (f_lo * tt + (f_hi - f_lo) * glide * (1 - np.exp(-tt / glide)))
        env = np.exp(-tt * decay) * (1 - np.exp(-tt / 0.0022))
        y = np.sin(phase) * env + 0.30 * np.sin(2 * phase + 0.6) * env * np.exp(-tt * decay * 0.7)
        if splash > 0:
            y = y + splash * band_noise(nd, rng, 1200.0, 6000.0, 2) * np.exp(-tt * 110.0)
        k = int(0.03 * SR)
        y[-k:] *= np.cos(np.linspace(0, np.pi / 2, k)) ** 2
        return amp * y

    # 主水滴 26 颗：0.09–0.24 振幅，音高/衰减各不相同（不是机械重复）
    for t0 in np.sort(rng.uniform(0.05, dur - 0.05, 26)):
        f_hi = float(rng.uniform(1350.0, 2300.0))
        f_lo = float(f_hi * rng.uniform(0.52, 0.68))
        amp = float(rng.uniform(0.09, 0.24))
        decay = float(rng.uniform(34.0, 58.0))
        add(plink(f_hi, f_lo, amp, decay, splash=float(rng.uniform(0.05, 0.16))), float(t0))
        if rng.random() < 0.35:      # 落水后被水面弹起的一小声
            add(plink(f_hi * 0.90, f_lo * 0.90, amp * 0.42, decay * 1.6), float(t0) + float(rng.uniform(0.055, 0.09)))

    # 低音小鼓泡 55 颗：更闷、更短，让水面“活”起来
    for t0 in rng.uniform(0.0, dur, 55):
        f_hi = float(rng.uniform(300.0, 620.0))
        f_lo = float(f_hi * rng.uniform(0.55, 0.72))
        add(plink(f_hi, f_lo, float(rng.uniform(0.025, 0.07)), float(rng.uniform(55.0, 95.0))), float(t0))

    # 细碎水花（很轻的 tick）
    tick_n = int(0.05 * SR)
    tick = band_noise(tick_n, rng, 2200.0, 7000.0, 2) * np.exp(-seconds(tick_n) * 120.0)
    for t0 in rng.uniform(0.0, dur, 42):
        add(tick * float(rng.uniform(0.008, 0.025)), float(t0))

    out -= out.mean()
    return normalize(out, PEAK_AMB)


# --------------------------------------------------------------------------
# 2) hall_echo —— 6.8 s：大礼堂敲击 + 长混响
# --------------------------------------------------------------------------

def _hall_knock(rng: np.random.Generator, bright: float = 1.0,
                body: float = 1.0) -> np.ndarray:
    """一下木石质感的“叩”——低频体 + 中频木腔 + 短促宽带敲击。"""
    n = int(0.55 * SR)
    t = seconds(n)
    atk = 1.0 - np.exp(-t / 0.0018)
    # 低频体（木/石）+ 800–1200 Hz 的腔体泛音：保证手机小喇叭也听得到“叩”的敲击点
    tone = (
        0.46 * np.sin(2 * np.pi * 86.0 * t + 0.25) * np.exp(-t * 22.0)
        + 0.42 * np.sin(2 * np.pi * 163.0 * t + 1.05) * np.exp(-t * 30.0)
        + 0.34 * np.sin(2 * np.pi * 297.0 * t + 0.40) * np.exp(-t * 44.0)
        + 0.28 * np.sin(2 * np.pi * 514.0 * t + 1.80) * np.exp(-t * 62.0)
        + 0.24 * np.sin(2 * np.pi * 780.0 * t + 0.70) * np.exp(-t * 75.0)
        + 0.16 * np.sin(2 * np.pi * 1180.0 * t + 1.30) * np.exp(-t * 95.0)
    ) * body
    click = band_noise(n, rng, 700.0, 5200.0, 2) * np.exp(-t * 150.0) * 0.82 * bright
    y = (tone + click) * atk
    y = np.tanh(y * 1.25) / 1.25
    k = int(0.06 * SR)
    y[-k:] *= np.cos(np.linspace(0, np.pi / 2, k)) ** 2
    return y


def _hall_ir(rng: np.random.Generator) -> np.ndarray:
    """礼堂脉冲响应：25 ms 预延迟 + 8 个早期反射 + 3 层阻尼不同的扩散尾（单位能量）。

    混响要拖到 6.8 s 文件末尾：末次回声 3.0 s，低频 RT60≈8.0 s、中频≈6.0 s、高频≈3.2 s，
    再加 4.6 s 的 IR 长度，让尾音一路收到 6.8 s（末端 0.35 s 收干净）。
    """
    dur = 4.6
    n = int(round(dur * SR))
    t = seconds(n)

    # 砖石/木构礼堂的“暗”长尾：低频拖得最久，高频先没
    low = band_noise(n, rng, 70.0, 900.0, 2) * (10 ** (-3.0 * t / 8.0))
    mid = band_noise(n, rng, 700.0, 2600.0, 2) * (10 ** (-3.0 * t / 6.0))
    hi = band_noise(n, rng, 2200.0, 6500.0, 2) * (10 ** (-3.0 * t / 3.2))
    out = 0.72 * low + 0.95 * mid + 0.36 * hi

    # 早期反射（短促的宽带噪声簇，比单点脉冲自然）
    er = np.zeros(n)
    m = int(0.09 * SR)
    tt = seconds(m)
    for delay, gain in [(0.013, 0.42), (0.026, 0.34), (0.041, 0.27), (0.058, 0.21),
                        (0.079, 0.16), (0.104, 0.12), (0.137, 0.09), (0.171, 0.065)]:
        b = band_noise(m, rng, 200.0, 3000.0, 2) * np.exp(-tt * 70.0) * (1 - np.exp(-tt / 0.002))
        i = int(delay * SR)
        er[i:i + m] += gain * b
    out += er

    pre = int(0.025 * SR)                     # 25 ms 预延迟
    out = np.concatenate([np.zeros(pre), out])[:n]

    k = int(0.55 * SR)                        # 尾端 0.55 s 收干净
    out[-k:] *= np.cos(np.linspace(0, np.pi / 2, k)) ** 2
    out -= out.mean()
    out /= np.sqrt(np.sum(out ** 2))
    return out


def make_hall_echo() -> np.ndarray:
    """干敲 40 ms 起 → 340 ms“还半拍” → 1.30/2.15/3.00 s 三下渐弱 → 长混响拖到 6.8 s。"""
    rng = np.random.default_rng(4102)
    n = int(round(6.8 * SR))
    events = np.zeros(n)

    # (onset s, gain, brightness)：敲一下 → 半拍后先还一下 → 再三下渐弱
    plan = [
        (0.040, 1.00, 1.00),
        (0.340, 0.62, 0.72),
        (1.300, 0.50, 0.60),
        (2.150, 0.38, 0.52),
        (3.000, 0.27, 0.44),
    ]
    for t0, amp, bright in plan:
        k = _hall_knock(rng, bright=bright)
        i = int(round(t0 * SR))
        m = min(len(k), n - i)
        events[i:i + m] += amp * k[:m]

    ir = _hall_ir(rng)
    wet = fft_convolve(events, ir)[:n]
    # 湿声能量 = 干声能量的 1.35 倍（约 -3 dB 的干湿比），既听得到敲击点，尾音也明显
    wet *= 1.35 * np.sqrt(np.sum(events ** 2)) / max(np.sqrt(np.sum(wet ** 2)), 1e-12)

    y = 0.80 * events + wet
    y -= y.mean()
    y = fade_edges(y, 0.001, 0.35)
    return normalize(y, 0.92)


# --------------------------------------------------------------------------
# 3) pine_hollow —— 8.0 s：六朝松“空树腔”风
# --------------------------------------------------------------------------

def make_pine_hollow() -> np.ndarray:
    """中低频 110–760 Hz 空腔风；4.05 s 一次明显鼓起；很轻的远处叶声。"""
    rng = np.random.default_rng(4103)
    n = int(round(8.0 * SR))
    t = seconds(n)

    # 一次明显的“静 → 鼓起 → 回落”，6.45 s 仅留一个很轻的余波
    gust = (0.10
            + 0.90 * np.exp(-((t - 4.05) / 1.22) ** 2)
            + 0.16 * np.exp(-((t - 6.45) / 0.72) ** 2))
    gust *= 0.85 + 0.15 * np.tanh(smooth_curve(n, rng, 0.55))
    gust = np.clip(gust, 0.02, 1.25)

    # 1) 空腔宽频主体
    body = band_noise(n, rng, 110.0, 640.0, 2)
    # 2) 空树筒的窄带共鸣（150–212 / 238–318 / 360–472 / 590–760 Hz）
    res = (0.95 * band_noise(n, rng, 150.0, 212.0, 2)
           + 0.72 * band_noise(n, rng, 238.0, 318.0, 2)
           + 0.52 * band_noise(n, rng, 360.0, 472.0, 2)
           + 0.30 * band_noise(n, rng, 590.0, 760.0, 2))

    # 3) 气柱“呜呜”音：缓慢游移的基频（约 168 Hz）+ 泛音；靠 tanh 补出手机外放也有的泛音
    f0 = 168.0 + 13.0 * np.sin(2 * np.pi * 0.085 * t + 0.7) + 5.0 * np.sin(2 * np.pi * 0.23 * t + 1.9)
    ph = 2 * np.pi * np.cumsum(f0) / SR
    whoo = (np.sin(ph) + 0.46 * np.sin(2 * ph + 0.4)
            + 0.22 * np.sin(3 * ph + 1.1) + 0.10 * np.sin(5 * ph + 0.2))
    whoo *= 0.22 * (0.15 + 0.85 * gust ** 1.6)

    # 4) 远处叶声：高频很轻，只在中段阵风里出现
    leaf = band_noise(n, rng, 1700.0, 5200.0, 2)
    flick = 0.40 + 0.60 * (0.5 + 0.5 * np.tanh(smooth_curve(n, rng, 4.0) * 1.2))
    leaf *= 0.19 * gust ** 2.0 * flick

    y = (0.42 * body + 0.34 * res) * gust ** 0.85 + whoo + leaf
    y = np.tanh(y * 1.6) / 1.6
    y -= y.mean()
    y = fade_edges(y, 0.70, 1.35)
    return normalize(y, 0.80)


# --------------------------------------------------------------------------
# 4) meian_beats / 5) meian_last_beat —— 梅庵点拍
# --------------------------------------------------------------------------

def _wood_beat(f0: float = 440.0, dur: float = 0.52, seed: int = 1,
               body: float = 1.0, bright: float = 1.0) -> np.ndarray:
    """一声木质“点拍”：440 Hz 主音 + 非谐泛音 + 110 Hz 木体 + 极短敲击噪声。"""
    rng = np.random.default_rng(seed)
    n = int(round(dur * SR))
    t = seconds(n)
    atk = 1.0 - np.exp(-t / 0.0018)
    env = np.exp(-t * 14.0)

    tone = (1.00 * np.sin(2 * np.pi * f0 * t)
            + 0.52 * np.sin(2 * np.pi * (f0 * 1.52) * t + 0.35) * np.exp(-t * 8.0)
            + 0.32 * np.sin(2 * np.pi * (f0 * 2.36) * t + 0.90) * np.exp(-t * 14.0)
            + 0.16 * np.sin(2 * np.pi * (f0 * 3.31) * t + 0.20) * np.exp(-t * 22.0))
    tone *= env * atk

    low = 0.62 * np.sin(2 * np.pi * 110.0 * t + 0.15) * np.exp(-t * 24.0) * body
    click = band_noise(n, rng, 800.0, 5000.0, 2) * np.exp(-t * 150.0) * 0.80 * bright
    click *= 1 - np.exp(-t / 0.0008)

    y = 0.58 * tone + low + click
    y = np.tanh(y * 1.3) / 1.25
    k = int(0.045 * SR)
    y[-k:] *= np.cos(np.linspace(0, np.pi / 2, k)) ** 2
    return y


# 点拍时间轴（总长 6.8 s；fx.ms=6800，最后一拍落在 6.05 s，尾音收在 6.8 s 内）：
#   三拍 0.85 / 1.60 / 2.35   （拍间隔 0.75 s）
#   两拍 3.65 / 4.40          （拍间隔 0.75 s，组间静空 1.30 s）
#   一拍 6.05                  （组间静空 1.65 s；之后约 0.75 s 的尾音）
# 3+2+1 是「三、二、一——」/ 321 母题的同构；字尾留白足够数得清，不赶。
MEIAN_BEATS = [
    (0.85, 0.86, 100),
    (1.60, 0.82, 101),
    (2.35, 0.78, 102),
    (3.65, 0.86, 103),
    (4.40, 0.80, 104),
    (6.05, 0.92, 105),
]


def make_meian_beats() -> np.ndarray:
    n = int(round(6.8 * SR))
    out = np.zeros(n)
    for t0, amp, seed in MEIAN_BEATS:
        k = _wood_beat(f0=440.0, dur=0.52, seed=seed)
        i = int(round(t0 * SR))
        m = min(len(k), n - i)
        out[i:i + m] += amp * k[:m]
    out -= out.mean()
    out = fade_edges(out, 0.004, 0.20)
    return normalize(out, 0.90)


def make_meian_last_beat() -> np.ndarray:
    """接上的最后一拍：与 meian_beats 同一音色/同一 440 Hz，略厚一点。"""
    y = _wood_beat(f0=440.0, dur=0.60, seed=321, body=1.22, bright=1.08)
    y -= y.mean()
    y = fade_edges(y, 0.0015, 0.12)
    return normalize(y, 0.92)


# --------------------------------------------------------------------------
# 6) crossing_green —— 3.0 s：两声过街提示（纯提示音，无人声）
# --------------------------------------------------------------------------

def _chime_note(freq: float, dur: float, decay: float) -> np.ndarray:
    n = int(round(dur * SR))
    t = seconds(n)
    env = np.exp(-t * decay) * (1 - np.exp(-t / 0.0040))     # 4 ms 起音，字头清晰
    tone = (np.sin(2 * np.pi * freq * t)
            + 0.30 * np.sin(2 * np.pi * 2 * freq * t + 0.2)
            + 0.12 * np.sin(2 * np.pi * 3 * freq * t + 0.6)
            + 0.05 * np.sin(2 * np.pi * 4 * freq * t + 0.1))
    y = tone * env
    k = int(0.02 * SR)
    y[-k:] *= np.cos(np.linspace(0, np.pi / 2, k)) ** 2
    return y


def make_crossing_green() -> np.ndarray:
    """两遍完全相同的双音提示（A5 880 Hz → E5 659.25 Hz）：0.18 s 与 1.65 s 各一遍。

    两遍之间约 1.0 s 静空；**不含任何人声**（「绿灯，请通行。」由 story3 的 L_S3_GREEN 语音负责）。
    """
    n = int(round(3.0 * SR))
    out = np.zeros(n)

    def prompt(at_s: float) -> None:
        hi = _chime_note(880.0, 0.20, decay=9.0)
        lo = _chime_note(659.25, 0.60, decay=6.2)
        for seg, t0, g in ((hi, at_s, 0.86), (lo, at_s + 0.185, 1.00)):
            i = int(round(t0 * SR))
            m = min(len(seg), n - i)
            out[i:i + m] += g * seg[:m]

    prompt(0.18)
    prompt(1.65)

    out -= out.mean()
    out = fade_edges(out, 0.002, 0.30)
    return normalize(out, 0.86)


# --------------------------------------------------------------------------
# 7) record_click —— 0.6 s：按下录音键
# --------------------------------------------------------------------------

def make_record_click() -> np.ndarray:
    """按下（主触点“嗒”）→ 锁扣到位（小一声）→ 磁带机构很轻地起转。"""
    rng = np.random.default_rng(4106)
    n = int(round(0.60 * SR))
    out = np.zeros(n)

    def add(seg: np.ndarray, at_s: float, gain: float = 1.0) -> None:
        i = int(round(at_s * SR))
        m = min(len(seg), n - i)
        out[i:i + m] += gain * seg[:m]

    def noise_burst(decay: float, lo: float, hi: float, seed: int) -> np.ndarray:
        r = np.random.default_rng(seed)
        m = int(0.09 * SR)
        tt = seconds(m)
        env = np.exp(-tt * decay) * (1 - np.exp(-tt / 0.0007))
        return band_noise(m, r, lo, hi, 2) * env

    # ① 按下：主触点 + 低频“咚” + 一点 2.3 kHz 的塑料键帽声
    add(noise_burst(170.0, 1300.0, 6000.0, 11), 0.018, 0.78)
    m = int(0.16 * SR)
    tt = seconds(m)
    thunk = (0.62 * np.sin(2 * np.pi * 165.0 * tt + 0.2) * np.exp(-tt * 42.0)
             + 0.30 * np.sin(2 * np.pi * 295.0 * tt + 0.9) * np.exp(-tt * 58.0))
    thunk *= 1 - np.exp(-tt / 0.0015)
    add(thunk, 0.018, 1.0)
    ping = np.sin(2 * np.pi * 2320.0 * tt) * np.exp(-tt * 220.0) * (1 - np.exp(-tt / 0.0007))
    add(ping, 0.018, 0.18)

    # ② 锁扣到位：小一号的第二声“嗒”
    add(noise_burst(250.0, 1100.0, 4800.0, 12), 0.112, 0.34)
    m2 = int(0.12 * SR)
    tt2 = seconds(m2)
    latch = np.sin(2 * np.pi * 218.0 * tt2 + 0.4) * np.exp(-tt2 * 55.0) * (1 - np.exp(-tt2 / 0.0018))
    add(latch, 0.112, 0.30)

    # ③ 磁带机构起转：很轻的带噪“呼——”，只做余韵，不抢按键
    m3 = n - int(0.15 * SR)
    tt3 = seconds(m3)
    ramp = np.clip(tt3 / 0.07, 0.0, 1.0) * np.exp(-np.maximum(tt3 - 0.06, 0.0) / 0.16)
    hiss = band_noise(m3, rng, 500.0, 3200.0, 2) * (0.72 + 0.28 * np.tanh(smooth_curve(m3, rng, 12.0)))
    add(hiss * ramp, 0.15, 0.055)
    f = 76.0 + 26.0 * np.clip(tt3 / 0.28, 0.0, 1.0)
    ph = 2 * np.pi * np.cumsum(f) / SR
    motor = (np.sin(ph) + 0.35 * np.sin(2 * ph + 0.3)) * ramp
    add(motor, 0.15, 0.075)

    out -= out.mean()
    out = fade_edges(out, 0.002, 0.16)
    return normalize(out, 0.88)


# --------------------------------------------------------------------------
# registry / CLI
# --------------------------------------------------------------------------

JOBS = {
    "spring_drip": (AMB_DIR / "spring_drip.wav", 12.0, make_spring_drip),
    "hall_echo": (SFX_DIR / "hall_echo.wav", 6.8, make_hall_echo),
    "pine_hollow": (SFX_DIR / "pine_hollow.wav", 8.0, make_pine_hollow),
    "meian_beats": (SFX_DIR / "meian_beats.wav", 6.8, make_meian_beats),
    "meian_last_beat": (SFX_DIR / "meian_last_beat.wav", 0.6, make_meian_last_beat),
    "crossing_green": (SFX_DIR / "crossing_green.wav", 3.0, make_crossing_green),
    "record_click": (SFX_DIR / "record_click.wav", 0.6, make_record_click),
}


def main() -> int:
    ap = argparse.ArgumentParser(description="生成第三关 7 个 WAV 音效")
    ap.add_argument("--only", nargs="+", choices=sorted(JOBS), help="只生成指定音效")
    args = ap.parse_args()
    names = args.only or list(JOBS)

    for name in names:
        path, want_dur, fn = JOBS[name]
        y = fn()
        got_dur = len(y) / SR
        if abs(got_dur - want_dur) > 1e-6:
            raise SystemExit(f"{name}: 时长 {got_dur:.3f}s != {want_dur}s")
        if float(np.max(np.abs(y))) >= 0.995:
            raise SystemExit(f"{name}: 峰值过高")
        write_wav(path, y)
        peak = float(np.max(np.abs(y)))
        import math
        print(f"{name:<16} -> {path.relative_to(ASSETS)}  {got_dur:5.2f}s  "
              f"peak={peak:.3f} ({20 * math.log10(peak):.1f} dBFS)  "
              f"rms={rms(y):.3f}  {path.stat().st_size / 1024:.0f} KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
