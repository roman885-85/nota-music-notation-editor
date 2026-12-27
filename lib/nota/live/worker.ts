/**
 * Потік-робітник живих нот: вантажить пакети записів, складає партії (score.ts) і рахує їхній звук.
 *
 * Для гри — шматками по секунді наперед від місця гри, просто у звуковий потік (свій канал повідомлень): спершу те,
 * що зазвучить найближчим часом, у всіх чутних рядках, потім далі. Для звуку у файл і проби інструмента — цілком.
 *
 * На сайті пакети докачуються (Pack.remote): записи просяться в тому самому порядку — найближчі секунди першими, — і
 * рахується те, що вже прийшло. Коротку п'єсу докачуємо всю одразу: далі вона грає й без мережі.
 */
import { OpusDecoder } from "opus-decoder"
import { Blocks, Pack, type Decoder } from "./pack"
import { LiveScore } from "./score"
import { panGains } from "./level"
import type { FromWorker, RenderMessage, ScoreMessage, ToWorker, ToWorklet, WorkletToWorker } from "./protocol"

const scope = self as unknown as { postMessage(m: FromWorker, t?: Transferable[]): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null }

/** Скільки секунд звуку тримати наперед від місця гри й скільки — позаду. */
const AHEAD = 12
const BEHIND = 1
/** Записи з сервера: найближчі секунди — окремо й першими; далі AHEAD; а у великій партитурі — ще до FAR. */
const NOW = 3
const FAR = 36
/** Нову пачку далеких записів просимо, коли готового лишилось на стільки секунд: рідше, зате сусідні — одним запитом. */
const LOW = 20
/** П'єсу, якій треба не більше стількох байтів записів, докачуємо всю. */
const LIGHT = 8 * 1024 * 1024
/** Сервер не відповів — просимо знову за стільки мс. */
const AGAIN = 3000

/**
 * Розпаковані секунди записів, спільні для всіх пакетів цього робітника: по 190 КБ. Щонайбільше 400 (77 МБ); одній
 * партії вистачає 120 (23 МБ) — пам'ять телефона.
 */
const blocks = new Blocks(400)
const keepBlocks = (lines: number) => {
  blocks.limit = Math.min(400, 80 + 40 * lines)
}
let decoder: Promise<Decoder> | null = null
const packs = new Map<string, Promise<Pack>>()

function getDecoder(): Promise<Decoder> {
  decoder ??= (async () => {
    // Записи в пакетах — моно, 48 кГц.
    const opus = new OpusDecoder({ channels: 1, sampleRate: 48000 })
    await opus.ready
    return { decode: (p: Uint8Array[]) => opus.decodeFrames(p).channelData[0] }
  })()
  return decoder
}

function getPack(url: string): Promise<Pack> {
  let p = packs.get(url)
  if (!p) {
    p = getDecoder().then((dec) => Pack.open(url, dec, blocks))
    packs.set(url, p)
    p.catch(() => packs.delete(url))
  }
  return p
}

/** Пакети рядків; lost — ті, яких не отримали. */
async function loadPacks(urls: Iterable<string>): Promise<{ packs: Map<string, Pack>; lost: string[] }> {
  const out = new Map<string, Pack>()
  const lost: string[] = []
  await Promise.all(
    [...new Set(urls)].map(async (u) => {
      try {
        out.set(u, await getPack(u))
      } catch {
        lost.push(u)
      }
    }),
  )
  return { packs: out, lost }
}

/** Дати дорогу повідомленням (місце гри, нова партитура) між шматками рахунку. */
const breath = new MessageChannel()
const waiting: (() => void)[] = []
breath.port1.onmessage = () => waiting.shift()?.()
const yieldNow = (): Promise<void> =>
  new Promise((resolve) => {
    waiting.push(resolve)
    breath.port2.postMessage(0)
  })

type Stream = {
  gen: number
  score: LiveScore
  /** Номер рядка партитури для кожного рядка score.lines. */
  ids: number[]
  chunk: number
  chunks: number
  audible: Set<number>
  /** Що вже віддано: рядок × 65536 + шматок. */
  sent: Set<number>
  from: number
  to: number
  /** Пакети докачуються: чиї записи вже просили і які вже тут (ті самі номери шматків). */
  remote: boolean
  asked: Set<number>
  here: Set<number>
  /** П'єса невелика — докачати всю. */
  light: boolean
}

