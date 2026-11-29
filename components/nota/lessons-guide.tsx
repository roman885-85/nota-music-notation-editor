"use client"

import { useState, type ReactNode } from "react"
import { ArrowRight, BookOpen, Clapperboard, FileDown, Globe, Play, Search } from "lucide-react"
import Link from "@/components/i18n/link"
import { useT } from "@/components/i18n/lang-provider"
import { FEATURED_LESSONS, LESSON_GROUPS, NOTA_LESSONS, NOTA_MANUAL, lessonClock, type NotaLesson } from "@/lib/nota-manual"
import { Dialog, cx } from "./ui"

/**
 * Відеоуроки Nota мініатюрами (власник 26.11: «в программу сделать справку с ссылками на видеоматериалы. Все
 * видеоматериалы оформить с миниатюрами, названиями и описаниями»). Той самий список — на сторінці /notes/guide і в
 * довідці програми («Довідка → Відеоуроки й посібник»). Картка веде на сторінку уроку на сайті; у програмі посилання
 * відкривається в браузері. Мініатюри — public/media/nota/thumbs (tools/nota-lessons/thumbs.mjs), у програму
 * кладуться при збиранні (desktop/scripts/assets.mjs), тож список видно й без інтернету.
 */

const NUMBER = new Map(NOTA_LESSONS.map((l, k) => [l.id, k + 1]))

/** Номер уроку — місце в списку (той самий, що в заставці відео). */
export const lessonNumber = (id: string) => NUMBER.get(id) ?? 0

