/**
 * MIDI → Nota. На сайті сотні MIDI («Братство», караоке-MIDI .kar пісенника):
 * у них точні висоти й ритм, а в .kar ще й слова. Тут вони стають нотами:
 * кожна доріжка/канал — партія (ударні пропускаються), ноти вирівнюються
 * по сітці (шістнадцяті, а де ритм тріольний — тріолі восьмих не
 * вгадуємо, лишаємо найближчу шістнадцяту), одночасні ноти однакової
 * довжини — акорд, накладки — другий голос, ноти через риску — під лігою.
 * Розмір, тональність і темп — з самого файлу (тональність, якої там немає, —
 * за нотами; розміри-уламки на межах куплетів — неповними тактами).
 */

import { type Frac, frac, sub, formatDur, durOfValue, parseTime, measureLength, parsePitch, midiOf } from "./music"
import { alignedDurations } from "./edit"
import { guessKey, guessMode, meterFragments, spellKey } from "./bar-repair"
import { drumPos } from "./drums"
import { instrumentLabel, meaningfulName } from "./instruments"
import type { Clef, NotaDoc, NotaEvent, NotaMeasure, NotaPart, NoteEvent, RestEvent } from "./types"
import { NOTA_VERSION } from "./types"

type MidiNote = { track: number; channel: number; start: number; end: number; key: number; velocity: number; dk?: number }
type MidiText = { tick: number; text: string; type: number; track: number }

export type ParsedMidi = {
  division: number
  notes: MidiNote[]
  texts: MidiText[]
  tempos: { tick: number; usPerQuarter: number }[]
  times: { tick: number; num: number; den: number }[]
  keys: { tick: number; sf: number; minor: boolean }[]
  programs: Map<string, number>
  trackNames: Map<number, string>
}

// ── Розбір файлу ───────────────────────────────────────────────────────────────

const DRUMS_GROUP = "drums"

export function parseMidi(bytes: Uint8Array): ParsedMidi {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let p = 0
  const str = (n: number) => String.fromCharCode(...bytes.subarray(p, p + n))
  // RIFF-MIDI (.rmi) — усередині звичайний MThd.
  if (str(4) === "RIFF") {
    const at = findBytes(bytes, [0x4d, 0x54, 0x68, 0x64])
    if (at < 0) throw new Error("У файлі немає MIDI")
    p = at
  }
  if (str(4) !== "MThd") throw new Error("Це не MIDI-файл")
  const headLen = dv.getUint32(p + 4)
  const ntrks = dv.getUint16(p + 10)
  const division = dv.getUint16(p + 12)
  if (division & 0x8000) throw new Error("MIDI з часом у SMPTE не підтримується")
  p += 8 + headLen
  const out: ParsedMidi = { division, notes: [], texts: [], tempos: [], times: [], keys: [], programs: new Map(), trackNames: new Map() }
  for (let t = 0; t < ntrks && p + 8 <= bytes.length; t++) {
    if (str(4) !== "MTrk") {
      // Сміття між доріжками — шукаємо наступну.
      const at = findBytes(bytes, [0x4d, 0x54, 0x72, 0x6b], p)
      if (at < 0) break
      p = at
    }
    const len = dv.getUint32(p + 4)
    let q = p + 8
    const end = Math.min(bytes.length, q + len)
    p = end
    let tick = 0
    let status = 0
    const open = new Map<number, { start: number; velocity: number }[]>()
    const readVar = () => {
      let v = 0
      for (let k = 0; k < 4 && q < end; k++) {
        const b = bytes[q++]
        v = (v << 7) | (b & 0x7f)
        if (!(b & 0x80)) break
      }
      return v
    }
    while (q < end) {
      tick += readVar()
      let b = bytes[q]
      if (b & 0x80) {
        status = b
        q++
      } else b = status
      const type = status & 0xf0
      const ch = status & 0x0f
      if (status === 0xff) {
        const meta = bytes[q++]
        const l = readVar()
        const data = bytes.subarray(q, q + l)
        q += l
        if (meta === 0x51 && l >= 3) out.tempos.push({ tick, usPerQuarter: (data[0] << 16) | (data[1] << 8) | data[2] })
        else if (meta === 0x58 && l >= 2) out.times.push({ tick, num: data[0], den: 2 ** data[1] })
        else if (meta === 0x59 && l >= 2) out.keys.push({ tick, sf: (data[0] << 24) >> 24, minor: data[1] === 1 })
        else if (meta === 0x03) out.trackNames.set(t, decodeText(data))
        else if (meta === 0x01 || meta === 0x05) out.texts.push({ tick, text: decodeText(data), type: meta, track: t })
        else if (meta === 0x2f) break
        continue
      }
      if (status === 0xf0 || status === 0xf7) {
        q += readVar()
        continue
      }
      const d1 = bytes[q++]
      const d2 = type === 0xc0 || type === 0xd0 ? 0 : bytes[q++]
      const k = `${t}:${ch}`
      if (type === 0x90 && d2 > 0) {
        const list = open.get(ch * 128 + d1) ?? []
        list.push({ start: tick, velocity: d2 })
        open.set(ch * 128 + d1, list)
      } else if (type === 0x80 || (type === 0x90 && d2 === 0)) {
        const list = open.get(ch * 128 + d1)
        const on = list?.shift()
        if (on && tick > on.start) out.notes.push({ track: t, channel: ch, start: on.start, end: tick, key: d1, velocity: on.velocity })
      } else if (type === 0xc0 && !out.programs.has(k)) out.programs.set(k, d1)
    }
  }
  out.notes.sort((a, b) => a.start - b.start || b.key - a.key)
  return out
}

