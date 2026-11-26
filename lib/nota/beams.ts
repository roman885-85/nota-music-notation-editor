/**
 * Ребра (з'єднання восьмих і дрібніших): типово — за розміром такту, як у
 * MuseScore; позначки bm на нотах змінюють це точково ("start" — почати
 * нове ребро, "mid" — тягнути далі через долю, "none" — окремо, з прапорцем).
 */

import { type Frac, type TimeSig, frac, add, cmp, div, isCompound, parseDur } from "./music"
import type { FlatEvent } from "./score"
import type { NoteEvent } from "./types"

/** Довжина групи ребер у цілих нотах. */
function groupLength(time: TimeSig, withSixteenths: boolean): Frac {
  if (isCompound(time)) return frac(3, time.unit)
  if (time.unit === 2) return frac(1, 2)
  if (time.unit === 8) return time.beats === 3 ? frac(3, 8) : frac(1, 4)
  if (time.beats === 4 && time.unit === 4 && !withSixteenths) return frac(1, 2)
  return frac(1, time.unit)
}

function beamable(f: FlatEvent): boolean {
  const ev = f.ev as NoteEvent
  if (!("n" in ev) || ev.grace) return false
  const d = parseDur(ev.d)
  return !!d && !d.measure && d.base >= 8
}

/**
 * Групи ребер голосу такту: масиви номерів подій у flat. Одинокі ноти до
 * груп не входять.
 * @param shift — для затакту: скільки бракує до повного такту (щоб долі
 *   рахувались від кінця такту, як і в нотах).
 */
export function beamGroups(flat: FlatEvent[], time: TimeSig, shift: Frac = frac(0)): number[][] {
  const hasSixteenths = flat.some((f) => {
    const d = parseDur(f.ev.d)
    return !!d && !d.measure && d.base >= 16 && "n" in f.ev
  })
  const len = groupLength(time, hasSixteenths)
  const groups: number[][] = []
  let current: number[] = []
  let currentBeat = -1
  const close = () => {
    if (current.length > 1) groups.push(current)
    current = []
    currentBeat = -1
  }
  flat.forEach((f, idx) => {
    if (!beamable(f)) {
      close()
      return
    }
    const mode = (f.ev as NoteEvent).bm
    const q = div(add(f.onset, shift), len)
    const beat = Math.floor(q.n / q.d)
    if (mode === "none") {
      close()
      return
    }
    if (mode === "start") {
      close()
      current = [idx]
      currentBeat = beat
      return
    }
    if (mode === "mid" && current.length) {
      current.push(idx)
      currentBeat = beat
      return
    }
    // Нова доля — нове ребро; а ще — якщо попередня нота не впритул (між ними пауза вже закрила групу).
    if (current.length && beat === currentBeat) {
      const prev = flat[current[current.length - 1]]
      if (cmp(add(prev.onset, prev.dur), f.onset) === 0) {
        current.push(idx)
        return
      }
    }
    close()
    current = [idx]
    currentBeat = beat
  })
  close()
  return groups
}
