/**
 * Такти й розміри після автоматичного переведення: те, що ламає довжину
 * тактів і написи розміру, — і в нових переведеннях (цим користуються
 * імпорти MusicXML і MIDI), і в уже збережених нотах (repairBars).
 *
 * - Тріоль без пари. Розпізнавання (Audiveris) часто позначає тріоллю одну-дві
 *   ноти, яким до повної групи бракує решти: голос стає довжиною 2/3 чи 17/24
 *   такту, а такого паузами не доповниш — такт лишається «не в розмір».
 *   Такі групи зливаємо (дві половинки однієї тріолі) або розгортаємо у
 *   звичайні тривалості, як їх надруковано, — що з цього лягає в розмір.
 * - Голос коротший за розмір — доповнюємо паузами (у другому й далі голосах —
 *   невидимими). Довший — не обрізаємо (ноти не губимо), лишаємо людині. У
 *   розпізнаному видимою паузою не доповнюємо: там, мабуть, загублено ноту.
 * - Розмір-уламок з караоке (.kar): на межі куплетів пишуть «3/4, 1/4»
 *   посеред 4/4 (кінець куплету й затакт наступного), а хорали — «1/8» між
 *   фразами. Це не зміна розміру, а неповні такти: друкуємо їх без розміру.
 *   У MIDI з нотних програм зміни розміру справжні — не чіпаємо.
 * - Затакт, роздутий до повного такту «паузою на весь такт» у нотоносці, що
 *   мовчить, і тиша-вставка між куплетами, роздута так само: на початку й між
 *   куплетами звучала тиша, якої у файлі немає (між куплетами лишаємо коротку паузу).
 * - Тональність MIDI, якої у файлі немає: ноти пишуться дієзами в до мажорі
 *   («A#» замість «Bb» у сі-бемоль мажорі). Вгадуємо знаки за нотами; явний
 *   лад із файлу (ля мінор — 0 знаків, minor) не перекриваємо.
 *
 * Чого тут немає навмисно: обрізання задовгих голосів (це викинуло б ноти) і
 * вгадування розміру за нотами (розмір із друку надійніший за суму
 * розпізнаних тривалостей) — таке лишається людині (BarRepair.left).
 */

import { type Frac, frac, add, mul, cmp, ZERO, toNum, formatDur, formatPitch, keyAlter, keyTonic, measureLength, midiOf, parsePitch, STEP_SEMITONES } from "./music"
import { alignedDurations } from "./edit"
import { cloneDoc, eventDur, measureContexts } from "./score"
import type { NotaDoc, NotaEvent, NotaMeasure, NoteEvent, RestEvent, TupletEvent } from "./types"

// ── Довжина голосу ─────────────────────────────────────────────────────────────

/** Двійковий дріб (знаменник — степінь двійки): таку довжину пишуть звичайними тривалостями. */
function binary(f: Frac): boolean {
  return f.d > 0 && (f.d & (f.d - 1)) === 0
}

/** Скільки триває елемент голосу (тріоль — уся група). */
function itemLength(e: NotaEvent, len: Frac): Frac {
  if ("tup" in e) {
    const scale = frac(e.tup[1], e.tup[0])
    return e.e.reduce((n: Frac, x) => add(n, mul(eventDur(x, len), scale)), ZERO)
  }
  return eventDur(e, len)
}

function lengthOf(voice: NotaEvent[], len: Frac): Frac {
  return voice.reduce((n: Frac, e) => add(n, itemLength(e, len)), ZERO)
}

/** Тріоль без пари: її довжина не записується звичайними тривалостями (1/6, 1/12…). */
export function brokenTuplet(e: NotaEvent, len: Frac): e is TupletEvent {
  return "tup" in e && !binary(itemLength(e, len))
}

const PLAIN_REST_KEYS = new Set(["d", "r", "hide"])

/** Пауза без жодних позначок — заповнювач, який можна переписати. */
function plainRest(e: NotaEvent): e is RestEvent {
  return "r" in e && Object.keys(e).every((k) => PLAIN_REST_KEYS.has(k))
}

function rests(from: Frac, to: Frac, hide: boolean): RestEvent[] {
  return alignedDurations(from, to).map((d) => ({ d: formatDur(d), r: true, ...(hide ? { hide: true } : {}) }) as RestEvent)
}

