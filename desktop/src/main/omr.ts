/**
 * Розпізнавання PDF і фото нот просто на комп'ютері — доповнення «Розпізнавання без інтернету»
 * (addons.ts): Audiveris 5.11 (AGPL-3.0, github.com/Audiveris/audiveris) зі своєю Java і мовами
 * Tesseract (eng, rus, ukr); які з них брати — за мовою програми (lib/nota/omr-lang.ts). Розкладка модуля, як його пакує .github/workflows/nota-desktop.yml:
 *
 *   <тека>/app/       — audiveris.jar, бібліотеки, Audiveris.cfg (з jpackage)
 *   <тека>/tessdata/  — *.traineddata
 * Java (25 чи новіша) — або та, що вже є на комп'ютері (java.ts), або завантажена разом
 * з доповненням окремим архівом (<теку Java>/bin/java).
 *
 * Запускаємо Java напряму (а не запускач jpackage): так видно журнал — з нього людині пояснюємо,
 * чому не вийшло (задрібний скан тощо), — і працює однаково на Windows і Mac.
 * Сторінці повертаються готові .mxl, далі все, як із сайту (lib/nota/omr-join.ts).
 */

import { nativeImage } from "electron"
import { spawn, type ChildProcess } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import { delimiter, extname, join } from "node:path"
import { unzipMxl } from "@/lib/nota/musicxml-import"
import { bookMarks, measureCount, parseOcrLog, placeTempos, type BookTempo, type BookWord } from "@/lib/nota/omr-book"
import { ocrLanguages } from "@/lib/nota/omr-lang"
import { AUDIVERIS_DRUM_SET, AUDIVERIS_LOGBACK, audiverisConfigDir, exportSheetsArgs, largePageArgs, omrWorkers, pageChunks, progressPool, sheetWatcher } from "@/lib/nota/omr-sheets"
import { pdfOriginal, type PdfOriginal } from "@/lib/nota/pdf-text"

/**
 * Розпізнавання без інтернету на Mac — лише з macOS 15: бібліотеки розпізнавання тексту в Audiveris
 * (Tesseract, Leptonica) зібрані під неї. На старших Mac доповнення не пропонується, PDF і фото
 * розпізнає сайт (програма про це каже). Сама Nota працює з macOS 11.
 */
export const MAC_OMR_MIN = 15

export function localOmrSupported(): boolean {
  if (process.platform !== "darwin") return true
  const major = Number(process.getSystemVersion().split(".")[0])
  return !(major > 0 && major < MAC_OMR_MIN)
}

/** dir — Audiveris і мови; java — шлях до java (своя з доповнення чи системна). */
export type OmrModule = { dir: string; java: string }

/** Процеси Audiveris, що працюють зараз (великі партитури читають кілька разом, кожен — свої сторінки). */
const running = new Set<ChildProcess>()
let busy = false
let cancelled = false

/** Модуль на місці й цілий (Java перевіряється окремо). */
export function omrReady(dir: string): boolean {
  return existsSync(join(dir, "app", "Audiveris.cfg")) && existsSync(join(dir, "tessdata"))
}

/** Шлях до класів і головний клас — з Audiveris.cfg, як їх бачив би запускач jpackage. */
function launchConfig(app: string): { classpath: string; main: string; options: string[] } {
  const cfg = readFileSync(join(app, "Audiveris.cfg"), "utf8").split(/\r?\n/)
  // Лише jar-и: свої дані (res/) Audiveris бере з теки чи jar-а, звідки завантажився його клас.
  const cp: string[] = []
  let main = "Audiveris"
  const options: string[] = []
  for (const line of cfg) {
    const m = /^([\w.-]+)=(.*)$/.exec(line.trim())
    if (!m) continue
    const value = m[2].replace(/\$APPDIR/g, app)
    if (m[1] === "app.classpath" && existsSync(value)) cp.push(value)
    else if (m[1] === "app.mainclass") main = value
    // Пам'ять ставимо самі (під цей комп'ютер), решта — як у самого Audiveris.
    else if (m[1] === "java-options" && !/^-Xm[sx]/.test(value)) options.push(value)
  }
  return { classpath: cp.join(delimiter), main, options }
}

