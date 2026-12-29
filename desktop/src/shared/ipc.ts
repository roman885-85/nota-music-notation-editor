/**
 * Що передають одне одному вікно редактора (renderer) і сама програма
 * (main) — назви каналів і вигляд даних. Спільне для обох боків.
 */
import type { BookTempo, BookWord } from "@/lib/nota/omr-book"
import type { LivePack } from "@/lib/nota/live/packs"
import type { LibraryInstrument, LibraryText, Need, SoundItem } from "@/lib/nota/sound-library"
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
  /** sounds:<набір бібліотеки>, old:<набір попередньої версії програми>, reader (скани й фото), recognition (попереднє розпізнавання, Audiveris). */
  id: string
  kind: "sounds" | "recognition"
  /** Тексти каталогу — всіма мовами; порожня мова — перекласти словником програми. */
  title: LibraryText
  purpose: LibraryText
  /** Група каталогу («Клавішні», «Струнні»…); old — завантажене попередніми версіями програми. */
  group?: string
  /** Що завантажити (для оновлення — лише змінене): файл → байтів. */
  need: Need
  /** Скільки займе на диску. */
  disk: number
  installed: boolean
  /** Скільки займає зараз. */
  installedDisk: number
  /** Є новіше за те, що на комп'ютері. */
  update: boolean
  /** Можна завантажити зараз (є зв'язок). */
  available: boolean
  /** З'явилося після того, як людина бачила список. */
  fresh?: boolean
  /** Які інструменти в наборі (номери lib/nota/instruments.ts). */
  programs?: number[]
  /** Грає нотами живих виконань. */
  live?: boolean
  /** Від якого дня запис (РРРР-ММ-ДД). */
  date?: string
  /** Чиї записи й на яких умовах. */
  credit?: string
  /** Основний набір: завантажується разом із першим інструментом. */
  base?: boolean
  /** Записи, які замінили новіші. */
  previous?: boolean
}
export type AddonsList = { addons: AddonView[]; groups: { id: string; title: LibraryText }[]; online: boolean }
/** share — частка набору, all — усього, що завантажується зараз. */
export type AddonProgress = { id: string; share: number; all: number }
export type AddonResult = { id: string; error?: string }

/** Що сторінка знає про звуки: чим грають завантажені інструменти і чого ще немає (без мережі). */
export type SoundsState = {
  overlays: { program: number; url: string; bank?: number }[]
  /** Живі ноти: here — пакет завантажено. */
  live: (LivePack & { program: number; here: boolean })[]
  items: SoundItem[]
  instruments: LibraryInstrument[]
}

/** Відповідь на «розпізнати». */
export type RecognizeReply =
  /**
   * Прочитав Audiveris. mxl — файли MusicXML (рухи; chunks — шматки однієї партитури підряд, коли велику партитуру читали
   * кілька процесів разом); original — текстовий шар набраного PDF, для звірки; tempos — позначки темпу з книги
   * розпізнавання (Audiveris не виводить їх у MusicXML), words — слова зміни інструмента над нотоносцями («Piccolo»).
   */
  | { mxl: Uint8Array[]; original?: PdfOriginal | null; skippedPages?: number[]; large?: boolean; chunks?: boolean; tempos?: BookTempo[]; words?: BookWord[] }
  /**
   * PDF прочитано точно, за набором (src/main/scan.ts): готовий документ Nota (JSON). remarks — місця в нотах і їхньому
   * вигляді, які просять перевірити (пріоритети 1–2); skipped — надписи й знаки гри, які не ввійшли (пріоритет 3).
   */
  | { nota: string; remarks?: string[]; skipped?: string[] }
  /**
   * Читає сама сторінка (components/nota/scan-here.ts). missing — скільки байтів розпізнавання ще завантажити (доповнення
   * reader); old — на комп'ютері ще є попереднє, Audiveris: можна прочитати й ним.
   */
  | { via: "here"; missing: number; old: boolean }
  | { cancelled: true }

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
  soundsState: "nota:sounds-state",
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
  /** Чим грають інструменти і чого ще немає — з диска, без мережі. */
  sounds: () => Promise<SoundsState>
  addons: {
    list: () => Promise<AddonsList>
    install: (ids: string[]) => Promise<AddonResult[]>
    remove: (id: string) => Promise<void>
    cancel: () => void
    /** Людина побачила список — нові інструменти вже не «нові». */
    seen: (ids: string[]) => void
    onProgress: (cb: (p: AddonProgress) => void) => () => void
    /** Програма просить показати вікно «Доповнення» (меню, перший запуск, нові звуки). */
    onShow: (cb: () => void) => () => void
    /** Набори звуків змінилися — прочитати sounds() наново. */
    onChanged: (cb: () => void) => () => void
  }
  /**
   * Прочитати PDF чи фото або сказати, що читатиме сторінка. lang — мова сторінки (програми): якими мовами читати слова;
   * old — людина вибрала попереднє розпізнавання: читати Audiveris.
   */
  recognize: (req: { name: string; data: Uint8Array; lang?: string; dpi?: number; old?: boolean }) => Promise<RecognizeReply>
  recognizeCancel: () => void
  /** Яку сторінку читають зараз. */
  onRecognizeProgress: (cb: (p: { sheet: number; total: number; eta?: number }) => void) => () => void
}
