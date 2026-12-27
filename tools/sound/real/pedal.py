# -*- coding: utf-8 -*-
"""Перевантажена електрогітара з записів через СПРАВЖНІ педалі (26.12): EGFxSet (Х. Педроса, Г. Меса та ін., 2022,
CC BY 4.0, doi:10.5281/zenodo.7044411) — Fender Stratocaster, кожен лад кожної струни (138 нот), 5 с, через Boss BD-2,
Ibanez Mini Tube Screamer чи ProCo RAT 2, записано прямо з педалі. Гітарист чує педаль крізь колонку підсилювача —
її тут додано ВИМІРЯНИМ відгуком справжньої: EG-IPT (CC BY 4.0) записав ті самі ноти одночасно з лінійного виходу
й мікрофонами SM57 та C414 біля колонки 4×12 (cab.py: відношення спектрів 30 пар записів). Синтезу немає: перші
3,65 с ноти — запис, як його зіграно.

Нота, довша за запис. Запис триває 5 с (останні 0,3 с — згасання файла), і перевантажена нота басових струн за цей
час не стихає зовсім (на 4-й секунді — 0…−1 дБ): без продовження акорд, довший за 5 с, обривався б на повній
гучності. Тому нота, яка на 4,65 с ще не стихла (вище −12 дБ від свого початку), ДОЗВУЧУЄ останньою секундою свого
ж запису (ring): відрізок 3,65–4,65 с повторюється (ціле число періодів ноти — за схожістю хвиль, шов — плавним
переходом 40 мс), а гучність спадає тим темпом, яким нота стихала на цьому відрізку в записі, але не повільніше
RING_MIN дБ/с (жива струна таки стихає). Щоб повтор не «дихав», власне згасання відрізка вирівняно за плавним рівнем
запису — його дає обвідна банку тим самим темпом. Ноти, коротші за 3,65 с (майже всі в нотах), звучать записом без
жодних змін; ноти тонких струн на високих ладах, що за 5 с відзвучали самі, — записом до кінця, без петлі.

   python -I pedal.py <тека egfx> <педаль> <звукознімач> <мікрофон: SM57|C414|mix> <ir.npz> <тека виходу>

Вихід: WAV (по ноті) і notes.json: [{id, s (струна), f (лад), key, tune, loud, loop (петля дозвучування, зразки), hold
(с до неї), ring (темп згасання після неї, дБ/с)}] — далі розмітку банку складає guitar_map.py.
"""
import sys, os, json, numpy as np
from concurrent.futures import ProcessPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import read, loud, cents, write, env, SR

OPEN = {1: 64, 2: 59, 3: 55, 4: 50, 5: 45, 6: 40}
RING_LEN, RING_END, RING_FADE, RING_MIN, RING_MAX, RING_DONE = 1.0, 4.65, 0.04, 3.0, 14.0, -12.0


