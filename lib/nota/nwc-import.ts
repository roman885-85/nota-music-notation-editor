/**
 * NoteWorthy Composer (.nwc, .nwctxt) → Nota.
 *
 * NoteWorthy — улюблений редактор регентів: більшість хорових партитур
 * наших церков (з російськими й українськими словами, часто в кодуванні
 * Windows-1251) набрані саме в ньому. Розуміємо обидва види файлів:
 * текстовий .nwctxt (і буфер обміну NWC) та двійковий .nwc версій 1.3–2.75
 * (2.7x усередині — той самий текст, стиснений zlib).
 *
 * Обидва розбори дають одну проміжну модель (нотоносці → об'єкти NWC), а
 * з неї вже складається Nota: висоти за ключем, ключовими й випадковими
 * знаками в такті, ноти й акорди, розщеплені акорди й шари (другий голос),
 * тріолі, форшлаги, ліги, слова по куплетах за правилами NWC, динаміка,
 * темп, повтори й вольти, зміни ключа, тональності й розміру.
 *
 * Розкладку двійкового формату звірено з відкритими програмами nwc2xml
 * (James Lee, GPL-2) і nwc-viewer (Joshua Koo, GPL-2); код тут написано
 * заново, запозичено лише опис полів.
 */

import { drumPos } from "./drums"
import { defaultSounds } from "./instruments"
import { navigationOf, type Navigation } from "./directions"
import { type Frac, frac, add, sub, mul, cmp, toNum, ZERO, durValue, parseDur, formatDur, formatPitch, fromDiatonic, keyTonic, midiOf, parsePitch, splitValue, STEPS } from "./music"
import type { Articulation, Clef, NotaDoc, NotaEvent, NotaMeasure, NotaPart, NoteEvent, RestEvent, StaffDef, StaffMeasure, Tempo, TupletEvent } from "./types"
import { NOTA_VERSION } from "./types"

// ── Проміжна модель ──────────────────────────────────────────────────────────

type NwcDur = {
  /** 1 — ціла … 64. */
  base: number
  dots: number
  /** Тріоль: 0 — ні, 1 — перша нота, 2 — середня, 3 — остання. */
  trip: number
  grace: boolean
  /** Ліга від цієї ноти до наступної. */
  slur: boolean
  art: Articulation[]
}

type NwcHead = {
  /** Місце на нотоносці: 0 — середня лінія, + вгору. */
  pos: number
  /** Знак: # b n x v (дубль-бемоль) або "". */
  acc: string
  tie: boolean
}

/** Половина акорду з одним штилем: без голівок — пауза. */
type NwcPart = { dur: NwcDur; heads: NwcHead[]; stem?: "up" | "down"; hidden?: boolean }

type ClefKind = "treble" | "bass" | "alto" | "tenor" | "perc"

type NwcObj =
  | { t: "clef"; clef: ClefKind; shift: number }
  | { t: "key"; alters: number[]; tonic?: string }
  | { t: "time"; sig: string }
  | { t: "tempo"; tempo: Tempo }
  | { t: "dyn"; style: string }
  | {
      t: "ev"
      a: NwcPart
      /** Друга половина розщепленого акорду (Dur2/Pos2) чи ноти при паузі (RestChord). */
      b?: NwcPart
      beam?: "first" | "mid" | "end"
      lyric?: "never" | "always"
      cresc?: boolean
      dim?: boolean
    }
  | { t: "bar"; style: string; rep: number; brk: boolean; hidden: boolean }
  | { t: "ending"; nums: number[] }
  | { t: "fermata" }
  | { t: "breath" }
  | { t: "text"; text: string }

type NwcStaff = {
  name: string
  label: string
  abbr: string
  group: string
  visible: boolean
  /** Шар із наступним нотоносцем: ноти обох на одному нотоносці. */
  layer: boolean
  /** Фігурна дужка з наступним (фортепіано). */
  brace: boolean
  endingBar: string
  patch?: number
  /** Транспонування звуку нотоносця в півтонах (NoteWorthy грає запис + Trans); у двійковому файлі не читаємо. */
  trans?: number
  lyrics: string[]
  lyricStart: number
  objs: NwcObj[]
}

type NwcSong = {
  title: string
  author: string
  lyricist: string
  copyright: string
  staves: NwcStaff[]
}

function newStaff(): NwcStaff {
  return { name: "", label: "", abbr: "", group: "", visible: true, layer: false, brace: false, endingBar: "", lyrics: [], lyricStart: 0, objs: [] }
}

// ── Кодування ────────────────────────────────────────────────────────────────

/**
 * Текст NWC: UTF-8 (новіші файли) або однобайтове кодування Windows. Для
 * наших файлів це Windows-1251; західні (Windows-1252) впізнаємо за тим, що
 * літери з верхньої половини стоять поодинці між латинськими.
 */
export function decodeNwcBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder(guessAnsi(bytes)).decode(bytes)
  }
}

function guessAnsi(bytes: Uint8Array): string {
  let cyr = 0
  let lat = 0
  const isLatin = (b: number | undefined) => b !== undefined && ((b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a))
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]
    if (b < 0xc0) continue
    if (bytes[i + 1] >= 0xc0 || bytes[i - 1] >= 0xc0) cyr++
    else if (isLatin(bytes[i - 1]) || isLatin(bytes[i + 1])) lat++
  }
  return lat > cyr * 2 ? "windows-1252" : "windows-1251"
}

// ── Текстовий формат (.nwctxt) ───────────────────────────────────────────────

const DUR_BASE: Record<string, number> = { Whole: 1, Half: 2, "4th": 4, "8th": 8, "16th": 16, "32nd": 32, "32th": 32, "64th": 64 }

/** Рядок "|Note|Dur:4th|Pos:-2" → тип і поля; лапки й екранування — як у NWC. */
function splitLine(line: string): { type: string; f: Record<string, string> } | null {
  if (!line.startsWith("|")) return null
  const cells: string[] = []
  let cur = ""
  let quoted = false
  for (let i = 1; i < line.length; i++) {
    const c = line[i]
    if (c === "\\" && i + 1 < line.length) {
      cur += c + line[++i]
      continue
    }
    if (c === '"') quoted = !quoted
    if (c === "|" && !quoted) {
      cells.push(cur)
      cur = ""
      continue
    }
    cur += c
  }
  cells.push(cur)
  const f: Record<string, string> = {}
  for (const cell of cells.slice(1)) {
    const k = cell.indexOf(":")
    if (k < 0) f[cell] = ""
    else f[cell.slice(0, k)] = unquote(cell.slice(k + 1))
  }
  return { type: cells[0], f }
}

function unquote(v: string): string {
  const t = v.trim()
  if (!t.startsWith('"')) return t
  const body = t.endsWith('"') && t.length > 1 ? t.slice(1, -1) : t.slice(1)
  return body.replace(/\\(.)/g, (_, c: string) => (c === "n" ? "\n" : c === "r" ? "\r" : c === "t" ? "\t" : c))
}

function parseDurText(text: string): NwcDur {
  const d: NwcDur = { base: 4, dots: 0, trip: 0, grace: false, slur: false, art: [] }
  for (const tok of (text ?? "").split(",").map((s) => s.trim())) {
    if (tok in DUR_BASE) d.base = DUR_BASE[tok]
    else if (tok === "Dotted") d.dots = 1
    else if (tok === "DblDotted") d.dots = 2
    else if (tok === "Triplet=First") d.trip = 1
    else if (tok === "Triplet") d.trip = 2
    else if (tok === "Triplet=End") d.trip = 3
    else if (tok === "Grace") d.grace = true
    else if (tok === "Slur") d.slur = true
    else if (tok === "Staccato") d.art.push("staccato")
    else if (tok === "Staccatissimo") d.art.push("staccatissimo")
    else if (tok === "Tenuto") d.art.push("tenuto")
    else if (tok === "Accent") d.art.push("accent")
    else if (tok === "Marcato") d.art.push("marcato")
  }
  return d
}

