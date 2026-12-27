/**
 * «Живі ноти»: партія складається з нот справжніх виконань. Для кожної ноти партитури береться уривок запису, де
 * музикант зіграв ту саму висоту схожої довжини й так само пов'язав її з сусідніми; уривки стикуються коротким
 * перехресним згасанням. Нічого не синтезується й не домальовується: і тон, і перехід між нотами, і вдих, і шурхіт
 * клапанів, і тиша кімнати в паузах — із записів.
 *
 * Це перенесення проби tools/sound/live/proto.py, звук якої власник схвалив 26.12 («Встраивай»), — дія в дію, щоб
 * програма грала саме той звук, а не схожий. Збіг із пробою перевіряє tools/sound/live/parity.ts.
 *
 * Відмінність від проби одна — порядок роботи: проба складає всю партію поспіль, а програмі треба вміти зіграти з
 * будь-якого місця й не тримати в пам'яті цілий твір. Тому тут партія рахується шматками (range), а нота — окремо.
 */
import { glue, glueLength, highpass, median, roundEven, shape, splineResample, type Parts } from "./dsp"

/** Частота, з якою записи лежать у пакеті (tools/sound/live/pack.py). */
export const REC_SR = 48000

/** Нота живого виконання (tools/sound/live/units.py): де вона в записі і якою була. */
export type Unit = {
  /** Номер запису в пакеті. */
  rec: number
  /** Музикант і кімната (набір записів): усередині фрази вони не мають мінятися. */
  grp: string
  /** Клавіша. */
  p: number
  /** Мить і довжина ноти за розміткою виконання, с. */
  t: number
  d: number
  /** Звідки й доки брати звук, с: s — початок (з атакою), on — де тон уже встановився, e — кінець, hold — доки нота ще тримається. */
  s: number
  e: number
  on: number
  hold: number
  /** Пауза перед нотою (від g0) і після неї (до g1): вдих, клапани, знятий смичок, кімната. */
  g0: number
  g1: number
  /** Зв'язана з попередньою / наступною нотою. */
  jp: boolean
  jn: boolean
  /** Наскільки тихшає звук на вході в ноту (дБ) і на виході з неї до наступної. */
  dip: number
  dipn: number | null
  /** Інтервал від попередньої ноти й до наступної, півтони. */
  ip: number | null
  inn: number | null
  /** Стрій (центи від рівномірного), гучність відносно звичайної в записі (дБ) і сама звичайна гучність запису. */
  tune: number
  lev: number
  base: number
  /** Яскравість (центр ваги спектра, Гц), бруд, хвилястість, частка чужого звуку. */
  cen: number
  dirt: number
  wave: number
  alien: number
  /** Звичайний стрій свого набору записів — від нього рахується власна інтонація музиканта. */
  tune0: number
  /** Надбавка до ціни: набір не основний (0 — основний). */
  prior: number
}

/** Нота партитури: мить, довжина (с), клавіша, сила (як у MIDI). */
export type Target = { t: number; d: number; p: number; v?: number }

/** Довга рівна пауза в записі — для пауз, довших за ті, що є біля самих нот. */
export type Room = { rec: number; f0: number; f1: number; lev: number; base: number }

export type Options = {
  /** Частота виходу. */
  SR: number
  /** Згасання на стику нот, с. */
  xf: number
  /** Паузи не порожні: згасання країв справжньої тиші, с; 0 — порожні. */
  rest: number
  /** Наскільки зводити гучність нот до звичайної (0…1). */
  norm: number
  /** Яку частку власної інтонації музиканта (до 15 центів) лишати. */
  own: number
  /** Ціна переходу до іншого музиканта посеред фрази. */
  mix: number
  /** Стрій, центи від 440 Гц. */
  a440: number
  /** Звичайна гучність нот і записів основного набору. */
  lev0: number
  base0: number
  /** Нижче цієї частоти в інструмента нот немає — лише гул кімнати. */
  low: number
  /** Кінець партії, с: доти тягнеться тиша кімнати після останньої ноти. */
  end: number
  /** Сила, відносно якої рахується гучність, і скільки децибелів дає сила v. */
  vs: number
  dyn: (v: number, vs: number) => number
  /** Як у пробі — кожна пауза залежить від усіх попередніх нот; у програмі — лише від сусідньої (різниця — один відлік). */
  exact: boolean
  rooms: Room[]
  /**
   * Довгі паузи партії (у пробі їх не було — приклади по 20 с): пауза, довша за max секунд, не заповнюється тишею
   * кімнати вся — лише tail секунд після ноти й lead секунд перед наступною. Інакше двадцять партій оркестру, що
   * мовчать, шуміли б двадцятьма кімнатами. Не задано — як у пробі: тиша кімнати від початку до кінця.
   */
  gap?: { max: number; tail: number; lead: number }
}

