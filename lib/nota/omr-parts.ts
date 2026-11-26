/**
 * Партії, які розпізнавання розірвало надвоє.
 *
 * Audiveris зводить нотоносці різних систем у партії за підписами ліворуч. У першій
 * системі пишуть повні назви («Soprano», «Bass»), далі — скорочення («S», «B»); коли
 * скорочення програма не впізнає, з одного нотоносця виходять дві партії: «Soprano» з
 * нотами лише в першій системі й «S» — у решті. Кожна мовчить (пауза на весь такт), поки
 * співає інша, а на сторінці замість двох нотоносців — три.
 *
 * Такі пари зливаємо в одну партію, але обережно — лише коли збігається все:
 * - однакова кількість нотоносців і ті самі ключі;
 * - назви сумісні: одна — скорочення іншої («S» і «Soprano», «Т.» і «Тенор»), або
 *   назви в однієї немає;
 * - в ЖОДНОМУ такті обидві не мають нот одночасно (одна мовчить, поки співає інша);
 * - нота є в обох (порожню партію не чіпаємо).
 * Партії, що звучать разом бодай в одному такті, не зливаються ніколи.
 *
 * Лише для розпізнаних нот: у файлах із нотних програм дві такі партії — свідомий запис
 * (наприклад, соло й хор по черзі), там нічого не зливаємо.
 */

import type { Clef, NotaDoc, NotaEvent, NotaPart, NoteEvent, RestEvent, StaffMeasure } from "./types"

export type PartsReport = { changes: string[] }

