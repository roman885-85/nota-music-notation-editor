"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { AlertTriangle, Download, FileMusic, FilePlus2, FolderOpen, Loader2, Menu as MenuIcon, MousePointerClick, Music, Pause, Play, Printer, Redo2, Save, SlidersHorizontal, Square, Trash2, Type, Undo2, ZoomIn, ZoomOut, Clapperboard, X } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import * as E from "@/lib/nota/edit"
import { eventAt, eventId, measureContexts, noteId, parseEventId, staffOwner, type EventPath } from "@/lib/nota/score"
import { keyTitle, midiOf, parsePitch, type Pitch } from "@/lib/nota/music"
import { previewKeys } from "@/lib/nota/midi"
import { transposeBySemitones, docKey } from "@/lib/nota/transpose"
import { stringifyNota, parseNota } from "@/lib/nota/nota-json"
import type { NotaDoc, NotaPart } from "@/lib/nota/types"
import { ScoreView, type NoteDrag, type ScoreContext } from "./score-view"
import { ScoreMenu } from "./score-menu"
import { NotationGuide } from "./notation-guide"
import { LessonsDialog } from "./lessons-guide"
import { hasLineBreaks, useLinesPref } from "./view-prefs"
import { buildScoreMenu } from "./score-menu-entries"
import { parseSign } from "@/lib/nota/score-signs"
import { PlayerBar } from "./player-bar"
import { playCursor } from "./play-cursor"
import { useNotaPlayer } from "./use-nota-player"
import { downloadAudio, openTime, type ExportKind } from "./file-io"
import type { AudioFormat } from "@/lib/nota/audio-export"
import { EditorHints } from "./editor-hints"
import { DURATIONS } from "./durations"
import { NotePalette } from "./note-palette"
import { SoundingPiano } from "./sounding-piano"
import { fretOnString, frettedKind, shiftString, withGuitarTab } from "@/lib/nota/guitar"
import { Inspector } from "./inspector"
import { GuitarPanel, NotationViewSwitch } from "./guitar-panel"
import { DrumPad } from "./drum-pad"
import { drumKey, kitKey } from "@/lib/nota/drums"
import { ReviewPanel } from "./review-panel"
import type { ReviewItem } from "@/lib/nota/omr-agree"
import { VerseTextDialog } from "./lyrics-editor"
import { NewScoreDialog } from "./new-score-dialog"
import { InstrumentDemo } from "./instrument-demo"
import { MissingSounds } from "./missing-sounds"
import { ScanProgress } from "./scan-progress"
import { Preparing } from "./preparing"
import { SCAN_CANCELLED, SCAN_RE, onScanStatus, openedNotice, type ScanStatus } from "./recognize"
import { useSiteTop } from "./site-top"
import { useTouchDetected, useTouchHints } from "./touch-ui"
import { webHost, type EditorCommand, type EditorHost, type OpenedFile } from "./host"
import { Menu, cx, primaryButton, secondaryButton } from "./ui"

const DRAFT_KEY = "nota:draft:v1"
const PREFS_KEY = "nota:prefs:v1"
const LETTER_STEP: Record<string, number> = { c: 0, d: 1, e: 2, f: 3, g: 4, a: 5, b: 6, h: 6 }

export type EditorProps = {
  /** Партитура, з якої почати (інакше — чернетка чи нова). */
  initial?: NotaDoc | null
  /** Зберегти на сайт (адмінка). */
  onSave?: (doc: NotaDoc) => Promise<void>
  /** Підпис біля кнопки збереження. */
  saveLabel?: string
  /** Не тримати чернетку в браузері (редагування нот із сайту). */
  noDraft?: boolean
  /** Де працює редактор: сайт (типово) чи програма на комп'ютері. */
  host?: EditorHost
  /** Одразу відкрити вікно шаблонів (нове вікно програми «Нові ноти»). */
  startDialog?: "new"
  /** Ноти вже мають незбережені зміни (відновлені після збою). */
  startDirty?: boolean
  /** Повідомлення одразу після відкриття. */
  notice?: { text: string; bad?: boolean; long?: boolean; keep?: boolean }
  /** Такти «перевірити» з журналу твору (lib/nota/omr-agree.ts reviewMeasures) — панель над нотами. */
  review?: ReviewItem[]
  /** Ключ сховища браузера для позначок «перевірено» (напр. nota:review:<id>). */
  reviewKey?: string
}

/**
 * fretboard: гриф у зоні набору (гітарні ноти); немає — показано. touch: режим «Сенсорний екран», вибраний людиною;
 * немає — сам, за екраном (touch-ui.ts). sound: колонка «Інструменти й налаштування» ліворуч; немає — показано.
 */
type Prefs = { piano: boolean; zoom: number; fretboard?: boolean; touch?: boolean; sound?: boolean }

/** Від якої ширини редактора, пікселі, колонка «Інструменти й налаштування» стоїть поряд із нотами (їм лишається щонайменше 550), а не поверх них. */
const SOUND_COLUMN_FROM = 1200

/**
 * Коліщатко над колонкою гортає лише її. Коли в ній гортати нічого (партій мало), overscroll-behavior не діє, і браузер
 * відводив би сторінку від нот — разом із рискою місця гри.
 */
function keepWheel(column: HTMLElement | null) {
  if (!column) return
  const stop = (e: WheelEvent) => {
    if (!e.ctrlKey) e.preventDefault()
  }
  // Слухач — лише на короткій колонці: з ним гортання чекало б на роботу сторінки.
  const ro = new ResizeObserver(() => {
    if (column.scrollHeight > column.clientHeight) column.removeEventListener("wheel", stop)
    else column.addEventListener("wheel", stop, { passive: false })
  })
  ro.observe(column)
  for (const part of column.children) ro.observe(part)
  return () => {
    ro.disconnect()
    column.removeEventListener("wheel", stop)
  }
}

function readPrefs(): Prefs {
  // Клавіатура фортепіано типово — лише на широкому екрані (на телефоні — за кнопкою).
  const base: Prefs = { piano: window.innerWidth >= 1024, zoom: 100 }
  try {
    const raw = window.localStorage.getItem(PREFS_KEY)
    if (raw) return { ...base, ...JSON.parse(raw) }
  } catch {
    /* немає доступу до сховища */
  }
  return base
}

function isEmptyDoc(doc: NotaDoc): boolean {
  return doc.measures.every((m) => m.s.every((sm) => sm.v.every((v) => v.every((e) => !("tup" in e) && "r" in e))))
}

