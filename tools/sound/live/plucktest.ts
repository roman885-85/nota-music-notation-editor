// Проба щипкових рушієм програми (lib/nota/live/pluck.ts) на нотах, які зіграв живий гітарист чи бас-гітарист (refs.json —
// guitar_refs.py): ті самі миті, струни й сили, інші — самі удари. Записи тієї самої п'єси в хід не йдуть (--own — йдуть).
//   node tools/sound/live/run.mjs plucktest.ts <пакет.nlp> <refs.json> <тека> <позначка> [--only рег] [--own] [--sec 62]
//     [--grp 00,03] лише ці музиканти; [--not] не той, чиї ноти граємо; [--jobs i/n] частина роботи; [ціна=число] PLUCK
// Вихід: <тека>/mp3/<назва>__<позначка>.mp3 — їх слухає «вухо» (tools/sound/ear/ear.py, pairs.py).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { OpusDecoder } from "opus-decoder"
import { Blocks, Pack, type Decoder } from "@/lib/nota/live/pack"
import { choose, PLUCK, PluckCorpus, PluckPart, type PluckOptions, type PluckTarget } from "@/lib/nota/live/pluck"

const args = process.argv.slice(2)
const [packPath, refsPath, out, tag] = args
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : d)
const only = new RegExp(opt("--only", ".")), own = args.includes("--own"), SEC = Number(opt("--sec", "62"))
const [ji, jn] = opt("--jobs", "0/1").split("/").map(Number)
for (const a of args) if (/^[a-z]+=/.test(a)) (PLUCK as Record<string, number>)[a.split("=")[0]] = Number(a.split("=")[1])
const SR = 48000
const opus = new OpusDecoder({ channels: 1, sampleRate: 48000 } as any)
await opus.ready
const decoder: Decoder = { decode: (p) => opus.decodeFrames(p).channelData[0] }
const b = readFileSync(packPath)
const pack = new Pack(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), decoder, new Blocks(400), "g")
const grps = opt("--grp", "") ? new Set(opt("--grp", "").split(",")) : null
const piece = (n: string) => n.split("_")[pack.head.strings ? 1 : 0]
mkdirSync(out + "/mp3", { recursive: true })
const items = (JSON.parse(readFileSync(refsPath, "utf8")) as any[]).filter((i) => only.test(i.name)).filter((_, i) => i % jn === ji)
const o: PluckOptions = { SR, dyn: (v) => 40 * Math.log10(Math.max(1, v) / 84), typ: pack.head.typ!, strings: !!pack.head.strings }
for (const it of items) {
  const voices: PluckTarget[][] = Array.from({ length: 6 }, () => [])
  for (const n of it.notes) if (n.t < SEC) voices[pack.head.strings ? 6 - n.s : 0].push({ t: n.t, d: n.d, p: Math.round(n.p), v: n.v })
  const me = piece(it.name.slice(3))
  const who = it.name.slice(3, 5)
  const units = pack.plucks.filter((u) => (own || piece(pack.head.recs[u.rec].id) !== me) && (!grps || grps.has(u.grp)) && (!args.includes("--not") || u.grp !== who))
  const C = new PluckCorpus(units)
  const t0 = performance.now()
  const got = choose(voices, C, o, Number(opt("--together", "0.045")))
  const t1 = performance.now()
  const part = new PluckPart(got, C, o, pack)
  const end = Math.max(...it.notes.filter((n: any) => n.t < SEC).map((n: any) => n.t + n.d)) + 2
  const N = Math.ceil(end * SR)
  const y = new Float32Array(N)
  for (let c = 0; c < N; c += SR) {
    const [i0, i1] = part.needs(c, Math.min(N, c + SR))
    if (i0 <= i1) pack.prepare(part.spans(i0, i1))
    const z = part.range(c, Math.min(N, c + SR))
    for (let j = 0; j < z.length; j++) y[c + j] = Math.max(-1, Math.min(1, z[j]))
  }
  const t2 = performance.now()
  const n = got.length, lead = got.filter((g) => g.lead).length, takes = new Set(got.map((g) => g.u.take)).size
  let peak = 0, bad = 0
  for (const v of y) if (Number.isFinite(v)) peak = Math.max(peak, Math.abs(v)); else bad++
  console.log(`${it.name}: нот ${n}, з удару ${lead}, зсув ${got.filter((g) => g.tau).length}, виконань ${takes}, вибір ${(t1 - t0).toFixed(0)} мс, звук ${(t2 - t1).toFixed(0)} мс на ${end.toFixed(0)} с, пік ${peak.toFixed(2)}${bad ? `, НЕ ЧИСЕЛ ${bad}` : ""}`)
  if (args.includes("--f32")) writeFileSync(`${out}/${it.name}__${tag}.f32`, new Uint8Array(y.buffer))
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "f32le", "-ar", String(SR), "-ac", "1", "-i", "-", "-c:a", "libmp3lame", "-b:a", "192k", `${out}/mp3/${it.name}__${tag}.mp3`], { input: Buffer.from(y.buffer), maxBuffer: 1 << 28 })
  if (r.status) console.log(String(r.stderr))
}
