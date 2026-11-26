/**
 * Звірка розпізнаних нот із караоке тієї самої пісні (п. 69, docs/nota/ЗАУВАЖЕННЯ.md, «30.09, день»).
 *
 * Розпізнавання сканів помиляється майже в кожному творі (замір на 707 гімнах «Песни Возрождения»:
 * без жодної помилки мелодії — 9), а одна хибна нота — це фальш і зіпсована партитура (власник,
 * 30.09). Для цих гімнів у пісеннику є караоке (.kar), набране людьми з того самого збірника: у
 * партії «Фортепіано» — усі чотири голоси акордами, окремою партією — мелодія, у тексті — склади
 * кожного куплету. Тут із двох джерел складається одна партитура:
 *
 * - з розпізнаного (скан) — будова: такти й тактові риски, репризи й вольти, перенос рядків,
 *   ключі, тональність, «Припев», фермати, рядки слів;
 * - з караоке — висоти й ритм усіх чотирьох голосів (S, A на верхньому нотоносці, T, B — на нижньому)
 *   і те, на яку ноту припадає кожен склад кожного куплету; розмір — за тим, як лягають тактові риски
 *   скану на ноти караоке («Странник, полный утомленья»: розпізнано 6/8, надруковано й у караоке — 9/8).
 *
 * Такт караоке ставиться на такт скану за мелодією: ноти мелодії розпізнаного вирівнюються з
 * мелодією караоке, і перша нота після риски скану показує, де в караоке починається такт. Що не
 * сходиться (такт не заповнено, повтор звучить інакше, мелодія не знайшлась), — у звіт і на
 * перевірку людині, а не «як вийшло».
 */

import { parseMidi, type ParsedMidi } from "./midi-import"
import { playOrder } from "./midi"
import { measureContexts, flattenVoice, cloneDoc } from "./score"
import { parsePitch, midiOf, formatPitch, frac, add, sub, mul, cmp, toNum, ZERO, durValue, splitValue, formatDur, measureLength, parseTime, type Dur, type Frac, type Pitch } from "./music"
import type { NotaDoc, NotaEvent, NoteEvent, RestEvent, NotaMeasure, Articulation } from "./types"
import { lyricSyllables } from "./syllables"

// ── Караоке: мелодія, чотири голоси, склади ────────────────────────────────────

/** Нота караоке після вирівнювання на сітку (у тіках файлу). */
type KNote = { start: number; end: number; key: number }

export type KarScore = {
  division: number
  /** Крок сітки (шістнадцята). */
  grid: number
  melody: KNote[]
  /** Ноти акордів (усі голоси разом), по сітці. */
  harmony: KNote[]
  lyrics: { tick: number; text: string }[]
  /** Такти файлу: початок і розмір. */
  bars: { start: number; end: number; num: number; den: number }[]
  keySig: number
  minor: boolean
  /** Ноти поза сіткою шістнадцятих (тріолі) — такі твори поки на перевірку. */
  offGrid: number
}

export function karScore(bytes: Uint8Array): KarScore {
  const m: ParsedMidi = parseMidi(bytes)
  const div = m.division
  const grid = div / 4
  const q = (t: number) => Math.round(t / grid) * grid
  const groups = new Map<string, ParsedMidi["notes"]>()
  for (const n of m.notes) {
    if (n.channel === 9) continue
    const k = `${n.track}/${n.channel}`
    const list = groups.get(k) ?? []
    list.push(n)
    groups.set(k, list)
  }
  // Гармонія — група з найбільшою поліфонією; мелодія — одноголосна група, де найбільше нот.
  const poly = (list: ParsedMidi["notes"]) => {
    const starts = new Map<number, number>()
    for (const n of list) starts.set(q(n.start), (starts.get(q(n.start)) ?? 0) + 1)
    return Math.max(...starts.values())
  }
  const ranked = [...groups.values()].map((list) => ({ list, poly: poly(list) }))
  const harmonyGroup = ranked.filter((g) => g.poly >= 3).sort((a, b) => b.list.length - a.list.length)[0]
  const melodyGroup = ranked.filter((g) => g !== harmonyGroup && g.poly <= 2).sort((a, b) => b.list.length - a.list.length)[0]
  let offGrid = 0
  const norm = (list: ParsedMidi["notes"]): KNote[] =>
    list
      .map((n) => {
        if (Math.abs(n.start - q(n.start)) > div * 0.08) offGrid++
        const start = q(n.start)
        return { start, end: Math.max(q(n.end), start + grid), key: n.key }
      })
      .sort((a, b) => a.start - b.start || b.key - a.key)
  const melody = melodyGroup ? norm(melodyGroup.list) : []
  // Мелодія одноголоса: з двох нот, що почались разом, — вища.
  const mono: KNote[] = []
  for (const n of melody) {
    const last = mono[mono.length - 1]
    if (last && last.start === n.start) continue
    if (last && last.end > n.start) last.end = n.start
    mono.push(n)
  }
  const harmony = harmonyGroup ? norm(harmonyGroup.list) : []
  const lyrics = m.texts
    // Не слова: заголовки .kar («@T…»), підписи програм («(C) KarMaker - UNREGISTERED VER.»), адреси.
    .filter((t) => (t.type === 1 || t.type === 5) && !t.text.startsWith("@") && t.text.trim() !== "" && !/karmaker|unregistered|\(c\)|©|https?:|www\./i.test(t.text))
    .map((t) => ({ tick: t.tick, text: t.text }))
  const end = Math.max(0, ...m.notes.map((n) => n.end))
  const bars: KarScore["bars"] = []
  const times = m.times.length ? [...m.times].sort((a, b) => a.tick - b.tick) : [{ tick: 0, num: 4, den: 4 }]
  let t = 0
  let ti = 0
  while (t < end + div * 8 && bars.length < 5000) {
    while (ti + 1 < times.length && times[ti + 1].tick <= t) ti++
    const ts = times[ti]
    const len = (div * 4 * ts.num) / ts.den
    // Розмір, що змінюється посеред такту файлу, — новий такт із цього місця.
    const next = times[ti + 1]
    const stop = next && next.tick > t && next.tick < t + len ? next.tick : t + len
    bars.push({ start: t, end: stop, num: ts.num, den: ts.den })
    t = stop
  }
  const key = m.keys[0]
  return { division: div, grid, melody: mono, harmony, lyrics, bars, keySig: key?.sf ?? 0, minor: !!key?.minor, offGrid }
}

// ── Мелодія розпізнаного: у порядку звучання ───────────────────────────────────

type OmrNote = {
  midi: number
  /** Номер такту в документі. */
  m: number
  /** Котрий це прохід такту в порядку звучання (0 — перший). */
  occ: number
  /** Позиція в порядку звучання (індекс у playOrder). */
  pos: number
  /** Від початку такту, у чвертях (як записано в розпізнаному — може бути з помилкою). */
  offset: number
  /** Нота стоїть одразу після тактової риски (перша подія такту). */
  downbeat: boolean
}

function omrMelody(doc: NotaDoc, order: number[]): OmrNote[] {
  // Мелодія — верхня нота серед усіх голосів верхнього нотоносця в кожен момент: розпізнавання часто
  // розкидає сопрано по двох-трьох голосах («Слушайте повесть любви», т. 2).
  const ctx = measureContexts(doc)
  const seen = new Map<number, number>()
  const out: OmrNote[] = []
  let lastMidi = -1
  let lastTied = false
  order.forEach((mi, pos) => {
    const occ = seen.get(mi) ?? 0
    seen.set(mi, occ + 1)
    const c = ctx[mi]
    const at = new Map<number, { midi: number; tie: boolean }>()
    let firstEvent = Infinity
    let firstIsNote = false
    for (const [vi, voice] of (doc.measures[mi]?.s[0]?.v ?? []).entries()) {
      for (const f of flattenVoice(voice, c.length, { m: mi, s: 0, v: vi })) {
        const ev = f.ev
        const t = toNum(f.onset) * 4
        if ("n" in ev && (ev.grace || ev.cue)) continue
        if (!("n" in ev)) {
          if ("r" in ev && !ev.hide && t < firstEvent) {
            firstEvent = t
            firstIsNote = false
          }
          continue
        }
        const ps = ev.n.map((x) => parsePitch(x)).filter((p): p is Pitch => !!p)
        if (!ps.length) continue
        const top = ps.reduce((a, b) => (midiOf(b) > midiOf(a) ? b : a))
        const cur = at.get(t)
        if (!cur || midiOf(top) > cur.midi) at.set(t, { midi: midiOf(top), tie: !!top.tie })
        if (t < firstEvent || (t === firstEvent && !firstIsNote)) {
          firstEvent = t
          firstIsNote = true
        }
      }
    }
    for (const [t, x] of [...at].sort((a, b) => a[0] - b[0])) {
      const cont = lastTied && x.midi === lastMidi
      lastTied = x.tie
      lastMidi = x.midi
      if (cont) continue
      out.push({ midi: x.midi, m: mi, occ, pos, offset: t, downbeat: t === 0 && firstIsNote && firstEvent === 0 })
    }
  })
  return out
}

