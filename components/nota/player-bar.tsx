"use client"

import type { ReactNode } from "react"
import { type LucideIcon, Hourglass, Loader2, Minus, Pause, Play, Plus, Square, Volume2, VolumeX, Headphones, Timer, Repeat, ListOrdered, PanelLeftClose, Piano, Guitar, LocateFixed } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import type { NotaPlayer } from "./use-nota-player"
import { lineColor, lineName } from "./piano-keys"
import { InstrumentPicker } from "./instrument-picker"

function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

const FRAME = "inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-sm font-medium text-foreground transition-colors hover:border-primary/50 disabled:opacity-50"
/**
 * Кнопка налаштувань; side — у колонці: трохи менша, щоб партій було видно більше, а на «Сенсорному екрані» — під палець.
 * Висота — найменша, а не рівна: з великим шрифтом телефона напис переноситься, і кнопка росте, а не обрізає його.
 */
const buttonClass = (side: boolean) => `${FRAME} ${side ? "min-h-9 min-w-9 in-[.nota-touch]:min-h-11 in-[.nota-touch]:min-w-11" : "min-h-10 min-w-10"}`

type PieceProps = {
  player: NotaPlayer
  /** Стоїть у колонці збоку від нот, а не на всю ширину. */
  side?: boolean
}

/** Вимикач налаштування: у вузькій панелі вони стоять рівною сіткою у два стовпці. */
export function PlayerToggle({ side = false, on, onClick, title, icon: Icon, children }: { side?: boolean; on: boolean; onClick: () => void; title?: string; icon: LucideIcon; children: ReactNode }) {
  return (
    <button type="button" className={`${buttonClass(side)} @max-md/sound:justify-start @max-md/sound:text-left @max-md/sound:leading-[1.15] ${on ? "border-primary text-primary" : ""}`} onClick={onClick} aria-pressed={on} title={title}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {children}
    </button>
  )
}

/** Грати, пауза, стоп, перемотування; children — ще кнопки поруч зі «Стоп». */
export function PlayerTransport({ player: p, side = false, children }: PieceProps & { children?: ReactNode }) {
  const t = useT()
  const busy = p.status === "loading"
  const playing = p.status === "playing"
  const verse = p.verse !== null && (
    <span className="whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium tabular-nums text-primary">
      {t("Куплет {a} з {b}", { a: p.verse, b: p.timeline?.passes ?? p.verseCount })}
    </span>
  )
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={`inline-flex ${side ? "h-10 in-[.nota-touch]:h-11" : "h-11"} items-center gap-2 rounded-xl bg-primary px-4 text-[15px] font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90 disabled:opacity-60`}
          onClick={() => (playing ? p.pause() : p.play())}
          disabled={busy}
          aria-label={playing ? t("Пауза") : t("Грати")}
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : playing ? <Pause className="h-5 w-5" aria-hidden="true" /> : <Play className="h-5 w-5" aria-hidden="true" />}
          <span>{busy ? (p.progress != null ? t("Звук… {a}%", { a: Math.round(p.progress * 100) }) : t("Готуємо…")) : playing ? t("Пауза") : t("Грати")}</span>
        </button>
        <button type="button" className={`${FRAME} h-10 min-w-10 in-[.nota-touch]:h-11 in-[.nota-touch]:min-w-11`} onClick={p.stop} aria-label={t("Стоп")} title={t("Стоп")}>
          <Square className="h-4 w-4" aria-hidden="true" />
        </button>
        {side && verse}
        {children}
        {/* flex-wrap і min-w-0 у повзунка: на телефоні «Куплет 1 з 3» переходить під повзунок, а не розтягує сторінку
            (знайдено 29.11, сенсорні екрани: сторінка ставала 462 px замість 375). */}
        <div className={`flex items-center gap-x-2 gap-y-1 text-xs tabular-nums text-muted-foreground ${side ? "w-full" : "min-w-[10rem] flex-1 flex-wrap"}`}>
          <span>{clock(p.position)}</span>
          <input
            type="range"
            min={0}
            max={Math.max(1, p.duration)}
            step={0.1}
            value={Math.min(p.position, p.duration)}
            onChange={(e) => p.seek(Number(e.target.value))}
            className={`${side ? "h-4 in-[.nota-touch]:h-11" : "h-2 in-[.nota-touch]:h-8"} min-w-0 flex-1 basis-24 accent-primary`}
            aria-label={t("Перемотати")}
          />
          <span>{clock(p.duration)}</span>
          {!side && verse}
        </div>
      </div>
      {p.error && <p className="text-sm text-destructive">{t("Не вдалося запустити звук: {a}", { a: t(p.error) })}</p>}
    </>
  )
}

