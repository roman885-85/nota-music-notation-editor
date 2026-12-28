// Місце програвання на нотах під час гри (власник 25.11: «не всегда отображается место проигрывания, особенно часто при
// переходе с первого куплета на следующие»): відкрити ноти з куплетами, перемотати до кінця куплету, грати без звуку й
// кожні 100 мс записувати: що підсвічено (.nota-play) і чи видно це на екрані.
//   npm run build && node scripts/follow-check.mjs <ноти.nota> <секунда, звідки грати> [скільки секунд дивитись]
import { _electron as electron } from "playwright-core"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { withSounds } from "./test-env.mjs"

const [file, fromArg, lookArg] = process.argv.slice(2)
const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const TMP = mkdtempSync(join(tmpdir(), "nota-follow-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
const app = await electron.launch({
  executablePath: join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
  args: ["--no-sandbox", `--user-data-dir=${userData}`, DESK],
  cwd: DESK,
  env: withSounds(),
})
const win = await app.firstWindow()
const [vw, vh] = (process.env.FOLLOW_SIZE ?? "1280x860").split("x").map(Number)
await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows().forEach((x) => x.setContentSize(w, h)), [vw, vh])
await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true)))
await app.evaluate(({ dialog }, p) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })), file)
await app.evaluate(({ Menu }) => {
  const walk = (items) => {
    for (const i of items) {
      if (i.label === "Відкрити…") return i
      const r = i.submenu && walk(i.submenu.items)
      if (r) return r
    }
  }
  walk(Menu.getApplicationMenu().items.find((i) => i.label === "Файл").submenu.items).click()
})
await win.waitForTimeout(2500)
const seek = (sec) =>
  win.evaluate((sec) => {
    const r = [...document.querySelectorAll('input[type="range"]')].find((x) => x.getAttribute("aria-label") === "Перемотати")
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set
    set.call(r, String(sec))
    r.dispatchEvent(new Event("input", { bubbles: true }))
    r.dispatchEvent(new Event("change", { bubbles: true }))
    return r.max
  }, sec)
// Людина часто гортає сторінку так, щоб ноти заповнили екран: верх області нот — біля верху вікна (тоді він під
// прилиплою панеллю редактора). FOLLOW_PAGE=1 — так і зробити перед грою.
if (process.env.FOLLOW_PAGE) {
  await win.evaluate(() => {
    const box = document.querySelector(".nota-score")?.parentElement
    if (box) window.scrollBy(0, box.getBoundingClientRect().top)
  })
  await win.waitForTimeout(300)
}
// FOLLOW_DEBUG=1 — записувати кожне прохання прокрутити (сторінку й область нот).
if (process.env.FOLLOW_DEBUG) {
  await win.evaluate(() => {
    window.__scrolls = []
    const pos = () => Number([...document.querySelectorAll('input[type="range"]')].find((x) => x.getAttribute("aria-label") === "Перемотати")?.value ?? 0).toFixed(2)
    const eb = Element.prototype.scrollBy
    Element.prototype.scrollBy = function (o, ...rest) { window.__scrolls.push(`${pos()} область ${JSON.stringify(o)} (було ${Math.round(this.scrollTop)})`); return eb.call(this, o, ...rest) }
    const wb = window.scrollBy.bind(window)
    window.scrollBy = (o, ...rest) => { window.__scrolls.push(`${pos()} сторінка ${JSON.stringify(o)} (було ${Math.round(scrollY)})`); return wb(o, ...rest) }
  })
}
// Спершу «Грати» (до запуску двигуна перемотування не діє), потім — на потрібну секунду.
await win.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === "Грати")?.click())
for (let k = 0; k < 120; k++) {
  if (await win.evaluate(() => [...document.querySelectorAll("button")].some((x) => x.getAttribute("aria-label") === "Пауза"))) break
  await win.waitForTimeout(250)
}
// …і доки позиція справді не рушить (ноти ще догружаються в синтезатор — перемотка тоді губиться).
for (let k = 0; k < 120; k++) {
  const pos = await win.evaluate(() => Number([...document.querySelectorAll('input[type="range"]')].find((x) => x.getAttribute("aria-label") === "Перемотати")?.value ?? 0))
  if (pos > 0.5) break
  await win.waitForTimeout(250)
}
console.log("тривалість:", await seek(Number(fromArg)))
const rows = []
const end = Date.now() + Number(lookArg ?? 9) * 1000
while (Date.now() < end) {
  rows.push(
    await win.evaluate(() => {
      const pos = [...document.querySelectorAll('input[type="range"]')].find((x) => x.getAttribute("aria-label") === "Перемотати")?.value
      const lit = [...document.querySelectorAll(".nota-score .nota-play")]
      const first = lit[0]
      const r = first?.getBoundingClientRect()
      // Область прокрутки нот (як keepInView у score-view.tsx) або вікно.
      let box = null
      for (let p = first?.parentElement; p; p = p.parentElement) {
        const oy = getComputedStyle(p).overflowY
        if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight + 4) { box = p; break }
      }
      const b = box ? box.getBoundingClientRect() : { top: 0, bottom: innerHeight }
      // Видно — коли в центрі ноти зверху лежить сама нота (а не прилипла панель, шапка чи палітра).
      const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null
      const seen = !!(r && r.bottom > b.top && r.top < b.bottom && hit && hit.closest(".nota-score"))
      const verse = [...document.querySelectorAll("span")].find((s) => /^Куплет \d+ з \d+$/.test(s.textContent?.trim() ?? ""))?.textContent?.trim() ?? "—"
      return { pos: Number(pos).toFixed(2), lit: lit.length, id: first?.getAttribute("data-id") ?? first?.id ?? "", seen, top: r ? Math.round(r.top - b.top) : null, scroll: Math.round(box ? box.scrollTop : scrollY), verse }
    }),
  )
  await win.waitForTimeout(100)
}
await win.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === "Стоп")?.click())
if (process.env.FOLLOW_DEBUG) console.log((await win.evaluate(() => window.__scrolls)).join("\n"))
// Підсумок: від першої ноти наступного куплету (і далі) — скільки замірів нота світиться, але її не видно.
const firstNext = rows.findIndex((r) => r.verse !== rows[0].verse && r.lit > 0)
const after = firstNext >= 0 ? rows.slice(firstNext + 3) : []
const hidden = after.filter((r) => r.lit > 0 && !r.seen).length
console.log(firstNext < 0 ? "✗ переходу на наступний куплет не дочекались" : `${hidden ? "✗" : "✓"} після переходу на ${rows[firstNext].verse.toLowerCase()} нота світиться й видна: ${after.length - hidden} з ${after.length} замірів`)
let prev = ""
for (const r of rows) {
  const line = `${r.verse} | світиться ${r.lit} ${r.id} | ${r.seen ? "видно" : "НЕ ВИДНО"} (верх ${r.top}) | прокрутка ${r.scroll}`
  if (line !== prev) console.log(`${r.pos} с: ${line}`)
  prev = line
}
await app.close()
