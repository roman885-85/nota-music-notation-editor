/**
 * Потік-робітник партитури: читає файл, складає MEI для рушія нот і MIDI зі шкалою часу для програвача. На партитурі
 * з 34 партій це чверть секунди й більше, і сторінка на той час завмирала (власник 28.12: «при открытии больших партий,
 * экран программы зависает»). Кличе його score-work.ts; там же — запасний шлях, якщо потік не працює.
 */
import { addInstruments } from "./instruments"
import { setLivePacks } from "./live/packs"
import { toMei } from "./mei"
import { pedalChoice, toMidi, versePlan } from "./midi"
import { readScore } from "./read-file"
import { KEPT_DOCS, type FromScoreWorker, type ScoreJob, type ScoreMei, type ScoreMidi, type ToScoreWorker } from "./score-protocol"
import type { NotaDoc } from "./types"

const scope = self as unknown as { postMessage(m: FromScoreWorker, t?: Transferable[]): void; onmessage: ((e: MessageEvent<ToScoreWorker>) => void) | null }

const docs = new Map<number, NotaDoc>()
function keep(rev: number, doc: NotaDoc) {
  docs.set(rev, doc)
  for (const old of docs.keys()) if (docs.size > KEPT_DOCS) docs.delete(old)
}
function docOf(rev: number): NotaDoc {
  const doc = docs.get(rev)
  if (!doc) throw new Error("Робітник не має цієї партитури")
  return doc
}

async function run(job: ScoreJob): Promise<{ value: unknown; transfer?: Transferable[] }> {
  if (job.cmd === "read") {
    const doc = await readScore(job.name, job.bytes, () => Promise.reject(new Error("Цей формат читає рушій нот на сторінці")))
    keep(job.rev, doc)
    return { value: doc }
  }
  const doc = docOf(job.rev)
  if (job.cmd === "mei") {
    const texts = new Map<string, string>()
    const value: ScoreMei = { mei: toMei(doc, { labels: job.labels, texts }), texts }
    return { value }
  }
  setLivePacks(job.world.packs.map((p) => ({ ...p, here: true })))
  addInstruments(job.world.instruments)
  const built = toMidi(doc, job.options)
  const value: ScoreMidi = { built, verses: versePlan(doc, job.options.repeats).passes, pedal: pedalChoice(doc, job.options.programs) }
  return { value, transfer: [built.bytes.buffer] }
}

let tail: Promise<void> = Promise.resolve()
scope.onmessage = ({ data: job }) => {
  if (job.cmd === "doc") {
    tail = tail.then(() => keep(job.rev, job.doc))
    return
  }
  tail = tail.then(() =>
    run(job).then(
      ({ value, transfer }) => scope.postMessage({ id: job.id, value }, transfer ?? []),
      (err) => scope.postMessage({ id: job.id, error: String((err as Error)?.message || err) }),
    ),
  )
}
scope.postMessage({ ready: true })
