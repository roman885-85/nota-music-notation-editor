/**
 * Доведення документа Nota після збирання (tools/scan/export.py): спільний стан двох партій, рисочки й тире в складах,
 * лиги (зв'язувальні, фрази, пунктирні), склади на нотах під лігою, прийменники, вилки через межу системи, повтор за
 * числом куплетів, назви акордів, Fine, порядок словами, рояль в одну партію.
 */
import { check } from "./chordcheck"
import { durStr, type NDoc, type NEv, type NMeasure, type NStaff, noteMidi, RD, splitGap, staffEvents } from "./doc-util"
import { pyRound, range } from "./geom"
import { cmpKey, isAlpha, isLower, isUpper, minKey, pyRe, rstrip, sorted, strip } from "./py"
import type { System } from "./score"

const someTruthy = (l: unknown[] | null | undefined) => (l ?? []).some((x) => !!x)
const hasN = (e: NEv) => Array.isArray(e.n) && e.n.length > 0
const eqArr = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => x === b[i])
const sortedStr = (a: string[]) => [...a].sort()
const plain = (names: string[]) => names.map((x) => rstrip(x, "~"))
const nStaves = (doc: NDoc) => (doc.measures.length ? Math.max(...doc.measures.map((m) => m.s.length)) : 0)
const countCh = (s: string, ch: string) => s.split(ch).length - 1
const eqJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const ending = (m: NMeasure) => Array.isArray(m.ending) && m.ending.length > 0

function byVoice(doc: NDoc, si: number): Map<number, NEv[]> {
  const voices = new Map<number, NEv[]>()
  for (const [, , vi, e] of staffEvents(doc, si)) {
    if (!voices.has(vi)) voices.set(vi, [])
    voices.get(vi)!.push(e)
  }
  return voices
}

/** Спільний стан двох партій — за партіями: два голоси — першій і другій, акорд — верхня нота першій, нижня другій. */
export function splitShared(doc: NDoc, shared: [number, [number, number]][], problems: string[], notesOut: string[]) {
  if (!shared.length) return
  const whole = (v: NEv[]): boolean => v.every((e) => ("tup" in e && whole(e.e)) || (!("tup" in e) && !e.hide))
  const pick = (evs: NEv[], j: number): NEv[] | null => {
    const out: NEv[] = []
    for (const e of evs) {
      if ("tup" in e) {
        const inner = pick(e.e, j)
        if (inner === null) return null
        if (j === 0) {
          e.e = inner
          out.push(e)
        } else out.push({ tup: [...e.tup], e: inner })
        continue
      }
      if (!("n" in e)) {
        // пауза другої партії — без акорду й ремарки: вони лишаються в першої
        out.push(j === 0 ? e : Object.fromEntries(Object.entries(e).filter(([k]) => k !== "h" && k !== "txt" && k !== "tempo")))
        continue
      }
      const names = sorted(e.n as string[], (nm) => -noteMidi(nm))
      if (names.length > 2) return null
      if (j === 0) {
        e.n = names.slice(0, 1)
        delete e.stem
        out.push(e) // той самий об'єкт: на нього посилаються акорди й ліги
      } else {
        const x: NEv = {}
        for (const [k, v] of Object.entries(e)) if (!["l", "la", "lb", "h", "txt", "tempo", "stem"].includes(k)) x[k] = Array.isArray(v) ? [...v] : v
        x.n = names.slice(-1)
        out.push(x)
      }
    }
    return out
  }
  const bad: number[] = []
  const done = new Map<string, [[number, number], number[]]>()
  for (const [mi, gs] of shared) {
    const m = doc.measures[mi]
    const vs = m.s[gs[0]]!.v
    let parts: NStaff[] | null = null
    if (vs.length === 1) {
      // спершу перевірка без правки: акорди з трьох нот двом партіям не роздати
      const tooMany = (evs: NEv[]): boolean => evs.some((e) => ("tup" in e ? tooMany(e.e) : (e.n || []).length > 2))
      if (!tooMany(vs[0])) {
        const low = pick(vs[0], 1)
        const up = pick(vs[0], 0)
        parts = [{ v: [up!] }, { v: [low!] }]
      }
    } else if (vs.length === 2 && whole(vs[0]) && whole(vs[1])) {
      for (const v of vs) for (const e of v) for (const x of "tup" in e ? e.e : [e]) delete x.stem
      parts = [{ v: [vs[0]] }, { v: [vs[1]] }]
    }
    if (parts === null) {
      bad.push(mi + 1)
      m.s[gs[1]] = { v: [[{ d: "m", r: true }]] }
      continue
    }
    m.s[gs[0]] = parts[0]
    m.s[gs[1]] = parts[1]
    const key = `${gs[0]},${gs[1]}`
    if (!done.has(key)) done.set(key, [gs, []])
    done.get(key)![1].push(mi + 1)
  }
  const names = doc.parts.map((p, i) => p.name || `стан ${i + 1}`)
  for (const [gs, ms] of done.values()) notesOut.push(`такты ${Math.min(...ms)}–${Math.max(...ms)} (${ms.length}): стан в печати общий для партий «${names[gs[0]]}» и «${names[gs[1]]}» — ноты разложены по партиям (верхние первой, нижние второй)`)
  if (bad.length) problems.push(`такт${bad.length === 1 ? "" : "ы"} ${bad.slice(0, 12).join(", ")}${bad.length > 12 ? "…" : ""}: общий стан двух партий не раскладывается по партиям (аккорд из трёх нот или второй голос не на весь такт)`)
}

/** Рисочка на початку складу: знак продовження слова після знака повтору — геть; тире впритул до слова — до попереднього. */
export function leadDashes(doc: NDoc, notesOut: string[]) {
  const last = new Map<string, [number, NEv]>()
  let cut = 0
  let moved = 0
  doc.measures.forEach((m, mi) => {
    const turn = !!(m.repStart || ending(m))
    m.s.forEach((st, si) => {
      ;(st?.v ?? []).forEach((v, vi) => {
        let first = true
        const walk = (evs: NEv[]) => {
          for (const e of evs) {
            if ("tup" in e) {
              walk(e.e)
              continue
            }
            if (!("n" in e)) continue
            const l: (string | null)[] = e.l || []
            for (let k = 0; k < l.length; k++) {
              const t = l[k]
              if (!t) continue
              const mm = /^[–—-]\s?(?=\S)/u.exec(t)
              if (mm) {
                const prev = last.get(`${si},${vi},${k}`)
                if (first && turn) {
                  e.l[k] = t.slice(mm[0].length)
                  cut++
                } else if (prev !== undefined && mi - prev[0] <= 1 && !/[-‐–—]$/u.test(prev[1].l[k])) {
                  prev[1].l[k] += " –"
                  e.l[k] = t.slice(mm[0].length)
                  moved++
                }
              }
              last.set(`${si},${vi},${k}`, [mi, e])
            }
            first = false
          }
        }
        walk(v)
      })
    })
  })
  // Перенос на останньому складі вольти зі знаком повтору: слово продовжується з початку повтору — дефіс-буква.
  let loose = 0
  for (const m of doc.measures) {
    if (!(ending(m) && m.repEnd)) continue
    for (const st of m.s) {
      for (const v of st?.v ?? []) {
        const sung: NEv[] = []
        const flat = (evs: NEv[]) => {
          for (const e of evs) {
            if ("tup" in e) flat(e.e)
            else if ("n" in e && someTruthy(e.l)) sung.push(e)
          }
        }
        flat(v)
        if (!sung.length) continue
        const l = sung[sung.length - 1].l as (string | null)[]
        l.forEach((t, k) => {
          if (t && t.endsWith("-") && [...t].length > 1) {
            l[k] = t.slice(0, -1) + "‐"
            loose++
          }
        })
      }
    }
  }
  if (loose) notesOut.push(`перенос на последнем слоге вольты со знаком повтора записан без соединения (слово продолжается с начала повтора): ${loose}`)
  if (cut) notesOut.push(`знак продолжения слова на первой ноте после знака повтора или в вольте в слог не входит: снят у ${cut} слог(ов)`)
  if (moved) notesOut.push(`тире, набранное вплотную к следующему слову, записано после предыдущего: ${moved}`)
}