function findBytes(b: Uint8Array, pat: number[], from = 0): number {
  outer: for (let i = from; i <= b.length - pat.length; i++) {
    for (let k = 0; k < pat.length; k++) if (b[i + k] !== pat[k]) continue outer
    return i
  }
  return -1
}

/**
 * CP1251 → Unicode вручну. Node з урізаною ICU — саме такий стоїть на сервері сайту —
 * знає лише UTF-8 та UTF-16: `new TextDecoder("windows-1251")` там кидає
 * помилку, і жоден караоке-файл із кирилицею не переводився («The
 * "windows-1251" encoding is not supported», 261 твір). Таблиця потрібна лише
 * для 0x80–0xBF: від 0xC0 CP1251 іде поспіль від «А».
 */
const CP1251_80_BF = [
  0x0402, 0x0403, 0x201a, 0x0453, 0x201e, 0x2026, 0x2020, 0x2021, 0x20ac, 0x2030, 0x0409, 0x2039, 0x040a, 0x040c, 0x040b, 0x040f,
  0x0452, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x0098, 0x2122, 0x0459, 0x203a, 0x045a, 0x045c, 0x045b, 0x045f,
  0x00a0, 0x040e, 0x045e, 0x0408, 0x00a4, 0x0490, 0x00a6, 0x00a7, 0x0401, 0x00a9, 0x0404, 0x00ab, 0x00ac, 0x00ad, 0x00ae, 0x0407,
  0x00b0, 0x00b1, 0x0406, 0x0456, 0x0491, 0x00b5, 0x00b6, 0x00b7, 0x0451, 0x2116, 0x0454, 0x00bb, 0x0458, 0x0405, 0x0455, 0x0457,
]

function fromCp1251(d: Uint8Array): string {
  let out = ""
  for (const b of d) {
    if (b < 0x80) out += String.fromCharCode(b)
    else if (b < 0xc0) out += String.fromCharCode(CP1251_80_BF[b - 0x80])
    else out += String.fromCharCode(0x0410 + (b - 0xc0))
  }
  return out
}

