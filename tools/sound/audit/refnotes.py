# -*- coding: utf-8 -*-
"""Еталони → ноти (15.12): з кожного запису живого музиканта — його ноти (час, тривалість, висота, сила) і які наші
   інструменти їх зіграють для порівняння. Записи — tools/sound/audit/fetch-refs.sh (REF=…, типово
   ~/Documents/nota-omr/sound/ref) і вже наявні набори (VocalSet, CSD у ~/Documents/nota-omr/sound/src).
     - TRIOS, PHENICX — ноти з вирівняного MIDI / розмітки авторів;
     - MDB Drums — удари з розмітки (клас удару → клавіша GM);
     - GuitarSet — ноти по струнах із розмітки JAMS;
     - доріжки MusicDelta, Aalto (тромбони, туба, пікколо), VocalSet — одноголосся, ноти знаходить pyin (librosa);
     - литаври (Aalto, Freesound) — за ударами (strokes): кожен удар — нота.
   Сила ноти — з гучності живого запису в цю мить (refmeasure.velocities: 90-й перцентиль — сила 110, кожні 40·lg —
   удвічі тихше), далі audit.py підганяє силу так, щоб і наш звук мав ту саму криву гучності.
   python refnotes.py <вихід.json> [набір …]   (набори: trios mdb musicdelta phenicx phenicxmore aalto guitarset csd mdpoly
   commons freesound kraisler bricks urmp)"""
import sys, os, json, glob, re
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from refmeasure import load, band, note_level, velocities, SR
from midifile import read_notes

REF = os.environ.get('REF', os.path.expanduser('~/Documents/nota-omr/sound/ref'))
SRC = os.path.expanduser('~/Documents/nota-omr/sound/src')

# Які наші інструменти грають партію кожного живого інструмента (програми Nota; ударні — 128000 + набір).
# Перший — той, що грає за замовчуванням; далі — попередні варіанти (той самий запис порівнює, котрий ближчий до живого).
PROGRAMS = {
    'violin': [40, 5040, 104040, 70040], 'viola': [41, 104041, 70041], 'cello': [42, 5042, 104042, 70042],
    'doublebass': [43, 5043, 70043], 'doublebass-pizz': [32, 43, 70032],
    'flute': [73, 5073, 104073, 70073], 'piccolo': [72], 'oboe': [68, 5068, 1068], 'clarinet': [71, 5071, 104071, 1071],
    'bassoon': [70, 1070], 'horn': [60, 70060], 'trumpet': [56, 5056, 70056], 'trombone': [57, 5057, 70057],
    'tuba': [58, 104058, 70058], 'timpani': [47, 70047],
    'sax-soprano': [64], 'sax-alto': [65], 'sax-tenor': [66, 2066], 'sax-baritone': [67],
    'piano': [0, 1, 3000, 2000], 'bass-electric': [33, 34], 'guitar-acoustic': [25, 24, 2025],
    'guitar-clean': [27, 26], 'guitar-distorted': [29, 30], 'voice-male': [3085], 'voice-female': [85],
    'harpsichord': [6, 2006], 'organ': [19], 'harmonica': [22, 1022], 'accordion': [21, 23], 'harp': [46], 'recorder': [74],
    'mandolin': [107], 'vibraphone': [11, 2011],
    'drums': [128000, 128008, 128016, 128032], 'drums-brush': [128040, 128032],
}

# MDB Drums: клас удару → клавіша GM; смуга, де міряти силу удару в міксі установки.
MDB_KEY = {'KD': 36, 'SD': 38, 'SDG': 38, 'SDB': 38, 'SDF': 38, 'SDD': 38, 'SDNS': 38, 'SST': 37, 'CHH': 42, 'PHH': 44,
           'OHH': 46, 'RDC': 51, 'RDB': 53, 'CRC': 49, 'CHC': 52, 'SPC': 55, 'HIT': 50, 'MHT': 47, 'HFT': 43, 'LFT': 41,
           'TMB': 54}
BAND = {36: (40, 150), 38: (1000, 4000), 37: (1000, 4000), 42: (7000, 14000), 44: (7000, 14000), 46: (7000, 14000),
        51: (4000, 10000), 53: (4000, 10000), 49: (4000, 10000), 52: (4000, 10000), 55: (4000, 10000),
        50: (80, 400), 47: (80, 400), 43: (70, 300), 41: (60, 250), 54: (6000, 12000), 59: (4000, 10000)}


def item(name, set_, piece, style, inst, real, notes, **kw):
    progs = kw.pop('programs', None) or PROGRAMS[inst]
    return dict(name=name, set=set_, piece=piece, style=style, inst=inst, real=real, programs=progs, notes=notes, **kw)


def mono_levels(x, notes, win=0.25):
    return [note_level(x, SR, n['t'], n['d'], win) for n in notes]


def set_vel(notes, levels, anchor=110):
    for n, v in zip(notes, velocities(levels, anchor)):
        n['v'] = v
    return notes


# ---------------------------------------------------------------- TRIOS
TRIOS_STYLE = {'brahms': 'романтика, тріо з валторною (Брамс)', 'lussier': 'сучасна камерна (Люсьє)',
               'mozart': 'класицизм, тріо «Кегельштат» (Моцарт)', 'schubert': 'романтика, тріо (Шуберт)',
               'take_five': 'джаз 5/4 (Take Five)'}
TRIOS_INST = {'horn': 'horn', 'violin': 'violin', 'bassoon': 'bassoon', 'trumpet': 'trumpet', 'clarinet': 'clarinet',
              'viola': 'viola', 'cello': 'cello', 'saxophone': 'sax-alto', 'piano': 'piano'}


