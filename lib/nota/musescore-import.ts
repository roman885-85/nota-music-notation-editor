/**
 * MuseScore (.mscx, .mscz) → Nota.
 *
 * MuseScore — найпоширеніший безкоштовний нотний редактор: більшість
 * партитур у мережі й у хорових збірках — саме в ньому. Тут його власний
 * формат читається напряму, без проміжного MusicXML: партії й нотоносці,
 * голоси, акорди, паузи, тріолі, ліги й ліги-зв'язки, слова кількох
 * куплетів, динаміка й вилки, темп, ключі, тональності, розміри, повтори й
 * вольти, буквені акорди, ударна установка.
 *
 * Версії формату різняться: у MuseScore 2 події такту йдуть підряд, а голоси
 * перемикаються тегами <tick> (абсолютне місце) і <track> (нотоносець × 4 +
 * голос); тріолі — окремі визначення з id, ліги — <Slur type="start">. У
 * MuseScore 3–4 кожен голос — окремий <voice>, пропуски — <location>,
 * тріоль закривається <endTuplet/>, ліги, зв'язки, вилки й вольти — це
 * <Spanner> з позначками <next>/<prev>. Висоти скрізь — клавіша MIDI (<pitch>)
 * і написання (<tpc> — місце в квінтовому колі), тож знаки не вгадуються.
 *
 * Розбір терпимий: незрозуміле пропускається, дірка в голосі стає паузою (у
 * другому голосі — невидимою), порожній такт — паузою на весь такт.
 */

import { parseXml, child, children, childText, find, type XmlNode } from "./xml"
import { DRUM_KITS, drumPos } from "./drums"
import { baseProgram, defaultSounds } from "./instruments"
import { foldTabStaves } from "./guitar"
import { alignedDurations } from "./edit"
import { measureContexts, voiceLength } from "./score"
import {
  type Frac,
  type Dur,
  frac,
  add,
  sub,
  cmp,
  mul,
  ZERO,
  STEP_SEMITONES,
  formatPitch,
  parsePitch,
  formatDur,
  durValue,
  durOfValue,
} from "./music"
import type { ImportReport } from "./musicxml-import"
import { navigationOf, type Navigation } from "./directions"
import type {
  Articulation,
  Barline,
  Clef,
  NotaDoc,
  NotaEvent,
  NotaMeasure,
  NotaPart,
  NoteEvent,
  RestEvent,
  StaffMeasure,
  Tempo,
  TupletEvent,
  Jump,
} from "./types"
import { settleGraces, type FermataKind, type NoteHead } from "./types"

/** Голівки MuseScore (<head>) → форма Nota. */
const MSCORE_HEAD: Record<string, NoteHead> = { cross: "x", xcircle: "x", withx: "x", plus: "x", diamond: "diamond", "diamond-old": "diamond", slash: "slash", "triangle-up": "triangle", "triangle-down": "triangle", "triangle-right": "triangle", "triangle-left": "triangle" }

const TYPE_BASE: Record<string, number> = {
  long: 0,
  breve: 0,
  whole: 1,
  half: 2,
  quarter: 4,
  eighth: 8,
  "16th": 16,
  "32nd": 32,
  "64th": 64,
  "128th": 64,
  "256th": 64,
}

/** Справжня довжина там, де Nota пише коротшу (128-ма → 64-та): щоб не зсувались наступні ноти. */
const TYPE_VALUE: Record<string, Frac> = { long: frac(4), "128th": frac(1, 128), "256th": frac(1, 256) }

/** Ключі MuseScore 1.x (числом). */
const CLEF_NUM: Clef[] = ["G", "G", "G", "G8", "F", "F8", "F8", "F", "F", "C1", "C1", "C3", "C4", "G", "perc", "C4", "G", "F", "F", "perc", "G"]

/** Написання ноти: tpc — місце в квінтовому колі (14 — до, 15 — соль, 13 — фа…). */
function tpcStep(tpc: number): { step: number; alter: number } {
  const i = tpc + 1
  const step = [3, 0, 4, 1, 5, 2, 6][((i % 7) + 7) % 7]
  return { step, alter: Math.max(-2, Math.min(2, Math.floor(i / 7) - 2)) }
}

