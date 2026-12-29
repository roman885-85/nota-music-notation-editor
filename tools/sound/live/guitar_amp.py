# -*- coding: utf-8 -*-
"""Електрогітара з живих виконань (README.md, «Гітара»): сигнал датчика кожної струни — без чужих струн — крізь справжній
гітарний підсилювач із мікрофоном. У студії це звуть re-amping: грає та сама рука, інший лише підсилювач.
   python -I guitar_amp.py fit <вихід.npy> <тека записів>…                   — віддача підсилювача за парами «прямо з гітари —
        мікрофон біля динаміка» (Guitar-TECHS: directinput_*.wav, micamp_*.wav); половина записів — на підбір, половина — на
        перевірку: наскільки відгук, помножений на прямий сигнал, збігається з мікрофоном
   python -I guitar_amp.py cut <гітарист> <amp.npy> <вихідна тека> [гучність] [регексп]  — шість струн на запис, як у guitar_stems.py
Лінійна віддача: чистий звук підсилювача, без перевантаження (воно для кожної сили своє)."""
import glob, os, re, sys
os.environ.setdefault('OMP_NUM_THREADS', '1')
import numpy as np, soundfile as sf
from concurrent.futures import ProcessPoolExecutor
from scipy.signal import butter, fftconvolve, resample_poly, sosfiltfilt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import guitar_stems as S

SR, N, HOP, KEEP, PRE = 48000, 16384, 4096, 4096, 64      # PRE — запас відліків перед ударом


def pair(f):
    d, s1 = sf.read(f, always_2d=True, dtype='float32'); m, s2 = sf.read(f.replace('directinput', 'micamp'), always_2d=True, dtype='float32')
    assert s1 == s2 == SR, (f, s1, s2)
    d, m = d.mean(1), m.mean(1); n = min(len(d), len(m)); return d[:n], m[:n]


def lag(a, b, top=.1):
    """На скільки відліків b пізніше за a (до ±top с)."""
    n = min(len(a), len(b), SR * 60); F = np.fft.rfft(b[:n], 2 * n) * np.conj(np.fft.rfft(a[:n], 2 * n)); return F, n, int(top * SR)


def peak(F, q):
    c = np.fft.irfft(F); return int(np.argmax(np.abs(np.concatenate([c[-q:], c[:q]])))) - q


def together(f, a):
    """Пара записів, де мікрофон зсунуто на a відліків назад."""
    d, m = pair(f); m = m[a:] if a >= 0 else np.concatenate([np.zeros(-a, 'f4'), m]); n = min(len(d), len(m)); return d[:n], m[:n]


def response(files, at):
    w = np.hanning(N); dd = dm = mm = 0
    for f in files:
        d, m = together(f, at[f])
        for i in range(0, len(d) - N, HOP):
            if d[i:i + N].std() < 1e-3: continue
            D, M = np.fft.rfft(d[i:i + N] * w), np.fft.rfft(m[i:i + N] * w)
            dd = dd + np.abs(D) ** 2; dm = dm + np.conj(D) * M; mm = mm + np.abs(M) ** 2
    h = np.fft.irfft(dm / (dd + 1e-7 * dd.max()))[:KEEP] * np.concatenate([np.ones(KEEP // 2), .5 + .5 * np.cos(np.linspace(0, np.pi, KEEP // 2))])
    return h, np.abs(dm) ** 2 / (dd * mm + 1e-20)


def fit(srcs, out):
    files = sorted(f for s in srcs for f in glob.glob(f'{s}/**/directinput*.wav', recursive=True)); at = {}
    for f in files:
        F, n, q = lag(*pair(f)); at[f] = peak(F / (np.abs(F) + 1e-9), q) - PRE
    # записи однієї людини різняться зсувом на десятки відліків; один хибно вирівняний псує всю віддачу (гребінець), тож
    # зсув уточнюється за самою віддачею: де прямий сигнал крізь неї найкраще збігається з мікрофоном
    for step in range(4):
        h, coh = response(files[::2], at)
        for f in files:
            d, m = together(f, at[f]); F, n, q = lag(fftconvolve(d, h)[:len(m)], m, .01); at[f] += peak(F, q)
    print('зсув записів:', *(at[f] + PRE for f in files)); F = np.fft.rfftfreq(N, 1 / SR)
    for a, b in zip([80, 320, 1280, 5120], [320, 1280, 5120, 10240]): print(f"{a}–{b} Гц: зв'язок {coh[(F >= a) & (F < b)].mean():.2f}")
    for f in files[1::2]:
        d, m = together(f, at[f]); y = fftconvolve(d, h)[:len(m)]; g = (y * m).sum() / (y * y).sum(); e = m - g * y
        print(os.path.basename(f), 'поза підбором збіг %.1f дБ' % (10 * np.log10((m ** 2).sum() / (e ** 2).sum())))
    np.save(out, h.astype('f4'))


def one(a):
    name, C, h = a; x, m, d = S.load(name); X = S.unbleed(np.stack([S.stft(x[:, s]) for s in range(6)]), C)
    y = np.stack([S.istft(X[s], len(x)) for s in range(6)], 1); y = sosfiltfilt(butter(2, 55, 'highpass', fs=S.SR, output='sos'), y, axis=0)
    return name, np.stack([fftconvolve(y[:, s], h)[:len(y)] for s in range(6)], 1).astype(np.float32)


def cut(who, amp, out, gain=1., pat='.'):
    os.makedirs(out, exist_ok=True); C = np.load(f'{S.WORK}/fit-{who}.npz')['C']; peak = 0
    h = resample_poly(np.load(amp), 147, 160) * 160 / 147; h = h[max(0, int(np.argmax(np.abs(h))) - 40):]
    with ProcessPoolExecutor(5) as ex:
        for name, z in ex.map(one, [(n, C, h) for n in S.names(who) if re.search(pat, n)]):
            # гучність — одна поправка на весь набір: співвідношення струн і сили лишаються, як зіграно
            peak = max(peak, float(np.abs(z.sum(1)).max() * gain), float(np.abs(z).max() * gain))
            sf.write(f'{out}/{name}.wav', np.clip(z * gain, -1, 1), S.SR, subtype='PCM_16')
    print(who, 'найбільший відлік', round(peak, 3))


if __name__ == '__main__':
    A = sys.argv[1:]
    if A[0] == 'fit': fit(A[2:], A[1])
    else: cut(A[1], A[2], A[3], float(A[4]) if len(A) > 4 else 1., A[5] if len(A) > 5 else '.')
