# -*- coding: utf-8 -*-
"""Живий запис гітари мікрофоном → шість струн (README.md, «Гітара»): кожна частинка звуку (час × частота) дістається
струнам у тій частці, яку показують датчики під струнами (GuitarSet, шестиканальний запис hex). Нічого не вигадується: сума
шести струн — точно той самий запис мікрофона.
   python -I guitar_stems.py fit <гітарист>            — перетікання між датчиками й віддача струни в мікрофон → <робоча>/fit-<гітарист>.npz
   python -I guitar_stems.py cut <гітарист> [регексп]  — струни → <робоча>/stems/<назва>.wav (6 каналів, 44,1 кГц)
Теки: GUITARSET — набір (mic/, hex/), PLUCK_WORK — робоча."""
import sys, os, glob, json, re
os.environ['OMP_NUM_THREADS'] = os.environ['OPENBLAS_NUM_THREADS'] = '1'
import numpy as np, soundfile as sf
from concurrent.futures import ProcessPoolExecutor
from scipy.ndimage import gaussian_filter1d
from scipy.signal import butter, sosfiltfilt, correlate
G = os.environ.get('GUITARSET', os.path.expanduser('~/Documents/nota-omr/sound/src/live/guitarset'))
WORK = os.environ.get('PLUCK_WORK', os.path.expanduser('~/Documents/nota-omr/sound/live-build/pluck'))
OUT = os.environ.get('STEMS', WORK + '/stems')
N, HOP, SR = 4096, 512, 44100
W = np.sqrt(np.hanning(N + 1)[:N]).astype(np.float32)      # корінь з вікна — і на розборі, і на складанні
FR = np.fft.rfftfreq(N, 1 / SR)
EDGE = np.array([0, 150, 300, 600, 1200, 2400, 4800, 9600, 22051])


def stft(x):
    x = np.concatenate([np.zeros(N, np.float32), x, np.zeros(2 * N, np.float32)])
    n = 1 + (len(x) - N) // HOP
    return np.fft.rfft(np.lib.stride_tricks.sliding_window_view(x, N)[::HOP][:n] * W, axis=1).astype(np.complex64)


def istft(S, length):
    n = len(S); y = np.zeros(N + (n - 1) * HOP, np.float32); w = np.zeros_like(y)
    X = np.fft.irfft(S, N, axis=1).astype(np.float32) * W
    for i in range(n):
        y[i * HOP:i * HOP + N] += X[i]; w[i * HOP:i * HOP + N] += W * W
    return (y / np.maximum(w, 1e-3))[N:N + length]


def delay(h, m):
    """На скільки відліків мікрофон чує пізніше за датчики (0…12 мс): за верхами ударів."""
    so = butter(2, [400, 4000], 'bandpass', fs=SR, output='sos')
    on = lambda x: np.maximum(0, np.diff(gaussian_filter1d(np.abs(sosfiltfilt(so, x)), 20)))
    a, b = on(h.sum(1)), on(m); L = len(a)
    F = np.fft.rfft(b, 2 * L) * np.conj(np.fft.rfft(a, 2 * L)); c = np.fft.irfft(F)[:int(.012 * SR)]
    return int(np.argmax(c))


def load(name):
    h, sr = sf.read(f'{G}/hex/{name}_hex.wav', dtype='float32'); m, _ = sf.read(f'{G}/mic/{name}_mic.wav', dtype='float32')
    n = min(len(h), len(m)); h, m = h[:n], m[:n]; d = delay(h, m)
    if d: h = np.concatenate([np.zeros((d, 6), np.float32), h[:-d]])
    return h, m, d


def names(who): return [os.path.basename(f)[:-8] for f in sorted(glob.glob(f'{G}/hex/{who}_*_hex.wav'))]


def bleed_one(name):
    """Для кожної пари струн s→k і смуги: зразки відношення X_k/X_s там, де s набагато гучніша за всі."""
    h, m, d = load(name); X = np.stack([stft(h[:, s]) for s in range(6)]); P = np.abs(X) ** 2
    out = {}
    floor = np.percentile(P, 20, axis=1)[:, None, :]
    for s in range(6):
        rest = np.max(np.delete(P, s, 0), 0); dom = (P[s] > 4 * rest) & (P[s] > 1e4 * floor[s])
        for b in range(len(EDGE) - 1):
            q = dom[:, (FR >= EDGE[b]) & (FR < EDGE[b + 1])]; t, f = np.nonzero(q)
            if len(t) < 30: continue
            pick = np.random.default_rng(1).choice(len(t), min(len(t), 4000), replace=False); f = f + np.searchsorted(FR, EDGE[b]); t, f = t[pick], f[pick]
            out[s, b] = (X[:, t, f] / X[s, t, f]).T
    return out


def unbleed(X, C):
    """Прибрати перетікання: справжні струни = C⁻¹ · датчики (стала матриця на смугу)."""
    Y = np.empty_like(X)
    for b in range(len(EDGE) - 1):
        q = (FR >= EDGE[b]) & (FR < EDGE[b + 1]); Y[:, :, q] = np.tensordot(np.linalg.inv(C[b]).astype(np.complex64), X[:, :, q], (1, 0))
    return Y


