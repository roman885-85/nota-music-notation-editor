"use client"

import { useEffect, useState, useSyncExternalStore, type RefObject } from "react"

/**
 * Сенсорний екран (власник 29.11: «нужна поддержка сенсорных экранов»). Режим «Сенсорний екран» — більші кнопки
 * й пункти меню, виділення тактів і акорди без Shift. Типово вмикається сам, коли в пристрою є сенсорний екран
 * (палець чи перо); вимикач — кнопка «Сенсорний екран» у панелі набору й «Перегляд → Сенсорний екран» у програмі.
 */

/** Межі масштабу нот — ті самі, що в кнопок «Крупніше / Дрібніше». */
export const ZOOM_MIN = 60
export const ZOOM_MAX = 180

/** Чи є в пристрою сенсорний екран: «грубий» вказівник (палець) або точки дотику. */
export function detectTouch(): boolean {
  if (typeof window === "undefined") return false
  try {
    if (window.matchMedia?.("(any-pointer: coarse)").matches) return true
  } catch {
    /* старий браузер — дивимось точки дотику */
  }
  return (navigator.maxTouchPoints ?? 0) > 0
}

/** Зміна вказівника (ноутбук-трансформер, під'єднаний сенсорний екран) — показати заново. */
function subscribeTouch(onChange: () => void): () => void {
  let mq: MediaQueryList | null = null
  try {
    mq = window.matchMedia?.("(any-pointer: coarse)") ?? null
  } catch {
    mq = null
  }
  mq?.addEventListener?.("change", onChange)
  return () => mq?.removeEventListener?.("change", onChange)
}

/**
 * Сенсорний екран є? На сервері — ні; у браузері відповідь є вже під час першого показу (useSyncExternalStore), а не
 * за кілька секунд, коли черга дійде до ефектів: на телефоні кнопки не «стрибають» більшими вже після появи.
 */
export function useTouchDetected(): boolean {
  return useSyncExternalStore(subscribeTouch, detectTouch, () => false)
}

/** Підказка над кнопкою: текст, де стоїть (середина кнопки) і з якого боку від неї. */
export type TouchHint = { text: string; x: number; y: number; below: boolean }

/** Скільки тримати палець на кнопці до підказки. */
const HINT_MS = 500

/**
 * Підказки довгим натиском. У сенсорного екрана немає наведення, тож пояснень кнопок (title) не видно: палець
 * тримається на кнопці пів секунди — над нею з'являється її пояснення, а сама кнопка не натискається. Ноти мають
 * своє довге натискання (меню), клавіатура фортепіано — свій дотик; там підказок немає.
 */
export function useTouchHints(rootRef: RefObject<HTMLElement | null>): [TouchHint | null, () => void] {
  const [hint, setHint] = useState<TouchHint | null>(null)
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let start: { x: number; y: number; id: number } | null = null
    /** Підказку показано під цим пальцем — клік, що прийде, коли палець відпустить, не має натиснути кнопку. */
    let shownFor: number | null = null
    const swallow = (e: Event) => {
      e.preventDefault()
      e.stopPropagation()
    }
    const disarm = () => window.removeEventListener("click", swallow, true)
    const clear = () => {
      if (timer) clearTimeout(timer)
      timer = null
      start = null
    }
    const down = (e: PointerEvent) => {
      if (e.pointerType === "mouse") return
      clear()
      setHint(null)
      const el = (e.target as Element | null)?.closest?.("[title]") as HTMLElement | null
      if (!el || !root.contains(el) || el.closest(".nota-score, [data-no-touch-hint], input, textarea, select")) return
      const text = el.getAttribute("title")
      if (!text) return
      start = { x: e.clientX, y: e.clientY, id: e.pointerId }
      timer = setTimeout(() => {
        timer = null
        const r = el.getBoundingClientRect()
        const below = r.top < 96
        setHint({ text, x: r.left + r.width / 2, y: below ? r.bottom + 8 : r.top - 8, below })
        shownFor = e.pointerId
        window.addEventListener("click", swallow, true)
      }, HINT_MS)
    }
    const move = (e: PointerEvent) => {
      if (start && e.pointerId === start.id && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) clear()
    }
    const up = (e: PointerEvent) => {
      if (start && e.pointerId === start.id) clear()
      if (shownFor === e.pointerId) {
        shownFor = null
        // Клік від цього ж дотику приходить одразу після pointerup — далі кнопки знову натискаються.
        setTimeout(disarm, 350)
      }
    }
    root.addEventListener("pointerdown", down, true)
    window.addEventListener("pointermove", move, true)
    window.addEventListener("pointerup", up, true)
    window.addEventListener("pointercancel", up, true)
    return () => {
      clear()
      disarm()
      root.removeEventListener("pointerdown", down, true)
      window.removeEventListener("pointermove", move, true)
      window.removeEventListener("pointerup", up, true)
      window.removeEventListener("pointercancel", up, true)
    }
  }, [rootRef])
  // Підказка зникає сама за кілька секунд (і від наступного дотику — див. down).
  useEffect(() => {
    if (!hint) return
    const timer = setTimeout(() => setHint(null), 4500)
    return () => clearTimeout(timer)
  }, [hint])
  return [hint, () => setHint(null)]
}
