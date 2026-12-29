"use client"

import type { BasicMIDI, MIDIMessage } from "spessasynth_core"
import type { Sequencer, WorkletSynthesizer } from "spessasynth_lib"
import { CHOIR_SECTIONS, CHOIR_SECTION_SOUNDS, DRUM_BANK, NOTA_OVERLAYS, bankOfProgram, baseProgram, kitOverlayProgram, selectProgram } from "@/lib/nota/instruments"
import { isMechanics } from "@/lib/nota/key-mechanics"
import { notesInTracks, presetKey, type SoundNotes } from "@/lib/nota/bank-part"
import { LIVE_PROCESSOR, isNotesVariant } from "@/lib/nota/live/packs"
import { MAIN, SoundBanks, type BankFile, type LoadOptions } from "@/lib/nota/sound-banks"
import { honestClock } from "@/lib/nota/seq-clock"

/**
 * Синтезатор пісенника: SpessaSynth + звуковий банк, один на сторінку.
 *
 * Звуковий банк — десять мегабайтів, і розпаковується він у пам'ять телефона,
 * тож двигун створюється раз і живе, поки відкритий сайт: перехід до наступної
 * пісні не завантажує й не розпаковує його заново. Що звучить — див.
 * tools/soundfont/README.md.
 */

export const DEFAULT_SOUNDFONT = "/uploads/soundfonts/hymns-sgp-gu-v1.sf3"
export const FALLBACK_SOUNDFONT = "/uploads/soundfonts/hymns-gu-v1.sf2"
const PROCESSOR = "/spessasynth/spessasynth_processor-4.3.14.min.js"

/** Канал доріжки мелодії в усіх 916 караоке-MIDI збірника; 0 — акомпанемент (рояль). */
export const MELODY_CHANNEL = 1
export const ACCOMPANIMENT_CHANNEL = 0

/**
 * Звучання на вибір слухача — однакові пісні різними банками (tools/soundfont/README.md). З кожного качаються лише записи
 * нот самої пісні (songNotes, loadSounds) — 1–2 МБ, для великого твору 3–10, — тож розміру банку в описі немає.
 */
export const SOUNDS = [
  {
    id: "sgp",
    label: "Концертний рояль",
    hint: "Salamander Grand + GeneralUser GS",
    url: DEFAULT_SOUNDFONT,
    credit: "рояль Salamander Grand Piano (Alexander Holm, CC BY 3.0), інструменти GeneralUser GS (S. Christian Collins)",
  },
  {
    id: "msg",
    label: "MuseScore General",
    hint: "м'якший рояль Steinway",
    url: "/uploads/soundfonts/hymns-msg-v1.sf3",
    credit: "MuseScore General (S. Christian Collins, MIT)",
  },
  {
    id: "gm",
    label: "Повний набір інструментів",
    hint: "усі інструменти General MIDI; рояль, орган, струнні й духові — записи справжніх",
    url: "/soundfonts/nota-gm-v1.sf3",
    credit: "GeneralUser GS 2.0.3 (S. Christian Collins, GeneralUser GS License v2.0), живі інструменти — Versilian Studios (VSCO 2, VCSL; CC0), University of Iowa MIS, TinySOL (Ircam; CC BY 4.0), Salamander Grand Piano (Alexander Holm; CC BY 3.0)",
  },
  {
    id: "gu",
    label: "Легкий",
    hint: "GeneralUser GS — для повільного інтернету",
    url: "/uploads/soundfonts/hymns-gu-v1.sf3",
    credit: "GeneralUser GS (S. Christian Collins)",
  },
] as const

/** Програми, які є в банках пісенника (усі звучання, крім повного набору). */
const SONGBOOK_PROGRAMS: ReadonlySet<number> = new Set([0, 19, 21, 40, 48, 50, 52, 57, 71, 73, 82, 85])

/**
 * Чим грати супровід і мелодію (−1 — як у файлі пісні). Раніше тут було три й вісім інструментів —
 * при тому, що на сайті вже є записи справжніх гітар, басів, струнних і
 * духових. Тепер список той самий, що й у нотному редакторі: усе, що
 * звучить живим записом (позначка «♪» ставиться в самому списку).
 *
 * Ударних тут немає й не буде: у мінусах пісенника лише дві доріжки —
 * супровід і мелодія, окремої партії барабанів у них не записано.
 *
 * Кожен інструмент зі списків мусить мати свої записи: у банках пісенника лише 12 програм
 * (0, 19, 21, 40, 48, 50, 52, 57, 71, 73, 82, 85), решту дають NOTA_OVERLAYS і SONGBOOK_FILL.
 * Перевірка — tools/soundfont/songbook_check.mjs.
 */
export const ACCOMPANIMENT_INSTRUMENTS = [
  { program: -1, label: "Рояль (як у файлі)" },
  { program: 0, label: "Рояль" },
  { program: 1000, label: "Рояль — загальний банк (попередній)" },
  { program: 19, label: "Орган (церковний)" },
  { program: 1019, label: "Орган — перший запис (VCSL)" },
  { program: 20, label: "Фісгармонія" },
  { program: 21, label: "Акордеон" },
  { program: 48, label: "Струнний оркестр" },
  { program: 49, label: "Струнні повільні" },
  { program: 46, label: "Арфа" },
  { program: 24, label: "Гітара (нейлон)" },
  { program: 25, label: "Гітара (метал)" },
  { program: 27, label: "Електрогітара (чиста)" },
  { program: 32, label: "Контрабас (щипком)" },
  { program: 33, label: "Бас-гітара (пальцями)" },
  { program: 34, label: "Бас-гітара (медіатором)" },
] as const

/**
 * Чим грати мелодію, поки слухач не обрав сам: флейта (обрав власник 29.09 з п'яти демо — «як у
 * файлі», флейта, скрипка, кларнет, хор). «Як у файлі» в 281 пісні — синтезаторна каліопа, в
 * інших — тромбон, акордеон, кларнет чи орган, як вибрав автор караоке (журнал, п. 57).
 */