/** Текст у MIDI: UTF-8, а якщо не читається — CP1251 (так пишуть наші .kar). */
function decodeText(data: Uint8Array): string {
  const end = data.indexOf(0)
  const d = end >= 0 ? data.subarray(0, end) : data
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(d)
  } catch {
    return fromCp1251(d)
  }
}

// ── Висоти за тональністю ──────────────────────────────────────────────────────

// Написання висоти за тональністю (spellKey) — у bar-repair.ts: ним же
// виправляються вже збережені ноти з MIDI без тональності.
export { spellKey }

/**
 * Тональність, коли у файлі її немає (або лише «0 знаків» — так програми
 * пишуть типово): знаки — за тим, які ноти звучать найдовше (guessKey), лад —
 * за останньою найнижчою нотою. Без цього все писалося в до мажорі: у
 * сі-бемоль мажорі — «A#», «D#» замість «Bb», «Eb». guessKey відходить від
 * до мажору, лише коли ноти явно в іншій гамі (на файлах із записаною
 * тональністю вгадує 98 %).
 */
function keyFromNotes(notes: MidiNote[], div: number): { key: number; mode: "major" | "minor" } {
  const pitched = notes.filter((n) => n.channel !== 9)
  if (!pitched.length) return { key: 0, mode: "major" }
  const weights = new Array(12).fill(0)
  for (const n of pitched) weights[n.key % 12] += n.end - n.start
  const key = guessKey(weights)
  // Найнижча нота останнього акорду (що звучить до кінця, з точністю до долі).
  const end = Math.max(...pitched.map((n) => n.end))
  const bass = Math.min(...pitched.filter((n) => n.end >= end - div).map((n) => n.key))
  return { key, mode: key ? guessMode(key, bass) : "major" }
}

// ── Складання партитури ────────────────────────────────────────────────────────

export type MidiImportOptions = {
  title?: string
  /** Найдрібніша тривалість при вирівнюванні: 16 — шістнадцяті (типово), 8 — восьмі. */
  grid?: 8 | 16 | 32
}

/** dk — ударні: клавіша самого ударного для «висоти» (місця на нотоносці), де на одному місці їх кілька. */
type QNote = { start: number; end: number; keys: number[]; lyric?: string; dk?: Record<number, number> }

const GM_NAMES: Record<number, string> = {
  0: "Фортепіано",
  19: "Орган",
  40: "Скрипка",
  41: "Альт",
  42: "Віолончель",
  43: "Контрабас",
  48: "Струнні",
  52: "Хор",
  56: "Труба",
  57: "Тромбон",
  58: "Туба",
  60: "Валторна",
  68: "Гобой",
  70: "Фагот",
  71: "Кларнет",
  73: "Флейта",
}

