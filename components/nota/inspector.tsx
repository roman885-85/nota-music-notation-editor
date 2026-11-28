"use client"

import { useEffect, useMemo, useState, memo } from "react"
import { ArrowDown, ArrowUp, BookOpen, Grid3x3, Info, Music2, Plus, Sparkles, Trash2, Type, Users, Volume2 } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import * as E from "@/lib/nota/edit"
import { eventAt, eventId, staffOwner, type MeasureContext } from "@/lib/nota/score"
import { keyName, parseDur, parsePitch, pitchLabel } from "@/lib/nota/music"
import { INSTRUMENTS, TECHNIQUES as RECORDED_TECHNIQUES, instrumentLabel, instrumentOption, lineSounds } from "@/lib/nota/instruments"
import { DRUM_GROUPS, DRUM_KITS, drumAt, drumKey, drumName, drumsOfKit } from "@/lib/nota/drums"
import { roleLabel } from "@/lib/nota/midi"
import { JUMPS, type Articulation, type Clef, type FermataKind, type Jump, type NotaDoc, type NoteEvent, type NoteHead, type StaffDef } from "@/lib/nota/types"
import { ChordDiagrams, chordNamesOf } from "@/components/nota/chord-diagrams"
import { TUNINGS, frettedKind, tabKey, tabPositions, tuningLabel, tuningNames } from "@/lib/nota/guitar"
import { DURATIONS } from "./durations"
import { NoteLyrics } from "./lyrics-editor"
import { FlatIcon, SharpIcon } from "./glyphs"
import { Section, cx, inputBase, secondaryButton, toolActive, toolBase, toolIdle } from "./ui"

type Apply = (fn: (d: NotaDoc, s: E.Selection | null) => E.EditResult | NotaDoc, keepInput?: boolean) => void

export const DYNAMICS = ["pp", "p", "mp", "mf", "f", "ff", "sf"]
/** Решта динаміки — у списку (п. 67): крайні рівні, складені, niente. */
export const MORE_DYNAMICS = ["pppp", "ppp", "fff", "ffff", "sfz", "sffz", "fz", "fp", "sfp", "sfpp", "sfzp", "rf", "rfz", "sp", "spp", "n"]
export const ARTICULATIONS: { a: Articulation; label: string; glyph: string }[] = [
  { a: "fermata", label: "Фермата", glyph: "𝄐" },
  { a: "staccato", label: "Стакато", glyph: "·" },
  { a: "staccatissimo", label: "Стакатисимо", glyph: "▾" },
  { a: "portato", label: "Портато: трохи відокремлено", glyph: "·–" },
  { a: "accent", label: "Акцент", glyph: ">" },
  { a: "tenuto", label: "Тенуто", glyph: "–" },
  { a: "marcato", label: "Маркато", glyph: "^" },
  { a: "breath", label: "Дихання", glyph: "’" },
  { a: "caesura", label: "Цезура: перерва перед наступною нотою", glyph: "//" },
  { a: "spiccato", label: "Спікато: коротко й легко", glyph: "ˈ" },
  { a: "stress", label: "Наголос: трохи гучніше", glyph: "ˌ" },
  { a: "unstress", label: "Без наголосу: трохи тихіше", glyph: "ᵕ" },
  { a: "softAccent", label: "М'який акцент <>: звук наростає й спадає всередині ноти", glyph: "<>" },
]
/** Прийоми гри (етап 4 п. 67): смичок, флажолет, піцикато Бартока, мідь, язик, орган. */
export const TECHNIQUES: { a: Articulation; label: string; glyph: string }[] = [
  { a: "downBow", label: "Смичок донизу", glyph: "⊓" },
  { a: "upBow", label: "Смичок угору", glyph: "V" },
  { a: "harmonic", label: "Флажолет: прозоро й тихіше", glyph: "o флаж." },
  { a: "snapPizz", label: "Піцикато Бартока: різкий щипок", glyph: "snap" },
  { a: "stopped", label: "Мідь: закрито (+) — приглушено", glyph: "+" },
  { a: "open", label: "Мідь: відкрито (o)", glyph: "o" },
  { a: "flutter", label: "Фрулато: нота дрібно тремтить", glyph: "фрулато" },
  { a: "doubleTongue", label: "Подвійне стакато (язиком)", glyph: "TK" },
  { a: "tripleTongue", label: "Потрійне стакато (язиком)", glyph: "TTK" },
  { a: "heel", label: "Орган: п'ята", glyph: "п'ята" },
  { a: "toe", label: "Орган: носок", glyph: "носок" },
]
/** Джазові прийоми — вигином висоти (lib/nota/midi.ts, bends). */
export const JAZZ: { a: Articulation; label: string; glyph: string }[] = [
  { a: "scoop", label: "Під'їзд до ноти знизу (scoop)", glyph: "scoop" },
  { a: "plop", label: "Падіння на ноту згори (plop)", glyph: "plop" },
  { a: "doit", label: "Злет угору наприкінці (doit)", glyph: "doit" },
  { a: "falloff", label: "Спад униз наприкінці (fall)", glyph: "fall" },
]
/** Прикраси — як їх грає музикант (lib/nota/midi.ts, ornament). */
export const ORNAMENTS: { a: Articulation; label: string; glyph: string }[] = [
  { a: "trill", label: "Трель: нота чергується з верхньою сусідньою", glyph: "tr" },
  { a: "mordent", label: "Мордент: нота — нижня сусідня — нота", glyph: "мордент" },
  { a: "prall", label: "Пральтриллер: нота — верхня сусідня — нота", glyph: "пральтр." },
  { a: "turn", label: "Групето: верхня — нота — нижня — нота", glyph: "групето" },
  { a: "iturn", label: "Обернене групето: нижня — нота — верхня — нота", glyph: "обернене" },
  { a: "arpeggio", label: "Арпеджіо: звуки акорду по черзі знизу вгору", glyph: "арпеджіо" },
  { a: "arpeggioDown", label: "Арпеджіо згори вниз", glyph: "арпеджіо ↓" },
  { a: "nonArpeggio", label: "Без арпеджіо (дужка): акорд разом", glyph: "без арп." },
  { a: "shake", label: "Шейк: дуже швидка трель", glyph: "шейк" },
  { a: "schleifer", label: "Шлейфер: дві ноти знизу до основної", glyph: "шлейфер" },
  { a: "delayedTurn", label: "Відкладене групето: наприкінці ноти", glyph: "групето ⟶" },
  { a: "prallprall", label: "Подвійний пральтриллер", glyph: "пральтр. ×2" },
  { a: "mordentLong", label: "Подвійний мордент", glyph: "мордент ×2" },
]
/** Види фермати: наскільки довше звучить нота. */
export const FERMATAS: { k: FermataKind | ""; short: string; label: string }[] = [
  { k: "vshort", short: "дуже коротка", label: "Дуже коротка фермата (×1,3)" },
  { k: "short", short: "коротка", label: "Коротка фермата, кутаста (×1,5)" },
  { k: "", short: "звичайна", label: "Звичайна фермата (×1,8)" },
  { k: "long", short: "довга", label: "Довга фермата, квадратна (×2,4)" },
  { k: "vlong", short: "дуже довга", label: "Дуже довга фермата (×3)" },
]
export const CLEFS: { c: Clef; label: string }[] = [
  { c: "G", label: "Скрипковий" },
  { c: "F", label: "Басовий" },
  { c: "G8", label: "Скрипковий для тенора" },
  { c: "C3", label: "Альтовий" },
  { c: "C4", label: "Теноровий" },
  { c: "F8", label: "Басовий октавою нижче" },
  { c: "G8va", label: "Скрипковий октавою вище" },
  { c: "C1", label: "Сопрановий (до на 1-й лінії)" },
  { c: "C2", label: "Меццо-сопрановий (до на 2-й лінії)" },
  { c: "C5", label: "Баритоновий (до на 5-й лінії)" },
  { c: "F3", label: "Баритоновий (фа на 3-й лінії)" },
]
export const TIMES = ["2/4", "3/4", "4/4", "C", "C|", "2/2", "3/2", "6/8", "9/8", "12/8", "3/8", "5/4", "5/8", "7/8", "3+2/8", "2+3/8", "2+2+3/8", "3+3+2/8"]
const ROLE_COMBOS = [["S", "A"], ["T", "B"], ["S"], ["A"], ["T"], ["B"], ["Mel"], ["S1", "S2"], ["A1", "A2"], ["T1", "T2"], ["B1", "B2"], ["Bar"]]
export const OCTAVE_NAME: Record<number, string> = { 1: "контроктава", 2: "велика октава", 3: "мала октава", 4: "перша октава", 5: "друга октава", 6: "третя октава", 7: "четверта октава" }