type Pair = { a: number; b: number }

/**
 * Вирівнювання мелодій: уся послідовність a проти відрізка b (вільні початок і кінець у b).
 * Збіг +2, заміна −1, зайва/пропущена −1. Повертає пари збігів і межі відрізка в b.
 */
function alignMelody(a: number[], b: number[], from = 0, until = b.length): { pairs: Pair[]; score: number; bStart: number; bEnd: number } {
  const n = a.length
  const m = Math.min(b.length, until) - from
  if (n === 0 || m <= 0) return { pairs: [], score: -Infinity, bStart: from, bEnd: from }
  const W = m + 1
  const dp = new Int32Array((n + 1) * W)
  const bt = new Uint8Array((n + 1) * W)
  for (let i = 1; i <= n; i++) {
    dp[i * W] = -i
    bt[i * W] = 2
  }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const diag = dp[(i - 1) * W + j - 1] + (a[i - 1] === b[from + j - 1] ? 2 : -1)
      const up = dp[(i - 1) * W + j] - 1
      const left = dp[i * W + j - 1] - 1
      let best = diag
      let dir = 1
      if (up > best) {
        best = up
        dir = 2
      }
      if (left > best) {
        best = left
        dir = 3
      }
      dp[i * W + j] = best
      bt[i * W + j] = dir
    }
  }
  let j = 0
  for (let k = 1; k <= m; k++) if (dp[n * W + k] > dp[n * W + j]) j = k
  const score = dp[n * W + j]
  const bEnd = from + j
  const pairs: Pair[] = []
  let i = n
  let lastB = bEnd
  while (i > 0 && j >= 0) {
    const dir = j === 0 ? 2 : bt[i * W + j]
    if (dir === 1) {
      if (a[i - 1] === b[from + j - 1]) pairs.push({ a: i - 1, b: from + j - 1 })
      lastB = from + j - 1
      i--
      j--
    } else if (dir === 2) i--
    else j--
  }
  pairs.reverse()
  return { pairs, score, bStart: pairs.length ? pairs[0].b : lastB, bEnd }
}

// ── Голоси караоке: S, A, T, B ─────────────────────────────────────────────────

/** Звичні межі голосів хору (MIDI): щоб знати, чи голос дублює сусіда, чи мовчить. */
const RANGE: [number, number][] = [
  [57, 84], // S: A3–C6
  [52, 77], // A: E3–F5
  [45, 72], // T: A2–C5
  [33, 65], // B: A1–F4
]
const CENTER = [67, 62, 55, 45]

/** Підказка зі скану: звук, яким голос співає в унісон; null — голос мовчить; undefined — скан не знає. */
type Hint = (tick: number, voice: number, pitches: number[]) => number | null | undefined

/**
 * Розкласти акорди караоke на чотири голоси. S — мелодія; решта — за висотою серед тих, хто
 * саме вільний (попередня нота скінчилась). Де звуків менше, ніж вільних голосів, — голос або
 * співає в унісон із сусідом, або мовчить; вирішує підказка зі скану (hint), без неї — унісон,
 * якщо звук у межах голосу, інакше пауза.
 */
function separate(k: KarScore, hint?: Hint): KNote[][] {
  const voices: KNote[][] = [[], [], [], []]
  const cur: (KNote | null)[] = [null, null, null, null]
  const melAt = new Map(k.melody.map((n) => [n.start, n]))
  const byStart = new Map<number, KNote[]>()
  for (const n of k.harmony) {
    const list = byStart.get(n.start) ?? []
    list.push(n)
    byStart.set(n.start, list)
  }
  const starts = [...new Set([...byStart.keys(), ...k.melody.map((n) => n.start)])].sort((a, b) => a - b)
  const free = (v: number, t: number) => {
    const c = cur[v]
    return !c || c.end <= t || (c.start < t && c.end - t <= k.grid)
  }
  const put = (v: number, n: KNote) => {
    const c = cur[v]
    if (c && c.end > n.start) c.end = n.start
    const copy = { ...n }
    voices[v].push(copy)
    cur[v] = copy
  }
  const expect = (v: number) => cur[v]?.key ?? CENTER[v]
  for (const t of starts) {
    const notes = (byStart.get(t) ?? []).slice().sort((a, b) => b.key - a.key)
    const mel = melAt.get(t)
    let pool = notes
    if (mel) {
      const at = pool.findIndex((n) => n.key === mel.key)
      if (at >= 0) {
        // Довжина — з гармонії (там ноту тримають так, як записано в хорі).
        const h = pool[at]
        pool = pool.filter((_, i) => i !== at)
        put(0, { start: t, end: Math.max(h.end, mel.end), key: mel.key })
      } else put(0, mel)
    }
    const freeV = [1, 2, 3].filter((v) => free(v, t))
    if (!mel && free(0, t) && pool.length > freeV.length) {
      put(0, pool[0])
      pool = pool.slice(1)
    }
    if (!pool.length) continue
    // Звуків більше, ніж вільних голосів: хтось відпустив пізно — звільняємо найближчих.
    let targets = freeV
    if (pool.length > targets.length) {
      const busy = [1, 2, 3].filter((v) => !targets.includes(v)).sort((x, y) => (cur[x]?.end ?? 0) - (cur[y]?.end ?? 0))
      while (pool.length > targets.length && busy.length) targets = [...targets, busy.shift()!].sort((a, b) => a - b)
      pool = pool.slice(0, targets.length)
    }
    if (pool.length === targets.length) {
      targets.forEach((v, i) => put(v, pool[i]))
      continue
    }
    // Звуків менше: кому з вільних дістаються звуки (порядок висот зберігається) — найближчим.
    const n = pool.length
    const m = targets.length
    let best: { cost: number; pick: number[] } = { cost: Infinity, pick: [] }
    const choose = (start: number, left: number, pick: number[]) => {
      if (left === 0) {
        const cost = pick.reduce((s, v, i) => s + Math.abs(pool[i].key - expect(v)), 0)
        if (cost < best.cost) best = { cost, pick: [...pick] }
        return
      }
      for (let i = start; i <= m - left; i++) choose(i + 1, left - 1, [...pick, targets[i]])
    }
    choose(0, n, [])
    best.pick.forEach((v, i) => put(v, pool[i]))
    // Решта вільних: унісон із сусідом або пауза.
    for (const v of targets.filter((x) => !best.pick.includes(x))) {
      const sounding = [0, 1, 2, 3]
        .filter((u) => u !== v && cur[u] && cur[u]!.start === t)
        .map((u) => cur[u]!.key)
        .filter((p) => p >= RANGE[v][0] && p <= RANGE[v][1])
      const hinted = hint?.(t, v, sounding)
      const pitch = hinted !== undefined ? hinted : (sounding.sort((a, b) => Math.abs(a - expect(v)) - Math.abs(b - expect(v)))[0] ?? null)
      if (pitch == null) continue
      const src = [0, 1, 2, 3].map((u) => cur[u]).find((c) => c && c.start === t && c.key === pitch)
      if (src) put(v, { start: t, end: src.end, key: pitch })
    }
  }
  return voices
}

// ── Висоти: як писати звук караоке в тональності ───────────────────────────────

const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6] // F C G D A E B (кроки 0 — до)
const STEP_SEMI = [0, 2, 4, 5, 7, 9, 11]

function keyAlters(keySig: number): number[] {
  const alt = [0, 0, 0, 0, 0, 0, 0]
  if (keySig > 0) for (let i = 0; i < keySig; i++) alt[SHARP_ORDER[i]] = 1
  if (keySig < 0) for (let i = 0; i < -keySig; i++) alt[SHARP_ORDER[6 - i]] = -1
  return alt
}