/** Скільки процесів і пам'яті: один процес — половину пам'яті, від 1 до 4 ГБ; велика партитура — кілька (omrWorkers). */
function workersFor(pages: number, large: boolean): { count: number; heapMb: number } {
  return omrWorkers(pages, large, os.totalmem() / 2 ** 20, os.cpus().length)
}

/**
 * Темп і слова зміни інструмента («Piccolo» над флейтою) із книги Audiveris (він їх читає, але не виводить у MusicXML;
 * lib/nota/omr-book.ts): sheets — виведені сторінки по порядку, files — виведені .mxl (рухи) цього запуску, first —
 * номер першого з них серед усіх файлів. Не вийшло — без них, як і раніше (розпізнавання від цього не падає).
 */
async function tempoMarks(out: string, sheets: number[], files: Uint8Array[], first: number, ocrLog: string): Promise<{ tempos: BookTempo[]; words: BookWord[] }> {
  try {
    const omr = join(out, "score.omr")
    if (!existsSync(omr) || !files.length) {
      console.log(`[nota] темп: книги ${existsSync(omr) ? "є" : "немає"}, файлів ${files.length}`)
      return { tempos: [], words: [] }
    }
    // Слова Tesseract (AUDIVERIS_LOGBACK): позначка, яку Audiveris викинув разом зі сміттям у рядку, — звідти.
    const ocr = existsSync(ocrLog) ? parseOcrLog(await readFile(ocrLog, "utf8")) : undefined
    const marks = await bookMarks(new Uint8Array(await readFile(omr)), sheets, ocr)
    if (!marks.tempos.length && !marks.words.length) {
      console.log(`[nota] темпу в книзі розпізнавання немає (сторінки ${sheets.join(",")})`)
      return { tempos: [], words: [] }
    }
    const counts = await Promise.all(files.map(async (f) => measureCount(await unzipMxl(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer))))
    return { tempos: placeTempos(marks.tempos, counts, first), words: placeTempos(marks.words, counts, first) }
  } catch (err) {
    console.warn("[nota] темп із книги розпізнавання не прочитано:", (err as Error).message)
    return { tempos: [], words: [] }
  }
}

/** Audiveris не бере картинки понад 20 мегапікселів — такі зменшуємо (PNG і JPG). */
function fitImage(buf: Buffer, ext: string): Buffer {
  if (![".png", ".jpg", ".jpeg"].includes(ext)) return buf
  const img = nativeImage.createFromBuffer(buf)
  const { width, height } = img.getSize()
  if (!width || width * height <= 18_000_000) return buf
  const k = Math.sqrt(18_000_000 / (width * height))
  return img.resize({ width: Math.floor(width * k), quality: "best" }).toPNG()
}

async function findMxl(dir: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (d: string) => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name)
      if (e.isDirectory()) await walk(p)
      else if (/\.mxl$/i.test(e.name)) out.push(p)
    }
  }
  await walk(dir)
  // Частини по черзі: mvt2 перед mvt10 (рядкове сортування ставило навпаки).
  return out.sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
}

/**
 * Бібліотеки розпізнавання тексту (Tesseract і Leptonica в jar-ах Audiveris) можуть не завантажитись
 * на старішій системі (на Mac їх зібрано під macOS 15, хоча на 14 вони працюють). Тоді ноти
 * розпізнаємо без слів (useOCR=false), а людині кажемо, що слова — через сайт.
 */
const OCR_BROKEN = /UnsatisfiedLinkError|UnavailableOcrException|jnileptonica|jnitesseract/

/**
 * Розпізнати файл. Повертає .mxl кожної частини (і чи довелось обійтись без слів); помилки — зрозумілими словами.
 * lang — мова програми (uk, ru, en): нею читаються слова (lib/nota/omr-lang.ts); без неї — усі три мови.
 * skipped — номери сторінок, які не ввійшли в ноти (без нотоносців чи нечитані), а решта вдалась.
 * onSheet — скільки сторінок уже прочитано (із журналу Audiveris; «сторінка X з Y» — наступна за прочитаними) і
 * скільки ще чекати, с (omr-sheets.ts progressPool).
 * chunks — велику партитуру читали кілька процесів, кожен свої сторінки підряд (omrWorkers): файли — шматки однієї
 * партитури по черзі (lib/nota/omr-join.ts зводить їх разом). tempos — позначки темпу з книги Audiveris, по файлах;
 * words — слова зміни інструмента («Piccolo») над нотоносцями, теж по файлах.
 */
