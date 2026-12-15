# -*- coding: utf-8 -*-
"""Перевірка інструментів за еталоном (15.12): кожен наш інструмент грає ТІ САМІ ноти, що живий музикант у записі
   (refnotes.py), — і «вухо» з замірами порівнює. Власник 15.12: «Перепроверь все инструменты на достаточное количество
   слоев и качество, реалистичность и натуральность звучания при игре в разных жанрах, ритмах и стилях. За эталон брать
   игру реального инструмента с такими же параметрами игры».
   Порядок для кожного запису й кожного нашого інструмента:
     1. play-notes.ts грає ноти з силою з гучності живого запису;
     2. сила підганяється: крива гучності наших нот має повторити живу (у кожного банку своя крива сили) — і ще раз грає;
     3. заміри (живий проти нашого, ті самі ноти в ті самі миті):
        - «вухо» (PANNs): відстань вкладень по вікнах 2 с (0 — те саме), «штучність» (сума міток синтезатора, сирени…),
          мітка самого інструмента в живому й у нашому;
        - спектр третинооктавами: наш мінус живий (кожен відносно своєї енергії 250–2000 Гц), середнє відхилення;
        - яскравість нот (частка енергії вище 2,5 кГц) проти гучності: нахил у живого й у нас — чи змінюється тембр
          із силою (шари сили) так, як у живого;
        - повтори: однакові ноти однієї сили — наскільки різні їхні спектри (у живого кожен удар трохи інший;
          однаковий запис щоразу — «кулемет»);
        - атака нот (мс до 90 % гучності), різниця гучності нот із живими (після підгонки).
   python audit.py <refs.json> <тека> [--only вираз] [--jobs 8] [--programs 0,40] [--no-gm] [--max-sec 90] [--chunk 12]
   Підсумок — <тека>/results.jsonl (рядок на пару запис × інструмент); звук нашого прогону — <тека>/flac/."""
import sys, os, json, re, subprocess, time, math, glob
from concurrent.futures import ThreadPoolExecutor
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from refmeasure import load, band, note_level, thirds, note_features, Ear, cosd, SYNTH_LABELS, FC, SR

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
NODE = os.environ.get('NODE', os.path.expanduser('~/.local/node22/bin/node'))
args = sys.argv[1:]
opt = lambda k, d=None: args[args.index(k) + 1] if k in args else d
refs_path, work = args[0], os.path.abspath(args[1])
only = opt('--only')
jobs_n = int(opt('--jobs', '8'))
progs_only = [int(p) for p in opt('--programs').split(',')] if opt('--programs') else None
os.makedirs(f'{work}/f32', exist_ok=True); os.makedirs(f'{work}/mp3', exist_ok=True); os.makedirs(f'{work}/jobs', exist_ok=True)

items = json.load(open(refs_path))
if only: items = [i for i in items if re.search(only, i['name'])]
# Довгі записи (PHENICX — до 4 хв) — лише початок: для порівняння вистачає, а рендерів удесятеро менше.
MAX_SEC = float(opt('--max-sec', '90'))
for it in items:
    it['notes'] = [dict(n, d=min(n['d'], MAX_SEC - n['t'])) for n in it['notes'] if n['t'] < MAX_SEC - 0.5]
KIT = lambda p: p >= 128000
TARGET = {  # мітка AudioSet, що означає сам інструмент
    'violin': 'Violin, fiddle', 'viola': 'Violin, fiddle', 'cello': 'Cello', 'doublebass': 'Double bass',
    'doublebass-pizz': 'Double bass', 'flute': 'Flute', 'piccolo': 'Flute', 'oboe': 'Oboe', 'clarinet': 'Clarinet',
    'bassoon': 'Bassoon', 'horn': 'French horn', 'trumpet': 'Trumpet', 'trombone': 'Trombone', 'tuba': 'Brass instrument',
    'timpani': 'Timpani', 'sax-soprano': 'Saxophone', 'sax-alto': 'Saxophone', 'sax-tenor': 'Saxophone',
    'sax-baritone': 'Saxophone', 'piano': 'Piano', 'bass-electric': 'Bass guitar', 'guitar-acoustic': 'Acoustic guitar',
    'guitar-clean': 'Electric guitar', 'guitar-distorted': 'Electric guitar', 'voice-male': 'Singing',
    'voice-female': 'Singing', 'drums': 'Drum kit', 'drums-brush': 'Drum kit', 'choir': 'Choir',
    'strings-section': 'String section', 'horn-section': 'French horn', 'trumpet-section': 'Trumpet',
    'trombone-section': 'Trombone',
    'harpsichord': 'Harpsichord', 'organ': 'Organ', 'harmonica': 'Harmonica', 'accordion': 'Accordion', 'harp': 'Harp',
    'recorder': 'Flute', 'mandolin': 'Mandolin', 'vibraphone': 'Vibraphone',
}


