"use client"

import { withGuitarTab } from "@/lib/nota/guitar"
import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, Download, Loader2, Music4, Pencil, Printer, WrapText } from "lucide-react"
import Link from "@/components/i18n/link"
import { useT } from "@/components/i18n/lang-provider"
import { transposeBySemitones, docKey } from "@/lib/nota/transpose"
import { keyName } from "@/lib/nota/music"
import { eventId, parseEventId } from "@/lib/nota/score"
import type { NotaDoc } from "@/lib/nota/types"
import { songMelodyPart } from "@/lib/nota/auto-instruments"
import { ScoreView } from "./score-view"
import { PlayerPanel, playCursor } from "./player-panel"
import { useNotaPlayer } from "./use-nota-player"
import { hasLineBreaks, useLinesPref } from "./view-prefs"
import { downloadAudio, exportDoc, type ExportKind } from "./file-io"
import type { AudioFormat } from "@/lib/nota/audio-export"

/**
 * Інтерактивні ноти для відвідувачів (сторінка твору «Нот», пісня
 * пісенника) — з тим самим програвачем, що в редакторі (PlayerPanel), і курсором місця гри
 * (як у Songsterr): послухати всі партії чи кожну окремо, змінити темп і
 * тональність (ноти перемальовуються), натиснути на ноту — грати звідти,
 * забрати собі в MusicXML, MIDI, Nota, PDF чи звуком (WAV, MP3), відкрити
 * копію в редакторі.
 */
