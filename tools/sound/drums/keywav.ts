// Окремі клавіші банку — у файли WAV (для вимірів висоти й прослуховування): кожна клавіша заданої сили, одна за одною.
//   node tools/sound/live/run.mjs ../drums/keywav.ts <банк.sf3> <тека> [--ch 9|0] [--keys 45,46,50] [--vel 100] [--sec 3] [--hold 0.1]
// --ch 9 — набір ударних (типово), --ch 0 — інструмент із висотою (перший пресет банку 0). Файли: <тека>/<клавіша>-<сила>.wav
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { BasicSoundBank, SoundBankLoader, SpessaSynthProcessor } from "spessasynth_core"

const SR = 48000
const args = process.argv.slice(2)
const files = args.filter((a, i) => !a.startsWith("--") && !(args[i - 1] ?? "").startsWith("--"))
const opt = (name: string, d: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : d
}
const ch = Number(opt("ch", "9"))
const keys = opt("keys", "60").split(",").map(Number)
const vels = opt("vel", "100").split(",").map(Number)
const sec = Number(opt("sec", "3"))
const hold = Number(opt("hold", "0.1"))
const [file, dir] = files
await BasicSoundBank.isSF3DecoderReady
const b = readFileSync(file)
const bank = SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
const wantBank = Number(opt("bank", "0"))
const wantProgram = opt("program", "")
const preset =
  (ch === 9
    ? bank.presets.find((p) => p.isGMGSDrum && (wantProgram === "" || p.program === Number(wantProgram)))
    : bank.presets.find((p) => !p.isGMGSDrum && p.bankMSB === wantBank && (wantProgram === "" || p.program === Number(wantProgram)))) ?? bank.presets[0]
const synth = new SpessaSynthProcessor(SR, { eventsEnabled: false })
await synth.processorInitialized
synth.setSystemParameter("reverbGain", 0)
synth.setSystemParameter("chorusGain", 0)
synth.soundBankManager.addSoundBank(bank, "main")
if (ch !== 9 && wantBank) synth.controllerChange(ch, 0, wantBank)
synth.programChange(ch, preset.program)
synth.controllerChange(ch, 7, 100)
synth.controllerChange(ch, 11, 127)
synth.controllerChange(ch, 10, 64)
mkdirSync(dir, { recursive: true })
const n = Math.round(sec * SR)
for (const key of keys)
  for (const vel of vels) {
    const L = new Float32Array(n)
    const R = new Float32Array(n)
    synth.noteOn(ch, key, vel)
    for (let i = 0; i < n; i += 128) {
      if (i >= hold * SR && i - 128 < hold * SR) synth.noteOff(ch, key)
      synth.process(L, R, i, Math.min(128, n - i))
    }
    synth.stopAllChannels(true)
    const out = Buffer.alloc(44 + n * 4)
    out.write("RIFF", 0)
    out.writeUInt32LE(36 + n * 4, 4)
    out.write("WAVEfmt ", 8)
    out.writeUInt32LE(16, 16)
    out.writeUInt16LE(1, 20)
    out.writeUInt16LE(2, 22)
    out.writeUInt32LE(SR, 24)
    out.writeUInt32LE(SR * 4, 28)
    out.writeUInt16LE(4, 32)
    out.writeUInt16LE(16, 34)
    out.write("data", 36)
    out.writeUInt32LE(n * 4, 40)
    for (let i = 0; i < n; i++) {
      out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(L[i] * 32767))), 44 + i * 4)
      out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(R[i] * 32767))), 46 + i * 4)
    }
    writeFileSync(join(dir, `${key}-${vel}.wav`), out)
  }
console.log(`${preset.bankMSB}:${preset.program} «${preset.name}» → ${dir}: клавіші ${keys.join(", ")}, сила ${vels.join(", ")}`)
