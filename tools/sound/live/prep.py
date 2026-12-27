# -*- coding: utf-8 -*-
# Живі записи окремих нот → WAV і takes.json для bank.ts. Запис НЕ переробляється: ні вирівнювання гучності, ні
# підтягування атаки, ні еквалайзера, ні доданого вібрато — усе, що чути, зіграв музикант (власник 15.12 і 26.12:
# «нужны не генераторы а живые звуки», «используй высококачественные семплы настоящих инструментов и они должны играть»).
#
#   python prep.py <інструмент> <тека результату> [--take 2] [--report]
#
# Що робиться з кожним записом:
#   1. відрізається тиша перед звуком (лишається 15 мс);
#   2. стала поправка строю — ОДНЕ число на весь запис (центи до найближчої ноти), вібрато не чіпаємо;
#   3. стала гучність — ОДНЕ число на весь запис, щоб сусідні ноти не стрибали;
#   4. петля — лише в самому кінці тягнутого звуку (2–3,5 с, стик 0,5–0,8 с): нота, коротша за запис, грає запис як є,
#      від початку до кінця; петля потрібна тільки нотам, довшим за 5–6 с.
#
# Дублі. TinySOL (IRCAM, CC BY 4.0) має кожну ноту на 1–4 струнах. Беремо не «першу струну», а шлях по нотах (алгоритм
# Вітербі): живе вібрато в записі, не відкрита струна, низька позиція, рівний тембр від ноти до ноти.
# --take 2 — другий набір: інші записи тих самих нот (повторена нота не звучить двічі тим самим записом).
import csv, json, os, re, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import soundfile as sf
from scipy.signal import butter, lfilter, sosfiltfilt

HOME = os.path.expanduser('~/Documents/nota-omr/sound/')
TINY = HOME + 'tinysol/'
# Межі сил удару — між силами, якими грає Nota (lib/nota/midi.ts DYN_VELOCITY).
BOUNDS = {'pp': (1, 56), 'mf': (57, 85), 'ff': (86, 127)}
INST = {
    # назва: (тека TinySOL, відкриті струни 1c…4c, вага вібрато)
    'violin': ('Strings/Violin', [76, 69, 62, 55], 1.0),
    'viola': ('Strings/Viola', [69, 62, 55, 48], 1.0),
    'cello': ('Strings/Violoncello', [57, 50, 43, 36], 1.0),
    'contrabass': ('Strings/Contrabass', [43, 38, 33, 28], 0.6),
}
NOTE = {'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11}
VERSION = 4  # змінився замір — старий кеш не брати


def workers(paths, copies=5, budget=5e9, top=12):
    """Скільки процесів запустити, коли кожен тримає в пам'яті цілий запис (float64, copies копій): найдовші записи разом —
    не більше budget байтів. Партія симфонії триває пів години; 16 таких процесів зайняли б десятки гігабайтів."""
    big = sorted((sf.info(p).frames * sf.info(p).channels * 8 * copies for p in paths), reverse=True)
    n = 1
    while n < min(top, len(big)) and sum(big[:n + 1]) < budget:
        n += 1
    return n


# Нижче найнижчої ноти інструмента в записах — лише гул кімнати й мікрофонної стійки.
LOWCUT = {'violin': 150, 'viola': 100, 'cello': 50, 'doublebass': 32, 'flute': 200, 'oboe': 180, 'clarinet': 110, 'bassoon': 45, 'horn': 60,
          'trumpet': 125, 'trombone': 50, 'tuba': 30,
          # хорові партії (csd_refs.py) і сольні голоси: нижче найнижчої ноти партії — гул і поштовхи мікрофона в руці
          'soprano': 180, 'alto': 150, 'tenor': 100, 'bass': 65,
          # сольні голоси VocalSet (vocalset_refs.py): співачка — від сі малої (247 Гц), співак — від ля-дієз великої (117 Гц)
          'voicefemale': 180, 'voicemale': 85}


def lowcut(y, name, sr=48000):
    """Зрізати гул нижче нот інструмента; name — назва запису чи інструмента («ur-08-1-flute», «violin1»)."""
    return highpass(y, LOWCUT.get(re.sub(r'\d$', '', name.split('-')[-1]), 30), sr)


def highpass(y, f, sr=48000):
    return sosfiltfilt(butter(4, f, 'highpass', fs=sr, output='sos'), y) if len(y) > 64 else y


def clarity(x, sr, n):
    """Періодичність кадрів довжини n: 1 — тон, менше 0,5 — шум."""
    r = []
    for i in range(0, len(x) - n, n):
        z = x[i:i + n] - x[i:i + n].mean()
        c = np.fft.irfft(np.abs(np.fft.rfft(z, 2 * n)) ** 2)[:n]
        c = c / (c[0] + 1e-12) / (1 - np.arange(n) / n + 1e-9)
        r.append(c[int(sr / 2000):int(sr / 70)].max())
    return np.array(r)


def midi(name):
    m = re.match(r'([A-G]#?)(-?\d)$', name)
    return NOTE[m.group(1)] + 12 * (int(m.group(2)) + 1)


def kweight(x, sr):
    """Зважування К (ITU-R BS.1770) — гучність, як її чути; коефіцієнти для 48 кГц, на 44,1 — похибка < 0,3 дБ."""
    y = lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585], x)
    return lfilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621], y)


