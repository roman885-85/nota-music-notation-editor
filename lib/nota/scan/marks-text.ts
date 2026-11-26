/**
 * Знаки й написи, допоміжне (tools/scan/marks.py): слова темпу, рядок темпу, рядки шапки шрифтового набору, повернення
 * відірваних букв, апострофів і крапок ініціалів у свої рядки, непрочитані рядки шапки.
 */
import { pyRound } from "./geom"
import type { G } from "./page"
import { isAlpha, isUpper, pyRe, sorted, strip } from "./py"
import { Line, type Token } from "./text"

export type Meta = Record<string, any>

export const DYN: Record<string, string> = { "m:dyn.p": "p", "m:dyn.pp": "pp", "m:dyn.mp": "mp", "m:dyn.mf": "mf", "m:dyn.f": "f", "m:dyn.ff": "ff", "m:dyn.sf": "sf" }
export const TEMPO_WORDS = /^(ad|libitum|gioioso|vigoroso|meditamente|dolente|recitando|tranquillo|animo|moderato|animato|andante|andantino|allegro|allegretto|adagio|largo|lento|maestoso|vivo|vivace|presto|sostenuto|cantabile|espressivo|grave|tranquillo|dolce|con|moto|anima|brio|ma|non|troppo|molto|poco|piu|più|meno|mosso|tempo|di|marcia|valse|a|e|ed|assai|quasi|semplice|agitato|risoluto|pesante|energico|grazioso|comodo|rubato|religioso|solenne|largamente|appassionato|scherzando|giocoso|festivo|marciale|misterioso|doloroso|lamentoso|amoroso|affettuoso|leggiero|lugubre|pastorale|spirito|spiritoso|sentimento|fuoco|dolore|tenerezza|espressione|energia|calore)$/iu

// темп словами російською й українською (у шрифтовому наборі — і перекладом у дужках: «Moderato [Умеренно]»)
const TEMPO_SLAV = /^(умеренно|спокойно|спеша|неспешно|неторопливо|медленно|протяжно|живо|оживл[её]нно|подвижно|скоро|быстро|бодро|радостно|торжественно|величественно|величаво|широко|напевно|певуче|сдержанно|весело|нежно|задушевно|проникновенно|воодушевл[её]нно|воодушевлением|вдохновенно|выразительно|светло|легко|решительно|энергично|маршеобразно|свободно|тихо|мягко|ласково|молитвенно|благоговейно|сосредоточенно|взволнованно|чувством|движением|подъ[её]мом|душой|темпе|марша|вальса|довольно|очень|слишком|не|с|со|в|и|помірно|спокійно|поспішаючи|повільно|жваво|рухливо|швидко|бадьоро|радісно|урочисто|велично|наспівно|стримано|ніжно|проникливо|піднесено|піднесенням|почуттям|виразно|світло|рішуче|енергійно|вільно|м.яко|лагідно|молитовно|благоговійно|зосереджено|схвильовано|рухом|дуже|надто|натхненно|з|із|і|й|та|грозно|темп|прежний|первоначальный|1|i|ii)$/iu

// вказівка виконавцю над станом («после третьего куплета», «для окончания», «на припев») — написом у такту
export const DIRECTION_RE = pyRe("(куплет|припев|приспів|окончан|закінчен|повтор|реприз|исполня|викону|\\d\\s?к\\.|\\d\\s?раза?\\b|вступлен|проигрыш|програш|\\bконец\\b|\\bкінець\\b|\\bна коду\\b|последн|останн|\\bвместо\\b|\\bзамість\\b)", "i")

export const REMARK = /^((poco|molto|più|piu|meno|un|sempre|subito|e|a|al|ma|non|con|senza|p|pp|mp|mf|f|ff)\.? ?)*(rit|riten|ritard|rall|accel|cresc|dim|decresc|tempo|a tempo|rubato|espress|espr|marc|legato|ten|div|unis|animando|calando|solo|soli|tutti|bar|sop|alt|bas|sp|coro|duet|duo|trio|соло|хор|все|дуэт|трио|жен|муж|дети|dolce|morendo|smorz|allarg|string|sost|cantabile|fine|coda|sim|simile|ad lib|ad libitum|tempo i|l\.v|m\.d|m\.s)[a-zа-я]*\.?( [a-zà-üа-я.]+)*$/iu

