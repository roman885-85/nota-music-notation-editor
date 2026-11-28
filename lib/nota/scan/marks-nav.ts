/**
 * Знаки й написи, друга частина — вольти, навігація (сеньо, «ліхтар»), підписи станів, дрібні ноти, залишок, текст
 * куплетів колонками (tools/scan/marks.py: normalize_voltas, navigation, staff_label, cue_rest, leftovers, text_columns).
 */
import { pyRoundTo } from "./geom"
import { strayLedgers } from "./music"
import type { G } from "./page"
import { sorted } from "./py"
import type { Bar, Measure, System } from "./score"
import { fixScript, type Token } from "./text"

export const TEMPO_REM = /^((poco|molto|pi[uù]|meno|un|sempre|subito|e|a)\.? ?)*(rit|riten|ritard|ritardando|rall|rallent|rallentando|accel|accelerando|allarg|allargando|string|stringendo|a tempo|tempo i|tempo primo)(?![a-z])/i
const VOICE_WORDS: [string, string][] = [
  ["S", "сопрано|сопр|soprano|sopran|sop|дискант|дисканты|s|с"],
  ["A", "альт|альты|alto|alt|a|а"],
  ["T", "тенор|тенора|тен|tenor|ten|t|т"],
  ["Bar", "баритон|бар|baritone|bariton|bar"],
  ["B", "бас|басы|bass|basso|bas|b|б|в"],
]
const INSTR_WORDS = "i|ii|iii|iv|voce|voci|canto|violini?(?: [123i]{1,3})?|violino(?: [123i]{1,3})?|viola|violoncello|cello|flauto|oboe|clarinetto|tromba|corno|organo|piano|pno|pf|фортепиано|ф-но|фп|орган|organ|org|гитара|guitar|gtr|скрипка|violin|vln|флейта|flute|мелодия|голос|voice|вокал|женский хор|мужской хор|детский хор|дети"
export const SOLO_WORDS = ["Solo", "Soli", "Tutti", "Coro", "Соло", "Хор", "Все"]

/** Підпис ліворуч від стану → [роль голосу чи null, текст підпису]; [null, null] — не підпис. */
export function staffLabel(raw: string): [string | null, string | null] {
  const t = raw.trim().replace(/[.:]+$/, "").trim()
  const low = t.toLowerCase()
  if (!t || [...t].length > 24) return [null, null]
  for (const script of ["cyr", "lat"]) {
    const w = fixScript(low, script)
    for (const [role, pat] of VOICE_WORDS) {
      if (new RegExp(`^(?:[12i]{1,2}\\.?\\s?)?(?:${pat})\\.?\\s?[12i]{0,2}$`, "u").test(w)) return [role, fixScript(t, script)]
    }
    if (new RegExp(`^(?:${INSTR_WORDS})$`, "u").test(w)) return [null, fixScript(t, script)]
    for (const sw of SOLO_WORDS) if (w === sw.toLowerCase()) return [null, sw]
  }
  return [null, null]
}

/** Крапки, знаки, штилі, прапорці й ребра дрібних нот (варіант ритму іншого куплету) в основний текст не йдуть. */
export function cueRest(_systems: System[], pages: G[][]) {
  for (const gs of pages) {
    const cue = gs.filter((g) => (g.lab === "m:head.b" || g.lab === "m:head.h" || g.lab === "m:head.w") && g.size <= 0.9)
    if (!cue.length) continue
    for (const g of gs) {
      if (g.used) continue
      const small = (g.lab ?? "").startsWith("m:") ? g.size <= 0.9 : false
      const near = cue.some((c) => Math.abs(g.cx - c.cx) < 9 && Math.abs(g.cy - c.cy) < 16)
      if (near && (small || ["m:dot", "r:para", "r:box", "m:ledger", "m:stem", "r:v"].includes(g.lab ?? "") || (g.lab === "m:dot" && g.w < 1.25))) g.used = "cue"
      // крапка дрібної ноти за контуром збігається з крапкою тексту
      else if (g.lab === "t:." && g.w < 1.3 && cue.some((c) => 0 <= g.x0 - c.x1 && g.x0 - c.x1 < 2.5 && Math.abs(g.cy - c.cy) < 2.5)) g.used = "cue"
    }
  }
}

/** Залишок: знаки, яким не знайшлося місця. [(сторінка, підпис, клас файлу, x, y, w, h)]. */
export function leftovers(systems: System[], pages: G[][]): [number, string | null, number, number, number, number, number][] {
  const out: [number, string | null, number, number, number, number, number][] = []
  pages.forEach((gs, pno) => {
    const staves = systems.filter((s) => s.page === pno).flatMap((s) => s.staves)
    if (staves.length) strayLedgers(gs, staves)
    for (const g of gs) {
      if (g.used) continue
      if (g.lab === "m:staff") continue
      if (g.lab === "line" && g.w < 0.7 && g.h < 0.7) continue // штрих коротший за 0,7 pt — не знак
      out.push([pno, g.lab, g.ci, pyRoundTo(g.x0, 1), pyRoundTo(g.y0, 1), pyRoundTo(g.w, 1), pyRoundTo(g.h, 1)])
    }
  })
  return out
}

