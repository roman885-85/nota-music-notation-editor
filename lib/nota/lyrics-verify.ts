/**
 * Звірка розпізнаних слів з оригіналом і виправлення за ним.
 *
 * Власник (29.09): «для достовірності правильного розпізнавання потрібно порівнювати
 * розпізнаний документ з оригіналом». Для PDF, набраних у нотних програмах, оригінал слів
 * є точно — у текстовому шарі (lib/nota/pdf-text.ts). Тут розпізнані склади вишиковуються
 * в тому ж порядку, що й надруковані (система за системою, нотоносець за нотоносцем,
 * рядок-куплет за рядком), і вирівнюються з надрукованими (динамічне програмування, як у diff):
 * - збіглий склад замінюється надрукованим — з його літерами, дефісом і розділовими знаками;
 * - шматок, що опинився не на своєму місці (стик сторінок), шукається вдруге окремо;
 * - склад-сміття, якого в оригіналі немає, прибирається;
 * - надруковані склади, яких розпізнавання не побачило, стають на ноти без слів між
 *   збіглими сусідами — якщо таких нот рівно стільки, скільки складів.
 * Ноти не змінюються. Результат — ще й міра: скільки розпізнаних складів підтверджено
 * оригіналом; за нею вирішується, чи можна показувати ноти людям.
 */
import { cloneDoc } from "./score"
import type { PdfSyllable } from "./pdf-text"
import { syllabify } from "./syllables"
import type { NotaDoc, NotaEvent, NoteEvent } from "./types"

export type LyricsCheck = {
  /** Складів в оригіналі (текстовий шар). */
  original: number
  /** Розпізнаних складів. */
  recognized: number
  /** Розпізнаних, що знайшли пару в оригіналі. */
  matched: number
  /** З них — виправлено (текст відрізнявся). */
  corrected: number
  /** Прибрано сміття (розпізнане, якого в оригіналі немає). */
  removed: number
  /** Додано надрукованих складів на ноти, де розпізнавання слів не побачило. */
  added: number
  /** Частка помилкових літер у розпізнаному до виправлення (за збіглими парами). */
  cerBefore: number
  /** Частка розпізнаних складів, підтверджених оригіналом (0..1). */
  confirmed: number
  /** Частка складів оригіналу, що знайшли місце під нотами (0..1). */
  coverage: number
}

/** Рядок слів під нотоносцем: ноти одного голосу однієї системи, один куплет. */
type Line = { notes: NoteEvent[]; verse: number }
/** Розпізнаний склад: нота, куплет, текст без хвоста й хвіст («-» чи «_»). */
type Slot = { ev: NoteEvent; verse: number; text: string; suffix: string; line: number; pos: number }

/** Ноти голосу по порядку (у тріолях теж). */
function notesOf(list: NotaEvent[], out: NoteEvent[] = []): NoteEvent[] {
  for (const e of list) {
    if ("tup" in e) notesOf(e.e, out)
    else if ("n" in e) out.push(e)
  }
  return out
}

/** Рядки слів у порядку читання надрукованого: система → нотоносець → куплет → голос. */
function linesInReadingOrder(doc: NotaDoc): { lines: Line[]; slots: Slot[] } {
  const systems: number[][] = [[]]
  doc.measures.forEach((m, i) => {
    systems[systems.length - 1].push(i)
    if (m.brk) systems.push([])
  })
  if (!systems[systems.length - 1].length) systems.pop()
  const staves = Math.max(0, ...doc.measures.map((m) => m.s.length))
  const lines: Line[] = []
  const slots: Slot[] = []
  for (const sys of systems) {
    for (let s = 0; s < staves; s++) {
      const voices = Math.max(0, ...sys.map((mi) => doc.measures[mi].s[s]?.v.length ?? 0))
      const byVoice: NoteEvent[][] = []
      for (let v = 0; v < voices; v++) byVoice.push(sys.flatMap((mi) => notesOf(doc.measures[mi].s[s]?.v[v] ?? [])))
      const verses = Math.max(0, ...byVoice.flat().map((n) => n.l?.length ?? 0))
      for (let verse = 0; verse < verses; verse++) {
        for (const notes of byVoice) {
          if (!notes.some((n) => n.l?.[verse] && n.l[verse] !== "_")) continue
          const line = lines.length
          lines.push({ notes, verse })
          notes.forEach((ev, pos) => {
            const raw = ev.l?.[verse]
            if (!raw || raw === "_") return
            const m = /^([\s\S]*?)([-_]?)$/u.exec(raw)!
            if (!m[1].trim()) return
            slots.push({ ev, verse, text: m[1], suffix: m[2], line, pos })
          })
        }
      }
    }
  }
  return { lines, slots }
}

