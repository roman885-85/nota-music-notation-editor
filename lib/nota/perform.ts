/**
 * «Виконавець»: ноти звучать так, як їх зіграли б музиканти, а не рівно по сітці.
 *
 * Запит власника 28.09: «твори мають звучати так, ніби справжні музиканти грають за
 * партитурами»; план — docs/nota/ЗВУК.md, «Правила исполнения». Формули — зі статей KTH
 * (Friberg, Bresin, Sundberg, «Overview of the KTH rule system for musical performance», 2006),
 * у м'якшому вигляді: церковний спів, не віртуозна естрада. Код Director Musices не брали —
 * лише опубліковані правила.
 *
 * Що робить (над уже зібраними нотами toMidi, у тіках):
 * - фраза дихає: на початку трохи стриманіше, найрухливіше на третині, під кінець розширюється
 *   (темп) і трохи тихішає по краях (гучність). Межі фраз — розділові знаки в словах куплету,
 *   що звучить, паузи в провідному голосі, фермати, кінець куплету;
 * - наприкінці твору — сповільнення «бігуна, що зупиняється» (final ritard, q = 3);
 * - вдих хору на коми й крапці тексту: остання нота фрази коротша (усі партії разом);
 * - після фермати — цезура (нота фермати коротша на 15 %);
 * - повторена та сама нота відділена (35 мс — обов'язково для органу й хору);
 * - під лігою смичкові, духові й голоси з'єднують ноти (перекриття до 60 мс);
 * - вищі ноти мелодії трохи гучніші (+0,25 дБ на півтон від середньої висоти партії);
 * - коротенькі ноти трохи тихіші, довгі — трохи повніші;
 * - останній куплет гімну — повніший (як орган додає регістри);
 * - голоси вступають не механічно разом: мелодія вчасно, решта на 4–14 мс пізніше.
 *
 * Темп тут змінюється подіями темпу (усі партії — за одним «диригентом»), тож підсвічування
 * нот і звукова доріжка йдуть за тим самим часом. З метрономом чи відліком темп не «дихає» —
 * це вправа, там потрібна рівна сітка; решта правил лишається. З ударною установкою (хет чи райд
 * відбивають грув — диско, рок, шафл) фраза теж не «дихає»: темп тримає барабанщик, рівно, як живий
 * поп-оркестр (власник 15.12 про «Dancing Queen»: «играет разнородно, постоянно меняет игру» — такти
 * були від 2,40 до 2,60 с при ♩ = 100; у живому записі — рівно 99,4). Сповільнення наприкінці лишається.
 */
import type { SoundLine } from "./midi"
import { baseProgram } from "./instruments"

/** Нота, як її зібрав toMidi (тіки, сила удару), плюс те, що потрібно правилам. */
export type PerfNote = {
  line: SoundLine
  pitch: number
  start: number
  end: number
  /** Кінець за нотами (без «повітря» й артикуляції) — межі фраз і вдихів рахуються за ним. */
  due: number
  velocity: number
  /** Склад куплету, що звучить у цьому проході (з розділовими знаками). */
  syl?: string
  /** Під фразувальною лігою. */
  legato?: boolean
  /** Звичайна нота співу чи смичка (без знаків): тягнеться до наступної (п. 66). */
  connect?: boolean
  /** Після ноти — навмисна перерва (цезура //, знак вдиху): педаль фортепіано знімається разом із нотою. */
  stop?: boolean
  /** Новий рух смичка (⊓ чи V над нотою): попередня нота закінчується перед нею — зміна смичка, а не зв'язне перетікання. */
  bow?: boolean
  /** Прохід (куплет), з 0. */
  pass: number
}

