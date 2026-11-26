/**
 * Мелодія — у перший голос (журнал, п. 26).
 *
 * MIDI фортепіанного викладу на одному нотоносці імпорт розкладає на голоси за часом: поки
 * тягнеться нота супроводу, наступна нота мелодії йде в інший голос — і мелодія стрибає з голосу
 * в голос. Слова з надрукованих нот кладуться лише в один голос (lib/nota/lyrics-transfer.ts: слово,
 * розкладене по двох голосах, рве дефіси на сторінці), тож у «Молилась ты давно» 230 з 247 складів
 * знайшли свою ноту в MIDI, а перенеслось лише 94 — решта припала на ноти другого голосу.
 *
 * Коли відомо, які саме ноти — мелодія (вони збіглися з вокальною лінією PDF), їх можна
 * переписати в перший голос, а решту — у другий (і третій, якщо не вміщається), як і пише
 * такий виклад гравер. Звучання не змінюється: ті самі висоти з тим самим написанням, ті самі
 * початки й тривалості — це перевіряється наприкінці, інакше null. Лише для «голих» нот (як із
 * MIDI): нота з чимось, крім висоти й тривалості (слова, динаміка, штрихи), тріолі — null.
 */
import { alignedDurations } from "./edit"
import { add, cmp, durOfValue, formatDur, midiOf, parsePitch, sub, toNum, type Frac } from "./music"
import { cloneDoc, flattenVoice, measureContexts } from "./score"
import type { NotaDoc, NotaEvent, NoteEvent, RestEvent } from "./types"

type Timed = { start: Frac; end: Frac; midi: number; name: string; melody?: boolean }

const NOTE_KEYS = new Set(["d", "n"])
const REST_KEYS = new Set(["d", "r", "hide"])
const key = (x: Frac) => Math.round(toNum(x) * 3840)

/** Ноти нотоносця (усі голоси), ліги зведено в одну ноту; null — є щось, чого не переписати. */
function timedNotes(doc: NotaDoc, staff: number): Timed[] | null {
  const ctx = measureContexts(doc)
  const voices = Math.max(0, ...doc.measures.map((m) => m.s[staff]?.v.length ?? 0))
  const out: Timed[] = []
  for (let v = 0; v < voices; v++) {
    const open = new Map<number, Timed>()
    for (let mi = 0; mi < doc.measures.length; mi++) {
      const events = doc.measures[mi].s[staff]?.v[v]
      if (!events) {
        open.clear()
        continue
      }
      for (const f of flattenVoice(events, ctx[mi].length, { m: mi, s: staff, v })) {
        if (f.tuplet) return null
        const e = f.ev
        const start = add(ctx[mi].start, f.onset)
        const end = add(start, f.dur)
        if ("r" in e) {
          if (Object.keys(e).some((k) => !REST_KEYS.has(k))) return null
          open.clear()
          continue
        }
        if (Object.keys(e).some((k) => !NOTE_KEYS.has(k))) return null
        const here = new Set<number>()
        for (const raw of e.n) {
          const name = raw.replace(/~$/, "")
          const p = parsePitch(name)
          if (!p) return null
          const midi = midiOf(p)
          here.add(midi)
          const prev = open.get(midi)
          let t: Timed
          if (prev && key(prev.end) === key(start)) {
            prev.end = end
            t = prev
          } else {
            t = { start, end, midi, name }
            out.push(t)
          }
          if (raw.endsWith("~")) open.set(midi, t)
          else open.delete(midi)
        }
        for (const m of [...open.keys()]) if (!here.has(m)) open.delete(m)
      }
    }
  }
  return out
}

/** Події одного голосу такту [from, to) з нот (акордів) цього голосу: ноти через риску — під лігою. */
function measureEvents(layer: Timed[][], from: Frac, to: Frac, hidden: boolean): NotaEvent[] {
  const out: NotaEvent[] = []
  let pos = from
  const rest = (a: Frac, b: Frac) => {
    for (const d of alignedDurations(sub(a, from), sub(b, from))) out.push({ d: formatDur(d), r: true, ...(hidden ? { hide: true } : {}) } as RestEvent)
  }
  for (const chord of layer) {
    const c = chord[0]
    if (cmp(c.end, from) <= 0 || cmp(c.start, to) >= 0) continue
    const a = cmp(c.start, from) > 0 ? c.start : from
    const b = cmp(c.end, to) < 0 ? c.end : to
    if (cmp(a, pos) > 0) rest(pos, a)
    const tieOut = cmp(c.end, to) > 0
    const whole = durOfValue(sub(b, a))
    const pieces = whole ? [whole] : alignedDurations(sub(a, from), sub(b, from))
    const names = [...chord].sort((x, y) => x.midi - y.midi).map((n) => n.name)
    pieces.forEach((d, i) => {
      const tie = i < pieces.length - 1 || tieOut
      out.push({ d: formatDur(d), n: names.map((n) => n + (tie ? "~" : "")) } as NoteEvent)
    })
    pos = b
  }
  if (cmp(pos, to) < 0) rest(pos, to)
  if (out.every((e) => "r" in e)) return [{ d: "m", r: true, ...(hidden ? { hide: true } : {}) } as RestEvent]
  return out
}

