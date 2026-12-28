// Відкрити PDF чи фото нот у самій програмі так, як людина, і записати все, що вона побачить: повідомлення,
// вікна з питаннями, помилки сторінки, знімки. Окрема тека даних; доповнення — копія тих, що вже встановлені.
//   NOTA_APP=…/Nota.app/Contents/MacOS/Nota [NOTA_PLAY=1] node scripts/open-pdf-check.mjs <файл> [тека для знімків] [хвилин] [куди зберегти .nota]
import { _electron as electron } from "playwright-core"
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { copyAddons, withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const file = resolve(process.argv[2] || "")
if (!existsSync(file)) throw new Error("вкажіть файл")
const TMP = mkdtempSync(join(tmpdir(), "nota-open-"))
const SHOTS = process.argv[3] || TMP
const minutes = Number(process.argv[4] || 45)
const saveTo = process.argv[5] ? resolve(process.argv[5]) : ""
mkdirSync(SHOTS, { recursive: true })
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
copyAddons(userData)
const t0 = Date.now()
const log = (...a) => console.log(`[${String(Math.round((Date.now() - t0) / 1000)).padStart(5)} с]`, ...a)

const packaged = process.env.NOTA_APP
// NOTA_BOOT=1 — запустити програму самим файлом, як подвійним клацанням по ньому (інакше — «Файл → Відкрити…»).
const boot = process.env.NOTA_BOOT === "1"
const app = await electron.launch({
  executablePath: packaged || join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
  args: ["--no-sandbox", `--user-data-dir=${userData}`, ...(packaged ? [] : [DESK]), ...(boot ? [file] : [])],
  cwd: DESK,
  env: withSounds(),
})
app.process().stdout.on("data", (b) => log("main>", String(b).trim().slice(0, 600)))
app.process().stderr.on("data", (b) => log("main!", String(b).trim().slice(0, 600)))
let gone = false
app.process().on("exit", (code, signal) => {
  gone = true
  log("програма завершилась: код", code, "сигнал", signal)
})
// Запит до програми може не вдатися й тоді, коли вона жива (Playwright пише «Execution context was destroyed» і про
// відповідь, яку прибрав збирач пам'яті), — питаємо ще раз; справжній кінець програми видно з «завершилась».
const ask = async (fn) => {
  for (let k = 0; ; k++) {
    try {
      return await app.evaluate(fn)
    } catch (e) {
      if (gone || k === 30) throw e
      log("запит до програми не вдався, повторюю:", e.message.slice(0, 120))
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
}
const watch = (w) => {
  w.on("pageerror", (e) => log("помилка сторінки:", e.stack?.slice(0, 1500) || e.message))
  w.on("console", (m) => (m.type() === "error" || m.type() === "warning") && log(`консоль ${m.type()}:`, m.text().slice(0, 600)))
  w.on("crash", () => log("СТОРІНКА ВПАЛА"))
}
let win = await app.firstWindow()
app.on("window", watch)
watch(win)
await win.waitForSelector(".nota-score svg", { timeout: 90_000 })
// Вікна з питаннями: записати, що в них, і натиснути кнопку за замовчуванням.
await app.evaluate(({ dialog }, p) => {
  globalThis.__asked = []
  dialog.showMessageBox = async (...args) => {
    const o = args.at(-1)
    globalThis.__asked.push({ message: o.message, detail: o.detail, buttons: o.buttons })
    return { response: o.defaultId ?? 0, checkboxChecked: false }
  }
  dialog.showErrorBox = (title, content) => globalThis.__asked.push({ message: title, detail: content })
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })
}, file)
if (!boot) await app.evaluate(({ Menu }) => {
  const walk = (items) => {
    for (const i of items) {
      if (i.label === "Відкрити…") return i
      const r = i.submenu && walk(i.submenu.items)
      if (r) return r
    }
  }
  walk(Menu.getApplicationMenu().items).click()
})

let asked = 0
let lastText = ""
let opened = false
let failed = false
let shot = 0
for (let i = 0; i < minutes * 60 && !opened && !failed; i++) {
  await new Promise((r) => setTimeout(r, 1000))
  const list = await ask(() => globalThis.__asked)
  for (; asked < list.length; asked++) log("вікно програми:", JSON.stringify(list[asked]).slice(0, 1500))
  for (const w of app.windows()) {
    const state = await w
      .evaluate(() => ({
        title: document.title,
        status: [...document.querySelectorAll('[role="status"],[role="alert"],[role="alertdialog"],[role="dialog"]')].map((e) => e.innerText.replace(/\s+/g, " ").trim()).filter(Boolean),
        bars: document.querySelectorAll(".nota-score svg .measure").length,
      }))
      .catch((e) => ({ title: "?", status: [`не відповідає: ${e.message.slice(0, 120)}`], bars: -1 }))
    const text = `${state.title} | ${state.status.join(" / ")}`.replace(/\d+:\d\d|\d+ с\b|\d+ хв\b/g, "…")
    if (text !== lastText) {
      lastText = text
      log("на екрані:", `${state.title} | ${state.status.join(" / ")}`.slice(0, 600), `| тактів ${state.bars}`)
    }
    // Кінець — те, що бачить людина: «Відкрито: <файл>» чи «Не вдалося відкрити файл».
    if (state.status.some((x) => x.includes(`Відкрито: ${basename(file)}`))) opened = true
    if (state.status.some((x) => x.includes("Не вдалося відкрити файл"))) failed = true
  }
  if (i % 120 === 5) await app.windows().at(-1).screenshot({ path: join(SHOTS, `open-${shot++}.png`) }).catch(() => {})
}
// Повідомлення про невдачу має лишатися на екрані, доки його не закриють.
await new Promise((r) => setTimeout(r, failed ? 20_000 : 5000))
if (failed) {
  const win = app.windows().at(-1)
  const toast = win.getByRole("status").filter({ hasText: "Не вдалося відкрити файл" })
  log((await toast.count()) ? "✓ повідомлення про помилку на місці через 20 с" : "✗ повідомлення про помилку зникло")
  await win.screenshot({ path: join(SHOTS, "open-error.png") })
  await toast.getByRole("button", { name: "Закрити" }).click({ timeout: 5000 }).catch((e) => log("✗ кнопки «Закрити» немає:", e.message.slice(0, 120)))
  log((await toast.count()) ? "✗ повідомлення не закрилось" : "✓ «Закрити» прибирає повідомлення")
}
await app.windows().at(-1).screenshot({ path: join(SHOTS, "open-final.png") }).catch((e) => log("знімок не вийшов:", e.message.slice(0, 200)))
log(opened ? "✓ ноти відкрито" : "✗ ноти не відкрилися", `| знімки: ${SHOTS}`)
if (opened && saveTo) {
  // «Файл → Зберегти як…», як людина: ноти — у вказаний файл.
  await app.evaluate(({ dialog, Menu }, p) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })
    const walk = (items) => {
      for (const i of items) {
        if (i.label === "Зберегти як…") return i
        const r = i.submenu && walk(i.submenu.items)
        if (r) return r
      }
    }
    walk(Menu.getApplicationMenu().items).click()
  }, saveTo)
  for (let i = 0; i < 120 && !existsSync(saveTo); i++) await new Promise((r) => setTimeout(r, 1000))
  log(existsSync(saveTo) ? `✓ збережено: ${saveTo}` : "✗ файл не збережено")
}
// NOTA_PLAY=1 — натиснути «Грати», як людина, і подивитися, чи йде гра.
if (opened && process.env.NOTA_PLAY === "1") {
  const win = app.windows().at(-1)
  const t = Date.now()
  await win.getByRole("button", { name: "Грати" }).first().click({ timeout: 120_000 })
  log(`«Грати» натиснуто (відповідь за ${Math.round((Date.now() - t) / 1000)} с)`)
  for (const [n, wait] of [[1, 8000], [2, 20_000]]) {
    await new Promise((r) => setTimeout(r, wait))
    const state = await win.evaluate(() => ({
      buttons: [...document.querySelectorAll("button")].map((b) => b.innerText.trim()).filter((x) => /^(Грати|Пауза)/.test(x)).slice(0, 3),
      time: document.body.innerText.match(/\d+:\d\d\s*\/\s*\d+:\d\d/)?.[0] ?? null,
    }))
    log("гра:", JSON.stringify(state))
    await win.screenshot({ path: join(SHOTS, `play-${n}.png`) })
  }
}
await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10_000))])
process.exit(opened ? 0 : 1)