function parsePosText(text: string): NwcHead[] {
  const out: NwcHead[] = []
  for (const p of (text ?? "").split(",")) {
    const m = /^([#bnxv]?)(-?\d+)[a-zA-Z]?(\^?)/.exec(p.trim())
    if (m) out.push({ pos: Number(m[2]), acc: m[1], tie: m[3] === "^" })
  }
  return out
}

function parseOpts(text: string | undefined): Record<string, string> {
  const o: Record<string, string> = {}
  for (const tok of (text ?? "").split(",")) {
    const [k, v] = tok.split("=")
    if (k.trim()) o[k.trim()] = (v ?? "").trim()
  }
  return o
}

const CLEF_TEXT: Record<string, ClefKind> = { Treble: "treble", Bass: "bass", Alto: "alto", Tenor: "tenor", Percussion: "perc" }
const TEMPO_BASE: Record<string, string> = {
  Eighth: "8",
  "Eighth Dotted": "8.",
  Quarter: "4",
  "Quarter Dotted": "4.",
  Half: "2",
  "Half Dotted": "2.",
}
const FLOW_TEXT: Record<string, string> = {
  Coda: "Coda",
  Segno: "Segno",
  Fine: "Fine",
  ToCoda: "To Coda",
  DaCapo: "D.C.",
  DCalCoda: "D.C. al Coda",
  DCalFine: "D.C. al Fine",
  DalSegno: "D.S.",
  DSalCoda: "D.S. al Coda",
  DSalFine: "D.S. al Fine",
}
const TEMPVAR_TEXT: Record<string, string> = {
  Accelerando: "accel.",
  Allargando: "allarg.",
  Rallentando: "rall.",
  Ritardando: "rit.",
  Ritenuto: "riten.",
  Rubato: "rubato",
  Stringendo: "string.",
}

function keyAltersOf(sig: string): number[] {
  const alters = [0, 0, 0, 0, 0, 0, 0]
  for (const tok of (sig ?? "").split(",")) {
    const m = /^([A-G])([#b])$/.exec(tok.trim())
    if (m) alters[STEPS.indexOf(m[1] as (typeof STEPS)[number])] = m[2] === "#" ? 1 : -1
  }
  return alters
}

function timeOf(sig: string): string {
  if (sig === "Common") return "C"
  if (sig === "AllaBreve") return "C|"
  return /^\d+\/\d+$/.test(sig) ? sig : "4/4"
}

function endingBarOf(text: string): string {
  return text.replace(/\s+/g, "")
}

/** Об'єкт нотоносця з текстового рядка; невідоме — null. */
function textObj(type: string, f: Record<string, string>): NwcObj | null {
  const hidden = f.Visibility === "Never"
  switch (type) {
    case "Clef": {
      const shift = f.OctaveShift === "Octave Down" ? -1 : f.OctaveShift === "Octave Up" ? 1 : 0
      return { t: "clef", clef: CLEF_TEXT[f.Type] ?? "treble", shift }
    }
    case "Key":
      return { t: "key", alters: keyAltersOf(f.Signature), tonic: f.Tonic }
    case "TimeSig":
      return { t: "time", sig: timeOf(f.Signature ?? "") }
    case "Tempo": {
      const tempo: Tempo = { bpm: Number(f.Tempo) || undefined, beat: TEMPO_BASE[f.Base ?? "Quarter"] ?? "4" }
      if (f.Text) tempo.text = f.Text
      return { t: "tempo", tempo }
    }
    case "Dynamic":
      return f.Style ? { t: "dyn", style: f.Style } : null
    case "DynamicVariance": {
      const s = f.Style ?? ""
      if (s === "Sforzando") return { t: "dyn", style: "sf" }
      if (s === "Rinforzando") return { t: "dyn", style: "rf" }
      const text = s === "Crescendo" ? "cresc." : s === "Decrescendo" ? "decresc." : s === "Diminuendo" ? "dim." : ""
      return text ? { t: "text", text } : null
    }
    case "TempoVariance": {
      const s = f.Style ?? ""
      if (s === "Fermata") return { t: "fermata" }
      if (s === "Breath Mark" || s === "Caesura") return { t: "breath" }
      return TEMPVAR_TEXT[s] ? { t: "text", text: TEMPVAR_TEXT[s] } : null
    }
    case "PerformanceStyle":
      return f.Style ? { t: "text", text: f.Style } : null
    case "Flow":
      return FLOW_TEXT[f.Style] ? { t: "text", text: FLOW_TEXT[f.Style] } : null
    case "Text":
      return f.Text?.trim() ? { t: "text", text: f.Text.trim() } : null
    case "Ending": {
      const nums = (f.Endings ?? "")
        .split(",")
        .map(Number)
        .filter((n) => n > 0)
      return { t: "ending", nums: nums.length ? nums : [1] }
    }
    case "Bar":
      return { t: "bar", style: f.Style ?? "Single", rep: Number(f.Repeat) || 2, brk: f.SysBreak === "Y", hidden }
    case "Note":
    case "Chord":
    case "Rest":
    case "RestChord": {
      const o = parseOpts(f.Opts)
      const stem = o.Stem === "Up" ? "up" : o.Stem === "Down" ? "down" : undefined
      const isRest = type === "Rest" || type === "RestChord"
      const a: NwcPart = { dur: parseDurText(f.Dur), heads: isRest ? [] : parsePosText(f.Pos) }
      if (hidden) a.hidden = true
      let b: NwcPart | undefined
      if (f.Dur2 && f.Pos2) b = { dur: parseDurText(f.Dur2), heads: parsePosText(f.Pos2) }
      // Штиль у Opts — для першої половини (у RestChord — для паузи); друга — з протилежним.
      a.stem = stem
      if (b) b.stem = stem === "down" ? "up" : "down"
      if (!isRest && !a.heads.length) return null
      return {
        t: "ev",
        a,
        b,
        beam: o.Beam === "First" ? "first" : o.Beam === "End" ? "end" : "Beam" in o ? "mid" : undefined,
        lyric: o.Lyric === "Never" ? "never" : o.Lyric === "Always" ? "always" : undefined,
        cresc: "Crescendo" in o,
        dim: "Diminuendo" in o || "Decrescendo" in o,
      }
    }
  }
  return null
}

function parseNwcText(text: string): NwcSong {
  const song: NwcSong = { title: "", author: "", lyricist: "", copyright: "", staves: [] }
  let staff: NwcStaff | null = null
  const cur = () => {
    if (!staff) {
      staff = newStaff()
      song.staves.push(staff)
    }
    return staff
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (line.startsWith("!NoteWorthyComposer-End") || line.startsWith("!NoteWorthyComposerClip-End")) break
    const row = splitLine(line)
    if (!row) continue
    const { type, f } = row
    if (type === "SongInfo") {
      song.title = f.Title ?? ""
      song.author = f.Author ?? ""
      song.lyricist = f.Lyricist ?? ""
      song.copyright = [f.Copyright1, f.Copyright2].filter(Boolean).join(" ")
    } else if (type === "AddStaff") {
      staff = newStaff()
      staff.name = f.Name ?? ""
      staff.label = f.Label ?? ""
      staff.abbr = f.LabelAbbr ?? ""
      staff.group = f.Group ?? ""
      song.staves.push(staff)
    } else if (type === "StaffProperties") {
      const s = cur()
      if (f.EndingBar) s.endingBar = endingBarOf(f.EndingBar)
      if (f.Visible) s.visible = f.Visible !== "N"
      if (f.Layer === "Y") s.layer = true
      if (f.Style === "Upper Grand Staff") s.brace = true
      if (f.WithNextStaff) {
        const w = f.WithNextStaff.split(",")
        if (w.includes("Layer")) s.layer = true
        if (w.includes("Brace")) s.brace = true
      }
    } else if (type === "StaffInstrument") {
      if (f.Patch !== undefined && f.Patch !== "") cur().patch = Number(f.Patch)
      if (f.Trans !== undefined && f.Trans !== "" && Number.isFinite(Number(f.Trans))) cur().trans = Number(f.Trans)
    } else if (type === "Lyrics") {
      if (f.StartBar) cur().lyricStart = Number(f.StartBar) || 0
    } else if (/^Lyric\d+$/.test(type)) {
      const n = Number(type.slice(5))
      cur().lyrics[n - 1] = f.Text ?? ""
    } else {
      const obj = textObj(type, f)
      if (obj) cur().objs.push(obj)
    }
  }
  return song
}

// ── Двійковий формат (.nwc 1.3–2.05) ─────────────────────────────────────────

class Reader {
  pos = 0
  view: DataView
  constructor(public buf: Uint8Array) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  }
  need(n: number) {
    if (this.pos + n > this.buf.length) throw new Error("кінець файлу")
  }
  u8() {
    this.need(1)
    return this.buf[this.pos++]
  }
  i8() {
    this.need(1)
    return this.view.getInt8(this.pos++)
  }
  u16() {
    this.need(2)
    const v = this.view.getUint16(this.pos, true)
    this.pos += 2
    return v
  }
  i16() {
    this.need(2)
    const v = this.view.getInt16(this.pos, true)
    this.pos += 2
    return v
  }
  bytes(n: number) {
    this.need(n)
    const b = this.buf.subarray(this.pos, this.pos + n)
    this.pos += n
    return b
  }
  skip(n: number) {
    this.need(n)
    this.pos += n
  }
  /** Рядок до нуля (сирі байти). */
  zbytes(): Uint8Array {
    const start = this.pos
    while (this.pos < this.buf.length && this.buf[this.pos] !== 0) this.pos++
    const b = this.buf.subarray(start, this.pos)
    if (this.pos >= this.buf.length) throw new Error("кінець файлу")
    this.pos++
    return b
  }
  str(): string {
    return decodeNwcBytes(this.zbytes())
  }
  /** Рядок до пробілу чи нуля (поля сторінки). */
  word(): string {
    const start = this.pos
    while (this.pos < this.buf.length && this.buf[this.pos] > 32) this.pos++
    const s = decodeNwcBytes(this.buf.subarray(start, this.pos))
    this.pos++
    return s
  }
}

const V130 = 0x011e
const V150 = 0x0132
const V155 = 0x0137
const V170 = 0x0146
const V175 = 0x014b
const V200 = 0x0200
const V205 = 0x0205

function versionText(v: number): string {
  return `${v >> 8}.${String(v & 0xff).padStart(2, "0")}`
}

const ACC_BIN = ["#", "b", "n", "x", "v", ""]
const CLEF_BIN: ClefKind[] = ["treble", "bass", "alto", "tenor", "perc"]
const DYN_BIN = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"]
const TEMPO_BASE_BIN = ["8", "8.", "4", "4.", "2", "2."]
const TEMPVAR_BIN = ["breath", "breath", "fermata", "accel.", "allarg.", "rall.", "rit.", "riten.", "rubato", "string."]
const DYNVAR_BIN = ["cresc.", "decresc.", "dim.", "rf", "sf"]
const PERFORM_BIN = [
  "Ad Libitum",
  "Animato",
  "Cantabile",
  "Con brio",
  "Dolce",
  "Espressivo",
  "Grazioso",
  "Legato",
  "Maestoso",
  "Marcato",
  "Meno mosso",
  "Poco a poco",
  "Più mosso",
  "Semplice",
  "Simile",
  "Solo",
  "Sostenuto",
  "Sotto Voce",
  "Staccato",
  "Subito",
  "Tenuto",
  "Tutti",
  "Volta Subito",
]
const FLOW_BIN = ["Coda", "Segno", "Fine", "To Coda", "D.C.", "D.C. al Coda", "D.C. al Fine", "D.S.", "D.S. al Coda", "D.S. al Fine"]
const BAR_BIN = ["Single", "Double", "SectionOpen", "SectionClose", "LocalRepeatOpen", "LocalRepeatClose", "MasterRepeatOpen", "MasterRepeatClose"]
const ENDING_BAR_BIN = ["SectionClose", "MasterRepeatClose", "Single", "Double", "Open(hidden)"]

/** Нота двійкового формату: тривалість, голівка й позначки (ті самі біти й у голові акорду). */
type BinNote = { dur: NwcDur; head: NwcHead; stem?: "up" | "down"; beam?: "first" | "mid" | "end"; lyric?: "never" | "always"; cresc: boolean; dim: boolean; hidden: boolean }

function binDur(durByte: number, d2: Uint8Array, a1: Uint8Array): NwcDur {
  const art: Articulation[] = []
  if (a1[0] & 0x02) art.push("staccato")
  if (a1[0] & 0x20) art.push("accent")
  if (a1[1] & 0x04) art.push("tenuto")
  if (a1[1] & 0x08) art.push("marcato")
  const slur = a1[1] & 0x03
  return {
    base: 1 << Math.min(6, durByte & 0x0f),
    dots: a1[0] & 0x01 ? 2 : a1[0] & 0x04 ? 1 : 0,
    trip: (d2[1] & 0x0c) >> 2,
    grace: !!(a1[1] & 0x20),
    slur: slur === 1 || slur === 3,
    art,
  }
}

function readBinNote(r: Reader, ver: number, vis: number): BinNote {
  const durByte = r.u8()
  const d2 = r.bytes(3)
  const a1 = r.bytes(2)
  const pos = r.i8()
  const a2 = r.bytes(1)
  if (ver <= V170) r.skip(2)
  if (ver >= V200 && a2[0] & 0x40) r.skip(1)
  const beam = d2[1] & 0x03
  const lyric = ((d2[1] >> 7) & 1) | ((d2[2] & 1) << 1)
  return {
    dur: binDur(durByte, d2, a1),
    head: { pos: -pos, acc: ACC_BIN[a2[0] & 0x07] ?? "", tie: !!(a1[0] & 0x10) },
    stem: stemBits(d2[1]),
    beam: beam === 1 ? "first" : beam === 2 ? "mid" : beam === 3 ? "end" : undefined,
    lyric: lyric === 1 ? "always" : lyric === 2 ? "never" : undefined,
    cresc: !!(d2[2] & 0x04),
    dim: !!(d2[2] & 0x08),
    hidden: vis === 5,
  }
}

type BinRest = { dur: NwcDur; hidden: boolean; stem?: "up" | "down" }

function stemBits(b: number): "up" | "down" | undefined {
  const v = (b & 0x30) >> 4
  return v === 1 ? "up" : v === 2 ? "down" : undefined
}

function readBinRest(r: Reader, ver: number, vis: number): BinRest {
  const durByte = r.u8()
  const d2 = r.bytes(5)
  if (ver > V150) r.skip(2)
  const dur = binDur(durByte, d2, new Uint8Array([d2[3], 0]))
  dur.art = []
  return { dur, hidden: vis === 5, stem: stemBits(d2[1]) }
}

function sameDur(a: NwcDur, b: NwcDur): boolean {
  return a.base === b.base && a.dots === b.dots && !!a.trip === !!b.trip && a.grace === b.grace
}

/** Один об'єкт нотоносця; дочірні ноти акордів читаються разом із ним. */
function readBinObj(r: Reader, ver: number): NwcObj | null | undefined {
  const type = r.i16()
  let vis = 0
  if (ver >= V170) {
    vis = r.u8()
    if (ver < V200 && vis === 3) vis = 5
  }
  switch (type) {
    case 0: {
      const c = r.i16()
      const shift = r.i16()
      return { t: "clef", clef: CLEF_BIN[c & 7] ?? "treble", shift: shift === 1 ? 1 : shift === 2 ? -1 : 0 }
    }
    case 1: {
      const flat = r.u8()
      r.skip(1)
      const sharp = r.u8()
      r.skip(ver >= V205 ? 9 : 7)
      const alters = [0, 0, 0, 0, 0, 0, 0]
      // біти: A B C D E F G
      for (let i = 0; i < 7; i++) {
        const step = (i + 5) % 7
        if (sharp & (1 << i)) alters[step] = 1
        else if (flat & (1 << i)) alters[step] = -1
      }
      return { t: "key", alters }
    }
    case 2: {
      const style = r.u8()
      const rep = r.u8()
      return { t: "bar", style: BAR_BIN[style & 0x7f] ?? "Single", rep: rep >= 2 ? rep : 2, brk: !!(style & 0x80), hidden: vis === 5 }
    }
    case 3: {
      const bits = r.u8()
      r.skip(1)
      // 2.05 інколи дописує ще 3 байти (номер тоді буває не в першому байті) — пізнаємо за наступним об'єктом.
      let extra = false
      if (ver >= V205 && !looksLikeObj(r.buf, r.pos) && looksLikeObj(r.buf, r.pos + 3)) {
        r.skip(3)
        extra = true
      }
      const nums: number[] = []
      for (let i = 0; i < 7; i++) if (bits & (1 << i)) nums.push(i + 1)
      // Без номера — наступна вольта (визначить складання).
      return { t: "ending", nums: nums.length || extra ? nums : [1] }
    }
    case 4:
      if (ver < V170) r.skip(6)
      else if (ver < V200) r.skip(8)
      else {
        r.skip(8)
        r.zbytes()
        r.skip(9)
      }
      return null
    case 5: {
      const beats = r.i16()
      const unit = 1 << r.i16()
      const style = r.i16()
      return { t: "time", sig: style === 1 ? "C" : style === 2 ? "C|" : `${beats}/${unit}` }
    }
    case 6: {
      r.skip(2)
      const bpm = r.u16()
      const base = r.u8()
      if (ver < V170) r.skip(2)
      const text = r.str()
      const beat = TEMPO_BASE_BIN[base] ?? "4"
      // До 2.0 темп записано в четвертях, хоч би що було одиницею.
      const perBeat = ver < V200 ? Math.round((bpm / 4) / toNum(durValue(parseDur(beat)!))) : bpm
      const tempo: Tempo = { bpm: perBeat || undefined, beat }
      if (text.trim()) tempo.text = text.trim()
      return { t: "tempo", tempo }
    }
    case 7: {
      let style: number
      if (ver >= V170) {
        r.skip(2)
        style = r.u8()
      } else {
        style = r.u8() & 0x07
        r.skip(1)
      }
      r.skip(4)
      return { t: "dyn", style: DYN_BIN[style & 0x07] }
    }
    case 8: {
      const n = readBinNote(r, ver, vis)
      const a: NwcPart = { dur: n.dur, heads: [n.head], stem: n.stem }
      return { t: "ev", a, beam: n.beam, lyric: n.lyric, cresc: n.cresc, dim: n.dim }
    }
    case 9: {
      const rest = readBinRest(r, ver, vis)
      return { t: "ev", a: { dur: rest.dur, heads: [], hidden: rest.hidden || undefined } }
    }
    case 10: {
      const len = ver <= V170 ? 12 : 8
      const d1 = r.bytes(len)
      if (ver >= V200 && d1[7] & 0x40) r.skip(1)
      const count = r.i16()
      const parentDur = binDur(d1[0], d1.subarray(1, 4), d1.subarray(4, 6))
      const notes = readBinChildren(r, ver, count)
      if (!notes.length) return null
      // Розщеплений акорд: голови зі штилями в різні боки (чи з іншою тривалістю) — друга половина.
      const split = notes.some((n) => n.stem === "up") && notes.some((n) => n.stem === "down")
      const parentStem = stemBits(d1[2]) ?? "up"
      const inMain = (n: BinNote) => (split ? n.stem === parentStem : sameDur(n.dur, parentDur))
      const main = notes.filter(inMain)
      const other = notes.filter((n) => !inMain(n))
      const primary = main.length ? main : other
      const second = main.length ? other : []
      const first = primary[0]
      // Штилі голів акорду NWC зберігає вже обчислені — потрібні лише для розщепленого акорду.
      const a: NwcPart = { dur: { ...first.dur, slur: primary.some((n) => n.dur.slur) }, heads: primary.map((n) => n.head), stem: stemBits(d1[2]) }
      let b: NwcPart | undefined
      if (second.length) {
        a.stem = first.stem
        b = { dur: second[0].dur, heads: second.map((n) => n.head), stem: second[0].stem ?? (a.stem === "down" ? "up" : "down") }
      }
      return { t: "ev", a, b, beam: first.beam, lyric: first.lyric, cresc: first.cresc, dim: first.dim }
    }
    case 18: {
      const rest = readBinRest(r, ver, vis)
      const count = r.i16()
      const notes = readBinChildren(r, ver, count)
      const a: NwcPart = { dur: rest.dur, heads: [], hidden: rest.hidden || undefined, stem: rest.stem }
      if (!notes.length) return { t: "ev", a }
      const b: NwcPart = { dur: notes[0].dur, heads: notes.map((n) => n.head), stem: notes[0].stem }
      return { t: "ev", a, b, beam: notes[0].beam, lyric: notes[0].lyric }
    }
    case 11:
      if (ver >= V170) r.skip(3)
      else if (ver <= V155) r.skip(4)
      else r.skip(2)
      return null
    case 12: {
      if (ver >= V170) r.skip(2)
      const style = r.i16()
      return FLOW_BIN[style] ? { t: "text", text: FLOW_BIN[style] } : null
    }
    case 13:
      r.skip(2)
      r.skip(ver <= V155 ? 30 : 32)
      return null
    case 14: {
      let style: number
      if (ver >= V170) {
        r.skip(2)
        style = r.u8()
        r.skip(1)
      } else {
        style = r.u8() & 0x0f
        r.skip(3)
      }
      if (ver < V200 && style >= 1) style++
      const s = TEMPVAR_BIN[style]
      if (s === "fermata") return { t: "fermata" }
      if (s === "breath") return { t: "breath" }
      return s ? { t: "text", text: s } : null
    }
    case 15: {
      let style: number
      if (ver >= V170) {
        r.skip(2)
        style = r.u8()
      } else {
        r.skip(1)
        style = r.u8()
      }
      const s = DYNVAR_BIN[style]
      if (s === "rf" || s === "sf") return { t: "dyn", style: s }
      return s ? { t: "text", text: s } : null
    }
    case 16: {
      let style: number
      if (ver >= V170) {
        r.skip(2)
        style = r.u8()
      } else {
        style = r.u8()
        r.skip(1)
      }
      return PERFORM_BIN[style] ? { t: "text", text: PERFORM_BIN[style] } : null
    }
    case 17: {
      r.skip(ver >= V170 ? 3 : 2)
      const text = r.str().trim()
      return text ? { t: "text", text } : null
    }
    case 20: // розсувка
      r.skip(4)
      return null
  }
  // Невідомий тип — далі читати нотоносець не можна.
  return undefined
}

/** Ноти всередині акорду (з власним заголовком типу; буває й вкладений акорд). */
function readBinChildren(r: Reader, ver: number, count: number, depth = 0): BinNote[] {
  const out: BinNote[] = []
  for (let i = 0; i < count; i++) {
    const type = r.i16()
    let vis = 0
    if (ver >= V170) vis = r.u8()
    if (type === 8) out.push(readBinNote(r, ver, vis))
    else if (type === 9) readBinRest(r, ver, vis)
    else if (type === 10 && depth < 2) {
      r.skip(ver <= V170 ? 12 : 8)
      if (ver >= V200 && r.buf[r.pos - 1] & 0x40) r.skip(1)
      out.push(...readBinChildren(r, ver, r.i16(), depth + 1))
    } else throw new Error(`незрозумілий об'єкт акорду ${type}`)
  }
  return out
}

const NWC_MAGIC = "[NoteWorthy ArtWare]"

function parseNwcBinary(data: Uint8Array): NwcSong | { text: string } {
  const r = new Reader(data)
  const head = String.fromCharCode(...Array.from(data.subarray(0, NWC_MAGIC.length)))
  if (head !== NWC_MAGIC) throw new Error("Це не файл NoteWorthy Composer")
  // "[NoteWorthy ArtWare]\0\0\0[NoteWorthy Composer]\0", тоді версія (молодший байт — перший).
  r.pos = NWC_MAGIC.length + 3
  r.zbytes()
  const ver = r.u16()
  // Новіші за 2.05 (2.7x): усередині — звичайний .nwctxt.
  if (ver > V205) {
    const at = findBytes(data, "!NoteWorthyComposer", r.pos)
    if (at < 0) throw unsupported(versionText(ver))
    return { text: decodeNwcBytes(data.subarray(at)) }
  }
  if (ver < V130) throw unsupported(versionText(ver))
  try {
    return readBinSong(r, ver)
  } catch (err) {
    // Розбір зійшов з колії — отже, цей різновид формату нам ще невідомий.
    if (err instanceof NwcVersionError) throw err
    throw unsupported(versionText(ver))
  }
}

class NwcVersionError extends Error {}

function unsupported(ver: string): Error {
  return new NwcVersionError(`Цю версію файлу NoteWorthy (${ver}) ще не підтримано — збережіть у NoteWorthy як .nwctxt або MusicXML`)
}

function findBytes(data: Uint8Array, text: string, from = 0): number {
  const first = text.charCodeAt(0)
  outer: for (let i = from; i <= data.length - text.length; i++) {
    if (data[i] !== first) continue
    for (let k = 1; k < text.length; k++) if (data[i + k] !== text.charCodeAt(k)) continue outer
    return i
  }
  return -1
}

function readBinSong(r: Reader, ver: number): NwcSong {
  r.skip(4)
  r.zbytes() // користувач
  r.zbytes()
  r.skip(10)
  const song: NwcSong = { title: "", author: "", lyricist: "", copyright: "", staves: [] }
  song.title = r.str()
  song.author = r.str()
  if (ver >= V200) song.lyricist = r.str()
  song.copyright = [r.str(), r.str()].filter(Boolean).join(" ")
  r.str() // коментар
  r.skip(11)
  if (ver >= V130) for (let i = 0; i < 4; i++) r.word()
  r.skip(3)
  if (ver > V130) r.skip(33)
  // Далі: [шрифт нот], висота нотоносця, 10–12 шрифтів, титул, підписи, № сторінки, [байт], [13 байтів у 2.05],
  // кількість нотоносців. Необов'язкові поля в 2.0x бувають і не бувають — беремо варіант, де все сходиться.
  const fonts = ver > V130 ? (ver <= V170 ? 10 : 12) : 0
  let found: { at: number; count: number } | null = null
  for (const face of ver >= V200 ? [ver > V200, ver === V200] : [false]) {
    for (const extraFonts of ver === V170 ? [0, 2] : [0]) {
      for (const extra of ver >= V200 ? [ver > V200 ? 1 : 0, ver > V200 ? 0 : 1] : [0]) {
        found ??= probeHeader(r.buf, r.pos, face, fonts + extraFonts, extra + (ver >= V205 ? 13 : 0))
      }
    }
  }
  if (!found) throw new Error("заголовок")
  r.pos = found.at + 2
  const count = found.count
  for (let i = 0; i < count; i++) {
    song.staves.push(readBinStaff(r, ver))
  }
  return song
}

/** Перевірити варіант заголовка: шрифти з друкованими назвами, розумна кількість нотоносців і назва першого. */
function probeHeader(buf: Uint8Array, pos: number, face: boolean, fonts: number, extra: number): { at: number; count: number } | null {
  const zstr = (): boolean => {
    const start = pos
    while (pos < buf.length && buf[pos] !== 0) {
      if (buf[pos] < 0x20) return false
      pos++
    }
    pos++
    return pos - start <= 64 && pos <= buf.length
  }
  if (face && !zstr()) return null
  pos += 2
  for (let i = 0; i < fonts; i++) {
    const start = pos
    if (!zstr() || pos - start < 2) return null
    pos += 4
  }
  pos += 4 + extra
  if (pos + 2 > buf.length) return null
  const count = buf[pos] | (buf[pos + 1] << 8)
  if (count < 1 || count > 256) return null
  const at = pos
  pos += 2
  return zstr() ? { at, count } : null
}

function readBinStaff(r: Reader, ver: number): NwcStaff {
  const s = newStaff()
  s.name = r.str()
  if (ver >= V200) {
    s.label = r.str()
    if (ver >= V205) s.abbr = r.str()
    r.zbytes() // назва інструмента
  }
  s.group = r.str()
  // 2.05 інколи має зайвий байт перед звуковими полями — звіряємося з гучностями динаміки (8 байтів за зростанням).
  if (ver >= V205 && !isVelocities(r.buf, r.pos + 13) && isVelocities(r.buf, r.pos + 14)) r.skip(1)
  s.endingBar = ENDING_BAR_BIN[r.u8() & 7] ?? ""
  r.skip(10) // звук: вимкнено, канал, пристрій, банк…
  // Інструмент збережено з одиниці; 0 — не вибрано.
  const patch = r.u8()
  if (patch > 0) s.patch = patch - 1
  if (ver >= V155) r.skip(1)
  if (ver >= V200) r.skip(8)
  const style = r.u16()
  r.skip(4)
  if (ver >= V175) r.skip(1)
  const withNext = r.u16()
  if (ver >= V150) r.skip(2)
  r.skip(4)
  if (ver <= V155) r.skip(2)
  else r.skip(3)
  let lyricCount = r.u16()
  if (lyricCount === 0xcdcd) lyricCount = 0
  if (lyricCount > 8) throw new Error(`куплетів: ${lyricCount}`)
  if (ver < V200) {
    s.brace = (style & 3) === 1
    s.layer = !!(withNext & 1)
  } else {
    s.brace = !!(withNext & 0x02)
    s.layer = !!(withNext & 0x08)
  }
  if (lyricCount && ver >= V150) r.skip(4)
  for (let i = 0; i < lyricCount; i++) {
    const block = r.u16()
    if (!block) {
      s.lyrics.push("")
      continue
    }
    const size = r.u16()
    const start = r.pos
    r.skip(2)
    // Слова — кілька рядків, розділених нулями; разом — size байтів.
    const bytes = r.buf.subarray(r.pos, Math.min(r.buf.length, start + Math.max(0, size)))
    s.lyrics.push(lyricChunks(bytes))
    r.pos = start + block
  }
  if (lyricCount) r.skip(2)
  r.skip(2)
  let objCount = r.i16()
  if (ver > V150) objCount -= 2
  for (let i = 0; i < objCount; i++) {
    const at = r.pos
    const obj = readBinObj(r, ver)
    if (obj === undefined) {
      r.pos = at
      throw new Error(`невідомий об'єкт ${r.view.getInt16(at, true)} на ${at}`)
    }
    if (obj) s.objs.push(obj)
  }
  return s
}

/** Чи схоже на початок об'єкта нотоносця: тип 0…23, старший байт нульовий. */
function looksLikeObj(buf: Uint8Array, at: number): boolean {
  return at + 1 < buf.length && buf[at] <= 23 && buf[at + 1] === 0
}

function isVelocities(buf: Uint8Array, at: number): boolean {
  for (let i = 0; i < 7; i++) if (!(buf[at + i] < buf[at + i + 1])) return false
  return buf[at + 7] <= 127
}

/**
 * Слова з двійкового файлу: кожен шматок між нулями — склад із роздільником
 * попереду (" ", "-" чи перенос рядка). Пробіл усередині шматка («1. Saved») —
 * кілька слів під однією нотою; записуємо його як "_", як у текстовому NWC.
 */
function lyricChunks(bytes: Uint8Array): string {
  let out = ""
  let start = 0
  for (let i = 0; i <= bytes.length; i++) {
    if (i < bytes.length && bytes[i] !== 0) continue
    if (i > start) {
      const chunk = decodeNwcBytes(bytes.subarray(start, i))
      const m = /^([\s-]*)([\s\S]*?)\s*$/.exec(chunk)!
      const lead = m[1].includes("-") ? "-" : m[1] || !out ? m[1].replace(/\r/g, "\n") : " "
      out += lead + m[2].replace(/\s+/g, "_")
    }
    start = i + 1
  }
  return out
}

// ── Висоти ───────────────────────────────────────────────────────────────────

/** Ступінь (від до субконтроктави) на середній лінії нотоносця. */
const MIDDLE: Record<ClefKind, number> = { treble: 34, bass: 22, alto: 28, tenor: 26, perc: 22 }

function notaClef(kind: ClefKind, shift: number): Clef {
  if (kind === "perc") return "perc"
  if (kind === "bass") return shift < 0 ? "F8" : "F"
  if (kind === "alto") return "C3"
  if (kind === "tenor") return "C4"
  return shift < 0 ? "G8" : "G"
}

const ACC_ALTER: Record<string, number> = { "#": 1, b: -1, n: 0, x: 2, v: -2 }

// ── Складання нотоносця ──────────────────────────────────────────────────────

type VItem = { onset: Frac; dur: Frac; ev: NoteEvent | RestEvent; trip: number; whole: boolean }

type SMeasure = {
  voices: VItem[][]
  /** Скільки звучить найдовший голос. */
  len: Frac
  clef?: Clef
  key?: number
  tonic?: string
  time?: string
  tempo?: Tempo
  bar?: NotaMeasure["bar"]
  repStart?: boolean
  repEnd?: number
  ending?: number[]
  brk?: boolean
  text?: string
  /** Переходи й мітки такту (п. 67): Flow NoteWorthy (Segno, DSalFine…) і такі ж надписи. */
  nav?: Navigation
}

/** Місце для складу: нота, що могла б отримати слово, і чи отримує за правилами NWC. */
type LyricSlot = { ev: NoteEvent; take: boolean; melisma: boolean; measure: number }

type StaffResult = { clef: Clef; measures: SMeasure[]; slots: LyricSlot[] }

const SECTION_WORDS = /^(припев|приспів|chorus|refrain|куплет|verse|кода|coda|segno|вступ|вступление|intro|заспів|запев|fine)\b/i

function newMeasure(): SMeasure {
  return { voices: [[], []], len: ZERO }
}

function hasEvents(m: SMeasure): boolean {
  return m.voices.some((v) => v.length > 0)
}

function valueOf(d: NwcDur): Frac {
  if (d.grace) return ZERO
  const v = durValue({ base: d.base, dots: d.dots })
  return d.trip ? mul(v, frac(2, 3)) : v
}

function readStaff(staff: NwcStaff): StaffResult {
  let clefKind: ClefKind = "treble"
  let shift = 0
  let initialClef: Clef | null = null
  let keyAlters = [0, 0, 0, 0, 0, 0, 0]
  let barAcc = new Map<number, number>()
  const ties: Map<number, number>[] = [new Map(), new Map()]
  const slurOpen = [false, false]
  // Ліга від форшлагу до головної ноти складу не забирає.
  const slurFromGrace = [false, false]
  const measures: SMeasure[] = []
  const slots: LyricSlot[] = []
  let cur = newMeasure()
  let t: Frac = ZERO
  const vEnd: Frac[] = [ZERO, ZERO]
  // Позначки, що чекають наступної події.
  let pend: { dyn?: string; txt: string[]; tempo?: Tempo; fermata?: boolean } = { txt: [] }
  let next: Partial<SMeasure> = {}
  let lastEvent: NoteEvent | RestEvent | null = null
  let lastEnding: number[] = []
  let hairpin: { kind: "<" | ">"; first: NoteEvent | RestEvent; last: NoteEvent | RestEvent; count: number } | null = null

  const closeHairpin = (at: NoteEvent | RestEvent | null) => {
    if (!hairpin) return
    const end = hairpin.count > 1 ? hairpin.last : at
    if (end && end !== hairpin.first && !end.hp) end.hp = "!"
    hairpin = null
  }

  /** Ступінь голівки: середня лінія ключа + місце; ключ «октавою нижче» — на октаву нижче. */
  const diaOf = (h: NwcHead) => MIDDLE[clefKind] + h.pos + (clefKind !== "perc" && shift < 0 ? -7 : 0)

  const pitchOf = (h: NwcHead, v: number): { text: string; dia: number; alter: number } => {
    const dia = diaOf(h)
    const p = fromDiatonic(dia)
    const implied = barAcc.has(dia) ? barAcc.get(dia)! : keyAlters[p.step]
    let alter = implied
    let force = false
    if (h.acc) {
      alter = ACC_ALTER[h.acc] ?? 0
      barAcc.set(dia, alter)
      force = alter === implied
    } else if (ties[v].has(dia)) alter = ties[v].get(dia)!
    p.alter = alter
    p.force = force || undefined
    p.tie = h.tie || undefined
    return { text: formatPitch(p), dia, alter }
  }

  /** Подія з половини акорду; чи зв'язана вона лігою з попередньою (для слів). */
  const makeEvent = (part: NwcPart, v: number, obj: Extract<NwcObj, { t: "ev" }>): { ev: NoteEvent | RestEvent; tiedIn: boolean; slurredIn: boolean } => {
    const d = part.dur
    const dText = formatDur({ base: d.base, dots: d.dots })
    if (!part.heads.length) {
      const rest: RestEvent = { d: dText, r: true }
      if (part.hidden) rest.hide = true
      return { ev: rest, tiedIn: false, slurredIn: false }
    }
    const tiesIn = ties[v]
    const newTies = new Map<number, number>()
    let tiedCount = 0
    const n: string[] = []
    const dk: (number | null)[] = []
    for (const h of part.heads) {
      if (tiesIn.has(diaOf(h))) tiedCount++
      const p = pitchOf(h, v)
      if (clefKind === "perc") {
        // Ударні: NWC грає висоту в басовому ключі як клавішу General MIDI — ставимо її на звичне місце Nota.
        const drum = drumPos(midiOf(parsePitch(p.text)!))
        n.push(drum.pos + (h.tie ? "~" : ""))
        dk.push(drum.dk ?? null)
      } else n.push(p.text)
      if (h.tie) newTies.set(p.dia, p.alter)
    }
    if (!d.grace) ties[v] = newTies
    const ev: NoteEvent = { d: dText, n }
    if (dk.some((k) => k != null)) ev.dk = dk
    if (d.grace) ev.grace = true
    if (part.stem) ev.stem = part.stem
    if (d.art.length) ev.art = [...d.art]
    const wasOpen = slurOpen[v]
    const slurredIn = wasOpen && !slurFromGrace[v]
    slurFromGrace[v] = d.grace ? slurFromGrace[v] || (d.slur && !wasOpen) : false
    if (d.slur && !slurOpen[v]) {
      ev.sl = "("
      slurOpen[v] = true
    } else if (!d.slur && slurOpen[v]) {
      ev.sl = ")"
      slurOpen[v] = false
    }
    // Ребра: лише для першої половини (восьмі й дрібніші).
    if (!d.grace && d.base >= 8 && v === 0) {
      ev.bm = obj.beam === "first" ? "start" : obj.beam ? "mid" : "none"
    }
    return { ev, tiedIn: tiedCount > 0 && tiedCount === part.heads.length, slurredIn }
  }

  const place = (v: number, onset: Frac, item: Omit<VItem, "onset">) => {
    cur.voices[v].push({ onset, ...item })
    const end = add(onset, item.dur)
    if (cmp(end, cur.len) > 0) cur.len = end
  }

  const closeMeasure = (bar?: Extract<NwcObj, { t: "bar" }>) => {
    const style = bar?.style ?? "Single"
    const opens = style === "LocalRepeatOpen" || style === "MasterRepeatOpen"
    const closes = style === "LocalRepeatClose" || style === "MasterRepeatClose"
    const barKind: NotaMeasure["bar"] | undefined =
      style === "Double" ? "double" : style === "SectionClose" ? "final" : bar?.hidden ? "none" : undefined
    const target = hasEvents(cur) ? cur : measures[measures.length - 1]
    if (target) {
      if (closes) target.repEnd = bar?.rep ?? 2
      if (barKind && !target.bar) target.bar = barKind
      if (bar?.brk) target.brk = true
    }
    if (!hasEvents(cur)) {
      if (opens) cur.repStart = true
      return
    }
    measures.push(cur)
    cur = { ...newMeasure(), ...next }
    next = {}
    if (opens) cur.repStart = true
    t = ZERO
    vEnd[0] = vEnd[1] = ZERO
    barAcc = new Map()
  }

  for (const obj of staff.objs) {
    switch (obj.t) {
      case "clef": {
        clefKind = obj.clef
        shift = obj.shift
        const c = notaClef(clefKind, shift)
        if (!measures.length && !hasEvents(cur) && !initialClef) initialClef = c
        else if (hasEvents(cur)) next.clef = c
        else cur.clef = c
        break
      }
      case "key": {
        keyAlters = obj.alters
        barAcc = new Map()
        const count = obj.alters.reduce((n, a) => n + a, 0)
        if (hasEvents(cur)) {
          next.key = count
          next.tonic = obj.tonic
        } else {
          cur.key = count
          cur.tonic = obj.tonic
        }
        break
      }
      case "time":
        if (hasEvents(cur)) next.time = obj.sig
        else cur.time = obj.sig
        break
      case "tempo":
        if (hasEvents(cur)) pend.tempo = obj.tempo
        else cur.tempo = { ...(cur.tempo ?? {}), ...obj.tempo }
        break
      case "dyn":
        pend.dyn = obj.style
        break
      case "fermata":
        pend.fermata = true
        break
      case "breath":
        if (lastEvent) lastEvent.art = [...new Set([...(lastEvent.art ?? []), "breath" as Articulation])]
        break
      case "text": {
        const nav = navigationOf(obj.text)
        if (nav) {
          // Fine, «To Coda», D.C./D.S. — наприкінці такту: одразу після риски — до попереднього.
          const right = !!(nav.jump || nav.fine || nav.toCoda)
          const target = right && !hasEvents(cur) && measures.length ? measures[measures.length - 1] : cur
          target.nav = { ...target.nav, ...nav }
        } else if (!hasEvents(cur) && SECTION_WORDS.test(obj.text) && !cur.text) cur.text = obj.text
        else pend.txt.push(obj.text)
        break
      }
      case "ending": {
        const nums = obj.nums.length ? obj.nums : [Math.max(0, ...lastEnding) + 1]
        lastEnding = nums
        if (hasEvents(cur)) next.ending = nums
        else cur.ending = nums
        break
      }
      case "bar":
        closeMeasure(obj)
        break
      case "ev": {
        const { a, b } = obj
        const da = valueOf(a.dur)
        let va = 0
        let vb = 1
        if (b) {
          // Штиль угору — перший голос.
          if (a.stem === "down" || (!a.heads.length && b.stem !== "down")) {
            va = 1
            vb = 0
          }
        } else if (!a.dur.grace) {
          va = cmp(vEnd[0], t) <= 0 ? 0 : cmp(vEnd[1], t) <= 0 ? 1 : 0
        } else {
          va = cmp(vEnd[0], t) <= 0 ? 0 : 1
        }
        const A = makeEvent(a, va, obj)
        const created: (NoteEvent | RestEvent)[] = [A.ev]
        place(va, t, { dur: da, ev: A.ev, trip: a.dur.grace ? 0 : a.dur.trip, whole: !a.heads.length && a.dur.base === 1 && !a.dur.dots })
        let step = da
        let B: ReturnType<typeof makeEvent> | null = null
        if (b) {
          const db = valueOf(b.dur)
          B = makeEvent(b, vb, obj)
          created.push(B.ev)
          place(vb, t, { dur: db, ev: B.ev, trip: b.dur.trip, whole: false })
          vEnd[vb] = add(t, db)
          if (cmp(db, step) < 0) step = db
        }
        if (!a.dur.grace) vEnd[va] = add(t, da)
        // Позначки — на першу подію (ноту, якщо є).
        const main = (created.find((e) => "n" in e) ?? created[0]) as NoteEvent | RestEvent
        if (!a.dur.grace || a.heads.length) {
          if (pend.dyn) main.dyn = pend.dyn
          if (pend.txt.length) main.txt = pend.txt.join(" ")
          if (pend.tempo) main.tempo = pend.tempo
          if (pend.fermata) main.art = [...new Set([...(main.art ?? []), "fermata" as Articulation])]
          pend = { txt: [] }
        }
        // Вилки з позначок нот Crescendo/Diminuendo.
        if (!a.dur.grace) {
          const kind = obj.cresc ? "<" : obj.dim ? ">" : null
          if (hairpin && hairpin.kind !== kind) closeHairpin(main)
          if (kind) {
            if (!hairpin) {
              if (!main.hp) main.hp = kind
              hairpin = { kind, first: main, last: main, count: 1 }
            } else {
              hairpin.last = main
              hairpin.count++
            }
          }
          lastEvent = main
        }
        // Слова: одна подія NWC — один склад (на ноту першої половини).
        const lyricSide = a.heads.length ? A : B
        if (lyricSide && "n" in lyricSide.ev) {
          const ev = lyricSide.ev
          const grace = !!ev.grace
          const skip = grace || obj.lyric === "never" || ((lyricSide.tiedIn || lyricSide.slurredIn) && obj.lyric !== "always")
          if (!grace) slots.push({ ev, take: !skip, melisma: lyricSide.slurredIn && !lyricSide.tiedIn, measure: measures.length })
        }
        if (!a.dur.grace) t = add(t, step)
        break
      }
    }
  }
  closeHairpin(null)
  if (hasEvents(cur)) measures.push(cur)
  // Кінцева риска нотоносця.
  const lastM = measures[measures.length - 1]
  if (lastM) {
    const eb = staff.endingBar
    if (eb === "MasterRepeatClose") lastM.repEnd ??= 2
    else if (eb === "Double") lastM.bar ??= "double"
    else if (eb === "Single") lastM.bar ??= "single"
    else if (eb === "Open(hidden)") lastM.bar ??= "none"
  }
  return { clef: initialClef ?? "G", measures, slots }
}

// ── Слова ────────────────────────────────────────────────────────────────────

/**
 * Текст куплету → склади NWC: розділювачі — пробіли, переноси рядків і
 * дефіс (він лишається при складі: "Сла-"). "_" окремо — нота без нового
 * складу; "_" у кінці слова — лінія розспіву; усередині — два слова під
 * однією нотою.
 */
function syllables(text: string): string[] {
  const out: string[] = []
  const src = text.replace(/\r\n?/g, "\n")
  let cur = ""
  const push = () => {
    if (cur) out.push(cur)
    cur = ""
  }
  for (const c of src) {
    if (/\s/.test(c)) push()
    else if (c === "-") {
      if (cur) {
        cur += "-"
        push()
      }
    } else cur += c
  }
  push()
  return out
}

function assignLyrics(slots: LyricSlot[], verses: string[], startMeasure: number) {
  verses.forEach((text, vi) => {
    if (!text) return
    const syl = syllables(text)
    // Номер куплету («1», «2.») ноти не займає — іде разом із першим складом.
    if (syl.length > 1 && /^\d+[.)]?$/.test(syl[0])) syl.splice(0, 2, `${syl[0]}\u00a0${syl[1]}`)
    let k = 0
    let prev: { ev: NoteEvent; hyphen: boolean } | null = null
    for (const slot of slots) {
      if (slot.measure < startMeasure) continue
      const l = (slot.ev.l ??= [])
      while (l.length <= vi) l.push(null)
      if (!slot.take) {
        // Нота під лігою після складу — продовження розспіву.
        if (slot.melisma && prev && !prev.hyphen) {
          l[vi] = "_"
          markExtend(prev.ev, vi)
        }
        continue
      }
      if (k >= syl.length) break
      let s = syl[k++]
      if (/^_+$/.test(s)) {
        if (prev && !prev.hyphen) {
          l[vi] = "_"
          markExtend(prev.ev, vi)
        }
        continue
      }
      const hyphen = s.endsWith("-")
      const extend = /_+-?$/.test(s) && !/^_/.test(s)
      s = s.replace(/_+(-?)$/, "$1").replace(/_/g, "\u00a0")
      if (extend && !hyphen) s += "_"
      l[vi] = s
      prev = { ev: slot.ev, hyphen }
    }
  })
  // Порожні хвости масивів не зберігаємо.
  for (const slot of slots) {
    const l = slot.ev.l
    if (!l) continue
    while (l.length && l[l.length - 1] == null) l.pop()
    if (!l.length) delete slot.ev.l
  }
}

function markExtend(ev: NoteEvent, vi: number) {
  const s = ev.l?.[vi]
  if (s && s !== "_" && !s.endsWith("_") && !s.endsWith("-")) ev.l![vi] = `${s}_`
}

// ── Голоси такту → події Nota ────────────────────────────────────────────────

function restsFor(len: Frac, hide: boolean): RestEvent[] {
  return splitValue(len).map((d) => (hide ? { d: formatDur(d), r: true, hide: true } : { d: formatDur(d), r: true }))
}

function buildVoice(items: VItem[], measureLen: Frac, second: boolean): NotaEvent[] {
  const real = items.filter((it) => !(it.ev as NoteEvent).grace)
  // Єдина ціла пауза — пауза на весь такт.
  if (real.length === 1 && real[0].whole && items.length === 1) {
    const ev = { ...(real[0].ev as RestEvent), d: "m" }
    return [ev]
  }
  const out: NotaEvent[] = []
  let pos: Frac = ZERO
  let group: TupletEvent | null = null
  for (const it of items) {
    if (cmp(it.onset, pos) > 0) {
      group = null
      out.push(...restsFor(sub(it.onset, pos), second))
      pos = it.onset
    }
    if (it.trip) {
      if (!group || it.trip === 1) {
        group = { tup: [3, 2], e: [] }
        out.push(group)
      }
      group.e.push(it.ev)
      if (it.trip === 3) group = null
    } else {
      if (!(it.ev as NoteEvent).grace) group = null
      if (group && (it.ev as NoteEvent).grace) group.e.push(it.ev)
      else out.push(it.ev)
    }
    const end = add(it.onset, it.dur)
    if (cmp(end, pos) > 0) pos = end
  }
  if (second && cmp(pos, measureLen) < 0 && out.length) out.push(...restsFor(sub(measureLen, pos), true))
  tidyBeams(out)
  return out
}

/** Ребро через паузу Nota не малює; «почати» без продовження — окрема нота з прапорцем. */
function tidyBeams(events: NotaEvent[]) {
  const flat = events.flatMap((e) => ("tup" in e ? e.e : [e]))
  const beamed = (e: NotaEvent | undefined) => !!e && "n" in e && !e.grace && !!e.bm && e.bm !== "none"
  flat.forEach((e, i) => {
    if (!("n" in e) || e.grace) return
    if (e.bm === "mid" && !beamed(flat[i - 1])) e.bm = "start"
    if (e.bm !== "start") return
    const next = flat[i + 1]
    if (!next || !("n" in next) || next.grace || next.bm !== "mid") e.bm = "none"
  })
}

// ── Партії ───────────────────────────────────────────────────────────────────

function roleOf(name: string): string | null {
  const n = name.trim().toLowerCase().replace(/[.\s\d]+/g, "")
  if (/^(s|sop|sopr|soprano|сопр|сопрано|дискант|дисканты)$/.test(n)) return "S"
  if (/^(a|alt|alto|альт|альты|альти)$/.test(n)) return "A"
  if (/^(t|ten|tenor|тен|тенор|теноры|тенори)$/.test(n)) return "T"
  if (/^(b|bas|bass|бас|басы|баси)$/.test(n)) return "B"
  return null
}

const ROLE_NAMES: Record<string, string> = { S: "Сопрано", A: "Альт", T: "Тенор", B: "Бас" }

function staffName(s: NwcStaff): string {
  const n = (s.label || s.name).trim()
  // Типові назви NWC («Staff», «Staff-2») — не назва.
  if (/^(staff|unnamed|нотоносец|нотоносець)([-\s]?\d+)?$/i.test(n)) return ""
  // Скорочення голосу («s», «T.») — повною назвою.
  const role = n.length <= 2 ? roleOf(n) : null
  return role ? ROLE_NAMES[role] : n
}

// ── Збирання партитури ───────────────────────────────────────────────────────

function buildDoc(song: NwcSong): NotaDoc {
  let staves = song.staves.filter((s) => s.visible && s.objs.length)
  if (!staves.length) staves = song.staves.filter((s) => s.objs.length)
  // Порожній файл — порожня партитура на один такт.
  if (!staves.length) staves = [song.staves[0] ?? newStaff()]
  const results = staves.map((s) => {
    const r = readStaff(s)
    assignLyrics(r.slots, s.lyrics, s.lyricStart)
    return r
  })

  // Шари: нотоносець із «Layer» і наступний — один нотоносець Nota.
  type Unit = { idx: number[] }
  const units: Unit[] = []
  for (let i = 0; i < staves.length; i++) {
    const prev = units[units.length - 1]
    if (prev && staves[prev.idx[prev.idx.length - 1]].layer) prev.idx.push(i)
    else units.push({ idx: [i] })
  }
  // Фортепіано: рівно два нотоносці під фігурною дужкою, без слів — одна партія.
  // Довша дужка (хор на кількох нотоносцях) лишається окремими партіями.
  const noLyrics = (u: Unit) => u.idx.every((i) => !staves[i].lyrics.some((l) => l.trim()))
  const braced = (u: Unit | undefined) => !!u && staves[u.idx[u.idx.length - 1]].brace
  const partsOfUnits: Unit[][] = []
  for (let k = 0; k < units.length; k++) {
    const u = units[k]
    const nextU = units[k + 1]
    const pair = braced(u) && !!nextU && !braced(nextU) && !braced(units[k - 1])
    if (pair && noLyrics(u) && noLyrics(nextU)) {
      partsOfUnits.push([u, nextU])
      k++
    } else partsOfUnits.push([u])
  }

  const parts: NotaPart[] = partsOfUnits.map((pu, pi) => {
    const first = staves[pu[0].idx[0]]
    const staffDefs: StaffDef[] = pu.map((u) => {
      const def: StaffDef = { clef: results[u.idx[0]].clef }
      const roles = u.idx.map((i) => roleOf(staffName(staves[i])))
      if (u.idx.length > 1 && roles.every(Boolean)) def.voices = roles as string[]
      return def
    })
    const names = [...new Set(pu.flatMap((u) => u.idx.map((i) => staffName(staves[i]))).filter(Boolean))]
    const part: NotaPart = { id: `P${pi + 1}`, name: pu.length > 1 ? staffName(first) : names.join(", "), staves: staffDefs }
    if (pu.length === 1 && first.abbr && pu[0].idx.length === 1) part.abbr = first.abbr
    const kit = pu.some((u) => results[u.idx[0]].clef === "perc")
    if (kit) {
      part.kit = true
      part.program = 0
    } else if (first.patch !== undefined && first.patch >= 0 && first.patch < 128) part.program = first.patch
    // NoteWorthy грає запис, зсунутий на Trans; бас без Trans там звучить як записано.
    // Відомо (текстовий .nwctxt) і не збігається з типовим для інструмента — кажемо явно.
    if (!kit && first.trans !== undefined) {
      const sounds = Math.round(first.trans / 12)
      if (sounds !== defaultSounds(part.program ?? 0)) part.sounds = sounds
    }
    return part
  })
  const notaStaves: Unit[] = partsOfUnits.flat()

  const count = Math.max(...results.map((r) => r.measures.length), 1)
  const measures: NotaMeasure[] = []
  let time = results.some((r) => r.measures[0]?.time) ? "4/4" : guessTime(results)
  let prevTime = ""
  let prevKey: number | undefined
  let endingOpen: number[] | null = null
  for (let mi = 0; mi < count; mi++) {
    const nm: NotaMeasure = { s: [] }
    const src = results.map((r) => r.measures[mi]).filter((m): m is SMeasure => !!m)
    const pick = <K extends keyof SMeasure>(k: K): SMeasure[K] | undefined => src.find((m) => m[k] !== undefined)?.[k]
    const t = pick("time")
    if (t) time = t
    const key = pick("key")
    if (mi === 0 || (t && t !== prevTime)) nm.time = time
    prevTime = time
    if (key !== undefined && key !== prevKey) {
      nm.key = key
      const tonic = src.find((m) => m.key !== undefined)?.tonic
      if (tonic && STEPS[keyTonic(key, "minor").step] === tonic.trim()[0]?.toUpperCase()) nm.mode = "minor"
      prevKey = key
    } else if (mi === 0) {
      nm.key = 0
      prevKey = 0
    }
    const tempo = pick("tempo")
    if (tempo) nm.tempo = tempo
    if (src.some((m) => m.repStart)) nm.repStart = true
    const repEnd = pick("repEnd")
    if (repEnd) nm.repEnd = repEnd
    const bar = pick("bar")
    if (bar) nm.bar = bar
    if (src.some((m) => m.brk)) nm.brk = "line"
    const text = pick("text")
    if (text) nm.text = text
    for (const m of src) {
      const nav = m?.nav
      if (!nav) continue
      if (nav.segno) nm.segno = true
      if (nav.coda) nm.coda = true
      if (nav.fine) nm.fine = true
      if (nav.toCoda) nm.toCoda = true
      if (nav.jump && !nm.jump) {
        nm.jump = nav.jump
        if (nav.rep) nm.jumpRep = true
      }
    }
    // Вольта: від позначки до повтору, подвійної риски чи наступної вольти.
    const ending = pick("ending")
    if (ending) endingOpen = ending
    else if (endingOpen && (nm.repStart || measures[mi - 1]?.repEnd || measures[mi - 1]?.bar === "double" || measures[mi - 1]?.bar === "final"))
      endingOpen = null
    if (endingOpen) nm.ending = [...endingOpen]

    const len = durLength(time)
    for (const u of notaStaves) {
      const sm: StaffMeasure = { v: [] }
      const ms = u.idx.map((i) => results[i].measures[mi])
      const clef = ms.find((m) => m?.clef)?.clef
      if (clef && mi > 0) sm.clef = clef
      u.idx.forEach((i, k) => {
        const m = results[i].measures[mi]
        const voices = m ? m.voices.filter((v) => v.length) : []
        if (!voices.length) {
          if (k === 0) sm.v.push([{ d: "m", r: true }])
          return
        }
        voices.forEach((items) => {
          const second = sm.v.length > 0
          const evs = buildVoice(items, len, second)
          // Другий голос лише з паузами — зайвий.
          if (second && evs.every((e) => "r" in e)) return
          sm.v.push(evs)
        })
      })
      if (!sm.v.length) sm.v.push([{ d: "m", r: true }])
      nm.s.push(sm)
    }
    measures.push(nm)
  }

  // Затакт: перший такт коротший за розмір.
  const first = results.map((r) => r.measures[0]).filter(Boolean)
  const len0 = durLength(measures[0]?.time ?? "4/4")
  const played = first.reduce((mx, m) => {
    const whole = m.voices.some((v) => v.length === 1 && v[0].whole)
    const l = whole ? len0 : m.len
    return cmp(l, mx) > 0 ? l : mx
  }, ZERO)
  if (cmp(played, ZERO) > 0 && cmp(played, len0) < 0 && measures.length > 1) measures[0].pickup = true

  const lastMeasure = measures[measures.length - 1]
  if (lastMeasure?.bar === "final") delete lastMeasure.bar

  const meta: NotaDoc["meta"] = { title: song.title.trim() || "Без назви" }
  if (song.author.trim()) meta.composer = song.author.trim()
  if (song.lyricist.trim()) meta.lyricist = song.lyricist.trim()
  if (song.copyright.trim()) meta.copyright = song.copyright.trim()
  const text = staves.flatMap((s) => s.lyrics).join(" ")
  if (/[а-яё]/i.test(text)) meta.lang = /[іїєґ]/i.test(text) ? "uk" : "ru"
  return { nota: NOTA_VERSION, meta, parts, measures }
}

/** Розміру у файлі немає (старовинна музика, речитатив) — беремо найчастішу довжину такту. */
function guessTime(results: StaffResult[]): string {
  const counts = new Map<string, number>()
  const n = Math.max(...results.map((r) => r.measures.length))
  for (let mi = 0; mi < n; mi++) {
    let len: Frac = ZERO
    for (const r of results) {
      const m = r.measures[mi]
      if (m && !m.voices.some((v) => v.length === 1 && v[0].whole) && cmp(m.len, len) > 0) len = m.len
    }
    if (cmp(len, ZERO) <= 0) continue
    let { n: num, d: den } = len
    while (den < 4) {
      num *= 2
      den *= 2
    }
    if (num > 99 || den > 64) continue
    const key = `${num}/${den}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  let best = "4/4"
  let most = 0
  for (const [k, c] of counts) if (c > most) [best, most] = [k, c]
  return best
}

function durLength(time: string): Frac {
  if (time === "C") return frac(1)
  if (time === "C|") return frac(1)
  const m = /^(\d+)\/(\d+)$/.exec(time)
  return m ? frac(Number(m[1]), Number(m[2])) : frac(1)
}

// ── Вхідні точки ─────────────────────────────────────────────────────────────

/** Текстовий NoteWorthy (.nwctxt чи вміст буфера обміну NWC) → Nota. */
export function importNwcText(text: string): NotaDoc {
  const start = text.indexOf("!NoteWorthyComposer")
  if (start < 0 && !/^\|(AddStaff|Note|Clef|SongInfo)\|/m.test(text)) throw new Error("Це не текстовий файл NoteWorthy (.nwctxt)")
  return buildDoc(parseNwcText(start >= 0 ? text.slice(start) : text))
}

/** Двійковий .nwc (стиснений "[NWZ]" чи ні) або .nwctxt байтами → Nota. */
export async function importNwc(buf: ArrayBuffer): Promise<NotaDoc> {
  let data: Uint8Array = new Uint8Array(buf)
  const head = String.fromCharCode(...Array.from(data.subarray(0, 5)))
  if (head === "!Note" || (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf)) return importNwcText(decodeNwcBytes(data))
  if (head === "[NWZ]") data = await inflate(data.subarray(6))
  const res = parseNwcBinary(data)
  if ("text" in res) return importNwcText(res.text)
  return buildDoc(res)
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}
