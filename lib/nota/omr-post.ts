/**
 * Доводка нот після автоматичного переведення (розпізнавання PDF/сканів,
 * MIDI): те, що програма розпізнавання робить неправильно постійно, а
 * людина виправила б одразу.
 *
 * - розмір, якого немає чи прочитано хибно (12/8 став 4/4), — за
 *   довжиною більшості тактів;
 * - затакт: перший такт коротший (або в MIDI починається паузою, а
 *   останній закінчується паузою на решту);
 * - колонтитули й заголовки, що стали «куплетом» («РОЖДЕСТВО ХРИСТОВО»);
 * - регістр складів («МИ-ло-сти» → «Ми-ло-сти»), латиниця в кирилиці
 *   (латинські «а», «о», «р» у кириличних словах), кирилиця в буквених
 *   акордах («Ет» → «Em»);
 * - правильний текст пісні з бази: розпізнані склади замінюються
 *   складами з пісенника, вирівняними по розпізнаних;
 * - такти неправильної довжини доповнюються паузами чи обрізаються.
 */

import { partKind, transposeFor } from "./omr-systems"
import { type Frac, add, cmp, frac, mul, sub, ZERO, measureLength, parseTime, formatTime, parseDur, durValue } from "./music"
import { measureContexts, flattenVoice, cloneDoc } from "./score"
import { rebar, fixMeasureLengths } from "./edit"
import { lyricSyllables, syllableText } from "./syllables"
import { lyricsLang, normalizeOcrLyrics } from "./omr-lyrics"
import { repairVerses, dropDuplicateRemarks } from "./lyrics-repair"
import { baseProgram } from "./instruments"
import type { NotaDoc, NotaEvent, NoteEvent } from "./types"

export type PostOptions = {
  /** Текст пісні з бази: куплети й приспіви по порядку (без номерів). */
  lyrics?: { label: string; kind: string; text: string }[]
  /** Назва й автори з бази — замість розпізнаних заголовків. */
  meta?: Partial<NotaDoc["meta"]>
  /**
   * Слова прочитано розпізнаванням тексту (PDF, скани) — виправити його типові помилки
   * (lib/nota/omr-lyrics.ts). lang — мова сторінки редактора, коли мова твору невідома.
   */
  ocr?: { lang?: string | null }
  /**
   * Ноти з розпізнавання PDF/скану. Тоді уривок куплету (кілька складів на
   * всю пʼєсу) — сміття; у точних джерелах (ABC, MusicXML, MIDI) короткий
   * куплет справжній і лишається.
   */
  recognized?: boolean
  /**
   * Розміри такту з текстового шару PDF у порядку читання (lib/nota/pdf-text.ts, times): перший —
   * розмір на початку твору. Розпізнавання іноді читає його не так («Когда бушует жизнь»: 4/4
   * замість 12/8) — тоді береться надрукований, а вгадування за довжиною тактів (fixTime) не
   * потрібне. Зміни розміру посеред твору — лише підказкою в журнал (п. 65).
   */
  times?: string[]
}

export type PostReport = { changes: string[] }

export function postProcess(input: NotaDoc, opts: PostOptions = {}, report: PostReport = { changes: [] }): NotaDoc {
  let doc = cloneDoc(input)
  if (opts.meta) {
    for (const [k, v] of Object.entries(opts.meta)) if (v) (doc.meta as Record<string, unknown>)[k] = v
  }
  doc = opts.times?.length ? printedTime(doc, opts.times, report) : fixTime(doc, report)
  doc = longPickup(doc, report)
  doc = fixPickup(doc, report)
  doc = lyricsToTopVoice(doc, report)
  doc = remarksToLyrics(doc, report)
  if (opts.recognized ?? !!opts.ocr) {
    strayEndings(doc, report)
    instrumentLyrics(doc, report)
    scoreSounds(doc, report)
  }
  doc = cleanLyrics(doc, report)
  if (opts.ocr) doc = normalizeOcrLyrics(doc, lyricsLang(doc, opts.meta?.lang, opts.ocr.lang ?? undefined), report)
  // Розпізнане (скан, PDF): уривок куплету — сміття; у точних джерелах короткий куплет справжній.
  const recognized = opts.recognized ?? !!opts.ocr
  doc = dropStrayVerses(doc, { ...opts, recognized }, report)
  fixChordSymbols(doc, report)
  // Слова з MIDI/караоке стоять точно під нотами: де тексту пісенника на ноту не знайшлось, склад
  // лишається; у розпізнаному такий склад — здебільшого сміття, він прибирається, а рядок, що не
  // схожий на жоден куплет пісні, — геть (підпис автора, видавництво, прочитані як слова).
  if (opts.lyrics?.length) {
    doc = replaceLyrics(doc, opts.lyrics, report, { keepUnmatched: !recognized })
    // Після заміни складами з бази рядок, що ліг лише кількома складами, — уривок.
    if (recognized) doc = dropStrayVerses(doc, { ...opts, recognized }, report)
  }
  doc = stretchOverfull(doc, report)
  const fixed = fixMeasureLengths(doc)
  if (JSON.stringify(fixed.measures) !== JSON.stringify(doc.measures)) report.changes.push("довжину тактів вирівняно паузами")
  return fixed
}

/**
 * Вольта без жодного знака повтору — не вольта (репетиційна цифра чи номер такту в рамці, прочитані як «1.», «2.»):
 * проігрувач пропускав би всі такти «другої вольти» — з оркестрової партитури звучав один такт (власник 13.12).
 */
function strayEndings(doc: NotaDoc, report: PostReport) {
  const ms = doc.measures
  let dropped = 0
  for (let i = 0; i < ms.length; i++) {
    if (!ms[i].ending?.length) continue
    let j = i
    while (j + 1 < ms.length && ms[j + 1].ending?.length) j++
    if (!ms.slice(Math.max(0, i - 1), j + 1).some((m) => m.repEnd)) {
      for (let k = i; k <= j; k++) delete ms[k].ending
      dropped += j - i + 1
    }
    i = j
  }
  if (dropped) report.changes.push(`прибрано вольти без знаків повтору: тактів ${dropped}`)
}

/** Партій стільки й більше — ансамбль чи оркестр: слова там лише під голосами. */
const ENSEMBLE_PARTS = 8

