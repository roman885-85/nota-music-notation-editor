/**
 * Перенести слова з одних нот на інші.
 *
 * Навіщо: у розділі «Ноти» в багатьох творів є і MIDI, і PDF. З MIDI виходять
 * точні ноти, але слів у звичайному .mid немає зовсім — і на сайті людина
 * бачила голі ноти, хоч у PDF слова надруковані. Тому беремо ноти з MIDI, а
 * слова — з розпізнаного PDF того самого твору.
 *
 * Як зіставляємо: обидва набори — той самий твір, тож ідемо по мелодії й
 * вирівнюємо ПОСЛІДОВНОСТІ ВИСОТ (як порівнюють тексти). Розпізнавання
 * помиляється в окремих нотах, MIDI буває з повторами й затактом — тому не
 * «нота до ноти», а вирівнювання з пропусками: склад лягає на ту ноту, яка
 * справді відповідає нотi з PDF.
 *
 * Правило одне: краще голі ноти, ніж слова не під тими нотами. Тому перевірок
 * багато, і кожна виросла з помилки, знайденої на творах з MIDI і PDF (PDF
 * розпізнано тим самим Audiveris, результат звірено з картинкою сторінки):
 *
 * Де ставити склад
 * - склад — лише на надійну пару нот (steady): сусіди теж збігаються висотою
 *   й зсувом у часі. Де розпізнавання загубило ноти, «схожі» ноти знаходились
 *   за кілька тактів — і склади розсипались по чужих нотах;
 * - слово переноситься цілим або ніяк. «Ціле» рахується за ВСІМА складами
 *   скану, а не лише за тими, що потрапили в лінію мелодії: склад на ноті під
 *   лігою, на форшлагу чи в іншому голосі в той самий момент раніше просто
 *   губився, і під нотами лишались уривки «си-тель» (від «Спа-си-тель»),
 *   «пол-нил», «что-» без продовження;
 * - нота, до якої в скані тягнеться ліга, але під нею свій склад, — окрема нота
 *   (розпізнавання прочитало лігою дугу чи нічого): якщо в MIDI там справді
 *   дві ноти, склад на місці; якщо одна довга — слово не переносимо, а
 *   кілька таких місць означають, що рядок слів у скані чіпнувся не до своїх
 *   нот (див. перевірки будови);
 * - усі склади однієї лінії кладуться в ОДИН голос нотоносця MIDI (mei.ts
 *   веде дефіси окремо в кожному голосі: слово, розкладене по двох голосах,
 *   на сторінці давало ряди «- - -» через такти й накладені склади). Шукаємо
 *   мелодію в усіх голосах (і в усіх разом), а класти — в той голос, де є
 *   нота рівно в цей момент; де немає — слово не переносимо.
 *
 * Будова тексту (інакше твір лишається без слів зовсім)
 * - у рядку слів ремарка («Припев:», «Хор:») чи номер куплета посеред рядка
 *   («З.Бьет» — «3.» прочитано як «З.») — розпізнавання змішало рядки тексту;
 * - кирилиця, де дефісів майже немає (менше 20 % складів; у набраних і в
 *   розпізнаних куплетах їх щонайменше чверть), — склади кількох куплетів
 *   злиплись в один рядок без дефісів: кожен склад тоді «ціле слово» і
 *   проходить будь-яку перевірку слів;
 * - дві й більше нот, де склад скану потрапляє на витриману ноту MIDI, —
 *   рядок слів однієї системи чіпнувся до нот сусідньої (так було з 2503);
 * - посеред перенесеного рядка загубилося б заперечення («не», «ни», «Нс») —
 *   зміст перевернувся б («и не вмещается» → «И вмещается»);
 * - перенеслося б замало розпізнаного тексту (coverage) — текст із дірками;
 * - немає доказу, що PDF — той самий твір (див. transferLyrics, opts).
 *
 * Рядки, які не переносимо (решта твору — так)
 * - маленька друга лінія слів на іншому нотоносці (менше половини головної) —
 *   це не партія, а текст віршем з-під нот, прочитаний як склади («Христос,»
 *   на альті в 2195);
 * - другий рядок там, де рядків менше, ніж куплетів (приспів: другим рядком —
 *   текст іншої партії), і рядок, склади якого стоять не на нотах першого
 *   куплету (див. offRhythmVerses);
 * - уривки біля діри в тексті скану: слово, склади якого розділяє діра, і
 *   односкладовий «хвіст» з малої після діри («де,» від «преж-де»).
 *
 * Текст (сміттєве слово не переносимо, а коли сміття забагато — нічого)
 * - латиниця серед кирилиці, склад без голосної, склад із самих знаків;
 *   склад цілком із латинських двійників кирилиці («He», «TaK») — це кирилиця;
 * - українські літери в російському тексті й навпаки («Е-ґо», «Мо-жєшь»);
 *   «ьі» в російському тексті — це «ы»;
 * - однобуквені слова — лише справжні («в», «и», «й»…, а не «Ы»);
 * - регістр: велика посеред слова («кіМ-на-ти») і суцільні великі на початку
 *   слів посеред рядка («Что Скрыть От глаз») — розпізнавання плутає розмір
 *   однакових за формою літер. Святі імена й «Ты/Он» не чіпаємо;
 * - тире після слова («час,-») — не дефіс, прибираємо.
 *
 * Що лишається за розпізнаванням і тут не лікується: літери, прочитані не
 * тими («епа-са-ет» замість «спа-са-ет»), злиплі слова («вра-дос-ти») і
 * загублені посеред слова склади, коли діри в нотах не видно.
 *
 * Самі ноти й ритм не змінюються ніколи: копіюються лише склади (поле l).
 */

import { measureContexts, flattenVoice, type MeasureContext } from "./score"
import { parsePitch, toNum } from "./music"
import { playOrder } from "./midi"
import { isNote, type NotaDoc, type NotaEvent, type NoteEvent } from "./types"

/**
 * Нота лінії: висота верхньої ноти, такт, початок і тривалість (разом із лігами) — у цілих нотах.
 * held — у скані до неї тягнеться ліга з попередньої ноти, але під нею свій склад.
 */
type Spot = { note: NoteEvent; midi: number; m: number; t: number; d: number; staff: number; voice: number; held?: boolean }

/** Момент у нотах призначення: ноти, що в ньому починаються (верхня нота кожного голосу). */
type Slot = { t: number; spots: Spot[] }

/** Куди можна класти слова: голос нотоносця (voice -1 — усі голоси нотоносця разом). */
type Line = { staff: number; voice: number; slots: Slot[] }

/** Ключ моменту часу (цілі ноти → цілі числа, щоб не порівнювати дроби). */
const at = (t: number) => Math.round(t * 3840)

/** Півтони від до-першої октави — для порівняння висот двох записів. */
function semis(pitch: string): number | null {
  const p = parsePitch(pitch.replace("~", ""))
  if (!p) return null
  const STEP = [0, 2, 4, 5, 7, 9, 11]
  return (p.octave + 1) * 12 + STEP[p.step] + p.alter
}

/** Чи тягнеться верхня нота лігою в наступну («G4~»). */
function tiedOn(note: NoteEvent): boolean {
  return note.n[note.n.length - 1]?.endsWith("~") ?? false
}

const isSyllable = (x: string | null | undefined): x is string => !!x && x !== "_" && !!x.trim()

const hasSyllable = (note: NoteEvent) => !!note.l?.some(isSyllable)

/**
 * Склад — частина слова, якщо закінчується дефісом. Дефіс після розділового
 * знака («вал.-», «ла,-») — це тире між словами, яке розпізнавання приліпило до складу.
 */
const continues = (x: string) => /[-–]\s*$/.test(x) && !/[.,!?;:…]\s*[-–]\s*$/.test(x)

/**
 * Один голос одного нотоносця в порядку звучання: верхня нота акорду (під
 * нею пишуться слова). Нота, до якої тягнеться ліга з попередньої, — не нова
 * нота (складу не отримує), а продовження попередньої; форшлаги пропускаємо.
 * splitHeld (для скану): продовження ліги зі своїм складом — окрема нота.
 */
