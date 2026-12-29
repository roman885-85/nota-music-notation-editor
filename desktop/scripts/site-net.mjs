import { join } from "node:path"

/**
 * «Сайт» для перевірок програми: файли звуку віддаються так, як їх віддає сервер, — шматками (запит Range → 206), із
 * затримкою й обмеженою швидкістю, — а не цілими з диска. Тоді програвач іде тим самим шляхом, що й на сайті: бере
 * лише потрібні записи (lib/nota/parts.ts, bank-part.ts, live/pack.ts).
 *
 *   const net = await siteNet(app, win, join(DESK, "dist/renderer"), { latency: 60, rate: 4e6 })
 *   …  await net.log()      — запити: { path, from, to, bytes, at }
 *      await net.offline(true) — мережі немає
 *      await net.fail("\\.nlp$") — цих файлів на сервері немає (404); net.fail(null) — знову все є
 *
 * Самих записів у зібраній програмі немає (вони — бібліотекою, 28.12), тож /soundfonts і /live — з public сховища.
 *
 * Сторінка перезавантажується: вікно пам'ятає, хто віддає файли, відколи його відкрито (файл людини лишається).
 */
export async function siteNet(app, win, renderer, { latency = 60, rate = 4e6 } = {}) {
  await app.evaluate(
    async ({ protocol, net: electronNet }, { renderer, sounds, latency, rate }) => {
      const { open, readFile, stat } = process.getBuiltinModule("node:fs/promises")
      const { join, normalize } = process.getBuiltinModule("node:path")
      const net = (globalThis.__siteNet = { log: [], off: false, busy: 0, latency, rate, fail: null })
      const types = { ".js": "text/javascript", ".json": "application/json", ".html": "text/html", ".css": "text/css", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png" }
      /** Канал один на всіх: кожна відповідь займає його стільки, скільки в ній байтів. */
      const send = async (bytes) => {
        const now = Date.now()
        const from = Math.max(now, net.busy)
        net.busy = from + (bytes / net.rate) * 1000
        await new Promise((r) => setTimeout(r, net.latency + net.busy - now))
      }
      // Перелік живих інструментів складає сама програма (вбудовані й доповнення).
      const overlays = await (await electronNet.fetch("app://nota/soundfonts/overlays.json")).text()
      protocol.unhandle("app")
      protocol.handle("app", async (req) => {
        const path = decodeURIComponent(new URL(req.url).pathname).replace(/^\/$/, "/index.html")
        if (net.off) return Response.error()
        if (net.fail && new RegExp(net.fail).test(path)) return new Response("Not found", { status: 404 })
        if (path === "/soundfonts/overlays.json") return new Response(overlays, { headers: { "content-type": "application/json" } })
        let file, info
        for (const root of /^\/(soundfonts|live)\//.test(path) ? [renderer, sounds] : [renderer]) {
          file = normalize(join(root, path))
          if (!file.startsWith(root)) return new Response("Forbidden", { status: 403 })
          info = await stat(file).catch(() => null)
          if (info) break
        }
        if (!info) return new Response("Not found", { status: 404 })
        const headers = { "content-type": types[path.slice(path.lastIndexOf("."))] ?? "application/octet-stream", etag: `W/"${info.size.toString(16)}-${Math.round(info.mtimeMs).toString(16)}"`, "accept-ranges": "bytes" }
        const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.get("range") ?? "")
        const at = Date.now()
        if (!m) {
          const body = await readFile(file)
          await send(body.length)
          net.log.push({ path, from: 0, to: body.length, bytes: body.length, at, done: Date.now() })
          return new Response(new Uint8Array(body), { headers })
        }
        const from = Number(m[1])
        const to = Math.min(info.size, Number(m[2]) + 1)
        const f = await open(file)
        const buf = Buffer.alloc(Math.max(0, to - from))
        await f.read(buf, 0, buf.length, from)
        await f.close()
        await send(buf.length)
        net.log.push({ path, from, to, bytes: buf.length, at, done: Date.now() })
        return new Response(new Uint8Array(buf), { status: 206, headers: { ...headers, "content-range": `bytes ${from}-${to - 1}/${info.size}` } })
      })
    },
    { renderer, sounds: join(renderer, "../../../public"), latency, rate },
  )
  await win.reload()
  await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
  await app.evaluate(() => void (globalThis.__siteNet.log = []))
  return {
    log: () => app.evaluate(() => globalThis.__siteNet.log),
    clear: () => app.evaluate(() => void (globalThis.__siteNet.log = [])),
    offline: (off) => app.evaluate((_, off) => void (globalThis.__siteNet.off = off), off),
    fail: (what) => app.evaluate((_, what) => void (globalThis.__siteNet.fail = what), what),
    speed: (latency, rate) => app.evaluate((_, x) => void Object.assign(globalThis.__siteNet, x), { latency, rate }),
  }
}

/** Скільки чого пройшло мережею: за файлами. */
export function traffic(log) {
  const by = new Map()
  for (const x of log) {
    const v = by.get(x.path) ?? { n: 0, bytes: 0 }
    v.n++
    v.bytes += x.bytes
    by.set(x.path, v)
  }
  return {
    total: log.reduce((s, x) => s + x.bytes, 0),
    requests: log.length,
    lines: [...by].sort((a, b) => b[1].bytes - a[1].bytes).map(([p, v]) => `${(v.bytes / 1e6).toFixed(2)} МБ за ${v.n} — ${p}`),
  }
}