def trios():
    out = []
    root = glob.glob(f'{REF}/trios/*/')[0]
    for piece in sorted(os.listdir(root)):
        d = os.path.join(root, piece)
        if not os.path.isdir(d): continue
        style = TRIOS_STYLE.get(piece, piece)
        if piece == 'take_five':
            notes = []
            for part, key in (('kick', 36), ('snare', 38), ('ride', 51)):
                x = load(f'{d}/{part}.wav')
                ns = [dict(t=n['t'], d=0.12, p=key) for n in read_notes(f'{d}/{part}.mid')]
                lv = [note_level(x, SR, n['t'] - 0.01, 0.06, peak=True) for n in ns]
                notes += set_vel(ns, lv, 112)
            notes.sort(key=lambda n: n['t'])
            mix = f'{d}/drums-mix.wav'
            if not os.path.exists(mix):
                import soundfile as sf
                parts = [load(f'{d}/{p}.wav') for p in ('kick', 'snare', 'ride')]
                n = max(len(p) for p in parts)
                sf.write(mix, sum(np.pad(p, (0, n - len(p))) for p in parts), SR)
            out.append(item('trios-take_five-drums', 'TRIOS', piece, style, 'drums', mix, notes))
        for f in sorted(glob.glob(f'{d}/*.mid')):
            part = os.path.basename(f)[:-4]
            if part not in TRIOS_INST: continue
            x = load(f'{d}/{part}.wav')
            ns = [dict(t=n['t'], d=n['d'], p=n['p']) for n in read_notes(f)]
            if part == 'piano':
                # Акорди: сила — гучність запису в мить удару (ноти, що вдарені разом, — однакова).
                lv = [note_level(x, SR, n['t'] - 0.01, 0.08, peak=True) for n in ns]
            else:
                lv = mono_levels(x, ns)
            out.append(item(f'trios-{piece}-{part}', 'TRIOS', piece, style, TRIOS_INST[part], f'{d}/{part}.wav',
                            set_vel(ns, lv), synth=f'{d}/{part}_syn.wav'))
    return out


# ---------------------------------------------------------------- MDB Drums
def mdb_genre(song):
    y = glob.glob(f'{REF}/mdb/audio/multi-tracks/MusicDelta_{song}/*_METADATA.yaml')
    if not y: return ''
    m = re.search(r'genre:\s*(.*)', open(y[0]).read())
    return m.group(1).strip() if m else ''


def mdb():
    out = []
    for f in sorted(glob.glob(f'{REF}/mdb/annotations/subclass/*_subclass.txt')):
        song = os.path.basename(f).replace('MusicDelta_', '').replace('_subclass.txt', '')
        wav = f'{REF}/mdb/audio/drum_only/MusicDelta_{song}_Drum.wav'
        if not os.path.exists(wav): continue
        x = load(wav)
        hits = []
        brush = False
        for line in open(f):
            p = line.split()
            if len(p) < 2: continue
            t, lab = float(p[0]), p[1].strip()
            if lab == 'SDB': brush = True
            k = MDB_KEY.get(lab)
            if k is None: continue
            if any(abs(h['t'] - t) < 0.015 and h['p'] == k for h in hits): continue
            hits.append(dict(t=t, d=0.12, p=k))
        if not hits: continue
        # Сила — у смузі свого барабана (у міксі установки інакше хет «чує» бочку).
        bands = {}
        lv = []
        for h in hits:
            lo, hi = BAND[h['p']]
            if (lo, hi) not in bands: bands[(lo, hi)] = band(x, SR, lo, hi)
            lv.append(note_level(bands[(lo, hi)], SR, h['t'] - 0.005, 0.05, peak=True))
        # Окремо для кожного барабана: тихі «привиди» малого — тихі відносно малого, не відносно бочки.
        for k in set(h['p'] for h in hits):
            idx = [i for i, h in enumerate(hits) if h['p'] == k]
            for i, v in zip(idx, velocities([lv[i] for i in idx], 112)):
                hits[i]['v'] = v
        hits.sort(key=lambda h: h['t'])
        genre = mdb_genre(song)
        out.append(item(f'mdb-{song}-drums', 'MDB Drums', song, f'{genre}: {song}', 'drums-brush' if brush else 'drums', wav, hits))
    return out


# ---------------------------------------------------------------- одноголосся: pyin
def transcribe(x, sr, fmin, fmax, plucked=False, min_d=0.07):
    """Ноти одноголосої доріжки: pyin дає висоту кадрів (11,6 мс), нота — відрізок сталої висоти; удар (щипок, язик) —
       новий початок навіть на тій самій висоті. plucked — щипкові: початок — удар, кінець — наступний удар або згасання."""
    import librosa
    from scipy.signal import medfilt
    y = librosa.resample(x, orig_sr=sr, target_sr=22050)
    hop = 256; fr = 22050 / hop
    f0, vf, vp = librosa.pyin(y, fmin=fmin, fmax=fmax, sr=22050, frame_length=2048, hop_length=hop, fill_na=np.nan)
    m = 69 + 12 * np.log2(np.where(np.isfinite(f0), f0, 1.0) / 440.0)
    m = np.where(vf & np.isfinite(f0), m, np.nan)
    ms = m.copy()
    good = np.isfinite(m)
    if good.sum() > 9:
        ms[good] = medfilt(m[good], 7)
    rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=hop)[0]
    rdb = 20 * np.log10(rms + 1e-9)
    on = librosa.onset.onset_detect(y=y, sr=22050, hop_length=hop, backtrack=False, units='frames', delta=0.12)
    onset = np.zeros(len(ms), bool); onset[[o for o in on if o < len(onset)]] = True
    notes = []
    cur = None

    def close(i_end):
        nonlocal cur
        if cur is None: return
        a, b = cur['a'], i_end
        seg = ms[a:b]; seg = seg[np.isfinite(seg)]
        if len(seg) and (b - a) / fr >= min_d:
            notes.append(dict(t=a / fr, d=(b - a) / fr, p=int(round(np.median(seg)))))
        cur = None

    for i in range(len(ms)):
        v = ms[i]
        if not np.isfinite(v):
            if cur is not None and not plucked: close(i)
            elif cur is not None and plucked and rdb[i] < cur['peak'] - 25: close(i)
            continue
        if cur is None:
            cur = dict(a=i, ref=v, peak=rdb[i]); continue
        cur['peak'] = max(cur['peak'], rdb[i])
        jump = abs(v - cur['ref']) > 0.75 and np.all(np.abs(ms[i:i + 3] - v) < 0.5) if i + 3 <= len(ms) else False
        hit = onset[i] and (i - cur['a']) / fr > 0.06
        if jump or hit:
            close(i); cur = dict(a=i, ref=v, peak=rdb[i]); continue
        if plucked and rdb[i] < cur['peak'] - 25:
            close(i); continue
        # Висота ноти — середня перших 150 мс (далі ковзання й вібрато її не зсувають).
        if (i - cur['a']) / fr < 0.15:
            seg = ms[cur['a']:i + 1]; cur['ref'] = float(np.nanmedian(seg))
    close(len(ms))
    return notes


