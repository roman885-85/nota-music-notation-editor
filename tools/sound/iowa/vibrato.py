"""Вібрато, записане в самі ноти (README.md поруч, «Заміри»): дослід для смичкових Айови 2012 року.

У build.sh не входить: «вухо» (PANNs) із залом чує альт із таким вібрато органом (0,19–0,26 «штучності» проти 0,10
рівним звуком і 0,01 у VSCO з живим вібрато). Лишено для наступних дослідів (інші записи, інша модель вібрато).

    python vibrato.py <тека нарізки> [--depth 22] [--rate 5.9] [--body 1] [--jitter 0] [--am 0.3] [--seed 1]

Смичкові Айови 2012 року записано рівним звуком: висота довгої ноти ходить на ±2–5 центів, а живий скрипаль веде
витриману ноту з вібрато ±15…±30 ц, 5–7 Гц. Без вібрато «вухо» (PANNs) чує в альті орган, кларнет, «тюнер»; вібрато
колесом модуляції (синусоїда банку, однакова в усіх нотах) — ще більше орган (Hammond з «леслі»). Тож вібрато — у
самому записі кожної ноти, як у живого музиканта:
- частота своя в кожної ноти (--rate ± 5 %), глибина (--depth, центи на піку) — своя (±12 %), тихі ноти вужчі,
  гучні ширші, і глибина «дихає» (±15 %, повільно);
- перші 0,12 с після вступу — рівний звук, далі вібрато розгортається за 0,35 с;
- «корпус» (--body, 0 — без нього): нерухомий фільтр із вузькими резонансами (300 Гц – 9 кГц, ±2…6 дБ, Q 15–40,
  у середньому по третині октави — 0 дБ, тож тембр загалом той самий). Висота ходить — обертони проходять крізь
  резонанси й кожен гучнішає й тихішає по-своєму, як у живого інструмента, де резонанси корпусу стоять на місці.
  Корпус один на інструмент (зерно — з назви теки), тож усі ноти «одного інструмента».
Частоту вібрато взято так, щоб період був цілим числом кроків по 5 мс: петлю sfz_to_sf2.mjs кладе кратною періоду
вібрато, який міряє з таким кроком (vibratoPeriod), — тоді фаза вібрато на стику петлі збігається.
Висота міняється зсувом часу (інтерполяція віконним синусом), обидва канали стереопари — однаково. Файли
переписуються на місці; slices.json отримує поле vibrato (центи, Гц), тож друге застосування нічого не робить.
"""
import json
import os
import sys
import zlib

import numpy as np
import soundfile as sf
from scipy.signal import fftconvolve

DYN = {'pp': 0.85, 'p': 0.9, 'mp': 0.95, 'mf': 1.0, 'f': 1.06, 'ff': 1.12}


def arg(name, default):
    return float(sys.argv[sys.argv.index('--' + name) + 1]) if '--' + name in sys.argv else default