/**
 * Партитура оркестру: під інструментами «словами» читаються відтінки («f»), ремарки й авторські права внизу сторінки —
 * і проігрувач бачить у них куплети та повторює твір (власник 13.12). Слова лишаються під голосами й під партіями
 * без названого інструмента.
 */
function scoreSounds(doc: NotaDoc, report: PostReport) {
  let tuned = 0
  for (const p of doc.parts) {
    if (p.kit) continue
    const step = p.transpose === undefined ? transposeFor(p.name, p.staves[0]?.clef ?? "G") : 0
    if (step) {
      p.transpose = step
      tuned++
    }
    // Бас-гітара й контрабас звучать октавою нижче запису, пікколо — вище (імпортер без <transpose> ставив «як записано»).
    const kind = partKind(p.name)
    if ((kind === "contrabass" || kind === "bass-guitar" || kind === "piccolo") && p.sounds === 0) delete p.sounds
  }
  if (tuned) report.changes.push(`строй транспонуючих інструментів за назвою: партій ${tuned}`)
}

function instrumentLyrics(doc: NotaDoc, report: PostReport) {
  if (doc.parts.length < ENSEMBLE_PARTS) return
  const vocal = doc.parts.flatMap((p) => p.staves.map(() => !p.kit && (p.program === undefined || [52, 53, 54].includes(baseProgram(p.program)))))
  const notes: { note: NoteEvent; staff: number; m: number }[] = []
  const walk = (list: NotaEvent[], staff: number, m: number) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e, staff, m)
      else if ("n" in e && e.l) notes.push({ note: e, staff, m })
    }
  }
  doc.measures.forEach((measure, m) => measure.s.forEach((sm, s) => sm.v.forEach((v) => walk(v, s, m))))
  // Другий і дальші рядки слів — куплети, лише коли вони тягнуться тактами, як перший: ремарка в кілька рядків
  // («Note: …» над партією) стоїть в одному-двох тактах, а проігрувач через неї грав би твір двічі.
  const bars: Set<number>[] = []
  for (const { note, staff, m } of notes) if (vocal[staff]) note.l!.forEach((x, k) => x && (bars[k] ??= new Set()).add(m))
  const verse = (k: number) => k === 0 || (bars[k]?.size ?? 0) >= Math.max(4, (bars[0]?.size ?? 0) / 4)
  let dropped = 0
  for (const { note, staff } of notes) {
    const keep = note.l!.map((x, k) => (vocal[staff] && verse(k) ? x : null))
    dropped += note.l!.filter(Boolean).length - keep.filter(Boolean).length
    while (keep.length && !keep[keep.length - 1]) keep.pop()
    if (keep.length) note.l = keep
    else delete note.l
  }
  if (dropped) report.changes.push(`прибрано написи, прочитані як слова: ${dropped}`)
}

/**
 * Переповнений такт — не обрізати ноти (журнал, п. 65). fixMeasureLengths викидає все, що не
 * влазить у розмір, і коли розпізнавання пропустило зміну розміру, губились цілі шматки: гітарне
 * «Когда бушует жизнь» — з 204 розпізнаних нот лишалось 135 («Грешных всех…»: 3/4 → 12/8, якої
 * Audiveris не побачив). Якщо такт переповнений однаково в усіх нотоносцях, де є ноти, — це розмір,
 * а не помилка голосу: такту ставиться розмір за його вмістом (далі — знову попередній). Якщо
 * переповнений один голос чи нотоносці розходяться — помилка голосу, обрізка лишається (інакше
 * решта партій отримала б зайву паузу).
 */
function stretchOverfull(doc: NotaDoc, report: PostReport): NotaDoc {
  const ctx = measureContexts(doc)
  const dotted = countDurations(doc, (d) => d === "4." || d === "2.")
  const eighths = countDurations(doc, (d) => d === "8")
  const nameOf = (l: Frac): string => {
    const in8 = (l.n * 8) / l.d
    if (Number.isInteger(in8) && in8 % 3 === 0 && in8 >= 6 && (dotted > 0 || eighths > 0)) return `${in8}/8`
    if (Number.isInteger((l.n * 4) / l.d)) return `${(l.n * 4) / l.d}/4`
    if (Number.isInteger(in8)) return `${in8}/8`
    if (Number.isInteger((l.n * 16) / l.d)) return `${(l.n * 16) / l.d}/16`
    return formatTime({ beats: l.n, unit: l.d })
  }
  const want: (Frac | null)[] = doc.measures.map((m, k) => {
    const len = ctx[k].length
    const per: Frac[] = []
    m.s.forEach((sm, s) => {
      let longest: Frac = ZERO
      sm.v.forEach((v, vi) => {
        if (v.length === 1 && "r" in v[0] && v[0].d === "m") return
        const total = flattenVoice(v, len, { m: k, s, v: vi }).reduce((n, f) => add(n, f.dur), ZERO)
        if (cmp(total, longest) > 0) longest = total
      })
      if (cmp(longest, ZERO) > 0) per.push(longest)
    })
    if (!per.length || per.some((l) => cmp(l, per[0]) !== 0) || cmp(per[0], len) <= 0) return null
    // Лише звичайний розмір: знаменник 2, 4, 8 чи 16, чисельник до 16. «37/24», «97/64» — сліди
    // помилок розпізнавання в тріолях; такий розмір на нотах гірший за обрізану ноту.
    if (!Number.isInteger((per[0].n * 16) / per[0].d)) return null
    const name = nameOf(per[0])
    const [top, bottom] = name.split("/").map(Number)
    if (!(top <= 16 && [2, 4, 8, 16].includes(bottom))) return null
    return per[0]
  })
  if (!want.some(Boolean)) return doc
  const out = cloneDoc(doc)
  let stretched = 0
  let current = ctx[0].timeText
  const bars: number[] = []
  out.measures.forEach((m, k) => {
    // Розмір, що мав би діяти тут: свій (з нот чи вписаний) або попередній.
    const own = want[k] ? nameOf(want[k]!) : m.time ?? (k > 0 && want[k - 1] ? ctx[k].timeText : null)
    if (want[k]) {
      stretched++
      if (bars.length < 12) bars.push(k + 1)
    }
    if (own && own !== current) {
      m.time = own
      current = own
    } else if (m.time && m.time === current && k > 0) delete m.time
  })
  if (stretched) report.changes.push(`переповнені такти (${stretched}: ${bars.join(", ")}${stretched > bars.length ? "…" : ""}) — розмір за вмістом, ноти не обрізано`)
  return out
}

