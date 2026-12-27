# -*- coding: utf-8 -*-
"""«Фактура» живої гри: чим живий звук тих самих нот відрізняється від нашого, крім тембру. Для кожного запису
(PHENICX, TRIOS …; ноти за партитурою) міряється в живому записі й у нашому рендері (exp.py):

  1. Дрижання гучності всередині довгих нот: залишок кривої гучності (дБ, кадри 10 мс) після того, як з ноти знято
     плавну форму (поліном 2-го степеня), — його потужність у смугах 0,5–1,5 / 1,5–3 / 3–6 / 6–12 / 12–25 Гц і
     середнє відхилення (дБ). Вібрато (4–7 Гц) і «дихання» (до 3 Гц) — тут же.
  2. Шуми на стиках: у смузі 2–8 кГц — енергія навколо вступу ноти, що йде впритул за попередньою (щілина < 80 мс:
     перебір пальців, язик, клапани), у дБ відносно тієї самої смуги посередині ноти.
  3. Тиша між нотами: рівень в паузах ≥ 0,25 с відносно гучності нот (шум кімнати й видиху в живого; в нашого
     «сухого» рендера — майже нескінченна тиша).

   python -I texture.py регексп-записів каталог-досліду варіант [--sec 90]
   (каталог — $EAR_DATA/exp-<каталог>/mp3/<назва>__exp-<варіант>.mp3)
"""
import sys, os, json, re, subprocess
import numpy as np
from scipy.signal import welch, stft

args = sys.argv[1:]
pat, exp, var = args[0], args[1], args[2]
SEC = float(args[args.index('--sec') + 1]) if '--sec' in args else 90
HOME = os.path.expanduser('~')
DATA = os.environ.get('EAR_DATA', f'{HOME}/Documents/nota-omr/sound/ear')
REFS = os.environ.get('REFS', f'{HOME}/Documents/nota-omr/sound/audit2/refs-all.json')
SR = 24000
H = 0.01  # крок кривої гучності, с
BANDS = [(0.5, 1.5), (1.5, 3), (3, 6), (6, 12), (12, 25)]


def load(path):
    r = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-t', str(SEC), '-f', 'f32le', '-'],
                       capture_output=True, check=True)
    return np.frombuffer(r.stdout, dtype=np.float32).astype(np.float64)


def level_db(x):
    """Гучність кадрами по 10 мс (вікно 20 мс)."""
    hop, win = int(SR * H), int(SR * 0.02)
    n = (len(x) - win) // hop
    idx = np.arange(win)[None, :] + hop * np.arange(n)[:, None]
    return 20 * np.log10(np.sqrt((x[idx] ** 2).mean(1)) + 1e-7)


def measure(x, notes):
    db = level_db(x)
    # 1. дрижання: залишок усередині довгих нот
    psd = {b: [] for b in BANDS}
    std = []
    for n in notes:
        if n['d'] < 0.6: continue
        a, b = int((n['t'] + 0.2) / H), int((n['t'] + n['d'] - 0.2) / H)
        if b - a < 40 or b > len(db): continue
        seg = db[a:b]
        if seg.max() < db.max() - 40: continue
        t = np.linspace(-1, 1, len(seg))
        res = seg - np.polyval(np.polyfit(t, seg, 2), t)
        std.append(res.std())
        f, p = welch(res, fs=1 / H, nperseg=min(len(res), 64), noverlap=min(len(res), 64) // 2, detrend=False)
        for lo, hi in BANDS:
            psd[(lo, hi)].append(p[(f >= lo) & (f < hi)].sum() * (f[1] - f[0]))
    # 2. шуми на стиках у смузі 2–8 кГц
    f, tt, Z = stft(x, fs=SR, nperseg=512, noverlap=512 - 120)
    band = (np.abs(Z[(f >= 2000) & (f < 8000)]) ** 2).sum(0)
    bdb = 10 * np.log10(band + 1e-12)
    fps = SR / 120
    trans = []
    for i, n in enumerate(notes[1:], 1):
        prev = notes[i - 1]
        if not (0 <= n['t'] - (prev['t'] + prev['d']) < 0.08) or n['d'] < 0.3: continue
        a = int((n['t'] - 0.02) * fps); b = int((n['t'] + 0.06) * fps)
        c0 = int((n['t'] + 0.15) * fps); c1 = int((n['t'] + 0.28) * fps)
        if c1 >= len(bdb): continue
        trans.append(bdb[a:b].max() - bdb[c0:c1].mean())
    # 3. тиша між нотами
    sil = []
    ends = sorted((n['t'] + n['d'], n['t']) for n in notes)
    allon = np.array([n['t'] for n in notes]); allend = np.array([n['t'] + n['d'] for n in notes])
    for i in range(1, len(notes)):
        gap0 = max(allend[:i]) ; gap1 = notes[i]['t']
        if gap1 - gap0 >= 0.35:
            a, b = int((gap0 + 0.15) / H), int((gap1 - 0.05) / H)
            if b > a and b < len(db): sil.append(db[a:b].mean() - np.median(db[db > db.max() - 40]))
    return {'psd': {k: float(np.median(v)) if v else None for k, v in psd.items()}, 'std': float(np.median(std)) if std else None,
            'trans': float(np.median(trans)) if trans else None, 'ntrans': len(trans), 'sil': float(np.median(sil)) if sil else None,
            'nlong': len(std)}


items = [it for it in json.load(open(REFS)) if re.search(pat, it['name'])]
rows = []
for it in items:
    ours = f'{DATA}/exp-{exp}/mp3/{it["name"]}__exp-{var}.mp3'
    if not os.path.exists(ours): continue
    notes = sorted([n for n in it['notes'] if n['t'] < SEC - 0.5], key=lambda n: n['t'])
    notes = [dict(n, d=min(n['d'], SEC - n['t'])) for n in notes]
    rows.append((it['name'], measure(load(it['real']), notes), measure(load(ours), notes)))
if not rows: sys.exit('нічого не знайдено')


def med(key, which, sub=None):
    v = [(r[1 + which][key][sub] if sub is not None else r[1 + which][key]) for r in rows]
    v = [x for x in v if x is not None]
    return float(np.median(v)) if v else float('nan')


print(f'{exp}/{var}: {len(rows)} записів')
print('дрижання гучності всередині нот, середнє відхилення (дБ):  живе %.2f   наше %.2f' % (med('std', 0), med('std', 1)))
print('потужність залишку по смугах (дБ², живе → наше, відношення живе/наше у дБ):')
for b in BANDS:
    a, o = med('psd', 0, b), med('psd', 1, b)
    print('   %4.1f–%4.1f Гц: %.4f → %.4f   ×%.1f (%+.1f дБ)' % (b[0], b[1], a, o, a / max(o, 1e-9), 10 * np.log10(a / max(o, 1e-9))))
print('шум на стику, 2–8 кГц, вище середини ноти (дБ):  живе %+.1f   наше %+.1f' % (med('trans', 0), med('trans', 1)))
print('тиша між нотами ≥ 0,35 с відносно гучності нот (дБ):  живе %+.1f   наше %+.1f' % (med('sil', 0), med('sil', 1)))
for r in rows:
    for m in r[1:]: m['psd'] = {f'{k[0]}-{k[1]}': v for k, v in m['psd'].items()}
json.dump(rows, open(f'{DATA}/texture-{exp}-{var}.json', 'w'), indent=1)
