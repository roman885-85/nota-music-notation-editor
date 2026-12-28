/**
 * Велика партитура після Audiveris: ті самі інструменти заведені заново на кожній сторінці.
 *
 * Audiveris зводить нотоносці систем у партії за підписами ліворуч. В оркестровій партитурі з 30 інструментами підписи
 * дрібні й читаються по-різному («Fl.», «F].», «Вэн.» замість «Bsn.»), тож майже кожна система отримує власний набір
 * партій: 20 сторінок — 232 партії, у кожній ноти лише на одній сторінці (власник 13.12).
 *
 * Порядок інструментів у партитурі на всіх сторінках той самий, тому партії зводимо за ним: для кожної системи відомо,
 * які партії в ній надруковані (<staff-details print-object>), і їх вирівнюють із переліком інструментів першої системи
 * (там назви повні) — за порядком, а назва, кількість нотоносців і ключ уточнюють, хто є хто.
 */

import type { Clef } from "./types"

/** unseen — <staff-details print-object>: є лише в першому такті системи (false — партію в ній надруковано). */
export type SystemMeasure = { unseen?: boolean; clefs: Map<number, Clef> }
export type SystemPart<M> = { name: string; abbr: string; staves: number; clefs: Clef[]; measures: M[] }

/** Кириличні літери, якими розпізнавання читає латинські назви інструментів («ВЬ» — «Bb», «Вэн.» — «Bsn.»). */
const LOOKALIKE: Record<string, string> = {
  А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", Х: "X", І: "I", З: "3", Б: "B",
  а: "a", в: "b", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", і: "i", ь: "b", ъ: "b", Ь: "b", Ъ: "b", э: "s", н: "n", г: "r", ґ: "r", з: "3",
}

function toLatin(s: string): string {
  return s.replace(/П/g, "II").replace(/./gu, (c) => LOOKALIKE[c] ?? c)
}

/** Назва з латинськими й кириличними літерами вперемішку — латиницею; чисто кирилична лишається, як є. */
export function cleanScoreName(name: string): string {
  return /[A-Za-z]/.test(name) && /[Ѐ-ӿ]/.test(name) ? toLatin(name) : name
}

/** Інструменти партитури — від вужчих до ширших (спершу «bass clarinet», потім «clarinet»). */
const KINDS: [string, RegExp, RegExp?][] = [
  ["english-horn", /\be\W*hn\b|english\s*horn|englischhorn|cor\s*angl|corno?\W*ingl|\bc\W*ingl/, /англійськ|английск/],
  ["bass-clarinet", /\b(bass|b[s53z])\W*c[l1i]\b|bass\W*[ck]larinet|clarinett?[oe]?\s+bass|\bcl\W+bas/, /бас.{0,3}кларн/],
  ["clarinet", /\bb{0,2}c[l1i]\b|clar|klarin/, /кларн/],
  ["contrabassoon", /(contra|[ck]ontra-?|double\s*)(bassoon|fagot)/, /контрафагот/],
  ["bassoon", /\bbsn\b|basson|bassoon|fagot|\bfg\b|\bfag\b/, /фагот/],
  ["bass-trombone", /\bb(ass)?\W*tbn\b|bass\s*trombone|trombone\s+basso/, /бас.{0,3}тромбон/],
  ["trombone", /\btbn\b|trombon|posaun|\btr-ni\b/, /тромбон/],
  ["trumpet", /\bb{0,2}t[pr][tpr]\b|trumpet|tromb[ae]\b|trompet|\btr-be\b/, /труб/],
  ["horn", /\bhn\b|horn|hörner|\bcorn[oi]\b|\bcors?\b/, /валторн/],
  ["tuba", /tuba/, /туба/],
  ["timpani", /timp|timbal|pauken/, /литавр/],
  ["percussion", /\bpe?r[cg]\b|\brerc|percussion/, /ударн/],
  ["piccolo", /^(flauto\s+)?picc|^ottavino/],
  ["flute", /^f[l1\]i]\b|^f\]|fl[uû]te|flaut|flöt/, /флейт/],
  ["oboe", /^ob\b|obo[ei]|hautbois/, /гобо/],
  ["sax", /sax/, /саксофон/],
  ["trio", /\btrio\b/],
  ["bkg-sa", /bkg\W*sa/],
  ["bkg-t", /bkg\W*t\b/],
  ["bkg-b", /bkg\W*b\b/],
  ["bass-guitar", /\be\W*b[s53b]\b|electric\s*bass|bass\s*guitar/, /бас.?гітар|бас.?гитар/],
  ["guitar", /\bgtr\b|guitar/, /гітар|гитар/],
  ["drums", /drum|^dr\b/],
  ["harp", /\bhp\b|harp|harfe|\barp[ae]\b/, /арфа/],
  ["violin-2", /\b(v[l1i]n|v-ni|violin[ioe]?|violons?)\W*(ii|2)\b/, /скрипк.*(іі|ii|2)/],
  ["violin-1", /\b(v[l1i]n|v-ni|violin[ioe]?|violons?)\W*(i|1|l)?\b/, /скрипк/],
  ["viola", /\bvla\b|viola|\bviole\b|\bv-le\b|bratsch/, /альт/],
  ["contrabass", /\bcb\b|\bc-b\b|[ck]ontraba[sß]|contrabb|contrebass|double\s*bass/, /контрабас/],
  ["cello", /\bvc\b|\bv-c\b|cell[oi]\b|violoncel/, /віолонч|виолонч/],
  ["piano", /piano|\bpno\b|klavier/, /фортеп|рояль/],
]

