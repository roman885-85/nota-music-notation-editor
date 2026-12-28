/**
 * Важка робота над партитурою так, щоб сторінка не завмирала: велику бере потік-робітник (score-worker.ts), малу
 * рахуємо тут же — це дешевше за пересилання. Робітник не завівся чи помилився — теж рахуємо тут: відповідь (чи
 * помилка) та сама, лише сторінка на той час стоїть.
 */
import { addedInstruments } from "./instruments"
import { livePackList } from "./live/packs"
import { toMei, type MeiOptions } from "./mei"
import { pedalChoice, toMidi, versePlan, type MidiOptions } from "./midi"
import { readScore } from "./read-file"
import { KEPT_DOCS, type FromScoreWorker, type ScoreJob, type ScoreMei, type ScoreMidi, type ToScoreWorker } from "./score-protocol"
import type { NotaDoc } from "./types"

/** Від стількох нот, акордів і пауз партитура велика: на звичайному ноутбуці MEI і MIDI з неї — уже десятки мілісекунд. */
export const BIG_SCORE = 1500
/** Файл, більший за це (байтів), читає робітник. */
const BIG_FILE = 40_000
/** Код робітника не прийшов за стільки мс (повільна мережа) — цього разу рахуємо самі. */
const START_MS = 4000

const sizes = new WeakMap<NotaDoc, number>()
/** Скільки в партитурі нот, акордів і пауз. */
export function scoreSize(doc: NotaDoc): number {
  let n = sizes.get(doc)
  if (n === undefined) {
    n = 0
    for (const m of doc.measures) for (const s of m.s) for (const v of s.v) n += v.length
    sizes.set(doc, n)
  }
  return n
}
export const isBigScore = (doc: NotaDoc): boolean => scoreSize(doc) >= BIG_SCORE

type Task = { job: ScoreJob; doc?: NotaDoc; resolve: (v: unknown) => void; reject: (e: Error) => void }

let worker: Worker | null = null
/** Робітник тут не працює (старий браузер) — більше не пробуємо. */
let broken = false
let ready: Promise<boolean> | null = null
let seq = 0
/** Черга: одне завдання в робітника, решта чекає тут — непотрібне вже можна викинути, а ноти на екран ідуть поперед звуку. */
const queue: Task[] = []
let current: { id: number; task: Task } | null = null

const revs = new WeakMap<NotaDoc, number>()
let known: number[] = []
const remember = (rev: number) => (known = [...known.filter((r) => r !== rev), rev].slice(-KEPT_DOCS))

function start(): Promise<boolean> {
  return (ready ??= new Promise<boolean>((resolve) => {
    const fail = () => {
      worker?.terminate()
      worker = null
      broken = true
      resolve(false)
      const lost = [...(current ? [current.task] : []), ...queue.splice(0)]
      current = null
      for (const t of lost) t.reject(new Error("Потік-робітник партитури не працює"))
    }
    try {
      worker = new Worker(new URL("./score-worker.ts", import.meta.url), { type: "module" })
    } catch {
      return fail()
    }
    worker.onerror = fail
    worker.onmessage = ({ data }: MessageEvent<FromScoreWorker>) => {
      if ("ready" in data) return resolve(true)
      if (current?.id !== data.id) return
      const { task } = current
      current = null
      if ("error" in data) task.reject(new Error(data.error))
      else task.resolve(data.value)
      pump()
    }
  }))
}

function pump(): void {
  if (current || !worker) return
  const task = queue.shift()
  if (!task) return
  const id = ++seq
  current = { id, task }
  const post = (m: ToScoreWorker) => worker!.postMessage(m)
  try {
    if (task.doc && !known.includes(task.job.rev)) post({ cmd: "doc", rev: task.job.rev, doc: task.doc })
    remember(task.job.rev)
    post({ ...task.job, id })
  } catch (err) {
    current = null
    known = []
    task.reject(err as Error)
    pump()
  }
}

const stopped = () => new DOMException("Ноти вже інші", "AbortError")

/** Відповідь робітника; помилка — порахувати самим. */
async function ask<T>(job: (rev: number) => ScoreJob, doc: NotaDoc | null, first: boolean, signal?: AbortSignal): Promise<{ value: T; rev: number }> {
  if (broken || typeof Worker === "undefined") throw new Error("Робітника немає")
  const late = new Promise<boolean>((r) => setTimeout(r, START_MS, false))
  if (!(await Promise.race([start(), late]))) throw new Error("Робітник ще не готовий")
  if (signal?.aborted) throw stopped()
  let rev = doc ? revs.get(doc) : undefined
  if (rev === undefined) {
    rev = ++seq
    if (doc) revs.set(doc, rev)
  }
  const value = await new Promise<unknown>((resolve, reject) => {
    const task: Task = { job: job(rev), ...(doc ? { doc } : {}), resolve, reject }
    let at = queue.length
    if (first) while (at && queue[at - 1].job.cmd === "midi") at--
    queue.splice(at, 0, task)
    signal?.addEventListener(
      "abort",
      () => {
        const i = queue.indexOf(task)
        if (i >= 0) queue.splice(i, 1)
        reject(stopped())
      },
      { once: true },
    )
    pump()
  })
  return { value: value as T, rev }
}

/** Прочитати файл нот; toMeiVia — чужі формати через рушій Verovio (лише сторінка). */
export async function readNotes(name: string, bytes: Uint8Array, toMeiVia: (data: string, format: string) => Promise<string>): Promise<NotaDoc> {
  if (bytes.length > BIG_FILE)
    try {
      const { value, rev } = await ask<NotaDoc>((rev) => ({ cmd: "read", rev, name, bytes }), null, true)
      revs.set(value, rev)
      return value
    } catch {
      // Не той файл чи не той потік — скаже читання тут.
    }
  return readScore(name, bytes, toMeiVia)
}

/** MEI для показу на екрані. */
export async function scoreMei(doc: NotaDoc, labels: MeiOptions["labels"], signal?: AbortSignal): Promise<ScoreMei> {
  if (isBigScore(doc))
    try {
      return (await ask<ScoreMei>((rev) => ({ cmd: "mei", rev, labels }), doc, true, signal)).value
    } catch (err) {
      if (signal?.aborted) throw err
    }
  const texts = new Map<string, string>()
  return { mei: toMei(doc, { labels, texts }), texts }
}

/** MIDI, шкала часу й куплети великої партитури (малу програвач рахує одразу, use-nota-player.ts). */
export async function scoreMidi(doc: NotaDoc, options: MidiOptions, signal?: AbortSignal): Promise<ScoreMidi> {
  try {
    const world = { packs: livePackList(), instruments: addedInstruments() }
    return (await ask<ScoreMidi>((rev) => ({ cmd: "midi", rev, options, world }), doc, false, signal)).value
  } catch (err) {
    if (signal?.aborted) throw err
  }
  return { built: toMidi(doc, options), verses: versePlan(doc, options.repeats).passes, pedal: pedalChoice(doc, options.programs) }
}
