/**
 * Налаштування програми (мова, недавні файли, остання перевірка оновлень) —
 * маленький JSON у теці даних програми.
 */

import { app } from "electron"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Lang } from "../shared/ipc"

export type Settings = {
  lang?: Lang
  recent: string[]
  lastDir?: string
  lastUpdateCheck?: number
  skipVersion?: string
  /** «Пізніше» на питання про нову версію: яка й коли — сама програма не питає про неї ще добу (update-policy.ts). */
  laterVersion?: string
  laterAt?: number
  /** Остання перевірка доповнень і наборів звуків (раз на добу). */
  lastAddonCheck?: number
  bounds?: { width: number; height: number; maximized?: boolean }
  /**
   * Малювати без відеокарти. На частині машин (особливо у віртуалках) Electron
   * не може малювати через відеокарту, і вікно лишається порожнім — видно саму
   * лише шапку з назвою. Тоді програма сама вмикає цей режим і перезапускається.
   */
  softwareRendering?: boolean
  /** Вікно «Доповнення» вже показувалось після встановлення (версії до 1.0.36). */
  addonsOffered?: boolean
  /** Те саме з бібліотекою інструментів: від 1.0.36 звуків у самій програмі немає. */
  libraryOffered?: boolean
  /** Про які новини бібліотеки вже питали й коли: про ті самі вдруге — не раніше, ніж за тиждень. */
  addonNews?: { key: string; at: number }
  /** PDF і фото — завжди через сайт, не питати про доповнення розпізнавання. */
  recognizeViaSite?: boolean
  /** PDF спершу читати точно, за набором (scan.ts); false — одразу звичайним розпізнаванням. Типово — так. */
  exactPdf?: boolean
  /** Mac до macOS 15: уже пояснили, що PDF і фото розпізнає сайт. */
  oldMacOmrNotice?: boolean
}

const file = () => join(app.getPath("userData"), "settings.json")

export async function loadSettings(): Promise<Settings> {
  try {
    const raw = JSON.parse(await readFile(file(), "utf8")) as Partial<Settings>
    return { ...raw, recent: Array.isArray(raw.recent) ? raw.recent.filter((x) => typeof x === "string").slice(0, 12) : [] }
  } catch {
    return { recent: [] }
  }
}

let queue: Promise<void> = Promise.resolve()

/** Запис по черзі й через тимчасовий файл — щоб збій посеред запису не зіпсував налаштування. */
export function saveSettings(s: Settings): Promise<void> {
  queue = queue.then(async () => {
    try {
      await writeFileSafe(file(), JSON.stringify(s, null, 1))
    } catch {
      /* не страшно — наступного разу */
    }
  })
  return queue
}

export async function writeFileSafe(path: string, data: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  await writeFile(tmp, data)
  await rename(tmp, path)
}
