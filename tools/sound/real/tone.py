# -*- coding: utf-8 -*-
"""Ручки тембру підсилювача (для pedal.py): відгук колонки в наборі EG-IPT знято з ЧИСТОГО каналу (низ і верх піднято,
середину опущено), а перевантажену гітару гітаристи слухають із піднятою серединою. Поправка — одна стала крива на весь
інструмент: медіана різниці «наш звук − живий» по третинооктавах (tools/sound/audit/audit.py: ті самі ноти, що грали
живі гітаристи), згладжена, з силою --k, у межах ±12 дБ.

   python -I tone.py <ir.npz> <мікрофон> <results.jsonl> <вихід.npz> [--k 0.9]"""
import sys, os, json, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cab import minphase, N, SR
FC = [63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500]

if __name__ == '__main__':
    ir, mic, res, out = sys.argv[1:5]; k = float(sys.argv[sys.argv.index('--k') + 1]) if '--k' in sys.argv else 0.9
    L = np.array([[np.nan if v is None else v for v in json.loads(l)['ltas']] for l in open(res)], float)
    d = -np.nanmedian(L, 0); d = np.convolve(np.pad(d, 1, mode='edge'), [0.25, 0.5, 0.25], 'valid')
    d = np.clip(d * k, -12, 12); d[-2:] = np.minimum(d[-2:], d[-3])  # вище 8 кГц у гітари звуку немає — не піднімати
    fr = np.fft.rfftfreq(N, 1 / SR)
    curve = np.interp(np.log(np.maximum(fr, 20)), np.log(FC), d)
    h = np.load(ir)[mic]; H = 20 * np.log10(np.abs(np.fft.rfft(h, N)) + 1e-9)
    np.savez(out, **{mic: minphase(H + curve)})
    print(out, ' '.join(f'{f}:{v:+.0f}' for f, v in zip(FC, d)))
