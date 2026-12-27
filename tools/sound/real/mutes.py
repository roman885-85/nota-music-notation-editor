# -*- coding: utf-8 -*-
"""Приглушення долонею й флажолети гітари — записи EG-IPT, як вони є (26.12): від щипка до кінця, без петлі, якою
sfz_to_sf2.mjs --ringcut «дотягував» ноту (власник: «никаких исскуственных ситнтезирований»). Приглушена нота звучить
0,25–0,3 с — стільки, скільки її тримав гітарист.

   python -I mutes.py <тека WAV: *-muted-s6-00.wav> <вид: muted|harmonics|ordinario> <тека виходу> [--pre 4]

--pre — скільки мс до щипка лишити. gain у notes.json — наскільки запис піднято (дБ): guitar_map.py з гучністю raw
повертає кожній ноті її записану гучність. Флажолет: ключ — висота, що ЗВУЧИТЬ (з .sfz набору). Вихід — WAV і notes.json, як у pedal.py."""
import sys, os, re, glob, json, numpy as np
from concurrent.futures import ProcessPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import read, loud, cents, write, SR
OPEN = {1: 64, 2: 59, 3: 55, 4: 50, 5: 45, 6: 40}


def keys_of(sfz):
    out = {}
    if os.path.exists(sfz):
        for l in open(sfz):
            m = re.search(r'sample=\S*?([^/\s]+\.wav).*?pitch_keycenter=(\d+)', l)
            if m: out[m[1]] = int(m[2])
    return out


def one(a):
    f, s, fr, key, kind, out, pre = a
    x = read(f); pk = np.abs(x).max()
    if pk < 1e-4: return None
    on = int(np.argmax(np.abs(x) > 0.05 * pk)); x = x[max(0, on - int(pre / 1000 * SR)):]
    # кінець: де звук стих остаточно (−60 дБ від найгучнішого) — далі тиша набору
    w = int(0.01 * SR); e = np.sqrt(np.convolve(x ** 2, np.ones(w) / w, 'same')); live = np.nonzero(e > e.max() * 1e-3)[0]
    x = x[:min(len(x), live[-1] + int(0.03 * SR))].copy()
    n = min(int(0.02 * SR), len(x) // 4); x[-n:] *= np.linspace(1, 0, n)
    g = 0.98 / np.abs(x).max(); x *= g
    c = cents(x, key, 0.02, 0.3 if kind == 'muted' else 1.5)
    write(f'{out}/{kind[0]}{s}-{fr:02d}.wav', x)
    return dict(id=f'{kind[0]}{s}-{fr:02d}', file=f'{kind[0]}{s}-{fr:02d}.wav', s=s, f=fr, key=key, tune=None if c is None else round(c, 1),
                loud=round(loud(x, 0, 0.25 if kind == 'muted' else 1.6), 2), dur=round(len(x) / SR, 2),
                gain=round(float(20 * np.log10(g)), 2))  # наскільки запис піднято до повної шкали: гітарист грав ноти не однаково


if __name__ == '__main__':
    src, kind, out = sys.argv[1:4]; pre = float(sys.argv[sys.argv.index('--pre') + 1]) if '--pre' in sys.argv else 4
    jobs = []
    for f in sorted(glob.glob(f'{src}/*-{kind}-s?-*.wav')):
        m = re.search(r'(.*)-s(\d)-(\d+)\.wav$', os.path.basename(f)); s, fr = int(m[2]), int(m[3])
        k = keys_of(f'{src}/../{m[1]}-s{s}.sfz').get(os.path.basename(f), OPEN[s] + fr)
        jobs.append((f, s, fr, k, kind, out, pre))
    with ProcessPoolExecutor(6) as ex: notes = [n for n in ex.map(one, jobs) if n]
    json.dump(notes, open(f'{out}/notes-{kind}.json', 'w'), ensure_ascii=False)
    t = np.array([n['tune'] if n['tune'] is not None else np.nan for n in notes]); d = np.array([n['dur'] for n in notes]); l = np.array([n['loud'] for n in notes])
    print(f'{src} {kind}: нот {len(notes)}, тривалість {d.min():.2f}…{d.max():.2f} с (медіана {np.median(d):.2f}), строй: медіана {np.nanmedian(t):.0f}, 90% у межах {np.nanpercentile(abs(t), 90):.0f} центів; гучність {l.min():.0f}…{l.max():.0f}')
