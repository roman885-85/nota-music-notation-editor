"use client"

import { useMemo, useState } from "react"
import { Loader2, Music4 } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import type { AudioFormat } from "@/lib/nota/audio-export"
import type { NotaDoc } from "@/lib/nota/types"
import { downloadAudio } from "./file-io"
import { InstrumentDemo } from "./instrument-demo"
import { PianoKeys, lineColor, type SoundingKey } from "./piano-keys"
import { PlayerBar } from "./player-bar"
import type { NotaPlayer } from "./use-nota-player"

/**
 * Програвач нот для слухачів — той самий, що в редакторі (власник 12.12: у пісеннику «плеер урезанный, без всех
 * функций и без инструментов, что добавлялись»): усі кнопки (відлік такту, місце гри, педаль, акорди, куплети),
 * мікшер партій з усіма інструментами, «Послухати інструменти», клавіатура, на якій світиться те, що звучить
 * (кожна партія своїм кольором; натиск — почути ноту), і за бажання — запис звуку у файл.
 * Сторінка твору «Нот», пісня пісенника (Nota й ABC).
 */
export function PlayerPanel({
  player,
  doc,
  keySig,
  keyLabel,
  transposed,
  onTranspose,
  audioExport = false,
}: {
  player: NotaPlayer
  doc: NotaDoc
  /** Ключові знаки (для назв клавіш): +дієзи, −бемолі. */
  keySig: number
  keyLabel?: string
  transposed?: number
  onTranspose?: (delta: number) => void
  /** Кнопки WAV і MP3 тут (якщо сторінка не показує їх поруч сама). */
  audioExport?: boolean
}) {
  const t = useT()
  const p = player
  const [demo, setDemo] = useState(false)
  const multiLine = p.lines.length > 1
  const sounding = useMemo((): SoundingKey[] => p.playingKeys.map((k) => (multiLine ? { key: k.key, color: lineColor(k.line) } : k.key)), [p.playingKeys, multiLine])
  const soundingLines = useMemo(() => [...new Set(p.playingKeys.map((k) => k.line))], [p.playingKeys])
  // Межі клавіатури — як у редакторі: звичайні 36–84, ширше — якщо п'єса звучить нижче чи вище.
  const [from, to] = useMemo(() => {
    const r = p.soundRange
    if (!r) return [36, 84]
    return [Math.max(21, Math.min(36, Math.floor(r[0] / 12) * 12)), Math.min(108, Math.max(84, Math.ceil(r[1] / 12) * 12))]
  }, [p.soundRange])
  // Клавіша звучить інструментом першої партії (не ударних).
  const keyLine = p.lines.find((l) => !l.kit)
  const keyProgram = keyLine ? (p.mix[keyLine.label]?.program ?? keyLine.program) : 0

  const [audio, setAudio] = useState<{ format: AudioFormat; part: number } | null>(null)
  const [message, setMessage] = useState("")
  const dlAudio = async (format: AudioFormat) => {
    if (audio) return
    setMessage("")
    setAudio({ format, part: 0 })
    try {
      const data = await p.exportAudio(format, (part) => setAudio({ format, part }))
      downloadAudio(doc, data, format)
    } catch (err) {
      setMessage(t("Не вдалося порахувати звук: {a}", { a: (err as Error).message }))
    } finally {
      setAudio(null)
    }
  }
  const btn = "inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-sm font-medium text-foreground hover:border-primary/50 disabled:opacity-60"

  return (
    <div className="space-y-3">
      <PlayerBar player={p} keyLabel={keyLabel} transposed={transposed} onTranspose={onTranspose} onOpenInstruments={() => setDemo(true)} />
      <div>
        <PianoKeys from={from} to={to} keySig={keySig} sounding={sounding} onKey={(_pitch, midi) => void p.preview([midi], keyProgram)} />
        {multiLine && (
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 px-1 text-xs text-muted-foreground" aria-label={t("Кольори партій на клавіатурі")}>
            {p.lines.map((l, li) => (
              <span key={l.label} className={`flex items-center gap-1.5 transition-opacity ${soundingLines.includes(li) || !soundingLines.length ? "" : "opacity-45"}`}>
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: lineColor(li) }} aria-hidden="true" />
                {t(l.label)}
              </span>
            ))}
          </div>
        )}
      </div>
      {audioExport && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{t("Записати звук:")}</span>
          {(["wav", "mp3"] as AudioFormat[]).map((format) => (
            <button key={format} type="button" className={btn} onClick={() => void dlAudio(format)} disabled={!!audio} title={t("Записати звук так, як він зараз звучить")}>
              {audio?.format === format ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Music4 className="h-4 w-4" aria-hidden="true" />}
              {audio?.format === format ? t("Звук… {a}%", { a: Math.round(audio.part * 100) }) : format.toUpperCase()}
            </button>
          ))}
          {message && <span className="text-sm text-destructive">{message}</span>}
        </div>
      )}
      {demo && (
        <InstrumentDemo
          onClose={() => setDemo(false)}
          onTry={(program) => void p.tryInstrument(program)}
          onTryKit={(kit) => void p.tryKit(kit)}
          onDemo={(programs) => void p.demo(programs)}
        />
      )}
    </div>
  )
}

/** Курсор місця гри для ScoreView: є, коли ввімкнено «Місце гри» й ноти грають чи стоять на паузі. */
export function playCursor(p: NotaPlayer) {
  if (!p.cursor || !p.timeline || (p.status !== "playing" && p.status !== "paused")) return null
  return { timeline: p.timeline, now: p.now, playing: p.status === "playing", position: p.position }
}
