# -*- coding: utf-8 -*-
"""Найпростіше читання MIDI-файла (формат 0 і 1): ноти з часом у секундах за картою темпу. Без сторонніх бібліотек
   (у середовищі замірів немає pip). read_notes(шлях) → [{"t": с, "d": с, "p": клавіша, "v": сила, "ch": канал,
   "track": доріжка}], відсортовані за часом."""
import struct


def _vlq(b, i):
    v = 0
    while True:
        c = b[i]; i += 1
        v = (v << 7) | (c & 0x7F)
        if not c & 0x80:
            return v, i


def read_notes(path):
    b = open(path, 'rb').read()
    assert b[:4] == b'MThd', path
    hl = struct.unpack('>I', b[4:8])[0]
    fmt, ntr, div = struct.unpack('>HHH', b[8:14])
    i = 8 + hl
    events = []  # (тік, доріжка, дані)
    for tr in range(ntr):
        assert b[i:i + 4] == b'MTrk', path
        ln = struct.unpack('>I', b[i + 4:i + 8])[0]
        j, end, tick, status = i + 8, i + 8 + ln, 0, 0
        while j < end:
            dt, j = _vlq(b, j); tick += dt
            c = b[j]
            if c == 0xFF:
                typ = b[j + 1]; ln2, k = _vlq(b, j + 2)
                if typ == 0x51: events.append((tick, tr, ('tempo', int.from_bytes(b[k:k + 3], 'big'))))
                j = k + ln2; continue
            if c in (0xF0, 0xF7):
                ln2, k = _vlq(b, j + 1); j = k + ln2; continue
            if c & 0x80: status = c; j += 1
            hi, ch = status & 0xF0, status & 0x0F
            if hi in (0xC0, 0xD0):
                j += 1; continue
            d1, d2 = b[j], b[j + 1]; j += 2
            if hi == 0x90 and d2 > 0: events.append((tick, tr, ('on', ch, d1, d2)))
            elif hi == 0x80 or (hi == 0x90 and d2 == 0): events.append((tick, tr, ('off', ch, d1)))
        i = end
    events.sort(key=lambda e: (e[0], 0 if e[2][0] == 'tempo' else 1 if e[2][0] == 'off' else 2))
    # Карта темпу (SMPTE-поділ не трапляється в наших файлах — тоді вважаємо 120 уд./хв).
    ppq = div if div < 0x8000 else 480
    sec, last, us = 0.0, 0, 500000
    open_ = {}
    notes = []
    for tick, tr, e in events:
        sec += (tick - last) * us / 1e6 / ppq; last = tick
        if e[0] == 'tempo': us = e[1]; continue
        if e[0] == 'on':
            open_.setdefault((tr, e[1], e[2]), []).append((sec, e[3]))
        else:
            st = open_.get((tr, e[1], e[2]))
            if st:
                t0, v = st.pop(0)
                notes.append({'t': t0, 'd': max(0.01, sec - t0), 'p': e[2], 'v': v, 'ch': e[1], 'track': tr})
    notes.sort(key=lambda n: (n['t'], n['p']))
    return notes


if __name__ == '__main__':
    import sys, collections
    for f in sys.argv[1:]:
        n = read_notes(f)
        vs = collections.Counter(x['v'] for x in n)
        print(f.split('/')[-2:], len(n), 'нот; клавіші', min(x['p'] for x in n), '–', max(x['p'] for x in n),
              '; сили', dict(vs.most_common(5)), '; кінець %.1f с' % max(x['t'] + x['d'] for x in n),
              '; канали', sorted(set(x['ch'] for x in n)))
