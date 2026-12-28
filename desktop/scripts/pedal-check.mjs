// Кнопка «Педаль» програвача в самій програмі (dev-збірка чи NOTA_APP): власник 25.11 — «педаль має бути не скрізь, а
// лише там, де вона передбачена, або за ручним увімкненням». Перевіряє: у хору кнопки немає; у фортепіано є, типово
// вимкнена; вмикається, грає без помилок (звук вікна вимкнено); вибір пам'ятається після перезавантаження вікна.
//   npm run build && node scripts/pedal-check.mjs
import { _electron as electron } from "playwright-core"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const TMP = mkdtempSync(join(tmpdir(), "nota-pedal-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
// Фортепіано: акорди, у другому такті — пауза на дві долі.
const q = (n) => ({ d: "4", n })
const doc = {
  nota: 1,
  meta: { title: "Перевірка педалі" },
  parts: [{ id: "P1", name: "Фортепіано", program: 0, staves: [{ clef: "G" }, { clef: "F" }] }],
  measures: [
    { time: "4/4", key: 0, s: [{ v: [[q(["C4", "E4", "G4"]), q(["C4", "E4", "G4"]), q(["D4", "F4", "A4"]), q(["D4", "F4", "A4"])]] }, { v: [[{ d: "2", n: ["C3"] }, { d: "2", n: ["D3"] }]] }] },
    { s: [{ v: [[{ d: "2", n: ["B3", "D4", "G4"] }, { d: "2", r: true }]] }, { v: [[{ d: "2", n: ["G2"] }, { d: "2", r: true }]] }] },
    { s: [{ v: [[{ d: "1", n: ["C4", "E4", "G4"] }]] }, { v: [[{ d: "1", n: ["C3"] }]] }] },
  ],
}
const file = join(TMP, "фортепіано.nota")
writeFileSync(file, JSON.stringify(doc))

const packaged = process.env.NOTA_APP
const app = await electron.launch({
  executablePath: packaged || join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
  args: ["--no-sandbox", `--user-data-dir=${userData}`, ...(packaged ? [] : [DESK])],
  cwd: DESK,
  env: withSounds(),
})
process.on("uncaughtException", async (e) => {
  console.log("✗ збій перевірки:", e?.message ?? e)
  await app.close().catch(() => {})
  process.exit(1)
})
const win = await app.firstWindow()
const errors = []
win.on("pageerror", (e) => errors.push(e.message))
await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
// Без звуку: перевірка не має грати на колонках того, хто сидить за комп'ютером.
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true)))
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}
const pedal = () =>
  win.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Педаль")
    return b ? { pressed: b.getAttribute("aria-pressed"), title: b.title } : null
  })
const prefs = () => win.evaluate(() => localStorage.getItem("nota:player:v1"))
const menu = (top, label) =>
  app.evaluate(({ Menu }, [top, label]) => {
    const walk = (items) => {
      for (const i of items) {
        if (i.label === label) return i
        const r = i.submenu && walk(i.submenu.items)
        if (r) return r
      }
    }
    walk(Menu.getApplicationMenu().items.find((i) => i.label === top).submenu.items).click()
  }, [top, label])
await app.evaluate(({ dialog }, p) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })), file)
const openPiano = async () => {
  await menu("Файл", "Відкрити…")
  for (let k = 0; k < 80; k++) {
    const names = await win.evaluate(() => [...document.querySelectorAll('input[placeholder="Назва партії"]')].map((i) => i.value))
    if (names.includes("Фортепіано")) return true
    await win.waitForTimeout(250)
  }
  return false
}

check("хор (нові ноти) — кнопки «Педаль» немає: педаль сама лише для фортепіано", (await pedal()) === null)
check("ноти фортепіано відкрито", await openPiano())
const first = await pedal()
check("фортепіано без позначеної педалі — кнопка «Педаль» є, типово вимкнена", first?.pressed === "false", JSON.stringify(first))
check("… з підказкою, що робить", /паузах тримає останній акорд/.test(first?.title ?? ""), first?.title)
await win.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Педаль")?.click())
await win.waitForTimeout(300)
check("натиснуто — увімкнена", (await pedal())?.pressed === "true")
check("… і запам'ятовано в програмі", (await prefs()) === '{"pedal":true}', await prefs())
// SHOT=<файл.png> — знімок рядка кнопок програвача з увімкненою педаллю (подивитися, як виглядає).
if (process.env.SHOT) {
  const bar = await win.evaluateHandle(() => [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Педаль")?.parentElement)
  await bar.asElement()?.screenshot({ path: process.env.SHOT })
}
// Грати з педаллю: двигун рушає, помилок сторінки немає.
await win.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === "Грати")?.click())
let playing = false
for (let k = 0; k < 120 && !playing; k++) {
  playing = await win.evaluate(() => [...document.querySelectorAll("button")].some((x) => x.getAttribute("aria-label") === "Пауза"))
  if (!playing) await win.waitForTimeout(250)
}
check("з педаллю грає", playing)
await win.waitForTimeout(1500)
await win.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === "Стоп")?.click())
// Нове вікно (новий програвач) — вибір лишається: ті самі ноти під іншою назвою відкриваються в новому вікні.
const file2 = join(TMP, "фортепіано-2.nota")
writeFileSync(file2, JSON.stringify(doc))
await app.evaluate(({ dialog }, p) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })), file2)
const second = app.waitForEvent("window", { timeout: 60_000 })
await menu("Файл", "Відкрити…")
const win2 = await second
win2.on("pageerror", (e) => errors.push(e.message))
await win2.waitForSelector(".nota-score svg", { timeout: 120_000 })
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true)))
const pedal2 = () =>
  win2.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Педаль")
    return b ? b.getAttribute("aria-pressed") : null
  })
let state2 = null
for (let k = 0; k < 80 && state2 === null; k++) {
  state2 = await pedal2()
  if (state2 === null) await win2.waitForTimeout(250)
}
check("нове вікно з нотами фортепіано — кнопка «Педаль» лишилась увімкненою", state2 === "true", String(state2))
await win2.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Педаль")?.click())
await win2.waitForTimeout(300)
const off = [await pedal2(), await win2.evaluate(() => localStorage.getItem("nota:player:v1"))].join(" ")
check("вимкнено знову — і запам'ятовано", off === 'false {"pedal":false}', off)
check("помилок сторінки немає", errors.length === 0, errors.slice(0, 3).join(" | "))

await app.close()
console.log(failed ? `НЕ ГАРАЗД: ${failed}` : "усе гаразд")
process.exit(failed ? 1 : 0)