/** Для порівняння: малі літери, латинські двійники → кирилиця, «ьі» → «ы», без знаків. */
/**
 * Поділити злитий надрукований кусок на стільки складів, скільки розпізнаних нот під ним: якщо
 * літери ті самі — за межами розпізнаних складів (регістр і знаки — з надрукованого), інакше за
 * правилами складів, коли їх рівно стільки. null — не ділиться.
 */
function splitMerged(text: string, recognized: string[]): string[] | null {
  const want = recognized.map((r) => norm(r).length)
  if (want.every((n) => n > 0) && norm(text) === recognized.map(norm).join("")) {
    const out: string[] = []
    let cur = ""
    let letters = 0
    let k = 0
    for (const ch of text.replace(/‿/g, "")) {
      cur += ch
      if (norm(ch)) letters++
      if (k < want.length - 1 && letters === want[k]) {
        out.push(cur)
        cur = ""
        letters = 0
        k++
      }
    }
    out.push(cur)
    if (out.length === recognized.length && out.every((x) => norm(x))) return out
  }
  const syl = syllabify(text.replace(/‿/g, ""))
  return syl.length === recognized.length ? syl : null
}

/** Склад для порівняння: малі літери, латинські двійники — кирилицею, «ё» → «е», без знаків. */
export function normSyllable(s: string): string {
  return norm(s)
}

function norm(s: string): string {
  const lat: Record<string, string> = { a: "а", e: "е", o: "о", p: "р", c: "с", x: "х", y: "у", k: "к", m: "м", t: "т", h: "н", b: "в" }
  return s
    .toLowerCase()
    .replace(/ьі|ъі|ыі/g, "ы")
    .replace(/[aeopcxykmthb]/g, (ch) => lat[ch] ?? ch)
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]/gu, "")
}

/**
 * Літери, які розпізнавання тексту плутає постійно («Ссмь» — «семь», «Хлс-ба» — «хле-ба»,
 * «кре-Нок» — «кре-пок», «го-по-дны-е» — «го-ло-дны-е»): заміна між ними коштує менше.
 */
const CONFUSED = new Set(["ес", "нп", "лп", "ин", "ий", "шщ", "цщ", "ьъ", "зэ", "о0", "з3", "б6", "тг"].flatMap((p) => [p, p[1] + p[0]]))

/** Відстань редагування (Левенштейн, сплутані літери дешевші); рядок — один на всі виклики (їх мільйони). */
let levRow = new Float64Array(64)
function lev(a: string, b: string): number {
  if (a === b) return 0
  const m = a.length
  const n = b.length
  if (!m) return n
  if (!n) return m
  if (levRow.length <= n) levRow = new Float64Array(n + 1)
  const row = levRow
  for (let j = 0; j <= n; j++) row[j] = j
  for (let i = 1; i <= m; i++) {
    let diag = row[0]
    row[0] = i
    const ca = a[i - 1]
    for (let j = 1; j <= n; j++) {
      const up = row[j]
      const cb = b[j - 1]
      const cost = ca === cb ? 0 : CONFUSED.has(ca + cb) ? 0.4 : 1
      row[j] = Math.min(up + 1, row[j - 1] + 1, diag + cost)
      diag = up
    }
  }
  return row[n]
}

/** Схожість нормалізованих рядків, 0..1. */
function sim(x: string, y: string): number {
  if (!x && !y) return 1
  return 1 - lev(x, y) / Math.max(x.length, y.length, 1)
}

const GAP = -0.55
/**
 * Склеювати (два слова під однією нотою, склад на двох нотах) — лише коли склеєне майже
 * таке саме, як розпізнане («вна» — «в на»): інакше краще пропуск, а пропущений склад потім
 * стане на свою вільну ноту.
 */
const MERGE_MIN = 0.75
const score = (s: number) => (s >= 0.5 ? 2 * s : 4 * (s - 0.5))

/** Крок вирівнювання: розпізнані склади r (1–2) ↔ надруковані t (1–3). */
type Step = { r: number[]; t: number[]; sim: number }

