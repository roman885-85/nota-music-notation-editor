"use client"

import { Download, Loader2, ScanLine, X } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import { DownloadBar, useMb } from "./missing-sounds"
import { answerScan, cancelScan, type ScanStatus } from "./recognize"
import { primaryButton, secondaryButton } from "./ui"

/** Код розпізнавання з усіма нашими змінами, автори й ліцензії: цього вимагає AGPL-3.0, під якою воно вийшло. */
const SOURCE = "https://github.com/roman885-85/nota-music-notation-editor/tree/main/tools/omr"

/** Картка розпізнавання PDF чи скану (див. recognize.ts): згода на завантаження, що зараз, скільки лишилось, «Скасувати». */
export function ScanProgress({ scan }: { scan: ScanStatus }) {
  const t = useT()
  const mb = useMb()
  const ask = scan.phase === "ask"
  const loading = scan.phase === "load"
  const text = ask
    ? scan.old
      ? t("Є нове розпізнавання: воно точніше читає ноти й слова. Завантажте його один раз — або прочитайте цей файл попереднім.")
      : t("Щоб прочитати скан чи фото, один раз завантажте розпізнавання. Далі все робить цей пристрій: файл нікуди не надсилається.")
    : loading
      ? t("Завантажуємо розпізнавання — лише цього разу")
      : scan.here
        ? t("Читаємо ноти й слова на цьому пристрої…")
        : t("Розпізнаємо ноти й слова…")
  const total = scan.elapsed + scan.eta
  const share = loading ? (scan.loaded ?? 0) / (scan.size || 1) : (scan.share ?? (total ? scan.elapsed / total : 0))
  const sheet = scan.sheet ? t("Сторінка {a} з {b}", { a: scan.sheet, b: scan.pages }) : scan.pages > 1 ? t("Сторінок: {a}", { a: scan.pages }) : ""
  const left = !scan.eta ? "" : scan.eta < 50 ? t("лишилось менше хвилини") : t("лишилось близько {a} хв", { a: Math.max(1, Math.round(scan.eta / 60)) })
  return (
    <div
      role="group"
      aria-label={t("Розпізнавання нот")}
      className="fixed inset-x-3 bottom-[calc(var(--nota-hint,0px)+1rem)] z-[70] mx-auto max-w-md rounded-2xl border border-border bg-card p-4 shadow-xl sm:bottom-[calc(var(--nota-hint,0px)+1.5rem)] print:hidden"
    >
      <div className="flex items-start gap-3">
        <ScanLine className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1" role="status">
          <p className="truncate text-sm font-semibold text-foreground">{scan.name}</p>
          <p className="text-sm text-muted-foreground">{text}</p>
        </div>
        <button type="button" onClick={cancelScan} className="-mr-1.5 -mt-1.5 rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("Скасувати розпізнавання")} title={t("Скасувати розпізнавання")}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      {ask ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className={primaryButton} onClick={() => answerScan(true)}>
            <Download className="h-4 w-4" aria-hidden="true" />
            {t("Завантажити {a}", { a: mb(scan.size ?? 0) })}
          </button>
          <button type="button" className={secondaryButton} onClick={scan.old ? () => answerScan(false) : cancelScan}>
            {scan.old ? t("Прочитати попереднім") : t("Скасувати")}
          </button>
        </div>
      ) : (
        <>
          <DownloadBar share={Math.min(0.99, Math.max(0.01, share))} label={text} className="mt-3 h-2" />
          <p className="mt-2 flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            {loading ? t("{a} з {b}", { a: mb(scan.loaded ?? 0), b: mb(scan.size ?? 0) }) : [sheet, left].filter(Boolean).join(" · ") || t("Готуємося…")}
          </p>
          {!loading && <p className="mt-1 text-xs text-muted-foreground">{t("Після розпізнавання перевірте ноти: програма може помилитися в нотах чи словах.")}</p>}
        </>
      )}
      {(ask || loading || scan.here) && (
        <p className="mt-2 text-xs text-muted-foreground">
          <a href={SOURCE} target="_blank" rel="noopener" className="underline underline-offset-2 hover:text-foreground">
            {t("Читає відкрита програма homr (AGPL-3.0)")}
          </a>
        </p>
      )}
    </div>
  )
}