def f0track(m, sr, f, hop=0.01):
    """Висота кожні 10 мс (центи від ноти) і певність: автокореляція на кількох періодах, без двозначності."""
    P = sr / f
    k = max(1, min(6, int(round(0.012 * f))))
    N = int(sr * max(0.03, 4 / f))
    h = int(sr * hop)
    L0, L1 = max(2, int((k - 0.45) * P)), int((k + 0.45) * P) + 2
    out = []
    for i in range(0, len(m) - N - L1, h):
        a = m[i:i + N]
        s = m[i:i + N + L1]
        c = np.correlate(s[L0:], a, 'valid')
        q = np.sqrt((a @ a) * np.convolve(s[L0:] ** 2, np.ones(N), 'valid')[:len(c)] + 1e-14)
        r = c / q
        j = int(np.argmax(r))
        if 0 < j < len(r) - 1:
            y0, y1, y2 = r[j - 1:j + 2]
            d = (y0 - y2) / (2 * (y0 - 2 * y1 + y2) - 1e-12)
            out.append((1200 * np.log2(k * sr / (L0 + j + d) / f), r[j]))
        else:
            out.append((np.nan, 0.0))
    return np.array(out).reshape(-1, 2)


def envelope(x, sr, hop=0.01, win=0.03):
    w = int(sr * win)
    pre = np.concatenate([[0], np.cumsum(x * x)])
    n = max(1, int((len(x) - w) / (sr * hop)))
    i = np.round(np.arange(n) * hop * sr).astype(int)       # крок — точно hop: на 44,1 кГц 5 мс — не ціле число семплів
    return 10 * np.log10((pre[i + w] - pre[i]) / w + 1e-14)