export type PerfInput = {
  notes: PerfNote[]
  /** Темп партитури (з ферматами), чвертей на хвилину від тіку. */
  tempos: { tick: number; qpm: number }[]
  /** Тіків на чверть. */
  ppq: number
  /** Тіків на долю такту (для «коротких» нот і сповільнення в кінці). */
  beat: number
  /** Межі проходів (куплетів) у тіках. */
  passes: { start: number; end: number }[]
  /** Фермати: тік початку й довжина. */
  fermatas: { tick: number; len: number }[]
  /** Паузи провідного голосу (перший нотоносець, перший голос): тік і довжина. */
  rests: { tick: number; len: number }[]
  /** Кінець твору в тіках. */
  total: number
  /** Темп «дихає» (без метронома й відліку). */
  rubato: boolean
  /** Зв'язна фраза однією лінією (п. 66, варіант Б): перекриття 40 мс, наступна нота вступає м'якше. */
  legatoLine?: boolean
  /** Перекриття у зв'язній фразі, мс (типово 40). */
  legatoOverlapMs?: number
}

/** Удари ударної установки, що відбивають грув: хет (закритий, ногою, відкритий) і райд. */
const GROOVE_KEYS = new Set([42, 44, 46, 51, 59])

/**
 * Грає ударна установка: щонайменше 16 ударів хета чи райда. Тоді темп тримає барабанщик — без дуги фраз
 * (оркестрові ударні — литаври, тарілки, бубон — без хета: там фраза дихає, як і раніше).
 */
export function grooveDrums(notes: PerfNote[]): boolean {
  let n = 0
  for (const x of notes) if (x.line.kit && GROOVE_KEYS.has(x.pitch) && ++n >= 16) return true
  return false
}

/** Детермінований «шум» від числа: −1…1. */
function noise(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return (x - Math.floor(x)) * 2 - 1
}

function qpmAt(tempos: { tick: number; qpm: number }[], tick: number): number {
  let q = tempos[0]?.qpm ?? 96
  for (const t of tempos) {
    if (t.tick > tick) break
    q = t.qpm
  }
  return q
}

/** Мілісекунди → тіки за темпу qpm. */
function msToTicks(ms: number, qpm: number, ppq: number): number {
  return (ms / 60000) * qpm * ppq
}

/** Голоси й інструменти, що «дихають»: хор, смичкові, духові (їм — вдих і зв'язне легато). */
function sustains(program: number): boolean {
  program = baseProgram(program)
  return (program >= 40 && program <= 44) || (program >= 48 && program <= 54) || (program >= 56 && program <= 79) || program === 85
}

/** Фраза: [start, end) у тіках; last — остання у своєму куплеті. */
type Phrase = { start: number; end: number; last: boolean }

/**
 * Межі фраз: кінці складів із розділовим знаком (коми, крапки), паузи провідного голосу
 * від пів долі, фермати, кінці куплетів. Фрази коротші за дві долі приєднуються до попередньої.
 */
function phrasesOf(input: PerfInput): Phrase[] {
  const cuts = new Set<number>()
  for (const n of input.notes) if (n.syl && /[,.;:!?…]\s*[-_]?$/u.test(n.syl)) cuts.add(n.due)
  for (const r of input.rests) if (r.len >= input.beat / 2) cuts.add(r.tick)
  for (const f of input.fermatas) cuts.add(f.tick + f.len)
  const phrases: Phrase[] = []
  for (const p of input.passes) {
    const inside = [...cuts].filter((t) => t > p.start + input.beat && t < p.end - input.beat).sort((a, b) => a - b)
    let from = p.start
    for (const t of inside) {
      if (t - from < 2 * input.beat) continue
      phrases.push({ start: from, end: t, last: false })
      from = t
    }
    if (p.end - from < 2 * input.beat && phrases.length && phrases[phrases.length - 1].end === from) phrases[phrases.length - 1].end = p.end
    else phrases.push({ start: from, end: p.end, last: false })
    phrases[phrases.length - 1].last = true
  }
  return phrases
}

/**
 * Дуга фрази для темпу: у скільки разів довша доля в точці x (0…1) фрази. Пік руху — на третині;
 * на початку до +6 %, наприкінці до +12 % (кінець куплету — +18 %). Friberg 2006, «Phrase arch»,
 * степінь 2; тут м'якше за «+10 % / +20 %» статті — для співу громади.
 */
function stretch(x: number, last: boolean): number {
  const peak = 0.3
  if (x < peak) return 1 + 0.06 * (1 - x / peak) ** 2
  return 1 + (last ? 0.18 : 0.12) * ((x - peak) / (1 - peak)) ** 2
}

