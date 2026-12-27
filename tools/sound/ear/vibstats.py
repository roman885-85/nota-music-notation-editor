# -*- coding: utf-8 -*-
"""Вібрато й дрижання живих музикантів — для кожного запису з refs-all.json (ноти за партитурою), нота ≥ 0,7 с.
Висота — CREPE (кадри 10 мс), гучність — кадри 10 мс. На кожній ноті:
  вібрато є, якщо в залишку висоти (центи, без повільного дрейфу) на 3,5–8,5 Гц є пік ≥ 8 центів і він на ≥ 8 дБ
  вищий за медіану спектра 2–12 Гц;
  для нот із вібрато: частота (Гц), розмах «пік у пік» (центи), мінливість періоду (σ/середнє по півперіодах),
  мінливість розмаху по періодах (σ/середнє), затримка (с до половини розмаху), розмах гучності на тій самій частоті
  (дБ пік у пік) і зсув фази гучності відносно висоти (частки періоду);
  для нот без вібрато — СКВ висоти (центи) і СКВ гучності (дБ) всередині ноти.
Виводить медіани й квартилі по записах та пишемо JSON ($EAR_DATA/vibstats-<мітка>.json) — з нього беруться числа для
програвача (lib/nota/natural-play.ts).

   python -I vibstats.py мітка регексп-записів [--sec 100] [--render каталог-досліду варіант]

--render — міряти не живий запис, а рендер програвача (каталог exp-… з exp.py, mp3/<запис>__exp-<варіант>.mp3) за тими
самими нотами: щоб порівняти наше дрижання (lib/nota/natural.ts) із живим тими самими мірками.
"""
import sys, os, json, re, subprocess
import numpy as np
from scipy.signal import butter, sosfiltfilt, hilbert

args = sys.argv[1:]
tag, pat = args[0], args[1]
SEC = float(args[args.index('--sec') + 1]) if '--sec' in args else 100
RENDER = (args[args.index('--render') + 1], args[args.index('--render') + 2]) if '--render' in args else None
HOME = os.path.expanduser('~')
DATA = os.environ.get('EAR_DATA', f'{HOME}/Documents/nota-omr/sound/ear')
REFS = os.environ.get('REFS', f'{HOME}/Documents/nota-omr/sound/audit2/refs-all.json')
SR, HOP = 16000, 160
H = HOP / SR
import torch, torchcrepe
DEV = os.environ.get('DEV', 'mps')


def audio(path):
    r = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-t', str(SEC), '-f', 'f32le', '-'], capture_output=True, check=True)
    return np.frombuffer(r.stdout, dtype=np.float32).copy()


def f0_per(x, lo, hi):
    f0, per = torchcrepe.predict(torch.from_numpy(x)[None], SR, HOP, 440 * 2 ** ((lo - 72) / 12), min(2000, 440 * 2 ** ((hi - 66) / 12)),
                                 'full', return_periodicity=True, batch_size=1024, device=DEV, pad=True)
    return f0[0].numpy(), per[0].numpy()


def level_db(x):
    n = (len(x) - 2 * HOP) // HOP
    idx = np.arange(2 * HOP)[None, :] + HOP * np.arange(n)[:, None]
    return 20 * np.log10(np.sqrt((x[idx] ** 2).mean(1)) + 1e-7)


