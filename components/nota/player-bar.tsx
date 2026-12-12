"use client"

import { Loader2, Minus, Pause, Play, Plus, Square, Volume2, VolumeX, Headphones, Timer, Repeat, ListOrdered, Piano, Guitar, LocateFixed } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import { INSTRUMENTS, instrumentLabel, instrumentOption } from "@/lib/nota/instruments"
import { DRUM_KITS } from "@/lib/nota/drums"
import type { NotaPlayer } from "./use-nota-player"
import { lineColor } from "./piano-keys"

function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

/**
 * Керування звуком нот: грати/пауза/стоп, перемотування, темп, тональність
 * і мікшер — кожна партія (у хорі кожен голос) окремо: вимкнути, слухати
 * лише її, гучність, інструмент.
 */
export function PlayerBar({
  player,
  keyLabel,
  onTranspose,
  transposed = 0,
  compact = false,
  onOpenInstruments,
}: {
  player: NotaPlayer
  /** Відкрити «Послухати інструменти» (демонстрація звучання). */
  onOpenInstruments?: () => void
  /** Тональність зараз («соль мажор»). */
  keyLabel?: string
  /** Змінити тональність на півтон (−1/+1); без нього кнопок тональності немає. */
  onTranspose?: (delta: number) => void
  /** На скільки півтонів уже зсунуто — для підпису. */
  transposed?: number
  compact?: boolean
}) {
  const t = useT()
  const p = player
  const busy = p.status === "loading"
  const playing = p.status === "playing"
  const btn = "inline-flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-sm font-medium text-foreground transition-colors hover:border-primary/50 disabled:opacity-50"

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-4 text-[15px] font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90 disabled:opacity-60"
          onClick={() => (playing ? p.pause() : p.play())}
          disabled={busy}
          aria-label={playing ? t("Пауза") : t("Грати")}
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : playing ? <Pause className="h-5 w-5" aria-hidden="true" /> : <Play className="h-5 w-5" aria-hidden="true" />}
          <span>{busy ? (p.progress != null ? t("Звук… {a}%", { a: Math.round(p.progress * 100) }) : t("Готуємо…")) : playing ? t("Пауза") : t("Грати")}</span>
        </button>
        <button type="button" className={btn} onClick={p.stop} aria-label={t("Стоп")} title={t("Стоп")}>
          <Square className="h-4 w-4" aria-hidden="true" />
        </button>
        {/* flex-wrap і min-w-0 у повзунка: на телефоні «Куплет 1 з 3» переходить під повзунок, а не розтягує сторінку
            (знайдено 29.11, сенсорні екрани: сторінка ставала 462 px замість 375). */}
        <div className="flex min-w-[10rem] flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums text-muted-foreground">
          <span>{clock(p.position)}</span>
          <input
            type="range"
            min={0}
            max={Math.max(1, p.duration)}
            step={0.1}
            value={Math.min(p.position, p.duration)}
            onChange={(e) => p.seek(Number(e.target.value))}
            className="h-2 min-w-0 flex-1 basis-24 accent-primary"
            aria-label={t("Перемотати")}
          />
          <span>{clock(p.duration)}</span>
          {p.verse !== null && (
            <span className="whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
              {t("Куплет {a} з {b}", { a: p.verse, b: p.timeline?.passes ?? p.verseCount })}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">{t("Темп")}</span>
          <button type="button" className={btn} onClick={() => p.setTempo(p.tempo - 10)} aria-label={t("Повільніше")}>
            <Minus className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="w-12 text-center font-medium tabular-nums">{p.tempo}%</span>
          <button type="button" className={btn} onClick={() => p.setTempo(p.tempo + 10)} aria-label={t("Швидше")}>
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
        </label>
        {onTranspose && (
          <span className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("Тональність")}</span>
            <button type="button" className={btn} onClick={() => onTranspose(-1)} aria-label={t("На півтон нижче")}>
              <Minus className="h-4 w-4" aria-hidden="true" />
            </button>
            <span className="min-w-[7rem] text-center font-medium">
              {keyLabel}
              {transposed ? ` (${transposed > 0 ? "+" : ""}${transposed})` : ""}
            </span>
            <button type="button" className={btn} onClick={() => onTranspose(1)} aria-label={t("На півтон вище")}>
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          </span>
        )}
        <button type="button" className={`${btn} ${p.metronome ? "border-primary text-primary" : ""}`} onClick={() => p.setMetronome(!p.metronome)} aria-pressed={p.metronome}>
          <Timer className="h-4 w-4" aria-hidden="true" />
          {t("Метроном")}
        </button>
        {!compact && (
          <button type="button" className={`${btn} ${p.countIn ? "border-primary text-primary" : ""}`} onClick={() => p.setCountIn(!p.countIn)} aria-pressed={p.countIn}>
            {t("Відлік такту")}
          </button>
        )}
        <button type="button" className={`${btn} ${p.repeats ? "border-primary text-primary" : ""}`} onClick={() => p.setRepeats(!p.repeats)} aria-pressed={p.repeats}>
          <Repeat className="h-4 w-4" aria-hidden="true" />
          {t("З повторами")}
        </button>
        {p.verseCount > 1 && (
          <button
            type="button"
            className={`${btn} ${p.verses ? "border-primary text-primary" : ""}`}
            onClick={() => p.setVerses(!p.verses)}
            aria-pressed={p.verses}
            title={t("Слова в кілька рядків — це куплети: п'єса звучить стільки разів, скільки куплетів")}
          >
            <ListOrdered className="h-4 w-4" aria-hidden="true" />
            {t("Усі куплети ({a})", { a: p.verseCount })}
          </button>
        )}
        {/* Педаль сама — лише за вибором (власник 25.11); де її позначено в нотах, звучить і без кнопки. */}
        {p.pedalUseful && (
          <button type="button" className={`${btn} ${p.pedal ? "border-primary text-primary" : ""}`} onClick={() => p.setPedal(!p.pedal)} aria-pressed={p.pedal} title={t("Педаль фортепіано: міняється з гармонією, а в паузах тримає останній акорд. Вимкнено — педаль лише там, де її позначено в нотах")}>
            <Piano className="h-4 w-4" aria-hidden="true" />
            {t("Педаль")}
          </button>
        )}
        {/* Букви акордів над нотами грає гітара (власник 26.11) — тут увімкнути й вимкнути; рядок «Акорди» нижче — гучність і інструмент. */}
        {p.chordsUseful && (
          <button type="button" className={`${btn} ${p.chords ? "border-primary text-primary" : ""}`} onClick={() => p.setChords(!p.chords)} aria-pressed={p.chords} title={t("Букви акордів над нотами грає гітара — як акомпаніатор за буквами. Вимкнено — букви лише написані")}>
            <Guitar className="h-4 w-4" aria-hidden="true" />
            {t("Акорди")}
          </button>
        )}
        {/* Місце гри, як у Songsterr (власник 12.12): курсор, такт, прокрутка за рядками; вимкнено — ноти стоять спокійно. */}
        <button
          type="button"
          className={`${btn} ${p.cursor ? "border-primary text-primary" : ""}`}
          onClick={() => p.setCursor(!p.cursor)}
          aria-pressed={p.cursor}
          title={t("Місце гри: курсор іде нотами, такт, що звучить, підсвічено, сторінка гортається за рядками. Вимкнено — ноти стоять спокійно, нічого не світиться й не гортається")}
        >
          <LocateFixed className="h-4 w-4" aria-hidden="true" />
          {t("Місце гри")}
        </button>
      </div>

      {p.lines.length > 0 && (
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">{t("Партії")}</p>
            {onOpenInstruments && (
              <button
                type="button"
                onClick={onOpenInstruments}
                className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
              >
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                {t("Послухати інструменти")}
              </button>
            )}
          </div>
          {/* grid-cols-1 (minmax(0,1fr)): без нього на телефоні колонка = max-content, і довга назва інструмента
              розганяла сторінку до 771 px — телефон зменшував усю сторінку (знайдено 29.11, сенсорні екрани). */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {p.lines.map((line, li) => {
              const m = p.mix[line.label]
              if (!m) return null
              return (
                <div key={line.label} className={`flex flex-wrap items-center gap-2 rounded-xl border px-2.5 py-2 ${m.on ? "border-border bg-background" : "border-dashed border-border bg-muted/40 opacity-70"}`}>
                  <button
                    type="button"
                    className={btn}
                    onClick={() => p.setLine(line.label, { on: !m.on })}
                    aria-pressed={m.on}
                    aria-label={m.on ? t("Вимкнути {a}", { a: t(line.label) }) : t("Увімкнути {a}", { a: t(line.label) })}
                    title={m.on ? t("Вимкнути") : t("Увімкнути")}
                  >
                    {m.on ? <Volume2 className="h-4 w-4" aria-hidden="true" /> : <VolumeX className="h-4 w-4" aria-hidden="true" />}
                  </button>
                  <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-sm font-medium">
                    {/* Колір партії — той самий, яким світяться її клавіші на клавіатурі редактора. */}
                    {p.lines.length > 1 && <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: lineColor(li) }} aria-hidden="true" />}
                    <span className="truncate">{t(line.label)}</span>
                  </span>
                  <button
                    type="button"
                    className={`${btn} ${m.solo ? "border-primary bg-primary/10 text-primary" : ""}`}
                    onClick={() => p.setLine(line.label, { solo: !m.solo })}
                    aria-pressed={m.solo}
                    title={t("Слухати лише цю партію")}
                  >
                    <Headphones className="h-4 w-4" aria-hidden="true" />
                    <span className="max-sm:hidden">{t("Соло")}</span>
                  </button>
                  <div className="flex w-full items-center gap-2">
                    <select
                      value={m.program}
                      onChange={(e) => {
                        const program = Number(e.target.value)
                        p.setLine(line.label, { program })
                        // Одразу чути, який інструмент обрано, — не треба вмикати гру. Проба — там,
                        // де звучить ця партія (у хорі — цей голос), а не в до першої октави.
                        if (line.kit) void p.tryKit(program)
                        else void p.tryInstrument(program, { staff: line.staff, role: line.role || undefined })
                      }}
                      className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 text-sm"
                      aria-label={t("Інструмент: {a}", { a: t(line.label) })}
                    >
                      {line.kit && DRUM_KITS.map((k) => (
                        <option key={k.program} value={k.program}>
                          {t(k.label)}
                        </option>
                      ))}
                      {!line.kit && !INSTRUMENTS.some((i) => i.program === m.program) && <option value={m.program}>{t(instrumentLabel(m.program))}</option>}
                      {!line.kit && groupsOf().map(([group, list]) => (
                        <optgroup key={group} label={t(group)}>
                          {list.map((i) => (
                            <option key={i.program} value={i.program}>
                              {instrumentOption(t(i.label), i.program)}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:text-foreground"
                      onClick={() => void (line.kit ? p.tryKit(m.program) : p.tryInstrument(m.program, { staff: line.staff, role: line.role || undefined }))}
                      title={t("Послухати інструмент")}
                      aria-label={t("Послухати інструмент")}
                    >
                      <Volume2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={m.volume}
                      onChange={(e) => p.setLine(line.label, { volume: Number(e.target.value) })}
                      className="w-24 accent-primary"
                      aria-label={t("Гучність: {a}", { a: t(line.label) })}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {p.error && <p className="text-sm text-destructive">{t("Не вдалося запустити звук: {a}", { a: p.error })}</p>}
    </div>
  )
}

function groupsOf(): [string, typeof INSTRUMENTS][] {
  const map = new Map<string, typeof INSTRUMENTS>()
  for (const i of INSTRUMENTS) {
    const list = map.get(i.group) ?? []
    list.push(i)
    map.set(i.group, list)
  }
  return [...map.entries()]
}
