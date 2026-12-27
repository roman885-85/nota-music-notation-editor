// Живі записи (prep.py: WAV + takes.json) → банк SF3. Звук записів не змінюється нічим: кожен лягає на повну шкалу, а
// гучність ноти — одне число на запис (приглушення зони), без вирівнювання всередині ноти, без обмежувача, без фільтрів.
//
//   node tools/scan-ts/run.mjs $PWD/tools/sound/live/bank.ts <вихід.sf3> <програма> <назва> <тека записів> [ще тека — другий дубль]
//       --level -14.6 [--release 0.25] [--quality 0.5] [--rise 90] [--twin 10] [--twin-attack 25] [--credit "…"]
//
// Пресети: банк 0 — нота від самого початку запису (смичок торкається струни); банк 10 (--twin) — та сама нота з того самого
// запису, але від миті, коли звук дійшов до половини гучності: нею грають ноти всередині зв'язної фрази. Далі вона росте
// так, як її вів музикант. (Живий скрипаль, KRAISLER, 830 стиків: нова нота фрази вступає на 3–4 дБ тихішою і доходить до
// повної сили за ~200 мс.) Другий дубль (інші записи тих самих нот) — банки 1 і 11.
//
// --level — гучність ноти середньої сили (К-зважена, дБ), коли приглушення немає; звідки число — level.ts поруч із
// теперішнім банком. Запис, чий пік не дає дійти до неї, піднімає сталий модулятор зони (гучніше самого запису банк SF2
// зберегти не може — межа шкали).
import { readFileSync, writeFileSync } from "node:fs"
import { spawn } from "node:child_process"
import { homedir } from "node:os"
import {
  BasicInstrument, BasicPreset, BasicSample, BasicSoundBank, GeneratorTypes as G, Modulator, ModulatorSource, SampleTypes,
} from "spessasynth_core"

type Take = { file: string; key: number; dyn: "pp" | "mf" | "ff"; tune: number; s: number | null; e: number | null; sr: number; leg: number; level: number }
const args = process.argv.slice(2)
const opt: Record<string, string> = {}
for (let i = args.length - 2; i >= 0; i--) if (args[i].startsWith("--")) { opt[args[i].slice(2)] = args[i + 1]; args.splice(i, 2) }
const [out, programArg, name, ...dirs] = args
const program = Number(programArg)
const LEVEL = Number(opt.level ?? -15)
const release = Number(opt.release ?? 0.25)
const quality = Number(opt.quality ?? 0.5)
const twinBank = opt.twin === undefined ? undefined : Number(opt.twin)
const twinAttack = Number(opt["twin-attack"] ?? 25) / 1000
/** Повільний початок (pp: смичок шепоче 200–400 мс, поки нота стане чутною) — з того самого запису, але не раніше ніж за
 *  стільки мс до половини гучності: інакше нота відстає від долі. Сам хід звуку не змінюється. */
const rise = Number(opt.rise ?? 90) / 1000
const ENC = `${process.env.SFTOOLS ?? `${homedir()}/Documents/nota-omr/sound/sftools`}/vorbisenc_pipe`
const BOUNDS = { pp: [0, 56], mf: [57, 85], ff: [86, 127] } as const
const tc = (sec: number) => Math.round(1200 * Math.log2(Math.max(sec, 0.001)))

