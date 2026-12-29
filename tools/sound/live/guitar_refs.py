# -*- coding: utf-8 -*-
# Живі виконання гітаристів → перелік записів із нотами для guitar_units.py.
#   python -I guitar_refs.py guitarset <тека набору: ann/, mic/> <вихід refs.json>
# GuitarSet (Q. Xi, R. Bittner, J. Pauwels, X. Ye, J. P. Bello, ISMIR 2018; CC BY 4.0, doi:10.5281/zenodo.3371780): шестеро
# гітаристів, 360 уривків (акомпанемент і соло), акустична гітара з металевими струнами, мікрофон Neumann U-87. Ноти
# розмічено по кожній струні окремо (шестиканальний датчик) — звідси видно, коли струна звучить сама.
import glob, json, os, sys


def guitarset(src):
    out = []
    for f in sorted(glob.glob(os.path.join(src, 'ann', '*.jams'))):
        name = os.path.basename(f)[:-5]
        j = json.load(open(f))
        notes = []
        for a in j['annotations']:
            if a['namespace'] != 'note_midi':
                continue
            s = 6 - int(a['annotation_metadata']['data_source'])      # 0 — найнижча струна
            notes += [dict(t=round(n['time'], 4), d=round(n['duration'], 4), p=round(n['value'], 3), s=s) for n in a['data']]
        out.append(dict(name='gs-' + name, grp='gs' + name[:2], real=os.path.join(src, 'mic', name + '_mic.wav'), low=70, notes=sorted(notes, key=lambda n: n['t'])))
    return out


if __name__ == '__main__':
    R = {'guitarset': guitarset}[sys.argv[1]](os.path.abspath(sys.argv[2]))
    json.dump(R, open(sys.argv[3], 'w'))
    print(len(R), 'записів,', sum(len(r['notes']) for r in R), 'нот')
