"use client"

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { Check, ChevronDown, Volume2 } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import { INSTRUMENTS, LIVE_PLAY_WORD, instrumentLabel, instrumentOption, isLiveInstrument, isLivePlay, kitOverlayProgram } from "@/lib/nota/instruments"
import { DRUM_KITS } from "@/lib/nota/drums"
import { categoryOf, instrumentMenu, variantName, type MenuItem } from "@/lib/nota/instrument-menu"
import { notesProgram } from "@/lib/nota/live/packs"
import { onSoundLibrary, soundItems } from "@/lib/nota/sound-library"
import { NotInstalled } from "./missing-sounds"
import { Dialog, cx } from "./ui"

const KITS = "Ударні"

/** Під яким номером у бібліотеці записів цей інструмент чи набір ударних («окремі ноти» — ті самі записи). */
const recordOf = (program: number, kit: boolean) => (kit ? kitOverlayProgram(program) : notesProgram(program))

/**
 * Вибір інструмента: кнопка з назвою обраного, а у вікні (на телефоні — знизу екрана) спершу
 * тип, потім інструмент; старі записи — під «ще N». Замінює один довгий список.
 */
export function InstrumentPicker({
  value,
  onPick,
  onTry,
  options,
  kit = false,
  kits = "none",
  livePlay = true,
  title,
  disabled,
  className,
}: {
  value: number
  /** kit — обрано набір ударних. */
  onPick: (program: number, kit: boolean) => void
  onTry?: (program: number, kit: boolean) => void
  /** Свій перелік (простий мінус пісенника); program < 0 — пункт «Як у файлі», він стоїть над типами. */
  options?: readonly MenuItem[]
  /** value — номер набору ударних. */
  kit?: boolean
  /** "only" — лише набори ударних; "also" — ще один тип поряд з іншими. */
  kits?: "none" | "only" | "also"
  /** Чи вміє програвач живу гру (lib/nota/live); ні — без позначки «жива гра»: звучать окремі ноти банку. */
  livePlay?: boolean
  title: string
  disabled?: boolean
  className?: string
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  // Завантажили інструмент — позначка «ще не завантажено» зникає.
  useSyncExternalStore(onSoundLibrary, soundItems, () => null)

  const own = options?.find((o) => o.program === value)?.label
  const current = kit
    ? t(DRUM_KITS.find((k) => k.program === value)?.label ?? "Ударна установка")
    : value < 0
      ? t(own ?? "Як у файлі")
      : instrumentOption(t(own ?? INSTRUMENTS.find((i) => i.program === value)?.label ?? instrumentLabel(value)), value, livePlay ? t(LIVE_PLAY_WORD) : null)

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`${title}: ${current}`}
        // Довга назва в кнопку не вміщається — цілою її видно в підказці.
        title={`${title} — ${current}`}
        className={cx(
          "flex h-9 min-w-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-left text-sm hover:border-primary/40 disabled:opacity-50",
          className,
        )}
      >
        <span className="min-w-0 flex-1 truncate">{current}</span>
        {value >= 0 && <NotInstalled program={recordOf(value, kit)} className="shrink-0 text-primary" />}
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <Choices value={value} kit={kit} kits={kits} options={options} livePlay={livePlay} title={title} onClose={close} onPick={onPick} onTry={onTry} />,
          document.body,
        )}
    </>
  )
}

