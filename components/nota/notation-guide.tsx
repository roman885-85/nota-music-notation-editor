"use client"

import { useEffect, useRef, useState } from "react"
import { useT } from "@/components/i18n/lang-provider"
import { toMei } from "@/lib/nota/mei"
import type { NotaDoc } from "@/lib/nota/types"
import { renderMei } from "./verovio"
import { Dialog, cx } from "./ui"
import { GUIDE } from "./notation-guide-data"

/**
 * «Знаки в нотах — коротка нотна грамота» (власник 25.11): що означає кожен знак і як Nota його грає, з прикладом,
 * намальованим тим самим рушієм, що й ноти в редакторі. Відкривається кнопкою «Знаки» на панелі набору, з меню
 * «Довідка» програми й пунктом «Що означає цей знак?» контекстного меню — тоді одразу на потрібному знаку (topic).
 */
export function NotationGuide({ topic, onClose }: { topic?: string | null; onClose: () => void }) {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!topic) return
    const timer = setTimeout(() => box.current?.querySelector(`[data-guide="${topic}"]`)?.scrollIntoView({ block: "center" }), 80)
    return () => clearTimeout(timer)
  }, [topic])
  const jump = (id: string) => box.current?.querySelector(`[data-guide-section="${id}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" })
  return (
    <Dialog title={t("Знаки в нотах — коротка нотна грамота")} onClose={onClose} wide>
      <div ref={box} className="space-y-6" data-notation-guide="">
        <p className="text-sm text-muted-foreground">
          {t("Що означає кожен знак у нотах і як Nota його грає. Приклади намальовано так само, як ноти в редакторі. Правою кнопкою на знаку в нотах (на телефоні — довгим натисканням) — його властивості.")}
        </p>
        <nav className="flex flex-wrap gap-1.5" aria-label={t("Розділи")}>
          {GUIDE.map((s) => (
            <button key={s.id} type="button" onClick={() => jump(s.id)} className="rounded-full border border-border px-3 py-1 text-xs hover:border-primary/60 hover:bg-primary/5">
              {t(s.title)}
            </button>
          ))}
        </nav>
        {GUIDE.map((s) => (
          <section key={s.id} data-guide-section={s.id} className="scroll-mt-2 space-y-3">
            <h3 className="font-heading text-lg font-semibold">{t(s.title)}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {s.items.map((e) => (
                <article key={e.id} data-guide={e.id} className={cx("rounded-xl border bg-background p-3", topic === e.id ? "border-primary ring-2 ring-primary/30" : "border-border")}>
                  <Example doc={e.ex} />
                  <h4 className="mt-2 font-semibold">{t(e.title)}</h4>
                  <p className="mt-1 text-sm text-muted-foreground">{t(e.text)}</p>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Dialog>
  )
}

/** Приклад — маленькі ноти тим самим рушієм, що й у редакторі (на білому, як папір нот). */
function Example({ doc }: { doc: NotaDoc }) {
  const [svg, setSvg] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    renderMei(toMei(doc, { labels: "none" }), { width: 320, scale: 40 })
      .then((pages) => live && setSvg(pages[0] ?? ""))
      .catch(() => live && setSvg(""))
    return () => {
      live = false
    }
  }, [doc])
  if (svg === null) return <div className="h-20 animate-pulse rounded-lg bg-muted" aria-hidden="true" />
  return <div className="rounded-lg bg-white px-1 text-black [&_svg]:h-auto [&_svg]:w-full" aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />
}
