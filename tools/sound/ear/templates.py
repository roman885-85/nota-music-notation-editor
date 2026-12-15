# -*- coding: utf-8 -*-
"""Типові криві гучності живих музикантів (ноти за партитурою, refs-all.json): атака (від −50 до +200 мс від початку
ноти), провал перед наступною нотою, що йде впритул (від −200 до +50 мс від її початку), кінець ноти перед паузою,
спад усередині довгої ноти (дБ/с) і повільне коливання. Відносно медіани самої ноти, медіани по нотах.
   python -I templates.py регексп вихід.json   (play-notes: x.tpl)"""
import sys, os, json, re, subprocess
import numpy as np
SR = 16000; HOP = 160
HOME = os.path.expanduser('~')
items = [it for it in json.load(open(os.environ.get('REFS', f'{HOME}/Documents/nota-omr/sound/audit2/refs-all.json'))) if re.search(sys.argv[1], it['name'])]
A, D, E, S, W = [], [], [], [], []
for it in items:
    r = subprocess.run(['ffmpeg', '-v', 'error', '-i', it['real'], '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True)
    x = np.frombuffer(r.stdout, dtype=np.float32)
    n = len(x) // HOP
    db = 20 * np.log10(np.sqrt((x[:n * HOP].reshape(n, HOP).astype(np.float64) ** 2).mean(1)) + 1e-7)
    notes = sorted(it['notes'], key=lambda q: q['t'])
    loud = np.percentile(db, 95)
    fr = lambda t: int(round(t / 0.01))
    for i, q in enumerate(notes):
        if q['d'] < 0.25: continue
        a, b = fr(q['t'] + 0.08), fr(q['t'] + q['d'] - 0.08)
        if b - a < 5 or b >= n: continue
        med = np.median(db[a:b])
        if med < loud - 30: continue  # тиха нота / розмітка мимо звуку
        k0 = fr(q['t'])
        if k0 - 5 >= 0 and k0 + 20 < n: A.append(db[k0 - 5:k0 + 21] - med)
        nxt = notes[i + 1] if i + 1 < len(notes) else None
        if nxt and -0.05 <= nxt['t'] - (q['t'] + q['d']) <= 0.04:
            k1 = fr(nxt['t'])
            if k1 - 20 >= 0 and k1 + 5 < n: D.append(db[k1 - 20:k1 + 6] - med)
        elif (not nxt) or nxt['t'] - (q['t'] + q['d']) > 0.25:
            k1 = fr(q['t'] + q['d'])
            if k1 - 20 >= 0 and k1 + 30 < n: E.append(db[k1 - 20:k1 + 31] - med)
        if q['d'] >= 0.8:
            seg = db[fr(q['t'] + 0.15):fr(q['t'] + q['d'] - 0.15)]
            if len(seg) > 20:
                t = np.arange(len(seg)) * 0.01
                S.append(np.polyfit(t, seg, 1)[0])
                sm = np.convolve(seg, np.ones(25) / 25, mode='valid')  # повільна частина (до ~4 Гц)
                W.append(float(np.std(sm - np.polyval(np.polyfit(np.arange(len(sm)), sm, 1), np.arange(len(sm))))))
out = {'attack': np.round(np.median(A, 0), 2).tolist() if A else [], 'dip': np.round(np.median(D, 0), 2).tolist() if D else [],
       'end': np.round(np.median(E, 0), 2).tolist() if E else [], 'slope': round(float(np.median(S)), 2) if S else 0,
       'wobble': round(float(np.median(W)), 2) if W else 0, 'n': [len(A), len(D), len(E), len(S)]}
json.dump(out, open(sys.argv[2], 'w'))
print('нот: атака %d, стик %d, кінець %d, довгих %d' % tuple(out['n']))
print('атака (−50…+200 мс, через 10):', out['attack'])
print('стик (−200…+50 мс від наступної):', out['dip'])
print('кінець перед паузою (−200…+300 мс від кінця):', out['end'][::2])
print('спад усередині ноти: %.2f дБ/с; повільне коливання СКВ %.2f дБ' % (out['slope'], out['wobble']))