function Choices({
  value,
  kit,
  kits,
  options,
  livePlay,
  title,
  onClose,
  onPick,
  onTry,
}: {
  value: number
  kit: boolean
  kits: "none" | "only" | "also"
  options?: readonly MenuItem[]
  livePlay: boolean
  title: string
  onClose: () => void
  onPick: (program: number, kit: boolean) => void
  onTry?: (program: number, kit: boolean) => void
}) {
  const t = useT()
  const library = useSyncExternalStore(onSoundLibrary, soundItems, () => null)
  // Бібліотека (програма) приносить і нові інструменти.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const menu = useMemo(() => instrumentMenu(options?.filter((o) => o.program >= 0)), [options, library])
  const special = options?.filter((o) => o.program < 0) ?? []
  const tabs = [...(kits === "only" ? [] : menu), ...(kits === "none" ? [] : [{ id: KITS, label: KITS, families: [] }])]
  const [tab, setTab] = useState(() => {
    const own = kit ? KITS : value >= 0 ? categoryOf(value) : ""
    return tabs.some((c) => c.id === own) ? own : (tabs[0]?.id ?? KITS)
  })
  const [unfolded, setUnfolded] = useState<number | null>(() => menu.flatMap((c) => c.families).find((f) => f.variants.some((v) => v.program === value))?.program ?? null)

  // Escape закриває лише це вікно, а не й те, з якого його відкрили («Нові ноти»).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [onClose])

  const row = (program: number, label: string, isKit: boolean, extra?: React.ReactNode) => {
    const selected = program === value && isKit === kit
    const live = program >= 0 && isLiveInstrument(isKit ? kitOverlayProgram(program) : program)
    return (
      <div className="flex items-center gap-1 pr-1.5">
        <button
          type="button"
          aria-pressed={selected}
          onClick={() => {
            onPick(program, isKit)
            onClose()
          }}
          className={cx("flex min-h-11 min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left text-[15px] hover:bg-primary/5", selected && "font-semibold text-primary")}
        >
          <Check className={cx("h-4 w-4 shrink-0", !selected && "opacity-0")} aria-hidden="true" />
          <span className="min-w-0 break-words">
            {label}
            {live && <span className="ml-1 text-xs text-muted-foreground">♪{livePlay && !isKit && isLivePlay(program) ? ` ${t(LIVE_PLAY_WORD)}` : ""}</span>}
            {program >= 0 && <NotInstalled program={recordOf(program, isKit)} className="ml-1.5 text-muted-foreground" />}
          </span>
        </button>
        {extra}
        {onTry && program >= 0 && (
          <button
            type="button"
            onClick={() => onTry(program, isKit)}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
            title={t("Послухати інструмент")}
            aria-label={`${t("Послухати інструмент")}: ${label}`}
          >
            <Volume2 className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    )
  }

  return (
    <Dialog title={title} onClose={onClose}>
      {/* Висота стала: інакше з іншим типом вікно ставало нижчим і вкладки тікали з-під пальця. */}
      <div className="flex h-[70vh] flex-col gap-3 sm:h-[60vh]">
        {special.map((o) => (
          <div key={o.program} className="rounded-xl border border-border">
            {row(o.program, t(o.label), false)}
          </div>
        ))}
        {tabs.length > 1 && (
          <div role="tablist" aria-label={t("Тип інструмента")} className="flex shrink-0 flex-wrap gap-1.5">
            {tabs.map((c) => (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={c.id === tab}
                onClick={() => setTab(c.id)}
                className={cx(
                  "h-9 rounded-full border px-3 text-sm font-medium",
                  c.id === tab ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:border-primary/40",
                )}
              >
                {t(c.label)}
              </button>
            ))}
          </div>
        )}
        <div key={tab} role="tabpanel" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {tab === KITS
            ? DRUM_KITS.map((k) => <li key={k.program}>{row(k.program, t(k.label), true)}</li>)
            : menu
                .find((c) => c.id === tab)
                ?.families.map((f) => (
                  <li key={f.program}>
                    {row(
                      f.program,
                      t(f.label),
                      false,
                      f.variants.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setUnfolded(unfolded === f.program ? null : f.program)}
                          aria-expanded={unfolded === f.program}
                          title={t("Інші записи й звучання")}
                          className="flex h-9 shrink-0 items-center gap-1 rounded-lg border border-border px-2 text-xs text-muted-foreground hover:text-foreground"
                        >
                          {t("ще {a}", { a: f.variants.length })}
                          <ChevronDown className={cx("h-3.5 w-3.5 transition-transform", unfolded === f.program && "rotate-180")} aria-hidden="true" />
                        </button>
                      ),
                    )}
                    {unfolded === f.program && (
                      <ul className="border-t border-border bg-muted/40 pl-5">
                        {f.variants.map((v) => (
                          <li key={v.program}>{row(v.program, variantName(t(v.label)), false)}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
        </ul>
        </div>
      </div>
    </Dialog>
  )
}
