/**
 * Повідомлення між трьома учасниками живого звуку:
 *  - сторінка (player.ts) знає партитуру й мікшер;
 *  - потоки-робітники (worker.ts) складають партії з нот живих виконань і рахують звук шматками по секунді;
 *  - звуковий потік (public/live/nota-live-processor-v1.js) грає ці шматки точно за часом секвенсора.
 * Шматки звуку йдуть від робітника просто у звуковий потік (свій канал), повз сторінку: сторінка може бути зайнята
 * малюванням нот, а звук не має від цього залежати.
 */
import type { LineSpec } from "./score"

/** Довжина шматка звуку — секунда виходу (частота контексту). */
export const CHUNK_SECONDS = 1

/** Рядок для потокового звуку: що грати (LineSpec) — робітникові. */
export type ScoreMessage = {
  type: "score"
  /** Номер партитури: шматки попередніх партитур звуковий потік відкидає. */
  gen: number
  SR: number
  /** Темп програвача (1 — як записано) і кінець п'єси в секундах п'єси. */
  rate: number
  end: number
  lines: LineSpec[]
  /** Рядки, які зараз чути (не вимкнені в мікшері): їхній звук рахується першим. */
  audible: number[]
}

/** Порахувати звук цілком (у файл, проба інструмента): рядки з гучністю й панорамою. */
export type RenderMessage = {
  type: "render"
  id: number
  SR: number
  rate: number
  end: number
  lines: (LineSpec & { level: number; pan: number })[]
}

export type ToWorker =
  | { type: "port"; port: MessagePort }
  | ScoreMessage
  | { type: "audible"; gen: number; audible: number[] }
  | RenderMessage

export type FromWorker =
  | { type: "planned"; gen: number; lines: number[]; ms: number }
  /** Пакетів записів не отримали (немає на сервері, немає мережі): ці рядки мають грати банки. */
  | { type: "lost"; gen: number; urls: string[] }
  | { type: "progress"; id: number; part: number }
  | { type: "rendered"; id: number; left: Float32Array; right: Float32Array }
  | { type: "error"; gen?: number; id?: number; message: string }

/** Робітник → звуковий потік. */
export type ToWorklet =
  | { type: "chunk"; gen: number; line: number; index: number; data: Float32Array | null }
  /** Які шматки робітник тримає для своїх рядків: усе поза from…to (не включно) звуковий потік викидає. */
  | { type: "window"; gen: number; lines: number[]; from: number; to: number }
  /** Рядок без звуку (немає записів): чекати на нього не треба. */
  | { type: "none"; gen: number; line: number }

/** Звуковий потік → робітник: де зараз гра (відлік виходу). */
export type WorkletToWorker = { type: "pos"; gen: number; pos: number }

/** Сторінка → звуковий потік. */
export type MainToWorklet =
  | { type: "port"; port: MessagePort }
  | {
      type: "score"
      gen: number
      rate: number
      /** Відліків у шматку, у всій грі (з хвостом після кінця п'єси) і в самому хвості. */
      chunk: number
      length: number
      tail: number
      lines: { id: number; gain: number; pan: number }[]
    }
  | { type: "mix"; lines: { id: number; gain: number }[] }
  /** Людина натиснула «Пауза» чи «Стоп»: звук згасає одразу (і в самому кінці п'єси, де він інакше дограв би). */
  | { type: "hush" }
  /** Сказати, коли від at (с п'єси) готово span секунд звуку всіх чутних рядків. */
  | { type: "need"; id: number; at: number; span: number }

/** Звуковий потік → сторінка. */
export type WorkletToMain =
  | { type: "ready"; id: number; stale?: boolean }
  | {
      type: "status"
      gen: number
      /** Чи знайдено секвенсор синтезатора (без нього живі партії не грають — тоді грають банки). */
      hooked: boolean
      playing: boolean
      /** Грі бракує звуку живих рядків (ще не пораховано) — секвенсор треба притримати. */
      under: boolean
      pos: number
      /** Скільки секунд звуку чутних рядків готово наперед (99 — до кінця п'єси). */
      ahead: number
      /** Скільки секунд загалом гра йшла без звуку живих рядків (для самоперевірки). */
      starved: number
    }
