/**
 * Encore (.enc) → Nota.
 *
 * Encore (Passport, потім GVOX) — нотний редактор 1990-х і 2000-х: у ньому набрано
 * багато церковних партитур і акомпанементів. Файл двійковий: заголовок, таблиця
 * інструментів (TK00…), системи (LINE: які нотоносці, ключ і тональність на початку
 * рядка), такти (MEAS: розмір, темп, риски, вольти й потік елементів — ноти, паузи,
 * ліги, слова, динаміка, акорди), назви (TITL) і тексти над нотами (TEXT).
 *
 * Розуміємо формати 2.50, 3.05, 3.07 і 4.20 (його пишуть Encore 4.x і 5.x), Windows
 * (SCOW, порядок байтів від молодшого) і Mac (SCO5, від старшого), а також MusicTime
 * (MTIW/MTIM — той самий формат). Зашифровані файли старих версій (ZBOT) не читаємо:
 * їх треба відкрити й зберегти в Encore 5.
 *
 * Розкладку полів звірено з описом формату з відкритого імпортера Encore для MuseScore
 * (ENCORE_FORMAT.md, Manolo, GPL-3) і з програмами Enc2MusicXML та enc2ly; код тут
 * написано заново, запозичено лише опис полів.
 *
 * Головні правила формату, на яких тримається читання:
 * - у ноти записано позицію в такті (тік, 240 на чверть), вигляд тривалості (face value),
 *   крапки й тріоль; довжина ноти в Encore — до наступної події голосу, а «порожнеча»
 *   між подіями — пауза, якої у файлі може й не бути;
 * - висота — MIDI-номер (як записано, без транспозиції інструмента), а місце на нотоносці
 *   (ступенів від «до» в цьому ключі) каже, як ноту написано: фа-дієз чи соль-бемоль;
 * - фортепіано (кілька нотоносців одного інструмента) — один потік, нотоносець — у
 *   старших бітах байта нотоносця;
 * - слова: куплет N — голос N−1 того самого нотоносця, склад прив'язано до стовпця
 *   ноти (x), а не до тіку.
 */

import { drumPos } from "./drums"
import { type Frac, frac, add, sub, mul, cmp, ZERO, durValue, durOfValue, formatDur, formatPitch, parseDur, splitValue, STEPS, STEP_SEMITONES, type Dur, type Pitch } from "./music"
import type { Articulation, Barline, Clef, Jump, NotaDoc, NotaEvent, NotaMeasure, NotaPart, NoteEvent, RestEvent, StaffDef, StaffMeasure, TabDef, Tempo, TupletEvent } from "./types"
import { NOTA_VERSION } from "./types"

// ── Байти ────────────────────────────────────────────────────────────────────

class Bytes {
  constructor(
    readonly b: Uint8Array,
    readonly be: boolean,
  ) {}
  get length() {
    return this.b.length
  }
  u8(o: number): number {
    return o >= 0 && o < this.b.length ? this.b[o] : 0
  }
  i8(o: number): number {
    const v = this.u8(o)
    return v > 127 ? v - 256 : v
  }
  u16(o: number): number {
    return this.be ? (this.u8(o) << 8) | this.u8(o + 1) : this.u8(o) | (this.u8(o + 1) << 8)
  }
  i16(o: number): number {
    const v = this.u16(o)
    return v > 32767 ? v - 65536 : v
  }
  u32(o: number): number {
    return this.be ? this.u16(o) * 65536 + this.u16(o + 2) : this.u16(o) + this.u16(o + 2) * 65536
  }
  u32le(o: number): number {
    return (this.u8(o) | (this.u8(o + 1) << 8) | (this.u8(o + 2) << 16)) + this.u8(o + 3) * 16777216
  }
  /** Однобайтове поле, яке Encore пише словом: у Mac-файлі значущий — другий байт (ENCORE_FORMAT 6.8). */
  w8(o: number): number {
    return this.u16(o) & 0xff
  }
  tag(o: number): string {
    return String.fromCharCode(this.u8(o), this.u8(o + 1), this.u8(o + 2), this.u8(o + 3))
  }
}

// ── Текст ────────────────────────────────────────────────────────────────────

/** Сирий текст поля: декодуємо наприкінці, коли знаємо кодування всього файлу. */
type RawText = { bytes: Uint8Array; utf16: boolean }

const isTextByte = (b: number) => (b >= 0x20 && b <= 0x7e) || b >= 0xa0 || b === 0x04 || b === 0x0a || b === 0x0d

/**
 * Текст поля від `o` до нуля (чи до `end`). UTF-16 LE — якщо за першим байтом стоїть нуль (латиниця) чи 0x04
 * (кирилиця U+04xx: ENCORE_FORMAT 7.8 описує лише латиницю, а наші файли — кириличні).
 */
function rawText(r: Bytes, o: number, end: number, forceUtf16?: boolean): RawText {
  const b0 = r.u8(o)
  const b1 = r.u8(o + 1)
  // Один знак із нулем по сусідству («1\0») — це ще не UTF-16: потрібен і другий знак того самого виду (чи кінець рядка).
  const b2 = o + 2 < end ? r.u8(o + 2) : 0
  const b3 = o + 3 < end ? r.u8(o + 3) : 0
  const hiOk = (hi: number) => (b3 === hi && isTextByte(b2)) || (b2 === 0 && b3 === 0)
  // 0x04 за знаком — це ще й розрив рядка однобайтового тексту («1\x04»): кирилиця UTF-16 — лише коли й наступний
  // знак з 0x04.
  const utf16 = forceUtf16 ?? ((b1 === 0 && isTextByte(b0) && hiOk(0)) || (b1 === 0x04 && b0 <= 0x5f && b3 === 0x04 && isTextByte(b2)))
  let e = o
  if (utf16) {
    while (e + 1 < end && (r.u8(e) || r.u8(e + 1))) e += 2
  } else {
    while (e < end && r.u8(e)) e++
  }
  return { bytes: r.b.subarray(o, Math.min(e, end)), utf16 }
}

/** Однобайтове кодування файлу: кирилиця (Windows-1251 / Mac Cyrillic) чи західне. */
function guessAnsi(texts: RawText[], mac: boolean): string {
  let cyr = 0
  let lat = 0
  const isLatin = (b: number | undefined) => b !== undefined && ((b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a))
  const hi = (b: number | undefined) => b !== undefined && (mac ? b >= 0x80 : b >= 0xc0)
  for (const t of texts) {
    if (t.utf16) continue
    const bytes = t.bytes
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]
      if (!hi(b)) continue
      if (hi(bytes[i + 1]) || hi(bytes[i - 1])) cyr++
      else if (isLatin(bytes[i - 1]) || isLatin(bytes[i + 1])) lat++
    }
  }
  const west = lat > cyr * 2
  return mac ? (west ? "macintosh" : "x-mac-cyrillic") : west ? "windows-1252" : "windows-1251"
}

function decodeRaw(t: RawText, ansi: string): string {
  let s: string
  if (t.utf16) s = new TextDecoder("utf-16le").decode(t.bytes)
  else {
    try {
      s = new TextDecoder(ansi).decode(t.bytes)
    } catch {
      s = new TextDecoder("latin1").decode(t.bytes)
    }
  }
  // 0x04 — розрив рядка Encore.
  return s.replace(/\u0004/g, "\n").replace(/\r\n?/g, "\n")
}

// ── Проміжна модель ──────────────────────────────────────────────────────────

type Gen = 250 | 305 | 307 | 420

type ENote = {
  tick: number
  voice: number
  staff: number
  face: number
  head: number
  grace1: number
  grace2: number
  x: number
  pos: number
  tup: number
  dots: number
  midi: number
  pdur: number
  acc: number
  arts: number[]
  order: number
}

type ERest = { tick: number; voice: number; staff: number; face: number; x: number; tup: number; dots: number; multi: number; dur?: number; order: number }

type EOrn = { tick: number; voice: number; staff: number; sub: number; x: number; y: number; fwd: number; endX: number; dir: number; beat: number; bpm: number; textIdx: number; order: number }

type ELyric = { tick: number; verse: number; staff: number; anchor: number; text: RawText; order: number }

type EChord = { tick: number; staff: number; quality: number; flags: number; x: number; root: number; bass: number; text?: RawText }

type ETie = { tick: number; voice: number; staff: number; pos: number; real: boolean }

type ETab = { tick: number; voice: number; staff: number; string: number; fret: number; midi: number }

type EMeasure = {
  bpm: number
  glyph: number
  beatTicks: number
  total: number
  num: number
  den: number
  startBar: number
  endBar: number
  volta: number
  mark: number
  /** Ширина початку рядка (ключ, знаки, розмір) у такті: x прикрас рахують від лівої риски, x нот — після цього. */
  hw: number
  /** Розмір цього такту не малюється (біт 0x02 байта +0x0E): короткий останній такт без нового розміру. */
  timeHidden: boolean
  notes: ENote[]
  rests: ERest[]
  orns: EOrn[]
  lyrics: ELyric[]
  chords: EChord[]
  ties: ETie[]
  tabs: ETab[]
  clefs: { tick: number; staff: number; clef: number; order: number }[]
  keys: { tick: number; staff: number; key: number }[]
}

type EStaffEntry = { clef: number; key: number; visible: boolean; type: number; packed: number }
type ESystem = { first: number; count: number; staves: EStaffEntry[] }
type EInstrument = { name: RawText | null; program?: number; channel?: number; key: number; tuning: number[] }

type EncoreFile = {
  gen: Gen
  be: boolean
  instruments: EInstrument[]
  systems: ESystem[]
  pages: { first: number; count: number }[]
  measures: EMeasure[]
  titles: RawText[][]
  texts: RawText[]
}

// ── Розбір файлу ─────────────────────────────────────────────────────────────

const LE_MAGIC = new Set(["SCOW", "SCOR", "MTIW"])
const BE_MAGIC = new Set(["SCO5", "MTIM"])

/** Чи схожі байти на файл Encore (для openFile без розширення): підпис і двійковий заголовок за ним
 * (нульовий байт у перших 48 — є в усіх 488 перевірених файлах), щоб текст на «SCOR…» не прийняти за Encore. */
export function isEncore(bytes: Uint8Array): boolean {
  const m = String.fromCharCode(...Array.from(bytes.subarray(0, 4)))
  return (LE_MAGIC.has(m) || BE_MAGIC.has(m) || m === "SCOS" || /^ZBO[T6P]$/.test(m)) && bytes.subarray(4, 0x30).includes(0)
}

