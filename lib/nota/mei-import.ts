/**
 * MEI → Nota.
 *
 * MEI (Music Encoding Initiative, версії 3, 4, 5) пишуть Verovio (getMEI()),
 * Sibelius і MuseScore (через доповнення), mei-friend, а також наш
 * lib/nota/mei.ts. Через Verovio сюди ж приходять формати, яких ми окремо
 * не розбираємо: Humdrum (**kern), Plaine & Easie (інципіти RISM), EsAC,
 * CMME, Volpiano — Verovio читає їх і віддає MEI (див. verovioInputFormat).
 *
 * Розбір, як і в musicxml-import.ts, терпимий: незрозуміле мовчки
 * пропускається, порожній нотоносець стає паузою на весь такт, дірка в кінці
 * другого голосу — невидимою паузою.
 *
 * Що переноситься: партії й нотоносці (фортепіанна дужка — одна партія на
 * два нотоносці), ключі, тональності, розміри (і їхні зміни посеред п'єси),
 * затакт, ноти, акорди, паузи, тріолі, форшлаги, ліги (атрибутом і
 * елементом <tie>), фразувальні ліги, слова по куплетах, динаміка, вилки,
 * темп, ремарки, буквені акорди, фермати, артикуляція, повтори, вольти,
 * переноси рядків, ударні. Ребра не переносяться — редактор рахує їх сам.
 */

import { parseXml, child, children, find, findAll, type XmlNode } from "./xml"
import {
  type Frac,
  type Pitch,
  frac,
  add,
  sub,
  cmp,
  mul,
  ZERO,
  STEPS,
  formatPitch,
  formatDur,
  durValue,
  splitValue,
  keyAlter,
  diatonicOf,
  fromDiatonic,
  measureLength,
  parseTime,
  formatTime,
  type Dur,
} from "./music"
import type { ImportReport } from "./musicxml-import"
import { navigationOf, type Navigation } from "./directions"
import { defaultSounds } from "./instruments"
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
  Tempo,
  TupletEvent,
} from "./types"
import { settleGraces, type NoteHead } from "./types"
import { ARTIC_GLYPH, JAZZ_TEXT } from "./mei"

/** MEI head.shape → форма голівки Nota. */
const MEI_HEAD: Record<string, NoteHead> = { x: "x", "+": "x", diamond: "diamond", slash: "slash", isotriangle: "triangle", square: "square", rectangle: "square" }

// ── Який формат віддати Verovio ──────────────────────────────────────────────

/**
 * Формат файлу для Verovio (його опція inputFrom): "humdrum", "pae", "esac",
 * "cmme.xml", "volpiano", "abc", "xml" (MusicXML) або "mei" —
 * тоді Verovio не потрібен, файл одразу читає importMei. Не впізнали — null.
 * Humdrum і EsAC Verovio розуміє лише у збірці з Humdrum (verovio-module-hum).
 */
