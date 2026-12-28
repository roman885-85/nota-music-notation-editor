/**
 * Оригінал із текстового шару PDF — слова й ноти так, як їх надруковано у виданні.
 *
 * Ноти «Братства» й більшість інших набрано в нотних програмах (Finale, Sibelius,
 * MuseScore): у такому PDF слова під нотами — справжній текст зі шрифтом і
 * координатами кожної літери, а нотні знаки — окремими «музичними» шрифтами. Розпізнавання
 * (Audiveris + Tesseract) читає слова з картинки й помиляється («ьі» замість «ы»,
 * «Хлс-ба» замість «хле-ба»), а тут вони є без помилок. Звідси ж — скільки надруковано
 * голівок нот і які підписи в нотоносців. lib/nota/original-check.ts звіряє з цим розпізнане.
 *
 * Читаємо через pdfjs-dist (Apache-2.0), лише текст — без малювання. Скан (картинка без
 * текстового шару) дає порожній результат: звіряти нема з чим.
 */

export type PdfSyllable = {
  /** Сторінка (з 1). */
  page: number
  /** Рядок слів на сторінці — згори донизу (з 0). */
  row: number
  /** Склад — як надруковано, без дефіса й розділових знаків після нього. */
  text: string
  /** Після складу — дефіс (слово продовжується). */
  hyphen: boolean
  /** Розділові знаки після складу («,», «;», «.»…), порожньо — немає. */
  punct: string
  x: number
  y: number
}

export type PdfOriginal = {
  syllables: PdfSyllable[]
  /**
   * Підписи нотоносців першої системи згори донизу («Soprano», «Bass»; два рядки біля
   * одного нотоносця — «Soprano Alto»). Порожньо, якщо підписів немає.
   */
  staffLabels: string[]
  /** Скільки літер узагалі в текстовому шарі (0 — скан). */
  letters: number
  /**
   * Нотний PDF (нотні знаки текстом), у якому немає жодного рядка слів — лише ремарки
   * («pizz.», «sim.»): інструментальний твір. Усе, що розпізнавання прочитало як слова, — сміття.
   */
  noLyrics: boolean
  /**
   * Скільки надруковано голівок нот (кожна нота акорду окремо), якщо нотний шрифт
   * відомий (Finale: «œ», «˙», «w»; SMuFL — Bravura, Leland, Finale Maestro); 0 — невідомо.
   */
  noteHeads: number
  /**
   * Розміри такту, надруковані нотним шрифтом, у порядку читання (сторінка, система згори, зліва
   * направо): «3/4», «12/8», «4/4» (знак «c»), «2/2» («C», «¢»). Той самий розмір на кількох
   * нотоносцях однієї системи — один раз. Порожньо — невідомо (скан, інший шрифт).
   */
  times?: { page: number; y: number; x: number; text: string }[]
  /**
   * Розмір на початку твору (перша сторінка, верхня система) — лише коли знайдено саме там; інакше
   * невідомо (перший знайдений розмір може стояти посеред твору).
   */
  startTime?: string
}

type Glyph = { page: number; ch: string; x: number; y: number; w: number; size: number; font: string }

/**
 * Розміри такту з нотного шрифту: цифри чисельника над цифрами знаменника на тій самій висоті
 * по x (±4), на 5–16 одиниць вище; «c» — 4/4, «C» чи «¢» — 2/2. Цифри без пари (тріоль,
 * аплікатура) — не розмір, «1/1» теж. Одиночна «C» посеред сторінки — не розмір (у кількох PDF
 * вона трапляється в нотному шрифті десь-інде: «Душа, как птица» — «2/2» на x 218 і 239 при
 * справжньому 12/8), тож «c» чи «C» — лише біля початку системи (не далі 130 від найлівішого
 * нотного знака сторінки) або кілька однакових одна під одною (нотоносці однієї системи).
 * Перевірено 30.09: «Грешных всех…» — 3/4, далі 12/8 на третій системі; «Когда бушует жизнь» —
 * 12/8 (Audiveris прочитав 4/4); «Царь славы» — «c» на кожному нотоносці.
 */
