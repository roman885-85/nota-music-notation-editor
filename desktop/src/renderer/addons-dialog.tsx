/**
 * Вікно «Доповнення»: інструменти (записи справжніх — у самій програмі їх немає) і розпізнавання PDF без інтернету —
 * навіщо це і скільки займе. Показується після першого запуску, з меню «Файл → Доповнення…», з програвача і коли
 * з'явилося нове. Нічого не качається, поки людина сама не позначить і не натисне «Завантажити».
 *
 * Перелік інструментів приходить з каталогу бібліотеки (src/main/addons.ts), а не з коду: новий запис з'являється тут без
 * нової версії програми.
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { AlertCircle, CheckCircle2, Loader2, Music, RefreshCw, ScanLine, Sparkles, Trash2, WifiOff } from "lucide-react"
import { useLang, useT } from "@/components/i18n/lang-provider"
import { DownloadBar, useMb } from "@/components/nota/missing-sounds"
import { Dialog, cx, primaryButton, secondaryButton } from "@/components/nota/ui"
import { LIVE_PLAY_WORD } from "@/lib/nota/instruments"
import { downloadSize, neededSounds, type LibraryText } from "@/lib/nota/sound-library"
import type { AddonsList, AddonView, NotaBridge } from "../shared/ipc"

const chip = "h-9 rounded-full border border-border bg-background px-3 text-sm font-medium transition-colors hover:border-primary/40 disabled:opacity-50"
const small = "inline-flex items-center gap-1 text-xs"
const heading = "flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-foreground/80"

/** Можна позначити: є що завантажити. */
const wants = (a: AddonView) => a.available && (!a.installed || a.update)

