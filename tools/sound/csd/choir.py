# -*- coding: utf-8 -*-
"""Хор із Choral Singing Dataset: на кожну клавішу — справжні хорові партії (четверо співаків разом), до чотирьох.

    python -I choir.py <тека з WAV набору> <notes.json> <тека> <ім'я> --sections alto,soprano --range 53-84
        [--runs 4] [--min 0.6] [--pan 0.75] [--vowels a,o] [--ear 1]

Чому так (власник 29.09 про хор із окремих співаків VocalSet: «новий хор не має нічого спільного зі звучанням
хору»): там на ноту клались троє-четверо співаків, записаних поодинці, з гам. Тут — партія хору, що співала
разом у творі (survey.py): кожен співак трохи по-своєму тримає висоту (розкид 8–9 центів), вступає й дихає.
На клавішу — до чотирьох таких відрізків (16 голосів): різні партії (альти й сопрано на тій самій ноті) і різні
місця творів. Записи жіночого хору SSO, що звучить зараз, починаються від
соль першої октави — нижче ноти добудовані програмою (зсув зі збереженням формант): «вухо» чує там «терменвокс».
Тут альти й тенори — справжні.

Відрізок для ноти: щонайменше 0,6 с (--min), четверо звучать на ній більшу частину часу, розкид — до 25 центів,
партія не далі ніж на 45 центів від ноти. Береться початок відрізка до 3,5 с, де гучність тіла (після вступу, вікна
0,2 с) рівна (перепад до 7 дБ; у творі довга нота часто наростає чи стихає — тоді коротше). Набір на клавішу — з найдовшою спільною
довжиною (до 3 с), відкритими голосними «а» й «о» (форманти F1/F2 за LPC кожного співака; у сопрано від до
другої октави голосні сходяться — там не дивимось), звичною для цієї висоти гучністю партії (вгорі співають
гучніше), чистими гармоніками (purity: частка енергії біля гармонік — без шелесту, кашлю й сусідньої партії в
мікрофоні); різні партії чи твори — краще. Наборів-кандидатів кілька: «вухо» PANNs (--ear 1) слухає до шести
найкращих (не коротших за 2 с) і бере той, де найбільше співу й найменше «не голосу» — без цього окремі клавіші, чесно
складені з записів, мережа чула віолончеллю, органом чи сиреною (замір 15.12, README.md).
До чотирьох відрізків (--runs) на клавішу — 16 голосів: замір 15.12 — з двома відрізками (8 голосів) гармоніки
вужчі, ніж у живих хорів (5,9 цента проти 6,9–10,3), і «вухо» PANNs чує «а капела», а не «хор».

Звук: від моменту, коли троє-четверо вже на ноті (приголосна попереднього складу лишається позаду), до
кінця відрізка без останніх 60 мс; на початку — 40 мс наростання. Строй: весь відрізок підтягнуто до ноти
одним множником (партія тенорів у наборі нижча на 30 центів), розкид між співаками лишається. Співаки — по
панорамі (--pan: крайні на ±0,75), два відрізки — дзеркально. Рівень — за тілом звуку (−20 дБ).

На клавішу беруться й відрізки сусідніх нот (до двох півтонів, переведені на неї, з мінусом у якості), щоб на
кожній було до 16 голосів: інакше хор у мелодії то розростався б, то стискався до квартету. Ноти далі ніж
за два півтони від записаних бере sfz_to_sf2 (найближчий запис).
Виходить <тека>/<ім'я>_<нота>.wav і <тека>/<ім'я>.sfz, а також <тека>/<ім'я>.json — що звідки взято.
"""
import json
import os
import sys

import librosa
import numpy as np
import soundfile as sf
from scipy.signal import lfilter, resample_poly

SR = 48000
args, opt = [], {"sections": "alto,soprano", "range": "0-127", "min": "0.6", "pan": "0.75", "runs": "4", "vowels": "a,o", "ear": "1"}
it = iter(sys.argv[1:])
for a in it:
    if a.startswith("--"):
        opt[a[2:]] = next(it)
    else:
        args.append(a)
SRC, NOTES, OUT, NAME = args
SECTIONS = opt["sections"].split(",")
LO, HI = map(int, opt["range"].split("-"))
MIN = float(opt["min"])
PAN = float(opt["pan"])
RUNS = int(opt["runs"])
EAR_ON = opt["ear"] != "0"
VOWELS = set(opt["vowels"].split(",")) if opt["vowels"] else None
DETUNE = [0, 4, -4, 7, -7]
os.makedirs(OUT, exist_ok=True)

