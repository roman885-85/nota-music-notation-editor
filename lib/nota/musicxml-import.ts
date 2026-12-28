/**
 * MusicXML → Nota.
 *
 * MusicXML дає розпізнавання нот (Audiveris), MuseScore, Finale, Sibelius,
 * Dorico — це загальний обмінний формат. Тут він перетворюється на наш:
 * ноти й акорди по голосах, слова по куплетах, ліги, тріолі, динаміка,
 * буквені акорди, повтори й вольти, зміни тональності, розміру й ключа.
 *
 * Розбір терпимий до помилок розпізнавання: порожній такт стає паузою на
 * весь такт, дірка в голосі — паузою (у другому голосі — невидимою),
 * незрозуміле мовчки пропускається, а не зупиняє імпорт.
 */

import { alignSystems } from "./omr-systems"
import { parseXml, child, children, childText, type XmlNode } from "./xml"
import { navigationOf, styleText, type Navigation } from "./directions"
import { brokenTuplet, fitVoice } from "./bar-repair"
import { drumKey } from "./drums"
import { defaultSounds } from "./instruments"
import { foldTabStaves, frettedKind } from "./guitar"
import { programByName } from "./auto-instruments"
import {
  type Frac,
  frac,
  add,
  sub,
  cmp,
  mul,
  ZERO,
  STEPS,
  formatPitch,
  parsePitch,
  midiOf,
  toNum,
  formatDur,
  durValue,
  durOfValue,
  splitValue,
  type Dur,
} from "./music"
import type {
  Articulation,
  Clef,
  NotaDoc,
  NotaEvent,
  NotaMeasure,
  NotaPart,
  NoteEvent,
  RestEvent,
  StaffMeasure,
  TabDef,
  Tempo,
  TupletEvent,
} from "./types"
import { settleGraces, type FermataKind, type NoteHead } from "./types"

/** Прийоми гри MusicXML (<technical>) → штрихи Nota. */
const TECHNICAL: [string, Articulation][] = [
  ["up-bow", "upBow"],
  ["down-bow", "downBow"],
  ["harmonic", "harmonic"],
  ["snap-pizzicato", "snapPizz"],
  ["stopped", "stopped"],
  ["open", "open"],
  ["double-tongue", "doubleTongue"],
  ["triple-tongue", "tripleTongue"],
  ["heel", "heel"],
  ["toe", "toe"],
]

/** Знак над треллю MusicXML → альтерація. */
const ACC_MARK: Record<string, number> = { sharp: 1, flat: -1, natural: 0, "double-sharp": 2, "sharp-sharp": 2, "flat-flat": -2 }

/** Вид фермати MusicXML → Nota (normal, half-curve, curlew — звичайна). */
const FERMATA_OF: Record<string, FermataKind> = { angled: "short", "double-angled": "vshort", square: "long", "double-square": "vlong", "double-dot": "long" }

/** Голівки MusicXML (<notehead>) → форма Nota; ударні свої голівки мають у таблиці (drums.ts). */
const HEAD_OF: Record<string, NoteHead> = {
  x: "x",
  cross: "x",
  "circle-x": "x",
  diamond: "diamond",
  slash: "slash",
  triangle: "triangle",
  "inverted triangle": "triangle",
  square: "square",
  rectangle: "square",
}

const TYPE_BASE: Record<string, number> = {
  breve: 0,
  whole: 1,
  half: 2,
  quarter: 4,
  eighth: 8,
  "16th": 16,
  "32nd": 32,
  "64th": 64,
  "128th": 64,
}

/** Італійські й наші слова темпу: ремарка з них стає назвою темпу, а не просто текстом. */
const TEMPO_WORDS =
  /^(grave|largo|larghetto|lento|adagio|adagietto|andante|andantino|moderato|allegretto|allegro|vivace|vivo|presto|prestissimo|maestoso|risoluto|con\s|tempo\s|a\s?tempo|медленно|умеренно|спокойно|нежно|торжественно|оживл|не\s?спеш|быстро|скоро|широко|певуче|с\s|помірно|повільно|урочисто|жваво|швидко|ніжно|спокійно|широко|співуче|не\s?поспіша)/i

/** Ремарки, що позначають розділ, а не спосіб виконання. */
/** Постійний порядок знаків у події (туди й назад через MusicXML — те саме). */
const ART_ORDER: Articulation[] = ["fermata", "staccato", "staccatissimo", "accent", "tenuto", "marcato", "breath", "trill", "mordent", "prall", "turn", "iturn", "arpeggio", "caesura", "portato"]

const SECTION_WORDS = /^(припев|приспів|chorus|refrain|куплет|verse|кода|coda|вступ|вступление|intro|заспів|запев|fine)\b/i

type RawNote = {
  staff: number
  voice: string
  onset: Frac
  dur: Frac
  /** Записана тривалість: з <type>/<dot>, якщо була. */
  written: Dur | null
  tuplet: [number, number] | null
  tupletStart: boolean
  tupletStop: boolean
  pitches: string[]
  /** Ударні: клавіша MIDI (<instrument> → midi-unpitched) для кожної висоти, якщо відома. */
  drums: (number | null)[]
  rest: boolean
  measureRest: boolean
  hidden: boolean
  grace: boolean
  /** Форшлаг перекреслений (slash="yes") — короткий; без риски одиночний — довгий (аподжатура). */
  graceSlash: boolean
  /** Нота-підказка (<cue/>): малюється, не звучить. */
  cue: boolean
  /** Вид фермати (<fermata>angled</fermata> — коротка…). */
  fermataKind?: FermataKind
  /** Знак над треллю (<accidental-mark>). */
  trillAlter?: number
  /** Аплікатура, струна, лад цієї висоти (<technical>). */
  fing?: string
  strNo?: number
  fret?: number
  /** l.v. (<tied type="let-ring"/>). */
  lv: boolean
  /** Форма голівки (<notehead>). */
  head?: NoteHead
  lyrics: Map<number, RawLyric>
  /** Слова над нотоносцем (<lyric placement="above">) — свій текст верхнього голосу. */
  lyricsAbove: boolean
  /** Слова другим рядком того самого куплета (<lyric name="second">) — свій текст нижнього голосу. */
  lyricsSecond: boolean
  slurStart: number
  slurStop: number
  /** Пунктирні ліги: зв'язувальна від цієї ноти (<tied line-type="dashed">) і фразувальні (<slur line-type="dashed">). */
  tieDash: boolean
  dashStart: number
  dashStop: number
  /** Номери ліг, що тут кінчаються й починаються пунктиром: кінець пунктирної впізнається лише за номером початку. */
  stopNums: string[]
  dashNums: string[]
  art: Set<Articulation>
  /** Тремоло: риски на штилі (ornaments/tremolo type="single"). */
  trem?: number
  /** Глісандо чи slide звідси до наступної ноти. */
  gl?: boolean
  /** Гітара (п. 70): hammer-on / pull-off звідси до наступної ноти; підтяжка (півтони, повернути, заздалегідь). */
  hopo?: boolean
  bend?: number
  bendRel?: boolean
  bendPre?: boolean
  beam: string | null
  stem: "up" | "down" | null
  order: number
  /** Місце ноти в такті (default-x, десяті частки проміжку) — для вирівнювання розпізнаного (lib/nota/omr-align.ts). */
  x?: number
  /** Надрукований знак альтерації біля ноти (<accidental>) — для виправлення ключових знаків (lib/nota/omr-key.ts). */
  acc?: string
}

type Direction = {
  staff: number
  onset: Frac
  dyn?: string
  wedge?: "crescendo" | "diminuendo"
  /** Кінець вилки (буває в одному <direction> разом із початком наступної). */
  wedgeStop?: boolean
  words?: string
  tempo?: Tempo
  rehearsal?: string
  /** Репетиційна позначка в рамці. */
  reh?: string
  /** Педаль: натиснути, відпустити, перебрати. */
  pedal?: "d" | "u" | "c"
  /** Середня педаль (sostenuto) і ліва (una corda / tre corde). */
  sost?: "d" | "u"
  uc?: "d" | "u"
  /** Октавна лінія: на скільки октав звучить вище записаного (0 — кінець лінії). */
  octave?: number
  /** Переходи й мітки (п. 67): знаки сеньо й коди, <sound dacapo…>, надписи «D.S. al Fine», «To Coda», «Fine». */
  nav?: Navigation
  /** Вказівка для всієї системи (system="only-top" / "also-top"): так пишуть позначення темпу. */
  system?: boolean
}

type Harmony = { staff: number; onset: Frac; text: string }

type PartMeasure = {
  notes: RawNote[]
  directions: Direction[]
  harmonies: Harmony[]
  /** Цифровка (генерал-бас) — до ноти, що звучить у ту мить. */
  figures: Harmony[]
  key?: number
  mode?: "major" | "minor"
  time?: string
  clefs: Map<number, Clef>
  length: Frac
  repStart?: boolean
  repEnd?: number
  /** Переходи й мітки такту (п. 67). */
  nav?: Navigation
  /** Повтор такту (%): скільки тактів повторює (measure-style/measure-repeat). */
  mrpt?: 1 | 2 | 4
  bar?: NotaMeasure["bar"]
  ending?: { numbers: number[]; type: string }[]
  implicit: boolean
  /** Скільки в такті нот (кінець найпізнішої, без пауз «на весь такт» і форшлагів): затакт без позначки implicit. */
  content: Frac
  newSystem?: boolean
  newPage?: boolean
  multiRest?: number
  /** <staff-details print-object>: чи не надруковано нотоносців партії в системі, що тут починається. */
  unseen?: boolean
}

type PartInfo = { id: string; name: string; abbr: string; program?: number; drums?: Map<string, number> }

type PartData = {
  id: string
  name: string
  abbr: string
  program?: number
  drums?: Map<string, number>
  staves: number
  clefs: Clef[]
  /** Ліній у нотоносцях (<staff-details><staff-lines>), якщо не 5. */
  lines: (number | undefined)[]
  /** Табулатура (ключ TAB): строй (<staff-tuning>, від першої струни) і каподастр (<capo>). */
  tab: ({ tuning?: string[]; capo?: number } | undefined)[]
  measures: PartMeasure[]
  /** Октав між записом і звучанням з <transpose> (контрабас: −1); undefined — у файлі не сказано. */
  sounds?: number
  /** Півтонів строю з <transpose> понад октави (кларнет в B: −2); 0 чи немає — як записано. */
  transpose?: number
}

