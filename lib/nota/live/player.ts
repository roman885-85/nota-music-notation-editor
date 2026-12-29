"use client"

/**
 * Живі ноти в програвачі: сторінка керує потоками-робітниками (worker.ts — складають партії й рахують звук) і
 * звуковим потоком (public/live/nota-live-processor-v1.js — грає його за часом секвенсора).
 *
 * Сторінка знає партитуру (рядки з нотами — toMidi `live`), темп і мікшер; звук до неї не заходить — шматки йдуть
 * від робітників просто у звуковий потік.
 */
import type { LiveLine } from "../midi"
import { LIVE_INDEX, LIVE_PACKS, livePack, livePacksHere, packUrls } from "./packs"
import { volumeGain } from "./level"
import { CHUNK_SECONDS, type FromWorker, type MainToWorklet, type RenderMessage, type ToWorker, type WorkletToMain } from "./protocol"
import type { LineSpec } from "./score"
import { lineSpecs, type PlayerSpec } from "./seats"

/** Скільки секунд звуку живих рядків має бути готово, перш ніж пускати гру. */
const START_SECONDS = 1.6
/** Скільки після кінця п'єси ще рахувати звук: остання нота згасає, як її закінчив музикант. */
export const LIVE_TAIL_SECONDS = 2
/** Довше за це на готовність не чекаємо (робітник не відповів) — гра йде далі, а рядок довантажиться. */
const READY_TIMEOUT_MS = 12000

export type LiveStatus = Extract<WorkletToMain, { type: "status" }>
type Status = LiveStatus

/**
 * Журнал для самоперевірки програми (desktop/scripts/live-check.mjs): якщо сторінка завела список
 * `globalThis.__notaLiveLog`, сюди пишеться, що кажуть звуковий потік і робітники. Без списку — нічого.
 */
export function liveDebug(what: string, m: unknown = null) {
  const log = (globalThis as { __notaLiveLog?: unknown[] }).__notaLiveLog
  if (log && log.length < 20000) log.push({ at: Math.round(performance.now()), what, m })
}

let available: Promise<number[]> | null = null
/**
 * Які інструменти можуть грати живими нотами тут: програми, чиї пакети є (на сайті — LIVE_INDEX, у програмі — ті, що
 * завантажено з бібліотеки). Порожньо — живих нот немає (браузер без потоків чи без звукових модулів, пакети не
 * поклали) — тоді все грає, як раніше, банками.
 */
export function liveAvailable(): Promise<number[]> {
  if (typeof Worker === "undefined" || typeof AudioWorkletNode === "undefined") return Promise.resolve([])
  const mine = livePacksHere()
  if (mine) return Promise.resolve(mine)
  available ??= (async () => {
    try {
      const res = await fetch(LIVE_INDEX)
      if (!res.ok) return []
      const have = new Set(((await res.json()) as { packs?: string[] }).packs ?? [])
      return Object.entries(LIVE_PACKS)
        .filter(([, p]) => packUrls(p).every((url) => have.has(url.slice(url.lastIndexOf("/") + 1))))
        .map(([program]) => Number(program))
    } catch {
      return []
    }
  })()
  return available
}

const players = new WeakMap<AudioContext, LivePlayer>()
/** Програвач живих нот цього звукового контексту (один на двигун); out — куди йде звук (перед залом). */
export function livePlayerFor(ctx: AudioContext, out: AudioNode): LivePlayer | null {
  let p = players.get(ctx)
  if (!p) {
    try {
      p = new LivePlayer(ctx, out)
    } catch {
      return null
    }
    players.set(ctx, p)
  }
  return p
}

function makeWorker(): Worker {
  return new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })
}

/** Скільки робітників: рядки одного інструмента рахує один робітник, різні інструменти — різні. */
function poolSize(): number {
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4
  return Math.max(1, Math.min(3, cores - 2))
}

