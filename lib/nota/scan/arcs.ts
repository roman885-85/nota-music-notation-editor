/**
 * Дуги → ліги: зв'язувальні (між голівками однієї висоти) і фразувальні (між акордами) — перенос
 * tools/scan/music.py (group_arcs, untangle_ties, attach_arcs).
 */
import { fmt, pyRound } from "./geom"
import { Staff, stableSort } from "./layout"
import { Chord, Head, nearestStaff, settings } from "./music"
import { G } from "./page"

export type Arc = { x0: number; x1: number; yl: number; yr: number; y0: number; y1: number; up: boolean; parts: G[]; used: string | false }

/**
 * Ліги: дуга малюється половинами — заливка й обведення. Частини, що дотикаються, — одна ліга.
 * (x0, yl) і (x1, yr) — кінці; up — вигнута вгору.
 */
export function groupArcs(gs: G[]): Arc[] {
  const parts = gs.filter((g) => g.lab === "arc" && !g.used)
  const n = parts.length
  const parent = parts.map((_, i) => i)
  const root = (i: number) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  type Pt = [number, number]
  const ends = (p: G): [Pt, Pt] | null => {
    if (!(p.extra && "p0" in p.extra)) return null
    const p0 = p.extra.p0 as number[]
    const p1 = p.extra.p1 as number[]
    const q: Pt[] = [
      [p.x0 + p0[0], p.y0 + p0[1]],
      [p.x0 + p1[0], p.y0 + p1[1]],
    ]
    q.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    return [q[0], q[1]]
  }
  const E = parts.map(ends)
  const d = (u: Pt, v: Pt) => Math.max(Math.abs(u[0] - v[0]), Math.abs(u[1] - v[1]))
  const order = stableSort(
    parts.map((_, i) => i),
    (i) => parts[i].x0,
  )
  for (let ai = 0; ai < order.length; ai++) {
    const i = order[ai]
    const a = parts[i]
    for (const j of order.slice(ai + 1)) {
      const b = parts[j]
      if (b.x0 > a.x1 + 0.7) break
      if (!(b.y0 <= a.y1 + 0.7 && a.y0 <= b.y1 + 0.7)) continue
      // Дотикаються рамками й дві РІЗНІ дуги: зв'язувальна ліга під фразувальною, початі біля однієї ноти. Частини
      // однієї дуги або збігаються кінцями (заливка й обведення), або продовжують одна одну (половини).
      const ei = E[i]
      const ej = E[j]
      if (ei !== null && ej !== null) {
        const same = d(ei[0], ej[0]) < 1.2 && d(ei[1], ej[1]) < 1.2
        const chain = d(ei[1], ej[0]) < 1.5 || d(ej[1], ei[0]) < 1.5
        if (!(same || chain)) continue
      }
      parent[root(i)] = root(j)
    }
  }
  const comp = new Map<number, G[]>()
  for (let i = 0; i < n; i++) {
    const r = root(i)
    const l = comp.get(r)
    if (l) l.push(parts[i])
    else comp.set(r, [parts[i]])
  }
  const out: Arc[] = []
  for (const ps of comp.values()) {
    // Пунктирна дуга (ліга лише для частини куплетів): три й більше шматків один за одним із просвітами. У запис не
    // йде — шматки отримують свій підпис, їх розбирає marks.place (із заміткою).
    const qs = stableSort(ps, (p) => p.x0)
    if (qs.length >= 3 && qs.slice(0, -1).every((a, k) => qs[k + 1].x0 - a.x1 > 0.3) && Math.max(...qs.map((p) => p.w)) < 0.6 * (qs[qs.length - 1].x1 - qs[0].x0)) {
      for (const p of qs) p.lab = "arc.dashed"
      continue
    }
    const es: Pt[] = []
    for (const p of ps) {
      if (p.extra && "p0" in p.extra) {
        for (const q of [p.extra.p0 as number[], p.extra.p1 as number[]]) es.push([p.x0 + q[0], p.y0 + q[1]])
      }
    }
    const x0 = Math.min(...ps.map((p) => p.x0))
    const x1 = Math.max(...ps.map((p) => p.x1))
    const y0 = Math.min(...ps.map((p) => p.y0))
    const y1 = Math.max(...ps.map((p) => p.y1))
    let yl: number
    let yr: number
    if (es.length) {
      // min/max кортежів Python: за x, потім за y
      let l = es[0]
      let r = es[0]
      for (const e of es) {
        if (e[0] < l[0] || (e[0] === l[0] && e[1] < l[1])) l = e
        if (e[0] > r[0] || (e[0] === r[0] && e[1] > r[1])) r = e
      }
      yl = l[1]
      yr = r[1]
    } else yl = yr = (y0 + y1) / 2
    const mid = (y0 + y1) / 2
    const up = (yl + yr) / 2 > mid // кінці нижче середини рамки — дуга вигнута вгору
    out.push({ x0, x1, yl, yr, y0, y1, up, parts: ps, used: false })
  }
  return out
}