function clefOf(node: XmlNode): Clef {
  const sign = childText(node, "sign").toUpperCase()
  const line = Number(childText(node, "line") || 0)
  const octave = Number(childText(node, "clef-octave-change") || 0)
  if (sign === "F") return octave === -1 ? "F8" : line === 3 ? "F3" : "F"
  if (sign === "C") return line === 1 ? "C1" : line === 2 ? "C2" : line === 4 ? "C4" : line === 5 ? "C5" : "C3"
  if (sign === "PERCUSSION") return "perc"
  // Табулатура: ноти в ній — ті самі висоти гітари (lib/nota/guitar.ts); ключ — гітарний.
  if (sign === "TAB") return "G8"
  if (sign === "G" && octave === -1) return "G8"
  if (sign === "G" && octave === 1) return "G8va"
  return "G"
}

function harmonyText(node: XmlNode): string {
  const root = child(node, "root")
  if (!root) return ""
  const step = childText(root, "root-step")
  const alter = Number(childText(root, "root-alter") || 0)
  const kind = child(node, "kind")
  const kindValue = kind?.text.trim() ?? ""
  let suffix = kind?.attrs.text ?? ""
  if (!kind?.attrs.text) {
    const map: Record<string, string> = {
      major: "",
      minor: "m",
      augmented: "+",
      diminished: "dim",
      dominant: "7",
      "major-seventh": "maj7",
      "minor-seventh": "m7",
      "diminished-seventh": "dim7",
      "augmented-seventh": "+7",
      "half-diminished": "m7b5",
      "major-minor": "m(maj7)",
      "major-sixth": "6",
      "minor-sixth": "m6",
      "dominant-ninth": "9",
      "major-ninth": "maj9",
      "minor-ninth": "m9",
      "suspended-second": "sus2",
      "suspended-fourth": "sus4",
      power: "5",
    }
    suffix = map[kindValue] ?? ""
  }
  const acc = alter > 0 ? "#".repeat(alter) : alter < 0 ? "b".repeat(-alter) : ""
  let text = `${step}${acc}${suffix}`
  const bass = child(node, "bass")
  if (bass) {
    const bStep = childText(bass, "bass-step")
    const bAlter = Number(childText(bass, "bass-alter") || 0)
    text += `/${bStep}${bAlter > 0 ? "#".repeat(bAlter) : bAlter < 0 ? "b".repeat(-bAlter) : ""}`
  }
  return text
}

function readNote(node: XmlNode, divisions: number, onset: Frac, order: number, drumKeys?: Map<string, number>): RawNote {
  const staff = Math.max(1, Number(childText(node, "staff") || 1))
  const voice = childText(node, "voice") || "1"
  const durDiv = Number(childText(node, "duration") || 0)
  const graceNode = child(node, "grace")
  const grace = !!graceNode
  const graceSlash = graceNode?.attrs.slash === "yes"
  const typeText = childText(node, "type")
  const dots = children(node, "dot").length
  const tm = child(node, "time-modification")
  const tuplet: [number, number] | null = tm
    ? [Number(childText(tm, "actual-notes") || 3), Number(childText(tm, "normal-notes") || 2)]
    : null
  const written: Dur | null = typeText in TYPE_BASE ? { base: TYPE_BASE[typeText], dots } : null
  const restNode = child(node, "rest")
  const pitchNode = child(node, "pitch") ?? child(node, "unpitched")
  const pitches: string[] = []
  const drums: (number | null)[] = []
  const ties = [...children(node, "tie"), ...children(child(node, "notations"), "tied")]
  const tieStart = ties.some((t) => t.attrs.type === "start" || t.attrs.type === "continue")
  const lv = ties.some((t) => t.attrs.type === "let-ring")
  const tieDash = ties.some((t) => t.attrs.type === "start" && t.attrs["line-type"] === "dashed")
  const cue = !!child(node, "cue")
  const nh = child(node, "notehead")
  // Ударні (unpitched): голівка — частина запису інструмента (lib/nota/drums.ts), не штрих.
  const head: NoteHead | undefined = child(node, "unpitched") ? undefined : nh?.attrs.parentheses === "yes" ? "paren" : HEAD_OF[(nh?.text ?? "").trim()]
  if (pitchNode && !restNode) {
    const step = childText(pitchNode, "step") || childText(pitchNode, "display-step") || "C"
    const octave = Number(childText(pitchNode, "octave") || childText(pitchNode, "display-octave") || 4)
    const alter = Math.round(Number(childText(pitchNode, "alter") || 0))
    const stepIndex = Math.max(0, STEPS.indexOf(step.toUpperCase() as (typeof STEPS)[number]))
    const cautionary = child(node, "accidental")?.attrs
    const force = !!cautionary && (cautionary.cautionary === "yes" || cautionary.editorial === "yes")
    pitches.push(formatPitch({ step: stepIndex, alter: Math.max(-2, Math.min(2, alter)), octave, tie: tieStart, force }))
    drums.push(drumKeys?.get(child(node, "instrument")?.attrs.id ?? "") ?? null)
  }

  const lyrics = new Map<number, RawLyric>()
  const lyricNodes = children(node, "lyric")
  const worded = lyricNodes.filter((ly) => children(ly, "text").some((t) => t.text.trim()))
  lyricNodes.forEach((ly, i) => {
    const num = Number(String(ly.attrs.number ?? "").replace(/\D+/g, "")) || i + 1
    const text = children(ly, "text")
      .map((t) => t.text)
      .join(children(ly, "elision").length ? "‿" : "")
      .trim()
    const extend = !!child(ly, "extend") && child(ly, "extend")?.attrs.type !== "stop"
    const cur: RawLyric = { text, syllabic: childText(ly, "syllabic") || "single", extend }
    // Два склади одного куплету на одній ноті: так розпізнавання віддає слово між
    // нотами («ра» і «в» з «…ра в пол-но-те»). Другий не затирає перший — інакше
    // склад пропадає, а на ноті лишається «в».
    const prev = lyrics.get(num)
    lyrics.set(num, prev?.text && text ? joinLyrics(prev, cur) : text || !prev ? cur : prev)
  })

  const notations = child(node, "notations")
  let slurStart = 0
  let slurStop = 0
  let dashStart = 0
  const stopNums: string[] = []
  const dashNums: string[] = []
  const art = new Set<Articulation>()
  let trem: number | undefined
  let gl = false
  let tupletStart = false
  let tupletStop = false
  let fermataKind: FermataKind | undefined
  let trillAlter: number | undefined
  let fing: string | undefined
  let strNo: number | undefined
  let fret: number | undefined
  let hopo = false
  let bend: number | undefined
  let bendRel = false
  let bendPre = false
  for (const n of notations ? [notations] : []) {
    for (const s of children(n, "slur")) {
      if (s.attrs.type === "start" && s.attrs["line-type"] === "dashed") {
        dashStart++
        dashNums.push(s.attrs.number ?? "1")
      } else if (s.attrs.type === "start") slurStart++
      else if (s.attrs.type === "stop") {
        slurStop++
        stopNums.push(s.attrs.number ?? "1")
      }
    }
    const fermataNode = child(n, "fermata")
    if (fermataNode) {
      art.add("fermata")
      fermataKind = FERMATA_OF[(fermataNode.text ?? "").trim()]
    }
    const arts = child(n, "articulations")
    if (arts) {
      if (child(arts, "staccato")) art.add("staccato")
      if (child(arts, "staccatissimo")) art.add("staccatissimo")
      if (child(arts, "spiccato")) art.add("spiccato")
      if (child(arts, "accent")) art.add("accent")
      if (child(arts, "strong-accent")) art.add("marcato")
      if (child(arts, "tenuto")) art.add("tenuto")
      if (child(arts, "breath-mark")) art.add("breath")
      if (child(arts, "caesura")) art.add("caesura")
      if (child(arts, "detached-legato")) art.add("portato")
      if (child(arts, "stress")) art.add("stress")
      if (child(arts, "unstress")) art.add("unstress")
      if (child(arts, "soft-accent")) art.add("softAccent")
      for (const j of ["scoop", "plop", "doit", "falloff"] as const) if (child(arts, j)) art.add(j)
    }
    // Прикраси: трель, мордент (з рискою — нижній), пральтриллер (inverted-mordent), групето.
    const orn = child(n, "ornaments")
    if (orn) {
      if (child(orn, "trill-mark")) art.add("trill")
      const mord = child(orn, "mordent")
      if (mord) art.add(mord.attrs.long === "yes" ? "mordentLong" : "mordent")
      const imord = child(orn, "inverted-mordent")
      if (imord) art.add(imord.attrs.long === "yes" ? "prallprall" : "prall")
      if (child(orn, "turn") || child(orn, "vertical-turn") || child(orn, "haydn")) art.add("turn")
      if (child(orn, "delayed-turn")) art.add("delayedTurn")
      if (child(orn, "inverted-turn") || child(orn, "delayed-inverted-turn") || child(orn, "inverted-vertical-turn")) art.add("iturn")
      if (child(orn, "shake")) art.add("shake")
      // Хвиляста лінія без трелі — вібрато (гітара, п. 70).
      if (!child(orn, "trill-mark") && children(orn, "wavy-line").some((w) => w.attrs.type === "start")) art.add("vibrato")
      if (children(orn, "other-ornament").some((o) => /vibrat/i.test(o.text) || /vibrato/i.test(o.attrs.smufl ?? ""))) art.add("vibrato")
      if (child(orn, "schleifer")) art.add("schleifer")
      // Знак над треллю (accidental-mark у <ornaments>).
      const am = child(orn, "accidental-mark")
      if (am) trillAlter = ACC_MARK[(am.text ?? "").trim()]
      const tr = child(orn, "tremolo")
      if (tr && (tr.attrs.type ?? "single") === "single") trem = Math.max(1, Math.min(4, Number(tr.text.trim() || 3)))
      // Невимірне тремоло (buzz, фрулато).
      if (tr?.attrs.type === "unmeasured") art.add("flutter")
    }
    // Прийоми гри (<technical>): смичок, флажолет, піцикато Бартока, мідь, язик, орган; аплікатура,
    // струна й лад — для кожної висоти окремо.
    const tech = child(n, "technical")
    if (tech) {
      for (const [tag, a] of TECHNICAL) if (child(tech, tag)) art.add(a)
      const fg = childText(tech, "fingering").trim()
      if (fg) fing = fg
      const st = Number(childText(tech, "string"))
      if (st > 0) strNo = st
      const fr = childText(tech, "fret")
      if (fr !== "" && Number.isFinite(Number(fr))) fret = Number(fr)
      // Гітара (п. 70): hammer-on / pull-off, підтяжка, приглушення долонею.
      if ([...children(tech, "hammer-on"), ...children(tech, "pull-off")].some((h) => h.attrs.type === "start")) hopo = true
      for (const b of children(tech, "bend")) {
        const alter = Math.abs(Number(childText(b, "bend-alter") || 0))
        if (child(b, "release")) bendRel = true
        if (child(b, "pre-bend")) bendPre = true
        if (alter > 0 && bend === undefined) bend = alter
      }
      if (children(tech, "other-technical").some((o) => /palm\s*mut|^\s*p\.?\s*m\.?\s*$/i.test(o.text))) art.add("palmMute")
    }
    const arp = child(n, "arpeggiate")
    if (arp) art.add(arp.attrs.direction === "down" ? "arpeggioDown" : "arpeggio")
    if (child(n, "non-arpeggiate")) art.add("nonArpeggio")
    if ([...children(n, "glissando"), ...children(n, "slide")].some((g) => g.attrs.type === "start")) gl = true
    for (const t of children(n, "tuplet")) {
      if (t.attrs.type === "start") tupletStart = true
      if (t.attrs.type === "stop") tupletStop = true
    }
  }
  const beamNode = children(node, "beam").find((b) => (b.attrs.number ?? "1") === "1")
  const stemText = childText(node, "stem")
  const dx = Number(node.attrs["default-x"])
  const printed = (child(node, "accidental")?.text ?? "").trim()
  return {
    ...(node.attrs["default-x"] !== undefined && Number.isFinite(dx) ? { x: dx } : {}),
    ...(printed ? { acc: printed } : {}),
    staff,
    voice,
    onset,
    dur: grace ? ZERO : frac(durDiv, divisions * 4),
    written,
    tuplet,
    tupletStart,
    tupletStop,
    pitches,
    drums,
    rest: !!restNode,
    measureRest: restNode?.attrs.measure === "yes",
    hidden: node.attrs["print-object"] === "no",
    grace,
    graceSlash,
    cue,
    lv,
    ...(fermataKind ? { fermataKind } : {}),
    ...(trillAlter !== undefined ? { trillAlter } : {}),
    ...(fing ? { fing } : {}),
    ...(strNo ? { strNo } : {}),
    ...(fret !== undefined ? { fret } : {}),
    ...(head ? { head } : {}),
    lyrics,
    lyricsAbove: worded.length > 0 && worded.every((ly) => ly.attrs.placement === "above"),
    lyricsSecond: worded.length > 0 && worded.every((ly) => ly.attrs.name === "second"),
    slurStart,
    slurStop,
    tieDash,
    dashStart,
    dashStop: 0,
    stopNums,
    dashNums,
    art,
    ...(trem ? { trem } : {}),
    ...(gl ? { gl } : {}),
    ...(hopo ? { hopo } : {}),
    ...(bend ? { bend } : {}),
    ...(bendRel ? { bendRel } : {}),
    ...(bendPre ? { bendPre } : {}),
    beam: beamNode ? beamNode.text.trim() : null,
    stem: stemText === "up" || stemText === "down" ? stemText : null,
    order,
  }
}