function voiceLine(doc: NotaDoc, ctx: MeasureContext[], staff: number, voice: number, splitHeld = false): Spot[] {
  const out: Spot[] = []
  let open: Spot | null = null
  doc.measures.forEach((m, mi) => {
    const events = m.s[staff]?.v?.[voice]
    if (!events) {
      open = null
      return
    }
    const start = toNum(ctx[mi].start)
    for (const f of flattenVoice(events, ctx[mi].length, { m: mi, s: staff, v: voice })) {
      const ev = f.ev as NotaEvent
      if (!isNote(ev)) {
        open = null
        continue
      }
      if (ev.grace) continue
      const midi = semis(ev.n[ev.n.length - 1])
      if (midi == null) {
        open = null
        continue
      }
      const d = toNum(f.dur)
      const continued = !!open && open.midi === midi
      if (continued && !(splitHeld && hasSyllable(ev))) {
        open!.d += d
        if (!tiedOn(ev)) open = null
        continue
      }
      const spot: Spot = { note: ev, midi, m: mi, t: start + toNum(f.onset), d, staff, voice, ...(continued ? { held: true } : {}) }
      out.push(spot)
      open = tiedOn(ev) ? spot : null
    }
  })
  return out
}

function staffCount(doc: NotaDoc): number {
  return Math.max(0, ...doc.measures.map((m) => m.s.length))
}

function voiceCount(doc: NotaDoc, staff: number): number {
  return Math.max(0, ...doc.measures.map((m) => m.s[staff]?.v.length ?? 0))
}

/**
 * Ноти призначення: лінії для вирівнювання (кожен голос кожного нотоносця, а
 * де голосів кілька — ще й усі разом) і «господарі» складів — ноти кожного
 * голосу за моментом початку. Ударні пропускаємо: там висота — місце
 * інструмента, не мелодія.
 */
type Target = { lines: Line[]; hosts: Map<string, Map<number, Spot>> }

const hostKey = (staff: number, voice: number) => `${staff}:${voice}`

function targetOf(doc: NotaDoc): Target {
  const ctx = measureContexts(doc)
  const lines: Line[] = []
  const hosts = new Map<string, Map<number, Spot>>()
  const kit = doc.parts.flatMap((p) => p.staves.map(() => !!p.kit))
  for (let s = 0; s < staffCount(doc); s++) {
    if (kit[s]) continue
    const voices: Spot[][] = []
    for (let v = 0; v < voiceCount(doc, s); v++) {
      const spots = voiceLine(doc, ctx, s, v)
      if (!spots.length) continue
      voices.push(spots)
      hosts.set(hostKey(s, v), new Map(spots.map((sp) => [at(sp.t), sp])))
      lines.push({ staff: s, voice: v, slots: spots.map((sp) => ({ t: sp.t, spots: [sp] })) })
    }
    if (voices.length > 1) {
      const byTime = new Map<number, Slot>()
      for (const sp of voices.flat()) {
        const slot = byTime.get(at(sp.t)) ?? { t: sp.t, spots: [] }
        slot.spots.push(sp)
        byTime.set(at(sp.t), slot)
      }
      lines.push({ staff: s, voice: -1, slots: [...byTime.values()].sort((a, b) => a.t - b.t) })
    }
  }
  return { lines, hosts }
}

const syllablesOf = (sp: Spot) => (sp.note.l ?? []).filter(isSyllable).length

/**
 * Склад скану: момент, голос, нота, куплет, текст; idx — номер ноти в лінії
 * мелодії (spots) або -1, якщо склад стоїть на ноті, якої в лінії немає
 * (форшлаг, інший голос у той самий момент).
 */
type SylRef = { t: number; voice: number; note: NoteEvent; v: number; text: string; idx: number; sys: number }

/**
 * Лінія слів скану — один нотоносець: spots — мелодія (усі голоси за часом: у
 * кожен момент нота зі складом, верхнього голосу, якщо обидва), words — ВСІ
 * склади нотоносця по куплетах за часом (з них складаються слова).
 */
type SourceLine = { staff: number; spots: Spot[]; syllables: number; clash: Set<NoteEvent>; syls: SylRef[][] }

/** Усі склади одного нотоносця по тактах: такт → [момент від початку такту, голос, нота, куплет, текст]. */
type RawSyl = { dt: number; voice: number; note: NoteEvent; v: number; text: string }

function staffSyllables(doc: NotaDoc, ctx: MeasureContext[], staff: number): RawSyl[][] {
  return doc.measures.map((m, mi) => {
    const out: RawSyl[] = []
    m.s[staff]?.v.forEach((events, voice) => {
      for (const f of flattenVoice(events, ctx[mi].length, { m: mi, s: staff, v: voice })) {
        if (!isNote(f.ev as NotaEvent)) continue
        const note = f.ev as NoteEvent
        ;(note.l ?? []).forEach((x, v) => {
          if (isSyllable(x)) out.push({ dt: toNum(f.onset), voice, note, v, text: x })
        })
      }
    })
    return out.sort((a, b) => a.dt - b.dt || a.voice - b.voice)
  })
}

/**
 * Рядки слів, що не є куплетами. Розпізнавання нумерує рядки слів у кожній
 * системі згори вниз, і другим «куплетом» стає будь-який другий рядок — а це
 * буває текст іншої партії (у хорі: «Мы и-дём в не-бес-ный дом», «Друже мій,
 * о, прийди» баса під мелодією сопрано), на інших нотах. Його склади на
 * мелодії стоять не на своїх місцях. Ознаки (і тоді склади цих рядків, а з
 * ними й їхні слова, не переносимо):
 * - у системі рядків менше, ніж куплетів у творі (приспів, де другий рядок —
 *   інша партія), але більше одного;
 * - склади рядка там, де звучить перший куплет цієї системи, здебільшого не
 *   на його нотах: куплети одного наспіву лягають на ті самі ноти (різниця —
 *   окремі розспіви). Куплет, що триває, коли перший уже скінчився (приспів
 *   другим рядком), — не вада: його склади поза відрізком першого.
 */
function offRhythmVerses(raw: RawSyl[][], system: number[], ctx: MeasureContext[]): Set<RawSyl> {
  const bySystem = new Map<number, { t: number; r: RawSyl }[]>()
  raw.forEach((list, mi) => {
    for (const r of list) bySystem.set(system[mi], [...(bySystem.get(system[mi]) ?? []), { t: toNum(ctx[mi].start) + r.dt, r }])
  })
  const out = new Set<RawSyl>()
  // Скільки куплетів у творі: найбільше рядків (з трьох і більше складів) в одній системі.
  const rowsOf = (list: { r: RawSyl }[], min: number) => {
    const n = new Map<number, number>()
    for (const x of list) n.set(x.r.v, (n.get(x.r.v) ?? 0) + 1)
    return [...n].filter(([, k]) => k >= min).map(([v]) => v)
  }
  const verses = Math.max(0, ...[...bySystem.values()].map((list) => rowsOf(list, 3).length))
  for (const list of bySystem.values()) {
    const rows = rowsOf(list, 1)
    if (rows.length >= 2 && rows.length < verses) for (const x of list) if (x.r.v > 0) out.add(x.r)
  }
  for (const list of bySystem.values()) {
    const first = list.filter((x) => x.r.v === 0)
    if (!first.length) continue
    const times = new Set(first.map((x) => at(x.t)))
    const lo = Math.min(...first.map((x) => x.t))
    const hi = Math.max(...first.map((x) => x.t))
    const verses = new Set(list.map((x) => x.r.v))
    for (const v of verses) {
      if (v === 0) continue
      const inside = list.filter((x) => x.r.v === v && x.t >= lo - 1e-9 && x.t <= hi + 1e-9)
      const hit = inside.filter((x) => times.has(at(x.t))).length
      if (inside.length >= 3 && hit < inside.length * 0.5) for (const x of list.filter((y) => y.r.v === v)) out.add(x.r)
    }
  }
  return out
}

