"use client"

/**
 * Де працює редактор: на сайті (файли — завантаження й збереження через
 * браузер) чи в програмі на комп'ютері (desktop/: справжні вікна «Відкрити» /
 * «Зберегти», файл на диску, меню програми). Редактор не знає, де він, —
 * лише кличе ці функції.
 */

import type { NotaDoc } from "@/lib/nota/types"
import { OPEN_ACCEPT, exportDoc, openFile, type ExportKind } from "./file-io"
import type { Preparing } from "./preparing"
import type { AudioFormat } from "@/lib/nota/audio-export"

export type OpenedFile = { doc: NotaDoc; name: string }

/** Команди з меню програми (на комп'ютері) — ті самі, що й кнопки редактора. */
export type EditorCommand =
  | "new"
  | "open"
  | "save"
  | "save-as"
  | "export-musicxml"
  | "export-mxl"
  | "export-midi"
  | "export-pdf"
  | "export-wav"
  | "export-mp3"
  | "print"
  | "undo"
  | "redo"
  | "cut"
  | "copy"
  | "paste"
  | "select-all"
  | "zoom-in"
  | "zoom-out"
  | "zoom-reset"
  | "play"
  | "stop"
  | "verses"
  | "piano"
  /** «Перегляд → Інструменти й налаштування»: колонка ліворуч (у вузькому вікні — поверх нот). */
  | "sound"
  /** «Знаки в нотах — коротка нотна грамота» (довідник). */
  | "guide"
  /** «Відеоуроки й посібник» — довідка з мініатюрами уроків. */
  | "lessons"
  /** «Перегляд → Сенсорний екран»: увімкнути / вимкнути режим для пальця. */
  | "touch"

/** Стан документа для програми: незбережені зміни, назва, чи ще порожній. */
export type DocState = { dirty: boolean; title: string; empty: boolean; touch?: boolean }

export type EditorHost = {
  kind: "web" | "desktop"
  /**
   * Відкрити файл (вікно вибору). null — людина передумала (або програма відкрила його в новому вікні).
   * steps — «Готуємо ноти…»: іде, щойно файл почали читати.
   */
  open: (steps: Preparing) => Promise<OpenedFile | null>
  /** Файл, перетягнутий у вікно. Без цього — як звичайний вибір файлу. */
  openDropped?: (file: File, steps: Preparing) => Promise<OpenedFile | null>
  /** Файл, з яким відкрилось вікно (програма): його прочитають, щойно редактор підпишеться (onOpenFile). */
  opening?: { name: string; size: number }
  /** Нові ноти: програма сама вирішує — у цьому вікні (порожньому) чи в новому. Без цього — вікно шаблонів тут. */
  newDocument?: () => void
  /** Зберегти партитуру: на сайті — файл .nota у «Завантаження», у програмі — на диск. */
  save: (doc: NotaDoc, opts?: { as?: boolean }) => Promise<{ name: string } | null>
  /** Вивантажити в інший формат (MusicXML, MIDI, PDF). Програма повертає назву записаного файлу. */
  exportAs: (doc: NotaDoc, kind: ExportKind) => Promise<string | void>
  /**
   * Записати пораховану звукову доріжку. У програмі — вікно «Зберегти» й запис
   * на диск (повертає назву файлу, нічого — людина передумала); без цього —
   * як на сайті, у «Завантаження».
   */
  saveAudio?: (doc: NotaDoc, data: Uint8Array, format: AudioFormat) => Promise<string | void>
  /** Друк (у програмі — системне вікно друку). Без нього — як «PDF» на сайті (вікно друку браузера). */
  print?: (doc: NotaDoc) => Promise<void>
  /** Стан документа (програма показує його в заголовку вікна й питає перед закриттям). */
  setState?: (state: DocState) => void
  /** Запасна копія незбережених нот на випадок збою (програма). null — усе збережено. */
  autosave?: (doc: NotaDoc | null) => void
  /** Підписатися на команди з меню програми. Повертає відписку. */
  onCommand?: (handler: (cmd: EditorCommand) => void) => () => void
  /** Файл, який програму попросили відкрити (подвійний клік по .nota) — або чому не вийшло. */
  onOpenFile?: (handler: (file: OpenedFile | { error: string }) => void, steps: Preparing) => () => void
}

let picker: HTMLInputElement | null = null

/**
 * Вікно вибору файлу; null — передумали. Поле стоїть у сторінці, доки людина вибирає: поле, якого в ній немає, Safari
 * міг прибрати з пам'яті разом з обробником — файл вибрано, а не відбувається нічого.
 */
function pickFile(accept: string): Promise<File | null> {
  // Старі браузери не кажуть, що вікно закрили без вибору, — тоді поле лишилось.
  picker?.remove()
  const input = document.createElement("input")
  picker = input
  input.type = "file"
  input.accept = accept
  input.hidden = true
  document.body.append(input)
  return new Promise((resolve) => {
    const done = () => {
      input.remove()
      resolve(input.files?.[0] ?? null)
    }
    input.addEventListener("change", done)
    input.addEventListener("cancel", done)
    input.click()
  })
}

/** Сайт: вибір файлу через браузер, збереження — завантаженням. */
export const webHost: EditorHost = {
  kind: "web",
  open: async (steps) => {
    const file = await pickFile(OPEN_ACCEPT)
    // Помилку (не той файл) показує редактор.
    return file && { doc: await openFile(file, steps), name: file.name }
  },
  openDropped: async (file, steps) => ({ doc: await openFile(file, steps), name: file.name }),
  save: async (doc) => {
    await exportDoc(doc, "nota")
    return { name: `${doc.meta.title}.nota` }
  },
  exportAs: (doc, kind) => exportDoc(doc, kind),
}
