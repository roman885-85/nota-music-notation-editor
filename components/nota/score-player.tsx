"use client"

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { PanelLeftClose, SlidersHorizontal, X } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import { InstrumentDemo } from "./instrument-demo"
import { PlayerParts, PlayerSettings, PlayerTransport } from "./player-bar"
import { useSiteTop } from "./site-top"
import { SoundingPiano } from "./sounding-piano"
import { useTouchDetected } from "./touch-ui"
import { cx } from "./ui"
import type { NotaPlayer } from "./use-nota-player"
import { useViewPref } from "./view-prefs"

/** Від якої власної ширини, пікселі, колонка стоїть поряд із нотами: їм лишається щонайменше 540. */
const COLUMN_FROM = 860

/**
 * Програвач нот для слухачів навколо самих нот (children) — як у редакторі (власник 27.12: «Нужно добавить колонку слева,
 * где будут все инструменты и настройки… применить все для плеера на сайте»): ліворуч колонка з грою, налаштуваннями й
 * партіями, поруч ноти, під ними клавіатура, на якій світиться те, що звучить. У вузькому місці (телефон, сторінка пісні)
 * над нотами лишаються «Грати» й перемотування, а колонку відкриває кнопка — поверх нот, щоб гра, ноти й сторінка стояли
 * де стояли.
 *
 * Ширину міряємо, а не питаємо в CSS (container query): у Safari до 26 такий блок став би рамкою для всього, що в ньому
 * стоїть відносно вікна (position: fixed), — кнопка «До місця гри» опинилась би не там.
 */
export function ScorePlayer({
  player,
  keySig,
  keyLabel,
  transposed,
  onTranspose,
  settings,
  children,
}: {
  player: NotaPlayer
  /** Ключові знаки (для назв клавіш): +дієзи, −бемолі. */
  keySig: number
  keyLabel?: string
  transposed?: number
  onTranspose?: (delta: number) => void
  /** Ще вимикачі до налаштувань (PlayerToggle side). */
  settings?: ReactNode
  /** Ноти; висоту області прокрутки дає клас nota-view-score (nota.css). */
  children: ReactNode
}) {
  const t = useT()
  const rootRef = useRef<HTMLDivElement>(null)
  const openRef = useRef<HTMLButtonElement>(null)
  useSiteTop(rootRef)
  const touch = useTouchDetected()
  const [demo, setDemo] = useState(false)

  const [wide, setWide] = useState(false)
  const [column, setColumn] = useViewPref("sound", true)
  const [overScore, setOverScore] = useState(false)
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const measure = () => setWide(root.clientWidth >= COLUMN_FROM)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(root)
    return () => ro.disconnect()
  }, [])
  /** Колонка поряд із нотами. */
  const side = wide && column
  /** Те саме поверх нот. */
  const over = !wide && overScore
  const close = () => {
    setOverScore(false)
    openRef.current?.focus()
  }
  // Програвач стоїть біля нижнього краю екрана — колонка відкрилась би під ним, ніби кнопка нічого не зробила (ноти ABC у
  // застосунку, 28.12). Вся на екрані — сторінка не рухається.
  const sheetRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (over) sheetRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" })
  }, [over])
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !over) return
    e.stopPropagation()
    close()
  }

  // Клавіша звучить інструментом першої партії (не ударних).
  const keyLine = player.lines.find((l) => !l.kit)
  const keyProgram = keyLine ? (player.mix[keyLine.label]?.program ?? keyLine.program) : 0
  const title = t("Інструменти й налаштування")

  return (
    <div ref={rootRef} className={cx("nota-view", touch && "nota-touch")} onKeyDown={onKeyDown}>
      <div className={cx("grid gap-3", side ? "grid-cols-[19rem_minmax(0,1fr)] print:grid-cols-1" : "grid-cols-1")}>
        {/* Колонка заввишки як ноти з клавіатурою й гортається сама. Без неї обгортки зникають (contents): гра — над
            нотами, решта — у тій самій клітинці, що й ноти, поверх них. */}
        <aside className={side ? "nota-view-side relative print:hidden" : "contents"} aria-label={title}>
          <div className={side ? "absolute inset-0 flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm" : "contents"}>
            <div className={side ? "space-y-2 border-b border-border px-3 py-2.5" : "space-y-2 rounded-2xl border border-border bg-card p-3 print:hidden"}>
              <PlayerTransport player={player} side={side}>
                <button
                  ref={openRef}
                  type="button"
                  onClick={() => (wide ? setColumn(!column) : setOverScore(!over))}
                  aria-expanded={side || over}
                  aria-label={side || over ? t("Сховати колонку з інструментами й налаштуваннями") : t("Показати колонку з інструментами й налаштуваннями")}
                  title={side || over ? t("Сховати колонку з інструментами й налаштуваннями") : t("Показати колонку з інструментами й налаштуваннями")}
                  className={
                    side
                      ? "-mr-1.5 ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground in-[.nota-touch]:h-11 in-[.nota-touch]:w-11"
                      : cx("inline-flex h-10 items-center gap-1.5 rounded-lg border bg-background px-3 text-sm font-medium hover:border-primary/60 in-[.nota-touch]:h-11", over ? "border-primary text-primary" : "border-primary/40 text-foreground")
                  }
                >
                  {side ? (
                    <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <>
                      <SlidersHorizontal className="h-4 w-4 text-primary" aria-hidden="true" />
                      {t("Інструменти")}
                    </>
                  )}
                </button>
              </PlayerTransport>
            </div>
            {(side || over) && (
              <div className={side ? "min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]" : "nota-view-over pointer-events-none relative z-10 col-start-1 row-start-2 print:hidden"}>
                <div
                  ref={sheetRef}
                  className={
                    side
                      ? "@container/sound space-y-3 p-3"
                      : "nota-view-sheet @container/sound pointer-events-auto absolute left-0 top-0 w-full max-w-96 space-y-3 overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card p-3 shadow-2xl [scrollbar-width:thin]"
                  }
                >
                  {!side && (
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{title}</h2>
                      <button type="button" onClick={close} className="-my-1.5 -mr-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("Закрити")} title={t("Закрити")}>
                        <X className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  <PlayerSettings player={player} side keyLabel={keyLabel} transposed={transposed} onTranspose={onTranspose}>
                    {settings}
                  </PlayerSettings>
                  <PlayerParts player={player} side onOpenInstruments={() => setDemo(true)} />
                </div>
              </div>
            )}
          </div>
        </aside>
        <div className={cx("min-w-0 space-y-3", !side && "col-start-1 row-start-2")}>
          {children}
          <div className="rounded-2xl border border-border bg-card p-2 sm:p-3 print:hidden">
            <SoundingPiano player={player} oneLine keySig={keySig} onKey={(_pitch, midi) => void player.preview([midi], keyProgram)} />
          </div>
        </div>
      </div>
      {demo &&
        createPortal(
          <InstrumentDemo
            onClose={() => setDemo(false)}
            onTry={(program) => void player.tryInstrument(program)}
            onTryKit={(kit) => void player.tryKit(kit)}
            onDemo={(programs) => void player.demo(programs)}
          />,
          document.body,
        )}
    </div>
  )
}