/** Звук (MIDI) → нота з назвою: спершу як у тональності, далі — як написав скан, далі — за напрямом руху. */
function spell(key: number, keySig: number, minor: boolean, known: Map<number, Pitch>, next?: number): Pitch {
  const alt = keyAlters(keySig)
  const pc = ((key % 12) + 12) % 12
  const options: Pitch[] = []
  for (let step = 0; step < 7; step++) {
    for (const a of [-1, 0, 1]) {
      if (((STEP_SEMI[step] + a) % 12 + 12) % 12 !== pc) continue
      const octave = Math.floor((key - STEP_SEMI[step] - a) / 12) - 1
      options.push({ step, alter: a, octave })
    }
  }
  const diatonic = options.find((o) => o.alter === alt[o.step])
  if (diatonic) return diatonic
  // Хроматичний звук: як написано в скані (той самий звук деінде в творі).
  const k = known.get(key)
  if (k) return { step: k.step, alter: k.alter, octave: k.octave }
  // Хроматичний звук: підвищений, коли рух угору (чи мінор — вводний тон), знижений — коли вниз.
  const up = next !== undefined ? next > key : minor || keySig >= 0
  const sorted = options.sort((x, y) => (up ? y.alter - x.alter : x.alter - y.alter))
  return sorted[0]
}

// ── Запис тривалостей за долями розміру ────────────────────────────────────────

/**
 * Тривалість від позиції pos у такті — тривалостями, як їх пишуть у збірниках: нота не перетинає
 * межу долі, хіба що сама починається на долі й триває цілі долі (у 6/8 доля — чверть із крапкою:
 * п'ять восьмих від початку такту — «4.» і «4» під лігою, а не «2» і «8»).
 */
export function notate(pos: Frac, len: Frac, ts: { num: number; den: number }): Dur[] {
  const compound = ts.den === 8 && ts.num % 3 === 0 && ts.num > 3
  const beat = compound ? frac(3, 8) : frac(1, ts.den)
  const out: Dur[] = []
  let p = pos
  let left = len
  let guard = 0
  while (cmp(left, ZERO) > 0 && guard++ < 64) {
    const onBeat = isMultiple(p, beat)
    const nextBeat = mul(frac(Math.floor(toNum(p) / toNum(beat) + 1e-9) + 1), beat)
    const toBeat = sub(nextBeat, p)
    let pick: Dur | null = null
    for (const base of [1, 2, 4, 8, 16, 32, 64]) {
      for (const dots of [2, 1, 0]) {
        const d = { base, dots }
        const v = durValue(d)
        if (cmp(v, left) > 0) continue
        // Не перетинає долю — або починається на долі й займає цілі долі.
        const fits = cmp(v, toBeat) <= 0 || (onBeat && isMultiple(v, beat))
        if (!fits) continue
        if (!pick || cmp(v, durValue(pick)) > 0) pick = d
      }
    }
    if (!pick) {
      // Не вийшло за долями (дрібні залишки) — як раніше.
      out.push(...splitValue(left))
      break
    }
    out.push(pick)
    p = add(p, durValue(pick))
    left = sub(left, durValue(pick))
  }
  return out
}

function isMultiple(a: Frac, b: Frac): boolean {
  const r = toNum(a) / toNum(b)
  return Math.abs(r - Math.round(r)) < 1e-9
}

// ── Звірка ─────────────────────────────────────────────────────────────────────

export type FusionReport = {
  /** Що зроблено — у журнал твору. */
  changes: string[]
  /** Що не зійшлося — твір на перевірку людині. */
  doubts: string[]
  /** Скільки нот розпізнаного виправлено (висота чи ритм), скільки збіглось. */
  fixed: number
  agreed: number
  passes: number
  /** Нотоносців-тактів, де скан і караоке дали ті самі звуки, — з усіх. */
  verified?: number
  staves?: number
  diffs?: string[]
  /**
   * Нотоносці-такти за місцем у караоке (at — початок такту в тіках караоке): чи зійшлися скан і караоке та
   * які звуки дав скан (MIDI за порядком). Ключ спільний для різних розпізнавачів — для звірки трьох джерел
   * (караоке, Audiveris, homr): підтверджено, коли збіглися будь-які два (scripts/nota-omr2-compare.mts).
   */
  cells?: { at: number; staff: number; ok: boolean; scan: number[]; kar: number[]; scanAt: number[]; karAt: number[]; rhythmOk: boolean }[]
  /**
   * Ритм: нотоносців-тактів, де рисунок вступів (моменти початку нот, сітка 1/48) караоке збігся хоча б з одним
   * сканом, — з усіх; rhythmCheck — що перевірити («3в», «7н»). Ноти в документі — з ритмом караоке.
   */
  rhythmVerified?: number
  rhythmCheck?: string[]
  /** З них — де обидва скани дали той самий ритм, інший, ніж у караоке (у друці, найпевніше, так, як у скані). */
  rhythmPrint?: string[]
}

/** Штрихи, яких у хорових збірниках не буває, — розпізнавання вигадує їх із крапок, лігатур, складів. */
const FALSE_MARKS = new Set<Articulation>(["staccato", "staccatissimo", "tenuto", "accent", "marcato", "breath", "spiccato", "stress", "unstress", "softAccent"])

type Span = { start: number; end: number }

/** Скільки чвертей у тіках караоке. */
const quarters = (ticks: number, div: number) => ticks / div

export type FusionOptions = {
  /** Текст пісні з пісенника (куплети й приспіви по порядку): звідти — куплети, яких немає в караоке. */
  songbook?: { label: string; kind: string; text: string }[]
  /**
   * Суддя — другий розпізнавач (homr): звуки його нотоносців-тактів за місцем у караоке (ключ `${at}|${staff}`,
   * як у FusionReport.cells). Нотоносець-такт підтверджено, коли збіглися будь-які два з трьох джерел; де обидва
   * розпізнавачі збіглися між собою проти караоке — права друкована сторінка, відмінні ноти беруться зі скану.
   */
  judge?: Map<string, number[]>
  /** Рисунок вступів того самого судді (FusionReport.cells[].scanAt) — для звірки ритму трьома джерелами. */
  judgeAt?: Map<string, number[]>
}

