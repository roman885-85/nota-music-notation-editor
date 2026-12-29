"use client"

/**
 * Програвач партитури Nota: SpessaSynth (той самий двигун, що в пісеннику —
 * lib/songbook-synth.ts) грає MIDI, зібраний з нот просто в браузері
 * (lib/nota/midi.ts). Темп міняється на льоту, кожна партія (у хорі — кожен
 * голос) має свій канал: вимкнути, «лише вона», гучність, інструмент.
 * Разом зі звуком іде часова шкала — яка нота звучить зараз.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { getEngine, HALL_AMOUNT, loadSounds, markSong, setHall, setPresence, songReady, soundGone, soundLoaded, soundOn, soundReady, wantLive, type Engine } from "@/lib/songbook-synth"
import { addNote, notesInMidi, presetKey, type SoundNotes } from "@/lib/nota/bank-part"
import { ensembleMix } from "@/lib/nota/mix"
import { toMidi, soundLines, chosenProgram, phraseHint, pedalChoice, versePlan, type MidiOptions, type SoundLine, type Timeline } from "@/lib/nota/midi"
import { isBigScore, scoreMidi } from "@/lib/nota/score-work"
import type { ScoreMidi } from "@/lib/nota/score-protocol"
import { pedalInstrument } from "@/lib/nota/perform"
import { renderFile, type AudioFormat } from "@/lib/nota/audio-export"
import type { NotaDoc } from "@/lib/nota/types"
import { NOTA_BANKS, bankOfProgram, baseProgram, demoVoices, instrumentPhrase, kitOverlayProgram, lineChannels, selectProgram } from "@/lib/nota/instruments"
import { PreviewPlayer, tryNotes, demoNotes, kitNotes, KIT_CHANNEL, TRY_CHANNEL, DEMO_CHANNELS } from "@/lib/nota/preview-notes"
import { livePack, notesProgram, onLivePacks } from "@/lib/nota/live/packs"
import { volumeGain } from "@/lib/nota/live/level"
import { liveAvailable, liveDebug, livePlayerFor, type LivePlayer, type LiveStatus } from "@/lib/nota/live/player"
import type { Target } from "@/lib/nota/live/engine"
import { auditionVoices, lineSpecs } from "@/lib/nota/live/seats"
import { playClock, type PlayClock } from "@/lib/nota/seq-clock"
import { askSounds, onSoundLibrary, setNeededSounds, soundItems } from "@/lib/nota/sound-library"
import { LINGER, occurrenceAt, soundingAt } from "./play-cursor"
import { SoundingStore } from "./sounding"
import { useScreenOn } from "./use-screen-on"

/** base — інструмент партії в самих нотах; якщо його змінили там, змінюється й звук (якщо в мікшері не вибрано інший). */
export type LineState = { on: boolean; solo: boolean; volume: number; program: number; base: number }

export type PlayerState = {
  status: "idle" | "loading" | "playing" | "paused"
  error: string | null
  /** Завантаження звукового банку, 0…1 (null — не вантажиться). */
  progress: number | null
  position: number
  /** Скільки разів перемотували: ноти щоразу стають до місця гри. */
  seeks: number
  duration: number
  /** Відсотки від записаного темпу. */
  tempo: number
  metronome: boolean
  countIn: boolean
  /** Повтори й вольти розгортати. */
  repeats: boolean
  /** Грати всі куплети (п'єса звучить стільки разів, скільки рядків слів під нотами). */
  verses: boolean
  /**
   * Педаль фортепіано сама (кнопка «Педаль», toMidi `pedal`): міняється з гармонією, у паузах тримає останній
   * акорд. Вимкнено (типово) — педаль звучить лише там, де її позначено в нотах (власник 25.11: «педаль має бути
   * не скрізь, а лише там, де вона передбачена, або за ручним увімкненням»). Запам'ятовується в браузері.
   */
  pedal: boolean
  /**
   * Показувати місце гри (власник 12.12, як у Songsterr): курсор над нотами, такт і ноти, що звучать, прокрутка за
   * рядками. Вимкнено — ноти стоять спокійно, нічого не світиться й не гортається. Запам'ятовується в браузері.
   */
  cursor: boolean
}

export type NotaPlayer = PlayerState & {
  lines: SoundLine[]
  mix: Record<string, LineState>
  timeline: Timeline | null
  /** Що звучить зараз (клавіатура, гриф) — useSounding. */
  sounding: SoundingStore
  /** Найнижча й найвища клавіша, що звучать у п'єсі (для меж клавіатури); null — нот немає. */
  soundRange: [number, number] | null
  play: (fromId?: string) => Promise<void>
  pause: () => void
  stop: () => void
  seek: (seconds: number) => void
  setTempo: (percent: number) => void
  setMetronome: (on: boolean) => void
  setCountIn: (on: boolean) => void
  setRepeats: (on: boolean) => void
  setVerses: (on: boolean) => void
  setPedal: (on: boolean) => void
  setCursor: (on: boolean) => void
  /** Годинник гри: котру мить п'єси чути зараз (lib/nota/seq-clock.ts) — за ним іде риска місця гри. */
  clock: () => PlayClock
  /** Кнопка «Педаль» щось змінює: у нотах є партія фортепіано, де педаль не позначено (lib/nota/midi.ts pedalChoice). */
  pedalUseful: boolean
  /**
   * Буквені акорди звучать (власник 26.11): рядок «Акорди» в мікшері увімкнено. Кнопка «Акорди» й динамік у його
   * рядку — той самий вимикач; вибір запам'ятовується в браузері (як «Педаль»).
   */
  chords: boolean
  setChords: (on: boolean) => void
  /** У нотах є букви акордів, які грає окремий рядок (lib/nota/midi.ts chordsPlayable). */
  chordsUseful: boolean
  /** Скільки куплетів (проходів п'єси) у нотах: 1 — куплетів немає. */
  verseCount: number
  /** Котрий куплет звучить зараз (з 1); null — п'єса звучить один раз. */
  verse: number | null
  setLine: (label: string, patch: Partial<LineState>) => void
  /**
   * Коротко програти ноту (при введенні): клавіші звучання (lib/nota/midi.ts previewKeys),
   * kit — ударні (10-й канал).
   */
  preview: (midiNotes: number[], program?: number, kit?: boolean) => Promise<void>
  /**
   * Програти зразок інструмента — почути, як він звучить: у його власному регістрі; at —
   * для якої партії (нотоносець і голос хору), тоді поруч із тим, де вона звучить.
   */
  tryInstrument: (program: number, at?: TryAt) => Promise<void>
  /** Проба ударної установки (програма набору на 10-му каналі): такт ритму й перебивка. */
  tryKit: (kitProgram: number) => Promise<void>
  /** Демонстрація: коротка фраза кількома інструментами разом (до чотирьох). */
  demo: (programs: number[]) => Promise<void>
  /**
   * Порахувати звукову доріжку з поточними налаштуваннями (темп, тональність,
   * увімкнені партії, гучність, інструменти, метроном) і віддати готовий файл.
   * Хід роботи — onProgress, 0…1.
   */
  exportAudio: (format: AudioFormat, onProgress?: (part: number) => void) => Promise<Uint8Array>
  /**
   * Чи бракує записів, щоб зіграти ці ноти (програма на комп'ютері: інструменти завантажуються окремо). true — людину
   * спитано, а go покличуть, коли завантажиться.
   */
  needSounds: (go: () => void) => boolean
}

/** Для якої партії проба інструмента: нотоносець і голос хору (SoundLine.role). */
export type TryAt = { staff: number; role?: string }

/**
 * Проба звуку (lib/nota/preview-notes.ts): одна на сторінку, як і двигун (getEngine), — щоб
 * нова проба, гра чи закриття редактора гасили саме те, що грала попередня.
 */
let previewer: { eng: Engine; player: PreviewPlayer } | null = null
function previewFor(eng: Engine): PreviewPlayer {
  if (previewer?.eng !== eng) previewer = { eng, player: new PreviewPlayer(eng.synth) }
  return previewer.player
}
/**
 * Проба інструмента, що грає живими нотами: готовий звук фрази (lib/nota/live) одним буфером. Одна на сторінку —
 * нова проба чи гра гасять попередню.
 */
