// Пакет живих нот шматками (Pack.remote) проти цілого: ті самі партитури, кожен живий рядок, секунда за секундою —
// звук має бути той самий, хоч докачано лише потрібне. Допуск — SAME (−80 дБ): розпаковувач Opus один на всіх і
// пам'ятає попередній запис, тож і цілий пакет проти цілого (--self) дає таку саму різницю — у великій партитурі до
// 2e-6, у бас-гітари до 9e-5. Замість сервера — файли public/ із відповіддю 206.
//   node tools/sound/live/run.mjs part-check.ts <файл.nota>… [--seconds 60] [--self] [--most 1]
// --most — не більше стількох музикантів на голос групи (як на телефоні, seats.ts).
// Для кожної: скільки докачано (усього й до перших трьох секунд музики), за скільки запитів, скільки рахується
// секунда звуку одного рядка.
import { readFileSync } from "node:fs"
import { basename, join } from "node:path"
import { OpusDecoder } from "opus-decoder"
import { parseNota } from "@/lib/nota/nota-json"
import { toMidi } from "@/lib/nota/midi"
import { Blocks, Pack, type Decoder } from "@/lib/nota/live/pack"
import { LiveScore, type LineSpec } from "@/lib/nota/live/score"
import { lineSpecs } from "@/lib/nota/live/seats"

const args = process.argv.slice(2)
const SECONDS = args.includes("--seconds") ? Number(args[args.indexOf("--seconds") + 1]) : Infinity
const SELF = args.includes("--self")
const MOST = args.includes("--most") ? Number(args[args.indexOf("--most") + 1]) : Infinity
const files = args.filter((a) => a.endsWith(".nota"))
const pub = join(process.cwd(), "public")
let sent = 0
let asked = 0
globalThis.fetch = (async (url: string, init?: { headers?: Record<string, string> }) => {
  const b = readFileSync(join(pub, url))
  const m = /bytes=(\d+)-(\d+)/.exec(init?.headers?.Range ?? "")
  asked++
  if (!m) throw new Error("запит без Range")
  const part = b.subarray(Number(m[1]), Math.min(b.length, Number(m[2]) + 1))
  sent += part.length
  return new Response(new Uint8Array(part), { status: 206, headers: { "content-range": `bytes ${m[1]}-${Number(m[1]) + part.length - 1}/${b.length}`, etag: `W/"${b.length}"` } })
}) as typeof fetch

const opus = new OpusDecoder({ channels: 1, sampleRate: 48000 })
await opus.ready
const decoder: Decoder = { decode: (p) => opus.decodeFrames(p).channelData[0] }
const SR = 48000
const SAME = 1e-4
let bad = 0
for (const f of files) {
  const built = toMidi(parseNota(readFileSync(f, "utf8")), { humanize: true, live: true })
  const specs: LineSpec[] = []
  const whole = new Map<string, Pack>()
  const part = new Map<string, Pack>()
  const [b0, b1] = [new Blocks(), new Blocks()]
  sent = asked = 0
  let size = 0
  for (const s of built.live.flatMap((l) => lineSpecs(l, MOST))) {
    if (!whole.has(s.url)) {
      const b = readFileSync(join(pub, s.url))
      size += b.length
      whole.set(s.url, new Pack(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), decoder, b0, s.url))
      part.set(s.url, SELF ? new Pack(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), decoder, b1, s.url) : await Pack.open(s.url, decoder, b1))
      if (!SELF && !part.get(s.url)!.remote) throw new Error("пакет прийшов цілим")
    }
    specs.push(s)
  }
  const heads = sent
  const o = { SR, rate: 1, end: built.timeline.duration + 2 }
  const A = new LiveScore(whole, specs, o)
  const B = new LiveScore(part, specs, o)
  const total = B.missing()
  let diff = 0
  let max = 0
  /** У яких рядках розбіжність. */
  const where = new Set<string>()
  let first = 0
  let ms = 0
  let rendered = 0
  const slow: number[] = []
  const N = Math.min(A.length, SECONDS * SR)
  for (let c = 0; c < N; c += SR) {
    const c1 = Math.min(A.length, c + SR)
    for (let li = 0; li < A.lines.length; li++) {
      const need = B.needs(li, c, c1)
      const pack = B.lines[li].pack
      if (!pack.has(need)) await pack.load(need)
      if (!pack.has(need) || pack.missing(need)) throw new Error("докачано не все")
      const x = A.render(li, c, c1)
      const t = performance.now()
      const y = B.render(li, c, c1)
      const dt = performance.now() - t
      if (y) {
        ms += dt
        rendered++
        slow.push(dt)
      }
      if ((x === null) !== (y === null)) diff++
      else if (x && y) for (let i = 0; i < x.length; i++) {
        const d = Math.abs(x[i] - y[i])
        if (d > max) max = d
        if (d > SAME) {
          diff++
          where.add(`${B.lines[li].spec.id} ${pack.head.inst}`)
        }
      }
    }
    if (c === 2 * SR) first = sent
  }
  if (diff) bad++
  slow.sort((a, b) => a - b)
  console.log(
    `${basename(f).padEnd(18)} ${built.timeline.duration.toFixed(0).padStart(4)} с, живих рядків ${String(A.lines.length).padStart(2)}: пакети ${(size / 1e6).toFixed(1).padStart(5)} МБ, докачано ${(sent / 1e6).toFixed(2).padStart(5)} (таблиці ${(heads / 1e6).toFixed(2)}, записів ${(total / 1e6).toFixed(2)}, до 3-ї секунди ${(first / 1e6).toFixed(2)}) за ${String(asked).padStart(4)} запитів; ` +
      `секунда рядка ${(ms / Math.max(1, rendered)).toFixed(1)} мс, 95 % ≤ ${(slow[Math.floor(slow.length * 0.95)] ?? 0).toFixed(0)}, найдовша ${(slow[slow.length - 1] ?? 0).toFixed(0)}${diff ? `  НЕ ЗБІГЛОСЬ: ${diff} відліків (${[...where].join(", ")})` : "  збіглось"}, різниця до ${max.toExponential(1)}`,
  )
}
process.exit(bad ? 1 : 0)
