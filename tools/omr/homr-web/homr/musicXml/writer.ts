// Ported from homr (https://github.com/liebharc/homr), homr/music_xml/writer.py, AGPL-3.0 with homr's exception.
// The model to MusicXML, in the order of the MusicXML 4.0 schema.
import { comment, Element, subElement } from '../xml.ts';
import type { NoteExtra } from '../transformer/vocabulary.ts';
import * as m from './model.ts';

function sub(
  parent: Element,
  tag: string,
  text: string | number | null = null,
  attrib: Record<string, string> = {},
): Element {
  const element = subElement(parent, tag, attrib);
  if (text !== null) element.text = String(text);
  return element;
}

export function writePart(part: m.Part): Element {
  const xml = new Element('part', { id: part.id });
  for (const [number, measure] of part.measures.entries()) {
    const writer = new MeasureWriter(sub(xml, 'measure', null, { number: String(measure.number) }));
    if (number === 0) writer.header = [part.divisions, part.hasTwoStaves];
    writer.write(measure);
  }
  return xml;
}

const order = (item: m.Item): [number, number] =>
  item instanceof m.Note ? [item.start, 1] : [(item as { time: number }).time, 0];

/** The notes of each voice and the other items, in the order to write them. */
function voicesOf(measure: m.Measure): m.Item[][] {
  const byVoice = new Map<number, m.Item[]>();
  for (const note of [...measure.notes()].sort((a, b) => a.voice - b.voice))
    byVoice.set(note.voice, [...(byVoice.get(note.voice) ?? []), note]);
  const voices = byVoice.size ? [...byVoice.values()] : [[]];
  const firstOnStaff = new Map<number, number>();
  for (const [index, voice] of voices.entries())
    for (const item of voice)
      if (item instanceof m.Note && !firstOnStaff.has(item.staff)) firstOnStaff.set(item.staff, index);
  for (const item of measure.items) {
    if (item instanceof m.Dynamics || item instanceof m.OctaveShift)
      voices[firstOnStaff.get(item.staff) ?? 0].push(item);
    else if (m.isAttribute(item) || item instanceof m.Metronome) voices[0].push(item);
  }
  // Stable: graces stay before their note, chord notes after their first note.
  for (const voice of voices)
    voice.sort((a, b) => {
      const [x, y] = [order(a), order(b)];
      return x[0] - y[0] || x[1] - y[1];
    });
  return voices;
}

/** Writes one voice after the other, with a backup to the start of the measure before each next one. */
class MeasureWriter {
  cursor = 0;
  /** Divisions and two staves, for the first attributes of the part. */
  header: [number, boolean] | null = null;

  constructor(private xml: Element) {}

  write(measure: m.Measure) {
    for (const item of measure.items)
      if (item instanceof m.NewSystem) sub(this.xml, 'print', null, { 'new-system': 'yes' });
    const barlines = measure.items.filter((i): i is m.Barline => i instanceof m.Barline);
    for (const barline of barlines.filter((b) => b.location === 'left')) writeBarline(this.xml, barline);
    for (const voice of voicesOf(measure)) {
      this.moveTo(0);
      // Attributes at the same time are one <attributes>.
      let group: m.Item[] = [];
      let groupKey: unknown = Symbol();
      for (const item of voice) {
        const key = m.isAttribute(item) ? `attributes ${item.time}` : item;
        if (group.length && key !== groupKey) {
          this.writeItems(group);
          group = [];
        }
        groupKey = key;
        group.push(item);
      }
      if (group.length) this.writeItems(group);
    }
    const right = barlines.filter((b) => b.location !== 'left');
    if (right.length) this.moveTo(Math.max(this.cursor, measure.end()));
    for (const barline of right) writeBarline(this.xml, barline);
  }

  private writeItems(items: m.Item[]) {
    const item = items[0];
    if (item instanceof m.Note) {
      if (!item.isChord) {
        this.moveTo(item.start);
        this.cursor = item.end;
      }
      writeNote(this.xml, item);
      return;
    }
    this.moveTo((item as { time: number }).time);
    if (item instanceof m.Dynamics) writeDynamics(this.xml, item);
    else if (item instanceof m.OctaveShift) writeOctaveShift(this.xml, item);
    else if (item instanceof m.Metronome) writeMetronome(this.xml, item);
    else {
      writeAttributes(this.xml, items as m.Attribute[], this.header);
      this.header = null;
    }
  }

  private moveTo(time: number) {
    if (time < this.cursor) sub(sub(this.xml, 'backup'), 'duration', this.cursor - time);
    else if (time > this.cursor) sub(sub(this.xml, 'forward'), 'duration', time - this.cursor);
    this.cursor = time;
  }
}