export const DEFAULT_MELODY_PROGRAM = 73

export const MELODY_INSTRUMENTS = [
  { program: -1, label: "Як у файлі" },
  { program: 52, label: "Хор «а-а»" },
  { program: 1052, label: "Хор «а-а» — загальний банк (попередній)" },
  // Без варіантів «окремі ноти»: живої гри тут немає, окремими нотами грає сам інструмент.
  ...(CHOIR_SECTIONS ? CHOIR_SECTION_SOUNDS.filter(({ program }) => !isNotesVariant(program)).map(({ program, label }) => ({ program, label })) : []),
  { program: 40, label: "Скрипка" },
  { program: 41, label: "Альт" },
  { program: 42, label: "Віолончель" },
  { program: 43, label: "Контрабас (смичок)" },
  { program: 45, label: "Піцикато" },
  { program: 46, label: "Арфа" },
  { program: 73, label: "Флейта" },
  { program: 68, label: "Гобой" },
  { program: 71, label: "Кларнет" },
  { program: 70, label: "Фагот" },
  { program: 56, label: "Труба" },
  { program: 57, label: "Тромбон" },
  { program: 58, label: "Туба" },
  { program: 60, label: "Валторна" },
  { program: 19, label: "Орган (церковний)" },
  { program: 1019, label: "Орган — перший запис (VCSL)" },
  { program: 21, label: "Акордеон" },
  { program: 24, label: "Гітара (нейлон)" },
  { program: 14, label: "Дзвони" },
  { program: 9, label: "Дзвіночки" },
] as const

export type Syllable = { time: number; text: string }
export type LyricLine = { start: number; syllables: Syllable[] }

export type Engine = {
  ctx: AudioContext
  synth: WorkletSynthesizer
  seq: Sequencer
  /** Що зараз у синтезаторі: основний банк і банки справжніх інструментів (lib/nota/sound-banks.ts). */
  sounds: SoundBanks
  /** Який основний банк зараз у синтезаторі (адреса; "" — ще ніякого). На сайті в ньому буває не все — див. loadSounds. */
  readonly bank: string
  /** Гучність «сухого» звуку й відлуння залу (див. makeHall). */
  dry?: GainNode
  wet?: GainNode
  /** Завантажити відгук справжньої церкви, якщо його ще немає (makeHall). */
  church?: () => void
  /** Присутність: «дзвін» EQ на весь звук перед залом (setPresence). */
  presence?: BiquadFilterNode
  /**
   * Скільки разів змінювалось звучання: додано чи замінено банк, змінено порядок банків (songReady).
   * Секвенсор розбирає ноти й розпаковує записи всього, що в них прозвучить, лише коли пісню
   * завантажують. Після зміни звучання ті самі ноти можуть грати вже інші записи — ще не розпаковані;
   * тоді їх розпаковував сам звуковий потік посеред гри, і на перших гучних акордах звук провалювався
   * на 0,1–0,2 с (власник 12.12: «задержка и резкое переключение звука» на фінальних акордах).
   */
  soundGen?: number
  /** Що зараз у секвенсорі: ключ того, хто завантажив пісню, і soundGen на мить завантаження. */
  song?: { key: string; gen: number }
  /** Завантажено модуль звукового потоку живих нот (wantLive): програвач нот може грати ними (lib/nota/live). */
  liveModule?: boolean
}

/**
 * Живі ноти (lib/nota/live): їхній звуковий модуль має завантажитись перед модулем синтезатора, тож сторінка каже про
 * це до першого звуку. Не сказано (пісенник) — двигун створюється, як раніше.
 */
let liveWanted = false
export function wantLive() {
  liveWanted = true
}

/** Звучання змінилось (банк, порядок банків): розпаковане раніше могло стати не тим, що звучатиме. */
function soundChanged(eng: Engine) {
  eng.soundGen = (eng.soundGen ?? 0) + 1
}

/**
 * Чи в секвенсорі саме пісня `key` і чи все, що в ній прозвучить, розпаковано під теперішнє
 * звучання. Ні — пісню треба завантажити наново (markSong): двигун спільний на сторінку
 * (програвач нот, мінус пісенника, проба інструментів), тож інший міг замінити пісню чи банк.
 * Повторне завантаження вже розпакованого коштує ~20 мс.
 */
export function songReady(eng: Engine, key: string): boolean {
  return eng.song?.key === key && eng.song.gen === (eng.soundGen ?? 0)
}

/**
 * Завантажити в секвенсор пісню `key`: секвенсор розбирає її й розпаковує записи кожної ноти
 * (усі пари «клавіша — сила» кожного інструмента) ДО гри, а не під час неї.
 * Звучання має бути вже готовим: банки додано, інструменти записано в самі ноти (зміна програми).
 */
export async function markSong(eng: Engine, key: string, load: () => void): Promise<void> {
  const gen = eng.soundGen ?? 0
  const id = `song-load-${++loadSerial}`
  const loaded = new Promise<void>((resolve) =>
    eng.seq.eventHandler.addEvent("songChange", id, () => {
      eng.seq.eventHandler.removeEvent("songChange", id)
      resolve()
    }),
  )
  // Поки вантажиться — ключа немає: недовантажена пісня не вважається готовою.
  eng.song = undefined
  load()
  await loaded
  eng.song = { key, gen }
}

let engine: Promise<Engine> | null = null

/**
 * Зал: відлуння робиться на місці, без зайвих файлів. Відгук — шум, що
 * згасає (ближче до церковної зали, ніж до кімнати): невелика затримка
 * перед відлунням, м'які верхи, час згасання близько двох секунд.
 */
