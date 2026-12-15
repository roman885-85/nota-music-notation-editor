# -*- coding: utf-8 -*-
"""Розбір по нотах: живий запис проти рендера тих самих нот (ноти за партитурою, refs-all.json).
Для кожної ноти від 0,3 с: під'їзд висоти на атаці, вібрато (глибина, частота, нерівність), «тремтіння» висоти, час
атаки (10 → 90 % піку), нерівність гучності всередині, нахил гучності, яскравість (центроїд / f0) і її рухливість; на
стиках зв'язних нот — провал гучності. Друкує медіани живого й кожного рендера. Висота — CREPE (torchcrepe, DEV=mps
для відеокарти на Mac, DEV=cpu — процесором).
   python -I notediag.py refs-all.json <тека рендерів> регексп-назв [умова ...]"""
import sys, os, json, glob, re, subprocess
import numpy as np, torch, torchcrepe

torch.set_num_threads(10)
SR = 16000
HOP = 80  # 5 мс


def load(path):
    src = ['-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', path] if path.endswith('.f32') else ['-i', path]
    r = subprocess.run(['ffmpeg', '-v', 'error'] + src + ['-vn', '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                       capture_output=True, check=True)
    return np.frombuffer(r.stdout, dtype=np.float32).copy()


def track(x, fmin, fmax):
    a = torch.from_numpy(x)[None]
    f0, per = torchcrepe.predict(a, SR, HOP, fmin, fmax, 'full', return_periodicity=True, batch_size=512,
                                 device=os.environ.get('DEV', 'mps'), pad=True)
    return f0[0].numpy(), per[0].numpy()


def frames_db(x):
    n = len(x) // HOP
    fr = x[:n * HOP].reshape(n, HOP)
    return 20 * np.log10(np.sqrt((fr.astype(np.float64) ** 2).mean(1)) + 1e-7)


def centroid(x):
    n = len(x) // HOP
    W = 1024
    out = np.zeros(n)
    win = np.hanning(W)
    freqs = np.fft.rfftfreq(W, 1 / SR)
    for i in range(n):
        s = i * HOP
        seg = x[s:s + W]
        if len(seg) < W: seg = np.pad(seg, (0, W - len(seg)))
        m = np.abs(np.fft.rfft(seg * win))
        out[i] = (m * freqs).sum() / (m.sum() + 1e-9)
    return out


def vib(c):
    """Вібрато за центами середини ноти: глибина (половина розмаху після зняття повільного ходу), частота, нерівність."""
    if len(c) < 60: return None
    t = np.arange(len(c))
    trend = np.polyval(np.polyfit(t, c, 2), t)
    d = c - trend
    sp = np.abs(np.fft.rfft(d * np.hanning(len(d))))
    fr = np.fft.rfftfreq(len(d), HOP / SR)
    band = (fr >= 3.5) & (fr <= 8.5)
    if not band.any(): return None
    rate = fr[band][np.argmax(sp[band])]
    depth = (np.percentile(d, 95) - np.percentile(d, 5)) / 2
    # нерівність: наскільки міняється розмах від періоду до періоду (std/mean напіврозмахів у вікнах на період)
    per = int(round(SR / HOP / rate))
    amps = [np.ptp(d[i:i + per]) / 2 for i in range(0, len(d) - per, per)]
    irr = float(np.std(amps) / (np.mean(amps) + 1e-9)) if len(amps) >= 3 else np.nan
    return depth, rate, irr


def analyse(x, notes, fmin, fmax):
    f0, per = track(x, fmin, fmax)
    db = frames_db(x)
    cen = centroid(x)
    n = min(len(f0), len(db), len(cen))
    f0, per, db, cen = f0[:n], per[:n], db[:n], cen[:n]
    out = []
    for k, nt in enumerate(notes):
        a, b = int(nt['t'] * SR / HOP), int((nt['t'] + nt['d']) * SR / HOP)
        if nt['d'] < 0.3 or b >= n: continue
        ref = 440 * 2 ** ((nt['p'] - 69) / 12)
        cents = 1200 * np.log2(np.maximum(f0[a:b], 1) / ref)
        ok = (per[a:b] > 0.5) & (np.abs(cents) < 150)
        if ok.mean() < 0.6: continue
        L = b - a
        # середина — 30–70 % ноти: наш звук починається раніше на свою атаку (onset-lead, до 120 мс), тож ближче до
        # кінця в «середину» потрапляла атака наступної ноти
        mid = slice(int(L * 0.3), int(L * 0.7))
        long = nt['d'] >= 0.6
        cm = cents[mid][ok[mid]]
        on = cents[:12][ok[:12]]  # перші 60 мс
        r = {'len': nt['d']}
        if len(on) >= 4 and len(cm) >= 10:
            r['scoop'] = float(np.median(on) - np.median(cm))
        if len(cm) >= 60:
            v = vib(cm)
            if v: r['vib_depth'], r['vib_rate'], r['vib_irr'] = v
            hp = cm - np.convolve(cm, np.ones(9) / 9, mode='same')
            r['jitter'] = float(np.std(hp[5:-5]))
        e = db[a:b]
        # атака: 10→90 % пікової амплітуди навколо початку (від t − 150 мс до t + 250 мс), без прив'язки до розмітки
        a0 = max(0, a - 30); seg = db[a0:min(n, a + 50)]
        if len(seg) > 10:
            amp = 10 ** (seg / 20); pk = amp.max(); lo = int(np.argmax(amp >= 0.1 * pk)); hi = int(np.argmax(amp >= 0.9 * pk))
            r['attack_ms'] = float(max(0, hi - lo) * HOP / SR * 1000)
        em = e[mid]
        if long and len(em) >= 20:
            tt = np.arange(len(em))
            r['slope_db_s'] = float(np.polyfit(tt, em, 1)[0] * SR / HOP)
            r['shimmer'] = float(np.std(em - np.convolve(em, np.ones(15) / 15, mode='same')))
            r['level_sd'] = float(np.std(em))
        cc = cen[a:b][mid]
        f0m = ref * 2 ** (np.median(cm) / 1200) if len(cm) else ref
        r['bright'] = float(np.median(cc) / f0m)
        r['bright_sd'] = float(np.std(cc) / (np.median(cc) + 1e-9))
        out.append(r)
    # стики: наступна нота починається не пізніше ніж за 40 мс після кінця попередньої
    dips = []
    for p, q in zip(notes, notes[1:]):
        gap = q['t'] - (p['t'] + p['d'])
        if -0.05 <= gap <= 0.04 and p['d'] >= 0.15 and q['d'] >= 0.15:
            j = int(q['t'] * SR / HOP)
            if j + 50 >= n or j - 60 < 0: continue
            # провал шукаємо від t − 150 мс до t + 50 мс (наш стик — раніше на випередження атаки)
            around = np.r_[db[j - 60:j - 30], db[j + 20:j + 50]]
            dips.append(float(np.median(around) - db[j - 30:j + 10].min()))
    return out, dips


if __name__ == '__main__':
    refs, run, pat = sys.argv[1], sys.argv[2], sys.argv[3]
    want = sys.argv[4:]
    items = [it for it in json.load(open(refs)) if re.search(pat, it['name'])]
    KEYS = ['scoop', 'vib_depth', 'vib_rate', 'vib_irr', 'jitter', 'attack_ms', 'slope_db_s', 'shimmer', 'level_sd',
            'bright', 'bright_sd']
    agg = {}
    for it in items:
        notes = [n for n in it['notes'] if n['t'] < 58]
        if not notes: continue
        lo = min(n['p'] for n in notes); hi = max(n['p'] for n in notes)
        fmin = 440 * 2 ** ((lo - 69 - 3) / 12); fmax = min(1900, 440 * 2 ** ((hi - 69 + 3) / 12))
        conds = [('real', it['real'])]
        if it.get('synth') and os.path.exists(it['synth']): conds.append(('triossyn', it['synth']))
        for f in sorted(glob.glob(f'{run}/mp3/{it["name"]}__*.mp3')):
            c = 'ours:' + f.split('__', 1)[1][:-4]
            if not want or c in want or c.split(':')[1] in want: conds.append((c, f))
        for c, path in conds:
            x = load(path)[:SR * 60]
            rows, dips = analyse(x, notes, fmin, fmax)
            g = agg.setdefault(c, {k: [] for k in KEYS + ['dip']})
            for r in rows:
                for k in KEYS:
                    if k in r and np.isfinite(r[k]): g[k].append(r[k])
            g['dip'] += dips
            print(it['name'], c, len(rows), 'нот', len(dips), 'стиків', flush=True)
    print('\nумова'.ljust(22) + ''.join(k[:10].rjust(11) for k in KEYS + ['dip']))
    for c, g in agg.items():
        print(c.ljust(22) + ''.join((('%.2f' % np.median(g[k])) if g[k] else '—').rjust(11) for k in KEYS + ['dip']))
    print(''.ljust(22) + ''.join(('n=%d' % len(agg['real'][k])).rjust(11) for k in KEYS + ['dip']) if 'real' in agg else '')
