/**
 * Слова, набрані впритул і розрізані по нотах як одне: «мо-жет-смерть» → «мо-жет смерть» — перенос tools/scan/wordfix.py.
 *
 * Межу слів знаходить словник: якщо цілого слова в словнику немає, а його склади складаються у два-три словникові
 * слова, перенос на їхньому стику знімається. Словник — системний (на Mac — програма `spell` сканера); у програмі
 * Nota його немає, і тоді цей крок пропускається (як у Python без `spell`). Знак розділення перед переносом («но,-»)
 * — теж кінець слова, і без словника.
 */
import { strip } from "./py"

export const SOFT = "­"
const STRIP = " .,!?;:«»\"“”„()[]–—…’'*/"
// короткі слова приймаються лише за списком: словник «знає» забагато двобуквених скорочень
const SHORT = new Set(
  "а в и к о с у я ж б не ни на но да до за из ко во со об от по то ты вы мы он их им ей её ею же бы ли ль уж он ах ох эх ум ад юг і й з у та це ми ви що як де бо чи ще аж ні до на за від ти він їх її".split(" "),
)
// після приставки слово не ріжеться: «воз|любя», «над|звёздных» — одне слово, якого словник не знає
const PREFIX = new Set("воз вос при пред пре над под без бес раз рас пере про обо изо низ нис бело благо бого любо само перво ново велико много мало пол сверх меж".split(" "))

/** Перевірка слів словником: які з переданих слів словник НЕ знає. Без словника — null. */
export type Speller = (words: string[]) => Set<string>

type Ev = { l?: (string | null)[]; tup?: unknown; e?: Ev[]; [k: string]: unknown }
type Doc = { measures: { s: ({ v: Ev[][] } | null)[] }[]; meta: Record<string, unknown> }

function* eachText(doc: Doc): Generator<[string, Ev, number, string]> {
  for (const m of doc.measures) {
    for (let si = 0; si < m.s.length; si++) {
      const st = m.s[si]
      if (!st) continue
      for (let vi = 0; vi < st.v.length; vi++) {
        function* walk(evs: Ev[]): Generator<[string, Ev, number, string]> {
          for (const e of evs) {
            if ("tup" in e) {
              yield* walk(e.e!)
              continue
            }
            const l = e.l ?? []
            for (let k = 0; k < l.length; k++) {
              const t = l[k]
              if (t) yield [`${si}|${vi}|${k}`, e, k, t]
            }
          }
        }
        yield* walk(st.v[vi])
      }
    }
  }
}

type Piece = [string, [Ev, number] | null]

/**
 * Слова документа: [[(шматок без переносу, (подія, куплет) | null)]]. Посилання є лише в шматка, перенос після якого
 * вигадано при розрізанні слова по нотах (у друку його немає): лише там слово можна розділити.
 */
function wordsOf(doc: Doc): Piece[][] {
  const streams = new Map<string, [Ev, number, string][]>()
  const keyOf = new Map<string, number[]>()
  for (const [key, e, k, t] of eachText(doc)) {
    let s = streams.get(key)
    if (!s) {
      s = []
      streams.set(key, s)
      keyOf.set(key, key.split("|").map(Number))
    }
    s.push([e, k, t])
  }
  const keys = [...streams.keys()].sort((a, b) => {
    const x = keyOf.get(a)!
    const y = keyOf.get(b)!
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]
    return 0
  })
  const out: Piece[][] = []
  for (const key of keys) {
    let cur: Piece[] = []
    for (const [e, k, t] of streams.get(key)!) {
      const parts = t.split(" ")
      parts.forEach((p, pi) => {
        if (!p) return
        const last = pi === parts.length - 1
        if (last && p.endsWith("-") && p.length > 1) {
          const soft = p.endsWith(SOFT + "-")
          cur.push([p.slice(0, -1).replaceAll(SOFT, ""), soft ? [e, k] : null])
          return
        }
        if (last && p.endsWith("‐") && p.length > 1) {
          cur = []
          return
        }
        cur.push([p.replaceAll(SOFT, ""), null])
        out.push(cur)
        cur = []
      })
    }
    if (cur.length) out.push(cur)
  }
  return out
}

// У наборі трапляються латинські літери на місці таких самих кириличних (українське «і» латинською «i»).
export const TWINS: Record<string, string> = Object.fromEntries([..."ABCEHKMOPTXYaceopxyiI"].map((c, i) => [c, "АВСЕНКМОРТХУасеорхуіІ"[i]]))
const CYR_RE = /[А-Яа-яЁёІіЇїЄєҐґ]/
const LAT_RE = /[A-Za-z]/g

export function cyrWord(w: string): string {
  const lat = w.match(LAT_RE) ?? []
  if (!(CYR_RE.test(w) && lat.length) || lat.some((ch) => !(ch in TWINS))) return w
  return [...w].map((ch) => TWINS[ch] ?? ch).join("")
}

function cyrTwins(doc: Doc): number {
  let n = 0
  for (const [, e, k, t] of eachText(doc)) {
    const nw = t.split(" ").map(cyrWord).join(" ")
    if (nw !== t) {
      e.l![k] = nw
      n++
    }
  }
  const vt = doc.meta.versesText as string | undefined
  if (vt) {
    const nw = vt.replace(/[A-Za-zА-Яа-яЁёІіЇїЄєҐґ]+/g, (m) => cyrWord(m))
    if (nw !== vt) {
      doc.meta.versesText = nw
      n++
    }
  }
  return n
}

