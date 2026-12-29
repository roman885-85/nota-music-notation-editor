/**
 * Щипкові «живими нотами»: гітара складається зі справжніх ударів живих гітаристів. Смичок і духові (engine.ts) тягнуть
 * ноту, і довжину їй можна добрати з того самого запису; струна після щипка лише згасає, а в акорді шість струн узято
 * одним рухом руки — тому тут інший рушій:
 *
 *  - запис виконання розкладено по струнах (tools/sound/live/guitar_stems.py: частки звуку мікрофона — за датчиком
 *    кожної струни; усі шість разом — точно той самий запис), і нота пакета — одна струна одного удару;
 *  - для акорду береться цілий удар: справжній бій із його розбіжністю струн, силою й тембром. Чого в тому ударі немає —
 *    окремою нотою того самого гітариста; зайві струни просто не беруться;
 *  - нота дзвенить, як дзвеніла в записі; глушиться раніше — власним глушінням тієї самої ноти (палець на струні); має
 *    дзвеніти довше, ніж гітарист її тримав, — далі звучить справжнє згасання довшої ноти тієї самої струни.
 *
 * Нічого не синтезується: лише вибір, стик і зміна висоти на кілька центів (або на тон, коли такої ноти ніхто не зіграв).
 */
import { splineResample } from "./dsp"
import { REC_SR, type Source, type Target } from "./engine"

/** Нота однієї струни з живого виконання (tools/sound/live/guitar_units.py). Миті — секунди запису. */
export type Pluck = {
  /** Запис у пакеті (струна одного виконання). */
  rec: number
  /** Виконання й гітарист: усередині твору вони не мають мінятися. */
  take: number
  grp: string
  /** Струна: 0 — найнижча (у пакеті без струн — завжди 0). */
  str: number
  p: number
  /** Удар; доки струна дзвенить; кінець разом із глушінням; чи глушив її гітарист (а не наступний удар). */
  hit: number
  hold: number
  e: number
  cut: boolean
  /** Своє місце перед ударом (від g0) і після ноти (до g1): пальці переходять по струні, медіатор, кімната. */
  g0: number
  g1: number
  /** Гучність удару в записі, дБ, і гучність самого запису. */
  lev: number
  base: number
  /** Стрій ноти й гітари, центи; наскільки висота ходить (підтяжка, вібрато). */
  tune: number
  tune0: number
  slide: number
  /** Частка звуку самої ноти; різкість щипка, дБ (мала — hammer-on, pull-off). */
  pure: number
  jump: number
  /** Удар: номер (спільний для його струн), скільки струн, коли зачеплено цю (с від першої), напрям (1 — від басів). */
  strum: number
  n: number
  off: number
  dir: number
}

/** Нота партії. Струна — номер голосу (choose), решта — як цю ноту беруть. */
export type PluckTarget = Target & {
  /** Лівою рукою, без щипка (hammer-on, pull-off, кінець слайду). */
  soft?: boolean
  /** Удар угору (від тонких струн). */
  up?: boolean
  /** Вібрато пальцем: береться нота, яку гітарист справді хитав. */
  vib?: boolean
  /** Хід висоти: [с від початку ноти, півтони] — підтяжка, слайд. */
  bend?: [number, number][]
}

export type PluckOptions = {
  /** Частота виходу. */
  SR: number
  /** Сила ноти → дБ (0 — як звичайно грали). */
  dyn: (v: number) => number
  /** Звичайна гучність ноти: [струна][скільки струн в ударі − 1], дБ від гучності запису. */
  typ: number[][]
  /** Голоси партії — струни гітари (0 — найнижча); ні — просто голоси (бас-гітара, один музикант). */
  strings: boolean
}

/** Як вибирати: ціни підібрано на тих самих нотах, що їх грали живі гітаристи (tools/sound/live/README.md, «Гітара»). */
export const PLUCK = {
  /** Півтон зсуву (найбільший зсув — тон, SHIFTS). */
  tau: 2.5,
  /** Нота акорду, якої в ударі немає. */
  miss: 13,
  /** Інше виконання; інший гітарист; наступний удар того самого виконання — дешевше. */
  rec: 0.6,
  mix: 4,
  succ: 2.5,
  /**
   * Той самий удар удруге: одразу — дорого, за span с — майже даром. Акорди пісні повторюються, і з ціною 5 (29.12)
   * 7–34 % нот поверталися раніше ніж за 10 с — це вже чути як семпл; з 16 — 0–8 %, а «вухо» чує не гірше (variety.ts).
   */
  again: 16,
  span: 30,
  /** Різна кількість струн в ударі; інша струна тієї самої висоти; інший напрям. */
  size: 0.35,
  other: 1.2,
  way: 0.8,
  /** Скільки ударів розглядати на акорд. */
  top: 48,
  /** Наскільки зводити гучність удару до потрібної (0…1). */
  norm: 0.6,
  /** Частка власної інтонації гітариста. */
  own: 0.5,
}

