/**
 * Слова після розпізнавання тексту (Tesseract у Audiveris): помилки, які програма робить
 * постійно, а людина бачить одразу. Виправляємо лише там, де правильне написання
 * однозначне, — правильний текст лишається як був.
 *
 * - «ьі» замість «ы» («мьі», «сьін»): так російське «ы» читає українська модель, у якій цієї
 *   літери немає. Лише в російському тексті (у жодній із двох мов «ьі» не буває).
 * - Однолітерний прийменник, прилиплий до слова з великої: «вГо-спо-де» → «в Го-спо-де»,
 *   «кТе-бе» → «к Те-бе» (обидва слова під однією нотою, як у збірці; пробіл, як у
 *   словах із караоке-MIDI).
 * - Велика літера всередині слова:
 *   - склад-продовження з однієї великої літери: «мо-И» → «мо-и», «спа-се-ни-И» → «…-и»;
 *   - склад-продовження, що починається з великої, де слова з неї початися не може:
 *     «сер-Дце» → «сер-дце» (зі «дц» слова не починаються); «Бог», «Друг» після дефіса
 *     лишаються — це може бути справжнє слово з великої після зайвого дефіса;
 *   - велика після малої в тому самому складі, коли далі немає голосної (з неї нове слово
 *     не почнеться): «ду-юсЬ» → «ду-юсь», «сеРд-» → «серд-».
 *
 * Мова: мова твору з бази (meta.lang) — точно; інакше (редактор) — за самим текстом,
 * а мова сторінки лише розв'язує нічию.
 */

import type { NotaDoc, NotaEvent, NoteEvent } from "./types"

export type LyricsReport = { changes: string[] }

const VOWEL = /[аеёиоуыэюяіїєaeiouy]/i
/** Однолітерні прийменники й сполучники (російські й українські). */
const PREPOSITION = /^([вксоуиаязйі])([А-ЯЁІЇЄҐ][а-яёіїєґ'’ʼ]*[аеёиоуыэюяіїє][а-яёіїєґ'’ʼ]*)(.*)$/u
/**
 * Початок слова, якого не буває: приголосна з цієї групи, а за нею приголосна, з якою
 * слова в російській і українській не починаються («дц», «дч», «цк»…). Досить для
 * літер, які розпізнавання найчастіше плутає за розміром (Д, Ц, Щ, Ч, Ш, Ж).
 */
const IMPOSSIBLE_START = /^(д[цчщкпстфхшж]|ц[бвгджзклмнпрстфхцчшщ]|щ[бвгджзклмнпстфхцчшщ]|ч[бгджзкпсфхцчшщ]|ш[бгджзцчщ]|ж[бкпстфхцчшщ])/

/** Ноти кожного голосу (нотоносець + голос) по порядку тактів. */
function voiceRows(doc: NotaDoc): NoteEvent[][] {
  const rows = new Map<string, NoteEvent[]>()
  const walk = (list: NotaEvent[], key: string) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e, key)
      else if ("n" in e) {
        const row = rows.get(key) ?? []
        row.push(e)
        rows.set(key, row)
      }
    }
  }
  doc.measures.forEach((m) => m.s.forEach((sm, s) => sm.v.forEach((v, vi) => walk(v, `${s}:${vi}`))))
  return [...rows.values()]
}

/** Російський текст? Російські літери (і «ьі» — те саме «ы») проти українських. */
function looksRussian(text: string): number {
  const ru = (text.match(/[ыэъё]|[ьъ][іi]/gi) ?? []).length
  const uk = (text.match(/[їєґ]|(?<![ьъЬЪ])[іІ]/g) ?? []).length
  return ru - uk
}

/**
 * Мова для виправлень: known — мова твору з бази (точна), hint — мова сторінки (підказка).
 * Повертає "ru", якщо текст російський, інакше інше чи "".
 */
export function lyricsLang(doc: NotaDoc, known?: string, hint?: string): string {
  const k = (known ?? "").slice(0, 2).toLowerCase()
  if (k) return k
  const text = voiceRows(doc)
    .flatMap((row) => row.flatMap((n) => n.l ?? []))
    .filter((x): x is string => !!x && x !== "_")
    .join(" ")
  const score = looksRussian(text)
  if (score > 0) return "ru"
  if (score < 0) return "uk"
  return (hint ?? "").slice(0, 2).toLowerCase()
}

/** Склад «тіло + хвіст» (хвіст — дефіс чи лінія розспіву в кінці). */
function split(s: string): [string, string] {
  const m = /^([\s\S]*?)([-_]?)$/u.exec(s)!
  return [m[1], m[2]]
}

function isUpper(ch: string): boolean {
  return ch !== ch.toLowerCase() && ch === ch.toUpperCase()
}

function isLower(ch: string): boolean {
  return ch !== ch.toUpperCase() && ch === ch.toLowerCase()
}

/** Латинські літери, що на письмі не відрізняються від кириличних. */
const LATIN_TO_CYR: Record<string, string> = {
  a: "а", e: "е", o: "о", p: "р", c: "с", x: "х", y: "у", A: "А", B: "В", C: "С", E: "Е", H: "Н", K: "К", M: "М", O: "О", P: "Р", T: "Т", X: "Х",
}

