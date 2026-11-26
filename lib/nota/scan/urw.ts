/**
 * Невкладені шрифти PDF — тими самими шрифтами URW, що й у MuPDF (tools/scan/urw, README там само).
 *
 * pdf.js для 14 базових шрифтів (Times, Helvetica, Courier, Symbol, ZapfDingbats і їхні псевдоніми — Times New Roman,
 * Arial…) просить файл зі своєї теки standard_fonts (Foxit, Liberation Sans). Сканер має бачити ті самі контури літер,
 * що й сканер сайту (MuPDF): тож замість цих файлів pdf.js отримує відповідні шрифти URW. Назви файлів pdf.js — з
 * getFontNameToFileMap (pdf.js 4.10), відповідність шрифтів — з fz_lookup_base14_font (MuPDF 1.28).
 */
export const URW_FOR_PDFJS: Readonly<Record<string, string>> = {
  "FoxitFixed.pfb": "NimbusMonoPS-Regular.cff",
  "FoxitFixedBold.pfb": "NimbusMonoPS-Bold.cff",
  "FoxitFixedBoldItalic.pfb": "NimbusMonoPS-BoldItalic.cff",
  "FoxitFixedItalic.pfb": "NimbusMonoPS-Italic.cff",
  "LiberationSans-Regular.ttf": "NimbusSans-Regular.cff",
  "LiberationSans-Bold.ttf": "NimbusSans-Bold.cff",
  "LiberationSans-BoldItalic.ttf": "NimbusSans-BoldItalic.cff",
  "LiberationSans-Italic.ttf": "NimbusSans-Italic.cff",
  "FoxitSerif.pfb": "NimbusRoman-Regular.cff",
  "FoxitSerifBold.pfb": "NimbusRoman-Bold.cff",
  "FoxitSerifBoldItalic.pfb": "NimbusRoman-BoldItalic.cff",
  "FoxitSerifItalic.pfb": "NimbusRoman-Italic.cff",
  "FoxitSymbol.pfb": "StandardSymbolsPS.cff",
  "FoxitDingbats.pfb": "Dingbats.cff",
}

/** Усі файли URW, потрібні сканерові (для складання програми й перевірок). */
export const URW_FILES: readonly string[] = [...new Set(Object.values(URW_FOR_PDFJS))].sort()

/**
 * Клас для getDocument({ StandardFontDataFactory, standardFontDataUrl: <тека з файлами URW>, useWorkerFetch: false }):
 * pdf.js сам створює його з { baseUrl } і просить файли за своїми назвами. read — прочитати файл (у Node — fs).
 * Прочитане тримається в пам'яті: файли малі (14 штук, 600 КБ), а документів за раз — сотні.
 */
export function urwFontDataFactory(read: (path: string) => Promise<Uint8Array>) {
  const cache = new Map<string, Promise<Uint8Array>>()
  return class UrwFontData {
    private readonly dir: string
    constructor({ baseUrl }: { baseUrl?: string | null }) {
      this.dir = baseUrl ?? ""
    }
    async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
      const urw = URW_FOR_PDFJS[filename]
      if (!urw) throw new Error(`немає шрифту URW замість ${filename}`)
      const path = this.dir + urw
      let data = cache.get(path)
      if (!data) {
        data = read(path)
        cache.set(path, data)
        data.catch(() => cache.delete(path))
      }
      // pdf.js може передати буфер далі (у потік) — віддаємо копію, щоб збережене лишалось цілим
      return (await data).slice()
    }
  }
}