// ── Розмір ─────────────────────────────────────────────────────────────────────

/** Розмір на початку — надрукований (PDF), якщо розпізнано інший. */
function printedTime(doc: NotaDoc, times: string[], report: PostReport): NotaDoc {
  const ctx = measureContexts(doc)
  const first = parseTime(times[0])
  let out = doc
  if (doc.measures.length && cmp(measureLength(first), measureLength(ctx[0].time)) !== 0) {
    out = cloneDoc(doc)
    out.measures[0].time = times[0]
    // Розпізнана «зміна» на той самий розмір далі — зайва.
    report.changes.push(`розмір за оригіналом (PDF): ${ctx[0].timeText} → ${times[0]}`)
  }
  const later = times.slice(1).filter((t, i) => t !== times[i])
  if (later.length) report.changes.push(`в оригіналі розмір далі змінюється: ${[times[0], ...later].join(" → ")} — перевірте такти`)
  return out
}

/** Довжина такту за нотами (найдовший голос). */
function contentLength(doc: NotaDoc, m: number, len: Frac): Frac {
  let longest: Frac = ZERO
  for (const sm of doc.measures[m].s)
    for (const v of sm.v) {
      if (v.length === 1 && "r" in v[0] && v[0].d === "m") continue
      const flat = flattenVoice(v, len, { m, s: 0, v: 0 })
      const total = flat.reduce((n, f) => add(n, f.dur), ZERO)
      if (cmp(total, longest) > 0) longest = total
    }
  return longest
}

function fixTime(doc: NotaDoc, report: PostReport): NotaDoc {
  if (doc.measures.length < 4) return doc
  // Лише коли розмір не змінюється посеред нот — інакше не вгадуємо.
  if (doc.measures.slice(1).some((m) => m.time)) return doc
  const ctx = measureContexts(doc)
  const declared = measureLength(ctx[0].time)
  const counts = new Map<string, { len: Frac; n: number }>()
  doc.measures.forEach((_, m) => {
    if (m === 0 || m === doc.measures.length - 1) return
    const l = contentLength(doc, m, ctx[m].length)
    if (cmp(l, ZERO) <= 0) return
    const k = `${l.n}/${l.d}`
    const c = counts.get(k) ?? { len: l, n: 0 }
    c.n++
    counts.set(k, c)
  })
  const best = [...counts.values()].sort((a, b) => b.n - a.n)[0]
  const middle = doc.measures.length - 2
  if (!best || best.n < Math.max(2, middle * 0.6) || cmp(best.len, declared) === 0) return doc
  // Складний розмір, якщо ноти групуються по три восьмі (є чверті з крапкою).
  const dotted = countDurations(doc, (d) => d === "4." || d === "2.")
  const eighths = countDurations(doc, (d) => d === "8")
  const l = best.len
  let time: string
  const in8 = (l.n * 8) / l.d
  if (Number.isInteger(in8) && in8 % 3 === 0 && in8 >= 6 && (dotted > 0 || eighths > 0) && in8 !== 12 * 2) time = `${in8}/8`
  else if (l.d <= 4 && Number.isInteger((l.n * 4) / l.d)) time = `${(l.n * 4) / l.d}/4`
  else time = formatTime({ beats: l.n, unit: l.d })
  if (time === "12/8" && !dotted && eighths < 4) time = "6/4"
  if (cmp(measureLength(parseTime(time)), declared) === 0) return doc
  const out = cloneDoc(doc)
  out.measures[0].time = time
  report.changes.push(`розмір ${ctx[0].timeText} → ${time} (за довжиною тактів)`)
  return out
}

function countDurations(doc: NotaDoc, fn: (d: string) => boolean): number {
  let n = 0
  const walk = (list: NotaEvent[]) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e)
      else if ("n" in e && fn(e.d)) n++
    }
  }
  for (const m of doc.measures) for (const sm of m.s) for (const v of sm.v) walk(v)
  return n
}

// ── Затакт ─────────────────────────────────────────────────────────────────────

function leadingRest(voice: NotaEvent[], len: Frac): Frac {
  let total: Frac = ZERO
  for (const e of voice) {
    if ("tup" in e || !("r" in e)) break
    const d = parseDur(e.d)
    total = add(total, d?.measure ? len : d ? durValue(d) : ZERO)
  }
  return total
}

function trailingRest(voice: NotaEvent[], len: Frac): Frac {
  let total: Frac = ZERO
  for (let i = voice.length - 1; i >= 0; i--) {
    const e = voice[i]
    if ("tup" in e || !("r" in e)) break
    const d = parseDur(e.d)
    total = add(total, d?.measure ? len : d ? durValue(d) : ZERO)
  }
  return total
}

/**
 * Довгий «затакт» без пари в кінці — повний такт, у якому розпізнавання загубило ноти. Справжній затакт довший за
 * дві третини такту — рідкість (9 з 1232 у нотах сайту), і тоді останній такт його доповнює (затакт + останній ≤
 * такту). А такт, де Audiveris загубив ноту, він теж позначає implicit (24.11: «Дремлют в поле пастухи» — 7/8,
 * «Помни Господа» — 3/4 при повних тактах у друку; останній такт у них повний). Такий перший такт лишається повним
 * (доповнюється паузою в кінці — її Delete перетворить на затакт, якщо це таки затакт).
 */
function longPickup(doc: NotaDoc, report: PostReport): NotaDoc {
  if (!doc.measures[0]?.pickup || doc.measures.length < 3) return doc
  const ctx = measureContexts(doc)
  const full = measureLength(ctx[0].time)
  const pick = ctx[0].length
  if (cmp(mul(pick, frac(3)), mul(full, frac(2))) <= 0) return doc
  const li = doc.measures.length - 1
  const last = contentLength(doc, li, ctx[li].length)
  if (cmp(last, ZERO) > 0 && cmp(add(pick, last), measureLength(ctx[li].time)) <= 0) return doc
  const out = cloneDoc(doc)
  delete out.measures[0].pickup
  report.changes.push(`перший такт повний: «затакт» ${pick.n}/${pick.d} без пари в кінці — розпізнавання загубило ноти?`)
  return out
}

