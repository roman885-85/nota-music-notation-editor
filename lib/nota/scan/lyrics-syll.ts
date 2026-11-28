/**
 * Слова під нотами, перша частина — склади рядка і розкладка складів по нотах (tools/scan/lyrics.py: syllables,
 * split_word, assign та дрібні помічники).
 *
 * Склад у наборі стоїть по центру своєї ноти (замір: у 90 % складів центр літер у межах 1,5 pt від ноти), тому склад
 * не «вгадує» ноту, а прив'язується до найближчої по горизонталі зі збереженням порядку.
 */
import { Chord } from "./music"
import { settings } from "./music"
import type { G } from "./page"
import { isAlpha, isDigit, isLower, isUpper, minKey } from "./py"
import { SAME_SHAPE, scriptOf, fixScript, spaced, type Line } from "./text"

export const PUNCT = new Set([..."',.;:!?…—–-«»“”„\"()"])
const PUNCT_TAIL = ",.;:!?…»”\""
export const UNKNOWN = "\ufffd" // знак без підпису
export const SEP = "‖" // у рядку слів: далі — текст другої вольти
export const DASHES = new Set(["t:-", "t:–", "t:—"])
export const VOWELS = new Set([..."аеёиоуыэюяіїєАЕЁИОУЫЭЮЯІЇЄ"])
export const SOFT = "\u00ad" // позначка «перенос вигадано при розрізанні слова по нотах»
export const NBSP = "\u00a0" // пробіл усередині складу (дві крапки набірника)
export const PARTICLES = ["ль", "б", "ж"]
export const PREPOSITIONS = ["в", "к", "с", "з"]
const MARK_RE = /^(\d{1,2}(?:\s?[,–—-]\s?\d{1,2}|\s\d{1,2})*)\s?[.)]/

export function isDash(g: G): boolean {
  return DASHES.has(g.lab ?? "") || (g.lab === "r:h" && g.w < 9 && g.h < 1.0)
}

export function glyphChar(g: G): string {
  return g.lab && g.lab.startsWith("t:") ? g.lab.slice(2) : g.lab === "r:h" ? "–" : UNKNOWN
}

/** Склад рядка слів. */
export type Syl = {
  x0: number
  x1: number
  cx: number
  text: string
  hyph: boolean
  core: boolean
  glyphs: G[]
  unknown: number
  c0: number
  c1: number
  after_sep?: boolean
  before_sep?: boolean
  verses?: number[]
  /** центр номера куплета перед слогом — запасне місце слога (tools/scan/lyrics.py: ключ 'mc') */
  mc?: number
  tail_verses?: number[]
  cont?: boolean
  ldash?: boolean
}

/** Номер куплету перед текстом: «2.», «1,2.», «1–3.», «1 – 4.» → [скільки знаків зайняв, номери куплетів] або null. */
export function verseMarker(gl: G[], i: number, gap: number, start = false, xh = 6.0): [number, number[] | null] | null {
  const chars: string[] = []
  const owner: (number | null)[] = []
  let right: number | null = null
  let j = i
  while (j < gl.length && chars.length < 16) {
    const g = gl[j]
    const ch = glyphChar(g)
    if ([...ch].length !== 1 || !(isDigit(ch) || ",.)–—-".includes(ch))) break
    if (right !== null && g.x0 - right > gap) {
      chars.push(" ")
      owner.push(null)
    }
    chars.push(ch)
    owner.push(j)
    right = g.x1
    j++
    if (ch === "." || ch === ")") break
  }
  const joined = chars.join("")
  const m = MARK_RE.exec(joined)
  if (!m) {
    if (!start) return null
    // початок рядка: «1» без крапки (чи крапка — знак без підпису), далі пробіл і текст; число більше 12 — номер сторінки
    j = i
    let digits = ""
    while (j < gl.length && [...glyphChar(gl[j])].length === 1 && isDigit(glyphChar(gl[j])) && (j === i || gl[j].x0 - gl[j - 1].x1 <= gap)) {
      digits += glyphChar(gl[j])
      j++
    }
    if (!digits || digits.length > 3) return null
    if (j < gl.length && gl[j].x0 - gl[j - 1].x1 <= gap && gl[j].w < 0.45 * xh && gl[j].h < 0.45 * xh && (j + 1 >= gl.length || gl[j + 1].x0 - gl[j].x1 > gap)) j++ // крапка
    if (j < gl.length && gl[j].x0 - gl[j - 1].x1 <= gap) return null
    const v = parseInt(digits, 10)
    if (v > 12 || v < 1) return [j - i, null]
    return [j - i, [v]]
  }
  const body = m[1]
  const nums = (body.match(/\d+/g) ?? []).map((x) => parseInt(x, 10))
  const seps = body.match(/[^\d]+/g) ?? []
  const out = [nums[0]]
  for (let q = 0; q < Math.min(seps.length, nums.length - 1); q++) {
    const sp = seps[q]
    const n = nums[q + 1]
    if (n <= out[out.length - 1] || n > 12) return null
    if (/[–—-]/.test(sp)) {
      for (let x = out[out.length - 1] + 1; x <= n; x++) out.push(x)
    } else out.push(n)
  }
  if (out[0] < 1 || out[0] > 12) return null
  const end = m[0].length
  const used = owner.slice(0, end).filter((o): o is number => o !== null)
  return [used[used.length - 1] + 1 - i, out]
}