function timeSignatures(glyphs: Glyph[], musicFont: Set<string>): { page: number; y: number; x: number; text: string }[] {
  // Цифри, що стоять поруч, — одне число («12»).
  const runs: { page: number; x: number; y: number; text: string }[] = []
  const sorted = glyphs.filter((g) => musicFont.has(g.font) && /[0-9cC¢]/.test(g.ch)).sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)
  for (const g of sorted) {
    const last = runs[runs.length - 1]
    if (last && /[0-9]/.test(g.ch) && /^[0-9]+$/.test(last.text) && last.page === g.page && Math.abs(last.y - g.y) < 1 && g.x - last.x < g.size * 0.9 * last.text.length) last.text += g.ch
    else runs.push({ page: g.page, x: g.x, y: g.y, text: g.ch })
  }
  const used = new Set<number>()
  const out: { page: number; y: number; x: number; text: string }[] = []
  const left = new Map<number, number>()
  for (const g of glyphs) if (musicFont.has(g.font) && g.ch.trim()) left.set(g.page, Math.min(left.get(g.page) ?? Infinity, g.x))
  runs.forEach((top, i) => {
    if (used.has(i)) return
    if (/^[cC¢]$/.test(top.text)) {
      const nearStart = top.x - (left.get(top.page) ?? 0) <= 130
      const stacked = runs.some((o, k) => k !== i && o.page === top.page && o.text === top.text && Math.abs(o.x - top.x) <= 3 && Math.abs(o.y - top.y) > 5)
      if (nearStart || stacked) out.push({ page: top.page, y: top.y, x: top.x, text: top.text === "c" ? "4/4" : "2/2" })
      return
    }
    if (!/^[0-9]+$/.test(top.text)) return
    const j = runs.findIndex((b, k) => k !== i && !used.has(k) && b.page === top.page && /^[0-9]+$/.test(b.text) && Math.abs(b.x + (b.text.length * 2) - (top.x + top.text.length * 2)) <= 4 && top.y - b.y >= 5 && top.y - b.y <= 16)
    if (j < 0) return
    const [num, den] = [Number(top.text), Number(runs[j].text)]
    if (!(num >= 2 && num <= 16 && [2, 4, 8, 16].includes(den))) return
    used.add(i)
    used.add(j)
    out.push({ page: top.page, y: top.y, x: top.x, text: `${num}/${den}` })
  })
  // Той самий розмір на нотоносцях однієї системи (x той самий) — один раз.
  out.sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)
  return out.filter((t, k) => !out.slice(0, k).some((o) => o.page === t.page && o.text === t.text && Math.abs(o.x - t.x) <= 4 && o.y - t.y < 400))
}

