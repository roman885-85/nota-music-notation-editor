# -*- coding: utf-8 -*-
"""Відгук справжньої колонки з мікрофоном (для pedal.py): EG-IPT записав ту саму гру одночасно з лінійного виходу гітари
(DI) і мікрофонами біля колонки Mesa 4×12 (чистий канал EVH 5150 III): SM57 і C414. Відношення спектрів (H1 =
Σ X*·Y / Σ|X|², 30 нот) — це і є підсилювач із колонкою, як їх чує мікрофон. З нього — мінімально-фазовий фільтр:
згладжено в 1/6 октави (вага — когерентність), вище 8,5 кГц (де гітара мовчить і відношення — шум) — спад 24 дБ/окт.

   python -I cab.py <тека пар: *_DI.wav, *_dyn.wav, *_cond.wav> <ir.npz>"""
import sys, glob, numpy as np, soundfile as sf
from math import gcd
from scipy.signal import resample_poly

SR = 48000; N = 4096


def rd(f):
    x, r = sf.read(f, dtype='float64'); x = x if x.ndim == 1 else x.mean(1)
    g = gcd(SR, r); return resample_poly(x, SR // g, r // g)


def response(pairs):
    w = np.hanning(N); sxx = np.zeros(N // 2 + 1); syy = np.zeros(N // 2 + 1); sxy = np.zeros(N // 2 + 1, complex)
    for a, b in pairs:
        x, y = rd(a), rd(b); n = min(len(x), len(y)); x, y = x[:n], y[:n]
        # мікрофон чує колонку пізніше за лінійний вихід — зсув за найкращим збігом
        c = np.fft.irfft(np.conj(np.fft.rfft(x, 2 * n)) * np.fft.rfft(y, 2 * n)); k = int(np.argmax(np.abs(c[:2000])))
        y = y[k:]; x = x[:len(y)]
        top = np.sqrt(np.mean(x ** 2)) * 0.3
        for i in range(0, len(x) - N, N // 2):
            if np.sqrt(np.mean(x[i:i + N] ** 2)) < top: continue
            X, Y = np.fft.rfft(x[i:i + N] * w), np.fft.rfft(y[i:i + N] * w)
            sxx += abs(X) ** 2; syy += abs(Y) ** 2; sxy += np.conj(X) * Y
    return abs(sxy) / (sxx + 1e-20), abs(sxy) ** 2 / (sxx * syy + 1e-30)


def smooth(H, coh):
    fr = np.fft.rfftfreq(N, 1 / SR); L = 20 * np.log10(H + 1e-9); out = np.zeros_like(L)
    for i, f in enumerate(fr):
        c = max(f, 30); m = (fr >= c / 2 ** (1 / 12)) & (fr <= c * 2 ** (1 / 12))
        if m.sum() < 3: m = abs(fr - c) <= 18
        out[i] = np.average(L[m], weights=coh[m] ** 2 + 1e-3)
    k = np.searchsorted(fr, 8500); out[k:] = out[k] - 24 * np.log2(fr[k:] / fr[k])
    lo = np.searchsorted(fr, 50); out[:lo] = out[lo] - 6
    return out


def minphase(db, taps=2048):
    n = len(db) - 1; A = np.interp(np.arange(4 * n + 1), np.arange(n + 1) * 4, db)
    c = np.fft.irfft(A / 20 * np.log(10)); m = len(c); c[1:m // 2] *= 2; c[m // 2 + 1:] = 0
    h = np.fft.irfft(np.exp(np.fft.rfft(c)))[:taps]; h[-256:] *= np.linspace(1, 0, 256)
    return h / np.sqrt(np.sum(h ** 2))


if __name__ == '__main__':
    d, out = sys.argv[1:3]
    di = sorted(glob.glob(f'{d}/*_DI.wav'))
    L = {m: smooth(*response([(f, f.replace('_DI.wav', f'_{t}.wav').replace('__DI__', f'__{t}__')) for f in di])) for m, t in (('SM57', 'dyn'), ('C414', 'cond'))}
    fr = np.fft.rfftfreq(N, 1 / SR); mid = (fr > 250) & (fr < 2000)
    for m in L: L[m] -= L[m][mid].mean()
    L['mix'] = (L['SM57'] + L['C414']) / 2
    np.savez(out, **{m: minphase(v) for m, v in L.items()})
    for m in L: print(m, ' '.join(f'{f}:{L[m][np.searchsorted(fr, f)]:.0f}' for f in (100, 200, 500, 1000, 2000, 3150, 5000, 6300, 8000, 10000)))
