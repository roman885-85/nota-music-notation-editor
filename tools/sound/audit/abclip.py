# -*- coding: utf-8 -*-
"""Пара для прослуховування: уривок живого запису, пауза, той самий уривок нашим інструментом (гучність зрівняна).

   python abclip.py <refs.json> <тека прогону> <вихідна тека> <ключ пари>... [--sec 14]

Ключ пари — як у results.jsonl («trios-schubert-violin__40»). Наш звук береться з <тека>/mp3 або <тека>/flac.
Кілька варіантів одним файлом — через «+»: «trios-schubert-violin__40+-40+5040» (живий, далі кожен варіант по черзі).
Записи наборів із некомерційною ліцензією (TRIOS, MDB, PHENICX) — лише для власного прослуховування.
"""
import sys, os, json, subprocess

args = [a for a in sys.argv[1:] if not a.startswith('--')]
sec = float(sys.argv[sys.argv.index('--sec') + 1]) if '--sec' in sys.argv else 14.0
if '--sec' in sys.argv: args.remove(sys.argv[sys.argv.index('--sec') + 1])
refs, run, out, keys = args[0], args[1], args[2], args[3:]
os.makedirs(out, exist_ok=True)
items = {i['name']: i for i in json.load(open(refs))}
for key in keys:
    name, vs = key.split('__')
    it = items[name]
    ours = []
    for v in vs.split('+'):
        f = next((f for f in (f'{run}/mp3/{name}__{v}.mp3', f'{run}/flac/{name}__{v}.flac') if os.path.exists(f)), None)
        if not f: print('немає звуку', name, v)
        else: ours.append(f)
    if not ours: continue
    t0 = max(0.0, it['notes'][0]['t'] - 0.5)
    dst = f"{out}/{key.replace('+', '_')}.mp3"
    srcs = [it['real']] + ours
    seg = lambda i: (f'[{i}:a]atrim=start={t0}:duration={sec},asetpts=N/SR/TB,'
                     f'aformat=sample_rates=48000:channel_layouts=stereo,loudnorm=I=-20:TP=-2[a{i}];')
    graph = ''.join(seg(i) for i in range(len(srcs)))
    chain = ''
    for i in range(len(srcs)):
        if i: graph += f'anullsrc=r=48000:cl=stereo,atrim=duration=0.8[s{i}];'; chain += f'[s{i}]'
        chain += f'[a{i}]'
    graph += f'{chain}concat=n={2 * len(srcs) - 1}:v=0:a=1,aresample=48000[o]'
    cmd = ['ffmpeg', '-v', 'error', '-y']
    for f in srcs: cmd += ['-i', f]
    subprocess.run(cmd + ['-filter_complex', graph, '-map', '[o]', '-c:a', 'libmp3lame', '-b:a', '160k', dst], check=True)
    print(dst)