type Dec = [Staff, Head | null, Head | null, boolean]

/**
 * Дві дуги на одній голівці. В акорді ліги середніх нот стоять не біля своїх голівок — їх відсувають крапки й
 * сусідні ліги, і «найближча голівка» у двох дуг виявлялась одна. Але одну пару голівок дві ліги не зв'язують:
 * дуги між двома вертикалями й спільні ноти цих вертикалей ідуть по висоті в одному порядку — скільки дуг, стільки
 * зв'язаних нот, згори вниз. Спором вважаються лише дуги, вигнуті В ОДИН бік.
 */
function untangleTies(arcs: Arc[], dec: Map<Arc, Dec>, heads: Head[]) {
  const byLeft = new Map<string, Arc[]>()
  const byRight = new Map<string, Arc[]>()
  const ids = new Map<Head, number>()
  heads.forEach((h, i) => ids.set(h, i))
  const push = (m: Map<string, Arc[]>, k: string, a: Arc) => {
    const l = m.get(k)
    if (l) l.push(a)
    else m.set(k, [a])
  }
  for (const a of arcs) {
    const [, hl, hr, isTie] = dec.get(a)!
    if (isTie) {
      push(byLeft, `${ids.get(hl!)}|${a.up}`, a)
      push(byRight, `${ids.get(hr!)}|${a.up}`, a)
    }
  }
  const seen = new Set<Arc>()
  for (const group of [...byLeft.values(), ...byRight.values()]) {
    if (group.length < 2 || seen.has(group[0])) continue
    const [st, hl, hr] = dec.get(group[0])!
    const sp = st.sp
    const L = heads.filter((h) => h.staff === hl!.staff && Math.abs(h.cx - hl!.cx) <= 1.3 * sp)
    const R = heads.filter((h) => h.staff === hr!.staff && Math.abs(h.cx - hr!.cx) <= 1.3 * sp)
    let A = arcs.filter((a) => dec.get(a)![3] && L.includes(dec.get(a)![1]!) && R.includes(dec.get(a)![2]!))
    let pairs: [Head, Head][] = []
    const steps = [...new Set(L.map((h) => h.step))].filter((s) => R.some((h) => h.step === s)).sort((a, b) => a - b)
    for (const step of steps) {
      const l_ = stableSort(L.filter((h) => h.step === step), (h) => h.cx)
      const r_ = stableSort(R.filter((h) => h.step === step), (h) => h.cx)
      for (let k = 0; k < Math.min(l_.length, r_.length); k++) pairs.push([l_[k], r_[k]])
    }
    A = stableSort(A, (a) => (a.yl + a.yr) / 2)
    pairs = stableSort(pairs, (p) => p[0].cy)
    for (const a of A) seen.add(a)
    const n = A.length
    const m = pairs.length
    if (!m) continue
    const cost = (i: number, j: number) => Math.abs((A[i].yl + A[i].yr) / 2 - pairs[j][0].cy)
    // вирівнювання двох упорядкованих рядів: кожен елемент меншого ряду отримує свій елемент більшого
    const INF = Infinity
    const f: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(INF))
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= m; j++) {
        if ((i === 0 && n <= m) || (j === 0 && n > m) || (i === 0 && j === 0)) {
          f[i][j] = 0.0
          continue
        }
        if (i === 0 || j === 0) continue
        const best = f[i - 1][j - 1] + cost(i - 1, j - 1)
        const skip = n <= m ? f[i][j - 1] : f[i - 1][j]
        f[i][j] = Math.min(best, skip)
      }
    }
    let i = n
    let j = m
    const got = new Map<number, number>()
    while (i > 0 && j > 0) {
      if (f[i][j] === f[i - 1][j - 1] + cost(i - 1, j - 1)) {
        got.set(i - 1, j - 1)
        i -= 1
        j -= 1
      } else if (n <= m) j -= 1
      else i -= 1
    }
    A.forEach((a, k) => {
      if (got.has(k)) {
        const d = dec.get(a)!
        d[1] = pairs[got.get(k)!][0]
        d[2] = pairs[got.get(k)!][1]
      }
    })
  }
}

