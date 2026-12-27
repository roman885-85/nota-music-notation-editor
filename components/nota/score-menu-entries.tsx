"use client"

/**
 * Пункти контекстного меню нот (components/nota/score-menu.tsx). Власник 25.11: «правою кнопкою на партитурі — меню з
 * швидкими діями й редагуванням: поставити ноту сюди, видалити паузу, додати паузу…»; «кожна нота й знак у партитурі
 * мають мати свої властивості, які редагуються в контекстному меню».
 *  - На ноті чи паузі — швидкі дії, тривалість, далі розділи властивостей (динаміка, вилки, штрихи, прикраси, ліги,
 *    знак при ноті, ремарка/акорд/темп, педаль, вигляд, прийоми гри) і розділ такту.
 *  - На знаку (динаміка, вилка, ліга, штрих, темп, ремарка, педаль, ключ, ключові знаки, розмір, риска, вольта,
 *    переходи, напис, склад, тріоль) — одразу його властивості, а нота й такт — розділами нижче.
 *  - У виділених тактах (Shift+натиск) — дії з тактами.
 * Усі зміни — тими самими правками, що й панель «Властивості» (lib/nota/edit.ts), тож відмінити можна як завжди.
 */
import * as E from "@/lib/nota/edit"
import type { T } from "@/lib/i18n"
import { eventAt, parseEventId, staffOwner, type EventPath, type MeasureContext } from "@/lib/nota/score"
import { keyTitle, parsePitch, pitchTitle, type Pitch } from "@/lib/nota/music"
import { parseSign } from "@/lib/nota/score-signs"
import { guideTopic } from "./notation-guide-data"
import { JUMPS, type Barline, type FermataKind, type NoteEvent, type NoteHead, type NotaDoc, type RestEvent, type Tempo } from "@/lib/nota/types"
import type { MenuEntry } from "./score-menu"
import type { ScoreContext } from "./score-view"
import { NoteIcon } from "./note-icon"
import { DURATIONS } from "./durations"
import { ARTICULATIONS, CLEFS, DYNAMICS, FERMATAS, JAZZ, MORE_DYNAMICS, OCTAVE_NAME, ORNAMENTS, TECHNIQUES, TIMES } from "./inspector"
import { frettedKind, tuningNames } from "@/lib/nota/guitar"

export type MenuArgs = {
  menu: ScoreContext
  doc: NotaDoc
  ctx: MeasureContext[]
  sel: E.Selection | null
  t: T
  mac: boolean
  /** Тривалість набору (палітра) і крапка — для «Вставити паузу / ноту», «Раніше / Пізніше». */
  dur: string
  dotted: boolean
  clip: E.Clip | null
  canUndo: boolean
  canRedo: boolean
  /** Правка (не набір): fn отримує поточні ноти; sound — після правки заграти виділене. */
  edit: (fn: (d: NotaDoc) => E.EditResult | NotaDoc, sound?: boolean) => void
  play: (path: EventPath) => void
  copyEvent: (path: EventPath) => void
  pasteAt: (path: EventPath) => void
  copyRange: () => void
  cutRange: () => void
  pasteRange: () => void
  undo: () => void
  redo: () => void
  /** Поле складу куплету verse під виділеною нотою (вкладка «Слова»). */
  lyrics: (verse: number) => void
  /** Довідник знаків (на потрібному знаку). */
  guide: (topic?: string) => void
}

type Ev = NoteEvent | RestEvent

const ACCIDENTALS: [number, string, string][] = [
  [1, "♯", "Дієз"],
  [-1, "♭", "Бемоль"],
  [0, "♮", "Бекар"],
  [2, "×", "Дубль-дієз"],
  [-2, "♭♭", "Дубль-бемоль"],
]
const HEADS: [NoteHead | null, string][] = [
  [null, "голівка звичайна"],
  ["x", "хрестик (приглушено)"],
  ["diamond", "ромб (флажолет)"],
  ["slash", "риска (лише ритм)"],
  ["triangle", "трикутник"],
  ["square", "квадрат"],
  ["paren", "у дужках (тихіше)"],
]
const BARS: [Barline | null, string][] = [
  [null, "Звичайна риска"],
  ["double", "Подвійна риска"],
  ["final", "Кінцева риска"],
  ["heavy", "Жирна риска"],
  ["dashed", "Риска штрихами"],
  ["dotted", "Риска крапками"],
  ["none", "Без риски"],
]
const NAV_MARKS: ["segno" | "coda" | "toCoda" | "fine", string][] = [
  ["segno", "Сеньо: сюди веде D.S."],
  ["coda", "Кода: сюди стрибають із «To Coda»"],
  ["toCoda", "To Coda: після D.C. чи D.S. звідси — до коди"],
  ["fine", "Fine: після D.C. чи D.S. тут кінець"],
]
const ORNAMENT_SET = new Set<string>([...ORNAMENTS.map((x) => x.a), "gl"])
const TECHNIQUE_SET = new Set<string>([...TECHNIQUES.map((x) => x.a), ...JAZZ.map((x) => x.a)])

/** Темп із поля: удари за хвилину чи слова; порожньо в обох — темпу немає. */
function tempoWith(cur: Tempo | undefined, patch: { bpm?: string; text?: string }): Tempo | null {
  const bpm = patch.bpm !== undefined ? Number(patch.bpm.replace(",", ".").replace(/[^\d.]/g, "")) || undefined : cur?.bpm
  const text = patch.text !== undefined ? patch.text.trim() || undefined : cur?.text
  if (!bpm && !text) return null
  return { ...(bpm ? { bpm: Math.round(bpm), beat: cur?.beat ?? "4" } : {}), ...(text ? { text } : {}) }
}