def analyse(job):
    path, key = job
    x, sr = sf.read(path, always_2d=True)
    m = x.mean(1)
    f = 440 * 2 ** ((key - 69) / 12)
    env = envelope(m, sr)
    body = np.percentile(env, 80)
    on = int(np.argmax(env > body - 25))          # початок звуку
    full = on + int(np.argmax(env[on:] > body - 6))  # звук розгорнувся
    late = np.where(env > body - 7)[0][-1]         # далі музикант уже завершує ноту
    a, b = on * 0.01 + 0.3, late * 0.01
    seg = m[int(a * sr):int(b * sr)]
    tr = f0track(seg, sr, f)
    ok = tr[:, 1] > 0.8 if len(tr) else np.zeros(0, bool)
    vib = rate = share = 0.0
    tune = 0.0
    if ok.sum() > 60:
        c = np.interp(np.arange(len(tr)), np.where(ok)[0], tr[ok, 0])
        tune = float(np.median(c))
        slow = np.convolve(np.pad(c, 25, 'edge'), np.ones(51) / 51, 'valid')
        d = c - slow
        S = np.abs(np.fft.rfft(d * np.hanning(len(d)), 4096)) ** 2
        F = np.fft.rfftfreq(4096, 0.01)
        band = (F > 3.8) & (F < 8)
        rate = float(F[band][np.argmax(S[band])])
        share = float(S[band].sum() / (S[(F > 1) & (F < 30)].sum() + 1e-12))
        vib = float(np.percentile(d, 95) - np.percentile(d, 5))
    # «Портрет» тембру — сила перших 12 гармонік.
    s = m[int((on * 0.01 + 0.35) * sr):int(min(late * 0.01, on * 0.01 + 2.6) * sr)]
    S = np.abs(np.fft.rfft(s * np.hanning(len(s)))) ** 2
    F = np.fft.rfftfreq(len(s), 1 / sr)
    hs = [S[(F >= f * k * 0.9715) & (F <= f * k * 1.0293)].sum() if f * k < 12000 else 0 for k in range(1, 13)]
    top = max(hs) + 1e-30
    # Гучність, як її чути в звичайній ноті: 0,1–1,5 с від початку.
    k = kweight(m, sr)
    q = k[int((on * 0.01 + 0.1) * sr):int((on * 0.01 + 1.5) * sr)]
    # Початок ноти дрібно (вікно 20 мс, крок 5 мс): коли звук дійшов до половини своєї звичайної гучності (0,3–1,2 с), і
    # на скільки нота далі наростає сама (довгий смичок TinySOL на pp у скрипки — до +9 дБ).
    fine = envelope(m, sr, 0.005, 0.02)
    at = lambda sec: int((on * 0.01 + sec) / 0.005)
    ref = float(np.median(fine[at(0.3):at(1.2)]))
    from_ = max(0, at(-0.03))
    six = from_ + int(np.argmax(fine[from_:] > ref - 6))
    kenv = envelope(k, sr, 0.05, 0.4)
    kat = lambda sec: int((on * 0.01 + sec) / 0.05)
    early = 10 * np.log10(np.mean(10 ** (kenv[kat(0.2):kat(1.2)] / 10)) + 1e-14)
    rest_ = kenv[kat(1.2):max(kat(1.2) + 2, int((late * 0.01 - 0.5) / 0.05))]
    # Нерівність, яку слухач почує як огріх: провал гучності всередині ноти.
    inner = env[full:late]
    slow = np.convolve(np.pad(inner, 15, 'edge'), np.ones(31) / 31, 'valid')
    return {
        'on': on * 0.01, 'full': full * 0.01, 'late': late * 0.01, 'dur': len(m) / sr, 'vib': vib, 'rate': rate,
        'share': share, 'tune': tune, 'sure': float(ok.mean()) if len(ok) else 0.0,
        'loud': float(10 * np.log10((q ** 2).mean() + 1e-14)),
        'hs': [float(10 * np.log10(h / top + 1e-6)) if h else None for h in hs],
        'dip': float(np.median(slow) - np.min(slow)) if len(slow) else 0.0,
        'six': six * 0.005 + 0.01, 'swell': float(rest_.max() - early) if len(rest_) else 0.0,
        'cen': float((F * S).sum() / (S.sum() + 1e-30)),
    }