function writeNote(parent: Element, note: m.Note) {
  if (note.extra?.tempo) writeTempo(parent, note.extra.tempo);
  if (note.extra?.harmony) writeHarmony(parent, note.extra.harmony, note.staff);
  if (note.extra?.words) {
    const direction = sub(parent, 'direction', null, { placement: 'above' });
    sub(sub(direction, 'direction-type'), 'words', note.extra.words);
    sub(direction, 'staff', note.staff);
  }
  const x = note.extra?.x;
  const xml = sub(parent, 'note', null, x === undefined ? {} : { 'default-x': String(Math.round(x * 100) / 100) });
  if (note.isGrace) sub(xml, 'grace');
  if (note.isChord) sub(xml, 'chord');
  if (note.pitch === null) sub(xml, 'rest', null, note.isMeasureRest ? { measure: 'yes' } : {});
  else {
    const pitch = sub(xml, 'pitch');
    sub(pitch, 'step', note.pitch.step);
    if (note.pitch.alter !== null) sub(pitch, 'alter', note.pitch.alter);
    sub(pitch, 'octave', note.pitch.octave);
  }
  if (note.duration !== null) sub(xml, 'duration', note.duration);
  for (const tie of note.ties) sub(xml, 'tie', null, { type: tie });
  sub(xml, 'voice', note.voice);
  if (note.type !== null) sub(xml, 'type', note.type);
  for (let i = 0; i < note.dots; i++) sub(xml, 'dot');
  if (note.accidental !== null) sub(xml, 'accidental', note.accidental);
  if (note.timeModification !== null) {
    const timeModification = sub(xml, 'time-modification');
    sub(timeModification, 'actual-notes', note.timeModification[0]);
    sub(timeModification, 'normal-notes', note.timeModification[1]);
  }
  if (note.stem !== null) sub(xml, 'stem', note.stem);
  sub(xml, 'staff', note.staff);
  for (const [number, beam] of note.beams) sub(xml, 'beam', beam, { number: String(number) });
  writeNotations(xml, note);
  for (const lyric of note.extra?.lyrics ?? []) {
    const attributes: Record<string, string> = { number: String(lyric.verse) };
    if (lyric.above) attributes.placement = 'above';
    // Another voice's text of the same verse, printed as a second line.
    if (lyric.under) attributes.name = 'second';
    const lyricXml = sub(xml, 'lyric', null, attributes);
    sub(lyricXml, 'syllabic', lyric.syllabic);
    sub(lyricXml, 'text', lyric.text);
    if (lyric.extend) sub(lyricXml, 'extend');
  }
  if (note.imagePosition !== null) {
    const [x, y] = note.imagePosition;
    xml.append(comment(` imgpos: ${x}, ${y} `));
  }
}