export async function recognizeLocal(
  mod: OmrModule,
  name: string,
  data: Uint8Array,
  lang?: string,
  dpi?: number,
  onSheet?: (sheet: number, total: number, eta?: number) => void,
): Promise<{ mxl: Uint8Array[]; textSkipped: boolean; skipped: number[]; large: boolean; chunks: boolean; tempos: BookTempo[]; words: BookWord[] }> {
  const java = mod.java
  if (!existsSync(java) || !omrReady(mod.dir)) throw new Error("Доповнення «Розпізнавання без інтернету» пошкоджене чи зникла Java — встановіть його знову («Файл → Доповнення»)")
  if (busy) throw new Error("Уже розпізнається інший файл — зачекайте, будь ласка")
  busy = true
  cancelled = false
  const work = await mkdtemp(join(os.tmpdir(), "nota-omr-"))
  try {
    // Ім'я — латиницею: Java без UTF-8 у системі ламає кириличні шляхи.
    const ext = (extname(name).toLowerCase() || ".pdf").replace(/[^.a-z0-9]/g, "")
    const input = join(work, `score${ext}`)
    await writeFile(input, fitImage(Buffer.from(data), ext))
    const app = join(mod.dir, "app")
    const tessdata = join(mod.dir, "tessdata")
    const { classpath, main, options } = launchConfig(app)
    // Великі аркуші — з більшою роздільністю; часу — за кількістю сторінок (30 хв обривали 20-сторінкову партитуру).
    const page = ext === ".pdf" ? await pdfPageSize(data) : null
    const large = page ? largePageArgs(page.width, page.height) : null
    const pages = page?.pages ?? 1
    // Велика партитура — кількома процесами разом, кожен свої сторінки підряд (omr-sheets.ts omrWorkers).
    const plan = workersFor(pages, !!large)
    const chunks: (number[] | null)[] = plan.count > 1 ? pageChunks(pages, plan.count) : [null]
    const pool = progressPool(pages, onSheet, large ? 50 : 25)
    // Своя домашня тека Audiveris на цей запуск — з доповненням до його карти ударних (omr-sheets.ts).
    const home = join(work, "home")
    const config = join(home, ...audiverisConfigDir(process.platform))
    await mkdir(config, { recursive: true })
    await writeFile(join(config, "drum-set.xml"), AUDIVERIS_DRUM_SET)
    // Журнал Audiveris — як у нього, і ще слова Tesseract у файл кожного процесу (для темпу, omr-book.ts).
    const logback = join(work, "logback.xml")
    await writeFile(logback, AUDIVERIS_LOGBACK)

    /** Шматок книги (sheets; null — уся): розпізнати й вивести; сторінки без нот — пропустити, решту вивести з книги. */
    const book = async (k: number, sheets: number[] | null, heapMb: number) => {
      const out = join(work, `out${k}`)
      const tmp = join(work, `tmp${k}`)
      await rm(out, { recursive: true, force: true })
      await mkdir(tmp, { recursive: true })
      const ocrLog = join(tmp, "ocr-words.log")
      await rm(ocrLog, { force: true })
      const progress = pool.worker(k, sheets?.length ?? pages)
      const limit = Math.max(30, (sheets?.length ?? pages) * (large ? 15 : 8)) * 60_000
      const java0 = [...options, `-Xmx${heapMb}m`, `-Dlogback.configurationFile=${logback}`, `-Dnota.ocrwords=${ocrLog}`, "-Djava.awt.headless=true", "-Dsun.java2d.uiScale=1", `-Djava.io.tmpdir=${tmp}`, main]
      let watch = sheetWatcher(() => progress.sheet())
      const run = (withText: boolean) =>
        audiveris(java, app, classpath, [
          ...java0,
          "-batch",
          "-transcribe",
          "-export",
          "-constant",
          `org.audiveris.omr.text.Language.defaultSpecification=${ocrLanguages(lang)}`,
          ...(withText ? [] : ["-constant", "org.audiveris.omr.text.tesseract.TesseractOCR.useOCR=false"]),
          // Удруге — з більшою роздільністю (густий запис: гітарні п'єси, оркестрові партитури), як на сайті (lib/nota-omr.ts).
          ...(dpi ? ["-constant", `org.audiveris.omr.image.ImageLoading.pdfResolution=${dpi}`] : []),
          ...(large ?? []),
          ...(sheets ? ["-sheets", ...sheets.map(String)] : []),
          "-output",
          out,
          "--",
          input,
        ], tessdata, limit, home, (chunk) => watch.add(chunk))
      let textSkipped = false
      let r = await run(true)
      if (!cancelled && r.code !== 0 && OCR_BROKEN.test(r.text)) {
        textSkipped = true
        await rm(out, { recursive: true, force: true })
        progress.reset()
        watch = sheetWatcher(() => progress.sheet())
        r = await run(false)
      }
      // Одна сторінка без нот (обкладинка, список інструментів) валить увесь твір: решту виводимо з книги (omr-sheets.ts).
      // Забракло пам'яті — це не сторінки без нот: шматок читається вдруге, сам (нижче).
      const oom = watch.outOfMemory()
      let skipped: number[] = []
      let exported: number[] = sheets ?? Array.from({ length: pages }, (_, i) => i + 1)
      const split = !cancelled && !oom && r.code !== 0 ? watch.split(sheets ?? undefined) : null
      if (split && existsSync(join(out, "score.omr"))) {
        const again = await audiveris(java, app, classpath, [...java0, ...(large ?? []), ...exportSheetsArgs(split.good, out, join(out, "score.omr"))], tessdata, limit, home)
        if (again.code === 0) {
          skipped = split.bad
          exported = split.good
          r = again
        }
      }
      progress.end()
      return { r, out, oom, textSkipped, skipped, exported, ocrLog }
    }

    const results = await Promise.all(chunks.map((sheets, k) => book(k, sheets, plan.heapMb)))
    // Шматок, якому разом з іншими забракло пам'яті чи який не вдався, — ще раз, сам, з пам'яттю одного процесу.
    if (chunks.length > 1)
      for (let k = 0; k < results.length && !cancelled; k++)
        if (results[k].r.code !== 0 || results[k].oom) results[k] = await book(k, chunks[k], workersFor(1, false).heapMb)
    if (cancelled) throw new Error("Розпізнавання скасовано")
    const done = results.filter((x) => x.r.code === 0)
    if (!done.length) {
      const r = results[0].r
      if (/too low interline|resolution is too low/i.test(r.text)) throw new Error("Ноти на скані надто дрібні — відскануйте чи сфотографуйте крупніше (300 dpi, сторінка на весь кадр)")
      if (/No system found|No regularly spaced lines/i.test(r.text)) throw new Error("Нотоносців не знайдено — можливо, скан нечіткий, дрібний чи це не ноти")
      throw new Error(`Audiveris завершився з кодом ${r.code}: ${r.text.split("\n").slice(-6).join(" ").slice(0, 600)}`)
    }
    const mxl: Uint8Array[] = []
    const tempos: BookTempo[] = []
    const words: BookWord[] = []
    // Шматок, що так і не вдався, — його сторінки пропущено, решта твору відкривається.
    const skipped: number[] = []
    for (const [k, res] of results.entries()) {
      if (res.r.code !== 0) {
        skipped.push(...(chunks[k] ?? []))
        continue
      }
      skipped.push(...res.skipped)
      const files = await Promise.all((await findMxl(res.out)).map(async (f) => new Uint8Array(await readFile(f))))
      const marks = await tempoMarks(res.out, res.exported, files, mxl.length, res.ocrLog)
      tempos.push(...marks.tempos)
      words.push(...marks.words)
      mxl.push(...files)
    }
    console.log(`[nota] розпізнано: процесів ${chunks.length}, файлів ${mxl.length}, пропущено сторінок ${skipped.length}, темп: ${JSON.stringify(tempos)}, зміни інструмента: ${JSON.stringify(words)}`)
    if (!mxl.length) throw new Error(`Нот не знайдено. ${done[0].r.text.split("\n").filter((l) => /WARN|ERROR/.test(l)).slice(-3).join(" ").slice(0, 300)}`)
    return {
      mxl,
      textSkipped: results.some((x) => x.textSkipped),
      skipped: skipped.sort((a, b) => a - b),
      large: !!large,
      chunks: chunks.length > 1,
      tempos,
      words,
    }
  } finally {
    busy = false
    // Для перевірок (NOTA_OMR_KEEP=1): робоча тека лишається — .mxl кожного шматка, книги Audiveris, журнали.
    if (process.env.NOTA_OMR_KEEP) console.log(`[nota] робоча тека розпізнавання: ${work}`)
    else await rm(work, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Запустити Audiveris; повертає код виходу й журнал. home — його домашня тека на цей запуск (з нашою картою ударних,
 * AUDIVERIS_DRUM_SET; туди ж він пише журнал, і вона зникає разом із робочою текою): Java бере свою домашню теку
 * (user.home) не з HOME, а Audiveris свої теки — з HOME (на Windows — з APPDATA).
 */
function audiveris(java: string, app: string, classpath: string, args: string[], tessdata: string, limitMs: number, home: string, watch?: (chunk: string) => void): Promise<{ code: number | null; text: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(java, args, {
      cwd: app,
      env: {
        ...process.env,
        CLASSPATH: classpath,
        TESSDATA_PREFIX: tessdata,
        ...(process.platform === "win32" ? { APPDATA: home } : { HOME: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share"), XDG_CACHE_HOME: join(home, ".cache") }),
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    })
    running.add(child)
    // Нижчий пріоритет — щоб сама програма й звук не пригальмовували.
    try {
      if (child.pid) os.setPriority(child.pid, 10)
    } catch {
      // не дозволено — нехай так
    }
    let text = ""
    const add = (b: Buffer) => {
      const chunk = b.toString()
      watch?.(chunk)
      text += chunk
      if (text.length > 200_000) text = text.slice(-100_000)
    }
    child.stdout?.on("data", add)
    child.stderr?.on("data", add)
    let late = false
    const timer = setTimeout(() => {
      late = true
      child.kill()
    }, limitMs)
    child.on("error", (err) => {
      clearTimeout(timer)
      running.delete(child)
      reject(err)
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      running.delete(child)
      if (late) return reject(new Error(`Розпізнавання тривало довше за ${Math.round(limitMs / 60_000)} хв і зупинене — спробуйте менше сторінок за раз`))
      resolve({ code, text })
    })
  })
}

export function cancelLocal() {
  if (!busy) return
  cancelled = true
  for (const child of running) child.kill()
}

/** Сторінок у PDF і розмір аркуша нот у пунктах (друга сторінка: перша часто обкладинка); null — не прочиталось. */
async function pdfPageSize(data: Uint8Array): Promise<{ pages: number; width: number; height: number } | null> {
  try {
    const g = globalThis as { pdfjsWorker?: unknown }
    g.pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.mjs")
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs")
    const doc = await pdfjs.getDocument({ data: data.slice(), verbosity: 0 }).promise
    try {
      const { width, height } = (await doc.getPage(Math.min(2, doc.numPages))).getViewport({ scale: 1 })
      return { pages: doc.numPages, width, height }
    } finally {
      await doc.destroy()
    }
  } catch {
    return null
  }
}

/**
 * Текстовий шар PDF, набраного в нотній програмі (lib/nota/pdf-text.ts): слова під нотами, скільки
 * надруковано голівок нот, розміри такту — для звірки розпізнаного, як на сайті (журнал, п. 65).
 * Скан (тексту немає) чи не PDF — null. pdf.js зібрано в програму; його «робітник» працює в тому
 * самому потоці (у зібраному файлі шлях до окремого pdf.worker.mjs губиться).
 */
export async function pdfTextLayer(name: string, data: Uint8Array): Promise<PdfOriginal | null> {
  if (extname(name).toLowerCase() !== ".pdf") return null
  try {
    const g = globalThis as { pdfjsWorker?: unknown }
    g.pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.mjs")
    const original = await pdfOriginal(data.slice())
    return original.letters || original.noteHeads ? original : null
  } catch {
    return null
  }
}