/** Налаштування проби, з якими зроблено схвалені приклади (demo.py: --norm 0.6 --own 0.5). */
export const TUNING = { xf: 0.02, rest: 0.06, norm: 0.6, own: 0.5, mix: 3, a440: 0 }

export type Live = { span: number; again: (gap: number) => number }

/**
 * Чим вибір у програмі різниться від проби (26.12, після схвалення звуку):
 * — той самий уривок удруге. Дві живі ноти ніколи не однакові, і та сама нота запису через кілька секунд — уже семпл, а
 *   не музикант. Проба карала лише повтор підряд, і на партитурі ABBA 14 % нот скрипок і 40 % нот фагота верталися
 *   раніше ніж за 10 с. Доплата спадає за пів хвилини: одразу після себе — дорожче за сусідню клавішу (3), через 20 с —
 *   дешево. Стало 0,5 % і 9 %, а зсувів висоти й закоротких нот не побільшало (tools/sound/live/variety.ts);
 * — справжні продовження: до 14 найкращих уривків ноти додається те, що музикант у записі зіграв далі після уривків
 *   попередньої, — тоді частіше звучать цілі живі переходи, а не складені.
 */
export const LIVE: Live = { span: 30, again: (gap) => 5 * Math.max(0, 1 - gap / 30) + 0.5 }

/** Гучність за силою ноти, як у пробі: 0,1 дБ на одиницю сили. */
export const protoDyn = (v: number, vs: number): number => (v - vs) * 0.1

export interface Source {
  /** Довжина запису у відліках. */
  frames(rec: number): number
  /** Відліки a…b запису (за межами запису — нічого, як numpy). Мають бути вже розпаковані (span). */
  cut(rec: number, a: number, b: number): Float32Array
}

const int = Math.trunc
const log2 = Math.log2
const sign = Math.sign

/** Придатна нота: висота впізнана впевнено й чужого звуку в ній небагато. */
export const isGood = (u: { sure: number; alien?: number }): boolean => u.sure >= 0.6 && (u.alien ?? 0) < 0.3

/** У якому порядку Python обходить множину {−r, r} (так складено список кандидатів у пробі; важить лише за рівної ціни). */
function pair(r: number): number[] {
  if (!r) return [0]
  const slot = (x: number) => ((x === -1 ? -2 : x) % 8 + 8) % 8
  return slot(r) < slot(-r) ? [r, -r] : [-r, r]
}

/** Ноти інструмента, розкладені за клавішами: U — основний набір, W — усі. */
export class Corpus {
  readonly by = new Map<number, Unit[]>()
  readonly wide = new Map<number, Unit[]>()
  /** Наступна нота того самого запису, зв'язана з цією (лише всередині основного набору). */
  readonly next = new Map<Unit, Unit>()
  constructor(U: Unit[], W: Unit[] | null = null) {
    for (const u of U) push(this.by, u.p, u)
    for (const u of W ?? U) push(this.wide, u.p, u)
    const L = [...U].sort((a, b) => a.rec - b.rec || a.t - b.t)
    for (let i = 1; i < L.length; i++) if (follows(L[i - 1], L[i])) this.next.set(L[i - 1], L[i])
  }
  /** Чи є для клавіші нота не далі тону (далі звук запису вже впізнавано змінюється). */
  covers(p: number, far = 2): boolean {
    for (let r = 0; r <= far; r++) if (this.wide.has(p + r) || this.wide.has(p - r)) return true
    return false
  }
}

/** Чи йде b у записі одразу за a — справжня пара сусідніх нот. */
const follows = (a: Unit, b: Unit): boolean => a.rec === b.rec && 0 < b.t - a.t && b.t - a.t < a.d + 0.06

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const a = m.get(k)
  if (a) a.push(v)
  else m.set(k, [v])
}

/** Чи зв'язана нота з наступною: пауза між ними коротша за 50 мс. */
export const joined = (a: Target, b: Target | undefined): boolean => b !== undefined && b.t - a.t - a.d < 0.05

/**
 * Вибір уривків для всієї партії (Вітербі): ціна самої ноти (висота, довжина, вхід і вихід, чистота, стрій) плюс ціна
 * стику з попередньою (яскравість, гучність, той самий запис, той самий музикант). Повертає уривок для кожної ноти.
 * extra — доплата програми до ціни ноти (проба її не має): уривок уже звучить в іншій партії, сила ноти в нотах.
 * live — те, чого проба теж не мала (див. LIVE): доплата за той самий уривок удруге (історія в кожного шляху своя, тож
 * рахується точно для того шляху, який продовжується) і справжні продовження в переліку.
 */
