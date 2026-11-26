/**
 * Перенесені слова — проти надрукованого тексту PDF (журнал, п. 26).
 *
 * Перенесення слів з розпізнаного PDF на ноти з MIDI (lib/nota/lyrics-transfer.ts) перевіряє
 * склади по одному: чи це слово, чи лягло на надійну пару нот. Але куплет з окремих «справжніх»
 * складів ще не текст: у «Утро… Листья искрятся росой» прийнявся рядок «Бьёт-ся дость ток
 * веч-ность» — склади різних місць, переставлені й з дірами. Коли PDF набраний у нотній програмі,
 * точний текст відомий (lib/nota/pdf-text.ts), і кожен куплет можна звірити з ним: склади мають
 * іти в тому самому порядку, що надруковані (не більше 5 % чужих), і без дір — пропущених
 * надрукованих складів посеред рядків, по яких куплет іде (не більше 15 %). У текстовому шарі
 * склади бувають злиплі («Помни», а під нотами «Пом-ни») — тож кусок надрукованого може
 * відповідати двом-трьом складам під нотами й навпаки. Куплет, що не пройшов, не переноситься;
 * решта — так.
 */
import { normSyllable } from "./lyrics-verify"
import { syllabify } from "./syllables"
import type { PdfSyllable } from "./pdf-text"
import { cloneDoc } from "./score"
import type { NotaDoc, NotaEvent, NoteEvent } from "./types"

export const PRINTED = { order: 0.95, holes: 0.15, empty: 0.2, min: 8 }

type Verse = { notes: NoteEvent[]; texts: string[] }

type VoiceNotes = { notes: NoteEvent[]; cont: Set<NoteEvent> }

/** Ноти кожного голосу кожного нотоносця по порядку; продовження ліги (та сама верхня висота) — позначені. */
function voiceNotes(doc: NotaDoc): VoiceNotes[] {
  const out: VoiceNotes[] = []
  const staves = Math.max(0, ...doc.measures.map((m) => m.s.length))
  for (let st = 0; st < staves; st++) {
    const voices = Math.max(0, ...doc.measures.map((m) => m.s[st]?.v.length ?? 0))
    for (let v = 0; v < voices; v++) {
      const notes: NoteEvent[] = []
      const cont = new Set<NoteEvent>()
      let prevTop: string | null = null
      const walk = (list: NotaEvent[]) => {
        for (const e of list) {
          if ("tup" in e) walk(e.e)
          else if ("n" in e) {
            if (e.grace) continue
            const top = e.n[e.n.length - 1]
            if (prevTop && prevTop.endsWith("~") && prevTop.replace(/~$/, "") === top.replace(/~$/, "")) cont.add(e)
            notes.push(e)
            prevTop = top
          } else prevTop = null
        }
      }
      for (const m of doc.measures) walk(m.s[st]?.v[v] ?? [])
      out.push({ notes, cont })
    }
  }
  return out
}

/** Частка нот голосу (без продовжень ліги) між першим і останнім складом куплету, що лишились без складу. */
function emptyShare(line: VoiceNotes, verse: Verse, k: number): number {
  const own = line.notes.filter((n) => !line.cont.has(n))
  const at = verse.notes.map((n) => own.indexOf(n)).filter((i) => i >= 0)
  if (at.length < 2) return 0
  const lo = Math.min(...at)
  const hi = Math.max(...at)
  let empty = 0
  for (let i = lo; i <= hi; i++) if (!(own[i].l?.[k] && own[i].l![k] !== "_")) empty++
  return empty / (hi - lo + 1)
}

/** Найчастіший крок між сусідніми рядками куплету (номери рядків у порядку читання); 1 — за замовчуванням. */
function verseStride(at: number[]): number {
  const steps = new Map<number, number>()
  for (let i = 1; i < at.length; i++) steps.set(at[i] - at[i - 1], (steps.get(at[i] - at[i - 1]) ?? 0) + 1)
  let best = 1
  let most = 0
  for (const [k, n] of steps) if (k > 0 && (n > most || (n === most && k < best))) (best = k), (most = n)
  return best
}

