# -*- coding: utf-8 -*-
"""Нарізка гам University of Iowa MIS (theremin.music.uiowa.edu/MIS.html — «may be downloaded and used for any
projects, without restrictions») на окремі ноти — сировина для банків звуку (tools/sound/iowa/README.md).

    python slice.py <тека з aif інструмента> <тека результату> [--tech arco] [--range 55-103] [--rate 96000]

Файл набору — хроматична гама однією силою, між нотами тиша:
  «Flute.vib.pp.B3B4.aiff», «Horn.ff.C3B3.aiff», «Violin.arco.pp.sulG.G3B3.stereo.aif»,
  «Viola.arco.sulA.ff.A4B4.stereo.aif», «Bass.arco.sulE.mf.E1B1.stereo.aif».
Із назви беремо силу (pp/mf/ff), прийом (arco, pizz, vib, nonvib…), струну (sulG…) і межі гами; коли є і стерео-, і
моно-варіант того самого файла — стерео (смичкові 2012 року записано деккою, ширина — справжня, не панорама).

Ноту знаходимо за обвідною (тиша — на 12 дБ вище шуму файла), висоту міряємо автокореляцією в межах, названих у
назві (± півтон: інакше вона бере октаву). Коли відрізків рівно стільки, скільки півтонів у гамі, і висоти йдуть угору,
ноти беремо по порядку (тиха нота з шумом не плутається); інакше — за виміряною висотою.
Нота пишеться разом із «передмовою» 80 мс і хвостом зали (доки обвідна не впаде до шуму, до 1,5 с) — далі
sfz_to_sf2.mjs сам обріже подих (--lead) і поставить петлю.

Результат: <інстр>_<прийом>_<сила>[_<струна>]_<клавіша>.wav (частота й розрядність як у джерелі) і slices.json:
[{file, key, cents, dur, dyn, tech, string, src, start, level, attack, bands, cen}] — bands — сила перших 12
гармонік (дБ від найсильнішої), cen — центр спектра (Гц): «портрет» тембру для вибору дубля (sfz.py)."""
import json, os, re, sys
import numpy as np
import soundfile as sf

NAMES = {'C': 0, 'Db': 1, 'D': 2, 'Eb': 3, 'E': 4, 'F': 5, 'Gb': 6, 'G': 7, 'Ab': 8, 'A': 9, 'Bb': 10, 'B': 11,
         'C#': 1, 'D#': 3, 'F#': 6, 'G#': 8, 'A#': 10}
DYN = ('pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff')
HOP = 0.01


def midi(name):
    m = re.match(r'([A-G][b#]?)(-?\d)$', name)
    return NAMES[m.group(1)] + 12 * (int(m.group(2)) + 1)


def arg(name, default=None):
    return sys.argv[sys.argv.index('--' + name) + 1] if '--' + name in sys.argv else default


def parse(fn):
    """Сила, прийом, струна, межі гами, стерео — з назви файла; None, коли це не гама."""
    base = re.sub(r'\.aiff?$', '', fn, flags=re.I)
    toks = base.split('.')
    info = {'inst': toks[0], 'dyn': None, 'tech': '', 'string': '', 'lo': None, 'hi': None, 'stereo': None}
    for t in toks[1:]:
        if t in DYN:
            info['dyn'] = t
        elif re.match(r'^sul[A-G]$', t):
            info['string'] = t[3:]
        elif t in ('mono', 'stereo'):
            info['stereo'] = t == 'stereo'
        elif re.match(r'^([A-G][b#]?-?\d)([A-G][b#]?-?\d)?$', t):
            m = re.match(r'^([A-G][b#]?-?\d)([A-G][b#]?-?\d)?$', t)
            info['lo'] = midi(m.group(1))
            info['hi'] = midi(m.group(2)) if m.group(2) else info['lo']
            if info['hi'] < info['lo']:
                info['hi'] += 12  # описка в назві: «BassClarinet.pp.Db2C2» — це Db2…C3
        else:
            info['tech'] = (info['tech'] + '-' + t.lower()).strip('-')
    if info['dyn'] is None or info['lo'] is None:
        return None
    return info


def envelope(m, sr):
    hop = int(sr * HOP)
    n = len(m) // hop
    e = np.sqrt((m[:n * hop].reshape(n, hop) ** 2).mean(1) + 1e-14)
    return 20 * np.log10(e)