export function pick(notes: Target[], C: Corpus, mix: number, extra?: (n: Target, u: Unit, i: number) => number, live?: Live): Unit[] {
  if (!notes.length) return []
  const cand: [number, Unit][][] = []
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]
    const prev = i ? notes[i - 1] : undefined
    const nxt = notes[i + 1]
    const jp = prev !== undefined && joined(prev, n)
    const jn = joined(n, nxt)
    const ip = jp ? n.p - prev!.p : null
    // та сама клавіша або сусідні (до тону); немає — те саме з усіх живих записів; далі — лише край діапазону
    const near: [number, Unit][] = []
    for (let r = 0; r < 3; r++) for (const dp of pair(r)) for (const u of C.by.get(n.p + dp) ?? []) near.push([dp, u])
    if (!near.length)
      for (let r = 0; r < 25; r++) {
        for (const dp of pair(r)) for (const u of C.wide.get(n.p + dp) ?? []) near.push([dp, u])
        if (r >= 2 && near.length) break
      }
    /** Ціна самої ноти: dp — на скільки півтонів уривок вищий за потрібне. */
    const local = (dp: number, u: Unit): number => {
      const have = Math.max(1e-3, Math.min(u.d, u.e - u.s, u.hold - u.s + 0.05))
      const need = n.d
      let z = 3.0 * Math.abs(dp) + u.prior
      z += have >= need ? 1.2 * Math.max(0, log2(have / need)) : 9 * log2(need / have) + 1
      z += jp ? Math.max(0, -15 - u.dip) * 0.25 + Math.max(0, u.dip + 2) * 0.4 + (u.jp ? 0 : 0.8) : Math.max(0, u.dip + 16) * 0.6
      z += u.jn !== jn ? (jn ? 0.8 : 2.5) : 0
      if (jn && u.jn && u.inn !== null) z += (sign(nxt!.p - n.p) !== sign(u.inn) ? 0.4 : 0) + 0.05 * Math.abs(Math.abs(nxt!.p - n.p) - Math.abs(u.inn))
      if (jp && u.jp && ip !== null && u.ip !== null) z += (sign(ip) !== sign(u.ip) ? 0.8 : 0) + 0.1 * Math.abs(Math.abs(ip) - Math.abs(u.ip))
      z += 4 * Math.max(0, u.dirt) + 12 * u.alien
      z += 0.05 * Math.max(0, Math.abs(u.tune - u.tune0) - 12)
      z += 0.4 * Math.max(0, u.wave - 3)
      if (jn && u.jn) z += 6 * Math.max(0, (u.e - u.hold) / need - 0.3) // гасне задовго до наступної ноти
      z += 0.2 * Math.max(0, -8 - u.lev) // ледь чутна: довелося б піднімати разом із шумом
      if (extra) z += extra(n, u, i)
      return z
    }
    const c = near.map(([dp, u]): [number, Unit] => [local(dp, u), u])
    c.sort((a, b) => a[0] - b[0])
    const best = c.slice(0, 14)
    if (live && jp) {
      // Що музикант зіграв у записі далі після уривків попередньої ноти: якщо це майже та нота, що тепер потрібна, —
      // справжній перехід, навіть коли сама по собі вона не серед найкращих.
      const have = new Set(best.map((q) => q[1]))
      for (const [, u] of cand[i - 1]) {
        const v = C.next.get(u)
        if (v && !have.has(v) && Math.abs(v.p - n.p) <= 2) {
          have.add(v)
          best.push([local(v.p - n.p, v), v])
        }
      }
    }
    cand.push(best)
  }
  let cost = cand[0].map((q) => q[0])
  const back: Int32Array[] = []
  for (let i = 1; i < cand.length; i++) {
    const A = cand[i]
    const B = cand[i - 1]
    const next = new Array<number>(A.length)
    const from = new Int32Array(A.length)
    /** Коли кожен шлях востаннє брав цей уривок (лише в межах live.span). */
    const used = live && B.map((_, b) => {
      const last = new Map<Unit, number>()
      for (let k = i - 1, s = b; k >= 0 && notes[i].t - notes[k].t < live.span; k--) {
        const u = cand[k][s][1]
        if (!last.has(u)) last.set(u, notes[k].t)
        if (k) s = back[k - 1][s]
      }
      return last
    })
    for (let a = 0; a < A.length; a++) {
      const ua = A[a][1]
      let best = Infinity
      let at = 0
      for (let b = 0; b < B.length; b++) {
        const ub = B[b][1]
        let j = 3.0 * Math.abs(log2(Math.max(200, ua.cen) / Math.max(200, ub.cen)) - (0.3 * (ua.p - ub.p)) / 12)
        j += 0.1 * Math.abs(ua.lev - ub.lev)
        if (ub.dipn !== null && ua.jp) j += 0.08 * Math.abs(Math.max(-30, ub.dipn) - Math.max(-30, ua.dip)) // легато до легато, язик до язика
        const same = ua.rec === ub.rec
        j += same ? 0 : 0.6
        j += ua.grp !== ub.grp ? mix : 0
        if (follows(ub, ua)) j -= 2.5 // справжня пара сусідніх нот з одного смичка
        if (ua === ub) j += 6
        const was = used?.[b].get(ua)
        if (was !== undefined) j += live!.again(notes[i].t - was)
        const tot = cost[b] + j
        if (tot < best) {
          best = tot
          at = b
        }
      }
      from[a] = at
      next[a] = best + A[a][0]
    }
    back.push(from)
    cost = next
  }
  let k = 0
  for (let a = 1; a < cost.length; a++) if (cost[a] < cost[k]) k = a
  const out = new Array<Unit>(cand.length)
  for (let i = cand.length - 1; i >= 0; i--) {
    out[i] = cand[i][k][1]
    if (i) k = back[i - 1][k]
  }
  return out
}

