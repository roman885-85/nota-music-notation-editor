# -*- coding: utf-8 -*-
# Спів одного співака VocalSet (гами, арпеджіо, довгі ноти на «а») → розмітка нот для units.py: де яка нота почалась і
# скільки тривала. Запис не міняється — лише «що де проспівано».
#   python -I vocalset_refs.py <тека FULL> <співак: female7> <інструмент: voicefemale> <вихід refs.json> [--vowels a]
#
# Чим це не segment.py: у співака вібрато — до тону в обидва боки шість разів на секунду, і розмітка «за найближчою
# клавішею» рвала б кожну ноту на трелі (проба 26.12: арпеджіо з 7 нот виходило 44 «нотами»). Тут ноти вправи відомі
# наперед — гама до нони й назад (17 нот), арпеджіо 1–3–5–8–5–3–1 (7 нот), від до чи фа, — і висота (pyin) лише
# розкладається по них зліва направо (вимушене вирівнювання): нота може тривати скільки завгодно, але назад шлях не
# йде, тож хвиля вібрато нову ноту не починає. Довгі ноти розділені паузами: кожен звук між паузами — одна нота.
# Межі нот тут — з точністю до пів хвилі вібрато (0,1 с); точну мить переходу шукає вже units.py (switch).
# Беруться лише звичайні способи співу: гами й арпеджіо (повільно й швидко, тихо й голосно) та довгі ноти (тихо, голосно,
# messa di voce). Белт, шепіт, тремтіння губами, скрип, трелі й рівний тон без вібрато (--straight) — не беруться.
import glob, json, os, re, sys
import numpy as np
import soundfile as sf
import librosa

args = sys.argv[1:]
opt = lambda k, d=None: args[args.index(k) + 1] if k in args else d
ROOT, SINGER, INST, OUT = args[:4]
VOWELS = opt('--vowels', 'a').split(',')
KINDS = ['arpeggios/fast_forte', 'arpeggios/fast_piano', 'arpeggios/slow_forte', 'arpeggios/slow_piano', 'arpeggios/vibrato',
         'scales/fast_forte', 'scales/fast_piano', 'scales/slow_forte', 'scales/slow_piano', 'scales/vibrato',
         'long_tones/forte', 'long_tones/messa', 'long_tones/pp']
if '--straight' in args:         # рівний тон без вібрато: в одній партії з вібрато він звучав би іншим співаком
    KINDS += ['arpeggios/straight', 'scales/straight', 'long_tones/straight']
R, HOP = 16000, 160           # 10 мс
SCALE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 12, 11, 9, 7, 5, 4, 2, 0]
ARP = [0, 4, 7, 12, 7, 4, 0]