def load(inst):
    """Усі записи інструмента з вимірами (кеш — поруч із результатом)."""
    root, opens, _ = INST[inst]
    d = os.path.join(TINY, root, 'ordinario')
    cache = os.path.join(HOME, 'live-build', f'{inst}-features-v{VERSION}.json')
    files = []
    for fn in sorted(os.listdir(d)):
        m = re.match(r'[A-Za-z]+-ord-([A-G]#?-?\d)-(pp|mf|ff)-([A-Za-z0-9]+)-([A-Za-z0-9]+)\.wav$', fn)
        if m:
            files.append((fn, midi(m.group(1)), m.group(2), m.group(3), m.group(4)))
    if os.path.exists(cache):
        feats = json.load(open(cache))
    else:
        os.makedirs(os.path.dirname(cache), exist_ok=True)
        with ProcessPoolExecutor(16) as ex:
            feats = dict(zip([f[0] for f in files], ex.map(analyse, [(os.path.join(d, f[0]), f[1]) for f in files], chunksize=4)))
        json.dump(feats, open(cache, 'w'))
    takes = {}
    for fn, key, dyn, string, tune in files:
        s = re.match(r'(\d)c', string)
        pos = key - opens[int(s.group(1)) - 1] if s else 0
        takes.setdefault(dyn, {}).setdefault(key, []).append(dict(feats[fn], file=os.path.join(d, fn), key=key, dyn=dyn, string=string, pos=pos, retuned=tune.startswith('R')))
    return takes


def timbre(a, b):
    d = w = 0.0
    for k, (x, y) in enumerate(zip(a['hs'], b['hs'])):
        if x is None or y is None or max(x, y) < -40:
            continue
        wk = 1 / (1 + 0.25 * k)
        d += wk * abs(max(x, -45) - max(y, -45))
        w += wk
    return d / w if w else 0.0


def lively(t):
    """Живе вібрато музиканта в записі: 0 — рівний звук, 1 — звичайне вібрато (від 18 центів розмаху)."""
    return min(1.0, t['vib'] / 18) * min(1.0, t['share'] / 0.5) if t['sure'] > 0.5 else 0.5


def cost(t, wvib, anchor=None):
    c = 9 * wvib * (1 - lively(t))
    c += 8 if t['pos'] == 0 else 0                 # відкрита струна: без вібрато й дзвінкіша за сусідів
    c += 0.7 * max(0, t['pos'] - 9)                 # високі позиції на товстих струнах — глухіші
    c += 14 if t['retuned'] else 0                  # нота, зроблена зсувом сусідньої
    c += 1.2 * max(0, t['dip'] - 3)                 # провал гучності посеред ноти
    c += 4 * max(0, 4.5 - (t['late'] - t['on']))    # коротка
    c += 1.5 * max(0, t['swell'] - 2.5)             # сама наростає посеред ноти: у партитурі це був би чужий відтінок
    c += 25 * max(0, t['six'] - t['on'] - 0.12)     # смичок довго розганяється: нота запізнюється
    if anchor is not None:
        c += 0.35 * timbre(t, anchor)
    return c


def path(by_key, wvib, anchors=None, taken=()):
    keys = sorted(by_key)
    costs, back = [], []
    for i, k in enumerate(keys):
        cur = [cost(t, wvib, anchors.get(k) if anchors else None) + (40 if t['file'] in taken else 0) for t in by_key[k]]
        if i == 0:
            costs.append(cur)
            back.append([0] * len(cur))
            continue
        prev = by_key[keys[i - 1]]
        row, br = [], []
        for j, t in enumerate(by_key[k]):
            c = [costs[-1][p] + (timbre(prev[p], t) + 0.25 * abs(prev[p]['loud'] - t['loud'])) / (k - keys[i - 1]) for p in range(len(prev))]
            p = int(np.argmin(c))
            row.append(c[p] + cur[j])
            br.append(p)
        costs.append(row)
        back.append(br)
    j = int(np.argmin(costs[-1]))
    out = {}
    for i in range(len(keys) - 1, -1, -1):
        out[keys[i]] = by_key[keys[i]][j]
        j = back[i][j]
    return out


