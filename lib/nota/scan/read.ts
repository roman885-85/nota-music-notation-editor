/**
 * Повне читання файлу сканером (tools/scan/run.py: read, credits): PDF → документ Nota й звіт (зауваження, замітки,
 * відомості, залишок). «Чисто» — немає ні зауважень, ні залишку: лише такий твір можна брати без перевірки очима.
 */
import type { NDoc } from "./doc-util"
import { build } from "./export"
import { FontLabeler, loadFontPage } from "./fontpage"
import { Counter } from "./geom"
import { placeLyrics } from "./lyrics"
import { place as placeMarks } from "./marks"
import { cueRest, leftovers, navigation, normalizeVoltas } from "./marks-nav"
import { Chord, useStyle } from "./music"
import type { Meta } from "./marks-text"
import { type G, Labeler, loadPage } from "./page"
import { type DocumentProxy, type GlyphFix, glyphFixMap, type PdfFile, type PdfJsLike, readPdf, type Sym, toFileShapes, toFontFile } from "./pdf-shapes"
import { pyRe, strip } from "./py"
import type { System } from "./score"
import { NOTES, readFile } from "./score"
import { CYR_ONLY, LAT_ONLY } from "./text"
import { cyrWord, fixWords, type Speller, TWINS } from "./wordfix"

// Після скорочення з крапкою ім'я буває набране впритул («сл.Сухина З.»): роздільник не обов'язковий.
const SEP = "(?:[:\\s]+|(?<=\\.))"
const ROLES: [RegExp, string[]][] = [
  [new RegExp("^(слова и музыка|музыка и слова|слова и мелодия|мелодия и слова|текст и музыка|обработка текста и музыка|слова и муз\\.?|сл\\.?\\s?и\\s?муз\\.?)" + SEP + "(.+)$", "iu"), ["lyricist", "composer"]],
  [new RegExp("^(авторский перевод|русский текст|украинский текст|український текст|перевод|пер\\.|переклад)" + SEP + "(.+)$", "iu"), ["translator"]],
  [new RegExp("^(обработка|обр\\.|переложение|перелож\\.|гармонизация|гарм\\.|аранжировка|инструментовка|инстр\\.|ф-п\\.?|фортепиано|аккомпанемент)" + SEP + "(.+)$", "iu"), ["arranger"]],
  [new RegExp("^(слова|сл\\.|стихи|текст)" + SEP + "(.+)$", "iu"), ["lyricist"]],
  [new RegExp("^(музыка|муз\\.|мелодия)" + SEP + "(.+)$", "iu"), ["composer"]],
]
// «Клочкова Л.» — ініціал після прізвища
const NAME_RE = /[А-ЯЁA-ZІЇЄΑ-Ω]\.\s?[А-ЯЁA-ZІЇЄа-яёіїєÀ-ɏΑ-Ω]|^([А-ЯЁA-ZІЇЄ]\.\s?){2,3}$|^(народная|народна|автор неизвестен)|^[А-ЯЁІЇЄа-яёіїє]{3,}\s+[А-ЯЁІЇЄа-яёіїє]\.(\s?[А-ЯЁІЇЄа-яёіїє]\.)?$/iu