/** Темп, тональність і вимикачі; children — ще вимикачі сторінки (PlayerToggle). */
export function PlayerSettings({
  player: p,
  side = false,
  keyLabel,
  onTranspose,
  transposed = 0,
  compact = false,
  children,
}: PieceProps & {
  /** Тональність зараз («соль мажор»). */
  keyLabel?: string
  /** Змінити тональність на півтон (−1/+1); без нього кнопок тональності немає. */
  onTranspose?: (delta: number) => void
  /** На скільки півтонів уже зсунуто — для підпису. */
  transposed?: number
  compact?: boolean
  children?: ReactNode
}) {
  const t = useT()
  const btn = buttonClass(side)
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm @max-md/sound:grid @max-md/sound:grid-cols-2 @max-md/sound:items-stretch @max-md/sound:gap-2">
      <span role="group" aria-label={t("Темп")} className="flex items-center gap-2 @max-md/sound:col-span-2">
        <span className="text-muted-foreground @max-md/sound:min-w-[5.25rem]">{t("Темп")}</span>
        <button type="button" className={btn} onClick={() => p.setTempo(p.tempo - 10)} aria-label={t("Повільніше")}>
          <Minus className="h-4 w-4" aria-hidden="true" />
        </button>
        <span className="w-12 text-center font-medium tabular-nums @max-md/sound:flex-1">{p.tempo}%</span>
        <button type="button" className={btn} onClick={() => p.setTempo(p.tempo + 10)} aria-label={t("Швидше")}>
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
      </span>
      {onTranspose && (
        <span role="group" aria-label={t("Тональність")} className="flex items-center gap-2 @max-md/sound:col-span-2">
          <span className="text-muted-foreground @max-md/sound:min-w-[5.25rem]">{t("Тональність")}</span>
          <button type="button" className={btn} onClick={() => onTranspose(-1)} aria-label={t("На півтон нижче")}>
            <Minus className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="min-w-[7rem] text-center font-medium @max-md/sound:min-w-0 @max-md/sound:flex-1">
            {keyLabel}
            {transposed ? ` (${transposed > 0 ? "+" : ""}${transposed})` : ""}
          </span>
          <button type="button" className={btn} onClick={() => onTranspose(1)} aria-label={t("На півтон вище")}>
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
        </span>
      )}
      <PlayerToggle side={side} on={p.metronome} onClick={() => p.setMetronome(!p.metronome)} icon={Timer}>
        {t("Метроном")}
      </PlayerToggle>
      {!compact && (
        <PlayerToggle side={side} on={p.countIn} onClick={() => p.setCountIn(!p.countIn)} icon={Hourglass}>
          {t("Відлік такту")}
        </PlayerToggle>
      )}
      <PlayerToggle side={side} on={p.repeats} onClick={() => p.setRepeats(!p.repeats)} icon={Repeat}>
        {t("З повторами")}
      </PlayerToggle>
      {p.verseCount > 1 && (
        <PlayerToggle
          side={side}
          on={p.verses}
          onClick={() => p.setVerses(!p.verses)}
          title={t("Слова в кілька рядків — це куплети: п'єса звучить стільки разів, скільки куплетів")}
          icon={ListOrdered}
        >
          {t("Усі куплети ({a})", { a: p.verseCount })}
        </PlayerToggle>
      )}
      {/* Педаль сама — лише за вибором (власник 25.11); де її позначено в нотах, звучить і без кнопки. */}
      {p.pedalUseful && (
        <PlayerToggle
          side={side}
          on={p.pedal}
          onClick={() => p.setPedal(!p.pedal)}
          title={t("Педаль фортепіано: міняється з гармонією, а в паузах тримає останній акорд. Вимкнено — педаль лише там, де її позначено в нотах")}
          icon={Piano}
        >
          {t("Педаль")}
        </PlayerToggle>
      )}
      {/* Букви акордів над нотами грає гітара (власник 26.11) — тут увімкнути й вимкнути; рядок «Акорди» нижче — гучність і інструмент. */}
      {p.chordsUseful && (
        <PlayerToggle
          side={side}
          on={p.chords}
          onClick={() => p.setChords(!p.chords)}
          title={t("Букви акордів над нотами грає гітара — як акомпаніатор за буквами. Вимкнено — букви лише написані")}
          icon={Guitar}
        >
          {t("Акорди")}
        </PlayerToggle>
      )}
      {/* Місце гри, як у Songsterr (власник 12.12): курсор, такт, прокрутка за рядками; вимкнено — ноти стоять спокійно. */}
      <PlayerToggle
        side={side}
        on={p.cursor}
        onClick={() => p.setCursor(!p.cursor)}
        title={t("Місце гри: курсор іде нотами, такт, що звучить, підсвічено, сторінка гортається за рядками. Вимкнено — ноти стоять спокійно, нічого не світиться й не гортається")}
        icon={LocateFixed}
      >
        {t("Місце гри")}
      </PlayerToggle>
      {children}
    </div>
  )
}