function fixPickup(doc: NotaDoc, report: PostReport): NotaDoc {
  if (doc.measures.length < 3 || doc.measures[0].pickup) return doc
  const ctx = measureContexts(doc)
  const len = ctx[0].length
  const first = doc.measures[0]
  const last = doc.measures[doc.measures.length - 1]
  // Спільна пауза на початку в усіх голосах першого такту.
  let lead: Frac | null = null
  for (const sm of first.s)
    for (const v of sm.v) {
      const r = leadingRest(v, len)
      if (!lead || cmp(r, lead) < 0) lead = r
    }
  if (!lead || cmp(lead, ZERO) <= 0 || cmp(lead, len) >= 0) return doc
  // Останній такт має закінчуватись паузою не коротшою за сам затакт (такти доповнюють один одного).
  const need = lead
  const pickupLen = sub(len, lead)
  const lastLen = ctx[doc.measures.length - 1].length
  for (const sm of last.s)
    for (const v of sm.v) {
      if (cmp(trailingRest(v, lastLen), pickupLen) < 0) return doc
    }
  // Прибираємо спільну паузу з першого такту — він стає затактом, решта переставляється.
  const out = cloneDoc(doc)
  for (const sm of out.measures[0].s)
    sm.v = sm.v.map((v) => {
      let cut = need
      const rest: NotaEvent[] = []
      for (const e of v) {
        if (cmp(cut, ZERO) > 0 && !("tup" in e) && "r" in e) {
          const d = parseDur(e.d)
          const dv = d?.measure ? len : d ? durValue(d) : ZERO
          if (cmp(dv, cut) <= 0) {
            cut = sub(cut, dv)
            continue
          }
        }
        rest.push(e)
      }
      return rest
    })
  const before = measureContexts(out)
  out.measures[0].pickup = true
  const rebarred = rebar(out, 0, measureContexts(out).map((c, i) => (i === 0 ? { ...c, length: sub(len, need) } : before[i])))
  // Зайвий порожній останній такт після перестановки — геть.
  const tail = rebarred.measures[rebarred.measures.length - 1]
  if (rebarred.measures.length > 2 && tail.s.every((sm) => sm.v.every((v) => v.every((e) => "r" in e)))) rebarred.measures.pop()
  report.changes.push("затакт: перший такт неповний")
  return rebarred
}

// ── Слова ──────────────────────────────────────────────────────────────────────

/**
 * Розпізнавання часто чіпляє слова до нижнього голосу нотоносця (альта
 * замість сопрано). Слова пишуться під верхнім голосом: переносимо на ноту
 * першого голосу, що починається в той самий момент.
 */
function lyricsToTopVoice(doc: NotaDoc, report: PostReport): NotaDoc {
  const out = cloneDoc(doc)
  const ctx = measureContexts(out)
  let moved = 0
  out.measures.forEach((m, mi) =>
    m.s.forEach((sm, s) => {
      if (sm.v.length < 2) return
      const top = flattenVoice(sm.v[0], ctx[mi].length, { m: mi, s, v: 0 })
      for (let v = 1; v < sm.v.length; v++) {
        for (const f of flattenVoice(sm.v[v], ctx[mi].length, { m: mi, s, v })) {
          const ev = f.ev as NoteEvent
          if (!("n" in ev) || !ev.l?.some(Boolean)) continue
          const target = top.find((x) => cmp(x.onset, f.onset) === 0 && "n" in x.ev)?.ev as NoteEvent | undefined
          if (!target || target.l?.some(Boolean)) continue
          target.l = ev.l
          delete ev.l
          moved++
        }
      }
    }),
  )
  if (moved) report.changes.push(`слова перенесено на верхній голос: ${moved}`)
  return out
}

/**
 * Слова, що потрапили в ремарки над нотами. Розпізнавання іноді бере цілий
 * рядок слів системи не як слова під нотами, а як написи: «1. По- лю- /
 * би- / те…». Склади повертаємо під ноти — інакше слів у творі немає зовсім.
 *
 * Обережно: справжні ремарки («Радостно», «Припев», «rit.») лишаються. Тому
 * переносимо, лише коли складів-ремарок багато, а слів під нотами майже немає.
 */
const DIRECTIONS = new Set(
  (
    "приспів припев запев вступ вступление кода соло хор проигрыш програш " +
    "радостно умеренно медленно быстро торжественно спокойно протяжно широко живо плавно ласково " +
    "нежно скоро легко весело бодро молитвенно задушевно сдержанно взволнованно сильно тихо " +
    "помірно повільно швидко урочисто спокійно лагідно ніжно голосно " +
    "rit ritard ritardando accel accelerando tempo poco molto dolce cantabile legato staccato " +
    "moderato andante allegro adagio largo lento vivace maestoso grave fine coda segno dc ds da al"
  ).split(" "),
)

/** Слово ремарки без розділових знаків і дефіса в кінці. */
function bareWord(t: string): string {
  return t.replace(/[-_]+$/, "").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase()
}

/** Чи схожий шматок ремарки на склад слова, а не на вказівку виконавцю. */
function syllableLike(t: string): boolean {
  const w = bareWord(t)
  if (!w || DIRECTIONS.has(w)) return false
  if (/^\d+$/.test(w)) return false
  return /^[\p{L}][\p{L}'’_]*$/u.test(w) && w.length <= 14
}

/** Ноти одного голосу в порядку звучання. */
function voiceNotes(doc: NotaDoc, s: number, v: number): NoteEvent[] {
  const out: NoteEvent[] = []
  const walk = (list: NotaEvent[]) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e)
      else if ("n" in e) out.push(e)
    }
  }
  for (const m of doc.measures) {
    const voice = m.s[s]?.v?.[v]
    if (voice) walk(voice)
  }
  return out
}