/**
 * Вирівняти розпізнані склади (індекси ri у RN) з надрукованими (ti у TN).
 * global — від початку до кінця (як diff, у смузі довкола діагоналі — щоб і на сотні
 * сторінок вистачало пам'яті); інакше — найкраще місцеве збігання (для шматка, що стоїть
 * не на своєму місці). Склеювання (два-три слова під однією нотою, склад, розірваний
 * на дві ноти) — лише коли склеєне справді схоже на розпізнане.
 */
function align(RN: string[], TN: string[], ri: number[], ti: number[], global: boolean): Step[] {
  const n = ri.length
  const m = ti.length
  if (!n || !m) return []
  const band = global ? Math.max(150, Math.abs(m - n) + Math.ceil(0.12 * Math.max(n, m))) : m
  const lo = new Int32Array(n + 1)
  const hi = new Int32Array(n + 1)
  const off = new Int32Array(n + 2)
  let total = 0
  for (let i = 0; i <= n; i++) {
    const c = (i * m) / n
    lo[i] = global ? Math.max(0, Math.floor(c) - band) : 0
    hi[i] = global ? Math.min(m, Math.ceil(c) + band) : m
    off[i] = total
    total += hi[i] - lo[i] + 1
  }
  off[n + 1] = total
  const val = new Float64Array(total).fill(-Infinity)
  const how = new Uint8Array(total)
  const at = (i: number, j: number) => (i < 0 || j < lo[i] || j > hi[i] ? -1 : off[i] + j - lo[i])
  const get = (i: number, j: number) => {
    const k = at(i, j)
    return k < 0 ? -Infinity : val[k]
  }
  // Склеєні сусідні надруковані склади — за індексом останнього (рахуємо раз, а не в кожній клітинці).
  const T2 = TN.map((x, t) => (t >= 1 ? TN[t - 1] + x : ""))
  const T3 = TN.map((x, t) => (t >= 2 ? TN[t - 2] + TN[t - 1] + x : ""))
  const consecutive = (j: number, k: number) => {
    for (let q = j - k + 1; q < j; q++) if (ti[q] + 1 !== ti[q + 1]) return false
    return true
  }
  let bestK = -1
  let bestV = 0
  for (let i = 0; i <= n; i++) {
    for (let j = lo[i]; j <= hi[i]; j++) {
      const k = at(i, j)
      if (i === 0 && j === 0) {
        val[k] = 0
        continue
      }
      let v = global ? -Infinity : 0
      let h = 0
      const r = i > 0 ? RN[ri[i - 1]] : ""
      if (i > 0 && j > 0) {
        const x = get(i - 1, j - 1) + score(sim(r, TN[ti[j - 1]]))
        if (x > v) [v, h] = [x, 1]
      }
      if (i > 0) {
        const x = get(i - 1, j) + GAP
        if (x > v) [v, h] = [x, 2]
      }
      if (j > 0) {
        const x = get(i, j - 1) + GAP
        if (x > v) [v, h] = [x, 3]
      }
      if (i > 0 && j >= 2 && consecutive(j - 1, 2)) {
        const s = sim(r, T2[ti[j - 1]])
        if (s >= MERGE_MIN) {
          const x = get(i - 1, j - 2) + score(s) + 0.2
          if (x > v) [v, h] = [x, 4]
        }
      }
      if (i > 0 && j >= 3 && consecutive(j - 1, 3)) {
        const s = sim(r, T3[ti[j - 1]])
        if (s >= MERGE_MIN) {
          const x = get(i - 1, j - 3) + score(s) + 0.3
          if (x > v) [v, h] = [x, 6]
        }
      }
      if (i >= 2 && j > 0 && ri[i - 2] + 1 === ri[i - 1]) {
        const s = sim(RN[ri[i - 2]] + r, TN[ti[j - 1]])
        if (s >= MERGE_MIN) {
          const x = get(i - 2, j - 1) + score(s) + 0.2
          if (x > v) [v, h] = [x, 5]
        }
      }
      val[k] = v
      how[k] = h
      if (!global && v > bestV) [bestV, bestK] = [v, k]
    }
  }
  // Назад від кінця (global) чи від найкращої клітинки (місцеве) — до початку чи до нуля.
  let i = n
  let j = m
  if (!global) {
    if (bestK < 0) return []
    i = 0
    while (i < n && off[i + 1] <= bestK) i++
    j = lo[i] + bestK - off[i]
  }
  const steps: Step[] = []
  while (i > 0 || j > 0) {
    const k = at(i, j)
    if (k < 0) break
    if (!global && val[k] <= 0) break
    const h = how[k]
    if (h === 1) {
      steps.push({ r: [ri[i - 1]], t: [ti[j - 1]], sim: sim(RN[ri[i - 1]], TN[ti[j - 1]]) })
      i--
      j--
    } else if (h === 4 || h === 6) {
      const c = h === 4 ? 2 : 3
      const t = ti.slice(j - c, j)
      steps.push({ r: [ri[i - 1]], t, sim: sim(RN[ri[i - 1]], t.map((x) => TN[x]).join("")) })
      i--
      j -= c
    } else if (h === 5) {
      steps.push({ r: [ri[i - 2], ri[i - 1]], t: [ti[j - 1]], sim: sim(RN[ri[i - 2]] + RN[ri[i - 1]], TN[ti[j - 1]]) })
      i -= 2
      j--
    } else if (h === 2) i--
    else if (h === 3) j--
    else break
  }
  return steps.reverse()
}