function makeHall(ctx: AudioContext): { dry: GainNode; wet: GainNode; church: () => void } {
  const dry = ctx.createGain()
  dry.gain.value = 1
  dry.connect(ctx.destination)

  const wet = ctx.createGain()
  wet.gain.value = HALL_AMOUNT
  const pre = ctx.createDelay(0.2)
  pre.delayTime.value = 0.022
  const soft = ctx.createBiquadFilter()
  soft.type = "lowpass"
  soft.frequency.value = 5200
  // Відлуння без низького гулу: у залі низи бубонять, і хор із органом звучали «зловісно»
  // (власник, 29.09) — нижче HALL_LOW_CUT Гц у відлуння не йде.
  const lowCut = ctx.createBiquadFilter()
  lowCut.type = "highpass"
  lowCut.frequency.value = HALL_LOW_CUT
  lowCut.Q.value = Math.SQRT1_2
  const conv = ctx.createConvolver()
  conv.buffer = hallImpulse(ctx, 2.3)
  const out = ctx.createGain()
  out.gain.value = 1
  wet.connect(lowCut).connect(pre).connect(soft).connect(conv).connect(out).connect(ctx.destination)
  // Щойно прийде виміряний відгук справжньої церкви — звучить він (у ньому вже є і
  // затримка перших відбиттів, і природні верхи), а згенерований шум лишається запасом.
  // Не прийшов (обірвався зв'язок, у програмі ще не завантажено основного набору) — ще раз із наступними звуками.
  let asked = false
  const church = () => {
    if (asked) return
    asked = true
    void fetch(CHURCH_IR)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(String(res.status)))))
      .then((data) => ctx.decodeAudioData(data))
      .then((ir) => {
        conv.buffer = ir
        pre.delayTime.value = 0
        soft.frequency.value = 20000
      })
      .catch(() => {
        asked = false
      })
  }
  church()
  return { dry, wet, church }
}

/**
 * Виміряний відгук церкви (tools/soundfont/README.md, «Простір»): HybridReverb2,
 * Ruhr-Universität Bochum, CC BY-SA 4.0; хвіст укорочено до ~2,3 с.
 * v2 (29.09, обрав власник — демо хору «4б» і органа «3»): канали хвоста незалежні вище 300 Гц
 * (tools/soundfont/ir_decorrelate.py) — у v1 канали були схожі на 0,84, відлуння звучало
 * майже з однієї точки; у записах живих хорів у храмах — 0,2–0,6 (docs/nota/ХОР.md).
 */
export const CHURCH_IR = "/soundfonts/nota-church-ir-v2.wav"

/**
 * Скільки залу чути за замовчуванням (0 — сухо, 1 — «в соборі»). 0,42 (було 0,28) — обрав
 * власник: хор і орган у залі, як у записах живих (відбитого звуку на 11 дБ менше за прямий — мало).
 */
export const HALL_AMOUNT = 0.42

/** Нижче цієї частоти звук у відлуння не йде (Гц). */
export const HALL_LOW_CUT = 180

/**
 * Годиться і для звичайного контексту (гра), і для офлайнового (прорахунок
 * нот у файл, lib/nota/audio-export.ts) — зал має звучати однаково.
 */
export function hallImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * seconds)
  const buf = ctx.createBuffer(2, n, ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c)
    let last = 0
    for (let i = 0; i < n; i++) {
      const t = i / n
      // Згасання; початок трохи щільніший — це ранні відбиття від стін.
      const decay = Math.pow(1 - t, 2.6) * (1 + 0.5 * Math.exp(-t * 60))
      // Шум із приглушеними верхами — інакше відлуння шипить.
      const white = Math.random() * 2 - 1
      last = last * 0.72 + white * 0.28
      d[i] = last * decay
    }
  }
  return buf
}

/** Скільки чути залу: 0 — сухо, 1 — дуже гучне відлуння. */
export function setHall(eng: Engine, amount: number) {
  if (eng.wet) eng.wet.gain.value = Math.max(0, Math.min(1, amount))
}

/** Присутність: середина «дзвону» EQ (Гц) і його ширина (Q). Скільки дБ — за складом (lib/nota/mix.ts). */
export const PRESENCE_HZ = 3000
export const PRESENCE_Q = 0.7

/** «Дзвін» присутності на db дБ — однаковий у грі й у файлі (lib/nota/audio-export.ts). */
export function makePresence(ctx: BaseAudioContext, db: number): BiquadFilterNode {
  const f = ctx.createBiquadFilter()
  f.type = "peaking"
  f.frequency.value = PRESENCE_HZ
  f.Q.value = PRESENCE_Q
  f.gain.value = db
  return f
}

/** Скільки присутності, дБ (0 — як записано). */
export function setPresence(eng: Engine, db: number) {
  if (eng.presence) eng.presence.gain.value = Math.max(-12, Math.min(12, db))
}

/** Звук сторінки — один на всі програвачі; створює й вмикає його дотик (wakeSound). */
let sound: AudioContext | null = null

/**
 * Увімкнути звук — одразу в обробнику натискання, до першого await. iPhone дозволяє звук лише з дотику, і дозвіл не
 * чекає, поки щось завантажиться: звук, створений після модуля синтезатора, лишався вимкненим, а програвач нот —
 * назавжди на «Готуємо…» (знайдено 28.12 у WebKit із правилом iPhone; desktop/scripts/viewer-check.mjs). Так само після
 * дзвінка чи іншої програми, що забрала звук (стан «interrupted»): наступне натискання вмикає його знову.
 */
export function wakeSound(): AudioContext {
  if (!sound || sound.state === "closed") {
    // Safari 16.4+: грати й тоді, коли на iPhone ввімкнено беззвучний режим.
    const nav = navigator as Navigator & { audioSession?: { type: string } }
    if (nav.audioSession) nav.audioSession.type = "playback"
    sound = new AudioContext({ latencyHint: "playback" })
  }
  if (sound.state !== "running") sound.resume().catch(() => {})
  return sound
}

/** Скільки чекати, поки звук увімкнеться, мс (звичайно — соті частки секунди). */
const SOUND_WAIT = 5000

