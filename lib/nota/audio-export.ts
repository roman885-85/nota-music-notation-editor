"use client"

/**
 * Ноти → звукова доріжка: WAV і MP3.
 *
 * Чому саме так рахуємо. Звук просимо не «грати», а порахувати: синтезатор
 * spessasynth_core (той самий двигун, що звучить у програвачі) рахує зразки
 * просто в пам'ять, кроками по 128 — стільки ж бере за раз звукова карта,
 * тож звучить так само, але настільки швидко, наскільки встигає комп'ютер
 * (хвилина музики — кілька секунд роботи).
 *
 * Чому не OfflineAudioContext для самого синтезатора: у програвачі він живе
 * в AudioWorklet, і всі команди йому (інструмент партії, «вимкнути»,
 * гучність) ідуть повідомленнями між потоками. Офлайновий контекст рахує
 * швидше за реальний час і на ці повідомлення не чекає — частина налаштувань
 * просто не встигла б доїхати, і файл звучав би не так, як гра. Тому
 * офлайновий контекст лишається там, де він надійний: відлуння залу — це
 * чистий ланцюжок вузлів без жодних повідомлень, точно такий самий, як у
 * живому програвачі (makeHall у lib/songbook-synth.ts).
 */

import { CHURCH_IR, HALL_AMOUNT, HALL_LOW_CUT, hallImpulse, makePresence } from "@/lib/songbook-synth"
import { NOTA_OVERLAYS, selectProgram, type LineChannel } from "@/lib/nota/instruments"
import type { Target } from "@/lib/nota/live/engine"
import { renderLive } from "@/lib/nota/live/player"
import { lineSource, livePack } from "@/lib/nota/live/packs"
import { volumeGain } from "@/lib/nota/live/level"

export type AudioFormat = "wav" | "mp3"

/** Канал партії (instruments.ts lineChannels) зі станом мікшера програвача — щоб файл звучав так само, як гра. */
export type ChannelMix = LineChannel & {
  muted: boolean
  /** 1 — як записано. */
  gain: number
}

/** Живий рядок (toMidi `live`) зі станом мікшера: його звичайні ноти грає рушій живих нот (lib/nota/live). */
export type LiveMix = {
  line: number
  program: number
  /** Гучність каналу (CC 7) і панорама (CC 10) рядка. */
  volume: number
  pan: number
  voices: Target[][]
  muted: boolean
  /** Гучність у мікшері: 1 — як записано. */
  gain: number
}

export type RenderRequest = {
  /** MIDI, зібраний із нот тими самими налаштуваннями, що й для гри (повтори, метроном, відлік такту). */
  midi: Uint8Array
  /** Звукові банки в порядку переваги — беремо перший, що завантажився (як у програвачі). */
  bankUrls: string[]
  /** Темп: 1 — як записано, 1.2 — на п'ятину швидше (playbackRate програвача). */
  rate: number
  channels: ChannelMix[]
  /** Хід роботи, 0…1. */
  onProgress?: (part: number) => void
  /** Скільки залу (0…1); типово — HALL_AMOUNT, як у програвачі (склад — lib/nota/mix.ts). */
  hall?: number
  /** Присутність, дБ на 3 кГц (lib/nota/mix.ts); типово 0. */
  presence?: number
  /** Живі рядки: у midi їхніх звичайних нот немає — звук дає рушій живих нот, з тим самим темпом, мікшером і залом. */
  live?: LiveMix[]
}

/** 44 100 — звичайна частота для WAV і MP3; більша тут нічого не дала б. */
const SAMPLE_RATE = 44100
/** Скільки тиші лишити в кінці: згасання останніх нот плюс хвіст залу. */
const TAIL_SECONDS = 4
/** Стільки зразків браузер дає синтезатору за раз; менший крок — точніші вступи нот. */
const QUANTUM = 128
/** Гучність MP3: 192 кбіт/с — на слух не відрізнити від WAV, а файл утричі менший. */
const MP3_KBPS = 192

/** Готова доріжка: два канали зразків від −1 до 1. */
export type Track = { left: Float32Array; right: Float32Array; sampleRate: number }

/**
 * Порахувати звук партитури. Повертає зразки; у файл їх перетворюють
 * toWav / toMp3.
 */