export function importMidi(bytes: Uint8Array, opts: MidiImportOptions = {}): NotaDoc {
  const midi = parseMidi(bytes)
  const div = midi.division
  const grid = Math.max(1, Math.round((div * 4) / (opts.grid ?? 16)))
  const q = (t: number) => Math.round(t / grid) * grid
  const toFrac = (ticks: number): Frac => frac(ticks, div * 4)

  const fileKey = midi.keys[0]
  // «0 знаків» без ладу програми пишуть типово — вгадуємо; явний мінор (ля мінор) — записана тональність.
  const guessed = midi.keys.every((k) => k.sf === 0 && !k.minor) ? keyFromNotes(midi.notes, div) : null
  const key = guessed?.key || fileKey?.sf || 0
  const mode = guessed?.key ? guessed.mode : fileKey?.minor ? "minor" : "major"
  const bpm = midi.tempos[0] ? Math.round(60_000_000 / midi.tempos[0].usPerQuarter) : undefined

  // Групи: доріжка + канал. Ударні (10-й канал) з усіх доріжок — одна партія ударних: клавіша
  // ударного стає місцем на нотоносці (lib/nota/drums.ts), як їх пишуть барабанщикам.
  const groups = new Map<string, MidiNote[]>()
  let kitProgram = 0
  for (const raw of midi.notes) {
    let n = raw
    if (n.channel === 9) {
      // Місце на нотоносці — «висота» ноти; коли на цьому місці кілька ударних (малий і удар по ободу, креш і
      // сплеш, хет і дзвін райда), сама клавіша йде поруч (dk). Без неї друга тарілка ставала відкритим хетом,
      // «чайна» — бубном, дзвін райда — закритим хетом (так було до 04.10).
      const at = drumPos(n.key)
      const pos = parsePitch(at.pos)
      if (!pos) continue
      n = { ...n, key: midiOf(pos), ...(at.dk !== undefined ? { dk: at.dk } : {}) }
      kitProgram = midi.programs.get(`${n.track}:9`) ?? kitProgram
    }
    const k = n.channel === 9 ? DRUMS_GROUP : `${n.track}:${n.channel}`
    const list = groups.get(k) ?? []
    list.push(n)
    groups.set(k, list)
  }
  if (!groups.size) throw new Error("У MIDI-файлі немає нот")

  // Слова караоке → склади за часом.
  const lyrics = karaokeSyllables(midi.texts)
  // Мелодія (на неї йдуть слова): група, де найбільше нот збігається зі складами.
  let melodyKey = ""
  if (lyrics.length) {
    let best = -1
    for (const [k, list] of groups) {
      const starts = new Set(list.map((n) => q(n.start)))
      const hits = lyrics.filter((l) => starts.has(q(l.tick))).length
      if (hits > best) {
        best = hits
        melodyKey = k
      }
    }
  }

  // Порядок партій: за середньою висотою, від верхньої; ударні — унизу.
  const ordered = [...groups.entries()].sort((a, b) => Number(a[0] === DRUMS_GROUP) - Number(b[0] === DRUMS_GROUP) || avg(b[1]) - avg(a[1]))
  const parts: NotaPart[] = []
  const staffVoices: QNote[][][] = []
  for (const [k, list] of ordered) {
    if (k === DRUMS_GROUP) {
      parts.push({ id: `P${parts.length + 1}`, name: "Ударні", kit: true, program: kitProgram, staves: [{ clef: "perc" }] })
      staffVoices.push(splitVoices(legato(list.map((n) => ({ start: q(n.start), end: Math.max(q(n.end), q(n.start) + grid), key: n.key, ...(n.dk !== undefined ? { dk: n.dk } : {}) })), div)))
      continue
    }
    const track = Number(k.split(":")[0])
    const program = midi.programs.get(k) ?? 0
    const a = avg(list)
    const clef: Clef = a >= 59 ? "G" : a >= 52 ? "G8" : "F"
    const name = meaningfulName(midi.trackNames.get(track)) || GM_NAMES[program] || instrumentLabel(program)
    // У MIDI висоти — те, що звучить: партія звучить як записано, без типового для інструмента
    // зсуву (контрабас і бас-гітари інакше грали б ще на октаву нижче: 28 → 16, E0), і з
    // будь-яким іншим інструментом у мікшері чи властивостях — теж (concert).
    parts.push({ id: `P${parts.length + 1}`, name, program, sounds: 0, concert: true, staves: [{ clef }] })
    const notes = legato(list.map((n) => ({ start: q(n.start), end: Math.max(q(n.end), q(n.start) + grid), key: n.key })), div)
    const voices = splitVoices(notes)
    if (k === melodyKey) attachLyrics(voices[0], lyrics.map((l) => ({ ...l, tick: q(l.tick) })))
    staffVoices.push(voices)
  }

  // Такти — за розмірами з файлу (їх може бути кілька).
  const segs = timeSegments(midi.times, div)
  const last = Math.max(0, ...staffVoices.flat(2).map((n) => n.end))
  // Нотні програми часто пишуть затакт окремим розміром: 1/4, а далі 4/4.
  // Такий перший розмір — не розмір пʼєси, а довжина затакту.
  let pickup = 0
  if (segs.length > 1 && segs[1].tick > 0 && segs[1].tick <= segs[0].ticks && segs[0].ticks < segs[1].ticks) {
    pickup = segs[1].tick
    segs.shift()
    segs[0].tick = 0
  }
  const main = segs[0]
  // Затакт без підказки з файлу: де сильна доля — за тим, куди падають довгі ноти мелодії.
  // Але не тоді, коли риски вже задано самим файлом: наступний розмір стоїть рівно
  // на рисці першого (хорал «15/4, 5/2, 18/4…»). Вгаданий затакт там лише
  // зсуває риски, і перший такт розміру обрізається посередині.
  const barsFromFile = segs.length > 1 && (segs[1].tick - segs[0].tick) % main.ticks === 0
  if (!pickup && !barsFromFile) pickup = guessPickup(staffVoices[0]?.[0] ?? [], main.ticks, beatTicks(parseTime(main.text), div))
  // Розміри-уламки (див. meterFragments): «3/4, 1/4» на межі куплетів караоке посеред
  // 4/4, «1/8» між фразами — неповні такти, а не зміна розміру. Лише в караоке
  // (.kar: текстові події «@T», «@L»…): у MIDI з нотних програм зміни розміру справжні.
  const karaoke = midi.texts.some((t) => t.text.startsWith("@"))
  const fragments = karaoke
    ? meterFragments(
        segs.map((s, i) => {
          const start = i === 0 ? pickup : s.tick
          const end = segs[i + 1]?.tick ?? Math.max(last, start + s.ticks)
          return { len: s.ticks, total: Math.max(0, end - start), text: s.text }
        }),
      )
    : segs.map(() => false)
  const bounds: [number, number][] = []
  const timeAt = new Map<number, string>()
  const shortBars = new Set<number>()
  if (pickup) bounds.push([0, pickup])
  let t = pickup
  let printed = main.text
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]
    const prev = segs[i - 1]
    const next = segs[i + 1]
    const until = next?.tick ?? Number.POSITIVE_INFINITY
    // Караоке-MIDI вставляє перед кожним куплетом коротенький такт (1/8 у 6/8)
    // і одразу вертає розмір. Це затакт повтору, а не зміна розміру: такт
    // лишаємо коротким, але напису розміру не друкуємо.
    const filler =
      fragments[i] || (i > 0 && !!prev && !!next && next.text === prev.text && seg.ticks < prev.ticks && next.tick - seg.tick <= seg.ticks)
    if (i > 0) {
      t = Math.max(t, seg.tick)
      if (!filler && seg.text !== printed) {
        timeAt.set(bounds.length, seg.text)
        printed = seg.text
      }
    }
    const from = bounds.length
    while (t < until && (t < last || !bounds.length)) {
      const to = Math.min(t + seg.ticks, until)
      // Наступний розмір прийшов посеред такту — такт коротший за розмір. Він
      // лишається коротким (інакше доводка доповнила б його паузами — тиша, якої немає).
      if (to - t < seg.ticks) shortBars.add(bounds.length)
      bounds.push([t, to])
      t = to
    }
    if (filler) for (let k = from; k < bounds.length; k++) shortBars.add(k)
  }
  const count = bounds.length
  const measures: NotaMeasure[] = Array.from({ length: count }, () => ({ s: [] }))
  if (pickup) measures[0].pickup = true
  measures[0].key = key
  measures[0].mode = mode
  measures[0].time = main.text
  if (bpm) measures[0].tempo = { bpm, beat: "4" }
  for (const [mi, text] of timeAt) if (measures[mi] && mi > 0) measures[mi].time = text
  for (const mi of shortBars) if (measures[mi]) measures[mi].pickup = true
  // Неповний такт без нот — паузами точної довжини: «пауза на весь такт» там
  // розтягнулася б на цілий такт розміру.
  const emptyBar = (m: number, hidden: boolean): NotaEvent[] => {
    if (!measures[m].pickup) return [{ d: "m", r: true, ...(hidden ? { hide: true } : {}) } as RestEvent]
    const [from, to] = bounds[m]
    return alignedDurations(frac(0), toFrac(to - from)).map((d) => ({ d: formatDur(d), r: true, ...(hidden ? { hide: true } : {}) }) as RestEvent)
  }

  staffVoices.forEach((voices, s) => {
    for (let m = 0; m < count; m++) measures[m].s[s] = { v: [] }
    voices.forEach((voice, vi) => {
      for (let m = 0; m < count; m++) {
        const [from, to] = bounds[m]
        let events = measureEvents(voice, from, to, key, mode, toFrac, vi > 0)
        if (vi > 0 && events.every((e) => "r" in e)) continue
        if (events.length === 1 && "r" in events[0] && events[0].d === "m") events = emptyBar(m, vi > 0)
        measures[m].s[s].v[vi] = events
      }
    })
    for (let m = 0; m < count; m++) {
      const sm = measures[m].s[s]
      if (!sm.v[0]) sm.v[0] = emptyBar(m, false)
      sm.v = sm.v.filter(Boolean)
    }
  })

  return {
    nota: NOTA_VERSION,
    meta: { title: opts.title?.trim() || "Без назви", ...(lyrics.length ? { lang: /[іїєґ]/i.test(lyrics.map((l) => l.text).join("")) ? "uk" : "ru" } : {}) },
    parts,
    measures,
  }
}

