"use client"

import { Loader2, ScanLine, X } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import { cancelScan, type ScanStatus } from "./recognize"

/** Картка ходу розпізнавання PDF чи скану (див. recognize.ts): що зараз, скільки лишилось, «Скасувати». */
export function ScanProgress({ scan }: { scan: ScanStatus }) {
  const t = useT()
  const minutes = Math.max(1, Math.round(scan.eta / 60))
  const text =
    scan.phase === "upload"
      ? t("Надсилаємо файл на розпізнавання…")
      : scan.phase === "queued" && scan.ahead > 0
        ? t("У черзі: попереду {a}. Зачекайте, будь ласка.", { a: scan.ahead })
        : t("Розпізнаємо ноти й слова…")
  const total = scan.elapsed + scan.eta
  const share = scan.phase === "upload" || !total ? 0.03 : Math.min(0.97, scan.elapsed / total)
  return (
    <div role="status" aria-live="polite" className="fixed inset-x-3 bottom-[calc(var(--nota-hint,0px)+1rem)] z-[70] mx-auto max-w-md rounded-2xl border border-border bg-card p-4 shadow-xl sm:bottom-[calc(var(--nota-hint,0px)+1.5rem)]">
      <div className="mb-2 flex items-start gap-3">
        <ScanLine className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-foreground">{scan.name}</p>
          <p className="text-sm text-muted-foreground">{text}</p>
        </div>
        <button type="button" onClick={cancelScan} className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("Скасувати розпізнавання")} title={t("Скасувати розпізнавання")}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className="h-full rounded-full bg-primary transition-[width] duration-1000" style={{ width: `${Math.round(share * 100)}%` }} />
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        {scan.phase === "upload"
          ? t("Сторінок: рахуємо…")
          : scan.sheet
            ? t("Сторінка {a} з {b} · лишилось близько {c} хв", { a: scan.sheet, b: scan.pages, c: minutes })
            : t("Сторінок: {a} · лишилось близько {b} хв", { a: scan.pages, b: minutes })}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">{t("Після розпізнавання перевірте ноти: програма може помилитися в нотах чи словах.")}</p>
    </div>
  )
}