/** Звідки брати ноту: після паузи — з самого початку, а в зв'язаній партії довгий м'який вступ не потрібен. */
const head = (u: Unit, isJoined: boolean): number => (u.jp || !isJoined ? u.s : Math.max(u.s, u.on - 0.025))

/** Скільки відліків a…b є в записі довжини frames (як зріз numpy). */
function span(frames: number, a: number, b: number): [number, number] {
  const a1 = Math.min(Math.max(0, a), frames)
  return [a1, Math.max(a1, Math.min(b, frames))]
}

/** Усе про ноту, що видно з самої розмітки, без звуку. */
type Geo = {
  u: Unit
  jp: boolean
  jn: boolean
  /** Межі ноти в партії, с. */
  start: number
  stop: number
  /** Відліків запису на відлік виходу. */
  k: number
  ratio: number
  /** Запас на згасання стику, відліки запису. */
  h: number
  /** Початок уривка m у записі та його довжина. */
  A: number
  mlen: number
  off: number
  on: number
  e: number
  f: number
  rel: number
  end: number
  need: number
  cutoff: boolean
  X: number
  gain: number
  /** Найраніша й найпізніша мить, де нота (з паузами довкола) може звучати, с — щоб знайти ноти шматка, не чіпаючи звуку. */
  lo: number
  hi: number
}

type Place = {
  pre: number
  /** Звідки в записі брати паузу перед нотою. */
  qa: number
  post: number
  /** Місце ноти в партії: перший відлік і довжина (після зрізання за нульовою миттю). */
  p0: number
  trim: number
  len: number
  /** Тиша кімнати перед нотою: від…до, с (немає — null). */
  fill: [number, number] | null
  /** Кінець звуку ноти мінус згасання, с — звідти рахується пауза до наступної. */
  quiet: number | null
}

/** Шматок тиші кімнати: яка пауза запису, скільки секунд, з якого відліку партії. */
type Piece = { room: number; n: number; p: number; skip: number; len: number; qlen: number; h: number }

/**
 * Одноголоса партія з уже вибраних уривків. range() повертає будь-який шматок партії; звук для нього має бути
 * заздалегідь розпакований — які саме відліки записів потрібні, каже spans().
 */
export class Part {
  private readonly geo: Geo[]
  private readonly parts: (Parts | undefined)[]
  private readonly place0: (Place | undefined)[]
  private readonly place1: (Place | undefined)[]
  private readonly hiMax: Float64Array
  private readonly loMin: Float64Array
  private readonly kept = new Map<number, { p0: number; z: Float64Array }>()
  private readonly H: number
  /** Запас із кожного боку шматка, відліки виходу. */
  private readonly margin: number