/**
 * Ноти, переведені з MIDI до того, як importMidi став ставити sounds: 0: у партіях поля
 * немає, і контрабас чи бас-гітара звучали на октаву нижче, ніж у самому MIDI. Висоти в них
 * такі, що звучать, тож партії без sounds — «звучить як записано» (sounds: 0, concert).
 * Викликає сайт, коли читає твір із джерелом «midi» (lib/nota-store.ts), — без переписування бази.
 *
 * Лише партії БЕЗ sounds: явно задане не чіпаємо. Партії, які додали в редакторі (і нові
 * партитури в ньому), sounds мають завжди (lib/nota/edit.ts), тож ця здогадка їх не
 * зачіпає: раніше контрабас, доданий руками до твору з MIDI, після збереження ставав
 * «як записано» і грав октавою вище, ніж до збереження.
 */
export function soundsAsWritten(doc: NotaDoc): NotaDoc {
  if (doc.parts.every((p) => p.kit || p.sounds !== undefined)) return doc
  return { ...doc, parts: doc.parts.map((p) => (p.kit || p.sounds !== undefined ? p : { ...p, sounds: 0, concert: true })) }
}

/**
 * Розміри з MIDI: хибні відкидаємо, однакові поспіль зливаємо. Якщо на
 * початку розміру немає — 4/4.
 */