/** Склад із переносом, за яким у тому самому куплеті йде склад із великої букви. */
export function capsBreak(doc: NDoc) {
  const last = new Map<string, [NEv, string]>()
  const SOFT = "­"
  for (const m of doc.measures) {
    m.s.forEach((st, si) => {
      st!.v.forEach((v, vi) => {
        const walk = (evs: NEv[]) => {
          for (const e of evs) {
            if ("tup" in e) {
              walk(e.e)
              continue
            }
            const l: (string | null)[] = e.l || []
            for (let k = 0; k < l.length; k++) {
              let t = l[k]
              if (!t) continue
              const prev = last.get(`${si},${vi},${k}`)
              if (prev !== undefined) {
                const [pe, pt] = prev
                const c0 = [...t][0]
                if (pt.endsWith("-") && [...pt].length > 1 && isUpper(c0) && isAlpha(c0) && [...pt].some((c) => isLower(c))) {
                  const letters = [...t].filter((c) => isAlpha(c))
                  if (letters.length >= 2 && letters.every((c) => isUpper(c))) {
                    t = t.toLowerCase()
                    e.l[k] = t
                  } else if (pt.endsWith(SOFT + "-")) pe.l[k] = pt.slice(0, -1)
                  else pe.l[k] = pt.slice(0, -1) + (isAlpha([...pt].slice(-2, -1).join("")) ? " –" : "")
                }
              }
              last.set(`${si},${vi},${k}`, [e, t])
            }
          }
        }
        walk(v)
      })
    })
  }
}

type Item = { t0: number; t1: number; mi: number; ev: NEv; tup: boolean }
type Seq = Map<string, [number, number, Item[]]>