  constructor(
    readonly notes: Target[],
    readonly chosen: Unit[],
    readonly o: Options,
    private readonly src: Source,
  ) {
    this.H = int((o.xf / 2) * o.SR)
    this.margin = int((o.exact ? MARGIN : marginFor(o.low)) * o.SR)
    this.geo = notes.map((_, i) => this.measure(i))
    this.parts = new Array(notes.length)
    this.place0 = new Array(notes.length)
    this.place1 = new Array(notes.length)
    this.hiMax = new Float64Array(notes.length)
    this.loMin = new Float64Array(notes.length)
    let hi = -Infinity
    for (let i = 0; i < notes.length; i++) this.hiMax[i] = hi = Math.max(hi, this.geo[i].hi)
    let lo = Infinity
    for (let i = notes.length - 1; i >= 0; i--) this.loMin[i] = lo = Math.min(lo, this.geo[i].lo)
  }

  private measure(i: number): Geo {
    const { notes, chosen, o } = this
    const sr = REC_SR
    const n = notes[i]
    const u = chosen[i]
    const nxt = notes[i + 1]
    const jn = joined(n, nxt)
    const jp = i > 0 && joined(notes[i - 1], n)
    // межі ноти в партії: початок уривка — за його розміткою; кінець — де вступає наступна
    const us = head(u, jp)
    const start = n.t + (us - u.t)
    const stop = jn ? nxt.t + (head(chosen[i + 1], true) - chosen[i + 1].t) : n.t + n.d
    const dev = Math.abs(u.tune - u.tune0) < 15 ? u.tune - u.tune0 : 0 // власна інтонація музиканта — як є
    const ratio = 2 ** ((n.p - u.p - (u.tune - o.own * dev) / 100 + o.a440 / 100) / 12)
    const k = (sr * ratio) / o.SR
    const h = int(this.H * k) + 2
    const a0 = int(us * sr)
    let on = int((u.on - us) * sr)
    let e = int((u.e - us) * sr)
    // музикант тут закінчив ноту, а в партії вона веде далі — без загасання
    if (jn && !u.jn) e = Math.min(e, Math.max(on + int(0.05 * sr), int((Math.min(u.hold, u.t + u.d) - us) * sr)))
    const off = Math.min(a0, h) // запас перед початком — для згасання на стику
    const A = a0 - off
    const [ma, mb] = span(this.src.frames(u.rec), A, a0 + e + h + int(0.3 * sr))
    const mlen = mb - ma
    on += off
    e = Math.min(e + off, mlen - h - 1)
    const f = 440 * 2 ** ((u.p - 69) / 12)
    let rel: number
    let end: number
    let tail: number
    if (u.jn === jn) {
      rel = jn ? e - int(0.045 * sr) : int((Math.min(u.hold, u.t + u.d - 0.03) - 0.03 - us) * sr) + off
      rel = Math.min(Math.max(on + int(0.03 * sr), rel), e - int(0.012 * sr))
      tail = jn ? e - rel : 0.06 * sr * ratio
      end = e
    } else {
      // закінчення іншого роду: зрізається посеред тягнутого звуку
      rel = end = e - int(0.05 * sr)
      tail = 0
    }
    const need = int((stop - start) * sr * ratio - tail) + off
    const cutoff = jn || u.jn
    const X = int(Math.min(0.03, 0.25 * Math.max(0.05, stop - start)) * sr)
    const gain = 10 ** (((o.lev0 - u.lev) * o.norm + o.base0 - u.base) / 20) * 10 ** (o.dyn(n.v ?? 80, o.vs) / 20)
    // межі з запасом: пауза перед нотою — щонайбільше від g0, після — до g1; стик може зсунути довжину на період хвилі
    const before = (off + Math.max(0, A - Math.max(0, int(u.g0 * sr)))) / k / o.SR
    const body = Math.max(mlen, Math.max(need, off + int(0.03 * sr)) + (end - Math.max(rel, int(0.03 * sr))) + h) + 2 * (int((0.55 * sr) / f) + 1)
    const after = Math.max(0, int((u.g1 - u.e) * sr)) / k / o.SR
    return {
      u, jp, jn, start, stop, k, ratio, h, A, mlen, off, on, e, f, rel, end, need, cutoff, X, gain,
      lo: start - before - 0.01,
      hi: start + body / k / o.SR + after + 0.01,
    }
  }

  /** Які відліки записів потрібні, щоб зіграти ноти від…до (включно): [запис, від, до]. */
  spans(from: number, to: number): [number, number, number][] {
    const out: [number, number, number][] = []
    const sr = REC_SR
    for (let i = Math.max(0, from); i <= Math.min(this.notes.length - 1, to); i++) {
      const g = this.geo[i]
      const a = Math.min(g.A, Math.max(0, int(g.u.g0 * sr)))
      const b = Math.max(g.A + g.mlen, g.A + g.e + Math.max(0, int((g.u.g1 - g.u.e) * sr)))
      out.push([g.u.rec, a, b + 1])
    }
    return out
  }

