# -*- coding: utf-8 -*-
# Пакет живих нот одного інструмента для самої програми (lib/nota/live): записи цілих виконань, стиснені Opus, і таблиця
# нот (units.py → pool.py), з яких програма складає партію так само, як проба proto.py.
#   python -I pack.py <інструмент> <pool-….json> <вихід.nlp> [--kbps 96] [--sets ur,br] [--first ur] [--jobs 6]
# Хор (pool.py: «музиканти» — партії soprano, alto, tenor, bass):
#   python -I pack.py voicefemale pool-voicefemale.json nota-live-voicefemale-v1.nlp --sets vs --first vs
#   python -I pack.py choir pool-choir.json nota-live-choir-v1.nlp --sets soprano,alto,tenor,bass --first soprano,alto,tenor,bass
#
# Що в пакеті (усе — little-endian):
#   «NLP1», u32 довжина опису (JSON), u32 довжина таблиці розмірів пакетів, опис, таблиця (u16 на пакет Opus, записи підряд),
#   далі самі пакети Opus (20 мс, 48 кГц, моно) — без обгортки Ogg, щоб брати з файла лише потрібну ноту.
# Запис НЕ переробляється: лише зводиться до моно 48 кГц і стискається. Пакети, яких не торкається жодна придатна нота,
# у файл не йдуть (розмір 0). У хору з кожної партії ще зрізано гул нижче її найнижчої ноти (PART_LOW): пакет один на
# чотири партії, а рушій ріже гул за одним числом на пакет — басовим.
# The Spheres (CC BY-SA 4.0) сюди не береться: її умова «поширюй так само» перейшла б на все, що людина збереже з програми.
import json, os, re, struct, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
import numpy as np

args = sys.argv[1:]
opt = lambda k, d=None: args[args.index(k) + 1] if k in args else d
INST, POOL, OUT = args[0], args[1], args[2]
KBPS = int(opt('--kbps', '96'))
# KRAISLER (kr) у пакети не йде (26.12): на сторінці набору поруч із CC BY 4.0 стоїть «may not be used for commercial
# purposes» — за правилом проєкту такі записи лише для замірів і власного прослуховування.
SETS = opt('--sets', 'ur,br').split(',')
FIRST = opt('--first', 'ur').split(',')        # чиїм рівнем і строєм міряється решта; їхні ноти беруться першими
JOBS = int(opt('--jobs', '6'))
# ROLL — пакетів перед потрібним місцем, щоб розпаковувач «розігнався»: після стрибка він сходиться до безперервного
# розпакування на ~6 дБ за пакет (заміряно 26.12: 6 пакетів — різниця −33 дБ, 16 — −93 дБ, 25 — −139 дБ).
SR, FRAME, ROLL = 48000, 960, 16
PRIOR = float(opt('--prior', '1.5'))          # надбавка до ціни ноти не з основного набору

# Чиї записи й на яких умовах (у програмі показується в «Про програму» й лежить поруч із пакетами).
SOURCES = {
    'ur': 'URMP — University of Rochester Multi-Modal Music Performance Dataset (B. Li, X. Liu, K. Dinesh, Z. Duan, G. Sharma), CC0 1.0, doi:10.5061/dryad.ng3r749',
    'br': 'ChoraleBricks (S. Balke, A. Berndt, M. Müller), CC BY 4.0, doi:10.5281/zenodo.20849469',
    'kr': 'KRAISLER (H. Kim, J. Park, S. Lee, T. Kwon, S. Won, J. Nam), CC BY 4.0 із застереженням «not for commercial purposes», doi:10.5281/zenodo.21082251 — у програму не йде',
}
# Хорові партії (csd_refs.py): четверо співаків партії, записані разом, кожен у свій мікрофон.
CSD = 'Choral Singing Dataset (H. Cuesta, E. Gómez, A. Martorell, F. Loáiciga, ICMPC 2018), CC BY 4.0, doi:10.5281/zenodo.1286570'
SOURCES.update({g: CSD for g in ('soprano', 'alto', 'tenor', 'bass')})
# Сольні голоси (vocalset_refs.py): один співак на пакет — гами, арпеджіо й довгі ноти на «а».
SOURCES['vs'] = 'VocalSet (J. Wilkins, P. Seetharaman, A. Wahl, B. Pardo, ISMIR 2018), CC BY 4.0, doi:10.5281/zenodo.1442513'
# Нижче найнижчої ноти партії — гул і поштовхи мікрофона в руці (prep.py LOWCUT): зрізається ще до стискання.
PART_LOW = {'soprano': 180, 'alto': 150, 'tenor': 100, 'bass': 65}