const LETTER = /[A-Za-zА-Яа-яЁёІіЇїЄєҐґ]/
const CYR = /[А-Яа-яЁёІіЇїЄєҐґ]/
/** Звичайні знаки тексту: літери, цифри, розділові. Нотні шрифти здебільшого не з них. */
const ORDINARY = /[A-Za-zА-Яа-яЁёІіЇїЄєҐґ0-9\-–‐,.;:!?()«»"'’…=\/]/
/**
 * Динаміка, темп, повтори, прийоми гри й назви розділів тим самим шрифтом — не слова. Без цього
 * інструментальна п'єса з «Moderato Fine D’al segno al Fine» чи «Вариация II» вважалась піснею
 * (три «слова» в рядку), і звірка слів сміття розпізнавання з ремарками давала 0 % (30.09).
 * Римські номери («II», «IX» — варіації, голоси) теж, крім одиночного «I» — це й англійське «I».
 * «a2» — оркестрове «грають обидва» (духовий оркестр «Возрадуйся, душа»: 47 таких «складів»).
 */
const DYNAMICS =
  /^(p{1,3}|f{1,3}|mp|mf|sfz?|fp|cresc|decresc|dim|rit|ritard|rall|accel|a tempo|tempo|poco|molto|subito|moderato|allegro|allegretto|andante|andantino|adagio|largo|lento|presto|vivace|maestoso|grave|sostenuto|tranquillo|dolce|cantabile|espress|espressivo|legato|staccato|marcato|mosso|moto|doloroso|agitato|animato|giocoso|grazioso|leggiero|pesante|rubato|semplice|tenuto|risoluto|sempre|simile|sim|più|piu|meno|con|senza|sord|pizz|arco|unis|div|tutti|soli|solo|fine|coda|segno|capo|dal|d’al|d'al|al|da|d\.c|d\.s|attacca|loco|вариация|варіація|вар|кода|припев|приспів|куплет|умеренно|помірно|медленно|повільно|быстро|швидко|оживленно|спокойно|спокійно|торжественно|урочисто|сдержанно|[ivxlc]{2,}|v|x|a ?[1-4])\.?$/i
/**
 * Голівки нот у шрифтах Finale (Maestro, Petrucci, Engraver) і Sibelius (Opus): чорна «œ»,
 * половинна «˙», ціла «w». У PDF без таблиці Unicode ті самі байти читаються як Latin-1:
 * чорна — «Ï», половинна — «ú». У частині PDF Finale чорна голівка зі штилем угору — «ˆ»
 * (30.09, картинкою: «Ангелы воспели», труба й валторна): з нею голівок 241 = розпізнано 241,
 * без неї 174; у збірнику «Произведений для детей» — −6 % замість +47 %. Інших «ˆ» у нотних
 * шрифтах сайту немає (перевірено всі PDF).
 */
const HEADS = new Set(["œ", "˙", "w", "Ï", "ú", "ˆ"])
/**
 * Sibelius (шрифт Opus): чорні голівки — «Ï» і «ö», лінії нотоносця — «=». Без «ö» звірка бачила
 * половину голівок. «È» — НЕ голівка: це шматок штиля (нульова ширина, стовпчик від голівки з кроком
 * в один проміжок нотоносця — 30.09, «Царь славы»: у голівки соль «Ï» на 711,1, під нею «È» на 711,1,
 * 706,9, 702,7 — штиль униз). 29.09 «È» порахували голівкою (на картинці стовпчик починається саме
 * на голівці) — і оркестрові партитури «загубили 60 % нот», хоч розпізнавання знайшло 95–99 %
 * («Царь славы»: голівок 2396, розпізнано 2265; «В часы тревог»: 2524 і 2504). Рахуємо лише в
 * шрифті з «підписом» Opus.
 */
const OPUS_HEADS = new Set(["ö"])
/**
 * Кирилиця в старих PDF без таблиці Unicode: байти cp1251 читаються як Latin-1 («î» — «о»,
 * «à» — «а», «ñ» — «с»). Тут — cp1251 для байтів 0xA0–0xFF.
 */
const CP1251 = "\u00a0ЎўЈ¤Ґ¦§Ё©Є«¬\u00ad®Ї°±Ііґµ¶·ё№є»јЅѕїАБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмнопрстуфхцчшщъыьэюя"
/** Найчастіші літери російського й українського тексту — за ними видно, що перекодоване стало словами. */
const COMMON_CYR = /[оеаинтсрвлі]/
/** SMuFL: голівки нот U+E0A0–U+E0FF (U+E0A2 ціла, U+E0A3 половинна, U+E0A4 чорна…). */
const isSmuflHead = (ch: string) => {
  const c = ch.codePointAt(0) ?? 0
  return c >= 0xe0a0 && c <= 0xe0ff
}

/** Порожній результат — скан або PDF без тексту. */
const EMPTY: PdfOriginal = { syllables: [], staffLabels: [], letters: 0, noteHeads: 0, noLyrics: false }

export async function pdfOriginal(data: ArrayBuffer | Uint8Array, opts: { maxPages?: number } = {}): Promise<PdfOriginal> {
  let pdfjs: typeof import("pdfjs-dist/legacy/build/pdf.mjs")
  try {
    pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs")
  } catch {
    return EMPTY
  }
  const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data.slice(0))
  // isEvalSupported знають лише версії pdf.js до 6-ї (далі eval у ній немає взагалі).
  const options = { data: bytes, isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 }
  const task = pdfjs.getDocument(options)
  const doc = await task.promise
  const glyphs: Glyph[] = []
  const pages = Math.min(doc.numPages, opts.maxPages ?? 40)
  try {
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p)
      const tc = await page.getTextContent()
      for (const it of tc.items) {
        if (!("str" in it) || !it.str) continue
        const [a, b, c, d, e, f] = it.transform as number[]
        const size = Math.hypot(c, d) || Math.hypot(a, b)
        // Здебільшого pdfjs дає по літері; якщо шматок довший — ділимо ширину порівну.
        const chars = [...it.str]
        const step = chars.length ? (it.width || size * 0.5 * chars.length) / chars.length : 0
        chars.forEach((ch, i) => glyphs.push({ page: p, ch, x: e + i * step, y: f, w: step, size, font: it.fontName }))
      }
    }
  } finally {
    await task.destroy()
  }
  decodeCp1251(glyphs)
  const letters = glyphs.filter((g) => LETTER.test(g.ch)).length

  const byFont = new Map<string, Glyph[]>()
  for (const g of glyphs) {
    const list = byFont.get(g.font)
    if (list) list.push(g)
    else byFont.set(g.font, [g])
  }
  // Нотний шрифт за «підписом»: відрізки ліній нотоносця «=» і голівки. Такий шрифт не текстовий,
  // хоч би скільки в ньому «літер»: у Sibelius штилі й тактові риски — «l», часто парами «ll», і
  // перевірка «літери складаються в слова» робила нотний шрифт текстовим (30.09, «Казнили Христа»:
  // голівок 0, а «слова» — «ÏÈÈÈJÈÈ», «=====ll»; звірка слів — 0 % збігів).
  const signed = new Set<string>()
  for (const [font, list] of byFont) {
    let lines = 0
    let heads = 0
    for (const g of list) {
      if (g.ch === "=") lines++
      else if (HEADS.has(g.ch) || OPUS_HEADS.has(g.ch)) heads++
    }
    if (lines >= 20 && heads >= 10) signed.add(font)
  }
  // Текстові шрифти — ті, у яких літери складаються в слова. У нотних шрифтах літери
  // («q», «h», «w» — ноти для позначок темпу й голівок) стоять поодинці.
  const textFont = new Set<string>()
  for (const [font, list] of byFont) {
    if (signed.has(font)) continue
    let total = 0
    let inWords = 0
    for (const row of rowsOf(list)) {
      for (const t of tokensOf(row)) {
        const n = [...t.text].filter((ch) => LETTER.test(ch)).length
        total += n
        if (n >= 2) inWords += n
      }
    }
    if (total >= 4 && inWords >= total * 0.4) textFont.add(font)
  }
  // Нотні шрифти: не текстові, зі знаками в кількості нот і здебільшого не зі звичайних
  // літер, цифр і розділових знаків (шрифт підписів «S», «B» і дефісів між складами — не нотний).
  const musicFont = new Set(
    [...byFont]
      .filter(([font, list]) => {
        if (textFont.has(font)) return false
        if (signed.has(font)) return true
        const visible = list.filter((g) => g.ch.trim())
        return visible.length >= 20 && visible.filter((g) => ORDINARY.test(g.ch)).length < visible.length * 0.5
      })
      .map(([font]) => font),
  )

  // Голівки — лише в нотному шрифті, де вони серед найчастіших знаків (так і має бути в нотах);
  // де ні — шрифт невідомий, і рахунок був би випадковим.
  let noteHeads = 0
  for (const font of musicFont) {
    const count = new Map<string, number>()
    for (const g of byFont.get(font)!) if (g.ch.trim()) count.set(g.ch, (count.get(g.ch) ?? 0) + 1)
    const top = [...count].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([ch]) => ch)
    const opus = top.includes("=") || top.includes("Ï")
    if (!top.some((ch) => HEADS.has(ch) || (opus && OPUS_HEADS.has(ch)))) continue
    for (const [ch, n] of count) if (HEADS.has(ch) || (opus && OPUS_HEADS.has(ch))) noteHeads += n
  }
  for (const g of glyphs) if (isSmuflHead(g.ch)) noteHeads++
  if (letters < 8) return { ...EMPTY, letters, noteHeads }

  // Шрифт слів — текстовий шрифт із найбільшою кількістю літер (кирилиця важить більше).
  // Інші текстові шрифти того ж кеглю — теж слова (куплет курсивом, приспів іншим шрифтом).
  let lyricFont = ""
  let best = 0
  for (const font of textFont) {
    const list = byFont.get(font)!
    const w = list.filter((g) => LETTER.test(g.ch)).length + 2 * list.filter((g) => CYR.test(g.ch)).length
    if (w > best) {
      best = w
      lyricFont = font
    }
  }
  const sizeMode = lyricFont ? modeOf(byFont.get(lyricFont)!.map((g) => Math.round(g.size * 2) / 2)) : 0
  const lyricFonts = new Set(
    [...textFont].filter((font) => {
      if (font === lyricFont) return true
      const list = byFont.get(font)!
      const mode = modeOf(list.map((g) => Math.round(g.size * 2) / 2))
      return Math.abs(mode - sizeMode) <= sizeMode * 0.15 && list.filter((g) => LETTER.test(g.ch)).length >= 20
    }),
  )

  // Шапка сторінки (назва, автори, темп) — вище за найвищий нотний знак на сторінці;
  // підписи нотоносців — лівіше за найлівіший.
  const musicTop = new Map<number, number>()
  const musicLeft = new Map<number, number>()
  for (const font of musicFont) {
    for (const g of byFont.get(font)!) {
      musicTop.set(g.page, Math.max(musicTop.get(g.page) ?? -Infinity, g.y + g.size * 0.6))
      musicLeft.set(g.page, Math.min(musicLeft.get(g.page) ?? Infinity, g.x))
    }
  }

  // Дефіси між складами й розділові знаки після них (у Finale — окремим шрифтом).
  const marks = new Map<number, Glyph[]>()
  for (const g of glyphs) {
    if (musicFont.has(g.font) || !/[-–‐,.;:!?…]/.test(g.ch)) continue
    const list = marks.get(g.page)
    if (list) list.push(g)
    else marks.set(g.page, [g])
  }

  let syllables: PdfSyllable[] = []
  /** Рядків, де хоч три склади, — справжні слова під нотами (ремарки «pizz.», «sim.» — поодинці). */
  let wordRows = 0
  /** Рядки слів: сторінка, висота, текст і скільки в ньому складів — щоб відсіяти колонтитули. */
  const found: { page: number; y: number; text: string; from: number; to: number; tokens: number }[] = []
  if (lyricFont) {
    // Кегль слів — найчастіший; заголовки, примітки й динаміка іншого кеглю — не слова.
    const body = glyphs.filter((g) => {
      if (!lyricFonts.has(g.font) || Math.abs(g.size - sizeMode) > sizeMode * 0.15) return false
      const top = musicTop.get(g.page)
      return top === undefined || g.y <= top
    })
    let rowIndex = 0
    let lastPage = 0
    for (const row of rowsOf(body)) {
      const page = row[0].page
      if (page !== lastPage) {
        rowIndex = 0
        lastPage = page
      }
      // Сторінка без жодного нотного знака (текст куплетів окремо від нот) — не під нотами.
      if (musicFont.size && !musicTop.has(page)) continue
      const left = musicLeft.get(page) ?? -Infinity
      const toks = tokensOf(row).filter((t) => t.x >= left - 2 && [...t.text].some((ch) => LETTER.test(ch)) && !DYNAMICS.test(t.text))
      // Рядок з одних «I» — номери голосів («I», «II» — друге ремарка вже прибрала), не англійське «I».
      if (!toks.length || toks.every((t) => /^I\.?$/.test(t.text))) continue
      const y = row[0].y
      const size = row[0].size
      const near = (marks.get(page) ?? []).filter((g) => Math.abs(g.y - y) <= size * 0.6)
      const from = syllables.length
      toks.forEach((t, k) => {
        const next = toks[k + 1]?.x ?? t.end + size * 6
        // Знак іншим шрифтом кернінг підсуває під кінець букви («т.» — точка на 1 pt лівіше
        // кінця «т»); знак тим самим шрифтом, що й слова, — уже в самому складі.
        const after = near.filter((g) => g.x >= t.end - size * (lyricFonts.has(g.font) ? 0.05 : 0.3) && g.x < next - size * 0.05)
        // Дефіс тим самим шрифтом, притиснутий до літер («По_че», «_му»), — межа складів.
        const parts = t.text.replace(/^[-_–‐]+/u, "").split(/[-_–‐]+(?=[\p{L}\p{N}])/u)
        parts.forEach((part, q) => {
          const own = /^([\s\S]*?[\p{L}\p{N}])([^\p{L}\p{N}]*)$/u.exec(part)
          const text = own ? own[1] : part
          const tail = (own?.[2] ?? "") + (q === parts.length - 1 ? after.map((g) => g.ch).join("") : "-")
          syllables.push({
            page,
            row: rowIndex,
            text,
            hyphen: /[-_–‐]/.test(tail),
            punct: tail.replace(/[^,.;:!?…]/g, "").slice(0, 3),
            x: t.x + ((t.end - t.x) * q) / parts.length,
            y,
          })
        })
      })
      // Лігатура-елізія (два слова на одну ноту: «В‿Гефсиманском», «к‿Отцу») — у текстовому шарі
      // Finale це «..» після першого слова (62 рази в 38 PDF «Нот», майже завжди після «в», «с»,
      // «к»). Склад — разом із наступним через «‿», як читає елізію імпорт MusicXML.
      for (let k = syllables.length - 2; k >= from; k--) {
        const cur = syllables[k]
        if (cur.punct !== ".." || cur.hyphen) continue
        const nx = syllables[k + 1]
        syllables.splice(k, 2, { ...nx, text: `${cur.text}‿${nx.text}`, x: cur.x })
      }
      found.push({ page, y, text: toks.map((t) => t.text).join(" "), from, to: syllables.length, tokens: toks.length })
      rowIndex++
    }
  }
  // Колонтитул — той самий рядок на тому самому місці трьох і більше сторінок (назва твору внизу
  // кожної сторінки оркестрової партитури «В моем сердце покой» — 9 разів, «слова» без жодного слова).
  const footer = new Set<number>()
  found.forEach((r, i) => {
    const pages = new Set(found.filter((o) => o.text === r.text && Math.abs(o.y - r.y) <= 3).map((o) => o.page))
    if (pages.size >= 3) footer.add(i)
  })
  if (footer.size) {
    const drop = new Set<number>()
    found.forEach((r, i) => {
      if (footer.has(i)) for (let k = r.from; k < r.to; k++) drop.add(k)
    })
    syllables = syllables.filter((_, k) => !drop.has(k))
  }
  wordRows = found.filter((r, i) => !footer.has(i) && r.tokens >= 3).length

  // Нотний PDF без жодного рядка слів — інструментальний твір: слів під нотами немає. Лише коли
  // всі шрифти прочитано: шрифт із сотнею знаків, що не текст, не ноти й не цифри, міг би бути
  // словами в невідомому кодуванні — тоді не знаємо.
  const unreadable = [...byFont].some(([font, list]) => {
    if (textFont.has(font) || musicFont.has(font)) return false
    const visible = list.filter((g) => g.ch.trim())
    return visible.length >= 50 && visible.filter((g) => ORDINARY.test(g.ch)).length < visible.length * 0.9
  })
  const noLyrics = !!lyricFont && !unreadable && musicFont.size > 0 && noteHeads >= 30 && wordRows < 2
  const times = timeSignatures(glyphs, musicFont)
  // Початок: перша сторінка, біля верхнього нотоносця (120: над ним буває темп нотним шрифтом) і
  // біля лівого краю системи (після ключа й знаків) — не зміна розміру посеред рядка («О смерть»:
  // перший знайдений розмір — на x 530).
  const top1 = musicTop.get(1)
  const left1 = musicLeft.get(1)
  const t0 = times[0]
  const startTime = t0 && t0.page === 1 && top1 !== undefined && top1 - t0.y <= 120 && left1 !== undefined && t0.x - left1 <= 130 ? t0.text : undefined
  return { syllables: noLyrics ? [] : syllables, noLyrics, staffLabels: firstSystemLabels(glyphs, (font) => !musicFont.has(font), musicLeft.get(1), musicTop.get(1)), letters, noteHeads, times, startTime }
}

