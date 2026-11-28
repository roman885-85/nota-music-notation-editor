/**
 * Такти з подіями → документ Nota (tools/scan/export.py: build, staff_layout, staff_ident, chord_english): висоти нот,
 * знаки альтерації, ліги, розкладка станів, назви партій; далі — проходи доведення (export-post.ts).
 *
 * Висота — зі ступеня стану й ключа; знак альтерації діє до кінця такту на своєму ступені (і через лігу в наступний
 * такт), інакше — знаки при ключі.
 */
import { durStr, type NDoc, type NEv, type NMeasure, type NStaff, splitGap } from "./doc-util"
import { barePrepositions, capsBreak, chordNames, dashedMarks, fineReturn, fixTies, grandStaff, joinHairpins, leadDashes, orderInWords, splitShared, tiedSyllables, verseRepeats } from "./export-post"
import { Counter, dAdd, dEq, dGt, dLt, dMax, dNum, type Dur, dSub, mod, pyRound, pyRoundTo, range } from "./geom"
import { resolveLyrics } from "./lyrics"
import { literalHyphens } from "./lyrics-streams"
import type { LabelItem } from "./marks"
import { Chord, type Ev, type Head, Rest } from "./music"
import { maxKey, minKey, rstrip, sorted, splitWs, strip, truthy } from "./py"
import type { Bar, System } from "./score"

export type { NDoc } from "./doc-util"

const CLEF_BASE: Record<string, number> = { G: 30, F: 18, G8: 23 } // діатонічний номер нижньої лінії стану
const SHARPS = "FCGDAEB"
const FLATS = "BEADGCF"

export function keyAlter(key: number): Record<string, number> {
  if (key > 0) return Object.fromEntries([...SHARPS.slice(0, key)].map((l) => [l, 1]))
  if (key < 0) return Object.fromEntries([...FLATS.slice(0, -key)].map((l) => [l, -1]))
  return {}
}

export function pitchName(step: number, clef: string, alter: number): [string, string] {
  if (!(clef in CLEF_BASE)) throw new Error(`'${clef}'`)
  const dn = CLEF_BASE[clef] + step
  const letter = "CDEFGAB"[mod(dn, 7)]
  const octave = Math.floor(dn / 7)
  return [letter + (alter > 0 ? "#".repeat(alter) : "b".repeat(-alter)) + octave, letter]
}