/** Блок тексту → рядки за порядком читання: спершу вся ліва колонка, потім права. */
export function textColumns(toks: [Token, number][], depth = 0): string[] {
  if (!toks.length) return []
  const rows = (ts: [Token, number][]): [number, Token[]][] => {
    const s = sorted(ts, (t) => t[1])
    const out: [number, Token[]][] = []
    for (const t of s) {
      if (out.length && t[1] - out[out.length - 1][0] < 1.0) out[out.length - 1][1].push(t[0])
      else out.push([t[1], [t[0]]])
    }
    // Рядок, набраний шматками на трохи різних базових лініях (у «Проходят года и проходят столетья» середина рядка на
    // 3,5 pt нижче країв — складальник зліпив його з двох), читався двома рядками. Ряди ближче за 0,75 типової висоти
    // літери, чиї слова не налазять одне на одне по горизонталі, — один рядок; сусідні рядки куплета стоять не ближче
    // за 2 висоти.
    const hs = ts.flatMap((t) => t[0].glyphs.map((g) => g.h).filter((h) => h > 2.0)).sort((a, b) => a - b)
    const tol = hs.length ? 0.75 * hs[Math.floor(hs.length / 2)] : 0
    out.forEach((r, k) => r[1].forEach((t) => ((t as any).src = k))) // з якого ряду слово: шматки слова з різних рядів («Люб» + «ите») клеяться без пробілу
    const merged: [number, Token[]][] = []
    for (const r of out) {
      const last = merged[merged.length - 1]
      // только «латка»: слова ряду стоять упритул до слів рядка з обох боків і не налазять на них; слова сусідньої
      // колонки (інший куплет на тій самій висоті) упритул не стоять — їх склеювати не можна
      const gapMax = (0.8 * tol) / 0.75
      const left = Math.min(...r[1].map((t) => t.x0))
      const right = Math.max(...r[1].map((t) => t.x1))
      if (
        last &&
        r[0] - last[0] < tol &&
        !last[1].some((a) => r[1].some((b) => a.x0 < b.x1 + 0.5 && b.x0 < a.x1 + 0.5)) &&
        last[1].some((a) => left - a.x1 >= 0 && left - a.x1 <= gapMax) &&
        last[1].some((b) => b.x0 - right >= 0 && b.x0 - right <= gapMax)
      )
        last[1].push(...r[1])
      else merged.push(r)
    }
    return merged
  }
  // рядки слів по складах колонками не читаються
  const syl = toks.filter(([t]) => /^[_\-‐–]|[_\-‐–]$/.test(t.text())).length > 0.08 * toks.length
  if (depth < 3 && !syl) {
    const edges = [...new Set(toks.map(([t]) => t.x1))].sort((a, b) => a - b)
    let best: [number, [Token, number][], [Token, number][]] | null = null
    for (const a of edges) {
      const right = toks.filter((t) => t[0].x0 > a + 0.01)
      if (!right.length) continue
      const b = Math.min(...right.map((t) => t[0].x0))
      if (b - a < 10.0 || toks.some((t) => t[0].x0 < a - 0.01 && t[0].x1 > a + 0.01)) continue
      const lt = toks.filter((t) => t[0].x1 <= a + 0.01)
      const nl = rows(lt).length
      const nr = rows(right).length
      if (Math.min(nl, nr) >= 2 && Math.min(nl, nr) >= 0.4 * Math.max(nl, nr) && (best === null || b - a > best[0])) best = [b - a, lt, right]
    }
    if (best) return textColumns(best[1], depth + 1).concat([""], textColumns(best[2], depth + 1))
  }
  const rs = rows(toks)
  const steps = rs.slice(1).map((b, i) => b[0] - rs[i][0]).sort((a, b) => a - b)
  const step = steps.length ? steps[Math.floor(steps.length / 2)] : 0
  const hh = toks.flatMap(([t]) => t.glyphs.map((g) => g.h).filter((h) => h > 2.0)).sort((a, b) => a - b)
  const hx = hh.length ? hh[Math.floor(hh.length / 2)] : 4.5
  const out: string[] = []
  rs.forEach(([base, ts], i) => {
    if (i && step && base - rs[i - 1][0] > 1.45 * step) out.push("") // проміжок між куплетами
    const ws = sorted(ts, (t) => t.x0)
    let line = ws[0].text()
    for (let k = 1; k < ws.length; k++) line += ((ws[k - 1] as any).src !== (ws[k] as any).src && ws[k].x0 - ws[k - 1].x1 < 0.25 * hx ? "" : " ") + ws[k].text()
    out.push(line)
  })
  return out
}

