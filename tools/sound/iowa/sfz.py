# -*- coding: utf-8 -*-
"""Розмітка SFZ із нарізки slice.py — для sfz_to_sf2.mjs (інструменти сайту, tools/sound/iowa/README.md).

    python sfz.py <тека нарізки> <назва> [--bounds 48,80] [--strings 55,62,69,76] [--bright 0] [--lambda 1]
                  [--dyns pp,mf,ff] [--range 55-103] [--mintone 1.5]

Три шари сили: pp, mf, ff. Межі — між силами, якими грає Nota (lib/nota/midi.ts DYN_VELOCITY: pp 32, p 43, mp 54,
mf 68, f 86, ff 108): записи pp грають pp і p, mf — mp і mf, ff — f і гучніше (--bounds 48,80: метричний наголос
±1,5 дБ не перекидає p і mp в інший шар, а ноти без динаміки — DEFAULT_VELOCITY 72 — лишаються в mf і на сильній
долі: 72 × 1,09 = 78,5).
Кожна клавіша — свій запис (нота не «тягнеться» з сусідньої, як у банках з записом через 3–4 півтони); клавіш,
яких немає в наборі, торкається найближчий запис (lokey/hikey — до середини між записами).
Дублі однієї ноти (смичкові: та сама висота на різних струнах) вибираємо так, щоб тембр не стрибав між сусідніми
нотами (алгоритм Вітербі, як tinysol_sfz.py сайту): ціна переходу — різниця «портрета» тембру (сила перших 12
гармонік) і гучності, ціна дубля — висока позиція на струні (--strings: відкриті струни, від найнижчої), відкрита
струна (без вібрато звучить інакше), відхилення яскравості від --bright, короткий тон (--mintone: у скрипки Айови
mf на струні мі в третій октаві — ноти по 0,7 с, далі шум кімнати; петлі там ніде стати). pp і ff тягнуться ще й до
вибраного mf. Дубль, коротший за 0,6 × mintone, поступається сусідній клавіші того самого шару (±1 півтон) чи тій
самій ноті з іншого шару.
Висота запису виправляється (tune — заміряне відхилення з slice.py: у флейти Айови на ff верх вищий на 30–60 центів)."""
import json, os, sys
import numpy as np

BOUNDS = (48, 80)


def arg(name, default=None):
    return sys.argv[sys.argv.index('--' + name) + 1] if '--' + name in sys.argv else default


def timbre(a, b):
    """Різниця «портретів» тембру: сила гармонік, дБ (тихіші за −40 дБ не рахуємо; нижчі гармоніки важать більше)."""
    d = w = 0.0
    for k, (x, y) in enumerate(zip(a['bands'], b['bands'])):
        if x is None or y is None or max(x, y) < -40:
            continue
        wk = 1 / (1 + 0.25 * k)
        d += wk * abs(max(x, -45) - max(y, -45))
        w += wk
    return d / w if w else 0.0


def dist(a, b):
    return timbre(a, b) + 0.25 * abs(a['level'] - b['level'])