/** Написання за клавішею, якщо tpc немає: чорні клавіші — дієзами. */
const SHARP_SPELLING = [
  [0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [3, 0], [3, 1], [4, 0], [4, 1], [5, 0], [5, 1], [6, 0],
]

function pitchOf(midi: number, tpc: number | null, tie: boolean, force: boolean): string {
  let step: number
  let alter: number
  if (tpc != null && Number.isFinite(tpc)) ({ step, alter } = tpcStep(tpc))
  else [step, alter] = SHARP_SPELLING[((midi % 12) + 12) % 12]
  const octave = Math.round((midi - alter - STEP_SEMITONES[step]) / 12) - 1
  return formatPitch({ step, alter, octave, tie, force })
}

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"]
function tpcName(tpc: number): string {
  const { step, alter } = tpcStep(tpc)
  return `${LETTERS[step]}${alter > 0 ? "#".repeat(alter) : "b".repeat(-alter)}`
}

function clefOf(text: string): Clef | undefined {
  const t = text.trim()
  if (!t) return undefined
  if (/^\d+$/.test(t)) return CLEF_NUM[Number(t)]
  if (/^PERC/i.test(t)) return "perc"
  if (/^TAB/i.test(t)) return "G"
  if (/^G/.test(t)) return /8vb|15mb/.test(t) ? "G8" : /8va|15ma/.test(t) ? "G8va" : "G"
  if (/^F/.test(t)) return /8vb|15mb/.test(t) ? "F8" : /^F_?B|^F3/.test(t) ? "F3" : "F"
  if (/^C1/.test(t)) return "C1"
  if (/^C2/.test(t)) return "C2"
  if (/^C3/.test(t)) return "C3"
  if (/^C4/.test(t)) return "C4"
  if (/^C5/.test(t)) return "C5"
  return undefined
}

/** "3/8" → дріб. */
function fracOf(text: string | undefined): Frac | null {
  const m = /^\s*(-?\d+)\s*\/\s*(\d+)\s*$/.exec(text ?? "")
  return m && Number(m[2]) > 0 ? frac(Number(m[1]), Number(m[2])) : null
}

/**
 * Текст у MuseScore — з оформленням усередині (<b>, <font/>, <sym>). Наш розбирач
 * XML губить порядок тексту між дочірніми елементами, тож оформлення знімаємо
 * ще в сирому XML: лишається чистий текст, а знаки <sym> — позначками ⟨ім'я⟩.
 */
function prepText(xml: string): string {
  return xml.replace(/<(text|longName|shortName)>([\s\S]*?)<\/\1>/g, (_, tag: string, inner: string) => {
    const clean = inner
      .replace(/<(head|style)[\s>][\s\S]*?<\/\1>/g, "")
      .replace(/<sym>\s*([^<]*?)\s*<\/sym>/g, "⟨$1⟩")
      .replace(/<br\s*\/?>/g, " ")
      .replace(/<[^>]*>/g, "")
    return `<${tag}>${clean}</${tag}>`
  })
}

const SYM_TEXT: Record<string, string> = { accidentalFlat: "♭", accidentalSharp: "♯", accidentalNatural: "♮" }

function plainText(node: XmlNode | undefined): string {
  return (node?.text ?? "")
    .replace(/⟨([^⟩]*)⟩/g, (_, s: string) => SYM_TEXT[s] ?? "")
    .replace(/[\uE000-\uF8FF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

const DYNAMICS = /^(p{1,6}|mp|mf|f{1,6}|sf|sfz|sff|sffz|sfp|sfpp|sfzp|fp|rfz|rf|fz|pf|sp|spp|n)$/

/** Вид фермати MuseScore: fermataShortAbove, fermataVeryShort…, fermataLongHenze…, fermataVeryLong… */
function fermataKindOf(subtype: string): FermataKind | undefined {
  const s = subtype.toLowerCase()
  if (s.includes("veryshort")) return "vshort"
  if (s.includes("verylong")) return "vlong"
  if (s.includes("short")) return "short"
  if (s.includes("long")) return "long"
  return undefined
}

function articulationsOf(subtype: string): Articulation[] {
  const s = subtype.toLowerCase()
  const out: Articulation[] = []
  if (s.includes("fermata")) out.push("fermata")
  // Прикраси (MuseScore 3 — артикуляції «ornament…», MuseScore 4 — окремі <Ornament>).
  if (s.includes("shake")) out.push("shake")
  else if (s.includes("precompslide") || s.includes("schleifer")) out.push("schleifer")
  else if (s.includes("tremblement") || s.includes("prallprall")) out.push("prallprall")
  else if (s.includes("prallmordent") || s.includes("mordentlong")) out.push("mordentLong")
  else if (s.includes("trill") && !s.includes("shorttrill")) out.push("trill")
  else if (s.includes("shorttrill") || s.includes("prall") || s.includes("invertedmordent")) out.push("prall")
  else if (s.includes("mordent")) out.push("mordent")
  if (s.includes("turninverted") || s.includes("invertedturn")) out.push("iturn")
  else if (s.includes("turn") || s.includes("haydn")) out.push("turn")
  if (s.includes("unstress")) out.push("unstress")
  else if (s.includes("stress")) out.push("stress")
  if (s.includes("softaccent")) {
    out.push("softAccent")
    return out
  }
  // Прийоми гри (етап 4): смичок, флажолет, піцикато Бартока, мідь, язик, органна педаль.
  const tech: [RegExp, Articulation][] = [
    [/upbow/, "upBow"],
    [/downbow/, "downBow"],
    [/harmonic/, "harmonic"],
    [/snappizz/, "snapPizz"],
    [/mutedclosed|muteclosed|brassmuteclosed/, "stopped"],
    [/muteopen|brassmuteopen/, "open"],
    [/doubletongue/, "doubleTongue"],
    [/tripletongue/, "tripleTongue"],
    [/pedalheel/, "heel"],
    [/pedaltoe/, "toe"],
  ]
  for (const [re, a] of tech) if (re.test(s)) {
    out.push(a)
    return out
  }
  // Портато — риска з крапкою (tenutoStaccato, portato).
  if (s.includes("tenutostaccato") || s.includes("portato")) {
    out.push("portato")
    return out
  }
  if (s.includes("staccatissimo") || s.includes("wedge") || s.includes("stroke")) out.push("staccatissimo")
  else if (s.includes("staccato")) out.push("staccato")
  if (s.includes("marcato")) out.push("marcato")
  if (s.includes("accent") || s.includes("sforzato")) out.push("accent")
  if (s.includes("tenuto")) out.push("tenuto")
  if (s.includes("breath")) out.push("breath")
  return out
}

/** Октавна лінія MuseScore: 8va, 8vb, 15ma, 15mb (у старих файлах — число 0…5). */
function ottavaOf(subtype: string): number {
  const t = subtype.toLowerCase()
  if (/^\d$/.test(t)) return [1, -1, 2, -2, 3, -3][Number(t)] ?? 1
  const two = /15|quindicesima/.test(t) ? 2 : /22/.test(t) ? 3 : 1
  return /vb|bassa|mb|down/.test(t) ? -two : two
}

const BARLINES: Record<string, Barline> = {
  double: "double",
  "double-heavy": "double",
  end: "final",
  "reverse-end": "final",
  heavy: "heavy",
  dashed: "dashed",
  dotted: "dotted",
  "1": "double",
  "4": "dashed",
  "5": "final",
  "7": "dashed",
}

/** Знаки <sym> у темпі: яка тривалість — удар. */
const TEMPO_NOTES: Record<string, number> = {
  metNoteWhole: 1,
  metNoteHalfUp: 2,
  metNoteHalfDown: 2,
  metNoteQuarterUp: 4,
  metNoteQuarterDown: 4,
  metNote8thUp: 8,
  metNote8thDown: 8,
  metNote16thUp: 16,
  metNote16thDown: 16,
}

const UNICODE_NOTES: Record<string, string> = {
  "\u{1D15D}": "⟨metNoteWhole⟩",
  "\u{1D15E}": "⟨metNoteHalfUp⟩",
  "\u{1D15F}": "⟨metNoteQuarterUp⟩",
  "\u{1D160}": "⟨metNote8thUp⟩",
  "\u{1D161}": "⟨metNote16thUp⟩",
  "\u{1D165}": "",
  "\u{1D16D}": "⟨metAugmentationDot⟩",
  "\u2669": "⟨metNoteQuarterUp⟩",
  "\u266A": "⟨metNote8thUp⟩",
  // SMuFL (шрифт нот MuseScore 3)
  "\uECA2": "⟨metNoteWhole⟩",
  "\uECA3": "⟨metNoteHalfUp⟩",
  "\uECA5": "⟨metNoteQuarterUp⟩",
  "\uECA7": "⟨metNote8thUp⟩",
  "\uECA9": "⟨metNote16thUp⟩",
  "\uECB7": "⟨metAugmentationDot⟩",
}

/** <Tempo>: <tempo> — чвертей за СЕКУНДУ; удар і слова — з тексту. */
function tempoOf(el: XmlNode): Tempo | undefined {
  const qps = Number(childText(el, "tempo"))
  // MuseScore 2 пише ноту в темпі символом Unicode, 3–4 — знаком <sym>
  const raw = [...(child(el, "text")?.text ?? "")].map((ch) => UNICODE_NOTES[ch] ?? ch).join("")
  const tempo: Tempo = {}
  let beat: Dur = { base: 4, dots: 0 }
  const m = /⟨(metNote\w+)⟩\s*((?:⟨(?:space|metAugmentationDot)⟩\s*)*)/.exec(raw)
  if (m && TEMPO_NOTES[m[1]]) beat = { base: TEMPO_NOTES[m[1]], dots: (m[2].match(/metAugmentationDot/g) ?? []).length }
  if (qps > 0) {
    // qps — чверті за секунду; в ударах за хвилину: × 60 × (1/4) / довжину удару
    const beatLen = durValue(beat)
    tempo.bpm = Math.round((qps * 60 * beatLen.d) / (4 * beatLen.n))
    tempo.beat = formatDur(beat)
  }
  const words = raw
    .replace(/⟨[^⟩]*⟩/g, " ")
    .replace(/[(\[]?\s*[=≈~]?\s*(c\.\s*)?\d+(\.\d+)?\s*(-\s*\d+)?\s*[)\]]?/g, " ")
    .replace(/[=()]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (words) tempo.text = words
  return tempo.bpm || tempo.text ? tempo : undefined
}

function harmonyOf(el: XmlNode): string {
  const info = child(el, "harmonyInfo") ?? el
  const root = childText(info, "root")
  let name = childText(info, "name")
  if (root === "") return name
  name = name.replace(/^mi(?!n)/, "m").replace(/^ma(?!j)/, "maj")
  const base = childText(info, "base")
  return `${tpcName(Number(root))}${name}${base !== "" ? `/${tpcName(Number(base))}` : ""}`
}

// ── Проміжні дані ────────────────────────────────────────────────────────────

type Tup = { actual: number; normal: number; parent: Tup | null }

type Lyric = { text: string; syllabic: string; ticks: Frac }

/** Акорд чи пауза з файлу. */
type Rec = {
  voice: number
  onset: Frac
  /** Справжня довжина (з тріолями). */
  dur: Frac
  /** Записана тривалість; null — пауза на весь такт. */
  written: Dur | null
  tuplet: Tup | null
  pitches: string[]
  dk: (number | null)[]
  rest: boolean
  hidden: boolean
  grace: boolean
  /** Форшлаг-аподжатура (appoggiatura, grace4/16/32 — без риски): одиночний — довгий. */
  graceLong: boolean
  /** Нота не грає (<play>0</play> у MuseScore) — як підказка: малюється, не звучить. */
  cue: boolean
  /** Вид фермати (fermataShortAbove, fermataVeryLongBelow…). */
  fermataKind?: FermataKind
  /** Аплікатура й номери струн — по нотах акорду. */
  fing?: (string | null)[]
  strNo?: (number | null)[]
  /** Лад кожної висоти (табулатура MuseScore, <fret>). */
  fret?: (number | null)[]
  /** Форма голівки (<head>). */
  head?: NoteHead
  lyrics: Map<number, Lyric>
  slurStart: number
  slurStop: number
  art: Set<Articulation>
  /** Тремоло: риски (r8 — 1 … r64 — 4). */
  trem?: number
  /** Глісандо звідси до наступної ноти. */
  gl?: boolean
  beam: NoteEvent["bm"] | null
  stem: "up" | "down" | null
  order: number
}

/** Позначка над нотоносцем: динаміка, ремарка, буквений акорд, темп. */
type Mark = { onset: Frac; dyn?: string; txt?: string; harmony?: string; tempo?: Tempo; section?: string; fb?: string }

type StaffData = {
  recs: Rec[]
  marks: Mark[]
  repeat: boolean
  /** Повтор скількох тактів (%, 𝄎𝄎): 1, 2, 4. */
  repeatCount?: number
  /** Місцевий розмір нотоносця (18/16 проти 3/4 в інших): у скільки разів його такт довший. */
  stretch?: Frac
}

type At = { m: number; pos: Frac }

type Span = { kind: "hairpin" | "volta" | "pedal" | "ottava"; staff: number; start: At; end: At | null; up: boolean; numbers: number[]; ott?: number }

type PartDef = {
  name: string
  abbr: string
  program?: number
  kit: boolean
  transposing: boolean
  clefs: Clef[]
  /** Ліній у кожному нотоносці (StaffType <lines>), якщо не 5. */
  lines: (number | undefined)[]
  /** Нотоносці-табулатури (StaffType group="tablature"). */
  tab: boolean[]
  /** Строй інструмента (<StringData>: струни від басової, MIDI) — назви від першої (найтоншої) струни. */
  tuning?: string[]
}

type MeasureAttrs = {
  key?: { value: number; prio: number; mode?: "major" | "minor" }
  repStart?: boolean
  repEnd?: number
  bar?: Barline
  brk?: "line" | "page" | "section"
  text?: string
  /** Репетиційна позначка (RehearsalMark). */
  reh?: string
  /** Мітки й переходи такту (п. 67) — ролі визначаються, коли прочитано всю партитуру. */
  navs?: Nav[]
}

/**
 * Мітка (Marker) чи перехід (Jump) MuseScore. Мітка — лише ім'я (label); що це — сеньо, кода, Fine
 * чи «To Coda», — видно з переходів: jumpTo веде до сеньо, continueAt — до коди, playUntil — до Fine
 * або «To Coda» (коли після неї перехід продовжується з коди). Надпис-ремарка з переходом («D.S. al
 * Fine» простим текстом) — kind "text".
 */
type Nav =
  | { kind: "marker"; label: string; text: string }
  | { kind: "jump"; to: string; until: string; cont: string; rep: boolean }
  | { kind: "text"; nav: Navigation }

function navOf(el: XmlNode): Nav {
  if (el.name === "Jump") {
    return {
      kind: "jump",
      to: childText(el, "jumpTo"),
      until: childText(el, "playUntil"),
      cont: childText(el, "continueAt"),
      rep: childText(el, "playRepeats") === "1",
    }
  }
  return { kind: "marker", label: childText(el, "label"), text: (child(el, "text")?.text ?? "").trim() }
}

// ── Партії ───────────────────────────────────────────────────────────────────

function readPart(p: XmlNode): PartDef & { staves: number } {
  const inst = child(p, "Instrument")
  const staves = children(p, "Staff")
  const count = Math.max(1, staves.length)
  const kit =
    childText(inst, "useDrumset") === "1" ||
    staves.some((s) => child(s, "StaffType")?.attrs.group === "percussion")
  const clefs: Clef[] = []
  for (const c of children(inst, "clef")) {
    const n = Number(c.attrs.staff ?? 1)
    const clef = clefOf(c.text)
    if (clef && n >= 1) clefs[n - 1] = clef
  }
  staves.forEach((s, i) => {
    const def = clefOf(childText(s, "defaultClef") || childText(s, "defaultConcertClef"))
    if (def) clefs[i] = def
    // MuseScore 1.x: <cleflist><clef tick="0" idx="4"/>
    const first = children(child(s, "cleflist"), "clef").find((c) => Number(c.attrs.tick ?? 0) === 0)
    if (first?.attrs.idx) clefs[i] = CLEF_NUM[Number(first.attrs.idx)] ?? clefs[i]
  })
  for (let i = 0; i < count; i++) clefs[i] ??= kit ? "perc" : "G"
  if (kit) clefs.fill("perc")
  const program = Number(find(inst ?? p, "program")?.attrs.value ?? NaN)
  const name = plainText(inst && find(inst, "longName")) || childText(p, "trackName") || childText(inst, "trackName")
  return {
    name,
    abbr: plainText(inst && find(inst, "shortName")),
    program: Number.isFinite(program) && program >= 0 && program < 128 ? program : undefined,
    kit,
    transposing: Number(childText(inst, "transposeChromatic") || 0) !== 0,
    clefs,
    lines: staves.map((s) => {
      const n = Number(childText(child(s, "StaffType"), "lines"))
      return n > 0 && n !== 5 ? n : undefined
    }),
    tab: staves.map((s) => child(s, "StaffType")?.attrs.group === "tablature"),
    ...(() => {
      // Строй: <StringData><string>40</string>… — від басової струни; у Nota — від першої (найтоншої).
      const midis = children(child(inst, "StringData"), "string").map((x) => Number(x.text.trim())).filter((m) => Number.isFinite(m) && m > 0)
      const NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"]
      return midis.length ? { tuning: midis.reverse().map((m) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`) } : {}
    })(),
    staves: count,
  }
}

// ── Нотоносець ───────────────────────────────────────────────────────────────

type Ctx = {
  division: number
  starts: Frac[]
  lengths: Frac[]
  staff: number
  kit: boolean
  transposing: boolean
  /** Інструмент зі струнами й ладами (є <StringData>): ноти несуть <string>/<fret> — табулатура. */
  fretted: boolean
  staffData: StaffData[]
  attrs: MeasureAttrs[]
  /** Зміни ключа з такту (індекс — такт). */
  clefs: (Clef | undefined)[]
  /** Каподастр (<Capo>) цього нотоносця — перший увімкнений; лад. */
  capo: (fret: number) => void
  /** Ключ на самому початку нотоносця. */
  firstClef?: Clef
  spans: Span[]
  openSpans: Map<string, Span>
  /** MuseScore 5: де стоїть елемент з <eid> — для протяжних знаків у <SpannerMap>. */
  eids: Map<string, { start: At; end: At }>
  order: number
  /** Місцевий розмір нотоносця — діє до наступного <TimeSig>. */
  stretch: Frac
  report: ImportReport
  warned: Set<string>
}

function warnOnce(ctx: Ctx, text: string) {
  if (ctx.warned.has(text)) return
  ctx.warned.add(text)
  ctx.report.warnings.push(text)
}

/** Відносне місце <location> (<measures>, <fractions>) від точки at. */
function relative(ctx: Ctx, at: At, loc: XmlNode | undefined): At | null {
  if (!loc) return null
  const m = at.m + Number(childText(loc, "measures") || 0)
  const pos = add(at.pos, fracOf(childText(loc, "fractions")) ?? ZERO)
  return { m, pos }
}

function absOf(ctx: Ctx, at: At): Frac {
  const m = Math.max(0, Math.min(at.m, ctx.starts.length))
  const base = m < ctx.starts.length ? ctx.starts[m] : ctx.starts.length ? add(ctx.starts[m - 1], ctx.lengths[m - 1]) : ZERO
  return add(base, at.pos)
}

function readStaff(staffNode: XmlNode, ctx: Ctx) {
  const tupById = new Map<string, Tup>()
  // Кінець розділу буває й на рамці між тактами (VBox, HBox…) — тоді він після такту перед нею.
  let seen = -1
  for (const el of staffNode.children) {
    if (el.name === "Measure") seen++
    else if (seen >= 0 && /Box$/.test(el.name) && children(el, "LayoutBreak").some((lb) => childText(lb, "subtype") === "section")) {
      ;(ctx.attrs[seen] ??= {}).brk = "section"
    }
  }
  children(staffNode, "Measure").forEach((m, mi) => {
    if (mi >= ctx.lengths.length) return
    const data: StaffData = (ctx.staffData[mi] ??= { recs: [], marks: [], repeat: false })
    const attrs = (ctx.attrs[mi] ??= {})
    const eid = childText(m, "eid")
    if (eid) ctx.eids.set(eid, { start: { m: mi, pos: ZERO }, end: { m: mi + 1, pos: ZERO } })
    if (child(m, "startRepeat")) attrs.repStart = true
    const endRep = child(m, "endRepeat")
    if (endRep) attrs.repEnd = Number(endRep.text.trim()) || 2
    for (const lb of children(m, "LayoutBreak")) {
      const t = childText(lb, "subtype")
      // Кінець розділу важливіший за сторінку: від нього залежить, куди ведуть повтори й D.C.
      if (t === "section") attrs.brk = "section"
      else if (t === "page") attrs.brk = attrs.brk === "section" ? "section" : "page"
      else if (t === "line") attrs.brk ??= "line"
    }
    for (const el of m.children) if (el.name === "Marker" || el.name === "Jump") (attrs.navs ??= []).push(navOf(el))
    const voices = children(m, "voice")
    if (voices.length) voices.forEach((v, vi) => walk(v.children, vi, mi, data, attrs, ctx, tupById))
    else walk(m.children, 0, mi, data, attrs, ctx, tupById)
    if (cmp(ctx.stretch, frac(1)) !== 0) data.stretch = ctx.stretch
  })
}

/** Події одного голосу (MuseScore 3–4) або всього такту (MuseScore 2). */
function walk(
  elements: XmlNode[],
  voice0: number,
  mi: number,
  data: StaffData,
  attrs: MeasureAttrs,
  ctx: Ctx,
  tupById: Map<string, Tup>,
) {
  const length = ctx.lengths[mi]
  let pos: Frac = ZERO
  const stack: Tup[] = []
  let pendingArt: Articulation[] = []
  let pendingFermata: FermataKind | undefined
  const last = new Map<number, Rec>()
  const at = (): At => ({ m: mi, pos })
  const voiceOf = (el: XmlNode) => {
    const track = childText(el, "track")
    return track !== "" ? Number(track) % 4 : voice0
  }
  const openKey = (kind: string, voice: number) => `${ctx.staff}:${kind}:${voice}`

  for (const el of elements) {
    switch (el.name) {
      case "tick": {
        // MuseScore 2: абсолютне місце (перемикання на інший голос)
        const tick = Number(el.text.trim())
        if (Number.isFinite(tick)) pos = sub(frac(tick, ctx.division * 4), ctx.starts[mi])
        if (cmp(pos, ZERO) < 0) pos = ZERO
        break
      }
      case "location":
        pos = add(pos, fracOf(childText(el, "fractions")) ?? ZERO)
        break
      case "Tuplet": {
        const t: Tup = {
          actual: Number(childText(el, "actualNotes") || 3),
          normal: Number(childText(el, "normalNotes") || 2),
          parent: null,
        }
        if (el.attrs.id !== undefined) {
          // MuseScore 2: визначення з id, ноти посилаються на нього
          t.parent = tupById.get(childText(el, "Tuplet")) ?? null
          tupById.set(el.attrs.id, t)
        } else {
          t.parent = stack[stack.length - 1] ?? null
          stack.push(t)
        }
        break
      }
      case "endTuplet":
        stack.pop()
        break
      case "Chord":
      case "Rest": {
        const rec = readChordRest(el, voiceOf(el), mi, pos, length, stack, tupById, ctx)
        if (!rec) break
        const tick = childText(el, "tick")
        if (tick !== "") rec.onset = pos = sub(frac(Number(tick), ctx.division * 4), ctx.starts[mi])
        if (pendingArt.length && !rec.grace) {
          pendingArt.forEach((a) => rec.art.add(a))
          pendingArt = []
          if (pendingFermata) rec.fermataKind = pendingFermata
          pendingFermata = undefined
        }
        data.recs.push(rec)
        const eid = childText(el, "eid")
        if (eid) ctx.eids.set(eid, { start: { m: mi, pos }, end: { m: mi, pos: add(pos, rec.dur) } })
        last.set(rec.voice, rec)
        if (!rec.grace) pos = add(pos, rec.dur)
        break
      }
      case "TimeSig": {
        const n = Number(childText(el, "stretchN") || 1)
        const d = Number(childText(el, "stretchD") || 1)
        ctx.stretch = n > 0 && d > 0 ? frac(n, d) : frac(1)
        break
      }
      case "RepeatMeasure":
      case "MeasureRepeat": {
        data.repeat = true
        // Повтор одного такту — знаком (%); на 2 і 4 такти — нотами (знак займає кілька тактів).
        data.repeatCount = Number(childText(el, "subtype") || 1)
        pos = add(pos, length)
        break
      }
      case "Fermata": {
        pendingArt.push("fermata")
        pendingFermata = fermataKindOf(childText(el, "subtype"))
        break
      }
      case "Breath": {
        const sub1 = (childText(el, "subtype") || "").toLowerCase()
        last.get(voiceOf(el))?.art.add(sub1.includes("caesura") ? "caesura" : "breath")
        break
      }
      case "Dynamic": {
        const d = childText(el, "subtype") || plainText(child(el, "text"))
        if (DYNAMICS.test(d)) data.marks.push({ onset: pos, dyn: d })
        break
      }
      case "Tempo": {
        const tempo = tempoOf(el)
        if (tempo) data.marks.push({ onset: pos, tempo })
        break
      }
      case "StaffText":
      case "SystemText":
      case "Expression":
      case "PlayTechAnnotation": {
        const txt = plainText(child(el, "text"))
        // «D.S. al Fine», «Fine», «Кода» простим текстом — теж переходи й мітки: музикант їх виконує.
        const nav = navigationOf(txt)
        if (nav) (attrs.navs ??= []).push({ kind: "text", nav })
        else if (txt) data.marks.push({ onset: pos, txt })
        break
      }
      case "Capo": {
        // MuseScore 4.2+: <Capo><fretPosition>2</fretPosition>…; без fretPosition — 1-й лад, <active>0</active> — знято.
        // Лади нот MuseScore зберігає від каподастра, як і Nota (StringData::sortChordNotes: fret + capoFret).
        const fret = Number(child(el, "fretPosition")?.text.trim() ?? 1)
        if (child(el, "active")?.text.trim() !== "0" && fret > 0) ctx.capo(fret)
        break
      }
      case "Marker":
      case "Jump":
        // MuseScore 2 пише їх серед нот такту.
        ;(attrs.navs ??= []).push(navOf(el))
        break
      case "RehearsalMark": {
        // Репетиційна позначка — у рамці (NotaMeasure.reh).
        const txt = plainText(child(el, "text"))
        if (txt) attrs.reh ??= txt
        break
      }
      case "FiguredBass": {
        // Цифровка: рядки тексту згори вниз.
        const txt = (child(el, "text")?.text ?? "").replace(/\s+/g, " ").trim()
        if (txt) data.marks.push({ onset: pos, fb: txt })
        break
      }
      case "Harmony": {
        const h = harmonyOf(el)
        if (h) data.marks.push({ onset: pos, harmony: h })
        break
      }
      case "Clef": {
        // MuseScore 2.0x буває плутає concert/transposing; у нетранспонувальних партій видно transposing.
        const clef = clefOf(
          (ctx.transposing ? "" : childText(el, "transposingClefType")) || childText(el, "concertClefType") || childText(el, "subtype"),
        )
        if (!clef) break
        // На початку такту — з цього такту; зміна перед рискою чи посеред такту — з наступного.
        const target = cmp(pos, ZERO) === 0 ? mi : mi + 1
        if (target === 0) ctx.firstClef = clef
        else ctx.clefs[target] = clef
        break
      }
      case "KeySig": {
        if (childText(el, "custom") === "1") break
        const concert = childText(el, "concertKey")
        const acc = childText(el, "accidental")
        const sub1 = childText(el, "subtype")
        let key: MeasureAttrs["key"]
        if (concert !== "") key = { value: Number(concert), prio: 0 }
        else if (acc !== "") key = { value: Number(acc), prio: ctx.transposing ? 2 : 1 }
        else if (/^-?\d$/.test(sub1)) key = { value: Number(sub1), prio: 3 }
        if (!key || !Number.isFinite(key.value) || Math.abs(key.value) > 7) break
        const mode = childText(el, "mode")
        if (mode === "minor" || mode === "major") key.mode = mode
        const target = cmp(pos, ZERO) === 0 ? mi : mi + 1
        const a = target === mi ? attrs : (ctx.attrs[target] ??= {})
        if (!a.key || key.prio < a.key.prio) a.key = key
        break
      }
      case "BarLine": {
        if (cmp(pos, ZERO) === 0 && cmp(length, ZERO) > 0) break
        const t = childText(el, "subtype")
        const bar = childText(el, "visible") === "0" ? "none" : BARLINES[t]
        if (bar) attrs.bar ??= bar
        break
      }
      case "HairPin":
      case "Volta":
        // MuseScore 2: початок протяжного знака з id, кінець — <endSpanner id>
        if (el.attrs.id !== undefined) {
          const span = startSpan(el.name, el, at(), ctx)
          if (span) ctx.openSpans.set(`id:${ctx.staff}:${el.attrs.id}`, span)
        }
        break
      case "endSpanner": {
        const span = ctx.openSpans.get(`id:${ctx.staff}:${el.attrs.id}`)
        if (span) {
          span.end = at()
          ctx.openSpans.delete(`id:${ctx.staff}:${el.attrs.id}`)
        }
        break
      }
      case "Spanner": {
        const type = el.attrs.type
        if (type !== "HairPin" && type !== "Volta" && type !== "Pedal" && type !== "Ottava") break
        const key = openKey(type, voiceOf(el))
        const body = child(el, type)
        if (body) {
          const span = startSpan(type, body, at(), ctx)
          if (span) {
            span.end = relative(ctx, at(), child(child(el, "next"), "location"))
            ctx.openSpans.set(key, span)
          }
        } else if (child(el, "prev")) {
          // Кінець — до того знака, що почався там, куди вказує <prev> (вольти бувають вкладені одна
          // в одну — остання відкрита тоді не та). Кінець, уже відомий з <next>, лишається.
          const from = relative(ctx, at(), child(child(el, "prev"), "location"))
          const kind = type === "HairPin" ? "hairpin" : type === "Volta" ? "volta" : type === "Pedal" ? "pedal" : "ottava"
          const same = from
            ? ctx.spans.findLast((sp) => sp.kind === kind && sp.staff === ctx.staff && sp.start.m === from.m && cmp(sp.start.pos, from.pos) === 0)
            : undefined
          const span = same ?? ctx.openSpans.get(key)
          if (span && !span.end) span.end = at()
          if (!same || ctx.openSpans.get(key) === same) ctx.openSpans.delete(key)
        }
        break
      }
    }
  }
}

function startSpan(type: string, body: XmlNode, start: At, ctx: Ctx): Span | null {
  if (type === "HairPin") {
    const sub1 = childText(body, "subtype") || "0"
    const up = !/^(1|3)$|decresc|dim/i.test(sub1)
    const span: Span = { kind: "hairpin", staff: ctx.staff, start, end: null, up, numbers: [] }
    ctx.spans.push(span)
    return span
  }
  if (type === "Pedal") {
    const span: Span = { kind: "pedal", staff: ctx.staff, start, end: null, up: false, numbers: [] }
    ctx.spans.push(span)
    return span
  }
  if (type === "Ottava") {
    const span: Span = { kind: "ottava", staff: ctx.staff, start, end: null, up: false, numbers: [], ott: ottavaOf(childText(body, "subtype") || "8va") }
    ctx.spans.push(span)
    return span
  }
  if (type === "Volta") {
    const numbers = (childText(body, "endings") || childText(body, "beginText") || "1")
      .split(/[,\s.]+/)
      .map(Number)
      .filter((x) => x > 0)
    const span: Span = { kind: "volta", staff: ctx.staff, start, end: null, up: false, numbers: numbers.length ? numbers : [1] }
    ctx.spans.push(span)
    return span
  }
  return null
}

function readChordRest(
  el: XmlNode,
  voice: number,
  mi: number,
  pos: Frac,
  length: Frac,
  stack: Tup[],
  tupById: Map<string, Tup>,
  ctx: Ctx,
): Rec | null {
  const type = childText(el, "durationType")
  const dots = Math.min(3, Number(childText(el, "dots") || 0))
  let written: Dur | null
  let value: Frac
  if (type === "measure" || type === "") {
    written = null
    const d = child(el, "duration")
    value = fracOf(d?.text) ?? (d?.attrs.z ? frac(Number(d.attrs.z), Number(d.attrs.n) || 4) : length)
    if (el.name === "Chord") {
      // Акорд на весь такт (буває після імпорту) — записуємо звичайною тривалістю.
      written = durOfValue(value) ?? { base: 1, dots: 0 }
    }
  } else {
    if (!(type in TYPE_BASE)) warnOnce(ctx, `Незнайома тривалість «${type}» — замінено чвертю`)
    if (type === "128th" || type === "256th") warnOnce(ctx, "Тривалості, коротші за 1/64, записано як 1/64")
    written = { base: TYPE_BASE[type] ?? 4, dots }
    value = TYPE_VALUE[type] ? mul(TYPE_VALUE[type], durValue({ base: 1, dots })) : durValue(written)
  }
  const ref = childText(el, "Tuplet")
  const tuplet = (ref !== "" ? tupById.get(ref) : undefined) ?? stack[stack.length - 1] ?? null
  // Місцевий розмір: ноти нотоносця стиснуті до спільного такту.
  let dur = mul(value, frac(ctx.stretch.d, ctx.stretch.n))
  for (let t: Tup | null = tuplet; t; t = t.parent) dur = mul(dur, frac(t.normal, t.actual))
  const grace = el.children.some((c) => /^(acciaccatura|appoggiatura|grace\d+(after)?)$/.test(c.name))
  const graceLong = el.children.some((c) => /^(appoggiatura|grace(4|16|32))$/.test(c.name))

  const pitches: string[] = []
  const dk: (number | null)[] = []
  if (el.name === "Chord") {
    for (const n of children(el, "Note")) {
      const midi = Number(childText(n, "pitch"))
      if (!Number.isFinite(midi)) continue
      const tie =
        !!child(n, "Tie") ||
        children(n, "Spanner").some((s) => s.attrs.type === "Tie" && (!!child(s, "Tie") || !!child(s, "next")))
      const acc = child(n, "Accidental")
      const force = !!acc && (childText(acc, "role") === "1" || childText(acc, "bracket") !== "" && childText(acc, "bracket") !== "0")
      if (ctx.kit) {
        const { pos: place, dk: key } = drumPos(midi)
        pitches.push(`${place}${tie ? "~" : ""}`)
        dk.push(key ?? null)
      } else {
        const tpc = childText(n, "tpc")
        pitches.push(pitchOf(midi, tpc !== "" ? Number(tpc) : null, tie, force))
        dk.push(null)
      }
    }
  }
  const rest = !pitches.length
  if (rest && grace) return null
  // Нота, яку MuseScore не грає (<play>0</play> у всіх нотах акорду), — підказка; голівка — з першої ноти.
  const noteEls = children(el, "Note")
  const cue = noteEls.length > 0 && noteEls.every((n) => childText(n, "play") === "0")
  const headText = noteEls.length ? childText(noteEls[0], "head") : ""
  const head: NoteHead | undefined = ctx.kit ? undefined : noteEls[0] && childText(noteEls[0], "hasParentheses") === "1" ? "paren" : MSCORE_HEAD[headText]

  const lyrics = new Map<number, Lyric>()
  for (const ly of children(el, "Lyrics")) {
    const text = plainText(child(ly, "text"))
    if (!text) continue
    const no = Number(childText(ly, "no") || 0)
    const ticksF = fracOf(childText(ly, "ticks_f"))
    const ticks = ticksF ?? frac(Number(childText(ly, "ticks") || 0), ctx.division * 4)
    lyrics.set(no + 1, { text, syllabic: childText(ly, "syllabic") || "single", ticks })
  }

  let slurStart = 0
  let slurStop = 0
  for (const s of children(el, "Slur")) {
    if (s.attrs.type === "start") slurStart++
    else if (s.attrs.type === "stop") slurStop++
  }
  for (const s of children(el, "Spanner")) {
    if (s.attrs.type !== "Slur") continue
    if (child(s, "Slur") || child(s, "next")) slurStart++
    else if (child(s, "prev")) slurStop++
  }

  const art = new Set<Articulation>()
  let fermataKind: FermataKind | undefined
  for (const a of [...children(el, "Articulation"), ...children(el, "Ornament"), ...children(el, "Fermata")]) {
    const sub = childText(a, "subtype") || a.name
    for (const x of articulationsOf(sub)) art.add(x)
    if (/fermata/i.test(sub)) fermataKind ??= fermataKindOf(sub)
  }
  const arpSub = childText(child(el, "Arpeggio"), "subtype")
  // Арпеджіо MuseScore: 0 — звичайне, 1 — вгору, 2 — вниз, 3 — дужка (без арпеджіо).
  if (child(el, "Arpeggio")) art.add(arpSub === "2" || /down/i.test(arpSub) ? "arpeggioDown" : arpSub === "3" || /bracket/i.test(arpSub) ? "nonArpeggio" : "arpeggio")
  const chordLine = childText(child(el, "ChordLine"), "subtype").toLowerCase()
  const jazz = ({ "1": "falloff", fall: "falloff", "2": "doit", doit: "doit", "3": "plop", plop: "plop", "4": "scoop", scoop: "scoop" } as Record<string, Articulation>)[chordLine]
  if (jazz) art.add(jazz)
  // Тремоло на одній ноті: r8 — одна риска … r64 — чотири (c8…c64 — між двома нотами, не беремо).
  const tremSub = childText(child(el, "Tremolo"), "subtype")
  if (/buzz/i.test(tremSub)) art.add("flutter")
  // Аплікатура й номери струн (<Fingering> у нотах; номер струни — стиль «string number»).
  const fingers: (string | null)[] = []
  const strs: (number | null)[] = []
  const frets: (number | null)[] = []
  for (const n of children(el, "Note")) {
    let f: string | null = null
    let st: number | null = null
    for (const fg of children(n, "Fingering")) {
      const text = plainText(child(fg, "text"))
      const style = childText(fg, "style").toLowerCase()
      if (/string/.test(style) && /^\d+$/.test(text)) st = Number(text)
      else if (text) f = text
    }
    // Табулатура MuseScore (гітара): <string> — від першої (найтоншої) струни з 0, <fret> — лад.
    const tabString = childText(n, "string")
    const tabFret = childText(n, "fret")
    if (ctx.fretted && tabString !== "" && tabFret !== "" && Number(tabString) >= 0) {
      st = Number(tabString) + 1
      frets.push(Number(tabFret))
    } else frets.push(null)
    fingers.push(f)
    strs.push(st)
  }
  const tremMatch = /^r(8|16|32|64)$/.exec(tremSub)
  const trem = tremMatch ? { "8": 1, "16": 2, "32": 3, "64": 4 }[tremMatch[1] as "8" | "16" | "32" | "64"] : undefined
  const gl = children(el, "Note").some((n) => children(n, "Spanner").some((sp) => sp.attrs.type === "Glissando" && (!!child(sp, "Glissando") || !!child(sp, "next"))))
  const beamText = childText(el, "BeamMode")
  const beam: Rec["beam"] =
    beamText === "begin" ? "start" : beamText === "mid" || beamText === "end" ? "mid" : beamText === "no" || beamText === "nobeam" ? "none" : null
  const stemText = childText(el, "StemDirection")
  return {
    voice,
    onset: pos,
    dur: grace ? ZERO : dur,
    written,
    tuplet,
    pitches,
    dk,
    rest,
    hidden: childText(el, "visible") === "0",
    grace,
    graceLong,
    cue,
    ...(head ? { head } : {}),
    ...(fermataKind ? { fermataKind } : {}),
    ...(fingers.some(Boolean) ? { fing: fingers } : {}),
    ...(strs.some((x) => x != null) ? { strNo: strs } : {}),
    ...(frets.some((x) => x != null) ? { fret: frets } : {}),
    lyrics,
    slurStart,
    slurStop,
    art,
    ...(trem ? { trem } : {}),
    ...(gl ? { gl } : {}),
    beam,
    stem: stemText === "up" || stemText === "1" ? "up" : stemText === "down" || stemText === "2" ? "down" : null,
    order: ctx.order++,
  }
}

// ── Складання подій голосу ───────────────────────────────────────────────────

type Built = { event: NoteEvent | RestEvent; rec: Rec; onset: Frac }

function rootOf(t: Tup | null): Tup | null {
  while (t?.parent) t = t.parent
  return t
}

/** Акорди й паузи одного голосу такту → події Nota (дірки — паузами, тріолі — групами). */
function buildVoice(recs: Rec[], length: Frac, hiddenGaps: boolean, ctx: Ctx): { events: NotaEvent[]; built: Built[] } {
  const sorted = [...recs].sort((a, b) => cmp(a.onset, b.onset) || a.order - b.order)
  const events: NotaEvent[] = []
  const built: Built[] = []
  let pos: Frac = ZERO
  let group: { root: Tup; ev: TupletEvent } | null = null

  const gap = (from: Frac, to: Frac) => {
    group = null
    for (const d of alignedDurations(from, to)) {
      const rest: RestEvent = { d: formatDur(d), r: true }
      if (hiddenGaps) rest.hide = true
      events.push(rest)
    }
  }

  for (const r of sorted) {
    if (!r.grace && cmp(r.onset, pos) < 0) {
      // Накладка (дві події на одному місці голосу) — другу пропускаємо, щоб такт сходився.
      warnOnce(ctx, "Накладені події в одному голосі пропущено")
      continue
    }
    if (!r.grace && cmp(r.onset, pos) > 0) {
      gap(pos, r.onset)
      pos = r.onset
    }
    let d = r.written
    const root = rootOf(r.tuplet)
    if (d && r.tuplet && r.tuplet !== root) {
      // Вкладена тріоль (тріоль у тріолі): Nota так не пише — тривалість внутрішньої спрощуємо.
      let inner = durValue(d)
      for (let t: Tup | null = r.tuplet; t && t !== root; t = t.parent) inner = mul(inner, frac(t.normal, t.actual))
      d = durOfValue(inner) ?? d
      warnOnce(ctx, "Вкладені тріолі спрощено")
    }
    let event: NoteEvent | RestEvent
    if (r.rest) {
      event = { d: d ? formatDur(d) : "m", r: true }
      if (r.hidden) (event as RestEvent).hide = true
    } else {
      const n: NoteEvent = { d: formatDur(d ?? { base: 4, dots: 0 }), n: r.pitches }
      if (r.dk.some((x) => x != null)) n.dk = r.dk
      if (r.grace) n.grace = r.graceLong ? "long" : true
      if (r.cue) n.cue = true
      if (r.head) n.head = r.head
      if (r.fing) n.fing = r.fing
      if (r.strNo) n.strNo = r.strNo
      if (r.fret) n.fret = r.fret
      if (r.stem) n.stem = r.stem
      if (r.trem) n.trem = r.trem
      if (r.gl) n.gl = true
      event = n
    }
    if (r.art.size) event.art = [...r.art]
    if (r.fermataKind && r.art.has("fermata")) event.fermataKind = r.fermataKind
    if (root && d) {
      if (!group || group.root !== root) {
        group = { root, ev: { tup: [root.actual, root.normal], e: [] } }
        events.push(group.ev)
      }
      group.ev.e.push(event)
    } else {
      if (!r.grace) group = null
      events.push(event)
    }
    built.push({ event, rec: r, onset: r.onset })
    if (!r.grace) pos = add(r.onset, r.dur)
  }
  if (cmp(pos, length) < 0 && events.length) gap(pos, length)
  settleGraces(events)
  return { events, built }
}

/**
 * Нотоносець зі своїм розміром (18/16 під 3/4): голос складаємо в його власному
 * часі й загортаємо в одну «тріоль» 3:2 — так такт сходиться з рештою партитури.
 */
function buildStretched(recs: Rec[], length: Frac, stretch: Frac, hiddenGaps: boolean, ctx: Ctx): { events: NotaEvent[]; built: Built[] } {
  const local = recs.map((r) => ({ ...r, onset: mul(r.onset, stretch), dur: mul(r.dur, stretch) }))
  const localLen = mul(length, stretch)
  const { events, built } = buildVoice(local, localLen, hiddenGaps, ctx)
  const back = frac(stretch.d, stretch.n)
  const shifted = built.map((b) => ({ ...b, onset: mul(b.onset, back) }))
  if (events.some((e) => "tup" in e) || stretch.n > 99 || stretch.d > 99) {
    warnOnce(ctx, "Місцевий розмір нотоносця з тріолями всередині спрощено")
    return { events, built: shifted }
  }
  const inner: (NoteEvent | RestEvent)[] = []
  for (const e of events as (NoteEvent | RestEvent)[]) {
    if (e.d !== "m") inner.push(e)
    else for (const d of alignedDurations(ZERO, localLen)) inner.push({ ...e, d: formatDur(d) })
  }
  return { events: [{ tup: [stretch.n, stretch.d], e: inner }], built: shifted }
}

function lyricText(ly: Lyric, extend: boolean): string {
  const hyphen = ly.syllabic === "begin" || ly.syllabic === "middle"
  return `${ly.text}${hyphen ? "-" : ""}${!hyphen && extend ? "_" : ""}`
}

/** Подія, що звучить у момент onset (або найближча після). */
function eventAt<T extends { onset: Frac }>(list: T[], onset: Frac): T | undefined {
  let best: T | undefined
  for (const x of list) {
    if (cmp(x.onset, onset) <= 0) best = x
    else {
      if (!best) best = x
      break
    }
  }
  return best
}

/** Остання подія, що почалась раніше за onset. */
function eventBefore<T extends { onset: Frac }>(list: T[], onset: Frac): T | undefined {
  let best: T | undefined
  for (const x of list) if (cmp(x.onset, onset) < 0) best = x
  return best
}

// ── Збирання партитури ───────────────────────────────────────────────────────

const PLACEHOLDERS = /^(untitled score|title|subtitle|composer|composer\s*\/\s*arranger|lyricist|arranger|без назви)$/i

export function importMscx(xml: string, report: ImportReport = { warnings: [] }): NotaDoc {
  const doc = parseXml(prepText(xml))
  const root = doc.children.find((c) => c.name === "museScore")
  if (!root) throw new Error("Це не файл MuseScore: немає <museScore>")
  const version = Number(root.attrs.version || 0)
  // MuseScore 1.x пише партитуру просто в <museScore>, без <Score>
  const score = child(root, "Score") ?? (child(root, "Part") ? root : undefined)
  if (!score) throw new Error("У файлі MuseScore немає партитури")
  if (version && version < 2) {
    report.warnings.push("Файл MuseScore 1.x читається наближено — краще відкрити його в новішому MuseScore і зберегти")
  }
  const division = Number(childText(score, "Division") || 480) || 480

  // Партії й нотоносці (визначення — у <Part>, ноти — у <Staff id> після них)
  const partDefs = children(score, "Part").map(readPart)
  if (!partDefs.length) throw new Error("У файлі MuseScore немає жодної партії")
  const staffOwner: number[] = []
  partDefs.forEach((p, pi) => {
    for (let s = 0; s < p.staves; s++) staffOwner.push(pi)
  })
  const totalStaves = staffOwner.length
  const staffNodes: (XmlNode | undefined)[] = []
  let nextId = 0
  for (const s of children(score, "Staff")) {
    const id = Number(s.attrs.id || 0)
    const idx = id > 0 ? id - 1 : nextId
    nextId = idx + 1
    if (idx < totalStaves) staffNodes[idx] = s
  }
  const first = staffNodes.find(Boolean)
  if (!first) throw new Error("У файлі MuseScore немає нот")

  // Довжини тактів і розміри — за першим нотоносцем.
  const lengths: Frac[] = []
  const times: (string | undefined)[] = []
  const timeLens: Frac[] = []
  let timeLen = frac(1)
  for (const m of children(first, "Measure")) {
    const ts = [...children(m, "TimeSig"), ...children(m, "voice").flatMap((v) => children(v, "TimeSig"))][0]
    let time: string | undefined
    if (ts) {
      const n = Number(childText(ts, "sigN") || childText(ts, "nom1") || 0)
      const d = Number(childText(ts, "sigD") || childText(ts, "den") || 0)
      const sn = Number(childText(ts, "stretchN") || 1)
      const sd = Number(childText(ts, "stretchD") || 1)
      if (n > 0 && d > 0 && sn > 0 && sd > 0 && sn !== sd) {
        // Місцевий розмір першого нотоносця: спільний такт — у stretch разів коротший.
        timeLen = mul(frac(n, d), frac(sd, sn))
        time = `${timeLen.n}/${timeLen.d}`
      } else if (n > 0 && d > 0) {
        timeLen = frac(n, d)
        const sub1 = childText(ts, "subtype")
        // Складений розмір MuseScore: <textN>3+2</textN> над sigN = 5.
        const textN = childText(ts, "textN").trim()
        const additive = /^\d+(\+\d+)+$/.test(textN) && textN.split("+").reduce((a, x) => a + Number(x), 0) === n
        time = sub1 === "1" && n === 4 && d === 4 ? "C" : sub1 === "2" && n === 2 && d === 2 ? "C|" : additive ? `${textN}/${d}` : `${n}/${d}`
      }
    }
    times.push(time)
    timeLens.push(timeLen)
    const len = fracOf(m.attrs.len)
    lengths.push(len && cmp(len, ZERO) > 0 ? len : timeLen)
  }
  if (!lengths.length) throw new Error("У файлі MuseScore немає тактів")
  const starts: Frac[] = []
  let acc: Frac = ZERO
  for (const l of lengths) {
    starts.push(acc)
    acc = add(acc, l)
  }

  // Нотоносці
  const staffData: StaffData[][] = []
  const clefChanges: (Clef | undefined)[][] = []
  const capoAt: (number | undefined)[] = []
  const initialClefs: Clef[] = []
  const attrs: MeasureAttrs[] = []
  const spans: Span[] = []
  const warned = new Set<string>()
  const eids = new Map<string, { start: At; end: At }>()
  let order = 0
  for (let s = 0; s < totalStaves; s++) {
    const part = partDefs[staffOwner[s]]
    const ctx: Ctx = {
      division,
      starts,
      lengths,
      staff: s,
      kit: part.kit,
      transposing: part.transposing,
      fretted: !!part.tuning,
      staffData: (staffData[s] = []),
      attrs,
      clefs: (clefChanges[s] = []),
      capo: (fret: number) => void (capoAt[s] ??= fret),
      spans,
      openSpans: new Map(),
      eids,
      order,
      stretch: frac(1),
      report,
      warned,
    }
    const node = staffNodes[s]
    if (node) readStaff(node, ctx)
    order = ctx.order
    // Ключ на початку: з першого такту, інакше — типовий для інструмента.
    const local = s - staffOwner.indexOf(staffOwner[s])
    initialClefs[s] = part.kit ? "perc" : (ctx.firstClef ?? part.clefs[local] ?? "G")
  }

  const ctxAll: Ctx = {
    division,
    starts,
    lengths,
    staff: 0,
    kit: false,
    transposing: false,
    fretted: false,
    staffData: [],
    capo: () => {},
    attrs,
    clefs: [],
    spans,
    openSpans: new Map(),
    eids,
    order,
    stretch: frac(1),
    report,
    warned,
  }

  // MuseScore 5: вольти й вилки — окремим списком, з посиланнями на такти й акорди.
  for (const el of child(score, "SpannerMap")?.children ?? []) {
    const from = eids.get(childText(el, "startElement"))
    const to = eids.get(childText(el, "endElement"))
    if (!from) continue
    const staff = Math.floor(Number(childText(el, "track") || 0) / 4)
    const span = startSpan(el.name, el, from.start, { ...ctxAll, staff })
    if (span) span.end = to?.end ?? null
  }

  // Вольти: номери проходів для кожного такту. Вольта у вольті (MuseScore дозволяє вкладати) —
  // такт грається лише на проходах, спільних для всіх вольт над ним; однакові копії (на кожному
  // нотоносці чи рядку) нічого не міняють.
  const endings: (number[] | undefined)[] = []
  for (const sp of spans.filter((x) => x.kind === "volta")) {
    const from = absOf(ctxAll, sp.start)
    const to = sp.end ? absOf(ctxAll, sp.end) : add(from, lengths[sp.start.m] ?? frac(1))
    starts.forEach((st, mi) => {
      if (cmp(st, from) < 0 || cmp(st, to) >= 0) return
      const prev = endings[mi]
      endings[mi] = prev ? prev.filter((x) => sp.numbers.includes(x)) : [...new Set(sp.numbers)]
    })
  }

  const measures: NotaMeasure[] = []
  const melisma = new Map<string, Frac>()
  const timeline: { event: NoteEvent | RestEvent; onset: Frac }[][] = Array.from({ length: totalStaves }, () => [])
  /** Усі події нотоносця (усі голоси) — для октавних ліній. */
  const everyEvent: { event: NoteEvent | RestEvent; onset: Frac }[][] = Array.from({ length: totalStaves }, () => [])
  const curClefs = [...initialClefs]
  let prevTime = ""
  let baseTime = "4/4"
  let prevKey: number | undefined
  let prevMode: string | undefined
  let tooLong = 0

  for (let mi = 0; mi < lengths.length; mi++) {
    const nm: NotaMeasure = { s: [] }
    const a = attrs[mi] ?? {}
    const length = lengths[mi]
    // Розмір. Такт, коротший за розмір, — неповний (затакт); довший (каденція) — окремим розміром на цей такт.
    if (times[mi]) baseTime = times[mi]!
    let time = baseTime
    const cmpLen = cmp(length, timeLens[mi])
    if (cmpLen > 0) {
      const unit = timeLens[mi].d
      const beats = mul(length, frac(unit))
      if (beats.d === 1 && beats.n <= 99) time = `${beats.n}/${unit}`
      else tooLong++
    } else if (cmpLen < 0) nm.pickup = true
    if (time !== prevTime || mi === 0) nm.time = time
    prevTime = time

    if (a.key !== undefined && (a.key.value !== prevKey || (a.key.mode ?? "major") !== (prevMode ?? "major"))) {
      nm.key = a.key.value
      if (a.key.mode) nm.mode = a.key.mode
      prevKey = a.key.value
      prevMode = a.key.mode
    }
    if (mi === 0 && nm.key === undefined) {
      nm.key = 0
      prevKey = 0
    }
    if (a.repStart) nm.repStart = true
    if (a.repEnd) nm.repEnd = a.repEnd
    if (a.bar) nm.bar = a.bar
    if (a.brk) nm.brk = a.brk
    if (a.reh) nm.reh = a.reh
    if (endings[mi]) nm.ending = endings[mi]
    // Повтор такту (%) на всіх нотоносцях — знаком; лише на деяких — копією нот (нижче).
    const signRepeat =
      measures.length > 0 && staffData.every((sd) => sd[mi]?.repeat && (sd[mi]?.repeatCount ?? 1) === 1 && !sd[mi]?.recs.length)
    if (signRepeat) nm.mrpt = 1

    for (let s = 0; s < totalStaves; s++) {
      const data = staffData[s][mi]
      const sm: StaffMeasure = { v: [] }
      const clef = mi > 0 ? clefChanges[s][mi] : undefined
      if (clef && clef !== curClefs[s]) {
        sm.clef = clef
        curClefs[s] = clef
      }
      nm.s[s] = sm
      if (signRepeat) {
        sm.v = [[{ d: "m", r: true }]]
        continue
      }
      if (data?.repeat && measures.length && !data.recs.length) {
        // Повтор такту (%) — копія попереднього такту цього нотоносця.
        sm.v = JSON.parse(JSON.stringify(measures[measures.length - 1].s[s].v, (k, v) => (k === "l" ? undefined : v)))
        continue
      }
      const recs = data?.recs ?? []
      const voiceIds = [...new Set(recs.map((r) => r.voice))].sort((x, y) => x - y)
      let main: Built[] = []
      if (!voiceIds.includes(0)) sm.v.push([{ d: "m", r: true }])
      for (const vid of voiceIds) {
        const vRecs = recs.filter((r) => r.voice === vid)
        const second = sm.v.length > 0
        // Другий голос лише з паузами (зазвичай невидимими) — зайвий.
        if (second && vRecs.every((r) => r.rest)) continue
        const { events, built } = data?.stretch
          ? buildStretched(vRecs, length, data.stretch, second, ctxAll)
          : buildVoice(vRecs, length, second, ctxAll)
        if (!events.length) continue
        sm.v.push(events)
        if (vid === 0) main = built
        for (const b of built) if (!b.rec.grace) everyEvent[s].push({ event: b.event, onset: add(starts[mi], b.onset) })
        applyLyricsAndSlurs(built, `${s}:${vid}`, starts[mi], melisma)
        applyBeams(built)
      }
      if (!sm.v.length) sm.v.push([{ d: "m", r: true }])

      // Динаміка, ремарки, буквені акорди, темп — до подій першого голосу.
      const targets = main.filter((b) => !b.rec.grace)
      for (const b of targets) timeline[s].push({ event: b.event, onset: add(starts[mi], b.onset) })
      for (const mark of data?.marks ?? []) {
        const target = eventAt(targets, mark.onset)?.event
        if (mark.tempo) {
          if (cmp(mark.onset, ZERO) === 0 || !target) nm.tempo ??= mark.tempo
          else target.tempo ??= mark.tempo
        }
        if (mark.section) nm.text = nm.text ? `${nm.text} ${mark.section}` : mark.section
        if (!target) continue
        if (mark.dyn) target.dyn = mark.dyn
        if (mark.txt) target.txt = target.txt ? `${target.txt} ${mark.txt}` : mark.txt
        if (mark.fb && "n" in target) (target as NoteEvent).fb = mark.fb
        if (mark.harmony) {
          const note = eventAt(
            targets.filter((t) => !t.rec.rest),
            mark.onset,
          )?.event as NoteEvent | undefined
          if (note && !note.h) note.h = mark.harmony
        }
      }
    }
    measures.push(nm)
  }
  if (tooLong) report.warnings.push(`Тактів, довших за будь-який розмір: ${tooLong}`)

  // Вилки: початок — на події, де починається, кінець — на останній події перед кінцем.
  const hairpins = spans
    .filter((x) => x.kind === "hairpin")
    .sort((x, y) => cmp(absOf(ctxAll, x.start), absOf(ctxAll, y.start)))
  for (const hp of hairpins) {
    const list = timeline[hp.staff] ?? []
    const from = absOf(ctxAll, hp.start)
    const start = eventAt(list, from)
    if (!start) continue
    if (start.event.hp === "!") {
      const prev = eventBefore(list, start.onset)
      if (prev && !prev.event.hp) prev.event.hp = "!"
    }
    start.event.hp = hp.up ? "<" : ">"
    if (!hp.end) continue
    const end = eventBefore(list, absOf(ctxAll, hp.end))
    if (end && end !== start && !end.event.hp) end.event.hp = "!"
    // вилка, що кінчається до наступної події, — над однією нотою
    else if (end === start) start.event.hp = hp.up ? "<!" : ">!"
  }

  // Педаль: натиснути на події початку, відпустити на події кінця (чи останній перед ним).
  for (const sp of spans.filter((x) => x.kind === "pedal")) {
    const list = timeline[sp.staff] ?? []
    const start = eventAt(list, absOf(ctxAll, sp.start))
    if (start) start.event.ped = start.event.ped === "u" ? "c" : "d"
    if (!sp.end) continue
    const endAt = absOf(ctxAll, sp.end)
    const end = eventAt(list, endAt) ?? eventBefore(list, endAt)
    if (end && end !== start) end.event.ped = end.event.ped === "d" ? "c" : "u"
  }
  // Октавні лінії: <pitch> у MuseScore — те, що звучить; у Nota під лінією — як записано.
  for (const sp of spans.filter((x) => x.kind === "ottava")) {
    const from = absOf(ctxAll, sp.start)
    const to = sp.end ? absOf(ctxAll, sp.end) : null
    const ott = sp.ott ?? 1
    for (const it of everyEvent[sp.staff] ?? []) {
      if (cmp(it.onset, from) < 0 || (to && cmp(it.onset, to) >= 0)) continue
      if (!("n" in it.event)) continue
      const ev = it.event as NoteEvent
      if (ev.ott) continue
      ev.ott = ott
      ev.n = ev.n.map((t) => {
        const pp = parsePitch(t)
        return pp ? formatPitch({ ...pp, octave: pp.octave - ott }) : t
      })
    }
  }

  applyNavigation(attrs, measures)

  // Кінцева риска в останньому такті — типова, окремо її не пишемо.
  const lastMeasure = measures[measures.length - 1]
  if (lastMeasure?.bar === "final") delete lastMeasure.bar

  const parts: NotaPart[] = partDefs.map((p, i) => {
    const first = staffOwner.indexOf(i)
    return {
      id: `P${i + 1}`,
      name: p.name.trim(),
      ...(p.abbr ? { abbr: p.abbr } : {}),
      ...(p.kit ? { kit: true, program: DRUM_KITS.some((k) => k.program === p.program) ? p.program : 0 } : p.program !== undefined ? { program: p.program } : {}),
      // <pitch> у MuseScore — завжди концертна висота (те, що звучить); транспонування
      // інструмента (transposeChromatic) міняє лише показ. Тож партія звучить як записано —
      // і там, де типово інакше (контрабас, бас-гітари), це треба сказати явно.
      ...(!p.kit && defaultSounds(p.program ?? 0) !== 0 ? { sounds: 0 } : {}),
      // Гітара: концертні висоти — не «гітарні ноти октавою вище» навіть у звичайному скрипковому
      // ключі (lib/nota/instruments.ts guitarNotation).
      ...(!p.kit && baseProgram(p.program ?? 0) >= 24 && baseProgram(p.program ?? 0) <= 31 ? { concert: true } : {}),
      // Табулатура — поки окремим нотоносцем «лише табулатура» (з ключем гітари); foldTabStaves поверне її
      // до нотного нотоносця з тими самими нотами (MuseScore зберігає пов'язані нотоносці нотами вдруге).
      staves: initialClefs
        .slice(first, first + p.staves)
        .map((clef, k) => {
          const capo = capoAt.slice(first, first + p.staves).find((c) => c !== undefined)
          return p.tab[k] ? { clef: "G8" as Clef, tab: { ...(p.tuning ? { tuning: p.tuning } : {}), ...(capo ? { capo } : {}), only: true } } : { clef, ...(p.lines[k] ? { lines: p.lines[k] } : {}) }
        }),
    }
  })

  // Назва й автори: з метаданих і з рамки над нотами (там те, що бачить читач).
  const tags = new Map<string, string>()
  for (const t of children(score, "metaTag")) {
    const v = t.text.trim()
    if (t.attrs.name && v && !PLACEHOLDERS.test(v)) tags.set(t.attrs.name, v)
  }
  const frameText = new Map<string, string>()
  for (const box of children(first, "VBox")) {
    for (const t of children(box, "Text")) {
      const style = (childText(t, "style") || childText(t, "subtype")).toLowerCase()
      const text = plainText(child(t, "text"))
      if (style && text && !PLACEHOLDERS.test(text) && !frameText.has(style)) frameText.set(style, text)
    }
  }
  const meta: NotaDoc["meta"] = {
    title: frameText.get("title") || tags.get("workTitle") || tags.get("movementTitle") || "Без назви",
  }
  const subtitle = frameText.get("subtitle") || tags.get("subtitle")
  const composer = tags.get("composer") || frameText.get("composer")
  const lyricist = tags.get("lyricist") || tags.get("poet") || frameText.get("lyricist") || frameText.get("poet")
  const arranger = tags.get("arranger")
  const translator = tags.get("translator") || frameText.get("translator")
  const copyright = tags.get("copyright")
  const source = tags.get("source")
  if (subtitle) meta.subtitle = subtitle
  if (composer) meta.composer = composer
  if (lyricist) meta.lyricist = lyricist
  if (arranger) meta.arranger = arranger
  if (translator) meta.translator = translator
  if (copyright) meta.copyright = copyright
  if (source) {
    if (/^https?:\/\//.test(source)) meta.sourceUrl = source
    else meta.source = source
  }

  // Табулатура, пов'язана з нотним нотоносцем (ті самі ноти), — назад до нього: звук один раз.
  const result: NotaDoc = foldTabStaves({ nota: 1, meta, parts, measures })

  // Перевірка: чи сходяться голоси з довжиною тактів.
  const ctxs = measureContexts(result)
  let bad = 0
  result.measures.forEach((m, mi) => {
    const len = ctxs[mi].length
    if (m.s.some((sm) => sm.v.some((v) => !(v.length === 1 && "r" in v[0] && v[0].d === "m") && cmp(voiceLength(v, len), len) !== 0))) bad++
  })
  if (bad) report.warnings.push(`Тактів, де голос не сходиться з розміром: ${bad}`)
  const empty = measures.filter((m) => m.s.every((s) => s.v.every((v) => v.every((e) => "r" in e)))).length
  if (empty) report.warnings.push(`Порожніх тактів: ${empty}`)
  return result
}

/** Слова (з розспівами через такти) і фразувальні ліги — на ноти голосу. */
/**
 * Мітки й переходи MuseScore → поля тактів Nota (п. 67). Перехід без цілі (порожній jumpTo чи мітки
 * з таким ім'ям немає) MuseScore пропускає — і ми теж. Мітка, на яку ніхто не посилається, — за
 * ім'ям і написом (типові імена MuseScore: segno, codab — кода, coda — «To Coda», fine).
 */
function applyNavigation(attrs: MeasureAttrs[], measures: NotaMeasure[]) {
  const all = attrs.flatMap((a, mi) => (a?.navs ?? []).map((nav) => ({ mi, nav })))
  if (!all.length) return
  const labels = new Set(all.flatMap(({ nav }) => (nav.kind === "marker" && nav.label ? [nav.label] : [])))
  const jumps = all.flatMap(({ nav }) => (nav.kind === "jump" ? [nav] : []))
  const known = (label: string) => label === "start" || labels.has(label)
  const live = jumps.filter((j) => known(j.to))
  for (const { mi, nav } of all) {
    const m = measures[mi]
    if (!m) continue
    if (nav.kind === "text") {
      if (nav.nav.jump && !m.jump) {
        m.jump = nav.nav.jump
        if (nav.nav.rep) m.jumpRep = true
      }
      if (nav.nav.segno) m.segno = true
      if (nav.nav.coda) m.coda = true
      if (nav.nav.fine) m.fine = true
      if (nav.nav.toCoda) m.toCoda = true
      continue
    }
    if (nav.kind === "jump") {
      if (!known(nav.to)) continue
      const base = nav.to === "start" ? "D.C." : "D.S."
      const until = nav.until && nav.until !== "end" && labels.has(nav.until)
      const cont = !!nav.cont && labels.has(nav.cont)
      m.jump = (until ? (cont ? `${base} al Coda` : `${base} al Fine`) : base) as Jump
      if (nav.rep) m.jumpRep = true
      continue
    }
    const { label } = nav
    const text = nav.text.toLowerCase()
    if (live.some((j) => j.to === label)) m.segno = true
    else if (live.some((j) => j.cont === label)) m.coda = true
    else if (live.some((j) => j.until === label)) {
      if (live.some((j) => j.until === label && j.cont && labels.has(j.cont))) m.toCoda = true
      else m.fine = true
    } else if (/segno/i.test(label) || text.includes("⟨segno")) m.segno = true
    else if (/^(codab|varcoda|codetta)/i.test(label) || /^⟨(coda|varcoda)/.test(text)) m.coda = true
    else if (/^fine/i.test(label)) m.fine = true
    else if (/coda/i.test(label)) m.toCoda = true
  }
}

function applyLyricsAndSlurs(built: Built[], key: string, measureStart: Frac, melisma: Map<string, Frac>) {
  const verses = new Set<number>()
  for (const b of built) b.rec.lyrics.forEach((_, n) => verses.add(n))
  for (const k of melisma.keys()) if (k.startsWith(`${key}:`)) verses.add(Number(k.split(":")[2]))
  const maxVerse = Math.max(0, ...verses)
  for (const b of built) {
    if (b.rec.rest || b.rec.grace) continue
    const ev = b.event as NoteEvent
    const abs = add(measureStart, b.onset)
    if (maxVerse > 0) {
      const l: (string | null)[] = []
      for (let v = 1; v <= maxVerse; v++) {
        const ly = b.rec.lyrics.get(v)
        const mkey = `${key}:${v}`
        const open = melisma.get(mkey)
        if (ly) {
          const extend = cmp(ly.ticks, ZERO) > 0
          l.push(lyricText(ly, extend))
          if (extend) melisma.set(mkey, add(abs, ly.ticks))
          else melisma.delete(mkey)
        } else if (open && cmp(abs, open) <= 0) {
          l.push("_")
        } else {
          if (open) melisma.delete(mkey)
          l.push(null)
        }
      }
      while (l.length && l[l.length - 1] == null) l.pop()
      if (l.length) ev.l = l
    }
    if (b.rec.slurStart && b.rec.slurStop) ev.sl = ")("
    else if (b.rec.slurStart) ev.sl = "("
    else if (b.rec.slurStop) ev.sl = ")"
  }
}

/** Ребра: MuseScore пише лише відступи від автоматичних (<BeamMode>) — їх і переносимо. */
function applyBeams(built: Built[]) {
  for (const b of built) {
    if (b.rec.rest || b.rec.grace || !b.rec.beam) continue
    const ev = b.event as NoteEvent
    const base = Number(ev.d.replace(/\./g, ""))
    if (base >= 8) ev.bm = b.rec.beam
  }
}

// ── .mscz (стиснений MuseScore — zip) ────────────────────────────────────────

/** Розпаковує .mscz і читає головний файл .mscx (не партії з Excerpts/). */
export async function importMscz(buf: ArrayBuffer, report: ImportReport = { warnings: [] }): Promise<NotaDoc> {
  const files = await readZip(new Uint8Array(buf))
  const container = files.get("META-INF/container.xml")
  let main = ""
  if (container) {
    const paths = [...new TextDecoder().decode(container).matchAll(/full-path="([^"]+)"/g)].map((m) => m[1])
    main = paths.find((p) => /\.mscx$/i.test(p) && !p.startsWith("Excerpts/") && files.has(p)) ?? ""
  }
  if (!main) main = [...files.keys()].find((k) => /\.mscx$/i.test(k) && !k.startsWith("Excerpts/")) ?? ""
  const bytes = files.get(main)
  if (!bytes) throw new Error("У файлі .mscz немає нот MuseScore (.mscx)")
  return importMscx(new TextDecoder().decode(bytes), report)
}

// zip — так само, як для .mxl у musicxml-import (там readZip не експортується).

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function readZip(buf: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  // кінець центрального каталогу
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error("Пошкоджений zip")
  const count = view.getUint16(eocd + 10, true)
  let p = view.getUint32(eocd + 16, true)
  const out = new Map<string, Uint8Array>()
  const dec = new TextDecoder()
  for (let k = 0; k < count; k++) {
    if (view.getUint32(p, true) !== 0x02014b50) break
    const method = view.getUint16(p + 10, true)
    const compSize = view.getUint32(p + 20, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const local = view.getUint32(p + 42, true)
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen))
    const lNameLen = view.getUint16(local + 26, true)
    const lExtraLen = view.getUint16(local + 28, true)
    const start = local + 30 + lNameLen + lExtraLen
    const data = buf.subarray(start, start + compSize)
    // Розпаковуємо лише потрібне: ноти й опис вмісту (картинки й звук не чіпаємо).
    if (/\.mscx$|container\.xml$/i.test(name)) {
      if (method === 0) out.set(name, data)
      else if (method === 8) out.set(name, await inflateRaw(data))
    }
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}
