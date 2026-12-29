# -*- coding: utf-8 -*-
"""«Вухо»: вкладення CLAP для вікон живого запису й наших рендерів тих самих нот (README.md поруч).

Для кожного запису з refs-all.json (ноти за партитурою: PHENICX, TRIOS, CSD, Aalto; MusicDelta — розмічені вручну) —
до --win вікон по 10 с у перших 60 с, де живий музикант грає. Для кожного вікна живого запису й кожного рендера
(<тека>/mp3/<назва>__<варіант>.mp3) — вкладення CLAP (laion/clap-htsat-fused) і оцінка «живе проти синтезатора» текстом
(zero-shot, лише для довідки). Різнилку живе / синтез на вкладеннях вчать disc.py і exp.py.

   python -I ear.py refs-all.json <тека рендерів> вихід.jsonl [--sets PHENICX,TRIOS] [--only регексп] [--win 3]
                    [--noise -45] [--lowpass 12000] [--gpu]
"""
import sys, os, json, glob, subprocess, re, zlib
os.environ['TOKENIZERS_PARALLELISM'] = 'false'
import numpy as np, torch
import scipy.signal as ss

torch.set_num_threads(10)
args = sys.argv[1:]
opt = lambda k, d=None: args[args.index(k) + 1] if k in args else d
refs, run, out = args[0], args[1], args[2]
SETS = set(opt('--sets', 'PHENICX,TRIOS,CSD,Aalto').split(','))
NWIN = int(opt('--win', '3'))
W = 10.0
NOISE_DB = float(opt('--noise', '-45'))
LOWPASS = float(opt('--lowpass', '12000'))

INST = {'violin': 'violin', 'viola': 'viola', 'cello': 'cello', 'doublebass': 'double bass', 'flute': 'flute',
        'oboe': 'oboe', 'clarinet': 'clarinet', 'bassoon': 'bassoon', 'horn': 'french horn', 'trumpet': 'trumpet',
        'trombone': 'trombone', 'tuba': 'tuba', 'sax-alto': 'alto saxophone', 'piano': 'piano',
        'voice-female': 'female singer', 'voice-male': 'male singer', 'choir': 'choir', 'timpani': 'timpani',
        'strings-section': 'string section', 'horn-section': 'french horn section', 'trumpet-section': 'trumpet section',
        'trombone-section': 'trombone section', 'guitar-acoustic': 'acoustic guitar', 'guitar-electric': 'electric guitar', 'bass-guitar': 'electric bass guitar', 'drums': 'drum kit'}


def load(path, sr):
    src = ['-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', path] if path.endswith('.f32') else ['-i', path]
    r = subprocess.run(['ffmpeg', '-v', 'error'] + src + ['-vn', '-ac', '1', '-ar', str(sr), '-f', 'f32le', '-'],
                       capture_output=True, check=True)
    return np.frombuffer(r.stdout, dtype=np.float32).copy()


def rms(x):
    return float(np.sqrt(np.mean(x.astype(np.float64) ** 2)) + 1e-12)


_lp = ss.butter(8, LOWPASS / 24000, output='sos')


def equalize(w, key):
    """Однакові умови для живого й рендера: смуга до LOWPASS Гц і рожевий шум NOISE_DB дБ відносно рівня вікна. Без
    цього різнилка чує «чисту цифру», а не гру: рендери з рожевим шумом −60 дБ — P(живе) 0,06 → 0,50. Шум — той самий для
    того самого місця запису (живе й усі варіанти), тож порівняння варіантів парні, без розкиду від шуму."""
    w = ss.sosfiltfilt(_lp, w).astype(np.float32)
    n = np.random.default_rng(zlib.crc32(key.encode())).standard_normal(len(w))
    f = np.fft.rfft(n); k = np.arange(len(f)); k[0] = 1
    n = np.fft.irfft(f / np.sqrt(k), len(w))
    n = n / np.sqrt(np.mean(n ** 2)) * rms(w) * 10 ** (NOISE_DB / 20)
    return (w + n).astype(np.float32)


