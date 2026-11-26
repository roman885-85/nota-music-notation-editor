/**
 * Мови сайту: українська — основна, без префікса в адресі (/sermons);
 * російська й англійська — /ru/sermons, /en/sermons.
 *
 * Переклад інтерфейсу — за українським текстом як ключем (як gettext): у коді
 * лишається t("Нові проповіді"), а словники ru/en кажуть, як це буде іншою
 * мовою. Немає перекладу — показується українське: сайт не ламається від того,
 * що якась фраза ще не перекладена.
 *
 * Цей файл не тягне словників — його можна брати й у браузерний код. Словники —
 * lib/i18n-dicts.ts (лише сервер); у браузер потрапляє тільки словник поточної
 * мови, через LangProvider.
 */

export const LOCALES = ["uk", "ru", "en"] as const
export type Locale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: Locale = "uk"
/** Мови з префіксом в адресі. */
export const PREFIXED: Locale[] = ["ru", "en"]

/**
 * Чи /ru і /en уже відкриті для пошуковиків. Поки переклад не завершено — ні:
 * сторінки працюють і перемикач мов є, але вони noindex, без hreflang і поза
 * картою сайту, щоб пошуковик не вніс напівперекладене. Завершили — true.
 */
export const TRANSLATIONS_PUBLIC = true

export const LOCALE_NAMES: Record<Locale, string> = { uk: "Українська", ru: "Русский", en: "English" }
export const LOCALE_SHORT: Record<Locale, string> = { uk: "УКР", ru: "РУС", en: "ENG" }
export const OG_LOCALE: Record<Locale, string> = { uk: "uk_UA", ru: "ru_RU", en: "en_US" }
/**
 * Для Intl. Дати й числа — лише через lib/intl-format.ts, не toLocale*String:
 * Node на сервері сайту знає тільки англійську, і сервер писав би «August 9, 2026».
 */
export const INTL_LOCALE: Record<Locale, string> = { uk: "uk-UA", ru: "ru-RU", en: "en-GB" }

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value)
}

export function toLocale(value: unknown): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE
}

/** Мова й шлях без мовного префікса: "/ru/sermons" → { lang: "ru", path: "/sermons" }. */
export function splitLocale(pathname: string): { lang: Locale; path: string } {
  const match = /^\/(uk|ru|en)(?=\/|$)/.exec(pathname)
  if (!match) return { lang: DEFAULT_LOCALE, path: pathname || "/" }
  const rest = pathname.slice(match[0].length) || "/"
  return { lang: match[1] as Locale, path: rest }
}

/**
 * Шлях цією мовою: localePath("ru", "/sermons") → "/ru/sermons"; українська —
 * без префікса. Зовнішні адреси, якорі, mailto:, tel:, файли (/uploads, /api)
 * лишаються як є.
 */
export function localePath(lang: Locale, href: string): string {
  if (!href.startsWith("/") || href.startsWith("//")) return href
  if (/^\/(api|uploads|admin|embed|cms|_next|icons|images|fonts)(\/|$)/.test(href)) return href
  if (/^\/[^?#]*\.[a-z0-9]{2,5}([?#]|$)/i.test(href)) return href
  const { path } = splitLocale(href)
  if (lang === DEFAULT_LOCALE) return path
  return path === "/" ? `/${lang}` : `/${lang}${path}`
}

export type Dict = Record<string, string>
export type TranslateVars = Record<string, string | number>

/** «Знайдено: {n}» + { n: 5 } → «Знайдено: 5». */
export function format(text: string, vars?: TranslateVars): string {
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole))
}

export type T = (text: string, vars?: TranslateVars) => string

/** Перекладач за словником (для української словник порожній). */
export function makeT(dict: Dict | null | undefined): T {
  return (text, vars) => format((dict && dict[text]) || text, vars)
}

/** Поля блоків і налаштувань, які відвідувач бачить як текст. */
const TEXT_KEYS = new Set([
  "text", "title", "subtitle", "eyebrow", "heading", "caption", "alt", "label", "linkLabel",
  "description", "quote", "author", "note", "reference", "badgeText", "buttonText", "hint",
])

/**
 * Копія блока (чи налаштувань) з перекладеними текстовими полями — і у вкладених
 * списках теж. Посилання, адреси картинок, стилі — як були. Немає перекладу —
 * лишається українське, тож для української це просто копія.
 */
export function translateFields<V>(value: V, t: T): V {
  if (Array.isArray(value)) return value.map((item) => translateFields(item, t)) as V
  if (!value || typeof value !== "object") return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key === "style" || key.endsWith("Style")) out[key] = item
    else if (typeof item === "string") out[key] = item && TEXT_KEYS.has(key) ? t(item) : item
    else out[key] = translateFields(item, t)
  }
  return out as V
}

/**
 * Розділи, перекладені цілком (і підписи, і текст): для них є hreflang і
 * адреси /ru, /en у карті сайту. Сторінки окремих проповідей, новин, пісень —
 * з українським вмістом, тож їхній канонічний варіант — український.
 */
const TRANSLATED_PATHS = new Set([
  "/", "/about", "/contacts", "/news", "/articles", "/photos", "/sermons", "/player", "/videos",
  "/videos/preachers", "/videos/series", "/videos/bible-books", "/bible", "/bible/atlas",
  "/bible/dictionaries", "/songbook", "/notes", "/notes/abc-format", "/live", "/app", "/programs",
])

export function isTranslatedPath(path: string): boolean {
  return TRANSLATED_PATHS.has(path) || /^\/section\/[^/]+$/.test(path)
}

/** Кука, у якій перемикач запам'ятовує мову, обрану людиною. */
export const LANG_COOKIE = "lang"

/**
 * Мова для першого заходу — з налаштувань браузера чи телефона (Accept-Language),
 * за правилом власника: Україна (регіон UA), українська чи російська мова — українська
 * (з 21.11.2026; до того російська вела на /ru); будь-яка інша — англійська. Російську
 * обирають лише перемикачем — його вибір у куці lang. Береться перша (найважливіша)
 * мова зі списку. Без заголовка (роботи, скрипти) — null: лишається українська.
 */
export function detectLocale(acceptLanguage: string | null | undefined): Locale | null {
  if (!acceptLanguage) return null
  const tags = acceptLanguage
    .split(",")
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(";")
      const qParam = params.map((x) => x.trim()).find((x) => x.startsWith("q="))
      const q = qParam ? Number(qParam.slice(2)) : 1
      return { tag: tag.trim().toLowerCase(), q: Number.isFinite(q) ? q : 0, index }
    })
    .filter((t) => t.tag && t.tag !== "*" && t.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index)
  const top = tags[0]
  if (!top) return null
  const [language, region] = top.tag.split(/[-_]/)
  // Власник 21.11.2026: «переключатель на украинском по умолчанию, если настройки системного окружения на
  // украинском или русском языке, при иных настройках — английский. Русский язык переключается исключительно
  // вручную». Тож російська система → українська; /ru — лише з перемикача (кука lang).
  if (region === "ua" || language === "uk" || language === "ru") return "uk"
  return "en"
}
