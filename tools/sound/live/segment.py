# -*- coding: utf-8 -*-
# Одноголосий живий запис без нот → розмітка нот (початок, довжина, клавіша): висота — NSDF + Вітербі, межі — зміна
# висоти або новий вступ на тій самій (провал гучності). Лише «що де зіграно» — запис не міняється.
#   python -I segment.py <список.json> <вихід refs.json>
#   список: [{"name": "sp-mozart-flute", "set": "SPHERES", "inst": "flute", "real": "…flac", "lo": 59, "hi": 98}]
import json, os, sys
from concurrent.futures import ProcessPoolExecutor
os.environ.setdefault('OMP_NUM_THREADS', '1')
import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

R, HOP = 16000, 160  # 10 мс


def chunk(job):
    """Висота за півтонами: схожість сигналу на себе через період (NSDF), далі найдешевший шлях по кадрах (Вітербі)."""
    path, a, n, sr, lo, hi, W = job
    x, _ = sf.read(path, start=a, frames=n, always_2d=True)
    m = x.mean(1)
    if np.abs(m).max() < 3e-4:                 # шматок тиші (партія мовчить)
        z = int(len(m) / sr * 100) + 1
        return np.full(z, np.nan), np.zeros(z)
    g = np.gcd(sr, R)
    m = resample_poly(m, R // g, sr // g)
    m = np.concatenate([np.zeros(W), m, np.zeros(2 * W)])
    F = (len(m) - 2 * W) // HOP
    keys = np.arange(lo - 1, hi + 2)
    lag = R / (440 * 2 ** ((keys - 69) / 12))
    L0 = np.maximum(2, np.floor(lag * 2 ** (-0.55 / 12))).astype(int)
    L1 = np.ceil(lag * 2 ** (0.55 / 12)).astype(int) + 1
    top = L1.max() + 1
    N = int(2 ** np.ceil(np.log2(2 * W + top)))
    sal = np.zeros((F, len(keys)), np.float32)
    pit = np.zeros((F, len(keys)), np.float32)
    sq = np.concatenate([[0], np.cumsum(m * m)])
    for c in range(0, F, 512):
        i = np.arange(c, min(F, c + 512)) * HOP + W // 2      # вікно W, центр — у кадрі
        A = m[i[:, None] + np.arange(W)]
        B = m[np.minimum(len(m) - 1, i[:, None] + np.arange(W + top))]
        r = np.fft.irfft(np.conj(np.fft.rfft(A, N)) * np.fft.rfft(B, N), N)[:, :top]
        t = np.arange(top)
        e0 = (sq[i + W] - sq[i])[:, None]
        e1 = sq[np.minimum(len(m), i[:, None] + W + t)] - sq[np.minimum(len(m), i[:, None] + t)]
        q = 2 * r / (e0 + e1 + 1e-9)
        for k in range(len(keys)):
            z = q[:, L0[k]:L1[k] + 1]
            j = z.argmax(1)
            y = z[np.arange(len(z)), j]
            jj = np.clip(j + L0[k], 1, top - 2)
            ym, yp = q[np.arange(len(z)), jj - 1], q[np.arange(len(z)), jj + 1]
            d = np.clip((ym - yp) / (2 * (ym - 2 * y + yp) - 1e-9), -1, 1)
            sal[c:c + len(z), k] = y
            pit[c:c + len(z), k] = R / (jj + d)
    # коротший період — дешевший: інакше нота «падає» на октаву вниз (схожість через два періоди така сама)
    cost = (1 - sal) + 0.03 * (keys.max() - keys)[None, :] / 12
    move = 0.10 * np.minimum(3, np.abs(keys[:, None] - keys[None, :]) > 0)
    D = cost[0].copy()
    back = np.zeros((F, len(keys)), np.int16)
    for f in range(1, F):
        best = D.argmin()
        jump = D[best] + 0.10
        stay = D <= jump
        back[f] = np.where(stay, np.arange(len(keys)), best)
        D = np.where(stay, D, jump) + cost[f]
    k = int(D.argmin())
    path_ = np.zeros(F, int)
    for f in range(F - 1, -1, -1):
        path_[f] = k
        k = back[f][k]
    p = sal[np.arange(F), path_]
    f0 = pit[np.arange(F), path_].astype(float)
    f0[p < 0.55] = np.nan
    # кадр 0 — початок шматка: W тиші спереду, вікно від W/2, його центр — за W/2 далі
    return f0, p


def notes_of(it, f0, p, x, sr):
    """Кадри → ноти."""
    n = len(f0)
    h = int(sr * 0.01)
    w = int(sr * 0.025)
    pre = np.concatenate([[0], np.cumsum(x * x)])
    c = np.arange(n) * h
    a, b = np.clip(c - w // 2, 0, len(x)), np.clip(c + w // 2, 1, len(x))
    env = 10 * np.log10((pre[b] - pre[a]) / np.maximum(1, b - a) + 1e-14)
    loud = np.percentile(env[env > np.percentile(env, 30)], 90)
    midi = 69 + 12 * np.log2(np.where(np.isnan(f0), 1, f0) / 440)
    voiced = ~np.isnan(f0) & (env > loud - 45)
    # стрій ансамблю
    m0 = midi[voiced & (p > 0.6)]
    d = m0 - np.round(m0)
    tune = float(np.angle(np.exp(2j * np.pi * d).mean()) / 2 / np.pi) if len(d) else 0.0
    q = np.where(voiced, np.round(midi - tune), -1).astype(int)
    # згладити: найчастіша клавіша у вікні 70 мс
    s = q.copy()
    for i in range(n):
        z = q[max(0, i - 3):i + 4]
        v = z[z > 0]
        if len(v) >= 4:
            s[i] = np.bincount(v).argmax()
        else:
            s[i] = -1
    out, i = [], 0
    while i < n:
        if s[i] < 0:
            i += 1
            continue
        j = i
        while j < n and s[j] == s[i]:
            j += 1
        out.append([i, j, int(s[i])])
        i = j
    # трелі, вібрато на межі півтону, крихти: коротше за 50 мс — до сусіда тієї самої висоти або геть
    k = 0
    while k < len(out):
        i, j, v = out[k]
        if j - i < 5:
            if 0 < k < len(out) - 1 and out[k - 1][2] == out[k + 1][2] and out[k + 1][0] - out[k - 1][1] < 7:
                out[k - 1][1] = out[k + 1][1]
                del out[k:k + 2]
                k = max(0, k - 1)
                continue
            del out[k]
            continue
        k += 1
    # повторена нота: провал гучності всередині
    res = []
    for i, j, v in out:
        e = env[i:j]
        cuts, last = [], 0
        if j - i >= 14:
            for t in range(5, len(e) - 5):
                if e[t] != e[max(0, t - 4):t + 5].min():
                    continue
                left, right = e[max(last, t - 15):t].max(), e[t:t + 13].max()
                if left - e[t] > 5 and right - e[t] > 5 and t - last > 6:
                    cuts.append(t)
                    last = t
        b = [0, *cuts, j - i]
        for u, w_ in zip(b[:-1], b[1:]):
            if w_ - u >= 5:
                res.append(dict(t=round((i + u) * 0.01, 3), d=round((w_ - u) * 0.01, 3), p=v, v=80))
    return res, tune


def main():
    items = json.load(open(sys.argv[1]))
    jobs, idx = [], []
    for k, it in enumerate(items):
        i = sf.info(it['real'])
        frame = 1600 if it['lo'] < 40 else 960 if it['lo'] < 52 else 640
        step, pad = 20 * i.samplerate, i.samplerate // 2
        for a in range(0, i.frames, step):
            s = max(0, a - pad)
            jobs.append((it['real'], s, min(i.frames, a + step + pad) - s, i.samplerate, it['lo'], it['hi'], frame))
            idx.append((k, a, s, i.samplerate, min(step, i.frames - a)))
    with ProcessPoolExecutor(18) as ex:
        R_ = list(ex.map(chunk, jobs))
    out = []
    for k, it in enumerate(items):
        x, sr = sf.read(it['real'], always_2d=True)
        x = x.mean(1)
        n = int(len(x) / sr * 100) + 1
        f0, p = np.full(n, np.nan), np.zeros(n)
        for (kk, a, s, sr_, ln), (f, q) in zip(idx, R_):
            if kk != k:
                continue
            off, i0, cnt = round((a - s) / sr_ * 100), round(a / sr_ * 100), round(ln / sr_ * 100)
            z = f[off:off + cnt]
            f0[i0:i0 + len(z)] = z[:n - i0]
            p[i0:i0 + len(z)] = q[off:off + len(z)][:n - i0]
        N, tune = notes_of(it, f0, p, x, sr)
        d = np.array([q['d'] for q in N]) if N else np.zeros(1)
        ks = sorted({q['p'] for q in N})
        print(f"{it['name']:28s} {len(x) / sr / 60:5.1f} хв, нот {len(N):4d}, ≥0,5 с {(d >= .5).sum():3d}, ≥1 с {(d >= 1).sum():3d}, ≥2 с {(d >= 2).sum():3d}; клавіші {ks[0] if ks else 0}–{ks[-1] if ks else 0} ({len(ks)}); стрій {tune * 100:+.0f} ц")
        out.append(dict({k_: v for k_, v in it.items() if k_ not in ('lo', 'hi')}, notes=N))
    json.dump(out, open(sys.argv[2], 'w'))


if __name__ == '__main__':
    main()
