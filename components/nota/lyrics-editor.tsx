"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import * as E from "@/lib/nota/edit"
import { eventAt, staffOwner, type MeasureContext } from "@/lib/nota/score"
import { lyricVoices, setVerseText, verseCount, verseText } from "@/lib/nota/lyrics"
import type { NotaDoc } from "@/lib/nota/types"
import { Dialog, cx, inputBase, primaryButton, secondaryButton } from "./ui"

type Apply = (fn: (d: NotaDoc, s: E.Selection | null) => E.EditResult | NotaDoc, keepInput?: boolean) => void

/**
 * Склади під виділеною нотою — по рядку на куплет. Набір як у MuseScore:
 * пробіл — наступне слово (перехід до наступної ноти), дефіс — наступний
 * склад того ж слова, «_» — розспів, Enter — готово.
 */
export function NoteLyrics({
  doc,
  sel,
  ctx,
  apply,
  focusVerse,
  setFocusVerse,
  onOpenVerses,
}: {
  doc: NotaDoc
  sel: E.Selection | null
  ctx: MeasureContext[]
  apply: Apply
  /** Рядок, у якому зараз курсор (щоб після переходу на наступну ноту фокус лишився там). */
  focusVerse: number | null
  setFocusVerse: (v: number | null) => void
  onOpenVerses: () => void
}) {
  const t = useT()
  const e = sel && !sel.after ? eventAt(doc, sel.path) : undefined
  const isNote = !!e && "n" in e
  const verses = useMemo(() => (sel ? Math.max(1, verseCount(doc, sel.path.s, sel.path.v)) : 1), [doc, sel])
  const [extra, setExtra] = useState(0)
  const rows = verses + extra
  const refs = useRef<(HTMLInputElement | null)[]>([])
  const key = sel ? `${sel.path.m}:${sel.path.s}:${sel.path.v}:${sel.path.i}:${sel.path.t ?? ""}` : ""
  // Склади саме цієї ноти. Те, що людина набирає, живе в чернетці, прив'язаній до ноти:
  // щойно курсор перейшов на наступну ноту, поле одразу показує її склад (без затримки —
  // інакше при швидкому наборі літери наступного складу дописувались до попереднього).
  const current = Array.from({ length: rows }, (_, k) => (e && "n" in e ? (e.l?.[k] ?? "") : ""))
  const [draft, setDraft] = useState<{ key: string; values: string[] } | null>(null)
  const values = draft && draft.key === key ? draft.values : current
  const setValue = (k: number, v: string) => setDraft({ key, values: values.map((x, i) => (i === k ? v : x)) })

  useEffect(() => {
    if (focusVerse == null) return
    const el = refs.current[focusVerse]
    if (el && document.activeElement !== el) {
      el.focus()
      el.select()
    }
  }, [focusVerse, key])

  const commit = (verse: number, value: string, next: boolean) => {
    if (!sel) return
    setDraft(null)
    apply((d, s) => {
      const r = E.setSyllable(d, s!.path, verse, value)
      if (!next) return r
      let n = E.nextPath(r.doc, s!.path, ctx)
      // Паузи й форшлаги пропускаємо — склад іде лише під ноту.
      for (let guard = 0; n && guard < 128; guard++) {
        const ev = eventAt(r.doc, n)
        if (ev && "n" in ev && !ev.grace) break
        n = E.nextPath(r.doc, n, ctx)
      }
      return { doc: r.doc, sel: n ? { path: n } : s }
    }, false)
    setFocusVerse(next ? verse : null)
  }

  if (!sel || !isNote)
    return (
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>{t("Натисніть на ноту — тут з'являться її склади по куплетах.")}</p>
        <button type="button" className={secondaryButton} onClick={onOpenVerses}>
          {t("Слова куплетів цілком…")}
        </button>
      </div>
    )

  const part = doc.parts[staffOwner(doc, sel.path.s).part]
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }, (_, k) => (
        <label key={k} className="flex items-center gap-2">
          <span className="w-6 shrink-0 text-right text-sm font-semibold tabular-nums text-primary">{k + 1}.</span>
          <input
            ref={(el) => {
              refs.current[k] = el
            }}
            value={values[k] ?? ""}
            onChange={(ev) => setValue(k, ev.target.value)}
            onFocus={() => setFocusVerse(k)}
            onBlur={() => {
              const v = values[k] ?? ""
              if (v !== (current[k] ?? "")) commit(k, v, false)
            }}
            onKeyDown={(ev) => {
              const v = values[k] ?? ""
              if (ev.key === " ") {
                ev.preventDefault()
                commit(k, v.replace(/-$/, ""), true)
              } else if (ev.key === "-") {
                ev.preventDefault()
                commit(k, `${v.replace(/-$/, "")}-`, true)
              } else if (ev.key === "_") {
                ev.preventDefault()
                commit(k, v ? `${v.replace(/_$/, "")}_` : "_", true)
              } else if (ev.key === "Enter") {
                ev.preventDefault()
                commit(k, v, false)
              } else if (ev.key === "Escape") {
                ev.currentTarget.blur()
                setFocusVerse(null)
              }
            }}
            className={cx(inputBase, "h-9")}
            placeholder={t("склад {a}-го куплету", { a: k + 1 })}
            aria-label={t("Склад {a}-го куплету під нотою", { a: k + 1 })}
            lang={doc.meta.lang ?? "uk"}
          />
        </label>
      ))}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="button" className={cx(secondaryButton, "h-9 px-3")} onClick={() => setExtra((x) => x + 1)}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t("куплет")}
        </button>
        <button type="button" className={cx(secondaryButton, "h-9 px-3")} onClick={onOpenVerses}>
          {t("Слова куплетів цілком…")}
        </button>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t("Пробіл — наступне слово, дефіс — наступний склад того ж слова, «_» — розспів (нота тягне склад). Партія: {a}.", {
          a: part?.name || "—",
        })}
      </p>
    </div>
  )
}

