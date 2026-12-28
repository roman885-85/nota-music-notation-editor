/**
 * Слова темпу з розпізнаного тексту: «Brlghtshuffle» → «Bright shuffle». Окремо від решти, бо потрібні й читачеві нот
 * (tools/omr), який іде в браузер: зайвого з собою не тягне.
 */

/** Слова темпу й манери, які розпізнавання часто читає з однією помилкою («Brlght») чи злитно («Brightshuffle»). */
const TEMPO_DICT = ["bright", "moderate", "moderately", "medium", "slowly", "steady", "shuffle", "swing", "straight", "disco", "ballad", "latin", "groove", "tempo", "allegro", "allegretto", "andante", "andantino", "moderato", "vivace", "presto", "adagio", "largo", "lento", "maestoso", "rubato"]

/** Відстань Левенштейна не більша за 1. */
export function nearWord(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1)
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
}

/** Слово словника, до якого розпізнавання помилилось на літеру (від 5 літер), — або null. */
function dictWord(token: string): string | null {
  const t = token.toLowerCase()
  if (t.length < 5) return null
  return TEMPO_DICT.find((d) => nearWord(t, d)) ?? null
}

/** Виправити слова темпу: «Brlghtshuffle» → «Bright shuffle» (зберігаючи велику першу літеру). */
export function fixTempoWords(text: string): string {
  const cap = (d: string, like: string) => (/^\p{Lu}/u.test(like) ? d[0].toUpperCase() + d.slice(1) : d)
  return text
    .split(/\s+/)
    .map((token) => {
      if (TEMPO_DICT.includes(token.toLowerCase())) return token
      const one = dictWord(token)
      if (one) return cap(one, token)
      for (let i = 4; i <= token.length - 4; i++) {
        const left = TEMPO_DICT.includes(token.slice(0, i).toLowerCase()) ? token.slice(0, i).toLowerCase() : dictWord(token.slice(0, i))
        const right = TEMPO_DICT.includes(token.slice(i).toLowerCase()) ? token.slice(i).toLowerCase() : dictWord(token.slice(i))
        if (left && right) return `${cap(left, token)} ${right}`
      }
      return token
    })
    .join(" ")
}
