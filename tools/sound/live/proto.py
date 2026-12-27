# -*- coding: utf-8 -*-
# Проба: скласти партію з нот живого виконання (units.py) — до того, як робити з них банк. Для кожної ноти береться
# уривок тієї самої висоти, схожої довжини й тієї самої зв'язаності з ІНШИХ п'єс (сама п'єса — ніколи), уривки
# стикуються коротким перехресним згасанням. Нічого не додається.
# Кожна нота має власний початок і власне закінчення — перехід до наступної ноти, знятий смичок, видих; довжина
# підганяється посередині, у тягнутому звуці. Перед нотою після паузи лишається вдих чи дотик смичка.
#   python -I proto.py <units.json> <регексп записів> <тека exp-…> <варіант> [--sec 30] [--refs файл] [--src регексп] [--mix 3] [--jobs 4]
# Записи — по пів години, тож у пам'ять береться лише уривок потрібної ноти, а процесів — не більше --jobs (26.12 шість
# інструментів по 8 процесів із цілими записами зайняли б десятки гігабайтів).
import json, os, re, subprocess, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import soundfile as sf
from scipy.interpolate import CubicSpline
from scipy.signal import resample_poly
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import prep

args = sys.argv[1:]
opt = lambda k, d=None: args[args.index(k) + 1] if k in args else d
SR = 48000
SEC = float(opt('--sec', '30'))
REFS = opt('--refs', prep.HOME + 'audit2/refs-live.json')
A440 = float(opt('--tune', '0'))
XF = float(opt('--xf', '0.02'))         # згасання на стику нот, с
REST = float(opt('--rest', '0.06'))     # паузи не порожні: вдихи, клапани, кімната — з записів; число — згасання, с; 0 — тиша
NORM = float(opt('--norm', '0.75'))
OWN = float(opt('--own', '1'))        # яку частку власної інтонації музиканта (до 15 центів) лишати
JOBS = int(opt('--jobs', '4'))
MIX = float(opt('--mix', '3'))        # ціна переходу до іншого музиканта (поле grp, pool.py) посеред фрази
_wav = {}


def wav(path):
    if path not in _wav:
        _wav[path] = sf.SoundFile(path)
    return _wav[path]


def cut(f, a, b):
    """Семпли a…b запису, моно."""
    a = min(max(0, a), f.frames)
    f.seek(a)
    return f.read(max(0, min(b, f.frames) - a), always_2d=True).mean(1)


def piece(name, path):
    """Твір запису. URMP — за назвою, а не за номером: той самий твір там буває в кількох складах, і частина партій — той
    самий запис (38 і 39 — «Jerusalem»), тож інакше «проба» зіграла б живу партію сама собою."""
    q = name.split('-')
    if q[0] == 'ur':
        return os.path.basename(os.path.dirname(path)).split('_')[1]
    if q[0] in ('cs', 'csd'):        # хор CSD: «cs-locus-soprano» (csd_refs.py) і «csd-LocusIste-soprano-…» — той самий твір
        return 'csd:' + next((k for k in ('locus', 'rossinyol', 'nino') if k in q[1].lower()), q[1])
    return q[1] if q[0] in ('kr', 'br') else name