/** Склади куплету k у порядку нот (нотоносці й голоси по черзі, як у lib/nota/lyrics-transfer.ts). */
function verses(doc: NotaDoc): Verse[] {
  const out: Verse[] = []
  const walk = (list: NotaEvent[]) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e)
      else if ("n" in e)
        (e.l ?? []).forEach((x, k) => {
          if (!x || x === "_") return
          const v = (out[k] ??= { notes: [], texts: [] })
          v.notes.push(e)
          v.texts.push(x)
        })
    }
  }
  const staves = Math.max(0, ...doc.measures.map((m) => m.s.length))
  for (let s = 0; s < staves; s++) {
    const voices = Math.max(0, ...doc.measures.map((m) => m.s[s]?.v.length ?? 0))
    for (let v = 0; v < voices; v++) for (const m of doc.measures) walk(m.s[s]?.v[v] ?? [])
  }
  return out
}

/**
 * Вирівняти склади куплету P з надрукованими T (обидва — нормовані): крок — склад до складу, або
 * 2–3 склади P до одного куска T (злиплі в текстовому шарі), або склад P до двох кусків T; решта —
 * пропуски. Повертає, скільки складів P стали в пару, і номери надрукованих, що стали.
 */
function alignPrinted(P: string[], T: string[]): { matched: number; used: number[]; pairs: [number, number, number, number][] } {
  const n = P.length
  const m = T.length
  const W = m + 1
  const score = new Float64Array((n + 1) * W).fill(-1)
  const from = new Int32Array((n + 1) * W).fill(-1)
  // Крок: [di, dj]; пропуски — [1, 0] і [0, 1].
  const steps: [number, number][] = [[1, 1], [2, 1], [3, 1], [1, 2], [1, 0], [0, 1]]
  score[0] = 0
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= m; j++) {
      const here = score[i * W + j]
      if (here < 0) continue
      steps.forEach(([di, dj], k) => {
        const ni = i + di
        const nj = j + dj
        if (ni > n || nj > m) return
        let gain = 0
        if (di && dj) {
          const a = P.slice(i, ni).join("")
          const b = T.slice(j, nj).join("")
          if (!a || a !== b) return
          gain = di
        }
        const at = ni * W + nj
        if (here + gain > score[at]) {
          score[at] = here + gain
          from[at] = i * W * 8 + j * 8 + k
        }
      })
    }
  const used: number[] = []
  // Пари кусків: [перший склад P, скільки складів P, перший кусок T, скільки кусків T].
  const pairs: [number, number, number, number][] = []
  let i = n
  let j = m
  while (i > 0 || j > 0) {
    const f = from[i * W + j]
    if (f < 0) break
    const k = f % 8
    const pi = Math.floor(f / 8 / W)
    const pj = Math.floor(f / 8) % W
    const [di, dj] = steps[k]
    if (di && dj) {
      for (let t = pj; t < pj + dj; t++) used.unshift(t)
      pairs.unshift([pi, di, pj, dj])
    }
    i = pi
    j = pj
  }
  return { matched: score[n * W + m], used, pairs }
}

/**
 * Лише слова під нотами. У текстовому шарі є й інше: буквені акорди над нотоносцем («Cm», «Gm/D»,
 * «m» — у 2164 їх ціла низка між рядками слів), а після нот — куплети, надруковані віршем («Проходят
 * дни, проходят годы…» цілими словами). Рядок слів під нотами розбитий на склади — у ньому є
 * переноси; рядок без жодного переносу — не з-під нот. Латиниця в кириличному тексті — акорди.
 */
