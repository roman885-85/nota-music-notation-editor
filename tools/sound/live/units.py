# -*- coding: utf-8 -*-
# Ноти з живого виконання: кожна нота музиканта — окремий уривок запису (початок, кінець, висота, гучність, вібрато,
# чи зв'язана з сусідніми). Сам запис не міняється; тут лише «де в ньому що».
#   python -I units.py <регексп записів> <вихід.json> [--refs refs-live.json]
# Поля уривка: rec (запис), wav, p (клавіша), t/d (за розміткою), s/e (межі, с), on (коли звук розгорнувся до −6 дБ), hold (доки він тримається),
# jp/jn (зв'язана з попередньою / наступною), ip/in (інтервал до сусідніх), tune (центи), vib (ц), rate (Гц), lev (дБ, К),
# cen (яскравість, Гц), sure (певність висоти), dirt (скільки чужої ноти на початку), wave (хвилі гучності, дБ),
# g0/g1 (межі пауз довкола ноти), room (рівень довгої паузи після ноти), alien (частка чужої ноти всередині).
import json, os, re, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import soundfile as sf
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import prep

HOP, WIN = 0.005, 0.02
CHUNK, EDGE = float(os.environ.get('UNITS_CHUNK', 120)), 8.0


def tone(x, sr, f):
    """Частка енергії вікна на гармоніках f (0…1)."""
    n = len(x)
    if n < 256:
        return 0.0
    S = np.abs(np.fft.rfft(x * np.hanning(n), 8 * n)) ** 2
    F = np.fft.rfftfreq(8 * n, 1 / sr)
    band = (F > 150) & (F < 6000)
    w = max(sr / n * 1.2, 0.03 * f)
    on = np.zeros(len(F), bool)
    for k in range(1, int(6000 / f) + 1):
        on |= np.abs(F - k * f) < w
    return float(S[band & on].sum() / (S[band].sum() + 1e-20))


def quick(x, sr, f):
    """Висота короткої ноти, де автокореляції замало звуку: сума гармонік. Повертає центи від f або None, коли сильніша
    інша нота (півтон і далі)."""
    if len(x) < 0.045 * sr:
        return None
    n = 1 << 16
    S = np.abs(np.fft.rfft(x * np.hanning(len(x)), n)) ** 0.6
    F = sr / n

    def score(c, w):
        r = 0.0
        for h in range(1, 11):
            q = h * f * 2 ** (c / 1200)
            if q > 9000:
                break
            r += S[int(q * 2 ** (-w / 1200) / F):int(q * 2 ** (w / 1200) / F) + 2].max() * 0.86 ** (h - 1)
        return r

    far = max(score(100 * k, 45) for k in range(-13, 14) if k)
    if far > 1.02 * score(0, 45):
        return None
    c = np.arange(-60, 61, 5)
    return float(c[int(np.argmax([score(q, 4) for q in c]))])


def switch(m, sr, t, fa, fb, a, b):
    """Мить, коли звук переходить із висоти fa на fb (с): по гармоніках, яких немає в іншої ноти; вікно 40 мс, крок 5 мс."""
    w = int(max(0.04, 3 / min(fa, fb)) * sr)
    own = lambda f, g: [k * f for k in range(1, 9) if k * f < 7000 and min(abs(k * f / (q * g) - 1) for q in range(1, 40)) > 0.035]
    A, B = own(fa, fb), own(fb, fa)
    if not A or not B:
        return None
    n = np.arange(w) / sr
    win = np.hanning(w)
    basis = lambda fs: np.array([np.exp(-2j * np.pi * f * n) * win for f in fs])
    BA, BB = basis(A), basis(B)
    r = []
    ts = np.arange(a, b, 0.005)
    for c in ts:
        i = int(c * sr) - w // 2
        q = m[i:i + w]
        if i < 0 or len(q) < w:
            r.append(-1)
            continue
        ea, eb = (np.abs(BA @ q) ** 2).sum(), (np.abs(BB @ q) ** 2).sum()
        r.append(1 if eb > ea else -1)
    r = np.array(r)
    for i in range(len(r)):
        if r[i] > 0 and (r[i:i + 7] > 0).all():
            return float(ts[i])
    return None


