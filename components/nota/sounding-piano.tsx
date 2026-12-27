"use client"

import type { ComponentProps } from "react"
import { useT } from "@/components/i18n/lang-provider"
import { PianoKeys, lineColor, lineName } from "./piano-keys"
import { useSounding } from "./sounding"
import type { NotaPlayer } from "./use-nota-player"

/**
 * Клавіатура, на якій світиться те, що чути (контрабас — октавою нижче запису): кожна партія своїм кольором (одна —
 * червоним), вимкнені в мікшері не світяться. Під нею — підпис кольорів: завжди той самий (усі партії), щоб блок не
 * «стрибав» по висоті, коли партії вступають і замовкають; ті, що звучать зараз, — яскравіші. oneLine — підпис одним
 * рядком, що гортається вбік: для місця, де висота на рахунку (34 партії оркестру — це три рядки підпису).
 */
export function SoundingPiano({ player, oneLine = false, ...keys }: { player: NotaPlayer; oneLine?: boolean } & Omit<ComponentProps<typeof PianoKeys>, "sounding" | "from" | "to">) {
  const t = useT()
  const now = useSounding(player).keys
  const multiLine = player.lines.length > 1
  const lines = new Set(now.map((k) => k.line))
  // Межі клавіатури: звичайні 36–84, ширше — якщо п'єса звучить нижче чи вище (басові, піколо).
  const [low, high] = player.soundRange ?? [36, 84]
  return (
    <>
      <PianoKeys
        {...keys}
        from={Math.max(21, Math.min(36, Math.floor(low / 12) * 12))}
        to={Math.min(108, Math.max(84, Math.ceil(high / 12) * 12))}
        sounding={now.map((k) => (multiLine ? { key: k.key, color: lineColor(k.line) } : k.key))}
      />
      {multiLine && (
        <div className={`mt-1 flex gap-x-3 gap-y-1 px-1 text-xs text-muted-foreground ${oneLine ? "overflow-x-auto whitespace-nowrap [scrollbar-width:none]" : "flex-wrap"}`} aria-label={t("Кольори партій на клавіатурі")}>
          {player.lines.map((l, li) => (
            <span key={l.label} className={`flex items-center gap-1.5 transition-opacity ${lines.has(li) || !lines.size ? "" : "opacity-45"}`}>
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: lineColor(li) }} aria-hidden="true" />
              {lineName(t, l.label)}
            </span>
          ))}
        </div>
      )}
    </>
  )
}
