/**
 * Банк записів — лише з тими записами, що прозвучать. Файл .sf3 — це записи окремих нот (стиснені, один за одним) і
 * таблиці: який пресет із яких записів складається, для яких клавіш і сил удару. Тут читаються самі таблиці, за нотами
 * п'єси вибираються потрібні записи, вони докачуються (parts.ts), і з них складається менший банк того самого вигляду.
 *
 * Записи не переробляються: ті самі байти, ті самі налаштування — нота звучить так само, як із цілого банку
 * (перевірка — tools/sound/bank-part-check.ts: кожна нота, кожен банк, порівняння з цілим).
 */
import { openParts, type PartFile, type ReadOptions, type Span } from "./parts"

/** Що прозвучить: пресет «банк:програма» (ударні — «128:набір») → ноти, клавіша × 128 + сила. */
export type SoundNotes = Map<string, Set<number>>

/** Пресет у ключах SoundNotes: номер банку (CC 0) і програма; ударні — банк 128. */
export const presetKey = (bank: number, program: number, kit = false): string => `${kit ? 128 : bank}:${program}`

export function addNote(to: SoundNotes, preset: string, key: number, velocity: number): void {
  let s = to.get(preset)
  if (!s) to.set(preset, (s = new Set()))
  s.add(key * 128 + velocity)
}

/**
 * Пресет, який синтезатор візьме замість того, якого немає в жодному банку (selectPatch у spessasynth_core; звіряє їх
 * tools/sound/bank-part-check.ts): інструмент — той самий номер програми з іншого банку, а немає й такого — найменший
 * номер, тобто рояль; набір ударних — перший із наборів. З будь-якої частини цих банків, де він є, вибір буде той самий.
 */
export function standIn(keys: Iterable<string>, key: string): string | undefined {
  const parts = (k: string) => k.split(":").map(Number)
  const [bank, program] = parts(key)
  const all = [...keys].map((k) => ({ k, kit: parts(k)[0] === 128, bank: parts(k)[0], program: parts(k)[1] }))
  all.sort((a, b) => Number(a.kit) - Number(b.kit) || a.program - b.program || a.bank - b.bank)
  return (all.find((x) => (bank === 128 ? x.kit : !x.kit && x.program === program)) ?? all[0])?.k
}

const scanned = new WeakMap<Uint8Array, SoundNotes>()
/** Які ноти якими пресетами грає MIDI (усі доріжки разом, за часом: пресет каналу — той, що стоїть на ту мить). */
export function notesInMidi(bytes: Uint8Array): SoundNotes {
  let notes = scanned.get(bytes)
  if (!notes) scanned.set(bytes, (notes = scan(bytes)))
  return notes
}

/** Подія ноти, зміни інструмента чи банку: kind — старші чотири біти байта стану. */
type SoundEvent = { tick: number; n: number; ch: number; kind: number; a: number; b: number }

/** Те саме для вже розібраного MIDI (BasicMIDI синтезатора); silent — канали, яких не чути. */
export function notesInTracks(tracks: readonly { events: readonly { ticks: number; statusByte: number; data: ArrayLike<number> }[] }[], silent: ReadonlySet<number> = new Set()): SoundNotes {
  const events: SoundEvent[] = []
  for (const t of tracks)
    for (const e of t.events) {
      const kind = e.statusByte >> 4
      const ch = e.statusByte & 15
      const [a, b] = [e.data[0] ?? 0, e.data[1] ?? 0]
      if (!silent.has(ch) && (kind === 9 ? b > 0 : kind === 12 || (kind === 11 && a === 0))) events.push({ tick: e.ticks, n: events.length, ch, kind, a, b })
    }
  return presetNotes(events)
}

