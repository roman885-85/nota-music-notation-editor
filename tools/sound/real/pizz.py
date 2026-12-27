# -*- coding: utf-8 -*-
"""Піцикато смичкових (27.12) зі справжніх записів, як вони є: кожна нота — своїм записом, у три сили щипка (pp, mf, ff),
струна тане сама. Без петель, еквалайзера й вирівнювання всередині ноти; одна гучність і одна поправка строю на запис.

University of Iowa MIS, смичкові 2012 року (стерео, ноти однією силою по струні, між ними — доки струна стихне):
  bass    — контрабас: 24–66 (до контроктави … фа-дієз першої; струна до — з подовженням);
  cello   — віолончель 36–82, viola — альт 48–93, violin — скрипка 55–100.
Досі: контрабас — 14 нот VSCO 2 на всю клавіатуру, верхня половина — однією силою; решта — по 12–13 нот VSCO 2.

Струну для ноти беремо ту, на якій її грають у першій позиції (STRINGS), — тембр струн різний, і гама, зіграна то на одній,
то на іншій, звучала б строкато. Коли там запису немає — сусідня струна.
Під записами — гул кімнати нижче найнижчої ноти: зрізано (0,6 основного тону найнижчої струни, 6-й порядок).

   python -I pizz.py <набір> <тека записів> <тека WAV> <розмітка.json> [--drop 50] [--quality 0.35]"""
import sys, os, re, json, argparse, numpy as np, soundfile as sf
from concurrent.futures import ProcessPoolExecutor
from scipy.signal import butter, sosfilt, sosfiltfilt, resample_poly
H = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [H, os.path.join(H, '..', 'iowa')]
from common import kweight, write
from piano import smooth
from slice import parse, yin
LAYER = {'pp': 1, 'mf': 2, 'ff': 3}
SETS = {
    # level — гучність (дБ), щоб піцикато лишилось таким самим гучним, як було (tools/sound/live/level.ts проти попереднього);
    # strings — (струна, з якої клавіші вона грає); rate — справжня частота, коли в заголовку інша (альт записано 96 кГц);
    # skip — записи, де озвалися одразу дві рівні за силою висоти
    'bass': dict(title='Double bass pizz', prog=(0, 32), strings=(('C', 24), ('E', 28), ('A', 33), ('D', 38), ('G', 43)), lo=24, hi=66, cap=7, release=0.5, level=-17.1),
    'cello': dict(title='Cello pizz', prog=(22, 42), strings=(('C', 36), ('G', 43), ('D', 50), ('A', 57)), lo=36, hi=82, cap=6, release=0.4, level=-24.1),
    'viola': dict(title='Viola pizz', prog=(22, 41), strings=(('C', 48), ('G', 55), ('D', 62), ('A', 69)), lo=48, hi=93, cap=5, release=0.35, level=-26.4, rate=96000, skip=('a87v1', 'a87v2')),
    'violin': dict(title='Violin pizz', prog=(22, 40), strings=(('G', 55), ('D', 62), ('A', 69), ('E', 76)), lo=55, hi=100, cap=5, release=0.35, level=-24.8, skip=('e84v2',)),
}
MAP = [(0, 52, 1), (53, 92, 2), (93, 127, 3)]


def pitch(y, sr, key, span=1.15):
    """Де нота справді (у півтонах): YIN у восьми вікнах перших 0,3 с щипка, медіана; None — тону не чути. Гул корпусу й
    відкритих струн, що нижчий за ноту, прибрано (угорі скрипки він гучніший за саму ноту); високі — з учетверо щільнішими
    відліками, бо період там — 20–40 відліків, і з уточненням за найсильнішою складовою спектра поряд (від соль 5-ї)."""
    f0 = 440 * 2 ** ((key - 69) / 12); y = sosfiltfilt(butter(4, .75 * f0, 'high', fs=sr, output='sos'), y[:int(.45 * sr)]); u = 4 if key > 66 else 1; g = []
    if u > 1: y = resample_poly(y, u, 1)
    sr *= u; W = max(int(.04 * sr), int(2.6 * sr / f0))
    for b in (.015, .03, .05, .08, .12, .17, .23, .3):
        z = y[int(b * sr):int(b * sr) + W]
        if len(z) < W: break
        T, st = yin(z, sr, int(sr / (f0 * 2 ** (span / 12))), int(sr / (f0 / 2 ** (span / 12))) + 1)
        if T and st > .7: g.append(69 + 12 * np.log2(sr / T / 440))
    if len(g) < 2: return None
    g = float(np.median(g))
    if key < 79: return g
    z = y[int(.012 * sr):int(.18 * sr)]; P = np.abs(np.fft.rfft(z * np.hanning(len(z)), 1 << 20)); c = 69 + 12 * np.log2(np.maximum(np.fft.rfftfreq(1 << 20, 1 / sr), 1) / 440); near = np.abs(c - g) < .5
    return float(c[near][P[near].argmax()])