export function fuseWithKaraoke(omr: NotaDoc, kar: KarScore, opts: FusionOptions = {}): { doc: NotaDoc; report: FusionReport } {
  const report: FusionReport = { changes: [], doubts: [], fixed: 0, agreed: 0, passes: 0 }
  const div = kar.division
  const staves = omr.parts.reduce((n, p) => n + p.staves.length, 0)
  if (staves !== 2) {
    report.doubts.push(`нотоносців ${staves}, а звіряється хорова партитура на двох`)
    return { doc: omr, report }
  }
  if (!kar.melody.length || !kar.harmony.length) {
    report.doubts.push("у караоке немає мелодії чи акордів")
    return { doc: omr, report }
  }
  if (kar.offGrid > kar.melody.length * 0.03) report.doubts.push(`у караоке ${kar.offGrid} нот поза сіткою шістнадцятих (тріолі?) — ритм перевірити`)

  // 1. Порядок звучання скану: з репризами — і без (коли розпізнавання вигадало «:‖», без них ближче).
  const withRep = playOrder(omr, true)
  const noRep = omr.measures.map((_, i) => i)
  const bm = kar.melody.map((n) => n.key)
  // Ноти мелодії, на які припадає склад: куплет починається з такої (вступ і програші не співаються,
  // а грають ту саму мелодію — «Буду петь, как Искупитель»: вступ — перший рядок пісні).
  const sung = kar.melody.map((n) => kar.lyrics.some((l) => Math.abs(l.tick - n.start) <= kar.grid * 0.75))
  const nextSung = (i: number) => {
    for (let k = Math.max(0, i); k < sung.length; k++) if (sung[k]) return k
    return i
  }
  // Куплет шукаємо відразу за попереднім (з запасом на програш), а не будь-де далі: інакше вирівнювання
  // може «перестрибнути» куплет, якщо наступний збігся трохи краще («Слушайте повесть любви»: 2-й → 3-й).
  const windowEnd = (from: number, len: number) => Math.min(bm.length, from + Math.ceil(len * 1.4) + 16)
  const tryOrder = (order: number[]) => {
    const mel = omrMelody(omr, order)
    const start = kar.lyrics.length ? nextSung(0) : 0
    return { order, mel, al: alignMelody(mel.map((x) => x.midi), bm, start, windowEnd(start, mel.length)) }
  }
  let run = tryOrder(withRep)
  let dropRepeats = false
  if (withRep.length !== noRep.length) {
    const alt = tryOrder(noRep)
    const rate = (r: typeof run) => r.al.pairs.length / Math.max(1, r.mel.length)
    if (rate(alt) > rate(run) + 0.1) {
      report.changes.push("репризи скану не звучать у караоке — прибрано (розпізнавання вигадало «:‖»)")
      run = alt
      dropRepeats = true
    }
  }
  const { order, mel } = run
  const matchRate = run.al.pairs.length / Math.max(1, mel.length)
  if (matchRate < 0.6) {
    report.doubts.push(`мелодія скану й караоке збіглась лише на ${Math.round(matchRate * 100)} % — інший наспів чи інше видання`)
    return { doc: omr, report }
  }

  // 2. Проходи (куплети): те саме вирівнювання далі по караоке.
  const passes: { pairs: Pair[] }[] = [{ pairs: run.al.pairs }]
  let from = run.al.bEnd
  while (passes.length < 12 && from < bm.length - 4) {
    if (kar.lyrics.length) from = nextSung(from)
    const al = alignMelody(mel.map((x) => x.midi), bm, from, windowEnd(from, mel.length))
    if (al.pairs.length / Math.max(1, mel.length) < 0.6) break
    passes.push({ pairs: al.pairs })
    from = al.bEnd
  }
  report.passes = passes.length

  // 3. Межі тактів у караоке для кожного проходу: перша нота після риски скану — початок такту.
  const barOf = (t: number): number => {
    let lo = 0
    let hi = kar.bars.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (kar.bars[mid].start <= t) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  // Затакт скану: перший такт коротший за розмір (його довжина — як розпізнано).
  const ctx0 = measureContexts(omr)
  const omrPickup = !!omr.measures[0]?.pickup && cmp(ctx0[0].length, ctx0[1]?.length ?? ctx0[0].length) < 0
  // Перша нота після тактової риски скану (зіставлена) — кандидат початку такту в караоке.
  const candOf = (pairs: Pair[]) => {
    const cand: (number | null)[] = order.map(() => null)
    const notesAt: number[][] = order.map(() => [])
    for (const p of pairs) {
      const o = mel[p.a]
      const t = kar.melody[p.b].start
      notesAt[o.pos].push(t)
      if (o.downbeat && o.offset === 0 && cand[o.pos] === null) cand[o.pos] = t
    }
    return { cand, notesAt }
  }
  // Довжина такту L — найчастіша відстань між сусідніми кандидатами в усіх проходах (правдоподібна:
  // від півтори чверті). Такт скану — клітинка, куди потрапила більшість його нот (одна хибно
  // зіставлена нота серед однакових не зсуває межу; караоке 12/8 при друці 6/8 — теж).
  const lenVotes = new Map<number, number>()
  for (const p of passes) {
    const { cand } = candOf(p.pairs)
    for (let i = 1; i < cand.length; i++) {
      const a = cand[i - 1]
      const b = cand[i]
      if (a !== null && b !== null && b - a >= div * 1.5 && b - a <= div * 8) lenVotes.set(b - a, (lenVotes.get(b - a) ?? 0) + 1)
    }
  }
  const L = [...lenVotes].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0]?.[0] ?? div * 4
  const spansOf = (pairs: Pair[]): (Span | null)[] => {
    const { cand, notesAt } = candOf(pairs)
    // Клітинки — такти караоке; такт, кратний L (караоке 12/8, друк 6/8), — поділений на L. Коли такти
    // караоке здебільшого не кратні L (друк 9/8, караоке 12/8 — «Буду петь, как Искупитель»), —
    // рівна сітка L від найчастішої фази перших нот тактів скану.
    const allT = notesAt.flat()
    const lo = allT.length ? Math.min(...allT) : 0
    const hi = allT.length ? Math.max(...allT) : 0
    const inPass = kar.bars.filter((b) => b.end > lo && b.start <= hi && b.end - b.start > kar.grid * 2)
    const fits = inPass.filter((b) => (b.end - b.start) % L === 0).length
    const cells: Span[] = []
    if (!inPass.length || fits / inPass.length >= 0.7) {
      for (const b of kar.bars) {
        const len = b.end - b.start
        if (len > L && len % L === 0) for (let k = 0; k * L < len; k++) cells.push({ start: b.start + k * L, end: b.start + (k + 1) * L })
        else cells.push({ start: b.start, end: b.end })
      }
    } else {
      const phases = new Map<number, number>()
      for (const c of cand) if (c !== null) phases.set(((c % L) + L) % L, (phases.get(((c % L) + L) % L) ?? 0) + 1)
      const phase = [...phases].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0
      const from = Math.floor((lo - phase) / L) - 2
      const to = Math.ceil((hi - phase) / L) + 2
      for (let k = from; k <= to; k++) cells.push({ start: phase + k * L, end: phase + (k + 1) * L })
      const note = `такти караоке (${(inPass[0].end - inPass[0].start) / div} чв.) не збігаються з тактами друку (${L / div} чв.) — межі тактів за тактовими рисками скану`
      if (!report.changes.includes(note)) report.changes.push(note)
    }
    const cellOf = (t: number) => {
      let lo = 0
      let hi = cells.length - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (cells[mid].start <= t) lo = mid
        else hi = mid - 1
      }
      return lo
    }
    const cell: (number | null)[] = notesAt.map((ts) => {
      if (!ts.length) return null
      const v = new Map<number, number>()
      for (const t of ts) v.set(cellOf(t), (v.get(cellOf(t)) ?? 0) + 1)
      return [...v].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]
    })
    // Затакт: його ноти — у клітинці перед першим повним тактом.
    if (omrPickup && cell[1] != null) cell[0] = cell[1] - 1
    // Пропуски й непослідовність — наступна клітинка за попередньою.
    for (let i = 1; i < cell.length; i++) {
      const prev = cell[i - 1]
      if (prev === null) continue
      if (cell[i] === null || cell[i]! <= prev) cell[i] = prev + 1
    }
    return cell.map((c, i) => {
      if (c === null || c < 0 || c >= cells.length) return null
      const { start, end } = cells[c]
      if (i === 0 && omrPickup) {
        const first = notesAt[0].length ? Math.min(...notesAt[0]) : end - Math.round(toNum(ctx0[0].length) * 4 * div)
        return { start: Math.max(start, first), end }
      }
      return { start, end }
    })
  }
  const spans = passes.map((p) => spansOf(p.pairs))
  const first = spans[0]
  // Звичайна довжина такту (чвертей) — найчастіша серед тактів першого проходу.
  const lens = new Map<number, number>()
  for (const sp of first) if (sp) lens.set(sp.end - sp.start, (lens.get(sp.end - sp.start) ?? 0) + 1)
  const typicalQ = quarters([...lens].sort((a, b) => b[1] - a[1])[0]?.[0] ?? div * 4, div)

  // Такти, де ноти мелодії скану не знайшлись у караоке (такт узято «наступним за попереднім»), —
  // будову перевірити: можливо, розпізнавання загубило чи додало такт.
  const guessed = order.filter((_, pos) => !passes[0].pairs.some((p) => mel[p.a].pos === pos)).length
  if (guessed > Math.max(1, order.length * 0.1)) report.doubts.push(`${guessed} тактів скану без жодної ноти, що збіглася з караоке — будову перевірити`)
  // Куплети караоке мають звучати однаково (одна мелодія під усі куплети): інакше — інша редакція.
  const melodyOf = (sp: Span | null) => (sp ? kar.melody.filter((n) => n.start >= sp.start && n.start < sp.end).map((n) => `${n.start - sp.start}:${n.key}`).join(",") : "")
  let differ = 0
  for (let k = 1; k < spans.length; k++) spans[k].forEach((sp, pos) => {
    if (sp && first[pos] && melodyOf(sp) !== melodyOf(first[pos])) differ++
  })
  if (differ) report.changes.push(`у ${differ} тактах інших куплетів мелодія караоке інша, ніж у першому (склади розспівано інакше) — ноти взято з першого куплету`)

  // 4. Підказки для унісонів і пауз: скільки голівок у скані на нотоносці в цьому місці.
  const ctx = measureContexts(omr)
  const posOfTick = (t: number): { pos: number; offset: number } | null => {
    for (let pos = 0; pos < first.length; pos++) {
      const s = first[pos]
      if (s && t >= s.start && t < s.end) return { pos, offset: quarters(t - s.start, div) }
    }
    return null
  }
  const omrHeads = (mi: number, staff: number, offset: number): number[] => {
    const out: number[] = []
    const sm = omr.measures[mi]?.s[staff]
    for (const [vi, v] of (sm?.v ?? []).entries()) {
      for (const f of flattenVoice(v, ctx[mi].length, { m: mi, s: staff, v: vi })) {
        if (!("n" in f.ev) || f.ev.grace) continue
        if (Math.abs(toNum(f.onset) * 4 - offset) > 0.26) continue
        for (const x of f.ev.n) {
          const p = parsePitch(x)
          if (p) out.push(midiOf(p))
        }
      }
    }
    return out
  }
  const hint: Hint = (tick, voice, pitches) => {
    const at = posOfTick(tick)
    if (!at) return undefined
    const mi = order[at.pos]
    const staff = voice <= 1 ? 0 : 1
    const heads = omrHeads(mi, staff, at.offset)
    // На нотоносці в скані одна голівка (чи нуль) — другий голос у цьому місці не співає окремо:
    // унісон, якщо звук той самий, що в сусіда по нотоносцю; нуль голівок — пауза.
    if (!heads.length) return null
    const partner = pitches.filter((p) => heads.some((h) => Math.abs(h - p) <= 2))
    return partner.length ? partner[0] : pitches[0] ?? null
  }
  const voices = separate(kar, hint)

  // 5. Нотний текст: кожен записаний такт — з першого проходу, де він звучить.
  const doc = cloneDoc(omr)
  const known = new Map<number, Pitch>()
  for (const m of omr.measures) for (const sm of m.s) for (const v of sm.v) for (const e of v) {
    const list = "tup" in e ? e.e : [e]
    for (const x of list) if ("n" in x) for (const t of x.n) {
      const p = parsePitch(t)
      if (p && !known.has(midiOf(p))) known.set(midiOf(p), p)
    }
  }
  // Тональність скану — лише якщо збігається з караоке; інакше — з караоке.
  const omrKey = omr.measures[0]?.key ?? 0
  const keySig = omrKey === kar.keySig ? omrKey : kar.keySig
  if (omrKey !== kar.keySig) {
    report.changes.push(`тональність: у скані розпізнано ${omrKey}, у караоке ${kar.keySig} — взято караоке`)
    doc.measures[0].key = kar.keySig
    // Назви нот зі скану в іншій тональності не годяться.
    known.clear()
  }
  const firstPos = new Map<number, number>()
  order.forEach((mi, pos) => {
    if (!firstPos.has(mi)) firstPos.set(mi, pos)
  })

  const ticksToDur = (ticks: number): Frac => frac(Math.round((ticks / div) * 4 * 12), 4 * 4 * 12)
  const eventsFor = (voice: KNote[], span: Span, ts: { num: number; den: number }, pickupLen: number, lyricOf?: (n: KNote) => (string | null)[] | undefined): NotaEvent[] => {
    const out: (NoteEvent | RestEvent)[] = []
    let t = span.start
    // Позиція в такті — від уявного початку повного такту (у затакті перші долі «відсутні»).
    const at = (tick: number) => ticksToDur(tick - span.start + pickupLen)
    const inSpan = voice.filter((n) => n.end > span.start && n.start < span.end)
    for (const n of inSpan) {
      const s = Math.max(n.start, span.start)
      if (s > t) for (const d of notate(at(t), ticksToDur(s - t), ts)) out.push({ d: formatDur(d), r: true })
      const e = Math.min(n.end, span.end)
      const parts = notate(at(s), ticksToDur(e - s), ts)
      const nextKey = voice[voice.indexOf(n) + 1]?.key
      const p = spell(n.key, keySig, kar.minor, known, nextKey)
      parts.forEach((d, i) => {
        const tied = i < parts.length - 1 || (i === parts.length - 1 && n.end > span.end)
        const ev: NoteEvent = { d: formatDur(d), n: [formatPitch({ ...p, tie: tied || undefined })] }
        if (i === 0 && n.start >= span.start && lyricOf) {
          const l = lyricOf(n)
          if (l?.some((x) => x)) ev.l = l
        }
        out.push(ev)
      })
      t = e
    }
    if (t < span.end) for (const d of notate(at(t), ticksToDur(span.end - t), ts)) out.push({ d: formatDur(d), r: true })
    // Такт без жодної ноти в голосі — одна пауза на весь такт.
    if (out.length && out.every((e) => "r" in e)) return [{ d: "m", r: true }]
    return out
  }

  // Склади кожного куплету — з тексту караоке на нотах мелодії відповідного проходу.
  const lyricIndex = (tick: number): number => {
    let best = -1
    for (let i = 0; i < kar.lyrics.length; i++) {
      const d = Math.abs(kar.lyrics[i].tick - tick)
      if (d <= kar.grid * 0.75 && (best < 0 || d < Math.abs(kar.lyrics[best].tick - tick))) best = i
    }
    return best
  }
  const nota = (raw: string, nextRaw: string | null): string => {
    const clean = raw.replace(/^[/\\]+/, "")
    const trailingSpace = /\s$/.test(clean)
    const word = clean.trim()
    // Склад без пробілу в кінці — слово триває далі («Слу» + «шай» → «Слу-»).
    return trailingSpace || !nextRaw ? word : `${word}-`
  }

  // Скільки куплетів надруковано: найбільше рядків слів у такті скану.
  const printedLines = Math.max(0, ...omr.measures.map((m) => lyricLinesOf(m)))
  let changedNotes = 0
  let sameNotes = 0
  let verified = 0
  let undoubled = 0
  let byJudge = 0
  let fromPrint = 0
  let rhythmVerified = 0
  const rhythmCheck: string[] = []
  const rhythmPrint: string[] = []
  const unverified: string[] = []
  const diffs: string[] = []
  const cells: NonNullable<FusionReport["cells"]> = []
  const newMeasures: NotaMeasure[] = doc.measures.map((m, mi) => {
    const pos = firstPos.get(mi)
    const span = pos !== undefined ? first[pos] : null
    if (!span) {
      report.doubts.push(`такт ${mi + 1}: не знайдено в караоке — лишився розпізнаний`)
      return m
    }
    const lenQ = quarters(span.end - span.start, div)
    // Склади: для кожної ноти мелодії першого проходу — склад із кожного проходу.
    const passSpans = spans.map((sp) => (pos !== undefined ? sp[pos] : null))
    const lyricOf = (n: KNote): (string | null)[] | undefined => {
      const rel = n.start - span.start
      const l = passSpans.map((sp) => {
        if (!sp) return null
        const idx = lyricIndex(sp.start + rel)
        if (idx < 0) return null
        const nextRaw = idx + 1 < kar.lyrics.length ? kar.lyrics[idx + 1].text : null
        const nextStartsWord = nextRaw ? /^[/\\]/.test(nextRaw) : true
        return nota(kar.lyrics[idx].text, nextStartsWord ? null : nextRaw)
      })
      while (l.length && l[l.length - 1] == null) l.pop()
      return l.length ? l : undefined
    }
    // Розмір такту: надрукований (як розпізнано), якщо довжина та сама; інакше — як у караоке, якщо там
    // та сама; інакше — за довжиною (восьмими, коли розмір складний).
    const kb = kar.bars.find((b) => b.start <= span.start && b.end > span.start)
    const isPickup = mi === 0 && omrPickup && lenQ < typicalQ - 1e-6
    const fullQ = isPickup ? typicalQ : lenQ
    const omrTime = ctx[mi].timeText
    const omrFull = toNum(measureLength(ctx[mi].time)) * 4
    const karFull = kb ? quarters(kb.end - kb.start, div) : 0
    const meter =
      Math.abs(omrFull - fullQ) < 1e-6
        ? omrTime
        : kb && Math.abs(karFull - fullQ) < 1e-6
          ? `${kb.num}/${kb.den}`
          : Number.isInteger(fullQ) && !omrTime.endsWith("/8") && kb?.den !== 8
            ? `${fullQ}/4`
            : `${Math.round(fullQ * 2)}/8`
    const tsParsed = parseTime(meter)
    const ts = { num: tsParsed.beats, den: tsParsed.unit }
    const pickupLen = isPickup ? Math.round((fullQ - lenQ) * div) : 0
    const staffEvents = [0, 1].map((staff) => [staff * 2, staff * 2 + 1].map((v) => eventsFor(voices[v], span, ts, pickupLen, v === 0 ? lyricOf : undefined)))
    // Звірка по нотоносцях: які звуки в такті (з повторами, без ритму) — у скані й у караоке.
    const lenFrac = frac(Math.round(lenQ * 48), 192)
    for (let staff = 0; staff < 2; staff++) {
      const omrNotes = onsetsOf(m.s[staff]?.v ?? [], ctx[mi].length)
      let karNotes = onsetsOf(staffEvents[staff], lenFrac)
      // Друга голівка під лігою, яку розпізнавання не з'єднало, — не окрема нота.
      const sustained = (o: { midi: number; at: number }) => karNotes.some((k) => k.midi === o.midi && k.at < o.at - 1e-6 && k.end > o.at + 1e-6)
      const omrKept = omrNotes.filter((o) => !sustained(o)).sort((a, b) => a.at - b.at || b.midi - a.midi)
      const omrBag = omrKept.map((o) => o.midi)
      if (!sameBag(omrBag, karNotes.map((k) => k.midi))) {
        // Караоке співає унісоном там, де в скані два окремі голоси (нижній голос дублює верхній):
        // висоти нижнього — зі скану, ритм — з караоке («Слушайте повесть любви», фінал: альт = сопрано).
        const fixedV = undouble(staffEvents[staff], omrKept, lenFrac, keySig, kar.minor, known)
        if (fixedV) {
          const again = onsetsOf(fixedV, lenFrac)
          if (sameBag(omrBag, again.map((k) => k.midi))) {
            staffEvents[staff] = fixedV
            karNotes = again
            undoubled++
          }
        }
      }
      let karBag = karNotes.map((k) => k.midi)
      let ok = sameBag(omrBag, karBag)
      // Третє джерело — другий розпізнавач: або підтверджує караоке, або разом із першим сканом — друк.
      const judge = opts.judge?.get(`${span.start}|${staff}`)
      if (!ok && judge) {
        if (sameBag(judge, karBag)) {
          ok = true
          byJudge++
        } else if (omrBag.length && sameBag(judge, omrBag)) {
          const printed = repitch(staffEvents[staff], omrKept, lenFrac, keySig, kar.minor, known)
          const again = printed ? onsetsOf(printed, lenFrac) : null
          if (printed && again && sameBag(omrBag, again.map((k) => k.midi))) {
            staffEvents[staff] = printed
            karNotes = again
            karBag = again.map((k) => k.midi)
            ok = true
            fromPrint++
          }
        }
      }
      const same = bagOverlap(omrBag, karBag)
      sameNotes += same
      changedNotes += karBag.length - same
      // Ритм: моменти вступів у такті (сітка 1/48 — шістнадцяті й тріолі), без повторів; звіряється караоке
      // зі сканом, а де вони розійшлись — із суддею.
      const rhythm = (list: { at: number }[]) => [...new Set(list.map((o) => Math.round(o.at * 12)))].sort((x, y) => x - y)
      const sameSeq = (x: number[], y: number[]) => x.length === y.length && x.every((v, i) => v === y[i])
      const karAt = rhythm(karNotes)
      const scanAt = rhythm(omrKept)
      const judgeAt = opts.judgeAt?.get(`${span.start}|${staff}`)
      const rhythmOk = sameSeq(karAt, scanAt) || (!!judgeAt && sameSeq(karAt, judgeAt))
      if (rhythmOk) rhythmVerified++
      else {
        rhythmCheck.push(`${mi + 1}${staff ? "н" : "в"}`)
        if (judgeAt && scanAt.length && sameSeq(scanAt, judgeAt)) rhythmPrint.push(`${mi + 1}${staff ? "н" : "в"}`)
      }
      cells.push({ at: span.start, staff, ok, scan: omrBag, kar: karBag, scanAt, karAt, rhythmOk })
      if (ok) verified++
      else {
        unverified.push(`${mi + 1}${staff ? "н" : "в"}`)
        const miss = bagMinus(karBag, omrBag).map(midiName)
        const extra = bagMinus(omrBag, karBag).map(midiName)
        diffs.push(`т. ${mi + 1} ${staff ? "нижній" : "верхній"}: караоке ${miss.join(" ") || "—"} / скан ${extra.join(" ") || "—"}`)
      }
    }
    // Рядків слів — стільки, скільки надруковано: куплетів у скані (караоке інколи співає ще раз); у
    // такті, де на скані один рядок (приспів), а склади в усіх куплетах ті самі, — один рядок.
    const sop = staffEvents[0][0].filter((e): e is NoteEvent => "n" in e && !!e.l)
    if (printedLines > 0) for (const e of sop) if (e.l!.length > printedLines) e.l = e.l!.slice(0, printedLines)
    const linesHere = lyricLinesOf(m)
    if (linesHere === 1 && sop.length && sop.every((e) => e.l!.length > 1 && e.l!.every((x) => x === e.l![0]))) for (const e of sop) e.l = [e.l![0]]
    for (const e of sop) {
      while (e.l!.length && e.l![e.l!.length - 1] == null) e.l!.pop()
      if (!e.l!.length) delete e.l
    }
    const out: NotaMeasure = { ...m, s: m.s.map((sm, staff) => ({ ...sm, v: staffEvents[staff] })) }
    // Розмір і затакт.
    if (mi === 0) {
      if (isPickup) out.pickup = true
      else delete out.pickup
    }
    if (dropRepeats) {
      delete out.repStart
      delete out.repEnd
      delete out.ending
    }
    // Розмір ставиться кожному такту; повтори прибирає normalizeTimes (лишаються справжні зміни).
    out.time = meter
    // Штрихи й динаміку скану — лише ті, що бувають у хорових збірниках: фермати лишаються.
    return out
  })
  doc.measures = newMeasures
  // Куплетів у караоке менше, ніж у пісні («Скажи мне весть благую»: 3 у збірнику, 2 у караоке) — решта
  // куплетів — текст пісенника, склад за складом на ті ноти, де склади першого куплету (якщо складів
  // стільки ж; інакше — на перевірку, без вгадування).
  const sb = opts.songbook ?? []
  const verses = sb.some((p) => p.kind === "verse") ? sb.filter((p) => p.kind === "verse") : sb.filter((p) => p.kind !== "chorus")
  const wanted = verses.length || printedLines
  if (wanted > passes.length) {
    const added = verses.length ? addSongbookVerses(doc, verses, passes.length) : { done: [], failed: [] as string[], left: [] as number[] }
    if (added.done.length) report.changes.push(`куплетів у караоке ${passes.length}, у пісні ${wanted}: ${added.done.join(", ")} — з пісенника`)
    // Решта — склади скану, такт за тактом, на ноти зі складом першого куплету (слова потім
    // вирівнює пісенник); де число складів у такті не збіглось — на перевірку.
    const left = verses.length ? added.left : Array.from({ length: wanted - passes.length }, (_, k) => passes.length + k)
    const moved: string[] = []
    const rough: string[] = []
    for (const v of left) {
      const r = transplantLine(doc, omr, v)
      if (r.placed) (r.mismatched ? rough : moved).push(`${v + 1}-й${r.mismatched ? ` (у ${r.mismatched} тактах інше число складів)` : ""}`)
    }
    if (moved.length) report.changes.push(`слова ${moved.join(", ")} куплету — зі скану, такт за тактом`)
    if (rough.length) report.doubts.push(`слова ${rough.join(", ")} куплету розставлено за сканом — перевірити`)
    const missing = left.length - moved.length - rough.length
    if (missing > 0) report.doubts.push(`бракує слів ${missing} куплет(ів): у караоке ${passes.length}, у пісні ${wanted}${added.failed.length ? ` (${added.failed.join(", ")})` : ""}`)
  }
  vocalPhrasing(doc)
  // Розмір, що змінився лише через помилку розпізнавання, — нормалізувати: у першого повного такту.
  normalizeTimes(doc, omr, report)
  carryMarks(doc, omr, first, order, div, report)
  if (undoubled) report.changes.push(`караоке співало унісоном там, де в скані окремі голоси: висоти взято зі скану (${undoubled} нотоносців-тактів)`)
  const total = verified + unverified.length
  report.verified = verified
  report.cells = cells
  report.rhythmVerified = rhythmVerified
  report.rhythmCheck = rhythmCheck
  report.rhythmPrint = rhythmPrint
  // Ритм — окремим рядком: ноти в документі мають ритм караоке; де він не збігся з жодним сканом — перевірити.
  if (opts.judgeAt && rhythmCheck.length)
    report.doubts.push(`ритм не підтверджено двома джерелами ${rhythmCheck.length} з ${total} нотоносців-тактів — перевірити ритм у тактах: ${rhythmCheck.join(", ")}${rhythmPrint.length ? `. З них обидва скани дали однаковий ритм, інший, ніж у караоке: ${rhythmPrint.join(", ")}` : ""}`)
  report.staves = total
  if (byJudge) report.changes.push(`підтверджено другим розпізнавачем, де перший скан розійшовся з караоке: ${byJudge} нотоносців-тактів`)
  if (fromPrint) report.changes.push(`обидва розпізнавачі проти караоке — висоти взято з друкованої сторінки: ${fromPrint} нотоносців-тактів`)
  if (unverified.length) {
    // Повний перелік тактів на перевірку («3в» — такт 3, верхній нотоносець; «н» — нижній) і перші розбіжності докладно.
    report.doubts.push(`не підтверджено двома джерелами ${unverified.length} з ${total} нотоносців-тактів — перевірити такти: ${unverified.join(", ")}. Докладно: ${diffs.slice(0, 6).join("; ")}${diffs.length > 6 ? "…" : ""}`)
    report.diffs = diffs
  }
  report.fixed = changedNotes
  report.agreed = sameNotes
  report.changes.push(`звірено з караоке: ноти всіх чотирьох голосів — з караоке; збіглося з розпізнаним ${sameNotes} з ${sameNotes + changedNotes} (${Math.round((100 * sameNotes) / Math.max(1, sameNotes + changedNotes))} %), виправлено ${changedNotes}; куплетів у караоке ${passes.length}`)
  return { doc, report }
}

