// Один звук банку — у файл, щоб послухати чи поміряти: нота за нотою, сухо (без залу), 48 кГц, f32 стерео.
//   node tools/scan-ts/run.mjs $PWD/tools/sound/real/note.ts <файл.sf3> <банк>:<програма> <вихід.f32> "клавіша:сила:тривалість[,…]" [--gap 0.3] [--tail 1]
// Ноти йдуть одна за одною (через + — разом: "60+64+67:72:2"). Друкує, коли яка почалась.
import { readFileSync, writeFileSync } from "node:fs"
import { SpessaSynthProcessor, SoundBankLoader, BasicSoundBank } from "spessasynth_core"
const SR = 48000
await BasicSoundBank.isSF3DecoderReady
const a = process.argv.slice(2)
const opt = (k: string, d: string) => (a.includes(k) ? a[a.indexOf(k) + 1] : d)
const [file, preset, out, notes] = a
const gap = Number(opt("--gap", "0.3")), tail = Number(opt("--tail", "1"))
const [bank, prog] = preset.split(":").map(Number)
const b = readFileSync(file)
const s = new SpessaSynthProcessor(SR, { enableEventSystem: false })
s.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), "b")
await s.processorInitialized
s.setSystemParameter("reverbGain", 0)
s.setSystemParameter("chorusGain", 0)
const ch = bank === 128 ? 9 : 0
if (ch === 0) s.controllerChange(0, 0, bank)
s.programChange(ch, prog)
const parts: Float32Array[] = []
const run = (sec: number) => {
  const n = Math.ceil((sec * SR) / 128) * 128
  const L = new Float32Array(n), R = new Float32Array(n), o = new Float32Array(n * 2)
  for (let i = 0; i < n; i += 128) s.process(L, R, i, 128)
  for (let i = 0; i < n; i++) { o[2 * i] = L[i]; o[2 * i + 1] = R[i] }
  parts.push(o)
  return n
}
let at = 0
for (const spec of notes.split(",")) {
  const [keys, vel, dur] = spec.split(":")
  const ks = keys.split("+").map(Number)
  console.log(`${(at / SR).toFixed(2)} с: ${keys} сила ${vel}`)
  for (const k of ks) s.noteOn(ch, k, Number(vel))
  at += run(Number(dur))
  for (const k of ks) s.noteOff(ch, k)
  at += run(gap)
}
at += run(tail)
const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
let p = 0
for (const x of parts) { all.set(x, p); p += x.length }
writeFileSync(out, new Uint8Array(all.buffer))