/** Який це інструмент за назвою партії; null — не впізнали. */
export function partKind(name: string): string | null {
  const raw = name.toLowerCase().trim()
  const latin = toLatin(name.trim()).toLowerCase()
  if (!raw || raw === "voice") return null
  for (const [kind, en, local] of KINDS) if (en.test(latin) || local?.test(raw)) return kind
  return null
}

/** Номер інструмента в назві: «1-2», «3», «2-3». */
function partNumber(name: string): string {
  const m = /\s(\d\s*[-—–]\s*\d|[1-9])\s*(\(|$)/.exec(name)
  return m ? m[1].replace(/\D/g, "") : ""
}

type Trait = { kind: string | null; num: string; staves: number; clef: Clef }

/** Наскільки дві партії схожі на той самий інструмент; ≤ 0 — не він. */
function similarity(a: Trait, b: Trait): number {
  let s = 1
  if (a.kind && b.kind) s += a.kind === b.kind ? 5 : -4
  if (a.num && b.num) s += a.num === b.num ? 2 : -2
  s += a.staves === b.staves ? 1 : -6
  s += a.clef === b.clef ? 1 : -1
  return s
}

/** Найкраще зіставлення двох упорядкованих переліків (порядок не міняється): пари [місце в a, місце в b]. */
function align(a: Trait[], b: Trait[]): [number, number][] {
  const n = a.length
  const m = b.length
  const best = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  const sim = a.map((x) => b.map((y) => similarity(x, y)))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], sim[i][j] > 0 ? best[i + 1][j + 1] + sim[i][j] : 0)
  const pairs: [number, number][] = []
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (sim[i][j] > 0 && best[i][j] === best[i + 1][j + 1] + sim[i][j]) pairs.push([i++, j++])
    else if (best[i][j] === best[i + 1][j]) i++
    else j++
  }
  return pairs
}

/**
 * Звести партії по системах. Якщо партій не набагато більше, ніж нотоносців-інструментів в одній системі (звичайні
 * ноти), — повертає той самий масив. blank — порожній такт за зразком (інструмента в цій системі не надруковано).
 */