/**
 * Переписати нотоносець staff: ноти мелодії (момент t у цілих нотах від початку й висота midi,
 * як у lib/nota/lyrics-transfer.ts) — першим голосом, решта — другим (третім). null — не вийшло
 * без зміни звучання, або мелодія й так в одному голосі.
 */
export function melodyToVoiceOne(doc: NotaDoc, staff: number, melody: { t: number; midi: number; d?: number }[]): NotaDoc | null {
  const notes = timedNotes(doc, staff)
  if (!notes || !melody.length) { if (process.env.DBG_RV) console.error('rv: notes null'); return null }
  // Мелодія — за початком і висотою; у MIDI буває дві однакові ноти з одного моменту різної
  // довжини (мелодія, подвоєна супроводом) — тоді та, чия тривалість d.
  let marked = 0
  for (const m of melody) {
    const at = Math.round(m.t * 3840)
    const same = notes.filter((n) => !n.melody && key(n.start) === at && n.midi === m.midi)
    const n = m.d === undefined ? same[0] : same.find((x) => Math.abs(toNum(sub(x.end, x.start)) - m.d!) < 1e-9) ?? same[0]
    if (n) {
      n.melody = true
      marked++
    }
  }
  if (marked < melody.length * 0.9) { if (process.env.DBG_RV) console.error('rv: marked', marked, melody.length); return null }
  const byTime = (a: Timed, b: Timed) => cmp(a.start, b.start) || b.midi - a.midi
  const tune = notes.filter((n) => n.melody).sort(byTime)
  for (let i = 1; i < tune.length; i++) if (cmp(tune[i - 1].end, tune[i].start) > 0) { if (process.env.DBG_RV) console.error('rv: tune overlap at', toNum(tune[i].start)); return null }
  // Решта — акордами (той самий початок і кінець), по голосах: у перший вільний, не більше двох.
  const chords = new Map<string, Timed[]>()
  for (const n of notes.filter((x) => !x.melody).sort(byTime)) {
    const k = `${key(n.start)}:${key(n.end)}`
    chords.set(k, [...(chords.get(k) ?? []), n])
  }
  const layers: Timed[][][] = [tune.map((n) => [n])]
  for (const chord of chords.values()) {
    let placed = false
    for (const layer of layers.slice(1)) {
      if (cmp(layer[layer.length - 1][0].end, chord[0].start) <= 0) {
        layer.push(chord)
        placed = true
        break
      }
    }
    if (placed) continue
    if (layers.length >= 3) { if (process.env.DBG_RV) console.error('rv: 4 layers at', toNum(chord[0].start), chord.map((c) => c.name).join('+')); return null }
    layers.push([chord])
  }
  for (const layer of layers.slice(1)) layer.sort((a, b) => cmp(a[0].start, b[0].start))
  const ctx = measureContexts(doc)
  const out = cloneDoc(doc)
  out.measures.forEach((m, mi) => {
    const from = ctx[mi].start
    const to = add(from, ctx[mi].length)
    m.s[staff] = { ...m.s[staff], v: layers.map((layer, li) => measureEvents(layer, from, to, li > 0)) }
  })
  // Запобіжник: звучить рівно те саме.
  const sig = (list: Timed[]) => list.map((n) => `${key(n.start)}:${key(n.end)}:${n.midi}:${n.name}`).sort().join(" ")
  const after = timedNotes(out, staff)
  if (!after || sig(after) !== sig(notes)) { if (process.env.DBG_RV) console.error('rv: sig mismatch', !!after); return null }
  return out
}

type LineNote = { t: number; d: number; midi: number }

/** Лінія голосу скану: верхня нота кожної події, ліги зведено; склади — чи є під нотою. */
function lineOf(doc: NotaDoc, staff: number, voice: number): (LineNote & { syl: boolean })[] {
  const ctx = measureContexts(doc)
  const out: (LineNote & { syl: boolean })[] = []
  let open: (LineNote & { syl: boolean }) | null = null
  doc.measures.forEach((m, mi) => {
    const events = m.s[staff]?.v[voice]
    if (!events) {
      open = null
      return
    }
    for (const f of flattenVoice(events, ctx[mi].length, { m: mi, s: staff, v: voice })) {
      const e = f.ev
      if (!("n" in e) || e.grace) {
        open = null
        continue
      }
      const top = e.n[e.n.length - 1]
      const p = parsePitch(top.replace(/~$/, ""))
      if (!p) {
        open = null
        continue
      }
      const midi = midiOf(p)
      const t = toNum(add(ctx[mi].start, f.onset))
      const d = toNum(f.dur)
      const syl = !!e.l?.some((x) => x && x !== "_")
      if (open && open.midi === midi && Math.abs(open.t + open.d - t) < 1e-9 && !syl) open.d += d
      else out.push((open = { t, d, midi, syl }))
      if (!top.endsWith("~")) open = null
    }
  })
  return out
}

