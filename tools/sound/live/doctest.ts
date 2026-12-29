// Наскрізна перевірка живих нот на справжній партитурі, без програми: файл .nota → toMidi (живі рядки окремо) →
// живі партії з пакетів (lib/nota/live/score.ts) + решта синтезатором (ті самі банки й мікшер, що в програмі,
// lib/nota/audio-export.ts) → звук. Зал не накладається (сухий звук, як його віддає двигун перед залом).
//   node tools/sound/live/run.mjs doctest.ts <файл.nota> <вихід без розширення> [--from 0] [--sec 30] [--rate 1] [--old] [--no-synth] [--only <програма>] [--line <номер>] [--prog <номер>=<програма>] [--most <музикантів>] [--sr 48000]
// Виходи (f32 стерео впереміш, 48 кГц або --sr): <вихід>-live.f32 — живі рядки; <вихід>-synth.f32 — решта (без живих нот);
// <вихід>-mix.f32 — разом; із --old ще <вихід>-old.f32 — уся партитура синтезатором (як було до живих нот).
// --only 40 — лише рядки з цією програмою (звірка гучності живого рядка з рядком банку: ті самі ноти, той самий мікшер);
// --line 4 — лише рядок із цим номером (як їх друкує coverage.ts). Поправка гучності пакета — calib.py.
// --most 1 — у групах (LivePack.seats) не більше стількох музикантів на голос: так грає телефон (player.ts specsOf).
// --pack 25=/шлях/пакет.nlp[,дБ] — пакет, якого ще немає в таблиці (packs.ts): проба нового запису до його появи в програмі.
// --pluck succ=4,rec=1 — інші ціни вибору щипкових (PLUCK у lib/nota/live/pluck.ts): проба, як вони міняють звук.
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { OpusDecoder } from "opus-decoder"
import { BasicMIDI, BasicSoundBank, SoundBankLoader, SpessaSynthProcessor, SpessaSynthSequencer } from "spessasynth_core"
import { parseNota } from "@/lib/nota/nota-json"
import { soundLines, toMidi, type SoundLine } from "@/lib/nota/midi"
import { NOTA_OVERLAYS, lineChannels, selectProgram } from "@/lib/nota/instruments"
import { Blocks, Pack, type Decoder, type PackHead } from "@/lib/nota/live/pack"
import { LiveScore } from "@/lib/nota/live/score"
import { LIVE_PACKS } from "@/lib/nota/live/packs"
import { lineSpecs, type PlayerSpec } from "@/lib/nota/live/seats"
import { PLUCK } from "@/lib/nota/live/pluck"
import { panGains, volumeGain } from "@/lib/nota/live/level"

const args = process.argv.slice(2)
const [docPath, outBase] = args
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : d)
const FROM = Number(opt("--from", "0"))
const SEC = Number(opt("--sec", "30"))
const RATE = Number(opt("--rate", "1"))
const ONLY = args.includes("--only") ? Number(opt("--only", "0")) : null
const LINE = args.includes("--line") ? Number(opt("--line", "0")) : null
const MOST = Number(opt("--most", "Infinity"))
// Частота виходу: у програмі — частота звукової карти (звичайно 48 кГц), у записі у файл — 44,1 кГц (--sr 44100).
const SR = Number(opt("--sr", "48000"))
const repo = process.cwd()
const pub = join(repo, "public")

const at = (url: string) => (url.startsWith("/live/") || url.startsWith("/soundfonts/") ? join(pub, url) : url)
args.forEach((a, i) => {
  if (a !== "--pack") return
  const [, program, path, gain] = /^(\d+)=(.+?)(?:,(-?[\d.]+))?$/.exec(args[i + 1])!
  const b = readFileSync(path)
  const head = JSON.parse(b.subarray(12, 12 + b.readUInt32LE(4)).toString("utf8")) as PackHead
  const keys = head.units.p as number[]
  LIVE_PACKS[Number(program)] = { inst: head.inst, url: path, gain: Number(gain ?? 0), lo: keys.reduce((m, p) => Math.min(m, p)), hi: keys.reduce((m, p) => Math.max(m, p)), ...(head.strings ? { strings: true } : {}) }
})

for (const s of opt("--pluck", "").split(",").filter(Boolean)) {
  const [k, v] = s.split("=")
  if (!(k in PLUCK)) throw new Error(`немає такої ціни: ${k}`)
  ;(PLUCK as Record<string, number>)[k] = Number(v)
}

