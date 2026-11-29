"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { X } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * Дрібні будівельні блоки редактора: кнопка-значок із підказкою, група
 * кнопок, спадне меню, вікно поверх сторінки. Один вигляд і в програмі на
 * комп'ютері, і на сайті.
 */

/** Класи через tailwind-merge: пізніший клас перемагає (px-0 після px-4 справді прибирає відступ). */
export function cx(...list: (string | false | null | undefined)[]): string {
  return cn(...list)
}

export const toolBase =
  "nota-tool inline-flex h-10 min-w-10 shrink-0 select-none items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[15px] font-medium transition-[background-color,border-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:pointer-events-none disabled:opacity-35"
export const toolIdle = "border-border bg-background text-foreground hover:border-primary/40 hover:bg-primary/5"
export const toolActive = "border-primary bg-primary text-primary-foreground shadow-sm"

/** Кнопка панелі: значок або коротке слово; підказка — title, а для читачів екрана — aria-label. */
export function Tool({
  label,
  hint,
  active,
  disabled,
  onClick,
  children,
  className,
  badge,
}: {
  label: string
  /** Клавіша чи пояснення — у спливній підказці. */
  hint?: string
  active?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
  className?: string
  /** Маленька позначка в куті (номер клавіші). */
  badge?: string
}) {
  return (
    <button
      type="button"
      className={cx(toolBase, active ? toolActive : toolIdle, "relative", className)}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      title={hint ? `${label} — ${hint}` : label}
    >
      {children}
      {badge && (
        <span
          className={cx(
            "pointer-events-none absolute right-0.5 top-0 text-[9px] font-semibold leading-none",
            active ? "text-primary-foreground/70" : "text-muted-foreground/70",
          )}
          aria-hidden="true"
        >
          {badge}
        </span>
      )}
    </button>
  )
}

/** Група кнопок із підписом (на телефоні — одним рядком із прокруткою). */
export function ToolGroup({ label, children, className }: { label?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx("flex min-w-0 flex-col gap-1", className)} role="group" aria-label={label}>
      {label && <span className="px-0.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{label}</span>}
      <div className="flex items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{children}</div>
    </div>
  )
}

/** Риска між групами панелі. Вужче за lg групи стоять кожна в рядку (max-lg:w-full) — там риска стояла б сама в
 * порожньому рядку (планшет, знайдено 29.11), тож її видно лише на широкому екрані. */
export function Divider() {
  return <span className="mx-1 hidden h-8 w-px shrink-0 self-end bg-border lg:block" aria-hidden="true" />
}

export type MenuItem =
  | { kind?: "item"; label: string; hint?: string; icon?: ReactNode; onSelect: () => void; disabled?: boolean }
  | { kind: "separator" }
  | { kind: "heading"; label: string }

/** Спадне меню («Файл»): закривається натиском поза ним і Escape. */
export function Menu({ trigger, items, align = "left" }: { trigger: (open: boolean, toggle: () => void) => ReactNode; items: MenuItem[]; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    // pointerdown, не mousedown: палець, що гортає сторінку, «кліку» не дає — меню лишалося б відкритим.
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false)
    document.addEventListener("pointerdown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("pointerdown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [open])
  return (
    <div ref={box} className="relative">
      {trigger(open, () => setOpen((o) => !o))}
      {open && (
        <div
          role="menu"
          className={cx(
            "absolute top-full z-50 mt-1.5 min-w-64 overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl",
            align === "right" ? "right-0" : "left-0",
          )}
        >
          {items.map((it, i) => {
            if (it.kind === "separator") return <div key={i} className="my-1 h-px bg-border" role="separator" />
            if (it.kind === "heading")
              return (
                <div key={i} className="px-2.5 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  {it.label}
                </div>
              )
            return (
              <button
                key={i}
                type="button"
                role="menuitem"
                disabled={it.disabled}
                onClick={() => {
                  setOpen(false)
                  it.onSelect()
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-foreground hover:bg-primary/8 hover:text-primary disabled:opacity-40"
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground" aria-hidden="true">
                  {it.icon}
                </span>
                <span className="flex-1">{it.label}</span>
                {it.hint && <span className="text-xs text-muted-foreground">{it.hint}</span>}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** Вікно поверх сторінки. */
export function Dialog({ title, onClose, children, footer, wide, huge }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; huge?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose()
    document.addEventListener("keydown", onKey)
    box.current?.querySelector<HTMLElement>("input, textarea, select, button")?.focus()
    return () => document.removeEventListener("keydown", onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx(
          "flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-2xl sm:rounded-2xl",
          huge ? "sm:max-w-5xl" : wide ? "sm:max-w-3xl" : "sm:max-w-lg",
        )}
      >
        <div className="flex items-center gap-3 border-b border-border px-5 py-3.5">
          <h2 className="flex-1 font-heading text-xl font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="×">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-background/60 px-5 py-3">{footer}</div>}
      </div>
    </div>
  )
}

/** Картка розділу панелі властивостей. */
export function Section({ icon, title, aside, children }: { icon?: ReactNode; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    // div, не section: скрипт появи блоків на сайті чіпляється до кожного <section> і ламає гідратацію.
    <div role="group" aria-label={title} className="rounded-xl border border-border bg-card p-3.5 shadow-[0_1px_0_rgba(0,0,0,0.02)]">
      <div className="mb-2.5 flex items-center gap-2">
        {icon && <span className="text-primary" aria-hidden="true">{icon}</span>}
        <h3 className="flex-1 text-[13px] font-semibold uppercase tracking-[0.08em] text-foreground/80">{title}</h3>
        {aside}
      </div>
      {children}
    </div>
  )
}

export const inputBase =
  "h-10 w-full rounded-lg border border-border bg-background px-3 text-[15px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/20"

export const primaryButton =
  "inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90 disabled:opacity-50"

export const secondaryButton =
  "inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-border bg-background px-4 text-sm font-medium text-foreground hover:border-primary/40 disabled:opacity-50"
