"use client"

/**
 * Малювання нот рушієм Verovio в окремому потоці (public/verovio/nota-worker-3.js).
 * Рушій — 7 МБ; вантажиться лише на сторінках з нотами Nota, один раз на
 * вкладку, і не проходить через збирання Next (на сервері сайту збирання впирається в
 * пам'ять).
 */

const WORKER_URL = "/verovio/nota-worker-3.js"

type Reply = { id: number; error?: string; laid?: number; row?: number; svg?: string; ms?: number; done?: boolean }

type Job = {
  msg: Record<string, unknown>
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  /** Проміжні відповіді «draw»: рядків стільки-то, черговий рядок готовий. */
  on?: (r: Reply) => void
  /** Рушій зараз (чи скоро) довго думатиме над цим одним викликом, і спинити його можна лише разом із потоком. */
  deaf: boolean
}

let worker: Worker | null = null
let seq = 0
/** Завдання по черзі: робітник тримає одні ноти, тож виконує їх одне за одним — перше тут і є поточне. */
const pending = new Map<number, Job>()

function getWorker(): Worker {
  if (worker) return worker
  const w = new Worker(WORKER_URL)
  w.onmessage = (event: MessageEvent<Reply>) => {
    const reply = event.data
    const p = pending.get(reply.id)
    if (!p) return
    if (!reply.error && p.on && !reply.done) return p.on(reply)
    pending.delete(reply.id)
    if (reply.error) p.reject(new Error(reply.error))
    else p.resolve(reply)
  }
  w.onerror = (event) => {
    if (worker !== w) return
    for (const p of pending.values()) p.reject(new Error(event.message || "Verovio не завантажився"))
    pending.clear()
    w.terminate()
    worker = null
  }
  return (worker = w)
}

function send(job: Job): number {
  const id = ++seq
  pending.set(id, job)
  getWorker().postMessage({ ...job.msg, id })
  return id
}

/**
 * Завдання більше не потрібне. Розкладання великої партитури — один виклик рушія на секунди, і скасування він почує лише
 * після нього; нові ноти чекали б. Тоді швидше завести новий потік (чверть секунди), якщо інших завдань немає.
 */
function abandon(id: number): void {
  const job = pending.get(id)
  if (!job) return
  const running = pending.keys().next().value === id
  pending.delete(id)
  if (running && job.deaf && !pending.size) {
    worker?.terminate()
    worker = null
  } else worker?.postMessage({ id, cmd: "cancel" })
}

function call<T>(msg: Record<string, unknown>, signal?: AbortSignal, deaf = false): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) return reject(gone())
    const id = send({ msg, resolve: resolve as (v: unknown) => void, reject, deaf })
    signal?.addEventListener("abort", () => (abandon(id), reject(gone())), { once: true })
  })
}

const gone = () => new DOMException("Ноти вже інші", "AbortError")

// ── Скільки триватиме ──

/**
 * Швидкість рушія на цьому комп'ютері, мілісекунд на тисячу знаків MEI: розкласти й намалювати. Перший раз — припущення
 * (удвічі повільніше за Core i9), далі — з того, як було: за нею йде смужка «Готуємо ноти…» (components/nota/preparing.tsx).
 */
const SPEED_KEY = "nota:verovio-speed:v1"
let speed: { layout: number; draw: number } | null = null

function speeds(): { layout: number; draw: number } {
  if (speed) return speed
  speed = { layout: 2.6, draw: 2.3 }
  try {
    const v = JSON.parse(window.localStorage.getItem(SPEED_KEY) ?? "null") as typeof speed
    if (v && v.layout > 0.1 && v.layout < 100 && v.draw > 0.1 && v.draw < 100) speed = { layout: v.layout, draw: v.draw }
  } catch {
    /* приватне вікно — щоразу з припущення */
  }
  return speed
}

function learn(what: "layout" | "draw", ms: number, chars: number): void {
  // На малих нотах більше важить не їхній розмір, а сам запуск рушія.
  if (chars < 150_000) return
  const s = speeds()
  s[what] += ((ms / chars) * 1000 - s[what]) * 0.6
  try {
    window.localStorage.setItem(SPEED_KEY, JSON.stringify(s))
  } catch {
    /* не запам'ятаємо */
  }
}