/** Дочекатися, поки звук справді увімкнеться. Браузер не вмикає — сказати про це, а не висіти на «Готуємо…». */
export async function soundOn(): Promise<void> {
  const ctx = wakeSound()
  if (ctx.state === "running") return
  await new Promise<void>((resolve, reject) => {
    const over = (done: () => void) => {
      clearTimeout(timer)
      ctx.removeEventListener("statechange", look)
      done()
    }
    const look = () => {
      if (ctx.state === "running") over(resolve)
    }
    const timer = setTimeout(() => over(() => reject(new Error("браузер його не ввімкнув — натисніть «Грати» ще раз"))), SOUND_WAIT)
    ctx.addEventListener("statechange", look)
  })
}

/** Скільки кадрів чекати на звук, який забрала система, перш ніж стати на паузу (~1,5 с). */
const LOST_FRAMES = 90

/**
 * Раз на кадр під час гри: чи звук іще йде. Забрала система (дзвінок, інша програма, телефон заснув) — час стоїть: просимо
 * його назад, і музика йде далі звідти ж. true — не віддає: пора на чесну паузу, щоб кнопка казала «Грати», а не «Пауза»
 * посеред тиші. lost — лічильник програвача: скільки кадрів поспіль звуку немає.
 */
export function soundGone(lost: { current: number }): boolean {
  if (!sound || sound.state === "running") {
    lost.current = 0
    return false
  }
  if (++lost.current === 1) wakeSound()
  if (lost.current <= LOST_FRAMES) return false
  lost.current = 0
  return true
}

/**
 * Двигун. Викликати просто з натискання кнопки, до першого await: звук вмикає дотик (wakeSound).
 * Банк — окремо, loadBank: слухач може перемикати звучання, не створюючи двигун заново.
 */
export function getEngine(): Promise<Engine> {
  const ctx = wakeSound()
  if (engine) return engine
  engine = (async () => {
    const { WorkletSynthesizer, Sequencer } = await import("spessasynth_lib")
    // Модуль живих нот — першим: він запам'ятовує синтезатор, щойно той з'являється (public/live/…processor…js).
    // Не завантажився — не біда: ті партії гратимуть банки.
    let liveModule = false
    if (liveWanted) {
      try {
        await ctx.audioWorklet.addModule(LIVE_PROCESSOR)
        liveModule = true
      } catch {
        liveModule = false
      }
    }
    await ctx.audioWorklet.addModule(PROCESSOR)
    const synth = new WorkletSynthesizer(ctx)
    // Запис інструмента сам по собі «сухий» — у житті звук завжди чути разом
    // із залом. Без цього навіть справжні записи звучать штучно, як із
    // синтезатора. Тому звук іде двома шляхами: прямий і через відлуння залу.
    const { dry, wet, church } = makeHall(ctx)
    // Присутність (setPresence): 0 дБ — звук як записано.
    const presence = makePresence(ctx, 0)
    synth.connect(presence)
    presence.connect(dry)
    presence.connect(wet)
    // Відлуння дає зала вище — вбудоване штучне відлуння синтезатора не накладаємо зверху.
    synth.setSystemParameter("reverbGain", 0)
    const seq = new Sequencer(synth, { skipToFirstNoteOn: false })
    seq.loopCount = 0
    honestClock(ctx, synth, seq)
    const sounds = new SoundBanks((bytes, id, bank) => putBank(eng, bytes, id, bank))
    const eng: Engine = {
      ctx, synth, seq, sounds, dry, wet, church, presence, liveModule,
      get bank() {
        return sounds.main
      },
    }
    return eng
  })()
  engine.catch(() => {
    engine = null
    // Не завантажилось — наступна спроба з чистого звуку: модуль синтезатора на старому міг стати наполовину.
    if (sound === ctx) sound = null
    ctx.close().catch(() => {})
  })
  return engine
}

/**
 * Додати банк у синтезатор — строго по одному. spessasynth_lib чекає лише одну відповідь
 * на «додати банк»: два одночасні додавання (основний банк і живі інструменти, кілька живих
 * разом) губили відповідь першого, і програвач назавжди лишався на «Готуємо…».
 */
const bankQueue = new WeakMap<Engine, Promise<unknown>>()

export function addSoundBank(eng: Engine, buffer: ArrayBuffer, id: string, bankOffset?: number): Promise<void> {
  const job = (bankQueue.get(eng) ?? Promise.resolve())
    .catch(() => {})
    .then(() => (bankOffset ? eng.synth.soundBankManager.addSoundBank(buffer, id, bankOffset) : eng.synth.soundBankManager.addSoundBank(buffer, id)))
    .then(() => soundChanged(eng))
  bankQueue.set(eng, job)
  return job
}

/**
 * Інструменти зі списків пісенника, яких немає ні в банках пісенника, ні серед живих записів
 * (NOTA_OVERLAYS). Синтезатор, не знайшовши програму, бере першу в банку — тож фісгармонія
 * грала роялем. Справжнього запису фісгармонії серед вільних (VSCO, VCSL, FreePats, Discord GM)
 * немає, тому звучить найближче, що є: «Reed Organ» із банку нот nota-gm-v1 (GeneralUser GS;
 * язичковий звук із записів акордеона) — те саме, що грає фісгармонія в нотах. 90 КБ.
 */
export const SONGBOOK_FILL: { program: number; url: string }[] = [
  { program: 20, url: "/soundfonts/nota-reed-organ-v1.sf3" },
]

/** Що догружати до банку `bank`, крім живих записів. У банку нот (nota-gm) є всі 128 програм. */
export function fillFor(bank: string): { program: number; url: string }[] {
  return bank === SOUNDS[2].url ? [] : SONGBOOK_FILL
}