export function AddonsDialog({ bridge, onClose }: { bridge: NotaBridge; onClose: () => void }) {
  const t = useT()
  const lang = useLang()
  const mb = useMb()
  const [list, setList] = useState<AddonsList | null>(null)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ all: number; items: Record<string, number> }>({ all: 0, items: {} })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [done, setDone] = useState<string | null>(null)
  /** Каталог має тексти всіма мовами; решту (порожня мова) перекладає словник програми. */
  const say = useCallback((text: LibraryText) => text[lang] || t(text.uk), [lang, t])
  const day = useCallback(
    (iso: string) => new Intl.DateTimeFormat(lang === "uk" ? "uk-UA" : lang === "ru" ? "ru-RU" : "en-GB", { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`)),
    [lang],
  )

  const reload = useCallback(
    async (first = false) => {
      const next = await bridge.addons.list()
      setList(next)
      // Перше відкриття: оновлення встановленого й основний набір (без нього не грає нічого) — позначені одразу;
      // решту людина вибирає сама. Далі — те, що вона позначила й ще не завантажилось.
      setChosen((prev) => new Set(next.addons.filter((a) => wants(a) && (first ? a.update || a.base : prev.has(a.id))).map((a) => a.id)))
      bridge.addons.seen(next.addons.map((a) => a.id))
    },
    [bridge],
  )

  useEffect(() => {
    void reload(true)
    return bridge.addons.onProgress((p) => setProgress((prev) => ({ all: p.all, items: { ...prev.items, [p.id]: p.share } })))
  }, [bridge, reload])

  const addons = useMemo(() => list?.addons ?? [], [list])
  const online = list?.online ?? true
  const recognition = addons.filter((a) => a.kind === "recognition")
  const sounds = addons.filter((a) => a.kind === "sounds")
  const base = sounds.find((a) => a.base)
  /** Групи каталогу за порядком; завантажене попередніми версіями програми — останнім. */
  const groups = useMemo(() => {
    const known = [...(list?.groups ?? []), { id: "old", title: { uk: "Завантажене попередніми версіями Nota", ru: "", en: "" } }]
    return known.map((g) => ({ ...g, items: addons.filter((a) => a.kind === "sounds" && a.group === g.id) })).filter((g) => g.items.length)
  }, [list, addons])

  // Без основного набору не грає жоден інструмент — він додається до першого ж вибору сам.
  const withBase = !!base && !base.installed && [...chosen].some((id) => id.startsWith("sounds:"))
  const picked = addons.filter((a) => chosen.has(a.id) || (withBase && a === base))
  const total = downloadSize(picked)
  /** Записи займають стільки, скільки завантажується; розпізнавання ще й розпаковується. */
  const disk = total + recognition.filter((a) => picked.includes(a)).reduce((n, a) => n + Math.max(0, a.disk - a.installedDisk - downloadSize([a])), 0)
  /** Нинішні інструменти, яких ще немає чи які застаріли (попередні записи — лише поштучно, на вибір). */
  const all = sounds.filter((a) => wants(a) && !a.previous)
  const needed = useMemo(() => {
    const programs = new Set(neededSounds())
    return addons.filter((a) => a.kind === "sounds" && wants(a) && a.programs?.some((p) => programs.has(p)))
  }, [addons])
  const sum = (items: readonly AddonView[]) => mb(downloadSize(items))

  const pick = (items: readonly AddonView[], on: boolean) =>
    setChosen((prev) => {
      const next = new Set(prev)
      for (const a of items) if (on) next.add(a.id)
      else next.delete(a.id)
      return next
    })

  const install = async () => {
    setBusy(true)
    setErrors({})
    setDone(null)
    setProgress({ all: 0, items: {} })
    const results = await bridge.addons.install(picked.map((a) => a.id)).catch((err) => picked.map((a) => ({ id: a.id, error: (err as Error).message })))
    const bad = Object.fromEntries(results.filter((r) => r.error).map((r) => [r.id, r.error!]))
    setErrors(bad)
    setBusy(false)
    if (!Object.keys(bad).length) setDone(t("Готово: завантажено й встановлено."))
    await reload()
  }

  const remove = async (a: AddonView) => {
    setBusy(true)
    setDone(null)
    await bridge.addons.remove(a.id)
    setBusy(false)
    await reload()
  }

  const row = (a: AddonView) => {
    const can = wants(a)
    const share = progress.items[a.id]
    const on = chosen.has(a.id) || (withBase && a === base)
    const title = say(a.title)
    const download = downloadSize([a])
    return (
      <li key={a.id} data-addon={a.id} className={cx("relative rounded-xl border", on ? "border-primary/50 bg-primary/5" : "border-border bg-background")}>
        {/* Позначити можна натиском будь-де на картці. */}
        <label className={cx("flex h-full items-start gap-3 p-3", a.installed && "pr-11", can && !busy && "cursor-pointer")}>
          {can ? (
            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={on} disabled={busy || (withBase && a === base)} onChange={() => pick([a], !chosen.has(a.id))} aria-label={title} />
          ) : (
            <CheckCircle2 className={cx("mt-1 h-4 w-4 shrink-0", a.installed ? "text-emerald-600 dark:text-emerald-400" : "opacity-0")} aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-semibold">{title}</span>
              {a.live && <span className="text-xs text-muted-foreground">♪ {t(LIVE_PLAY_WORD)}</span>}
              {a.installed && !a.update && <span className="text-xs text-emerald-700 dark:text-emerald-400">{t("встановлено")}</span>}
              {a.update && (
                <span className={cx(small, "text-primary")}>
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("є оновлення")}
                </span>
              )}
              {a.fresh && (
                <span className={cx(small, "text-primary")}>
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("нове")}
                </span>
              )}
            </span>
            {a.purpose.uk && <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{say(a.purpose)}</span>}
            <span className="mt-1 block text-xs text-muted-foreground">
              {a.installed && !a.update
                ? t("Займає {a}", { a: mb(a.installedDisk) })
                : a.installed
                  ? t("Займає {a}; оновлення — завантажити {b}", { a: mb(a.installedDisk), b: mb(download) })
                  : a.kind === "recognition"
                    ? t("Завантажити {a}; на диску — близько {b}", { a: mb(download), b: mb(a.disk) })
                    : download < a.disk
                      ? t("Завантажити {a} (решта вже на комп'ютері)", { a: mb(download) })
                      : t("Завантажити {a}", { a: mb(download) })}
              {a.date && ` · ${t("запис від {a}", { a: day(a.date) })}`}
              {a.credit && <span className="mt-0.5 block opacity-80">{a.credit}</span>}
            </span>
            {share !== undefined && busy && <DownloadBar share={share} label={title} className="mt-2" />}
            {errors[a.id] && (
              <span role="alert" className={cx(small, "mt-1 text-destructive")}>
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {errors[a.id]}
              </span>
            )}
          </span>
        </label>
        {a.installed && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void remove(a)}
            className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-destructive disabled:opacity-40"
            title={t("Видалити з комп'ютера")}
            aria-label={`${t("Видалити з комп'ютера")}: ${title}`}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </li>
    )
  }

  const grid = (items: readonly AddonView[]) => <ul className="grid gap-2 md:grid-cols-2">{items.map(row)}</ul>

  /** Заголовок групи: позначити все в ній разом. */
  const groupHead = (title: string, items: readonly AddonView[]): ReactNode => {
    const open = items.filter(wants)
    const on = open.filter((a) => chosen.has(a.id)).length
    const here = items.filter((a) => a.installed).length
    return (
      <div className="mb-2 mt-5 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h4 className="text-[15px] font-semibold">
          {open.length > 1 ? (
            <label className={cx("flex items-center gap-2.5 pl-3", !busy && "cursor-pointer")}>
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                ref={(el) => {
                  if (el) el.indeterminate = on > 0 && on < open.length
                }}
                checked={on === open.length}
                disabled={busy}
                onChange={() => pick(open, on < open.length)}
              />
              {title}
            </label>
          ) : (
            title
          )}
        </h4>
        <span className="text-xs text-muted-foreground">
          {here > 0 && t("встановлено {a} з {b}", { a: here, b: items.length })}
          {here > 0 && open.length > 0 && " · "}
          {open.length > 0 && t("завантажити все — {a}", { a: sum(open) })}
        </span>
      </div>
    )
  }

  return (
    <Dialog
      title={t("Доповнення")}
      onClose={() => {
        if (busy) bridge.addons.cancel()
        onClose()
      }}
      huge
      footer={
        <>
          <span className="mr-auto min-w-0 text-sm text-muted-foreground" role="status">
            {busy && progress.all > 0
              ? t("Завантажено {a}%", { a: Math.round(progress.all * 100) })
              : picked.length
                ? t("Вибрано: завантажити {a}, на диску — {b}", { a: mb(total), b: mb(disk) })
                : t("Нічого не вибрано")}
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
        {base && !base.installed
          ? t("Nota вже працює: ноти можна набирати, друкувати й зберігати. Щоб їх чути, завантажте інструменти — записи справжніх; один раз, далі вони грають і без інтернету. Позначте потрібні — або нічого не вибирайте зараз: коли натиснете «Грати», Nota сама запропонує те, чого бракує.")
          : t("Позначте потрібне й натисніть «Завантажити вибране». Нічого не завантажується без вашого вибору, а зайве можна будь-коли видалити. Нові й кращі записи з'являються тут самі — програму для цього оновлювати не треба.")}
      </p>
      {!online && (
        <p className="mb-3 flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
          <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t("Немає зв'язку — завантажити зараз не вийде. Встановлене працює й без інтернету.")}
        </p>
      )}
      {done && (
        <p role="status" className="mb-3 flex items-center gap-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          {done}
        </p>
      )}
      {!list ? (
        <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t("Дивимося, що є…")}
        </p>
      ) : (
        <>
          {recognition.length > 0 && (
            <div>
              <h3 className={cx(heading, "mb-2")}>
                <ScanLine className="h-4 w-4 text-primary" aria-hidden="true" />
                {t("Розпізнавання PDF і фото")}
              </h3>
              <ul>{recognition.map(row)}</ul>
            </div>
          )}
          {groups.length > 0 && (
            <div className="mt-6">
              <h3 className={heading}>
                <Music className="h-4 w-4 text-primary" aria-hidden="true" />
                {t("Інструменти")}
              </h3>
              {(all.length > 0 || needed.length > 0) && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {needed.length > 0 && (
                    <button type="button" className={chip} disabled={busy} onClick={() => pick(needed, true)}>
                      {t("Потрібні відкритим нотам — {a}", { a: sum(needed) })}
                    </button>
                  )}
                  {all.length > 0 && (
                    <button type="button" className={chip} disabled={busy} onClick={() => pick(all, true)}>
                      {t("Усі інструменти — {a}", { a: sum(all) })}
                    </button>
                  )}
                  {chosen.size > 0 && (
                    <button type="button" className={chip} disabled={busy} onClick={() => setChosen(new Set())}>
                      {t("Зняти вибір")}
                    </button>
                  )}
                </div>
              )}
              {groups.map((g) => (
                <div key={g.id}>
                  {groupHead(say(g.title), g.items)}
                  {g.id === "previous" && (
                    <p className="mb-2 text-sm text-muted-foreground">{t("Записи, які замінили новіші, — якщо хочете вибирати й їх у списку інструментів. Без них усе грає новими.")}</p>
                  )}
                  {g.id === "old" && (
                    <p className="mb-2 text-sm text-muted-foreground">{t("Ці записи грають, доки не завантажено новіші того самого інструмента. Їх можна видалити.")}</p>
                  )}
                  {grid(g.items)}
                </div>
              ))}
            </div>
          )}
          {!recognition.length && !groups.length && <p className="py-4 text-sm text-muted-foreground">{t("Поки що доповнень немає.")}</p>}
        </>
      )}
    </Dialog>
  )
}