function scan(bytes: Uint8Array): SoundNotes {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const events: SoundEvent[] = []
  let at = 8 + dv.getUint32(4)
  let n = 0
  while (at + 8 <= bytes.length) {
    const track = dv.getUint32(at) === 0x4d54726b // "MTrk"
    const end = Math.min(bytes.length, at + 8 + dv.getUint32(at + 4))
    let p = at + 8
    at = end
    if (!track) continue
    let tick = 0
    let status = 0
    let port = 0
    const num = () => {
      let v = 0
      let c: number
      do {
        c = bytes[p++]
        v = v * 128 + (c & 127)
      } while (c & 128 && p < end)
      return v
    }
    while (p < end) {
      tick += num()
      let s = bytes[p]
      if (s & 128) p++
      else s = status
      if (s === 0xff) {
        const type = bytes[p++]
        const len = num()
        if (type === 0x21 && len) port = bytes[p]
        p += len
        continue
      }
      if (s === 0xf0 || s === 0xf7) {
        const len = num()
        p += len
        continue
      }
      status = s
      const kind = s >> 4
      const a = bytes[p++]
      const b = kind === 12 || kind === 13 ? 0 : bytes[p++]
      if (kind === 9 ? b > 0 : kind === 12 || (kind === 11 && a === 0)) events.push({ tick, n: n++, ch: port * 16 + (s & 15), kind, a, b })
    }
  }
  return presetNotes(events)
}

/** Ноти за пресетами: у кожного каналу — той, що стоїть на ту мить. */
function presetNotes(events: SoundEvent[]): SoundNotes {
  const out: SoundNotes = new Map()
  events.sort((x, y) => x.tick - y.tick || x.n - y.n)
  const bank = new Map<number, number>()
  const program = new Map<number, number>()
  for (const e of events) {
    if (e.kind === 11) bank.set(e.ch, e.b)
    else if (e.kind === 12) program.set(e.ch, e.a)
    else addNote(out, presetKey(bank.get(e.ch) ?? 0, program.get(e.ch) ?? 0, (e.ch & 15) === 9), e.a, e.b)
  }
  return out
}

/** Початок файла, якого вистачає на опис банку перед записами. */
const HEAD = 8 * 1024
/** Менший банк простіше взяти цілим: таблиці й дороги до сервера коштували б стільки ж. */
const SMALL = 600 * 1024

/** Довший опис — уже не опис: такий файл беремо цілим. */
const INFO_MAX = 512 * 1024

/**
 * Опис банку без розширених таблиць (LIST xdta — у банку «Концертний рояль» пісенника). У них — кінці назв, довших за 20
 * літер, і старші біти номерів, якщо рядків у таблицях понад 65 535. Назв синтезатор не питає; а є старші біти — null:
 * такого банку шматками не складаємо.
 */
function plainInfo(info: Uint8Array): Uint8Array | null {
  const dv = new DataView(info.buffer, info.byteOffset, info.byteLength)
  for (let q = 12; q + 8 <= info.length; ) {
    const size = dv.getUint32(q + 4, true)
    const end = q + 8 + size + (size & 1)
    if (dec(info, q) !== "LIST") {
      q = end
      continue
    }
    if (dec(info, q + 8) !== "xdta" || end > info.length) return null
    for (let p = q + 12; p + 8 <= end; ) {
      const bytes = dv.getUint32(p + 4, true)
      /** Рядок таблиці й скільки в ньому займає назва. */
      const [row, name] = { phdr: [38, 20], inst: [22, 20], shdr: [46, 20] }[dec(info, p)] ?? [4, 0]
      for (let i = 0; i < bytes; i++) if (i % row >= name && info[p + 8 + i]) return null
      p += 8 + bytes + (bytes & 1)
    }
    const rest = new Uint8Array(info.length - (end - q))
    rest.set(info.subarray(0, q))
    rest.set(info.subarray(end), q)
    new DataView(rest.buffer).setUint32(4, rest.length - 8, true)
    return plainInfo(rest)
  }
  return info
}

type Zone = { k0: number; k1: number; v0: number; v1: number; /** запис чи інструмент */ of: number; /** номер у таблиці */ bag: number }
type Table = { at: number; size: number }

const dec = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3])

