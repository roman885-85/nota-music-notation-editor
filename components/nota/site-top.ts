"use client"

import { useEffect, type RefObject } from "react"

/**
 * Висота того, що прилипло вгорі сторінки (шапка сайту, верхній рядок на телефоні; у програмі — нічого), — змінною
 * --nota-top на root: від неї починаються панелі редактора й рахується місце для програвача. Прилиплою буває й обгортка
 * шапки (шапка з блоків адмінки), тож дивимось і на батьків.
 */
export function useSiteTop(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const measure = () => {
      let height = 0
      for (const header of document.querySelectorAll("header")) {
        let el: HTMLElement | null = header
        while (el && !["sticky", "fixed"].includes(getComputedStyle(el).position)) el = el.parentElement
        const r = el?.getBoundingClientRect()
        if (r && r.top <= 1) height = Math.max(height, r.height)
      }
      root.style.setProperty("--nota-top", `${Math.round(height)}px`)
    }
    measure()
    window.addEventListener("resize", measure)
    return () => window.removeEventListener("resize", measure)
  }, [rootRef])
}
