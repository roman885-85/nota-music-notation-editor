// Самоперевірка «послухати інструмент» і варіанта «окремі ноти» з живими нотами (components/nota/use-nota-player.ts:
// tryInstrument, demo; lib/nota/live/packs.ts: NOTES_OFFSET) у зібраній програмі. У колонки нічого не грає (вихід
// заглушено). Дані людини не чіпає: своя тимчасова тека налаштувань, партитура — копія.
//   npm run build && node scripts/live-try-check.mjs <файл.nota> [--measures 16] [--site]
// --site — файли звуку приходять, як із сайту: мережею й шматками (site-net.mjs).
// Перевіряє: 1) проба інструмента з живими нотами звучить готовим звуком живих нот (а не банком); 2) «Послухати
// інструменти» (кілька разом) — теж; 3) вибір варіанта «окремі ноти» знімає рядок із живих (у грі живих рядків стає
// на один менше), і його проба звучить уже банком.
import { _electron as electron } from "playwright-core"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { siteNet, traffic } from "./site-net.mjs"
import { withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const [docPath] = args
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d)
if (!docPath) {
  console.error("node scripts/live-try-check.mjs <файл.nota> [--measures 16]")
  process.exit(2)
}
const TMP = mkdtempSync(join(tmpdir(), "nota-try-check-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
const source = JSON.parse(readFileSync(docPath, "utf8"))
const N = Number(opt("--measures", "0"))
if (N > 0) source.measures = source.measures.slice(0, N)
const doc = join(TMP, basename(docPath))
writeFileSync(doc, JSON.stringify(source))

const app = await electron.launch({
  executablePath: join(DESK, "node_modules/electron/dist", process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : process.platform === "win32" ? "electron.exe" : "electron"),
  args: ["--no-sandbox", `--user-data-dir=${userData}`, DESK, doc],
  cwd: DESK,
  env: withSounds(),
})
const pid = app.process().pid
const watchdog = setTimeout(() => {
  console.log("✗ перевірка не вклалась у 5 хвилин — програму закрито")
  try {
    process.kill(pid, "SIGKILL")
  } catch {
    // уже закрилась
  }
  process.exit(3)
}, 300_000)
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}
const errors = []
try {
  const win = await app.firstWindow()
  win.on("pageerror", (e) => errors.push(e.message))
  await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
  const net = args.includes("--site") ? await siteNet(app, win, join(DESK, "dist/renderer")) : null
  await win.evaluate(() => {
    window.__notaLiveLog = []
    // Вихід у колонки — у заглушений вузол.
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (dest, ...rest) {
      const ctx = this.context
      // Звук синтезатора (вузол звукового потоку з багатьма виходами) — ще й на вимірювач: чи грає проба банком.
      if (ctx instanceof AudioContext && this instanceof AudioWorkletNode && this.numberOfOutputs > 1) {
        if (!ctx.__meter) {
          ctx.__meter = ctx.createAnalyser()
          ctx.__meter.fftSize = 2048
          const x = new Float32Array(2048)
          window.__synthPeak = 0
          setInterval(() => {
            ctx.__meter.getFloatTimeDomainData(x)
            let m = 0
            for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]))
            if (m > window.__synthPeak) window.__synthPeak = m
          }, 30)
        }
        connect.call(this, ctx.__meter, rest[0] ?? 0)
      }
      if (ctx instanceof AudioContext && dest === ctx.destination) {
        if (!ctx.__sink) {
          ctx.__sink = ctx.createGain()
          ctx.__sink.gain.value = 0
          connect.call(ctx.__sink, ctx.destination)
        }
        return connect.call(this, ctx.__sink, ...rest)
      }
      return connect.call(this, dest, ...rest)
    }
    // Готовий звук живих нот програється вузлом-буфером: записуємо кожен запуск (довжина й гучність).
    window.__buffers = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...a) {
      const b = this.buffer
      if (b) {
        let sum = 0
        const x = b.getChannelData(0)
        for (let i = 0; i < x.length; i++) sum += x[i] * x[i]
        window.__buffers.push({ sec: b.duration, ch: b.numberOfChannels, rms: Math.sqrt(sum / Math.max(1, x.length)), at: Math.round(performance.now()) })
      }
      return start.apply(this, a)
    }
  })
  const buffers = () => win.evaluate(() => window.__buffers.slice())
  const dB = (x) => (x > 0 ? (20 * Math.log10(x)).toFixed(1) : "-inf")
  const waitBuffers = async (n, ms) => {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      const b = await buffers()
      if (b.length >= n) return b
      await win.waitForTimeout(250)
    }
    return buffers()
  }

  // 1) Проба першого рядка (інструмент із живими нотами).
  const first = await win.evaluate(() => document.querySelector('button[aria-haspopup="dialog"][aria-label^="Інструмент: "]')?.getAttribute("aria-label") ?? "")
  check("у мікшері перший рядок — інструмент із живою грою", /жива гра/.test(first), first)
  const t1 = Date.now()
  await win.click('button[title="Послухати інструмент"] >> nth=0')
  let b = await waitBuffers(1, 30_000)
  check("проба інструмента звучить живими нотами", b.length === 1 && b[0].sec > 2 && b[0].sec < 8 && b[0].rms > 0.003, b.length ? `${b[0].sec.toFixed(1)} с, ${dB(b[0].rms)} дБ, за ${((Date.now() - t1) / 1000).toFixed(1)} с` : "готового звуку немає")
  await win.waitForTimeout(3500)

  // 2) Кілька інструментів разом.
  const before = b.length
  const t2 = Date.now()
  await win.click('button:has-text("Послухати інструменти")')
  await win.waitForSelector('button:has-text("Закрити")', { timeout: 10_000 })
  // Два інструменти з живими нотами й один банком — разом.
  const picked = await win.evaluate(() => {
    const want = ["Скрипка", "Віолончель", "Рояль"]
    const got = []
    for (const name of want) {
      const btn = [...document.querySelectorAll("button[aria-pressed]")].find((x) => (x.textContent ?? "").replace("♪", "").trim() === name)
      if (btn) {
        btn.click()
        got.push(name)
      }
    }
    return got
  })
  await win.waitForTimeout(300)
  await win.evaluate(() => (window.__synthPeak = 0))
  await win.click('button:has-text("Програти разом")')
  b = await waitBuffers(before + 1, 40_000)
  check(
    "«Програти разом» — живі голоси готовим звуком",
    picked.length === 3 && b.length === before + 1 && b[before].rms > 0.003,
    b.length > before ? `${picked.join(", ")}: ${b[before].sec.toFixed(1)} с, ${dB(b[before].rms)} дБ, за ${((Date.now() - t2) / 1000).toFixed(1)} с` : `готового звуку немає (обрано: ${picked.join(", ")})`,
  )
  await win.waitForTimeout(6000)
  const peakDemo = await win.evaluate(() => window.__synthPeak)
  check("…а рояль поруч із ними — банком", peakDemo > 0.003, `пік синтезатора ${dB(peakDemo)} дБ`)
  await win.click('button:has-text("Закрити")')
  await win.waitForTimeout(500)

  // 3) Варіант «окремі ноти» першого рядка.
  await win.click('button[aria-haspopup="dialog"][aria-label^="Інструмент: "] >> nth=0')
  await win.waitForSelector('[role="tabpanel"]', { timeout: 10_000 })
  const opened = await win.evaluate(() => {
    const row = [...document.querySelectorAll('[role="tabpanel"] li')].find((li) => li.querySelector('button[aria-pressed="true"]'))
    const more = row?.querySelector('button[aria-expanded]')
    if (!more) return "немає кнопки «ще»"
    if (more.getAttribute("aria-expanded") !== "true") more.click()
    return "ok"
  })
  check("в інструмента є інші записи й звучання", opened === "ok", opened)
  await win.waitForTimeout(400)
  const variants = await win.evaluate(() => [...document.querySelectorAll('[role="tabpanel"] li ul li button[aria-pressed]')].map((x) => (x.textContent ?? "").trim()))
  const notesAt = variants.findIndex((v) => /окремі ноти/i.test(v))
  check("серед них — «окремі ноти (попередній звук)»", notesAt >= 0, variants.join(" | ").slice(0, 200))
  await win.evaluate(() => (window.__synthPeak = 0))
  const bufBefore = (await buffers()).length
  if (notesAt >= 0) {
    await win.click(`[role="tabpanel"] li ul li button[aria-pressed] >> nth=${notesAt}`)
    await win.waitForTimeout(5000)
    const label = await win.evaluate(() => document.querySelector('button[aria-haspopup="dialog"][aria-label^="Інструмент: "]')?.getAttribute("aria-label") ?? "")
    check("рядок тепер грає окремими нотами", /окремі ноти/i.test(label) && !/жива гра/.test(label), label)
    const bufAfter = (await buffers()).length
    const peakTry = await win.evaluate(() => window.__synthPeak)
    check("його проба звучить банком, а не живими нотами", bufAfter === bufBefore && peakTry > 0.003, `готових звуків ${bufAfter - bufBefore}, пік синтезатора ${dB(peakTry)} дБ`)
    // У грі живих рядків стає на один менше.
    const PLAY = 'button[title^="Грати з виділеної ноти"]'
    const scores = () => win.evaluate(() => window.__notaLiveLog.filter((x) => x.what === "score").map((x) => x.m.lines))
    await win.click(PLAY)
    const playing = await win.waitForSelector(`${PLAY}:has-text("Пауза")`, { timeout: 120_000 }).then(() => true, () => false)
    await win.waitForTimeout(3000)
    const s = await scores()
    await win.click(PLAY).catch(() => {})
    await win.waitForTimeout(1500)
    console.log(`живих рядків у грі (за журналом): ${JSON.stringify(s)}`)
    // Живий був лише цей рядок — журналу живих партій тепер немає зовсім.
    check("у грі цей рядок уже не живий", playing, !playing ? "гра не пішла" : s.length ? `рядків: ${s[s.length - 1]}` : "інших живих рядків немає")
  }
  check("помилок сторінки немає", errors.length === 0, errors.slice(0, 3).join(" | "))
  if (net) {
    const t = traffic(await net.log())
    console.log(`скачано ${(t.total / 1e6).toFixed(2)} МБ за ${t.requests} запитів:\n  ${t.lines.slice(0, 8).join("\n  ")}`)
  }
} finally {
  clearTimeout(watchdog)
  await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 4000))])
  try {
    process.kill(pid, "SIGKILL")
  } catch {
    // уже закрилась
  }
  rmSync(TMP, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
