/**
 * Guitar Pro (.gp3, .gp4, .gp5, .gpx, .gp) → Nota (п. 70, план п. 3). Файли читає alphaTab
 * (github.com/CoderLine/alphaTab, MPL-2.0) — найповніший відкритий читач усіх версій Guitar Pro; тут лише
 * переклад його моделі в нашу: доріжка → партія (строй, каподастр, табулатура), такт → розмір,
 * тональність, темп, повтори й вольти; доля → тривалість, крапки, тріолі, акорд; нота → висота, струна й
 * лад, ліга, hammer-on/pull-off, слайд (до ноти й «в'їзд / з'їзд»), бенд, вібрато, P.M., флажолет, «мертва» нота; бій — напрям удару
 * (⊓ / V) й арпеджіо. Доріжка ударних → партія ударних (lib/nota/drums.ts): кожен удар — місце на нотоносці
 * ударних і, де треба, клавіша саме цього ударного (dk).
 *
 * Струни в alphaTab рахуються від басової (1 — шоста), у Nota — від тонкої (1 — перша).
 */
import { DRUM_KITS, drumPos } from "./drums"
import { pitchOfMidi } from "./edit"
import { clefForProgram } from "./instruments"
import { formatPitch } from "./music"
import type { Articulation, NotaDoc, NotaEvent, NotaMeasure, NotaPart, NoteEvent, NoteHead, RestEvent } from "./types"

type AtNote = {
  realValue: number
  string: number
  fret: number
  isTieDestination: boolean
  tieOrigin: AtNote | null
  isHammerPullOrigin: boolean
  /** В'їзд у ноту: 1 — знизу, 2 — згори. */
  slideInType: number
  /** 1, 2 — слайд до наступної ноти; 3 — з'їзд угору, 4 — з'їзд униз. */
  slideOutType: number
  hasBend: boolean
  bendPoints: { value: number }[] | null
  vibrato: number
  isPalmMute: boolean
  isDead: boolean
  isGhost: boolean
  harmonicType: number
  isStaccato: boolean
  isLetRing: boolean
  accentuated: number
  /** Ударні: номер удару — місце в переліку доріжки (GP 6–8) або номер за списком Guitar Pro (у .gp3–.gp5 — клавіша MIDI). */
  percussionArticulation: number
}
type AtBeat = {
  duration: number
  dots: number
  isRest: boolean
  notes: AtNote[]
  tupletNumerator: number
  tupletDenominator: number
  tupletGroup: object | null
  graceType: number
  chord: { name: string } | null
  text: string | null
  dynamics: number
  /** Удар по струнах: 1 — угору (від тонких), 2 — униз (від баса), 3 — арпеджіо від тонких, 4 — арпеджіо від баса. */
  brushType: number
  /** Удар медіатором: 1 — угору, 2 — униз. */
  pickStroke: number
}

/**
 * Удари Guitar Pro, яких немає в General MIDI (номери з переліку Guitar Pro 7), → наші клавіші: римшот, напіввідкритий
 * хет, край і дзвін райда, заглушені рукою тарілки (lib/nota/drums.ts, клавіші 88–93 — записані прийоми). Решта
 * номерів 35–87 — це й є клавіші General MIDI.
 */
const GP_DRUM: Record<number, number> = {
  29: 90,
  30: 49,
  31: 37,
  33: 37,
  34: 38,
  91: 40,
  92: 91,
  93: 59,
  94: 90,
  95: 55,
  96: 52,
  97: 88,
  98: 89,
  99: 56,
  100: 56,
  101: 56,
  102: 56,
  103: 56,
  126: 51,
  127: 53,
}
/** Клавіша ударного для ноти доріжки ударних; немає такого удару (порожня нота з номером 0) — undefined. */
function drumKeyOf(n: AtNote, articulations: { id: number; outputMidiNumber: number }[]): number | undefined {
  const idx = n.percussionArticulation
  if (idx < 0) return undefined
  const listed = idx < articulations.length ? articulations[idx] : undefined
  const id = listed ? listed.id : idx
  const key = GP_DRUM[id] ?? (listed ? listed.outputMidiNumber : id)
  return key >= 27 && key <= 93 ? key : undefined
}

