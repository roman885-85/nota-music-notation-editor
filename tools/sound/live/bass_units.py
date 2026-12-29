# -*- coding: utf-8 -*-
"""Бас-гітара з живого виконання (один голос, нот немає) → ноти для пакета щипкових (guitar_pack.py --mono; README.md,
«Гітара»): удар, доки дзвенить, як гучно, чим кінчається. Поля — як у guitar_units.py.
   python -I bass_units.py <тека з *.wav> <вихід.json> [регексп]
   Висота — NSDF + Вітербі (segment.py), удари — стрибок верхніх частот; висота змінилася без удару —
   нота лівою рукою (hammer-on, pull-off, слайд)."""
import sys, os, json, re
os.environ['OMP_NUM_THREADS'] = '1'
import numpy as np, soundfile as sf
from concurrent.futures import ProcessPoolExecutor
from scipy.signal import butter, sosfiltfilt, sosfilt, find_peaks
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import prep, segment
SR = 44100; HOP = .001; LO, HI = 26, 70


def env(x, win):
    w = max(2, int(win * SR)); c = np.concatenate([[0], np.cumsum(x.astype(np.float64) ** 2)]); i = np.round(np.arange(int(len(x) / SR / HOP)) * HOP * SR).astype(int)
    a, b = np.clip(i - w // 2, 0, len(x)), np.clip(i + w // 2, 1, len(x)); return 10 * np.log10((c[b] - c[a]) / np.maximum(1, b - a) + 1e-12)


def track(path, n):
    """f0 через 10 мс (півтони, NaN — без висоти) і певність."""
    step, pad = 20 * SR, SR // 2; F, P = np.full(int(n / SR * 100) + 2, np.nan), np.zeros(int(n / SR * 100) + 2)
    for a in range(0, n, step):
        s = max(0, a - pad); f, p = segment.chunk((path, s, min(n, a + step + pad) - s, SR, LO, HI, 1600)); off = round((a - s) / SR * 100); i0 = round(a / SR * 100); c = min(round(step / SR * 100), len(f) - off, len(F) - i0); F[i0:i0 + c] = f[off:off + c]; P[i0:i0 + c] = p[off:off + c]
    return 69 + 12 * np.log2(F / 440), P


def purity(x, f):
    n = len(x); N = 1 << int(np.ceil(np.log2(4 * n))); P = np.abs(np.fft.rfft(x * np.hanning(n), N)) ** 2; F = np.fft.rfftfreq(N, 1 / SR); band = (F > max(28, .6 * f)) & (F < 3000); on = np.zeros(len(F), bool); bw = 1.7 * SR / n
    for k in range(1, int(3000 / f) + 1): on |= (F > k * f - bw - .004 * k * f) & (F < k * f + bw + (.006 + .0004 * k) * k * f)
    return float(P[band & on].sum() / (P[band].sum() + 1e-20))


def near(cand, frame):
    """Висота змінилася в цьому кадрі (10 мс): чи був поруч щипок. Повертає (мить, номер кадру щипка або −1)."""
    i = frame * 10; q = cand[(cand > i - 70) & (cand < i + 35)] if len(cand) else cand
    return (float(q[np.argmin(np.abs(q - (i - 20)))]) * HOP, int(q[np.argmin(np.abs(q - (i - 20)))])) if len(q) else (i * HOP, -1)


def one(path):
    name = os.path.basename(path)[:-4]; x, sr = sf.read(path, dtype='float32'); x = x if x.ndim == 1 else x.mean(1); x = sosfiltfilt(butter(2, 28, 'highpass', fs=SR, output='sos'), x).astype(np.float32)
    f0, p0 = track(path, len(x)); K = prep.kweight(x, SR); L = env(x, .05); M = env(K, .03); at = lambda t: int(np.clip(round(t / HOP), 0, len(L) - 1))
    H = env(sosfiltfilt(butter(4, [500, 6000], 'bandpass', fs=SR, output='sos'), x), .004); loud = np.percentile(L[L > -70], 90) if (L > -70).any() else -20; floor = max(-90, np.percentile(L[L > -100], 2) if (L > -100).any() else -90)
    D = np.zeros_like(H); D[8:] = H[8:] - np.minimum.reduce([H[8 - k:len(H) - k] for k in range(4, 9)])
    # удари: верх стрибає на 9+ дБ за кілька мс, і одразу після — справжня гучність
    pk, _ = find_peaks(D, height=9, distance=45); hits = [i for i in pk if L[min(len(L) - 1, i + 15):i + 60].max(initial=-120) > loud - 32]
    hits = [i for i in hits if H[i:i + 25].max() > np.percentile(H[L > loud - 25], 40) - 12]
    # дотик пальця перед щипком теж клацає, але після нього обертони не ростуть; у справжнього щипка вони яскравіші, ніж були
    B = env(sosfiltfilt(butter(3, [150, 2500], 'bandpass', fs=SR, output='sos'), x), .012); rise = lambda i: np.mean(B[i + 12:i + 60]) - np.mean(B[max(0, i - 60):max(1, i - 8)]); cand = np.array(hits); hits = [i for i in hits if i + 70 < len(B) and rise(i) > 4]
    ends = hits[1:] + [len(L) - 25]; out = []
    for q, (a, b) in enumerate(zip(hits, ends)):
        # доки дзвенить: рука глушить (−14 дБ за 50 мс) або стихла
        seg = L[a + 40:b - 5]; hold = e = (b - 5) * HOP; cut = False
        if len(seg) > 70:
            fall = seg[:-60] - seg[60:]; z = np.where(fall > 14)[0]
            if len(z): hold = (a + 40 + z[0]) * HOP
            z = np.where(seg < max(floor + 4, loud - 48))[0]
            if len(z): e = min(e, (a + 40 + z[0]) * HOP + .02)
            hold = min(hold, e)
            if hold < e: cut = True; e = min(e, hold + .16)
        # висота після удару, далі — зміни без удару
        i0, i1 = int(a / 10) + 3, max(int(a / 10) + 5, int(hold * 100)); f = f0[i0:i1]; c = p0[i0:i1]; ok = np.isfinite(f) & (c > .6)
        if ok.sum() < 3: continue
        parts = []; j = 0; r = np.where(ok, np.round(f), -1).astype(int)
        while j < len(r):
            if r[j] < 0: j += 1; continue
            k = j
            while k < len(r) and (r[k] == r[j] or r[k] < 0 or (k + 3 < len(r) and (r[k:k + 4] == r[j]).any())): k += 1
            if k - j >= 5: parts.append([j, k, int(np.median(r[j:k][r[j:k] > 0]))])
            j = k
        if not parts: continue
        for m, (j, k, pp) in enumerate(parts):
            h, q1 = (a * HOP, a) if m == 0 else near(cand, i0 + j); en = near(cand, i0 + parts[m + 1][0])[0] if m + 1 < len(parts) else hold; last = m + 1 == len(parts); ee = e if last else en
            if en - h < .06: continue
            ff = f[max(j, 1):max(k - 1, j + 2)]; ff = ff[np.isfinite(ff)]
            if len(ff) < 3: continue
            w = M[at(h):at(min(h + .12, en))]; on = h + int(np.argmax(w)) * HOP; z = K[int(on * SR):int(min(on + .15, ee) * SR)]
            if len(z) < 400: continue
            lev = 10 * np.log10((z ** 2).mean() + 1e-14); z = x[int(on * SR):int(min(on + .15, ee) * SR)]; P = np.abs(np.fft.rfft(z * np.hanning(len(z)))) ** 2; F = np.fft.rfftfreq(len(z), 1 / SR)
            fr = 440 * 2 ** ((np.median(ff) - 69) / 12); pu = purity(x[int((h + .02) * SR):int(min(h + .35, en) * SR)], fr); prev = out[-1] if out else None; q0 = L[at(h) - 45:at(h) - 8]
            out.append(dict(rec=name, grp='tm', str=0, p=pp, t=round(h, 4), d=round(en - h, 4), hit=round(h, 4), on=round(on, 4), hold=round(en, 4), e=round(ee, 4), cut=bool(cut and last), nx=round(b * HOP, 4), lev=round(lev, 2), cen=round(float((F * P).sum() / (P.sum() + 1e-30))),
                            tune=round(float(100 * (np.median(ff) - pp)), 1), slide=round(float(100 * np.ptp(np.percentile(ff, [5, 95]))), 1), pure=round(pu, 3), dip=round(float(np.median(q0) - L[at(h):at(h) + 100].max()), 1) if len(q0) else -60., jump=round(float(D[max(0, q1 - 3):q1 + 8].max()), 1) if q1 >= 0 else 2.,
                            dec=round(float(-np.polyfit(np.arange(at(en) - at(on)) * HOP, M[at(on):at(en)], 1)[0]), 1) if at(en) - at(on) > 100 else 40., gap=round(h - prev['e'], 3) if prev else 9, ip=pp - prev['p'] if prev else None))
    for i, u in enumerate(out):
        last = max((v['e'] for v in out[max(0, i - 3):i]), default=0.); u['g0'] = round(float(np.clip(u['hit'] - last, .006, .06)), 4) if u['jump'] > 4 else .004; nx = out[i + 1]['hit'] if i + 1 < len(out) else 9e9; u['g1'] = round(float(np.clip(nx - u['e'] - .03, 0, .12)), 4)
        u['strum'] = i; u['n'] = 1; u['off'] = 0.; u['dir'] = 0
    return out, loud


if __name__ == '__main__':
    SRC = sys.argv[1]; pat = sys.argv[3] if len(sys.argv) > 3 else '.'; P = [f'{SRC}/{f}' for f in sorted(os.listdir(SRC)) if f.endswith('.wav') and re.search(pat, f)]
    with ProcessPoolExecutor(4) as ex: R = list(ex.map(one, P))
    U = []
    for p, (o, loud) in zip(P, R):
        U += o; pp = np.array([u['p'] for u in o]) if o else np.zeros(1); h = np.array([u['hold'] - u['hit'] for u in o]) if o else np.zeros(1); pu = np.array([u['pure'] for u in o]) if o else np.zeros(1); tu = np.array([u['tune'] for u in o]) if o else np.zeros(1)
        print(os.path.basename(p), 'нот', len(o), 'клавіші', pp.min(), pp.max(), 'сер. довж %.2f' % h.mean(), '≥0,5 с', (h >= .5).sum(), '≥1 с', (h >= 1).sum(), '≥2 с', (h >= 2).sum(), 'чисті >.9', (pu > .9).sum(), 'стрій %.0f±%.0f' % (np.median(tu), np.percentile(np.abs(tu - np.median(tu)), 70)), 'без удару', sum(u['jump'] < 4 for u in o), 'гучність %.0f' % loud)
    json.dump(U, open(sys.argv[2], 'w')); print('разом', len(U))