  /** Відліки пауз кімнати (для тиші між фразами). */
  roomSpans(): [number, number, number][] {
    return this.o.rooms.map((r) => [r.rec, int(r.f0 * REC_SR), int(r.f1 * REC_SR) + 1])
  }

  private cutM(g: Geo): Float32Array {
    return this.src.cut(g.u.rec, g.A, g.A + g.mlen)
  }

  /** З яких шматків уривка складається нота потрібної довжини (стики — там, де хвиля й гучність збігаються). */
  private shaped(i: number): Parts {
    let p = this.parts[i]
    if (!p) {
      const g = this.geo[i]
      const sr = REC_SR
      const m = this.cutM(g)
      p = shape(m, sr, g.f, g.on, Math.max(g.rel, int(0.03 * sr)), g.end, Math.max(g.need, g.off + int(0.03 * sr)))
      // запас після кінця — для згасання на стику
      if (g.cutoff) p[p.length - 1] = [p[p.length - 1][0], Math.min(g.end + g.h, m.length)]
      this.parts[i] = p
    }
    return p
  }

  /**
   * Місце ноти в партії. Пауза перед нотою залежить від того, де скінчилася попередня; deep — рахувати попередню так
   * само точно (проба), інакше — попередню брати з її найдовшою паузою (різниця — один відлік округлення).
   */
  private place(i: number, deep: boolean): Place {
    const memo = deep ? this.place1 : this.place0
    const done = memo[i]
    if (done) return done
    const { o } = this
    const sr = REC_SR
    const g = this.geo[i]
    const u = g.u
    const n = this.notes[i]
    const frames = this.src.frames(u.rec)
    let pre = 0
    let qa = g.A
    let fill: [number, number] | null = null
    if (o.rest && !g.jp) {
      let quiet: number | null = null
      if (i > 0) quiet = deep ? this.place(i - 1, o.exact).quiet : Infinity
      if (!u.jp) {
        // перед нотою після паузи — те, що було чути перед нею в музиканта: вдих, клапан, смичок торкнувся струни
        const room = quiet === Infinity ? Infinity : g.start - (quiet ?? 0) + o.rest
        const want = room === Infinity ? 0 : g.A - int(Math.max(0, room) * g.k * o.SR)
        const [a, b] = span(frames, Math.max(0, int(u.g0 * sr), want), g.A)
        if (b - a > 0.03 * sr) {
          pre = b - a
          qa = a
        }
      }
      fill = [quiet === Infinity ? 0 : quiet || 0.0, g.start - (g.off + pre) / g.k / o.SR]
    }
    let post = 0
    if (o.rest && !g.cutoff) {
      // після ноти — тиша тієї самої кімнати, доки не вступить наступна
      const nxt = this.notes[i + 1]
      const room = (nxt ? nxt.t : o.end) - n.t - n.d
      const [a, b] = span(frames, g.A + g.e, g.A + g.e + Math.max(0, Math.min(int(room * g.k * o.SR), int((u.g1 - u.e) * sr))))
      if (b - a > 0.03 * sr) post = b - a
    }
    const G = glueLength(g.mlen, this.shaped(i), g.X)
    const xlen = pre + (post ? G - 1 + post : G)
    const zlen = Math.max(0, Math.ceil((xlen - 2) / g.k))
    let p0 = roundEven(g.start * o.SR - (g.off + pre) / g.k)
    let trim = 0
    if (p0 < 0) {
      trim = Math.min(zlen, -p0)
      p0 = 0
    }
    const len = zlen - trim
    const out: Place = { pre, qa, post, p0, trim, len, fill, quiet: g.jn ? null : (p0 + len) / o.SR - o.rest }
    memo[i] = out
    return out
  }

  /** Місце ноти: у програмі — з точністю до сусідньої ноти, у пробі — точно. */
  private placed(i: number): Place {
    return this.place(i, true)
  }

