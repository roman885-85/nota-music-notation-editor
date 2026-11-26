"use client"

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Check, ChevronLeft, ChevronRight } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import { cx } from "./ui"

/**
 * Контекстне меню нот (власник 25.11: «правою кнопкою на партитурі — меню з швидкими діями й редагуванням…»; «кожна
 * нота й знак у партитурі мають мати свої властивості, які редагуються в контекстному меню»). Пункт — назва, клавіша
 * (щоб знати й швидкий шлях), дія, галочка для ввімкненого; ряд — маленькі кнопки в один рядок (тривалості, динаміка);
 * розділ — сторінка далі («Динаміка ›», назад — «‹»); поле — текст (ремарка, темп) з Enter. Клавіатура: ↑ ↓ (Tab),
 * → — у розділ, ← — назад, Home/End, Enter, Escape. Те саме меню — у програмі й на сайті: малюється поверх сторінки
 * (портал у body), тож його не обрізає й не зсуває жодна область прокрутки чи масштаб нот.
 */
export type MenuEntry =
  | { kind?: "item"; label: string; icon?: ReactNode; keys?: string; run: () => void; disabled?: boolean; strong?: boolean; checked?: boolean }
  | { kind: "row"; label: string; buttons: { label: ReactNode; title: string; run: () => void; active?: boolean; disabled?: boolean }[] }
  | { kind: "sub"; label: string; icon?: ReactNode; value?: string; entries: MenuEntry[]; disabled?: boolean }
  | { kind: "input"; label: string; value: string; placeholder?: string; submit: (text: string) => void }
  | { kind: "sep" }

/** Після відкриття пальцем той самий дотик не натискає пункт, що опинився під пальцем. */
const GUARD_MS = 400

type Page = { title?: string; entries: MenuEntry[] }