function timeSegments(times: { tick: number; num: number; den: number }[], div: number): { tick: number; text: string; ticks: number }[] {
  const out: { tick: number; text: string; ticks: number }[] = []
  for (const t of [...times].sort((a, b) => a.tick - b.tick)) {
    if (!Number.isFinite(t.num) || !Number.isFinite(t.den) || t.num < 1 || t.den < 1 || t.num > 32) continue
    const text = `${t.num}/${t.den}`
    if (out.length && out[out.length - 1].text === text) continue
    const len = measureLength(parseTime(text))
    out.push({ tick: Math.max(0, Math.round(t.tick)), text, ticks: Math.max(1, Math.round((len.n * div * 4) / len.d)) })
  }
  if (!out.length || out[0].tick > 0) out.unshift({ tick: 0, text: "4/4", ticks: div * 4 })
  return out
}

/** Тривалість долі в тіках (у 6/8 — чверть з крапкою). */
function beatTicks(ts: { beats: number; unit: number }, div: number): number {
  const compound = ts.unit >= 8 && ts.beats % 3 === 0 && ts.beats > 3
  return Math.round(((compound ? 3 : 1) * div * 4) / ts.unit)
}

/**
 * Ноти в MIDI звучать не впритул (виконавець «дихає»): кінець, що не дотягує
 * до наступної ноти на трохи, — дотягуємо; остання нота добирає до долі.
 */