export function buildScoreMenu(a: MenuArgs): { title: string; entries: MenuEntry[] } | null {
  const { doc, ctx, t, menu } = a
  const mod = a.mac ? "⌘" : "Ctrl+"
  const alt = a.mac ? "⌥" : "Alt+"
  const curDur = a.dotted ? `${a.dur}.` : a.dur
  const run = (fn: (d: NotaDoc) => E.EditResult | NotaDoc, sound = false) => () => a.edit(fn, sound)
  const measureNo = (m: number) => ctx[m]?.number ?? m + 1
  const measureTitle = (m: number) => t("Такт {a}", { a: measureNo(m) })
  const name = (p: Pitch) => `${pitchTitle(t, p)} (${t(OCTAVE_NAME[p.octave] ?? String(p.octave))})`
  const durIcon = (
    <span className="inline-flex items-end">
      <NoteIcon base={Number(a.dur)} className="h-4 w-3" />
      {a.dotted && <span className="-ml-0.5 font-bold leading-none">.</span>}
    </span>
  )
  const tail: MenuEntry[] = [
    { kind: "sep" },
    {
      kind: "row",
      label: "",
      buttons: [
        { label: t("Відмінити"), title: `${t("Відмінити")} (${mod}Z)`, disabled: !a.canUndo, run: a.undo },
        { label: t("Повторити"), title: `${t("Повторити")} (${a.mac ? "⇧⌘Z" : "Ctrl+Y"})`, disabled: !a.canRedo, run: a.redo },
      ],
    },
  ]

  // ── Сторінки властивостей події ──
  const dynPage = (path: EventPath, e: Ev): MenuEntry[] => {
    const sel = { path }
    const btn = (d: string) => ({ label: <span className="font-serif italic">{d}</span>, title: d, active: e.dyn === d, run: run((x) => E.setDynamic(x, sel, d)) })
    return [
      { kind: "row", label: "", buttons: DYNAMICS.map(btn) },
      { kind: "row", label: "", buttons: MORE_DYNAMICS.map(btn) },
      { label: t("Прибрати динаміку"), disabled: !e.dyn, run: run((x) => E.setDynamic(x, sel, null)) },
    ]
  }
  const hpPage = (path: EventPath, e: Ev): MenuEntry[] => {
    const sel = { path }
    const hp = e.hp
    return [
      { label: t("Крещендо: почати тут"), icon: <span>&lt;</span>, checked: hp === "<" || hp === "<!", run: run((x) => E.setHairpin(x, sel, "<")) },
      { label: t("Димінуендо: почати тут"), icon: <span>&gt;</span>, checked: hp === ">" || hp === ">!", run: run((x) => E.setHairpin(x, sel, ">")) },
      { label: t("Закінчити вилку на цій ноті"), checked: hp === "!" || hp === "<!" || hp === ">!", run: run((x) => E.setHairpin(x, sel, "!")) },
      { label: t("Прибрати вилку"), disabled: !hp, run: run((x) => E.setHairpin(x, sel, null)) },
    ]
  }
  const articPage = (path: EventPath, e: Ev): MenuEntry[] => {
    const sel = { path }
    const out: MenuEntry[] = ARTICULATIONS.map((x) => ({
      label: t(x.label),
      icon: <span className="text-base leading-none">{x.glyph}</span>,
      checked: !!e.art?.includes(x.a),
      run: run((d) => E.toggleArticulation(d, sel, x.a)),
    }))
    if (e.art?.includes("fermata"))
      out.push({
        kind: "row",
        label: t("Фермата"),
        buttons: FERMATAS.map((f) => ({ label: t(f.short), title: t(f.label), active: (e.fermataKind ?? "") === f.k, run: run((d) => E.setFermataKind(d, sel, (f.k || null) as FermataKind | null)) })),
      })
    return out
  }
  const ornamentPage = (path: EventPath, e: NoteEvent): MenuEntry[] => {
    const sel = { path }
    const out: MenuEntry[] = ORNAMENTS.map((x) => ({ label: t(x.label), checked: !!e.art?.includes(x.a), run: run((d) => E.toggleArticulation(d, sel, x.a), true) }))
    out.push({ label: t("Глісандо: ковзання до наступної ноти"), checked: !!e.gl, run: run((d) => E.toggleGliss(d, sel)) })
    out.push({
      kind: "row",
      label: t("Тремоло"),
      buttons: [1, 2, 3].map((n) => ({ label: "⫽".repeat(n), title: t("Тремоло: {a} риски — нота дрібно повторюється", { a: n }), active: e.trem === n, run: run((d) => E.setTremolo(d, sel, n)) })),
    })
    if (e.art?.includes("trill"))
      out.push({
        kind: "row",
        label: "tr",
        buttons: (
          [
            [null, t("tr: за тональністю")],
            [1, "tr ♯"],
            [-1, "tr ♭"],
            [0, "tr ♮"],
          ] as const
        ).map(([v, l]) => ({ label: l, title: l, active: (e.trillAlter ?? null) === v, run: run((d) => E.setTrillAlter(d, sel, v)) })),
      })
    return out
  }
  const techPage = (path: EventPath, e: NoteEvent): MenuEntry[] => {
    const sel = { path }
    return [
      ...[...TECHNIQUES, ...JAZZ].map((x) => ({ label: t(x.label), checked: !!e.art?.includes(x.a), run: run((d) => E.toggleArticulation(d, sel, x.a)) })),
      {
        kind: "row",
        label: t("Октавна лінія"),
        buttons: (
          [
            [1, "8va"],
            [-1, "8vb"],
            [2, "15ma"],
          ] as const
        ).map(([v, l]) => ({ label: <span className="font-serif italic">{l}</span>, title: t("Лінія {a} над нотою: звучить інакше, ніж записано", { a: l }), active: e.ott === v, run: run((d) => E.setOttava(d, sel, v)) })),
      },
      {
        kind: "input",
        label: t("Аплікатура: цифри для нот акорду знизу вгору через кому"),
        value: (e.fing ?? []).map((x) => x ?? "").join(",").replace(/,+$/, ""),
        placeholder: t("аплікатура: 1,3,5"),
        submit: (v) => a.edit((d) => E.setFingering(d, sel, v)),
      },
      {
        kind: "input",
        label: t("Цифровка (генерал-бас): числа згори вниз через пробіл, #6, b7"),
        value: e.fb ?? "",
        placeholder: t("цифровка: 6 4"),
        submit: (v) => a.edit((d) => E.setFiguredBass(d, sel, v)),
      },
    ]
  }
  const tiesPage = (path: EventPath, e: NoteEvent, k: number | undefined): MenuEntry[] => {
    const one: E.Selection = k !== undefined && e.n.length > 1 ? { path, note: k } : { path }
    const tied = k !== undefined && e.n.length > 1 ? !!e.n[k]?.includes("~") : e.n.some((x) => x.includes("~"))
    const out: MenuEntry[] = [{ label: t("Ліга з наступною (однаковою) нотою"), keys: "T", checked: tied, run: run((d) => E.toggleTie(d, one)) }]
    if (tied) out.push({ label: t("Пунктирна ліга (лише для частини куплетів)"), checked: !!e.tieDash, run: run((d) => E.toggleNoteFlag(d, { path }, "tieDash")) })
    out.push(
      { kind: "sep" },
      { label: t("Фразувальна ліга до наступної"), keys: "S", run: run((d) => E.slurToNext(d, { path })) },
      { label: t("Пунктирна фразувальна ліга до наступної"), run: run((d) => E.slurToNext(d, { path }, true)) },
      { label: t("Фразувальна ліга починається тут"), checked: e.sl === "(" || e.sl === ")(", run: run((d) => E.setSlur(d, { path }, "(")) },
      { label: t("Фразувальна ліга закінчується тут"), checked: e.sl === ")" || e.sl === ")(", run: run((d) => E.setSlur(d, { path }, ")")) },
    )
    if (e.sl === "(" || e.sl === ")(") out.push({ label: t("Прибрати фразувальну лігу (з її кінцем)"), run: run((d) => E.removeSlur(d, { path })) })
    if (e.slDash === "(" || e.slDash === ")(") out.push({ label: t("Прибрати пунктирну фразувальну лігу"), run: run((d) => E.removeSlur(d, { path }, true)) })
    out.push({ kind: "sep" }, { label: t("l.v.: звук не глушиться до кінця такту"), checked: !!e.lv, run: run((d) => E.toggleNoteFlag(d, { path }, "lv")) })
    return out
  }
  const textPage = (path: EventPath, e: Ev): MenuEntry[] => {
    const sel = { path }
    return [
      { kind: "input", label: t("Ремарка"), value: e.txt ?? "", placeholder: t("rit., a tempo, соло"), submit: (v) => a.edit((d) => E.setText(d, sel, v)) },
      { kind: "input", label: t("Акорд буквами"), value: e.h ?? "", placeholder: "Am, D7/F#", submit: (v) => a.edit((d) => E.setChordSymbol(d, sel, v)) },
      {
        kind: "input",
        label: t("Темп з цієї ноти: ударів за хвилину"),
        value: e.tempo?.bpm ? String(e.tempo.bpm) : "",
        placeholder: "96",
        submit: (v) => a.edit((d) => E.setEventTempo(d, sel, tempoWith(e.tempo, { bpm: v }))),
      },
      { kind: "input", label: t("Темп словами"), value: e.tempo?.text ?? "", placeholder: t("Помірно"), submit: (v) => a.edit((d) => E.setEventTempo(d, sel, tempoWith(e.tempo, { text: v }))) },
    ]
  }
  const pedalPage = (path: EventPath, e: Ev): MenuEntry[] => {
    const sel = { path }
    return [
      { label: t("Натиснути педаль"), icon: <span className="font-serif italic">Ped.</span>, checked: e.ped === "d", run: run((d) => E.setPedal(d, sel, "d")) },
      { label: t("Відпустити педаль"), icon: <span>✱</span>, checked: e.ped === "u", run: run((d) => E.setPedal(d, sel, "u")) },
      { label: t("Перебрати педаль: відпустити й одразу натиснути"), checked: e.ped === "c", run: run((d) => E.setPedal(d, sel, "c")) },
      { kind: "sep" },
      { label: t("Середня педаль (sostenuto): тримає ноти, що звучать"), checked: e.sost === "d", run: run((d) => E.setPedal2(d, sel, "sost", "d")) },
      { label: t("Відпустити середню педаль"), checked: e.sost === "u", run: run((d) => E.setPedal2(d, sel, "sost", "u")) },
      { label: t("Ліва педаль: una corda — тихіше, м'якше"), checked: e.uc === "d", run: run((d) => E.setPedal2(d, sel, "uc", "d")) },
      { label: t("Tre corde: відпустити ліву педаль"), checked: e.uc === "u", run: run((d) => E.setPedal2(d, sel, "uc", "u")) },
    ]
  }
  const accidPage = (path: EventPath, e: NoteEvent, k: number | undefined): MenuEntry[] => {
    const sel: E.Selection = k !== undefined && e.n.length > 1 ? { path, note: k } : { path }
    const cur = parsePitch(e.n[k ?? 0] ?? "")?.alter
    return [
      ...ACCIDENTALS.map(([v, g, l]) => ({ label: t(l), icon: <span className="text-base leading-none">{g}</span>, checked: cur === v, run: run((d) => E.setAlter(d, sel, v), true) })),
      { kind: "sep" },
      { label: t("Інше написання: до♯ ↔ ре♭"), run: run((d) => E.respell(d, sel), true) },
    ]
  }
  /** Нота гітари чи баса (або нотоносця з табулатурою): її гітарні прийоми й струна — в одному розділі «Гітара». */
  const guitarOf = (path: EventPath): number => {
    const own = staffOwner(doc, path.s)
    const part = doc.parts[own.part]
    const st = part?.staves[own.local]
    return part && !part.kit && (frettedKind(part.program) || st?.tab) ? tuningNames(st?.tab, part.program).length : 0
  }
  /**
   * Розділ «Гітара» (меню правою кнопкою на гітарній ноті, на цифрі табулатури, на H/P, підтяжці, вібрато, P.M.): усе,
   * що в панелі «Позначки» лежить у ряду «Гітара», і ще удар, в'їзд і з'їзд, флажолет, мертва й примарна нота, l.v.
   * k — нота акорду для струни (на весь акорд — перша).
   */
  const guitarPage = (path: EventPath, e: NoteEvent, k: number | undefined): MenuEntry[] => {
    const sel = { path }
    const strings = guitarOf(path)
    const bend = e.bend ?? 0
    const kk = k ?? 0
    const has = (x: string) => !!e.art?.includes(x as never)
    const out: MenuEntry[] = [
      { label: t("Легато лівою рукою до наступної ноти: вище — hammer-on (H), нижче — pull-off (P)"), checked: !!e.hopo, run: run((d) => E.toggleHopo(d, sel), true) },
      { label: t("Слайд: палець ковзає струною до наступної ноти"), checked: !!e.gl, run: run((d) => E.toggleGliss(d, sel)) },
      { label: t("Приглушення долонею (palm mute): коротко й глухо"), checked: has("palmMute"), run: run((d) => E.toggleArticulation(d, sel, "palmMute"), true) },
      { label: t("Вібрато: висота дрібно коливається"), checked: has("vibrato"), run: run((d) => E.toggleArticulation(d, sel, "vibrato"), true) },
      {
        kind: "row",
        label: t("Підтяжка"),
        buttons: (
          [
            [0, "—"],
            [0.5, "¼"],
            [1, "½"],
            [2, "full"],
            [3, "1½"],
            [4, "2"],
          ] as const
        ).map(([v, l]) => ({ label: v ? `↗ ${l}` : l, title: v ? t("Підтяжка струни: на скільки піднімається звук") + ` (${l})` : t("без підтяжки"), active: bend === v, run: run((d) => E.setBend(d, sel, v || null, { rel: e.bendRel, pre: e.bendPre }), true) })),
      },
    ]
    if (bend > 0) {
      out.push({ label: t("Після підтяжки — повернути назад"), checked: !!e.bendRel, run: run((d) => E.setBend(d, sel, bend, { rel: !e.bendRel, pre: e.bendPre }), true) })
      out.push({ label: t("Струну підтягнуто ще до удару"), checked: !!e.bendPre, run: run((d) => E.setBend(d, sel, bend, { rel: e.bendRel, pre: !e.bendPre }), true) })
    }
    out.push(
      {
        kind: "row",
        label: t("Удар по струнах"),
        buttons: [
          { label: "⊓ ↓", title: t("Удар униз"), active: has("downBow"), run: run((d) => E.setStrum(d, sel, has("downBow") ? null : "down"), true) },
          { label: "V ↑", title: t("Удар угору"), active: has("upBow"), run: run((d) => E.setStrum(d, sel, has("upBow") ? null : "up"), true) },
        ],
      },
      {
        kind: "row",
        label: t("В'їзд на ноту й з'їзд з неї"),
        buttons: (
          [
            ["in", "scoop", "↗•", "В'їзд знизу"],
            ["in", "plop", "↘•", "В'їзд згори"],
            ["out", "doit", "•↗", "З'їзд угору"],
            ["out", "falloff", "•↘", "З'їзд униз"],
          ] as const
        ).map(([edge, a, l, title]) => ({ label: l, title: t(title), active: has(a), run: run((d) => E.setSlideEdge(d, sel, edge, has(a) ? null : a), true) })),
      },
      { label: t("Флажолет: прозоро й тихіше"), checked: has("harmonic") || e.head === "diamond", run: run((d) => (e.head === "diamond" ? E.setNoteHead(d, sel, null) : E.toggleArticulation(d, sel, "harmonic")), true) },
      { label: t("Мертва нота (X): глухий удар без звуку"), checked: e.head === "x", run: run((d) => E.setNoteHead(d, sel, e.head === "x" ? null : "x"), true) },
      { label: t("Примарна нота (у дужках): тихіше"), checked: e.head === "paren", run: run((d) => E.setNoteHead(d, sel, e.head === "paren" ? null : "paren"), true) },
      { label: t("l.v.: звук не глушиться до кінця такту"), checked: !!e.lv, run: run((d) => E.toggleNoteFlag(d, sel, "lv")) },
    )
    if (strings && (k !== undefined || e.n.length === 1)) {
      const one = { path, note: kk }
      const cur = e.strNo?.[kk] ?? 0
      out.push({
        kind: "row",
        label: t("Струна"),
        buttons: [
          { label: t("сама"), title: t("На якій струні грати ноту (лад рахується сам); «сама» — вибирає табулатура"), active: !cur, run: run((d) => E.setString(d, one, kk, null), true) },
          ...Array.from({ length: strings }, (_, i) => i + 1).map((n) => ({ label: String(n), title: t("струна {a}", { a: n }), active: cur === n, run: run((d) => E.setString(d, one, kk, n), true) })),
        ],
      })
    }
    return out
  }
  const lookPage = (path: EventPath, e: NoteEvent): MenuEntry[] => {
    const sel = { path }
    return [
      ...HEADS.map(([h, l]) => ({ label: t(l), checked: (e.head ?? null) === h, run: run((d) => E.setNoteHead(d, sel, h)) })),
      { kind: "sep" },
      {
        kind: "row",
        label: t("Штиль"),
        buttons: (
          [
            ["up", "вгору"],
            ["down", "вниз"],
            [null, "сам"],
          ] as const
        ).map(([v, l]) => ({ label: t(l), title: t(l), active: (e.stem ?? null) === v, run: run((d) => E.setStem(d, sel, v)) })),
      },
      {
        kind: "row",
        label: t("Ребро"),
        buttons: (
          [
            ["start", "почати", "Почати нове ребро з цієї ноти"],
            ["mid", "з'єднати", "З'єднати з попередньою"],
            ["none", "окремо", "Окремо, з прапорцем"],
            [null, "сам", "Як за розміром"],
          ] as const
        ).map(([v, l, title]) => ({ label: t(l), title: t(title), active: (e.bm ?? null) === v, run: run((d) => E.setBeam(d, sel, v)) })),
      },
      { kind: "sep" },
      { label: e.grace === "long" ? t("Форшлаг довгий (аподжатура)") : t("Форшлаг"), checked: !!e.grace, run: run((d) => E.toggleGrace(d, sel)) },
      { label: t("Нота-підказка: дрібна, не звучить"), checked: !!e.cue, run: run((d) => E.toggleNoteFlag(d, sel, "cue")) },
    ]
  }
  const lyricsPage = (path: EventPath, e: NoteEvent, verse: number): MenuEntry[] => [
    { label: t("Правити склад (куплет {a})", { a: verse + 1 }), keys: "L", strong: true, run: () => a.lyrics(verse) },
    { label: t("Прибрати склад"), disabled: !e.l?.[verse], run: run((d) => E.setSyllable(d, path, verse, "")) },
  ]
  const tupletPage = (path: EventPath): MenuEntry[] => [{ label: t("Прибрати тріоль"), run: run((d) => E.removeTuplet(d, { path: path.t === undefined ? { ...path, t: 0 } : path })) }]

  // ── Сторінки такту ──
  const lastSet = (m: number, has: (k: number) => boolean) => {
    for (let k = Math.min(m, doc.measures.length - 1); k > 0; k--) if (has(k)) return k
    return 0
  }
  const keyPage = (m: number): MenuEntry[] => {
    const mc = ctx[m]
    const set = (k: number, mode = mc.mode) => run((d) => E.setKey(d, m, k, mode))
    const btn = (k: number) => ({ label: `${Math.abs(k)}${k > 0 ? "♯" : "♭"}`, title: keyTitle(t, k, mc.mode), active: mc.key === k, run: set(k) })
    return [
      { label: t("Без знаків"), checked: mc.key === 0, run: set(0) },
      { kind: "row", label: "♯", buttons: [1, 2, 3, 4, 5, 6, 7].map(btn) },
      { kind: "row", label: "♭", buttons: [-1, -2, -3, -4, -5, -6, -7].map(btn) },
      {
        kind: "row",
        label: t("Лад"),
        buttons: (
          [
            ["major", "мажор"],
            ["minor", "мінор"],
          ] as const
        ).map(([mode, l]) => ({ label: t(l), title: keyTitle(t, mc.key, mode), active: mc.mode === mode, run: set(mc.key, mode) })),
      },
    ]
  }
  const timePage = (m: number): MenuEntry[] => [{ kind: "row", label: "", buttons: TIMES.map((x) => ({ label: x, title: x, active: ctx[m].timeText === x, run: run((d) => E.setTime(d, m, x)) })) }]
  const clefPage = (m: number, s: number): MenuEntry[] => CLEFS.map((c) => ({ label: t(c.label), checked: ctx[m]?.clefs[s] === c.c, run: run((d) => E.setClef(d, m, s, c.c)) }))
  /** Межа після такту after: риска, кінець повтору й новий рядок — його, початок повтору — наступного. */
  const barPage = (after: number): MenuEntry[] => {
    const meas = doc.measures[after]
    const next = doc.measures[after + 1]
    const out: MenuEntry[] = []
    if (meas) {
      out.push(...BARS.map(([b, l]) => ({ label: t(l), checked: (meas.bar ?? null) === b, run: run((d) => E.setBarline(d, after, b)) })))
      out.push({ kind: "sep" }, { label: t("Кінець повтору :|"), checked: !!meas.repEnd, run: run((d) => E.toggleRepeatEnd(d, after)) })
    }
    if (next) out.push({ label: t("Початок повтору |:"), checked: !!next.repStart, run: run((d) => E.toggleRepeatStart(d, after + 1)) })
    if (meas)
      out.push(
        { kind: "sep" },
        { label: t("Новий рядок після такту"), checked: meas.brk === "line", run: run((d) => E.toggleBreak(d, after)) },
        { label: t("Кінець розділу після такту"), checked: meas.brk === "section", run: run((d) => E.toggleBreak(d, after, "section")) },
      )
    return out
  }
  const endingPage = (m: number, span?: [number, number]): MenuEntry[] => {
    const cur = doc.measures[m]?.ending
    const key = (k: number) => JSON.stringify(doc.measures[k]?.ending ?? null)
    let from = span?.[0] ?? m
    let to = span?.[1] ?? m
    if (cur && !span) {
      while (from > 0 && key(from - 1) === key(m)) from--
      while (to < doc.measures.length - 1 && key(to + 1) === key(m)) to++
    }
    return [
      ...[[1], [2], [3], [1, 2]].map((nums) => ({ label: t("Вольта {a}", { a: nums.join(", ") }), checked: key(m) === JSON.stringify(nums), run: run((d) => E.setEnding(d, from, to, nums)) })),
      { label: t("Прибрати вольту"), disabled: !cur, run: run((d) => E.setEnding(d, from, to, null)) },
    ]
  }
  const navPage = (m: number): MenuEntry[] => {
    const meas = doc.measures[m]
    return [
      ...NAV_MARKS.map(([k, l]) => ({ label: t(l), checked: !!meas[k], run: run((d) => E.toggleNavMark(d, m, k)) })),
      { kind: "sep" },
      ...JUMPS.map((j) => ({ label: j, checked: meas.jump === j, run: run((d) => E.setJump(d, m, meas.jump === j ? null : j, !!meas.jumpRep)) })),
      ...(meas.jump ? [{ label: t("Після переходу — з повторами"), checked: !!meas.jumpRep, run: run((d) => E.setJump(d, m, meas.jump!, !meas.jumpRep)) }] : []),
    ]
  }
  const markingsPage = (m: number): MenuEntry[] => {
    const meas = doc.measures[m]
    return [
      { kind: "input", label: t("Напис над тактом"), value: meas.text ?? "", placeholder: t("Приспів"), submit: (v) => a.edit((d) => E.setMeasureText(d, m, v)) },
      { kind: "input", label: t("Репетиційна позначка"), value: meas.reh ?? "", placeholder: "A", submit: (v) => a.edit((d) => E.setRehearsal(d, m, v)) },
      {
        kind: "input",
        label: t("Темп такту: ударів за хвилину"),
        value: meas.tempo?.bpm ? String(meas.tempo.bpm) : "",
        placeholder: "96",
        submit: (v) => a.edit((d) => E.setMeasureTempo(d, m, tempoWith(meas.tempo, { bpm: v }))),
      },
      { kind: "input", label: t("Темп словами"), value: meas.tempo?.text ?? "", placeholder: t("Помірно"), submit: (v) => a.edit((d) => E.setMeasureTempo(d, m, tempoWith(meas.tempo, { text: v }))) },
    ]
  }
  const measureEntries = (m: number, s: number): MenuEntry[] => {
    const mc = ctx[m]
    const clef = CLEFS.find((c) => c.c === mc?.clefs[s])
    const meas = doc.measures[m]
    return [
      { label: t("Вставити такт перед"), run: run((d) => E.insertMeasures(d, m, 1)) },
      { label: t("Вставити такт після"), run: run((d) => E.insertMeasures(d, m + 1, 1)) },
      { label: t("Очистити такт"), run: run((d) => E.clearMeasures(d, m, m)) },
      { label: t("Видалити такт"), disabled: doc.measures.length < 2, run: run((d) => (d.measures.length > 1 ? E.deleteMeasures(d, m, m) : d)) },
      { kind: "sep" },
      { kind: "sub", label: t("Тональність з цього такту"), value: mc ? keyTitle(t, mc.key, mc.mode) : "", entries: keyPage(m) },
      { kind: "sub", label: t("Розмір з цього такту"), value: mc?.timeText, entries: timePage(m) },
      { kind: "sub", label: t("Ключ з цього такту"), value: clef ? t(clef.label) : "", entries: clefPage(m, s) },
      { kind: "sub", label: t("Риска й повтори"), entries: barPage(m) },
      { kind: "sub", label: t("Вольта"), value: meas.ending?.join(", "), entries: endingPage(m) },
      { kind: "sub", label: t("Переходи"), value: meas.jump ?? [meas.segno && "Segno", meas.coda && "Coda", meas.fine && "Fine", meas.toCoda && "To Coda"].filter(Boolean).join(" "), entries: navPage(m) },
      { kind: "sub", label: t("Напис, позначка, темп"), value: meas.text ?? meas.reh ?? "", entries: markingsPage(m) },
      ...(m === 0 ? [{ label: t("Затакт (неповний перший такт)"), checked: !!meas.pickup, run: run((d) => E.setPickup(d, !d.measures[0].pickup)) }] : []),
    ]
  }

  // ── Нота чи пауза: швидкі дії, тривалість, розділи властивостей, такт ──
  const eventEntries = (at: EventPath, noteIdx: number | undefined, withHere: boolean): MenuEntry[] | null => {
    // Тріоль цілком (знак тріолі) — її перша нота.
    const path: EventPath = at.t === undefined && isTuplet(at) ? { ...at, t: 0 } : at
    const ev = eventAt(doc, path)
    if (!ev) return null
    const mc = ctx[path.m]
    const own = staffOwner(doc, path.s)
    const part = doc.parts[own.part]
    const here: Pitch | null =
      withHere && menu.staff && menu.staff.m === path.m && menu.staff.s === path.s && !part?.kit && !part?.staves[own.local]?.tab?.only
        ? E.pitchAtStaffStep(mc?.clefs[path.s] ?? "G", mc?.key ?? 0, menu.staff.steps)
        : null
    const onLine = (x: Pitch, y: Pitch) => x.step === y.step && x.octave === y.octave
    const rest = "r" in ev
    const note = rest ? null : (ev as NoteEvent)
    const pitches = note ? note.n.map((x) => parsePitch(x)).filter((x): x is Pitch => !!x) : []
    const chordNote = pitches.length > 1 && noteIdx !== undefined && noteIdx < pitches.length ? noteIdx : undefined
    const target = pitches.length === 1 ? pitches[0] : chordNote !== undefined ? pitches[chordNote] : undefined
    const whole: E.Selection = { path }
    const one: E.Selection = chordNote !== undefined ? { path, note: chordNote } : whole
    const entries: MenuEntry[] = []

    if (rest) {
      if (here) entries.push({ label: t("Поставити сюди ноту {a}", { a: name(here) }), strong: true, run: run((d) => E.placeNote(d, whole, here), true) })
      entries.push({ label: t("Видалити паузу"), keys: "Delete", run: run((d) => E.remove(d, whole)) })
      entries.push({ label: t("Вставити паузу перед нею"), icon: durIcon, keys: "Shift+0", run: run((d) => E.insertRest(d, whole, curDur)) })
      if (!here) entries.push({ label: t("Пауза → нота"), run: run((d) => E.toggleRest(d, whole), true) })
      if (path.v > 0) entries.push({ label: t("Прибрати голос {a} у цьому такті", { a: path.v + 1 }), run: run((d) => E.removeVoice(d, path.m, path.s, path.v)) })
    } else {
      if (here && target && !onLine(target, here))
        entries.push({
          label: chordNote !== undefined ? t("Ця нота акорду — сюди: {a}", { a: name(here) }) : t("Висота сюди: {a}", { a: name(here) }),
          strong: true,
          run: run((d) => E.placeNote(d, one, here), true),
        })
      if (here && !pitches.some((p) => onLine(p, here))) entries.push({ label: t("Додати до акорду: {a}", { a: name(here) }), run: run((d) => E.addToChord(d, whole, here), true) })
      if (here) entries.push({ label: t("Вставити перед нею ноту {a}", { a: name(here) }), icon: durIcon, run: run((d) => E.insertNote(d, whole, curDur, here), true) })
      entries.push({ label: chordNote !== undefined ? t("Видалити цю ноту акорду") : t("Видалити ноту"), keys: "Delete", run: run((d) => E.remove(d, one)) })
      entries.push({ label: t("Нота → пауза"), run: run((d) => E.toggleRest(d, whole)) })
      entries.push({ label: t("Вставити паузу перед нею"), icon: durIcon, keys: "Shift+0", run: run((d) => E.insertRest(d, whole, curDur)) })
      // Другий голос (і далі) — прибрати з такту разом із нотами: голос, доданий не туди.
      if (path.v > 0) entries.push({ label: t("Прибрати голос {a} у цьому такті", { a: path.v + 1 }), run: run((d) => E.removeVoice(d, path.m, path.s, path.v)) })
      entries.push({ kind: "sep" })
      entries.push({
        kind: "row",
        label: "",
        buttons: [
          { label: `← ${t("Раніше")}`, title: `${t("Раніше")} (${alt}←)`, run: run((d) => E.shiftNote(d, whole, curDur, -1)) },
          { label: `${t("Пізніше")} →`, title: `${t("Пізніше")} (${alt}→)`, run: run((d) => E.shiftNote(d, whole, curDur, 1)) },
        ],
      })
      entries.push({
        kind: "row",
        label: "",
        buttons: [
          { label: t("півтон ↑"), title: `${t("Півтон вище")} (↑)`, run: run((d) => E.semitone(d, one, 1), true) },
          { label: t("півтон ↓"), title: `${t("Півтон нижче")} (↓)`, run: run((d) => E.semitone(d, one, -1), true) },
          { label: t("октава ↑"), title: `${t("Октава вище")} (${mod}↑)`, run: run((d) => E.octave(d, one, 1), true) },
          { label: t("октава ↓"), title: `${t("Октава нижче")} (${mod}↓)`, run: run((d) => E.octave(d, one, -1), true) },
        ],
      })
    }
    entries.push({ kind: "sep" })
    const base = /^(\d+)/.exec(ev.d)?.[1]
    entries.push({
      kind: "row",
      label: "",
      buttons: [
        ...DURATIONS.map((x) => ({
          label: <NoteIcon base={Number(x.d)} className="h-5 w-4" />,
          title: `${t(x.label)} (${x.key})`,
          active: base === x.d,
          run: run((d) => E.setDuration(d, whole, x.d)),
        })),
        { label: <span className="text-lg font-bold leading-none">.</span>, title: `${t("Крапка")} (.)`, active: ev.d.endsWith("."), run: run((d) => E.toggleDot(d, whole)) },
        path.t !== undefined
          ? { label: <span className="font-semibold">3</span>, title: t("Прибрати тріоль"), active: true, run: run((d) => E.removeTuplet(d, whole)) }
          : { label: <span className="font-semibold">3</span>, title: `${t("Тріоль")} (${mod}3)`, run: run((d) => E.makeTuplet(d, whole)) },
      ],
    })
    // Властивості.
    entries.push({ kind: "sep" })
    // Гітарна нота — першим її гітарний розділ: струна, H/P, підтяжка, удар… (у панелі «Позначки» — ряд «Гітара»).
    if (note && guitarOf(path))
      entries.push({
        kind: "sub",
        label: t("Гітара"),
        value: [note.hopo && "H/P", note.gl && t("слайд"), note.art?.includes("palmMute") && "P.M.", note.art?.includes("vibrato") && t("вібрато"), note.bend && "↗"].filter(Boolean).join(" "),
        entries: guitarPage(path, note, chordNote),
      })
    entries.push({ kind: "sub", label: t("Динаміка"), value: ev.dyn, entries: dynPage(path, ev) })
    entries.push({ kind: "sub", label: t("Вилки"), value: ev.hp ? (ev.hp.startsWith("<") ? "<" : ev.hp.startsWith(">") ? ">" : t("кінець")) : undefined, entries: hpPage(path, ev) })
    entries.push({ kind: "sub", label: t("Штрихи"), value: ARTICULATIONS.filter((x) => ev.art?.includes(x.a)).map((x) => x.glyph).join(" "), entries: articPage(path, ev) })
    if (note) {
      entries.push({ kind: "sub", label: t("Прикраси"), value: ORNAMENTS.filter((x) => note.art?.includes(x.a)).map((x) => t(x.glyph)).join(", "), entries: ornamentPage(path, note) })
      entries.push({ kind: "sub", label: t("Ліги"), entries: tiesPage(path, note, chordNote) })
      if (!part?.kit) {
        const k = chordNote ?? (pitches.length === 1 ? 0 : undefined)
        if (k !== undefined) entries.push({ kind: "sub", label: t("Знак при ноті"), value: ACCIDENTALS.find(([v]) => v === pitches[k]?.alter)?.[1], entries: accidPage(path, note, k) })
      }
    }
    entries.push({ kind: "sub", label: t("Ремарка, акорд, темп"), value: [ev.txt, ev.h, ev.tempo?.bpm ? `♩=${ev.tempo.bpm}` : ev.tempo?.text].filter(Boolean).join(" · "), entries: textPage(path, ev) })
    entries.push({ kind: "sub", label: t("Педаль"), value: ev.ped === "d" ? "Ped." : ev.ped === "u" ? "✱" : ev.ped === "c" ? t("перебрати") : undefined, entries: pedalPage(path, ev) })
    if (note) {
      entries.push({ kind: "sub", label: t("Вигляд ноти"), entries: lookPage(path, note) })
      entries.push({ kind: "sub", label: t("Прийоми гри"), entries: techPage(path, note) })
      entries.push({ label: t("Слова під нотою"), keys: "L", run: () => a.lyrics(0) })
    }
    entries.push({ kind: "sep" })
    entries.push({
      kind: "row",
      label: "",
      buttons: [
        { label: `▶ ${t("Грати звідси")}`, title: `${t("Грати звідси")} (${t("Пробіл")})`, run: () => a.play(path) },
        { label: t("Копіювати"), title: `${t("Копіювати")} (${mod}C)`, run: () => a.copyEvent(path) },
        { label: t("Вставити"), title: `${t("Вставити")} (${mod}V)`, disabled: !a.clip, run: () => a.pasteAt(path) },
      ],
    })
    entries.push({ kind: "sub", label: measureTitle(path.m), value: t("такт і все в ньому"), entries: measureEntries(path.m, path.s) })
    entries.push({ label: t("Знаки в нотах — коротка нотна грамота"), run: () => a.guide() })
    entries.push(...tail)
    return entries
  }
  const isTuplet = (p: EventPath) => {
    const e = doc.measures[p.m]?.s[p.s]?.v[p.v]?.[p.i]
    return !!e && "tup" in e
  }
  const eventName = (at: EventPath): string => {
    const ev = eventAt(doc, at.t === undefined && isTuplet(at) ? { ...at, t: 0 } : at)
    if (!ev) return ""
    if ("r" in ev) return t("пауза")
    const ps = ev.n.map((x) => parsePitch(x)).filter((x): x is Pitch => !!x)
    return ps.length === 1 ? name(ps[0]) : t("акорд")
  }

  // ── Що під курсором ──
  const sign = menu.sign ? parseSign(menu.sign) : null
  const hit = menu.id ? parseEventId(menu.id) : null

  // Знак такту: ключ, ключові знаки, розмір, риска, вольта, переходи, напис.
  if (sign && sign.m !== undefined) {
    const m = Math.max(0, Math.min(sign.m, doc.measures.length - 1))
    const s = sign.extra && /^s\d+$/.test(sign.extra) ? Number(sign.extra.slice(1)) : (hit?.path.s ?? 0)
    let title = ""
    let page: MenuEntry[] | null = null
    switch (sign.kind) {
      case "key": {
        const from = lastSet(m, (k) => doc.measures[k].key !== undefined)
        title = t("Тональність")
        page = keyPage(from)
        break
      }
      case "time": {
        const from = lastSet(m, (k) => !!doc.measures[k].time)
        title = t("Розмір")
        page = timePage(from)
        break
      }
      case "clef": {
        const from = lastSet(m, (k) => !!doc.measures[k].s[s]?.clef)
        title = t("Ключ")
        page = clefPage(from, s)
        break
      }
      case "bar":
        title = t("Риска й повтори")
        page = barPage(sign.extra === "L" ? sign.m - 1 : m)
        break
      case "end":
        title = t("Вольта")
        page = endingPage(m)
        break
      case "segno":
      case "coda":
      case "fine":
      case "toCoda":
      case "jump":
        title = t("Переходи")
        page = navPage(m)
        break
      case "mtext":
      case "reh":
      case "mtempo":
        title = t("Напис, позначка, темп")
        page = markingsPage(m)
        break
      default:
        title = measureTitle(m)
        page = measureEntries(m, s)
    }
    const entries: MenuEntry[] = [...page]
    const topic = guideTopic(sign.kind, sign.extra)
    if (topic) entries.push({ kind: "sep" }, { label: t("Що означає цей знак?"), run: () => a.guide(topic) })
    if (sign.kind !== "mrpt") entries.push({ kind: "sep" }, { kind: "sub", label: measureTitle(m), value: t("такт і все в ньому"), entries: measureEntries(m, s) })
    entries.push(...tail)
    return { title: `${title} · ${measureTitle(m)}`, entries }
  }

  // Знак ноти чи паузи: динаміка, вилка, штрих, ліга, ремарка, педаль, склад, тріоль…
  const owner = sign?.event ? parseEventId(sign.event) : null
  if (sign && owner) {
    const path = owner.path.t === undefined && isTuplet(owner.path) ? { ...owner.path, t: 0 } : owner.path
    const ev = eventAt(doc, path)
    if (!ev) return null
    const note = "n" in ev ? (ev as NoteEvent) : null
    const k = owner.note
    let title = ""
    let page: MenuEntry[] | null = null
    const extra = sign.extra ?? ""
    switch (sign.kind) {
      case "dyn":
        title = t("Динаміка")
        page = dynPage(path, ev)
        break
      case "hp":
        title = t("Вилки")
        page = hpPage(path, ev)
        break
      case "art":
        if (note && ORNAMENT_SET.has(extra)) {
          title = t("Прикраси")
          page = ornamentPage(path, note)
        } else if (note && TECHNIQUE_SET.has(extra)) {
          title = t("Прийоми гри")
          page = techPage(path, note)
        } else {
          title = t("Штрихи")
          page = articPage(path, ev)
        }
        break
      case "gl":
        if (note) {
          title = t("Прикраси")
          page = ornamentPage(path, note)
        }
        break
      case "tie":
      case "sl":
      case "sld":
      case "lv":
        if (note) {
          title = t("Ліги")
          page = tiesPage(path, note, k)
        }
        break
      case "gtr":
        if (note) {
          title = t("Гітара")
          page = guitarPage(path, note, k)
        }
        break
      case "txt":
      case "harm":
      case "tempo":
        title = t("Ремарка, акорд, темп")
        page = textPage(path, ev)
        break
      case "fb":
      case "fing":
      case "ott":
        if (note) {
          title = t("Прийоми гри")
          page = techPage(path, note)
        }
        break
      case "ped":
      case "sost":
      case "uc":
        title = t("Педаль")
        page = pedalPage(path, ev)
        break
      case "accid":
        if (note) {
          title = t("Знак при ноті")
          page = accidPage(path, note, k ?? 0)
        }
        break
      case "syl":
        if (note) {
          title = t("Слова")
          page = lyricsPage(path, note, Number(/^v(\d+)$/.exec(extra)?.[1] ?? 0))
        }
        break
      case "tup":
        title = t("Тріоль")
        page = tupletPage(path)
        break
    }
    const full = eventEntries(path, k, false)
    if (!page) return full ? { title: `${measureTitle(path.m)} · ${eventName(path)}`, entries: full } : null
    const entries: MenuEntry[] = [...page]
    const topic = guideTopic(sign.kind, sign.extra)
    if (topic) entries.push({ kind: "sep" }, { label: t("Що означає цей знак?"), run: () => a.guide(topic) })
    entries.push({ kind: "sep" })
    if (full) entries.push({ kind: "sub", label: note ? t("Нота: {a}", { a: eventName(path) }) : t("Пауза"), value: t("усі властивості"), entries: full })
    entries.push({ kind: "sub", label: measureTitle(path.m), value: t("такт і все в ньому"), entries: measureEntries(path.m, path.s) })
    entries.push(...tail)
    return { title: `${title} · ${measureTitle(path.m)}`, entries }
  }

  if (!hit) return null
  const path = hit.path
  // Виділені такти (Shift+натиск): дії з тактами.
  const range = a.sel?.range && path.m >= a.sel.range[0] && path.m <= a.sel.range[1] ? a.sel.range : null
  if (range) {
    const [from, to] = range
    const many = to - from + 1
    const entries: MenuEntry[] = [
      { label: t("Копіювати такти"), keys: `${mod}C`, run: a.copyRange },
      { label: t("Вирізати такти"), keys: `${mod}X`, run: a.cutRange },
      { label: t("Вставити"), keys: `${mod}V`, disabled: !a.clip, run: a.pasteRange },
      { kind: "sep" },
      { label: t("Очистити такти"), keys: "Delete", run: run((d) => E.clearMeasures(d, from, to)) },
      { label: t("Видалити такти"), disabled: many >= doc.measures.length, run: run((d) => (many < d.measures.length ? E.deleteMeasures(d, from, to) : d)) },
      { label: t("Вставити такт перед"), run: run((d) => E.insertMeasures(d, from, 1)) },
      { label: t("Вставити такт після"), run: run((d) => E.insertMeasures(d, to + 1, 1)) },
      { kind: "sep" },
      { kind: "sub", label: t("Тональність з цього такту"), value: keyTitle(t, ctx[from].key, ctx[from].mode), entries: keyPage(from) },
      { kind: "sub", label: t("Розмір з цього такту"), value: ctx[from].timeText, entries: timePage(from) },
      { kind: "sub", label: t("Вольта"), entries: endingPage(from, [from, to]) },
      ...tail,
    ]
    return { title: from === to ? measureTitle(from) : t("Такти {a}–{b}", { a: measureNo(from), b: measureNo(to) }), entries }
  }
  const entries = eventEntries(path, hit.note, true)
  return entries ? { title: `${measureTitle(path.m)} · ${eventName(path)}`, entries } : null
}
