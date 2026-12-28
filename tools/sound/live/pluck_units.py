# -*- coding: utf-8 -*-
# Щипкові ноти з живого виконання: гітара й бас-гітара. Те саме, що units.py для смичка й духових, але для звуку, який
# після щипка лише згасає: важить чистий удар, скільки нота дзвенить сама (без сусідніх струн) і чим закінчилась.
#   python -I pluck_units.py <refs.json> <вихід.json> [--jobs 6]
# refs.json — записи з розміткою нот: [{name, grp, real, notes: [{t, d, p, s?}], voice?}]; s — струна (1 — найтонша).
#
# Береться нота, під час удару якої решта струн мовчить: чужий звук у самому записі не прибрати, а прибирати його
# обробкою — це вже не живий звук. Чистота міряється по самому запису (частка звуку на гармоніках ноти), а не з розмітки:
# розмітка каже, доки струна тримається пальцем, а не доки вона дзвенить.
#
# Поля уривка (решта — як в units.py): s — початок (з торканням струни перед ударом), on — мить найбільшої сили, e — доки
# нота чиста (далі вступає інша струна) або вже стихла; hold — доки вона дзвенить вільно (далі музикант її глушить);
# lev — гучність удару (перші 0,15 с після on, дБ, К); cen — яскравість удару, Гц; dec — згасання, дБ/с; str — струна;
# soft — удару майже немає (hammer-on, pull-off): наскільки високі частоти підскочили проти того, що було, дБ.
import json, os, sys
from concurrent.futures import ProcessPoolExecutor
os.environ.setdefault('OMP_NUM_THREADS', '1')
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfiltfilt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import prep

WIN, HOP = 0.012, 0.002