function remarksToLyrics(doc: NotaDoc, report: PostReport): NotaDoc {
  const out = cloneDoc(doc)
  const staves = Math.max(0, ...out.measures.map((m) => m.s.length))
  let moved = 0
  for (let st = 0; st < staves; st++) {
    for (let v = 0; v < 4; v++) {
      const notes = voiceNotes(out, st, v)
      if (notes.length < 8) continue
      // Нота, у якої в написі є склади, а складу під нею немає, — прикмета
      // рядка слів, зчитаного як написи. Поодинокі написи («Радостно»,
      // «Припев», «rit.») складами не вважаються й лишаються ремарками.
      const marked = notes.filter((n) => n.txt && !n.l?.[0] && n.txt.split(/\s+/).some(syllableLike))
      const hyphens = marked.filter((n) => /[-–]/.test(n.txt!)).length
      if (marked.length < 3 || (hyphens === 0 && marked.length < 6)) continue
      let at = 0
      notes.forEach((note, k) => {
        if (!note.txt || note.l?.[0]) return
        const tokens = note.txt.trim().split(/\s+/)
        // Початок напису, що не схожий на склад («Уме енно», номер куплета), — осторонь.
        let head = 0
        while (head < tokens.length && !syllableLike(tokens[head])) head++
        const syl = tokens.slice(head).filter(syllableLike)
        if (!syl.length) return
        const kept = tokens.slice(0, head).join(" ")
        at = Math.max(at, k)
        for (const piece of syl) {
          while (at < notes.length && notes[at].l?.[0]) at++
          if (at >= notes.length) break
          const target = notes[at]
          target.l = target.l ?? []
          target.l[0] = piece
          at++
          moved++
        }
        if (kept && !DIRECTIONS.has(bareWord(kept))) note.txt = kept
        else delete note.txt
      })
    }
  }
  if (moved) report.changes.push(`слова з ремарок повернено під ноти: ${moved}`)
  // Написи, що слово в слово повторюють склади під нотами (рядок слів прочитано двічі).
  const dup = dropDuplicateRemarks(out)
  if (dup.length) report.changes.push(`прибрано написи, що повторюють слова: ${dup.length}`)
  return out
}

/**
 * «Куплети», яких немає: рядки знаків замість слів, уривки рядків, що
 * дістали окремий номер (вихідні дані сторінки теж сюди), порожні номери —
 * правила в lib/nota/lyrics-repair.ts.
 *
 * Раніше тут прибирався кожен куплет, де мало дефісів і складів менше за
 * 15 % УСІХ нот. У чотириголосому гімні з англійськими словами (слова
 * переважно односкладові) так зникали справжні куплети: у 35 творах ABC
 * («The First Noel», «Were You There?») і в кількох розпізнаних. Тепер
 * куплет міряється іншими куплетами того ж твору, а не всіма нотами.
 */
function dropStrayVerses(doc: NotaDoc, opts: PostOptions, report: PostReport): NotaDoc {
  const { doc: out, changes, left } = repairVerses(doc, { recognized: opts.recognized })
  // Прибраний текст не викидаємо мовчки: він лишається в журналі переведення,
  // щоб людина в редакторі могла вписати його руками. Туди ж — що лишено людині
  // (уривки зі справжніх слів, загублені склади).
  report.changes.push(...changes, ...left.map((l) => `людині: ${l}`))
  return out
}

const LATIN_TO_CYR: Record<string, string> = {
  a: "а", e: "е", o: "о", p: "р", c: "с", x: "х", y: "у", i: "і", A: "А", B: "В", C: "С", E: "Е", H: "Н", K: "К", M: "М", O: "О", P: "Р", T: "Т", X: "Х", I: "І",
}

function fixScript(s: string): string {
  const cyr = (s.match(/[Ѐ-ӿ]/g) ?? []).length
  const lat = (s.match(/[a-z]/gi) ?? []).length
  if (!cyr || cyr < lat) return s
  // Цифри, що розпізнались замість літер усередині слова: «В1н» → «Він», «бе3» → «без».
  return s
    .replace(/[aeopcxyiABCEHKMOPTXI]/g, (ch) => LATIN_TO_CYR[ch] ?? ch)
    .replace(/(?<=[\u0400-\u04ff])[0136]|[0136](?=[\u0400-\u04ff])/g, (ch) => ({ "0": "о", "1": "і", "3": "з", "6": "б" })[ch] ?? ch)
}

function allNotes(doc: NotaDoc): NoteEvent[] {
  const out: NoteEvent[] = []
  const walk = (list: NotaEvent[]) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e)
      else if ("n" in e) out.push(e)
    }
  }
  for (const m of doc.measures) for (const sm of m.s) for (const v of sm.v) walk(v)
  return out
}

function cleanLyrics(doc: NotaDoc, report: PostReport): NotaDoc {
  const out = cloneDoc(doc)
  const notes = allNotes(out)
  const verses = Math.max(0, ...notes.map((n) => n.l?.length ?? 0))
  // Куплет, де лише кілька складів і всі великими літерами, — заголовок або колонтитул.
  for (let v = 0; v < verses; v++) {
    const syl = notes.map((n) => n.l?.[v]).filter((x): x is string => !!x && x !== "_")
    const letters = syl.join("")
    const upper = letters.replace(/[^\p{Lu}]/gu, "").length
    const lower = letters.replace(/[^\p{Ll}]/gu, "").length
    if (syl.length && syl.length <= 8 && upper > 2 && lower === 0) {
      for (const n of notes) if (n.l && v < n.l.length) n.l[v] = null
      report.changes.push(`прибрано напис «${syl.map((s) => syllableText(s)).join(" ")}» зі слів`)
    }
  }
  // Номер куплета, приклеєний до першого складу: «1. At» → «At», «2.» → нічого.
  // (В ABC номер пишуть на початку рядка слів, а в Nota куплети й так окремі.)
  let numbers = 0
  for (let v = 0; v < verses; v++) {
    const first = notes.find((n) => n.l?.[v] && n.l[v] !== "_")
    const val = first?.l?.[v]
    if (!first || !val) continue
    const m = /^\s*\d{1,2}\s*[.)]\s*(.*)$/.exec(val)
    if (!m) continue
    first.l![v] = m[1] ? m[1] : null
    numbers++
  }
  if (numbers) report.changes.push(`номери куплетів зі складів прибрано: ${numbers}`)

  // Латиниця в кирилиці.
  for (const n of notes) {
    if (!n.l) continue
    n.l = n.l.map((s) => (s && s !== "_" ? fixScript(s) : s))
  }

  /**
   * Регістр складів. Розпізнавання читає частину складів великими літерами
   * («МИ-ло-сти», «спа-СЕТ»). Виправляємо лише там, де решта куплета —
   * малими: склад, що продовжує слово (попередній закінчився дефісом), стає
   * цілком малим, а склад на початку слова — з великої.
   */
  let fixedCase = 0
  for (let v = 0; v < verses; v++) {
    const row = notes.filter((n) => n.l?.[v] && n.l[v] !== "_")
    if (row.length < 4) continue
    const bodies = row.map((n) => syllableText(n.l![v]!))
    const upper = bodies.filter((b) => b.replace(/[^\p{L}]/gu, "").length > 1 && b === b.toUpperCase()).length
    if (!upper || upper > bodies.length * 0.5) continue // куплет цілком великими — так і написано
    let continues = false
    row.forEach((n, i) => {
      const t = n.l![v]!
      const body = bodies[i]
      const letters = body.replace(/[^\p{L}]/gu, "")
      if (letters.length > 1 && body === body.toUpperCase()) {
        const fixed = continues ? body.toLowerCase() : body[0] + body.slice(1).toLowerCase()
        n.l![v] = fixed + t.slice(body.length)
        fixedCase++
      }
      continues = /[-–]\s*$/.test(n.l![v]!)
    })
  }
  for (const n of notes) {
    if (!n.l) continue
    while (n.l.length && n.l[n.l.length - 1] == null) n.l.pop()
    if (!n.l.length) delete n.l
  }
  if (fixedCase) report.changes.push(`регістр складів виправлено: ${fixedCase}`)
  return out
}