/**
 * Лінії слів скану, по одній на нотоносець, від тієї, де складів найбільше.
 * order — порядок тактів: як написано або «як грається» (з повторами й вольтами).
 */
function sourceLines(doc: NotaDoc, verses: number, order: number[] | null): SourceLine[] {
  const ctx = measureContexts(doc)
  const out: SourceLine[] = []
  const measures = order ?? doc.measures.map((_, i) => i)
  for (let s = 0; s < staffCount(doc); s++) {
    const byTime = new Map<number, Spot>()
    const clash = new Set<NoteEvent>()
    for (let v = 0; v < voiceCount(doc, s); v++)
      for (const sp of voiceLine(doc, ctx, s, v, true)) {
        const was = byTime.get(at(sp.t))
        if (!was || (!syllablesOf(was) && syllablesOf(sp))) byTime.set(at(sp.t), sp)
        // Склади в обох голосах в один момент («Бо-» і «га,» разом) — розпізнавання
        // сплутало, котрий де; такі слова не переносимо.
        else if (syllablesOf(was) && syllablesOf(sp)) clash.add(was.note)
      }
    const folded = [...byTime.values()].sort((a, b) => a.t - b.t)
    const raw = staffSyllables(doc, ctx, s)
    if (!raw.some((list) => list.length)) continue
    // Розгортаємо такти в потрібному порядку: і ноти мелодії, і склади — кожен прохід окремо.
    const byMeasure = new Map<number, Spot[]>()
    for (const sp of folded) byMeasure.set(sp.m, [...(byMeasure.get(sp.m) ?? []), sp])
    // Система (рядок нот на сторінці) кожного такту: розпізнавання нумерує рядки слів у кожній системі окремо.
    const system: number[] = []
    doc.measures.forEach((m, mi) => system.push(mi ? system[mi - 1] + (doc.measures[mi - 1].brk ? 1 : 0) : 0))
    const offRhythm = offRhythmVerses(raw, system, ctx)
    const spots: Spot[] = []
    const syls: SylRef[][] = Array.from({ length: verses }, () => [])
    let t = 0
    for (const mi of measures) {
      const start = toNum(ctx[mi].start)
      const index = new Map<NoteEvent, number>()
      for (const sp of byMeasure.get(mi) ?? []) {
        index.set(sp.note, spots.length)
        spots.push({ ...sp, t: t + sp.t - start })
      }
      for (const r of raw[mi]) {
        // Склад не на тих нотах, що перший куплет у цій системі, — його слово не переносимо (idx -1).
        const idx = offRhythm.has(r) ? -1 : (index.get(r.note) ?? -1)
        syls[r.v]?.push({ t: t + r.dt, voice: r.voice, note: r.note, v: r.v, text: r.text, idx, sys: system[mi] })
      }
      t += toNum(ctx[mi].length)
    }
    const syllables = syls.reduce((n, list) => n + list.length, 0)
    out.push({ staff: s, spots, syllables, clash, syls })
  }
  return out.sort((a, b) => b.syllables - a.syllables)
}

/** Висоти збігаються з точністю до октави (MIDI буває записаний октавою нижче — тенор у скрипковому ключі). */
function sameClass(a: Spot, b: Spot): boolean {
  return (((a.midi - b.midi) % 12) + 12) % 12 === 0
}

/**
 * Ціна пари нот: збіг висоти +2, збіг класу висоти (октавою вище чи нижче) +1,
 * інша висота −1; однакова тривалість — ще +0,5 (з одного набору нот ритм
 * здебільшого збігається, і це відрізняє справжню пару від випадкової).
 */
function pairScore(a: Spot, b: Spot): number {
  const pitch = a.midi === b.midi ? 2 : sameClass(a, b) ? 1 : -1
  return pitch + (Math.abs(a.d - b.d) < 1e-9 ? 0.5 : 0)
}

/** Нота моменту, що найкраще відповідає ноті джерела. */
function pick(a: Spot, slot: Slot): Spot {
  let best = slot.spots[0]
  for (const b of slot.spots) if (pairScore(a, b) > pairScore(a, best)) best = b
  return best
}

/**
 * Вирівняти лінію джерела з лінією призначення: для кожної ноти джерела —
 * номер моменту або -1 (пропуск −0,6).
 *
 * Серед однаково добрих розкладів беремо той, де склади лягають якомога
 * РАНІШЕ. MIDI розгортає повтори («|: :|» грається двічі), і куплет однаково
 * добре лягає на перший чи другий прохід; без цього правила початок рядка
 * лягав на перший прохід, а кінець — на другий. Тому рахуємо з кінця
 * (перевернуті лінії): пропуски тоді збираються в кінці, а не на початку.
 */
function align(from: Spot[], to: Slot[]): number[] {
  const m = from.length
  const n = to.length
  const back = alignFromEnd([...from].reverse(), [...to].reverse())
  return from.map((_, i) => {
    const j = back[m - 1 - i]
    return j < 0 ? -1 : n - 1 - j
  })
}

function alignFromEnd(from: Spot[], to: Slot[]): number[] {
  const m = from.length
  const n = to.length
  const GAP = -0.6
  const W = n + 1
  const score = new Float64Array((m + 1) * W)
  const back = new Uint8Array((m + 1) * W)
  for (let i = 1; i <= m; i++) {
    score[i * W] = i * GAP
    back[i * W] = 1
  }
  for (let j = 1; j <= n; j++) {
    score[j] = j * GAP
    back[j] = 2
  }
  for (let i = 1; i <= m; i++) {
    const a = from[i - 1]
    for (let j = 1; j <= n; j++) {
      const diag = score[(i - 1) * W + j - 1] + pairScore(a, pick(a, to[j - 1]))
      const up = score[(i - 1) * W + j] + GAP
      const left = score[i * W + j - 1] + GAP
      const k = i * W + j
      if (diag >= up && diag >= left) {
        score[k] = diag
        back[k] = 0
      } else if (up >= left) {
        score[k] = up
        back[k] = 1
      } else {
        score[k] = left
        back[k] = 2
      }
    }
  }
  const out = new Array<number>(m).fill(-1)
  let i = m
  let j = n
  while (i > 0 || j > 0) {
    const b = back[i * W + j]
    if (i > 0 && j > 0 && b === 0) {
      out[i - 1] = j - 1
      i--
      j--
    } else if (i > 0 && (j === 0 || b === 1)) i--
    else j--
  }
  return out
}

/**
 * Зсув у часі між записами: у справжніх парах він майже той самий, що й у
 * сусідів (стрибає лише там, де MIDI розгортає повтор чи має вступ). Точно
 * рівним він не буває: MIDI зіграно не зовсім за нотами, а розпізнавання
 * плутає тривалості, — тому допуск у чверть.
 */
const SLACK = 1 / 4

/**
 * Чи надійна пара «нота джерела i → момент j». Одна збіжна висота нічого не
 * доводить: там, де розпізнавання загубило ноти, вирівнювання знаходить таку
 * саму висоту за кілька тактів, а коли в MIDI мелодія сховалась під акорд —
 * верхню ноту акорду на іншій долі. Надійна пара — та, де й сусіди (до двох
 * нот з кожного боку) стоять поряд в обох лініях, збігаються висотою і
 * звучать з тим самим зсувом у часі: щонайменше двоє таких сусідів. Нота з
 * іншою висотою між двома такими сусідами — помилка розпізнавання однієї
 * ноти, склад на місці.
 */
