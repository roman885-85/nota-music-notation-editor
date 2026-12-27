"use client"

import { useMemo, useState } from "react"
import { Music } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import * as E from "@/lib/nota/edit"
import { capoOf, frettedKind, openStrings, tabKey, tabPositions, tuningLabel, tuningNames, writtenShift } from "@/lib/nota/guitar"
import { eventAt, eventId } from "@/lib/nota/score"
import type { NotaDoc, NoteEvent } from "@/lib/nota/types"
import { FretboardPanel } from "./fretboard-panel"
import { useSounding } from "./sounding"
import { cx } from "./ui"
import type { NotaPlayer } from "./use-nota-player"

/**
 * Режим гітари — на виду (власник 30.09: «усе має бути на виду»; «гриф постійно порожній, не розумію
 * його сенсу»): компактна смуга з грифом одразу під нотами. На грифі — вибрана нота й ноти,
 * що звучать під час гри; клік по ладу — нота звідти, як клавіша фортепіано (onFret: струна й висота).
 * Строй, каподастр, «лише табулатура» — у правій панелі («Партії»), тут — підписом.
 */
export function GuitarPanel({
  doc,
  sel,
  player,
  onFret,
  onHide,
  touch = false,
}: {
  doc: NotaDoc
  sel: E.Selection | null
  player: NotaPlayer
  onFret: (string: number, midi: number, staff: number, chord: boolean) => void
  onHide?: () => void
  /** Режим «Сенсорний екран»: вищий гриф. */
  touch?: boolean
}) {
  const t = useT()
  // Звучні ноти — лише поки грає: на паузі підсвічення лишається в нотах, а гриф іде за вибраною нотою (власник 30.09:
  // «при ручному переході по нотах лади не змінюються на поточне положення»).
  const sounding = useSounding(player)
  const playing = player.status === "playing" ? sounding.ids : []
  // Акорд із грифа (як «у ту саму долю» в ударних): нота — до щойно введеної (чи виділеної), а не на наступну долю.
  const [stack, setStack] = useState(false)
  const staves = useMemo(() => doc.parts.flatMap((p) => p.staves.map((st) => ({ p, st }))), [doc])
  const selIdx = sel ? sel.path.s : -1
  const isGuitar = (x: (typeof staves)[number] | undefined) => !!x && !x.p.kit && (!!frettedKind(x.p.program) || !!x.st.tab)
  // Нотоносець, де вибрана нота, а якщо вона не гітарна — перший гітарний.
  const idx = isGuitar(staves[selIdx]) ? selIdx : staves.findIndex(isGuitar)
  const positions = useMemo(() => (idx >= 0 ? tabPositions(doc, idx) : null), [doc, idx])
  if (idx < 0 || !positions) return null
  const { p, st } = staves[idx]
  const e = sel && selIdx === idx ? eventAt(doc, sel.path) : undefined
  const note = e && "n" in e ? (e as NoteEvent) : undefined
  const now = new Set(playing)
  const dots = now.size
    ? [...positions.entries()].filter(([k]) => now.has(k.split("|")[0])).map(([, v]) => v)
    : note && sel
      ? note.n.flatMap((_, i) => positions.get(tabKey(eventId(sel.path), i)) ?? [])
      : []
  const capo = capoOf(st.tab)
  return (
    // У закріпленій зоні набору замість клавіатури фортепіано (як у Guitar Pro: гриф — пристрій набору біля
    // кнопок тривалостей). Прилиплий до низу екрана гриф закривав ноти (власник 30.09) — тепер не так.
    <section aria-label={t("Гітара")}>
      <p className="mb-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <Music className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="font-semibold text-foreground">{t("Гітара")}{p.name ? ` — ${p.name}` : ""}</span>
        <span>{tuningLabel(tuningNames(st.tab, p.program))}{capo ? ` · Capo ${capo}` : ""}</span>
        <span>· {t("клік по ладу — нота звідти; Alt+цифри — лад, Alt+↑↓ — інша струна; під час гри — ноти, що звучать")}</span>
        <button
          type="button"
          aria-pressed={stack}
          onClick={() => setStack((x) => !x)}
          title={t("Наступна нота з грифа — у ту саму долю, що й попередня (акорд), а не далі. Те саме — із Shift.")}
          className={cx("ml-auto rounded-md border px-2 py-0.5 text-xs", stack ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:bg-muted")}
        >
          {t("у ту саму долю")}
        </button>
        {onHide && (
          <button type="button" onClick={onHide} className="rounded-md border border-border px-2 py-0.5 text-xs text-foreground hover:bg-muted">
            {t("Сховати гриф")}
          </button>
        )}
      </p>
      {/* Лад → записана висота: звучання струни мінус октава запису (гітара в скрипковому ключі пишеться октавою вище). */}
      <FretboardPanel tall={touch} tuning={tuningNames(st.tab, p.program).slice().reverse()} dots={dots} onPick={(s, f, shift) => onFret(s, openStrings(st.tab, p.program)[s - 1] + capo + f - writtenShift(p), idx, stack || shift)} />
    </section>
  )
}

type Apply = (fn: (d: NotaDoc, s: E.Selection | null) => E.EditResult | NotaDoc, keepInput?: boolean) => void

/**
 * Вид нот гітари — на верхній смузі, завжди на виду (власник 30.09: «не бачу перемикача виду нот»):
 * ноти / ноти з табулатурою / лише табулатура — для всіх нотоносців гітари й баса разом.
 */
export function NotationViewSwitch({ doc, apply }: { doc: NotaDoc; apply: Apply }) {
  const t = useT()
  const list = doc.parts.flatMap((p, pi) => p.staves.map((st, k) => ({ p, pi, st, k }))).filter((x) => !x.p.kit && (!!frettedKind(x.p.program) || !!x.st.tab))
  if (!list.length) return null
  const first = list[0].st.tab
  const mode = !first || first.hidden ? "notes" : first.only ? "tab" : "both"
  const set = (m: string) =>
    apply((d) =>
      list.reduce((acc, x) => {
        const { hidden: _h, only: _o, ...rest } = x.st.tab ?? {}
        return E.setStaffTab(acc, x.pi, x.k, m === "notes" ? { ...rest, hidden: true } : m === "tab" ? { ...rest, only: true } : rest)
      }, d),
    )
  const MODES: [string, string, string][] = [
    ["notes", "Ноти", "Лише нотний стан"],
    ["both", "Ноти + TAB", "Табулатура під нотами"],
    ["tab", "TAB", "Лише табулатура (ритм над нею)"],
  ]
  return (
    <div role="group" aria-label={t("Вид нот")} className="flex items-center overflow-hidden rounded-lg border border-border text-xs">
      {MODES.map(([m, label, hint]) => (
        <button key={m} type="button" title={t(hint)} aria-pressed={mode === m} onClick={() => set(m)} className={mode === m ? "bg-primary px-2 py-1.5 font-semibold text-primary-foreground" : "px-2 py-1.5 hover:bg-muted"}>
          {t(label)}
        </button>
      ))}
    </div>
  )
}