const log2 = Math.log2
/** Зсуви висоти, від найменшого. */
const SHIFTS = [0, -1, 1, -2, 2]
const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x))
/** Скільки струна дзвенить від удару, с. */
const ring = (u: Pluck): number => Math.max(0.02, u.hold - u.hit)

/**
 * Ноти пакета, розкладені на удари. Вибір (choose) перебирає тисячі ударів на кожен акорд, тож усе, що про ноту відомо
 * наперед, лежить готовими числами в рядках: ноти одного удару — поспіль (from[i] … from[i + 1]).
 */
export class PluckCorpus {
  readonly strums: Pluck[][] = []
  /** Клавіша → удари, де вона є; клавіша → ноти (номери в flat). */
  readonly has = new Map<number, number[]>()
  readonly by = new Map<number, number[]>()
  readonly flat: Pluck[]
  readonly from: Int32Array
  readonly key: Int16Array
  /** log2 довжини звучання; ціна того, що в ноті не так саме по собі (чужий звук, стрій); хід висоти; м'який щипок. */
  readonly long: Float64Array
  readonly flaw: Float64Array
  readonly walk: Float64Array
  readonly dull: Float64Array
  /** Виконання, гітарист і номер кожного удару. */
  readonly take: Int32Array
  readonly man: Int32Array
  readonly no: Int32Array

  constructor(readonly units: Pluck[]) {
    const at = new Map<number, number>()
    for (const u of units) {
      let i = at.get(u.strum)
      if (i === undefined) at.set(u.strum, (i = this.strums.push([]) - 1))
      this.strums[i].push(u)
      const h = this.has.get(u.p)
      if (!h) this.has.set(u.p, [i])
      else if (h[h.length - 1] !== i) h.push(i)
    }
    this.flat = this.strums.flat()
    const nums = (f: (u: Pluck) => number): Float64Array => Float64Array.from(this.flat, f)
    this.key = Int16Array.from(this.flat, (u) => u.p)
    this.long = nums((u) => log2(ring(u)))
    this.flaw = nums((u) => Math.min(8, 50 * Math.max(0, 0.93 - u.pure)) + Math.min(6, 0.08 * Math.max(0, Math.abs(u.tune - u.tune0) - 12)))
    this.walk = nums((u) => Math.min(6, 0.03 * Math.max(0, u.slide - 25)))
    this.dull = nums((u) => (1.5 * Math.max(0, 9 - u.jump)) / 9)
    this.flat.forEach((u, k) => push(this.by, u.p, k))
    this.from = new Int32Array(this.strums.length + 1)
    this.strums.forEach((q, i) => (this.from[i + 1] = this.from[i] + q.length))
    const men = [...new Set(units.map((u) => u.grp))]
    this.take = Int32Array.from(this.strums, (q) => q[0].take)
    this.man = Int32Array.from(this.strums, (q) => men.indexOf(q[0].grp))
    this.no = Int32Array.from(this.strums, (q) => q[0].strum)
  }
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const a = m.get(k)
  if (a) a.push(v)
  else m.set(k, [v])
}

/** Нота акорду: ціль, її струна, гучність проти звичайної, log2 довжини. */
type Want = { n: PluckTarget; str: number; rel: number; long: number }

/** Скільки коштує взяти ноту k (на tau півтонів вище) за потрібну; rel — її гучність проти звичайної. */
function cost(w: Want, C: PluckCorpus, k: number, tau: number, rel: number, strings: boolean): number {
  const u = C.flat[k]
  const spare = C.long[k] - w.long
  let z = PLUCK.tau * Math.abs(tau) + C.flaw[k]
  z += spare < 0 ? Math.min(12, -5 * spare) : 0.3 * spare
  z += w.n.vib ? Math.min(3, 0.05 * Math.max(0, Math.abs(u.slide - 45) - 20)) : C.walk[k]
  z += w.n.soft ? 0.15 * Math.max(0, u.jump - 8) : C.dull[k]
  z += 0.06 * Math.abs(rel - w.rel)
  if (strings) z += PLUCK.other * Math.abs(u.str - w.str)
  if (w.n.up !== undefined && u.dir) z += (u.dir < 0) === w.n.up ? 0 : PLUCK.way
  return z
}