/** Скільки мілісекунд малюватимуться ноти, у яких chars знаків MEI. */
export function drawTime(chars: number, lines = false): number {
  const s = speeds()
  const once = ((s.layout + s.draw) * chars) / 1000
  // «Рядки як у нотах»: спершу замір ширини тактів — ще одне розкладання й малювання.
  return 60 + (lines ? once * 2 : once)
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
async function lineWidths(mei: string, text: Record<string, unknown>, signal?: AbortSignal): Promise<number[] | null> {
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
  const res = await call<{ pages: string[] }>(
    {
      cmd: "render",
      data: mei,
      // Слова й шрифт — ті самі, що в остаточному малюванні: від них залежить ширина тактів.
      options: { ...text, breaks: "none", adjustPageWidth: true, adjustPageHeight: true, pageWidth: 100000, pageHeight: 60000, scale: 100, pageMarginLeft: 0, pageMarginRight: 0, pageMarginTop: 0, pageMarginBottom: 0, header: "none", footer: "none", breaksSmartSb: 0.66 },
    },
    signal,
    drawTime(mei.length) > DEAF_MS,
  )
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
    // Без відступів: на партитурі з 34 партій вони — понад половину вузлів сторінки (420 тисяч замість 170).
    svgFormatRaw: true,
    lyricSize: opts.compact ? 5 : 4.5,
    // Помітний пробіл між словами: за звичайного (1.2) на телефоні сусідні слова зливались.
    lyricWordSpace: 1.8,
    font: "Leipzig",
  }
}

/** Скільки рядків (систем) намальовано на всіх сторінках. */
const systemCount = (pages: string[]) => pages.reduce((n, svg) => n + svg.split(/(?<!data-)class="system"/).length - 1, 0)

/** Останній замір рядків: ширина вікна чи масштаб інші, а ноти ті самі — удруге не міряємо. */
let measured: { mei: string; compact: boolean; widths: number[] | null } | null = null

/**
 * «Рядки як у нотах»: спершу зменшити ноти (до LINES_MIN_SCALE), щоб записані рядки влізли цілком. Рядок, якому не
 * вистачить і найменшого розміру, у розрахунок не йде (переноситься сам) — інакше один довгий рядок зменшував би все.
 * rows — скільки рядків має вийти (0 — не перевіряти).
 */
async function fitLines(mei: string, opts: RenderOptions, signal?: AbortSignal): Promise<{ shrink: number; rows: number }> {
  const as = { shrink: 1, rows: 0 }
  if (!opts.lines) return as
  const content = opts.paged ? 2100 - 200 : Math.max(500, Math.round((opts.width * 100) / (opts.scale ?? 45))) - 40
  if (measured?.mei !== mei || measured.compact !== !!opts.compact) measured = { mei, compact: !!opts.compact, widths: await lineWidths(mei, textOptions(opts), signal) }
  const { widths } = measured
  if (!widths) return as
  // 8 % запасу: природна ширина з виміру менша, ніж потрібна рядку в остаточному розкладі (замір 26.11: рядок із
  // 8 тактів за розрахунком влазив на 0,75, а насправді — лише на 0,70).
  const need = widths.map((w) => content / (w * 1.08))
  const fitting = need.filter((f) => f >= LINES_MIN_SCALE)
  if (fitting.length) as.shrink = Math.min(1, ...fitting)
  // Перевірка після розкладання — лише коли влізти мають усі рядки (тоді рядків має бути стільки, скільки записано).
  if (fitting.length === need.length) as.rows = widths.length
  return as
}

/** Скільки разів пробувати трохи менші ноти, коли записаний рядок усе ж розпався. */
const FIT_TRIES = 4

/** MEI → рисунки SVG одразу всі: сторінки A4 (paged) або рядки нот. Ноти на екран — drawMei. */
export async function renderMei(mei: string, opts: RenderOptions): Promise<string[]> {
  let { shrink, rows } = await fitLines(mei, opts)
  for (let attempt = 0; ; attempt++) {
    const { pages } = await call<{ pages: string[] }>({ cmd: "render", data: mei, options: options(opts, shrink) })
    if (!rows || attempt >= FIT_TRIES || shrink <= LINES_MIN_SCALE || systemCount(pages) <= rows) return pages
    shrink = Math.max(LINES_MIN_SCALE, shrink * 0.95)
  }
}

