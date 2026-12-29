/**
 * Механіка клавішних (29.12.2026; власник 28.12: «не вижу обновленных инструментов гитар и клавишных»): що чути, коли
 * клавішу ВІДПУСКАЮТЬ. На справжньому роялі клавіша з молоточком падає на місце, струна відгукується під демпфером, педаль
 * піднімає й опускає всі демпфери разом. Записи нот цього не мають — нота просто зникала. Тут — ці самі звуки, записані на
 * тих самих інструментах (tools/sound/real/keymech.py); жодного синтезу.
 *
 * Замір «вухом» на 30 уривках справжніх концертів (ті самі ноти, сили й педаль, грає цей самий код; tools/sound/ear/README.md):
 * імовірність «живе» у рояля — 0,39 без механіки й 0,57 з нею (самі концерти — 0,65), відстань до живого запису — 0,122 і
 * 0,094; у піаніно — 0,73 → 0,78, у рояля Kawai — 0,59 → 0,62.
 *
 * У форматі банків (SF2) «звуку відпускання» немає, тому це окремі короткі ноти на своїх каналах рядка: пишуться в MIDI
 * програвача й звуку у файл (midi.ts), а у файл MIDI для інших програм — ні (techniques: false).
 */

/** Звук відпускання: пресет, клавіші, які він має, і чим він тихший — разом із силою удару й довжиною ноти. */
type Release = {
  /** Банк × 1000 + програма (як у всіх варіантів, instruments.ts VARIANT_STEP). */
  program: number
  lo: number
  hi: number
  /** Частка сили удару: 1 — тихішає так само, як нота, 0,8 — менше (клавіша стукає й після тихої ноти). */
  track: number
  /** На скільки дБ тихішає за кожну секунду, що нота звучала (струна тим часом гасла). */
  decay: number | ((key: number) => number)
  /** Ще на стільки дБ тихіше після зовсім тихого удару. */
  soft?: number
}

export type KeyMechanics = {
  /** Програма, під якою файл механіки стоїть у NOTA_OVERLAYS. */
  file: number
  /** Клавіша повертається на місце — щойно її відпустили, хоч би й під педаллю. */
  key?: Release
  /** Струна під демпфером — коли демпфер справді ліг: клавішу відпущено й педаль не тримає. */
  ring?: Release
  /** Педаль: пресет і його клавіші — записи натискання й відпускання (чергуються). */
  pedal?: { program: number; down: number[]; up: number[] }
}

/** Рояль Salamander (Yamaha C5): стук кожної клавіші, відгук струн, педаль — записи самого набору. */
const SALAMANDER: KeyMechanics = {
  file: 25000,
  key: { program: 25000, lo: 21, hi: 108, track: 0.82, decay: 2 },
  ring: { program: 26000, lo: 21, hi: 88, track: 0.92, decay: (key) => (key < 29 ? 6 : key < 38 ? 7 : key < 50 ? 8 : 9), soft: 8 },
  pedal: { program: 25000, down: [1, 2], up: [3, 4] },
}
/** Піаніно Knight: у записах відпускання стук і струна разом. */
const KNIGHT: KeyMechanics = {
  file: 27000,
  ring: { program: 27000, lo: 21, hi: 108, track: 1, decay: 2 },
  pedal: { program: 27000, down: [1, 2, 3, 4], up: [5, 6, 7, 8] },
}
/** Рояль Kawai: те саме, три записані сили; педаль у наборі не записано. */
const KAWAI: KeyMechanics = { file: 28000, ring: { program: 28000, lo: 21, hi: 88, track: 1, decay: 4 } }
/** Клавесин: стрибунець вертається повз струну — однаково гучно, хоч би як довго тримали. Регістри 8′, 4′ і обидва. */
const harpsichord = (program: number): KeyMechanics => ({ file: 25006, ring: { program, lo: 29, hi: 84, track: 1, decay: 0 } })

/** Інструмент (програма рядка) → його механіка. Попередні записи (7000, 5000…) — без неї, як і звучали. */
export const KEY_MECHANICS: Readonly<Record<number, KeyMechanics>> = {
  0: SALAMANDER,
  1: SALAMANDER,
  2000: KNIGHT,
  3000: KAWAI,
  6: harpsichord(25006),
  2006: harpsichord(26006),
  3006: harpsichord(27006),
}

const FILES: ReadonlySet<number> = new Set(Object.values(KEY_MECHANICS).map((m) => m.file))
/** Чи це номер файла механіки в NOTA_OVERLAYS (не інструмент: у списках йому не місце). */
export const isMechanics = (program: number): boolean => FILES.has(program)

/** Пресети механіки — по одному на канал. */
const presetsOf = (m: KeyMechanics): number[] => [...new Set([m.key?.program, m.ring?.program, m.pedal?.program].filter((p) => p !== undefined))]

/**
 * Канали механіки рядка. Свої канали їй не потрібні: два канали записаного вібрато (midi.ts soundLines, AUTO_TECHNIQUES) є в
 * кожного рядка, а клавішні вібрато не мають. Забракло каналів (великий склад) — рядок грає без механіки.
 */
