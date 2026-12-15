# -*- coding: utf-8 -*-
"""Спільні заміри перевірки за еталоном (tools/sound/audit, 15.12): читання звуку, гучність нот, «вухо» PANNs, спектр
   третинооктавами, яскравість і атака нот. Живий запис і наш звук тих самих нот міряються однаково.
   «Вухо» — мережа PANNs CNN14 (Q. Kong та ін., 2020; ваги Cnn14_mAP=0.431.pth у ~/panns_data): вікна 2 с з кроком 1 с,
   кожне — до однакової гучності; відстань вікна — 1 − косинус вкладень (0 — те саме), як у sftools/live/ear.py."""
import os, subprocess, tempfile, csv
import numpy as np, soundfile as sf
from scipy.signal import butter, sosfiltfilt

SR = 48000


def load(path, sr=SR):
    """Моно-звук будь-якого формату (.f32 — 48 кГц стерео float32, як пише play-notes.ts)."""
    if path.endswith('.f32'):
        x = np.fromfile(path, dtype=np.float32).reshape(-1, 2).mean(1)
        if sr != 48000:
            from scipy.signal import resample_poly
            g = np.gcd(sr, 48000); x = resample_poly(x, sr // g, 48000 // g)
        return x.astype(np.float32)
    tmp = tempfile.mktemp(suffix='.wav')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', path, '-vn', '-ac', '1', '-ar', str(sr), tmp], check=True)
    x, _ = sf.read(tmp, dtype='float32'); os.remove(tmp)
    return x


def band(x, sr, lo=None, hi=None):
    if lo and hi: sos = butter(4, [lo, min(hi, sr / 2 * 0.95)], 'bandpass', fs=sr, output='sos')
    elif lo: sos = butter(4, lo, 'highpass', fs=sr, output='sos')
    elif hi: sos = butter(4, hi, 'lowpass', fs=sr, output='sos')
    else: return x
    return sosfiltfilt(sos, x)


def db(v):
    return 10 * np.log10(np.maximum(v, 1e-12))


def note_level(x, sr, t, d, win=0.25, peak=False):
    """Рівень ноти, дБ: середня потужність від початку до min(тривалість, win) (peak — найгучніші 20 мс: удари)."""
    a = int(max(0, t) * sr); b = int((t + max(0.03, min(d, win))) * sr)
    seg = x[a:b]
    if len(seg) < 16: return -120.0
    if peak:
        h = int(0.02 * sr); e = np.convolve(seg ** 2, np.ones(h) / h, mode='valid') if len(seg) > h else seg ** 2
        return float(db(e.max()))
    return float(db((seg ** 2).mean()))


def velocities(levels, anchor=110, pct=90, lo=12, hi=127):
    """Сила нот із рівнів живого запису: pct-й перцентиль — anchor, кожні 40·lg — удвічі тихше (крива сили SoundFont)."""
    L = np.array(levels, dtype=float)
    ok = L > -100
    ref = np.percentile(L[ok], pct) if ok.any() else 0
    v = anchor * 10 ** ((L - ref) / 40)
    return [int(np.clip(round(a), lo, hi)) if k else lo for a, k in zip(v, ok)]


FC = [63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500]


def thirds(x, sr=SR):
    """Третинооктавний спектр усього запису, дБ відносно енергії 250–2000 Гц (гучність і бас не заважають)."""
    n = 8192; hop = 4096
    if len(x) < n: x = np.pad(x, (0, n - len(x)))
    w = np.hanning(n)
    S = np.zeros(n // 2 + 1)
    for i in range(0, len(x) - n + 1, hop):
        S += np.abs(np.fft.rfft(x[i:i + n] * w)) ** 2
    f = np.fft.rfftfreq(n, 1 / sr)
    ref = S[(f >= 250) & (f <= 2000)].sum() + 1e-12
    out = []
    for c in FC:
        m = (f >= c / 2 ** (1 / 6)) & (f < c * 2 ** (1 / 6))
        out.append(float(db(S[m].sum() / ref)) if m.any() else -120.0)
    return np.array(out)


def note_features(x, sr, notes, win=0.3):
    """Для кожної ноти: рівень (дБ), яскравість (частка енергії вище 2,5 кГц, дБ), центр спектра (Гц), атака (мс до
       90 % найбільшої обвідної в перші 250 мс; від 10 %). Ноти коротші за 80 мс — None."""
    out = []
    n_fft = 4096
    for nt in notes:
        t, d = nt['t'], nt['d']
        if d < 0.08:
            out.append(None); continue
        a = int(max(0, t - 0.01) * sr); b = int((t + min(d, win)) * sr)
        seg = x[a:b]
        if len(seg) < 512:
            out.append(None); continue
        lvl = db((seg ** 2).mean())
        s = seg[:n_fft] if len(seg) >= n_fft else np.pad(seg, (0, n_fft - len(seg)))
        P = np.abs(np.fft.rfft(s * np.hanning(n_fft))) ** 2
        f = np.fft.rfftfreq(n_fft, 1 / sr)
        tot = P[f > 40].sum() + 1e-12
        hf = db(P[f > 2500].sum() / tot)
        cen = float((P * f).sum() / (P.sum() + 1e-12))
        h = int(0.005 * sr)
        env = np.sqrt(np.convolve(x[a:a + int(0.26 * sr)] ** 2, np.ones(h) / h, mode='valid') + 1e-12)
        if len(env) > 3:
            m = env.max(); i90 = int(np.argmax(env >= 0.9 * m)); i10 = int(np.argmax(env >= 0.1 * m))
            att = (i90 - i10) / sr * 1000
        else:
            att = None
        out.append({'lvl': float(lvl), 'hf': float(hf), 'cen': cen, 'att': att})
    return out


class Ear:
    """PANNs CNN14: вкладення вікон і ймовірності міток AudioSet."""
    SR = 32000

    def __init__(self):
        import torch
        from panns_inference import AudioTagging
        self.torch = torch
        self.at = AudioTagging(checkpoint_path=os.path.expanduser('~/panns_data/Cnn14_mAP=0.431.pth'), device='cpu')
        # Відеокарта (Metal, MPS) — у 6–7 разів швидше за процесор, вкладення ті самі (розбіжність ~1e-7).
        if torch.backends.mps.is_available() and os.environ.get('EAR_CPU') != '1':
            self.at.model.to('mps'); self.at.device = 'mps'
        self.labels = [r[2] for r in csv.reader(open(os.path.expanduser('~/panns_data/class_labels_indices.csv')))][1:]

    def windows(self, x, active=None):
        """Вкладення й мітки вікон 2 с (крок 1 с); тихі вікна (і ті, де active[i] хибне) — None."""
        W, H = self.SR * 2, self.SR
        wins = []
        for k, i in enumerate(range(0, max(1, len(x) - W + 1), H)):
            w = x[i:i + W]
            if len(w) < W: w = np.pad(w, (0, W - len(w)))
            r = np.sqrt((w ** 2).mean())
            if r < 1e-4 or (active is not None and (k >= len(active) or not active[k])):
                wins.append(None); continue
            wins.append(w / r * 0.07)
        idx = [i for i, w in enumerate(wins) if w is not None]
        E = [None] * len(wins); P = [None] * len(wins)
        B = 64
        for k in range(0, len(idx), B):
            b = np.stack([wins[i] for i in idx[k:k + B]]).astype(np.float32)
            with self.torch.no_grad(): p, e = self.at.inference(b)
            for i, pp, ee in zip(idx[k:k + B], p, e): E[i] = ee; P[i] = pp
        return E, P


def cosd(a, b):
    return 1 - float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-9))


# Мітки AudioSet, що означають «штучний звук» (як ear_audit.py): їхня сума — «штучність».
SYNTH_LABELS = ['Synthesizer', 'Electronic music', 'Sine wave', 'Theremin', 'Electronic tuner', 'Chirp tone',
                'Electronic organ', 'Effects unit', 'Sampler', 'Beep, bleep', 'Video game music', 'Electronic dance music',
                'Techno', 'Dubstep', 'Ringtone', 'Hum', 'Buzz', 'Siren', 'Whistle']
