/**
 * Розпізнавання у справжньому Chrome — час, пам'ять і самі ноти:
 *   node lab/browser.mjs <тека виходу> [--helpers 4] [--no-gpu] [--head] [--each] [--heaps] [--bad-gpu wrong|lost|silent] <файл>…
 * Файли — один твір; --each — кожен окремо (воркер щоразу новий, моделі — з браузера).
 */
import { createServer } from "node:http"
import { createReadStream, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { basename, dirname, extname, join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { execFile } from "node:child_process"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, "../../..")
const { chromium } = createRequire(join(ROOT, "desktop/package.json"))("playwright-core")
const args = process.argv.slice(2)
const opt = (name) => {
  const i = args.indexOf(name)
  return i < 0 ? null : args.splice(i, 2)[1]
}
const flag = (name) => {
  const i = args.indexOf(name)
  return i >= 0 && !!args.splice(i, 1)
}
const asked = opt("--helpers")
const helpers = asked === null ? undefined : Number(asked)
const gpu = flag("--no-gpu") ? false : undefined
const head = flag("--head")
const each = flag("--each")
/** Пам'ять кожного воркера окремо (lab/heaps.js). */
const heaps = flag("--heaps")
/** Зіпсована відеокарта (lab/bad-gpu.js). */
const bad = opt("--bad-gpu")
const script = heaps ? "/heaps.js" : bad ? `/bad-gpu.js?how=${bad}` : "/omr/worker.js"
const [out, ...files] = args
mkdirSync(out, { recursive: true })

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".html": "text/html", ".wasm": "application/wasm" }
const server = createServer((q, r) => {
  const path = decodeURIComponent(new URL(q.url, "http://x").pathname)
  if (path === "/") return r.setHeader("Content-Type", "text/html").end("<!doctype html><title>omr</title>")
  const file = ["/heaps.js", "/bad-gpu.js"].includes(path) ? join(HERE, path) : path.startsWith("/file/") ? files[Number(path.slice(6))] : join(ROOT, "public", path)
  try {
    r.setHeader("Content-Length", statSync(file).size)
    r.setHeader("Content-Type", TYPES[extname(file)] ?? "application/octet-stream")
    createReadStream(file).pipe(r)
  } catch {
    r.statusCode = 404
    r.end()
  }
})
await new Promise((ok) => server.listen(0, "127.0.0.1", ok))
const url = `http://127.0.0.1:${server.address().port}/`
const profile = mkdtempSync(join(tmpdir(), "nota-omr-"))
const browser = await chromium.launchPersistentContext(profile, { channel: "chrome", headless: !head, args: ["--enable-gpu", "--mute-audio"] })
const page = await browser.newPage()
page.on("console", (m) => console.log("   [консоль]", m.text().slice(0, 300)))
page.on("pageerror", (e) => console.log("   [помилка]", e.message))
await page.goto(url)
/** Пам'ять процесів цього Chrome, МБ: те саме число, що в «Мониторинге системы» (top MEM), без спільного з іншими програмами. */
const run = async (...a) => (await promisify(execFile)(...a, { maxBuffer: 1 << 26 })).stdout
const memory = async () => {
  const list = (await run("ps", ["-axo", "pid=,command="])).split("\n").filter((l) => l.includes(profile))
  const pids = (re) => list.filter((l) => re.test(l)).map((l) => parseInt(l))
  const top = new Map(
    (await run("top", ["-l", "1", "-stats", "pid,mem"])).split("\n").map((l) => /^(\d+)\S*\s+([\d.]+)([KMG])/.exec(l.trim())).filter(Boolean).map(([, pid, n, u]) => [Number(pid), n * { K: 1 / 1024, M: 1, G: 1024 }[u]]),
  )
  const of = (re) => Math.round(pids(re).reduce((n, pid) => n + (top.get(pid) ?? 0), 0))
  return { page: of(/--type=renderer/), gpu: of(/--type=gpu-process/), all: of(/./) }
}
const read = async (indexes) => {
  const peak = { page: 0, gpu: 0, all: 0 }
  const t0 = Date.now()
  const line = []
  let going = true
  const watching = (async () => {
    while (going) {
      const at = Date.now() - t0
      const m = await memory()
      line.push(`${(at / 1000).toFixed(0)}с ${m.page}/${m.all}`)
      for (const k of Object.keys(peak)) peak[k] = Math.max(peak[k], m[k])
    }
  })()
  const answer = await page.evaluate(
    async ({ indexes, helpers, gpu, script }) => {
      const blobs = await Promise.all(indexes.map(async (i) => (await fetch(`/file/${i}`)).blob()))
      const w = new Worker(script, { type: "module" })
      const t0 = performance.now()
      const wall = Date.now()
      const grown = []
      const last = {}
      new BroadcastChannel("heaps").onmessage = ({ data: { id, at, mb } }) => {
        const now = mb.join("+")
        if (last[id] !== now) grown.push([((at - wall) / 1000).toFixed(1), id, now])
        last[id] = now
      }
      const marks = []
      return new Promise((done) => {
        let load = 0
        w.onerror = (e) => done({ type: "error", message: `worker: ${e.message}` })
        w.onmessage = ({ data }) => {
          if (data.type === "load") load = performance.now() - t0
          else if (data.type === "progress") marks.push([Math.round(performance.now() - t0), data.page, Math.round(data.part * 100)])
          // Решта — не наше: pdf.js, щойно завантажившись у воркері, сам вітається зі сторінкою.
          else if (data.type === "done" || data.type === "error") {
            w.terminate()
            done({ ...data, load: Math.round(load), marks, grown })
          }
        }
        w.postMessage({ type: "read", base: `${location.origin}/omr/`, files: blobs, helpers, gpu })
      })
    },
    { indexes, helpers, gpu, script },
  )
  const seconds = ((Date.now() - t0) / 1000).toFixed(1)
  /** Скільки сторінка просила б завантажити наступного разу: має бути нічого. */
  const missing = await page.evaluate(
    ({ gpu, script }) =>
      new Promise((done) => {
        const w = new Worker(script, { type: "module" })
        w.onmessage = ({ data }) => {
          if (data.type !== "size" && data.type !== "error") return
          w.terminate()
          done(data.missing ?? -1)
        }
        w.postMessage({ type: "size", base: `${location.origin}/omr/`, gpu })
      }),
    { gpu, script },
  )
  going = false
  await watching
  const name = basename(files[indexes[0]]).replace(/\.[^.]+$/, "")
  if (answer.type === "error") {
    console.log(`${name}: ✗ ${answer.kind} ${answer.message} (${seconds} с, пам'ять ${JSON.stringify(peak)})`)
    writeFileSync(join(out, `${name}.fail`), answer.message)
    return
  }
  const r = answer.result
  r.xml.forEach((x, i) => writeFileSync(join(out, `${name}${r.xml.length > 1 ? `-${i + 1}` : ""}.musicxml`), x))
  if (missing) console.log(`${name}: ✗ після читання бракує ще ${(missing / 1e6).toFixed(1)} МБ`)
  const first = answer.marks[0]?.[0] ?? 0
  console.log(`${name}: ${seconds} с (завантаження ${(answer.load / 1000).toFixed(1)}, підготовка ${((first - answer.load) / 1000).toFixed(1)}), помічників ${r.helpers}, відеокарта ${r.gpu ? "так" : "ні"}, пам'ять сторінки ${peak.page} МБ, відеопроцесу ${peak.gpu} МБ, усього Chrome ${peak.all} МБ`)
  if (r.large || r.skipped.length || r.original) console.log(`   ${[r.large ? "велика партитура" : "", r.skipped.length ? `без нот: с. ${r.skipped.join(", ")}` : "", r.original ? `текст PDF: літер ${r.original.letters}, голівок ${r.original.noteHeads}` : ""].filter(Boolean).join("; ")}`)
  for (const g of answer.grown) console.log("   ", ...g)
  if (heaps) console.log(`   пам'ять сторінки: ${line.join(", ")}`)
  for (const p of r.pages) console.log(`   с. ${p.page}: нотоносців ${p.staffs}; ${Object.entries(p.seconds).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(", ")}`)
}
if (each) for (let i = 0; i < files.length; i++) await read([i])
else await read(files.map((_, i) => i))
await browser.close()
server.close()
