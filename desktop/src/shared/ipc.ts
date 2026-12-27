/**
 * Що передають одне одному вікно редактора (renderer) і сама програма
 * (main) — назви каналів і вигляд даних. Спільне для обох боків.
 */
import type { BookTempo, BookWord } from "@/lib/nota/omr-book"
import type { PdfOriginal } from "@/lib/nota/pdf-text"

export type Lang = "uk" | "ru" | "en"

/** Файл з диска: назва, шлях і вміст як є (розбирає вже редактор). */
export type FilePayload = { name: string; path: string; data: Uint8Array }

/** Що вікно отримує на старті. */
export type Boot = {
  lang: Lang
  platform: string
  version: string
  /** Файл, з яким відкрито вікно. */
  file: FilePayload | null
  /** Незбережені ноти, відновлені після збою (path — де лежав файл, якщо був). */
  recovered: { text: string; path: string | null } | null
  /** Одразу показати вибір шаблону (нове вікно «Нові ноти»). */
  newScore: boolean
  /** Показати вікно «Доповнення» (перший запуск). */
  showAddons: boolean
}

/** Доповнення (desktop/src/main/addons.ts) — як їх бачить вікно «Доповнення». */
export type AddonView = {
  id: string
  kind: "sounds" | "recognition"
  title: string
  purpose: string
  download: number
  disk: number
  installed: boolean
  installedDisk: number
  update: boolean
  available: boolean
  note?: string
  /** Числа для пояснення: {v}. */
  noteVars?: { v: number }
  /** Набір звуків: які інструменти в ньому. */
  programs?: number[]
  /** Їде в самій програмі: ні встановлювати, ні видаляти. */
  builtin?: boolean
}
export type AddonsList = { addons: AddonView[]; online: boolean }
export type AddonProgress = { id: string; share: number }
export type AddonResult = { id: string; error?: string }

/**
 * Розпізнавання PDF чи фото: готові .mxl (і текстовий шар набраного PDF — для звірки, як на сайті),
 * або «через сайт» (доповнення немає й людина так вибрала), або скасовано.
 */
/** nota — PDF прочитано точно, за набором (src/main/scan.ts): готовий документ Nota (JSON). */
/**
 * nota — PDF прочитано точно, за набором. remarks — места в нотах и их виде, которые просят проверить (приоритеты 1–2);
 * skipped — надписи и знаки игры, которые не вошли (приоритет 3): показываются после открытия.
 */
/**
 * Відповідь на «розпізнати». mxl — файли MusicXML (рухи; chunks — шматки однієї партитури підряд, коли велику партитуру
 * читали кілька процесів разом); tempos — позначки темпу з книги розпізнавання (Audiveris не виводить їх у MusicXML),
 * words — слова зміни інструмента над нотоносцями («Piccolo»).
 */
export type RecognizeReply =
  | { mxl: Uint8Array[]; original?: PdfOriginal | null; skippedPages?: number[]; large?: boolean; chunks?: boolean; tempos?: BookTempo[]; words?: BookWord[] }
  | { nota: string; remarks?: string[]; skipped?: string[] } | { via: "site" } | { cancelled: true }

/** touch — режим «Сенсорний екран» у цьому вікні (позначка в меню «Перегляд»). */
export type DocStatePayload = { dirty: boolean; title: string; empty: boolean; touch?: boolean }

export type SaveRequest = { text: string; title: string; as: boolean }
export type SaveResult = { name: string; path: string } | null

export type ExportKind = "musicxml" | "mxl" | "midi" | "wav" | "mp3"
export type ExportRequest = { kind: ExportKind; name: string; data: Uint8Array | string }

export type PrintRequest = { html: string; name: string; mode: "print" | "pdf" }

/** Відповідь на «Відкрити»: файл для цього вікна, або null (скасовано чи відкрито в новому вікні). */
export type OpenResult = FilePayload | null

export const CH = {
  boot: "nota:boot",
  open: "nota:open",
  openPath: "nota:open-path",
  adopt: "nota:adopt",
  newDocument: "nota:new",
  save: "nota:save",
  export: "nota:export",
  print: "nota:print",
  state: "nota:state",
  autosave: "nota:autosave",
  textFocus: "nota:text-focus",
  external: "nota:external",
  command: "nota:command",
  openFile: "nota:open-file",
  language: "nota:language",
  addonsList: "nota:addons-list",
  addonsInstall: "nota:addons-install",
  addonsRemove: "nota:addons-remove",
  addonsCancel: "nota:addons-cancel",
  addonsSeen: "nota:addons-seen",
  addonsProgress: "nota:addons-progress",
  addonsShow: "nota:addons-show",
  addonsChanged: "nota:addons-changed",
  recognize: "nota:recognize",
  recognizeCancel: "nota:recognize-cancel",
  recognizeProgress: "nota:recognize-progress",
} as const

/** Що бачить сторінка як window.nota (див. preload.ts). */
export type NotaBridge = {
  boot: () => Promise<Boot>
  open: () => Promise<OpenResult>
  openPath: (path: string) => Promise<OpenResult>
  /** Шлях файлу, перетягнутого у вікно. */
  pathForFile: (file: File) => string
  /** Файл успішно розібрано й показано — тепер «Зберегти» пише саме в нього. */
  adopt: (path: string | null) => void
  newDocument: () => void
  save: (req: SaveRequest) => Promise<SaveResult>
  exportFile: (req: ExportRequest) => Promise<string | null>
  print: (req: PrintRequest) => Promise<string | null>
  setState: (state: DocStatePayload) => void
  autosave: (text: string | null) => void
  textFocus: (on: boolean) => void
  openExternal: (url: string) => void
  onCommand: (cb: (cmd: string) => void) => () => void
  onOpenFile: (cb: (file: FilePayload) => void) => () => void
  onLanguage: (cb: (lang: Lang) => void) => () => void
  addons: {
    list: () => Promise<AddonsList>
    install: (ids: string[]) => Promise<AddonResult[]>
    remove: (id: string) => Promise<void>
    cancel: () => void
    /** Людина побачила список — нові набори вже не «нові». */
    seen: (ids: string[]) => void
    onProgress: (cb: (p: AddonProgress) => void) => () => void
    /** Програма просить показати вікно «Доповнення» (меню, перший запуск, нові звуки). */
    onShow: (cb: () => void) => () => void
    /** Набори звуків змінилися — оновити список живих інструментів. */
    onChanged: (cb: () => void) => () => void
  }
  /** Розпізнати PDF чи фото на комп'ютері (доповнення) або сказати, що через сайт; lang — мова сторінки (програми): якими мовами читати слова. */
  recognize: (req: { name: string; data: Uint8Array; lang?: string; dpi?: number }) => Promise<RecognizeReply>
  recognizeCancel: () => void
  /** Яку сторінку читають зараз. */
  onRecognizeProgress: (cb: (p: { sheet: number; total: number; eta?: number }) => void) => () => void
}
