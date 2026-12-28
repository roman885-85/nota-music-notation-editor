"use client"

import { useState, useSyncExternalStore } from "react"
import { Volume2 } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import { INSTRUMENTS, isLiveInstrument, kitOverlayProgram } from "@/lib/nota/instruments"
import { instrumentMenu } from "@/lib/nota/instrument-menu"
import { DRUM_KITS } from "@/lib/nota/drums"
import { notesProgram } from "@/lib/nota/live/packs"
import { onSoundLibrary, soundItems } from "@/lib/nota/sound-library"
import { NotInstalled } from "./missing-sounds"
import { Dialog, cx, primaryButton, secondaryButton } from "./ui"

/**
 * «Послухати інструменти»: коротка фраза кожним інструментом окремо або
 * кількома разом. Потрібно, щоб обрати звучання, не набираючи нот і не
 * вмикаючи гру: тицьнув — почув.
 *
 * Інструменти, для яких є записи справжніх (NOTA_OVERLAYS), позначені —
 * вони звучать найближче до живих.
 */
const MAX = 4

export function InstrumentDemo({
  onClose,
  onTry,
  onDemo,
  onTryKit,
}: {
  onClose: () => void
  onTry: (program: number) => void
  onDemo: (programs: number[]) => void
  /** Послухати ударну установку (програма набору). */
  onTryKit: (kitProgram: number) => void
}) {
  const t = useT()
  // Завантажили інструмент — позначка «ще не завантажено» зникає; нові інструменти з'являються.
  useSyncExternalStore(onSoundLibrary, soundItems, () => null)
  const [picked, setPicked] = useState<number[]>([])

  const toggle = (program: number) =>
    setPicked((list) => (list.includes(program) ? list.filter((p) => p !== program) : list.length >= MAX ? list : [...list, program]))

  // Ті самі типи й порядок, що у виборі інструмента; попередні записи — лише на прохання (власник 12.12).
  const [old, setOld] = useState(false)
  const groups = instrumentMenu().map(
    (c) => [c.label, c.families.flatMap((f) => [{ program: f.program, label: f.label }, ...(old ? f.variants : [])])] as const,
  )

  return (
    <Dialog
      title={t("Послухати інструменти")}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className={secondaryButton} onClick={onClose}>
            {t("Закрити")}
          </button>
          <button type="button" className={primaryButton} disabled={!picked.length} onClick={() => onDemo(picked)}>
            {picked.length > 1 ? t("Програти разом ({a})", { a: picked.length }) : t("Програти")}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {t("Натисніть на інструмент — почуєте його одразу. Позначте до чотирьох і натисніть «Програти разом», щоб послухати, як вони звучать в ансамблі.")}
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={old} onChange={(e) => setOld(e.target.checked)} className="h-4 w-4 accent-primary" />
          {t("Показати й попередні записи та інші звучання")}
        </label>
        {picked.length > 0 && (
          <p className="text-sm">
            {t("Обрано:")}{" "}
            <span className="font-medium">{picked.map((p) => t(INSTRUMENTS.find((i) => i.program === p)?.label ?? "")).join(", ")}</span>
          </p>
        )}
        {groups.map(([group, list]) => (
          <div key={group}>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t(group)}</h3>
            <div className="flex flex-wrap gap-1.5">
              {list.map((i) => {
                const on = picked.includes(i.program)
                return (
                  <span key={i.program} className="flex items-stretch">
                    <button
                      type="button"
                      onClick={() => toggle(i.program)}
                      aria-pressed={on}
                      className={cx(
                        "rounded-l-lg border py-1.5 pl-2.5 pr-2 text-sm transition-colors",
                        on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:border-primary/40",
                      )}
                    >
                      {t(i.label)}
                      {isLiveInstrument(i.program) && <span className="ml-1 text-[11px] opacity-70">♪</span>}
                      <NotInstalled program={notesProgram(i.program)} className="ml-1 opacity-60" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onTry(i.program)}
                      title={t("Послухати інструмент")}
                      aria-label={t("Послухати інструмент")}
                      className={cx(
                        "-ml-px flex w-8 items-center justify-center rounded-r-lg border transition-colors",
                        on ? "border-primary bg-primary/85 text-primary-foreground" : "border-border bg-background text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </span>
                )
              })}
            </div>
          </div>
        ))}
        {/* Ударні — окремою групою: проба — такт ритму й перебивка. У партію їх додають у «Партії» (перелік
            інструментів чи «+ ударні») або шаблоном «Ударна установка». */}
        <div>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("Ударні")}</h3>
          <div className="flex flex-wrap gap-1.5">
            {DRUM_KITS.map((k) => (
              <button
                key={k.program}
                type="button"
                onClick={() => onTryKit(k.program)}
                title={t("Послухати інструмент")}
                className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm transition-colors hover:border-primary/40"
              >
                {t(k.label)}
                {isLiveInstrument(kitOverlayProgram(k.program)) && <span className="text-[11px] opacity-70">♪</span>}
                <NotInstalled program={kitOverlayProgram(k.program)} className="opacity-60" />
                <Volume2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{t("♪ — звучить записом справжнього інструмента.")}</p>
      </div>
    </Dialog>
  )
}
