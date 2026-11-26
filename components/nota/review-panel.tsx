"use client"

import { useEffect, useState } from "react"
import { Check, ChevronLeft, ChevronRight, ListChecks } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import type { ReviewItem } from "@/lib/nota/omr-agree"

/**
 * Такти «перевірити» з журналу твору — над нотами, на виду (план п. 6, docs/nota/ЗАУВАЖЕННЯ.md): звірка трьох
 * джерел лишає точний перелік нотоносців-тактів, не підтверджених двома джерелами. Клік — перехід до такту;
 * «перевірено» запам'ятовується в цьому браузері (storeKey), щоб не починати щоразу спочатку.
 */
export function ReviewPanel({ items, storeKey, current, onJump }: { items: ReviewItem[]; storeKey?: string; current: { m: number; staff: number } | null; onJump: (item: ReviewItem) => void }) {
  const t = useT()
  const [done, setDone] = useState<Set<string>>(new Set())
  useEffect(() => {
    try {
      const raw = storeKey ? window.localStorage.getItem(storeKey) : null
      if (raw) setDone(new Set(JSON.parse(raw) as string[]))
    } catch {
      /* без сховища — позначки лише до перезавантаження */
    }
  }, [storeKey])
  if (!items.length) return null
  const save = (next: Set<string>) => {
    setDone(next)
    try {
      if (storeKey) window.localStorage.setItem(storeKey, JSON.stringify([...next]))
    } catch {
      /* див. вище */
    }
  }
  const at = items.findIndex((x) => current && x.m === current.m && x.staff === current.staff)
  // «♪» — під питанням лише ритм; «+♪» — і висоти, і ритм.
  const name = (x: ReviewItem) => `${x.m + 1} ${x.staff === 0 ? t("верх") : x.staff === 1 ? t("низ") : `${t("нотоносець")} ${x.staff + 1}`}${x.what === "rhythm" ? " ♪" : x.what === "both" ? " +♪" : ""}`
  const hint = (x: ReviewItem) => (x.what === "rhythm" ? t("ритм не підтверджено двома джерелами") : x.what === "both" ? t("висоти й ритм не підтверджено двома джерелами") : t("висоти не підтверджено двома джерелами"))
  // Наступний/попередній — серед ще не перевірених (коли всі перевірено — по всіх).
  const step = (dir: 1 | -1) => {
    const list = items.filter((x) => !done.has(x.label))
    const pool = list.length ? list : items
    const from = at >= 0 ? pool.indexOf(items[at]) : -1
    const next = pool[(from + dir + (from < 0 && dir < 0 ? 1 : 0) + pool.length) % pool.length]
    onJump(next)
  }
  const toggle = (x: ReviewItem) => {
    const next = new Set(done)
    if (next.has(x.label)) next.delete(x.label)
    else next.add(x.label)
    save(next)
  }
  const left = items.filter((x) => !done.has(x.label)).length
  return (
    <section className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-2.5" aria-label={t("Перевірити такти")}>
      <div className="mb-1.5 flex flex-wrap items-center gap-2 text-sm">
        <ListChecks className="h-4 w-4" aria-hidden="true" />
        <span className="font-semibold">{t("Перевірити такти")}</span>
        <span className="text-xs text-muted-foreground">{t("лишилось {a} з {b} — не підтверджено двома джерелами", { a: left, b: items.length })} · {t("♪ — лише ритм")}</span>
        <span className="ml-auto flex items-center gap-1">
          <button type="button" onClick={() => step(-1)} className="rounded-md border border-border px-2 py-1 hover:bg-muted" aria-label={t("Попередній такт на перевірку")} title={t("Попередній такт на перевірку")}>
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => step(1)} className="rounded-md border border-border px-2 py-1 hover:bg-muted" aria-label={t("Наступний такт на перевірку")} title={t("Наступний такт на перевірку")}>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
          {at >= 0 && (
            <button type="button" onClick={() => toggle(items[at])} className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              {done.has(items[at].label) ? t("Зняти позначку") : t("Перевірено")}
            </button>
          )}
        </span>
      </div>
      <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
        {items.map((x, i) => (
          <button
            key={x.label}
            type="button"
            onClick={() => onJump(x)}
            aria-pressed={i === at}
            title={hint(x)}
            className={`rounded-md border px-1.5 py-0.5 text-xs ${i === at ? "border-primary bg-primary text-primary-foreground" : done.has(x.label) ? "border-border text-muted-foreground line-through" : "border-border hover:bg-muted"}`}
          >
            {name(x)}
          </button>
        ))}
      </div>
    </section>
  )
}
