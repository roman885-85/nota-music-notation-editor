// Рівень банків окремих нот: та сама нота (клавіша, сила 80, гучність каналу 100) кожною програмою — за 0,2–1,2 с,
// зважено «як чути» (К, ITU-R BS.1770 — як у calib.py).
// Потрібне, коли пакет живих нот рівняється на банк (calib.py), а сам банк може бути тихішим чи гучнішим за сусідів:
// видно, чи англійський ріжок банку звучить на рівні гобоя, бас-кларнет — на рівні кларнета й фагота.
//   node tools/sound/live/run.mjs banklevel.ts <програма>:<клавіша>[,<клавіша>…] [<програма>:<клавіші> …]
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { BasicSoundBank, SoundBankLoader, SpessaSynthProcessor } from "spessasynth_core"
import { NOTA_OVERLAYS, instrumentLabel, selectProgram } from "@/lib/nota/instruments"

const SR = 48000
const pub = join(process.cwd(), "public")
const file = (url: string) => {
  const b = readFileSync(join(pub, url))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}
/** Зважування К (48 кГц): підйом верхів і зріз низів, як чує вухо. */
function kweight(x: Float32Array): Float32Array {
  const stage = (b: number[], a: number[], inp: Float32Array) => {
    const y = new Float32Array(inp.length)
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0
    for (let i = 0; i < inp.length; i++) {
      const v = b[0] * inp[i] + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2
      x2 = x1
      x1 = inp[i]
      y2 = y1
      y1 = v
      y[i] = v
    }
    return y
  }
  return stage([1, -2, 1], [-1.99004745483398, 0.99007225036621], stage([1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585], x))
}
await BasicSoundBank.isSF3DecoderReady
for (const arg of process.argv.slice(2)) {
  const [prog, ks] = arg.split(":")
  const program = Number(prog)
  const keys = ks.split(",").map(Number)
  const synth = new SpessaSynthProcessor(SR, { eventsEnabled: false })
  await synth.processorInitialized
  synth.setSystemParameter("reverbGain", 0)
  synth.setSystemParameter("chorusGain", 0)
  synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(file("/soundfonts/nota-gm-v1.sf3")), "main")
  const seen = new Set<string>()
  const used: string[] = []
  for (const o of NOTA_OVERLAYS) {
    if (o.program !== program) continue
    const id = o.bank ? `${o.url}@${o.bank}` : o.url
    if (seen.has(id)) continue
    seen.add(id)
    synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(file(o.url)), id, o.bank)
    const m = synth.soundBankManager
    m.priorityOrder = [id, ...m.priorityOrder.filter((x) => x !== id)]
    used.push(o.url.split("/").pop()!)
  }
  selectProgram(synth, 0, program)
  synth.controllerChange(0, 7, 100)
  synth.controllerChange(0, 11, 127)
  const out: string[] = []
  const all: number[] = []
  for (const key of keys) {
    const n = Math.round(1.6 * SR)
    const L = new Float32Array(n)
    const R = new Float32Array(n)
    synth.noteOn(0, key, 80)
    for (let i = 0; i < n; i += 128) {
      if (i >= 1.3 * SR && i - 128 < 1.3 * SR) synth.noteOff(0, key)
      synth.process(L, R, i, Math.min(128, n - i))
    }
    // Дати ноті стихнути перед наступною.
    const tail = new Float32Array(SR)
    for (let i = 0; i < SR; i += 128) synth.process(tail, new Float32Array(SR), i, Math.min(128, SR - i))
    let s = 0
    const a = Math.round(0.2 * SR)
    const b = Math.round(1.2 * SR)
    const kl = kweight(L)
    const kr = kweight(R)
    for (let i = a; i < b; i++) s += (kl[i] * kl[i] + kr[i] * kr[i]) / 2
    const db = 10 * Math.log10(s / (b - a) + 1e-15)
    all.push(db)
    out.push(`${key}:${db.toFixed(1)}`)
  }
  const mean = all.reduce((x, y) => x + y, 0) / all.length
  console.log(`${String(program).padStart(5)} ${instrumentLabel(program).padEnd(28)} у середньому ${mean.toFixed(1)} дБ  | ${out.join(" ")}  | ${used.join(", ") || "загальний банк"}`)
}
