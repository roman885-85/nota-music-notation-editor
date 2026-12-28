/** Мова сторінки (score-work.ts) і потоку-робітника партитури (score-worker.ts). */
import type { AddedInstrument } from "./instruments"
import type { LivePack } from "./live/packs"
import type { MeiOptions } from "./mei"
import type { MidiOptions, toMidi } from "./midi"
import type { NotaDoc } from "./types"

/** Що сторінка дізналась уже під час роботи (каталог бібліотеки звуків програми): у робітника свій примірник коду. */
export type World = { packs: (LivePack & { program: number })[]; instruments: readonly AddedInstrument[] }

/** MEI для рушія нот і справжні тексти до нього (lib/nota/text-proxy.ts). */
export type ScoreMei = { mei: string; texts: Map<string, string> }
/** MIDI зі шкалою часу; verses — скільки куплетів у нотах, pedal — чи змінює щось кнопка «Педаль». */
export type ScoreMidi = { built: ReturnType<typeof toMidi>; verses: number; pedal: boolean }

/** Партитура приходить раз (doc) і далі зветься номером: MEI, MIDI й MIDI з іншими налаштуваннями — з тієї самої. */
export type ScoreJob =
  | { cmd: "read"; rev: number; name: string; bytes: Uint8Array }
  | { cmd: "mei"; rev: number; labels: MeiOptions["labels"] }
  | { cmd: "midi"; rev: number; options: MidiOptions; world: World }
export type ToScoreWorker = { cmd: "doc"; rev: number; doc: NotaDoc } | (ScoreJob & { id: number })

export type FromScoreWorker = { ready: true } | { id: number; value: unknown } | { id: number; error: string }

/** Скільки останніх партитур пам'ятає робітник; стільки ж лічить і сторінка. */
export const KEPT_DOCS = 2