function steady(map: number[], from: Spot[], to: Slot[], i: number): boolean {
  const j = map[i]
  if (j < 0) return false
  const shift = to[j].t - from[i].t
  const good = (d: number, slack = SLACK) => {
    const a = i + d
    const b = j + d
    if (a < 0 || a >= from.length || b < 0 || map[a] !== b) return false
    return sameClass(from[a], pick(from[a], to[b])) && Math.abs(to[b].t - from[a].t - shift) <= slack
  }
  // Інша висота — склад на місці, лише якщо нота стоїть рівно там само в часі, що й сусіди
  // (інакше це не помилка однієї ноти, а інший ритм: ліга, розспів, інший голос).
  if (!sameClass(from[i], pick(from[i], to[j]))) return good(-1, 1e-6) && good(1, 1e-6)
  let near = 0
  for (const d of [-2, -1, 1, 2]) if (good(d)) near++
  // На краях лінії сусідів менше — досить тих, що є (але хоч одного).
  const possible = [-2, -1, 1, 2].filter((d) => i + d >= 0 && i + d < from.length).length
  return near >= Math.min(2, Math.max(1, possible))
}

// ── Текст ──────────────────────────────────────────────────────────────────────

/**
 * Письмо тексту скану: «ru» / «uk» — за літерами, яких немає в іншій мові;
 * «cyr» — кирилиця, але мову не зрозуміло; «lat» — латиниця.
 */
type Script = "ru" | "uk" | "cyr" | "lat"

const RU_ONLY = /[ыэъё]/i
const UK_ONLY = /[іїєґ]/i

function scriptOf(texts: string[], lang?: string): Script {
  let cyr = 0
  let lat = 0
  let ru = 0
  let uk = 0
  for (const x of texts) {
    cyr += (x.match(/[Ѐ-ӿ]/g) ?? []).length
    lat += (x.match(/[a-z]/gi) ?? []).length
    // «ьі» — це розпізнане «ы», а не українська «і».
    const y = x.replace(/[ьЬ][іІiI]/g, "ы")
    ru += (y.match(/[ыэъё]/gi) ?? []).length
    uk += (y.match(/[іїєґ]/gi) ?? []).length
  }
  if (lat > cyr * 3) return "lat"
  // Мова твору з бази (lang) — підказка, але літери мають її підтвердити: у базі
  // трапляється «ru» при українському тексті.
  if (lang === "ru" && ru >= 2 && ru >= uk * 2) return "ru"
  if (lang === "uk" && uk >= 2 && uk >= ru * 2) return "uk"
  if (ru >= 3 && ru >= uk * 3) return "ru"
  if (uk >= 3 && uk >= ru * 3) return "uk"
  return "cyr"
}

/** Однобуквені слова, що бувають насправді. */
const ONE_LETTER: Record<Script, Set<string>> = {
  ru: new Set([..."авикосуяжб"]),
  uk: new Set([..."авійузояжб"]),
  cyr: new Set([..."авикосуяжбійз"]),
  lat: new Set([..."aio"]),
}
const VOWEL = /[аеєиіїоуюяыэёaeiouy]/i

/** Великі літери, що в друкованому тексті за формою як малі (розпізнавання плутає розмір). */
const SAME_SHAPE = /^[ВГЖЗИЙКЛМНОПСТФХЦЧШЩЪЫЬЭЮЯЄҐ]/

/**
 * Слова, що пишуться з великої посеред рядка по праву: імена Бога й звертання
 * до Нього. Їх не чіпаємо, навіть коли розпізнавання наставило великих усюди.
 */
const SACRED_STEM =
  /^(бог|бож|господ|христ|иисус|исус|ісус|ієсус|дух|спасител|отец|отц|отч|сын|творец|творц|агн|месси|месі|эммануил|еммануїл|иерусалим|єрусалим|сион|сіон|израил|ізраїл|голгоф|вифлеем|віфлеєм|пастыр|пастир|искупител|викупител|утешител|утішител|цар)/
const SACRED_WORD =
  /^(ты|тебя|тебе|тобой|тобою|твой|твоя|твое|твоё|твои|твоих|твоим|твоей|твою|он|его|ему|ним|нем|нём|него|нему|сам|свой|своей|своих|свою|своим|своё|свое|своя|свои|ти|тобі|твій|твоє|твої|він|його|йому|нього|ньому|свій|своєї)$/
/** Святе ім'я — і тоді, коли розпізнавання зіпсувало в ньому літеру («Хри-ета» — «Христа»). */
function sacred(word: string): boolean {
  const w = word.toLowerCase()
  if (SACRED_STEM.test(w) || SACRED_WORD.test(w)) return true
  return SACRED_LONG.some((s) => w.length >= s.length && editDistance(w.slice(0, s.length), s) <= 1)
}
const SACRED_LONG = ["христ", "иисус", "ісус", "господ", "спасител", "искупител", "творец", "творц", "голгоф"]

/**
 * Регістр усередині слова: розпізнавання плутає схожі великі й малі кириличні
 * літери («кіМ-на-ти», «бу-ДеМ», «Бо-Жій»). Велика лишається першою літерою
 * слова і там, де за нею йде ще кілька малих посеред складу: це два слова, між
 * якими розпізнавання загубило пробіл («любящимХристом», «ДімСвого») — пробіл
 * повертаємо. Слово цілком великими — як є.
 * lowerFirst — і першу літеру слова зробити малою (див. capsRun).
 */
function fixCase(syllables: string[], lowerFirst = false): string[] {
  const letters = syllables.join("").replace(/[^\p{L}]/gu, "")
  if (!/[Ѐ-ӿ]/.test(letters)) return syllables
  // Однобуквене слово («И» посеред рядка) — лише перша літера й була.
  if (letters.length < 2) return lowerFirst ? syllables.map((x) => x.toLowerCase()) : syllables
  if (letters === letters.toUpperCase()) return syllables
  let first = true
  let wordStart = true
  return syllables.map((x) => {
    const chars = [...x]
    let inSyllable = false
    return chars
      .map((ch, k) => {
        // Пробіл чи «..» (злиття слів: «к..Бо-гу») — далі нове слово з власною великою.
        if (/\s/.test(ch) || (ch === "." && chars[k - 1] === ".")) first = true
        if (!/\p{L}/u.test(ch)) return ch
        const wasFirst = first
        const middle = inSyllable
        const initial = wordStart
        first = false
        wordStart = false
        inSyllable = true
        if (ch === ch.toLowerCase()) return ch
        if (wasFirst) return initial && lowerFirst ? ch.toLowerCase() : ch
        // Посеред складу велика, за якою ще дві малі, — початок нового слова: лишаємо й повертаємо пробіл.
        if (middle && /^\p{Ll}{2}/u.test(chars.slice(k + 1).join(""))) return /\p{L}/u.test(chars[k - 1] ?? "") ? ` ${ch}` : ch
        return ch.toLowerCase()
      })
      .join("")
  })
}

/** Склади слова без дефісів, розділових знаків і злиття «..» — самі літери. */
function bareParts(syllables: string[]): string[] {
  return syllables.map((x) =>
    x
      .replace(/[-–_]+\s*$/, "")
      .replace(/^[«"„(]+|[.,!?;:…»"”)]+$/g, "")
      .replace(/(\p{L})\.\.(?=\p{L})/gu, "$1"),
  )
}

/**
 * Чи схоже на слово (склади з дефісами, як під нотами): самі літери одного
 * письма; у слові з кількох складів голосна в кожному складі (його ж співають),
 * в односкладовому — голосна; однобуквене — лише справжнє слово мови тексту.
 */
