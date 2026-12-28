// Перетягування нот у самій програмі (власник 25.11: «перетягувати ноти по нотному стану: після розпізнавання вони
// стоять не на своєму місці й грають раніше чи пізніше»). Мишею: нота другої долі — вправо під половинну нижнього
// нотоносця (третя доля), нота четвертої — на два ступені вгору; кнопки «Раніше» / «Пізніше» й Alt+← / Alt+→.
// Стан — із збереженого .nota.
//   npm run build && node scripts/drag-check.mjs
import { _electron as electron } from "playwright-core"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const TMP = mkdtempSync(join(tmpdir(), "nota-drag-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
const q = (n) => ({ d: "4", n: [n] })
const doc = {
  nota: 1,
  meta: { title: "Перевірка перетягування" },
  parts: [{ id: "P1", name: "Фортепіано", program: 0, staves: [{ clef: "G" }, { clef: "F" }] }],
  measures: [
    { time: "4/4", key: 0, s: [{ v: [[q("C5"), q("D5"), { d: "4", r: true }, q("E5")]] }, { v: [[{ d: "2", n: ["C3"] }, { d: "2", n: ["G2"] }]] }] },
    { s: [{ v: [[q("C5"), q("D5"), q("E5"), { d: "4", r: true }]] }, { v: [[{ d: "1", n: ["C3"] }]] }] },
  ],
}
const src = join(TMP, "ноти.nota")
writeFileSync(src, JSON.stringify(doc))
// Відкриті з файлу ноти «Зберегти» пише в той самий файл.
const file = src

const app = await electron.launch({
  executablePath: join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
  args: ["--no-sandbox", `--user-data-dir=${userData}`, DESK],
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
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true)))
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}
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
await app.evaluate(({ dialog }, [open, save]) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [open] })
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: save })
}, [src, file])
await menu("Файл", "Відкрити…")
await win.waitForTimeout(2500)
const docNow = async () => {
  const before = existsSync(file) ? statSync(file).mtimeMs : 0
  await menu("Файл", "Зберегти")
  for (let k = 0; k < 60 && !(existsSync(file) && statSync(file).mtimeMs > before); k++) await win.waitForTimeout(250)
  await win.waitForTimeout(150)
  return JSON.parse(readFileSync(file, "utf8"))
}
const line = (d, m, s) => d.measures[m].s[s].v[0].map((e) => (e.r ? `r${e.d}` : `${e.n.join("+")}:${e.d}`)).join(" ")
/** Середина голівки події на екрані (за ідентифікатором). */
const head = (id) =>
  win.evaluate((id) => {
    const g = document.querySelector(`.nota-score [data-id="${id}"]`)
    const h = g?.querySelector(".notehead") ?? g
    const r = h?.getBoundingClientRect()
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height } : null
  }, id)
const dragMouse = async (from, to) => {
  await win.mouse.move(from.x, from.y)
  await win.mouse.down()
  const steps = 8
  for (let k = 1; k <= steps; k++) await win.mouse.move(from.x + ((to.x - from.x) * k) / steps, from.y + ((to.y - from.y) * k) / steps)
  // SHOT=<файл.png> — знімок посеред першого перетягування (нота ще в русі) разом із панеллю кнопок.
  if (process.env.SHOT && !globalThis.__shot) {
    globalThis.__shot = true
    await win.screenshot({ path: process.env.SHOT, clip: { x: 0, y: 0, width: 1100, height: 620 } })
  }
  await win.mouse.up()
  await win.waitForTimeout(500)
}

// 1. Вправо: ре (друга доля) — під соль нижнього нотоносця (третя доля).
const d5 = await head("e0_0_0_1")
const g2 = await head("e0_1_0_1")
check("ноти намальовано", !!d5 && !!g2, JSON.stringify({ d5, g2 }))
await dragMouse(d5, { x: g2.x, y: d5.y + 3 })
let saved = await docNow()
check("перетягнута вправо нота стала на третю долю (під половинну нижнього нотоносця)", line(saved, 0, 0) === "C5:4 r4 D5:4 E5:4", line(saved, 0, 0))
check("…нижній нотоносець не змінився", line(saved, 0, 1) === "C3:2 G2:2", line(saved, 0, 1))
// 2. Угору на два ступені: мі (четверта доля) → соль.
const e5 = await head("e0_0_0_3")
const space = await win.evaluate(() => {
  const ys = [...document.querySelectorAll(".nota-score g.staff")][0] ? [...[...document.querySelectorAll(".nota-score g.staff")][0].querySelectorAll(":scope > path")].map((p) => p.getBoundingClientRect().top).sort((a, b) => a - b) : []
  return ys.length >= 5 ? (ys[ys.length - 1] - ys[0]) / (ys.length - 1) : 10
})
await dragMouse(e5, { x: e5.x + 2, y: e5.y - space })
saved = await docNow()
check("перетягнута вгору на лінію (два ступені) нота — соль", line(saved, 0, 0) === "C5:4 r4 D5:4 G5:4", line(saved, 0, 0))
// 3. Простий натиск лишається вибором (не зсуває).
const c5b = await head("e1_0_0_1")
await win.mouse.click(c5b.x, c5b.y)
await win.waitForTimeout(300)
saved = await docNow()
check("простий натиск на ноту нічого не зсуває", line(saved, 1, 0) === "C5:4 D5:4 E5:4 r4", line(saved, 1, 0))
// 4. «Пізніше» (кнопка): виділена ре другого такту — пізніше на чверть: за нею мі, тож посуваються обидві (пауза з кінця).
await win.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Пізніше" || b.title?.startsWith("Пізніше") || b.textContent?.trim() === "Пізніше")?.click())
await win.waitForTimeout(400)
saved = await docNow()
check("кнопка «Пізніше»: ре й мі посунулись, пауза з кінця такту", line(saved, 1, 0) === "C5:4 r4 D5:4 E5:4", line(saved, 1, 0))
// 5. Alt+← — назад.
await win.keyboard.press("Alt+ArrowLeft")
await win.waitForTimeout(400)
saved = await docNow()
check("Alt+← — раніше на чверть (місце — з паузи перед нею)", line(saved, 1, 0) === "C5:4 D5:4 r4 E5:4", line(saved, 1, 0))
check("помилок сторінки немає", errors.length === 0, errors.slice(0, 3).join(" | "))
await app.close()
console.log(failed ? `НЕ ГАРАЗД: ${failed}` : "усе гаразд")
process.exit(failed ? 1 : 0)
