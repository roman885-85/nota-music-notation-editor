# -*- coding: utf-8 -*-
# Ноти одного інструмента з усіх живих записів (units.py) — в один набір для proto.py.
#   python -I pool.py <інструмент> <вихід.json> <units.json> …
# Додає полю уривка grp — музикант і кімната: усередині фрази вони не мають мінятися (proto.py --mix). Гучність lev
# перелічується відносно звичайної гучності свого запису: мікрофони в наборах стоять по-різному; base — сама ця
# звичайна гучність, proto.py за нею зводить записи до одного рівня.
import json, re, sys
import numpy as np

inst, out, files = sys.argv[1], sys.argv[2], sys.argv[3:]


def inst_of(rec):
    """Назва інструмента в імені запису: усе після набору, п'єси й голосу (br-<хорал>-<голос>-english-horn → english-horn)."""
    if rec.startswith('cs-'):
        return 'choir'      # хорові партії CSD (csd_refs.py) — один «інструмент»; партії — його «музиканти» (grp)
    m = re.match(r'(br-[^-]+-[A-Z]\d?-|ur-\d+-\d+-|kr-\d+-)(.+)$', rec)
    return m.group(2) if m else rec.split('-')[-1]


# Назва — цілком (26.12): пошук «-horn» у кінці імені брав у набір валторни ще й англійський ріжок хоралів
# (br-…-english-horn), а «-clarinet» узяв би бас-кларнет.
U = [u for f in files for u in json.load(open(f)) if re.fullmatch(re.escape(inst) + r'\d?', inst_of(u['rec']))]


def grp(u):
    q = u['rec'].split('-')
    if q[0] == 'cs':
        return q[-1]        # сопрано, альти, тенори, баси: четверо співаків партії — один «музикант»
    if q[0] != 'sp':
        return q[0]
    return 'sp' + (re.search(r'(\d?)$', q[-1]).group(1) or '1')      # The Spheres: перший, другий… пульт — різні музиканти


# соло The Spheres записані двома мікрофонами одразу — досить одного (ближчого), щоб та сама нота не траплялася двічі
close = {u['rec'] for u in U if '/CloseSpot/' in u['wav']}
U = [u for u in U if not (u['rec'] in close and '/CloseSpot/' not in u['wav'])]
seen, V = set(), []
for u in U:
    if (u['wav'], u['s']) not in seen:
        seen.add((u['wav'], u['s']))
        V.append(dict(u, grp=grp(u)))
key = lambda u: u['rec'] if u['rec'].startswith(('sp-', 'cs-')) else u['grp']     # у хору кожен твір записано зі своїм рівнем
mid = {}
for k in {key(u) for u in V}:
    mid[k] = float(np.median([u['lev'] for u in V if key(u) == k and u['d'] > 0.2 and u['sure'] > 0.6] or [u['lev'] for u in V if key(u) == k]))
for u in V:
    u['lev'], u['base'] = round(u['lev'] - mid[key(u)], 2), round(mid[key(u)], 2)
json.dump(V, open(out, 'w'))
g = {}
for u in V:
    if u['sure'] > 0.7:
        g.setdefault(u['grp'], []).append(u)
print(inst, len(V), '|', '; '.join(f"{k}: {len(v)} нот, {len({u['p'] for u in v})} клавіш, ≥1 с {sum(u['d'] >= 1 for u in v)}" for k, v in sorted(g.items())))