export function lyricRowsOnly(printed: PdfSyllable[]): PdfSyllable[] {
  const letters = printed.map((p) => p.text).join("")
  const cyr = (letters.match(/[А-Яа-яЁёІіЇїЄєҐґ]/g) ?? []).length
  const lat = (letters.match(/[A-Za-z]/g) ?? []).length
  const cyrillic = cyr >= (cyr + lat) * 0.7
  const hyphened = new Set(printed.filter((p) => p.hyphen).map((p) => `${p.page}:${p.row}`))
  return printed.filter((p) => hyphened.has(`${p.page}:${p.row}`) && !(cyrillic && !/[А-Яа-яЁёІіЇїЄєҐґ]/.test(p.text)))
}

/**
 * syllables — складів куплету; inOrder — скільки з них стали в пару з надрукованими; holes —
 * пропущених надрукованих; removed — прибрано складів (слова-домисли розпізнавання).
 */
export type VerseCheck = { verse: number; syllables: number; inOrder: number; holes: number; kept: boolean; why?: string; removed?: number }

/**
 * Звірити куплети з надрукованим текстом. doc — з перенесеними словами; повертає документ, де
 * лишились лише куплети, що читаються як надруковано (номери куплетів — підряд), і звіт по кожному.
 */
export function checkAgainstPrinted(doc: NotaDoc, source: PdfSyllable[]): { doc: NotaDoc; checks: VerseCheck[] } {
  const printed = lyricRowsOnly(source)
  const T = printed.map((p) => normSyllable(p.text))
  const rowOf = printed.map((p) => `${p.page}:${p.row}`)
  const rows = new Map<string, number[]>()
  rowOf.forEach((r, i) => rows.set(r, [...(rows.get(r) ?? []), i]))
  const checks: VerseCheck[] = []
  const out = cloneDoc(doc)
  const list = verses(out)
  const lines = voiceNotes(out)
  let changed = false
  // Спершу — де ліг кожен куплет: рядок, де збіглось хоч два склади й чверть рядка, — його рядок
  // (окремий спільний склад «и», «в» у рядку іншого куплету — ні).
  const aligned = list.map((v) => (v ? alignPrinted(v.texts.map(normSyllable), T) : null))
  const touchedBy = aligned.map((a) => {
    const count = new Map<string, number>()
    for (const t of a?.used ?? []) count.set(rowOf[t], (count.get(rowOf[t]) ?? 0) + 1)
    return new Set([...count.keys()].filter((r) => count.get(r)! >= Math.max(2, rows.get(r)!.length * 0.25)))
  })
  list.forEach((v, k) => {
    if (!v) return
    const P = v.texts.map(normSyllable)
    const { matched, used, pairs } = aligned[k]!
    // Слово, якого в надрукованому немає зовсім (розпізнавання додало від себе: «и так земная» при
    // надрукованому «И земная»), — прибрати, якщо таких не більше десятої частини куплету.
    let why: string | undefined
    const hit = new Set(pairs.flatMap(([a, n]) => Array.from({ length: n }, (_, i) => a + i)))
    const words: number[][] = []
    v.texts.forEach((x, i) => (i > 0 && /[-–]\s*$/.test(v.texts[i - 1]) ? words[words.length - 1].push(i) : words.push([i])))
    const extra = words.filter((w) => w.every((i) => !hit.has(i))).flat()
    let inOrder = matched
    let size = P.length
    if (extra.length && extra.length <= P.length * 0.1 && matched / Math.max(1, P.length - extra.length) >= PRINTED.order) {
      for (const i of extra) {
        const n = v.notes[i]
        const l = [...(n.l ?? [])]
        l[k] = null
        while (l.length && !l[l.length - 1]) l.pop()
        if (l.length) n.l = l
        else delete n.l
      }
      size -= extra.length
      changed = true
    }
    inOrder = matched
    // Розірване слово: між складами одного надрукованого слова діра («Ро-дил-[ся] Ты» →
    // «Ро-дил-ты», «Спус-ти-[лись на] зем-лю» → «Спус-ти-зем-лю») — на сторінці виходить чужа
    // гібридна «слово». Таке слово прибираємо цілим; забагато таких (понад 15 %) — куплет геть.
    const tOf = new Map<number, [number, number]>()
    for (const [a, n, t, m] of pairs) for (let i = a; i < a + n; i++) tOf.set(i, [t, t + m - 1])
    const broken = new Set<number>()
    for (let i = 0; i + 1 < P.length; i++) {
      const a = tOf.get(i)
      const b = tOf.get(i + 1)
      if (a && b && a[0] === b[0]) continue
      const printedGoesOn = a && printed[a[1]].hyphen
      const printedCameFrom = b && b[0] > 0 && printed[b[0] - 1].hyphen && rowOf[b[0] - 1] === rowOf[b[0]]
      if (printedGoesOn && (!b || b[0] !== a![1] + 1)) broken.add(i)
      if (printedCameFrom && (!a || a[1] !== b![0] - 1)) broken.add(i + 1)
    }
    const cut = words.filter((w) => w.some((i) => broken.has(i))).flat().filter((i) => v.notes[i].l?.[k])
    if (cut.length > P.length * 0.15) why = `розірвані слова (без складу посередині): ${cut.length} складів`
    else if (cut.length) {
      for (const i of cut) {
        const n = v.notes[i]
        const l = [...(n.l ?? [])]
        l[k] = null
        while (l.length && !l[l.length - 1]) l.pop()
        if (l.length) n.l = l
        else delete n.l
      }
      size -= cut.length
      inOrder -= cut.filter((i) => hit.has(i)).length
      changed = true
    }
    // Діри: у рядках, по яких іде куплет, — ненадруковані посеред його відрізка; на стику рядків —
    // хвіст попереднього рядка й початок наступного.
    // Рядок — куплету, лише коли збіглось хоч два склади й чверть рядка: окремий спільний склад
    // («и», «в») у рядку іншого куплету — не його рядок.
    const touched = [...touchedBy[k]]
    let holes = 0
    // Рядки між рядками куплету, де не лягло нічого, — теж його (цілий рядок пропущено): крок між
    // рядками куплету — 1, коли куплет один і рядки йдуть підряд, 3 — коли під системою три куплети.
    const order = [...rows.keys()]
    const at = touched.map((r) => order.indexOf(r)).sort((a, b) => a - b)
    const stride = verseStride(at)
    // Рядки інших куплетів — не діри цього; «куплет» з кількох складів (слова віршем з-під нот, що
    // розпізнавання начепило на останні ноти) рядків собі не забирає.
    const biggest = Math.max(...list.map((x) => x?.texts.length ?? 0))
    const others = new Set(touchedBy.flatMap((set, j) => (j === k || (list[j]?.texts.length ?? 0) < Math.max(PRINTED.min, biggest * 0.3) ? [] : [...set])))
    for (let i = at[0]; at.length > 1 && i < at[at.length - 1]; i += stride)
      if (!touched.includes(order[i]) && !others.has(order[i])) holes += rows.get(order[i])!.filter((t) => T[t]).length
    touched.forEach((r, ri) => {
      const idx = rows.get(r)!
      const rowHit = new Set(used.filter((t) => rowOf[t] === r))
      const first = idx.findIndex((i) => rowHit.has(i))
      let last = -1
      idx.forEach((i, n) => rowHit.has(i) && (last = n))
      const from = ri === 0 ? first : 0
      const to = ri === touched.length - 1 ? last : idx.length - 1
      for (let n = from; n <= to; n++) if (!rowHit.has(idx[n]) && T[idx[n]]) holes++
    })
    const share = inOrder / Math.max(1, size)
    const holeShare = holes / Math.max(1, used.length + holes)
    if (why) void 0
    else if (inOrder < PRINTED.min) why = `з надрукованим збіглось лише ${inOrder} складів`
    else if (share < PRINTED.order) why = `склади не в тому порядку, що надруковані: підряд лише ${Math.round(share * 100)} %`
    else if (holeShare > PRINTED.holes) why = `з дірами: пропущено ${holes} надрукованих складів (${Math.round(holeShare * 100)} %)`
    else {
      // Діра, якої текст не видно (цілий рядок не ліг): ноти мелодії посеред куплету без складу.
      const line = lines.find((l) => v.notes.every((n) => l.notes.includes(n)))
      const empty = line ? emptyShare(line, v, k) : 0
      if (empty > PRINTED.empty) why = `посеред куплету без складів ${Math.round(empty * 100)} % нот мелодії`
    }
    checks.push({ verse: k, syllables: size, inOrder, holes, kept: !why, ...(why ? { why } : {}), ...(size < P.length ? { removed: P.length - size } : {}) })
  })
  if (checks.some((c) => c.verse === 0 && !c.kept)) for (const c of checks) if (c.kept) Object.assign(c, { kept: false, why: "не ліг перший куплет" })
  const keep = checks.filter((c) => c.kept).map((c) => c.verse)
  if (keep.length === list.filter(Boolean).length) return { doc: changed ? out : doc, checks }
  // Лишити куплети, що пройшли, з номерами підряд.
  const walk = (events: NotaEvent[]) => {
    for (const e of events) {
      if ("tup" in e) walk(e.e)
      else if ("n" in e && e.l) {
        const l = keep.map((k) => e.l![k] ?? null)
        while (l.length && !l[l.length - 1]) l.pop()
        if (l.length) e.l = l
        else delete e.l
      }
    }
  }
  for (const m of out.measures) for (const sm of m.s) for (const v of sm.v) walk(v)
  return { doc: out, checks }
}

