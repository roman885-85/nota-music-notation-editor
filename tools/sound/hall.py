# -*- coding: utf-8 -*-
"""Зал, як на сайті (lib/songbook-synth.ts makeHall): прямий звук + відлуння виміряної церкви (nota-church-ir-v2.wav)
через ФВЧ 180 Гц, гучність залу 0,42; відгук нормується так само, як ConvolverNode у браузері (normalize = true).

    ~/Documents/nota-omr/fadenv/bin/python tools/sound/hall.py <вхід.f32> <вихід.wav> [--amount 0.42] [--from с] [--to с]

Вхід — сухий звук tools/sound/render.ts (f32, стерео впереміш, 48 кГц). Вихід — WAV 16 біт.
"""
import argparse
import numpy as np
import soundfile as sf
from scipy.signal import butter, fftconvolve, resample_poly, sosfilt

SR = 48000
ap = argparse.ArgumentParser()
ap.add_argument("src")
ap.add_argument("out")
ap.add_argument("--amount", type=float, default=0.42)
ap.add_argument("--ir", default="public/soundfonts/nota-church-ir-v2.wav")
ap.add_argument("--from", dest="start", type=float, default=0.0)
ap.add_argument("--to", type=float, default=0.0)
# Присутність (lib/nota/mix.ts, Mix.presence): дзвін EQ на весь звук до залу, як BiquadFilterNode «peaking».
ap.add_argument("--presence", type=float, default=0.0)
ap.add_argument("--presence-hz", type=float, default=3000.0)
ap.add_argument("--presence-q", type=float, default=0.7)
a = ap.parse_args()

dry = np.fromfile(a.src, dtype="<f4").reshape(-1, 2).astype(np.float64)
if a.presence:
    # Audio EQ Cookbook (так рахує Web Audio): peaking з посиленням presence дБ.
    from scipy.signal import lfilter
    A = 10 ** (a.presence / 40)
    w0 = 2 * np.pi * a.presence_hz / SR
    alpha = np.sin(w0) / (2 * a.presence_q)
    b = np.array([1 + alpha * A, -2 * np.cos(w0), 1 - alpha * A])
    den = np.array([1 + alpha / A, -2 * np.cos(w0), 1 - alpha / A])
    dry = lfilter(b / den[0], den / den[0], dry, axis=0)
ir, irsr = sf.read(a.ir, always_2d=True)
if irsr != SR:
    ir = resample_poly(ir, SR, irsr, axis=0)
# Нормування відгуку, як у Web Audio (ConvolverNode, normalize = true).
power = np.sqrt(np.sum(ir ** 2) / (ir.shape[1] * ir.shape[0]))
power = max(power, 0.000125)
ir = ir * (1.0 / power) * 0.00125 * (44100.0 / SR)
sos = butter(2, 180, "highpass", fs=SR, output="sos")
send = sosfilt(sos, dry, axis=0)
wet = np.stack([fftconvolve(send[:, c], ir[:, c])[: len(dry) + len(ir)] for c in range(2)], axis=1)
out = np.zeros_like(wet)
out[: len(dry)] += dry
out += a.amount * wet
s = int(a.start * SR)
e = int(a.to * SR) if a.to else len(out)
out = out[s:e]
# М'який вхід і вихід вирізки (без клацання).
f = int(0.02 * SR)
out[:f] *= np.linspace(0, 1, f)[:, None]
out[-f:] *= np.linspace(1, 0, f)[:, None]
peak = np.max(np.abs(out))
if peak > 0.99:
    out *= 0.99 / peak
sf.write(a.out, out, SR, subtype="PCM_16")
print(f"{a.out}: {len(out) / SR:.1f} с, пік {20 * np.log10(max(peak, 1e-9)):.1f} дБ")