def strokes(x, sr, fmin, fmax, hop=256):
    """Удари (литаври; 15.12, вечір): кожен початок звуку — нота до наступного удару (не довше 2 с), висота — pyin на
       0,05–0,35 с після удару. transcribe() зливав удари однієї висоти, а то й паузи між ними, у «ноти» по 15–40 с —
       і Nota грала один удар там, де живий литаврист грав десяток. Дріб тут — часті окремі удари: записаний дріб v3
       на тих самих місцях звучав далі від живого (0,056 проти 0,029, Freesound 668439)."""
    import librosa
    env = librosa.onset.onset_strength(y=x, sr=sr, hop_length=hop, fmax=2000, n_mels=64)
    on = librosa.onset.onset_detect(onset_envelope=env, sr=sr, hop_length=hop, units='time', backtrack=True, delta=0.03, wait=2)
    rms = librosa.feature.rms(y=x, hop_length=hop)[0]
    peak = float(np.max(rms)) + 1e-9
    hits = []
    for t in on:
        a = int(t * sr / hop)
        if a >= len(rms) or float(np.max(rms[a:a + 8])) < peak * 0.01: continue
        seg = x[int((t + 0.05) * sr): int((t + 0.35) * sr)]
        if len(seg) < sr * 0.1: continue
        f0, vf, _ = librosa.pyin(seg, fmin=fmin, fmax=fmax, sr=sr, frame_length=4096, hop_length=512)
        f0 = f0[vf] if np.any(vf) else f0[~np.isnan(f0)]
        if len(f0): hits.append((float(t), int(round(librosa.hz_to_midi(np.median(f0))))))
    return [dict(t=t, d=min(2.0, (hits[k + 1][0] if k + 1 < len(hits) else t + 2) - t), p=p) for k, (t, p) in enumerate(hits)]


MD_INST = {'electric bass': ('bass-electric', 35, 400, True), 'double bass': ('doublebass-pizz', 35, 400, True),
           'tenor saxophone': ('sax-tenor', 90, 1000, False), 'baritone saxophone': ('sax-baritone', 60, 700, False),
           'alto saxophone': ('sax-alto', 120, 1200, False), 'soprano saxophone': ('sax-soprano', 200, 1600, False),
           'trumpet': ('trumpet', 150, 1400, False), 'flute': ('flute', 240, 2400, False),
           'clarinet': ('clarinet', 130, 1600, False), 'male singer': ('voice-male', 75, 700, False),
           'female singer': ('voice-female', 140, 1100, False)}


def musicdelta():
    out = []
    for y in sorted(glob.glob(f'{REF}/mdb/audio/multi-tracks/*/*_METADATA.yaml')):
        song = os.path.basename(y).replace('MusicDelta_', '').replace('_METADATA.yaml', '')
        t = open(y).read()
        genre = mdb_genre(song)
        for num, inst in re.findall(r'S(\d\d):\s*\n(?:\s+.*\n)*?\s+instrument:\s*(.*)', t):
            inst = inst.strip()
            if inst not in MD_INST: continue
            key, fmin, fmax, plucked = MD_INST[inst]
            wav = glob.glob(f'{os.path.dirname(y)}/*_STEMS/*_STEM_{num}.wav')
            if not wav: continue
            x = load(wav[0])
            ns = transcribe(x, SR, fmin, fmax, plucked)
            if len(ns) < 8: continue
            if key == 'doublebass-pizz':
                for n in ns: n['tech'] = 'pizz'
            out.append(item(f'md-{song}-{num}-{key}', 'MusicDelta', song, f'{genre}: {song}', key, wav[0],
                            set_vel(ns, mono_levels(x, ns))))
    return out


# ---------------------------------------------------------------- PHENICX-Anechoic (+ Aalto mp3)
NAMES = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def note_num(name):
    m = re.match(r'([A-G])([#b]?)(-?\d+)', name.strip())
    return 12 * (int(m.group(3)) + 1) + NAMES[m.group(1)] + (1 if m.group(2) == '#' else -1 if m.group(2) == 'b' else 0)


PH_STYLE = {'mozart': 'класицизм: арія Донни Ельвіри, «Дон Жуан» (Моцарт)', 'beethoven': 'класицизм: симфонія № 7, I ч. (Бетховен)',
            'bruckner': 'романтика: симфонія № 8, скерцо (Брукнер)', 'mahler': 'романтика: симфонія № 1, фінал (Малер)'}
PH_INST = {'violin': 'violin', 'viola': 'viola', 'cello': 'cello', 'doublebass': 'doublebass', 'flute': 'flute',
           'oboe': 'oboe', 'clarinet': 'clarinet', 'bassoon': 'bassoon', 'horn': 'horn', 'trumpet': 'trumpet'}


def harmonic_energy(x, t, d, p):
    """Енергія біля перших трьох гармонік ноти (±40 центів) у перші 0,2 с після вступу, дБ."""
    a = int((t + 0.03) * SR); n = 8192
    seg = x[a:a + n]
    if len(seg) < 1024: return -150.0
    seg = np.pad(seg, (0, n - len(seg)))
    P = np.abs(np.fft.rfft(seg * np.hanning(n))) ** 2
    f = np.fft.rfftfreq(n, 1 / SR); f0 = 440 * 2 ** ((p - 69) / 12)
    e = 0.0
    for h in (1, 2, 3):
        m = (f >= f0 * h * 2 ** (-0.4 / 12)) & (f <= f0 * h * 2 ** (0.4 / 12))
        e += P[m].sum()
    return float(10 * np.log10(e + 1e-15))


def split_by_track(notes, tracks):
    """Розмітка PHENICX — на всю групу (усі скрипки разом); кожну ноту — тим доріжкам, де вона справді звучить."""
    E = np.array([[harmonic_energy(x, n['t'], n['d'], n['p']) for x in tracks] for n in notes])
    med = np.median(E, axis=0)
    out = [[] for _ in tracks]
    for i, n in enumerate(notes):
        top = E[i].max()
        for k in range(len(tracks)):
            if E[i, k] >= top - 10 and E[i, k] >= med[k] - 20:
                out[k].append(dict(n))
    return out


