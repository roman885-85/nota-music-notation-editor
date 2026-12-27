# Чи йдуть живі рядки в самій програмі разом із синтезатором — на відтинку запису з програми (після перемотки,
# після зміни темпу). Запис робить desktop/scripts/live-check.mjs (<вихід>-app.f32: 4 канали — синтезатор Л/П, живі
# рядки Л/П), розрахунок без програми — tools/sound/live/doctest.ts (<вихід>-live.f32 і -synth.f32, той самий уривок
# п'єси й темп).
#
#   python appsync.py <app.f32> <від, с запису> <до, с запису> <live.f32> <synth.f32>
#
# Для кожної пари (живі рядки програми ↔ розрахунок, синтезатор програми ↔ розрахунок) шукаємо зсув за взаємною
# кореляцією; сам зсув довільний (коли натиснули «грати»), а РІЗНИЦЯ зсувів — це розбіжність живих рядків і
# синтезатора в програмі.
#
# Синтезатор звіряємо за верхом спектра (вище 3 кГц — удари тарілок і малого барабана): у повному звуці найбільше
# енергії має бас, і кореляція чіпляється за сусідній період його ноти (зсув «стрибає» на 14 мс — період ре великої
# октави), хоча звук стоїть на місці. Сам синтезатор ставить ноту на межу блока 128 відліків (2,7 мс), тому точніше
# за 3 мс ця звірка не каже; чутна межа розбіжності двох партій — близько 10 мс.
import sys
import numpy as np
from scipy.signal import butter, sosfiltfilt

SR = 48000
app = np.fromfile(sys.argv[1], dtype=np.float32).reshape(-1, 4)
a, b = int(float(sys.argv[2]) * SR), int(float(sys.argv[3]) * SR)
live = np.fromfile(sys.argv[4], dtype=np.float32).reshape(-1, 2)
synth = np.fromfile(sys.argv[5], dtype=np.float32).reshape(-1, 2)
seg = app[a:b]

def lag(x, y):
    # зсув: x[n] ≈ y[n + k]
    n = 1 << int(np.ceil(np.log2(len(x) + len(y))))
    c = np.fft.irfft(np.conj(np.fft.rfft(x, n)) * np.fft.rfft(y, n), n)
    m = len(y)
    c = np.concatenate([c[-len(x):], c[:m + 1]])
    k = int(np.argmax(c)) - len(x)
    return k, float(c.max() / (np.linalg.norm(x) * np.linalg.norm(y) + 1e-12))

out = {}
hp = butter(4, 3000, "highpass", fs=SR, output="sos")
for name, cap, ref in (("живі рядки", seg[:, 2], live[:, 0]), ("синтезатор", seg[:, 0], synth[:, 0])):
    cap, ref = cap.astype(np.float64), ref.astype(np.float64)
    if name == "синтезатор":
        cap, ref = sosfiltfilt(hp, cap), sosfiltfilt(hp, ref)
    k, r = lag(cap, ref)
    out[name] = k
    print("%s: зсув %d відліків (%.3f с), подібність %.3f" % (name, k, k / SR, r))
d = out["живі рядки"] - out["синтезатор"]
print("розбіжність живих рядків і синтезатора: %d відліків (%.2f мс)" % (d, d / SR * 1000))
sys.exit(0 if abs(d) <= 144 else 1)