export function alignSystems<M extends SystemMeasure, P extends SystemPart<M>>(parts: P[], blank: (like: M) => M): P[] {
  if (parts.length < 8) return parts
  const count = Math.max(...parts.map((p) => p.measures.length))
  const starts = [0]
  // Початки систем — за позначкою «надруковано / ні»: <print new-system> Audiveris ставить і деінде.
  // Позначку на початку системи мають усі партії; поодинока деінде — не початок.
  for (let i = 1; i < count; i++) if (parts.filter((p) => p.measures[i]?.unseen !== undefined).length >= parts.length / 2) starts.push(i)
  if (starts.length < 2) return parts
  const present = starts.map((at) => parts.map((_, i) => i).filter((i) => parts[i].measures[at] && !parts[i].measures[at].unseen))
  const widest = Math.max(...present.map((x) => x.length))
  if (widest < 8 || parts.length <= widest * 1.3) return parts

  /** Ключі партії, що діють на початку такту at. */
  const clefsAt = (p: P, at: number): Clef[] => {
    const clefs = [...p.clefs]
    for (let i = 0; i <= at && i < p.measures.length; i++) p.measures[i].clefs.forEach((c, n) => (clefs[n - 1] = c))
    return clefs
  }
  const trait = (i: number, system: number): Trait => ({
    kind: partKind(parts[i].name) ?? partKind(parts[i].abbr),
    num: partNumber(toLatin(parts[i].name)),
    staves: parts[i].staves,
    clef: clefsAt(parts[i], starts[system])[0],
  })

  // Перелік інструментів — із першої системи (там назви повні), якщо вона не набагато вужча за найширшу.
  const first = present[0].length >= widest * 0.9 ? 0 : present.findIndex((x) => x.length === widest)
  type Slot = { trait: Trait; from: number[] }
  const slots: Slot[] = present[first].map((i) => ({ trait: trait(i, first), from: starts.map((_, s) => (s === first ? i : -1)) }))
  for (let s = 0; s < starts.length; s++) {
    if (s === first) continue
    const here = present[s].map((i) => trait(i, s))
    const pairs = align(slots.map((x) => x.trait), here)
    const at = new Map(pairs.map(([slot, j]) => [j, slot]))
    // Чого в переліку ще немає (друга ударна партія, соліст) — стає після попередньої впізнаної.
    let after = -1
    const added: { after: number; slot: Slot }[] = []
    present[s].forEach((i, j) => {
      const k = at.get(j)
      if (k !== undefined) {
        slots[k].from[s] = i
        if (!slots[k].trait.kind) slots[k].trait.kind = here[j].kind
        after = k
      } else added.push({ after, slot: { trait: here[j], from: starts.map((_, x) => (x === s ? i : -1)) } })
    })
    for (const x of added.reverse()) slots.splice(x.after + 1, 0, x.slot)
  }

  // Пара нотоносців, яку далі підписано інакше (арфу першої сторінки — «Piano»): стоїть на тому самому місці, і в кожній
  // системі надруковано рівно одну з двох — це той самий інструмент, із назвою першої системи.
  for (let k = slots.length - 2; k >= 0; k--) {
    const [a, b] = [slots[k], slots[k + 1]]
    if (a.trait.staves < 2 || a.trait.staves !== b.trait.staves || !a.from.every((i, s) => i >= 0 !== b.from[s] >= 0)) continue
    const named = b.from[first] >= 0 ? b : a
    slots.splice(k, 2, { trait: named.trait, from: a.from.map((i, s) => Math.max(i, b.from[s])) })
  }

  const template = parts[0].measures
  return slots.map((slot) => {
    const sources = slot.from.filter((i) => i >= 0)
    const base = parts[sources[0]]
    const running = clefsAt(base, starts[slot.from.indexOf(sources[0])])
    const initial = [...running]
    const measures: M[] = []
    starts.forEach((start, s) => {
      const end = starts[s + 1] ?? count
      const source = slot.from[s] >= 0 ? parts[slot.from[s]] : null
      for (let i = start; i < end; i++) {
        const own = source?.measures[i]
        const like = template[i] ?? own
        if (!own) {
          measures.push(blank(like!))
          continue
        }
        const copy = { ...own, clefs: new Map(own.clefs) }
        if (i === start)
          clefsAt(source, start).forEach((c, n) => {
            if (c && c !== running[n]) copy.clefs.set(n + 1, c)
          })
        copy.clefs.forEach((c, n) => (running[n - 1] = c))
        measures.push(copy)
      }
    })
    return { ...base, name: cleanScoreName(base.name), abbr: cleanScoreName(base.abbr), clefs: initial, measures }
  })
}

/**
 * Строй транспонуючого інструмента за назвою партії (півтонів від запису до звучання; NotaPart.transpose).
 * Audiveris читає написані висоти, а кларнет і труба в B, валторна й англійський ріжок у F без цього грають не в тон.
 */
export function transposeFor(name: string, clef: Clef): number {
  const latin = toLatin(name).toLowerCase()
  const inKey = /\bin\s+([a-h])\s*([b♭]|flat)?(?![a-z])/.exec(latin)
  const flat = !!inKey?.[2]
  switch (partKind(name)) {
    case "clarinet":
      return inKey?.[1] === "a" ? -3 : inKey?.[1] === "e" && flat ? 3 : inKey?.[1] === "c" ? 0 : -2
    case "bass-clarinet":
      // У скрипковому ключі пишуть на нону вище звучання, у басовому — на тон.
      return clef === "F" ? -2 : -14
    case "trumpet":
      return inKey?.[1] === "c" ? 0 : -2
    case "horn":
      return inKey?.[1] === "e" && flat ? -9 : -7
    case "english-horn":
      return -7
    case "contrabassoon":
      return -12
    default:
      return 0
  }
}
