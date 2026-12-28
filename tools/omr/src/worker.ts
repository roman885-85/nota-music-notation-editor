/**
 * Воркер розпізнавання нот: усе — на комп'ютері того, хто відкрив файл, нічого нікуди не надсилається.
 *
 * Той самий файл — і ведучий, і помічник. Ведучий малює сторінки, шукає нотоносці й складає MusicXML; помічники
 * рахують важке (сегментацію сторінки плитками й читання кожного нотоносця) одночасно. Де є відеокарта (WebGPU),
 * сегментацію й першу половину читання рахує вона.
 */
import { ReadError } from "../homr-web/errors.ts"
import { type Cv, loadCv, setCvLoader } from "../homr-web/homr/cv.ts"
import { NumberReader } from "../homr-web/homr/numberRecognition.ts"
import { createSession, freeBuffer, type Session, setOrt, type Tensor } from "../homr-web/homr/onnx.ts"
import { lastTimeSignatures, type TimeSignature } from "../homr-web/homr/musicXmlGenerator.ts"
import { type TileReader, tileReader } from "../homr-web/homr/segmentation/inferenceSegnet.ts"
import { NoStaffDetectedError } from "../homr-web/homr/singleStaffs.ts"
import { StaffRelationModel } from "../homr-web/homr/staffRelations.ts"
import { ScoreDecoder } from "../homr-web/homr/transformer/decoderInference.ts"
import { Encoder } from "../homr-web/homr/transformer/encoderInference.ts"
import { transform } from "../homr-web/homr/transformer/staff2score.ts"
import { EncodedSymbol } from "../homr-web/homr/transformer/vocabulary.ts"
import { serialize } from "../homr-web/homr/xml.ts"
import { CHARS, FILES, opencvFile, pdfjsFolder } from "./files.ts"
import { countPages, drawPages } from "./files-pages.ts"
import { type PageModels, readPage, type StaffReader } from "./page.ts"
import { Pool } from "./pool.ts"
import { probe } from "./probe.ts"
import type { Answer, Ask, HelperAnswer, HelperAsk, HelperTask, OmrErrorKind, OmrResult, ReadingModel } from "./protocol.ts"
import { type OmrFile, Store, StoreError } from "./store.ts"
import type { TextModel } from "./words.ts"

const post = (message: Answer) => self.postMessage(message)

/** Пам'ять скінчилась — на телефоні це звичайна річ, і людині треба сказати саме про це. */
const OUT_OF_MEMORY = /out of memory|memory access out of bounds|allocation failed|failed to allocate|Array buffer allocation|bad_alloc/i

// ── моделі ───────────────────────────────────────────────────────────────────

async function startRuntime(gpu: boolean, wasm: ArrayBuffer) {
  const ort: typeof import("onnxruntime-web") = await (gpu ? import("onnxruntime-web/webgpu") : import("onnxruntime-web/wasm"))
  ort.env.logLevel = "error"
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmBinary = wasm
  setOrt(ort as never)
  return ort
}

async function session(bytes: ArrayBuffer, gpu = false): Promise<Session> {
  const s = await createSession(new Uint8Array(bytes), gpu ? ["webgpu", "wasm"] : ["wasm"])
  // У сесії своя копія; WebKit інакше тримав би всі файли моделей до кінця читання.
  freeBuffer(bytes)
  return s
}

const decode = (decoder: Session, data: Float32Array, dims: number[]) => new ScoreDecoder(decoder).generate({ data, dims, type: "float32" })

// ── помічник ─────────────────────────────────────────────────────────────────

type Reading = Partial<Record<ReadingModel, Session>>
let help: Reading | null = null

/** Одне завдання помічника — у ньому самому чи, коли помічників немає, у ведучому. */
async function work(models: Reading, task: HelperTask): Promise<unknown> {
  if (task.type === "tile") return tileReader(models.segmentation!)(task.gray)
  if (task.type === "context") return decode(models.decoder!, task.data, task.dims)
  const { image } = task
  const context = await new Encoder(models.encoder!).generate(transform(image), [1, 1, image.height, image.width])
  return decode(models.decoder!, context.data as Float32Array, [...context.dims])
}

async function helper(ask: HelperAsk): Promise<unknown> {
  if (ask.type !== "helper") return work(help!, ask)
  await startRuntime(false, ask.runtime)
  help = {}
  for (const [name, bytes] of Object.entries(ask.models) as [ReadingModel, ArrayBuffer][]) help[name] = await session(bytes)
  return undefined
}