/** Чи продовжує нота звучання попередньої (ліга): під таку склад не ставлять. */
function tiedFrom(prev: NoteEvent | undefined, ev: NoteEvent): boolean {
  if (!prev) return false
  return prev.n.some((p) => p.endsWith("~") && ev.n.includes(p.slice(0, -1)))
}

/**
 * Звірити й виправити слова. Повертає новий документ і звіт. Якщо в оригіналі складів мало
 * (скан, слова кривими, не текстом) — нічого не змінює (check = null).
 */
/**
 * Динаміка, прочитана розпізнаванням як слова: в оркестровій партитурі з голосом «mp», «mf», «f»
 * інших партій потрапляють у рядок слів («тр», «рр» — кирилицею; «Ї» — курсивне «f»). У «Мой
 * Спаситель» це була половина «складів»: звірка бачила 41 % збігів, хоч справжні слова були на
 * місці (30.09). Складу з самих цих знаків у словах не буває — прибираємо ще до звірки. Так само
 * «a2» — оркестрове «грають обидва».
 */
const DYNAMIC_SYLLABLE = /^(p{1,4}|f{1,4}|m[pf]?|sfz?|fp|fz|rfz?|тр|рр|р{1,3}|ƒ{1,3}|[Її]|a ?[1-4])[<>!.,:;]*$/u

function dropDynamics(doc: NotaDoc): number {
  let dropped = 0
  const walk = (list: NotaEvent[]) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e)
      else if ("n" in e && e.l)
        e.l = e.l.map((x) => {
          if (!x || x === "_" || !DYNAMIC_SYLLABLE.test(x.replace(/[-_]+$/, ""))) return x
          dropped++
          return null
        })
    }
  }
  for (const m of doc.measures) for (const sm of m.s) for (const v of sm.v) walk(v)
  return dropped
}