def level_curve(y, a, b, win=0.1, hop=0.01):
    """Плавний рівень (дБ) на кожен зразок відрізка a…b (зразки): вікна 100 мс, згладжено на 200 мс."""
    w, h = int(win * SR), int(hop * SR)
    c = np.arange(a - 20 * h, b + 21 * h, h)
    lv = np.array([10 * np.log10(np.mean(y[max(0, i - w // 2):i + w // 2] ** 2) + 1e-14) for i in c])
    lv = np.convolve(np.pad(lv, 10, mode='edge'), np.ones(21) / 21, 'valid')
    return np.interp(np.arange(a, b), c, lv)


def ring(y, key, tune):
    """Продовження ноти за край запису (див. шапку). Повертає (запис, [початок, кінець петлі] у зразках або None,
    темп згасання дБ/с — додатне число, схожість хвиль на шві)."""
    ref = 10 * np.log10(np.mean(y[int(0.1 * SR):int(0.6 * SR)] ** 2) + 1e-14)
    e = int(RING_END * SR)
    last = 10 * np.log10(np.mean(y[e - int(0.1 * SR):e] ** 2) + 1e-14) - ref
    if last < RING_DONE:
        # нота вже відзвучала сама (тонкі струни, високі лади): запис до кінця, як є
        return y, None, None, None
    f0 = 440 * 2 ** ((key - 69 + (tune or 0) / 100) / 12); P = SR / f0
    W = 4096; L0 = int(round(RING_LEN * SR)); span = int(np.ceil(3 * P)) + 2
    # довжина петлі — та, за якої хвиля перед кінцем найбільше схожа на хвилю перед початком (висота живої струни
    # трохи пливе, тож «ціле число періодів» шукається за самим звуком, а не за назвою ноти)
    tail = y[e - W:e]; lo, hi = L0 - span, L0 + span
    reg = y[e - hi - W:e - lo]
    dot = np.correlate(reg, tail, 'valid')                       # dot[j] — зсув L = hi − j
    en = np.convolve(reg ** 2, np.ones(W), 'valid')
    cc = dot / (np.sqrt(en) * np.linalg.norm(tail) + 1e-12)
    j = int(np.argmax(cc)); c = float(cc[j]); L = hi - j; s = e - L
    n = int(RING_FADE * SR)
    lv = level_curve(y, s - n, e)
    slope = (lv[-1] - lv[n]) / (L / SR)                          # дБ/с, від'ємне — стихає
    y = y[:e + 64].copy()
    # власне згасання відрізка — рівно (за плавним рівнем самого запису): далі його дає обвідна банку тим самим темпом
    y[s - n:e] *= 10 ** (np.clip(lv[n] - lv, -3, RING_MAX + 3) / 20)
    w = np.linspace(0, 1, n)
    # шов: кінець відрізка переходить у те, що було перед його початком; де хвилі схожі не цілком (верхні обертони
    # струни не кратні основному тону), сума двох була б тихішою — потужність переходу тримається рівною
    cx = max(0.0, c)
    y[e - n:e] = (y[e - n:e] * (1 - w) + y[s - n:s] * w) / np.sqrt((1 - w) ** 2 + w ** 2 + 2 * cx * w * (1 - w))
    y[e:e + 64] = y[s:s + 64]
    return y, [s, e], float(np.clip(-slope, RING_MIN, RING_MAX)), c


def one(a):
    from scipy.signal import fftconvolve
    f, s, fr, h, out = a
    x = read(f); y = fftconvolve(x, h)[:len(x)]
    key = OPEN[s] + fr
    c = cents(y, key)
    sus = [round(env(y, t) - env(y, 0.1), 1) for t in (0.5, 1, 2, 3, 4)]
    if len(y) < int((RING_END + 0.05) * SR): raise SystemExit(f'запис коротший за {RING_END} с: {f}')
    y, loop, rate, match = ring(y, key, c)
    if loop is None:
        # кінець запису — плавно, щоб не клацнуло
        n = int(0.08 * SR); y[-n:] *= np.linspace(1, 0, n)
    y = y / np.abs(y).max() * 0.98
    write(f'{out}/s{s}-{fr:02d}.wav', y)
    d = dict(id=f's{s}-{fr:02d}', file=f's{s}-{fr:02d}.wav', s=s, f=fr, key=key, tune=None if c is None else round(c, 1), loud=round(loud(y, 0.0, 1.6), 2), sus=sus)
    if loop: d.update(loop=loop, hold=round(loop[0] / SR, 3), ring=round(rate, 2), match=round(match, 3))
    return d


if __name__ == '__main__':
    src, ped, pu, mic, ir, out = sys.argv[1:7]
    z = np.load(ir)
    h = z[mic]
    os.makedirs(out, exist_ok=True)
    jobs = [(f'{src}/{ped}/{pu}/{s}-{fr}.wav', s, fr, h, out) for s in OPEN for fr in range(23)]
    with ProcessPoolExecutor(8) as ex: notes = list(ex.map(one, jobs))
    json.dump(notes, open(f'{out}/notes.json', 'w'), ensure_ascii=False)
    t = np.array([n['tune'] if n['tune'] is not None else np.nan for n in notes]); l = np.array([n['loud'] for n in notes])
    print(f'{ped} {pu} {mic}: нот {len(notes)}, без висоти {int(np.isnan(t).sum())}; строй, центи: медіана {np.nanmedian(t):.0f}, найбільше {np.nanmax(np.abs(t)):.0f}; '
          f'гучність: {l.min():.1f}…{l.max():.1f} дБ; дзвін через 0,5/1/2/3/4 с: {np.median([n["sus"] for n in notes], 0).round(1)}; '
          f'дозвучують петлею {sum(1 for n in notes if "loop" in n)} нот (решта відзвучали самі): {np.median([n["ring"] for n in notes if "loop" in n]):.1f} дБ/с '
          f'(від {min(n["ring"] for n in notes if "loop" in n):.1f} до {max(n["ring"] for n in notes if "loop" in n):.1f}), '
          f'збіг шва: медіана {np.median([n["match"] for n in notes if "loop" in n]):.2f}, найгірший {min(n["match"] for n in notes if "loop" in n):.2f}')
    for n in notes:
        if n['tune'] is None or abs(n['tune']) > 25: print('   ', n['id'], 'клавіша', n['key'], 'строй', n['tune'])
