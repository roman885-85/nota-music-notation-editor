# -*- coding: utf-8 -*-
"""Спільне для підготовки справжніх записів (tools/sound/real): читання, гучність «як чути» (зважування К, ITU-R BS.1770),
точна висота ноти, запис WAV для bank.ts. Жодної обробки звуку тут немає."""
import numpy as np, soundfile as sf, os
from math import gcd
from scipy.signal import resample_poly, lfilter

SR = 48000


def read(f, mono=True, sr=SR):
    x, r = sf.read(f, dtype='float64', always_2d=True)
    if mono: x = x.mean(1, keepdims=True)
    if r != sr:
        g = gcd(sr, r); x = resample_poly(x, sr // g, r // g, axis=0)
    return x[:, 0] if mono else x


def kweight(x, sr=SR):
    if sr != SR: raise ValueError('чекаю 48 кГц')
    y = lfilter([1.53512485958697, -2.69169619938640, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585], x, axis=0)
    return lfilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621], y, axis=0)


def loud(x, a=0.0, b=1.6, sr=SR):
    """Середня гучність відрізка a…b с (К-зважена, дБ; канали складаються за енергією, як у level.ts)."""
    y = kweight(x, sr)[int(a * sr):int(b * sr)]
    y = y if y.ndim == 2 else y[:, None]
    return 10 * np.log10((y ** 2).sum(1).mean() + 1e-14)


def cents(x, key, a=0.15, b=2.0, sr=SR, harm=(1, 2, 3, 4)):
    """Наскільки запис вищий за ноту key (центи, лад 440): найсильніші обертони, пік спектра з параболою; медіана за
    обертонами, зважена силою. None — висоти не знайдено (сигнал порожній чи не та нота)."""
    seg = x[int(a * sr):int(b * sr)]
    if len(seg) < sr // 8: return None
    n = 1 << int(np.ceil(np.log2(len(seg) * 4)))
    S = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), n))
    f0 = 440 * 2 ** ((key - 69) / 12); out = []; w = []
    for h in harm:
        f = f0 * h
        lo, hi = int(f * 2 ** (-0.7 / 12) * n / sr), int(f * 2 ** (0.7 / 12) * n / sr) + 1
        if hi >= len(S) - 2 or lo < 2: continue
        k = lo + int(np.argmax(S[lo:hi]))
        if k in (lo, hi - 1): continue
        a0, b0, c0 = np.log(S[k - 1:k + 2] + 1e-12)
        d = 0.5 * (a0 - c0) / (a0 - 2 * b0 + c0)
        out.append(1200 * np.log2((k + d) * sr / n / f)); w.append(S[k])
    if not out: return None
    o = np.argsort(out); c = np.cumsum(np.array(w)[o]); return float(np.array(out)[o][np.searchsorted(c, c[-1] / 2)])


def env(x, t, w=0.1, sr=SR):
    """Рівень (дБ) у вікні w від миті t."""
    s = x[int(t * sr):int((t + w) * sr)]
    return 10 * np.log10(np.mean(s ** 2) + 1e-14) if len(s) else -140.0


def write(f, x, sr=SR):
    os.makedirs(os.path.dirname(f), exist_ok=True)
    sf.write(f, np.asarray(x, dtype=np.float32), sr, subtype='FLOAT')
