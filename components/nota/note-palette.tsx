"use client"

import { ArrowDown, ArrowUp, ChevronsDown, ChevronsUp, Ellipsis, Hand, Keyboard, Minus, MoveLeft, MoveRight, Piano, Plus, SquareDashed, SquarePlus, Trash2, Type, BookOpen, WrapText } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import { DURATIONS } from "./durations"
import { FlatIcon, NaturalIcon, RestIcon, SharpIcon } from "./glyphs"
import { NoteIcon } from "./note-icon"
import { Divider, Tool, ToolGroup, cx } from "./ui"

const STEP_NAMES = ["до", "ре", "мі", "фа", "соль", "ля", "сі"]
const STEP_LETTERS = ["C", "D", "E", "F", "G", "A", "B"]

export type PaletteActions = {
  chooseDur: (d: string) => void
  toggleDot: () => void
  enterStep: (step: number) => void
  enterRest: () => void
  insertRest: () => void
  /** Посунути ноту раніше (−1) чи пізніше (1) на вибрану тривалість. */
  shift: (dir: 1 | -1) => void
  toggleTie: () => void
  alter: (a: number) => void
  semitone: (d: 1 | -1) => void
  octave: (d: 1 | -1) => void
  voice: (v: number) => void
  /** Прибрати голос, у якому курсор (другий і далі), з такту — разом із нотами. */
  removeVoice: () => void
  remove: () => void
  addMeasure: () => void
  lyrics: () => void
  /** Довідник «Знаки в нотах — коротка нотна грамота». */
  guide: () => void
  togglePiano: () => void
  /** «Рядки як у нотах»: записані переноси рядків — як у книзі (view-prefs.ts). */
  toggleLines: () => void
  toggleMore: () => void
  /** «Сенсорний екран»: увімкнути / вимкнути режим для пальця. */
  toggleTouch: () => void
  /** «Виділяти кілька тактів» — Shift для пальця. */
  toggleRange: () => void
}

/**
 * Головна панель набору: тривалість, ноти «до…сі», пауза, ліга, знаки,
 * висота, голос. Великі кнопки зі значками; клавіша — у підказці й
 * маленькою цифрою в куті. На телефоні видно головне (тривалість, ноти,
 * кілька дій), решта — за кнопкою «Ще», щоб панель не закривала ноти.
 */