function parseFile(data: Uint8Array): EncoreFile {
  const magic = String.fromCharCode(...Array.from(data.subarray(0, 4)))
  if (/^ZBO[T6P]$/.test(magic) || magic === "SCOS")
    throw new Error("Файл Encore зашифровано (старі версії Encore): відкрийте його в Encore 5 і збережіть ще раз — тоді Nota його прочитає")
  if (!LE_MAGIC.has(magic) && !BE_MAGIC.has(magic)) throw new Error("Це не файл Encore (.enc)")
  const be = BE_MAGIC.has(magic)
  const r = new Bytes(data, be)
  const fmt = r.u16(0x28)
  const vb = be ? 0 : r.u8(4)
  let gen: Gen
  if (fmt === 0x250 || fmt === 0x262) gen = 250
  else if (fmt === 0x305) gen = 305
  else if (fmt === 0x307) gen = 307
  else if (fmt >= 0x400 && fmt < 0x600) gen = 420
  else gen = vb === 0xa6 ? 250 : 420
  const hdrEnd = gen === 250 ? 0xa6 : 0xc2
  const measHdr = gen === 250 ? 26 : 54
  const nInstr = r.i8(0x32)
  const staves = r.i8(0x33)
  const shown = r.i16(0x34)

  // Блоки: позначка з 4 літер і розмір. Шукаємо за позначками, порядку не довіряємо (ENCORE_FORMAT 2.1).
  const bin = latin1(data)
  const known = /PAGE|LINE|MEAS|PREC|WINI|TITL|TEXT|FONT|COLR|DRUM|PRIV/g
  known.lastIndex = hdrEnd
  const firstHit = known.exec(bin)
  const firstBlock = firstHit ? firstHit.index : data.length

  const instruments = readInstruments(r, bin, gen, hdrEnd, firstBlock, Math.max(nInstr, 0))

  const systems: ESystem[] = []
  const pages: { first: number; count: number }[] = []
  const measures: EMeasure[] = []
  const titles: RawText[][] = []
  const texts: RawText[] = []
  let textBlocks = 0
  let p = firstBlock
  while (p + 8 <= data.length) {
    const tag = r.tag(p)
    if (!/^[A-Z][A-Z0-9]{3}$/.test(tag)) {
      // Невідомі байти між блоками — до наступної відомої позначки.
      known.lastIndex = p + 1
      const hit = known.exec(bin)
      if (!hit) break
      p = hit.index
      continue
    }
    const size = r.u32(p + 4)
    const c = p + 8
    let next = c + size
    if (tag === "MEAS") {
      next += measHdr
      measures.push(readMeasure(r, gen, c, measHdr, Math.min(next, data.length), measures.length))
    } else if (tag === "LINE") systems.push(readSystem(r, gen, c, size, staves))
    else if (tag === "PAGE") pages.push({ first: r.u16(c), count: r.u16(c + 2) })
    else if (tag === "TITL") titles.push(readTitles(r, c, size))
    else if (tag === "TEXT") {
      if (textBlocks++ === 0) texts.push(...readTexts(r, gen, c, size))
    }
    if (size > data.length || next <= p || next > data.length) {
      known.lastIndex = p + 4
      const hit = known.exec(bin)
      if (!hit) break
      p = hit.index
      continue
    }
    p = next
  }
  // Лише перші «показані» такти справжні: далі — залишки давніх правок (ENCORE_FORMAT 2.2).
  if (shown > 0 && shown < measures.length) measures.length = shown
  return { gen, be, instruments, systems, pages, measures, titles, texts }
}

function latin1(data: Uint8Array): string {
  let s = ""
  for (let i = 0; i < data.length; i += 8192) s += String.fromCharCode(...Array.from(data.subarray(i, i + 8192)))
  return s
}

/** Таблиця інструментів (ENCORE_FORMAT 5.1): записи сталої довжини від кінця заголовка. */
function readInstruments(r: Bytes, bin: string, gen: Gen, base: number, firstBlock: number, count: number): EInstrument[] {
  const tags: { at: number; n: number }[] = []
  const re = /TK(\d\d)/g
  re.lastIndex = base
  for (let m = re.exec(bin); m && m.index < firstBlock; m = re.exec(bin)) tags.push({ at: m.index, n: Number(m[1]) })
  let stride = 0
  for (let i = 1; i < tags.length && !stride; i++) {
    const dn = tags[i].n - tags[i - 1].n
    if (dn > 0 && (tags[i].at - tags[i - 1].at) % dn === 0) stride = (tags[i].at - tags[i - 1].at) / dn
  }
  if (!stride) {
    const t = tags.find((x) => x.n > 0 && x.at > base && (x.at - base) % x.n === 0)
    if (t) stride = (t.at - base) / t.n
  }
  if (!stride && count > 0) stride = Math.floor((firstBlock - base) / count)
  if (!count) count = tags.length || (stride ? Math.floor((firstBlock - base) / stride) : 0)
  if (!stride || stride < 16) return []
  const out: EInstrument[] = []
  // Де таблиці каналів і програм у записі: та сама відстань для всіх записів файлу.
  let tableAt: number | null = null
  for (let n = 0; n < count && tableAt === null; n++) tableAt = findPrograms(r, gen, base + n * stride, stride, true)
  for (let n = 0; n < count; n++) {
    const e = base + n * stride
    if (e + 8 >= r.length) break
    const name = rawText(r, e + 8, Math.min(e + stride, e + 8 + 64))
    const inst: EInstrument = { name: name.bytes.length ? name : null, key: 0, tuning: [] }
    const q = gen === 250 ? e + 8 + 52 : (findPrograms(r, gen, e, stride, true) ?? findPrograms(r, gen, e, stride, false) ?? (tableAt !== null ? e + tableAt : null))
    if (q !== null) {
      if (gen === 250) {
        inst.program = r.u8(q) || undefined
        inst.key = r.i8(e + 8 + 42)
      } else {
        const prog = r.u8(q)
        if (prog >= 1 && prog <= 128) inst.program = prog
        if (r.u8(q - 8) < 16) inst.channel = r.u8(q - 8)
        inst.key = r.i8(q - 23)
        if (Math.abs(inst.key) > 36) inst.key = 0
      }
      if (q < e) inst.key = 0
    }
    if (gen !== 250 && stride < 2000) {
      // Строй табулатури — останні 8 байтів запису (ENCORE_FORMAT 5.3).
      const tun: number[] = []
      for (let i = 0; i < 8; i++) {
        const v = r.u8(e + stride - 8 + i)
        if (v === 0x7f || v === 0x58 || v === 0 || v > 0x7f) break
        tun.push(v)
      }
      if (tun.length >= 4 && tun.every((v, i) => i === 0 || v > tun[i - 1])) inst.tuning = tun
    }
    out.push(inst)
  }
  if (tableAt === null) return out
  return out
}

/**
 * Початок таблиці програм у записі інструмента: перед нею 8 байтів каналів (< 16), у ній 8 номерів програми (1–128).
 * Повертає абсолютну позицію (або відстань від початку запису, якщо relative=…, див. виклик).
 */
function findPrograms(r: Bytes, gen: Gen, e: number, stride: number, strict: boolean): number | null {
  const cands: number[] = []
  if (stride >= 2000) cands.push(e + 2084)
  cands.push(e + stride - 46, e + stride - 44, e + 8 + 60)
  const isChannels = (q: number) => {
    for (let i = 1; i <= 8; i++) if (r.u8(q - i) >= 16) return false
    return true
  }
  const ok = (q: number) => {
    if (q - 8 < e || q + 8 > e + stride || !isChannels(q)) return false
    const prog = r.u8(q)
    if (strict) return prog >= 1 && prog <= 128 && prog !== r.u8(q - 1)
    // Слабший доказ: та сама програма на всі вісім голосів.
    for (let i = 1; i < 8; i++) if (r.u8(q + i) !== prog) return false
    return prog >= 1 && prog <= 128
  }
  for (const q of cands) if (ok(q)) return q
  return null
}

function readSystem(r: Bytes, gen: Gen, c: number, size: number, stavesPerSystem: number): ESystem {
  const sys: ESystem = { first: r.u16(c + 10), count: r.u8(c + 12), staves: [] }
  if (gen === 250) {
    // Записи по 22 байти з позначкою 0x0E 0xFC; розмір, ключ, тональність і номер нотоносця — перед нею.
    for (let q = c + 4; q + 1 < c + size; q++) {
      if (r.u8(q) !== 0x0e || r.u8(q + 1) !== 0xfc) continue
      sys.staves.push({ clef: r.u8(q - 3), key: r.u8(q - 2), visible: true, type: 0, packed: r.u8(q - 1) })
    }
    return sys
  }
  // Записи нотоносців по 30 байтів; поля — від +13 запису, записи — від +13 вмісту (звірено на зразку).
  for (let k = 0; ; k++) {
    if (stavesPerSystem > 0 && k >= stavesPerSystem) break
    const e = c + 13 + 30 * k
    if (e + 22 > c + size) break
    sys.staves.push({ clef: r.u8(e + 14), key: r.u8(e + 15), visible: r.u8(e + 19) !== 0, type: r.u8(e + 20), packed: r.u8(e + 21) })
  }
  return sys
}

/** Заголовок такту (ENCORE_FORMAT 5.4) і потік елементів (розділ 6). */
function readMeasure(r: Bytes, gen: Gen, c: number, measHdr: number, end: number, index: number): EMeasure {
  const m: EMeasure = {
    bpm: r.u16(c),
    glyph: r.u8(c + 2),
    beatTicks: r.u16(c + 4),
    total: r.u16(c + 6),
    num: r.u8(c + 8),
    den: r.u8(c + 9),
    startBar: gen === 250 ? 0 : r.u8(c + 0x0c),
    endBar: gen === 250 ? 0 : r.u8(c + 0x0d),
    volta: gen === 250 ? 0 : r.u8(c + 0x0f),
    mark: gen === 250 ? 0 : r.u32(c + 0x1a) & 0xff,
    hw: gen === 250 ? 0 : r.u8(c + 0x0b),
    timeHidden: gen !== 250 && (r.u8(c + 0x0e) & 0x03) === 0x02,
    notes: [],
    rests: [],
    orns: [],
    lyrics: [],
    chords: [],
    ties: [],
    tabs: [],
    clefs: [],
    keys: [],
  }
  void index
  // Поля від +8 у 3.05 — на два байти раніше, ніж у 3.07 і новіших (ENCORE_FORMAT 1.4, 6.3, 6.8).
  const sh = gen === 305 ? -2 : 0
  let p = c + measHdr
  let order = 0
  while (p + 4 <= end) {
    const tickRaw = r.u16(p)
    if (tickRaw === 0xffff) break
    const tb = r.u8(p + 2)
    const type = tb >> 4
    const voice = tb & 15
    const size = r.u8(p + 3)
    if (!size) break
    const stride = gen === 250 ? size * 2 : size
    if (p + stride > end + 2) break
    // Тік ≥ 0x8000 — нота трохи раніше за риску: на першу долю.
    const tick = tickRaw >= 0x8000 ? 0 : tickRaw
    const staff = r.u8(p + 4)
    order++
    if (type === 9) {
      const n = readNote(r, gen, p, size, sh)
      if (n) m.notes.push({ ...n, tick, voice, staff, order })
    } else if (type === 8) {
      if (voice & 8) {
        if (gen !== 250) m.tabs.push({ tick, voice: voice & 7, staff, string: r.u8(p + 12 + sh), fret: r.u8(p + 13 + sh), midi: r.u8(p + 15 + sh) })
      } else if (gen === 250) {
        const dur = r.u16(p + 12)
        m.rests.push({ tick, voice, staff, face: r.u8(p + 5) & 15, x: 0, tup: 0, dots: 0, multi: 0, dur, order })
      } else {
        m.rests.push({
          tick,
          voice,
          staff,
          face: r.u8(p + 5) & 15,
          x: r.i16(p + 10 + sh),
          tup: r.u8(p + 13 + sh),
          dots: r.u8(p + 14 + sh) & 3,
          multi: size > 15 + sh ? r.u8(p + 15 + sh) : 0,
          order,
        })
      }
    } else if (type === 5) m.orns.push(readOrnament(r, gen, p, size, sh, tick, voice, staff, order))
    else if (type === 6) {
      const anchor = gen === 250 ? 0 : r.u8(p + 10)
      const at = gen === 250 ? p + 6 : gen === 420 ? p + 0x14 : p + 0x12
      m.lyrics.push({ tick, verse: voice, staff, anchor, text: rawText(r, at, p + stride), order })
    } else if (type === 7 && gen !== 250) {
      const flags = r.u8(p + 6)
      m.chords.push({
        tick,
        staff,
        quality: r.u8(p + 5),
        flags,
        x: r.u8(p + 10 + sh),
        root: r.u8(p + 12 + sh),
        bass: r.u8(p + 13 + sh),
        text: flags & 1 ? rawText(r, p + 14 + sh, p + size) : undefined,
      })
    } else if (type === 3) {
      if (gen === 250) m.ties.push({ tick, voice, staff, pos: r.i8(p + 9), real: (r.u8(p + 5) & 0x80) !== 0 })
      else {
        const s = size <= 16 ? -2 : 0
        const x0 = r.u16(p + 10 + s)
        const x1 = r.u16(p + 12 + s)
        m.ties.push({ tick, voice, staff, pos: r.i8(p + 14 + s), real: x0 < x1 || (r.u8(p + 6) & 0x80) !== 0 })
      }
    } else if (type === 1) m.clefs.push({ tick, staff, clef: r.u8(p + 5), order })
    else if (type === 2) m.keys.push({ tick, staff, key: r.u8(p + 5) })
    p += stride
  }
  return m
}

