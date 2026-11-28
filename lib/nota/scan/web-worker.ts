/**
 * Точне читання PDF у браузері: фоновий потік (Web Worker), у якому працює той самий сканер, що й у програмі
 * (desktop/src/main/scan-worker.ts) та в сканері сайту (tools/scan): PDF, набраний у нотній програмі (так набрано ноти
 * сайту церкви: контури CorelDRAW чи шрифт Maestro у Finale), читається не «на око», як скан, а за самими знаками.
 *
 * Збирається esbuild-ом у public/nota-scan/scan-worker.js (scripts/build-nota-scan-worker.mjs) — окремим файлом, без
 * участі збирача сайту: pdf.js і сканер лишаються одним «робітником», як у програмі. Словники форм і шрифти URW
 * віддає маршрут /api/nota/scan-data (tools/scan/dict, tools/scan/urw) — завантажуються один раз за відкриття PDF.
 *
 * Повідомлення в потік: { id, name, data: ArrayBuffer, base } (base — адреса словників). Відповідь:
 * { id, ok: true, kind, nota (JSON-рядок документа Nota чи null), problems, notes, left, bars, title, noteIssues, skipped,
 * leftNotes, noteProblems — розбір за пріоритетами, triage.ts } або
 * { id, ok: false, error }.
 */
import "./web-worker-prelude"
import * as pdfjsWorker from "pdfjs-dist/legacy/build/pdf.worker.mjs"
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs"
import { Scanner } from "./read"
import { triage } from "./triage"
import { urwFontDataFactory } from "./urw"

type Req = { id: number; name: string; data: ArrayBuffer; base: string }

// pdf.worker.mjs завантажено без автозапуску — прибираємо тимчасовий window (див. web-worker-prelude.ts)
delete (globalThis as { window?: unknown }).window

const scope = self as unknown as { postMessage: (m: unknown) => void; onmessage: ((e: MessageEvent<Req>) => void) | null; pdfjsWorker?: unknown }
// «робітник» pdf.js — у цьому ж потоці: окремий файл робітника зі сторінки не завантажується
scope.pdfjsWorker = pdfjsWorker

let scanner: Promise<Scanner> | null = null
let dictBase = ""

async function getJson(url: string, gz: boolean): Promise<unknown[]> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`словник сканера не завантажився (${res.status}): ${url}`)
  if (!gz) return (await res.json()) as unknown[]
  const stream = res.body!.pipeThrough(new DecompressionStream("gzip"))
  return JSON.parse(await new Response(stream).text()) as unknown[]
}

function load(base: string): Promise<Scanner> {
  if (!scanner || dictBase !== base) {
    dictBase = base
    scanner = Promise.all([
      getJson(`${base}corel.json`, false),
      getJson(`${base}corel-picture.json.gz`, true),
      getJson(`${base}fonts.json`, false),
      getJson(`${base}picture-fix.json`, false),
      getJson(`${base}glyph-fix.json`, false),
    ]).then(([corel, picture, fonts, pictureFix, glyphFix]) => new Scanner({ corel, picture, fonts, pictureFix, glyphFix }))
    scanner.catch(() => {
      scanner = null
    })
  }
  return scanner
}

// Шрифти, не вкладені в PDF (Times New Roman, Arial…), — ті самі URW, що в MuPDF сканера сайту (lib/nota/scan/urw.ts)
const UrwFontData = urwFontDataFactory(async (url) => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`шрифт URW не завантажився (${res.status}): ${url}`)
  return new Uint8Array(await res.arrayBuffer())
})

async function read(req: Req) {
  const sc = await load(req.base)
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(req.data),
    disableFontFace: true,
    isEvalSupported: false,
    useSystemFonts: false,
    fontExtraProperties: true,
    standardFontDataUrl: `${req.base}urw/`,
    StandardFontDataFactory: UrwFontData as never,
    useWorkerFetch: false,
    verbosity: 0,
  } as never).promise
  try {
    const title = req.name.replace(/\.[^.]+$/, "")
    const r = await sc.read(pdfjs as never, doc as never, "auto", title, null)
    // Приоритеты владельца (triage.ts): ноты и их вид — проверять; надписи и знаки игры — пропущены с замечаниями
    const t = triage(r.r.problems, r.r.left, (r.r.meta as { unread?: string[] }).unread ?? [], r.leftInStaff)
    return {
      id: req.id,
      ok: true as const,
      kind: r.kind,
      nota: r.doc ? JSON.stringify(r.doc) : null,
      problems: r.r.problems,
      notes: r.r.notes,
      left: r.r.left.length,
      noteIssues: t.noteIssues,
      skipped: t.skipped,
      leftNotes: t.leftNotes,
      noteProblems: t.noteProblems,
      bars: r.r.bars,
      title: ((r.doc?.meta as { title?: string } | undefined)?.title as string | undefined) ?? title,
    }
  } finally {
    await doc.destroy()
  }
}

scope.onmessage = (e) => {
  const req = e.data
  read(req).then(
    (reply) => scope.postMessage(reply),
    (err: unknown) => scope.postMessage({ id: req.id, ok: false, error: String((err as Error)?.stack ?? err).slice(0, 2000) }),
  )
}