// назва інструмента на аркуші партії («Кларнет B I», «Альты Es I II», «Флейта») — у лівому верхньому куті аркуша
export const INSTR_RE = /^(флейт|гобо|кларнет|фагот|саксофон|валторн|труб|корнет|тромбон|туб|альт|тенор|баритон|бас|скрипк|виолончел|контрабас|фортепиано|рояль|орган|гитар|домр|балалайк|баян|аккордеон|ударн|литавр|violin|viol|cello|flut|oboe|clarinet|trumpet|horn|trombon|tuba|piano|organ|guitar)[а-яіїєёa-z]*(\s+(in\s+)?(B|В|Es|Еs|F|A|As))?(\s+[IVІ1-4]+([\s,и]+[IVІ1-4]+)*)?\.?$/iu

const cpLen = (s: string) => [...s].length
const firstUpper = (s: string) => isUpper([...s].slice(0, 1).join(""))

/** Напис темпу: «Moderato», «Moderato [Умеренно]», «Торжественно М=50» → [текст, удари за хвилину чи null]; інакше null. */
export function tempoLine(tx: string): [string, number | null] | null {
  let t = strip(tx)
  const mm = /[MМ]\s?\.?\s?[MМ]?\s?\.?\s?=\s?([0-9]{2,3})/u.exec(t)
  if (mm) t = strip(t.slice(0, mm.index) + t.slice(mm.index + mm[0].length))
  const bpm = mm ? parseInt(mm[1], 10) : null
  const ws = t.split(/[\s\[\]()«»,.;:]+/u).filter((w) => w)
  if (!ws.length) return mm ? ["", bpm] : null
  // «Semplice [Просто]», «Con anima [Сердечно]»: італійська назва темпу з перекладом у дужках — темп, хоч би яким
  // словом його перекладено
  const br = /^([^\[(]+?)\s*[\[(][^\])]+[\])]$/u.exec(t)
  if (br) {
    const w0 = br[1].split(/[\s,.;:]+/u).filter((w) => w)
    if (w0.length && w0.every((w) => TEMPO_WORDS.test(w)) && w0.some((w) => cpLen(w) > 3) && firstUpper(w0[0])) return [strip(t, " ,.;:"), bpm]
  }
  if (ws.every((w) => TEMPO_WORDS.test(w) || TEMPO_SLAV.test(w)) && ws.some((w) => cpLen(w) > 3) && firstUpper(ws[0])) return [strip(t, " ,.;:"), bpm]
  return null
}

/**
 * Рядок шапки з непрочитаним знаком: у відомості про твір він не йде, але у звіті лишається — разом із класами
 * непрочитаних знаків.
 */
export function unread(meta: Meta, lns: Line[], tx: string) {
  tx = tx.replaceAll("�", "?")
  ;(meta.unread ??= []).push(tx)
  const ci: unknown[] = (meta.unread_ci ??= [])
  for (const ln of lns) for (const g of ln.glyphs) if (!(g.lab ?? "").startsWith("t:") && g.lab !== "r:h" && g.ci !== null && g.ci !== undefined && g.ci >= 0) ci.push([Math.trunc(g.ci), g.lab, tx])
}

const LETTER = /[\p{L}\p{Nl}\p{No}]/u // [^\W\d_] у Python

/**
 * Шматки рядка за шрифтом: [слова шматка, x його початку]. Шрифт літери відомий лише в шрифтовому наборі; без нього
 * рядок — один шматок. У першого шматка початок — початок усього рядка.
 */
export function fontRuns(toks: Token[], x0: number): [Token[], number][] {
  const fam = (t: Token) => ((t.glyphs[0].extra ?? {}) as Record<string, unknown>).font ?? null
  const runs: [Token[], number, unknown][] = []
  for (const t of toks) {
    const f = fam(t)
    const last = runs[runs.length - 1]
    if (last && (f === null || last[2] === null || f === last[2] || !LETTER.test(t.text()))) last[0].push(t)
    else runs.push([[t], t.x0, f])
  }
  return runs.map((r, i) => [r[0], i === 0 ? x0 : r[1]])
}

const known = (g: G) => !!g.extra && "by" in g.extra
const by = (g: G) => g.extra!.by as number
const fsOf = (g: G) => g.extra!.fs as number