def chain(U):
    """Те саме, що proto.py chain(): кінець зв'язаної ноти — мить, де в записі починається наступна; dipn — наскільки там тихшає."""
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


def ogg_packets(data):
    """Пакети з файла Ogg: сторінки «OggS», таблиця відрізків по 255 байтів; пакет може переходити на наступну сторінку."""
    out, cur, at = [], b'', 0
    while at < len(data):
        assert data[at:at + 4] == b'OggS', 'не Ogg'
        nseg = data[at + 26]
        lace = data[at + 27:at + 27 + nseg]
        at += 27 + nseg
        for n in lace:
            cur += data[at:at + n]
            at += n
            if n < 255:
                out.append(cur)
                cur = b''
    return out


def encode(job):
    """Запис → моно 48 кГц → Opus. Повертає (pre-skip, пакети, довжина в семплах 48 кГц)."""
    wav, tmp, low = job
    f = os.path.join(tmp, re.sub(r'\W+', '_', wav)[-120:])
    # pan — середнє каналів (як proto.py cut()); soxr — якісне зведення 44,1 → 48 кГц
    base = ['ffmpeg', '-v', 'error', '-y', '-i', wav, '-af', 'pan=mono|c0=' + '+'.join(f'{1 / ch(wav):.6f}*c{i}' for i in range(ch(wav))) + ',aresample=48000:resampler=soxr:precision=28']
    subprocess.run(base + ['-f', 'f32le', f + '.f32'], check=True)
    n = os.path.getsize(f + '.f32') // 4
    if low:
        from scipy.signal import butter, sosfiltfilt      # той самий фільтр, що prep.highpass і рушій (dsp.ts highpass)
        x = np.fromfile(f + '.f32', np.float32).astype(np.float64)
        sosfiltfilt(butter(4, low, 'highpass', fs=SR, output='sos'), x).astype(np.float32).tofile(f + '.f32')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', f + '.f32', '-c:a', 'libopus', '-b:a', f'{KBPS}k', '-vbr', 'on', '-application', 'audio',
                    '-frame_duration', '20', '-f', 'ogg', f + '.opus'], check=True)
    P = ogg_packets(open(f + '.opus', 'rb').read())
    assert P[0][:8] == b'OpusHead' and P[1][:8] == b'OpusTags', wav
    pre = struct.unpack('<H', P[0][10:12])[0]
    os.remove(f + '.f32')
    os.remove(f + '.opus')
    return pre, P[2:], n


_ch = {}


