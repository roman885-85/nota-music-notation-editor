/**
 * Слова під нотами, друга частина — куплети рядків по всій п'єсі (tools/scan/lyrics.py: off_tied, resolve_streams,
 * literal_hyphens).
 */
import { fmt, pyRound, pyRoundTo, type Dur, dEq } from "./geom"
import { Chord, settings } from "./music"
import { DefaultMap, maxKey, minKey, sorted, truthy } from "./py"
import type { System } from "./score"
import type { Line } from "./text"
import { type Got, type Syl, type SylGroup, SOFT, sylHasGlyphs } from "./lyrics-syll"

/** Набір куплетів рядка: номери або ['R'] — рядок без куплету (приспів, кода). */
export type VS = (number | string)[]
export const REFRAIN: VS = ["R"]
export const eqVS = (a: VS | null | undefined, b: VS | null | undefined) => {
  if (!a || !b) return (a ?? null) === (b ?? null)
  return a.length === b.length && a.every((x, i) => x === b[i])
}
const isRefrain = (v: VS | null | undefined) => eqVS(v, REFRAIN)

/** Прийнятий рядок слів. */
export type Rec = {
  kind: "above" | "below" | "low"
  sys: System
  si: number
  ln: Line
  vi: number
  got: Got[]
  sy: Syl[]
  pno: number
  extra: [Chord, string, number][]
  to_v2?: boolean
}

export type Info = Record<string, unknown> & { other_lines: [number, number, string][] }

type Seg = { ents: Got[]; given: VS | null; set?: VS; prefix?: boolean }
type LineRec = {
  kind: string
  k: number
  si: number
  base: number
  segs: Seg[]
  vi: number
  pno: number
  extra: [Chord, string, number][]
  sp: number
  rec: Rec
  tail: VS | null
  cont: boolean
  x0: number
  x1: number
  dead?: boolean
  link?: LineRec | null
  linked?: LineRec | null
  last?: VS
  reach?: boolean
}

export function lyrOf(n: Chord): Map<number, string | null> {
  if (!n.lyr) n.lyr = new Map<number, string | null>()
  return n.lyr as Map<number, string | null>
}
const hasLyr = (n: Chord) => !!n.lyr && (n.lyr as Map<number, string | null>).size > 0

/** Склад, що став на продовження зв'язувальної ліги, хоча наступна нота голосу в цьому рядку вільна. */
function offTied(recs: Rec[], notesOut: string[]) {
  let moved = 0
  let toStart = 0
  const tiedTo = (n: Chord, p: Chord) => n.heads.length > 0 && n.heads.every((h) => h.tie_src !== null && p.heads.some((h1) => h.tie_src === h1))
  const dashed = (n: Chord) => n.heads.some((h) => h.dashed)
  const seqs = new Map<string, [Chord[], Map<Chord, number>, Map<Chord, boolean>]>()
  const sysIds = new Map<System, number>()
  const seqOf = (sysm: System, si: number, voice: number) => {
    if (!sysIds.has(sysm)) sysIds.set(sysm, sysIds.size)
    const key = `${sysIds.get(sysm)}|${si}|${voice}`
    let v = seqs.get(key)
    if (!v) {
      const sq: Chord[] = []
      for (const m of sysm.measures) sq.push(...sorted((m.events.get(si) ?? []).filter((e): e is Chord => e instanceof Chord && e.size > 0.9 && (e.voice ?? 0) === voice), (e) => e.x))
      const under = new Map<Chord, boolean>()
      let depth = 0
      for (const e of sq) {
        under.set(e, depth > 0)
        depth = Math.max(0, depth + e.slur_start - e.slur_end)
      }
      v = [sq, new Map(sq.map((e, i) => [e, i])), under]
      seqs.set(key, v)
    }
    return v
  }
  for (const r of recs) {
    const got = r.got
    if (!got.length || r.kind !== "below") continue
    const sp = r.sys.staves[r.si].sp
    // зайняті ноти — по всьому рядку
    const row = recs.filter((o) => o.sys === r.sys && o.si === r.si && o.kind === r.kind && (o.vi === r.vi || Math.abs(o.ln.base - r.ln.base) < 0.5 * sp))
    const have = new Set<Chord>()
    for (const o of row) {
      for (const e of o.got) have.add(e[0])
      for (const x of o.extra) have.add(x[0])
    }
    if (recs.some((o) => o.kind === "above" && o.sys === r.sys && o.si === r.si)) continue
    if (new Set(row.flatMap((o) => o.got.map((e) => e[0].voice ?? 0))).size !== 1) continue
    got.forEach((ent, q) => {
      const [t, txt, hyph, grp] = ent
      if (!grp.length || grp.moved || !sylHasGlyphs(grp[0])) return
      const [sq, pos, under] = seqOf(r.sys, r.si, t.voice ?? 0)
      const k = pos.get(t)
      if (k === undefined || k === 0 || !tiedTo(t, sq[k - 1])) return
      // Пунктирна ліга — «для частини куплетів»: склад на ноті, до якої вона веде, стоїть по праву.
      if (dashed(t)) return
      let a = k - 1
      while (a > 0 && tiedTo(sq[a], sq[a - 1])) a--
      let b = k
      while (b + 1 < sq.length && tiedTo(sq[b + 1], sq[b]) && !dashed(sq[b + 1])) b++
      const start = sq[a]
      const nxt = b + 1 < sq.length ? sq[b + 1] : null
      if (sq.slice(a + 1, b + 1).some((e) => e !== t && have.has(e))) return
      const mid = sq.slice(a + 1, b + 1)
      if (!have.has(start)) {
        const cue = r.sys.measures.some((m) => (m.events.get(r.si) ?? []).some((e) => e instanceof Chord && e.size <= 0.9 && start.x - 1.0 * sp <= e.x && e.x <= t.x + 3.0 * sp))
        const held = recs.some((o) => !row.includes(o) && o.sys === r.sys && o.si === r.si && o.kind === r.kind && o.got.some((e) => e[0] === start) && !o.got.some((e) => mid.includes(e[0])))
        if (!cue && held && !start.slur_end && !under.get(start)) {
          got[q] = [start, txt, hyph, grp]
          have.delete(t)
          have.add(start)
          toStart++
          if (hasLyr(t)) t.lyr = new Map()
        }
        return
      }
      if (nxt === null || have.has(nxt) || sq.slice(k, b + 1).some((e) => e.slur_start)) return
      const lc = ((grp[0].c0 ?? grp[0].x0) + (grp[grp.length - 1].c1 ?? grp[grp.length - 1].x1)) / 2
      const between = lc - t.x > 1.0 * sp && nxt.x - lc <= 3.6 * sp
      const alike = nxt.x - lc <= 4.5 * sp && recs.some((o) => !row.includes(o) && o.sys === r.sys && o.si === r.si && o.kind === r.kind && o.got.some((e) => e[0] === nxt) && o.got.some((e) => e[0] === start) && !o.got.some((e) => mid.includes(e[0])))
      if (between || alike) {
        got[q] = [nxt, txt, hyph, grp]
        have.delete(t)
        have.add(nxt)
        moved++
        if (hasLyr(t)) t.lyr = new Map()
      }
    })
  }
  if (moved) notesOut.push(`слог, набранный у продолжения связующей лиги, записан на следующую ноту (лига не разрывается): ${moved}`)
  if (toStart) notesOut.push(`слог, набранный под продолжением связующей лиги, записан на её начало (другой куплет поёт с него, мелких нот своего ритма нет): ${toStart}`)
}