/** Вибрана нота: чия, на скільки півтонів угору, чи з удару, що веде акорд. */
export type Taken = { want: PluckTarget; str: number; u: Pluck; tau: number; lead: boolean; at: number; gain: number }

/** Удар i на tau півтонів вище; take — номер його ноти (flat) для кожної ноти акорду, −1 — у ньому такої немає. */
type Candidate = { z: number; i: number; tau: number; take: number[] }

/**
 * Вибір для всієї партії: voices — ноти кожної струни (0 — найнижча; без струн — голоси). Акорд — ноти, що починаються
 * разом (до together с). Спершу Вітербі по ударах: який живий удар найближчий до акорду і як добре він іде за
 * попереднім (те саме виконання, той самий гітарист, справжнє продовження, не той самий удар удруге); далі ноти, яких в
 * ударі немає, — окремими нотами. extra — доплата за удар, що вже звучить в іншій партії.
 */
export function choose(voices: PluckTarget[][], C: PluckCorpus, o: PluckOptions, together = 0.02, extra?: (u: Pluck, n: PluckTarget) => number): Taken[] {
  const all: Want[] = []
  voices.forEach((list, s) => list.forEach((n) => all.push({ n, str: s, rel: o.dyn(n.v ?? 68), long: log2(Math.max(0.05, n.d)) })))
  all.sort((a, b) => a.n.t - b.n.t || a.str - b.str)
  const chords: Want[][] = []
  for (const w of all) {
    const g = chords[chords.length - 1]
    if (g && w.n.t - g[0].n.t <= together && !g.some((x) => x.str === w.str)) g.push(w)
    else chords.push([w])
  }
  if (!chords.length || !C.units.length) return []
  const typ = (s: number, n: number): number => o.typ[o.strings ? s : 0]?.[Math.min(n, 6) - 1] ?? 0
  /** Гучність удару цієї ноти проти звичайної для її струни й такого удару. */
  const relOf = (u: Pluck): number => u.lev - u.base - typ(u.str, u.n)
  const rel = Float64Array.from(C.flat, relOf)
  const price = (w: Want, k: number, tau: number): number => cost(w, C, k, tau, rel[k], o.strings)

  // ── кандидати на кожен акорд; той самий акорд такої самої довжини шукаємо раз ──
  const seen = new Map<string, Candidate[]>()
  /** Скільки нот акорду має удар — за один зсув висоти; mark — чи лічено вже для цього зсуву. */
  const count = new Uint8Array(C.strums.length)
  const mark = new Int32Array(C.strums.length)
  let turn = 0
  const cand = chords.map((K): Candidate[] => {
    const key = K.map((w) => `${w.str}:${w.n.p}:${Math.round(4 * w.long)}:${Math.round(w.rel)}:${w.n.soft ? 1 : 0}${w.n.vib ? 1 : 0}${w.n.up === undefined ? "" : +w.n.up}`).join(" ")
    const done = seen.get(key)
    if (done) return done
    /** Найдешевші удари за зростанням ціни; дорожчий за останній з top — не дивимось. */
    const L: Candidate[] = []
    let limit = Infinity
    const look = (i: number, tau: number): void => {
      const a = C.from[i]
      const b = C.from[i + 1]
      let z = PLUCK.size * Math.abs(b - a - K.length)
      const take: number[] = []
      for (const w of K) {
        let best = PLUCK.miss
        let got = -1
        for (let k = a; k < b; k++) {
          if (C.key[k] + tau !== w.n.p || take.includes(k)) continue
          const c = price(w, k, tau)
          if (c < best) {
            best = c
            got = k
          }
        }
        z += best
        take.push(got)
        if (z >= limit) return
      }
      if (take.every((k) => k < 0)) return
      let at = L.length
      while (at > 0 && L[at - 1].z > z) at--
      L.splice(at, 0, { z, i, tau, take })
      if (L.length > PLUCK.top) L.pop()
      if (L.length === PLUCK.top) limit = L[L.length - 1].z
    }
    for (const tau of SHIFTS) {
      turn++
      const met: number[] = []
      for (const w of K)
        for (const i of C.has.get(w.n.p - tau) ?? []) {
          if (mark[i] !== turn) {
            mark[i] = turn
            count[i] = 0
            met.push(i)
          }
          count[i]++
        }
      // Спершу удари, де є всі ноти: після них решта здебільшого вже задорога, і рахувати її не треба.
      for (let have = K.length; have > 0; have--) {
        const least = PLUCK.miss * (K.length - have) + PLUCK.tau * Math.abs(tau) * have
        if (least >= limit) break
        for (const i of met) if (count[i] === have && least + PLUCK.size * Math.abs(C.from[i + 1] - C.from[i] - K.length) < limit) look(i, tau)
      }
    }
    if (!L.length) L.push({ z: 50, i: -1, tau: 0, take: K.map(() => -1) })
    seen.set(key, L)
    return L
  })

  // ── Вітербі по ударах ──
  const own = (j: number, c: Candidate): number => {
    if (!extra) return c.z
    let z = c.z
    c.take.forEach((k, a) => {
      if (k >= 0) z += extra(C.flat[k], chords[j][a].n)
    })
    return z
  }
  let sum = cand[0].map((c) => own(0, c))
  const back: Int32Array[] = []
  /** Рядок удару в таблиці was; −1 — серед кандидатів цього акорду його немає. */
  const row = new Int32Array(C.strums.length).fill(-1)
  const was = new Float64Array(PLUCK.top * PLUCK.top)
  for (let j = 1; j < cand.length; j++) {
    const A = cand[j]
    const B = cand[j - 1]
    const T = chords[j][0].n.t
    // Коли кожен шлях (стовпець) востаннє брав удари цього акорду (рядки).
    let rows = 0
    for (const c of A) if (c.i >= 0 && row[c.i] < 0) row[c.i] = rows++
    was.fill(-Infinity)
    for (let b = 0; b < B.length; b++)
      for (let k = j - 1, s = b; k >= 0; k--) {
        const t = chords[k][0].n.t
        if (T - t >= PLUCK.span) break
        const { i } = cand[k][s]
        if (i >= 0 && row[i] >= 0) {
          const q = row[i] * PLUCK.top + b
          if (was[q] < t) was[q] = t
        }
        if (k) s = back[k - 1][s]
      }
    const next = new Array<number>(A.length)
    const from = new Int32Array(A.length)
    for (let a = 0; a < A.length; a++) {
      const ca = A[a]
      const { i } = ca
      let best = Infinity
      let at = 0
      for (let b = 0; b < B.length; b++) {
        const cb = B[b]
        const h = cb.i
        let z = sum[b]
        if (i < 0 || h < 0) z += PLUCK.rec
        else {
          if (C.take[i] !== C.take[h]) z += PLUCK.rec
          else if (C.no[i] === C.no[h] + 1 && ca.tau === cb.tau) z -= PLUCK.succ
          if (C.man[i] !== C.man[h]) z += PLUCK.mix
        }
        if (i >= 0) {
          const t = was[row[i] * PLUCK.top + b]
          if (t > -Infinity) z += PLUCK.again * Math.max(0, 1 - (T - t) / PLUCK.span) + 0.5
        }
        if (z < best) {
          best = z
          at = b
        }
      }
      next[a] = best + own(j, ca)
      from[a] = at
    }
    for (const c of A) if (c.i >= 0) row[c.i] = -1
    back.push(from)
    sum = next
  }
  let k = 0
  for (let a = 1; a < sum.length; a++) if (sum[a] < sum[k]) k = a
  const path = new Int32Array(cand.length)
  for (let j = cand.length - 1; j >= 0; j--) {
    path[j] = k
    if (j) k = back[j - 1][k]
  }

  // ── ноти: з удару; чого в ньому немає — окремо ──
  const out: Taken[] = []
  const recent = new Map<number, number>()
  chords.forEach((K, j) => {
    const c = cand[j][path[j]]
    const first0 = c.i >= 0 ? C.strums[c.i][0] : null
    const t0 = K[0].n.t
    const got: Taken[] = []
    K.forEach((w, a) => {
      let k = c.take[a]
      let tau = c.tau
      const lead = k >= 0
      if (!lead) {
        let best = Infinity
        for (const s of SHIFTS) {
          for (const v of C.by.get(w.n.p - s) ?? []) {
            let z = price(w, v, s)
            if (z >= best) continue
            const u = C.flat[v]
            z += PLUCK.size * Math.abs(u.n - K.length)
            if (first0) z += (u.take === first0.take ? 0 : PLUCK.rec) + (u.grp === first0.grp ? 0 : PLUCK.mix)
            const t = recent.get(v)
            if (t !== undefined) z += PLUCK.again * Math.max(0, 1 - (t0 - t) / PLUCK.span) + 0.5
            if (extra) z += extra(u, w.n)
            if (z < best) {
              best = z
              k = v
              tau = s
            }
          }
        }
        // такої висоти ніхто не грав і на тон убік — найближча, що є
        for (let r = 3; r < 25 && k < 0; r++)
          for (const s of [r, -r])
            for (const v of C.by.get(w.n.p - s) ?? [])
              if (k < 0 || price(w, v, s) < price(w, k, tau)) {
                k = v
                tau = s
              }
        if (k < 0) return
      }
      recent.set(k, t0)
      got.push({ want: w.n, str: w.str, u: C.flat[k], tau, lead, at: 0, gain: 0 })
    })
    // Мить: струни удару — з їхньою справжньою розбіжністю; решта — там, де рука зачепила б цю струну.
    const lead = got.filter((g) => g.lead)
    const first = Math.min(...lead.map((g) => g.u.off))
    let slope = 0
    let mid = 0
    if (lead.length > 1) {
      const ms = lead.reduce((s, g) => s + g.str, 0) / lead.length
      const mo = lead.reduce((s, g) => s + g.u.off, 0) / lead.length
      const vs = lead.reduce((s, g) => s + (g.str - ms) ** 2, 0)
      slope = vs ? lead.reduce((s, g) => s + (g.str - ms) * (g.u.off - mo), 0) / vs : 0
      mid = mo - slope * ms
    }
    /**
     * Наскільки підняти ноту: зводимо (norm) силу удару до написаної, а звичайну гучність такого удару — до звичайної
     * для акорду з K.length струн. На всі струни удару — одна поправка: їхнє співвідношення лишається, як зіграно.
     */
    const lift = (g: Taken): number => -PLUCK.norm * (relOf(g.u) - o.dyn(g.want.v ?? 68)) + typ(g.str, K.length) - typ(g.u.str, g.u.n)
    const whole = lead.length ? lead.reduce((s, g) => s + lift(g), 0) / lead.length : 0
    for (const g of got) {
      const chord = K.length > 1
      const off = !chord || !lead.length ? 0 : g.lead ? g.u.off - first : lead.length > 1 ? clamp(mid + slope * g.str - first, 0, 0.05) : 0
      g.at = (chord ? t0 : g.want.t) + off
      g.gain = (g.lead ? whole : lift(g)) - g.u.base
      out.push(g)
    }
  })
  return out
}