// ── ведучий ──────────────────────────────────────────────────────────────────

/** Позначка в браузері: відеокарта цього пристрою вже підвела. */
const NO_GPU = "no-gpu"

async function hasGpu(wanted: boolean | undefined, store: Store): Promise<boolean> {
  if (!(wanted ?? (machine().gpu && !(await store.marked(NO_GPU))))) return false
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<{ isFallbackAdapter?: boolean; info?: { isFallbackAdapter?: boolean } } | null> } }).gpu
  // Драйвер, що мовчить, не має тримати людину: за п'ять секунд читатиме процесор.
  const adapter = gpu && (await Promise.race([gpu.requestAdapter().catch(() => null), new Promise<null>((r) => setTimeout(r, 5000, null))]))
  return !!adapter && !(adapter.isFallbackAdapter ?? adapter.info?.isFallbackAdapter)
}

/** Скільки чекати на модель, коли рахує відеокарта: плитка чи нотоносець — це частки секунди, перший раз — кілька секунд. */
const SILENT = 60_000

/** Карта була й зникла: драйвер перезапустився, комп'ютер прокинувся. Наступного разу вона, може, й працюватиме. */
class CardGone extends Error {}

/** Замовкла карта не скаржиться — рушій моделей просто не відповідає. gone — обіцянка, що ламається, коли карти не стало. */
async function answered<T>(work: Promise<T>, gone: Promise<never>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const silence = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error("The graphics card doesn't answer")), SILENT)
  })
  try {
    return await Promise.race([work, gone, silence])
  } finally {
    clearTimeout(timer)
  }
}

/** Рушій для процесора потрібен завжди: ним працюють помічники, і він читає, коли відеокарта підвела. */
const filesFor = (gpu: boolean): OmrFile[] => Object.values(FILES).filter((f) => gpu || f !== FILES.runtimeGpu)

/**
 * Чим читати на цьому пристрої. Комп'ютер — помічники (половина ядер, до чотирьох: далі вони лише чекають один на
 * одного; кожен займає 110–330 МБ, у Safari до 450) і відеокарта. Телефон закриває сторінку, що взяла понад гігабайт
 * із чимось, тож там помічників немає: усе по черзі рахує ведучий, одним рушієм моделей. Відеокарта — лише на Android
 * із вісьмома гігабайтами: у Safari сторінка з нею й помічником бере 2,3 ГБ, а без них 0,9–1,1.
 */
function machine(): { helpers: number; gpu: boolean } {
  const { hardwareConcurrency = 2, deviceMemory, userAgent, maxTouchPoints = 0 } = navigator as Navigator & { deviceMemory?: number }
  const phone = /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) || (maxTouchPoints > 1 && /Macintosh/.test(userAgent))
  // Скільки пам'яті, кажуть лише Chrome та Edge (8 — це «вісім і більше»).
  if (phone) return { helpers: 0, gpu: (deviceMemory ?? 0) >= 8 }
  const byMemory = deviceMemory === undefined ? 3 : deviceMemory <= 2 ? 1 : deviceMemory <= 4 ? 2 : 4
  return { helpers: Math.max(1, Math.min(byMemory, hardwareConcurrency >> 1)), gpu: true }
}

type StaffImage = Parameters<StaffReader>[0]
type ReadAsk = Extract<Ask, { type: "read" }>

/** Прочитати; відеокарта чи її драйвер підвели (або їй забракло пам'яті) — те саме рахує процесор. */
async function read(ask: ReadAsk): Promise<OmrResult> {
  const store = new Store(ask.base)
  const gpu = await hasGpu(ask.gpu, store)
  try {
    return await readWith(ask, store, gpu)
  } catch (error) {
    if (!gpu || error instanceof StoreError || (error instanceof ReadError && error.kind !== "model")) throw error
    console.warn(`Розпізнавання без відеокарти: ${messageOf(error)}`)
    const result = await readWith(ask, store, false)
    // Без карти вийшло — отже, винна вона, і щоразу чекати на неї нема чого.
    if (!(error instanceof CardGone)) await store.mark(NO_GPU)
    return result
  }
}

