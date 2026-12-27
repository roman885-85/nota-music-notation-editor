# -*- coding: utf-8 -*-
# Чи грає зібрана програма саме ті записи, що зібрано: звук синтезатора, знятий у програмі (desktop/scripts/live-check.mjs:
# <вихід>-app.f32, 4 канали — синтезатор Л/П, живі рядки Л/П), проти розрахунку без програми (tools/sound/live/doctest.ts:
# <вихід>-synth.f32) на партитурі allscore.ts — нота за нотою.
#   python -I appcmp.py <вихід без розширення> <plan.json>
# Той самий запис дає подібність 0,9–1 (різниця — лише межа блока синтезатора, до 2,7 мс); інший запис того самого
# інструмента — близько нуля. Вихід 1 — є нота, що звучить не тим записом.
import json, sys
import numpy as np
from scipy.signal import fftconvolve

base, plan = sys.argv[1], json.load(open(sys.argv[2]))
SR = 48000
a = np.fromfile(base + '-app.f32', '<f4').reshape(-1, 4)[:, :2].mean(1)
r = np.fromfile(base + '-synth.f32', '<f4').reshape(-1, 2).mean(1)


def best(x, y, lag):
    """Найбільша нормована кореляція y у вікні x (x довший на lag з кожного боку) і зсув, відліки."""
    n = len(y)
    c = fftconvolve(x, y[::-1], 'valid')
    e = np.cumsum(np.r_[0, x ** 2]); e = np.sqrt(np.maximum(e[n:] - e[:-n], 1e-12) * max((y ** 2).sum(), 1e-12))
    q = c / e
    i = int(np.argmax(q))
    return float(q[i]), i - lag


# коли в знятому звуці починається гра: зсув, за якого обвідні збігаються найкраще
env = lambda x: np.sqrt(np.maximum(np.convolve(x ** 2, np.ones(480) / 480, 'same')[::48], 0))
ea, er = env(a), env(r)
n = min(len(er), 20000)
c = fftconvolve(ea, er[:n][::-1], 'full')
shift = (int(np.argmax(c)) - (n - 1)) * 48
print('знято %.1f с, гра починається на %.2f с запису' % (len(a) / SR, shift / SR))
bad = 0
W, LAG = int(.3 * SR), int(.03 * SR)
for p in plan:
    # вступ ноти в розрахунку — найрізкіше зростання довкола її місця (випередження атаки й «виконавець» зсувають до 0,15 с)
    t = int(p['t'] * SR)
    lo = max(0, t - int(.16 * SR))
    y = r[lo:lo + int(.16 * SR) + W]
    s = lo + shift - LAG
    if s < 0 or s + len(y) + 2 * LAG > len(a):
        print('  –  %-60s поза записом' % p['what']); continue
    x = a[s:s + len(y) + 2 * LAG]
    q, d = best(x, y, LAG)
    db = 20 * np.log10((np.sqrt((x[LAG + d:LAG + d + len(y)] ** 2).mean()) + 1e-9) / (np.sqrt((y ** 2).mean()) + 1e-9))
    ok = q > .8 and abs(db) < 1.5
    bad += not ok
    print('  %s  %-62s %-4s %-32s подібність %.3f, зсув %+.1f мс, гучність %+.1f дБ' % ('✓' if ok else '✗', p['what'], p['note'], p['file'], q, d / SR * 1000, db))
print('Усе гаразд.' if not bad else 'не тим записом: %d' % bad)
sys.exit(1 if bad else 0)