/** Зв'язувальна ліга має продовжуватися тією самою висотою в наступній події свого голосу. */
export function fixTies(doc: NDoc, problems: string[], notesOut: string[]) {
  const units = (d: string, bar: number) => (d === "m" ? bar : RD[d])
  const stepOf = (nm: string) => `${nm[0]}|${/-?\d+$/.exec(nm)![0]}`
  const scan = (): [Seq, [number, number][]] => {
    const seq: Seq = new Map()
    const push = (si: number, vi: number, it: Item) => {
      const k = `${si},${vi}`
      if (!seq.has(k)) seq.set(k, [si, vi, []])
      seq.get(k)![2].push(it)
    }
    let T = 0
    let bar = 64
    const starts: [number, number][] = []
    doc.measures.forEach((m, mi) => {
      const mm = /^(\d+)\/(\d+)/.exec(m.time || "")
      if (mm) {
        const a = parseInt(mm[1], 10)
        const b = parseInt(mm[2], 10)
        bar = (64 * a) % b === 0 ? Math.floor((64 * a) / b) : (64.0 * a) / b
      }
      let longest = 0
      m.s.forEach((st, si) => {
        st!.v.forEach((v, vi) => {
          let t = 0
          for (const e of v) {
            if ("tup" in e) {
              const [n_, k_] = e.tup
              for (const x of e.e) {
                const d = (units(x.d, bar) * k_) / n_
                push(si, vi, { t0: T + t, t1: T + t + d, mi, ev: x, tup: true })
                t += d
              }
              continue
            }
            const d = units(e.d, bar)
            push(si, vi, { t0: T + t, t1: T + t + d, mi, ev: e, tup: false })
            t += d
          }
          longest = Math.max(longest, t)
        })
      })
      starts.push([T, longest ? longest : bar])
      T += longest ? longest : bar
    })
    return [seq, starts]
  }
  const toSlur = (a: NEv, b: NEv, nm: string) => {
    a.n[a.n.indexOf(nm + "~")] = nm
    if (a.sl == null || a.sl === ")") a.sl = !a.sl ? "(" : ")("
    if (b.sl == null || b.sl === "(") b.sl = !b.sl ? ")" : ")("
  }
  /** Ноту nm події it (зі знаком ліги чи без) — у голос vj того самого такту, якщо голос там порожній. */
  const toVoice = (starts: [number, number][], si: number, vj: number, it: Item, nm: string): boolean => {
    const st = doc.measures[it.mi].s[si]!
    const ev = it.ev
    if (it.tup || ev.n.length < 2) return false
    if (vj < st.v.length && st.v[vj].some((x) => !("tup" in x) && !(x.r && x.hide))) return false
    if (vj < st.v.length && st.v[vj].some((x) => "tup" in x)) return false
    const [t0, length] = starts[it.mi]
    let before: number[]
    let after: number[]
    try {
      before = splitGap(it.t0 - t0)
      after = splitGap(t0 + length - it.t1)
    } catch {
      return false
    }
    const full = ev.n.includes(nm + "~") ? nm + "~" : nm
    const line: NEv[] = [...before.map((d) => ({ d: durStr(d), r: true, hide: true })), { d: ev.d, n: [full] }, ...after.map((d) => ({ d: durStr(d), r: true, hide: true }))]
    while (st.v.length <= vj) st.v.push(splitGap(length).map((d) => ({ d: durStr(d), r: true, hide: true })))
    st.v[vj] = line
    ev.n.splice(ev.n.indexOf(full), 1)
    return true
  }
  const bad = new Set<string>()
  for (let iter = 0; iter < 200; iter++) {
    const [seq, starts] = scan()
    let todo: [Item, number, number, number, string, Item[]] | null = null
    for (const [si, vi, items] of seq.values()) {
      for (let i = 0; i < items.length - 1; i++) {
        const it = items[i]
        for (const x of [...(it.ev.n || [])] as string[]) {
          if (!x.endsWith("~")) continue
          const nm = x.slice(0, -1)
          const b = items[i + 1].ev
          if (plain(b.n || []).includes(nm) || bad.has(`${it.mi},${si},${vi},${i},${nm}`)) continue
          if (todo === null || it.t0 > todo[0].t0) todo = [it, si, vi, i, nm, items]
        }
      }
    }
    if (todo === null) break
    const [it, si, vi, i, nm, items] = todo
    const a = it.ev
    const b = items[i + 1].ev
    const where = `такт ${it.mi + 1}`
    const same = plain(b.n || []).filter((y) => stepOf(y) === stepOf(nm))
    if (same.length) {
      toSlur(a, b, nm)
      continue
    }
    const other: [number, Item][] = []
    for (const [sj, vj, its] of seq.values()) if (sj === si && vj !== vi) for (const o of its) if (Math.abs(o.t0 - it.t1) < 1e-6 && plain(o.ev.n || []).includes(nm)) other.push([vj, o])
    if (other.length) {
      const [vj, o] = other[0]
      // ліга з акорду в ноту іншого голосу — йде нота акорду; з одиночної ноти в акорд іншого голосу — нота того акорду
      const ok = a.n.length >= 2 ? toVoice(starts, si, vj, it, nm) : toVoice(starts, si, vi, o, nm)
      if (ok) {
        notesOut.push(`${where}: лига ведёт в другой голос стана (${nm}) — нота перенесена в этот голос`)
        continue
      }
      bad.add(`${it.mi},${si},${vi},${i},${nm}`)
      problems.push(`${where}: лига ноты ${nm} ведёт в другой голос стана — сайт сыграет ноту заново`)
      continue
    }
    let later: Item | null = null
    for (let j = i + 2; j < Math.min(i + 5, items.length); j++) {
      if (plain(items[j].ev.n || []).includes(nm)) {
        later = items[j]
        break
      }
    }
    if (later !== null) {
      const li = items.indexOf(later)
      let rest = false
      for (let j = i + 1; j < li; j++) if (items[j].ev.r) rest = true
      if (!rest) {
        toSlur(a, later.ev, nm)
        notesOut.push(`${where}: дуга от ${nm} через соседние ноты к той же высоте — лига фразы, а не связующая`)
        continue
      }
    }
    bad.add(`${it.mi},${si},${vi},${i},${nm}`)
    problems.push(`${where}: лига ноты ${nm} не продолжается — следующая нота голоса другой высоты`)
  }
  // Дуга між двома сусідніми нотами голосу ОДНІЄЇ висоти — зв'язувальна (у акордів — коли ноти збігаються цілком).
  const dropSl = (ev: NEv, ch: string) => {
    const sl = (ev.sl as string).replace(ch, "")
    if (sl) ev.sl = sl
    else delete ev.sl
  }
  {
    const [seq] = scan()
    let tiedNow = 0
    let chained = 0
    // Одна дуга над трьома нотами однієї висоти: ліга йде ланцюжком через середні ноти.
    for (const [, , items] of seq.values()) {
      const idx = new Map<NEv, number>()
      items.forEach((it, k) => idx.set(it.ev, k))
      items.forEach((it, k) => {
        const src = (it.ev._tsrc as [NEv, string][] | undefined) ?? []
        delete it.ev._tsrc
        for (const [sev, nm] of src) {
          const j = idx.get(sev)
          if (j === undefined || j >= k - 1) continue // джерело — попередня подія голосу (звичайна ліга) чи інший голос
          const mids = items.slice(j + 1, k)
          if (mids.every((x) => hasN(x.ev) && eqArr(plain(x.ev.n), [nm]) && !someTruthy(x.ev.l))) {
            for (const x of mids) x.ev.n = [nm + "~"]
            chained += mids.length
          }
        }
      })
    }
    if (chained) notesOut.push(`связующая дуга над несколькими нотами одной высоты: лига продолжена через средние ноты — ${chained}`)
    for (const [, , items] of seq.values()) {
      for (let i0 = 0; i0 < items.length; i0++) {
        const a = items[i0].ev
        if (!hasN(a) || !(a.sl || "").includes("(")) continue
        // кінець цієї дуги: перша «)» далі голосом; усі ноти під дугою — тієї самої висоти й без своїх складів
        let j0: number | null = null
        for (let j = i0 + 1; j < Math.min(i0 + 6, items.length); j++) {
          if ((items[j].ev.sl || "").includes(")")) {
            j0 = j
            break
          }
        }
        if (j0 !== null && j0 > i0 + 1) {
          const run = items.slice(i0, j0 + 1).map((x) => x.ev)
          const pa = sortedStr(plain(a.n))
          if (run.every((x) => hasN(x) && eqArr(sortedStr(plain(x.n)), pa)) && !run.slice(1).some((x) => someTruthy(x.l)) && !run.slice(1).some((x) => (x.sl || "").includes("("))) {
            for (const x of run.slice(0, -1)) x.n = x.n.map((y: string) => (y.endsWith("~") ? y : y + "~"))
            dropSl(a, "(")
            dropSl(run[run.length - 1], ")")
            tiedNow += run.length - 1
          }
          continue
        }
      }
      for (let q = 0; q + 1 < items.length; q++) {
        const it = items[q]
        const nx = items[q + 1]
        const a = it.ev
        const b = nx.ev
        if (!hasN(a) || !hasN(b) || !(a.sl || "").includes("(") || !(b.sl || "").includes(")")) continue
        if (someTruthy(b.l)) continue
        if (!eqArr(sortedStr(plain(a.n)), sortedStr(plain(b.n)))) {
          // Ворота: дуга через тактову риску між нотами одного ступеня, знак у другої не повторено.
          if (it.mi !== nx.mi && !b._acc && a.n.length === b.n.length && eqArr(sortedStr(plain(a.n).map(stepOf)), sortedStr(plain(b.n).map(stepOf)))) {
            problems.push(`такт ${nx.mi + 1}: дуга через тактовую черту между нотами одной ступени (${plain(a.n).join("+")} → ${plain(b.n).join("+")}), знак у второй не повторён — связующая это лига или нет, не определить`)
          }
          continue
        }
        a.n = a.n.map((x: string) => (x.endsWith("~") ? x : x + "~"))
        dropSl(a, "(")
        dropSl(b, ")")
        tiedNow++
      }
    }
    if (tiedNow) notesOut.push(`дуга между соседними нотами одной высоты записана связующей лигой, а не лигой фразы: ${tiedNow}`)
    for (const [, , items] of seq.values()) for (const it of items) delete it.ev._acc
  }
  // Ліги фрази: початок і кінець — в одному голосі. Знак без пари (ліга між голосами стану) знімається.
  {
    const [seq] = scan()
    let dropped = 0
    let moved = 0
    const setSl = (ev: NEv, sl: string) => {
      if (sl) ev.sl = sl
      else if ("sl" in ev) delete ev.sl
    }
    type Lone = [string, Item, string]
    const loose = (): Lone[] => {
      const out: Lone[] = []
      for (const [key, [, , items]] of seq) {
        const stack: Item[] = []
        for (const it of items) {
          const sl = it.ev.sl || ""
          if (sl.includes(")")) {
            if (stack.length) stack.pop()
            else out.push([key, it, ")"])
          }
          if (sl.includes("(")) stack.push(it)
        }
        for (const it of stack) out.push([key, it, "("])
      }
      return out
    }
    // Ліга почалася в ноти одного голосу, а скінчилася в ноти іншого: початок (чи кінець) переноситься в голос другого кінця.
    const lone = loose()
    for (const [key, it] of lone.filter((x) => x[2] === "(")) {
      const si = seq.get(key)![0]
      const ends = lone.filter(([k2, it2, kd]) => kd === ")" && seq.get(k2)![0] === si && k2 !== key && 0 < it2.t0 - it.t0 && it2.t0 - it.t0 <= 128 && (it2.ev.sl || "").includes(")"))
      if (!ends.length || !(it.ev.sl || "").includes("(")) continue
      const [k2, it2] = minKey(ends, (x) => x[1].t0)
      const here = seq.get(k2)![2].find((o) => Math.abs(o.t0 - it.t0) < 1e-6 && hasN(o.ev)) ?? null // нота голосу кінця на мить початку
      const there = seq.get(key)![2].find((o) => Math.abs(o.t0 - it2.t0) < 1e-6 && hasN(o.ev)) ?? null // нота голосу початку на мить кінця
      if (here !== null && !(here.ev.sl || "").includes("(")) {
        setSl(it.ev, (it.ev.sl || "").replace("(", ""))
        setSl(here.ev, (here.ev.sl || "") + "(")
        moved++
      } else if (there !== null && !(there.ev.sl || "").includes(")")) {
        setSl(it2.ev, (it2.ev.sl || "").replace(")", ""))
        setSl(there.ev, ")" + (there.ev.sl || ""))
        moved++
      }
    }
    for (const [, it, kind] of loose()) {
      setSl(it.ev, (it.ev.sl || "").replace(kind, ""))
      dropped++
    }
    if (moved) notesOut.push(`лиги фразы, начатой у ноты другого голоса той же вертикали: перенесено в голос её конца — ${moved}`)
    if (dropped) notesOut.push(`лиги фразы без пары в своём голосе (между голосами стана): знаков не перенесено — ${dropped}`)
  }
}