def smooth_noise(rng, n, sr, hz):
    """Повільний шум ±1: випадкові точки кожні 1/hz с, між ними — косинусна інтерполяція."""
    step = max(1, int(sr / hz))
    pts = rng.uniform(-1, 1, n // step + 3)
    x = np.arange(n) / step
    i = np.floor(x).astype(int)
    f = x - i
    w = (1 - np.cos(np.pi * f)) / 2
    return pts[i] * (1 - w) + pts[i + 1] * w


def warp(x, pos):
    """Відліки x у дробових позиціях pos (віконний синус, 16 точок)."""
    taps = 8
    i0 = np.floor(pos).astype(np.int64)
    frac = pos - i0
    out = np.zeros((len(pos),) + x.shape[1:])
    norm = np.zeros(len(pos))
    for k in range(-taps + 1, taps + 1):
        idx = np.clip(i0 + k, 0, len(x) - 1)
        d = k - frac
        w = np.sinc(d) * (0.5 + 0.5 * np.cos(np.pi * d / taps))
        out += x[idx] * w[:, None]
        norm += w
    return out / norm[:, None]


def body_filter(sr, seed, amount, nfft=1 << 16, taps=1 << 14):
    """Мінімально-фазовий фільтр «корпусу»: вузькі резонанси, у середньому по третині октави — 0 дБ."""
    rng = np.random.default_rng(seed)
    f = np.fft.rfftfreq(nfft, 1 / sr)
    db = np.zeros_like(f)
    for c in np.exp(rng.uniform(np.log(300), np.log(9000), 56)):
        q = rng.uniform(15, 40)
        db += rng.uniform(2, 6) / (1 + ((f - c) / (c / q / 2)) ** 2)
    # Середнє по третині октави (на логарифмічній сітці) — геть: лишаються тільки вузькі горби й западини.
    lg = np.linspace(np.log2(40), np.log2(sr / 2), 4000)
    on_lg = np.interp(2 ** lg, f, db)
    sigma = (1 / 3) / (lg[1] - lg[0]) / 2.355
    k = np.arange(-int(4 * sigma), int(4 * sigma) + 1)
    g = np.exp(-0.5 * (k / sigma) ** 2)
    g /= g.sum()
    smooth = np.convolve(np.pad(on_lg, len(k) // 2, mode='edge'), g, mode='valid')
    db = (db - np.interp(np.log2(np.maximum(f, 40)), lg, smooth)) * amount
    db *= np.clip((f - 200) / 150, 0, 1)
    # Мінімальна фаза (кепстр): удар ноти не «розмазується» назад у часі.
    cep = np.fft.irfft(db / 20 * np.log(10), nfft)
    fold = np.zeros(nfft)
    fold[0] = 1
    fold[1:nfft // 2] = 2
    fold[nfft // 2] = 1
    h = np.fft.irfft(np.exp(np.fft.rfft(cep * fold, nfft)), nfft)[:taps]
    h[-taps // 8:] *= np.linspace(1, 0, taps // 8)
    return h


def main():
    work = sys.argv[1].rstrip('/')
    depth0 = arg('depth', 22.0)
    rate0 = arg('rate', 5.9)
    body = arg('body', 1.0)
    jitter = arg('jitter', 0.0)
    am = arg('am', 0.3)
    seed = int(arg('seed', zlib.crc32(os.path.basename(work).encode())))
    rng = np.random.default_rng(seed)
    meta_path = os.path.join(work, 'slices.json')
    meta = json.load(open(meta_path))
    filters = {}
    done = 0
    for t in meta:
        if t.get('vibrato'):
            continue
        path = os.path.join(work, t['file'])
        info = sf.info(path)
        x, sr = sf.read(path, always_2d=True)
        n = len(x)
        tt = np.arange(n) / sr
        hop = int(np.floor(0.005 * sr + 0.5))
        period = max(24, round(sr / (rate0 * rng.uniform(0.95, 1.05)) / hop)) * hop
        rate = sr / period
        depth = depth0 * DYN.get(t.get('dyn', 'mf'), 1.0) * rng.uniform(0.88, 1.12) * (1 + 0.15 * smooth_noise(rng, n, sr, 0.5))
        # Запис починається за 0,08 с до тону (slice.py): рівно ще 0,12 с, далі розгортання за 0,35 с.
        ramp = np.clip((tt - 0.2) / 0.35, 0, 1)
        ramp = ramp * ramp * (3 - 2 * ramp)
        # --jitter: частота й глибина від коливання до коливання трохи інші (у живого гравця — кілька відсотків).
        inst = rate * (1 + jitter * smooth_noise(rng, n, sr, rate)) if jitter else np.full(n, rate)
        phase = 2 * np.pi * np.cumsum(inst) / sr + rng.uniform(0, 2 * np.pi)
        if jitter:
            depth = depth * (1 + 2 * jitter * smooth_noise(rng, n, sr, rate))
        cents = depth * ramp * np.sin(phase)
        pos = np.minimum(np.cumsum(2 ** (cents / 1200)) - 1, n - 1)
        y = warp(x, pos)
        if body > 0:
            if sr not in filters:
                filters[sr] = body_filter(sr, seed, body)
            y = fftconvolve(y, filters[sr][:, None], axes=0)[:n]
        # Смичок і подих трохи «качають» і гучність — у такт висоті (±0,3 дБ).
        if am:
            y *= (10 ** (am * ramp * np.sin(phase + rng.uniform(0, 2 * np.pi)) / 20))[:, None]
        peak = np.max(np.abs(y))
        if peak > 0.999:
            y *= 0.999 / peak
        sf.write(path, y, sr, subtype=info.subtype)
        t['vibrato'] = [round(float(np.mean(depth)), 1), round(rate, 3)]
        done += 1
    json.dump(meta, open(meta_path, 'w'), ensure_ascii=False, indent=0)
    print(f'{work}: вібрато в {done} записах (±{depth0:.0f} ц, ~{rate0:.1f} Гц, корпус {body:g})')


if __name__ == '__main__':
    main()