/** Розмір у тактах: перший повний такт задає розмір, далі — лише справжні зміни. */
function normalizeTimes(doc: NotaDoc, omr: NotaDoc, report: FusionReport) {
  let cur = ""
  const before = omr.measures[0]?.time ?? ""
  doc.measures.forEach((m, i) => {
    const ctxTime = m.time ?? ""
    if (!ctxTime) return
    if (ctxTime === cur) {
      delete m.time
      return
    }
    cur = ctxTime
  })
  // Перший такт завжди з розміром.
  if (!doc.measures[0].time) {
    const firstTimed = doc.measures.find((m) => m.time)?.time
    doc.measures[0].time = firstTimed ?? before
  }
  const after = doc.measures[0].time
  if (after && before && after !== before && !(before === "C" && after === "4/4") && !(before === "C|" && after === "2/2")) {
    report.changes.push(`розмір: розпізнано ${before}, за караоке й тактовими рисками скану — ${after}`)
  }
}

/** Фермати, «Припев», темп — зі скану на ті самі місця; вигадані штрихи — геть. */
function carryMarks(doc: NotaDoc, omr: NotaDoc, first: (Span | null)[], order: number[], div: number, report: FusionReport) {
  let dropped = 0
  let fermatas = 0
  const ctx = measureContexts(omr)
  const newCtx = measureContexts(doc)
  doc.measures.forEach((m, mi) => {
    const old = omr.measures[mi]
    // Фермати: на ноту сопрано (і всіх голосів), що звучить у тому самому місці такту.
    const ferm: number[] = []
    for (const sm of old.s) for (const v of sm.v) {
      for (const f of flattenVoice(v, ctx[mi].length, { m: mi, s: 0, v: 0 })) {
        const ev = f.ev as NoteEvent
        if (ev.art?.includes("fermata")) ferm.push(toNum(f.onset))
        if (ev.art?.some((a) => FALSE_MARKS.has(a))) dropped++
      }
    }
    if (ferm.length) {
      const at = Math.max(...ferm)
      m.s.forEach((sm, s) => sm.v.forEach((v, vi) => {
        const flat = flattenVoice(v, newCtx[mi].length, { m: mi, s, v: vi })
        // Нота, що звучить у місці фермати (почалась не пізніше).
        const hit = [...flat].reverse().find((f) => "n" in f.ev && toNum(f.onset) <= at + 1e-6)
        if (hit && "n" in hit.ev) {
          const ev = hit.ev as NoteEvent
          ev.art = [...new Set([...(ev.art ?? []), "fermata" as Articulation])]
          fermatas++
        }
      }))
    }
    // Текст над тактом — лише знайомі слова («Припев», темп), решта — сміття розпізнавання.
    if (m.text && !/^(припев|приспів|refrain|chorus|кода|coda|fine)\b/i.test(m.text.trim())) {
      report.changes.push(`прибрано напис «${m.text}» (сміття розпізнавання)`)
      delete m.text
    }
  })
  if (dropped) report.changes.push(`прибрано штрихи, яких немає в хорових збірниках (стакато, тенуто, акценти): ${dropped}`)
  if (fermatas) report.changes.push(`фермати перенесено зі скану: ${fermatas}`)
}

