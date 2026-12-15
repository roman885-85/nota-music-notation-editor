// Ноти живого виконання → звук нашого інструмента (15.12, перевірка за еталоном). Ті самі ноти в ті самі миті, з тією
// самою силою, що в записі музиканта (tools/sound/audit/refnotes.py): синтезатор SpessaSynth, основний банк і записи
// інструментів (NOTA_OVERLAYS — першими), як у програвачі. Як грав би програвач, якби в нотах це було позначено:
//   - нота вступає, поки звучить попередня іншої висоти (зв'язна фраза), — двійником легато (LEGATO_TWIN); духові
//     (articulationOf — «tongue») — ні: ноти без знаків вони беруть язиком, двійником грають лише під лігою, а ліг у
//     записах живих музикантів немає (15.12, вечір; до того двійник саксофонів грав кожну зв'язану ноту — exp13);
//   - коротка відривиста нота (до 0,25 с і пауза після неї), — пресетом стакато, якщо він записаний (TECHNIQUES.short);
//   - нота з прийомом у самому записі (tech: "pizz", "trem", "mute") — пресетом прийому;
//   - гітара: нота зі струною (s 1–6) — пресетом своєї струни, приглушена долонею (pm) — приглушеним (GUITAR_STRINGS);
//   - випередження атаки (lib/nota/onset-lead.ts): нота береться раніше на розгін свого запису, не більше 120 мс.
//   - «дихання» фрази (CC 11) смичковим, духовим, голосам і міхам, вібрато колесом модуляції (CC 1) духовим і
//     саксофонам, записане вібрато (прийом vib/vibleg) на витриманих нотах — тими самими функціями, що в програвачі
//     (lib/nota/midi.ts: swells, vibratos), ніби кожна нота — під лігою («viewer» грає легато за CONNECTED_PLAY).
// Ударні: program ≥ 128000 — набір (kitOverlayProgram), ноти — клавіші GM на 10-му каналі.
//
//   node tools/scan-ts/run.mjs $PWD/tools/sound/audit/play-notes.ts <завдання.json> [ще …]
//   завдання: { "program": 40, "notes": [{"t": с, "d": с, "p": клавіша, "v": сила, "s"?: струна, "pm"?: true,
//               "tech"?: "pizz"}], "out": "файл.f32", "legato"?: true, "short"?: true, "lead"?: true, "tail"?: с }
// Вихід — сухий звук f32 (стерео впереміш, 48 кГц) — як tools/sound/render.ts.
import { readFileSync, writeFileSync } from "node:fs"
import {
  NOTA_OVERLAYS,
  LEGATO_TWIN,
  GUITAR_STRINGS,
  VARIANT_STEP,
  bankOfProgram,
  baseProgram,
  kitOverlayProgram,
  techniqueProgram,
  TECHNIQUES,
  techniqueVolume,
  type Technique,
} from "@/lib/nota/instruments"
import { onsetLeadMs } from "@/lib/nota/onset-lead"
import { PPQ, VIBRATO, articulationOf, breathes, swells, vibratos } from "@/lib/nota/midi"
import { RECORDED_VIBRATO_MIN } from "@/lib/nota/instruments"
import { SpessaSynthProcessor, SoundBankLoader } from "spessasynth_core"

const SR = 48000
const MAX_LEAD_MS = 120
type Note = { t: number; d: number; p: number; v: number; s?: number; pm?: boolean; tech?: Technique }
type Job = {
  program: number
  notes: Note[]
  out: string
  legato?: boolean
  short?: boolean
  lead?: boolean
  tail?: number
  /** Без вібрато колесом модуляції (VIBRATO у midi.ts) — для досліду: чи не воно звучить штучно. */
  novib?: boolean
  /** Без «дихання» фрази (CC 11). */
  noswell?: boolean
  /** Без записаного вібрато (прийоми vib/vibleg на витриманих нотах). */
  norecvib?: boolean
  /** Дослід: вібрато колесом модуляції цієї глибини (центи на піку) — і там, де в програвачі його немає. */
  vibcents?: number
}

const banks = new Map<string, unknown>()
// Дослід із новим файлом інструмента, не чіпаючи public/: NOTA_TRY="nota-violin-v6.sf3=/шлях/проба.sf3,…" — замість
// файлу з такою назвою грає проба (ті самі номери програм і банків).
const TRY = new Map((process.env.NOTA_TRY ?? "").split(",").filter(Boolean).map((x) => x.split("=") as [string, string]))
const load = (p: string) => {
  if (!banks.has(p)) {
    const b = readFileSync(TRY.get(p.split("/").pop() ?? "") ?? p)
    banks.set(p, SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)))
  }
  return banks.get(p)
}