def comb(S, F, f):
    """Сила ноти f у спектрах S (рядки) — сума гармонік."""
    r = np.zeros(len(S))
    for h in range(1, 9):
        c = h * f
        if c > 7000:
            break
        r = r + S[:, int(c * 0.985 / F):int(c * 1.015 / F) + 2].max(1) * 0.86 ** (h - 1)
    return r


def trim(U, m, sr):
    """Межі зв'язаних нот — там, де висота справді міняється: у хвості не лишається початку наступної ноти запису, а на
    початку — кінця попередньої. alien — частка звуку всередині уривка, де сильніша сусідня нота."""
    hz = lambda p: 440 * 2 ** ((p - 69) / 12)
    N, F = 8192, sr / 8192
    for u in U:
        P = [q for q in (u['p'] - u['ip'] if u['ip'] is not None else u['p'], u['p'] + u['inn'] if u['inn'] is not None else u['p'])]
        u['alien'] = 0.0
        c = (max(u['on'], u['s']) + min(u['e'], u['t'] + u['d'])) / 2
        z = min(0.25, 0.5 * (u['e'] - u['s']))
        if not u.get('sung') and u['sure'] >= 0.6 and quick(m[int(max(0, c - z) * sr):int((c + z) * sr)], sr, hz(u['p'])) is None:
            u['sure'] = 0.0
            continue
        w = int(max(0.034, 3.5 / hz(min(P + [u['p']]))) * sr)
        h = 0.005 * sr
        i0 = int(u['s'] * sr) - w // 2
        n = int((u['e'] - u['s']) / 0.005) + 1
        at = lambda i: i0 + int(round(i * h))
        ok = [i for i in range(n) if at(i) >= 0 and at(i) + w <= len(m)]
        near = [i for i in ok if i < 32 or i > n - 44]
        if len(near) < 6:
            continue
        S = np.abs(np.fft.rfft(np.stack([m[at(i):at(i) + w] for i in near]) * np.hanning(w), N, axis=1)) ** 0.6
        own = comb(S, F, hz(u['p']))
        a = own > comb(S, F, hz(P[0])) if P[0] != u['p'] else np.ones(len(near), bool)
        b = own > comb(S, F, hz(P[1])) if P[1] != u['p'] else np.ones(len(near), bool)
        if u['jn'] and hz(u['p']) > 180:          # розмітка буває неточна: у хвості шукаємо й будь-яку іншу ноту
            b &= own * 1.12 > np.max([comb(S, F, hz(u['p'] + k)) for k in range(-13, 14) if abs(k) > 1], 0)
        run = lambda q: q[:-2] & q[1:-1] & q[2:]
        first, last = np.where(run(a))[0], np.where(run(b))[0]
        if not len(first) or not len(last) or near[last[-1] + 2] - near[first[0]] < 8:
            u['sure'] = 0.0                       # своєї ноти в уривку майже немає
            continue
        s1 = u['s'] + near[first[0]] * 0.005 if first[0] else u['s']
        e1 = u['s'] + near[last[-1] + 2] * 0.005 if last[-1] + 3 < len(near) else u['e']
        u['alien'] = round(float(1 - (a & b)[first[0]:last[-1] + 3].mean()), 2)
        if u.get('sung'):                         # хвиля вібрато сама торкається сусідньої клавіші — це не чужа нота
            u['alien'] = round(1 - u['sure'], 2)
        if e1 - s1 < 0.05 or e1 < u['t'] + 0.6 * u['d'] or s1 > u['t'] + 0.4 * u['d']:       # грається не те, що в розмітці
            u['sure'] = 0.0
            continue
        u['s'], u['e'] = round(min(s1, max(u['s'], u['t'] + 0.5 * u['d'])), 4), round(e1, 4)
        u['on'], u['hold'] = round(max(u['on'], u['s']), 4), round(min(u['hold'], u['e']), 4)
    return U


