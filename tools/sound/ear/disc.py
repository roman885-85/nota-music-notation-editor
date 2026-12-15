# -*- coding: utf-8 -*-
"""Різнилка «живе / синтез» на вкладеннях CLAP (ear.py): логістична регресія, перевірка — п'єса цілком поза навчанням
(leave-one-piece-out). Друкує AUC і середню ймовірність «живого» за умовами, інструментами й варіантами звуку.
   python -I disc.py вкладення.jsonl [--save різнилка.npz]"""
import json, sys
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import roc_auc_score

rows = [json.loads(l) for l in open(sys.argv[1])]
X, y, grp, cond, inst = [], [], [], [], []
for r in rows:
    piece = r['name'].split('-')[1] if r['name'].startswith(('ph-', 'csd-', 'trios-', 'aalto-')) else r['name']
    for e in r['emb']:
        X.append(e); y.append(1 if r['cond'] == 'real' else 0); grp.append(r['set'] + ':' + piece)
        cond.append(r['cond']); inst.append(r['inst'])
X = np.array(X, dtype=np.float32); y = np.array(y); grp = np.array(grp)
print(len(X), 'вікон;', y.sum(), 'живих;', len(set(grp)), "п'єс")
prob = np.zeros(len(X))
for g in sorted(set(grp)):
    tr, te = grp != g, grp == g
    sc = StandardScaler().fit(X[tr])
    # живих вікон менше — ваги класів зрівнюємо
    clf = LogisticRegression(C=0.05, max_iter=3000, class_weight='balanced').fit(sc.transform(X[tr]), y[tr])
    prob[te] = clf.predict_proba(sc.transform(X[te]))[:, 1]
print("AUC (п'єса поза навчанням): %.3f" % roc_auc_score(y, prob))
kind = np.array(['real' if c == 'real' else 'syn' if c == 'triossyn' else 'gm' if c.startswith('ours:-') else 'ours'
                 for c in cond])
for k in ['real', 'ours', 'gm', 'syn']:
    m = kind == k
    if m.any(): print(f'  {k:5s} P(живе) = {prob[m].mean():.3f}  (вікон {m.sum()})')
print('\nінструмент'.ljust(19) + 'живе    наше     GM  синт.TRIOS')
inst = np.array(inst)
for i in sorted(set(inst)):
    f = lambda k: ('%6.3f' % prob[(inst == i) & (kind == k)].mean()) if ((inst == i) & (kind == k)).any() else '    — '
    print(i.ljust(18), f('real'), f('ours'), f('gm'), f('syn'))
print('\nваріант: P(живе)')
cond = np.array(cond)
for i in sorted(set(inst)):
    parts = []
    for c in sorted(set(cond[inst == i])):
        if c == 'real': continue
        m = (inst == i) & (cond == c)
        parts.append(f'{c.replace("ours:", "")} {prob[m].mean():.2f}')
    print(i.ljust(18), ', '.join(parts))
if '--save' in sys.argv:
    sc = StandardScaler().fit(X)
    clf = LogisticRegression(C=0.05, max_iter=3000, class_weight='balanced').fit(sc.transform(X), y)
    np.savez(sys.argv[sys.argv.index('--save') + 1], mean=sc.mean_, scale=sc.scale_, coef=clf.coef_[0], b=clf.intercept_)
