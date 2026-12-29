# -*- coding: utf-8 -*-
"""Механіка клавішних (29.12): що чути, коли клавішу ВІДПУСКАЮТЬ, — записано на тих самих інструментах, що й ноти. Клавіша з
молоточком падає на місце, струна відгукується під демпфером, педаль піднімає й опускає всі демпфери разом. Досі рояль
Nota цього не мав: нота просто зникала. Замір «вухом» на 30 уривках справжніх концертів (tools/sound/ear, README.md):
імовірність «живе» 0,39 без механіки → 0,57 з нею (самі концерти — 0,65), відстань до живого запису 0,122 → 0,094.

  salamander   — рояль Yamaha C5 (Salamander V3, CC BY 3.0): стук кожної з 88 клавіш, відгук струн (23 записи — через малу
                 терцію), педаль униз і вгору — по два записи;
  knight       — піаніно Knight (VCSL, CC0): 45 записів відпускання (стук і струна разом), педаль — по чотири;
  kawai        — рояль Kawai (VCSL, CC0): 28 нот, три сили;
  harpsichord  — клавесин (VCSL «Harpsichord, Flemish», CC0): стрибунець повертається повз струну, регістри 8′ і 4′.

   python -I keymech.py <набір> <файл.sfz> <тека WAV> <розмітка.json> [--boost 6] [--drop 38]     (далі — bank.ts)

Записи не обробляються: лише обрізається хвіст, тихіший за пік на --drop дБ, і весь запис множиться на одне число (тихі
записи Vorbis інакше втратив би). Гучність: автор набору задав її відносно ноти (SFZ volume); наш банк нот вирівняно, тож
різницю «наша нота — нота автора» міряємо для кожної клавіші (нота нашим банком через SpessaSynth проти запису набору) і
додаємо до механіки (стуку клавіш і педалі — одну на всіх, за серединою клавіатури: їх автор записав однаковими).
--boost — на скільки дБ механіка гучніша, ніж задумав автор (типово — boost у SETS). Звук відпускання відносно ноти (як чути,
сила 80, тримали 1 с): Salamander −24…−30 дБ, Steinway B −27…−40, Kawai −18…−32, Knight −25…−31 — у різних роялів різний, і
Salamander із +6 дБ лишається в межах справжніх; «вухо» — за +6. Решта наборів — як задумав автор.

Коли звучить і з якою силою — lib/nota/key-mechanics.ts: у SF2 «звуку відпускання» немає, тому це окремі ноти на окремому
каналі. Гаснуть у міру того, як гасла струна (rt_decay набору, дБ за секунду тримання), — це теж там."""
import sys, os, re, json, math, argparse, subprocess, numpy as np, soundfile as sf
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import SR, loud, write
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../..'))
CAP = 7.0
# Канал синтезатора з гучністю 100 і панорамою посередині приглушує на 9,0 дБ (заміряно: шум клавіш через SpessaSynth проти
# самого запису): нота, за якою зводимо, вже з ним, а зона банку — ще ні.
CHANNEL = 9.0
# Частка сили удару в силі звуку механіки — та сама, що в lib/nota/key-mechanics.ts (track): зводимо за силою V.
TRACK = {(25, 0): .82, (26, 0): .92}
V = 80
# presets: (банк, програма, назва, які записи, чи тут і педаль, [програма нашого банку й записи нот, за якими зводимо гучність]).
SETS = {
    'salamander': dict(program=0, name='Nota — механіка рояля', layers=[(45, 127)],
        credit='Salamander Grand Piano V3 (Yamaha C5) — Alexander Holm, CC BY 3.0 (creativecommons.org/licenses/by/3.0); FLAC edition by FreePats', boost=6,
        presets=[(25, 0, 'Grand Piano key noise', r'/rel\d', True), (26, 0, 'Grand Piano damped strings', r'/harmL', False)]),
    'knight': dict(program=2000, name='Nota — механіка піаніно Knight', layers=None,
        credit='Upright Piano, Knight — Versilian Community Sample Library (VCSL), CC0 1.0', presets=[(27, 0, 'Upright Piano releases', r'_rel_', True)]),
    'kawai': dict(program=3000, name='Nota — механіка рояля Kawai', layers=None,
        credit='Grand Piano, Kawai — Versilian Community Sample Library (VCSL), CC0 1.0', presets=[(28, 0, 'Kawai Grand releases', r'_rel_', False)]),
    'harpsichord': dict(program=6, name='Nota — механіка клавесина', layers=None,
        credit='Harpsichord, Flemish — Versilian Community Sample Library (VCSL), CC0 1.0',
        presets=[(25, 6, 'Harpsichord 8 jacks', r'/Low/', False, 6, r'/Low/'), (27, 6, 'Harpsichord 4 jacks', r'/High/', False, 3006, r'/High/'), (26, 6, 'Harpsichord 8+4 jacks', r'/(Low|High)/', False, 2006, r'/(Low|High)/')]),
}