def env(x, sr, win=WIN, hop=HOP):
    """Гучність, дБ: вікно win із центром у i·hop."""
    w = int(win * sr)
    pre = np.concatenate([[0], np.cumsum(x * x)])
    c = np.round(np.arange(int(len(x) / sr / hop)) * hop * sr).astype(int)
    a, b = np.clip(c - w // 2, 0, len(x)), np.clip(c + w // 2, 1, len(x))
    return 10 * np.log10((pre[b] - pre[a]) / np.maximum(1, b - a) + 1e-14)


def purity(x, sr, f):
    """Частка звуку на гармоніках f (60 Гц … 5 кГц) і де саме стоїть основний тон, центи. Жорсткість струни розсуває
    високі гармоніки вгору — смужка ширшає з номером."""
    n = len(x)
    N = 1 << int(np.ceil(np.log2(4 * n)))
    S = np.abs(np.fft.rfft(x * np.hanning(n), N)) ** 2
    F = np.fft.rfftfreq(N, 1 / sr)
    band = (F > max(55, 0.6 * f)) & (F < 5000)
    on = np.zeros(len(F), bool)
    bw = 1.7 * sr / n
    for k in range(1, int(5000 / f) + 1):
        on |= (F > k * f - bw - 0.004 * k * f) & (F < k * f + bw + (0.006 + 0.0006 * k) * k * f)
    r = float(S[band & on].sum() / (S[band].sum() + 1e-20))
    q = np.where((F > f * 0.965) & (F < f * 1.036))[0]
    j = q[np.argmax(S[q])]
    a, b, c = np.log(S[j - 1:j + 2] + 1e-30)
    d = 0.5 * (a - c) / (a - 2 * b + c - 1e-12)
    return r, float(1200 * np.log2((j + d) * sr / N / f))


def one(it):
    x, sr = sf.read(it['real'], always_2d=True)
    x = x.mean(1)
    x = sosfiltfilt(butter(2, it.get('low', 60), 'highpass', fs=sr, output='sos'), x)
    k = prep.kweight(x, sr)
    hi = sosfiltfilt(butter(2, 1500, 'highpass', fs=sr, output='sos'), x)
    E, H = env(k, sr), env(hi, sr)
    at = lambda t: int(np.clip(round(t / HOP), 0, len(E) - 1))
    N = sorted(it['notes'], key=lambda n: (n['t'], n['p']))
    T = np.array([n['t'] for n in N])
    Z = np.array([n['t'] + n['d'] for n in N])
    out = []
    for i, n in enumerate(N):
        t, d, p = n['t'], n['d'], int(round(n['p']))
        f = 440 * 2 ** ((p - 69) / 12)
        # удар: найкрутіше зростання верхів біля розміченої миті
        a, b = at(t - 0.04), at(t + 0.05)
        if b - a < 10 or b + 60 >= len(E):
            continue
        rise = np.maximum(H[a + 4:b + 4] - H[a - 4:b - 4], E[a + 4:b + 4] - E[a - 4:b - 4]) if a >= 4 else None
        if rise is None or not len(rise):
            continue
        hit = (a + int(np.argmax(rise))) * HOP
        soft = float(np.max(H[at(hit):at(hit + 0.03)]) - np.median(H[at(hit - 0.05):at(hit - 0.01)]))
        # інші струни: нота, що починається разом (акорд), — ні; наступна — кінець чистого місця
        others = np.abs(T - t) < 0.045
        others[i] = False
        if others.any():
            continue
        later = T[T > hit + 0.045]
        lim = min(float(later.min()) - 0.008 if len(later) else 1e9, len(x) / sr - 0.05)
        prev = [j for j in range(i) if T[j] < t - 0.02]
        # гучність удару й коли вона найбільша
        q = E[at(hit):at(min(hit + 0.09, lim))]
        if len(q) < 10:
            continue
        on = hit + int(np.argmax(q)) * HOP
        top = float(q.max())
        before = float(np.median(E[at(hit - 0.03):at(hit - 0.008)]))
        # доки нота звучить: стихла на 34 дБ, або вступає інша
        tail = E[at(on):at(lim)]
        low = np.where(tail < top - 34)[0]
        e = on + (low[0] * HOP if len(low) else len(tail) * HOP)
        if e - hit < 0.09:
            continue
        # чистота по всій ноті: вікна по 90 мс (низьким нотам — довші)
        w = max(0.09, 4.5 / f)
        r, c = [], []
        u = on + 0.012
        while u + w < e:
            z = x[int(u * sr):int((u + w) * sr)]
            a_, b_ = purity(z, sr, f)
            r.append(a_)
            c.append(b_)
            u += w / 2
        if not r:
            z = x[int((on + 0.008) * sr):int(e * sr)]
            if len(z) < 0.05 * sr:
                continue
            a_, b_ = purity(z, sr, f)
            r, c = [a_], [b_]
        r, c = np.array(r), np.array(c)
        # нота чиста, доки чужого менше ніж −9 дБ; далі — не беремо
        bad = np.where(r < 0.88)[0]
        if len(bad) and bad[0] == 0:
            clean = 0.0
        else:
            clean = float(r[:bad[0]].min()) if len(bad) else float(r.min())
        if len(bad) and bad[0] > 0:
            e = min(e, on + 0.012 + (bad[0] - 1) * w / 2 + w)
            c = c[:bad[0]]
        # рука глушить струну: рівень падає швидше за 90 дБ/с
        L = E[at(on):at(e)]
        step = int(0.03 / HOP)
        hold = e
        if len(L) > 3 * step:
            fall = L[:-step] - L[step:]
            fast = np.where(fall > 90 * 0.03 + 1.5)[0]
            fast = fast[fast > int(0.05 / HOP)]
            if len(fast):
                hold = on + fast[0] * HOP
        m = E[at(on + 0.04):at(hold)]
        dec = float(-np.polyfit(np.arange(len(m)) * HOP, m, 1)[0]) if len(m) > int(0.08 / HOP) else 40.0
        z = k[int(on * sr):int(min(on + 0.15, e) * sr)]
        lev = float(10 * np.log10((z ** 2).mean() + 1e-14))
        z = x[int(on * sr):int(min(on + 0.15, e) * sr)]
        S = np.abs(np.fft.rfft(z * np.hanning(len(z)))) ** 2
        F = np.fft.rfftfreq(len(z), 1 / sr)
        cen = float((F * S).sum() / (S.sum() + 1e-30))
        pr = N[prev[-1]] if prev else None
        gp = t - (pr['t'] + pr['d']) if pr else 9
        same = [N[j] for j in prev if N[j].get('s') == n.get('s')]
        out.append(dict(rec=it['name'], grp=it['grp'], wav=it['real'], sr=sr, p=p, str=n.get('s'), t=round(t, 4), d=round(d, 4),
                        s=round(max(0.0, hit - 0.012), 4), on=round(on, 4), hold=round(hold, 4), e=round(e, 4),
                        jp=bool(gp < 0.06), ip=(p - int(round(pr['p']))) if pr and gp < 0.06 else None,
                        dip=round(before - top, 1), soft=round(soft, 1), dec=round(dec, 1), lev=round(lev, 2), cen=round(cen),
                        tune=round(float(np.median(c[:3])), 1), slide=round(float(np.ptp(c)) if len(c) > 1 else 0.0, 1), pure=round(clean, 3),
                        hopo=bool(same and abs(same[-1]['t'] + same[-1]['d'] - t) < 0.02 and soft < 6)))
    return out, len(N)


if __name__ == '__main__':
    refs = json.load(open(sys.argv[1]))
    jobs = int(sys.argv[sys.argv.index('--jobs') + 1]) if '--jobs' in sys.argv else 6
    with ProcessPoolExecutor(jobs) as ex:
        R = list(ex.map(one, refs, chunksize=4))
    U = [u for r, _ in R for u in r]
    json.dump(U, open(sys.argv[2], 'w'))
    g = [u for u in U if u['pure'] >= 0.9 and u['dip'] < -8]
    L = np.array([u['e'] - u['on'] for u in g]) if g else np.zeros(1)
    print(f"{len(refs)} записів, {sum(n for _, n in R)} нот → {len(U)} самих, чистих {len(g)}; "
          f"дзвенять ≥0,3 с {(L >= .3).sum()}, ≥0,5 {(L >= .5).sum()}, ≥1 {(L >= 1).sum()}, ≥2 {(L >= 2).sum()}")