const DYN = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"]
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]

/** Байти файла Guitar Pro → ноти Nota. alphaTab вантажиться лише тут (окремим шматком). */
export async function importGuitarPro(bytes: Uint8Array): Promise<NotaDoc> {
  const at = await import("@coderline/alphatab")
  const score = at.importer.ScoreLoader.loadScoreFromBytes(bytes)
  // Доріжка ударних — партія ударних (до 04.10 їх пропускали: у табулатурі з барабанами барабани мовчали).
  const tracks = score.tracks
  const isDrums = (t: (typeof tracks)[number]) => t.staves.some((s) => s.isPercussion)
  // Зведення автора: гучність доріжки (0–16; амплітуда — квадрат, як у гучності MIDI) — відносно ГОЛОВНОЇ доріжки
  // (де найбільше нот: вона звучить, як звичайно; від найгучнішої рахувати не можна — нею буває бас, що грає два
  // такти, і тоді вся п'єса виходить на 8 дБ тихішою за інші). Гучніші за головну — не більше ніж на 4 дБ (межа
  // гучності каналу). Баланс (0–16, 8 — посередині) — місце в стерео. Однакова гучність — нічого не пишемо.
  const noteCount = (t: (typeof tracks)[number]) => t.staves.reduce((sum, st) => sum + st.bars.reduce((a, bar) => a + bar.voices.reduce((b, v) => b + v.beats.reduce((c, beat) => c + beat.notes.length, 0), 0), 0), 0)
  const pitched = tracks.filter((t) => !isDrums(t))
  const main = (pitched.length ? pitched : tracks).reduce((best, t) => (noteCount(t) > noteCount(best) ? t : best))
  const mainVolume = Math.max(1, main.playbackInfo.volume)
  const mixOf = (t: (typeof tracks)[number]) => {
    const g = Math.min(1.6, Math.round((t.playbackInfo.volume / mainVolume) ** 2 * 1000) / 1000)
    const pan = Math.max(-1, Math.min(1, (t.playbackInfo.balance - 8) / 8))
    return { ...(g !== 1 ? { volume: g } : {}), ...(pan !== 0 ? { pan } : {}) }
  }
  const parts: NotaPart[] = tracks.map((t, i) => {
    const program = t.playbackInfo.program
    if (isDrums(t))
      return {
        id: `P${i + 1}`,
        name: t.name || "Ударні",
        abbr: t.shortName || "",
        kit: true,
        ...mixOf(t),
        // Набір — як у файлі, якщо в нас є такий (звичайний, рок, джаз…); інакше звичайний.
        program: DRUM_KITS.some((k) => k.program === program) ? program : 0,
        staves: t.staves.map(() => ({ clef: "perc" as const })),
      }
    return {
      id: `P${i + 1}`,
      name: t.name || `Guitar ${i + 1}`,
      abbr: t.shortName || "",
      program,
      concert: true,
      ...mixOf(t),
      staves: t.staves.map((st) => ({
        clef: clefForProgram(program),
        ...(st.tuning.length
          ? {
              tab: {
                tuning: st.tuning.map((m) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`),
                ...(st.capo ? { capo: st.capo } : {}),
                ...(st.showTablature && !st.showStandardNotation ? { only: true } : {}),
                ...(!st.showTablature ? { hidden: true } : {}),
              },
            }
          : {}),
      })),
    }
  })

  // Лігу пишемо на ноті-початку («~»), а alphaTab позначає кінець — запам'ятовуємо, де стоїть кожна нота.
  const placed = new Map<AtNote, { e: NoteEvent; k: number }>()
  let prevTime = "",
    prevKey = NaN,
    prevTempo = score.tempo
  const measures: NotaMeasure[] = score.masterBars.map((mb, mi) => {
    const m: NotaMeasure = { s: [] }
    const time = `${mb.timeSignatureNumerator}/${mb.timeSignatureDenominator}`
    if (time !== prevTime) m.time = prevTime = time
    if (mb.keySignature !== prevKey) {
      prevKey = mb.keySignature
      m.key = mb.keySignature
      m.mode = mb.keySignatureType === 1 ? "minor" : "major"
    }
    const tempo = mb.tempoAutomations?.[0]?.value ?? (mi === 0 ? score.tempo : prevTempo)
    if (mi === 0 || tempo !== prevTempo) m.tempo = { bpm: Math.round(tempo), beat: "4" }
    prevTempo = tempo
    if (mb.isRepeatStart) m.repStart = true
    if (mb.repeatCount > 0) m.repEnd = mb.repeatCount
    if (mb.alternateEndings) m.ending = Array.from({ length: 8 }, (_, b) => b + 1).filter((n) => mb.alternateEndings & (1 << (n - 1)))
    let lastDyn = -1
    for (const t of tracks)
      for (const st of t.staves) {
        const bar = st.bars[mi]
        const drums = isDrums(t)
        const strings = drums ? 0 : st.tuning.length
        const voices = (bar?.voices ?? []).filter((v) => !v.isEmpty).map((v) => {
          const out: NotaEvent[] = []
          let group: { key: object; ev: { tup: [number, number]; e: (NoteEvent | RestEvent)[] } } | null = null
          for (const b of v.beats as unknown as AtBeat[]) {
            const d = `${b.duration}${".".repeat(Math.max(0, b.dots))}`
            let ev: NoteEvent | RestEvent
            if (b.isRest || !b.notes.length) ev = { d, r: true }
            else {
              const e: NoteEvent = { d, n: [] }
              const art = new Set<Articulation>()
              if (drums) {
                // Ударні: місце на нотоносці й клавіша ударного; «примарна» нота (в дужках) — коли всі удари долі такі.
                const dk: (number | null)[] = []
                const hit: AtNote[] = []
                for (const n of b.notes) {
                  const key = drumKeyOf(n, t.percussionArticulations)
                  if (key === undefined) continue
                  const at = drumPos(key)
                  if (e.n.includes(at.pos) && dk[e.n.indexOf(at.pos)] === (at.dk ?? null)) continue
                  e.n.push(at.pos)
                  dk.push(at.dk ?? null)
                  hit.push(n)
                }
                if (dk.some((x) => x !== null)) e.dk = dk
                if (hit.length && hit.every((n) => n.isGhost)) e.head = "paren"
                if (hit.some((n) => n.accentuated === 1)) art.add("accent")
                if (hit.some((n) => n.accentuated === 2)) art.add("marcato")
              }
              // Удар по струнах: униз (від баса, ⊓) чи вгору (V). Арпеджіо Guitar Pro — повільний перебір акорду:
              // на довгій долі — наше арпеджіо, на короткій (до восьмої) — просто удар у той самий бік, бо коротка
              // хвиляста лінія на гітарі в нас — расгеадо (дріб ударів, іспанська манера), а в табулатурі пісні це не воно.
              const slow = b.duration < 8
              if (!drums && (b.brushType === 2 || b.pickStroke === 2 || (b.brushType === 4 && !slow))) art.add("downBow")
              if (!drums && (b.brushType === 1 || b.pickStroke === 1 || (b.brushType === 3 && !slow))) art.add("upBow")
              if (!drums && b.brushType === 4 && slow) art.add("arpeggio")
              if (!drums && b.brushType === 3 && slow) art.add("arpeggioDown")
              const heads: (NoteHead | null)[] = []
              ;(drums ? [] : b.notes).forEach((n, k) => {
                e.n.push(formatPitch(pitchOfMidi(n.realValue, mb.keySignature)))
                if (strings) {
                  ;(e.strNo ??= []).push(strings + 1 - n.string)
                  ;(e.fret ??= []).push(n.fret)
                }
                if (n.isTieDestination && n.tieOrigin && placed.has(n.tieOrigin)) {
                  const o = placed.get(n.tieOrigin)!
                  if (!o.e.n[o.k].endsWith("~")) o.e.n[o.k] += "~"
                }
                placed.set(n, { e, k })
                if (n.isHammerPullOrigin) e.hopo = true
                if (n.slideOutType === 1 || n.slideOutType === 2) e.gl = true
                // Слайд без сусідньої ноти: в'їзд знизу / згори, з'їзд угору / вниз (у нотах — знаки scoop, plop, doit, falloff).
                if (n.slideInType === 1) art.add("scoop")
                else if (n.slideInType === 2) art.add("plop")
                if (n.slideOutType === 3) art.add("doit")
                else if (n.slideOutType === 4) art.add("falloff")
                if (n.hasBend && n.bendPoints?.length) e.bend = Math.max(...n.bendPoints.map((p) => p.value)) / 2
                if (n.vibrato) art.add("vibrato")
                if (n.isPalmMute) art.add("palmMute")
                if (n.harmonicType) art.add("harmonic")
                if (n.isStaccato) art.add("staccato")
                if (n.accentuated === 1) art.add("accent")
                if (n.accentuated === 2) art.add("marcato")
                if (n.isLetRing) e.lv = true
                heads.push(n.isDead ? "x" : n.isGhost ? "paren" : null)
              })
              // Голівка — у кожної ноти своя: «примарна» (у дужках) чи мертва нота буває лише на одній струні акорду
              // (власник 26.11, «Дві свічки»: досі в дужках малювався весь акорд). Однакова в усіх — голівка акорду.
              if (heads.length && heads.every((h) => h === heads[0])) {
                if (heads[0]) e.head = heads[0]
              } else if (heads.some((h) => h)) e.heads = heads
              if (art.size) e.art = [...art]
              if (b.graceType) e.grace = true
              if (b.chord?.name && !drums) e.h = b.chord.name
              if (b.text) e.txt = b.text
              // Доля ударних без жодного відомого удару — пауза.
              ev = e.n.length ? e : { d, r: true }
            }
            if (b.dynamics !== lastDyn && !b.isRest && DYN[b.dynamics]) {
              if (lastDyn !== -1 || b.dynamics !== 5) ev.dyn = DYN[b.dynamics]
              lastDyn = b.dynamics
            }
            // Тріолі й інші групи: доли однієї групи alphaTab — в один { tup, e }.
            if (b.tupletNumerator > 0 && b.tupletDenominator > 0 && b.tupletGroup) {
              if (!group || group.key !== b.tupletGroup) {
                group = { key: b.tupletGroup, ev: { tup: [b.tupletNumerator, b.tupletDenominator], e: [] } }
                out.push(group.ev)
              }
              group.ev.e.push(ev)
            } else {
              group = null
              out.push(ev)
            }
          }
          return out
        })
        // Голос із самих пауз — у нотах одна пауза на весь такт (у «Двох свічках» 511 порожніх тактів записані як
        // «чверть, ціла, чверть» — так і малювалось); другий такий голос поряд із нотами нічого не додає — не малюється.
        // Досі такт без жодного голосу діставав цілу паузу — у 6/4 такт виходив закоротким.
        const plain = (v: NotaEvent[]) => v.every((ev) => "r" in ev && Object.keys(ev).length === 2)
        const kept = voices.filter((v, k) => k === 0 || !plain(v))
        if (kept.length === 1 && plain(kept[0])) kept[0] = [{ d: "m", r: true }]
        m.s.push({ v: kept.length ? kept : [[{ d: "m", r: true }]] })
      }
    return m
  })
  return {
    nota: 1,
    meta: { title: score.title || "Guitar Pro", ...(score.artist ? { composer: score.artist } : {}) },
    parts,
    measures,
  }
}
