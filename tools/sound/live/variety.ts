// Чи не грає партія одну й ту саму ноту запису знову й знову: той самий уривок двічі за кілька секунд — це вже семпл, а
// не музикант (жодні дві живі ноти не однакові). Для кожного інструмента партитури — скільки різних уривків і як часто
// уривок повертається раніше ніж за 10 і 30 с; поруч — чим за різноманітність заплачено (зсуви висоти, закороткі ноти).
//   node tools/sound/live/run.mjs variety.ts <файл.nota> [програма …] [--packs <тека з пакетами>] [--pluck again=8,top=48]
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { OpusDecoder } from "opus-decoder"
import { parseNota } from "@/lib/nota/nota-json"
import { toMidi } from "@/lib/nota/midi"
import { Blocks, Pack, type Decoder } from "@/lib/nota/live/pack"
import { PLUCK, PluckPart } from "@/lib/nota/live/pluck"
import { LiveScore, type LineSpec } from "@/lib/nota/live/score"
import { lineSpecs } from "@/lib/nota/live/seats"

const args = process.argv.slice(2)
const opt = (k: string): string | undefined => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined)
const dir = opt("--packs") ?? join(process.cwd(), "public/live")
for (const kv of (opt("--pluck") ?? "").split(",").filter(Boolean)) (PLUCK as Record<string, number>)[kv.split("=")[0]] = Number(kv.split("=")[1])
const want = new Set(args.slice(1).filter((a) => /^\d+$/.test(a)).map(Number))
const built = toMidi(parseNota(readFileSync(args[0], "utf8")), { humanize: true, live: true })
const opus = new OpusDecoder({ channels: 1, sampleRate: 48000 })
await opus.ready
const decoder: Decoder = { decode: (p) => opus.decodeFrames(p).channelData[0] }
const blocks = new Blocks()
const packs = new Map<string, Pack>()
const specs: LineSpec[] = []
const live = built.live.filter((l) => !want.size || want.has(l.program))
const programOf = new Map<number, number>()
for (const l of live)
  for (const s of lineSpecs(l)) {
    if (!packs.has(s.url)) {
      const b = readFileSync(join(dir, s.url.split("/").pop()!))
      packs.set(s.url, new Pack(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), decoder, blocks, s.url))
    }
    specs.push(s)
    programOf.set(s.id, l.program)
  }
const t0 = performance.now()
const score = new LiveScore(packs, specs, { SR: 48000, rate: 1, end: built.timeline.duration + 2 })
const ms = performance.now() - t0
type Row = { inst: string; n: number; units: Set<unknown>; r10: number; r30: number; shift: number; far: number; short: number; lack: number; need: number; size: number; pairs: number }
// У групи (струнний оркестр) — рядок на кожен її інструмент.
const rows = new Map<string, Row>()
for (const line of score.lines) {
  const key = `${String(programOf.get(line.spec.id)!).padStart(4)} ${line.pack.head.inst}`
  const r = rows.get(key) ?? { inst: line.pack.head.inst, n: 0, units: new Set(), r10: 0, r30: 0, shift: 0, far: 0, short: 0, lack: 0, need: 0, size: line.pack.units.length + line.pack.plucks.length, pairs: 0 }
  rows.set(key, r)
  for (const part of line.parts) {
    const last = new Map<unknown, number>()
    if (part instanceof PluckPart) {
      // щипкові (pluck.ts): нота — разом із її ударом; «справжні пари» — ноти, зіграні тим самим ударом, що й у записі
      const kin = new Map<string, number>()
      for (const g of part.chosen) kin.set(`${g.want.t}:${g.u.strum}`, (kin.get(`${g.want.t}:${g.u.strum}`) ?? 0) + 1)
      for (const g of part.chosen) {
        r.n++
        r.units.add(g.u)
        const was = last.get(g.u)
        if (was !== undefined && g.want.t - was < 10) r.r10++
        if (was !== undefined && g.want.t - was < 30) r.r30++
        last.set(g.u, g.want.t)
        if (g.u.p !== g.want.p) r.shift++
        if (Math.abs(g.u.p - g.want.p) > 1) r.far++
        if (kin.get(`${g.want.t}:${g.u.strum}`)! > 1) r.pairs++
      }
      continue
    }
    part.notes.forEach((n, i) => {
      const u = part.chosen[i]
      r.n++
      r.units.add(u)
      const was = last.get(u)
      if (was !== undefined && n.t - was < 10) r.r10++
      if (was !== undefined && n.t - was < 30) r.r30++
      last.set(u, n.t)
      if (u.p !== n.p) r.shift++
      if (Math.abs(u.p - n.p) > 1) r.far++
      const have = Math.min(u.d, u.e - u.s, u.hold - u.s + 0.05)
      r.need += n.d
      if (have < n.d * 0.85) {
        r.short++
        r.lack += n.d - have
      }
      const b = part.chosen[i + 1]
      if (b && b.rec === u.rec && b.t > u.t && b.t - u.t < u.d + 0.06) r.pairs++
    })
  }
}
const pc = (a: number, b: number): string => ((100 * a) / Math.max(1, b)).toFixed(1).padStart(5) + " %"
console.log(`вибір уривків: ${ms.toFixed(0)} мс`)
console.log("програма                нот  у пакеті  різних  знову <10 с  знову <30 с   зсунуто    на тон  закороткі  бракує с   справжні пари")
let bad = 0
for (const [key, r] of [...rows].sort(([a], [b]) => (a < b ? -1 : 1))) {
  if (r.r10 / r.n > 0.1) bad++
  console.log(
    `${key.padEnd(19)} ${String(r.n).padStart(7)} ${String(r.size).padStart(9)} ${String(r.units.size).padStart(7)}    ${pc(r.r10, r.n)}      ${pc(r.r30, r.n)}   ${pc(r.shift, r.n)}   ${pc(r.far, r.n)}    ${pc(r.short, r.n)}   ${pc(r.lack, r.need)}         ${pc(r.pairs, r.n)}`,
  )
}
