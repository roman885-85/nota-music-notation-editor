/**
 * Nota → MusicXML 4.0 (score-partwise).
 *
 * Загальний формат, який відкривають MuseScore, Finale, Sibelius, Dorico,
 * Noteflight і майже всі нотні програми: після правки в нашому редакторі
 * ноти можна забрати куди завгодно. Вивантажується все, що є в Nota: ноти
 * й акорди по голосах, слова всіх куплетів, ліги, тріолі, ребра, знаки,
 * динаміка й вилки, ремарки, темп, буквені акорди, повтори й вольти,
 * зміни ключа, тональності й розміру, переноси рядків.
 */

import type { ChordPosition } from "./chords"
import { lineSounds } from "./instruments"
import { resolveMeasureRepeats } from "./midi"
import { esc } from "./xml"
import { jumpText } from "./directions"
import { drumAt, drumKey } from "./drums"
import { beamGroups } from "./beams"
import {
  type Frac,
  frac,
  add,
  sub,
  mul,
  cmp,
  ZERO,
  parsePitch,
  parseDur,
  keyAlter,
  measureLength,
  STEPS,
  type Pitch,
} from "./music"
import { type FlatEvent, type MeasureContext, eventId, flattenVoice, measureContexts, hairpinSpans, lineSpans } from "./score"
import { capoOf, frettedKind, tabKey, tabPositions, tuningNames, type TabPos } from "./guitar"
import type { Clef, FermataKind, NotaDoc, NotaEvent, NoteEvent, RestEvent, TabDef, Tempo } from "./types"
import { measureRepeat } from "./types"

export type MusicXmlOptions = {
  /** Назва програми в <encoding>. */
  software?: string
  /** Аплікатура буквеного акорду (lib/nota/chords.ts) — тоді в гітарних партіях акорд несе схему <frame>. */
  chordFrame?: (name: string) => ChordPosition | undefined
}

const CLEF: Record<Clef, { sign: string; line: number; octave?: number }> = {
  G: { sign: "G", line: 2 },
  F: { sign: "F", line: 4 },
  C3: { sign: "C", line: 3 },
  C4: { sign: "C", line: 4 },
  C1: { sign: "C", line: 1 },
  G8: { sign: "G", line: 2, octave: -1 },
  F8: { sign: "F", line: 4, octave: -1 },
  perc: { sign: "percussion", line: 3 },
  C2: { sign: "C", line: 2 },
  C5: { sign: "C", line: 5 },
  F3: { sign: "F", line: 3 },
  G8va: { sign: "G", line: 2, octave: 1 },
}

const TYPE: Record<number, string> = {
  0: "breve",
  1: "whole",
  2: "half",
  4: "quarter",
  8: "eighth",
  16: "16th",
  32: "32nd",
  64: "64th",
}

const ARTIC: Record<string, string> = {
  staccato: "staccato",
  staccatissimo: "staccatissimo",
  accent: "accent",
  tenuto: "tenuto",
  marcato: "strong-accent",
  breath: "breath-mark",
  caesura: "caesura",
  portato: "detached-legato",
  spiccato: "spiccato",
  stress: "stress",
  unstress: "unstress",
  softAccent: "soft-accent",
  scoop: "scoop",
  plop: "plop",
  doit: "doit",
  falloff: "falloff",
}

/** Прикраси — у <ornaments>. */
const ORNAMENTS: Record<string, string> = {
  trill: "trill-mark",
  mordent: "mordent",
  prall: "inverted-mordent",
  turn: "turn",
  iturn: "inverted-turn",
  shake: "shake",
  schleifer: "schleifer",
  delayedTurn: "delayed-turn",
  prallprall: 'inverted-mordent long="yes"',
  mordentLong: 'mordent long="yes"',
}