def loop_at_end(m, sr, f, t):
    """Петля в кінці тягнутого звуку: пара місць, де збігаються хвиля, гучність і висота (фаза вібрато)."""
    end = int((t['late'] - 0.08) * sr)
    begin = int((t['full'] + 0.4) * sr)
    span = (end - begin) / sr
    if span < 1.2:
        return None
    env = envelope(m, sr, 0.01, 0.06)
    tr = f0track(m, sr, f)
    cents = np.where(tr[:, 1] > 0.6, tr[:, 0], np.nan)
    cents = np.interp(np.arange(len(cents)), np.where(~np.isnan(cents))[0], cents[~np.isnan(cents)]) if (~np.isnan(cents)).sum() > 10 else np.zeros(len(cents))
    best = None
    H = int(0.01 * sr)
    want = min(3.0, span * 0.62)
    lo, hi = max(1.0, want - 0.9), min(3.6, span - 0.25)
    near = lambda a, i: a[min(len(a) - 1, max(0, i))]
    for e in range(end, max(begin + int(lo * sr), end - int(0.8 * sr)), -2 * H):
        for L in np.arange(lo, hi, 0.02):
            s = e - int(L * sr)
            if s < begin:
                break
            i, j = s // H, e // H
            w = 12  # 120 мс довкола стику: рівень, висота і їхній хід мають збігтися
            de = np.mean([abs(near(env, i + q) - near(env, j + q)) for q in range(-w, w + 1, 3)])
            dc = np.mean([abs(near(cents, i + q) - near(cents, j + q)) for q in range(-w, w + 1, 3)])
            sc = de + dc / 6 + 0.35 * (end - e) / sr + 0.25 * abs(L - want)
            if best is None or sc < best[0]:
                best = (sc, s, e)
    if best is None:
        return None
    _, s, e = best
    # Точний стик: у межах ± періоду — найбільша схожість хвилі.
    P = sr / f
    W = int(max(2 * P, 0.012 * sr))
    ref = m[e - W:e + W]
    r = range(max(W, int(s - P)), int(s + P) + 1)
    sim = [np.dot(ref, m[q - W:q + W]) / (np.linalg.norm(ref) * np.linalg.norm(m[q - W:q + W]) + 1e-12) for q in r]
    s = r[int(np.argmax(sim))]
    return s, e, float(max(sim)), float(best[0])


def bake(job):
    """Записати WAV: запис як є, лише стик петлі плавний."""
    t, out, gain = job
    x, sr = sf.read(t['file'], always_2d=True)
    m = x.mean(1)
    f = 440 * 2 ** ((t['key'] - 69) / 12) * 2 ** (t['tune'] / 1200)
    a = max(0, int((t['on'] - 0.015) * sr))
    lp = loop_at_end(m, sr, f, t)
    name = os.path.splitext(os.path.basename(t['file']))[0].replace('#', 's') + '.wav'
    if lp is None:
        # Коротка нота без рівної частини — грає до свого кінця.
        y = x[a:].copy()
        s = e = None
        sim = 0
    else:
        s, e, sim, _ = lp
        X = int(min(0.8, (e - s) / sr * 0.35) * sr)
        X = min(X, s - int(t['full'] * sr) - 1)
        y = x.copy()
        th = np.linspace(0, np.pi / 2, X)[:, None]
        u, v = x[e - X:e], x[s - X:s]
        rho = float(np.clip((u * v).sum() / (np.sqrt((u ** 2).sum() * (v ** 2).sum()) + 1e-12), -0.5, 1))
        c1, c2 = np.cos(th), np.sin(th)
        y[e - X:e] = (u * c1 + v * c2) / np.sqrt(c1 ** 2 + c2 ** 2 + 2 * rho * c1 * c2)
        y = y[a:e + 8192]
        y = np.concatenate([y[:e - a], x[s:s + 8192]])
        s, e = s - a, e - a
    n = min(int(0.004 * sr), len(y))
    y[:n] *= (0.5 - 0.5 * np.cos(np.pi * np.arange(n) / n))[:, None]
    if y.shape[1] == 1:
        y = y[:, 0]
    # Запис лягає у файл на повну шкалу (свій пік 0,95), а гучність ноти — одне число поруч (level): скільки дБ до мети.
    peak = float(np.abs(y).max())
    sf.write(os.path.join(out, name), y * 0.95 / peak, sr, subtype='FLOAT')
    level = gain - 20 * np.log10(0.95 / peak)
    return dict(file=name, src=os.path.basename(t['file']), key=t['key'], dyn=t['dyn'], tune=t['tune'], s=s, e=e, sr=sr, n=len(y), sim=sim, vib=t['vib'],
                lively=lively(t), rate=t['rate'], leg=max(0.0, t['six'] - a / sr), string=t['string'], play=(e or len(y)) / sr, level=level, swell=t['swell'])