/** Пунктирні ліги після всіх перестановок: позначка без самої ліги знімається; знак без пари — зауваження. */
export function dashedMarks(doc: NDoc, problems: string[]) {
  const n = nStaves(doc)
  let lone = 0
  const dropOpen = (o: NEv) => {
    const d = (o.slDash as string).replace("(", "")
    if (d) o.slDash = d
    else delete o.slDash
  }
  for (let si = 0; si < n; si++) {
    for (const items of byVoice(doc, si).values()) {
      let opened: NEv | null = null
      for (const e of items) {
        if (e.tieDash && !(e.n || []).some((x: string) => x.endsWith("~"))) delete e.tieDash
        const d = e.slDash as string | undefined
        if (!d) continue
        if (!("n" in e)) {
          delete e.slDash
          lone++
          continue
        }
        let keep = ""
        if (d.includes(")")) {
          if (opened !== null) {
            keep += ")"
            opened = null
          } else lone++
        }
        if (d.includes("(")) {
          if (opened !== null) {
            dropOpen(opened)
            lone++
          }
          keep += "("
        }
        if (keep) e.slDash = keep
        else delete e.slDash
        if (keep.includes("(")) opened = e
      }
      if (opened !== null) {
        dropOpen(opened)
        lone++
      }
    }
  }
  if (lone) problems.push(`пунктирные лиги фразы: знаков без пары в своём голосе — ${lone}, в запись не перенесены`)
}

const PREPS = ["в", "к", "с", "В", "К", "С"]

/** Прийменник без голосної окремим складом на своїй ноті — до наступного складу свого ряду. */
export function barePrepositions(doc: NDoc, notesOut: string[]) {
  const n = nStaves(doc)
  let moved = 0
  for (let si = 0; si < n; si++) {
    for (const items of byVoice(doc, si).values()) {
      items.forEach((e, k) => {
        ;[...((e.l as (string | null)[] | undefined) ?? [])].forEach((txt, r) => {
          if (!txt || !PREPS.includes(strip(txt, ' .,!?;:«»"“”„()–—')) || ".,!?;:".includes(rstrip(txt).slice(-1))) return
          const nxt = items.slice(k + 1, k + 4).find((x) => x.l && r < x.l.length && x.l[r]) ?? null
          if (nxt === null) return
          nxt.l[r] = strip(txt) + " " + nxt.l[r]
          e.l[r] = null
          moved++
        })
        if ("l" in e && !someTruthy(e.l)) {
          delete e.l
          delete e.la
          delete e.lb
        }
      })
    }
  }
  if (moved) notesOut.push(`предлог без гласной («в», «к», «с») стоял отдельным слогом — записан вместе со следующим: ${moved}`)
}

