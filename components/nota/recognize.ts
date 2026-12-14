"use client"

/**
 * Розпізнавання PDF і картинок у редакторі (сайт і програма Nota): файл іде на сервер
 * сайту (/api/nota/recognize), там його читає Audiveris, а редактор чекає й показує хід
 * (підписка onScanStatus) — і відкриває готові ноти, ніби це звичайний файл.
 */
import { cancelExact, readExactInBrowser } from "./exact-pdf"
import { parseNota, stringifyNota } from "@/lib/nota/nota-json"
import { mxlToNota } from "@/lib/nota/omr-join"
import type { BookTempo, BookWord } from "@/lib/nota/omr-book"
import { finishRecognized } from "@/lib/nota/omr-finish"
import { countNoteHeads } from "@/lib/nota/original-check"
import type { PdfOriginal } from "@/lib/nota/pdf-text"
import type { NotaDoc } from "@/lib/nota/types"

/**
 * Програма на комп'ютері (desktop/src/main/omr.ts) уміє розпізнавати сама, якщо встановлено
 * доповнення «Розпізнавання без інтернету»; інакше каже «через сайт» (чи людина скасувала).
 */
type LocalOmr = {
  recognize: (req: { name: string; data: Uint8Array; lang?: string; dpi?: number }) => Promise<{ mxl: Uint8Array[]; original?: PdfOriginal | null; skippedPages?: number[]; large?: boolean; chunks?: boolean; tempos?: BookTempo[]; words?: BookWord[] } | { nota: string; remarks?: string[]; skipped?: string[] } | { via: "site" } | { cancelled: true }>
  recognizeCancel: () => void
  onRecognizeProgress?: (cb: (p: { sheet: number; total: number; eta?: number }) => void) => () => void
}

/** Ноти, розпізнані на комп'ютері: файли MusicXML і що до них додано. */
type MxlReply = Extract<Awaited<ReturnType<LocalOmr["recognize"]>>, { mxl: Uint8Array[] }>

function localOmr(): LocalOmr | null {
  const bridge = (globalThis as { nota?: Partial<LocalOmr> }).nota
  return bridge?.recognize && bridge.recognizeCancel ? (bridge as LocalOmr) : null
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
 * комп'ютері, desktop/src/main/scan.ts); «scan» — розпізнано зі скану (Audiveris у програмі чи на сайті): помилки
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

/** Сторінок у PDF — для оцінки часу (грубо, як на сервері). */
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
  phase: "upload" | "queued" | "running"
  /** Скільки інших файлів попереду. */
  ahead: number
  pages: number
  /** Орієнтовно секунд до кінця. */
  eta: number
  /** Скільки секунд уже минуло. */
  elapsed: number
  /** Яку сторінку читають зараз (коли відомо). */
  sheet?: number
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

/** Перестати чекати (сервер допрацює сам, але ноти вже нікуди не підуть). */
export function cancelScan() {
  cancelled?.()
}

/**
 * Куди надсилати файл. Сайт — сам на себе. Програма для комп'ютера живе за адресою app://nota
 * і розпізнавання в неї немає — надсилає на сайт церкви.
 */
function base(): string {
  return typeof location !== "undefined" && location.protocol === "app:" ? "https://baptist.com.ua" : ""
}

type Reply = { id?: string; status?: string; ahead?: number; pages?: number; eta?: number; error?: string; doc?: NotaDoc }

export async function recognizeScan(file: File): Promise<NotaDoc> {
  const local = localOmr()
  if (local) {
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
      emit({ name: file.name, phase: "running", ahead: 0, pages: at?.total ?? pages, sheet: at?.sheet, eta: Math.max(5, Math.round(eta)), elapsed })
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
      const reply = await local.recognize({ name: file.name, data, lang })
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
          const again = await local.recognize({ name: file.name, data, lang, dpi: 400 })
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
      if ("cancelled" in reply) throw new Error("Розпізнавання скасовано")
      // «через сайт» — далі звичайним шляхом.
    } finally {
      unwatch?.()
      if (timer) clearInterval(timer)
      cancelled = null
      emit(null)
    }
  }
  // Сайт без програми: PDF, набраний у нотній програмі (ноти церкви), спершу читається точно, за набором, — у цьому
  // ж браузері, без сервера (exact-pdf.ts). Скан, фото чи PDF, якого сканер не знає, — як і раніше, на сервер.
  // У програмі для комп'ютера це робить її власний сканер (вище), і вибір людини («розпізнати звичайним способом») — її.
  if (!local && /\.pdf$/i.test(file.name)) {
    emit({ name: file.name, phase: "running", ahead: 0, pages: 1, eta: 15, elapsed: 0 })
    cancelled = () => cancelExact()
    try {
      const exact = await readExactInBrowser(file)
      if (exact) {
        lastSource = "exact"
        lastRemarks = exact.noteIssues
        lastSkipped = exact.skipped
        return exact.doc
      }
    } finally {
      cancelled = null
      emit(null)
    }
  }
  return recognizeRemote(file)
}

async function recognizeRemote(file: File): Promise<NotaDoc> {
  const started = Date.now()
  const status = (phase: ScanStatus["phase"], r: Reply = {}) =>
    emit({ name: file.name, phase, ahead: r.ahead ?? 0, pages: r.pages ?? 1, eta: r.eta ?? 0, elapsed: Math.round((Date.now() - started) / 1000) })
  let stop = false
  const abort = new Promise<never>((_, reject) => {
    cancelled = () => {
      stop = true
      reject(new Error("Розпізнавання скасовано"))
    }
  })
  const run = async (): Promise<NotaDoc> => {
    status("upload")
    const form = new FormData()
    form.append("file", file, file.name)
    const lang = pageLang()
    if (lang) form.append("lang", lang)
    let res: Response
    try {
      res = await fetch(`${base()}/api/nota/recognize`, { method: "POST", body: form })
    } catch {
      throw new Error("Немає зв'язку із сайтом — розпізнавання працює лише з інтернетом")
    }
    let reply = (await res.json().catch(() => ({}))) as Reply
    if (!res.ok || !reply.id) throw new Error(reply.error || `Сервер відповів ${res.status}`)
    const id = reply.id
    let misses = 0
    while (!stop) {
      status(reply.status === "running" ? "running" : "queued", reply)
      await new Promise((r) => setTimeout(r, 2500))
      if (stop) break
      try {
        const r = await fetch(`${base()}/api/nota/recognize/${id}`, { cache: "no-store" })
        const next = (await r.json().catch(() => ({}))) as Reply
        if (r.status === 404) throw new Error(next.error || "Завдання загубилось — відкрийте файл ще раз")
        if (!r.ok) throw new Error(next.error || `Сервер відповів ${r.status}`)
        reply = next
        misses = 0
      } catch (err) {
        // Сайт на хвилинку недоступний (оновлення) — чекаємо далі, але недовго.
        if (err instanceof TypeError && ++misses < 40) continue
        throw err
      }
      if (reply.status === "error") throw new Error(reply.error || "Не вдалося розпізнати")
      if (reply.status === "done" && reply.doc) {
        const doc = parseNota(stringifyNota(reply.doc))
        lastSource = "scan"
        return doc
      }
    }
    throw new Error("Розпізнавання скасовано")
  }
  try {
    return await Promise.race([run(), abort])
  } finally {
    stop = true
    cancelled = null
    emit(null)
  }
}
