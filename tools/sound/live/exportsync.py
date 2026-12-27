# Чи є живі рядки в записаному програмою файлі WAV і чи стоять вони разом із рештою (desktop/scripts/live-export-check.mjs
# записує файл; розрахунок без програми — tools/sound/live/doctest.ts на тій самій партитурі: <вихід>-live.f32, -synth.f32).
#
#   python exportsync.py <запис.wav> <live.f32> <synth.f32>
#
# Розрахунок має бути з тією самою частотою, що й файл (doctest.ts --sr 44100): синтезатор ставить ноту на межу свого
# блока 128 відліків, і за іншої частоти межі інші — верх спектра тоді не збігається зовсім.
#
# Файл програми — усе разом і з залом, тому шукаємо в ньому кожну складову окремо: живі рядки — за повним звуком,
# решту (синтезатор) — за серединою спектра, 300–3000 Гц (бас збиває кореляцію на період своєї ноти, а в самому низу
# зсув фази дає ще й зал). Різниця двох зсувів — розбіжність живих рядків і решти у файлі; подібність живих рядків
# показує, що вони у файлі є.
import sys
import wave
import numpy as np
from scipy.signal import butter, sosfiltfilt

w = wave.open(sys.argv[1], "rb")
sr, ch, bits = w.getframerate(), w.getnchannels(), w.getsampwidth() * 8
raw = w.readframes(w.getnframes())
x = np.frombuffer(raw, dtype=np.int16).reshape(-1, ch).astype(np.float64) / 32768
clip = int(np.sum(np.abs(x) >= 32767 / 32768))
print("файл: %d Гц, %.1f с, пік %.2f дБ, відліків на межі: %d" % (sr, len(x) / sr, 20 * np.log10(np.abs(x).max() + 1e-12), clip))
def ref(path):
    y = np.fromfile(path, dtype=np.float32).reshape(-1, 2).astype(np.float64)[:, 0]
    return y
live, synth = ref(sys.argv[2]), ref(sys.argv[3])
def lag(a, b):
    n = 1 << int(np.ceil(np.log2(len(a) + len(b))))
    c = np.fft.irfft(np.conj(np.fft.rfft(a, n)) * np.fft.rfft(b, n), n)
    c = np.concatenate([c[-len(a):], c[:len(b) + 1]])
    return int(np.argmax(c)) - len(a), float(c.max() / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-12))
bp = butter(4, [300, 3000], "bandpass", fs=sr, output="sos")
kl, rl = lag(x[:, 0], live)
ks, rs = lag(sosfiltfilt(bp, x[:, 0]), sosfiltfilt(bp, synth))
print("живі рядки у файлі: зсув %d відліків, подібність %.3f" % (kl, rl))
print("решта (300–3000 Гц): зсув %d відліків, подібність %.3f" % (ks, rs))
d = kl - ks
print("розбіжність: %d відліків (%.2f мс)" % (d, d / sr * 1000))
sys.exit(0 if abs(d) <= 8 and rl > 0.15 else 1)