/** Додати банк: записи справжніх інструментів — першими, основний банк — для решти інструментів. */
async function putBank(eng: Engine, bytes: ArrayBuffer, id: string, bank: number): Promise<void> {
  // Качаємо разом, а в синтезатор додаємо по одному (addSoundBank).
  await addSoundBank(eng, bytes, id, bank)
  const manager = eng.synth.soundBankManager
  const rest = manager.priorityOrder.filter((x) => x !== id)
  manager.priorityOrder = id === MAIN ? [...rest, id] : [id, ...rest]
  soundChanged(eng)
  await eng.synth.isReady
}

/** Файли записів справжніх інструментів для програм (NOTA_OVERLAYS). */
function filesFor(programs: Iterable<number>, extra: readonly { program: number; url: string }[] = []): BankFile[] {
  const wanted = new Set(programs)
  // Запис справжнього інструмента (NOTA_OVERLAYS) має перевагу над «латкою» основного банку (extra): фісгармонія
  // з 04.10 — запис справжньої (nota-harmonium-v1), а не «Reed Organ» загального банку.
  const fills = extra.filter((e) => !NOTA_OVERLAYS.some((o) => o.program === e.program))
  return ([...NOTA_OVERLAYS, ...fills] as (BankFile & { program: number })[]).filter((o) => wanted.has(o.program)).map((o) => (isMechanics(o.program) ? { ...o, optional: true } : o))
}

/**
 * Усе звучання цих нот: записи справжніх інструментів (programs — номери NOTA_OVERLAYS) і основний банк — перший із
 * mains, який є. На сайті качаються лише записи нот notes (lib/nota/bank-part.ts) — кілька мегабайтів замість сотні;
 * програма на комп'ютері читає банки з диска цілими. extra — банки для програм, яких бракує в основному (fillFor).
 */
export async function loadSounds(
  eng: Engine,
  mains: readonly string[],
  programs: Iterable<number>,
  notes: () => SoundNotes,
  { extra = [], ...how }: LoadOptions & { extra?: readonly { program: number; url: string }[] } = {},
): Promise<void> {
  eng.church?.()
  await eng.sounds.load(mains, filesFor(programs, extra), notes, how)
}

/**
 * Чи інструмент уже грає записами свого банку. false — банк ще в дорозі: каналові краще лишити попередній інструмент,
 * ніж на мить дати схожий з основного банку.
 */
export function soundReady(eng: Engine, program: number, notes: () => SoundNotes): boolean {
  const files = filesFor([program])
  return files.length ? files.every((f) => eng.sounds.ready(f, notes)) : eng.sounds.mainReady(presetKey(bankOfProgram(program), baseProgram(program), bankOfProgram(program) === DRUM_BANK))
}

/** Чи записи цієї програми справді вже в синтезаторі (файла немає чи не завантажився — ні): механіка клавішних. */
export function soundLoaded(eng: Engine, program: number, notes: () => SoundNotes): boolean {
  const files = filesFor([program])
  return files.length > 0 && files.every((f) => eng.sounds.loaded(f, notes))
}

const midiCache = new Map<string, ArrayBuffer>()

async function fetchMidi(url: string): Promise<ArrayBuffer> {
  const cached = midiCache.get(url)
  if (cached) return cached
  const res = await fetch(url)
  if (!res.ok) throw new Error(`файл мінусу недоступний (${res.status})`)
  const buf = await res.arrayBuffer()
  midiCache.set(url, buf)
  return buf
}

/**
 * Завантажує пісню в секвенсор (за потреби — у іншій тональності) і дає слова
 * з часом кожного складу. Транспонування — зміною самих нот у файлі, а не
 * зсувом синтезатора: інакше семпли розпаковувались би вже під час гри.
 */
/** Номер завантаження пісні — для окремого слухача «пісню завантажено». */
let loadSerial = 0

export async function loadSong(
  eng: Engine,
  url: string,
  transpose: number,
  /** Додатковий зсув по каналах, півтони: {0: -12} — супровід на октаву нижче. */
  channelShift: Record<number, number> = {},
  /** Канали, що мають грати лише нижній голос (бас: контрабас, бас-гітара, туба). */
  lowestOnly: number[] = [],
  /**
   * Перед завантаженням у секвенсор: догрузити записи інструментів (за інструментами самого файлу) і
   * сказати, яким інструментом звучатиме кожен канал (вибір людини). Ці інструменти вписуються в самі
   * ноти — і секвенсор розпаковує ДО гри записи саме того, що гратиме, а не того, що стояло у файлі.
   */
  prepare?: (filePrograms: Map<number, number>) => Promise<Map<number, number> | void>,
  /** Ключ пісні для songReady. */
  key = url,
): Promise<{ lines: LyricLine[]; duration: number; programs: Map<number, number> }> {
  const { BasicMIDI, MIDIMessage } = await import("spessasynth_core")
  const buf = await fetchMidi(url)
  const midi = BasicMIDI.fromArrayBuffer(buf.slice(0), url.split("/").pop() || "song.kar")

  // Слова караоке — текстові події (0x01) у кодуванні CP1251; «/» — новий рядок,
  // «\» — нова строфа, «@…» — службові (назва, мова). Сам SpessaSynth їх не
  // бачить: у цих файлах немає заголовка «@KMIDI KARAOKE FILE».
  const dec = new TextDecoder("windows-1251")
  const syllables: Syllable[] = []
  // Інструмент кожного каналу за файлом — щоб «як у файлі» повертало саме його.
  const programs = filePrograms(midi)
  for (const track of midi.tracks) {
    for (const event of track.events) {
      if (event.statusByte !== 0x01) continue
      // Після складу в цих файлах лежить сміття з буфера програми, що їх робила:
      // «/Вот \0\0\0\x16\0\0\0\x01/С в». Склад — лише до першого нульового байта;
      // без цього в караоке змішувались уривки інших складів («Вот /С внадостстал»).
      const end = event.data.indexOf(0)
      const text = dec.decode(end >= 0 ? event.data.subarray(0, end) : event.data)
      if (!text || text.startsWith("@") || /KarMaker/i.test(text)) continue
      syllables.push({ time: midi.midiTicksToSeconds(event.ticks), text })
    }
  }
  syllables.sort((a, b) => a.time - b.time)
  // Слова розкладено по всій пісні. Кілька текстів на самому початку — то нотатки програми, що робила файл («note track»,
  // «%staves (S1V1 S1V2)», «Music source: …» в abc2midi): не показуємо їх, ніби це слова.
  if (new Set(syllables.map((s) => Math.round(s.time * 10))).size < 4) syllables.length = 0
  const lines: LyricLine[] = []
  for (const s of syllables) {
    const breaks = /^[\\/]/.test(s.text)
    // «шайv», «во z», «ли &» були тим самим сміттям після нульового байта — тепер
    // його відрізано вище; тут лишається прибрати службові знаки.
    const clean = s.text
      .replace(/^[\\/]+/, "")
      .replace(/[^\p{L}\p{N}\p{P}\p{Zs}]/gu, "")
    if (breaks || !lines.length) lines.push({ start: s.time, syllables: [] })
    if (clean) lines[lines.length - 1].syllables.push({ time: s.time, text: clean })
  }

  shapeSong(midi, transpose, channelShift, lowestOnly)
  const chosen = prepare ? await prepare(programs) : undefined
  if (chosen?.size) setChannelPrograms(midi, chosen, MIDIMessage)

  // Свій слухач на кожне завантаження (markSong): з одним спільним («songbook-load») друге
  // завантаження, почате, поки йде перше, переписувало слухача першого — і перше не закінчувалось
  // ніколи (у програвачі пісенника після цього назавжди «готувалась пісня»).
  await markSong(eng, key, () => eng.seq.loadNewSongList([midi]))
  return { lines: lines.filter((l) => l.syllables.length), duration: eng.seq.duration, programs }
}