export function mechanicsChannels(line: { kit?: boolean; techChannels?: { vib?: number; vibleg?: number } }, program: number): { channel: number; program: number; file: number }[] {
  const m = line.kit ? undefined : KEY_MECHANICS[program]
  if (!m) return []
  const channels = [line.techChannels?.vib, line.techChannels?.vibleg]
  return presetsOf(m).flatMap((p, i) => (channels[i] === undefined ? [] : [{ channel: channels[i], program: p, file: m.file }]))
}

/** Зіграна нота: клавіша, сила, натискання й відпускання (тіки). */
export type Struck = { key: number; velocity: number; on: number; off: number }
/** Права (64) і середня (66) педалі партії: тік, униз чи вгору. */
export type PedalMove = { tick: number; cc: 64 | 66; down: boolean }
/** Звук механіки: пресет, клавіша, сила; until — до якого тіку звучить (без нього — весь запис). */
export type MechanicsSound = { program: number; tick: number; key: number; velocity: number; until?: number }

type Span = { from: number; to: number }

/** Проміжки, коли педаль натиснуто; не відпущено до кінця — to = Infinity. */
function spans(moves: readonly PedalMove[], cc: 64 | 66): Span[] {
  const out: Span[] = []
  // В одну мить педаль спершу відпускають, а тоді натискають (зміна педалі), — як у подіях MIDI.
  for (const m of moves.filter((x) => x.cc === cc).sort((a, b) => a.tick - b.tick || Number(a.down) - Number(b.down))) {
    const last = out[out.length - 1]
    const open = last && last.to === Infinity
    if (m.down && !open) out.push({ from: m.tick, to: Infinity })
    else if (!m.down && open) last.to = m.tick
  }
  return out
}

/** Проміжок педалі, у який потрапляє ця мить (проміжки — за часом і не перетинаються). */
function around(list: readonly Span[], tick: number): Span | undefined {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid].from < tick) lo = mid + 1
    else hi = mid
  }
  const span = list[lo - 1]
  return span && tick < span.to ? span : undefined
}

/** Тихіше за це (дБ) — уже не чути: голос синтезатора не займаємо. */
const INAUDIBLE = 26
/** Струну вдарено знову раніше, ніж демпфер ліг на неї (мс), — відгуку немає. */
const RESTRIKE_MS = 80

function strength(r: Release, key: number, velocity: number, seconds: number): number {
  const rate = typeof r.decay === "number" ? r.decay : r.decay(key)
  const drop = Math.max(0, seconds) * rate
  if (drop > INAUDIBLE) return 0
  const soft = (r.soft ?? 0) * Math.min(1, Math.max(0, (52 - velocity) / 14))
  // Гучність у банку від сили удару — 40·lg(v/127) дБ.
  return Math.round(127 * (velocity / 127) ** r.track * 10 ** (-(drop + soft) / 40))
}

/**
 * Звуки механіки для зіграних нот рядка. moves — педалі партії (діють на струни всіх її рядків); шум самої педалі — раз на
 * партію, тож pedal: true — лише одному її рядкові.
 */
export function mechanicsSounds(m: KeyMechanics, struck: readonly Struck[], moves: readonly PedalMove[], toSec: (tick: number) => number, pedal: boolean): MechanicsSound[] {
  const out: MechanicsSound[] = []
  const sustain = spans(moves, 64)
  const sostenuto = spans(moves, 66)
  const put = (r: Release, s: Struck, tick: number) => {
    if (s.key < r.lo || s.key > r.hi) return
    const velocity = strength(r, s.key, s.velocity, toSec(tick) - toSec(s.on))
    if (velocity > 0) out.push({ program: r.program, tick, key: s.key, velocity: Math.min(127, velocity) })
  }
  /**
   * Коли на струну ляже демпфер: клавішу відпущено, а педаль уже не тримає. Середня педаль тримає лише ті струни, чиї клавіші
   * були натиснуті, коли її брали.
   */
  const damped = (s: Struck): number => {
    let at = s.off
    for (;;) {
      const held = around(sustain, at) ?? sostenuto.find((p) => s.on <= p.from && p.from <= s.off && at < p.to)
      if (!held) return at
      at = held.to
    }
  }
  const next = new Map<number, number>()
  for (const s of [...struck].sort((a, b) => b.on - a.on)) {
    const again = next.get(s.key) ?? Infinity
    if (s.on < again) next.set(s.key, s.on)
    if (m.key) put(m.key, s, s.off)
    if (!m.ring) continue
    const at = damped(s)
    if (at === Infinity || (again !== Infinity && toSec(again) - toSec(at) < RESTRIKE_MS / 1000)) continue
    put(m.ring, s, at)
  }
  if (pedal && m.pedal) {
    const { program, down, up } = m.pedal
    sustain.forEach((p, i) => {
      out.push({ program, tick: p.from, key: down[i % down.length], velocity: 127, until: p.to })
      if (p.to !== Infinity) out.push({ program, tick: p.to, key: up[i % up.length], velocity: 127 })
    })
  }
  return out.sort((a, b) => a.tick - b.tick || a.key - b.key)
}