export function NotaScore({
  doc: original,
  scoreId,
  automatic,
  melody,
  onMelody,
}: {
  doc: NotaDoc
  scoreId: number
  automatic?: boolean
  /**
   * «Мінус» пісні пісенника: чи звучить мелодія (налаштування «Мелодія в MIDI звучить одразу» чи вибір людини).
   * Без цього — звучать усі партії.
   */
  melody?: boolean
  /** Людина сама ввімкнула чи вимкнула мелодію в мікшері — запам'ятати. */
  onMelody?: (on: boolean) => void
}) {
  const t = useT()
  const [semis, setSemis] = useState(0)
  // Гітарні ноти — одразу з табулатурою під нотами (власник 30.09: «усе має бути на виду»).
  const doc = useMemo(() => withGuitarTab(semis ? transposeBySemitones(original, semis) : original), [original, semis])
  const player = useNotaPlayer(doc)
  // Рядки мікшера партії мелодії (пісня з караоке); назви — ключі мікшера.
  const melodyPart = useMemo(() => songMelodyPart(original), [original])
  const melodyLines = melodyPart < 0 ? [] : player.lines.filter((l) => l.part === melodyPart && !l.chords).map((l) => l.label)
  const melodyKey = melodyLines.every((label) => player.mix[label]) ? melodyLines.join("\n") : ""
  const melodyOn = melody ?? true
  const { setLine } = player
  useEffect(() => {
    if (!melodyKey) return
    for (const label of melodyKey.split("\n")) setLine(label, { on: melodyOn })
  }, [melodyKey, melodyOn, setLine])
  // Вмикання й вимикання мелодії людиною (кнопка в мікшері) — повідомити, щоб запам'ятати.
  const panelPlayer: typeof player = {
    ...player,
    setLine: (label, patch) => {
      setLine(label, patch)
      if (melody !== undefined && patch.on !== undefined && melodyLines.includes(label)) onMelody?.(patch.on)
    },
  }
  // «Рядки як у нотах» (власник 26.11, варіант 2): кнопка — лише якщо переноси записано (ноти з книги, MusicXML).
  const [lines, setLines] = useLinesPref()
  const breaks = useMemo(() => hasLineBreaks(original), [original])
  const { key, mode } = docKey(doc)
  const [message, setMessage] = useState("")

  const onPick = (id: string) => {
    const hit = parseEventId(id)
    if (hit) void player.play(eventId(hit.path))
  }
  const dl = async (kind: ExportKind) => {
    try {
      await exportDoc(doc, kind)
    } catch (err) {
      setMessage((err as Error).message)
    }
  }
  // Просчёт звуку триває секунди — показуємо хід і не даємо натиснути вдруге.
  const [audio, setAudio] = useState<{ format: AudioFormat; part: number } | null>(null)
  const dlAudio = async (format: AudioFormat) => {
    if (audio) return
    setMessage("")
    setAudio({ format, part: 0 })
    try {
      const data = await player.exportAudio(format, (part) => setAudio({ format, part }))
      downloadAudio(doc, data, format)
    } catch (err) {
      setMessage(t("Не вдалося порахувати звук: {a}", { a: (err as Error).message }))
    } finally {
      setAudio(null)
    }
  }
  const btn = "inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-sm font-medium text-foreground hover:border-primary/50"

  return (
    <div role="region" aria-label={t("Інтерактивні ноти")} className="space-y-3">
      {automatic && (
        <p className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          {t("Ноти переведено з оригіналу автоматично й ще не перевірено — можливі помилки. Звіряйтеся з оригіналом нижче.")}
        </p>
      )}
      <div className="rounded-2xl border border-border bg-card p-3 sm:p-4">
        <PlayerPanel player={panelPlayer} doc={doc} keySig={key} keyLabel={t(keyName(key, mode))} transposed={semis} onTranspose={(d) => setSemis((s) => Math.max(-12, Math.min(12, s + d)))} />
      </div>
      {breaks && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setLines(!lines)}
            aria-pressed={lines}
            title={lines ? t("Рядки як у нотах: увімкнено — переноси рядків такі, як записано в нотах (як у книзі). Вимкнути — рядки під ширину екрана") : t("Рядки як у нотах: показати переноси рядків так, як записано в нотах (як у книзі)")}
            className={`${btn} ${lines ? "border-primary text-primary" : ""}`}
          >
            <WrapText className="h-4 w-4" aria-hidden="true" />
            {t("Рядки як у нотах")}
          </button>
        </div>
      )}
      {/* Своя область прокрутки: під час гри за нотою їде лише вона, а сторінка з
          темпом і тональністю стоїть (зауваження власника: «фокус уїжджає за нотою»). */}
      <div className="max-h-[75vh] overflow-y-auto overscroll-contain print:max-h-none print:overflow-visible rounded-2xl border border-border bg-white p-2 shadow-sm sm:p-4">
        <ScoreView doc={doc} playing={player.cursor ? player.playingIds : []} cursor={playCursor(player)} followPlaying={false} onPick={onPick} lines={lines && breaks} />
      </div>
      <p className="text-xs text-muted-foreground">{t("Натисніть на ноту — музика заграє з неї. Тональність і темп змінюються лише для вас.")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">{t("Забрати ноти:")}</span>
        <button type="button" className={btn} onClick={() => dl("musicxml")} title={t("Для MuseScore, Finale, Sibelius")}>
          <Download className="h-4 w-4" aria-hidden="true" />
          MusicXML
        </button>
        <button type="button" className={btn} onClick={() => dl("midi")}>
          <Download className="h-4 w-4" aria-hidden="true" />
          MIDI
        </button>
        <button type="button" className={btn} onClick={() => dl("nota")}>
          <Download className="h-4 w-4" aria-hidden="true" />
          Nota
        </button>
        <button type="button" className={btn} onClick={() => dl("pdf")}>
          <Printer className="h-4 w-4" aria-hidden="true" />
          {t("Друк / PDF")}
        </button>
        {(["wav", "mp3"] as AudioFormat[]).map((format) => (
          <button
            key={format}
            type="button"
            className={btn}
            onClick={() => void dlAudio(format)}
            disabled={!!audio}
            title={t("Записати звук так, як він зараз звучить")}
          >
            {audio?.format === format ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Music4 className="h-4 w-4" aria-hidden="true" />}
            {audio?.format === format ? t("Звук… {a}%", { a: Math.round(audio.part * 100) }) : format.toUpperCase()}
          </button>
        ))}
        <Link prefetch={false} href={`/notes/editor?score=${scoreId}`} className={btn}>
          <Pencil className="h-4 w-4" aria-hidden="true" />
          {t("Відкрити в редакторі")}
        </Link>
        {semis !== 0 && <span className="text-xs text-muted-foreground">{t("Завантажиться в новій тональності.")}</span>}
      </div>
      {message && <p className="text-sm text-destructive">{message}</p>}
    </div>
  )
}