function readNote(r: Bytes, gen: Gen, p: number, size: number, sh: number): Omit<ENote, "tick" | "voice" | "staff" | "order"> | null {
  const fv = r.u8(p + 5)
  if (gen === 250) {
    const face = fv & 15
    const pdur = r.u16(p + 12)
    // Крапок у 2.50 немає окремим полем: видно з тривалості звучання.
    const ft = faceTicks(face)
    const dots = ft && pdur === Math.round(ft * 1.75) ? 2 : ft && pdur === Math.round(ft * 1.5) ? 1 : 0
    return { face, head: fv >> 4, grace1: r.u8(p + 6), grace2: 0, x: 0, pos: r.i8(p + 9), tup: r.u8(p + 7), dots, midi: r.u8(p + 11), pdur, acc: 0, arts: [] }
  }
  const base = gen === 305 ? 22 : 24
  const arts: number[] = []
  if (size >= base + 2 && r.u8(p + base)) arts.push(r.u8(p + base))
  if (size >= base + 4 && r.u8(p + base + 2)) arts.push(r.u8(p + base + 2))
  return {
    face: fv & 15,
    head: fv >> 4,
    grace1: r.u8(p + 6),
    grace2: r.u8(p + 7),
    x: r.i16(p + 10 + sh),
    pos: r.i8(p + 12 + sh),
    tup: r.u8(p + 13 + sh),
    dots: r.u8(p + 14 + sh) & 3,
    midi: r.u8(p + 15 + sh),
    pdur: r.u16(p + 16 + sh),
    acc: r.u8(p + 21 + sh),
    arts,
  }
}

function readOrnament(r: Bytes, gen: Gen, p: number, size: number, sh: number, tick: number, voice: number, staff: number, order: number): EOrn {
  if (gen === 250) {
    return { tick, voice, staff, sub: r.u8(p + 5), x: r.u8(p + 8), y: r.i8(p + 9), fwd: r.u8(p + 14), endX: 0, dir: 0, beat: 0, bpm: 0, textIdx: r.u8(p + 28), order }
  }
  const beatRaw = r.w8(p + 28 + sh)
  let beat = beatRaw
  let bpm = r.u16(p + 30 + sh)
  // Давні файли (0xC2) пишуть темп прямо в +28 (ENCORE_FORMAT 6.8).
  if ((beatRaw & 0x7f) > 6) {
    bpm = beatRaw
    beat = 0
  }
  const textIdx = size >= 33 + sh ? r.w8(p + 32 + sh) : r.w8(p + 30 + sh)
  return {
    tick,
    voice,
    staff,
    sub: r.u8(p + 5),
    x: r.i16(p + 10 + sh),
    y: r.i16(p + 12 + sh),
    fwd: r.w8(p + 18 + sh),
    endX: r.be ? r.w8(p + 20 + sh) : r.i16(p + 20 + sh),
    dir: r.w8(p + 26 + sh),
    beat,
    bpm,
    textIdx,
    order,
  }
}

/** Назви (ENCORE_FORMAT 5.6): 20 рядків — назва, 2 підзаголовки, 3 вказівки, 4 автори, 2 верхні й 2 нижні колонтитули, 6 рядків прав. */
function readTitles(r: Bytes, c: number, size: number): RawText[] {
  const utf16 = size >= 10000
  const out: RawText[] = []
  let p = c + 2
  for (let i = 0; i < 20; i++) {
    const len = utf16 ? 1026 : i >= 14 ? 130 : 66
    out.push(rawText(r, p + 30, p + 30 + len, utf16))
    p += 30 + len
  }
  return out
}

/** Тексти над нотами (ENCORE_FORMAT 5.5). */
function readTexts(r: Bytes, gen: Gen, c: number, size: number): RawText[] {
  const count = r.u16(c + 2)
  const out: RawText[] = []
  let p = c + 8
  for (let i = 0; i < count && p + 2 <= c + size; i++) {
    const len = r.u16(p)
    const q = p + 2
    const end = Math.min(q + len, c + size)
    let at = q
    if (gen !== 250) {
      const tc = r.u16(q)
      const dc = r.u16(q + 2)
      at = q + 4 + tc * 4 + dc * 6
      if (!tc || !dc || at >= end) at = q + 14
    }
    out.push(rawText(r, at, end))
    p = q + len
  }
  return out
}

// ── Тривалості й висоти ──────────────────────────────────────────────────────

const WHOLE = 960

function faceTicks(face: number): number {
  return face >= 1 && face <= 8 ? WHOLE >> (face - 1) : 0
}

/** Вигляд тривалості: 1 — ціла … 8 — 128-ма (у Nota найдрібніша — 64-та). */
function faceDur(face: number, dots: number): Dur {
  const base = face >= 1 && face <= 7 ? 2 ** (face - 1) : face === 8 ? 64 : 4
  return { base, dots }
}

const CLEFS: Clef[] = ["G", "F", "C3", "C4", "G8va", "G8", "F8", "perc", "G"]

/** Діатонічний номер (октава·7 + ступінь) місця 0 нотоносця в кожному ключі: у скрипковому це до першої октави. */
const CLEF_BASE = [28, 16, 22, 20, 35, 21, 9, 28, 28]

/** Висота з MIDI й місця на нотоносці: місце каже, яку ноту написано (фа-дієз чи соль-бемоль). */
function spell(midi: number, pos: number, clef: number, key: number): Pitch {
  for (const base of [CLEF_BASE[clef] ?? 28, 28]) {
    const step = (((base + pos) % 7) + 7) % 7
    let best: Pitch | null = null
    for (let oct = Math.floor(midi / 12) - 3; oct <= Math.floor(midi / 12) + 1; oct++) {
      const alter = midi - (12 * (oct + 1) + STEP_SEMITONES[step])
      if (Math.abs(alter) <= 2 && (!best || Math.abs(alter) < Math.abs(best.alter))) best = { step, alter, octave: oct }
    }
    if (best) return best
  }
  return spellByKey(midi, key)
}

const SHARP_NAMES = [
  [0, 0],
  [0, 1],
  [1, 0],
  [1, 1],
  [2, 0],
  [3, 0],
  [3, 1],
  [4, 0],
  [4, 1],
  [5, 0],
  [5, 1],
  [6, 0],
]
const FLAT_NAMES = [
  [0, 0],
  [1, -1],
  [1, 0],
  [2, -1],
  [2, 0],
  [3, 0],
  [4, -1],
  [4, 0],
  [5, -1],
  [5, 0],
  [6, -1],
  [6, 0],
]

function spellByKey(midi: number, key: number): Pitch {
  const [step, alter] = (key < 0 ? FLAT_NAMES : SHARP_NAMES)[((midi % 12) + 12) % 12]
  return { step, alter, octave: Math.floor((midi - alter) / 12) - 1 }
}

/** Ключові знаки: 0 — до мажор, 1–7 — бемолі, 8–14 — дієзи (ENCORE_FORMAT 7.5). */
function keyFifths(code: number): number {
  return code >= 1 && code <= 7 ? -code : code >= 8 && code <= 14 ? code - 7 : 0
}

// ── Знаки ────────────────────────────────────────────────────────────────────

/** Байти артикуляції ноти (ENCORE_FORMAT 7.6) → знаки Nota. */
function noteArts(code: number): { art?: Articulation[]; trem?: number; fing?: string } {
  switch (code) {
    case 0x03:
    case 0x43:
      return { trem: 3 }
    case 0x41:
      return { trem: 1 }
    case 0x42:
      return { trem: 2 }
    case 0x04:
    case 0x05:
    case 0x06:
    case 0x07:
      return { art: ["trill"] }
    case 0x08:
      return { art: ["turn"] }
    case 0x0a:
      return { art: ["prall"] }
    case 0x0b:
      return { art: ["mordent"] }
    case 0x0c:
      return { art: ["prallprall"] }
    case 0x12:
      return { art: ["accent"] }
    case 0x13:
    case 0x1a:
      return { art: ["marcato"] }
    case 0x14:
    case 0x15:
      return { art: ["marcato", "staccato"] }
    case 0x16:
      return { art: ["accent", "staccatissimo"] }
    case 0x17:
      return { art: ["accent", "staccato"] }
    case 0x18:
      return { art: ["upBow"] }
    case 0x19:
      return { art: ["downBow"] }
    case 0x1b:
      return { art: ["stopped"] }
    case 0x1c:
      return { art: ["tenuto"] }
    case 0x1d:
      return { art: ["staccato"] }
    case 0x1e:
    case 0x1f:
      return { art: ["harmonic"] }
    case 0x20:
    case 0x21:
      return { art: ["fermata"] }
    case 0x22:
    case 0x23:
      return { art: ["tenuto", "accent"] }
    case 0x24:
    case 0x25:
      return { art: ["portato"] }
    case 0x26:
    case 0x27:
      return { art: ["marcato", "tenuto"] }
    case 0x28:
    case 0x29:
      return { art: ["staccatissimo"] }
    case 0x2a:
    case 0x2b:
      return { art: ["marcato", "staccatissimo"] }
    case 0x2c:
    case 0x2d:
      return { art: ["tenuto", "staccatissimo"] }
    case 0x2e:
      return { art: ["iturn"] }
    case 0x2f:
      return { art: ["mordentLong"] }
    case 0x46:
      return { art: ["open"] }
  }
  if (code >= 0x0d && code <= 0x11) return { fing: String(code - 0x0c) }
  return {}
}

/** Підтипи «прикрас», що стоять на ноті (ENCORE_FORMAT 8.2), → знаки Nota. */
function ornamentArts(sub: number, gen: Gen): { art?: Articulation[]; trem?: number; fing?: string } | null {
  if (gen === 305 || gen === 250) {
    if (sub === 0xc4) return { art: ["accent"] }
    if (sub === 0xce) return { art: ["tenuto"] }
    if (sub === 0xcf) return { art: ["staccato"] }
    if (sub === 0xd2 || sub === 0xd3) return { art: ["fermata"] }
  }
  switch (sub) {
    case 0xbe:
      return { art: ["accent"] }
    case 0xbf:
    case 0xc6:
      return { art: ["marcato"] }
    case 0xc0:
      return { art: ["marcato", "staccato"] }
    case 0xc4:
      return { art: ["upBow"] }
    case 0xc5:
      return { art: ["downBow"] }
    case 0xc8:
      return { art: ["tenuto"] }
    case 0xc9:
      return { art: ["staccato"] }
    case 0xcc:
    case 0xcd:
      return { art: ["fermata"] }
    case 0xa7:
      return { art: ["caesura"] }
    case 0xa8:
      return { art: ["breath"] }
    case 0xb0:
    case 0x36:
    case 0x35:
      return { art: ["trill"] }
    case 0xb6:
      return { art: ["prall"] }
    case 0x22:
      return { art: ["arpeggio"] }
    case 0xaf:
    case 0xef:
      return { trem: 3 }
    case 0xe6:
    case 0xe7:
      return { trem: 1 }
    case 0xee:
      return { trem: 2 }
    case 0xe9:
    case 0xea:
      return { trem: 4 }
  }
  if (sub >= 0xb9 && sub <= 0xbd) return { fing: String(sub - 0xb8) }
  return null
}

