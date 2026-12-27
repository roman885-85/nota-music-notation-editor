/**
 * Великі файли звуку — шматками. Банк роялю важить 68 МБ, пакет живих нот флейти — 30 МБ, а пісні з них потрібно 4–5 і
 * 2–3 МБ: лише записи тих нот, що в ній прозвучать. На сайті качаються саме вони (запит Range — «байти від… до…»), тож
 * сайт грає тими самими записами, що й програма, і не важчий для телефона, ніж був. Прочитане лишається в браузері
 * (IndexedDB): наступна пісня докачує тільки те, чого ще не було, а раз відкрита грає й без мережі.
 *
 * Сервер шматків не дає (програма на комп'ютері читає файли з диска й віддає цілими) — приходить увесь файл, і далі все
 * йде, як раніше: про це каже openParts.
 */

/** Байти файла: від (включно) … до (не включно). */
export type Span = readonly [from: number, to: number]

/** Шматки з проміжком до GAP байтів — одним запитом: зайві кілобайти дешевші за ще одну дорогу до сервера. */
const GAP = 48 * 1024
/** Більшого запиту зі шматків не складаємо: кілька йдуть водночас, і те, чого чекають зараз, не стоїть за довгим. */
const LONG = 512 * 1024
/** Більший шматок (банк, узятий цілим) у браузері не лишаємо — зайняв би місце сотень записів. */
const KEEP = 4 * 1024 * 1024
/** Скільки запитів водночас (на сторінку чи робітника). */
const PARALLEL = 8
/** Спроби одного запиту: мережа телефона буває й зникає на мить. */
const PAUSES = [300, 1200]
/** Скільки чекати на сервер, перш ніж узяти початок файла зі збереженого (мережі немає чи ледь є). */
const HEAD_WAIT = 6000

// ── Черга запитів ──

let running = 0
/** Черга й ті, кого людина чекає просто зараз (проба інструмента, поки качається вся партитура). */
const queue: (() => void)[] = []
const urgent: (() => void)[] = []
async function turn<T>(job: () => Promise<T>, soon: boolean): Promise<T> {
  if (running >= PARALLEL) await new Promise<void>((go) => (soon ? urgent : queue).push(go))
  running++
  try {
    return await job()
  } finally {
    running--
    ;(urgent.shift() ?? queue.shift())?.()
  }
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

// ── Збережене в браузері ──

const DB = "nota-parts"
/** Скільки місця займати щонайбільше: більше — усе спочатку (записи однаково докачаються, коли знадобляться). */
const LIMIT = 300 * 1024 * 1024

let db: Promise<IDBDatabase | null> | null = null
function openDb(): Promise<IDBDatabase | null> {
  db ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null)
      const q = indexedDB.open(DB, 1)
      q.onupgradeneeded = () => {
        q.result.createObjectStore("parts")
        q.result.createObjectStore("files")
      }
      q.onsuccess = () => {
        // Інша вкладка оновлює базу чи браузер її закрив — далі без збереженого, до наступного відкриття.
        const forget = () => {
          q.result.close()
          db = null
        }
        q.result.onversionchange = forget
        q.result.onclose = forget
        resolve(q.result)
      }
      q.onerror = () => resolve(null)
      q.onblocked = () => resolve(null)
    } catch {
      // приватне вікно — без пам'яті
      resolve(null)
    }
  })
  return db
}

async function readSaved<T>(store: "parts" | "files", keys: string[]): Promise<(T | undefined)[]> {
  const d = await openDb()
  const none = () => keys.map(() => undefined)
  if (!d || !keys.length) return none()
  return new Promise((resolve) => {
    try {
      const s = d.transaction(store, "readonly").objectStore(store)
      const out: (T | undefined)[] = none()
      let left = keys.length
      const done = () => {
        if (--left === 0) resolve(out)
      }
      keys.forEach((k, i) => {
        const q = s.get(k)
        q.onsuccess = () => {
          out[i] = q.result as T | undefined
          done()
        }
        q.onerror = done
      })
    } catch {
      resolve(none())
    }
  })
}