/**
 * Скільки одноголосих партій пристрій устигає складати наживо: [hardwareConcurrency від, партій]. Партія коштує близько
 * 1,5 % ядра (i9-10900F, 29.12; браузер каже про нього «10»), тож комп'ютеру лишається запас у кілька разів; телефон
 * (TOUCH_PARTS) рахує вдвічі-втричі повільніше, і записи він ще й докачує.
 */
const PARTS: readonly [number, number][] = [[10, 120], [8, 72], [0, 36]]
const TOUCH_PARTS = 16
/**
 * Партії всіх рядків. Музикантів у групах (seats.ts) — стільки, щоб пристрій устиг: на сенсорному екрані й у великій
 * партитурі на слабшому комп'ютері кожен голос групи веде один музикант замість двох.
 */
function specsOf(lines: LiveLine[]): Map<LiveLine, PlayerSpec[]> {
  const nav = typeof navigator !== "undefined" ? navigator : undefined
  const threads = nav?.hardwareConcurrency || 4
  const room = (nav?.maxTouchPoints ?? 0) > 0 ? TOUCH_PARTS : PARTS.find(([from]) => threads >= from)![1]
  const parts = (most?: number) => new Map(lines.map((l) => [l, lineSpecs(l, most)]))
  const all = parts()
  return [...all.values()].flat().reduce((n, s) => n + s.voices.length, 0) <= room ? all : parts(1)
}

/**
 * Розкласти рядки по робітниках: усі рядки одного пакета — в одного (він тримає записи й стежить, щоб дві партії
 * одного інструмента не взяли той самий уривок одночасно); пакет лишається в того робітника, де вже завантажений.
 */
function assign(specs: LineSpec[], home: Map<string, number>, workers: number): LineSpec[][] {
  const out: LineSpec[][] = Array.from({ length: workers }, () => [])
  const load = new Array(workers).fill(0)
  const notes = (s: LineSpec) => s.voices.reduce((n, v) => n + v.length, 0)
  const byUrl = new Map<string, LineSpec[]>()
  for (const s of specs) (byUrl.get(s.url) ?? byUrl.set(s.url, []).get(s.url)!).push(s)
  const groups = [...byUrl.entries()].sort((a, b) => b[1].reduce((n, s) => n + notes(s), 0) - a[1].reduce((n, s) => n + notes(s), 0))
  // спершу ті, що вже мають дім
  for (const pass of [true, false])
    for (const [url, list] of groups) {
      const had = home.get(url)
      if ((had !== undefined && had < workers) !== pass) continue
      let w = had !== undefined && had < workers ? had : 0
      if (!pass) for (let i = 1; i < workers; i++) if (load[i] < load[w]) w = i
      home.set(url, w)
      out[w].push(...list)
      load[w] += list.reduce((n, s) => n + notes(s), 0) + 1
    }
  return out
}

export class LivePlayer {
  readonly node: AudioWorkletNode
  private readonly workers: Worker[] = []
  private readonly home = new Map<string, number>()
  private gen = 0
  private key = ""
  private lines: LiveLine[] = []
  /** Партії рядка: в інструмента одна, у групи — кожного музиканта (seats.ts). */
  private parts = new Map<number, number[]>()
  private mixKey = ""
  private audible = new Set<number>()
  private needs = new Map<number, (ok: boolean) => void>()
  private needId = 0
  private renders = new Map<number, { resolve: (v: { left: Float32Array; right: Float32Array }) => void; reject: (e: Error) => void; progress?: (p: number) => void }>()
  private renderId = 0
  /** Останній стан звукового потоку. */
  status: Status | null = null
  /** Стан змінився (брак звуку, секвенсор не знайдено). */
  onStatus: ((s: Status) => void) | null = null
  /** Записів цих інструментів (програми LIVE_PACKS) не отримали — хай грають банки. */
  onLost: ((programs: number[]) => void) | null = null

