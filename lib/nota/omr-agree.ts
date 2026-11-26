/**
 * Два розпізнавачі — два незалежні джерела (збірники без караоке; план п. 6, docs/nota/ЗАУВАЖЕННЯ.md,
 * «Распознавание: второй распознаватель»). Нотоносець-такт підтверджено, коли Audiveris і homr дали в ньому ті
 * самі звуки (висоти з повторами, без ритму — як у звірці з караоке, lib/nota/kar-fusion.ts); решта — у перелік
 * «перевірити такти». Ноти не міняються: документ лишається від першого розпізнавача (у нього слова й будова).
 *
 * На «Пісні Відродження», де є третє джерело, збіг двох розпізнавачів збігався й з караоке у 89 % тактів.
 */
import { midiOf, parsePitch } from "./music"
import type { NotaDoc, NotaEvent, NotaMeasure } from "./types"

export type AgreeReport = {
  /** Тактів у першому документі й у другому. */
  measures: [number, number]
  /** Нотоносців-тактів звірено й скільки з них збіглося. */
  cells: number
  agreed: number
  /** Нотоносці звірялись окремо (кількість та сама) чи всі разом (кількість різна — тоді «такт цілком»). */
  byStaff: boolean
  /** Що перевірити: «3в», «3н» (двонотоносна партитура), «3:2» (такт:нотоносець), «3» (такт цілком). */
  check: string[]
}

/** Звуки нотоносця в такті: MIDI за порядком появи, без продовжень під лігою. */
function bagOf(voices: NotaEvent[][]): number[] {
  const out: number[] = []
  for (const v of voices) {
    let tied = new Set<number>()
    const walk = (e: NotaEvent) => {
      if ("tup" in e) return e.e.forEach(walk)
      if (!("n" in e)) {
        tied = new Set()
        return
      }
      const next = new Set<number>()
      for (const t of e.n) {
        const p = parsePitch(t)
        if (!p) continue
        const m = midiOf(p)
        if (!tied.has(m) && !e.grace) out.push(m)
        if (p.tie) next.add(m)
      }
      tied = next
    }
    v.forEach(walk)
  }
  return out.sort((a, b) => a - b)
}

const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i])
/** Схожість двох наборів звуків: спільних (з повторами) до більшого. */
function likeness(a: number[], b: number[]): number {
  if (!a.length && !b.length) return 1
  let i = 0
  let j = 0
  let common = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      common++
      i++
      j++
    } else if (a[i] < b[j]) i++
    else j++
  }
  return common / Math.max(a.length, b.length)
}

/** Звірити два розпізнавання того самого твору. */
export function agreeScans(a: NotaDoc, h: NotaDoc): AgreeReport {
  const stavesA = a.measures[0]?.s.length ?? 0
  const stavesH = h.measures[0]?.s.length ?? 0
  const byStaff = stavesA === stavesH && stavesA > 0
  const bags = (m: NotaMeasure) => (byStaff ? m.s.map((s) => bagOf(s.v)) : [bagOf(m.s.flatMap((s) => s.v))])
  const A = a.measures.map(bags)
  const H = h.measures.map(bags)
  const sim = (x: number[][], y: number[][]) => x.reduce((n, bag, k) => n + likeness(bag, y[k] ?? []), 0) / Math.max(1, x.length)
  // Вирівнювання тактів (розпізнавачі інколи гублять чи двоять тактову риску): найбільша сума схожості.
  const n = A.length
  const m = H.length
  const score = Array.from({ length: n + 1 }, () => new Float64Array(m + 1))
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) score[i][j] = Math.max(score[i - 1][j], score[i][j - 1], score[i - 1][j - 1] + sim(A[i - 1], H[j - 1]))
  const pair = new Array<number>(n).fill(-1)
  for (let i = n, j = m; i > 0 && j > 0; ) {
    if (score[i][j] === score[i - 1][j]) i--
    else if (score[i][j] === score[i][j - 1]) j--
    else {
      pair[i - 1] = j - 1
      i--
      j--
    }
  }
  let cells = 0
  let agreed = 0
  const check: string[] = []
  const label = (mi: number, k: number, count: number) => (!byStaff ? `${mi + 1}` : count === 2 ? `${mi + 1}${k ? "н" : "в"}` : count === 1 ? `${mi + 1}` : `${mi + 1}:${k + 1}`)
  A.forEach((row, mi) => {
    row.forEach((bag, k) => {
      const other = pair[mi] >= 0 ? H[pair[mi]][k] : undefined
      // Порожній нотоносець-такт (пауза) у обох — збіг; порожній лише в одного — на перевірку.
      cells++
      if (other && same(bag, other)) agreed++
      else check.push(label(mi, k, row.length))
    })
  })
  return { measures: [n, m], cells, agreed, byStaff, check }
}

/**
 * Нотоносець-такт на перевірку: такт (з 0), нотоносець (з 0), підпис із журналу («8н», «13в», «3:2», «5») і що
 * саме не підтверджено двома джерелами — висоти, ритм чи те й те.
 */
export type ReviewItem = { m: number; staff: number; label: string; what: "pitch" | "rhythm" | "both" }

/**
 * Переліки «перевірити такти: 8н, 13в…» (висоти) і «перевірити ритм у тактах: …» з журналу твору — їх пишуть
 * звірка з караоке (lib/nota/kar-fusion.ts) і звірка двох розпізнавачів. Береться останній запис звірки в
 * журналі: пізніша точніша. «в» — верхній нотоносець, «н» — нижній, «3:2» — такт 3, нотоносець 2, без
 * позначки — такт цілком (перший нотоносець).
 */
export function reviewMeasures(log: string | null | undefined): ReviewItem[] {
  const text = log ?? ""
  const heads = [...text.matchAll(/^Звірка (?:з караоке|двох розпізнавачів)/gm)]
  const tail = heads.length ? text.slice(heads[heads.length - 1].index) : text
  const list = (re: RegExp, stop: RegExp) => {
    const all = [...tail.matchAll(re)]
    const last = all[all.length - 1]?.[1]
    return last ? last.split(stop)[0].split(",").map((x) => x.trim().replace(/\.$/, "")) : []
  }
  const items = new Map<string, ReviewItem>()
  const add = (label: string, what: "pitch" | "rhythm") => {
    const m = /^(\d+)(в|н|:(\d+))?$/.exec(label)
    if (!m) return
    const had = items.get(label)
    if (had) had.what = had.what === what ? what : "both"
    else items.set(label, { m: Number(m[1]) - 1, staff: m[2] === "н" ? 1 : m[3] ? Number(m[3]) - 1 : 0, label, what })
  }
  for (const x of list(/перевірити такти: ([^\n]*)/g, /\. Докладно|…/)) add(x, "pitch")
  for (const x of list(/перевірити ритм у тактах: ([^\n]*)/g, /\. З них|…/)) add(x, "rhythm")
  return [...items.values()].sort((a, b) => a.m - b.m || a.staff - b.staff)
}