async function readWith({ base, files, helpers }: ReadAsk, store: Store, gpu: boolean): Promise<OmrResult> {
  const count = helpers ?? machine().helpers
  const need = filesFor(gpu)
  const missing = await store.missing(need)
  const total = missing.reduce((n, f) => n + f.bytes, 0)
  let loaded = 0
  if (total) post({ type: "load", done: 0, total })
  const get = async (f: OmrFile) =>
    (
      await store.get(f, (n) => {
        loaded += n
        post({ type: "load", done: loaded, total })
      })
    ).buffer

  setCvLoader(async () => (await import(/* @vite-ignore */ base + opencvFile())).load() as Promise<{ cv: Cv }>)
  const pool = new Pool()
  const own: Session[] = []
  /**
   * Рушій із відеокартою веде одну модель за раз: поки перша чекає на карту, друга (хоч би вона рахувала на процесорі)
   * стає на її місце, і обидві завмирають назавжди. Тож у ведучому всі вони — по черзі.
   */
  let gone = new Promise<never>(() => undefined)
  const turn = oneByOne((run: () => ReturnType<Session["run"]>) => answered(run(), gone))
  try {
    const mine = async (f: OmrFile, onGpu = false): Promise<Session> => {
      const making = session(await get(f), onGpu)
      const s = await (gpu ? answered(making, gone) : making)
      own.push(s)
      return gpu ? { ...s, run: (feeds) => turn(() => s.run(feeds)) } : s
    }
    // Рушій моделей для процесора — і собі (без відеокарти), і помічникам.
    const runtime = await get(FILES.runtime)
    const ort = await startRuntime(gpu, gpu ? await get(FILES.runtimeGpu) : count ? runtime.slice(0) : runtime)
    // Найбільша модель — першою: її тимчасові копії лишають у пам'яті рушія місце, куди стають решта.
    const rest: ReadingModel[] = gpu ? ["decoder"] : ["decoder", "segmentation", "encoder"]
    const alone: Reading = {}
    if (!count) for (const name of rest) alone[name] = await mine(FILES[name])
    const small = {
      staffRelations: new StaffRelationModel(await mine(FILES.staffRelations)),
      staffPieces: new StaffRelationModel(await mine(FILES.staffPieces)),
      numbers: new NumberReader(await mine(FILES.numbers)),
      text: textModel(await mine(FILES.text)),
    }
    let onGpu: { tile: TileReader; encode: (image: StaffImage) => Promise<Tensor> } | null = null
    if (gpu) {
      const segmentation = await mine(FILES.segmentation, true)
      const card = (await ort.env.webgpu.device) as unknown as { lost: Promise<{ message: string }> } | undefined
      if (card) {
        gone = card.lost.then(({ message }): never => {
          throw new CardGone(`The graphics card is gone: ${message}`)
        })
        gone.catch(() => undefined)
      }
      const encoder = await mine(FILES.encoder, true)
      const encode = (image: StaffImage) => new Encoder(encoder).generate(transform(image), [1, 1, image.height, image.width])
      // Черга й тут: інакше дані всіх плиток лежали б у пам'яті разом.
      onGpu = { tile: oneByOne(tileReader(segmentation)), encode: oneByOne(encode) }
      await probe(onGpu)
    }
    let run: <T>(task: HelperTask) => Promise<T>
    if (count) {
      const models: Partial<Record<ReadingModel, ArrayBuffer>> = {}
      for (const name of rest) models[name] = await get(FILES[name])
      const start = Array.from({ length: count }, () => pool.add(new Worker(self.location.href, { type: "module" }), runtime, models))
      await Promise.all([loadCv(), ...start])
      // Помічники вже розгорнули свої копії.
      for (const b of [runtime, ...Object.values(models)]) freeBuffer(b)
      run = (task) => pool.run(task)
    } else {
      if (gpu) freeBuffer(runtime)
      await loadCv()
      run = oneByOne((task: HelperTask) => work(alone, task)) as typeof run
    }
    // Рушій для відеокарти лишається, хоч би цього разу читав процесор: інакше він завантажувався б щоразу.
    void store.tidy(Object.values(FILES))

    const staff: StaffReader = async (image) => {
      let symbols: EncodedSymbol[]
      if (onGpu) {
        const context = await onGpu.encode(image)
        symbols = await run({ type: "context", data: context.data as Float32Array, dims: [...context.dims] })
      } else symbols = await run({ type: "staff", image: { ...image, data: image.data.slice() } })
      return symbols.map((s) => Object.assign(Object.create(EncodedSymbol.prototype), s))
    }
    const page: PageModels = { ...small, tile: onGpu?.tile ?? ((gray) => run({ type: "tile", gray })), staff, chars: CHARS }

    const options = { assets: base + pdfjsFolder() }
    const pages = await countPages(files, options)
    const result: OmrResult = { xml: [], large: false, skipped: [], original: await printed(files), pages: [], helpers: pool.size, gpu }
    let times: (TimeSignature | null)[] | null = null
    let n = 0
    for await (const { image } of drawPages(files, options)) {
      n++
      post({ type: "progress", page: n, pages, part: 0 })
      try {
        const read = await readPage(image, page, times, (part) => post({ type: "progress", page: n, pages, part }))
        result.xml.push(...read.xml.map((x) => serialize(x, { declaration: true })))
        result.large ||= read.large
        result.pages.push({ page: n, staffs: read.staffs.length, seconds: read.seconds })
        times = lastTimeSignatures(read.xml[read.xml.length - 1])
      } catch (error) {
        if (!(error instanceof NoStaffDetectedError)) throw error
        result.skipped.push(n)
      }
    }
    if (!result.xml.length) throw new ReadError("no-music", "No staffs were found on any page")
    return result
  } finally {
    pool.close()
    // Від карти, що замовкла, відповіді не дочекатися й тут.
    await Promise.race([Promise.all(own.map((s) => s.release().catch(() => undefined))), new Promise((r) => setTimeout(r, 3000))])
  }
}

