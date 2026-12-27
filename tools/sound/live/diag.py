# -*- coding: utf-8 -*-
# Чим наш звук відрізняється від живого музиканта на ТИХ САМИХ нотах — лише вимір, нічого не міняє.
#   python -I diag.py <регексп записів> <варіанти.json> [--sec 30] [--refs файл]
# варіанти: {"назва": {"program": 40, …поля play-notes}}. Рендер сухий (без залу); живий запис — як є.
# Друкує: стик зв'язних нот (провал, дБ), вступ ноти після паузи, нерівність гучності всередині ноти й між нотами,
# вібрато, тембр по смугах (відносно 500–1000 Гц).
import json, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import soundfile as sf
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import prep

args = sys.argv[1:]
opt = lambda k, d: args[args.index(k) + 1] if k in args else d
HOME = os.path.expanduser('~')
REPO = os.path.abspath(os.path.dirname(os.path.abspath(__file__)) + '/../../..')
SEC = float(opt('--sec', '30'))
REFS = opt('--refs', f'{HOME}/Documents/nota-omr/sound/audit2/refs-live.json')
OUT = opt('--out', f'{HOME}/Documents/nota-omr/sound/live-build/diag')
os.makedirs(OUT, exist_ok=True)
items = [i for i in json.load(open(REFS)) if re.search(args[0], i['name'])]
variants = json.load(open(args[1]))


def cut(it):
    """Найгустіше місце запису завдовжки SEC (або початок)."""
    t0 = it['notes'][0]['t'] - 0.3
    return max(0.0, t0)


def render(v):
    jobs = []
    for it in items:
        t0 = cut(it)
        ns = [dict(n, t=n['t'] - t0) for n in it['notes'] if t0 <= n['t'] < t0 + SEC - 1]
        jobs.append(dict({'notes': ns, 'out': f'{OUT}/{it["name"]}__{v}.f32', 'program': 40}, **variants[v]))
    p = f'{OUT}/jobs-{v}.json'
    json.dump(jobs, open(p, 'w'))
    env = dict(os.environ, PATH=f'{HOME}/.local/bin:{HOME}/.local/node22/bin:' + os.environ['PATH'])
    r = subprocess.run(['node', 'tools/scan-ts/run.mjs', f'{REPO}/tools/sound/audit/play-notes.ts', p], cwd=REPO, env=env, capture_output=True, text=True)
    if r.returncode:
        print(r.stdout[-800:], r.stderr[-2000:])
        sys.exit(1)


def level(m, sr, t, w=0.02):
    a = int((t - w / 2) * sr)
    s = m[max(0, a):max(0, a) + int(w * sr)]
    return 10 * np.log10((s * s).mean() + 1e-12) if len(s) else -120.0


BANDS = [(100, 250), (250, 500), (500, 1000), (1000, 2000), (2000, 4000), (4000, 8000), (8000, 14000)]