const endingsOf = (b: Bar) => [...new Set(b.parts.flatMap((p) => (p.ending as number[] | undefined) ?? []))].sort((x, y) => x - y)
const eqArr = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** Вольти й знак повтору — до того, що вони означають, коли набірник поставив їх недбало (див. marks.py). */
export function normalizeVoltas(bars: Bar[], notesOut: string[]) {
  const E = bars.map(endingsOf)
  let starts = bars.map((_, i) => i).filter((i) => E[i].length && (i === 0 || !eqArr(E[i - 1], E[i])))
  // Дужка однієї вольти, набрана шматками, — одна вольта.
  for (let q = 0; q + 1 < starts.length; q++) {
    const a = starts[q]
    const b = starts[q + 1]
    let blocked = false
    for (let j = a; j < b; j++) if (bars[j].last.rep_end || (j > a && bars[j].first.rep_start)) blocked = true
    if (!eqArr(E[b], E[a]) || b - a > 8 || blocked) continue
    for (let j = a + 1; j < b; j++) {
      if (!E[j].length) {
        for (const part of bars[j].parts) part.ending = [...E[a]]
        E[j] = [...E[a]]
        notesOut.push(`такт ${j + 1}: скобка вольты ${E[a].join(",")} набрана кусками — такт между ними отнесён к ней`)
      }
    }
  }
  starts = bars.map((_, i) => i).filter((i) => E[i].length && (i === 0 || !eqArr(E[i - 1], E[i])))
  for (let q = 0; q + 1 < starts.length; q++) {
    const a = starts[q]
    const b = starts[q + 1]
    if (!(Math.min(...E[b]) > Math.max(...E[a]) && b - a <= 8)) continue // наступна вольта тієї самої групи
    for (let j = a + 1; j < b; j++) {
      if (!E[j].length) {
        for (const part of bars[j].parts) part.ending = [...E[a]]
        E[j] = [...E[a]]
        notesOut.push(`такт ${j + 1}: скобка вольты ${E[a].join(",")} оборвана раньше следующей вольты — такт отнесён к ней`)
      }
    }
    let repEnd = false
    for (let j = a; j < b; j++) if (bars[j].last.rep_end) repEnd = true
    if (repEnd) continue
    if (bars[a].first.rep_start) continue
    const texts = bars[b].parts.map((p) => (p.text as string | null | undefined) || "").join(" ")
    if (a > 0 && bars[a - 1].last.rep_end && !E[a - 1].length) {
      bars[a - 1].last.rep_end = false
      bars[b - 1].last.rep_end = true
      notesOut.push(`такт ${a}: знак повтора напечатан перед первой вольтой — перенесён в её конец (такт ${b})`)
    } else if (/по?сле\s*\d+/iu.test(texts)) {
      notesOut.push(`такт ${b + 1}: вольта ${E[b].join(",")} с условием словами («${texts.trim()}») — окончание для названного куплета: в порядок игры не входит, знак повтора не дописан`)
    } else {
      bars[b - 1].last.rep_end = true
      notesOut.push(`такт ${b}: в конце вольты ${E[a].join(",")} нет знака повтора — поставлен по номерам вольт`)
    }
  }
  // Знак початку репризи, після якого до кінця п'єси немає ні знака кінця, ні вольт: повтор не дописується.
  const r = bars.map((b, i) => (b.first.rep_start ? i : -1)).filter((i) => i >= 0)
  if (r.length && bars.length - r[r.length - 1] >= 2 && !bars.slice(r[r.length - 1]).some((b) => b.last.rep_end) && !E.slice(r[r.length - 1]).some((e) => e.length)) {
    notesOut.push(`такт ${r[r.length - 1] + 1}: у знака начала репризы нет знака конца — оставлено как напечатано, без повтора`)
  }
}

type Sign = [number, number, string, [number, number], boolean, Measure]

