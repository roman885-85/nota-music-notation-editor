/**
 * Велика партитура: що надруковане для всіх, те й прочитано має бути однаково. Розмір, подвійні риски, знаки повтору,
 * зміна тональності стоять у системі на всіх нотоносцях зразу, а модель читає кожен окремо й подекуди помиляється —
 * хибний знак повтору в одного інструмента змушував би грати двічі весь оркестр. Вирішує більшість.
 *
 * Розмір буває й справді різний: у «Waterloo» струнні записані на 12/8, а решта — на 4/4 (доля в усіх одна). У Nota
 * розмір на такт один, тож такі ноти стають тріолями — звучить точно те саме.
 */
import { Fraction, maxFraction } from "../homr-web/homr/fraction.ts"
import { groupIntoChords, length, type TimeSignature, timeSignatureLength, timeSignatureOf } from "../homr-web/homr/musicXml/tokens.ts"
import { EncodedSymbol } from "../homr-web/homr/transformer/vocabulary.ts"
import { isBar, isTimed } from "./long-staffs.ts"

/** Такт рядка: знаки в ньому й риски, що його кінчають. */
type Bar = { items: EncodedSymbol[]; closers: EncodedSymbol[] }
type Row = { repeat: boolean; bars: Bar[]; tail: EncodedSymbol[] }

/** Скільки нотоносців мають погодитись: повтор модель бачить гірше (дрібні крапки), а вигадує його лише де-не-де. */
const MOST = 0.5
const REPEAT = 0.35

function split(symbols: EncodedSymbol[]): Row {
  const row: Row = { repeat: false, bars: [], tail: [] }
  let items: EncodedSymbol[] = []
  let open = false
  for (const s of symbols) {
    if (!isBar(s)) {
      open ||= isTimed(s)
      items.push(s)
    } else if (open) {
      row.bars.push({ items, closers: [s] })
      items = []
      open = false
    } else if (row.bars.length) row.bars[row.bars.length - 1].closers.push(s)
    else row.repeat ||= s.rhythm === "repeatStart"
  }
  if (open) row.bars.push({ items, closers: [] })
  // За останньою рискою — лише попередження про наступний рядок (новий ключ, розмір): він скаже сам.
  else row.tail = items.filter((s) => !/^(clef|keySignature|timeSignature)/.test(s.rhythm) && s.rhythm !== "chord")
  return row
}

const most = <T>(list: T[]): T | undefined => {
  const votes = new Map<T, number>()
  for (const x of list) votes.set(x, (votes.get(x) ?? 0) + 1)
  return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0]
}

const timeOf = (bar: Bar): TimeSignature | null => {
  const m = bar.items.map((s) => /^timeSignature(\d*)\/(\d+)$/.exec(s.rhythm)).filter(Boolean).at(-1)
  return m ? [m[1], m[2]] : null
}

/** Скільки триває такт (у цілих); null — нот немає. */
function lengthOf(bar: Bar): number | null {
  if (!bar.items.some((s) => s.rhythm.startsWith("note"))) return null
  const ends = groupIntoChords(bar.items).flatMap((g) => g.timed().map((s) => g.start.add(length(s))))
  if (!ends.length) return null
  const end = maxFraction([Fraction.ZERO, ...ends])
  return end.numerator / end.denominator
}

const same = (a: number, b: number) => Math.abs(a - b) < 1e-6

/** Знак нової тональності такту — просто перед нотами. */
function setKey(bar: Bar, key: number | null) {
  bar.items = bar.items.filter((s) => !s.rhythm.startsWith("keySignature"))
  if (key !== null) bar.items.splice(startOf(bar), 0, new EncodedSymbol(`keySignature_${key}`))
}
/** Де в такті кінчається початок (ключ, тональність). */
function startOf(bar: Bar): number {
  const first = bar.items.findIndex(isTimed)
  for (let i = (first < 0 ? bar.items.length : first) - 1; i >= 0; i--) if (/^(clef|keySignature)/.test(bar.items[i].rhythm)) return i + 1
  return 0
}