/**
 * Застосувати правила до нот (змінює їх) і повернути нову карту темпу.
 * Без нот чи з одним проходом без фраз — лише артикуляція й гучність.
 */
export function perform(input: PerfInput): { tick: number; qpm: number }[] {
  const { notes, ppq, beat } = input
  const tempos = [...input.tempos].sort((a, b) => a.tick - b.tick)
  const phrases = phrasesOf(input)

  // ── Гучність ──
  // Середня висота кожної партії — для «вищі ноти гучніші».
  const mean = new Map<SoundLine, number>()
  const sums = new Map<SoundLine, { s: number; n: number }>()
  for (const n of notes) {
    const a = sums.get(n.line) ?? { s: 0, n: 0 }
    a.s += n.pitch
    a.n++
    sums.set(n.line, a)
  }
  for (const [line, a] of sums) mean.set(line, a.s / Math.max(1, a.n))
  const passes = input.passes.length
  let pi = 0
  const byStart = [...notes].sort((a, b) => a.start - b.start)
  for (const n of byStart) {
    while (pi < phrases.length - 1 && phrases[pi].end <= n.start) pi++
    const ph = phrases[pi]
    let dv = 0
    if (ph && ph.end > ph.start) {
      // По краях фрази — до −3 (≈ −1 дБ), у середині — як записано.
      const x = Math.min(1, Math.max(0, (n.start - ph.start) / (ph.end - ph.start)))
      dv += -3 + 3 * Math.sin(Math.PI * x)
    }
    if (!n.line.kit) {
      // +0,25 дБ на півтон ≈ +0,6 сили удару; не більше ±6.
      dv += Math.max(-6, Math.min(6, 0.6 * (n.pitch - (mean.get(n.line) ?? n.pitch))))
      const qpm = qpmAt(tempos, n.start)
      const ms = ((n.end - n.start) / ppq) * (60000 / qpm)
      if (ms < 200) dv -= 2
      else if (ms >= 1000) dv += 2
    }
    // Останній куплет гімну — повніший.
    if (passes >= 3 && n.pass === passes - 1) dv += 5
    n.velocity = Math.max(1, Math.min(127, n.velocity + dv))
  }

  // ── Артикуляція ──
  const byLine = new Map<SoundLine, PerfNote[]>()
  for (const n of notes) {
    const own = byLine.get(n.line)
    if (own) own.push(n)
    else byLine.set(n.line, [n])
  }
  // Вдих: кінці фраз зі знаком у тексті (усі партії разом); цезура після фермати.
  const up = (ticks: Iterable<number>) => [...new Set(ticks)].sort((a, b) => a - b)
  const breaths = up(notes.filter((n) => n.syl && /[,.;:!?…]\s*[-_]?$/u.test(n.syl)).map((n) => n.due))
  const fermataEnds = up(input.fermatas.map((f) => f.tick + f.len))
  /** Є мить не далі як за tol тіків (список — за зростанням). */
  const near = (sorted: number[], t: number, tol: number) => {
    let lo = 0
    let hi = sorted.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (sorted[mid] < t - tol) lo = mid + 1
      else hi = mid
    }
    return lo < sorted.length && sorted[lo] - t <= tol
  }
  for (const [line, list] of byLine) {
    list.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
    const breathes = sustains(line.program) && !line.kit
    // Висоти, що починаються в кожен тік (акорд) — щоб знайти повторену ноту без перебору.
    const at = new Map<number, Set<number>>()
    for (const m of list) {
      const set = at.get(m.start) ?? new Set<number>()
      set.add(m.pitch)
      at.set(m.start, set)
    }
    let j = 0
    /** Початки нот, що вступають у зв'язній фразі (під кінець попередньої) — без удару. */
    const soften = new Set<number>()
    for (let i = 0; i < list.length; i++) {
      const n = list[i]
      const qpm = qpmAt(tempos, n.start)
      const len = n.end - n.start
      const breath = near(breaths, n.due, beat / 8) && !line.kit
      const afterFermata = !breath && near(fermataEnds, n.due, beat / 8)
      if (breath) {
        // Вдих: до 250 мс, не більше чверті ноти.
        n.end -= Math.min(msToTicks(250, qpm, ppq), len * 0.25)
      } else if (afterFermata) {
        n.end -= len * 0.15
      }
      // Наступна нота тієї самої партії (перша, що починається пізніше).
      if (j <= i) j = i + 1
      while (j < list.length && list[j].start <= n.start) j++
      const next = list[j]
      if (!next) continue
      const samePitch = at.get(next.start)?.has(n.pitch) ?? false
      if (samePitch) {
        // Повторена нота: 35 мс тиші між ними, інакше дві ноти зливаються в одну.
        n.end = Math.min(n.end, next.start - msToTicks(35, qpm, ppq))
      } else if (next.bow && breathes) {
        // Зміна смичка (⊓, V над наступною нотою): ноти не перетікають одна в одну — коротка мить між ними (12 мс),
        // і наступна вступає своєю атакою, а не легато-двійником.
        n.end = Math.min(n.end, next.start - msToTicks(12, qpm, ppq))
      } else if (breath || afterFermata) {
        // Вдих і цезура лишаються і під лігою, і в зв'язному співі.
      } else if (n.legato && breathes && n.end >= next.start - beat / 4) {
        // Легато: ноти з'єднані, наступна вступає під кінець попередньої (до 60 мс).
        n.end = Math.max(n.end, next.start + Math.min(msToTicks(60, qpm, ppq), len * 0.1))
      } else if (n.connect && breathes && n.end >= next.start - beat / 8) {
        // Звичайний спів і смичок (п. 66): нота доходить до наступної з ледь помітним перекриттям
        // (20 мс, не більше 5 % ноти) — без щілини, але й без «змазаних» складів. Однією лінією
        // (варіант Б) — 40 мс (не більше 8 %), і наступна нота вступає м'якше.
        const lap = input.legatoOverlapMs ?? 40
        const overlap = input.legatoLine ? Math.min(msToTicks(lap, qpm, ppq), len * Math.max(0.08, lap / 500)) : Math.min(msToTicks(20, qpm, ppq), len * 0.05)
        n.end = Math.max(n.end, next.start + overlap)
        if (input.legatoLine) soften.add(next.start)
      }
    }
    // М'якший вступ у зв'язній фразі: співак і смичок не «б'ють» кожну ноту наново.
    for (const m of list) if (soften.has(m.start)) m.velocity = Math.max(1, m.velocity - 5)
  }
  // Вступ: мелодія вчасно, решта голосів — на 4–14 мс пізніше (жива, не механічна одночасність).
  const lead = notes.length ? [...byLine.keys()].find((l) => l.role === "S") ?? notes[0].line : null
  for (const n of notes) {
    if (n.line === lead) continue
    const qpm = qpmAt(tempos, n.start)
    const delay = msToTicks(9 + 5 * noise(n.start * 0.37 + n.pitch), qpm, ppq)
    n.start += delay
    n.end = Math.max(n.end + delay, n.start + 1)
  }
  for (const n of notes) n.end = Math.max(n.end, n.start + 1)

  if (!input.rubato || !phrases.length) return tempos
  // Грув ударної установки — темп рівний; лишається тільки сповільнення наприкінці.
  const arch = !grooveDrums(notes)

  // ── Темп: дуга фраз і сповільнення наприкінці ──
  // Контрольні точки: межі фраз, початки нот, зміни темпу партитури й кожна восьма.
  const points = new Set<number>([0])
  for (const t of tempos) points.add(t.tick)
  for (const p of phrases) {
    points.add(p.start)
    points.add(p.end)
  }
  for (let t = 0; t < input.total; t += Math.max(1, Math.round(ppq / 2))) points.add(t)
  const sorted = [...points].filter((t) => t >= 0 && t < input.total).sort((a, b) => a - b)
  // Сповільнення наприкінці: «бігун, що зупиняється» (q = 3), останні дві долі чи 1,5 с.
  const endQpm = qpmAt(tempos, input.total - 1)
  const ritLen = Math.max(2 * beat, msToTicks(1500, endQpm, ppq))
  const ritFrom = Math.max(0, input.total - ritLen)
  const vEnd = 0.65
  const out: { tick: number; qpm: number }[] = []
  let k = 0
  for (const t of sorted) {
    while (k < phrases.length - 1 && phrases[k].end <= t) k++
    const ph = phrases[k]
    let factor = 1
    if (arch && ph && ph.end > ph.start && t >= ph.start && t < ph.end) factor /= stretch((t - ph.start) / (ph.end - ph.start), ph.last)
    if (t >= ritFrom) {
      const x = (t - ritFrom) / Math.max(1, input.total - ritFrom)
      factor *= Math.cbrt(1 + (vEnd ** 3 - 1) * x)
    }
    out.push({ tick: t, qpm: qpmAt(tempos, t) * factor })
  }
  return out
}