/**
 * Підписи нотоносців першої системи першої сторінки: слова ненотними шрифтами, що
 * починаються лівіше за перший нотний знак. Перша система скінчилась, коли підпис
 * повторився чи став скороченням уже баченого («S.» після «Soprano»). Рядки ближче за
 * два кеглі — біля одного нотоносця («Soprano» над «Alto»).
 */
function firstSystemLabels(glyphs: Glyph[], isText: (font: string) => boolean, left: number | undefined, top: number | undefined): string[] {
  if (left === undefined) return []
  // Лише в межах нот: вище — шапка (автор слів «Л. Курс» теж стоїть ліворуч).
  const rows = rowsOf(glyphs.filter((g) => g.page === 1 && isText(g.font) && (top === undefined || g.y <= top)))
  const keyOf = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
  // «vlni» — скорочення «violini», «s» — «soprano»: ті самі літери по порядку, з тієї ж першої.
  const abbreviates = (short: string, full: string) => {
    if (!short || short[0] !== full[0]) return false
    let i = 0
    for (const ch of full) if (ch === short[i]) i++
    return i === short.length
  }
  const labels: { text: string; y: number; size: number }[] = []
  for (const row of rows) {
    const toks = tokensOf(row).filter((t) => t.x < left - 2 && [...t.text].some((ch) => LETTER.test(ch)))
    if (!toks.length) continue
    const text = toks.map((t) => t.text).join(" ")
    const key = keyOf(text)
    if (!key) continue
    if (labels.some((l) => abbreviates(key, keyOf(l.text)))) break
    labels.push({ text, y: row[0].y, size: row[0].size })
  }
  const staves: string[] = []
  let prev: { y: number; size: number } | null = null
  for (const l of labels) {
    if (prev && Math.abs(prev.y - l.y) <= Math.max(prev.size, l.size) * 2) staves[staves.length - 1] += ` ${l.text}`
    else staves.push(l.text)
    prev = l
  }
  return staves
}