let port: MessagePort | null = null
let stream: Stream | null = null
let serial = 0
/** Місце гри від звукового потоку й номер партитури, якої воно стосується (може прийти раніше, ніж партії складено). */
let pos = 0
let posGen = -1
let pumping = false
/** Рахунок чекає на записи з сервера: розбудити (прийшли, перемотали, нова партитура). */
let wake: (() => void) | null = null
/** Чутні рядки від сторінки (мікшер): можуть прийти, поки партії ще складаються, — тоді чекають тут. */
let heard: { gen: number; audible: number[] } | null = null

function toWorklet(m: ToWorklet, transfer: Transferable[] = []) {
  port?.postMessage(m, transfer)
}

async function setScore(m: ScoreMessage) {
  const turn = ++serial
  stream = null
  const t0 = performance.now()
  const { packs: loaded, lost } = await loadPacks(m.lines.map((l) => l.url))
  if (turn !== serial) return
  // Пакета не отримали — сторінка віддасть ці рядки банкам (і надішле нову партитуру).
  if (lost.length) scope.postMessage({ type: "lost", gen: m.gen, urls: lost })
  keepBlocks(m.lines.length)
  const score = new LiveScore(loaded, m.lines, { SR: m.SR, rate: m.rate, end: m.end })
  const chunk = Math.round(m.SR)
  const ids = score.lines.map((l) => l.spec.id)
  // Рядки без звуку (пакета немає чи жодної ноти) — звуковий потік на них не чекає.
  for (const l of m.lines) if (!ids.includes(l.id)) toWorklet({ type: "none", gen: m.gen, line: l.id })
  const remote = [...loaded.values()].some((p) => p.remote)
  stream = {
    gen: m.gen, score, ids, chunk, chunks: Math.ceil(score.length / chunk), audible: new Set(heard?.gen === m.gen ? heard.audible : m.audible), sent: new Set(), from: 0, to: 0,
    remote, asked: new Set(), here: new Set(), light: remote && score.missing() <= LIGHT,
  }
  scope.postMessage({ type: "planned", gen: m.gen, lines: ids, ms: Math.round(performance.now() - t0) })
  void pump()
}

/** Відліки виходу шматка c. */
const span = (s: Stream, c: number): [number, number] => [c * s.chunk, Math.min(s.score.length, (c + 1) * s.chunk)]

/** Чи записи для шматка вже тут. */
function here(s: Stream, li: number, c: number): boolean {
  const key = li * 65536 + c
  if (!s.remote || s.here.has(key)) return true
  if (!s.score.lines[li].pack.has(s.score.needs(li, ...span(s, c)))) return false
  s.here.add(key)
  return true
}

/** Попросити в сервера записи від місця гри: найближче — першим, чутні рядки — перед рештою. */
function fetchAhead(s: Stream, first: number) {
  if (!s.remote) return
  const ask = (from: number, to: number, audible: boolean) => {
    const want = new Map<Pack, { spans: [number, number, number][]; keys: number[] }>()
    for (let c = from; c < Math.min(to, s.chunks); c++)
      for (let li = 0; li < s.ids.length; li++) {
        const key = li * 65536 + c
        if (s.asked.has(key) || s.audible.has(s.ids[li]) !== audible) continue
        s.asked.add(key)
        const pack = s.score.lines[li].pack
        const w = want.get(pack) ?? want.set(pack, { spans: [], keys: [] }).get(pack)!
        w.spans.push(...s.score.needs(li, ...span(s, c)))
        w.keys.push(key)
      }
    for (const [pack, { spans, keys }] of want) {
      if (pack.has(spans)) continue
      pack.load(spans).then(
        () => wake?.(),
        (err) => {
          scope.postMessage({ type: "error", gen: s.gen, message: err instanceof Error ? err.message : String(err) })
          setTimeout(() => {
            for (const k of keys) s.asked.delete(k)
            void pump()
          }, AGAIN)
        },
      )
    }
  }
  for (const audible of [true, false]) {
    ask(first, first + NOW, audible)
    ask(first + NOW, first + AHEAD, audible)
    if (s.light) ask(first + AHEAD, s.chunks, audible)
    else if (s.ids.some((id, li) => s.audible.has(id) === audible && !s.asked.has(li * 65536 + Math.min(first + LOW, s.chunks - 1)))) ask(first + AHEAD, first + FAR, audible)
  }
  // Коротка п'єса — вся: і те, що до місця гри (перемотають назад).
  if (s.light) for (const audible of [true, false]) ask(0, first, audible)
}