export class PartBank {
  /** Опис банку (LIST INFO) — у новий файл без змін. */
  private readonly info: Uint8Array
  private readonly t: Uint8Array
  private readonly dv: DataView
  private readonly tables: Record<string, Table>
  private readonly presets: { key: string; zones: Zone[]; global: number }[]
  private readonly instruments: { zones: Zone[]; global: number }[]
  /** Записи, що вже тут: номер → байти й номер докачування, яким прийшов. */
  private readonly have = new Map<number, { bytes: Uint8Array; load: number }>()
  /** Пресети, чиї ноти просили: номер → яким докачуванням. */
  private readonly used = new Map<number, number>()
  /** Скільки докачувань щось додали: банк, складений після останнього, — версія version. */
  version = 0

  private readonly file: PartFile
  /** Де у файлі лежать записи. */
  private readonly smpl: number

  /** tables — таблиці (LIST pdta) цілком. */
  private constructor(file: PartFile, info: Uint8Array, smpl: number, tables: Uint8Array) {
    this.file = file
    this.smpl = smpl
    this.info = info
    this.t = tables
    this.dv = new DataView(tables.buffer, tables.byteOffset, tables.byteLength)
    this.tables = {}
    for (let p = 12; p + 8 <= tables.length; ) {
      const size = this.dv.getUint32(p + 4, true)
      this.tables[dec(tables, p)] = { at: p + 8, size }
      p += 8 + size + (size & 1)
    }
    for (const k of ["phdr", "pbag", "pmod", "pgen", "inst", "ibag", "imod", "igen", "shdr"]) if (!this.tables[k]) throw new Error(`${file.url}: немає таблиці ${k}`)
    const zones = (bag: string, gen: string, a: number, e: number, link: number): { zones: Zone[]; global: number } => {
      const out: Zone[] = []
      let global = -1
      let gk = [0, 127]
      let gv = [0, 127]
      for (let z = a; z < e; z++) {
        const [g0, g1] = [this.u16(bag, z, 4, 0), this.u16(bag, z + 1, 4, 0)]
        let k: number[] | null = null
        let v: number[] | null = null
        let of = -1
        for (let g = g0; g < g1; g++) {
          const op = this.u16(gen, g, 4, 0)
          const x = this.u16(gen, g, 4, 2)
          if (op === 43) k = [x & 255, x >> 8]
          else if (op === 44) v = [x & 255, x >> 8]
          else if (op === link) of = x
        }
        if (of < 0) {
          // зона без запису — спільні налаштування всіх зон
          if (z === a) {
            global = z
            gk = k ?? gk
            gv = v ?? gv
          }
          continue
        }
        const [k0, k1] = k ?? gk
        const [v0, v1] = v ?? gv
        out.push({ k0, k1, v0, v1, of, bag: z })
      }
      return { zones: out, global }
    }
    this.instruments = Array.from({ length: this.rows("inst", 22) - 1 }, (_, i) => zones("ibag", "igen", this.u16("inst", i, 22, 20), this.u16("inst", i + 1, 22, 20), 53))
    this.presets = Array.from({ length: this.rows("phdr", 38) - 1 }, (_, i) => {
      const program = this.u16("phdr", i, 38, 20)
      const bank = this.u16("phdr", i, 38, 22)
      return { key: presetKey(bank, program, bank === 128), ...zones("pbag", "pgen", this.u16("phdr", i, 38, 24), this.u16("phdr", i + 1, 38, 24), 41) }
    })
  }

  private rows(t: string, row: number): number {
    return Math.floor(this.tables[t].size / row)
  }
  private u16(t: string, i: number, row: number, off: number): number {
    return this.dv.getUint16(this.tables[t].at + i * row + off, true)
  }
  private u32(t: string, i: number, row: number, off: number): number {
    return this.dv.getUint32(this.tables[t].at + i * row + off, true)
  }

