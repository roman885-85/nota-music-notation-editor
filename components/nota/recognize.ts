"use client"

/**
 * Розпізнавання PDF і картинок у редакторі (сайт і програма Nota). Усе рахує пристрій, на якому відкрито файл: PDF,
 * набраний у нотній програмі, читається точно (exact-pdf.ts, у програмі — desktop/src/main/scan.ts), скан і фото —
 * розпізнаються у фоновому потоці сторінки (scan-here.ts). У програмі ще може лишитися попереднє розпізнавання, Audiveris
 * (desktop/src/main/omr.ts), — ним можна прочитати, доки нового не завантажено. Редактор показує хід (підписка
 * onScanStatus) і відкриває готові ноти, ніби це звичайний файл.
 */
import { cancelExact, readExactInBrowser } from "./exact-pdf"
import { cancelHere, HereError, hereMissing, type HereProgress, readHere } from "./scan-here"
import { parseNota } from "@/lib/nota/nota-json"
import { mxlToNota } from "@/lib/nota/omr-join"
import type { BookTempo, BookWord } from "@/lib/nota/omr-book"
import { finishRecognized } from "@/lib/nota/omr-finish"
import { countNoteHeads } from "@/lib/nota/original-check"
import type { PdfOriginal } from "@/lib/nota/pdf-text"
import type { NotaDoc } from "@/lib/nota/types"

/** Читає сама сторінка: скільки байтів розпізнавання програмі ще завантажити і чи є в неї попереднє, Audiveris. */
type ReadHere = { via: "here"; missing: number; old: boolean }

/** Програма на комп'ютері (window.nota): читає PDF за набором і Audiveris чи каже, що читатиме сторінка. */
type LocalOmr = {
  recognize: (req: { name: string; data: Uint8Array; lang?: string; dpi?: number; old?: boolean }) => Promise<{ mxl: Uint8Array[]; original?: PdfOriginal | null; skippedPages?: number[]; large?: boolean; chunks?: boolean; tempos?: BookTempo[]; words?: BookWord[] } | { nota: string; remarks?: string[]; skipped?: string[] } | ReadHere | { cancelled: true }>
  recognizeCancel: () => void
  onRecognizeProgress?: (cb: (p: { sheet: number; total: number; eta?: number }) => void) => () => void
  addons: {
    install: (ids: string[]) => Promise<{ id: string; error?: string }[]>
    cancel: () => void
    onProgress: (cb: (p: { id: string; share: number }) => void) => () => void
  }
}

/** Ноти, розпізнані на комп'ютері: файли MusicXML і що до них додано. */
type MxlReply = Extract<Awaited<ReturnType<LocalOmr["recognize"]>>, { mxl: Uint8Array[] }>

function localOmr(): LocalOmr | null {
  const bridge = (globalThis as { nota?: Partial<LocalOmr> }).nota
  return bridge?.recognize && bridge.recognizeCancel && bridge.addons ? (bridge as LocalOmr) : null
}

/**
 * Мова сторінки (сайт пише її в <html lang>, програма — мовою свого меню): мова твору
 * невідома, а людина найчастіше відкриває ноти своєю мовою. За нею вибираються мови
 * розпізнавання слів і виправлення тексту після нього (lib/nota/omr-lang.ts).
 */
function pageLang(): string | undefined {
  const l = typeof document !== "undefined" ? document.documentElement.lang.slice(0, 2).toLowerCase() : ""
  return l === "uk" || l === "ru" || l === "en" ? l : undefined
}

/**
 * Звідки взялися ноти останнього розпізнаного файлу: «exact» — PDF прочитано точно, за набором (програма на
 * комп'ютері, desktop/src/main/scan.ts); «scan» — розпізнано зі скану: помилки
 * можливі, ноти варто звірити з оригіналом. Редактор показує це одразу після відкриття (openedNotice).
 */
let lastSource: "exact" | "scan" | null = null
/** Місця в нотах і їхньому вигляді, які сканер просить перевірити в точно прочитаному PDF (порожньо — без зауважень). */
let lastRemarks: string[] = []
/** Надписи й знаки гри, які не ввійшли в ноти (пріоритет 3): пропущено із зауваженнями. */
let lastSkipped: string[] = []
/** Сторінки, які не ввійшли в розпізнані ноти: без нотоносців (обкладинка) чи нечитані. */
let lastSkippedPages: number[] = []