function legato<T extends { start: number; end: number; key: number }>(notes: T[], div: number): T[] {
  const starts = [...new Set(notes.map((n) => n.start))].sort((a, b) => a - b)
  return notes.map((n) => {
    const next = starts.find((t) => t > n.start)
    const len = n.end - n.start
    if (next !== undefined && next > n.end && next - n.end <= Math.max(div / 4, len * 0.3)) return { ...n, end: next }
    if (next === undefined) {
      // Остання нота: до найближчої долі (чверті), якщо бракує небагато.
      const beat = div
      const up = Math.ceil(n.end / beat) * beat
      if (up - n.end <= Math.max(div / 4, len * 0.3)) return { ...n, end: up }
    }
    return n
  })
}

/**
 * Затакт (у тіках, 0 — немає): зсув тактових рисок, при якому на сильні
 * долі падає найбільше довгих нот мелодії. Беремо лише помітно кращий.
 */
function guessPickup(melody: QNote[], mTicks: number, beat: number): number {
  if (melody.length < 8 || mTicks <= beat) return 0
  // Сильна доля важить 1, середина парного такту — 0,9 (у 4/4 третя доля теж опорна).
  const beats = Math.round(mTicks / beat)
  const half = beats % 2 === 0 ? (beats / 2) * beat : -1
  const score = (offset: number) => {
    let sum = 0
    for (const n of melody) {
      const pos = (((n.start - offset) % mTicks) + mTicks) % mTicks
      if (pos === 0) sum += n.end - n.start
      else if (pos === half) sum += 0.9 * (n.end - n.start)
    }
    return sum
  }
  const base = score(0)
  let best = 0
  let bestScore = base
  // За рівних (у межах 3 %) — коротший затакт: у гімнах це зазвичай одна доля.
  for (let o = beat; o < mTicks; o += beat) {
    const sc = score(o)
    if (sc > bestScore * 1.03) {
      bestScore = sc
      best = o
    }
  }
  // Перша нота мусить стояти в затакті, а новий поділ — бути помітно кращим.
  if (!best || bestScore < base * 1.1) return 0
  const firstStart = melody[0]?.start ?? 0
  return firstStart < best ? best : 0
}

function avg(list: MidiNote[]): number {
  return list.reduce((n, x) => n + x.key, 0) / Math.max(1, list.length)
}


/**
 * Розкласти ноти нотоносця на голоси: одночасні з однаковим кінцем — акорд;
 * те, що накладається, — у наступний голос (не більше двох).
 */
function splitVoices(notes: { start: number; end: number; key: number; dk?: number }[]): QNote[][] {
  const chords: QNote[] = []
  for (const n of notes) {
    const same = chords.find((c) => c.start === n.start && c.end === n.end)
    // Той самий ударний двічі в одну мить (із двох доріжок) — один удар.
    if (same && same.keys.includes(n.key) && (same.dk?.[n.key] ?? undefined) === n.dk) continue
    if (same) same.keys.push(n.key)
    else chords.push({ start: n.start, end: n.end, keys: [n.key] })
    if (n.dk !== undefined) {
      const c = same ?? chords[chords.length - 1]
      ;(c.dk ??= {})[n.key] = n.dk
    }
  }
  chords.sort((a, b) => a.start - b.start || Math.max(...b.keys) - Math.max(...a.keys))
  const voices: QNote[][] = [[], []]
  for (const c of chords) {
    const v0 = voices[0]
    const last0 = v0[v0.length - 1]
    if (!last0 || last0.end <= c.start) {
      v0.push(c)
      continue
    }
    const v1 = voices[1]
    const last1 = v1[v1.length - 1]
    if (!last1 || last1.end <= c.start) {
      v1.push(c)
      continue
    }
    // Третій голос не пишемо: вкорочуємо попередню ноту першого голосу.
    last0.end = c.start
    if (last0.end <= last0.start) v0.pop()
    v0.push(c)
  }
  return voices.filter((v, i) => i === 0 || v.length)
}

