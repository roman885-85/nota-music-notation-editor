// Перевірка пакета живих нот (public/live/nota-live-<інструмент>-v1.nlp) і його читання в програмі (lib/nota/live/pack.ts):
//   node tools/sound/live/run.mjs packtest.ts <пакет.nlp> <pool.json> [refs.json <назва партії> <SEC> <вихід.f32>]
// 1) звук, розпакований з пакета, проти вихідних записів (лише записи 48 кГц — решту пакувальник зводив до 48 сам);
// 2) чи не залежить розпакований звук від того, в якому порядку його просили;
// 3) (якщо задано партію) зіграти її з пакета, як гратиме програма, — шматками по 2 с — і записати у файл.
import { spawnSync } from "node:child_process"
import { closeSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs"
import { OpusDecoder } from "opus-decoder"
import { Corpus, Part, pick, protoDyn, TUNING, type Target } from "@/lib/nota/live/engine"
import { median } from "@/lib/nota/live/dsp"
import { Blocks, Pack, type Decoder } from "@/lib/nota/live/pack"

const [packPath, poolPath, refsPath, name, secArg, outPath] = process.argv.slice(2)

const resampled = new Map<string, Float32Array>()
function wavCut(path: string, a: number, b: number): Float32Array | null {
  const fd = openSync(path, "r")
  const h = Buffer.alloc(4096)
  readSync(fd, h, 0, 4096, 0)
  let at = 12
  let ch = 1
  let bits = 16
  let sr = 0
  let data = 0
  while (at + 8 <= h.length) {
    const id = h.toString("latin1", at, at + 4)
    const n = h.readUInt32LE(at + 4)
    if (id === "fmt ") {
      ch = h.readUInt16LE(at + 10)
      sr = h.readUInt32LE(at + 12)
      bits = h.readUInt16LE(at + 22)
    } else if (id === "data") {
      data = at + 8
      break
    }
    at += 8 + n + (n & 1)
  }
  if (!data) {
    closeSync(fd)
    return null
  }
  if (sr !== 48000) {
    // Записи в іншій частоті (VocalSet — 44,1 кГц): тим самим перетворенням, що й pack.py.
    closeSync(fd)
    if (!resampled.has(path)) {
      const mono = "pan=mono|c0=" + Array.from({ length: ch }, (_, c) => `${1 / ch}*c${c}`).join("+")
      const r = spawnSync("ffmpeg", ["-v", "error", "-i", path, "-af", `${mono},aresample=48000:resampler=soxr:precision=28`, "-f", "f32le", "-"], { maxBuffer: 1 << 30 })
      if (r.status !== 0) return null
      resampled.set(path, new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + r.stdout.length)))
    }
    return resampled.get(path)!.slice(a, b)
  }
  const step = (ch * bits) / 8
  const buf = Buffer.alloc((b - a) * step)
  readSync(fd, buf, 0, buf.length, data + a * step)
  closeSync(fd)
  const out = new Float32Array(b - a)
  for (let i = 0; i < out.length; i++) {
    let s = 0
    for (let c = 0; c < ch; c++) s += bits === 24 ? buf.readIntLE(i * step + c * 3, 3) / 8388608 : buf.readInt16LE(i * step + c * 2) / 32768
    out[i] = s / ch
  }
  return out
}

const opus = new OpusDecoder({ channels: 1, sampleRate: 48000 } as any)
await opus.ready
let decoded = 0
const decoder: Decoder = {
  decode(packets) {
    const r = opus.decodeFrames(packets)
    decoded += r.samplesDecoded
    return r.channelData[0]
  },
}
const bytes = readFileSync(packPath)
const t0 = performance.now()
const pack = new Pack(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), decoder, new Blocks(), "t")
const t1 = performance.now()
console.log(`${pack.head.inst}: ${pack.units.length} нот, записів ${pack.head.recs.length}, пауз кімнати ${pack.rooms.length}, читання опису ${(t1 - t0).toFixed(0)} мс`)