_audio = {}


def track(rel, shift):
    key = (rel, shift)
    if key not in _audio:
        y, sr = sf.read(os.path.join(SRC, rel), always_2d=True)
        y = y.mean(axis=1)
        _audio[key] = y[shift:] if shift >= 0 else np.concatenate([np.zeros(-shift), y])
    return _audio[key]


def formants(y):
    """Медіана F1, F2 (Гц) за LPC: 11 025 Гц, порядок 12, кадри 25 мс."""
    x = resample_poly(y, 147, 640)  # 48 000 → 11 025
    x = lfilter([1, -0.63], 1, x)
    n, h = 276, 110
    f1s, f2s = [], []
    for i in range(0, len(x) - n, h):
        fr = x[i : i + n] * np.hamming(n)
        if np.sqrt(np.mean(fr**2)) < 1e-4:
            continue
        a = librosa.lpc(fr, order=12)
        r = np.roots(a)
        r = r[np.imag(r) > 0]
        f = np.angle(r) * 11025 / (2 * np.pi)
        bw = -np.log(np.abs(r)) * 11025 / np.pi
        f = np.sort(f[(f > 150) & (bw < 450)])
        if len(f) >= 2:
            f1s.append(f[0])
            f2s.append(f[1])
    if len(f1s) < 5:
        return None, None
    return float(np.median(f1s)), float(np.median(f2s))


def vowel(f1, f2, midi):
    """Грубо: «a», «o», «u», «e», «i» або None (високі ноти сопрано — голосні сходяться)."""
    if f1 is None or midi >= 72:
        return None
    if f1 >= 520 and 900 <= f2 <= 1700:
        return "a"
    if f2 >= 1700:
        return "i" if f1 < 420 else "e"
    if f1 >= 400:
        return "o"
    return "u"


def purity(y, midi, cents):
    """Частка енергії на гармоніках ноти (±40 центів, до 5 кГц) — решта переважно чужі партії в мікрофоні
    (поруч співають інші ноти) і шум. Тиху партію довелося б підсилювати разом із цим."""
    n = 1 << 15
    seg = y[: n] if len(y) >= n else np.pad(y, (0, n - len(y)))
    sp = np.abs(np.fft.rfft(seg * np.hanning(n))) ** 2
    fr = np.fft.rfftfreq(n, 1 / SR)
    f0 = 440 * 2 ** ((midi - 69 + cents / 100) / 12)
    band = (fr >= 0.8 * f0) & (fr <= 5000)
    harm = np.zeros_like(band)
    for k in range(1, int(5000 / f0) + 1):
        harm |= (fr >= k * f0 * 2 ** (-40 / 1200)) & (fr <= k * f0 * 2 ** (40 / 1200))
    return float(sp[harm & band].sum() / (sp[band].sum() + 1e-20))


def body_env(y, win=0.1):
    w, h = int(win * SR), int(win / 2 * SR)
    a, b = int(0.06 * SR), len(y) - int(0.06 * SR)
    seg = y[a:b]
    if len(seg) < w:
        return np.array([20 * np.log10(np.sqrt(np.mean(seg**2)) + 1e-9)])
    return np.array([20 * np.log10(np.sqrt(np.mean(seg[i : i + w] ** 2)) + 1e-9) for i in range(0, len(seg) - w + 1, h)])


