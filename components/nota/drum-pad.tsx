"use client"

import { useState } from "react"
import { Drum as DrumIcon } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import { DRUM_GROUPS, DRUM_KITS, drumsOfKit } from "@/lib/nota/drums"
import { cx } from "./ui"

/**
 * Набір ударних — на виду, у зоні набору замість клавіатури фортепіано (власник 03.10: «досі немає ударних
 * інструментів»; 30.09: «усе має бути на виду»): кнопка на кожен барабан, тарілку й прийом гри (удар по ободу,
 * римшот, хет відкритий і напіввідкритий, дзвін райда, заглушена тарілка). Натиск — удар на місце курсору
 * тривалістю, обраною вгорі (або додати чи прибрати в уже виділеній долі), і його одразу чути. Ударні здебільшого
 * звучать разом (хет із великим барабаном) — «у ту саму долю» (або Shift) кладе удар до щойно введеного.
 * Набір (звичайна установка, джазова, ручна перкусія…) — у «Партіях», тут — підписом.
 */
export function DrumPad({ kitProgram, partName, active, disabled, onHit }: { kitProgram: number; partName?: string; active: number[]; disabled?: boolean; onHit: (key: number, stack: boolean) => void }) {
  const t = useT()
  const [stack, setStack] = useState(false)
  const drums = drumsOfKit(kitProgram)
  const on = new Set(active)
  const kit = DRUM_KITS.find((k) => k.program === kitProgram)?.label ?? "Ударна установка"
  return (
    <section aria-label={t("Ударні")}>
      <p className="mb-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <DrumIcon className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="font-semibold text-foreground">
          {t("Ударні")}
          {partName && partName !== "Ударні" ? ` — ${partName}` : ""}
        </span>
        <span>{t(kit)}</span>
        <span>· {t("натисніть на ударний — удар стане на курсор; у виділеній долі — додати чи прибрати")}</span>
        <button
          type="button"
          aria-pressed={stack}
          onClick={() => setStack((x) => !x)}
          title={t("Наступний удар — у ту саму долю, що й попередній (разом), а не далі. Те саме — із Shift.")}
          className={cx("ml-auto rounded-md border px-2 py-0.5 text-xs", stack ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:bg-muted")}
        >
          {t("у ту саму долю")}
        </button>
      </p>
      <div className="space-y-1.5">
        {DRUM_GROUPS.map((g) => {
          const list = drums.filter((d) => d.group === g.id)
          if (!list.length) return null
          return (
            <div key={g.id} className="flex flex-wrap items-center gap-1.5">
              <span className="w-24 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground max-sm:w-full">{t(g.title)}</span>
              {list.map((d) => (
                <button
                  key={d.key}
                  type="button"
                  disabled={disabled}
                  aria-pressed={on.has(d.key)}
                  onClick={(ev) => onHit(d.key, stack || ev.shiftKey)}
                  className={cx(
                    "rounded-lg border px-2.5 py-1.5 text-sm transition-colors disabled:opacity-50",
                    on.has(d.key) ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:border-primary/40",
                  )}
                >
                  {t(d.name)}
                </button>
              ))}
            </div>
          )
        })}
      </div>
    </section>
  )
}
