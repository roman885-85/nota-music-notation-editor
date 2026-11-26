/**
 * Проба звуку поза програвачем: «послухати» інструмент, демонстрація кількох і ноти при
 * введенні. Окремо від useNotaPlayer, щоб той самий код можна було програти й офлайн
 * (перевірка — синтезатором spessasynth_core, без браузера).
 *
 * Навіщо стежити за кожною клавішею: SpessaSynth на кожен noteOn заводить новий екземпляр
 * ноти, а noteOff гасить їх по одному, від найстаршого. Проба грала ноти пробіжки, а потім
 * ті самі — в акорді (два noteOn), а гасила один раз — і після кожного «послухати» дві-три
 * ноти звучали без кінця (орган −30 dBFS через 8 с). Тепер клавіша, що вже звучить, спершу
 * гаситься й береться наново; кожна взята — гаситься; а наприкінці — ще й «усі ноти геть»
 * (CC 123) на каналах проби, а коли відзвучать хвости — «увесь звук геть» (CC 120).
 */

/** Що потрібно від синтезатора: те саме вміють WorkletSynthesizer (сайт) і SpessaSynthProcessor. */
export type PreviewSynth = {
  noteOn(channel: number, key: number, velocity: number): void
  noteOff(channel: number, key: number): void
  controllerChange(channel: number, controller: 64 | 120 | 123, value: number): void
}

/** Таймер (у браузері — setTimeout; офлайн — свій, за часом синтезу). */
export type PreviewClock = {
  set(fn: () => void, ms: number): unknown
  clear(id: unknown): void
}

/** Нота проби: з at мс, len мс завдовжки, на каналі ch. */
export type PreviewNote = { at: number; ch: number; key: number; vel: number; len: number }

/** Канал проби інструмента й нот при введенні (партій не зачіпає). */
export const TRY_CHANNEL = 15
/** Канали демонстрації: кожен інструмент — на своєму. */
export const DEMO_CHANNELS = [11, 12, 13, 14]

const ALL_NOTES_OFF = 123
const ALL_SOUND_OFF = 120
/** Педаль (CC 64): 0 — відпущена. */
const SUSTAIN = 64
/** Скільки після кінця проби чекати, поки відзвучать хвости, перш ніж глушити канал зовсім. */
const TAIL_MS = 1200

/**
 * Проба інструмента: три ноти вгору (чути атаку), з 560 мс — акорд, що тягнеться до 1,9 с.
 * Нота пробіжки, яку бере акорд, береться наново разом з акордом (PreviewPlayer гасить її
 * перед новим noteOn), а її власне «відпустити» тоді вже нічого не гасить.
 */
export function tryNotes(run: number[], chord: number[], ch = TRY_CHANNEL): PreviewNote[] {
  return [
    ...run.map((key, i) => ({ at: i * 150, ch, key, vel: 92, len: 820 })),
    ...chord.map((key) => ({ at: 560, ch, key, vel: 86, len: 1340 })),
  ]
}

/** Канал ударних (10-й, з нуля — 9). */
export const KIT_CHANNEL = 9

/**
 * Проба ударної установки: такт ритму (великий і малий барабани, хет закритий і відкритий) і перебивка — малий,
 * томи згори донизу, наприкінці тарілка з великим барабаном. Чути і барабани, і тарілки набору.
 */
export function kitNotes(ch = KIT_CHANNEL): PreviewNote[] {
  const eighth = 300
  const beat: [number, number, number][] = [
    [0, 36, 100], [0, 42, 82], [1, 42, 70], [2, 38, 104], [2, 42, 82], [3, 42, 70],
    [4, 36, 100], [4, 42, 82], [5, 36, 92], [5, 42, 70], [6, 38, 104], [6, 42, 82], [7, 46, 86],
  ]
  const fill = [38, 38, 50, 50, 47, 47, 43, 43]
  return [
    ...beat.map(([at, key, vel]) => ({ at: at * eighth, ch, key, vel, len: 120 })),
    ...fill.map((key, i) => ({ at: 8 * eighth + i * (eighth / 2), ch, key, vel: 92 + i, len: 120 })),
    { at: 12 * eighth, ch, key: 49, vel: 106, len: 1400 },
    { at: 12 * eighth, ch, key: 36, vel: 106, len: 200 },
  ]
}