const chip = (on: boolean) => cx(toolBase, on ? toolActive : toolIdle, "h-9 min-w-9 px-2.5 text-sm")

export type InspectorProps = {
  doc: NotaDoc
  sel: E.Selection | null
  ctx: MeasureContext[]
  apply: Apply
  select: (s: E.Selection | null, input?: boolean) => void
  focusVerse: number | null
  setFocusVerse: (v: number | null) => void
  onOpenVerses: () => void
  onNewScore: () => void
  /** Програти зразок інструмента — щоб чути, який обираєш; staff — перший нотоносець партії (проба там, де вона звучить). */
  onTryInstrument?: (program: number, staff?: number) => void
  /** Послухати ударну установку (програма набору). */
  onTryKit?: (kitProgram: number) => void
}

/** Панель властивостей: усе про виділене — нота, слова, позначки, такт, партитура. */
/** Права панель; memo — під час гри (позиція, звучні ноти) її дані не змінюються, тож і не перемальовуємо. */
export const Inspector = memo(function Inspector(p: InspectorProps) {
  const t = useT()
  const { doc, sel } = p
  const e = sel && !sel.after ? eventAt(doc, sel.path) : undefined
  // Схеми акордів гітари — першим розділом: права панель на комп'ютері завжди на екрані.
  const chords = useMemo(() => (doc.parts.some((x) => !x.kit && (frettedKind(x.program) || x.staves.some((s) => s.tab))) ? chordNamesOf(doc) : []), [doc])
  return (
    <div className="space-y-3">
      {chords.length > 0 && (
        <Section icon={<Music2 className="h-4 w-4" />} title={t("Акорди твору — аплікатура")}>
          <ChordDiagrams names={chords} />
        </Section>
      )}
      <NoteSection {...p} />
      <Section icon={<Type className="h-4 w-4" />} title={t("Слова")}>
        <NoteLyrics doc={doc} sel={sel} ctx={p.ctx} apply={p.apply} focusVerse={p.focusVerse} setFocusVerse={p.setFocusVerse} onOpenVerses={p.onOpenVerses} />
      </Section>
      {e && <MarksSection {...p} />}
      <MeasureSection {...p} />
      <PartsSection {...p} />
      <MetaSection {...p} />
    </div>
  )
})

function durationName(d: string, t: (s: string) => string): string {
  const dur = parseDur(d)
  if (!dur) return d
  if (dur.measure) return t("на весь такт")
  const name = t(DURATIONS.find((x) => x.d === String(dur.base))?.label ?? String(dur.base))
  return dur.dots ? `${name}${t(" з крапкою")}` : name
}