/** Шматок запису в ноті: з якої миті запису, від якої до якої секунди ноти, з яким зсувом висоти. */
type Piece = { u: Pluck; src: number; from: number; to: number; ratio: number }
type Event = {
  g: Taken
  /** Перший відлік виходу й довжина. */
  p0: number
  len: number
  /** Скільки секунд перед ударом. */
  pre: number
  pieces: Piece[]
  /** Згасання на початку й у кінці, с; стик шматків, с. */
  fi: number
  fo: number
  lo: number
  hi: number
}

const JOIN = 0.024
/** Гучність, до якої зводиться звичайна нота, дБ (К): далі — поправка пакета (LivePack.gain). */
export const PLUCK_LEVEL = -32

/** Партія гітари (усі струни разом) — той самий спосіб роботи, що в Part (engine.ts): needs → spans → range. */
export class PluckPart {
  private readonly ev: Event[]
  private readonly hiMax: Float64Array
  private readonly loMin: Float64Array
  private readonly kept = new Map<number, Float64Array>()

  constructor(
    taken: Taken[],
    C: PluckCorpus,
    readonly o: PluckOptions,
    private readonly src: Source,
  ) {
    const per = new Map<number, Taken[]>()
    for (const g of taken) push(per, g.str, g)
    const ev: Event[] = []
    for (const list of per.values()) {
      list.sort((a, b) => a.at - b.at)
      list.forEach((g, i) => ev.push(this.plan(g, list[i - 1], list[i + 1], C)))
    }
    ev.sort((a, b) => a.p0 - b.p0)
    this.ev = ev
    this.hiMax = new Float64Array(ev.length)
    this.loMin = new Float64Array(ev.length)
    let hi = -Infinity
    ev.forEach((e, i) => (this.hiMax[i] = hi = Math.max(hi, e.hi)))
    let lo = Infinity
    for (let i = ev.length - 1; i >= 0; i--) this.loMin[i] = lo = Math.min(lo, ev[i].lo)
  }