export function ScoreMenu({ x, y, title, entries, onClose }: { x: number; y: number; title?: string; entries: MenuEntry[]; onClose: () => void }) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const openedAt = useRef(0)
  const [pos, setPos] = useState({ left: x, top: y })
  /** Шлях розділами: номери пунктів-розділів від кореня. Сторінки щоразу беруться зі свіжих пунктів. */
  const [trail, setTrail] = useState<number[]>([])
  const pages: Page[] = [{ title, entries }]
  for (const k of trail) {
    const e = pages[pages.length - 1].entries[k]
    if (!e || e.kind !== "sub") break
    pages.push({ title: e.label, entries: e.entries })
  }
  const page = pages[pages.length - 1]
  const depth = pages.length - 1
  const back = () => setTrail((tr) => tr.slice(0, Math.max(0, pages.length - 2)))
  // Перший пункт — у фокусі; коли сторінка починається рядом кнопок (динаміка, тривалість), — вибрана в ньому кнопка:
  // інакше підсвічених було б дві (фокус і вибір).
  const focusFirst = () => {
    const first = ref.current?.querySelector<HTMLElement>("[data-menu-item]:not(:disabled)")
    const on = first?.closest("[role=group]")?.querySelector<HTMLElement>("[aria-pressed='true']:not(:disabled)")
    ;(on ?? first)?.focus({ preventScroll: true })
  }

  // Нове місце — з кореня; меню не виходить за край вікна.
  useLayoutEffect(() => {
    openedAt.current = performance.now()
    setTrail([])
  }, [x, y])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    // Праворуч від курсора (щоб не закрити те, на чому натиснули), не вміщається — ліворуч від нього.
    const left = x + 2 + r.width <= window.innerWidth - 8 ? x + 2 : Math.max(8, Math.min(x - 2 - r.width, window.innerWidth - r.width - 8))
    const top = y + r.height > window.innerHeight - 8 ? Math.max(8, Math.min(y, window.innerHeight - 8) - r.height) : y
    setPos({ left, top })
    focusFirst()
    el.scrollTop = 0
  }, [x, y, depth, trail.join(",")])
  // Закрити: Escape (у розділі — назад), натиск поза меню, прокрутка нот чи сторінки, зміна розміру вікна.
  useEffect(() => {
    const inside = (e: Event) => !!ref.current && ref.current.contains(e.target as Node)
    const away = (e: Event) => {
      if (!inside(e)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      // Поки меню відкрите, клавіші — лише йому: інакше, скажімо, «c» поставила б ноту до.
      e.stopPropagation()
      const typing = e.target instanceof HTMLInputElement
      if (e.key === "Escape") {
        e.preventDefault()
        if (depthRef.current > 0) backRef.current()
        else onClose()
        return
      }
      if (typing && e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Tab") return
      if (e.key === "ArrowLeft" && depthRef.current > 0) {
        e.preventDefault()
        backRef.current()
        return
      }
      if (e.key === "ArrowRight") {
        const el = document.activeElement as HTMLElement | null
        if (el?.dataset.sub !== undefined && inside({ target: el } as unknown as Event)) {
          e.preventDefault()
          el.click()
        }
        return
      }
      const step = e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey) ? 1 : e.key === "ArrowUp" || e.key === "Tab" ? -1 : 0
      if (!step && e.key !== "Home" && e.key !== "End") return
      e.preventDefault()
      const items = [...(ref.current?.querySelectorAll<HTMLElement>("[data-menu-item]:not(:disabled)") ?? [])]
      if (!items.length) return
      const at = items.indexOf(document.activeElement as HTMLElement)
      const next =
        e.key === "Home" ? items[0] : e.key === "End" ? items[items.length - 1] : at < 0 ? items[step > 0 ? 0 : items.length - 1] : items[(at + step + items.length) % items.length]
      next.focus({ preventScroll: true })
      next.scrollIntoView({ block: "nearest" })
    }
    const scrolled = (e: Event) => {
      if (inside(e)) return
      // Меню стоїть там, де натиснули, — закривається, коли зсуваються самі ноти (вікно чи те, в чому ноти). Панель
      // «Властивості» прокручується окремо й сама підсовується, коли нове виділення міняє її висоту: через це меню
      // закривалося одразу після відкриття, якщо панель була прокручена вниз (знайдено 25.11 під час запису уроків).
      const target = e.target
      if (target instanceof Element && !target.contains(document.querySelector(".nota-score"))) return
      onClose()
    }
    const close = () => onClose()
    window.addEventListener("pointerdown", away, true)
    window.addEventListener("keydown", key, true)
    window.addEventListener("resize", close)
    window.addEventListener("scroll", scrolled, true)
    window.addEventListener("blur", close)
    return () => {
      window.removeEventListener("pointerdown", away, true)
      window.removeEventListener("keydown", key, true)
      window.removeEventListener("resize", close)
      window.removeEventListener("scroll", scrolled, true)
      window.removeEventListener("blur", close)
    }
  }, [onClose])
  const depthRef = useRef(depth)
  depthRef.current = depth
  const backRef = useRef(back)
  backRef.current = back
  const guarded = () => performance.now() - openedAt.current < GUARD_MS
  const act = (run: () => void) => {
    if (guarded()) return
    onClose()
    run()
  }
  const open = (k: number) => {
    if (guarded()) return
    setTrail([...trail.slice(0, depth), k])
  }
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={page.title ?? t("Дії з нотами")}
      data-score-menu=""
      className="fixed z-[200] max-h-[85vh] w-[min(22rem,calc(100vw-1rem))] overflow-y-auto overscroll-contain rounded-xl border border-border bg-card p-1 text-sm text-foreground shadow-2xl"
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {depth > 0 ? (
        <button
          type="button"
          data-menu-item=""
          data-menu-back=""
          onClick={() => !guarded() && back()}
          className="flex w-full items-center gap-1 rounded-lg px-2 pb-1 pt-1.5 text-left text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground hover:bg-primary/10 focus:bg-primary/10 focus:outline-none"
          aria-label={t("Назад")}
        >
          <ChevronLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{page.title}</span>
        </button>
      ) : (
        page.title && <p className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{page.title}</p>
      )}
      {page.entries.map((e, i) => {
        if (e.kind === "sep") return <div key={i} role="separator" className="my-1 h-px bg-border" />
        if (e.kind === "row")
          return (
            <div key={i} role="group" aria-label={e.label} className="flex flex-wrap items-center gap-1 px-3 py-1">
              <span className="mr-1 text-muted-foreground">{e.label}</span>
              {e.buttons.map((b) => (
                <button
                  key={b.title}
                  type="button"
                  role="menuitem"
                  data-menu-item=""
                  title={b.title}
                  aria-label={b.title}
                  aria-pressed={!!b.active}
                  disabled={b.disabled}
                  onClick={() => act(b.run)}
                  className={cx(
                    "inline-flex h-8 min-w-8 items-center justify-center rounded-md border px-1.5 leading-none hover:border-primary/60 hover:bg-primary/10 focus:border-primary focus:bg-primary/10 focus:outline-none disabled:opacity-40 disabled:hover:bg-transparent",
                    b.active ? "border-primary bg-primary/10 text-primary" : "border-border",
                  )}
                >
                  {b.label}
                </button>
              ))}
            </div>
          )
        if (e.kind === "input") return <MenuInput key={`${i}:${e.value}`} entry={e} onDone={(run) => act(run)} />
        if (e.kind === "sub")
          return (
            <button
              key={i}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              data-menu-item=""
              data-sub=""
              disabled={e.disabled}
              onClick={() => open(i)}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-1 text-left hover:bg-primary/10 focus:bg-primary/10 focus:outline-none disabled:opacity-40"
            >
              {e.icon && <span className="inline-flex w-4 shrink-0 justify-center text-muted-foreground">{e.icon}</span>}
              <span className="min-w-0 flex-1">{e.label}</span>
              {e.value && <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{e.value}</span>}
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          )
        return (
          <button
            key={i}
            type="button"
            role={e.checked === undefined ? "menuitem" : "menuitemcheckbox"}
            aria-checked={e.checked === undefined ? undefined : e.checked}
            data-menu-item=""
            disabled={e.disabled}
            onClick={() => act(e.run)}
            className={cx(
              "flex w-full items-center gap-2 rounded-lg px-3 py-1 text-left hover:bg-primary/10 focus:bg-primary/10 focus:outline-none disabled:opacity-40 disabled:hover:bg-transparent",
              e.strong && "font-semibold text-primary",
            )}
          >
            {e.checked !== undefined && <span className="inline-flex w-4 shrink-0 justify-center text-primary">{e.checked && <Check className="h-4 w-4" aria-hidden="true" />}</span>}
            {e.icon && e.checked === undefined && <span className="inline-flex w-4 shrink-0 justify-center text-muted-foreground">{e.icon}</span>}
            <span className="min-w-0 flex-1">{e.label}</span>
            {e.icon && e.checked !== undefined && <span className="inline-flex shrink-0 items-center text-muted-foreground">{e.icon}</span>}
            {e.keys && <kbd className="shrink-0 font-sans text-xs text-muted-foreground">{e.keys}</kbd>}
          </button>
        )
      })}
    </div>,
    document.body,
  )
}

/** Поле в меню: Enter (чи ✓) — застосувати й закрити меню; порожнє — прибрати. */
function MenuInput({ entry, onDone }: { entry: Extract<MenuEntry, { kind: "input" }>; onDone: (run: () => void) => void }) {
  const t = useT()
  const [text, setText] = useState(entry.value)
  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    onDone(() => entry.submit(text))
  }
  return (
    <form onSubmit={submit} className="px-3 py-1">
      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">{entry.label}</span>
        <span className="flex items-center gap-1">
          <input
            data-menu-item=""
            value={text}
            onChange={(ev) => setText(ev.target.value)}
            placeholder={entry.placeholder}
            className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm focus:border-primary focus:outline-none"
          />
          <button type="submit" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border hover:border-primary/60 hover:bg-primary/10" aria-label={t("Застосувати")} title={t("Застосувати")}>
            <Check className="h-4 w-4" aria-hidden="true" />
          </button>
        </span>
      </label>
    </form>
  )
}
