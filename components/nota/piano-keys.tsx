"use client"

import { useEffect, useRef, useState } from "react"
import { useT } from "@/components/i18n/lang-provider"
import { STEP_SEMITONES, keyAlter, type Pitch } from "@/lib/nota/music"

const WHITE = [0, 2, 4, 5, 7, 9, 11]

/**
 * Кольори партій на клавіатурі й у мікшері: коли грають кілька інструментів, видно, яку
 * клавішу чия партія бере. Досить різні між собою й на білих, і на чорних клавішах.
 */
const LINE_COLORS = ["#ef4444", "#2563eb", "#16a34a", "#d97706", "#9333ea", "#0891b2", "#db2777", "#65a30d", "#475569", "#b45309"]

export function lineColor(line: number): string {
  return LINE_COLORS[line % LINE_COLORS.length]
}

/**
 * Назва партії мовою програми. Складені назви («Ударні 2», «Фортепіано (1)», «Флейта — Гобой») робить midi.ts, у
 * словнику є лише їхні частини — перекладаємо частинами.
 */
export function lineName(t: (text: string) => string, label: string): string {
  const whole = t(label)
  const m = whole === label ? /^(.+?)( \(\d+\)| \d+| — .+)$/.exec(label) : null
  if (!m) return whole
  return m[2].startsWith(" — ") ? `${lineName(t, m[1])} — ${lineName(t, m[2].slice(3))}` : `${t(m[1])}${m[2]}`
}

/** Клавіша, що звучить: сама висота або висота й колір партії (кілька партій — кілька кольорів). */
export type SoundingKey = number | { key: number; color: string }
const SOLFEGE = ["до", "ре", "мі", "фа", "соль", "ля", "сі"]

/** MIDI-нота → висота з написанням за тональністю (чорна клавіша: у бемольних — бемоль). */
export function pitchForKey(midi: number, key: number): Pitch {
  const octave = Math.floor(midi / 12) - 1
  const pc = midi % 12
  for (let step = 0; step < 7; step++) {
    const alter = keyAlter(key, step)
    const semis = STEP_SEMITONES[step] + alter
    if ((semis + 12) % 12 === pc) {
      return { step, alter, octave: octave + (semis >= 12 ? -1 : semis < 0 ? 1 : 0) }
    }
  }
  const natural = STEP_SEMITONES.indexOf(pc)
  if (natural >= 0) return { step: natural, alter: 0, octave }
  if (key < 0) return { step: STEP_SEMITONES.indexOf(pc + 1), alter: -1, octave }
  return { step: STEP_SEMITONES.indexOf(pc - 1), alter: 1, octave }
}

/**
 * Клавіатура фортепіано на екрані: натиск — ввести ноту саме цієї висоти
 * (Shift чи «у ту саму долю» — додати до акорду). Пальцем (сенсорний екран, власник 29.11) нота стає, коли палець
 * відпустили, не зсунувши: провести по клавішах — прокрутити клавіатуру, а не поставити ноту; кілька клавіш разом —
 * акорд. Мишею — одразу від натиску, як було. Клавіші виділеної ноти світяться синім, ті,
 * що звучать, — кольором своєї партії (одна партія — червоним); клавішу, яку
 * беруть дві партії, видно двома кольорами. Найзрозуміліший спосіб набору для
 * тих, хто не пам'ятає, де на нотоносці яка нота.
 */
