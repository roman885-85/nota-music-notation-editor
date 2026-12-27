// Зони пресета банку — числа, якими він грає (для звірки нового банку з попереднім):
//   node tools/scan-ts/run.mjs $PWD/tools/sound/real/zones.ts <файл.sf3> <банк>:<програма> [скільки зон]
import { readFileSync } from "node:fs"
// @ts-expect-error — без типів
import { BasicSoundBank, SoundBankLoader, GeneratorTypes as generatorTypes } from "spessasynth_core"
await BasicSoundBank.isSF3DecoderReady
const [file, sel, n = "3"] = process.argv.slice(2)
const [bk, pr] = sel.split(":").map(Number)
const b = readFileSync(file)
const bank = SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
const p = bank.presets.find((x: any) => x.bankMSB === bk && x.program === pr)
if (!p) throw new Error("немає пресета")
const names = Object.fromEntries(Object.entries(generatorTypes).map(([k, v]) => [v, k]))
const gens = (z: any) =>
  (z.generators ?? [])
    .map((g: any) => {
      const t = g.generatorType ?? g.type, v = g.generatorValue ?? g.value
      return `${names[t] ?? t}=${v}`
    })
    .join(" ")
console.log(`пресет «${p.name}»: спільне [${gens(p.globalZone)}]`)
for (const pz of p.zones) {
  const inst = pz.instrument
  console.log(` зона пресета [${gens(pz)}] → інструмент «${inst.name}»: спільне [${gens(inst.globalZone)}], зон ${inst.zones.length}`)
  for (const z of inst.zones.slice(0, Number(n))) {
    const s = z.sample
    console.log(`   ${z.keyRange.min}–${z.keyRange.max} сила ${z.velRange.min}–${z.velRange.max} «${s.name}» ${s.sampleRate} Гц корінь ${s.originalKey} поправка ${s.pitchCorrection} петля ${s.loopStart}–${s.loopEnd} [${gens(z)}]`)
  }
}
