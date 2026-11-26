/**
 * Слова куплетами цілком: «Сла-ва Бо-гу на ви-со-тах» — так, як їх пишуть
 * у збірках. Текст куплету збирається з нот (склади одного слова — через
 * дефіс, «_» — розспів, «*» — нота без складу) і так само розставляється
 * назад, тож правити слова можна, не натискаючи на кожну ноту.
 */

import { cloneDoc, flattenVoice, measureContexts, type EventPath } from "./score"
import { fillLyrics } from "./edit"
import type { NotaDoc, NoteEvent } from "./types"

type Slot = { note: NoteEvent; path: EventPath }

/** Ноти голосу, що беруть склади: без форшлагів і продовжень ліги. */
export function lyricSlots(doc: NotaDoc, staff: number, voice: number): Slot[] {
  const ctx = measureContexts(doc)
  const out: Slot[] = []
  let prev: NoteEvent | null = null
  doc.measures.forEach((m, mi) => {
    const v = m.s[staff]?.v[voice] ? voice : m.s[staff]?.v.length ? 0 : -1
    if (v < 0) return
    for (const f of flattenVoice(m.s[staff].v[v], ctx[mi].length, { m: mi, s: staff, v })) {
      const ev = f.ev
      if (!("n" in ev)) {
        prev = null
        continue
      }
      if (ev.grace) continue
      const tiedIn =
        prev &&
        prev.n.some((t) => t.endsWith("~")) &&
        ev.n.every((t) => prev!.n.map((x) => x.replace(/[~!]/g, "")).includes(t.replace(/[~!]/g, "")))
      prev = ev
      if (tiedIn) continue
      out.push({ note: ev, path: f.path })
    }
  })
  return out
}

/** Скільки куплетів підписано під голосом. */
export function verseCount(doc: NotaDoc, staff: number, voice: number): number {
  return Math.max(0, ...lyricSlots(doc, staff, voice).map((s) => s.note.l?.length ?? 0))
}

/** Текст куплету з нот: «Сла-ва Бо-гу _ на ви-со-тах». */
export function verseText(doc: NotaDoc, staff: number, voice: number, verse: number): string {
  const slots = lyricSlots(doc, staff, voice)
  // Від першого складу куплету до останнього; порожні ноти посередині — «*».
  const tokens = slots.map((s) => s.note.l?.[verse] ?? null)
  const first = tokens.findIndex((x) => x != null)
  if (first < 0) return ""
  let last = tokens.length - 1
  while (last > first && tokens[last] == null) last--
  const out: string[] = []
  let word = ""
  let inWord = false
  const flush = () => {
    // Слово обірвалось на дефісі (нот не вистачило) — дефіс лишаємо, щоб не загубився.
    if (word) out.push(inWord && !word.endsWith("-") ? `${word}-` : word)
    word = ""
  }
  for (const tok of tokens.slice(first, last + 1)) {
    const s = tok ?? "*"
    if (s === "_" || s === "*") {
      if (inWord) word += `-${s}`
      else {
        flush()
        out.push(s)
      }
      continue
    }
    const body = s.replace(/[-_]$/, "")
    if (inWord) word += `-${body}`
    else {
      flush()
      word = body
    }
    inWord = s.endsWith("-")
  }
  flush()
  return out.join(" ")
}

/** Перша нота, з якої починається куплет (або перша нота голосу). */
export function verseStart(doc: NotaDoc, staff: number, voice: number, verse: number): EventPath | null {
  const slots = lyricSlots(doc, staff, voice)
  const withSyllable = slots.find((s) => s.note.l?.[verse] != null)
  return (withSyllable ?? slots[0])?.path ?? null
}

/**
 * Поставити текст куплету під ноти голосу (старі склади цього куплету
 * стираються). Повертає нову партитуру й скільки складів не вмістилось.
 */
export function setVerseText(doc: NotaDoc, staff: number, voice: number, verse: number, text: string, hyphenate = true): { doc: NotaDoc; left: number } {
  const start = verseStart(doc, staff, voice, verse)
  const out = cloneDoc(doc)
  for (const s of lyricSlots(out, staff, voice)) {
    const l = s.note.l
    if (!l || verse >= l.length) continue
    l[verse] = null
    while (l.length && l[l.length - 1] == null) l.pop()
    if (!l.length) delete s.note.l
  }
  if (!start || !text.trim()) return { doc: out, left: 0 }
  const r = fillLyrics(out, start, verse, text, hyphenate)
  return { doc: r.doc, left: r.left }
}

/** Голоси, під якими є слова: [нотоносець, голос]; першим — з найбільшою кількістю складів. */
export function lyricVoices(doc: NotaDoc): { staff: number; voice: number; syllables: number }[] {
  const out = new Map<string, { staff: number; voice: number; syllables: number }>()
  doc.measures.forEach((m) =>
    m.s.forEach((sm, s) =>
      sm.v.forEach((v, vi) => {
        for (const e of v.flatMap((x) => ("tup" in x ? x.e : [x]))) {
          if (!("n" in e) || !e.l?.some(Boolean)) continue
          const k = `${s}:${vi}`
          const item = out.get(k) ?? { staff: s, voice: vi, syllables: 0 }
          item.syllables++
          out.set(k, item)
        }
      }),
    ),
  )
  return [...out.values()].sort((a, b) => b.syllables - a.syllables)
}