/**
 * Злиплі в текстовому шарі склади («Собой» одним куском на двох нотах — Finale не ставить дефіс між
 * близькими складами) — поділити на склади (lib/nota/syllables.ts): усі, крім останнього, — з
 * дефісом; розділові знаки й дефіс куска — при останньому.
 */
function splitMerged(units: PdfSyllable[]): PdfSyllable[] {
  return units.flatMap((u) => {
    const parts = syllabify(u.text)
    if (parts.length < 2) return [u]
    return parts.map((t, i) => (i < parts.length - 1 ? { ...u, text: t, hyphen: true, punct: "" } : { ...u, text: t }))
  })
}

/** Склади на ноти: якщо кусків стільки, скільки нот, — як є; якщо ні, а після поділу злиплих — стільки, — поділені. */
function fitUnits(units: PdfSyllable[], notes: number): PdfSyllable[] | null {
  if (units.length === notes) return units
  const split = splitMerged(units)
  return split.length === notes ? split : null
}

/** Склад, як його пише Nota: текст, розділові знаки, дефіс — слово продовжується. */
const syllableOf = (p: PdfSyllable) => `${p.text}${p.punct ?? ""}${p.hyphen ? "-" : ""}`

/**
 * Заповнити діри куплетів надрукованим текстом. Діра — надруковані склади між двома сусідніми
 * перенесеними (вирівнювання як у checkAgainstPrinted); якщо між їхніми нотами в тому самому
 * голосі рівно стільки вільних нот (не продовжень ліги й без складу цього куплету), скільки
 * пропущено складів, — вони стають туди по черзі. Інакше діра лишається (і куплет, може, не
 * пройде перевірки). Лише всередині куплету — не перед першим і не після останнього складу.
 */
