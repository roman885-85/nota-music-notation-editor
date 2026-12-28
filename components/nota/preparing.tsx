"use client"

/**
 * «Готуємо ноти…» — велика партитура готується секундами (власник 28.12: «при открытии больших партий, экран программы
 * зависает, нужно, чтобы было оповещение о подготовке нот и шел ползунок загрузки»). Картка каже, що саме зараз
 * робиться, а смужка весь час іде: за розрахунком, скільки лишилось, — і підводиться з кожним намальованим рядком.
 *
 * Рухає смужку браузер (Web Animations, лише transform), тож вона йде рівно, навіть коли сторінка на мить зайнята.
 */

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import { useT } from "@/components/i18n/lang-provider"
import { cx } from "./ui"

/** Що робиться: читається файл, ноти розкладаються по рядках, малюються рядки. */
export type PreparingStage = "read" | "layout" | "draw" | "done"

type State = {
  stage: PreparingStage
  /** Відкриваються інші ноти (картка), а не перемальовуються ці самі (смужка в кутку). */
  open: boolean
  /** Рядків намальовано й усього. */
  rows: readonly [number, number]
  /** Звідки (частка, 0…1), коли й скільки мілісекунд, за розрахунком, ще йти. */
  from: number
  at: number
  left: number
  /** За скільки мілісекунд від початку показати: мала робота не має блимати карткою. */
  delay: number
  since: number
}

/**
 * Куди дійшла смужка: x — скільки минуло від розрахованого часу. Рівно йде до 0,9, далі дедалі повільніше: розрахунок
 * буває й замалий, а стояти смужка не має.
 */
const curve = (x: number) => (x <= 1 ? 0.9 * x : 1 - 0.1 / (1 + 2 * (x - 1)))
/** Ті самі точки кривої — для анімації браузера (між ними — рівно). */
const KNOTS = [0, 1, 1.25, 1.5, 2, 3, 5, 9, 17]

const shareOf = (s: State, now: number): number => (s.stage === "done" ? 1 : s.from + (1 - s.from) * curve(Math.max(0, now - s.at) / Math.max(1, s.left)))

/** Хід підготовки одних нот. У редактора — один на все: читання файлу й малювання йдуть однією смужкою. */
export class Preparing {
  private state: State | null = null
  private listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private waiting = false

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }
  get = (): State | null => this.state
  /** Файл ще читається: на екрані — попередні ноти, і перемальовувати їх уже нема чого. */
  reading = (): boolean => this.waiting

  private set(s: State | null) {
    this.state = s
    for (const cb of [...this.listeners]) cb()
  }

  /** Відкривають файл; left — розрахунок, скільки все триватиме (мс). */
  read(left: number): void {
    this.waiting = true
    this.go("read", left, [0, 0], true)
  }

  /**
   * Файл прочитано. Мовчки: про це дізнаються вже нові ноти, коли стануть на місце попередніх, — інакше ті встигли б
   * почати малюватись знову.
   */
  gotFile(): void {
    this.waiting = false
  }

  /** Далі: етап, скільки ще (мс), рядків намальовано й усього. open — це інші ноти, а не ті самі наново. */
  step(stage: "layout" | "draw", left: number, rows: readonly [number, number], open: boolean): void {
    this.waiting = false
    this.go(stage, left, rows, open)
  }

  private go(stage: PreparingStage, left: number, rows: readonly [number, number], open: boolean): void {
    clearTimeout(this.timer)
    const now = performance.now()
    const was = this.state?.stage === "done" ? null : this.state
    // Рядки малюються десятками на секунду: смужку підводимо кілька разів на секунду, цього досить.
    if (was && stage === "draw" && was.stage === "draw" && now - was.at < 120 && rows[0] < rows[1]) return
    this.set({
      stage,
      open: was?.open || open,
      rows,
      from: was ? shareOf(was, now) : 0,
      at: now,
      left,
      // Довга робота — картка одразу; мала — лише якщо затяглась.
      delay: was ? was.delay : open ? (left > 700 ? 0 : 250) : 600,
      since: was ? was.since : now,
    })
  }

  /** Готово: смужка доходить до кінця, і картка зникає. */
  finish(): void {
    const s = this.state
    if (!s || s.stage === "done") return
    // Показати ще не встигли — то й не треба.
    if (performance.now() - s.since < s.delay + 60) return this.drop()
    this.set({ ...s, stage: "done", from: shareOf(s, performance.now()) })
    this.timer = setTimeout(() => this.drop(), 450)
  }

  /** Не вийшло чи передумали. */
  drop(): void {
    clearTimeout(this.timer)
    this.waiting = false
    if (this.state) this.set(null)
  }
}