export function verifyLyrics(input: NotaDoc, original: PdfSyllable[]): { doc: NotaDoc; check: LyricsCheck | null; notes: string[] } {
  if (original.length < 12) return { doc: input, check: null, notes: ["звірка слів: в оригіналі немає тексту (скан) — звіряти нема з чим"] }
  const doc = cloneDoc(input)
  const dynamics = dropDynamics(doc)
  // Прибрана динаміка лишається прибраною, хоч би чим закінчилась звірка.
  const base = dynamics ? cloneDoc(doc) : input
  const { lines, slots } = linesInReadingOrder(doc)
  const notes: string[] = dynamics ? [`звірка слів: прибрано динаміку, прочитану як слова (mp, mf, f…): ${dynamics}`] : []
  if (!slots.length || original.length < slots.length * 0.25) {
    return { doc: base, check: null, notes: [...notes, "звірка слів: в оригіналі немає тексту (скан) — звіряти нема з чим"] }
  }
  const RN = slots.map((s) => norm(s.text))
  const TN = original.map((s) => norm(s.text))
  const n = RN.length
  const m = TN.length
  const all = (k: number) => Array.from({ length: k }, (_, i) => i)
  const steps = align(RN, TN, all(n), all(m), true)

  // Шматки, що лишились без пари (стоять не на своєму місці), — ще раз, серед невикористаних.
  const usedT = new Set(steps.flatMap((s) => s.t))
  const pairedR = new Set(steps.flatMap((s) => s.r))
  const runs: number[][] = []
  for (let i = 0; i < n; i++) {
    if (pairedR.has(i)) continue
    const last = runs[runs.length - 1]
    if (last && last[last.length - 1] === i - 1) last.push(i)
    else runs.push([i])
  }
  let moved = 0
  for (const run of runs) {
    if (run.length < 3) continue
    const free = all(m).filter((t) => !usedT.has(t))
    const local = align(RN, TN, run, free, false)
    const good = local.filter((s) => s.sim >= 0.5).reduce((a, s) => a + s.r.length, 0)
    if (good < Math.max(3, run.length * 0.6)) continue
    for (const s of local) {
      steps.push(s)
      s.t.forEach((t) => usedT.add(t))
      s.r.forEach((r) => pairedR.add(r))
    }
    moved += good
  }

  let matched = 0
  let errChars = 0
  let totalChars = 0
  for (const s of steps) {
    // Пари, які вирівнювання поставило одна проти одної, — це те саме місце в тексті, навіть
    // коли розпізнано геть криво («V» на місці «и»): вирівнювання обирає заміну лише тоді,
    // коли вона дешевша за пропуски, тобто сусіди довкола збіглися. «Підтвердженими» ж
    // рахуємо лише ті, що й самі схожі (≥ 0,5).
    if (s.sim >= 0.5) matched += s.r.length
    const a = s.r.map((r) => RN[r]).join("")
    const b = s.t.map((t) => TN[t]).join("")
    errChars += lev(a, b)
    totalChars += Math.max(a.length, b.length)
  }
  const confirmed = matched / n
  const check: LyricsCheck = {
    original: m,
    recognized: n,
    matched,
    corrected: 0,
    removed: 0,
    added: 0,
    cerBefore: totalChars ? errChars / totalChars : 0,
    confirmed,
    coverage: Math.min(1, usedT.size / m),
  }
  // Виправляти лише тоді, коли звірка впевнена: більшість розпізнаного знайшла пару.
  if (confirmed < 0.5) {
    notes.push(`звірка слів: з оригіналом збіглося лише ${Math.round(confirmed * 100)} % складів — слова не виправлено`)
    return { doc: base, check, notes }
  }

  // Надрукований текст для кроку: кілька слів під однією нотою — через пробіл, зі своїми
  // знаками між ними; дефіс і знак після — від останнього. Дефіси й розділові знаки — з
  // оригіналу, якщо в ньому вони є окремими знаками; інакше лишаються розпізнані.
  const hyphens = original.some((o) => o.hyphen)
  const puncts = original.some((o) => o.punct)
  const printed = (t: number[], oldSuffix: string, oldText: string, piece?: string) => {
    const text = piece ?? t.map((x, k) => original[x].text + (k < t.length - 1 ? original[x].punct : "")).join(" ")
    const last = original[t[t.length - 1]]
    const punct = puncts ? last.punct : (/[,.;:!?…]+$/u.exec(oldText)?.[0] ?? "")
    const suffix = hyphens ? (last.hyphen ? "-" : oldSuffix === "_" ? "_" : "") : oldSuffix
    return text + punct + suffix
  }
  const slotTarget = new Map<number, number[]>()
  // Злитий у текстовому шарі кусок на кількох нотах («Желанный» одним куском — Finale не ставить
  // дефіс між близькими складами, — а під нотами розпізнано «Же-лан-ный»): ділимо його між
  // нотами — за межами розпізнаних складів, коли літери ті самі, або за правилами складів
  // (lib/nota/syllables.ts), коли їх стільки ж, скільки нот. Раніше все слово йшло на першу
  // ноту, а решта лишались без складів.
  const pieceOf = new Map<number, { text: string; last: boolean }>()
  for (const s of steps) {
    const [first, ...rest] = s.r
    slotTarget.set(first, s.t)
    // Один надрукований склад на дві розпізнані ноти: перша отримує його, друга — без слова.
    for (const r of rest) slotTarget.set(r, [])
    if (rest.length && s.t.length === 1) {
      const pieces = splitMerged(original[s.t[0]].text, s.r.map((r) => slots[r].text))
      if (pieces)
        s.r.forEach((r, k) => {
          slotTarget.set(r, s.t)
          pieceOf.set(r, { text: pieces[k], last: k === s.r.length - 1 })
        })
    }
  }
  let corrected = 0
  slots.forEach((slot, idx) => {
    const t = slotTarget.get(idx)
    if (!t) {
      slot.ev.l![slot.verse] = null
      check.removed++
      return
    }
    if (!t.length) {
      slot.ev.l![slot.verse] = null
      return
    }
    const piece = pieceOf.get(idx)
    const next = piece && !piece.last ? `${piece.text}-` : printed(t, slot.suffix, slot.text, piece?.text)
    if (next !== slot.text + slot.suffix) {
      corrected++
      slot.ev.l![slot.verse] = next
    }
  })

  // Надруковані склади, яких розпізнавання не побачило: між двома збіглими сусідами в тому
  // самому рядку (чи між краєм рядка й збіглим складом того ж надрукованого рядка) стоять
  // ноти без слів — якщо їх рівно стільки, скільки пропущених складів, ставимо склади на
  // них по порядку.
  const byLine = new Map<number, { pos: number; t: number[] }[]>()
  slots.forEach((slot, idx) => {
    const t = slotTarget.get(idx)
    if (!t?.length) return
    const list = byLine.get(slot.line) ?? []
    list.push({ pos: slot.pos, t })
    byLine.set(slot.line, list)
  })
  const sameRow = (a: number, b: number) => original[a].page === original[b].page && original[a].row === original[b].row
  for (const [li, anchors] of byLine) {
    const line = lines[li]
    const verse = line.verse
    /** Вільні ноти між позиціями (не включно): без слова, не продовження ліги, не форшлаг. null — там розспів. */
    const holesBetween = (from: number, to: number): NoteEvent[] | null => {
      const holes: NoteEvent[] = []
      let melisma = from >= 0 && /_$/.test(line.notes[from].l?.[verse] ?? "")
      for (let p = from + 1; p < to; p++) {
        const ev = line.notes[p]
        const cur = ev.l?.[verse]
        if (cur === "_") melisma = true
        if (cur || ev.grace || tiedFrom(line.notes[p - 1], ev)) continue
        holes.push(ev)
      }
      return melisma ? null : holes
    }
    const fill = (holes: NoteEvent[] | null, missing: number[]) => {
      if (!holes || !missing.length || holes.length !== missing.length) return
      holes.forEach((ev, q) => {
        const l = (ev.l ??= [])
        while (l.length <= verse) l.push(null)
        l[verse] = printed([missing[q]], "", "")
        usedT.add(missing[q])
        check.added++
      })
    }
    anchors.sort((a, b) => a.pos - b.pos)
    // Початок рядка: пропущені склади того ж надрукованого рядка перед першим збіглим.
    const first = anchors[0]
    const lead: number[] = []
    for (let t = first.t[0] - 1; t >= 0 && !usedT.has(t) && sameRow(t, first.t[0]) && lead.length < 8; t--) lead.unshift(t)
    fill(holesBetween(-1, first.pos), lead)
    for (let k = 1; k < anchors.length; k++) {
      const a = anchors[k - 1]
      const b = anchors[k]
      const from = a.t[a.t.length - 1] + 1
      const to = b.t[0]
      if (to <= from || to - from > 8) continue
      const missing: number[] = []
      for (let t = from; t < to; t++) if (!usedT.has(t)) missing.push(t)
      if (missing.length !== to - from) continue
      fill(holesBetween(a.pos, b.pos), missing)
    }
    // Кінець рядка: пропущені склади того ж надрукованого рядка після останнього збіглого.
    const last = anchors[anchors.length - 1]
    const lastT = last.t[last.t.length - 1]
    const tail: number[] = []
    for (let t = lastT + 1; t < m && !usedT.has(t) && sameRow(t, lastT) && tail.length < 8; t++) tail.push(t)
    fill(holesBetween(last.pos, line.notes.length), tail)
  }

  for (const line of lines) {
    for (const ev of line.notes) {
      while (ev.l && ev.l.length && !ev.l[ev.l.length - 1]) ev.l.pop()
      if (ev.l && !ev.l.length) delete ev.l
    }
  }
  check.corrected = corrected
  check.coverage = Math.min(1, usedT.size / m)
  notes.push(
    `звірка слів з оригіналом (текст PDF): складів в оригіналі ${m}, розпізнано ${n}, підтверджено ${matched} (${Math.round(confirmed * 100)} %), ` +
      `виправлено ${corrected}, прибрано сміття ${check.removed}, додано пропущених ${check.added}` +
      (moved ? `, знайдено не на своєму місці ${moved}` : "") +
      `; помилкових літер у розпізнаному було ${Math.round(check.cerBefore * 100)} %; ` +
      `місце під нотами знайшли ${Math.round(check.coverage * 100)} % складів оригіналу`,
  )
  return { doc, check, notes }
}