/** Вісімка на 12/8 — третина долі: ♩. → ♩, ♪ → тріольна ♪. */
function asTriplet(s: EncodedSymbol) {
  const m = /^(note|rest)_(\d+)(\.?)$/.exec(s.rhythm)
  if (!m) return
  const n = Number(m[2])
  if (!n || n & (n - 1) || (!m[3] && n === 1)) return
  s.rhythm = `${m[1]}_${m[3] ? n : (n * 3) / 2}`
  s._duration = null
}

/** before — розмір, яким закінчилось попереднє. Повертає розмір на початку системи й у кінці. */
export function agree(staffs: { symbols: EncodedSymbol[] }[], before: TimeSignature | null): { start: TimeSignature | null; end: TimeSignature | null } {
  const rows = staffs.map((s) => split(s.symbols))
  const usual = most(rows.map((r) => r.bars.length)) ?? 0
  const even = rows.filter((r) => r.bars.length === usual)
  if (staffs.length < 4 || !usual || even.length < MOST * staffs.length) {
    const end = most(rows.flatMap((r) => r.bars.map(timeOf).filter((t) => t?.[0]).slice(-1)).map((t) => t!.join("/")))
    return { start: before, end: end ? (end.split("/") as TimeSignature) : before }
  }
  const share = (test: (r: Row) => boolean) => even.filter(test).length / even.length

  // Риски.
  const repeat = share((r) => r.repeat) >= REPEAT
  for (let k = 0; k < usual; k++) {
    const have = (re: RegExp) => share((r) => r.bars[k].closers.some((s) => re.test(s.rhythm)))
    const [end, start, double, bold] = [have(/^repeatEnd/), have(/^repeat(End)?Start$/), have(/doublebarline/), have(/^bolddouble/)]
    const sign =
      end >= REPEAT || start >= REPEAT
        ? end < REPEAT
          ? "repeatStart"
          : start < REPEAT
            ? "repeatEnd"
            : "repeatEndStart"
        : double >= MOST
          ? // Товста риска — кінець твору: посеред рядка модель плутає з нею просту подвійну.
            k === usual - 1 && bold >= 0.8 * double
            ? "bolddoublebarline"
            : "doublebarline"
          : "barline"
    for (const r of even) r.bars[k].closers = [new EncodedSymbol(sign)]
  }
  for (const r of rows) {
    r.repeat = repeat
    if (r.bars.length !== usual) for (const b of r.bars) if (b.closers.some((s) => s.rhythm.startsWith("repeat"))) b.closers = [new EncodedSymbol("barline")]
  }

  // Тональність: у транспонуючих інструментів вона своя, але міняється в усіх зразу й на стільки ж.
  const keys = even.map((r) => r.bars.map((b) => { const m = b.items.map((s) => /^keySignature_(-?\d)$/.exec(s.rhythm)).filter(Boolean).at(-1); return m ? Number(m[1]) : null }))
  const now = keys.map((k) => k[0] ?? 0)
  for (let k = 1; k < usual; k++) {
    const moves = keys.map((own, i) => (own[k] !== null && own[k] !== now[i] ? own[k]! - now[i] : null))
    const signed = now.filter((n, i) => n || moves[i] !== null).length
    const move = moves.filter((d) => d !== null).length >= 0.4 * signed ? most(moves.filter((d) => d !== null)) : undefined
    for (const [i, r] of even.entries()) {
      const next: number | null = move === undefined ? null : moves[i] !== null ? keys[i][k] : now[i] && Math.abs(now[i] + move) <= 7 ? now[i] + move : null
      setKey(r.bars[k], next)
      if (next !== null) now[i] = next
    }
  }

  // Розмір: де його надруковано (в усіх зразу), інакше — той, що був; коли не знаємо — за довжиною тактів більшості.
  const printed = Array.from({ length: usual }, (_, k) => {
    const list = even.map((r) => timeOf(r.bars[k])).filter((t) => t !== null)
    if (list.length < 0.4 * even.length) return null
    return (most(list.map((t) => t.join("/")).filter((t) => !t.startsWith("/"))) ?? most(list.map((t) => t.join("/"))))!.split("/") as TimeSignature
  })
  const starts = printed.flatMap((t, k) => (t || !k ? [k] : []))
  const result: { start: TimeSignature | null; end: TimeSignature | null } = { start: before, end: before }
  for (const [n, from] of starts.entries()) {
    const to = starts[n + 1] ?? usual
    const lengths = even.flatMap((r) => r.bars.slice(from, to).map(lengthOf)).filter((x) => x !== null)
    const typical = most(lengths)
    let time = printed[from] ?? result.end
    const given = time?.[0] ? timeSignatureLength(time) : null
    const agreed = (x: number) => lengths.filter((l) => same(l, x)).length / (lengths.length || 1)
    const sure = given && (printed[from] !== null || lengths.length < 6 || agreed(typical!) < 0.6 || agreed(given.numerator / given.denominator) >= 0.2)
    if (!sure && typical !== undefined) {
      const [beats, unit] = timeSignatureOf(`timeSignature/${time?.[1] ?? 4}`, new Fraction(Math.round(typical * 192), 192))
      time = [String(beats), String(unit)]
    }
    if (!n) result.start = time
    result.end = time
    const whole = time?.[0] ? timeSignatureLength(time) : null
    const bar = whole ? whole.numerator / whole.denominator : typical
    // Такт, довший в усіх зразу, — не чийсь окремий розмір.
    const usualAt = (k: number) => {
      const own = even.map((r) => lengthOf(r.bars[k])).filter((x) => x !== null)
      const one = most(own)
      return one !== undefined && own.length > 2 && 2 * own.filter((x) => same(x, one)).length >= own.length ? one : bar!
    }
    for (const r of even) {
      let wide: boolean | null = null
      let told = false
      for (let k = from; k < to; k++) {
        const own = timeOf(r.bars[k])
        const size = own?.[0] ? timeSignatureLength(own) : null
        if (size) {
          wide = bar !== undefined && same(size.numerator / size.denominator, 1.5 * bar)
          told = true
        }
        // Розмір надруковано на попередній сторінці: видно з довжини тактів.
        if (wide === null && bar !== undefined) {
          const next = r.bars.findIndex((b, q) => q > k && q < to && timeOf(b) !== null)
          const own = r.bars.slice(k, next < 0 ? to : next).flatMap((b, q) => {
            const x = lengthOf(b)
            return x === null ? [] : [x / usualAt(k + q)]
          })
          const long = own.filter((x) => x >= 1.25).length
          wide = long > 0 && 2 * long > own.length
        }
        if (!wide) continue
        const off = (bar: Bar) => Math.abs((lengthOf(bar) ?? 0) - usualAt(k))
        const bent = { items: r.bars[k].items.map((s) => s.copy()), closers: [] }
        bent.items.forEach(asTriplet)
        if (told || lengthOf(bent) === null || off(bent) < off(r.bars[k]) - 1e-6) r.bars[k].items = bent.items
      }
    }
  }
  for (const r of rows)
    for (const [k, b] of r.bars.entries()) {
      b.items = b.items.filter((s) => !s.rhythm.startsWith("timeSignature"))
      const time = r.bars.length === usual ? printed[k] : k ? null : printed[0]
      if (time) b.items.splice(startOf(b), 0, new EncodedSymbol(`timeSignature${time[0]}/${time[1]}`))
    }
  staffs.forEach((s, i) => {
    const { repeat, bars, tail } = rows[i]
    s.symbols = [...(repeat ? [new EncodedSymbol("repeatStart")] : []), ...bars.flatMap((b) => [...b.items, ...(b.closers.length ? b.closers : [new EncodedSymbol("barline")])]), ...tail]
  })
  return result
}
