# -*- coding: utf-8 -*-
"""Огляд Choral Singing Dataset: де партія хору (четверо співаків разом) тримає одну ноту.

    python -I survey.py <тека з WAV набору> <notes.json>

Набір (Cuesta, Gómez, Martorell, Loáiciga, ICMPC 2018; zenodo.org/records/1286570, CC BY 4.0): хор імені
Брукнера (Барселона), 16 співаків — по четверо на партію (сопрано, альт, тенор, бас), три твори a cappella.
Четверо співаків партії співали разом, кожен — у свій мікрофон біля рота; разом це справжня хорова партія:
кожен трохи по-своєму тримає висоту, вступає й дихає, а не копії одного голосу.

Доріжки партії записано одночасно — однакової довжини й зведені в часі; лише в басах «El Rossinyol» перша
доріжка на 0,2 с довша спереду. Тож кожна доріжка зводиться з рештою партії за огинаючою (зсув, якщо він більший
за 120 мс; менші — живі розбіжності співаків, їх не чіпаємо).

Для кожного кадру (pYIN, 10,7 мс) — нота партії: щонайменше троє співаків звучать і розходяться не більше ніж на
півтону; тоді нота — округлена медіана. Відрізок — та сама нота щонайменше 0,5 с (пропуски до 55 мс не рвуть його).
Для відрізка:
  t0, t1     — межі, с (у часі першої доріжки партії);
  midi       — нота; cents — медіана відхилення партії від рівномірного строю;
  spread     — розкид співаків (СКВ їхніх медіан), центи: у живого хору 5–25;
  db         — рівень суміші (середнє RMS), дБ;
  f1, f2     — грубо форманти суміші (огинаюча гармонік): «а» — висока F1 і F2 поруч (відкрита голосна);
  voiced     — частка кадрів, де звучать усі четверо;
  shifts     — зсуви доріжок, відліки (додатний — доріжку читати пізніше).
"""
import json
import os
import re
import sys
from multiprocessing import Pool

import librosa
import numpy as np
import soundfile as sf
from scipy.signal import correlate

SR = 48000
HOP = 512
RANGE = {"soprano": (196, 1047), "alto": (147, 784), "tenor": (98, 587), "bass": (65, 392)}
# Назви партій у файлах набору — іспанською й каталанською: «rossinyol_ContraAlt_1-06.wav», «locus_Bajos_2-02.wav»,
# «nino_tenor4-06-2.wav»; перша цифра після назви партії — номер співака.
NAME = re.compile(r"([a-z]+)_(soprano|contraalt|tenor|bajos)[_ -]?(\d)")
SECTION = {"soprano": "soprano", "contraalt": "alto", "tenor": "tenor", "bajos": "bass"}


def parse(path):
    m = NAME.match(os.path.basename(path).lower())
    return (m.group(1), SECTION[m.group(2)], int(m.group(3))) if m else None


def read(path):
    y, sr = sf.read(path, always_2d=True)
    if sr != SR:
        raise SystemExit(f"{path}: {sr} Гц")
    return y.mean(axis=1)


def track_f0(path):
    """f0 (MIDI, NaN — не звучить) одного співака."""
    y = read(path)
    lo, hi = RANGE[parse(path)[1]]
    f0, vflag, _ = librosa.pyin(y, fmin=lo, fmax=hi, sr=SR, frame_length=2048, hop_length=HOP)
    m = librosa.hz_to_midi(f0)
    m[~vflag] = np.nan
    return path, m


def shifts_of(audio):
    """Зсув кожної доріжки відносно решти партії, відліки (0, якщо менший за 120 мс)."""
    step = 48  # огинаюча 1 мс
    env = [np.sqrt(np.convolve(a**2, np.ones(step) / step, "same"))[::step] for a in audio]
    n = min(len(e) for e in env)
    out = []
    for i, e in enumerate(env):
        rest = np.sum([x[:n] for j, x in enumerate(env) if j != i], axis=0)
        a, b = e[:n] - e[:n].mean(), rest - rest.mean()
        c = correlate(a, b, "full", method="fft")
        lag = int(np.argmax(c[n - 1 - 400 : n + 400])) - 400  # ±0,4 с
        out.append(lag * step if abs(lag) >= 120 else 0)
    return out


def shifted(x, s):
    """Доріжка, прочитана на s відліків пізніше (s > 0 — відкинути початок)."""
    return x[s:] if s >= 0 else np.concatenate([np.zeros(-s), x])