/**
 * «Слова куплетів» — увесь текст кожного куплету одним полем, як у збірці.
 * Склади одного слова — через дефіс (ділиться сам, якщо не вказано),
 * «_» — розспів, «*» — нота без складу. «Розставити» кладе текст під ноти.
 */
export function VerseTextDialog({ doc, sel, apply, onClose }: { doc: NotaDoc; sel: E.Selection | null; apply: Apply; onClose: () => void }) {
  const t = useT()
  const candidates = useMemo(() => {
    const list = lyricVoices(doc)
    const here = sel ? { staff: sel.path.s, voice: sel.path.v } : null
    if (here && !list.some((x) => x.staff === here.staff && x.voice === here.voice)) list.unshift({ ...here, syllables: 0 })
    if (!list.length) list.push({ staff: 0, voice: 0, syllables: 0 })
    return list
  }, [doc, sel])
  const [target, setTarget] = useState(() => {
    const here = sel ? candidates.find((c) => c.staff === sel.path.s && c.voice === sel.path.v) : null
    return here ?? candidates[0]
  })
  const initial = useMemo(() => {
    const n = Math.max(1, verseCount(doc, target.staff, target.voice))
    return Array.from({ length: n }, (_, k) => verseText(doc, target.staff, target.voice, k))
  }, [doc, target])
  const [texts, setTexts] = useState<string[]>(initial)
  const [hyphenate, setHyphenate] = useState(true)
  const [note, setNote] = useState("")
  useEffect(() => setTexts(initial), [initial])

  const staffName = (s: number, v: number) => {
    const { part, local } = staffOwner(doc, s)
    const p = doc.parts[part]
    const role = p?.staves[local]?.voices?.[v]
    return [p?.name || t("Партія {a}", { a: part + 1 }), p && p.staves.length > 1 ? t("нотоносець {a}", { a: local + 1 }) : "", role ? t(roleName(role)) : v > 0 ? t("голос {a}", { a: v + 1 }) : ""]
      .filter(Boolean)
      .join(" · ")
  }

  const applyAll = () => {
    const leftovers: string[] = []
    apply((d) => {
      let cur = d
      texts.forEach((text, k) => {
        if (text === initial[k]) return
        const r = setVerseText(cur, target.staff, target.voice, k, text, hyphenate)
        cur = r.doc
        if (r.left > 0) leftovers.push(t("куплет {a}: не вмістилось складів — {b}", { a: k + 1, b: r.left }))
      })
      return cur
    })
    if (leftovers.length) setNote(`${leftovers.join("; ")}. ${t("Додайте ноти або розспів «_».")}`)
    else onClose()
  }

  return (
    <Dialog
      title={t("Слова куплетів")}
      onClose={onClose}
      wide
      footer={
        <>
          <label className="mr-auto flex items-center gap-2 text-sm">
            <input type="checkbox" checked={hyphenate} onChange={(e) => setHyphenate(e.target.checked)} className="h-4 w-4 accent-primary" />
            {t("Ділити слова на склади самому")}
          </label>
          <button type="button" className={secondaryButton} onClick={onClose}>
            {t("Скасувати")}
          </button>
          <button type="button" className={primaryButton} onClick={applyAll}>
            {t("Розставити під ноти")}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-muted-foreground">
          {t("Пишіть чи вставляйте текст, як у збірці. Слова самі діляться на склади; щоб поділити інакше, поставте дефіс: «Хрис-тос». «_» — нота тягне попередній склад, «*» — нота без складу.")}
        </p>
        {candidates.length > 1 && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">{t("Під якою партією")}</span>
            <select
              className={inputBase}
              value={`${target.staff}:${target.voice}`}
              onChange={(e) => {
                const [s, v] = e.target.value.split(":").map(Number)
                setTarget(candidates.find((c) => c.staff === s && c.voice === v) ?? candidates[0])
              }}
            >
              {candidates.map((c) => (
                <option key={`${c.staff}:${c.voice}`} value={`${c.staff}:${c.voice}`}>
                  {staffName(c.staff, c.voice)}
                </option>
              ))}
            </select>
          </label>
        )}
        {texts.map((text, k) => (
          <div key={k} className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-primary">{t("Куплет {a}", { a: k + 1 })}</span>
              {texts.length > 1 && (
                <button
                  type="button"
                  className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive"
                  onClick={() => setTexts((xs) => xs.map((x, i) => (i === k ? "" : x)))}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("очистити")}
                </button>
              )}
            </div>
            <textarea
              value={text}
              onChange={(e) => setTexts((xs) => xs.map((x, i) => (i === k ? e.target.value : x)))}
              rows={3}
              className="w-full rounded-lg border border-border bg-background p-3 text-[15px] leading-relaxed focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/20"
              lang={doc.meta.lang ?? "uk"}
              placeholder={t("Текст {a}-го куплету", { a: k + 1 })}
            />
          </div>
        ))}
        <button type="button" className={secondaryButton} onClick={() => setTexts((xs) => [...xs, ""])}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t("Додати куплет")}
        </button>
        {note && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">{note}</p>}
      </div>
    </Dialog>
  )
}

function roleName(r: string): string {
  return ({ S: "Сопрано", A: "Альт", T: "Тенор", B: "Бас", Mel: "Мелодія" } as Record<string, string>)[r] ?? r
}