def pick(notes, U, W=None):
    """Вітербі: ціна уривка + ціна стику. W — усі живі записи інструмента: звідти береться клавіша, якої в U немає."""
    by, wide = {}, {}
    for u in U:
        by.setdefault(u['p'], []).append(u)
    for u in W or U:
        wide.setdefault(u['p'], []).append(u)
    good = lambda u: u['sure'] >= 0.6 and u.get('alien', 0) < 0.3
    cand = []
    for i, n in enumerate(notes):
        prev, nxt = (notes[i - 1] if i else None), (notes[i + 1] if i + 1 < len(notes) else None)
        jp = prev is not None and n['t'] - prev['t'] - prev['d'] < 0.05
        jn = nxt is not None and nxt['t'] - n['t'] - n['d'] < 0.05
        ip = n['p'] - prev['p'] if jp else None
        c = []
        # та сама клавіша або сусідні (до тону); немає — те саме з усіх живих записів; далі — лише край діапазону
        near = [(dp, u) for r in range(3) for dp in {-r, r} for u in by.get(n['p'] + dp, []) if good(u)]
        for r in range(0 if not near else 99, 25):
            near += [(dp, u) for dp in {-r, r} for u in wide.get(n['p'] + dp, []) if good(u)]
            if r >= 2 and near:
                break
        for dp, u in near:
            have, need = min(u['d'], u['e'] - u['s'], u['hold'] - u['s'] + 0.05), n['d']
            z = 3.0 * abs(dp)
            z += 1.2 * max(0, np.log2(have / need)) if have >= need else 9 * np.log2(need / have) + 1
            z += (max(0, -15 - u['dip']) * 0.25 + max(0, u['dip'] + 2) * 0.4 + (0 if u['jp'] else 0.8)) if jp else max(0, u['dip'] + 16) * 0.6
            z += (0.8 if jn else 2.5) * (u['jn'] != jn)
            if jn and u['jn'] and u['inn'] is not None:
                z += 0.4 * (np.sign(nxt['p'] - n['p']) != np.sign(u['inn'])) + 0.05 * abs(abs(nxt['p'] - n['p']) - abs(u['inn']))
            if jp and u['jp'] and ip is not None:
                z += 0.8 * (np.sign(ip) != np.sign(u['ip'])) + 0.1 * abs(abs(ip) - abs(u['ip']))
            z += 4 * max(0, u['dirt']) + 12 * u.get('alien', 0)
            z += 0.05 * max(0, abs(u['tune'] - TUNE) - 12)
            z += 0.4 * max(0, u['wave'] - 3)
            z += 6 * max(0, (u['e'] - u['hold']) / need - 0.3) if jn and u['jn'] else 0       # гасне задовго до наступної ноти
            z += 0.2 * max(0, -8 - u['lev'])          # ледь чутна: довелося б піднімати разом із шумом
            c.append((z, u))
        c.sort(key=lambda q: q[0])
        cand.append(c[:14])
    cost, back = [np.array([z for z, _ in cand[0]])], []
    for i in range(1, len(cand)):
        M = np.zeros((len(cand[i]), len(cand[i - 1])))
        for a, (za, ua) in enumerate(cand[i]):
            for b, (zb, ub) in enumerate(cand[i - 1]):
                j = 3.0 * abs(np.log2(max(200, ua['cen']) / max(200, ub['cen'])) - 0.3 * (ua['p'] - ub['p']) / 12)
                j += 0.10 * abs(ua['lev'] - ub['lev'])
                if ub.get('dipn') is not None and ua['jp']:
                    j += 0.08 * abs(max(-30, ub['dipn']) - max(-30, ua['dip']))      # легато до легато, язик до язика
                same = ua['rec'] == ub['rec']
                j += 0 if same else 0.6
                j += MIX if ua.get('grp') != ub.get('grp') else 0
                if same and 0 < ua['t'] - ub['t'] < ub['d'] + 0.06:
                    j -= 2.5                     # справжня пара сусідніх нот з одного смичка
                if ua is ub:
                    j += 6
                M[a, b] = j
        tot = cost[-1][None, :] + M
        b = tot.argmin(1)
        back.append(b)
        cost.append(tot.min(1) + np.array([z for z, _ in cand[i]]))
    k = int(cost[-1].argmin())
    path = [k]
    for b in reversed(back):
        k = int(b[k])
        path.append(k)
    return [cand[i][k][1] for i, k in enumerate(reversed(path))]


def seam(m, sr, f, p, q):
    """Точна мить біля q (у межах періоду), де хвиля найближча до хвилі біля p. Повертає (мить, схожість 0…1)."""
    w, r = int(0.02 * sr), int(0.55 * sr / f) + 1
    if p - w < 0 or p + w > len(m) or q - w - r < 0 or q + w + r > len(m):
        return q, 0.0
    a = m[p - w:p + w]
    z = m[q - w - r:q + w + r]
    c = np.correlate(z, a, 'valid')
    e = np.sqrt(np.convolve(z * z, np.ones(2 * w), 'valid')[:len(c)] * (a @ a)) + 1e-12
    k = int(np.argmax(c / e))
    return q - r + k, float(c[k] / e[k])