function wordLike(syllables: string[], script: Script): boolean {
  const parts = bareParts(syllables).map((p) => p.trim())
  const bare = parts.join("")
  if (!bare || parts.some((p) => !p)) return false
  if (!/^[\p{L}'’ʼ\s-]+$/u.test(bare)) return false
  if (/[Ѐ-ӿ]/.test(bare) && /[a-z]/i.test(bare)) return false
  // Латиницею посеред кириличного тексту — це схожі літери, прочитані не тим письмом («Oh» замість «Он», «TaK»).
  if (script !== "lat" && /[a-z]/i.test(bare)) return false
  // Літери іншої мови — сміття розпізнавання («Е-ґо», «Мо-жєшь» у російському тексті).
  if (script === "ru" && UK_ONLY.test(bare)) return false
  if (script === "uk" && RU_ONLY.test(bare)) return false
  // Кілька слів на одній ноті («Дім Свого» — див. fixCase): кожне перевіряємо окремо.
  const words: string[][] = [[]]
  for (const p of parts)
    p.split(/\s+/).forEach((tok, j) => {
      if (j > 0) words.push([])
      words[words.length - 1].push(tok)
    })
  return words.every((w) => {
    if (w.length > 1) return w.every((p) => VOWEL.test(p))
    if ([...w[0]].length === 1) return ONE_LETTER[script].has(w[0].toLowerCase())
    return VOWEL.test(w[0])
  })
}

/** Виправлення літер, у яких розпізнавання певне помиляється: «ьі» в російському тексті — «ы». */
function fixLetters(x: string, script: Script): string {
  if (script === "lat") return x
  // Склад цілком із латинських двійників кириличних літер («He» — «Не», «Ha», «TaK»):
  // розпізнавання взяло не те письмо. Відкинути його як сміття — гірше: зникле «не»
  // перевертає зміст («И He вме-ща-ет-ся» → «И вме-ща-ет-ся»).
  if (/^[^\p{L}]*[\p{L}]+[^\p{L}]*$/u.test(x) && !/[Ѐ-ӿ]/.test(x) && [...x.replace(/[^\p{L}]/gu, "")].every((ch) => ch in TWINS && (ch !== "i" && ch !== "I" ? true : script !== "ru")))
    x = x.replace(/[A-Za-z]/g, (ch) => TWINS[ch] ?? ch)
  if (script !== "ru") return x
  return x.replace(/ь[іi]/g, "ы").replace(/Ь[ІI]/g, "Ы").replace(/Ь[іi]/g, "Ы")
}

/** Латинські літери, що в друкованому тексті не відрізнити від кириличних. */
const TWINS: Record<string, string> = {
  A: "А", B: "В", C: "С", E: "Е", H: "Н", K: "К", M: "М", O: "О", P: "Р", T: "Т", X: "Х", Y: "У", I: "І",
  a: "а", c: "с", e: "е", o: "о", p: "р", x: "х", y: "у", k: "к", i: "і",
}

/**
 * Номер куплета на початку складу («1.», «З.» — трійка, прочитана як «З») і
 * «1-3.» (приспів для кількох куплетів). Надрукований номер стоїть лише на
 * початку рядка слів у системі — і він має збігатися з номером рядка.
 */
const VERSE_NO = /^\s*(\d{1,2}|З)\s*[.)]\s*(?=\p{Lu})/u
const RANGE_NO = /^\s*\d\s*[-–]\s*\d\s*[.)]\s*/

/** Надрукований номер куплета на складі (З → 3) або null. */
function verseNumber(x: string): number | null {
  const m = VERSE_NO.exec(x)
  return m ? (m[1] === "З" ? 3 : Number(m[1])) : null
}

/** Ремарка в рядку слів («Припев:», «Хор:») — розпізнавання змішало написи з текстом. */
function isRemark(x: string): boolean {
  const w = x.replace(/[-_]+$/, "").replace(/[^\p{L}:]/gu, "").toLowerCase()
  if (/^(припев|приспів|приспив|запев|refrain|chorus):?$/.test(w)) return true
  return /^(хор|соло|solo|tutti|дуэт|дует|куплет|вступ|вступление|проигрыш|програш|кода|coda):$/.test(w)
}

/**
 * Слова одного куплету в порядку звучання: склади до першого без дефіса.
 * complete — слово закінчилось (останній склад без дефіса), а не обірване кінцем рядка.
 */
type Word = { v: number; refs: SylRef[]; complete: boolean; after: number; inner: number }

/**
 * Скільки нот мелодії без складу цього куплету може бути між складами, доки це
 * ще розспів, а не діра, де розпізнавання загубило текст.
 */
const HOLE = 4

function wordsOf(src: SourceLine): Word[] {
  const out: Word[] = []
  // Нот мелодії між двома складами куплету (коли обидва на нотах мелодії).
  const between = (a: SylRef | undefined, b: SylRef) => (a && a.idx >= 0 && b.idx >= 0 ? Math.max(0, b.idx - a.idx - 1) : 0)
  src.syls.forEach((list, v) => {
    let refs: SylRef[] = []
    let start = 0
    list.forEach((r, i) => {
      if (!refs.length) start = i
      refs.push(r)
      if (!continues(r.text)) {
        out.push({ v, refs, complete: true, after: between(list[start - 1], list[start]), inner: Math.max(0, ...refs.map((x, k) => (k ? between(refs[k - 1], x) : 0))) })
        refs = []
      }
    })
    if (refs.length) out.push({ v, refs, complete: false, after: 0, inner: 0 })
  })
  return out
}

/**
 * Уривок слова біля діри в тексті скану: слово, склади якого розділяє діра
 * («на-деж-…-де» — середину загублено), і односкладовий «хвіст» з малої
 * літери одразу після діри («де,» від «преж-де», коли система з «преж-»
 * лишилась без слів). Такі не переносимо.
 */
function fragment(w: Word): boolean {
  if (w.inner >= HOLE) return true
  return w.after >= HOLE && w.refs.length === 1 && /^[^\p{L}]*\p{Ll}/u.test(w.refs[0].text)
}

/** Заперечення: загублене посеред перенесеного рядка, воно перевертає зміст. «Нс» — розпізнане «не». */
const NEGATION = /^(не|ни|нет|ні|ані|без|нема|немає|not|no|н[^аеєиіїоуюяыэёa-z])$/i

/**
 * Регістр по куплету: у набраних текстах посеред рядка з великої — лише святі
 * імена й початки віршових рядків (не більше третини слів). Коли таких слів
 * більше — розпізнавання наставило великих навмання («Что Скрыть От глаз
 * Люд-ских»), і першу літеру таких слів робимо малою (крім святих імен).
 */
