// Банк SF3 зі справжніх записів за розміткою JSON (26.12). Власник: «используй высококачественные семплы настоящих
// инструментов и они должны играть, никаких исскуственных ситнтезирований». Тут запис лише стискається (Vorbis) і
// лягає в зону: клавіші, сили удару, гучність (одне число на зону), петля. Усе, що треба вирішити про запис (де він
// починається, скільки звучить, чи є петля), вирішує підготовка — guitars.py, piano.py, harp.py поруч.
//
//   node tools/scan-ts/run.mjs $PWD/tools/sound/real/bank.ts <розмітка.json> <вихід.sf3>
//
// Розмітка: { name, credit, comment?, quality? (Vorbis, типово 0.5), dir (тека WAV),
//   samples: { <ід>: { file, root, tune? (центи: наскільки запис вищий за ноту), loop?: [початок, кінець] (зразки) } },
//   presets: [ { bank, program, name, attack? (с), release? (с), drum?, zones: [ { s: <ід>, lo, hi, vlo?, vhi?, db?
//     (гучність відносно запису; понад 0 — підняття), from? (с: грати не з початку), pan?, release?, attack?, decay?
//     (с на 100 дБ — лише для зон із петлею), hold? } ] } ] }
// WAV — 32 біти з рухомою комою, моно або стерео (стерео йде парою зразків).
import { readFileSync, writeFileSync } from "node:fs"
import { spawn } from "node:child_process"
import { homedir } from "node:os"
import {
  BasicInstrument, BasicPreset, BasicSample, BasicSoundBank, GeneratorTypes as G, Modulator, ModulatorSource, SampleTypes,
} from "spessasynth_core"

type Sample = { file: string; root: number; tune?: number; loop?: [number, number]; quality?: number }
type Zone = { s: string; lo: number; hi: number; vlo?: number; vhi?: number; db?: number; from?: number; pan?: number; attack?: number; release?: number; decay?: number; hold?: number; cents?: number }
type Preset = { bank: number; program: number; name: string; attack?: number; release?: number; drum?: boolean; zones: Zone[] }
type Spec = { name: string; credit: string; comment?: string; quality?: number; dir: string; samples: Record<string, Sample>; presets: Preset[] }

const [specFile, out] = process.argv.slice(2)
const spec = JSON.parse(readFileSync(specFile, "utf8")) as Spec
const ENC = `${process.env.SFTOOLS ?? `${homedir()}/Documents/nota-omr/sound/sftools`}/vorbisenc_pipe`
const tc = (sec: number) => Math.round(1200 * Math.log2(Math.max(sec, 0.001)))

function readFloatWav(file: string): { sr: number; ch: Float32Array[] } {
  const b = readFileSync(file)
  let p = 12
  let sr = 0
  let nch = 1
  while (p + 8 <= b.length) {
    const id = b.toString("ascii", p, p + 4)
    const size = b.readUInt32LE(p + 4)
    if (id === "fmt ") {
      nch = b.readUInt16LE(p + 10)
      sr = b.readUInt32LE(p + 12)
      if (b.readUInt16LE(p + 22) !== 32) throw new Error(`чекаю 32 біти з рухомою комою: ${file}`)
    }
    if (id === "data") {
      const n = Math.floor(size / 4 / nch)
      const ch = Array.from({ length: nch }, () => new Float32Array(n))
      for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) ch[c][i] = b.readFloatLE(p + 8 + (i * nch + c) * 4)
      return { sr, ch }
    }
    p += 8 + size + (size & 1)
  }
  throw new Error(`немає звуку: ${file}`)
}
const encode = (x: Float32Array, sr: number, q: number) =>
  new Promise<Uint8Array>((ok, fail) => {
    const p = spawn(ENC, [String(sr), String(q)])
    const parts: Buffer[] = []
    p.stdout.on("data", (c) => parts.push(c))
    p.on("error", fail)
    p.on("close", (c) => (c === 0 ? ok(new Uint8Array(Buffer.concat(parts))) : fail(new Error(`vorbisenc: ${c}`))))
    p.stdin.end(Buffer.from(x.buffer, x.byteOffset, x.byteLength))
  })

