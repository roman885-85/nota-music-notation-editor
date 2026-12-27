// Еталон для перевірки ударних у самій програмі (desktop/scripts/perc-check.mjs): маленька партитура — литаври й
// дерев'яна коробочка, без ударного рядка, з відліком такту (клацає коробочка набору на 10-му каналі) — і той самий
// MIDI, порахований двічі: з записами (NOTA_OVERLAYS: набір 0, литаври, коробочка — першими, як у програвачі) і самим
// загальним банком (як звучало б без записів). Програма має звучати як перший і не як другий.
//   node tools/sound/live/run.mjs ../drums/perc-ref.ts <тека> [--sr 48000]
// Пише: <тека>/perc-check.nota — партитура; ref-new.f32, ref-old.f32 — моно (півсума каналів), сухий звук;
// plan.json — { sr, hits: [{ t, key, vel, ch, what }] } — удари за часом (с від початку гри).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { BasicMIDI, BasicSoundBank, SoundBankLoader, SpessaSynthProcessor, SpessaSynthSequencer } from "spessasynth_core"
import { parseNota, stringifyNota } from "@/lib/nota/nota-json"
import { soundLines, toMidi } from "@/lib/nota/midi"
import { parseMidi } from "@/lib/nota/midi-import"
import { NOTA_OVERLAYS, kitOverlayProgram, selectProgram } from "@/lib/nota/instruments"

const args = process.argv.slice(2)
const dir = args.find((a, i) => !a.startsWith("--") && !(args[i - 1] ?? "").startsWith("--"))
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : d)
const SR = Number(opt("--sr", "48000"))
if (!dir) {
  console.error("node tools/sound/live/run.mjs ../drums/perc-ref.ts <тека> [--sr 48000]")
  process.exit(2)
}
mkdirSync(dir, { recursive: true })
const pub = join(process.cwd(), "public")

// ── партитура: два такти литавр (ля й ре), два — коробочки; удари далеко один від одного, щоб хвости не накладались ──
const rest = { d: "m", r: true }
const q = (n: string) => [{ d: "4", n: [n] }, { d: "4", r: true }, { d: "2", r: true }]
const two = (n: string) => [{ d: "4", n: [n] }, { d: "4", r: true }, { d: "4", n: [n] }, { d: "4", r: true }]
const measure = (timp: object[], wood: object[], first = false) => ({ s: [{ v: [timp] }, { v: [wood] }], ...(first ? { key: 0, mode: "major", time: "4/4" } : {}) })
const source = {
  nota: 1,
  meta: { title: "Перевірка ударних" },
  parts: [
    { id: "P1", name: "Литаври", abbr: "Лит.", program: 47, staves: [{ clef: "F", voices: ["T"] }], sounds: 0 },
    { id: "P2", name: "Дерев'яна коробочка", abbr: "Кор.", program: 115, staves: [{ clef: "G", voices: ["S"] }], sounds: 0 },
  ],
  measures: [measure(q("A2"), [rest], true), measure(q("D3"), [rest]), measure([rest], two("B4")), measure([rest], two("G4"))],
}
const doc = parseNota(JSON.stringify(source))
writeFileSync(join(dir, "perc-check.nota"), stringifyNota(doc))

// ── ноти: як збере їх програвач (відлік такту, «виконавець») ──
const built = toMidi(doc, { humanize: true, countIn: true, repeats: true })
const midi = parseMidi(built.bytes)
const tempos = [...midi.tempos].sort((a, b) => a.tick - b.tick)
const seconds = (tick: number) => {
  let t = 0
  let at = 0
  let us = 500000
  for (const x of tempos) {
    if (x.tick >= tick) break
    t += ((x.tick - at) * us) / 1e6 / midi.division
    at = x.tick
    us = x.usPerQuarter
  }
  return t + ((tick - at) * us) / 1e6 / midi.division
}
const lines = soundLines(doc, {})
const partOf = (ch: number) => source.parts[lines.findIndex((l) => l.channel === ch)]?.name ?? `канал ${ch}`
const what = (ch: number, key: number) => (ch === 9 ? `відлік: коробочка набору, клавіша ${key}` : `${partOf(ch)}, клавіша ${key}`)
const hits = midi.notes
  .map((n) => ({ t: seconds(n.start), key: n.key, vel: n.velocity, ch: n.channel, what: what(n.channel, n.key) }))
  .sort((a, b) => a.t - b.t)
const total = Math.round((Math.max(...midi.notes.map((n) => seconds(n.end))) + 2.5) * SR)

const file = (url: string) => {
  const b = readFileSync(join(pub, url))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

/** Той самий MIDI синтезатором: із записами (як у програвачі) чи самим загальним банком. */
async function render(overlays: boolean): Promise<Float32Array> {
  await BasicSoundBank.isSF3DecoderReady
  const synth = new SpessaSynthProcessor(SR, { eventsEnabled: false })
  await synth.processorInitialized
  synth.setSystemParameter("reverbGain", 0)
  synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(file("/soundfonts/nota-gm-v1.sf3")), "main")
  if (overlays) {
    // Як use-nota-player.ts overlayPrograms: програми рядків і — бо ударного рядка немає, а відлік увімкнено — набір 0.
    const wanted = new Set([...lines.map((l) => l.program), kitOverlayProgram(0)])
    for (const o of NOTA_OVERLAYS) {
      if (!wanted.has(o.program)) continue
      const id = o.bank ? `${o.url}@${o.bank}` : o.url
      synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(file(o.url)), id, o.bank)
      const m = synth.soundBankManager
      m.priorityOrder = [id, ...m.priorityOrder.filter((x: string) => x !== id)]
      console.log(`  записи: ${o.program} ← ${o.url}`)
    }
  }
  const seq = new SpessaSynthSequencer(synth)
  seq.loopCount = 0
  seq.skipToFirstNoteOn = false
  const copy = built.bytes.slice()
  seq.loadNewSongList([BasicMIDI.fromArrayBuffer(copy.buffer as ArrayBuffer, "nota.mid")])
  for (const l of lines) selectProgram(synth, l.channel, l.program)
  seq.play()
  const L = new Float32Array(total)
  const R = new Float32Array(total)
  for (let i = 0; i < total; i += 128) {
    seq.processTick()
    synth.process(L, R, i, Math.min(128, total - i))
  }
  const mono = new Float32Array(total)
  for (let i = 0; i < total; i++) mono[i] = 0.5 * (L[i] + R[i])
  return mono
}

const fresh = await render(true)
const old = await render(false)
writeFileSync(join(dir, "ref-new.f32"), Buffer.from(fresh.buffer))
writeFileSync(join(dir, "ref-old.f32"), Buffer.from(old.buffer))
writeFileSync(join(dir, "plan.json"), JSON.stringify({ sr: SR, hits }, null, 1))
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
console.log(`еталон: ${hits.length} ударів, ${(total / SR).toFixed(1)} с, ${SR} Гц; пік із записами ${peak(fresh).toFixed(3)}, загальним банком ${peak(old).toFixed(3)}`)
for (const h of hits) console.log(`  ${h.t.toFixed(3)} с  сила ${h.vel}  ${h.what}`)