/**
 * Шрифти, у яких кирилиця записана байтами cp1251 без таблиці Unicode, — перекодувати.
 * Шрифт перекодовуємо, коли в ньому багато знаків 0xC0–0xFF, справжньої кирилиці немає, а
 * після перекодування найчастішими стають звичайні літери тексту (о, е, а, и…). Нотні шрифти
 * Sibelius теж пишуть знаки байтами 0xC0–0xFF («È», «Ç», «Ï»), але слова з них не складаються.
 */
function decodeCp1251(glyphs: Glyph[]) {
  const byFont = new Map<string, Glyph[]>()
  for (const g of glyphs) {
    const list = byFont.get(g.font)
    if (list) list.push(g)
    else byFont.set(g.font, [g])
  }
  for (const list of byFont.values()) {
    let ascii = 0
    let cyr = 0
    const decoded = new Map<string, number>()
    for (const g of list) {
      const c = g.ch.charCodeAt(0)
      if (c >= 0xc0 && c <= 0xff) {
        const ch = CP1251[c - 0xa0]
        decoded.set(ch, (decoded.get(ch) ?? 0) + 1)
      } else if (/[A-Za-z]/.test(g.ch)) ascii++
      else if (CYR.test(g.ch)) cyr++
    }
    const high = [...decoded.values()].reduce((a, b) => a + b, 0)
    if (high < 10 || cyr > 0 || high < (high + ascii) * 0.5) continue
    // Схоже на текст: здебільшого малі літери, частих звичайних літер (о, е, а…) багато, і
    // жодна не займає п'ятої частини (у нотному шрифті кілька знаків — головки, штилі — на все).
    const lower = [...decoded].filter(([ch]) => ch === ch.toLowerCase()).reduce((a, [, n]) => a + n, 0)
    const common = [...decoded].filter(([ch]) => COMMON_CYR.test(ch)).reduce((a, [, n]) => a + n, 0)
    const top = Math.max(...decoded.values())
    if (lower < high * 0.6 || common < high * 0.35 || (high >= 50 && top > high * 0.2)) continue
    for (const g of list) {
      const c = g.ch.charCodeAt(0)
      if (c >= 0xa0 && c <= 0xff) g.ch = CP1251[c - 0xa0]
    }
  }
}

