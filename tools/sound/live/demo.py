# -*- coding: utf-8 -*-
# Приклади на слух: ансамбль URMP тричі — живі музиканти, нинішній звук Nota, ноти живих музикантів (proto.py; з інших
# п'єс). Ті самі ноти в ті самі миті, та сама гучність партій, те саме місце на сцені й той самий зал — різниться лише звук.
#   python -I demo.py <тека> <номер п'єси URMP> [--len 18] [--from 0] [--src ^ur-] [--src-<інструмент> регексп] [--own 0.5]
import json, os, re, subprocess, sys
import numpy as np
import soundfile as sf
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import prep

args = sys.argv[1:]
opt = lambda k, d=None: args[args.index(k) + 1] if k in args else d
out, num = args[0], args[1]
LEN, FROM, SR = float(opt('--len', '18')), float(opt('--from', '0')), 48000
REPO = os.path.abspath(os.path.dirname(os.path.abspath(__file__)) + '/../../..')
UNITS = prep.HOME + 'live-build/units/'
NOW = {'violin': 7040, 'viola': 7041, 'cello': 7042, 'doublebass': 7043, 'flute': 73, 'oboe': 68, 'clarinet': 71, 'bassoon': 70, 'horn': 60,
       'trumpet': 56, 'trombone': 57, 'tuba': 58}
items = [i for i in json.load(open(prep.HOME + 'audit2/refs-urmp.json')) if i['name'].startswith(f'ur-{num}-')]
t0 = max(0, min(n['t'] for i in items for n in i['notes']) - 0.25) + FROM
end = t0 + LEN
tmp = f'{out}/.{num}'
os.makedirs(tmp, exist_ok=True)

jobs = []
for i in items:
    prog = NOW[i['inst']]
    strings = 7040 <= prog <= 7043
    ns = [dict(t=n['t'], d=n['d'], p=n['p'], v=n['v']) for n in i['notes'] if n['t'] < end]
    jobs.append(dict(program=prog, notes=ns, out=f'{tmp}/{i["name"]}.f32', **({'legato': False} if strings else {'tongue': 'old' if prog == 60 else 'on'})))
json.dump(jobs, open(f'{tmp}/jobs.json', 'w'))
P = [subprocess.Popen(['node', 'tools/scan-ts/run.mjs', f'{REPO}/tools/sound/audit/play-notes.ts', f'{tmp}/jobs.json'], cwd=REPO, stdout=subprocess.DEVNULL)]
for inst in sorted({i['inst'] for i in items}):
    P.append(subprocess.Popen([sys.executable, '-I', f'{REPO}/tools/sound/live/proto.py', f'{UNITS}pool-{inst}.json', f'^ur-{num}-.*-{inst}$', tmp, f'new{num}',
                               '--refs', prep.HOME + 'audit2/refs-urmp.json', '--src', opt('--src-' + inst, opt('--src', '.' if inst == 'tuba' else '^ur-')), '--sec', str(end + 0.6),
                               '--norm', '0.6', '--own', opt('--own', '1'), '--jobs', '2', '--dry'], cwd=REPO, stdout=subprocess.PIPE, text=True))
for p in P:
    o = p.communicate()[0]
    if p.returncode:
        sys.exit(f'помилка: {p.args[:4]}')
    if o:
        print(o.strip())

a, b = int(t0 * SR), int(end * SR)
fit = lambda x: np.pad(x[a:b], (0, max(0, b - a - len(x[a:b]))))
loud = lambda x: np.sqrt((prep.kweight(x, SR) ** 2).mean()) + 1e-9
pan = {1: [0], 2: [-.35, .35], 3: [-.45, .1, .45], 4: [-.5, -.18, .18, .5], 5: [-.55, -.28, .05, .32, .55]}[len(items)]
ir, sr = sf.read(f'{REPO}/public/soundfonts/nota-church-ir-v2.wav', dtype='float64', always_2d=True)
sys.argv = ['x', f'{UNITS}pool-tuba.json', '.', tmp, 'x']
import proto

V = {}
for name in ('живой', 'сейчас', 'новое'):
    mix = np.zeros((b - a, 2))
    for i, th in zip(items, pan):
        real = fit(prep.lowcut(sf.read(i['real'], always_2d=True)[0].mean(1), i['name']))      # без гулу кімнати, як і в новому
        if name == 'живой':
            x = real
        else:
            if not any(n['t'] < end for n in i['notes']):
                continue                           # партія в цьому уривку ще не вступила
            f = f'{tmp}/{i["name"]}.f32' if name == 'сейчас' else f'{prep.HOME}live-build/diag/{i["name"]}__new{num}.f32'
            x = fit(np.fromfile(f, np.float32).reshape(-1, 2).mean(1).astype(float))
            x = x * loud(real) / loud(x)
        mix += x[:, None] * np.array([np.cos((th + 1) * np.pi / 4), np.sin((th + 1) * np.pi / 4)])
    mix = proto.hall(mix)
    e = int(0.6 * SR)
    mix[-e:] *= np.linspace(1, 0, e)[:, None] ** 1.5
    mix[:480] *= np.linspace(0, 1, 480)[:, None]
    V[name] = mix / np.sqrt((prep.kweight(mix.mean(1), SR) ** 2).mean())
g = min(0.09, min(0.89 / np.abs(m).max() for m in V.values()))
title = os.path.basename(os.path.dirname(items[0]['real']))
for name, m in V.items():
    sf.write(f'{out}/{title}__{name}.wav', m * g, SR, subtype='PCM_16')
print(title, 'готово:', ', '.join(i['inst'] for i in items))
