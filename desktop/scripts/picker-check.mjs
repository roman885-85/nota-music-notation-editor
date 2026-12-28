// Вибір інструмента в самій програмі: тип → інструмент, старі записи під «ще N», вікно сталої висоти,
// обране стає на партію. npm run build && node scripts/picker-check.mjs [тека для знімків]
// (упакована: NOTA_APP=…/Nota.app/Contents/MacOS/Nota node scripts/picker-check.mjs)
import { _electron as electron } from "playwright-core"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const TMP = mkdtempSync(join(tmpdir(), "nota-picker-"))
const SHOTS = process.argv[2] || TMP
mkdirSync(SHOTS, { recursive: true })
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}

const packaged = process.env.NOTA_APP
const app = await electron.launch({
  executablePath: packaged || join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
  args: ["--no-sandbox", "--mute-audio", `--user-data-dir=${userData}`, ...(packaged ? [] : [DESK])],
  cwd: DESK,
  env: withSounds(),
})
const errors = []
let win = await app.firstWindow()
win.on("pageerror", (e) => errors.push(e.message))
await win.waitForSelector(".nota-score svg", { timeout: 90_000 })

// Три партії — флейта, кларнет, струнні.
const xml = join(TMP, "три.musicxml")
const parts = [["Flute", 74, "C", 5], ["Clarinet", 72, "G", 4], ["Strings", 49, "C", 4]]
writeFileSync(
  xml,
  `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><part-list>${parts
    .map(([n, p], i) => `<score-part id="P${i}"><part-name>${n}</part-name><midi-instrument id="P${i}-I"><midi-program>${p}</midi-program></midi-instrument></score-part>`)
    .join("")}</part-list>${parts
    .map(([, , step, oct], i) => `<part id="P${i}"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><note><pitch><step>${step}</step><octave>${oct}</octave></pitch><duration>4</duration><type>whole</type></note></measure></part>`)
    .join("")}</score-partwise>`,
)
await app.evaluate(({ dialog }, p) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })), xml)
await app.evaluate(({ Menu }) => {
  const walk = (items) => {
    for (const i of items) {
      if (i.label === "Відкрити…") return i
      const r = i.submenu && walk(i.submenu.items)
      if (r) return r
    }
  }
  walk(Menu.getApplicationMenu().items).click()
})
// порожнє вікно приймає файл саме (нове — лише коли в ньому вже є робота): шукаємо те, що стало вікном файлу
const titles = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle()))
let opened = false
for (let i = 0; i < 120 && !opened; i++) {
  await new Promise((r) => setTimeout(r, 250))
  opened = (await titles()).some((x) => x.startsWith("три.musicxml"))
}
if (!opened) throw new Error(`файл не відкрився: ${(await titles()).join(" | ")}`)
win = app.windows().at(-1)
win.on("pageerror", (e) => errors.push(e.message))
await win.waitForSelector(".nota-score svg", { timeout: 60_000 })
await win.setViewportSize({ width: 1280, height: 860 }).catch(() => {})

const pickers = win.locator('button[aria-haspopup="dialog"][aria-label^="Інструмент"]')
const count = await pickers.count()
check("кнопки вибору інструмента в програвачі — по партії", count >= 3, `${count}`)
const first = pickers.first()
await first.scrollIntoViewIfNeeded()
const before = (await first.textContent())?.trim()
await first.click()
const dialog = win.getByRole("dialog").last()
await dialog.waitFor({ timeout: 10_000 })
const tabs = dialog.getByRole("tab")
const names = await tabs.allTextContents()
check("типи інструментів вкладками", names.length >= 5, names.join(", "))
const heights = []
for (let i = 0; i < names.length; i++) {
  await tabs.nth(i).click()
  await win.waitForTimeout(150)
  heights.push(Math.round((await dialog.boundingBox()).height))
}
check("вікно сталої висоти на всіх типах", new Set(heights).size === 1, heights.join(" "))
await win.screenshot({ path: join(SHOTS, "picker-tab.png") })
// старі записи — під «ще N»
let unfoldTab = -1
for (let i = 0; i < names.length && unfoldTab < 0; i++) {
  await tabs.nth(i).click()
  if (await dialog.locator('button[title="Інші записи й звучання"]').count()) unfoldTab = i
}
check("«ще N» є", unfoldTab >= 0, unfoldTab >= 0 ? names[unfoldTab] : "")
if (unfoldTab >= 0) {
  const rowsBefore = await dialog.locator("button[aria-pressed]").count()
  await dialog.locator('button[title="Інші записи й звучання"]').first().click()
  const rowsAfter = await dialog.locator("button[aria-pressed]").count()
  check("«ще N» розгортається", rowsAfter > rowsBefore, `${rowsBefore} → ${rowsAfter}`)
  await win.screenshot({ path: join(SHOTS, "picker-more.png") })
}
// обрати інший інструмент іншого типу
const clar = names.findIndex((n) => /Дух/i.test(n))
await tabs.nth(clar >= 0 ? clar : 1).click()
const option = dialog.locator('button[aria-pressed="false"]:not([title])').filter({ hasText: /Гобой|Кларнет|Фагот|Саксофон/ }).first()
// «Гобой♪ жива гра» у переліку — «Гобой ♪ жива гра v1» на кнопці: порівнюємо саму назву.
const chosen = (await option.textContent())?.split("♪")[0].trim()
await option.click()
await win.waitForTimeout(400)
const after = (await pickers.first().textContent())?.trim()
check("обране стало на партію, вікно закрилось", !!chosen && after !== before && after.startsWith(chosen) && !(await win.getByRole("dialog").count()), `${before} → ${after}`)

// «Послухати інструменти»
await win.getByRole("button", { name: "Послухати інструменти" }).first().click()
await win.getByRole("dialog").last().waitFor({ timeout: 10_000 })
await win.screenshot({ path: join(SHOTS, "picker-demo.png") })
check("вікно «Послухати інструменти» відкривається", true)
await win.keyboard.press("Escape")
await win.screenshot({ path: join(SHOTS, "picker-editor.png") })

check("без помилок сторінки", !errors.length, errors.join(" | "))
await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
console.log(failed ? `Не гаразд: ${failed}` : "Усе гаразд")
console.log(`Знімки: ${SHOTS}`)
process.exit(failed ? 1 : 0)