function readPart(partNode: XmlNode, info: PartInfo): PartData {
  let divisions = 1
  let staves = 1
  const clefs: Clef[] = []
  const staffLines: (number | undefined)[] = []
  const tabs: ({ tuning?: string[]; capo?: number } | undefined)[] = []
  const tabClef = new Set<number>()
  const measures: PartMeasure[] = []
  let sounds: number | undefined
  let transpose: number | undefined
  let order = 0
  const dashedOpen = new Set<string>() // номери фразувальних ліг, відкритих пунктиром
  let timeLen = frac(1)
  // Повтор такту (%): від measure-repeat type="start" до type="stop" (не включно) — такти-повтори.
  let measureRepeat: 0 | 1 | 2 | 4 = 0
  for (const m of children(partNode, "measure")) {
    const pm: PartMeasure = {
      notes: [],
      directions: [],
      harmonies: [],
      figures: [],
      clefs: new Map(),
      length: timeLen,
      implicit: m.attrs.implicit === "yes",
      content: ZERO,
    }
    let pos: Frac = ZERO
    let maxPos: Frac = ZERO
    let lastOnset: Frac = ZERO
    for (const el of m.children) {
      switch (el.name) {
        case "attributes": {
          const div = Number(childText(el, "divisions") || 0)
          if (div > 0) divisions = div
          const st = Number(childText(el, "staves") || 0)
          if (st > 0) staves = st
          // Як звучить відносно запису: беремо перше <transpose>: октави — в sounds, решта півтонів строю (кларнет в B: −2;
          // тенор в B: −14 — октава й −2) — в transpose.
          const tr = child(el, "transpose")
          if (tr && sounds === undefined) {
            const chromatic = Number(childText(tr, "chromatic") || 0)
            sounds = Number(childText(tr, "octave-change") || 0) + Math.round(chromatic / 12)
            transpose = chromatic - 12 * Math.round(chromatic / 12)
          }
          const key = child(el, "key")
          if (key && childText(key, "fifths") !== "") {
            pm.key = Number(childText(key, "fifths"))
            const mode = childText(key, "mode")
            if (mode === "minor" || mode === "major") pm.mode = mode
          }
          const time = child(el, "time")
          if (time) {
            const beats = childText(time, "beats")
            const type = childText(time, "beat-type")
            const sym = time.attrs.symbol
            if (sym === "common" && beats === "4" && type === "4") pm.time = "C"
            else if (sym === "cut" && beats === "2" && type === "2") pm.time = "C|"
            else if (/^\d+(\+\d+)*$/.test(beats) && /^\d+$/.test(type)) pm.time = `${beats}/${type}`
            // Складений розмір («3+2») — сума долей.
            const sum = beats.split("+").reduce((a, x) => a + (Number(x) || 0), 0)
            if (/^\d+(\+\d+)*$/.test(beats) && /^\d+$/.test(type)) timeLen = frac(sum, Number(type))
            pm.length = timeLen
          }
          for (const sd of children(el, "staff-details")) {
            if (sd.attrs["print-object"]) pm.unseen = sd.attrs["print-object"] === "no"
            const n = Number(sd.attrs.number ?? 1)
            const lines = Number(childText(sd, "staff-lines"))
            if (lines > 0 && lines !== 5) staffLines[n - 1] = lines
            // Строй табулатури: <staff-tuning line> — line 1 найнижча лінія (басова струна).
            const tunes = children(sd, "staff-tuning")
              .map((t) => {
                const step = childText(t, "tuning-step").trim().toUpperCase()
                const alter = Number(childText(t, "tuning-alter") || 0)
                const octave = Number(childText(t, "tuning-octave"))
                const pitch = STEPS.includes(step as (typeof STEPS)[number]) && Number.isFinite(octave) ? formatPitch({ step: STEPS.indexOf(step as (typeof STEPS)[number]), alter: Math.round(alter), octave }) : ""
                return { line: Number(t.attrs.line ?? 0), pitch }
              })
              .filter((t) => t.line > 0 && t.pitch)
              .sort((a, b) => b.line - a.line)
            const capo = Number(childText(sd, "capo") || 0)
            if (tunes.length || capo > 0) tabs[n - 1] = { ...(tunes.length ? { tuning: tunes.map((t) => t.pitch) } : {}), ...(capo > 0 ? { capo } : {}) }
          }
          for (const c of children(el, "clef")) {
            const n = Number(c.attrs.number ?? 1)
            const clef = clefOf(c)
            if (childText(c, "sign").trim().toUpperCase() === "TAB") tabClef.add(n)
            if (cmp(pos, ZERO) === 0 && measures.length === 0) clefs[n - 1] = clef
            else pm.clefs.set(n, clef)
          }
          const ms = child(el, "measure-style")
          const mrep = child(ms, "measure-repeat")
          if (mrep) {
            const k = Number(mrep.text || 1)
            if (mrep.attrs.type === "start") measureRepeat = k === 2 ? 2 : k === 4 ? 4 : 1
            else if (mrep.attrs.type === "stop") measureRepeat = 0
          }
          const multi = Number(childText(ms, "multiple-rest") || 0)
          if (multi > 1) pm.multiRest = multi
          break
        }
        case "note": {
          const isChord = !!child(el, "chord")
          const onset = isChord ? lastOnset : pos
          const note = readNote(el, divisions, onset, order++, info.drums)
          // кінець пунктирної фразувальної ліги — той, чий номер відкрито пунктиром
          for (const num of note.stopNums)
            if (dashedOpen.delete(num)) {
              note.slurStop--
              note.dashStop++
            }
          for (const num of note.dashNums) dashedOpen.add(num)
          pm.notes.push(note)
          if (!isChord && !note.grace) {
            lastOnset = pos
            pos = add(pos, note.dur)
          } else if (!isChord) {
            lastOnset = pos
          }
          if (cmp(pos, maxPos) > 0) maxPos = pos
          if (!note.grace && !note.measureRest) {
            const end = add(onset, note.dur)
            if (cmp(end, pm.content) > 0) pm.content = end
          }
          break
        }
        case "backup":
          pos = sub(pos, frac(Number(childText(el, "duration") || 0), divisions * 4))
          if (cmp(pos, ZERO) < 0) pos = ZERO
          break
        case "forward":
          pos = add(pos, frac(Number(childText(el, "duration") || 0), divisions * 4))
          if (cmp(pos, maxPos) > 0) maxPos = pos
          break
        case "direction": {
          const staff = Number(childText(el, "staff") || 1)
          const offsetDiv = Number(childText(el, "offset") || 0)
          const onset = add(pos, frac(offsetDiv, divisions * 4))
          const dir: Direction = { staff, onset, ...(el.attrs.system === "only-top" || el.attrs.system === "also-top" ? { system: true } : {}) }
          for (const dt of children(el, "direction-type")) {
            const dyn = child(dt, "dynamics")
            if (dyn) {
              const d = dyn.children[0]?.name
              // <other-dynamics> — текстом (sff, sp, spp…): беремо, якщо це відома динаміка.
              const other = d === "other-dynamics" ? (dyn.children[0]?.text ?? "").trim() : ""
              if (d && d !== "other-dynamics") dir.dyn = d
              else if (/^(p{1,6}|f{1,6}|mp|mf|sff|sp|spp|sfzp|sfpp)$/.test(other)) dir.dyn = other
            }
            const wedge = child(dt, "wedge")
            if (wedge?.attrs.type === "stop") dir.wedgeStop = true
            else if (wedge && ["crescendo", "diminuendo"].includes(wedge.attrs.type)) dir.wedge = wedge.attrs.type as Direction["wedge"]
            const words = children(dt, "words")
              .map((w) => w.text.trim())
              .filter(Boolean)
              .join(" ")
            if (words) dir.words = dir.words ? `${dir.words} ${words}` : words
            const reh = child(dt, "rehearsal")
            // Репетиційна позначка — у рамці (типово); enclosure="none" — простий напис над тактом.
            if (reh && reh.attrs.enclosure === "none") dir.rehearsal = reh.text.trim()
            else if (reh) dir.reh = reh.text.trim()
            if (child(dt, "segno")) dir.nav = { ...dir.nav, segno: true }
            if (child(dt, "coda")) dir.nav = { ...dir.nav, coda: true }
            const ped = child(dt, "pedal")
            if (ped) {
              const t = ped.attrs.type
              if (t === "sostenuto") dir.sost = "d"
              else if (t === "start") dir.pedal = "d"
              else if (t === "stop") dir.pedal = "u"
              else if (t === "change") dir.pedal = "c"
            }
            // octave-shift: висоти в MusicXML — справжні, а знак «зсуває» лише запис. down — ноти
            // записано нижче, ніж звучать (8va), up — вище (8vb); size 15 — дві октави.
            const oct = child(dt, "octave-shift")
            if (oct) {
              const size = Number(oct.attrs.size || 8) >= 15 ? 2 : 1
              dir.octave = oct.attrs.type === "down" ? size : oct.attrs.type === "up" ? -size : 0
            }
            const metro = child(dt, "metronome")
            if (metro) {
              const unit = childText(metro, "beat-unit")
              const dots = children(metro, "beat-unit-dot").length
              const bpm = Number(childText(metro, "per-minute"))
              if (unit in TYPE_BASE && bpm > 0) {
                dir.tempo = { ...(dir.tempo ?? {}), bpm, beat: formatDur({ base: TYPE_BASE[unit], dots }) }
              }
            }
          }
          const sound = child(el, "sound")
          // Переходи: атрибути <sound> (dacapo, dalsegno, fine, tocoda) і надписи («D.S. al Fine»,
          // «To Coda», «Fine») — у мітки такту, а не в ремарку над нотою.
          const said = navigationOf(dir.words)
          if (said) {
            dir.nav = { ...dir.nav, ...said }
            delete dir.words
          }
          // Педалі звуком: soft-pedal (una corda), sostenuto-pedal.
          if (sound?.attrs["soft-pedal"] === "yes") dir.uc = "d"
          else if (sound?.attrs["soft-pedal"] === "no") dir.uc = "u"
          if (sound?.attrs["sostenuto-pedal"] === "yes") dir.sost = "d"
          else if (sound?.attrs["sostenuto-pedal"] === "no") dir.sost = "u"
          if (/^sost\. \*$/i.test(dir.words ?? "")) delete dir.words
          if (/^una corda$/i.test(dir.words ?? "")) {
            dir.uc = "d"
            delete dir.words
          } else if (/^tre corde$/i.test(dir.words ?? "")) {
            dir.uc = "u"
            delete dir.words
          }
          if (sound?.attrs.dacapo === "yes" && !dir.nav?.jump) dir.nav = { ...dir.nav, jump: "D.C." }
          if (sound?.attrs.dalsegno && !dir.nav?.jump) dir.nav = { ...dir.nav, jump: "D.S." }
          if (sound?.attrs.fine) dir.nav = { ...dir.nav, fine: true }
          if (sound?.attrs.tocoda) {
            // Знак коди з tocoda — це «To Coda» в кінці такту, а не сама кода.
            const { coda: _mark, ...rest } = dir.nav ?? {}
            dir.nav = { ...rest, toCoda: true }
          }
          if (sound?.attrs.segno && !dir.nav?.jump) dir.nav = { ...dir.nav, segno: true }
          if (sound?.attrs.coda && !dir.nav?.toCoda) dir.nav = { ...dir.nav, coda: true }
          if (dir.nav) pm.nav = { ...pm.nav, ...dir.nav }
          if (sound?.attrs.tempo && !dir.tempo?.bpm) {
            const bpm = Number(sound.attrs.tempo)
            if (bpm > 0) dir.tempo = { ...(dir.tempo ?? {}), bpm: Math.round(bpm), beat: "4" }
          }
          pm.directions.push(dir)
          break
        }
        case "figured-bass": {
          // Числа згори вниз, зі знаками: «#6», «6 4», «7».
          const text = children(el, "figure")
            .map((f) => {
              const pre = ({ sharp: "#", flat: "b", natural: "n" } as Record<string, string>)[childText(f, "prefix")] ?? ""
              const suf = ({ sharp: "#", flat: "b", natural: "n", slash: "/", "plus": "+" } as Record<string, string>)[childText(f, "suffix")] ?? ""
              return `${pre}${childText(f, "figure-number")}${suf}`
            })
            .filter(Boolean)
            .join(" ")
          if (text) pm.figures.push({ staff: Number(childText(el, "staff") || 1), onset: pos, text })
          break
        }
        case "harmony": {
          const text = harmonyText(el)
          const offsetDiv = Number(childText(el, "offset") || 0)
          if (text) pm.harmonies.push({ staff: Number(childText(el, "staff") || 1), onset: add(pos, frac(offsetDiv, divisions * 4)), text })
          break
        }
        case "barline": {
          const loc = el.attrs.location ?? "right"
          const style = childText(el, "bar-style")
          const repeat = child(el, "repeat")
          if (repeat?.attrs.direction === "forward") pm.repStart = true
          if (repeat?.attrs.direction === "backward") pm.repEnd = Number(repeat.attrs.times ?? 2) || 2
          if (loc === "right" && !repeat) {
            if (style === "light-light") pm.bar = "double"
            else if (style === "light-heavy") pm.bar = "final"
            else if (style === "dashed") pm.bar = "dashed"
            else if (style === "dotted" || style === "heavy" || style === "tick" || style === "short") pm.bar = style
            else if (style === "heavy-heavy") pm.bar = "heavy"
            else if (style === "none") pm.bar = "none"
          }
          if (child(el, "segno")) pm.nav = { ...pm.nav, segno: true }
          if (child(el, "coda")) pm.nav = { ...pm.nav, coda: true }
          const ending = child(el, "ending")
          if (ending) {
            const numbers = String(ending.attrs.number ?? "")
              .split(/[,\s]+/)
              .map(Number)
              .filter((x) => x > 0)
            ;(pm.ending ??= []).push({ numbers, type: ending.attrs.type ?? "" })
          }
          break
        }
        case "print":
          if (el.attrs["new-page"] === "yes") pm.newPage = true
          else if (el.attrs["new-system"] === "yes") pm.newSystem = true
          break
      }
    }
    // Неповний такт (затакт) — за атрибутом або за тим, що нот менше за розмір.
    if (pm.implicit && cmp(maxPos, ZERO) > 0 && cmp(maxPos, pm.length) < 0) pm.length = maxPos
    if (measureRepeat) pm.mrpt = measureRepeat
    measures.push(pm)
  }
  for (let s = 0; s < staves; s++) clefs[s] ??= s === staves - 1 && staves > 1 ? "F" : "G"
  // Строй без ключа TAB — лише відомості про струни нотного стану (не табулатура).
  const tab = clefs.map((_, k) => (tabClef.has(k + 1) ? (tabs[k] ?? {}) : undefined))
  return { ...info, staves, clefs, lines: staffLines, tab, measures, ...(sounds !== undefined ? { sounds } : {}), ...(transpose ? { transpose } : {}) }
}