def gaps(notes, U):
    """Скільки в записі чути між нотами: g0 — звідки тягнеться пауза перед нотою (попередня вже відзвучала), g1 — доки
    пауза після неї. Там вдих, клапани, смичок і повітря кімнати — їх чути й у живій грі."""
    T = np.array([n['t'] for n in notes])
    E = np.array([n['t'] + n['d'] for n in notes])
    for u in U:
        b, a = E[T < u['t'] - 0.01], T[T > u['t'] + 0.01]
        u['g0'] = round(min(u['s'], (float(b.max()) + 0.2) if len(b) else 0.05), 4)
        u['g1'] = round(max(u['e'], (float(a.min()) - 0.04) if len(a) else u['e'] + 0.5), 4)
    return U


def air(U, x, sr):
    """Межі пауз — без чужих звуків: де в «паузі» чути тон (нерозмічена нота, інший інструмент), там вона кінчається.
    room — рівень довгої паузи й найгучніше місце в ній проти самої ноти (дБ, К)."""
    k = prep.kweight(x, sr)
    n = int(0.04 * sr)
    lv = lambda z: 10 * np.log10((z ** 2).mean() + 1e-14)
    for u in U:
        body = k[int(u['on'] * sr):int(max(u['on'] + 0.05, u['t'] + u['d'] - 0.05) * sr)]
        if len(body) < 0.03 * sr:
            u['g0'], u['g1'] = u['s'], u['e']
            continue
        ref = lv(body)

        def frames(a, b):
            z, q = x[int(a * sr):int(b * sr)], k[int(a * sr):int(b * sr)]
            c = prep.clarity(z, sr, n)
            return c, np.array([lv(q[i * n:i * n + n]) for i in range(len(c))]) - ref

        if u['s'] - u['g0'] > 0.06:
            c, e = frames(u['g0'], u['s'] - 0.03)
            bad = np.where((c > 0.85) & (e > -32) | (e > -12))[0]
            if len(bad):
                u['g0'] = round(min(u['s'], u['g0'] + (bad[-1] + 1) * 0.04 + 0.02), 4)
        if u['g1'] - u['e'] > 0.06:
            c, e = frames(u['e'], u['g1'])
            low = np.minimum.accumulate(e) if len(e) else e
            bad = np.where(((c > 0.85) & (e > -32) | (e > -12)) & ((np.arange(len(e)) * 0.04 > 0.25) | (e > low + 5)))[0]
            if len(bad):
                u['g1'] = round(max(u['e'], u['e'] + bad[0] * 0.04 - 0.02), 4)
            if u['g1'] - u['e'] > 0.35:
                q = e[4:int((u['g1'] - u['e']) / 0.04)]
                if len(q):
                    u['room'] = [round(float(np.median(q)), 1), round(float(q.max()), 1)]
    return U


def parts(it):
    """Довгий запис (партія симфонії — пів години) — частинами по CHUNK с: у пам'яті лише кілька хвилин звуку, тож
    процесів можна стільки, скільки ядер. Частина — (запис, від, до): ноти з початком у цих межах."""
    dur = sf.info(it['real']).duration
    if dur <= 2 * CHUNK:
        return [(it, 0.0, 1e9)]
    T = np.array([n['t'] for n in it['notes']])
    return [(it, float(a), float(a + CHUNK)) for a in np.arange(0, dur, CHUNK) if ((T >= a) & (T < a + CHUNK)).any()]