/** Назва для порівняння: малими літерами, без крапок і пробілів (цифри лишаються: «Soprano 1» ≠ «Soprano 2»). */
function nameKey(name: string | undefined): string {
  return (name ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
}

/**
 * Наскільки назви двох партій підходять одна одній: 2 — одна скорочення іншої
 * («s» — «soprano»), 1 — в однієї назви немає, 0 — різні назви (не зливати).
 */
function namesMatch(a: NotaPart, b: NotaPart): number {
  const x = nameKey(a.name) || nameKey(a.abbr)
  const y = nameKey(b.name) || nameKey(b.abbr)
  if (!x || !y) return 1
  if (x.startsWith(y) || y.startsWith(x)) return 2
  // Скорочення партії, записане у файлі, збігається з назвою іншої.
  const ax = nameKey(a.abbr)
  const by = nameKey(b.abbr)
  if ((ax && (y.startsWith(ax) || ax.startsWith(y))) || (by && (x.startsWith(by) || by.startsWith(x)))) return 2
  return 0
}

function hasNote(list: NotaEvent[]): boolean {
  return list.some((e) => ("tup" in e ? hasNote(e.e) : "n" in e))
}

/** Чи звучить у такті бодай одна нота на нотоносцях партії. */
function sounds(staves: StaffMeasure[]): boolean {
  return staves.some((sm) => sm?.v.some(hasNote))
}

type Span = { part: NotaPart; from: number; count: number }

function spans(doc: NotaDoc): Span[] {
  let from = 0
  return doc.parts.map((part) => {
    const s = { part, from, count: part.staves.length }
    from += part.staves.length
    return s
  })
}

function sameClefs(a: NotaPart, b: NotaPart): boolean {
  return a.staves.length === b.staves.length && a.staves.every((s, i) => s.clef === b.staves[i].clef)
}

/** Пара, яку можна злити, — чи null. Краща — з сумісними назвами. */
function findPair(doc: NotaDoc): { a: number; b: number } | null {
  const sp = spans(doc)
  const active = sp.map((s) => doc.measures.map((m) => sounds(m.s.slice(s.from, s.from + s.count))))
  let best: { a: number; b: number; score: number } | null = null
  for (let a = 0; a < sp.length; a++)
    for (let b = a + 1; b < sp.length; b++) {
      const pa = sp[a].part
      const pb = sp[b].part
      if (!sameClefs(pa, pb) || pa.kit || pb.kit) continue
      const score = namesMatch(pa, pb)
      if (!score) continue
      if (!active[a].some(Boolean) || !active[b].some(Boolean)) continue
      if (active[a].some((x, m) => x && active[b][m])) continue
      if (!best || score > best.score) best = { a, b, score }
    }
  return best && { a: best.a, b: best.b }
}

/** Написи з паузи мовчазного нотоносця (темп, ремарка, динаміка) — на першу подію того, що лишається. */
function carryMarks(from: StaffMeasure | undefined, to: StaffMeasure) {
  const src = from?.v[0]?.[0]
  const dst = to.v[0]?.[0]
  if (!src || !dst || "tup" in src || "tup" in dst) return
  const s = src as NoteEvent | RestEvent
  const d = dst as NoteEvent | RestEvent
  if (s.tempo && !d.tempo) d.tempo = s.tempo
  if (s.txt && !d.txt) d.txt = s.txt
  if (s.dyn && !d.dyn) d.dyn = s.dyn
}

function mergePair(doc: NotaDoc, a: number, b: number): NotaDoc {
  const sp = spans(doc)
  const A = sp[a]
  const B = sp[b]
  const n = A.count
  // Ключ кожного нотоносця обох партій по ходу тактів — щоб після злиття не загубити зміну ключа.
  const clefA: Clef[] = A.part.staves.map((s) => s.clef)
  const clefB: Clef[] = B.part.staves.map((s) => s.clef)
  const clefOut: Clef[] = A.part.staves.map((s) => s.clef)
  let last: "a" | "b" = "a"
  const measures = doc.measures.map((m) => {
    const sa = m.s.slice(A.from, A.from + n)
    const sb = m.s.slice(B.from, B.from + n)
    sa.forEach((sm, i) => sm?.clef && (clefA[i] = sm.clef))
    sb.forEach((sm, i) => sm?.clef && (clefB[i] = sm.clef))
    // Ноти — з тієї партії, що співає; коли обидві мовчать — з тієї, що співала останньою.
    const pick = sounds(sa) ? "a" : sounds(sb) ? "b" : last
    last = pick
    const src = pick === "a" ? sa : sb
    const other = pick === "a" ? sb : sa
    const clefs = pick === "a" ? clefA : clefB
    const merged: StaffMeasure[] = src.map((sm, i) => {
      const out: StaffMeasure = { ...JSON.parse(JSON.stringify(sm ?? { v: [[{ d: "m", r: true }]] })) }
      delete out.clef
      if (clefs[i] !== clefOut[i]) {
        out.clef = clefs[i]
        clefOut[i] = clefs[i]
      }
      carryMarks(other[i], out)
      return out
    })
    const s = [...m.s]
    s.splice(A.from, n, ...merged)
    // B стоїть після A, тож її місце не зсунулось (A лишилась тієї ж ширини).
    s.splice(B.from, n)
    return { ...m, s }
  })
  // Назва — повніша з двох; коротша стає скороченням (його друкують у наступних системах).
  const [full, short] = nameKey(B.part.name).length > nameKey(A.part.name).length ? [B.part, A.part] : [A.part, B.part]
  const part: NotaPart = { ...A.part, name: full.name }
  const abbr = full.abbr || (short.name && short.name !== full.name ? short.name : short.abbr)
  if (abbr) part.abbr = abbr
  else delete part.abbr
  const parts = doc.parts.filter((_, i) => i !== b)
  parts[a] = part
  return { ...doc, parts, measures }
}

/** Злити розірвані розпізнаванням партії (див. опис файлу). Повертає нову партитуру. */
export function mergeComplementaryParts(doc: NotaDoc, report?: PartsReport): NotaDoc {
  let out = doc
  for (let guard = 0; guard < 16; guard++) {
    const pair = findPair(out)
    if (!pair) break
    const names = [out.parts[pair.a].name || "без назви", out.parts[pair.b].name || "без назви"]
    out = mergePair(out, pair.a, pair.b)
    report?.changes.push(`партії «${names[0]}» і «${names[1]}» — один нотоносець, розірваний розпізнаванням: злито в «${out.parts[pair.a].name || "без назви"}»`)
  }
  return out
}