export function NotePalette({
  dur,
  dotted,
  inputMode,
  hasSelection,
  voice,
  voices,
  piano,
  lines,
  hasBreaks,
  more,
  touch,
  touchAuto,
  range,
  a,
}: {
  dur: string
  dotted: boolean
  /** true — вибір тривалості для наступної ноти, false — міняє виділену. */
  inputMode: boolean
  hasSelection: boolean
  voice: number
  voices: number
  piano: boolean
  /** Увімкнено «Рядки як у нотах». */
  lines: boolean
  /** У нотах є записані переноси рядків — лише тоді кнопка «Рядки як у нотах» видна. */
  hasBreaks: boolean
  /** Розгорнуто «Ще» (на телефоні). */
  more: boolean
  /** Режим «Сенсорний екран» увімкнено. */
  touch: boolean
  /** …і він увімкнений чи вимкнений сам (за екраном), а не людиною. */
  touchAuto: boolean
  /** Увімкнено «Виділяти кілька тактів». */
  range: boolean
  a: PaletteActions
}) {
  const t = useT()
  const extra = more ? "" : "max-lg:hidden"
  const lbl = (s: string) => (
    <span className="max-lg:sr-only">{s}</span>
  )
  return (
    <div className="flex flex-wrap items-end gap-x-2 gap-y-2">
      <ToolGroup label={inputMode ? t("Тривалість наступної ноти") : t("Тривалість виділеної")} className="max-lg:w-full [&>span]:hidden">
        {DURATIONS.map((x) => (
          <Tool key={x.d} label={t(x.label)} hint={t("клавіша {a}", { a: x.key })} badge={x.key} active={dur === x.d} onClick={() => a.chooseDur(x.d)}>
            <NoteIcon base={Number(x.d)} />
          </Tool>
        ))}
        <Tool label={t("Крапка")} hint={t("клавіша «.»")} active={dotted} onClick={a.toggleDot} className="text-2xl leading-none">
          ·
        </Tool>
        <Tool label={t("Ліга між однаковими нотами")} hint={t("клавіша T")} disabled={!hasSelection} onClick={a.toggleTie} className="text-lg lg:hidden">
          ⁀
        </Tool>
      </ToolGroup>

      <Divider />

      <ToolGroup label={t("Нота")} className="max-lg:w-full [&>span]:hidden">
        {STEP_NAMES.map((name, step) => (
          <Tool key={name} label={t(name)} hint={t("клавіша {a}", { a: STEP_LETTERS[step] })} disabled={!hasSelection} onClick={() => a.enterStep(step)} className="min-w-11 px-2 max-lg:min-w-0 max-lg:flex-1">
            {t(name)}
          </Tool>
        ))}
        <Tool label={t("Пауза")} hint={t("клавіша 0")} disabled={!hasSelection} onClick={a.enterRest} className="px-2">
          <RestIcon />
        </Tool>
        <Tool label={t("Вставити паузу")} hint={t("Shift+0: пауза перед виділеною нотою, наступні ноти посуваються")} disabled={!hasSelection} onClick={a.insertRest} className="px-2">
          <span className="inline-flex items-center gap-0.5">
            <span aria-hidden="true" className="text-xs font-semibold leading-none">+</span>
            <RestIcon />
          </span>
        </Tool>
        <Tool label={t("Раніше")} hint={t("Alt+←: посунути ноту раніше на вибрану тривалість (місце — з паузи перед нею). Ноту можна й перетягнути: вліво-вправо — час, угору-вниз — висота")} disabled={!hasSelection} onClick={() => a.shift(-1)} className="gap-1 px-2">
          <MoveLeft className="h-4 w-4" aria-hidden="true" />
          <span className="text-sm">{t("Раніше")}</span>
        </Tool>
        <Tool label={t("Пізніше")} hint={t("Alt+→: посунути ноту пізніше на вибрану тривалість (місце — з паузи за нею чи в кінці такту). Ноту можна й перетягнути: вліво-вправо — час, угору-вниз — висота")} disabled={!hasSelection} onClick={() => a.shift(1)} className="gap-1 px-2">
          <span className="text-sm">{t("Пізніше")}</span>
          <MoveRight className="h-4 w-4" aria-hidden="true" />
        </Tool>
      </ToolGroup>

      <Divider />

      <ToolGroup label={t("Висота")} className={cx(extra, "max-lg:w-full [&>span]:hidden")}>
        <Tool label={t("Дієз")} disabled={!hasSelection} onClick={() => a.alter(1)}>
          <SharpIcon />
        </Tool>
        <Tool label={t("Бемоль")} disabled={!hasSelection} onClick={() => a.alter(-1)}>
          <FlatIcon />
        </Tool>
        <Tool label={t("Бекар")} disabled={!hasSelection} onClick={() => a.alter(0)}>
          <NaturalIcon />
        </Tool>
        <Tool label={t("На півтон вище")} hint="↑" disabled={!hasSelection} onClick={() => a.semitone(1)}>
          <ArrowUp className="h-4 w-4" aria-hidden="true" />
        </Tool>
        <Tool label={t("На півтон нижче")} hint="↓" disabled={!hasSelection} onClick={() => a.semitone(-1)}>
          <ArrowDown className="h-4 w-4" aria-hidden="true" />
        </Tool>
        <Tool label={t("На октаву вище")} hint="Ctrl + ↑" disabled={!hasSelection} onClick={() => a.octave(1)}>
          <ChevronsUp className="h-4 w-4" aria-hidden="true" />
        </Tool>
        <Tool label={t("На октаву нижче")} hint="Ctrl + ↓" disabled={!hasSelection} onClick={() => a.octave(-1)}>
          <ChevronsDown className="h-4 w-4" aria-hidden="true" />
        </Tool>
      </ToolGroup>

      <Divider />

      <ToolGroup label={t("Голос і такт")} className={cx(extra, "max-lg:w-full [&>span]:hidden")}>
        <Tool label={t("Ліга між однаковими нотами")} hint={t("клавіша T")} disabled={!hasSelection} onClick={a.toggleTie} className="text-lg max-lg:hidden">
          ⁀
        </Tool>
        {Array.from({ length: Math.min(4, voices + 1) }, (_, v) => (
          <Tool
            key={v}
            label={v >= voices ? t("Додати голос у цей такт") : t("Голос {a}", { a: v + 1 })}
            disabled={!hasSelection}
            active={v === voice && v < voices}
            onClick={() => a.voice(v)}
            className="min-w-9 px-2 text-sm"
          >
            {v >= voices ? <Plus className="h-3.5 w-3.5" aria-hidden="true" /> : null}
            {v >= voices ? t("голос") : v + 1}
          </Tool>
        ))}
        {/* Голос, доданий не туди, — прибрати (досі — лише відміною). Видно, коли курсор у другому голосі й далі. */}
        {voice > 0 && voice < voices && (
          <Tool label={t("Прибрати голос {a} у цьому такті — його ноти зникнуть", { a: voice + 1 })} disabled={!hasSelection} onClick={a.removeVoice} className="min-w-9 px-2 text-sm">
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
            {t("голос")}
          </Tool>
        )}
        <Tool label={t("Додати такт")} onClick={a.addMeasure}>
          <SquarePlus className="h-4 w-4" aria-hidden="true" />
        </Tool>
      </ToolGroup>

      {/* flex-wrap: у режимі «Сенсорний екран» кнопок більше й вони ширші — на телефоні рядок переноситься, а не
          розтягує сторінку. */}
      <div className="flex flex-wrap items-center gap-1 max-lg:w-full">
        <Tool label={t("Слова під ноту")} hint={t("клавіша L")} disabled={!hasSelection} onClick={a.lyrics}>
          <Type className="h-4 w-4" aria-hidden="true" />
          {lbl(t("Слова"))}
        </Tool>
        <Tool label={t("Видалити")} hint="Delete" disabled={!hasSelection} onClick={a.remove}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Tool>
        {/* Shift для пальця: дотик до першого, потім до останнього такту — виділено кілька тактів (копіювати,
            очистити, видалити — у меню довгим натиском). На виду лише в режимі «Сенсорний екран». */}
        {touch && (
          <Tool
            label={
              range
                ? t("Виділяти кілька тактів: увімкнено — торкніться першого, потім останнього такту (як Shift). Натисніть, щоб вимкнути")
                : t("Виділяти кілька тактів: торкніться першого, потім останнього такту (як Shift + натиск)")
            }
            active={range}
            onClick={a.toggleRange}
          >
            <SquareDashed className="h-4 w-4" aria-hidden="true" />
            {lbl(t("Такти"))}
          </Tool>
        )}
        <Tool label={t("Знаки в нотах — коротка нотна грамота")} onClick={a.guide}>
          <BookOpen className="h-4 w-4" aria-hidden="true" />
          {lbl(t("Знаки"))}
        </Tool>
        <Tool label={piano ? t("Сховати клавіатуру фортепіано") : t("Показати клавіатуру фортепіано")} active={piano} onClick={a.togglePiano}>
          <Piano className="h-4 w-4" aria-hidden="true" />
        </Tool>
        {hasBreaks && (
          <Tool
            label={lines ? t("Рядки як у нотах: увімкнено — переноси рядків такі, як записано в нотах (як у книзі). Вимкнути — рядки під ширину екрана") : t("Рядки як у нотах: показати переноси рядків так, як записано в нотах (як у книзі)")}
            active={lines}
            onClick={a.toggleLines}
          >
            <WrapText className="h-4 w-4" aria-hidden="true" />
            {lbl(t("Рядки як у нотах"))}
          </Tool>
        )}
        {/* Вимикач режиму для пальця — на виду (власник: кожне «само» — з вимикачем там само). */}
        <Tool
          label={
            touch
              ? touchAuto
                ? t("Сенсорний екран: увімкнено само, бо екран сенсорний — більші кнопки й меню, виділення тактів і акорди без Shift. Натисніть, щоб вимкнути")
                : t("Сенсорний екран: увімкнено — більші кнопки й меню, виділення тактів і акорди без Shift. Натисніть, щоб вимкнути")
              : t("Сенсорний екран: вимкнено — увімкнути більші кнопки й меню для пальця")
          }
          active={touch}
          onClick={a.toggleTouch}
        >
          <Hand className="h-4 w-4" aria-hidden="true" />
          {lbl(t("Сенсорний екран"))}
        </Tool>
        <Tool label={more ? t("Менше кнопок") : t("Ще: знаки, висота, голоси")} active={more} onClick={a.toggleMore} className="lg:hidden">
          <Ellipsis className="h-4 w-4" aria-hidden="true" />
          <span className="text-sm">{t("Ще")}</span>
        </Tool>
      </div>
      <span className={cx("ml-auto hidden items-center gap-1.5 self-end pb-2 text-xs text-muted-foreground 2xl:flex")}>
        <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
        {t("Набирайте й з клавіатури: C D E F G A B")}
      </span>
    </div>
  )
}
