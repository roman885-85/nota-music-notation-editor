/**
 * Вікно «Доповнення»: що ще можна завантажити в програму — навіщо це і скільки займе. Показується
 * після встановлення, з меню «Файл → Доповнення…» і коли на сайті з'явилося нове. Нічого не
 * качається, поки людина сама не позначить і не натисне «Завантажити».
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { AlertCircle, CheckCircle2, Loader2, Music, RefreshCw, ScanLine, Trash2, WifiOff } from "lucide-react"
import { useLang, useT } from "@/components/i18n/lang-provider"
import { Dialog, cx, primaryButton, secondaryButton } from "@/components/nota/ui"
import { isPreviousSound } from "@/lib/nota/instruments"
import type { AddonView, NotaBridge } from "../shared/ipc"

function useMb() {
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

export function AddonsDialog({ bridge, onClose }: { bridge: NotaBridge; onClose: () => void }) {
  const t = useT()
  const mb = useMb()
  const [addons, setAddons] = useState<AddonView[] | null>(null)
  const [online, setOnline] = useState(true)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<Record<string, number>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [done, setDone] = useState<string | null>(null)

  const reload = useCallback(async () => {
    const r = await bridge.addons.list()
    setAddons(r.addons)
    setOnline(r.online)
    // Оновлення встановленого — позначені одразу; нове — лише якщо людина сама вибере.
    setChosen(new Set(r.addons.filter((a) => a.update && a.available).map((a) => a.id)))
    bridge.addons.seen(r.addons.map((a) => a.id))
  }, [bridge])

  useEffect(() => {
    void reload()
    return bridge.addons.onProgress((p) => setProgress((prev) => ({ ...prev, [p.id]: p.share })))
  }, [bridge, reload])

  // Набір із самих попередніх записів — окремо: живі інструменти вже в програмі, а це — лише на вибір.
  const [sounds, previous] = useMemo(() => {
    const all = addons?.filter((a) => a.kind === "sounds") ?? []
    const old = (a: AddonView) => !!a.programs?.length && a.programs.every(isPreviousSound)
    return [all.filter((a) => !old(a)), all.filter(old)]
  }, [addons])
  const recognition = useMemo(() => addons?.filter((a) => a.kind === "recognition") ?? [], [addons])
  const picked = addons?.filter((a) => chosen.has(a.id)) ?? []
  const total = picked.reduce((n, a) => n + a.download, 0)
  const disk = picked.reduce((n, a) => n + (a.installed ? Math.max(0, a.disk - a.installedDisk) : a.disk), 0)

  const toggle = (id: string) =>
    setChosen((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const install = async () => {
    setBusy(true)
    setErrors({})
    setDone(null)
    setProgress({})
    const results = await bridge.addons.install([...chosen])
    const bad = Object.fromEntries(results.filter((r) => r.error).map((r) => [r.id, r.error!]))
    setErrors(bad)
    setBusy(false)
    if (!Object.keys(bad).length) setDone(t("Готово: завантажено й встановлено."))
    await reload()
  }

  const remove = async (a: AddonView) => {
    setBusy(true)
    await bridge.addons.remove(a.id)
    setBusy(false)
    await reload()
  }

  const row = (a: AddonView) => {
    const can = a.available && (!a.installed || a.update)
    const share = progress[a.id]
    return (
      <li key={a.id} className={cx("rounded-xl border p-3", chosen.has(a.id) ? "border-primary/50 bg-primary/5" : "border-border bg-background")}>
        <div className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-primary)]"
            checked={chosen.has(a.id)}
            disabled={!can || busy}
            onChange={() => toggle(a.id)}
            aria-label={t(a.title)}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold">{t(a.title)}</span>
              {a.installed && !a.update && (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {t(a.builtin ? "у самій програмі" : "встановлено")}
                </span>
              )}
              {a.update && (
                <span className="inline-flex items-center gap-1 text-xs text-primary">
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("є оновлення")}
                </span>
              )}
            </div>
            {a.purpose && <p className="mt-0.5 text-sm text-muted-foreground">{t(a.purpose)}</p>}
            <p className="mt-1 text-xs text-muted-foreground">
              {a.installed
                ? a.update
                  ? t("Займає {a}; оновлення — завантажити {b}", { a: mb(a.installedDisk), b: mb(a.download) })
                  : t("Займає {a}", { a: mb(a.installedDisk) })
                : a.kind === "recognition"
                  ? t("Завантажити {a}; на диску — близько {b}", { a: mb(a.download), b: mb(a.disk) })
                  : t("Завантажити {a}; на диску — {b}", { a: mb(a.download), b: mb(a.disk) })}
            </p>
            {a.note && (!a.installed || a.update) && <p className="mt-0.5 text-xs text-muted-foreground">{t(a.note, a.noteVars)}</p>}
            {share !== undefined && busy && (
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.round(share * 100)}%` }} />
              </div>
            )}
            {errors[a.id] && (
              <p className="mt-1 flex items-center gap-1 text-xs text-destructive">
                <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                {errors[a.id]}
              </p>
            )}
          </div>
          {a.installed && !a.builtin && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void remove(a)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-destructive disabled:opacity-40"
              title={t("Видалити з комп'ютера")}
              aria-label={t("Видалити з комп'ютера")}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </li>
    )
  }

  return (
    <Dialog
      title={t("Доповнення")}
      onClose={() => {
        if (busy) bridge.addons.cancel()
        onClose()
      }}
      wide
      footer={
        <>
          <span className="mr-auto text-sm text-muted-foreground">
            {picked.length ? t("Вибрано: завантажити {a}, на диску — {b}", { a: mb(total), b: mb(disk) }) : t("Нічого не вибрано")}
          </span>
          {busy ? (
            <button type="button" className={secondaryButton} onClick={() => bridge.addons.cancel()}>
              {t("Скасувати")}
            </button>
          ) : (
            <button type="button" className={secondaryButton} onClick={onClose}>
              {t("Закрити")}
            </button>
          )}
          <button type="button" className={primaryButton} disabled={!picked.length || busy || !online} onClick={() => void install()}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {t("Завантажити вибране")}
          </button>
        </>
      }
    >
      <p className="mb-3 text-[15px] leading-relaxed text-foreground/90">
        {t("Nota вже працює: ноти можна набирати, слухати, друкувати й зберігати — записи справжніх інструментів у ній самій. Тут — що можна додати. Позначте потрібне: нічого не завантажиться без вашого вибору, а зайве можна будь-коли видалити.")}
      </p>
      {!online && (
        <p className="mb-3 flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
          <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t("Немає зв'язку із сайтом — завантажити зараз не вийде. Встановлене працює й без інтернету.")}
        </p>
      )}
      {done && (
        <p className="mb-3 flex items-center gap-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          {done}
        </p>
      )}
      {!addons ? (
        <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t("Питаємо сайт, що є…")}
        </p>
      ) : (
        <div className="space-y-5">
          {recognition.length > 0 && (
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-foreground/80">
                <ScanLine className="h-4 w-4 text-primary" aria-hidden="true" />
                {t("Розпізнавання PDF і фото")}
              </h3>
              <ul className="space-y-2">{recognition.map(row)}</ul>
            </section>
          )}
          {sounds.length > 0 && (
            <section>
              <h3 className="mb-1 flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-foreground/80">
                <Music className="h-4 w-4 text-primary" aria-hidden="true" />
                {t("Живі інструменти")}
              </h3>
              <p className="mb-2 text-sm text-muted-foreground">
                {t("Записи справжніх інструментів. Те, що вже в самій програмі, завантажувати не треба — воно грає й без інтернету.")}
              </p>
              <ul className="space-y-2">{sounds.map(row)}</ul>
            </section>
          )}
          {previous.length > 0 && (
            <section>
              <h3 className="mb-1 flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-foreground/80">
                <Music className="h-4 w-4 text-primary" aria-hidden="true" />
                {t("Попередні записи")}
              </h3>
              <p className="mb-2 text-sm text-muted-foreground">
                {t("Записи, які замінили новіші, — якщо хочете вибирати й їх у списку інструментів. Без них усе грає новими.")}
              </p>
              <ul className="space-y-2">{previous.map(row)}</ul>
            </section>
          )}
          {!recognition.length && !sounds.length && !previous.length && <p className="py-4 text-sm text-muted-foreground">{t("Поки що доповнень немає.")}</p>}
        </div>
      )}
    </Dialog>
  )
}
