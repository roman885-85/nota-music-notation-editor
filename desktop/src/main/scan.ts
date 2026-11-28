/**
 * Точне читання PDF за набором — без інтернету й доповнень. PDF, набраний у нотній програмі (так набрано ноти сайту
 * церкви: контури CorelDRAW чи шрифт Maestro у Finale), читається не «на око», як скан, а за самими знаками: кожна
 * нота — на своєму місці, слова — як надруковано. Це сканер сайту (tools/scan), перенесений у TypeScript
 * (lib/nota/scan/); у фоновому потоці — scan-worker.ts. Потік живе, поки ним користуються, і закривається після
 * кількох хвилин простою (словники займають пам'ять).
 */
import { app } from "electron"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { Worker } from "node:worker_threads"
import type { ScanWorkerReply } from "./scan-worker"

/** Що прочитано: документ Nota (JSON) і звіт сканера. «Чисто» — немає ні зауважень, ні знаків без місця. */
export type ExactRead = {
  kind: "corel" | "font"
  clean: boolean
  nota: string | null
  problems: string[]
  notes: string[]
  left: number
  bars: number
  title: string
  /** Нарушения нот и их вида (приоритеты 1–2) — проверять; skipped — надписи и знаки игры, не вошедшие в ноты (приоритет 3). */
  noteIssues: string[]
  skipped: string[]
  leftNotes: number
  noteProblems: number
}

const IDLE_MS = 3 * 60_000
const TIMEOUT_MS = 3 * 60_000

/** Шлях поза архівом app.asar (asarUnpack): звідти фоновий потік читає звичайним fs. */
function unpacked(...parts: string[]): string {
  return join(app.getAppPath().replace(/app\.asar$/, "app.asar.unpacked"), ...parts)
}

const workerFile = () => unpacked("dist", "main", "scan-worker.cjs")
const resources = () => unpacked("dist", "scan")

/** Сканер на місці (у зібраній програмі — завжди; у розробці — після npm run build:main). */
export function exactReady(): boolean {
  return existsSync(workerFile()) && existsSync(join(resources(), "corel.json.gz"))
}

type Wait = { resolve: (r: ExactRead) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
let worker: Worker | null = null
let idle: NodeJS.Timeout | null = null
let seq = 0
const waiting = new Map<number, Wait>()

function failAll(err: Error) {
  for (const w of waiting.values()) {
    clearTimeout(w.timer)
    w.reject(err)
  }
  waiting.clear()
}

function stop() {
  const w = worker
  worker = null
  if (idle) clearTimeout(idle)
  idle = null
  void w?.terminate()
}

function start(): Worker {
  if (worker) return worker
  const w = new Worker(workerFile(), { workerData: { dir: resources() } })
  w.on("message", (r: ScanWorkerReply) => {
    const wait = waiting.get(r.id)
    if (!wait) return
    waiting.delete(r.id)
    clearTimeout(wait.timer)
    if (!r.ok) wait.reject(new Error(r.error))
    else wait.resolve({ kind: r.kind, clean: !!r.nota && r.bars > 0 && !r.problems.length && !r.left, nota: r.nota, problems: r.problems, notes: r.notes, left: r.left, bars: r.bars, title: r.title, noteIssues: r.noteIssues, skipped: r.skipped, leftNotes: r.leftNotes, noteProblems: r.noteProblems })
    if (!waiting.size) {
      if (idle) clearTimeout(idle)
      idle = setTimeout(stop, IDLE_MS)
    }
  })
  w.on("error", (err) => {
    if (worker === w) worker = null
    failAll(err)
  })
  w.on("exit", (code) => {
    if (worker === w) worker = null
    if (waiting.size) failAll(new Error(`сканер завершився (код ${code})`))
  })
  worker = w
  return w
}

/** Прочитати PDF точно. Дані копіюються: оригінал ще потрібен звичайному розпізнаванню, якщо точне не вийде. */
export function readExact(name: string, data: Uint8Array): Promise<ExactRead> {
  const w = start()
  if (idle) clearTimeout(idle)
  idle = null
  const id = ++seq
  const copy = data.slice()
  return new Promise<ExactRead>((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(id)
      reject(new Error("сканер не відповів за 3 хвилини"))
      stop() // завислий потік — геть; наступний файл почне новий
    }, TIMEOUT_MS)
    waiting.set(id, { resolve, reject, timer })
    w.postMessage({ id, name, data: copy }, [copy.buffer])
  })
}

/** Закрити фоновий потік (вихід із програми). */
export function stopExact() {
  failAll(new Error("програма закривається"))
  stop()
}