def cut(a):
    """Файл гами → її ноти. Щипок — підйом рівня, не тихіший за найгучніший щипок файла більш як на 26 дБ (решта — торкання
    струни, стілець, подих). Клавіша: щипків рівно стільки, скільки півтонів у гамі, — за порядком (угорі скрипки й альта
    тон ледве чути, лише стук); інакше — та, яку справді чути (YIN): музикант повторював ноти, бере їх і на 50–70 центів
    повз."""
    f, S, out, drop = a; info = parse(os.path.basename(f)); x, sr = sf.read(f, dtype='float64', always_2d=True)
    if S.get('rate') and sr != S['rate']: x = resample_poly(x, 1, 2, axis=0); sr = S['rate'] // 2
    low = .6 * 440 * 2 ** ((S['lo'] - 69) / 12); x = sosfilt(butter(6, low, 'high', fs=sr, output='sos'), x, axis=0); m = x.mean(1); h = int(.005 * sr); n = len(m) // h
    E = 20 * np.log10(np.sqrt((m[:n * h].reshape(n, h) ** 2).mean(1)) + 1e-7); top = E.max(); on = []
    for i in range(0, n - 30):
        bg = E[max(0, i - 22):i].max() if i else -140
        if E[i:i + 4].max() > bg + 9 and E[i:i + 12].max() > top - 26:
            if on and (i - on[-1]) * h / sr < .7:  # торкання струни пальцем перед щипком: щипок — гучніший
                if E[i:i + 12].max() > E[on[-1]:on[-1] + 12].max() + 6: on[-1] = i
            else: on.append(i)
    lo, hi = info['lo'], info['hi']; tmin = max(2, int(sr / (440 * 2 ** ((hi + 2.5 - 69) / 12)))); tmax = int(sr / (440 * 2 ** ((lo - 2.5 - 69) / 12))) + 1; W = max(int(.05 * sr), 2 * tmax + 64); ps = []; st_ = []; seen = {}; row = len(on) == hi - lo + 1
    for j, i in enumerate(on):
        q = [yin(m[b:b + W], sr, tmin, tmax) for b in (i * h + int(t * sr) for t in (.02, .045, .07, .1, .14, .19)) if b + W <= len(m)]; good = [69 + 12 * np.log2(sr / k / 440) for k, st in q if k and st > .7]
        sure = len(good) > 1 and np.std(good) < .4; ps.append(float(np.median(good)) if sure else None); st_.append(float(np.median([st for _, st in q])) if q else 0.0); pk = E[i:i + 40].max()
        if row: seen[lo + j] = (pk, j)
        elif sure:
            key = int(round(ps[-1]))
            if lo - 1 <= key <= hi + 1 and (key not in seen or abs(ps[-1] - key) < abs(ps[seen[key][1]] - key)): seen[key] = (pk, j)
    off = [ps[j] - k for k, (_, j) in seen.items() if ps[j] is not None and abs(ps[j] - k) < 1]; off = float(np.median(off)) if off else 0.0
    if row and len([1 for k, (_, j) in seen.items() if ps[j] is not None and abs(ps[j] - k) > 1.1]) > len(seen) // 3: print(f'  {os.path.basename(f)}: порядок гами не збігається з висотою'); seen = {k: v for k, v in seen.items() if ps[v[1]] is not None and abs(ps[v[1]] - k) < .6}
    res = []
    for key, (pk, j) in sorted(seen.items()):
        i = on[j]; nxt = on[j + 1] * h - int(.08 * sr) if j + 1 < len(on) else len(m); a0 = max(0, i * h - int(.02 * sr)); s = np.abs(x[a0:i * h + int(.2 * sr)]).max(1); a0 += int(np.argmax(s > .06 * s.max())); b0 = max(0, a0 - int(.004 * sr))
        y = kweight(resample_poly(x[b0:nxt], 160, 147, axis=0) if sr == 44100 else x[b0:nxt]); e = (y ** 2).sum(1); w = 2400; k = len(e) // w
        if k < 4: continue
        L = 10 * np.log10(e[:k * w].reshape(k, w).mean(1) + 1e-14); ip = int(L[:6].argmax()); end = next((q for q in range(ip, k) if L[q] < L[ip] - drop), k) * .05
        z = x[b0:min(nxt, b0 + int(min(max(end, .5), S['cap']) * sr))].copy(); r = min(int(.6 * sr), len(z) // 4); z[-r:] *= (np.cos(np.linspace(0, np.pi, r)) * .5 + .5)[:, None]
        N = 1 << 16; q = z.mean(1)[:int(.3 * sr)]; P = np.abs(np.fft.rfft(q * np.hanning(2 * len(q))[len(q):], N)) ** 2; fr = np.fft.rfftfreq(N, 1 / sr); f0 = 440 * 2 ** ((key - 69) / 12); cen = float((P * fr).sum() / P.sum() / f0)
        v = LAYER[info['dyn']]; name = f"{info['string'].lower()}{key}v{v}"; ld = 10 * np.log10(e[:48000].mean() + 1e-14); p = float(np.abs(z).max()); z *= .98 / p
        # строй — де нота справді; де тону майже не чути — як у решти щипків файла (музикант бере всю гаму трохи вище чи нижче)
        g = pitch(y.mean(1), 48000, key); t = 100 * (g - key) if g is not None else 100 * off; write(f'{out}/{name}.wav', z.astype(np.float32), sr)
        res.append(dict(id=name, file=name + '.wav', key=key, v=v, string=info['string'], loud=ld + 20 * np.log10(.98 / p), raw=ld, dur=len(z) / sr, tune=t, sure=g is not None, cen=cen, t20=next((q for q in range(ip, k) if L[q] < L[ip] - 20), k) * .05))
    return os.path.basename(f), res, [k for k in range(lo, hi + 1) if k not in seen], len(on)


if __name__ == '__main__':
    a = argparse.ArgumentParser(); a.add_argument('set', choices=SETS); a.add_argument('src'); a.add_argument('wav'); a.add_argument('out'); a.add_argument('--drop', type=float, default=50); a.add_argument('--quality', type=float, default=.35); a.add_argument('--balance', default='')
    o = a.parse_args(); S = SETS[o.set]; os.makedirs(o.wav, exist_ok=True); files = [os.path.join(o.src, f) for f in sorted(os.listdir(o.src)) if '.pizz.' in f and '.stereo.' in f]; R = []
    with ProcessPoolExecutor(6) as ex:
        for f, res, miss, n in ex.map(cut, [(f, S, o.wav, o.drop) for f in files]):
            R += [r for r in res if r['id'] not in S.get('skip', ())]
            if len(miss) > 2: print(f'  {f}: щипків {n}, немає клавіш {miss}')
    order = [st for st, _ in S['strings']]; home = lambda k: order.index([st for st, lo in S['strings'] if lo <= k][-1]); keys = list(range(S['lo'], S['hi'] + 1)); pick = {}
    # Запис для клавіші: своя струна, своя сила, своя клавіша; чого немає — найближче за цією ціною (сусідня клавіша дешевша за
    # іншу струну, інша струна — за іншу силу); запис, де тону майже не чути чи взято зовсім
    # повз (понад 60 центів), — лише коли кращого поруч немає.
    for k in keys:
        for v in (1, 2, 3):
            pick[(k, v)] = min(R, key=lambda r: 2 * abs(r['key'] - k) + 3 * abs(order.index(r['string']) - home(k)) + 7 * abs(r['v'] - v) + (0 if r['sure'] else 4) + (6 if abs(r['tune']) > 60 else 0) + (100 if abs(r['key'] - k) > 3 else 0))
    near = lambda k, v: pick[(k, v)]
    ref = np.array([near(k, 2)['raw'] for k in keys]); sm = smooth(ref); want = np.clip(.35 * (ref - sm), -1.5, 1.5)  # сусідні ноти живої гами нерівні: третину нерівності лишаємо, та не більш як 1,5 дБ
    b = json.loads(o.balance) if o.balance else S.get('balance')
    if b: want = want + np.interp(keys, *b)
    z = []
    for i, k in enumerate(keys):
        lo = 0 if i == 0 else (keys[i - 1] + k) // 2 + 1; hi = 127 if i == len(keys) - 1 else (k + keys[i + 1]) // 2
        for vlo, vhi, v in MAP: r = near(k, v); z.append(dict(s=r['id'], lo=lo, hi=hi, vlo=vlo, vhi=vhi, db=round(S['level'] + want[i] - r['loud'], 1)))
    used = {q['s'] for q in z}; T = [near(k, 2)['tune'] or 0 for k in keys]; d = [q['db'] for q in z]
    for v in (1, 2, 3): print(f'  сила {v}: не свій запис у', ' '.join(f"{k}←{near(k, v)['id']}" for k in keys if near(k, v)['key'] != k or near(k, v)['v'] != v) or '—', '| тону не чути в', ' '.join(str(k) for k in keys if not near(k, v)['sure']) or '—')
    print(f"{o.set}: клавіш {len(keys)} ({keys[0]}–{keys[-1]}), записів у банку {len(used)} із {len(R)}, {sum(r['dur'] for r in R if r['id'] in used):.0f} с; строй {min(T):+.0f}…{max(T):+.0f} центів; −20 дБ за", ' '.join(f"{k}:{near(k, 2)['t20']:.1f}" for k in keys[::5]), f'с; приглушення {min(d)}…{max(d)}')
    json.dump(dict(name=f"Nota — {o.set} pizz", quality=o.quality, dir=os.path.abspath(o.wav), credit='University of Iowa Electronic Music Studios, Musical Instrument Samples (strings, 2012); may be used for any projects, without restrictions',
                   comment='every note, three dynamics, full natural decay; recordings are not processed (room rumble below the lowest note removed)',
                   samples={r['id']: dict(file=r['file'], root=r['key'], tune=round(r['tune'] or 0, 1)) for r in R if r['id'] in used},
                   presets=[dict(bank=S['prog'][0], program=S['prog'][1], name=S['title'], attack=0.001, release=S['release'], zones=z)]), open(o.out, 'w'), ensure_ascii=False)