/** Буквений акорд видання (німецький запис: H — сі, B — сі-бемоль) → запис Nota (англійський: B і Bb). */
export function chordEnglish(text: string): string {
  const one = (root: string, acc: string | undefined) => {
    const a = acc || ""
    if (root === "H") return "B" + a
    if (root === "B" && !a) return "Bb"
    return root + a
  }
  // Німецькі назви зі складом: «Fm/As», «Es», «Fis». У корені акорду — лише коли далі не «us» («Asus4»).
  const ger = (name: string) => (name[0] === "H" ? "B" : name[0]) + (name.endsWith("s") && !name.endsWith("is") ? "b" : "#")
  const out: string[] = []
  for (const tok of splitWs(text)) {
    const i = tok.indexOf("/")
    let head = i >= 0 ? tok.slice(0, i) : tok
    let bass = i >= 0 ? tok.slice(i + 1) : ""
    const mg = /^(As|Es|[CDFGH]es|[ACDEFGH]is)(?=$|m(?!aj)|maj|dim|aug|\d|\+)/.exec(head)
    head = mg ? ger(mg[1]) + head.slice(mg[0].length) : head.replace(/^([A-H])(#|b)?/, (_, r: string, a: string | undefined) => one(r, a))
    if (bass) bass = /^(As|Es|[CDFGH]es|[ACDEFGH]is)$/.test(bass) ? ger(bass) : bass.replace(/^([A-H])(#|b)?/, (_, r: string, a: string | undefined) => one(r, a))
    out.push(head + (bass ? "/" + bass : ""))
  }
  return out.join(" ")
}

const SOLO_RE = /^(solo|soli|соло)(?![a-zа-яё])/iu
const ROLE_OF: Record<string, string> = { S: "S", С: "S", A: "A", А: "A", T: "T", Т: "T", B: "B", Б: "B", В: "B" }
type Ident = [boolean, string[]]
type MapEntry = number | number[]
const labelsOf = (s: System) => (s.labels as Map<number, LabelItem[]> | undefined) ?? new Map<number, LabelItem[]>()
const uniq = <T>(a: T[]) => [...new Set(a)]

/** Хто співає стан системи: [сольний чи, голоси] — з підписів ліворуч і зі слова «Solo T.» біля першої ноти. */
export function staffIdent(s: System, li: number): Ident {
  const labs = labelsOf(s).get(li) ?? []
  const roles = sorted(labs, (it) => [pyRound(it[0] / 4.0), it[1]])
    .map((it) => it[3])
    .filter((r): r is string => !!r)
  let txt = ""
  for (const m of s.measures) {
    const evs = (m.events.get(li) ?? []).filter((e) => e instanceof Chord)
    if (evs.length) {
      // слово «Solo» над станом у два голоси записано біля ноти верхнього голосу: дивляться всі ноти першої вертикалі
      const x0 = Math.min(...evs.map((e) => e.x))
      const sp = s.staves[li].sp
      txt = sorted(evs, (e) => e.x).find((e) => e.x - x0 <= 1.6 * sp && e.txt)?.txt ?? ""
      break
    }
  }
  const st = strip(txt)
  const mm = SOLO_RE.exec(st)
  const rs = [...roles]
  if (mm) for (const m2 of st.slice(mm[0].length).matchAll(/(?<![A-Za-zА-Яа-яЁё])([SATBСАТБВ])(?![A-Za-zА-Яа-яЁё])/gu)) rs.push(ROLE_OF[m2[1]])
  return [!!mm, uniq(rs)]
}

function* combinations(n: number, k: number): Generator<number[]> {
  const idx = range(k)
  if (k > n) return
  while (true) {
    yield [...idx]
    let i = k - 1
    while (i >= 0 && idx[i] === i + n - k) i--
    if (i < 0) return
    idx[i]++
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1
  }
}

function* product(lists: number[][]): Generator<number[]> {
  if (!lists.length) {
    yield []
    return
  }
  if (lists.some((l) => !l.length)) return
  const idx = lists.map(() => 0)
  while (true) {
    yield idx.map((i, k) => lists[k][i])
    let k = lists.length - 1
    while (k >= 0 && idx[k] === lists[k].length - 1) {
      idx[k] = 0
      k--
    }
    if (k < 0) return
    idx[k]++
  }
}

const sameSet = (a: string[], b: string[]) => {
  const x = new Set(a)
  const y = new Set(b)
  return x.size === y.size && [...x].every((v) => y.has(v))
}

/** Спільний набір станів п'єси й відповідність станів кожної системи спільному набору (s.map). */
export function staffLayout(systems: System[]): [number, string[]] {
  const n = Math.max(...systems.map((s) => s.staves.length))
  const cnt = new Counter<string>()
  for (const s of systems) if (s.staves.length === n) cnt.add(range(n).map((i) => s.clefs.get(i) ?? "G").join(","))
  const full = cnt.mostCommon(1)[0][0].split(",")
  const gid: (Ident | null)[] = range(n).map(() => null) // стан спільного набору → (сольний чи, голоси)
  for (const s of systems) {
    if (s.staves.length !== n) continue
    for (let g = 0; g < n; g++) {
      const [solo, roles] = staffIdent(s, g)
      const labs = labelsOf(s).get(g)
      if (gid[g] === null && (solo || roles.length)) gid[g] = [solo && !(labs && labs.length), roles]
    }
  }
  let prev: [string, MapEntry[], boolean] | null = null // (вид попередньої системи, її відповідність, сумнів)
  for (const s of systems) {
    const k = s.staves.length
    s.map_doubt = false
    if (k === n) {
      s.map = range(n)
      prev = null
      continue
    }
    const clefs = range(k).map((i) => s.clefs.get(i) ?? "G")
    const shape = `${k}|${clefs.join(",")}`
    const opts: number[][] = []
    for (const pos of combinations(n, k)) if (pos.every((p, i) => full[p] === clefs[i])) opts.push(pos)
    if (opts.length === 1) {
      s.map = [...opts[0]]
      prev = [shape, s.map, false]
      continue
    }
    // фортепіанний вступ — нижні стани; хор — за ключем; за рівних можливостей раніше бралися нижні
    const fallback: MapEntry[] = opts.length ? [...opts[opts.length - 1]] : range(k).map((i) => n - k + i)
    const ids = range(k).map((li) => staffIdent(s, li))
    if (!ids.some(([solo, roles]) => solo || roles.length)) {
      if (prev !== null && prev[0] === shape) {
        s.map = [...prev[1]]
        s.map_doubt = prev[2]
      } else {
        s.map = fallback
        s.map_doubt = true
      }
      prev = [shape, s.map, s.map_doubt]
      continue
    }
    const targets: (MapEntry | null)[] = []
    ids.forEach(([solo0, roles], li) => {
      let solo = solo0
      const ok = range(n).filter((g) => full[g] === clefs[li] && gid[g] !== null)
      let t: MapEntry | null = null
      if (solo && !ok.some((g) => gid[g]![0])) solo = false // окремого сольного стану в п'єсі немає
      if (solo) {
        let cand = ok.filter((g) => gid[g]![0])
        if (cand.length > 1 && roles.length) cand = cand.filter((g) => roles.every((r) => gid[g]![1].includes(r)))
        if (cand.length === 1) t = cand[0]
      } else if (roles.length) {
        const exact = ok.filter((g) => !gid[g]![0] && sameSet(gid[g]![1], roles))
        if (exact.length === 1) t = exact[0]
        else {
          const part = ok.filter((g) => !gid[g]![0] && gid[g]![1].length && gid[g]![1].every((r) => roles.includes(r)))
          if (part.length === 2 && part[1] === part[0] + 1 && sameSet(part.flatMap((g) => gid[g]![1]), roles)) t = [...part]
        }
      }
      targets.push(t)
    })
    // стани без свідчень — за винятком: єдина розстановка, що не порушує порядку станів і ключів
    const used = new Set<number>()
    for (const t of targets) if (t !== null) for (const g of Array.isArray(t) ? t : [t]) used.add(g)
    const free = targets.map((t, li) => (t === null ? li : -1)).filter((li) => li >= 0)
    const fits: MapEntry[][] = []
    for (const combo of product(free.map((li) => range(n).filter((g) => full[g] === clefs[li] && !used.has(g))))) {
      const trial = [...targets] as (MapEntry | null)[]
      free.forEach((li, i) => (trial[li] = combo[i]))
      const flat = trial.flatMap((t) => (Array.isArray(t) ? t : [t as number]))
      const uniqSorted = [...new Set(flat)].sort((a, b) => a - b)
      if (flat.length === uniqSorted.length && flat.every((v, i) => v === uniqSorted[i])) fits.push(trial as MapEntry[])
    }
    if (fits.length === 1) s.map = fits[0]
    else {
      s.map = fallback
      s.map_doubt = true
    }
    prev = [shape, s.map, s.map_doubt]
  }
  systems[0].staff_ids = gid
  return [n, [...full]]
}

const LOST_KEYS = ["lyr", "harm", "dyn", "art", "hp", "hp_end", "txt", "tempo_text"]
const LOST_MARKS: Record<string, string> = { lyr: "слог", harm: "аккорд", dyn: "оттенок", art: "штрих или фермата", hp: "начало вилки", hp_end: "конец вилки", txt: "ремарка", tempo_text: "слово темпа" }

// знак «нота = нота» в написі темпу: сайт читає його як «попередня доля дорівнює новій»
const NOTE_SIGN: Record<string, string> = { "2": "\u{1D15E}", "4": "♩", "8": "♪", "2.": "\u{1D15E}.", "4.": "♩.", "8.": "♪." }

const voicesOf = (b: Bar): Ev[][][] => Object.values(b.voices as Record<string, Ev[][] | null>).map((vs) => vs ?? [])

export function build(bars: Bar[], systems: System[], meta: Record<string, any> | null, problems: string[], notesOut: string[]): NDoc {
  const [n, clefs] = staffLayout(systems)
  // Склади під нотами розставлено раніше, ніж прочитано підписи станів: куплети рядків вирішуються тут.
  resolveLyrics(systems, problems, notesOut)
  literalHyphens(systems)
  const doubt = systems.map((s, k) => (s.map_doubt ? k + 1 : -1)).filter((k) => k > 0)
  if (doubt.length) problems.push(`систем${doubt.length === 1 ? "а" : "ы"} ${doubt.join(", ")}: станов меньше, чем в полной системе (${n}), и какому стану пьесы они соответствуют, по подписям и ключам не определить`)
  const doc: NDoc = { nota: 1, meta: { ...(meta ?? { title: "" }) }, parts: range(n).map((i) => ({ id: `P${i + 1}`, name: "", staves: [{ clef: clefs[i] }] })), measures: [] }
  // підписи станів: з першої системи, де вони є; букви голосів — одним письмом
  const VL = /^((?:[12I]{1,2}\.?\s?)?)([A-Za-zА-Яа-яЁё])(\.?\s?[12I]{0,2})$/u
  const single: string[] = []
  for (const s of systems) {
    for (const items of labelsOf(s).values()) {
      for (const [, , t, r] of items) {
        if (!r) continue
        const mv = VL.exec(t)
        if (mv) single.push(mv[2])
      }
    }
  }
  const cyr = single.some((t) => "СБ".includes(t))
  const letter: Record<string, string> = Object.fromEntries(["S", "A", "T", "B"].map((k, i) => [k, (cyr ? "САТБ" : "SATB")[i]]))
  const voiceName = (t: string, r: string | null) => {
    const mv = r ? VL.exec(t) : null
    return mv ? mv[1] + (letter[r!] ?? mv[2]) + mv[3] : t
  }
  const seen = new Set<number>()
  const ids: (Ident | null)[] = (systems[0].staff_ids as (Ident | null)[] | undefined) ?? range(n).map(() => null)
  // Сольний стан — партія соліста: «Solo», а якщо їх кілька — з голосом.
  const solos = range(n).filter((g) => ids[g] && ids[g]![0])
  for (const g of solos) doc.parts[g].name = solos.length === 1 || ids[g]![1].length !== 1 ? "Solo" : "Solo " + (letter[ids[g]![1][0]] ?? ids[g]![1][0])
  for (const s of sorted(systems, (s) => s.staves.length !== n)) {
    // спершу системи з повним набором станів: там стан відомий точно
    const labels = labelsOf(s)
    for (const li of [...labels.keys()].sort((a, b) => a - b)) {
      const gi = (s.map as MapEntry[])[li]
      if (Array.isArray(gi) || seen.has(gi)) continue // спільний стан двох партій своєї назви партії не дає
      if (ids[gi] && ids[gi]![0]) continue // сольний стан: «A.» біля «Solo A.» — хто солює, а не партія альтів
      seen.add(gi)
      const items = sorted(labels.get(li)!, (it) => [pyRound(it[0] / 4.0), it[1]])
      const part = doc.parts[gi]
      part.name = uniq(items.map(([, , t, r]) => voiceName(t, r))).join(", ")
      const roles = items.map((it) => it[3])
      if (roles.every((r) => r) && new Set(roles).size === roles.length) part.staves[0].voices = roles as string[]
    }
  }
  // Тенор у скрипковому ключі співається октавою нижче написаного — завжди.
  const tenor8 = new Set<number>()
  for (let g = 0; g < n; g++) {
    let roles: (string | null)[] | null = null
    if (ids[g] && ids[g]![0]) roles = [...ids[g]![1]]
    else {
      for (const s of systems) {
        for (const [li, items] of labelsOf(s)) {
          const mg = (s.map as MapEntry[])[li]
          if (!Array.isArray(mg) && mg === g && roles === null) roles = items.map((it) => it[3])
        }
      }
    }
    const usedC = new Set<string>()
    for (const s of systems) (s.map as MapEntry[]).forEach((g2, li) => g2 === g && usedC.add(s.clefs.get(li) || clefs[g]))
    const usedOr = usedC.size ? usedC : new Set([clefs[g]])
    if (roles && roles.length && roles.every((r) => r === "T") && usedOr.size === 1 && usedOr.has("G")) tenor8.add(g)
  }
  for (const g of tenor8) {
    clefs[g] = "G8"
    doc.parts[g].staves[0].clef = "G8"
  }
  if (tenor8.size) notesOut.push(`партия тенора в скрипичном ключе (стан ${[...tenor8].sort((a, b) => a - b).map((g) => g + 1).join(", ")}): записана октавой ниже, в ключе с восьмёркой, — так она поётся`)
  const emitted = new Map<Head, [NEv | null, string]>() // голівка → (її подія в документі, назва ноти без ліги)
  const shared: [number, [number, number]][] = [] // (такт, стани) — спільний стан двох партій
  const harms: [NEv, string][] = [] // (подія, акорд як надруковано)
  const written = new Set<Ev>() // події, що дійшли до запису
  const curClef = [...clefs]
  let key = 0
  let curTime: string | null = null
  let lastRows = 0 // скільки рядів слів було в останньої ноти зі словами
  for (const b of bars) {
    const sysm = b.first.system
    const m: Record<string, any> = {}
    if (b.new_key !== null && b.new_key !== undefined) {
      m.key = b.new_key
      key = b.new_key
    } else if (!doc.measures.length) m.key = 0
    if (b.new_sig !== null && b.new_sig !== undefined) m.time = b.new_sig.text
    if (b.pickup) m.pickup = true
    if (["double", "final", "heavy"].includes(b.last.bar)) m.bar = b.last.bar
    if (b.first.rep_start) m.repStart = true
    if (b.last.rep_end) m.repEnd = 2
    if (b.last.last_in_system && b !== bars[bars.length - 1]) m.brk = "line"
    const end = [...new Set(b.parts.flatMap((p) => (p.ending as number[] | undefined) ?? []))].sort((x, y) => x - y)
    if (end.length) m.ending = end
    if (b.first.tempo_text) m.tempo = { text: b.first.tempo_text }
    const eqp = b.parts.find((p) => truthy(p.tempo_eq))
    if (eqp) {
      const eq = eqp.tempo_eq as [string, string]
      const t = `${NOTE_SIGN[eq[0]] ?? eq[0]} = ${NOTE_SIGN[eq[1]] ?? eq[1]}`
      m.tempo = { text: m.tempo ? m.tempo.text + " " + t : t }
    }
    const bpmp = b.parts.find((p) => truthy(p.bpm))
    const bpm = bpmp ? (bpmp.bpm as [number, string | null]) : null
    if (b.new_sig !== null && b.new_sig !== undefined) curTime = b.new_sig.text
    if (bpm) {
      // «М=50» без ноти: доля — за розміром (у 6/8, 9/8, 12/8 — чверть із крапкою, в x/2 — половинна)
      const tt = /^(\d+)\/(\d+)$/.exec(curTime || "")
      const [n_, d_] = tt ? [parseInt(tt[1], 10), parseInt(tt[2], 10)] : [4, 4]
      m.tempo ??= {}
      Object.assign(m.tempo, { bpm: bpm[0], beat: bpm[1] || (d_ === 8 && n_ % 3 === 0 && n_ > 3 ? "4." : d_ === 2 ? "2" : "4") })
    }
    for (const part of b.parts) {
      if (part.segno) m.segno = true
      if (part.coda) m.coda = true
      if (part.fine) m.fine = true
      if (part.toCoda) m.toCoda = true
      if (part.jump) m.jump = part.jump
    }
    // Напис розділу стоїть біля шматка такту (у такту, розірваного переносом, їх два).
    const tp = b.parts.find((p) => truthy(p.text)) ?? null
    const rows = new Map<number, [Dur, number]>() // мить такту → скільки рядів слів під нотами цієї миті (у всіх станів)
    for (const vs of voicesOf(b)) {
      for (const v of vs) {
        for (const e of v ?? []) {
          if (e instanceof Chord && e.t != null && !e.mirror && truthy(e.lyr)) {
            let k = 0
            for (const t of (e.lyr as Map<number, string | null>).values()) if (t) k++
            if (k) {
              const kk = dNum(e.t)
              const old = rows.get(kk)
              rows.set(kk, [old ? old[0] : e.t, Math.max(old ? old[1] : 0, k)])
            }
          }
        }
      }
    }
    if (tp !== null) {
      m.text = tp.text
      // Назва розділу посеред такту: у записі — доля, над якою вона стоїть (textAt, 1 — початок такту).
      const tx = tp.text_x as number | null | undefined
      if (tx != null && b.sig !== null && b.sig !== undefined) {
        const sp = tp.system.staves[0].sp
        const evs: Ev[] = []
        for (const vs of voicesOf(b)) for (const v of vs) for (const e of v ?? []) if (e.t != null && e.part === tp && !e.mirror && (e instanceof Chord || (e instanceof Rest && !e.measure && !e.hide))) evs.push(e)
        // напис над паузою на початку такту — напис початку такту
        const under = evs.filter((e) => e.x >= tx - 1.5 * sp)
        const firstOf = (l: Ev[]) => minKey(l, (e) => e.x)
        let t: Dur | null = under.length ? firstOf(under).t : null
        if (t !== null && firstOf(under) instanceof Rest && dGt(t, 0)) {
          const ch = under.filter((e) => e instanceof Chord)
          t = ch.length ? firstOf(ch).t : null
        }
        // Напис починається над продовженням залігованої ноти й тягнеться до наступної: розділ — на ноті за ним.
        const x1 = tp.text_x1 as number | null | undefined
        if (t !== null && x1 != null && under.length) {
          const first = firstOf(under)
          if (first instanceof Chord && first.heads.length && first.heads.every((h) => h.tie_src !== null)) {
            const nxt = under.filter((e) => e instanceof Chord && e.x > first.x + 0.5 * sp && e.x <= x1 + 1.5 * sp && !(e.heads.length && e.heads.every((h: Head) => h.tie_src !== null)))
            if (nxt.length) t = firstOf(nxt).t
          }
        }
        // Слова підказують точніше місце напису: ряди сходяться в один (чи розходяться) рівно в одному місці.
        const allRows = sorted([...rows.values()], (r) => dNum(r[0]))
        const ts = allRows.filter(([t2]) => evs.some((e) => e.part === tp && dEq(e.t, t2)))
        if (ts.length) {
          let before = lastRows
          for (const [t2, k2] of allRows) if (dLt(t2, ts[0][0])) before = k2
          const seq: [Dur | null, number][] = [[null, before], ...ts.map(([t2, k2]) => [t2, k2] as [Dur, number])]
          const turns: Dur[] = []
          for (let k = 1; k < seq.length; k++) if (seq[k - 1][1] && seq[k - 1][1] >= 2 !== seq[k][1] >= 2) turns.push(seq[k][0]!)
          if (turns.length === 1) {
            const at = evs.filter((e) => e instanceof Chord && dEq(e.t, turns[0]))
            if (at.length && Math.min(...at.map((e) => Math.abs(e.x - tx))) <= 9 * sp) t = turns[0]
          }
        }
        if (t !== null && dGt(t, 0)) m.textAt = pyRoundTo(1 + (dNum(t) * b.sig.den) / 64.0, 3)
      }
    }
    if (rows.size) lastRows = maxKey([...rows.values()], (r) => dNum(r[0]))[1]
    const ka = keyAlter(key)
    const staves: (NStaff | null)[] = range(n).map(() => null)
    // Затакт з одних дрібних нот: на їхньому місці пауза тієї самої довжини.
    let cueLen: Dur = 0
    if (!doc.measures.length && !voicesOf(b).some((vs) => vs.some((v) => v && v.length))) {
      for (const part of b.parts) {
        for (const evs of part.events.values()) {
          const seenX: number[] = []
          let tot: Dur = 0
          for (const e of sorted(evs.filter((e) => e instanceof Chord && e.size <= 0.9), (e) => e.x)) {
            if (seenX.some((x) => Math.abs(e.x - x) < 1.0)) continue
            seenX.push(e.x)
            tot = dAdd(tot, e.dur())
          }
          cueLen = dMax([cueLen, tot])
        }
      }
      if (dNum(cueLen) !== 0 && b.sig !== null && b.sig !== undefined && dLt(cueLen, b.sig.length)) m.pickup = true
      else cueLen = 0
    }
    for (const part of b.parts) {
      ;(part.system.map as MapEntry[]).forEach((gs, li) => {
        let c = part.system.clefs.get(li)
        for (const gi of Array.isArray(gs) ? gs : [gs]) {
          if (c && tenor8.has(gi) && c === "G") c = "G8"
          if (c && c !== curClef[gi]) curClef[gi] = c
        }
      })
    }
    for (let gi = 0; gi < n; gi++) {
      const sm: NStaff = { v: [] }
      // стан цієї системи, що відповідає спільному
      let local: number | null = null
      const smap = sysm.map as MapEntry[]
      for (let li = 0; li < smap.length; li++) {
        const g2 = smap[li]
        if (g2 === gi) local = li
        else if (Array.isArray(g2) && g2.includes(gi)) {
          // Спільний стан двох партій: цілком пишеться першою з них, після збирання розкладається (splitShared)
          if (gi === g2[0]) {
            local = li
            shared.push([doc.measures.length, [g2[0], g2[1]]])
          } else local = -1
        }
      }
      if (local === -1) {
        staves[gi] = null
        continue
      }
      const voices: Ev[][] = local !== null ? ((b.voices as Record<number, Ev[][]>)[local] ?? []) : []
      if (!voices.some((v) => v && v.length)) {
        sm.v = [dNum(cueLen) !== 0 ? splitGap(cueLen).map((d) => ({ d: durStr(d), r: true })) : [{ d: "m", r: true }]]
        staves[gi] = sm
        continue
      }
      const acc = new Map<number, number>() // ступінь → знак, поставлений у цьому такті
      // знаки діють за порядком часу по всіх голосах стану; нота, що прийшла лігою, тримає висоту своєї пари
      const order = sorted(voices.flat().filter((e): e is Chord => e instanceof Chord), (e) => [dNum(e.t!), e.x])
      const alter = new Map<Head, number>()
      for (const e of order) {
        for (const h of e.heads) {
          const [, let_] = pitchName(h.step, curClef[gi], 0)
          let a: number
          if (h.acc !== null) {
            acc.set(h.step, h.acc)
            a = h.acc
            // Ліга прийшла від ноти іншої висоти: знак у правої ноти змінює висоту — ліга фразувальна.
            if (h.tie_src !== null && h.tie_src.alter !== null && h.tie_src.alter !== a) {
              const src = h.tie_src
              src.tie = false
              h.tie_src = null
              const em = emitted.get(src)
              if (em !== undefined) {
                const ev = em[0]!
                const ix = ev.n.indexOf(em[1] + "~")
                if (ix >= 0) ev.n[ix] = em[1]
                if (ev.sl == null || ev.sl === ")") ev.sl = !ev.sl ? "(" : ")("
              } else if (src.chord !== null) src.chord.slur_start += 1
              if (e.slur_end === 0) e.slur_end += 1
            }
          } else if (h.tie_src !== null && h.tie_src.alter !== null && !acc.has(h.step)) a = h.tie_src.alter
          else {
            const ac = acc.get(h.step)
            a = ac !== undefined ? ac : (ka[let_] ?? 0)
          }
          h.alter = a
          alter.set(h, a)
        }
      }
      voices.forEach((v, vi) => {
        const out: NEv[] = []
        let cursor: Dur = 0
        let tup: NEv | null = null
        for (const e of v) {
          written.add(e)
          if (e.t != null && dNum(e.t) > dNum(cursor) + 1e-6) {
            for (const d of splitGap(dSub(e.t, cursor))) out.push({ d: durStr(d), r: true, hide: true })
            cursor = e.t
            tup = null
          }
          let ev: NEv
          if (e instanceof Rest) {
            ev = { d: e.measure ? "m" : e.dots ? durStr(dNum(e.base()) * (2 - 0.5 ** e.dots), true) : durStr(e.base()), r: true }
            if (e.hp_end) {
              ev.hp = "!" // вилка над однією нотою кінчається на паузі за нею
              if (e.hp_open) ev._hpo = true
            }
            // фермата над паузою — витримана тиша
            if (Array.isArray(e.art) && e.art.includes("fermata")) ev.art = ["fermata"]
            if (e.txt) ev.txt = e.txt // ремарка темпу над паузою
            // буквений акорд над паузою: гармонія змінилася, коли мелодія мовчить
            if (e.harm) {
              ev.h = chordEnglish(e.harm)
              doc.meta.chordNames = "H"
              harms.push([ev, e.harm])
            }
          } else {
            const names: string[] = []
            for (const h of e.heads) {
              let [nm] = pitchName(h.step, curClef[gi], alter.get(h)!)
              if (h.tie) nm += "~"
              if (names.includes(nm) || names.includes(nm + "~")) continue // дві голівки однієї висоти — одна нота
              if (nm.endsWith("~") && names.includes(nm.slice(0, -1))) {
                names[names.indexOf(nm.slice(0, -1))] = nm
                continue
              }
              names.push(nm)
              emitted.set(h, [null, rstrip(nm, "~")])
            }
            const b0 = e.base()
            let d = b0
            let add = b0
            for (let i = 0; i < e.dots; i++) {
              add = Math.floor(add / 2)
              d += add
            }
            ev = { d: durStr(d), n: names }
            if (e.heads.some((h) => h.shape === "x")) ev.head = "x" // хрестик замість голівки (x:headx)
            if (e.heads.some((h) => h.acc !== null)) ev._acc = true // у ноти свій знак альтерації (для fixTies)
            if (e.heads.some((h) => h.dashed)) ev._dash = true // до ноти веде пунктирна зв'язувальна ліга
            if (e.heads.some((h) => h.tie && h.dash_out)) ev.tieDash = true // ліга від цієї ноти — пунктирна
            for (const h of e.heads) {
              // звідки прийшла ліга (для fixTies): подія-джерело й нота
              const src = h.tie_src
              if (src !== null && emitted.has(src) && emitted.get(src)![0] !== null && emitted.has(h)) (ev._tsrc ??= []).push([emitted.get(src)![0], emitted.get(h)![1]])
            }
            for (const h of e.heads) {
              const em = emitted.get(h)
              if (em !== undefined && em[0] === null) emitted.set(h, [ev, em[1]])
            }
            const lyr = e.lyr as Map<number, string | null> | undefined
            const hasLyr = !!lyr && lyr.size > 0
            if (hasLyr) {
              const mx = Math.max(...lyr!.keys())
              ev.l = range(mx + 1).map((i) => {
                const x = lyr!.get(i)
                return x ? x.replaceAll(" ", " ") : x === undefined ? null : x // пробіл усередині складу — звичайний пробіл
              })
            }
            if (hasLyr && e.lyr_above) ev.la = true
            else if (hasLyr && e.lyr_low) ev.lb = true // другий рядок слів під основним рядом
            if (e.harm) {
              ev.h = chordEnglish(e.harm)
              doc.meta.chordNames = "H"
              harms.push([ev, e.harm])
            }
            if (e.slur_start || e.slur_end) ev.sl = e.slur_start && e.slur_end ? ")(" : e.slur_start ? "(" : ")"
            const ds = e.dslur_start ?? 0
            const de = e.dslur_end ?? 0
            if (ds || de) ev.slDash = ds && de ? ")(" : ds ? "(" : ")" // пунктирна ліга фрази — своїм знаком
            if (e.dyn) ev.dyn = e.dyn
            if (e.txt) ev.txt = e.txt
            if (e.tempo_text) ev.tempo = { text: e.tempo_text } // слово темпу над цією нотою, не на початку такту
            if (Array.isArray(e.art) && e.art.length) ev.art = [...e.art]
            if (e.hp) {
              ev.hp = e.hp // «<!», «>!» — вилка над однією цією нотою
              if (e.hp_cont) ev._hpc = true // продовження вилки з минулої системи
              if (e.hp.length === 2 && e.hp_last) ev._hpo = true // остання вертикаль системи
            } else if (e.hp_end) {
              ev.hp = "!"
              if (e.hp_open) ev._hpo = true // вилка йде на наступну систему
            }
            if (e.dir && voices.length === 1) ev.stem = e.dir
          }
          if (e.tuplet) {
            // група закривається, коли набралося ціле число її долей
            if (tup === null || !(tup.tup[0] === e.tuplet[0] && tup.tup[1] === e.tuplet[1] && tup.tup.length === e.tuplet.length)) {
              tup = { tup: [...e.tuplet], e: [], _units: 0, _min: dNum(e.base()) }
              out.push(tup)
            }
            tup.e.push(ev)
            tup._units += dNum(e.base())
            tup._min = Math.min(tup._min, dNum(e.base()))
            if (tup._units % (e.tuplet[0] * tup._min) === 0) tup = null
          } else {
            out.push(ev)
            tup = null
          }
          cursor = dAdd(e.t != null ? e.t : cursor, e.dur())
        }
        if (b.length !== null && b.length !== undefined && dNum(b.length) !== 0 && dNum(cursor) < dNum(b.length) - 1e-6 && vi > 0) {
          for (const d of splitGap(dSub(b.length, cursor))) out.push({ d: durStr(d), r: true, hide: true })
        }
        for (const x of out) {
          if ("tup" in x) {
            delete x._units
            delete x._min
          }
        }
        sm.v.push(out)
      })
      staves[gi] = sm
    }
    // Ворота: усе, що розбір поставив на події такту, має дійти до запису.
    for (const part of b.parts) {
      for (const evs of part.events.values()) {
        for (const e of evs) {
          if ((e.size ?? 1.0) <= 0.9) continue
          let have = LOST_KEYS.filter((k) => truthy(e[k]))
          if (e instanceof Rest && written.has(e)) have = have.filter((k) => !(k === "hp_end" || k === "txt" || k === "harm" || (k === "art" && (e.art as string[]).every((x) => x === "fermata"))))
          else if (written.has(e)) have = []
          if (have.length) problems.push(`такт ${doc.measures.length + 1}: знак у ${e instanceof Rest ? "паузы" : "ноты"}, которая в запись не вошла или такого знака не несёт: ${have.map((k) => LOST_MARKS[k]).join(", ")}`)
        }
      }
    }
    m.s = staves
    doc.measures.push(m as NMeasure)
    // Багатотактова пауза (place): такт із числом N — N таких тактів; розгортається наприкінці збірки (номери тактів у кроках вище —
    // за надрукованими), коли всі стани такту мовчать
    const mr = Math.max(0, ...b.parts.map((p_: any) => p_.multirest ?? 0))
    if (mr > 1) {
      if (staves.every((st) => !st || (st.v ?? []).every((v: NEv[]) => v.every((e) => "tup" in e || (e as any).r))))
        (m as any)._mr = mr
      else problems.push(`такт ${doc.measures.length}: многотактовая пауза на ${mr} тактов у стана при нотах на другом стане этого такта — не расширена`)
    }
  }
  splitShared(doc, shared, problems, notesOut)
  leadDashes(doc, notesOut)
  capsBreak(doc)
  fixTies(doc, problems, notesOut)
  barePrepositions(doc, notesOut)
  tiedSyllables(doc, notesOut)
  joinHairpins(doc, notesOut)
  verseRepeats(doc, problems, notesOut)
  chordNames(doc, harms, problems, notesOut)
  fineReturn(doc, problems, notesOut)
  orderInWords(doc, problems)
  grandStaff(doc, systems, notesOut)
  dashedMarks(doc, problems)
  // Багатотактові паузи → N тактів порожньої паузи. Знаки кінця (подвійна риска, кінець репризи, перенесення рядка) — в останнього
  // з них, дужка вольти — у всіх; початки (розмір, ключ, темп, напис, початок репризи) лишаються в першого.
  const expanded: NMeasure[] = []
  for (const m of doc.measures) {
    const n = (m as any)._mr ?? 1
    delete (m as any)._mr
    expanded.push(m)
    for (let k = 1; k < n; k++) {
      const c: any = { s: m.s.map(() => ({ v: [[{ d: "m", r: true }]] })) }
      if ((m as any).ending?.length) c.ending = [...(m as any).ending]
      expanded.push(c)
    }
    if (n > 1) for (const k of ["bar", "repEnd", "brk"]) if (k in m) {
      ;(expanded[expanded.length - 1] as any)[k] = (m as any)[k]
      delete (m as any)[k]
    }
  }
  doc.measures = expanded
  // робочі позначки подій (імена з «_») у запис не йдуть
  const clean = (evs: NEv[]) => {
    for (const e of evs) {
      if ("tup" in e) clean(e.e)
      for (const k of Object.keys(e)) if (k.startsWith("_")) delete e[k]
    }
  }
  for (const m of doc.measures) for (const st of m.s) for (const v of st?.v ?? []) clean(v)
  return doc
}
