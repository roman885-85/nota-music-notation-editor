/**
 * Перевірка якості автоматичного переведення нот — правила без бази, щоб їх
 * можна було запускати і на базі (scripts/audit-nota.mts), і на вивантаженні
 * творів, і до та після виправлень (scripts/apply-nota-repair.mts).
 */
import { measureContexts, flattenVoice } from "./score"
import { add, cmp, ZERO, type Frac } from "./music"
import { syllableText } from "./syllables"
import { brokenSyllables, type SyllableKind } from "./lyrics-repair"
import { isNote, isRest, isTuplet, type NotaDoc, type NotaEvent, type NoteEvent } from "./types"

const CHORD = /^[A-H](b|#)?(m|maj|min|dim|aug|sus|add|\+|°|ø)?\d{0,2}(sus\d|add\d|maj\d|b\d|#\d)*(\/[A-H](b|#)?)?$/
const CYR = /[Ѐ-ӿ]/

/** Вада: код, опис; n — скільки випадків усередині (складів у куплеті), якщо їх рахують. */
export type Issue = { code: string; detail: string; n?: number }

export function auditNotes(doc: NotaDoc): NoteEvent[] {
  const out: NoteEvent[] = []
  const walk = (list: NotaEvent[]) => {
    for (const e of list) {
      if (isTuplet(e)) walk(e.e)
      else if (isNote(e)) out.push(e)
    }
  }
  for (const m of doc.measures) for (const sm of m.s) for (const v of sm.v) walk(v)
  return out
}

function allEvents(doc: NotaDoc): NotaEvent[] {
  const out: NotaEvent[] = []
  const walk = (list: NotaEvent[]) => {
    for (const e of list) {
      out.push(e)
      if (isTuplet(e)) walk(e.e)
    }
  }
  for (const m of doc.measures) for (const sm of m.s) for (const v of sm.v) walk(v)
  return out
}

/** Справжні ремарки — розділи й темп (той самий перелік, що в omr-post.ts, remarksToLyrics). */
const DIRECTIONS = new Set(
  (
    "приспів припев запев вступ вступление кода соло хор проигрыш програш " +
    "радостно умеренно медленно быстро торжественно спокойно протяжно широко живо плавно ласково " +
    "нежно скоро легко весело бодро молитвенно задушевно сдержанно взволнованно сильно тихо " +
    "помірно повільно швидко урочисто спокійно лагідно ніжно голосно"
  ).split(" "),
)

/** Чи схожий напис на склад слова (рядок слів, що потрапив у ремарки). */
function looksLikeSyllable(t: string): boolean {
  const s = t.trim()
  if (!s || s.length > 24) return false
  if (!CYR.test(s)) return false
  if (DIRECTIONS.has(s.replace(/[^\p{L}]/gu, "").toLowerCase())) return false
  if (/^[А-ЯЁЇІЄҐ\s.,!?«»—-]+$/.test(s)) return false // суцільно великими — це колонтитул, не склад
  return /^[Ѐ-ӿ]+([ -][Ѐ-ӿ]+)*-?$/.test(s)
}

/** Код вади для зламаного складу (lib/nota/lyrics-repair.ts). */
const SYLLABLE_CODE: Partial<Record<SyllableKind, string>> = {
  "без-голосної": "склад-без-голосної",
  знаки: "склад-знаки",
  цифри: "склад-цифри",
  латиниця: "склад-латиниця",
  обірваний: "склад-обірваний",
}

export function audit(doc: NotaDoc): Issue[] {
  const out: Issue[] = []
  const add1 = (code: string, detail: string, n?: number) => out.push(n == null ? { code, detail } : { code, detail, n })
  const ns = auditNotes(doc)

  if (!ns.length) add1("пусто", "жодної ноти")
  if (doc.measures.length <= 2) add1("мало-тактів", `тактів ${doc.measures.length}`)
  if (!doc.meta.title?.trim()) add1("без-назви", "назва порожня")

  // Довжина тактів: після доводки має збігатися з розміром.
  const ctx = measureContexts(doc)
  let badLen = 0
  doc.measures.forEach((m, mi) => {
    for (const sm of m.s)
      for (let vi = 0; vi < sm.v.length; vi++) {
        const v = sm.v[vi]
        if (v.length === 1 && isRest(v[0]) && v[0].d === "m") continue
        if (!v.length) continue
        const total = flattenVoice(v, ctx[mi].length, { m: mi, s: 0, v: vi }).reduce((n: Frac, f) => add(n, f.dur), ZERO)
        if (cmp(total, ctx[mi].length) !== 0 && !m.pickup) badLen++
      }
  })
  if (badLen) add1("довжина-такту", `голосів не в розмір: ${badLen}`)

  // Розмір
  const t = ctx[0]?.timeText ?? ""
  const tm = /^(\d+)\/(\d+)$/.exec(t)
  if (tm) {
    const beats = Number(tm[1])
    const unit = Number(tm[2])
    if (beats < 2 || beats > 12 || ![2, 4, 8, 16].includes(unit)) add1("розмір", `розмір ${t}`)
  }

  // Діапазон висот
  for (const n of ns)
    for (const p of n.n) {
      const oct = Number(/(-?\d+)$/.exec(p.replace("~", ""))?.[1])
      if (!Number.isFinite(oct) || oct < 1 || oct > 7) {
        add1("діапазон", `нота ${p}`)
        break
      }
    }

  // Слова
  const verses = Math.max(0, ...ns.map((n) => n.l?.length ?? 0))
  for (let v = 0; v < verses; v++) {
    const syl = ns.map((n) => n.l?.[v]).filter((x): x is string => !!x && x !== "_")
    if (!syl.length) continue
    if (syl.length < ns.length * 0.15 && syl.length < 8) add1("слова-уривок", `куплет ${v + 1}: складів ${syl.length} на ${ns.length} нот`)
    for (const s of syl) {
      const body = syllableText(s)
      // Лише літери: «О,» — звичайне слово, а не напис великими.
      const letters = body.replace(/[^\p{L}]/gu, "")
      if (letters.length > 1 && letters === letters.toUpperCase() && CYR.test(letters)) { add1("склад-ВЕЛИКИМИ", `куплет ${v + 1}: «${body}»`); break }
    }
  }
  // Зламані склади — по куплетах, з кількістю: «склад-без-голосної: куплет 2: 3 («Хрнс», «тнт», «mm»)».
  // Цілі слова без голосної («в», «ль») і «bless-èd» вадами не є (lib/nota/lyrics-repair.ts).
  const byVerse = new Map<string, string[]>()
  for (const b of brokenSyllables(doc)) {
    const code = SYLLABLE_CODE[b.kind]
    if (!code) continue
    const k = `${code}\u0000${b.verse}`
    const list = byVerse.get(k) ?? []
    list.push(b.text)
    byVerse.set(k, list)
  }
  for (const [k, list] of byVerse) {
    const [code, v] = k.split("\u0000")
    add1(code, `куплет ${Number(v) + 1}: ${list.length} (${list.slice(0, 4).map((x) => `«${x}»`).join(", ")}${list.length > 4 ? "…" : ""})`, list.length)
  }

  // Буквені акорди
  for (const n of ns) {
    if (!n.h) continue
    if (!n.h.trim().split(/\s+/).every((one) => CHORD.test(one))) { add1("акорд", `«${n.h}»`); break }
  }

  // Рядок слів, що потрапив у ремарки над нотами
  const strayTxt = allEvents(doc).filter((e) => !isTuplet(e) && e.txt && looksLikeSyllable(e.txt!))
  if (strayTxt.length >= 3) add1("слова-в-ремарках", `ремарок-складів: ${strayTxt.length} («${(strayTxt[0] as NoteEvent).txt}»…)`)

  // Темп
  for (const m of doc.measures) {
    const bpm = m.tempo?.bpm
    if (bpm != null && (bpm < 20 || bpm > 300)) { add1("темп", `${bpm} уд/хв`); break }
  }
  return out
}

/** Зведення перевірки: скільки творів і випадків кожної вади, приклади. */
export type AuditSummary = { total: number; bad: number; codes: Map<string, { works: number; n: number; units: number; ex: string[] }> }

export function summarize(items: { id: number; title: string; issues: Issue[] }[], examples = 4): AuditSummary {
  const codes: AuditSummary["codes"] = new Map()
  let bad = 0
  for (const it of items) {
    if (it.issues.length) bad++
    const seen = new Set<string>()
    for (const i of it.issues) {
      const c = codes.get(i.code) ?? { works: 0, n: 0, units: 0, ex: [] }
      c.n++
      c.units += i.n ?? 1
      if (!seen.has(i.code)) c.works++
      seen.add(i.code)
      if (c.ex.length < examples) c.ex.push(`#${it.id} ${it.title.slice(0, 40)} — ${i.detail}`)
      codes.set(i.code, c)
    }
  }
  return { total: items.length, bad, codes }
}

export function formatSummary(s: AuditSummary): string {
  const lines = [`Переведено: ${s.total}, з вадами: ${s.bad} (${((s.bad / Math.max(1, s.total)) * 100).toFixed(0)}%)`]
  for (const [code, c] of [...s.codes].sort((a, b) => b[1].n - a[1].n)) {
    const extra = c.units !== c.n ? `, складів ${c.units}` : ""
    lines.push(`\n${code}: ${c.n} (творів ${c.works}${extra})`)
    for (const e of c.ex) lines.push(`   ${e}`)
  }
  return lines.join("\n")
}