/** Сусідні тріолі без пари з тим самим відношенням — половинки однієї групи. */
function mergeBroken(voice: NotaEvent[], len: Frac): NotaEvent[] {
  const out: NotaEvent[] = []
  for (const e of voice) {
    const prev = out[out.length - 1]
    if (prev && "tup" in prev && "tup" in e && prev.tup[0] === e.tup[0] && prev.tup[1] === e.tup[1] && brokenTuplet(prev, len) && brokenTuplet(e, len)) {
      out[out.length - 1] = { tup: prev.tup, e: [...prev.e, ...e.e] }
      continue
    }
    out.push(e)
  }
  return out
}

/** Тріолі без пари — звичайними тривалостями, як їх записано (ноти ті самі, зі словами й позначками). */
function unwrapBroken(voice: NotaEvent[], len: Frac): NotaEvent[] {
  return voice.flatMap((e) => (brokenTuplet(e, len) ? e.e : [e]))
}

export type VoiceFit = {
  voice: NotaEvent[]
  /** Що зроблено: "merge" — тріолі злито, "unwrap" — розгорнуто, "pad" — доповнено паузами, "trim" — зайві паузи в кінці прибрано. */
  how: ("merge" | "unwrap" | "pad" | "trim")[]
  /** Доповнено ВИДИМИМИ паузами (у розпізнаному там, мабуть, загублено ноту). */
  visiblePad?: boolean
}

/**
 * Привести голос такту до довжини len, не вигадуючи музики.
 * Паузи без позначок у кінці голосу — заповнювач (їх дописала попередня
 * доводка, часто з хибною довжиною): відкидаємо й пишемо наново. З нот
 * пробуємо по черзі: злити половинки тріолей, розгорнути тріолі без пари,
 * лишити як є — перше, що лягає в такт точно; інакше — перше, що коротше
 * за такт (доповнюємо паузами).
 * @returns null — голос і так у розмір; "long" — довший за такт навіть так
 * (обрізати означало б викинути ноти — лишаємо людині).
 */
export function fitVoice(voice: NotaEvent[], len: Frac, hidden: boolean): VoiceFit | "long" | null {
  if (cmp(lengthOf(voice, len), len) === 0) {
    // У розмір, але тріоль розбита на дві групи («T[E D] T[E]»): зливаємо — час той самий.
    const merged = mergeBroken(voice, len)
    const broken = (v: NotaEvent[]) => v.filter((e) => brokenTuplet(e, len)).length
    return broken(merged) < broken(voice) ? { voice: merged, how: ["merge"] } : null
  }
  if (voice.length === 1 && "r" in voice[0] && voice[0].d === "m") return null
  let k = voice.length
  while (k > 0 && plainRest(voice[k - 1])) k--
  const content = voice.slice(0, k)
  const tail = voice.slice(k)
  const hide = tail.length ? tail.every((e) => (e as RestEvent).hide) : hidden
  const variants: VoiceFit[] = []
  if (content.some((e) => brokenTuplet(e, len))) {
    const merged = mergeBroken(content, len)
    if (merged.length !== content.length) {
      variants.push({ voice: merged, how: ["merge"] })
      if (merged.some((e) => brokenTuplet(e, len))) variants.push({ voice: unwrapBroken(merged, len), how: ["merge", "unwrap"] })
    }
    variants.push({ voice: unwrapBroken(content, len), how: ["unwrap"] })
  }
  variants.push({ voice: content, how: tail.length ? ["trim"] : [] })
  for (const x of variants) if (cmp(lengthOf(x.voice, len), len) === 0) return x
  for (const x of variants) {
    const l = lengthOf(x.voice, len)
    if (binary(l) && cmp(l, len) < 0)
      return { voice: [...x.voice, ...rests(l, len, hide)], how: [...x.how.filter((h) => h !== "trim"), "pad"], visiblePad: !hide && x.voice.some((e) => !plainRest(e)) }
  }
  return "long"
}

// ── Розміри-уламки ────────────────────────────────────────────────────────────

/** Відрізок, у якому діє один розмір: довжина такту, скільки триває весь відрізок, напис. */
export type MeterSeg = { len: number; total: number; text: string }

const EPS = 1e-9