// ── Звірка набору звуків ───────────────────────────────────────────────────────

/** Початки нот (без продовжень під лігою й форшлагів) у голосах нотоносця: звук, момент, кінець. */
function onsetsOf(voices: NotaEvent[][], len: Frac): { midi: number; at: number; end: number }[] {
  const out: { midi: number; at: number; end: number }[] = []
  voices.forEach((v, vi) => {
    const open = new Map<number, { end: number }>()
    for (const f of flattenVoice(v, len, { m: 0, s: 0, v: vi })) {
      if (!("n" in f.ev) || f.ev.grace || f.ev.cue) continue
      const at = toNum(f.onset) * 4
      const end = at + toNum(f.dur) * 4
      const next = new Map<number, { end: number }>()
      for (const x of f.ev.n) {
        const p = parsePitch(x)
        if (!p) continue
        const midi = midiOf(p)
        const cont = open.get(midi)
        if (cont && Math.abs(cont.end - at) < 1e-6) {
          // Продовження під лігою — подовжує попередню ноту.
          const last = [...out].reverse().find((o) => o.midi === midi)
          if (last) last.end = end
        } else out.push({ midi, at, end })
        if (p.tie) next.set(midi, { end })
      }
      open.clear()
      for (const [k, v2] of next) open.set(k, v2)
    }
  })
  return out
}