let audition: { src: AudioBufferSourceNode; gain: GainNode } | null = null
function stopAudition() {
  const a = audition
  if (!a) return
  audition = null
  try {
    // коротке згасання — без клацання
    const t = a.gain.context.currentTime
    a.gain.gain.setValueAtTime(a.gain.gain.value, t)
    a.gain.gain.linearRampToValueAtTime(0, t + 0.06)
    a.src.stop(t + 0.08)
  } catch {
    // уже зупинено
  }
}
/**
 * Зіграти фрази живими нотами: кожен голос — одноголоса мелодія (ноти в секундах). Повертає функцію «пуск»
 * (звук уже пораховано) або null, якщо живі ноти тут не працюють.
 */
async function prepareAudition(eng: Engine, voices: { program: number; notes: Target[]; pan?: number }[]): Promise<(() => void) | null> {
  if (!eng.liveModule || !eng.presence || !voices.length) return null
  const live = livePlayerFor(eng.ctx, eng.presence)
  if (!live) return null
  const end = Math.max(...voices.flatMap((v) => v.notes.map((n) => n.t + n.d))) + 0.9
  const lines = voices.flatMap((v, i) =>
    lineSpecs({ line: i, program: v.program, pan: v.pan ?? 64, voices: auditionVoices(v.program, v.notes) }).map((s) => ({ ...s, level: volumeGain(100) })),
  )
  if (!lines.length) return null
  // Пакети одного робітника — разом; різних інструментів — кожен у свого (він уже тримає записи).
  const byUrl = new Map<string, typeof lines>()
  for (const l of lines) (byUrl.get(l.url) ?? byUrl.set(l.url, []).get(l.url)!).push(l)
  const parts = await Promise.all([...byUrl.values()].map((list) => live.render({ SR: eng.ctx.sampleRate, rate: 1, end, lines: list })))
  const n = Math.max(...parts.map((p) => p.left.length))
  const buf = eng.ctx.createBuffer(2, n, eng.ctx.sampleRate)
  const L = buf.getChannelData(0)
  const R = buf.getChannelData(1)
  for (const p of parts)
    for (let i = 0; i < p.left.length; i++) {
      L[i] += p.left[i]
      R[i] += p.right[i]
    }
  return () => {
    stopAudition()
    const src = eng.ctx.createBufferSource()
    src.buffer = buf
    const gain = eng.ctx.createGain()
    src.connect(gain)
    gain.connect(eng.presence!)
    src.start()
    audition = { src, gain }
    src.onended = () => {
      if (audition?.src === src) audition = null
    }
  }
}
/**
 * Фраза проби для інструмента, що грає живими нотами: ті самі ноти, що й у звичайної проби, але мелодією — три ноти
 * зв'язно й довга (в акорді — верхня): живий музикант веде один голос, і чути саме перехід від ноти до ноти.
 */
function liveTryNotes(run: number[], chord: number[], together = false): Target[] {
  const out: Target[] = run.map((p, i) => ({ t: 0.05 + i * 0.36, d: 0.36, p, v: 92 }))
  // Гітара й група (струнний оркестр) — навпаки, цілим акордом: на її струнах, на всіх її музикантів.
  if (together && chord.length) return [...out, ...chord.map((p) => ({ t: 0.05 + run.length * 0.36, d: 1.8, p, v: 86 }))]
  const last = chord.length ? chord[chord.length - 1] : run[run.length - 1]
  if (last !== undefined) out.push({ t: 0.05 + run.length * 0.36, d: 1.3, p: last, v: 86 })
  return out
}

/**
 * Черга проб: кожна «послухати» чи демонстрація бере свій номер. Поки вантажиться запис
 * інструмента, людина могла вже вибрати інший (стрілками в списку мікшера) — тоді звучить
 * лише остання, а не та, чий запис довантажився пізніше.
 */
let previewTurn = 0

function lineKey(l: SoundLine): string {
  return l.label
}

type Built = ScoreMidi["built"]
/** Велику партитуру для гри збираємо на стільки мс пізніше: спершу ноти на екран, та й набирають їх одна за одною. */
const MIDI_AFTER = 120

const NO_NOTES: SoundNotes = new Map()
/** Сила ноти при введенні. */
const TYPED = 90
/** Разом із введеною нотою — записи сусідніх: ноти набирають поруч, і наступна озветься одразу. */
const NEAR = [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -7, 7, -12, 12]
/** Смужка завантаження — коли качати довше, ніж мить (байтів). */
const PROGRESS_FROM = 400_000

/** Ноти (клавіша, сила), які зіграє інструмент: за ними качаються записи (loadSounds). */
function notesOf(program: number, keys: Iterable<readonly [key: number, velocity: number]>, kit = false, to: SoundNotes = new Map()): SoundNotes {
  const preset = kit ? presetKey(0, program, true) : presetKey(bankOfProgram(program), baseProgram(program))
  for (const [key, velocity] of keys) if (key >= 0 && key < 128) addNote(to, preset, key, velocity)
  return to
}

let holdSeq = 0
/**
 * Притримати секвенсор і дочекатись, поки звуковий потік це підтвердить. На «пауза» він відповідає луною, і коли
 * сторінка зайнята (велика партитура малюється по 2 с на кадр), луна приходить уже після нашого «грати» — сторінка
 * тоді вважає, що гра стоїть, хоча вона йде, і за пів секунди показує «Грати» під музику (26.12, перевірка на
 * партитурі з 34 рядків: раз на кілька спроб). Тому слідом за паузою ставимо те саме місце: відповідь на це
 * («timeChange») іде тим самим каналом і вже після луни паузи — її й чекаємо (не довше 3 с).
 */
function pauseSettled(eng: Engine, at: number): Promise<void> {
  return new Promise((resolve) => {
    const id = `nota-hold-${++holdSeq}`
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      eng.seq.eventHandler.removeEvent("timeChange", id)
      resolve()
    }
    const timer = setTimeout(finish, 3000)
    eng.seq.eventHandler.addEvent("timeChange", id, (time: number) => {
      if (Math.abs(time - at) < 1e-6) finish()
    })
    eng.seq.pause()
    eng.seq.currentTime = at
  })
}

/**
 * З якої миті грати виділене: нота — трохи раніше, ніж вступає; пауза — з початку її такту. З повторами й куплетами
 * подія звучить кілька разів — той раз, що найближчий до near: натиснули на ноту в другому куплеті — грає другий.
 */
function placeOf(tl: Timeline, id: string, near: number): number | null {
  const notes = tl.events.filter((e) => e.id === id).map((e) => e.start - 0.02)
  const measure = Number(/^e(\d+)_/.exec(id)?.[1] ?? NaN)
  const at = notes.length ? notes : tl.measures.filter((m) => m.index === measure).map((m) => m.start)
  if (!at.length) return null
  const best = at.reduce((a, b) => (Math.abs(b - near) < Math.abs(a - near) ? b : a))
  // Найперше в п'єсі — з самого початку: разом із відліком такту.
  return best <= tl.measures[0].start + 0.05 ? 0 : best
}