/** Порожній такт за зразком: спільне для всієї партитури (тональність, розмір, риски, повтори) лишається. */
function blankMeasure(like: PartMeasure): PartMeasure {
  return { ...like, notes: [], directions: [], harmonies: [], figures: [], clefs: new Map(), content: ZERO, mrpt: undefined }
}

/**
 * Повтор такту (%) лише в одного інструмента: у Nota цей знак — на весь такт партитури, тож у такій партії він мовчав би
 * (бубон «Dancing Queen» — 86 тактів). Ставимо в такт ноти того, який він повторює; слова — ні. Де знак в усіх партіях —
 * лишається знаком.
 */
function writeOutRepeats(parts: PartData[]): void {
  if (parts.length < 2) return
  const count = Math.max(...parts.map((p) => p.measures.length))
  for (let i = 0; i < count; i++) {
    if (parts.every((p) => !p.measures[i] || p.measures[i].mrpt)) continue
    for (const p of parts) {
      const pm = p.measures[i]
      if (!pm?.mrpt) continue
      const src = p.measures[i - pm.mrpt]
      delete pm.mrpt
      if (!src || pm.notes.some((n) => !n.rest) || cmp(src.length, pm.length) !== 0) continue
      // Ліга, що починається чи кінчається за межами такту, у повторі лишилась би без пари.
      const whole = src.notes.reduce((n, x) => n + x.slurStart - x.slurStop, 0) === 0 && src.notes.reduce((n, x) => n + x.dashStart - x.dashStop, 0) === 0
      pm.notes = src.notes.map((n) => ({
        ...n,
        lyrics: new Map(),
        lyricsAbove: false,
        lyricsSecond: false,
        pitches: [...n.pitches],
        drums: [...n.drums],
        art: new Set(n.art),
        ...(whole ? {} : { slurStart: 0, slurStop: 0, dashStart: 0, dashStop: 0, stopNums: [], dashNums: [] }),
      }))
      pm.content = src.content
    }
  }
}

// ── Складання подій голосу ───────────────────────────────────────────────────

type Built = { event: NoteEvent | RestEvent; raw: RawNote; onset: Frac }

