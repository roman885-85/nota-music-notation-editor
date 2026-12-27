# Поправка гучності пакета живих нот (LivePack.gain, lib/nota/live/packs.ts): на скільки дБ живі рядки інструмента
# тихіші чи гучніші за ті самі рядки банком окремих нот — у справжній партитурі, з тим самим мікшером.
#
#   python calib.py <пара> [<пара> …]      пара — «назва:живі.f32:банк.f32» (стерео f32 впереміш, 48 кГц; doctest.ts
#                                          --only <програма> --old: <вихід>-live.f32 і <вихід>-old.f32)
#
# Міряємо, як чути (зважування К, ITU-R BS.1770), вікнами по 0,4 с через 0,1 с; беремо лише вікна, де звучать обидва
# (обидва вищі за −50 дБ і не нижчі за 20 дБ від свого гучного місця) — так паузи й ноти, яких у живому рядку немає
# (поза діапазоном пакета), не зсувають результат. Поправка — медіана різниць «банк − живі» по вікнах.
import sys
import numpy as np
from scipy.signal import lfilter

SR = 48000

def kweight(x):
    y = lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585], x)
    return lfilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621], y)

def blocks(path):
    x = np.fromfile(path, dtype=np.float32).reshape(-1, 2).astype(np.float64)
    p = kweight(x[:, 0]) ** 2 + kweight(x[:, 1]) ** 2
    win, hop = int(0.4 * SR), int(0.1 * SR)
    c = np.concatenate([[0], np.cumsum(p)])
    n = max(0, (len(p) - win) // hop + 1)
    idx = np.arange(n) * hop
    return 10 * np.log10((c[idx + win] - c[idx]) / win + 1e-15)

for arg in sys.argv[1:]:
    name, a, b = arg.split(":")
    la, lb = blocks(a), blocks(b)
    n = min(len(la), len(lb))
    la, lb = la[:n], lb[:n]
    ok = (la > -50) & (lb > -50) & (la > np.percentile(la, 95) - 20) & (lb > np.percentile(lb, 95) - 20)
    if ok.sum() < 20:
        print("%-12s замало спільного звуку (%d вікон)" % (name, ok.sum()))
        continue
    d = lb[ok] - la[ok]
    print("%-12s поправка %+5.1f дБ (вікон %4d; чверті %+5.1f…%+5.1f; живі %.1f дБ, банк %.1f дБ)" % (
        name, np.median(d), ok.sum(), np.percentile(d, 25), np.percentile(d, 75), np.median(la[ok]), np.median(lb[ok])))