const gstaff = (sysm: System, si: number): number => {
  const map = (sysm.map as (number | number[])[] | undefined) ?? []
  const g = si < map.length ? map[si] : si
  return Array.isArray(g) ? g[0] : g
}

/** Куплети рядків слів — по всій п'єсі одразу (опис — у lyrics.py: resolve_streams). */
export function resolveStreams(systems: System[], recs: Rec[], problems: string[], notesOut: string[], info: Info) {
  if (!recs.length) return
  offTied(recs, notesOut)
  const order = new Map<System, number>()
  systems.forEach((sm, i) => order.set(sm, i))
  const lines: LineRec[] = []
  for (const r of recs) {
    if (!r.got.length) continue
    const segs: Seg[] = []
    let cur: Seg | null = null
    for (const ent of r.got) {
      const vsSyl = ent[3].find((sg) => sg.verses && sg.verses.length)
      const vs = vsSyl ? (vsSyl.verses as VS) : null
      if (cur === null || vs !== null) {
        cur = { ents: [], given: vs }
        segs.push(cur)
      }
      cur.ents.push(ent)
    }
    const xs = r.got.map((e) => e[0].x)
    const tailSyl = r.sy.find((sg) => sg.tail_verses && sg.tail_verses.length)
    lines.push({
      kind: r.kind,
      k: order.get(r.sys)!,
      si: gstaff(r.sys, r.si),
      base: r.ln.base,
      segs,
      vi: r.vi,
      pno: r.pno,
      extra: [...r.extra],
      sp: r.sys.staves[r.si].sp,
      rec: r,
      tail: tailSyl ? (tailSyl.tail_verses as VS) : null,
      cont: r.sy.length > 0 && !!r.sy[0].cont,
      x0: Math.min(...xs),
      x1: Math.max(...xs),
    })
  }
  const entsOf = (ln: LineRec): Got[] => ln.segs.flatMap((sg) => sg.ents)
  // Слово, розірване межею системи, співає один голос (див. lyrics.py).
  const byK = new DefaultMap<number, LineRec[]>(() => [])
  for (const ln of lines) byK.at(ln.k).push(ln)
  const rehome = (l: LineRec, sysm: System, kind: string, si: number, vc: number, other: string, paired: Set<LineRec>) => {
    const [note, txt, hyph, grp] = entsOf(l)[0]
    if (l.kind === kind && l.si === si && (note.voice ?? 0) === vc) return
    let li: number | null = null
    for (let q = 0; q < sysm.staves.length; q++) if (gstaff(sysm, q) === si) {
      li = q
      break
    }
    if (li === null) return
    const sp = sysm.staves[li].sp
    let cand: Chord[] = []
    for (const m of sysm.measures) for (const e of m.events.get(li) ?? []) if (e instanceof Chord && e.size > 0.9 && Math.abs(e.x - note.x) <= 1.6 * sp && (e.voice ?? 0) === vc) cand.push(e)
    const sameT = cand.filter((e) => e.part === note.part && e.t != null && note.t != null && dEq(e.t as Dur, note.t as Dur))
    let own: number | null = null
    for (let q = 0; q < sysm.staves.length; q++) if (sysm.staves[q] === note.staff) {
      own = q
      break
    }
    if (li === own) cand = sameT // свій стан: лише нота тієї самої миті
    else if (sameT.length) cand = sameT
    if (!cand.length) return
    const tgt = minKey(cand, (e) => Math.abs(e.x - note.x))
    if (tgt === note) return
    for (const sg of l.segs) if (sg.ents.length) sg.ents[0] = [tgt, txt, hyph, grp]
    const wasKind = l.kind
    const wasSi = l.si
    l.kind = kind
    l.si = si
    l.x0 = l.x1 = tgt.x
    const r = l.rec
    r.got = [[tgt, txt, hyph, grp]]
    r.kind = kind as Rec["kind"]
    r.si = li
    if (hasLyr(note)) note.lyr = new Map()
    notesOut.push(`стр. ${l.pno + 1}: одинокий слог «${txt}» у края системы отнесён к голосу, где стоит другая половина слова («${other}»)`)
    // Ряди однієї вертикалі — одному голосу.
    for (const o of byK.at(l.k)) {
      const es = entsOf(o)
      if (o === l || paired.has(o) || es.length !== 1 || es[0][0] !== note || o.kind !== wasKind || o.si !== wasSi || es[0][2] || o.cont) continue
      for (const sg of o.segs) if (sg.ents.length) sg.ents[0] = [tgt, es[0][1], es[0][2], es[0][3]]
      o.kind = kind
      o.si = si
      o.x0 = o.x1 = tgt.x
      const q = o.rec
      q.got = [[tgt, es[0][1], es[0][2], es[0][3]]]
      q.kind = kind as Rec["kind"]
      q.si = li
    }
  }
  for (const k of [...byK.keys()].sort((a, b) => a - b)) {
    if (!byK.has(k + 1) || systems[k].staves.length !== systems[k + 1].staves.length) continue
    const xmax = Math.max(...byK.at(k).map((l) => l.x1))
    const ends = sorted(byK.at(k).filter((l) => entsOf(l).length && entsOf(l)[entsOf(l).length - 1][2] && l.x1 >= xmax - 3.0), (l) => l.base)
    const conts = sorted(byK.at(k + 1).filter((l) => l.cont), (l) => l.base)
    if (!ends.length || ends.length !== conts.length) continue
    const paired = new Set<LineRec>(ends.concat(conts))
    ends.forEach((a, q) => {
      const c = conts[q]
      const last = entsOf(a)[entsOf(a).length - 1]
      const first = entsOf(c)[0]
      if (entsOf(a).length === 1 && !a.cont) rehome(a, systems[k], c.kind, c.si, first[0].voice ?? 0, first[1], paired)
      else if (entsOf(c).length === 1 && !first[2]) rehome(c, systems[k + 1], a.kind, a.si, last[0].voice ?? 0, last[1], paired)
    })
  }
  const groups = new DefaultMap<string, LineRec[]>(() => [])
  const gkey = new Map<string, [string, number, number]>()
  for (const ln of lines) {
    const key = `${ln.kind}|${ln.si}|${ln.k}`
    gkey.set(key, [ln.kind, ln.si, ln.k])
    groups.at(key).push(ln)
  }
  const overlap = (a: LineRec, b: LineRec): boolean => {
    const xa = entsOf(a).map((e) => e[0].x).sort((p, q) => p - q)
    const xb = entsOf(b).map((e) => e[0].x).sort((p, q) => p - q)
    if (!xa.length || !xb.length) return false
    const [small, big] = xa.length <= xb.length ? [xa, xb] : [xb, xa]
    if (small.filter((x) => big.some((y) => Math.abs(x - y) <= 2.0)).length >= Math.max(1, 0.3 * small.length)) return true
    const w = Math.min(a.x1 - a.x0, b.x1 - b.x0)
    let ext: boolean
    if (w > 0) ext = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) >= 0.3 * w
    else ext = (a.x0 >= b.x0 - 2 && a.x1 <= b.x1 + 2) || (b.x0 >= a.x0 - 2 && b.x1 <= a.x1 + 2)
    if (!ext) return false
    // …але не рядки, що йдуть упереміш
    let runs = 0
    let last: number | null = null
    const all = sorted([...xa.map((x) => [x, 0] as [number, number]), ...xb.map((x) => [x, 1] as [number, number])], (p) => [p[0], p[1]])
    for (const [, who] of all) {
      if (who !== last) {
        runs++
        last = who
      }
    }
    return runs < 4
  }
  const seqs = new DefaultMap<string, LineRec[][]>(() => []) // (вид, стан) → блоки по порядку читання
  const cmpG = (a: string, b: string) => {
    const x = gkey.get(a)!
    const y = gkey.get(b)!
    if (x[0] !== y[0]) return x[0] < y[0] ? -1 : 1
    if (x[1] !== y[1]) return x[1] - y[1]
    return x[2] - y[2]
  }
  for (const gk of [...groups.keys()].sort(cmpG)) {
    const [kind, si] = gkey.get(gk)!
    const ls = sorted(groups.at(gk), (l) => l.x0)
    const merged: LineRec[] = []
    const pcs = ls.map((l) => ({ base: l.base, x0: l.x0, x1: l.x1, given: l.segs[0].given }))
    const near = (a: number, b: number) => Math.abs(a - b) < 0.6
    for (const ln of ls) {
      const barrier = (o: LineRec): boolean => {
        const g0 = o.x1
        const g1 = ln.x0
        const both = new Set(pcs.filter((p) => p.x1 <= g0 + 2 && pcs.some((t) => near(t.base, p.base) && t.x0 >= g1 - 2)).map((p) => pyRound(p.base)))
        let inside = pcs.filter((q) => !near(q.base, ln.base) && q.x0 > g0 + 2 && q.x1 < g1 - 2 && !pcs.some((r) => r !== q && near(r.base, q.base) && (r.x1 <= g0 + 2 || r.x0 >= g1 - 2)))
        let across = pcs.filter((q) => !near(q.base, ln.base) && !inside.includes(q) && q.x1 > g0 + 2 && q.x0 < g1 - 2)
        const lefts = [...new Set(pcs.filter((p) => p.x1 <= g0 + 2 && p.x1 >= o.x0 - 2 && p.x0 <= o.x1 + 2).map((p) => pyRoundTo(p.base, 1)))].sort((a, b) => a - b)
        if (lefts.length >= 2 && inside.length) {
          let step = Infinity
          for (let q = 0; q + 1 < lefts.length; q++) step = Math.min(step, lefts[q + 1] - lefts[q])
          const grid = inside.filter((q) => step > 1.0 && [lefts[lefts.length - 1] + step, lefts[lefts.length - 1] + 2 * step, lefts[0] - step, lefts[0] - 2 * step].some((y) => Math.abs(q.base - y) < 0.25 * step))
          if (grid.length) {
            inside = inside.filter((q) => !grid.includes(q))
            across = across.concat(grid)
          }
        }
        if (both.size >= 2) return new Set(inside.map((q) => pyRound(q.base))).size === both.size && !across.length
        for (const q of pcs) {
          if (near(q.base, ln.base) || q.given === null) continue
          if (!(q.x0 >= g0 - 2 && q.x1 <= g1 + 2)) continue
          if (!pcs.some((r) => r !== q && near(r.base, q.base) && (r.x1 < g0 || r.x0 > g1))) return true
        }
        return inside.length > 0 && !across.length
      }
      const twin = merged.find((o) => Math.abs(o.base - ln.base) < 0.6 && ln.x0 > o.x1 && !barrier(o)) ?? null
      if (twin === null) {
        merged.push(ln)
        continue
      }
      const first = ln.segs[0]
      if (first.given === null) {
        twin.segs[twin.segs.length - 1].ents.push(...first.ents)
        twin.segs.push(...ln.segs.slice(1))
      } else twin.segs.push(...ln.segs)
      twin.x1 = ln.x1
      twin.tail = ln.tail ?? twin.tail
      twin.extra.push(...ln.extra)
      ln.dead = true
    }
    let blks: LineRec[][] = []
    for (const ln of merged) {
      const b = blks.find((bb) => bb.some((o) => overlap(ln, o)))
      if (b) b.push(ln)
      else blks.push([ln])
    }
    // Ряди, що лягли на ноти різних голосів стану й з різною розстановкою складів, — слова двох голосів.
    const voiceOf = (l: LineRec) => {
      const es = entsOf(l)
      return es.length && es.filter((e) => (e[0].voice ?? 0) === 1).length > 0.7 * es.length ? 1 : 0
    }
    const parted: LineRec[][] = []
    for (const b of blks) {
      const rows = sorted(b, (l) => l.base)
      const vs = rows.map(voiceOf)
      const vsSorted = [...vs].sort((x, y) => x - y)
      if (vs.includes(0) && vs.includes(1) && vs.every((v, i) => v === vsSorted[i]) && !b.some((l) => l.segs[0].given !== null)) {
        const v0 = rows.filter((_, i) => vs[i] === 0)
        const v1 = rows.filter((_, i) => vs[i] === 1)
        const na = Math.max(...v0.map((l) => entsOf(l).length))
        const nb = Math.max(...v1.map((l) => entsOf(l).length))
        const xa = new Set(v0.flatMap((l) => entsOf(l).map((e) => pyRound(e[0].x))))
        const xb = new Set(v1.flatMap((l) => entsOf(l).map((e) => pyRound(e[0].x))))
        const [small, big] = xa.size <= xb.size ? [xa, xb] : [xb, xa]
        const shared = [...small].filter((x) => [...big].some((y) => Math.abs(x - y) <= 2)).length
        const n0 = new Set(v0.flatMap((l) => entsOf(l).map((e) => e[0])))
        const sameNote = v1.some((l) => entsOf(l).some((e) => n0.has(e[0])))
        if (!sameNote && (Math.abs(na - nb) >= 0.2 * Math.max(na, nb) || shared < 0.75 * small.size)) {
          notesOut.push(`стр. ${v0[0].pno + 1}: строки слов двух голосов одного стана («${entsOf(v0[0])[0][1]}» и «${entsOf(v1[0])[0][1]}») — каждая своему голосу, а не куплетами`)
          parted.push(v0, v1)
          continue
        }
      }
      parted.push(b)
    }
    blks = parted
    for (const b of blks) {
      // Посеред системи починається новий розділ зі своїми номерами: два блоки, а не один.
      const start = Math.min(...b.map((l) => l.x0))
      const xm = b.flatMap((l) => l.segs.filter((sg) => sg.given !== null && sg.ents.length && sg.ents[0][0].x > start + 1.0).map((sg) => sg.ents[0][0].x)).sort((p, q) => p - q)
      let done = false
      if (xm.length && b.some((l) => l.segs[0].given === null && l.x0 < xm[0] - 1.0)) {
        const xM = xm[0]
        const side = (sg: Seg) => (!sg.ents.length ? null : Math.max(...sg.ents.map((e) => e[0].x)) < xM - 0.5 ? "L" : Math.min(...sg.ents.map((e) => e[0].x)) >= xM - 0.5 ? "R" : "X")
        if (!b.some((l) => l.segs.some((sg) => side(sg) === "X")) && b.every((l) => l.segs.slice(0, 1).every((sg) => side(sg) !== "R" || sg.given !== null))) {
          const left: LineRec[] = []
          const right: LineRec[] = []
          for (const l of b) {
            const ls2 = l.segs.filter((sg) => side(sg) === "L")
            const rs = l.segs.filter((sg) => side(sg) === "R")
            if (ls2.length && rs.length) {
              const a: LineRec = { ...l, segs: ls2, x1: Math.max(...ls2.flatMap((sg) => sg.ents.map((e) => e[0].x))), tail: null, extra: l.extra.filter((x) => x[2] < xM) }
              const c: LineRec = { ...l, segs: rs, x0: Math.min(...rs.flatMap((sg) => sg.ents.map((e) => e[0].x))), cont: false, extra: l.extra.filter((x) => x[2] >= xM) }
              left.push(a)
              right.push(c)
              l.dead = true
              lines.push(a, c)
            } else if (rs.length) right.push(l)
            else left.push(l)
          }
          if (left.length && right.length) {
            seqs.at(`${kind}|${si}`).push(sorted(left, (l) => l.base), sorted(right, (l) => l.base))
            done = true
          }
        }
      }
      if (!done) seqs.at(`${kind}|${si}`).push(sorted(b, (l) => l.base))
    }
  }
  const normT = (x: string) => x.toLowerCase().replace(/[^а-яёіїєa-z]/g, "")
  for (const seq of seqs.values()) {
    // Хвіст одного рядка за кінцем решти поруч із блоком з одного рядка — той самий один рядок (приспів).
    let t = 0
    const heads = new Set<string>()
    while (t < seq.length) {
      const b = seq[t]
      const did = new Set<string>()
      // Свій текст другого голосу на висоті ряду куплету (див. lyrics.py).
      for (const l of b.length >= 2 ? [...b] : []) {
        const es = entsOf(l)
        if (l.segs.length !== 1 || es.length < 3) continue
        const vs = es.map((e) => e[0].voice ?? 0)
        let cut: number | null = null
        for (let q = 1; q < es.length - 1; q++) {
          if (!vs.slice(0, q).some((v) => v) && vs.slice(q).every((v) => v)) {
            cut = q
            break
          }
        }
        if (cut === null || es[cut - 1][2]) continue
        const x0 = es[cut][0].x
        const x1 = es[es.length - 1][0].x
        const xh = es[cut - 1][0].x
        const over: [LineRec, Got][] = []
        for (const o of b) if (o !== l) for (const e of entsOf(o)) if (x0 - 1.0 <= e[0].x && e[0].x <= x1 + 1.0) over.push([o, e])
        if (!over.length || new Set(over.map(([o]) => o)).size !== 1 || over.some(([, e]) => e[0].voice ?? 0)) continue
        const lead = over[0][0]
        if (entsOf(lead).filter((e) => xh + 1.0 < e[0].x && e[0].x < x0 - 1.0).length < 2) continue
        if (b.some((o) => o !== l && o !== lead && entsOf(o).some((e) => e[0].x > x0 - 1.0))) continue
        const tail = es.slice(cut)
        l.segs[0].ents = es.slice(0, cut)
        const nw: LineRec = { ...l, segs: [{ ents: tail, given: null }], cont: false, extra: [], x0, x1 }
        l.tail = null
        l.x1 = Math.max(...entsOf(l).map((e) => e[0].x))
        seq.splice(t + 1, 0, [nw])
        notesOut.push(`стр. ${l.pno + 1}: конец ряда куплета («${tail[0][1]}…») стоит у нот второго голоса под словами первого — это свой текст второго голоса, а не слова куплета`)
      }
      while (b.length >= 2) {
        const lasts = b.map((l) => Math.max(...entsOf(l).map((e) => e[0].x)))
        const firsts = b.map((l) => Math.min(...entsOf(l).map((e) => e[0].x)))
        let changed = false
        for (let i = 0; i < b.length; i++) {
          const l = b[i]
          const nb = t + 1 < seq.length ? seq[t + 1] : null
          const sg = l.segs[l.segs.length - 1]
          const lim = Math.max(...lasts.filter((_, j) => j !== i))
          const tail = sg.ents.filter((e) => e[0].x > lim + 1.0)
          if (!did.has("tail") && tail.length && tail.length < sg.ents.length) {
            const one = nb !== null && nb.length === 1 && nb[0].segs[0].given === null
            const fits = one && (nb![0].k === l.k || !!tail[tail.length - 1][2] === !!nb![0].cont || (settings.STYLE === "font" && !!tail[tail.length - 1][2]))
            const lone = b.length >= 3 && i > 0 && tail.length >= 3 && (sg.given === null || sg.given.length === 1) && !sg.ents[sg.ents.length - tail.length - 1][2]
            if (fits || lone) {
              if (lone) heads.add(tail.slice(0, 2).map((e) => normT(e[1])).join("\u0001"))
              sg.ents = sg.ents.filter((e) => !tail.includes(e))
              const nw: LineRec = { ...l, segs: [{ ents: tail, given: null }], cont: false, extra: [], x0: tail[0][0].x, x1: tail[tail.length - 1][0].x }
              l.tail = null
              l.x1 = Math.max(...entsOf(l).map((e) => e[0].x))
              seq.splice(t + 1, 0, [nw])
              did.add("tail")
              changed = true
              break
            }
          }
          const pb = t > 0 ? seq[t - 1] : null
          const sg0 = l.segs[0]
          const lim0 = Math.min(...firsts.filter((_, j) => j !== i))
          const head = sg0.ents.filter((e) => e[0].x < lim0 - 1.0)
          if (!did.has("head") && head.length && head.length < sg0.ents.length && sg0.given === null) {
            const fits = pb !== null && pb.length === 1 && (pb[0].k === l.k || !!entsOf(pb[0])[entsOf(pb[0]).length - 1][2] === !!l.cont)
            const lone = b.length >= 3 && i > 0 && head.length >= 3 && !head[head.length - 1][2] && !l.cont
            if (fits || lone) {
              if (lone) heads.add(head.slice(0, 2).map((e) => normT(e[1])).join("\u0001"))
              sg0.ents = sg0.ents.filter((e) => !head.includes(e))
              const nw: LineRec = { ...l, segs: [{ ents: head, given: null }], tail: null, extra: [], x0: head[0][0].x, x1: head[head.length - 1][0].x }
              l.cont = false
              l.x0 = Math.min(...entsOf(l).map((e) => e[0].x))
              seq.splice(t, 0, [nw])
              t++
              did.add("head")
              changed = true
              break
            }
          }
        }
        if (!changed) break
      }
      t++
    }
    // те саме посеред ряду: решта рядів під цими нотами порожні, а після них тривають
    for (const need of [3, 2]) {
      for (const b of seq) {
        if (b.length < 3) continue
        b.forEach((l, i) => {
          if (i === 0) return
          const others = b.filter((o) => o !== l).flatMap((o) => entsOf(o).map((e) => e[0].x))
          let q = 0
          while (q < l.segs.length) {
            const sg = l.segs[q]
            const ents = sg.ents
            if ((sg.given === null || (!isRefrain(sg.given) && sg.given.length === 1)) && ents.length >= need + 2) {
              const alone = ents.map((e) => !others.some((x) => Math.abs(e[0].x - x) <= 1.0))
              let a = 1
              while (a < ents.length - 1) {
                if (!alone[a] || alone[a - 1]) {
                  a++
                  continue
                }
                let z = a
                while (z + 1 < ents.length && alone[z + 1]) z++
                if (z + 1 < ents.length && !ents[a - 1][2] && !others.some((x) => ents[a][0].x - 1.0 <= x && x <= ents[z][0].x + 1.0)) {
                  const n = z - a + 1
                  const h2 = ents.slice(a, a + 2).map((e) => normT(e[1])).join("\u0001")
                  const ok3 = need === 3 && n >= 3 && !ents[z][2]
                  const ok2 = need === 2 && n === 2 && heads.has(h2)
                  if (ok3 || ok2) {
                    if (ok3) heads.add(h2)
                    l.segs.splice(q, 1, { ents: ents.slice(0, a), given: sg.given }, { ents: ents.slice(a, z + 1), given: REFRAIN, prefix: ok2 }, { ents: ents.slice(z + 1), given: sg.given })
                    q++
                    break
                  }
                }
                a = z + 1
              }
            }
            q++
          }
        })
      }
    }
    // текст із номером кінчається там, де правіше починаються рядки без номера
    for (const b of seq) {
      for (const l of b) {
        let q = 0
        while (q < l.segs.length) {
          const sg = l.segs[q]
          if (sg.given !== null && sg.ents.length) {
            const xFrom = sg.ents[0][0].x
            const other = b.filter((o) => o !== l).flatMap((o) => o.segs.filter((g) => g.given === null).flatMap((g) => g.ents.map((e) => e[0].x))).filter((x) => x > xFrom + 1.0)
            if (other.length) {
              const lim = Math.min(...other) - 1.0
              const keep = sg.ents.filter((e) => e[0].x < lim)
              const rest = sg.ents.filter((e) => !keep.includes(e))
              if (keep.length && rest.length) {
                sg.ents = keep
                l.segs.splice(q + 1, 0, { ents: rest, given: null })
              }
            }
          }
          q++
        }
      }
    }
  }
  // рядки куплетів починаються разом; рядок без номера, що вступає на три ноти пізніше, — слова іншого голосу
  for (const seq of seqs.values()) {
    for (const b of seq) {
      if (b.length < 2) continue
      const cols = [...new Set(b.flatMap((l) => entsOf(l).map((e) => pyRoundTo(e[0].x, 1))))].sort((p, q) => p - q)
      const first = b.map((l) => cols.indexOf(pyRoundTo(Math.min(...entsOf(l).map((e) => e[0].x)), 1)))
      const ref = b.length >= 3 ? [...first].sort((p, q) => p - q)[Math.floor(first.length / 2)] : Math.min(...first)
      b.forEach((l, i) => {
        const f0 = first[i]
        if (f0 - ref >= 3 && l.segs[0].given === null && !b.some((o) => o.segs[0].given !== null)) {
          problems.push(`стр. ${l.pno + 1}: строка слов вступает позже остальных («${entsOf(l)[0][1]}», x ${fmt(l.x0, 0)}) и без номера куплета — похоже на слова другого голоса, а не на куплет`)
        }
      })
    }
  }
  const clash = (a: LineRec, l: LineRec) => l.k !== a.k && !!entsOf(a)[entsOf(a).length - 1][2] !== !!l.cont
  let below: LineRec[] = []
  const brokenKey = (a: LineRec, l: LineRec) => `${noteId(a)}>${noteId(l)}`
  const assignSets = (broken: Set<string>): [LineRec, LineRec][] => {
    for (const l of below) {
      l.link = null
      l.linked = null
    }
    const out: [LineRec, LineRec][] = []
    for (const seq of seqs.values()) {
      let prev: LineRec[] | null = null
      const single: LineRec[] = []
      for (const b of seq) {
        const n = b.length
        const firsts = b.map((l) => l.segs[0].given)
        let src: LineRec[] | null = null
        if (prev !== null && firsts.every((f) => f === null)) {
          const pv: LineRec[] = prev
          const cands = [pv.filter((l) => l.reach), pv].filter((c) => c.length === n && !(n === 1 && pv.length >= 2))
          if (cands.length) src = minKey(cands, (c) => c.reduce((s, a, i) => s + (i < b.length && clash(a, b[i]) ? 1 : 0), 0))
        }
        let sets: (VS | null)[] = [...firsts]
        if (src !== null) {
          b.forEach((l, i) => {
            const cut = broken.has(brokenKey(src![i], l))
            if (n === 1 && cut) return
            sets[i] = src![i].last!
          })
        }
        const anchors: [number, number][] = []
        firsts.forEach((f, j) => {
          if (f !== null && f.length === 1 && typeof f[0] === "number" && (f[0] as number) - j >= 1) anchors.push([j, f[0] as number])
        })
        const own = (i: number): VS => {
          if (src !== null && firsts[i] === null && sets[i] !== null) return sets[i]!
          if (anchors.length) {
            const [j, v] = minKey(anchors, (a) => [Math.abs(a[0] - i), a[0] > i])
            return [Math.max(1, v + (i - j))]
          }
          return [i + 1]
        }
        if (sets.every((x) => x === null)) sets = n === 1 ? [REFRAIN] : b.map((_, i) => [i + 1])
        else sets = sets.map((s, i) => (s !== null ? s : own(i)))
        const lasts = b.map((l) => Math.max(...entsOf(l).map((e) => e[0].x)))
        const mx = Math.max(...lasts)
        b.forEach((l, i) => {
          l.segs[0].set = sets[i]!
          for (const sg of l.segs.slice(1)) sg.set = sg.given !== null ? sg.given : isRefrain(sets[i]) && n === 1 ? REFRAIN : own(i)
          l.last = l.tail ?? l.segs[l.segs.length - 1].set
          l.reach = lasts[i] >= mx - 1.0
        })
        // зв'язки: рядок продовжує той рядок попереднього блоку, що співав ті самі куплети
        if (prev !== null) {
          for (const l of b) {
            const pv: LineRec[] = prev
            let a: LineRec | null = sorted(pv, (x) => !x.reach).find((x) => x.link == null && eqVS(x.last, l.segs[0].set)) ?? null
            if (n === 1 && pv.length === 1) {
              // Слова двох голосів одного стану йдуть упереміш: рядок продовжує свій рядок — того самого голосу.
              const vl = entsOf(l)[0][0].voice ?? 0
              let pick: LineRec | null = null
              for (const o of [...single].reverse().slice(0, 3)) {
                if (o.link != null || !eqVS(o.last, l.segs[0].set)) continue
                if (o.k === l.k && Math.min(o.x1, l.x1) - Math.max(o.x0, l.x0) > 0) continue
                if ((entsOf(o)[entsOf(o).length - 1][0].voice ?? 0) === vl) {
                  pick = o
                  break
                }
              }
              const twins = pv[0].k === l.k && Math.min(pv[0].x1, l.x1) - Math.max(pv[0].x0, l.x0) > 0
              if (pick !== null) a = pick
              else if (twins) a = null
            }
            if (a === null || broken.has(brokenKey(a, l))) continue
            // рядок із власним номером куплету правіше в тій самій системі починає новий текст
            if (l.k === a.k && l.segs[0].given !== null && entsOf(a)[entsOf(a).length - 1][2]) continue
            a.link = l
            l.linked = a
            if (clash(a, l)) out.push([a, l])
          }
        }
        prev = b
        if (n === 1) single.push(b[0])
        else single.length = 0
      }
    }
    return out
  }
  const orphans = (): [[LineRec, Seg][], LineRec[]] => {
    const ends: [LineRec, Seg][] = []
    const starts: LineRec[] = []
    for (const l of below) {
      l.segs.forEach((sg, q) => {
        if (!sg.ents.length) return
        const lastseg = q === l.segs.length - 1
        const goesOn = !lastseg && l.segs[q + 1].ents.length > 0 && sg.set!.some((v) => l.segs[q + 1].set!.includes(v))
        if (sg.ents[sg.ents.length - 1][2] && !goesOn && !(lastseg && l.link != null) && !sg.prefix) ends.push([l, sg])
      })
      if (l.cont && l.linked == null) starts.push(l)
    }
    return [ends, starts]
  }
  const seen = new Set<LineRec>()
  for (const seq of seqs.values()) for (const b of seq) for (const l of b) if (!seen.has(l)) {
    seen.add(l)
    below.push(l)
  }
  below = sorted(below, (l) => [l.k, l.x0])
  let odd = assignSets(new Set())
  let [ends, starts] = orphans()
  const broken = new Set<string>()
  // незбіг у зв'язку «за порядком»: якщо поруч є обірване слово без продовження — зв'язок хибний
  let spareE = ends.length
  let spareS = starts.length
  for (const [a, l] of odd) {
    if (l.cont && spareE > 0) {
      broken.add(brokenKey(a, l))
      spareE--
    } else if (!l.cont && spareS > 0) {
      broken.add(brokenKey(a, l))
      spareS--
    }
  }
  if (broken.size) {
    odd = assignSets(broken)
    ;[ends, starts] = orphans()
  }
  // Ворота: куплет, якого більше ніде немає.
  for (const seq of seqs.values()) {
    const tops = new Map<number, number>()
    seq.forEach((bb, bi) => {
      const vs = bb.flatMap((o) => o.segs.filter((g) => g.set && g.set.length && !isRefrain(g.set)).flatMap((g) => g.set as number[]))
      if (bb.length >= 2 && vs.length) tops.set(bi, Math.max(...vs))
    })
    seq.forEach((bb, bi) => {
      const others = [...tops.entries()].filter(([j]) => j !== bi).map(([, v]) => v)
      if (!others.length) return
      for (const l of bb) {
        const sg0 = l.segs[0]
        if (sg0.given !== null || isRefrain(sg0.set) || l.linked != null) continue
        const mx = Math.max(...(sg0.set as number[]))
        if (mx >= 2 && mx > Math.max(...others)) problems.push(`стр. ${l.pno + 1}: строка слов «${entsOf(l)[0][1]}…» сочтена куплетом ${mx}, а такого куплета больше нигде нет — счёт строк в этой системе сбит`)
      }
    })
  }
  for (const [a, l] of odd) if (l.cont) notesOut.push(`стр. ${l.pno + 1}: строка слов начата знаком продолжения, а перед ней целое слово: «${entsOf(a)[entsOf(a).length - 1][1]}» | «${entsOf(l)[0][1]}»`)
  const freeStarts = [...starts]
  const leftEnds: [LineRec, Seg][] = []
  const pair = (l: LineRec, sg: Seg, cand: LineRec[]) => {
    const later = cand.filter((s) => s.k > l.k || (s.k === l.k && s.x0 > l.x0))
    const pick = (later.length ? later : cand)[0]
    freeStarts.splice(freeStarts.indexOf(pick), 1)
    notesOut.push(`слово «${sg.ents[sg.ents.length - 1][1]}-» продолжается не в следующей строке того же стана, а на другом стане или после перехода (кода, вольта): «${entsOf(pick)[0][1]}»`)
  }
  for (const [l, sg] of ends) {
    const cand = freeStarts.filter((s) => s !== l && eqVS(s.segs[0].set, sg.set))
    if (cand.length) pair(l, sg, cand)
    else leftEnds.push([l, sg])
  }
  for (const [l, sg] of leftEnds) {
    const cand = freeStarts.filter((s) => s !== l)
    if (cand.length) pair(l, sg, cand)
    else problems.push(`стр. ${l.pno + 1}: слово оборвано: после «${sg.ents[sg.ents.length - 1][1]}-» нет продолжения`)
  }
  for (const l of freeStarts) {
    // друге закінчення того самого слова (текст наступної вольти)
    const alt = below.filter((e) => e.link != null && e.link !== l && (e.k < l.k || (e.k === l.k && e.x0 < l.x0)) && entsOf(e)[entsOf(e).length - 1][2] && eqVS(e.link.segs[0].set, l.segs[0].set) && entsOf(e.link)[0][1].replace(/-+$/, "") === entsOf(l)[0][1].replace(/-+$/, ""))
    if (alt.length) {
      notesOut.push(`слово «${entsOf(alt[alt.length - 1])[entsOf(alt[alt.length - 1]).length - 1][1]}-» кончается дважды — по вольтам: «${entsOf(l)[0][1]}»`)
      continue
    }
    problems.push(`стр. ${l.pno + 1}: строка слов начинается с продолжения слова («-${entsOf(l)[0][1]}»), а начала у него нет`)
  }
  // запис на ноти
  for (const r of recs) {
    for (const ent of r.got) if (hasLyr(ent[0])) ent[0].lyr = new Map()
    for (const [note] of r.extra) if (hasLyr(note)) note.lyr = new Map()
  }
  const succ = new Map<string, Chord>()
  const succKey = (n: Chord, idx: number) => `${noteId(n)}|${idx}`
  const allSets = below.flatMap((l) => l.segs.filter((sg) => sg.set && !isRefrain(sg.set)).flatMap((sg) => sg.set as number[]))
  const topVerse = Math.max(...(allSets.length ? allSets : [0]))
  const idxsOf = (st: VS): number[] => {
    if (isRefrain(st) || (topVerse >= 2 && st.length >= 2 && st.length === topVerse && st.every((v, i) => v === i + 1))) return [0]
    return (st as number[]).map((v) => v - 1)
  }
  // Другий рядок слів (див. lyrics.py).
  const lowSg = new Set<Seg>()
  const rowsBy = new DefaultMap<string, [LineRec, Seg][]>(() => [])
  for (const l of below) {
    if (l.kind !== "below") continue
    for (const sg of l.segs) {
      if (!sg.ents.length || !sg.set || !sg.set.length) continue
      for (const idx of idxsOf(sg.set)) rowsBy.at(`${l.si}|${l.k}|${idx}`).push([l, sg])
    }
  }
  for (const items of rowsBy.values()) {
    type Row = [number, number, number, number, [LineRec, Seg][], Chord[]]
    const rows: Row[] = []
    for (const [l, sg] of sorted(items, (it) => it[0].base)) {
      const ns = sg.ents.map((e) => e[0])
      const xs = ns.map((n) => n.x)
      if (rows.length && Math.abs(rows[rows.length - 1][0] - l.base) < 0.6) {
        const r = rows[rows.length - 1]
        r[1] = Math.min(r[1], Math.min(...xs))
        r[2] = Math.max(r[2], Math.max(...xs))
        r[3] += xs.length
        r[4].push([l, sg])
        r[5] = r[5].concat(ns)
      } else rows.push([l.base, Math.min(...xs), Math.max(...xs), xs.length, [[l, sg]], ns])
    }
    const voice = (ns: Chord[]) => (ns.filter((n) => (n.voice ?? 0) >= 1).length > 0.5 * ns.length ? 1 : 0)
    rows.forEach((r, i) => {
      for (const o of rows.slice(0, i)) {
        if (Math.min(o[2], r[2]) - Math.max(o[1], r[1]) < 0) continue // ідуть один за одним, а не один під одним
        const vo = voice(o[5])
        const vr = voice(r[5])
        if (vo === vr) continue
        const full = r[0] - o[0] >= 1.9 * r[4][0][0].sp
        const sec = vo === 1 ? o : r
        if (sec === o && !full) continue
        if (sec === r && !full && o[3] < r[3]) continue
        for (const [, sg] of sec[4]) lowSg.add(sg)
      }
    })
  }
  const lowmark = new Map<Chord, [Chord, boolean, boolean]>()
  for (const l of below) {
    l.segs.forEach((sg, q) => {
      const ids = idxsOf(sg.set!)
      sg.ents.forEach(([note, txt0, hyph0, grp], j) => {
        let txt = txt0
        let hyph = hyph0
        const lyr = lyrOf(note)
        let lm = lowmark.get(note)
        if (!lm) {
          lm = [note, false, false]
          lowmark.set(note, lm)
        }
        lm[lowSg.has(sg) ? 1 : 2] = true
        if (/\d/.test(txt)) problems.push(`стр. ${l.pno + 1}: в словах под нотами цифры: «${txt}»`)
        if (grp.moved) notesOut.push(`стр. ${l.pno + 1}: слог «${txt}» отодвинут соседним слогом — отнесён к началу лиги, а не к её продолжению`)
        if (l.kind !== "below") note.lyr_above = true
        if (hyph && !grp.moved && grp.length && grp[grp.length - 1].ldash) {
          // довга рисочка за складом (шрифтовий набір): перенос слова через репризу, лише якщо такт складу кінчається
          // знаком повтору, а наступний склад ряду — уже за ним; інакше це тире в тексті
          let nx: Chord | null = j + 1 < sg.ents.length ? sg.ents[j + 1][0] : null
          if (nx === null && q < l.segs.length - 1 && l.segs[q + 1].ents.length) nx = l.segs[q + 1].ents[0][0]
          const p = note.part
          if (!(p != null && p.rep_end && (nx === null || nx.part !== p))) {
            hyph = false
            txt = txt + " –"
            info.text_dash = ((info.text_dash as number) ?? 0) + 1
          }
        }
        for (const idx of ids) {
          if (lyr.has(idx) && (lyr.get(idx) ?? "").replace(/-+$/, "") !== txt.replace(/-+$/, "")) {
            problems.push(`стр. ${l.pno + 1}: два слога одного куплета на одной ноте (x ${fmt(note.x, 0)}): «${lyr.get(idx)}» и «${txt}»`)
          }
          lyr.set(idx, txt + (hyph ? "-" : ""))
          let nxt: Chord | null = j + 1 < sg.ents.length ? sg.ents[j + 1][0] : null
          // За складом стоїть знак «//» (далі — текст наступної вольти): слово продовжується з початку повтору.
          if (nxt !== null && !grp.moved && grp.some((x) => x.before_sep)) nxt = null
          if (nxt === null && q === l.segs.length - 1 && l.link != null) nxt = entsOf(l.link)[0][0]
          if (nxt === null && q < l.segs.length - 1 && l.segs[q + 1].ents.length && idxsOf(l.segs[q + 1].set!).includes(idx)) nxt = l.segs[q + 1].ents[0][0]
          if (nxt !== null) succ.set(succKey(note, idx), nxt)
        }
      })
    })
    for (const [note, t] of l.extra) {
      const sg = minKey(l.segs, (g) => (g.ents.length ? Math.min(...g.ents.map((e) => Math.abs(e[0].x - note.x))) : 1e9))
      const lyr = lyrOf(note)
      // Другий склад того самого слова на тій самій ноті пишеться разом: «Звёз-» + «ды» → «Звёзды».
      for (const idx of idxsOf(sg.set!)) {
        const had = lyr.get(idx) || ""
        lyr.set(idx, had.endsWith("-") ? had.slice(0, -1) + t : (had ? had + " " : "") + t)
      }
    }
  }
  let nLow = 0
  for (const [note, low, main] of lowmark.values()) {
    note.lyr_low = low && !main
    if (note.lyr_low) nLow++
  }
  if (nLow) notesOut.push(`слогов второй строки слов (свой текст другого голоса стана под основным рядом): ${nLow}`)
  // Ворота проти мовчазної втрати: кожен склад кожного рядка слів мусить після запису стояти на своїй ноті.
  const lost: string[] = []
  for (const r of recs) {
    for (const ent of r.got) {
      const core = ent[1].replaceAll(SOFT, "").replace(/-+$/, "").trim()
      if (core && ![...(ent[0].lyr as Map<number, string | null> | undefined)?.values() ?? []].some((v) => (v || "").includes(core))) lost.push(core)
    }
    for (const [note, t] of r.extra) {
      const core = t.replace(/-+$/, "").trim()
      if (core && ![...(note.lyr as Map<number, string | null> | undefined)?.values() ?? []].some((v) => (v || "").includes(core))) lost.push(core)
    }
  }
  if (lost.length) problems.push(`слоги строк слов, не попавшие на свои ноты, — ${lost.length}: «${lost.slice(0, 8).join(" ")}»`)
  ;(systems[0] as { _hyph?: unknown })._hyph = [recs, succ, info]
}