function sameBag(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false
  const x = [...a].sort((p, q) => p - q)
  const y = [...b].sort((p, q) => p - q)
  return x.every((v, i) => v === y[i])
}

function bagOverlap(a: number[], b: number[]): number {
  const left = [...b]
  let n = 0
  for (const v of a) {
    const i = left.indexOf(v)
    if (i >= 0) {
      left.splice(i, 1)
      n++
    }
  }
  return n
}

function bagMinus(a: number[], b: number[]): number[] {
  const left = [...b]
  const out: number[] = []
  for (const v of a) {
    const i = left.indexOf(v)
    if (i >= 0) left.splice(i, 1)
    else out.push(v)
  }
  return out
}

const NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
function midiName(x: number): string {
  return `${NAMES[((x % 12) + 12) % 12]}${Math.floor(x / 12) - 1}`
}

/**
 * Висоти з друкованої сторінки на ритмі караоке: обидва розпізнавачі дали в такті ті самі звуки, а караоке —
 * інші. Міняються лише відмінні ноти: кожна нота караоке забирає найближчу в часі ноту скану з тим самим
 * звуком; ноти караоке без пари стають нотами скану без пари — по черзі в часі. null — число не сходиться
 * або в такті ліги (тоді лишається караоке, такт — на перевірку).
 */
function repitch(voices: NotaEvent[][], omr: { midi: number; at: number }[], len: Frac, keySig: number, minor: boolean, known: Map<number, Pitch>): NotaEvent[][] | null {
  type Slot = { v: number; i: number; k: number; at: number; midi: number }
  const slots: Slot[] = []
  for (let v = 0; v < voices.length; v++)
    for (const f of flattenVoice(voices[v], len, { m: 0, s: 0, v })) {
      const ev = voices[v][f.path.i]
      if (f.path.t !== undefined) return null // тріолі не чіпаємо
      if (!ev || !("n" in ev)) continue
      for (let k = 0; k < ev.n.length; k++) {
        const p = parsePitch(ev.n[k])
        if (!p || p.tie) return null
        slots.push({ v, i: f.path.i, k, at: toNum(f.onset) * 4, midi: midiOf(p) })
      }
    }
  const taken = new Set<number>()
  const miss: Slot[] = []
  for (const s of slots) {
    let best = -1
    for (let i = 0; i < omr.length; i++) {
      if (taken.has(i) || omr[i].midi !== s.midi) continue
      if (best < 0 || Math.abs(omr[i].at - s.at) < Math.abs(omr[best].at - s.at)) best = i
    }
    if (best >= 0) taken.add(best)
    else miss.push(s)
  }
  const extra = omr.filter((_, i) => !taken.has(i)).sort((a, b) => a.at - b.at || b.midi - a.midi)
  if (!miss.length || miss.length !== extra.length) return null
  miss.sort((a, b) => a.at - b.at || b.midi - a.midi)
  const out = voices.map((v) => v.map((e) => ("n" in e ? { ...e, n: [...e.n] } : { ...e })) as NotaEvent[])
  miss.forEach((s, j) => {
    ;(out[s.v][s.i] as NoteEvent).n[s.k] = formatPitch(spell(extra[j].midi, keySig, minor, known))
  })
  return out
}

/**
 * Нижній голос нотоносця, що в караоке співає унісоном із верхнім, — висотами зі скану: звуки скану,
 * яких немає у верхньому голосі й у власних (не унісонних) нотах нижнього, по черзі стають на
 * унісонні ноти (ритм лишається з караоке). Повертає нові голоси або null, якщо не сходиться число.
 */