export function verovioInputFormat(name: string, text: string): string | null {
  const n = name.toLowerCase()
  const head = text.replace(/^\uFEFF/, "").slice(0, 4000)
  const start = head.trimStart()
  if (/\.mei$/.test(n) || /<(mei:)?mei[\s>]/.test(head)) return "mei"
  if (/\.cmme(\.xml)?$/.test(n) || /<Piece[^>]*cmme/.test(head)) return "cmme.xml"
  if (/\.(krn|hmd|hum|kern)$/.test(n) || /^(\*\*kern|\*\*mens|\*\*dynam|!!!)/.test(start) || /(^|\n)\*\*kern\b/.test(head)) return "humdrum"
  if (/\.(pae|pe)$/.test(n) || /^@(clef|data|keysig|timesig|key)\s*:/m.test(start) || /(^|\n)@clef\s*:/.test(head)) return "pae"
  if (/\.(esac|esa|sm)$/.test(n) || (/(^|\n)CUT\[/.test(head) && /(^|\n)(KEY|MEL)\[/.test(head))) return "esac"
  if (/\.(volpiano|vp)$/.test(n) || /^1-{2,}/.test(start)) return "volpiano"
  if (/\.abc$/.test(n) || /^X:\s*\d/m.test(head)) return "abc"
  if (/\.(musicxml|xml)$/.test(n) || /<(score-partwise|score-timewise)[\s>]/.test(head)) return "xml"
  return null
}

// ── Таблиці ──────────────────────────────────────────────────────────────────

/** Тривалість MEI → основа Nota (лонга й максима — як бревіс: довших у нас немає). */
const DUR_BASE: Record<string, number> = {
  maxima: 0,
  long: 0,
  breve: 0,
  "1": 1,
  "2": 2,
  "4": 4,
  "8": 8,
  "16": 16,
  "32": 32,
  "64": 64,
  "128": 64,
  "256": 64,
  // Мензуральні (CMME, старовинна музика): мінімa — чверть, як у сучасних перекладах.
  longa: 0,
  brevis: 1,
  semibrevis: 2,
  minima: 4,
  semiminima: 8,
  fusa: 16,
  semifusa: 32,
}

/** Знак альтерації MEI → альтерація (чвертьтони — до найближчого півтону). */
const ACCID: Record<string, number> = {
  s: 1,
  f: -1,
  ss: 2,
  x: 2,
  xs: 2,
  sx: 2,
  ts: 2,
  ff: -2,
  tf: -2,
  n: 0,
  nf: -1,
  ns: 1,
  su: 1,
  sd: 1,
  fu: -1,
  fd: -1,
  nu: 0,
  nd: 0,
  "1qs": 0,
  "3qs": 1,
  "1qf": 0,
  "3qf": -1,
}

const ARTIC: Record<string, Articulation> = {
  stacc: "staccato",
  stacciss: "staccatissimo",
  spicc: "spiccato",
  stress: "stress",
  unstress: "unstress",
  "acc-soft": "softAccent",
  scoop: "scoop",
  plop: "plop",
  doit: "doit",
  fall: "falloff",
  longfall: "falloff",
  upbow: "upBow",
  dnbow: "downBow",
  harm: "harmonic",
  snap: "snapPizz",
  stop: "stopped",
  open: "open",
  dbltongue: "doubleTongue",
  trpltongue: "tripleTongue",
  heel: "heel",
  toe: "toe",
  acc: "accent",
  ten: "tenuto",
  marc: "marcato",
  "marc-stacc": "marcato",
  "ten-stacc": "portato",
  "acc-stacc": "accent",
}

const DYNAMICS = /^(p{1,6}|mp|mf|f{1,6}|sf|sfz|sfp|sfpp|sff|sffz|sfzp|fp|fz|rf|rfz|sp|spp|pf|n)$/

/** Італійські й наші слова темпу (як у musicxml-import.ts). */
const TEMPO_WORDS =
  /^(grave|largo|larghetto|lento|adagio|adagietto|andante|andantino|moderato|allegretto|allegro|vivace|vivo|presto|prestissimo|maestoso|risoluto|con\s|tempo\s|a\s?tempo|медленно|умеренно|спокойно|нежно|торжественно|оживл|не\s?спеш|быстро|скоро|широко|певуче|с\s|помірно|повільно|урочисто|жваво|швидко|ніжно|спокійно|широко|співуче|не\s?поспіша)/i

/** Ремарки, що позначають розділ, а не спосіб виконання. */
const SECTION_WORDS = /^(припев|приспів|chorus|refrain|куплет|verse|кода|coda|вступ|вступление|intro|заспів|запев|fine)\b/i

// ── Дрібні помічники ─────────────────────────────────────────────────────────

/** Ім'я без префікса простору імен: «mei:note» → «note». */
function stripNs(node: XmlNode): XmlNode {
  const name = node.name.replace(/^[\w.-]+:/, "")
  return { ...node, name, children: node.children.map(stripNs) }
}

/** Увесь текст елемента разом із вкладеними (порядок у змішаному вмісті — приблизний). */
/** Перехід чи мітка з напису — у поля такту (п. 67). */
function applyNav(m: NotaMeasure, nav: Navigation) {
  if (nav.jump) m.jump = nav.jump
  if (nav.jump && nav.rep) m.jumpRep = true
  if (nav.segno) m.segno = true
  if (nav.coda && !m.toCoda) m.coda = true
  if (nav.fine) m.fine = true
  if (nav.toCoda) {
    m.toCoda = true
    delete m.coda
  }
}

function deepText(node: XmlNode | undefined): string {
  if (!node) return ""
  return (node.text + " " + node.children.map(deepText).join(" ")).replace(/\s+/g, " ").trim()
}

function xmlId(node: XmlNode): string {
  return node.attrs["xml:id"] ?? node.attrs.id ?? ""
}

/** «#id», «file.mei#id» → «id»; кілька через пробіл — перший. */
function refId(value: string | undefined): string {
  if (!value) return ""
  const first = value.trim().split(/\s+/)[0]
  const hash = first.lastIndexOf("#")
  return hash >= 0 ? first.slice(hash + 1) : first
}

/** Варіант у <choice>/<app>: виправлене, нормалізоване, основне читання. */
function preferred(node: XmlNode): XmlNode | undefined {
  for (const name of ["corr", "reg", "expan", "lem", "supplied"]) {
    const c = child(node, name)
    if (c) return c
  }
  return node.children.find((c) => c.name === "rdg") ?? node.children[0]
}

/** Будова секції (решта поруч із нотоносцями — елементи керування: ліги, ремарки…). */
const STRUCTURE = new Set(["staff", "measure", "scoreDef", "staffDef", "sb", "pb", "ending", "section", "div", "app", "choice", "expansion", "annot"])

/** Контейнери, крізь які просто проходимо. */
const TRANSPARENT = new Set(["beam", "bTrem", "fTrem", "ligature", "supplied", "add", "corr", "reg", "unclear", "restore", "damage", "subst", "expan", "lem", "rdg", "orig", "sic", "div"])

function parseKeySig(sig: string | undefined): number | undefined {
  if (sig === undefined) return undefined
  const s = sig.trim()
  if (s === "0" || s === "") return s === "0" ? 0 : undefined
  const m = /^(\d)([sf])$/.exec(s)
  if (!m) return undefined
  return m[2] === "s" ? Number(m[1]) : -Number(m[1])
}

function clefOf(shape: string | undefined, line: string | undefined, dis?: string, place?: string): Clef | null {
  const sh = (shape ?? "").toUpperCase()
  const down = dis === "8" && place === "below"
  const up = dis === "8" && place === "above"
  if (sh === "G" || sh === "GG") return down ? "G8" : up ? "G8va" : "G"
  if (sh === "F") return down ? "F8" : line === "3" ? "F3" : "F"
  if (sh === "C") return line === "1" ? "C1" : line === "2" ? "C2" : line === "4" ? "C4" : line === "5" ? "C5" : "C3"
  if (sh === "PERC") return "perc"
  if (sh === "TAB") return "G"
  return null
}

/** Ключ з атрибутів (clef.shape…) або з вкладеного <clef>. */
function clefFrom(node: XmlNode): Clef | null {
  const a = node.attrs
  if (a["clef.shape"]) return clefOf(a["clef.shape"], a["clef.line"], a["clef.dis"], a["clef.dis.place"])
  const c = child(node, "clef") ?? child(child(node, "clefGrp"), "clef")
  return c ? clefOf(c.attrs.shape, c.attrs.line, c.attrs.dis, c.attrs["dis.place"]) : null
}

type Meter = { text: string; len: Frac; unit: number }

function meterOf(count: string | undefined, unit: string | undefined, sym: string | undefined): Meter | null {
  if (sym === "common" && (!count || (count === "4" && unit === "4"))) return { text: "C", len: frac(1), unit: 4 }
  if (sym === "cut" && (!count || (count === "2" && unit === "2"))) return { text: "C|", len: frac(1), unit: 2 }
  if (!count || !unit) return null
  // «3+2» — складений розмір: так і пишемо («3+2/8»), тривалість — сума.
  const beats = count.split("+").reduce((s, x) => s + (Number(x) || 0), 0)
  const u = Number(unit)
  if (!(beats > 0) || !(u > 0)) return null
  const ts = parseTime(/^\d+(\+\d+)+$/.test(count) ? `${count}/${u}` : `${beats}/${u}`)
  return { text: formatTime(ts), len: measureLength(ts), unit: ts.unit }
}

/** Розмір з атрибутів (meter.count…) або з вкладеного <meterSig>. */
function meterFrom(node: XmlNode): Meter | null {
  const a = node.attrs
  if (a["meter.count"] || a["meter.sym"]) return meterOf(a["meter.count"], a["meter.unit"], a["meter.sym"])
  const ms = child(node, "meterSig") ?? child(child(node, "meterSigGrp"), "meterSig")
  return ms ? meterOf(ms.attrs.count, ms.attrs.unit, ms.attrs.sym) : null
}

/** Тональність з атрибутів (key.sig, keysig) або з вкладеного <keySig>. */
function keyFrom(node: XmlNode): { key: number; mode?: "major" | "minor" } | null {
  const a = node.attrs
  const ks = child(node, "keySig")
  const key = parseKeySig(a["key.sig"] ?? a.keysig ?? ks?.attrs.sig)
  if (key === undefined) return null
  const mode = a["key.mode"] ?? ks?.attrs.mode
  return { key, ...(mode === "major" || mode === "minor" ? { mode } : {}) }
}

function durOf(node: XmlNode, fallback: Dur): Dur {
  const base = DUR_BASE[node.attrs.dur ?? ""]
  if (base === undefined) return fallback
  let dots = Number(node.attrs.dots ?? children(node, "dot").length) || 0
  // Мензуральна досконала нота — на третину довша, як нота з крапкою.
  if (!dots && node.attrs["dur.quality"] === "perfecta") dots = 1
  return { base, dots: Math.min(3, dots) }
}

/** «Прізвище, Ім'я» → «Ім'я Прізвище». */
function personName(text: string): string {
  const t = text.replace(/\s+/g, " ").trim()
  const m = /^([^,\d]+),\s*([^,\d]+)$/.exec(t)
  return m ? `${m[2]} ${m[1]}` : t
}

function cleanPartName(name: string): string {
  const n = name.trim()
  if (!n || /^(voice|part|staff|music)\s*\d*$/i.test(n)) return ""
  return n
}

/** Буквений акорд, як його показує mei.ts (♯, ♭, H), — назад у запис Nota. */
function chordText(text: string): { text: string; german: boolean } {
  // Пробіл усередині акорду («A m») прибираємо, а кілька акордів в одному написі («F G7» — зміна гармонії під
  // час довгої ноти) лишаємо окремими: новий акорд починається з літери A–H.
  const parts: string[] = []
  for (const w of text.replace(/♯/g, "#").replace(/♭/g, "b").replace(/𝄪/g, "##").replace(/𝄫/g, "bb").trim().split(/\s+/)) {
    if (parts.length && !/^[A-H]/.test(w)) parts[parts.length - 1] += w
    else parts.push(w)
  }
  const german = parts.some((t) => /^H|\/H/.test(t))
  return { text: parts.map((t) => (german ? t.replace(/^H/, "B").replace(/\/H/, "/B") : t)).join(" "), german }
}

/** Текст темпу без «♩ = 120» у кінці (число вже в mm). */
function tempoWords(text: string): string {
  return text
    .replace(/\s*[(\[]?\s*[^\s\w=А-Яа-яЁёІіЇїЄєҐґ]{0,8}\s*\.?\s*=\s*\d+(\.\d+)?\s*[)\]]?\s*$/, "")
    .trim()
}

// ── Партії й нотоносці ───────────────────────────────────────────────────────

type StaffInfo = {
  n: string
  label: string
  abbr: string
  clef: Clef
  program?: number
  /** @trans.semi: на скільки півтонів звучання відрізняється від запису (контрабас −12). */
  trans?: number
  /** Ліній у нотоносці (@lines), якщо не 5. */
  lines?: number
}

type PartGroup = { label: string; abbr: string; program?: number; staves: StaffInfo[] }

function labelOf(node: XmlNode): { label: string; abbr: string } {
  return {
    label: deepText(child(node, "label")) || node.attrs.label || "",
    abbr: deepText(child(node, "labelAbbr")) || node.attrs["label.abbr"] || "",
  }
}

function programOf(node: XmlNode): number | undefined {
  const idef = child(node, "instrDef") ?? child(child(node, "instrGrp"), "instrDef")
  const num = idef?.attrs["midi.instrnum"] ?? node.attrs["midi.instrnum"]
  if (num === undefined || num === "") return undefined
  const v = Number(num)
  return v >= 0 && v <= 127 ? v : undefined
}

function staffInfo(def: XmlNode): StaffInfo {
  const { label, abbr } = labelOf(def)
  const semi = Number(def.attrs["trans.semi"])
  const lines = Number(def.attrs.lines)
  return {
    n: def.attrs.n ?? "",
    label,
    abbr,
    clef: clefFrom(def) ?? "G",
    program: programOf(def),
    ...(Number.isFinite(semi) && def.attrs["trans.semi"] !== "" && def.attrs["trans.semi"] !== undefined ? { trans: semi } : {}),
    ...(lines > 0 && lines !== 5 ? { lines } : {}),
  }
}

/**
 * Групи нотоносців → партії. Внутрішня група з фігурною дужкою (або з
 * наскрізними тактовими рисками й однією назвою на групу) — одна партія
 * (фортепіано, орган, арфа). Квадратна дужка — окремі партії (хор).
 */
function collectParts(grp: XmlNode, out: PartGroup[]) {
  const defs = children(grp, "staffDef")
  const inner = grp.children.filter((c) => c.name === "staffGrp")
  const symbol = grp.attrs.symbol ?? child(grp, "grpSym")?.attrs.symbol ?? ""
  const own = labelOf(grp)
  const labelled = defs.filter((d) => labelOf(d).label).length
  const onePart =
    !inner.length &&
    defs.length >= 2 &&
    defs.length <= 4 &&
    symbol !== "bracket" &&
    symbol !== "bracketsq" &&
    labelled <= 1 &&
    (symbol === "brace" || (grp.attrs["bar.thru"] === "true" && !!own.label))
  if (onePart) {
    const staves = defs.map(staffInfo)
    const first = labelOf(defs[0])
    out.push({
      label: own.label || first.label,
      abbr: own.abbr || first.abbr,
      program: programOf(grp) ?? staves.find((s) => s.program !== undefined)?.program,
      staves,
    })
    return
  }
  for (const c of grp.children) {
    if (c.name === "staffDef") {
      const st = staffInfo(c)
      out.push({ label: st.label, abbr: st.abbr, program: st.program, staves: [st] })
    } else if (c.name === "staffGrp") collectParts(c, out)
  }
}

// ── Послідовність тактів ─────────────────────────────────────────────────────

type Item =
  | { kind: "measure"; node: XmlNode; ending: number[] | null; free?: boolean }
  | { kind: "def"; node: XmlNode }
  | { kind: "brk"; brk: "line" | "page" }

function endingNumbers(node: XmlNode): number[] {
  const src = node.attrs.n || node.attrs.label || deepText(child(node, "label"))
  const out: number[] = []
  for (const part of String(src).split(/[,;\s]+/)) {
    const r = /^(\d+)\s*[-–]\s*(\d+)/.exec(part)
    if (r) for (let k = Number(r[1]); k <= Number(r[2]) && k < Number(r[1]) + 10; k++) out.push(k)
    else if (/^\d+/.test(part)) out.push(parseInt(part, 10))
  }
  return out.length ? out : [1]
}

/**
 * Ноти без тактів (Volpiano, хорал, мензуральна музика — <staff> прямо в
 * <section>): ділимо на «такти» за тактовими рисками <barLine>; розмір
 * кожного такту потім рахується за його довжиною.
 */
function freeMeasures(staffs: XmlNode[], extra: XmlNode[]): XmlNode[] {
  type Seg = { children: XmlNode[]; form: string }
  const perStaff = staffs.map((st) => {
    const layers = children(st, "layer")
    return (layers.length ? layers : [st]).map((layer) => {
      const segs: Seg[] = [{ children: [], form: "" }]
      for (const c of layer.children) {
        if (c.name === "barLine") {
          segs[segs.length - 1].form = c.attrs.form ?? "single"
          segs.push({ children: [], form: "" })
        } else segs[segs.length - 1].children.push(c)
      }
      if (segs.length > 1 && !segs[segs.length - 1].children.some((c) => c.name !== "sb" && c.name !== "pb")) segs.pop()
      return { attrs: layer.name === "layer" ? layer.attrs : { n: "1" }, segs }
    })
  })
  const count = Math.max(1, ...perStaff.flatMap((ls) => ls.map((l) => l.segs.length)))
  const RIGHT: Record<string, string> = { dbl: "dbl", end: "end", invis: "invis", dashed: "dashed", dotted: "dotted", rptend: "rptend", rptstart: "rptstart", rptboth: "rptboth" }
  const out: XmlNode[] = []
  for (let k = 0; k < count; k++) {
    const form = perStaff[0]?.[0]?.segs[k]?.form ?? ""
    const staffNodes: XmlNode[] = staffs.map((st, si) => ({
      name: "staff",
      attrs: st.attrs,
      text: "",
      children: perStaff[si].map((l) => ({ name: "layer", attrs: l.attrs, text: "", children: l.segs[k]?.children ?? [] })),
    }))
    out.push({ name: "measure", attrs: RIGHT[form] ? { right: RIGHT[form] } : {}, text: "", children: [...staffNodes, ...(k === 0 ? extra : [])] })
  }
  return out
}

function walkSection(node: XmlNode, ending: number[] | null, out: Item[]) {
  const loose = node.children.filter((c) => c.name === "staff")
  let looseDone = false
  for (const c of node.children) {
    switch (c.name) {
      case "staff": {
        if (looseDone) break
        looseDone = true
        const extra = node.children.filter((x) => !STRUCTURE.has(x.name))
        for (const m of freeMeasures(loose, extra)) out.push({ kind: "measure", node: m, ending, free: true })
        break
      }
      case "measure":
        out.push({ kind: "measure", node: c, ending })
        break
      case "scoreDef":
      case "staffDef":
        out.push({ kind: "def", node: c })
        break
      case "sb":
        out.push({ kind: "brk", brk: "line" })
        break
      case "pb":
        out.push({ kind: "brk", brk: "page" })
        break
      case "ending":
        walkSection(c, endingNumbers(c), out)
        break
      case "section":
      case "div":
        walkSection(c, ending, out)
        break
      case "app":
      case "choice": {
        const p = preferred(c)
        if (p) walkSection(p, ending, out)
        break
      }
      default:
        if (TRANSPARENT.has(c.name)) walkSection(c, ending, out)
    }
  }
}

// ── Події ────────────────────────────────────────────────────────────────────

/** Висота ноти до розрахунку знаків (альтерація — пізніше, за тональністю й тактом). */
type NoteRec = {
  p: Pitch
  written: number | null
  ges: number | null
  caution: boolean
  tieIn: boolean
  onset: Frac
  order: number
  voice: string
}

type Placed = { event: NoteEvent | RestEvent; onset: Frac }

/** Що знаємо про подію за її xml:id (для елементів керування: ліг, динаміки…). */
type Ref = { event: NoteEvent | RestEvent; pitches: Pitch[]; mi: number; s: number }

type LayerOut = {
  events: NotaEvent[]
  placed: Placed[]
  pos: Frac
  clefStart?: Clef
  clefLater?: Clef
  key?: { key: number; mode?: "major" | "minor" }
  meter?: Meter
  multiRest: number
  mRpt: boolean
  /** Повтор рівно одного такту (<mRpt/>) — знаком %, а не копією нот. */
  mRpt1: boolean
  stems: { event: NoteEvent; dir: "up" | "down" }[]
  allHidden: boolean
}

type Lyric = { text: string; hyphen: boolean; extend: boolean }

function readVerses(nodes: XmlNode[]): Map<number, Lyric> {
  const out = new Map<number, Lyric>()
  for (const node of nodes) {
    const verses = node.children.filter((c) => c.name === "verse" || c.name === "refrain")
    verses.forEach((v, i) => {
      const n = Number(v.attrs.n) || (v.name === "refrain" ? 1 : i + 1)
      if (out.has(n)) return
      const syls = v.children.filter((c) => c.name === "syl")
      const texts = syls.map((s) => deepText(s)).filter(Boolean)
      if (!texts.length) return
      const last = syls[syls.length - 1]
      const con = last.attrs.con ?? ""
      const wordpos = last.attrs.wordpos ?? ""
      const hyphen = con === "d" || ((wordpos === "i" || wordpos === "m") && con !== "u" && con !== "s")
      out.set(n, { text: texts.join("‿"), hyphen, extend: !hyphen && con === "u" })
    })
    // <syl> прямо в ноті — перший куплет.
    const direct = node.children.filter((c) => c.name === "syl")
    if (direct.length && !out.has(1)) {
      const last = direct[direct.length - 1]
      const con = last.attrs.con ?? ""
      const wordpos = last.attrs.wordpos ?? ""
      const hyphen = con === "d" || wordpos === "i" || wordpos === "m"
      out.set(1, { text: direct.map((s) => deepText(s)).join("‿"), hyphen, extend: !hyphen && con === "u" })
    }
  }
  return out
}

function articOf(node: XmlNode, art: Set<Articulation>) {
  if (node.attrs.fermata) art.add("fermata")
  const list = [node.attrs.artic ?? "", ...children(node, "artic").map((a) => a.attrs.artic ?? "")].join(" ")
  for (const a of list.split(/\s+/)) if (ARTIC[a]) art.add(ARTIC[a])
  // Знаки SMuFL (<artic glyph.name>) — як їх пише наш експорт (lib/nota/mei.ts ARTIC_GLYPH).
  for (const a of children(node, "artic")) {
    const g = a.attrs["glyph.name"]
    const hit = g ? (Object.entries(ARTIC_GLYPH).find(([, name]) => name === g)?.[0] as Articulation | undefined) : undefined
    if (hit) art.add(hit)
  }
  // Риска й крапка разом («ten stacc») — портато.
  if (art.has("staccato") && art.has("tenuto")) {
    art.delete("staccato")
    art.delete("tenuto")
    art.add("portato")
  }
}

// ── Імпорт ───────────────────────────────────────────────────────────────────

export function importMei(xml: string, report: ImportReport = { warnings: [] }): NotaDoc {
  const docNode = stripNs(parseXml(xml))
  const mei = docNode.children.find((c) => c.name === "mei") ?? docNode.children.find((c) => c.name === "music")
  if (!mei) throw new Error("Це не MEI: немає елемента <mei>")
  const music = mei.name === "music" ? mei : child(mei, "music")
  const scores = music ? findAllScores(music) : []
  const score = scores.find((s) => find(s, "measure")) ?? scores[0]
  if (!score) throw new Error("У MEI немає нот (<score>)")
  if (scores.length > 1) report.warnings.push(`Частин у файлі: ${scores.length}; прочитано першу`)

  // ── Опис нотоносців ──
  const scoreDef = child(score, "scoreDef")
  if (!scoreDef) throw new Error("У MEI немає опису нотоносців (<scoreDef>)")
  const groups: PartGroup[] = []
  const topGrp = child(scoreDef, "staffGrp")
  if (topGrp) collectParts(topGrp, groups)
  else for (const d of children(scoreDef, "staffDef")) collectParts({ name: "staffGrp", attrs: {}, children: [d], text: "" }, groups)
  const staves: StaffInfo[] = groups.flatMap((g) => g.staves)
  if (!staves.length) throw new Error("У MEI немає жодного нотоносця (<staffDef>)")
  const staffIndex = new Map<string, number>()
  staves.forEach((st, i) => {
    if (!staffIndex.has(st.n)) staffIndex.set(st.n, i)
  })
  const kitStaff = staves.map((st) => st.clef === "perc")

  // Стан, що діє з такту до такту.
  const firstDef = topGrp ? find(topGrp, "staffDef") : undefined
  let key = keyFrom(scoreDef) ?? (firstDef ? keyFrom(firstDef) : null) ?? { key: 0 }
  let meter = meterFrom(scoreDef) ?? (firstDef ? meterFrom(firstDef) : null) ?? { text: "4/4", len: frac(1), unit: 4 }
  const clefs: Clef[] = staves.map((s) => s.clef)
  let pendingKey: { key: number; mode?: "major" | "minor" } | null = key
  let pendingMeter: Meter | null = meter
  const pendingClef = new Map<number, Clef>()
  const initialBpm = Number(scoreDef.attrs["midi.bpm"] || 0)

  const items: Item[] = []
  for (const c of score.children) {
    if (c.name === "section" || c.name === "ending") walkSection({ ...c, children: [c] }, null, items)
    else if (c.name === "scoreDef" && c !== scoreDef) items.push({ kind: "def", node: c })
  }

  const measures: NotaMeasure[] = []
  const meters: Meter[] = []
  const placedAt: Placed[][][][] = [] // такт → нотоносець → голос → події
  const controls: { node: XmlNode; mi: number }[] = []
  const refs = new Map<string, Ref>()
  // Пам'ять між тактами: розспів по голосах і куплетах; ліги для знаків альтерації.
  const melisma = new Map<string, boolean>()
  const tieAlter = new Map<string, Map<string, number>>()
  let lastDur: Dur = { base: 4, dots: 0 }
  let order = 0
  let nextRepStart = false
  let nested = false
  let skipped = 0
  // Ліги елементами <tie> (Verovio з MusicXML, Humdrum, PAE): кінці знаємо наперед —
  // продовження ліги в новому такті бере знак від початку, а не з тональності.
  const tieEnds = new Set<string>()
  const tieStarts = new Set<string>()
  for (const t of findAll(score, "tie")) {
    if (t.attrs.endid) tieEnds.add(refId(t.attrs.endid))
    if (t.attrs.startid) tieStarts.add(refId(t.attrs.startid))
  }

  const applyDef = (node: XmlNode) => {
    const k = keyFrom(node)
    const mt = meterFrom(node)
    if (node.name === "scoreDef") {
      if (k) pendingKey = k
      if (mt) pendingMeter = mt
      // Зміни ключів у <staffDef> усередині <scoreDef>.
      for (const d of node.children.flatMap((c) => (c.name === "staffGrp" ? findAllDefs(c) : c.name === "staffDef" ? [c] : []))) applyDef(d)
      return
    }
    // <staffDef n> посеред п'єси: ключ цього нотоносця; тональність і розмір — спільні.
    const idx = staffIndex.get(node.attrs.n ?? "")
    const clef = clefFrom(node)
    if (idx !== undefined && clef) pendingClef.set(idx, clef)
    if (k && idx === 0) pendingKey = k
    if (mt && idx === 0) pendingMeter = mt
  }

  for (const item of items) {
    if (item.kind === "def") {
      applyDef(item.node)
      continue
    }
    if (item.kind === "brk") {
      const last = measures[measures.length - 1]
      if (last) last.brk = item.brk === "page" ? "page" : (last.brk ?? "line")
      continue
    }
    const mNode = item.node
    const mi = measures.length
    const nm: NotaMeasure = { s: [] }
    if (pendingKey && (mi === 0 || pendingKey.key !== key.key || (pendingKey.mode && pendingKey.mode !== key.mode))) {
      nm.key = pendingKey.key
      if (pendingKey.mode) nm.mode = pendingKey.mode
    }
    if (pendingKey) key = pendingKey
    if (pendingMeter && (mi === 0 || pendingMeter.text !== meter.text)) nm.time = pendingMeter.text
    if (pendingMeter) meter = pendingMeter
    pendingKey = null
    pendingMeter = null
    if (mi === 0) {
      nm.key ??= key.key
      nm.time ??= meter.text
    }
    if (item.ending) nm.ending = [...item.ending]
    // Риски й повтори
    const left = mNode.attrs.left ?? ""
    const right = mNode.attrs.right ?? ""
    if (left === "rptstart" || left === "rptboth" || nextRepStart) nm.repStart = true
    nextRepStart = false
    if (right === "rptend" || right === "rptboth") nm.repEnd = 2
    if (right === "rptboth" || right === "rptstart") nextRepStart = true
    if (right === "dbl" || right === "dblthin") nm.bar = "double"
    else if (right === "end") nm.bar = "final"
    else if (right === "heavy" || right === "dblheavy") nm.bar = "heavy"
    else if (right === "dotted" || right === "dbldotted") nm.bar = "dotted"
    else if (right === "dashed" || right === "dbldashed") nm.bar = "dashed"
    else if (right === "invis") nm.bar = "none"

    const staffNodes = new Map<number, XmlNode>()
    const collectStaffs = (node: XmlNode) => {
      for (const c of node.children) {
        if (c.name === "staff") {
          const idx = staffIndex.get(c.attrs.n ?? "") ?? (staffNodes.size === 0 && staves.length === 1 ? 0 : undefined)
          if (idx !== undefined && !staffNodes.has(idx)) staffNodes.set(idx, c)
        } else if (c.name === "app" || c.name === "choice") {
          const p = preferred(c)
          if (p) collectStaffs(p)
        } else if (TRANSPARENT.has(c.name)) collectStaffs(c)
        else controls.push({ node: c, mi })
      }
    }
    collectStaffs(mNode)

    const measureLen = meter.len
    const layersOut: LayerOut[][] = []
    const staffRecs: NoteRec[][] = []
    let multiRest = 1
    for (let s = 0; s < staves.length; s++) {
      const sNode = staffNodes.get(s)
      const recs: NoteRec[] = []
      staffRecs.push(recs)
      const layerNodes: XmlNode[] = []
      const collectLayers = (node: XmlNode) => {
        for (const c of node.children) {
          if (c.name === "layer") layerNodes.push(c)
          else if (c.name === "app" || c.name === "choice") {
            const p = preferred(c)
            if (p) collectLayers(p)
          } else if (TRANSPARENT.has(c.name)) collectLayers(c)
        }
      }
      if (sNode) collectLayers(sNode)
      layerNodes.sort((a, b) => (Number(a.attrs.n) || 0) - (Number(b.attrs.n) || 0))
      const outs: LayerOut[] = []
      layerNodes.forEach((layer, li) => {
        const voice = `${s}:${li}`
        const out: LayerOut = { events: [], placed: [], pos: ZERO, multiRest: 0, mRpt: false, mRpt1: false, stems: [], allHidden: true }
        const clefMid: { clef: Clef; at: number }[] = []
        const walk = (node: XmlNode, into: NotaEvent[], scale: Frac, grace: boolean, inTuplet: boolean) => {
          for (const c of node.children) {
            switch (c.name) {
              case "note":
              case "chord": {
                const isGrace = grace || !!c.attrs.grace
                const d = durOf(c, lastDur)
                if (!isGrace) lastDur = d
                const noteNodes = c.name === "chord" ? c.children.filter((x) => x.name === "note") : [c]
                if (!noteNodes.length) break
                const pitches: Pitch[] = []
                const ev: NoteEvent = { d: formatDur(d), n: [] }
                // Форшлаг: grace="unacc" (без риски) — довгий, якщо одиночний (settleGraces нижче); у групі — короткі.
                if (isGrace) ev.grace = !grace && c.attrs.grace === "unacc" ? "long" : true
                // Нота-підказка (cue) — малюється, не звучить; форма голівки — з першої ноти акорду.
                if (c.attrs.cue === "true" || noteNodes[0].attrs.cue === "true") ev.cue = true
                const shape = MEI_HEAD[noteNodes[0].attrs["head.shape"] ?? c.attrs["head.shape"] ?? ""]
                if (!kitStaff[s] && (noteNodes[0].attrs["head.mod"] === "paren" || c.attrs["head.mod"] === "paren")) ev.head = "paren"
                else if (!kitStaff[s] && shape) ev.head = shape
                // Тремоло — риски на штилі (stem.mod="3slash"); «z» — фрулато.
                const stemMod = c.attrs["stem.mod"] ?? noteNodes[0].attrs["stem.mod"] ?? ""
                const slashes = /^(\d)slash$/.exec(stemMod)
                if (slashes) ev.trem = Math.min(4, Number(slashes[1]))
                const flutterMod = stemMod === "z"
                const art = new Set<Articulation>()
                articOf(c, art)
                if (flutterMod) art.add("flutter")
                for (const nn of noteNodes) {
                  const p = notePitch(nn, s)
                  if (!p) continue
                  if (c !== nn) articOf(nn, art)
                  const tie = `${nn.attrs.tie ?? ""} ${c !== nn ? (c.attrs.tie ?? "") : ""}`
                  if (/[im]/.test(tie) || tieStarts.has(xmlId(nn))) p.tie = true
                  const accNode = child(nn, "accid")
                  const written = nn.attrs.accid ?? accNode?.attrs.accid
                  const ges = nn.attrs["accid.ges"] ?? accNode?.attrs["accid.ges"]
                  const caution = !!accNode && (accNode.attrs.func === "caution" || accNode.attrs.enclose === "paren" || accNode.attrs.enclose === "brack")
                  recs.push({
                    p,
                    written: written !== undefined && written in ACCID ? ACCID[written] : null,
                    ges: ges !== undefined && ges in ACCID ? ACCID[ges] : null,
                    caution,
                    tieIn: /[mt]/.test(tie) || tieEnds.has(xmlId(nn)) || (c !== nn && tieEnds.has(xmlId(c))),
                    onset: out.pos,
                    order: order++,
                    voice,
                  })
                  pitches.push(p)
                  const id = xmlId(nn)
                  if (id && c !== nn) refs.set(id, { event: ev, pitches: [p], mi, s })
                }
                if (!pitches.length) break
                if (art.size) ev.art = [...art]
                const id = xmlId(c)
                if (id) refs.set(id, { event: ev, pitches, mi, s })
                const stem = c.attrs["stem.dir"]
                if (stem === "up" || stem === "down") out.stems.push({ event: ev, dir: stem })
                // Слова: у самій ноті/акорді та в нотах акорду.
                const lyr = readVerses(c.name === "chord" ? [c, ...noteNodes] : [c])
                applyLyrics(ev, lyr, voice)
                ;(ev as NoteEvent & { _p?: Pitch[] })._p = pitches
                into.push(ev)
                out.placed.push({ event: ev, onset: out.pos })
                out.allHidden = false
                if (!isGrace) out.pos = add(out.pos, mul(durValue(d), scale))
                break
              }
              case "rest":
              case "space": {
                const d = durOf(c, lastDur)
                lastDur = d
                const ev: RestEvent = { d: formatDur(d), r: true }
                if (c.name === "space" || c.attrs.visible === "false") ev.hide = true
                else out.allHidden = false
                if (c.attrs.fermata) ev.art = ["fermata"]
                const id = xmlId(c)
                if (id) refs.set(id, { event: ev, pitches: [], mi, s })
                into.push(ev)
                out.placed.push({ event: ev, onset: out.pos })
                out.pos = add(out.pos, mul(durValue(d), scale))
                break
              }
              case "mRest":
              case "mSpace":
              case "multiRest":
              case "mRpt":
              case "mRpt2":
              case "halfmRpt": {
                const ev: RestEvent = { d: "m", r: true }
                if (c.name === "mSpace" || c.attrs.visible === "false") ev.hide = true
                else out.allHidden = false
                if (c.attrs.fermata) ev.art = ["fermata"]
                if (c.name === "multiRest") out.multiRest = Math.max(out.multiRest, Number(c.attrs.num) || 1)
                if (c.name === "mRpt" || c.name === "mRpt2" || c.name === "halfmRpt") out.mRpt = true
                if (c.name === "mRpt") out.mRpt1 = true
                const id = xmlId(c)
                if (id) refs.set(id, { event: ev, pitches: [], mi, s })
                into.push(ev)
                out.placed.push({ event: ev, onset: out.pos })
                out.pos = add(out.pos, measureLen)
                break
              }
              case "tuplet": {
                const num = Number(c.attrs.num) || 3
                const numbase = Number(c.attrs.numbase) || 2
                if (inTuplet) {
                  // Вкладених тріолей у Nota немає: ноти лишаються в зовнішній, ритм наближений.
                  nested = true
                  walk(c, into, mul(scale, frac(numbase, num)), grace, true)
                  break
                }
                const group: TupletEvent = { tup: [num, numbase], e: [] }
                walk(c, group.e as NotaEvent[], mul(scale, frac(numbase, num)), grace, true)
                if (group.e.length) into.push(group)
                break
              }
              case "graceGrp":
                walk(c, into, scale, true, inTuplet)
                break
              case "clef": {
                const clef = clefOf(c.attrs.shape, c.attrs.line, c.attrs.dis, c.attrs["dis.place"])
                if (!clef) break
                // Nota міняє ключ лише з початку такту: посеред такту — з початку цього,
                // якщо після ключа ще є ноти, а ключ перед тактовою рискою — з наступного.
                if (cmp(out.pos, ZERO) === 0 && !out.events.length) out.clefStart = clef
                else clefMid.push({ clef, at: out.placed.length })
                break
              }
              case "keySig": {
                const k = parseKeySig(c.attrs.sig)
                if (k !== undefined && cmp(out.pos, ZERO) === 0) out.key = { key: k, ...(c.attrs.mode === "minor" || c.attrs.mode === "major" ? { mode: c.attrs.mode } : {}) }
                break
              }
              case "meterSig": {
                const mt = meterOf(c.attrs.count, c.attrs.unit, c.attrs.sym)
                if (mt && cmp(out.pos, ZERO) === 0) out.meter = mt
                break
              }
              case "app":
              case "choice": {
                const p = preferred(c)
                if (p) walk(p, into, scale, grace, inTuplet)
                break
              }
              default:
                if (TRANSPARENT.has(c.name)) walk(c, into, scale, grace, inTuplet)
                else if (c.name === "beatRpt") skipped++
            }
          }
        }
        walk(layer, out.events, frac(1), false, false)
        settleGraces(out.events)
        const withNotes = clefMid.filter((x) => out.placed.length > x.at)
        if (withNotes.length && !out.clefStart) out.clefStart = withNotes[withNotes.length - 1].clef
        const trailing = clefMid[clefMid.length - 1]
        if (trailing && out.placed.length === trailing.at) out.clefLater = trailing.clef
        outs.push(out)
      })
      layersOut.push(outs)
      multiRest = Math.max(multiRest, ...outs.map((o) => o.multiRest))
    }

    // Тональність і розмір, записані прямо в голосі на початку такту.
    for (const outs of layersOut)
      for (const o of outs) {
        if (o.key && nm.key === undefined && o.key.key !== key.key) {
          nm.key = o.key.key
          if (o.key.mode) nm.mode = o.key.mode
          key = o.key
        }
        if (o.meter && nm.time === undefined && o.meter.text !== meter.text) {
          nm.time = o.meter.text
          meter = o.meter
        }
      }

    // Знаки альтерації: за тональністю, попередніми знаками в такті й лігами.
    staffRecs.forEach((recs, s) => resolveAccidentals(recs, key.key, kitStaff[s], tieAlter))

    // Затакт: metcon="false" або перший такт коротший за розмір.
    let longest: Frac = ZERO
    for (const outs of layersOut) for (const o of outs) if (cmp(o.pos, longest) > 0) longest = o.pos
    const hasMeasureRest = layersOut.some((outs) => outs.some((o) => o.events.some((e) => "r" in e && e.d === "m")))
    if (item.free && cmp(longest, ZERO) > 0) {
      // Такт без розміру: розмір — за довжиною («9/4»), щоб нічого не ділити лігами.
      const d = Math.max(4, longest.d)
      const count = (longest.n * d) / longest.d
      if (count <= 99 && d <= 64) {
        const text = `${count}/${d}`
        if (text !== meter.text || mi === 0) nm.time = text
        else delete nm.time
        meter = { text, len: longest, unit: d }
      }
    }
    const short = !item.free && cmp(longest, ZERO) > 0 && cmp(longest, meter.len) < 0 && !hasMeasureRest
    if (short && (mNode.attrs.metcon === "false" || mi === 0)) nm.pickup = true
    const length = nm.pickup ? longest : meter.len

    placedAt[mi] = []
    // Повтор такту (%) на всіх нотоносцях — знаком (нот у такті немає; звучить попередній — midi.ts).
    const signRepeat = mi > 0 && staves.length > 0 && layersOut.every((outs) => outs.length > 0 && outs.every((o) => o.mRpt1 && o.events.length === 1))
    if (signRepeat) {
      nm.mrpt = 1
      nm.s = staves.map(() => ({ v: [[{ d: "m", r: true } as RestEvent]] }))
      staves.forEach((_, s) => (placedAt[mi][s] = []))
      measures.push(nm)
      meters.push(meter)
      continue
    }
    for (let s = 0; s < staves.length; s++) {
      const outs = layersOut[s]
      const sm: StaffMeasure = { v: [] }
      const pc = pendingClef.get(s)
      const startClef = outs.map((o) => o.clefStart).find(Boolean) ?? pc
      if (startClef && startClef !== clefs[s]) sm.clef = startClef
      if (startClef) clefs[s] = startClef
      pendingClef.delete(s)
      const later = outs.map((o) => o.clefLater).find(Boolean)
      if (later) pendingClef.set(s, later)
      const prev = measures[mi - 1]?.s[s]
      placedAt[mi][s] = []
      outs.forEach((o, vi) => {
        // Другий голос лише з невидимих пауз — зайвий.
        if (sm.v.length > 0 && o.allHidden) return
        if (o.mRpt && prev && o.events.length === 1) {
          // Повтор такту — копія попереднього (без слів).
          const copy = JSON.parse(JSON.stringify(prev.v[sm.v.length] ?? prev.v[0])) as NotaEvent[]
          stripLyrics(copy)
          sm.v.push(copy)
          return
        }
        const multi = outs.length > 1
        for (const st of o.stems) {
          const natural = vi % 2 === 0 ? "up" : "down"
          if (!multi || st.dir !== natural) st.event.stem = st.dir
        }
        if (sm.v.length > 0 && cmp(o.pos, length) < 0 && o.events.length) {
          for (const d of splitValue(sub(length, o.pos))) o.events.push({ d: formatDur(d), r: true, hide: true })
        }
        sm.v.push(o.events)
        placedAt[mi][s].push(o.placed)
      })
      if (!sm.v.length || !sm.v[0].length) sm.v = [[{ d: "m", r: true }]]
      nm.s[s] = sm
    }
    measures.push(nm)
    meters.push(meter)
    for (let k = 1; k < multiRest; k++) {
      measures.push({ s: staves.map(() => ({ v: [[{ d: "m", r: true } as RestEvent]] })) })
      meters.push(meter)
      placedAt.push(staves.map(() => []))
    }
  }
  if (!measures.length) throw new Error("У MEI немає жодного такту")

  // ── Елементи керування: ліги, динаміка, вилки, темп, ремарки, акорди ──
  const staffOf = (node: XmlNode, fallback = 0): number => {
    const n = (node.attrs.staff ?? "").trim().split(/\s+/)[0]
    return staffIndex.get(n) ?? fallback
  }
  const onsetOf = (tstamp: string, mi: number): Frac => {
    const t = Number(tstamp)
    if (!Number.isFinite(t)) return ZERO
    const unit = meters[mi]?.unit ?? 4
    const beats = Math.max(0, t - 1)
    return frac(Math.round(beats * 1000), unit * 1000)
  }
  const voiceIndex = (node: XmlNode, mi: number, s: number): number => {
    const layer = Number(node.attrs.layer)
    if (!layer) return 0
    const v = layer - 1
    return placedAt[mi]?.[s]?.[v] ? v : 0
  }
  const at = (mi: number, s: number, v: number, onset: Frac): NoteEvent | RestEvent | undefined => {
    const list = placedAt[mi]?.[s]?.[v] ?? []
    let best: NoteEvent | RestEvent | undefined
    for (const x of list) {
      if ("grace" in x.event && x.event.grace) continue
      if (cmp(x.onset, onset) <= 0) best = x.event
      else {
        if (!best) best = x.event
        break
      }
    }
    return best
  }
  const startOf = (node: XmlNode, mi: number): { event: NoteEvent | RestEvent; ref?: Ref; mi: number; s: number; onset?: Frac } | null => {
    const id = refId(node.attrs.startid)
    if (id) {
      const ref = refs.get(id)
      return ref ? { event: ref.event, ref, mi: ref.mi, s: ref.s } : null
    }
    if (node.attrs.tstamp === undefined) return null
    const s = staffOf(node)
    const onset = onsetOf(node.attrs.tstamp, mi)
    const event = at(mi, s, voiceIndex(node, mi, s), onset)
    return event ? { event, mi, s, onset } : null
  }
  const endOf = (node: XmlNode, mi: number, s: number): { event: NoteEvent | RestEvent; ref?: Ref } | null => {
    const id = refId(node.attrs.endid)
    if (id) {
      const ref = refs.get(id)
      return ref ? { event: ref.event, ref } : null
    }
    const t2 = node.attrs.tstamp2
    if (!t2) return null
    const m = /^(\d+)m\+(-?[\d.]+)$/.exec(t2.trim())
    const target = m ? mi + Number(m[1]) : mi
    const beat = m ? m[2] : t2
    const onset = onsetOf(beat, target)
    // Кінець на межі такту — остання подія перед ним.
    const event = at(target, staffOf(node, s), voiceIndex(node, target, staffOf(node, s)), cmp(onset, ZERO) > 0 ? sub(onset, frac(1, 1024)) : onset)
    return event ? { event } : null
  }

  let german = false
  let anyTempo = false
  /** Октавні лінії (<octave>): від події до події нотоносця — позначаються після розбору. */
  const octaves: { start: NoteEvent | RestEvent; end: NoteEvent | RestEvent; s: number; ott: number }[] = []
  for (const { node, mi } of controls) {
    switch (node.name) {
      case "tie": {
        const a = startOf(node, mi)
        const b = endOf(node, mi, a?.s ?? 0)
        if (!a?.ref) break
        const ends = b?.ref?.pitches ?? []
        for (const p of a.ref.pitches) {
          if (!ends.length || ends.some((q) => q.step === p.step && q.octave === p.octave)) p.tie = true
        }
        break
      }
      case "slur":
      case "phrase": {
        const a = startOf(node, mi)
        const b = a ? endOf(node, mi, a.s) : null
        if (!a || !b || a.event === b.event || !("n" in a.event) || !("n" in b.event)) break
        const sa = a.event as NoteEvent
        const sb = b.event as NoteEvent
        sa.sl = sa.sl === ")" || sa.sl === ")(" ? ")(" : "("
        sb.sl = sb.sl === "(" || sb.sl === ")(" ? ")(" : ")"
        break
      }
      case "dynam": {
        const a = startOf(node, mi)
        const text = deepText(node)
        if (!a || !text) break
        if (DYNAMICS.test(text)) a.event.dyn = text
        else a.event.txt = a.event.txt ? `${a.event.txt} ${text}` : text
        break
      }
      case "hairpin": {
        const a = startOf(node, mi)
        if (!a) break
        const form = node.attrs.form
        if (form !== "cres" && form !== "dim") break
        a.event.hp = form === "cres" ? "<" : ">"
        const b = endOf(node, mi, a.s)
        if (b && b.event !== a.event && !b.event.hp) b.event.hp = "!"
        // кінець на тій самій події — вилка над однією нотою
        else if (b && b.event === a.event) a.event.hp = form === "cres" ? "<!" : ">!"
        break
      }
      case "tempo": {
        const tempo = tempoOf(node)
        if (!tempo) break
        anyTempo = true
        const a = startOf(node, mi)
        const atStart = !node.attrs.startid && (!a?.onset || cmp(a.onset, ZERO) === 0)
        if (atStart || !a) measures[mi].tempo = { ...(measures[mi].tempo ?? {}), ...tempo }
        else a.event.tempo = tempo
        break
      }
      case "repeatMark": {
        // Сеньо й кода на початку такту — мітки; кода наприкінці такту — «To Coda» (так пише і наш
        // експорт: напис «To Coda» + знак коди). D.C./D.S. уточнює напис: «D.C. al Fine».
        const func = node.attrs.func
        const text = deepText(node)
        const nav = navigationOf(text)
        const late = Number(node.attrs.tstamp) > 1
        const m = measures[mi]
        if (func === "segno") m.segno = true
        else if (func === "coda") {
          if (late) m.toCoda = true
          else m.coda = true
        } else if (func === "fine") m.fine = true
        else if (func === "daCapo") m.jump = nav?.jump?.startsWith("D.C.") ? nav.jump : "D.C."
        else if (func === "dalSegno") m.jump = nav?.jump?.startsWith("D.S.") ? nav.jump : "D.S."
        else if (nav) applyNav(m, nav)
        if ((func === "daCapo" || func === "dalSegno") && nav?.rep) m.jumpRep = true
        break
      }
      case "dir":
      case "reh":
      case "anchoredText": {
        const text = deepText(node)
        if (!text) break
        // Номери струн у кружечках (①②…), una corda / tre corde — так їх пише наш експорт.
        if (node.name === "dir" && /^[\u2460-\u2473](\s[\u2460-\u2473])*$/.test(text.trim())) {
          const a = startOf(node, mi)
          if (a && "n" in a.event) {
            ;(a.event as NoteEvent).strNo = [...text.trim().replace(/\s/g, "")].map((ch) => ch.codePointAt(0)! - 0x2460 + 1)
          }
          break
        }
        if (node.name === "dir" && /^(una corda|tre corde)$/i.test(text.trim())) {
          const a = startOf(node, mi)
          if (a) a.event.uc = /una/i.test(text) ? "d" : "u"
          break
        }
        // Джазові прийоми словом (так їх пише наш експорт — lib/nota/mei.ts JAZZ_TEXT).
        const jazz = node.name === "dir" ? (Object.entries(JAZZ_TEXT).find(([, w]) => w === text.trim())?.[0] as Articulation | undefined) : undefined
        if (jazz) {
          const a = startOf(node, mi)
          if (a) a.event.art = [...new Set([...(a.event.art ?? []), jazz])]
          break
        }
        const nav = node.name === "reh" ? null : navigationOf(text)
        if (nav) {
          // Кода, до якої веде «To Coda», у нашому експорті — «To Coda» і знак коди в одному такті.
          applyNav(measures[mi], nav)
          break
        }
        const a = startOf(node, mi)
        const atStart = !node.attrs.startid && (!a?.onset || cmp(a.onset, ZERO) === 0)
        const bold = findAttr(node, "fontweight") === "bold"
        // Репетиційна позначка (<reh>) — у рамці; жирний напис на початку такту — напис над тактом.
        if (node.name === "reh") {
          measures[mi].reh = text
          break
        }
        if (atStart && (bold || SECTION_WORDS.test(text)) && !measures[mi].text) {
          measures[mi].text = text
          break
        }
        if (TEMPO_WORDS.test(text) && mi < 2 && !anyTempo && atStart) {
          measures[mi].tempo = { ...(measures[mi].tempo ?? {}), text }
          anyTempo = true
          break
        }
        if (a) a.event.txt = a.event.txt ? `${a.event.txt} ${text}` : text
        break
      }
      case "harm": {
        // Цифровка (генерал-бас): <harm><fb><f>6</f><f>4</f></fb></harm>.
        const fbNode = child(node, "fb")
        if (fbNode) {
          const a = startOf(node, mi)
          const figs = children(fbNode, "f")
            .map((f) => deepText(f).trim().replace(/♯/g, "#").replace(/♭/g, "b").replace(/♮/g, "n"))
            .filter(Boolean)
          if (a && "n" in a.event && figs.length) (a.event as NoteEvent).fb = figs.join(" ")
          break
        }
        const text = deepText(node)
        const a = startOf(node, mi)
        if (!text || !a) break
        const c = chordText(text)
        if (c.german) german = true
        a.event.h = c.text
        break
      }
      case "fermata":
      case "breath":
      case "caesura":
      case "trill":
      case "mordent":
      case "turn": {
        const a = startOf(node, mi)
        if (!a) break
        const form = node.attrs.form
        const long = node.attrs.long === "true"
        const art: Articulation =
          node.name === "fermata" ? "fermata" : node.name === "breath" ? "breath" : node.name === "caesura" ? "caesura"
          : node.name === "trill" ? (node.attrs["glyph.name"]?.startsWith("ornamentShake") ? "shake" : "trill")
          : node.name === "mordent" ? (form === "upper" ? (long ? "prallprall" : "prall") : long ? "mordentLong" : "mordent")
          : node.attrs.delayed === "true" && form !== "lower" ? "delayedTurn" : form === "lower" ? "iturn" : "turn"
        if (node.name === "trill" && node.attrs.accidupper) {
          const alter = ({ s: 1, f: -1, n: 0, x: 2, ff: -2 } as Record<string, number>)[node.attrs.accidupper]
          if (alter !== undefined && "n" in a.event) (a.event as NoteEvent).trillAlter = alter
        }
        const list = a.event.art ?? []
        if (!list.includes(art)) a.event.art = [...list, art]
        // Вид фермати: shape="angular" — коротка, "square" — довга.
        if (node.name === "fermata" && (node.attrs.shape === "angular" || node.attrs.shape === "square")) a.event.fermataKind = node.attrs.shape === "angular" ? "short" : "long"
        break
      }
      case "lv": {
        // l.v. — ліга в нікуди: звук не глушиться до кінця такту.
        const a = startOf(node, mi)
        if (a && "n" in a.event) (a.event as NoteEvent).lv = true
        break
      }
      case "arpeg": {
        const id = (node.attrs.plist ?? node.attrs.startid ?? "").split(/\s+/)[0]?.replace(/^#/, "")
        const ref = id ? refs.get(id) : undefined
        const ev = ref?.event
        if (ev && "n" in ev) {
          const kind: Articulation = node.attrs.order === "down" ? "arpeggioDown" : node.attrs.order === "nonarp" ? "nonArpeggio" : "arpeggio"
          const list = ev.art ?? []
          if (!list.includes(kind)) ev.art = [...list, kind]
        }
        break
      }
      case "ornam": {
        // Шлейфер — знаком SMuFL ornamentSchleifer.
        const a = startOf(node, mi)
        if (a && node.attrs["glyph.name"] === "ornamentSchleifer") {
          const list = a.event.art ?? []
          if (!list.includes("schleifer")) a.event.art = [...list, "schleifer"]
        }
        break
      }
      case "pedal": {
        const a = startOf(node, mi)
        const dir = node.attrs.dir
        // Середня педаль (func="sostenuto"); ліва (func="soft").
        if (a && node.attrs.func === "sostenuto" && (dir === "down" || dir === "up")) a.event.sost = dir === "down" ? "d" : "u"
        else if (a && node.attrs.func === "soft" && (dir === "down" || dir === "up")) a.event.uc = dir === "down" ? "d" : "u"
        else if (a && (dir === "down" || dir === "up" || dir === "bounce")) a.event.ped = dir === "down" ? "d" : dir === "up" ? "u" : "c"
        break
      }
      case "fing": {
        // Аплікатура — над нотою: по висотах акорду («1 3 5»).
        const a = startOf(node, mi)
        const text = deepText(node).trim()
        // Висоти акорду тут ще не записані (вони з'являються після розбору) — беремо як є, по порядку.
        if (a && "n" in a.event && text) (a.event as NoteEvent).fing = text.split(/\s+/).map((x) => x || null)
        break
      }
      case "gliss": {
        const a = startOf(node, mi)
        if (a && "n" in a.event) (a.event as NoteEvent).gl = true
        break
      }
      case "octave": {
        // Лінія від початкової до кінцевої події нотоносця: позначаємо обидві, а між ними — нижче.
        const a = startOf(node, mi)
        if (!a) break
        const b = endOf(node, mi, a.s)
        const size = Number(node.attrs.dis ?? 8) >= 15 ? 2 : 1
        const ott = node.attrs["dis.place"] === "below" ? -size : size
        octaves.push({ start: a.event, end: b?.event ?? a.event, s: a.s, ott })
        break
      }
    }
  }

  // Октавні лінії: ноти того самого голосу від початкової події до кінцевої.
  for (const o of octaves) {
    for (let vi = 0; vi < 4; vi++) {
      let on = false
      let done = false
      for (const m of measures) {
        const v = m.s[o.s]?.v[vi]
        if (!v || done) continue
        for (const e of v) {
          for (const x of "tup" in e ? e.e : [e]) {
            if (x === o.start) on = true
            if (on && "n" in x) (x as NoteEvent).ott = o.ott
            if (x === o.end) {
              on = false
              done = true
            }
          }
        }
      }
      if (done) break
    }
  }

  // Темп із опису партитури (Humdrum *MM) — якщо в тактах його немає.
  if (!anyTempo && initialBpm > 0 && !measures[0].tempo) measures[0].tempo = { bpm: Math.round(initialBpm), beat: "4" }

  // Висоти — у рядки (ліги з <tie> уже позначено).
  for (const m of measures)
    for (const sm of m.s)
      for (const v of sm.v)
        for (const e of v)
          for (const x of "tup" in e ? e.e : [e]) {
            const note = x as NoteEvent & { _p?: Pitch[] }
            if (note._p) {
              note.n = note._p.map(formatPitch)
              delete note._p
            }
          }

  // Кінцева риска в останньому такті — типова, окремо її не пишемо.
  const lastMeasure = measures[measures.length - 1]
  if (lastMeasure.bar === "final") delete lastMeasure.bar
  if (lastMeasure.brk) delete lastMeasure.brk

  // ── Партії ──
  const parts: NotaPart[] = groups.map((g, i) => {
    const kit = g.staves.some((st) => st.clef === "perc")
    // Звучання: запис + @trans.semi (цілими октавами — більшого Nota не вміє); без нього —
    // як записано. Пишемо, лише коли це не збігається з типовим для інструмента
    // (defaultSounds: контрабас і бас-гітари — октавою нижче), як і в імпорті MusicXML.
    const sounds = Math.round((g.staves.find((st) => st.trans !== undefined)?.trans ?? 0) / 12)
    return {
      id: `P${i + 1}`,
      name: cleanPartName(g.label),
      ...(g.abbr ? { abbr: g.abbr } : {}),
      ...(kit ? { kit: true, program: 0 } : g.program !== undefined ? { program: g.program } : {}),
      ...(!kit && sounds !== defaultSounds(g.program ?? 0) ? { sounds } : {}),
      staves: g.staves.map((st) => ({ clef: st.clef, ...(st.lines ? { lines: st.lines } : {}) })),
    }
  })

  const meta = readMeta(mei.name === "mei" ? child(mei, "meiHead") : undefined, score)
  if (german) meta.chordNames = "H"
  if (nested) report.warnings.push("Вкладені тріолі спрощено")
  if (skipped) report.warnings.push(`Пропущено повторів долі: ${skipped}`)
  return { nota: 1, meta, parts, measures }

  /** Слова ноти по куплетах; розспів тягнеться «_» до наступного складу. */
  function applyLyrics(ev: NoteEvent, lyr: Map<number, Lyric>, voice: string) {
    const verses = new Set<number>(lyr.keys())
    for (const [k, open] of melisma) if (open && k.startsWith(`${voice}:`)) verses.add(Number(k.split(":")[2]))
    const max = Math.max(0, ...verses)
    if (!max) return
    const l: (string | null)[] = []
    for (let v = 1; v <= max; v++) {
      const ly = lyr.get(v)
      const mkey = `${voice}:${v}`
      if (ly && ly.text) {
        l.push(`${ly.text}${ly.hyphen ? "-" : ly.extend ? "_" : ""}`)
        melisma.set(mkey, ly.extend)
      } else if (melisma.get(mkey)) l.push("_")
      else l.push(null)
    }
    while (l.length && l[l.length - 1] == null) l.pop()
    if (l.length) ev.l = l
  }

  /** Висота з pname/oct (або з loc — місця на нотоносці); ударні — назад на місця скрипкового ключа. */
  function notePitch(nn: XmlNode, s: number): Pitch | null {
    const pname = (nn.attrs.pname ?? nn.attrs["pname.ges"] ?? "").toUpperCase()
    const oct = nn.attrs.oct ?? nn.attrs["oct.ges"]
    let p: Pitch
    if (pname && oct !== undefined && STEPS.includes(pname as (typeof STEPS)[number])) {
      p = { step: STEPS.indexOf(pname as (typeof STEPS)[number]), alter: 0, octave: Number(oct) || 4 }
    } else if (nn.attrs.loc !== undefined) {
      // loc 0 — нижня лінійка; у скрипковому ключі це E4.
      p = fromDiatonic(diatonicOf({ step: 2, alter: 0, octave: 4 }) + (Number(nn.attrs.loc) || 0))
      return p
    } else return null
    // Verovio ставить ноти під ударним ключем, як під альтовим (див. mei.ts) — зсуваємо на 6 ступенів угору.
    if (kitStaff[s]) p = fromDiatonic(diatonicOf(p) + 6)
    return p
  }
}

/** Усі <score> у <music> (кілька <mdiv> — кілька частин). */
function findAllScores(music: XmlNode): XmlNode[] {
  const out: XmlNode[] = []
  const walk = (n: XmlNode) => {
    for (const c of n.children) {
      if (c.name === "score") out.push(c)
      else if (c.name === "body" || c.name === "mdiv" || c.name === "group" || c.name === "music") walk(c)
    }
  }
  walk(music)
  return out
}

function findAllDefs(grp: XmlNode): XmlNode[] {
  return grp.children.flatMap((c) => (c.name === "staffDef" ? [c] : c.name === "staffGrp" ? findAllDefs(c) : []))
}

/** Атрибут на самому елементі чи в будь-якому вкладеному <rend>. */
function findAttr(node: XmlNode, attr: string): string | undefined {
  if (node.attrs[attr]) return node.attrs[attr]
  for (const c of node.children) {
    const v = findAttr(c, attr)
    if (v) return v
  }
  return undefined
}

function stripLyrics(events: NotaEvent[]) {
  for (const e of events) {
    if ("tup" in e) stripLyrics(e.e)
    else if ("n" in e) {
      delete e.l
      delete e.sl
    }
  }
}

function tempoOf(node: XmlNode): Tempo | null {
  const a = node.attrs
  const tempo: Tempo = {}
  const mm = Number(a.mm || 0)
  const unit = DUR_BASE[a["mm.unit"] ?? ""]
  if (mm > 0) {
    tempo.bpm = Math.round(mm)
    tempo.beat = formatDur({ base: unit ?? 4, dots: Math.min(3, Number(a["mm.dots"] || 0)) })
  } else if (Number(a["midi.bpm"] || 0) > 0) {
    tempo.bpm = Math.round(Number(a["midi.bpm"]))
    tempo.beat = "4"
  } else if (Number(a["midi.mspb"] || 0) > 0) {
    tempo.bpm = Math.round(60000000 / Number(a["midi.mspb"]))
    tempo.beat = "4"
  }
  const text = tempoWords(deepText(node))
  if (text) tempo.text = text
  if (!tempo.bpm) {
    // «♩ = 120» лише текстом.
    const m = /=\s*(\d+)/.exec(deepText(node))
    if (m) {
      tempo.bpm = Number(m[1])
      tempo.beat = "4"
    }
  }
  return tempo.bpm || tempo.text ? tempo : null
}

/**
 * Альтерації нот такту на одному нотоносці: записаний знак, інакше
 * «звучний» (accid.ges), інакше продовження ліги, інакше — попередній знак
 * на цій лінійці в такті чи тональність. Знак, який і так діяв би, —
 * примусовий ("!"), як його й показав автор.
 */
function resolveAccidentals(recs: NoteRec[], key: number, kit: boolean, tieAlter: Map<string, Map<string, number>>) {
  const sorted = [...recs].sort((a, b) => cmp(a.onset, b.onset) || a.order - b.order)
  const state = new Map<string, number>()
  for (const r of sorted) {
    const p = r.p
    if (kit) {
      p.alter = 0
      continue
    }
    const line = `${p.step}:${p.octave}`
    const current = state.has(line) ? state.get(line)! : keyAlter(key, p.step)
    const ties = tieAlter.get(r.voice) ?? new Map<string, number>()
    tieAlter.set(r.voice, ties)
    let alter: number
    if (r.written !== null) alter = r.written
    else if (r.ges !== null) alter = r.ges
    else if (r.tieIn && ties.has(line)) alter = ties.get(line)!
    else alter = current
    p.alter = Math.max(-2, Math.min(2, alter))
    if (r.written !== null && (r.written === current || r.caution) && !(r.tieIn && !state.has(line))) p.force = true
    state.set(line, p.alter)
    if (p.tie) ties.set(line, p.alter)
    else ties.delete(line)
  }
}

// ── Назва й автори ───────────────────────────────────────────────────────────

function readMeta(head: XmlNode | undefined, score: XmlNode): NotaDoc["meta"] {
  const meta: NotaDoc["meta"] = { title: "" }
  const all = (node: XmlNode | undefined, name: string, out: XmlNode[] = []): XmlNode[] => {
    if (!node) return out
    for (const c of node.children) {
      if (c.name === name) out.push(c)
      all(c, name, out)
    }
    return out
  }
  // Назва без підзаголовків (<titlePart type="subordinate"> — окремо).
  const isSub = (t: XmlNode) => t.attrs.type === "subordinate" || t.attrs.type === "sub" || t.attrs.type === "alternative"
  const titleText = (t: XmlNode | undefined) =>
    t ? [t.text, ...t.children.filter((c) => !(c.name === "titlePart" && isSub(c)) && c.name !== "title").map(deepText)].join(" ").replace(/\s+/g, " ").trim() : ""
  const titleStmt = head ? find(head, "titleStmt") : undefined
  const titles = all(titleStmt, "title")
  const main = titles.find((t) => !isSub(t))
  meta.title = titleText(main) || titles.map(titleText).find(Boolean) || all(head, "title").map(titleText).find(Boolean) || ""
  const subs = [...titles.filter(isSub), ...(main ? children(main, "titlePart").filter(isSub) : [])].map(deepText).filter(Boolean)
  if (subs.length) meta.subtitle = subs.join(" — ")

  // Автори: <persName role="…">, <composer>, <lyricist>, <arranger>… (MEI 4/5).
  const people = new Map<string, string[]>()
  const addPerson = (role: string, name: string) => {
    const n = personName(name)
    if (!n) return
    const list = people.get(role) ?? []
    if (!list.includes(n)) list.push(n)
    people.set(role, list)
  }
  for (const p of all(head, "persName")) {
    const role = (p.attrs.role ?? "").toLowerCase()
    if (role) addPerson(role, deepText(p))
  }
  for (const r of all(head, "resp")) {
    // <respStmt><resp>composer</resp><persName>…</persName></respStmt>
    const role = deepText(r).toLowerCase()
    const siblings = (head ? parentOf(head, r) : undefined)?.children ?? []
    const person = siblings.find((c) => c.name === "persName" || c.name === "name" || c.name === "corpName")
    if (person) addPerson(role, deepText(person))
  }
  for (const role of ["composer", "lyricist", "librettist", "arranger", "author"]) {
    for (const el of all(head, role)) addPerson(role, deepText(child(el, "persName") ?? el))
  }
  const pick = (...roles: string[]) => roles.flatMap((r) => people.get(r) ?? []).filter((v, i, a) => a.indexOf(v) === i).join(", ")
  const composer = pick("composer", "cmp")
  const lyricist = pick("lyricist", "librettist", "poet", "author", "lyr", "lbt")
  const arranger = pick("arranger", "arr")
  const translator = pick("translator", "trl")
  if (composer) meta.composer = composer
  if (lyricist) meta.lyricist = lyricist
  if (arranger) meta.arranger = arranger
  if (translator) meta.translator = translator
  const rights = deepText(find(head ?? score, "useRestrict"))
  if (rights && rights.length <= 200) meta.copyright = rights

  if (!meta.title) {
    // Назва з шапки сторінки (<pgHead>): найбільший напис.
    const pg = find(score, "pgHead")
    const rends = pg ? all(pg, "rend") : []
    const big = rends.find((r) => r.attrs.fontsize === "large" || r.attrs.fontsize === "x-large" || r.attrs.fontsize === "xx-large")
    meta.title = deepText(big) || ""
  }
  meta.title ||= "Без назви"
  return meta
}

function parentOf(root: XmlNode, target: XmlNode): XmlNode | undefined {
  for (const c of root.children) {
    if (c === target) return root
    const deep = parentOf(c, target)
    if (deep) return deep
  }
  return undefined
}
