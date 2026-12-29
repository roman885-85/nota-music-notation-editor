"use client"

/**
 * «Щоб зіграти, завантажте інструменти» (лише програма на комп'ютері: звуків у ній самій немає, вони — в бібліотеці,
 * lib/nota/sound-library.ts). З'являється, коли людина хоче щось почути, а записів ще немає, — поверх усього: і над
 * нотами, і над вікном вибору інструмента. Завантажилось — одразу грає те, про що просили. Коли людина лише набирає
 * ноти (quiet), — невелика підказка внизу: угорі вона закрила б кнопки, якими саме працюють.
 *
 * На сайті бібліотеки немає — тут порожньо.
 */

import { useCallback, useState, useSyncExternalStore } from "react"
import { AlertCircle, Download, Loader2, X } from "lucide-react"
import { useLang, useT } from "@/components/i18n/lang-provider"
import { downloadSize, dropSoundRequest, onSoundLibrary, soundInstalled, soundLibrary, soundRequest, spareSounds } from "@/lib/nota/sound-library"
import { cx, primaryButton, secondaryButton } from "./ui"

const nothing = () => null

/** Розмір файлів мовою програми: «8,8 МБ». */
export function useMb() {
  const lang = useLang()
  const t = useT()
  return useCallback(
    (bytes: number) => {
      const mb = bytes / 1024 / 1024
      const n = new Intl.NumberFormat(lang === "uk" ? "uk-UA" : lang === "ru" ? "ru-RU" : "en-US", { maximumFractionDigits: mb < 10 ? 1 : 0 }).format(mb)
      return `${n} ${t("МБ")}`
    },
    [lang, t],
  )
}

/** Смужка завантаження; share — частка, 0…1. */
export function DownloadBar({ share, label, className }: { share: number; label: string; className?: string }) {
  return (
    <progress
      value={share}
      aria-label={label}
      className={cx(
        "block h-1.5 w-full appearance-none overflow-hidden rounded-full border-0 bg-muted text-primary",
        "[&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary [&::-webkit-progress-value]:transition-[inline-size]",
        className,
      )}
    />
  )
}

/** Позначка у списках: записів цього інструмента на комп'ютері ще немає. */
export function NotInstalled({ program, className }: { program: number; className?: string }) {
  const t = useT()
  // Бібліотека змінилась — список перемальовує той, хто його тримає (useSoundItems).
  if (soundInstalled(program) !== false) return null
  return (
    <span className={cx("inline-flex items-center align-middle", className)} title={t("Ще не завантажено: виберіть — і Nota запропонує завантажити")}>
      <Download className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="sr-only">{t("ще не завантажено")}</span>
    </span>
  )
}

/** Підказка внизу: решта повідомлень (вони теж унизу) стають над нею — висота в --nota-hint. */
function above(box: HTMLDivElement | null) {
  if (!box) return
  const root = document.documentElement
  const watch = new ResizeObserver(() => root.style.setProperty("--nota-hint", `${box.offsetHeight + 12}px`))
  watch.observe(box)
  return () => {
    watch.disconnect()
    root.style.removeProperty("--nota-hint")
  }
}

export function MissingSounds() {
  const t = useT()
  const lang = useLang()
  const mb = useMb()
  const request = useSyncExternalStore(onSoundLibrary, soundRequest, nothing)
  const library = useSyncExternalStore(onSoundLibrary, soundLibrary, nothing)
  const [failed, setFailed] = useState<{ of: readonly string[]; text: string } | null>(null)
  if (!request || !library) return null
  const items = library.items.filter((i) => request.items.includes(i.id))
  const size = downloadSize(items.filter((i) => !i.installed))
  const loading = library.progress
  const error = failed && failed.of === request.items ? failed.text : null
  const quiet = !!request.quiet

  const download = async () => {
    setFailed(null)
    const text = await library.install(request.items)
    // Поки завантажувалось, попросили інше (чи закрили) — грати це вже не треба.
    if (soundRequest() !== request) return
    if (text) return setFailed({ of: request.items, text })
    dropSoundRequest()
    request.go()
  }

  return (
    <div
      ref={quiet ? above : undefined}
      role="group"
      aria-label={t("Потрібні записи інструментів")}
      className={cx(
        "nota-missing fixed left-1/2 z-[80] w-[min(30rem,calc(100vw-1.5rem))] -translate-x-1/2 rounded-2xl border border-primary/40 bg-card p-4 shadow-2xl print:hidden",
        quiet ? "bottom-[calc(var(--mobile-nav-h,0px)+1rem)]" : "top-[calc(var(--nota-under,4rem)+0.5rem)]",
      )}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1" role="status">
          <p className="font-semibold">{loading ? t("Завантажуємо інструменти… {a}%", { a: Math.round(loading.all * 100) }) : quiet ? t("Нот поки не чути: інструменти ще не завантажено") : t("Щоб це зіграти, завантажте інструменти")}</p>
          {!loading && !quiet && <p className="mt-0.5 text-sm text-muted-foreground">{t("Записи інструментів завантажуються один раз, далі грають і без інтернету.")}</p>}
        </div>
        <button type="button" onClick={dropSoundRequest} className="-mr-1.5 -mt-1.5 rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("Закрити")} title={t("Закрити")}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      {quiet ? (
        <div className="h-3" />
      ) : (
        <ul className="my-3 max-h-44 divide-y divide-border overflow-y-auto rounded-xl border border-border text-sm">
          {items.map((i) => (
            <li key={i.id} className="flex items-baseline justify-between gap-3 px-3 py-1.5">
              <span className="min-w-0">{i.title[lang] || i.title.uk}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {loading?.items[i.id] !== undefined ? `${Math.round(loading.items[i.id] * 100)}%` : i.installed ? t("встановлено") : mb(i.size)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="mb-3 flex items-start gap-1.5 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {t("Не вдалося завантажити: {a}", { a: error })}
        </p>
      )}
      {loading && <DownloadBar share={loading.all} label={t("Завантаження інструментів")} className="mb-3 h-2" />}
      <div className="flex flex-wrap items-center gap-2">
        {loading ? (
          <button type="button" className={secondaryButton} onClick={library.cancel}>
            {t("Скасувати")}
          </button>
        ) : (
          <button type="button" className={primaryButton} onClick={() => void download()}>
            <Download className="h-4 w-4" aria-hidden="true" />
            {t("Завантажити {a}", { a: mb(size) })}
          </button>
        )}
        {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />}
        {/* Без основного набору запасних звуків теж немає. */}
        {!loading && !quiet && !items.some((i) => i.base) && (
          <button type="button" className={secondaryButton} onClick={spareSounds} title={t("Ці партії зіграє простий синтезатор основного набору — не запис справжнього інструмента")}>
            {t("Грати запасними звуками")}
          </button>
        )}
        <button type="button" className="ml-auto text-sm text-primary underline-offset-4 hover:underline" onClick={library.open}>
          {t("Усі інструменти…")}
        </button>
      </div>
    </div>
  )
}