def candidates():
    rows = json.load(open(NOTES))
    out = []
    for r in rows:
        if r["section"] not in SECTIONS or r["dur"] < MIN or r["voiced"] < 0.6:
            continue
        if r["spread"] is None or r["spread"] > 25 or abs(r["cents"]) > 45:
            continue
        a = int(r["t0"] * SR)
        b = min(int((r["t1"] - 0.06) * SR), a + int(3.5 * SR))
        voices = [track(f, s)[a:b] for f, s in zip(r["files"], r["shifts"])]
        n = min(len(v) for v in voices)
        mix = np.sum([v[:n] for v in voices], axis=0)
        # Рівність — після вступу (перші 0,3 с партія м'яко набирає звук, на 5–10 дБ нижче тіла: для хору це
        # природно); сам вступ — не повільніший: за 0,1–0,2 с уже не тихіше тіла на 12 дБ.
        end = n
        while end >= MIN * SR:
            env = body_env(mix[int(0.24 * SR) : end], 0.2)  # вікна 0,2 с: вібрато сопрано не рахується за перепад
            if env.max() - env.min() <= 7:
                break
            end -= int(0.25 * SR)
        if end < MIN * SR:
            continue
        early = 20 * np.log10(np.sqrt(np.mean(mix[int(0.1 * SR) : int(0.2 * SR)] ** 2)) + 1e-9)
        if early < np.median(env) - 12:
            continue
        # Голосна — по шматках 0,5 с: у тексті склад може змінитися («a» → «у»), а хор на клавіші має співати
        # одну голосну від початку до кінця. Вікно закінчується там, де голосна змінилась.
        chunks, k = [], 0
        while 0.05 * SR + (k + 1) * 0.5 * SR <= end or k == 0:
            a0, b0 = int(0.05 * SR + k * 0.5 * SR), int(0.05 * SR + (k + 1) * 0.5 * SR)
            fs = [formants(v[a0:b0]) for v in voices]
            f1 = [f[0] for f in fs if f[0]]
            f2 = [f[1] for f in fs if f[1]]
            f1m = float(np.median(f1)) if len(f1) >= 2 else None
            f2m = float(np.median(f2)) if len(f2) >= 2 else None
            chunks.append((f1m, f2m, vowel(f1m, f2m, r["midi"]), b0))
            k += 1
        v0 = chunks[0][2]
        if v0 is None and r["midi"] < 72:
            continue
        if VOWELS and r["midi"] < 72 and v0 not in VOWELS:
            continue
        same = 1
        while same < len(chunks) and chunks[same][2] == v0:
            same += 1
        if same < len(chunks):
            end = max(int(MIN * SR), chunks[same - 1][3])
        f1m, f2m = chunks[0][0], chunks[0][1]
        pur = purity(mix[int(0.3 * SR) : end], r["midi"], r["cents"])
        out.append(dict(r, win=round(end / SR, 3), f1=f1m, f2=f2m, vowel=v0, level=float(np.median(env)), purity=round(pur, 3)))
    return out


VOWEL = {"a": 2.0, "o": 1.2, None: 0.6, "e": 0.0, "u": -0.3, "i": -1.0}


def quality(r, levels):
    """Якість відрізка без довжини. levels[партія] — (a, b): звична гучність партії на ноті — a + b·нота
    (вгорі співають гучніше); відрізок, що набагато тихіший чи гучніший за звичне, — інший тембр (шепіт чи крик)."""
    s = VOWEL[r["vowel"]]
    s -= abs(r["cents"]) / 30 + max(0, r["spread"] - 15) / 10
    a, b = levels[r["section"]]
    s -= abs(r["level"] - (a + b * r["midi"])) / 8
    s -= 0.8 * abs(r.get("shift", 0))  # відрізок сусідньої ноти, переведений на цю
    s -= max(0.0, 0.9 - r["purity"]) * 8  # чужі партії в мікрофоні
    return s


def distinct(r, sel):
    """Не той самий відрізок (та сама партія й твір, початок ближче за 1 с)."""
    return all(not (r["piece"] == x["piece"] and r["section"] == x["section"] and abs(r["t0"] - x["t0"]) < 1) for x in sel)


def candidate_sets(cs, levels, nmax):
    """Набори-кандидати на клавішу (оцінка, відрізки), найкращі — першими. До nmax відрізків: спільна довжина
    (до 3 с) проти кількості голосів і якості. Кожен відрізок понад перший — ще четверо співаків (+1,5 — як 0,5 с
    довжини); коротка нота (до 1,5 с) крутилася б петлею на кожному довгому акорді. Різні партії й твори — краще
    (інші голоси й інший день). Перший відрізок — один із трьох найкращих: так кандидатів більше, ніж довжин."""
    out = {}
    for L in sorted({min(3.0, r["win"]) for r in cs}, reverse=True):
        pool = sorted([r for r in cs if r["win"] >= L - 1e-6], key=lambda r: -quality(r, levels))
        for first in pool[:3]:
            sel = [first]
            for r in pool:
                if len(sel) == nmax:
                    break
                # Не набагато тихіший за перший: відрізки вирівнюються за гучністю, і тиху партію довелося б
                # підсилити разом з усім, що чути в її мікрофоні (інші партії, зал).
                if r is first or r["level"] < first["level"] - 10:
                    continue
                if distinct(r, sel):
                    sel.append(r)
            score = 3 * L + sum(quality(r, levels) for r in sel) / len(sel) + 1.5 * (len(sel) - 1)
            score += 0.5 * (len({r["section"] for r in sel}) - 1) + 0.3 * (len({r["piece"] for r in sel}) - 1)
            key = tuple(sorted((r["piece"], r["section"], r["t0"], r["shift"]) for r in sel))
            if key not in out or out[key][0] < score:
                out[key] = (score, sel)
    return sorted(out.values(), key=lambda x: -x[0])


