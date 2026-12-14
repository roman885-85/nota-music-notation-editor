/**
 * Сторінки, на яких Audiveris спіткнувся (обкладинка чи список інструментів без нотоносців, нечитана сторінка).
 * Тоді він не виводить нічого взагалі («Error in reaching step PAGE», код 1), хоч решту сторінок прочитав і зберіг
 * у книзі .omr — з неї їх виводимо другим, коротким запуском, без повторного розпізнавання (зауваження власника
 * 13.12: оркестрова партитура на 20 сторінок з обкладинкою — 20 хвилин роботи й жодної ноти).
 *
 * Спільне для програми (desktop/src/main/omr.ts) і сайту (lib/nota-omr.ts).
 */

/** Стежить за журналом Audiveris по шматках: скільки сторінок і які не вдалися. Журнал цілком зберігати не треба. */
export function sheetWatcher(onSheet?: (sheet: number, total: number) => void) {
  let total = 0
  let current = 0
  let tail = ""
  let oom = false
  const bad = new Set<number>()
  const line = (s: string) => {
    const count = /\|\s*(\d+) sheets? in /.exec(s)
    if (count) total = Number(count[1])
    // Java забракло пам'яті: Audiveris позначає сторінку нечитаною й іде далі — це не сторінка без нот.
    if (/OutOfMemoryError/.test(s)) oom = true
    // Яку сторінку читають зараз — для ходу розпізнавання. Лише мітка рядка «[score#7]»: на початку Audiveris пише
    // «Book reaching PAGE on sheets:[#1#2…#20]», і жадібне \S* брало з неї останню сторінку — хід одразу показував
    // «Сторінка 20 з 20 · лишилось близько 1 хв», хоча читалась перша (14.12.2026).
    const at = /\[[^\]#\s]*#(\d+)\]/.exec(s)
    if (at && total && Number(at[1]) > current) onSheet?.((current = Number(at[1])), total)
    const n = /Sheet \S*#(\d+) flagged as invalid/.exec(s) ?? /\[[^\]#\s]*#(\d+)\][^|]*\|\s*Error processing stub/.exec(s)
    if (n) bad.add(Number(n[1]))
  }
  return {
    add(chunk: string) {
      const lines = (tail + chunk).split("\n")
      tail = lines.pop() ?? ""
      lines.forEach(line)
    },
    /**
     * Сторінки, які вдалися й які ні; null — пропускати нема чого (вдалися всі чи жодна). only — які сторінки читав
     * цей запуск (-sheets: шматок книги); без нього — усі.
     */
    split(only?: number[]): { good: number[]; bad: number[] } | null {
      if (tail) line(tail)
      tail = ""
      const pages = only ?? Array.from({ length: total }, (_, i) => i + 1)
      const good = pages.filter((i) => !bad.has(i))
      const failed = pages.filter((i) => bad.has(i))
      return failed.length && good.length ? { good, bad: failed } : null
    },
    /** Java забракло пам'яті (тоді «нечитані» сторінки — не без нот, а недочитані). */
    outOfMemory: () => oom,
  }
}

/**
 * Великий аркуш (партитура A3, 11×17): при звичайних 300 dpi нотоносці для Audiveris надто дрібні (крок лінійок ~12 px) —
 * з 35 нотоносців оркестрової сторінки знаходилось 19, з 400 dpi — 32 (власник 13.12). Повертає аргументи для такого
 * аркуша; для звичайної сторінки — null. Розміри — в пунктах PDF (A4 = 595×842).
 */
export function largePageArgs(widthPt: number, heightPt: number): string[] | null {
  if (!(widthPt * heightPt >= 1.5 * 595 * 842)) return null
  const inches = (widthPt / 72) * (heightPt / 72)
  const dpi = Math.min(400, Math.floor(Math.sqrt(42e6 / inches)))
  return [
    "-constant", `org.audiveris.omr.image.ImageLoading.pdfResolution=${dpi}`,
    "-constant", "org.audiveris.omr.step.LoadStep.maxPixelCount=45000000",
    // Крок розпізнавання такої сторінки триває довше за типові 2 хвилини — інакше вона випадає.
    "-constant", "org.audiveris.omr.Main.sheetStepTimeOut=1200",
  ]
}

/**
 * Скільки процесів Audiveris запускати разом (кожен — свої сторінки підряд) і скільки пам'яті Java кожному, МБ.
 * Велика партитура (аркуші понад A4, 400 dpi) читається одним процесом ~50 с на сторінку, і він бере 1–1,5 ядра:
 * 20 сторінок — 16 хв (власник 14.12.2026: «долго идет распознавание»). Сторінка 11×17 при 400 dpi бере до 2 ГБ
 * пам'яті (заміряно 14.12: найгустіша — 1,96 ГБ із -Xmx2048m) — процесів стільки, скільки вміщає пам'ять (8 ГБ
 * лишаємо системі, програмі й іншим програмам), не більше одного на 4 потоки процесора. 16 ГБ, 10 ядер — 3 процеси,
 * ~6 хв замість 16.
 */
export function omrWorkers(pages: number, large: boolean, totalMb: number, cpus: number): { count: number; heapMb: number } {
  const single = Math.max(1024, Math.min(4096, Math.floor(totalMb / 2)))
  if (!large || pages < 6) return { count: 1, heapMb: single }
  const count = Math.max(1, Math.min(Math.floor((totalMb - 8192) / 2600), Math.floor(cpus / 4), Math.ceil(pages / 3), 6))
  return { count, heapMb: count > 1 ? 2304 : single }
}

/** Сторінки 1…pages — на count шматків підряд, майже порівну. */
export function pageChunks(pages: number, count: number): number[][] {
  const out: number[][] = []
  let from = 1
  for (let k = 0; k < count; k++) {
    const size = Math.floor(pages / count) + (k < pages % count ? 1 : 0)
    if (size) out.push(Array.from({ length: size }, (_, i) => from + i))
    from += size
  }
  return out
}

/**
 * Хід кількох процесів разом: скільки сторінок уже прочитано (у кожного процесу — всі, крім тієї, що читається
 * зараз) і скільки ще чекати. Сторінці програми — «сторінка X з Y», де X — наступна за прочитаними.
 * Час — за справжніми сторінками: сторінка, прочитана швидше за 5 с (обкладинка, порожня), у середнє не йде —
 * раніше перші 80 с обкладинка за 2 с «показувала» швидкість, і оцінка росла з 12 до 25 хв (заміряно 14.12).
 * Чекати — скільки треба найповільнішому процесу: його непрочитані сторінки на середній час сторінки, мінус те,
 * що вже пішло на поточну. guessSec — час сторінки, поки жодна справжня не дочитана.
 */
export function progressPool(total: number, onSheet?: (sheet: number, total: number, eta?: number) => void, guessSec = 50) {
  type Worker = { pages: number; started: number; ended: boolean; at: number }
  const workers: Worker[] = []
  const took: number[] = []
  const report = () => {
    let done = 0
    for (const w of workers) done += w.ended ? w.started : Math.max(0, w.started - 1)
    const per = took.length ? took.reduce((a, b) => a + b, 0) / took.length : guessSec
    const now = Date.now()
    let eta = 0
    for (const w of workers) {
      if (w.ended) continue
      const left = Math.max(1, w.pages - Math.max(0, w.started - 1))
      const spent = w.started ? (now - w.at) / 1000 : 0
      eta = Math.max(eta, left * per - Math.min(spent, per * 0.8))
    }
    onSheet?.(Math.min(total, done + 1), total, Math.round(eta))
  }
  return {
    /** Процес k, що читає pages сторінок. */
    worker(k: number, pages: number) {
      const w: Worker = (workers[k] = { pages, started: 0, ended: false, at: Date.now() })
      const finishPage = (now: number) => {
        const sec = (now - w.at) / 1000
        if (w.started && sec >= 5) took.push(sec)
      }
      return {
        sheet: () => {
          const now = Date.now()
          finishPage(now)
          w.started++
          w.at = now
          report()
        },
        end: () => {
          finishPage(Date.now())
          w.ended = true
          report()
        },
        /** Шматок читається заново (з більшою пам'яттю): його сторінки ще не прочитано. */
        reset: () => {
          w.started = 0
          w.ended = false
          w.at = Date.now()
        },
      }
    },
  }
}

/**
 * Доповнення до карти ударних Audiveris (res/drum-set.xml у його jar): він читає ще drum-set.xml зі своєї теки
 * налаштувань і додає записи до своїх. Хет над нотоносцем (місце −5, соль другої октави) у нього — лише хрестиком
 * чи кружечком; звичайну головку там (так пише Alfred: «+» закритий, «o» відкритий) він вважав найближчим —
 * високим томом (заміряно 14.12 на «Dancing Queen»: 40 ударів хета — 40 ударів тома, а пісня — без хета).
 */
export const AUDIVERIS_DRUM_SET = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<drum-set>
  <staff line-count="5">
    <entry pitch-position="-5" motif="oval" sign="PLAYING_OPEN" sound="Open_Hi_Hat"/>
    <entry pitch-position="-5" motif="oval" sign="PLAYING_CLOSED" sound="Closed_Hi_Hat"/>
    <entry pitch-position="-5" motif="oval" sound="Closed_Hi_Hat"/>
  </staff>
</drum-set>
`

/**
 * Журнал Audiveris (logback; -Dlogback.configurationFile): як у нього самого (res/logback-elements.xml — вивід, з якого
 * програма бачить кроки й сторінки), і ще окремий файл (-Dnota.ocrwords) зі словами, які прочитав Tesseract, з межами
 * на аркуші. Audiveris викидає рядок тексту цілком, коли в ньому трапляється сміття: «45 Bright shuffle ♩ = 150» у
 * «Waterloo» пропав разом з акцентами сусідніх тактів — темп беремо з цих слів (omr-book.ts ocrTempo).
 */
export const AUDIVERIS_LOGBACK = `<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <include optional="true" resource="res/logback-elements.xml"/>
  <appender name="NOTA_OCR" class="ch.qos.logback.core.FileAppender">
    <file>\${nota.ocrwords}</file>
    <append>true</append>
    <encoder><pattern>%X{SHEET} | %msg%n</pattern></encoder>
  </appender>
  <logger name="org.audiveris.omr.text.tesseract.TesseractOrder" level="DEBUG" additivity="false">
    <appender-ref ref="NOTA_OCR"/>
  </logger>
</configuration>
`

/**
 * Тека налаштувань Audiveris відносно домашньої теки, яку йому дати (змінна HOME, на Windows — APPDATA): так
 * знаходить її його WellKnowns (Mac — Library/Application Support/AudiverisLtd/audiveris; Linux — .config/…).
 */
export function audiverisConfigDir(platform: string): string[] {
  if (platform === "darwin") return ["Library", "Application Support", "AudiverisLtd", "audiveris"]
  if (platform === "win32") return ["AudiverisLtd", "audiveris"]
  return [".config", "AudiverisLtd", "audiveris"]
}

/** Аргументи другого запуску: вивести вдалі сторінки з уже збереженої книги. */
export function exportSheetsArgs(good: number[], out: string, book: string): string[] {
  return ["-batch", "-export", "-sheets", ...good.map(String), "-output", out, "--", book]
}