export async function renderScore(req: RenderRequest): Promise<Track> {
  const report = req.onProgress ?? (() => {})
  report(0)
  const { BasicMIDI, BasicSoundBank, SoundBankLoader, SpessaSynthProcessor, SpessaSynthSequencer } = await import("spessasynth_core")
  // Стиснені банки (.sf3) — це Vorbis усередині; розпаковувач готується один раз.
  await BasicSoundBank.isSF3DecoderReady

  const synth = new SpessaSynthProcessor(SAMPLE_RATE, { eventsEnabled: false })
  await synth.processorInitialized
  // Відлуння дає зал нижче — вбудоване штучне відлуння синтезатора не накладаємо
  // зверху (у програвачі так само, lib/songbook-synth.ts).
  synth.setSystemParameter("reverbGain", 0)

  let bankOk = false
  for (const url of req.bankUrls) {
    try {
      synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(await fetchBinary(url)), "main")
      bankOk = true
      break
    } catch {
      // наступний
    }
  }
  if (!bankOk) throw new Error("Звуковий банк не завантажився")

  // Банки справжніх інструментів — лише ті, що справді звучать у цих нотах (попередні записи — зі зсувом банку).
  for (const { url, bank } of overlayUrls(req.channels)) {
    const id = bank ? `${url}@${bank}` : url
    try {
      synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(await fetchBinary(url)), id, bank)
      // Живі записи — першими, основний банк лишається для решти інструментів.
      const manager = synth.soundBankManager
      manager.priorityOrder = [id, ...manager.priorityOrder.filter((x) => x !== id)]
    } catch {
      // немає мережі — грає інструмент основного банку
    }
  }
  report(0.08)

  const seq = new SpessaSynthSequencer(synth)
  // Без повторів усієї п'єси і без «перемотати до першої ноти»: відлік такту
  // на початку — теж звук, його не можна пропускати.
  seq.loopCount = 0
  seq.skipToFirstNoteOn = false
  const copy = req.midi.slice()
  seq.loadNewSongList([BasicMIDI.fromArrayBuffer(copy.buffer as ArrayBuffer, "nota.mid")])
  seq.playbackRate = Math.max(0.05, req.rate)
  // Мікшер — після завантаження п'єси: вона скидає канали під себе.
  for (const c of req.channels) {
    const ch = synth.midiChannels[c.channel]
    if (!ch) continue
    ch.setSystemParameter("isMuted", c.muted)
    ch.setSystemParameter("gain", c.gain)
    selectProgram(synth, c.channel, c.program)
  }
  seq.play()

  const seconds = seq.duration / seq.playbackRate + TAIL_SECONDS
  const total = Math.max(SAMPLE_RATE, Math.ceil(seconds * SAMPLE_RATE))
  const left = new Float32Array(total)
  const right = new Float32Array(total)
  // Живі рядки рахуються тим часом у своїх потоках (lib/nota/live): ті самі ноти, темп, гучність і панорама.
  let liveDone = 0
  let synthDone = 0
  const liveLines = (req.live ?? []).filter((l) => !l.muted && l.gain > 0 && l.voices.some((v) => v.length))
  const tell = () => report(0.08 + 0.72 * (liveLines.length ? Math.min(synthDone, 0.5 + 0.5 * liveDone) : synthDone))
  const liveSound = liveLines.length
    ? (async () => {
        const specs = liveLines.flatMap((l) => {
          const pack = livePack(l.program)
          return pack ? [{ id: l.line, ...lineSource(pack), voices: l.voices, level: volumeGain(l.volume) * l.gain, pan: l.pan }] : []
        })
        return renderLive(specs, { SR: SAMPLE_RATE, rate: seq.playbackRate, end: seq.duration + TAIL_SECONDS * seq.playbackRate }, (p) => {
          liveDone = p
          tell()
        })
      })()
    : null
  // Помилку живих рядків не губимо, але й не кидаємо посеред рахунку синтезатора.
  const liveResult = liveSound?.then(
    (v) => ({ ok: true as const, v }),
    (e: unknown) => ({ ok: false as const, e }),
  )
  let last = performance.now()
  for (let i = 0; i < total; i += QUANTUM) {
    seq.processTick()
    synth.process(left, right, i, Math.min(QUANTUM, total - i))
    // Рахунок іде в тому самому потоці, що й сторінка. Раз на чверть секунди
    // віддаємо керування браузеру — інакше вікно «замерзає» й людина не бачить
    // ні ходу роботи, ні того, що взагалі щось відбувається.
    if (performance.now() - last > 250) {
      last = performance.now()
      synthDone = i / total
      tell()
      await pause()
    }
  }
  synthDone = 1
  if (liveResult) {
    const got = await liveResult
    if (!got.ok) throw got.e instanceof Error ? got.e : new Error("Живі ноти не порахувались")
    if (got.v) {
      const n = Math.min(total, got.v.left.length)
      for (let i = 0; i < n; i++) {
        left[i] += got.v.left[i]
        right[i] += got.v.right[i]
      }
    }
  }
  report(0.8)

  const hall = await addHall(left, right, req.hall ?? HALL_AMOUNT, req.presence ?? 0)
  report(0.9)
  return limit(hall)
}