def phenicx():
    root = glob.glob(f'{REF}/phenicx/*/')[0]
    out = []
    section = {}  # твір → {'strings': [...], 'horn': [...], 'trumpet': [...]}: ноти й доріжки груп
    for piece in ('mozart', 'beethoven', 'bruckner', 'mahler'):
        for src in PH_INST:
            ann = f'{root}annotations/{piece}/{src}.txt'
            if not os.path.exists(ann): continue
            notes = []
            for line in open(ann):
                q = line.strip().split(',')
                if len(q) < 3: continue
                t0, t1 = float(q[0]), float(q[1])
                notes.append(dict(t=t0, d=max(0.03, t1 - t0), p=note_num(q[2])))
            files = sorted(glob.glob(f'{root}audio/{piece}/{src}*.wav'), key=lambda f: int(re.sub(r'\D', '', os.path.basename(f)) or 0))
            if not files or not notes: continue
            tracks = [load(f) for f in files]
            per = split_by_track(notes, tracks) if len(tracks) > 1 else [notes]
            grp = 'strings' if src in ('violin', 'viola', 'cello', 'doublebass') else src
            sec = section.setdefault(piece, {}).setdefault(grp, dict(notes=[], files=[]))
            sec['files'] += files
            sec['notes'] += notes
            # Окремі записи: перша доріжка кожного інструмента (і друга, якщо грає іншу партію — другі скрипки).
            picks = [0]
            if len(per) > 1:
                a = {(n['t'], n['p']) for n in per[0]}
                for k in range(1, len(per)):
                    b = {(n['t'], n['p']) for n in per[k]}
                    if len(a & b) < 0.5 * max(1, len(b)) and len(per[k]) >= 20:
                        picks.append(k); break
            for k in picks:
                ns = per[k]
                if len(ns) < 8: continue
                set_vel(ns, mono_levels(tracks[k], ns))
                nm = os.path.basename(files[k])[:-4]
                out.append(item(f'ph-{piece}-{nm}', 'PHENICX', piece, PH_STYLE[piece], PH_INST[src], files[k], ns))
    # Групи (Брукнер, Малер — кілька музикантів на партію): справжня група проти нашого пресета групи.
    GROUP_PROG = {'strings': [48, 49], 'horn': [2060], 'trumpet': [2056]}
    for piece, secs in section.items():
        for grp, sec in secs.items():
            if grp not in GROUP_PROG or len(sec['files']) < 3: continue
            mix = f'{REF}/phenicx/{piece}-{grp}-mix.wav'
            if not os.path.exists(mix):
                import soundfile as sf
                xs = [load(f) for f in sec['files']]
                n = max(len(x) for x in xs)
                sf.write(mix, sum(np.pad(x, (0, n - len(x))) for x in xs) / np.sqrt(len(xs)), SR)
            xm = load(mix)
            seen = set(); ns = []
            for n in sorted(sec['notes'], key=lambda n: n['t']):
                k = (round(n['t'], 2), n['p'])
                if k in seen: continue
                seen.add(k); ns.append(dict(n))
            lv = [note_level(xm, SR, n['t'] - 0.01, 0.1, peak=True) for n in ns]
            out.append(item(f'ph-{piece}-{grp}-section', 'PHENICX', piece, PH_STYLE[piece], f'{grp}-section', mix,
                            set_vel(ns, lv), programs=GROUP_PROG[grp]))
    return out


AALTO = {  # партія → (інструмент, наші програми, fmin, fmax, щипкове/удар)
    'trb1': ('trombone', None, 60, 700, False), 'tuba': ('tuba', None, 30, 400, False),
    # fl1 у Малера — флейта, не пікколо (висота та сама, що в PHENICX flute: медіана 84) — лише Малер, Брукнерову є в PHENICX.
    'fl1': ('flute', None, 500, 4500, False), 'timp': ('timpani', None, 55, 320, True), 'timp1': ('timpani', None, 55, 320, True),
    'timp2': ('timpani', None, 55, 320, True),  # другі литаври Малера (15.12, вечір — дособрати литаври)
}


def aalto():
    out = []
    for piece in ('beethoven', 'bruckner', 'mahler'):  # Бетховен — лише литаври (fetch-refs.sh)
        for part, (inst, progs, fmin, fmax, plucked) in AALTO.items():
            if part == 'fl1' and piece != 'mahler': continue
            f = f'{REF}/aalto/{piece}/{piece}_{part}_6.mp3'
            if not os.path.exists(f): continue
            x = load(f)
            ns = strokes(x, SR, fmin, fmax) if inst == 'timpani' else transcribe(x, SR, fmin, fmax, plucked)
            if len(ns) < 8: continue
            out.append(item(f'aalto-{piece}-{part}', 'Aalto', piece, PH_STYLE[piece], inst, f, set_vel(ns, mono_levels(x, ns))))
        # Тромбони групою (Брукнер, Малер: три тромбони) — наш пресет групи.
        fs = [f'{REF}/aalto/{piece}/{piece}_trb{k}_6.mp3' for k in (1, 2, 3)]
        if all(os.path.exists(f) for f in fs):
            xs = [load(f) for f in fs]; n = max(len(x) for x in xs)
            ns = []
            for x in xs: ns += transcribe(x, SR, 60, 700, False)
            mix = f'{REF}/aalto/{piece}-trombones-mix.wav'
            if not os.path.exists(mix):
                import soundfile as sf
                sf.write(mix, sum(np.pad(x, (0, n - len(x))) for x in xs) / np.sqrt(3), SR)
            xm = load(mix)
            ns.sort(key=lambda n: n['t'])
            lv = [note_level(xm, SR, n['t'] - 0.01, 0.1, peak=True) for n in ns]
            out.append(item(f'aalto-{piece}-trombone-section', 'Aalto', piece, PH_STYLE[piece], 'trombone-section', mix,
                            set_vel(ns, lv), programs=[2057]))
    return out