/** Демонстрація: чотири акорди фрази, останній — довший; голос i — на каналі channels[i]. */
export function demoNotes(voices: { notes: number[] }[], channels = DEMO_CHANNELS): PreviewNote[] {
  const out: PreviewNote[] = []
  for (let step = 0; step < 4; step++)
    voices.forEach((v, i) => {
      const key = v.notes[step]
      if (key !== undefined) out.push({ at: step * 780, ch: channels[i], key, vel: 88, len: step === 3 ? 1500 : 760 })
    })
  return out
}

export class PreviewPlayer {
  /** Клавіші, що звучать від нас: канал·128 + клавіша → номер того, хто її взяв. */
  private held = new Map<number, number>()
  private serial = 0
  /** Таймери поточної проби (нова проба чи stop їх знімає). */
  private timers: unknown[] = []
  /** Канали поточної проби: наприкінці їх глушимо. */
  private channels = new Set<number>()

  constructor(
    private synth: PreviewSynth,
    private clock: PreviewClock = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) },
  ) {}

  /** Взяти клавішу: якщо вона вже звучить від нас — спершу погасити (без подвійного noteOn). */
  private on(ch: number, key: number, vel: number): number {
    const slot = ch * 128 + key
    if (this.held.has(slot)) this.synth.noteOff(ch, key)
    const id = ++this.serial
    this.held.set(slot, id)
    this.synth.noteOn(ch, key, vel)
    return id
  }

  /** Відпустити клавішу — лише якщо її досі тримає той самий, хто взяв (id). */
  private off(ch: number, key: number, id: number) {
    const slot = ch * 128 + key
    if (this.held.get(slot) !== id) return
    this.held.delete(slot)
    this.synth.noteOff(ch, key)
  }

  /** Погасити все, що ми тримаємо на цих каналах (усі — коли не сказано), і сказати синтезатору «усі ноти геть». */
  private release(channels?: Set<number>) {
    for (const slot of [...this.held.keys()]) {
      const ch = slot >> 7
      if (channels && !channels.has(ch)) continue
      this.held.delete(slot)
      this.synth.noteOff(ch, slot & 127)
    }
    for (const ch of channels ?? this.channels) this.synth.controllerChange(ch, ALL_NOTES_OFF, 0)
  }

  /**
   * Зупинити пробу, що грає: зняти її таймери, погасити кожну взяту клавішу й «усі ноти
   * геть» на її каналах (хвости відзвучать самі). Нова проба, гра й закриття редактора
   * починаються з цього.
   */
  stop() {
    for (const id of this.timers.splice(0)) this.clock.clear(id)
    this.release(new Set([...this.channels, ...[...this.held.keys()].map((slot) => slot >> 7)]))
    this.channels.clear()
  }

  /** Програти пробу (tryNotes, demoNotes): спершу зупинити попередню; наприкінці — тиша. */
  play(notes: PreviewNote[]) {
    this.stop()
    if (!notes.length) return
    const channels = new Set(notes.map((n) => n.ch))
    this.channels = channels
    for (const ch of channels) this.synth.controllerChange(ch, SUSTAIN, 0)
    const later = (ms: number, fn: () => void) => this.timers.push(this.clock.set(fn, ms))
    for (const n of notes) {
      later(n.at, () => {
        const id = this.on(n.ch, n.key, n.vel)
        later(n.len, () => this.off(n.ch, n.key, id))
      })
    }
    const end = Math.max(...notes.map((n) => n.at + n.len))
    later(end, () => this.release(channels))
    // Хвости відзвучали — глушимо канал зовсім (крім того, де вже звучить нова нота введення).
    later(end + TAIL_MS, () => {
      for (const ch of channels) if (![...this.held.keys()].some((slot) => slot >> 7 === ch)) this.synth.controllerChange(ch, ALL_SOUND_OFF, 0)
      if (this.channels === channels) this.channels = new Set()
      this.timers = []
    })
  }

  /** Коротка нота (при введенні): поверх проби, не зупиняючи її; len мс. */
  note(ch: number, key: number, vel: number, len: number) {
    // Педаль на каналі проби (могла лишитись від спільного з пісенником програвача) тримала б
    // ноту без кінця — «усі ноти геть» її не гасить, поки педаль натиснута.
    this.synth.controllerChange(ch, SUSTAIN, 0)
    const id = this.on(ch, key, vel)
    this.clock.set(() => this.off(ch, key, id), len)
  }
}