# «Вухо» (--ear 1): мережа PANNs (навчена на живих записах AudioSet) слухає кожного з кандидатів клавіші; береться
# той, у якому найбільше людського співу й найменше «не голосу». Без цього окремі клавіші, складені з чесних
# записів, мережа чує як віолончель, сирену чи терменвокс (замір 15.12: так звучали й ноти SSO, добудовані зсувом).
VOCAL_LABELS = ["Choir", "Singing", "Chant", "Mantra", "A capella", "Vocal music", "Humming", "Male singing",
                "Female singing", "Child singing", "Lullaby", "Gospel music", "Christian music", "Opera"]
NONVOCAL_LABELS = ["Theremin", "Siren", "Civil defense siren", "Vehicle horn, car horn, honking", "Vehicle", "Car",
                   "Buzzer", "Whale vocalization", "Cello", "Violin, fiddle", "Double bass", "Flute", "Organ",
                   "Electronic organ", "Synthesizer", "Ambient music", "New-age music", "Electronic music", "Shofar",
                   "Sine wave", "Harmonica", "Accordion", "Bagpipes", "Didgeridoo", "Foghorn", "Air horn, truck horn",
                   "Wind instrument, woodwind instrument", "Bowed string instrument", "Hum", "Drone"]
EAR = None


def ear(st):
    """(оцінка, спів, не голос) для стерео-відрізка."""
    global EAR
    if EAR is None:
        import csv
        import torch
        from panns_inference import AudioTagging
        at = AudioTagging(checkpoint_path=os.path.expanduser("~/panns_data/Cnn14_mAP=0.431.pth"), device="cpu")
        labels = [r[2] for r in csv.reader(open(os.path.expanduser("~/panns_data/class_labels_indices.csv")))][1:]
        idx = {lab: i for i, lab in enumerate(labels)}
        EAR = (at, [idx[x] for x in VOCAL_LABELS if x in idx], [idx[x] for x in NONVOCAL_LABELS if x in idx], torch)
    at, voc, non, torch = EAR
    y = resample_poly(st.mean(axis=1), 2, 3)  # 48 → 32 кГц
    y = y / (np.sqrt(np.mean(y**2)) + 1e-9) * 0.07
    with torch.no_grad():
        p, _ = at.inference(y[None, :].astype(np.float32))
    v, x = float(p[0][voc].sum()), float(p[0][non].sum())
    return v - 1.5 * x, v, x


def render(r, j):
    """Відрізок → стерео, підтягнутий до ноти. Співаки — по панорамі: j-й відрізок клавіші трохи зсунутий і
    дзеркальний до попереднього, тож 8–16 голосів стоять у різних місцях, а не четверо вчетверо."""
    a = int(r["t0"] * SR)
    b = a + int(r["win"] * SR)
    voices = [track(f, s)[a:b] for f, s in zip(r["files"], r["shifts"])]
    n = min(len(v) for v in voices)
    # Підтягнути до ноти (і перевести з сусідньої); j-й відрізок — трохи вбік (±4–7 центів), як у великому хорі.
    ratio = 2 ** ((100 * r.get("shift", 0) - r["cents"] + DETUNE[j % len(DETUNE)]) / 1200)  # >1 — вище
    up, down = int(round(ratio * 1000)), 1000
    st = np.zeros((n, 2))
    side = 1 if j % 2 == 0 else -1
    pans = np.clip(np.linspace(-PAN, PAN, len(voices)) + 0.12 * (j // 2), -1, 1) * side
    for v, p in zip(voices, pans):
        th = (p + 1) * np.pi / 4
        st[:, 0] += v[:n] * np.cos(th)
        st[:, 1] += v[:n] * np.sin(th)
    if up != down:
        st = resample_poly(st, down, up, axis=0)  # менше відліків — вище
    # Вступ: відрізок часто починається з переходу з попередньої ноти (у творі ноти пов'язані) — м'який
    # підйом 0,12 с ховає цей перехід і приголосну; у живих хорів вступ і так 170–315 мс.
    fade = int(0.12 * SR)
    st[:fade] *= (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, fade)))[:, None]
    return st