def note_stats(f0, per, db, n):
    a, b = int((n['t'] + 0.1) / H), int((n['t'] + n['d'] - 0.1) / H)
    if b - a < 50 or b >= min(len(f0), len(db)): return None
    ok = (per[a:b] > 0.5) & (f0[a:b] > 0)
    if ok.mean() < 0.85: return None
    c = 1200 * np.log2(np.where(ok, f0[a:b], np.nan) / np.nanmedian(f0[a:b][ok]))
    idx = np.arange(len(c)); bad = np.isnan(c)
    c[bad] = np.interp(idx[bad], idx[~bad], c[~bad])
    if np.abs(c).max() > 200: return None
    t = np.arange(len(c)) * H
    r = c - np.polyval(np.polyfit(t, c, 3 if len(c) > 120 else 2), t)  # без повільного дрейфу
    L = db[a:b]; Lr = L - np.polyval(np.polyfit(t, L, 2), t)
    N = 1024
    P = np.abs(np.fft.rfft(r * np.hanning(len(r)), N)) ** 2; f = np.fft.rfftfreq(N, H)
    m = (f >= 3.5) & (f <= 8.5); ref = np.median(P[(f >= 2) & (f <= 12)])
    k = np.flatnonzero(m)[P[m].argmax()]
    amp = np.sqrt(P[k] * 2 / np.sum(np.hanning(len(r))) ** 2) * 2 if False else 2 * np.abs(np.fft.rfft(r * np.hanning(len(r)), N))[k] / (np.sum(np.hanning(len(r))) / 2 * 2) * 1.0
    prom = 10 * np.log10(P[k] / ref)
    res = {'dur': n['d'], 'sd_c': float(r.std()), 'sd_db': float(Lr.std()), 'prom': float(prom), 'amp_c': float(amp), 'rate': float(f[k])}
    p2p = 2 * np.sqrt(2) * r.std()
    if amp >= 4 and prom >= 8:  # вібрато: пік ≥ 4 центів (розмах ≥ 8) і чіткий
        sos = butter(2, [max(2.5, f[k] - 1.5), min(10, f[k] + 1.5)], 'bandpass', fs=1 / H, output='sos')
        rb = sosfiltfilt(sos, r); env = np.abs(hilbert(rb))
        # півперіоди — за нулями смугового сигналу
        zc = np.flatnonzero(np.diff(np.signbit(rb)))
        per_s = np.diff(zc) * H * 2
        # розмах кожного півперіода
        peaks = [np.abs(rb[zc[i]:zc[i + 1]]).max() for i in range(len(zc) - 1)]
        if len(per_s) >= 4:
            res['p2p'] = float(2 * np.median(peaks) * 2)  # пік у пік ≈ 2 × амплітуда, амплітуда ≈ медіана піків
            res['amp_c'] = float(np.median(peaks))
            res['rate_cv'] = float(per_s.std() / per_s.mean())
            res['depth_cv'] = float(np.std(peaks) / np.mean(peaks))
            thr = 0.5 * np.percentile(env, 90)
            res['delay'] = float(np.argmax(env >= thr) * H)
            Lb = sosfiltfilt(sos, Lr)
            res['am_db'] = float(2 * np.sqrt(2) * Lb.std())
            ph = np.angle(hilbert(Lb) * np.conj(hilbert(rb)))
            res['am_phase'] = float(np.angle(np.mean(np.exp(1j * ph))) / (2 * np.pi))
            res['vib'] = True
    return res


items = [it for it in json.load(open(REFS)) if re.search(pat, it['name'])]
out = []
for it in items:
    notes = sorted([dict(n, d=min(n['d'], SEC - n['t'])) for n in it['notes'] if n['t'] < SEC - 0.5 and n['d'] >= 0.7], key=lambda n: n['t'])
    if not notes: continue
    x = audio(f"{RENDER[0]}/mp3/{it['name']}__exp-{RENDER[1]}.mp3" if RENDER else it['real'])
    f0, per = f0_per(x, min(n['p'] for n in notes), max(n['p'] for n in notes))
    db = level_db(x)
    st = [s for s in (note_stats(f0, per, db, n) for n in notes) if s]
    out.append({'name': it['name'], 'notes': st})
    v = [s for s in st if s.get('vib')]
    print(f'{it["name"]}: нот {len(st)}, з вібрато {len(v)} ({100 * len(v) // max(1, len(st))} %)' + (f', частота {np.median([s["rate"] for s in v]):.1f} Гц, розмах {np.median([s["p2p"] for s in v]):.0f} ц, мінливість періоду {np.median([s["rate_cv"] for s in v]):.2f}' if v else ''), flush=True)
json.dump(out, open(f'{DATA}/vibstats-{tag}.json', 'w'))
allv = [s for r in out for s in r['notes'] if s.get('vib')]; alln = [s for r in out for s in r['notes']]
nov = [s for s in alln if not s.get('vib')]
q = lambda a, p: float(np.percentile(a, p)) if len(a) else float('nan')
print(f'\n== {tag}: {len(alln)} нот, з вібрато {len(allv)} ({100 * len(allv) / max(1, len(alln)):.0f} %), без — {len(nov)}')
for key, lab in (('rate', 'частота, Гц'), ('p2p', 'розмах пік у пік, центи'), ('rate_cv', 'мінливість періоду σ/сер.'), ('depth_cv', 'мінливість розмаху σ/сер.'), ('delay', 'затримка, с'), ('am_db', 'розмах гучності, дБ п-п'), ('am_phase', 'фаза гучності/висоти (частки періоду)')):
    a = [s[key] for s in allv if key in s]
    if a: print(f'  вібрато · {lab}: 10 % {q(a, 10):.2f}  25 % {q(a, 25):.2f}  50 % {q(a, 50):.2f}  75 % {q(a, 75):.2f}  90 % {q(a, 90):.2f}')
for key, lab in (('sd_c', 'СКВ висоти, центи'), ('sd_db', 'СКВ гучності, дБ')):
    a = [s[key] for s in nov]
    if a: print(f'  без вібрато · {lab}: 25 % {q(a, 25):.2f}  50 % {q(a, 50):.2f}  75 % {q(a, 75):.2f}')
dur = [s['dur'] for s in allv]
if dur: print(f'  довжина нот із вібрато: медіана {q(dur, 50):.2f} с;  частка нот ≥1 с із вібрато: {100 * np.mean([s.get("vib", False) for s in alln if s["dur"] >= 1]):.0f} %')