function capsRun(words: Word[]): Set<Word> {
  const lower = new Set<Word>()
  const byVerse = new Map<number, Word[]>()
  for (const w of words) byVerse.set(w.v, [...(byVerse.get(w.v) ?? []), w])
  for (const list of byVerse.values()) {
    const mid: Word[] = []
    list.forEach((w, i) => {
      if (i === 0 || /[.!?…]["»”)]?\s*$/.test(list[i - 1].refs[list[i - 1].refs.length - 1].text)) return
      mid.push(w)
    })
    const initial = (w: Word) => bareParts(w.refs.map((r) => r.text)).join("")
    const caps = mid.filter((w) => /^\p{Lu}/u.test(initial(w)) && !sacred(initial(w)))
    if (mid.length < 6 || caps.length <= mid.length / 3) continue
    for (const w of caps) if (SAME_SHAPE.test(initial(w)) && /\p{Ll}/u.test(initial(w).slice(1) || "а")) lower.add(w)
  }
  return lower
}

// ── Будова тексту ─────────────────────────────────────────────────────────────

/**
 * Чи тримається рядок слів купи: без ремарок, без номерів куплетів посеред
 * рядка, з дефісами (див. опис угорі). Повертає причину, якщо ні.
 */
function structureProblem(src: SourceLine, script: Script): string | null {
  for (const list of src.syls) {
    const remark = list.find((r) => isRemark(r.text))
    if (remark) return `у рядку слів ремарка «${remark.text}» — розпізнавання змішало написи й текст`
    for (const [i, r] of list.entries()) {
      const n = verseNumber(r.text)
      if (n == null) continue
      if (i > 0 && list[i - 1].sys === r.sys) return `номер куплета посеред рядка («${r.text}») — розпізнавання змішало куплети`
      if (n !== r.v + 1) return `куплет ${n} у рядку ${r.v + 1} («${r.text}») — розпізнавання переплутало куплети`
    }
    if (script !== "lat" && list.length >= 20) {
      const hyphens = list.filter((r) => continues(r.text)).length
      if (hyphens < list.length * 0.2)
        return `у куплеті майже немає дефісів (${hyphens} на ${list.length} складів) — склади кількох куплетів злиплись в один рядок`
    }
  }
  return null
}

// ── Розклад ────────────────────────────────────────────────────────────────────

/** Склад, що ляже в ноти: нота-господар (у голосі, куди кладемо лінію), куплет, текст, слово. */
type Placement = { host: Spot; v: number; text: string; word: Word; ref: SylRef }

type Plan = {
  src: SourceLine
  line: Line
  /** Голос нотоносця, куди лягають усі склади лінії. */
  voice: number
  /** Складів у цілих словах на надійних парах (до перевірки тексту). */
  aligned: number
  /** Слів на надійних парах і скільки з них схожі на слова. */
  words: number
  goodWords: number
  /** Слів, що лягли б, але в голосі-господарі немає ноти в цей момент. */
  homeless: number
  /** Складів скану на витриманій ноті MIDI (див. опис угорі). */
  held: number
  /** Заперечення («не»), що загубилось би посеред перенесеного рядка. */
  negation: string[]
  place: Placement[]
}

/**
 * Куди лягають склади лінії джерела в цій лінії призначення. Слово
 * переносимо цілим або ніяк: уривок («От-» без «ця») читається як помилка,
 * а пропуск — лише як неповнота.
 */
function plan(src: SourceLine, line: Line, target: Target, script: Script, lower: Set<Word>, words: Word[]): Plan {
  const from = src.spots
  const map = align(from, line.slots)
  const ok = from.map((sp, i) => !src.clash.has(sp.note) && steady(map, from, line.slots, i))
  const res: Plan = { src, line, voice: line.voice, aligned: 0, words: 0, goodWords: 0, homeless: 0, held: 0, negation: [], place: [] }
  // Склад скану на ноті під лігою, а в MIDI в цей момент нової ноти немає (попередня тягнеться).
  from.forEach((sp, i) => {
    if (!sp.held || !hasSyllable(sp.note) || ok[i] || i === 0 || !ok[i - 1]) return
    const j = map[i - 1]
    const want = sp.t + line.slots[j].t - from[i - 1].t
    // Нова нота в MIDI саме тут є (ліга в скані — помилка розпізнавання) — склад просто не ліг.
    const onset = line.slots.slice(j + 1, j + 8).some((s) => Math.abs(s.t - want) < 1 / 64)
    if (!onset && line.slots[j].t + 1e-9 < want) res.held++
  })
  const fit: { word: Word; targets: Spot[]; text: string[]; good: boolean }[] = []
  const counted = new Set<string>()
  for (const w of words) {
    if (!w.complete || fragment(w) || !w.refs.every((r) => r.idx >= 0 && ok[r.idx])) continue
    const text = fixCase(
      w.refs.map((r) => fixLetters(r.text, script)),
      lower.has(w),
    )
    // Тире після останнього складу («час,-») — розділовий знак між словами, а не дефіс:
    // лишити його — і mei.ts протягне дефіс до наступного слова.
    text[text.length - 1] = text[text.length - 1].replace(/\s*[-–]+\s*$/, "")
    const good = wordLike(text, script)
    // Слово під повтором («як грається») трапляється двічі — рахуємо один раз.
    const key = w.refs.map((r) => `${noteId(r.note)}|${r.v}`).join(" ")
    if (!counted.has(key)) {
      counted.add(key)
      res.words++
      res.aligned += w.refs.length
      if (good) res.goodWords++
    }
    fit.push({ word: w, targets: w.refs.map((r) => pick(from[r.idx], line.slots[map[r.idx]])), text, good })
  }
  // Голос-господар: для лінії одного голосу — він сам; для «усіх голосів разом» — той, де
  // для складів знайдеться нота рівно в їхній момент.
  const hostIn = (voice: number, sp: Spot) => target.hosts.get(hostKey(line.staff, voice))?.get(at(sp.t))
  if (line.voice < 0) {
    let best = -1
    let bestN = -1
    for (const k of target.hosts.keys()) {
      const [s, v] = k.split(":").map(Number)
      if (s !== line.staff) continue
      const n = fit.filter((f) => f.good && f.targets.every((sp) => hostIn(v, sp))).reduce((k, f) => k + f.targets.length, 0)
      if (n > bestN) {
        best = v
        bestN = n
      }
    }
    res.voice = best
  }
  const used = new Set<string>()
  for (const f of fit) {
    if (!f.good) continue
    const hosts = f.targets.map((sp) => hostIn(res.voice, sp))
    // Двічі на ту саму ноту той самий куплет (повтор, зсув) — теж ні.
    const keys = hosts.map((h, k) => (h ? `${at(h.t)}:${f.word.v}` : `-${k}`))
    if (hosts.some((h) => !h) || keys.some((k) => used.has(k)) || new Set(keys).size !== keys.length) {
      res.homeless++
      continue
    }
    keys.forEach((k) => used.add(k))
    hosts.forEach((h, k) => res.place.push({ host: h!, v: f.word.v, text: f.text[k], word: f.word, ref: f.word.refs[k] }))
  }
  // Загублене заперечення між двома перенесеними словами того самого куплету.
  const placed = new Set(res.place.map((p) => p.word))
  const bare = (w: Word) => bareParts(w.refs.map((r) => fixLetters(r.text, script))).join("")
  words.forEach((w, i) => {
    const prev = words[i - 1]
    const next = words[i + 1]
    if (!placed.has(w) && prev?.v === w.v && next?.v === w.v && placed.has(prev) && placed.has(next) && NEGATION.test(bare(w))) res.negation.push(bare(w))
  })
  return res
}

/** Скільки різних складів джерела в розкладі (нота під повтором лягає двічі, а склад той самий). */
function uniqueSyllables(place: Placement[]): number {
  return new Set(place.map((p) => `${noteId(p.ref.note)}|${p.v}`)).size
}

const ids = new WeakMap<NoteEvent, number>()
let nextId = 1
function noteId(n: NoteEvent): number {
  let id = ids.get(n)
  if (!id) ids.set(n, (id = nextId++))
  return id
}

/** Кращий розклад: більше різних складів лягло, а за рівних — більше нот (обидва проходи повтору). */
function better(a: Plan, b: Plan | null): boolean {
  if (!b) return true
  const ua = uniqueSyllables(a.place)
  const ub = uniqueSyllables(b.place)
  return ua > ub || (ua === ub && (a.aligned > b.aligned || (a.aligned === b.aligned && a.place.length > b.place.length)))
}

// ── Той самий твір ────────────────────────────────────────────────────────────

/** Слова назви: малі, без номера пісні й розділових знаків, українське й російське письмо зведені докупи. */
function titleWords(s: string): string[] {
  const norm = s
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[ьъ][іi]/g, "и")
    .replace(/[іїы]/g, "и")
    .replace(/є/g, "е")
    .replace(/ґ/g, "г")
    .replace(/\.\./g, " ")
    .replace(/[^\p{L}\s-]/gu, " ")
  return [...new Set(norm.split(/[\s-]+/).filter((w) => [...w].length >= 3))]
}

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]
    prev[0] = i
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j]
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1))
      diag = up
    }
  }
  return prev[b.length]
}

/**
 * Чи збігається назва твору з текстом (надрукованою назвою, яку прочитало
 * розпізнавання, чи початком куплету): щонайменше 60 % слів назви (і не менше
 * двох, якщо їх кілька), з допуском на одну літеру (помилки розпізнавання).
 */
export function titleMatches(title: string, text: string): boolean {
  const want = titleWords(title)
  const have = titleWords(text)
  if (!want.length || !have.length) return false
  const hit = want.filter((w) => have.some((x) => x === w || (w.length >= 4 && x.length >= 4 && editDistance(w, x) <= (w.length >= 8 ? 2 : 1)))).length
  return hit >= Math.ceil(want.length * 0.6) && (want.length < 2 || hit >= 2)
}

/**
 * Чи названо файли однаково (так джерело нот кладе PDF і MIDI одного твору):
 * без теки, розширення й однієї цифри номера частини — «nb-velyk-y-slaven-nash-hospod-1.mid»
 * і «nb-velyk-y-slaven-nash-hospod-p2.pdf» — той самий твір. Довші числа
 * («psalom-23» і «psalom-91») — частина назви, їх не відкидаємо.
 */