# ---------------------------------------------------------------- GuitarSet (CC BY 4.0)
GS_STYLE = {'BN': 'боса-нова', 'Funk': 'фанк', 'Jazz': 'джаз', 'Rock': 'рок', 'SS': 'пісня під гітару (singer-songwriter)'}


def guitarset():
    """П'ять стилів × два гітаристи × акомпанемент і соло (перша гармонічна послідовність): ноти з розмітки JAMS по
       струнах (струна 1 — найвища: s = 6 − data_source), сила — за піком гучності запису в момент удару."""
    root = f'{REF}/guitarset'
    out = []
    for style in GS_STYLE:
        for player in ('00', '03'):
            for mode in ('comp', 'solo'):
                js = sorted(glob.glob(f'{root}/annotation/{player}_{style}1-*_{mode}.jams'))
                if not js: continue
                name = os.path.basename(js[0])[:-5]
                wav = f'{root}/mic/{name}_mic.wav'
                if not os.path.exists(wav): continue
                j = json.load(open(js[0]))
                notes = []
                for a in j['annotations']:
                    if a['namespace'] != 'note_midi': continue
                    st = 6 - int(a['annotation_metadata']['data_source'])
                    for o in a['data']:
                        notes.append(dict(t=float(o['time']), d=max(0.03, float(o['duration'])), p=int(round(o['value'])), s=st))
                notes.sort(key=lambda n: n['t'])
                if len(notes) < 8: continue
                x = load(wav)
                lv = [note_level(x, SR, n['t'] - 0.005, 0.06, peak=True) for n in notes]
                out.append(item(f'gs-{name}', 'GuitarSet', name, GS_STYLE[style] + (' — акомпанемент' if mode == 'comp' else ' — соло'),
                                'guitar-acoustic', wav, set_vel(notes, lv, anchor=112)))
    return out


# ---------------------------------------------------------------- Choral Singing Dataset (CC BY 4.0; хор v3 частково з нього)
CSD_PART = {'Soprano': ('soprano', 'female', 180, 1100), 'ContraAlt': ('alto', 'female', 140, 900),
            'Tenor': ('tenor', 'male', 100, 600), 'Bajos': ('bass', 'male', 65, 400)}


def csd():
    """Окремий співак (перший у партії) — проти нашого сольного голосу; чотири співаки партії разом — проти хору."""
    root = f'{SRC}/csd/x/ChoralSingingDataset'
    out = []
    for piece_dir in sorted(glob.glob(f'{root}/*/')):
        piece = os.path.basename(piece_dir.rstrip('/'))
        for part, (pname, sex, fmin, fmax) in CSD_PART.items():
            fs = sorted(f for f in glob.glob(f'{piece_dir}Individual voices/*.wav') if re.search(part, os.path.basename(f), re.I))
            if len(fs) < 2: continue
            x1 = load(fs[0])
            ns = transcribe(x1, SR, fmin, fmax, False)
            if len(ns) < 8: continue
            key = f'csd-{piece.replace(" ", "")}-{pname}'
            style = f'хор a cappella: «{piece}», партія {pname}'
            out.append(item(key + '-solo', 'CSD', piece, style, f'voice-{sex}', fs[0], set_vel([dict(n) for n in ns], mono_levels(x1, ns))))
            mix = f'{REF}/csd-{piece.replace(" ", "")}-{pname}-mix.wav'
            if not os.path.exists(mix):
                import soundfile as sf
                xs = [load(f) for f in fs[:4]]
                n = max(len(x) for x in xs)
                sf.write(mix, sum(np.pad(x, (0, n - len(x))) for x in xs) / np.sqrt(len(xs)), SR)
            xm = load(mix)
            out.append(item(key + '-section', 'CSD', piece, style, 'choir', mix, set_vel([dict(n) for n in ns], mono_levels(xm, ns)),
                            programs=[2052, 52] if sex == 'female' else [3052, 52]))
    return out


# ---------------------------------------------------------------- MusicDelta: акорди (гітари, фортепіано) — Basic Pitch
_bp = None


def poly_notes(path, fmin, fmax, min_ms=60):
    """Многоголоса транскрипція (Basic Pitch, Spotify; порт на PyTorch — github.com/gudgud96/basic-pitch-torch, Apache 2.0):
       ноти з початком, кінцем і висотою. Пакети — окремо від середовища (tools-ext/pylib)."""
    global _bp
    ext = os.path.expanduser('~/Documents/nota-omr/sound/tools-ext')
    for d in (f'{ext}/basic-pitch-torch', f'{ext}/pylib'):
        if d not in sys.path: sys.path.insert(0, d)
    import torch
    from basic_pitch_torch.model import BasicPitchTorch
    from basic_pitch_torch.inference import run_inference
    from basic_pitch_torch import note_creation as infer
    import scipy.signal
    if not hasattr(scipy.signal, 'gaussian'): scipy.signal.gaussian = scipy.signal.windows.gaussian  # нова scipy
    if _bp is None:
        torch.set_num_threads(8)
        _bp = BasicPitchTorch()
        _bp.load_state_dict(torch.load(f'{ext}/basic-pitch-torch/assets/basic_pitch_pytorch_icassp_2022.pth', weights_only=True))
        _bp.eval()
    with torch.no_grad():
        out = run_inference(path, _bp, None)
    _, ev = infer.model_output_to_notes(out, onset_thresh=0.5, frame_thresh=0.3, min_note_len=int(round(min_ms / 1000 * 22050 / 256)),
                                        min_freq=fmin, max_freq=fmax, multiple_pitch_bends=False, melodia_trick=True)
    return sorted((dict(t=float(st), d=max(0.05, float(en - st)), p=int(pt)) for st, en, pt, amp, _ in ev), key=lambda n: (n['t'], n['p']))


MD_POLY = {'clean electric guitar': ('guitar-clean', 75, 1400), 'distorted electric guitar': ('guitar-distorted', 75, 1400),
           'acoustic guitar': ('guitar-acoustic', 75, 1400), 'piano': ('piano', 27, 4200)}