const bank = new BasicSoundBank()
const made: Record<string, { parts: BasicSample[]; sr: number; meta: Sample }> = {}
const used = new Set(spec.presets.flatMap((p) => p.zones.map((z) => z.s)))
const ids = Object.keys(spec.samples).filter((id) => used.has(id))
let seconds = 0
for (let i = 0; i < ids.length; i += 16)
  await Promise.all(
    ids.slice(i, i + 16).map(async (id) => {
      const m = spec.samples[id]
      const { sr, ch } = readFloatWav(`${spec.dir}/${m.file}`)
      const packed = await Promise.all(ch.map((c) => encode(c, sr, m.quality ?? spec.quality ?? 0.5)))
      seconds += ch[0].length / sr
      const parts = packed.map((bin, c) => {
        const type = ch.length === 1 ? SampleTypes.monoSample : c === 0 ? SampleTypes.leftSample : SampleTypes.rightSample
        const s = new BasicSample(`${id}${ch.length > 1 ? (c ? "R" : "L") : ""}`.slice(0, 39), sr, m.root, 0, type, m.loop?.[0] ?? 0, m.loop?.[1] ?? ch[c].length - 1)
        s.setCompressedData(bin)
        return s
      })
      made[id] = { parts, sr, meta: m }
    }),
  )
for (const id of ids) {
  const m = made[id]
  if (m.parts.length === 2) m.parts[0].setLinkedSample(m.parts[1], SampleTypes.leftSample)
  bank.addSamples(...m.parts)
}
let raised = 0
for (const [pi, p] of spec.presets.entries()) {
  const inst = new BasicInstrument()
  inst.name = `${p.name.slice(0, 30)} ${pi}`
  for (const z of p.zones) {
    const m = made[z.s]
    m.parts.forEach((s, c) => {
      const q = inst.createZone(s)
      q.keyRange = { min: z.lo, max: z.hi }
      q.velRange = { min: z.vlo ?? 0, max: z.vhi ?? 127 }
      q.setGenerator(G.overridingRootKey, m.meta.root)
      const cents = Math.round((z.cents ?? 0) - (m.meta.tune ?? 0))
      if (cents) {
        const semi = Math.trunc(cents / 100)
        if (semi) q.setGenerator(G.coarseTune, semi)
        if (cents - semi * 100) q.setGenerator(G.fineTune, cents - semi * 100)
      }
      q.setGenerator(G.sampleModes, m.meta.loop ? 1 : 0)
      const pan = m.parts.length === 2 ? (c === 0 ? -500 : 500) : Math.round((z.pan ?? 0) * 500)
      if (pan) q.setGenerator(G.pan, pan)
      const skip = Math.round((z.from ?? 0) * m.sr)
      if (skip) {
        q.setGenerator(G.startAddrsOffset, skip % 32768)
        if (skip >= 32768) q.setGenerator(G.startAddrsCoarseOffset, Math.floor(skip / 32768))
      }
      if (z.release !== undefined) q.setGenerator(G.releaseVolEnv, tc(z.release))
      if (z.attack !== undefined) q.setGenerator(G.attackVolEnv, tc(z.attack))
      if (z.hold !== undefined) q.setGenerator(G.holdVolEnv, tc(z.hold))
      if (z.decay !== undefined) {
        q.setGenerator(G.decayVolEnv, tc(z.decay))
        q.setGenerator(G.sustainVolEnv, 1000)
      }
      const db = z.db ?? 0
      if (db <= 0) q.setGenerator(G.initialAttenuation, Math.round((-db * 10) / 0.4))
      else {
        q.addModulators(new Modulator(new ModulatorSource(0, 0, false, false, false), new ModulatorSource(0, 0, false, false, false), G.initialAttenuation, Math.round(-db * 10), 0))
        raised++
      }
    })
  }
  inst.globalZone.setGenerator(G.attackVolEnv, tc(p.attack ?? 0.001))
  inst.globalZone.setGenerator(G.releaseVolEnv, tc(p.release ?? 0.3))
  bank.addInstruments(inst)
  const q = new BasicPreset(bank)
  q.name = p.name.slice(0, 39)
  q.program = p.program
  q.bankMSB = p.bank
  q.bankLSB = 0
  q.isGMGSDrum = p.drum === true
  q.createZone(inst)
  bank.addPresets(q)
}
bank.soundBankInfo.name = spec.name
bank.soundBankInfo.copyright = spec.credit
bank.soundBankInfo.comment = `${spec.credit}\n${spec.comment ?? ""}\nNota: tools/sound/real`
bank.soundBankInfo.version = { major: 3, minor: 0 }
bank.flush()
const bin = bank.writeSF2({ software: "spessasynth_core tools/sound/real/bank.ts", writeDefaultModulators: true, writeExtendedLimits: true })
writeFileSync(out, new Uint8Array(bin))
console.log(`${out}: ${(bin.byteLength / 1048576).toFixed(2)} МБ, записів ${ids.length} (${seconds.toFixed(0)} с звуку), пресетів ${spec.presets.length}${raised ? `, зон піднято ${raised}` : ""}`)
