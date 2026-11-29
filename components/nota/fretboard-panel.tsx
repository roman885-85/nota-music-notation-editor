"use client"

import { useEffect, useRef, type MouseEvent } from "react"
import { useT } from "@/components/i18n/lang-provider"

type Dot = { string: number; fret: number }

/**
 * Гриф гітари (п. 70, режим гітари в редакторі): точки — вибрана нота й ноти, що звучать; клік по
 * ладу — нота звідти (як клавіша фортепіано). Малює fretboard.js (github.com/moonwave99/fretboard.js,
 * ISC); лади — від каподастра, як у табулатурі. tuning — відкриті струни від шостої до першої.
 *
 * Клік рахуємо самі — за справжніми лініями струн і ладів на екрані: власний розрахунок fretboard.js
 * бере розміри з налаштувань, і щойно рисунок розтягнуто під ширину колонки, клік потрапляв не на той
 * лад (власник 30.09: «координати натискань не відповідають реальним»).
 */
export function FretboardPanel({
  tuning,
  dots,
  onPick,
  tall = false,
}: {
  tuning: string[]
  dots: Dot[]
  onPick: (string: number, fret: number, shift: boolean) => void
  /** Режим «Сенсорний екран»: гриф вищий — струни далі одна від одної, під палець. */
  tall?: boolean
}) {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  const board = useRef<{ setDots(d: Dot[]): { render(): unknown } } | null>(null)
  const shown = useRef(dots)
  useEffect(() => {
    shown.current = dots
  })

  const strings = tuning.join(" ")
  useEffect(() => {
    let alive = true
    void import("@moonwave99/fretboard.js").then(({ Fretboard }) => {
      if (!alive || !box.current) return
      box.current.innerHTML = ""
      const fb = new Fretboard({
        el: box.current,
        tuning: strings.split(" "),
        stringCount: strings.split(" ").length,
        fretCount: 15,
        width: 760,
        height: tall ? 168 : 110,
        dotSize: 16,
        dotText: ({ fret }: Dot) => String(fret),
        showFretNumbers: true,
      })
      fb.setDots(shown.current).render()
      board.current = fb
    })
    return () => {
      alive = false
      board.current = null
    }
  }, [strings, tall])

  const key = dots.map((d) => `${d.string}/${d.fret}`).join(" ")
  useEffect(() => {
    board.current?.setDots(shown.current).render()
  }, [key])

  const click = (ev: MouseEvent) => {
    const svg = box.current?.querySelector("svg")
    if (!svg) return
    const mid = (el: Element, vertical: boolean) => {
      const r = el.getBoundingClientRect()
      return vertical ? r.top + r.height / 2 : r.left + r.width / 2
    }
    const ys = [...svg.querySelectorAll(".strings line, .strings path")].map((l) => mid(l, true)).sort((a, b) => a - b)
    const xs = [...svg.querySelectorAll(".frets line, .frets path")].map((l) => mid(l, false)).sort((a, b) => a - b)
    if (!ys.length || !xs.length) return
    // Струна — найближча лінія (угорі перша); лад — скільки ладових порожків ліворуч (лівіше порога — відкрита).
    const string = ys.reduce((best, y, i) => (Math.abs(y - ev.clientY) < Math.abs(ys[best] - ev.clientY) ? i : best), 0) + 1
    const fret = xs.filter((x) => x <= ev.clientX).length
    if (fret > xs.length - 1) return
    onPick(string, fret, ev.shiftKey)
  }

  return (
    <div className="w-full overflow-x-auto" title={t("Гриф: клік по ладу — нота звідти")}>
      <div ref={box} onClick={click} className="w-[760px] cursor-pointer [&_svg]:max-w-none" />
    </div>
  )
}