def mdpoly():
    out = []
    for y in sorted(glob.glob(f'{REF}/mdb/audio/multi-tracks/*/*_METADATA.yaml')):
        song = os.path.basename(y).replace('MusicDelta_', '').replace('_METADATA.yaml', '')
        t = open(y).read()
        genre = mdb_genre(song)
        for num, inst in re.findall(r'S(\d\d):\s*\n(?:\s+.*\n)*?\s+instrument:\s*(.*)', t):
            inst = inst.strip()
            if inst not in MD_POLY: continue
            key, fmin, fmax = MD_POLY[inst]
            wav = glob.glob(f'{os.path.dirname(y)}/*_STEMS/*_STEM_{num}.wav')
            if not wav: continue
            ns = poly_notes(wav[0], fmin, fmax)
            if len(ns) < 8: continue
            x = load(wav[0])
            lv = [note_level(x, SR, n['t'] - 0.01, 0.08, peak=True) for n in ns]
            out.append(item(f'md-{song}-{num}-{key}', 'MusicDelta', song, f'{genre}: {song}', key, wav[0], set_vel(ns, lv)))
    return out


# ---------------------------------------------------------------- Wikimedia Commons (PD, CC0, CC BY, CC BY-SA)
COMMONS = [  # (файл, інструмент, стиль, многоголосо?)
    ('988-v01.lehman1.ogg', 'harpsichord', 'бароко: Бах, Гольдберг-варіації, вар. 1 (клавесин)', True),
    ('988-v04.lehman1.ogg', 'harpsichord', 'бароко: Бах, Гольдберг-варіації, вар. 4 (клавесин)', True),
    ('Louis Couperin Chaconne en ré.ogg', 'harpsichord', 'бароко: Л. Куперен, чакона (клавесин)', True),
    ('Dandrieu Duo Trompettes.ogg', 'organ', 'бароко: Дандріє, дует труб (орган)', True),
    ('Cabaniles Tiento.ogg', 'organ', 'бароко: Кабанільєс, тієнто (орган)', True),
    ('Dubois in paradisum 1.ogg', 'organ', 'романтика: Дюбуа, In paradisum (орган)', True),
    ('Couperin-plein jeu kyrie messe pour les couvents.ogg', 'organ', 'бароко: Ф. Куперен, plein jeu (орган)', True),
    ('Blues Harp1.ogg', 'harmonica', 'блюз (губна гармоніка)', True),
    ('Marineband1.ogg', 'harmonica', 'фолк (губна гармоніка Marine Band)', True),
    ('Fredrikavalsen - SMV - SVA BB 3558 09.wav', 'accordion', 'шведський фолк: вальс (акордеон)', True),
    ('Polka - SMV - SVA BB 1961 06.wav', 'accordion', 'шведський фолк: полька (акордеон)', True),
    ('Medieval Dream by Frank Schröter.ogg', 'harp', 'середньовічна стилізація (арфа)', True),
    ('Soparino demo.ogg', 'recorder', 'сопраніно-блокфлейта (демо)', False),
    ('MandolinenDemo.ogg', 'mandolin', 'мандоліна (демо)', True),
    ('F scale on vibraphone.oga', 'vibraphone', 'гама фа мажор (вібрафон)', True),
    # 15.12, вечір (дособрати сопрано-саксофон і губну гармоніку; ті самі записи, що для замірів вібрато й гармоніки раніше)
    ('Georg Philipp Telemann - Fantasia No 11 - Soprano saxophone - David Hernando Vitores.ogg', 'sax-soprano',
     'бароко: Телеман, фантазія № 11 (сопрано-саксофон)', False),
    ('Niccolò Paganini - Caprice No.24 Arr for alto saxophone - David Hernando Vitores.ogg', 'sax-alto',
     'романтика: Паганіні, каприс № 24 (альт-саксофон)', False),
    ('Jakob Dont - Caprice Dont Mib Major - Arr for tenor saxophone - David Hernando Vitores.ogg', 'sax-tenor',
     'романтика: Донт, каприс мі-бемоль мажор (тенор-саксофон)', False),
    ('St James Infirmary by Julien Grandgagnage-tenor sax.oga', 'sax-tenor', 'джаз: St. James Infirmary (тенор-саксофон)', False),
    ('Harmonica.ogg', 'harmonica', 'губна гармоніка (mastermesh, 1)', True),
    ('Harmonica 02.ogg', 'harmonica', 'губна гармоніка (mastermesh, 2)', True),
    ('Harmonica 05.ogg', 'harmonica', 'губна гармоніка (mastermesh, 5)', True),
    ('Harmonica playing.ogg', 'harmonica', 'губна гармоніка (mastermesh, гра)', True),
]
COMMONS_RANGE = {'harpsichord': (40, 2100), 'organ': (30, 2100), 'harmonica': (180, 2400), 'accordion': (60, 2100),
                 'harp': (30, 3000), 'recorder': (500, 3000), 'mandolin': (190, 2100), 'vibraphone': (170, 1800),
                 'sax-soprano': (200, 1800), 'sax-alto': (130, 1300), 'sax-tenor': (95, 950)}


def commons_fetch(title, folder):
    import urllib.request, urllib.parse, time
    path = f'{folder}/{title}'
    if os.path.exists(path): return path
    q = urllib.parse.urlencode(dict(action='query', format='json', titles='File:' + title, prop='imageinfo', iiprop='url'))
    req = lambda u: urllib.request.Request(u, headers={'User-Agent': 'nota-audit/1.0 (local research script)'})
    for k in range(4):
        try:
            with urllib.request.urlopen(req('https://commons.wikimedia.org/w/api.php?' + q), timeout=40) as r:
                url = list(json.load(r)['query']['pages'].values())[0]['imageinfo'][0]['url']
            with urllib.request.urlopen(req(url), timeout=300) as r, open(path + '.part', 'wb') as f:
                f.write(r.read())
            os.rename(path + '.part', path)
            time.sleep(45)  # Commons обмежує частоту завантажень (HTTP 429)
            return path
        except Exception as e:
            print('   повтор', title, e, flush=True); time.sleep(120 * (k + 1))
    return None


