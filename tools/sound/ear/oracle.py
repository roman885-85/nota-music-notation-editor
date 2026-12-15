# -*- coding: utf-8 -*-
"""Криві живого виконавця (для досліду «ідеальна виразність»): висота (CREPE) і гучність по 10 мс.
   python -I oracle.py регексп [--sec 90]  →  $EAR_DATA/oracle/<назва>.json (play-notes: x.oracle; exp.py: "x": {"oracle": true})"""
import sys, os, json, re, subprocess
import numpy as np, torch, torchcrepe
SR = 16000; HOP = 160
args = sys.argv[1:]
SEC = float(args[args.index('--sec') + 1]) if '--sec' in args else 90
HOME = os.path.expanduser('~')
OUT = os.environ.get('EAR_DATA', f'{HOME}/Documents/nota-omr/sound/ear') + '/oracle'
os.makedirs(OUT, exist_ok=True)
items = [it for it in json.load(open(os.environ.get('REFS', f'{HOME}/Documents/nota-omr/sound/audit2/refs-all.json'))) if re.search(args[0], it['name'])]
for it in items:
    path = f'{OUT}/{it["name"]}.json'
    if os.path.exists(path): continue
    r = subprocess.run(['ffmpeg', '-v', 'error', '-i', it['real'], '-ac', '1', '-ar', str(SR), '-t', str(SEC), '-f', 'f32le', '-'],
                       capture_output=True, check=True)
    x = np.frombuffer(r.stdout, dtype=np.float32).copy()
    notes = [n for n in it['notes'] if n['t'] < SEC]
    lo = min(n['p'] for n in notes); hi = max(n['p'] for n in notes)
    f0, per = torchcrepe.predict(torch.from_numpy(x)[None], SR, HOP, 440 * 2 ** ((lo - 72) / 12), min(2000, 440 * 2 ** ((hi - 66) / 12)),
                                 'full', return_periodicity=True, batch_size=1024, device=os.environ.get('DEV', 'mps'), pad=True)
    f0, per = f0[0].numpy(), per[0].numpy()
    n = len(x) // HOP
    db = 20 * np.log10(np.sqrt((x[:n * HOP].reshape(n, HOP).astype(np.float64) ** 2).mean(1)) + 1e-7)
    m = min(n, len(f0))
    json.dump({'hop': HOP / SR, 'db': np.round(db[:m], 2).tolist(), 'f0': np.round(f0[:m], 2).tolist(),
               'per': np.round(per[:m], 2).tolist()}, open(path, 'w'))
    print(it['name'], m, 'кадрів', flush=True)