  constructor(
    private readonly ctx: AudioContext,
    out: AudioNode,
  ) {
    this.node = new AudioWorkletNode(ctx, "nota-live", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] })
    this.node.connect(out)
    this.node.port.onmessage = (e: MessageEvent<WorkletToMain>) => {
      const m = e.data
      if (m.type === "ready") {
        this.needs.get(m.id)?.(!m.stale)
        this.needs.delete(m.id)
      } else if (m.type === "status") {
        liveDebug("status", m)
        this.status = m
        this.onStatus?.(m)
      }
    }
    const n = poolSize()
    for (let i = 0; i < n; i++) {
      const w = makeWorker()
      const ch = new MessageChannel()
      this.toWorker(w, { type: "port", port: ch.port1 }, [ch.port1])
      this.toWorklet({ type: "port", port: ch.port2 }, [ch.port2])
      w.onmessage = (e: MessageEvent<FromWorker>) => this.fromWorker(e.data)
      this.workers.push(w)
    }
  }

  private toWorker(w: Worker, m: ToWorker, transfer: Transferable[] = []) {
    w.postMessage(m, transfer)
  }

  private toWorklet(m: MainToWorklet, transfer: Transferable[] = []) {
    this.node.port.postMessage(m, transfer)
  }

  private fromWorker(m: FromWorker) {
    if (m.type === "planned" || m.type === "error" || m.type === "lost") liveDebug(m.type, m)
    if (m.type === "lost" && m.gen === this.gen) this.onLost?.(Object.entries(LIVE_PACKS).filter(([, p]) => packUrls(p).some((url) => m.urls.includes(url))).map(([program]) => Number(program)))
    if (m.type === "progress") this.renders.get(m.id)?.progress?.(m.part)
    else if (m.type === "rendered") {
      this.renders.get(m.id)?.resolve({ left: m.left, right: m.right })
      this.renders.delete(m.id)
    } else if (m.type === "error" && m.id !== undefined) {
      this.renders.get(m.id)?.reject(new Error(m.message))
      this.renders.delete(m.id)
    }
  }

  /** Чи є в партитурі живі рядки. */
  get active(): boolean {
    return this.lines.length > 0
  }

  /**
   * Партитура: живі рядки (toMidi `live`), темп (1 — як записано) і кінець п'єси, с. Ті самі ноти з тим самим темпом
   * — нічого не робить; інакше партії складаються наново.
   */
  setScore(lines: LiveLine[], rate: number, end: number): void {
    const key = JSON.stringify([rate, end, this.ctx.sampleRate, lines.map((l) => [l, livePack(l.program)])])
    if (key === this.key) return
    this.key = key
    this.lines = lines.filter((l) => livePack(l.program))
    const players = specsOf(this.lines)
    this.parts = new Map([...players].map(([l, list]) => [l.line, list.map((s) => s.id)]))
    const gen = ++this.gen
    liveDebug("score", { gen, lines: this.lines.length, players: [...players.values()].flat().length, rate, end })
    const SR = this.ctx.sampleRate
    const total = end + LIVE_TAIL_SECONDS * rate
    this.toWorklet({
      type: "score",
      gen,
      rate,
      chunk: Math.round(SR * CHUNK_SECONDS),
      length: Math.ceil((total / Math.max(0.05, rate)) * SR),
      tail: Math.round(LIVE_TAIL_SECONDS * SR),
      lines: this.lines.flatMap((l) => players.get(l)!.map((s) => ({ id: s.id, gain: volumeGain(l.volume), pan: s.pan }))),
    })
    const parts = assign([...players.values()].flat(), this.home, this.workers.length)
    this.workers.forEach((w, i) => this.toWorker(w, { type: "score", gen, SR, rate, end: total, lines: parts[i], audible: [...this.audible] }))
    // мікшер — наново: рядки нової партитури починають зі своєї гучності
    this.mixKey = ""
  }

  /** Мікшер: гучність рядка (1 — як записано; 0 — вимкнено чи заглушено «соло» інших). */
  setMix(mix: { line: number; gain: number }[]): void {
    const key = JSON.stringify(mix)
    if (key === this.mixKey) return
    this.mixKey = key
    const all = mix.flatMap((m) => (this.parts.get(m.line) ?? []).map((id) => ({ id, gain: m.gain })))
    this.toWorklet({ type: "mix", lines: all })
    const audible = new Set(all.filter((m) => m.gain > 0).map((m) => m.id))
    const same = audible.size === this.audible.size && [...audible].every((x) => this.audible.has(x))
    this.audible = audible
    if (!same) for (const w of this.workers) this.toWorker(w, { type: "audible", gen: this.gen, audible: [...audible] })
  }

  /**
   * Дочекатись, поки від місця at (с п'єси) є звук усіх чутних живих рядків. false — не дочекались (гру можна
   * пускати: рядок вступить, щойно порахується) або прохання замінене новішим.
   */
  ready(at: number, why = "", seconds = START_SECONDS): Promise<boolean> {
    if (!this.active) return Promise.resolve(true)
    const id = ++this.needId
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.needs.delete(id)
        resolve(false)
      }, READY_TIMEOUT_MS)
      this.needs.set(id, (ok) => {
        clearTimeout(timer)
        liveDebug("ready", { id, at, ok })
        resolve(ok)
      })
      liveDebug("need", { id, at, why })
      this.toWorklet({ type: "need", id, at, span: seconds })
    })
  }

  /** Людина спинила гру: звук живих рядків згасає одразу, не дограючи хвоста останньої ноти. */
  hush(): void {
    this.toWorklet({ type: "hush" })
  }

  /** Порахувати звук рядків цілком (проба інструмента): моно в стерео за гучністю й панорамою. */
  render(m: Omit<RenderMessage, "type" | "id">, progress?: (p: number) => void): Promise<{ left: Float32Array; right: Float32Array }> {
    const id = ++this.renderId
    const url = m.lines[0]?.url
    const w = this.workers[(url !== undefined ? this.home.get(url) : undefined) ?? 0] ?? this.workers[0]
    return new Promise((resolve, reject) => {
      this.renders.set(id, { resolve, reject, progress })
      this.toWorker(w, { type: "render", id, ...m })
    })
  }
}

