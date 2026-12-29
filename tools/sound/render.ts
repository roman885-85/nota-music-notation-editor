// Ноти Nota → звук, як у програвачі: той самий MIDI (lib/nota/midi.ts toMidi), синтезатор SpessaSynth, основний банк
// і записи інструментів (NOTA_OVERLAYS — першими, як loadOverlays у lib/songbook-synth.ts). Вихід — сухий звук f32
// (стерео впереміш, 48 кГц); зал — tools/sound/hall.py, як у програвачі. Перенесено з tools/soundfont/nota_render.ts
// сайту (14.12.2026) і доповнено групами: --groups пише окремі доріжки (ударні, бас, мелодія, решта оркестру) для
// звірки балансу з еталонним записом, розкладеним на ті самі групи (Demucs; tools/sound/README.md).
//
//   node tools/scan-ts/run.mjs ../sound/render.ts <ноти.nota|json> <вихід.f32> [--opt '{"pedal":true}'] [--to секунд]
//        [--groups <тека>] [--parts 0,3,5]
//
// --parts — грати лише ці партії (номери з 0), решта мовчить. Банки — з public/soundfonts (tools/library/fetch.mjs).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { toMidi, type MidiOptions } from "@/lib/nota/midi"
import { NOTA_OVERLAYS, LEGATO_TWIN, kitOverlayProgram } from "@/lib/nota/instruments"
import { KEY_MECHANICS } from "@/lib/nota/key-mechanics"
import { parseNota } from "@/lib/nota/nota-json"
import { SpessaSynthProcessor, SpessaSynthSequencer, BasicMIDI, SoundBankLoader } from "spessasynth_core"

const args = process.argv.slice(2)
const opt = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const [src, out] = args
if (!src || !out) {
  console.error("node tools/scan-ts/run.mjs ../sound/render.ts <ноти> <вихід.f32> [--opt JSON] [--to с] [--groups тека] [--parts 0,1]")
  process.exit(2)
}
const raw = JSON.parse(readFileSync(src, "utf8"))
const doc = parseNota(JSON.stringify(raw.doc ?? raw))
const options: MidiOptions = { repeats: true, verses: true, humanize: true, ...JSON.parse(opt("--opt") ?? "{}") }
const built = toMidi(doc, options)
const SR = 48000
const load = (p: string) => {
  const b = readFileSync(p)
  return SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
}

type Line = (typeof built.timeline.lines)[number]
const lines = built.timeline.lines as Line[]

/** Група партії для звірки з розкладом Demucs: ударні, бас, мелодія (голос) і решта. */
function groupOf(l: Line): "drums" | "bass" | "vocals" | "other" {
  if (l.kit) return "drums"
  const p = l.program % 1000
  if (p >= 32 && p <= 39) return "bass"
  if ((p >= 52 && p <= 54) || p === 85) return "vocals"
  return "other"
}

async function render(keep: (l: Line) => boolean, file: string) {
  const synth = new SpessaSynthProcessor(SR, { enableEventSystem: false })
  synth.soundBankManager.addSoundBank(load("public/soundfonts/nota-gm-v1.sf3"), "main")
  const programs = new Set<number>()
  const kits = new Set<number>()
  for (const l of lines) {
    if (l.kit) {
      kits.add(kitOverlayProgram(l.program))
      continue
    }
    programs.add(l.program)
    if (LEGATO_TWIN[l.program] !== undefined) programs.add(LEGATO_TWIN[l.program])
    if (KEY_MECHANICS[l.program]) programs.add(KEY_MECHANICS[l.program].file)
  }
  const used: string[] = []
  for (const o of NOTA_OVERLAYS as { program: number; url: string; bank?: number }[]) {
    if (!programs.has(o.program) && !kits.has(o.program)) continue
    const id = o.bank ? `${o.url}@${o.bank}` : o.url
    if (used.includes(id)) continue
    if (o.bank) synth.soundBankManager.addSoundBank(load(`public${o.url}`), id, o.bank)
    else synth.soundBankManager.addSoundBank(load(`public${o.url}`), id)
    synth.soundBankManager.priorityOrder = [id, ...synth.soundBankManager.priorityOrder.filter((x: string) => x !== id)]
    used.push(id)
  }
  await synth.processorInitialized
  synth.setSystemParameter("reverbGain", 0)
  const midi = BasicMIDI.fromArrayBuffer(built.bytes.buffer.slice(built.bytes.byteOffset, built.bytes.byteOffset + built.bytes.byteLength))
  const seq = new SpessaSynthSequencer(synth)
  // Як у «Зберегти звук» (lib/nota/audio-export.ts): без повтору п'єси й без перемотування до першої ноти.
  seq.loopCount = 0
  seq.skipToFirstNoteOn = false
  seq.loadNewSongList([midi])
  // Мовчазні партії: їхні канали (і канали прийомів, струн, двійників) — як вимкнена партія в мікшері програвача.
  const silent = new Set<number>()
  for (const l of lines) {
    if (keep(l)) continue
    for (const ch of [l.channel, ...Object.values(l.techChannels ?? {}), ...(l.stringChannels ?? []), l.mutedChannel, l.twinChannel]) {
      if (typeof ch === "number") silent.add(ch)
    }
  }
  for (const ch of silent) synth.midiChannels[ch]?.setSystemParameter("isMuted", true)
  seq.play()
  const total = Math.floor(Math.min(midi.duration + 3, Number(opt("--to") ?? 1e9)) * SR)
  const L = new Float32Array(total)
  const R = new Float32Array(total)
  for (let i = 0; i < total; i += 128) {
    seq.processTick()
    synth.process(L, R, i, Math.min(128, total - i))
  }
  const buf = Buffer.alloc(total * 8)
  for (let i = 0; i < total; i++) {
    buf.writeFloatLE(L[i], i * 8)
    buf.writeFloatLE(R[i], i * 8 + 4)
  }
  writeFileSync(file, buf)
  console.log(`${file}: ${(total / SR).toFixed(1)} с; записи: ${used.length}`)
}

const only = opt("--parts")?.split(",").map(Number)
const lineParts = (l: Line) => (l as { part?: number }).part
await render((l) => !only || only.includes(lineParts(l) ?? -1), out)
const groupsDir = opt("--groups")
if (groupsDir) {
  mkdirSync(groupsDir, { recursive: true })
  for (const g of ["drums", "bass", "vocals", "other"] as const) {
    if (!lines.some((l) => groupOf(l) === g)) continue
    await render((l) => groupOf(l) === g, join(groupsDir, `${g}.f32`))
  }
}
console.log("партії:", lines.map((l) => `${(l as { part?: number }).part ?? "?"}:${l.kit ? "набір " : ""}${l.program}→${groupOf(l)}`).join(" "))