/** Правити документ на місці; повертає замітки про зміни. Позначки м'якого переносу з документа прибираються. */
export function fixWords(doc: Doc, speller: Speller | null = null): string[] {
  let notes: string[] = []
  try {
    if (speller) notes = fixWith(doc, speller)
  } finally {
    for (const [, e, k, t] of eachText(doc)) if (t.includes(SOFT)) e.l![k] = t.replaceAll(SOFT, "")
    const n = cyrTwins(doc)
    if (n) notes.push(`латинские буквы-двойники в кириллических словах («i» вместо «і») заменены кириллическими: ${n}`)
  }
  return notes
}

/** Які слова словник не знає (слово з великої перевіряється й рядковим). */
function unknown(words: string[], speller: Speller): Set<string> {
  const uniq = [...new Set(words.filter((w) => w))].sort()
  if (!uniq.length) return new Set()
  let bad = speller(uniq)
  const low = [...new Set([...bad].filter((w) => w.toLowerCase() !== w).map((w) => w.toLowerCase()))].sort()
  if (low.length) {
    const still = speller(low)
    bad = new Set([...bad].filter((w) => w.toLowerCase() === w || still.has(w.toLowerCase())))
  }
  return bad
}

function fixWith(doc: Doc, speller: Speller): string[] {
  const notes: string[] = []
  const cut = (ref: [Ev, number]) => {
    const [e, k] = ref
    const t = e.l![k]!
    if (t.endsWith("-")) e.l![k] = t.slice(0, -1)
  }
  // слово → «атоми»: шматки, з'єднані надрукованим переносом, неподільні
  const cands: [string, [Ev, number] | null][][] = []
  for (const w of wordsOf(doc)) {
    if (!w.slice(0, -1).some(([, ref]) => ref !== null)) continue
    let atoms: [string, [Ev, number] | null][] = [["", null]]
    for (const [txt, ref] of w) {
      atoms[atoms.length - 1][0] += txt
      if (ref !== null) {
        atoms[atoms.length - 1][1] = ref
        atoms.push(["", null])
      }
    }
    atoms = atoms.filter((a) => a[0])
    if (atoms.length >= 2) cands.push(atoms)
  }
  if (!cands.length) return notes
  const whole = new Map<string, [string, [Ev, number] | null][][]>()
  for (const atoms of cands) {
    const k = strip(atoms.map((a) => a[0]).join(""), STRIP)
    const l = whole.get(k)
    if (l) l.push(atoms)
    else whole.set(k, [atoms])
  }
  const bad = unknown([...whole.keys()].filter((k) => [...k].length >= 4 && !/\d/.test(k)), speller)
  // знак розділення посеред слова («зерно,Горы») — стик слів і без словника
  for (const [k, lst] of whole) {
    for (const atoms of lst) {
      for (const a of atoms.slice(0, -1)) {
        if (",;:!?".includes(a[0].slice(-1)) && a[0].slice(-1) && a[1] !== null) {
          cut(a[1])
          notes.push(`слова набраны вплотную, разделены по знаку препинания: ${k}`)
        }
      }
    }
  }
  if (!bad.size) return notes
  const segs = new Set<string>()
  for (const k of bad) {
    for (const atoms of whole.get(k) ?? []) {
      const n = atoms.length
      for (let i = 0; i < n; i++) for (let j = i + 1; j <= n; j++) if (j - i < n) segs.add(strip(atoms.slice(i, j).map((a) => a[0]).join(""), STRIP))
    }
  }
  const unk = unknown([...segs].filter((s) => [...s].length > 2), speller)
  const ok = (s0: string) => {
    const s = strip(s0, STRIP)
    if (!s || /[^А-Яа-яЁёІіЇїЄєҐґA-Za-z’']/.test(s)) return false
    return [...s].length <= 2 ? SHORT.has(s.toLowerCase()) : !unk.has(s)
  }
  for (const k of [...bad].sort()) {
    for (const atoms of whole.get(k) ?? []) {
      const n = atoms.length
      const best: ([number, number[]] | null)[] = new Array(n + 1).fill(null)
      best[0] = [0, []]
      for (let j = 1; j <= n; j++) {
        for (let i = 0; i < j; i++) {
          if (best[i] === null || j - i === n || !ok(atoms.slice(i, j).map((a) => a[0]).join(""))) continue
          const c: [number, number[]] = [best[i]![0] + 1, [...best[i]![1], j]]
          if (best[j] === null || c[0] < best[j]![0]) best[j] = c
        }
      }
      if (best[n] === null || !(2 <= best[n]![0] && best[n]![0] <= 3)) continue
      const cuts = best[n]![1].slice(0, -1)
      const xs = [0, ...cuts]
      const ys = [...cuts, n]
      const parts = xs.map((x, q) => strip(atoms.slice(x, ys[q]).map((a) => a[0]).join(""), STRIP))
      // обидва слова — не коротші за три літери (інакше «и|ли» замість «или»), перше — не приставка
      if (parts.some((p) => [...p].length < 3) || PREFIX.has(parts[0].toLowerCase())) continue
      for (const c of cuts) cut(atoms[c - 1][1]!)
      notes.push(`слова набраны вплотную, разделены по словарю: ${parts.join(" | ")}`)
    }
  }
  return notes
}
