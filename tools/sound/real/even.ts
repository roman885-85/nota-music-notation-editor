// Вирівняти гучність зон готового банку (27.12): одне число на записану ноту, записи не чіпаються (байт у байт ті самі).
//
//   node tools/scan-ts/run.mjs $PWD/tools/sound/real/even.ts <вхід.sf3> <вихід.sf3> <банк>:<програма> <корінь>:<дБ>,<корінь>:<дБ>…
//
// Англійський ріжок v2: сусідні записані ноти відрізнялись на 5 дБ (клавіші 60 і 61), і гама «стрибала» гучністю.
// Лишено третину різниці — низ у справжнього ріжка й має бути повнішим:
//   … nota-english-horn-v2.sf3 nota-english-horn-v2.sf3 0:69 53:-0.9,56:-1.2,59:-2.2,62:1.1,68:1.8,71:1.1,77:0.5
import { readFileSync, writeFileSync } from "node:fs"
import { BasicSoundBank, GeneratorTypes as G, Modulator, ModulatorSource, SoundBankLoader } from "spessasynth_core"

const [input, out, preset, list] = process.argv.slice(2)
if (!list) {
  console.error("even.ts <вхід.sf3> <вихід.sf3> <банк>:<програма> <корінь>:<дБ>,…")
  process.exit(1)
}
await BasicSoundBank.isSF3DecoderReady
const b = readFileSync(input)
const bank = SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
const [msb, program] = preset.split(":").map(Number)
const gain = new Map(list.split(",").map((x) => x.split(":").map(Number) as [number, number]))
const p = bank.presets.find((x) => x.bankMSB === msb && x.program === program)
if (!p) throw new Error(`немає пресета ${preset}`)
let zones = 0
for (const inst of new Set(p.zones.map((z) => z.instrument)))
  for (const z of inst.zones) {
    const root = z.getGenerator(G.overridingRootKey, z.sample.originalKey)
    const db = gain.get(root)
    if (!db) continue
    // Тихіше — генератором; гучніше за запис генератор не вміє, тож сталим модулятором (як у bank.ts).
    if (db < 0) z.setGenerator(G.initialAttenuation, z.getGenerator(G.initialAttenuation, 0) + Math.round((-db * 10) / 0.4))
    else z.addModulators(new Modulator(new ModulatorSource(0, 0, false, false, false), new ModulatorSource(0, 0, false, false, false), G.initialAttenuation, Math.round(-db * 10), 0))
    zones++
  }
const bin = bank.writeSF2({ software: "spessasynth_core tools/sound/real/even.ts", writeDefaultModulators: true, writeExtendedLimits: true })
writeFileSync(out, new Uint8Array(bin))
console.log(`${out}: зон змінено ${zones}, ${(readFileSync(out).length / 1e6).toFixed(2)} МБ`)
