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
import { createSession, freeBuffer, type Session, setOrt } from "../homr-web/homr/onnx.ts"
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
import type { Answer, Ask, HelperAnswer, HelperAsk, OmrErrorKind, OmrResult, ReadingModel } from "./protocol.ts"
import { type OmrFile, Store, StoreError } from "./store.ts"
import type { TextModel } from "./words.ts"

const post = (message: Answer) => self.postMessage(message)

/** Пам'ять скінчилась — на телефоні це звичайна річ, і людині треба сказати саме про це. */
const OUT_OF_MEMORY = /out of memory|memory access out of bounds|allocation failed|failed to allocate|Array buffer allocation|bad_alloc/i

// ── моделі ───────────────────────────────────────────────────────────────────

async function startRuntime(gpu: boolean, wasm: ArrayBuffer) {
  const ort = await (gpu ? import("onnxruntime-web/webgpu") : import("onnxruntime-web/wasm"))
  ort.env.logLevel = "error"
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmBinary = wasm
  setOrt(ort as never)
}

async function session(bytes: ArrayBuffer, gpu = false): Promise<Session> {
  const s = await createSession(new Uint8Array(bytes), gpu ? ["webgpu", "wasm"] : ["wasm"])
  // У сесії своя копія; WebKit інакше тримав би всі файли моделей до кінця читання.
  freeBuffer(bytes)
  return s
}

const decode = (decoder: Session, data: Float32Array, dims: number[]) => new ScoreDecoder(decoder).generate({ data, dims, type: "float32" })

// ── помічник ─────────────────────────────────────────────────────────────────

let help: { tile?: TileReader; encoder?: Encoder; decoder?: Session } | null = null

async function helper(ask: HelperAsk): Promise<unknown> {
  if (ask.type === "helper") {
    await startRuntime(false, ask.runtime)
    const sessions: Partial<Record<ReadingModel, Session>> = {}
    for (const [name, bytes] of Object.entries(ask.models) as [ReadingModel, ArrayBuffer][]) sessions[name] = await session(bytes)
    help = {
      tile: sessions.segmentation && tileReader(sessions.segmentation),
      encoder: sessions.encoder && new Encoder(sessions.encoder),
      decoder: sessions.decoder,
    }
    return undefined
  }
  if (ask.type === "tile") return help!.tile!(ask.gray)
  if (ask.type === "context") return decode(help!.decoder!, ask.data, ask.dims)
  const { image } = ask
  const context = await help!.encoder!.generate(transform(image), [1, 1, image.height, image.width])
  return decode(help!.decoder!, context.data as Float32Array, [...context.dims])
}

// ── ведучий ──────────────────────────────────────────────────────────────────

async function hasGpu(wanted: boolean | undefined): Promise<boolean> {
  if (wanted === false) return false
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<{ isFallbackAdapter?: boolean; info?: { isFallbackAdapter?: boolean } } | null> } }).gpu
  const adapter = await gpu?.requestAdapter().catch(() => null)
  return !!adapter && !(adapter.isFallbackAdapter ?? adapter.info?.isFallbackAdapter)
}

const filesFor = (gpu: boolean): OmrFile[] => Object.values(FILES).filter((f) => gpu || f !== FILES.runtimeGpu)

/**
 * Скільки помічників дати: половина ядер, до чотирьох (далі вони лише чекають один на одного); кожен займає 110–330 МБ.
 * Телефон — один: браузер на ньому закриває сторінку, що взяла понад гігабайт.
 */
function helpersByMachine(): number {
  const { hardwareConcurrency = 2, deviceMemory = 8, userAgent, maxTouchPoints } = navigator as Navigator & { deviceMemory?: number; maxTouchPoints?: number }
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) || ((maxTouchPoints ?? 0) > 1 && /Macintosh/.test(userAgent))) return 1
  const byMemory = deviceMemory <= 2 ? 1 : deviceMemory <= 4 ? 2 : 4
  return Math.max(1, Math.min(byMemory, hardwareConcurrency >> 1))
}

async function read({ base, files, helpers, gpu: wantGpu }: Extract<Ask, { type: "read" }>): Promise<OmrResult> {
  const gpu = await hasGpu(wantGpu)
  const store = new Store(base)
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
  try {
    // Спершу мале — своє, потім помічникам: у пам'яті щоразу лише один великий файл.
    const runtime = await get(FILES.runtime)
    const count = helpers || helpersByMachine()
    const mine = async (f: OmrFile, onGpu = false) => {
      const s = await session(await get(f), onGpu)
      own.push(s)
      return s
    }
    await startRuntime(gpu, gpu ? await get(FILES.runtimeGpu) : runtime.slice(0))
    const small = {
      staffRelations: new StaffRelationModel(await mine(FILES.staffRelations)),
      staffPieces: new StaffRelationModel(await mine(FILES.staffPieces)),
      numbers: new NumberReader(await mine(FILES.numbers)),
      text: textModel(await mine(FILES.text)),
    }
    const models: Partial<Record<ReadingModel, ArrayBuffer>> = {}
    let onGpu: { tile: TileReader; encoder: Encoder } | null = null
    if (gpu) onGpu = { tile: oneByOne(tileReader(await mine(FILES.segmentation, true))), encoder: new Encoder(await mine(FILES.encoder, true)) }
    else {
      models.segmentation = await get(FILES.segmentation)
      models.encoder = await get(FILES.encoder)
    }
    models.decoder = await get(FILES.decoder)
    const start = Array.from({ length: count }, () => pool.add(new Worker(self.location.href, { type: "module" }), runtime, models))
    await Promise.all([loadCv(), ...start])
    // Помічники вже розгорнули свої копії.
    for (const b of [runtime, ...Object.values(models)]) freeBuffer(b)
    void store.tidy(need)

    // На відеокарті — по одному: сесії ділять її між собою.
    const encode = onGpu && oneByOne((image: Parameters<StaffReader>[0]) => onGpu.encoder.generate(transform(image), [1, 1, image.height, image.width]))
    const staff: StaffReader = async (image) => {
      let symbols: EncodedSymbol[]
      if (encode) {
        const context = await encode(image)
        symbols = await pool.run({ type: "context", data: context.data as Float32Array, dims: [...context.dims] })
      } else symbols = await pool.run({ type: "staff", image: { ...image, data: image.data.slice() } })
      return symbols.map((s) => Object.assign(Object.create(EncodedSymbol.prototype), s))
    }
    const page: PageModels = { ...small, tile: onGpu?.tile ?? ((gray) => pool.run({ type: "tile", gray })), staff, chars: CHARS }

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
    await Promise.all(own.map((s) => s.release().catch(() => undefined)))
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
      const need = filesFor(await hasGpu(data.gpu))
      const missing = await new Store(data.base).missing(need)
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