const DYNAMICS: Record<number, string> = {
  0x80: "ppp",
  0x81: "pp",
  0x82: "p",
  0x83: "mp",
  0x84: "mf",
  0x85: "f",
  0x86: "ff",
  0x87: "fff",
  0x88: "sfz",
  0x89: "sffz",
  0x8a: "fp",
  0xaa: "fz",
  0xab: "sf",
}

const BARS: Record<number, Barline> = { 3: "double", 5: "final", 6: "double", 8: "dotted" }

const MARKS: Record<number, { jump?: Jump; toCoda?: true; fine?: true; segno?: true; coda?: true }> = {
  0x80: { jump: "D.C. al Coda" },
  0x81: { jump: "D.S. al Coda" },
  0x82: { jump: "D.C. al Fine" },
  0x83: { jump: "D.S. al Fine" },
  0x84: { jump: "D.S." },
  0x85: { toCoda: true },
  0x86: { fine: true },
  0x87: { jump: "D.C." },
  0x88: { segno: true },
  0x89: { coda: true },
}

/** Якості акордів у порядку палітри Encore (ENCORE_FORMAT 8.3). */
const CHORD_SUFFIX = [
  "", "m", "+", "dim", "dim7", "5", "6", "6/9", "add2", "add9", "omit3", "omit5", "maj7", "maj7b5", "maj7(6/9)", "maj7#5",
  "maj7#11", "maj9", "maj9b5", "maj9#5", "maj9#11", "maj13", "maj13b5", "maj13#11", "7", "7b5", "7b9", "7#9", "7#11", "7b5b9", "7b5#9", "7b9#9",
  "9", "9b5", "9#11", "11", "13", "13b5", "13b9", "13#9", "13#11", "+7", "+7b9", "+7#9", "+9", "sus2", "sus2sus4", "sus4",
  "7sus4", "9sus4", "13sus4", "madd2", "madd9", "m6", "m6/9", "m7", "m(maj7)", "m7b5", "m7add4", "m7add11", "m9", "m9(maj7)", "m11", "m13",
]

function chordRoot(code: number): string {
  const step = code & 15
  if (step > 6) return ""
  const acc = code >> 4
  return STEPS[step] + (acc === 1 ? "#" : acc === 2 ? "b" : "")
}

const TEMPO_WORD =
  /^(a tempo|tempo\b|grave|largo|larghetto|lento|adagio|adagietto|andante|andantino|moderato|allegretto|allegro|vivace|vivo|presto|prestissimo|animato|maestoso|sostenuto|cantabile|con moto|l'istesso|rubato|помірно|повільно|швидко|жваво|урочисто|спокійно|протяжно|неспішно|легко|бадьоро|рухливо|умеренно|медленно|быстро|живо|торжественно|спокойно|не спеша|оживленно|подвижно)/i

// ── Збирання документа ───────────────────────────────────────────────────────

/** Подія такту для прив'язки знаків: voice — голос Encore, vi — голос Nota (номер у StaffMeasure.v). */
type BuiltEvent = { ev: NoteEvent | RestEvent; tick: number; end: number; x: number; voice: number; vi?: number; note: boolean; grace: boolean }

type Item = {
  tick: number
  x: number
  value: Frac
  tup: [number, number] | null
  grace: boolean
  ev: NoteEvent | RestEvent
  note: boolean
  order: number
}

/** Нотоносець Nota для байта нотоносця елемента. */
type StaffInfo = { packed: number; instr: number; clef: number; type: number; lines?: number }

export type EncoreImportOptions = { title?: string }

export function importEncore(input: ArrayBuffer | Uint8Array, opts: EncoreImportOptions = {}): NotaDoc {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input)
  const f = parseFile(data)
  return buildDoc(f, opts)
}