/**
 * Рядок → склади і номер куплету на початку рядка. Склад кінчається пробілом чи знаком переносу: низькою рискою «_»
 * або рисочкою впритул за літерами («ог–нём»).
 */
export function syllables(line: Line): [Syl[], number | null] {
  const STYLE = settings.STYLE
  const out: Syl[] = []
  const cur: G[] = []
  const mark: [number[] | null, G[]] = [null, []]
  const loose: G[] = []
  const sep = [false]
  const flush = (hyph = false) => {
    if (!cur.length) return
    const gl = [...cur]
    cur.length = 0
    const chars: [G, string][] = gl.filter((g) => g.lab !== "t:_" && !(hyph && g === gl[gl.length - 1] && isDash(g))).map((g) => [g, glyphChar(g)])
    const core = chars.filter(([, ch]) => !PUNCT.has(ch) && ch !== "_").map(([g]) => g)
    let txt = ""
    for (const [g, ch0] of chars) {
      let ch = ch0
      const last = txt.slice(-1)
      if (txt && last !== " " && spaced(g)) txt += " "
      else if ((ch === "–" || ch === "—" || ch === "-") && txt && ",.;:!?…»”\"".includes(last)) txt += " "
      else if (isAlpha(ch) && txt.length >= 2 && (",;:!?".includes(last) || ("»”".includes(last) && isAlpha(txt.slice(-2, -1))))) txt += " "
      else if (isUpper(ch) && txt.length >= 3 && last === "." && isLower(txt.slice(-2, -1)) && isAlpha(txt.slice(-3, -2))) txt += " "
      if (STYLE !== "font" && isUpper(ch) && SAME_SHAPE.has(ch.toLowerCase()) && txt && isLower(txt.slice(-1)) && isAlpha(txt.slice(-1)) && g.h <= 1.15 * line.xh) ch = ch.toLowerCase()
      txt += ch
    }
    txt = txt.replaceAll("\u2019\u2019", "\u201d")
    txt = txt.replace(/(^|[\s"«(])([А-Яа-яЁёІіЇїЄє])\.{1,2}(?=[А-Яа-яЁёІіЇїЄє])/g, "$1$2 ")
    if (STYLE === "font") txt = txt.replace(/(?<=[А-Яа-яЁёІіЇїЄє,;:!?])(?<!\.)\.\.(?!\.)(?=[А-Яа-яЁёІіЇїЄє])/g, NBSP)
    txt = txt.replace(/(?<![0-9])3(?=[а-яёіїє])/g, "З")
    // заголовна посеред слова: або два слова злито («БогТворец»), або літеру прочитано заголовною («петЬ»)
    const CAP = /([а-яёіїєa-z])([А-ЯЁІЇЄA-Z])/
    let m = CAP.exec(txt)
    while (m) {
      const at = m.index + m[1].length
      const tail = /^[А-ЯЁІЇЄA-Zа-яёіїєa-z]+/.exec(txt.slice(at))![0]
      if ((tail.length >= 2 && [...tail].some((c) => VOWELS.has(c)) && !"ЬЪЫ".includes(tail[0])) || (tail.length === 1 && "ЯОИАУВКС".includes(tail))) txt = txt.slice(0, at) + " " + txt.slice(at)
      else txt = txt.slice(0, at) + txt[at].toLowerCase() + txt.slice(at + 1)
      m = CAP.exec(txt)
    }
    const d: Syl = {
      x0: gl[0].x0,
      x1: Math.max(...gl.map((g) => g.x1)),
      cx: core.length ? (core[0].x0 + Math.max(...core.map((g) => g.x1))) / 2 : (gl[0].x0 + gl[gl.length - 1].x1) / 2,
      text: txt,
      hyph,
      core: core.length > 0,
      glyphs: gl,
      unknown: txt.split(UNKNOWN).length - 1,
      c0: core.length ? core[0].x0 : gl[0].x0,
      c1: core.length ? Math.max(...core.map((g) => g.x1)) : gl[gl.length - 1].x1,
    }
    if (sep[0] && core.length) {
      d.after_sep = true
      sep[0] = false
    }
    if (mark[0] !== null && core.length) {
      d.verses = mark[0]
      d.glyphs = mark[1].concat(gl)
      // Номер куплету стоїть під першою нотою рядка, а слово набране одразу за ним («1.Жизнь»): центр складу йде праворуч від своєї ноти на
      // ширину номера — склад лишався «без ноти». Центр номера — запасне місце складу.
      if (mark[1].length) d.mc = (Math.min(...mark[1].map((g) => g.x0)) + Math.max(...mark[1].map((g) => g.x1))) / 2
      mark[0] = null
      mark[1] = []
    }
    out.push(d)
  }
  const gap = 0.36 * line.xh
  let right: number | null = null
  const gl = line.glyphs
  const cont = [gl.length > 0 && gl[0].lab === "t:_"]
  const cut = () => {
    flush()
    sep[0] = true
    if (out.length && out[out.length - 1].core) out[out.length - 1].before_sep = true
  }
  let i = 0
  while (i < gl.length) {
    const g = gl[i]
    if (g.lab === "t:" + SEP) {
      cut()
      loose.push(g)
      right = g.x1
      i++
      continue
    }
    if (STYLE === "font" && g.lab === "t:/" && i + 1 < gl.length && gl[i + 1].lab === "t:/" && gl[i + 1].x0 - g.x1 < gap) {
      // «И//» під першою вольтою: дві косі риски — той самий знак «далі текст другої вольти»
      cut()
      loose.push(g, gl[i + 1])
      right = gl[i + 1].x1
      i += 2
      continue
    }
    const far = right !== null && g.x0 - right > gap
    if ((!cur.length || far) && g.lab && g.lab.startsWith("t:") && isDigit(g.lab.slice(2))) {
      const mk = verseMarker(gl, i, gap, !out.length && !cur.length, line.xh)
      if (mk !== null) {
        if (mk[1] === null) return [[], null] // рядок починається з номера сторінки: колонтитул, не слова
        flush()
        mark[0] = mk[1]
        mark[1] = mark[1].concat(gl.slice(i, i + mk[0]))
        i += mk[0]
        right = null
        continue
      }
    }
    if (g.lab === "t:_" && STYLE === "font" && g.cy > line.base - 0.2 * line.xh) {
      // у шрифтовому наборі «_» на самому рядку — лінія розспіву за останнім складом слова: слово скінчилось
      flush()
      loose.push(g)
      right = g.x1
      i++
      continue
    }
    if (g.lab === "t:_" && STYLE === "font" && (cur.length || (out.length && out[out.length - 1].core)) && g.x0 - (cur.length ? cur[cur.length - 1].x1 : out[out.length - 1].x1) <= 1.3 * line.xh) {
      // Довга рисочка посередині зросту літер одразу за складом — тире в тексті чи перенос через репризу: вирішує тактова
      // риска (resolve_streams); тут склад лише позначається.
      if (cur.length) {
        cur.push(g)
        flush(true)
      } else {
        const o = out[out.length - 1]
        o.hyph = true
        o.glyphs.push(g)
        o.x1 = Math.max(o.x1, g.x1)
      }
      out[out.length - 1].ldash = true
      right = g.x1
      i++
      continue
    }
    if (g.lab === "t:_") {
      if (far) flush()
      if (!cur.length && !out.some((o) => o.core)) cont[0] = true // «2. _бе»: знак продовження після номера куплету
      cur.push(g)
      flush(true)
      right = g.x1
      i++
      continue
    }
    if (isDash(g)) {
      const nxt = i + 1 < gl.length ? gl[i + 1] : null
      const lettersBefore = cur.some((x) => !!x.lab && x.lab.startsWith("t:") && !PUNCT.has(x.lab.slice(2)) && !isDigit(x.lab.slice(2)))
      const afterPunct = cur.length > 0 && PUNCT_TAIL.includes(glyphChar(cur[cur.length - 1]))
      // Коротка рисочка між складами — дефіс усередині слова («кто-то»).
      if (STYLE !== "font" && lettersBefore && !afterPunct && g.w < 0.65 * line.xh && nxt !== null && isAlpha(glyphChar(nxt))) {
        cur.push(g)
        flush(true)
        right = g.x1
        i++
        continue
      }
      // Довга рисочка посередині зросту літер у векторному наборі — тире в тексті, навіть упритул до слова.
      if (STYLE !== "font" && !far && lettersBefore && !afterPunct && g.w >= 0.75 * line.xh && line.base - g.cy >= 0.3 * line.xh) {
        flush()
        if (out.length) {
          out[out.length - 1].text += " –"
          out[out.length - 1].glyphs.push(g)
        } else loose.push(g)
        right = null
        i++
        continue
      }
      if (!far && lettersBefore && !afterPunct) {
        cur.push(g)
        flush(true)
        right = g.x1
        i++
        continue // «ог–»: рисочка впритул за літерами — перенос
      }
      if (!cur.length && !out.length && nxt !== null && nxt.x0 - g.x1 <= gap) {
        loose.push(g)
        right = null
        cont[0] = true
        i++
        continue // «–нём» на початку рядка: продовження слова
      }
      if (STYLE === "font" && g.lab === "t:-") {
        // тире в тексті, а не перенос: після знака розділення чи перед словом із великої літери
        const prev = cur.length ? cur.map(glyphChar).join("") : out.length ? out[out.length - 1].text : ""
        const nl = gl.slice(i + 1).find((x) => !!x.lab && x.lab.startsWith("t:") && isAlpha(x.lab.slice(2)))?.lab!.slice(2) ?? ""
        if (prev && !prev.endsWith("–") && (",.;:!?…»”\"".includes(prev.slice(-1)) || (isUpper(nl) && [...prev].some((c) => isLower(c))))) {
          if (cur.length) flush()
          if (out.length) {
            out[out.length - 1].text += " –"
            out[out.length - 1].glyphs.push(g)
          } else loose.push(g)
          right = null
          i++
          continue
        }
        // дефіс між складами (у шрифтовому наборі він стоїть окремо, посередині проміжку)
        if (cur.length) flush(true)
        else if (out.length && out[out.length - 1].core) {
          out[out.length - 1].hyph = true
          out[out.length - 1].glyphs.push(g)
        } else if (!out.length) cont[0] = true
        loose.push(g)
        right = null
        i++
        continue
      }
    }
    if (far) flush()
    cur.push(g)
    right = right === null ? g.x1 : Math.max(right, g.x1)
    i++
  }
  flush()
  // знаки розділення без літер — до ближнього складу
  let res: Syl[] = []
  out.forEach((s, i2) => {
    if (!s.core) {
      const gl2 = res.length ? s.x0 - res[res.length - 1].x1 : 1e9
      const gr = i2 + 1 < out.length ? out[i2 + 1].x0 - s.x1 : 1e9
      const dash = s.text === "–" || s.text === "—" || s.text === "-"
      if (res.length && (gl2 <= gr || dash || i2 + 1 >= out.length)) {
        const r = res[res.length - 1]
        r.text += (dash ? " " : "") + s.text
        r.x1 = !r.hyph ? s.x1 : r.x1
        r.glyphs.push(...s.glyphs)
      } else if (i2 + 1 < out.length) {
        out[i2 + 1].text = s.text + out[i2 + 1].text
        out[i2 + 1].glyphs = s.glyphs.concat(out[i2 + 1].glyphs)
      }
      return
    }
    res.push(s)
  })
  if (mark[0] !== null && res.length) {
    // номер у кінці рядка: текст цих куплетів почнеться в наступній системі
    res[res.length - 1].tail_verses = mark[0]
    res[res.length - 1].glyphs = res[res.length - 1].glyphs.concat(mark[1])
  }
  if (res.length && cont[0]) res[0].cont = true
  for (const g of loose) {
    if (res.length) {
      const d = minKey(res, (d2) => Math.abs(d2.cx - g.cx))
      if (!d.glyphs.includes(g)) d.glyphs = d.glyphs.concat([g])
    }
  }
  // «a2» («а2», «a 2») під нотами партитури — вказівка «a due» (грають обидва інструменти), не слово: у слова не йде. Перенос з tools/scan/lyrics.py.
  const adue = res.filter((d2) => /^[aаAА]\s?2[,.]?$/u.test(d2.text.trim()))
  if (adue.length) {
    for (const d2 of adue) for (const g of d2.glyphs) g.used = "adue"
    res = res.filter((d2) => !adue.includes(d2))
  }
  const num = res.length && (res[0].verses ?? []).length === 1 ? res[0].verses![0] : null
  // письмо рядка: літери, однакові в кирилиці й латиниці, читаються за більшістю рядка
  const sc = scriptOf(res.map((s) => s.text).join(""))
  if (sc) for (const s of res) s.text = fixScript(s.text, sc)
  return [res, num]
}

export const ITALIC_TWINS: Record<string, string> = { p: "р", u: "и", n: "п", e: "е", a: "а", c: "с", o: "о", x: "х", y: "у", k: "к", m: "т", P: "Р", C: "С", K: "К", M: "М", T: "Т", H: "Н", B: "В", A: "А", E: "Е", O: "О", X: "Х" }
/** Слово з кирилицею, в якому частину літер прочитано латинськими двійниками: двійники — кирилицею. */
export function cyrItalic(t: string): string {
  return /[А-Яа-яЁёІіЇїЄє]/.test(t) ? [...t].map((c) => ITALIC_TWINS[c] ?? c).join("") : t
}

/** Рядок набрано складами (слова під нотами), а не звичайним текстом. */
export function setInSyllables(ln: Line): boolean {
  const us = ln.glyphs.filter((g) => g.lab === "t:_").length
  if (settings.STYLE === "font") {
    const hy = ln.tokens.filter((t) => ["-", "–", "—"].includes(t.text())).length
    return hy >= 3 && hy >= 0.4 * Math.max(1, ln.tokens.length - hy)
  }
  return us >= 2 && us >= 0.2 * Math.max(1, ln.tokens.length)
}

/** Скільки складів у слові: у російській і українській склад — це голосна. */
export function vowels(text: string): number {
  let n = 0
  for (const ch of text) if (VOWELS.has(ch)) n++
  return n
}

/**
 * Слово без проставлених переносів → k складів («пройдёт!» → «прой», «дёт!»). Приголосна між голосними йде до
 * наступного складу; з кількох приголосних перша лишається (й, ь, ъ — завжди ліворуч).
 */
export function splitWord(text: string, k: number): string[] {
  const idx: number[] = []
  for (let i = 0; i < text.length; i++) if (VOWELS.has(text[i])) idx.push(i)
  if (k <= 1 || idx.length < k) return [text]
  const cuts: number[] = []
  const words = new Set<number>()
  for (let q = 0; q + 1 < idx.length; q++) {
    const a = idx[q]
    const b = idx[q + 1]
    const gap = text.indexOf(" ", a)
    if (gap !== -1 && gap < b) {
      cuts.push(gap)
      continue
    }
    const nb = text.indexOf(NBSP, a)
    if (nb !== -1 && nb < b) {
      const rest = text.slice(nb + 1, b)
      const pt = PARTICLES.find((p) => rest.startsWith(p))
      if (pt !== undefined && [...text.slice(0, nb)].some((ch) => VOWELS.has(ch))) {
        cuts.push(nb + 1 + pt.length)
        words.add(cuts[cuts.length - 1])
        continue
      }
      const seg = []
      for (let i = a + 1; i < nb; i++) seg.push(i)
      cuts.push(seg.length ? seg[seg.length - 1] : nb)
      words.add(cuts[cuts.length - 1])
      continue
    }
    // Між голосними стоїть знак розділення: слово кінчається на закривальному знаку, нове починається з відкривального.
    const seg = text.slice(a + 1, b)
    let pm = /[.,:;!?…»”)]+/.exec(seg)
    let end: number | null = null
    if (pm) end = pm.index + pm[0].length
    else {
      pm = /()[«“„(]/.exec(seg)
      if (pm) end = pm.index + pm[1].length
    }
    if (end !== null) {
      cuts.push(a + 1 + end)
      words.add(cuts[cuts.length - 1])
      continue
    }
    const cons = b - a - 1
    let cut = a + 1
    if (cons >= 2) cut = a + 2
    while (cut < b && "йьъЙЬЪ".includes(text[cut])) cut++
    cuts.push(Math.min(cut, b))
  }
  const cs = cuts.slice(0, k - 1)
  const parts: string[] = []
  let prev = 0
  for (const c of cs) {
    parts.push((words.has(prev) ? " " : "") + text.slice(prev, c))
    prev = c
  }
  parts.push((words.has(prev) ? " " : "") + text.slice(prev))
  return parts
}

/** Середина слова без прилиплих до нього слів без голосної. */
export function coreCx(grp: Syl[], cyr = true): number {
  let core = cyr && grp.length > 1 ? grp.filter((x) => vowels(x.text) > 0) : grp
  if (!core.length) core = grp
  if (core.length === 1) return core[0].cx
  return ((core[0].c0 ?? core[0].x0) + (core[core.length - 1].c1 ?? core[core.length - 1].x1)) / 2
}

/** Літери слова без голосної («ж –» → «ж»); null — якщо в шматку невідомий знак чи це ініціал («В.»). */
export function smallWord(s: Syl): string | null {
  const w = s.text.replace(/[^A-Za-zА-Яа-яЁёІіЇїЄєҐґ]/g, "")
  return s.unknown || (s.text.includes(".") && isUpper(w.slice(0, 1))) ? null : w
}

/** Склади, віднесені до початку ліги (див. assign): позначка для замітки у звіті. */
export type SylGroup = Syl[] & { moved?: true }
export type Got = [Chord, string, boolean, SylGroup]

const asGroup = (a: Syl[], moved = false): SylGroup => {
  const g = a as SylGroup
  if (moved) g.moved = true
  return g
}

type Unit = { grp: Syl[]; v: number; x0: number; x1: number; cx: number; cx2: number; cx3: number; mc: number | null }

/**
 * Склади → ноти (обидві послідовності зліва направо). Одиниця розміщення — слово чи склад із голосними й прилиплі до
 * нього слова без голосних. Повертає [[нота, текст, перенос, склади]], [склади без ноти]].
 */
/** x останньої ноти ланцюга лиг, залігованих на ноту j0 (у ноти без лиг — її x). */
function tieEndOf(notes: Chord[], j0: number): number {
  let xe = notes[j0].x
  let q0 = j0 + 1
  while (q0 < notes.length && notes[q0].heads.length > 0 && notes[q0].heads.every((h2) => h2.tie_src !== null && notes[q0 - 1].heads.some((h1) => h2.tie_src === h1))) {
    xe = notes[q0].x
    q0++
  }
  return xe
}

/**
 * Склад без ноти, що стоїть строго над серединою ліги («зна-чит» з «чит» над серединою ліги від ноти до її продовження), лягає на ноту —
 * початок цієї ліги, якщо в неї ще нема складу і порядок складів за нотами не порушується. Решту складів і нот розбір не чіпає.
 * Перенос tie_mid_rescue з tools/scan/lyrics.py.
 */
export function tieMidRescue(got: Got[], free: Syl[], notes: Chord[]): [Got[], Syl[]] {
  if (!free.length) return [got, free]
  const out: Got[] = [...got]
  const rest: Syl[] = []
  const used = new Set<Chord>(out.map((t) => t[0]))
  for (const sy of free) {
    if (!sylHasGlyphs(sy) || vowels(sy.text) !== 1) {
      rest.push(sy)
      continue
    }
    const cand: number[] = []
    notes.forEach((n, j) => {
      if (!used.has(n) && n.x < sy.cx && sy.cx < tieEndOf(notes, j)) cand.push(j)
    })
    if (cand.length !== 1) {
      rest.push(sy)
      continue
    }
    const n = notes[cand[0]]
    const before = out.filter((t) => t[3].length && sylHasGlyphs(t[3][0]) && t[3][0].cx < sy.cx)
    const after = out.filter((t) => t[3].length && sylHasGlyphs(t[3][0]) && t[3][0].cx > sy.cx)
    if (before.some((t) => t[0].x >= n.x) || after.some((t) => t[0].x <= n.x)) {
      rest.push(sy)
      continue
    }
    const g = [sy] as SylGroup
    out.push([n, sy.text, sy.hyph, g])
    used.add(n)
    n.span_end = tieEndOf(notes, cand[0]) // для dev: склад над серединою ліги не «збоку» від ноти
  }
  out.sort((a, b) => a[0].x - b[0].x)
  return [out, rest]
}

export function assign(sylls: Syl[], notes: Chord[], sp: number, limit = 2.9): [Got[], Syl[]] {
  const cyr = scriptOf(sylls.map((x) => x.text).join("")) !== "lat"
  const units: Unit[] = []
  let i = 0
  while (i < sylls.length) {
    const grp = [sylls[i]]
    i++
    let v = cyr ? vowels(grp[0].text) : 1
    // слово без голосних — прийменник: до наступного слова
    while (v === 0 && i < sylls.length && !grp[grp.length - 1].hyph && sylls[i].x0 - grp[grp.length - 1].x1 <= 1.25 * sp) {
      grp.push(sylls[i])
      v = vowels(sylls[i].text)
      i++
    }
    // Слово без голосних ЗА словом: частка («ж», «б», «ль») — до слова зліва, прийменник («в», «к», «с») — до слова справа.
    while (i < sylls.length && cyr && vowels(sylls[i].text) === 0 && !grp[grp.length - 1].hyph) {
      const s = sylls[i]
      const gl = s.x0 - grp[grp.length - 1].x1
      const w = smallWord(s)
      const gr = i + 1 < sylls.length ? sylls[i + 1].x0 - s.x1 : null
      let ok: boolean
      if (w !== null && PARTICLES.includes(w)) {
        // за часткою буває кома чи тире («ль,», «ж –»): проміжок справа міряється від її літер
        const letterX1 = (s.glyphs ?? []).filter((g) => isAlpha((g.lab ?? "").slice(2))).map((g) => g.x1)
        const gr2 = gr === null ? null : sylls[i + 1].x0 - Math.max(...(letterX1.length ? letterX1 : [s.x1]))
        ok = (gl <= 1.25 * sp && (gr2 === null || gr2 >= 0.6 * gl)) || (gl <= 2.5 * sp && gr2 !== null && gr2 >= 0.8 * gl)
      } else if (w !== null && PREPOSITIONS.includes(w.toLowerCase())) ok = gl <= 1.25 * sp && (gr === null || gr > 1.25 * sp)
      else ok = gl <= 1.25 * sp && (gr === null || gr > gl)
      if (!ok) break
      grp.push(s)
      i++
    }
    units.push({
      grp,
      v: Math.max(1, v),
      x0: grp[0].x0,
      x1: grp[grp.length - 1].x1,
      cx: grp.length === 1 ? grp[0].cx : (grp[0].x0 + grp[grp.length - 1].x1) / 2,
      cx2: grp.length === 1 ? grp[0].cx : ((grp[0].c0 ?? grp[0].x0) + (grp[grp.length - 1].c1 ?? grp[grp.length - 1].x1)) / 2,
      cx3: coreCx(grp, cyr),
      mc: grp[0].mc ?? null,
    })
  }
  const n = units.length
  const m = notes.length
  const lim = limit * sp
  const SKIP = 8.0 * sp
  const D: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  const back: (["skip"] | ["drop"] | ["take", number])[][] = Array.from({ length: n + 1 }, () => new Array(m + 1))
  for (let a = 1; a <= n; a++) {
    D[a][0] = D[a - 1][0] + SKIP
    back[a][0] = ["drop"]
  }
  const continues = (q: number) => notes[q].slur_end || (notes[q].heads.length > 0 && notes[q].heads.every((h) => h.tie_src !== null))
  for (let a = 1; a <= n; a++) {
    const u = units[a - 1]
    for (let j = 1; j <= m; j++) {
      let best = D[a][j - 1]
      let arg: ["skip"] | ["drop"] | ["take", number] = ["skip"]
      if (D[a - 1][j] + SKIP < best) {
        best = D[a - 1][j] + SKIP
        arg = ["drop"]
      }
      for (let k = Math.min(u.v, j, 4); k >= 1; k--) {
        // Слово без переносу розрізається по нотах лише там, де кожна з них береться заново.
        if (k > 1) {
          let bad = false
          for (let q = j - k; q < j; q++) if (continues(q)) bad = true
          if (bad) continue
        }
        const xa = notes[j - k].x
        const xb = notes[j - 1].x
        let c = Math.min(Math.abs(u.cx - (xa + xb) / 2), Math.abs(u.cx2 - (xa + xb) / 2), Math.abs(u.cx3 - (xa + xb) / 2))
        if (c > lim && u.mc !== null && a === 1 && j - k === 0) c = Math.abs(u.mc - (xa + xb) / 2) + 0.4 * sp // лише першому складу рядка на першу ноту стану (номер стоїть під нею) і лише там, де склад інакше лишився б без ноти
        if (c > lim) continue
        if (k > 1 && (u.x0 > xa + 1.6 * sp || u.x1 < xb - 1.6 * sp)) continue // слово має тягтися під усіма своїми нотами
        const tot = D[a - 1][j - k] + c + 1.5 * sp * (u.v - k)
        if (tot < best) {
          best = tot
          arg = ["take", k]
        }
      }
      D[a][j] = best
      back[a][j] = arg
    }
  }
  const out: Got[] = []
  let free: Syl[] = []
  let a = n
  let j = m
  while (a > 0) {
    const arg = j > 0 ? back[a][j] : (["drop"] as ["drop"])
    if (arg[0] === "skip") {
      j--
      continue
    }
    const u = units[a - 1]
    if (arg[0] === "drop") {
      free = u.grp.concat(free)
      a--
      continue
    }
    const k = arg[1]
    const grp = u.grp
    const txt = grp.map((x) => x.text).join(" ")
    if (k === 1) out.push([notes[j - 1], txt, grp[grp.length - 1].hyph, asGroup(grp)])
    else {
      let parts = splitWord(txt, k)
      if (parts.length !== k) parts = [txt, ...new Array(k - 1).fill("")]
      const inword = parts.map((_, q) => q < k - 1 && !parts[q + 1].startsWith(" ") && !!parts[q + 1]) // далі те саме слово, а не наступне
      parts = parts.map((p) => p.trim())
      for (let q = k - 1; q >= 0; q--) {
        const nt = notes[j - k + q]
        const g: Syl[] = q === 0 ? grp : [{ x0: nt.x, x1: nt.x, cx: nt.x, text: parts[q], glyphs: [], unknown: 0, hyph: false, core: false, c0: nt.x, c1: nt.x, _bare: true } as unknown as Syl]
        // перенос, якого в друку немає (слово розрізано по нотах), позначається м'яким переносом (wordfix)
        const soft = q < k - 1 && inword[q]
        if (parts[q] || q === 0) out.push([nt, parts[q] + (soft && parts[q] ? SOFT : ""), q < k - 1 ? inword[q] : grp[grp.length - 1].hyph, asGroup(g)])
      }
    }
    a--
    j -= k
  }
  const res = out.reverse()
  // Склад, відсунутий праворуч довгим сусідом: почнеться на продовженні ліги не може, коли її початок вільний.
  const idx = new Map<Chord, number>()
  notes.forEach((nt, q) => idx.set(nt, q))
  for (let q = 1; q < res.length; q++) {
    const [pn, , , pg] = res[q - 1]
    const [sn, st, sh, sg] = res[q]
    const js = idx.get(sn)
    const jp = idx.get(pn)
    if (js === undefined || jp === undefined || js - 1 <= jp || !sg.length || !sylHasGlyphs(sg[0]) || !pg.length || !sylHasGlyphs(pg[pg.length - 1])) continue
    const n1 = notes[js - 1]
    if (!(sn.heads.length && sn.heads.every((h) => h.tie_src !== null && n1.heads.some((h1) => h.tie_src === h1)))) continue
    const x0 = sg[0].x0
    const w = sg[sg.length - 1].x1 - x0
    const px1 = pg[pg.length - 1].x1
    if (x0 - px1 < 0.6 * sp && n1.x - w / 2 < px1 && x0 < (n1.x + sn.x) / 2) res[q] = [n1, st, sh, asGroup([...sg], true)]
  }
  return [res, free]
}

/** У складу є знаки (склад із друку, а не шматок розрізаного слова): Python «grp[0].get('glyphs')». */
export function sylHasGlyphs(s: Syl): boolean {
  return !!s.glyphs && s.glyphs.length > 0
}

/** Скільки нот під рядком слів лишилось без складу — не рахуючи продовжень ліг і нот під лігою розспіву. */
export function bareNotes(got: Got[], notes: Chord[]): number {
  const idx = new Map<Chord, number>()
  notes.forEach((n, q) => idx.set(n, q))
  const js = got.map((g) => idx.get(g[0])).filter((x): x is number => x !== undefined)
  if (!js.length) return 0
  const have = new Set(js)
  let miss = 0
  let depth = 0
  for (let q = Math.min(...js); q <= Math.max(...js); q++) {
    const n = notes[q]
    const under = depth > 0
    depth = Math.max(0, depth + n.slur_start - n.slur_end)
    const tied = n.heads.length > 0 && n.heads.every((h) => h.tie_src !== null)
    if (!have.has(q) && !tied && !under) miss++
  }
  return miss
}

/** Наскільки склад стоїть осторонь від своєї ноти (для слова на кількох нотах — не міряється). */
export function dev(note: Chord, grp: Syl[]): number {
  if (!grp.length || !sylHasGlyphs(grp[0])) return 0.0
  if (grp.length === 1) {
    const se = note.span_end
    if (se !== undefined && note.x <= grp[0].cx && grp[0].cx <= se) return 0.0 // над серединою ліги нота-початок
    return Math.abs(grp[0].cx - note.x)
  }
  return Math.min(
    Math.abs((grp[0].x0 + grp[grp.length - 1].x1) / 2 - note.x),
    Math.abs(((grp[0].c0 ?? grp[0].x0) + (grp[grp.length - 1].c1 ?? grp[grp.length - 1].x1)) / 2 - note.x),
    Math.abs(coreCx(grp) - note.x),
  )
}

export { Chord }