export function PianoKeys({
  from = 36,
  to = 84,
  keySig,
  selected = [],
  sounding = [],
  onKey,
  disabled,
  stack = false,
  touch = false,
}: {
  /** Діапазон MIDI: 36 — до великої октави, 84 — до третьої. */
  from?: number
  to?: number
  keySig: number
  selected?: number[]
  sounding?: SoundingKey[]
  onKey: (pitch: Pitch, midi: number, chord: boolean) => void
  disabled?: boolean
  /** «у ту саму долю»: кожна клавіша — в акорд до попередньої ноти (як Shift). */
  stack?: boolean
  /** Режим «Сенсорний екран»: клавіші вищі й ширші — під палець. */
  touch?: boolean
}) {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  const whites: number[] = []
  for (let m = from; m <= to; m++) if (WHITE.includes(m % 12)) whites.push(m)
  const W = 100 / whites.length

  // Прокрутити до виділеної ноти (на телефоні клавіатура ширша за екран).
  const focus = selected[0] ?? 60
  useEffect(() => {
    const el = box.current
    if (!el || el.scrollWidth <= el.clientWidth) return
    const idx = whites.findIndex((m) => m >= focus)
    const x = (idx / whites.length) * el.scrollWidth - el.clientWidth / 2
    el.scrollTo({ left: Math.max(0, x), behavior: "smooth" })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])

  // Дотики пальцем: клавіша, де палець торкнувся, і чи він зсунувся (тоді це прокрутка, а не нота).
  const touches = useRef(new Map<number, { midi: number; x: number; y: number; moved: boolean }>())
  /** Скільки нот уже стало за цей дотик кількома пальцями: друга й далі — в акорд до першої. */
  const together = useRef(0)
  const [down, setDown] = useState<number[]>([])
  const lift = (midi: number) => setDown((d) => d.filter((m, i) => i !== d.indexOf(midi)))
  const press = (midi: number, e: React.PointerEvent) => {
    if (disabled) return
    if (e.pointerType !== "mouse") {
      touches.current.set(e.pointerId, { midi, x: e.clientX, y: e.clientY, moved: false })
      setDown((d) => [...d, midi])
      return
    }
    e.preventDefault()
    onKey(pitchForKey(midi, keySig), midi, e.shiftKey || stack)
  }
  const slide = (e: React.PointerEvent) => {
    const t = touches.current.get(e.pointerId)
    if (!t || t.moved || Math.hypot(e.clientX - t.x, e.clientY - t.y) <= 10) return
    t.moved = true
    lift(t.midi)
  }
  const release = (e: React.PointerEvent, cancel: boolean) => {
    const t = touches.current.get(e.pointerId)
    if (!t) return
    touches.current.delete(e.pointerId)
    if (!t.moved) lift(t.midi)
    // pointercancel — браузер узяв дотик собі (прокрутка клавіатури чи сторінки): ноти немає.
    if (!cancel && !t.moved && !disabled) {
      onKey(pitchForKey(t.midi, keySig), t.midi, stack || e.shiftKey || together.current > 0)
      together.current++
    }
    if (!touches.current.size) together.current = 0
  }
  // Кольори кожної клавіші, що звучить (кілька партій на одній клавіші — кілька кольорів).
  const lit = new Map<number, string[]>()
  for (const s of sounding) {
    const key = typeof s === "number" ? s : s.key
    const color = typeof s === "number" ? "#ef4444" : s.color
    const list = lit.get(key) ?? []
    if (!list.includes(color)) list.push(color)
    lit.set(key, list)
  }
  /** Фон клавіші, що звучить: один колір чи смуги кольорів партій. */
  const litStyle = (midi: number): React.CSSProperties | undefined => {
    const colors = lit.get(midi)
    if (!colors) return undefined
    if (colors.length === 1) return { background: colors[0], borderColor: colors[0] }
    const step = 100 / colors.length
    const stops = colors.map((c, i) => `${c} ${i * step}%, ${c} ${(i + 1) * step}%`).join(", ")
    return { background: `linear-gradient(90deg, ${stops})`, borderColor: colors[0] }
  }
  const tone = (midi: number, black: boolean) =>
    lit.has(midi)
      ? ""
      : down.includes(midi)
        ? black
          ? "bg-neutral-600 border-neutral-700"
          : "bg-amber-100 border-amber-300"
      : selected.includes(midi)
        ? black
          ? "bg-sky-600 border-sky-700"
          : "bg-sky-200 border-sky-400"
        : black
          ? "bg-neutral-900 border-neutral-950 hover:bg-neutral-700"
          : "bg-white border-neutral-300 hover:bg-amber-50"

  return (
    <div ref={box} data-no-touch-hint="" className="overflow-x-auto rounded-xl border border-border bg-neutral-100 p-1.5 [scrollbar-width:thin]" aria-label={t("Клавіатура фортепіано")}>
      {/* Ширший діапазон (контрабас, флейта-піколо) — ширша клавіатура: клавіша не вужча за 22 px. */}
      {/* Пальцем — вища клавіатура й клавіша не вужча за 30 px. */}
      <div
        className={`relative select-none ${touch ? "h-24" : "h-16 sm:h-[4.5rem]"}`}
        style={{ minWidth: `${Math.max(640, whites.length * (touch ? 30 : 22))}px` }}
        role="group"
        onPointerMove={slide}
        onPointerUp={(e) => release(e, false)}
        onPointerCancel={(e) => release(e, true)}
        onContextMenu={(e) => e.preventDefault()}
      >
        {whites.map((m, i) => (
          <button
            key={m}
            type="button"
            disabled={disabled}
            onPointerDown={(e) => press(m, e)}
            className={`absolute bottom-0 top-0 rounded-b-md border ${tone(m, false)} transition-colors disabled:cursor-not-allowed`}
            style={{ left: `${i * W}%`, width: `${W}%`, ...litStyle(m) }}
            aria-label={`${t(SOLFEGE[WHITE.indexOf(m % 12)])}${Math.floor(m / 12) - 1}`}
            title={`${t(SOLFEGE[WHITE.indexOf(m % 12)])}${Math.floor(m / 12) - 1}`}
          >
            {m % 12 === 0 && (
              <span className="absolute inset-x-0 bottom-1 text-center text-[10px] font-semibold text-neutral-500">
                {t("до")}
                {Math.floor(m / 12) - 1}
              </span>
            )}
          </button>
        ))}
        {whites.map((m, i) => {
          const black = m + 1
          if (black > to || WHITE.includes(black % 12)) return null
          return (
            <button
              key={black}
              type="button"
              disabled={disabled}
              onPointerDown={(e) => press(black, e)}
              className={`absolute top-0 z-10 h-[60%] rounded-b-md border ${tone(black, true)} shadow-sm transition-colors disabled:cursor-not-allowed`}
              style={{ left: `${(i + 1) * W - W * 0.32}%`, width: `${W * 0.64}%`, ...litStyle(black) }}
              aria-label={`${t(SOLFEGE[WHITE.indexOf(m % 12)])}♯${Math.floor(m / 12) - 1}`}
              title={`${t(SOLFEGE[WHITE.indexOf(m % 12)])}♯ / ${t(SOLFEGE[(WHITE.indexOf(m % 12) + 1) % 7])}♭`}
            />
          )
        })}
      </div>
    </div>
  )
}