def one(job):
    it, a, b = job                                # звук береться із запасом EDGE с по обидва боки, часи всередині — від його початку
    info = sf.info(it['real'])
    i0 = int(max(0.0, a - EDGE) * info.samplerate)
    off = i0 / info.samplerate
    x, sr = sf.read(it['real'], start=i0, frames=max(0, min(info.frames - i0, int((b + EDGE - off) * info.samplerate))), always_2d=True)
    m = x.mean(1)
    del x
    k = prep.kweight(m, sr)
    env = prep.envelope(m, sr, HOP, WIN)          # центр вікна — i·HOP + WIN/2
    at = lambda t: int(round((t - WIN / 2) / HOP))
    N = sorted((dict(n, t=n['t'] - off, own=a <= n['t'] < b) for n in it['notes'] if a - EDGE <= n['t'] < b + EDGE), key=lambda n: (n['t'], n['p']))
    out = []
    for i, n in enumerate(N):
        if not n['own']:
            continue
        t, d, p = n['t'], n['d'], n['p']
        others = [q for q in N[max(0, i - 6):i + 7] if q is not n]
        if any(min(q['t'] + q['d'], t + d) - max(q['t'], t) > 0.06 for q in others):
            continue                               # подвійні ноти — не беремо
        prev = N[i - 1] if i else None
        nxt = N[i + 1] if i + 1 < len(N) else None
        gp = t - (prev['t'] + prev['d']) if prev else 9
        gn = nxt['t'] - (t + d) if nxt else 9
        jp, jn = gp < 0.05, gn < 0.05
        f = 440 * 2 ** ((p - 69) / 12)
        a, b = max(0, at(t - 0.06)), at(t + min(0.12, d * 0.4))
        if a >= len(env) - 4:
            continue
        core = env[at(t + min(0.08, d * 0.3)):max(at(t + min(0.08, d * 0.3)) + 3, at(t + d - min(0.05, d * 0.2)))]
        if not len(core):
            continue
        body = np.percentile(core, 75)
        # Початок: найтихіша мить довкола вступу (зняття смичка чи зміна пальця). Чи була перед нотою тиша — за звуком, а не
        # за розміткою: музикант часто веде звук далі, ніж написано.
        a = max(0, at(max(t - 0.12, (prev['t'] + prev['d'] * 0.6) if prev else 0)))
        z = env[a:max(a + 3, b)]
        i0 = int(np.argmin(z))
        dip = float(z[i0] - body)
        if jp and prev['p'] != p and dip > -18:
            sw = switch(m, sr, t, 440 * 2 ** ((prev['p'] - 69) / 12), f, t - min(0.12, prev['d'] * 0.5), t + min(0.15, d * 0.5))
            if sw is not None:
                a = max(0, at(sw - 0.03))
                z = env[a:max(a + 3, at(sw + 0.035))]
                i0 = int(np.argmin(z))
                dip = float(z[i0] - body)
        if dip < -18:
            i0 = int(np.where(z < max(z[i0] + 3, body - 28))[0][-1])
        s = (a + i0) * HOP + WIN / 2
        if jn:
            a2, b2 = at(t + d - min(0.08, d * 0.3)), at(t + d + 0.06)
            e = (a2 + int(np.argmin(env[a2:b2]))) * HOP + WIN / 2 if b2 > a2 else t + d
        else:
            lim = min(t + d + 0.5, nxt['t'] - 0.03 if nxt else 1e9)
            z = env[at(t + d * 0.7):at(lim)]
            dn = np.where(z < body - 30)[0]
            e = at(t + d * 0.7) * HOP + (dn[0] if len(dn) else len(z)) * HOP
        if e - s < 0.05:
            continue
        w = env[at(s + 0.01):at(e)]
        on = s + int(np.argmax(w > body - 6)) * HOP if len(w) else t
        up = np.where(w > body - 6)[0]
        hold = s + 0.01 + (int(up[-1]) + 1) * HOP if len(up) else e       # доки звук тримається, далі музикант його завершує
        seg = m[int((s + 0.05) * sr):int((e - 0.03) * sr)]
        tr = prep.f0track(seg, sr, f) if len(seg) > 0.06 * sr else np.zeros((0, 2))
        ok = tr[:, 1] > 0.75 if len(tr) else np.zeros(0, bool)
        tune = vib = rate = 0.0
        cents = []
        sure = float(ok.mean()) if len(ok) else 0.0
        if n.get('f0'):                            # спів: висоту з широким вібрато вже заміряно (vocalset_refs.py)
            tune, vib, rate, sure = (float(n['f0'][q]) for q in ('tune', 'vib', 'rate', 'sure'))
            ok = np.zeros(0, bool)
        elif ok.sum() < 4 or sure < 0.6 and d <= 0.25:
            L = e - s
            q = quick(m[int((s + min(0.03, L * 0.25)) * sr):int((e - min(0.015, L * 0.1)) * sr)], sr, f)
            tune, sure = (q, 0.65) if q is not None else (0.0, 0.0)
        if ok.sum() >= 4:
            c = np.interp(np.arange(len(tr)), np.where(ok)[0], tr[ok, 0])
            tune = float(np.median(c))
            cents = c
            if len(c) > 30:
                r = c - np.polyval(np.polyfit(np.arange(len(c)), c, 2), np.arange(len(c)))
                vib = float(np.percentile(r, 95) - np.percentile(r, 5))
                S = np.abs(np.fft.rfft(r * np.hanning(len(r)), 2048)); F = np.fft.rfftfreq(2048, 0.01); q = (F > 3.5) & (F < 9)
                rate = float(F[q][np.argmax(S[q])])
        z = k[int((s + min(0.06, d * 0.25)) * sr):int((e - min(0.05, d * 0.2)) * sr)]
        lev = float(10 * np.log10((z ** 2).mean() + 1e-14)) if len(z) else -120.0
        S = np.abs(np.fft.rfft(seg * np.hanning(len(seg)))) ** 2 if len(seg) > 256 else np.zeros(2)
        F = np.fft.rfftfreq(max(2, len(seg)), 1 / sr)[:len(S)]
        cen = float((F * S).sum() / (S.sum() + 1e-30))
        dirt = 0.0
        if jp and prev and prev['p'] != p:
            q = m[int(s * sr):int((s + 0.045) * sr)]
            dirt = tone(q, sr, 440 * 2 ** ((prev['p'] - 69) / 12)) - tone(q, sr, f)
        slow = np.std(core - np.polyval(np.polyfit(np.arange(len(core)), core, 1), np.arange(len(core)))) if len(core) > 20 else 0.0
        out.append(dict(rec=it['name'], wav=it['real'], sr=sr, p=p, t=round(t, 4), d=round(d, 4), s=round(s, 4), e=round(e, 4), on=round(on, 4), hold=round(min(hold, e), 4),
                        jp=bool(jp), jn=bool(jn), dip=round(dip, 1), slow=round(float(on - s), 3), ip=(p - prev['p']) if prev and jp else None, inn=(nxt['p'] - p) if nxt and jn else None,
                        tune=round(tune, 1), vib=round(vib, 1), rate=round(rate, 1), lev=round(lev, 2), cen=round(cen), sure=round(sure, 2),
                        dirt=round(dirt, 2), wave=round(float(slow), 2), **({'sung': 1} if n.get('f0') else {})))
    del k, env
    trim(out, m, sr)
    air(gaps(N, out), prep.highpass(prep.lowcut(m, it['name'], sr), 120, sr), sr)             # гул кімнати — не «чужий тон»
    for u in out:
        for q in ('t', 's', 'e', 'on', 'hold', 'g0', 'g1'):
            u[q] = round(u[q] + off, 4)
    return out


