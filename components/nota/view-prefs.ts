"use client"

import { useCallback, useEffect, useState } from "react"
import type { NotaDoc } from "@/lib/nota/types"

/**
 * Вигляд нот, спільний для редактора (сайт і програма) й «Інтерактивних нот» (сторінка твору, пісенник):
 * «Рядки як у нотах» — власник 26.11 обрав варіант 2: «окрема кнопка — увімкнув, рядки як у книзі». Вимкнено (як
 * раніше) — рядки розставляються під ширину екрана; увімкнено — ставляться всі записані переноси (з книги, MusicXML,
 * кнопки «Новий рядок після такту»), а рядок, ширший за екран, переноситься сам (components/nota/verovio.ts).
 * Вибір запам'ятовується в браузері чи програмі й діє на екран, друк і PDF.
 */
const KEY = "nota:view:v1"
const EVENT = "nota:view"

/** sound — колонка «Інструменти й налаштування» в «Інтерактивних нотах» (score-player.tsx); немає — показано. */
export type ViewPrefs = { lines?: boolean; sound?: boolean }

export function readViewPrefs(): ViewPrefs {
  try {
    const raw = window.localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as ViewPrefs) : {}
  } catch {
    return {}
  }
}

export function writeViewPrefs(patch: ViewPrefs) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...readViewPrefs(), ...patch }))
  } catch {
    // без сховища (приватне вікно) — діє до закриття сторінки
  }
  window.dispatchEvent(new Event(EVENT))
}

/** Чи записано в нотах переноси рядків — лише тоді кнопці «Рядки як у нотах» є що показати. */
export const hasLineBreaks = (doc: NotaDoc) => doc.measures.some((m) => !!m.brk)

/** Одне з налаштувань вигляду: стан і перемикач; усі ноти на сторінці й інші вкладки перемикаються разом. */
export function useViewPref(key: keyof ViewPrefs, unset = false): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(unset)
  useEffect(() => {
    const sync = () => setOn(readViewPrefs()[key] ?? unset)
    sync()
    window.addEventListener(EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [key, unset])
  const set = useCallback(
    (v: boolean) => {
      setOn(v)
      writeViewPrefs({ [key]: v })
    },
    [key],
  )
  return [on, set]
}

/** «Рядки як у нотах». */
export const useLinesPref = () => useViewPref("lines")