/** Ноти одного голосу такту → події Nota (акорди злиті, дірки — паузами). */
function buildVoice(
  notes: RawNote[],
  length: Frac,
  hiddenGaps: boolean,
): { events: NotaEvent[]; built: Built[] } {
  // Акорди: ноти з тим самим початком (крім форшлагів) — в одну подію.
  const byOnset: RawNote[][] = []
  const sorted = [...notes].sort((a, b) => cmp(a.onset, b.onset) || a.order - b.order)
  for (const n of sorted) {
    const last = byOnset[byOnset.length - 1]
    if (last && !n.grace && !last[0].grace && cmp(last[0].onset, n.onset) === 0 && !last[0].rest && !n.rest) last.push(n)
    else if (last && n.rest && last[0].rest && cmp(last[0].onset, n.onset) === 0) continue
    else byOnset.push([n])
  }

  const built: Built[] = []
  const events: NotaEvent[] = []
  let pos: Frac = ZERO
  let tuplet: { group: TupletEvent; left: Frac } | null = null

  const gap = (from: Frac, to: Frac) => {
    for (const d of splitValue(sub(to, from))) {
      const rest: RestEvent = { d: formatDur(d), r: true }
      if (hiddenGaps) rest.hide = true
      events.push(rest)
    }
  }

  for (const group of byOnset) {
    const head = group[0]
    if (!head.grace && cmp(head.onset, pos) > 0) {
      tuplet = null
      gap(pos, head.onset)
      pos = head.onset
    }
    if (!head.grace && cmp(head.onset, pos) < 0) {
      // Накладка (помилка розпізнавання): голос уже пішов далі — ноту не губимо, ставимо впритул.
    }
    let d: Dur | null = head.written
    if (head.measureRest || (head.rest && !d && cmp(head.dur, length) === 0)) d = { base: 1, dots: 0, measure: true }
    if (!d) {
      const plain = head.tuplet ? mul(head.dur, frac(head.tuplet[0], head.tuplet[1])) : head.dur
      d = durOfValue(plain) ?? splitValue(plain)[0] ?? { base: 4, dots: 0 }
    }
    let event: NoteEvent | RestEvent
    if (head.rest) {
      event = { d: formatDur(d), r: true }
      if (head.hidden) (event as RestEvent).hide = true
    } else {
      const n: NoteEvent = { d: formatDur(d), n: group.flatMap((g) => g.pitches) }
      // Ударні: клавіша, якщо місце на нотоносці означає в нашій таблиці інший інструмент.
      const dk = group.flatMap((g) => g.pitches.map((pt, k) => (g.drums[k] != null && drumKey(pt) !== g.drums[k] ? g.drums[k] : null)))
      if (dk.some((x) => x != null)) n.dk = dk
      if (head.grace) n.grace = head.graceSlash ? true : "long"
      if (head.cue) n.cue = true
      if (group.some((g) => g.lv)) n.lv = true
      if (group.some((g) => g.tieDash) && n.n.some((t) => t.endsWith("~"))) n.tieDash = true
      if (head.trillAlter !== undefined) n.trillAlter = head.trillAlter
      // Аплікатура, струна, лад — по висотах акорду (у тому ж порядку, що й n).
      const per = <T,>(pick: (g: RawNote) => T | undefined) => group.flatMap((g) => g.pitches.map(() => pick(g) ?? null))
      // Голівка — у кожної ноти своя (дужки лише в однієї ноти акорду, як пише Guitar Pro); однакова в усіх — голівка
      // акорду. Досі бралась голівка першої ноти — і весь акорд малювався в дужках чи без них.
      const hs = per((g) => g.head)
      if (hs.every((h) => h === hs[0])) {
        if (hs[0]) n.head = hs[0]
      } else n.heads = hs
      if (group.some((g) => g.fing)) n.fing = per((g) => g.fing)
      if (group.some((g) => g.strNo)) n.strNo = per((g) => g.strNo)
      if (group.some((g) => g.fret !== undefined)) n.fret = per((g) => g.fret)
      if (head.stem) n.stem = head.stem
      const trem = Math.max(0, ...group.map((g) => g.trem ?? 0))
      if (trem) n.trem = trem
      if (group.some((g) => g.gl)) n.gl = true
      if (group.some((g) => g.hopo)) n.hopo = true
      const bent = group.find((g) => g.bend)
      if (bent?.bend) {
        n.bend = bent.bend
        if (bent.bendRel) n.bendRel = true
        if (bent.bendPre) n.bendPre = true
      }
      event = n
    }
    const art = new Set<Articulation>()
    for (const g of group) g.art.forEach((a) => art.add(a))
    if (art.size) event.art = [...art].sort((a, b) => ART_ORDER.indexOf(a) - ART_ORDER.indexOf(b))
    const fk = group.find((g) => g.fermataKind)?.fermataKind
    if (fk && art.has("fermata")) event.fermataKind = fk
    if (head.x !== undefined) (event as { [POS]?: number })[POS] = head.x
    // Надруковані знаки — по висотах події (у тому ж порядку, що й n); немає жодного — поля немає.
    if (group.some((g) => g.acc)) (event as { [ACC]?: (string | null)[] })[ACC] = group.flatMap((g) => g.pitches.map(() => g.acc ?? null))
    built.push({ event, raw: head, onset: head.onset })

    if (head.tuplet && !head.grace) {
      const [actual, normal] = head.tuplet
      if (!tuplet || head.tupletStart) {
        // Довжина групи: normal × записана одиниця групи (за першою нотою).
        const unit = durValue({ base: d.base, dots: 0 })
        const span = mul(unit, frac(normal))
        tuplet = { group: { tup: [actual, normal], e: [] }, left: span }
        events.push(tuplet.group)
      }
      tuplet.group.e.push(event)
      tuplet.left = sub(tuplet.left, head.dur)
      if (head.tupletStop || cmp(tuplet.left, ZERO) <= 0) tuplet = null
    } else {
      tuplet = null
      events.push(event)
    }
    if (!head.grace) pos = add(head.onset, head.dur)
  }
  if (cmp(pos, length) < 0 && events.length) {
    // Кінець такту без нот — у першому голосі це пропуск у розпізнаванні,
    // лишаємо як є (редактор підсвітить неповний такт); у другому — невидима пауза.
    if (hiddenGaps) gap(pos, length)
  }
  settleGraces(events)
  return { events, built }
}

// ── Слова ────────────────────────────────────────────────────────────────────

type RawLyric = {
  text: string
  syllabic: string
  extend: boolean
  /** Прийменник («в», «к», «с», «з»), що стояв на цій ноті, а співається з наступним складом. */
  carry?: string
}

function lyricText(ly: RawLyric): string {
  const hyphen = ly.syllabic === "begin" || ly.syllabic === "middle"
  return `${ly.text}${hyphen ? "-" : ""}${!hyphen && ly.extend ? "_" : ""}`
}

/**
 * Прийменник з однієї приголосної — окремого складу не має, співається з
 * наступним словом. Розпізнавання часто читає його латинським двійником
 * («B» замість «В»): такий теж прийменник, і пишемо його кирилицею.
 */
const PROCLITIC = /^[вкзсВКЗСBKCkc]$/
const PROCLITIC_CYR: Record<string, string> = { B: "В", K: "К", C: "С", k: "к", c: "с" }

/** Два склади одного куплету на одній ноті → один: «ра» + «в» → «ра» і «в» до наступної ноти. */
function joinLyrics(a: RawLyric, b: RawLyric): RawLyric {
  if (PROCLITIC.test(b.text) && b.syllabic === "single") {
    const word = PROCLITIC_CYR[b.text] ?? b.text
    return { ...a, carry: a.carry ? `${a.carry} ${word}` : word }
  }
  const inWord = a.syllabic === "begin" || a.syllabic === "middle"
  return { text: `${a.text}${inWord ? "-" : " "}${b.text}`, syllabic: b.syllabic, extend: b.extend, carry: b.carry }
}

/** Дописати прийменник, якому не знайшлось наступного складу, до складу, з яким він стояв. */
function appendCarry(syllable: string, carry: string): string {
  const m = /^(.*?)([-_]?)$/.exec(syllable)!
  return `${m[1]} ${carry}${m[2]}`
}

// ── Збирання партитури ───────────────────────────────────────────────────────

export type ImportReport = { warnings: string[] }

/**
 * Тимчасове поле події: місце в такті з MusicXML (default-x). Лише для розпізнаного (positions: true —
 * lib/nota/omr-join.ts → lib/nota/omr-align.ts); у файл не потрапляє — importMusicXml без positions його прибирає.
 */
export const POS = "__x"
/** Тимчасове поле події: надруковані знаки альтерації її висот (<accidental>), як і POS — лише для розпізнаного. */
export const ACC = "__acc"

/** Прибрати тимчасові місця подій (POS) з документа. */
export function stripPositions(doc: NotaDoc): NotaDoc {
  for (const m of doc.measures)
    for (const sm of m.s)
      for (const v of sm.v)
        for (const e of v) {
          delete (e as Record<string, unknown>)[POS]
          delete (e as Record<string, unknown>)[ACC]
          if ("tup" in e)
            for (const x of e.e) {
              delete (x as Record<string, unknown>)[POS]
              delete (x as Record<string, unknown>)[ACC]
            }
        }
  return doc
}

/**
 * MusicXML → Nota. Кілька файлів — шматки однієї партитури підряд (сторінки, розпізнані окремими процесами Audiveris,
 * desktop/src/main/omr.ts): партії шматків стають одна за одною в часі, і alignSystems (systems) зводить їх в
 * інструменти, як у цілій книзі. Назва й автори — з першого шматка.
 */
export function importMusicXml(xml: string | string[], report: ImportReport = { warnings: [] }, opts: { positions?: boolean; systems?: boolean } = {}): NotaDoc {
  const doc = importMusicXmlRaw(xml, report, !!opts.systems)
  return opts.positions ? doc : stripPositions(doc)
}

function scoreRoot(xml: string): XmlNode {
  const doc = parseXml(xml)
  const root = doc.children.find((c) => c.name === "score-partwise" || c.name === "score-timewise")
  if (!root) throw new Error("Це не MusicXML: немає score-partwise")
  return root.name === "score-timewise" ? timewiseToPartwise(root) : root
}