const CYR_TO_LAT: Record<string, string> = { А: "A", В: "B", С: "C", Е: "E", Н: "H", К: "K", М: "M", Т: "T", а: "a", е: "e", т: "m", с: "c", о: "o", р: "p", Д: "D", Г: "G", Ф: "F" }

function fixChordSymbols(doc: NotaDoc, report: PostReport) {
  let n = 0
  for (const note of allNotes(doc)) {
    if (!note.h || !/[Ѐ-ӿ]/.test(note.h)) continue
    note.h = note.h.replace(/[Ѐ-ӿ]/g, (ch) => CYR_TO_LAT[ch] ?? ch)
    n++
  }
  if (n) report.changes.push(`буквені акорди з кирилиці в латиницю: ${n}`)
}

// ── Текст пісні з бази ─────────────────────────────────────────────────────────

function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[іїы]/g, "и")
    .replace(/[єэ]/g, "е")
    .replace(/ґ/g, "г")
    .replace(/[^\p{L}]/gu, "")
}

/** Схожість двох складів 0…1 (спільні літери в тому ж порядку). */
function sim(a: string, b: string): number {
  const x = fold(a)
  const y = fold(b)
  if (!x || !y) return 0
  if (x === y) return 1
  const m = x.length
  const n = y.length
  const dp: number[] = new Array(n + 1).fill(0)
  for (let i = 1; i <= m; i++) {
    let prev = 0
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j]
      dp[j] = x[i - 1] === y[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1])
      prev = tmp
    }
  }
  return (2 * dp[n]) / (m + n)
}

/**
 * Вирівняти дві послідовності складів (як у порівнянні текстів): для кожного
 * розпізнаного складу — номер складу з бази або -1.
 */
function align(recognized: string[], truth: string[], ordered = false): number[] {
  const m = recognized.length
  const n = truth.length
  const GAP = -0.4
  const score: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0))
  const back: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0))
  for (let i = 1; i <= m; i++) {
    score[i][0] = i * GAP
    back[i][0] = 1
  }
  for (let j = 1; j <= n; j++) {
    score[0][j] = j * GAP
    back[0][j] = 2
  }
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++) {
      // ordered — склади тексту стають на ноти здебільшого по черзі: де розпізнане зовсім не схоже
      // (сміття замість слів), перевага — лишатися біля «діагоналі», а не з'їжджати на схожий склад
      // з іншого кінця рядка.
      const drift = ordered ? 1.2 * Math.abs(i / m - j / n) : 0
      // Порожній «розпізнаний» склад — нота без слова (режим заповнення, replaceLyrics): склад тексту
      // на неї лягає без доказів (трохи дорожче), а лишити її без складу — майже задарма (розспів).
      const empty = !recognized[i - 1]
      const diag = score[i - 1][j - 1] + (empty ? -0.15 : sim(recognized[i - 1], truth[j - 1]) * 2 - 0.6) - drift
      const up = score[i - 1][j] + (empty ? -0.05 : GAP)
      const left = score[i][j - 1] + GAP
      if (diag >= up && diag >= left) {
        score[i][j] = diag
        back[i][j] = 0
      } else if (up >= left) {
        score[i][j] = up
        back[i][j] = 1
      } else {
        score[i][j] = left
        back[i][j] = 2
      }
    }
  const out = new Array(m).fill(-1)
  let i = m
  let j = n
  while (i > 0 || j > 0) {
    const b = back[i][j]
    if (i > 0 && j > 0 && b === 0) {
      out[i - 1] = j - 1
      i--
      j--
    } else if (i > 0 && (j === 0 || b === 1)) i--
    else j--
  }
  return out
}

type LyricPart = { label: string; kind: string; text: string }

/**
 * Чим може бути рядок слів у нотах. Окрема частина тексту (куплет, приспів); куплет разом із
 * приспівом (у нотах гімну приспів надруковано раз — під першим рядком); уся пісня — у караоке й
 * MIDI куплети йдуть один за одним в одному рядку: як надруковано і як співають (приспів після
 * кожного куплету). Раніше рядок звірявся лише з однією частиною — і в піснях із караоке від
 * усіх куплетів лишався один (решта складів стиралась), журнал, п. 54.
 */
function truthSequences(parts: LyricPart[]): { syl: string[]; parts: number[] }[] {
  // Лише те, що співається: знаки повтору «‖: … :‖» і тире з тексту пісенника складами не стають.
  const syl = parts.map((p) => lyricSyllables(p.text, true).filter((x) => /[\p{L}\p{N}]/u.test(x)))
  const out = parts.map((_, k) => ({ syl: syl[k], parts: [k] }))
  const chorus = parts.findIndex((p) => p.kind === "chorus")
  if (chorus >= 0)
    parts.forEach((p, k) => {
      if (p.kind !== "chorus") out.push({ syl: [...syl[k], ...syl[chorus]], parts: [k, chorus] })
    })
  if (parts.length > 1) {
    out.push({ syl: syl.flat(), parts: parts.map((_, k) => k) })
    if (chorus >= 0) {
      const sung: number[] = []
      parts.forEach((p, k) => {
        if (p.kind === "chorus") return
        sung.push(k, chorus)
      })
      out.push({ syl: sung.flatMap((k) => syl[k]), parts: sung })
    }
  }
  return out.filter((x) => x.syl.length)
}

