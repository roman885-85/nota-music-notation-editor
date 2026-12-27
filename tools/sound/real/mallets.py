# -*- coding: utf-8 -*-
"""Дзвіночки, вібрафон, дзвони (27.12) зі справжніх записів, як вони є: кожна клавіша — свій запис, удар тане сам. Без
петель, еквалайзера й вирівнювання всередині ноти; одна гучність на запис, строй — одне число на ноту.

  glock — дзвіночки (University of Iowa MIS, «Bells», пластикові палички): 41 пластина (до другої … мі п'ятої октави,
      MIDI 72–112), дві сили удару (mf, ff). Досі — 6 пластин VCSL, одна сила, обрізано на 2,5 с.
  vibes — вібрафон (Iowa MIS, «Vibraphone», педаль натиснуто, мотор вимкнено): 42 пластини (48–89), дві сили (mf, ff); і смичком —
      кожна пластина своя (банк 3). Досі — 11 пластин VCSL, дві сили, обрізано на 4–6 с, смичком — 6 пластин.
  bells — дзвони (Tubular Bells 2, VCSL, CC0): 11 труб із 18 (60–77), дві сили. Досі — 4 труби, одна сила, 6 с.

Записи Айови — гами: удар за ударом, доки пластина дотане. Удар знаходимо за підйомом рівня, клавішу — за найсильнішим
обертоном (у цих пластин це основний тон). Під записами — інфразвук кімнати (0–30 Гц, −54 дБ: не чути, але гучність за
ним не поміряти й запас рівня він з'їдає) — його зрізано (60 Гц, 6-й порядок); сам шум запису — −99 дБ.

Третю, найтихішу силу (pp) не взято: її записано на 55–78 дБ нижче повного рівня — шум запису лише на 20–45 дБ нижчий за
ноту й шипів би разом із нею. Тихі ноти грає запис mf (удар м'який, −30…−44 дБ), тихіше.

Стереопара стоїть упритул, тож у верхніх (майже чистих) тонів різниця між мікрофонами — до 16 дБ, і мелодія стрибала б
між колонками: різницю рівнів каналів зведено до ±1,5 дБ (одне число на канал запису).

   python -I mallets.py <набір> <тека записів> <тека WAV> <розмітка.json> [--drop 45] [--level -20] [--quality 0.45]"""
import sys, os, re, json, glob, argparse, numpy as np, soundfile as sf
from concurrent.futures import ProcessPoolExecutor
from scipy.signal import butter, sosfilt, resample_poly
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import kweight, cents, write
from piano import smooth
FLAT = {'C': 0, 'Db': 1, 'D': 2, 'Eb': 3, 'E': 4, 'F': 5, 'Gb': 6, 'G': 7, 'Ab': 8, 'A': 9, 'Bb': 10, 'B': 11}

# cap — найдовше, с. balance — поправка гучності по клавішах, щоб інструмент
# у партитурі лишився таким самим гучним, як був (tools/sound/live/level.ts проти v1, перші 0,5–1 с ноти).
SETS = {
    'glock': dict(glob='bells.plastic.*.aif', rx=r'plastic\.(?P<v>mf|ff)\.', layers={'mf': 2, 'ff': 3}, ref=2, cap=8,
        name='Nota — дзвіночки v2', credit='Bells (plastic mallets) — University of Iowa Electronic Music Studios, Musical Instrument Samples; may be used for any projects, without restrictions',
        comment='every bar, two dynamics, full natural decay; recordings are not processed (infrasound of the room removed)',
        presets=[dict(bank=0, program=9, title='Glockenspiel', map=[(0, 88, 2), (89, 127, 3)], release=0.8)],
        balance={'0:9': ([72, 79, 84, 88, 92, 97, 100, 104, 108, 112], [-2, -2, 0.5, 0.5, -3.5, -4, -2.5, -7, -8, -8])}),
    'vibes': dict(glob='Vibraphone.*.aif', rx=r'Vibraphone\.(?P<v>sustain\.mf|sustain\.ff|bow)\.', layers={'sustain.mf': 2, 'sustain.ff': 3, 'bow': 9}, ref=2, cap=10,
        name='Nota — вібрафон v2', credit='Vibraphone — University of Iowa Electronic Music Studios, Musical Instrument Samples; may be used for any projects, without restrictions',
        comment='every bar, two dynamics and bowed, full natural decay; recordings are not processed (infrasound of the room removed)',
        presets=[dict(bank=0, program=11, title='Vibraphone', map=[(0, 88, 2), (89, 127, 3)], release=0.6),
                 dict(bank=3, program=11, title='Vibraphone bowed', map=[(0, 127, 9)], release=0.8)],
        balance={'0:11': ([48, 53, 56, 62, 65, 71, 77, 80, 84, 89], [2, 2, 0, 1, 3.5, 4, 3, 6.5, 8, 8.5]), '3:11': ([53, 59, 62, 68, 71, 77, 80, 89], [-5, -4, 0, 0.5, 4, 3, -3, 0])}),
    'bells': dict(glob='TB_hit_*.wav', rx=r'TB_hit_(?P<n>[A-G]#?)(?P<o>\d)_v(?P<v>[24])_\d\.wav$', layers={'2': 1, '4': 2}, ref=2, cap=16,
        name='Nota — дзвони v2', credit='Tubular Bells 2 — Versilian Community Sample Library (VCSL), CC0 1.0',
        comment='11 tubes, two dynamics, full natural decay; recordings are not processed',
        presets=[dict(bank=0, program=14, title='Tubular Bells', map=[(0, 68, 1), (69, 127, 2)], release=1.5)], balance={'0:14': ([60, 77], [2, 2])}),
}