/** Інструмент кожного каналу за самим файлом — перша зміна програми на ньому. */
function filePrograms(midi: BasicMIDI): Map<number, number> {
  const out = new Map<number, number>()
  for (const track of midi.tracks) for (const e of track.events) if ((e.statusByte & 0xf0) === 0xc0 && !out.has(e.statusByte & 0x0f)) out.set(e.statusByte & 0x0f, e.data[0] ?? 0)
  return out
}

/**
 * Які ноти якими інструментами прозвучать у пісні: завантажуються лише їхні записи (loadSounds). Перетворення — ті самі,
 * що в loadSong; chosen — вибрані інструменти каналів, silent — вимкнені партії: їхніх записів не треба, доки не ввімкнуть.
 * notesOf — те саме для інших каналів, без перелічених (overlayPrograms).
 */
export async function songNotes(
  url: string,
  transpose: number,
  layout: Pick<ReturnType<typeof songLayout>, "channelShift" | "lowestOnly">,
  chosen: Map<number, number>,
  silent: ReadonlySet<number>,
): Promise<{ notes: SoundNotes; notesOf: (skip: ReadonlySet<number>) => SoundNotes }> {
  const { BasicMIDI, MIDIMessage } = await import("spessasynth_core")
  const midi = BasicMIDI.fromArrayBuffer((await fetchMidi(url)).slice(0), "song.kar")
  shapeSong(midi, transpose, layout.channelShift, layout.lowestOnly)
  if (chosen.size) setChannelPrograms(midi, chosen, MIDIMessage)
  const notesOf = (skip: ReadonlySet<number>) => notesInTracks(midi.tracks, skip)
  return { notes: notesOf(silent), notesOf }
}

/**
 * Вписати в ноти інструмент каналів (`programs`: канал → програма, як у selectProgram): кожна зміна
 * програми на каналі стає цією програмою з її банком, а канал без жодної — отримує її на самому
 * початку. Канал усе одно «замикається» на вибраному (applyPart); це — щоб секвенсор, завантажуючи
 * пісню, розпакував записи саме вибраного інструмента.
 */
export function setChannelPrograms(midi: BasicMIDI, programs: Map<number, number>, Message: typeof MIDIMessage) {
  const seen = new Set<number>()
  for (const track of midi.tracks) {
    for (const e of track.events) {
      const ch = e.statusByte & 0x0f
      const kind = e.statusByte & 0xf0
      if (e.statusByte >= 0xf0 || !programs.has(ch)) continue
      const program = programs.get(ch)!
      if (kind === 0xc0) {
        e.data[0] = baseProgram(program) & 0x7f
        seen.add(ch)
      } else if (kind === 0xb0 && e.data[0] === 0) e.data[1] = bankOfProgram(program)
    }
  }
  const missing = [...programs.keys()].filter((ch) => !seen.has(ch))
  if (missing.length && midi.tracks.length) {
    const track = midi.tracks.find((t) => missing.some((ch) => t.channels.has(ch))) ?? midi.tracks[0]
    for (const ch of missing) {
      const program = programs.get(ch)!
      track.addEvent(Message.programChange(0, ch, baseProgram(program) & 0x7f), 0)
      track.addEvent(Message.controllerChange(0, ch, 0, bankOfProgram(program)), 0)
    }
  }
  midi.flush()
}

/**
 * Ноти пісні — такими, як їх гратиме програвач: тональність, октава партій і «лише нижній голос».
 * Окремо від loadSong, щоб tools/soundfont/songbook_check.mjs перевіряв ту саму дорогу: яку ноту
 * насправді отримує басовий інструмент за написаною.
 *
 * Тональність — для всіх каналів; октава — окремо для партії. Бас-гітара й
 * контрабас пишуться високо, а звучать низько: без цього вибір басового
 * інструмента для мелодії, записаної в голосовому регістрі, дає звук на
 * дві октави вище за справжній.
 */
export function shapeSong(
  midi: BasicMIDI,
  transpose: number,
  channelShift: Record<number, number> = {},
  lowestOnly: number[] = [],
) {
  const shifts = new Map<number, { keyShift: number }>()
  for (let ch = 0; ch < 16; ch++) {
    if (ch === 9) continue
    const total = transpose + (channelShift[ch] ?? 0)
    if (total) shifts.set(ch, { keyShift: total })
  }
  if (shifts.size) midi.modify({ channels: shifts } as never)
  if (lowestOnly.length) keepLowestVoice(midi, new Set(lowestOnly))
}