def levels(x, it, notes):
    """Рівні нот так само, як для сили в refnotes.py: удари — пік у смузі свого барабана, акорди — пік, решта — середнє."""
    from refnotes import BAND
    if it['inst'].startswith('drums'):
        cache = {}
        out = []
        for n in notes:
            lo, hi = BAND.get(n['p'], (200, 8000))
            if (lo, hi) not in cache: cache[(lo, hi)] = band(x, SR, lo, hi)
            out.append(note_level(cache[(lo, hi)], SR, n['t'] - 0.005, 0.05, peak=True))
        return np.array(out)
    if it['inst'] in ('piano', 'guitar-acoustic', 'guitar-clean', 'guitar-distorted', 'timpani', 'harpsichord', 'organ', 'harmonica',
                      'accordion', 'harp', 'mandolin', 'vibraphone') or it['inst'].endswith('-section'):
        return np.array([note_level(x, SR, n['t'] - 0.01, 0.08, peak=True) for n in notes])
    return np.array([note_level(x, SR, n['t'], n['d'], 0.25) for n in notes])


def groups_of(it, notes):
    """Групи нот для підгонки сили: ударні — кожен барабан окремо; решта — усі разом."""
    if it['inst'].startswith('drums'):
        g = {}
        for i, n in enumerate(notes): g.setdefault(n['p'], []).append(i)
        return list(g.values())
    return [list(range(len(notes)))]


def render(batch):
    """Пачка завдань — один процес node (банки читаються раз)."""
    f = f'{work}/jobs/{batch[0]["key"]}.json'
    json.dump([{k: v for k, v in j.items() if k != 'key'} for j in batch], open(f, 'w'))
    r = subprocess.run([NODE, 'tools/scan-ts/run.mjs', f'{REPO}/tools/sound/audit/play-notes.ts', f], cwd=REPO,
                       capture_output=True, text=True)
    if r.returncode: print('ПОМИЛКА рендеру', f, r.stderr[-800:], flush=True)
    return r.stdout


def job_of(p, **kw):
    """Завдання play-notes.ts: програма з прапорцями досліду («70/novib» → program 70, novib true)."""
    q = str(p).split('/')
    flags = {}
    for f in q[1:]:
        m = re.fullmatch(r'vib(\d+)', f)
        if m: flags['vibcents'] = int(m.group(1))
        elif f in ('nolegato', 'nolead', 'noshort'): flags[f[2:]] = False  # без двійника легато, випередження, коротких нот
        else: flags[f] = True
    return dict(program=int(q[0]), **flags, **kw)


def run_all(jobs):
    # Пачки за програмою (той самий банк) — по ~6 завдань.
    by = {}
    for j in jobs: by.setdefault(j['program'], []).append(j)
    batches = []
    for p, js in by.items():
        for k in range(0, len(js), 6): batches.append(js[k:k + 6])
    with ThreadPoolExecutor(jobs_n) as ex:
        list(ex.map(render, batches))


pairs = []
for it in items:
    # Базою порівняння — перший інструмент загальним банком GM (від'ємна програма; play-notes.ts): так звучав би
    # звичайний синтезатор нотного редактора.
    p0 = it['programs'][0]
    gm = [] if '--no-gm' in sys.argv else [-(128000 if p0 >= 128000 else p0 % 1000)]
    for p in it['programs'] + gm:
        # Програма може мати прапорці досліду: «70/novib/noswell» — фагот без вібрато колесом і без дихання фрази.
        p_num = int(str(p).split('/')[0])
        if progs_only and p_num not in progs_only and not (p_num < 0 and -p_num in progs_only): continue
        key = re.sub(r'[^\w.-]', '_', f'{it["name"]}__{p}')
        pairs.append((it, p, key))
res_path = f'{work}/results.jsonl'
done = set()
if os.path.exists(res_path):
    for line in open(res_path): done.add(json.loads(line)['key'])
pairs = [q for q in pairs if q[2] not in done]
items = [it for it in items if any(q[0] is it for q in pairs)]
print(f'{len(items)} записів, {len(pairs)} пар запис × інструмент (уже виміряно: {len(done)})', flush=True)