def gain_one(a):
    """Віддача струни в мікрофон: |M|²/|X_s|² там, де звучить лише ця струна."""
    name, C = a; h, m, d = load(name); X = unbleed(np.stack([stft(h[:, s]) for s in range(6)]), C); M = np.abs(stft(m)) ** 2; P = np.abs(X) ** 2
    floor = np.percentile(P, 20, axis=1)[:, None, :]; mf = np.percentile(M, 10, axis=0)[None]
    acc = []
    for s in range(6):
        rest = np.max(np.delete(P, s, 0), 0); dom = (P[s] > 100 * rest) & (P[s] > 1e3 * floor[s]) & (M > 10 * mf)
        r = np.where(dom, np.log(M + 1e-20) - np.log(P[s] + 1e-20), np.nan)
        acc.append(r)
    # по кожній частоті — до 200 зразків із запису
    out = np.full((6, 200, len(FR)), np.nan, np.float32); rng = np.random.default_rng(2)
    for s in range(6):
        r = acc[s]; o = np.sort(np.where(np.isnan(r), np.inf, rng.random(r.shape)), 0); idx = np.argsort(np.where(np.isnan(r), np.inf, rng.random(r.shape)), 0)[:200]
        out[s, :len(idx)] = np.take_along_axis(r, idx, 0)
    return out


def fit(who):
    ns = names(who)
    with ProcessPoolExecutor(6) as ex:
        B = {}
        for o in ex.map(bleed_one, ns):
            for k, v in o.items(): B.setdefault(k, []).append(v)
        nb = len(EDGE) - 1; C = np.tile(np.eye(6, dtype=np.complex128), (nb, 1, 1))
        for (s, b), v in B.items():
            v = np.concatenate(v)
            if len(v) < 200: continue
            z = np.median(v.real, 0) + 1j * np.median(v.imag, 0); z[s] = 1; C[b][:, s] = z
        # верхня смуга без зразків — як нижча
        for b in range(1, nb):
            for s in range(6):
                if (s, b) not in B: C[b][:, s] = C[b - 1][:, s]
        print(who, 'перетікання (300–600 Гц), дБ:')
        for k in range(6): print('   ', *(f'{20 * np.log10(abs(C[2][k, s]) + 1e-6):6.1f}' for s in range(6)))
        R = np.concatenate(list(ex.map(gain_one, [(n, C) for n in ns])), 1)
    g = np.zeros((6, len(FR)))
    for s in range(6):
        cnt = np.sum(~np.isnan(R[s]), 0); med = np.where(cnt >= 40, np.nanmedian(np.where(np.isnan(R[s]), np.nan, R[s]), 0), np.nan)
        ok = ~np.isnan(med); med = np.interp(np.arange(len(FR)), np.nonzero(ok)[0], med[ok]); g[s] = gaussian_filter1d(med, 2)
        print(f'   струна {6 - s}: частот зі зразками {ok.mean():.2f}, віддача, дБ:', *(f'{np.median(g[s][(FR >= EDGE[b]) & (FR < EDGE[b + 1])]) * 4.343:.0f}' for b in range(nb)))
    np.savez(f'{WORK}/fit-{who}.npz', C=C, g=g)


def cut(a):
    name, C, g = a; h, m, d = load(name); X = unbleed(np.stack([stft(h[:, s]) for s in range(6)]), C); M = stft(m)
    P = np.exp(g)[:, None, :] * np.abs(X) ** 2
    # шум датчика — не звук струни
    P = np.maximum(0, P - 2 * np.percentile(P, 5, axis=1)[:, None, :])
    # відлуння кімнати: енергія струни в мікрофоні згасає не миттєво (RT60 ≈ 0,35 с)
    rho = 10 ** (-6 * HOP / SR / .35); Q = P.copy(); late = .03
    acc = np.zeros_like(P[:, 0])
    for t in range(1, P.shape[1]):
        acc = rho * (acc + late * P[:, t - 1]); Q[:, t] += acc
    K = Q / (Q.sum(0) + 1e-20)
    K = np.where(Q.sum(0) > 0, K, 1 / 6).astype(np.float32)
    y = np.stack([istft(K[s] * M, len(m)) for s in range(6)], 1)
    os.makedirs(OUT, exist_ok=True); sf.write(f'{OUT}/{name}.wav', np.clip(y, -1, 1), SR, subtype='PCM_16')
    e = m - y.sum(1); return name, d, 10 * np.log10((m ** 2).sum() / ((e ** 2).sum() + 1e-12))


if __name__ == '__main__':
    who = sys.argv[2]
    if sys.argv[1] == 'fit': fit(who)
    else:
        z = np.load(f'{WORK}/fit-{who}.npz'); pat = sys.argv[3] if len(sys.argv) > 3 else '.'
        with ProcessPoolExecutor(5) as ex:
            for r in ex.map(cut, [(n, z['C'], z['g']) for n in names(who) if re.search(pat, n)]): print(*r)
