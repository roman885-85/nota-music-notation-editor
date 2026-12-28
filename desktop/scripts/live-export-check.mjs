// Самоперевірка запису звуку у файл із живими нотами (lib/nota/audio-export.ts + lib/nota/live/player.ts renderLive):
// відкриває партитуру в зібраній програмі, натискає «Файл → Експорт → WAV» і чекає на файл. Вікно «Зберегти» людині
// не показується (на час перевірки воно одразу відповідає тимчасовою адресою), у колонки нічого не грає — звук
// рахується без відтворення. Дані людини не чіпає: своя тимчасова тека налаштувань, партитура — копія.
//   npm run build && node scripts/live-export-check.mjs <файл.nota> <вихід.wav> [--measures 16] [--no-live] [--site]
// --site — файли звуку приходять, як із сайту: мережею й шматками (site-net.mjs); файл має вийти той самий.
// --measures N — лише перші N тактів партитури (вся п'єса рахується хвилини); скорочена копія лишається поруч із
// виходом (<вихід>.nota) — щоб звірити з розрахунком без програми (tools/sound/live/doctest.ts + exportsync.py).
// --no-live — той самий запис без живих нот (усе банками, як було).
import { _electron as electron } from "playwright-core"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { siteNet, traffic } from "./site-net.mjs"
import { withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const [docPath, outPath] = args
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d)
if (!docPath || !outPath) {
  console.error("node scripts/live-export-check.mjs <файл.nota> <вихід.wav> [--measures 16] [--no-live]")
  process.exit(2)
}
const TMP = mkdtempSync(join(tmpdir(), "nota-export-check-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
const source = JSON.parse(readFileSync(docPath, "utf8"))
const N = Number(opt("--measures", "0"))
if (N > 0) source.measures = source.measures.slice(0, N)
const doc = join(TMP, basename(docPath))
writeFileSync(doc, JSON.stringify(source))
if (N > 0) writeFileSync(outPath.replace(/\.wav$/, "") + ".nota", JSON.stringify(source))
rmSync(outPath, { force: true })

const index = join(DESK, "dist/renderer/live/index.json")
const hidden = `${index}.off`
const NO_LIVE = args.includes("--no-live")
if (NO_LIVE && existsSync(index)) renameSync(index, hidden)
const restore = () => {
  if (NO_LIVE && existsSync(hidden)) renameSync(hidden, index)
}
const app = await electron.launch({
  executablePath: join(DESK, "node_modules/electron/dist", process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : process.platform === "win32" ? "electron.exe" : "electron"),
  args: ["--no-sandbox", "--mute-audio", `--user-data-dir=${userData}`, DESK, doc],
  cwd: DESK,
  env: withSounds(),
})
const pid = app.process().pid
const watchdog = setTimeout(() => {
  console.log("✗ запис не вклався у 12 хвилин — програму закрито")
  try {
    process.kill(pid, "SIGKILL")
  } catch {
    // уже закрилась
  }
  restore()
  process.exit(3)
}, 720_000)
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
  await win.evaluate(() => (window.__notaLiveLog = []))
  // Вікно «Зберегти» на час перевірки одразу відповідає нашою адресою.
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })
  }, outPath)
  // Живі ноти вмикаються, коли програма прочитала перелік пакетів, — даємо їй на це мить.
  await win.waitForTimeout(1500)
  const t0 = Date.now()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("nota:command", "export-wav"))
  let size = -1
  let stable = 0
  while (Date.now() - t0 < 660_000) {
    await win.waitForTimeout(1000)
    const now = existsSync(outPath) ? statSync(outPath).size : -1
    stable = now > 0 && now === size ? stable + 1 : 0
    size = now
    if (stable >= 2) break
  }
  const took = (Date.now() - t0) / 1000
  check("файл записано", size > 44, `${(size / 1048576).toFixed(1)} МБ за ${took.toFixed(0)} с`)
  const toast = await win.evaluate(() => document.body.innerText.match(/Не вдалося порахувати звук[^\n]*/)?.[0] ?? "")
  check("програма не повідомила про помилку запису", !toast, toast)
  const log = await win.evaluate(() => (window.__notaLiveLog ?? []).filter((x) => x.what !== "status").map((x) => `${x.what} ${JSON.stringify(x.m ?? null).slice(0, 160)}`))
  if (log.length) console.log("журнал живих нот:\n  " + log.slice(0, 12).join("\n  "))
  check("помилок сторінки немає", errors.length === 0, errors.slice(0, 3).join(" | "))
  if (net) {
    const t = traffic(await net.log())
    console.log(`скачано ${(t.total / 1e6).toFixed(2)} МБ за ${t.requests} запитів:\n  ${t.lines.slice(0, 8).join("\n  ")}`)
  }
  if (size > 44) {
    const b = readFileSync(outPath)
    const ch = b.readUInt16LE(22)
    const sr = b.readUInt32LE(24)
    const bits = b.readUInt16LE(34)
    let at = 12
    let data = 0
    let len = 0
    while (at + 8 <= b.length) {
      const id = b.toString("latin1", at, at + 4)
      const n = b.readUInt32LE(at + 4)
      if (id === "data") {
        data = at + 8
        len = Math.min(n, b.length - data)
        break
      }
      at += 8 + n + (n & 1)
    }
    const frames = len / ((ch * bits) / 8)
    let peak = 0
    let sum = 0
    for (let i = 0; i < frames * ch; i++) {
      const v = bits === 16 ? b.readInt16LE(data + i * 2) / 32768 : bits === 24 ? b.readIntLE(data + i * 3, 3) / 8388608 : b.readFloatLE(data + i * 4)
      if (Math.abs(v) > peak) peak = Math.abs(v)
      sum += v * v
    }
    const dB = (x) => (x > 0 ? (20 * Math.log10(x)).toFixed(1) : "-inf")
    console.log(`файл: ${ch} канали, ${sr} Гц, ${bits} біт, ${(frames / sr).toFixed(1)} с; пік ${dB(peak)} дБ, СКВ ${dB(Math.sqrt(sum / Math.max(1, frames * ch)))} дБ`)
    check("звук не порожній і не зрізаний", peak > 0.01 && peak <= 1)
  }
} finally {
  clearTimeout(watchdog)
  await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 4000))])
  try {
    process.kill(pid, "SIGKILL")
  } catch {
    // уже закрилась
  }
  restore()
  rmSync(TMP, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