export function sameWorkFile(a: string, b: string): boolean {
  const stem = (url: string) => {
    let name = url.split("?")[0].split("/").pop() ?? ""
    try {
      name = decodeURIComponent(name)
    } catch {
      // лишаємо як є
    }
    return name
      .replace(/\.[a-z0-9]{2,5}$/i, "")
      .toLowerCase()
      .replace(/[-_ ](?:p|part)?\d$/, "")
  }
  const x = stem(a)
  return x.length >= 3 && x === stem(b)
}

/** Початок кожного куплету скану текстом (слова, склади злиті) — щоб звірити з назвою твору. */
function verseStarts(src: SourceLine, max = 12): string[] {
  return src.syls.map((list) => {
    let text = ""
    let words = 0
    for (const r of list) {
      const body = r.text.replace(/[-–]\s*$/, "")
      text += continues(r.text) ? body : `${body} `
      if (!continues(r.text) && ++words >= max) break
    }
    return text
  })
}

// ── Прийняття ──────────────────────────────────────────────────────────────────

/**
 * Пороги прийняття (заміряно на вибірці творів з MIDI і PDF, див. опис
 * вгорі й scripts/check-lyrics-transfer.mts):
 * - minSyllables — у розпізнаному мало складів: це не слова, а написи;
 * - placed — частка складів розпізнаного (усіх, з усіх голосів), що лягли
 *   цілими словами на надійні пари нот; коли менше — ноти PDF і MIDI надто
 *   різні (інша редакція, розпізнавання загубило півсторінки);
 * - density — частка нот зі складами на відрізку мелодії від першого до
 *   останнього перенесеного складу (у голосі, куди кладемо); мало —
 *   розпізнавання загубило більшість складів, і лишаються уривки;
 * - coverage — частка складів тих ліній слів, що переносимо, яка справді лягла
 *   (після всіх відсівів: сміття, слова без ноти в голосі-господарі). Менше —
 *   на сторінці текст із дірками через слово: коли мелодія в MIDI розкидана
 *   по голосах, а класти можна лише в один;
 * - words — частка перенесених слів, схожих на слова; нижче — розпізнаний текст — сміття;
 * - held — скільки складів скану можуть стояти на витриманій ноті MIDI, доки
 *   це ще не ознака рядка слів з чужої системи;
 * - secondLine — друга лінія слів (інший нотоносець) — лише якщо в ній складів
 *   не менше цієї частки від головної.
 */
export const ACCEPT = { minSyllables: 8, placed: 0.6, coverage: 0.6, density: 0.6, words: 0.8, held: 1, secondLine: 0.5 }

export type TransferStats = {
  /**
   * Складів у розпізнаному (усі голоси, усі куплети); скільки з них лягло б
   * цілими словами на надійні пари нот; і скільки перенесено (без сміття).
   */
  syllables: number
  aligned: number
  placed: number
  /** Куплетів у розпізнаному і скільки з них перенесено. */
  verses: number
  versesPlaced: number
  /** Слів, що лягли б цілими, і скільки з них схожі на слова (решту — сміття — не переносимо). */
  words: number
  goodWords: number
  /** Слів, для яких у голосі-господарі не знайшлось ноти рівно в їхній момент (не перенесено). */
  homeless: number
  /** Складів скану на витриманій ноті MIDI. */
  held: number
  /** Куди лягли слова: «нотоносець 1, голос 1». */
  where: string
  /** Частка нот зі складами серед нот голосу від першого до останнього перенесеного складу. */
  density: number
  /** Частка складів перенесених ліній, що справді лягла. */
  coverage: number
  /** Чим доведено, що PDF — той самий твір: «файл», «назва», «початок куплету». */
  same: string
}

export type TransferResult = {
  doc: NotaDoc
  /** Скільки нот отримали склади. */
  moved: number
  /** Скільки пар нот знайшло вирівнювання (для головної лінії слів). */
  matched: number
  /** Чи прийнято перенесення; якщо ні — doc без слів, а why пояснює чому. */
  accepted: boolean
  why?: string
  stats: TransferStats
}

/**
 * Чим доведено, що PDF і MIDI — той самий твір. Мелодія цього не доводить:
 * на один наспів співають різні тексти, і скан «Божий світе, веселися» майже
 * ліг на MIDI «Наша земле, веселися». Тож потрібне ще щось:
 * - sameFile — файли PDF і MIDI названо однаково (так їх кладе джерело нот);
 * - title — назва твору (з бази): збігається з назвою, яку прочитало
 *   розпізнавання на сторінці, чи з початком куплету.
 */
export type TransferOptions = { title?: string; sameFile?: boolean }

/** Складів і куплетів у нотах. */
function countSyllables(doc: NotaDoc): { syllables: number; verses: number; texts: string[] } {
  let syllables = 0
  let verses = 0
  const texts: string[] = []
  const walk = (list: NotaEvent[]) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e)
      else if (isNote(e))
        (e.l ?? []).forEach((x, v) => {
          if (!isSyllable(x)) return
          syllables++
          verses = Math.max(verses, v + 1)
          texts.push(x)
        })
    }
  }
  for (const m of doc.measures) for (const sm of m.s) for (const v of sm.v) walk(v)
  return { syllables, verses, texts }
}

/** Ноти й ритм без слів — щоб переконатись, що перенесення нічого іншого не зачепило. */
function withoutWords(doc: NotaDoc): string {
  return JSON.stringify(doc.measures, (k, v) => (k === "l" ? undefined : v))
}

/**
 * Чи кожне слово стоїть цілим, підряд, в одному голосі (так його малює mei.ts:
 * дефіс тягнеться до наступного складу того самого куплету в тому самому голосі).
 * Повертає кількість порушень — має бути 0.
 */
function brokenWords(place: Placement[]): number {
  const streams = new Map<string, Placement[]>()
  for (const p of place) {
    const k = `${p.host.staff}:${p.host.voice}:${p.v}`
    streams.set(k, [...(streams.get(k) ?? []), p])
  }
  let broken = 0
  for (const list of streams.values()) {
    list.sort((a, b) => a.host.t - b.host.t)
    list.forEach((p, i) => {
      // Так читає mei.ts: склад, що закінчується дефісом, тягне дефіс до наступного складу голосу.
      if (!/[-–]\s*$/.test(p.text)) return
      const next = list[i + 1]
      if (!next || next.word !== p.word) broken++
    })
  }
  return broken
}

/**
 * Перенести слова з `source` (розпізнаний PDF) у `target` (ноти з MIDI).
 * Повертає ті самі ноти без слів (accepted: false і причина в why), якщо
 * переносити нічого або збіг ненадійний: краще голі ноти, ніж слова не під
 * тими нотами.
 */