def measure(m, sr, notes):
    r = {'dip': [], 'dipw': [], 'rise': [], 'late': [], 'inner': [], 'slope': [], 'vib': [], 'rate': [], 'lev': []}
    spec = np.zeros(4097)
    for i, n in enumerate(notes):
        prev = notes[i - 1] if i else None
        nxt = notes[i + 1] if i + 1 < len(notes) else None
        gap = n['t'] - (prev['t'] + prev['d']) if prev else 9
        d = n['d']
        if prev and abs(gap) < 0.05 and prev['p'] != n['p'] and d > 0.22 and prev['d'] > 0.2:
            e = np.array([level(m, sr, n['t'] + k * 0.01) for k in range(-14, 26)])
            ref = np.median(np.concatenate([e[:6], e[-8:]]))
            r['dip'].append(e[8:32].min() - ref)
            r['dipw'].append((e[8:36] < ref - 3).sum() * 10)
        if gap > 0.1 and d > 0.4:
            e = np.array([level(m, sr, n['t'] + k * 0.01) for k in range(-12, 40)])
            ref = np.median(e[-15:])
            up = np.argmax(e > ref - 6)
            lo = np.argmax(e > ref - 20)
            r['late'].append((up - 12) * 10)
            r['rise'].append((up - lo) * 10)
        if d > 0.5:
            e = np.array([level(m, sr, n['t'] + t, 0.05) for t in np.arange(0.15, d - 0.08, 0.02)])
            if len(e) > 8:
                k = np.polyfit(np.arange(len(e)) * 0.02, e, 1)
                r['slope'].append(k[0])
                r['inner'].append(np.std(e - np.polyval(k, np.arange(len(e)) * 0.02)))
            f = 440 * 2 ** ((n['p'] - 69) / 12)
            seg = m[int((n['t'] + 0.12) * sr):int((n['t'] + d - 0.05) * sr)]
            tr = prep.f0track(seg, sr, f) if len(seg) > 0.35 * sr else np.zeros((0, 2))
            ok = tr[:, 1] > 0.8 if len(tr) else np.zeros(0, bool)
            if ok.sum() > 25 and ok.mean() > 0.7:
                c = np.interp(np.arange(len(tr)), np.where(ok)[0], tr[ok, 0])
                c = c - np.polyval(np.polyfit(np.arange(len(c)), c, 2), np.arange(len(c)))
                r['vib'].append(np.percentile(c, 95) - np.percentile(c, 5))
                S = np.abs(np.fft.rfft(c * np.hanning(len(c)), 2048)); F = np.fft.rfftfreq(2048, 0.01); b = (F > 3.5) & (F < 9)
                r['rate'].append(F[b][np.argmax(S[b])])
        if d > 0.12:
            s = m[int((n['t'] + 0.03) * sr):int((n['t'] + d) * sr)]
            r['lev'].append(10 * np.log10((s * s).mean() + 1e-12))
            for a in range(0, max(1, len(s) - 8192), 4096):
                q = s[a:a + 8192]
                if len(q) == 8192: spec += np.abs(np.fft.rfft(q * np.hanning(8192))) ** 2
    F = np.fft.rfftfreq(8192, 1 / sr)
    b = np.array([10 * np.log10(spec[(F >= lo) & (F < hi)].sum() + 1e-12) for lo, hi in BANDS])
    r['bands'] = (b - b[2]).tolist()
    r['lev'] = (np.array(r['lev']) - np.median(r['lev'])).tolist()
    return r


def one(job):
    v, it = job
    t0 = cut(it)
    ns = [dict(n, t=n['t'] - t0) for n in it['notes'] if t0 <= n['t'] < t0 + SEC - 1]
    if v == 'живий':
        x, sr = sf.read(it['real'], always_2d=True, start=int(t0 * sf.info(it['real']).samplerate), frames=int(SEC * sf.info(it['real']).samplerate))
        m = x.mean(1)
    else:
        m = np.fromfile(f'{OUT}/{it["name"]}__{v}.f32', dtype=np.float32).reshape(-1, 2).mean(1).astype(np.float64)
        sr = 48000
    return v, measure(m, sr, ns)


if __name__ == '__main__':
    from concurrent.futures import ProcessPoolExecutor
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(render, variants))
    with ProcessPoolExecutor(14) as ex:
        res = list(ex.map(one, [(v, it) for v in ['живий', *variants] for it in items]))
    med = lambda a: np.median(a) if len(a) else float('nan')
    print(f"{'':14s} стик дБ (25–75)      <−3дБ,мс | вступ: до −6 дБ  розгін | усередині: СКВ  нахил/с | вібрато ц  Гц | ноти СКВ | тембр " + ' '.join(f'{a}-{b}' for a, b in BANDS))
    for v in ['живий', *variants]:
        rs = [r for w, r in res if w == v]
        g = lambda k: np.array([x for r in rs for x in r[k]])
        d = g('dip')
        b = np.mean([r['bands'] for r in rs], 0)
        print(f"{v:14s} {med(d):5.1f} ({np.percentile(d, 25):5.1f}…{np.percentile(d, 75):5.1f}) n={len(d):3d} {med(g('dipw')):5.0f} | {med(g('late')):5.0f} мс n={len(g('late')):2d} {med(g('rise')):5.0f} мс | {med(g('inner')):5.2f} {med(g('slope')):6.1f} | {med(g('vib')):5.0f} {med(g('rate')):4.1f} | {np.std(g('lev')):4.1f} | " + ' '.join(f'{x:7.1f}' for x in b))