/** Цифровка «#6 4» → <figured-bass>: числа згори вниз, знаки — prefix/suffix. */
function figuredBassXml(text: string): string {
  const SIGN: Record<string, string> = { "#": "sharp", b: "flat", n: "natural" }
  const figures = text
    .trim()
    .split(/\s+/)
    .map((t) => {
      const m = /^([#bn])?(\d*)([#bn/+])?$/.exec(t)
      if (!m) return ""
      const pre = m[1] ? `<prefix>${SIGN[m[1]]}</prefix>` : ""
      const num = m[2] ? `<figure-number>${m[2]}</figure-number>` : ""
      const suf = m[3] ? `<suffix>${m[3] === "/" ? "slash" : m[3] === "+" ? "plus" : SIGN[m[3]]}</suffix>` : ""
      return `<figure>${pre}${num}${suf}</figure>`
    })
    .join("")
  return figures ? `<figured-bass>${figures}</figured-bass>` : ""
}

/** Прийоми гри → <technical> (етап 4 п. 67). */
const TECHNICAL_TAG: Record<string, string> = {
  upBow: "up-bow",
  downBow: "down-bow",
  harmonic: "harmonic",
  snapPizz: "snap-pizzicato",
  stopped: "stopped",
  open: "open",
  doubleTongue: "double-tongue",
  tripleTongue: "triple-tongue",
  heel: "heel",
  toe: "toe",
}

/**
 * <technical> для висоти k: прийоми — на першій, аплікатура, струна й лад — кожній своя. У табулатурі
 * (pos) струна й лад — з розкладки (lib/nota/guitar.ts), у кожної ноти; guitar — гітарні знаки першої
 * висоти (hammer-on, pull-off, підтяжка, приглушення долонею).
 */
function technicalXml(note: NoteEvent, k: number, pos?: TabPos | null, guitar = ""): string {
  const marks = k === 0 ? (note.art ?? []).map((a) => TECHNICAL_TAG[a]).filter(Boolean).map((t) => `<${t}/>`).join("") : ""
  const fing = note.fing?.[k] ? `<fingering>${esc(note.fing[k]!)}</fingering>` : ""
  const strNo = pos ? pos.string : note.strNo?.[k]
  const fretNo = pos ? pos.fret : note.fret?.[k]
  const str = strNo ? `<string>${strNo}</string>` : ""
  const fret = fretNo != null ? `<fret>${fretNo}</fret>` : ""
  const all = marks + fing + str + fret + guitar
  return all ? `<technical>${all}</technical>` : ""
}

/** Нотоносець табулатури: ліній — скільки струн, строй (line 1 — басова струна), каподастр. */
function tabDetailsXml(tab: TabDef, program: number | undefined, n: number): string {
  const names = tuningNames(tab, program)
  const tuning = names
    .map((t, i) => {
      const p = parsePitch(t)!
      return `<staff-tuning line="${names.length - i}"><tuning-step>${STEPS[p.step]}</tuning-step>${p.alter ? `<tuning-alter>${p.alter}</tuning-alter>` : ""}<tuning-octave>${p.octave}</tuning-octave></staff-tuning>`
    })
    .reverse()
    .join("")
  const capo = capoOf(tab)
  return `<staff-details number="${n}"><staff-lines>${names.length}</staff-lines>${tuning}${capo ? `<capo>${capo}</capo>` : ""}</staff-details>`
}

/** Альтерація знака над треллю → <accidental-mark>. */
const ACC_MARK_NAME: Record<string, string> = { "1": "sharp", "-1": "flat", "0": "natural", "2": "double-sharp", "-2": "flat-flat" }

/** Вид фермати → вміст <fermata> MusicXML. */
const FERMATA_SHAPE: Record<FermataKind, string> = { vshort: "double-angled", short: "angled", long: "square", vlong: "double-square" }

// Знаки динаміки MusicXML 4.0 (елементи всередині <dynamics>); решта (sff, sp, spp) — <other-dynamics>.
const DYNAMICS = new Set(["pppppp", "ppppp", "pppp", "ppp", "pp", "p", "mp", "mf", "f", "ff", "fff", "ffff", "fffff", "ffffff", "sf", "sfz", "sffz", "fp", "rf", "rfz", "fz", "sfp", "sfpp", "sfzp", "pf", "n"])

/** Суфікс буквеного акорду → <kind> MusicXML (сам суфікс іде ще й у text=, щоб показ не змінився). */
const KIND: [RegExp, string][] = [
  [/^$/, "major"],
  [/^(m|min|-)$/, "minor"],
  [/^(\+|aug)$/, "augmented"],
  [/^(dim|o)$/, "diminished"],
  [/^7$/, "dominant"],
  [/^(maj7|M7|Δ7?)$/, "major-seventh"],
  [/^(m7|min7|-7)$/, "minor-seventh"],
  [/^(dim7|o7)$/, "diminished-seventh"],
  [/^(\+7|aug7)$/, "augmented-seventh"],
  [/^(m7b5|ø7?)$/, "half-diminished"],
  [/^m\(?maj7\)?$/, "major-minor"],
  [/^6$/, "major-sixth"],
  [/^m6$/, "minor-sixth"],
  [/^9$/, "dominant-ninth"],
  [/^maj9$/, "major-ninth"],
  [/^m9$/, "minor-ninth"],
  [/^11$/, "dominant-11th"],
  [/^13$/, "dominant-13th"],
  [/^sus2$/, "suspended-second"],
  [/^sus4?$/, "suspended-fourth"],
  [/^5$/, "power"],
]

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b]
  return a || 1
}

function lcm(a: number, b: number): number {
  return (a / gcd(a, b)) * b
}

function alterOf(acc: string | undefined): number {
  return acc === "#" ? 1 : acc === "##" ? 2 : acc === "b" ? -1 : acc === "bb" ? -2 : 0
}