function readFloatWav(file: string): Float32Array {
  const b = readFileSync(file)
  let p = 12
  while (p + 8 <= b.length) {
    const id = b.toString("ascii", p, p + 4), size = b.readUInt32LE(p + 4)
    if (id === "fmt " && (b.readUInt16LE(p + 10) !== 1 || b.readUInt16LE(p + 22) !== 32)) throw new Error(`чекаю моно, 32 біти з рухомою комою: ${file}`)
    if (id === "data") {
      const x = new Float32Array(size / 4)
      for (let i = 0; i < x.length; i++) x[i] = b.readFloatLE(p + 8 + i * 4)
      return x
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
let boosted = 0, most = 0, n = 0
for (const [d, dir] of dirs.entries()) {
  const takes = JSON.parse(readFileSync(`${dir}/takes.json`, "utf8")) as Take[]
  const main = new BasicInstrument(), twin = new BasicInstrument()
  main.name = `${name.slice(0, 16)} ${d + 1}`
  twin.name = `${name.slice(0, 13)} ${d + 1} leg`
  // Стискання — по 16 записів разом.
  const packed: Uint8Array[] = []
  for (let i = 0; i < takes.length; i += 16)
    packed.push(...(await Promise.all(takes.slice(i, i + 16).map((t) => encode(readFloatWav(`${dir}/${t.file}`), t.sr, quality)))))
  // Клавіші без свого запису (краї діапазону; пропущені ноти) грає найближчий запис того самого шару.
  for (const dyn of ["pp", "mf", "ff"] as const) {
    const own = takes.map((t, i) => ({ t, i })).filter((x) => x.t.dyn === dyn).sort((a, b) => a.t.key - b.t.key)
    own.forEach(({ t, i }, j) => {
      const lo = j === 0 ? 0 : Math.floor((own[j - 1].t.key + t.key) / 2) + 1
      const hi = j === own.length - 1 ? 127 : Math.floor((t.key + own[j + 1].t.key) / 2)
      const s = new BasicSample(`${name.slice(0, 8)} ${d + 1}${dyn} ${t.key}`, t.sr, t.key, 0, SampleTypes.monoSample, t.s ?? 0, t.e ?? 0)
      s.setCompressedData(packed[i])
      if (t.s === null) { s.loopStart = 0; s.loopEnd = s.getAudioData().length - 1 }
      bank.addSamples(s)
      for (const [inst, from] of [[main, Math.max(0, t.leg - rise)], [twin, t.leg]] as const) {
        const z = inst.createZone(s)
        z.keyRange = { min: lo, max: hi }
        z.velRange = { min: BOUNDS[dyn][0], max: BOUNDS[dyn][1] }
        z.setGenerator(G.overridingRootKey, t.key)
        const cents = Math.round(-t.tune)
        if (cents) z.setGenerator(G.fineTune, cents)
        z.setGenerator(G.sampleModes, t.s === null ? 0 : 1)
        const skip = Math.round(from * t.sr)
        if (skip) {
          z.setGenerator(G.startAddrsOffset, skip % 32768)
          if (skip >= 32768) z.setGenerator(G.startAddrsCoarseOffset, Math.floor(skip / 32768))
        }
        // level — скільки дБ від запису на повній шкалі до мети (0 — мета сама): приглушити чи підняти сталою.
        const db = LEVEL + t.level
        if (db <= 0) z.setGenerator(G.initialAttenuation, Math.round((-db * 10) / 0.4))
        else {
          z.addModulators(new Modulator(new ModulatorSource(0, 0, false, false, false), new ModulatorSource(0, 0, false, false, false), G.initialAttenuation, Math.round(-db * 10), 0))
          if (inst === main) { boosted++; most = Math.max(most, db) }
        }
      }
      n++
    })
  }
  const kinds: [BasicInstrument, number, number, string][] = [[main, d, 0.008, ""]]
  if (twinBank !== undefined) kinds.push([twin, twinBank + d, twinAttack, " leg"])
  for (const [inst, msb, attack, tail] of kinds) {
    inst.globalZone.setGenerator(G.attackVolEnv, tc(attack))
    inst.globalZone.setGenerator(G.releaseVolEnv, tc(release))
    bank.addInstruments(inst)
    const p = new BasicPreset(bank)
    p.name = `${name.slice(0, 14)}${d ? ` ${d + 1}` : ""}${tail}`
    p.program = program
    p.bankMSB = msb
    p.bankLSB = 0
    p.createZone(inst)
    bank.addPresets(p)
  }
}
bank.soundBankInfo.name = name
bank.soundBankInfo.copyright = opt.credit ?? ""
bank.soundBankInfo.comment = `${opt.credit ?? ""}\nNota: tools/sound/live (prep.py, bank.ts); recordings are not processed.`
bank.soundBankInfo.version = { major: 3, minor: 0 }
bank.flush()
const bin = bank.writeSF2({ software: "spessasynth_core tools/sound/live/bank.ts", writeDefaultModulators: true, writeExtendedLimits: true })
writeFileSync(out, new Uint8Array(bin))
console.log(`${out}: ${(bin.byteLength / 1048576).toFixed(2)} МБ, записів ${n}; піднято сталою ${boosted} (найбільше на ${most.toFixed(1)} дБ)`)