def commons():
    folder = f'{REF}/commons'
    os.makedirs(folder, exist_ok=True)
    out = []
    for title, inst, style, poly in COMMONS:
        f = commons_fetch(title, folder)
        if not f: continue
        fmin, fmax = COMMONS_RANGE[inst]
        x = load(f)
        ns = poly_notes(f, fmin, fmax) if poly else transcribe(x, SR, fmin, fmax, False)
        if len(ns) < 8: continue
        lv = [note_level(x, SR, n['t'] - 0.01, 0.08, peak=True) for n in ns] if poly else mono_levels(x, ns)
        key = re.sub(r'[^\w]+', '-', os.path.splitext(title)[0]).strip('-')[:40]
        out.append(item(f'cm-{key}', 'Commons', title, style, inst, f, set_vel(ns, lv)))
    return out


# ---------------------------------------------------------------- Freesound (CC0, CC BY, CC BY-NC — лише для замірів)
# 15.12, вечір (власник: «Да, дособери» — литаври, губна гармоніка, гобой, сопрано-саксофон): живі соло без супроводу й
# без ефектів (не віртуальні інструменти — за описом автора); звук — mp3 128 кбіт/с з freesound.org (fetch-refs.sh).
FREESOUND = [  # (номер, автор, інструмент, стиль, многоголосо?)
    ('171198', 'vedas', 'sax-soprano', 'фанк і джаз: соло сопрано-саксофона (з ревербом)', False),
    ('91779', 'zinzan_101', 'sax-soprano', 'сопрано-саксофон: фрази (мікрофон біля розтруба)', False),
    ('46688', 'uauaua', 'sax-soprano', 'вільний джаз: сопрано-саксофон', False),
    ('46695', 'uauaua', 'sax-soprano', 'сопрано-саксофон: фраза', False),
    ('323041', 'piermic', 'oboe', 'імпровізація: гобой (Marigaux)', False),
    ('668439', 'Ustym_Petrovych', 'timpani', 'п\'єса для литавр (відрізок)', False),
    ('224002', 'secretmojo', 'harmonica', 'блюз: «гудки потяга» (Hohner Blues Harp)', True),
    ('196565', 'SeryLis', 'harmonica', 'блюз (Hohner Silverstar)', True),
    ('245091', 'NeilSeggar', 'harmonica', 'блюз: імпровізація (гармоніка соль)', True),
    ('132712', 'JustPlainPhillip', 'harmonica', 'каджун: фраза (Hohner Blues Harp)', True),
    ('403104', 'Vibratair', 'harmonica', 'блюз (Marine Band)', True),
    ('403113', 'Vibratair', 'harmonica', 'блюз: джем (Marine Band)', True),
    ('391886', 'laizgomes', 'harmonica', 'мелодія (губна гармоніка)', True),
    ('371903', 'JD_Brick_Productions', 'harmonica', '«Twinkle, twinkle, little star» (губна гармоніка)', True),
    ('2634', 'TexasMusicForge', 'harmonica', 'блюз: Остін, Техас (без обробки)', True),
]
FREESOUND_RANGE = {'sax-soprano': (200, 1800), 'oboe': (220, 1800), 'timpani': (55, 320), 'harmonica': (180, 2400)}


def freesound():
    out = []
    for sid, user, inst, style, poly in FREESOUND:
        f = f'{REF}/freesound/{sid}.mp3'
        if not os.path.exists(f): continue
        fmin, fmax = FREESOUND_RANGE[inst]
        x = load(f)
        ns = poly_notes(f, fmin, fmax) if poly else strokes(x, SR, fmin, fmax) if inst == 'timpani' else transcribe(x, SR, fmin, fmax)
        if len(ns) < 8: continue
        lv = [note_level(x, SR, n['t'] - 0.01, 0.08, peak=True) for n in ns] if poly else mono_levels(x, ns)
        out.append(item(f'fs-{sid}-{inst}', 'Freesound', f'{user}/{sid}', style, inst, f, set_vel(ns, lv)))
    return out


def phenicx_more():
    """Решта музикантів партії PHENICX (15.12, вечір — дособрати гобой): другі–четверті гобої Брукнера й Малера, кожен —
       окремий запис; ноти — ті, що справді звучать на доріжці (split_by_track). phenicx() бере лише першого."""
    root = glob.glob(f'{REF}/phenicx/*/')[0]
    out = []
    for piece in ('bruckner', 'mahler'):
        for src in ('oboe',):
            notes = []
            for line in open(f'{root}annotations/{piece}/{src}.txt'):
                q = line.strip().split(',')
                if len(q) >= 3: notes.append(dict(t=float(q[0]), d=max(0.03, float(q[1]) - float(q[0])), p=note_num(q[2])))
            files = sorted(glob.glob(f'{root}audio/{piece}/{src}*.wav'), key=lambda f: int(re.sub(r'\D', '', os.path.basename(f)) or 0))
            tracks = [load(f) for f in files]
            per = split_by_track(notes, tracks)
            for k in range(1, len(per)):
                ns = per[k]
                if len(ns) < 20: continue
                set_vel(ns, mono_levels(tracks[k], ns))
                out.append(item(f'ph-{piece}-{os.path.basename(files[k])[:-4]}', 'PHENICX+', piece, PH_STYLE[piece], PH_INST[src], files[k], ns))
    return out


# ---------------------------------------------------------------- KRAISLER, ChoraleBricks (26.12)
KRAISLER = os.path.join(SRC, 'live/kraisler/KRAISLER')
KR_TITLE = {1: 'Чайковський, романс ор. 51 № 6', 2: 'Крейслер, «Preghiera»', 9: 'Франк, соната ля мажор', 11: 'Шуман, «Любов поета»',
            12: 'Шуман, «Любов поета» (2)', 13: 'Бетховен, соната № 5', 14: 'Понсе — Хейфец, «Естрельїта»', 15: 'Рахманінов, «Вокаліз»',
            16: 'Чайковський, «Мелодія»', 17: 'Моцарт, концерт № 3', 18: 'Крейслер, «Муки кохання»', 19: 'Крейслер, «Радощі кохання»',
            20: 'Мендельсон, концерт'}


