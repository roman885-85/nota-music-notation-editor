// Зібрати файл інструмента з пресетів кількох файлів, кожен — у свій банк (15.12, перевірка інструментів за живим
// еталоном, tools/sound/audit/README.md): звичайний звук — той, що ближчий до живого музиканта, решта — варіантами.
//
//   node tools/scan-ts/run.mjs $PWD/tools/sound/rebank.ts <вихід.sf3> <файл.sf3>:<банк>:<програма>[=<новий банк>[:<нова програма>]] …
//       [--name «…»]
//
// (15.12 тут був і фільтр нижніх частот пресета — генератор initialFilterFc у спільній зоні пресета, для баса пальцями
// із записів баса медіатором. Програвач spessasynth його не чує: три проби — без фільтра, 2500 і 1200 Гц — звучали
// однаково, до тисячної відстані на 18 записах. Прибрано.)
//
// Скрипка v7: звичайний звук — загальний банк (GeneralUser GS), записи Айови — варіантом у банку 6 (двійник — 16),
// VSCO — як були (5 і 15), прийоми гри — як були (20–22):
//   … public/soundfonts/nota-violin-v7.sf3 public/soundfonts/nota-gm-v1.sf3:0:40=0 \
//       public/soundfonts/nota-violin-v6.sf3:0:40=6 public/soundfonts/nota-violin-v6.sf3:10:40=16 \
//       public/soundfonts/nota-violin-v6.sf3:5:40 public/soundfonts/nota-violin-v6.sf3:15:40 …
//
// Записи не перестискаються: дані Vorbis переносяться як є (звук — байт у байт той самий). Однойменні записи, інструменти
// й пресети з різних файлів отримують різні назви — spessasynth зводить однойменні в один (clonePreset).
import { readFileSync, writeFileSync } from "node:fs"
// @ts-expect-error — без типів
import { BasicSoundBank, SoundBankLoader } from "spessasynth_core"

await BasicSoundBank.isSF3DecoderReady
const argv = process.argv.slice(2)
let title = ""
const ni = argv.indexOf("--name")
if (ni >= 0) title = argv.splice(ni, 2)[1]
const [out, ...specs] = argv
if (!out || !specs.length) {
  console.error("rebank.ts <вихід.sf3> <файл.sf3>:<банк>:<програма>[=<новий банк>] … [--name «…»]")
  process.exit(1)
}

const bank = new BasicSoundBank()
const used = { s: new Set<string>(), i: new Set<string>(), p: new Set<string>() }
/** Назва, якої ще немає (до 20 знаків, як у SF2): «violin 69L» → «violin 69L~1». */
function unique(name: string, set: Set<string>): string {
  let m = name.slice(0, 20)
  for (let k = 1; set.has(m); k++) m = `${name.slice(0, 19 - String(k).length)}~${k}`
  set.add(m)
  return m
}
const sources = new Map<string, any>()
function source(file: string): any {
  if (!sources.has(file)) {
    const b = readFileSync(file)
    const src = SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
    for (const s of src.samples) s.name = unique(s.name, used.s)
    for (const x of src.instruments) x.name = unique(x.name, used.i)
    sources.set(file, src)
  }
  return sources.get(file)
}

const credits = new Set<string>()
const made: string[] = []
for (const spec of specs) {
  const m = spec.match(/^(.*):(\d+):(\d+)(?:=(\d+)(?::(\d+))?)?$/)
  if (!m) throw new Error(`не розібрано: ${spec}`)
  const [, file, b, p, nb, np] = m
  const src = source(file)
  const preset = src.presets.find((x: any) => x.bankMSB === Number(b) && x.program === Number(p) && !x.isGMGSDrum)
  if (!preset) throw new Error(`${file}: немає пресета ${b}:${p}`)
  preset.name = unique(preset.name, used.p)
  const copy = bank.clonePreset(preset)
  copy.bankMSB = nb === undefined ? Number(b) : Number(nb)
  copy.bankLSB = 0
  if (np !== undefined) copy.program = Number(np)
  made.push(`${copy.bankMSB}:${copy.program} ${copy.name} ← ${file.split("/").pop()} ${b}:${p}`)
  const info = src.soundBankInfo
  credits.add(`${file.split("/").pop()}: ${info.name ?? ""} — ${(info.copyright || info.comment || "").split("\n")[0]}`)
}
bank.flush()
bank.soundBankInfo.name = title || `Nota — ${out.split("/").pop()}`
bank.soundBankInfo.comment = `Presets assembled from:\n${[...credits].join("\n")}\n(tools/sound/rebank.ts; samples copied as is)`
const compressed = bank.samples.filter((s: any) => s.isCompressed).length
if (compressed === bank.samples.length) bank.soundBankInfo.version = { major: 3, minor: 0 }
const bin = bank.writeSF2({ software: "spessasynth_core rebank.ts", writeDefaultModulators: true, writeExtendedLimits: true })
writeFileSync(out, new Uint8Array(bin))
console.log(`${out}: ${(bin.byteLength / 1048576).toFixed(2)} МБ, записів ${bank.samples.length} (стиснених ${compressed})`)
for (const l of made) console.log("  " + l)
