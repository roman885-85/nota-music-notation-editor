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
  const bad = new Set<number>()
  const line = (s: string) => {
    const count = /\|\s*(\d+) sheets? in /.exec(s)
    if (count) total = Number(count[1])
    // Яку сторінку читають зараз — для ходу розпізнавання.
    const at = /\[\S*#(\d+)\]/.exec(s)
    if (at && total && Number(at[1]) > current) onSheet?.((current = Number(at[1])), total)
    const n = /Sheet \S*#(\d+) flagged as invalid/.exec(s) ?? /\[\S*#(\d+)\][^|]*\|\s*Error processing stub/.exec(s)
    if (n) bad.add(Number(n[1]))
  }
  return {
    add(chunk: string) {
      const lines = (tail + chunk).split("\n")
      tail = lines.pop() ?? ""
      lines.forEach(line)
    },
    /** Сторінки, які вдалися й які ні; null — пропускати нема чого (вдалися всі чи жодна). */
    split(): { good: number[]; bad: number[] } | null {
      if (tail) line(tail)
      tail = ""
      const good: number[] = []
      for (let i = 1; i <= total; i++) if (!bad.has(i)) good.push(i)
      return bad.size && good.length ? { good, bad: [...bad].sort((a, b) => a - b) } : null
    },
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

/** Аргументи другого запуску: вивести вдалі сторінки з уже збереженої книги. */
export function exportSheetsArgs(good: number[], out: string, book: string): string[] {
  return ["-batch", "-export", "-sheets", ...good.map(String), "-output", out, "--", book]
}
