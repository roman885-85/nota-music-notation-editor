# -*- coding: utf-8 -*-
"""Дрожання висоти живої гри й нашої на тих самих нотах (CREPE, кадри 10 мс). У живого музиканта висота всередині ноти
ніколи не стоїть (повільний дрейф, швидке тремтіння, вібрато, заїзд у ноту знизу, спад наприкінці); у запису Айови нота
рівна, як лінійка. Міряється для кожної ноти ≥ 0,5 с (всередині: від 0,12 с після початку до 0,12 с до кінця), у центах
відносно медіани висоти ноти:

  відхилення — середнє квадратичне (центи);
  потужність за смугами 0,5–3 / 3–7 / 7–15 / 15–35 Гц (центи²): дрейф / вібрато / дрижання / швидке тремтіння;
  заїзд — де висота в перші 60 мс ноти відносно її середини (центи; мінус — знизу);
  спад — те саме в останні 80 мс.

   python -I pitchtex.py регексп-записів каталог-досліду варіант [--sec 90]
"""
import sys, os, json, re, subprocess
import numpy as np
from scipy.signal import welch

args = sys.argv[1:]
pat, exp, var = args[0], args[1], args[2]
SEC = float(args[args.index('--sec') + 1]) if '--sec' in args else 90
HOME = os.path.expanduser('~')
DATA = os.environ.get('EAR_DATA', f'{HOME}/Documents/nota-omr/sound/ear')
REFS = os.environ.get('REFS', f'{HOME}/Documents/nota-omr/sound/audit2/refs-all.json')
SR, HOP = 16000, 160
H = HOP / SR
BANDS = [(0.5, 3), (3, 7), (7, 15), (15, 35)]
import torch, torchcrepe
DEV = os.environ.get('DEV', 'mps')


def f0_of(path, lo, hi):
    r = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-t', str(SEC), '-f', 'f32le', '-'], capture_output=True, check=True)
    x = np.frombuffer(r.stdout, dtype=np.float32).copy()
    f0, per = torchcrepe.predict(torch.from_numpy(x)[None], SR, HOP, 440 * 2 ** ((lo - 72) / 12), min(2000, 440 * 2 ** ((hi - 66) / 12)),
                                 'full', return_periodicity=True, batch_size=1024, device=DEV, pad=True)
    return f0[0].numpy(), per[0].numpy()


def measure(f0, per, notes):
    std, glide, drop, slope = [], [], [], []
    psd = {b: [] for b in BANDS}
    for n in notes:
        if n['d'] < 0.5: continue
        a, b = int((n['t'] + 0.12) / H), int((n['t'] + n['d'] - 0.12) / H)
        if b - a < 30 or b >= len(f0): continue
        ok = (per[a:b] > 0.6) & (f0[a:b] > 0)
        if ok.mean() < 0.85: continue
        c = 1200 * np.log2(np.where(ok, f0[a:b], np.nan) / np.nanmedian(f0[a:b][ok]))
        idx = np.arange(len(c)); bad = np.isnan(c)
        if bad.any(): c[bad] = np.interp(idx[bad], idx[~bad], c[~bad])
        if np.abs(c).max() > 150: continue
        std.append(c.std())
        t = np.arange(len(c)) * H
        slope.append(abs(np.polyfit(t, c, 1)[0]))
        r = c - np.polyval(np.polyfit(t, c, 1), t)
        nseg = min(len(r), 40)
        f, p = welch(r, fs=1 / H, nperseg=nseg, noverlap=nseg // 2, detrend=False)
        df = f[1] - f[0]
        for lo, hi in BANDS: psd[(lo, hi)].append(p[(f >= lo) & (f < hi)].sum() * df)
        # заїзд і спад
        ref = np.median(f0[a:b][ok])
        s0, s1 = int(n['t'] / H), int((n['t'] + 0.06) / H)
        e0, e1 = int((n['t'] + n['d'] - 0.08) / H), int((n['t'] + n['d'] - 0.01) / H)
        for arr, lo, hi in ((glide, s0, s1), (drop, e0, e1)):
            seg = (per[lo:hi] > 0.5) & (f0[lo:hi] > 0)
            if seg.sum() >= 2: arr.append(float(np.median(1200 * np.log2(f0[lo:hi][seg] / ref))))
    m = lambda v: float(np.median(v)) if v else float('nan')
    return {'n': len(std), 'std': m(std), 'slope': m(slope), 'glide': m(glide), 'drop': m(drop), **{f'{lo}-{hi}': m(v) for (lo, hi), v in psd.items()}}


items = [it for it in json.load(open(REFS)) if re.search(pat, it['name'])]
rows = []
for it in items:
    ours = f'{DATA}/exp-{exp}/mp3/{it["name"]}__exp-{var}.mp3'
    if not os.path.exists(ours): continue
    notes = sorted([dict(n, d=min(n['d'], SEC - n['t'])) for n in it['notes'] if n['t'] < SEC - 0.5], key=lambda n: n['t'])
    lo = min(n['p'] for n in notes); hi = max(n['p'] for n in notes)
    rows.append((it['name'], measure(*f0_of(it['real'], lo, hi), notes), measure(*f0_of(ours, lo, hi), notes)))
if not rows: sys.exit('нічого не знайдено')
med = lambda k, w: float(np.nanmedian([r[1 + w][k] for r in rows]))
nr, no = np.mean([r[1]['n'] for r in rows]), np.mean([r[2]['n'] for r in rows])
print(f'{exp}/{var}: {len(rows)} записів, нот у середньому {nr:.0f} (живе) / {no:.0f} (наше)')
print('                         живе    наше')
print('відхилення, центи      %6.1f  %6.1f' % (med('std', 0), med('std', 1)))
print('нахил (дрейф), ц/с     %6.1f  %6.1f' % (med('slope', 0), med('slope', 1)))
for lo, hi in BANDS:
    print('потужність %2d–%2d Гц   %6.1f  %6.1f   (ц²)' % (lo, hi, med(f'{lo}-{hi}', 0), med(f'{lo}-{hi}', 1)))
print('заїзд (перші 60 мс)    %+6.1f  %+6.1f' % (med('glide', 0), med('glide', 1)))
print('спад (останні 80 мс)   %+6.1f  %+6.1f' % (med('drop', 0), med('drop', 1)))
json.dump(rows, open(f'{DATA}/pitchtex-{exp}-{var}.json', 'w'), indent=1)
