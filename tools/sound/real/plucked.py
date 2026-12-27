# -*- coding: utf-8 -*-
"""Щипкові й дзвінкі інструменти (26.12) зі справжніх записів, як вони є: нота звучить, скільки звучала. Без петель,
еквалайзера й вирівнювання; одна гучність на запис, строй — одне число на ноту.

  harp — концертна арфа (Concert Harp, VCSL, CC0): 23 ноти, дві сили щипка (у v2 — одна), повне згасання. У тихих
      записах, де струну приглушено чи шум кімнати ближчий за 38 дБ, грає гучний запис тієї самої ноти.

   python -I plucked.py <набір> <тека записів> <тека WAV> <розмітка.json> [--drop 45] [--max 12] [--level -20] [--quality 0.5]"""
import sys, os, re, json, glob, argparse, numpy as np
from concurrent.futures import ProcessPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from piano import one, smooth, N

SETS = {
    'harp': dict(glob='KSHarp_*.wav', rx=r'KSHarp_(?P<n>[A-G]#?)(?P<o>\d)_(?P<v>mf|f)\d\.wav$', oct=1, layers={'mf': 1, 'f': 2}, ref=2,
        name='Nota — арфа v3', credit='Concert Harp — Versilian Community Sample Library (VCSL), CC0 1.0', comment='two plucking strengths, full natural decay; recordings are not processed',
        skip={(38, 1), (41, 1), (31, 1)}, bank=0, program=46, title='Harp', map=[(0, 60, 1), (61, 127, 2)],
        # проти арфи v2 (перші 0,25 с ноти, level.ts --hold 0.25): найнижчі струни були тихіші на 5 дБ, верх — на 3–4,
        # середина — гучніша на 2–4
        balance=([24, 28, 31, 45, 75, 81, 96, 99, 103], [4, 4, 0, -2, -2, 0, 0, 3, 3]),
        # рука арфіста глушить струни, коли їм кінець: як у v2 — згасання 1,2 с у басі, 0,6 с угорі
        release=lambda k: float(np.interp(k, [28, 60, 101], [1.2, 0.9, 0.6]))),
}

if __name__ == '__main__':
    a = argparse.ArgumentParser(); a.add_argument('set', choices=SETS); a.add_argument('src'); a.add_argument('wav'); a.add_argument('out')
    a.add_argument('--drop', type=float, default=45); a.add_argument('--max', type=float, default=12); a.add_argument('--level', type=float, default=-20); a.add_argument('--quality', type=float, default=0.5)
    o = a.parse_args(); S = SETS[o.set]; os.makedirs(o.wav, exist_ok=True); jobs = []
    for f in sorted(glob.glob(glob.escape(o.src) + '/' + S['glob'])):
        m = re.match(S['rx'], os.path.basename(f))
        if not m: continue
        k, v = 12 * (int(m['o']) + S['oct']) + N[m['n']], S['layers'][m['v']]
        if (k, v) not in S['skip']: jobs.append((f, k, v, o.wav, o.drop, o.max))
    with ProcessPoolExecutor(4) as ex: R = list(ex.map(one, jobs, chunksize=2))
    by = {}
    for r in R: by.setdefault(r['key'], {})[r['v']] = r
    keys = sorted(by); near = lambda k, l: by[k][min(by[k], key=lambda v: abs(v - l))]
    ref = np.array([near(k, S['ref'])['raw'] for k in keys]); sm = smooth(ref); want = sm + 0.35 * (ref - sm); want -= np.median(want); want = np.where(want < 0, want * 0.5, want * 0.7)
    if S.get('balance'): want = want + np.interp(keys, *S['balance'])
    z = []
    for i, k in enumerate(keys):
        lo = 0 if i == 0 else (keys[i - 1] + k) // 2 + 1; hi = 127 if i == len(keys) - 1 else (k + keys[i + 1]) // 2
        for vlo, vhi, l in S['map']:
            r = near(k, l); z.append(dict(s=r['id'], lo=lo, hi=hi, vlo=vlo, vhi=vhi, db=round(o.level + want[i] - r['loud'], 1), release=round(S['release'](k), 2)))
    json.dump(dict(name=S['name'], quality=o.quality, dir=os.path.abspath(o.wav), credit=S['credit'], comment=S['comment'],
                   samples={r['id']: dict(file=r['file'], root=r['key'], tune=round(r['tune'] or 0, 1)) for r in R},
                   presets=[dict(bank=S['bank'], program=S['program'], name=S['title'], attack=0.001, release=0.9, zones=z)]), open(o.out, 'w'), ensure_ascii=False)
    print(f'{o.set}: {len(R)} записів, {sum(r["dur"] for r in R):.0f} с; тривалість:', ' '.join(f'{k}:{near(k, S["ref"])["dur"]:.0f}' for k in keys))
    d = [x['db'] for x in z]; print('приглушення зон', min(d), '…', max(d), '| строй', {k: round(near(k, 2)['tune'] or 0) for k in keys})
