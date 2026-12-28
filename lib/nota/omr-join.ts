/**
 * Готові MusicXML від розпізнавання — рушія в редакторі (tools/omr) чи попереднього Audiveris — → одна партитура
 * Nota. Для редактора (components/nota/recognize.ts), на сайті й у програмі однаково.
 */
import { importMusicXml, stripPositions, unzipMxl } from "./musicxml-import"
import { alignColumns } from "./omr-align"
import { fixKeys } from "./omr-key"
import { postProcess } from "./omr-post"
import { mergeComplementaryParts } from "./omr-parts"
import { withTempos, withWords, type BookTempo, type BookWord } from "./omr-book"
import { finishOrchestra } from "./omr-orchestra"
import type { NotaDoc } from "./types"

/**
 * Усі частини (рухи) підряд, потім звичайна обробка після розпізнавання; назва — з імені файлу.
 * lang — мова слів, якщо відома (мова сторінки редактора чи програми): за нею виправляються
 * типові помилки розпізнавання тексту (російське «ы», прочитане як «ьі»). Мовою твору її
 * не записуємо — це лише підказка.
 */
export async function mxlToNota(
  mxl: ArrayBuffer[],
  fileName: string,
  opts: { lang?: string | null; times?: string[]; chunks?: boolean; tempos?: BookTempo[]; words?: BookWord[] } = {},
): Promise<NotaDoc> {
  const docs: NotaDoc[] = []
  // Темп і слова зміни інструмента («Piccolo» над флейтою), які Audiveris прочитав, але не вивів (lib/nota/omr-book.ts), —
  // назад у MusicXML, ніби їх вивели.
  const xmls = await Promise.all(
    mxl.map(async (m, i) => withWords(withTempos(await unzipMxl(m), (opts.tempos ?? []).filter((t) => t.file === i)), (opts.words ?? []).filter((w) => w.file === i))),
  )
  // Нотоносець, розірваний на дві партії за підписами систем («Soprano» / «S»), — знову один.
  // Ноти «не на своєму місці» (крапку пропущено, тривалість не та) — на свої вертикалі друку (lib/nota/omr-align.ts),
  // поки є місця нот з MusicXML; далі вони не потрібні.
  // Партитура оркестру (8 партій і більше): партії вже зведено по системах, а злиття «взаємодоповняльних» там
  // з'єднало б різні інструменти («Violin I» і «Violin II»).
  // Сторінки, розпізнані шматками паралельно (chunks), — одна партитура: системи всіх шматків зводяться в інструменти
  // разом (omr-systems.ts), як у цілій книзі. Для невеликого складу (менше 8 партій) — шматки підряд, як рухи.
  const orchestral = (x: string) => (x.match(/<score-part\b/g)?.length ?? 0) >= 8
  if (opts.chunks && xmls.length > 1 && xmls.some(orchestral)) docs.push(alignColumns(importMusicXml(xmls, { warnings: [] }, { positions: true, systems: true })))
  else
    for (const x of xmls) {
      const d = alignColumns(importMusicXml(x, { warnings: [] }, { positions: true, systems: true }))
      docs.push(d.parts.length >= 8 ? d : mergeComplementaryParts(d))
    }
  if (!docs.length) throw new Error("Нот не знайдено — можливо, скан заблідий або це не ноти")
  const title = fileName.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim()
  // Ключові знаки, загублені в кількох рядках чи в усіх (lib/nota/omr-key.ts), — по всьому творові, поки є надруковані
  // знаки нот; далі місця й знаки з MusicXML не потрібні.
  // У партитурі з транспонуючими інструментами тональність нотоносців різна — «виправлення» за однією на всіх
  // додало б знаки, яких немає.
  const all = join(docs)
  // Оркестрова партитура: уривки — у свої партії, перкусія — ударними, назва — без колонтитула (omr-orchestra.ts).
  const whole = xmls.every((x) => /<software>homr/.test(x) && (x.match(/<score-part\b/g)?.length ?? 0) >= all.parts.length)
  const doc = finishOrchestra(postProcess(stripPositions(all.parts.length >= 8 ? all : fixKeys(all)), { ocr: { lang: opts.lang }, times: opts.times }, { changes: [] }), whole).doc
  if (!doc.meta.title || doc.meta.title === "Без назви") doc.meta.title = title || "Розпізнані ноти"
  return doc
}

/**
 * Порядок файлів частин: Audiveris називає їх score.mvt1.mxl … score.mvt10.mxl,
 * і звичайне сортування рядків ставить mvt10 перед mvt2 — такти твору йшли б
 * не по черзі. Числа порівнюємо як числа (без Intl: на сервері сайту Node з урізаним ICU).
 */
export function naturalCompare(a: string, b: string): number {
  const re = /\d+|\D+/g
  const pa = a.match(re) ?? []
  const pb = b.match(re) ?? []
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const x = pa[i]
    const y = pb[i]
    if (x === y) continue
    if (/^\d/.test(x) && /^\d/.test(y) && Number(x) !== Number(y)) return Number(x) - Number(y)
    return x < y ? -1 : 1
  }
  return pa.length - pb.length
}

/** Кілька частин (сторінки/рухи) — одна партитура: такти підряд, якщо нотоносців стільки ж. */
function join(docs: NotaDoc[]): NotaDoc {
  const [first, ...rest] = docs
  const out: NotaDoc = JSON.parse(JSON.stringify(first))
  const staves = out.parts.reduce((n, p) => n + p.staves.length, 0)
  for (const d of rest) {
    if (d.parts.reduce((n, p) => n + p.staves.length, 0) !== staves) continue
    const m = JSON.parse(JSON.stringify(d.measures)) as NotaDoc["measures"]
    if (m[0]) delete m[0].pickup
    if (out.measures.length) out.measures[out.measures.length - 1].brk ??= "line"
    out.measures.push(...m)
  }
  return out
}