/** Назви ударних General MIDI (так їх пише Audiveris: «Closed_Hi_Hat») → клавіша: за ними видно, з нуля чи з одиниці номери. */
const GM_DRUM_NAMES: Record<string, number> = {
  acousticbassdrum: 35,
  bassdrum1: 36,
  sidestick: 37,
  acousticsnare: 38,
  closedhihat: 42,
  pedalhihat: 44,
  openhihat: 46,
  crashcymbal1: 49,
  ridecymbal1: 51,
}

/** Партії файлу: перелік (part-list) і такти кожної. */
function readParts(root: XmlNode): PartData[] {
  const partList = child(root, "part-list")
  const infos = new Map<string, PartInfo>()
  for (const sp of children(partList, "score-part")) {
    const id = sp.attrs.id
    const program = Number(childText(child(sp, "midi-instrument"), "midi-program") || 0)
    // Ударні: кожен <midi-instrument> несе свою клавішу (midi-unpitched — за MusicXML з одиниці). Audiveris пише саму
    // клавішу General MIDI (великий барабан — 35, хет закритий — 42); це видно з назв його інструментів
    // («Closed_Hi_Hat»). З «−1» сторінки, де він упізнав установку, звучали сусідніми клавішами — хет томом, малий
    // ударом по ободу, а сторінки без упізнаної установки — як слід (власник 15.12 про «Dancing Queen»: «постоянно
    // меняет игру»). Тож з одиниці чи з нуля — за назвами General MIDI, де вони є.
    const names = new Map(children(sp, "score-instrument").map((si) => [si.attrs.id, childText(si, "instrument-name").toLowerCase().replace(/[^a-z0-9]/g, "")]))
    const unpitched = new Map<string, number>()
    for (const mi of children(sp, "midi-instrument")) {
      const key = Number(childText(mi, "midi-unpitched") || 0)
      if (key > 0 && mi.attrs.id) unpitched.set(mi.attrs.id, key)
    }
    let asIs = 0
    let plusOne = 0
    for (const [id, key] of unpitched) {
      const gm = GM_DRUM_NAMES[names.get(id) ?? ""]
      if (gm === key) asIs++
      else if (gm === key - 1) plusOne++
    }
    const drums = new Map([...unpitched].map(([id, key]) => [id, asIs > plusOne ? key : key - 1]))
    infos.set(id, {
      id,
      name: childText(sp, "part-name"),
      abbr: childText(sp, "part-abbreviation"),
      program: program > 0 ? program - 1 : undefined,
      drums,
    })
  }
  const parts = children(root, "part")
  dropStrayMeasures(parts)
  return parts.map((p) => readPart(p, infos.get(p.attrs.id) ?? { id: p.attrs.id, name: "", abbr: "" }))
}

/**
 * Такт, якого в жодній іншій партії файлу немає, — не такт. Audiveris вставляє в партію порожній такт із номером
 * «28+1» (у «Dancing Queen» — в ударних, біля знака повтору двох тактів): партія далі йшла на такт пізніше за решту,
 * а в кінці шматка в усіх інших з'являвся порожній такт — увесь оркестр замовкав (власник 15.12: «теряет часть
 * инструментов»). У MusicXML усі партії мають ті самі такти, тож порожній (без нот і пауз) такт із номером, якого
 * немає в інших партіях, — викидаємо.
 */
function dropStrayMeasures(parts: XmlNode[]): void {
  if (parts.length < 2) return
  const numbers = parts.map((p) => new Set(children(p, "measure").map((m) => m.attrs.number ?? "")))
  parts.forEach((p, k) => {
    p.children = p.children.filter(
      (m) => m.name !== "measure" || children(m, "note").length > 0 || numbers.some((set, j) => j !== k && set.has(m.attrs.number ?? "")),
    )
  })
}

/**
 * Шматки партитури підряд: кожна партія шматка — на своєму місці в часі, поза своїм шматком мовчить (порожні такти за
 * зразком того шматка; на початках його систем — «не надруковано», як у партій, яких у системі немає). Так alignSystems
 * бачить ті самі системи, що й у цілій книзі.
 */
function concatChunks(chunks: PartData[][]): PartData[] {
  const lengths = chunks.map((ps) => Math.max(0, ...ps.map((p) => p.measures.length)))
  const starts = chunks.map((ps, k) => {
    const set = new Set<number>([0])
    for (let i = 1; i < lengths[k]; i++) if (ps.filter((p) => p.measures[i]?.unseen !== undefined).length >= ps.length / 2) set.add(i)
    return set
  })
  const like = (k: number, i: number) => chunks[k].find((p) => p.measures[i])?.measures[i]
  return chunks.flatMap((ps, k) =>
    ps.map((p, n) => {
      const measures: PartMeasure[] = []
      chunks.forEach((_, d) => {
        for (let i = 0; i < lengths[d]; i++) {
          const own = d === k ? p.measures[i] : undefined
          if (own) measures.push(own)
          else {
            const pattern = like(d, i)
            if (pattern) measures.push({ ...blankMeasure(pattern), unseen: d !== k && starts[d].has(i) ? true : undefined })
          }
        }
      })
      return { ...p, id: `${k + 1}:${p.id || n}`, measures }
    }),
  )
}