def regions(f):
    """Зони SFZ: <control> default_path, <global> + <group> + <region>."""
    glob, group, out, base, path = {}, {}, [], os.path.dirname(f), ''
    text = re.sub(r'//.*', '', open(f, encoding='utf-8', errors='replace').read())
    for head, body in re.findall(r'<(\w+)>([^<]*)', text):
        kv = {k: v.strip() for k, v in re.findall(r'(\w+)=(.*?)(?=\s+\w+=|\s*$)', body, re.M | re.S)}
        if head == 'control': path = kv.get('default_path', '')
        elif head == 'global': glob, group = kv, {}
        elif head == 'group': group = kv
        elif head == 'region':
            r = {**glob, **group, **kv}; r['file'] = os.path.normpath(os.path.join(base, path + r['sample'].replace('\\', '/'))); out.append(r)
    return out


num = lambda r, k, d=0.0: float(r.get(k, d))
hit = lambda r, key, v: num(r, 'lokey', 0) <= key <= num(r, 'hikey', 127) and num(r, 'lovel', 0) <= v <= num(r, 'hivel', 127)


def note(r, key, v, sec):
    """Нота так, як її задумав автор набору: запис зони з її гучністю, строєм і силою удару."""
    x, sr = sf.read(r['file'], dtype='float64', always_2d=True, start=int(num(r, 'offset')), frames=int(sec * 60000))
    k = 2 ** ((key - num(r, 'pitch_keycenter', 60) + num(r, 'tune') / 100) / 12) * sr / SR; t = np.arange(int(min(sec * SR, (len(x) - 2) / k))) * k; i = t.astype(int); f = (t - i)[:, None]
    y = x[i] * (1 - f) + x[i + 1] * f; y = np.repeat(y, 2, 1) if y.shape[1] == 1 else y
    return y * 10 ** ((num(r, 'volume') + 40 * math.log10(v / 127) * num(r, 'amp_veltrack', 100) / 100) / 20)


def calibrate(program, attack, keys, tmp, v=V, sec=1.0):
    """На скільки дБ наш банк нот гучніший за набір автора — на кожній клавіші (перша секунда ноти, як чути)."""
    step = 4.0; job = f'{tmp}/cal.json'; out = f'{tmp}/cal.f32'
    json.dump([dict(program=program, notes=[dict(t=.5 + i * step, d=sec + .2, p=k, v=v) for i, k in enumerate(keys)], out=out, lead=False, tail=2, mech=False)], open(job, 'w'))
    subprocess.run(['node', 'tools/scan-ts/run.mjs', f'{REPO}/tools/sound/audit/play-notes.ts', job], cwd=REPO, check=True, stdout=subprocess.DEVNULL)
    ours = np.fromfile(out, np.float32).reshape(-1, 2).astype(np.float64); os.remove(out); os.remove(job); d = {}
    for i, k in enumerate(keys):
        a = int((.5 + i * step) * SR); src = [r for r in attack if hit(r, k, v)]
        if not src: continue
        y = sum_(note(r, k, v, sec) for r in src); d[k] = loud(ours[a:a + int(sec * SR)], 0, sec) + CHANNEL - loud(y, 0, sec)
    return d


def sum_(parts):
    parts = list(parts); n = max(len(p) for p in parts); y = np.zeros((n, 2))
    for p in parts: y[:len(p)] += p
    return y


def smooth(d):
    """Хід за клавішами — медіана п'яти сусідніх: одна нерівна нота не має зсувати механіку."""
    ks = sorted(d); v = np.pad([d[k] for k in ks], 2, mode='edge'); return {k: float(np.median(v[i:i + 5])) for i, k in enumerate(ks)}