/**
 * Склад цілком із латинських двійників кириличних літер у кириличному куплеті: «pa» → «ра»,
 * «He» → «Не». (Змішані склади виправляє доводка раніше; цілком латинські вона лишає.)
 */
function fixLatinTwin(body: string): string {
  const letters = body.replace(/[^\p{L}]/gu, "")
  if (!letters || [...letters].some((ch) => !LATIN_TO_CYR[ch])) return body
  return body.replace(/[a-zA-Z]/g, (ch) => LATIN_TO_CYR[ch] ?? ch)
}

/** «ьі» → «ы» (і «ЬІ» → «Ы»); латинська «i» після «ь» — так само. */
function fixYeru(body: string): string {
  return body.replace(/[ьъ][іi]/g, "ы").replace(/[ЬЪ][ІI]/g, "Ы").replace(/[ьъ][ІI]|[ЬЪ][іi]/g, (x) => (isUpper(x[1]) ? "Ы" : "ы"))
}

/**
 * Велика після малої в складі, коли до кінця складу немає голосної: «юсЬ» → «юсь»,
 * «сеРд» → «серд». Якщо голосна є («лишьТвой»), це може бути два злиплі слова — лишаємо.
 */
function fixInnerCapital(body: string): string {
  const chars = [...body]
  for (let i = 1; i < chars.length; i++) {
    if (!isUpper(chars[i]) || !isLower(chars[i - 1])) continue
    const rest = chars.slice(i).join("")
    if (VOWEL.test(rest) && !/^[ЬЪЫ]/.test(rest)) continue
    // Лише літери до кінця (розділові знаки лишаємо, як є).
    for (let j = i; j < chars.length; j++) chars[j] = chars[j].toLowerCase()
    break
  }
  return chars.join("")
}

/**
 * Виправити слова після розпізнавання (див. опис файлу). Повертає нову партитуру;
 * що зроблено — у report.
 */
export function normalizeOcrLyrics(input: NotaDoc, lang: string, report?: LyricsReport): NotaDoc {
  const doc: NotaDoc = JSON.parse(JSON.stringify(input))
  const russian = lang === "ru"
  let yeru = 0
  let preps = 0
  let cases = 0
  let latin = 0
  for (const row of voiceRows(doc)) {
    const verses = Math.max(0, ...row.map((n) => n.l?.length ?? 0))
    for (let v = 0; v < verses; v++) {
      const notes = row.filter((n) => n.l?.[v] && n.l[v] !== "_")
      // Куплет, написаний цілком великими, — так і задумано: регістр не чіпаємо.
      const letters = notes.map((n) => n.l![v]!).join("")
      const upper = letters.replace(/[^\p{Lu}]/gu, "").length
      const lower = letters.replace(/[^\p{Ll}]/gu, "").length
      const caseOk = lower > upper
      // Куплет кириличний (латинських літер — поодинокі): склади-двійники з латиниці — кирилицею.
      const cyr = (letters.match(/[\u0400-\u04ff]/g) ?? []).length
      const lat = (letters.match(/[a-z]/gi) ?? []).length
      const cyrillic = cyr >= 10 && lat * 5 <= cyr
      let continues = false
      for (const n of notes) {
        const [raw, tail] = split(n.l![v]!)
        let body = raw
        if (cyrillic) {
          const fixed = fixLatinTwin(body)
          if (fixed !== body) latin++
          body = fixed
        }
        if (russian) {
          const fixed = fixYeru(body)
          if (fixed !== body) yeru++
          body = fixed
        }
        if (caseOk) {
          const first = [...body.replace(/^[^\p{L}]+/u, "")]
          const lead = body.slice(0, body.length - first.join("").length)
          const word = first.join("")
          if (continues && first.length === 1 && isUpper(first[0])) {
            // «мо-И» → «мо-и»
            body = lead + word.toLowerCase()
            cases++
          } else if (continues && first.length > 1 && isUpper(first[0]) && isLower(first[1]) && IMPOSSIBLE_START.test(word.toLowerCase())) {
            // «сер-Дце» → «сер-дце»
            body = lead + word[0].toLowerCase() + word.slice(1)
            cases++
          } else if (!continues) {
            const m = PREPOSITION.exec(word)
            if (m) {
              // «вГо-» → «в Го-»
              body = `${lead}${m[1]} ${m[2]}${m[3]}`
              preps++
            }
          }
          const inner = fixInnerCapital(body)
          if (inner !== body) {
            body = inner
            cases++
          }
        }
        if (body !== raw) n.l![v] = body + tail
        continues = tail === "-"
      }
    }
  }
  const parts: string[] = []
  if (latin) parts.push(`латиницю замість кирилиці: ${latin}`)
  if (yeru) parts.push(`«ьі» → «ы»: ${yeru}`)
  if (preps) parts.push(`прийменник відокремлено від слова: ${preps}`)
  if (cases) parts.push(`велику літеру всередині слова виправлено: ${cases}`)
  if (parts.length) report?.changes.push(`слова після розпізнавання тексту — ${parts.join(", ")}`)
  return doc
}