/**
 * Які розміри насправді — неповні такти, а не зміна розміру:
 * - кілька коротших тактів поспіль (разом не довші за два такти розміру
 *   п'єси), після яких розмір п'єси повертається чи п'єса закінчується:
 *   «4/4 … 3/4, 1/4, 4/4» — кінець куплету й затакт наступного в караоке;
 * - один крихітний такт (щонайменше вчетверо коротший за сусідів): «1/8»
 *   між фразами хоралу.
 * Розмір п'єси — перший; уламком він не буває. Справжні зміни розміру
 * (6/8 → 9/8, фрази хоралу 15/4, 5/2, 18/4) лишаються.
 */
export function meterFragments(segs: MeterSeg[]): boolean[] {
  const out = segs.map(() => false)
  const main = segs[0]
  let prev = main
  let i = 1
  while (i < segs.length) {
    let j = i
    let total = 0
    while (j < segs.length && segs[j].len < main.len - EPS && total + segs[j].total <= 2 * main.len + EPS) {
      total += segs[j].total
      j++
    }
    if (j > i && (j === segs.length || segs[j].text === main.text)) {
      for (let k = i; k < j; k++) out[k] = true
      i = j
      continue
    }
    const seg = segs[i]
    const next = segs[i + 1]
    if (seg.total <= seg.len + EPS && seg.len * 4 <= prev.len + EPS && (!next || seg.len * 4 <= next.len + EPS)) {
      out[i] = true
      i++
      continue
    }
    prev = seg
    i++
  }
  return out
}

/** Такти з розміром-уламком (у вже збережених нотах): номери тактів. */
function fragmentMeasures(doc: NotaDoc): { measures: number[]; returns: number[] } {
  const ctx = measureContexts(doc)
  const segs: (MeterSeg & { from: number; to: number })[] = []
  doc.measures.forEach((m, mi) => {
    const len = toNum(ctx[mi].length)
    if (mi === 0 || m.time) segs.push({ from: mi, to: mi + 1, len: toNum(measureLength(ctx[mi].time)), total: len, text: ctx[mi].timeText })
    else {
      const s = segs[segs.length - 1]
      s.to = mi + 1
      s.total += len
    }
  })
  const flags = meterFragments(segs)
  const measures: number[] = []
  const returns: number[] = []
  segs.forEach((s, k) => {
    if (!flags[k]) return
    for (let m = s.from; m < s.to; m++) measures.push(m)
    // Розмір, що повертається після уламків, — той самий, що й до них: напис зайвий.
    if (!flags[k + 1] && segs[k + 1]) {
      let prev = k - 1
      while (prev >= 0 && flags[prev]) prev--
      if (prev >= 0 && segs[prev].text === segs[k + 1].text) returns.push(segs[k + 1].from)
    }
  })
  return { measures, returns }
}

/**
 * Пауза на весь такт → паузи точної довжини: у неповному такті (затакті)
 * «на весь такт» рахується як повний такт розміру й роздуває його.
 */
function measureRestsTo(m: NotaMeasure, len: Frac) {
  for (const sm of m.s)
    sm.v = sm.v.map((v) => v.flatMap((e) => ("r" in e && e.d === "m" ? rests(ZERO, len, !!e.hide) : [e])))
}

/** Неповний такт замість розміру: такт стає «затактом» (довжина — за нотами). */
function makeShort(m: NotaMeasure, len: Frac) {
  delete m.time
  m.pickup = true
  measureRestsTo(m, len)
}

/**
 * Затакт, роздутий до повного такту. Довжина затакту — найдовший голос, а
 * пауза «на весь такт» в іншому нотоносці (акомпанемент мовчить) рахувалась
 * як повний такт: затакт ставав повним, а голоси з нотами доводка доповнювала
 * паузами — на початку п'єси з'являлась тиша, якої немає (231 твір із MIDI).
 * Повертаємо затакту довжину нот: прибираємо лише паузи-заповнювачі в кінці.
 * @returns нова довжина затакту або null, якщо це не той випадок.
 */