async function render(job: Job) {
  // Від'ємна програма — той самий інструмент загальним банком GM (база порівняння: так звучить звичайний синтезатор):
  // без записів Nota, двійників, прийомів і випередження; дихання фрази й вібрато — як у програвачі.
  const gm = job.program < 0
  if (gm) job = { ...job, program: -job.program, legato: false, short: false, lead: false }
  const kit = job.program >= 128000
  const notes = [...job.notes].sort((a, b) => a.t - b.t)
  // Який пресет грає кожна нота.
  const twin = !kit && job.legato !== false && articulationOf(job.program) !== "tongue" ? LEGATO_TWIN[job.program] : undefined
  const gcfg = !kit && !gm ? GUITAR_STRINGS[job.program] : undefined
  const shortProgram = !kit && job.short !== false ? techniqueProgram(job.program, "short") : undefined
  const presetOf = notes.map((n, i) => {
    if (kit || gm) return job.program
    if (gcfg && n.s) {
      const base = n.pm ? (gcfg.mutedStrings ?? gcfg.muted - n.s) : gcfg.strings
      return (base + n.s) * VARIANT_STEP + job.program
    }
    if (n.tech) return techniqueProgram(job.program, n.tech) ?? job.program
    // Записане вібрато (AUTO_TECHNIQUES): витримана нота — пресетом із живим вібрато, у зв'язній фразі — його двійником.
    const vibMin = RECORDED_VIBRATO_MIN[job.program]
    const vibP = techniqueProgram(job.program, "vib")
    if (!job.norecvib && vibMin !== undefined && vibP !== undefined && n.d >= vibMin) {
      const inPhrase = twin !== undefined && notes.some((m, j) => j < i && m.t < n.t - 0.005 && m.t + m.d >= n.t - 0.02 && m.p !== n.p)
      const vl = techniqueProgram(job.program, "vibleg")
      if (!inPhrase) return vibP
      if (vl !== undefined) return vl
    }
    const next = notes.slice(i + 1).find((m) => m.t > n.t + 0.01)
    if (shortProgram !== undefined && n.d <= 0.25 && (!next || next.t - (n.t + n.d) > 0.3 * (next.t - n.t))) return shortProgram
    // Зв'язна фраза: попередня нота іншої висоти ще звучить (до 20 мс зазору — як «end >= start − 2» тиків).
    if (twin !== undefined && notes.some((m, j) => j < i && m.t < n.t - 0.005 && m.t + m.d >= n.t - 0.02 && m.p !== n.p)) return twin
    return job.program
  })

  const synth = new SpessaSynthProcessor(SR, { enableEventSystem: false })
  synth.soundBankManager.addSoundBank(load("public/soundfonts/nota-gm-v1.sf3"), "main")
  // Записи для всіх пресетів, що звучатимуть (прийоми, струни й двійник здебільшого лежать у файлі самого інструмента).
  const wanted = new Set<number>(kit ? [kitOverlayProgram(job.program)] : [job.program, ...presetOf])
  for (const o of NOTA_OVERLAYS as { program: number; url: string; bank?: number }[]) {
    if (gm || !wanted.has(o.program)) continue
    const id = o.bank ? `${o.url}@${o.bank}` : o.url
    if (synth.soundBankManager.priorityOrder.includes(id)) continue
    if (o.bank) synth.soundBankManager.addSoundBank(load(`public${o.url}`), id, o.bank)
    else synth.soundBankManager.addSoundBank(load(`public${o.url}`), id)
    synth.soundBankManager.priorityOrder = [id, ...synth.soundBankManager.priorityOrder.filter((x: string) => x !== id)]
  }
  await synth.processorInitialized
  synth.setSystemParameter("reverbGain", 0)
  synth.setSystemParameter("chorusGain", 0)

  // Канали: 0 — основний, 1 — двійник, далі — прийоми і струни (кожен пресет — свій канал). Ударні — 9.
  const channels = new Map<number, number>() // програма → канал
  const channelOf = (program: number) => {
    if (kit) return 9
    let ch = channels.get(program)
    if (ch === undefined) {
      ch = channels.size
      if (ch >= 9) ch++ // 10-й канал — ударні
      channels.set(program, ch)
      synth.controllerChange(ch, 0, bankOfProgram(program))
      synth.programChange(ch, baseProgram(program) & 0x7f)
      // Гучність каналу прийому — як у програвачі (techniqueVolume: піцикато тихіше за смичок).
      const tech = (Object.entries((TECHNIQUES as Record<number, Record<string, number>>)[job.program] ?? {}).find(([, p]) => p === program) ?? [])[0]
      synth.controllerChange(ch, 7, tech ? techniqueVolume(job.program, tech as Technique) : 100)
      synth.controllerChange(ch, 10, 64)
    }
    return ch
  }
  if (kit) {
    synth.controllerChange(9, 0, 0)
    synth.programChange(9, job.program & 0x7f)
    synth.controllerChange(9, 7, 100)
  } else channelOf(job.program)

  // Події: натискання (з випередженням) і відпускання; та сама клавіша на тому ж каналі відпускається до нового удару.
  type Ev = { at: number; on: boolean; ch: number; key: number; vel: number }
  const evs: Ev[] = []
  const lastOff = new Map<string, Ev>()
  notes.forEach((n, i) => {
    const preset = presetOf[i]
    const ch = channelOf(preset)
    const v = Math.max(1, Math.min(127, Math.round(n.v)))
    const lead = !kit && job.lead !== false ? Math.min(MAX_LEAD_MS, onsetLeadMs(preset, n.p, v)) / 1000 : 0
    const on = Math.max(0, n.t - lead)
    const k = `${ch}:${n.p}`
    const prev = lastOff.get(k)
    if (prev && prev.at >= on) prev.at = Math.max(on - 0.001, 0)
    evs.push({ at: on, on: true, ch, key: n.p, vel: v })
    const off: Ev = { at: Math.max(on + 0.005, n.t + n.d), on: false, ch, key: n.p, vel: 0 }
    evs.push(off)
    lastOff.set(k, off)
  })
  // Дихання фрази й вібрато програвача — на всіх каналах інструмента (основний, двійник, прийоми), як у toMidi.
  type Cc = { at: number; ch: number; cc: number; value: number }
  const ccs: Cc[] = []
  if (!kit) {
    const tick = (sec: number) => Math.round(sec * PPQ) // 60 уд./хв: чверть — секунда
    const played = notes.map((n, i) => ({ pitch: n.p, start: tick(n.t), end: tick(n.t + n.d), velocity: n.v, id: String(i), preset: presetOf[i] }))
    const toSec = (t: number) => t / PPQ
    const tempos = [{ tick: 0, qpm: 60 }]
    for (const [preset, ch] of channels) {
      const own = played.filter((pl) => pl.preset === preset)
      const tech = (Object.entries((TECHNIQUES as Record<number, Record<string, number>>)[job.program] ?? {}).find(([, p]) => p === preset) ?? [])[0]
      const evsCc: { tick: number; bytes: number[] }[] = []
      // Як у toMidi: основний канал, двійник і канали записаного вібрато «дихають» дугою всієї фрази — за всіма нотами
      // партії; тремоло й сурдина — своїми нотами. До 15.12 (вечір) основний канал і двійник брали лише ноти свого каналу:
      // перша нота фрази на основному каналі дихала окремою дугою, решта фрази на двійнику — своєю, і інструменти з
      // двійником у замірі звучали не так, як у програвачі.
      if (!job.noswell && breathes(job.program) && (!tech || tech === "trem" || tech === "mute" || tech === "vib" || tech === "vibleg"))
        evsCc.push(...(swells((tech === "trem" || tech === "mute" ? own : played) as never, ch, true) as { tick: number; bytes: number[] }[]))
      const saved = VIBRATO[job.program]
      // «/vib6» — та сама найкоротша нота з вібрато, що в таблиці (до 15.12, вечір, — 0,25 с).
      if (job.vibcents) VIBRATO[job.program] = { cents: job.vibcents, min: saved?.min ?? 0.25 }
      // Колесо модуляції основному каналу й двійнику — теж за нотами всієї партії (у toMidi — без нот записаного вібрато).
      const vibSrc = RECORDED_VIBRATO_MIN[job.program] !== undefined ? played.filter((pl) => pl.preset === job.program || pl.preset === twin) : played
      if (!tech && !job.novib) evsCc.push(...(vibratos(vibSrc as never, ch, job.program, tempos, toSec) as { tick: number; bytes: number[] }[]))
      if (job.vibcents) {
        if (saved) VIBRATO[job.program] = saved
        else delete VIBRATO[job.program]
      }
      for (const e of evsCc) ccs.push({ at: e.tick / PPQ, ch, cc: e.bytes[1], value: e.bytes[2] })
    }
  }
  evs.sort((a, b) => a.at - b.at || Number(a.on) - Number(b.on))
  ccs.sort((a, b) => a.at - b.at)
  const end = notes.reduce((m, n) => Math.max(m, n.t + n.d), 0) + (job.tail ?? 2.5)
  const total = Math.ceil(end * SR)
  const L = new Float32Array(total)
  const R = new Float32Array(total)
  let e = 0
  let c = 0
  for (let i = 0; i < total; i += 128) {
    while (c < ccs.length && ccs[c].at * SR <= i) {
      const x = ccs[c++]
      synth.controllerChange(x.ch, x.cc, x.value)
    }
    while (e < evs.length && evs[e].at * SR <= i) {
      const x = evs[e++]
      if (x.on) synth.noteOn(x.ch, x.key, x.vel)
      else synth.noteOff(x.ch, x.key)
    }
    synth.process(L, R, i, Math.min(128, total - i))
  }
  const buf = Buffer.alloc(total * 8)
  for (let i = 0; i < total; i++) {
    buf.writeFloatLE(L[i], i * 8)
    buf.writeFloatLE(R[i], i * 8 + 4)
  }
  writeFileSync(job.out, buf)
  const used = new Map<number, number>()
  for (const p of presetOf) used.set(p, (used.get(p) ?? 0) + 1)
  console.log(`${job.out}: ${(total / SR).toFixed(1)} с, ${notes.length} нот; пресети: ${[...used].map(([p, n]) => `${p}×${n}`).join(" ")}`)
}

for (const file of process.argv.slice(2)) {
  const spec = JSON.parse(readFileSync(file, "utf8"))
  for (const job of Array.isArray(spec) ? spec : [spec]) await render(job as Job)
}
