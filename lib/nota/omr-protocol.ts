/**
 * Розпізнавання нот на комп'ютері людини: про що сторінка говорить із воркером, який читає сторінки (public/omr,
 * зібраний із tools/omr). Воркер — окрема програма з власною ліцензією (AGPL, tools/omr/LICENSE); спільні з редактором
 * у них лише ці повідомлення. Решту повідомлень воркера сторінка пропускає: pdf.js у ньому вітається з нею сам.
 */
import type { PdfOriginal } from "./pdf-text"

/**
 * Версія цих повідомлень. Програма завантажує воркер окремо від себе (tools/library), тож має знати, чи розуміє його:
 * зміна, якої не зрозуміє старша сторінка, — це нове число.
 */
export const OMR_PROTOCOL = 1

export type OmrAsk =
  /** Скільки байтів ще треба завантажити. base — адреса теки з файлами, з «/» наприкінці. */
  | { type: "size"; base: string; gpu?: boolean }
  /** Прочитати файли як один твір. helpers — скільки помічників (без нього — за можливостями пристрою; 0 — усе по черзі, без них). */
  | { type: "read"; base: string; files: Blob[]; helpers?: number; gpu?: boolean }

export type OmrAnswer =
  | { type: "size"; missing: number; total: number }
  /** Завантаження файлів: байтів надійшло з усього. */
  | { type: "load"; done: number; total: number }
  /** Хід читання: сторінка page з pages, part — частка цієї сторінки (0…1). */
  | { type: "progress"; page: number; pages: number; part: number }
  | { type: "done"; result: OmrResult }
  | { type: "error"; kind: OmrErrorKind; message: string; page?: number }

export type OmrErrorKind = "no-music" | "unreadable" | "too-large" | "download" | "memory" | "failed"

export type OmrResult = {
  /** MusicXML кожної сторінки з нотами, за порядком; у великій партитурі (large) — кожної системи. */
  xml: string[]
  /** Велика партитура (від восьми нотоносців): системи різного складу зводяться в інструменти за назвами партій (omr-systems.ts). */
  large: boolean
  /** Сторінки без нот (з 1). */
  skipped: number[]
  /** Текстовий шар набраного PDF: слова й знаки, як їх надруковано (скан чи картинка — null). */
  original: PdfOriginal | null
  pages: { page: number; staffs: number; seconds: Record<string, number> }[]
  helpers: number
  gpu: boolean
}
