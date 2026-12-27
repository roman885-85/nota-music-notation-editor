# -*- coding: utf-8 -*-
# Хорові партії Choral Singing Dataset (zenodo.org/records/1286570, CC BY 4.0) — для живих нот хору (units.py → pool.py →
# pack.py). У наборі три твори; кожну партію (сопрано, альти, тенори, баси) співали четверо співаків РАЗОМ, кожен у свій
# мікрофон, під одну розмітку (MIDI партії). Тут чотири мікрофони партії зводяться в один запис — це й є партія хору,
# як її заспівали: унісон чотирьох голосів, їхній розкид у часі й висоті, їхні слова.
#   python -I csd_refs.py <тека ChoralSingingDataset> <тека виходу> <refs.json>
# Запис не переробляється: одне число гучності на співака (щоб мікрофон із сильнішим підсиленням не заглушав решту) і
# сума. Розмітка — з MIDI набору; на скільки запис партії відстає від неї чи випереджає — міряється за висотою (lag).
import glob, json, os, re, struct, sys
import numpy as np
import soundfile as sf
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import prep

SECTIONS = {'soprano': ('Soprano', 'soprano'), 'alto': ('ContraAlt', 'alto'), 'tenor': ('[Tt]enor', 'tenor'), 'bass': ('Bajos', 'bajo')}
PIECES = {'Locus Iste': ('locus', 'Брукнер, «Locus iste»'), 'El Rossinyol': ('rossinyol', '«El rossinyol», каталонська народна'),
          'Nino Dios': ('nino', 'Ґерреро, «Niño Dios d\'amor herido»')}
PROGRAMS = {'soprano': [52, 53, 2052], 'alto': [52, 53, 2052], 'tenor': [52, 53, 3052], 'bass': [52, 53, 3052]}


def midi_notes(path):
    """Ноти файла MIDI: (початок с, довжина с, клавіша)."""
    b = open(path, 'rb').read()
    assert b[:4] == b'MThd'
    ntr, div = struct.unpack('>HH', b[10:14])
    pos, notes, tempos = 14, [], []
    for _ in range(ntr):
        assert b[pos:pos + 4] == b'MTrk'
        ln = struct.unpack('>I', b[pos + 4:pos + 8])[0]
        d = b[pos + 8:pos + 8 + ln]
        pos += 8 + ln
        i = tick = run = 0
        on = {}

        def var():
            nonlocal i
            v = 0
            while True:
                c = d[i]
                i += 1
                v = (v << 7) | (c & 127)
                if c < 128:
                    return v
        while i < len(d):
            tick += var()
            st = d[i]
            if st < 128:
                st = run
            else:
                i += 1
                if st < 0xF0:
                    run = st
            if st == 0xFF:
                ty = d[i]
                i += 1
                ln2 = var()
                if ty == 0x51:
                    tempos.append((tick, int.from_bytes(d[i:i + ln2], 'big')))
                i += ln2
            elif st in (0xF0, 0xF7):
                i += var()
            elif st & 0xF0 in (0xC0, 0xD0):
                i += 1
            else:
                a, v = d[i], d[i + 1]
                i += 2
                if st & 0xF0 == 0x90 and v > 0:
                    on[a] = tick
                elif st & 0xF0 == 0x80 or (st & 0xF0 == 0x90 and v == 0):
                    if a in on:
                        notes.append((on.pop(a), tick, a))
    tempos.sort()

    def sec(t):
        s, last, us = 0.0, 0, 500000
        for tk, u in tempos:
            if tk >= t:
                break
            s += (tk - last) * us / div / 1e6
            last, us = tk, u
        return s + (t - last) * us / div / 1e6
    return sorted((sec(a), sec(b) - sec(a), p) for a, b, p in notes)


def loud(x, sr):
    """Гучність співу (зважування К): середнє по гучнішій половині вікон 0,4 с — паузи не рахуються."""
    k = prep.kweight(x, sr)
    w = int(0.4 * sr)
    e = np.array([np.mean(k[i:i + w] ** 2) for i in range(0, len(k) - w, w)])
    return 10 * np.log10(np.mean(np.sort(e)[len(e) // 2:]) + 1e-14)


def lag(x, sr, notes):
    """На скільки секунд спів відстає від розмітки: зсув, за якого висота запису (pyin, крок 10 мс) найчастіше збігається
    з нотою розмітки по всій її довжині. Найкращих зсувів зазвичай кілька поспіль (співаки тягнуть ноту довше, ніж
    написано) — береться середина цієї полички."""
    import librosa
    y = librosa.resample(x.astype(np.float32), orig_sr=sr, target_sr=16000)
    f0, _, _ = librosa.pyin(y, fmin=65, fmax=1000, sr=16000, frame_length=1024, hop_length=160)
    t = np.arange(len(f0)) * 0.01
    m = 69 + 12 * np.log2(f0 / 440)
    ok = ~np.isnan(m)
    Ls = np.arange(-0.3, 0.3001, 0.01)
    score = []
    for L in Ls:
        hit = tot = 0
        for a, d, p in notes:
            q = (t >= a + L) & (t <= a + L + d)
            tot += int(q.sum())
            hit += int((ok[q] & (np.abs(np.where(ok[q], m[q], 0) - p) < 0.6)).sum())
        score.append(hit / max(1, tot))
    score = np.array(score)
    top = np.where(score >= score.max() - 0.005)[0]
    return float(Ls[int(round(top.mean()))]), float(score.max())


if __name__ == '__main__':
    src, out, refs = sys.argv[1:4]
    os.makedirs(out, exist_ok=True)
    R = []
    for folder, (short, title) in PIECES.items():
        for sec, (rx, mid) in SECTIONS.items():
            files = sorted(f for f in glob.glob(f'{src}/{folder}/Individual voices/*.wav') if re.search(rf'_{rx}_?\d', os.path.basename(f)))
            assert len(files) == 4, (folder, sec, files)
            X = []
            for f in files:
                x, sr = sf.read(f, dtype='float64', always_2d=True)
                assert sr == 48000
                X.append(x.mean(1))
            n = min(len(x) for x in X)
            L = [loud(x[:n], sr) for x in X]
            goal = float(np.median(L))
            mix = sum(x[:n] * 10 ** ((goal - l) / 20) for x, l in zip(X, L)) / 4
            peak = float(np.abs(mix).max())
            wav = f'{out}/cs-{short}-{sec}.wav'
            sf.write(wav, mix, sr, subtype='PCM_24')
            mf = glob.glob(f'{src}/{folder}/midi/*{mid}*mid*')
            assert len(mf) == 1, (folder, sec, mf)
            N = midi_notes(mf[0])
            lg, hit = lag(mix, sr, N)
            R.append(dict(name=f'cs-{short}-{sec}', set='CSD', piece=short, style=title, inst=sec, real=wav, programs=PROGRAMS[sec],
                          notes=[dict(t=round(t + lg, 4), d=round(d, 4), p=p, v=80) for t, d, p in N]))
            print(f'{short:10s} {sec:8s} співаки {[round(l - goal, 1) for l in L]} дБ від спільного, пік суми {20 * np.log10(peak):.1f} дБ, нот {len(N)}, '
                  f'спів відстає на {lg * 1000:+.0f} мс (висота збігається у {hit:.0%} вікон)')
    json.dump(R, open(refs, 'w'), ensure_ascii=False)