def kraisler():
    """KRAISLER (KAIST, 2026; CC BY 4.0, але автори дописали «may not be used for commercial purposes» — лише для замірів
    і власного прослуховування, у програму не йде): професійний скрипаль, доріжка без сторонніх звуків (окрема кімната), ноти розмітили
    автори. Беремо «dry» — без залу. Зенодо 21082251 → ~/Documents/nota-omr/sound/src/live/kraisler."""
    out = []
    for i in range(1, 21):
        f = f'{KRAISLER}/performance_wav/{i:02d}_VN_dry.wav'
        rows = [l.split(',') for l in open(f'{KRAISLER}/annotation_csv/{i:02d}_notes_VN.csv').read().split()[1:]]
        ns = [dict(t=float(a), d=float(b) - float(a), p=int(p)) for a, b, p, _ in rows if float(b) - float(a) > 0.03]
        ns.sort(key=lambda n: n['t'])
        out.append(item(f'kr-{i:02d}-violin', 'KRAISLER', f'{i:02d}', KR_TITLE.get(i, 'скрипка й фортепіано'), 'violin', f, set_vel(ns, mono_levels(load(f), ns)), programs=[40, 5040, 6040]))
    return out


BRICKS = os.path.join(SRC, 'live/bricks/01_AudioAndAnnotations')
BR_INST = {'Alto Saxophone': 'sax-alto', 'Baritone Saxophone': 'sax-baritone', 'Clarinet': 'clarinet', 'Flute': 'flute', 'Oboe': 'oboe',
           'English horn': 'english-horn', 'French horn': 'horn', 'Trombone': 'trombone', 'Trumpet': 'trumpet', 'Tuba': 'tuba',
           'Bass Clarinet': 'bass-clarinet'}
BR_PROG = {'english-horn': [69], 'bass-clarinet': [2071]}


def bricks():
    """ChoraleBricks (AudioLabs Erlangen, 2025–2026; CC BY 4.0): десять хоралів, кожен голос окремо зіграли живі духовики;
    ноти — розмітка авторів. Зенодо 20849469 → ~/Documents/nota-omr/sound/src/live/bricks."""
    out = []
    rows = [l.split(';') for l in open(f'{BRICKS}/metadata_tracks.csv', encoding='utf8').read().splitlines()[1:]]
    for song, part, inst, audio, _, notes, *_ in rows:
        if inst not in BR_INST: continue
        f, nf = f'{BRICKS}/{song}/tracks/{audio}', f'{BRICKS}/{song}/annotations/{notes}'
        if not os.path.exists(f) or not os.path.exists(nf): continue
        ns = []
        for l in open(nf).read().splitlines()[1:]:
            c = l.split(';')
            ns.append(dict(t=float(c[0]), d=float(c[2]), p=int(c[3])))
        ns = [n for n in ns if n['d'] > 0.05]
        k = BR_INST[inst]
        out.append(item(f'br-{song.split("_")[1][:18]}-{part}-{k}', 'BRICKS', song, 'хорал', k, f, set_vel(ns, mono_levels(load(f), ns)), programs=BR_PROG.get(k) or PROGRAMS[k][:2]))
    return out


URMP = os.path.join(SRC, 'live/urmp')
# Саксофон URMP — альт: у назвах файлів стоїть лише «sax», але всі 11 партій лежать у клавішах 50–81 (ре малої — ля
# другої): нижче 56 сопрано не грає, вище 76 не грає тенор, а альт (49–81) бере все (заміряно 26.12 за розміткою нот).
UR_INST = {'vn': 'violin', 'va': 'viola', 'vc': 'cello', 'db': 'doublebass', 'fl': 'flute', 'ob': 'oboe', 'cl': 'clarinet', 'bn': 'bassoon',
           'hn': 'horn', 'tpt': 'trumpet', 'tbn': 'trombone', 'tba': 'tuba', 'sax': 'sax-alto'}


def _urmp_one(job):
    d, f = job
    k, i, num, title = re.match(r'AuSep_(\d+)_([a-z]+)_(\d+)_(.+)\.wav$', f).groups()
    ns = []
    for l in open(f'{URMP}/{d}/{f.replace("AuSep", "Notes")[:-4]}.txt').read().splitlines():
        c = l.split()
        if len(c) == 3 and float(c[1]) > 0 and float(c[2]) > 0.05:
            ns.append(dict(t=float(c[0]), d=float(c[2]), p=int(round(69 + 12 * np.log2(float(c[1]) / 440)))))
    ns.sort(key=lambda n: n['t'])
    path = f'{URMP}/{d}/{f}'
    return item(f'ur-{num}-{k}-{UR_INST[i]}', 'URMP', num, title, UR_INST[i], path, set_vel(ns, mono_levels(load(path), ns)))


def urmp():
    """URMP (Рочестерський університет; CC0 1.0): 44 камерні п'єси, кожну партію живий музикант зіграв окремо, ноти розмітили й
    перевірили автори. Dryad 10.5061/dryad.ng3r749 → ~/Documents/nota-omr/sound/src/live/urmp. Саксофон — альт (UR_INST)."""
    from concurrent.futures import ProcessPoolExecutor
    jobs = [(d, f) for d in sorted(os.listdir(URMP)) if os.path.isdir(f'{URMP}/{d}') for f in sorted(os.listdir(f'{URMP}/{d}'))
            if f.startswith('AuSep_') and f.split('_')[2] in UR_INST]
    with ProcessPoolExecutor(6) as ex:
        return list(ex.map(_urmp_one, jobs))


SETS = {'trios': trios, 'mdb': mdb, 'musicdelta': musicdelta, 'phenicx': phenicx, 'aalto': aalto, 'guitarset': guitarset, 'csd': csd, 'mdpoly': mdpoly, 'commons': commons,
        'freesound': freesound, 'phenicxmore': phenicx_more, 'kraisler': kraisler, 'bricks': bricks, 'urmp': urmp}

if __name__ == '__main__':
    outp = sys.argv[1]
    want = sys.argv[2:] or list(SETS)
    items = json.load(open(outp)) if os.path.exists(outp) else []
    for s in want:
        new = SETS[s]()
        items = [i for i in items if i['set'] != new[0]['set']] if new else items
        items += new
        print(f'{s}: {len(new)} записів, {sum(len(i["notes"]) for i in new)} нот')
        for i in new:
            print(f'   {i["name"]:<40} {i["inst"]:<16} нот {len(i["notes"]):4d}  наші: {i["programs"]}')
    json.dump(items, open(outp, 'w'), ensure_ascii=False)