/** Схожість рядка слів із послідовністю складів (0–1) і яке місце тексту стає на кожну ноту. */
function fitRow(rec: string[], truth: string[]): { score: number; map: number[] } {
  const map = align(rec, truth, true)
  const heard = rec.filter(Boolean).length
  const score = map.reduce((acc, x, i) => acc + (x >= 0 && rec[i] ? sim(rec[i], truth[x]) : 0), 0) / Math.max(heard, truth.length)
  return { score, map }
}

/**
 * Режим заповнення (скани): кандидати на склади — усі ноти голосу зі словами від першого до
 * останнього складу рядка, крім продовжень ліги. Розпізнавання тексту губить склади (у «ПВ 800»:
 * «лю- в» замість «люб- ви в») — без цього склад пісенника для такої ноти просто пропадав.
 * null — склади рядка розкидані по кількох голосах (тоді лише ноти з розпізнаними складами).
 */
function fillSlots(doc: NotaDoc, v: number, slots: NoteEvent[]): NoteEvent[] | null {
  if (!slots.length) return null
  const owner = new Map<NoteEvent, string>()
  const walk = (list: NotaEvent[], key: string) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e, key)
      else if ("n" in e) owner.set(e, key)
    }
  }
  doc.measures.forEach((m) => m.s.forEach((sm, si) => sm.v.forEach((voice, vi) => walk(voice, `${si}:${vi}`))))
  const count = new Map<string, number>()
  for (const n of slots) {
    const k = owner.get(n)
    if (k) count.set(k, (count.get(k) ?? 0) + 1)
  }
  const [key, hits] = [...count].sort((a, b) => b[1] - a[1])[0] ?? ["", 0]
  if (!key || hits < slots.length * 0.8) return null
  const [si, vi] = key.split(":").map(Number)
  const all = voiceNotes(doc, si, vi)
  const first = all.indexOf(slots.find((n) => owner.get(n) === key)!)
  const last = all.lastIndexOf([...slots].reverse().find((n) => owner.get(n) === key)!)
  if (first < 0 || last < first) return null
  const out: NoteEvent[] = []
  for (let i = first; i <= last; i++) {
    const n = all[i]
    const prev = all[i - 1]
    const heard = !!n.l?.[v] && n.l[v] !== "_"
    // Продовження ліги (попередня нота вся зв'язана) без свого складу — не окремий склад.
    if (!heard && prev?.n.length && prev.n.every((t) => t.endsWith("~"))) continue
    out.push(n)
  }
  // Склади з інших голосів (рідко) — лишаються кандидатами на своїх місцях.
  return out.length >= slots.length ? out : null
}

/**
 * Певні місця вирівнювання розпізнаного з текстом (скани). Якорі — склади, схожі на текст
 * (≥ 0,5): там склад тексту ставиться (правильне написання). Між сусідніми якорями — лише коли
 * нот рівно стільки, скільки складів тексту між ними: тоді по черзі (розпізнане сміття на місці
 * пропущеного складу, склад, якого розпізнавання не побачило). Де кількість не сходиться — −1:
 * лишається розпізнане, бо вгадане «куди» дає правильне слово під чужою нотою (журнал, п. 54).
 */
function anchoredMap(rec: string[], truth: string[], map: number[]): number[] {
  const out = new Array(rec.length).fill(-1)
  const anchors: [number, number][] = []
  map.forEach((j, i) => {
    if (j < 0 || !rec[i]) return
    const a = fold(rec[i])
    const b = fold(truth[j])
    // Якір — точний збіг, або схожість ≥ 60 % при різниці в довжині до однієї літери, або ≥ 75 %.
    // Короткі («и» проти «ли» — 67 %) — лише точний збіг; «пламень» на одній ноті проти «мень» (73 %,
    // злиті склади) і «лишний» проти «вный» (60 %) — не якорі.
    if (!a || !b) return
    const close = sim(rec[i], truth[j])
    const sure = a === b || (Math.min(a.length, b.length) > 2 && ((close >= 0.6 && Math.abs(a.length - b.length) <= 1) || close >= 0.75))
    if (sure) anchors.push([i, j])
  })
  for (const [i, j] of anchors) out[i] = j
  // Межі: до першого якоря й після останнього — як між якорями, від початку й до кінця тексту.
  const bounds: [number, number][] = [[-1, -1], ...anchors, [rec.length, truth.length]]
  for (let k = 0; k + 1 < bounds.length; k++) {
    const [i1, j1] = bounds[k]
    const [i2, j2] = bounds[k + 1]
    const slots = i2 - i1 - 1
    const syl = j2 - j1 - 1
    if (slots <= 0 || slots !== syl) continue
    for (let t = 1; t <= slots; t++) out[i1 + t] = j1 + t
  }
  return out
}

/**
 * Надрукований перенос. Слово, розпізнане правильно, лишається як надруковано: «Ес-ли не-прав-да»
 * у збірнику, а поділ пісенника — «Е-сли не-пра-вда» (−1: ноти не чіпаємо). Слово з помилкою
 * розпізнавання, але з тією самою кількістю складів і літер («Ес-пи»), — правильні літери
 * ріжуться там, де в надрукованому: «Ес-ли» (split — готові склади для цих нот).
 */
