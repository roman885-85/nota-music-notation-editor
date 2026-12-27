// Звірка рушія програми (lib/nota/live/engine.ts) із пробою proto.py: та сама партія, ті самі записи, ті самі налаштування —
// звук має збігтися (різниця — лише округлення чисел).
//   node tools/scan-ts/run.mjs $PWD/tools/sound/live/parity.ts <pool.json> <назва партії> <refs.json> <SEC> <регексп джерела> <еталон.f32|-> [вихід.f32] [--lazy]
// Еталон — те, що proto.py пише з --dry (стерео f32, 48 кГц, найбільший відлік 0,5).
// --lazy — рахувати шматками, як у програмі (а не поспіль, як проба): різниця має бути нечутною.
import { closeSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs"
import { basename, dirname } from "node:path"
import { Corpus, Part, pick, pickRooms, protoDyn, TUNING, usual, isGood, type Room, type Source, type Target, type Unit } from "@/lib/nota/live/engine"
import { median } from "@/lib/nota/live/dsp"

type Raw = Record<string, any>

const [poolPath, name, refsPath, secArg, srcRe, refPath, outPath] = process.argv.slice(2)
const LAZY = process.argv.includes("--lazy")
// --exact (разом із --lazy) — шматками, але паузи рахувати як проба: відокремлює різницю від шматків від різниці від пауз
const EXACT = process.argv.includes("--exact")
const SEC = Number(secArg)
const SR = 48000
const LOWCUT: Record<string, number> = { violin: 150, viola: 100, cello: 50, doublebass: 32, flute: 200, oboe: 180, clarinet: 110, bassoon: 45, horn: 60, trumpet: 125, trombone: 50, tuba: 30 }

/** Запис WAV (PCM 16 чи 24 біти): читає з диска лише потрібні відліки. */
class Wav {
  readonly fd: number
  readonly ch: number
  readonly bytes: number
  readonly data: number
  readonly frames: number
  readonly sr: number
  constructor(path: string) {
    this.fd = openSync(path, "r")
    const h = Buffer.alloc(4096)
    readSync(this.fd, h, 0, 4096, 0)
    let at = 12
    let ch = 1
    let bits = 16
    let sr = 0
    let data = 0
    let size = 0
    while (at + 8 <= h.length) {
      const id = h.toString("latin1", at, at + 4)
      const n = h.readUInt32LE(at + 4)
      if (id === "fmt ") {
        ch = h.readUInt16LE(at + 10)
        sr = h.readUInt32LE(at + 12)
        bits = h.readUInt16LE(at + 22)
      } else if (id === "data") {
        data = at + 8
        size = n
        break
      }
      at += 8 + n + (n & 1)
    }
    if (!data) throw new Error("не WAV: " + path)
    this.ch = ch
    this.bytes = bits / 8
    this.data = data
    this.frames = Math.floor(size / (ch * this.bytes))
    this.sr = sr
  }
  cut(a: number, b: number): Float32Array {
    a = Math.min(Math.max(0, a), this.frames)
    const n = Math.max(0, Math.min(b, this.frames) - a)
    const step = this.ch * this.bytes
    const buf = Buffer.alloc(n * step)
    if (n) readSync(this.fd, buf, 0, n * step, this.data + a * step)
    const out = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      let s = 0
      for (let c = 0; c < this.ch; c++) {
        const o = i * step + c * this.bytes
        s += this.bytes === 3 ? buf.readIntLE(o, 3) / 8388608 : buf.readInt16LE(o) / 32768
      }
      out[i] = s / this.ch
    }
    return out
  }
}

/** Твір запису (proto.py piece()). */
function piece(n: string, path: string): string {
  const q = n.split("-")
  if (q[0] === "ur") return basename(dirname(path)).split("_")[1]
  return q[0] === "kr" || q[0] === "br" ? q[1] : n
}

/** proto.py chain(). */
function chain(U: Raw[]): void {
  const by = new Map<string, Raw[]>()
  for (const u of U) {
    if (!by.has(u.wav)) by.set(u.wav, [])
    by.get(u.wav)!.push(u)
    u.g0 ??= u.s
    u.g1 ??= u.e
    u.hold ??= u.e
  }
  for (const L of by.values()) {
    L.sort((a, b) => a.t - b.t)
    for (let i = 0; i + 1 < L.length; i++) {
      const u = L[i]
      const v = L[i + 1]
      if (u.jn && Math.abs(v.t - u.t - u.d) < 0.06 && v.s - u.s > 0.05) {
        u.dipn = v.dip
        if (Math.abs(v.s - u.e) < 0.015 || v.s < u.e) u.e = v.s
      }
    }
  }
}