def yin(x, sr, tmin, tmax):
    """YIN (de Cheveigné, Kawahara 2002) у межах періодів tmin…tmax відліків: різницева функція, нормована
    накопиченим середнім; перший провал нижче 0,15 (інакше — найглибший). Повертає період (дробовий) і
    виразність тону 1 − d′ (1 — чистий тон)."""
    x = x.astype(np.float64) - x.mean()
    W = len(x) - tmax
    if W < tmax:
        return None, 0.0
    cs = np.concatenate([[0.0], np.cumsum(x * x)])
    taus = np.arange(tmax + 1)
    n = 1 << int(np.ceil(np.log2(len(x) + W)))
    r = np.fft.irfft(np.conj(np.fft.rfft(x[:W], n)) * np.fft.rfft(x, n), n)[:tmax + 1]
    d = (cs[W] - cs[0]) + (cs[taus + W] - cs[taus]) - 2 * r
    d[0] = 0.0
    cm = np.ones_like(d)
    cm[1:] = d[1:] * taus[1:] / np.maximum(np.cumsum(d[1:]), 1e-12)
    seg = cm[tmin:tmax + 1]
    below = np.nonzero(seg < 0.15)[0]
    if len(below):
        i = int(below[0])
        while i + 1 < len(seg) and seg[i + 1] < seg[i]:
            i += 1
    else:
        i = int(np.argmin(seg))
    k = tmin + i
    if 0 < k < len(cm) - 1:
        den = cm[k - 1] - 2 * cm[k] + cm[k + 1]
        dk = float(np.clip((cm[k - 1] - cm[k + 1]) / (2 * den), -1, 1)) if den > 0 else 0.0
    else:
        dk = 0.0
    return k + dk, float(max(0.0, 1 - cm[k]))


def pitch(x, sr, lo, hi):
    """Основний тон (дробова клавіша) і виразність тону (0…1): медіана YIN у дев'яти вікнах по 0,2 с — кожне вікно
    охоплює ціле коливання вібрато (5–6 Гц), тож вимір не тягне в один бік вібрато. Період шукаємо лише в межах,
    названих у назві файла (± півтон): нижче — октава вгору неможлива. Проста автокореляція тут не годилась: у
    скрипки на ff вона «залипала» на краю діапазону (верх гами), YIN — ні."""
    win = int(sr * 0.2)
    tmin = max(2, int(sr / (440 * 2 ** ((hi + 1 - 69) / 12))))
    tmax = int(sr / (440 * 2 ** ((lo - 1 - 69) / 12))) + 1
    res = []
    for c in np.linspace(0.25, 0.75, 9):
        a = int(len(x) * c) - win // 2
        if a < 0 or a + win > len(x):
            continue
        k, strength = yin(x[a:a + win], sr, tmin, tmax)
        if k:
            res.append((69 + 12 * np.log2(sr / k / 440), strength))
    if not res:
        return None, 0.0
    ps = np.array(res)
    return float(np.nanmedian(ps[:, 0])), float(np.nanmedian(ps[:, 1]))