def level(m, sr, c):
    q = m[max(0, c - int(0.02 * sr)):c + int(0.02 * sr)]
    return 10 * np.log10((q * q).mean() + 1e-14) if len(q) else -140.0


def glue(m, parts, X):
    """Склеїти уривки [(від, до), …] одного запису короткими перехресними згасаннями (довжина X)."""
    h = X // 2
    r = np.linspace(0, np.pi / 2, 2 * h)
    out = None
    for i, (a, b) in enumerate(parts):
        a1, b1 = (a - h if i else a), (b + h if i + 1 < len(parts) else b)
        z = m[max(0, a1):b1].copy()
        if out is None:
            out = z
            continue
        n = min(2 * h, len(z), len(out))
        g = np.sin(r[:n] if n == 2 * h else np.linspace(0, np.pi / 2, n)) ** 2
        out[-n:] = out[-n:] * (1 - g) + z[:n] * g
        out = np.concatenate([out, z[n:]])
    return out


def shape(m, sr, f, on, rel, end, need):
    """Уривок потрібної довжини: від початку до rel — рівно need, далі власне закінчення ноти (rel…end). Зайве
    вирізається з тягнутого звуку, нестача добирається повтором його шматків — щоразу інших, — а стики стоять там, де
    хвиля й гучність збігаються. Повертає список уривків для glue()."""
    lo, hi = min(on + int(0.045 * sr), rel), rel - int(0.012 * sr)
    d = rel - need
    step = int(0.008 * sr)
    if abs(d) < 0.004 * sr:
        return [(0, end)]
    if d > 0:
        best = None
        for p in range(lo, hi - d + 1, step):
            q, c = seam(m, sr, f, p, p + d)
            z = (1 - c) * 6 + 0.25 * abs(level(m, sr, p) - level(m, sr, q))
            if best is None or z < best[0]:
                best = (z, p, q)
        if best is None:                          # нота коротша за атаку уривка: стик — одразу перед закінченням
            p = max(int(0.01 * sr), need - int(0.012 * sr))
            best = (0, p, seam(m, sr, f, p, p + d)[0])
        return [(0, best[1]), (best[2], end)]
    d, room = -d, hi - lo
    if room < 0.05 * sr:
        return [(0, end)]
    k = int(np.ceil(d / (0.6 * room)))
    L = int(d / k)
    C = []
    for e1 in range(lo + L, hi, step):
        s1, c = seam(m, sr, f, e1, e1 - L)
        C.append(((1 - c) * 6 + 0.25 * abs(level(m, sr, e1) - level(m, sr, s1)), s1, e1))
    if not C:
        return [(0, end)]
    C.sort()
    use = []
    for z, s1, e1 in C:                          # різні місця, щоб повтор не впізнавався
        if len(use) < k and all(abs(e1 - u[1]) > 0.04 * sr for u in use):
            use.append((s1, e1))
    n = len(use)
    use += [use[i % n] for i in range(k - n)]
    parts, at = [], 0
    for s1, e1 in sorted(use, key=lambda q: q[1]):
        if e1 > at + 0.02 * sr:
            parts.append((at, e1))
            at = s1
    return parts + [(at, end)]


def chain(U):
    """Кінець зв'язаної ноти — та сама мить, де в записі починається наступна; dipn — наскільки там тихшає."""
    by = {}
    for u in U:
        by.setdefault(u['wav'], []).append(u)
        u.setdefault('g0', u['s'])
        u.setdefault('g1', u['e'])
        u.setdefault('hold', u['e'])
    for L in by.values():
        L.sort(key=lambda u: u['t'])
        for u, v in zip(L, L[1:]):
            if u['jn'] and abs(v['t'] - u['t'] - u['d']) < 0.06 and v['s'] - u['s'] > 0.05:
                u['dipn'] = v['dip']
                if abs(v['s'] - u['e']) < 0.015 or v['s'] < u['e']:
                    u['e'] = v['s']