const ALL: Raw[] = JSON.parse(readFileSync(poolPath, "utf8"))
chain(ALL)
const it = (JSON.parse(readFileSync(refsPath, "utf8")) as Raw[]).find((i) => i.name === name)
if (!it) throw new Error("немає партії " + name)
let notes: Target[] = it.notes.filter((n: Raw) => n.t < SEC - 0.5).map((n: Raw) => ({ t: n.t, d: n.d, p: n.p, v: n.v }))
notes = notes.filter((n) => !notes.some((q) => Math.abs(q.t - n.t) < 0.05 && q.p > n.p))
const W = ALL.filter((u) => piece(u.rec, u.wav) !== piece(it.name, it.real))
const U = W.filter((u) => new RegExp(srcRe).test(u.rec))
const { tune, lev0, base0 } = usual(U as any)

const wavs: string[] = []
const files = new Map<number, Wav>()
const recOf = (path: string) => {
  let i = wavs.indexOf(path)
  if (i < 0) i = wavs.push(path) - 1
  return i
}
const unit = (u: Raw): Unit => ({
  rec: recOf(u.wav), grp: u.grp, p: u.p, t: u.t, d: u.d, s: u.s, e: u.e, on: u.on, hold: u.hold, g0: u.g0, g1: u.g1, jp: !!u.jp, jn: !!u.jn,
  dip: u.dip, dipn: u.dipn ?? null, ip: u.ip ?? null, inn: u.inn ?? null, tune: u.tune, lev: u.lev, base: u.base ?? 0, cen: u.cen, dirt: u.dirt, wave: u.wave,
  alien: u.alien ?? 0, tune0: tune, prior: 0,
})
const made = new Map<Raw, Unit>()
const U1 = (L: Raw[]) => L.filter((u) => isGood(u as any)).map((u) => made.get(u) ?? (made.set(u, unit(u)), made.get(u)!))
const src: Source & { wav(rec: number): Wav } = {
  wav(rec) {
    if (!files.has(rec)) files.set(rec, new Wav(wavs[rec]))
    return files.get(rec)!
  },
  frames(rec) {
    return this.wav(rec).frames
  },
  cut(rec, a, b) {
    return this.wav(rec).cut(a, b)
  },
}
const corpus = new Corpus(U1(U), U1(W))
const t0 = performance.now()
const chosen = pick(notes, corpus, TUNING.mix)
const t1 = performance.now()
const rooms: Room[] = pickRooms(U as any[]).map((u: Raw) => ({ rec: recOf(u.wav), f0: u.e + 0.15, f1: u.g1, lev: u.lev, base: u.base ?? 0 }))
const inst = name.split("-").pop()!.replace(/\d$/, "")
const part = new Part(notes, chosen, {
  SR, ...TUNING, lev0, base0, low: LOWCUT[inst] ?? 30, end: SEC + 1, vs: median(notes.map((n) => n.v ?? 80)), dyn: protoDyn, exact: !LAZY || EXACT, rooms,
}, src)
for (const r of new Set(chosen.map((u) => u.rec))) if (src.wav(r).sr !== 48000) console.log("УВАГА: запис не 48 кГц —", wavs[r])
const N = Math.trunc(SEC * SR)
let y: Float64Array
if (LAZY) {
  y = new Float64Array(N)
  const step = 2 * SR
  // навмисно не поспіль: спершу другий шматок, потім решта — результат не має залежати від порядку
  const order = [...Array(Math.ceil(N / step)).keys()]
  order.sort((a, b) => ((a * 7) % 5) - ((b * 7) % 5) || b - a)
  for (const c of order) y.set(part.range(c * step, Math.min(N, (c + 1) * step)), c * step)
} else y = part.whole(N)
const t2 = performance.now()
let peak = 0
for (const v of y) peak = Math.max(peak, Math.abs(v))
const out = new Float32Array(N)
for (let i = 0; i < N; i++) out[i] = (y[i] / (peak + 1e-9)) * 0.5
if (outPath) writeFileSync(outPath, Buffer.from(out.buffer))
const lent = chosen.filter((u) => !new RegExp(srcRe).test(ALL.find((q) => made.get(q) === u)!.rec)).length
let line = `${name}: ${notes.length} нот, з інших записів ${lent}, вибір ${(t1 - t0).toFixed(0)} мс, звук ${(t2 - t1).toFixed(0)} мс`
if (refPath && refPath !== "-") {
  const b = readFileSync(refPath)
  const ref = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)
  const n = Math.min(N, ref.length / 2)
  let e = 0
  let s = 0
  let worst = 0
  let at = 0
  for (let i = 0; i < n; i++) {
    const d = out[i] - ref[2 * i]
    e += d * d
    s += ref[2 * i] * ref[2 * i]
    if (Math.abs(d) > worst) {
      worst = Math.abs(d)
      at = i
    }
  }
  line += ` | різниця з пробою ${(10 * Math.log10(e / s + 1e-30)).toFixed(1)} дБ, найбільша ${worst.toExponential(2)} на ${(at / SR).toFixed(3)} с (довжини ${N} і ${ref.length / 2})`
}
console.log(line)
for (const f of files.values()) closeSync(f.fd)