/** Знаки сеньо й «ліхтаря» — парами, як їх ставить набірник (див. marks.py: navigation). */
export function navigation(bars: Bar[], problems: string[], notesOut: string[]) {
  const n = bars.length
  let signs: Sign[] = []
  bars.forEach((b, i) => {
    for (const part of b.parts) for (const [kind, x, dl, dr, right] of (part.navs as [string, number, number, number, boolean][] | undefined) ?? []) signs.push([i, x, kind, [dl, dr], right, part])
  })
  signs = sorted(signs, (s) => [s[0], s[1]])
  const seg = signs.filter((s) => s[2] === "segno")
  const cod = signs.filter((s) => s[2] === "coda")
  const has = (name: string) => bars.map((b, i) => (b.parts.some((p) => p[name]) ? i : -1)).filter((i) => i >= 0)
  const before = (s: Sign) => {
    const [dl, dr] = s[3]
    return dl < 1.6 && dl <= dr ? Math.max(0, s[0] - 1) : s[0]
  }
  const after = (s: Sign, edge = 1.6) => {
    const [dl, dr] = s[3]
    return dr < edge && dr < dl ? Math.min(n - 1, s[0] + 1) : s[0]
  }
  const nums = (ss: Sign[]) => ss.map((s) => String(s[0] + 1)).join(", ")
  const toText = has("toCoda")
  let pair = false
  if (cod.length === 2) {
    let a = toText.length ? toText[0] : before(cod[0])
    const c = after(cod[1])
    const volta = (i: number) => bars[i].parts.some((p) => p.ending && (p.ending as number[]).length)
    if (!toText.length && a === cod[0][0] && a > 0 && !cod[0][4] && volta(a) && !volta(a - 1)) a--
    if (a < c) {
      bars[a].last.toCoda = true
      bars[c].first.coda = true
      pair = true
    } else problems.push(`знаки коды в тактах ${nums(cod)} стоят в одном месте: пара «на коду — кода» не читается`)
  } else if (cod.length === 1 && toText.length) {
    const c = after(cod[0])
    const word = has("codaword").filter((i) => i > toText[0])
    if (toText[0] < c) {
      bars[c].first.coda = true
      pair = true
    } else if (word.length) {
      bars[word[0]].first.coda = true
      pair = true
    } else problems.push(`знак коды (такт ${c + 1}) стоит у слов «To Coda», а самой коды не видно`)
  } else if (cod.length) problems.push(`знак коды без пары (такты ${nums(cod)}): пара «на коду — кода» не определена`)
  if (cod.length && !pair) {
    for (const s of cod) {
      if (s[4] && !s[5].codaword) s[5].toCoda = true
      else s[5].coda = true
    }
  }
  let jumps = has("jump")
  const ds = jumps.filter((i) => bars[i].parts.some((p) => ((p.jump as string | undefined) ?? "").startsWith("D.S.")))
  if (seg.length === 2 && !ds.length) {
    const t = after(seg[0], 0.9)
    const j = before(seg[1])
    if (t <= j && !jumps.length) {
      const kind = pair ? "D.S. al Coda" : has("fine").length ? "D.S. al Fine" : "D.S."
      bars[t].first.segno = true
      bars[j].last.jump = kind
      jumps = [j]
      notesOut.push(`такт ${j + 1}: второй знак сеньо значит «вернуться к знаку» (такт ${t + 1}) — записан переходом ${kind}`)
    } else {
      for (const s of seg) s[5].segno = true
      problems.push(`два знака сеньо (такты ${nums(seg)}) не складываются в пару «место возврата — возврат» (или есть ещё переход словами): навигация не определена`)
    }
  } else if (seg.length === 1 && jumps.length) {
    bars[after(seg[0], 0.9)].first.segno = true
    if (!ds.length) notesOut.push(`такт ${seg[0][0] + 1}: знак сеньо есть, а перехода к нему нет — оставлен меткой`)
  } else if (seg.length) {
    for (const s of seg) s[5].segno = true
    problems.push(`знак сеньо без пары (такты ${nums(seg)}): откуда и куда возвращаться — не напечатано или не прочитано`)
  }
  // Перехід, якому нікуди йти.
  const said = (word: string) => bars.some((b) => b.parts.some((part) => [...part.events.values()].some((evs) => evs.some((e) => ((e.txt as string | undefined) ?? "").replace(/^[ .]+|[ .]+$/g, "").toLowerCase() === word))))
  for (const i of has("jump")) {
    const j = bars[i].parts.find((p) => p.jump)!.jump as string
    if (j.startsWith("D.S.") && !has("segno").length) problems.push(`такт ${i + 1}: переход ${j}, а знака сеньо нет — куда возвращаться, не прочитано`)
    if (j.endsWith("al Fine") && !has("fine").length && !said("fine")) problems.push(`такт ${i + 1}: переход ${j}, а слова Fine нет — где кончать, не прочитано`)
    if (j.endsWith("al Coda") && !(has("coda").length && has("toCoda").length)) problems.push(`такт ${i + 1}: переход ${j}, а знаков коды нет`)
  }
  if (pair) {
    if (!jumps.length) problems.push("есть переход на коду, но нет возврата (второго знака сеньо, D.S., D.C.): кода не сыграется как задумано")
    for (const i of jumps) {
      for (const p of bars[i].parts) {
        if (p.jump === "D.S." || p.jump === "D.C.") {
          p.jump = (p.jump as string) + " al Coda"
          notesOut.push(`такт ${i + 1}: ${(p.jump as string).slice(0, 4)} при знаках коды — записано как ${p.jump}`)
        }
      }
    }
  }
}