function buildDoc(f: EncoreFile, opts: EncoreImportOptions): NotaDoc {
  // Кодування однобайтових текстів — одне на файл.
  const allRaw: RawText[] = [...f.titles.flat(), ...f.texts, ...f.instruments.flatMap((i) => (i.name ? [i.name] : []))]
  for (const m of f.measures) {
    for (const l of m.lyrics) allRaw.push(l.text)
    for (const c of m.chords) if (c.text) allRaw.push(c.text)
  }
  const ansi = guessAnsi(allRaw, f.be)
  const txt = (t: RawText | null | undefined) => (t ? decodeRaw(t, ansi).trim() : "")

  // ── Нотоносці: з систем, за інструментами (ENCORE_FORMAT 5.2, 6.2).
  const firstSys = f.systems[0]
  const staffByPacked = new Map<number, StaffInfo>()
  for (const sys of f.systems) {
    for (const s of sys.staves) {
      if (!staffByPacked.has(s.packed)) staffByPacked.set(s.packed, { packed: s.packed, instr: s.packed & 0x3f, clef: s.clef, type: s.type })
    }
  }
  if (!staffByPacked.size) {
    // Систем немає — беремо нотоносці з елементів.
    for (const m of f.measures) for (const n of m.notes) if (!staffByPacked.has(n.staff)) staffByPacked.set(n.staff, { packed: n.staff, instr: n.staff & 0x3f, clef: 0, type: 0 })
    if (!staffByPacked.size) staffByPacked.set(0, { packed: 0, instr: 0, clef: 0, type: 0 })
  }
  const order = [...staffByPacked.values()].sort((a, b) => a.instr - b.instr || (a.packed >> 6) - (b.packed >> 6))
  // Табулатура разом із нотним станом того самого інструмента — лише вид цього стану (StaffDef.tab).
  const tabOf = new Map<number, StaffInfo>()
  const staves = order.filter((s) => {
    if (s.type !== 1) return true
    const notation = order.find((o) => o.instr === s.instr && o.type !== 1)
    if (notation) {
      tabOf.set(notation.packed, s)
      return false
    }
    return true
  })
  const staffIndex = new Map<number, number>()
  staves.forEach((s, i) => staffIndex.set(s.packed, i))
  const resolveStaff = (b: number): number | undefined => staffIndex.get(b) ?? staffIndex.get(b & 0x3f)
  // Ключ і тональність на початку кожної системи.
  const sysOfMeasure: number[] = []
  f.systems.forEach((sys, si) => {
    const next = f.systems[si + 1]
    const count = sys.count || (next ? next.first - sys.first : f.measures.length - sys.first)
    for (let k = 0; k < count; k++) if (sys.first + k < f.measures.length) sysOfMeasure[sys.first + k] = si
  })
  for (let i = 0, last = 0; i < f.measures.length; i++) {
    if (sysOfMeasure[i] === undefined) sysOfMeasure[i] = last
    last = sysOfMeasure[i]
  }
  const sysEntry = (mi: number, packed: number): EStaffEntry | undefined => f.systems[sysOfMeasure[mi]]?.staves.find((s) => s.packed === packed)

  // Тональність партитури — з першого нотного стану інструмента без транспозиції.
  const keyStaff =
    staves.find((s) => s.type === 0 && s.clef !== 7 && !(f.instruments[s.instr]?.key % 12)) ?? staves.find((s) => s.type !== 1 && s.clef !== 7) ?? staves[0]

  // ── Партії.
  const instrIds = [...new Set(staves.map((s) => s.instr))]
  const parts: NotaPart[] = instrIds.map((id, pi) => {
    const inst = f.instruments[id]
    const own = staves.filter((s) => s.instr === id)
    const kit = own.every((s) => s.clef === 7 || s.type === 2) || inst?.channel === 9
    const defs: StaffDef[] = own.map((s) => {
      const def: StaffDef = { clef: kit ? "perc" : (CLEFS[s.clef] ?? "G") }
      if (s.type === 2) def.lines = 1
      if (s.type === 1) def.tab = { only: true, ...tuningOf(inst) }
      const tab = tabOf.get(s.packed)
      if (tab) def.tab = { ...tuningOf(inst) }
      return def
    })
    const part: NotaPart = { id: `P${pi + 1}`, name: txt(inst?.name), staves: defs }
    if (kit) {
      part.kit = true
      part.program = 0
    } else if (inst?.program) part.program = inst.program - 1
    if (!kit && inst?.key) {
      // Encore грає записане, зсунуте на Key (півтони): октави — у sounds, решта — transpose.
      const oct = Math.round(inst.key / 12)
      const rest = inst.key - oct * 12
      part.sounds = oct
      part.soundsSet = true
      if (rest) part.transpose = rest
    }
    return part
  })


  const measures: NotaMeasure[] = []
  const builtOf: BuiltEvent[][][] = [] // [такт][нотоносець] → події
  let prevTime = ""
  let prevKey: number | undefined
  let prevBpm = 0
  const clefNow = staves.map((s) => s.clef)
  const pendingClef: (number | undefined)[] = staves.map(() => undefined)

  for (let mi = 0; mi < f.measures.length; mi++) {
    const em = f.measures[mi]
    const nm: NotaMeasure = { s: [] }
    // Розмір.
    const num = em.num || 4
    const den = em.den || 4
    let time = `${num}/${den}`
    if (em.glyph === 0x43 || em.glyph === 0x63) time = num === 2 && den === 2 ? "C|" : num === 4 && den === 4 ? "C" : time
    // Схований розмір (останній такт на 3/8 серед 6/8): розмір лишається попередній, такт — неповний.
    const hidden = em.timeHidden && !!prevTime && time !== prevTime
    if (hidden) time = prevTime
    if (time !== prevTime) nm.time = time
    prevTime = time
    const [tn, td] = time === "C" ? [4, 4] : time === "C|" ? [2, 2] : time.split("/").map(Number)
    const full = hidden ? frac(tn, td) : frac(num, den)
    const total = em.total ? frac(em.total, WHOLE) : full
    if (cmp(total, full) < 0 && cmp(total, ZERO) > 0) nm.pickup = true
    const len = nm.pickup ? total : full

    // Тональність: на початку системи — із запису нотоносця, всередині — зі зміни тональності.
    const sysStart = mi === f.systems[sysOfMeasure[mi]]?.first
    const entry = sysEntry(mi, keyStaff.packed)
    let key = entry && (sysStart || prevKey === undefined) ? keyFifths(entry.key) : (prevKey ?? 0)
    const kc = em.keys.find((k) => resolveStaff(k.staff) === staves.indexOf(keyStaff)) ?? em.keys[0]
    if (kc) key = keyFifths(kc.key)
    if (key !== prevKey) nm.key = key
    prevKey = key

    // Темп: BPM у заголовку такту (завжди в чвертях), знак темпу уточнює одиницю.
    const tempoOrn = em.orns.find((o) => o.sub === 0x32 && o.bpm > 0)
    if (tempoOrn) {
      const beat = tempoBeat(tempoOrn.beat)
      nm.tempo = { bpm: tempoOrn.bpm, beat: beat ?? "4" }
      prevBpm = em.bpm || prevBpm
    } else if (em.bpm && em.bpm !== prevBpm) {
      nm.tempo = { bpm: em.bpm, beat: "4" }
      prevBpm = em.bpm
    }

    // Риски, повтори, вольти, переходи.
    if (em.startBar === 2) nm.repStart = true
    if (em.endBar === 4) nm.repEnd = 2
    else if (BARS[em.endBar]) nm.bar = BARS[em.endBar]
    if (mi > 0 && BARS[em.startBar] && !measures[mi - 1].bar && !measures[mi - 1].repEnd) measures[mi - 1].bar = BARS[em.startBar]
    if (em.volta) {
      const ending: number[] = []
      for (let b = 0; b < 8; b++) if (em.volta & (1 << b)) ending.push(b + 1)
      nm.ending = ending
    }
    const mark = MARKS[em.mark]
    if (mark) Object.assign(nm, mark)

    // ── Нотоносці.
    const built: BuiltEvent[][] = []
    for (let si = 0; si < staves.length; si++) {
      const st = staves[si]
      const sEntry = sysEntry(mi, st.packed)
      // Ключ: на початку системи — із запису, зміна ключа — з елемента.
      let clef = clefNow[si]
      if (pendingClef[si] !== undefined) {
        clef = pendingClef[si]!
        pendingClef[si] = undefined
      }
      if (sEntry && sysStart) clef = sEntry.clef
      const clefEls = em.clefs.filter((c) => resolveStaff(c.staff) === si)
      const notesHere = em.notes.filter((n) => resolveStaff(n.staff) === si)
      const restsHere = em.rests.filter((n) => resolveStaff(n.staff) === si)
      const firstTick = Math.min(Infinity, ...notesHere.map((n) => n.tick), ...restsHere.map((n) => n.tick))
      const firstOrder = Math.min(Infinity, ...notesHere.map((n) => n.order), ...restsHere.map((n) => n.order))
      for (const c of clefEls) {
        // Ключ діє з події, що йде за ним у потоці; останній у такті — з наступного такту (ENCORE_FORMAT 6.5).
        const after = [...notesHere, ...restsHere].some((n) => n.order > c.order)
        if (!after) pendingClef[si] = c.clef
        else if (c.order < firstOrder || c.tick <= firstTick) clef = c.clef
        else pendingClef[si] = c.clef
      }
      const sm: StaffMeasure = { v: [] }
      const kit = !!partOfStaff(parts, si)?.kit
      if (!kit && st.type !== 1 && (clef !== clefNow[si] || mi === 0)) {
        if (mi > 0) sm.clef = CLEFS[clef] ?? "G"
        else staffDefOf(parts, si).clef = CLEFS[clef] ?? "G"
      }
      clefNow[si] = clef
      const tabOnly = st.type === 1
      const events: BuiltEvent[] = []
      // Голоси такту — за номерами Encore, по порядку: фортепіанний бас буває то першим, то другим голосом Encore,
      // а на нотоносці він один (ENCORE_FORMAT 6.2).
      const ids = new Set<number>()
      for (const e of [...notesHere, ...restsHere]) ids.add(e.voice)
      // Голоси Nota — від вищого до нижчого (перший — штилі вгору), як і друкує Encore: верхня лінія фрази буває то
      // першим, то другим голосом Encore, а в Nota лишається першою, і ліга через такти не губиться.
      const avgPitch = (vid: number) => {
        const ns = notesHere.filter((n) => n.voice === vid && !(n.grace1 & 0x20))
        return ns.length ? ns.reduce((a, n) => a + n.midi, 0) / ns.length : -1
      }
      const usedVoices = tabOnly ? [0] : [...ids].sort((a, b) => avgPitch(b) - avgPitch(a) || a - b)
      const startClef = clef
      // Октавна лінія Encore кінця не має (ENCORE_FORMAT 6.8): діє від свого стовпця до кінця такту. Місце й MIDI
      // ноти — записані (так їх і малює друк із Encore), лінія лише каже «звучить на октаву вище».
      const otts = em.orns
        .filter((o) => (o.sub === 0x10 || o.sub === 0x12) && resolveStaff(o.staff) === si && f.gen !== 250)
        .map((o) => ({ col: o.x - em.hw, k: o.sub === 0x10 ? 1 : -1 }))
        .sort((a, b) => a.col - b.col)
      const ottAt = (x: number) => {
        let k = 0
        for (const o of otts) if (x && x >= o.col - 4) k = o.k
        return k
      }
      const clefMarks = clefEls.slice().sort((a, b) => a.order - b.order)
      const clefAt = (order: number) => {
        let c = startClef
        for (const m of clefMarks) if (m.order < order) c = m.clef
        return c
      }
      const voiceEvents: NotaEvent[][] = []
      for (let vi = 0; vi < usedVoices.length; vi++) {
        const vid = usedVoices[vi]
        const items = tabOnly
          ? tabItems(em, si, resolveStaff, len, st, f)
          : voiceItems(em, si, vid, resolveStaff, clefAt, key, kit, f.gen, ottAt)
        if (!items.length) {
          voiceEvents.push([])
          continue
        }
        voiceEvents.push(buildVoice(items, len, vi > 0, events, vid, !!nm.pickup))
      }
      // Порожні голоси: перший — пауза на весь такт, інші — сховані паузи (лише якщо далі є непорожній).
      let lastUsed = -1
      voiceEvents.forEach((v, i) => {
        if (v.length) lastUsed = i
      })
      for (let i = 0; i <= lastUsed; i++) {
        const v = voiceEvents[i]
        if (v.length) sm.v.push(v)
        else sm.v.push([{ d: "m", r: true, ...(i > 0 || lastUsed > 0 ? { hide: true } : {}) }])
      }
      // Другий і далі голоси лише з паузами — зайві.
      sm.v = sm.v.filter((v, i) => i === 0 || v.some((e) => !("r" in e) || !e.hide))
      if (!sm.v.length) sm.v.push([{ d: "m", r: true }])
      const viOf = new Map<NotaEvent, number>()
      sm.v.forEach((v, k) => {
        for (const e of v) for (const x of "tup" in e ? [e, ...e.e] : [e]) viOf.set(x, k)
      })
      for (const b of events) b.vi = viOf.get(b.ev) ?? 0
      nm.s.push(sm)
      built.push(events)
    }
    builtOf.push(built)
    measures.push(nm)
  }

  // ── Слова, ліги, вилки, динаміка, тексти, акорди — коли всі події вже є.
  attachLyrics(f, builtOf, resolveStaff, txt)
  attachOrnaments(f, builtOf, measures, resolveStaff, txt)
  attachChords(f, builtOf, resolveStaff, txt)

  // ── Багатотактові паузи: один блок стоїть за кількох порожніх тактів (ENCORE_FORMAT 6.4).
  const expanded: NotaMeasure[] = []
  f.measures.forEach((em, mi) => {
    expanded.push(measures[mi])
    const multi = Math.max(0, ...em.rests.map((r) => (r.multi > 1 && r.multi < 1000 ? r.multi : 0)))
    for (let k = 1; k < multi; k++) {
      expanded.push({ s: measures[mi].s.map(() => ({ v: [[{ d: "m", r: true }]] })) })
    }
  })

  // ── Системи й сторінки → переноси «як у нотах».
  let mCount = 0
  const sysEnds = new Set<number>()
  f.systems.forEach((sys, si) => {
    const next = f.systems[si + 1]
    const count = sys.count || (next ? next.first - sys.first : 0)
    if (count > 0 && next) sysEnds.add(sys.first + count - 1)
  })
  const pageEnds = new Set<number>()
  f.pages.forEach((pg, pi) => {
    if (pi === f.pages.length - 1) return
    const lastSys = f.systems[pg.first + pg.count - 1]
    const next = f.systems[pg.first + pg.count]
    if (lastSys && next) pageEnds.add(next.first - 1)
  })
  // Переноси ставимо на такти з оригінальними номерами (до розгортання багатотактових пауз).
  const brkAt = new Map<NotaMeasure, "line" | "page">()
  measures.forEach((m, mi) => {
    if (pageEnds.has(mi)) brkAt.set(m, "page")
    else if (sysEnds.has(mi)) brkAt.set(m, "line")
  })
  for (const m of expanded) {
    const b = brkAt.get(m)
    if (b) m.brk = b
    mCount++
  }
  void mCount
  const lastMeasure = expanded[expanded.length - 1]
  if (lastMeasure?.bar === "final") delete lastMeasure.bar
  if (expanded[0] && expanded[0].key === undefined) expanded[0].key = 0
  if (expanded[0] && !expanded[0].time) expanded[0].time = "4/4"

  // ── Назви.
  const t = f.titles[0] ?? []
  const line = (i: number) => txt(t[i]).replace(/\s*\n\s*/g, " ")
  const meta: NotaDoc["meta"] = { title: line(0) || opts.title?.trim() || "Без назви" }
  const subs = [line(1), line(2)].filter(Boolean)
  if (subs.length) meta.subtitle = subs.join(" — ")
  const people = { composer: [] as string[], lyricist: [] as string[], arranger: [] as string[], translator: [] as string[] }
  const plain: string[] = []
  for (const i of [6, 7, 8, 9, 3, 4, 5]) {
    const s = line(i)
    if (!s) continue
    const role = roleOf(s)
    if (role) for (const k of role.keys) people[k].push(role.name)
    else if (i >= 6) plain.push(s)
  }
  if (!people.composer.length && plain.length) people.composer.push(...plain)
  for (const k of ["composer", "lyricist", "arranger", "translator"] as const) if (people[k].length) meta[k] = [...new Set(people[k])].join(", ")
  const copy = [14, 15, 16, 17, 18, 19].map(line).filter(Boolean)
  if (copy.length) meta.copyright = copy.join("\n")
  const words = f.measures.flatMap((m) => m.lyrics.map((l) => txt(l.text))).join(" ")
  if (/[а-яёіїєґ]/i.test(words)) meta.lang = /[іїєґ]/i.test(words) ? "uk" : "ru"
  return { nota: NOTA_VERSION, meta, parts, measures: expanded }
}

function partOfStaff(parts: NotaPart[], si: number): NotaPart | undefined {
  let k = si
  for (const p of parts) {
    if (k < p.staves.length) return p
    k -= p.staves.length
  }
  return undefined
}

function staffDefOf(parts: NotaPart[], si: number): StaffDef {
  let k = si
  for (const p of parts) {
    if (k < p.staves.length) return p.staves[k]
    k -= p.staves.length
  }
  return parts[0].staves[0]
}

function tuningOf(inst: EInstrument | undefined): Partial<TabDef> {
  if (!inst?.tuning.length) return {}
  // Строй у файлі — від найнижчої струни й так, як записано; у Nota — від першої (найтоншої) і як звучить.
  return { tuning: [...inst.tuning].reverse().map((m) => formatPitch(spellByKey(m + (inst.key || 0), 1))) }
}

function tempoBeat(code: number): string | undefined {
  const v = code & 0x7f
  if (!code || v > 6) return undefined
  return `${2 ** v}${code & 0x80 ? "." : ""}`
}

const ROLE_PREFIX: { re: RegExp; keys: ("composer" | "lyricist" | "arranger" | "translator")[] }[] = [
  { re: /^(сл(ова)?\.?\s*(и|і|та|й)\s*муз(ыка|ика)?\.?|слова\s+(и|і)\s+музыка|words\s+(and|&)\s+music(\s+by)?)\s*:?\s*/i, keys: ["lyricist", "composer"] },
  { re: /^(сл\.|слова|текст|вірші|стихи|words(\s+by)?|lyrics(\s+by)?|text(\s+by)?)\s*:?\s*/i, keys: ["lyricist"] },
  { re: /^(муз\.|музыка|музика|music(\s+by)?|composer)\s*:?\s*/i, keys: ["composer"] },
  { re: /^(перекл\.|переклад|перевод|пер\.|translat(ed|ion)(\s+by)?)\s*:?\s*/i, keys: ["translator"] },
  { re: /^(обр\.|обработка|обробка|аранж\.?|аранжировка|аранжування|гарм\.|гармонизация|гармонізація|arr\.|arranged(\s+by)?|harm\.)\s*:?\s*/i, keys: ["arranger"] },
]

