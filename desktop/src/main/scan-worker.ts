/**
 * Точне читання PDF, набраного в нотній програмі (сканер сайту, перенесений у TypeScript: lib/nota/scan/read.ts), — у
 * фоновому потоці головного процесу, щоб вікна не завмирали, поки читаються сторінки. Словники форм і шрифти URW —
 * у теці ресурсів сканера (dist/scan; у зібраній програмі — поза архівом app.asar, див. electron-builder.yml).
 */
import { readFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { parentPort, workerData } from "node:worker_threads"
import { gunzipSync } from "node:zlib"
import { Scanner } from "@/lib/nota/scan/read"
import { triage } from "@/lib/nota/scan/triage"
import { urwFontDataFactory } from "@/lib/nota/scan/urw"

type Req = { id: number; name: string; data: Uint8Array }
export type ScanWorkerReply =
  | { id: number; ok: true; kind: "corel" | "font"; nota: string | null; problems: string[]; notes: string[]; left: number; bars: number; title: string; noteIssues: string[]; skipped: string[]; leftNotes: number; noteProblems: number }
  | { id: number; ok: false; error: string }

const dir = (workerData as { dir: string }).dir
const json = (name: string) => JSON.parse(gunzipSync(readFileSync(join(dir, name))).toString("utf8"))
let scanner: Scanner | null = null
// Шрифти, не вкладені в PDF (Times New Roman, Arial…), — ті самі URW, що в MuPDF сканера сайту (lib/nota/scan/urw.ts):
// інакше контури літер інші, і текст куплетів читається з іншими пробілами.
const UrwFontData = urwFontDataFactory(async (p) => new Uint8Array(await readFile(p)))

async function read(req: Req): Promise<ScanWorkerReply> {
  const g = globalThis as { pdfjsWorker?: unknown }
  // «робітник» pdf.js — у тому самому потоці (у зібраному файлі шлях до окремого pdf.worker.mjs губиться)
  g.pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.mjs")
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs")
  scanner ??= new Scanner({ corel: json("corel.json.gz"), picture: json("corel-picture.json.gz"), fonts: json("fonts.json.gz"), pictureFix: json("picture-fix.json.gz"), glyphFix: json("glyph-fix.json.gz") })
  const doc = await pdfjs.getDocument({ data: req.data, disableFontFace: true, isEvalSupported: false, useSystemFonts: false, fontExtraProperties: true, verbosity: 0, standardFontDataUrl: join(dir, "urw") + "/", useWorkerFetch: false, StandardFontDataFactory: UrwFontData as never }).promise
  try {
    const title = req.name.replace(/\.[^.]+$/, "")
    const r = await scanner.read(pdfjs as never, doc as never, "auto", title, null)
    // Приоритеты владельца (lib/nota/scan/triage.ts): ноты и их вид — проверять; надписи и знаки игры — пропущены с замечаниями
    const t = triage(r.r.problems, r.r.left, (r.r.meta as { unread?: string[] }).unread ?? [], r.leftInStaff)
    return { id: req.id, ok: true, kind: r.kind, nota: r.doc ? JSON.stringify(r.doc) : null, problems: r.r.problems, notes: r.r.notes, left: r.r.left.length, bars: r.r.bars, title: (r.doc?.meta.title as string | undefined) ?? title, noteIssues: t.noteIssues, skipped: t.skipped, leftNotes: t.leftNotes, noteProblems: t.noteProblems }
  } finally {
    await doc.destroy()
  }
}

parentPort!.on("message", (req: Req) => {
  read(req).then(
    (reply) => parentPort!.postMessage(reply),
    (err: unknown) => parentPort!.postMessage({ id: req.id, ok: false, error: String((err as Error)?.stack ?? err).slice(0, 2000) } satisfies ScanWorkerReply),
  )
})