# Живі записи: звук, рівні нот, «вухо» (вікна, де живий справді звучить).
ear = Ear()
lab = ear.labels
syn_idx = [lab.index(l) for l in SYNTH_LABELS if l in lab]


def ear_of(x48):
    from scipy.signal import resample_poly
    return ear.windows(resample_poly(x48, 2, 3).astype(np.float32))


def active_windows(x, n):
    """Вікна, де живий запис справді звучить (не тиша між фразами): енергія вікна не нижче за −35 дБ від найгучнішого."""
    W = SR * 2; H = SR
    e = []
    for i in range(0, max(1, len(x) - W + 1), H):
        w = x[i:i + W]; e.append(10 * np.log10((w ** 2).mean() + 1e-12))
    e = np.array(e); top = np.percentile(e, 95) if len(e) else 0
    return [v > top - 35 for v in e][:n] + [False] * max(0, n - len(e))


def fit(y, n):
    return y[:n] if len(y) >= n else np.pad(y, (0, n - len(y)))


_HALL = []


def hall(y):
    """Зал програми, як чує слухач (lib/songbook-synth.ts makeHall, HALL_AMOUNT): відгук церкви nota-church-ir-v2 —
    ConvolverNode нормує його за правилом Web Audio (0,00125 / RMS · 44100 / частота), у відлуння йде лише звук вище
    HALL_LOW_CUT 180 Гц, частка 0,42; прямий звук — як є. Прапорець програми «/hall». Моно: (Л·відгук Л + П·відгук П) / 2."""
    from scipy.signal import fftconvolve, butter, sosfilt, resample_poly
    if not _HALL:
        import soundfile as sf
        ir, sr = sf.read(os.path.join(REPO, 'public/soundfonts/nota-church-ir-v2.wav'), dtype='float64')
        g = np.gcd(sr, SR); ir = resample_poly(ir, SR // g, sr // g, axis=0)  # decodeAudioData — до частоти контексту
        power = max(np.sqrt((ir ** 2).sum() / ir.size), 0.000125)
        _HALL.append((ir.mean(1) * 0.00125 / power * 44100 / SR, butter(2, 180, 'highpass', fs=SR, output='sos')))
    ir, sos = _HALL[0]
    return (y + 0.42 * fftconvolve(sosfilt(sos, y), ir)[:len(y)]).astype(np.float32)


def heard(y, p):
    """Звук так, як його чує слухач: із залом програми, якщо в програми прапорець «/hall»."""
    return hall(y) if 'hall' in str(p).split('/')[1:] else y


def window_dist(Er, Eo):
    d = [cosd(Er[i], Eo[i]) for i in range(min(len(Er), len(Eo))) if Er[i] is not None and Eo[i] is not None]
    return d


def features_stats(fr, fo, notes):
    """Нахил яскравості від гучності (з поправкою на висоту), зсув яскравості, атака, повтори."""
    rows = [(a, b, n) for a, b, n in zip(fr, fo, notes) if a and b and a['lvl'] > -90 and b['lvl'] > -90]
    out = {}
    if len(rows) >= 8:
        def slope(which):
            Xm = np.array([[1, r[0 if which == 'r' else 1]['lvl'], r[2]['p']] for r in rows])
            yv = np.array([r[0 if which == 'r' else 1]['hf'] for r in rows])
            c, *_ = np.linalg.lstsq(Xm, yv, rcond=None)
            return float(c[1])
        lv_r = np.array([r[0]['lvl'] for r in rows])
        if lv_r.std() > 2:  # нахил має сенс, лише коли живий грає різною силою
            out['hf_slope_real'] = slope('r'); out['hf_slope_ours'] = slope('o')
        out['lvl_range_real'] = float(np.percentile(lv_r, 90) - np.percentile(lv_r, 10))
        out['hf_offset'] = float(np.median([r[1]['hf'] - r[0]['hf'] for r in rows]))
        out['lvl_err'] = float(np.median(np.abs((np.array([r[1]['lvl'] for r in rows]) - np.median([r[1]['lvl'] for r in rows])) - (lv_r - np.median(lv_r)))))
        att = [(r[0]['att'], r[1]['att']) for r in rows if r[0]['att'] is not None and r[1]['att'] is not None]
        if att:
            out['att_real'] = float(np.median([a for a, _ in att])); out['att_ours'] = float(np.median([b for _, b in att]))
    return out


def repeat_var(x, notes, groups):
    """Різниця спектрів (перші 150 мс, третини октави, дБ) між повторами однієї ноти однієї сили — середня по групах."""
    out = []
    for g in groups:
        S = []
        for i in g:
            n = notes[i]; a = int(n['t'] * SR); seg = x[a:a + int(0.15 * SR)]
            if len(seg) < 2048: continue
            P = np.abs(np.fft.rfft(seg[:4096] * np.hanning(min(4096, len(seg[:4096]))), 4096)) ** 2
            f = np.fft.rfftfreq(4096, 1 / SR)
            v = [10 * np.log10(P[(f >= c / 1.12) & (f < c * 1.12)].sum() + 1e-12) for c in FC[3:22]]
            v = np.array(v); S.append(v - v.mean())
        if len(S) >= 3:
            S = np.array(S)
            d = [np.sqrt(((S[i] - S[j]) ** 2).mean()) for i in range(len(S)) for j in range(i + 1, len(S))]
            out.append(np.mean(d))
    return float(np.mean(out)) if out else None


def repeat_groups(notes, lr):
    g = {}
    for i, n in enumerate(notes):
        if n['d'] < 0.1 and not n['p'] in (36, 38, 42, 44, 46, 51): continue
        g.setdefault((n['p'], int(round(lr[i] / 3))), []).append(i)
    return [v[:12] for v in g.values() if len(v) >= 3]


real = {}


def real_of(it):
    """Живий запис: звук, рівні нот, «вухо» у вікнах, де він справді звучить, ознаки нот, третини, повтори, база _syn."""
    if it['name'] in real: return real[it['name']]
    x = load(it['real'])[:int(MAX_SEC * SR)]
    E0, P0 = ear_of(x)
    act = active_windows(x, len(E0))
    E = [e if a else None for e, a in zip(E0, act)]
    lv = levels(x, it, it['notes'])
    rg = repeat_groups(it['notes'], lv)
    syn = None
    if it.get('synth') and os.path.exists(it['synth']):
        d = window_dist(E, ear_of(fit(load(it['synth']), len(x)))[0])
        syn = float(np.mean(d)) if d else None
    real[it['name']] = R = dict(x=x, lv=lv, E=E, P=[q if a else None for q, a in zip(P0, act)],
                                fr=note_features(x, SR, it['notes']), rg=rg, thr=thirds(x),
                                rv=repeat_var(x, it['notes'], rg), syn=syn)
    return R


def measure(it, p, key, notes, anchor, by_anchor, y):
    R = real_of(it)
    xr, Er, Pr = R['x'], R['E'], R['P']
    Eo, Po = ear_of(y)
    d = window_dist(Er, Eo)
    mr = np.mean([q for q in Pr if q is not None], axis=0)
    po = [q for q, e in zip(Po, Er) if q is not None and e is not None]
    mo = np.mean(po, axis=0) if po else np.zeros_like(mr)
    tgt = TARGET.get(it['inst'])
    ti = lab.index(tgt) if tgt in lab else None
    # Спектр — у смузі самого інструмента: від 0,7 основного тону найнижчої ноти до 8 кГц (вище — шум і зріз mp3).
    fmin = 40 if it['inst'].startswith('drums') else 0.7 * 440 * 2 ** ((min(nn['p'] for nn in it['notes']) - 69) / 12)
    band_ok = [i for i, c in enumerate(FC) if fmin <= c <= 8000]
    diff = thirds(y) - R['thr']
    fs = features_stats(R['fr'], note_features(y, SR, notes), it['notes'])
    return dict(key=key, name=it['name'], set=it['set'], piece=it['piece'], style=it['style'], inst=it['inst'], program=p,
                notes=len(it['notes']), anchor=anchor, dist_by_anchor=by_anchor,
                dist=float(np.mean(d)) if d else None, dist_med=float(np.median(d)) if d else None,
                windows=len(d), synth_real=float(mr[syn_idx].sum()), synth_ours=float(mo[syn_idx].sum()),
                target_real=float(mr[ti]) if ti is not None else None, target_ours=float(mo[ti]) if ti is not None else None,
                top_real=[(lab[i], round(float(mr[i]), 3)) for i in np.argsort(-mr)[:5]],
                top_ours=[(lab[i], round(float(mo[i]), 3)) for i in np.argsort(-mo)[:5]],
                ltas_dev=float(np.sqrt(np.mean(diff[band_ok] ** 2))) if band_ok else None, ltas=[round(float(v), 1) for v in diff],
                rep_real=R['rv'], rep_ours=repeat_var(y, it['notes'], R['rg']), synth_baseline=R['syn'], **fs)


# Частинами по CHUNK пар: перший прогін (три рівні сили) → найближчий рівень і підгонка сили нот → другий прогін →
# заміри; проміжні f32 стираються одразу — на диску мало місця.
ANCHORS = [0.6, 0.8, 1.0]
CHUNK = int(opt('--chunk', '12'))
outf = open(res_path, 'a')
t0 = time.time()
for c0 in range(0, len(pairs), CHUNK):
    chunk = pairs[c0:c0 + CHUNK]
    # 1. Три рівні сили (90-й перцентиль гучності живого → сила 66, 88, 110): «голосно» в живого не обов'язково ff —
    #    береться рівень, за якого наш звук найближчий до живого.
    jobs = []
    for it, p, key in chunk:
        for k in ANCHORS:
            notes = [dict(n, v=int(np.clip(round(n['v'] * k), 8, 127))) for n in it['notes']]
            jobs.append(job_of(p, key=f'{key}_a{k}', notes=notes, out=f'{work}/f32/{key}_a{k}.f32'))
    run_all(jobs)
    # 2. Найближчий рівень; крива гучності наших нот — як у живого (відносно медіани групи; 40·lg — удвічі).
    jobs = []
    fixed = {}
    for it, p, key in chunk:
        R = real_of(it)
        best = None
        by_anchor = {}
        for k in ANCHORS:
            f = f'{work}/f32/{key}_a{k}.f32'
            if not os.path.exists(f): continue
            y = fit(heard(load(f), p), len(R['x'])); os.remove(f)
            d = window_dist(R['E'], ear_of(y)[0])
            by_anchor[k] = round(float(np.mean(d)), 4) if d else None
            if d and (best is None or np.mean(d) < best[0]): best = (float(np.mean(d)), k, y)
        if best is None: continue
        _, k, y = best
        lr = R['lv']; lo = levels(y, it, it['notes'])
        notes = [dict(n, v=int(np.clip(round(n['v'] * k), 8, 127))) for n in it['notes']]
        for g in groups_of(it, notes):
            ok = [i for i in g if lr[i] > -100 and lo[i] > -100]
            if len(ok) < 2: continue
            mr, mo = np.median(lr[ok]), np.median(lo[ok])
            for i in ok:
                corr = (lr[i] - mr) - (lo[i] - mo)
                notes[i]['v'] = int(np.clip(round(notes[i]['v'] * 10 ** (corr / 40)), 8, 127))
        fixed[key] = (notes, k, by_anchor)
        jobs.append(job_of(p, key=key + '_2', notes=notes, out=f'{work}/f32/{key}_2.f32'))
    run_all(jobs)
    # 3. Заміри.
    for it, p, key in chunk:
        f = f'{work}/f32/{key}_2.f32'
        if key not in fixed or not os.path.exists(f): continue
        notes, k, by_anchor = fixed[key]
        y = fit(heard(load(f), p), len(real_of(it)['x']))
        rec = measure(it, p, key, notes, k, by_anchor, y)
        outf.write(json.dumps(rec, ensure_ascii=False) + '\n'); outf.flush()
        tgt = TARGET.get(it['inst'])
        print(f"{key:<52} відстань {rec['dist'] if rec['dist'] is not None else float('nan'):.3f} (сила ×{k})  штучн. {rec['synth_real']:.2f}→{rec['synth_ours']:.2f}"
              f"  {tgt or ''} {rec['target_real'] or 0:.2f}→{rec['target_ours'] or 0:.2f}  спектр ±{rec['ltas_dev'] or 0:.1f} дБ", flush=True)
        # Звук — у mp3 (для прослуховування й демо), f32 — геть.
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', f, '-c:a', 'libmp3lame',
                        '-b:a', '160k', f'{work}/mp3/{key}.mp3'], check=False)
        os.remove(f)
    # Живі записи, яких далі не треба, — з пам'яті.
    rest = {q[0]['name'] for q in pairs[c0 + CHUNK:]}
    for nm in [nm for nm in real if nm not in rest]: del real[nm]
    print(f'— {min(c0 + CHUNK, len(pairs))}/{len(pairs)} пар, {time.time() - t0:.0f} с', flush=True)
print('готово', flush=True)