export type DrawSteps = {
  /** Котрий рядок малювати першим (за ним — решта донизу, тоді ті, що вище); типово — перший. */
  first?: () => number
  /** Черговий рядок нот (з нуля) із count. */
  row: (svg: string, i: number, count: number) => void
  /** Хід: скільки мілісекунд, за розрахунком, лишилось; рядків намальовано й усього (поки ноти розкладаються — 0 з 0). */
  step: (left: number, done: number, count: number) => void
}

/** Одне завдання рушія довше за це — краще завести новий потік, ніж чекати, поки він почує скасування. */
const DEAF_MS = 900

/**
 * Ноти на екран — рядок за рядком, щойно готові: партитура на 34 партії малюється секундами, і людина бачить хід і перші
 * рядки, а не порожнє місце. Рисунки ставить на сторінку score-rows.ts.
 */
export async function drawMei(mei: string, opts: RenderOptions, on: DrawSteps, signal: AbortSignal): Promise<void> {
  on.step(drawTime(mei.length, opts.lines && !(measured?.mei === mei && measured.compact === !!opts.compact)), 0, 0)
  let { shrink, rows } = await fitLines(mei, opts, signal)
  for (let attempt = 0; ; attempt++) {
    const any = !rows || attempt >= FIT_TRIES || shrink <= LINES_MIN_SCALE
    if (await drawOnce(mei, options(opts, shrink), any ? Infinity : rows, on, signal)) return
    // Якийсь записаний рядок усе ж розпався — ще трохи менші ноти.
    shrink = Math.max(LINES_MIN_SCALE, shrink * 0.95)
  }
}

/** false — рядків вийшло більше за most: нічого не намальовано. */
function drawOnce(mei: string, options: Record<string, unknown>, most: number, on: DrawSteps, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(gone())
    const chars = mei.length
    const { layout, draw } = speeds()
    on.step(60 + ((layout + draw) * chars) / 1000, 0, 0)
    let count = 0
    /** Скільки триватиме рядок: за розрахунком і як було досі. */
    let planned = 0
    const took: number[] = []
    let last = 0
    const job: Job = {
      msg: { cmd: "draw", data: mei, options, first: on.first?.() ?? 0 },
      deaf: (layout * chars) / 1000 > DEAF_MS,
      reject,
      resolve: (r) => {
        learn("draw", (r as Reply).ms ?? 0, chars)
        resolve(true)
      },
      on: (r) => {
        if (r.laid !== undefined) {
          job.deaf = false
          learn("layout", r.ms ?? 0, chars)
          if (r.laid > most) {
            abandon(id)
            return resolve(false)
          }
          count = r.laid
          last = performance.now()
          // Комп'ютер зараз швидший чи повільніший, ніж гадали, — малюватиме так само.
          const pace = Math.min(4, Math.max(0.25, (r.ms ?? 0) / ((layout * chars) / 1000)))
          planned = ((draw * chars) / 1000 / count) * pace
          on.step(planned * count, 0, count)
        } else if (r.svg !== undefined && r.row !== undefined) {
          on.row(r.svg, r.row, count)
          const now = performance.now()
          const done = took.push(now - last)
          last = now
          // Рядки малюються нерівно (перший під довгою октавною лінією — секунду, решта — по 20 мс), тож за темп — рядок,
          // посередній за тривалістю, а не середнє; що більше намальовано, то менше важить розрахунок.
          const usual = took.slice().sort((a, b) => a - b)[done >> 1]
          const sure = done / (done + 6)
          on.step((count - done) * (usual * sure + planned * (1 - sure)), done, count)
        }
      },
    }
    const id = send(job)
    signal.addEventListener("abort", () => (abandon(id), reject(gone())), { once: true })
  })
}

/** Налаштування рушія для цих нот; shrink — на скільки зменшено ноти («Рядки як у нотах»). */
function options(opts: RenderOptions, shrink: number): Record<string, unknown> {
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
  return options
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