export function useNotaPlayer(doc: NotaDoc | null): NotaPlayer {
  const [state, setState] = useState<PlayerState>({
    status: "idle",
    error: null,
    progress: null,
    position: 0,
    seeks: 0,
    duration: 0,
    tempo: 100,
    metronome: false,
    countIn: false,
    repeats: true,
    verses: true,
    pedal: false,
    cursor: true,
  })
  const [mix, setMix] = useState<Record<string, LineState>>({})
  // Кнопки «Педаль» і «Місце гри» — з пам'яттю в браузері (власник 21.11: налаштування сайту зберігаються в людини).
  useEffect(() => {
    const prefs = readPlayerPrefs()
    if (prefs.pedal) setState((s) => ({ ...s, pedal: true }))
    if (prefs.cursor === false) setState((s) => ({ ...s, cursor: false }))
  }, [])
  const [sounding] = useState(() => new SoundingStore())
  /**
   * Живі ноти (lib/nota/live; власник 26.12: «Встраивай»): інструменти, чиї пакети записів живих виконань є в
   * програмі, — їхні звичайні ноти грає рушій живих нот, а не банк. null — ще не знаємо чи живих нот тут немає
   * (тоді все грає, як раніше).
   */
  const [livePrograms, setLivePrograms] = useState<number[] | null>(null)
  useEffect(() => {
    let alive = true
    wantLive()
    // Щоразу новий перелік: пакети могли й замінити новішими (програма: завантажено з бібліотеки).
    const look = () =>
      void liveAvailable().then((p) => {
        if (alive) setLivePrograms(p.length ? [...p] : null)
      })
    look()
    const off = onLivePacks(look)
    return () => {
      alive = false
      off()
    }
  }, [])
  /** Склад бібліотеки (програма): завантажили чи прибрали інструмент — звуки перечитуємо. На сайті — завжди null. */
  const library = useSyncExternalStore(onSoundLibrary, soundItems, () => null)
  const liveRef = useRef<LivePlayer | null>(null)
  /** Кожна «Грати», «Пауза» й «Стоп» — новий номер: те, що чекало на готовність звуку, бачить, що його вже не чекають. */
  const turnRef = useRef(0)
  /** Звідки піде гра, поки звук ще вантажиться: риска місця гри вже там. */
  const startRef = useRef(0)
  /** Гру притримано, поки рахується звук живих рядків (перемотування, новий темп). */
  const holdRef = useRef(false)
  /** Скільки станів поспіль звуковий потік живих нот не бачить секвенсора. */
  const unhookedRef = useRef(0)
  const engRef = useRef<Engine | null>(null)
  const loadedRef = useRef<string>("")
  const timelineRef = useRef<Timeline | null>(null)
  const rafRef = useRef<number>(0)
  const stateRef = useRef(state)
  stateRef.current = state
  const mixRef = useRef(mix)
  mixRef.current = mix
  const docRef = useRef(doc)
  docRef.current = doc
  /**
   * Скільки зараз іде того, що на мить зупиняє двигун: перезавантаження нот посеред гри чи
   * додавання банку «живого» інструмента. Поки так — пауза двигуна не кінець п'єси (інакше
   * цикл підсвічування скидав гру на початок, і гра «стопорилась» після зміни інструмента).
   */
  const busyRef = useRef(0)
  /** Нерухомість двигуна на паузі: кадрів поспіль без руху (кінець п'єси — лише після ~0,4 с). */
  const stillRef = useRef({ time: -1, frames: 0 })
  /** Скільки кадрів поспіль звуку немає, бо його забрала система (soundGone). */
  const lostRef = useRef(0)
  /** Перезавантаження нот посеред гри — по черзі, одне за одним. */
  const reloadChain = useRef<Promise<void>>(Promise.resolve())

  const lines = useMemo(() => (doc ? soundLines(doc) : []), [doc])
  const linesRef = useRef(lines)
  linesRef.current = lines

  // Нові партії — зі стандартним станом; старі налаштування лишаються. Змінили інструмент
  // партії в нотах (властивості) — звучить новий, якщо в мікшері не вибрано свій.
  useEffect(() => {
    setMix((prev) => {
      const next: Record<string, LineState> = {}
      for (const l of lines) {
        const old = prev[lineKey(l)]
        const program = chosenProgram(l)
        // Рядок буквених акордів — як вибрано минулого разу (кнопка «Акорди»), решта — увімкнено.
        if (!old) next[lineKey(l)] = { on: l.chords ? readPlayerPrefs().chords !== false : true, solo: false, volume: 1, program, base: program }
        else if (old.base !== program) next[lineKey(l)] = { ...old, program: old.program === old.base ? program : old.program, base: program }
        else next[lineKey(l)] = old
      }
      return next
    })
  }, [lines])

  const programs = useMemo(() => {
    const out: Record<string, number> = {}
    for (const [k, v] of Object.entries(mix)) out[k] = v.program
    return out
  }, [mix])

  const programsRef = useRef(programs)
  programsRef.current = programs
  /**
   * Інструменти мікшера — і в самих нотах (зміна програми на початку кожного каналу), а не лише на
   * каналах (applyMix, «замкнені»): секвенсор, завантажуючи ноти, розпаковує записи саме тих
   * інструментів, що вписані в ноти. Раніше інший інструмент мікшера MIDI не перебудовував — і його
   * записи розпаковувались уже під час гри: на перших гучних акордах звук провалювався
   * (власник 12.12: «задержка и резкое переключение звука» на фінальних акордах). Гучність, «соло»
   * й вимкнення ноти не перебудовують — лише інструмент.
   */
  const programsKey = useMemo(
    () =>
      Object.entries(programs)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => `${k}=${v}`)
        .join("|"),
    [programs],
  )
  /** Від інструментів мікшера ноти залежать ще й зсувом «Як звучить» (контрабас — октавою нижче). */
  const shiftKey = useMemo(() => (doc ? soundLines(doc, programs).map((l) => l.sounds ?? 0).join(",") : ""), [doc, programs])

  /**
   * З педаллю «самою» MIDI залежить і від того, котрі рядки звучать фортепіано: педаль іде лише на їхні канали
   * (інструмент мікшера ставиться на канал без перебудови — тоді орган під педаллю тягнув би кожну ноту).
   */
  const pedalKey = useMemo(
    () => (doc && state.pedal ? soundLines(doc, programs).map((l) => (!l.kit && pedalInstrument(l.program) ? 1 : 0)).join("") : ""),
    [doc, programs, state.pedal],
  )
  /**
   * Що звучить: MIDI + шкала часу під поточні налаштування. Малу партитуру збираємо одразу; велику — в окремому потоці
   * (lib/nota/score-work.ts: на 34 партіях це чверть секунди, і екран на той час завмирав), і доки вона готова, тут
   * лишається попередня. Кому потрібна саме нинішня — latest().
   */
  const big = !!doc && isBigScore(doc)
  const options = useMemo(
    (): MidiOptions => ({ repeats: state.repeats, verses: state.verses, metronome: state.metronome, countIn: state.countIn, programs: programsRef.current, humanize: true, pedal: state.pedal, live: livePrograms ?? false }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.repeats, state.verses, state.metronome, state.countIn, state.pedal, shiftKey, pedalKey, programsKey, livePrograms],
  )
  const small = useMemo(() => {
    if (!doc || big) return null
    try {
      return toMidi(doc, options)
    } catch {
      return null
    }
  }, [doc, big, options])
  const [later, setLater] = useState<ScoreMidi | null>(null)
  const built: Built | null = big ? (later?.built ?? null) : small
  const builtRef = useRef(built)
  builtRef.current = built
  const jobRef = useRef<Promise<ScoreMidi> | null>(null)
  useEffect(() => {
    if (!doc || !big) return setLater(null)
    const gone = new AbortController()
    const job = new Promise((r) => setTimeout(r, MIDI_AFTER)).then(() => scoreMidi(doc, options, gone.signal))
    const done = (m: ScoreMidi | null) => {
      if (jobRef.current !== job) return
      jobRef.current = null
      builtRef.current = m?.built ?? null
      timelineRef.current = m?.built.timeline ?? null
      setLater(m)
    }
    jobRef.current = job
    job.then(done, () => done(null))
    return () => {
      if (jobRef.current === job) jobRef.current = null
      gone.abort()
    }
  }, [doc, big, options])
  /** Зібране з нинішніх нот і налаштувань (велику партитуру, може, доведеться зачекати); null — грати нічого. */
  const latest = useCallback(async (): Promise<Built | null> => {
    while (jobRef.current) await jobRef.current.catch(() => {})
    return builtRef.current
  }, [])

  /** Кнопку «Педаль» видно, коли вона щось змінює. */
  const pedalUseful = useMemo(() => (big ? !!later?.pedal : doc ? pedalChoice(doc, programs) : false), [doc, big, later, programs])
  /** Куплетів у нотах (для кнопки «Усі куплети»): не залежить від того, чи ввімкнено їх. */
  const verseCount = useMemo(() => {
    if (!doc) return 1
    if (big) return later?.verses ?? 1
    try {
      return versePlan(doc, state.repeats).passes
    } catch {
      return 1
    }
  }, [doc, big, later, state.repeats])

  useEffect(() => {
    timelineRef.current = built?.timeline ?? null
    if (built) setState((s) => ({ ...s, duration: built.timeline.duration }))
  }, [built])

  /** Які записи живих інструментів потрібні мікшеру: програми партій, для ударних — ключ набору. */
  const overlayPrograms = useCallback(() => {
    const out = lines.flatMap((l) => {
      const m = mixRef.current[lineKey(l)]
      return m ? lineChannels(l, m.program).map((c) => c.file) : []
    })
    // Метроном і відлік клацають коробочкою 10-го каналу (lib/nota/midi.ts). Є ударний рядок — це коробочка його
    // набору; немає — на каналі стандартний набір, і без його записів клацав би загальний банк (26.12: «никаких
    // исскуственных ситнтезирований» — коробочка набору тепер запис).
    if ((state.metronome || state.countIn) && !lines.some((l) => l.kit)) out.push(kitOverlayProgram(0))
    return out
  }, [lines, state.metronome, state.countIn])
  const overlayProgramsRef = useRef(overlayPrograms)
  overlayProgramsRef.current = overlayPrograms
  /** Інструменти партій, які чути (увімкнені, не заглушені «соло»): без їхніх записів гра не починається. */
  const heardPrograms = useCallback(() => {
    const anySolo = Object.values(mixRef.current).some((m) => m.solo)
    return lines.flatMap((l) => {
      const m = mixRef.current[lineKey(l)]
      return m && m.on && (!anySolo || m.solo) ? lineChannels(l, m.program).flatMap((c) => (c.optional ? [] : [c.file])) : []
    })
  }, [lines])
  const needSounds = useCallback((go: () => void) => askSounds(heardPrograms(), go), [heardPrograms])
  // Посеред гри вибрали інструмент, якого ще не завантажено, — гра чекає на нього, а не грає схожим.
  useEffect(() => {
    setNeededSounds([...new Set(heardPrograms())])
    if (stateRef.current.status === "playing" && needSounds(() => void playRef.current())) pauseRef.current()
  }, [mix, library, heardPrograms, needSounds])
  /** Які саме ноти якими інструментами прозвучать: на сайті качаються лише їхні записи (loadSounds). */
  const notesRef = useRef(() => (builtRef.current ? notesInMidi(builtRef.current.bytes) : NO_NOTES))

  /**
   * Канали струн гітари → інструмент, що на них стоїть. Пресет такого каналу міняють самі ноти: приглушення долонею,
   * флажолет і відкрита струна — різні пресети однієї струни (midi.ts guitarTracks). Тож ці канали не «замкнені» й без
   * потреби не переставляються. До 27.12 замикались і вони — і приглушені ноти та флажолети в програмі грали відкритою
   * струною, хоч записи приглушення в банку є.
   */
  const stringsRef = useRef(new Map<number, number>())

  /** reselect — поставити інструмент і на струни гітари, навіть якщо він той самий (банк додано: канали скинуто). */
  const applyMix = useCallback(
    (eng: Engine, reselect = false) => {
      const anySolo = Object.values(mixRef.current).some((m) => m.solo)
      for (const l of lines) {
        const m = mixRef.current[lineKey(l)]
        if (!m) continue
        // Рядок, струни гітари, легато-двійник, прийоми гри: той самий мікшер — на всі канали рядка.
        for (const c of lineChannels(l, m.program)) {
          const ch = eng.synth.midiChannels[c.channel]
          if (!ch) continue
          // Механіка клавішних без свого файла (не завантажено чи ще в дорозі) мовчить: інакше її ноти заграв би рояль.
          const absent = !!c.optional && !soundLoaded(eng, c.file, notesRef.current)
          ch.setSystemParameter("isMuted", absent || !m.on || (anySolo && !m.solo))
          ch.setSystemParameter("gain", m.volume)
          if (absent) continue
          // Записи нового інструмента ще в дорозі — канал поки грає попереднім: схожий з основного банку лише блимнув би
          // перед справжнім. Прийдуть — applyMix покличуть знову.
          if (!soundReady(eng, c.file, notesRef.current)) continue
          // Інструмент — одразу на канал, а не лише в наново зібраний MIDI:
          // інакше зміна під час гри не чутна до наступного запуску (ноти вже
          // звучать зі старою програмою, а події зміни лишилися на початку MIDI).
          // Синтезатор на сторінці спільний зі старим програвачем MIDI (пісенник,
          // «Ноти»), а той «замикає» інструмент на каналі (applyPart) — тоді зміна
          // програми мовчки ігнорується. Тож спершу розмикаємо.
          ch.setSystemParameter("presetLock", false)
          if (c.switches) {
            if (!reselect && stringsRef.current.get(c.channel) === c.program) continue
            stringsRef.current.set(c.channel, c.program)
            selectProgram(eng.synth, c.channel, c.program)
            continue
          }
          selectProgram(eng.synth, c.channel, c.program)
          // І замикаємо: події зміни програми з самого MIDI (на початку й після перемотування)
          // інакше повертали каналу старий інструмент — «інструменти плутались».
          ch.setSystemParameter("presetLock", true)
        }
      }
      // Живі рядки — той самий мікшер: гучність, вимкнення, «соло».
      const live = liveRef.current
      const liveLines = builtRef.current?.live
      if (live && liveLines)
        live.setMix(
          liveLines.map((l) => {
            const m = mixRef.current[l.label]
            return { line: l.line, gain: !m ? 1 : !m.on || (anySolo && !m.solo) ? 0 : m.volume }
          }),
        )
    },
    [lines],
  )

  /**
   * Гра йде, а звуку живих рядків у цьому місці ще немає (перемотали, змінили темп чи ноти): секвенсор притримуємо,
   * доки звук не порахується, і пускаємо далі — усі інструменти вступають разом.
   */
  const holdForLive = useCallback((eng: Engine, live: LivePlayer) => {
    if (holdRef.current || stateRef.current.status !== "playing" || eng.seq.paused) {
      liveDebug("hold-skip", { hold: holdRef.current, status: stateRef.current.status, paused: eng.seq.paused })
      return
    }
    holdRef.current = true
    busyRef.current++
    const turn = turnRef.current
    const at = eng.seq.currentTime
    void Promise.all([pauseSettled(eng, at), live.ready(at, "hold").catch(() => false)]).then(() => {
      busyRef.current--
      holdRef.current = false
      if (turn !== turnRef.current || engRef.current !== eng || stateRef.current.status !== "playing") return
      if (eng.seq.paused) eng.seq.play()
    })
  }, [])

  /** Передати живим нотам партитуру й мікшер (двигун уже є). Повертає програвач живих нот, якщо він тут працює. */
  const syncLive = useCallback(
    (eng: Engine): LivePlayer | null => {
      const b = builtRef.current
      if (!eng.liveModule || !eng.presence || !b) return null
      // Живих рядків немає й не було — потоки живих нот не заводимо.
      if (!b.live.length && !liveRef.current) return null
      const live = livePlayerFor(eng.ctx, eng.presence)
      if (!live) return null
      liveRef.current = live
      live.onStatus = (s: LiveStatus) => {
        // Секвенсора синтезатора не знайдено (кілька станів поспіль — не випадковість) — живі ноти тут не грають:
        // повертаємо ці партії банкам.
        if (!s.hooked && live.active && s.gen > 0) {
          if (++unhookedRef.current >= 6) setLivePrograms((p) => (p ? null : p))
        } else {
          unhookedRef.current = 0
          if (s.playing === eng.seq.paused) liveDebug("mirror", { playing: s.playing, paused: eng.seq.paused, status: stateRef.current.status, hold: holdRef.current, busy: busyRef.current })
          if (s.under) holdForLive(eng, live)
        }
      }
      // Записи інструмента не прийшли (мережа) — його партії грають банки.
      live.onLost = (programs) => setLivePrograms((p) => (p ? p.filter((x) => !programs.includes(x)) : p))
      live.setScore(b.live, stateRef.current.tempo / 100, b.timeline.duration)
      return live
    },
    [holdForLive],
  )

  useEffect(() => {
    const eng = engRef.current
    if (!eng) return
    // Новий інструмент може мати свій «живий» банк — доводимо його й переставляємо програму.
    // Додавання банку на мить спиняє двигун (і буває відкочує місце) — граємо далі звідти ж,
    // але спершу розпакувавши записи нового звучання (continueReady → ensureLoaded).
    const sync = () => {
      const at = eng.seq.currentTime
      busyRef.current++
      void loadSounds(eng, NOTA_BANKS, overlayProgramsRef.current(), notesRef.current)
        .catch(() => {})
        .then(() => {
          busyRef.current--
          if (engRef.current !== eng) return
          // Додали банк — синтезатор скинув канали: ноти зараз завантажаться наново (continueReady), а до того струни
          // гітари теж мають грати вибраним інструментом.
          applyMix(eng, !songReady(eng, loadedRef.current))
          continueReadyRef.current(at)
        })
      applyMix(eng)
    }
    if (!jobRef.current) return sync()
    // Велика партитура ще збирається: партії вже нові, а грають попередні ноти — інструменти поставимо разом із новими.
    let alive = true
    void latest().then(() => alive && sync())
    return () => {
      alive = false
    }
  }, [mix, applyMix, library, latest])

  const tick = useCallback(() => {
    const eng = engRef.current
    const tl = timelineRef.current
    if (!eng || !tl) return
    // Двигуном заграв інший програвач сторінки («мінус» пісенника, другі ноти) — ця гра стає на паузу там, де
    // була (без цього курсор і підсвічування бігли б по цих нотах з часом чужої пісні). Поки свої ноти
    // вантажаться (busy) чи двигун між піснями (song ще нема) — це не чужа гра.
    if (eng.song && loadedRef.current && eng.song.key !== loadedRef.current && busyRef.current === 0) {
      sounding.clear()
      liveDebug("tick-foreign", { song: eng.song.key, loaded: loadedRef.current })
      if (stateRef.current.status === "playing") stateRef.current = { ...stateRef.current, status: "paused" }
      setState((s) => (s.status === "playing" ? { ...s, status: "paused" } : s))
      return
    }
    // Двигун стоїть, бо ми самі щось довантажуємо (інший інструмент, інші ноти, перемотка): його час зараз нічий — після
    // завантаження нот він ще раз каже «нуль». Місце гри лишається, де було: без цього повзунок на мить показував 0:00
    // (знайдено 27.12).
    if (busyRef.current > 0 && (!eng.song || eng.seq.paused)) {
      rafRef.current = requestAnimationFrame(tick)
      return
    }
    if (soundGone(lostRef)) {
      liveDebug("tick-lost", { state: eng.ctx.state })
      sounding.clear()
      pauseRef.current()
      return
    }
    const t = eng.seq.currentTime
    // Що світиться — за тим, що чути (звук іще йде до динаміків), а кінець п'єси — за двигуном. Перші миті після
    // «Грати» чути ще тишу — світиться те, з чого почнеться.
    const clock = playClock(eng.ctx, eng.seq)
    const heard = Math.max(0, clock.t, clock.from)
    // Чутні партії: увімкнені й не заглушені «соло» інших.
    const anySolo = Object.values(mixRef.current).some((m) => m.solo)
    const audible = tl.lines.map((l) => {
      const m = mixRef.current[l.label]
      return !m || (m.on && (!anySolo || m.solo))
    })
    // Нота світиться, поки звучить, і ще мить після (між нотами ноти не «блимають»), а клавіша — лише поки нота
    // справді звучить: інакше повторена нота не блимала б.
    const events = soundingAt(tl, heard, LINGER)
    sounding.set({
      ids: [...new Set(events.map((e) => e.id))],
      keys: events.filter((e) => audible[e.line] && e.end > heard).flatMap((e) => e.keys.map((key) => ({ key, line: e.line }))),
    })
    // Позиція — раз на ~¼ с: кожна зміна стану перемальовує весь редактор, і на старому Mac підсвічування
    // нот та гриф не встигали за звуком (власник 30.09: «відображення на табі із затримкою»).
    setState((s) => (Math.abs(s.position - t) > 0.25 ? { ...s, position: t } : s))
    // Кінець п'єси — коли двигун дограв останню подію: кінцевий акорд виконавець тримає трохи довше за такт, а після
    // нього ще чути, як падають клавіші й педаль рояля. За самим годинником — лише про запас (двигун не відгукнувся).
    let ended = t >= tl.duration - 0.02 && (eng.seq.isFinished || t >= Math.max(tl.duration, eng.seq.duration) + 0.3)
    // Двигун стоїть: кінець п'єси, якщо він нерухомий ~0,4 с і нічого не перезавантажується
    // (догрузка банку й перезавантаження нот теж на мить ставлять двигун на паузу).
    if (!ended && eng.seq.paused && t > 0) {
      const same = Math.abs(t - stillRef.current.time) < 0.001
      stillRef.current = { time: t, frames: same ? stillRef.current.frames + 1 : 0 }
      if (busyRef.current === 0 && stillRef.current.frames > 24) {
        // Двигун сам дограв п'єсу — кінець. Інакше його спинив хтось інший (12.12: «мінус» пісенника ставить
        // паузу задовго до того, як міняє пісню) — пауза там, де були, а не стрибок на початок.
        if (eng.seq.isFinished || t >= tl.duration - 1) ended = true
        else {
          liveDebug("tick-stalled", { t, busy: busyRef.current })
          sounding.clear()
          if (stateRef.current.status === "playing") stateRef.current = { ...stateRef.current, status: "paused", position: t }
          setState((s) => (s.status === "playing" ? { ...s, status: "paused", position: t } : s))
          return
        }
      }
    } else stillRef.current = { time: t, frames: 0 }
    // Кінець п'єси — стоп і на початок.
    if (ended) {
      liveDebug("tick-ended", { t, duration: tl.duration, finished: eng.seq.isFinished })
      eng.seq.pause()
      eng.seq.currentTime = 0
      setState((s) => ({ ...s, status: "idle", position: 0 }))
      sounding.clear()
      return
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [sounding])

  const load = useCallback(async (built: Built): Promise<Engine> => {
    const eng = await getEngine()
    engRef.current = eng
    await soundOn()
    // Зал за складом: хор і орган — церква (HALL_AMOUNT), поп-оркестр з ударною установкою — студійніше й яскравіше
    // (lib/nota/mix.ts).
    const mix = doc ? ensembleMix(doc, HALL_AMOUNT) : null
    setHall(eng, mix?.hall ?? HALL_AMOUNT)
    setPresence(eng, mix?.presence ?? 0)
    // Живі партії складаються тим часом, поки вантажаться банки (гра ще не йде — спинити нічого).
    if (stateRef.current.status !== "playing") syncLive(eng)
    busyRef.current++
    try {
      // Спершу — усі банки інструментів, що звучатимуть (основний — власний банк нот, повний General MIDI; якщо його
      // ще нема на сервері — банк пісенника), і лише тоді ноти: секвенсор, завантажуючи ноти, розбирає їх і
      // розпаковує записи кожної пари «клавіша — сила» кожного інструмента.
      try {
        await loadSounds(eng, NOTA_BANKS, overlayProgramsRef.current(), () => notesInMidi(built.bytes), {
          onProgress: (loaded, total) => {
            const progress = total > PROGRESS_FROM ? Math.round((loaded / total) * 50) / 50 : null
            setState((s) => (s.progress === progress ? s : { ...s, progress }))
          },
        })
      } catch {
        throw new Error("Звуковий банк не завантажився")
      } finally {
        setState((s) => (s.progress === null ? s : { ...s, progress: null }))
      }
      const key = `nota:${built.bytes.length}:${built.timeline.duration}:${hashBytes(built.bytes)}`
      // Ноти ті самі, але звучання змінилось (банк, інструмент, проба іншого інструмента) чи двигуном
      // скористався інший програвач сторінки — завантажити наново: інакше записи розпаковувались би
      // посеред гри, і звук провалювався (найчутніше — на перших гучних акордах). Розпаковане раніше
      // лишається розпакованим, тож це ~20 мс.
      if (!songReady(eng, key)) {
        // Місце в п'єсі — те саме, що було (пауза → «Грати» після проби інструмента).
        const ours = loadedRef.current !== "" && eng.song?.key === loadedRef.current
        const at = ours ? eng.seq.currentTime : stateRef.current.position
        // Поки ноти вантажаться, риска стоїть тут.
        stateRef.current = { ...stateRef.current, position: at }
        const buf = built.bytes.slice().buffer as ArrayBuffer
        // Пауза — ДО завантаження. Звуковий потік відповідає на паузу луною («pause»), і коли пауза
        // йшла вже після нот, а одразу за нею «Грати», луна приходила після «Грати»: програвач вважав,
        // що двигун стоїть, і за пів секунди скидав гру на початок (12.12: «мінус» пісенника грав, а
        // ноти на тій самій сторінці забирали двигун). Тепер луна приходить, поки ноти вантажаться.
        eng.seq.pause()
        // Струни гітари розмикаємо ДО завантаження: їхні пресети ставлять самі ноти — і на початку, і після перемотування.
        stringsRef.current.clear()
        for (const l of lines)
          for (const c of lineChannels(l, mixRef.current[lineKey(l)]?.program ?? chosenProgram(l)))
            if (c.switches) {
              eng.synth.midiChannels[c.channel]?.setSystemParameter("presetLock", false)
              stringsRef.current.set(c.channel, c.program)
            }
        await markSong(eng, key, () => eng.seq.loadNewSongList([{ binary: buf, fileName: "nota.mid" }]))
        // Місце ставимо завжди (і 0): після нових нот двигун на початку, а сторінка ще пам'ятає час старих.
        eng.seq.currentTime = Math.max(0, at)
        loadedRef.current = key
      }
    } finally {
      busyRef.current--
    }
    eng.seq.playbackRate = stateRef.current.tempo / 100
    syncLive(eng)
    applyMix(eng)
    readyRef.current = built
    return eng
  }, [applyMix, doc, lines, syncLive])
  /** Які ноти вже в синтезаторі. */
  const readyRef = useRef<Built | null>(null)
  const loadRef = useRef(load)
  loadRef.current = load
  /** Двигун із нинішніми нотами, готовий грати; null — нот немає. */
  const ensureLoaded = useCallback(async (): Promise<Engine | null> => {
    const now = await latest()
    return now && loadRef.current(now)
  }, [latest])

  // Ноти чи темп змінились — живі партії складаються наново (трохи згодом: повзунок темпу тягнуть, ноти набирають).
  useEffect(() => {
    const eng = engRef.current
    if (!eng || !built) return
    const id = setTimeout(() => {
      if (engRef.current === eng && syncLive(eng)) applyMix(eng)
    }, 200)
    return () => clearTimeout(id)
  }, [built, state.tempo, syncLive, applyMix])

  const play = useCallback(
    async (fromId?: string) => {
      if (needSounds(() => void playRef.current(fromId))) return
      // Стан — до «loading»: поки вантажаться ноти, сторінка встигає перемалюватись, і stateRef уже не «idle».
      const fromStart = stateRef.current.status === "idle"
      liveDebug("play", { from: fromId ?? null, status: stateRef.current.status })
      const turn = ++turnRef.current
      const ours = loadedRef.current !== "" && engRef.current?.song?.key === loadedRef.current
      const now = fromStart ? 0 : ours ? engRef.current!.seq.currentTime : stateRef.current.position
      const place = () => (fromId && timelineRef.current ? placeOf(timelineRef.current, fromId, now) : null)
      startRef.current = place() ?? now
      let { seeks } = stateRef.current
      setState((s) => ({ ...s, status: "loading", error: null }))
      try {
        const eng = await ensureLoaded()
        if (turn !== turnRef.current) return
        if (!eng) return setState((s) => ({ ...s, status: "idle" }))
        let at = place() ?? (fromStart ? 0 : null)
        /** Поки вантажилось, перемотали — грати звідти. */
        const moved = () => {
          if (stateRef.current.seeks === seeks) return false
          ;({ seeks, position: at } = stateRef.current)
          return true
        }
        moved()
        if (at !== null) eng.seq.currentTime = at
        // Гітара по струнах грає з місця паузи: проба інструмента могла забрати канал струни (11–15) — секвенсор ставить
        // пресети струн заново, якими вони мають бути в цю мить (приглушення чи відкрита струна).
        else if (stringsRef.current.size) eng.seq.currentTime = eng.seq.currentTime
        // Проба інструмента чи демонстрація ще звучить — гасимо, поки не пішла музика (їхні
        // канали 11–15 у великій партитурі бувають і партіями).
        previewFor(eng).stop()
        stopAudition()
        // Живі рядки: спершу їхній звук від цього місця, тоді музика — усі вступають разом.
        for (;;) {
          const live = liveRef.current
          if (live?.active) {
            do {
              await live.ready(at ?? eng.seq.currentTime, "play")
              // Поки чекали, натиснули «Пауза» чи «Стоп» — не грати.
              if (turn !== turnRef.current) return
            } while (moved())
          }
          // Поки вантажилось, ноти стали іншими: їх правили або записів інструмента не прийшло і його партія перейшла
          // до банку — без цього її не грав би ніхто.
          if (readyRef.current === (await latest())) break
          if (!(await ensureLoaded()) || turn !== turnRef.current) return
        }
        eng.seq.play()
        setState((s) => ({ ...s, status: "playing" }))
        cancelAnimationFrame(rafRef.current)
        rafRef.current = requestAnimationFrame(tick)
      } catch (err) {
        setState((s) => ({ ...s, status: "idle", error: err instanceof Error ? err.message : String(err) }))
      }
    },
    [ensureLoaded, latest, tick, needSounds],
  )
  const playRef = useRef(play)
  playRef.current = play

  const pause = useCallback(() => {
    liveDebug("pause")
    turnRef.current++
    const eng = engRef.current
    eng?.seq.pause()
    liveRef.current?.hush()
    cancelAnimationFrame(rafRef.current)
    // Одразу й у stateRef, не чекаючи перемальовування: перезавантаження нот, що йде паралельно
    // (continueReady), інакше бачило «playing» і пускало гру знову (12.12: вибір інструмента в мікшері
    // ставить гру на паузу й грає пробу — а музика йшла далі під пробою, хоча кнопка показувала «Грати»).
    const position = eng && eng.song?.key === loadedRef.current ? eng.seq.currentTime : stateRef.current.position
    stateRef.current = { ...stateRef.current, status: "paused", position }
    setState((s) => ({ ...s, status: "paused", position }))
  }, [])

  const stop = useCallback(() => {
    turnRef.current++
    const eng = engRef.current
    if (eng) {
      eng.seq.pause()
      eng.seq.currentTime = 0
      eng.synth.stopAll?.(true)
    }
    liveRef.current?.hush()
    cancelAnimationFrame(rafRef.current)
    sounding.clear()
    stateRef.current = { ...stateRef.current, status: "idle", position: 0 }
    setState((s) => ({ ...s, status: "idle", position: 0 }))
  }, [sounding])

  /**
   * Посеред гри змінились ноти, інструмент чи банк — довести все до ладу (ensureLoaded: ноти наново й
   * розпаковані записи всього, що прозвучить) і грати далі з того ж місця. `at` — де грали до зміни:
   * додавання банку буває відкочує місце. По черзі: кілька змін поспіль (стрілки в списку
   * інструментів) — одна за одною, а не навперегони.
   */
  const continueReady = useCallback(
    (at?: number) => {
      const eng = engRef.current
      if (!eng || stateRef.current.status !== "playing" || !loadedRef.current) return
      reloadChain.current = reloadChain.current
        .then(async () => {
          if (stateRef.current.status !== "playing" || engRef.current !== eng) return
          busyRef.current++
          try {
            const now = eng.seq.currentTime
            const pos = at !== undefined && now < at - 0.25 ? at : now
            stateRef.current = { ...stateRef.current, position: pos }
            await ensureLoaded()
            // Лише вперед, до місця, з якого відкотило. Музика грала, поки докачувалось і розпаковувалось, і пішла далі:
            // повернути її сюди — почути пів секунди ще раз (27.12, на повільному пристрої).
            if (eng.seq.currentTime < pos - 0.05) eng.seq.currentTime = pos
            // Живі рядки нової партитури — спершу їхній звук від цього місця.
            const live = liveRef.current
            if (live?.active) await live.ready(eng.seq.currentTime, "continue")
            if (stateRef.current.status === "playing") {
              if (eng.seq.paused) eng.seq.play()
              cancelAnimationFrame(rafRef.current)
              rafRef.current = requestAnimationFrame(tick)
            }
          } finally {
            busyRef.current--
          }
        })
        .catch(() => {})
    },
    [ensureLoaded, tick],
  )
  const continueReadyRef = useRef(continueReady)
  continueReadyRef.current = continueReady

  // Ноти змінились під час гри — перезавантажити й продовжити з того ж місця.
  useEffect(() => {
    continueReady()
  }, [built, continueReady])

  useEffect(() => () => {
    cancelAnimationFrame(rafRef.current)
    engRef.current?.seq.pause()
  }, [])

  const clock = useCallback((): PlayClock => {
    const eng = engRef.current
    const s = stateRef.current
    const still = (t: number): PlayClock => ({ t, from: t, rate: 0 })
    if (s.status === "loading") return still(startRef.current)
    // Двигун зараз з чужою піснею (інший програвач сторінки) чи ще без нот — місце з повзунка.
    if (!eng || !loadedRef.current || eng.song?.key !== loadedRef.current) return still(s.position)
    return playClock(eng.ctx, eng.seq)
  }, [])

  const seek = useCallback((seconds: number) => {
    const eng = engRef.current
    const at = Math.max(0, seconds)
    startRef.current = at
    const live = liveRef.current
    if (eng && loadedRef.current && live?.active && stateRef.current.status === "playing" && !eng.seq.paused && !holdRef.current) {
      // Гра йде, а є живі рядки: спершу їхній звук від нового місця, тоді всі інструменти вступають разом.
      holdRef.current = true
      busyRef.current++
      const turn = turnRef.current
      void Promise.all([pauseSettled(eng, at), live.ready(at, "seek").catch(() => false)]).then(() => {
        busyRef.current--
        holdRef.current = false
        if (turn !== turnRef.current || engRef.current !== eng || stateRef.current.status !== "playing") return
        if (eng.seq.paused) eng.seq.play()
      })
    } else if (eng && loadedRef.current) eng.seq.currentTime = at
    // Перемотали ще до «Грати» — гра стоїть там, як на паузі: риску видно, і почнеться звідти (досі починалась спочатку).
    setState((s) => ({ ...s, status: s.status === "idle" ? "paused" : s.status, position: at, seeks: s.seeks + 1 }))
  }, [])

  const setTempo = useCallback((percent: number) => {
    const p = Math.max(25, Math.min(200, Math.round(percent)))
    liveDebug("tempo", { p })
    const eng = engRef.current
    if (eng) {
      eng.seq.playbackRate = p / 100
      // Живі рядки складаються під темп (тривалості нот інші — інші записи): одразу просимо скласти наново й,
      // якщо гра йде, притримуємо її, доки не буде звуку від цього місця, — усі інструменти йдуть далі разом.
      stateRef.current = { ...stateRef.current, tempo: p }
      const live = loadedRef.current ? syncLive(eng) : null
      if (live?.active) holdForLive(eng, live)
    }
    setState((s) => ({ ...s, tempo: p }))
  }, [syncLive, holdForLive])

  const setLine = useCallback((label: string, patch: Partial<LineState>) => {
    setMix((m) => ({ ...m, [label]: { ...m[label], ...patch } }))
    // Акорди ввімкнули чи вимкнули (кнопкою «Акорди» чи динаміком у рядку мікшера) — так і для наступних нот.
    if (patch.on !== undefined && linesRef.current.find((l) => lineKey(l) === label)?.chords) writePlayerPrefs({ chords: patch.on })
  }, [])

  const preview = useCallback(async (midiNotes: number[], program = 0, kit = false) => {
    if (askSounds([kit ? kitOverlayProgram(program) : notesProgram(program)], () => {}, true)) return
    try {
      const eng = await getEngine()
      engRef.current = eng
      await soundOn()
      // Під час гри кнопка «послухати» мовчала — тепер гра стає на паузу, і звучить
      // проба інструмента (накладати її на музику в іншій тональності — какофонія).
      if (!eng.seq.paused) pauseRef.current()
      // Канал 15 — для проби нот, щоб не зачіпати партії; ударні — лише на 10-му (9 з нуля).
      const ch = kit ? KIT_CHANNEL : TRY_CHANNEL
      // Нота при введенні — одним записом окремої ноти (озивається одразу): і в інструмента з живими нотами (40), і в
      // його варіанта «окремі ноти» (9040) це та сама програма банку.
      const sound = kit ? program : notesProgram(program)
      // Сусідні ноти — теж одразу: мелодія, яку набирають, далі йде поруч.
      const near = kit ? [0] : NEAR
      await loadSounds(eng, NOTA_BANKS, [kit ? kitOverlayProgram(program) : sound], () => notesOf(sound, midiNotes.flatMap((n) => near.map((d) => [n + d, TYPED] as const)), kit), { soon: true })
      // Канал проби може бути й каналом партії (велика партитура), а партії «замкнені» (applyMix).
      eng.synth.midiChannels[ch]?.setSystemParameter("presetLock", false)
      selectProgram(eng.synth, ch, sound)
      // Через PreviewPlayer: та сама клавіша двічі поспіль не лишається звучати.
      const pv = previewFor(eng)
      for (const n of new Set(midiNotes)) pv.note(ch, n, TYPED, 450)
    } catch {
      // без звуку — не біда
    }
  }, [])

  /**
   * Зразок інструмента — щоб почути, як він звучить, не програючи всіх нот.
   * Спершу три ноти поспіль (чути початок звуку й атаку), потім акорд, що
   * тягнеться (чути продовження). Грає на тому самому 15-му каналі, що й
   * проба нот, тож партій не зачіпає.
   *
   * Ноти — у регістрі самого інструмента (lib/nota/instruments.ts instrumentPhrase):
   * раніше всі грали до першої октави, і бас-гітара там — запис D#2, піднятий на 21–33
   * півтони (чулась як гітара), контрабас — як альт. Для партії (at) — там, де її заграє
   * програвач (її ноти з «Як звучить» для цього інструмента).
   *
   * Ноти ведуть PreviewPlayer (lib/nota/preview-notes.ts): кожна взята — гаситься, наприкінці
   * канал глушиться, тож після проби нічого не лишається звучати.
   */
  const pauseRef = useRef(pause)
  pauseRef.current = pause
  const tryInstrument = useCallback(async (program: number, at?: TryAt) => {
    if (previewer) previewer.player.stop()
    stopAudition()
    if (askSounds([notesProgram(program)], () => void tryRef.current(program, at))) return
    const turn = ++previewTurn
    try {
      const eng = await getEngine()
      engRef.current = eng
      await soundOn()
      // Під час гри кнопка «послухати» мовчала — тепер гра стає на паузу, і звучить
      // проба інструмента (накладати її на музику в іншій тональності — какофонія).
      if (!eng.seq.paused) pauseRef.current()
      const sound = notesProgram(program)
      const d = docRef.current
      const { run, chord } = instrumentPhrase(sound, at && d ? phraseHint(d, at.staff, at.role) : undefined)
      // Інструмент із живими нотами — фраза живими нотами (так він і звучить у грі); не вийшло — записами окремих нот.
      const pack = livePack(program)
      if (pack && livePrograms?.includes(program)) {
        const start = await prepareAudition(eng, [{ program, notes: liveTryNotes(run, chord, !!(pack.strings || pack.seats)) }]).catch(() => null)
        if (turn !== previewTurn) return
        if (start) {
          previewFor(eng).stop()
          start()
          return
        }
      }
      const notes = tryNotes(run, chord)
      await loadSounds(eng, NOTA_BANKS, [sound], () => notesOf(sound, notes.map((n) => [n.key, n.vel])), { soon: true })
      if (turn !== previewTurn) return
      const pv = previewFor(eng)
      pv.stop()
      eng.synth.midiChannels[TRY_CHANNEL]?.setSystemParameter("presetLock", false)
      selectProgram(eng.synth, TRY_CHANNEL, sound)
      pv.play(notes)
    } catch {
      // без звуку — не біда
    }
  }, [livePrograms])
  const tryRef = useRef(tryInstrument)
  tryRef.current = tryInstrument

  const tryKit = useCallback(async (kitProgram: number) => {
    stopAudition()
    if (askSounds([kitOverlayProgram(kitProgram)], () => void tryKitRef.current(kitProgram))) return
    const turn = ++previewTurn
    try {
      const eng = await getEngine()
      engRef.current = eng
      await soundOn()
      if (!eng.seq.paused) pauseRef.current()
      const notes = kitNotes()
      await loadSounds(eng, NOTA_BANKS, [kitOverlayProgram(kitProgram)], () => notesOf(kitProgram, notes.map((n) => [n.key, n.vel]), true), { soon: true })
      if (turn !== previewTurn) return
      const pv = previewFor(eng)
      pv.stop()
      eng.synth.midiChannels[KIT_CHANNEL]?.setSystemParameter("presetLock", false)
      selectProgram(eng.synth, KIT_CHANNEL, kitProgram)
      pv.play(notes)
    } catch {
      // без звуку — не біда
    }
  }, [])

  const tryKitRef = useRef(tryKit)
  tryKitRef.current = tryKit

  /**
   * Демонстрація: коротка фраза на чотири голоси, розподілена між обраними
   * інструментами, — щоб почути, як вони звучать разом, а не по одному.
   * Кожен інструмент на своєму каналі (11–14), партій нот це не зачіпає.
   * Хто який голос грає і в якій октаві — demoVoices (lib/nota/instruments.ts):
   * найнижчий інструмент — бас, і кожен — у своєму регістрі.
   */
  const demo = useCallback(async (programs: number[]) => {
    if (previewer) previewer.player.stop()
    stopAudition()
    const list = programs.slice(0, 4)
    if (!list.length || askSounds(list.map(notesProgram), () => void demoRef.current(programs))) return
    const turn = ++previewTurn
    try {
      const eng = await getEngine()
      engRef.current = eng
      await soundOn()
      if (!eng.seq.paused) return
      // Голоси розкладаються за самими інструментами («окремі ноти» — та сама програма банку).
      const voices = demoVoices(list.map(notesProgram))
      // Котрі голоси грають живими нотами: інструмент має пакет, і вибрано не варіант «окремі ноти».
      const liveVoice = voices.map((v) => !!livePack(v.program) && !!livePrograms?.includes(v.program) && list.includes(v.program))
      const all = demoNotes(voices)
      const banked = voices.flatMap((v, i) => (liveVoice[i] ? [] : [{ program: v.program, keys: all.filter((n) => n.ch === DEMO_CHANNELS[i]).map((n) => [n.key, n.vel] as const) }]))
      await loadSounds(eng, NOTA_BANKS, banked.map((v) => v.program), () => banked.reduce((to, v) => notesOf(v.program, v.keys, false, to), new Map() as SoundNotes), { soon: true })
      const start = liveVoice.some(Boolean)
        ? await prepareAudition(
            eng,
            voices.flatMap((v, i) =>
              liveVoice[i] ? [{ program: v.program, notes: all.filter((n) => n.ch === DEMO_CHANNELS[i]).map((n) => ({ t: 0.05 + n.at / 1000, d: n.len / 1000, p: n.key, v: n.vel })) }] : [],
            ),
          ).catch(() => null)
        : null
      if (turn !== previewTurn) return
      const pv = previewFor(eng)
      pv.stop()
      voices.forEach((v, i) => {
        eng.synth.midiChannels[DEMO_CHANNELS[i]]?.setSystemParameter("presetLock", false)
        selectProgram(eng.synth, DEMO_CHANNELS[i], v.program)
      })
      // Живі голоси — готовим звуком, решта — синтезатором; пускаємо разом.
      if (start) {
        start()
        pv.play(all.filter((n) => !liveVoice[DEMO_CHANNELS.indexOf(n.ch)]))
      } else pv.play(all)
    } catch {
      // без звуку — не біда
    }
  }, [livePrograms])

  const demoRef = useRef(demo)
  demoRef.current = demo

  // Редактор закривають — проба не лишається звучати (двигун спільний на сторінку).
  useEffect(() => () => {
    if (previewer) previewer.player.stop()
    stopAudition()
  }, [])

  /**
   * Звук у файл. Береться рівно те, що чути зараз: той самий зібраний MIDI
   * (повтори, метроном, відлік такту, інструменти партій), той самий темп і
   * той самий мікшер — тональність уже в самих нотах.
   */
  const [recording, setRecording] = useState(0)
  const exportAudio = useCallback(
    async (format: AudioFormat, onProgress?: (part: number) => void) => {
      const built = await latest()
      if (!built) throw new Error("Немає нот для звуку")
      const mixNow = mixRef.current
      const anySolo = Object.values(mixNow).some((m) => m.solo)
      const channels = lines.flatMap((l) => {
        const m = mixNow[lineKey(l)]
        const muted = !!m && (!m.on || (anySolo && !m.solo))
        const gain = m?.volume ?? 1
        // Ті самі канали з тими самими пресетами, що й у грі (applyMix): струни гітари, легато-двійник, прийоми.
        return lineChannels(l, m?.program ?? chosenProgram(l)).map((c) => ({ ...c, muted, gain }))
      })
      // Метроном і відлік без ударного рядка клацають записаною коробочкою стандартного набору — як у грі (overlayPrograms).
      if ((stateRef.current.metronome || stateRef.current.countIn) && !lines.some((l) => l.kit)) channels.push({ channel: KIT_CHANNEL, program: 0, file: kitOverlayProgram(0), kit: true, muted: false, gain: 1 })
      // Банк, який уже звучав, — першим: його не доведеться качати вдруге.
      const loaded = engRef.current?.bank
      const bankUrls = loaded ? [loaded, ...NOTA_BANKS.filter((u) => u !== loaded)] : [...NOTA_BANKS]
      setRecording((n) => n + 1)
      return renderFile(
        {
          midi: built.bytes,
          bankUrls,
          rate: stateRef.current.tempo / 100,
          channels,
          onProgress,
          // Зал і присутність — як у грі: поп-оркестр звучить студійно (lib/nota/mix.ts).
          hall: doc ? ensembleMix(doc, HALL_AMOUNT).hall : HALL_AMOUNT,
          presence: doc ? ensembleMix(doc, HALL_AMOUNT).presence : 0,
          // Живі рядки — нотами живих виконань, з тим самим мікшером.
          live: built.live.map((l) => {
            const m = mixNow[l.label]
            return { line: l.line, program: l.program, volume: l.volume, pan: l.pan, voices: l.voices, muted: !!m && (!m.on || (anySolo && !m.solo)), gain: m?.volume ?? 1 }
          }),
        },
        format,
      ).finally(() => setRecording((n) => n - 1))
    },
    [latest, lines, doc],
  )

  // Межі клавіатури: від найнижчої до найвищої клавіші, що звучать у п'єсі.
  const soundRange = useMemo((): [number, number] | null => {
    const all = built?.sounding.flat() ?? []
    if (!all.length) return null
    let lo = 127
    let hi = 0
    for (const k of all) {
      if (k < lo) lo = k
      if (k > hi) hi = k
    }
    return [lo, hi]
  }, [built])

  // Файл зі звуком телефон рахує хвилину й більше: екран гасне за пів хвилини без дотиків, і на iPhone робота завмирає.
  useScreenOn(state.status === "loading" || state.status === "playing" || recording > 0)

  // Котрий куплет звучить: за тактом, у якому зараз позиція.
  const chordLine = lines.find((l) => l.chords)
  const tl = built?.timeline
  const currentVerse = tl && tl.passes > 1 ? (tl.measures[occurrenceAt(tl, state.position)]?.pass ?? 0) + 1 : null

  return {
    ...state,
    lines,
    mix,
    timeline: built?.timeline ?? null,
    sounding,
    soundRange,
    play,
    pause,
    stop,
    seek,
    setTempo,
    setMetronome: (on) => setState((s) => ({ ...s, metronome: on })),
    setCountIn: (on) => setState((s) => ({ ...s, countIn: on })),
    setRepeats: (on) => setState((s) => ({ ...s, repeats: on })),
    setVerses: (on) => setState((s) => ({ ...s, verses: on })),
    setPedal: (on) => {
      setState((s) => ({ ...s, pedal: on }))
      writePlayerPrefs({ pedal: on })
    },
    setCursor: (on) => {
      setState((s) => ({ ...s, cursor: on }))
      writePlayerPrefs({ cursor: on })
    },
    clock,
    pedalUseful,
    chords: !!chordLine && (mix[lineKey(chordLine)]?.on ?? true),
    setChords: (on) => {
      if (chordLine) setLine(lineKey(chordLine), { on })
    },
    chordsUseful: !!chordLine,
    verseCount,
    verse: currentVerse,
    setLine,
    preview,
    tryInstrument,
    tryKit,
    demo,
    exportAudio,
    needSounds,
  }
}

/** Що програвач пам'ятає в браузері: на сайті й у програмі, для всіх нот. */
const PLAYER_PREFS = "nota:player:v1"
type PlayerPrefs = { pedal?: boolean; chords?: boolean; cursor?: boolean }

function readPlayerPrefs(): PlayerPrefs {
  try {
    const raw = window.localStorage.getItem(PLAYER_PREFS)
    const v = raw ? (JSON.parse(raw) as PlayerPrefs) : null
    return v && typeof v === "object" ? v : {}
  } catch {
    return {}
  }
}

function writePlayerPrefs(patch: PlayerPrefs) {
  try {
    window.localStorage.setItem(PLAYER_PREFS, JSON.stringify({ ...readPlayerPrefs(), ...patch }))
  } catch {
    /* не запам'ятаємо — у приватному вікні сховища може не бути */
  }
}

function hashBytes(b: Uint8Array): number {
  let h = 2166136261
  for (let i = 0; i < b.length; i += 7) h = Math.imul(h ^ b[i], 16777619)
  return h >>> 0
}
