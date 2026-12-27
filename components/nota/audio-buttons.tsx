"use client"

import { useState } from "react"
import { Loader2, Music4 } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import type { AudioFormat } from "@/lib/nota/audio-export"
import type { NotaDoc } from "@/lib/nota/types"
import { downloadAudio } from "./file-io"
import { appWindow } from "./app-window"
import type { NotaPlayer } from "./use-nota-player"

/**
 * WAV і MP3 — записати звук так, як він зараз звучить. Рахується він секунди: на кнопці видно, скільки вже є, а
 * натиснути вдруге тим часом не можна.
 */
export function AudioButtons({
  player,
  doc,
  className,
  onMessage,
}: {
  player: NotaPlayer
  doc: NotaDoc
  /** Вигляд кнопки — як у сусідніх кнопок сторінки. */
  className: string
  /** Чому не вийшло; порожньо — почали наново. */
  onMessage: (text: string) => void
}) {
  const t = useT()
  const [audio, setAudio] = useState<{ format: AudioFormat; part: number } | null>(null)
  const record = async (format: AudioFormat) => {
    if (audio) return
    onMessage("")
    setAudio({ format, part: 0 })
    try {
      const data = await player.exportAudio(format, (part) => setAudio({ format, part }))
      downloadAudio(doc, data, format)
    } catch (err) {
      onMessage(t("Не вдалося порахувати звук: {a}", { a: (err as Error).message }))
    } finally {
      setAudio(null)
    }
  }
  const formats: AudioFormat[] = appWindow() ? ["mp3"] : ["wav", "mp3"]
  return formats.map((format) => (
    <button key={format} type="button" className={className} onClick={() => void record(format)} disabled={!!audio} title={t("Записати звук так, як він зараз звучить")}>
      {audio?.format === format ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Music4 className="h-4 w-4" aria-hidden="true" />}
      {audio?.format === format ? t("Звук… {a}%", { a: Math.round(audio.part * 100) }) : format.toUpperCase()}
    </button>
  ))
}