from transformers import ClapModel, ClapProcessor
# laion/larger_clap_music не годиться: у випущених вагах аудіо-проєкція не навчена (усі оцінки однакові) — README.md
snap = glob.glob(os.path.expanduser('~/.cache/huggingface/hub/models--laion--clap-htsat-fused/snapshots/*'))[0]
# --gpu — на відеокарті Mac (Metal): ті самі вкладення, у кілька разів швидше
DEV = 'mps' if '--gpu' in args and torch.backends.mps.is_available() else 'cpu'
clap = ClapModel.from_pretrained(snap).eval().to(DEV)
proc = ClapProcessor.from_pretrained(snap)

POS = ['a live recording of a real {i} played by a human musician', 'an acoustic {i}, natural expressive performance',
       'a professional studio recording of a real {i}']
NEG = ['a {i} played by a MIDI synthesizer', 'a cheap sampled virtual {i}, artificial computer generated music',
       'a fake synthetic {i} sound from a general midi soundfont']
_text = {}


def text_emb(prompts):
    key = tuple(prompts)
    if key not in _text:
        t = proc(text=list(prompts), return_tensors='pt', padding=True)
        with torch.no_grad():
            e = clap.get_text_features(**t.to(DEV))
        _text[key] = torch.nn.functional.normalize(e, dim=-1).cpu()
    return _text[key]


def clap_scores(wins48, inst):
    feats = proc(audios=[w for w in wins48], sampling_rate=48000, return_tensors='pt')
    # Процесор CLAP, коли жодне вікно не довше за 10 с, навмання позначає одне «довгим» (прийом навчання), і його вкладення
    # рахується інакше — той самий звук давав різні оцінки. Усі вікна — по 10 с: жодне не довге.
    feats['is_longer'] = torch.zeros_like(feats['is_longer'])
    with torch.no_grad():
        a = clap.get_audio_features(**feats.to(DEV))
    a = torch.nn.functional.normalize(a, dim=-1).cpu()
    i = INST.get(inst, inst)
    p = (a @ text_emb([s.format(i=i) for s in POS]).T).mean(1)
    n = (a @ text_emb([s.format(i=i) for s in NEG]).T).mean(1)
    return (p - n).tolist(), a.numpy()


items = [it for it in json.load(open(refs)) if it.get('set') in SETS and re.search(opt('--only', '.'), it['name'])]
done = set()
if os.path.exists(out):
    for l in open(out):
        d = json.loads(l); done.add((d['name'], d['cond']))
fo = open(out, 'a')
for it in items:
    name, inst = it['name'], it['inst']
    conds = [('real', it['real'])]
    if it.get('synth') and os.path.exists(it['synth']): conds.append(('triossyn', it['synth']))
    for f in sorted(glob.glob(f'{run}/mp3/{name}__*.mp3')):
        conds.append(('ours:' + f.split('__', 1)[1][:-4], f))
    if len(conds) < 2: continue
    # вікна — де живий музикант грає (за живим записом; рендер — ті самі ноти в ті самі миті)
    try:
        real16 = load(it['real'], 16000)
    except Exception as e:
        print('немає запису', name, e); continue
    hop = int(16000 * 0.5)
    env = np.array([rms(real16[i:i + 16000 * 2]) for i in range(0, max(1, len(real16) - 16000 * 2), hop)])
    if not len(env): continue
    act = env > env.max() * 0.06
    starts = []
    t = 0.0
    while t + W <= min(len(real16) / 16000, 60.0) and len(starts) < NWIN:
        a, b = int(t / 0.5), int((t + W) / 0.5)
        if act[a:b].mean() > 0.6:
            starts.append(t); t += W
        else:
            t += 1.0
    if not starts: print('мало гри', name); continue
    for cond, path in conds:
        if (name, cond) in done: continue
        try:
            x48 = load(path, 48000)
        except Exception as e:
            print('помилка', name, cond, e); continue
        wins = []
        for s in starts:
            w = x48[int(s * 48000):int((s + W) * 48000)]
            if len(w) < int(W * 48000): w = np.pad(w, (0, int(W * 48000) - len(w)))
            w = (w / max(rms(w), 1e-6) * 0.05).astype(np.float32)
            wins.append(equalize(w, f'{name}:{s:.2f}'))
        sc, emb = clap_scores(wins, inst)
        rec = {'name': name, 'set': it['set'], 'inst': inst, 'cond': cond, 'starts': starts, 'clap_real': sc,
               'emb': emb.round(5).tolist()}
        fo.write(json.dumps(rec) + '\n'); fo.flush()
        print(name, cond, 'clap %.3f' % np.mean(sc), flush=True)
