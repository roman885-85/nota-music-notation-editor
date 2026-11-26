/**
 * Поділ слів на склади для співу — так, як їх підписують під нотами в
 * наших збірках: «Сла-ва», «Хрис-тос», «Гос-по-ди», «сер-це», «І-і-сус».
 *
 * Правило — відкриті склади, як у хорових збірках (редактор завжди дає
 * поправити руками): у кожному складі одна голосна; приголосні між
 * голосними йдуть до наступного складу («Хри-стос», «Го-спо-ди»,
 * «Ми-ло-сті»), крім сонорної першою («сер-це», «сон-це», «пол-ку»);
 * «й», «ь», «ъ» і апостроф лишаються з тим, що перед ними («Бо-жий»,
 * «сіль-ський», «п'ять»), але приголосна з «ь» перед голосною починає
 * наступний склад («пе-нье», «се-мья»). Працює для української, російської й латиниці.
 */

const VOWELS = /[аеєиіїоуюяыэёaeiouyàáâäèéêëìíîïòóôöùúûüÿ]/i
const LETTER = /[\p{L}'’ʼ]/u
/** Знаки, що не бувають початком складу. */
const STICKY = /[йьъ'’ʼ]/i
const SONORANT = /[рлмнйrlmn]/i

/** Склади одного слова (без розділових знаків по краях — вони лишаються при першому/останньому складі). */
export function syllabify(word: string): string[] {
  const chars = [...word]
  const isVowel = chars.map((c) => VOWELS.test(c))
  const vowelIdx = isVowel.flatMap((v, i) => (v ? [i] : []))
  if (vowelIdx.length < 2) return [word]
  const cuts: number[] = []
  for (let k = 0; k < vowelIdx.length - 1; k++) {
    const a = vowelIdx[k]
    const b = vowelIdx[k + 1]
    // Приголосні (і знаки) між двома голосними.
    const between = chars.slice(a + 1, b)
    const letters = between.filter((c) => LETTER.test(c))
    if (letters.length !== between.length) {
      // Дефіс чи інший знак усередині слова — ріжемо там, де він.
      const at = between.findIndex((c) => !LETTER.test(c))
      cuts.push(a + 1 + at + 1)
      continue
    }
    if (between.length === 0) {
      cuts.push(b)
      continue
    }
    // Приголосна з «ь» перед голосною — початок наступного складу: «пе-нье»,
    // «се-мья», «ста-тья», «бла-го-сло-ве-нье» (так у збірках; «пень-е» — ні).
    if (between.length >= 2 && /[ьЬ]/.test(between[between.length - 1]) && !STICKY.test(between[between.length - 2])) {
      const rest = between.length - 2
      cuts.push(a + 1 + (rest > 0 && SONORANT.test(between[0]) ? 1 : 0))
      continue
    }
    // Скільки лишити в попередньому складі: «й/ь/ъ/'» завжди з попереднім.
    let keep = 0
    const consonants = between.length
    // Сонорна (чи «й») першою в групі — закриває попередній склад.
    if (consonants > 1 && SONORANT.test(between[0])) keep = 1
    else if (STICKY.test(between[0])) keep = 1
    // «ь», «ъ», апостроф одразу після неї — теж з попереднім.
    while (keep > 0 && keep < consonants && STICKY.test(between[keep])) keep++
    if (keep >= consonants && consonants > 1 && !STICKY.test(between[consonants - 1])) keep = consonants - 1
    cuts.push(a + 1 + keep)
  }
  const out: string[] = []
  let from = 0
  for (const c of cuts) {
    if (c <= from || c >= chars.length) continue
    out.push(chars.slice(from, c).join(""))
    from = c
  }
  out.push(chars.slice(from).join(""))
  return out.filter(Boolean)
}

/**
 * Текст куплету → склади для нот у форматі Nota: «Сла-», «ва», «Бо-», «гу».
 * Слова, де вже є дефіси («Сла-ва»), діляться лише по дефісах — так людина
 * може задати поділ сама. «_» — розспів (нота тягне попередній склад),
 * «*» — нота без складу; обидва можна й усередині слова («Сла-_-ва»).
 * Без hyphenate слова без дефісів не діляться.
 */
export function lyricSyllables(text: string, hyphenate = true): string[] {
  const out: string[] = []
  for (const word of text.replace(/[­]/g, "").split(/\s+/).filter(Boolean)) {
    // «_» — розспів (нота тягне попередній склад), «*» — нота без складу.
    if (/^[_*]+$/.test(word)) {
      for (const ch of word) out.push(ch)
      continue
    }
    const pieces = word.includes("-") && !/^-|-$/.test(word) ? word.split("-") : hyphenate ? syllabify(word) : [word]
    pieces.forEach((p, i) => {
      if (p === "_" || p === "*") out.push(p)
      else out.push(i < pieces.length - 1 ? `${p}-` : p)
    })
  }
  return out
}

/** Склад Nota → чистий текст (без дефіса й лінії розспіву). */
export function syllableText(s: string | null | undefined): string {
  if (!s || s === "_") return ""
  return s.replace(/[-_\u2010]$/, "")
}

/** Склади назад у текст: «Сла-», «ва» → «Слава». */
export function joinSyllables(list: (string | null | undefined)[]): string {
  let out = ""
  for (const s of list) {
    if (!s || s === "_") continue
    // «‐» (U+2010) — дефіс-знак: слово продовжується в іншому голосі; у тексті цього голосу лишається з дефісом.
    if (s.endsWith("-")) out += s.slice(0, -1)
    else out += `${s.replace(/_$/, "")} `
  }
  return out.trim()
}