def main():
    inst, out = sys.argv[1], sys.argv[2]
    second = '--take' in sys.argv and sys.argv[sys.argv.index('--take') + 1] == '2'
    wvib = INST[inst][2]
    takes = load(inst)
    chosen, taken = {}, set()
    for round_ in range(2 if second else 1):
        chosen = {}
        for dyn in ('mf', 'pp', 'ff'):
            chosen[dyn] = path(takes[dyn], wvib, chosen.get('mf') if dyn != 'mf' else None, taken)
        if round_ == 0:
            taken = {t['file'] for p in chosen.values() for t in p.values()}
    os.makedirs(out, exist_ok=True)
    for fn in os.listdir(out):
        if fn.endswith('.wav') or fn.endswith('.sfz'):
            os.remove(os.path.join(out, fn))
    # Стала гучність запису: до ковзної медіани сусідів (± 4 півтони) свого шару, шари — до mf тієї самої ноти: силу
    # звуку в програмі дає сила удару, а запис — тембр цієї сили.
    ref = {k: t['loud'] for k, t in chosen['mf'].items()}
    keys = sorted(ref)
    line = {k: float(np.median([ref[q] for q in keys if abs(q - k) <= 4])) for k in keys}
    top = max(line.values())
    jobs = []
    for dyn, p in chosen.items():
        for k, t in p.items():
            # Регістр лишаємо, як у живого інструмента, наполовину: інакше верх кричить, а низ губиться в партитурі.
            goal = line[min(keys, key=lambda q: abs(q - k))]
            goal = top - 0.5 * (top - goal)
            jobs.append((t, out, goal - top - t['loud']))
    with ProcessPoolExecutor(16) as ex:
        rows = list(ex.map(bake, jobs, chunksize=4))
    json.dump(rows, open(os.path.join(out, 'takes.json'), 'w'), indent=0)
    for dyn in ('pp', 'mf', 'ff'):
        r = [q for q in rows if q['dyn'] == dyn]
        jumps = [timbre(chosen[dyn][a], chosen[dyn][b]) for a, b in zip(sorted(chosen[dyn])[:-1], sorted(chosen[dyn])[1:])]
        print(f"{inst} {dyn}: нот {len(r)}, живе вібрато в {sum(q['lively'] > 0.6 for q in r)}; до стику {np.median([q['play'] for q in r]):.1f} с (мін {min(q['play'] for q in r):.1f}); "
              f"петля {np.median([(q['e'] - q['s']) / q['sr'] for q in r if q['s']]):.1f} с, схожість стику {np.median([q['sim'] for q in r if q['s']]):.3f} (мін {min([q['sim'] for q in r if q['s']]):.2f}); "
              f"без петлі {sum(q['s'] is None for q in r)}; до половини гучності {1000 * np.median([q['leg'] - 0.015 for q in r]):.0f} мс, наростає сам на {np.median([q['swell'] for q in r]):.1f} дБ (макс {max(q['swell'] for q in r):.1f}); стрибок тембру {np.mean(jumps):.1f}")


if __name__ == '__main__':
    main()