/**
 * Інструменти, вибрані людиною для партій (канал → програма; «як у файлі» — без зміни): вони
 * вписуються в ноти перед завантаженням (setChannelPrograms), щоб їхні записи розпакувались до гри.
 */
export function chosenPrograms(accompaniment: PartChoice, melody: PartChoice): Map<number, number> {
  const out = new Map<number, number>()
  if (accompaniment.program >= 0) out.set(ACCOMPANIMENT_CHANNEL, accompaniment.program)
  if (melody.program >= 0) out.set(MELODY_CHANNEL, melody.program)
  return out
}

/** Вибір для партії: чи звучить, яким інструментом і на скільки октав нижче. */
export type PartChoice = { on: boolean; program: number; octave?: number }

/**
 * Скільки октав нижче має звучати цей інструмент за замовчуванням. Басові
 * інструменти пишуться на октаву-дві вище, ніж звучать, — інакше бас-гітара
 * в мелодії чується як звичайна гітара.
 */
export function defaultOctave(program: number): number {
  return isBassInstrument(program) ? -1 : 0
}

/**
 * Людина обрала інструмент у списку партії: партія звучить, і октава — та, що в інструмента
 * (басові — на октаву нижче). Те саме, що ставить restorePart зі збереженого, — і те, що
 * перевіряє tools/soundfont/songbook_check.mjs.
 */
export function pickInstrument(choice: PartChoice, program: number): PartChoice {
  return { ...choice, on: true, program, octave: program >= 0 ? defaultOctave(program) : 0 }
}

/**
 * Вибір партії, збережений у браузері з минулого разу. Записаний до того, як з'явилась октава
 * (до 2ec5f62), її не має — і бас-гітара чи контрабас грали б без зсуву, на октаву вище, аж доки
 * людина не обере інструмент заново. Інструмент, якого вже немає в списку, — «як у файлі»:
 * інакше в списку видно одне, а грає інше, можливо, без жодних записів.
 *
 * Октаву зі збереженого не беремо зовсім: у програвачі її не обирають — її дає сам інструмент
 * (список при виборі ставить defaultOctave, і нічого іншого сторінка ніколи не зберігала).
 * Будь-що інше там — пошкоджене чи чуже: «octave: 5» зсувало партію на 60 півтонів угору,
 * «octave: 0» у бас-гітари — рівно та скарга, що бас грає на октаву вище.
 */
export function restorePart(base: PartChoice, saved: unknown, options: readonly { program: number }[]): PartChoice {
  if (!saved || typeof saved !== "object") return base
  const s = saved as Partial<PartChoice>
  const program = options.some((o) => o.program === s.program) ? Number(s.program) : -1
  return { on: typeof s.on === "boolean" ? s.on : base.on, program, octave: program < 0 ? 0 : defaultOctave(program) }
}

/**
 * Як завантажити пісню для цих партій: зсув октави по каналах, які канали грають лише нижній
 * голос, і ключ цього стану (інший ключ — ноти треба завантажити заново).
 *
 * Не залежить від того, чи партія зараз звучить: вимкнений канал однаково мовчить, а вмикання
 * й вимикання не мусять перезавантажувати пісню посеред гри.
 */
export function songLayout(
  accompaniment: PartChoice,
  melody: PartChoice,
): { channelShift: Record<number, number>; lowestOnly: number[]; key: string } {
  const acc = (accompaniment.octave ?? 0) * 12
  const mel = (melody.octave ?? 0) * 12
  // Басовий інструмент у супроводі грає лише нижній голос (як справжній контрабас чи бас-гітара).
  const bass = accompaniment.program >= 0 && isBassInstrument(accompaniment.program)
  return {
    channelShift: { [ACCOMPANIMENT_CHANNEL]: acc, [MELODY_CHANNEL]: mel },
    lowestOnly: bass ? [ACCOMPANIMENT_CHANNEL] : [],
    key: `${acc}|${mel}|${bass ? "bass" : ""}`,
  }
}

/**
 * Чиї записи догрузити до звуку: інструмент кожної УВІМКНЕНОЇ партії. Вимкнена партія не
 * догружає нічого: збережений з минулого разу контрабас у вимкненій мелодії качав 2,4 МБ
 * (туба — 1,3, струнні — 4,2) ще до першого звуку. Увімкнуть — догрузиться тоді.
 * `fromFile` («Повний набір») — ще й програми самого файлу для каналів, що грають «як у файлі». За інших звучань решта
 * каналів файлу (труба, гобой, ударні…) теж грає своїми записами, коли в банку пісенника такої програми немає: без них
 * синтезатор ставив рояль. Супровід «як у файлі» там і далі рояль: у караоке пісенника його програма буває випадкова.
 */
export function overlayPrograms(accompaniment: PartChoice, melody: PartChoice, fromFile: boolean, notesOf: (skip: ReadonlySet<number>) => SoundNotes): number[] {
  const parts = new Map([
    [ACCOMPANIMENT_CHANNEL, accompaniment],
    [MELODY_CHANNEL, melody],
  ])
  const out = new Set<number>()
  for (const p of parts.values()) if (p.on && p.program >= 0) out.add(p.program)
  // Вимкнені й вибрані партії, а з банком пісенника — обидві: інструментів із файлу вони не грають.
  const skip = new Set([...parts].filter(([, p]) => !fromFile || !p.on || p.program >= 0).map(([ch]) => ch))
  for (const key of notesOf(skip).keys()) {
    const [bank, program] = key.split(":").map(Number)
    if (bank === DRUM_BANK) out.add(kitOverlayProgram(program))
    else if (fromFile || !SONGBOOK_PROGRAMS.has(program)) out.add(program)
  }
  return [...out]
}