if __name__ == '__main__':
    args = sys.argv[1:]
    refs = args[args.index('--refs') + 1] if '--refs' in args else prep.HOME + 'audit2/refs-live.json'
    items = [i for i in json.load(open(refs)) if re.search(args[0], i['name'])]
    jobs = [j for i in items for j in parts(i)]
    read = lambda j: (min(sf.info(j[0]['real']).duration, j[2] + EDGE) - max(0.0, j[1] - EDGE)) * sf.info(j[0]['real']).samplerate
    big = max([read(j) for j in jobs] or [1])     # найбільший шматок звуку, семплів
    with ProcessPoolExecutor(max(1, min(12, int(5e9 / (big * 8 * 7))))) as ex:      # 7 копій звуку на процес, разом до 5 ГБ
        U = [u for r in ex.map(one, jobs) for u in r]
    json.dump(U, open(args[1], 'w'))
    g = [u for u in U if u['sure'] > 0.7]
    print(f"{len(items)} записів, {sum(len(i['notes']) for i in items)} нот → {len(U)} уривків, чистих за висотою {len(g)}; зв'язаних {sum(u['jp'] for u in g)}; "
          f"гучність {np.percentile([u['lev'] for u in g], 5):.0f}…{np.percentile([u['lev'] for u in g], 95):.0f} дБ; центи {np.percentile([u['tune'] for u in g], 10):.0f}…{np.percentile([u['tune'] for u in g], 90):.0f}; "
          f"бруд >0 у {np.mean([u['dirt'] > 0 for u in g if u['jp']]):.0%} зв'язаних")
