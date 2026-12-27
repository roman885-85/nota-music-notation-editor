// Гучність клавіш набору ударних: кожна клавіша — окремий удар заданої сили, найгучніші 50 мс, зважено «як чути»
// (К, ITU-R BS.1770). Два набори поруч — видно, де новий запис гучніший чи тихіший за попередній звук клавіші:
// так зводиться гучність доданих записів (drum_kit.mjs, поле att) до тієї, з якою клавіша звучала досі.
//   node tools/sound/live/run.mjs ../drums/kitlevel.ts <було.sf3> <стало.sf3> [--vel 100] [--keys 27-87] [--att]
// --att — друкує готові значення приглушення (дБ) для клавіш, що змінились.
import { readFileSync } from "node:fs"
import { BasicSoundBank, SoundBankLoader, SpessaSynthProcessor } from "spessasynth_core"

const SR = 48000
const args = process.argv.slice(2)
const files = args.filter((a, i) => !a.startsWith("--") && !(args[i - 1] ?? "").startsWith("--"))
const opt = (name: string, d: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : d
}
const vel = Number(opt("vel", "100"))
const [lo, hi] = opt("keys", "27-100").split("-").map(Number)
// --ch 0 — банк інструмента з висотою (литаври, коробочка): перший пресет файла, звичайний канал.
const ch = Number(opt("ch", "9"))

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
const peaks = new Map<string, number>()
await BasicSoundBank.isSF3DecoderReady
async function levels(file: string): Promise<Map<number, number>> {
  const b = readFileSync(file)
  const bank = SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
  const preset = (ch === 9 ? bank.presets.find((p) => p.isGMGSDrum) : bank.presets.find((p) => p.bankMSB === 0)) ?? bank.presets[0]
  const synth = new SpessaSynthProcessor(SR, { eventsEnabled: false })
  await synth.processorInitialized
  synth.setSystemParameter("reverbGain", 0)
  synth.setSystemParameter("chorusGain", 0)
  synth.soundBankManager.addSoundBank(bank, "main")
  synth.programChange(ch, preset.program)
  synth.controllerChange(ch, 7, 100)
  synth.controllerChange(ch, 11, 127)
  synth.controllerChange(ch, 10, 64)
  const out = new Map<number, number>()
  const n = Math.round(1.0 * SR)
  const win = Math.round(0.05 * SR)
  for (let key = lo; key <= hi; key++) {
    if (!preset.getVoiceParameters(key, vel).length) continue
    const L = new Float32Array(n)
    const R = new Float32Array(n)
    synth.noteOn(ch, key, vel)
    for (let i = 0; i < n; i += 128) {
      if (i >= 0.1 * SR && i - 128 < 0.1 * SR) synth.noteOff(ch, key)
      synth.process(L, R, i, Math.min(128, n - i))
    }
    synth.stopAllChannels(true)
    const kl = kweight(L)
    const kr = kweight(R)
    let sum = 0
    let best = 0
    for (let i = 0; i < n; i++) {
      sum += (kl[i] * kl[i] + kr[i] * kr[i]) / 2
      if (i >= win) sum -= (kl[i - win] * kl[i - win] + kr[i - win] * kr[i - win]) / 2
      if (i >= win - 1) best = Math.max(best, sum / win)
    }
    out.set(key, 10 * Math.log10(best + 1e-15))
    let top = 0
    for (let i = 0; i < n; i++) top = Math.max(top, Math.abs(L[i]), Math.abs(R[i]))
    peaks.set(`${file}|${key}`, 20 * Math.log10(top + 1e-9))
  }
  return out
}
const a = await levels(files[0])
const b = files[1] ? await levels(files[1]) : null
const att: string[] = []
for (let key = lo; key <= hi; key++) {
  const x = a.get(key)
  const y = b?.get(key)
  if (x === undefined && y === undefined) continue
  const d = x !== undefined && y !== undefined ? y - x : NaN
  if (!b) console.log(`${key}: ${x!.toFixed(1)} дБ`)
  else if (Math.abs(d) >= 0.05 || Number.isNaN(d))
    console.log(
      `${String(key).padStart(3)}: було ${x === undefined ? "  —  " : x.toFixed(1)}  стало ${y === undefined ? "  —  " : y.toFixed(1)}  різниця ${Number.isNaN(d) ? "—" : (d > 0 ? "+" : "") + d.toFixed(1)}   пік: було ${(peaks.get(`${files[0]}|${key}`) ?? NaN).toFixed(1)}, стало ${(peaks.get(`${files[1]}|${key}`) ?? NaN).toFixed(1)}`,
    )
  if (!Number.isNaN(d) && Math.abs(d) >= 0.05) att.push(`${key}: ${d.toFixed(1)}`)
}
if (args.includes("--att")) console.log(`різниця (стало − було), дБ → { ${att.join(", ")} }`)
