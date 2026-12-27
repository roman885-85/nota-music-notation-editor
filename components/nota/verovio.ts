"use client"

/**
 * Малювання нот рушієм Verovio в окремому потоці (public/verovio/nota-worker-1.js).
 * Рушій — 7 МБ; вантажиться лише на сторінках з нотами Nota, один раз на
 * вкладку, і не проходить через збирання Next (на сервері сайту збирання впирається в
 * пам'ять).
 */

const WORKER_URL = "/verovio/nota-worker-2.js"

let worker: Worker | null = null
let seq = 0
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(WORKER_URL)
  worker.onmessage = (event: MessageEvent<{ id: number; error?: string }>) => {
    const p = pending.get(event.data.id)
    if (!p) return
    pending.delete(event.data.id)
    if (event.data.error) p.reject(new Error(event.data.error))
    else p.resolve(event.data)
  }
  worker.onerror = (event) => {
    for (const p of pending.values()) p.reject(new Error(event.message || "Verovio не завантажився"))
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

function call<T>(msg: Record<string, unknown>): Promise<T> {
  const id = ++seq
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    getWorker().postMessage({ ...msg, id })
  })
}

export type RenderOptions = {
  /** Ширина сторінки в пікселях екрана (ноти переносяться по рядках під неї). */
  width: number
  /** Масштаб у відсотках (40 — дрібно, 60 — крупно). */
  scale?: number
  /** Рядки нот один під одним, кожен своїм рисунком (на екрані), чи сторінки A4 (друк). */
  paged?: boolean
  /** Щільніше між рядками — для телефона. */
  compact?: boolean
  /**
   * «Рядки як у нотах» (components/nota/view-prefs.ts): ставити всі записані переноси (<sb/>), а рядок, ширший за
   * сторінку, переносити самому — Verovio breaks "smart" з порогом 0. Перевірено 26.11 на 12 тактах із переносами після
   * 2-го, 5-го й 8-го: 2-3-3-4 і на 1500 px, і на 700 px («auto» дає 10-2 і 4-5-3); 10 тактів в одному записаному рядку на
   * 700 px — 4-5-1-2 («line» тримав би всі 10 у рядку, стискаючи ноти, з попередженням про ширину).
   */
  lines?: boolean
}

/** Найменший розмір нот, до якого «Рядки як у нотах» зменшують, щоб записаний рядок уліз (далі — переносить сам). */
export const LINES_MIN_SCALE = 0.7

/**
 * «Рядки як у нотах»: ширини записаних рядків у одиницях Verovio — щоб зменшити ноти й рядок уліз цілком (власник 26.11:
 * «да, делай» — у вузькій колонці рядок із 4 тактів розпадався на 3 + 1). Замір: усі такти одним рядком без розтягування
 * (breaks "none", сторінка під вміст) — права риска кожного такту дає його природну ширину; рядки — між <sb/>/<pb/>
 * у MEI. Для першого рядка враховано назву партії й розмір, для решти — ключ і ключові знаки (на скільки перший такт
 * ширший за звичайний). null — переносів немає (зменшувати нічого) або замір не вдався.
 */
async function lineWidths(mei: string, text: Record<string, unknown>): Promise<number[] | null> {
  const counts: number[] = []
  let n = 0
  for (const m of mei.matchAll(/<measure\b|<sb\b|<pb\b/g)) {
    if (m[0] === "<measure") n++
    else if (n) {
      counts.push(n)
      n = 0
    }
  }
  if (n) counts.push(n)
  if (counts.length < 2) return null
  const res = await call<{ pages: string[] }>({
    cmd: "render",
    data: mei,
    // Слова й шрифт — ті самі, що в остаточному малюванні: від них залежить ширина тактів.
    options: { ...text, breaks: "none", adjustPageWidth: true, adjustPageHeight: true, pageWidth: 100000, pageHeight: 60000, scale: 100, pageMarginLeft: 0, pageMarginRight: 0, pageMarginTop: 0, pageMarginBottom: 0, header: "none", footer: "none", breaksSmartSb: 0.66 },
  })
  const svg = res.pages[0] ?? ""
  // У рушії ввімкнено svgHtml5: у кожного елемента й data-class="…", і class="…" — рахуємо лише class.
  // Права риска кожного такту (координати в SVG Verovio — у десятих частках одиниці).
  const rights = svg
    .split(/(?<!data-)class="measure"/)
    .slice(1)
    .map((part) => {
      for (const g of part.split(/(?<!data-)class="barLine"/).slice(1)) {
        const m = /<path d="M(\d+) (\d+) L(\d+) (\d+)"/.exec(g)
        if (m && m[1] === m[3]) return Number(m[1]) / 10
      }
      return NaN
    })
  if (rights.length !== counts.reduce((a, b) => a + b, 0) || rights.some((x) => !Number.isFinite(x))) return null
  const widths = rights.map((r, k) => r - (k ? rights[k - 1] : 0))
  const typical = [...widths.slice(1)].sort((a, b) => a - b)[Math.floor((widths.length - 1) / 2)] ?? widths[0]
  // Ключ із ключовими знаками на початку кожного рядка (і розмір — на першому): те, на що перший такт ширший за звичайний.
  const head = Math.max(0, widths[0] - typical)
  const out: number[] = []
  let k = 0
  for (const cnt of counts) {
    out.push(rights[k + cnt - 1] - (k ? rights[k - 1] : 0) + (k ? head : 0))
    k += cnt
  }
  return out
}