function importMusicXmlRaw(xml: string | string[], report: ImportReport, systems: boolean): NotaDoc {
  const roots = (Array.isArray(xml) ? xml : [xml]).map(scoreRoot)
  if (!roots.length) throw new Error("Це не MusicXML: немає score-partwise")
  const root = roots[0]

  // Назва й автори
  const work = child(root, "work")
  let title = childText(work, "work-title") || childText(root, "movement-title")
  const ident = child(root, "identification")
  // Розпізнавання (Audiveris, homr) пише кожній партії заглушку замість інструмента: на один нотоносець — «Voice Oohs»,
  // на два — рояль (арфа «Dancing Queen» грала роялем, 14.12.2026). Такий рояль — теж не вибір інструмента.
  const fromOmr = children(child(ident, "encoding"), "software").some((x) => /audiveris|homr/i.test(x.text))
  const creators = children(ident, "creator")
  const creator = (type: string) =>
    creators
      .filter((c) => c.attrs.type === type)
      .map((c) => c.text.trim())
      .filter(Boolean)
      .join(", ")
  const credits = children(root, "credit")
    .map((c) => ({
      type: childText(c, "credit-type"),
      words: children(c, "credit-words"),
    }))
    .filter((c) => c.words.length)
  if (!title) {
    const t = credits.find((c) => c.type === "title")
    if (t) title = t.words.map((w) => w.text.trim()).join(" ")
  }
  if (!title) {
    // найбільший шрифт серед написів на сторінці
    let best = { size: 0, text: "" }
    for (const c of credits)
      for (const w of c.words) {
        const size = Number(w.attrs["font-size"] || 0)
        if (size > best.size && w.text.trim().length > 2) best = { size, text: w.text.trim() }
      }
    title = best.text
  }

  // Партії
  const chunks = roots.map(readParts).filter((ps) => ps.length)
  let parts: PartData[] = chunks.length > 1 ? concatChunks(chunks) : (chunks[0] ?? [])
  if (!parts.length) throw new Error("У MusicXML немає жодної партії")
  // Розпізнана велика партитура: інструменти, заведені заново на кожній сторінці, — знову по одному (omr-systems.ts).
  if (systems) parts = alignSystems(parts, blankMeasure)
  writeOutRepeats(parts)

  // Кратні паузи («4» над паузою) у розпізнаванні бувають одним тактом — розгортаємо.
  const measureCount = Math.max(...parts.map((p) => p.measures.length))
  const expandAt: number[] = []
  for (let i = 0; i < measureCount; i++) {
    const multi = Math.max(0, ...parts.map((p) => p.measures[i]?.multiRest ?? 0))
    const empty = parts.every((p) => (p.measures[i]?.notes ?? []).every((n) => n.rest))
    // Розгортати, лише якщо в наступних тактах їх справді немає (там уже ноти).
    const nextHasNotes = parts.some((p) => (p.measures[i + 1]?.notes ?? []).some((n) => !n.rest))
    expandAt.push(multi > 1 && empty && nextHasNotes ? multi : 1)
  }

  const staffOffsets: number[] = []
  let totalStaves = 0
  for (const p of parts) {
    staffOffsets.push(totalStaves)
    totalStaves += p.staves
  }

  const measures: NotaMeasure[] = []
  // Пам'ять між тактами: розспів (лінія після складу) по голосах і куплетах.
  const melisma = new Map<string, boolean>()
  // Прийменники, що чекають наступної ноти голосу (joinLyrics), — по голосах і куплетах.
  const carried = new Map<string, { text: string; ev: NoteEvent }>()
  // Вилки й ліги, що тягнуться через такти, — прив'язуємо до подій по місцях.
  // Відкриті вилки — окремо для кожного нотоносця.
  const openWedges = new Map<string, { event: NoteEvent | RestEvent }>()
  /** Октавна лінія, що тягнеться з попередніх тактів: частина:нотоносець → октав. */
  const ottState = new Map<string, number>()
  let prevTime = ""
  let prevKey: number | undefined
  let endingOpen: number[] | null = null

  for (let mi = 0; mi < measureCount; mi++) {
    const first = parts[0].measures[mi]
    const nm: NotaMeasure = { s: [] }
    // Спільні атрибути такту — беремо з першої партії, де вони є.
    for (const p of parts) {
      const pm = p.measures[mi]
      if (!pm) continue
      if (pm.key !== undefined && nm.key === undefined) nm.key = pm.key
      if (pm.mode && !nm.mode) nm.mode = pm.mode
      if (pm.time && !nm.time) nm.time = pm.time
      if (pm.repStart) nm.repStart = true
      if (pm.repEnd) nm.repEnd = pm.repEnd
      if (pm.nav?.segno) nm.segno = true
      if (pm.nav?.coda) nm.coda = true
      if (pm.nav?.fine) nm.fine = true
      if (pm.nav?.toCoda) nm.toCoda = true
      if (pm.nav?.jump && !nm.jump) {
        nm.jump = pm.nav.jump
        if (pm.nav.rep) nm.jumpRep = true
      }
      if (pm.mrpt && !nm.mrpt) nm.mrpt = pm.mrpt
      if (pm.bar && !nm.bar) nm.bar = pm.bar
    }
    if (mi === 0) {
      nm.key ??= 0
      nm.time ??= "4/4"
    }
    // Не дублюємо незмінні тональність і розмір.
    if (nm.time !== undefined) {
      if (nm.time === prevTime && mi > 0) delete nm.time
      else prevTime = nm.time
    }
    if (nm.key !== undefined) {
      if (nm.key === prevKey && mi > 0) {
        delete nm.key
        delete nm.mode
      } else prevKey = nm.key
    }
    // Вольти
    const endingMarks = parts.flatMap((p) => p.measures[mi]?.ending ?? [])
    const startMark = endingMarks.find((e) => e.type === "start")
    if (startMark) endingOpen = startMark.numbers.length ? startMark.numbers : [1]
    if (endingOpen) nm.ending = [...endingOpen]
    if (endingMarks.some((e) => e.type === "stop" || e.type === "discontinue")) endingOpen = null
    if (first?.implicit && mi === 0) nm.pickup = true
    // Затакт без позначки: перший такт коротший за розмір у всіх партіях, де є ноти. Audiveris позначки implicit
    // ставить не завжди (у 12/8 — здебільшого ні), і такт доповнювався паузами до повного — на початку пісні
    // стояла довга пауза, якої в нотах немає. Паузи «на весь такт» довжини затакту не задають. Чи не надто довгий
    // такий «затакт» (розпізнавання загубило ноти в повному такті) — судить доведення, коли розмір уже певний
    // (omr-post.ts, longPickup): розмір тут ще може бути прочитаний хибно.
    if (mi === 0 && first && !first.implicit) {
      const contents = parts.map((p) => p.measures[0]).filter((pm) => pm && cmp(pm.content, ZERO) > 0).map((pm) => pm!.content)
      if (contents.length) {
        const longest = contents.reduce((a, b) => (cmp(a, b) >= 0 ? a : b))
        if (cmp(longest, first.length) < 0) {
          for (const p of parts) if (p.measures[0]) p.measures[0].length = longest
          nm.pickup = true
        }
      }
    }

    const length = first?.length ?? frac(1)
    parts.forEach((p, pi) => {
      const pm = p.measures[mi]
      for (let s = 0; s < p.staves; s++) {
        const staffNotes = (pm?.notes ?? []).filter((n) => n.staff === s + 1)
        const voiceIds = [...new Set(staffNotes.map((n) => n.voice))].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b))
        const sm: StaffMeasure = { v: [] }
        const clef = pm?.clefs.get(s + 1)
        if (clef) sm.clef = clef
        if (!voiceIds.length) {
          sm.v.push([{ d: "m", r: true }])
        }
        // Октавна лінія (8va…): що діє на початку такту й де змінюється в ньому.
        const ottKey = `${pi}:${s}`
        const ottAtStart = ottState.get(ottKey) ?? 0
        const ottChanges = (pm?.directions ?? []).filter((d) => d.staff === s + 1 && d.octave !== undefined).sort((a, b) => cmp(a.onset, b.onset))
        const ottAt = (onset: Frac) => {
          let v = ottAtStart
          for (const d of ottChanges) if (cmp(d.onset, onset) <= 0) v = d.octave ?? 0
          return v
        }
        if (ottChanges.length) ottState.set(ottKey, ottChanges[ottChanges.length - 1].octave ?? 0)
        voiceIds.forEach((vid, vi) => {
          const { events: raw, built } = buildVoice(
            staffNotes.filter((n) => n.voice === vid),
            length,
            vi > 0,
          )
          // Голос лише з паузою на весь такт у другому голосі — зайвий.
          if (vi > 0 && built.every((b) => b.raw.rest)) return
          // Тріоль без пари (розпізнавання позначило тріоллю одну-дві ноти групи):
          // голос не лягає в такт і паузами його не доповниш — зливаємо половинки
          // чи пишемо звичайними тривалостями, що з цього лягає в розмір (bar-repair.ts).
          // Ноти ті самі (built лишається чинним), змінюється лише запис тривалостей.
          // Коротший за такт голос із нотами видимою паузою не доповнюємо: там, мабуть,
          // загублено ноту — такт лишається «не в розмір», і його побачить людина.
          let events = raw
          if (raw.some((e) => brokenTuplet(e, length))) {
            const fit = fitVoice(raw, length, vi > 0)
            if (fit && fit !== "long" && !fit.visiblePad) events = fit.voice
          }
          sm.v.push(events)
          // Під октавною лінією: у Nota висоти — як записано (лінія над ними), у MusicXML — справжні.
          for (const b of built) {
            if (b.raw.rest) continue
            const ott = ottAt(b.onset)
            if (!ott) continue
            const ev = b.event as NoteEvent
            ev.ott = ott
            ev.n = ev.n.map((t) => {
              const p = parsePitch(t)
              return p ? formatPitch({ ...p, octave: p.octave - ott }) : t
            })
          }
          // Слова, ліги, ребра, ремарки — на події
          const key = `${pi}:${s}:${vi}`
          const verses = new Set<number>()
          for (const b of built) b.raw.lyrics.forEach((_, n) => verses.add(n))
          for (const [k, open] of melisma) if (open && k.startsWith(`${key}:`)) verses.add(Number(k.split(":")[3]))
          const maxVerse = Math.max(0, ...verses)
          for (const b of built) {
            if (b.raw.rest) continue
            const ev = b.event as NoteEvent
            // Прийменник із попередньої ноти — до складу цієї («в пол-»); немає тут
            // складу цього куплету — повертаємо до складу, з яким він стояв («ра в»).
            const prefix = new Map<number, string>()
            for (const [k, c] of carried) {
              if (!k.startsWith(`${key}:`)) continue
              const v = Number(k.split(":")[3])
              if (b.raw.lyrics.get(v)?.text) prefix.set(v, c.text)
              else if (c.ev.l?.[v - 1]) c.ev.l[v - 1] = appendCarry(c.ev.l[v - 1]!, c.text)
              carried.delete(k)
            }
            if (maxVerse > 0) {
              const l: (string | null)[] = []
              for (let v = 1; v <= maxVerse; v++) {
                const ly = b.raw.lyrics.get(v)
                const mkey = `${key}:${v}`
                if (ly && ly.text) {
                  const pre = prefix.get(v)
                  l.push(pre ? `${pre} ${lyricText(ly)}` : lyricText(ly))
                  melisma.set(mkey, ly.extend)
                  if (ly.carry) carried.set(mkey, { text: ly.carry, ev })
                } else if (melisma.get(mkey)) {
                  l.push("_")
                } else l.push(null)
              }
              while (l.length && l[l.length - 1] == null) l.pop()
              if (l.length) ev.l = l
              if (l.length && b.raw.lyricsAbove) ev.la = true
              else if (l.length && b.raw.lyricsSecond) ev.lb = true
            }
            if (b.raw.slurStart && b.raw.slurStop) ev.sl = ")("
            else if (b.raw.slurStart) ev.sl = "("
            else if (b.raw.slurStop) ev.sl = ")"
            if (b.raw.dashStart && b.raw.dashStop) ev.slDash = ")("
            else if (b.raw.dashStart) ev.slDash = "("
            else if (b.raw.dashStop) ev.slDash = ")"
          }
          applyBeams(built)
          tidyBeams(events)
        })
        // Динаміка, вилки, ремарки й темп — до подій першого голосу нотоносця.
        const main = built0(sm)
        const wedgeKey = `${pi}:${s}`
        let openWedge = openWedges.get(wedgeKey) ?? null
        const dirs = (pm?.directions ?? []).filter((d) => d.staff === s + 1)
        for (const [di, dir] of dirs.entries()) {
          const target = eventAt(main, dir.onset)
          // Слова темпу чи манери над усією системою («Allegro Vivace», «not shuffle feel») — позначення темпу й далі
          // першого такту: так їх вписує розпізнавання (lib/nota/omr-book.ts withTempos).
          const systemTempo = !!dir.system && styleText(dir.words)
          if (dir.tempo || systemTempo || (dir.words && TEMPO_WORDS.test(dir.words) && mi < 2 && !measures.some((m) => m.tempo))) {
            const tempo: Tempo = { ...(dir.tempo ?? {}) }
            // Слова в одній вказівці з метрономом — це назва темпу, хоч і не італійська («Moderate disco ♩ = 100»,
            // «Bright shuffle ♩ = 150»): за нею програвач упізнає й манеру (свінг).
            const named = !!dir.words && (TEMPO_WORDS.test(dir.words) || !!dir.tempo?.bpm || systemTempo)
            if (named) tempo.text = dir.words
            if (cmp(dir.onset, ZERO) === 0 || !target) nm.tempo = { ...(nm.tempo ?? {}), ...tempo }
            else target.tempo = tempo
            if (dir.words && !named && target) target.txt = dir.words
            continue
          }
          if (dir.rehearsal) nm.text = dir.rehearsal
          if (dir.reh) nm.reh = dir.reh
          if (dir.words) {
            if (SECTION_WORDS.test(dir.words) && !nm.text) nm.text = dir.words
            else if (target) target.txt = target.txt ? `${target.txt} ${dir.words}` : dir.words
          }
          if (!target) continue
          if (dir.pedal) target.ped = dir.pedal
          if (dir.sost) target.sost = dir.sost
          if (dir.uc) target.uc = dir.uc
          if (dir.dyn) target.dyn = dir.dyn
          if (dir.wedgeStop) {
            const end = eventBefore(main, dir.onset) ?? target
            if (openWedge && openWedge.event !== end && !end.hp) end.hp = "!"
            // Кінець на тій самій події, що й початок, — вилка над однією нотою. Раніше кінця не лишалось зовсім,
            // і вилка тяглася до наступної вилки п'єси. Але якщо в ту саму мить починається наступна вилка —
            // це «< >» поспіль: першу закриває початок другої (так їх і пишемо), позначка лишається початком.
            else if (
              openWedge &&
              openWedge.event === end &&
              (end.hp === "<" || end.hp === ">") &&
              !dirs.slice(di + 1).some((d) => d.wedge && cmp(d.onset, dir.onset) === 0)
            )
              end.hp = `${end.hp}!`
            openWedge = null
          }
          if (dir.wedge) {
            // Нова вилка без кінця попередньої: попередня закінчується на події перед цією.
            // Так само, коли попередня щойно закінчилась саме на цій події (одна подія — одна позначка).
            if ((openWedge && openWedge.event !== target) || target.hp === "!") {
              const at = main.findIndex((x) => x.event === target)
              const end = at > 0 ? main[at - 1].event : undefined
              if (end && end !== openWedge?.event && (!end.hp || end.hp === "!")) end.hp = "!"
            }
            target.hp = dir.wedge === "crescendo" ? "<" : ">"
            openWedge = { event: target }
          }
        }
        if (openWedge) openWedges.set(wedgeKey, openWedge)
        else openWedges.delete(wedgeKey)
        // Буквені акорди — над подією першого голосу.
        for (const h of (pm?.harmonies ?? []).filter((x) => x.staff === s + 1)) {
          // Акорд над паузою лишається над паузою (раніше губився); другий акорд над тією самою подією — поруч із першим.
          const target = eventAt(main, h.onset)
          if (target && !("r" in target && target.hide)) target.h = target.h ? `${target.h} ${h.text}` : h.text
        }
        for (const f of (pm?.figures ?? []).filter((x) => x.staff === s + 1)) {
          const target = eventAt(main, f.onset)
          if (target && "n" in target) target.fb = f.text
        }
        nm.s[staffOffsets[pi] + s] = sm
      }
    })
    // Нова сторінка — теж нова система (розпізнавання пише на першому такті сторінки лише
    // new-page); без цього остання система сторінки й перша наступної зливались в одну.
    if ((first?.newSystem || first?.newPage) && measures.length) measures[measures.length - 1].brk ??= "line"
    const times = expandAt[mi]
    measures.push(nm)
    for (let k = 1; k < times; k++) {
      measures.push({ s: nm.s.map(() => ({ v: [[{ d: "m", r: true }]] })) })
    }
  }

  // Прийменник на останній ноті голосу — лишається при своєму складі.
  for (const [k, c] of carried) {
    const v = Number(k.split(":")[3])
    if (c.ev.l?.[v - 1]) c.ev.l[v - 1] = appendCarry(c.ev.l[v - 1]!, c.text)
  }

  // Кінцева риска в останньому такті — типова, окремо її не пишемо.
  const lastMeasure = measures[measures.length - 1]
  if (lastMeasure?.bar === "final") delete lastMeasure.bar

  const notaParts: NotaPart[] = parts.map((p, i) => {
    // Інструмент: з <midi-program>; але «голос» (Voice Oohs, Choir Aahs) — заглушка програм, що
    // пишуть його всім партіям (розпізнавання, tarakanov.net): партія «Guitar» грала голосом «у-у».
    // Тоді інструмент — за назвою партії, якщо вона його називає.
    const kit = p.clefs.includes("perc") || (p.drums?.size ?? 0) > 0
    const named = programByName(`${p.name} ${p.abbr}`, false)
    const placeholder = p.program === undefined || p.program === 52 || p.program === 53 || p.program === 54 || (fromOmr && p.program === 0)
    const program = !kit && placeholder && named !== null && named !== 53 ? named : p.program
    const part: NotaPart = {
      id: `P${i + 1}`,
      name: cleanPartName(p.name),
      ...(p.abbr ? { abbr: p.abbr } : {}),
      ...(kit ? { kit: true, program: 0 } : program !== undefined ? { program } : {}),
      ...(!kit && program !== p.program ? { auto: true } : {}),
      // Звучання відносно запису: з <transpose>, а без нього — як записано. Записуємо, лише коли
      // це не збігається з типовим для інструмента (defaultSounds: контрабас і бас-гітари — октавою нижче).
      ...(() => {
        if (kit || (p.sounds === undefined && frettedKind(program) === "guitar")) return {}
        const sounds = p.sounds ?? 0
        return sounds !== defaultSounds(program ?? 0) ? { sounds } : {}
      })(),
      ...(!kit && p.transpose ? { transpose: p.transpose } : {}),
      // Табулатура (ключ TAB) — поки окремим нотоносцем «лише табулатура»; foldTabStaves поверне її до нот.
      staves: p.clefs.slice(0, p.staves).map((clef, k) => (p.tab[k] ? { clef, tab: { ...p.tab[k], only: true } } : { clef, ...(p.lines[k] ? { lines: p.lines[k] } : {}) })),
    }
    // Гітара без <transpose> у звичайному скрипковому ключі звучить октавою нижче запису — так і
    // грає програвач (lib/nota/instruments.ts guitarNotation); окремо не записуємо.
    return part
  })

  const meta: NotaDoc["meta"] = { title: title || "Без назви" }
  const composer = creator("composer")
  const lyricist = creator("lyricist") || creator("poet")
  const arranger = creator("arranger")
  const translator = creator("translator")
  if (composer) meta.composer = composer
  if (lyricist) meta.lyricist = lyricist
  if (arranger) meta.arranger = arranger
  if (translator) meta.translator = translator
  const rights = childText(ident, "rights")
  if (rights) meta.copyright = rights

  const result: NotaDoc = foldTabStaves({ nota: 1, meta, parts: notaParts, measures })
  if (report) {
    const empty = measures.filter((m) => m.s.every((s) => s.v.every((v) => v.every((e) => "r" in e)))).length
    if (empty) report.warnings.push(`Порожніх тактів: ${empty}`)
  }
  return result
}

