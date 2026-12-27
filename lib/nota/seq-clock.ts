/**
 * Годинник гри: котра мить п'єси звучить (власник 27.12: «полоска текущего положения нот … не соответствует текущей
 * игре»).
 *
 * Синтезатор грає у звуковому потоці й щосекунди каже сторінці свій час («sync»), а після перемотування — нове місце
 * («timeChange»). spessasynth_lib ставить за ними годинник сторінки так, ніби це сказано щойно. Та сторінка буває
 * зайнята, і повідомлення чекає в черзі: на партитурі з 34 партій — від 0,3 до 2,8 с, тож рівно на стільки годинник і
 * відскакував назад, раз на секунду. У кожному повідомленні є мить, коли його сказано (currentTime — годинник звуку), —
 * від неї й рахуємо: хід п'єси відносно годинника звуку сталий до 0,1 мс.
 *
 * І навпаки: перемотали, пустили, спинили, змінили темп — годинник сторінки знає це одразу, не чекаючи відповіді, а
 * сказане до того пропускає (воно про те, що було).
 *
 * Чути — ще пізніше: звук проходить буфер і пристрій (навушники Bluetooth — до 0,2 с). Котру мить годинника звуку
 * динаміки грають зараз, браузер каже сам (getOutputTimestamp).
 */
import type { Sequencer, WorkletSynthesizer } from "spessasynth_lib"

/** Повідомлення звукового потоку сторінці. */
type Said = { type: string; currentTime?: number; data?: { type?: string; data?: unknown } }
/** Чим бібліотека рахує час (у її описі типів приховане): початок відліку на годиннику звуку й місце на паузі. */
type Inner = { absoluteStartTime: number; pausedTime?: number }
type State = {
  /** Коли сторінка востаннє щось змінила (годинник звуку): сказане синтезатором раніше — про те, що було до цього. */
  since: number
  /** Місце, звідки пішла гра (до нього звук ще в дорозі до динаміків). */
  from: number
  /** Скільки наших «Пауз» ще не відгукнулось: на кожну синтезатор відповідає луною. */
  echoes: number
}

/** Менша розбіжність — не помилка, а крок самого годинника: не смикаємо. */
const SAME = 0.004

const states = new WeakMap<Sequencer, State>()

/** Поставити чесний годинник. Викликати раз, одразу після створення секвенсора. */
export function honestClock(ctx: Pick<BaseAudioContext, "currentTime">, synth: WorkletSynthesizer, seq: Sequencer): void {
  const st: State = { since: 0, from: 0, echoes: 0 }
  states.set(seq, st)
  const inner = seq as unknown as Inner
  const { play, pause } = seq
  seq.play = () => {
    // Гра вже йде — бібліотека від другого «Грати» ставила годинник на початок.
    const start = seq.paused ? null : inner.absoluteStartTime
    if (start === null) {
      st.since = ctx.currentTime
      st.from = seq.currentTime
    }
    play.call(seq)
    if (start !== null) inner.absoluteStartTime = start
  }
  seq.pause = () => {
    if (!seq.paused) {
      st.since = ctx.currentTime
      st.echoes++
    }
    pause.call(seq)
  }
  wrap(seq, "currentTime", (time) => {
    st.since = ctx.currentTime
    if (seq.paused) inner.pausedTime = time
    else {
      st.from = time
      inner.absoluteStartTime = ctx.currentTime - time / seq.playbackRate
    }
  })
  wrap(seq, "playbackRate", () => {
    st.since = ctx.currentTime
  })

  const port = synth as unknown as { handleMessage: (m: Said) => void }
  const handle = port.handleMessage.bind(synth)
  port.handleMessage = (m) => {
    const e = m.type === "sequencerReturn" ? m.data : undefined
    const said = m.currentTime
    if (!e || said === undefined) return handle(m)
    if (e.type === "sync") {
      if (said < st.since) return
      st.echoes = 0
      // Стоїть — місце каже синтезатор, поправки на чекання немає.
      if (seq.paused) return handle(m)
      const start = said - (e.data as number) / seq.playbackRate
      if (Math.abs(start - inner.absoluteStartTime) > SAME) inner.absoluteStartTime = start
      return
    }
    if (e.type === "timeChange") {
      const { absoluteStartTime, pausedTime } = inner
      handle(m)
      if (said < st.since) {
        // Відповідь на давніше перемотування: відтоді сторінка вже поставила інше місце чи пустила гру — воно й лишається.
        inner.absoluteStartTime = absoluteStartTime
        inner.pausedTime = pausedTime
      } else if (!seq.paused) {
        const { newTime } = e.data as { newTime: number }
        st.from = newTime
        inner.absoluteStartTime = said - newTime / seq.playbackRate
      }
      return
    }
    if (e.type === "pause" && st.echoes && !(e.data as { isFinished?: boolean } | undefined)?.isFinished) {
      st.echoes--
      // Луна нашої «Паузи», що прийшла вже після «Грати»: гра йде — сторінка не має вважати, що стоїть.
      if (!seq.paused) return
    }
    handle(m)
  }
}

/** Свій обробник на зміну властивості секвенсора — разом із бібліотечним. */
function wrap(seq: Sequencer, key: "currentTime" | "playbackRate", after: (value: number) => void): void {
  const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(seq) as object, key)
  if (!own?.get || !own.set) return
  Object.defineProperty(seq, key, {
    configurable: true,
    get: () => own.get!.call(seq) as number,
    set: (value: number) => {
      own.set!.call(seq, value)
      after(value)
    },
  })
}

/** Котру мить годинника звуку зараз чути з динаміків. */
function heardContext(ctx: AudioContext): number {
  const now = ctx.currentTime
  const ts = ctx.getOutputTimestamp?.()
  if (ts?.performanceTime && ts.contextTime !== undefined) {
    const at = ts.contextTime + (performance.now() - ts.performanceTime) / 1000
    // Звук спинився (сон комп'ютера, інші навушники) — позначка стоїть, а годинник сторінки йде: тоді не за нею.
    if (at > now - 4 && at < now + 0.25) return Math.min(at, now)
  }
  return now - Math.min(0.5, (ctx.outputLatency || 0) + (ctx.baseLatency || 0))
}

/**
 * Годинник гри зараз: t — час п'єси, який чути (перші миті після «Грати» — ще до місця старту from: звук у дорозі),
 * rate — скільки секунд п'єси минає за секунду (0 — стоїть).
 */
export type PlayClock = { t: number; from: number; rate: number }

export function playClock(ctx: AudioContext, seq: Sequencer): PlayClock {
  if (seq.paused) {
    const t = seq.currentTime
    return { t, from: t, rate: 0 }
  }
  const rate = seq.playbackRate
  return { t: (heardContext(ctx) - (seq as unknown as Inner).absoluteStartTime) * rate, from: states.get(seq)?.from ?? 0, rate }
}