/** Банки живих інструментів для тих програм, що звучать (мовчазні партії не качаємо); bank — зсув банку. */
function overlayUrls(channels: ChannelMix[]): { url: string; bank?: number }[] {
  const wanted = new Set(channels.filter((c) => !c.muted).map((c) => c.file))
  const out: { url: string; bank?: number }[] = []
  for (const o of NOTA_OVERLAYS) if (wanted.has(o.program) && !out.some((x) => x.url === o.url && x.bank === o.bank)) out.push({ url: o.url, ...(o.bank ? { bank: o.bank } : {}) })
  return out
}

async function fetchBinary(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(String(res.status))
  return res.arrayBuffer()
}

/** Дати браузеру перемалювати сторінку між кроками рахунку. */
function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * Зал церкви — точно той самий ланцюжок, що в програвачі: прямий звук плюс
 * відлуння. Тут офлайновий контекст надійний: це вузли без повідомлень.
 */
async function addHall(left: Float32Array, right: Float32Array, amount: number, presence: number): Promise<Track> {
  const ctx = new OfflineAudioContext(2, left.length, SAMPLE_RATE)
  const buf = ctx.createBuffer(2, left.length, SAMPLE_RATE)
  buf.copyToChannel(left, 0)
  buf.copyToChannel(right, 1)
  const src = ctx.createBufferSource()
  src.buffer = buf

  const dry = ctx.createGain()
  dry.gain.value = 1
  dry.connect(ctx.destination)

  const wet = ctx.createGain()
  wet.gain.value = amount
  const pre = ctx.createDelay(0.2)
  const soft = ctx.createBiquadFilter()
  soft.type = "lowpass"
  // Як у програвачі (lib/songbook-synth.ts, makeHall): у відлуння не йде низ.
  const lowCut = ctx.createBiquadFilter()
  lowCut.type = "highpass"
  lowCut.frequency.value = HALL_LOW_CUT
  lowCut.Q.value = Math.SQRT1_2
  const conv = ctx.createConvolver()
  let measured: AudioBuffer | null = null
  try {
    measured = await ctx.decodeAudioData(await fetchBinary(CHURCH_IR))
  } catch {
    // немає файлу відгуку — нижче згенерований шум, як і в програвачі
  }
  if (measured) {
    // У виміряному відгуку вже є і затримка перших відбиттів, і природні верхи.
    conv.buffer = measured
    pre.delayTime.value = 0
    soft.frequency.value = 20000
  } else {
    conv.buffer = hallImpulse(ctx, 2.3)
    pre.delayTime.value = 0.022
    soft.frequency.value = 5200
  }
  // Присутність — як у грі (lib/songbook-synth.ts getEngine): перед прямим звуком і залом.
  const tone = makePresence(ctx, presence)
  src.connect(tone)
  tone.connect(dry)
  tone.connect(wet)
  wet.connect(lowCut).connect(pre).connect(soft).connect(conv).connect(ctx.destination)
  src.start()
  const out = await ctx.startRendering()
  return { left: out.getChannelData(0), right: out.getChannelData(1), sampleRate: SAMPLE_RATE }
}

