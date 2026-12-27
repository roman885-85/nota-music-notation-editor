# -*- coding: utf-8 -*-
"""Розмітка гітарного банку для bank.ts: ноти за струнами (notes*.json із pedal.py, mutes.py) → пресети, якими грає Nota
(lib/nota/instruments.ts GUITAR_STRINGS): «авто» (кожна нота зі своєї струни в першій позиції) і шість пресетів струн
(у табулатурі нота звучить з тієї струни, на якій її затиснуто).

   python -I guitar_map.py <вихід.json> --program 29 --name "Overdrive Guitar" --credit "…" [--quality 0.5]
          --set <notes.json>:<банк «авто»>:<банк струн − 1>:<гучність>[:<згасання, с>[:<з якої миті, с>[:<атака, с>]]] …

   Звичайні ноти — 0:40 (струни 41–46), приглушення долонею — 60:60 (61–66), флажолети — 80:80, легато (без щипка) —
   50:50. Гучність — число (К-зважена, дБ: кожна нота зводиться до нього) або raw (як зіграно: найгучніша нота
   струни — на повну шкалу, решта тихіші настільки, наскільки тихіше їх зіграв гітарист); raw-6 — те саме на 6 дБ
   тихіше, raw-7.8/-6.3/-5.5/-5.6/-7.6/-6.9 — своя поправка кожній струні (1…6). Для raw строй не виправляється.

Записи струн розтягнуто за край грифа, як у попередніх банках: шоста — донизу до ля субконтроктави (знижений строй,
семиструнна), перша — угору до до п'ятої октави, решта — на 5 півтонів униз і 2 вгору."""
import sys, json, argparse, os
OPEN = {1: 64, 2: 59, 3: 55, 4: 50, 5: 45, 6: 40}


def zones(notes, s, level, tag):
    """Зони однієї струни: кожен лад — свій запис."""
    ns = sorted(notes, key=lambda n: n['key']); out = []
    for i, n in enumerate(ns):
        lo = (21 if s == 6 else n['key'] - 5) if i == 0 else (ns[i - 1]['key'] + n['key']) // 2 + 1
        hi = (108 if s == 1 else n['key'] + 2) if i == len(ns) - 1 else (n['key'] + ns[i + 1]['key']) // 2
        if level[0] == 'db': db = round(level[1] - n['loud'], 1)
        else:
            # як зіграно: найгучніший запис струни — на level дБ нижче повної шкали, решта — настільки тихіші, наскільки
            # тихіше їх зіграв гітарист (так зводив струни sfz_to_sf2.mjs у попередніх банках)
            top = min(m.get('gain', 0) for m in ns)
            db = round(level[1][s - 1] + top - n.get('gain', 0), 1)
        z = dict(s=tag + n['id'], lo=max(0, lo), hi=min(127, hi), db=db)
        # нота, довша за запис (pedal.py ring): до петлі — запис як є, далі гучність спадає темпом самої ноти
        if n.get('loop'): z.update(hold=n['hold'], decay=round(100 / n['ring'], 2))
        out.append(z)
    return out


def auto(strings):
    """«Авто»: нота — з найнижчої струни, де вона в першій позиції (до G#2 — шоста, A2–C#3 — п'ята…)."""
    out = []
    order = [6, 5, 4, 3, 2, 1]
    for k, s in enumerate(order):
        lo = 0 if k == 0 else OPEN[s]
        hi = 127 if k == 5 else OPEN[order[k + 1]] - 1
        for z in strings[s]:
            a, b = max(z['lo'], lo), min(z['hi'], hi)
            if a <= b: out.append(dict(z, lo=a, hi=b))
    out.sort(key=lambda z: z['lo']); out[0] = dict(out[0], lo=0); out[-1] = dict(out[-1], hi=127)
    return out


if __name__ == '__main__':
    a = argparse.ArgumentParser(); a.add_argument('out')
    a.add_argument('--program', type=int, required=True); a.add_argument('--name', required=True); a.add_argument('--credit', default=''); a.add_argument('--comment', default='')
    a.add_argument('--quality', type=float, default=0.5); a.add_argument('--set', action='append', required=True)
    o = a.parse_args()
    sets = []
    for i, spec in enumerate(o.set):
        f, ab, sb, lv, *rest = spec.split(':')
        if lv.startswith('raw'):
            g = [float(x) for x in lv[3:].split('/')] if lv[3:] else [0.0]
            level = ('raw', g * 6 if len(g) == 1 else g)
        else: level = ('db', float(lv))
        sets.append(dict(file=os.path.abspath(f), auto=int(ab), base=int(sb), level=level, release=float(rest[0]) if rest else 0.35,
                         start=float(rest[1]) if len(rest) > 1 else 0, attack=float(rest[2]) if len(rest) > 2 else 0.001, tag=f'{chr(97 + i)}-'))
    root = os.path.commonpath([os.path.dirname(s['file']) for s in sets]) if len(sets) > 1 else os.path.dirname(sets[0]['file'])
    samples, pre = {}, []
    for S in sets:
        notes = json.load(open(S['file'])); rel = os.path.relpath(os.path.dirname(S['file']), root)
        # ті самі записи в кількох наборах (легато — це звичайні ноти не з початку) — один запис у файлі
        twin = next((T for T in sets if T is not S and T['file'] == S['file'] and sets.index(T) < sets.index(S)), None)
        tag = twin['tag'] if twin else S['tag']
        if not twin:
            for n in notes:
                samples[tag + n['id']] = dict(file=os.path.join(rel, n['file']), root=n['key'], tune=0 if S['level'][0] == 'raw' else (n['tune'] or 0))
                if n.get('loop'): samples[tag + n['id']]['loop'] = n['loop']
        by = {s: zones([n for n in notes if n['s'] == s], s, S['level'], tag) for s in OPEN if any(n['s'] == s for n in notes)}
        if S['start']:
            for zs in by.values():
                for z in zs: z['from'] = S['start']
        kind = {0: '', 60: ' PM', 80: ' harm', 50: ' leg'}.get(S['auto'], f' {S["auto"]}')
        pre.append(dict(bank=S['auto'], program=o.program, name=f'{o.name}{kind}', attack=S['attack'], release=S['release'], zones=auto(by) if len(by) == 6 else [z for zs in by.values() for z in zs]))
        pre += [dict(bank=S['base'] + s, program=o.program, name=f'{o.name}{kind} s{s}', attack=S['attack'], release=S['release'], zones=by[s]) for s in by]
    json.dump(dict(name=o.name, credit=o.credit, comment=o.comment, quality=o.quality, dir=root, samples=samples, presets=pre), open(o.out, 'w'), ensure_ascii=False)
    print(o.out, 'записів', len(samples), 'пресетів', len(pre), 'банки', sorted({p['bank'] for p in pre}))
