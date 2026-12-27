// Список живих інструментів для сторінки (app://nota/soundfonts/overlays.json): встановлені доповнення й вбудовані
// в програму файли (bundled.ts BUNDLED_OVERLAYS). Окремо від main.ts — щоб перевірити без Electron.

/** Файл «назва-vN.sf3» → назва й версія (новіший запис того самого інструмента — більша N). */
export function fileVersion(url: string): { name: string; v: number } | null {
  const m = /^(.+)-v(\d+)\.sf3$/.exec(url.split("/").pop() ?? "")
  return m ? { name: m[1], v: Number(m[2]) } : null
}

/**
 * Живі інструменти для сторінки: зі встановлених доповнень і з самої програми. Для однієї програми — новіший запис:
 * вбудований файл тієї самої назви з більшою версією (nota-flute-v6 у програмі проти nota-flute-v5 із набору «Духові»,
 * завантаженого раніше) заміняє встановлений; інакше (інший файл чи доповнення новіше) — встановлений, як і було.
 */
export function mergeOverlays(installed: { program: number; url: string }[], bundled: { program: number; url: string }[], renamed: Record<string, string> = {}) {
  // renamed: інструмент, що переїхав в інший файл («Світле фортепіано» з nota-piano-bright-v2 — у nota-piano-v3, тими
  // самими записами рояля): стара назва файла → нова; далі — те саме правило версій.
  const newer = (b: { url: string }, i: { url: string }) => {
    const x = fileVersion(b.url)
    const y = fileVersion(i.url)
    return !!x && !!y && x.name === (renamed[y.name] ?? y.name) && x.v > y.v
  }
  const keep = installed.filter((i) => !bundled.some((b) => b.program === i.program && newer(b, i)))
  return [...keep, ...bundled.filter((b) => !keep.some((i) => i.program === b.program))]
}

/**
 * Файли набору доповнень, які справді щось додають до програми: без тих, що вже їдуть у ній самій, і без тих, чиї
 * інструменти однаково звучатимуть вбудованим новішим записом (mergeOverlays). Набір на сайті — для всіх версій
 * програми, тож у ньому є й записи, які ця версія вже має: пропонувати їх завантажити (сотні МБ удруге) не можна.
 */
export function filesBesideBundled(pack: { program: number; file: string }[], bundled: { program: number; url: string }[], renamed: Record<string, string> = {}): Set<string> {
  const name = (url: string) => url.split("/").pop() ?? ""
  const own = new Set(bundled.map((b) => name(b.url)))
  const rest = pack.filter((o) => !own.has(o.file)).map((o) => ({ program: o.program, url: `/soundfonts/${o.file}` }))
  return new Set(mergeOverlays(rest, bundled, renamed).map((o) => name(o.url)).filter((f) => !own.has(f)))
}