  /** Ноти партії з обраними до них уривками (перевірки tools/sound/live). */
  get chosen(): Taken[] {
    return this.ev.map((e) => e.g)
  }

  /** Скільки нот у партії. */
  get size(): number {
    return this.ev.length
  }

  private ratio(u: Pluck, tau: number): number {
    const dev = clamp(u.tune - u.tune0, -15, 15)
    return 2 ** ((tau - (u.tune - PLUCK.own * dev) / 100) / 12)
  }

  /** З чого складається нота. prev, next — сусідні ноти тієї самої струни. */
  private plan(g: Taken, prev: Taken | undefined, next: Taken | undefined, C: PluckCorpus): Event {
    const { u } = g
    const r = this.ratio(u, g.tau)
    const until = next ? next.at - g.at : Infinity
    /** Доки нота має звучати, с від удару. */
    const off = Math.min(g.want.t + g.want.d - g.at, until)
    const have = ring(u) / r
    const full = Math.max(0.03, (u.e - u.hit) / r)
    // Перед ударом чути руку: пальці переходять і шурхотять по струні, медіатор лягає. Якщо струна ще дзвенить — лише дотик.
    const quiet = prev ? g.at - (prev.want.t + prev.want.d) : 1
    const pre = quiet > 0.08 ? clamp(Math.min(quiet - 0.03, (u.hit - u.g0) / r), 0.012, 0.25) : 0.012
    const pieces: Piece[] = []
    const add = (v: Pluck, from: number, to: number, ratio: number, at = from) => pieces.push({ u: v, src: v.hit + at * ratio, from, to, ratio })
    let end: number
    let fo: number
    if (off < have - 0.02 && until > off + 0.03) {
      // Рука глушить струну раніше, ніж у записі: далі — власне глушіння цієї ноти.
      add(u, -pre, off, r)
      if (u.cut) {
        const tail = (u.e - u.hold) / r + 0.03
        add(u, off - JOIN, off + tail, r, (u.hold - u.hit) / r - JOIN)
        end = off + tail
        fo = 0.03
      } else {
        end = off + 0.05
        pieces[0].to = end
        fo = 0.06
      }
    } else if (until <= full + 0.03) {
      // наступний удар по цій струні
      end = Math.max(0.03, until + 0.004)
      add(u, -pre, end, r)
      fo = 0.012
    } else {
      const short = off - full
      const v = short > (u.cut ? 0.25 : 0.12) ? this.longer(g, have, off, C) : null
      if (v) {
        // Має дзвеніти довше, ніж її тримали: далі — справжнє згасання довшої ноти тієї самої висоти.
        const rv = this.ratio(v, g.want.p - v.p)
        const at = Math.max(0.05, have - 0.03)
        const stop = Math.min(ring(v) / rv, off + 0.02)
        add(u, -pre, at, r)
        add(v, at - JOIN, stop, rv)
        end = stop
        fo = 0.06
      } else {
        // і після ноти — рука, що відходить від струни
        const after = Math.min(Math.max(0, (u.g1 - u.e) / r), Math.max(0, until - full - 0.02), 0.12)
        end = full + after
        add(u, -pre, end, r)
        fo = after > 0.03 ? 0.04 : 0.03
      }
    }
    const { SR } = this.o
    const start = g.at - pre
    const p0 = Math.max(0, Math.round(start * SR))
    const len = Math.max(1, Math.round((g.at + end) * SR) - p0)
    return { g, p0, len, pre, pieces, fi: pre > 0.05 ? 0.02 : 0.004, fo, lo: start - 0.01, hi: g.at + end + 0.01 }
  }

