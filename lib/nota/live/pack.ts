/**
 * Пакет живих нот одного інструмента (tools/sound/live/pack.py): записи цілих виконань, стиснені Opus, і таблиця нот.
 * Тут — читання пакета й розпаковування потрібних місць записів: рушій (engine.ts) просить «відліки a…b запису n».
 *
 * Запис не переробляється: Opus 96 кбіт/с повертає той самий звук (рівні по смугах збігаються з вихідним записом до
 * 0,01 дБ — заміряно 26.12); розпаковується лише те, що зараз грає.
 */
import { REC_SR, type Room, type Source, type Unit } from "./engine"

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
  recs: { id: string; grp: string; base: number; pre: number; n: number; len: number }[]
  units: Record<string, (number | null)[]>
}

/** Розпаковувач Opus: пакети → відліки (моно, 48 кГц). Стан тягнеться від пакета до пакета. */
export interface Decoder {
  decode(packets: Uint8Array[]): Float32Array
}

/** Розпаковані секунди записів: спільні для всіх пакетів, найдавніші викидаються. */
export class Blocks {
  private readonly map = new Map<string, Float32Array>()
  constructor(private readonly limit = 600) {}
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

/** Пакетів Opus у блоці розпакованого звуку (1 с). */
const BLOCK = 50

export class Pack implements Source {
  readonly head: PackHead
  readonly units: Unit[]
  readonly rooms: Room[]
  /** Де в файлі лежить кожен пакет Opus кожного запису. */
  private readonly offs: Uint32Array[]
  private readonly data: Uint8Array

  /**
   * bytes — увесь файл пакета. id — щоб розпаковані блоки різних інструментів не плутались у спільному сховищі.
   */
  constructor(
    bytes: Uint8Array,
    private readonly decoder: Decoder,
    private readonly blocks: Blocks,
    private readonly id: string,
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
    const c = this.head.units
    const n = c.p.length
    const num = (k: string, i: number) => c[k][i] as number
    this.units = new Array(n)
    for (let i = 0; i < n; i++) {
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

  frames(rec: number): number {
    return this.head.recs[rec].len
  }

  private key(rec: number, block: number): string {
    return `${this.id}:${rec}:${block}`
  }

  /** Розпакувати блоки b0…b1 запису (ті, яких іще немає): підряд, з розгоном перед першим. */
  private fill(rec: number, b0: number, b1: number): void {
    const { frame, roll } = this.head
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
      // розгін: розпаковувач сходиться до безперервного розпакування на ~6 дБ за пакет — 25 пакетів дають −139 дБ
      const from = Math.max(0, b * BLOCK - Math.max(roll, 25))
      const to = Math.min(r.n, (last + 1) * BLOCK)
      // пакети, яких у файлі немає (їх не торкається жодна нота), — тиша; розпаковувач після них розганяється наново
      const out = new Float32Array((to - b * BLOCK) * frame)
      let run: Uint8Array[] = []
      let runAt = 0
      const flush = (upTo: number) => {
        if (!run.length) return
        const pcm = this.decoder.decode(run)
        const skip = Math.max(0, b * BLOCK - runAt) * frame
        const dst = Math.max(0, runAt - b * BLOCK) * frame
        out.set(pcm.subarray(skip, Math.min(pcm.length, skip + (upTo - Math.max(runAt, b * BLOCK)) * frame)), dst)
        run = []
      }
      for (let i = from; i < to; i++) {
        if (offs[i + 1] === offs[i]) {
          flush(i)
          continue
        }
        if (!run.length) runAt = i
        run.push(this.data.subarray(offs[i], offs[i + 1]))
      }
      flush(to)
      for (let k = b; k <= last; k++) {
        const a = (k - b) * BLOCK * frame
        this.blocks.set(this.key(rec, k), out.slice(a, Math.min(out.length, a + BLOCK * frame)))
      }
      b = last + 1
    }
  }

  /** Розпакувати все потрібне для відліків [запис, від, до]. */
  prepare(spans: [number, number, number][]): void {
    const { frame } = this.head
    for (const [rec, a, b] of spans) {
      const r = this.head.recs[rec]
      const a1 = Math.min(Math.max(0, a), r.len)
      const b1 = Math.min(Math.max(a1, b), r.len)
      if (b1 <= a1) continue
      this.fill(rec, Math.floor((a1 + r.pre) / frame / BLOCK), Math.floor((b1 - 1 + r.pre) / frame / BLOCK))
    }
  }

  cut(rec: number, a: number, b: number): Float32Array {
    const { frame } = this.head
    const r = this.head.recs[rec]
    a = Math.min(Math.max(0, a), r.len)
    b = Math.min(Math.max(a, b), r.len)
    const out = new Float32Array(b - a)
    if (b <= a) return out
    const size = BLOCK * frame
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