function roleOf(s: string): { name: string; keys: ("composer" | "lyricist" | "arranger" | "translator")[] } | null {
  for (const r of ROLE_PREFIX) {
    const m = r.re.exec(s)
    if (m) return { name: s.slice(m[0].length).trim() || s, keys: r.keys }
  }
  return null
}

// ── Голос ────────────────────────────────────────────────────────────────────

/** Соотношення тріолей, які Encore записує (ENCORE_FORMAT 7.4); решта — сміття в байті. */
const TUPLET_OK = new Set([0x21, 0x23, 0x24, 0x32, 0x41, 0x42, 0x43, 0x52, 0x53, 0x54, 0x56, 0x58, 0x64, 0x67, 0x68, 0x74, 0x76, 0x78, 0x84, 0x86, 0x94, 0x96, 0x98])
function tupOf(b: number): [number, number] | null {
  return TUPLET_OK.has(b) ? [b >> 4, b & 15] : null
}

function voiceItems(
  em: EMeasure,
  si: number,
  vid: number,
  resolveStaff: (b: number) => number | undefined,
  clefAt: (order: number) => number,
  key: number,
  kit: boolean,
  gen: Gen,
  ottAt: (x: number) => number,
): Item[] {
  const notes = em.notes.filter((n) => n.voice === vid && resolveStaff(n.staff) === si).sort((a, b) => a.tick - b.tick || a.order - b.order)
  const rests = em.rests.filter((n) => n.voice === vid && resolveStaff(n.staff) === si)
  const ties = em.ties.filter((t) => resolveStaff(t.staff) === si && t.real)
  // Акорди: ноти голосу на тому самому тіку чи в тому самому стовпці (x) — один штиль.
  type Group = { notes: ENote[]; tick: number; x: number; small: boolean }
  const groups: Group[] = []
  for (const n of notes) {
    const small = (n.grace1 & 0x20) !== 0
    const g = groups.find((g) => g.small === small && g.notes[0].face === n.face && (g.tick === n.tick || (n.x !== 0 && g.x === n.x)) && !g.notes.some((o) => o.midi === n.midi))
    if (g) g.notes.push(n)
    else if (!groups.some((g) => g.small === small && (g.tick === n.tick || (n.x !== 0 && g.x === n.x)) && g.notes.some((o) => o.midi === n.midi)))
      groups.push({ notes: [n], tick: n.tick, x: n.x, small })
  }
  const items: Item[] = []
  for (const g of groups) {
    const first = g.notes[0]
    // Головна нота форшлагу — звичайна нота голосу на тому самому тіку чи після нього.
    const others = groups.filter((o) => o !== g && !o.small && o.tick >= g.tick - 8)
    const slash = (first.grace2 & 0x04) !== 0
    // Дрібна нота: з рискою чи поряд зі звичайною — форшлаг (без часу); сама — нота-підказка (cue) на повну тривалість.
    const grace = g.small && (slash || others.length > 0)
    const dur = faceDur(first.face, first.dots)
    const ev: NoteEvent = { d: formatDur(dur), n: [] }
    const art = new Set<Articulation>()
    const fing: (string | null)[] = []
    let hasFing = false
    const dk: (number | null)[] = []
    // Під октавною лінією: записано як у файлі, звучить на октаву вище (8vb — нижче).
    const ott = kit ? 0 : ottAt(first.x)
    if (ott) ev.ott = ott
    for (const n of [...g.notes].sort((a, b) => a.midi - b.midi)) {
      const tieStart = (n.grace1 & 1) === 1 || ties.some((t) => t.tick === n.tick && (t.voice === vid || t.voice === 0) && t.pos === n.pos)
      if (kit) {
        const drum = drumPos(n.midi)
        ev.n.push(drum.pos + (tieStart ? "~" : ""))
        dk.push(drum.dk ?? null)
      } else {
        const p = spell(n.midi, n.pos, clefAt(n.order), key)
        if (n.acc & 15) p.force = true
        if (tieStart) p.tie = true
        ev.n.push(formatPitch(p))
      }
      let f: string | null = null
      for (const code of n.arts) {
        const a = noteArts(code)
        a.art?.forEach((x) => art.add(x))
        if (a.trem) ev.trem = a.trem
        if (a.fing) f = a.fing
      }
      fing.push(f)
      if (f) hasFing = true
    }
    if (dk.some((k) => k != null)) ev.dk = dk
    if (art.size) ev.art = [...art]
    if (hasFing) ev.fing = fing
    if (grace) ev.grace = slash ? true : "long"
    else if (g.small) ev.cue = true
    const head = first.head
    if (head === 1 || head === 8) ev.head = "diamond"
    else if (head === 2) ev.head = "triangle"
    else if (head === 3 && gen !== 250) ev.head = "square"
    else if (head === 4 || head === 5 || head === 6 || (head === 3 && gen === 250)) ev.head = "x"
    else if (head === 7) ev.head = "slash"
    items.push({ tick: g.tick, x: g.x, value: durValue(dur), tup: tupOf(first.tup), grace, ev, note: true, order: first.order })
  }
  for (const r of rests) {
    // Зайва пауза на тому самому тіку, що й нота голосу (ENCORE_FORMAT 6.2).
    if (groups.some((g) => Math.abs(g.tick - r.tick) < 8 && !g.small)) continue
    let dots = r.dots
    if (gen === 250 && r.dur) {
      const ft = faceTicks(r.face)
      dots = ft && r.dur === Math.round(ft * 1.75) ? 2 : ft && r.dur === Math.round(ft * 1.5) ? 1 : 0
    }
    const dur = faceDur(r.face || 1, dots)
    items.push({ tick: r.tick, x: r.x, value: durValue(dur), tup: tupOf(r.tup), grace: false, ev: { d: formatDur(dur), r: true }, note: false, order: r.order })
  }
  // Дві однакові паузи підряд (2.50) — одна.
  items.sort((a, b) => a.tick - b.tick || (a.grace === b.grace ? a.order - b.order : a.grace ? -1 : 1))
  const out = items.filter((it, i) => !(i > 0 && !it.note && !items[i - 1].note && items[i - 1].tick === it.tick))
  // Форшлаги часто займають власні тіки (у 2.50 — завжди, ENCORE_FORMAT 6.3): головна нота «позичила» їм час,
  // тож вона починається там, де перший форшлаг, а не після проміжку-паузи.
  let graceStart = -1
  for (const it of out) {
    if (it.grace) {
      if (graceStart < 0) graceStart = it.tick
    } else {
      if (graceStart >= 0 && graceStart < it.tick) it.tick = graceStart
      graceStart = -1
    }
  }
  return out
}

/** Табулатура без нотного стану: ноти — це записи аплікатури, тривалість — до наступного запису. */
function tabItems(em: EMeasure, si: number, resolveStaff: (b: number) => number | undefined, len: Frac, st: StaffInfo, f: EncoreFile): Item[] {
  void st
  void f
  const tabs = em.tabs.filter((t) => resolveStaff(t.staff) === si).sort((a, b) => a.tick - b.tick)
  const ticks = [...new Set(tabs.map((t) => t.tick))]
  const items: Item[] = []
  const lenTicks = Math.round((len.n / len.d) * WHOLE)
  ticks.forEach((tick, i) => {
    const end = ticks[i + 1] ?? lenTicks
    const val = snapValue(end - tick)
    if (!val) return
    const ev: NoteEvent = { d: formatDur(val), n: tabs.filter((t) => t.tick === tick).map((t) => formatPitch(spellByKey(t.midi, 1))) }
    items.push({ tick, x: 0, value: durValue(val), tup: null, grace: false, ev, note: true, order: i })
  })
  return items
}

function snapValue(ticks: number): Dur | null {
  let best: Dur | null = null
  let bestDiff = Infinity
  for (const base of [1, 2, 4, 8, 16, 32, 64]) {
    for (let dots = 0; dots <= 2; dots++) {
      const v = durValue({ base, dots })
      const t = (v.n / v.d) * WHOLE
      const diff = Math.abs(t - ticks)
      if (t <= ticks + 2 && diff < bestDiff) {
        best = { base, dots }
        bestDiff = diff
      }
    }
  }
  return best
}

/**
 * Голос такту з подій: проміжки між ними — паузи, тріолі — групи. Записана тривалість — з вигляду ноти, крапок і
 * тріолі; тік лише показує, чи є перед нотою пауза (ENCORE_FORMAT 7.1).
 */
