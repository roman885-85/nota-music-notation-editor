# -*- coding: utf-8 -*-
"""Зведення перевірки інструментів за живим еталоном (results.jsonl з audit.py) — таблиця по інструментах і стилях.

   python report.py <inventory.tsv> <results.jsonl>... [--md вихід.md]

Той самий запис тією самою програмою в кількох файлах — береться з останнього (файл замірів після правки — останнім).

Для кожного інструмента Nota (програми) — середнє за всіма живими записами, де він грав ті самі ноти:
  відстань   — наскільки «вухо» PANNs чує наш звук інакше, ніж живий (1 − косинус ембедингів; 0 — те саме);
  GM         — та сама відстань для загального банку GM на тих самих нотах (база: так звучить звичайний синтезатор);
  впізнав.   — імовірність, що «вухо» назве цей інструмент: живий → наш;
  штучн.     — сума «синтетичних» міток (синтезатор, електронна музика, сирена…): живий → наш;
  спектр     — середнє відхилення третиоктавного спектра в смузі інструмента, дБ;
  шари       — як яскравість (частка над 2,5 кГц) росте з гучністю ноти: наш нахил / живий (1 — як у живого;
               близько 0 — тембр не міняється з силою: бракує шарів сили);
  повтори    — розкид спектра між повторами тієї самої ноти: наш / живий (менше 0,5 — «кулемет»: однаковий запис);
  атака      — час наростання ноти, мс: живий / наш.
Планка — рояль (програма 0): інструменти, у яких відстань більша за рояльну, звучать гірше за клавішні.
"""
import sys, json, csv, re
import numpy as np
from collections import defaultdict

args = [a for a in sys.argv[1:] if not a.startswith('--')]
md_out = sys.argv[sys.argv.index('--md') + 1] if '--md' in sys.argv else None
if md_out in args: args.remove(md_out)
inv, files = args[0], args[1:]

names = {}
for row in csv.reader(open(inv, encoding='utf-8'), delimiter='\t'):
    if row and row[0].isdigit(): names[int(row[0])] = row[1]
KITS = {128000: 'Ударні Pearl', 128008: 'Ударні Zeppelin', 128016: 'Ударні Muldjord', 128032: 'Ударні бібоп',
        128040: 'Ударні щітки/руди', 128048: 'Ударні оркестрові', 128060: 'Ручні барабани'}


def name_of(p):
    if isinstance(p, str):  # з прапорцями досліду
        q = p.split('/')
        return name_of(int(q[0])) + ' [' + ', '.join(q[1:]) + ']'
    if p < 0: return 'GM: ' + name_of(-p)
    return names.get(p) or KITS.get(p) or str(p)


def num(p):
    return int(str(p).split('/')[0])


# Той самий запис тією самою програмою в кількох файлах — бере останній (заміри «після» правки звуку, передані
# після файлу «до», заміняють старі).
seen = {}
for f in files:
    for line in open(f):
        r = json.loads(line)
        seen[(r['name'], str(r['program']))] = r
rows = list(seen.values())
by_prog = defaultdict(list)
gm_of = {}  # (запис, інструмент) → відстань GM на тому ж записі
for r in rows:
    if num(r['program']) < 0: gm_of[r['name']] = r['dist']
for r in rows:
    if num(r['program']) >= 0 and r.get('dist') is not None: by_prog[r['program']].append(r)


def mean(v):
    v = [x for x in v if x is not None and not (isinstance(x, float) and np.isnan(x))]
    return float(np.mean(v)) if v else None


def ratio(a, b):
    return a / b if a is not None and b not in (None, 0) else None


def fmt(x, f='%.3f'):
    return '—' if x is None else f % x


piano = mean([r['dist'] for r in by_prog.get(0, [])])
table = []
for p, rs in by_prog.items():
    d = mean([r['dist'] for r in rs])
    g = mean([gm_of.get(r['name']) for r in rs])
    slope = mean([ratio(r.get('hf_slope_ours'), r.get('hf_slope_real')) for r in rs
                  if r.get('hf_slope_real') is not None and r['hf_slope_real'] > 0.15])
    rep = mean([ratio(r.get('rep_ours'), r.get('rep_real')) for r in rs if r.get('rep_real')])
    table.append(dict(p=p, name=name_of(p), n=len(rs), dist=d, gm=g, gain=ratio(d, g),
                      tr=mean([r['target_real'] for r in rs]), to=mean([r['target_ours'] for r in rs]),
                      sr=mean([r['synth_real'] for r in rs]), so=mean([r['synth_ours'] for r in rs]),
                      spec=mean([r['ltas_dev'] for r in rs]), slope=slope, rep=rep,
                      ar=mean([r.get('att_real') for r in rs]), ao=mean([r.get('att_ours') for r in rs]),
                      styles=sorted({r['style'] for r in rs}),
                      worst=max(rs, key=lambda r: r['dist'])))
