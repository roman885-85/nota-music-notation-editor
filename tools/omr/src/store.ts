/**
 * Файли розпізнавання (моделі й рушій моделей, ~80 МБ): завантажуються один раз і лишаються в браузері (Cache API),
 * наступного разу — без інтернету. Кожен файл звіряється за сумою: обірване завантаження чи сторінка помилки замість
 * моделі дали б незрозумілі ноти.
 *
 * Файли стиснені (gzip) самі, а не сервером: так вони однакові звідусіль, і видно, скільки ще завантажувати.
 */
export type OmrFile = {
  name: string
  /** Розмір і сума стисненого файлу; size — розмір розпакованого. */
  bytes: number
  sha256: string
  size: number
}

const CACHE = "nota-omr"

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("")

/** Сума вважається лише там, де браузер це дає (https і цей комп'ютер); розмір звіряється завжди. */
async function right(file: OmrFile, bytes: Uint8Array<ArrayBuffer>): Promise<boolean> {
  if (bytes.byteLength !== file.bytes) return false
  if (!globalThis.crypto?.subtle) return true
  return hex(await crypto.subtle.digest("SHA-256", bytes)) === file.sha256
}

async function unpacked(file: OmrFile, packed: Uint8Array<ArrayBuffer> | Response): Promise<Uint8Array<ArrayBuffer>> {
  const body = packed instanceof Response ? packed.body! : new Blob([packed]).stream()
  const bytes = new Uint8Array(await new Response(body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())
  if (bytes.byteLength !== file.size) throw new StoreError(`${file.name}: ${bytes.byteLength} bytes instead of ${file.size}`)
  return bytes
}

/** Сховище може бути закрите (приватне вікно, заборона) — тоді файли просто не лишаються. */
async function openCache(): Promise<Cache | null> {
  try {
    return typeof caches === "undefined" ? null : await caches.open(CACHE)
  } catch {
    return null
  }
}

export class Store {
  private cache = openCache()
  /** base — адреса файлів, з «/» наприкінці. */
  constructor(private base: string) {}

  private url(file: OmrFile): string {
    return `${this.base}${file.name}?${file.sha256.slice(0, 12)}`
  }

  /** Яких файлів ще немає в браузері. */
  async missing(files: readonly OmrFile[]): Promise<OmrFile[]> {
    const cache = await this.cache
    if (!cache) return [...files]
    const have = await Promise.all(files.map((f) => cache.match(this.url(f))))
    return files.filter((_, i) => !have[i])
  }

  /** Файл (розпакований) із браузера чи з мережі. onBytes — скільки щойно надійшло (від'ємне — завантаження почалось спочатку). */
  async get(file: OmrFile, onBytes?: (n: number) => void, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
    const cache = await this.cache
    const url = this.url(file)
    const kept = await cache?.match(url).catch(() => undefined)
    if (kept) {
      const bytes = await unpacked(file, kept).catch(() => null)
      if (bytes) return bytes
      await cache!.delete(url)
    }
    for (let attempt = 0; ; attempt++) {
      let got = 0
      try {
        // Без ще однієї копії у звичайному кеші браузера: файл лежатиме в Cache API.
        const res = await fetch(url, { signal, cache: "no-store" })
        if (!res.ok) throw new StoreError(`${file.name}: ${res.status}`)
        const out = new Uint8Array(file.bytes)
        const reader = res.body!.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (got + value.length > out.length) throw new StoreError(`${file.name}: more than ${file.bytes} bytes`)
          out.set(value, got)
          got += value.length
          onBytes?.(value.length)
        }
        if (got !== file.bytes || !(await right(file, out))) throw new StoreError(`${file.name}: not the expected file`)
        // Не вистачило місця — читаємо й без сховища, просто наступного разу завантажиться знову.
        await cache?.put(url, new Response(out, { headers: { "Content-Type": "application/octet-stream", "Content-Length": String(out.length) } })).catch(() => undefined)
        return await unpacked(file, out)
      } catch (error) {
        if (signal?.aborted || attempt >= 2) throw error instanceof StoreError || signal?.aborted ? error : new StoreError(String((error as Error).message ?? error))
        onBytes?.(-got)
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
      }
    }
  }

  private markUrl = (name: string) => `${this.base}mark-${name}`

  /** Запам'ятати щось про цей пристрій на місяць: за цей час оновляться і браузер, і драйвери. */
  async mark(name: string): Promise<void> {
    await (await this.cache)?.put(this.markUrl(name), new Response(String(Date.now()))).catch(() => undefined)
  }

  async marked(name: string): Promise<boolean> {
    const at = Number(await (await (await this.cache)?.match(this.markUrl(name)))?.text())
    return at > Date.now() - 30 * 24 * 3600_000
  }

  /** Файли попередніх версій — геть. */
  async tidy(files: readonly OmrFile[]): Promise<void> {
    const cache = await this.cache
    if (!cache) return
    const mine = new Set(files.map((f) => new URL(this.url(f), self.location.href).href))
    for (const key of await cache.keys()) if (!mine.has(key.url) && !key.url.includes("/mark-")) await cache.delete(key)
  }
}

export class StoreError extends Error {}