function NoteSection({ doc, sel, apply, ctx }: InspectorProps) {
  const t = useT()
  const e = sel && !sel.after ? eventAt(doc, sel.path) : undefined
  const mc = sel ? ctx[sel.path.m] : undefined
  const owner = sel ? staffOwner(doc, sel.path.s) : null
  const part = owner ? doc.parts[owner.part] : null
  const role = owner && part ? part.staves[owner.local]?.voices?.[sel!.path.v] : undefined
  const where = sel && mc ? [t("Такт {a}", { a: mc.number }), part?.name || t("Партія {a}", { a: (owner?.part ?? 0) + 1 }), role ? t(roleLabel(role)) : sel.path.v > 0 ? t("голос {a}", { a: sel.path.v + 1 }) : ""].filter(Boolean).join(" · ") : ""

  if (!sel)
    return (
      <Section icon={<Music2 className="h-4 w-4" />} title={t("Нота")}>
        <p className="text-sm text-muted-foreground">{t("Натисніть на ноту чи паузу в нотах — тут з'явиться все про неї.")}</p>
      </Section>
    )
  if (sel.after)
    return (
      <Section icon={<Music2 className="h-4 w-4" />} title={t("Нота")}>
        <p className="text-sm text-muted-foreground">{t("Курсор після останньої ноти: наступна нота додасть новий такт.")}</p>
      </Section>
    )
  const isNote = !!e && "n" in e
  const note = e as NoteEvent | undefined
  const kit = !!part?.kit
  const pitches = isNote
    ? kit
      ? note!.n.map((x, k) => ({ name: t(drumName(drumAt(x, note!.dk?.[k]), part?.program ?? 0)), oct: "" }))
      : note!.n
          .map((x) => parsePitch(x))
          .filter(Boolean)
          .map((q) => ({ name: t(pitchLabel(q!)), oct: t(OCTAVE_NAME[q!.octave] ?? `${q!.octave}`) }))
    : []
  const playing = new Set(isNote && kit ? note!.n.map((x, k) => drumKey(x, note!.dk?.[k])) : [])
  return (
    <Section icon={<Music2 className="h-4 w-4" />} title={isNote ? (pitches.length > 1 ? t("Акорд") : t("Нота")) : t("Пауза")} aside={<span className="text-xs text-muted-foreground">{where}</span>}>
      <div className="mb-3 flex items-baseline gap-3">
        <span className="font-heading text-3xl font-semibold leading-none text-foreground">
          {isNote ? pitches.map((q) => q.name).join(" + ") : t("пауза")}
        </span>
        <span className="text-sm text-muted-foreground">{e ? durationName(e.d, t) : ""}</span>
      </div>
      {isNote && !kit && pitches.length === 1 && <p className="-mt-2 mb-3 text-xs text-muted-foreground">{pitches[0].oct}</p>}
      {kit && (
        <div className="mb-3 space-y-1.5">
          <p className="text-xs text-muted-foreground">{t("Ударні в цій долі — натисніть, щоб додати чи прибрати:")}</p>
          {/* Усі ударні й прийоми гри — на виду, групами: барабани, тарілки й хет, інше. */}
          {DRUM_GROUPS.map((g) => (
            <div key={g.id} className="flex flex-wrap items-center gap-1.5">
              <span className="w-full text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t(g.title)}</span>
              {drumsOfKit(part?.program ?? 0).filter((d) => d.group === g.id).map((d) => (
                <button key={d.key} type="button" className={chip(playing.has(d.key))} aria-pressed={playing.has(d.key)} onClick={() => apply((dd, s) => E.toggleDrum(dd, s!, d.key))}>
                  {t(d.name)}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      {isNote && !kit && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs text-muted-foreground">{t("Додати до акорду:")}</span>
            {[
              [3, "терцію вище"],
              [5, "квінту вище"],
              [6, "сексту вище"],
              [8, "октаву вище"],
              [-3, "терцію нижче"],
            ].map(([iv, label]) => (
              <button key={iv} type="button" className={chip(false)} title={t(label as string)} onClick={() => apply((d, s) => E.addInterval(d, s!, iv as number))}>
                {(iv as number) > 0 ? `+${iv}` : iv}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className={chip(sel.path.t !== undefined)} onClick={() => apply((d, s) => (s?.path.t !== undefined ? E.removeTuplet(d, s!) : E.makeTuplet(d, s!)))} title={t("Тріоль (Ctrl+3)")}>
              {t("тріоль")}
            </button>
            <button
              type="button"
              className={chip(!!note?.grace)}
              onClick={() => apply((d, s) => E.toggleGrace(d, s!))}
              title={t("Форшлаг: натиск — короткий (перекреслений), ще раз — довгий (бере половину ноти), ще раз — прибрати")}
            >
              {note?.grace === "long" ? t("форшлаг довгий") : t("форшлаг")}
            </button>
            <button type="button" className={chip(!!note?.lv)} onClick={() => apply((d, s) => E.toggleNoteFlag(d, s!, "lv"))} title={t("l.v.: звук не глушиться до кінця такту")}>
              l.v.
            </button>
            <button
              type="button"
              className={chip(!!note?.tieDash)}
              onClick={() => apply((d, s) => E.toggleNoteFlag(d, s!, "tieDash"))}
              title={t("Пунктирна ліга (лише на ноті з лігою): для частини куплетів — де на наступній ноті свій склад, її беруть заново")}
            >
              {t("ліга пунктиром")}
            </button>
            <button type="button" className={chip(!!note?.cue)} onClick={() => apply((d, s) => E.toggleNoteFlag(d, s!, "cue"))} title={t("Нота-підказка: дрібна, не звучить")}>
              {t("підказка")}
            </button>
            <select
              value={note?.head ?? ""}
              onChange={(ev) => apply((d, s) => E.setNoteHead(d, s!, (ev.target.value || null) as NoteHead | null))}
              className={cx(inputBase, "h-9 text-sm")}
              title={t("Форма голівки")}
              aria-label={t("Форма голівки")}
            >
              <option value="">{t("голівка звичайна")}</option>
              <option value="x">{t("хрестик (приглушено)")}</option>
              <option value="diamond">{t("ромб (флажолет)")}</option>
              <option value="slash">{t("риска (лише ритм)")}</option>
              <option value="triangle">{t("трикутник")}</option>
              <option value="square">{t("квадрат")}</option>
              <option value="paren">{t("у дужках (тихіше)")}</option>
            </select>
            <button
              type="button"
              className={chip(false)}
              onClick={() => apply((d, s) => E.respell(d, s!))}
              title={t("Інше написання: до♯ ↔ ре♭")}
              aria-label={t("Інше написання: до♯ ↔ ре♭")}
            >
              <SharpIcon className="h-4 w-2.5" />
              <span aria-hidden="true">⇄</span>
              <FlatIcon className="h-4 w-2.5" />
            </button>
            <button type="button" className={chip(note?.sl === "(" || note?.sl === ")(")} onClick={() => apply((d, s) => E.slurToNext(d, s!))} title={t("Фразувальна ліга до наступної ноти (S)")}>
              {t("фраза ⌒")}
            </button>
            <button
              type="button"
              className={chip(note?.slDash === "(" || note?.slDash === ")(")}
              onClick={() => apply((d, s) => E.slurToNext(d, s!, true))}
              title={t("Пунктирна фразувальна ліга до наступної ноти: розспів лише в частині куплетів")}
            >
              {t("фраза ┄")}
            </button>
          </div>
        </div>
      )}
    </Section>
  )
}

/** Що означає слово прийому (підказка на кнопці). */
const TECHNIQUE_HINT: Record<string, string> = {
  "pizz.": "Щипком — від цієї ноти й до «arco»",
  arco: "Знову смичком",
  "con sord.": "Із сурдиною — від цієї ноти й до «senza sord.»",
  "senza sord.": "Без сурдини",
}

function MarksSection({ doc, sel, apply }: InspectorProps) {
  const t = useT()
  const e = sel ? eventAt(doc, sel.path) : undefined
  const [chord, setChord] = useState("")
  const [text, setText] = useState("")
  useEffect(() => {
    setChord(e?.h ?? "")
    setText(e?.txt ?? "")
  }, [e])
  // Гітара (п. 70): нотоносець гітари чи баса (або з табулатурою) — струна, лад, прийоми.
  const owner = sel ? staffOwner(doc, sel.path.s) : null
  const part = owner ? doc.parts[owner.part] : undefined
  const staffDef = owner && part ? part.staves[owner.local] : undefined
  const guitar = !!e && "n" in e && !!part && (!!frettedKind(part.program) || !!staffDef?.tab)
  // Прийоми гри, записані для інструмента цієї партії (стакато, тремоло, піцикато, сурдина).
  const techniques = part && !part.kit ? RECORDED_TECHNIQUES[part.program ?? 0] : undefined
  const staffNo = sel?.path.s ?? -1
  const positions = useMemo(() => (guitar && staffNo >= 0 ? tabPositions(doc, staffNo) : null), [doc, guitar, staffNo])
  if (!e) return null
  const isNote = "n" in e
  return (
    <Section icon={<Sparkles className="h-4 w-4" />} title={t("Позначки")}>
      <div className="space-y-3">
        <Row label={t("Динаміка")}>
          {DYNAMICS.map((d) => (
            <button key={d} type="button" className={cx(chip(e.dyn === d), "font-serif italic")} onClick={() => apply((doc0, s) => E.setDynamic(doc0, s!, d))}>
              {d}
            </button>
          ))}
          <select
            value={e.dyn && MORE_DYNAMICS.includes(e.dyn) ? e.dyn : ""}
            onChange={(ev) => ev.target.value && apply((doc0, s) => E.setDynamic(doc0, s!, ev.target.value))}
            className={cx(inputBase, "h-9 font-serif text-sm italic")}
            title={t("Інша динаміка: ppp, fff, sfz, fp, sfp, rf, n (до тиші)…")}
            aria-label={t("Інша динаміка")}
          >
            <option value="">{t("ще…")}</option>
            {MORE_DYNAMICS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </Row>
        <Row label={t("Вилки")}>
          <button type="button" className={chip(e.hp === "<" || e.hp === "<!")} onClick={() => apply((d, s) => E.setHairpin(d, s!, "<"))} title={t("Крещендо: почати тут")}>
            &lt; {t("гучніше")}
          </button>
          <button type="button" className={chip(e.hp === ">" || e.hp === ">!")} onClick={() => apply((d, s) => E.setHairpin(d, s!, ">"))} title={t("Димінуендо: почати тут")}>
            &gt; {t("тихіше")}
          </button>
          <button type="button" className={chip(e.hp === "!" || e.hp === "<!" || e.hp === ">!")} onClick={() => apply((d, s) => E.setHairpin(d, s!, "!"))} title={t("Закінчити вилку на цій ноті")}>
            {t("кінець")}
          </button>
        </Row>
        <Row label={t("Штрихи")}>
          {ARTICULATIONS.map((a) => (
            <button key={a.a} type="button" className={chip(!!e.art?.includes(a.a))} onClick={() => apply((d, s) => E.toggleArticulation(d, s!, a.a))} title={t(a.label)}>
              <span className="text-base leading-none">{a.glyph}</span>
            </button>
          ))}
        </Row>
        {isNote && (
          <Row label={t("Прикраси")}>
            {ORNAMENTS.map((a) => (
              <button key={a.a} type="button" className={chip(!!e.art?.includes(a.a))} onClick={() => apply((d, s) => E.toggleArticulation(d, s!, a.a))} title={t(a.label)}>
                {a.a === "trill" ? <span className="font-serif font-bold italic">tr</span> : t(a.glyph)}
              </button>
            ))}
            <button type="button" className={chip(!!(e as NoteEvent).gl)} onClick={() => apply((d, s) => E.toggleGliss(d, s!))} title={t("Глісандо: ковзання до наступної ноти")}>
              {t("глісандо")}
            </button>
            {e.art?.includes("trill") && (
              <select
                value={(e as NoteEvent).trillAlter === undefined ? "" : String((e as NoteEvent).trillAlter)}
                onChange={(ev) => apply((d, s) => E.setTrillAlter(d, s!, ev.target.value === "" ? null : Number(ev.target.value)))}
                className={cx(inputBase, "h-9 text-sm")}
                title={t("Знак над треллю: допоміжна нота з ним")}
                aria-label={t("Знак над треллю")}
              >
                <option value="">{t("tr: за тональністю")}</option>
                <option value="1">tr ♯</option>
                <option value="-1">tr ♭</option>
                <option value="0">tr ♮</option>
              </select>
            )}
          </Row>
        )}
        {isNote && (
          <Row label={t("Джаз")}>
            {JAZZ.map((a) => (
              <button key={a.a} type="button" className={chip(!!e.art?.includes(a.a))} onClick={() => apply((d, s) => E.toggleArticulation(d, s!, a.a))} title={t(a.label)}>
                <span className="italic">{a.glyph}</span>
              </button>
            ))}
          </Row>
        )}
        {e.art?.includes("fermata") && (
          <Row label={t("Фермата")}>
            {FERMATAS.map((f) => (
              <button key={f.k} type="button" className={chip((e.fermataKind ?? "") === f.k)} onClick={() => apply((d, s) => E.setFermataKind(d, s!, (f.k || null) as FermataKind | null))} title={t(f.label)}>
                {t(f.short)}
              </button>
            ))}
          </Row>
        )}
        {isNote && (
          <Row label={t("Тремоло")}>
            {[1, 2, 3].map((n) => (
              <button key={n} type="button" className={chip((e as NoteEvent).trem === n)} onClick={() => apply((d, s) => E.setTremolo(d, s!, n))} title={t("Тремоло: {a} риски — нота дрібно повторюється", { a: n })}>
                {"⫽".repeat(n)}
              </button>
            ))}
          </Row>
        )}
        <Row label={t("Педаль")}>
          <button type="button" className={chip(e.ped === "d")} onClick={() => apply((d, s) => E.setPedal(d, s!, "d"))} title={t("Натиснути педаль")}>
            <span className="font-serif italic">Ped.</span>
          </button>
          <button type="button" className={chip(e.ped === "u")} onClick={() => apply((d, s) => E.setPedal(d, s!, "u"))} title={t("Відпустити педаль")}>
            ✱
          </button>
          <button type="button" className={chip(e.ped === "c")} onClick={() => apply((d, s) => E.setPedal(d, s!, "c"))} title={t("Перебрати педаль: відпустити й одразу натиснути")}>
            {t("перебрати")}
          </button>
          <button type="button" className={chip(e.sost === "d")} onClick={() => apply((d, s) => E.setPedal2(d, s!, "sost", "d"))} title={t("Середня педаль (sostenuto): тримає ноти, що звучать")}>
            <span className="font-serif italic">Sost.</span>
          </button>
          <button type="button" className={chip(e.sost === "u")} onClick={() => apply((d, s) => E.setPedal2(d, s!, "sost", "u"))} title={t("Відпустити середню педаль")}>
            Sost. ✱
          </button>
          <button type="button" className={chip(e.uc === "d")} onClick={() => apply((d, s) => E.setPedal2(d, s!, "uc", "d"))} title={t("Ліва педаль: una corda — тихіше, м'якше")}>
            <span className="italic">una corda</span>
          </button>
          <button type="button" className={chip(e.uc === "u")} onClick={() => apply((d, s) => E.setPedal2(d, s!, "uc", "u"))} title={t("Tre corde: відпустити ліву педаль")}>
            <span className="italic">tre corde</span>
          </button>
        </Row>
        {isNote && (
          <Row label={t("Прийоми гри")}>
            {TECHNIQUES.map((a) => (
              <button key={a.a} type="button" className={chip(!!e.art?.includes(a.a))} onClick={() => apply((d, s) => E.toggleArticulation(d, s!, a.a))} title={t(a.label)}>
                {t(a.glyph)}
              </button>
            ))}
            <input
              key={`fb-${(e as NoteEvent).fb ?? ""}`}
              defaultValue={(e as NoteEvent).fb ?? ""}
              onBlur={(ev) => ev.target.value !== ((e as NoteEvent).fb ?? "") && apply((d, s) => E.setFiguredBass(d, s!, ev.target.value))}
              placeholder={t("цифровка: 6 4")}
              title={t("Цифровка (генерал-бас): числа згори вниз через пробіл, #6, b7")}
              className={cx(inputBase, "h-9 w-28 text-sm")}
            />
            <input
              key={`fing-${(e as NoteEvent).fing?.join(",") ?? ""}`}
              defaultValue={((e as NoteEvent).fing ?? []).map((x) => x ?? "").join(",").replace(/,+$/, "")}
              onBlur={(ev) => ev.target.value !== ((e as NoteEvent).fing ?? []).map((x) => x ?? "").join(",").replace(/,+$/, "") && apply((d, s) => E.setFingering(d, s!, ev.target.value))}
              placeholder={t("аплікатура: 1,3,5")}
              title={t("Аплікатура: цифри для нот акорду знизу вгору через кому")}
              className={cx(inputBase, "h-9 w-32 text-sm")}
            />
          </Row>
        )}
        {guitar && (
          <GuitarRow note={e as NoteEvent} k={sel?.note ?? 0} strings={tuningNames(staffDef?.tab, part?.program).length} pos={sel && positions ? positions.get(tabKey(eventId(sel.path), sel.note ?? 0)) : undefined} apply={apply} />
        )}
        {isNote && (
          <Row label={t("Октавна лінія")}>
            {(
              [
                [1, "8va"],
                [-1, "8vb"],
                [2, "15ma"],
              ] as const
            ).map(([v, label]) => (
              <button key={label} type="button" className={chip((e as NoteEvent).ott === v)} onClick={() => apply((d, s) => E.setOttava(d, s!, v))} title={t("Лінія {a} над нотою: звучить інакше, ніж записано", { a: label })}>
                <span className="font-serif italic">{label}</span>
              </button>
            ))}
          </Row>
        )}
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("Акорд буквами")}
            <input
              value={chord}
              onChange={(ev) => setChord(ev.target.value)}
              // Лише якщо змінилось: застосування того самого після Enter перемальовувало ноти просто під час кліку по іншій
              // ноті — і цей клік губився (виділення лишалось на старій; знайдено 26.11, гітарний урок «Акорди з грифа»).
              onBlur={() => chord !== (e.h ?? "") && apply((d, s) => E.setChordSymbol(d, s!, chord))}
              onKeyDown={(ev) => ev.key === "Enter" && apply((d, s) => E.setChordSymbol(d, s!, chord))}
              placeholder="Am, D7/F#"
              className={cx(inputBase, "h-9 text-sm")}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("Ремарка")}
            <input
              value={text}
              onChange={(ev) => setText(ev.target.value)}
              onBlur={() => text !== (e.txt ?? "") && apply((d, s) => E.setText(d, s!, text))}
              onKeyDown={(ev) => ev.key === "Enter" && apply((d, s) => E.setText(d, s!, text))}
              placeholder={t("rit., a tempo, соло")}
              className={cx(inputBase, "h-9 text-sm")}
            />
          </label>
        </div>
        {/* Прийоми гри, які в цього інструмента звучать окремими записами (lib/nota/instruments.ts TECHNIQUES):
            слова — кнопками, щоб не згадувати, як вони пишуться; стакато й тремоло — знаками нижче. */}
        {techniques && (techniques.pizz !== undefined || techniques.mute !== undefined) && (
          <Row label={t("Прийом")}>
            {(
              [
                ...(techniques.pizz !== undefined ? (["pizz.", "arco"] as const) : []),
                ...(techniques.mute !== undefined ? (["con sord.", "senza sord."] as const) : []),
              ] as string[]
            ).map((word) => (
              <button
                key={word}
                type="button"
                className={chip(e.txt === word)}
                aria-pressed={e.txt === word}
                title={t(TECHNIQUE_HINT[word])}
                onClick={() => apply((d, s) => E.setText(d, s!, e.txt === word ? "" : word))}
              >
                {word}
              </button>
            ))}
          </Row>
        )}
        {techniques && (
          <p className="-mt-1 text-xs text-muted-foreground">
            {t("Цей інструмент грає прийоми записами справжньої гри:")}{" "}
            {[techniques.short !== undefined && t("стакато й спікато (крапка, клин)"), techniques.trem !== undefined && t("тремоло (три риски)"), techniques.pizz !== undefined && "pizz. … arco", techniques.vib !== undefined && t("вібрато на витриманих нотах"), techniques.mute !== undefined && "con sord. … senza sord."]
              .filter(Boolean)
              .join(", ")}
            .
          </p>
        )}
        {isNote && (
          <>
            <Row label={t("Штиль")}>
              {(
                [
                  ["up", "вгору"],
                  ["down", "вниз"],
                  [null, "сам"],
                ] as const
              ).map(([v, label]) => (
                <button key={label} type="button" className={chip((e as NoteEvent).stem === v || (!v && !(e as NoteEvent).stem))} onClick={() => apply((d, s) => E.setStem(d, s!, v))}>
                  {t(label)}
                </button>
              ))}
            </Row>
            <Row label={t("Ребро")}>
              {(
                [
                  ["start", "почати", "Почати нове ребро з цієї ноти"],
                  ["mid", "з'єднати", "З'єднати з попередньою"],
                  ["none", "окремо", "Окремо, з прапорцем"],
                  [null, "сам", "Як за розміром"],
                ] as const
              ).map(([v, label, title]) => (
                <button key={label} type="button" className={chip((e as NoteEvent).bm === v || (!v && !(e as NoteEvent).bm))} title={t(title)} onClick={() => apply((d, s) => E.setBeam(d, s!, v))}>
                  {t(label)}
                </button>
              ))}
            </Row>
          </>
        )}
      </div>
    </Section>
  )
}

/** Гітарні прийоми ноти й струна (п. 70): H/P, слайд, P.M., вібрато, підтяжка; лад — з табулатури. */
function GuitarRow({ note, k, strings, pos, apply }: { note: NoteEvent; k: number; strings: number; pos?: { string: number; fret: number }; apply: Apply }) {
  const t = useT()
  const bend = note.bend ?? 0
  return (
    <Row label={t("Гітара")}>
      <button type="button" className={chip(!!note.hopo)} onClick={() => apply((d, s) => E.toggleHopo(d, s!))} title={t("Легато лівою рукою до наступної ноти: вище — hammer-on (H), нижче — pull-off (P)")}>
        H/P
      </button>
      <button type="button" className={chip(!!note.gl)} onClick={() => apply((d, s) => E.toggleGliss(d, s!))} title={t("Слайд: палець ковзає струною до наступної ноти")}>
        {t("слайд")}
      </button>
      <button type="button" className={chip(!!note.art?.includes("palmMute"))} onClick={() => apply((d, s) => E.toggleArticulation(d, s!, "palmMute"))} title={t("Приглушення долонею (palm mute): коротко й глухо")}>
        P.M.
      </button>
      <button type="button" className={chip(!!note.art?.includes("vibrato"))} onClick={() => apply((d, s) => E.toggleArticulation(d, s!, "vibrato"))} title={t("Вібрато: висота дрібно коливається")}>
        {t("вібрато")}
      </button>
      <select
        value={bend}
        onChange={(ev) => apply((d, s) => E.setBend(d, s!, Number(ev.target.value) || null, { rel: note.bendRel, pre: note.bendPre }))}
        className={cx(inputBase, "h-9 text-sm")}
        aria-label={t("Підтяжка")}
        title={t("Підтяжка струни: на скільки піднімається звук")}
      >
        <option value={0}>{t("без підтяжки")}</option>
        <option value={0.5}>↗ ¼</option>
        <option value={1}>↗ ½</option>
        <option value={2}>↗ full</option>
        <option value={3}>↗ 1½</option>
        <option value={4}>↗ 2</option>
      </select>
      {bend > 0 && (
        <>
          <button type="button" className={chip(!!note.bendRel)} onClick={() => apply((d, s) => E.setBend(d, s!, bend, { rel: !note.bendRel, pre: note.bendPre }))} title={t("Після підтяжки — повернути назад")}>
            {t("з поверненням")}
          </button>
          <button type="button" className={chip(!!note.bendPre)} onClick={() => apply((d, s) => E.setBend(d, s!, bend, { rel: note.bendRel, pre: !note.bendPre }))} title={t("Струну підтягнуто ще до удару")}>
            pre-bend
          </button>
        </>
      )}
      {/* Удар по струнах: ті самі знаки, що смичок у скрипки (⊓ — униз, V — угору), а в гітари вони й звучать. */}
      <button type="button" className={chip(!!note.art?.includes("downBow"))} aria-pressed={!!note.art?.includes("downBow")} onClick={() => apply((d, s) => E.setStrum(d, s!, note.art?.includes("downBow") ? null : "down"))} title={t("Удар униз")}>
        ⊓ ↓
      </button>
      <button type="button" className={chip(!!note.art?.includes("upBow"))} aria-pressed={!!note.art?.includes("upBow")} onClick={() => apply((d, s) => E.setStrum(d, s!, note.art?.includes("upBow") ? null : "up"))} title={t("Удар угору")}>
        V ↑
      </button>
      <select
        value={(["scoop", "plop", "doit", "falloff"] as const).filter((a) => note.art?.includes(a)).join("+")}
        onChange={(ev) => {
          const v = ev.target.value
          apply((d, s) => {
            const a = E.setSlideEdge(d, s!, "in", v.includes("scoop") ? "scoop" : v.includes("plop") ? "plop" : null)
            return E.setSlideEdge(a.doc, s!, "out", v.includes("doit") ? "doit" : v.includes("falloff") ? "falloff" : null)
          })
        }}
        className={cx(inputBase, "h-9 text-sm")}
        aria-label={t("В'їзд на ноту й з'їзд з неї")}
        title={t("Слайд без сусідньої ноти: в'їзд на ноту знизу чи згори, з'їзд з неї вгору чи вниз")}
      >
        <option value="">{t("без в'їзду й з'їзду")}</option>
        <option value="scoop">{t("↗• в'їзд знизу")}</option>
        <option value="plop">{t("↘• в'їзд згори")}</option>
        <option value="doit">{t("•↗ з'їзд угору")}</option>
        <option value="falloff">{t("•↘ з'їзд униз")}</option>
        {/* В'їзд і з'їзд разом (з файлу Guitar Pro) — показати як є. */}
        {(["scoop", "plop"] as const).flatMap((i) => (["doit", "falloff"] as const).map((o) => [i, o] as const)).filter(([i, o]) => note.art?.includes(i) && note.art?.includes(o)).map(([i, o]) => (
          <option key={`${i}+${o}`} value={`${i}+${o}`}>
            {t("в'їзд і з'їзд")}
          </option>
        ))}
      </select>
      <select
        value={note.strNo?.[k] ?? 0}
        onChange={(ev) => apply((d, s) => E.setString(d, s!, k, Number(ev.target.value) || null))}
        className={cx(inputBase, "h-9 text-sm")}
        aria-label={t("Струна")}
        title={t("На якій струні грати ноту (лад рахується сам); «сама» — вибирає табулатура")}
      >
        <option value={0}>{t("струна: сама")}</option>
        {Array.from({ length: strings }, (_, i) => i + 1).map((n) => (
          <option key={n} value={n}>
            {t("струна {a}", { a: n })}
          </option>
        ))}
      </select>
      <span className="self-center text-xs text-muted-foreground">{pos ? t("{a} струна, {b} лад", { a: pos.string, b: pos.fret }) : t("поза грифом")}</span>
    </Row>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  )
}

function MeasureSection({ doc, sel, ctx, apply }: InspectorProps) {
  const t = useT()
  const m = sel?.range ? sel.range[0] : (sel?.path.m ?? 0)
  const to = sel?.range ? sel.range[1] : m
  const mc = ctx[m]
  const measure = doc.measures[m]
  const [text, setText] = useState(measure?.text ?? "")
  const [reh, setReh] = useState(measure?.reh ?? "")
  const [bpm, setBpm] = useState(String(measure?.tempo?.bpm ?? ""))
  const [tempoText, setTempoText] = useState(measure?.tempo?.text ?? "")
  useEffect(() => {
    setText(measure?.text ?? "")
    setReh(measure?.reh ?? "")
    setBpm(String(measure?.tempo?.bpm ?? ""))
    setTempoText(measure?.tempo?.text ?? "")
  }, [measure])
  if (!mc || !measure) return null
  const staff = sel?.path.s ?? 0
  const keys = Array.from({ length: 15 }, (_, i) => i - 7)
  const saveTempo = () => {
    // Те саме, що вже стоїть, не застосовувати (перемальовування під час кліку губило клік — див. «Акорд буквами»).
    if (bpm === String(measure?.tempo?.bpm ?? "") && tempoText === (measure?.tempo?.text ?? "")) return
    apply((d) => E.setMeasureTempo(d, m, { ...(bpm ? { bpm: Number(bpm), beat: d.measures[m].tempo?.beat ?? "4" } : {}), ...(tempoText ? { text: tempoText } : {}) }))
  }
  const title = to > m ? t("Такти {a}–{b}", { a: mc.number, b: ctx[to].number }) : t("Такт {a}", { a: mc.number })
  return (
    <Section icon={<Grid3x3 className="h-4 w-4" />} title={title}>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={chip(false)} onClick={() => apply((d) => ({ doc: E.insertMeasures(d, m, 1), sel: { path: { m, s: 0, v: 0, i: 0 } } }))}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {t("такт перед")}
          </button>
          <button type="button" className={chip(false)} onClick={() => apply((d) => ({ doc: E.insertMeasures(d, to + 1, 1), sel: { path: { m: to + 1, s: 0, v: 0, i: 0 } } }))}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {t("такт після")}
          </button>
          <button
            type="button"
            className={chip(false)}
            onClick={() => apply((d) => ({ doc: E.deleteMeasures(d, m, to), sel: { path: { m: Math.max(0, Math.min(m, d.measures.length - 2 - (to - m))), s: 0, v: 0, i: 0 } } }))}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            {to > m ? t("видалити такти") : t("видалити такт")}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="col-span-2 flex flex-col gap-1 text-xs text-muted-foreground">
            {t("Тональність")}
            <select
              value={`${mc.key}:${mc.mode}`}
              onChange={(ev) => {
                const [k, mode] = ev.target.value.split(":")
                apply((d) => E.setKey(d, m, Number(k), mode as "major" | "minor"))
              }}
              className={cx(inputBase, "h-9 text-sm")}
            >
              {(["major", "minor"] as const).flatMap((mode) =>
                keys.map((k) => (
                  <option key={`${k}:${mode}`} value={`${k}:${mode}`}>
                    {t(keyName(k, mode))} ({k > 0 ? `${k}♯` : k < 0 ? `${-k}♭` : t("без знаків")})
                  </option>
                )),
              )}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("Розмір")}
            <select value={mc.timeText} onChange={(ev) => apply((d) => E.setTime(d, m, ev.target.value))} className={cx(inputBase, "h-9 text-sm")}>
              {[...new Set([mc.timeText, ...TIMES])].map((x) => (
                <option key={x} value={x}>
                  {x === "C" ? t("C (4/4)") : x === "C|" ? t("C| (2/2)") : x}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("Ключ")}
            <select value={mc.clefs[staff]} onChange={(ev) => apply((d) => E.setClef(d, m, staff, ev.target.value as Clef))} className={cx(inputBase, "h-9 text-sm")}>
              {CLEFS.map((c) => (
                <option key={c.c} value={c.c}>
                  {t(c.label)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {m === 0 && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!!measure.pickup} onChange={() => apply((d) => E.setPickup(d, !d.measures[0].pickup))} className="h-4 w-4 accent-primary" />
            {t("Затакт (перший такт неповний)")}
          </label>
        )}
        <Row label={t("Повтори й риска")}>
          <button type="button" className={chip(!!measure.repStart)} onClick={() => apply((d) => E.toggleRepeatStart(d, m))} title={t("Початок повтору")}>
            𝄆
          </button>
          <button type="button" className={chip(!!doc.measures[to].repEnd)} onClick={() => apply((d) => E.toggleRepeatEnd(d, to))} title={t("Кінець повтору")}>
            𝄇
          </button>
          {[1, 2].map((n) => (
            <button key={n} type="button" className={chip(!!measure.ending?.includes(n))} onClick={() => apply((d) => E.setEnding(d, m, to, measure.ending?.includes(n) ? null : [n]))} title={t("Вольта {a}", { a: n })}>
              {n}.
            </button>
          ))}
          <button type="button" className={chip(doc.measures[to].bar === "double")} onClick={() => apply((d) => E.setBarline(d, to, d.measures[to].bar === "double" ? null : "double"))} title={t("Подвійна риска")}>
            ‖
          </button>
          <button type="button" className={chip(doc.measures[to].bar === "final")} onClick={() => apply((d) => E.setBarline(d, to, d.measures[to].bar === "final" ? null : "final"))} title={t("Кінцева риска")}>
            𝄂
          </button>
          <button type="button" className={chip(doc.measures[to].bar === "heavy")} onClick={() => apply((d) => E.setBarline(d, to, d.measures[to].bar === "heavy" ? null : "heavy"))} title={t("Жирна риска")}>
            ▌
          </button>
          <button type="button" className={chip(doc.measures[to].bar === "dotted")} onClick={() => apply((d) => E.setBarline(d, to, d.measures[to].bar === "dotted" ? null : "dotted"))} title={t("Риска крапками")}>
            ┆
          </button>
          <button type="button" className={chip(doc.measures[to].brk === "line")} onClick={() => apply((d) => E.toggleBreak(d, to))} title={t("Новий рядок після такту")}>
            ↵
          </button>
          <button
            type="button"
            className={chip(doc.measures[to].brk === "section")}
            onClick={() => apply((d) => E.toggleBreak(d, to, "section"))}
            title={t("Кінець розділу: далі — ніби новий твір, повтори й D.C. не виходять за межі розділу")}
          >
            §
          </button>
        </Row>
        <Row label={t("Переходи")}>
          <button type="button" className={chip(!!measure.segno)} onClick={() => apply((d) => E.toggleNavMark(d, m, "segno"))} title={t("Сеньо: сюди веде D.S.")}>
            <NavGlyph kind="segno" />
          </button>
          <button type="button" className={chip(!!measure.coda)} onClick={() => apply((d) => E.toggleNavMark(d, m, "coda"))} title={t("Кода: сюди стрибають із «To Coda»")}>
            <NavGlyph kind="coda" />
          </button>
          <button type="button" className={chip(!!doc.measures[to].toCoda)} onClick={() => apply((d) => E.toggleNavMark(d, to, "toCoda"))} title={t("To Coda: після D.C. чи D.S. звідси — до коди")}>
            To <NavGlyph kind="coda" />
          </button>
          <button type="button" className={chip(!!doc.measures[to].fine)} onClick={() => apply((d) => E.toggleNavMark(d, to, "fine"))} title={t("Fine: після D.C. чи D.S. тут кінець")}>
            Fine
          </button>
          <button
            type="button"
            disabled={m === 0}
            className={chip(!!measure.mrpt)}
            onClick={() => apply((d) => E.toggleMeasureRepeat(d, m))}
            title={t("Повтор такту (%): звучить як попередній такт")}
          >
            <NavGlyph kind="mrpt" />
          </button>
        </Row>
        <div className="grid grid-cols-[1fr_auto] items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("Перехід наприкінці такту")}
            <select
              value={doc.measures[to].jump ?? ""}
              onChange={(ev) => apply((d) => E.setJump(d, to, (ev.target.value || null) as Jump | null, !!d.measures[to].jumpRep))}
              className={cx(inputBase, "h-9 text-sm")}
            >
              <option value="">{t("немає")}</option>
              {JUMPS.map((j) => (
                <option key={j} value={j}>
                  {j}
                </option>
              ))}
            </select>
          </label>
          {doc.measures[to].jump && (
            <label className="flex h-9 items-center gap-2 text-sm" title={t("Після переходу репризи граються знову (con rep.); типово — раз, з останньою вольтою")}>
              <input
                type="checkbox"
                checked={!!doc.measures[to].jumpRep}
                onChange={() => apply((d) => E.setJump(d, to, d.measures[to].jump ?? null, !d.measures[to].jumpRep))}
                className="h-4 w-4 accent-primary"
              />
              {t("з повторами")}
            </label>
          )}
        </div>
        <div className="grid grid-cols-[1fr_5.5rem] gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("Темп словами")}
            <input value={tempoText} onChange={(ev) => setTempoText(ev.target.value)} onBlur={saveTempo} placeholder={t("Помірно")} className={cx(inputBase, "h-9 text-sm")} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("♩ за хвилину")}
            <input value={bpm} inputMode="numeric" onChange={(ev) => setBpm(ev.target.value.replace(/\D/g, ""))} onBlur={saveTempo} placeholder="80" className={cx(inputBase, "h-9 text-sm")} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("Напис над тактом")}
            <input value={text} onChange={(ev) => setText(ev.target.value)} onBlur={() => text !== (measure?.text ?? "") && apply((d) => E.setMeasureText(d, m, text))} placeholder={t("Приспів")} className={cx(inputBase, "h-9 text-sm")} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground" title={t("Репетиційна позначка: буква чи число в рамці")}>
            {t("Позначка в рамці")}
            <input value={reh} onChange={(ev) => setReh(ev.target.value)} onBlur={() => reh !== (measure?.reh ?? "") && apply((d) => E.setRehearsal(d, m, reh))} placeholder="A" className={cx(inputBase, "h-9 text-sm")} />
          </label>
        </div>
      </div>
    </Section>
  )
}

function PartsSection({ doc, apply, onTryInstrument, onTryKit }: InspectorProps) {
  const t = useT()
  let staffBase = 0
  return (
    <Section icon={<Users className="h-4 w-4" />} title={t("Партії")}>
      <div className="space-y-2">
        {doc.parts.map((part, pi) => {
          const first = staffBase
          staffBase += part.staves.length
          return (
            <div key={part.id} className="space-y-2 rounded-lg border border-border bg-background p-2.5">
              <div className="flex items-center gap-1.5">
                <input
                  value={part.name}
                  onChange={(ev) => apply((d) => E.setPart(d, pi, { name: ev.target.value }))}
                  className={cx(inputBase, "h-9 flex-1 text-sm")}
                  aria-label={t("Назва партії")}
                  placeholder={t("Назва партії")}
                />
                <button type="button" className={chip(false)} onClick={() => apply((d) => E.movePart(d, pi, -1))} disabled={pi === 0} aria-label={t("Вище")}>
                  <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button type="button" className={chip(false)} onClick={() => apply((d) => E.movePart(d, pi, 1))} disabled={pi === doc.parts.length - 1} aria-label={t("Нижче")}>
                  <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={chip(false)}
                  disabled={doc.parts.length < 2}
                  onClick={() => window.confirm(t("Видалити партію «{a}» разом з її нотами?", { a: part.name || pi + 1 })) && apply((d) => ({ doc: E.removePart(d, pi), sel: { path: { m: 0, s: 0, v: 0, i: 0 } } }))}
                  aria-label={t("Видалити партію")}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div className="flex items-center gap-1.5">
                  {/* Ударні — у тому самому переліку, що й решта інструментів (значення «k» + програма набору):
                      обрав — партія стає ударною; обрав інструмент — знову звичайна. */}
                  <select
                    value={part.kit ? `k${part.program ?? 0}` : String(part.program ?? 0)}
                    onChange={(ev) => {
                      const v = ev.target.value
                      if (v.startsWith("k")) {
                        apply((d) => E.setPartKit(d, pi, Number(v.slice(1))))
                        onTryKit?.(Number(v.slice(1)))
                        return
                      }
                      const program = Number(v)
                      apply((d) => (part.kit ? E.setPartKit(d, pi, null, program) : E.setPart(d, pi, { program })))
                      // Одразу чути, який інструмент обрано (ударні — у програвачі).
                      onTryInstrument?.(program, first)
                    }}
                    className={cx(inputBase, "h-9 min-w-0 flex-1 text-sm")}
                    aria-label={part.kit ? t("Набір ударних") : t("Інструмент")}
                  >
                    {part.kit && (
                      <optgroup label={t("Ударні")}>
                        {DRUM_KITS.map((k) => (
                          <option key={k.program} value={`k${k.program}`}>
                            {t(k.label)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label={t("Інструменти")}>
                      {/* Інструмент із файлу, якого немає в переліку (саксофон тенор із табулатури) — видно своєю назвою. */}
                      {!part.kit && !INSTRUMENTS.some((i) => i.program === (part.program ?? 0)) && <option value={part.program ?? 0}>{t(instrumentLabel(part.program ?? 0))}</option>}
                      {INSTRUMENTS.map((i) => (
                        <option key={i.program} value={i.program}>
                          {instrumentOption(t(i.label), i.program)}
                        </option>
                      ))}
                    </optgroup>
                    {!part.kit && (
                      <optgroup label={t("Ударні")}>
                        {DRUM_KITS.map((k) => (
                          <option key={k.program} value={`k${k.program}`}>
                            {t(k.label)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  <button
                    type="button"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:text-foreground"
                    onClick={() => (part.kit ? onTryKit?.(part.program ?? 0) : onTryInstrument?.(part.program ?? 0, first))}
                    title={t("Послухати інструмент")}
                    aria-label={t("Послухати інструмент")}
                  >
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                {/*
                  Контрабас, туба й бас-гітара пишуться високо, а звучать низько.
                  Без цього вибір «Контрабас» для партії в середньому регістрі дає
                  звук на дві октави вище за справжній — чути як альт.
                */}
                <select
                  value={lineSounds(part, part.program ?? 0)}
                  onChange={(ev) => {
                    // Вибране записуємо як є, навіть коли це типове для інструмента. Раніше типове
                    // стирали (щоб зміна інструмента підлаштовувала звучання), але в нотах із MIDI
                    // партії «звучать як записано» (sounds: 0), а порожнє поле там при читанні знову
                    // стає 0 (lib/nota-store.ts): «на октаву нижче» для контрабаса мовчки зникало б.
                    const sounds = Number(ev.target.value)
                    apply((d) => E.setPart(d, pi, { sounds }))
                  }}
                  className={cx(inputBase, "h-9 text-sm")}
                  aria-label={t("Як звучить")}
                  title={t("Звучання нижче чи вище за запис — ноти не міняються")}
                >
                  <option value={0}>{t("Звучить як записано")}</option>
                  <option value={-1}>{t("На октаву нижче")}</option>
                  <option value={-2}>{t("На дві октави нижче")}</option>
                  <option value={1}>{t("На октаву вище")}</option>
                </select>
                {/* Строй транспонуючого інструмента (NotaPart.transpose, півтонів): ноти записано в строї, а звучать інакше. */}
                {!part.kit && (
                  <select
                    value={part.transpose ?? 0}
                    onChange={(ev) => apply((d) => E.setPart(d, pi, { transpose: Number(ev.target.value) }))}
                    className={cx(inputBase, "h-9 text-sm")}
                    aria-label={t("Строй інструмента")}
                    title={t("Транспонувальний інструмент: ноти записано в строї, а звучать інакше — ноти не міняються")}
                  >
                    <option value={0}>{t("Без строю (як записано)")}</option>
                    <option value={-2}>{t("У B (кларнет, корнет, труба): тоном нижче")}</option>
                    <option value={-3}>{t("У A (кларнет): малою терцією нижче")}</option>
                    <option value={-7}>{t("У F (валторна): квінтою нижче")}</option>
                    <option value={-9}>{t("У Es (альтовий ріжок, саксофон): великою секстою нижче")}</option>
                    <option value={-14}>{t("У B (тенор, баритон): ноною нижче")}</option>
                    <option value={3}>{t("У Es (малий кларнет): малою терцією вище")}</option>
                    {![0, -2, -3, -7, -9, -14, 3].includes(part.transpose ?? 0) && <option value={part.transpose ?? 0}>{t("Свій строй: {n} півтонів", { n: part.transpose ?? 0 })}</option>}
                  </select>
                )}
                {part.staves.map((st, k) =>
                  frettedKind(part.program) || st.tab ? <TabControls key={`tab${k}`} st={st} program={part.program} onChange={(tab) => apply((d) => E.setStaffTab(d, pi, k, tab ?? null))} /> : null,
                )}
                {part.staves.map((st, k) => (
                  <select
                    key={k}
                    value={(st.voices ?? []).join(",")}
                    onChange={(ev) =>
                      apply((d) => {
                        const out = JSON.parse(JSON.stringify(d)) as NotaDoc
                        const staffDef = out.parts[pi].staves[k]
                        if (ev.target.value) staffDef.voices = ev.target.value.split(",")
                        else delete staffDef.voices
                        return out
                      })
                    }
                    className={cx(inputBase, "h-9 text-sm")}
                    aria-label={t("Голоси нотоносця {a}:", { a: first + k + 1 })}
                    title={t("Хто співає на цьому нотоносці — щоб слухати голоси окремо")}
                  >
                    <option value="">{t("одна партія")}</option>
                    {ROLE_COMBOS.map((combo) => (
                      <option key={combo.join(",")} value={combo.join(",")}>
                        {combo.map((r) => t(roleLabel(r))).join(" + ")}
                      </option>
                    ))}
                  </select>
                ))}
              </div>
            </div>
          )
        })}
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={chip(false)} onClick={() => apply((d) => E.addPart(d, { name: t("Мелодія"), program: 73, staves: [{ clef: "G" }] }))}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {t("партія (скрипковий)")}
          </button>
          <button type="button" className={chip(false)} onClick={() => apply((d) => E.addPart(d, { name: t("Бас"), program: 42, staves: [{ clef: "F" }] }))}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {t("партія (басовий)")}
          </button>
          <button type="button" className={chip(false)} onClick={() => apply((d) => E.addPart(d, { name: t("Ударні"), program: 0, kit: true, staves: [{ clef: "perc" }] }))}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {t("ударні")}
          </button>
          <button type="button" className={chip(false)} onClick={() => apply((d) => E.addPart(d, { name: t("Фортепіано"), program: 0, staves: [{ clef: "G" }, { clef: "F" }] }))}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {t("фортепіано")}
          </button>
        </div>
      </div>
    </Section>
  )
}

/**
 * Табулатура нотоносця (гітара, бас — п. 70): показати під нотами чи замість них, строй, каподастр. Ноти ті
 * самі — табулатура показує, на якій струні й ладу кожна (lib/nota/guitar.ts), і так само грає звук.
 */
export function TabControls({ st, program, onChange }: { st: StaffDef; program?: number; onChange: (tab: StaffDef["tab"] | null) => void }) {
  const t = useT()
  const tab = st.tab
  const kind = frettedKind(program) ?? "guitar"
  const names = tuningNames(tab, program)
  const known = TUNINGS.find((x) => x.strings.join(" ") === names.join(" "))
  const list = TUNINGS.filter((x) => x.kind === kind || x === known)
  return (
    <div className="col-span-2 grid grid-cols-3 gap-1.5">
      <select
        value={tab ? (tab.only ? "only" : "tab") : ""}
        onChange={(ev) => onChange(ev.target.value ? { ...tab, only: ev.target.value === "only" } : null)}
        className={cx(inputBase, "h-9 min-w-0 text-sm")}
        aria-label={t("Табулатура")}
        title={t("Табулатура: на якій струні й ладу кожна нота (так само й звучить)")}
      >
        <option value="">{t("без табулатури")}</option>
        <option value="tab">{t("табулатура під нотами")}</option>
        <option value="only">{t("лише табулатура")}</option>
      </select>
      <select
        value={known?.id ?? "custom"}
        disabled={!tab}
        onChange={(ev) => {
          const pick = TUNINGS.find((x) => x.id === ev.target.value)
          if (pick) onChange({ ...tab, tuning: pick.strings })
        }}
        className={cx(inputBase, "h-9 min-w-0 text-sm")}
        aria-label={t("Строй")}
        title={t("Строй: відкриті струни")}
      >
        {list.map((x) => (
          <option key={x.id} value={x.id}>
            {t(x.label)}
          </option>
        ))}
        {!known && <option value="custom">{t("свій: {a}", { a: tuningLabel(names) })}</option>}
      </select>
      <select
        value={tab?.capo ?? 0}
        disabled={!tab}
        onChange={(ev) => onChange({ ...tab, capo: Number(ev.target.value) })}
        className={cx(inputBase, "h-9 min-w-0 text-sm")}
        aria-label={t("Каподастр")}
        title={t("Каподастр: лади в табулатурі рахуються від нього")}
      >
        <option value={0}>{t("без каподастра")}</option>
        {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
          <option key={n} value={n}>
            {t("каподастр: {a} лад", { a: n })}
          </option>
        ))}
      </select>
    </div>
  )
}

function MetaSection({ doc, apply, onNewScore }: InspectorProps) {
  const t = useT()
  const field = (key: keyof NotaDoc["meta"], label: string, placeholder = "") => (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {t(label)}
      <input
        value={(doc.meta[key] as string | undefined) ?? ""}
        onChange={(ev) => apply((d) => E.setMeta(d, { [key]: ev.target.value }))}
        placeholder={placeholder}
        className={cx(inputBase, "h-9 text-sm")}
      />
    </label>
  )
  return (
    <Section icon={<Info className="h-4 w-4" />} title={t("Про твір")}>
      <div className="grid grid-cols-2 gap-2">
        {field("subtitle", "Підзаголовок")}
        {field("composer", "Музика")}
        {field("lyricist", "Слова")}
        {field("arranger", "Обробка")}
        {field("translator", "Переклад")}
        {field("source", "Джерело")}
        <label className="col-span-2 flex flex-col gap-1 text-xs text-muted-foreground">
          {t("Акорди буквами: сі як")}
          <select value={doc.meta.chordNames ?? "B"} onChange={(ev) => apply((d) => E.setMeta(d, { chordNames: ev.target.value as "B" | "H" }))} className={cx(inputBase, "h-9 text-sm")}>
            <option value="B">{t("B (англійський запис)")}</option>
            <option value="H">{t("H (як у наших збірках)")}</option>
          </select>
        </label>
      </div>
      <button type="button" className={cx(secondaryButton, "mt-3 w-full")} onClick={onNewScore}>
        <BookOpen className="h-4 w-4" aria-hidden="true" />
        {t("Нові ноти з шаблону…")}
      </button>
    </Section>
  )
}

/**
 * Сеньо, кода й повтор такту на кнопках розділу «Такт» — малюнком: символів 𝄋 𝄌 𝄎 (U+1D10B…) немає в шрифтах Mac,
 * і кнопки були порожні (знайдено 25.11 під час запису уроків).
 */
function NavGlyph({ kind }: { kind: "segno" | "coda" | "mrpt" }) {
  return (
    <svg viewBox="0 0 16 16" className="inline-block h-4 w-4 align-[-3px]" aria-hidden="true">
      {kind === "segno" && (
        <>
          <path d="M11.2 4.6c-.6-1.2-1.8-1.9-3.2-1.9-1.8 0-3.1 1-3.1 2.5 0 1.6 1.6 2.2 3.1 2.7s3.1 1.1 3.1 2.8c0 1.5-1.3 2.5-3.1 2.5-1.4 0-2.6-.7-3.2-1.9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <path d="M4 13.6 12 2.4" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
          <circle cx="4.1" cy="7.4" r="1.05" fill="currentColor" />
          <circle cx="11.9" cy="8.6" r="1.05" fill="currentColor" />
        </>
      )}
      {kind === "coda" && (
        <>
          <ellipse cx="8" cy="8" rx="3.7" ry="4.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 1.2v13.6M1.4 8h13.2" stroke="currentColor" strokeWidth="1.1" />
        </>
      )}
      {kind === "mrpt" && (
        <>
          <path d="M12.4 3.6 3.6 12.4" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
          <circle cx="4.6" cy="5" r="1.35" fill="currentColor" />
          <circle cx="11.4" cy="11" r="1.35" fill="currentColor" />
        </>
      )}
    </svg>
  )
}