/** Події першого голосу нотоносця разом із початками — щоб чіпляти до них ремарки. */
function built0(sm: StaffMeasure): { event: NoteEvent | RestEvent; onset: Frac }[] {
  const out: { event: NoteEvent | RestEvent; onset: Frac }[] = []
  let pos: Frac = ZERO
  const walk = (list: NotaEvent[], scale: Frac) => {
    for (const e of list) {
      if ("tup" in e) {
        walk(e.e, mul(scale, frac(e.tup[1], e.tup[0])))
        continue
      }
      out.push({ event: e, onset: pos })
      const d = e.d === "m" ? frac(1) : durValue({ base: Number(e.d.replace(/\./g, "")), dots: (e.d.match(/\./g) ?? []).length })
      if (!("grace" in e && e.grace)) pos = add(pos, mul(d, scale))
    }
  }
  walk(sm.v[0] ?? [], frac(1))
  return out
}

/** Подія, що звучить у момент onset (або найближча після). */
function eventAt(list: { event: NoteEvent | RestEvent; onset: Frac }[], onset: Frac) {
  let best: NoteEvent | RestEvent | undefined
  for (const x of list) {
    if (cmp(x.onset, onset) <= 0) best = x.event
    else {
      if (!best) best = x.event
      break
    }
  }
  return best
}

/** Остання подія, що почалась раніше за onset. */
function eventBefore(list: { event: NoteEvent | RestEvent; onset: Frac }[], onset: Frac) {
  let best: NoteEvent | RestEvent | undefined
  for (const x of list) if (cmp(x.onset, onset) < 0) best = x.event
  return best
}

/**
 * Ребра з файлу: зберігаємо як є через позначки bm — «почати нове ребро»
 * там, де файл його починає, «окремо» — де ноти з прапорцем. Решту
 * (продовження) редактор рахує сам.
 */
function applyBeams(built: Built[]) {
  let prevInBeam = false
  for (const b of built) {
    if (b.raw.rest || b.raw.grace) {
      prevInBeam = false
      continue
    }
    const ev = b.event as NoteEvent
    const base = Number(ev.d.replace(/\./g, ""))
    if (base < 8) {
      prevInBeam = false
      continue
    }
    const beam = b.raw.beam
    if (!beam) {
      ev.bm = "none"
      prevInBeam = false
    } else if (beam === "begin") {
      ev.bm = "start"
      prevInBeam = true
    } else if (beam === "continue" || beam === "end") {
      ev.bm = prevInBeam ? "mid" : "start"
      prevInBeam = beam === "continue"
    }
  }
}

/**
 * Ребро через паузу Nota не малює: «продовжити» після паузи — це початок
 * нового ребра, а «почати» без продовження — просто нота з прапорцем.
 */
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

function cleanPartName(name: string): string {
  const n = name.trim()
  // Audiveris називає кожну партію «Voice» — це не назва, а заглушка.
  if (!n || /^(voice|part|staff|music)\s*\d*$/i.test(n)) return ""
  return n
}

/** score-timewise (такт → партії) переставляємо в partwise (партія → такти). */
function timewiseToPartwise(root: XmlNode): XmlNode {
  const parts = new Map<string, XmlNode>()
  for (const m of children(root, "measure")) {
    for (const p of children(m, "part")) {
      const id = p.attrs.id
      if (!parts.has(id)) parts.set(id, { name: "part", attrs: { id }, children: [], text: "" })
      parts.get(id)!.children.push({ name: "measure", attrs: m.attrs, children: p.children, text: "" })
    }
  }
  return {
    name: "score-partwise",
    attrs: root.attrs,
    children: [...root.children.filter((c) => c.name !== "measure"), ...parts.values()],
    text: "",
  }
}

// ── .mxl (стиснений MusicXML — zip) ──────────────────────────────────────────

/** Розпаковує .mxl і повертає головний файл MusicXML (нестиснений .musicxml — як є). */
export async function unzipMxl(data: ArrayBuffer): Promise<string> {
  const head = new Uint8Array(data, 0, Math.min(2, data.byteLength))
  if (head[0] !== 0x50 || head[1] !== 0x4b) {
    const text = new TextDecoder().decode(data)
    if (/<(score-partwise|score-timewise|container)[\s>]/.test(text)) return text
  }
  const files = await readZip(new Uint8Array(data))
  const container = files.get("META-INF/container.xml")
  let main = ""
  if (container) {
    const m = /full-path="([^"]+)"/.exec(new TextDecoder().decode(container))
    if (m) main = m[1]
  }
  if (!main || !files.has(main)) {
    main = [...files.keys()].find((k) => !k.startsWith("META-INF/") && /\.(xml|musicxml)$/i.test(k)) ?? ""
  }
  const bytes = files.get(main)
  if (!bytes) throw new Error("У файлі .mxl немає нот MusicXML")
  return new TextDecoder().decode(bytes)
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Файли zip (want — які розпаковувати; решту пропускаємо, не розтискаючи: книга Audiveris .omr важить десятки МБ). */
export async function readZip(buf: Uint8Array, want?: (name: string) => boolean): Promise<Map<string, Uint8Array>> {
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
    if (want && !want(name)) {
      // не потрібен
    } else if (method === 0) out.set(name, data)
    else if (method === 8) out.set(name, await inflateRaw(data))
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}