export type OpenArc = {
  side: "right" | "left"
  head: Head | null
  chord: Chord | null
  staff: Staff
  arc: Arc
  done?: boolean
  /** половина ліги біля тактової риски посеред системи: x риски; edge — риска остання (перша) на стані, пара на іншій системі */
  bar?: number
  edge?: boolean
}

/**
 * Дуги → ліги. Зв'язувальна ліга йде від правого краю голівки до лівого краю наступної голівки тієї самої висоти й
 * лежить біля самих голівок; решта дуг — фразувальні (між акордами). Дуга, що йде за край стану, — половина ліги,
 * перенесеної на наступну систему: повертається у списку «відкритих».
 */
export function attachArcs(gs: G[], chords: Chord[], staves: Staff[], problems: string[], pageNo: number): OpenArc[] {
  const TIE_REACH = settings.TIE_REACH
  const SLUR_REACH = settings.SLUR_REACH
  const arcs = groupArcs(gs)
  const opens: OpenArc[] = []
  const heads: Head[] = []
  for (const c of chords) if (c.size > 0.9) heads.push(...c.heads)
  const owner = new Map<Head, Chord[]>()
  for (const c of chords) for (const h of c.heads) owner.set(h, [...(owner.get(h) ?? []), c])
  const barsAll = gs.filter((g) => (g.lab ?? "").startsWith("m:bar"))
  // Зв'язувальна ліга з'єднує ноти ОДНІЄЇ висоти. У правої ноти свій знак альтерації, не такий, як у лівої, і риски
  // між ними немає — висота інша («до» → «до-дієз» на тій самій лінійці): це фразувальна ліга.
  const otherPitch = (h1: Head, h2: Head): boolean => {
    if (h2.acc === null || h2.acc === h1.acc) return false
    return !gs.some((g) => (g.lab ?? "").startsWith("m:bar") && h1.cx < g.cx && g.cx < h2.cx && g.y0 <= h1.staff.bot && g.y1 >= h1.staff.top)
  }
  const pairOk = (h1: Head | null, h2: Head | null): boolean => h1 !== null && h2 !== null && h1 !== h2 && h1.step === h2.step && h1.staff === h2.staff && h2.cx > h1.cx
  // Прохід перший: яку пару голівок зв'язує кожна дуга (найближча голівка біля кожного кінця)
  const dec = new Map<Arc, Dec>()
  const tied = new Set<Head>()
  for (const a of arcs) {
    const st = nearestStaff(staves, (a.y0 + a.y1) / 2, (a.x0 + a.x1) / 2)
    const sp = st.sp
    const near = (x: number, y: number, lo: number, hi: number, dy: number): Head | null => {
      let best: Head | null = null
      let bk = Infinity
      for (const h of heads) {
        if (lo <= x - h.cx && x - h.cx <= hi && Math.abs(y - h.cy) <= dy * sp) {
          const k = Math.abs(y - h.cy)
          if (k < bk) {
            bk = k
            best = h
          }
        }
      }
      return best
    }
    let hl = near(a.x0, a.yl, -0.36 * sp, TIE_REACH * sp, 1.35)
    let hr = near(a.x1, a.yr, -TIE_REACH * sp, 0.36 * sp, 1.35) // 1,5 і 5,6 pt за звичайного розміру набору
    if (!pairOk(hl, hr)) {
      // ліги середніх нот акорду коротші за крайні й починаються далі від голівок: рівна дуга між двома голівками
      // однієї висоти — зв'язувальна й на півторній відстані
      const h1 = near(a.x0, a.yl, -0.36 * sp, 1.45 * TIE_REACH * sp, 1.35)
      const h2 = near(a.x1, a.yr, -1.45 * TIE_REACH * sp, 0.36 * sp, 1.35)
      if (pairOk(h1, h2) && Math.abs(a.yl - a.yr) < 0.3 * sp && !h1!.tie && !tied.has(h1!)) {
        hl = h1
        hr = h2
      }
    }
    const isTie = pairOk(hl, hr) && !otherPitch(hl!, hr!)
    if (isTie) tied.add(hl!)
    dec.set(a, [st, hl, hr, isTie])
  }
  untangleTies(arcs, dec, heads)
  for (const a of arcs) {
    const [st, hl, hr, isTie] = dec.get(a)!
    const sp = st.sp
    let kind: string | null = null
    let cl0: Chord | null = null
    let cr0: Chord | null = null
    if (isTie) {
      hl!.tie = true
      hr!.tie_src = hl
      kind = "tie"
    } else {
      const chordAt = (x: number, y: number, column = true): Chord | null => {
        // в акорду з цілих нот голівки бувають розведені в боки (секунда, унісон): рахується найближча голівка
        const hdist = (c: Chord) => (c.stem !== null ? Math.abs(c.x - x) : Math.min(...c.heads.map((h) => Math.abs(h.cx - x))))
        const vdist = (c: Chord) => {
          const ys = c.heads.map((h) => h.cy).concat(c.stem !== null ? [c.stem.y0, c.stem.y1] : [])
          return Math.max(Math.min(...ys) - y, y - Math.max(...ys), 0)
        }
        let cand = chords.filter((c) => c.size > 0.9 && hdist(c) <= SLUR_REACH * sp && c.staff.top - 9 * sp <= y && y <= c.staff.bot + 9 * sp)
        cand = cand.filter((c) => vdist(c) <= 2.6 * sp)
        if (!cand.length) return null
        // Два голоси стану в одну мить стоять майже в одному стовпці: серед нот одного стовпця лігу бере та, в якої
        // кінець дуги лежить (нота зі штилем). Стовпець — із запасом у проміжок.
        const pick = (items: Chord[], k1: (c: Chord) => number, k2: (c: Chord) => number): Chord => {
          let best = items[0]
          for (const c of items.slice(1)) {
            const a1 = k1(c)
            const b1 = k1(best)
            if (a1 < b1 || (a1 === b1 && k2(c) < k2(best))) best = c
          }
          return best
        }
        if (!column) return pick(cand, hdist, vdist)
        const bestH = Math.min(...cand.map(hdist))
        return pick(cand.filter((c) => hdist(c) <= bestH + 1.0 * sp), vdist, hdist)
      }
      let cl = chordAt(a.x0, a.yl)
      let cr = chordAt(a.x1, a.yr)
      if (cl === null || cr === null || cl === cr || cr.x <= cl.x) {
        cl = chordAt(a.x0, a.yl, false)
        cr = chordAt(a.x1, a.yr, false)
      }
      // Голівка секунди, розведена вбік, була окремою «нотою» і влита в акорд свого голосу; дуга, почата точно біля
      // неї, діставалась цій порожній оболонці й у запис не йшла.
      if (cl !== null && cl.merged_into) cl = cl.merged_into as Chord
      if (cr !== null && cr.merged_into) cr = cr.merged_into as Chord
      cl0 = cl
      cr0 = cr
      // Дуга почата чи скінчена біля ДРІБНОЇ ноти (свій ритм куплета): вона ближча до кінця дуги, ніж основна, — дуга
      // її, і в основний текст не йде.
      const cueAt = (x: number, y: number, main: Chord | null): boolean => {
        const nearC = chords.filter((c) => c.size <= 0.9 && Math.abs(c.x - x) <= SLUR_REACH * sp && c.staff.top - 9 * sp <= y && y <= c.staff.bot + 9 * sp)
        return nearC.length > 0 && (main === null || Math.min(...nearC.map((c) => Math.abs(c.x - x))) < Math.abs(main.x - x) - 0.3 * sp)
      }
      if (cueAt(a.x0, a.yl, cl) || cueAt(a.x1, a.yr, cr)) kind = "cue"
      else if (cl !== null && cr !== null && cl !== cr && cr.x > cl.x) {
        cl.slur_start += 1
        cr.slur_end += 1
        kind = "slur"
      } else if ((hl !== null || cl !== null) && a.x1 >= st.x1 - 3.5 * sp) {
        opens.push({ side: "right", head: hl, chord: cl, staff: st, arc: a })
        kind = "open"
      } else if ((hr !== null || cr !== null) && a.x0 <= Math.min(...(chords.some((c) => c.staff === st) ? chords.filter((c) => c.staff === st).map((c) => c.x) : [st.x0])) - 1.5 * sp) {
        opens.push({ side: "left", head: hr, chord: cr, staff: st, arc: a })
        kind = "open"
      }
    }
    if (kind === null) {
      // дуга біля дрібних нот (варіант ритму іншого куплета) — разом із ними в основний текст не йде
      const small = chords.filter((c) => c.size <= 0.9 && a.x0 - 2 * sp <= c.x && c.x <= a.x1 + 2 * sp && Math.abs(c.staff.cy - (a.y0 + a.y1) / 2) < 8 * sp)
      if (small.length) kind = "cue"
    }
    if (kind === null && (cl0 !== null || cr0 !== null)) {
      // Половина ліги біля тактової риски посеред системи (реприза, вольта): ліга, що переходить через риску, намальована
      // двома дугами — «до риски» і «після риски». Раніше «відкритими» половинами вважались лише дуги біля краю системи.
      // Нота біля дальнього кінця є, біля ближнього — риска, і між ними немає жодної ноти стану. Обидва боки могли знайти
      // одну й ту саму ноту (першу після риски): тоді нота — біля того кінця, що поруч із нею.
      let cl1 = cl0
      let cr1 = cr0
      if (cl0 !== null && cl0 === cr0) {
        if (Math.abs(a.x1 - cl0.x) <= 0.8 * sp && a.x0 < cl0.x - 1.2 * sp) cl1 = null
        else if (Math.abs(a.x0 - cl0.x) <= 0.8 * sp && a.x1 > cl0.x + 1.2 * sp) cr1 = null
      }
      if ((cl1 === null) !== (cr1 === null)) {
        const my = chords.filter((c) => c.staff === st && c.size > 0.9)
        const barsSt = barsAll.filter((g) => g.y0 <= st.bot && g.y1 >= st.top)
        if (cr1 === null) {
          const b = barsSt.filter((g) => g.x1 >= a.x1 - 1.2 * sp && g.x0 <= a.x1 + 3.2 * sp)
          if (b.length && !my.some((c) => a.x1 - 0.4 * sp < c.x && c.x < Math.max(...b.map((g) => g.x0)))) {
            const edge = !my.some((c) => c.x > a.x1 + 0.5 * sp)
            opens.push({ side: "right", head: hl, chord: cl1, staff: st, arc: a, bar: Math.min(...b.map((g) => g.cx)), edge })
            kind = "open"
          }
        } else {
          const b = barsSt.filter((g) => g.x0 <= a.x0 + 0.8 * sp && g.x1 >= a.x0 - 1.8 * sp)
          if (b.length && !my.some((c) => Math.max(...b.map((g) => g.x1)) < c.x && c.x < a.x0 - 0.4 * sp)) {
            const edge = !my.some((c) => c.x < a.x0 - 0.5 * sp)
            opens.push({ side: "left", head: hr, chord: cr1, staff: st, arc: a, bar: Math.max(...b.map((g) => g.cx)), edge })
            kind = "open"
          }
        }
      }
    }
    if (kind === null) {
      // Дуга починається за крапкою ноти й закінчується перед знаком альтерації наступної: найближчий край голівки далеко
      // (крапка й знак — на проміжок-півтора), але кінці дуги належать цим нотам. Ті самі допуски — для зв'язувальної ліги
      // (одна висота). Дуга, що виходить за 3,2 проміжка по вертикалі від нот (ноти зі штилями назовні), як і раніше, не береться.
      const dotsOf = (h: Head): number => Math.max(0, ...(owner.get(h) ?? []).map((c) => c.dots))
      const nearFar = (x: number, y: number, rightEnd: boolean): Head | null => {
        let best: Head | null = null
        let bk = Infinity
        for (const h of heads) {
          if (h.staff !== st) continue
          const d = rightEnd ? h.cx - x - (h.acc !== null ? 1.3 * sp : 0) : x - h.cx - 1.2 * sp * dotsOf(h)
          const okx = rightEnd ? -TIE_REACH * sp <= d && d <= 0.36 * sp : -0.36 * sp <= d && d <= TIE_REACH * sp
          if (okx && Math.abs(y - h.cy) <= 1.35 * sp) {
            const k = Math.abs(y - h.cy)
            if (k < bk) {
              bk = k
              best = h
            }
          }
        }
        return best
      }
      const chordFar = (x: number, y: number, rightEnd: boolean): Chord | null => {
        let best: Chord | null = null
        let bk: [number, number] | null = null
        for (const c of chords) {
          if (c.size <= 0.9 || c.staff !== st) continue
          let hd = c.stem !== null ? Math.abs(c.x - x) : Math.min(...c.heads.map((h) => Math.abs(h.cx - x)))
          if (!rightEnd && x > c.x) hd -= 1.2 * sp * c.dots
          if (rightEnd && x < c.x && c.heads.some((h) => h.acc !== null)) hd -= 1.3 * sp
          const ys = c.heads.map((h) => h.cy).concat(c.stem !== null ? [c.stem.y0, c.stem.y1] : [])
          const vd = Math.max(Math.min(...ys) - y, y - Math.max(...ys), 0)
          if (hd <= (SLUR_REACH + 0.2) * sp && vd <= 3.2 * sp) {
            const k: [number, number] = [pyRound(hd / (0.5 * sp)), vd]
            if (bk === null || k[0] < bk[0] || (k[0] === bk[0] && k[1] < bk[1])) {
              bk = k
              best = c
            }
          }
        }
        return best
      }
      const h1 = nearFar(a.x0, a.yl, false)
      const h2 = nearFar(a.x1, a.yr, true)
      if (pairOk(h1, h2) && !h1!.tie && h2!.tie_src === null && !otherPitch(h1!, h2!)) {
        h1!.tie = true
        h2!.tie_src = h1
        kind = "tie"
      } else {
        let c1 = chordFar(a.x0, a.yl, false)
        let c2 = chordFar(a.x1, a.yr, true)
        if (c1 !== null && c2 !== null && c1 !== c2 && c2.x > c1.x) {
          if (c1.merged_into) c1 = c1.merged_into as Chord
          if (c2.merged_into) c2 = c2.merged_into as Chord
          c1.slur_start += 1
          c2.slur_end += 1
          kind = "slur"
        }
      }
    }
    if (kind === null) {
      // Висока вузька «дуга» (вища за 3 проміжки, вдвічі-втричі вища за свою ширину) — не ліга: дужка системи «[» біля
      // лівого краю стану або рамка навколо двоповерхового позначення акорду («F♯ над A♯»); лиг із такою розкладкою не буває.
      const w = a.x1 - a.x0
      const h = a.y1 - a.y0
      if (h >= 3.0 * sp && h >= 1.4 * w && w <= 3.0 * sp) kind = "frame"
    }
    if (kind === null) {
      problems.push(`стр. ${pageNo + 1}: дуга не привязана к нотам: x ${fmt(a.x0, 0)}–${fmt(a.x1, 0)}, y ${fmt((a.y0 + a.y1) / 2, 0)}`)
      continue
    }
    a.used = kind
    for (const p of a.parts) p.used = kind
    if (kind === "frame") continue
    // заливка й рисочки стику всередині рамки дуги — її частини
    for (const g of gs) {
      if (!g.used && (g.lab === null || g.lab === "line") && g.x0 >= a.x0 - 0.6 && g.x1 <= a.x1 + 0.6 && g.y0 >= a.y0 - 0.6 && g.y1 <= a.y1 + 0.6 && g.h < 9) g.used = kind
    }
  }
  return opens
}