/** Nota: a chord name such as F#m7/A. */
function writeHarmony(parent: Element, name: string, staff: number) {
  const match = /^([A-H])([#b]?)([^/]*)(?:\/([A-H])([#b]?))?$/.exec(name);
  if (!match) return;
  const [, root, sharp, kind, bass, bassSharp] = match;
  const alter = (s: string) => (s === '#' ? 1 : -1);
  const xml = sub(parent, 'harmony');
  const rootXml = sub(xml, 'root');
  sub(rootXml, 'root-step', root === 'H' ? 'B' : root);
  if (sharp) sub(rootXml, 'root-alter', alter(sharp));
  sub(xml, 'kind', CHORD_KINDS[kind] ?? 'other', { text: kind });
  if (bass) {
    const bassXml = sub(xml, 'bass');
    sub(bassXml, 'bass-step', bass === 'H' ? 'B' : bass);
    if (bassSharp) sub(bassXml, 'bass-alter', alter(bassSharp));
  }
  sub(xml, 'staff', staff);
}

const CHORD_KINDS: Record<string, string> = {
  '': 'major',
  m: 'minor',
  min: 'minor',
  '7': 'dominant',
  m7: 'minor-seventh',
  maj7: 'major-seventh',
  M7: 'major-seventh',
  '6': 'major-sixth',
  m6: 'minor-sixth',
  '9': 'dominant-ninth',
  m9: 'minor-ninth',
  dim: 'diminished',
  '°': 'diminished',
  dim7: 'diminished-seventh',
  aug: 'augmented',
  '+': 'augmented',
  sus4: 'suspended-fourth',
  sus: 'suspended-fourth',
  sus2: 'suspended-second',
  '5': 'power',
};

function writeNotations(noteXml: Element, note: m.Note) {
  const parts = [note.ties, note.slurs, note.tuplets, note.ornaments, note.articulations, note.direct];
  if (!parts.some((p) => p.length) && !note.hasTremolo) return;
  const xml = sub(noteXml, 'notations');
  for (const tie of note.ties) sub(xml, 'tied', null, { type: tie });
  for (const slur of note.slurs)
    sub(xml, 'slur', null, { type: slur.type, ...(slur.number ? { number: String(slur.number) } : {}) });
  for (const tuplet of note.tuplets) sub(xml, 'tuplet', null, { type: tuplet });
  if (note.ornaments.length || note.hasTremolo) {
    const ornaments = sub(xml, 'ornaments');
    for (const [tag, attrib, text] of note.ornaments) sub(ornaments, tag, text, attrib);
    if (note.hasTremolo) sub(ornaments, 'tremolo', 3, { type: 'single' });
  }
  if (note.articulations.length) {
    const articulations = sub(xml, 'articulations');
    for (const tag of note.articulations) sub(articulations, tag);
  }
  for (const tag of note.direct) sub(xml, tag);
}

function writeAttributes(parent: Element, items: m.Attribute[], header: [number, boolean] | null) {
  const xml = sub(parent, 'attributes');
  if (header !== null) sub(xml, 'divisions', header[0]);
  for (const key of items.filter((i): i is m.Key => i instanceof m.Key))
    sub(sub(xml, 'key', null, key.staff ? { number: String(key.staff) } : {}), 'fifths', key.fifths);
  for (const time of items.filter((i): i is m.Time => i instanceof m.Time)) {
    const timeXml = sub(xml, 'time');
    sub(timeXml, 'beats', time.beats);
    sub(timeXml, 'beat-type', time.beatType);
  }
  if (header?.[1]) {
    sub(xml, 'staves', 2);
    sub(xml, 'part-symbol', 'brace');
  }
  for (const clef of items.filter((i): i is m.Clef => i instanceof m.Clef)) {
    const clefXml = sub(xml, 'clef', null, { number: String(clef.staff) });
    sub(clefXml, 'sign', clef.sign);
    sub(clefXml, 'line', clef.line);
    if (clef.octaveChange !== 0) sub(clefXml, 'clef-octave-change', clef.octaveChange);
  }
  for (const rest of items.filter((i): i is m.MultipleRest => i instanceof m.MultipleRest))
    sub(sub(xml, 'measure-style'), 'multiple-rest', rest.measures);
  for (const repeat of items.filter((i): i is m.MeasureRepeat => i instanceof m.MeasureRepeat))
    sub(sub(xml, 'measure-style'), 'measure-repeat', repeat.measures, { type: repeat.measures ? 'start' : 'stop' });
}

function writeDynamics(parent: Element, dynamics: m.Dynamics) {
  const direction = sub(parent, 'direction', null, { placement: 'below' });
  const xml = sub(sub(direction, 'direction-type'), 'dynamics');
  for (const [tag, text] of dynamics.marks) sub(xml, tag, text);
  sub(direction, 'staff', dynamics.staff);
}

function writeOctaveShift(parent: Element, shift: m.OctaveShift) {
  const direction = sub(parent, 'direction', null, { placement: shift.placement });
  sub(sub(direction, 'direction-type'), 'octave-shift', null, {
    type: shift.type,
    size: '8',
    number: String(shift.staff),
  });
  sub(direction, 'staff', shift.staff);
}

function writeMetronome(parent: Element, metronome: m.Metronome) {
  const direction = sub(parent, 'direction');
  const xml = sub(sub(direction, 'direction-type'), 'metronome');
  sub(xml, 'beat-unit', 'quarter');
  sub(xml, 'per-minute', metronome.perMinute);
  sub(direction, 'sound', null, { tempo: String(metronome.tempo) });
}

/** Nota: a tempo mark for the whole system: words such as Allegro, beats per minute or both. */
function writeTempo(parent: Element, { text, bpm, beat = 'quarter' }: NonNullable<NoteExtra['tempo']>) {
  const direction = sub(parent, 'direction', null, { placement: 'above', system: 'only-top' });
  if (text) sub(sub(direction, 'direction-type'), 'words', text);
  if (!bpm) return;
  const xml = sub(sub(direction, 'direction-type'), 'metronome');
  sub(xml, 'beat-unit', beat.replace('.', ''));
  if (beat.endsWith('.')) sub(xml, 'beat-unit-dot');
  sub(xml, 'per-minute', bpm);
  const quarters = { quarter: 1, 'quarter.': 1.5, eighth: 0.5, half: 2 }[beat];
  sub(direction, 'sound', null, { tempo: String(bpm * quarters) });
}

/** At most one style, ending and repeat each: the last one set. */
function writeBarline(parent: Element, barline: m.Barline) {
  const xml = sub(parent, 'barline', null, { location: barline.location });
  const last = <T>(kind: new (...args: never[]) => T) =>
    barline.children.filter((c): c is T & typeof c => c instanceof kind).at(-1);
  const style = last(m.BarStyle);
  if (style) sub(xml, 'bar-style', style.style);
  const ending = last(m.Ending);
  if (ending) sub(xml, 'ending', null, { type: ending.type, number: String(ending.number) });
  const repeat = last(m.Repeat);
  if (repeat) sub(xml, 'repeat', null, { direction: repeat.direction });
}
