"""Огляд VocalSet: стійкі ноти кожного співака (голосна «а»). root → json."""
import sys, os, glob, json, numpy as np, soundfile as sf, librosa
from multiprocessing import Pool
def notes(path):
    singer = path.split('/FULL/')[1].split('/')[0]
    male = singer.startswith('male')
    x, sr = sf.read(path, always_2d=True); x = x.mean(axis=1)
    hop = 512
    f0, vflag, vprob = librosa.pyin(x, fmin=65 if male else 130, fmax=600 if male else 1100, sr=sr, frame_length=2048, hop_length=hop)
    midi = librosa.hz_to_midi(np.where(np.isfinite(f0), f0, 1.0))
    rms = librosa.feature.rms(y=x, frame_length=2048, hop_length=hop)[0][:len(midi)]
    db = 20 * np.log10(rms + 1e-9)
    res = []; i = 0; n = len(midi)
    while i < n:
        if not (vprob[i] > 0.5 and np.isfinite(f0[i])): i += 1; continue
        j = i; ref = midi[i]
        while j < n and vprob[j] > 0.4 and np.isfinite(f0[j]) and abs(midi[j] - np.median(midi[i:j + 1])) < 0.6: j += 1
        dur = (j - i) * hop / sr
        if dur >= 0.3:
            m = float(np.median(midi[i:j])); sd = float(np.std((midi[i:j] - m) * 100))
            res.append({'singer': singer, 'file': path.split('/FULL/')[1], 't0': round(i * hop / sr, 3), 'dur': round(dur, 2), 'midi': round(m, 2), 'sd': round(sd, 1), 'db': round(float(np.median(db[i:j])), 1)})
        i = max(j, i + 1)
    return res
if __name__ == '__main__':
    root, out = sys.argv[1], sys.argv[2]
    files = sorted(f for f in glob.glob(root + '/FULL/*/**/*_a.wav', recursive=True))
    with Pool(12) as p: allr = [r for rs in p.map(notes, files) for r in rs]
    json.dump(allr, open(out, 'w'), ensure_ascii=False)
    from collections import defaultdict
    by = defaultdict(list)
    for r in allr: by[r['singer']].append(r)
    for s in sorted(by, key=lambda k: (k.rstrip('0123456789'), int(k.lstrip('femal')))):
        rs = by[s]
        keys = lambda d: sorted({round(r['midi']) for r in rs if r['dur'] >= d})
        k5, k8, k15 = keys(0.5), keys(0.8), keys(1.5)
        print(f"{s:8} нот {len(rs):3}; клавіш ≥0,5 с: {len(k5):2} ({k5[0] if k5 else '-'}–{k5[-1] if k5 else '-'}), ≥0,8 с: {len(k8):2}, ≥1,5 с: {len(k15):2} {k15}")