/** Події голосу в межах такту [from, to): ноти через риску — під лігою, дірки — паузи. */
function measureEvents(voice: QNote[], from: number, to: number, key: number, mode: "major" | "minor", toFrac: (t: number) => Frac, hidden: boolean): NotaEvent[] {
  const out: NotaEvent[] = []
  let pos = from
  const rest = (a: number, b: number) => {
    for (const d of alignedDurations(toFrac(a - from), toFrac(b - from))) out.push({ d: formatDur(d), r: true, ...(hidden ? { hide: true } : {}) } as RestEvent)
  }
  for (const n of voice) {
    if (n.end <= from || n.start >= to) continue
    const a = Math.max(n.start, from)
    const b = Math.min(n.end, to)
    if (a > pos) rest(pos, a)
    if (a < pos) continue
    const tieOut = n.end > to
    const pieces = durOfValue(sub(toFrac(b), toFrac(a))) ? [durOfValue(sub(toFrac(b), toFrac(a)))!] : alignedDurations(toFrac(a - from), toFrac(b - from))
    pieces.forEach((d, i) => {
      const lastPiece = i === pieces.length - 1
      const tie = !lastPiece || tieOut
      const sorted = [...n.keys].sort((x, y) => x - y)
      const ev: NoteEvent = { d: formatDur(d), n: sorted.map((k) => spellKey(k, key, mode) + (tie ? "~" : "")) }
      if (n.dk) ev.dk = sorted.map((k) => n.dk![k] ?? null)
      if (i === 0 && a === n.start && n.lyric) ev.l = [n.lyric]
      out.push(ev)
    })
    pos = b
  }
  if (pos < to) rest(pos, to)
  // Порожній такт — пауза на весь такт.
  if (out.every((e) => "r" in e)) return [{ d: "m", r: true, ...(hidden ? { hide: true } : {}) }]
  return out
}

type KarSyllable = { tick: number; text: string }

/**
 * Караоке-слова (.kar): текстові події, «/» — новий рядок, «\» — нова
 * строфа, «@…» — службові. Склад без пробілу перед наступним — середина
 * слова (стане «Сла-»).
 */
function karaokeSyllables(texts: MidiText[]): KarSyllable[] {
  const lyricType = texts.some((t) => t.type === 0x05) ? 0x05 : 0x01
  const raw = texts
    .filter((t) => t.type === lyricType && t.text && !t.text.startsWith("@") && !/KarMaker|www\.|http/i.test(t.text))
    .sort((a, b) => a.tick - b.tick)
  const out: KarSyllable[] = []
  raw.forEach((t, i) => {
    const text = t.text.replace(/^[\\/]+/, " ").replace(/[\r\n]+/g, " ")
    const clean = text.replace(/[^\p{L}\p{N}\p{P}\p{Zs}'’-]/gu, "")
    if (!clean.trim()) return
    const next = raw[i + 1]?.text.replace(/^[\\/]+/, " ") ?? " "
    const wordGoesOn = !/\s$/.test(clean) && !/^\s/.test(next) && !/^[\\/]/.test(raw[i + 1]?.text ?? "/")
    const word = clean.trim().replace(/-$/, "")
    out.push({ tick: t.tick, text: wordGoesOn ? `${word}-` : word })
  })
  return out
}

function attachLyrics(voice: QNote[] | undefined, syl: KarSyllable[]) {
  if (!voice) return
  let k = 0
  for (const n of voice) {
    while (k < syl.length && syl[k].tick < n.start) k++
    if (k < syl.length && syl[k].tick >= n.start && syl[k].tick < n.end) {
      n.lyric = syl[k].text
      k++
    }
  }
}

