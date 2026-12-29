/** Готовий файл чи теку — на своє місце. */

import { rename } from "node:fs/promises"

/** Так Windows відповідає, поки файл відкрито ще кимось. */
const HELD = new Set(["EPERM", "EACCES", "EBUSY"])

/**
 * Перейменувати. На Windows щойно записане ще мить тримає антивірус чи індексатор, а ноти в хмарній теці — OneDrive, і
 * перейменування не вдається, хоча з файлом усе гаразд. Тоді чекаємо й пробуємо знову, разом до limit мілісекунд. На Mac
 * і Linux відкритий файл перейменуванню не заважає — там помилка справжня, і повторювати нема чого.
 */
export async function moveTo(
  from: string,
  to: string,
  { limit = 10_000, move = rename, windows = process.platform === "win32" }: { limit?: number; move?: (from: string, to: string) => Promise<void>; windows?: boolean } = {},
): Promise<void> {
  for (let wait = 50, spent = 0; ; spent += wait, wait = Math.min(wait * 2, 1000)) {
    try {
      return await move(from, to)
    } catch (err) {
      if (!windows || spent >= limit || !HELD.has((err as NodeJS.ErrnoException).code ?? "")) throw err
      await new Promise((r) => setTimeout(r, wait))
    }
  }
}

/** Прибрати теку з усім, що в ній; на Windows — теж не з першого разу, коли її файли ще хтось тримає. */
export const RM_DIR = { recursive: true, force: true, maxRetries: 8, retryDelay: 100 } as const
