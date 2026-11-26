/**
 * Nota → MEI — лише для малювання нот рушієм Verovio.
 *
 * MEI тут не формат зберігання: це внутрішній проміжний вигляд, який
 * збирається в пам'яті й одразу віддається Verovio. Він потрібен, бо в MEI
 * можна дати кожній ноті наш ідентифікатор (див. eventId у score.ts) — і
 * натиск на намальовану ноту одразу веде до ноти в партитурі Nota.
 */

import { esc } from "./xml"
import { jumpText } from "./directions"
import { drumAt, type DrumHead } from "./drums"
import { beamGroups } from "./beams"
import { labelProxy, needsProxy, widthProxy } from "./text-proxy"
import { type Frac, add, sub, cmp, toNum, ZERO, parsePitch, parseDur, keyAlter, measureLength, STEPS, diatonicOf, fromDiatonic, type Pitch } from "./music"
import { type FlatEvent, type MeasureContext, eventId, noteId, flattenVoice, measureContexts, staffCount, hairpinSpans, lineSpans } from "./score"
import { capoOf, tabKey, tabPositions, tuningNames, type TabPos } from "./guitar"
import type { Clef, NotaDoc, NotaEvent, NoteEvent, NoteHead, RestEvent, TabDef, Tempo, TupletEvent } from "./types"
import { measureRepeat } from "./types"

export type MeiOptions = {
  /** Заголовок і автори в самих нотах (для друку/PDF); на екрані назва — у сторінці. */
  header?: boolean
  /** Назви партій ліворуч: повні, лише скорочення (вузький екран) чи без них. */
  labels?: "full" | "abbr" | "none"
  /**
   * Справжні тексти складів і назв партій (toMei заповнює). Якщо передано,
   * у MEI замість кирилиці йдуть латинські замінники тієї ж ширини (Verovio
   * не знає ширин кириличних літер), а restoreTexts (text-proxy.ts) повертає
   * справжній текст у готовий SVG. Склад під нотою має ідентифікатор
   * «Y{нота}v{куплет}» — натиск на нього веде до ноти.
   */
  texts?: Map<string, string>
}

const CLEF: Record<Clef, string> = {
  G: 'shape="G" line="2"',
  F: 'shape="F" line="4"',
  C3: 'shape="C" line="3"',
  C4: 'shape="C" line="4"',
  C1: 'shape="C" line="1"',
  G8: 'shape="G" line="2" dis="8" dis.place="below"',
  F8: 'shape="F" line="4" dis="8" dis.place="below"',
  perc: 'shape="perc" line="3"',
  C2: 'shape="C" line="2"',
  C5: 'shape="C" line="5"',
  F3: 'shape="F" line="3"',
  G8va: 'shape="G" line="2" dis="8" dis.place="above"',
}

const ARTIC: Record<string, string> = {
  staccato: "stacc",
  staccatissimo: "stacciss",
  accent: "acc",
  tenuto: "ten",
  marcato: "marc",
  // Портато — риска й крапка разом (Verovio 6 не знає «ten-stacc», а список «ten stacc» малює).
  portato: "ten stacc",
  spiccato: "spicc",
  softAccent: "acc-soft",
  upBow: "upbow",
  downBow: "dnbow",
  harmonic: "harm",
  snapPizz: "snap",
  stopped: "stop",
  open: "open",
}

/**
 * Знаки, яких Verovio 6.3 за значенням artic не малює (stress, scoop… — мовчки порожньо), — прямо
 * знаком SMuFL (<artic glyph.name>): так Verovio їх малює (перевірено 30.09).
 */
export const ARTIC_GLYPH: Record<string, string> = {
  stress: "articStressAbove",
  unstress: "articUnstressAbove",
  schleifer: "ornamentSchleifer",
}

/**
 * Словом над нотою — те, чого знаками Verovio 6.3 не малює: джазові прийоми (знаків «brass…» у
 * його шрифтах немає), подвійне й потрійне стакато, п'ята й носок органа.
 */
export const JAZZ_TEXT: Record<string, string> = { scoop: "scoop", plop: "plop", doit: "doit", falloff: "fall", doubleTongue: "TK", tripleTongue: "TTK", heel: "п'ята", toe: "носок" }

/** Прикраси — окремими знаками над нотою (MEI: trill, mordent, turn). */
const ORNAMENT: Record<string, string> = {
  trill: '<trill staff="%s" startid="#%i" place="above"/>',
  mordent: '<mordent staff="%s" startid="#%i" form="lower" place="above"/>',
  prall: '<mordent staff="%s" startid="#%i" form="upper" place="above"/>',
  turn: '<turn staff="%s" startid="#%i" form="upper" place="above"/>',
  iturn: '<turn staff="%s" startid="#%i" form="lower" place="above"/>',
  breath: '<breath staff="%s" startid="#%i" place="above"/>',
  caesura: '<caesura staff="%s" startid="#%i" place="above"/>',
  shake: '<trill staff="%s" startid="#%i" place="above" glyph.name="ornamentShake3"/>',
  delayedTurn: '<turn staff="%s" startid="#%i" form="upper" delayed="true" place="above"/>',
  prallprall: '<mordent staff="%s" startid="#%i" form="upper" long="true" place="above"/>',
  mordentLong: '<mordent staff="%s" startid="#%i" form="lower" long="true" place="above"/>',
}

/** Знак над треллю → MEI accidupper. */
const ACC_UPPER: Record<string, string> = { "1": "s", "-1": "f", "0": "n", "2": "x", "-2": "ff" }

function keySig(key: number): string {
  if (key > 0) return `${key}s`
  if (key < 0) return `${-key}f`
  return "0"
}

function meterAttrs(ctx: MeasureContext): string {
  const t = ctx.time
  if (t.sym === "common") return `count="4" unit="4" sym="common"`
  if (t.sym === "cut") return `count="2" unit="2" sym="cut"`
  if (t.parts?.length) return `count="${t.parts.join("+")}" unit="${t.unit}"`
  return `count="${t.beats}" unit="${t.unit}"`
}

function accidAttr(alter: number): string {
  return alter === 1 ? "s" : alter === 2 ? "x" : alter === -1 ? "f" : alter === -2 ? "ff" : "n"
}