function buildVoice(items: Item[], len: Frac, second: boolean, out: BuiltEvent[], vid: number, short = false): NotaEvent[] {
  // Єдина пауза на весь такт (ціла чи довша за такт) — пауза на весь такт. У неповному такті пауза
  // своєї тривалості лишається як є (у Encore й PDF — «четверть з крапкою» під ферматою, а не ціла).
  const real = items.filter((it) => !it.grace)
  if (real.length === 1 && !real[0].note && real[0].tick < 8 && cmp(real[0].value, len) >= (short ? 1 : 0) && items.length === 1) {
    const ev: RestEvent = { d: "m", r: true }
    out.push({ ev, tick: 0, end: toTicks(len), x: real[0].x, voice: vid, note: false, grace: false })
    return [ev]
  }
  if (real.length === 1 && !real[0].note && real[0].tick < 8 && (real[0].ev as RestEvent).d === "1") {
    const ev: RestEvent = { d: "m", r: true }
    out.push({ ev, tick: 0, end: toTicks(len), x: real[0].x, voice: vid, note: false, grace: false })
    return [ev]
  }
  const evs: NotaEvent[] = []
  let pos: Frac = ZERO
  let group: { ev: TupletEvent; written: Frac; min: Frac } | null = null
  // Остання проста (не в тріолі) подія верхнього рівня: її можна вкоротити, якщо наступна нота на неї «наїхала».
  // Змінюється всередині push — тип явно, інакше TypeScript звужує до null.
  let lastPlain = null as { ev: NoteEvent | RestEvent; start: Frac; built: BuiltEvent } | null
  const closeGroup = () => {
    group = null
  }
  const push = (it: Item | null, ev: NoteEvent | RestEvent, value: Frac, tup: [number, number] | null, tick: number) => {
    const occupied = tup ? mul(value, frac(tup[1], tup[0])) : value
    let plain = false
    if (tup && !it?.grace) {
      const g = group as { ev: TupletEvent; written: Frac; min: Frac } | null
      if (!g || g.ev.tup[0] !== tup[0] || g.ev.tup[1] !== tup[1]) {
        group = { ev: { tup: [tup[0], tup[1]], e: [] }, written: ZERO, min: value }
        evs.push(group.ev)
      }
      const gg = group as unknown as { ev: TupletEvent; written: Frac; min: Frac }
      gg.ev.e.push(ev)
      gg.written = add(gg.written, value)
      if (cmp(value, gg.min) < 0) gg.min = value
      if (tupletFull(gg.written, gg.min, tup[0])) closeGroup()
    } else if (it?.grace && group) {
      ;(group as { ev: TupletEvent }).ev.e.push(ev)
    } else {
      if (!it?.grace) closeGroup()
      evs.push(ev)
      plain = !it?.grace
    }
    const start = pos
    if (!it?.grace) pos = add(pos, occupied)
    const built: BuiltEvent = { ev, tick, end: toTicks(it?.grace ? start : pos), x: it?.x ?? 0, voice: vid, note: !!it?.note, grace: !!it?.grace }
    out.push(built)
    if (!it?.grace) lastPlain = plain ? { ev, start, built } : null
  }
  // Пауз на місці проміжків Encore не малює (ноти, перенесені на сусідній нотоносець, лишають тут порожнечу) —
  // ставимо їх схованими: такт повний, а на сторінці — як в Encore.
  void second
  const fillRests = (gap: Frac) => {
    for (const d of splitValue(gap)) {
      const rest: RestEvent = { d: formatDur(d), r: true, hide: true }
      push(null, rest, durValue(d), null, toTicks(pos))
    }
  }
  const tol = frac(1, 64)
  for (const it of items) {
    const at = frac(it.tick, WHOLE)
    if (!it.grace && cmp(sub(pos, at), tol) >= 0 && lastPlain && cmp(at, lastPlain.start) > 0) {
      // Наступна нота починається раніше, ніж закінчується попередня: крапку чи довшу тривалість дописано
      // пізніше, а ноти далі Encore не посунув (ENCORE_FORMAT 7.3). Попередню вкорочуємо до наступної.
      const lp = lastPlain as { ev: NoteEvent | RestEvent; start: Frac; built: BuiltEvent }
      const room = round64(sub(at, lp.start))
      const d = durOfValue(room)
      if (d && cmp(room, ZERO) > 0) {
        lp.ev.d = formatDur(d)
        pos = add(lp.start, room)
        lp.built.end = toTicks(pos)
      }
    }
    if (!it.grace && cmp(sub(at, pos), tol) >= 0) {
      // Проміжок без подій — пауза.
      let gap = round64(sub(at, pos))
      const g = group as { ev: TupletEvent; written: Frac; min: Frac } | null
      if (g) {
        // Пауза всередині незакінченої тріолі — її член.
        const written = mul(gap, frac(g.ev.tup[0], g.ev.tup[1]))
        const d = durOfValue(round64(written))
        if (d) {
          const rest: RestEvent = { d: formatDur(d), r: true, hide: true }
          push(null, rest, durValue(d), g.ev.tup, toTicks(pos))
          gap = round64(sub(at, pos))
        }
      }
      if (cmp(gap, tol) >= 0) {
        closeGroup()
        fillRests(gap)
      }
    }
    push(it, it.ev, it.value, it.tup, it.tick)
  }
  // Тріоль не дописано до кінця (пропущений член, округлені тіки) — доповнюємо її паузою.
  const open = group as { ev: TupletEvent; written: Frac; min: Frac } | null
  if (open && !tupletFull(open.written, open.min, open.ev.tup[0])) {
    const need = tupletNeed(open.written, open.min, open.ev.tup[0])
    if (need && cmp(add(pos, mul(need, frac(open.ev.tup[1], open.ev.tup[0]))), add(len, frac(1, 192))) <= 0) {
      for (const d of splitValue(need)) {
        const rest: RestEvent = { d: formatDur(d), r: true, hide: true }
        open.ev.e.push(rest)
        pos = add(pos, mul(durValue(d), frac(open.ev.tup[1], open.ev.tup[0])))
        out.push({ ev: rest, tick: toTicks(pos), end: toTicks(pos), x: 0, voice: vid, note: false, grace: false })
      }
    }
  }
  closeGroup()
  if (cmp(pos, len) > 0) return fitToMeasure(evs, len, out)
  if (cmp(pos, len) < 0) {
    const gap = round64(sub(len, pos))
    if (cmp(gap, tol) >= 0) {
      closeGroup()
      fillRests(gap)
    }
  }
  return evs
}

/**
 * Остання нота такту може бути довшою за залишок місця: Encore таке приймає й обрізає звук на рисці
 * (ENCORE_FORMAT 7.3.1). У Nota такт має бути повним, тож ноту ділимо на зв'язані частини в межах такту, а
 * події, що починаються вже за рискою, відкидаємо.
 */
function fitToMeasure(evs: NotaEvent[], len: Frac, out: BuiltEvent[]): NotaEvent[] {
  const kept: NotaEvent[] = []
  let pos: Frac = ZERO
  const drop = (e: NotaEvent) => {
    const flat = "tup" in e ? e.e : [e]
    for (const x of flat) {
      const i = out.findIndex((b) => b.ev === x)
      if (i >= 0) out.splice(i, 1)
    }
  }
  for (const e of evs) {
    const v = eventValue(e)
    if (cmp(pos, len) >= 0 || cmp(sub(len, pos), frac(1, 64)) < 0) {
      drop(e)
      continue
    }
    const end = add(pos, v)
    if (cmp(end, len) <= 0) {
      kept.push(e)
      pos = end
      continue
    }
    if ("tup" in e) {
      // Тріоль перетинає риску: члени за рискою не звучать — прибираємо їх, решту доповнюємо паузою.
      const room = sub(len, pos)
      const scale = frac(e.tup[1], e.tup[0])
      const members: (NoteEvent | RestEvent)[] = []
      let w: Frac = ZERO
      for (const x of e.e) {
        if ("n" in x && x.grace) {
          members.push(x)
          continue
        }
        const xv = durValue(parseDur(x.d)!)
        if (cmp(mul(add(w, xv), scale), room) > 0) {
          drop(x)
          continue
        }
        members.push(x)
        w = add(w, xv)
      }
      const left = floor64(sub(mul(room, frac(e.tup[0], e.tup[1])), w))
      if (cmp(w, ZERO) > 0) {
        for (const d of cmp(left, ZERO) > 0 ? splitValue(left) : []) members.push({ d: formatDur(d), r: true, hide: true })
        e.e = members
        kept.push(e)
      } else {
        drop(e)
        for (const d of splitValue(floor64(room))) kept.push({ d: formatDur(d), r: true, hide: true })
      }
      pos = len
      continue
    }
    // Подія перетинає риску: лишаємо стільки, скільки вміщається.
    const room = floor64(sub(len, pos))
    const pieces = splitValue(room)
    if (!pieces.length) {
      drop(e)
      continue
    }
    e.d = formatDur(pieces[0])
    kept.push(e)
    for (const d of pieces.slice(1)) {
      if ("r" in e) kept.push({ d: formatDur(d), r: true, ...(e.hide ? { hide: true } : {}) })
      else {
        const prev = kept[kept.length - 1] as NoteEvent
        prev.n = prev.n.map((p) => (p.endsWith("~") ? p : p + "~"))
        kept.push({ d: formatDur(d), n: e.n.map((p) => p.replace(/~$/, "")) })
      }
    }
    if (!("r" in e)) {
      // Лігу з наступним тактом має лише остання частина: ті, що стояли на ноті, переносимо на неї.
      const last = kept[kept.length - 1] as NoteEvent
      if (last !== e) last.n = last.n.map((p, i) => (e.n[i]?.endsWith("~") && !p.endsWith("~") ? p + "~" : p))
    }
    pos = len
  }
  return kept
}

function eventValue(e: NotaEvent): Frac {
  if ("tup" in e) {
    let s = ZERO
    for (const x of e.e) if (!("n" in x && x.grace)) s = add(s, durValue(parseDur(x.d)!))
    return mul(s, frac(e.tup[1], e.tup[0]))
  }
  if ("n" in e && e.grace) return ZERO
  return durValue(parseDur(e.d)!)
}

/** Скільки записаного часу бракує незакінченій тріолі до найближчої повної групи. */
function tupletNeed(written: Frac, min: Frac, actual: number): Frac | null {
  for (const u of [frac(1, 64), frac(1, 32), frac(1, 16), frac(1, 8), frac(1, 4), frac(1, 2), frac(1, 1)]) {
    if (cmp(u, min) < 0) continue
    const total = mul(u, frac(actual, 1))
    if (cmp(total, written) > 0) return sub(total, written)
  }
  return null
}

/** Група тріолі повна, коли записана сума членів — ціле число «одиниць» групи (ENCORE_FORMAT 7.4). */
function tupletFull(written: Frac, min: Frac, actual: number): boolean {
  for (const u of [frac(1, 1), frac(1, 2), frac(1, 4), frac(1, 8), frac(1, 16), frac(1, 32), frac(1, 64)]) {
    if (cmp(u, min) < 0) continue
    if (cmp(written, mul(u, frac(actual, 1))) === 0) return true
  }
  return false
}

/** Проміжок у тіках → найближча 64-та (тіки Encore округлені, а дрібніших тривалостей у Nota немає). */
function round64(v: Frac): Frac {
  const n = Math.round((v.n / v.d) * 64)
  return frac(n, 64)
}

function floor64(v: Frac): Frac {
  const n = Math.floor((v.n / v.d) * 64 + 1e-9)
  return frac(Math.max(n, 0), 64)
}

function toTicks(v: Frac): number {
  return Math.round((v.n / v.d) * WHOLE)
}

// ── Слова ────────────────────────────────────────────────────────────────────

function attachLyrics(f: EncoreFile, builtOf: BuiltEvent[][][], resolveStaff: (b: number) => number | undefined, txt: (t: RawText) => string) {
  type L = { mi: number; si: number; verse: number; anchor: number; tick: number; text: string; order: number }
  const all: L[] = []
  f.measures.forEach((m, mi) => {
    for (const l of m.lyrics) {
      const si = resolveStaff(l.staff)
      if (si === undefined) continue
      all.push({ mi, si, verse: l.verse & 7, anchor: l.anchor, tick: l.tick, text: decodeLyric(txt(l.text)), order: l.order })
    }
  })
  const keyOf = (l: L) => `${l.si}:${l.verse}`
  const byVerse = new Map<string, L[]>()
  for (const l of all) {
    const k = keyOf(l)
    if (!byVerse.has(k)) byVerse.set(k, [])
    byVerse.get(k)!.push(l)
  }
  for (const list of byVerse.values()) {
    list.sort((a, b) => a.mi - b.mi || a.anchor - b.anchor || a.order - b.order)
    let last: NoteEvent | null = null
    let lastIdx = -1
    const verse = list[0].verse
    for (const l of list) {
      if (l.text === "-") {
        if (last && lastIdx >= 0) {
          const cur = last.l![verse]
          if (cur && !/[-‐]$/.test(cur)) last.l![verse] = cur + "-"
        }
        continue
      }
      if (l.text === "") {
        continue
      }
      // Нота, що співає склад: стовпець (x) ноти = прив'язка складу; без стовпця — за тіком.
      const evs = (builtOf[l.mi]?.[l.si] ?? []).filter((b) => b.note && !b.grace)
      if (!evs.length) continue
      const voice0 = evs.filter((b) => b.voice === evs[0].voice)
      const pool = voice0.length ? voice0 : evs
      let target = l.anchor ? pool.find((b) => (b.x & 0xff) === l.anchor || b.x === l.anchor) : undefined
      if (!target && l.anchor) {
        let best = Infinity
        for (const b of pool) {
          const d = Math.abs((b.x & 0xff) - l.anchor)
          if (d < best) {
            best = d
            target = b
          }
        }
      }
      if (!target) target = pool.find((b) => b.tick >= l.tick) ?? pool[pool.length - 1]
      // Склад уже є (виправлений склад лишив попередній) — цей співає наступна нота.
      let ev = target.ev as NoteEvent
      if (ev.l?.[verse]) {
        const idx = pool.indexOf(target)
        const next = pool.slice(idx + 1).find((b) => !(b.ev as NoteEvent).l?.[verse])
        if (!next) continue
        ev = next.ev as NoteEvent
      }
      ev.l ??= []
      while (ev.l.length <= verse) ev.l.push(null)
      ev.l[verse] = l.text
      last = ev
      lastIdx = verse
    }
  }
}