def strike(x, sr, key):
    """Висота дзвона — не найнижчий обертон, а «ударний тон»: октавою нижче четвертого обертону труби (він і
    найгучніший). Центи від ноти key."""
    seg = x[int(.05 * sr):int(3 * sr)]; n = 1 << 19; S = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), n)); f = 880 * 2 ** ((key - 69) / 12)
    a, b = int(f * 2 ** (-.6 / 12) * n / sr), int(f * 2 ** (.6 / 12) * n / sr); i = a + int(S[a:b].argmax())
    return float(1200 * np.log2(i * sr / n / f))


def cut(a):
    """Один запис: зріз інфразвуку, початок за 4 мс до удару (смичком — за 30 дБ до піка), кінець — де нота стихла."""
    f, t0, t1, key, v, out, drop, cap, name, bowed, tube = a
    i = sf.info(f); sr = i.samplerate; pre = min(t0, 0.5)
    x, _ = sf.read(f, start=int((t0 - pre) * sr), stop=int(t1 * sr) if t1 else None, dtype='float64', always_2d=True)
    x = sosfilt(butter(6, 60, 'high', fs=sr, output='sos'), x, axis=0)
    y = kweight(resample_poly(x, 160, 147, axis=0) if sr == 44100 else x); e = (y ** 2).sum(1); w = 2400; c = np.concatenate([[0], np.cumsum(e)])
    L = 10 * np.log10((c[w::w] - c[:-w:w][:len(c[w::w])]) / w + 1e-14); p0 = int(pre / .05); ip = p0 + int(L[max(0, p0 - 1):p0 + (90 if bowed else 10)].argmax())
    on = int(pre * sr) if tube or bowed else int(pre * sr) - int(.03 * sr)
    if not bowed:
        s = np.abs(x[max(0, on):int((pre + .25) * sr)]).max(1); on = max(0, on) + int(np.argmax(s > .05 * s.max()))
    else: on = max(0, next(q for q in range(max(0, p0 - 6), ip + 1) if L[q] > L[ip] - 34)) * int(.05 * sr)
    end = next((q for q in range(ip, len(L)) if L[q] < L[ip] - drop), len(L)) * .05
    end = min(max(int(end * sr), on + int(.6 * sr)), len(x), on + int(cap * sr)); a0 = max(0, on - int(.004 * sr)); s = x[a0:end].copy()
    n = min(int(1.2 * sr), len(s) // 4); s[-n:] *= (np.cos(np.linspace(0, np.pi, n)) * .5 + .5)[:, None]
    if s.shape[1] == 2:  # канали — до ±1,5 дБ
        q = 10 * np.log10((s[:sr] ** 2).mean(0) + 1e-14); d = q[1] - q[0]; g = (np.clip(d, -1.5, 1.5) - d) / 2; s *= 10 ** (np.array([-g, g]) / 20)
    yy = kweight(resample_poly(s, 160, 147, axis=0) if sr == 44100 else s); ld = 10 * np.log10((yy[:48000] ** 2).sum(1).mean() + 1e-14)
    # яскравість удару: верхи (понад 1,5 основного тону) відносно основного тону, перші 0,3 с, дБ
    N = 1 << 16; q = s.mean(1)[:int(.3 * sr)]; P = np.abs(np.fft.rfft(q * np.hanning(2 * len(q))[len(q):], N)) ** 2; fr = np.fft.rfftfreq(N, 1 / sr); f0 = 440 * 2 ** ((key - 69) / 12)
    br = 10 * np.log10(P[fr > 1.5 * f0].sum() / P[(fr > .8 * f0) & (fr < 1.25 * f0)].sum())
    pk = float(np.abs(s).max()); s *= .98 / pk; write(f'{out}/{name}.wav', s.astype(np.float32), sr)
    if tube: t = strike(x[on:].mean(1), sr, key)
    else: t = cents(yy.mean(1), key, harm=(1,))
    return dict(id=name, file=name + '.wav', key=key, v=v, loud=ld + 20 * np.log10(.98 / pk), raw=ld, dur=len(s) / sr, tune=t, bright=float(br))


def scale(f):
    """Удари гами Айови: [(секунда, клавіша, найгучніше)]. Кожна клавіша названого діапазону — один удар."""
    a = re.search(r'\.([A-G]b?)(\d)([A-G]b?)(\d)\.aif', os.path.basename(f)); lo = 12 * (int(a[2]) + 1) + FLAT[a[1]]; hi = 12 * (int(a[4]) + 1) + FLAT[a[3]]
    x, sr = sf.read(f, dtype='float64', always_2d=True); bowed = '.bow.' in f; m = sosfilt(butter(6, 60, 'high', fs=sr, output='sos'), x, axis=0).mean(1); h = int(.005 * sr); n = len(m) // h
    E = 20 * np.log10(np.sqrt((m[:n * h].reshape(n, h) ** 2).mean(1)) + 1e-7); on = []
    if bowed:
        i = 0; w = np.lib.stride_tricks.sliding_window_view(np.pad(E, (0, 99), constant_values=-140), 100).max(1)
        while i < n:
            if E[i] > -72:
                j = i
                while j < n and w[j] > -72: j += 1
                if (j - i) * h / sr > 5: on.append((i, j))  # коротші — невдалі спроби, після них нота зіграна ще раз
                i = j
            i += 1
    else:
        for i in range(n - 20):
            bg = E[max(0, i - 22):max(1, i - 1)].max() if i > 1 else -140
            if E[i:i + 3].max() > bg + 9 and E[i:i + 20].max() > -88:
                # два підйоми ближче ніж за секунду — шурхіт перед ударом чи відскок: удар — гучніший із них
                if on and (i - on[-1][0]) * h / sr < 1:
                    if E[i:i + 20].max() > E[on[-1][0]:on[-1][0] + 20].max() + 6: on[-1] = (i, None)
                else: on.append((i, None))
        on = [(i, on[q + 1][0] if q + 1 < len(on) else n) for q, (i, _) in enumerate(on)]
    best = {}
    for i, j in on:
        k = i + int(E[i:j].argmax()) if bowed else i + int(.1 * sr / h); s = m[k * h:min(j * h, k * h + int(1.5 * sr))]
        if len(s) < sr // 4: continue
        N = 1 << 18; S = np.abs(np.fft.rfft(s * np.hanning(len(s)), N)); q = int(100 * N / sr); q += int(S[q:].argmax()); key = 69 + 12 * np.log2(q * sr / N / 440); kk = int(round(key)); pk = E[i:min(j, i + 400)].max()
        if abs(key - kk) < .45 and lo <= kk <= hi and (kk not in best or pk > best[kk][2]): best[kk] = (i * h / sr, j * h / sr, pk)
    return f, bowed, [(k, *best[k]) for k in sorted(best)], [k for k in range(lo, hi + 1) if k not in best]


if __name__ == '__main__':
    a = argparse.ArgumentParser(); a.add_argument('set', choices=SETS); a.add_argument('src'); a.add_argument('wav'); a.add_argument('out')
    a.add_argument('--drop', type=float, default=45); a.add_argument('--level', type=float, default=-20); a.add_argument('--quality', type=float, default=.35); a.add_argument('--balance', default='')
    o = a.parse_args(); S = SETS[o.set]; os.makedirs(o.wav, exist_ok=True); jobs = []; files = sorted(glob.glob(glob.escape(o.src) + '/' + S['glob']))
    files = [f for f in files if re.search(S['rx'], os.path.basename(f))]
    if o.set == 'bells':
        N = {**FLAT, 'C#': 1, 'D#': 3, 'F#': 6, 'G#': 8, 'A#': 10}
        for f in files:
            m = re.search(S['rx'], os.path.basename(f)); k = 12 * (int(m['o']) + 1) + N[m['n']]; v = S['layers'][m['v']]
            jobs.append((f, 0.0, None, k, v, o.wav, o.drop, S['cap'], f'b{k}v{v}', False, True))
    else:
        with ProcessPoolExecutor(6) as ex:
            for f, bowed, hits, miss in ex.map(scale, files):
                v = S['layers'][re.search(S['rx'], os.path.basename(f))['v']]
                if miss: print(f'  {os.path.basename(f)}: немає клавіш {miss}')
                for k, t0, t1, pk in hits: jobs.append((f, t0, t1 - (.02 if bowed else .12), k, v, o.wav, o.drop, S['cap'], f'm{k}v{v}', bowed, False))
    with ProcessPoolExecutor(6) as ex: R = list(ex.map(cut, jobs, chunksize=3))
    by = {}
    for r in R: by.setdefault(r['key'], {})[r['v']] = r
    pres = []; bal = json.loads(o.balance) if o.balance else S.get('balance', {})
    for P in S['presets']:
        want_v = sorted({l for _, _, l in P['map']}); ref_v = S['ref'] if S['ref'] in want_v else want_v[0]
        keys = sorted(k for k in by if any(l in by[k] for l in want_v)); near = lambda k, l: by[k][min((v for v in by[k] if v in want_v), key=lambda v: (abs(v - l), -v))]
        ref = np.array([near(k, ref_v)['raw'] for k in keys]); sm = smooth(ref); want = sm + .35 * (ref - sm); want -= np.median(want); want = np.where(want < 0, want * .5, want * .7)
        b = bal.get(f"{P['bank']}:{P['program']}")
        if b: want = want + np.interp(keys, *b)
        # Удар у різні місця пластини — різна яскравість (до 20 дБ між сусідніми клавішами). У живій грі це мінливість від
        # удару до удару, а в банку та сама клавіша дзвякала б щоразу. Клавіша, що випадає із сусідів, бере запис сусідньої
        # пластини (±1 півтон), коли той ближчий до загального ходу хоч на 4 дБ.
        take = {}
        for l in want_v:
            br = {k: near(k, l)['bright'] for k in keys}
            for i, k in enumerate(keys):
                mid = np.median([br[q] for q in keys[max(0, i - 3):i + 4]]); c = [k] if P['program'] == 14 else [q for q in (k, k - 1, k + 1) if q in br]
                take[(k, l)] = near(min(c, key=lambda q: abs(br[q] - mid) + (4 if q != k else 0)), l)
        z = []
        for i, k in enumerate(keys):
            lo = 0 if i == 0 else (keys[i - 1] + k) // 2 + 1; hi = 127 if i == len(keys) - 1 else (k + keys[i + 1]) // 2
            for vlo, vhi, l in P['map']:
                r = take[(k, l)]; z.append(dict(s=r['id'], lo=lo, hi=hi, vlo=vlo, vhi=vhi, db=round(o.level + want[i] - r['loud'], 1)))
        pres.append(dict(bank=P['bank'], program=P['program'], name=P['title'], attack=0.001, release=P['release'], zones=z))
        for l in want_v: print(f"  {P['title']} сила {l}: сусідній запис у", ' '.join(str(k) for k in keys if take[(k, l)]['key'] != k) or '—', '| яскравість', ' '.join(f"{k}:{take[(k, l)]['bright']:+.0f}" for k in keys))
        d = [x['db'] for x in z]; print(f"{P['title']}: клавіш {len(keys)} ({keys[0]}–{keys[-1]}), зон {len(z)}, приглушення {min(d)} … {max(d)}; довжини", ' '.join(f"{k}:{near(k, ref_v)['dur']:.0f}" for k in keys[::4]))
    json.dump(dict(name=S['name'], quality=o.quality, dir=os.path.abspath(o.wav), credit=S['credit'], comment=S['comment'],
                   samples={r['id']: dict(file=r['file'], root=r['key'], tune=round(r['tune'] or 0, 1)) for r in R}, presets=pres), open(o.out, 'w'), ensure_ascii=False)
    print(f'{o.set}: {len(R)} записів, {sum(r["dur"] for r in R):.0f} с | строй (центи):', ' '.join(f"{k}:{near(k, S['ref'])['tune'] or 0:+.0f}" for k in sorted(by)[::3]) if o.set != 'vibes' else ' '.join(f"{k}:{by[k][2]['tune'] or 0:+.0f}" for k in sorted(by)[::3] if 2 in by[k]))
