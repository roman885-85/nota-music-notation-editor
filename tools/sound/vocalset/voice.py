"""Сольний голос із записів одного співака VocalSet (CC BY 4.0) → WAV і SFZ для sfz_to_sf2.mjs (README.md поруч).

    python voice.py <VocalSet/FULL> <notes.json> <тека> <назва> --singers female7 [--range 55-84] [--split 61]
                    [--prefer slow_forte,forte,vibrato] [--maxsd 60]

<notes.json> — рівні ділянки нот (survey.py поруч): співак, файл, початок, тривалість, висота (MIDI, дробова),
розкид висоти, гучність. Голосна — «а» (VocalSet: «a», як «Choir Aahs»).

Сольний голос — одна людина, тож усі ноти беруться в одного співака (--singers: перший — основний; наступні —
лише для клавіш, яких основний не співав). Хор зі співаків VocalSet власник 29.09 відкинув («новий хор не має
нічого спільного зі звучанням хору»), а соло — якраз один голос.

Два шари сили: тихо (pp-ноти й повільні гами «piano») і голосно (forte, повільні гами й арпеджіо «forte», рівні
довгі ноти). Межа — --split (61: p і mp Nota — 43 і 54 — тихі, mf 68 і вище — голосні; метричний наголос ±9 % сили
не перекидає mp у голосний шар, а mf — у тихий: 54 × 1,09 = 59, 68 / 1,09 = 62). Для кожної клавіші й шару
— найкраща нота: найближча за висотою (не далі ±0,45 півтона від клавіші, інакше її бере сусідня клавіша),
довша (петлі потрібне місце), з розкидом висоти (вібрато співака) не понад --maxsd центів; довгі ноти (long
tones) — перевага: окремі ноти з власним вступом, а не перехід із попередньої ноти гами. --prefer — прийоми, яким
перевага: «slow_forte», «forte», «vibrato» — спів із природним вібрато (рівний тон без вібрато «вухо» PANNs чує
«мугиканням» і «мантрою», з вібрато — «співом» і «а капела»). Клавіші без запису бере найближчий запис того самого
шару, а якщо він далі за 3 півтони й запис іншого шару ближчий — той. Нота, гучність тіла якої «гуляє» понад 6 дБ
(співак набирав чи скидав звук), не береться.

Вирізано: довга нота — від 80 мс до рівної ділянки (вступ голосу) до її кінця; нота гами — від початку рівної
ділянки (раніше — ковзання з попередньої ноти) з плавним входом 15 мс. Кінець — без згасання: петлю sfz_to_sf2.mjs
кладе в кінець запису, і згасання в ній «качало» б звук. Рівень — за тілом ноти (медіана −20 дБ), висота виправлена
(tune — заміряне відхилення).
"""
import json
import os
import sys

import numpy as np
import soundfile as sf


def arg(name, default=None):
    return sys.argv[sys.argv.index('--' + name) + 1] if '--' + name in sys.argv else default


def technique(path):
    parts = path.split('/')
    return parts[1], parts[2]  # long_tones|scales|arpeggios, straight|forte|pp|messa|slow_forte|…


def layer(kind, tech):
    if tech in ('pp', 'slow_piano', 'fast_piano'):
        return 'p'
    if tech in ('forte', 'slow_forte', 'straight', 'vibrato'):
        return 'f'
    return None  # messa (крещендо й димінуендо в одній ноті), трелі, вдих, «фрай» — ні


_audio = {}


def audio(full, n):
    """Запис ноти (моно) — кожен файл читається раз."""
    path = os.path.join(full, n['singer'], n['file'].split('/', 1)[1])
    if path not in _audio:
        x, sr = sf.read(path, always_2d=True)
        _audio[path] = (x.mean(axis=1), sr)
    return _audio[path]