  /** Звук ноти: уривок потрібної довжини, з паузами довкола, у потрібній висоті й гучності. */
  private note(i: number): { p0: number; z: Float64Array } {
    const kept = this.kept.get(i)
    if (kept) return kept
    const { o } = this
    const sr = REC_SR
    const g = this.geo[i]
    const pl = this.placed(i)
    const m = this.cutM(g)
    const body = glue(m, this.shaped(i), g.X)
    let x = body
    if (pl.pre || pl.post) {
      const keep = pl.post ? body.length - 1 : body.length
      x = new Float64Array(pl.pre + keep + pl.post)
      if (pl.pre) x.set(this.src.cut(g.u.rec, pl.qa, g.A), 0)
      x.set(keep === body.length ? body : body.subarray(0, keep), pl.pre)
      if (pl.post) x.set(this.src.cut(g.u.rec, g.A + g.e, g.A + g.e + pl.post), pl.pre + keep)
    }
    // нижче самої ноти — гул кімнати; але й корпус струнних, тож не надто високо
    x = highpass(x, Math.min(0.75 * g.f, 1.3 * o.low), sr)
    // стала зміна висоти (кілька центів — стрій; клавіша без запису — сусідня)
    let z = splineResample(x, g.k, g.gain)
    const H = this.H
    let fi = g.jp ? 2 * H : int((pl.pre ? o.rest : 0.008) * o.SR)
    let fo = g.jn ? 2 * H : g.cutoff ? int(0.055 * o.SR) : int((pl.post ? o.rest : 0.03) * o.SR)
    fi = Math.min(fi, Math.floor(z.length / 3))
    fo = Math.min(fo, Math.floor(z.length / 2))
    for (let j = 0; j < fi; j++) {
      const s = Math.sin(fi > 1 ? (j * (Math.PI / 2)) / (fi - 1) : 0)
      z[j] *= s * s
    }
    for (let j = 0; j < fo; j++) {
      const c = Math.cos(fo > 1 ? (j * (Math.PI / 2)) / (fo - 1) : 0)
      z[z.length - fo + j] *= c * c
    }
    if (pl.trim) z = z.subarray(pl.trim)
    const out = { p0: pl.p0, z }
    this.kept.set(i, out)
    if (this.kept.size > 12) this.kept.delete(this.kept.keys().next().value as number)
    return out
  }

  /** Тиша кімнати від a до b (с): з яких пауз записів і куди. */
  private pieces(a: number, b: number): Piece[] {
    const { o } = this
    const sr = REC_SR
    const floor = o.rooms
    const out: Piece[] = []
    if (!floor.length) return out
    let i = ((int(a * 7) % floor.length) + floor.length) % floor.length
    while (b - a > 0.02) {
      const room = i % floor.length
      const r = floor[room]
      i += 1
      const n = Math.min(r.f1 - r.f0, b - a + 2 * o.rest)
      const [qa, qb] = span(this.src.frames(r.rec), int(r.f0 * sr), int((r.f0 + n) * sr))
      const qlen = qb - qa
      const len = sr === o.SR ? qlen : Math.max(0, Math.ceil((qlen - 1) / (sr / o.SR)))
      const h = Math.min(int(o.rest * o.SR), Math.floor(len / 3))
      if (h < 8) break
      const p = int((a - o.rest / 2) * o.SR)
      out.push({ room, n, p: Math.max(0, p), skip: p < 0 ? -p : 0, len, qlen, h })
      a += n - o.rest
    }
    return out
  }

  private piece(q: Piece): Float64Array {
    const { o } = this
    const sr = REC_SR
    const r = o.rooms[q.room]
    const a = int(r.f0 * sr)
    const g = 10 ** (((o.lev0 - r.lev) * o.norm + o.base0 - r.base) / 20)
    const x = highpass(Float64Array.from(this.src.cut(r.rec, a, a + q.qlen)), 150, sr)
    let y = x
    if (sr !== o.SR) {
      y = new Float64Array(q.len)
      const step = sr / o.SR
      for (let j = 0; j < q.len; j++) {
        const t = j * step
        const i = Math.min(x.length - 2, Math.floor(t))
        y[j] = x[i] + (x[i + 1] - x[i]) * (t - i)
      }
    }
    for (let j = 0; j < y.length; j++) y[j] *= g
    for (let j = 0; j < q.h; j++) {
      const s = Math.sin(q.h > 1 ? (j * (Math.PI / 2)) / (q.h - 1) : 0)
      y[j] *= s * s
      y[y.length - 1 - j] *= s * s
    }
    return y
  }

