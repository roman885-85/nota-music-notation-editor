/**
 * Ноти «не на своєму місці» в розпізнаному (власник 25.11.2026: «при розпізнаванні вони стоять не на своєму місці й
 * грають раніше чи пізніше, ніж належить; потрібна доробка розпізнавання від подібних помилок, якщо це помилки, а не
 * навмисна розстановка»).
 *
 * Звідки: Audiveris часом читає тривалість не так — крапку пропущено, прапорець чи ребро не те, — і всі наступні ноти
 * голосу з'їжджають, а такт доповнюється паузою (на 64 PDF з відомими нотами: 415 нот не на своїй долі). У друку ж ноти,
 * що звучать разом, стоять на одній вертикалі — і MusicXML Audiveris несе місце кожної ноти (default-x).
 *
 * Тож у кожному такті:
 *  - «стовпці» — місця подій голосів, які з розміром такту сходяться точно (їм віримо); стовпці, що суперечать один
 *    одному (те саме місце — різний час), відкидаються;
 *  - голос, що з розміром НЕ сходиться, будується наново за стовпцями, — лише якщо КОЖНА його нота стоїть на якомусь
 *    стовпці й порядок не ламається: тривалість ноти — до наступної (пропущена крапка дописується, зайва знімається,
 *    інакше — тривалість, що якраз вміщається), проміжки — паузами;
 *  - навмисна розстановка не чіпається: голос, що сходиться з розміром, лишається як є (секунди, зсунуті вбік голівки,
 *    другий голос, зсунутий за першим, — усе це в голосах, які сходяться), як і такт без стовпців (затакт).
 */
import { alignedDurations } from "./edit"
import { POS } from "./musicxml-import"
import { ZERO, add, cmp, durOfValue, durValue, formatDur, mul, frac, parseDur, sub, type Frac } from "./music"
import { eventDur, measureContexts } from "./score"
import type { NotaDoc, NotaEvent, NoteEvent, RestEvent } from "./types"

/** Ноти однієї вертикалі розходяться на кілька десятих проміжку; зсунута вбік голівка (секунда) — на ~12. */
const TOL = 5

type Item = { ev: NoteEvent | RestEvent; onset: Frac; dur: Frac; x?: number }

const xOf = (e: NotaEvent): number | undefined => (e as { [POS]?: number })[POS]
const isGrace = (e: NotaEvent) => "n" in e && !!(e as NoteEvent).grace

/** Голос такту як ряд подій з часом (без форшлагів); тріоль — null (такий голос не чіпаємо). */
function items(voice: NotaEvent[], len: Frac): Item[] | null {
  const out: Item[] = []
  let pos: Frac = ZERO
  for (const e of voice) {
    if ("tup" in e) return null
    if (isGrace(e)) continue
    const dur = eventDur(e, len)
    out.push({ ev: e, onset: pos, dur, x: xOf(e) })
    pos = add(pos, dur)
  }
  return out
}

const total = (list: Item[]) => list.reduce((n, x) => add(n, x.dur), ZERO)

export type AlignReport = { changes: string[] }