/**
 * Наступний шматок, якого ще немає у звукового потоку: найближчий до місця гри, чутні рядки — першими. "wait" — такі є,
 * але їхні записи ще в дорозі.
 */
function nextJob(s: Stream, first: number): [number, number] | "wait" | null {
  let waits = false
  for (const pass of [true, false])
    for (let c = first; c < s.to; c++)
      for (let li = 0; li < s.ids.length; li++) {
        if (s.audible.has(s.ids[li]) !== pass || s.sent.has(li * 65536 + c)) continue
        if (here(s, li, c)) return [li, c]
        waits = true
      }
  return waits ? "wait" : null
}

async function pump() {
  if (pumping) {
    wake?.()
    return
  }
  pumping = true
  try {
    for (;;) {
      const s = stream
      if (!s || !port) break
      const first = Math.max(0, Math.min(s.chunks, Math.floor((posGen === s.gen ? pos : 0) / s.chunk)))
      const from = Math.max(0, first - BEHIND)
      const to = Math.min(s.chunks, first + AHEAD)
      if (from !== s.from || to !== s.to) {
        s.from = from
        s.to = to
        toWorklet({ type: "window", gen: s.gen, lines: s.ids, from, to })
        for (const k of s.sent) {
          const c = k % 65536
          if (c < from || c >= to) s.sent.delete(k)
        }
      }
      fetchAhead(s, first)
      const job = nextJob(s, first)
      if (!job) break
      if (job === "wait") {
        await new Promise<void>((resolve) => {
          wake = resolve
        })
        wake = null
        continue
      }
      const [li, c] = job
      let data: Float32Array | null = null
      try {
        data = s.score.render(li, ...span(s, c))
      } catch (err) {
        scope.postMessage({ type: "error", gen: s.gen, message: err instanceof Error ? err.message : String(err) })
      }
      s.sent.add(li * 65536 + c)
      toWorklet({ type: "chunk", gen: s.gen, line: s.ids[li], index: c, data }, data ? [data.buffer] : [])
      await yieldNow()
    }
  } finally {
    pumping = false
  }
}

/** Звук цілком: усі рядки, зведені за гучністю й панорамою, — секунда за секундою. */
async function renderAll(m: RenderMessage) {
  const { packs: loaded, lost } = await loadPacks(m.lines.map((l) => l.url))
  if (lost.length) throw new Error(`немає записів: ${lost.join(", ")}`)
  const score = new LiveScore(loaded, m.lines, { SR: m.SR, rate: m.rate, end: m.end })
  const N = score.length
  await Promise.all(score.lines.map((l, li) => l.pack.load(score.needs(li, 0, N), { soon: true })))
  const left = new Float32Array(N)
  const right = new Float32Array(N)
  const gains = score.lines.map((l) => {
    const spec = m.lines.find((x) => x.id === l.spec.id)!
    const [gl, gr] = panGains(spec.pan)
    return [gl * spec.level, gr * spec.level]
  })
  const step = Math.round(m.SR)
  for (let c = 0; c < N; c += step) {
    for (let li = 0; li < score.lines.length; li++) {
      const y = score.render(li, c, Math.min(N, c + step))
      if (!y) continue
      const [gl, gr] = gains[li]
      for (let j = 0; j < y.length; j++) {
        left[c + j] += y[j] * gl
        right[c + j] += y[j] * gr
      }
    }
    scope.postMessage({ type: "progress", id: m.id, part: Math.min(1, (c + step) / N) })
    await yieldNow()
  }
  scope.postMessage({ type: "rendered", id: m.id, left, right }, [left.buffer, right.buffer])
}

scope.onmessage = (e) => {
  const m = e.data
  if (m.type === "port") {
    port = m.port
    port.onmessage = (ev: MessageEvent<WorkletToWorker>) => {
      const w = ev.data
      if (w.type !== "pos") return
      pos = Math.max(0, w.pos)
      posGen = w.gen
      void pump()
    }
  } else if (m.type === "score") {
    void setScore(m).catch((err) => scope.postMessage({ type: "error", gen: m.gen, message: err instanceof Error ? err.message : String(err) }))
  } else if (m.type === "audible") {
    heard = { gen: m.gen, audible: m.audible }
    if (stream && stream.gen === m.gen) {
      stream.audible = new Set(m.audible)
      void pump()
    }
  } else if (m.type === "render") {
    void renderAll(m).catch((err) => scope.postMessage({ type: "error", id: m.id, message: err instanceof Error ? err.message : String(err) }))
  }
}