function shrinkPickup(doc: NotaDoc): Frac | null {
  const m0 = doc.measures[0]
  if (!m0?.pickup || doc.measures.length < 2) return null
  const ctx = measureContexts(doc)
  const full = measureLength(ctx[0].time)
  if (cmp(ctx[0].length, full) !== 0) return null
  const isWhole = (v: NotaEvent[]) => v.length === 1 && "r" in v[0] && v[0].d === "m"
  if (!m0.s.some((sm) => sm.v.some(isWhole))) return null
  let content: Frac = ZERO
  for (const sm of m0.s)
    for (const v of sm.v) {
      if (isWhole(v)) continue
      let k = v.length
      while (k > 0 && plainRest(v[k - 1])) k--
      const l = lengthOf(v.slice(0, k), full)
      if (cmp(l, content) > 0) content = l
    }
  if (cmp(content, ZERO) <= 0 || cmp(content, full) >= 0 || !binary(content)) return null
  for (const sm of m0.s)
    sm.v = sm.v.map((v, vi) => {
      if (isWhole(v)) return rests(ZERO, content, !!(v[0] as RestEvent).hide || vi > 0)
      let k = v.length
      while (k > 0 && plainRest(v[k - 1])) k--
      const kept = v.slice(0, k)
      const tail = v.slice(k)
      const l = lengthOf(kept, full)
      const hide = tail.length ? tail.every((e) => (e as RestEvent).hide) : vi > 0
      return [...kept, ...(cmp(l, content) < 0 ? rests(l, content, hide) : [])]
    })
  return content
}

// ── Тональність за нотами ────────────────────────────────────────────────────

function scalePcs(key: number): number[] {
  const out: number[] = []
  for (let step = 0; step < 7; step++) out.push((((STEP_SEMITONES[step] + keyAlter(key, step)) % 12) + 12) % 12)
  return out
}

/**
 * Знаки при ключі за нотами (weights[pc] — скільки звучить кожен клас висоти):
 * гама, у яку лягає найбільше звучання; за рівних — з меншою кількістю знаків.
 * Беремо лише помітно кращу за до мажор (на 3 % звучання), інакше 0.
 */
export function guessKey(weights: number[]): number {
  const total = weights.reduce((a, b) => a + b, 0)
  if (!total) return 0
  const cover = (k: number) => scalePcs(k).reduce((n, pc) => n + weights[pc], 0) / total
  const base = cover(0)
  let best = 0
  let bestCover = base
  for (let k = -6; k <= 6; k++) {
    if (!k) continue
    const c = cover(k)
    if (c > bestCover + EPS || (Math.abs(c - bestCover) <= EPS && Math.abs(k) < Math.abs(best))) {
      best = k
      bestCover = c
    }
  }
  return bestCover - base >= 0.03 ? best : 0
}

/** Мінор, якщо найнижча остання нота — тоніка паралельного мінору. */
export function guessMode(key: number, lastBass: number | undefined): "major" | "minor" {
  if (lastBass === undefined) return "major"
  const t = keyTonic(key, "minor")
  return ((((STEP_SEMITONES[t.step] + t.alter) % 12) + 12) % 12) === lastBass % 12 ? "minor" : "major"
}

/**
 * MIDI-нота → висота з написанням за тональністю. Ноти гами — зі знаками
 * при ключі. Поза гамою — за тим, куди така нота йде (підраховано на MIDI
 * корпусу: наступна нота того ж голосу на півтон вище чи нижче): підвищені
 * I, II, IV, V ступені (від тоніки мажору цих знаків) ідуть угору — дієзом
 * (вступні тони: F# у соль мінорі, C# у фа мажорі — вступний до ре мінору,
 * B у до мінорі), знижений VII іде вниз — бемолем (Bb у до мажорі). Подвійних
 * знаків не пишемо, а «E#», «B#», «Cb», «Fb» — лише для вступних тонів
 * мінору (E# у фа-дієз мінорі), інакше — біла клавіша (F).
 */