  /** Довша нота тієї самої висоти, чиє згасання продовжить цю. */
  private longer(g: Taken, have: number, off: number, C: PluckCorpus): Pluck | null {
    let best = Infinity
    let got: Pluck | null = null
    for (let tau = -2; tau <= 2; tau++)
      for (const k of C.by.get(g.want.p - tau) ?? []) {
        const v = C.flat[k]
        const r = ring(v)
        if (r < have + 0.3 || v.pure < 0.9 || v.slide > 25) continue
        const z = 3 * Math.abs(tau) + (this.o.strings ? 1.5 * Math.abs(v.str - g.str) : 0) + (v.grp === g.u.grp ? 0 : 3) + (v.take === g.u.take ? 0 : 0.5) + 2 * Math.max(0, off - r) + 0.05 * Math.abs(v.lev - v.base - (g.u.lev - g.u.base))
        if (z < best) {
          best = z
          got = v
        }
      }
    return got
  }

  /** Відліки запису для шматка: перший і скільки (із запасом на пошук фази, на сплайн і на хід висоти). */
  private window(p: Piece, i: number, bend?: [number, number][]): [number, number] {
    const wave = i ? Math.ceil(REC_SR / (440 * 2 ** ((p.u.p - 69) / 12))) : 0
    const fast = bend ? 2 ** (Math.max(0, ...bend.map((b) => b[1])) / 12) : 1
    return [Math.floor(p.src * REC_SR), Math.ceil((p.to - p.from) * REC_SR * p.ratio * fast) + 2 * wave + 12]
  }

