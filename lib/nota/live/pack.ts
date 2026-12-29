/**
 * Пакет живих нот одного інструмента (tools/sound/live/pack.py): записи цілих виконань, стиснені Opus, і таблиця нот.
 * Тут — читання пакета й розпаковування потрібних місць записів: рушій (engine.ts) просить «відліки a…b запису n».
 *
 * Запис не переробляється: Opus 96 кбіт/с повертає той самий звук (рівні по смугах збігаються з вихідним записом до
 * 0,01 дБ — заміряно 26.12); розпаковується лише те, що зараз грає.
 */
import { openParts, type PartFile, type ReadOptions, type Span } from "../parts"
import { REC_SR, type Room, type Source, type Unit } from "./engine"
import type { Pluck } from "./pluck"

export type PackHead = {
  inst: string
  sr: number
  /** Відліків у пакеті Opus (20 мс) і скільки пакетів «розгону» треба розпаковувачу перед потрібним місцем. */
  frame: number
  roll: number
  kbps: number
  /** Нижче цієї частоти в інструмента нот немає. */
  low: number
  lev0: number
  base0: number
  tune: number
  /** Набори записів: звичайний стрій, надбавка до ціни (0 — основний), чиї записи й на яких умовах. */
  grps: Record<string, { tune: number; prior: number; source: string }>
  rooms: [number, number, number, number, number][]
  /** tune, take — лише у щипкових: стрій запису (центи) і номер виконання (записи струн одного виконання). */
  recs: { id: string; grp: string; base: number; pre: number; n: number; len: number; tune?: number; take?: number }[]
  units: Record<string, (number | null)[]>
  /** «pluck» — щипкові: ноти струн цілими ударами (pluck.ts; tools/sound/live/guitar_pack.py); немає — engine.ts. */
  mode?: "pluck"
  /** Щипкові: чи записано кожну струну окремо і звичайна гучність ноти [струна][струн в ударі − 1], дБ. */
  strings?: boolean
  typ?: number[][]
}

/** Розпаковувач Opus: пакети → відліки (моно, 48 кГц). Стан тягнеться від пакета до пакета. */
export interface Decoder {
  decode(packets: Uint8Array[]): Float32Array
}

/** Розпаковані секунди записів: спільні для всіх пакетів, найдавніші викидаються. */
export class Blocks {
  private readonly map = new Map<string, Float32Array>()
  constructor(public limit = 600) {}
  get(key: string): Float32Array | undefined {
    const v = this.map.get(key)
    if (v) {
      this.map.delete(key)
      this.map.set(key, v)
    }
    return v
  }
  has(key: string): boolean {
    return this.map.has(key)
  }
  set(key: string, v: Float32Array): void {
    this.map.set(key, v)
    while (this.map.size > this.limit) this.map.delete(this.map.keys().next().value as string)
  }
}

/** Пакетів Opus у блоці розпакованого звуку: 1 с; у щипкових 0,5 с — їхні ноти короткі й розкидані по записах. */
const BLOCK = 50
const BLOCK_PLUCK = 25
/** Пакетів у шматку, яким пакет докачується (0,5 с): стільки ж іде на розгін розпаковувача. */
const PIECE = 25
/** Стільки пакета читається першим: у цьому — довжина його таблиць, а в менших — і самі таблиці. */
const HEAD = 256 * 1024

export class Pack implements Source {
  readonly head: PackHead
  /** Ноти пакета: units — смички, духові, голоси (engine.ts), plucks — щипкові (pluck.ts); одне з двох порожнє. */
  readonly units: Unit[]
  readonly plucks: Pluck[]
  readonly rooms: Room[]
  /** Пакетів у блоці й скільки їх розпакувати перед блоком, щоб розпаковувач розігнався. */
  private readonly block: number
  private readonly lead: number
  /** Де в файлі лежить кожен пакет Opus кожного запису. */
  private readonly offs: Uint32Array[]
  private readonly data: Uint8Array
  /** Докачані шматки (запис × 65536 + шматок) і ті, що в дорозі, — коли пакет не весь (file). */
  private readonly pieces = new Map<number, Uint8Array>()
  private readonly coming = new Map<number, Promise<void>>()

