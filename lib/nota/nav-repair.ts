/**
 * Доводка збережених: переходи й мітки, записані простим текстом (п. 67, docs/nota/ЗНАКИ.md) —
 * «D’al segno al Fine» ремаркою над нотою, «Fine» чи «Coda» над тактом, — стають знаками такту
 * (segno, coda, fine, toCoda, jump). Грається такий напис і без доводки (lib/nota/midi.ts читає
 * його сам), а доводка потрібна, щоб у нотах стояв знак (𝄋, ⊕, «D.S. al Fine» праворуч), а не
 * ремарка над нотою. Чиста функція: вхідний документ не змінюється.
 */

import { navigationOf, type Navigation } from "./directions"
import type { NotaDoc, NotaEvent, NotaMeasure } from "./types"

function apply(m: NotaMeasure, nav: Navigation) {
  if (nav.jump && !m.jump) {
    m.jump = nav.jump
    if (nav.rep) m.jumpRep = true
  }
  if (nav.segno) m.segno = true
  if (nav.coda) m.coda = true
  if (nav.fine) m.fine = true
  if (nav.toCoda) m.toCoda = true
}

export function repairNavigation(input: NotaDoc): { doc: NotaDoc; changes: string[] } {
  const changes: string[] = []
  const doc: NotaDoc = { ...input, measures: input.measures.map((m) => m) }
  doc.measures.forEach((orig, mi) => {
    let m = orig
    const touch = () => {
      if (m === orig) m = doc.measures[mi] = JSON.parse(JSON.stringify(orig)) as NotaMeasure
      return m
    }
    const byText = navigationOf(orig.text)
    if (byText) {
      const t = touch()
      changes.push(`такт ${mi + 1}: напис «${t.text}» → знак`)
      apply(t, byText)
      delete t.text
    }
    const walk = (list: NotaEvent[]) => {
      for (const e of list) {
        if ("tup" in e) walk(e.e)
        else {
          const nav = navigationOf(e.txt)
          if (!nav) continue
          changes.push(`такт ${mi + 1}: ремарка «${e.txt}» → знак`)
          apply(m, nav)
          delete e.txt
        }
      }
    }
    // Спершу — чи є що міняти (щоб не копіювати такт даремно).
    const has = (list: NotaEvent[]): boolean => list.some((e) => ("tup" in e ? has(e.e) : !!navigationOf(e.txt)))
    if (orig.s.some((sm) => sm.v.some(has))) {
      const t = touch()
      for (const sm of t.s) for (const v of sm.v) walk(v)
    }
  })
  return { doc: changes.length ? doc : input, changes }
}