/** Склад на ноті, що прийшла зв'язувальною лігою (чи під лігою фрази свого голосу): кому він насправді належить. */
export function tiedSyllables(doc: NDoc, notesOut: string[]) {
  const n = nStaves(doc)
  let toVoice = 0
  let toStart = 0
  let unsplit = 0
  let toVoiceMore = 0
  let toVoiceSl = 0
  const put = (ev: NEv, r: number, txt: string, above: boolean, low = false) => {
    const l: (string | null)[] = (ev.l ??= [])
    while (l.length <= r) l.push(null)
    l[r] = txt
    const alone = l.every((x, k) => k === r || x === null)
    if (above && alone) ev.la = true
    else if (low && alone) ev.lb = true
  }
  const cont = (a: NEv, b: NEv) => {
    if (!hasN(a) || !hasN(b)) return false
    const tied = new Set((a.n as string[]).filter((x) => x.endsWith("~")).map((x) => x.slice(0, -1)))
    return plain(b.n).every((x) => tied.has(x))
  }
  const hasRow = (x: NEv, r: number) => !!(x.l && r < x.l.length && x.l[r])
  const staffs = new Map<number, Map<number, [number, number, NEv][]>>()
  for (let si = 0; si < n; si++) {
    const vs = new Map<number, [number, number, NEv][]>()
    for (const [mi, t, vi, e] of staffEvents(doc, si)) {
      if (!vs.has(vi)) vs.set(vi, [])
      vs.get(vi)!.push([mi, t, e])
    }
    staffs.set(si, vs)
  }
  for (let si = 0; si < n; si++) {
    const voices = staffs.get(si)!
    // Нота під лігою фрази, почаченої в її голосі раніше, — продовження розспіву.
    const under = new Map<NEv, boolean>()
    for (const items of voices.values()) {
      let depth = 0
      for (const it of items) {
        under.set(it[2], depth > 0)
        const sl = it[2].sl || ""
        depth = Math.max(0, depth - countCh(sl, ")")) + countCh(sl, "(")
      }
    }
    for (const [vi, items] of voices) {
      const had = new Map<NEv, boolean>()
      for (const it of items) had.set(it[2], someTruthy(it[2].l)) // чи були в ноти слова до переносів
      for (let k = 1; k < items.length; k++) {
        const [mi, t, b] = items[k]
        const a = items[k - 1][2]
        const tiedIn = cont(a, b)
        const slurIn = !!under.get(b) && !b.la && !tiedIn
        if (!someTruthy(b.l) || !(tiedIn || slurIn)) continue
        // Пунктирна ліга — для частини куплетів: склад на ноті, до якої вона веде, стоїть по праву.
        if (b._dash) continue
        const aEmpty = !had.get(a)
        const lcopy = [...(b.l as (string | null)[])]
        for (let r = 0; r < lcopy.length; r++) {
          const txt = lcopy[r]
          if (!txt) continue
          // Слово без переносу в друку було розрізане по нотах, і перший шматок ліг на тягнучу ноту: розріз скасовується.
          if (tiedIn && txt.endsWith("­-")) {
            let nxt: NEv | null = null
            for (let q = k + 1; q < Math.min(k + 3, items.length); q++) {
              if (hasRow(items[q][2], r)) {
                nxt = items[q][2]
                break
              }
            }
            if (nxt !== null) {
              nxt.l[r] = txt.slice(0, -2) + nxt.l[r]
              b.l[r] = null
              unsplit++
              continue
            }
          }
          let target: [NEv, NEv | null] | null = null
          for (const [vj, its] of voices) {
            if (vj === vi) continue
            for (let q = 0; q < its.length; q++) {
              const [mj, tj, c] = its[q]
              if (mj !== mi || Math.abs(tj - t) > 1e-6 || !hasN(c)) continue
              if (q > 0 && cont(its[q - 1][2], c)) continue // і та нота під лігою
              if (under.get(c)) continue // …або під своєю лігою фрази
              const lc: (string | null)[] = c.l || []
              if (r < lc.length && lc[r]) continue
              let ps: NEv | null = null
              for (let p = q - 1; p > Math.max(q - 8, -1); p--) {
                if (hasRow(its[p][2], r)) {
                  ps = its[p][2]
                  break
                }
              }
              // у того голосу в цьому ряду свої слова; під лігою фрази склад його й без них
              if (ps !== null || slurIn) target = [c, ps]
            }
          }
          if (target !== null) {
            const [c, ps] = target
            put(c, r, txt, false, !!(ps && ps.lb))
            b.l[r] = null
            if (slurIn) toVoiceSl++
            else toVoice++
            if (ps !== null && (ps.l[r] as string).endsWith("‐")) ps.l[r] = (ps.l[r] as string).slice(0, -1) + "-" // слово продовжується у своєму голосі
            // Слово, почате цим складом, цілком співає той самий голос: його наступні склади переходять на ноти того самого миті.
            let tw = txt
            let vjx = -1
            for (const [v2, its2] of voices) {
              if (its2.some((x) => x[2] === c)) {
                vjx = v2
                break
              }
            }
            const vv = voices.get(vjx)!
            for (const [mj2, tj2, b2] of items.slice(k + 1, k + 9)) {
              if (!/[-‐]$/u.test(tw)) break
              const t2: string | null = b2.l && r < b2.l.length ? b2.l[r] : null
              let q2: number | null = null
              for (let q = 0; q < vv.length; q++) {
                const x = vv[q]
                if (x[0] === mj2 && Math.abs(x[1] - tj2) < 1e-6 && hasN(x[2])) {
                  q2 = q
                  break
                }
              }
              if (!t2 || q2 === null) break
              const c2 = vv[q2][2]
              if (hasRow(c2, r) || (q2 > 0 && cont(vv[q2 - 1][2], c2))) break
              put(c2, r, t2, false, !!(ps && ps.lb))
              b2.l[r] = null
              tw = t2
              toVoiceMore++
              if (!someTruthy(b2.l)) {
                delete b2.l
                delete b2.la
                delete b2.lb
              }
            }
            continue
          }
          if (!tiedIn) continue // склад під лігою фрази, а іншого голосу в цю мить немає — як надруковано
          // Те саме на іншому стані: його голос бере ноту в цю мить, а слово перед нею обірване переносом.
          let far: [NEv, NEv, number] | null = null
          for (const [sj, vs] of staffs) {
            if (sj === si) continue
            for (const its of vs.values()) {
              for (let q = 0; q < its.length; q++) {
                const [mj, tj, c] = its[q]
                if (mj !== mi || Math.abs(tj - t) > 1e-6 || !hasN(c) || someTruthy(c.l)) continue
                if (q > 0 && cont(its[q - 1][2], c)) continue
                let ps: NEv | null = null
                for (let p = q - 1; p > Math.max(q - 4, -1); p--) {
                  if (someTruthy(its[p][2].l)) {
                    ps = its[p][2]
                    break
                  }
                }
                if (ps === null) continue
                const rows = (ps.l as (string | null)[]).map((x, r2) => (x && /[-‐]$/u.test(x) ? r2 : -1)).filter((r2) => r2 >= 0)
                if (rows.length === 1) far = [c, ps, rows[0]]
              }
            }
          }
          if (far !== null) {
            const [c, ps, r2] = far
            put(c, r2, txt, !!ps.la, !!ps.lb)
            b.l[r] = null
            toVoice++
            if ((ps.l[r2] as string).endsWith("‐")) ps.l[r2] = (ps.l[r2] as string).slice(0, -1) + "-"
            continue
          }
          // У першої ноти є склад хоч в одному ряду — ліга для частини куплетів, запис не змінюється.
          if (!aEmpty) continue
          let j = k - 1
          while (j > 0 && cont(items[j - 1][2], items[j][2]) && !had.get(items[j - 1][2])) j--
          put(items[j][2], r, txt, !!b.la, !!b.lb)
          b.l[r] = null
          toStart++
        }
        if (!someTruthy(b.l)) {
          delete b.l
          delete b.la
          delete b.lb
        }
      }
    }
  }
  if (toVoice) notesOut.push(`слог стоял на ноте, пришедшей лигой, а в этот миг ноту берёт другой голос стана со своими словами — слог отдан ему: ${toVoice}`)
  if (toVoiceSl) notesOut.push(`слог стоял на ноте под лигой фразы своего голоса (распев), а в этот миг ноту берёт другой голос стана — слог отдан ему: ${toVoiceSl}`)
  if (toVoiceMore) notesOut.push(`слоги слова, начатого в другом голосе стана, записаны его нотам (того же мига): ${toVoiceMore}`)
  if (toStart) notesOut.push(`слог стоял под второй из залигованных нот — записан на ноту, с которой лига начинается: ${toStart}`)
  if (unsplit) notesOut.push(`слово было разрезано по нотам, и первый кусок лёг на ноту, пришедшую лигой, — слог записан целиком на следующую: ${unsplit}`)
}

