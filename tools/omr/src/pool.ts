/**
 * Помічники: кожен — окремий воркер зі своїми моделями, що рахує по одному завданню. Нотоносці сторінки читаються
 * незалежно, тож кілька помічників читають її в кілька разів швидше; потоків усередині моделі для цього не треба
 * (вони потребували б особливих заголовків усього сайту).
 */
import type { HelperAnswer, HelperAsk, HelperTask, ReadingModel } from "./protocol.ts"

type Job = { task: HelperTask; done: (value: never) => void; fail: (error: Error) => void }

export class Pool {
  private idle: Worker[] = []
  private queue: Job[] = []
  private running = new Map<Worker, Job>()
  private all: Worker[] = []
  private broken: Error | null = null

  get size(): number {
    return this.all.length
  }

  /** Ще один помічник: моделі копіюються йому (копія звільняється, щойно він їх розгорнув). */
  add(worker: Worker, runtime: ArrayBuffer, models: Partial<Record<ReadingModel, ArrayBuffer>>): Promise<void> {
    this.all.push(worker)
    return new Promise((ready, fail) => {
      worker.onmessage = ({ data }: MessageEvent<HelperAnswer>) => {
        if (data.type === "failed") return fail(new Error(data.message))
        worker.onmessage = (event: MessageEvent<HelperAnswer>) => this.answered(worker, event.data)
        this.idle.push(worker)
        this.next()
        ready()
      }
      worker.onerror = (event) => {
        event.preventDefault()
        const error = new Error(event.message || "A helper stopped")
        fail(error)
        this.fail(error)
      }
      worker.postMessage({ type: "helper", runtime, models } satisfies HelperAsk)
    })
  }

  run<T>(task: HelperTask): Promise<T> {
    if (this.broken) return Promise.reject(this.broken)
    return new Promise<T>((done, fail) => {
      this.queue.push({ task, done: done as (value: never) => void, fail })
      this.next()
    })
  }

  private next() {
    while (this.idle.length && this.queue.length) {
      const worker = this.idle.shift()!
      const job = this.queue.shift()!
      this.running.set(worker, job)
      const { task } = job
      // Дані завдання більше нікому не потрібні — віддаються без копії.
      const buffer = (task.type === "tile" ? task.gray : task.type === "staff" ? task.image.data : task.data).buffer as ArrayBuffer
      worker.postMessage(task satisfies HelperAsk, [buffer])
    }
  }

  private answered(worker: Worker, data: HelperAnswer) {
    const job = this.running.get(worker)
    this.running.delete(worker)
    this.idle.push(worker)
    if (data.type === "failed") job?.fail(new Error(data.message))
    else job?.done(data.value as never)
    this.next()
  }

  private fail(error: Error) {
    this.broken ??= error
    for (const job of [...this.running.values(), ...this.queue]) job.fail(error)
    this.running.clear()
    this.queue = []
  }

  close() {
    for (const w of this.all) w.terminate()
    this.fail(new Error("Closed"))
  }
}