  spans(from: number, to: number): [number, number, number][] {
    const out: [number, number, number][] = []
    for (let i = Math.max(0, from); i <= Math.min(this.ev.length - 1, to); i++) {
      const e = this.ev[i]
      e.pieces.forEach((p, k) => {
        const [a, n] = this.window(p, k, e.g.want.bend)
        out.push([p.u.rec, Math.max(0, a), a + n])
      })
    }
    return out
  }

  /** Тиші кімнати між нотами гітара не тягне: струни мовчать, коли їх не чіпають. */
  roomSpans(): [number, number, number][] {
    return []
  }

  around(a: number, b: number): [number, number] {
    const n = this.ev.length
    let lo = 0
    let hi = n
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.hiMax[mid] < a) lo = mid + 1
      else hi = mid
    }
    let last = lo
    while (last < n - 1 && this.loMin[last] <= b) last++
    return [lo, Math.min(n - 1, last)]
  }

  near(a: number, b: number): boolean {
    const [first, last] = this.around(a, b)
    return first <= last && first < this.ev.length && this.loMin[first] <= b
  }

  needs(c0: number, c1: number): [number, number] {
    return this.around(c0 / this.o.SR, c1 / this.o.SR)
  }

  /** Звук шматка: n відліків виходу; shift — зсув фази (відліки запису). */
  private read(p: Piece, i: number, n: number, shift: number, bend?: [number, number][], late = 0): Float64Array {
    const [a, m] = this.window(p, i, bend)
    const x = new Float64Array(m)
    // перед початком запису — тиша (запис міг початися самим ударом)
    if (a + m > 0) x.set(this.src.cut(p.u.rec, Math.max(0, a), a + m), Math.max(0, -a))
    const k = (REC_SR * p.ratio) / this.o.SR
    if (bend) return warp(x, p.src * REC_SR - a + shift, n, k, bendAt(bend, p.from + late, this.o.SR))
    const y = splineResample(x.subarray(shift), k)
    return y.length >= n ? y.subarray(0, n) : extend(y, n)
  }

  private sound(i: number): Float64Array {
    const kept = this.kept.get(i)
    if (kept) return kept
    const { SR } = this.o
    const e = this.ev[i]
    const { g } = e
    const curve = g.want.bend
    const late = g.at - g.want.t
    const start = e.p0 / SR - g.at
    const out = new Float64Array(e.len)
    e.pieces.forEach((p, k) => {
      const a = Math.max(0, Math.round((p.from - start) * SR))
      const b = Math.min(e.len, Math.round((p.to - start) * SR))
      if (b <= a) return
      if (!k) {
        // нота, що мала б початися до нуля партії: зайвий початок відкидаємо
        const skip = Math.max(0, start - p.from)
        out.set(this.read({ ...p, src: p.src + skip * p.ratio, from: p.from + skip }, k, b - a, 0, curve, late), a)
        return
      }
      const h = Math.min(Math.round(JOIN * SR), b - a)
      const kk = (REC_SR * p.ratio) / SR
      const z0 = this.read(p, k, h + Math.ceil(REC_SR / (440 * 2 ** ((p.u.p - 69) / 12)) / kk) + 1, 0, curve, late)
      // фаза: зсув у межах періоду, де хвилі збігаються найкраще
      const lags = z0.length - h
      let best = -Infinity
      let at = 0
      let zz = 0
      for (let j = 0; j < h; j++) zz += z0[j] * z0[j]
      for (let l = 0; l <= lags; l++) {
        if (l) zz += z0[l + h - 1] ** 2 - z0[l - 1] ** 2
        let c = 0
        for (let j = 0; j < h; j++) c += out[a + j] * z0[l + j]
        const v = c / (Math.sqrt(Math.max(0, zz)) + 1e-12)
        if (v > best) {
          best = v
          at = l
        }
      }
      const z = this.read(p, k, b - a, Math.round(at * kk), curve, late)
      let ea = 0
      let eb = 0
      for (let j = 0; j < h; j++) {
        ea += out[a + j] ** 2
        eb += z[j] ** 2
      }
      const lev = clamp(Math.sqrt(ea / (eb + 1e-14)), 0.1, 4)
      for (let j = 0; j < h; j++) {
        const s = Math.sin(((j + 0.5) / h) * (Math.PI / 2)) ** 2
        out[a + j] = out[a + j] * (1 - s) + z[j] * lev * s
      }
      for (let j = h; j < b - a; j++) out[a + j] = z[j] * lev
    })
    const gain = 10 ** ((g.gain + PLUCK_LEVEL) / 20)
    const fi = Math.min(Math.round(e.fi * SR), out.length >> 1)
    const fo = Math.min(Math.round(e.fo * SR), out.length >> 1)
    for (let j = 0; j < out.length; j++) out[j] *= gain
    for (let j = 0; j < fi; j++) out[j] *= Math.sin(((j + 0.5) / fi) * (Math.PI / 2)) ** 2
    for (let j = 0; j < fo; j++) out[out.length - 1 - j] *= Math.sin(((j + 0.5) / fo) * (Math.PI / 2)) ** 2
    this.kept.set(i, out)
    if (this.kept.size > 36) this.kept.delete(this.kept.keys().next().value as number)
    return out
  }

  range(c0: number, c1: number): Float64Array {
    const y = new Float64Array(c1 - c0)
    const [first, last] = this.around(c0 / this.o.SR, c1 / this.o.SR)
    for (let i = first; i <= last && i < this.ev.length; i++) {
      const e = this.ev[i]
      const a = Math.max(e.p0, c0)
      const b = Math.min(e.p0 + e.len, c1)
      if (b <= a) continue
      const z = this.sound(i)
      for (let j = a; j < b; j++) y[j - c0] += z[j - e.p0]
    }
    return y
  }
}