const nothing = () => null

/** Картка ходу; ставить її над нотами score-view.tsx. */
export function PreparingCard({ of }: { of: Preparing }) {
  const s = useSyncExternalStore(of.subscribe, of.get, nothing)
  return s ? <Card of={of} s={s} /> : null
}

function Card({ of, s }: { of: Preparing; s: State }) {
  const t = useT()
  const bar = useRef<HTMLDivElement>(null)
  const percent = useRef<HTMLSpanElement>(null)
  const meter = useRef<HTMLProgressElement>(null)
  // Ноти перевстали (відкрито інші), а робота та сама — картку вже видно, і вдруге вона не з'являється поволі.
  const [wait] = useState(() => s.since + s.delay - performance.now())

  useLayoutEffect(() => {
    if (!bar.current) return
    const scale = (share: number) => `scaleX(${share.toFixed(4)})`
    if (s.stage === "done") {
      bar.current.animate([{ transform: scale(s.from) }, { transform: scale(1) }], { duration: 180, easing: "ease-out", fill: "forwards" })
      return
    }
    const end = KNOTS[KNOTS.length - 1]
    // Початок — за годинником сторінки (startTime, а не currentTime): інакше браузер пускає анімацію від часу попереднього
    // кадру, смужка забігає вперед і на наступному кроці ступає назад. До початку (fill "both") — звідки йде.
    bar.current.animate(
      KNOTS.map((x) => ({ offset: x / end, transform: scale(s.from + (1 - s.from) * curve(x)) })),
      { duration: Math.max(1, s.left) * end, fill: "both" },
    ).startTime = s.at
  }, [s])

  useEffect(() => {
    const tell = () => {
      const now = of.get()
      if (!now) return
      const part = shareOf(now, performance.now())
      if (percent.current) percent.current.textContent = `${now.stage === "done" ? 100 : Math.min(99, Math.floor(part * 100))}%`
      if (meter.current) meter.current.value = part
    }
    tell()
    const timer = setInterval(tell, 150)
    return () => clearInterval(timer)
  }, [of, s.open])

  const what =
    s.stage === "read"
      ? t("Читаємо файл…")
      : s.stage === "layout"
        ? t("Розкладаємо ноти по рядках…")
        : s.stage === "draw"
          ? t("Малюємо рядок {a} з {b}", { a: Math.min(s.rows[1], s.rows[0] + 1), b: s.rows[1] })
          : t("Готово")
  return (
    <div className="pointer-events-none sticky bottom-4 z-[6] flex h-0 items-end justify-center print:hidden">
      <div
        className={cx(
          "nota-preparing border border-border bg-card text-foreground shadow-xl",
          s.stage === "done" && "nota-prepared",
          s.open ? "w-[min(26rem,100%)] rounded-2xl p-4" : "flex items-center gap-2.5 rounded-full px-3.5 py-2",
        )}
        style={{ "--nota-wait": `${Math.round(wait)}ms` } as React.CSSProperties}
      >
        <p role="status" className={cx("font-semibold", !s.open && "text-xs")}>
          {t("Готуємо ноти…")}
        </p>
        {s.open && (
          <p className="mb-2.5 mt-0.5 flex justify-between gap-3 text-sm text-muted-foreground">
            <span>{what}</span>
            <span ref={percent} className="tabular-nums" aria-hidden="true" />
          </p>
        )}
        <div className={cx("overflow-hidden rounded-full bg-muted", s.open ? "h-2" : "h-1.5 w-24")} aria-hidden="true">
          <div ref={bar} className="h-full origin-left rounded-full bg-primary" style={START} />
        </div>
        {!s.open && <span ref={percent} className="w-8 text-right text-xs tabular-nums text-muted-foreground" aria-hidden="true" />}
        <progress ref={meter} max={1} className="sr-only" aria-label={t("Готуємо ноти…")} />
      </div>
    </div>
  )
}

/** Сталий об'єкт: перемальовування не вертає смужку на початок. */
const START = { transform: "scaleX(0)" } as const
