# -*- coding: utf-8 -*-
"""Роялі й піаніно (26.12) зі справжніх записів, як вони є: нота звучить, скільки звучала струна (у v2 — 6 с на всіх
клавішах: бас, що дзвенить 18–20 с, обривався при −20 дБ). Звук не змінюється нічим: ні еквалайзера, ні петель, ні
вирівнювання всередині ноти; гучність — одне число на запис.

  salamander — рояль Yamaha C5 (Salamander Grand Piano V3, Alexander Holm, CC BY 3.0; FLAC 48 кГц / 24 біти, FreePats):
      30 нот через малу терцію, 9 із 16 записаних сил удару (у v2 — 5). Програма 0 — рояль: на силах, якими грає Nota
      (pp, p, mp, f, ff), — ті самі записи, що у v2 (тембр, до якого слухач звик), між mp і f — ще два проміжні шари
      (у v2 «звичайна» сила й mf грали записом mp, а до f тембр стрибав). 1 — «світле фортепіано»: ті самі ноти,
      вдарені на відтінок сильніше (pp — записом p, p — записом mp, mp — записом f…), з тією ж гучністю: верхів більше
      на 3–8 дБ, і яскравість справжня, від молоточка (у v2 — еквалайзер +5 дБ). На f і ff у середині клавіатури
      різниці з роялем майже немає — сильніших записів не існує;
  knight — піаніно Knight (VCSL, CC0): 45 нот — кожен другий півтон, дві сили удару (тиха — p і слабше, гучна — від
      mp: між записами 5–11 дБ гучності й 12–17 дБ верхів, тож межа — нижче звичайних сил); програма 2000 (банк 2);
  kawai — рояль Kawai (VCSL, CC0): 38 нот, три сили удару (четверта, найтихіша, губиться в шумі), межі шарів — як у
      v2 (57|58, 99|100: запис середньої сили зіграно майже f, тихий — pp); 3000 (банк 3).

   python -I piano.py <набір> <тека набору> <тека WAV> <розмітка.json> [--drop 45] [--max 18] [--level -20] [--quality 0.5]

Строй — як у живого інструмента (розтягнутий: верх вищий, низ нижчий): набір Salamander пропонує виправити кожну ноту
до рівного 440 (до −38 центів угорі), але тоді верх звучав би нижче за власні обертони рояля. Увесь інструмент лише
зсунуто так, щоб його середина стояла на 440; нота, що вибивається із сусідів більше ніж на 8 центів, — підстроєна."""
import sys, os, re, json, glob, argparse, numpy as np, soundfile as sf
from concurrent.futures import ProcessPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import kweight, cents, write
N = {'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11}
# Сила удару в Nota: pp 33, p 48, mp 64, звичайна 72, mf 80, f 96, ff 112 (±3 «людського» розкиду) — межі шарів між ними.
SETS = {
    'salamander': dict(glob='samples/*v*.flac', rx=r'(?P<n>[A-G]#?)(?P<o>\d)v(?P<v>\d+)\.flac$', oct=1, ref=10, name='Nota — рояль v3',
        credit='Salamander Grand Piano V3 (Yamaha C5) — Alexander Holm, CC BY 3.0 (creativecommons.org/licenses/by/3.0); FLAC edition by FreePats',
        comment='9 of 16 recorded velocity layers, full natural decay; recordings are not processed',
        balance=([24, 44, 59, 79, 84, 89, 94, 99, 108], [-1.5, -1, -0.5, 0, 2.5, 4.5, 5, 7.5, 10]), even=0.5,
        presets=[(0, 0, 'Grand Piano', [(0, 36, 2), (37, 43, 4), (44, 55, 6), (56, 68, 9), (69, 76, 10), (77, 87, 11), (88, 103, 13), (104, 118, 14), (119, 127, 16)]),
                 (0, 1, 'Bright Piano', [(0, 36, 4), (37, 43, 6), (44, 55, 9), (56, 76, 13), (77, 87, 14), (88, 127, 16)])]),
    'knight': dict(glob='*.wav', rx=r'Player_vl(?P<v>\d)_rr\d_(?P<n>[A-G]#?)(?P<o>-?\d)\.wav$', oct=2, ref=2, name='Nota — піаніно Knight v3',
        credit='Upright Piano, Knight — Versilian Community Sample Library (VCSL), CC0 1.0', comment='full natural decay; recordings are not processed',
        # після «тихіше лише наполовину»: верх піаніно в записі слабший за рояль ще на 3–6 дБ (перші 0,25 с ноти,
        # level.ts --hold 0.25), середина — гучніша на 1–3 дБ
        balance=([24, 40, 44, 68, 76, 80, 84, 88, 96, 108], [1, 0, -1.5, -1.5, 0, 1, 2, 4, 5, 5]), even=0.35,
        presets=[(2, 0, 'Upright Piano', [(0, 57, 1), (58, 127, 2)])]),
    'kawai': dict(glob='*.wav', rx=r'GPiano_sus_(?P<n>[A-G]#?)(?P<o>-?\d)_v(?P<v>\d)_rr\d_Player\.wav$', oct=2, ref=3, name='Nota — рояль Kawai v3',
        credit='Grand Piano, Kawai — Versilian Community Sample Library (VCSL), CC0 1.0', comment='full natural decay; recordings are not processed',
        balance=([24, 100, 104, 108], [0, 0, 3, 3]), even=0.35, presets=[(3, 0, 'Kawai Grand', [(0, 57, 2), (58, 99, 3), (100, 127, 4)])]),
}


def damper(key):
    """Скільки струна звучить після відпускання клавіші: заміри 12.12 (sftools/piano_release.mjs) — бас під демпфером
    гасне довше, від фа-дієз третьої октави демпферів немає зовсім."""
    if key >= 95: return 4.0
    if key >= 89: return 3.0
    return 0.5 if key >= 60 else float(np.exp(np.log(0.5) * (key - 21) / 39))


def one(a):
    f, key, v, out, drop, cap = a
    x, sr = sf.read(f, dtype='float32', always_2d=True)
    if sr == 48000: y = kweight(x.astype(np.float64)); ysr = sr
    else:
        from scipy.signal import resample_poly
        y = kweight(resample_poly(x.astype(np.float64), 160, 147, axis=0)); ysr = 48000
    e = (y ** 2).sum(1); w = int(0.05 * ysr)
    c = np.concatenate([[0], np.cumsum(e)]); L = 10 * np.log10((c[w::w] - c[:-w:w][:len(c[w::w])]) / w + 1e-14)
    ip = int(L.argmax()); on = int(np.argmax(np.abs(x).max(1) > 0.02 * np.abs(x).max()))
    end = next((i for i in range(ip, len(L)) if L[i] < L[ip] - drop), len(L)) * 0.05
    end = min(max(int(end * sr), on + int(1.5 * sr)), len(x), on + int(cap * sr))
    a0 = max(0, on - int(0.004 * sr))  # 4 мс до удару: решта — тиша й шум запису, нота запізнювалась би
    s = x[a0:end].copy()
    n = min(int(1.2 * sr), len(s) // 4); s[-n:] *= (np.cos(np.linspace(0, np.pi, n)) * 0.5 + 0.5)[:, None].astype(np.float32)
    yo = int(on / sr * ysr); ld = 10 * np.log10(e[yo:yo + ysr].mean() + 1e-14); pk = float(np.abs(s).max()); s *= 0.98 / pk
    name = f'{key:03d}-{v:02d}.wav'; write(f'{out}/{name}', s, sr)
    t = cents(y.mean(1)[yo:], key)
    return dict(id=f'p{key}v{v}', file=name, key=key, v=v, loud=ld + 20 * np.log10(0.98 / pk), raw=ld, dur=len(s) / sr, tune=t)


def smooth(v, n=5):
    p = np.pad(np.asarray(v, float), n // 2, mode='edge'); m = np.array([np.median(p[i:i + n]) for i in range(len(v))])
    return np.convolve(np.pad(m, 1, mode='edge'), [0.25, 0.5, 0.25], 'valid')


if __name__ == '__main__':
    a = argparse.ArgumentParser(); a.add_argument('set', choices=SETS); a.add_argument('src'); a.add_argument('wav'); a.add_argument('out')
    a.add_argument('--drop', type=float, default=45); a.add_argument('--max', type=float, default=18); a.add_argument('--level', type=float, default=-20); a.add_argument('--quality', type=float, default=0.5)
    o = a.parse_args(); S = SETS[o.set]; os.makedirs(o.wav, exist_ok=True)
    layers = {l for p in S['presets'] for _, _, l in p[3]}; jobs = []
    for f in sorted(glob.glob(glob.escape(o.src) + '/' + S['glob'])):
        m = re.match(S['rx'], os.path.basename(f))
        if m and int(m['v']) in layers: jobs.append((f, 12 * (int(m['o']) + S['oct']) + N[m['n']], int(m['v']), o.wav, o.drop, o.max))
    with ProcessPoolExecutor(6) as ex: R = list(ex.map(one, jobs, chunksize=4))
    by = {}
    for r in R: by.setdefault(r['key'], {})[r['v']] = r
    keys = sorted(by); near = lambda k, l: by[k][min(by[k], key=lambda v: abs(v - l))]
    # гучність ноти: хід за клавішами — згладжений хід самого інструмента (головний шар), частка власних відхилень лишається
    ref = np.array([near(k, S['ref'])['raw'] for k in keys]); sm = smooth(ref); want = sm + S['even'] * (ref - sm); want -= np.median(want)
    # баланс регістрів — як у v2, до якого слухач звик (у записі з мікрофонами над басом верх на 3–11 дБ тихіший)
    # VCSL: верх і низ у записі тихіші за середину — лишається половина цієї різниці (див. level.ts)
    if o.set != 'salamander': want = np.where(want < 0, want * 0.5, want)
    if S['balance']: want = want + np.interp(keys, *S['balance'])
    # строй: середина (до — ля другої октави) — на 440; окрема нота, що вибивається із сусідів, — до них
    tn = np.array([near(k, S['ref'])['tune'] if near(k, S['ref'])['tune'] is not None else 0 for k in keys]); ts = smooth(tn)
    mid = float(np.median([t for k, t in zip(keys, tn) if 48 <= k <= 81]))
    fix = {k: mid + ((t - s) if abs(t - s) > 8 and 28 <= k <= 100 else 0) for k, t, s in zip(keys, tn, ts)}
    pre = []
    for bank, prog, name, vmap in S['presets']:
        z = []
        for i, k in enumerate(keys):
            lo = 0 if i == 0 else (keys[i - 1] + k) // 2 + 1; hi = 127 if i == len(keys) - 1 else (k + keys[i + 1]) // 2
            for vlo, vhi, l in vmap:
                r = near(k, l)
                # шари різняться гучністю й самі (3–4 дБ між сусідніми): криву сили дає синтезатор, тож записи зведено
                z.append(dict(s=r['id'], lo=lo, hi=hi, vlo=vlo, vhi=vhi, db=round(o.level + want[i] - r['loud'], 1), release=round(damper(k), 2)))
        pre.append(dict(bank=bank, program=prog, name=name, attack=0.001, release=0.5, zones=z))
    json.dump(dict(name=S['name'], quality=o.quality, dir=os.path.abspath(o.wav), credit=S['credit'], comment=S['comment'],
                   samples={r['id']: dict(file=r['file'], root=r['key'], tune=round(fix[r['key']], 1)) for r in R}, presets=pre), open(o.out, 'w'), ensure_ascii=False)
    print(f'{o.set}: {len(R)} записів, {sum(r["dur"] for r in R):.0f} с; тривалість за клавішами:', ' '.join(f'{k}:{near(k, S["ref"])["dur"]:.0f}' for k in keys))
    dbs = [z['db'] for z in pre[0]['zones']]; print(f'строй середини {mid:+.1f} центів; підстроєно окремо:', {k: round(v - mid) for k, v in fix.items() if abs(v - mid) > 0.1}, '| приглушення зон', min(dbs), '…', max(dbs))