/** Знаки одного рядка (та сама сторінка й висота) — згори донизу, зліва направо. */
function rowsOf(list: Glyph[]): Glyph[][] {
  const sorted = [...list].sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)
  const rows: Glyph[][] = []
  for (const g of sorted) {
    const row = rows[rows.length - 1]
    if (row && row[0].page === g.page && Math.abs(row[0].y - g.y) <= Math.max(1, g.size * 0.35)) row.push(g)
    else rows.push([g])
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x)
  return rows
}

/** Склади рядка: новий — там, де між літерами проміжок (пробіл чи намальований дефіс). */
function tokensOf(row: Glyph[]): { text: string; x: number; end: number }[] {
  const out: { text: string; x: number; end: number }[] = []
  let cur = ""
  let x0 = 0
  let end = -Infinity
  for (const g of row) {
    const gap = g.x - end
    if (cur && (gap > g.size * 0.3 || g.ch === " ")) {
      if (cur.trim()) out.push({ text: cur.trim(), x: x0, end })
      cur = ""
    }
    if (g.ch === " ") {
      end = g.x + g.w
      continue
    }
    if (!cur) x0 = g.x
    cur += g.ch
    end = g.x + g.w
  }
  if (cur.trim()) out.push({ text: cur.trim(), x: x0, end })
  return out
}

function modeOf(values: number[]): number {
  const count = new Map<number, number>()
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1)
  let best = values[0] ?? 10
  let n = 0
  for (const [v, c] of count) if (c > n) [best, n] = [v, c]
  return best
}