export function NotaEditor({ initial, onSave, saveLabel, noDraft, host = webHost, startDialog, startDirty, notice, review, reviewKey }: EditorProps) {
  const t = useT()
  const [history, setHistory] = useState<E.History>(() => E.historyOf(initial ? withGuitarTab(initial) : E.newScore({ template: "choir", measures: 16 }), { path: { m: 0, s: 0, v: 0, i: 0 } }))
  const doc = history.present.doc
  const sel = history.present.sel
  const [dur, setDur] = useState("4")
  const [dotted, setDotted] = useState(false)
  /** true — курсор набору (наступна нота стане тут), false — виділена наявна нота. */
  const [inputMode, setInputMode] = useState(true)
  const [prefs, setPrefs] = useState<Prefs>({ piano: true, zoom: 100 })
  // «Рядки як у нотах» (власник 26.11, варіант 2) — спільний з «Інтерактивними нотами» вибір (view-prefs.ts).
  const [lines, setLines] = useLinesPref()
  const linesRef = useRef(lines)
  linesRef.current = lines
  const [clip, setClip] = useState<E.Clip | null>(null)
  const [toast, setToast] = useState<{ text: string; bad?: boolean; long?: boolean; keep?: boolean } | null>(notice ?? null)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(!!startDirty)
  const [focusVerse, setFocusVerse] = useState<number | null>(null)
  const [dialog, setDialog] = useState<"new" | "verses" | "instruments" | "guide" | "lessons" | null>(startDialog ?? null)
  /** Довідник знаків: на якому знаку відкрити (з контекстного меню). */
  const [guideTopic, setGuideTopic] = useState<string | null>(null)
  const openGuide = useCallback((topic?: string) => {
    setGuideTopic(topic ?? null)
    setDialog("guide")
  }, [])
  const [dropping, setDropping] = useState(false)
  const [scan, setScan] = useState<ScanStatus | null>(null)
  useEffect(() => onScanStatus(setScan), [])
  /** На телефоні: розгорнута панель («Ще»). */
  const [more, setMore] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const player = useNotaPlayer(doc)
  // «Готуємо ноти…»: читання файлу й малювання — однією смужкою. Вікно, відкрите файлом, показує її з першої миті.
  const [preparing] = useState(() => {
    const p = new Preparing()
    if (host.opening && !SCAN_RE.test(host.opening.name)) p.read(openTime(host.opening.name, host.opening.size))
    return p
  })
  const reading = useSyncExternalStore(preparing.subscribe, preparing.reading, () => false)
  /** Котрі це ноти в цьому вікні: інші — малюються з чистого аркуша (key у ScoreView), а не поверх попередніх. */
  const [opened, setOpened] = useState(0)
  const ctx = useMemo(() => measureContexts(doc), [doc])
  const histRef = useRef(history)
  // Пояснення правки (E.EditResult.hint) — показується підказкою після того, як правка лягла.
  const hintRef = useRef<string | null>(null)
  histRef.current = history

  // До показу (layout-ефект): клавіатура й колонка не блимають, коли їх сховано.
  useLayoutEffect(() => setPrefs(readPrefs()), [])
  // Інше вікно програми (чи вкладка браузера) змінило вигляд — і тут так само (напр. «Сенсорний екран»).
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === PREFS_KEY && setPrefs(readPrefs())
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])
  // ── Сенсорний екран (власник 29.11): сам, коли екран сенсорний; вимикач — у панелі й у меню «Перегляд» ──
  const touchDetected = useTouchDetected()
  const touchOn = prefs.touch ?? touchDetected
  const touchAuto = prefs.touch === undefined
  // До показу (layout-ефект): кнопки одразу потрібного розміру, без стрибка.
  useLayoutEffect(() => {
    const root = document.documentElement
    root.classList.toggle("nota-touch", touchOn)
    return () => root.classList.remove("nota-touch")
  }, [touchOn])
  /** «Виділяти кілька тактів» (Shift для пальця); fresh — наступний дотик лише починає виділення. */
  const [rangeMode, setRangeMode] = useState(false)
  const rangeFresh = useRef(false)
  /** «у ту саму долю» біля клавіатури фортепіано: клавіша — в акорд до попередньої ноти (як Shift). */
  const [pianoStack, setPianoStack] = useState(false)
  const [touchHint, hideTouchHint] = useTouchHints(rootRef)
  const savePrefs = (next: Prefs) => {
    setPrefs(next)
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(next))
    } catch {
      /* не запам'ятаємо */
    }
  }
  /** Вимикач «Сенсорний екран»: вибір людини запам'ятовується й більше не залежить від того, що бачить «само». */
  const toggleTouch = () => {
    const next = !touchOn
    savePrefs({ ...prefs, touch: next })
    if (!next) setRangeMode(false)
  }

  // ── Колонка «Інструменти й налаштування» ліворуч (власник 27.12: «при проигрывании партитуры очень сложно спуститься
  // вниз к инструментам и настройкам, так как вместо этого листается партитура»). Де на неї є місце — стоїть поряд із
  // нотами; у вужчому вікні кнопка вгорі відкриває її поверх нот, а без неї програвач, як і був, під нотами.
  const [wide, setWide] = useState(false)
  const [overScore, setOverScore] = useState(false)
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const measure = () => setWide(root.clientWidth >= SOUND_COLUMN_FROM)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(root)
    return () => ro.disconnect()
  }, [])
  const soundOpen = wide ? prefs.sound !== false : overScore
  const toggleSound = () => (wide ? savePrefs({ ...prefs, sound: !soundOpen }) : setOverScore(!soundOpen))

  const say = useCallback((text: string, bad = false, long = false) => setToast({ text, bad, long }), [])
  // Файл не відкрився: повідомлення лишається, доки його не закриють, — розпізнавання триває хвилинами, і людина
  // могла відійти (власник 13.12: «після розпізнавання не відкривається» — причину було видно лише 7 секунд).
  const [unopened, setUnopened] = useState(0)
  const openFailed = useCallback(
    (reason: string) => {
      setUnopened((n) => n + 1)
      // Розпізнавання людина спинила сама — це не помилка.
      if (reason === SCAN_CANCELLED) return say(t(reason))
      setToast({ text: t("Не вдалося відкрити файл: {a}", { a: t(reason) }), bad: true, keep: true })
    },
    [say, t],
  )
  // ноти щойно відкритого файлу: звідки вони (PDF за набором чи розпізнано зі скану — тоді довше на екрані). Кажемо,
  // коли їх видно: велика партитура малюється секундами, і «Відкрито» раніше за ноти збивало з пантелику.
  const openedRef = useRef<{ text: string; long?: boolean } | null>(null)
  const sayOpened = useCallback(() => {
    const n = openedRef.current
    openedRef.current = null
    if (n) say(n.text, false, !!n.long)
  }, [say])
  useEffect(() => {
    if (!toast || toast.keep) return
    const timer = setTimeout(() => setToast(null), toast.bad || toast.long ? 7000 : 3500)
    return () => clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    const hint = hintRef.current
    if (!hint) return
    hintRef.current = null
    setToast({ text: t(hint) })
  }, [history, t])

  // Прилиплі панелі — під шапкою сайту (її висота залежить від налаштувань), у програмі — від самого верху.
  useSiteTop(rootRef)

  // Панель «Властивості» на комп'ютері прилипає під панеллю набору. Раніше обидві прилипали на тій самій висоті, і верх
  // «Властивостей» (з гітарним рядом «Позначок») ховався за клавіатурою чи грифом; гриф займає пів вікна, тож туди не
  // діставала й прокрутка (знайдено 26.11, гітарні уроки). Висота панелі набору міняється (гриф, «ще кнопок»).
  // Верхня смуга теж: у вузькому вікні й у режимі «Сенсорний екран» вона буває у два рядки. Що з цього — nota.css.
  const inputZoneRef = useRef<HTMLDivElement>(null)
  const topBarRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = rootRef.current
    const zone = inputZoneRef.current
    const bar = topBarRef.current
    if (!root || !zone || !bar || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(() => {
      root.style.setProperty("--nota-input", `${Math.round(zone.getBoundingClientRect().height + 8)}px`)
      root.style.setProperty("--nota-bar", `${Math.round(bar.getBoundingClientRect().height)}px`)
    })
    ro.observe(zone)
    ro.observe(bar)
    return () => ro.disconnect()
  }, [])

  // Чернетка в браузері: відновити й зберігати.
  useEffect(() => {
    if (initial || noDraft) return
    try {
      const raw = window.localStorage.getItem(DRAFT_KEY)
      if (raw) setHistory(E.historyOf(parseNota(raw), { path: { m: 0, s: 0, v: 0, i: 0 } }))
    } catch {
      /* пошкоджена чернетка — починаємо з нової */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (noDraft) return
    const timer = setTimeout(() => {
      try {
        window.localStorage.setItem(DRAFT_KEY, stringifyNota(doc))
      } catch {
        /* приватне вікно */
      }
    }, 800)
    return () => clearTimeout(timer)
  }, [doc, noDraft])

  const empty = useMemo(() => isEmptyDoc(doc), [doc])
  useEffect(() => {
    host.setState?.({ dirty, title: doc.meta.title, empty, touch: touchOn })
    // unopened: файл не відкрився чи розпізнавання спинили — порожнє вікно лишилось порожнім, наступний файл — у нього.
  }, [dirty, doc.meta.title, empty, host, touchOn, unopened])
  // Запасна копія незбережених нот (програма відновить їх після збою).
  useEffect(() => {
    if (!host.autosave) return
    const timer = setTimeout(() => host.autosave?.(dirty ? doc : null), dirty ? 1500 : 0)
    return () => clearTimeout(timer)
  }, [doc, dirty, host])

  const apply = useCallback((fn: (d: NotaDoc, s: E.Selection | null) => E.EditResult | NotaDoc, keepInput?: boolean) => {
    setHistory((h) => {
      const r = fn(h.present.doc, h.present.sel)
      const res: E.EditResult = "doc" in r && "sel" in r ? (r as E.EditResult) : { doc: r as NotaDoc, sel: h.present.sel }
      if (res.hint) hintRef.current = res.hint
      // Новий перенос рядка при вимкнених «Рядках як у нотах» на екрані не видно — підказати, де кнопка.
      else if (!linesRef.current && breakCount(res.doc) > breakCount(h.present.doc)) hintRef.current = "Новий рядок записано. Щоб бачити рядки так, як записано в нотах, — кнопка «Рядки як у нотах» на панелі набору."
      if (res.doc !== h.present.doc) setDirty(true)
      return E.commit(h, res)
    })
    if (keepInput !== undefined) setInputMode(keepInput)
  }, [])

  const select = useCallback((s: E.Selection | null, input = false) => {
    setHistory((h) => ({ ...h, present: { doc: h.present.doc, sel: s } }))
    setInputMode(input)
  }, [])

  const undo = useCallback(() => setHistory((h) => E.undo(h)), [])
  const redo = useCallback(() => setHistory((h) => E.redo(h)), [])

  const curDur = dotted ? `${dur}.` : dur
  const selEvent = sel && !sel.after ? eventAt(doc, sel.path) : undefined
  const selStaff = sel?.path.s ?? 0
  const selVoice = sel?.path.v ?? 0

  /**
   * Проба нот при введенні: звучить те, що заграє програвач (previewKeys), — контрабас і
   * бас-гітари октавою нижче запису (NotaPart.sounds), а не записана висота, і тим
   * інструментом, що вибрано в мікшері для цього рядка (а не лише в нотах). at — чиї це ноти:
   * натиск на ноту іншого нотоносця грає вже його (виділення в стані ще старе).
   */
  const mixPrograms = useMemo(() => Object.fromEntries(Object.entries(player.mix).map(([label, m]) => [label, m.program])), [player.mix])
  const playPitches = useCallback(
    (ps: Pitch[], at?: { doc: NotaDoc; staff: number; voice: number }) => {
      const p = previewKeys(at?.doc ?? doc, at?.staff ?? selStaff, ps, mixPrograms, at?.voice ?? selVoice)
      return player.preview(p.keys, p.program, p.kit)
    },
    [player, doc, selStaff, selVoice, mixPrograms],
  )

  const playSel = useCallback(
    (d: NotaDoc, s: E.Selection | null) => {
      if (!s) return
      const e = eventAt(d, s.path)
      if (e && "n" in e)
        playPitches(
          (s.note !== undefined ? [e.n[s.note]] : e.n).map((x) => parsePitch(x)).filter((x): x is Pitch => !!x),
          { doc: d, staff: s.path.s, voice: s.path.v },
        )
    },
    [playPitches],
  )

  /** Звук виділеного після правки (коли React уже оновив партитуру). */
  const playAfter = useCallback(() => {
    setTimeout(() => playSel(histRef.current.present.doc, histRef.current.present.sel), 0)
  }, [playSel])

  /**
   * Ввести ноту певної висоти (клавіатура фортепіано) або додати до акорду.
   * Виділена наявна нота (не курсор набору) лише міняє висоту — тривалість,
   * слова й позначки лишаються, курсор не йде далі.
   */
  /**
   * Нота в акорд (Shift з літерою чи клавішею фортепіано, Shift чи «у ту саму долю» на грифі): під час набору — до
   * щойно введеної ноти (перед курсором), курсор лишається на місці; інакше — до виділеної. Раніше під час набору
   * така нота ставала на курсор, тобто на наступну долю, а не в акорд (знайдено 26.11, гітарні уроки). strNo —
   * струна, по якій клацнули на грифі. false — додавати нема до чого (на початку чи після паузи): звичайний набір.
   */
  const addChordNote = useCallback(
    (p: Pitch, strNo?: number): boolean => {
      if (!sel) return false
      const typing = inputMode || !!sel.after
      const target = typing ? (sel.after ? sel.path : E.prevPath(doc, sel.path)) : sel.path
      const ev = target ? eventAt(doc, target) : undefined
      if (!target || !ev || !("n" in ev)) return false
      apply((d, s) => {
        const r = E.addToChord(d, { path: target }, p, strNo)
        const chord = eventAt(r.doc, target)
        if (chord && "n" in chord) setTimeout(() => playPitches(chord.n.map((x) => parsePitch(x)!).filter(Boolean), { doc: r.doc, staff: target.s, voice: target.v }), 0)
        return typing ? { doc: r.doc, sel: s ?? sel } : r
      })
      return true
    },
    [sel, doc, inputMode, apply, playPitches],
  )

  const enterPitch = useCallback(
    (p: Pitch, chord = false) => {
      if (!sel) return
      if (chord && addChordNote(p)) return
      if (!inputMode && selEvent && "n" in selEvent)
        apply((d, s) => {
          const e = eventAt(d, s!.path)
          if (!e || !("n" in e)) return d
          return { doc: E.enter(d, { path: s!.path }, [p], { dur: e.d }).doc, sel: s }
        })
      else apply((d, s) => E.enter(d, s!, [p], { dur: curDur }), true)
      playPitches([p])
    },
    [sel, selEvent, inputMode, apply, curDur, playPitches, addChordNote],
  )

  /** Ввести ноту ступенем (0 — до … 6 — сі): октава найближча до попередньої ноти. */
  const enterStep = useCallback(
    (step: number, chord = false) => {
      if (!sel) return
      if (chord) {
        // Акорд — до щойно введеної ноти (під час набору) чи до виділеної; нова нота — над верхньою.
        const at = inputMode || sel.after ? (sel.after ? sel.path : E.prevPath(doc, sel.path)) : sel.path
        const base = at ? eventAt(doc, at) : undefined
        if (at && base && "n" in base) {
          const top = parsePitch(base.n[base.n.length - 1])
          const p = E.pitchNear(step, ctx[at.m].key, top)
          if (top && p.octave * 7 + p.step <= top.octave * 7 + top.step) p.octave++
          enterPitch(p, true)
          return
        }
      }
      // Виділена наявна нота — нова висота найближча до її теперішньої.
      if (!inputMode && selEvent && "n" in selEvent) {
        const cur = parsePitch(selEvent.n[0])
        enterPitch(E.pitchNear(step, ctx[sel.path.m].key, cur))
        return
      }
      apply((d, s) => {
        const r = E.enterStep(d, s!, step, { dur: curDur })
        const at = s!.after ? (E.prevPath(r.doc, r.sel!.path) ?? r.sel!.path) : s!.path
        const entered = eventAt(r.doc, at)
        if (entered && "n" in entered) setTimeout(() => playPitches(entered.n.map((x) => parsePitch(x)!).filter(Boolean), { doc: r.doc, staff: at.s, voice: at.v }), 0)
        return r
      }, true)
    },
    [sel, selEvent, inputMode, apply, curDur, ctx, enterPitch, playPitches, doc],
  )

  const enterRest = useCallback(() => {
    if (!sel) return
    apply((d, s) => E.enter(d, s!, [], { dur: curDur, rest: true }), true)
  }, [sel, apply, curDur])

  /** Вставити паузу перед виділеним (Shift+0): ноти посуваються, місце — з тиші в кінці такту. */
  const insertRest = useCallback(() => {
    if (!sel) return
    apply((d, s) => (s ? E.insertRest(d, s, curDur) : d))
  }, [sel, apply, curDur])

  /** Посунути ноту раніше / пізніше на вибрану тривалість (Alt+← / Alt+→, кнопки «Раніше» / «Пізніше»). */
  const shift = useCallback(
    (dir: 1 | -1) => {
      if (!sel) return
      apply((d, s) => (s ? E.shiftNote(d, s, curDur, dir) : d), false)
    },
    [sel, apply, curDur],
  )

  /**
   * Перетягнута нота (власник 25.11: «перетягувати ноти по нотному стану: після розпізнавання вони стоять не на
   * своєму місці й грають раніше чи пізніше»): угору-вниз — висота по ступенях гами; вліво-вправо — нота стає туди,
   * де в тому самому такті починається інша подія (будь-якого нотоносця) — так її вирівнюють під інші голоси.
   */
  const onNoteDrag = useCallback(
    (d: NoteDrag) => {
      const hit = parseEventId(d.id)
      if (!hit) return
      if (d.axis === "y") {
        const s: E.Selection = { path: hit.path, ...(hit.note !== undefined ? { note: hit.note } : {}) }
        apply((doc0) => ({ ...E.diatonic(doc0, s, d.steps), sel: s }), false)
        playAfter()
        return
      }
      const target = parseEventId(d.target)
      if (!target) return
      apply((doc0) => E.moveToOnset(doc0, { path: hit.path }, E.onsetOf(doc0, target.path)), false)
    },
    [apply, playAfter],
  )

  const chooseDur = useCallback(
    (d: string) => {
      setDur(d)
      if (!inputMode && sel && selEvent) apply((doc0, s) => E.setDuration(doc0, s!, dotted ? `${d}.` : d))
    },
    [inputMode, sel, selEvent, apply, dotted],
  )

  const toggleDot = useCallback(() => {
    // Виділена нота (не набір): крапка — лише їй, як у MuseScore; набір далі — без крапки, як і був. Раніше
    // перемикалась і крапка набору: після крапки на одній ноті всі наступні ноти й паузи ставали з крапкою.
    if (!inputMode && sel && !sel.after) {
      apply((d, s) => E.toggleDot(d, s!))
      return
    }
    setDotted((x) => !x)
  }, [inputMode, sel, apply])

  const move = useCallback(
    (dir: 1 | -1, measure = false) => {
      if (!sel) return
      let p: EventPath | null
      if (measure) {
        const m = Math.max(0, Math.min(doc.measures.length - 1, sel.path.m + dir))
        p = { m, s: sel.path.s, v: 0, i: 0 }
      } else p = dir > 0 ? E.nextPath(doc, sel.path, ctx) : E.prevPath(doc, sel.path, ctx)
      if (p) select({ path: p }, inputMode)
    },
    [sel, doc, ctx, select, inputMode],
  )

  const copy = useCallback(() => {
    if (!sel) return
    setClip(sel.range ? E.copyMeasures(doc, sel.range[0], sel.range[1]) : E.copyEvents(doc, sel.path, sel.path))
    say(sel.range ? t("Скопійовано тактів: {a}", { a: sel.range[1] - sel.range[0] + 1 }) : t("Скопійовано"))
  }, [sel, doc, t, say])

  const paste = useCallback(() => {
    if (!sel || !clip) return
    apply((d, s) => E.paste(d, s!, clip), true)
  }, [sel, clip, apply])

  const voiceTo = useCallback(
    (v: number) => {
      if (!sel) return
      const voices = doc.measures[sel.path.m]?.s[sel.path.s]?.v.length ?? 1
      if (v >= voices) apply((d, s) => E.addVoice(d, s!.path.m, s!.path.s), true)
      else select({ path: E.voicePath(doc, sel.path, v, ctx) }, true)
    },
    [sel, doc, ctx, apply, select],
  )

  // ── Файли ──
  // Alt+цифри ладу: дві цифри поспіль (≤ 0,8 с) — двозначний лад.
  const fretKeys = useRef({ at: 0, v: "" })
  // Перехід до такту «перевірити»: перша подія такту на цьому нотоносці, ноти — у вікно.
  const jumpToReview = useCallback(
    (item: ReviewItem) => {
      const m = Math.max(0, Math.min(item.m, doc.measures.length - 1))
      const staff = Math.max(0, Math.min(item.staff, (doc.measures[m]?.s.length ?? 1) - 1))
      const v = Math.max(0, doc.measures[m]?.s[staff]?.v.findIndex((x) => x.length > 0) ?? 0)
      select({ path: { m, s: staff, v, i: 0 } })
      window.setTimeout(() => document.querySelector(".nota-sel")?.scrollIntoView({ block: "center", behavior: "smooth" }), 120)
    },
    [doc, select],
  )
  // Гітара чи бас у нотах — у зоні набору гриф замість клавіатури фортепіано, на верхній смузі — вид нот.
  // Вибрано ноту ударної партії — у зоні набору замість клавіатури стоїть набір ударних.
  const selPart = sel ? doc.parts[staffOwner(doc, sel.path.s).part] : undefined
  const kitPart = selPart?.kit ? selPart : !sel && doc.parts.length === 1 && doc.parts[0].kit ? doc.parts[0] : undefined
  const hasGuitar = useMemo(() => doc.parts.some((p) => !p.kit && (!!frettedKind(p.program) || p.staves.some((s) => s.tab))), [doc])
  /**
   * Гриф замість клавіатури — коли курсор на нотоносці гітари чи баса; у мелодії, хорі, фортепіано — клавіатура.
   * Нічого не виділено — гриф, лише якщо всі партії (крім ударних) гітарні. Раніше будь-яка гітара в нотах ховала
   * клавіатуру для всіх партій: у пісні з гітарою чи в гурті мелодію набирали з басового грифа, а нота ще й діставала
   * номер струни (знайдено 26.11, гітарні уроки).
   */
  const fretStaff = (p: NotaPart | undefined, staff: number | undefined) => !!p && !p.kit && (!!frettedKind(p.program) || (staff !== undefined && !!p.staves[staff]?.tab))
  const guitarInput = hasGuitar && (sel ? fretStaff(selPart, staffOwner(doc, sel.path.s).local) : doc.parts.every((p) => p.kit || fretStaff(p, 0)))

  const stopPlayer = player.stop
  const replaceDoc = useCallback(
    (d: NotaDoc) => {
      // Попередні ноти могли грати — за новими вони не їдуть.
      stopPlayer()
      setHistory(E.historyOf(withGuitarTab(d), { path: { m: 0, s: 0, v: 0, i: 0 } }))
      setOpened((n) => n + 1)
      setDirty(false)
      setInputMode(true)
    },
    [stopPlayer],
  )
  /** Прочитаний файл — на екран. */
  const showFile = useCallback(
    (f: OpenedFile) => {
      openedRef.current = openedNotice(f.name, t)
      replaceDoc(f.doc)
    },
    [replaceDoc, t],
  )

  // Програма на комп'ютері сама відкриває файл у новому вікні, якщо в цьому є незбережене.
  const askReplace = useCallback(
    () => host.kind === "desktop" || !dirty || window.confirm(t("Відкрити інші ноти? Незбережені зміни в цих зникнуть.")),
    [host.kind, dirty, t],
  )

  const openFile = useCallback(async () => {
    if (!askReplace()) return
    try {
      const f = await host.open(preparing)
      if (f) showFile(f)
    } catch (err) {
      openFailed((err as Error).message)
    }
  }, [askReplace, host, preparing, showFile, openFailed])

  const openDropped = useCallback(
    async (file: File) => {
      if (!askReplace()) return
      try {
        const f = await host.openDropped?.(file, preparing)
        if (f) showFile(f)
      } catch (err) {
        openFailed((err as Error).message)
      }
    },
    [askReplace, host, preparing, showFile, openFailed],
  )

  // Редактор, встановлений програмою з сайту (Chrome, Edge), відкриває файли нот подвійним
  // клацанням: браузер передає їх сюди (file_handlers у app/api/nota-app/manifest).
  useEffect(() => {
    const queue = (window as { launchQueue?: { setConsumer: (cb: (p: { files?: { getFile: () => Promise<File> }[] }) => void) => void } }).launchQueue
    if (host.kind !== "web" || !queue) return
    queue.setConsumer((params) => {
      const handle = params.files?.[0]
      if (handle) void handle.getFile().then(openDropped)
    })
  }, [host.kind, openDropped])

  // Сталі обробники для правої панелі (memo): під час гри вона не перемальовується.
  const openVerses = useCallback(() => setDialog("verses"), [])
  const tryInstr = player.tryInstrument
  const tryInspector = useCallback((program: number, staff?: number) => void tryInstr(program, staff === undefined ? undefined : { staff }), [tryInstr])
  const tryKitPlayer = player.tryKit
  const tryKit = useCallback((kit: number) => void tryKitPlayer(kit), [tryKitPlayer])
  const newDocument = useCallback(() => (host.newDocument ? host.newDocument() : setDialog("new")), [host])

  const save = useCallback(
    async (as = false) => {
      setSaving(true)
      try {
        if (onSave && !as) {
          // На сайт — з явним «Як звучить» у кожній партії (E.explicitSounds): інакше твір із
          // MIDI при читанні вважає партію без нього перекладеною з MIDI, і вона після
          // збереження звучала б не так, як щойно в редакторі.
          await onSave(E.explicitSounds(doc))
          say(t("Збережено на сайті"))
        } else {
          const r = await host.save(doc, { as })
          if (!r) return
          say(host.kind === "web" ? t("Файл «{a}» — у завантаженнях", { a: r.name }) : t("Збережено: {a}", { a: r.name }))
        }
        setDirty(false)
      } catch (err) {
        say(t("Не збережено: {a}", { a: (err as Error).message }), true)
      } finally {
        setSaving(false)
      }
    },
    [onSave, doc, host, say, t],
  )

  const doExport = useCallback(
    async (kind: ExportKind) => {
      try {
        const name = await host.exportAs(doc, kind)
        if (name) say(t("Збережено: {a}", { a: name }))
      } catch (err) {
        say((err as Error).message, true)
      }
    },
    [host, doc, say, t],
  )

  /**
   * Звукова доріжка. Просчёт триває секунди, тому показуємо хід роботи й
   * не даємо натиснути вдруге, поки він іде.
   */
  const [audio, setAudio] = useState<AudioFormat | null>(null)
  const exportAudio = useCallback(
    async (format: AudioFormat) => {
      if (audio || player.needSounds(() => void exportRef.current(format))) return
      setAudio(format)
      say(t("Рахуємо звук…"))
      try {
        const data = await player.exportAudio(format, (part) => say(t("Рахуємо звук… {a}%", { a: Math.round(part * 100) })))
        if (host.saveAudio) {
          // Програма: звичайне вікно «Зберегти»; передумали — просто нічого.
          const name = await host.saveAudio(doc, data, format)
          if (name) say(t("Збережено: {a}", { a: name }))
          else setToast(null)
        } else {
          const name = downloadAudio(doc, data, format)
          say(t("Файл «{a}» — у завантаженнях", { a: name }))
        }
      } catch (err) {
        say(t("Не вдалося порахувати звук: {a}", { a: (err as Error).message }), true)
      } finally {
        setAudio(null)
      }
    },
    [audio, player, doc, host.kind, say, t],
  )
  const exportRef = useRef(exportAudio)
  exportRef.current = exportAudio

  const zoomBy = useCallback((d: number) => savePrefs({ ...prefs, zoom: d === 0 ? 100 : Math.max(60, Math.min(180, prefs.zoom + d)) }), [prefs])

  /**
   * Виділення, яке гра вже врахувала: «Грати» після паузи чи перемотування йде далі від риски. Виділили інше або
   * змінили виділену ноту — грає з неї; після «Стоп» — теж із виділеної. Досі пауза й «Грати» щоразу вертали на
   * виділене, а щойно відкриті ноти мають виділену найпершу ноту — і гра починалась спочатку (27.12).
   */
  const selKey = useMemo(() => JSON.stringify([sel, selEvent]), [sel, selEvent])
  const selKeyRef = useRef(selKey)
  selKeyRef.current = selKey
  const playedSel = useRef("")
  useEffect(() => {
    if (player.status === "playing") playedSel.current = selKeyRef.current
  }, [player.status])
  useEffect(() => {
    playedSel.current = selKeyRef.current
  }, [player.seeks])
  const togglePlay = useCallback(() => {
    if (player.status === "playing") return player.pause()
    const from = player.status !== "paused" || playedSel.current !== selKey
    void player.play(from && sel && !sel.after ? eventId(sel.path) : undefined)
  }, [player, sel, selKey])

  const print = useCallback(async () => {
    try {
      if (host.print) await host.print(doc)
      else await host.exportAs(doc, "pdf")
    } catch (err) {
      say((err as Error).message, true)
    }
  }, [host, doc, say])

  const selectAll = useCallback(() => {
    if (doc.measures.length) select({ path: sel?.path ?? { m: 0, s: 0, v: 0, i: 0 }, range: [0, doc.measures.length - 1] })
  }, [doc, sel, select])

  const cut = useCallback(() => {
    if (!sel) return
    copy()
    if (sel.range) apply((d) => E.clearMeasures(d, sel.range![0], sel.range![1]))
    else apply((d, s) => (s ? E.remove(d, s) : d))
  }, [sel, copy, apply])

  // ── Контекстне меню нот (власник 25.11): права кнопка миші, на дотик — довге натискання; у програмі й на сайті ──
  // Пункти — components/nota/score-menu-entries.tsx: швидкі дії, властивості ноти й кожного знака, такт.
  const [menu, setMenu] = useState<ScoreContext | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const onScoreContext = useCallback(
    (c: ScoreContext) => {
      const hit = c.id ? parseEventId(c.id) : null
      const sign = c.sign ? parseSign(c.sign) : null
      if (!hit && sign?.m === undefined) return
      if (hit) {
        // Натиск у виділених тактах лишає їх виділеними (меню для тактів), інакше виділяється подія під курсором.
        const r = histRef.current.present.sel?.range
        if (!(r && !sign && hit.path.m >= r[0] && hit.path.m <= r[1])) select({ path: hit.path, note: hit.note })
      } else if (sign?.m !== undefined) {
        // Знак такту (ключ, риска, вольта…): виділяється початок такту — панель «Властивості» показує цей такт.
        const d = histRef.current.present.doc
        const m = Math.max(0, Math.min(sign.m, d.measures.length - 1))
        const st = sign.extra && /^s\d+$/.test(sign.extra) ? Number(sign.extra.slice(1)) : 0
        select({ path: { m, s: Math.max(0, Math.min(st, (d.measures[m]?.s.length ?? 1) - 1)), v: 0, i: 0 } })
      }
      setMenu(c)
    },
    [select],
  )
  const menuView = useMemo(
    () =>
      menu
        ? buildScoreMenu({
            menu,
            doc,
            ctx,
            sel,
            t,
            mac: typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform),
            dur,
            dotted,
            clip,
            canUndo: history.past.length > 0,
            canRedo: history.future.length > 0,
            edit: (fn, sound) => {
              apply((d) => fn(d), false)
              if (sound) playAfter()
            },
            play: (path) => void player.play(eventId(path)),
            copyEvent: (path) => {
              setClip(E.copyEvents(doc, path, path))
              say(t("Скопійовано"))
            },
            pasteAt: (path) => {
              if (clip) apply((d) => E.paste(d, { path }, clip), true)
            },
            copyRange: copy,
            cutRange: cut,
            pasteRange: paste,
            undo,
            redo,
            lyrics: (verse) => setFocusVerse(verse),
            guide: openGuide,
          })
        : null,
    [menu, doc, ctx, sel, t, dur, dotted, clip, history.past.length, history.future.length, apply, playAfter, player, say, copy, cut, paste, undo, redo, openGuide],
  )

  const runCommand = useCallback(
    (cmd: EditorCommand) => {
      switch (cmd) {
        case "new":
          return setDialog("new")
        case "open":
          return void openFile()
        case "save":
          return void save(false)
        case "save-as":
          return void save(true)
        case "export-musicxml":
          return void doExport("musicxml")
        case "export-mxl":
          return void doExport("mxl")
        case "export-midi":
          return void doExport("midi")
        case "export-pdf":
          return void doExport("pdf")
        case "export-wav":
          return void exportAudio("wav")
        case "export-mp3":
          return void exportAudio("mp3")
        case "print":
          return void print()
        case "undo":
          return undo()
        case "redo":
          return redo()
        case "zoom-in":
          return zoomBy(10)
        case "zoom-out":
          return zoomBy(-10)
        case "zoom-reset":
          return zoomBy(0)
        case "play":
          return togglePlay()
        case "stop":
          return player.stop()
        case "cut":
          return cut()
        case "copy":
          return copy()
        case "paste":
          return paste()
        case "select-all":
          return selectAll()
        case "verses":
          return setDialog("verses")
        case "touch":
          return toggleTouch()
        case "piano":
          return savePrefs({ ...prefs, piano: !prefs.piano })
        case "sound":
          return toggleSound()
        case "guide":
          return openGuide()
        case "lessons":
          return setDialog("lessons")
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openFile, save, doExport, exportAudio, print, undo, redo, zoomBy, togglePlay, player, cut, copy, paste, selectAll, prefs, touchOn, wide, overScore],
  )
  const commandRef = useRef(runCommand)
  commandRef.current = runCommand
  useEffect(() => host.onCommand?.((cmd) => commandRef.current(cmd)), [host])
  useEffect(
    () =>
      host.onOpenFile?.((f) => {
        if ("error" in f) openFailed(f.error)
        else showFile(f)
      }, preparing),
    [host, preparing, showFile, openFailed],
  )

  // ── Клавіатура ──
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement
      if (target.closest("input, textarea, select, [contenteditable=true]")) return
      if (dialog) return
      // Гітара (п. 70): Alt+цифри — лад вибраної ноти на її струні (дві цифри поспіль — 10…24), Alt+↑↓ — та сама
      // нота на сусідній струні. Просто цифри лишаються тривалостями.
      if (ev.altKey && !(ev.ctrlKey || ev.metaKey) && sel && !sel.after) {
        const k = sel.note ?? 0
        // Не гітарна нота — Alt+↑↓ далі (case "ArrowUp") веде на сусідній нотоносець; раніше ця гілка забирала клавішу
        // в усіх нот, і перехід на інший нотоносець працював лише з курсором у кінці нот (знайдено 25.11, уроки).
        const fretted = !!fretOnString(doc, sel.path, k, 0)
        const digit = /^Digit(\d)$/.exec(ev.code)?.[1]
        if (digit !== undefined) {
          const now = Date.now()
          const v = now - fretKeys.current.at < 800 && fretKeys.current.v.length === 1 ? fretKeys.current.v + digit : digit
          fretKeys.current = { at: now, v }
          const r = fretOnString(doc, sel.path, k, Number(v))
          if (r) {
            ev.preventDefault()
            apply((d, s) => E.setFretPosition(d, s ?? sel, k, r.string, r.midi))
            playPitches([E.pitchOfMidi(r.midi, ctx[sel.path.m]?.key ?? 0)])
          }
          return
        }
        if (fretted && (ev.code === "ArrowUp" || ev.code === "ArrowDown")) {
          const r = shiftString(doc, sel.path, k, ev.code === "ArrowUp" ? -1 : 1)
          if (r) {
            ev.preventDefault()
            apply((d, s) => E.setString(d, s ?? sel, k, r.string))
          }
          return
        }
      }
      const mod = ev.ctrlKey || ev.metaKey
      const k = ev.key
      const lower = k.toLowerCase()
      // У програмі на комп'ютері ці клавіші веде меню (щоб не спрацьовувало двічі).
      const menuKeys = host.kind === "desktop"
      if (mod && !menuKeys) {
        if (lower === "z" || lower === "я") {
          ev.preventDefault()
          return ev.shiftKey ? redo() : undo()
        }
        if (lower === "y" || lower === "н") {
          ev.preventDefault()
          return redo()
        }
        if (lower === "s" || lower === "ы" || lower === "і") {
          ev.preventDefault()
          return void save(ev.shiftKey)
        }
        if (lower === "o" || lower === "щ") {
          ev.preventDefault()
          return void openFile()
        }
        if (lower === "p" || lower === "з") {
          ev.preventDefault()
          return void doExport("pdf")
        }
      }
      if (mod && (lower === "c" || lower === "с") && !menuKeys) {
        ev.preventDefault()
        return copy()
      }
      if (mod && (lower === "v" || lower === "м") && !menuKeys) {
        ev.preventDefault()
        return paste()
      }
      if (mod && (lower === "x" || lower === "ч") && !menuKeys) {
        ev.preventDefault()
        return cut()
      }
      if (mod && (lower === "a" || lower === "ф") && !menuKeys) {
        ev.preventDefault()
        return selectAll()
      }
      if (mod && k === "3") {
        ev.preventDefault()
        return apply((d, s) => (s ? E.makeTuplet(d, s) : d))
      }
      if (mod) {
        if (k === "ArrowUp" || k === "ArrowDown") {
          ev.preventDefault()
          apply((d, s) => (s ? E.octave(d, s, k === "ArrowUp" ? 1 : -1) : d))
          playAfter()
        } else if (k === "ArrowLeft" || k === "ArrowRight") {
          ev.preventDefault()
          move(k === "ArrowRight" ? 1 : -1, true)
        }
        return
      }
      if (ev.altKey && (k === "ArrowLeft" || k === "ArrowRight")) {
        ev.preventDefault()
        return shift(k === "ArrowRight" ? 1 : -1)
      }
      if (k === " " && !ev.repeat) {
        ev.preventDefault()
        return togglePlay()
      }
      if (lower === "l" || lower === "д") {
        ev.preventDefault()
        return setFocusVerse(0)
      }
      if (lower in LETTER_STEP && k.length === 1) {
        ev.preventDefault()
        return enterStep(LETTER_STEP[lower], ev.shiftKey)
      }
      const durByKey = DURATIONS.find((x) => x.key === k)
      if (durByKey) {
        ev.preventDefault()
        return chooseDur(durByKey.d)
      }
      if (ev.code === "Digit0" && ev.shiftKey) {
        ev.preventDefault()
        return insertRest()
      }
      switch (k) {
        case "0":
          ev.preventDefault()
          enterRest()
          break
        case ".":
          ev.preventDefault()
          toggleDot()
          break
        case "ArrowUp":
        case "ArrowDown":
          ev.preventDefault()
          if (ev.altKey) {
            if (sel) select({ path: E.staffPath(doc, sel.path, k === "ArrowUp" ? -1 : 1, ctx) }, inputMode)
            break
          }
          apply((d, s) => (s ? E.semitone(d, s, k === "ArrowUp" ? 1 : -1) : d))
          playAfter()
          break
        case "ArrowLeft":
        case "ArrowRight":
          ev.preventDefault()
          move(k === "ArrowRight" ? 1 : -1)
          break
        case "Delete":
        case "Backspace":
          ev.preventDefault()
          if (sel?.range) apply((d) => E.clearMeasures(d, sel.range![0], sel.range![1]))
          else apply((d, s) => (s ? E.remove(d, s) : d))
          break
        case "t":
        case "T":
        case "+":
          ev.preventDefault()
          apply((d, s) => (s ? E.toggleTie(d, s) : d))
          break
        case "s":
        case "S":
          ev.preventDefault()
          apply((d, s) => (s ? E.slurToNext(d, s) : d))
          break
        case "Escape":
          select(sel ? { path: sel.path } : null)
          break
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [sel, doc, ctx, inputMode, dialog, host.kind, enterStep, enterRest, insertRest, shift, chooseDur, toggleDot, move, cut, copy, paste, selectAll, apply, playAfter, select, undo, redo, save, openFile, doExport, togglePlay, playPitches])

  const onPick = useCallback(
    (id: string, ev: MouseEvent) => {
      const hit = parseEventId(id)
      if (!hit) return
      if (player.status === "playing") {
        void player.play(eventId(hit.path))
        return
      }
      // Shift + натиск, а пальцем — «Виділяти кілька тактів» (перший дотик лише починає виділення): такти від
      // виділеного до натиснутого.
      const extend = ev.shiftKey || (rangeMode && !rangeFresh.current)
      if (rangeMode) rangeFresh.current = false
      if (extend && sel) {
        const a = Math.min(sel.range?.[0] ?? sel.path.m, hit.path.m)
        const b = Math.max(sel.range?.[1] ?? sel.path.m, hit.path.m)
        select({ path: sel.path, range: [a, b] })
        return
      }
      const s: E.Selection = { path: hit.path, note: hit.note }
      const ev0 = eventAt(doc, hit.path)
      // Натиск на склад під нотою — одразу правити саме цей куплет.
      const verse = (ev.target as Element | null)?.closest?.("[data-id^='Y']")?.getAttribute("data-id")?.match(/v(\d+)$/)
      if (verse) {
        select(s)
        setFocusVerse(Number(verse[1]))
        return
      }
      // Натиск на паузу — одразу курсор набору: наступна нота стане саме тут.
      select(s, !!ev0 && "r" in ev0)
      playSel(doc, s)
    },
    [player, sel, select, playSel, doc, rangeMode],
  )

  const selectedIds = useMemo(() => {
    if (!sel) return []
    if (sel.range) {
      const out: string[] = []
      for (let m = sel.range[0]; m <= sel.range[1]; m++)
        doc.measures[m]?.s.forEach((sm, s) => sm.v.forEach((v, vi) => v.forEach((_, i) => out.push(eventId({ m, s, v: vi, i })))))
      return out
    }
    if (sel.after) return []
    const e = eventAt(doc, sel.path)
    if (sel.note !== undefined && e && "n" in e && e.n.length > 1) return [noteId(sel.path, sel.note)]
    return [eventId(sel.path)]
  }, [sel, doc])

  const selMidi = useMemo(() => {
    const e = selEvent
    if (!e || !("n" in e)) return []
    return e.n.map((x) => parsePitch(x)).filter((x): x is Pitch => !!x).map(midiOf)
  }, [selEvent])
  const { key, mode } = docKey(doc)
  const problems = useMemo(() => E.checkMeasures(doc), [doc])
  const breaksHere = useMemo(() => hasLineBreaks(doc), [doc])
  const voices = sel ? (doc.measures[sel.path.m]?.s[sel.path.s]?.v.length ?? 1) : 1
  const saveTitle = onSave ? t("Зберегти на сайті") : host.kind === "desktop" ? t("Зберегти") : t("Зберегти файл")

  const fileMenu = (
    <Menu
      trigger={(open, toggle) => (
        <button type="button" onClick={toggle} aria-expanded={open} className={cx(secondaryButton, "h-10 px-3")}>
          <MenuIcon className="h-4 w-4" aria-hidden="true" />
          <span className="max-sm:hidden">{t("Файл")}</span>
        </button>
      )}
      items={[
        { label: t("Нові ноти…"), hint: host.kind === "desktop" ? "Ctrl+N" : undefined, icon: <FilePlus2 className="h-4 w-4" />, onSelect: newDocument },
        { label: t("Відкрити файл…"), hint: "Ctrl+O", icon: <FolderOpen className="h-4 w-4" />, onSelect: () => void openFile() },
        { kind: "separator" },
        { label: saveTitle, hint: "Ctrl+S", icon: <Save className="h-4 w-4" />, onSelect: () => void save(false) },
        ...(host.kind === "desktop" ? [{ label: t("Зберегти як…"), hint: "Ctrl+Shift+S", icon: <Save className="h-4 w-4" />, onSelect: () => void save(true) }] : []),
        ...(onSave ? [{ label: t("Зберегти файл .nota на комп'ютер"), icon: <Download className="h-4 w-4" />, onSelect: () => void doExport("nota") }] : []),
        { kind: "heading", label: t("Для інших програм") },
        { label: "MusicXML", hint: "MuseScore, Finale, Sibelius", icon: <Download className="h-4 w-4" />, onSelect: () => void doExport("musicxml") },
        { label: t("MusicXML стиснутий (.mxl)"), icon: <Download className="h-4 w-4" />, onSelect: () => void doExport("mxl") },
        { label: "MIDI", icon: <Download className="h-4 w-4" />, onSelect: () => void doExport("midi") },
        { kind: "heading", label: t("Звукова доріжка") },
        {
          label: t("Звук WAV (без стиснення)"),
          hint: audio === "wav" ? t("рахуємо…") : undefined,
          icon: <Music className="h-4 w-4" />,
          disabled: !!audio,
          onSelect: () => void exportAudio("wav"),
        },
        {
          label: t("Звук MP3"),
          hint: audio === "mp3" ? t("рахуємо…") : undefined,
          icon: <Music className="h-4 w-4" />,
          disabled: !!audio,
          onSelect: () => void exportAudio("mp3"),
        },
        { kind: "separator" },
        ...(host.print
          ? [
              { label: t("Зберегти PDF…"), icon: <Download className="h-4 w-4" />, onSelect: () => void doExport("pdf") },
              { label: t("Друк…"), hint: "Ctrl+P", icon: <Printer className="h-4 w-4" />, onSelect: () => void print() },
            ]
          : [{ label: t("Друк / PDF"), hint: "Ctrl+P", icon: <Printer className="h-4 w-4" />, onSelect: () => void doExport("pdf") }]),
        { kind: "separator" },
        // Довідка з мініатюрами відеоуроків і посібником (власник 26.11) — і в програмі (меню «Довідка»), і на сайті.
        { label: t("Відеоуроки й посібник"), icon: <Clapperboard className="h-4 w-4" />, onSelect: () => setDialog("lessons") },
      ]}
    />
  )

  const soundTitle = soundOpen ? t("Сховати колонку з інструментами й налаштуваннями") : t("Показати колонку з інструментами й налаштуваннями")
  const playerBar = (
    <PlayerBar
      player={player}
      keyLabel={keyTitle(t, key, mode)}
      onTranspose={(delta) => apply((d) => transposeBySemitones(d, delta))}
      onOpenInstruments={() => setDialog("instruments")}
      onHide={soundOpen ? toggleSound : undefined}
    />
  )

  return (
    <div
      ref={rootRef}
      className="nota-editor relative space-y-3"
      style={{ ["--nota-top" as string]: "0px" }}
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes("Files")) return
        e.preventDefault()
        setDropping(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false)
      }}
      onDrop={(e) => {
        const file = e.dataTransfer.files?.[0]
        setDropping(false)
        if (!file) return
        e.preventDefault()
        void openDropped(file)
      }}
    >
      {scan && <ScanProgress scan={scan} />}
      {dropping && (
        <div className="pointer-events-none fixed inset-3 z-[70] flex items-center justify-center rounded-3xl border-4 border-dashed border-primary/60 bg-primary/10 backdrop-blur-[1px]">
          <p className="rounded-2xl bg-card px-6 py-4 text-lg font-semibold text-primary shadow-xl">{t("Відпустіть, щоб відкрити ноти")}</p>
        </div>
      )}
      {/* Верхня смуга: файл, назва, відміна, гра, масштаб, збереження. */}
      <div ref={topBarRef} className="sticky top-[var(--nota-top)] z-30 -mx-1 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card/95 px-2 py-2 shadow-sm backdrop-blur">
        {fileMenu}
        <button
          type="button"
          className={cx(secondaryButton, "h-10 min-w-10 px-2.5", soundOpen && "border-primary/60 text-primary")}
          onClick={toggleSound}
          aria-pressed={soundOpen}
          aria-label={soundTitle}
          title={soundTitle}
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          <span className="max-xl:hidden">{t("Інструменти")}</span>
        </button>
        <input
          value={doc.meta.title}
          onChange={(e) => apply((d) => E.setMeta(d, { title: e.target.value || "Без назви" }))}
          className="h-10 min-w-0 flex-1 basis-40 rounded-lg border border-transparent bg-transparent px-2 md:basis-28 font-heading text-xl font-semibold text-foreground hover:border-border focus:border-primary/50 focus:bg-background focus:outline-none"
          aria-label={t("Назва")}
        />
        {dirty && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" title={t("Є незбережені зміни")} aria-label={t("Є незбережені зміни")} />}
        <div className="flex items-center gap-1">
          <button type="button" className={cx(secondaryButton, "h-10 w-10 px-0")} onClick={undo} disabled={!history.past.length} title={t("Відмінити (Ctrl+Z)")} aria-label={t("Відмінити")}>
            <Undo2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" className={cx(secondaryButton, "h-10 w-10 px-0")} onClick={redo} disabled={!history.future.length} title={t("Повторити (Ctrl+Y)")} aria-label={t("Повторити")}>
            <Redo2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={cx(primaryButton, "h-10 min-w-[6.5rem]")}
            onClick={togglePlay}
            disabled={player.status === "loading"}
            title={t("Грати з виділеної ноти (пробіл)")}
          >
            {player.status === "loading" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : player.status === "playing" ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
            {player.status === "playing" ? t("Пауза") : t("Грати")}
          </button>
          <button type="button" className={cx(secondaryButton, "h-10 w-10 px-0")} onClick={player.stop} aria-label={t("Стоп")} title={t("Стоп")}>
            <Square className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="hidden items-center gap-0.5 text-xs text-muted-foreground md:flex">
          <button type="button" className="rounded-md p-2 hover:bg-muted" onClick={() => zoomBy(-10)} aria-label={t("Дрібніше")} title={t("Дрібніше")}>
            <ZoomOut className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" className="w-11 rounded-md py-1 text-center tabular-nums hover:bg-muted" onClick={() => zoomBy(0)} title={t("Звичайний розмір")}>
            {prefs.zoom}%
          </button>
          <button type="button" className="rounded-md p-2 hover:bg-muted" onClick={() => zoomBy(10)} aria-label={t("Крупніше")} title={t("Крупніше")}>
            <ZoomIn className="h-4 w-4" aria-hidden="true" />
          </button>
            <NotationViewSwitch doc={doc} apply={apply} />
        </div>
        <button type="button" className={cx(onSave || host.kind === "desktop" ? primaryButton : secondaryButton, "h-10")} onClick={() => void save(false)} disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
          <span className="max-sm:hidden">{saveTitle}</span>
        </button>
        {saveLabel && <span className="w-full px-2 text-xs text-muted-foreground">{saveLabel}</span>}
      </div>

      <div className={cx(wide && soundOpen && "flex items-start gap-3")}>
        {soundOpen && (
          // Поверх нот — у прилиплій рамці нульової висоти: колонка стоїть під верхньою смугою й нічого не зсуває.
          <div className={wide ? "contents" : "sticky top-[var(--nota-under)] z-[25] h-0"}>
            <aside
              ref={keepWheel}
              className={cx(
                "nota-column w-[19rem] shrink-0 overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card [scrollbar-width:thin] print:hidden",
                wide ? "sticky top-[var(--nota-under)] shadow-sm 2xl:w-[23rem]" : "absolute left-0 top-0 shadow-2xl",
              )}
              aria-label={t("Інструменти й налаштування")}
            >
              {playerBar}
            </aside>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          {/* Панель набору: на комп'ютері — прилипає під верхньою смугою, на телефоні — знизу над меню. */}
          <div ref={inputZoneRef} className="sticky bottom-[calc(var(--mobile-nav-h,0px)+0.25rem)] z-20 order-2 max-h-[48vh] space-y-2 overflow-y-auto rounded-2xl border border-border bg-card/95 p-2.5 shadow-lg backdrop-blur lg:bottom-auto lg:top-[var(--nota-under)] lg:order-1 lg:max-h-none lg:overflow-visible lg:shadow-sm">
            <NotePalette
              dur={dur}
              dotted={dotted}
              inputMode={inputMode}
              hasSelection={!!sel}
              voice={sel?.path.v ?? 0}
              voices={voices}
              piano={prefs.piano}
              lines={lines}
              hasBreaks={breaksHere}
              more={more}
              touch={touchOn}
              touchAuto={touchAuto}
              range={rangeMode}
              a={{
                chooseDur,
                toggleDot,
                enterStep: (s) => enterStep(s),
                enterRest,
                insertRest,
                shift,
                toggleTie: () => apply((d, s) => (s ? E.toggleTie(d, s) : d)),
                alter: (x) => apply((d, s) => (s ? E.setAlter(d, s, x) : d)),
                semitone: (x) => {
                  apply((d, s) => (s ? E.semitone(d, s, x) : d))
                  playAfter()
                },
                octave: (x) => {
                  apply((d, s) => (s ? E.octave(d, s, x) : d))
                  playAfter()
                },
                voice: voiceTo,
                removeVoice: () => apply((d, s) => (s && s.path.v > 0 ? E.removeVoice(d, s.range?.[0] ?? s.path.m, s.path.s, s.path.v, s.range?.[1] ?? s.path.m) : d)),
                remove: () => apply((d, s) => (s ? E.remove(d, s) : d)),
                addMeasure: () => apply((d, s) => ({ doc: E.insertMeasures(d, (s?.path.m ?? d.measures.length - 1) + 1, 1), sel: s })),
                lyrics: () => setFocusVerse(0),
                guide: () => openGuide(),
                togglePiano: () => savePrefs({ ...prefs, piano: !prefs.piano }),
                toggleTouch,
                toggleRange: () => {
                  const next = !rangeMode
                  setRangeMode(next)
                  rangeFresh.current = next
                  if (next) say(t("Виділення тактів: торкніться першого такту, потім останнього."))
                },
                toggleLines: () => setLines(!lines),
                toggleMore: () => setMore((x) => !x),
              }}
            />
            {kitPart ? (
              <DrumPad
                kitProgram={kitPart.program ?? 0}
                partName={kitPart.name}
                disabled={!sel}
                active={selEvent && "n" in selEvent ? selEvent.n.map((x, k) => drumKey(x, selEvent.dk?.[k])) : []}
                onHit={(key, stack) => {
                  if (!sel) return
                  const typing = inputMode || !!sel.after
                  if (typing && !stack) {
                    // Курсор набору — удар тривалістю, обраною вгорі, і курсор далі.
                    apply((d, s) => E.enterDrum(d, s!, key, { dur: curDur }), true)
                  } else {
                    // У ту саму долю: у виділену, а під час набору — у щойно введену (перед курсором); курсор на місці.
                    apply((d, s) => {
                      const cur = s ?? sel
                      const target = typing ? (cur.after ? cur.path : E.prevPath(d, cur.path)) : cur.path
                      if (!target) return E.enterDrum(d, cur, key, { dur: curDur })
                      const r = E.toggleDrum(d, { path: target }, key, curDur)
                      return typing ? { doc: r.doc, sel: cur } : r
                    }, typing)
                  }
                  void player.preview([kitKey(key, kitPart.program ?? 0)], kitPart.program ?? 0, true)
                }}
              />
            ) : guitarInput ? (
              prefs.fretboard === false ? (
                <button type="button" className={secondaryButton} onClick={() => savePrefs({ ...prefs, fretboard: true })}>
                  {t("Показати гриф")}
                </button>
              ) : (
              <GuitarPanel
                touch={touchOn}
                onHide={() => savePrefs({ ...prefs, fretboard: false })}
                doc={doc}
                sel={sel}
                player={player}
                onFret={(string, midi, staff, chord) => {
                  // Shift чи «у ту саму долю» — нота в акорд на цій струні (до щойно введеної чи виділеної).
                  if (chord && sel && sel.path.s === staff && addChordNote(E.pitchOfMidi(midi, ctx[sel.path.m]?.key ?? key), string)) return
                  // Вибрана нота гітари поза набором — стає звідти (струна й лад); інакше — набір, як клавішею фортепіано.
                  if (!inputMode && sel && sel.path.s === staff && selEvent && "n" in selEvent) {
                    apply((d, s) => E.setFretPosition(d, s ?? sel, sel.note ?? 0, string, midi))
                    playPitches([E.pitchOfMidi(midi, ctx[sel.path.m]?.key ?? key)])
                  } else if (sel) {
                    // Набір: нота на курсор — на тій струні, по якій клацнули (інакше табулатура розклала б по-своєму).
                    const pitch = E.pitchOfMidi(midi, ctx[sel.path.m]?.key ?? key)
                    apply((d, s) => E.enter(d, s!, [pitch], { dur: curDur, strNo: string }), true)
                    playPitches([pitch])
                  }
                }}
              />
              )
            ) : prefs.piano && (
              <div data-nota-piano="">
                {/* Акорд без Shift (власник 29.11, сенсорний екран): «у ту саму долю», як біля грифа; пальцем — і кілька
                    клавіш разом. */}
                <p className="mb-1 flex flex-wrap items-center gap-x-2 px-0.5 text-xs text-muted-foreground">
                  <span>{t("Клавіша — нота; кілька клавіш разом або Shift — акорд")}</span>
                  <button
                    type="button"
                    aria-pressed={pianoStack}
                    onClick={() => setPianoStack((x) => !x)}
                    title={t("Наступна клавіша — у ту саму долю, що й попередня нота (акорд), а не далі. Те саме — із Shift.")}
                    className={cx("ml-auto rounded-md border px-2 py-0.5 text-xs", pianoStack ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:bg-muted", touchOn && "min-h-9 px-3")}
                  >
                    {t("у ту саму долю")}
                  </button>
                </p>
                <SoundingPiano
                  player={player}
                  touch={touchOn}
                  stack={pianoStack}
                  keySig={ctx[sel?.path.m ?? 0]?.key ?? key}
                  selected={selMidi}
                  disabled={!sel}
                  onKey={(p, _m, chord) => enterPitch(p, chord)}
                />
              </div>
            )}
            <StatusLine doc={doc} sel={sel} ctx={ctx} inputMode={inputMode} problems={problems} onProblem={() => problems[0] && select({ path: { m: problems[0].m, s: problems[0].s, v: problems[0].v, i: 0 } })} />
          </div>

          <div className={cx("order-1 grid grid-cols-1 gap-3 lg:order-2", wide && soundOpen ? "lg:grid-cols-[minmax(0,1fr)_20rem] 2xl:grid-cols-[minmax(0,1fr)_24rem]" : "lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]")}>
            <div className="min-w-0 space-y-3">
              {empty && !reading && (
                <div className="rounded-2xl border border-primary/25 bg-primary/5 p-4 sm:p-5">
                  <h2 className="mb-2 font-heading text-xl font-semibold">{t("З чого почати")}</h2>
                  <ol className="grid gap-2 text-sm text-foreground/85 sm:grid-cols-3">
                    <li className="flex gap-2">
                      <MousePointerClick className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                      {t("Натисніть на першу паузу в нотах — там стане курсор.")}
                    </li>
                    <li className="flex gap-2">
                      <Music className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                      {t("Виберіть тривалість і натискайте ноти: кнопки «до ре мі…», клавіші фортепіано або літери C D E F G A B.")}
                    </li>
                    <li className="flex gap-2">
                      <Type className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                      {t("Слова — праворуч у «Слова» або цілими куплетами кнопкою «Слова куплетів».")}
                    </li>
                  </ol>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className={primaryButton} onClick={newDocument}>
                      <FilePlus2 className="h-4 w-4" aria-hidden="true" />
                      {t("Нові ноти з шаблону")}
                    </button>
                    {/* Довгий підпис на телефоні — у кілька рядків (кнопка висотою за текстом), а не обрізаний (29.11). */}
                    <button type="button" className={cx(secondaryButton, "h-auto min-h-10 py-2 text-left")} onClick={() => void openFile()}>
                      <FolderOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {t("Відкрити файл (MusicXML, MuseScore, Guitar Pro, NoteWorthy, Encore, MIDI, ABC, MEI, Nota, PDF чи фото нот)")}
                    </button>
                  </div>
                </div>
              )}
              {review && review.length > 0 && <ReviewPanel items={review} storeKey={reviewKey} current={sel ? { m: sel.path.m, staff: sel.path.s } : null} onJump={jumpToReview} />}
              {/* Своя область прокрутки: під час гри за нотою їде лише вона, сторінка стоїть. На комп'ютері — рівно до низу
                  вікна (nota.css .nota-room). */}
              <div className="nota-room max-h-[75vh] overflow-y-auto overscroll-contain print:max-h-none print:overflow-visible rounded-2xl border border-border bg-white p-2 shadow-[0_2px_12px_rgba(60,40,20,0.06)] sm:p-5">
                <ScoreView key={opened} preparing={preparing} onReady={sayOpened} doc={doc} selected={selectedIds} cursor={playCursor(player)} onPick={onPick} zoom={prefs.zoom} lines={lines} onDrag={onNoteDrag} onContext={onScoreContext} onZoom={(z) => savePrefs({ ...prefs, zoom: z })} />
                {menu && menuView && <ScoreMenu x={menu.x} y={menu.y} title={menuView.title} entries={menuView.entries} onClose={closeMenu} />}
              </div>
              {!wide && !soundOpen && <div className="rounded-2xl border border-border bg-card p-3 sm:p-4">{playerBar}</div>}
            </div>
            <aside className="nota-room min-w-0 lg:sticky lg:top-[calc(var(--nota-under)+var(--nota-input,0px))] lg:self-start lg:overflow-y-auto lg:overscroll-contain lg:pr-1 [scrollbar-width:thin]" aria-label={t("Властивості")}>
              <Inspector
                doc={doc}
                sel={sel}
                ctx={ctx}
                apply={apply}
                select={select}
                focusVerse={focusVerse}
                setFocusVerse={setFocusVerse}
                onOpenVerses={openVerses}
                onNewScore={newDocument}
                onTryInstrument={tryInspector}
                onTryKit={tryKit}
                playing={player.status === "playing" || player.status === "loading"}
              />
            </aside>
          </div>
        </div>
      </div>

      {dialog === "instruments" && (
        <InstrumentDemo
          onClose={() => setDialog(null)}
          onTry={(program) => void player.tryInstrument(program)}
          onTryKit={(kit) => void player.tryKit(kit)}
          onDemo={(programs) => void player.demo(programs)}
        />
      )}

      <EditorHints desktop={host.kind === "desktop"} touch={touchOn} onGuide={() => openGuide()} />
      {/* Підказка довгим натиском (сенсорний екран: наведення немає, тож title кнопок інакше не видно). */}
      {touchHint && (
        <div
          data-touch-hint=""
          role="tooltip"
          onPointerDown={hideTouchHint}
          className="fixed z-[300] w-max max-w-[min(20rem,calc(100vw-1rem))] rounded-lg bg-foreground px-3 py-2 text-sm leading-snug text-background shadow-xl"
          style={{
            left: Math.min(Math.max(touchHint.x, 168), window.innerWidth - 168),
            top: touchHint.y,
            transform: touchHint.below ? "translate(-50%, 0)" : "translate(-50%, -100%)",
          }}
        >
          {touchHint.text}
        </div>
      )}

      {sel?.range && (
        <div className="fixed inset-x-3 bottom-[calc(var(--mobile-nav-h,0px)+var(--nota-hint,0px)+0.75rem)] z-40 mx-auto flex max-w-xl flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-3 shadow-xl">
          <span className="text-sm font-medium">{t("Виділено такти {a}–{b}", { a: ctx[sel.range[0]].number, b: ctx[sel.range[1]].number })}</span>
          <button type="button" className={cx(secondaryButton, "h-9")} onClick={copy}>
            {t("Копіювати")}
          </button>
          <button type="button" className={cx(secondaryButton, "h-9")} onClick={() => apply((d) => E.clearMeasures(d, sel.range![0], sel.range![1]))}>
            {t("Очистити")}
          </button>
          <button
            type="button"
            className={cx(secondaryButton, "h-9")}
            onClick={() => apply((d) => ({ doc: E.deleteMeasures(d, sel.range![0], sel.range![1]), sel: { path: { m: Math.max(0, sel.range![0] - 1), s: 0, v: 0, i: 0 } } }))}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {t("Видалити такти")}
          </button>
          <button type="button" className={cx(secondaryButton, "h-9")} onClick={() => select({ path: sel.path })}>
            {t("Зняти виділення")}
          </button>
        </div>
      )}

      <MissingSounds />
      {toast && (
        <div
          role="status"
          className={cx(
            "fixed bottom-[calc(var(--mobile-nav-h,0px)+var(--nota-hint,0px)+1rem)] left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium shadow-xl",
            toast.bad ? "bg-destructive text-white" : "bg-foreground text-background",
          )}
        >
          {toast.bad ? <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /> : <FileMusic className="h-4 w-4 shrink-0" aria-hidden="true" />}
          {toast.text}
          {toast.keep && (
            <button type="button" onClick={() => setToast(null)} className="-mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg hover:bg-white/20" aria-label={t("Закрити")} title={t("Закрити")}>
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {dialog === "new" && (
        <NewScoreDialog
          current={doc}
          onTryInstrument={(program) => void player.tryInstrument(program)}
          onClose={() => setDialog(null)}
          onCreate={(d) => {
            replaceDoc(d)
            setDirty(true)
            setDialog(null)
          }}
        />
      )}
      {dialog === "verses" && <VerseTextDialog doc={doc} sel={sel} apply={apply} onClose={() => setDialog(null)} />}
      {dialog === "guide" && <NotationGuide topic={guideTopic} onClose={() => setDialog(null)} />}
      {dialog === "lessons" && <LessonsDialog onClose={() => setDialog(null)} />}
    </div>
  )
}

function StatusLine({
  doc,
  sel,
  ctx,
  inputMode,
  problems,
  onProblem,
}: {
  doc: NotaDoc
  sel: E.Selection | null
  ctx: ReturnType<typeof measureContexts>
  inputMode: boolean
  problems: E.Problem[]
  onProblem: () => void
}) {
  const t = useT()
  let text = t("Натисніть на ноту чи паузу, щоб почати")
  if (sel) {
    const mc = ctx[sel.path.m]
    const { part } = staffOwner(doc, sel.path.s)
    const partName = doc.parts[part]?.name || t("Партія {a}", { a: part + 1 })
    text = [t("Такт {a}", { a: mc?.number ?? sel.path.m + 1 }), partName, sel.path.v > 0 ? t("голос {a}", { a: sel.path.v + 1 }) : ""].filter(Boolean).join(" · ")
    if (sel.after) text += ` · ${t("кінець нот — наступна нота додасть такт")}`
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">{text}</span>
      {sel && (
        <span className={cx("rounded-full px-2 py-0.5", inputMode ? "bg-sky-500/15 text-sky-700 dark:text-sky-300" : "bg-muted")}>
          {inputMode ? t("набір: наступна нота стане тут") : t("виділено: кнопки міняють цю ноту")}
        </span>
      )}
      {problems.length > 0 && (
        <button type="button" className="text-amber-700 underline underline-offset-2 dark:text-amber-400" onClick={onProblem}>
          {t("Такти з неправильною довжиною: {a}", { a: problems.length })}
        </button>
      )}
    </div>
  )
}

/** Скільки тактів із переносом рядка (для підказки про «Рядки як у нотах»). */
function breakCount(d: NotaDoc): number {
  let n = 0
  for (const m of d.measures) if (m.brk) n++
  return n
}