/** Зберегти, не чекаючи: не вдалося — наступного разу докачається знову. */
async function save(store: "parts" | "files", items: [key: string, value: unknown, bytes: number][]): Promise<void> {
  const d = await openDb()
  if (!d || !items.length) return
  try {
    const tx = d.transaction(["parts", "files"], "readwrite")
    const parts = tx.objectStore("parts")
    const files = tx.objectStore("files")
    const add = items.reduce((n, x) => n + x[2], 0)
    const q = files.get("#bytes")
    q.onsuccess = () => {
      let total = ((q.result as number | undefined) ?? 0) + add
      if (total > LIMIT) {
        parts.clear()
        total = add
      }
      files.put(total, "#bytes")
      const s = store === "parts" ? parts : files
      for (const [k, v] of items) s.put(v, k)
    }
    tx.onabort = () => {
      // Місце скінчилось — звільнити своє.
      if (tx.error?.name === "QuotaExceededError") void clear(d)
    }
  } catch {
    // без пам'яті
  }
}

function clear(d: IDBDatabase): void {
  try {
    const tx = d.transaction(["parts", "files"], "readwrite")
    tx.objectStore("parts").clear()
    tx.objectStore("files").put(0, "#bytes")
  } catch {
    // уже закрито
  }
}

// ── Файл ──

type SavedFile = { tag: string; size: number; head: Uint8Array }

/** onBytes — скільки байтів щойно прийшло (для смужки завантаження); soon — поза чергою. */
export type ReadOptions = { onBytes?: (n: number) => void; soon?: boolean }

/** Файл, з якого читаються лише потрібні місця. */
export class PartFile {
  readonly url: string
  readonly size: number
  /** Мітка версії файла на сервері: змінився файл — збережені шматки старого вже не беруться. */
  private readonly tag: string
  constructor(url: string, size: number, tag: string) {
    this.url = url
    this.size = size
    this.tag = tag
  }

  private key([a, b]: Span): string {
    return `${this.url}|${this.tag}|${a}-${b}`
  }

  /**
   * Прочитати шматки (в тому ж порядку). Збережене — з браузера, решта — з сервера: сусідні разом.
   */
  async read(spans: readonly Span[], { onBytes, soon = false }: ReadOptions = {}): Promise<Uint8Array[]> {
    const saved = await readSaved<Uint8Array>("parts", spans.map((s) => this.key(s)))
    const out: Uint8Array[] = new Array(spans.length)
    const miss: number[] = []
    spans.forEach((s, i) => {
      const v = saved[i]
      if (v && v.byteLength === s[1] - s[0]) {
        out[i] = v
        onBytes?.(v.byteLength)
      } else miss.push(i)
    })
    miss.sort((x, y) => spans[x][0] - spans[y][0])
    const runs: { from: number; to: number; ids: number[] }[] = []
    for (const i of miss) {
      const [a, b] = spans[i]
      const last = runs[runs.length - 1]
      if (last && a - last.to <= GAP && Math.max(b, last.to) - last.from <= LONG) {
        last.ids.push(i)
        last.to = Math.max(last.to, b)
      } else runs.push({ from: a, to: b, ids: [i] })
    }
    await Promise.all(
      runs.map(async (r) => {
        const bytes = await turn(() => this.get(r.from, r.to), soon)
        // Кожен шматок — своя копія: інакше маленький запис тримав би в пам'яті весь запит.
        for (const i of r.ids) out[i] = bytes.slice(spans[i][0] - r.from, spans[i][1] - r.from)
        onBytes?.(r.ids.reduce((n, i) => n + spans[i][1] - spans[i][0], 0))
        void save("parts", r.ids.filter((i) => out[i].byteLength <= KEEP).map((i) => [this.key(spans[i]), out[i], out[i].byteLength]))
      }),
    )
    return out
  }