def ch(wav):
    if wav not in _ch:
        _ch[wav] = int(subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', wav], capture_output=True, text=True, check=True).stdout.strip())
    return _ch[wav]


LOWCUT = {'violin': 150, 'viola': 100, 'cello': 50, 'doublebass': 32, 'flute': 200, 'oboe': 180, 'clarinet': 110, 'bassoon': 45, 'horn': 60,
          'trumpet': 125, 'trombone': 50, 'tuba': 30,      # prep.py LOWCUT: нижче в інструмента нот немає — лише гул кімнати
          # найнижча нота інструмента: англійський ріжок — мі малої (165 Гц), альт-саксофон — ре-бемоль малої (139 Гц),
          # баритон-саксофон — до великої (65 Гц), бас-кларнет — сі-бемоль контроктави (58 Гц)
          'englishhorn': 120, 'saxalto': 100, 'saxbaritone': 50, 'bassclarinet': 42,
          'choir': 65,     # найнижча нота басів — фа великої (87 Гц); вищі партії зрізано ще в записі (PART_LOW)
          'voicefemale': 180, 'voicemale': 85}      # сі малої (247 Гц) і ля-дієз великої (117 Гц)


def rooms(U):
    """Те саме, що proto.py rooms(): довгі рівні паузи в записах — найдовші з тихих, щонайбільше 12."""
    R = [u for u in U if 'room' in u]
    if not R:
        return []
    mid = np.median([u['room'][0] for u in R])
    good = [u for u in R if u['room'][0] < mid + 3 and u['room'][1] < mid + 9] or R
    good.sort(key=lambda u: u['e'] - u['g1'])
    return good[:12]


def main():
    U = [u for u in json.load(open(POOL)) if u['grp'] in SETS]
    chain(U)
    good = [u for u in U if u['sure'] >= 0.6 and u.get('alien', 0) < 0.3]
    grps = sorted({u['grp'] for u in good}, key=lambda g: (g not in FIRST, g))
    first = [g for g in grps if g in FIRST] or grps
    # Стрій і рівень — як у proto.py play(): медіани по записах основного набору (у пробі — --src); стрій — ще й окремо
    # для кожного набору: музиканти настроюються по-різному, а власна інтонація рахується від свого строю.
    P = [u for u in U if u['grp'] in first]
    floor = rooms(P)
    wavs = sorted({u['wav'] for u in good + floor})
    rec_of = {w: i for i, w in enumerate(wavs)}
    head = dict(
        inst=INST, sr=SR, frame=FRAME, roll=ROLL, kbps=KBPS, low=LOWCUT.get(INST, 30),
        lev0=round(float(np.median([u['lev'] for u in P if u['d'] > 0.2])), 3),
        base0=round(float(np.median([u.get('base', 0) for u in P])), 3),
        tune=round(float(np.median([u['tune'] for u in P if u['sure'] > 0.8 and u['d'] > 0.3])), 3),
        grps={g: dict(
            tune=round(float(np.median([u['tune'] for u in U if u['grp'] == g and u['sure'] > 0.8 and u['d'] > 0.3] or [0])), 3),
            prior=0 if g in first else PRIOR,
            source=SOURCES.get(g, g),
        ) for g in grps},
        rooms=[[rec_of[u['wav']], round(u['e'] + 0.15, 4), round(u['g1'], 4), u['lev'], u.get('base', 0)] for u in floor],
    )
    part = {u['wav']: u['grp'] for u in good + floor}
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(JOBS) as ex:
        enc = list(ex.map(encode, [(w, tmp, PART_LOW.get(part[w])) for w in wavs]))
    recs, sizes, blobs = [], [], []
    for w, (pre, P, n) in zip(wavs, enc):
        mine = [u for u in good if u['wav'] == w]
        need = np.zeros(len(P), bool)
        # усе, що рушій читає для ноти: пауза перед нею й після, сама нота з запасом на стик; і довгі паузи кімнати
        want = [(min(u['g0'], u['s']) - 0.06, max(u['g1'], u['e'] + 0.36) + 0.02) for u in mine] + [(u['e'] + 0.1, u['g1'] + 0.02) for u in floor if u['wav'] == w]
        for a, b in want:
            i0, i1 = int((a * SR + pre) // FRAME) - ROLL, int((b * SR + pre) // FRAME) + 1
            need[max(0, i0):max(0, i1 + 1)] = True
        keep = [p if k else b'' for p, k in zip(P, need)]
        assert max(len(p) for p in keep) < 65536
        any_ = (mine or [u for u in floor if u['wav'] == w])[0]
        recs.append(dict(id=any_['rec'], grp=any_['grp'], base=any_.get('base', 0), pre=pre, n=len(P), len=n))
        sizes.append(np.array([len(p) for p in keep], '<u2'))
        blobs.append(b''.join(keep))
    cols = dict(
        rec=[rec_of[u['wav']] for u in good],
        p=[u['p'] for u in good],
        jp=[int(bool(u['jp'])) for u in good],
        jn=[int(bool(u['jn'])) for u in good],
    )
    for k, r in (('t', 4), ('d', 4), ('s', 4), ('e', 4), ('on', 4), ('hold', 4), ('g0', 4), ('g1', 4), ('dip', 2), ('tune', 2), ('lev', 2), ('cen', 1), ('dirt', 3), ('wave', 2), ('alien', 3)):
        cols[k] = [round(float(u.get(k, 0) or 0), r) for u in good]
    for k in ('dipn', 'ip', 'inn'):
        cols[k] = [None if u.get(k) is None else round(float(u[k]), 2) for u in good]
    head['recs'], head['units'] = recs, cols
    J = json.dumps(head, ensure_ascii=False, separators=(',', ':')).encode()
    T = b''.join(s.tobytes() for s in sizes)
    os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
    with open(OUT, 'wb') as f:
        f.write(b'NLP1' + struct.pack('<II', len(J), len(T)) + J + T)
        for b in blobs:
            f.write(b)
    mins = sum(r['len'] for r in recs) / SR / 60
    kept = sum(int((s > 0).sum()) for s in sizes) * FRAME / SR / 60
    per = ', '.join('%s: %d' % (g, sum(r['grp'] == g for r in recs)) for g in grps)
    print('%s: %d нот із %d, записів %d (%s), %.1f хв, у пакеті %.1f хв, %.1f МБ (опис %.2f МБ), %.0f кбіт/с' % (
        INST, len(good), len(U), len(recs), per, mins, kept, os.path.getsize(OUT) / 1e6, len(J) / 1e6, os.path.getsize(OUT) * 8 / (kept * 60) / 1000))


if __name__ == '__main__':
    main()