const doc = parseNota(readFileSync(docPath, "utf8"))
// --prog 5=65 — рядкові з цим номером інший інструмент (як вибір у мікшері): перевірити пакет на партії, якої в
// партитурі немає (саксофони на рядку кларнета). Можна кілька разів.
const PROGS: Record<string, number> = {}
{
  const base = soundLines(doc, {})
  args.forEach((a, i) => {
    if (a !== "--prog") return
    const [n, p] = args[i + 1].split("=").map(Number)
    if (base[n]) PROGS[base[n].label] = p
  })
}
const lines = soundLines(doc, PROGS)
const keep = (l: SoundLine) => (ONLY === null || (!l.kit && l.program === ONLY)) && (LINE === null || lines.indexOf(l) === LINE)

/** Канали синтезатора з програмами — ті самі, що у програвача (instruments.ts lineChannels). */
const channels = () => lines.flatMap((l) => lineChannels(l, l.program).map((c) => ({ ...c, muted: !keep(l) })))

const file = (url: string) => {
  const b = readFileSync(join(pub, url))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

/** Порахувати MIDI синтезатором: уривок від FROM завдовжки SEC (секунди гри). */
async function synthRender(midi: Uint8Array): Promise<Float32Array> {
  await BasicSoundBank.isSF3DecoderReady
  const synth = new SpessaSynthProcessor(SR, { eventsEnabled: false })
  await synth.processorInitialized
  synth.setSystemParameter("reverbGain", 0)
  synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(file("/soundfonts/nota-gm-v1.sf3")), "main")
  const ch = channels()
  const wanted = new Set(ch.filter((c) => !c.muted).map((c) => c.file))
  const seen = new Set<string>()
  for (const o of NOTA_OVERLAYS) {
    if (!wanted.has(o.program)) continue
    const id = o.bank ? `${o.url}@${o.bank}` : o.url
    if (seen.has(id)) continue
    seen.add(id)
    try {
      synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(file(o.url)), id, o.bank)
      const m = synth.soundBankManager
      m.priorityOrder = [id, ...m.priorityOrder.filter((x) => x !== id)]
    } catch (e) {
      console.log("  немає банку", o.url, e instanceof Error ? e.message : e)
    }
  }
  const seq = new SpessaSynthSequencer(synth)
  seq.loopCount = 0
  seq.skipToFirstNoteOn = false
  const copy = midi.slice()
  seq.loadNewSongList([BasicMIDI.fromArrayBuffer(copy.buffer as ArrayBuffer, "nota.mid")])
  seq.playbackRate = RATE
  for (const c of ch) {
    const m = synth.midiChannels[c.channel]
    if (!m) continue
    m.setSystemParameter("isMuted", c.muted)
    selectProgram(synth, c.channel, c.program)
  }
  seq.play()
  const a = Math.round(FROM * SR)
  const total = a + Math.round(SEC * SR)
  const L = new Float32Array(total)
  const R = new Float32Array(total)
  for (let i = 0; i < total; i += 128) {
    seq.processTick()
    synth.process(L, R, i, Math.min(128, total - i))
  }
  const out = new Float32Array(2 * (total - a))
  for (let i = a; i < total; i++) {
    out[2 * (i - a)] = L[i]
    out[2 * (i - a) + 1] = R[i]
  }
  return out
}

const dB = (x: number) => (x > 0 ? (20 * Math.log10(x)).toFixed(1) : "-inf")
function stats(name: string, x: Float32Array) {
  let peak = 0
  let sum = 0
  let bad = 0
  for (let i = 0; i < x.length; i++) {
    const v = x[i]
    if (!Number.isFinite(v)) bad++
    else {
      if (Math.abs(v) > peak) peak = Math.abs(v)
      sum += v * v
    }
  }
  console.log(`  ${name}: пік ${dB(peak)} дБ, СКВ ${dB(Math.sqrt(sum / Math.max(1, x.length)))} дБ${bad ? `, НЕ ЧИСЕЛ ${bad}` : ""}`)
}

const t0 = performance.now()
const built = toMidi(doc, { humanize: true, live: true, programs: PROGS })
const t1 = performance.now()
console.log(`партитура: рядків ${built.timeline.lines.length}, живих ${built.live.length}, тривалість ${built.timeline.duration.toFixed(1)} с; toMidi ${(t1 - t0).toFixed(0)} мс`)

