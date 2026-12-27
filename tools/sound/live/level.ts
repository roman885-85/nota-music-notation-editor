// Гучність нового банку поруч із теперішнім — нота за нотою, за трьох сил удару (50, 72, 100), як її чути (зважування К,
// ITU-R BS.1770). Щоб у партитурі інструмент не вистрибував і не губився після заміни записів.
//
//   node tools/scan-ts/run.mjs $PWD/tools/sound/live/level.ts <теперішній.sf3>:<банк> <новий.sf3>:<банк> <програма> <низ> <верх> [крок] [--hold 1.6]
// --hold — скільки тримати ноту, с (приглушені ноти гітари звучать чверть секунди: --hold 0.25, міряється від початку).
import { readFileSync } from "node:fs"
import { SpessaSynthProcessor, SoundBankLoader, BasicSoundBank } from "spessasynth_core"

const SR = 48000
await BasicSoundBank.isSF3DecoderReady
const argv = process.argv.slice(2)
const hi0 = argv.indexOf("--hold")
const HOLD = hi0 >= 0 ? Number(argv.splice(hi0, 2)[1]) : 1.6
const [A, B, prog, loArg, hiArg, stepArg] = argv
const lo = Number(loArg), hi = Number(hiArg), step = Number(stepArg ?? 2)
const VELS = [50, 72, 100]

/** Зважування К, коефіцієнти для 48 кГц. */
function kweight(x: Float32Array): Float32Array {
  const run = (y: Float32Array, b: number[], a: number[]) => {
    const o = new Float32Array(y.length)
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0
    for (let i = 0; i < y.length; i++) {
      const v = b[0] * y[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2
      x2 = x1; x1 = y[i]; y2 = y1; y1 = v
      o[i] = v
    }
    return o
  }
  const y = run(x, [1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585])
  return run(y, [1, -2, 1], [1, -1.99004745483398, 0.99007225036621])
}

async function measure(spec: string): Promise<Map<string, number>> {
  const [file, bank] = spec.split(":")
  const b = readFileSync(file)
  const out = new Map<string, number>()
  const s = new SpessaSynthProcessor(SR, { enableEventSystem: false })
  s.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), "b")
  await s.processorInitialized
  s.setSystemParameter("reverbGain", 0)
  s.setSystemParameter("chorusGain", 0)
  s.controllerChange(0, 0, Number(bank))
  s.programChange(0, Number(prog))
  const n = Math.round(SR * HOLD)
  for (let key = lo; key <= hi; key += step)
    for (const vel of VELS) {
      const L = new Float32Array(n), R = new Float32Array(n)
      s.noteOn(0, key, vel)
      for (let i = 0; i < n; i += 128) s.process(L, R, i, Math.min(128, n - i))
      s.noteOff(0, key)
      s.controllerChange(0, 120, 0)
      let e = 0
      const from = HOLD >= 1 ? Math.round(0.1 * SR) : 0
      for (const ch of [kweight(L), kweight(R)]) for (let i = from; i < n; i++) e += ch[i] * ch[i]
      out.set(`${key}:${vel}`, 10 * Math.log10(e / (n - from) + 1e-14))
    }
  return out
}

const [a, b] = [await measure(A), await measure(B)]
const med = (x: number[]) => [...x].sort((p, q) => p - q)[x.length >> 1]
console.log(`${prog}: різниця «новий − теперішній», дБ; клавіші ${lo}–${hi}`)
for (const vel of VELS) {
  const d: number[] = []
  const row: string[] = []
  for (let key = lo; key <= hi; key += step) {
    const x = b.get(`${key}:${vel}`)! - a.get(`${key}:${vel}`)!
    d.push(x)
    row.push(`${key}:${b.get(`${key}:${vel}`)!.toFixed(0)}/${x.toFixed(0)}`)
  }
  console.log(`  сила ${vel}: медіана ${med(d).toFixed(1)} | клавіша:рівень/різниця ${row.join(" ")}`)
}