/** Вилка через межу системи — одна, а не дві. */
export function joinHairpins(doc: NDoc, notesOut: string[]) {
  const n = nStaves(doc)
  let joined = 0
  let orphan = 0
  let lone = 0
  type Mark = [number, number, number, NEv]
  type Piece = { start: Mark; end: Mark | null; form: string; one: boolean }
  for (let si = 0; si < n; si++) {
    const marks = staffEvents(doc, si).filter((x) => x[3].hp)
    // шматки вилок стану за часом — так само, як їх читає сайт
    const pieces: Piece[] = []
    let open: Piece | null = null
    let k = 0
    while (k < marks.length) {
      let j = k
      while (j < marks.length && marks[j][0] === marks[k][0] && marks[j][1] === marks[k][1]) j++
      const group = marks.slice(k, j)
      k = j
      let ends = group.filter((x) => x[3].hp === "!")
      const begs = group.filter((x) => x[3].hp !== "!")
      if (ends.length && open !== null) {
        open.end = ends[0]
        open = null
        ends = ends.slice(1)
      }
      for (const x of ends) {
        // закривати нічого
        delete x[3].hp
        delete x[3]._hpo
        orphan++
      }
      for (const x of begs) {
        const one = x[3].hp.length === 2
        pieces.push({ start: x, end: null, form: x[3].hp[0], one })
        open = one ? null : pieces[pieces.length - 1]
      }
    }
    let cur: Piece | null = null
    for (const p of pieces) {
      if (cur !== null) {
        const tail = cur.one ? cur.start : cur.end // де скінчився попередній шматок
        // Через вольту, репризу й знак переходу шматки не склеюються: вони сусіди не в кожному проході.
        const gap =
          tail !== null &&
          p.start[0] !== tail[0] &&
          (["repEnd", "jump", "toCoda", "fine"].some((key) => key in doc.measures[tail[0]]) ||
            ["repStart", "segno", "coda"].some((key) => key in doc.measures[p.start[0]]) ||
            !eqJson(doc.measures[tail[0]].ending, doc.measures[p.start[0]].ending))
        if (tail !== null && !gap && tail[3]._hpo && p.start[3]._hpc && p.form === cur.form && 0 <= p.start[0] - tail[0] && p.start[0] - tail[0] <= 1 && cmpKey([p.start[0], p.start[1]], [tail[0], tail[1]]) > 0) {
          if (cur.one) cur.start[3].hp = cur.form
          else delete cur.end![3].hp
          delete tail[3]._hpo
          if (p.one) {
            p.start[3].hp = "!"
            cur.end = p.start
          } else {
            delete p.start[3].hp
            cur.end = p.end
          }
          cur.one = false
          joined++
          continue
        }
      }
      if (p.start[3]._hpc) lone++ // продовження, а початку на минулій системі немає
      cur = p
    }
  }
  for (const m of doc.measures) {
    for (const st of m.s) {
      for (const v of st?.v ?? []) {
        for (const e of v) {
          for (const x of "tup" in e ? e.e : [e]) {
            delete x._hpo
            delete x._hpc
          }
        }
      }
    }
  }
  if (joined) notesOut.push(`вилок, продолженных на следующей системе, — ${joined}: записаны одной вилкой`)
  if (orphan) notesOut.push(`концов вилки, которым нечего закрывать, — ${orphan}: сняты`)
  if (lone) notesOut.push(`вилок, начатых раньше первой ноты системы (продолжение), у которых на прошлой системе начала нет либо между ними вольта или реприза, — ${lone}: записаны отдельной вилкой`)
}

/** Реприза, під якою надруковано три й більше куплетів, а поза репризами куплетів немає: повтор — за числом куплетів. */
export function verseRepeats(doc: NDoc, problems: string[], notesOut: string[]) {
  const ms = doc.measures
  const n = ms.length
  const rowKs = (e: NEv) => ((e.l as (string | null)[] | undefined) ?? []).map((t, k) => (t ? k : -1)).filter((k) => k >= 0)
  const rowsOf = (m: NMeasure): [number, Set<number>] => {
    let mx = 0
    const slots = new Set<number>()
    const go = (evs: NEv[]) => {
      for (const e of evs) {
        if ("tup" in e) {
          go(e.e)
          continue
        }
        const ks = rowKs(e)
        mx = Math.max(mx, ks.length)
        for (const k of ks) slots.add(k)
      }
    }
    for (const st of m.s) for (const v of st?.v ?? []) go(v)
    return [mx, slots]
  }
  const R = ms.map(rowsOf)
  // Куплети «через номер»: під одними нотами ряди 1 і 3, а другий куплет надруковано ОКРЕМО.
  const gaps = new Map<number, [Set<number>, Set<number>]>()
  ms.forEach((m, mi) => {
    const go = (evs: NEv[]) => {
      for (const e of evs) {
        if ("tup" in e) {
          go(e.e)
          continue
        }
        const ks = rowKs(e)
        if (ks.length >= 2) {
          for (let g = ks[0] + 1; g < ks[ks.length - 1]; g++) {
            if (!ks.includes(g)) {
              if (!gaps.has(g)) gaps.set(g, [new Set(), new Set()])
              gaps.get(g)![0].add(mi)
              for (const k of ks) gaps.get(g)![1].add(k)
            }
          }
        }
      }
    }
    for (const st of m.s) for (const v of st?.v ?? []) go(v)
  })
  for (const g of [...gaps.keys()].sort((a, b) => a - b)) {
    const [where, around] = gaps.get(g)!
    const has = range(n).filter((mi) => R[mi][1].has(g))
    const alone = has.filter((mi) => ![...R[mi][1]].some((x) => around.has(x)))
    if (where.size >= 3 && has.length && [...where].filter((mi) => R[mi][1].has(g)).length <= 0.2 * where.size && alone.length >= 0.8 * has.length) {
      problems.push(`куплеты идут через номер: в тактах ${Math.min(...where) + 1}–${Math.max(...where) + 1} под нотами нет ряда ${g + 1}, он напечатан отдельно (такты ${Math.min(...alone) + 1}–${Math.max(...alone) + 1}) — порядок исполнения особый, сайт его пока не играет`)
    }
  }
  const start = (e: number) => {
    for (let k = e; k > 0; k--) if (ms[k].repStart) return k
    return 0
  }
  const covered = new Set<number>()
  for (let e = 0; e < n; e++) {
    if (ms[e].repEnd) for (let k = start(e); k <= e; k++) covered.add(k)
    if (ending(ms[e])) covered.add(e)
  }
  const out = range(n).filter((k) => !covered.has(k))
  const outMax = out.length ? Math.max(...out.map((k) => R[k][0])) : 0
  const outSlots = new Set<number>()
  for (const k of out) for (const s of R[k][1]) outSlots.add(s)
  for (let e = 0; e < n; e++) {
    if (ms[e].repEnd !== 2 || ending(ms[e]) || (e + 1 < n && ending(ms[e + 1]))) continue
    const s = start(e)
    let skip = false
    for (let k = s; k <= e; k++) if (ending(ms[k]) || (k < e && ms[k].repEnd)) skip = true // вольти чи повтор усередині повтору
    if (skip) continue
    let N = 0
    for (let k = s; k <= e; k++) N = Math.max(N, R[k][0])
    if (N < 3 || outMax >= 2) continue
    if (!outSlots.size || Math.max(...outSlots) >= N) {
      ms[e].repEnd = N
      notesOut.push(`такты ${s + 1}–${e + 1}: под знаком повтора ${N} куплета(ов), вне реприз куплетов нет — повтор играется ${N} раз(а), по куплету на раз`)
    } else if (N % 2) {
      problems.push(`такты ${s + 1}–${e + 1}: под знаком повтора ${N} куплета(ов), а после него общий текст — порядок куплетов и припева не определён`)
    } else {
      // Спільний текст, що починається останніми словами ОСТАННЬОГО ряду, — не приспів, а закінчення останнього куплету.
      const words = (a: number, b: number) => {
        const got = new Map<number, string[]>()
        for (let k = a; k <= b; k++) {
          for (const st of ms[k].s) {
            let seen = false
            for (const v of st?.v ?? []) {
              const go = (evs: NEv[]): boolean => {
                let hit = false
                for (const ev of evs) {
                  if ("tup" in ev) {
                    hit = go(ev.e) || hit
                    continue
                  }
                  ;((ev.l as (string | null)[] | undefined) ?? []).forEach((t, r) => {
                    if (t) {
                      if (!got.has(r)) got.set(r, [])
                      got.get(r)!.push(t)
                      hit = true
                    }
                  })
                }
                return hit
              }
              seen = go(v) || seen
            }
            if (seen) break
          }
        }
        const res = new Map<number, string[]>()
        for (const [r, sy] of got) {
          let txt = ""
          for (const t of sy) txt += "-‐".includes(t.slice(-1)) ? t.slice(0, -1) : t + " "
          res.set(r, txt.toLowerCase().replace(/[^а-яёіїєґa-z ]/gu, "").split(" ").filter((w) => w))
        }
        return res
      }
      const inn = words(s, e)
      const tail = words(e + 1, n - 1)
      if (tail.size === 1 && inn.has(N - 1) && inn.has(0)) {
        const tw = [...tail.values()][0]
        const same = (row: string[]) => {
          let best = 0
          for (let q = 1; q <= Math.min(tw.length, row.length); q++) if (eqArr(row.slice(-q), tw.slice(0, q))) best = Math.max(best, q)
          return best
        }
        if (same(inn.get(N - 1)!) >= 2 && same(inn.get(0)!) === 0) {
          ms[e].repEnd = N
          notesOut.push(`такты ${s + 1}–${e + 1}: под знаком повтора ${N} куплета(ов), а текст после него повторяет конец последнего — это окончание, а не припев: повтор играется ${N} раз(а), окончание — один раз`)
        }
      }
    }
  }
}

