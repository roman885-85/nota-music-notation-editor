/**
 * Слова під нотами, буквені акорди над системами — перенос tools/scan/lyrics.py (place, resolve, find_fractions,
 * not_lyrics, chord_*).
 */
import { fmt, pyRound, pyRoundTo } from "./geom"
import type { Staff } from "./layout"
import { Chord, Rest, settings } from "./music"
import type { G } from "./page"
import { allOf, anyOf, capitalize, isDigit, maxKey, minKey, pyRe, sorted, strip } from "./py"
import type { System, Measure } from "./score"
import { assign, tieMidRescue, bareNotes, cyrItalic, dev, glyphChar, isDash, setInSyllables, syllables, sylHasGlyphs, type Got, type Syl } from "./lyrics-syll"
import { lyrOf, resolveStreams, type Info, type Rec } from "./lyrics-streams"
import { fixScript, Line, scriptOf, textLines, Token } from "./text"

export const CHORD_RE = /^[A-H](#|b|is|es|s)?(m|maj|Maj|min|dim|aug|sus|add|M)?[0-9+\-()#b]*((sus|add|maj|Maj|dim)[0-9]*)?(\/[0-9]+)?(\/[A-H](#|b|is|es|s)?)?$/

/** Буквений акорд зі знаків слова. Цифри одна над одною («F» із сімкою над шісткою) пишуться через риску: «F7/6». */
export function chordText(tok: Token): string {
  let out = ""
  let prev: G | null = null
  for (const g of tok.glyphs) {
    if (!(g.lab && (g.lab.startsWith("t:") || (g.lab === "r:h" && g.w < 4.5)))) continue
    if (g.lab === "t:\u2019" || g.lab === "t:\u2018") continue // кома з «1,2» вольти прямо над акордом
    const ch = g.lab.startsWith("t:") ? g.lab.slice(2) : "-"
    if (prev !== null && isDigit(ch) && isDigit(prev.lab!.slice(2)) && g.x0 - prev.x1 < 0.3 && Math.abs(g.cy - prev.cy) > 0.5 * Math.min(g.h, prev.h)) {
      out = g.cy < prev.cy ? out.slice(0, -1) + ch + "/" + out.slice(-1) : out + "/" + ch
    } else out += ch
    prev = g
  }
  return out
}

/** Шрифти безсумнівних буквених акордів у цих рядках (шрифт літери відомий лише в шрифтовому наборі). */
export function chordFonts(lines: Line[]): Set<string> {
  const out = new Set<string>()
  for (const ln of lines) {
    for (const tok of ln.tokens) {
      const t = chordText(tok)
      if (CHORD_RE.test(t) && (t.length > 1 || "DFG".includes(t) && t.length === 1)) for (const g of tok.glyphs) if (g.extra && g.extra.font) out.add(g.extra.font as string)
    }
  }
  return out
}

/** Акорд і напис іншого шрифту, набрані впритул («Припев» курсивом і «Gm» поруч) — ріжуться на межі шрифтів. */
export function splitGlued(lines: Line[], fams: Set<string>) {
  if (!fams.size) return
  for (const ln of lines) {
    const fresh: Token[] = []
    for (const tok of ln.tokens) {
      const fs = tok.glyphs.map((g) => ((g.extra ?? {}).font as string | undefined) ?? null)
      const parts: G[][] = [[tok.glyphs[0]]]
      for (let i = 1; i < fs.length; i++) {
        if (fs[i] && fs[i - 1] && fs[i] !== fs[i - 1] && fams.has(fs[i]!) !== fams.has(fs[i - 1]!)) parts.push([])
        parts[parts.length - 1].push(tok.glyphs[i])
      }
      if (parts.length === 1) fresh.push(tok)
      else for (const p of parts) fresh.push(new Token(p))
    }
    ln.tokens = fresh
  }
}

export function chordLine(ln: Line): boolean {
  const toks = ln.tokens.map(chordText)
  return toks.length > 0 && toks.every((t) => CHORD_RE.test(t))
}

export const DYN_WORDS = ["p", "pp", "ppp", "mp", "mf", "f", "ff", "fff", "sf", "sfz", "fp", "sp", "spp", "sfp"]
const REMARK_RE = /^(p|pp|mp|mf|f|ff)?\s*(poco |molto |più |piu |meno |sempre |subito |a |al )*(rit|riten|ritard|rall|accel|cresc|dim|decresc|a tempo|tempo|rubato|espress|marc|legato|ten|div|unis|solo|soli|tutti|dolce|morendo|fine|coda|d\.? ?c|d\.? ?s)[a-z. ]*$/i
export const SECTION_RE = /^(припев|приспів|запев|заспів|куплет|кода|вступление|вступ|проигрыш|програш|финал|окончание|закінчення|хор|соло|все|вместе|разом|дуэт|трио|речитатив)\s?[:.]?$/iu
export const END_RE = /^(в конце|в кінці|для окончания|на окончание|в последний раз|последний раз|останній раз)\s?:$/u
const SECTION_NAMES = ["припев", "приспів", "запев", "заспів", "куплет", "вступление", "проигрыш", "програш", "окончание", "закінчення", "речитатив"]
const SECTION_WORDS = /^(хор|соло|все|вместе|разом|дуэт|трио)$/iu
const WORD_CHAR = pyRe("\\w")

/** Рядок у зоні слів, який словами не є: динаміка літерами, ремарка латиницею. */
const PROSE_RE = /(куплет\p{L}*|припев\p{L}*|(?<![\p{L}\d_])кода(?![\p{L}\d_])|исполня\p{L}*|поётся|поется|проигрыва\p{L}*|декламир\p{L}*|(?<![\p{L}\d_])мелодия(?![\p{L}\d_])|только после|повторя\p{L}*)/iu

/**
 * Рядок у зоні слів — пояснення виконавцю прозою («Після третього куплета приспів співається 2 рази…», «* Мелодія може виконуватись на скрипці»): чотири
 * слова й більше без знаків переносу складів, із робочими словами вказівок чи з зірочкою виноски. Перенос remark_prose з tools/scan/lyrics.py.
 */
function remarkProse(ln: Line): boolean {
  const t = strip(ln.text())
  if (t.split(/\s+/).filter(Boolean).length < 4 || ln.glyphs.some((g) => g.lab === "t:_" || isDash(g))) return false
  return t.startsWith("*") || PROSE_RE.test(t)
}

export function notLyrics(ln: Line, inRow = false): boolean {
  const words = ln.tokens.map((t) => t.text()).filter((t) => WORD_CHAR.test(t))
  if (!words.length) return true
  const j0 = words.join(" ")
  const joined = scriptOf(j0) !== "cyr" ? fixScript(j0, "lat") : j0
  if (words.length === 1 && DYN_WORDS.includes(strip(words[0], ".,:;"))) return true
  if (words.length === 1 && /^[a-z]{1,3}[.,:;]?$/.test(words[0])) return true
  const sec = j0.trim()
  let holed = false
  if (sec.endsWith(":") && words.length <= 2) {
    const w = cyrItalic(sec.replace(/[\s:.]/g, "")).toLowerCase()
    holed = [...w].length >= 5 && SECTION_NAMES.some((n) => [...n].length === [...w].length + 1 && [...n].some((_, q) => n.slice(0, q) + n.slice(q + 1) === w))
  }
  if (SECTION_RE.test(sec) || SECTION_RE.test(cyrItalic(sec)) || holed) {
    if (inRow && SECTION_WORDS.test(sec)) return false
    return true
  }
  return REMARK_RE.test(joined.trim())
}

/** Акорд дробом: літери над рискою й під нею. Повертає [[x0, y, текст]]; знаки позначаються. */
export function findFractions(gs: G[], staves: Staff[]): [number, number, string][] {
  const out: [number, number, string][] = []
  const letters = gs.filter((g) => g.lab && g.lab.startsWith("t:") && !g.used && g.h >= 2.0)
  type Bar = { parts: G[]; x0: number; x1: number; y0: number; y1: number; cy: number; cx: number }
  const bars: Bar[] = []
  for (const g of sorted(gs.filter((g) => g.lab === "r:h" && !g.used && 3.0 <= g.w && g.w <= 32 && g.h <= 0.8), (g) => [pyRoundTo(g.cy, 1), g.x0])) {
    const b = bars.find((b) => Math.abs(b.cy - g.cy) < 0.5 && Math.min(b.x1, g.x1) - Math.max(b.x0, g.x0) > 0.5 * Math.min(b.x1 - b.x0, g.w))
    if (b) {
      b.parts.push(g)
      b.x0 = Math.min(b.x0, g.x0)
      b.x1 = Math.max(b.x1, g.x1)
      b.y0 = Math.min(b.y0, g.y0)
      b.y1 = Math.max(b.y1, g.y1)
    } else bars.push({ parts: [g], x0: g.x0, x1: g.x1, y0: g.y0, y1: g.y1, cy: g.cy, cx: 0 })
  }
  for (const bar of bars) {
    bar.cx = (bar.x0 + bar.x1) / 2
    if (staves.some((st) => st.top - 0.5 * st.sp <= bar.cy && bar.cy <= st.bot + 0.5 * st.sp && st.x0 <= bar.cx && bar.cx <= st.x1)) continue
    const up = sorted(letters.filter((g) => bar.x0 - 1.2 <= g.cx && g.cx <= bar.x1 + 1.2 && -0.3 <= bar.y0 - g.y1 && bar.y0 - g.y1 <= 2.8 && g.h < 9), (g) => g.x0)
    const dn = sorted(letters.filter((g) => bar.x0 - 1.2 <= g.cx && g.cx <= bar.x1 + 1.2 && -0.3 <= g.y0 - bar.y1 && g.y0 - bar.y1 <= 2.8 && g.h < 9), (g) => g.x0)
    if (!up.length || !dn.length) continue
    // надрядкові цифри чисельника (септакорд «A7») стоять вище рядка літер — добираємо по ширині риски
    let sup = letters.filter((g) => !up.includes(g) && bar.x0 - 1.2 <= g.cx && g.cx <= bar.x1 + 3.5 && 0 < bar.y0 - g.y1 && bar.y0 - g.y1 <= 7.5 && g.h < 6)
    const minus = gs.filter((g) => g.lab === "r:h" && !g.used && !bar.parts.includes(g) && g.w < 4.5 && bar.x0 - 1.2 <= g.cx && g.cx <= bar.x1 + 3.5 && 0 < bar.y0 - g.cy && bar.y0 - g.cy <= 7.5)
    const top = sorted(up.concat(sup, minus), (g) => g.x0).map((g) => (g.lab!.startsWith("t:") ? g.lab!.slice(2) : "-")).join("")
    const bot = dn.map((g) => g.lab!.slice(2)).join("")
    sup = sup.concat(minus)
    const t = top + "/" + bot
    if (!CHORD_RE.test(t)) continue
    const upSup = up.concat(sup)
    const box = [Math.min(...up.concat(dn).map((g) => g.x0)) - 0.8, Math.min(...upSup.map((g) => g.y0)) - 0.5, Math.max(Math.max(...upSup.concat(dn).map((g) => g.x1)), bar.x1) + 3.0, Math.max(...dn.map((g) => g.y1)) + 0.5]
    if (gs.some((g) => g.lab === null && !g.used && box[0] <= g.cx && g.cx <= box[2] && box[1] <= g.cy && g.cy <= box[3])) continue
    for (const g of up.concat(sup, dn, bar.parts)) g.used = "chord"
    out.push([Math.min(...up.map((g) => g.x0)), bar.cy, t])
  }
  return out
}

/** По одній ноті на вертикаль: нота першого голосу, якщо на ній ще немає слів; інакше — другого. */
export function columns(evs: Chord[], sp: number): Chord[] {
  const cols: Chord[][] = []
  for (const e of sorted(evs, (e) => e.x)) {
    if (cols.length && e.x - cols[cols.length - 1][0].x <= 0.45 * sp) cols[cols.length - 1].push(e)
    else cols.push([e])
  }
  const out: Chord[] = []
  for (const col of cols) {
    const c1 = col.filter((e) => e.voice === null || e.voice === 0)
    const c2 = col.filter((e) => e.voice === 1)
    if (c1.length && !c1[0].lyr_up) out.push(c1[0])
    else if (c2.length) out.push(c2[0])
  }
  return out
}

const ITALIC: Record<string, string> = { p: "р", u: "и", n: "п", e: "е", a: "а", c: "с", o: "о", x: "х", y: "у", k: "к", m: "т" }
const italicCyr = (s: string) => [...s].map((c) => ITALIC[c] ?? c).join("")

type Pending = [number, System, number, Staff, Line, Syl[], number | null, Got[]]

const chordsOf = (m: Measure, si: number) => (m.events.get(si) ?? []).filter((e): e is Chord => e instanceof Chord)

/** Слова, буквені акорди → на події. Повертає відомості про рядки (для звіту). */
export function placeLyrics(systems: System[], pages: G[][], problems: string[], notesOut: string[]): Info {
  const info: Info = { lyric_lines: 0, syll: 0, syll_free: 0, unknown_lyric: 0, chords: 0, chords_bad: 0, other_lines: [] }
  const pending: Pending[] = []
  const offsets = new Map<string, number[]>()
  const zoneAcc = new Map<string, [number, number][]>()
  const recs: Rec[] = []
  const sysIds = new Map<System, number>()
  systems.forEach((s, i) => sysIds.set(s, i))
  const other = (pno: number, ln: Line) => info.other_lines.push([pno, pyRound(ln.base), ln.text().slice(0, 50)])
  pages.forEach((gs, pno) => {
    const ss = systems.filter((s) => s.page === pno)
    if (!ss.length) return
    const staves = ss.flatMap((s) => s.staves)
    // дрібні дієз і бемоль (нотні знаки в 0,7 кегля поза станом) — частина буквеного акорду: «#» і «b»
    for (const g of gs) {
      if ((g.lab === "m:sharp" || g.lab === "m:flat") && !g.used && g.size < 0.85 && !staves.some((st) => st.top - 0.5 * st.sp <= g.cy && g.cy <= st.bot + 0.5 * st.sp && st.x0 <= g.cx && g.cx <= st.x1)) {
        g.extra = { was: g.lab }
        g.lab = g.lab === "m:sharp" ? "t:#" : "t:b"
      }
    }
    const fractions = findFractions(gs, staves)
    let lines = textLines(gs, staves)
    // Не склади, хоч стоять у рядку слів: «Припев:» на початку рядка, «В.», «Т.» під ключем.
    const fixed: Line[] = []
    for (const ln of lines) {
      const drop: Token[] = []
      ln.tokens.forEach((tok, ti) => {
        const raw = tok.text().trim()
        const cyr = italicCyr(raw)
        const above = staves.filter((st) => st.bot < ln.base && st.x0 - 2 * st.sp <= tok.x0 && tok.x0 <= st.x1)
        if (!above.length) return
        const st = maxKey(above, (s) => s.bot)
        const sysm = ss.find((s) => s.staves.includes(st))!
        if (ln.base - st.bot > 16 * st.sp || !sysm.measures.length) return
        const nxt = ti + 1 < ln.tokens.length ? ln.tokens[ti + 1] : null
        const under = staves.filter((s) => s.top > ln.base && s.x0 - 2 * s.sp <= tok.x0 && tok.x0 <= s.x1)
        const inRow = ln.tokens.length >= 2 && ln.glyphs.some((g) => g.lab === "t:_" || isDash(g)) && (!under.length || ln.base - st.bot < Math.min(...under.map((s) => s.top)) - ln.base)
        // «В конце: Не-льзя!» — помітка перед складами, які співають лише в самому кінці: напис такту.
        const pair = nxt !== null ? cyr + " " + italicCyr(nxt.text().trim()) : ""
        if (inRow && nxt !== null && nxt.text().trim().slice(-1) === ":" && END_RE.test(pair.toLowerCase())) {
          const after = ti + 2 < ln.tokens.length ? ln.tokens[ti + 2] : null
          const x = after !== null ? after.x0 : nxt.x1
          const meas = sysm.measures.find((m) => m.x0 - 1 <= x && x <= m.x1 + 1) ?? sysm.measures[sysm.measures.length - 1]
          if (!meas.text) meas.text = capitalize(strip(pair, " :."))
          for (const g of tok.glyphs.concat(nxt.glyphs)) g.used = "text"
          drop.push(tok, nxt)
          notesOut.push(`стр. ${pno + 1}: «${pair}» перед слогами — пометка, а не слова: записана надписью такта (слова за ней поют только в конце; в записи они стоят в каждом куплете)`)
          return
        }
        if (raw.slice(-1) === ":" && SECTION_RE.test(cyr)) {
          if (inRow) {
            const x = nxt !== null ? nxt.x0 : tok.x1
            const meas = sysm.measures.find((m) => m.x0 - 1 <= x && x <= m.x1 + 1) ?? sysm.measures[0]
            if (!meas.text) {
              meas.text = capitalize(strip(cyr, " :."))
              meas.text_x = x
            }
            for (const g of tok.glyphs) g.used = "text"
          }
          drop.push(tok)
        } else if (ti === 0 && /^[ВBБТTАAСS]\.$/.test(raw) && (nxt === null || nxt.x0 - tok.x1 > 0.8 * ln.xh)) {
          const xs = [...sysm.measures[0].events.values()].flat().filter((e) => e instanceof Chord).map((e) => e.x)
          if (tok.x1 < Math.min(...(xs.length ? xs : [sysm.measures[0].x0])) - 2.0 * st.sp) drop.push(tok)
        }
      })
      if (!drop.length) {
        fixed.push(ln)
        continue
      }
      const rest = ln.glyphs.filter((g) => !drop.some((t) => t.glyphs.includes(g)))
      if (rest.length) {
        const nw = new Line(ln.base, rest)
        nw.split()
        fixed.push(nw)
      }
    }
    lines = sorted(fixed, (l) => [l.base, l.x0])
    const taken = new Set<Line>()
    // колонтитул — рядок на висоті номера сторінки і все, що нижче останньої системи далі звичайного місця слів
    const pageBot = Math.max(...staves.map((st) => st.bot))
    const footBases: number[] = []
    for (const ln of lines) {
      const t = ln.glyphs.map(glyphChar).join("")
      if (ln.base > pageBot + 2 * staves[0].sp && /^\d{1,3}$/.test(t)) footBases.push(ln.base)
      else if (ln.base > pageBot + 2 * staves[0].sp && ln.tokens.length >= 2) {
        for (const [num, rest] of [[ln.tokens[ln.tokens.length - 1], ln.tokens[ln.tokens.length - 2]], [ln.tokens[0], ln.tokens[1]]] as [Token, Token][]) {
          const gap = num === ln.tokens[ln.tokens.length - 1] ? num.x0 - rest.x1 : rest.x0 - num.x1
          if (/^\d{1,3}$/.test(num.text()) && gap > 2.0 * ln.xh && !ln.glyphs.some((g) => g.lab === "t:_")) {
            footBases.push(ln.base)
            break
          }
        }
      }
    }
    // Куплети, надруковані текстом одразу під останньою системою.
    const prose = (ln: Line): boolean => {
      const toks = ln.tokens
      const tx = toks.map((t) => t.text())
      if (toks.length < 3 || ln.glyphs.some((g) => g.lab === "t:_" || (g.lab === "r:h" && isDash(g)))) return false
      const marks = tx.filter((t) => /^[_\-‐–—]|[_\-‐–—]$/.test(t))
      if (marks.length > 1 || marks.some((t) => !/^[\-–—]$/.test(t))) return false
      const gaps = toks.slice(1).map((b, i) => b.x0 - toks[i].x1).sort((a, b) => a - b)
      return gaps[Math.floor(gaps.length / 2)] < 0.9 * ln.xh
    }
    const belowProse = lines.filter((ln) => ln.base > pageBot + 2 * staves[0].sp && prose(ln))
    const proseIds = new Set(belowProse.filter((ln) => belowProse.some((o) => o !== ln && (Math.abs(o.base - ln.base) < 1.5 || (1.4 * ln.xh < Math.abs(o.base - ln.base) && Math.abs(o.base - ln.base) < 4.2 * ln.xh)))))
    const isFooter = (ln: Line, st: Staff, accepted: [Line, number][]): boolean => {
      if (footBases.some((b) => Math.abs(ln.base - b) < 1.2) || proseIds.has(ln)) return true
      if (st.bot < pageBot - 1) return false
      if (ln.glyphs.some((g) => g.lab === "t:_" || isDash(g))) return false
      return ln.base > pageBot + 9.5 * st.sp && !accepted.some((a) => 0 < ln.base - a[0].base && ln.base - a[0].base < 4.6 * st.sp)
    }
    ss.forEach((sysm, k) => {
      const sp = sysm.staves[0].sp
      const nxt = k + 1 < ss.length ? ss[k + 1] : null
      // ── слова над станом
      sysm.staves.forEach((st, si) => {
        const upLo = si > 0 ? sysm.staves[si - 1].bot + 1.8 * sp : st.top - 16 * sp
        let zoneUp = lines.filter((ln) => upLo < ln.base && ln.base < st.top - 0.8 * sp && !taken.has(ln) && ln.x1 > st.x0 && ln.x0 < st.x1 && !chordLine(ln))
        if (si === 0 && k > 0) {
          const prevSys = ss[k - 1]
          const belowPrev: number[] = []
          for (const [key, acc] of zoneAcc) if (key.startsWith(`${sysIds.get(prevSys)}|`)) for (const [b] of acc) belowPrev.push(b)
          zoneUp = zoneUp.filter((ln) => !belowPrev.some((b) => Math.abs(ln.base - b) < 0.6))
        }
        const v1 = sorted(sysm.measures.flatMap((m) => chordsOf(m, si).filter((e) => e.size > 0.9 && (e.voice === null || e.voice === 0))), (e) => e.x)
        if (si === 0 && zoneUp.length && v1.length) {
          const accUp: [Line, number][] = []
          const fits: [Line, Syl[], number | null, Got[], boolean][] = []
          const whole = new Map<Line, Line>()
          for (let ln of sorted(zoneUp, (l) => l.base)) {
            // ремарка латиницею на одній висоті зі словом — не слова: рядок береться без неї
            const lat = ln.tokens.filter((t) => /[A-Za-z]/.test(t.text()) && !/[А-Яа-яЁёІіЇїЄє]/.test(t.text()))
            if (lat.length && lat.length < ln.tokens.length) {
              const src = ln
              ln = new Line(src.base, src.tokens.filter((t) => !lat.includes(t)).flatMap((t) => t.glyphs))
              ln.split()
              whole.set(ln, src)
            }
            const [sy, num] = syllables(ln)
            if (!sy.length) continue
            if (sy.some((x) => /[A-Za-z0-9]/.test(x.text))) continue // «Исаия 4: 2-6» під заголовком — не слова
            if (SECTION_RE.test(ln.text().trim())) continue
            const [got, free] = assign(sy, v1, sp)
            const dv = got.map(([n, , , g]) => dev(n, g)).sort((a, b) => a - b)
            if (free.length || got.reduce((s, x) => s + x[3].length, 0) < sy.length || !dv.length || dv[Math.floor(dv.length / 2)] > 0.6 * sp) continue
            fits.push([ln, sy, num, got, !!sy[0].cont || sy.some((x) => x.hyph)])
          }
          const hy = fits.filter((f) => f[4] && st.top - f[0].base <= 10 * sp)
          const stacked = (f: (typeof fits)[number], acc: (typeof fits)[number][]): boolean => {
            const bs = [...new Set(acc.map((a) => pyRoundTo(a[0].base, 1)))].sort((a, b) => a - b)
            const steps = bs.slice(1).map((b, i) => b - bs[i]).filter((d) => d >= 1.6 * sp)
            const stp = steps.length ? Math.min(...steps) : 0
            for (const h of acc) {
              if (Math.min(h[0].x1, f[0].x1) - Math.max(h[0].x0, f[0].x0) < -1.0 * sp) continue
              const d = Math.abs(h[0].base - f[0].base)
              if ((stp && 0.85 * stp <= d && d <= 1.15 * stp) || (!stp && 1.9 * sp <= d && d <= 3.2 * sp)) return true
            }
            return false
          }
          // Кінець фрази, почату над станом у минулій системі.
          const ki = systems.indexOf(sysm)
          if (ki > 0 && recs.some((r) => r.kind === "above" && r.sys === systems[ki - 1] && r.si === 0)) {
            for (const f of fits) if (!hy.includes(f) && f[1].length <= 3 && st.top - f[0].base <= 10 * sp && v1.slice(0, 2).includes(f[3][0][0])) hy.push(f)
          }
          let grew = hy.length > 0
          while (grew) {
            grew = false
            for (const f of fits) {
              if (!hy.includes(f) && stacked(f, hy)) {
                hy.push(f)
                grew = true
              }
            }
          }
          for (const [ln, sy, num, got] of sorted(hy, (f) => [f[0].base, f[0].x0])) {
            const same = accUp.filter((a) => Math.abs(a[0].base - ln.base) < 0.6)
            const vi = num ? num - 1 : same.length ? same[0][1] : accUp.length ? Math.max(...accUp.map((a) => a[1])) + 1 : 0
            accUp.push([ln, vi])
            taken.add(ln)
            taken.add(whole.get(ln) ?? ln)
            info.lyric_lines = (info.lyric_lines as number) + 1
            recs.push({ kind: "above", sys: sysm, si, ln, vi, got, sy, pno, extra: [] })
            for (const [note, txt, hyph, grp] of got) {
              lyrOf(note).set(vi, txt + (hyph ? "-" : ""))
              note.lyr_up = true
              for (const sgl of grp) for (const g of sgl.glyphs) g.used = "lyric"
            }
            info.syll = (info.syll as number) + sy.length
          }
        }
      })
      // ── слова під станами
      sysm.staves.forEach((st, si) => {
        const lo = st.bot + 1.8 * sp
        let hi: number
        if (si + 1 < sysm.staves.length) hi = sysm.staves[si + 1].top - 1.0 * sp
        else if (nxt !== null) hi = nxt.top - 2.0 * sp
        else hi = st.bot + 16 * sp
        let zone = lines.filter((ln) => lo < ln.base && ln.base < hi && !taken.has(ln) && ln.x1 > st.x0 && ln.x0 < st.x1)
        if (si + 1 >= sysm.staves.length && nxt !== null) {
          // Рядок біля самого верху наступної системи — текст НАД наступною системою, а не слова під цим станом.
          const hyph = (l: Line) => l.glyphs.some((g) => g.lab === "t:_" || isDash(g))
          const ownNotes = sorted(sysm.measures.flatMap((m) => chordsOf(m, si).filter((e) => e.size > 0.9)), (e) => e.x)
          const nxtNotes = sorted(nxt.measures.flatMap((m) => chordsOf(m, 0).filter((e) => e.size > 0.9 && (e.voice === null || e.voice === 0))), (e) => e.x)
          const fit = (sy: Syl[], ns: Chord[]): number | null => {
            if (!ns.length) return null
            const [got, free] = assign(sy, ns, sp)
            const dv = got.map(([n, , , g]) => dev(n, g)).sort((a, b) => a - b)
            return free.length || got.reduce((s, x) => s + x[3].length, 0) < sy.length || !dv.length ? null : dv[Math.floor(dv.length / 2)]
          }
          const overNext = (ln: Line): boolean => {
            const dUp = nxt.top - ln.base
            const dDown = ln.base - st.bot
            if (!(dUp <= 6 * sp && dDown >= 1.2 * dUp && hyph(ln))) return false
            for (const o of zone) {
              if (o === ln || !(0.6 * sp < ln.base - o.base && ln.base - o.base < 4.6 * sp) || Math.min(o.x1, ln.x1) - Math.max(o.x0, ln.x0) <= 0) continue
              if (SECTION_RE.test(o.text().trim()) || chordLine(o)) continue
              return false
            }
            if (dDown >= 3 * dUp) return true
            if (lines.some((o) => o !== ln && chordLine(o) && st.bot + 1.8 * sp < o.base && o.base < ln.base - 0.5 * sp && nxt.top - o.base <= 9 * sp)) return true
            const [sy] = syllables(ln)
            if (!sy.length) return false
            const fa = fit(sy, ownNotes)
            const fb = fit(sy, nxtNotes)
            return fb !== null && fb <= 0.6 * sp && (fa === null || fb < fa - 0.15 * sp)
          }
          zone = zone.filter((ln) => !overNext(ln))
        }
        if (si + 1 >= sysm.staves.length && nxt === null) {
          // Остання система сторінки: нижче беруться лише рядки, набрані складами.
          zone = zone.concat(lines.filter((ln) => hi <= ln.base && ln.base < st.bot + 34 * sp && !taken.has(ln) && ln.x1 > st.x0 && ln.x0 < st.x1 && setInSyllables(ln)))
        }
        if (!zone.length) return
        let notes: Chord[] = []
        let notesB: Chord[] = []
        const upSpans = recs.filter((r) => r.kind === "above" && r.sys === sysm && r.si === si).map((r) => [r.ln.x0 - 1.0 * sp, r.ln.x1 + 1.0 * sp] as [number, number])
        for (const m of sysm.measures) {
          const evs = chordsOf(m, si).filter((e) => e.size > 0.9)
          const first = evs.filter((e) => e.voice === null || e.voice === 0)
          const second = evs.filter((e) => e.voice === 1)
          const inUp = (e: Chord) => upSpans.some(([a, b]) => a <= e.x && e.x <= b)
          notes = notes.concat(first.length ? first.filter((e) => !e.lyr_up && !inUp(e)).concat(second.filter((e) => inUp(e))) : evs)
          notesB = notesB.concat(second.length ? second : first)
        }
        let allc = columns(sysm.measures.flatMap((m) => chordsOf(m, si).filter((e) => e.size > 0.9)), sp)
        if (si + 1 < sysm.staves.length) {
          // слова між станами співає верхній стан; де він мовчить — перший голос нижнього
          for (const m of sysm.measures) {
            const up = chordsOf(m, si).filter((e) => e.size > 0.9)
            if (up.length) continue
            const low = chordsOf(m, si + 1).filter((e) => e.size > 0.9)
            const lv = low.filter((e) => e.voice === null || e.voice === 0)
            const use = lv.length ? lv : low
            notes = notes.concat(use)
            notesB = notesB.concat(use)
            allc = allc.concat(use)
          }
        }
        notes = sorted(notes, (e) => e.x)
        notesB = sorted(notesB, (e) => e.x)
        allc = sorted(allc, (e) => e.x)
        const notesA = notes
        const accepted: [Line, number][] = []
        const lowAcc: [Line, number][] = []
        // шматки одного рядка йдуть підряд, довгий першим
        const order: Line[][] = []
        for (const ln of sorted(zone, (l) => l.base)) {
          if (order.length && Math.abs(order[order.length - 1][0].base - ln.base) < 0.6) order[order.length - 1].push(ln)
          else order.push([ln])
        }
        const zs = order.flatMap((grp) => sorted(grp, (l) => -l.glyphs.length))
        for (const ln of zs) {
          if (chordLine(ln) || isFooter(ln, st, accepted)) {
            other(pno, ln)
            continue
          }
          const [sy, num] = syllables(ln)
          if (!sy.length) continue
          if (/^[\d\s.,–-]+$/.test(sy.map((x) => x.text).join(" "))) {
            other(pno, ln)
            continue
          }
          if (remarkProse(ln)) {
            // Виноска з зірочкою («* Мелодія може виконуватись на скрипці») у запис не йде: знаки позначено, зауваження — в замітки. Інші пояснення
            // прозою лишаються вільними для marks.place: з них читаються написи такту й акорди («після 3 к.», «Fm у 2 куплеті»).
            if (strip(ln.text()).startsWith("*")) {
              for (const g of ln.glyphs) g.used = "footnote"
              notesOut.push(`стр. ${pno + 1}: сноска «${[...strip(ln.text())].slice(0, 90).join("")}» — не слова, в запись не идёт`)
            }
            other(pno, ln)
            continue
          }
          if (notLyrics(ln, zone.some((o) => o !== ln && Math.abs(o.base - ln.base) < 0.6))) {
            other(pno, ln)
            continue
          }
          notes = notesA
          let [got, free] = assign(sy, notes, sp)
          let toV2 = false
          for (const alt of [notesB, allc]) {
            if (!free.length) break
            if (sameList(alt, notes)) continue
            const [got2, free2] = assign(sy, alt, sp)
            if (free2.length < free.length) {
              got = got2
              free = free2
              notes = alt
            }
          }
          // Рядок ліг на перший голос цілком, але повз його ноти: дві й більше нот між складами без складу.
          if (!free.length && notes === notesA && got.length >= 3 && bareNotes(got, notes) >= 2) {
            const [got2, free2] = assign(sy, notesB, sp)
            if (!free2.length && got2.length === got.length && bareNotes(got2, notesB) === 0 && got2.reduce((s, [n, , , g]) => s + dev(n, g), 0) <= got.reduce((s, [n, , , g]) => s + dev(n, g), 0) + 0.25 * sp * got.length) {
              got = got2
              free = free2
              notes = notesB
              toV2 = true
              notesOut.push(`стр. ${pno + 1}: строка слов «${sy[0].text}…» ложится на ноты второго голоса слог в ноту, а на первом пропускает ноты — отдана второму`)
            }
          }
          const cueHere = sysm.measures.flatMap((m) => chordsOf(m, si).filter((e) => e.size <= 0.9))
          const hard = free.filter((x) => !cueHere.some((c) => Math.abs(c.x - x.cx) <= 1.5 * sp))
          // Рядок між станами, притиснутий до нижнього: слова його верхнього голосу.
          let preferLow = false
          if (si + 1 < sysm.staves.length) {
            const gapLo = sysm.staves[si + 1].top - ln.base
            const gapUp = ln.base - st.bot
            const bs = [...new Set(accepted.map((a) => pyRoundTo(a[0].base, 1)))].sort((a, b) => a - b)
            const steps = bs.slice(1).map((y, i) => y - bs[i]).filter((d) => d >= 1.9 * sp)
            const stepRef = steps.length ? Math.min(...steps) : 2.6 * sp
            const numbered = num !== null || (sy.length > 0 && !!sy[0].verses && sy[0].verses.length > 0)
            if (0 < gapLo && gapLo <= 5.5 * sp && !numbered) {
              if (bs.length && ln.base - bs[bs.length - 1] > 1.3 * stepRef) preferLow = true
              else if (!bs.length && gapUp > 2.0 * gapLo) preferLow = true
            }
          }
          let sparse = false
          if (si + 1 < sysm.staves.length && !free.length && sy.length >= 5 && num === null && !(sy.length && sy[0].verses && sy[0].verses.length)) {
            const wide = (o: Line) => Math.min(o.x1, ln.x1) - Math.max(o.x0, ln.x0) > 0.3 * Math.min(o.x1 - o.x0, ln.x1 - ln.x0)
            const lowest = !zone.some((o) => o !== ln && o.base > ln.base + 0.6 && wide(o))
            const above = accepted.some((a) => a[0].base < ln.base - 0.6 && wide(a[0]))
            const st2 = sysm.staves[si + 1]
            const lo2 = st2.bot + 1.8 * sp
            const hi2 = si + 2 < sysm.staves.length ? sysm.staves[si + 2].top - 1.0 * sp : nxt !== null ? nxt.top - 2.0 * sp : st2.bot + 16 * sp
            const own2 = lines.some((o) => lo2 < o.base && o.base < hi2 && wide(o) && /[а-яёіїєА-ЯЁІЇЄ]{2}/.test(o.text()))
            sparse = lowest && above && own2 && bareNotes(got, notes) >= 2
          }
          if ((hard.length || preferLow || sparse) && si + 1 < sysm.staves.length) {
            const low = sorted(sysm.measures.flatMap((m) => chordsOf(m, si + 1).filter((e) => e.size > 0.9 && (e.voice === null || e.voice === 0))), (e) => e.x)
            const [got3, free3] = assign(sy, low, sp)
            if (!free3.length && (hard.length || preferLow || bareNotes(got3, low) === 0)) {
              const dv = got3.map(([n, , , g]) => dev(n, g)).sort((a, b) => a - b)
              if (dv[Math.floor(dv.length / 2)] <= 0.7 * sp) {
                taken.add(ln)
                info.lyric_lines = (info.lyric_lines as number) + 1
                info.syll = (info.syll as number) + sy.length
                const colL = lowAcc.filter((a) => Math.min(a[0].x1, ln.x1) - Math.max(a[0].x0, ln.x0) > 0.3 * Math.min(a[0].x1 - a[0].x0, ln.x1 - ln.x0))
                const sameL = colL.filter((a) => Math.abs(a[0].base - ln.base) < 0.6)
                const v3 = num ? num - 1 : sameL.length ? sameL[0][1] : colL.length ? Math.max(...colL.map((a) => a[1])) + 1 : 0
                lowAcc.push([ln, v3])
                recs.push({ kind: "low", sys: sysm, si: si + 1, ln, vi: v3, got: got3, sy, pno, extra: [] })
                for (const [note, txt, hyph, grp] of got3) {
                  lyrOf(note).set(v3, txt + (hyph ? "-" : ""))
                  note.lyr_up = true
                  for (const sgl of grp) for (const g of sgl.glyphs) g.used = "lyric"
                }
                continue
              }
            }
          }
          ;[got, free] = tieMidRescue(got, free, notes) // після рішень «слова нижнього стану»: склад над серединою ліги не міняє стан рядка
          // рядок слів: склади стоять по центру нот; рядки одного стовпця йдуть рівним кроком (куплети)
          const dv = got.map(([n, , , g]) => dev(n, g)).sort((a, b) => a - b)
          const covered = got.reduce((s, x) => s + x[3].length, 0)
          let good = covered >= Math.max(1, 0.6 * sy.length) && dv.length > 0 && dv[Math.floor(dv.length / 2)] <= 0.7 * sp
          if (good && sy.length <= 3 && !(sy[0].cont || sy.some((x) => x.hyph)) && (free.length || /[A-Z0-9]|[А-ЯЁ]\./.test(sy.map((x) => x.text).join(" ")))) good = false
          const col = accepted.filter((a) => Math.min(a[0].x1, ln.x1) - Math.max(a[0].x0, ln.x0) > 0.3 * Math.min(a[0].x1 - a[0].x0, ln.x1 - ln.x0))
          const sibling = accepted.filter((a) => Math.abs(a[0].base - ln.base) < 0.6)
          if (sibling.length && !free.length && covered === sy.length && dv.length && dv[dv.length - 1] <= 2.2 * sp) good = true
          else if (col.length) {
            let bases = [...new Set(col.map((a) => pyRoundTo(a[0].base, 1)))].sort((a, b) => a - b)
            if (Math.abs(ln.base - bases[bases.length - 1]) < 0.6) bases = bases.slice(0, -1)
            const d = bases.length ? ln.base - bases[bases.length - 1] : null
            const step = bases.length >= 2 ? bases[1] - bases[0] : null
            // Рядок зі своїм номером куплету, якого в цьому стовпці ще нема, лягає в ряд і за нерівного кроку: перший рядок стопки буває
            // зсунутий («Кто Бога не увидел»). Перенос з tools/scan/lyrics.py.
            const ownNum = num !== null && num !== undefined && !col.some((a) => a[1] === num - 1)
            if (d === null) {
              // нічого
            } else if (ownNum && d >= 1.6 * sp && d <= 4.6 * sp) {
              // нічого
            } else if (step === null) {
              if (d > 4.6 * sp || d < 1.6 * sp) good = false
            } else if (!(0.8 * step <= d && d <= 1.25 * step)) good = false
          } else if (sy.length === 1 && nxt !== null && si + 1 === sysm.staves.length && ln.base > nxt.top - 8 * sp) good = false
          if (!good) {
            // короткий рядок (один-три склади біля краю системи) — на другий захід
            const syllabic = !!sy[0].cont || sy.some((x) => x.hyph) || accepted.some((a) => Math.abs(a[0].base - ln.base) < 0.6)
            if (!free.length && covered === sy.length && sy.length <= 4 && dv.length && dv[dv.length - 1] <= 2.2 * sp && syllabic && !sy.some((x) => /[A-Za-z0-9]/.test(x.text))) {
              pending.push([pno, sysm, si, st, ln, sy, num, got])
            } else other(pno, ln)
            continue
          }
          const same = col.filter((a) => Math.abs(a[0].base - ln.base) < 0.6)
          const sameOr = same.length ? same : sibling
          const vi = num ? num - 1 : sameOr.length ? sameOr[0][1] : col.length ? Math.max(...col.map((a) => a[1])) + 1 : 0
          accepted.push([ln, vi])
          const rec: Rec = { kind: "below", sys: sysm, si, ln, vi, got, sy, pno, extra: [], to_v2: toV2 }
          recs.push(rec)
          const okey = `${sysm.staves.length}|${si}`
          if (!offsets.has(okey)) offsets.set(okey, [])
          offsets.get(okey)!.push(ln.base - st.bot)
          const zkey = `${sysIds.get(sysm)}|${si}`
          if (!zoneAcc.has(zkey)) zoneAcc.set(zkey, [])
          zoneAcc.get(zkey)!.push([ln.base, vi])
          taken.add(ln)
          info.lyric_lines = (info.lyric_lines as number) + 1
          for (const [note, txt, hyph, grp] of got) {
            lyrOf(note).set(vi, txt + (hyph ? "-" : ""))
            for (const sgl of grp) for (const g of sgl.glyphs) g.used = "lyric"
          }
          info.syll = (info.syll as number) + sy.length
          info.syll_free = (info.syll_free as number) + free.length
          const unk = sy.reduce((s, x) => s + x.unknown, 0)
          info.unknown_lyric = (info.unknown_lyric as number) + unk
          ;((info.unk_ci as number[]) ??= []).push(...sy.flatMap((s) => s.glyphs.filter((g) => g.lab === null).map((g) => g.ci)))
          if (unk) problems.push(`стр. ${pno + 1}: в словах под нотами знак без подписи: «${sy.filter((s) => s.unknown).map((s) => s.text).join(" ").slice(0, 60)}»`)
          const cue = sysm.measures.flatMap((m) => chordsOf(m, si).filter((e) => e.size <= 0.9))
          for (const s of free) {
            // склад стоїть під дрібною нотою (варіант ритму для цього куплету): записується на основну ноту ліворуч
            if (cue.some((c) => Math.abs(c.x - s.cx) <= 1.5 * sp)) {
              const left = notes.filter((n) => n.x <= s.cx + sp)
              if (left.length) {
                const note = left[left.length - 1]
                const lyr = lyrOf(note)
                const old = lyr.get(vi)
                lyr.set(vi, (old ? old + " " : "") + s.text + (s.hyph ? "-" : ""))
                rec.extra.push([note, s.text + (s.hyph ? "-" : ""), s.cx])
                for (const g of s.glyphs) g.used = "lyric"
                notesOut.push(`стр. ${pno + 1}: слог «${s.text}» стоит под мелкой нотой (свой ритм куплета ${vi + 1}) — записан на основную ноту`)
                continue
              }
            }
            problems.push(`стр. ${pno + 1}: слог без ноты: «${s.text}» (x ${fmt(s.cx, 0)}, y ${fmt(ln.base, 0)})`)
          }
        }
        // Ряди одного стовпця — одному голосу.
        const mine = recs.filter((r) => r.sys === sysm && r.si === si && r.kind === "below" && r.got.length)
        const gone = mine.filter((r) => r.to_v2)
        if (gone.length) {
          const xa = Math.min(...gone.flatMap((r) => r.got.map((x) => x[0].x)))
          const xb = Math.max(...gone.flatMap((r) => r.got.map((x) => x[0].x)))
          for (const r of mine) {
            if (r.to_v2 || r.extra.length || r.got.some((x) => x[0].voice ?? 0)) continue
            const xs = r.got.map((x) => x[0].x)
            if (Math.max(...xs) < xa - 1.0 || Math.min(...xs) > xb + 1.0) continue
            const [got2, free2] = assign(r.sy, notesB, sp)
            if (free2.length || got2.length !== r.got.length || bareNotes(got2, notesB) || got2.some(([n]) => !r.got.some(([o]) => o === n) && ((n.lyr as Map<number, unknown> | undefined)?.has(r.vi) ?? false))) continue
            for (const [n] of r.got) if ((n.lyr as Map<number, unknown> | undefined)?.has(r.vi)) (n.lyr as Map<number, unknown>).delete(r.vi)
            for (const [n, t, h] of got2) lyrOf(n).set(r.vi, t + (h ? "-" : ""))
            r.got = got2
            r.to_v2 = true
          }
        }
      })
      // ── буквені акорди над верхнім станом системи
      const top = sysm.staves[0]
      const ups = recs.filter((r) => r.kind === "above" && r.sys === sysm && r.si === 0).map((r) => r.ln.top)
      const chTop = Math.min(...ups.concat([top.top]))
      const cand = sorted(sysm.measures.flatMap((m) => [...m.events.values()].flat().filter((e): e is Chord => e instanceof Chord && e.size > 0.9)), (e) => e.x)
      const addHarm = (e: Chord | Rest, x0: number, t: string) => {
        e.harm_bits = ((e.harm_bits as [number, string][] | undefined) ?? []).concat([[x0, t]])
        e.harm = sorted(e.harm_bits as [number, string][], (b) => b[0]).map((b) => b[1]).join(" ")
        info.chords = (info.chords as number) + 1
      }
      const topRests = (mm: Measure | undefined): Rest[] => (mm !== undefined ? (mm.events.get(0) ?? []).filter((q): q is Rest => q instanceof Rest && q.size > 0.9 && !q.hide && !q.mirror) : [])
      const restUnder = (mm: Measure | undefined, x0: number): Rest | null => {
        const rs = topRests(mm)
        const whole = rs.filter((q) => q.measure)
        if (whole.length && !cand.some((c) => mm!.x0 <= c.x && c.x < mm!.x1)) return whole[0]
        const near = rs.filter((q) => !q.measure && Math.abs(q.x - 0.55 * sp - x0) <= 3.5 * sp)
        if (near.length) return minKey(near, (q) => [Math.abs(q.x - 0.55 * sp - x0), q.voice ?? 0])
        const right = rs.filter((q) => !q.measure && (q.base() as number) >= 32 && q.x > x0 && !cand.some((c) => x0 < c.x && c.x < q.x))
        if (right.length) {
          const q = minKey(right, (r) => r.x)
          const left = cand.filter((c) => mm!.x0 <= c.x && c.x <= x0).map((c) => c.x)
          if (!left.length || q.x - x0 < x0 - Math.max(...left)) return q
        }
        return null
      }
      const put = (x0: number, t: string): boolean => {
        const rank = (e: Chord) => Math.abs(e.x - 0.55 * sp - x0) + 0.3 * sp * sysm.staves.indexOf(e.staff) + 0.15 * sp * (e.voice ?? 0)
        let e: Chord | Rest | null = cand.length ? minKey(cand, rank) : null
        const mm = sysm.measures.find((m) => m.x0 - 0.5 <= x0 + 0.55 * sp && x0 + 0.55 * sp < m.x1)
        if (e !== null && Math.abs(e.x - 0.55 * sp - x0) <= 3.5 * sp) {
          const ee = e
          const close = topRests(mm).filter((q) => !q.measure && Math.abs(q.x - 0.55 * sp - x0) <= 1.5 * sp && Math.abs(q.x - 0.55 * sp - x0) + 1.0 * sp <= Math.abs(ee.x - 0.55 * sp - x0))
          if (close.length) {
            addHarm(minKey(close, (q) => Math.abs(q.x - 0.55 * sp - x0)), x0, t)
            info.chords_rest = ((info.chords_rest as number) ?? 0) + 1
            return true
          }
        }
        if (e === null || Math.abs(e.x - 0.55 * sp - x0) > 3.5 * sp) {
          const r = restUnder(mm, x0)
          if (r !== null) {
            addHarm(r, x0, t)
            info.chords_rest = ((info.chords_rest as number) ?? 0) + 1
            return true
          }
          if (e === null) return false
          const later = cand.filter((c) => c.x >= x0 - sp)
          const before: (Chord | Rest)[] = (mm !== undefined ? cand.filter((c) => mm.x0 <= c.x && c.x < x0) : ([] as (Chord | Rest)[])).concat(topRests(mm).filter((q) => !q.measure && q.x < x0))
          if (before.length) {
            const lx = Math.max(...before.map((c) => c.x))
            e = minKey(before.filter((c) => c.x >= lx - 1.0), (c) => [c instanceof Rest, sysm.staves.indexOf(c.staff), c.voice ?? 0])
            notesOut.push(`стр. ${pno + 1}: аккорд ${t} стоит после ${e instanceof Rest ? "паузы" : "ноты"}, над пустым местом — записан следующим аккордом ${e instanceof Rest ? "этой паузы" : "этой ноты"}`)
            addHarm(e, x0, t)
            return true
          }
          if (later.length) e = minKey(later, (c) => [c.x, sysm.staves.indexOf(c.staff), c.voice ?? 0])
          else {
            e = null
            for (const nx of systems.slice(systems.indexOf(sysm) + 1)) {
              const first = nx.measures.flatMap((m) => [...m.events.values()].flat().filter((c): c is Chord => c instanceof Chord && c.size > 0.9))
              if (first.length) {
                e = minKey(first, (c) => [c.x, nx.staves.indexOf(c.staff), c.voice ?? 0])
                break
              }
            }
            if (e === null) return false
          }
          notesOut.push(`стр. ${pno + 1}: аккорд ${t} стоит не над нотой — поставлен на следующую`)
        }
        // на тій самій вертикалі акорд уже стоїть (в іншого голосу) — другий дописується до нього
        const ee = e!
        const same = cand.filter((c) => c !== ee && Math.abs(c.x - ee.x) <= 1.0 && c.harm)
        if (same.length && !ee.harm) e = same[0]
        addHarm(e!, x0, t)
        return true
      }
      for (const [fx, fy, ft] of fractions) {
        if (!(chTop - 11 * sp < fy && fy < top.top - 0.3 * sp) || !(top.x0 - 5 <= fx && fx <= top.x1)) continue
        if (!put(fx, ft)) {
          info.chords_bad = (info.chords_bad as number) + 1
          problems.push(`стр. ${pno + 1}: аккорд ${ft} не к чему привязать`)
        }
      }
      // ряд акордів системи
      const zone2 = lines.filter((ln) => !taken.has(ln) && chTop - 9 * sp < ln.base && ln.base < top.top - 0.3 * sp)
      splitGlued(zone2, chordFonts(lines.filter((ln) => !taken.has(ln) && systems.some((s) => s.page === pno && s.staves[0].top - 9 * s.staves[0].sp < ln.base && ln.base < s.staves[0].top - 0.3 * s.staves[0].sp))))
      // «Am» літерою й піднятою «m» дрібніше: хвіст акорду з сусіднього рядка повертається до нього
      for (const la of zone2) {
        for (const ta of la.tokens) {
          let ra = chordText(ta)
          if (!CHORD_RE.test(ra) || ta.glyphs.some((g) => g.used)) continue
          for (const lb of zone2) {
            if (lb === la || Math.abs(lb.base - la.base) > 0.9 * la.xh) continue
            for (const tb of [...lb.tokens]) {
              const rb = chordText(tb)
              if (!/^(m|maj|Maj|min|dim|aug|sus|add|M)/.test(rb) || tb.glyphs.some((g) => g.used) || CHORD_RE.test(rb)) continue
              if (-0.5 <= tb.x0 - ta.x1 && tb.x0 - ta.x1 < 0.9 * la.xh && CHORD_RE.test(ra + rb)) {
                ta.glyphs = ta.glyphs.concat(tb.glyphs)
                ta.x1 = Math.max(ta.x1, tb.x1)
                lb.tokens.splice(lb.tokens.indexOf(tb), 1)
                ra = chordText(ta)
              }
            }
          }
        }
      }
      const chordRows: number[] = []
      for (const ln of lines) {
        if (taken.has(ln) || !(chTop - 9 * sp < ln.base && ln.base < top.top - 0.3 * sp)) continue
        for (const tok of ln.tokens) {
          const ct = chordText(tok)
          if (CHORD_RE.test(ct) && (ct.length > 1 || (ct.length === 1 && "DFG".includes(ct)))) chordRows.push(ln.base)
        }
      }
      for (const ln of lines) {
        if (taken.has(ln) || !(chTop - 9 * sp < ln.base && ln.base < top.top - 0.3 * sp)) continue
        // «G m»: літера й «m» набрані з просвітом ширшим за звичайний — один акорд
        const toks: Token[] = []
        for (const tok of ln.tokens) {
          if (toks.length && !tok.glyphs.every((g) => g.used) && tok.x0 - toks[toks.length - 1].x1 < 0.9 * ln.xh && CHORD_RE.test(chordText(toks[toks.length - 1]) + chordText(tok)) && !CHORD_RE.test(chordText(tok))) {
            toks[toks.length - 1] = new Token(toks[toks.length - 1].glyphs.concat(tok.glyphs))
          } else toks.push(tok)
        }
        // «Am⁶»: надрядкова цифра стоїть вище рядка акордів — вона частина акорду
        toks.forEach((tok, k2) => {
          if (tok.glyphs.every((g) => g.used) || !CHORD_RE.test(chordText(tok))) return
          const hmax = Math.max(...tok.glyphs.map((g) => g.h))
          const sup: G[] = []
          const lettersX = tok.glyphs.filter((g) => (g.lab ?? "").slice(2) && !(isDigit(g.lab!.slice(2)) || "-–+".includes(g.lab!.slice(2)))).map((g) => g.x1)
          let right = Math.max(...(lettersX.length ? lettersX : [tok.x1]))
          for (const g of sorted(gs, (g) => g.x0)) {
            const dash = g.lab === "t:-" || g.lab === "t:–" || g.lab === "t:−" || (g.lab === "r:h" && g.w < 4.5 && g.h < 1.0)
            if (g.used || tok.glyphs.includes(g) || !(dash || ((g.lab ?? "").slice(0, 2) === "t:" && ["1", "2", "3", "4", "5", "6", "7", "9", "+"].includes(g.lab!.slice(2))))) continue
            if (-0.6 <= g.x0 - right && g.x0 - right < 0.7 * ln.xh && 0.1 * ln.xh < ln.base - g.y1 && ln.base - g.y1 < 1.3 * ln.xh && g.h < 0.85 * hmax) {
              sup.push(g)
              right = g.x1
            }
          }
          while (sup.length && !isDigit(sup[sup.length - 1].lab!.slice(2))) sup.pop() // знак без цифри за ним — не від акорду
          const supT = sup.map((g) => g.lab!.slice(2))
          if (supT.length === 1 && ["1", "2", "3"].includes(supT[0])) sup.length = 0
          if (sup.length) {
            const idxs = tok.glyphs.map((g, q) => ((g.lab ?? "").slice(2) && !(isDigit(g.lab!.slice(2)) || "-–+".includes(g.lab!.slice(2))) ? q : -1)).filter((q) => q >= 0)
            const cut = (idxs.length ? Math.max(...idxs) : tok.glyphs.length - 1) + 1
            const nw = new Token(tok.glyphs.slice(0, cut).concat(sup, tok.glyphs.slice(cut)))
            if (CHORD_RE.test(chordText(nw))) toks[k2] = nw
          }
        })
        // «1G», «1 Hm»: номер вольти впритул до акорду — акорд без цифри, цифра лишається вольті
        toks.forEach((tok, k2) => {
          const t = chordText(tok)
          if (tok.glyphs.every((g) => g.used) || CHORD_RE.test(t)) return
          const m = /^([1-4]\.?)([A-H].*)$/.exec(t)
          if (m && CHORD_RE.test(m[2]) && tok.glyphs.length > m[1].length && tok.glyphs[0].h < 0.9 * tok.glyphs[m[1].length].h) toks[k2] = new Token(tok.glyphs.slice(m[1].length))
        })
        for (const tok of toks) {
          let t = chordText(tok)
          // літера, однакова в кирилиці й латиниці («С» — до, «А» — ля), у ряду акордів — акорд
          if (!CHORD_RE.test(t) && CHORD_RE.test(fixScript(t, "lat")) && chordRows.some((b) => Math.abs(ln.base - b) < 1.5)) t = fixScript(t, "lat")
          if (tok.glyphs.every((g) => g.used) || !CHORD_RE.test(t)) continue
          // Літера ліворуч від початку стану ІНШОЇ системи, на його висоті, — підпис голосу.
          if (t.length === 1 && systems.some((q) => q.page === pno && q !== sysm && q.staves.some((st2) => st2.top - 2.5 * st2.sp <= ln.base && ln.base <= st2.bot + 3.0 * st2.sp && tok.x1 <= st2.x0 + 0.5))) continue
          if (tok.glyphs.some((g) => !(g.lab && (g.lab.startsWith("t:") || (g.lab === "r:h" && g.w < 4.5))))) {
            problems.push(`стр. ${pno + 1}: в буквенном аккорде знак без подписи («${t}…», x ${fmt(tok.x0, 0)})`)
            continue
          }
          if (!put(tok.x0, t)) {
            info.chords_bad = (info.chords_bad as number) + 1
            continue
          }
          for (const g of tok.glyphs) g.used = "chord"
        }
      }
    })
  })
  // другий захід: короткі рядки на відомій висоті рядків слів
  for (const [pno, sysm, si, st, ln, sy, num, got] of pending) {
    if (sy.some((x) => x.glyphs.some((g) => g.used))) continue
    const off = ln.base - st.bot
    const known = offsets.get(`${sysm.staves.length}|${si}`) ?? []
    if (!known.some((o) => Math.abs(off - o) <= 1.3)) {
      other(pno, ln)
      continue
    }
    const zkey = `${sysIds.get(sysm)}|${si}`
    if (!zoneAcc.has(zkey)) zoneAcc.set(zkey, [])
    const acc = zoneAcc.get(zkey)!
    const same = acc.filter(([b]) => Math.abs(b - ln.base) < 0.6).map(([, v]) => v)
    const above = acc.filter(([b]) => b < ln.base - 3).map(([, v]) => v)
    const vi = num ? num - 1 : same.length ? same[0] : above.length ? Math.max(...above) + 1 : 0
    if (got.some(([n]) => (n.lyr as Map<number, unknown> | undefined)?.has(vi))) {
      other(pno, ln)
      continue
    }
    acc.push([ln.base, vi])
    info.lyric_lines = (info.lyric_lines as number) + 1
    info.syll = (info.syll as number) + sy.length
    recs.push({ kind: "below", sys: sysm, si, ln, vi, got, sy, pno, extra: [] })
    for (const [note, txt, hyph, grp] of got) {
      lyrOf(note).set(vi, txt + (hyph ? "-" : ""))
      for (const sgl of grp) for (const g of sgl.glyphs) g.used = "lyric"
    }
    const unk = sy.reduce((s, x) => s + x.unknown, 0)
    if (unk) problems.push(`стр. ${pno + 1}: в словах под нотами знак без подписи: «${sy.filter((x) => x.unknown).map((x) => x.text).join(" ").slice(0, 60)}»`)
  }
  // куплети рядків — по всій п'єсі, але пізніше: коли прочитано підписи станів (resolve, з export.build)
  if (systems.length) (systems[0] as { _streams?: unknown })._streams = [recs, info]
  return info
}

function sameList<T>(a: T[], b: T[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i])
}

/** Куплети рядків слів і зв'язки рядків між системами — після того як відомо місце кожного стану. */
export function resolveLyrics(systems: System[], problems: string[], notesOut: string[]) {
  const st = systems.length ? ((systems[0] as { _streams?: [Rec[], Info] | null })._streams ?? null) : null
  if (st === null) return
  const [recs, info] = st
  ;(systems[0] as { _streams?: unknown })._streams = null
  resolveStreams(systems, recs, problems, notesOut, info)
}

export { sylHasGlyphs, allOf, anyOf, settings }
