// Програвач нот так, як він грає на сайті: файли звуку приходять мережею й шматками (site-net.mjs), а не з диска цілими.
// Та сама збірка, що й у програмі, лише файли віддає «сайт». У колонки нічого не грає; дані людини не чіпає.
//   npm run build && node scripts/site-check.mjs <файл пісні.nota> [--rate 4] [--latency 60]
// Перевіряє: 1) гра йде, і скачано лише потрібне; 2) п'єса докачується вся — далі грає без мережі, з перемоткою;
// 3) інший інструмент посеред гри: музика не вривається; 4) удруге (сторінку відкрито знову) записи беруться з браузера;
// 5) записів живих нот немає на сервері — партію грає банк; 6) немає банку роялю — грає основний; 7) немає нічого —
// людині сказано, чому тихо.
import { _electron as electron } from "playwright-core"
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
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
  console.error("node scripts/site-check.mjs <файл пісні.nota> [--rate 4] [--latency 60]")
  process.exit(2)
}
const TMP = mkdtempSync(join(tmpdir(), "nota-site-check-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
const doc = join(TMP, basename(docPath))
copyFileSync(docPath, doc)
const app = await electron.launch({
  executablePath: join(DESK, "node_modules/electron/dist", process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : process.platform === "win32" ? "electron.exe" : "electron"),
  args: ["--no-sandbox", `--user-data-dir=${userData}`, DESK, doc],
  cwd: DESK,
  env: withSounds(),
})
const pid = app.process().pid
const watchdog = setTimeout(() => {
  console.log("✗ перевірка не вклалась у 6 хвилин — програму закрито")
  try {
    process.kill(pid, "SIGKILL")
  } catch {
    // уже закрилась
  }
  process.exit(3)
}, 360_000)
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}
const mb = (b) => `${(b / 1e6).toFixed(2)} МБ`
const dB = (x) => (x > 0 ? (20 * Math.log10(x)).toFixed(1) : "-inf")
const errors = []
const PLAY = 'button[title^="Грати з виділеної ноти"]'
try {
  const win = await app.firstWindow()
  win.on("pageerror", (e) => errors.push(e.message))
  // Кожне відкриття сторінки: вихід у колонки — заглушений; звук синтезатора й живих рядків — на вимірювачі.
  await win.addInitScript(() => {
    window.__notaLiveLog = []
    window.__levels = []
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (dest, ...rest) {
      const ctx = this.context
      if (!(ctx instanceof AudioContext)) return connect.call(this, dest, ...rest)
      if (!ctx.__m) {
        const sink = ctx.createGain()
        sink.gain.value = 0
        connect.call(sink, ctx.destination)
        const meter = () => {
          const a = ctx.createAnalyser()
          a.fftSize = 4096
          return a
        }
        ctx.__m = { sink, synth: meter(), live: meter() }
        const x = new Float32Array(4096)
        const rms = (a) => {
          a.getFloatTimeDomainData(x)
          let s = 0
          for (let i = 0; i < x.length; i++) s += x[i] * x[i]
          return Math.sqrt(s / x.length)
        }
        setInterval(() => window.__levels.push({ at: performance.now(), synth: rms(ctx.__m.synth), live: rms(ctx.__m.live) }), 60)
      }
      if (this instanceof AudioWorkletNode && dest instanceof AudioNode) connect.call(this, this.numberOfInputs === 0 && this.numberOfOutputs === 1 ? ctx.__m.live : ctx.__m.synth, rest[0] ?? 0)
      return dest === ctx.destination ? connect.call(this, ctx.__m.sink, ...rest) : connect.call(this, dest, ...rest)
    }
  })
  await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
  const net = await siteNet(app, win, join(DESK, "dist/renderer"), { latency: Number(opt("--latency", "60")), rate: Number(opt("--rate", "4")) * 1e6 })
  const log = () => win.evaluate(() => window.__notaLiveLog)
  const play = async () => {
    const t = Date.now()
    await win.click(PLAY)
    const ok = await win.waitForSelector(`${PLAY}:has-text("Пауза")`, { timeout: 60_000 }).then(() => true, () => false)
    return { ok, sec: (Date.now() - t) / 1000 }
  }
  const pause = async () => {
    await win.click(PLAY)
    await win.waitForSelector(`${PLAY}:has-text("Грати")`, { timeout: 15_000 })
  }
  const seek = (to) =>
    win.evaluate((v) => {
      const el = document.querySelector('input[aria-label="Перемотати"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(v))
      el.dispatchEvent(new Event("input", { bubbles: true }))
      el.dispatchEvent(new Event("change", { bubbles: true }))
    }, to)
  /** Рівні за наступні ms мілісекунд: синтезатор, живі рядки й найдовша тиша обох разом. */
  const listen = async (ms) => {
    await win.evaluate(() => (window.__levels = []))
    await win.waitForTimeout(ms)
    return win.evaluate(() => {
      const l = window.__levels
      const mean = (k) => Math.sqrt(l.reduce((s, x) => s + x[k] * x[k], 0) / Math.max(1, l.length))
      let gap = 0
      let since = null
      for (const x of l) {
        if (Math.max(x.synth, x.live) > 1e-4) since = null
        else gap = Math.max(gap, x.at - (since ??= x.at))
      }
      return { synth: mean("synth"), live: mean("live"), gap: Math.round(gap) }
    })
  }
  const starved = async () => Math.max(0, ...(await log()).filter((x) => x.what === "status").map((x) => x.m.starved ?? 0))
  const quiet = async (ms = 1500, max = 60_000) => {
    const t = Date.now()
    for (let n = -1, at = t; Date.now() - t < max; ) {
      const now = (await net.log()).length
      if (now !== n) {
        n = now
        at = Date.now()
      } else if (Date.now() - at > ms) return true
      await win.waitForTimeout(200)
    }
    return false
  }
  const fresh = async (keep = false) => {
    if (!keep) await win.evaluate(() => new Promise((r) => {
      const q = indexedDB.deleteDatabase("nota-parts")
      q.onsuccess = q.onerror = q.onblocked = () => r()
    }))
    await win.reload()
    await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
    await win.waitForTimeout(500)
    await net.clear()
  }
  const sound = async () => traffic((await net.log()).filter((x) => /^\/(soundfonts|live)\//.test(x.path)))

  // 1) Гра
  const a = await play()
  const start = await sound()
  check("гра пішла", a.ok, `${a.sec.toFixed(1)} с, звуку скачано ${mb(start.total)}`)
  let l = await listen(3000)
  const melody = l
  check("грають і живі рядки, і супровід", l.live > 1e-3 && l.synth > 1e-3, `живі ${dB(l.live)} дБ, синтезатор ${dB(l.synth)} дБ`)
  check("п'єса докачалась", await quiet())
  const all = await sound()
  check("скачано лише потрібне", all.total < 15e6, `${mb(all.total)} за ${all.requests} запитів`)

  // 2) Без мережі
  await net.offline(true)
  const end = await win.evaluate(() => Number(document.querySelector('input[aria-label="Перемотати"]').max))
  for (const to of [end * 0.7, end * 0.2]) {
    await seek(to)
    await win.waitForTimeout(700)
    l = await listen(3000)
    check(`без мережі грає й після перемотки на ${Math.round(to)} с`, l.live > 1e-3 && l.synth > 1e-3 && l.gap < 400, `живі ${dB(l.live)} дБ, синтезатор ${dB(l.synth)} дБ, найдовша тиша ${l.gap} мс`)
  }
  check("звуку живих рядків вистачало", (await starved()) < 0.1, `${(await starved()).toFixed(3)} с`)
  await net.offline(false)

  // 3) Інший інструмент посеред гри
  await net.clear()
  await win.click('button[aria-haspopup="dialog"][aria-label^="Інструмент: "] >> nth=0')
  await win.waitForSelector('[role="tabpanel"]', { timeout: 10_000 })
  await win.evaluate(() => [...document.querySelectorAll('[role="tab"]')].find((x) => /Смичков|Струнн/.test(x.textContent ?? ""))?.click())
  await win.waitForTimeout(300)
  const hears = listen(9000)
  const chosen = await win.evaluate(() => {
    const b = [...document.querySelectorAll('[role="tabpanel"] button[aria-pressed]')].find((x) => /^\W*Скрипка/.test((x.textContent ?? "").trim()))
    b?.click()
    return b?.textContent?.trim() ?? ""
  })
  l = await hears
  const now = await win.evaluate(() => document.querySelector('button[aria-haspopup="dialog"][aria-label^="Інструмент: "]')?.getAttribute("aria-label") ?? "")
  check("інструмент змінився посеред гри", /Скрипка/.test(now), `${chosen} → ${now}`)
  const add = await sound()
  check("музика не вривається", l.gap < 1500 && l.live > 1e-3, `найдовша тиша ${l.gap} мс, докачано ${mb(add.total)}`)
  await win.keyboard.press("Escape")
  await win.waitForTimeout(300)
  await pause().catch(() => {})

  // 4) Удруге — з браузера
  await fresh(true)
  const b = await play()
  await quiet()
  const again = await sound()
  check("удруге записи беруться з браузера", b.ok && again.total < all.total / 5, `${b.sec.toFixed(1)} с, скачано ${mb(again.total)}`)
  await pause()

  // 5) Немає пакетів живих нот
  await fresh()
  await net.fail("\\.nlp$")
  await fresh()
  const c = await play()
  await win.waitForTimeout(1500)
  l = await listen(3000)
  const lost = (await log()).some((x) => x.what === "lost")
  if (args.includes("--log")) console.log((await log()).filter((x) => x.what !== "status" || x.m.under).slice(0, 40).map((x) => `${x.at} ${x.what} ${JSON.stringify(x.m).slice(0, 200)}`).join("\n"))
  check("немає живих нот — партію грає банк", c.ok && lost && l.synth > melody.synth * 1.05 && l.gap < 400, `синтезатор ${dB(l.synth)} дБ (без мелодії було ${dB(melody.synth)}), живі ${dB(l.live)} дБ`)
  await pause()

  // 6) Немає банку роялю
  await net.fail("nota-piano-v3")
  await fresh()
  const d = await play()
  l = await listen(3000)
  check("немає банку роялю — грає основний", d.ok && l.synth > 1e-3 && l.live > 1e-3, `синтезатор ${dB(l.synth)} дБ, скачано ${mb((await sound()).total)}`)
  await pause()

  // 7) Немає нічого
  await net.fail("^/soundfonts/")
  await fresh()
  await win.click(PLAY)
  const said = await win.waitForFunction(() => /Звуковий банк не завантажився/.test(document.body.innerText), null, { timeout: 30_000 }).then(() => true, () => false)
  check("немає звуку — людині сказано чому", said)
  check("помилок сторінки немає", errors.length === 0, [...new Set(errors)].slice(0, 3).join(" | "))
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