/** Скільки сторінок PDF звіряти з надрукованим текстом. */
const PRINTED_PAGES = 40

/** Текстовий шар PDF, набраного в нотній програмі: слова й знаки там без помилок, і редактор звірить із ними прочитане. */
async function printed(files: Blob[]): Promise<OmrResult["original"]> {
  if (files.length !== 1 || (await files[0].slice(0, 5).text()) !== "%PDF-") return null
  try {
    const { pdfOriginal } = await import("../../../lib/nota/pdf-text.ts")
    const original = await pdfOriginal(await files[0].arrayBuffer(), { maxPages: PRINTED_PAGES })
    return original.letters || original.noteHeads ? original : null
  } catch {
    return null
  }
}

/** Завдання — по черзі, хоч би скільки їх просили водночас. */
function oneByOne<A, B>(run: (a: A) => Promise<B>): (a: A) => Promise<B> {
  let last: Promise<unknown> = Promise.resolve()
  return (a) => {
    const next = last.then(() => run(a))
    last = next.catch(() => undefined)
    return next
  }
}

/** Рядок тексту → імовірності літер (PP-OCRv5, лише кирилиця й латиниця). */
function textModel(s: Session): TextModel {
  return async (line, width) => {
    const data = new Float32Array(3 * line.length)
    for (let c = 0; c < 3; c++) for (let i = 0; i < line.length; i++) data[c * line.length + i] = line[i] * 2 - 1
    const out = (await s.run({ x: { data, dims: [1, 3, 48, width], type: "float32" } }))[s.outputNames[0]]
    return { data: out.data as Float32Array, steps: out.dims[1], classes: out.dims[2] }
  }
}

// ── повідомлення ─────────────────────────────────────────────────────────────

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

self.addEventListener("message", async ({ data }: MessageEvent<Ask | HelperAsk>) => {
  if (data.type !== "read" && data.type !== "size") {
    let answer: HelperAnswer
    try {
      answer = { type: "value", value: await helper(data) }
    } catch (error) {
      answer = { type: "failed", message: messageOf(error) }
    }
    return self.postMessage(answer)
  }
  try {
    if (data.type === "size") {
      const store = new Store(data.base)
      const need = filesFor(await hasGpu(data.gpu, store))
      const missing = await store.missing(need)
      const sum = (l: OmrFile[]) => l.reduce((n, f) => n + f.bytes, 0)
      return post({ type: "size", missing: sum(missing), total: sum(need) })
    }
    post({ type: "done", result: await read(data) })
  } catch (error) {
    const message = messageOf(error)
    const kind: OmrErrorKind =
      error instanceof ReadError && error.kind !== "model" ? error.kind : error instanceof StoreError ? "download" : OUT_OF_MEMORY.test(message) || error instanceof RangeError ? "memory" : "failed"
    post({ type: "error", kind, message, page: error instanceof ReadError ? error.page : undefined })
  }
})