/** Повідомлення «Відкрито: …» з поясненням, звідки ноти (одноразово: джерело забирається). */
export function openedNotice(name: string, t: (text: string, vars?: Record<string, string | number>) => string): { text: string; long?: boolean } {
  const src = lastSource
  const remarks = lastRemarks
  const skipped = lastSkipped
  const pages = lastSkippedPages
  lastSource = null
  lastRemarks = []
  lastSkipped = []
  lastSkippedPages = []
  const few = (list: string[]) => list.slice(0, 3).join("; ") + (list.length > 3 ? "…" : "")
  if (src === "exact" && remarks.length) {
    const text = t("Відкрито: {a} — прочитано за набором PDF, але є місця для перевірки: {b}", { a: name, b: few(remarks) })
    return { text: skipped.length ? t("{a}; пропущено (надписи й знаки гри): {b}", { a: text, b: few(skipped) }) : text, long: true }
  }
  if (src === "exact" && skipped.length) return { text: t("Відкрито: {a} — прочитано за набором PDF; пропущено (надписи й знаки гри): {b}", { a: name, b: few(skipped) }), long: true }
  if (src === "exact") return { text: t("Відкрито: {a} — прочитано за набором PDF, точно", { a: name }) }
  if (src === "scan") {
    const text = t("Відкрито: {a} — розпізнано зі скану: звірте ноти з оригіналом", { a: name })
    return { text: pages.length ? t("{a}. Сторінки без нот пропущено: {b}", { a: text, b: pages.join(", ") }) : text, long: true }
  }
  return { text: t("Відкрито: {a}", { a: name }) }
}

/** Сторінок у PDF — для оцінки часу (грубо). */
function pdfPages(bytes: Uint8Array): number {
  const text = new TextDecoder("latin1").decode(bytes)
  return Math.max(1, text.match(/\/Type\s*\/Page(?![a-z])/g)?.length ?? 0)
}

/** На комп'ютері сторінка розпізнається приблизно за хвилину (залежить від комп'ютера). */
const LOCAL_SEC_PER_PAGE = 60

export const SCAN_ACCEPT = ".pdf,.png,.jpg,.jpeg,.tif,.tiff"
export const SCAN_RE = /\.(pdf|png|jpe?g|tiff?|bmp|gif|webp)$/i

export type ScanStatus = {
  name: string
  /**
   * ask — перед першим разом: чи завантажувати файли розпізнавання (size байтів); load — вони завантажуються; running —
   * ноти читаються.
   */
  phase: "ask" | "load" | "running"
  pages: number
  /** Орієнтовно секунд до кінця (0 — ще невідомо). */
  eta: number
  /** Скільки секунд уже минуло. */
  elapsed: number
  /** Яку сторінку читають зараз (коли відомо). */
  sheet?: number
  /** Яку частку вже зроблено (0…1); без неї — за часом. */
  share?: number
  /** Файли розпізнавання: скільки байтів завантажити і скільки вже є. */
  size?: number
  loaded?: number
  /** ask: у програмі є попереднє розпізнавання — можна прочитати ним, без завантаження. */
  old?: boolean
  /** Читає ця сторінка сама: файл нікуди не надсилається. */
  here?: boolean
}

type Listener = (s: ScanStatus | null) => void
const listeners = new Set<Listener>()
let cancelled: (() => void) | null = null

/** Хід розпізнавання: null — нічого не розпізнається. */
export function onScanStatus(listener: Listener): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

function emit(s: ScanStatus | null) {
  for (const l of listeners) l(s)
}

/** Спинити розпізнавання (чи не завантажувати його файлів). */
export function cancelScan() {
  cancelled?.()
}

let answered: ((download: boolean) => void) | null = null
/** Відповідь на phase «ask»: завантажити розпізнавання чи прочитати попереднім. */
export function answerScan(download: boolean) {
  answered?.(download)
}

/** Людина скасувала сама — це не помилка. */
export const SCAN_CANCELLED = "Розпізнавання скасовано"

export async function recognizeScan(file: File): Promise<NotaDoc> {
  const local = localOmr()
  if (!local) return (await exactHere(file)) ?? (await recognizeHere(file))!
  const reply = await askProgram(local, file)
  if (!("via" in reply)) return reply
  return (await recognizeHere(file, { local, ...reply })) ?? ((await askProgram(local, file, true)) as NotaDoc)
}