// 1) проти вихідних записів
const pool: any[] = JSON.parse(readFileSync(poolPath, "utf8"))
const wavOf = new Map<string, string>()
for (const u of pool) wavOf.set(u.rec, u.wav)
let seed = 12345
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff)
let es = 0
let ed = 0
let worst = -Infinity
let n = 0
const tDec = performance.now()
for (let k = 0; k < 60; k++) {
  const u = pack.units[Math.floor(rnd() * pack.units.length)]
  const path = wavOf.get(pack.head.recs[u.rec].id)
  if (!path) continue
  const a = Math.trunc(u.s * 48000)
  const b = Math.trunc(u.e * 48000)
  const ref = wavCut(path, a, b)
  if (!ref) continue
  pack.prepare([[u.rec, a, b]])
  const got = pack.cut(u.rec, a, b)
  let s = 0
  let d = 0
  for (let i = 0; i < ref.length; i++) {
    s += ref[i] * ref[i]
    d += (got[i] - ref[i]) ** 2
  }
  es += s
  ed += d
  worst = Math.max(worst, 10 * Math.log10(d / s + 1e-30))
  n++
}
console.log(`розпакований звук проти запису (${n} нот): шум стиснення ${(10 * Math.log10(ed / es + 1e-30)).toFixed(1)} дБ від рівня нот, найгірша нота ${worst.toFixed(1)} дБ; розпаковано ${(decoded / 48000).toFixed(0)} с за ${(performance.now() - tDec).toFixed(0)} мс`)

// 2) порядок запитів: ті самі відліки після інших запитів — у новому сховищі
{
  const p2 = new Pack(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), decoder, new Blocks(), "u")
  let e = 0
  let s = 0
  for (let k = 0; k < 30; k++) {
    const u = pack.units[Math.floor(rnd() * pack.units.length)]
    const a = Math.trunc(u.s * 48000)
    const b = Math.trunc(u.e * 48000)
    pack.prepare([[u.rec, a, b]])
    // у другому сховищі — спершу сусідній блок, потім цей
    p2.prepare([[u.rec, b + 30000, b + 90000]])
    p2.prepare([[u.rec, a, b]])
    const x = pack.cut(u.rec, a, b)
    const y = p2.cut(u.rec, a, b)
    for (let i = 0; i < x.length; i++) {
      s += x[i] * x[i]
      e += (x[i] - y[i]) ** 2
    }
  }
  console.log(`той самий звук, розпакований в іншому порядку: різниця ${(10 * Math.log10(e / s + 1e-30)).toFixed(1)} дБ`)
}

// 3) партія з пакета, як у програмі
if (refsPath && name) {
  const SEC = Number(secArg)
  const SR = 48000
  const it = (JSON.parse(readFileSync(refsPath, "utf8")) as any[]).find((i) => i.name === name)
  let notes: Target[] = it.notes.filter((q: any) => q.t < SEC - 0.5).map((q: any) => ({ t: q.t, d: q.d, p: q.p, v: q.v }))
  notes = notes.filter((q) => !notes.some((z) => Math.abs(z.t - q.t) < 0.05 && z.p > q.p))
  const main = pack.units.filter((u) => u.prior === 0)
  const corpus = new Corpus(main, pack.units)
  const a = performance.now()
  const chosen = pick(notes, corpus, TUNING.mix)
  const b = performance.now()
  const part = new Part(notes, chosen, {
    SR, ...TUNING, lev0: pack.head.lev0, base0: pack.head.base0, low: pack.head.low, end: SEC + 1, vs: median(notes.map((q) => q.v ?? 80)), dyn: protoDyn,
    exact: false, rooms: pack.rooms,
  }, pack)
  pack.prepare(part.roomSpans())
  const N = Math.trunc(SEC * SR)
  const y = new Float32Array(N)
  const step = 2 * SR
  const before = decoded
  for (let c = 0; c < N; c += step) {
    const [i0, i1] = part.needs(c, Math.min(N, c + step))
    pack.prepare(part.spans(i0, i1))
    y.set(part.range(c, Math.min(N, c + step)), c)
  }
  const c = performance.now()
  const same = chosen.filter((u, i) => i && u.rec === chosen[i - 1].rec && u.t - chosen[i - 1].t > 0 && u.t - chosen[i - 1].t < chosen[i - 1].d + 0.06).length
  const groups = new Map<string, number>()
  for (const u of chosen) groups.set(u.grp, (groups.get(u.grp) ?? 0) + 1)
  console.log(`${name}: ${notes.length} нот, вибір ${(b - a).toFixed(0)} мс, звук ${(c - b).toFixed(0)} мс на ${SEC.toFixed(1)} с (розпаковано ${((decoded - before) / 48000).toFixed(0)} с), ` +
    `зсунуто ${chosen.filter((u, i) => u.p !== notes[i].p).length}, справжніх пар ${same}, набори: ${[...groups].map(([g, k]) => `${g} ${k}`).join(", ")}`)
  if (outPath) writeFileSync(outPath, Buffer.from(y.buffer))
}