function keepPrintedHyphens(rec: string[], truth: string[], map: number[]): { map: number[]; split: Map<number, string> } {
  const out = [...map]
  const split = new Map<number, string>()
  let i = 0
  while (i < out.length) {
    if (out[i] < 0) {
      i++
      continue
    }
    // Слово тексту: склади до першого без дефіса, що стають на ноти підряд.
    let end = i
    while (end < out.length && out[end] >= 0 && truth[out[end]].endsWith("-") && out[end + 1] === out[end] + 1) end++
    const truthSyl = out.slice(i, end + 1).map((j) => truth[j])
    const printedSyl = rec.slice(i, end + 1)
    const truthWord = fold(truthSyl.join(""))
    const printed = fold(printedSyl.join(""))
    if (truthWord && printed === truthWord) for (let k = i; k <= end; k++) out[k] = -1
    else if (end > i && truthWord && printed.length === truthWord.length && printedSyl.every((p) => fold(p).length > 0)) {
      // Ті самі межі, що в надрукованому: довжини складів (у літерах) — з розпізнаного.
      const letters = [...truthSyl.map((t) => t.replace(/-$/, "")).join("")]
      let pos = 0
      const pieces: string[] = []
      printedSyl.forEach((p, k) => {
        let need = fold(p).length
        let piece = ""
        while (pos < letters.length && (need > 0 || !/\p{L}/u.test(letters[pos]))) {
          if (/\p{L}/u.test(letters[pos])) need--
          piece += letters[pos++]
        }
        if (k === printedSyl.length - 1) piece += letters.slice(pos).join("")
        pieces.push(k < printedSyl.length - 1 ? `${piece}-` : piece)
      })
      pieces.forEach((piece, k) => split.set(i + k, piece))
    }
    i = end + 1
  }
  return { map: out, split }
}

/** Рядки слів у нотах: для кожного — ноти зі складами й самі склади. */
function lyricRows(doc: NotaDoc): { slots: NoteEvent[]; rec: string[] }[] {
  const notes = allNotes(doc).filter((n) => n.l?.some((x) => x && x !== "_"))
  if (!notes.length) return []
  const verses = Math.max(...notes.map((n) => n.l!.length))
  const rows: { slots: NoteEvent[]; rec: string[] }[] = []
  for (let v = 0; v < verses; v++) {
    const slots = notes.filter((n) => n.l?.[v] && n.l[v] !== "_")
    rows.push({ slots, rec: slots.map((n) => n.l![v]!) })
  }
  return rows
}

/**
 * Наскільки розпізнані слова схожі на текст пісні з пісенника (0–1): середня (за кількістю складів)
 * схожість рядків слів із найближчим варіантом тексту. Щоб серед кількох пісень із тією самою
 * назвою взяти ту саму (журнал, п. 54).
 */
export function songbookFit(doc: NotaDoc, parts: LyricPart[]): number {
  const seqs = truthSequences(parts)
  if (!seqs.length) return 0
  let total = 0
  let weight = 0
  for (const { rec } of lyricRows(doc)) {
    if (rec.length < 3) continue
    total += Math.max(...seqs.map((q) => fitRow(rec, q.syl).score)) * rec.length
    weight += rec.length
  }
  return weight ? total / weight : 0
}

/** Слова з пісенника замість розпізнаних — те саме, що для пісень (п. 54: ноти-скани «ПВ 800»). */
export function applySongbookLyrics(doc: NotaDoc, parts: LyricPart[], report: PostReport): NotaDoc {
  return replaceLyrics(doc, parts, report, { keepUnmatched: false })
}

/**
 * Замінити розпізнані слова текстом із бази. Кожен рядок слів у нотах шукає найсхожіший варіант
 * тексту (частина, куплет із приспівом, уся пісня — truthSequences); склади бази стають на ноти
 * розпізнаних складів (вирівнювання), решта нот — без складу.
 */
function replaceLyrics(doc: NotaDoc, parts: LyricPart[], report: PostReport, opts: { keepUnmatched: boolean }): NotaDoc {
  const out = cloneDoc(doc)
  const seqs = truthSequences(parts)
  const rows = lyricRows(out)
  if (!rows.length || !seqs.length) return out
  let replaced = 0
  const used = new Set<number>()
  const unmatched: string[] = []
  rows.forEach((row, v) => {
    // Розпізнане: рядок без пари в пісеннику (замало складів чи ні на що не схожий) — сміття
    // розпізнавання, а не слова: геть із нот, у журнал (правильний текст пісні є в пісеннику).
    // Караоке (keepUnmatched) — лишається як є.
    const drop = () => {
      if (opts.keepUnmatched || !row.rec.length) return
      unmatched.push(`${v + 1}: «${row.rec.map((x) => syllableText(x)).join(" ")}»`)
      for (const n of allNotes(out)) if (n.l && v < n.l.length) n.l[v] = null
    }
    if (row.rec.length < 3) return drop()
    // Розпізнане (не караоке): склад може лягти й на ноту, де розпізнавання складу не знайшло.
    const filled = opts.keepUnmatched ? null : fillSlots(out, v, row.slots)
    const slots = filled ?? row.slots
    const rec = filled ? filled.map((n) => (n.l?.[v] && n.l[v] !== "_" ? n.l[v]! : "")) : row.rec
    let best: { syl: string[]; parts: number[]; map: number[]; score: number } | null = null
    for (const q of seqs) {
      const fit = fitRow(rec, q.syl)
      // Куплет, уже взятий іншим рядком, навряд чи співається ще раз (приспів — співається).
      const penalty = q.parts.some((k) => used.has(k) && parts[k].kind !== "chorus") ? 0.15 : 0
      if (!best || fit.score - penalty > best.score) best = { ...q, map: fit.map, score: fit.score - penalty }
    }
    if (!best || best.score < 0.25) return drop()
    for (const k of best.parts) used.add(k)
    const chosen = best
    // Що покласти на кожну ноту: караоке — склад тексту, де знайшлась пара, решта як була;
    // розпізнане — лише там, де певно (anchoredMap), решта як була (без вгадування).
    const printed = opts.keepUnmatched ? { map: chosen.map, split: new Map<number, string>() } : keepPrintedHyphens(rec, chosen.syl, anchoredMap(rec, chosen.syl, chosen.map))
    slots.forEach((n, i) => {
      const j = printed.map[i]
      if (j < 0) return
      const l = n.l ?? []
      while (l.length < v) l.push(null)
      l[v] = printed.split.get(i) ?? chosen.syl[j]
      n.l = l
    })
    replaced++
  })
  if (replaced) report.changes.push(`слова замінено текстом із пісенника: рядків ${replaced}`)
  if (unmatched.length) report.changes.push(`прибрано рядки, яких немає в пісеннику (${unmatched.length}): ${unmatched.join(" / ")}`)
  for (const n of allNotes(out)) {
    if (!n.l) continue
    while (n.l.length && n.l[n.l.length - 1] == null) n.l.pop()
    if (!n.l.length) delete n.l
  }
  return out
}