def harmonic_formants(mix, f0hz):
    """Грубі F1/F2: огинаюча амплітуд гармонік (до 4 кГц), максимуми нижче 1,2 кГц і 0,8–3 кГц."""
    n = len(mix)
    if n < 4096:
        return None, None
    spec = np.abs(np.fft.rfft(mix * np.hanning(n)))
    freqs = np.fft.rfftfreq(n, 1 / SR)
    hs, amps = [], []
    k = 1
    while k * f0hz < 4000:
        f = k * f0hz
        band = (freqs > f - f0hz * 0.3) & (freqs < f + f0hz * 0.3)
        if band.any():
            hs.append(f)
            amps.append(20 * np.log10(spec[band].max() + 1e-12))
        k += 1
    if len(hs) < 3:
        return None, None
    grid = np.arange(150, 4000, 10.0)
    env = np.interp(grid, hs, amps)
    lowmask = (grid >= 200) & (grid <= 1200)
    f1 = grid[lowmask][np.argmax(env[lowmask])]
    m2 = (grid >= max(f1 + 300, 800)) & (grid <= 3000)
    f2 = grid[m2][np.argmax(env[m2])] if m2.any() else None
    return float(f1), (float(f2) if f2 is not None else None)


def runs_of(paths, mids):
    """Відрізки, де партія тримає одну ноту."""
    audio = [read(p) for p in paths]
    sh = shifts_of(audio)
    audio = [shifted(a, s) for a, s in zip(audio, sh)]
    mids = [shifted(m, int(round(s / HOP))) if s >= 0 else np.concatenate([np.full(int(round(-s / HOP)), np.nan), m]) for m, s in zip(mids, sh)]
    L = min(len(m) for m in mids)
    M = np.stack([m[:L] for m in mids])  # співаки × кадри
    N = min(len(a) for a in audio)
    mix = np.sum([a[:N] for a in audio], axis=0)
    note = np.full(L, -1)
    for i in range(L):
        v = M[:, i][~np.isnan(M[:, i])]
        if len(v) >= 3 and v.max() - v.min() <= 1.0:
            note[i] = int(np.round(np.median(v)))
    dt = HOP / SR
    out = []
    i = 0
    while i < L:
        if note[i] < 0:
            i += 1
            continue
        j = i
        gap = 0
        while j + 1 < L and (note[j + 1] == note[i] or (note[j + 1] < 0 and gap < 5)):
            gap = gap + 1 if note[j + 1] < 0 else 0
            j += 1
        while note[j] < 0:
            j -= 1
        dur = (j - i + 1) * dt
        if dur >= 0.5:
            seg = M[:, i : j + 1]
            per = np.nanmedian(seg, axis=1)
            ok = ~np.isnan(per)
            cents = float(np.nanmedian(seg) - note[i]) * 100
            spread = float(np.std((per[ok] - note[i]) * 100)) if ok.sum() >= 3 else None
            voiced = float(np.mean(np.all(~np.isnan(seg), axis=0)))
            a, b = int(i * HOP), int((j + 1) * HOP)
            core = mix[a + int(0.08 * SR) : b - int(0.08 * SR)]
            db = float(20 * np.log10(np.sqrt(np.mean(core**2)) + 1e-9)) if len(core) > 1000 else None
            f1, f2 = harmonic_formants(core[: int(0.6 * SR)], librosa.midi_to_hz(note[i] + cents / 100)) if len(core) > 4096 else (None, None)
            out.append(dict(t0=round(i * dt, 3), t1=round((j + 1) * dt, 3), dur=round(dur, 3), midi=int(note[i]), cents=round(cents, 1),
                            spread=None if spread is None else round(spread, 1), voiced=round(voiced, 2),
                            db=None if db is None else round(db, 1), f1=f1, f2=f2))
        i = j + 1
    return out, sh


if __name__ == "__main__":
    src, dst = sys.argv[1], sys.argv[2]
    wavs = sorted(os.path.join(dp, f) for dp, _, fs in os.walk(src) for f in fs if f.lower().endswith(".wav") and parse(f))
    with Pool(10) as pool:
        tracks = dict(pool.map(track_f0, wavs))
    groups = {}
    for p in wavs:
        piece, sec, singer = parse(p)
        groups.setdefault((piece, sec), []).append((singer, p))
    result = []
    for (piece, sec), files in sorted(groups.items()):
        files.sort()
        paths = [p for _, p in files]
        rs, sh = runs_of(paths, [tracks[p] for p in paths])
        for r in rs:
            r.update(piece=piece, section=sec, files=[os.path.relpath(p, src) for p in paths], shifts=sh)
        result += rs
        keys = sorted(set(r["midi"] for r in rs if r["dur"] >= 0.8))
        print(f"{piece:10s} {sec:8s} зсуви {[round(s / SR, 3) for s in sh]} с: відрізків {len(rs)}, нот ≥0,8 с — {len(keys)}: {keys}")
    json.dump(result, open(dst, "w"), ensure_ascii=False, indent=0)