/** Орган (GM 16–23: трубний, електроорган, фісгармонія, акордеон… — клавішні без згасання). */
export function organInstrument(program: number): boolean {
  const p = baseProgram(program)
  return p >= 16 && p <= 20
}

/** Фортепіано й клавішні з педаллю (GM 0–7). */
export function pedalInstrument(program: number): boolean {
  const p = baseProgram(program)
  return p >= 0 && p <= 7
}

/** Що ще потрібно педалі, крім нот самого фортепіано. */
export type PedalContext = {
  /**
   * Ноти інших партій (без ударних). Поки фортепіано мовчить, його акорд звучить під педаллю — доти, доки інша
   * партія не заграє звук не з цього акорду: тоді педаль знімається, інакше стара гармонія гула б під новою.
   */
  others?: PerfNote[]
  /** Такти (тіки): у довгій тиші педаль тримається щонайбільше такт (не менше 2 с і не довше 4 с). */
  bars?: { start: number; end: number }[]
  /** Педаль у паузах (власник 25.11). false — як до того: знята там, де скінчились ноти. */
  rests?: boolean
}

/**
 * Педаль сама, коли в нотах її не позначено (журнал, п. 60: «гра інструментів за правилами»), — лише ввімкнена
 * вручну, кнопкою «Педаль» програвача (toMidi `pedal`). Власник 25.11: «педаль має бути не скрізь, а лише там, де
 * вона передбачена, або за ручним увімкненням» — типово педаль звучить тільки там, де її позначено в нотах.
 * Піаніст у гімні й пісні тримає педаль і міняє її з гармонією — «запізнена» педаль: відпустити на
 * ударі нового акорду й натиснути знову за 50 мс (звуки попереднього акорду гаснуть, нового —
 * лишаються). Нова гармонія — інший бас серед того, що звучить, або щонайменше два нові звуки
 * (прохідна нота мелодії над витриманим акордом педаль не міняє). Партія, де більшість нот коротка
 * (стакато), — без педалі.
 *
 * Пауза (нічого не звучить довше пів долі): піаніст знімає з клавіш руки, а не педаль — останній акорд
 * звучить у паузі й згасає сам, а педаль міняється з першим новим акордом. Власник 25.11: «у паузах має
 * звучати остання нота (протягування педаллю), а в нас звук просто завмирає в тиші» — до того педаль
 * знімалась там, де скінчились ноти. Раніше, посеред паузи, педаль знімається, коли:
 * - ноти перед паузою зіграно коротко (стакато) чи з навмисною перервою (цезура, знак вдиху) — разом із ними;
 * - інша партія заграла звук не з цього акорду — у ту мить;
 * - тиша довша за такт (щонайменше 2 с, щонайбільше 4 с) — через такт: далі тиша, як написано.
 * notes — усі рядки однієї партії (обидві руки): педаль у фортепіано одна.
 */
