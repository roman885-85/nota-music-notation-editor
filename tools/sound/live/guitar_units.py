# -*- coding: utf-8 -*-
"""Струни живих виконань (guitar_stems.py) → ноти кожної струни: удар, доки дзвенить, як гучно й яскраво, у якому ударі бою
(README.md, «Гітара»).
   python -I guitar_units.py <refs.json> <вихід.json> [регексп]
refs.json — guitar_refs.py. Теки — як у guitar_stems.py; STEMS — інший звук тих самих струн (guitar_amp.py), CACHE — назва теки
з уже розміченими виконаннями (вдруге їх не рахуємо).

Поля ноти: rec, grp, str (0 — найнижча струна), p — клавіша; hit — удар, on — найгучніша мить, hold — доки дзвенить вільно (далі
рука глушить: cut), e — доки ще чути, с; lev — гучність удару (перші 0,15 с, дБ, К), cen — яскравість, Гц; tune — стрій, slide —
наскільки гуляє висота (підтяжка, вібрато), центи; pure — частка звуку на гармоніках самої ноти; jump — різкість удару, дБ (мала —
нота лівою рукою); g0 — скільки перед ударом належить цій ноті (рука переходить, пальці шурхотять), g1 — тиша після; strum, n,
off, dir — номер удару бою, скільки в ньому струн, коли вступає ця, куди йшла рука."""
import sys, os, json, re
os.environ['OMP_NUM_THREADS'] = '1'
import numpy as np, soundfile as sf
from concurrent.futures import ProcessPoolExecutor
from scipy.signal import butter, sosfiltfilt, sosfilt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import prep
import guitar_stems as S
CACHE = S.WORK + '/' + os.environ.get('CACHE', 'units-cache')
SR = 44100; OPEN = [40, 45, 50, 55, 59, 64]; HOP = .001


