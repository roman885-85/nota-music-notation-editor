// Перевірка живих партій цілої партитури (lib/nota/live/score.ts) без програми: ансамбль URMP з пакетів, як зіграла б
// програма, — шматками по секунді; скільки часу це бере і чи не беруть партії одного інструмента той самий уривок.
//   node tools/sound/live/run.mjs scoretest.ts <refs.json> <номер п'єси URMP> <секунд> <вихід.f32 (стерео)> [--rate 1] [--times 1]
// --times N — ті самі партії N разів (навантаження великого складу).
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { OpusDecoder } from "opus-decoder"
import { Blocks, Pack, type Decoder } from "@/lib/nota/live/pack"
import { LiveScore, type LineSpec } from "@/lib/nota/live/score"
import { LIVE_PACKS, lineSource } from "@/lib/nota/live/packs"
import { targets, voices } from "@/lib/nota/live/route"

const args = process.argv.slice(2)
const [refsPath, num, secArg, outPath] = args
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : d)
const RATE = Number(opt("--rate", "1"))
const TIMES = Number(opt("--times", "1"))
const SEC = Number(secArg)
const SR = 48000
// main.mjs лежить у тимчасовій теці — корінь сховища беремо з робочої теки
const repo = process.cwd()
const PROGRAM: Record<string, number> = { violin: 40, viola: 41, cello: 42, doublebass: 43, flute: 73, oboe: 68, clarinet: 71, bassoon: 70, horn: 60, trumpet: 56, trombone: 57, tuba: 58 }

const opus = new OpusDecoder({ channels: 1, sampleRate: 48000 } as any)
await opus.ready
const decoder: Decoder = { decode: (p) => opus.decodeFrames(p).channelData[0] }
const blocks = new Blocks()
const items = (JSON.parse(readFileSync(refsPath, "utf8")) as any[]).filter((i) => i.name.startsWith(`ur-${num}-`))
const t0 = Math.max(0, Math.min(...items.flatMap((i) => i.notes.map((n: any) => n.t))) - 0.25)
const packs = new Map<string, Pack>()
const specs: LineSpec[] = []
const tLoad = performance.now()
for (let k = 0; k < TIMES; k++)
  for (const it of items) {
    const lp = LIVE_PACKS[PROGRAM[it.inst]]
    if (!lp) continue
    if (!packs.has(lp.url)) {
      const b = readFileSync(join(repo, "public", lp.url))
      packs.set(lp.url, new Pack(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), decoder, blocks, lp.inst))
    }
    const notes = it.notes.filter((n: any) => n.t < t0 + SEC - 0.5).map((n: any) => ({ t0: n.t - t0, t1: n.t - t0 + n.d, due: n.t - t0 + n.d, p: n.p, v: 68 }))
    specs.push({ id: specs.length, ...lineSource(lp), voices: voices(notes).voices.map(targets) })
  }
const tPlan = performance.now()
const score = new LiveScore(packs, specs, { SR, rate: RATE, end: SEC })
const tRender = performance.now()
const N = score.length
const L = new Float32Array(N)
const R = new Float32Array(N)
const step = SR
const per: number[] = []
let worst = 0
for (let c = 0; c < N; c += step) {
  const a = performance.now()
  score.lines.forEach((line, li) => {
    const y = score.render(li, c, Math.min(N, c + step))
    if (!y) return
    const th = ((li % items.length) / Math.max(1, items.length - 1)) * 0.9 - 0.45
    const gl = Math.cos(((th + 1) * Math.PI) / 4)
    const gr = Math.sin(((th + 1) * Math.PI) / 4)
    for (let j = 0; j < y.length; j++) {
      L[c + j] += y[j] * gl
      R[c + j] += y[j] * gr
    }
  })
  const ms = performance.now() - a
  per.push(ms)
  worst = Math.max(worst, ms)
}
const tEnd = performance.now()
// однакові уривки одночасно в різних партіях
let clash = 0
for (let a = 0; a < score.lines.length; a++)
  for (let b = a + 1; b < score.lines.length; b++) {
    if (score.lines[a].pack !== score.lines[b].pack) continue
    for (const pa of score.lines[a].parts)
      for (const pb of score.lines[b].parts)
        pa.chosen.forEach((u, i) => {
          const n = pa.notes[i]
          pb.chosen.forEach((w, j) => {
            const m = pb.notes[j]
            if (u === w && n.t < m.t + m.d && m.t < n.t + n.d) clash++
          })
        })
  }
const voicesN = score.lines.reduce((s, l) => s + l.parts.length, 0)
const notesN = score.lines.reduce((s, l) => s + l.parts.reduce((q, p) => q + p.notes.length, 0), 0)
console.log(
  `п'єса ${num} ×${TIMES}: рядків ${score.lines.length}, голосів ${voicesN}, нот ${notesN}; пакети ${(tPlan - tLoad).toFixed(0)} мс, вибір ${(tRender - tPlan).toFixed(0)} мс, ` +
    `звук ${(tEnd - tRender).toFixed(0)} мс на ${(N / SR).toFixed(1)} с (у ${(N / SR / ((tEnd - tRender) / 1000)).toFixed(1)} раза швидше за гру), найдовша секунда ${worst.toFixed(0)} мс, перша ${per[0].toFixed(0)} мс; ` +
    `однакових уривків одночасно: ${clash}`,
)
if (outPath) {
  const out = new Float32Array(2 * N)
  for (let i = 0; i < N; i++) {
    out[2 * i] = L[i]
    out[2 * i + 1] = R[i]
  }
  writeFileSync(outPath, Buffer.from(out.buffer))
}
void dirname
void fileURLToPath
