"use client"

import { useEffect, useRef } from "react"
import type { NotaDoc } from "@/lib/nota/types"
import { chordPosition, type ChordDb as Db } from "@/lib/nota/chords"

export { chordPosition }

/** Буквені акорди твору (над нотами й паузами) — по разу, у порядку появи; «C G» над однією нотою — два акорди. */
export function chordNamesOf(doc: NotaDoc): string[] {
  const of = (e: NotaDoc["measures"][number]["s"][number]["v"][number][number]): string[] => ("tup" in e ? e.e.flatMap(of) : e.h ? e.h.trim().split(/\s+/) : [])
  return [...new Set(doc.measures.flatMap((m) => m.s.flatMap((s) => s.v.flatMap((v) => v.flatMap(of)))))]
}

/**
 * Аккордові схеми (п. 70, режим гітари): для кожного буквеного акорду твору — рисунок грифа з
 * аплікатурою. Малює svguitar (github.com/omnibrain/svguitar, MIT); бібліотеку й базу (232 КБ)
 * вантажимо, лише коли схеми показані.
 */
export function ChordDiagrams({ names }: { names: string[] }) {
  const box = useRef<HTMLDivElement>(null)
  const list = names.join("|")
  useEffect(() => {
    let alive = true
    void Promise.all([import("svguitar"), import("@tombatossals/chords-db/lib/guitar.json")]).then(([{ SVGuitarChord }, mod]) => {
      if (!alive || !box.current) return
      const db = ((mod as { default?: Db }).default ?? mod) as Db
      box.current.innerHTML = ""
      for (const name of list.split("|")) {
        const pos = chordPosition(db, name)
        if (!pos) continue
        const cell = document.createElement("div")
        cell.style.width = "96px"
        box.current.appendChild(cell)
        const fingers: [number, number | "x"][] = []
        const barres: { fromString: number; toString: number; fret: number }[] = []
        for (const b of pos.barres) {
          const on = pos.frets.map((f, i) => (f === b ? 6 - i : 0)).filter(Boolean)
          if (on.length > 1) barres.push({ fromString: Math.max(...on), toString: Math.min(...on), fret: b })
        }
        pos.frets.forEach((f, i) => {
          if (f < 0) fingers.push([6 - i, "x"])
          else if (!pos.barres.includes(f)) fingers.push([6 - i, f])
        })
        new SVGuitarChord(cell)
          .configure({ title: name, strings: 6, frets: 4, position: pos.baseFret, color: "currentColor", backgroundColor: "none", fontFamily: "inherit" })
          .chord({ fingers, barres })
          .draw()
      }
    })
    return () => {
      alive = false
    }
  }, [list])
  return <div ref={box} className="flex flex-wrap gap-2 text-foreground" />
}