  private async get(from: number, to: number): Promise<Uint8Array> {
    if (to <= from) return new Uint8Array(0)
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(this.url, { headers: { Range: `bytes=${from}-${to - 1}` } })
        if (res.status !== 206) throw new Error(`${this.url}: ${res.status}`)
        // Файл на сервері вже інший (сторінка відкрита з учора) — його місця не збігаються з таблицями цього.
        const size = sizeOf(res)
        if (size !== null && size !== this.size) throw new Error(`${this.url}: файл змінився`)
        const bytes = new Uint8Array(await res.arrayBuffer())
        if (bytes.byteLength !== to - from) throw new Error(`${this.url}: прийшло ${bytes.byteLength} байтів із ${to - from}`)
        return bytes
      } catch (err) {
        if (attempt >= PAUSES.length) throw err
        await pause(PAUSES[attempt])
      }
    }
  }
}

/** Файл шматками (з прочитаним початком) або весь файл, якщо сервер шматків не дає чи файл і так малий. */
export type Opened = { file: PartFile; head: Uint8Array } | { whole: ArrayBuffer }

/** Скільки байтів у всьому файлі — каже відповідь зі шматком; null — не каже. */
function sizeOf(res: Response): number | null {
  const m = /\/(\d+)\s*$/.exec(res.headers.get("content-range") ?? "")
  return m ? Number(m[1]) : null
}

/** Версія файла на сервері. Слабка мітка (W/"…") годиться: той самий розмір і той самий час зміни — той самий файл. */
const tagOf = (h: Headers, size: number): string => (h.get("etag") ?? h.get("last-modified") ?? "") + `#${size}`

const opened = new Map<string, Promise<Opened>>()

/**
 * Відкрити файл: перші head байтів. Один файл відкривається раз на сторінку (чи робітника). Мережі немає — зі
 * збереженого (якщо файл уже читали).
 */
export function openParts(url: string, head: number): Promise<Opened> {
  let p = opened.get(url)
  if (!p) {
    p = open(url, head)
    opened.set(url, p)
    // Цілий файл далі тримає той, хто просив (і вдруге його вже не попросить); не вдалося — наступного разу знову.
    p.then(
      (o) => {
        if ("whole" in o) opened.delete(url)
      },
      () => opened.delete(url),
    )
  }
  return p
}

async function open(url: string, head: number): Promise<Opened> {
  const savedCopy = async (): Promise<Opened | null> => {
    const [v] = await readSaved<SavedFile>("files", [url])
    return v && v.head.byteLength >= Math.min(head, v.size) ? { file: new PartFile(url, v.size, v.tag), head: v.head } : null
  }
  let done = false
  const net = fromServer(url, head).finally(() => {
    done = true
  })
  // Сервер мовчить — беремо збережене; не читали цього файла — чекаємо далі.
  const late = pause(HEAD_WAIT).then(async () => (done ? null : await savedCopy()) ?? net)
  late.catch(() => {})
  try {
    return await Promise.race([net, late])
  } catch (err) {
    const c = await savedCopy()
    if (c) return c
    throw err
  }
}

async function fromServer(url: string, head: number): Promise<Opened> {
  const whole = async (res: Response): Promise<Opened> => {
    if (!res.ok) throw new Error(`${url}: ${res.status}`)
    return { whole: await res.arrayBuffer() }
  }
  for (let attempt = 0; ; attempt++) {
    let res: Response
    try {
      res = await fetch(url, { headers: { Range: `bytes=0-${head - 1}` } })
    } catch (err) {
      if (attempt >= PAUSES.length) throw err
      await pause(PAUSES[attempt])
      continue
    }
    if (res.status !== 206) return whole(res)
    const bytes = new Uint8Array(await res.arrayBuffer())
    const size = sizeOf(res)
    // Скільки в файлі байтів, сервер не сказав — беремо цілим.
    if (size === null) return whole(await fetch(url))
    if (size <= bytes.byteLength) return { whole: bytes.buffer as ArrayBuffer }
    const tag = tagOf(res.headers, size)
    void save("files", [[url, { tag, size, head: bytes } satisfies SavedFile, bytes.byteLength]])
    return { file: new PartFile(url, size, tag), head: bytes }
  }
}