export function autoPedal(
  notes: PerfNote[],
  tempos: { tick: number; qpm: number }[],
  ppq: number,
  beat: number,
  ctx: PedalContext = {},
): { tick: number; kind: "d" | "u" }[] {
  const list = [...notes].sort((a, b) => a.start - b.start)
  if (list.length < 8) return []
  const isShort = (n: PerfNote) => n.due > n.start && (n.end - n.start) / (n.due - n.start) < 0.6
  const short = list.filter(isShort).length
  if (short > list.length * 0.5) return []
  const others = (ctx.others ?? []).filter((n) => n.end > n.start).sort((a, b) => a.start - b.start)
  // Акорди: ноти, що починаються майже разом (виконавець зсуває голоси на мілісекунди).
  const groups: { start: number; notes: PerfNote[] }[] = []
  for (const n of list) {
    const g = groups[groups.length - 1]
    if (g && n.start - g.start <= beat / 8) g.notes.push(n)
    else groups.push({ start: n.start, notes: [n] })
  }
  const out: { tick: number; kind: "d" | "u" }[] = []
  let down = false
  let bass = -1
  let classes = new Set<number>()
  let soundingUntil = 0
  /** Ноти, що скінчились останніми (у мить soundingUntil): як їх зіграно, так і кінчається педаль у паузі. */
  let lastNotes: PerfNote[] = []
  let from = 0
  let otherFrom = 0
  /** Де зняти педаль у паузі, що почалась у soundingUntil і триває до next; null — тримати до нового акорду. */
  const liftIn = (next: number): number | null => {
    if (ctx.rests === false || lastNotes.some((n) => isShort(n) || n.stop)) return soundingUntil
    let lift: number | null = null
    // Довга тиша — такт (2–4 с) звучить, далі педаль знято.
    const qpm = qpmAt(tempos, soundingUntil)
    const bar = ctx.bars?.find((b) => b.start <= soundingUntil && soundingUntil < b.end)
    const cap = Math.min(Math.max(bar ? bar.end - bar.start : beat * 4, msToTicks(2000, qpm, ppq)), msToTicks(4000, qpm, ppq))
    if (next - soundingUntil > cap) lift = soundingUntil + cap
    // Інша партія заграла звук не з акорду, що тримає педаль (новий акорд самого фортепіано — педаль міняє сам).
    const until = lift ?? next - beat / 8
    while (otherFrom < others.length && others[otherFrom].start <= soundingUntil) otherFrom++
    for (let i = otherFrom; i < others.length && others[i].start < until; i++) {
      if (!classes.has(others[i].pitch % 12)) {
        lift = others[i].start
        break
      }
    }
    return lift === null ? null : Math.round(lift)
  }
  for (const g of groups) {
    const lag = msToTicks(50, qpmAt(tempos, g.start), ppq)
    // Пауза: нічого не звучить довше пів долі — педаль тримає останній акорд або знята (liftIn).
    if (down && g.start - soundingUntil > beat / 2) {
      const lift = liftIn(g.start)
      if (lift !== null) {
        out.push({ tick: lift, kind: "u" })
        down = false
      }
    }
    // Що звучить у мить акорду (за нотами, з витриманими): бас і звуки гармонії.
    while (from < list.length && list[from].due <= g.start - beat / 8) from++
    const sounding = list.slice(from).filter((n) => n.start <= g.start + beat / 8 && n.due > g.start)
    const low = Math.min(...sounding.map((n) => n.pitch))
    const attacked = new Set(g.notes.map((n) => n.pitch % 12))
    if (!down) {
      out.push({ tick: g.start + lag, kind: "d" })
      down = true
      bass = low
      classes = new Set(sounding.map((n) => n.pitch % 12))
    } else {
      const fresh = [...attacked].filter((c) => !classes.has(c)).length
      if (low !== bass || fresh >= 2) {
        out.push({ tick: g.start, kind: "u" }, { tick: g.start + lag, kind: "d" })
        bass = low
        classes = new Set(sounding.map((n) => n.pitch % 12))
      } else for (const c of attacked) classes.add(c)
    }
    const ends = Math.max(...g.notes.map((n) => n.due))
    if (ends > soundingUntil) {
      soundingUntil = ends
      lastNotes = g.notes.filter((n) => n.due === ends)
    } else if (ends === soundingUntil) lastNotes = [...lastNotes, ...g.notes.filter((n) => n.due === ends)]
  }
  if (down) out.push({ tick: soundingUntil, kind: "u" })
  return out
}