def track(path, lo, hi):
    """Висота (клавіші, дробові; NaN — тону немає) кожні 10 мс."""
    x, sr = sf.read(path, dtype='float64', always_2d=True)
    x = x.mean(1)
    y = librosa.resample(x, orig_sr=sr, target_sr=R)
    f0, flag, prob = librosa.pyin(y, fmin=librosa.midi_to_hz(lo - 3), fmax=librosa.midi_to_hz(hi + 4), sr=R, frame_length=1024, hop_length=HOP)
    n = len(f0)
    w = int(0.03 * R)
    pre = np.concatenate([[0], np.cumsum(y * y)])
    c = np.arange(n) * HOP
    a, b = np.clip(c - w // 2, 0, len(y)), np.clip(c + w // 2, 1, len(y))
    env = 10 * np.log10((pre[b] - pre[a]) / np.maximum(1, b - a) + 1e-14)
    loud = np.percentile(env[env > np.percentile(env, 30)], 90)
    m = 69 + 12 * np.log2(np.where(np.isnan(f0), 440.0, f0) / 440)
    m[np.isnan(f0) | (env < loud - 40)] = np.nan
    return m, len(x) / sr


def align(m, seq, off=0.0):
    """Розкласти кадри по нотах seq зліва направо: найменша сума «відстань висоти від ноти» + «незвична довжина ноти».
    Довжина потрібна для півтонів гами: коли співак бере сі-бемоль ледь нижче, саме лише за висотою він зливався з ля
    (у male3 ля тривало 1,8 с, а сі-бемоль — 0,1 с). Повертає (межі нот у кадрах, середня ціна кадру з тоном, відхилення)."""
    ok = ~np.isnan(m)
    first, last = int(np.argmax(ok)), len(m) - int(np.argmax(ok[::-1]))
    z, v = m[first:last] - off, ok[first:last]
    n, K = len(z), len(seq)
    cost = np.where(v[:, None], np.minimum(4.0, (np.nan_to_num(z)[:, None] - np.array(seq, float)[None, :]) ** 2), 0.3)
    pre = np.concatenate([np.zeros((1, K)), np.cumsum(cost, 0)])          # pre[f][k] — ціна кадрів 0…f для ноти k
    mean = n / (K + 0.8)                                                  # остання нота вправи — довша за решту
    long_ = np.log(np.maximum(1, np.arange(n + 1)) / mean)
    pen = 0.12 * mean * long_ ** 2                                        # удвічі коротша чи довша за звичайну — 6 % її довжини
    pen[0] = np.inf
    tail = 0.12 * mean * np.maximum(0, np.abs(np.log(np.maximum(1, np.arange(n + 1)) / (1.8 * mean))) - 0.6) ** 2
    tail[0] = np.inf
    D = pre[:, 0] + pen                                                   # D[f] — перші k+1 нот закінчились перед кадром f
    back = np.zeros((K, n + 1), int)
    idx = np.arange(n + 1)
    lag = idx[:, None] - idx[None, :]                                     # довжина ноти від g до f
    for k in range(1, K):
        q = tail if k == K - 1 else pen
        w = np.where(lag > 0, q[np.maximum(lag, 0)], np.inf)
        t = (D - pre[:, k])[None, :] + w
        back[k] = t.argmin(1)
        D = t[idx, back[k]] + pre[:, k]
    f, out, fit = n, [], []
    st = np.zeros(n, int)
    for k in range(K - 1, -1, -1):
        g = back[k][f] if k else 0
        st[g:f] = k
        f = g
    for k in range(K):
        i = np.where((st == k) & v)[0]
        if len(i):
            out.append((first + int(i[0]), first + int(i[-1]) + 1, seq[k]))
            fit.append(np.median(z[i]) - seq[k])
        else:
            out.append(None)
    return out, float(cost[np.arange(n), st][v].mean()), fit


def voice(m, a, b, p):
    """Як проспівано ноту: tune — середина хвилі вібрато (центи від клавіші), vib — розмах вібрато (центи), rate — його
    швидкість (Гц), sure — частка кадрів, де чути саме цю ноту. units.py бере це замість власного заміру: його вікно
    (до шести періодів) на вібрато в пів тону й ширше втрачає висоту."""
    cut = min(8, (b - a) // 5)                       # під'їзд до ноти й сповзання з неї — не її висота
    z = 100 * (m[a + cut:b - cut] - p)
    ok = np.abs(z) < 170                             # NaN — теж «ні»
    if ok.sum() < 4:
        return dict(tune=0.0, vib=0.0, rate=0.0, sure=0.0)
    c = np.interp(np.arange(len(z)), np.where(ok)[0], z[ok])
    vib = rate = 0.0
    tune = float(np.median(c))
    if len(c) > 30:
        r = c - np.polyval(np.polyfit(np.arange(len(c)), c, 2), np.arange(len(c)))
        S, F = np.abs(np.fft.rfft(r * np.hanning(len(r)), 2048)), np.fft.rfftfreq(2048, HOP / R)
        q = (F > 3.5) & (F < 9)
        vib, rate = float(np.percentile(r, 95) - np.percentile(r, 5)), float(F[q][np.argmax(S[q])])
        tune = float(np.mean(c))                     # середина хвилі: за кілька повних хвиль середнє точніше за медіану
    return dict(tune=round(tune, 1), vib=round(vib, 1), rate=round(rate, 1), sure=round(float(ok.mean()), 2))


def notes_of(path, kind, female):
    lo, hi = (55, 84) if female else (38, 72)
    m, dur = track(path, lo, hi)
    name = os.path.basename(path)
    if kind.startswith('long_tones'):
        ok = ~np.isnan(m)
        notes, i, n = [], 0, len(m)
        while i < n:
            if not ok[i]:
                i += 1
                continue
            j, gap = i, 0
            while j < n and (ok[j] or gap < 12):         # пауза між довгими нотами — понад 0,12 с
                gap = 0 if ok[j] else gap + 1
                j += 1
            j -= gap
            if j - i >= 40:
                notes.append((i, j, int(np.floor(float(np.nanmedian(m[i:j])) + 0.5))))
            i = j + 1
        return notes, 0.0, 0.0, dur, '', m
    base = SCALE if kind.startswith('scales') else ARP
    key = re.search(r'_(c|f)_', name)
    roots = [{'c': 60, 'f': 65}[key.group(1)]] if key else [60, 65]
    best = None
    for root in roots:
        seq = [root - (0 if female else 12) + q for q in base]
        seg, c, fit = align(m, seq)
        off = float(np.median(fit)) if fit else 0.0      # стрій співака в цьому записі — друге проходження вже з ним
        # без інструмента поруч співак бере вправу й на пів тону вище: тоді це сусідні клавіші, а не «фальш на 90 центів»
        step = int(np.floor(off + 0.5)) if abs(off) < 1.5 else 0
        seq, off = [q + step for q in seq], off - step
        seg, c, fit = align(m, seq, off)
        if best is None or c < best[1]:
            best = (seg, c, off, root)
    seg, c, off, root = best
    lost = sum(q is None or q[1] - q[0] < 6 for q in seg)
    return [q for q in seg if q is not None and q[1] - q[0] >= 6], c, off, dur, ('' if not lost else ' НЕ ЗНАЙДЕНО нот: %d' % lost), m


def main():
    female = SINGER.startswith('female')
    items, total = [], 0
    for kind in KINDS:
        for path in sorted(glob.glob(os.path.join(ROOT, SINGER, kind, '*.wav'))):
            base = os.path.splitext(os.path.basename(path))[0]
            if base.rsplit('_', 1)[-1] not in VOWELS:
                continue
            seg, cost, off, dur, warn, m = notes_of(path, kind, female)
            if not seg:
                continue
            notes = [dict(t=round(a * HOP / R, 3), d=round((b - a) * HOP / R, 3), p=p, v=80, f0=voice(m, a, b, p)) for a, b, p in seg]
            name = 'vs-%s-%s' % (re.sub(r'[^a-z0-9]+', '', base.split('_', 1)[1]), INST)
            items.append(dict(name=name, set='VOCALSET', piece=base, style='спів на «%s»: %s' % (base.rsplit('_', 1)[-1], kind), inst=INST, real=path,
                              programs=[85 if female else 3085], notes=notes))
            total += len(notes)
            print('%-34s %5.1f с, стрій %+3.0f ц, розбіжність %.2f, нот %2d: %s%s' % (
                base, dur, 100 * off, cost, len(notes), ' '.join('%d:%.1f' % (q['p'], q['d']) for q in notes), warn), flush=True)
    json.dump(items, open(OUT, 'w'), ensure_ascii=False)
    print('%s: записів %d, нот %d → %s' % (SINGER, len(items), total, OUT))


if __name__ == '__main__':
    main()