  /**
   * Відкрити банк: таблиці, без записів. Весь файл (байти) — якщо сервер шматків не дає, банк малий або його вигляд
   * незвичний (тоді синтезатор читає його сам, як раніше).
   */
  static async open(url: string): Promise<PartBank | ArrayBuffer> {
    const o = await openParts(url, HEAD)
    if ("whole" in o) return o.whole
    const { file } = o
    let { head } = o
    // Копія: цілий банк синтезатор забирає собі, а прочитане ще зберігається в браузері.
    const all = async (): Promise<ArrayBuffer> => (await file.read([[0, file.size]], { soon: true }))[0].slice().buffer
    if (file.size < SMALL) return all()
    try {
      let dv = new DataView(head.buffer, head.byteOffset, head.byteLength)
      if (dec(head, 0) !== "RIFF" || dec(head, 8) !== "sfbk") return all()
      let info: Uint8Array | null = null
      for (let p = 12; p + 20 <= head.length; ) {
        const size = dv.getUint32(p + 4, true)
        if (dec(head, p) !== "LIST") break
        const kind = dec(head, p + 8)
        if (kind === "INFO") {
          const end = p + 8 + size + (size & 1)
          if (end > INFO_MAX) break
          // Опис довший за прочитаний початок — дочитати його разом із заголовком записів (20 байтів).
          if (end + 20 > head.length) {
            ;[head] = await file.read([[0, end + 20]], { soon: true })
            dv = new DataView(head.buffer, head.byteOffset, head.byteLength)
          }
          info = plainInfo(head.slice(p, end))
          if (!info) break
        } else if (kind === "sdta" && info) {
          if (dec(head, p + 12) !== "smpl") break
          const start = p + 20
          const from = p + 8 + size + (size & 1)
          const [tables] = await file.read([[from, file.size]], { soon: true })
          if (dec(tables, 0) !== "LIST" || dec(tables, 8) !== "pdta") break
          return new PartBank(file, info, start, tables)
        }
        p += 8 + size + (size & 1)
      }
    } catch (err) {
      if (!(err instanceof RangeError)) throw err
    }
    return all()
  }

  private get samples(): number {
    return this.rows("shdr", 46) - 1
  }

  /** Пресети банку («банк:програма»). */
  get keys(): string[] {
    return this.presets.map((p) => p.key)
  }

  /** Нестиснений запис (кілька коротких — удари нігтем по струнах): його місце — у відліках, а не в байтах. */
  private raw(i: number): boolean {
    return !(this.u16("shdr", i, 46, 44) & 16)
  }

  /** Де лежить запис у файлі. */
  private span(i: number): Span {
    const k = this.raw(i) ? 2 : 1
    return [this.smpl + k * this.u32("shdr", i, 46, 20), this.smpl + k * this.u32("shdr", i, 46, 24)]
  }

  /** Записи й пресети цих нот, яких не було в банку версії since (Infinity — яких іще зовсім немає). */
  private wanted(notes: SoundNotes, since = Infinity): { samples: number[]; presets: number[] } {
    const samples = new Set<number>()
    const presets: number[] = []
    const lacks = (load: number | undefined) => load === undefined || load > since
    this.presets.forEach((p, i) => {
      const own = notes.get(p.key)
      if (!own?.size) return
      if (lacks(this.used.get(i))) presets.push(i)
      for (const n of own) {
        const k = n >> 7
        const v = n & 127
        const hit = (z: Zone) => k >= z.k0 && k <= z.k1 && v >= z.v0 && v <= z.v1
        for (const z of p.zones) if (hit(z)) for (const iz of this.instruments[z.of].zones) if (hit(iz) && lacks(this.have.get(iz.of)?.load)) samples.add(iz.of)
      }
    })
    return { samples: [...samples].sort((a, b) => a - b), presets }
  }

  /** Скільки ще байтів треба цим нотам. */
  missing(notes: SoundNotes): number {
    return this.wanted(notes).samples.reduce((s, i) => s + this.span(i)[1] - this.span(i)[0], 0)
  }

  /** Докачати записи цих нот. */
  async load(notes: SoundNotes, how?: ReadOptions): Promise<void> {
    const { samples, presets } = this.wanted(notes)
    if (!samples.length && !presets.length) return
    const got = await this.file.read(samples.map((i) => this.span(i)), how)
    const load = ++this.version
    samples.forEach((s, i) => {
      if (!this.have.has(s)) this.have.set(s, { bytes: got[i], load })
    })
    for (const p of presets) if (!this.used.has(p)) this.used.set(p, load)
  }

