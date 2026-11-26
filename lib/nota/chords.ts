/**
 * Аплікатури буквених акордів гітари (база chords-db, github.com/tombatossals/chords-db, MIT) — для схем у
 * редакторі (components/nota/chord-diagrams.tsx) і <frame> у MusicXML. Саму базу (232 КБ) вантажить той, хто кличе.
 */
/**
 * Аплікатура буквеного акорду з бази chords-db (github.com/tombatossals/chords-db, MIT): лади від
 * шостої струни (-1 — не грати), баре — лади, які накриває палець, baseFret — з якого ладу схема.
 */
export type ChordPosition = { frets: number[]; barres: number[]; baseFret: number }
export type ChordDb = { chords: Record<string, { key: string; suffix: string; positions: ChordPosition[] }[]> }

const KEYS: Record<string, string> = { "C#": "Csharp", Db: "Csharp", "D#": "Eb", "F#": "Fsharp", Gb: "Fsharp", "G#": "Ab", "A#": "Bb", Cb: "B", "E#": "F", Fb: "E", "B#": "C", H: "B", Hb: "Bb" }
const SUFFIX: Record<string, string> = { "": "major", maj: "major", M: "major", m: "minor", min: "minor", "-": "minor", "°": "dim", o: "dim", "°7": "dim7", o7: "dim7", "ø": "m7b5", "ø7": "m7b5", "+": "aug", "+7": "aug7", M7: "maj7", "Δ": "maj7", "Δ7": "maj7", "-7": "m7", min7: "m7", sus: "sus4", "7sus": "7sus4" }

/** «Am7», «F#m», «Bb/D», «H7» → позиція з бази або undefined, якщо такого акорду там немає. */
export function chordPosition(db: ChordDb, name: string): ChordPosition | undefined {
  const m = /^([A-H])([#b]?)(.*)$/.exec(name.trim())
  if (!m) return undefined
  const root = m[1] + m[2]
  const key = KEYS[root] ?? root
  const rest = m[3].replace(/\s+/g, "")
  const list = db.chords[key]
  if (!list) return undefined
  const find = (s: string) => list.find((c) => c.suffix === (SUFFIX[s] ?? s))?.positions[0]
  return find(rest) ?? find(rest.split("/")[0])
}