/**
 * Захист від хрипу. Гучність не піднімаємо — файл має звучати рівно так само,
 * як гра; прибираємо лише перевищення, яке в динаміках вилізло б тріском.
 */
function limit(track: Track): Track {
  let peak = 0
  for (let i = 0; i < track.left.length; i++) {
    const a = Math.abs(track.left[i])
    const b = Math.abs(track.right[i])
    if (a > peak) peak = a
    if (b > peak) peak = b
  }
  if (peak <= 0.99) return track
  const g = 0.99 / peak
  for (let i = 0; i < track.left.length; i++) {
    track.left[i] *= g
    track.right[i] *= g
  }
  return track
}

/** −1…1 → ціле 16 біт зі знаком. */
function pcm16(v: number): number {
  const x = v < -1 ? -1 : v > 1 ? 1 : v
  return Math.round(x * 32767)
}

/**
 * WAV: заголовок RIFF і зразки по 16 біт, два канали поперемінно (лівий,
 * правий). Формат простий, тому пишемо самі — стороння бібліотека тут зайва.
 */
export function toWav(track: Track): Uint8Array {
  const frames = track.left.length
  const dataSize = frames * 4
  const out = new Uint8Array(44 + dataSize)
  const view = new DataView(out.buffer)
  const ascii = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i)
  }
  ascii(0, "RIFF")
  view.setUint32(4, 36 + dataSize, true)
  ascii(8, "WAVE")
  ascii(12, "fmt ")
  view.setUint32(16, 16, true) // довжина опису формату
  view.setUint16(20, 1, true) // 1 — нестиснений PCM
  view.setUint16(22, 2, true) // два канали
  view.setUint32(24, track.sampleRate, true)
  view.setUint32(28, track.sampleRate * 4, true) // байтів на секунду
  view.setUint16(32, 4, true) // байтів на один момент часу (2 канали × 2 байти)
  view.setUint16(34, 16, true) // біт на зразок
  ascii(36, "data")
  view.setUint32(40, dataSize, true)
  for (let i = 0; i < frames; i++) {
    view.setInt16(44 + i * 4, pcm16(track.left[i]), true)
    view.setInt16(46 + i * 4, pcm16(track.right[i]), true)
  }
  return out
}

/**
 * MP3: lamejs — кодувальник LAME, переписаний на JavaScript (@breezystack/lamejs,
 * ліцензія LGPL-3.0: вільна, дозволяє користуватися в такій програмі, як наша).
 * Сам формат MP3 занадто складний, щоб писати його вручну.
 */
export async function toMp3(track: Track, onProgress?: (part: number) => void): Promise<Uint8Array> {
  const { Mp3Encoder } = await import("@breezystack/lamejs")
  const encoder = new Mp3Encoder(2, track.sampleRate, MP3_KBPS)
  // 1152 зразки — рівно один кадр MP3; кодувальник чекає саме такими частинами.
  const STEP = 1152
  const parts: Uint8Array[] = []
  const l = new Int16Array(STEP)
  const r = new Int16Array(STEP)
  let last = performance.now()
  for (let at = 0; at < track.left.length; at += STEP) {
    const n = Math.min(STEP, track.left.length - at)
    for (let i = 0; i < n; i++) {
      l[i] = pcm16(track.left[at + i])
      r[i] = pcm16(track.right[at + i])
    }
    const chunk = encoder.encodeBuffer(n === STEP ? l : l.subarray(0, n), n === STEP ? r : r.subarray(0, n))
    if (chunk.length) parts.push(chunk)
    if (performance.now() - last > 250) {
      last = performance.now()
      onProgress?.(at / track.left.length)
      await pause()
    }
  }
  const tail = encoder.flush()
  if (tail.length) parts.push(tail)
  let size = 0
  for (const p of parts) size += p.length
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** Порахувати звук і зібрати файл потрібного формату. */
export async function renderFile(req: RenderRequest, format: AudioFormat): Promise<Uint8Array> {
  const report = req.onProgress ?? (() => {})
  const track = await renderScore(req)
  if (format === "wav") {
    const wav = toWav(track)
    report(1)
    return wav
  }
  const mp3 = await toMp3(track, (p) => report(0.9 + 0.1 * p))
  report(1)
  return mp3
}
