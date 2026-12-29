# -*- coding: utf-8 -*-
"""Рендери проти живого запису ТИХ САМИХ нот (вкладення — ear.py):  python -I pairs.py emb.jsonl [варіант…]
Два різні питання:
  живе — P(живе) різнилки, навченої на ІНШИХ інструментах (v2n45-all.jsonl: оркестр, хор, фортепіано), — чи схоже взагалі на
         гру людини; запис живого тут теж стоїть, для порівняння;
  пари — різнилка вчиться саме на цих парах «живий запис — варіант», перевірка — на п'єсі поза навчанням: AUC 0,5 — не
         відрізнити, 1 — завжди видно; і відстань вкладень варіанта від живого проти відстані між сусідніми вікнами живого."""
import collections, json, os, sys
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.preprocessing import StandardScaler
DATA = os.environ.get('EAR_DATA', os.path.expanduser('~/Documents/nota-omr/sound/ear'))
rows = [json.loads(l) for l in open(sys.argv[1])]
cond = lambda r: r['cond'].replace('ours:', '')
piece = lambda r: r['name'][3:].split('_')[1] if r['set'] == 'GS' else r['name']      # GuitarSet: одну п'єсу грають шестеро
kind = lambda r: 'супровід' if r['name'].endswith('comp') else 'соло' if r['name'].endswith('solo') else 'усі'
unit = lambda a: a / np.linalg.norm(a, axis=-1, keepdims=True)


def train(rs, good):
    X = np.array([e for r in rs for e in r['emb']]); y = np.array([int(good(r)) for r in rs for _ in r['emb']]); sc = StandardScaler().fit(X)
    clf = LogisticRegression(C=.05, max_iter=3000, class_weight='balanced').fit(sc.transform(X), y)
    return lambda r: clf.predict_proba(sc.transform(np.array(r['emb'])))[:, 1]


ask = train([json.loads(l) for l in open(f'{DATA}/v2n45-all.jsonl')], lambda r: r['cond'] == 'real'); P = collections.defaultdict(list)
for r in rows: P[cond(r), kind(r)] += list(ask(r))
print('P(живе):')
for c in sorted({c for c, _ in P}): print('  ', c.ljust(16), *(f'{k} {np.mean(P[c, k]):.3f}' for k in ('соло', 'супровід', 'усі') if P[c, k]))
print('пари:'); R = {r['name']: unit(np.array(r['emb'])) for r in rows if cond(r) == 'real'}
w = [d for a in R.values() if len(a) > 1 for d in 1 - (a[:-1] * a[1:]).sum(1)]
for c in sys.argv[2:] or sorted({cond(r) for r in rows} - {'real'}):
    S = [r for r in rows if cond(r) in ('real', c)]; p, y = [], []
    for k in sorted({piece(r) for r in S}):
        f = train([r for r in S if piece(r) != k], lambda r: cond(r) == 'real')
        for r in S:
            if piece(r) == k: q = f(r); p += list(q); y += [int(cond(r) == 'real')] * len(q)
    d = [x for r in rows if cond(r) == c and r['name'] in R for x in 1 - (unit(np.array(r['emb'])) * R[r['name']]).sum(1)]
    print('  ', c.ljust(16), f'AUC {roc_auc_score(y, p):.3f}, відстань {np.mean(d):.3f} (сусідні вікна живого {np.mean(w):.3f}), вікон {len(p) // 2}')