table.sort(key=lambda t: -t['dist'])

out = []
out.append(f'Планка — рояль: відстань {fmt(piano)} (0 — як живий).\n')
out.append('| інструмент | прогр. | записів | відстань | GM | наш/GM | впізнав. живий→наш | штучн. живий→наш | спектр, дБ | шари | повтори | атака живий/наш, мс | найгірше |')
out.append('|---|---|---|---|---|---|---|---|---|---|---|---|---|')
for t in table:
    flag = ' ⚠' if piano is not None and t['dist'] > piano * 1.15 else ''
    w = t['worst']
    out.append(f"| {t['name']}{flag} | {t['p']} | {t['n']} | {fmt(t['dist'])} | {fmt(t['gm'])} | {fmt(t['gain'], '%.2f')} | "
               f"{fmt(t['tr'], '%.2f')}→{fmt(t['to'], '%.2f')} | {fmt(t['sr'], '%.2f')}→{fmt(t['so'], '%.2f')} | {fmt(t['spec'], '%.1f')} | "
               f"{fmt(t['slope'], '%.2f')} | {fmt(t['rep'], '%.2f')} | {fmt(t['ar'], '%.0f')}/{fmt(t['ao'], '%.0f')} | "
               f"{w['name']} {w['dist']:.3f} |")
# По стилях: відстань кожного інструмента в кожному стилі.
out.append('\nПо стилях (відстань; у дужках — GM):\n')
by_style = defaultdict(list)
for r in rows:
    if num(r['program']) >= 0 and r.get('dist') is not None: by_style[r['style']].append(r)
for st in sorted(by_style):
    parts = []
    for r in sorted(by_style[st], key=lambda r: -r['dist']):
        g = gm_of.get(r['name'])
        parts.append(f"{name_of(r['program'])} {r['dist']:.3f}" + (f" ({g:.3f})" if g is not None else ''))
    out.append(f'- **{st}**: ' + '; '.join(parts))
# Варіанти одного інструмента на тих самих записах: що ближче до живого — звичайний звук чи варіант (попередній запис,
# інший банк, дослід із вібрато). Відношення — середнє геометричне «варіант / звичайний» на спільних записах.
def family(p):
    n = abs(num(p))
    return 128000 if n >= 128000 else n % 1000


fam = defaultdict(lambda: defaultdict(dict))  # сім'я → програма → запис → відстань
for r in rows:
    if r.get('dist') is not None: fam[family(r['program'])][r['program']][r['name']] = r['dist']
out.append('\nВаріанти на тих самих записах (відношення до звичайного звуку; менше 1 — ближче до живого):\n')
for f in sorted(fam):
    progs = fam[f]
    ref = f if f in progs else max((q for q in progs if num(q) >= 0), key=lambda q: len(progs[q]), default=None)
    if ref is None or len(progs) < 2: continue
    lines = []
    for q, items in progs.items():
        if q == ref: continue
        common = [k for k in items if k in progs[ref]]
        if not common: continue
        rr = float(np.exp(np.mean([np.log(items[k] / progs[ref][k]) for k in common])))
        lines.append((rr, f"{name_of(q)} ({q}): {rr:.2f} — {np.mean([items[k] for k in common]):.3f} проти "
                          f"{np.mean([progs[ref][k] for k in common]):.3f}, записів {len(common)}"))
    if not lines: continue
    out.append(f"- **{name_of(ref)} ({ref})**, записів {len(progs[ref])}, відстань {np.mean(list(progs[ref].values())):.3f}:")
    for _, l in sorted(lines): out.append('    - ' + l)
text = '\n'.join(out)
print(text)
if md_out: open(md_out, 'w', encoding='utf-8').write(text + '\n')