export function fillFromPrinted(doc: NotaDoc, source: PdfSyllable[]): { doc: NotaDoc; filled: number } {
  const printed = lyricRowsOnly(source)
  const out = cloneDoc(doc)
  const T = printed.map((p) => normSyllable(p.text))
  let filled = 0
  const lines = voiceNotes(out)
  const put = (n: NoteEvent, k: number, p: PdfSyllable) => {
    const l = [...(n.l ?? [])]
    while (l.length <= k) l.push(null)
    l[k] = syllableOf(p)
    n.l = l
    filled++
  }
  const all = verses(out)
  all.forEach((verse, k) => {
    if (!verse) return
    const line = lines.find((l) => verse.notes.every((n) => l.notes.includes(n)))
    if (!line) return
    const P = verse.texts.map(normSyllable)
    const { pairs, used } = alignPrinted(P, T)
    // Рядки куплету: крок між ними (1 — один куплет, рядки підряд).
    const rowKey = (i: number) => `${printed[i].page}:${printed[i].row}`
    const order = [...new Set(printed.map((_, i) => rowKey(i)))]
    const hits = new Map<string, number>()
    for (const t of used) hits.set(rowKey(t), (hits.get(rowKey(t)) ?? 0) + 1)
    const stride = verseStride([...hits.keys()].filter((r) => hits.get(r)! >= 2).map((r) => order.indexOf(r)).sort((a, b) => a - b))
    for (let q = 0; q + 1 < pairs.length; q++) {
      const [pa, pn, ta, tn] = pairs[q]
      const [pb, , tb] = pairs[q + 1]
      if (pb !== pa + pn) continue
      const missing = printed.slice(ta + tn, tb)
      if (!missing.length || missing.length > 24) continue
      // Діра — в одному рядку тексту, на стику рядків того самого куплету або цілим рядком між ними,
      // коли куплет один і рядки йдуть підряд (не через рядки інших куплетів).
      const spanned = [...new Set(printed.slice(ta, tb + 1).map((_, i) => rowKey(ta + i)))].map((r) => order.indexOf(r))
      const consecutive = spanned.every((r, i) => i === 0 || r === spanned[i - 1] + 1)
      if (spanned.length > 2 && !(stride === 1 && consecutive)) continue
      if (spanned.length <= 2 && missing.length > 8) continue
      const from = line.notes.indexOf(verse.notes[pa + pn - 1])
      const to = line.notes.indexOf(verse.notes[pb])
      if (from < 0 || to <= from) continue
      const free = line.notes.slice(from + 1, to).filter((n) => !line.cont.has(n) && !(n.l?.[k] && n.l[k] !== "_"))
      const between = line.notes.slice(from + 1, to).filter((n) => !line.cont.has(n))
      const units = between.length === free.length ? fitUnits(missing, free.length) : null
      if (!units) continue
      free.forEach((n, i) => put(n, k, units[i]))
    }
    // Краї рядка: початок куплету («В‿Гефси-» перед першим складом, що ліг) і кінець — якщо до
    // першого (після останнього) складу в голосі рівно стільки вільних нот, скільки пропущено.
    if (pairs.length) {
      const [pa, , ta] = pairs[0]
      const row = `${printed[ta].page}:${printed[ta].row}`
      let start = ta
      while (start > 0 && `${printed[start - 1].page}:${printed[start - 1].row}` === row) start--
      const missing = printed.slice(start, ta)
      const at = line.notes.indexOf(verse.notes[pa])
      const before = line.notes.slice(0, Math.max(0, at)).filter((n) => !line.cont.has(n))
      const head = missing.length && missing.length <= 4 && at > 0 && before.every((n) => !(n.l?.[k] && n.l[k] !== "_")) ? fitUnits(missing, before.length) : null
      if (head) before.forEach((n, i) => put(n, k, head[i]))
      const [la, ln, lt, lm] = pairs[pairs.length - 1]
      const lrow = `${printed[lt].page}:${printed[lt].row}`
      let end = lt + lm
      while (end < printed.length && `${printed[end].page}:${printed[end].row}` === lrow) end++
      const tail = printed.slice(lt + lm, end)
      const last = line.notes.indexOf(verse.notes[la + ln - 1])
      const after = last >= 0 ? line.notes.slice(last + 1).filter((n) => !line.cont.has(n)) : []
      const end2 = tail.length && tail.length <= 4 && after.every((n) => !(n.l?.[k] && n.l[k] !== "_")) ? fitUnits(tail, after.length) : null
      if (end2) after.forEach((n, i) => put(n, k, end2[i]))
    }
  })
  return { doc: out, filled }
}
