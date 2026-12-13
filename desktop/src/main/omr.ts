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
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import { delimiter, extname, join } from "node:path"
import { ocrLanguages } from "@/lib/nota/omr-lang"
import { exportSheetsArgs, largePageArgs, sheetWatcher } from "@/lib/nota/omr-sheets"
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

let current: ChildProcess | null = null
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

/** Скільки пам'яті дати Java: половину, але від 1 до 4 ГБ. */
function heap(): string {
  const mb = Math.floor(os.totalmem() / 1024 / 1024 / 2)
  return `-Xmx${Math.max(1024, Math.min(4096, mb))}m`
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
 * onSheet — яку сторінку читають зараз (із журналу Audiveris).
 */
export async function recognizeLocal(mod: OmrModule, name: string, data: Uint8Array, lang?: string, dpi?: number, onSheet?: (sheet: number, total: number) => void): Promise<{ mxl: Uint8Array[]; textSkipped: boolean; skipped: number[]; large: boolean }> {
  const java = mod.java
  if (!existsSync(java) || !omrReady(mod.dir)) throw new Error("Доповнення «Розпізнавання без інтернету» пошкоджене чи зникла Java — встановіть його знову («Файл → Доповнення»)")
  if (current) throw new Error("Уже розпізнається інший файл — зачекайте, будь ласка")
  const work = await mkdtemp(join(os.tmpdir(), "nota-omr-"))
  cancelled = false
  try {
    // Ім'я — латиницею: Java без UTF-8 у системі ламає кириличні шляхи.
    const ext = (extname(name).toLowerCase() || ".pdf").replace(/[^.a-z0-9]/g, "")
    const input = join(work, `score${ext}`)
    await writeFile(input, fitImage(Buffer.from(data), ext))
    const out = join(work, "out")
    const app = join(mod.dir, "app")
    const { classpath, main, options } = launchConfig(app)
    // Великі аркуші — з більшою роздільністю; часу — за кількістю сторінок (30 хв обривали 20-сторінкову партитуру).
    const page = ext === ".pdf" ? await pdfPageSize(data) : null
    const large = page ? largePageArgs(page.width, page.height) : null
    const limit = Math.max(30, (page?.pages ?? 1) * (large ? 15 : 8)) * 60_000
    let sheets = sheetWatcher(onSheet)
    const run = (withText: boolean) =>
      audiveris(java, app, classpath, [
        ...options,
        heap(),
        "-Djava.awt.headless=true",
        "-Dsun.java2d.uiScale=1",
        `-Djava.io.tmpdir=${work}`,
        main,
        "-batch",
        "-transcribe",
        "-export",
        "-constant",
        `org.audiveris.omr.text.Language.defaultSpecification=${ocrLanguages(lang)}`,
        ...(withText ? [] : ["-constant", "org.audiveris.omr.text.tesseract.TesseractOCR.useOCR=false"]),
        // Удруге — з більшою роздільністю (густий запис: гітарні п'єси, оркестрові партитури), як на сайті (lib/nota-omr.ts).
        ...(dpi ? ["-constant", `org.audiveris.omr.image.ImageLoading.pdfResolution=${dpi}`] : []),
        ...(large ?? []),
        "-output",
        out,
        "--",
        input,
      ], join(mod.dir, "tessdata"), limit, (chunk) => sheets.add(chunk))
    let textSkipped = false
    let r = await run(true)
    if (!cancelled && r.code !== 0 && OCR_BROKEN.test(r.text)) {
      textSkipped = true
      await rm(out, { recursive: true, force: true })
      sheets = sheetWatcher(onSheet)
      r = await run(false)
    }
    // Одна сторінка без нот (обкладинка, список інструментів) валить увесь твір: решту виводимо з книги (omr-sheets.ts).
    let skipped: number[] = []
    const split = !cancelled && r.code !== 0 ? sheets.split() : null
    if (split && existsSync(join(out, "score.omr"))) {
      const again = await audiveris(java, app, classpath, [
        ...options,
        heap(),
        "-Djava.awt.headless=true",
        `-Djava.io.tmpdir=${work}`,
        main,
        ...(large ?? []),
        ...exportSheetsArgs(split.good, out, join(out, "score.omr")),
      ], join(mod.dir, "tessdata"), limit)
      if (again.code === 0) {
        skipped = split.bad
        r = again
      }
    }
    if (cancelled) throw new Error("Розпізнавання скасовано")
    if (r.code !== 0) {
      if (/too low interline|resolution is too low/i.test(r.text)) throw new Error("Ноти на скані надто дрібні — відскануйте чи сфотографуйте крупніше (300 dpi, сторінка на весь кадр)")
      if (/No system found|No regularly spaced lines/i.test(r.text)) throw new Error("Нотоносців не знайдено — можливо, скан нечіткий, дрібний чи це не ноти")
      throw new Error(`Audiveris завершився з кодом ${r.code}: ${r.text.split("\n").slice(-6).join(" ").slice(0, 600)}`)
    }
    const files = await findMxl(out)
    if (!files.length) throw new Error(`Нот не знайдено. ${r.text.split("\n").filter((l) => /WARN|ERROR/.test(l)).slice(-3).join(" ").slice(0, 300)}`)
    return { mxl: await Promise.all(files.map(async (f) => new Uint8Array(await readFile(f)))), textSkipped, skipped, large: !!large }
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {})
  }
}

/** Запустити Audiveris; повертає код виходу й журнал. */
function audiveris(java: string, app: string, classpath: string, args: string[], tessdata: string, limitMs: number, watch?: (chunk: string) => void): Promise<{ code: number | null; text: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(java, args, {
      cwd: app,
      env: { ...process.env, CLASSPATH: classpath, TESSDATA_PREFIX: tessdata },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    })
    current = child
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
      current = null
      reject(err)
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      current = null
      if (late) return reject(new Error(`Розпізнавання тривало довше за ${Math.round(limitMs / 60_000)} хв і зупинене — спробуйте менше сторінок за раз`))
      resolve({ code, text })
    })
  })
}

export function cancelLocal() {
  if (!current) return
  cancelled = true
  current.kill()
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