  /**
   * bytes — увесь файл пакета або, коли є file, — його початок із таблицями: тоді записи докачуються, коли знадобляться
   * (load). id — щоб розпаковані блоки різних інструментів не плутались у спільному сховищі.
   */
  constructor(
    bytes: Uint8Array,
    private readonly decoder: Decoder,
    private readonly blocks: Blocks,
    private readonly id: string,
    private readonly file: PartFile | null = null,
  ) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== "NLP1") throw new Error("не пакет живих нот")
    const jl = dv.getUint32(4, true)
    const tl = dv.getUint32(8, true)
    this.head = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + jl))) as PackHead
    if (this.head.sr !== REC_SR) throw new Error("пакет живих нот: інша частота запису")
    let at = 12 + jl + tl
    let t = 12 + jl
    this.offs = this.head.recs.map((r) => {
      const o = new Uint32Array(r.n + 1)
      for (let i = 0; i < r.n; i++) {
        o[i] = at
        at += dv.getUint16(t, true)
        t += 2
      }
      o[r.n] = at
      return o
    })
    this.data = bytes
    const pluck = this.head.mode === "pluck"
    this.block = pluck ? BLOCK_PLUCK : BLOCK
    // розгін: розпаковувач сходиться до безперервного розпакування на ~6 дБ за пакет — 25 пакетів дають −139 дБ
    this.lead = pluck ? this.head.roll : Math.max(this.head.roll, 25)
    const c = this.head.units
    const n = c.p.length
    const num = (k: string, i: number) => c[k][i] as number
    this.units = pluck ? [] : new Array(n)
    this.plucks = pluck ? this.readPlucks() : []
    for (let i = 0; i < this.units.length; i++) {
      const rec = num("rec", i)
      const r = this.head.recs[rec]
      const g = this.head.grps[r.grp]
      this.units[i] = {
        rec, grp: r.grp, p: num("p", i), t: num("t", i), d: num("d", i), s: num("s", i), e: num("e", i), on: num("on", i), hold: num("hold", i),
        g0: num("g0", i), g1: num("g1", i), jp: !!c.jp[i], jn: !!c.jn[i], dip: num("dip", i), dipn: c.dipn[i], ip: c.ip[i], inn: c.inn[i],
        tune: num("tune", i), lev: num("lev", i), base: r.base, cen: num("cen", i), dirt: num("dirt", i), wave: num("wave", i), alien: num("alien", i),
        tune0: g?.tune ?? this.head.tune, prior: g?.prior ?? 0,
      }
    }
    this.rooms = this.head.rooms.map(([rec, f0, f1, lev, base]) => ({ rec, f0, f1, lev, base }))
  }

  /** Ноти щипкових: миті в таблиці — мілісекунди (hit) і відстані від удару, гучність — десяті дБ, стрій — центи. */
  private readPlucks(): Pluck[] {
    const { recs, units: c } = this.head
    return c.p.map((p, i) => {
      const num = (k: string) => c[k][i] as number
      const r = recs[num("rec")]
      const hit = num("hit") / 1000
      return {
        rec: num("rec"), take: r.take ?? num("rec"), grp: r.grp, str: num("str"), p: p as number, hit, hold: hit + num("hold") / 1000, e: hit + num("e") / 1000, cut: !!num("cut"),
        g0: hit - num("g0") / 1000, g1: hit + (num("e") + num("g1")) / 1000, lev: num("lev") / 10, base: r.base, tune: num("tune"), tune0: r.tune ?? this.head.tune,
        slide: num("slide"), pure: num("pure") / 1000, jump: num("jump"), strum: num("strum"), n: num("n"), off: num("off") / 1000, dir: num("dir"),
      }
    })
  }

  /**
   * Відкрити пакет: з сервера, що дає файли шматками (сайт), — лише таблиці, а записи — за потреби; інакше — весь
   * файл (програма читає його з диска).
   */
  static async open(url: string, decoder: Decoder, blocks: Blocks): Promise<Pack> {
    const o = await openParts(url, HEAD)
    if ("whole" in o) return new Pack(new Uint8Array(o.whole), decoder, blocks, url)
    const { file } = o
    const dv = new DataView(o.head.buffer, o.head.byteOffset, o.head.byteLength)
    const size = 12 + dv.getUint32(4, true) + dv.getUint32(8, true)
    let head = o.head
    if (size > head.byteLength) {
      if (size > file.size) throw new Error("не пакет живих нот")
      const [rest] = await file.read([[head.byteLength, size]], { soon: true })
      head = new Uint8Array(size)
      head.set(o.head)
      head.set(rest, o.head.byteLength)
    }
    return new Pack(head, decoder, blocks, url, file)
  }

  /** Чи пакет докачується: перш ніж рахувати звук, потрібні місця записів треба отримати (load). */
  get remote(): boolean {
    return this.file !== null
  }

  frames(rec: number): number {
    return this.head.recs[rec].len
  }

  /** Блоки розпакованого звуку, у яких лежать відліки a…b запису. */
  private range(rec: number, a: number, b: number): [number, number] | null {
    const { frame } = this.head
    const r = this.head.recs[rec]
    const a1 = Math.min(Math.max(0, a), r.len)
    const b1 = Math.min(Math.max(a1, b), r.len)
    return b1 <= a1 ? null : [Math.floor((a1 + r.pre) / frame / this.block), Math.floor((b1 - 1 + r.pre) / frame / this.block)]
  }

  /** Шматки, без яких ці відліки не розпакувати: самі блоки й розгін перед першим. */
  private piecesFor(spans: readonly (readonly [number, number, number])[]): Set<number> {
    const out = new Set<number>()
    if (!this.file) return out
    for (const [rec, a, b] of spans) {
      const at = this.range(rec, a, b)
      if (!at) continue
      const last = Math.floor((this.head.recs[rec].n - 1) / PIECE)
      const k = this.block / PIECE
      for (let p = Math.max(0, at[0] * k - 1); p <= Math.min(last, (at[1] + 1) * k - 1); p++) if (!this.pieces.has(rec * 65536 + p)) out.add(rec * 65536 + p)
    }
    return out
  }

  private pieceSpan(key: number): Span {
    const offs = this.offs[Math.floor(key / 65536)]
    const p = (key % 65536) * PIECE
    return [offs[p], offs[Math.min(offs.length - 1, p + PIECE)]]
  }

  /** Чи все для цих відліків уже тут — можна розпаковувати (prepare, cut). */
  has(spans: readonly (readonly [number, number, number])[]): boolean {
    return this.piecesFor(spans).size === 0
  }

  /** Скільки байтів треба докачати для цих відліків. */
  missing(spans: readonly (readonly [number, number, number])[]): number {
    let n = 0
    for (const key of this.piecesFor(spans)) {
      const [a, b] = this.pieceSpan(key)
      n += b - a
    }
    return n
  }

  /** Докачати все для цих відліків. */
  async load(spans: readonly (readonly [number, number, number])[], how?: ReadOptions): Promise<void> {
    const need = [...this.piecesFor(spans)]
    const fresh = need.filter((k) => !this.coming.has(k))
    if (fresh.length) {
      const job = this.file!.read(fresh.map((k) => this.pieceSpan(k)), how).then((got) => fresh.forEach((k, i) => void this.pieces.set(k, got[i])))
      for (const k of fresh) this.coming.set(k, job)
      const done = () => {
        for (const k of fresh) this.coming.delete(k)
      }
      job.then(done, done)
    }
    await Promise.all(new Set(need.map((k) => this.coming.get(k))))
  }

  /** Байти пакета Opus номер i запису. */
  private packet(rec: number, i: number): Uint8Array {
    const offs = this.offs[rec]
    if (!this.file) return this.data.subarray(offs[i], offs[i + 1])
    const p = Math.floor(i / PIECE)
    const piece = this.pieces.get(rec * 65536 + p)
    if (!piece) throw new Error("пакет живих нот: цього місця запису ще немає")
    const at = offs[p * PIECE]
    return piece.subarray(offs[i] - at, offs[i + 1] - at)
  }

  private key(rec: number, block: number): string {
    return `${this.id}:${rec}:${block}`
  }

  /** Розпакувати блоки b0…b1 запису (ті, яких іще немає): підряд, з розгоном перед першим. */
  private fill(rec: number, b0: number, b1: number): void {
    const { frame } = this.head
    const { block } = this
    const r = this.head.recs[rec]
    const offs = this.offs[rec]
    let b = b0
    while (b <= b1) {
      if (this.blocks.has(this.key(rec, b))) {
        b++
        continue
      }
      let last = b
      while (last < b1 && !this.blocks.has(this.key(rec, last + 1))) last++
      const from = Math.max(0, b * block - this.lead)
      const to = Math.min(r.n, (last + 1) * block)
      // пакети, яких у файлі немає (їх не торкається жодна нота), — тиша; розпаковувач після них розганяється наново
      const out = new Float32Array((to - b * block) * frame)
      let run: Uint8Array[] = []
      let runAt = 0
      const flush = (upTo: number) => {
        if (!run.length) return
        const pcm = this.decoder.decode(run)
        const skip = Math.max(0, b * block - runAt) * frame
        const dst = Math.max(0, runAt - b * block) * frame
        out.set(pcm.subarray(skip, Math.min(pcm.length, skip + (upTo - Math.max(runAt, b * block)) * frame)), dst)
        run = []
      }
      for (let i = from; i < to; i++) {
        if (offs[i + 1] === offs[i]) {
          flush(i)
          continue
        }
        if (!run.length) runAt = i
        run.push(this.packet(rec, i))
      }
      flush(to)
      for (let k = b; k <= last; k++) {
        const a = (k - b) * block * frame
        this.blocks.set(this.key(rec, k), out.slice(a, Math.min(out.length, a + block * frame)))
      }
      b = last + 1
    }
  }

  /** Розпакувати все потрібне для відліків [запис, від, до]. */
  prepare(spans: [number, number, number][]): void {
    for (const [rec, a, b] of spans) {
      const at = this.range(rec, a, b)
      if (at) this.fill(rec, at[0], at[1])
    }
  }

  cut(rec: number, a: number, b: number): Float32Array {
    const { frame } = this.head
    const r = this.head.recs[rec]
    a = Math.min(Math.max(0, a), r.len)
    b = Math.min(Math.max(a, b), r.len)
    const out = new Float32Array(b - a)
    if (b <= a) return out
    const size = this.block * frame
    // у потоці Opus звук зсунуто на pre відліків
    const s0 = a + r.pre
    const s1 = b + r.pre
    for (let k = Math.floor(s0 / size); k * size < s1; k++) {
      let blk = this.blocks.get(this.key(rec, k))
      if (!blk) {
        // сховище викинуло блок, поки рахувалась інша партія — розпакувати знову
        this.fill(rec, k, k)
        blk = this.blocks.get(this.key(rec, k))!
      }
      const from = Math.max(s0, k * size)
      const to = Math.min(s1, k * size + blk.length)
      if (to > from) out.set(blk.subarray(from - k * size, to - k * size), from - s0)
    }
    return out
  }
}