function harmonyXml(text: string, staff: number, names: "B" | "H", frame?: ChordPosition): string {
  const m = /^([A-H])(##|#|bb|b)?([^/]*)(?:\/([A-H])(##|#|bb|b)?)?$/.exec(text.trim())
  if (!m) return ""
  // Запис букв — англійський за будь-якого показу (lib/nota/transpose.ts transposeChord): «B» — сі, «H» — теж сі.
  // Раніше в нотах із показом «H» буква «B» виходила в MusicXML сі-бемолем.
  void names
  const letter = (l: string, acc: string | undefined): [string, number] => {
    if (l === "H") return ["B", alterOf(acc)]
    return [l, alterOf(acc)]
  }
  const [step, alter] = letter(m[1], m[2])
  const suffix = m[3] ?? ""
  const kind = KIND.find(([re]) => re.test(suffix))?.[1] ?? "other"
  let xml = `<harmony print-frame="no"><root><root-step>${step}</root-step>${alter ? `<root-alter>${alter}</root-alter>` : ""}</root>`
  xml += `<kind text="${esc(suffix)}">${kind}</kind>`
  if (m[4]) {
    const [bStep, bAlter] = letter(m[4], m[5])
    xml += `<bass><bass-step>${bStep}</bass-step>${bAlter ? `<bass-alter>${bAlter}</bass-alter>` : ""}</bass>`
  }
  return `${xml}${frame ? frameXml(frame) : ""}<staff>${staff}</staff></harmony>`
}

/** Схема акорду: струни від першої (MusicXML), лади — від порога (у chords-db — від baseFret), баре — від басу. */
function frameXml(p: ChordPosition): string {
  const notes: string[] = []
  const fretOf = (f: number) => (f === 0 ? 0 : p.baseFret + f - 1)
  for (let i = p.frets.length - 1; i >= 0; i--) {
    const f = p.frets[i]
    if (f < 0) continue
    const string = p.frets.length - i
    const on = p.barres.includes(f) ? p.frets.map((x, j) => (x === f ? p.frets.length - j : 0)).filter(Boolean) : []
    const barre = on.length > 1 ? (string === Math.max(...on) ? '<barre type="start"/>' : string === Math.min(...on) ? '<barre type="stop"/>' : "") : ""
    notes.push(`<frame-note><string>${string}</string><fret>${fretOf(f)}</fret>${barre}</frame-note>`)
  }
  return `<frame><frame-strings>${p.frets.length}</frame-strings><frame-frets>4</frame-frets>${p.baseFret > 1 ? `<first-fret>${p.baseFret}</first-fret>` : ""}${notes.join("")}</frame>`
}

function beatUnit(beat: string | undefined): { unit: string; dots: number; quarters: number } {
  const d = parseDur(beat ?? "4") ?? { base: 4, dots: 0 }
  const quarters = (d.base === 0 ? 8 : 4 / d.base) * (2 - 1 / 2 ** d.dots)
  return { unit: TYPE[d.base] ?? "quarter", dots: d.dots, quarters }
}

function tempoXml(tempo: Tempo, staff: number): string {
  const parts: string[] = []
  if (tempo.text) parts.push(`<direction-type><words font-weight="bold">${esc(tempo.text)}</words></direction-type>`)
  const b = beatUnit(tempo.beat)
  if (tempo.bpm)
    parts.push(
      `<direction-type><metronome parentheses="no"><beat-unit>${b.unit}</beat-unit>${"<beat-unit-dot/>".repeat(b.dots)}<per-minute>${tempo.bpm}</per-minute></metronome></direction-type>`,
    )
  if (!parts.length) return ""
  const sound = tempo.bpm ? `<sound tempo="${Math.round(tempo.bpm * b.quarters * 100) / 100}"/>` : ""
  return `<direction placement="above">${parts.join("")}<staff>${staff}</staff>${sound}</direction>`
}

function keyXml(key: number, mode: string | undefined): string {
  return `<key><fifths>${key}</fifths>${mode ? `<mode>${mode}</mode>` : ""}</key>`
}

function timeXml(ctx: MeasureContext): string {
  const t = ctx.time
  const sym = t.sym ? ` symbol="${t.sym}"` : ""
  return `<time${sym}><beats>${t.parts?.length ? t.parts.join("+") : t.beats}</beats><beat-type>${t.unit}</beat-type></time>`
}

function clefXml(clef: Clef, number: number): string {
  const c = CLEF[clef] ?? CLEF.G
  return `<clef number="${number}"><sign>${c.sign}</sign><line>${c.line}</line>${c.octave ? `<clef-octave-change>${c.octave}</clef-octave-change>` : ""}</clef>`
}

function accidName(alter: number): string {
  return alter === 1 ? "sharp" : alter === 2 ? "double-sharp" : alter === -1 ? "flat" : alter === -2 ? "flat-flat" : "natural"
}

function pitchKey(p: Pitch): string {
  return `${p.step}:${p.alter}:${p.octave}`
}

/**
 * Які знаки показувати: усі голоси нотоносця разом, за часом; знак діє до
 * кінця такту; нота, що прийшла лігою з минулого такту, знак не повторює.
 */
function accidentals(flats: FlatEvent[][], key: number, tieIn: Set<string>): Map<string, (string | null)[]> {
  const items: { f: FlatEvent; notes: Pitch[] }[] = []
  for (const flat of flats)
    for (const f of flat) if ("n" in f.ev) items.push({ f, notes: f.ev.n.map((t) => parsePitch(t) ?? { step: 0, alter: 0, octave: 4 }) })
  items.sort((a, b) => cmp(a.f.onset, b.f.onset))
  const state = new Map<string, number>()
  const out = new Map<string, (string | null)[]>()
  for (const it of items) {
    out.set(
      eventId(it.f.path),
      it.notes.map((p) => {
        const line = `${p.step}:${p.octave}`
        const current = state.has(line) ? state.get(line)! : keyAlter(key, p.step)
        const tied = tieIn.has(`${eventId(it.f.path)}|${pitchKey(p)}`)
        state.set(line, p.alter)
        if (tied && !p.force) return null
        return p.alter !== current || p.force ? accidName(p.alter) : null
      }),
    )
  }
  return out
}

/** Склад для MusicXML: текст, syllabic і лінія розспіву. */
function lyricXml(text: string, verse: number, inWord: boolean, row: "" | "above" | "second" = ""): { xml: string; inWord: boolean } | null {
  if (!text || text === "_") return null
  let t = text
  let next = false
  let extend = false
  if (t.endsWith("-")) {
    t = t.slice(0, -1)
    next = true
  } else if (t.endsWith("_")) {
    t = t.slice(0, -1)
    extend = true
  } else if (t.endsWith("\u2010")) {
    // Дефіс-знак (слово продовжується в іншому голосі чи після переходу): звичайний дефіс у тексті, без з'єднання.
    t = `${t.slice(0, -1)}-`
  }
  const syllabic = next ? (inWord ? "middle" : "begin") : inWord ? "end" : "single"
  return {
    xml: `<lyric number="${verse}"${row === "above" ? ' placement="above"' : row ? ' name="second"' : ""}><syllabic>${syllabic}</syllabic><text>${esc(t)}</text>${extend ? "<extend/>" : ""}</lyric>`,
    inWord: next,
  }
}

/** Скільки поділок (divisions) у чвертці — щоб усі тривалості, з тріолями теж, були цілими. */
function divisionsFor(doc: NotaDoc, ctx: MeasureContext[]): number {
  let div = 1
  const see = (v: Frac) => {
    const q = mul(v, frac(4))
    div = lcm(div, q.d)
  }
  doc.measures.forEach((m, mi) => {
    see(ctx[mi].length)
    for (const sm of m.s) for (const [vi, v] of (sm?.v ?? []).entries()) for (const f of flattenVoice(v, ctx[mi].length, { m: mi, s: 0, v: vi })) see(f.dur)
  })
  return Math.min(div, 100000)
}

export function toMusicXml(input: NotaDoc, opts: MusicXmlOptions = {}): string {
  // Повтор такту (%) — із нотами тактів, які він повторює (інші програми так грають), і знаком.
  const doc = resolveMeasureRepeats(input)
  const ctx = measureContexts(doc)
  const divisions = divisionsFor(doc, ctx)
  const ticks = (v: Frac) => Math.round((v.n * 4 * divisions) / v.d)
  const meta = doc.meta
  const names = meta.chordNames ?? "B"
  const hairpins = hairpinSpans(doc, ctx)
  // Легато лівою рукою (hopo): звідки й куди — щоб поставити і початок, і кінець hammer-on / pull-off.
  const hoSpans = lineSpans(doc, ctx).hopo
  const hoEnds = new Map([...hoSpans.values()].map((h) => [h.end, h]))

  const out: string[] = []
  out.push('<?xml version="1.0" encoding="UTF-8" standalone="no"?>')
  out.push(
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
  )
  out.push('<score-partwise version="4.0">')
  out.push(`<work><work-title>${esc(meta.title ?? "")}</work-title></work>`)
  if (meta.subtitle) out.push(`<movement-title>${esc(meta.subtitle)}</movement-title>`)
  const creators = [
    meta.composer ? `<creator type="composer">${esc(meta.composer)}</creator>` : "",
    meta.lyricist ? `<creator type="lyricist">${esc(meta.lyricist)}</creator>` : "",
    meta.arranger ? `<creator type="arranger">${esc(meta.arranger)}</creator>` : "",
    meta.translator ? `<creator type="translator">${esc(meta.translator)}</creator>` : "",
  ].join("")
  const today = new Date().toISOString().slice(0, 10)
  out.push(
    `<identification>${creators}${meta.copyright ? `<rights>${esc(meta.copyright)}</rights>` : ""}<encoding><software>${esc(
      opts.software ?? "Nota",
    )}</software><encoding-date>${today}</encoding-date></encoding>${
      meta.source ? `<source>${esc(meta.source)}</source>` : ""
    }</identification>`,
  )

  // ── Список партій ──
  out.push("<part-list>")
  const multiPart = doc.parts.length > 1
  if (multiPart) out.push('<part-group type="start" number="1"><group-symbol>bracket</group-symbol></part-group>')
  doc.parts.forEach((part, pi) => {
    const id = `P${pi + 1}`
    out.push(
      `<score-part id="${id}"><part-name>${esc(part.name ?? "")}</part-name>${
        part.abbr ? `<part-abbreviation>${esc(part.abbr)}</part-abbreviation>` : ""
      }${
        // Ударні: кожен ударний — свій «інструмент» партії з клавішею на 10-му каналі.
        part.kit
          ? kitKeys(doc, pi)
              .map((key) => `<score-instrument id="${id}-I${key}"><instrument-name>${esc(drumAt("C5", key).name)}</instrument-name></score-instrument>`)
              .join("") +
            kitKeys(doc, pi)
              .map((key) => `<midi-instrument id="${id}-I${key}"><midi-channel>10</midi-channel><midi-program>${(part.program ?? 0) + 1}</midi-program><midi-unpitched>${key + 1}</midi-unpitched></midi-instrument>`)
              .join("")
          : `<score-instrument id="${id}-I1"><instrument-name>${esc(part.name ?? "")}</instrument-name></score-instrument>`
      }` +
        (part.program !== undefined && !part.kit
          ? `<midi-instrument id="${id}-I1"><midi-channel>${Math.min(16, pi + 1 >= 10 ? pi + 2 : pi + 1)}</midi-channel><midi-program>${
              part.program + 1
            }</midi-program></midi-instrument>`
          : "") +
        "</score-part>",
    )
  })
  if (multiPart) out.push('<part-group type="stop" number="1"/>')
  out.push("</part-list>")

  // ── Партії ──
  let staffBase = 0
  doc.parts.forEach((part, pi) => {
    const kitPart = !!part.kit
    out.push(`<part id="P${pi + 1}">`)
    const nStaves = part.staves.length
    // Табулатура (п. 70): під нотним станом — ще нотоносець MusicXML з тими самими нотами (ключ TAB, лади
    // в кожної ноти), як пишуть MuseScore і Guitar Pro; «лише табулатура» — нотоносець сам табулатура.
    const xmlN: number[] = []
    const xmlT: number[] = []
    {
      let k = 1
      part.staves.forEach((st, ls) => {
        xmlN[ls] = st.tab?.only && !st.tab.hidden ? 0 : k++
        xmlT[ls] = st.tab && !st.tab.hidden ? k++ : 0
      })
    }
    const nXml = Math.max(0, ...xmlN, ...xmlT)
    const positions = part.staves.map((st, ls) => (st.tab ? tabPositions(doc, staffBase + ls) : null))
    const ties = new Map<string, Set<string>>()
    const inWord = new Map<string, boolean[]>()
    const openSlurs = new Map<string, number[]>()
    const openDash = new Map<string, number[]>() // пунктирні фразувальні ліги (slDash) — свої пари
    let slurNumber = 0
    const openWedge = new Map<number, boolean>()
    /** Октавна лінія, що триває (нотоносець → октав). */
    const openOttava = new Map<number, number>()
    /** Глісандо, що чекає на наступну ноту голосу. */
    const glOpen = new Map<string, boolean>()
    let prevKey: string | null = null
    // Лад пишемо, лише якщо він заданий у партитурі.
    let keyMode: string | undefined
    let prevTime: string | null = null
    const prevClefs: (Clef | null)[] = part.staves.map(() => null)

    doc.measures.forEach((measure, mi) => {
      const mc = ctx[mi]
      const isPickup = !!measure.pickup && mi === 0
      out.push(`<measure number="${isPickup ? 0 : mc.number}"${isPickup ? ' implicit="yes"' : ""}>`)
      const prevMeasure = doc.measures[mi - 1]
      if (prevMeasure?.brk) out.push(`<print ${prevMeasure.brk === "page" ? 'new-page="yes"' : 'new-system="yes"'}/>`)

      // Ліва риска: початок повтору, вольта.
      const endingKey = measure.ending?.length ? measure.ending.join(",") : null
      const prevEnding = prevMeasure?.ending?.length ? prevMeasure.ending.join(",") : null
      const nextEnding = doc.measures[mi + 1]?.ending?.length ? doc.measures[mi + 1].ending!.join(",") : null
      const endingStart = endingKey && endingKey !== prevEnding
      const endingStop = endingKey && endingKey !== nextEnding
      if (measure.repStart || endingStart) {
        out.push(
          `<barline location="left">${measure.repStart ? "<bar-style>heavy-light</bar-style>" : ""}${
            endingStart ? `<ending number="${endingKey}" type="start">${esc(measure.ending!.join(", "))}.</ending>` : ""
          }${measure.repStart ? '<repeat direction="forward"/>' : ""}</barline>`,
        )
      }

      // Атрибути: поділки, тональність, розмір, ключі — на початку й при змінах.
      const attrs: string[] = []
      if (mi === 0) attrs.push(`<divisions>${divisions}</divisions>`)
      const keyText = `${mc.key}:${mc.mode}`
      if (measure.key !== undefined) keyMode = measure.mode
      if (keyText !== prevKey) attrs.push(keyXml(mc.key, keyMode))
      if (mc.timeText !== prevTime) attrs.push(timeXml(mc))
      if (mi === 0 && nXml > 1) attrs.push(`<staves>${nXml}</staves>`)
      // Нотоносець не на 5 ліній (ударні на одній лінії); табулатура — строй і каподастр.
      if (mi === 0) part.staves.forEach((st, ls) => {
        if (xmlN[ls] && st.lines && st.lines !== 5) attrs.push(`<staff-details number="${xmlN[ls]}"><staff-lines>${st.lines}</staff-lines></staff-details>`)
        if (xmlT[ls] && st.tab) attrs.push(tabDetailsXml(st.tab, part.program, xmlT[ls]))
      })
      part.staves.forEach((_, ls) => {
        const clef = mc.clefs[staffBase + ls]
        if (clef !== prevClefs[ls]) {
          if (xmlN[ls]) attrs.push(clefXml(clef, xmlN[ls]))
          if (xmlT[ls] && prevClefs[ls] === null) attrs.push(`<clef number="${xmlT[ls]}"><sign>TAB</sign><line>5</line></clef>`)
        }
        prevClefs[ls] = clef
      })
      // Звучання відносно запису (контрабас, бас-гітара — октавою нижче), щоб інші програми грали так само.
      // (Гітара в скрипковому ключі — октавою нижче запису навіть без позначки: guitarNotation.)
      const sounds = part.kit ? 0 : lineSounds(part, part.program ?? 0)
      // Гітара чи бас (або нотоносець із табулатурою) — буквені акорди зі схемою <frame>.
      const fretted = !part.kit && (!!frettedKind(part.program) || part.staves.some((s) => !!s.tab))
      // Строй транспонуючого інструмента (NotaPart.transpose, півтонів) — <chromatic>, діатонічний крок — за таблицею (кларнет в B: −2 → −1).
      const chrom = part.kit ? 0 : part.transpose ?? 0
      const diatonicOf = (c: number) => Math.sign(c) * [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6][Math.abs(c) % 12] + 7 * Math.trunc(c / 12)
      if (mi === 0 && (sounds || chrom)) attrs.push(`<transpose><diatonic>${diatonicOf(chrom)}</diatonic><chromatic>${chrom}</chromatic>${sounds ? `<octave-change>${sounds}</octave-change>` : ""}</transpose>`)
      // Повтор такту: початок серії — measure-repeat start, перший такт після — stop.
      const mrpt = measureRepeat(input.measures[mi])
      const prevMrpt = mi > 0 ? measureRepeat(input.measures[mi - 1]) : 0
      if (mrpt && mrpt !== prevMrpt) attrs.push(`<measure-style><measure-repeat type="start">${mrpt}</measure-repeat></measure-style>`)
      else if (!mrpt && prevMrpt) attrs.push(`<measure-style><measure-repeat type="stop"/></measure-style>`)
      prevKey = keyText
      prevTime = mc.timeText
      if (attrs.length) {
        // Порядок усередині <attributes> за схемою: divisions, key, time, staves, clef, transpose.
        const order = ["<divisions", "<key", "<time", "<staves", "<clef", "<staff-details", "<transpose", "<measure-style"]
        attrs.sort((a, b) => order.findIndex((o) => a.startsWith(o)) - order.findIndex((o) => b.startsWith(o)))
        out.push(`<attributes>${attrs.join("")}</attributes>`)
      }

      if (measure.tempo) {
        const t = tempoXml(measure.tempo, 1)
        if (t) out.push(t)
      }
      if (measure.text && pi === 0)
        out.push(`<direction placement="above"><direction-type><rehearsal enclosure="none">${esc(measure.text)}</rehearsal></direction-type><staff>1</staff></direction>`)
      if (measure.reh && pi === 0)
        out.push(`<direction placement="above"><direction-type><rehearsal enclosure="square">${esc(measure.reh)}</rehearsal></direction-type><staff>1</staff></direction>`)
      if (measure.segno && pi === 0) out.push(`<direction placement="above"><direction-type><segno/></direction-type><staff>1</staff><sound segno="segno"/></direction>`)
      if (measure.coda && pi === 0) out.push(`<direction placement="above"><direction-type><coda/></direction-type><staff>1</staff><sound coda="coda"/></direction>`)

      const shift: Frac = isPickup ? sub(measureLength(mc.time), mc.length) : ZERO
      let pos: Frac = ZERO
      let voiceNo = 0
      for (let ls = 0; ls < nStaves; ls++) {
        const s = staffBase + ls
        const sm = measure.s[s]
        const voices = sm?.v.length ? sm.v : [[{ d: "m", r: true } as RestEvent]]
        const multi = voices.length > 1
        const flats = voices.map((v, vi) => flattenVoice(v, mc.length, { m: mi, s, v: vi }))

        const tieIn = new Set<string>()
        flats.forEach((flat, vi) => {
          const pending = ties.get(`${s}:${vi}`)
          const first = flat.find((f) => "n" in f.ev)
          if (!first || !pending) return
          for (const t of (first.ev as NoteEvent).n) {
            const p = parsePitch(t)
            if (p && pending.has(pitchKey(p))) tieIn.add(`${eventId(first.path)}|${pitchKey(p)}`)
          }
        })
        const acc = accidentals(flats, mc.key, tieIn)

        /**
         * Голоси нотоносця в MusicXML. asTab — нотоносцем табулатури (ключ TAB; у кожної ноти струна й лад з
         * lib/nota/guitar.ts); marks — зі словами, динамікою, лігами, штрихами (табулатура під нотами — ті самі
         * ноти вдруге, з ладами, без них).
         */
        const writeVoices = (asTab: boolean, marks: boolean) => {
        const sn = asTab ? xmlT[ls] : xmlN[ls]
        const staffTag = nXml > 1 ? `<staff>${sn}</staff>` : ""
        const tabPos = asTab ? positions[ls] : null
        flats.forEach((flat, vi) => {
          voiceNo++
          const vkey = `${asTab ? "T" : ""}${s}:${vi}`
          const words = inWord.get(vkey) ?? []
          inWord.set(vkey, words)
          // Повернутися на початок такту перед кожним наступним голосом.
          if (cmp(pos, ZERO) > 0) out.push(`<backup><duration>${ticks(pos)}</duration></backup>`)
          pos = ZERO

          const beamOf = new Map<number, string>()
          for (const g of beamGroups(flat, mc.time, shift)) g.forEach((idx, k) => beamOf.set(idx, k === 0 ? "begin" : k === g.length - 1 ? "end" : "continue"))

          let prevTies = ties.get(vkey) ?? new Set<string>()
          // Вилка тягнеться до кінця події з "!" — тож кінець ставимо після неї.
          const closeWedge = (ev: NoteEvent | RestEvent, id: string) => {
            if (!marks || !openWedge.get(s)) return
            if (ev.hp !== "!" && hairpins.get(id) !== id) return
            out.push(`<direction><direction-type><wedge type="stop"/></direction-type><staff>${sn}</staff></direction>`)
            openWedge.delete(s)
          }
          flat.forEach((f, idx) => {
            const ev = f.ev
            const below = multi && vi % 2 === 1
            // Напрямки перед нотою: динаміка, вилки, ремарки, темп (табулатура під нотами — без них).
            if (marks) {
            if (ev.tempo) {
              const t = tempoXml(ev.tempo, sn)
              if (t) out.push(t)
            }
            if (ev.dyn) {
              const inner = DYNAMICS.has(ev.dyn) ? `<${ev.dyn}/>` : `<other-dynamics>${esc(ev.dyn)}</other-dynamics>`
              out.push(`<direction placement="${multi && !below ? "above" : "below"}"><direction-type><dynamics>${inner}</dynamics></direction-type><staff>${sn}</staff></direction>`)
            }
            if (ev.hp && ev.hp !== "!") {
              if (openWedge.get(s)) out.push(`<direction><direction-type><wedge type="stop"/></direction-type><staff>${sn}</staff></direction>`)
              out.push(
                `<direction placement="below"><direction-type><wedge type="${ev.hp[0] === "<" ? "crescendo" : "diminuendo"}"/></direction-type><staff>${sn}</staff></direction>`,
              )
              openWedge.set(s, true)
            }
            if (ev.txt)
              out.push(
                `<direction placement="${below ? "below" : "above"}"><direction-type><words font-style="italic">${esc(ev.txt)}</words></direction-type><staff>${sn}</staff></direction>`,
              )
            if (ev.ped)
              out.push(
                `<direction placement="below"><direction-type><pedal type="${ev.ped === "d" ? "start" : ev.ped === "u" ? "stop" : "change"}" line="no"/></direction-type><staff>${sn}</staff></direction>`,
              )
            // Середня педаль (sostenuto) і ліва (una corda / tre corde) — знаком чи словом і звуком.
            if (ev.sost === "d")
              out.push(`<direction placement="below"><direction-type><pedal type="sostenuto" line="no"/></direction-type><staff>${sn}</staff><sound sostenuto-pedal="yes"/></direction>`)
            else if (ev.sost === "u")
              out.push(`<direction placement="below"><direction-type><words>Sost. *</words></direction-type><staff>${sn}</staff><sound sostenuto-pedal="no"/></direction>`)
            if (ev.uc)
              out.push(
                `<direction placement="below"><direction-type><words font-style="italic">${ev.uc === "d" ? "una corda" : "tre corde"}</words></direction-type><staff>${sn}</staff><sound soft-pedal="${ev.uc === "d" ? "yes" : "no"}"/></direction>`,
              )
            // Октавна лінія: початок і кінець (у першому голосі нотоносця); висоти — справжні.
            if (vi === 0 && "n" in ev && !ev.grace) {
              const ott = ev.ott ?? 0
              const was = openOttava.get(s) ?? 0
              if (ott !== was) {
                const size = (x: number) => (Math.abs(x) >= 2 ? 15 : 8)
                if (was) out.push(`<direction><direction-type><octave-shift type="stop" size="${size(was)}"/></direction-type><staff>${sn}</staff></direction>`)
                if (ott) out.push(`<direction placement="${ott > 0 ? "above" : "below"}"><direction-type><octave-shift type="${ott > 0 ? "down" : "up"}" size="${size(ott)}"/></direction-type><staff>${sn}</staff></direction>`)
                openOttava.set(s, ott)
              }
            }
            // Акорд — біля ноти чи паузи; кілька акордів в одному записі («C G») — кожен своїм <harmony>.
            if (ev.h) for (const one of ev.h.trim().split(/\s+/)) out.push(harmonyXml(one, sn, names, fretted ? opts.chordFrame?.(one) : undefined))
            // Цифровка — перед нотою.
            if ("n" in ev && ev.fb?.trim()) out.push(figuredBassXml(ev.fb))
            }

            const d = parseDur(ev.d)
            const durTicks = ticks(f.dur)
            const cueSize = "n" in ev && ev.cue ? ' size="cue"' : ""
            const typeXml = d && !d.measure ? `<type${cueSize}>${TYPE[d.base] ?? "quarter"}</type>${"<dot/>".repeat(d.dots)}` : ""
            const tup = f.tuplet
              ? `<time-modification><actual-notes>${f.tuplet.group.tup[0]}</actual-notes><normal-notes>${f.tuplet.group.tup[1]}</normal-notes></time-modification>`
              : ""
            const tupNotation = f.tuplet
              ? f.tuplet.index === 0
                ? '<tuplet type="start" bracket="yes"/>'
                : f.tuplet.index === f.tuplet.group.e.length - 1
                  ? '<tuplet type="stop"/>'
                  : ""
              : ""
            const fermataShape = ev.fermataKind ? FERMATA_SHAPE[ev.fermataKind] : ""
            const fermata = marks && ev.art?.includes("fermata") ? `<fermata type="${below ? "inverted" : "upright"}"${fermataShape ? `>${fermataShape}</fermata>` : "/>"}` : ""
            const stemDir = asTab && !marks ? "none" : "n" in ev && ev.stem ? ev.stem : multi ? (vi % 2 === 0 ? "up" : "down") : null

            if ("r" in ev) {
              const rest = d?.measure ? '<rest measure="yes"/>' : "<rest/>"
              const notations = fermata || tupNotation ? `<notations>${tupNotation}${fermata}</notations>` : ""
              out.push(
                `<note${ev.hide ? ' print-object="no"' : ""}>${rest}<duration>${durTicks}</duration><voice>${voiceNo}</voice>${typeXml}${tup}${staffTag}${notations}</note>`,
              )
              prevTies = new Set()
              pos = add(pos, f.dur)
              closeWedge(ev, eventId(f.path))
              return
            }

            const note = ev as NoteEvent
            const accs = acc.get(eventId(f.path)) ?? []
            const next = new Set<string>()
            let lyrics = ""
            ;(marks ? (note.l ?? []) : []).forEach((text, k) => {
              if (text == null) return
              const w = lyricXml(text, k + 1, words[k] ?? false, note.la ? "above" : note.lb ? "second" : "")
              if (!w) return
              words[k] = w.inWord
              lyrics += w.xml
            })
            // Ліги фраз: у MusicXML кожна має номер, щоб кінець знайшов свій початок.
            const slurs: string[] = []
            if (marks && (note.sl === ")" || note.sl === ")(")) {
              const list = openSlurs.get(vkey) ?? []
              const n = list.pop()
              // Кінець без початку (ліга з іншого голосу) — теж вивантажуємо, щоб нічого не загубити.
              slurs.push(`<slur type="stop" number="${n ?? 1}"/>`)
            }
            if (marks && (note.sl === "(" || note.sl === ")(")) {
              slurNumber = (slurNumber % 6) + 1
              const list = openSlurs.get(vkey) ?? []
              list.push(slurNumber)
              openSlurs.set(vkey, list)
              slurs.push(`<slur type="start" number="${slurNumber}" placement="${below ? "below" : "above"}"/>`)
            }
            // Пунктирна фразувальна ліга (розспів лише в частині куплетів): те саме з line-type="dashed".
            if (marks && (note.slDash === ")" || note.slDash === ")(")) {
              const n = (openDash.get(vkey) ?? []).pop()
              if (n !== undefined) slurs.push(`<slur type="stop" number="${n}"/>`)
            }
            if (marks && (note.slDash === "(" || note.slDash === ")(")) {
              slurNumber = (slurNumber % 6) + 1
              const list = openDash.get(vkey) ?? []
              list.push(slurNumber)
              openDash.set(vkey, list)
              slurs.push(`<slur type="start" number="${slurNumber}" line-type="dashed" placement="${below ? "below" : "above"}"/>`)
            }
            const articulations = (marks ? (note.art ?? []) : [])
              .filter((a) => a !== "fermata")
              .map((a) => ARTIC[a])
              .filter(Boolean)
              .map((a) => `<${a}/>`)
              .join("")
            const ornaments = !marks
              ? ""
              : (note.art?.includes("flutter") && !note.trem ? '<tremolo type="unmeasured">3</tremolo>' : "") +
              // Вібрато (гітара) — не хвилястою лінією: її MuseScore читає як трель і грає трель.
              (note.art?.includes("vibrato") ? '<other-ornament smufl="guitarVibratoStroke">vibrato</other-ornament>' : "") +
              (note.art ?? [])
                .map((a) => ORNAMENTS[a])
                .filter(Boolean)
                .map((a) => `<${a}/>`)
                .join("") +
              (note.trillAlter !== undefined && note.art?.includes("trill") && ACC_MARK_NAME[String(note.trillAlter)] ? `<accidental-mark placement="above">${ACC_MARK_NAME[String(note.trillAlter)]}</accidental-mark>` : "") +
              (note.trem ? `<tremolo type="single">${Math.min(4, Math.max(1, note.trem))}</tremolo>` : "")
            // Глісандо: початок на цій ноті, кінець — на наступній ноті голосу.
            // У табулатурі — слайд (гітарний знак), у нотах — глісандо.
            const glTag = asTab ? "slide" : "glissando"
            const glStop = glOpen.get(vkey) ? `<${glTag} type="stop"/>` : ""
            glOpen.set(vkey, !!note.gl)
            const glStart = note.gl ? `<${glTag} type="start" line-type="solid"/>` : ""
            // Легато лівою рукою (hopo): початок на цій ноті, кінець — на наступній ноті голосу.
            const hoFrom = hoEnds.get(eventId(f.path))
            const hoTo = hoSpans.get(eventId(f.path))
            const guitarTech =
              (hoFrom ? `<${hoFrom.up ? "hammer-on" : "pull-off"} type="stop" number="1"/>` : "") +
              (hoTo ? `<${hoTo.up ? "hammer-on" : "pull-off"} type="start" number="1">${hoTo.up ? "H" : "P"}</${hoTo.up ? "hammer-on" : "pull-off"}>` : "") +
              (note.bend ? `<bend><bend-alter>${note.bend}</bend-alter>${note.bendPre ? "<pre-bend/>" : ""}</bend>` : "") +
              (note.bend && note.bendRel ? `<bend><bend-alter>${-note.bend}</bend-alter><release/></bend>` : "") +
              (note.art?.includes("palmMute") ? "<other-technical>palm mute</other-technical>" : "")
            const arpeggiate = !marks
              ? ""
              : note.n.length > 1 && note.art?.includes("arpeggioDown") ? '<arpeggiate direction="down"/>' : note.art?.includes("arpeggio") && note.n.length > 1 ? "<arpeggiate/>" : ""

            note.n.forEach((text, k) => {
              const p = parsePitch(text) ?? { step: 0, alter: 0, octave: 4 }
              const incoming = prevTies.has(pitchKey(p))
              if (p.tie) next.add(pitchKey(p))
              const tie = `${incoming ? '<tie type="stop"/>' : ""}${p.tie ? '<tie type="start"/>' : ""}`
              const tied = `${incoming ? '<tied type="stop"/>' : ""}${p.tie ? `<tied type="start"${note.tieDash ? ' line-type="dashed"' : ""}/>` : ""}${note.lv ? '<tied type="let-ring"/>' : ""}`
              const notations =
                tied +
                arpeggiate +
                // «Без арпеджіо» — дужка від нижньої до верхньої ноти акорду.
                (marks && note.art?.includes("nonArpeggio") && note.n.length > 1 ? (k === 0 ? '<non-arpeggiate type="bottom"/>' : k === note.n.length - 1 ? '<non-arpeggiate type="top"/>' : "") : "") +
                (k === 0
                  ? slurs.join("") +
                    tupNotation +
                    fermata +
                    glStop +
                    glStart +
                    (ornaments ? `<ornaments>${ornaments}</ornaments>` : "") +
                    (articulations ? `<articulations>${articulations}</articulations>` : "")
                  : "") +
                technicalXml(note, k, tabPos ? (tabPos.get(tabKey(eventId(f.path), k)) ?? null) : undefined, k === 0 ? guitarTech : "")
              const beam = k === 0 && beamOf.has(idx) ? `<beam number="1">${beamOf.get(idx)}</beam>` : ""
              const accidental = accs[k] ? `<accidental>${accs[k]}</accidental>` : ""
              const drum = kitPart ? drumAt(text, note.dk?.[k]) : null
              // Голівка — своя в кожної ноти акорду (heads), інакше — акорду.
              const nh = note.heads?.[k] ?? note.head
              const where = drum
                ? `<unpitched><display-step>${STEPS[p.step]}</display-step><display-octave>${p.octave}</display-octave></unpitched>`
                : `<pitch><step>${STEPS[p.step]}</step>${p.alter ? `<alter>${p.alter}</alter>` : ""}<octave>${p.octave + (note.ott ?? 0)}</octave></pitch>`
              out.push(
                `<note>${note.grace === "long" ? "<grace/>" : note.grace ? '<grace slash="yes"/>' : note.cue ? "<cue/>" : ""}${k > 0 ? "<chord/>" : ""}${where}${note.grace ? "" : `<duration>${durTicks}</duration>`}${note.cue ? "" : tie}${
                  drum ? `<instrument id="P${pi + 1}-I${drumKey(text, note.dk?.[k])}"/>` : ""
                }<voice>${voiceNo}</voice>${typeXml}${drum ? "" : accidental}${tup}${
                  stemDir ? `<stem>${stemDir}</stem>` : ""
                }${
                  drum && drum.head !== "normal"
                    ? `<notehead>${drum.head === "triangle" ? "triangle" : drum.head === "circle-x" ? "circle-x" : "x"}</notehead>`
                    : nh
                      ? nh === "paren"
                        ? '<notehead parentheses="yes">normal</notehead>'
                        : `<notehead>${nh}</notehead>`
                      : ""
                }${staffTag}${beam}${notations ? `<notations>${notations}</notations>` : ""}${k === 0 ? lyrics : ""}</note>`,
              )
            })
            if (!note.grace) {
              prevTies = next
              pos = add(pos, f.dur)
            }
            closeWedge(note, eventId(f.path))
          })
          ties.set(vkey, prevTies)
        })
        }
        if (xmlN[ls]) writeVoices(false, true)
        if (xmlT[ls]) writeVoices(true, !xmlN[ls])
      }

      if (pi === 0) {
        if (measure.fine) out.push(`<direction placement="above"><direction-type><words font-style="italic">Fine</words></direction-type><staff>1</staff><sound fine="yes"/></direction>`)
        if (measure.toCoda)
          out.push(`<direction placement="above"><direction-type><words>To Coda</words></direction-type><direction-type><coda/></direction-type><staff>1</staff><sound tocoda="coda"/></direction>`)
        if (measure.jump)
          out.push(
            `<direction placement="above"><direction-type><words font-style="italic">${esc(jumpText(measure.jump, measure.jumpRep))}</words></direction-type><staff>1</staff><sound ${measure.jump.startsWith("D.C.") ? 'dacapo="yes"' : 'dalsegno="segno"'}/></direction>`,
          )
      }
      // Права риска: подвійна, кінцева, кінець повтору, кінець вольти.
      const last = mi === doc.measures.length - 1
      const style =
        measure.repEnd !== undefined
          ? "light-heavy"
          : measure.bar === "double"
            ? "light-light"
            : measure.bar === "final" || (last && !measure.bar)
              ? "light-heavy"
              : measure.bar === "dashed" || measure.bar === "dotted" || measure.bar === "heavy" || measure.bar === "tick" || measure.bar === "short"
                ? measure.bar
                : measure.bar === "none"
                  ? "none"
                  : null
      if (style || endingStop) {
        // Вольта, після якої повтору немає (остання), — «discontinue»: без гачка вниз.
        const endType = measure.repEnd !== undefined ? "stop" : "discontinue"
        out.push(
          `<barline location="right">${style ? `<bar-style>${style}</bar-style>` : ""}${
            endingStop ? `<ending number="${endingKey}" type="${endType}"/>` : ""
          }${measure.repEnd !== undefined ? `<repeat direction="backward"${measure.repEnd > 2 ? ` times="${measure.repEnd}"` : ""}/>` : ""}</barline>`,
        )
      }
      out.push("</measure>")
    })
    out.push("</part>")
    staffBase += nStaves
  })
  out.push("</score-partwise>")
  return out.join("\n")
}

// ── .mxl: стиснутий MusicXML (zip) ─────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Найпростіший zip (без стиснення, «stored») — його читає будь-яка програма. */
export function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const f of files) {
    const name = enc.encode(f.name)
    const crc = crc32(f.data)
    const local = new Uint8Array(30 + name.length)
    const dv = new DataView(local.buffer)
    dv.setUint32(0, 0x04034b50, true)
    dv.setUint16(4, 20, true)
    dv.setUint16(6, 0x0800, true) // імена в UTF-8
    dv.setUint16(8, 0, true)
    dv.setUint32(14, crc, true)
    dv.setUint32(18, f.data.length, true)
    dv.setUint32(22, f.data.length, true)
    dv.setUint16(26, name.length, true)
    local.set(name, 30)
    chunks.push(local, f.data)
    const cen = new Uint8Array(46 + name.length)
    const cv = new DataView(cen.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, f.data.length, true)
    cv.setUint32(24, f.data.length, true)
    cv.setUint16(28, name.length, true)
    cv.setUint32(42, offset, true)
    cen.set(name, 46)
    central.push(cen)
    offset += local.length + f.data.length
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  const all = [...chunks, ...central, end]
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0))
  let p = 0
  for (const c of all) {
    out.set(c, p)
    p += c.length
  }
  return out
}