/** Програма: PDF за набором, Audiveris (old — читати саме ним) — або «читає сторінка». */
async function askProgram(local: LocalOmr, file: File, old = false): Promise<NotaDoc | ReadHere> {
  const data = new Uint8Array(await file.arrayBuffer())
  const pages = /\.pdf$/i.test(file.name) ? pdfPages(data) : 1
  const started = Date.now()
  let at: { sheet: number; total: number; eta?: number; when: number } | null = null
  const tick = () => {
    const elapsed = Math.round((Date.now() - started) / 1000)
    // Програма сама каже, скільки чекати (знає, скільки процесів читають і скільки йшла кожна справжня сторінка;
    // lib/nota/omr-sheets.ts progressPool) — від її слова відлічуємо. Старша програма — за темпом прочитаних.
    const eta =
      at?.eta !== undefined
        ? at.eta - (Date.now() - at.when) / 1000
        : at && at.sheet > 1
          ? (elapsed / (at.sheet - 1)) * (at.total - at.sheet + 1)
          : pages * LOCAL_SEC_PER_PAGE - elapsed
    emit({ name: file.name, phase: "running", pages: at?.total ?? pages, sheet: at?.sheet, eta: Math.max(5, Math.round(eta)), elapsed })
  }
  const unwatch = local.onRecognizeProgress?.((p) => {
    at = { ...p, when: Date.now() }
    tick()
  })
  let timer: ReturnType<typeof setInterval> | null = null
  cancelled = () => local.recognizeCancel()
  try {
    tick()
    timer = setInterval(tick, 1000)
    const lang = pageLang()
    const reply = await local.recognize({ name: file.name, data, lang, old })
    // PDF прочитано точно, за набором (desktop/src/main/scan.ts): документ готовий, доводити не треба.
    if ("nota" in reply) {
      const doc = parseNota(reply.nota)
      lastSource = "exact"
      lastRemarks = reply.remarks ?? []
      lastSkipped = reply.skipped ?? []
      return doc
    }
    if ("mxl" in reply) {
      // Текстовий шар набраного PDF (програма читає його сама): розмір на початку — надрукований,
      // склади — звірені з надрукованими, інструменти — за підписами партій; як у черзі «Нот».
      const original = reply.original ?? null
      const times = original?.startTime ? original.times?.map((t) => t.text) : undefined
      // Шматки великої партитури (кілька процесів разом) і темп із книги розпізнавання — у mxlToNota (lib/nota/omr-join.ts).
      const toDoc = (r: MxlReply) =>
        mxlToNota(r.mxl.map((m) => m.buffer.slice(m.byteOffset, m.byteOffset + m.byteLength) as ArrayBuffer), file.name, { lang, times, chunks: r.chunks, tempos: r.tempos, words: r.words })
      let doc = await toDoc(reply)
      // Загублено понад 12 % надрукованих нот (густий запис) — удруге з 400 dpi і беремо ближче до
      // надрукованого, як на сайті (lib/nota-convert.ts; п. 58, 65).
      const printed = original?.noteHeads ?? 0
      // Великі аркуші вже читались із 400 dpi (lib/nota/omr-sheets.ts largePageArgs) — удруге нічого не дасть.
      if (!reply.large && printed >= 30 && countNoteHeads(doc) < printed * 0.88 && pages <= 12) {
        const again = await local.recognize({ name: file.name, data, lang, dpi: 400, old })
        if ("mxl" in again) {
          const second = await toDoc(again)
          if (Math.abs(countNoteHeads(second) / printed - 1) < Math.abs(countNoteHeads(doc) / printed - 1)) doc = second
        }
      }
      const done = finishRecognized(doc, original).doc
      lastSource = "scan"
      lastSkippedPages = reply.skippedPages ?? []
      return done
    }
    if ("cancelled" in reply) throw new Error(SCAN_CANCELLED)
    return reply
  } finally {
    unwatch?.()
    if (timer) clearInterval(timer)
    cancelled = null
    emit(null)
  }
}

/** Сайт: PDF, набраний у нотній програмі (ноти церкви), читається точно, за набором; null — це не такий PDF. */
async function exactHere(file: File): Promise<NotaDoc | null> {
  if (!/\.pdf$/i.test(file.name)) return null
  emit({ name: file.name, phase: "running", pages: 1, eta: 15, elapsed: 0 })
  let stopped = false
  cancelled = () => {
    stopped = true
    cancelExact()
  }
  try {
    const exact = await readExactInBrowser(file)
    if (stopped) throw new Error(SCAN_CANCELLED)
    if (!exact) return null
    lastSource = "exact"
    lastRemarks = exact.noteIssues
    lastSkipped = exact.skipped
    return exact.doc
  } finally {
    cancelled = null
    emit(null)
  }
}