/**
 * Мелодія MIDI за вокальною лінією скану (нотоносець і голос, де найбільше складів), за часом:
 * у MIDI мелодія буває подвоєна супроводом іншим ритмом (дві однакові ноти внахлест), і
 * вирівнювання лише за висотами бере то одну, то другу. Тут — постійний зсув у часі (затакт: імпорт
 * MIDI починає з повного такту з паузами, розпізнаний PDF — з неповного), за яким найбільше нот
 * скану звучать у MIDI в ту саму мить тією самою висотою; з кількох таких — та, чия тривалість
 * ближча до надрукованої, і так, щоб ноти мелодії не накладались. Лише коли збіглось ≥ 85 % нот.
 */
export function vocalMelody(doc: NotaDoc, scanned: NotaDoc): { staff: number; notes: { t: number; midi: number; d: number }[]; rate: number; shift: number } | null {
  // Вокальна лінія скану.
  let vocal: LineNote[] = []
  let most = 0
  const scanStaves = Math.max(0, ...scanned.measures.map((m) => m.s.length))
  for (let s = 0; s < scanStaves; s++) {
    const voices = Math.max(0, ...scanned.measures.map((m) => m.s[s]?.v.length ?? 0))
    for (let v = 0; v < voices; v++) {
      const line = lineOf(scanned, s, v)
      const syl = line.filter((n) => n.syl).length
      if (syl > most) {
        most = syl
        vocal = line
      }
    }
  }
  if (most < 8 || vocal.length < 8) return null
  const staves = Math.max(0, ...doc.measures.map((m) => m.s.length))
  let best: { staff: number; notes: { t: number; midi: number; d: number }[]; rate: number; shift: number } | null = null
  const near = 1 / 64
  for (let s = 0; s < staves; s++) {
    const notes = timedNotes(doc, s)
    if (!notes?.length) continue
    const starts = notes.map((n) => ({ t: toNum(n.start), d: toNum(sub(n.end, n.start)), midi: n.midi }))
    const hits = (dt: number) => vocal.filter((v) => starts.some((n) => n.midi === v.midi && Math.abs(n.t - (v.t + dt)) <= near)).length
    let shift = 0
    let top = hits(0)
    for (let k = -32; k <= 32; k++) {
      const h = hits(k / 32)
      if (h > top) (top = h), (shift = k / 32)
    }
    const rate = top / vocal.length
    if (rate < 0.85 || (best && rate <= best.rate)) continue
    // Шлях мелодії: ланцюжок нот MIDI без накладань, у який потрапляє найбільше нот скану (кожна —
    // нотою MIDI в ту саму мить тієї самої висоти); з рівних — ближчий тривалостями. Жадібний вибір
    // тут не годиться: довга нота-подвоєння «закриває» кілька коротких нот мелодії після неї.
    const opts = vocal.map((v) => starts.filter((n) => n.midi === v.midi && Math.abs(n.t - (v.t + shift)) <= near))
    type Cell = { score: number; prev: [number, number] | null }
    const dp: Cell[][] = opts.map((list) => list.map(() => ({ score: -Infinity, prev: null })))
    let tail: [number, number] | null = null
    let tailScore = -Infinity
    for (let i = 0; i < vocal.length; i++)
      opts[i].forEach((c, ci) => {
        const own = 1 - 0.1 * Math.min(1, Math.abs(c.d - vocal[i].d))
        let base = 0
        let prev: [number, number] | null = null
        for (let j = 0; j < i; j++)
          opts[j].forEach((pc, pj) => {
            if (pc === c || pc.t + pc.d > c.t + 1e-9) return
            if (dp[j][pj].score > base) (base = dp[j][pj].score), (prev = [j, pj])
          })
        dp[i][ci] = { score: base + own, prev }
        if (dp[i][ci].score > tailScore) (tailScore = dp[i][ci].score), (tail = [i, ci])
      })
    const chosen: { t: number; d: number; midi: number }[] = []
    for (let cur = tail as [number, number] | null; cur; cur = dp[cur[0]][cur[1]].prev) chosen.unshift(opts[cur[0]][cur[1]])
    best = { staff: s, notes: chosen.map((n) => ({ t: n.t, midi: n.midi, d: n.d })), rate, shift }
  }
  return best
}
