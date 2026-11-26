/**
 * Документ Nota всередині сканера (tools/scan/export.py): пухкі типи (події несуть робочі позначки «_…», що знімаються
 * в кінці збирання), тривалості записом, проміжок → паузи, події стану за часом.
 */
import { dNum, type Dur, dStr, dSub } from "./geom"
import { sorted } from "./py"

export type NEv = Record<string, any>
export type NStaff = { v: NEv[][]; [k: string]: any }
export type NMeasure = { s: (NStaff | null)[]; [k: string]: any }
export type NPart = { id: string; name: string; staves: { clef: string; voices?: string[] }[] }
export type NDoc = { nota: number; meta: Record<string, any>; parts: NPart[]; measures: NMeasure[] }

export const DSTR: Record<number, string> = { 128: "0", 64: "1", 96: "1.", 112: "1..", 32: "2", 48: "2.", 56: "2..", 16: "4", 24: "4.", 28: "4..", 8: "8", 12: "8.", 14: "8..", 4: "16", 6: "16.", 7: "16..", 2: "32", 3: "32.", 1: "64" }
export const RD: Record<string, number> = Object.fromEntries(Object.entries(DSTR).map(([k, v]) => [v, Number(k)]))

/** Число так, як його друкує Python (float — з «.0»). */
export function pyNum(v: number, isFloat: boolean): string {
  if (!isFloat) return String(v)
  return Number.isInteger(v) ? `${v}.0` : String(v)
}

export function durStr(d: Dur, isFloat = false): string {
  const v = dNum(d)
  if (Object.prototype.hasOwnProperty.call(DSTR, v)) return DSTR[v]
  throw new Error(`длительность ${isFloat ? pyNum(v, true) : dStr(d)} не записывается одной нотой`)
}

/** Проміжок часу → тривалості пауз (від крупної до дрібної). */
export function splitGap(gap: Dur): number[] {
  const out: number[] = []
  let left: Dur = gap
  for (const d of [64, 48, 32, 24, 16, 12, 8, 6, 4, 3, 2, 1]) {
    while (dNum(left) >= d - 1e-9) {
      out.push(d)
      left = dSub(left, d)
    }
  }
  if (dNum(left) > 1e-6) throw new Error(`промежуток ${typeof gap === "number" && !Number.isInteger(gap) ? String(gap) : dStr(gap)} не раскладывается на паузы`)
  return out
}

/** Події стану за часом: [такт, мить у такті, голос, подія] — усі голоси впереміш, як їх читає сайт. */
export function staffEvents(doc: NDoc, si: number): [number, number, number, NEv][] {
  const flat: [number, number, number, NEv][] = []
  let bar = 64
  doc.measures.forEach((m, mi) => {
    const mm = /^(\d+)\/(\d+)/.exec(m.time || "")
    if (mm) bar = (64.0 * parseInt(mm[1], 10)) / parseInt(mm[2], 10)
    const st = si < m.s.length ? m.s[si] : null
    ;(st?.v ?? []).forEach((v, vi) => {
      let t = 0.0
      for (const e of v) {
        if ("tup" in e) {
          const [n_, k_] = e.tup
          for (const x of e.e) {
            flat.push([mi, t, vi, x])
            t += (RD[x.d] * k_) / n_
          }
          continue
        }
        flat.push([mi, t, vi, e])
        t += e.d === "m" ? bar : RD[e.d]
      }
    })
  })
  return sorted(flat, (x) => [x[0], x[1], x[2]])
}

/** Висота назви ноти («F#4», «Bb3~») півтонами — щоб упорядкувати ноти акорду. */
export function noteMidi(nm: string): number {
  const mm = /^([A-G])([#b]*)(-?\d+)/.exec(nm)!
  const pc: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
  return pc[mm[1]] + (mm[2].match(/#/g) ?? []).length - (mm[2].match(/b/g) ?? []).length + 12 * (parseInt(mm[3], 10) + 1)
}

/** Події голосу з розгорнутими тріолями (для обходів «у кожної ноти»). */
export function walkEvents(evs: NEv[], f: (e: NEv) => void) {
  for (const e of evs) {
    if ("tup" in e) walkEvents(e.e, f)
    else f(e)
  }
}