/** Чому файл не відкрився — далі «Не вдалося відкрити файл: …» (редактор перекладає). */
const WHY: Record<HereError["kind"], string> = {
  "no-music": "нот у ньому не знайдено — можливо, скан заблідий або це не ноти",
  unreadable: "він пошкоджений або захищений паролем",
  "too-large": "він завеликий — розділіть його на частини або зменште картинку",
  download: "не вдалося завантажити розпізнавання — перевірте інтернет і спробуйте ще раз",
  memory: "на цьому пристрої замало пам'яті, щоб прочитати ноти, — спробуйте на комп'ютері",
  old: "цей браузер застарий для розпізнавання нот — оновіть його або відкрийте сайт в іншому",
  failed: "ноти в ньому не вдалося розпізнати",
  cancelled: SCAN_CANCELLED,
}

/**
 * Скан чи фото — у цьому ж вікні (scan-here.ts). Файли розпізнавання (близько вісімдесяти мегабайтів) завантажуються раз,
 * із дозволу людини: на сайті їх тримає браузер, програма бере їх доповненням. null — людина вибрала прочитати попереднім
 * розпізнаванням програми.
 */
async function recognizeHere(file: File, program?: ReadHere & { local: LocalOmr }): Promise<NotaDoc | null> {
  let status: ScanStatus = { name: file.name, phase: "running", pages: 1, eta: 0, elapsed: 0, here: true }
  const show = (next: Partial<ScanStatus>) => {
    status = { ...status, ...next }
    emit(status)
  }
  /** Коли почали саме читати і яку частку файлу прочитано. */
  let from = Date.now()
  let share = 0
  const tick = () => {
    if (status.phase !== "running") return
    const elapsed = (Date.now() - from) / 1000
    show({ elapsed: Math.round(elapsed), share, eta: share > 0.04 ? Math.max(1, Math.round((elapsed / share) * (1 - share))) : 0 })
  }
  const reading = () => {
    if (status.phase !== "running") from = Date.now()
    show({ phase: "running" })
  }
  const progress = (p: HereProgress) => {
    // У програмі ці файли вже на диску.
    if (p.type === "load") return program ? undefined : p.done < p.total ? show({ phase: "load", size: p.total, loaded: p.done }) : reading()
    reading()
    share = Math.max(share, (p.page - 1 + p.part) / p.pages)
    show({ pages: p.pages, sheet: p.page })
    tick()
  }
  cancelled = cancelHere
  const timer = setInterval(tick, 1000)
  try {
    show({})
    const missing = program ? program.missing : await hereMissing()
    if (missing) {
      if (!(await permission(() => show({ phase: "ask", size: missing, old: !!program?.old })))) return null
      show({ phase: "load", size: missing, loaded: 0 })
      if (program) await download(program.local, (part) => show({ loaded: part * missing }))
    }
    if (program) reading()
    cancelled = cancelHere
    const { xml, large, original, pages, skipped } = await readHere(file, progress)
    const encoder = new TextEncoder()
    const doc = await mxlToNota(
      xml.map((x) => encoder.encode(x).buffer as ArrayBuffer),
      file.name,
      { lang: pageLang(), chunks: large, times: original?.startTime ? original.times?.map((t) => t.text) : undefined },
    )
    const done = finishRecognized(doc, original).doc
    lastSource = "scan"
    lastSkippedPages = pages.length + skipped.length > 1 ? skipped : []
    return done
  } catch (error) {
    if (!(error instanceof HereError)) throw error
    if (error.kind !== "cancelled") console.warn(`Розпізнавання: ${error.kind}`, error.message)
    throw new Error(WHY[error.kind])
  } finally {
    clearInterval(timer)
    cancelled = null
    answered = null
    emit(null)
  }
}

/** Дочекатися відповіді: true — завантажити розпізнавання, false — прочитати попереднім; «Скасувати» — помилка. */
function permission(ask: () => void): Promise<boolean> {
  return new Promise((answer, no) => {
    answered = answer
    cancelled = () => no(new HereError("cancelled"))
    ask()
  })
}

/** Програма завантажує розпізнавання доповненням — те саме, що й у вікні «Доповнення». */
async function download(local: LocalOmr, onShare: (share: number) => void): Promise<void> {
  let stopped = false
  cancelled = () => {
    stopped = true
    local.addons.cancel()
  }
  const unwatch = local.addons.onProgress((p) => p.id === "reader" && onShare(p.share))
  try {
    const [result] = await local.addons.install(["reader"])
    if (stopped) throw new HereError("cancelled")
    // Причину програма вже переклала.
    if (result?.error) throw new Error(result.error)
  } finally {
    unwatch()
  }
}