/** Nota → .mxl (MusicXML у zip, як зберігає MuseScore). */
export function toMxl(doc: NotaDoc, opts: MusicXmlOptions = {}): Uint8Array {
  const enc = new TextEncoder()
  const container =
    '<?xml version="1.0" encoding="UTF-8"?><container><rootfiles><rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>'
  return zipStore([
    { name: "mimetype", data: enc.encode("application/vnd.recordare.musicxml") },
    { name: "META-INF/container.xml", data: enc.encode(container) },
    { name: "score.musicxml", data: enc.encode(toMusicXml(doc, opts)) },
  ])
}

/** Які ударні трапляються в партії (клавіші MIDI) — для списку інструментів партії. */
function kitKeys(doc: NotaDoc, pi: number): number[] {
  let first = 0
  for (let i = 0; i < pi; i++) first += doc.parts[i].staves.length
  const count = doc.parts[pi].staves.length
  const keys = new Set<number>()
  for (const m of doc.measures)
    for (let s = first; s < first + count; s++)
      for (const v of m.s[s]?.v ?? [])
        for (const ev of v) {
          const list: NotaEvent[] = "tup" in ev ? ev.e : [ev]
          for (const e of list) if ("n" in e) e.n.forEach((t, k) => keys.add(drumKey(t, e.dk?.[k])))
        }
  return keys.size ? [...keys].sort((a, b) => a - b) : [38]
}