/** Контрабас, бас-гітари, туба — інструменти, що в супроводі грають бас, а не акорди. */
export function isBassInstrument(program: number): boolean {
  const p = baseProgram(program)
  return (p >= 32 && p <= 39) || p === 43 || p === 58
}

type MidiLike = {
  tracks: { events: { statusByte: number; ticks: number; data: ArrayLike<number> }[]; deleteEvent: (i: number) => void }[]
  flush: (sort?: boolean) => void
  /** Тиків на чверть. */
  timeDivision?: number
}

/**
 * Лише нижній голос каналу. Супровід у пісеннику — акорди всіх чотирьох голосів; контрабас чи
 * бас-гітара, що грає їх усі, звучить як альт чи звичайна гітара (сопрано й альт — високо).
 * Справжній басовий інструмент грає басову партію — тож лишаємо ноту, лише коли під нею в цю
 * мить не звучить нижча.
 *
 * «В цю мить» — з допуском у тридцять другу (1/8 чверті; у файлах збірника 1024 тики на чверть —
 * 128 тиків). Записи не бувають ідеально рівними: бас, що вступив на 3 тики пізніше за верхні
 * голоси, лишав у акорді зайву ноту (під нею ще нічого не звучало), а нота баса, що на 10 тиків
 * «залізла» на наступну (легато), глушила наступну вищу ноту баса — висхідний бас губився.
 * У збірнику таке є: на 723 мінусах збірника (усі, що є локально) губилось 930 нот баса, серед
 * них половинні (бас замовкав на два удари); з допуском — 35. Тепер дивимось, що звучить через
 * допуск після початку ноти.
 *
 * Але не далі за половину самої ноти: коротка нота (стакато, тридцять другі) на ту мить уже
 * відзвучала, і дивитись треба, що було під нею, поки вона звучала. Без цього короткі акорди
 * (усі голоси по 1/32) лишались у басу цілими — 16 нот замість 4, — а в низхідному пасажі
 * тридцять другими кожну ноту «накривала» наступна, нижча: із 9 нот лишалась одна.
 */
export function keepLowestVoice(midi: unknown, channels: Set<number>) {
  const m = midi as MidiLike
  const slack = Math.max(1, Math.round((m.timeDivision || 480) / 8))
  type Note = { track: number; on: number; off: number; start: number; end: number; key: number }
  const notes: Note[] = []
  m.tracks.forEach((track, ti) => {
    const open = new Map<string, Note[]>()
    track.events.forEach((ev, i) => {
      const kind = ev.statusByte & 0xf0
      const ch = ev.statusByte & 0x0f
      if ((kind !== 0x90 && kind !== 0x80) || !channels.has(ch)) return
      const key = ev.data[0] ?? 0
      const id = `${ch}:${key}`
      if (kind === 0x90 && (ev.data[1] ?? 0) > 0) {
        const n: Note = { track: ti, on: i, off: -1, start: ev.ticks, end: Number.MAX_SAFE_INTEGER, key }
        notes.push(n)
        open.set(id, [...(open.get(id) ?? []), n])
      } else {
        const stack = open.get(id)
        const n = stack?.shift()
        if (n) {
          n.off = i
          n.end = ev.ticks
        }
      }
    })
  })
  const drop = new Map<number, number[]>()
  for (const n of notes) {
    // Під нею звучить нижча нота (почалась раніше, разом чи на мить пізніше — і не кінчається
    // одразу після її початку) — це не бас. «Мить» — допуск, але не далі за половину ноти.
    const at = n.start + Math.min(slack, Math.floor((n.end - n.start) / 2))
    // Або нижчі ноти, що почались разом із нею (у межах допуску), звучать хоч половину її
    // перших миттєвостей (допуск, але не довше за саму ноту): швидкий стакатний бас
    // (шістнадцяті «на половину», тріолі) під витриманим акордом уже відзвучав до «миті», а
    // нижня нота акорду лишалась у басу на весь акорд. Нота баса, що почалась раніше й лише
    // «залізла» легато, — не рахується: вона не під цією нотою, а перед нею.
    const w = Math.max(1, Math.min(slack, n.end - n.start))
    let under = 0
    for (const o of notes) {
      if (o === n || o.key >= n.key || o.start < n.start - slack || o.start >= n.start + w) continue
      under += Math.max(0, Math.min(o.end, n.start + w) - Math.max(o.start, n.start))
    }
    const covered = 2 * under >= w || notes.some((o) => o !== n && o.key < n.key && o.start <= at && o.end > at)
    if (!covered) continue
    const list = drop.get(n.track) ?? []
    list.push(n.on)
    if (n.off >= 0) list.push(n.off)
    drop.set(n.track, list)
  }
  for (const [ti, list] of drop) for (const i of [...new Set(list)].sort((a, b) => b - a)) m.tracks[ti].deleteEvent(i)
  if (drop.size) m.flush()
}

/**
 * Увімкнути/вимкнути партію й поставити їй інструмент. Інструмент «замикається»,
 * щоб зміни програми з самого файлу (на початку й після перемотування) його не
 * скидали; «як у файлі» — розімкнути й повернути програму з файлу.
 */
export function applyPart(eng: Engine, channel: number, choice: PartChoice, filePrograms: Map<number, number>) {
  const ch = eng.synth.midiChannels[channel]
  if (!ch) return
  ch.setSystemParameter("isMuted", !choice.on)
  ch.setSystemParameter("presetLock", false)
  // Через selectProgram: попередні звуки (1000 + програма) — банк 1; повернення «як у файлі» —
  // знову банк 0.
  if (choice.program >= 0) {
    selectProgram(eng.synth, channel, choice.program)
    ch.setSystemParameter("presetLock", true)
  } else if (filePrograms.has(channel)) {
    selectProgram(eng.synth, channel, filePrograms.get(channel)!)
  }
}

// ── Тональність для підпису — див. lib/note-names.ts ─────────────────────────

export { transposeKey } from "@/lib/note-names"
