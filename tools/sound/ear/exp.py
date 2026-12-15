# -*- coding: utf-8 -*-
"""Дослід «живої гри»: ті самі ноти живого музиканта — кількома варіантами програвача (tools/sound/audit/play-notes.ts),
далі «вухо» (ear.py: вкладення CLAP) і різнилка живе / синтез, навчена БЕЗ цієї п'єси (leave-piece-out) і без рядків
досліду (база — вкладення прогону аудиту, $EAR_DATA/v2n45-all.jsonl).

   python -I exp.py назва-досліду регексп-записів program варіанти.json [--sec 90] [--win 6] [--hall]

варіанти.json: {"base": {"tongue": "old"}, "new": {"tongue": "new"}, …} — поля завдання play-notes (program, tongue,
lead, novib, noswell, x …); "base" — з ним порівнюються решта. --hall — рендери із залом програми (як чує слухач).
Друкує середню P(живе) по вікнах і скільки записів у варіанті ближчі до живого, ніж у base.
"""
import sys, os, json, re, subprocess
import numpy as np

args = sys.argv[1:]
opt = lambda k, d=None: args[args.index(k) + 1] if k in args else d
tag, pat, program, variants = args[0], args[1], int(args[2]), json.load(open(args[3]))
SEC = float(opt('--sec', '90')); WIN = opt('--win', '6')
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(f'{HERE}/../../..')
HOME = os.path.expanduser('~')
DATA = os.environ.get('EAR_DATA', f'{HOME}/Documents/nota-omr/sound/ear')
REFS = os.environ.get('REFS', f'{HOME}/Documents/nota-omr/sound/audit2/refs-all.json')
OUT = f'{DATA}/exp-{tag}'
os.makedirs(f'{OUT}/mp3', exist_ok=True)
items = [it for it in json.load(open(REFS)) if re.search(pat, it['name'])]
_H = []


def hall_stereo(y):
    """Зал програми (lib/songbook-synth.ts makeHall): відгук nota-church-ir-v2, нормований за правилом Web Audio
    (0,00125 / RMS · 44100 / частота), у відлуння — звук вище 180 Гц, частка HALL_AMOUNT 0,42; прямий звук — як є."""
    import soundfile as sf
    from scipy.signal import fftconvolve, butter, sosfilt, resample_poly
    if not _H:
        ir, sr = sf.read(f'{REPO}/public/soundfonts/nota-church-ir-v2.wav', dtype='float64')
        if ir.ndim == 1: ir = np.stack([ir, ir], 1)
        g = np.gcd(sr, 48000); ir = resample_poly(ir, 48000 // g, sr // g, axis=0)
        power = max(np.sqrt((ir ** 2).sum() / ir.size), 0.000125)
        _H.append((ir * 0.00125 / power * 44100 / 48000, butter(2, 180, 'highpass', fs=48000, output='sos')))
    ir, sos = _H[0]
    out = y.astype(np.float64).copy()
    for c in range(2):
        out[:, c] += 0.42 * fftconvolve(sosfilt(sos, y[:, c].astype(np.float64)), ir[:, c])[:len(y)]
    return out


jobs = []
for it in items:
    notes = [dict(n, d=min(n['d'], SEC - n['t'])) for n in it['notes'] if n['t'] < SEC - 0.5]
    for v, extra in variants.items():
        if os.path.exists(f'{OUT}/mp3/{it["name"]}__exp-{v}.mp3'): continue
        job = dict({'program': program, 'notes': notes, 'out': f'{OUT}/{it["name"]}__exp-{v}.f32'}, **extra)
        # «ідеальна виразність»: криві живого виконавця (oracle.py)
        if job.get('x', {}).get('oracle') is True:
            job['x'] = dict(job['x'], oracle=json.load(open(f'{DATA}/oracle/{it["name"]}.json')))
        jobs.append(job)
print(len(items), 'записів,', len(jobs), 'рендерів', flush=True)
if jobs:
    json.dump(jobs, open(f'{OUT}/jobs.json', 'w'))
    env = dict(os.environ, PATH=f'{HOME}/.local/bin:{HOME}/.local/node22/bin:' + os.environ['PATH'])
    r = subprocess.run(['node', 'tools/scan-ts/run.mjs', f'{REPO}/tools/sound/audit/play-notes.ts', f'{OUT}/jobs.json'],
                       cwd=REPO, env=env, capture_output=True, text=True)
    if r.returncode: print(r.stdout[-2000:], r.stderr[-3000:]); sys.exit(1)
    for j in jobs:
        f = j['out']
        if '--hall' in args:
            y = np.fromfile(f, dtype=np.float32).reshape(-1, 2)
            hall_stereo(y).astype(np.float32).tofile(f)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', f, '-c:a', 'libmp3lame',
                        '-b:a', '192k', f[:-4].replace(OUT + '/', OUT + '/mp3/') + '.mp3'], check=True)
        os.remove(f)
emb = f'{OUT}/emb.jsonl'
subprocess.run([sys.executable, '-I', f'{HERE}/ear.py', REFS, OUT, emb, '--sets', 'TRIOS,PHENICX,CSD,Aalto,MusicDelta',
                '--only', pat, '--win', WIN, '--noise', '-45'], check=True, capture_output=True)
# оцінка: різнилка без цієї п'єси й без рядків досліду
import collections
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
base = [json.loads(l) for l in open(f'{DATA}/v2n45-all.jsonl')]
rows = [json.loads(l) for l in open(emb)]
piece = lambda r: r['set'] + ':' + (r['name'].split('-')[1] if r['name'].startswith(('ph-', 'csd-', 'trios-', 'aalto-')) else r['name'])
res = collections.defaultdict(list)
real = collections.defaultdict(list)
for pc in sorted(set(piece(r) for r in rows)):
    tr = [r for r in base if piece(r) != pc]
    X = np.array([e for r in tr for e in r['emb']]); y = np.array([1 if r['cond'] == 'real' else 0 for r in tr for e in r['emb']])
    sc = StandardScaler().fit(X); clf = LogisticRegression(C=0.05, max_iter=3000, class_weight='balanced').fit(sc.transform(X), y)
    for r in rows:
        if piece(r) != pc: continue
        p = clf.predict_proba(sc.transform(np.array(r['emb'])))[:, 1]
        (real if r['cond'] == 'real' else res)[r['cond']].append((r['name'], list(p)))
print(f'\n{tag}: P(живе), середнє по вікнах; у дужках — скільки записів ближчі до живого, ніж base')
print(f'  живе: {np.mean([x for _, v in real["real"] for x in v]):.3f}')
baseline = {n: np.mean(v) for n, v in res.get('ours:exp-base', [])}
for c, lst in sorted(res.items(), key=lambda kv: -np.mean([x for _, v in kv[1] for x in v])):
    m = np.mean([x for _, v in lst for x in v])
    win = sum(1 for n, v in lst if n in baseline and np.mean(v) > baseline[n] + 1e-9)
    print(f'  {c.replace("ours:exp-", ""):28s} {m:.3f}  ({win}/{len(lst)})')