export function transferLyrics(target: NotaDoc, source: NotaDoc, opts: TransferOptions = {}): TransferResult {
  const { syllables, verses, texts } = countSyllables(source)
  const stats: TransferStats = {
    syllables,
    aligned: 0,
    placed: 0,
    verses,
    versesPlaced: 0,
    words: 0,
    goodWords: 0,
    homeless: 0,
    held: 0,
    where: "",
    density: 0,
    coverage: 0,
    same: "",
  }
  const reject = (why: string, matched = 0): TransferResult => ({ doc: target, moved: 0, matched, accepted: false, why, stats })
  if (syllables < ACCEPT.minSyllables) return reject(`у розпізнаних нотах слів майже немає (складів ${syllables})`)

  const doc = JSON.parse(JSON.stringify(target)) as NotaDoc
  const tgt = targetOf(doc)
  const lines = tgt.lines.filter((l) => l.slots.length >= 4)
  if (!lines.length) return reject("у нотах MIDI немає мелодії")

  const script = scriptOf(texts, target.meta.lang)
  const order = playOrder(source)
  const unfolded = order.length !== source.measures.length || order.some((m, i) => m !== i)
  const asWritten = sourceLines(source, verses, null)
  const asPlayed = unfolded ? sourceLines(source, verses, order) : []
  const main = asWritten[0]
  if (!main) return reject("у розпізнаних нотах слів майже немає")

  // Будова тексту головної лінії.
  const problem = structureProblem(main, script)
  if (problem) return reject(problem)

  // Номер куплета на початку рядка слів («1.», «З.»), «1-3.» (приспів для всіх куплетів) — не склад.
  for (const list of [...asWritten, ...asPlayed].flatMap((l) => l.syls))
    list.forEach((r) => {
      r.text = r.text.replace(VERSE_NO, "").replace(RANGE_NO, "")
    })

  // Той самий твір?
  if (opts.sameFile) stats.same = "файл"
  else if (opts.title && source.meta.title && titleMatches(opts.title, source.meta.title)) stats.same = "назва"
  else if (opts.title && verseStarts(main).some((s) => titleMatches(opts.title!, s))) stats.same = "початок куплету"
  else return reject("не доведено, що PDF — той самий твір: назви файлів різні, а назва твору не збігається з надрукованою")

  // Кожна лінія слів джерела (зазвичай одна; буває соло й хор) — туди, де лягає
  // найкраще: як написано і як грається з повторами. Друга лінія — лише справжня
  // (не менше половини головної) і лише на інший нотоносець.
  const chosen: Plan[] = []
  const usedStaves = new Set<number>()
  asWritten.forEach((line0, k) => {
    if (line0.syllables < 3) return
    if (k > 0 && (line0.syllables < main.syllables * ACCEPT.secondLine || structureProblem(line0, script))) return
    const played = asPlayed.find((l) => l.staff === line0.staff)
    const words = [line0, played].filter((x): x is SourceLine => !!x).map((src) => ({ src, words: wordsOf(src) }))
    let best: Plan | null = null
    for (const { src, words: ws } of words) {
      const lower = capsRun(ws)
      for (const line of lines) {
        if (usedStaves.has(line.staff)) continue
        const p = plan(src, line, tgt, script, lower, ws)
        if (better(p, best)) best = p
      }
    }
    if (!best?.aligned) return
    chosen.push(best)
    usedStaves.add(best.line.staff)
  })
  if (!chosen.length) return reject("жоден склад не ліг надійно — ноти PDF і MIDI розходяться")

  // «Куплет» із кількох складів — не куплет: розпізнавання взяло рядок тексту з-під
  // нот (куплети, надруковані віршем, підписи) і начепило на останні ноти. Не переносимо.
  const perVerse = new Array<number>(verses).fill(0)
  for (const p of chosen) for (const pl of p.place) perVerse[pl.v]++
  const most = Math.max(0, ...perVerse)
  const stray = new Set(perVerse.flatMap((n, v) => (n && n < Math.max(4, most * 0.2) ? [v] : [])))
  const place = chosen.flatMap((p) => p.place.filter((pl) => !stray.has(pl.v)))

  for (const p of chosen) {
    stats.aligned += p.aligned
    stats.words += p.words
    stats.goodWords += p.goodWords
    stats.homeless += p.homeless
    stats.held += p.held
  }
  stats.placed = uniqueSyllables(place)
  stats.versesPlaced = new Set(place.map((p) => p.v)).size
  stats.where = chosen.map((p) => `нотоносець ${p.line.staff + 1}, голос ${p.voice + 1}`).join("; ")
  const matched = chosen[0] ? align(chosen[0].src.spots, chosen[0].line.slots).filter((x) => x >= 0).length : 0

  // Щільність — у голосі, куди лягла головна лінія.
  const head = chosen[0].place.filter((pl) => !stray.has(pl.v))
  if (head.length) {
    const hosts = [...(tgt.hosts.get(hostKey(chosen[0].line.staff, chosen[0].voice))?.values() ?? [])].sort((a, b) => a.t - b.t)
    const lo = Math.min(...head.map((p) => p.host.t))
    const hi = Math.max(...head.map((p) => p.host.t))
    const span = hosts.filter((h) => h.t >= lo - 1e-9 && h.t <= hi + 1e-9).length
    stats.density = new Set(head.map((p) => p.host)).size / Math.max(1, span)
  }

  const own = chosen.reduce((n, p) => n + (asWritten.find((l) => l.staff === p.src.staff)?.syllables ?? 0), 0)
  stats.coverage = stats.placed / Math.max(1, own)
  const share = stats.aligned / Math.max(1, syllables)
  if (share < ACCEPT.placed)
    return reject(`надійно лягло лише ${Math.round(share * 100)}% складів (${stats.aligned} з ${syllables}) — ноти PDF і MIDI розходяться`, matched)
  if (stats.held > ACCEPT.held)
    return reject(`${stats.held} склади скану припадають на витриману ноту MIDI — рядок слів, схоже, чіпнувся не до своїх нот`, matched)
  const negation = chosen.flatMap((p) => p.negation)
  if (negation.length)
    return reject(`посеред перенесеного рядка загубилось «${negation[0]}» — без нього зміст перевернувся б`, matched)
  if (stats.coverage < ACCEPT.coverage)
    return reject(`лягло лише ${Math.round(stats.coverage * 100)}% розпізнаних складів (${stats.placed} з ${own}) — текст був би з дірками`, matched)
  if (stats.density < ACCEPT.density)
    return reject(`слів лягло уривками: склади лише на ${Math.round(stats.density * 100)}% нот мелодії — розпізнавання загубило більшість тексту`, matched)
  const good = stats.goodWords / Math.max(1, stats.words)
  if (good < ACCEPT.words) return reject(`розпізнані слова схожі на сміття: справжніх лише ${Math.round(good * 100)}%`, matched)
  if (stats.placed < ACCEPT.minSyllables) return reject(`лягло замало складів (${stats.placed})`, matched)
  // Запобіжник: кожне слово — ціле, підряд, в одному голосі (інакше на сторінці висять дефіси).
  if (brokenWords(place)) return reject("слово розірвалось між голосами — скасовано", matched)

  let moved = 0
  const byNote = new Map<NoteEvent, (string | null)[]>()
  for (const p of place) {
    const l = byNote.get(p.host.note) ?? []
    while (l.length <= p.v) l.push(null)
    l[p.v] = p.text
    byNote.set(p.host.note, l)
  }
  for (const [note, l] of byNote) {
    note.l = l
    moved++
  }
  // Запобіжник: крім складів нічого не змінилось.
  if (withoutWords(doc) !== withoutWords(target)) return reject("перенесення зачепило ноти — скасовано", matched)
  return { doc, moved, matched, accepted: true, stats }
}

/** Рядок для журналу переведення: скільки слів лягло або чому не перенесено. */
export function transferLog(t: TransferResult): string {
  return t.accepted
    ? `слова взято з надрукованих нот: ${t.stats.placed} із ${t.stats.syllables} розпізнаних складів на ${t.moved} нот, куплетів ${t.stats.versesPlaced} (${t.stats.where}; той самий твір — ${t.stats.same})`
    : `слова з надрукованих нот не перенесено — лишились без слів: ${t.why}`
}

/**
 * Для вже збережених творів з MIDI: додати слова з розпізнаного PDF того самого
 * твору, якщо вони лягають надійно. Чиста функція — нічого не читає й не пише;
 * розпізнати PDF — справа того, хто кличе (черга чи scripts/check-lyrics-transfer.mts).
 * Твір, де слова вже є, і твір без розпізнаного PDF лишаються як були. changes
 * порожній, коли документ не змінився; why — чому (для журналу).
 */
export function repair(doc: NotaDoc, scanned?: NotaDoc | null, opts: TransferOptions = {}): { doc: NotaDoc; changes: string[]; why?: string } {
  if (countSyllables(doc).syllables) return { doc, changes: [], why: "слова вже є" }
  if (!scanned) return { doc, changes: [], why: "немає розпізнаного PDF" }
  const t = transferLyrics(doc, scanned, opts)
  return t.accepted ? { doc: t.doc, changes: [transferLog(t)] } : { doc, changes: [], why: t.why }
}
