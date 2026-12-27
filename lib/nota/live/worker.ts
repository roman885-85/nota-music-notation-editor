/**
 * Потік-робітник живих нот: вантажить пакети записів, складає партії (score.ts) і рахує їхній звук.
 *
 * Для гри — шматками по секунді наперед від місця гри, просто у звуковий потік (свій канал повідомлень): спершу те,
 * що зазвучить найближчим часом, у всіх чутних рядках, потім далі. Для звуку у файл і проби інструмента — цілком.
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

/** Розпаковані секунди записів (спільні для всіх пакетів цього робітника): 400 × 190 КБ ≈ 77 МБ. */
const blocks = new Blocks(400)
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
    p = (async () => {
      const [dec, res] = await Promise.all([getDecoder(), fetch(url)])
      if (!res.ok) throw new Error(`${url}: ${res.status}`)
      return new Pack(new Uint8Array(await res.arrayBuffer()), dec, blocks, url)
    })()
    packs.set(url, p)
    p.catch(() => packs.delete(url))
  }
  return p
}

async function loadPacks(urls: Iterable<string>): Promise<Map<string, Pack>> {
  const out = new Map<string, Pack>()
  await Promise.all(
    [...new Set(urls)].map(async (u) => {
      try {
        out.set(u, await getPack(u))
      } catch {
        // пакета немає — його рядки мовчать (про це скаже "none")
      }
    }),
  )
  return out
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
}

let port: MessagePort | null = null
let stream: Stream | null = null
let serial = 0
/** Місце гри від звукового потоку й номер партитури, якої воно стосується (може прийти раніше, ніж партії складено). */
let pos = 0
let posGen = -1
let pumping = false
/** Чутні рядки від сторінки (мікшер): можуть прийти, поки партії ще складаються, — тоді чекають тут. */
let heard: { gen: number; audible: number[] } | null = null

function toWorklet(m: ToWorklet, transfer: Transferable[] = []) {
  port?.postMessage(m, transfer)
}

async function setScore(m: ScoreMessage) {
  const turn = ++serial
  stream = null
  const t0 = performance.now()
  const loaded = await loadPacks(m.lines.map((l) => l.url))
  if (turn !== serial) return
  const score = new LiveScore(loaded, m.lines, { SR: m.SR, rate: m.rate, end: m.end })
  const chunk = Math.round(m.SR)
  const ids = score.lines.map((l) => l.spec.id)
  // Рядки без звуку (пакета немає чи жодної ноти) — звуковий потік на них не чекає.
  for (const l of m.lines) if (!ids.includes(l.id)) toWorklet({ type: "none", gen: m.gen, line: l.id })
  stream = { gen: m.gen, score, ids, chunk, chunks: Math.ceil(score.length / chunk), audible: new Set(heard?.gen === m.gen ? heard.audible : m.audible), sent: new Set(), from: 0, to: 0 }
  scope.postMessage({ type: "planned", gen: m.gen, lines: ids, ms: Math.round(performance.now() - t0) })
  void pump()
}

/** Наступний шматок, якого ще немає у звукового потоку: найближчий до місця гри, чутні рядки — першими. */
function nextJob(s: Stream, first: number): [number, number] | null {
  for (const pass of [true, false])
    for (let c = first; c < s.to; c++)
      for (let li = 0; li < s.ids.length; li++) {
        if (s.audible.has(s.ids[li]) !== pass) continue
        if (!s.sent.has(li * 65536 + c)) return [li, c]
      }
  return null
}

async function pump() {
  if (pumping) return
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
      const job = nextJob(s, first)
      if (!job) break
      const [li, c] = job
      let data: Float32Array | null = null
      try {
        data = s.score.render(li, c * s.chunk, Math.min(s.score.length, (c + 1) * s.chunk))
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
  const loaded = await loadPacks(m.lines.map((l) => l.url))
  const score = new LiveScore(loaded, m.lines, { SR: m.SR, rate: m.rate, end: m.end })
  const N = score.length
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