if __name__ == '__main__':
    a = argparse.ArgumentParser(); a.add_argument('set', choices=SETS); a.add_argument('sfz'); a.add_argument('wav'); a.add_argument('out')
    a.add_argument('--boost', type=float); a.add_argument('--drop', type=float, default=38); a.add_argument('--quality', type=float, default=0.4)
    o = a.parse_args(); S = SETS[o.set]; o.boost = S.get('boost', 0) if o.boost is None else o.boost; os.makedirs(o.wav, exist_ok=True); R = regions(os.path.expanduser(o.sfz))
    attack = [r for r in R if r.get('trigger', 'attack') == 'attack' and 'on_locc64' not in r]; release = [r for r in R if r.get('trigger') == 'release']; samples = {}
    keys = sorted({int((num(r, 'lokey') + num(r, 'hikey')) // 2) for r in release} & set(range(21, 109)))

    def level(program, rx):
        """Наш банк відносно набору автора: за клавішею й посередині клавіатури, дБ."""
        c = smooth(calibrate(program, [r for r in attack if re.search(rx, r['file'])], keys, o.wav)); m = float(np.median([v for k, v in c.items() if 36 <= k <= 84]))
        print(f"{o.set} ({program}): наш банк відносно набору автора, дБ:", ' '.join(f'{k}:{c[k]:+.1f}' for k in sorted(c)[::4]), f'| середина {m:+.1f}')
        return (lambda k: float(np.interp(k, sorted(c), [c[x] for x in sorted(c)]))), m

    def take(r, whole=False):
        """Запис у WAV (раз на файл): хвіст, тихіший за пік на drop дБ, — геть; весь запис — на одне число."""
        sid = re.sub(r'\W+', '_', os.path.splitext(os.path.relpath(r['file'], os.path.dirname(os.path.expanduser(o.sfz))))[0])[-28:].strip('_')
        if sid not in samples:
            x, sr = sf.read(r['file'], dtype='float64', always_2d=True); x = x[:int(CAP * sr)]; w = int(.03 * sr)
            e = np.array([10 * np.log10((x[i:i + w] ** 2).mean() + 1e-14) for i in range(0, max(1, len(x) - w), w)]); last = int(np.nonzero(e > e.max() - o.drop)[0][-1] + 1) * w
            n = len(x) if whole else min(len(x), max(last, int(.25 * sr))); y = x[:n].copy(); f = min(int(.12 * sr), n // 3); y[-f:] *= (np.cos(np.linspace(0, np.pi, f)) * .5 + .5)[:, None]
            pk = np.abs(y).max(); write(f'{o.wav}/{sid}.wav', y * .98 / pk, sr); samples[sid] = dict(file=f'{sid}.wav', sec=n / sr, db=20 * np.log10(pk / .98), key=int(num(r, 'pitch_keycenter', 60)), sr=sr)
        return sid

    presets, meta, levels = [], {}, {}
    for bank, prog, title, rx, pedals, *own in S['presets']:
        zones = []; own = tuple(own) or (S['program'], '')
        if own not in levels: levels[own] = level(*own)
        at, mid = levels[own]
        # Автор міг залежність від сили задати іншою, ніж ми (клавесин: стрибунець однаковий за будь-якої сили, а в нас — як нота).
        force = lambda r: 40 * math.log10(V / 127) * (num(r, 'amp_veltrack', 100) / 100 - TRACK.get((bank, prog), 1))
        for r in release:
            if not re.search(rx, r['file']) or (S['layers'] and 'lovel' in r and int(num(r, 'lovel')) != S['layers'][0][0]): continue
            s = take(r); lo, hi = max(21, int(num(r, 'lokey'))), min(108, int(num(r, 'hikey'))); track = num(r, 'pitch_keytrack', 100)
            if lo > hi: continue
            z = dict(s=s, lo=lo, hi=hi, db=round(num(r, 'volume') + (at((lo + hi) / 2) if track else mid) + force(r) + o.boost + samples[s]['db'], 1), release=100)
            if num(r, 'tune') and track: z['cents'] = num(r, 'tune')
            if not track: samples[s]['key'] = lo
            if num(r, 'offset'): z['from'] = num(r, 'offset') / samples[s]['sr']
            if not S['layers'] and (int(num(r, 'lovel', 0)) > 0 or int(num(r, 'hivel', 127)) < 127): z['vlo'], z['vhi'] = int(num(r, 'lovel', 0)), int(num(r, 'hivel', 127))
            zones.append(z)
        if pedals:
            # Педаль — на клавішах 1…: спершу всі записи «вниз», потім «угору» (key-mechanics.ts pedal).
            down = [r for r in R if num(r, 'on_locc64', -1) > 0]; up = [r for r in R if num(r, 'on_locc64', -1) == 0]
            for i, r in enumerate(down + up):
                s = take(r); samples[s]['key'] = 1 + i; z = dict(s=s, lo=1 + i, hi=1 + i, db=round(num(r, 'volume') + mid + o.boost + samples[s]['db'], 1), release=.3 if i < len(down) else 100)
                if num(r, 'offset'): z['from'] = num(r, 'offset') / samples[s]['sr']
                zones.append(z)
            meta['педаль'] = (len(down), len(up))
        presets.append(dict(bank=bank, program=prog, name=title, attack=.001, release=100, zones=zones)); d = [z['db'] for z in zones]
        print(f"  {bank}:{prog} {title}: зон {len(zones)}, клавіші {min(z['lo'] for z in zones if z['lo'] > 20)}–{max(z['hi'] for z in zones)}, гучність {min(d)} … {max(d)} дБ")
    json.dump(dict(name=S['name'], quality=o.quality, dir=os.path.abspath(o.wav), credit=S['credit'], comment='key release noise, damped strings and pedal; recordings are only trimmed and scaled',
                   samples={k: dict(file=v['file'], root=v['key']) for k, v in samples.items()}, presets=presets), open(o.out, 'w'), ensure_ascii=False)
    print(f"  записів {len(samples)}, {sum(v['sec'] for v in samples.values()):.0f} с", meta or '')
