// Записати, що програма справді грає: відкрити ноти в самій програмі, натиснути «Грати» й записати звук із виходу
// двигуна — усе, що йде в динаміки (після залу й присутності), без мікрофона, у WAV. Окрема тека даних;
// доповнення — ті, що вже встановлені. Заодно — які банки звуку програма справді завантажила і чи встигає звук.
//   NOTA_APP=…/Nota.app/Contents/MacOS/Nota node scripts/play-capture.mjs <ноти.nota> <вихід.wav> [секунд]
import { _electron as electron } from "playwright-core"
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { spawnSync } from "node:child_process"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const file = resolve(process.argv[2] || "")
const out = resolve(process.argv[3] || "capture.wav")
const limit = Number(process.argv[4] || 0)
if (!existsSync(file)) throw new Error("вкажіть файл нот")
const TMP = mkdtempSync(join(tmpdir(), "nota-capture-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true }))
const real = join(homedir(), "Library", "Application Support", "Nota", "addons")
if (existsSync(real)) symlinkSync(real, join(userData, "addons"))
const t0 = Date.now()
const log = (...a) => console.log(`[${String(Math.round((Date.now() - t0) / 1000)).padStart(5)} с]`, ...a)

const packaged = process.env.NOTA_APP
const app = await electron.launch({
  executablePath: packaged || join(DESK, "node_modules/electron/dist", process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
  args: ["--no-sandbox", `--user-data-dir=${userData}`, ...(packaged ? [] : [DESK])],
  cwd: DESK,
  env: { ...process.env, NOTA_DEBUG: "1" },
})
app.process().stderr.on("data", (b) => log("main!", String(b).trim().slice(0, 400)))
const win = await app.firstWindow()
win.on("pageerror", (e) => log("помилка сторінки:", e.stack?.slice(0, 800) || e.message))
win.on("console", (m) => m.type() === "error" && log("консоль:", m.text().slice(0, 400)))
await win.waitForSelector(".nota-score svg", { timeout: 90_000 })

// Запис: усе, що з'єднується з динаміками (AudioDestinationNode), — ще й у потік запису (MediaStreamDestination →
// MediaRecorder, PCM без стиснення): записувач працює поза сторінкою й не губить звук, коли сторінка зайнята.
await win.evaluate(() => {
  const w = globalThis
  w.__rec = { chunks: [], bytes: 0, info: null, recorder: null }
  const ready = new WeakMap()
  const orig = AudioNode.prototype.connect
  AudioNode.prototype.connect = function (dest, ...rest) {
    const res = orig.call(this, dest, ...rest)
    if (dest instanceof AudioDestinationNode) {
      const ctx = this.context
      let node = ready.get(ctx)
      if (!node) {
        node = ctx.createMediaStreamDestination()
        node.channelCount = 2
        ready.set(ctx, node)
        const type = ["audio/webm;codecs=pcm", "audio/webm;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t))
        const rec = new MediaRecorder(node.stream, { mimeType: type, audioBitsPerSecond: 510000 })
        rec.ondataavailable = (e) => {
          if (e.data.size) {
            w.__rec.chunks.push(e.data)
            w.__rec.bytes += e.data.size
          }
        }
        rec.start(1000)
        w.__rec.recorder = rec
        w.__rec.info = { type, sampleRate: ctx.sampleRate, baseLatency: ctx.baseLatency, outputLatency: ctx.outputLatency, playoutStats: "playoutStats" in ctx, started: performance.now() }
      }
      orig.call(this, node)
    }
    return res
  }
})

// Відкрити ноти: «Файл → Відкрити…».
await app.evaluate(({ dialog, Menu }, p) => {
  dialog.showMessageBox = async (...args) => ({ response: args.at(-1).defaultId ?? 0, checkboxChecked: false })
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })
  const walk = (items) => {
    for (const i of items) {
      if (i.label === "Відкрити…") return i
      const r = i.submenu && walk(i.submenu.items)
      if (r) return r
    }
  }
  walk(Menu.getApplicationMenu().items).click()
}, file)
await win.getByRole("status").filter({ hasText: `Відкрито: ${basename(file)}` }).first().waitFor({ timeout: 120_000 })
log("ноти відкрито")
await new Promise((r) => setTimeout(r, 3000))
const tPlay = Date.now()
await win.getByRole("button", { name: "Грати" }).first().click({ timeout: 60_000 })
// Чекаємо, поки кнопка стане «Пауза» (банки завантажено, гра пішла).
await win.getByRole("button", { name: "Пауза" }).first().waitFor({ timeout: 300_000 })
log(`гра пішла за ${((Date.now() - tPlay) / 1000).toFixed(1)} с після «Грати»`)
const playAt = await win.evaluate(() => (globalThis.__rec.info ? (performance.now() - globalThis.__rec.info.started) / 1000 : 0))
// Довжина п'єси — з програвача («0:00 / 5:16»).
const total = await win.evaluate(() => {
  const m = document.body.innerText.match(/\d+:\d\d\s*[\/–—-]\s*(\d+):(\d\d)/)
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0
})
const seconds = limit || total + 4
log(`п'єса ${total} с; пишемо ${seconds} с`)
let lastLog = 0
for (let s = 0; s < seconds; s++) {
  await new Promise((r) => setTimeout(r, 1000))
  if (s - lastLog >= 30) {
    lastLog = s
    const st = await win.evaluate(() => ({
      bytes: globalThis.__rec.bytes,
      time: document.body.innerText.match(/\d+:\d\d\s*\/\s*\d+:\d\d/)?.[0] ?? null,
      button: [...document.querySelectorAll("button")].map((b) => b.innerText.trim()).find((x) => /^(Грати|Пауза)/.test(x)) ?? null,
    }))
    log(`записано ${(st.bytes / 1e6).toFixed(1)} МБ; програвач: ${st.time}; кнопка: ${st.button}`)
  }
}
await win.evaluate(() => new Promise((r) => {
  const rec = globalThis.__rec.recorder
  if (!rec || rec.state === "inactive") return r(null)
  rec.onstop = () => r(null)
  rec.stop()
}))
const info = await win.evaluate(() => {
  const res = performance.getEntriesByType("resource").filter((e) => /\.sf[23]|soundfont/i.test(e.name))
  return {
    ...globalThis.__rec.info,
    bytes: globalThis.__rec.bytes,
    banks: res.map((e) => ({ name: decodeURIComponent(e.name.split("/").pop()), ms: Math.round(e.duration), start: Math.round(e.startTime) })),
  }
})
log("двигун:", JSON.stringify({ type: info.type, sampleRate: info.sampleRate, baseLatency: info.baseLatency, outputLatency: info.outputLatency, playoutStats: info.playoutStats }))
log(`банки (${info.banks.length}):`, info.banks.map((b) => `${b.name} ${b.ms} мс`).join(", "))
// Запис — шматками (base64), щоб не впертися в розмір відповіді; далі ffmpeg робить із нього WAV.
const parts = await win.evaluate(() => globalThis.__rec.chunks.length)
const bin = []
for (let i = 0; i < parts; i += 8) {
  const b64 = await win.evaluate(async ([from, to]) => {
    const u8 = new Uint8Array(await new Blob(globalThis.__rec.chunks.slice(from, to)).arrayBuffer())
    let s = ""
    for (let k = 0; k < u8.length; k += 0x8000) s += String.fromCharCode(...u8.subarray(k, k + 0x8000))
    return btoa(s)
  }, [i, i + 8])
  bin.push(Buffer.from(b64, "base64"))
}
const webm = out.replace(/\.wav$/i, "") + ".webm"
writeFileSync(webm, Buffer.concat(bin))
const ff = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", webm, "-ac", "2", "-c:a", "pcm_s16le", out])
log(ff.status === 0 ? `записано: ${out} (гра почалась на ${playAt.toFixed(1)} с запису)` : `ffmpeg: ${String(ff.stderr).slice(0, 300)} — лишився ${webm}`)
await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10_000))])
process.exit(0)
