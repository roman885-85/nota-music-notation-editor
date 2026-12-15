// Проби для «вуха» (мережа PANNs, tools/soundfont/live/ear_audit.py сайту): та сама фраза інструмента
// (lib/nota/instruments.ts instrumentPhrase — гама туди й назад, дві довгі ноти, акорд), зіграна різними банками —
// щоб порівняти попередній і новий звук того самого інструмента (README.md поруч, «Заміри»).
//
//   node tools/scan-ts/run.mjs $PWD/tools/sound/iowa/ear.ts <тека> мітка=файл.sf3@банк:програма[~центи] …
//   ~центи — вібрато, як його дає «виконавець» (lib/nota/midi.ts vibratos): колесо модуляції на витриманих нотах.
//   ^півтони — фраза вище чи нижче (^-12: чоловічий голос на програмі жіночого).
//   … ear.ts /tmp/ear flute-v5=public/soundfonts/nota-flute-v5.sf3@0:73 flute-v6=public/soundfonts/nota-flute-v6.sf3@0:73
//
// Вихід: <мітка>.f32 (48 кГц, стерео, без реверберації) і list.tsv (мітка, назва, група, вид, файл) — як у
// scripts/nota-ear-audit.mts сайту, тож ear_audit.py читає теку без змін.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { instrumentPhrase } from "../../../lib/nota/instruments"
// @ts-expect-error — без типів
import { SpessaSynthProcessor, SoundBankLoader } from "spessasynth_core"

const [out, ...specs] = process.argv.slice(2)
if (!out || !specs.length) throw new Error("ear.ts <тека> мітка=файл.sf3@банк:програма …")
mkdirSync(out, { recursive: true })
const SR = 48000
const load = (p: string) => {
  const b = readFileSync(p)
  return SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
}
const gm = load("public/soundfonts/nota-gm-v1.sf3")
const rows: string[] = []
for (const spec of specs) {
  const m = spec.match(/^([^=]+)=(.+)@(\d+):(\d+)(?:~(\d+))?(?:\^(-?\d+))?$/)
  if (!m) throw new Error(`не так: ${spec}`)
  const [, label, file, bankS, progS, vibS, shiftS] = m
  const shift = Number(shiftS ?? 0)
  const vib = vibS ? Math.min(127, Math.round((Number(vibS) / 50) * 127)) : 0
  const bank = Number(bankS)
  const program = Number(progS)
  const s = new SpessaSynthProcessor(SR, { enableEventSystem: false })
  s.soundBankManager.addSoundBank(gm, "main")
  s.soundBankManager.addSoundBank(load(file), "ov")
  s.soundBankManager.priorityOrder = ["ov", "main"]
  await s.processorInitialized
  s.setSystemParameter("reverbGain", 0)
  s.setSystemParameter("chorusGain", 0)
  s.controllerChange(0, 0, bank)
  s.programChange(0, program)
  const phrase = instrumentPhrase(program)
  const run = phrase.run.map((k) => k + shift)
  const chord = phrase.chord.map((k) => k + shift)
  type Ev = { at: number; on: boolean; key: number; vel: number; cc?: number }
  const evs: Ev[] = []
  let t = 0.05
  const line = [...run, ...[...run].reverse().slice(1)]
  // Вібрато ноти: рівний початок, за 0,1 с — розгортання за 0,2 с (як vibratos у midi.ts).
  const wheel = (at: number, len: number) => {
    if (!vib || len < 0.25) return
    evs.push({ at, on: false, key: -1, vel: 0, cc: 0 })
    for (let k = 1; k <= 4; k++) evs.push({ at: at + Math.min(0.12, len * 0.15) + (Math.min(0.25, len * 0.3) * k) / 4, on: false, key: -1, vel: 0, cc: Math.round((vib * k) / 4) })
  }
  for (const key of line) {
    evs.push({ at: t, on: true, key, vel: 84 }, { at: t + 0.4, on: false, key, vel: 0 })
    wheel(t, 0.4)
    t += 0.42
  }
  for (const key of [run[0], run[run.length - 1]]) {
    evs.push({ at: t, on: true, key, vel: 76 }, { at: t + 1.5, on: false, key, vel: 0 })
    wheel(t, 1.5)
    t += 1.55
  }
  for (const key of chord) evs.push({ at: t, on: true, key, vel: 80 }, { at: t + 1.8, on: false, key, vel: 0 })
  wheel(t, 1.8)
  t += 2.6
  evs.sort((a, b) => a.at - b.at || Number(a.on) - Number(b.on))
  const total = Math.floor(t * SR)
  const L = new Float32Array(total)
  const R = new Float32Array(total)
  let e = 0
  for (let k = 0; k < total; k += 128) {
    while (e < evs.length && evs[e].at * SR <= k) {
      const v = evs[e++]
      if (v.cc !== undefined) s.controllerChange(0, 1, v.cc)
      else if (v.on) s.noteOn(0, v.key, v.vel)
      else s.noteOff(0, v.key)
    }
    s.process(L, R, k, Math.min(128, total - k))
  }
  const f32 = Buffer.alloc(total * 8)
  for (let k = 0; k < total; k++) {
    f32.writeFloatLE(L[k], k * 8)
    f32.writeFloatLE(R[k], k * 8 + 4)
  }
  writeFileSync(`${out}/${label}.f32`, f32)
  rows.push([label, label, "", "запис", file.split("/").pop()].join("\t"))
  console.log(`${label}: ${(total / SR).toFixed(1)} с`)
}
writeFileSync(`${out}/list.tsv`, rows.join("\n") + "\n")