  /** Чи вистачає цим нотам банку версії version (складеного build раніше): усе потрібне в ньому вже було. */
  enough(notes: SoundNotes, version: number): boolean {
    const { samples, presets } = this.wanted(notes, version)
    return !samples.length && !presets.length
  }

  /** Банк із того, що є: лише пресети, чиї ноти просили, і лише зони, чиї записи тут. */
  build(): ArrayBuffer {
    const { t } = this
    const list = [...this.have.keys()].sort((a, b) => a - b)
    const sampleNo = new Map(list.map((s, i) => [s, i]))
    const presets = [...this.used.keys()].sort((a, b) => a - b)
    const insts = [...new Set(presets.flatMap((p) => this.presets[p].zones.map((z) => z.of)))].sort((a, b) => a - b)
    const instNo = new Map(insts.map((x, i) => [x, i]))

    const row = (table: string, i: number, size: number) => t.slice(this.tables[table].at + i * size, this.tables[table].at + (i + 1) * size)
    const set16 = (b: Uint8Array, at: number, v: number) => {
      b[at] = v & 255
      b[at + 1] = v >> 8
    }
    const set32 = (b: Uint8Array, at: number, v: number) => {
      set16(b, at, v & 0xffff)
      set16(b, at + 2, v >>> 16)
    }
    /** Переписати зони: таблиці bag, mod і gen — лише вибрані рядки, посилання — на нові номери. */
    const zonesOut = (bagT: string, modT: string, genT: string, link: number, no: Map<number, number>) => {
      const bag: Uint8Array[] = []
      const mod: Uint8Array[] = []
      const gen: Uint8Array[] = []
      const mark = () => {
        const b = new Uint8Array(4)
        set16(b, 0, gen.length)
        set16(b, 2, mod.length)
        bag.push(b)
      }
      return {
        bag, mod, gen,
        count: () => bag.length,
        add: (z: number) => {
          mark()
          for (let i = this.u16(bagT, z, 4, 0); i < this.u16(bagT, z + 1, 4, 0); i++) {
            const g = row(genT, i, 4)
            if (this.u16(genT, i, 4, 0) === link) set16(g, 2, no.get(this.u16(genT, i, 4, 2))!)
            gen.push(g)
          }
          for (let i = this.u16(bagT, z, 4, 2); i < this.u16(bagT, z + 1, 4, 2); i++) mod.push(row(modT, i, 10))
        },
        end: () => {
          mark()
          gen.push(new Uint8Array(4))
          mod.push(new Uint8Array(10))
        },
      }
    }

    const pz = zonesOut("pbag", "pmod", "pgen", 41, instNo)
    const phdr = presets.map((p) => {
      const h = row("phdr", p, 38)
      set16(h, 24, pz.count())
      const { zones, global } = this.presets[p]
      if (global >= 0) pz.add(global)
      for (const z of zones) pz.add(z.bag)
      return h
    })
    const eop = row("phdr", this.presets.length, 38)
    set16(eop, 24, pz.count())
    phdr.push(eop)
    pz.end()

    const iz = zonesOut("ibag", "imod", "igen", 53, sampleNo)
    const inst = insts.map((x) => {
      const h = row("inst", x, 22)
      set16(h, 20, iz.count())
      const { zones, global } = this.instruments[x]
      if (global >= 0) iz.add(global)
      for (const z of zones) if (sampleNo.has(z.of)) iz.add(z.bag)
      return h
    })
    const eoi = row("inst", this.instruments.length, 22)
    set16(eoi, 20, iz.count())
    inst.push(eoi)
    iz.end()

    // Нестиснені записи — першими: їм потрібна парна адреса.
    const order = [...list.filter((s) => this.raw(s)), ...list.filter((s) => !this.raw(s))]
    const place = new Map<number, number>()
    let at = 0
    for (const s of order) {
      place.set(s, at)
      at += this.have.get(s)!.bytes.byteLength
    }
    const shdr = list.map((s) => {
      const h = row("shdr", s, 46)
      const from = place.get(s)!
      const to = from + this.have.get(s)!.bytes.byteLength
      if (this.raw(s)) {
        // Нестиснений: початок, кінець і петля — у відліках від початку всіх записів.
        const move = from / 2 - this.u32("shdr", s, 46, 20)
        set32(h, 20, from / 2)
        set32(h, 24, to / 2)
        for (const off of [28, 32]) set32(h, off, Math.max(0, this.u32("shdr", s, 46, off) + move))
      } else {
        // Петля стисненого запису лічиться від його початку — її не чіпаємо.
        set32(h, 20, from)
        set32(h, 24, to)
      }
      // Пара стереозапису — під новим номером.
      set16(h, 42, sampleNo.get(this.u16("shdr", s, 46, 42)) ?? 0)
      return h
    })
    shdr.push(row("shdr", this.samples, 46))

    const chunk = (id: string, parts: Uint8Array[], list = false): Uint8Array[] => {
      const size = parts.reduce((n, p) => n + p.byteLength, 0)
      const h = new Uint8Array(list ? 12 : 8)
      const name = list ? "LIST" : id
      for (let i = 0; i < 4; i++) h[i] = name.charCodeAt(i)
      set32(h, 4, size + (list ? 4 : 0))
      if (list) for (let i = 0; i < 4; i++) h[8 + i] = id.charCodeAt(i)
      return [h, ...parts, ...(size & 1 ? [new Uint8Array(1)] : [])]
    }
    const body = [
      this.info,
      ...chunk("sdta", chunk("smpl", order.map((s) => this.have.get(s)!.bytes)), true),
      ...chunk(
        "pdta",
        [
          ...chunk("phdr", phdr), ...chunk("pbag", pz.bag), ...chunk("pmod", pz.mod), ...chunk("pgen", pz.gen),
          ...chunk("inst", inst), ...chunk("ibag", iz.bag), ...chunk("imod", iz.mod), ...chunk("igen", iz.gen), ...chunk("shdr", shdr),
        ],
        true,
      ),
    ]
    const total = body.reduce((n, p) => n + p.byteLength, 0)
    const out = new Uint8Array(12 + total)
    out.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
    set32(out, 4, total + 4)
    out.set([0x73, 0x66, 0x62, 0x6b], 8) // sfbk
    let p = 12
    for (const b of body) {
      out.set(b, p)
      p += b.byteLength
    }
    return out.buffer
  }
}