export function spellKey(midi: number, key: number, mode: "major" | "minor" = "major"): string {
  const pc = ((midi % 12) + 12) % 12
  const at = (step: number, alter: number) => formatPitch({ step, alter, octave: Math.floor((midi - STEP_SEMITONES[step] - alter) / 12) - 1 })
  const scale = (step: number) => (((STEP_SEMITONES[step] + keyAlter(key, step)) % 12) + 12) % 12
  // Нота гами з ключовими знаками.
  for (let step = 0; step < 7; step++) if (scale(step) === pc) return at(step, keyAlter(key, step))
  // Поза гамою: сусіди півтоном нижче й вище — ноти гами (хроматична нота стоїть у цілому тоні).
  const below = [0, 1, 2, 3, 4, 5, 6].find((step) => scale(step) === (pc + 11) % 12)
  const above = [0, 1, 2, 3, 4, 5, 6].find((step) => scale(step) === (pc + 1) % 12)
  const sharp = below === undefined ? null : { step: below, alter: keyAlter(key, below) + 1 }
  const flat = above === undefined ? null : { step: above, alter: keyAlter(key, above) - 1 }
  const tonic = (((key * 7) % 12) + 12) % 12
  const degree = (pc - tonic + 12) % 12
  const leading = mode === "minor" && (degree === 8 || degree === 3)
  const up = degree !== 10
  const pick = [up ? sharp : flat, up ? flat : sharp].filter((x): x is { step: number; alter: number } => !!x && Math.abs(x.alter) < 2)
  const natural = STEP_SEMITONES.indexOf(pc)
  const first = pick[0]
  if (!first) {
    // Лише подвійні знаки (у тональностях на 6–7 знаків): біла клавіша, чорна — за знаками.
    if (natural >= 0) return at(natural, 0)
    return key < 0 ? at(STEP_SEMITONES.indexOf(pc + 1), -1) : at(STEP_SEMITONES.indexOf(pc - 1), 1)
  }
  // «E#», «B#», «Cb», «Fb» — лише вступний тон мінору; інакше біла клавіша.
  if (natural >= 0 && first.alter !== 0 && !leading) return at(natural, 0)
  return at(first.step, first.alter)
}

/** Усі ноти партитури (з тріолями) — для обходу висот. */
function forEachNote(doc: NotaDoc, fn: (n: NoteEvent, staff: number) => void) {
  const walk = (list: NotaEvent[], s: number) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e, s)
      else if ("n" in e) fn(e, s)
    }
  }
  for (const m of doc.measures) m.s.forEach((sm, s) => sm.v.forEach((v) => walk(v, s)))
}

// ── Збережені ноти ───────────────────────────────────────────────────────────

export type BarRepairOptions = {
  /**
   * Звідки ноти (nota_scores.source). Тональність і тиша між куплетами — лише
   * для "midi": в інших джерелах розмір і знаки при ключі взято з надрукованого.
   * Для розпізнаного (omr чи невідомого джерела) голос, коротший за розмір,
   * видимими паузами не доповнюємо: там, мабуть, загублено ноту — людині.
   */
  source?: string
  /**
   * Файл — караоке (.kar). Розміри-уламки на межах куплетів («3/4, 1/4» посеред
   * 4/4) пише лише караоке; у MIDI з нотних програм (nb-*.mid) зміни розміру
   * справжні (3/4 серед 12/8, розділ 6/8 у 9/8) — їх не чіпаємо.
   */
  karaoke?: boolean
}

export type BarRepair = {
  doc: NotaDoc
  /** Що змінено — для журналу твору. */
  changes: string[]
  /** Що лишилось людині (автоматично не виправити, не вигадавши чи не викинувши ноти). */
  left: string[]
}

/** Розмір, якого не буває в піснях і хоралах: 19/16, 11/8… — прикмета хибного розпізнавання. */
export function unlikelyTime(text: string): boolean {
  const m = /^(\d+)\/(\d+)$/.exec(text)
  if (!m) return false
  const beats = Number(m[1])
  const unit = Number(m[2])
  if (![1, 2, 4, 8, 16].includes(unit)) return true
  if (unit === 16) return ![3, 6, 9, 12].includes(beats)
  return beats > 18 || [11, 13, 17].includes(beats)
}

/**
 * Виправити такти вже збереженої партитури (чиста функція: вхід не
 * змінюється). Лише те, що певне: ноти не додаються й не викидаються,
 * висоти не міняються (крім написання дієз/бемоль у MIDI без тональності).
 */