/** Рядки шапки шрифтового набору заново — за справжньою базовою лінією й кеглем букв. */
export function fontLines(head: Line[]): Line[] {
  const gs = head.flatMap((ln) => ln.glyphs.filter(known))
  if (!gs.length) return head
  const sizes = new Map<number, G[]>()
  for (const g of gs) {
    const k = pyRound(fsOf(g) * 2)
    if (!sizes.has(k)) sizes.set(k, [])
    sizes.get(k)!.push(g)
  }
  const runs: G[][] = []
  for (const gl0 of sizes.values()) {
    const gl = sorted(gl0, (g) => [by(g), g.x0])
    const rows: G[][] = [[gl[0]]]
    for (const g of gl.slice(1)) {
      if (by(g) - by(rows[rows.length - 1][0]) > 0.5) rows.push([g])
      else rows[rows.length - 1].push(g)
    }
    for (const row0 of rows) {
      const row = sorted(row0, (g) => g.x0)
      let run = [row[0]]
      let right = row[0].x1
      for (const g of row.slice(1)) {
        if (g.x0 - right > 60) {
          runs.push(run)
          run = [g]
        } else run.push(g)
        right = Math.max(right, g.x1)
      }
      runs.push(run)
    }
  }
  const out: Line[] = []
  for (const run of runs) {
    const ln = new Line(by(run[0]), run)
    ln.fs = fsOf(run[0])
    ln.split(null, true)
    out.push(ln)
  }
  for (const old of head) {
    const rest = old.glyphs.filter((g) => !known(g))
    if (rest.length) {
      const ln = new Line(old.base, rest)
      ln.fs = 0.0
      ln.split(null, true)
      out.push(ln)
    }
  }
  return sorted(out, (l) => [l.base, l.x0])
}

const isLetterLab = (g: G) => (g.lab ?? "").startsWith("t:") && isAlpha(g.lab!.slice(2))

/** Буква з хвостом, що випала з рядка шапки (векторне видання), повертається в рядок, у просвіт якого вона стає. */
export function absorbOrphans(head: Line[]): Line[] {
  const lone = head.filter((ln) => ln.glyphs.length === 1 && isLetterLab(ln.glyphs[0]))
  if (!lone.length) return head
  const out = head.filter((ln) => !lone.includes(ln))
  for (const o of lone) {
    const g = o.glyphs[0]
    let best: [number, Line] | null = null
    for (const ln of out) {
      if (!(ln.top - 1.0 <= g.y0 && g.y0 <= ln.base - 0.3 * ln.xh && 0 < g.y1 - ln.base && g.y1 - ln.base < 0.6 * g.h)) continue
      if (ln.glyphs.some((t) => Math.min(g.x1, t.x1) - Math.max(g.x0, t.x0) > 0.35 * g.w)) continue // хвіст «у» заходить під сусідню букву — це не накладання
      const d = Math.min(...ln.glyphs.map((t) => Math.min(Math.abs(t.x0 - g.x1), Math.abs(g.x0 - t.x1))))
      if (d < 0.6 * ln.xh && (best === null || d < best[0])) best = [d, ln]
    }
    if (best === null) {
      out.push(o)
      continue
    }
    const ln = best[1]
    const nw = new Line(ln.base, [...ln.glyphs, g])
    nw.split()
    out[out.indexOf(ln)] = nw
  }
  return sorted(out, (l) => [l.base, l.x0])
}

/** Апостроф (кома, набрана біля верху букв), що утворив свій «рядок», повертається в рядок під ним. */
export function joinApostrophes(head: Line[]): Line[] {
  const frag = head.filter((ln) => ln.glyphs.every((g) => g.lab === "t:,"))
  if (!frag.length) return head
  const out = head.filter((ln) => !frag.includes(ln))
  for (const o of frag) {
    const host = out.filter((l) => l.glyphs.length >= 3 && o.x0 >= l.x0 - 1 && o.x1 <= l.x1 + 1 && l.base - 1.6 * l.xh <= o.base && o.base <= l.base - 0.3 * l.xh)
    if (!host.length) {
      out.push(o)
      continue
    }
    let ln = host[0]
    for (const l of host) if (l.base - o.base < ln.base - o.base) ln = l
    const nw = new Line(ln.base, [...ln.glyphs, ...o.glyphs])
    nw.split()
    out[out.indexOf(ln)] = nw
  }
  return sorted(out, (l) => [l.base, l.x0])
}

/** Крапка ініціала, що пішла в рядок нижче, повертається до букви, за якою стоїть. */
export function liftDots(head: Line[]): Line[] {
  let moved = false
  for (const lb of head) {
    for (const d of lb.glyphs.filter((g) => g.lab === "t:.")) {
      if (Math.abs(d.y1 - lb.base) <= 3.0) continue
      for (const la of head) {
        if (la === lb) continue
        if (la.glyphs.some((t) => isLetterLab(t) && -0.3 <= d.x0 - t.x1 && d.x0 - t.x1 < 0.6 * la.xh && Math.abs(d.y1 - t.y1) <= 0.8)) {
          lb.glyphs.splice(lb.glyphs.indexOf(d), 1)
          la.glyphs.push(d)
          moved = true
          break
        }
      }
    }
  }
  if (!moved) return head
  const out: Line[] = []
  for (const ln of head) {
    if (!ln.glyphs.length) continue
    const nw = new Line(ln.base, ln.glyphs)
    nw.split()
    out.push(nw)
  }
  return sorted(out, (l) => [l.base, l.x0])
}
