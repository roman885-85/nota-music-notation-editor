# -*- coding: utf-8 -*-
"""Пакет живих щипкових (lib/nota/live/pluck.ts): струни справжніх виконань (guitar_stems.py), стиснені Opus, і таблиця їхніх
нот (README.md, «Гітара»).
   python -I guitar_pack.py <units.json> <вихід.nlp> [--grp 00] [--kbps 64] [--inst guitarsteel] [--stems тека] [--source "…"]
                            [--pure .75] [--keys 28-60] [--low 45] [--jobs 6] [--mono] [--dry]
   --grp — лише ці музиканти; --pure — найменша чистота ноти; --keys — межі клавіш (хибно розпізнані октави баса); --low — зріз нижче найнижчої струни, Гц; --mono — один голос (бас);
   --dry — лише таблиця, без звуку (для перевірки вибору ударів).
Запис не переробляється: лише зводиться до 48 кГц і стискається. У файлі — тільки ті пакети Opus, де звучить узята нота (і ROLL
перед нею, щоб розпаковувач розігнався); вони йдуть підряд, миті нот перераховано на такий згорнутий запис."""
import json, os, struct, subprocess, sys, tempfile
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
import numpy as np, soundfile as sf
FF = os.path.expanduser('~/.local/bin/ffmpeg'); SR, FRAME, ROLL = 48000, 960, 12      # ROLL — розгін розпаковувача: після 12 пакетів похибка −72 дБ (найгірше −59), після 8 — −47 (−35)
A = sys.argv[1:]; opt = lambda k, d=None: A[A.index(k) + 1] if k in A else d
STEMS = os.path.expanduser(opt('--stems', os.environ.get('PLUCK_WORK', '~/Documents/nota-omr/sound/live-build/pluck') + '/stems')); STRINGS = '--mono' not in A      # --mono — один голос (бас): струн не розрізняємо
KBPS = int(opt('--kbps', '64')); INST = opt('--inst', 'guitarsteel'); PURE = float(opt('--pure', '.75')); LOW = float(opt('--low', '45')); KEYS = [int(k) for k in opt('--keys', '0-127').split('-')]
SOURCE = opt('--source', 'GuitarSet (Q. Xi, R. Bittner, J. Pauwels, X. Ye, J. P. Bello, ISMIR 2018), CC BY 4.0, doi:10.5281/zenodo.3371780')
PRE, POST = .012 + .06, .03 + .04      # запас навколо ноти: щілина перед ударом, стики


def ogg_packets(data):
    out, cur, at = [], b'', 0
    while at < len(data):
        assert data[at:at + 4] == b'OggS'
        nseg = data[at + 26]; lace = data[at + 27:at + 27 + nseg]; at += 27 + nseg
        for n in lace:
            cur += data[at:at + n]; at += n
            if n < 255: out.append(cur); cur = b''
    return out