  /** Ноти, які можуть звучати між a і b (с): перша й остання (остання — ще й заради тиші перед нею). */
  around(a: number, b: number): [number, number] {
    const n = this.notes.length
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

  /** Чи є ноти, що можуть звучати між a і b (с). */
  near(a: number, b: number): boolean {
    const [first, last] = this.around(a, b)
    return first <= last && first < this.notes.length && this.loMin[first] <= b
  }

  /**
   * Додати до y звук партії: y[0] — відлік c0 партії. Нижній гул тут ще не зрізано (lowcut — у range).
   * Звук нот first…last має бути розпакований.
   */
  private add(y: Float64Array, c0: number): void {
    const { o } = this
    const c1 = c0 + y.length
    const [first, last] = this.around(c0 / o.SR, c1 / o.SR)
    const put = (p: number, z: Float64Array, skip = 0) => {
      const a = Math.max(p, c0)
      const b = Math.min(p + z.length - skip, c1)
      for (let j = a; j < b; j++) y[j - c0] += z[j - p + skip]
    }
    const fill1 = (a: number, b: number) => {
      for (const q of this.pieces(a, b)) if (q.p < c1 && q.p + q.len - q.skip > c0) put(q.p, this.piece(q), q.skip)
    }
    /** Тиша кімнати в паузі f; edge — пауза перед першою нотою (-1) чи після останньої (1): там сусідньої ноти немає. */
    const fills = (f: [number, number] | null, edge = 0) => {
      if (!f) return
      const g = o.gap
      if (!g || (!edge && f[1] - f[0] <= g.max)) return fill1(f[0], f[1])
      if (edge >= 0) fill1(f[0], Math.min(f[1], f[0] + g.tail))
      if (edge <= 0) fill1(Math.max(edge ? f[0] : f[0] + g.tail, f[1] - g.lead), f[1])
    }
    for (let i = first; i <= last && i < this.notes.length; i++) {
      const pl = this.placed(i)
      fills(pl.fill, i === 0 ? -1 : 0)
      if (pl.p0 < c1 && pl.p0 + pl.len > c0) {
        const { p0, z } = this.note(i)
        put(p0, z)
      }
    }
    // після останньої ноти — тиша кімнати до кінця партії
    const n = this.notes.length
    if (o.rest && n && last === n - 1) {
      const q = this.placed(n - 1).quiet
      if (q !== null) fills([q, o.end], 1)
    }
  }

  /** Номери нот, потрібних для шматка c0…c1 (відліки виходу) — щоб заздалегідь розпакувати їхній звук. */
  needs(c0: number, c1: number): [number, number] {
    const m = this.margin
    const [a, b] = this.around((c0 - m) / this.o.SR, (c1 + m) / this.o.SR)
    // місце ноти після паузи залежить від кінця попередньої
    return [Math.max(0, a - (this.o.exact ? a : 2)), b]
  }

  /** Шматок партії c0…c1 (відліки виходу): ноти, тиша кімнати між ними, зрізаний гул нижче нот інструмента. */
  range(c0: number, c1: number): Float64Array {
    const m = this.margin
    const a = Math.max(0, c0 - m)
    const y = new Float64Array(c1 + m - a)
    this.add(y, a)
    return highpass(y, this.o.low, this.o.SR).subarray(c0 - a, c1 - a)
  }

  /** Уся партія поспіль, як у пробі (для звірки): довжина — відліків. */
  whole(len: number): Float64Array {
    const y = new Float64Array(len)
    this.add(y, 0)
    return highpass(y, this.o.low, this.o.SR)
  }
}

/**
 * Запас із кожного боку шматка, с: фільтр гулу «дзвенить» кілька періодів своєї частоти (за 6 періодів — на 125 дБ
 * тихше), тож високим інструментам досить сотих секунди, а тубі й контрабасу треба п'ятої частини.
 */
const MARGIN = 0.25
const marginFor = (low: number): number => Math.min(MARGIN, 6 / Math.max(1, low))

/** Звичайний стрій і гучність набору нот — як рахує проба (медіани). */
export function usual(U: { tune: number; lev: number; base?: number; sure: number; d: number }[]): { tune: number; lev0: number; base0: number } {
  return {
    tune: median(U.filter((u) => u.sure > 0.8 && u.d > 0.3).map((u) => u.tune)),
    lev0: median(U.filter((u) => u.d > 0.2).map((u) => u.lev)),
    base0: median(U.map((u) => u.base ?? 0)),
  }
}

/** Довгі рівні паузи в записах — найдовші з тихих (щонайбільше 12). */
export function pickRooms<T extends { e: number; g1: number; room?: number[] | null }>(U: T[]): T[] {
  const R = U.filter((u) => u.room)
  if (!R.length) return []
  const mid = median(R.map((u) => u.room![0]))
  let good = R.filter((u) => u.room![0] < mid + 3 && u.room![1] < mid + 9)
  if (!good.length) good = R
  return good
    .map((u, i) => ({ u, i }))
    .sort((a, b) => a.u.e - a.u.g1 - (b.u.e - b.u.g1) || a.i - b.i)
    .slice(0, 12)
    .map((q) => q.u)
}