let ids = new WeakMap<object, number>()
let nextId = 1
export function noteId(o: object): number {
  let v = ids.get(o)
  if (v === undefined) {
    v = nextId++
    ids.set(o, v)
  }
  return v
}
export function resetIds() {
  ids = new WeakMap()
  nextId = 1
}

/**
 * Перенос, після якого в тому самому голосі й куплеті йде не продовження слова: з'єднувальна риска тягнулася б через
 * увесь рядок — пишеться дефіс-літера, без з'єднання. Викликається з export.build.
 */
export function literalHyphens(systems: System[]) {
  const st = systems.length ? ((systems[0] as { _hyph?: [Rec[], Map<string, Chord>, Info] | null })._hyph ?? null) : null
  if (st === null) return
  const [recs, succ, info] = st
  ;(systems[0] as { _hyph?: unknown })._hyph = null
  const pos = new Map<Chord, [number, number, number, number]>()
  systems.forEach((sm, k) => {
    sm.measures.forEach((m, mi) => {
      for (const [si, evs] of m.events) {
        const map = (sm.map as (number | number[])[]) ?? []
        let g = si < map.length ? map[si] : si
        if (Array.isArray(g)) g = g[0]
        for (const e of evs) if (e instanceof Chord) pos.set(e, [k, mi, e.x, g as number])
      }
    })
  })
  const streams = new DefaultMap<string, Chord[]>(() => [])
  const streamKey = new Map<string, [number, number, number]>()
  const byid = new Set<Chord>()
  for (const r of recs) for (const ent of r.got) byid.add(ent[0])
  for (const r of recs) {
    for (const ent of r.got) {
      const note = ent[0]
      if (!pos.has(note) || !hasLyr(note)) continue
      for (const idx of (note.lyr as Map<number, string | null>).keys()) {
        const key = `${pos.get(note)![3]}|${note.voice ?? 0}|${idx}`
        streamKey.set(key, [pos.get(note)![3], note.voice ?? 0, idx])
        streams.at(key).push(note)
      }
    }
  }
  for (const [key, ns] of streams) {
    const [gst, voice, idx] = streamKey.get(key)!
    const uniqMap = new Map<Chord, Chord>()
    for (const n of ns) uniqMap.set(n, n)
    const uniq = sorted([...uniqMap.values()], (n) => pos.get(n)!.slice(0, 3))
    uniq.forEach((a, i) => {
      const b = i + 1 < uniq.length ? uniq[i + 1] : null
      const lyr = a.lyr as Map<number, string | null>
      const t = lyr.get(idx)!
      if (t.endsWith("-") && (b === null || succ.get(`${noteId(a)}|${idx}`) !== b)) {
        lyr.set(idx, t.slice(0, -1) + "‐")
        info.hyph_literal = ((info.hyph_literal as number) ?? 0) + 1
        let wn = succ.get(`${noteId(a)}|${idx}`) ?? null
        if (wn !== null && !byid.has(wn)) wn = null
        const why = wn === null ? "нет продолжения" : pos.get(wn)![3] !== gst ? "другой стан" : (wn.voice ?? 0) !== voice ? "другой голос" : "другая строка куплета"
        const hw = ((info.hyph_why as Record<string, number>) ??= {})
        hw[why] = (hw[why] ?? 0) + 1
      }
    })
  }
}

export { maxKey, truthy, type SylGroup }
