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
//   - механіка клавішних (key-mechanics.ts): стук клавіші, відгук струни під демпфером, педаль; без неї — "mech": false;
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
import { PPQ, VIBRATO, articulationOf, breathes, swells, tongueGapMs, vibratos } from "@/lib/nota/midi"
import { RECORDED_VIBRATO_MIN } from "@/lib/nota/instruments"
import { KEY_MECHANICS, mechanicsSounds } from "@/lib/nota/key-mechanics"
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
  /** Права педаль: [с, положення 0…127] — як записав рояль піаніста (MAESTRO). */
  pedal?: [number, number][]
  /** false — без механіки клавішних (порівняння). */
  mech?: boolean
  /**
   * Язик духових (articulationOf — «tongue»), як у програвачі з нотами без знаків: "new" — щілина TONGUE_GAP_MS (з 15.12),
   * "old" — як до 15.12 (до 30 мс, не більше 10 % ноти); "on" — щілина TONGUE_GAP_MS до вступу наступної ноти (з її
   * випередженням атаки, onset-lead), а не до її долі. Типово — як записав музикант (ноти до кінця свого запису).
   */
  tongue?: "new" | "old" | "on"
  /** Без вібрато колесом модуляції (VIBRATO у midi.ts) — для досліду: чи не воно звучить штучно. */
  novib?: boolean
  /** Без «дихання» фрази (CC 11). */
  noswell?: boolean
  /** Без записаного вібрато (прийоми vib/vibleg на витриманих нотах). */
  norecvib?: boolean
  /** Дослід: вібрато колесом модуляції цієї глибини (центи на піку) — і там, де в програвачі його немає. */
  vibcents?: number
  /**
   * Дослід «живої гри» (15.12, власник: «ужасный искусственный звук… сделай звучание натуральным как в живом
   * инструменте»). Розбір по нотах (живі гобоїсти PHENICX проти нашого гобоя): у живих провал гучності між нотами язиком
   * ~8 дБ (у нас ~2 — відпускання банку 0,25 с закриває щілину), гучність усередині ноти ходить (~1,4 дБ, під кінець
   * тихшає ~2 дБ/с), у нас стоїть рівно (0,3 дБ). Тут — що програвач міг би додати, щоб перевірити «вухом» до правки.
   */
  x?: {
    /** Язик: нота, за якою впритул (до 40 мс) іде наступна, кінчається на стільки мс раніше. */
    gapMs?: number
    /** Зміна гучності всередині ноти, дБ за секунду (від'ємне — нота тихшає). */
    noteDb?: number
    /** Повільне «дихання» гучності всередині ноти: СКВ, дБ (шум до ~3 Гц). */
    wobbleDb?: number
    /** Постійна темнота звуку (CC 74): центи зрізу (від'ємні — темніше). */
    darkCents?: number
    /** Яскравість за гучністю: центи зрізу на дБ (тихше — темніше). */
    brightPerDb?: number
    /** Вібрато висотою по ноті (живе: частота й глибина «гуляють»), центи на піку — замість колеса модуляції. */
    pbvib?: number
    /** Вібрато гучністю разом із висотою, дБ на піку. */
    ampvibDb?: number
    /** Під'їзд висоти на початку ноти знизу, центи (вирівнюється за ~80 мс). */
    scoop?: number
    /** Найкоротша нота з вібрато, с. */
    vibMin?: number
    /**
     * «Ідеальна виразність»: криві живого виконавця тих самих нот (oracle.py): гучність (дБ) і висота (f0, Гц) кадрами
     * по hop с. Нота бере з них свій вигин висоти (без загального строю запису) і хід гучності відносно своєї медіани.
     */
    oracle?: { hop: number; db: number[]; f0: number[]; per: number[] }
    /**
     * Типові криві гучності живих музикантів (templates.py, кадри по 10 мс, дБ відносно медіани ноти): атака від −50 до
     * +200 мс від початку ноти, провал стику від −200 до +50 мс від початку наступної (нота впритул), кінець перед паузою
     * від −200 до +300 мс від записаного кінця; спад усередині ноти (дБ/с) і повільне коливання (СКВ, дБ).
     */
    tpl?: { attack: number[]; dip: number[]; end: number[]; slope: number; wobble: number }
    /** Лише частина кривих живого: "pitch" — висота, "level" — гучність (типово — обидві). */
    oracleMode?: "pitch" | "level"
  }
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
  const mechanics = !kit && !gm && job.mech !== false ? KEY_MECHANICS[job.program] : undefined
  const wanted = new Set<number>(kit ? [kitOverlayProgram(job.program)] : [job.program, ...presetOf, ...(mechanics ? [mechanics.file] : [])])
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
  const lastOff = new Map<string, { on: number; off: Ev }>()
  /** Зіграні ноти — за порядком notes (відпускання остаточні, коли пройдено всі). */
  const struckAt: { on: Ev; off: Ev }[] = []
  notes.forEach((n, i) => {
    const preset = presetOf[i]
    const ch = channelOf(preset)
    const v = Math.max(1, Math.min(127, Math.round(n.v)))
    const lead = !kit && job.lead !== false ? Math.min(MAX_LEAD_MS, onsetLeadMs(preset, n.p, v)) / 1000 : 0
    const on = Math.max(0, n.t - lead)
    const k = `${ch}:${n.p}`
    const prev = lastOff.get(k)
    // Відпускання — завжди після свого натискання (як pushNotes у midi.ts): синтезатор рахує їх парами по черзі, і без пари
    // нота гула б до кінця. Унісон (та сама клавіша в ту саму мить) — лишається як був. До 26.12 тут цього не було:
    // у записі з унісоном нота зависала, і «вухо» занижувало оцінку нашого звуку.
    if (prev && prev.on < on && prev.off.at >= on) prev.off.at = Math.max(prev.on + 0.001, on - 0.001)
    const press: Ev = { at: on, on: true, ch, key: n.p, vel: v }
    evs.push(press)
    let endAt = n.t + n.d
    if (job.x?.gapMs) {
      const next = notes.slice(i + 1).find((m) => m.t > n.t + 0.01)
      if (next && next.t - endAt <= 0.04) endAt = Math.max(n.t + n.d * 0.6, Math.min(endAt, next.t) - job.x.gapMs / 1000)
    } else if (job.tongue && !kit && articulationOf(job.program) === "tongue") {
      const j = notes.findIndex((m, k) => k > i && m.t > n.t + 0.01)
      const next = j >= 0 ? notes[j] : undefined
      if (job.tongue === "on" && next && next.t - endAt <= 0.04) {
        const vn = Math.max(1, Math.min(127, Math.round(next.v)))
        const nextOn = next.t - (job.lead !== false ? Math.min(MAX_LEAD_MS, onsetLeadMs(presetOf[j], next.p, vn)) / 1000 : 0)
        endAt = Math.max(n.t + n.d * 0.6, Math.min(endAt, nextOn) - tongueGapMs(n.d * 1000, job.program) / 1000)
      } else endAt -= (job.tongue === "old" ? Math.min(30, n.d * 100) : tongueGapMs(n.d * 1000, job.program)) / 1000
    }
    const off: Ev = { at: Math.max(on + 0.005, endAt), on: false, ch, key: n.p, vel: 0 }
    evs.push(off)
    struckAt.push({ on: press, off })
    lastOff.set(k, { on, off })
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
  // Дослід «живої гри»: гучність ноти — CC 7 (дихання фрази лишається на CC 11), яскравість — CC 74, висота — власний
  // вигин кожної ноти (per-note pitch wheel SpessaSynth), 50 подій на секунду.
  type Pb = { at: number; ch: number; key: number; value: number }
  const pbs: Pb[] = []
  const X = job.x
  if (X && !kit && !X.oracle && !X.tpl) {
    let seed = 12345
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
    const DT = 0.02
    const baseVol = 100
    const volOf = (db: number) => Math.max(1, Math.min(127, Math.round(127 * 10 ** ((40 * Math.log10(baseVol / 127) + db) / 40))))
    notes.forEach((n, i) => {
      const ch = channelOf(presetOf[i])
      const lead = job.lead !== false ? Math.min(MAX_LEAD_MS, onsetLeadMs(presetOf[i], n.p, Math.round(n.v))) / 1000 : 0
      const start = Math.max(0, n.t - lead)
      const next = notes.slice(i + 1).find((m) => m.t > n.t + 0.01)
      const end = Math.min(n.t + n.d, next ? next.t - (next ? Math.min(MAX_LEAD_MS / 1000, lead) : 0) : n.t + n.d)
      const len = Math.max(0.02, end - start)
      // повільний шум для «дихання»: сума двох синусоїд із випадковими частотами 0,5–2,5 Гц і фазами
      const f1 = 0.5 + Math.abs(rnd()) * 1.5, f2 = 1 + Math.abs(rnd()) * 1.5, p1 = rnd() * 3.14, p2 = rnd() * 3.14
      // вібрато: затримка 0,15–0,3 с, розгортання 0,3 с; частота 5,2 Гц ± блукання, глибина ± 20 % по періодах
      const vibOn = (X.pbvib || X.ampvibDb) && n.d >= (X.vibMin ?? 0.35)
      const delay = 0.15 + Math.abs(rnd()) * 0.15
      let phase = Math.abs(rnd()) * 6.28
      let rate = 5.2 * (1 + 0.06 * rnd())
      let depthMul = 1
      const scoop = X.scoop ? X.scoop * (0.5 + 0.5 * Math.abs(rnd())) : 0
      for (let t = 0; t <= len + 1e-9; t += DT) {
        const at = start + t
        let db = 0
        if (X.noteDb) db += X.noteDb * Math.max(0, t - 0.08)
        if (X.wobbleDb) db += X.wobbleDb * 0.7 * (Math.sin(6.283 * f1 * t + p1) + Math.sin(6.283 * f2 * t + p2)) * Math.min(1, t / 0.15)
        let cents = 0
        if (scoop) cents -= scoop * Math.exp(-t / 0.035)
        if (vibOn && t > delay) {
          const env = Math.min(1, (t - delay) / 0.3)
          rate += 0.08 * rnd() // блукання частоти
          rate = Math.min(6.2, Math.max(4.4, rate))
          const prev = phase
          phase += 6.2832 * rate * DT
          if (Math.floor(prev / 6.2832) !== Math.floor(phase / 6.2832)) depthMul = 1 + 0.2 * rnd()
          const w = Math.sin(phase) * env * depthMul
          if (X.pbvib) cents += X.pbvib * w
          if (X.ampvibDb) db += X.ampvibDb * w
        }
        ccs.push({ at, ch, cc: 7, value: volOf(db) })
        if (X.darkCents || X.brightPerDb) ccs.push({ at, ch, cc: 74, value: Math.max(0, Math.min(127, Math.round(64 + ((X.darkCents ?? 0) + (X.brightPerDb ?? 0) * db) / 150))) })
        if (X.pbvib || X.scoop) pbs.push({ at: t === 0 ? Math.max(0, at - 0.0005) : at, ch, key: n.p, value: Math.max(0, Math.min(16383, Math.round(8192 + cents * 40.96))) })
      }
    })
    pbs.sort((a, b) => a.at - b.at)
  }
  if (X?.tpl && !kit) {
    const T = X.tpl
    const H = 0.01
    const total = Math.ceil((notes.reduce((m, n) => Math.max(m, n.t + n.d), 0) + 1) / H)
    const byCh = new Map<number, { lvl: Float32Array; on: Uint8Array }>()
    let seed = 777
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
    notes.forEach((n, i) => {
      const ch = channelOf(presetOf[i])
      if (!byCh.has(ch)) byCh.set(ch, { lvl: new Float32Array(total), on: new Uint8Array(total) })
      const { lvl, on } = byCh.get(ch)!
      const next = notes.slice(i + 1).find((m) => m.t > n.t + 0.01)
      const prev = [...notes.slice(0, i)].reverse().find((m) => m.t < n.t - 0.01)
      const prevConn = prev && n.t - (prev.t + prev.d) <= 0.04
      const nextConn = next && next.t - (n.t + n.d) <= 0.04
      const f1 = 0.4 + Math.abs(rnd()) * 1.2, f2 = 0.9 + Math.abs(rnd()) * 1.5, p1 = rnd() * 3.14, p2 = rnd() * 3.14
      const k0 = Math.max(0, Math.round((n.t - 0.05) / H))
      const kEnd = Math.min(total - 1, Math.round(((nextConn ? next!.t : n.t + n.d + 0.3)) / H))
      for (let k = k0; k <= kEnd; k++) {
        const t = k * H - n.t
        let db = Math.max(-6, T.slope * Math.max(0, t - 0.1))
        db += T.wobble * 0.7 * (Math.sin(6.283 * f1 * t + p1) + Math.sin(6.283 * f2 * t + p2))
        if (!prevConn && t < 0.2) db += T.attack[Math.max(0, Math.min(T.attack.length - 1, Math.round((t + 0.05) / H)))] ?? 0
        if (prevConn && t < 0.05) db += T.dip[Math.max(0, Math.min(T.dip.length - 1, Math.round((t + 0.2) / H)))] ?? 0
        if (nextConn && next!.t - n.t - t < 0.2) db += T.dip[Math.max(0, Math.min(T.dip.length - 1, Math.round((t - (next!.t - n.t) + 0.2) / H)))] ?? 0
        if (!nextConn && n.d - t < 0.2) db += T.end[Math.max(0, Math.min(T.end.length - 1, Math.round((t - n.d + 0.2) / H)))] ?? 0
        lvl[k] = Math.max(-60, db)
        on[k] = 1
      }
    })
    const baseVol = 100
    const volOf = (db: number) => Math.max(1, Math.min(127, Math.round(127 * 10 ** ((40 * Math.log10(baseVol / 127) + db) / 40))))
    for (const [ch, { lvl, on }] of byCh) for (let k = 0; k < total; k++) if (on[k]) ccs.push({ at: k * H, ch, cc: 7, value: volOf(lvl[k]) })
  }
  if (X?.oracle && !kit) {
    const O = X.oracle
    const fr = (t: number) => Math.max(0, Math.min(O.db.length - 1, Math.round(t / O.hop)))
    // загальний стрій запису (оркестр — 442–443 Гц): медіана відхилення озвучених кадрів по всіх нотах
    const dev: number[] = []
    for (const n of notes) {
      for (let t = n.t + 0.05; t < n.t + n.d - 0.05; t += O.hop) {
        const k = fr(t)
        if (O.per[k] > 0.6 && O.f0[k] > 0) dev.push(1200 * Math.log2(O.f0[k] / (440 * 2 ** ((n.p - 69) / 12))))
      }
    }
    dev.sort((a, b) => a - b)
    const tune = dev.length ? dev[Math.floor(dev.length / 2)] : 0
    const baseVol = 100
    const volOf = (db: number) => Math.max(1, Math.min(127, Math.round(127 * 10 ** ((40 * Math.log10(baseVol / 127) + db) / 40))))
    notes.forEach((n, i) => {
      const ch = channelOf(presetOf[i])
      const next = notes.slice(i + 1).find((m) => m.t > n.t + 0.01)
      const from = n.t - 0.03
      const to = next ? Math.min(n.t + n.d, next.t) : n.t + n.d + 0.15
      const levels: number[] = []
      for (let t = n.t + 0.03; t < n.t + n.d - 0.03; t += O.hop) levels.push(O.db[fr(t)])
      levels.sort((a, b) => a - b)
      const med = levels.length ? levels[Math.floor(levels.length / 2)] : O.db[fr(n.t + n.d / 2)]
      const ref = 440 * 2 ** ((n.p - 69) / 12)
      let cents = 0
      for (let t = from; t <= to; t += O.hop) {
        const k = fr(t)
        const at = Math.max(0, t)
        if (X.oracleMode !== "pitch") ccs.push({ at, ch, cc: 7, value: volOf(Math.max(-30, Math.min(6, O.db[k] - med))) })
        if (O.per[k] > 0.5 && O.f0[k] > 0) {
          const c = 1200 * Math.log2(O.f0[k] / ref) - tune
          if (Math.abs(c) < 120) cents = c
        }
        if (X.oracleMode !== "level") pbs.push({ at: t <= n.t - 0.025 ? Math.max(0, at - 0.0005) : at, ch, key: n.p, value: Math.max(0, Math.min(16383, Math.round(8192 + cents * 40.96))) })
      }
    })
    pbs.sort((a, b) => a.at - b.at)
  }
  for (const [at, value] of job.pedal ?? []) for (const ch of channels.values()) ccs.push({ at, ch, cc: 64, value })
  if (mechanics) {
    // Ті самі правила, що в toMidi, лише час — у мікросекундах замість тіків.
    const US = 1e6
    const struck = notes.map((n, i) => ({ key: n.p, velocity: Math.max(1, Math.min(127, Math.round(n.v))), ...struckAt[i] }))
    const moves = (job.pedal ?? []).map(([at, value]) => ({ tick: at * US, cc: 64 as const, down: value >= 64 }))
    const sounds = mechanicsSounds(mechanics, struck.map((s) => ({ key: s.key, velocity: s.velocity, on: s.on.at * US, off: s.off.at * US })), moves, (t) => t / US, true)
    for (const s of sounds) {
      const ch = channelOf(s.program)
      const at = s.tick / US
      evs.push({ at, on: true, ch, key: s.key, vel: s.velocity }, { at: s.until === undefined ? at + 0.001 : Math.min(s.until / US, 1e6), on: false, ch, key: s.key, vel: 0 })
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
  let pb = 0
  for (let i = 0; i < total; i += 128) {
    while (pb < pbs.length && pbs[pb].at * SR <= i) {
      const x = pbs[pb++]
      synth.pitchWheel(x.ch, x.value, x.key)
    }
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