def encode(job):
    """Одна струна запису → потрібні пакети Opus підряд. Повертає (pre-skip, пакети, [(перший пакет, скільки, місце)])."""
    rec, ch, spans = job
    with tempfile.TemporaryDirectory() as tmp:
        x, sr = sf.read(f'{STEMS}/{rec}.wav', dtype='float32'); x = x[:, ch] if x.ndim > 1 else x
        f = tmp + '/a'
        subprocess.run([FF, '-v', 'error', '-y', '-f', 'f32le', '-ar', str(sr), '-ac', '1', '-i', '-', '-af', f'highpass=f={LOW}:poles=2,aresample=48000:resampler=soxr:precision=28', '-c:a', 'libopus', '-b:a', f'{KBPS}k', '-vbr', 'on',
                        '-application', 'audio', '-frame_duration', '20', '-f', 'ogg', f + '.opus'], input=x.tobytes(), check=True)
        P = ogg_packets(open(f + '.opus', 'rb').read())
    assert P[0][:8] == b'OpusHead' and P[1][:8] == b'OpusTags'
    pre = struct.unpack('<H', P[0][10:12])[0]; P = P[2:]; need = np.zeros(len(P) + 1, bool)
    for a, b in spans:
        need[max(0, int((a * SR + pre) // FRAME) - ROLL):max(0, int((b * SR + pre) // FRAME) + 1)] = True
    need[-1] = False; edge = np.flatnonzero(np.diff(np.concatenate([[False], need]).astype(int))); runs, out = [], []
    for a, b in zip(edge[::2], edge[1::2]): runs.append((int(a), int(b - a), len(out))); out += P[a:b]
    return pre, out, runs


def main():
    grp = set(opt('--grp').split(',')) if opt('--grp') else None; U = [u for u in json.load(open(A[0])) if (grp is None or u['grp'] in grp) and KEYS[0] <= u['p'] <= KEYS[1]]; by = defaultdict(list)
    for u in U: by[u['rec']].append(u)
    base, tune = {}, {}
    for r, L in by.items():
        base[r] = float(np.median([u['lev'] for u in L])); tune[r] = float(np.median([u['tune'] for u in L if u['pure'] > .9 and u['slide'] < 20] or [0]))
    cell = defaultdict(list)
    for u in U: cell[u['str'], min(u['n'], 6)].append(u['lev'] - base[u['rec']])
    typ = [[round(float(np.median(cell[s, n])), 1) if len(cell[s, n]) >= 20 else None for n in range(1, 7)] for s in range(6)]
    for row in typ:      # порожні клітинки — як сусідня
        last = next((v for v in row if v is not None), 0.)
        for i, v in enumerate(row): last = row[i] = v if v is not None else last
    good = [u for u in U if u['pure'] >= PURE]
    takes = {r: i for i, r in enumerate(sorted({u['rec'] for u in good}))}; per = defaultdict(list)
    for u in good: per[u['rec'], u['str']].append(u)
    keys = sorted(per); jobs = [(r, s, [(u['hit'] - u['g0'] - PRE, u['e'] + u['g1'] + POST) for u in per[r, s]]) for r, s in keys]
    if '--dry' in A: enc = [(312, [], [(0, 1 << 30, 0)])] * len(jobs)      # лише опис: для вибору ударів звук не потрібен
    else:
        with ProcessPoolExecutor(int(opt('--jobs', '6'))) as ex: enc = list(ex.map(encode, jobs, chunksize=4))
    recs, sizes, blobs, cols = [], [], [], defaultdict(list)
    for i, ((r, s), (pre, P, runs)) in enumerate(zip(keys, enc)):
        recs.append(dict(id=f'{r}/{s}', grp=per[r, s][0]['grp'], base=round(base[r], 2), tune=round(tune[r], 1), take=takes[r], pre=pre, n=len(P), len=len(P) * FRAME - pre))
        sizes.append(np.array([len(p) for p in P], '<u2')); blobs.append(b''.join(P))
        for u in sorted(per[r, s], key=lambda u: u['hit']):
            q = int((u['hit'] * SR + pre) // FRAME); a, n, at = next(x for x in runs if x[0] <= q < x[0] + x[1]); hit = u['hit'] - (a - at) * FRAME / SR
            for k, v in dict(rec=i, str=s, p=u['p'], hit=round(hit * 1000, 1), hold=round((u['hold'] - u['hit']) * 1000), e=round((u['e'] - u['hit']) * 1000), cut=int(u['cut']), g0=round(u['g0'] * 1000), g1=round(u['g1'] * 1000), lev=round(u['lev'] * 10),
                             tune=round(u['tune']), slide=round(min(u['slide'], 999)), pure=round(u['pure'] * 1000), jump=round(u['jump']), strum=takes[r] * 4096 + u['strum'], n=u['n'], off=round(u['off'] * 1000, 1), dir=u['dir']).items(): cols[k].append(v)
    # ноти одного удару — поруч, удари виконання — підряд
    order = sorted(range(len(cols['p'])), key=lambda i: (cols['strum'][i], cols['off'][i])); cols = {k: [v[i] for i in order] for k, v in cols.items()}
    grps = sorted({u['grp'] for u in good})
    head = dict(inst=INST, mode='pluck', strings=STRINGS, sr=SR, frame=FRAME, roll=ROLL, kbps=KBPS, low=LOW, lev0=0, base0=0, tune=round(float(np.median(list(tune.values()))), 1), typ=typ,
                grps={g: dict(tune=round(float(np.median([tune[r] for r in by if by[r][0]['grp'] == g])), 1), prior=0, source=SOURCE) for g in grps}, rooms=[], recs=recs, units=cols)
    J = json.dumps(head, ensure_ascii=False, separators=(',', ':')).encode(); T = b''.join(s.tobytes() for s in sizes)
    os.makedirs(os.path.dirname(os.path.abspath(A[1])), exist_ok=True)
    with open(A[1], 'wb') as f:
        f.write(b'NLP1' + struct.pack('<II', len(J), len(T)) + J + T)
        for b in blobs: f.write(b)
    mins = max(1e-9, sum(len(s) for s in sizes) * FRAME / SR / 60); mb = os.path.getsize(A[1]) / 1e6
    print(f'{INST}: {len(good)} нот із {len(U)}, ударів {len(set(cols["strum"]))}, виконань {len(takes)}, записів струн {len(recs)}, {mins:.1f} хв, {mb:.1f} МБ (опис {len(J) / 1e6:.2f} МБ, розміри {len(T) / 1e6:.2f} МБ), {sum(map(len, blobs)) * 8 / mins / 60000:.0f} кбіт/с; клавіші {min(cols["p"])}…{max(cols["p"])}')


if __name__ == '__main__': main()