/**
 * Звук живих рядків цілком — для файлу (lib/nota/audio-export.ts): свої тимчасові робітники (гра тим часом не
 * зупиняється), рядки розкладено по них за інструментами; повертає суму в стерео.
 */
export async function renderLive(
  lines: (LineSpec & { level: number; pan: number })[],
  o: { SR: number; rate: number; end: number },
  progress?: (part: number) => void,
): Promise<{ left: Float32Array; right: Float32Array } | null> {
  if (!lines.length || typeof Worker === "undefined") return null
  const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2, new Set(lines.map((l) => l.url)).size))
  const parts = assign(lines, new Map(), n) as (LineSpec & { level: number; pan: number })[][]
  const done = new Array(n).fill(0)
  const jobs = parts.map((list, i) => {
    if (!list.length) {
      done[i] = 1
      return Promise.resolve(null)
    }
    const w = makeWorker()
    return new Promise<{ left: Float32Array; right: Float32Array } | null>((resolve, reject) => {
      w.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data
        if (m.type === "progress") {
          done[i] = m.part
          progress?.(done.reduce((a, b) => a + b, 0) / n)
        } else if (m.type === "rendered") resolve({ left: m.left, right: m.right })
        else if (m.type === "error") reject(new Error(m.message))
      }
      w.onerror = (e) => reject(new Error(e.message || "живі ноти: робітник не запустився"))
      const msg: ToWorker = { type: "render", id: i + 1, SR: o.SR, rate: o.rate, end: o.end, lines: list }
      w.postMessage(msg)
    }).finally(() => w.terminate())
  })
  const got = (await Promise.all(jobs)).filter((x): x is { left: Float32Array; right: Float32Array } => x !== null)
  if (!got.length) return null
  const [first, ...rest] = got
  for (const r of rest)
    for (let i = 0; i < first.left.length && i < r.left.length; i++) {
      first.left[i] += r.left[i]
      first.right[i] += r.right[i]
    }
  return first
}