def rooms(U, lev0, base0):
    """Довгі рівні паузи в записах — для пауз, довших за ті, що є біля самих нот."""
    R = [u for u in U if 'room' in u]
    if not R:
        return []
    mid = np.median([u['room'][0] for u in R])
    good = [u for u in R if u['room'][0] < mid + 3 and u['room'][1] < mid + 9] or R
    good.sort(key=lambda u: u['e'] - u['g1'])
    return [(u['wav'], u['e'] + 0.15, u['g1'], 10 ** (((lev0 - u['lev']) * NORM + base0 - u.get('base', 0)) / 20)) for u in good[:12]]


def fill(y, floor, a, b):
    """Пауза a…b (с), яку не вкрили звуки біля самих нот: справжня тиша між фразами з тих самих записів."""
    i = int(a * 7) % len(floor) if floor else 0
    while floor and b - a > 0.02:
        path, f0, f1, g = floor[i % len(floor)]
        i += 1
        rec = wav(path)
        sr = rec.samplerate
        n = min(f1 - f0, b - a + 2 * REST)
        q = prep.highpass(cut(rec, int(f0 * sr), int((f0 + n) * sr)), 150, sr) * g
        if sr != SR:
            q = np.interp(np.arange(0, len(q) - 1, sr / SR), np.arange(len(q)), q)
        h = min(int(REST * SR), len(q) // 3)
        if h < 8:
            break
        r = np.sin(np.linspace(0, np.pi / 2, h)) ** 2
        q[:h] *= r
        q[-h:] *= r[::-1]
        p = int((a - REST / 2) * SR)
        q, p = (q[-p:], 0) if p < 0 else (q, p)
        y[p:p + len(q)] += q[:max(0, len(y) - p)]
        a += n - REST


def head(u, joined):
    """Звідки брати ноту: після паузи — з самого початку, а в зв'язаній партії довгий м'який вступ не потрібен."""
    return u['s'] if u['jp'] or not joined else max(u['s'], u['on'] - 0.025)


def play(it):
    global TUNE
    notes = [dict(n) for n in it['notes'] if n['t'] < SEC - 0.5]
    notes = [n for n in notes if not any(abs(q['t'] - n['t']) < 0.05 and q['p'] > n['p'] for q in notes)]
    src = opt('--src', '.')
    W = [u for u in ALL if piece(u['rec'], u['wav']) != piece(it['name'], it['real'])]
    U = [u for u in W if re.search(src, u['rec'])]
    if '--self' in args:                          # перевірка самої склейки: партія з власних нот, кожна на своєму місці
        U = [u for u in ALL if u['rec'] == it['name']]
        notes = [n for n in notes if any(abs(u['t'] - n['t']) < 0.002 and u['p'] == n['p'] for u in U)]
    TUNE = float(np.median([u['tune'] for u in U if u['sure'] > 0.8 and u['d'] > 0.3]))
    lev0 = float(np.median([u['lev'] for u in U if u['d'] > 0.2]))
    base0 = float(np.median([u.get('base', 0) for u in U]))               # різні записи — до однієї гучності
    chosen = [next(u for u in U if abs(u['t'] - n['t']) < 0.002 and u['p'] == n['p']) for n in notes] if '--self' in args else pick(notes, U, W)
    y = np.zeros(int((SEC + 2) * SR))
    vs = np.median([n.get('v', 80) for n in notes])
    H = int(XF / 2 * SR)
    quiet, floor = None, rooms(U, lev0, base0) if REST and '--self' not in args else None
    LOW = prep.LOWCUT.get(re.sub(r'\d$', '', it['name'].split('-')[-1]), 30)
    for i, (n, u) in enumerate(zip(notes, chosen)):
        rec = wav(u['wav'])
        sr = rec.samplerate
        prv, nxt = (notes[i - 1] if i else None), (notes[i + 1] if i + 1 < len(notes) else None)
        jn = nxt is not None and nxt['t'] - n['t'] - n['d'] < 0.05
        jp = prv is not None and n['t'] - prv['t'] - prv['d'] < 0.05
        # межі ноти в партії: початок уривка — за його розміткою; кінець — де вступає наступна
        start = n['t'] + (head(u, jp) - u['t'])
        stop = nxt['t'] + (head(chosen[i + 1], True) - chosen[i + 1]['t']) if jn else n['t'] + n['d']
        dev = u['tune'] - TUNE if abs(u['tune'] - TUNE) < 15 else 0.0        # власна інтонація музиканта — як є (--own)
        ratio = 2 ** ((n['p'] - u['p'] - (u['tune'] - OWN * dev) / 100 + A440 / 100) / 12)
        if '--self' in args and '--tuned' not in args:
            ratio = 1.0
        k = sr * ratio / SR                       # семплів запису на семпл виходу
        h = int(H * k) + 2
        us = head(u, jp)
        a0, on, e = int(us * sr), int((u['on'] - us) * sr), int((u['e'] - us) * sr)
        if jn and not u['jn']:                    # музикант тут закінчив ноту, а в партії вона веде далі — без загасання
            e = min(e, max(on + int(0.05 * sr), int((min(u['hold'], u['t'] + u['d']) - us) * sr)))
        off = min(a0, h)                          # запас перед початком — для згасання на стику
        m = cut(rec, a0 - off, a0 + e + h + int(0.3 * sr))
        on, e = on + off, min(e + off, len(m) - h - 1)
        f = 440 * 2 ** ((u['p'] - 69) / 12)
        if u['jn'] == jn:
            rel = e - int(0.045 * sr) if jn else int((min(u['hold'], u['t'] + u['d'] - 0.03) - 0.03 - us) * sr) + off
            rel = min(max(on + int(0.03 * sr), rel), e - int(0.012 * sr))
            tail = (e - rel) if jn else 0.06 * sr * ratio
            end = e
        else:                                     # закінчення іншого роду: зрізається посеред тягнутого звуку
            rel = end = e - int(0.05 * sr)
            tail = 0
        need = int((stop - start) * sr * ratio - tail) + off
        parts = shape(m, sr, f, on, max(rel, int(0.03 * sr)), end, max(need, off + int(0.03 * sr)))
        cutoff = jn or u['jn']
        if cutoff:                                # запас після кінця — для згасання на стику
            parts[-1] = (parts[-1][0], min(end + h, len(m)))
        x = glue(m, parts, int(min(0.03, 0.25 * max(0.05, stop - start)) * sr))
        gain = 1.0 if '--self' in args else 10 ** (((lev0 - u['lev']) * NORM + base0 - u.get('base', 0)) / 20) * 10 ** ((n.get('v', 80) - vs) * 0.10 / 20)
        pre = 0
        if REST and not jp and not u['jp']:
            # перед нотою після паузи — те, що було чути перед нею в музиканта: вдих, клапан, смичок торкнувся струни
            room = start - (quiet if quiet is not None else 0) + REST
            q = cut(rec, max(0, int(u['g0'] * sr), a0 - off - int(max(0, room) * k * SR)), a0 - off)
            if len(q) > 0.03 * sr:
                x, pre = np.concatenate([q, x]), len(q)
        if REST and not jp:
            fill(y, floor, quiet or 0.0, start - (off + pre) / k / SR)
        post = 0
        if REST and not cutoff:                   # після ноти — тиша тієї самої кімнати, доки не вступить наступна
            room = (nxt['t'] if nxt else SEC + 1) - n['t'] - n['d']
            q = cut(rec, a0 + e - off, a0 + e - off + max(0, min(int(room * k * SR), int((u['g1'] - u['e']) * sr))))
            if len(q) > 0.03 * sr:
                x, post = np.concatenate([x[:-1], q]), len(q)
        if '--self' not in args:                  # нижче самої ноти — гул кімнати; але й корпус струнних, тож не надто високо
            x = prep.highpass(x, min(0.75 * f, 1.3 * LOW), sr)
        # стала зміна висоти (кілька центів — строй; клавіша без запису — сусідня)
        t = np.arange(0, (len(x) - 2) / k) * k
        z = CubicSpline(np.arange(len(x)), x)(t) if len(x) > 8 else np.interp(t, np.arange(len(x)), x)
        z = z * gain
        fi = 2 * H if jp else int((REST if pre else 0.008) * SR)
        fo = 2 * H if jn else int(0.055 * SR) if cutoff else int((REST if post else 0.03) * SR)
        fi, fo = min(fi, len(z) // 3), min(fo, len(z) // 2)
        z[:fi] *= np.sin(np.linspace(0, np.pi / 2, fi)) ** 2
        z[-fo:] *= np.cos(np.linspace(0, np.pi / 2, fo)) ** 2
        p0 = int(round(start * SR - (off + pre) / k))
        if p0 < 0:
            z, p0 = z[-p0:], 0
        y[p0:p0 + len(z)] += z[:max(0, len(y) - p0)]
        quiet = None if jn else (p0 + len(z)) / SR - (REST or 0)
    if REST and quiet is not None:
        fill(y, floor, quiet, SEC + 1)
    same = sum(1 for a, b in zip(chosen, chosen[1:]) if a['rec'] == b['rec'] and 0 < b['t'] - a['t'] < a['d'] + 0.06)
    far = sum(abs(n['p'] - u['p']) > 2 for n, u in zip(notes, chosen))
    lent = sum(not re.search(src, u['rec']) for u in chosen)
    info = f"{it['name']}: {len(notes)} нот, зсунуто на півтон+ {sum(n['p'] != u['p'] for n, u in zip(notes, chosen))} (далі тону {far}), з інших записів {lent}, коротші за потрібне {sum(u['d'] < n['d'] * 0.95 for n, u in zip(notes, chosen))}, справжніх пар {same}"
    return it['name'], y[:int(SEC * SR)], info


def out(job):
    name, y, folder, v = job
    f = f'{folder}/{name}__exp-{v}.f32'
    os.makedirs(folder + '/mp3', exist_ok=True)
    y = prep.lowcut(y, name)
    y = y / (np.abs(y).max() + 1e-9) * 0.5
    s = np.stack([y, y], 1)
    if '--dry' not in args:
        s = hall(s)
    s.astype(np.float32).tofile(f)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', f, '-c:a', 'libmp3lame', '-b:a', '192k', f'{folder}/mp3/{name}__exp-{v}.mp3'], check=True)
    os.replace(f, f'{prep.HOME}live-build/diag/{name}__{v}.f32') if '--dry' in args else os.remove(f)


def hall(y):
    from scipy.signal import butter, fftconvolve, sosfilt
    ir, sr = sf.read(os.path.dirname(os.path.abspath(__file__)) + '/../../../public/soundfonts/nota-church-ir-v2.wav', dtype='float64', always_2d=True)
    if ir.shape[1] == 1:
        ir = np.repeat(ir, 2, 1)
    g = np.gcd(sr, 48000)
    ir = resample_poly(ir, 48000 // g, sr // g, axis=0)
    ir = ir * 0.00125 / max(np.sqrt((ir ** 2).sum() / ir.size), 0.000125) * 44100 / 48000
    sos = butter(2, 180, 'highpass', fs=48000, output='sos')
    o = y.copy()
    for c in range(2):
        o[:, c] += 0.42 * fftconvolve(sosfilt(sos, y[:, c]), ir[:, c])[:len(y)]
    return o


ALL = json.load(open(args[0]))
chain(ALL)
if __name__ == '__main__':
    items = [i for i in json.load(open(REFS)) if re.search(args[1], i['name'])]
    for i in items:
        if not any(n['t'] < SEC - 0.5 for n in i['notes']):
            print(f"{i['name']}: у перших {SEC:.0f} с нот немає — пропущено")
    items = [i for i in items if any(n['t'] < SEC - 0.5 for n in i['notes'])]
    with ProcessPoolExecutor(JOBS) as ex:
        R = list(ex.map(play, items))
        for _, _, info in R:
            print(info)
        list(ex.map(out, [(n, y, args[2], args[3]) for n, y, _ in R]))