/** Вигляд SVG, слова й шрифт — однакові для заміру рядків і для малювання. */
function textOptions(opts: RenderOptions): Record<string, unknown> {
  return {
    svgViewBox: true,
    svgHtml5: true,
    lyricSize: opts.compact ? 5 : 4.5,
    // Помітний пробіл між словами: за звичайного (1.2) на телефоні сусідні слова зливались.
    lyricWordSpace: 1.8,
    font: "Leipzig",
  }
}

/** Скільки рядків (систем) намальовано на всіх сторінках. */
const systemCount = (pages: string[]) => pages.reduce((n, svg) => n + svg.split(/(?<!data-)class="system"/).length - 1, 0)

/** MEI → рисунки SVG: сторінки A4 (paged) або рядки нот. */
export async function renderMei(mei: string, opts: RenderOptions): Promise<string[]> {
  // «Рядки як у нотах»: спершу зменшити ноти (до LINES_MIN_SCALE), щоб записані рядки влізли цілком. Рядок, якому не
  // вистачить і найменшого розміру, у розрахунок не йде (переноситься сам) — інакше один довгий рядок зменшував би все.
  let shrink = 1
  let verify = 0
  if (opts.lines) {
    const content = opts.paged ? 2100 - 200 : Math.max(500, Math.round((opts.width * 100) / (opts.scale ?? 45))) - 40
    const widths = await lineWidths(mei, textOptions(opts))
    if (widths) {
      // 8 % запасу: природна ширина з виміру менша, ніж потрібна рядку в остаточному розкладі (замір 26.11: рядок із
      // 8 тактів за розрахунком влазив на 0,75, а насправді — лише на 0,70).
      const need = widths.map((w) => content / (w * 1.08))
      const fitting = need.filter((f) => f >= LINES_MIN_SCALE)
      if (fitting.length) shrink = Math.min(1, ...fitting)
      // Перевірка після малювання — лише коли влізти мають усі рядки (тоді рядків має бути стільки, скільки записано).
      if (fitting.length === need.length) verify = widths.length
    }
  }
  for (let attempt = 0; ; attempt++) {
    const pages = await renderOnce(mei, opts, shrink)
    if (!verify || attempt >= 4 || shrink <= LINES_MIN_SCALE || systemCount(pages) <= verify) return pages
    // Якийсь записаний рядок усе ж розпався — ще трохи менші ноти.
    shrink = Math.max(LINES_MIN_SCALE, shrink * 0.95)
  }
}

async function renderOnce(mei: string, opts: RenderOptions, shrink: number): Promise<string[]> {
  const scale = Math.round((opts.scale ?? 45) * shrink)
  // Verovio міряє сторінку у своїх одиницях: ширина / масштаб * 100.
  const pageWidth = Math.max(500, Math.round((opts.width * 100) / scale))
  const spacing = opts.compact ? 10 : 14
  // Рушій у потоці пам'ятає попередні налаштування — тож обидва варіанти задають усе явно
  // (інакше після показу на екрані друк обрізав висоту сторінки й ноти з'їжджали на середину аркуша).
  const options: Record<string, unknown> = opts.paged
    ? {
        pageWidth: Math.round(2100 / shrink),
        pageHeight: Math.round(2970 / shrink),
        scale: Math.round(100 * shrink),
        adjustPageHeight: false,
        breaks: opts.lines ? "smart" : "auto",
        pageMarginLeft: Math.round(100 / shrink),
        pageMarginRight: Math.round(100 / shrink),
        pageMarginTop: Math.round(80 / shrink),
        pageMarginBottom: Math.round(80 / shrink),
        header: "auto",
        footer: "none",
      }
    : {
        pageWidth,
        scale,
        adjustPageHeight: true,
        breaks: opts.lines ? "smart" : "auto",
        pageMarginLeft: 20,
        pageMarginRight: 20,
        pageMarginTop: 30,
        // Разом із верхнім полем наступного рядка — та сама відстань між рядками, що й на спільному аркуші (одиниця
        // відстаней Verovio — половина проміжку між лінійками, 9).
        pageMarginBottom: spacing * 9 - 30,
        header: "none",
        footer: "none",
        // Кожен рядок нот — окремим рисунком (сторінка нижча за рядок: Verovio ставить на неї рівно один, а висоту
        // підганяє під нього). Одним рисунком на всю п'єсу партитура на 34 партії гальмувала: на кожну зміну кольору
        // ноти браузер перебирав 43 тисячі елементів, а так — лише рядок, що на екрані (27.12; .nota-page у nota.css).
        pageHeight: 100,
      }
  // Поріг явно щоразу: рушій у потоці пам'ятає попередні налаштування (0,66 — його власне типове);
  // так само adjustPageWidth — його вмикає замір рядків (lineWidths).
  options.breaksSmartSb = opts.lines ? 0 : 0.66
  options.adjustPageWidth = false
  Object.assign(options, textOptions(opts))
  options.spacingSystem = spacing
  options.justifyVertically = false
  const res = await call<{ pages: string[] }>({ cmd: "render", data: mei, options })
  return res.pages
}

/** Прогріти рушій заздалегідь (поки людина читає сторінку). */
export function warmUp(): void {
  call({ cmd: "version" }).catch(() => {})
}

/** Чужий нотний формат → MEI рушієм Verovio (далі — importMei). inputFrom — з verovioInputFormat(). */
export async function toMeiVia(data: string, inputFrom?: string): Promise<string> {
  const res = await call<{ mei: string }>({ cmd: "mei", data, options: { inputFrom: inputFrom ?? "auto" } })
  return res.mei
}
