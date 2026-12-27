// Скільки пам'яті займає звук партитури: які записи кожного банку розпаковує синтезатор, коли завантажує ноти
// (27.12: після нових роялів, гітар і піцикато сторінка програми виросла на ABBA з 2,2 до 3,6 ГБ — треба було знайти, на чому).
// Синтезатор тримає розпакований запис числами по 4 байти на відлік (48 кГц — 11 МБ на хвилину) і вже не віддає.
//
//   node tools/scan-ts/run.mjs $PWD/tools/sound/audit/memory.ts <файл.nota> [--live] [--top 12]
// --live — без нот живих рядків (їх синтезатор не грає й не розпаковує — як у програмі). Порядок і програми — як у програвача.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { BasicMIDI, BasicSoundBank, SoundBankLoader, SpessaSynthProcessor, SpessaSynthSequencer } from "spessasynth_core"
import { parseNota } from "@/lib/nota/nota-json"
import { soundLines, toMidi } from "@/lib/nota/midi"
import { NOTA_OVERLAYS, lineChannels } from "@/lib/nota/instruments"

const args = process.argv.slice(2)
const docPath = args[0]
const live = args.includes("--live")
const top = args.includes("--top") ? Number(args[args.indexOf("--top") + 1]) : 12
const pub = join(process.cwd(), "public")
const file = (url: string) => {
  const b = readFileSync(join(pub, url))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}
const doc = parseNota(readFileSync(docPath, "utf8"))
const wanted = new Set(soundLines(doc, {}).flatMap((l) => lineChannels(l, l.program).map((c) => c.file)))

await BasicSoundBank.isSF3DecoderReady
const synth = new SpessaSynthProcessor(48000, { eventsEnabled: false })
await synth.processorInitialized
const m = synth.soundBankManager
const banks: { id: string; bank: any; bytes: number }[] = []
const add = (id: string, url: string, offset?: number) => {
  const data = file(url)
  const bank = SoundBankLoader.fromArrayBuffer(data)
  banks.push({ id, bank, bytes: data.byteLength })
  m.addSoundBank(bank, id, offset)
  if (id !== "main") m.priorityOrder = [id, ...m.priorityOrder.filter((x: string) => x !== id)]
}
add("main", "/soundfonts/nota-gm-v1.sf3")
for (const o of NOTA_OVERLAYS) {
  const id = o.bank ? `${o.url}@${o.bank}` : o.url
  if (!wanted.has(o.program) || banks.some((b) => b.id === id)) continue
  add(id, o.url, o.bank)
}
const MB = 1048576
const decoded = (bank: any) => bank.samples.reduce((s: number, x: any) => s + (x.audioData ? x.audioData.length * 4 : 0), 0)
const report = (title: string) => {
  const rows = banks.map((b) => ({ ...b, mem: decoded(b.bank), n: b.bank.samples.filter((x: any) => x.audioData).length })).sort((a, b) => b.mem - a.mem)
  console.log(`${title}: розпаковано ${(rows.reduce((s, r) => s + r.mem, 0) / MB).toFixed(0)} МБ, файли ${(rows.reduce((s, r) => s + r.bytes, 0) / MB).toFixed(0)} МБ`)
  for (const r of rows.slice(0, top)) if (r.mem) console.log(`  ${(r.mem / MB).toFixed(0).padStart(5)} МБ  записів ${String(r.n).padStart(4)} із ${String(r.bank.samples.length).padStart(4)}  ${r.id.replace("/soundfonts/", "")}`)
}
const load = (withLive: boolean) => {
  const built = toMidi(doc, { humanize: true, ...(withLive ? { live: true } : {}) })
  const seq = new SpessaSynthSequencer(synth)
  const copy = built.bytes.slice()
  seq.loadNewSongList([BasicMIDI.fromArrayBuffer(copy.buffer as ArrayBuffer, "nota.mid")])
}
load(live)
report(live ? "Ноти без живих рядків" : "Усі ноти")