def env(x, win, hop=HOP):
    w = max(2, int(win * SR)); c = np.concatenate([[0], np.cumsum(x.astype(np.float64) ** 2)]); i = np.round(np.arange(int(len(x) / SR / hop)) * hop * SR).astype(int)
    a, b = np.clip(i - w // 2, 0, len(x)), np.clip(i + w // 2, 1, len(x)); return 10 * np.log10((c[b] - c[a]) / np.maximum(1, b - a) + 1e-12)


def purity(x, f):
    n = len(x); N = 1 << int(np.ceil(np.log2(4 * n))); P = np.abs(np.fft.rfft(x * np.hanning(n), N)) ** 2; F = np.fft.rfftfreq(N, 1 / SR)
    band = (F > max(55, .6 * f)) & (F < 5000); on = np.zeros(len(F), bool); bw = 1.7 * SR / n
    for k in range(1, int(5000 / f) + 1): on |= (F > k * f - bw - .004 * k * f) & (F < k * f + bw + (.006 + .0006 * k) * k * f)
    r = float(P[band & on].sum() / (P[band].sum() + 1e-20)); q = np.where((F > f * .965) & (F < f * 1.036))[0]; j = q[np.argmax(P[q])]; a, b, c = np.log(P[j - 1:j + 2] + 1e-30)
    return r, float(1200 * np.log2((j + .5 * (a - c) / (a - 2 * b + c - 1e-12)) * SR / N / f))


def spread(cs):
    cs = [c for c in cs if np.isfinite(c)]
    return float(np.ptp(cs)) if len(cs) > 1 else 0.


def one(it):
    f = f"{CACHE}/{it['name'][3:]}.json"
    if not os.path.exists(f): r = note_units(it); json.dump(r, open(f + '.tmp', 'w')); os.replace(f + '.tmp', f)
    return json.load(open(f))


def note_units(it):
    name = it['name'][3:]; y, _ = sf.read(f'{S.OUT}/{name}.wav', dtype='float32'); h, m, d = S.load(name); C = np.load(f'{S.WORK}/fit-{name[:2]}.npz')['C']
    U = np.linalg.inv(np.real(C[2])); h = (h @ U.T).astype(np.float32); so = butter(2, 60, 'highpass', fs=SR, output='sos')
    hits_of = {}; out = []; notes = sorted(it['notes'], key=lambda n: n['t']); per = [[n for n in notes if 6 - n['s'] == s] for s in range(6)]
    for s in range(6):
        if not per[s]: continue
        hx = sosfiltfilt(so, h[:, s]); st = sosfiltfilt(so, y[:, s]); E = env(hx, .004); L = env(hx, .02); K = prep.kweight(st, SR); M = env(K, .012); floor = np.percentile(L, 3); at = lambda t: int(np.clip(round(t / HOP), 0, len(E) - 1))
        D = np.zeros_like(E); D[6:] = E[6:] - np.minimum.reduce([E[6 - k:-k] if k else E[6:] for k in (3, 4, 5, 6)])
        hits = []
        for n in per[s]:
            a, b = at(n['t'] - .045), at(n['t'] + .055); a = max(a, at(hits[-1] + .03)) if hits else a
            if b - a < 10: hits.append(n['t']); continue
            q = D[a:b] - .02 * np.abs(np.arange(a, b) - at(n['t'])); hits.append((a + int(np.argmax(q)) - 3) * HOP)
        for i in range(len(hits)): hits_of[s, i] = hits[i]
        for i, n in enumerate(per[s]):
            hit = hits[i]; nx = hits[i + 1] if i + 1 < len(hits) else len(hx) / SR - .02; p = int(round(n['p'])); f = 440 * 2 ** ((p - 69) / 12)
            if nx - hit < .05 or p < OPEN[s] - 1: continue
            w = M[at(hit):at(min(hit + .08, nx - .004))]
            if len(w) < 20: continue
            on = hit + int(np.argmax(w)) * HOP; top = float(L[at(hit):at(min(hit + .1, nx))].max()); before = float(np.median(L[at(hit - .04):at(hit - .012)])) if hit > .05 else floor
            # доки дзвенить: рука глушить — рівень датчика падає на 14 дБ за 50 мс; або стихла до шуму; або новий удар
            seg = L[at(hit + .03):at(nx - .006)]; e = nx - .006; hold = e
            if len(seg) > 60:
                fall = seg[:-50] - seg[50:]; q = np.where(fall > 14)[0]
                if len(q): hold = hit + .03 + q[0] * HOP
                q = np.where(seg < max(floor + 4, top - 50))[0]
                if len(q): e = min(e, hit + .03 + q[0] * HOP + .02)
                hold = min(hold, e)
                if hold < e: e = min(e, hold + .14)
            a0, a1 = int((hit + .02) * SR), int(min(hit + .3, hold) * SR)
            if a1 - a0 < .03 * SR: continue
            r, c = purity(st[a0:a1], f)
            if not np.isfinite(c): continue
            # висота впродовж ноти: під'їзди, підтяжки, вібрато
            cs = []; u = hit + .03
            while u + max(.06, 4 / f) < hold and len(cs) < 40: cs.append(purity(st[int(u * SR):int((u + max(.06, 4 / f)) * SR)], f)[1]); u += .04
            z = K[int(on * SR):int(min(on + .15, e) * SR)]
            if len(z) < 400: continue
            lev = 10 * np.log10((z ** 2).mean() + 1e-14); z = st[int(on * SR):int(min(on + .15, e) * SR)]; P = np.abs(np.fft.rfft(z * np.hanning(len(z)))) ** 2; F = np.fft.rfftfreq(len(z), 1 / SR)
            q = M[at(on + .04):at(hold)]; dec = float(-np.polyfit(np.arange(len(q)) * HOP, q, 1)[0]) if len(q) > 100 else 40.
            prev = per[s][i - 1] if i else None
            out.append(dict(rec=name, grp=name[:2], str=s, p=p, t=n['t'], d=n['d'], hit=round(hit, 4), on=round(on, 4), hold=round(hold, 4), e=round(e, 4), cut=bool(hold < e - .01), nx=round(nx, 4), lev=round(lev, 2), cen=round(float((F * P).sum() / (P.sum() + 1e-30))),
                            tune=round(c, 1), slide=round(spread(cs), 1), pure=round(r, 3), dip=round(before - top, 1), jump=round(float(D[at(hit):at(hit) + 12].max()), 1), dec=round(dec, 1), gap=round(hit - (prev['t'] + prev['d']), 3) if prev else 9, ip=p - int(round(prev['p'])) if prev else None))
    # тихі місця: до 90 мс перед ударом і 120 мс після кінця — де всі струни мовчать (чути лише руку й кімнату)
    ends = {}
    for u in out: ends[u['str'], round(u['t'], 4)] = u['e']
    A = sorted((hits_of[s, i], ends.get((s, round(n['t'], 4)), n['t'] + n['d'] + .1), s, round(n['t'], 4)) for s in range(6) for i, n in enumerate(per[s]))
    for u in out:
        me = (u['str'], round(u['t'], 4)); rest = [q for q in A if (q[2], q[3]) != me]
        last = max((q[1] for q in rest if q[0] < u['hit']), default=0.); u['g0'] = round(float(np.clip(u['hit'] - last, .012, .09)), 4)
        busy = any(q[0] < u['e'] + .02 and q[1] > u['e'] + .01 for q in rest); nxt = min((q[0] for q in rest if q[0] >= u['e']), default=9e9)
        u['g1'] = 0. if busy else round(float(np.clip(nxt - u['e'] - .03, 0, .12)), 4)
    # удари бою: ноти різних струн, що починаються ланцюжком до 45 мс
    out.sort(key=lambda u: u['hit']); k = -1; last = -9
    for u in out:
        if u['hit'] - last > .045 or any(v['str'] == u['str'] for v in grp): k += 1; grp = []
        grp.append(u); last = u['hit']; u['strum'] = k; u['mates'] = grp
    for u in out:
        g = u.pop('mates'); u['n'] = len(g); u['off'] = round(u['hit'] - g[0]['hit'], 4)
        u['dir'] = 0 if len(g) < 2 else int(np.sign(np.polyfit([v['hit'] for v in g], [v['str'] for v in g], 1)[0])) if np.ptp([v['hit'] for v in g]) > .002 else 0
    return out


def fingers(U, notes):
    """g0 — скільки секунд перед ударом належать цій ноті: рука переходить, пальці шурхотять по струні. Не раніше кінця попередньої
    ноти цієї струни і не ближче 80 мс до ударів по інших струнах (їхній відгомін у цій струні був би чужим ударом)."""
    if not U: return U
    hits = sorted([u['hit'] for u in U] + [n['t'] for n in notes if not any(abs(u['hit'] - n['t']) < .06 and 6 - u['str'] == n['s'] for u in U)])
    hits = np.array(hits); first = {}
    for u in U: first[u['strum']] = min(first.get(u['strum'], 9e9), u['hit'])
    own = {s: sorted((u['hit'], u['e']) for u in U if u['str'] == s) for s in range(6)}
    for u in U:
        q = hits[hits < first[u['strum']] - .045]; other = u['hit'] - q[-1] - .08 if len(q) else 9; mine = [e for h, e in own[u['str']] if h < u['hit'] - .001]
        u['g0'] = round(float(np.clip(min(other, u['hit'] - (mine[-1] if mine else 0) - .005, u['hit'] - .01), .012, .25)), 4)
    return U


if __name__ == '__main__':
    os.makedirs(CACHE, exist_ok=True)
    pat = sys.argv[3] if len(sys.argv) > 3 else '.'; refs = [r for r in json.load(open(sys.argv[1])) if re.search(pat, r['name']) and os.path.exists(f"{S.OUT}/{r['name'][3:]}.wav")]
    with ProcessPoolExecutor(7) as ex: R = list(ex.map(one, refs, chunksize=2))
    R = [fingers(r, it['notes']) for r, it in zip(R, refs)]; U = [u for r in R for u in r]; json.dump(U, open(sys.argv[2], 'w'))
    g = [u for u in U if u['pure'] > .85]; ring = np.array([u['hold'] - u['hit'] for u in g])
    print(len(refs), 'записів,', sum(len(r['notes']) for r in refs), 'нот →', len(U), '; чисті', len(g), '; дзвенять ≥0,3 с', (ring >= .3).sum(), '≥0,5', (ring >= .5).sum(), '≥1', (ring >= 1).sum(), '≥2', (ring >= 2).sum(), '; у ударах ≥3 струн', sum(u['n'] >= 3 for u in g))