def body(x, sr, t0, dur):
    """Огинаюча тіла ноти (вікна по 100 мс — природне вібрато гучності не рахується), без перших і останніх 60 мс, дБ."""
    a, b, h = int((t0 + 0.06) * sr), int((t0 + dur - 0.06) * sr), int(0.1 * sr)
    return np.array([20 * np.log10(np.sqrt(np.mean(x[i:i + h] ** 2)) + 1e-9) for i in range(a, max(a + 1, b - h + 1), h // 2)])


def main():
    full, notes_path, out, name = sys.argv[1:5]
    singers = arg('singers').split(',')
    lo, hi = map(int, arg('range', '53-84').split('-'))
    split = int(arg('split', '61'))
    prefer = set(arg('prefer', '').split(',')) - {''}
    maxsd = float(arg('maxsd', '45'))
    os.makedirs(out, exist_ok=True)
    notes = [n for n in json.load(open(notes_path)) if n['singer'] in singers and n['file'].endswith('_a.wav')]
    best = {}
    for n in notes:
        kind, tech = technique(n['file'])
        ly = layer(kind, tech)
        if ly is None or n['dur'] < 0.35:
            continue
        key = int(round(n['midi']))
        off = abs(n['midi'] - key)
        if off > 0.45 or n['sd'] > maxsd:
            continue
        # Гучність тіла ноти — рівна (не понад 6 дБ): у male5 фа (арпеджіо, forte) перші 0,4 с на 12 дБ тихіші —
        # співак лише набирав звук; така нота звучала на 11 дБ тихіше за сусідні (key_check), а петля — гучніше.
        env = body(*audio(full, n), n['t0'], n['dur'])
        if env.max() - env.min() > 6:
            continue
        rank = singers.index(n['singer'])
        score = rank * 10 + off * 2 - min(n['dur'], 3.0) - (0.8 if kind == 'long_tones' else 0) + n['sd'] / 60 - (1.5 if tech in prefer else 0)
        if (ly, key) not in best or score < best[(ly, key)][0]:
            best[(ly, key)] = (score, n)
    rows = []
    for (ly, key), (score, n) in sorted(best.items()):
        x, sr = audio(full, n)
        kind, tech = technique(n['file'])
        pre = 0.08 if kind == 'long_tones' else 0.0
        a = max(0, int((n['t0'] - pre) * sr))
        b = min(len(x), int((n['t0'] + n['dur']) * sr))
        y = x[a:b].copy()
        fin = int((0.015 if pre == 0 else 0.005) * sr)
        y[:fin] *= np.linspace(0, 1, fin)
        # Рівень — за тілом ноти (−20 дБ), не за піком: пік вступу чи приголосної робив тіло одних нот тихішим за інші.
        level = float(np.median(body(x, sr, n['t0'], n['dur'])))
        y *= min(10 ** ((-20 - level) / 20), 0.89 / (np.max(np.abs(y)) + 1e-9))
        fn = f"{name}_{ly}_{key}.wav"
        sf.write(os.path.join(out, fn), y.astype(np.float32), sr, subtype='FLOAT')
        rows.append({'file': fn, 'layer': ly, 'key': key, 'cents': round((n['midi'] - key) * 100, 1), 'dur': round(len(y) / sr, 2),
                     'singer': n['singer'], 'src': n['file'], 'start': n['t0'], 'db': n['db']})
    json.dump(rows, open(os.path.join(out, 'voice.json'), 'w'), ensure_ascii=False, indent=0)
    lines = [f'// {name} — VocalSet (Wilkins et al. 2018, CC BY 4.0, zenodo.org/records/1442513); tools/sound/vocalset/voice.py']
    for ly, (vlo, vhi) in (('p', (1, split - 1)), ('f', (split, 127))):
        have = sorted(r['key'] for r in rows if r['layer'] == ly)
        if not have:
            other = 'f' if ly == 'p' else 'p'
            have = sorted(r['key'] for r in rows if r['layer'] == other)
            src_layer = other
        else:
            src_layer = ly
        lines.append(f'<group> lovel={vlo} hivel={vhi}')
        # Кожна клавіша діапазону — найближчий запис цього шару (не далі 3 півтонів; інакше — з іншого шару).
        other_keys = sorted(r['key'] for r in rows if r['layer'] != src_layer)
        plan = []
        for k in range(lo, hi + 1):
            near = min(have, key=lambda h: (abs(h - k), h))
            if abs(near - k) > 3 and other_keys:
                alt = min(other_keys, key=lambda h: (abs(h - k), h))
                if abs(alt - k) < abs(near - k):
                    plan.append((k, 'f' if src_layer == 'p' else 'p', alt))
                    continue
            plan.append((k, src_layer, near))
        i = 0
        while i < len(plan):
            j = i
            while j + 1 < len(plan) and plan[j + 1][1:] == plan[i][1:]:
                j += 1
            k0, l0, h = plan[i]
            r = next(r for r in rows if r['layer'] == l0 and r['key'] == h)
            klo = 0 if i == 0 else k0
            khi = 127 if j == len(plan) - 1 else plan[j][0]
            lines.append(f"<region> sample={r['file']} lokey={klo} hikey={khi} pitch_keycenter={h} tune={-round(r['cents'])}")
            i = j + 1
    open(os.path.join(out, name + '.sfz'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    for ly in ('p', 'f'):
        ks = sorted(r['key'] for r in rows if r['layer'] == ly)
        print(f"{name} {ly}: {len(ks)} нот {ks[0] if ks else '-'}–{ks[-1] if ks else '-'}; співаки {sorted({r['singer'] for r in rows if r['layer'] == ly})}")


if __name__ == '__main__':
    main()