export function alignColumns(doc: NotaDoc, report: AlignReport = { changes: [] }): NotaDoc {
  const ctx = measureContexts(doc)
  let fixedVoices = 0
  const bars: number[] = []
  doc.measures.forEach((m, k) => {
    const len = ctx[k]?.length
    if (!len) return
    // Голоси такту: [нотоносець, голос, події].
    const voices: { s: number; v: number; list: Item[] | null }[] = []
    m.s.forEach((sm, s) => sm.v.forEach((voice, v) => voices.push({ s, v, list: items(voice, len) })))
    // Стовпці — з голосів, що сходяться з розміром і мають місця всіх подій у порядку часу.
    const anchors: { x: number; onset: Frac }[] = []
    for (const vc of voices) {
      const list = vc.list
      if (!list?.length || cmp(total(list), len) !== 0 || list.every((it) => "r" in it.ev)) continue
      if (list.some((it) => it.x === undefined)) continue
      if (list.some((it, i) => i > 0 && it.x! <= list[i - 1].x!)) continue
      for (const it of list) if (!("r" in it.ev)) anchors.push({ x: it.x!, onset: it.onset })
    }
    if (!anchors.length) return
    // Суперечливі стовпці (те саме місце — різний час) — геть.
    const good = anchors.filter((a) => !anchors.some((b) => Math.abs(a.x - b.x) <= TOL && cmp(a.onset, b.onset) !== 0))
    if (!good.length) return
    const columnAt = (x: number): Frac | null => {
      let best: { x: number; onset: Frac } | null = null
      for (const a of good) if (Math.abs(a.x - x) <= TOL && (!best || Math.abs(a.x - x) < Math.abs(best.x - x))) best = a
      return best ? best.onset : null
    }
    for (const vc of voices) {
      const list = vc.list
      if (!list?.length || cmp(total(list), len) === 0) continue
      const notes = list.filter((it) => !("r" in it.ev))
      if (!notes.length || notes.some((it) => it.x === undefined)) continue
      // Паузи з позначками (динаміка, ремарка, темп…) не перебудовуємо — їх нема куди подіти.
      const rests = list.filter((it) => "r" in it.ev) as Item[]
      if (rests.some((it) => Object.keys(it.ev).some((key) => key !== "d" && key !== "r" && key !== "hide" && key !== POS))) continue
      const targets = notes.map((it) => columnAt(it.x!))
      if (targets.some((t) => t === null)) continue
      const t = targets as Frac[]
      if (t.some((x, i) => i > 0 && cmp(x, t[i - 1]) <= 0)) continue
      // Нові тривалості: до наступної ноти (остання — до кінця такту).
      const plan: { ev: NoteEvent; d: string; gapAfter: Frac }[] = []
      let changed = 0
      let ok = true
      notes.forEach((it, i) => {
        if (!ok) return
        const ev = it.ev as NoteEvent
        const avail = sub(i + 1 < t.length ? t[i + 1] : len, t[i])
        const written = parseDur(ev.d)
        if (!written || written.measure || cmp(avail, ZERO) <= 0) return void (ok = false)
        const value = durValue(written)
        if (cmp(avail, value) === 0) return void plan.push({ ev, d: ev.d, gapAfter: ZERO })
        // Пропущена крапка: місця рівно на півтори.
        if (!written.dots && cmp(avail, mul(value, frac(3, 2))) === 0) {
          changed++
          return void plan.push({ ev, d: formatDur({ base: written.base, dots: 1 }), gapAfter: ZERO })
        }
        // Зайва крапка.
        if (written.dots === 1 && cmp(mul(avail, frac(3, 2)), value) === 0) {
          changed++
          return void plan.push({ ev, d: formatDur({ base: written.base, dots: 0 }), gapAfter: ZERO })
        }
        if (cmp(avail, value) > 0) {
          // Далі — тиша в цьому голосі (у друку пауза, що загубилась, чи невидима пауза другого голосу).
          return void plan.push({ ev, d: ev.d, gapAfter: sub(avail, value) })
        }
        // Місця менше, ніж записано: тривалість, що якраз вміщається, — якщо вона записується однією.
        const fit = durOfValue(avail)
        if (!fit) return void (ok = false)
        changed++
        plan.push({ ev, d: formatDur(fit), gapAfter: ZERO })
      })
      if (!ok) continue
      // Зміна тривалостей — щонайбільше третині нот голосу (більше — це вже не одна помилка читання, а щось інше).
      if (changed > Math.max(1, Math.floor(notes.length / 3))) continue
      const hide = rests.length > 0 && rests.every((it) => (it.ev as RestEvent).hide)
      const restsFor = (from: Frac, to: Frac): RestEvent[] => alignedDurations(from, to).map((d) => ({ d: formatDur(d), r: true, ...(hide ? { hide: true } : {}) }))
      const out: NotaEvent[] = []
      // Форшлаги — разом зі своєю нотою (перед нею).
      const voice = m.s[vc.s].v[vc.v]
      const gracesBefore = new Map<NotaEvent, NotaEvent[]>()
      let pending: NotaEvent[] = []
      for (const e of voice) {
        if (isGrace(e)) pending.push(e)
        else if ("n" in e) {
          if (pending.length) gracesBefore.set(e, pending)
          pending = []
        }
      }
      if (cmp(t[0], ZERO) > 0) out.push(...restsFor(ZERO, t[0]))
      plan.forEach((p, i) => {
        out.push(...(gracesBefore.get(p.ev) ?? []))
        if (p.d !== p.ev.d) p.ev.d = p.d
        // Ліга в ноту, від якої тепер пауза, — висіла б.
        if (cmp(p.gapAfter, ZERO) > 0 && p.ev.n.some((x) => x.endsWith("~"))) p.ev.n = p.ev.n.map((x) => x.replace(/~$/, ""))
        out.push(p.ev)
        if (cmp(p.gapAfter, ZERO) > 0) out.push(...restsFor(add(t[i], durValue(parseDur(p.d)!)), add(t[i], add(durValue(parseDur(p.d)!), p.gapAfter))))
      })
      m.s[vc.s].v[vc.v] = out
      fixedVoices++
      if (!bars.includes(k + 1)) bars.push(k + 1)
    }
  })
  const dots = missingDots(doc)
  if (dots.length) report.changes.push(`пропущену крапку дописано: такти ${dots.slice(0, 12).join(", ")}${dots.length > 12 ? "…" : ""}`)
  if (fixedVoices) report.changes.push(`ноти на свої місця за вертикалями друку: ${fixedVoices} голос(ів) у тактах ${bars.slice(0, 12).join(", ")}${bars.length > 12 ? "…" : ""}`)
  return doc
}

