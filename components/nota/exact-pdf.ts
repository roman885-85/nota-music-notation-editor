"use client"

/**
 * Точне читання PDF у браузері (сайт): PDF, набраний у нотній програмі, — а так набрано ноти сайту церкви, — читається
 * за самими знаками (контури CorelDRAW чи шрифт Maestro у Finale), а не «на око», як скан. Той самий сканер, що в
 * програмі для комп'ютера (desktop/src/main/scan.ts) і в сканері сайту (tools/scan), у фоновому потоці браузера:
 * public/nota-scan/scan-worker.js (lib/nota/scan/web-worker.ts; перезібрати — scripts/build-nota-scan-worker.mjs).
 * Словники й шрифти URW — з /api/nota/scan-data. Сервер при цьому не береться до роботи.
 *
 * Повертає null, коли точно прочитати не вийшло (скан чи фото, PDF з іншим нотним шрифтом, застарілий браузер,
 * потік не запрацював, людина скасувала): скан далі розпізнає scan-here.ts, теж тут. Прочитане із зауваженнями сканера (ритм такту, знаки без
 * місця) — повертається теж, із переліком зауважень: людина бачить, що перевірити, а не отримує розпізнане за
 * картинкою, яке гірше.
 */
import { parseNota } from "@/lib/nota/nota-json"
import { MAX_NOTE_LEFT, MAX_NOTE_PROBLEMS } from "@/lib/nota/scan/triage"
import type { NotaDoc } from "@/lib/nota/types"

export type ExactRead = {
  doc: NotaDoc
  /** Немає ні зауважень, ні знаків без місця, ні пропущених надписів. */
  clean: boolean
  /** Нарушения нот и их вида (приоритеты 1–2): проверить по оригиналу; зауваження сканера — мовою сканера (російською). */
  noteIssues: string[]
  /** Надписи й знаки гри, які не ввійшли в ноти (пріоритет 3): пропущено із зауваженнями. */
  skipped: string[]
}

const DATA = "/api/nota/scan-data/"
const WORKER = "/nota-scan/scan-worker.js"
const TIMEOUT_MS = 3 * 60_000
type Reply = { id: number; ok: true; kind: "corel" | "font"; nota: string | null; problems: string[]; notes: string[]; left: number; bars: number; title: string; noteIssues: string[]; skipped: string[]; leftNotes: number; noteProblems: number } | { id: number; ok: false; error: string }

/**
 * Зауваження сканера кажуть «стр. 1, система 2, такт 3» — так, як надруковано; редактор нумерує такти по порядку (затакт
 * без номера). Додаємо номер, який людина бачить над нотами: «стр. 1, система 2, такт 3 (такт 5 у редакторі)». Такт
 * із розривом рядка (brk) — останній у своїй системі, тож система N починається після (N−1)-го такту з розривом.
 */
export function withBarNumber(remark: string, doc: NotaDoc): string {
  const m = /^стр\. (\d+), система (\d+), такт (\d+)/.exec(remark)
  if (!m) return remark
  const [system, inSystem] = [Number(m[2]), Number(m[3])]
  let start = 0
  let ended = 0
  for (let i = 0; i < doc.measures.length && ended < system - 1; i++) {
    if ((doc.measures[i] as { brk?: string }).brk) {
      ended++
      start = i + 1
    }
  }
  if (ended < system - 1) return remark
  const index = start + inSystem - 1
  if (index >= doc.measures.length) return remark
  const shown = (doc.measures[0] as { pickup?: boolean }).pickup ? index : index + 1
  return remark.replace(m[0], `${m[0]} (такт ${shown} у редакторі)`)
}

let stop: (() => void) | null = null

/** Перервати читання (людина скасувала). */
export function cancelExact() {
  stop?.()
}

export async function readExactInBrowser(file: File): Promise<ExactRead | null> {
  if (typeof Worker === "undefined" || typeof DecompressionStream === "undefined") return null
  let data: ArrayBuffer
  try {
    data = await file.arrayBuffer()
  } catch {
    return null
  }
  // Це справді PDF (за початком файлу), а не картинка під назвою .pdf.
  const head = new Uint8Array(data, 0, Math.min(5, data.byteLength))
  if (!(head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46)) return null
  const worker = new Worker(WORKER)
  try {
    const reply = await new Promise<Reply>((resolve, reject) => {
      stop = () => reject(new Error("скасовано"))
      const timer = setTimeout(() => reject(new Error("читання за набором тривало задовго")), TIMEOUT_MS)
      worker.onmessage = (e: MessageEvent<Reply>) => {
        clearTimeout(timer)
        resolve(e.data)
      }
      worker.onerror = (e) => {
        clearTimeout(timer)
        reject(new Error(e.message || "потік читання не запрацював"))
      }
      worker.postMessage({ id: 1, name: file.name, data, base: new URL(DATA, location.href).href }, [data])
    })
    if (!reply.ok || !reply.nota || reply.bars <= 0) return null
    // Багато знаків нот і їхнього вигляду без місця чи зауважень про ноти — PDF не з нашого набору (інший нотний шрифт):
    // тоді звичайним розпізнаванням. Надписи й знаки гри на це не впливають: ноти при них читаються вірно (triage.ts).
    if (reply.leftNotes > MAX_NOTE_LEFT || reply.noteProblems > MAX_NOTE_PROBLEMS) return null
    const doc = parseNota(reply.nota)
    return { doc, clean: !reply.noteIssues.length && !reply.skipped.length, noteIssues: reply.noteIssues.map((p) => withBarNumber(p, doc)), skipped: reply.skipped }
  } catch {
    return null
  } finally {
    worker.terminate()
    stop = null
  }
}