export function repairBars(input: NotaDoc, opts: BarRepairOptions = {}): BarRepair {
  const doc = cloneDoc(input)
  const changes: string[] = []
  const left: string[] = []
  if (!doc.measures.length) return { doc, changes, left }

  // 0. Затакт, роздутий паузою «на весь такт», — назад до довжини нот.
  const pickup = shrinkPickup(doc)
  if (pickup) changes.push(`затакт знову неповний (${pickup.n}/${pickup.d}): прибрано тишу, дописану до повного такту`)

  // 1. Розміри-уламки → неповні такти без напису розміру. Лише з караоке: у
  // надрукованих нотах, ABC і MIDI з нотних програм зміну розміру написала людина.
  const frag = opts.source === "midi" && opts.karaoke ? fragmentMeasures(doc) : { measures: [], returns: [] }
  if (frag.measures.length) {
    const ctx = measureContexts(doc)
    const texts = new Set(frag.measures.filter((m) => doc.measures[m].time).map((m) => doc.measures[m].time!))
    for (const m of frag.measures) makeShort(doc.measures[m], ctx[m].length)
    for (const m of frag.returns) delete doc.measures[m].time
    changes.push(`розміри-уламки (${[...texts].join(", ")}) → неповні такти без напису розміру: ${frag.measures.length}`)
  }

  // 1б. Тиша-вставка між куплетами (MIDI): неповний такт, де всі нотоносці —
  // «пауза на весь такт». У файлі це коротка пауза між куплетами, а переведення
  // роздувало її до цілого такту розміру. Точної довжини вже не видно (її дасть
  // лише повторне переведення з MIDI), тож лишаємо паузу в чверть: такою вона
  // найчастіше є в самих файлах (у MIDI сайту — у будь-якому розмірі, і в 6/8
  // теж; рідше 3/16 чи 1/8).
  if (opts.source === "midi") {
    const onlyWholeRest = (m: NotaMeasure) =>
      Object.keys(m).every((k) => k === "s" || k === "pickup") &&
      m.s.every((sm) => Object.keys(sm).every((k) => k === "v") && sm.v.length === 1 && sm.v[0].length === 1 && plainRest(sm.v[0][0]) && sm.v[0][0].d === "m")
    let shortened = 0
    doc.measures.forEach((m, mi) => {
      if (mi === 0 || mi === doc.measures.length - 1 || !m.pickup || !onlyWholeRest(m)) return
      const pause = frac(1, 4)
      for (const sm of m.s) sm.v = [rests(ZERO, pause, !!(sm.v[0][0] as RestEvent).hide)]
      shortened++
    })
    if (shortened) changes.push(`тихі такти-вставки між куплетами (цілий такт тиші) → коротка пауза: ${shortened}`)
  }

  // 2. Голоси не в розмір.
  const cautious = opts.source !== "midi" && opts.source !== "abc" && opts.source !== "musicxml"
  const ctx = measureContexts(doc)
  let merged = 0
  let unwrapped = 0
  let padded = 0
  let trimmed = 0
  let dropped = 0
  const touched = new Set<number>()
  doc.measures.forEach((m, mi) => {
    if (m.pickup) return // неповний такт: його довжина — за найдовшим голосом
    const len = ctx[mi].length
    const fits = m.s.map((sm) => sm.v.map((v, vi) => fitVoice(v, len, vi > 0)))
    // Розпізнане: голос із нотами коротший за такт — мабуть, загублено ноту. Видима
    // пауза вдавала б, що так і написано, — такт (усі голоси) лишаємо людині.
    if (cautious) {
      const short = fits.flatMap((list, s) => list.map((fit, vi) => (fit && fit !== "long" && fit.visiblePad ? `нотоносець ${s + 1}, голос ${vi + 1}` : null))).filter(Boolean)
      if (short.length) {
        left.push(`такт ${ctx[mi].number}: коротший за розмір ${ctx[mi].timeText} (${short.join("; ")}) — схоже, загублено ноту`)
        return
      }
    }
    m.s.forEach((sm, s) => {
      const voices: NotaEvent[][] = []
      sm.v.forEach((v, vi) => {
        const fit = fits[s][vi]
        if (fit === null) {
          voices.push(v)
          return
        }
        if (fit === "long") {
          left.push(`такт ${ctx[mi].number}, нотоносець ${s + 1}, голос ${vi + 1}: довший за розмір ${ctx[mi].timeText}`)
          voices.push(v)
          return
        }
        touched.add(ctx[mi].number)
        if (fit.how.includes("merge")) merged++
        if (fit.how.includes("unwrap")) unwrapped++
        if (fit.how.includes("pad")) padded++
        if (fit.how.includes("trim")) trimmed++
        // Невидимий голос без жодної ноти — зайвий.
        if (vi > 0 && fit.voice.every((e) => "r" in e && e.hide)) {
          dropped++
          return
        }
        voices.push(fit.voice.every(plainRest) ? [{ d: "m", r: true }] : fit.voice)
      })
      sm.v = voices.length ? voices : [[{ d: "m", r: true }]]
    })
  })
  const where = touched.size ? ` (такти ${[...touched].slice(0, 8).join(", ")}${touched.size > 8 ? "…" : ""})` : ""
  if (merged) changes.push(`половинки тріолей злито: ${merged}${where}`)
  if (unwrapped) changes.push(`тріолі без пари записано звичайними тривалостями: ${unwrapped}${where}`)
  if (padded) changes.push(`голосів доповнено паузами до розміру: ${padded}${where}`)
  if (trimmed) changes.push(`зайві паузи в кінці такту прибрано: ${trimmed}${where}`)
  if (dropped) changes.push(`порожніх невидимих голосів прибрано: ${dropped}`)

  // 3. Розмір, якого не буває, — вигадка розпізнавання; виправити може лише людина.
  const first = ctx[0]?.timeText
  if (first && unlikelyTime(first)) left.push(`розмір ${first} — схоже, вигаданий розпізнаванням; перевірити за оригіналом`)

  // 4. MIDI без тональності: ноти в до мажорі дієзами — вгадуємо знаки й пишемо як слід.
  // Явний лад у файлі (ля мінор: 0 знаків, minor) — це записана тональність, не її брак.
  if (opts.source === "midi" && (doc.measures[0].key ?? 0) === 0 && doc.measures[0].mode !== "minor" && !doc.measures.slice(1).some((m) => m.key !== undefined || m.mode !== undefined)) {
    const weights = new Array(12).fill(0)
    const kit = new Set<number>()
    let st = 0
    doc.parts.forEach((p) => p.staves.forEach(() => (p.kit ? kit.add(st++) : st++)))
    forEachNote(doc, (n, s) => {
      if (kit.has(s) || n.grace) return
      const d = toNum(eventDur(n as NoteEvent, frac(1)))
      for (const t of n.n) {
        const p = parsePitch(t)
        if (p) weights[((midiOf(p) % 12) + 12) % 12] += d
      }
    })
    // Найнижча нота останнього акорду нижнього нотоносця — для ладу.
    let lastBass: number | undefined
    const bottom = Math.max(0, ...[...Array(st).keys()].filter((s) => !kit.has(s)))
    for (let mi = doc.measures.length - 1; mi >= 0 && lastBass === undefined; mi--) {
      const voice = doc.measures[mi].s[bottom]?.v[0] ?? []
      for (let i = voice.length - 1; i >= 0 && lastBass === undefined; i--) {
        const e = voice[i]
        const ps = "n" in e ? e.n.map((t) => parsePitch(t)).filter((p) => p !== null) : []
        if (ps.length) lastBass = Math.min(...ps.map((p) => midiOf(p)))
      }
    }
    const key = guessKey(weights)
    if (key !== 0) {
      const mode = guessMode(key, lastBass)
      let respelled = 0
      forEachNote(doc, (n, s) => {
        if (kit.has(s)) return
        n.n = n.n.map((t) => {
          const p = parsePitch(t)
          if (!p) return t
          const spelled = parsePitch(spellKey(midiOf(p), key, mode))!
          const out = formatPitch({ ...spelled, tie: p.tie, force: p.force })
          if (out !== t) respelled++
          return out
        })
      })
      doc.measures[0].key = key
      doc.measures[0].mode = mode
      changes.push(`тональність за нотами: ${key > 0 ? `${key}♯` : `${-key}♭`} замість до мажору (у файлі MIDI її не було чи стояло 0 знаків); нот переписано: ${respelled}`)
    }
  }

  return { doc, changes, left }
}

/** Скільки голосів у тактах не в розмір (затакти й неповні такти не рахуються). */
export function badVoices(doc: NotaDoc): number {
  const ctx = measureContexts(doc)
  let n = 0
  doc.measures.forEach((m, mi) => {
    if (m.pickup) return
    for (const sm of m.s)
      for (const v of sm.v) {
        if (!v.length || (v.length === 1 && "r" in v[0] && v[0].d === "m")) continue
        if (cmp(lengthOf(v, ctx[mi].length), ctx[mi].length) !== 0) n++
      }
  })
  return n
}