def level_of(st):
    return float(np.median(body_env(st.mean(axis=1))))


def mix(runs):
    """Відрізки клавіші разом: однаково гучні, тіло — на −20 дБ, пік до 0,89."""
    parts = [render(r, j) for j, r in enumerate(runs)]
    n = min(len(x) for x in parts)
    ref = level_of(parts[0][:n])
    st = np.sum([x[:n] * 10 ** ((ref - level_of(x[:n])) / 20) for x in parts], axis=0)
    g = 10 ** ((-20 - level_of(st)) / 20)
    peak = np.max(np.abs(st)) * g
    if peak > 0.89:
        g *= 0.89 / peak
    return st * g


if __name__ == "__main__":
    cands = candidates()
    levels = {}
    for sec in SECTIONS:
        xs = np.array([[c["midi"], c["level"]] for c in cands if c["section"] == sec])
        b, a = np.polyfit(xs[:, 0], xs[:, 1], 1)
        levels[sec] = (float(a), float(b))
        print(f"{sec}: звична гучність {a + b * xs[:, 0].min():.0f} дБ на {int(xs[:, 0].min())} … {a + b * xs[:, 0].max():.0f} дБ на {int(xs[:, 0].max())}")
    # На клавішу — відрізки цієї ноти й сусідніх (до двох півтонів, переведені на неї; за кожен півтон — мінус
    # у якості): інакше одна клавіша звучала б шістнадцятьма голосами, а сусідня — чотирма, і хор у мелодії то
    # розростався б, то стискався до квартету.
    chosen, heard = {}, {}
    for k in range(LO, HI + 1):
        pool = [dict(c, shift=k - c["midi"]) for c in cands if abs(c["midi"] - k) <= 2]
        if not pool:
            continue
        sets = candidate_sets(pool, levels, RUNS)
        if EAR_ON and len(sets) > 1:
            # Вухо вибирає лише серед довгих: не коротших за 2 с (чи 80 % найдовшого) — коротку ноту синтезатор
            # крутив би петлею по пів секунди.
            span = lambda sel: min(min(3.0, r["win"]) for r in sel)
            need = min(2.0, 0.8 * max(span(sel) for _, sel in sets))
            best = None
            for score, sel in [x for x in sets if span(x[1]) >= need - 1e-6][:6]:
                e = ear(mix(sel))
                tot = e[0] + 0.1 * score
                if best is None or tot > best[0]:
                    best = (tot, sel, e)
            chosen[k], heard[k] = best[1], best[2]
        else:
            chosen[k] = sets[0][1]
    meta = []
    lines = [f"// {NAME}: Choral Singing Dataset (zenodo.org/records/1286570, CC BY 4.0) — tools/sound/csd/choir.py", "<group>"]
    for k, runs in chosen.items():
        st = mix(runs)
        fn = f"{NAME}_{k}.wav"
        sf.write(os.path.join(OUT, fn), st.astype(np.float32), SR, subtype="FLOAT")
        lines.append(f"<region> sample={fn} pitch_keycenter={k}")
        desc = lambda r: {x: r[x] for x in ("piece", "section", "midi", "shift", "t0", "t1", "dur", "win", "cents", "spread", "vowel", "f1", "f2", "level")}
        meta.append({"key": k, "len": round(len(st) / SR, 2), "runs": [desc(r) for r in runs]})
        v = lambda r: f"{r['section'][:3]} {r['piece'][:4]} {r['win']:.1f}с {r['vowel'] or '?'} {r['cents']:+.0f}ц" + (f" {r['shift']:+d}пт" if r["shift"] else "")
        e = f" | вухо: спів {heard[k][1]:.2f}, не голос {heard[k][2]:.2f}" if k in heard else ""
        print(f"{k}: {len(st) / SR:.1f} с, голосів {4 * len(runs)}{e} | " + " | ".join(v(r) for r in runs))
    open(os.path.join(OUT, f"{NAME}.sfz"), "w").write("\n".join(lines) + "\n")
    json.dump(meta, open(os.path.join(OUT, f"{NAME}.json"), "w"), ensure_ascii=False, indent=1)
    print(f"{NAME}: {len(chosen)} нот, {min(chosen)}–{max(chosen)}")