/** Як названо акорди в п'єсі: по-німецьки (H — сі, B — сі-бемоль) чи по-англійськи (B — сі, B♭ — сі-бемоль). */
export function chordNames(doc: NDoc, harms: [NEv, string][], problems: string[], notesOut: string[]) {
  if (!harms.length) return
  const toks = harms.flatMap(([, raw]) => raw.split(/[\s/]+/).filter((t) => t))
  const german = toks.some((t) => /^H/.test(t))
  const plainB = toks.some((t) => /^B(?![b#])/.test(t))
  const flat = toks.some((t) => /^Bb/.test(t))
  const english = () => {
    for (const [ev, raw] of harms) ev.h = raw
    doc.meta.chordNames = "B"
  }
  if (german || !(plainB || flat)) return
  if (flat) {
    english()
    notesOut.push("аккорды названы по-английски (в пьесе есть «B♭»): «B» — си")
    return
  }
  const isb = (h: string) => /^Bb/.test(h) || /\/Bb$/.test(h)
  const a = check(doc).filter(([, h, sc]) => sc !== null && isb(h)).map((x) => x[2] as number)
  const alt = structuredClone(doc)
  const pairs = new Map<NEv, NEv>()
  const go = (evs: NEv[], evs2: NEv[]) => {
    for (let i = 0; i < Math.min(evs.length, evs2.length); i++) {
      const e = evs[i]
      const e2 = evs2[i]
      if ("tup" in e) {
        go(e.e, e2.e)
        continue
      }
      if (e.h) pairs.set(e, e2)
    }
  }
  for (let i = 0; i < Math.min(doc.measures.length, alt.measures.length); i++) {
    const m = doc.measures[i]
    const m2 = alt.measures[i]
    for (let j = 0; j < Math.min(m.s.length, m2.s.length); j++) {
      const v1 = m.s[j]?.v ?? []
      const v2 = m2.s[j]?.v ?? []
      for (let q = 0; q < Math.min(v1.length, v2.length); q++) go(v1[q], v2[q])
    }
  }
  for (const [ev, raw] of harms) if (pairs.has(ev)) pairs.get(ev)!.h = raw
  const b = check(alt).filter(([, h, sc]) => sc !== null && (/^B(?![b#])/.test(h) || /\/B$/.test(h))).map((x) => x[2] as number)
  if (!a.length || !b.length) return
  const sa = a.reduce((s, x) => s + x, 0) / a.length
  const sb = b.reduce((s, x) => s + x, 0) / b.length
  if (sb >= sa + 0.15) {
    english()
    notesOut.push(`аккорды названы по-английски: «B» — си (на звуках аккорда ${pyRound(100 * sb)} % звучания против ${pyRound(100 * sa)} % при си-бемоле; буквы «H» в пьесе нет)`)
  } else if (sa >= sb + 0.15) return
  else {
    let key = 0
    for (const m of doc.measures) {
      if (m.key !== undefined && m.key !== null) {
        key = m.key
        break
      }
    }
    if (key >= 0) problems.push(`аккорд «B»: по нотам не понять, си это или си-бемоль (буквы «H» в пьесе нет, знаков при ключе ${key})`)
  }
}

const FINE_RE = /^(fine[.!]?|\(fine\))$/i
const JUMP_RE = /^(d\. ?c\.?|da ?capo|с начала|з початку|сначала|спочатку|d\. ?s\.?|dal ?segno|d'al ?segno|dal ?s\.|от знака|від знака)/iu

/** Слово Fine без знака повернення (D.C./D.S.). */
export function fineReturn(doc: NDoc, problems: string[], notesOut: string[]) {
  const ms = doc.measures
  const n = ms.length
  const norm = (t: string | null | undefined) => strip((t || "").replaceAll("’", "'").replace(/\s+/gu, " "))
  const timed = (v: NEv[], bar: number) => {
    const out: [number, number, NEv][] = []
    let t = 0.0
    const go = (evs: NEv[], scale: number) => {
      for (const e of evs) {
        if ("tup" in e) {
          go(e.e, (scale * e.tup[1]) / e.tup[0])
          continue
        }
        const d = (e.d === "m" ? bar : RD[e.d] ?? 16) * scale
        out.push([t, t + d, e])
        t += d
      }
    }
    go(v, 1.0)
    return out
  }
  const fines = new Map<number, number | null>()
  let jump = false
  let signs = false
  let bar = 64
  const rows: [number, number][][] = []
  ms.forEach((m, mi) => {
    const mm = /^(\d+)\/(\d+)/.exec(m.time || "")
    if (mm) bar = (64.0 * parseInt(mm[1], 10)) / parseInt(mm[2], 10)
    else if (m.time === "C" || m.time === "C|") bar = 64.0
    if (m.jump || JUMP_RE.test(norm(m.text))) jump = true
    if (m.segno || m.coda || m.toCoda) signs = true
    if (m.fine || FINE_RE.test(norm(m.text))) fines.set(mi, null)
    const here: [number, number][] = []
    for (const st of m.s) {
      for (const v of st?.v ?? []) {
        for (const [t0, t1, e] of timed(v, bar)) {
          const txt = norm(e.txt)
          if (JUMP_RE.test(txt)) jump = true
          else if (FINE_RE.test(txt) && (fines.has(mi) ? fines.get(mi) : 0) !== null) fines.set(mi, Math.max(fines.get(mi) ?? 0, t1))
          if ("n" in e) here.push([t0, ((e.l as (string | null)[] | undefined) ?? []).filter((x) => x && x !== "_").length])
        }
      }
    }
    rows.push(here)
  })
  if (!fines.size || jump) return
  const f = Math.min(...fines.keys())
  let cut = fines.get(f) ?? null
  const after = cut !== null && rows[f].some(([t0]) => t0 >= (cut as number) - 1e-6)
  if (fines.size === 1 && f === n - 1 && !after) return // Fine у самому кінці — просто позначка кінця
  if (!after) cut = null
  const sections = ms.slice(0, -1).some((m) => m.brk === "section")
  const versesBefore = range(f).some((mi) => rows[mi].some(([, k]) => k >= 2)) || rows[f].some(([t0, k]) => k >= 2 && (cut === null || t0 < cut - 1e-6))
  if (fines.size === 1 && f < n - 1 && !signs && !sections && !versesBefore) {
    notesOut.push(`такт ${f + 1}: Fine без знака возврата (D.C.) — после последнего куплета играется с начала до Fine${cut !== null ? " (такт обрывается на ноте с Fine)" : ""}`)
  } else problems.push(`такт ${f + 1}: слово Fine без знака возврата (D.C./D.S.) — порядок игры по такой записи не определён`)
}

const ORDER_RE = pyRe("(после|перед|кроме|після)\\s.*(куплет|\\bк\\b)|исполня|викону|только\\s+(в|после|перед)|\\d\\s?к\\.?$", "i")
const TIMES_RE = pyRe("\\d\\s?раза?\\b|\\d\\s?рази\\b|дважды|двічі|трижды|тричі|повторит|повторю", "i")
const END_WORDS_RE = /в конце|в кінці|окончани|закінченн|последн|останн/iu

/** Порядок виконання, заданий словами, а не знаками, — зауваження (сайт слів не виконує). */
export function orderInWords(doc: NDoc, problems: string[]) {
  const ms = doc.measures
  let rows = 0
  const codas: number[] = []
  let signs = false
  ms.forEach((m, mi) => {
    if (m.toCoda || m.coda || m.jump || m.segno) signs = true
    const go = (evs: NEv[]) => {
      for (const e of evs) {
        if ("tup" in e) {
          go(e.e)
          continue
        }
        ;((e.l as (string | null)[] | undefined) ?? []).forEach((t, i) => {
          if (t) rows = Math.max(rows, i + 1)
        })
        if (/^(coda|кода)\.?$/iu.test(strip(e.txt || ""))) codas.push(mi)
      }
    }
    for (const st of m.s) for (const v of st?.v ?? []) go(v)
  })
  ms.forEach((m, mi) => {
    const t = strip(m.text || "")
    if (!t) return
    if (TIMES_RE.test(t)) problems.push(`такт ${mi + 1}: число повторов задано словами («${t}») — сайт сыграет раздел один раз`)
    else if (rows >= 2 && (ORDER_RE.test(t) || (END_WORDS_RE.test(t) && !ending(m)))) {
      problems.push(`такт ${mi + 1}: порядок исполнения задан словами («${t}»), а под нотами несколько куплетов — сайт сыграет этот раздел в каждом куплете`)
    }
  })
  if (codas.length && !signs && rows >= 2) problems.push(`такт ${codas[0] + 1}: раздел «Coda» без знаков перехода при нескольких куплетах под нотами — сайт сыграет его после каждого куплета`)
}

/** Рояль — одна партія у два стани (стани під аколадою без слів і підписів голосів). Останнім кроком. */
export function grandStaff(doc: NDoc, systems: System[], notesOut: string[]) {
  const pairs = new Set<number>()
  for (const s of systems) {
    const map = s.map as (number | number[])[]
    for (const [a, b] of [...((s.grand as [number, number][] | undefined) ?? []), ...((s.braced as [number, number][] | undefined) ?? [])]) {
      const ga = map[a]
      const gb = map[b]
      if (!Array.isArray(ga) && !Array.isArray(gb) && gb === ga + 1) pairs.add(ga)
    }
  }
  if (!pairs.size || doc.parts.some((p) => p.staves.length !== 1)) return
  const sung = (g: number) => {
    const has = (evs: NEv[]): boolean => evs.some((e) => ("tup" in e ? has(e.e) : Array.isArray(e.l) && e.l.length > 0))
    return doc.measures.some((m) => g < m.s.length && (m.s[g]?.v ?? []).some((v) => has(v)))
  }
  const done: number[] = []
  for (const ga of [...pairs].sort((x, y) => y - x)) {
    const up = doc.parts[ga]
    const lo = doc.parts[ga + 1]
    if ((up.name || "") !== (lo.name || "") && up.name && lo.name) continue
    if ([up, lo].some((p) => p.staves.some((st) => st.voices && st.voices.length)) || sung(ga) || range(lo.staves.length).some((k) => sung(ga + 1 + k))) continue
    up.staves = [...up.staves, ...lo.staves]
    if (!up.name) up.name = lo.name || ""
    doc.parts.splice(ga + 1, 1)
    done.push(ga + 1)
  }
  doc.parts.forEach((p, i) => (p.id = `P${i + 1}`))
  if (done.length) notesOut.push(`станы под акколадой (рояль) — одна партия: станы ${[...done].sort((x, y) => x - y).map((g) => `${g}–${g + 1}`).join(", ")}`)
}