/**
 * Голос, якому до розміру бракує рівно половини однієї ноти без крапки, — крапку пропущено (найчастіша з помилок, що
 * зсувають ноти: на 64 PDF — третина тактів із нотами не на місці). Коли таких нот кілька — та, за якою в друку більше
 * місця, ніж за іншими (крапка забирає місце), і лише з помітною перевагою. Перший і останній такти не чіпаємо —
 * там законно буває неповний такт (затакт). Повертає номери тактів.
 */
function missingDots(doc: NotaDoc): number[] {
  const ctx = measureContexts(doc)
  const bars: number[] = []
  doc.measures.forEach((m, k) => {
    if (k === 0 || k === doc.measures.length - 1 || m.pickup) return
    const len = ctx[k]?.length
    if (!len) return
    // Коли голосів із нотами кілька, а з розміром не сходиться жоден, — такт короткий увесь (зміна розміру, кінець
    // частини), крапка тут ні до чого: такі такти на 64 PDF лише погіршувались.
    const sums = m.s.flatMap((sm) => sm.v.map((v) => items(v, len))).filter((l): l is Item[] => !!l && l.some((it) => !("r" in it.ev))).map(total)
    if (sums.length > 1 && !sums.some((t) => cmp(t, len) === 0)) return
    m.s.forEach((sm) =>
      sm.v.forEach((voice) => {
        const list = items(voice, len)
        if (!list?.length || list.every((it) => "r" in it.ev)) return
        // Ноти нотоносця розкидано по кількох голосах — нестача часу тут скоріше від ноти, що потрапила в сусідній
        // голос, ніж від крапки (так на 64 PDF крапка ставилась хибно).
        if (sm.v.some((other) => other !== voice && other.some((e) => "n" in e && !e.grace))) return
        const deficit = sub(len, total(list))
        if (cmp(deficit, ZERO) <= 0) return
        const cands = list
          .map((it, i) => ({ it, i }))
          .filter(({ it }) => {
            if ("r" in it.ev) return false
            const d = parseDur(it.ev.d)
            return !!d && !d.measure && d.dots === 0 && cmp(durValue(d), mul(deficit, frac(2))) === 0
          })
        if (!cands.length) return
        let pick = cands[0]
        if (cands.length > 1) {
          // Місце за нотою в друку: до наступної події (остання — невідомо, тоді не вибираємо).
          const gap = (c: { it: Item; i: number }) => {
            const next = list[c.i + 1]
            return c.it.x !== undefined && next?.x !== undefined ? next.x - c.it.x : -1
          }
          const ranked = [...cands].sort((a, b) => gap(b) - gap(a))
          if (gap(ranked[0]) <= 0 || gap(ranked[0]) < gap(ranked[1]) * 1.15) return
          pick = ranked[0]
        }
        const ev = pick.it.ev as NoteEvent
        ev.d = `${ev.d}.`
        if (!bars.includes(k + 1)) bars.push(k + 1)
      }),
    )
  })
  return bars
}