/** Буквений акорд для показу: дієз і бемоль знаками, сі — як у збірці (H). */
export function chordLabel(text: string, names: "B" | "H" = "B"): string {
  const one = (root: string, acc: string | undefined) => {
    let r = root
    if (names === "H" && r === "B" && acc !== "b") r = "H"
    const a = acc === "#" ? "♯" : acc === "##" ? "𝄪" : acc === "b" ? "♭" : acc === "bb" ? "𝄫" : ""
    return r + a
  }
  // Кілька акордів в одному записі («C G» — зміна гармонії під час довгої ноти): кожен окремо.
  return text
    .split(/(\s+)/)
    .map((part) =>
      part
        .replace(/^([A-H])(##|#|bb|b)?/, (_, root: string, acc: string | undefined) => one(root, acc))
        .replace(/\/([A-H])(#|b)?/, (_, root: string, acc: string | undefined) => `/${one(root, acc)}`),
    )
    .join("")
}

type NoteInfo = {
  pitch: Pitch
  /** Показаний знак: "s", "f", "n"… або порожньо. */
  accid: string
  /** Звучить з альтерацією, хоч знак і не показано. */
  ges: string
}

function pitchKey(p: Pitch): string {
  return `${p.step}:${p.alter}:${p.octave}`
}

/**
 * Знаки альтерації такту для одного нотоносця: усі голоси разом, за часом.
 * Знак діє до кінця такту на тій самій лінійці; продовження ліги з
 * минулого такту знак не повторює.
 */
function computeAccidentals(voices: FlatEvent[][], key: number, tieIn: Set<string>): Map<string, NoteInfo[]> {
  const items: { f: FlatEvent; notes: Pitch[] }[] = []
  for (const flat of voices)
    for (const f of flat) {
      if (!("n" in f.ev)) continue
      items.push({ f, notes: f.ev.n.map((t) => parsePitch(t) ?? { step: 0, alter: 0, octave: 4 }) })
    }
  items.sort((a, b) => cmp(a.f.onset, b.f.onset))
  const state = new Map<string, number>()
  const out = new Map<string, NoteInfo[]>()
  for (const it of items) {
    const infos: NoteInfo[] = it.notes.map((p) => {
      const line = `${p.step}:${p.octave}`
      const current = state.has(line) ? state.get(line)! : keyAlter(key, p.step)
      const tiedIn = tieIn.has(`${eventId(it.f.path)}|${pitchKey(p)}`)
      let accid = ""
      if (!(tiedIn && !state.has(line)) && (p.alter !== current || p.force)) accid = accidAttr(p.alter)
      state.set(line, p.alter)
      return { pitch: p, accid, ges: p.alter !== 0 && !accid ? accidAttr(p.alter) : "" }
    })
    out.set(eventId(it.f.path), infos)
  }
  return out
}

function durAttrs(d: string): string {
  const dur = parseDur(d)
  if (!dur) return 'dur="4"'
  const base = dur.base === 0 ? "breve" : String(dur.base)
  return `dur="${base}"${dur.dots ? ` dots="${dur.dots}"` : ""}`
}

/** Склад для Verovio: з нашим ідентифікатором і латинським замінником, якщо збираємо справжні тексти. */
function sylXml(id: string, text: string, attrs: string, texts?: Map<string, string>): string {
  if (!texts) return `<syl${attrs}>${esc(text)}</syl>`
  if (!needsProxy(text)) return `<syl xml:id="${id}"${attrs}>${esc(text)}</syl>`
  texts.set(id, text)
  return `<syl xml:id="${id}"${attrs}>${esc(widthProxy(text))}</syl>`
}

/** Назва партії: латинський замінник тієї ж ширини, якщо збираємо справжні тексти. */
function labelXml(tag: "label" | "labelAbbr", text: string, texts?: Map<string, string>): string {
  return `<${tag}>${esc(texts && needsProxy(text) ? labelProxy(text, texts) : text)}</${tag}>`
}

/** Склад для MEI: текст, місце в слові й з'єднувач (дефіс / лінія розспіву). */
function syl(text: string, inWord: boolean, id: string, texts?: Map<string, string>): { xml: string; inWord: boolean } | null {
  if (!text || text === "_") return null
  let t = text
  let con = ""
  let next = false
  if (t.endsWith("-")) {
    t = t.slice(0, -1)
    con = "d"
    next = true
  } else if (t.endsWith("_")) {
    t = t.slice(0, -1)
    con = "u"
  } else if (t.endsWith("\u2010")) {
    // Дефіс-знак: слово продовжується не наступним складом цього голосу (в іншому голосі, на іншому стані чи після
    // переходу на коду). З'єднувач тягнувся б через увесь рядок до наступного складу голосу — малюємо дефіс буквою.
    t = `${t.slice(0, -1)}-`
  }
  const wordpos = next ? (inWord ? "m" : "i") : inWord ? "t" : ""
  const attrs = `${wordpos ? ` wordpos="${wordpos}"` : ""}${con ? ` con="${con}"` : ""}`
  return { xml: sylXml(id, t, attrs, texts), inWord: next }
}

function noteGlyph(base: number, dots: number): string {
  const g = base === 2 ? "𝅗𝅥" : base === 8 ? "♪" : base === 1 ? "𝅝" : "♩"
  return g + (dots ? "." : "")
}

function tempoXml(staff: number, where: string, tempo: Tempo, idAttr = ""): string {
  const beat = parseDur(tempo.beat ?? "4")
  const quarters = beat ? (beat.base === 0 ? 8 : 4 / beat.base) * (2 - 1 / 2 ** beat.dots) : 1
  const mm = tempo.bpm
    ? ` mm="${tempo.bpm}" mm.unit="${beat?.base ?? 4}"${beat?.dots ? ` mm.dots="${beat.dots}"` : ""} midi.bpm="${Math.round(tempo.bpm * quarters)}"`
    : ""
  const text = [tempo.text, tempo.bpm ? `${beat ? noteGlyph(beat.base, beat.dots) : "♩"} = ${tempo.bpm}` : ""].filter(Boolean).join(" ")
  return `<tempo${idAttr} staff="${staff}" ${where} place="above"${mm}><rend fontweight="bold">${esc(text)}</rend></tempo>`
}

type TopItem = { kind: "ev"; idx: number } | { kind: "tup"; group: TupletEvent; idx: number[] }

const HEAD: Record<DrumHead, string> = { normal: "", x: ' head.shape="x"', "circle-x": ' head.shape="+"', triangle: ' head.shape="isotriangle"' }

/** Форма голівки звичайної ноти (NoteEvent.head): MEI head.shape, дужки — head.mod. */
const NOTE_HEAD: Record<NoteHead, string> = {
  x: ' head.shape="x"',
  diamond: ' head.shape="diamond"',
  slash: ' head.shape="slash"',
  triangle: ' head.shape="isotriangle"',
  square: ' head.shape="square"',
  paren: ' head.mod="paren"',
}

// ── Табулатура (п. 70) ──

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI", "XXII", "XXIII"]

/** Опис нотоносця табулатури: стільки ліній, скільки струн, ключ TAB, строй. */
function tabStaffDef(tab: TabDef, program: number | undefined, n: number, label: string): string {
  const names = tuningNames(tab, program)
  const courses = names
    .map((t, i) => {
      const p = parsePitch(t)!
      const acc = p.alter > 0 ? ' accid="s"' : p.alter < 0 ? ' accid="f"' : ""
      return `<course n="${i + 1}" pname="${STEPS[p.step].toLowerCase()}" oct="${p.octave}"${acc}/>`
    })
    .join("")
  return `<staffDef n="${n}" lines="${names.length}" notationtype="tab.guitar">${label}<clef shape="TAB" line="${Math.max(1, names.length - 1)}"/><tuning>${courses}</tuning></staffDef>`
}

/** Каподастр і нестандартний строй — над першим тактом: «Capo II», «⑥ = D». */
function tabHeader(tab: TabDef, program: number | undefined): string {
  const out: string[] = []
  const capo = capoOf(tab)
  if (capo) out.push(`Capo ${ROMAN[capo] ?? capo}`)
  const names = tuningNames(tab, program)
  const std = tuningNames(undefined, program)
  const plain = (t: string) => t.replace(/-?\d+$/, "").replace(/b/g, "♭").replace(/#/g, "♯")
  if (names.length === std.length) {
    names.forEach((t, i) => {
      if (parsePitch(t) && parsePitch(std[i]) && t !== std[i]) out.push(`${String.fromCodePoint(0x2460 + i)} = ${plain(t)}`)
    })
  } else out.push(names.map(plain).reverse().join(" "))
  return out.join("   ")
}

/** Що стоїть у табулатурі замість ладу: мертва нота — X, флажолет — <12>, продовження ліги й «примарна» — у дужках. */
function tabLabel(note: NoteEvent, k: number, fret: number, tied: boolean): string {
  const head = note.heads?.[k] ?? note.head
  if (head === "x") return "X"
  if (tied || head === "paren") return `(${fret})`
  if (head === "diamond" || note.art?.includes("harmonic")) return `<${fret}>`
  return String(fret)
}

/** Гітарні позначки (H, P, P.M., підтяжка) — дрібно й прямо, як у гітарних нотах. */
function guitarText(text: string): string {
  return `<rend fontsize="small" fontstyle="normal">${esc(text)}</rend>`
}

/** Підтяжка словами над нотою: «↗ full», «↗ ½ ↘», «pre-bend full». */
function bendText(ev: NoteEvent): string {
  const a = ev.bend ?? 0
  const amount = a === 2 ? "full" : a === 1 ? "½" : a === 0.5 ? "¼" : a === 3 ? "1½" : a === 4 ? "2" : a === 1.5 ? "¾" : String(Math.round((a / 2) * 100) / 100)
  return `${ev.bendPre ? "pre-bend " : "↗ "}${amount}${ev.bendRel ? " ↘" : ""}`
}

export function toMei(doc: NotaDoc, opts: MeiOptions = {}): string {
  const ctx = measureContexts(doc)
  // Знаки (динаміка, ліги, темп, вольти, переходи…) — з ідентифікатором «Z<вид>-<подія чи m<такт>>[-<уточнення>]»:
  // контекстне меню редактора знає, на якому знаку натиснули і чий він (components/nota/score-signs.ts).
  const zUsed = new Set<string>()
  const zid = (kind: string, ref: string, extra?: string): string => {
    const base = `Z${kind}-${ref}${extra ? `-${extra}` : ""}`
    let v = base
    for (let k = 2; zUsed.has(v); k++) v = `${base}.${k}`
    zUsed.add(v)
    return ` xml:id="${v}"`
  }
  const staves = staffCount(doc)
  const m = doc.meta
  const persons = [
    m.composer ? `<persName role="composer">${esc(m.composer)}</persName>` : "",
    m.lyricist ? `<persName role="lyricist">${esc(m.lyricist)}</persName>` : "",
    m.arranger ? `<persName role="arranger">${esc(m.arranger)}</persName>` : "",
  ].join("")
  const head = `<meiHead><fileDesc><titleStmt><title>${esc(m.title)}</title>${
    opts.header && m.subtitle ? `<title type="subordinate">${esc(m.subtitle)}</title>` : ""
  }${opts.header && persons ? `<respStmt>${persons}</respStmt>` : ""}</titleStmt><pubStmt/></fileDesc></meiHead>`

  // ── Табулатура (п. 70): нотоносець із tab має під собою нотоносець табулатури, з only — замість себе ──
  const defs = doc.parts.flatMap((part) => part.staves.map((st) => ({ st, program: part.program })))
  const meiN: number[] = []
  const tabN: number[] = []
  {
    let n = 1
    defs.forEach(({ st }, s) => {
      meiN[s] = st.tab?.only && !st.tab.hidden ? 0 : n++
      tabN[s] = st.tab && !st.tab.hidden ? n++ : 0
    })
  }
  /**
   * Нотоносці, де струна записана майже в кожної ноти (≥ половини нот із номером струни й ладом): це позиції з
   * табулатури (Guitar Pro, MusicXML з табулатурою), а не окремі позначки «грати на такій-то струні». Кружечки під кожною
   * нотою там — каша (власник 26.11, «Two Candles»: «что это за поломанное отображение нот???»): струни видно в «Ноти + TAB».
   */
  const strFromTab = new Set<number>()
  {
    const notes: number[] = []
    const placed: number[] = []
    for (const m of doc.measures)
      m.s.forEach((sm, s) => {
        for (const v of sm?.v ?? [])
          for (const ev of v)
            for (const e of "tup" in ev ? ev.e : [ev])
              if ("n" in e) {
                notes[s] = (notes[s] ?? 0) + 1
                if (e.strNo?.some((x) => x != null) && e.fret?.some((x) => x != null)) placed[s] = (placed[s] ?? 0) + 1
              }
      })
    notes.forEach((n, s) => n && (placed[s] ?? 0) * 2 >= n && strFromTab.add(s))
  }
  /** Нотоносець MEI, до якого чіпляються знаки нотоносця s: нотний, а без нього — табулатура. */
  const vis = (s: number) => meiN[s] || tabN[s]
  // Партія на кількох нотоносцях (рояль, орган): динаміку й вилки пишуть МІЖ станами — під верхнім, над рештою.
  // Звучать вони для всієї партії (midi.ts), тож і стоять на видноті в обох рук, а не під басовим станом.
  const between: ("below" | "above" | null)[] = doc.parts.flatMap((part) => part.staves.map((_, k) => (part.staves.length < 2 ? null : k === 0 ? "below" : "above")))
  // Вокальний нотоносець (під ним слова): динаміку й вилки пишуть НАД станом — під ним місце словам. Раніше вони
  // стояли між нотами й словами, не як у друку. Другий голос стану (штилі вниз) лишає свої під станом.
  const wordsBelow = (list: NotaEvent[]): boolean => list.some((e) => ("tup" in e ? wordsBelow(e.e) : "n" in e && !e.la && !!e.l?.some(Boolean)))
  // Вокальний — і нотоносець без власних слів (альти під сопрано: слова — між станами, записані у верхнього):
  // його видають ролі голосів у стані або голос хору як інструмент партії.
  const sung: boolean[] = defs.map(({ st, program }) => !!st.voices?.length || [52, 53, 54].includes((program ?? -1) % 1000))
  for (const measure of doc.measures) measure.s.forEach((sm, s) => (sung[s] ||= (sm?.v ?? []).some(wordsBelow)))
  const tabPos = new Map<number, Map<string, TabPos>>()
  defs.forEach(({ st }, s) => {
    if (st.tab && !st.tab.hidden) tabPos.set(s, tabPositions(doc, s))
  })
  const texts = opts.texts
  /** Нота табулатури (цифра ладу) — «Y{подія}f{номер у акорді}»: натиск на неї веде до ноти. */
  const tabNoteId = (id: string, k: number) => `Y${id}f${k}`
  /** Ноти табулатури, що справді намальовані (у ноти є місце на грифі). */
  const tabDrawn = new Set<string>()
  /** Приглушення долонею: від першої ноти поспіль — до кінця останньої (такт, доля). */
  const pmRuns = new Map<string, { m: number; beat: number }>()
  /** Кінець ноти (такт, доля) — для вібрато. */
  const endOf = (mi: number, f: FlatEvent) => ({ m: mi, beat: 1 + toNum(add(f.onset, f.dur)) * ctx[mi].time.unit })
  {
    const open = new Map<string, { id: string; end: { m: number; beat: number } }>()
    doc.measures.forEach((measure, mi) => {
      measure.s.forEach((sm, s) => {
        ;(sm?.v ?? []).forEach((v, vi) => {
          const key = `${s}:${vi}`
          for (const f of flattenVoice(v, ctx[mi].length, { m: mi, s, v: vi })) {
            if ("n" in f.ev && f.ev.grace) continue
            const cur = open.get(key)
            if ("n" in f.ev && f.ev.art?.includes("palmMute")) {
              if (cur) cur.end = endOf(mi, f)
              else open.set(key, { id: eventId(f.path), end: endOf(mi, f) })
              continue
            }
            if (cur) pmRuns.set(cur.id, cur.end)
            open.delete(key)
          }
        })
      })
    })
    for (const cur of open.values()) pmRuns.set(cur.id, cur.end)
  }

  // ── Опис нотоносців ──
  const c0 = ctx[0]
  const def: string[] = [`<scoreDef><keySig sig="${keySig(c0?.key ?? 0)}"/><meterSig ${c0 ? meterAttrs(c0) : 'count="4" unit="4"'}/>`]
  def.push(`<staffGrp${doc.parts.length > 1 ? ' symbol="bracket" bar.thru="false"' : ""}>`)
  let s0 = 0
  for (const part of doc.parts) {
    const mode = opts.labels ?? "full"
    const short = part.abbr || ""
    const lbl = (text: string) => labelXml("label", text, opts.texts)
    const abbr = (text: string) => labelXml("labelAbbr", text, opts.texts)
    const label =
      mode === "none" || !part.name
        ? ""
        : mode === "abbr"
          ? short
            ? `${lbl(short)}${abbr(short)}`
            : ""
          : `${lbl(part.name)}${short ? abbr(short) : ""}`
    const staffDefs = (i: number, withLabel: string): string => {
      const st = part.staves[i]
      const s = s0 + i
      let x = ""
      if (meiN[s]) x += `<staffDef n="${meiN[s]}" lines="${st?.lines ?? 5}">${withLabel}<clef ${CLEF[st?.clef ?? "G"] ?? CLEF.G}/></staffDef>`
      if (tabN[s] && st?.tab) x += tabStaffDef(st.tab, part.program, tabN[s], meiN[s] ? "" : withLabel)
      return x
    }
    if (part.staves.length > 1) {
      def.push(`<staffGrp symbol="brace" bar.thru="true">${label}`)
      part.staves.forEach((_, i) => def.push(staffDefs(i, "")))
      def.push(`</staffGrp>`)
    } else if (meiN[s0] && tabN[s0]) {
      // Ноти й табулатура під ними — одна партія: назва посередині, риски окремо.
      def.push(`<staffGrp bar.thru="false">${label}${staffDefs(0, "")}</staffGrp>`)
    } else {
      def.push(staffDefs(0, label))
    }
    s0 += part.staves.length
  }
  def.push(`</staffGrp></scoreDef>`)

  // ── Такти: спершу тіла й елементи керування, потім складаємо ──
  type Built = { before: string[]; attrs: string[]; body: string; control: string[]; after: string[] }
  const built: Built[] = doc.measures.map(() => ({ before: [], attrs: [], body: "", control: [], after: [] }))
  const ties = new Map<string, Set<string>>() // голос → висоти, що тягнуться лігою
  // голос → висоти, що тягнуться ПУНКТИРНОЮ лігою (tieDash): звідки вона (нота й такт) — малюється окремим <tie lform>
  const dashTies = new Map<string, Map<string, { id: string; m: number }>>()
  const openDash = new Map<string, { id: string; m: number }[]>() // відкриті пунктирні фразувальні ліги (slDash)
  const inWord = new Map<string, boolean[]>() // голос → чи всередині слова, по куплетах
  const mainRows = new Map<number, number>() // нотоносець → скільки рядків основного тексту (для другого рядка слів, lb)
  const openSlurs = new Map<string, { id: string; m: number }[]>()
  // Вилка без «!» тягнеться до початку наступної: раніше така не малювалася зовсім (початок і кінець — одна подія).
  const hairpins = hairpinSpans(doc, ctx, true)
  const lines = lineSpans(doc, ctx)

  // Нотоносці ударних (партія kit): голівки нот — за інструментом (хрестик у тарілок), без знаків.
  const kitStaves = new Set<number>()
  {
    let n = 0
    for (const part of doc.parts) for (const _ of part.staves) (part.kit ? kitStaves.add(n) : 0, n++)
  }

  let prevKey = c0?.key ?? 0
  let prevTime = c0?.timeText ?? "4/4"
  for (let mi = 0; mi < doc.measures.length; mi++) {
    const measure = doc.measures[mi]
    const mc = ctx[mi]
    const b = built[mi]

    const changes: string[] = []
    if (mi > 0 && mc.key !== prevKey) changes.push(`<keySig sig="${keySig(mc.key)}"/>`)
    if (mi > 0 && mc.timeText !== prevTime) changes.push(`<meterSig ${meterAttrs(mc)}/>`)
    prevKey = mc.key
    prevTime = mc.timeText
    if (changes.length) b.before.push(`<scoreDef>${changes.join("")}</scoreDef>`)

    b.attrs.push(`xml:id="m${mi}"`, `n="${mc.number}"`)
    if (measure.pickup && mi === 0) b.attrs.push('metcon="false"')
    const prevRep = mi > 0 && !!doc.measures[mi - 1].repEnd
    const nextStart = !!doc.measures[mi + 1]?.repStart
    if (measure.repStart && !prevRep) b.attrs.push('left="rptstart"')
    if (measure.repEnd && nextStart) b.attrs.push('right="rptboth"')
    else if (measure.repEnd) b.attrs.push('right="rptend"')
    else if (nextStart) b.attrs.push('right="rptstart"')
    else if (measure.bar === "double") b.attrs.push('right="dbl"')
    else if (measure.bar === "final" || (mi === doc.measures.length - 1 && !measure.bar)) b.attrs.push('right="end"')
    else if (measure.bar === "dashed") b.attrs.push('right="dashed"')
    else if (measure.bar === "dotted") b.attrs.push('right="dotted"')
    else if (measure.bar === "heavy") b.attrs.push('right="heavy"')
    else if (measure.bar === "none") b.attrs.push('right="invis"')
    if (measure.brk === "line" || measure.brk === "section") b.after.push("<sb/>")
    if (measure.brk === "page") b.after.push("<pb/>")

    const shift: Frac = measure.pickup && mi === 0 ? sub(measureLength(mc.time), mc.length) : ZERO
    const staffXml: string[] = []

    for (let s = 0; s < staves; s++) {
      // Повтор такту (%): знак замість нот (звучать ноти попереднього такту — lib/nota/midi.ts).
      if (measureRepeat(measure)) {
        if (meiN[s]) staffXml.push(`<staff n="${meiN[s]}"><layer n="1"><mRpt/></layer></staff>`)
        if (tabN[s]) staffXml.push(`<staff n="${tabN[s]}"><layer n="1"><mRpt/></layer></staff>`)
        continue
      }
      const sm = measure.s[s]
      const voices = sm?.v.length ? sm.v : [[{ d: "m", r: true } as RestEvent]]
      const multi = voices.length > 1
      const flats = voices.map((v, vi) => flattenVoice(v, mc.length, { m: mi, s, v: vi }))

      // Хто прийшов у такт зв'язаним лігою (для знаків альтерації).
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
      const accid = computeAccidentals(flats, mc.key, tieIn)

      // Другий рядок слів (lb: свій текст іншого голосу під основним) малюється одразу під рядками основного тексту
      // цього такту; якщо в такті основного тексту немає (сопрано тягне ноту) — під рядками попереднього.
      let rows = 0
      for (const flat of flats)
        for (const f of flat) {
          const ev = f.ev
          if (!("n" in ev) || ev.lb || ev.la || !ev.l) continue
          for (let k = ev.l.length - 1; k >= rows; k--)
            if (ev.l[k]) {
              rows = k + 1
              break
            }
        }
      if (rows) mainRows.set(s, rows)
      const lowShift = mainRows.get(s) ?? 1

      const tabLayers: string[] = []
      const only = !meiN[s]
      const positions = tabPos.get(s)
      const layers = flats.map((flat, vi) => {
        const vkey = `${s}:${vi}`
        // Ліги між нотами: початок (i), середина (m), кінець (t).
        const tieMarks = new Map<string, string[]>()
        let prevTies = ties.get(vkey) ?? new Set<string>()
        let prevDash = dashTies.get(vkey) ?? new Map<string, { id: string; m: number }>()
        for (const f of flat) {
          if (!("n" in f.ev)) {
            prevTies = new Set()
            prevDash = new Map()
            continue
          }
          const next = new Set<string>()
          const nextDash = new Map<string, { id: string; m: number }>()
          const dashOut = !!f.ev.tieDash
          const single = f.ev.n.length === 1
          const marks = f.ev.n.map((t, k) => {
            const p = parsePitch(t)
            if (!p) return ""
            const key = pitchKey(p)
            const nid = single ? eventId(f.path) : noteId(f.path, k)
            // Пунктирна ліга («для частини куплетів») — окремим елементом: атрибут tie форми лінії не несе.
            const from = prevTies.has(key) ? prevDash.get(key) : undefined
            if (from) built[from.m].control.push(`<tie${zid("tie", from.id)} startid="#${from.id}" endid="#${nid}" lform="dashed"/>`)
            const incoming = prevTies.has(key) && !from
            if (p.tie) next.add(key)
            if (p.tie && dashOut) nextDash.set(key, { id: nid, m: mi })
            const out = p.tie && !dashOut
            return incoming && out ? "m" : incoming ? "t" : out ? "i" : ""
          })
          tieMarks.set(eventId(f.path), marks)
          if (!f.ev.grace) {
            prevTies = next
            prevDash = nextDash
          }
        }
        ties.set(vkey, prevTies)
        dashTies.set(vkey, prevDash)

        const words = inWord.get(vkey) ?? []
        inWord.set(vkey, words)

        const writeEvent = (f: FlatEvent): string => {
          const id = eventId(f.path)
          const ev = f.ev
          if ("r" in ev) {
            const d = parseDur(ev.d)
            // Фермата з видом — окремим <fermata shape> (нижче); звичайна — атрибутом.
            const fermata = ev.art?.includes("fermata") && !ev.fermataKind ? ' fermata="above"' : ""
            if (ev.hide) return d?.measure ? `<mSpace xml:id="${id}"/>` : `<space xml:id="${id}" ${durAttrs(ev.d)}/>`
            if (d?.measure) return `<mRest xml:id="${id}"${fermata}/>`
            return `<rest xml:id="${id}" ${durAttrs(ev.d)}${fermata}/>`
          }
          const note = ev as NoteEvent
          const infos = accid.get(id) ?? []
          const tieOf = tieMarks.get(id) ?? []
          const stem = note.stem ? ` stem.dir="${note.stem}"` : multi ? ` stem.dir="${vi % 2 === 0 ? "up" : "down"}"` : ""
          const grace = note.grace === "long" ? ' grace="unacc"' : note.grace ? ' grace="acc"' : ""
          // Ноти-підказки — дрібно (cue).
          const cue = note.cue ? ' cue="true"' : ""
          // Тремоло — риски на штилі.
          // Фрулато (без тремоло) — «z» на штилі.
          const trem = note.trem ? ` stem.mod="${Math.min(4, Math.max(1, note.trem))}slash"` : note.art?.includes("flutter") ? ' stem.mod="z"' : ""
          const fermata = note.art?.includes("fermata") && !note.fermataKind ? ` fermata="${multi && vi % 2 === 1 ? "below" : "above"}"` : ""
          // У вокального стану штрихи (акцент) — над нотою: під нею слова; у другого голосу стану — під нотою.
          const articPlace = sung[s] ? ` place="${multi && vi % 2 === 1 ? "below" : "above"}"` : ""
          const artic =
            (note.art ?? [])
              .filter((a) => ARTIC[a])
              .map((a) => `<artic${zid("art", id, a)} artic="${ARTIC[a]}"${articPlace}/>`)
              .join("") +
            (note.art ?? [])
              .filter((a) => ARTIC_GLYPH[a])
              .map((a) => `<artic${zid("art", id, a)} glyph.name="${ARTIC_GLYPH[a]}"${articPlace}/>`)
              .join("")
          let verses = ""
          ;(note.l ?? []).forEach((text, k) => {
            if (text == null) return
            const w = syl(text, words[k] ?? false, `Y${id}v${k}`, opts.texts)
            if (!w) return
            words[k] = w.inWord
            verses += `<verse n="${k + 1 + (note.lb && !note.la ? lowShift : 0)}"${note.la ? ' place="above"' : ""}>${w.xml}</verse>`
          })
          const noteXml = (k: number, withId: string, extra: string, inner: string) => {
            const info = infos[k]
            const p = info?.pitch ?? parsePitch(note.n[k]) ?? { step: 0, alter: 0, octave: 4 }
            const kit = kitStaves.has(s)
            const a = !kit && info?.accid ? ` accid="${info.accid}"` : ""
            const g = !kit && info?.ges ? ` accid.ges="${info.ges}"` : ""
            // Голівка своя в кожної ноти акорду (heads — з Guitar Pro: дужки лише в «примарної»), інакше — акорду.
            const own = note.heads?.[k] ?? note.head
            const head = kit ? HEAD[drumAt(note.n[k], note.dk?.[k]).head] : own ? NOTE_HEAD[own] : ""
            const t = tieOf[k] ? ` tie="${tieOf[k]}"` : ""
            // Verovio ставить ноти під ударним ключем, як під альтовим, а ударні пишуть на місцях
            // скрипкового ключа (MuseScore, MusicXML) — зсуваємо на 6 ступенів униз лише для малювання.
            const shown = kit ? fromDiatonic(diatonicOf(p) - 6) : p
            const open = `<note xml:id="${withId}"${extra} pname="${STEPS[shown.step].toLowerCase()}" oct="${shown.octave}"${a}${g}${t}${head}`
            return inner ? `${open}>${inner}</note>` : `${open}/>`
          }
          if (note.n.length === 1) return noteXml(0, id, ` ${durAttrs(note.d)}${stem}${grace}${cue}${fermata}${trem}`, artic + verses)
          const notes = note.n.map((_, k) => noteXml(k, noteId(f.path, k), "", k === 0 ? verses : "")).join("")
          return `<chord xml:id="${id}" ${durAttrs(note.d)}${stem}${grace}${cue}${fermata}${trem}>${notes}${artic}</chord>`
        }

        // Верхній рівень голосу — звичайні події й тріолі; ребра обгортають їх.
        const top: TopItem[] = []
        flat.forEach((f, idx) => {
          const last = top[top.length - 1]
          if (f.tuplet && last?.kind === "tup" && last.group === f.tuplet.group) last.idx.push(idx)
          else if (f.tuplet) top.push({ kind: "tup", group: f.tuplet.group, idx: [idx] })
          else top.push({ kind: "ev", idx })
        })
        // Ребро може охоплювати лише цілі тріолі; ребро всередині однієї тріолі — всередині неї.
        const outer = new Map<number, number>()
        const inner = new Map<number, number>()
        beamGroups(flat, mc.time, shift).forEach((g, gi) => {
          const groupsIn = [...new Set(g.map((idx) => flat[idx].tuplet?.group).filter((x): x is TupletEvent => !!x))]
          const whole = groupsIn.every((tg) =>
            flat.every((f, idx) => f.tuplet?.group !== tg || g.includes(idx)),
          )
          if (whole) g.forEach((idx) => outer.set(idx, gi))
          else if (groupsIn.length === 1 && g.every((idx) => flat[idx].tuplet?.group === groupsIn[0])) g.forEach((idx) => inner.set(idx, gi))
        })
        /**
         * Голос у MEI: події (write), ребра й тріолі. Табулатура під нотами — без ребер і позначок
         * тріолей (ритм показують ноти), табулатура замість нот — з ними.
         */
        const structure = (write: (f: FlatEvent) => string, rhythm: boolean): string[] => {
          const items: string[] = []
          let openBeam: number | null = null
          for (const item of top) {
            const firstIdx = item.kind === "ev" ? item.idx : item.idx[0]
            const g = rhythm ? outer.get(firstIdx) : undefined
            if (openBeam !== null && g !== openBeam) {
              items.push("</beam>")
              openBeam = null
            }
            if (g !== undefined && openBeam === null) {
              items.push("<beam>")
              openBeam = g
            }
            if (item.kind === "ev") {
              items.push(write(flat[item.idx]))
              continue
            }
            const [num, numbase] = item.group.tup
            const beamed = outer.has(firstIdx) || item.idx.every((idx) => inner.has(idx))
            const tupFirst = flat[item.idx[0]]?.path
            const tupId = tupFirst ? zid("tup", eventId({ m: tupFirst.m, s: tupFirst.s, v: tupFirst.v, i: tupFirst.i })) : ""
            items.push(
              rhythm
                ? `<tuplet${tupId} num="${num}" numbase="${numbase}" num.visible="true" bracket.visible="${beamed ? "false" : "true"}">`
                : `<tuplet${tupId} num="${num}" numbase="${numbase}" num.visible="false" bracket.visible="false">`,
            )
            let innerOpen: number | null = null
            for (const idx of item.idx) {
              const ig = rhythm ? inner.get(idx) : undefined
              if (innerOpen !== null && ig !== innerOpen) {
                items.push("</beam>")
                innerOpen = null
              }
              if (ig !== undefined && innerOpen === null) {
                items.push("<beam>")
                innerOpen = ig
              }
              items.push(write(flat[idx]))
            }
            if (innerOpen !== null) items.push("</beam>")
            items.push("</tuplet>")
          }
          if (openBeam !== null) items.push("</beam>")
          return items
        }
        const items = structure(writeEvent, true)
        if (sm?.clef && vi === 0) items.unshift(`<clef ${CLEF[sm.clef]}/>`)

        // Табулатура: цифри ладів на струнах (lib/nota/guitar.ts). Під нотами — без пауз і ритму;
        // замість нот — з ритмом над лініями, паузами, і подія має наш ідентифікатор (для знаків і натиску).
        if (positions) {
          const writeTab = (f: FlatEvent): string => {
            const id = eventId(f.path)
            const ev = f.ev
            if ("r" in ev) {
              const d = parseDur(ev.d)
              if (!only || ev.hide) return d?.measure ? "<mSpace/>" : `<space ${durAttrs(ev.d)}/>`
              return d?.measure ? `<mRest xml:id="${id}"/>` : `<rest xml:id="${id}" ${durAttrs(ev.d)}/>`
            }
            const note = ev as NoteEvent
            const tieOf = tieMarks.get(id) ?? []
            const notes = note.n
              .map((_, k) => {
                const pos = positions.get(tabKey(id, k))
                if (!pos) return ""
                const tid = tabNoteId(id, k)
                tabDrawn.add(tid)
                const label = tabLabel(note, k, pos.fret, tieOf[k] === "t" || tieOf[k] === "m")
                // Не цифра (X, <12>, (3)) — Verovio міряє ширину за «цифрами» тієї ж довжини, а
                // restoreTexts ставить справжній напис.
                let fret = String(pos.fret)
                if (label !== fret && texts) {
                  fret = "8".repeat(label.length)
                  texts.set(tid, label)
                }
                return `<note xml:id="${tid}" tab.course="${pos.string}" tab.fret="${fret}"/>`
              })
              .join("")
            if (!notes) return note.grace ? "" : `<space ${durAttrs(note.d)}/>`
            const grace = note.grace ? ' grace="acc"' : ""
            return `<tabGrp${only ? ` xml:id="${id}"` : ""} ${durAttrs(note.d)}${grace}>${only ? "<tabDurSym/>" : ""}${notes}</tabGrp>`
          }
          tabLayers.push(`<layer n="${vi + 1}">${structure(writeTab, only).join("")}</layer>`)
        }

        // Елементи керування: ліги фраз, динаміка, вилки, акорди, ремарки, темп.
        for (const f of flat) {
          const ev = f.ev
          const id = eventId(f.path)
          const below = multi && vi % 2 === 1
          if ("n" in ev) {
            if (ev.sl === ")" || ev.sl === ")(") {
              const start = openSlurs.get(vkey)?.pop()
              if (start) built[start.m].control.push(`<slur${zid("sl", start.id)} staff="${vis(s)}" startid="#${start.id}" endid="#${id}"/>`)
            }
            if (ev.sl === "(" || ev.sl === ")(") {
              const list = openSlurs.get(vkey) ?? []
              list.push({ id, m: mi })
              openSlurs.set(vkey, list)
            }
            // Пунктирна фразувальна ліга (розспів лише в частині куплетів) — свій знак і свої пари.
            if (ev.slDash === ")" || ev.slDash === ")(") {
              const start = openDash.get(vkey)?.pop()
              if (start) built[start.m].control.push(`<slur${zid("sld", start.id)} staff="${vis(s)}" startid="#${start.id}" endid="#${id}" lform="dashed"/>`)
            }
            if (ev.slDash === "(" || ev.slDash === ")(") {
              const list = openDash.get(vkey) ?? []
              list.push({ id, m: mi })
              openDash.set(vkey, list)
            }
            // Буквений акорд малюється над ВЕРХНІМ нотоносцем системи, хоч би нота, до якої він прив'язаний, стояла
            // на нижньому: у друці акорди стоять над системою. Акорд над паузою сопрано (вступ приспіву після паузи)
            // чіпляється до ноти басів — і малювався посеред системи, над станом басів (860 акордів у 201 творі
            // зі сканера, 07.10).
            if (ev.h) b.control.push(`<harm${zid("harm", id)} staff="${vis(0) || vis(s)}" startid="#${id}" place="above">${esc(chordLabel(ev.h, doc.meta.chordNames ?? "B"))}</harm>`)
            // Цифровка (генерал-бас) — під нотою, числа згори вниз.
            // Знаки в цифровці — справжніми ♯ ♭ ♮ (а не «#6» текстом).
            if ("n" in ev && ev.fb?.trim())
              b.control.push(
                `<harm${zid("fb", id)} staff="${vis(s)}" startid="#${id}" place="below"><fb>${ev.fb
                  .trim()
                  .split(/\s+/)
                  .map((f) => `<f>${esc(f.replace(/^#|#$/g, "♯").replace(/^b(?=\d)|(?<=\d)b$/g, "♭").replace(/^n(?=\d)|(?<=\d)n$/g, "♮"))}</f>`)
                  .join("")}</fb></harm>`,
              )
            // Прикраси, дихання, цезура, арпеджіо, глісандо.
            for (const a of ev.art ?? []) {
              let tpl = ORNAMENT[a]
              // Трель зі знаком над нею (accidupper).
              if (a === "trill" && ev.trillAlter !== undefined && ACC_UPPER[String(ev.trillAlter)]) tpl = tpl.replace("/>", ` accidupper="${ACC_UPPER[String(ev.trillAlter)]}"/>`)
              if (tpl) b.control.push(tpl.replace("%s", String(vis(s))).replace("%i", id).replace(/^<(\w+)/, (_, tag: string) => `<${tag}${zid("art", id, a)}`))
            }
            if (ev.n.length > 1) {
              if (ev.art?.includes("arpeggioDown")) b.control.push(`<arpeg${zid("art", id, "arpeggioDown")} staff="${vis(s)}" plist="#${id}" order="down" arrow="true"/>`)
              else if (ev.art?.includes("arpeggio")) b.control.push(`<arpeg${zid("art", id, "arpeggio")} staff="${vis(s)}" plist="#${id}"/>`)
              else if (ev.art?.includes("nonArpeggio")) b.control.push(`<arpeg${zid("art", id, "nonArpeggio")} staff="${vis(s)}" plist="#${id}" order="nonarp"/>`)
            }
            for (const a of ev.art ?? []) if (JAZZ_TEXT[a]) b.control.push(`<dir${zid("art", id, a)} staff="${vis(s)}" startid="#${id}" place="above"><rend fontstyle="italic">${JAZZ_TEXT[a]}</rend></dir>`)
            // Аплікатура й номер струни (у кружечку) — над нотою.
            if ("n" in ev) {
              const fingers = (ev.fing ?? []).filter(Boolean)
              if (fingers.length) b.control.push(`<fing${zid("fing", id)} staff="${vis(s)}" startid="#${id}" place="above">${esc(fingers.join(" "))}</fing>`)
              const strings = (ev.strNo ?? []).filter((x): x is number => x != null && x >= 1 && x <= 20)
              // З табулатурою струну видно в ній — кружечки під нотами зайві; позиції з табулатури (струна в кожної
              // ноти) — теж: кружечок лише там, де струну позначено окремо.
              if (strings.length && !tabN[s] && !strFromTab.has(s)) b.control.push(`<dir staff="${vis(s)}" startid="#${id}" place="below">${strings.map((x) => String.fromCodePoint(0x2460 + x - 1)).join(" ")}</dir>`)
            }
            // Середня й ліва педалі.
            if (ev.sost) b.control.push(`<pedal${zid("sost", id)} staff="${vis(s)}" startid="#${id}" dir="${ev.sost === "d" ? "down" : "up"}" func="sostenuto"/>`)
            if (ev.uc) b.control.push(`<dir${zid("uc", id)} staff="${vis(s)}" startid="#${id}" place="below"><rend fontstyle="italic">${ev.uc === "d" ? "una corda" : "tre corde"}</rend></dir>`)
            // Фермата з видом: коротка й дуже коротка — кутаста, довга й дуже довга — квадратна.
            if (ev.art?.includes("fermata") && ev.fermataKind) {
              const shape = ev.fermataKind === "short" || ev.fermataKind === "vshort" ? "angular" : "square"
              b.control.push(`<fermata${zid("art", id, "fermata")} staff="${vis(s)}" startid="#${id}" shape="${shape}" place="above"/>`)
            }
            // l.v. — ліга в нікуди (Verovio малює коротку дугу від ноти).
            if (ev.lv) b.control.push(`<lv${zid("lv", id)} staff="${vis(s)}" startid="#${id}"/>`)
            const glEnd = ev.gl ? lines.gliss.get(id) : undefined
            if (glEnd) b.control.push(`<gliss${zid("gl", id)} staff="${vis(s)}" startid="#${id}" endid="#${glEnd}"/>`)
            const ott = lines.ottava.get(id)
            if (ott) {
              const dis = Math.abs(ott.ott) >= 2 ? 15 : 8
              b.control.push(`<octave${zid("ott", id)} staff="${vis(s)}" startid="#${id}" endid="#${ott.end}" dis="${dis}" dis.place="${ott.ott > 0 ? "above" : "below"}"/>`)
            }
            // Гітара (п. 70): легато лівою рукою (H/P), підтяжка, вібрато, приглушення долонею.
            const tabOf = (eid: string) => (positions?.has(tabKey(eid, 0)) ? tabNoteId(eid, 0) : null)
            const ho = ev.hopo ? lines.hopo.get(id) : undefined
            if (ho) {
              const letter = ho.up ? "H" : "P"
              const from = tabOf(id)
              const to = tabOf(ho.end)
              if (tabN[s] && from && to) {
                // Лише табулатура: над цифрами — штилі ритму, дуга перетнула б їх; досить букви.
                if (meiN[s]) b.control.push(`<slur${zid("gtr", id, "hopo")} staff="${tabN[s]}" startid="#${from}" endid="#${to}" curvedir="above"/>`)
                b.control.push(`<dir${zid("gtr", id, "hopo")} staff="${tabN[s]}" startid="#${from}" place="above">${guitarText(letter)}</dir>`)
              }
              if (meiN[s]) {
                // Ліга в нотах — якщо з цієї ноти вже не починається фразувальна.
                if (ev.sl !== "(" && ev.sl !== ")(") b.control.push(`<slur${zid("gtr", id, "hopo")} staff="${meiN[s]}" startid="#${id}" endid="#${ho.end}"/>`)
                if (!tabN[s]) b.control.push(`<dir${zid("gtr", id, "hopo")} staff="${meiN[s]}" startid="#${id}" place="above">${guitarText(letter)}</dir>`)
              }
            }
            if (ev.bend) {
              const at = tabN[s] ? tabOf(id) : null
              b.control.push(`<dir${zid("gtr", id, "bend")} staff="${at ? tabN[s] : vis(s)}" startid="#${at ?? id}" place="above">${guitarText(bendText(ev))}</dir>`)
            }
            // Вібрато — хвилястою лінією на всю ноту (знак «tr» замінено хвилькою).
            if (ev.art?.includes("vibrato")) {
              const at = meiN[s] ? id : tabOf(id)
              const end = endOf(mi, f)
              if (at) b.control.push(`<trill${zid("gtr", id, "vib")} staff="${vis(s)}" startid="#${at}" tstamp2="0m+${(end.beat - 0.05).toFixed(3)}" extender="true" glyph.auth="smufl" glyph.name="wiggleTrill" place="above"/>`)
            }
            const pm = pmRuns.get(id)
            if (pm) {
              // P.M. і пунктир до кінця останньої приглушеної ноти; з табулатурою — над нею (між нотоносцями).
              const at = tabN[s] ? tabOf(id) : id
              if (at) b.control.push(`<dir${zid("gtr", id, "pm")} staff="${tabN[s] || meiN[s]}" startid="#${at}" tstamp2="${pm.m - mi}m+${(pm.beat - 0.05).toFixed(3)}" extender="true" lform="dashed" place="above">${guitarText("P.M.")}</dir>`)
            }
          }
          // Буквений акорд над паузою. Пауза на весь такт стоїть посередині такту — акорд над нею пишемо з початку такту.
          if (!("n" in ev) && ev.h)
            b.control.push(`<harm${zid("harm", id)} staff="${vis(0) || vis(s)}" ${parseDur(ev.d)?.measure ? 'tstamp="1"' : `startid="#${id}"`} place="above">${esc(chordLabel(ev.h, doc.meta.chordNames ?? "B"))}</harm>`)
          if (ev.ped) b.control.push(`<pedal${zid("ped", id)} staff="${vis(s)}" startid="#${id}" dir="${ev.ped === "d" ? "down" : ev.ped === "u" ? "up" : "bounce"}"/>`)
          if (ev.dyn) b.control.push(`<dynam${zid("dyn", id)} staff="${vis(s)}" startid="#${id}" place="${between[s] ?? (multi ? (below ? "below" : "above") : sung[s] ? "above" : "below")}">${esc(ev.dyn)}</dynam>`)
          if (ev.txt) b.control.push(`<dir${zid("txt", id)} staff="${vis(s)}" startid="#${id}" place="${below ? "below" : "above"}"><rend fontstyle="italic">${esc(ev.txt)}</rend></dir>`)
          if (ev.tempo) b.control.push(tempoXml(vis(s), `startid="#${id}"`, ev.tempo, zid("tempo", id)))
          if (ev.hp && ev.hp !== "!") {
            const end = hairpins.get(id) ?? id
            // Вилка над однією подією (до кінця п'єси кінця немає): малюємо до кінця цієї ноти — з однаковим
            // початком і кінцем Verovio не малює нічого.
            const span = end === id ? `tstamp2="0m+${(endOf(mi, f).beat - 0.05).toFixed(3)}"` : `endid="#${end}"`
            b.control.push(`<hairpin${zid("hp", id)} staff="${vis(s)}" form="${ev.hp[0] === "<" ? "cres" : "dim"}" startid="#${id}" ${span} place="${between[s] ?? (sung[s] && !below ? "above" : "below")}"/>`)
          }
        }
        return `<layer n="${vi + 1}">${items.join("")}</layer>`
      })
      if (meiN[s]) staffXml.push(`<staff n="${meiN[s]}">${layers.join("")}</staff>`)
      if (tabN[s]) staffXml.push(`<staff n="${tabN[s]}">${tabLayers.join("")}</staff>`)
    }
    b.body = staffXml.join("")
    // Каподастр і нестандартний строй — над першим тактом.
    if (mi === 0)
      defs.forEach(({ st, program }, s) => {
        const h = st.tab && !st.tab.hidden ? tabHeader(st.tab, program) : ""
        if (h) b.control.push(`<dir staff="${vis(s)}" tstamp="1" place="above">${guitarText(h)}</dir>`)
      })
    if (measure.tempo) b.control.unshift(tempoXml(1, 'tstamp="1"', measure.tempo, zid("mtempo", `m${mi}`)))
    // Напис розділу — над долею, над якою він стоїть у друку (textAt), а не завжди над початком такту.
    // Напис наприкінці такту (над затактом приспіву) рівняємо правим краєм до своєї долі: інакше він виходить за
    // тактову риску й лягає на акорд наступного такту («ПрипевB♭m6»).
    if (measure.text) {
      const at = measure.textAt && measure.textAt > 1 ? measure.textAt : 1
      const beats = Math.max(1, ctx[mi].time.beats)
      b.control.push(`<dir${zid("mtext", `m${mi}`)} staff="1" tstamp="${at}" place="above"><rend fontweight="bold"${at - 1 >= beats * 0.6 ? ' halign="right"' : ""}>${esc(measure.text)}</rend></dir>`)
    }
    // Репетиційна позначка — у рамці.
    if (measure.reh) b.control.push(`<reh${zid("reh", `m${mi}`)} staff="1" tstamp="1" place="above"><rend rend="box">${esc(measure.reh)}</rend></reh>`)
    // Переходи й мітки (п. 67): сеньо й кода — на початку такту; Fine, «To Coda» й переходи — наприкінці
    // (Verovio 6.3: repeatMark — знаки SMuFL 𝄋 ⊕ і текст; значок у <dir> не малюється — тому окремо).
    const lastBeat = Math.max(1, mc.time.beats)
    if (measure.segno) b.control.push(`<repeatMark${zid("segno", `m${mi}`)} func="segno" staff="1" tstamp="1" place="above"/>`)
    if (measure.coda) b.control.push(`<repeatMark${zid("coda", `m${mi}`)} func="coda" staff="1" tstamp="1" place="above"/>`)
    if (measure.fine) b.control.push(`<repeatMark${zid("fine", `m${mi}`)} func="fine" staff="1" tstamp="${lastBeat}" place="above"/>`)
    if (measure.toCoda)
      b.control.push(`<dir${zid("toCoda", `m${mi}`)} staff="1" tstamp="${Math.max(1, lastBeat - 0.5)}" place="above">To Coda</dir><repeatMark${zid("toCoda", `m${mi}`)} func="coda" staff="1" tstamp="${lastBeat}" place="above"/>`)
    if (measure.jump)
      b.control.push(`<repeatMark${zid("jump", `m${mi}`)} func="${measure.jump.startsWith("D.C.") ? "daCapo" : "dalSegno"}" staff="1" tstamp="${lastBeat}" place="above">${esc(jumpText(measure.jump, measure.jumpRep))}</repeatMark>`)
  }

  // ── Складання: вольти обгортають свої такти ──
  const section: string[] = []
  let endingOpen: string | null = null
  doc.measures.forEach((measure, mi) => {
    const b = built[mi]
    const key = measure.ending?.length ? measure.ending.join(",") : null
    if (endingOpen && key !== endingOpen) {
      section.push("</ending>")
      endingOpen = null
    }
    section.push(...b.before)
    if (key && !endingOpen) {
      section.push(`<ending${zid("end", `m${mi}`)} n="${esc(key)}" label="${esc(measure.ending!.join(", "))}.">`)
      endingOpen = key
    }
    section.push(`<measure ${b.attrs.join(" ")}>${b.body}${b.control.join("")}</measure>`, ...b.after)
  })
  if (endingOpen) section.push("</ending>")

  // Ідентифікатор знака — останнім атрибутом: решта запису та сама, що й до нього (і для перевірок, що її читають).
  return (
    `<?xml version="1.0" encoding="UTF-8"?><mei xmlns="http://www.music-encoding.org/ns/mei" meiversion="5.0">${head}` +
    `<music><body><mdiv><score>${def.join("")}<section>${section.join("")}</section></score></mdiv></body></music></mei>`
  ).replace(/<([A-Za-z]+) (xml:id="Z[^"]*")([^>]*?)(\/?)>/g, "<$1$3 $2$4>")
}