function decodeLyric(s: string): string {
  return s.replace(/\s+/g, " ").trim()
}

// ── Прикраси: ліги, вилки, динаміка, тексти, знаки ──────────────────────────

/**
 * Подія, до якої належить знак: за стовпцем (x) — він надійний, тік прикраси — ні: знак на останній ноті такту
 * записано на тіку її кінця, а ліга може мати тік зовсім іншої ноти (ENCORE_FORMAT 6.8). Без стовпця — за тіком.
 */
function nearestEvent(
  list: BuiltEvent[],
  tick: number,
  col: number | null,
  voice: number | undefined,
  preferNote = true,
  opts: { strict?: boolean; sym?: boolean } = {},
): BuiltEvent | undefined {
  const pool = list.filter((b) => !b.grace && (!preferNote || b.note))
  let cand = pool.length ? pool : list.filter((b) => !b.grace)
  // Ліга й знак на ноті належать своєму голосу, якщо такий голос на нотоносці є (у басу фортепіано номер голосу
  // прикраси з голосом нот не збігається — там голос один, і вибирати нема з чого).
  if (opts.strict && cand.some((b) => b.voice === voice)) cand = cand.filter((b) => b.voice === voice)
  if (!cand.length) return undefined
  const withX = cand.filter((b) => b.x)
  if (col !== null && withX.length) {
    let best: BuiltEvent | undefined
    let bd = Infinity
    for (const b of withX) {
      // Знак стоїть трохи правіше від голівки ноти: та сама відстань ліворуч важить більше.
      const d = col >= b.x || opts.sym ? Math.abs(col - b.x) : (b.x - col) * 1.5
      const better = d < bd - 0.5 || (Math.abs(d - bd) <= 0.5 && best && best.voice !== voice && b.voice === voice)
      if (better) {
        bd = d
        best = b
      }
    }
    if (best && bd < 60) return best
  }
  const exact = cand.filter((b) => Math.abs(b.tick - tick) < 8)
  if (exact.length) return exact.find((b) => b.voice === voice) ?? exact[0]
  // Знак на останній ноті такту записано на тіку, де нота закінчується.
  const ending = cand.filter((b) => b.tick <= tick).sort((a, b) => b.tick - a.tick)
  return ending[0] ?? cand[0]
}

/** Номер репетиції: коротке число чи літера в рамці («1», «A», «B2»). */
const REHEARSAL = /^([0-9]{1,3}|[A-ZА-ЯІЇЄҐ][0-9]{0,2})$/

function attachOrnaments(f: EncoreFile, builtOf: BuiltEvent[][][], measures: NotaMeasure[], resolveStaff: (b: number) => number | undefined, txt: (t: RawText) => string) {
  const last = f.measures.length - 1
  // Стовпець прикраси: її x мінус ширина початку рядка в такті (ключ, знаки, розмір).
  const colOf = (mi: number, x: number) => (x ? x - (f.measures[mi]?.hw ?? 0) : null)
  f.measures.forEach((m, mi) => {
    const total = m.total || 720
    const orns = [...m.orns].sort((a, b) => a.tick - b.tick || a.order - b.order)
    for (const o of orns) {
      const si = resolveStaff(o.staff)
      if (si === undefined) continue
      const list = builtOf[mi]?.[si] ?? []
      const col = f.gen === 250 ? null : colOf(mi, o.x)
      const lastCol = Math.max(0, ...list.filter((b) => b.x).map((b) => b.x))
      // Знак за кінцем такту (тік ≥ довжини такту) — на початку наступного (ENCORE_FORMAT 6.8).
      const atEnd = o.tick >= total && mi < last
      const nav = o.sub === 0xa2 ? "segno" : o.sub === 0xa6 ? "coda" : o.sub === 0xa5 ? "toCoda" : null
      if (nav) {
        const target = nav !== "toCoda" && atEnd ? mi + 1 : mi
        ;(measures[target] as Record<string, unknown>)[nav] = true
        continue
      }
      if (o.sub === 0x32 || o.sub === 0x10 || o.sub === 0x12) continue // темп — у заголовку такту; 8va — з місця нот
      const dyn = DYNAMICS[o.sub]
      if (dyn) {
        const b = atEnd ? nearestEvent(builtOf[mi + 1]?.[si] ?? [], 0, null, o.voice, false) : nearestEvent(list, o.tick, col, o.voice, false)
        if (b && !b.ev.dyn) b.ev.dyn = dyn
        continue
      }
      if (o.sub === 0x1e) {
        const text = txt(f.texts[o.textIdx]).replace(/\s*\n\s*/g, " ").trim()
        if (!text) continue
        if (REHEARSAL.test(text)) {
          // Рамку над кінцем такту (коробка тексту заходить у наступний такт) Encore малює над наступним.
          const next = mi < last && (atEnd || o.fwd >= 1 || (col !== null && lastCol > 0 && col > lastCol))
          const nm = measures[next ? mi + 1 : mi]
          if (!nm.reh) nm.reh = text
          continue
        }
        const nm = measures[atEnd ? mi + 1 : mi]
        if (TEMPO_WORD.test(text) && (o.tick < 8 || (col !== null && col < 20))) {
          nm.tempo = { ...(nm.tempo ?? {}), text } as Tempo
          continue
        }
        const b = atEnd ? nearestEvent(builtOf[mi + 1]?.[si] ?? [], 0, null, o.voice, false) : nearestEvent(list, o.tick, col, o.voice, false)
        if (b && !b.ev.txt) b.ev.txt = text
        else if (!nm.text) nm.text = text
        continue
      }
      if (o.sub === 0x21 || o.sub === 0x1d) {
        // Ліга чи вилка: кінець — у такті mi + fwd, у стовпці endX (ENCORE_FORMAT 6.8, «Spanner endpoints»).
        // Дуга охоплює ноти свого нотоносця між стовпцями початку й кінця: перша нота не лівіше за початок (з
        // запасом — дуга починається трохи правіше голівки), остання — не правіше за кінець. Так і там, де фігура
        // переходить з нотоносця на нотоносець одним голосом Encore, а половина її нот — на іншому нотоносці.
        const slur = o.sub === 0x21
        const em = Math.min(mi + o.fwd, last)
        const endCol = colOf(em, o.endX)
        const usable = (l: BuiltEvent[]) => l.filter((b) => !b.grace && (!slur || b.note) && b.x)
        // Голос дуги: номер голосу в прикрасі ненадійний (дуга під нижнім голосом буває записана першим голосом), а
        // бік — ні: над нотоносцем (y > 0) — верхній голос, під ним — нижній.
        const voices = [...new Set(list.filter((b) => b.note).map((b) => b.vi ?? 0))].sort((a, b) => a - b)
        const arcVi = voices.length > 1 && f.gen !== 250 ? (o.y > 0 ? voices[0] : voices[voices.length - 1]) : undefined
        const ownVoice = (l: BuiltEvent[]) => (arcVi !== undefined && l.some((b) => b.vi === arcVi) ? l.filter((b) => b.vi === arcVi) : l)
        let start: BuiltEvent | undefined
        let end: BuiltEvent | undefined
        if (col !== null && endCol !== null) {
          // Кінець дуги — над останньою нотою (не правіше на 1–2 у всіх звірених), початок буває правіше голівки на 10.
          const from = usable(list).filter((b) => b.x >= col - 12 && (em > mi || b.x <= endCol + 4))
          const startPool = ownVoice(from)
          start = startPool.sort((a, b) => a.x - b.x)[0]
          const to = usable(builtOf[em]?.[si] ?? []).filter((b) => b.x <= endCol + 4 && (em > mi || (start && b.x > start.x)))
          const endPool = start && to.some((b) => b.vi === start!.vi) ? to.filter((b) => b.vi === start!.vi) : to
          end = endPool.sort((a, b) => b.x - a.x)[0]
        }
        if (!start || !end) {
          start = nearestEvent(list, o.tick, col, o.voice, slur, { strict: true })
          const endList = (builtOf[em]?.[si] ?? []).filter((b) => !b.grace && (!slur || b.note) && (em > mi || !start || b.tick >= start.tick))
          if (endCol !== null && f.gen !== 250) {
            const sameVoice = start && endList.some((c) => c.voice === start!.voice) ? endList.filter((c) => c.voice === start!.voice) : endList
            end = nearestEvent(sameVoice, -1, endCol, start?.voice, slur, { sym: true })
          } else end = em > mi ? endList[endList.length - 1] : endList.filter((b) => b.voice === start?.voice).pop()
        }
        if (!start || !end || start === end) continue
        if (slur) {
          const s0 = start.ev as NoteEvent
          const e0 = end.ev as NoteEvent
          s0.sl = s0.sl === ")" ? ")(" : (s0.sl ?? "(")
          e0.sl = e0.sl === "(" ? ")(" : ")"
        } else {
          start.ev.hp = o.dir & 1 ? ">" : "<"
          end.ev.hp = "!"
        }
        continue
      }
      const a = ornamentArts(o.sub, f.gen)
      if (a) {
        // Арпеджіо Encore малює ліворуч від акорду: його нота — найближча праворуч.
        const size = (b: BuiltEvent) => ("n" in b.ev ? b.ev.n.length : 0)
        const right =
          o.sub === 0x22 && col !== null ? list.filter((b) => b.note && !b.grace && b.x && b.x >= col - 2).sort((p, q) => p.x - q.x || size(q) - size(p))[0] : undefined
        // Фермата буває й над паузою (останній такт, генеральна пауза).
        const onRest = a.art?.includes("fermata") && !list.some((b) => b.note)
        const b = right ?? nearestEvent(list, o.tick, col, o.voice, !onRest, { strict: true })
        if (b && !b.note && onRest) {
          b.ev.art = [...new Set([...(b.ev.art ?? []), "fermata" as Articulation])]
          continue
        }
        if (!b || !b.note) continue
        const ev = b.ev as NoteEvent
        if (a.art) ev.art = [...new Set([...(ev.art ?? []), ...a.art])]
        if (a.trem) ev.trem = a.trem
        if (a.fing) ev.fing = ev.n.map((_, i) => (i === ev.n.length - 1 ? a.fing! : (ev.fing?.[i] ?? null)))
      }
    }
  })
}

function attachChords(f: EncoreFile, builtOf: BuiltEvent[][][], resolveStaff: (b: number) => number | undefined, txt: (t: RawText) => string) {
  f.measures.forEach((m, mi) => {
    for (const c of m.chords) {
      const si = resolveStaff(c.staff)
      if (si === undefined) continue
      let name = c.text ? txt(c.text).replace(/\s+/g, "") : ""
      if (!name) {
        const root = chordRoot(c.root)
        if (!root) continue
        name = root + (CHORD_SUFFIX[c.quality] ?? "")
        if (c.flags & 2) {
          const bass = chordRoot(c.bass)
          if (bass) name += `/${bass}`
        }
      }
      const beat = m.beatTicks > 0 ? Math.floor(c.tick / m.beatTicks) * m.beatTicks : c.tick
      const list = (builtOf[mi]?.[si] ?? []).filter((b) => !b.grace)
      const b = list.find((e) => Math.abs(e.tick - beat) < 8) ?? nearestEvent(list, c.tick, c.x ? c.x - m.hw : null, undefined, false)
      if (b && !b.ev.h) b.ev.h = name
    }
  })
}