export function LessonCard({ lesson, newTab }: { lesson: NotaLesson; newTab?: boolean }) {
  const t = useT()
  return (
    <Link
      prefetch={false}
      href={`/notes/guide/${lesson.id}`}
      target={newTab ? "_blank" : undefined}
      rel={newTab ? "noopener" : undefined}
      id={`urok-${lesson.id}`}
      className="group flex scroll-mt-24 flex-col overflow-hidden rounded-2xl border border-border bg-card transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
    >
      <span className="relative block aspect-[16/10] bg-muted">
        {/* Мініатюра вже несе номер, назву й тривалість — для читачів екрана вони нижче текстом. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/media/nota/thumbs/${lesson.id}.jpg`} alt="" width={640} height={400} loading="lazy" decoding="async" className="h-full w-full object-cover" />
        <span className="absolute inset-0 flex items-center justify-center transition-colors group-hover:bg-black/10" aria-hidden="true">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/60 text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
            <Play className="ml-0.5 h-7 w-7" />
          </span>
        </span>
      </span>
      <span className="flex flex-1 flex-col p-3.5">
        <span className="font-semibold leading-snug text-foreground group-hover:text-primary">{t("Урок {a}. {b}", { a: lessonNumber(lesson.id), b: t(lesson.title) })}</span>
        <span className="mt-1 text-sm leading-relaxed text-muted-foreground">{t(lesson.summary)}</span>
        <span className="mt-auto pt-2 text-xs tabular-nums text-muted-foreground">{lessonClock(lesson.seconds)}</span>
      </span>
    </Link>
  )
}

/** Усі уроки розділами; query — пошук за назвою, описом чи номером. */
export function LessonGallery({ query = "", newTab }: { query?: string; newTab?: boolean }) {
  const t = useT()
  const q = query.trim().toLowerCase()
  const fits = (l: NotaLesson) => !q || [t(l.title), t(l.summary), l.title, l.summary, String(lessonNumber(l.id))].some((s) => s.toLowerCase().includes(q))
  const groups = LESSON_GROUPS.map((g) => ({ g, list: NOTA_LESSONS.filter((l) => l.group === g.id && fits(l)) })).filter((x) => x.list.length > 0)
  if (!groups.length) return <p className="py-6 text-sm text-muted-foreground">{t("Нічого не знайдено — спробуйте інше слово.")}</p>
  return (
    <div className="space-y-10">
      {groups.map(({ g, list }) => (
        <section key={g.id} aria-labelledby={`uroky-${g.id}`}>
          <h3 id={`uroky-${g.id}`} className="scroll-mt-24 font-heading text-xl font-semibold">
            {t(g.title)} <span className="text-base font-normal text-muted-foreground">{list.length}</span>
          </h3>
          <p className="mb-4 mt-1 text-sm text-muted-foreground">{t(g.text)}</p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((l) => (
              <LessonCard key={l.id} lesson={l} newTab={newTab} />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

/**
 * Відеоуроки на видноті — сторінка «Nota для комп'ютера» (власник 26.11: «их должно быть сразу видно, как минимум в описании
 * программы»): кілька уроків мініатюрами й кнопка до всіх уроків і посібника. id="videouroky" — для посилання вгорі сторінки.
 */
export function LessonsTeaser() {
  const t = useT()
  const list = FEATURED_LESSONS.map((id) => NOTA_LESSONS.find((l) => l.id === id)).filter((l): l is NotaLesson => !!l)
  return (
    <section id="videouroky" aria-labelledby="videouroky-h" className="scroll-mt-24">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-3xl">
          <h2 id="videouroky-h" className="flex items-center gap-2 font-heading text-2xl font-semibold">
            <Clapperboard className="h-6 w-6 text-primary" aria-hidden="true" />
            {t("Відеоуроки")}
          </h2>
          <p className="mt-1 text-[15px] leading-relaxed text-muted-foreground">
            {t("Короткі уроки, записані із самої програми: перші кроки, набір і правка, знаки, звук, файли, гітара. Без звуку — що робити, написано внизу кадру. Усього уроків: {a}.", { a: NOTA_LESSONS.length })}
          </p>
        </div>
        <Link
          prefetch={false}
          href="/notes/guide"
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:opacity-90"
        >
          {t("Усі відеоуроки й посібник")}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((l) => (
          <LessonCard key={l.id} lesson={l} />
        ))}
      </div>
    </section>
  )
}

/** Посібник розділами з посиланнями на уроки — для довідки програми (на сайті він на /notes/guide). */
function ManualSections() {
  const t = useT()
  return (
    <div className="space-y-6">
      {NOTA_MANUAL.map((s, k) => (
        <section key={s.id}>
          <h3 className="mb-2 font-heading text-lg font-semibold">
            {k + 1}. {t(s.title)}
          </h3>
          <ul className="list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed text-muted-foreground">
            {s.points.map((p) => (
              <li key={p}>{t(p)}</li>
            ))}
          </ul>
          {s.lessons?.map((id) => {
            const l = NOTA_LESSONS.find((x) => x.id === id)
            if (!l) return null
            return (
              <p key={id} className="mt-2 text-sm">
                <Link prefetch={false} href={`/notes/guide/${id}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 text-primary underline-offset-2 hover:underline">
                  <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("Відеоурок {a}: «{b}»", { a: lessonNumber(id), b: t(l.title) })} · {lessonClock(l.seconds)}
                </Link>
              </p>
            )
          })}
        </section>
      ))}
    </div>
  )
}

/**
 * Довідка програми й редактора: «Відеоуроки» (мініатюри, назви, описи, пошук) і «Посібник» (текст розділами з
 * посиланнями на уроки). Відкривається з меню «Довідка» програми й з меню «Файл» редактора на сайті.
 */
export function LessonsDialog({ onClose }: { onClose: () => void }) {
  const t = useT()
  const [tab, setTab] = useState<"lessons" | "manual">("lessons")
  const [query, setQuery] = useState("")
  const tabButton = (id: "lessons" | "manual", label: string, icon: ReactNode) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={cx(
        "inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors",
        tab === id ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted",
      )}
    >
      {icon}
      {label}
    </button>
  )
  const footerLink = "inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-sm hover:border-primary/50"
  return (
    <Dialog
      title={t("Відеоуроки й посібник Nota")}
      onClose={onClose}
      huge
      footer={
        <>
          <Link prefetch={false} href="/media/nota/posibnyk-nota.pdf" target="_blank" rel="noopener" className={footerLink}>
            <FileDown className="h-4 w-4" aria-hidden="true" />
            {t("Посібник у PDF")}
          </Link>
          <Link prefetch={false} href="/notes/guide" target="_blank" rel="noopener" className={footerLink}>
            <Globe className="h-4 w-4" aria-hidden="true" />
            {t("Уроки й посібник на сайті")}
          </Link>
        </>
      }
    >
      <div className="space-y-4" data-lessons-dialog="">
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label={t("Розділи довідки")} className="flex gap-1 rounded-xl border border-border bg-background p-1">
            {tabButton("lessons", t("Відеоуроки"), <Clapperboard className="h-4 w-4" aria-hidden="true" />)}
            {tabButton("manual", t("Посібник"), <BookOpen className="h-4 w-4" aria-hidden="true" />)}
          </div>
          {tab === "lessons" && (
            <label className="relative ml-auto min-w-[12rem] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("Пошук уроку")}
                aria-label={t("Пошук уроку")}
                className="h-9 w-full rounded-lg border border-border bg-background pl-8 pr-2 text-sm focus:border-primary/50 focus:outline-none"
              />
            </label>
          )}
        </div>
        {tab === "lessons" ? (
          <>
            <p className="text-sm text-muted-foreground">
              {t("Короткі уроки, записані із самої програми, — без звуку: що робити, написано внизу кадру. Натисніть урок — він відкриється на сайті церкви. Уроків: {a}.", { a: NOTA_LESSONS.length })}
            </p>
            <LessonGallery query={query} newTab />
          </>
        ) : (
          <ManualSections />
        )}
      </div>
    </Dialog>
  )
}