def main():
    src, name = sys.argv[1], sys.argv[2]
    bounds = tuple(int(v) for v in arg('bounds', '%d,%d' % BOUNDS).split(','))
    bright = float(arg('bright', 0))
    lam = float(arg('lambda', 1))
    dyns = arg('dyns', 'pp,mf,ff').split(',')
    rng = tuple(int(v) for v in arg('range').split('-')) if arg('range') else (0, 127)
    opens = [int(v) for v in arg('strings').split(',')] if arg('strings') else None
    mintone = float(arg('mintone', 1.5))
    tone = lambda t: t.get('tone', t['dur'])
    slices = json.load(open(os.path.join(src, 'slices.json')))
    takes = {}
    for t in slices:
        if t['dyn'] in dyns and rng[0] <= t['key'] <= rng[1]:
            takes.setdefault(t['dyn'], {}).setdefault(t['key'], []).append(t)
    # Яскравість дубля відносно середньої лінії шару (медіана центру спектра в межах ±3 півтонів), в октавах.
    for by_key in takes.values():
        keys = sorted(by_key)
        for k in keys:
            med = float(np.median([np.log2(t['cen']) for kk in keys if abs(kk - k) <= 3 for t in by_key[kk]]))
            for t in by_key[k]:
                t['z'] = float(np.log2(t['cen']) - med)

    def string_pos(t):
        if not opens or not t['string']:
            return None
        # Струна з назви (sulG) → відкрита струна: найближча знизу відкрита з тією самою назвою ноти.
        pc = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}[t['string']]
        cand = [o for o in opens if o % 12 == pc and o <= t['key']]
        return t['key'] - max(cand) if cand else None

    def unary(t, anchor=None):
        c = lam * 6 * abs(t['z'] - bright)
        pos = string_pos(t)
        if pos is not None:
            c += 0.8 * max(0, pos - 7) + (4 if pos == 0 else 0)
        if anchor is not None:
            c += 0.35 * timbre(t, anchor)
        # Нерівна нота: сплеск після атаки понад 6 дБ і наголос на початку понад 8 дБ (slice.py swell, accent).
        c += max(0.0, t.get('swell', 0) - 6) + 0.5 * max(0.0, t.get('accent', 0) - 8)
        return c + 10 * max(0.0, mintone - tone(t))

    def viterbi(by_key, anchors=None):
        keys = sorted(by_key)
        cost, back = [], []
        for i, k in enumerate(keys):
            cur = [unary(t, anchors.get(k) if anchors else None) for t in by_key[k]]
            if i == 0:
                cost.append(cur)
                back.append([0] * len(cur))
                continue
            prev = by_key[keys[i - 1]]
            gap = k - keys[i - 1]
            row, brow = [], []
            for t, u in zip(by_key[k], cur):
                cands = [cost[-1][p] + dist(prev[p], t) / gap for p in range(len(prev))]
                p = int(np.argmin(cands))
                row.append(cands[p] + u)
                brow.append(p)
            cost.append(row)
            back.append(brow)
        j = int(np.argmin(cost[-1]))
        path = {}
        for i in range(len(keys) - 1, -1, -1):
            path[keys[i]] = by_key[keys[i]][j]
            j = back[i][j]
        return path

    chosen = {}
    for dyn in [d for d in ('mf', 'pp', 'ff') if d in takes]:
        chosen[dyn] = viterbi(takes[dyn], chosen.get('mf') if dyn != 'mf' else None)
    # Короткий дубль (петлі ніде стати) чи дубль зі сплеском понад 15 дБ: клавішу бере сусідня того самого шару, а коли
    # й сусіди такі — та сама нота з іншого шару (гучність шарів однакова, --match; різниться лише тембр).
    short = lambda t: tone(t) < 0.6 * mintone or t.get('swell', 0) > 15
    for dyn, path in chosen.items():
        dropped, swapped = [], []
        for k in sorted(path):
            if not short(path[k]):
                continue
            if any(kk in path and not short(path[kk]) for kk in (k - 1, k + 1)):
                del path[k]
                dropped.append(k)
                continue
            for other in ('mf', 'ff', 'pp'):
                if other != dyn and other in chosen and k in chosen[other] and not short(chosen[other][k]):
                    path[k] = chosen[other][k]
                    swapped.append(k)
                    break
        if dropped or swapped:
            print('%s %s: короткий тон чи сплеск — клавіші %s бере сусідня, %s — з іншого шару' % (name, dyn, dropped or '-', swapped or '-'))
    # Ноти, яких у шарі немає (у валторни Айови pp записано лише Bb1–B1 і C4–F5): не тягнути запис через октаву,
    # а взяти ту саму ноту з сусіднього шару (спершу mf) — гучність шарів однакова (--match), різниться лише тембр.
    every = sorted({k for p in chosen.values() for k in p})
    for dyn, path in chosen.items():
        borrowed = []
        for k in every:
            if k in path or min(abs(k - kk) for kk in path) <= 2:
                continue
            for other in ('mf', 'ff', 'pp'):
                if other != dyn and other in chosen and k in chosen[other]:
                    path[k] = chosen[other][k]
                    borrowed.append(k)
                    break
        if borrowed:
            print('%s %s: позичено з інших шарів %d нот (%d–%d)' % (name, dyn, len(borrowed), borrowed[0], borrowed[-1]))
    present = [d for d in ('pp', 'mf', 'ff') if d in chosen]
    lines = ['// %s — University of Iowa MIS (theremin.music.uiowa.edu; «without restrictions»); tools/sound/iowa/sfz.py' % name]
    for i, dyn in enumerate(present):
        lo = 1 if i == 0 else {'mf': bounds[0] + 1, 'ff': bounds[1] + 1}[dyn]
        hi = 127 if i == len(present) - 1 else {'pp': bounds[0], 'mf': bounds[1]}[dyn]
        lines.append('<group> lovel=%d hivel=%d' % (lo, hi))
        path = chosen[dyn]
        keys = sorted(path)
        jumps = [dist(path[a], path[b]) for a, b in zip(keys[:-1], keys[1:])]
        strings = {}
        for t in path.values():
            strings[t['string'] or '-'] = strings.get(t['string'] or '-', 0) + 1
        print('%s %s: нот %d (%d–%d), стрибок тембру між сусідніми: середній %.1f, найбільший %.1f; струни %s' % (
            name, dyn, len(keys), keys[0], keys[-1], np.mean(jumps) if jumps else 0, np.max(jumps) if jumps else 0, strings))
        for n, k in enumerate(keys):
            t = path[k]
            lk = 0 if n == 0 else (keys[n - 1] + k) // 2 + 1
            hk = 127 if n == len(keys) - 1 else (k + keys[n + 1]) // 2
            lines.append('<region> sample=%s lokey=%d hikey=%d pitch_keycenter=%d tune=%d' % (t['file'], lk, hk, k, -round(t['cents'])))
    open(os.path.join(src, name + '.sfz'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    json.dump({d: {str(k): t['file'] for k, t in p.items()} for d, p in chosen.items()},
              open(os.path.join(src, name + '-takes.json'), 'w'), indent=0)


if __name__ == '__main__':
    main()