function extend(y: Float64Array, n: number): Float64Array {
  const z = new Float64Array(n)
  z.set(y)
  return z
}

/** Хід висоти (півтони) у відліку j шматка, що починається за from с від початку ноти: ламана з плавними зламами. */
function bendAt(points: [number, number][], from: number, SR: number): (j: number) => number {
  return (j) => {
    const t = from + j / SR
    if (t <= points[0][0]) return points[0][1]
    for (let i = 1; i < points.length; i++) {
      const [a, x] = points[i - 1]
      const [b, y] = points[i]
      if (t <= b) return x + ((y - x) * (1 - Math.cos((Math.PI * (t - a)) / Math.max(1e-6, b - a)))) / 2
    }
    return points[points.length - 1][1]
  }
}

/** Те саме, що splineResample, але крок міняється: півтони bend(j) у відліку j (підтяжка струни, слайд). */
function warp(x: Float64Array, from: number, n: number, k: number, bend: (j: number) => number): Float64Array {
  const out = new Float64Array(n)
  let t = from
  let step = k
  for (let j = 0; j < n; j++) {
    if (j % 32 === 0) step = k * 2 ** (bend(j) / 12)
    const i = Math.floor(t)
    if (i >= 1 && i + 2 < x.length) {
      const u = t - i
      const a = x[i - 1]
      const b = x[i]
      const c = x[i + 1]
      const d = x[i + 2]
      out[j] = b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)))
    }
    t += step
  }
  return out
}