const banks = new Map<string, Promise<PartBank | ArrayBuffer>>()

/**
 * Банк за адресою. Таблиці й докачані записи — спільні для всієї сторінки (гра, проба інструмента, звук у файл). Цілий
 * файл не тримається: кожному, хто просив, — свої байти (синтезатор забирає їх собі).
 */
export function openBank(url: string): Promise<PartBank | ArrayBuffer> {
  const known = banks.get(url)
  if (known) return known.then((b) => (b instanceof ArrayBuffer ? b.slice(0) : b))
  const p = PartBank.open(url)
  banks.set(url, p)
  const forget = () => banks.delete(url)
  p.then((b) => void (b instanceof ArrayBuffer && forget()), forget)
  return p
}

/** Пресети цілого банку («банк:програма»). */
export function presetsOf(bytes: ArrayBuffer): string[] {
  const b = new Uint8Array(bytes)
  const dv = new DataView(bytes)
  const out: string[] = []
  for (let p = 12; p + 12 <= b.length; ) {
    const size = dv.getUint32(p + 4, true)
    if (dec(b, p + 8) === "pdta")
      for (let q = p + 12; q + 8 <= p + 8 + size; ) {
        const n = dv.getUint32(q + 4, true)
        if (dec(b, q) === "phdr")
          for (let r = q + 8; r + 76 <= q + 8 + n; r += 38) {
            const bank = dv.getUint16(r + 22, true)
            out.push(presetKey(bank, dv.getUint16(r + 20, true), bank === 128))
          }
        q += 8 + n + (n & 1)
      }
    p += 8 + size + (size & 1)
  }
  return out
}