function undouble(voices: NotaEvent[][], omr: { midi: number; at: number }[], len: Frac, keySig: number, minor: boolean, known: Map<number, Pitch>): NotaEvent[][] | null {
  if (voices.length < 2) return null
  const upper = onsetsOf([voices[0]], len)
  const lowerFlat = flattenVoice(voices[1], len, { m: 0, s: 0, v: 1 })
  // Унісонні ноти нижнього голосу: той самий звук, що й у верхнього, з того самого моменту.
  const lowerNotes = onsetsOf([voices[1]], len)
  const unison = lowerNotes.filter((l) => upper.some((u) => u.midi === l.midi && Math.abs(u.at - l.at) < 1e-6))
  if (!unison.length) return null
  const own = lowerNotes.filter((l) => !unison.includes(l)).map((l) => l.midi)
  // Звуки скану, не пояснені верхнім голосом і власними нотами нижнього (кожна нота караоке забирає
  // найближчу в часі ноту скану з тим самим звуком), — у порядку часу.
  const taken = new Set<number>()
  const explain = (midi: number, at: number) => {
    let best = -1
    for (let i = 0; i < omr.length; i++) {
      if (taken.has(i) || omr[i].midi !== midi) continue
      if (best < 0 || Math.abs(omr[i].at - at) < Math.abs(omr[best].at - at)) best = i
    }
    if (best >= 0) taken.add(best)
  }
  for (const u of upper) explain(u.midi, u.at)
  for (const l of lowerNotes.filter((x) => !unison.includes(x))) explain(l.midi, l.at)
  const rest = omr.filter((_, i) => !taken.has(i)).map((o) => o.midi)
  if (rest.length !== unison.length) return null
  // Порядок звуків скану невідомий (ритм розпізнано з помилками) — ставимо по черзі за висотою
  // щодо верхнього голосу: кожен звук мусить бути не вищим за верхній у цей момент.
  const order = [...rest]
  const assign = new Map<number, number>()
  unison.forEach((u, i) => assign.set(u.at, order[i]))
  if (unison.some((u) => (assign.get(u.at) ?? 0) > u.midi)) return null
  const out = voices.map((v) => v.map((e) => ({ ...e })) as NotaEvent[])
  let pos: Frac = ZERO
  let tieFrom: number | null = null
  let tieTo: string | null = null
  for (const f of lowerFlat) {
    const at = toNum(f.onset) * 4
    const ev = out[1][f.path.i] as NoteEvent
    if ("n" in ev) {
      const target = assign.get(at)
      if (target !== undefined) {
        const p = spell(target, keySig, minor, known)
        const tie = parsePitch(ev.n[0])?.tie
        ev.n = [formatPitch({ ...p, tie: tie || undefined })]
        tieFrom = tie ? target : null
        tieTo = tie ? ev.n[0].replace("~", "") : null
      } else if (tieFrom !== null && tieTo) {
        // Продовження під лігою — той самий звук.
        const tie = parsePitch(ev.n[0])?.tie
        ev.n = [tie ? `${tieTo}~` : tieTo]
        if (!tie) {
          tieFrom = null
          tieTo = null
        }
      }
    }
    pos = add(pos, f.dur)
  }
  return out
}

/** Скільки рядків слів у такті (верхній нотоносець, будь-який голос). */
function lyricLinesOf(m: NotaMeasure): number {
  let n = 0
  for (const v of m.s[0]?.v ?? []) {
    for (const e of v) {
      const list = "tup" in e ? e.e : [e]
      for (const x of list) {
        if (!("n" in x) || !x.l) continue
        x.l.forEach((w, i) => {
          if (w && w.trim() && w !== "_") n = Math.max(n, i + 1)
        })
      }
    }
  }
  return n
}

/**
 * Як у хорових збірниках: восьмі й дрібніші під окремими складами — з прапорцями, а розспів (кілька
 * нот на один склад) — під лігою й одним ребром. Розспів береться з сопрано (там слова) й
 * переноситься на інші голоси, що в той самий час співають кілька нот.
 */
function vocalPhrasing(doc: NotaDoc) {
  const ctx = measureContexts(doc)
  doc.measures.forEach((m, mi) => {
    const len = ctx[mi].length
    const sop = flattenVoice(m.s[0]?.v[0] ?? [], len, { m: mi, s: 0, v: 0 })
    // Групи розспіву в сопрано: нота зі складом + наступні ноти без складу (не продовження ліги).
    const groups: { from: number; to: number }[] = []
    let open: { from: number; to: number; tieLast: boolean } | null = null
    for (const f of sop) {
      const ev = f.ev
      if (!("n" in ev)) {
        if (open && open.to > open.from) groups.push(open)
        open = null
        continue
      }
      const at = toNum(f.onset)
      const end = at + toNum(f.dur)
      const tieIn = open?.tieLast ?? false
      const hasSyl = !!ev.l?.some((w) => w && w.trim() && w !== "_")
      if (hasSyl || !open) {
        if (open && open.to > open.from) groups.push(open)
        open = { from: at, to: at, tieLast: !!parsePitch(ev.n[0])?.tie }
        void end
      } else {
        if (!tieIn) open.to = at
        open.tieLast = !!parsePitch(ev.n[0])?.tie
      }
    }
    if (open && open.to > open.from) groups.push(open)
    m.s.forEach((sm, s) => sm.v.forEach((v, vi) => {
      const flat = flattenVoice(v, len, { m: mi, s, v: vi })
      // Прапорці: кожна восьма й дрібніша — окремо.
      for (const f of flat) if ("n" in f.ev && /^(8|16|32)/.test(f.ev.d)) (f.ev as NoteEvent).bm = "none"
      for (const g of groups) {
        const inside = flat.filter((f) => "n" in f.ev && toNum(f.onset) >= g.from - 1e-9 && toNum(f.onset) <= g.to + 1e-9)
        const notes = inside.filter((f) => !(f.ev as NoteEvent).n.every((x) => false))
        if (notes.length < 2) continue
        // Ті самі звуки під лігою (одна нота, розділена тактом) — не розспів цього голосу.
        const first = notes[0].ev as NoteEvent
        const last = notes[notes.length - 1].ev as NoteEvent
        if (first === last) continue
        first.sl = first.sl === ")" ? ")(" : "("
        last.sl = last.sl === "(" ? ")(" : ")"
        notes.forEach((f, k) => {
          const ev = f.ev as NoteEvent
          if (!/^(8|16|32)/.test(ev.d)) return
          ev.bm = k === 0 ? "start" : "mid"
        })
      }
    }))
  })
}

/**
 * Куплети пісенника з номера from — на ноти сопрано, де склади першого куплету: перші N таких нот, де
 * N — складів першого куплету пісенника (далі — приспів, він у всіх куплетах той самий).
 */
function addSongbookVerses(doc: NotaDoc, verses: { text: string }[], from: number): { done: string[]; failed: string[]; left: number[] } {
  const targets: NoteEvent[] = []
  for (const m of doc.measures) for (const e of m.s[0]?.v[0] ?? []) if ("n" in e && e.l?.[0] && e.l[0] !== "_") targets.push(e)
  const first = lyricSyllables(verses[0].text.replace(/\s+/g, " "))
  const done: string[] = []
  const failed: string[] = []
  const left: number[] = []
  for (let v = from; v < verses.length; v++) {
    const syl = lyricSyllables(verses[v].text.replace(/\s+/g, " "))
    if (syl.length !== first.length || syl.length > targets.length) {
      failed.push(`${v + 1}-й: ${syl.length} складів, у першому ${first.length}`)
      left.push(v)
      continue
    }
    syl.forEach((x, i) => {
      const l = targets[i].l ?? []
      while (l.length < v) l.push(null)
      l[v] = x
      targets[i].l = l
    })
    done.push(`${v + 1}-й`)
  }
  return { done, failed, left }
}

/** Рядок слів v зі скану — такт за тактом, по черзі на ноти сопрано, де є склад першого рядка. */
function transplantLine(doc: NotaDoc, omr: NotaDoc, v: number): { placed: number; mismatched: number } {
  const ctxO = measureContexts(omr)
  let placed = 0
  let mismatched = 0
  doc.measures.forEach((m, mi) => {
    const src = omr.measures[mi]
    if (!src) return
    const syl: { at: number; text: string }[] = []
    for (const [vi, voice] of (src.s[0]?.v ?? []).entries()) {
      for (const f of flattenVoice(voice, ctxO[mi].length, { m: mi, s: 0, v: vi })) {
        const ev = f.ev
        if ("n" in ev && ev.l?.[v] && ev.l[v] !== "_" && ev.l[v]!.trim()) syl.push({ at: toNum(f.onset), text: ev.l[v]! })
      }
    }
    if (!syl.length) return
    syl.sort((a, b) => a.at - b.at)
    const targets = (m.s[0]?.v[0] ?? []).filter((e): e is NoteEvent => "n" in e && !!e.l?.[0] && e.l[0] !== "_")
    if (syl.length !== targets.length) mismatched++
    syl.slice(0, targets.length).forEach((x, i) => {
      const l = targets[i].l ?? []
      while (l.length < v) l.push(null)
      l[v] = x.text
      targets[i].l = l
      placed++
    })
  })
  return { placed, mismatched }
}