/** Мікшер: кожна партія (у хорі кожен голос) окремо — вимкнути, слухати лише її, гучність, інструмент. */
export function PlayerParts({
  player: p,
  side = false,
  onOpenInstruments,
}: PieceProps & {
  /** Відкрити «Послухати інструменти» (демонстрація звучання). */
  onOpenInstruments?: () => void
}) {
  const t = useT()
  const busy = p.status === "loading"
  const playing = p.status === "playing"
  const btn = buttonClass(side)
  if (!p.lines.length) return null
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">{t("Партії")}</p>
        {onOpenInstruments && (
          <button
            type="button"
            onClick={onOpenInstruments}
            className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground in-[.nota-touch]:min-h-11"
          >
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            {t("Послухати інструменти")}
          </button>
        )}
      </div>
      {/* grid-cols-1 (minmax(0,1fr)): без нього на телефоні колонка = max-content, і довга назва інструмента
          розганяла сторінку до 771 px — телефон зменшував усю сторінку (знайдено 29.11, сенсорні екрани). */}
      <div className={`grid grid-cols-1 ${side ? "gap-1.5" : "gap-2"} @xl/sound:grid-cols-2 @4xl/sound:grid-cols-3`}>
        {p.lines.map((line, li) => {
          const m = p.mix[line.label]
          if (!m) return null
          const named = lineName(t, line.label)
          const name = (
            <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-sm font-medium">
              {/* Колір партії — той самий, яким світяться її клавіші на клавіатурі редактора. */}
              {p.lines.length > 1 && <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: lineColor(li) }} aria-hidden="true" />}
              <span className="truncate" title={side ? named : undefined}>
                {named}
              </span>
            </span>
          )
          const volume = (
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={m.volume}
              onChange={(e) => p.setLine(line.label, { volume: Number(e.target.value) })}
              className={`accent-primary ${side ? "block h-4 w-full in-[.nota-touch]:h-6" : "w-24"}`}
              aria-label={t("Гучність: {a}", { a: named })}
              title={side ? t("Гучність: {a}", { a: named }) : undefined}
            />
          )
          return (
            <div key={line.label} className={`flex flex-wrap items-center rounded-xl border ${side ? "gap-1.5 p-1.5" : "gap-2 px-2.5 py-2"} ${m.on ? "border-border bg-background" : "border-dashed border-border bg-muted/40 opacity-70"}`}>
              <button
                type="button"
                className={btn}
                onClick={() => p.setLine(line.label, { on: !m.on })}
                aria-pressed={m.on}
                aria-label={m.on ? t("Вимкнути {a}", { a: named }) : t("Увімкнути {a}", { a: named })}
                title={m.on ? t("Вимкнути") : t("Увімкнути")}
              >
                {m.on ? <Volume2 className="h-4 w-4" aria-hidden="true" /> : <VolumeX className="h-4 w-4" aria-hidden="true" />}
              </button>
              {/* У колонці повзунок гучності — під назвою партії: він довший, а другий рядок лишається інструментові —
                  читається й назва партії («Clarinet in Bb 1-2»), і варіант звуку («Флейта ♪ жива гра»). */}
              {side ? (
                <div className="min-w-0 flex-1">
                  {name}
                  {volume}
                </div>
              ) : (
                name
              )}
              <button
                type="button"
                className={`${btn} ${m.solo ? "border-primary bg-primary/10 text-primary" : ""}`}
                onClick={() => p.setLine(line.label, { solo: !m.solo })}
                aria-pressed={m.solo}
                title={t("Слухати лише цю партію")}
              >
                <Headphones className="h-4 w-4" aria-hidden="true" />
                <span className="@max-md/sound:hidden">{t("Соло")}</span>
              </button>
              <div className={`flex w-full items-center ${side ? "gap-1.5" : "gap-2"}`}>
                {/* Спершу тип, потім інструмент (власник 12.12: один довгий список незручний). */}
                <InstrumentPicker
                  value={m.program}
                  kit={line.kit}
                  kits={line.kit ? "only" : "none"}
                  title={t("Інструмент: {a}", { a: named })}
                  className={side ? "flex-1 in-[.nota-touch]:h-11" : "flex-1"}
                  // Одразу чути, який інструмент обрано, — не треба вмикати гру. Проба — там,
                  // де звучить ця партія (у хорі — цей голос), а не в до першої октави.
                  // Гра йде — новий інструмент чути в самій музиці: проба її лише спинила б.
                  onPick={(program) => {
                    p.setLine(line.label, { program })
                    if (playing || busy) return
                    if (line.kit) void p.tryKit(program)
                    else void p.tryInstrument(program, { staff: line.staff, role: line.role || undefined })
                  }}
                  onTry={(program, kit) => void (kit ? p.tryKit(program) : p.tryInstrument(program, { staff: line.staff, role: line.role || undefined }))}
                />
                <button
                  type="button"
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:text-foreground ${side ? "in-[.nota-touch]:h-11 in-[.nota-touch]:w-11" : ""}`}
                  onClick={() => void (line.kit ? p.tryKit(m.program) : p.tryInstrument(m.program, { staff: line.staff, role: line.role || undefined }))}
                  title={t("Послухати інструмент")}
                  aria-label={t("Послухати інструмент")}
                >
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                </button>
                {!side && volume}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Керування звуком нот цілком: гра, перемотування, темп, тональність, партії.
 *
 * Розкладка — за шириною самої панелі, а не вікна (container query «sound»): та сама панель стоїть і під нотами на всю
 * ширину (партії в кілька стовпців), і вузькою колонкою збоку, і на телефоні.
 */
export function PlayerBar({
  player,
  keyLabel,
  onTranspose,
  transposed,
  compact,
  onOpenInstruments,
  onHide,
}: {
  player: NotaPlayer
  keyLabel?: string
  onTranspose?: (delta: number) => void
  transposed?: number
  compact?: boolean
  onOpenInstruments?: () => void
  /**
   * Панель стоїть колонкою збоку від нот і гортається сама (власник 27.12: «колонку слева, где будут все инструменты и
   * настройки»): «Грати» й перемотування лишаються вгорі колонки. onHide — сховати колонку.
   */
  onHide?: () => void
}) {
  const t = useT()
  const side = !!onHide
  const transport = <PlayerTransport player={player} side={side} />
  const settings = <PlayerSettings player={player} side={side} keyLabel={keyLabel} onTranspose={onTranspose} transposed={transposed} compact={compact} />
  const parts = <PlayerParts player={player} side={side} onOpenInstruments={onOpenInstruments} />
  if (!side)
    return (
      <div className="@container/sound">
        <div className="space-y-3">
          {transport}
          {settings}
          {parts}
        </div>
      </div>
    )
  return (
    <div className="@container/sound">
      <div className="sticky top-0 z-10 space-y-2 rounded-t-2xl border-b border-border bg-card px-3 pb-2.5 pt-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{t("Інструменти й налаштування")}</h2>
          <button
            type="button"
            onClick={onHide}
            className="-mr-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground in-[.nota-touch]:h-11 in-[.nota-touch]:w-11"
            title={t("Сховати колонку — більше місця для нот")}
            aria-label={t("Сховати колонку — більше місця для нот")}
          >
            <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {transport}
      </div>
      <div className="space-y-3 p-3">
        {settings}
        {parts}
      </div>
    </div>
  )
}