def tonal(x, sr, lo, hi):
    """Де в відрізку звучить тон: YIN кожні 50 мс (вікна по 0,1 с). Повертає початок і кінець найдовшої тональної
    ділянки (с від початку відрізка; виразність ≥ 0,6, провали до 0,1 с не рвуть ділянку) і висоту — медіану кадрів
    середини ділянки (без першої п'ятої частини — розгону смичка чи подиху — і останньої десятої).
    Навіщо: у скрипки Айови на ff смичок іде лише 1,2–1,5 с, далі у файлі — шум кімнати (тону немає, але гучність
    вища за поріг тиші); і висоту, і кінець ноти треба брати з тону, а не з гучності."""
    win, hop = int(sr * 0.1), int(sr * 0.05)
    tmin = max(2, int(sr / (440 * 2 ** ((hi + 1 - 69) / 12))))
    tmax = int(sr / (440 * 2 ** ((lo - 1 - 69) / 12))) + 1
    if tmax * 2 > win:
        win = tmax * 2 + 64
    fr = []
    for a in range(0, max(1, len(x) - win), hop):
        k, st = yin(x[a:a + win], sr, tmin, tmax)
        fr.append((a / sr, 69 + 12 * np.log2(sr / k / 440) if k else np.nan, st))
    if not fr:
        return None
    t = np.array([f[0] for f in fr])
    p = np.array([f[1] for f in fr])
    st = np.array([f[2] for f in fr])
    on = st >= 0.6
    best, cur = None, None
    gap = 0
    for i, v in enumerate(on):
        if v:
            if cur is None:
                cur = [i, i]
            cur[1] = i
            gap = 0
        elif cur is not None:
            gap += 1
            if gap > 2:
                if best is None or cur[1] - cur[0] > best[1] - best[0]:
                    best = cur
                cur, gap = None, 0
    if cur is not None and (best is None or cur[1] - cur[0] > best[1] - best[0]):
        best = cur
    if best is None:
        return None
    i0, i1 = best
    n = i1 - i0 + 1
    mid = slice(i0 + n // 5, i1 + 1 - n // 10) if n >= 5 else slice(i0, i1 + 1)
    good = on[mid] & np.isfinite(p[mid])
    pitch_ = float(np.median(p[mid][good])) if good.any() else float(np.nanmedian(p[i0:i1 + 1]))
    return t[i0], t[i1] + win / sr, pitch_, float(np.median(st[i0:i1 + 1]))


def portrait(x, sr, key):
    """Сила перших 12 гармонік (дБ до найсильнішої) і центр спектра сталої частини ноти — за гармоніками (центр
    усього спектра в тихих записах тягнув гул кімнати: у скрипки pp на ре третьої октави «центр» виходив 118 Гц)."""
    a, b = int(len(x) * 0.3), int(len(x) * 0.75)
    seg = x[a:b] if b - a > sr // 8 else x
    S = np.abs(np.fft.rfft(seg * np.hanning(len(seg)))) ** 2
    f = np.fft.rfftfreq(len(seg), 1 / sr)
    f0 = 440 * 2 ** ((key - 69) / 12)
    hs = [float(S[(f >= f0 * k * 0.9715) & (f <= f0 * k * 1.0293)].sum()) if f0 * k < 10000 else 0.0 for k in range(1, 13)]
    top = max(hs) + 1e-30
    bands = [round(10 * np.log10(h / top + 1e-6), 1) if h else None for h in hs]
    cen = f0 * sum((k + 1) * h for k, h in enumerate(hs)) / (sum(hs) + 1e-30)
    return bands, round(cen, 1)


def find_segments(on, bridge=8, least=0.25):
    """Відрізки звуку: провали коротші за bridge кроків (80 мс) не розривають ноту."""
    segs = []
    i = 0
    while i < len(on):
        if not on[i]:
            i += 1
            continue
        j = i
        while j < len(on) and (on[j] or on[j:j + bridge].any()):
            j += 1
        if (j - i) * HOP >= least:
            segs.append([i, j])
        i = j
    return segs


def split_long(env, segs):
    """Дві ноти, злиті в один відрізок (між ними тиша коротша за 80 мс): ділимо в найглибшому провалі, коли
    відрізок у 1,6 раза довший за звичайний, а провал на 10 дБ нижчий за гучність ноти."""
    if len(segs) < 3:
        return segs
    out = []
    med = np.median([b - a for a, b in segs])
    stack = list(segs)
    while stack:
        a, b = stack.pop(0)
        if b - a > 1.6 * med:
            sm = np.convolve(env[a:b], np.ones(5) / 5, mode='same')
            lo_i, hi_i = int((b - a) * 0.2), int((b - a) * 0.8)
            k = lo_i + int(np.argmin(sm[lo_i:hi_i]))
            if np.median(env[a:b]) - sm[k] > 10:
                stack[:0] = [[a, a + k], [a + k + 1, b]]
                continue
        out.append([a, b])
    return out


def align(ps, lo, hi):
    """Зіставити відрізки з півтонами гами (вони йдуть угору по порядку): динамічне програмування, як вирівнювання
    послідовностей. Ціна пари — відстань виміряної висоти до півтону (помилка на октаву — за півтону), зайвий
    відрізок (подих, стук) і пропущений півтон — штраф. Повертає клавішу для кожного відрізка (або None)."""
    keys = list(range(lo, hi + 1))
    n, k = len(ps), len(keys)

    def cost(p, key):
        if p is None:
            return 0.6
        d = abs(p - key)
        return min(d, abs(d - 12) + 0.5, abs(d - 24) + 0.8)
    INF = 1e9
    D = np.full((n + 1, k + 1), INF)
    B = np.zeros((n + 1, k + 1), dtype=int)
    D[0, :] = np.arange(k + 1) * 0.8
    D[:, 0] = np.arange(n + 1) * 1.0
    for i in range(1, n + 1):
        for j in range(1, k + 1):
            opts = (D[i - 1, j - 1] + cost(ps[i - 1], keys[j - 1]), D[i - 1, j] + 1.0, D[i, j - 1] + 0.8)
            B[i, j] = int(np.argmin(opts))
            D[i, j] = opts[B[i, j]]
    res = [None] * n
    i, j = n, k
    while i > 0 and j > 0:
        if B[i, j] == 0:
            if cost(ps[i - 1], keys[j - 1]) < 0.75:
                res[i - 1] = keys[j - 1]
            i, j = i - 1, j - 1
        elif B[i, j] == 1:
            i -= 1
        else:
            j -= 1
    return res


def main():
    src, out = sys.argv[1], sys.argv[2]
    only = arg('tech')
    rng = tuple(int(v) for v in arg('range').split('-')) if arg('range') else None
    os.makedirs(out, exist_ok=True)
    files = {}
    for fn in sorted(os.listdir(src)):
        if not re.search(r'\.aiff?$', fn, re.I):
            continue
        info = parse(fn)
        if not info or (only and info['tech'] != only):
            continue
        key = (info['dyn'], info['tech'], info['string'], info['lo'], info['hi'])
        # Стерео-варіант того самого файла заміняє моно.
        if key in files and files[key][1]['stereo'] and not info['stereo']:
            continue
        files[key] = (fn, info)
    res = []
    for (dyn, tech, string, lo, hi), (fn, info) in sorted(files.items(), key=lambda kv: (kv[0][0], kv[0][2], kv[0][3])):
        x, sr = sf.read(os.path.join(src, fn), always_2d=True)
        if arg('rate'):
            # Справжня частота запису, коли в заголовку інша: альт Айови 2012 записано 96 кГц, а в заголовках — 44,1 кГц,
            # тож файл «sulA.C5B5» звучить ля-дієз малої — ля першої октави (на 13,47 півтона нижче назви, 12·log2(96/44,1)).
            # Відліки ті самі — лише частота; і зразу 48 кГц (удвічі менше даних, верх до 24 кГц).
            import librosa
            x = librosa.resample(np.ascontiguousarray(x.T), orig_sr=float(arg('rate')), target_sr=48000).T
            sr = 48000
        subtype = sf.info(os.path.join(src, fn)).subtype
        m = x.mean(1)
        env = envelope(m, sr)
        floor = np.percentile(env, 5)
        thr = max(floor + 12, env.max() - 50)
        segs = split_long(env, find_segments(env > thr))
        want = hi - lo + 1
        hopn = int(sr * HOP)
        tones = [tonal(m[a * hopn:b * hopn], sr, lo, hi) for a, b in segs]
        meas = [(tn[2], tn[3]) if tn else (None, 0.0) for tn in tones]
        keys = align([p for p, _ in meas], lo, hi)
        if len(segs) != want or sum(k is not None for k in keys) != want:
            print('%s: відрізків %d, півтонів у гамі %d, зіставлено %d' % (fn, len(segs), want, sum(k is not None for k in keys)))
        taken = set()
        for n, ((a, b), (p, s), key, tn) in enumerate(zip(segs, meas, keys, tones)):
            if key is None or p is None or tn is None:
                continue
            # Висота з помилкою на октаву — за місцем у гамі.
            cents = (p - key) * 100
            if abs(cents) > 600:
                cents = (p + 12 * round((key - p) / 12) - key) * 100
            if key in taken or abs(cents) > 90 or (s < 0.3 and 'pizz' not in tech):
                print('%s: відрізок %.1f–%.1f с (клавіша %d, висота %.2f, тон %.2f) — пропущено' % (fn, a * HOP, b * HOP, key, p, s))
                continue
            if rng and not (rng[0] <= key <= rng[1]):
                continue
            taken.add(key)
            t0 = a + int(tn[0] / HOP)
            t1 = min(b, a + int(round(tn[1] / HOP)))
            stab = env[t0 + (t1 - t0) // 5:t1 - (t1 - t0) // 10]
            level = float(np.median(stab)) if len(stab) else float(env[a:b].max())
            # Кінець ноти — кінець тону; далі хвіст зали, доки гучність не впаде на 35 дБ від ноти (до 0,6 с, не далі
            # за наступну ноту). Шум кімнати після смичка (у скрипки на ff — секунди) не береться.
            nxt = segs[n + 1][0] if n + 1 < len(segs) else len(env)
            t = t1
            while t < min(nxt - 5, t1 + int(0.6 / HOP), len(env)) and env[t] > level - 35:
                t += 1
            # Початок запису — початок звуку перед тоном: від початку тону назад, доки гучність вища за ноту −25 дБ (не далі
            # 0,5 с і не раніше за відрізок), і ще 80 мс запасу. Раніше брався початок відрізка, а перед першою нотою файла
            # там до 2 с шуму кімнати (поріг тиші файла — −74 дБ): sfz_to_sf2 --match порівнює шари на 0,25–1,5 с від
            # початку запису, і ре малої октави кларнета на ff «вийшов» на 28 дБ тихішим — його підняли на +28 дБ, решту
            # банку нормування опустило, а --gain +29 дБ м'яко обмежив піки в 27 записах (чутне спотворення).
            on = t0
            lim = max(a, t0 - int(0.5 / HOP))
            while on > lim and env[on - 1] > level - 25:
                on -= 1
            s0 = max(0, int((on * HOP - 0.08) * sr))
            s1 = min(len(x), int(t * HOP * sr))
            seg = x[s0:s1].copy()
            fade = min(len(seg) // 4, int(0.05 * sr))
            seg[-fade:] *= np.linspace(1, 0, fade)[:, None]
            # Рівність ноти (огинальна по 50 мс): «сплеск» — найгучніша мить після атаки (0,15 с) над сталою гучністю,
            # «наголос» — найгучніша мить перших 0,4 с. У скрипки Айови бувають ноти pp, що посередині зростають на
            # 20–28 дБ, і ноти з наголосом +15 дБ на початку; у нотах такий дубль раптом «спухає» (sfz.py їх уникає).
            pw = 10 ** (env[on:t1] / 10)
            e50 = 10 * np.log10(np.convolve(pw, np.ones(5) / 5, mode='same') + 1e-20) if len(pw) >= 5 else env[on:t1]
            swell = float(e50[15:].max() - level) if len(e50) > 20 else 0.0
            accent = float(e50[:40].max() - level) if len(e50) else 0.0
            # Атака: від початку звуку до −3 дБ від сталої гучності.
            k = on
            while k < t1 and env[k] < level - 3:
                k += 1
            bands, cen = portrait(m[t0 * hopn:t1 * hopn], sr, key)
            # Нота на октаву (чи дві) вища за назву: непарних гармонік клавіші немає (1-ша, 3-тя, 5-та — тихіші за
            # найсильнішу на 27 дБ і більше; у живого тону з тихою основною, як соль малої октави скрипки, 3-тя чи 5-та
            # є: −18…−23 дБ). Так у файлах скрипки Айови sulE.C6B6 (mf і ff) ре й мі-бемоль звучать октавою вище —
            # YIN шукає період лише в межах назви файла й бере подвоєний.
            odd = max(v for v in (bands[0], bands[2], bands[4], -99) if v is not None)
            if odd < -27:
                print('%s: відрізок %.1f–%.1f с (клавіша %d) — звучить вище на октаву (непарні гармоніки %.0f дБ), пропущено' % (
                    fn, a * HOP, b * HOP, key, odd))
                taken.discard(key)
                continue
            name = '%s%s_%s%s_%d.wav' % (info['inst'].lower(), '_' + tech if tech else '', dyn,
                                         '_' + string if string else '', key)
            sf.write(os.path.join(out, name), seg if seg.shape[1] > 1 else seg[:, 0], sr,
                     subtype=subtype if subtype in ('PCM_16', 'PCM_24') else 'PCM_24')
            res.append({'file': name, 'key': key, 'cents': round(cents, 1), 'dur': round(len(seg) / sr, 2),
                        'tone': round((t1 - t0) * HOP, 2), 'dyn': dyn, 'tech': tech, 'string': string, 'src': fn,
                        'start': round(on * HOP, 2), 'level': round(level, 1), 'attack': round((k - on) * HOP, 2),
                        'swell': round(swell, 1), 'accent': round(accent, 1),
                        'stereo': seg.shape[1] > 1, 'bands': bands, 'cen': cen})
    json.dump(res, open(os.path.join(out, 'slices.json'), 'w'), indent=0, ensure_ascii=False)
    keys = sorted({r['key'] for r in res})
    print('%d нот; клавіші %s–%s; сили: %s' % (len(res), keys[0] if keys else '-', keys[-1] if keys else '-',
                                              {d: sum(1 for r in res if r['dyn'] == d) for d in DYN if any(r['dyn'] == d for r in res)}))


if __name__ == '__main__':
    main()