// Автор, підписаний повним ім'ям без ініціалів: ім'я впізнається за переліком.
const FIRST_NAMES = new Set(
  `александр алексей анатолий андрей антон аркадий артем артур богдан борис вадим валентин валерий василий
виктор виталий владимир владислав вячеслав геннадий георгий григорий давид даниил денис дмитрий евгений егор иван игорь илья
иосиф кирилл константин лев леонид максим марк михаил назар никита николай олег павел петр роман руслан семен сергей
станислав степан тарас тимофей федор филипп эдуард юрий яков ярослав
олександр олексій анатолій андрій василь віктор віталій володимир геннадій георгій григорій данило дмитро євген іван ігор
ілля йосип кирило костянтин леонід микола михайло павло петро сергій юрій яків
анна алла валентина вера віра галина екатерина елена олена ирина ірина лидия лідія любовь любов людмила мария марія
надежда надія наталья наталия наталія нина ніна ольга светлана світлана татьяна тетяна юлия юлія лариса оксана тамара раиса
зинаида евгения дарья ксения виктория вікторія инна жанна алина алена марина маргарита
джон чарльз уильям вильям роберт фанни исаак айзек иоганн людвиг франц феликс вольфганг георг фридрих джозеф генри томас
джеймс эдвард питер дэвид майкл даниэль самуэль билл глория дон грэм дарлин крис мэтт пол рубен`.split(/\s+/),
)
const FULL_NAME_RE = /^([А-ЯЁІЇЄ][а-яёіїє’']+)\s+[А-ЯЁІЇЄ][а-яёіїє’'-]+$/u
// «Финская мелодия», «Народный вариант» на місці автора — відомість про музику, а не підзаголовок
const MELODY_RE = /^[А-ЯЁІЇЄ][а-яёіїє]+(ая|яя|ый|ий|ой|а|е)\s+(мелодия|мелодія|напев|наспів|вариант|варіант)$/u
function fullName(t: string): boolean {
  const mm = FULL_NAME_RE.exec(t)
  return (!!mm && FIRST_NAMES.has(mm[1].toLowerCase().replaceAll("ё", "е"))) || MELODY_RE.test(t)
}

export const TRANSP_RE = /\s(in\s+)?(B|В|Es|Еs|F|A|As)(\s|$)|^(кларнет|корнет|труб|валторн|саксофон|clarinet|cornet|trumpet|horn|sax)/iu

/**
 * Лад за назвою інструмента з аркуша партії: [шаблон, півтонів від запису до звучання]. Лише однозначне: кларнет, корнет і труба в B — −2;
 * кларнет в A — −3; валторна в F — −7; тенор і баритон в B (ключ скрипковий — духовий «тенор», не голос) — −14; альтовий ріжок в Es — −9.
 * Назви, яких тут нема (і всі, у кого ключ басовий: там запис — концертний), лишаються в зауваженні «лад не переведено».
 * Перенос TRANSP_MAP / instrument_transpose з tools/scan/run.py.
 */
const TRANSP_MAP: [RegExp, number][] = [
  [/^(кларнет\p{L}*|корнет\p{L}*|труб\p{L}*|clarinet|cornet|trumpet)\s+(in\s+)?(B|В|Bb)(\s|$)/iu, -2],
  [/^(кларнет\p{L}*|clarinet)\s+(in\s+)?(A|А)(\s|$)/iu, -3],
  [/^(валторн\p{L}*|horn)\s+(in\s+)?(F|Ф)(\s|$)/iu, -7],
  [/^(тенор\p{L}*|баритон\p{L}*)\s+(in\s+)?(B|В|Bb)(\s|$)/iu, -14],
  [/^(альт\p{L}*)\s+(in\s+)?(Es|Еs|Eb|Е♭)(\s|$)/iu, -9],
]
function instrumentTranspose(ins: string, clef: string | undefined): number | null {
  if (clef !== "G") return null
  for (const [rx, n] of TRANSP_MAP) if (rx.test(ins)) return n
  return null
}

// місце й час написання під ім'ям автора («г. Алматы», «21 ноября 2005 г.») — не ім'я
const PLACE_RE = /(^|[\s.,])(г\.|город|пос\.)\s?[А-ЯЁІЇЄ][а-яёіїє]+/u
const DATE_RE = pyRe("\\b(19|20)\\d{2}\\s?(г\\.?|год|р\\.?)?\\s*$|(январ|феврал|март|апрел|июн|июл|август|сентябр|октябр|ноябр|декабр)[а-я]*\\s+\\d{4}", "i")

const LAT_BACK: Record<string, string> = Object.fromEntries(Object.entries(TWINS).map(([k, v]) => [v, k]))
const isLat = (ch: string) => /^[A-Za-zÀ-ɏ]/u.test(ch)
const isCyr = (ch: string) => /^[Ѐ-ӿ]/u.test(ch)

/** Ім'я одним алфавітом: букви-двійники підписано за більшістю своїх слів. */
function oneScript(t: string): string {
  const lat = [...t].some((ch) => LAT_ONLY.has(ch) && ch !== "i" && ch !== "I")
  const cyr = [...t].some((ch) => CYR_ONLY.has(ch) && ch !== "і" && ch !== "І")
  if (lat && !cyr) {
    // курсивні латинські n, m, u, b у словнику підписано за кириличними словами — «п», «т», «и», «в»
    const back: Record<string, string> = { ...LAT_BACK, к: "k", п: "n", т: "m", и: "u", в: "b" }
    return [...t].map((ch) => back[ch] ?? ch).join("")
  }
  // букв, що вирішують алфавіт, немає зовсім: підписи збірника — кирилицею
  if (!lat && (cyr || /[А-Яа-яЁё]/u.test(t))) return [...t].map((ch) => TWINS[ch] ?? ch).join("")
  return t
}

const WORD_RE = /[A-Za-zÀ-ɏА-яЁёІіЇїЄєҐґ]+/gu
/** Слово, де поруч із латинською буквою без кириличного двійника стоять самі двійники, — латинське. */
function latinMixed(t: string): string {
  return t.replace(WORD_RE, (w) => {
    const lat = [...w].filter(isLat)
    const cyr = [...w].filter(isCyr)
    if (lat.length && cyr.length && lat.some((ch) => !(ch in TWINS)) && cyr.every((ch) => ch in LAT_BACK)) return [...w].map((ch) => LAT_BACK[ch] ?? ch).join("")
    return w
  })
}
/** Слова латиницею, в яких букви-двійники підписано кирилицею («Vаtеr»). */
function latinWords(t: string): string {
  let out = latinMixed(t)
  const ws = out.match(WORD_RE) ?? []
  const latw = ws.filter((w) => ![...w].some(isCyr) && [...w].some((ch) => !(ch in TWINS)))
  const cyrw = ws.filter((w) => [...w].some((ch) => isCyr(ch) && !(ch in LAT_BACK)))
  if (latw.length >= 2 && !cyrw.length) out = [...out].map((ch) => LAT_BACK[ch] ?? ch).join("")
  return out
}

/** Підписи під заголовком → відомості про твір (автор слів, музики, обробка, переклад, підзаголовок). */
export function credits(m: Record<string, any>, meta: Meta): Record<string, any> {
  const subRaw: string[] = [] // рядки підзаголовка, як їх набрано (зі знаком у кінці)
  const put = (key: string, val0: string) => {
    const raw = strip(val0)
    let val = strip(raw, " :,").replace(/\.?\s*разм\.?\s*\d+\/\d+\s*$/u, "") // «Р. Гаркнесс. разм. 6/8»
    if (key !== "subtitle") {
      val = val.replace(/(?<=[а-яёіїє])\.(?=[а-яёіїє])/gu, "") // крапка-смітинка всередині прізвища
      val = val.replace(/\s+,\s*/gu, ", ")
      val = val.replace(/(?<=[а-яёіїє]{3})\.$/u, "") // «Г.Винса.» — крапка в кінці підпису
      val = oneScript(latinMixed(val))
    } else {
      val = latinWords(val) // назва мовою оригіналу
      val = val.replace(/[A-Za-zА-Яа-яЁёІіЇїЄєҐґ]+/gu, (w) => cyrWord(w))
      // Епіграф у кілька рядків — один текст: рядок, обірваний на «:», «;», «,» чи тире, продовжується наступним.
      const prev = subRaw.length ? subRaw[subRaw.length - 1] : ""
      subRaw.push(raw)
      if (val && m[key] && prev && (":;,-–—".includes(prev.slice(-1)) || (val.startsWith("(") && !".!?…".includes(prev.slice(-1))))) {
        m[key] = m[key] + (":,".includes(prev.slice(-1)) ? prev.slice(-1) : "") + " " + val
        return
      }
    }
    if (val) m[key] = m[key] ? m[key] + ", " + val : val
  }
  for (const side of ["left", "middle", "right"]) {
    for (const tx of (meta[side] as string[] | undefined) ?? []) {
      let t = strip(tx)
      t = t.replace(/(?<![0-9])3(?=\.\s?[А-ЯЁІЇЄ]|[а-яёіїє])/gu, "З") // ініціал «З.» і «Зобенько», прочитані цифрою 3
      if ((PLACE_RE.test(t) && !/[А-ЯЁІЇЄ]\.\s?[А-ЯЁІЇЄ]/u.test(t)) || DATE_RE.test(t)) {
        put("subtitle", t)
        continue
      }
      let matched = false
      for (const [rx, keys] of ROLES) {
        const mm = rx.exec(t)
        if (mm) {
          // «Переложение Псалма 54» — не обробник: за словом ролі не ім'я, а джерело тексту
          if (/\p{Nd}/u.test(mm[2]) && !NAME_RE.test(mm[2])) put("subtitle", t)
          else for (const k of keys) put(k, mm[2])
          matched = true
          break
        }
      }
      if (matched) continue
      if (!NAME_RE.test(t) && !(side !== "middle" && fullName(t))) put("subtitle", t)
      else if (side === "middle") {
        put("lyricist", t)
        put("composer", t)
      } else put(side === "left" ? "lyricist" : "composer", t)
    }
  }
  if (meta.verses_text && meta.verses_text.length) {
    let t = (meta.verses_text as string[]).join("\n")
    t = t.replace(/ ([,.;:!?»)])/gu, "$1")
    t = t.replace(/([«(]) /gu, "$1")
    m.versesText = t
  }
  return m
}

/** Словники сканера (JSON із tools/scan/dict): векторні контури Corel, «за малюнком», знаки нотних шрифтів. */
export type ScanDicts = { corel: unknown[]; picture: unknown[]; fonts: unknown[]; pictureFix?: unknown[]; glyphFix?: unknown[] }

export type ScanReport = {
  bars: number
  systems: number
  problems: string[]
  notes: string[]
  meta: Meta
  left: [number, string | null, number, number, number, number, number][]
  info: Record<string, unknown>
  bad_bars: number
  staves: number
}

/**
 * kind — набор; leftInStaff — для каждого знака остатка: стоит ли он в нотном поле (на нотоносце и ±1,5 промежутка вокруг).
 * Неподписанный знак в нотном поле — возможно, нотный знак неизвестной формы (так в «Не унывай» диез при басовом ключе
 * без подписи оставил стан без двух диезов), а не надпись: triage.ts такое относит к нотам, не к пропущенному.
 * Лежит рядом с r, а не в нём: сверка с Python (docdump) остаток знает без этого признака.
 */
export type ScanResult = { doc: NDoc | null; r: ScanReport; kind: "corel" | "font"; leftInStaff: boolean[] }

/** Остаток знаков → «в нотном поле» (см. ScanResult). */
function leftInStaffOf(systems: System[], left: ScanReport["left"]): boolean[] {
  return left.map((l) => {
    const [pno, , , x, y, w, h] = l
    const cx = x + w / 2
    const cy = y + h / 2
    return systems.some((s) => s.page === pno && s.staves.some((st) => st.top - 1.5 * st.sp <= cy && cy <= st.bot + 1.5 * st.sp && st.x0 - 3 <= cx && cx <= st.x1 + 3))
  })
}

/**
 * Набір PDF: «font» — ноти набрано знаками нотного шрифту (Finale, Maestro — хоч би як шрифт названо у файлі), інакше
 * «corel» — кожен знак намальовано контуром. Вирішують самі знаки: чи впізнає словник нотного шрифту серед глифів
 * нотні голівки.
 */
export function detectKind(file: PdfFile, fl: FontLabeler): { kind: "corel" | "font"; heads: number } {
  const ff = toFontFile(file)
  const cls = fl.classify(ff)
  let heads = 0
  for (const p of ff.pages) {
    for (const g of p.glyphs) {
      const c = cls.get(g.key)
      if (c && c[1] && c[1].startsWith("m:head")) heads++
    }
  }
  return { kind: heads >= 4 ? "font" : "corel", heads }
}

/** Сканер із завантаженими словниками (підписувач контурів — один на всі файли). */
export class Scanner {
  private L: Labeler
  private FL: FontLabeler
  private glyphFix: Map<string, Sym>
  constructor(dicts: ScanDicts) {
    this.L = new Labeler(dicts.corel as never, dicts.picture as never, (dicts.pictureFix ?? []) as never)
    this.FL = new FontLabeler(dicts.fonts as never)
    this.glyphFix = glyphFixMap((dicts.glyphFix ?? []) as GlyphFix[])
  }

  /**
   * Повне читання PDF. kind — набір: «corel» (векторні контури), «font» (знаки нотного шрифту) чи «auto» (визначити за
   * знаками, detectKind); speller — словник
   * для розрізання злитих слів (без нього цей крок пропускається, як у Python без програми spell).
   */
  async read(pdfjs: PdfJsLike, pdf: DocumentProxy, kind0: "corel" | "font" | "auto", title: string, speller: Speller | null = null): Promise<ScanResult> {
    const file = await readPdf(pdfjs, pdf, undefined, this.glyphFix)
    const kind = kind0 === "auto" ? detectKind(file, this.FL).kind : kind0
    useStyle(kind)
    let nPages: number
    let load: (pno: number) => [G[], number]
    if (kind === "corel") {
      const fs = toFileShapes(file)
      nPages = fs.pages.length
      load = (pno) => loadPage(fs, pno, this.L)
    } else {
      const ff = toFontFile(file)
      nPages = ff.pages.length
      load = (pno) => loadFontPage(ff, pno, this.FL)
    }
    return readLoaded(nPages, load, kind, title, speller)
  }
}


/** Читання вже завантажених сторінок (run.read після score.read_file). */
export function readLoaded(nPages: number, load: (pno: number) => [G[], number], kind: "corel" | "font", title: string, speller: Speller | null): ScanResult {
  useStyle(kind)
  const { bars, systems, problems, pages } = readFile(nPages, load)
  const notes: string[] = []
  const meta: Meta = {}
  const info: Record<string, unknown> = systems.length ? placeLyrics(systems, pages, problems, notes) : {}
  if (systems.length) {
    placeMarks(systems, pages, problems, notes, meta)
    cueRest(systems, pages)
    normalizeVoltas(bars, notes)
    navigation(bars, problems, notes)
  }
  const left = systems.length ? leftovers(systems, pages) : []
  for (const b of bars) notes.push(...b.notes)
  notes.push(...NOTES)
  // Дрібні ноти — свій ритм окремих куплетів: у запис не йдуть, звучить основний ритм.
  let cueN = 0
  for (const s of systems) for (const m of s.measures) for (const evs of m.events.values()) for (const e of evs) if (e instanceof Chord && e.size <= 0.9) cueN++
  if (cueN) notes.push(`мелких нот (свой ритм отдельных куплетов) — ${cueN}: в запись не идут, звучит основной ритм`)
  let doc: NDoc | null = null
  if (systems.length && bars.length) {
    try {
      doc = build(bars, systems, credits({ title: meta.title_scan || title }, meta), problems, notes)
      notes.push(...fixWords(doc as never, speller))
      // аркуш партії: назва інструмента з кута аркуша — ім'я партії; транспонувальний інструмент звучить не так, як записаний
      const ins = meta.instrument as string | undefined
      if (ins) {
        if (doc.parts.length === 1 && !doc.parts[0].name) doc.parts[0].name = ins
        const tr = doc.parts.length === 1 ? instrumentTranspose(ins, doc.parts[0].staves?.[0]?.clef) : null
        if (tr !== null) {
          ;(doc.parts[0] as { transpose?: number }).transpose = tr
          notes.push(`лист партии транспонирующего инструмента («${ins}»): строй ${tr > 0 ? "+" : "−"}${Math.abs(tr)} полутонов — записан в партию (transpose), ноты как напечатаны, звучат ниже/выше на этот строй`)
        } else if (TRANSP_RE.test(ins)) problems.push(`лист партии транспонирующего инструмента («${ins}»): ноты записаны как напечатаны, а звучат иначе — строй инструмента в запись не переведён`)
      }
    } catch (e) {
      doc = null
      problems.push(`запись в Nota не удалась: ${[...String((e as Error)?.message ?? e)].slice(0, 140).join("")}`)
    }
  }
  const cnt = new Counter<number>()
  for (const s of systems) cnt.add(s.staves.length)
  const { other_lines: _o, unk_ci: _u, ...infoOut } = info as Record<string, unknown>
  return {
    doc,
    kind,
    leftInStaff: leftInStaffOf(systems, left),
    r: {
      bars: bars.length,
      systems: systems.length,
      problems,
      notes,
      meta,
      left,
      info: infoOut,
      bad_bars: bars.filter((b) => b.problems.length).length,
      staves: systems.length ? cnt.mostCommon(1)[0][0] : 0,
    },
  }
}