// ── живі рядки ──
const opus = new OpusDecoder({ channels: 1, sampleRate: 48000 })
await opus.ready
const decoder: Decoder = { decode: (p) => opus.decodeFrames(p).channelData[0] }
const blocks = new Blocks()
const packs = new Map<string, Pack>()
const live = built.live.filter((l) => (ONLY === null || l.program === ONLY) && (LINE === null || l.line === LINE))
// Партії рядків: в інструмента одна, у групи — по одній на музиканта, кожен на своєму місці.
const specs: PlayerSpec[] = []
const lineOf = new Map<number, (typeof live)[number]>()
const tLoad = performance.now()
for (const l of live)
  for (const s of lineSpecs(l, MOST)) {
    if (!packs.has(s.url)) {
      const b = readFileSync(at(s.url))
      packs.set(s.url, new Pack(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), decoder, blocks, s.url))
    }
    specs.push(s)
    lineOf.set(s.id, l)
  }
const tPlan = performance.now()
const end = built.timeline.duration + 2 * RATE
const score = new LiveScore(packs, specs, { SR, rate: RATE, end })
const tRender = performance.now()
const a = Math.round(FROM * SR)
const N = Math.min(score.length - a, Math.round(SEC * SR))
const liveOut = new Float32Array(2 * Math.max(0, N))
const per: number[] = []
const lineRms: number[] = score.lines.map(() => 0)
for (let c = a; c < a + N; c += SR) {
  const s0 = performance.now()
  score.lines.forEach((line, li) => {
    const y = score.render(li, c, Math.min(a + N, c + SR))
    if (!y) return
    const g = volumeGain(lineOf.get(line.spec.id)!.volume)
    const [gl, gr] = panGains((line.spec as PlayerSpec).pan)
    for (let j = 0; j < y.length; j++) {
      const s = y[j] * g
      lineRms[li] += s * s
      liveOut[2 * (c - a + j)] += s * gl
      liveOut[2 * (c - a + j) + 1] += s * gr
    }
  })
  per.push(performance.now() - s0)
}
const tEnd = performance.now()
const voicesN = score.lines.reduce((s, l) => s + l.parts.length, 0)
const notesN = score.lines.reduce((s, l) => s + l.parts.reduce((q, p) => q + ("notes" in p ? p.notes.length : p.size), 0), 0)
console.log(
  `живі: рядків ${score.lines.length}, голосів ${voicesN}, нот ${notesN}; пакети ${(tPlan - tLoad).toFixed(0)} мс, вибір ${(tRender - tPlan).toFixed(0)} мс, ` +
    `звук ${(tEnd - tRender).toFixed(0)} мс на ${(N / SR).toFixed(1)} с (у ${(N / SR / ((tEnd - tRender) / 1000)).toFixed(2)} раза швидше за гру), ` +
    `найдовша секунда ${Math.max(...per).toFixed(0)} мс, перша ${per[0]?.toFixed(0)} мс`,
)
score.lines.forEach((line, li) => {
  const l = lineOf.get(line.spec.id)!
  const who = specs.filter((s) => lineOf.get(s.id) === l).length > 1 ? `, ${line.pack.head.inst} (панорама ${(line.spec as PlayerSpec).pan})` : ""
  console.log(`  рядок ${String(l.line).padStart(2)} ${l.label.padEnd(24)} прог. ${l.program} голосів ${line.parts.length}${who}: СКВ ${dB(Math.sqrt(lineRms[li] / Math.max(1, N)))} дБ`)
})
stats("живі рядки", liveOut)
writeFileSync(`${outBase}-live.f32`, Buffer.from(liveOut.buffer))

if (!args.includes("--no-synth")) {
  const s0 = performance.now()
  const synth = await synthRender(built.bytes)
  console.log(`синтезатор (решта нот): ${(performance.now() - s0).toFixed(0)} мс`)
  stats("решта синтезатором", synth)
  writeFileSync(`${outBase}-synth.f32`, Buffer.from(synth.buffer))
  const mix = new Float32Array(synth.length)
  for (let i = 0; i < mix.length; i++) mix[i] = synth[i] + (liveOut[i] ?? 0)
  stats("разом", mix)
  writeFileSync(`${outBase}-mix.f32`, Buffer.from(mix.buffer))
}
if (args.includes("--old")) {
  const old = await synthRender(toMidi(doc, { humanize: true, programs: PROGS }).bytes)
  stats("усе синтезатором (як було)", old)
  writeFileSync(`${outBase}-old.f32`, Buffer.from(old.buffer))
}
