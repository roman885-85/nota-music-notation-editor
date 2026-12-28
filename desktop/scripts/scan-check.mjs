// Скани й фото нот у незібраній програмі (власник 28.12: «при распозновании нот… использовать ресурсы машины с которой
// производится работа, а не использовать вычислительные мощности сервера»): файл відкривають, як людина, — «Відкрити…».
// Бібліотека — пробна, на цьому комп'ютері (test-env.mjs), файли розпізнавання справжні (public/omr;
// node tools/omr/build.mjs).
//
//  - перший раз програма питає, чи завантажити розпізнавання; без згоди — нічого, після згоди видно хід, обрив докачується;
//  - прочитано просто на комп'ютері: на сайт і в бібліотеку за час читання — жодного звернення; далі — без інтернету;
//  - скасування посеред читання; фото, де нот немає; пошкоджений файл; немає зв'язку — чесно сказано;
//  - нова версія розпізнавання в каталозі — «є оновлення», качається лише код; видалення.
//
//   npm run build && node scripts/scan-check.mjs <тека з файлами> [тека для знімків]
// У теці: scan.pdf (скан, кілька сторінок), photo.jpg, rocket.jpg (фото без нот), broken.pdf.
import { _electron as electron } from "playwright-core"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { libraryCatalog, REPO, startLibrary } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const FILES = resolve(process.argv[2] || "")
if (!existsSync(join(FILES, "scan.pdf"))) throw new Error("вкажіть теку, де є scan.pdf, photo.jpg, rocket.jpg, broken.pdf")
const SHOTS = process.argv[3]
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const TMP = mkdtempSync(join(tmpdir(), "nota-scan-"))
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const lib = await startLibrary()
const reader = libraryCatalog().reader

const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
const app = await electron.launch({
  executablePath: join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
  args: ["--no-sandbox", "--mute-audio", `--user-data-dir=${userData}`, DESK],
  cwd: DESK,
  env: { ...process.env, NOTA_DEBUG: "1", NOTA_LIBRARY: lib.library, NOTA_SITE: lib.site, NOTA_SOUNDS: "", NOTA_READER: "" },
})
const errors = []
process.on("uncaughtException", async (e) => {
  console.log("✗ збій перевірки:", e?.stack ?? e)
  if (errors.length) console.log(`у вікні:\n${errors.join("\n")}`)
  await win?.screenshot({ path: join(SHOTS ?? TMP, "збій.png") }).catch(() => {})
  await app.evaluate(({ app }) => app.exit(1)).catch(() => {})
  process.exit(1)
})
let win = await app.firstWindow()
const watch = (w) => {
  w.on("pageerror", (e) => errors.push(e.message))
  w.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 300)))
}
watch(win)
app.on("window", watch)
await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
await win.setViewportSize({ width: 1280, height: 860 }).catch(() => {})
await app.evaluate(({ dialog }) => {
  globalThis.__asked = []
  dialog.showMessageBox = async (...args) => {
    const o = args.at(-1)
    globalThis.__asked.push(o.message)
    // «Зберегти зміни?» — не зберігати.
    const no = (o.buttons ?? []).findIndex((b) => /^Не зберігати/.test(b))
    return { response: no >= 0 ? no : (o.defaultId ?? 0), checkboxChecked: false }
  }
  dialog.showErrorBox = (title, content) => globalThis.__asked.push(`${title}: ${content}`)
})
let shots = 0
const shot = async (n) => SHOTS && (await win.screenshot({ path: join(SHOTS, `${++shots}-${n}.png`) }))
/** «Відкрити…» в меню. Нові ноти стають у порожнє вікно, а як такого немає — у нове: далі дивимось на нього. */
const open = async (name) => {
  const had = app.windows().length
  await app.evaluate(({ dialog, Menu }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    const walk = (items) => {
      for (const i of items) {
        if (i.label === "Відкрити…") return i
        const r = i.submenu && walk(i.submenu.items)
        if (r) return r
      }
    }
    walk(Menu.getApplicationMenu().items).click()
  }, resolve(FILES, name))
  for (let i = 0; i < 20 && app.windows().length === had; i++) await wait(100)
  if (app.windows().length > had) win = app.windows().at(-1)
  return app.windows().length - had
}
/** Той самий файл під іншою назвою: уже відкритого програма не читає вдруге, а показує його вікно. */
const another = (name, as) => {
  copyFileSync(join(FILES, name), join(TMP, as))
  return join(TMP, as)
}
const card = () => win.getByRole("group", { name: "Розпізнавання нот" })
/** Повідомлення внизу («Відкрито…», «Не вдалося…»); повертає його текст. */
const said = async (what, ms = 240_000) => {
  const toast = win.getByRole("status").filter({ hasText: what }).first()
  await toast.waitFor({ timeout: ms })
  return (await toast.innerText()).replace(/\s+/g, " ")
}
const readerFiles = () => {
  const dir = join(userData, "addons", "reader")
  return existsSync(dir) ? readdirSync(join(dir, "files")).filter((f) => f.endsWith(".gz")) : []
}
const list = async () => (await win.evaluate(() => window.nota.addons.list())).addons
const asked = () => lib.asked.filter((u) => u.includes("nota-omr-"))
const size = (files) => files.reduce((n, f) => n + f.size, 0)

// ── перший раз ──────────────────────────────────────────────────────────────
await open("scan.pdf")
await card().waitFor({ timeout: 60_000 })
await card().getByRole("button", { name: /^Завантажити/ }).waitFor({ timeout: 60_000 })
const question = (await card().innerText()).replace(/\s+/g, " ")
check("перший раз — питає, чи завантажити розпізнавання", /файл нікуди не надсилається/.test(question) && /Завантажити \d+/.test(question), question)
check("без згоди нічого не качається", !asked().length, asked().join(" "))
await shot("питає")
await card().getByRole("button", { name: "Скасувати", exact: true }).click()
check("«Скасувати» — звичайне повідомлення, не помилка", /Розпізнавання скасовано/.test(await said("Розпізнавання скасовано", 10_000)))
check("скасували — нічого не завантажено", !asked().length && !(await card().count()))

// ── завантаження й читання ──────────────────────────────────────────────────
lib.how.speed = 12e6
lib.how.break = 5e6
check("порожнє вікно лишилось порожнім — той самий файл відкривається в ньому", (await open("scan.pdf")) === 0)
await card().getByRole("button", { name: /^Завантажити/ }).click({ timeout: 60_000 })
await card().getByRole("progressbar").waitFor({ timeout: 10_000 })
await wait(2500)
const loading = (await card().innerText()).replace(/\s+/g, " ")
check("видно, скільки завантажено", /Завантажуємо розпізнавання/.test(loading) && /\d.* з \d/.test(loading), loading)
await shot("завантаження")
await card().getByText("Читаємо ноти й слова на цьому пристрої").waitFor({ timeout: 180_000 })
const before = lib.asked.length
lib.how.speed = 0
lib.how.break = 0
const names = [...reader.files, reader.code].map((f) => f.name)
check("обрив посередині — докачано", asked().length > names.length, `звернень ${asked().length}, файлів ${names.length}`)
await card().getByText(/Сторінка \d+ з \d+/).waitFor({ timeout: 60_000 }).catch(() => {})
await shot("читає")
const running = (await card().innerText()).replace(/\s+/g, " ")
check("видно хід читання", /Сторінка \d+ з \d+/.test(running), running)
const t0 = Date.now()
const opened = await said("Відкрито: scan.pdf")
check("скан прочитано — звірте з оригіналом", /розпізнано зі скану/.test(opened), `${opened} (${Math.round((Date.now() - t0) / 1000)} с після «читає»)`)
check("за час читання — жодного звернення до сайту чи бібліотеки", lib.asked.length === before, lib.asked.slice(before).join(" "))
const score = () => win.evaluate(() => ({ measures: document.querySelectorAll(".nota-score svg g.measure").length, notes: document.querySelectorAll(".nota-score svg g.note").length, words: document.querySelectorAll(".nota-score svg g.syl").length }))
const first = await score()
check("на екрані — ноти зі словами", first.measures > 8 && first.notes > 60 && first.words > 40, JSON.stringify(first))
await shot("прочитано")

// ── далі — без інтернету й без запитань ─────────────────────────────────────
lib.how.down = ["library", "site"]
await open("photo.jpg")
const seen = await said("Відкрито: photo.jpg")
check("фото — без запитань і без інтернету", /розпізнано зі скану/.test(seen) && lib.asked.slice(before).every((u) => !u.includes("nota-omr-")), seen)
const photo = await score()
check("на екрані — ноти з фото", photo.notes > 40, JSON.stringify(photo))
await shot("фото")

// ── скасування посеред читання ──────────────────────────────────────────────
check("той самий скан ще раз — показано його вікно, а не читається знову", (await open("scan.pdf")) === 0 && !(await card().count()))
await open(another("scan.pdf", "scan-2.pdf"))
await card().getByText(/Сторінка \d+ з/).waitFor({ timeout: 90_000 })
await wait(1500)
await card().getByRole("button", { name: "Скасувати розпізнавання" }).click()
await said("Розпізнавання скасовано", 10_000)
check("скасовано посеред читання — картки немає, вікно порожнє", !(await card().count()) && (await score()).notes === 0)

// ── чого прочитати не можна ─────────────────────────────────────────────────
await open("rocket.jpg")
const none = await said("Не вдалося відкрити файл")
check("фото без нот — сказано, що нот немає", /нот у ньому не знайдено/.test(none), none)
await shot("нот-немає")
await win.getByRole("status").filter({ hasText: "Не вдалося відкрити файл" }).getByRole("button", { name: "Закрити" }).click()
await open("broken.pdf")
const broken = await said("Не вдалося відкрити файл")
check("пошкоджений файл — сказано, що пошкоджений", /пошкоджений/.test(broken), broken)
await win.getByRole("status").filter({ hasText: "Не вдалося відкрити файл" }).getByRole("button", { name: "Закрити" }).click()

// ── нова версія розпізнавання ───────────────────────────────────────────────
lib.how.down = []
const next = libraryCatalog()
next.date = "2099-01-01"
const newCode = { ...next.reader.code, name: next.reader.code.name.replace(/-[\d.]+\.tar\.gz$/, "-99.0.0.tar.gz") }
next.reader = { ...next.reader, version: "99.0.0", date: "2099-01-01", code: newCode }
copyFileSync(join(REPO, "public/omr", reader.code.name), join(TMP, newCode.name))
lib.how.files = { [newCode.name]: join(TMP, newCode.name) }
lib.how.catalog = next
await win.evaluate(() => window.nota.addons.list())
const update = (await list()).find((a) => a.id === "reader")
check("нова версія в каталозі — «є оновлення», качати лише код", update?.installed && update.update && update.download === newCode.size, JSON.stringify(update && { installed: update.installed, update: update.update, download: update.download }))
const n0 = asked().length
const r = await win.evaluate(() => window.nota.addons.install(["reader"]))
const got = asked().slice(n0)
check("оновлено: завантажено лише новий код", !r[0]?.error && got.every((u) => u.includes(newCode.name)) && got.length >= 1, `${JSON.stringify(r)} ${got.join(" ")}`)
check("старої версії коду на диску немає", !existsSync(join(userData, "addons/reader", reader.version)) && existsSync(join(userData, "addons/reader/99.0.0/worker.js")))
await open(another("photo.jpg", "photo-2.jpg"))
await said("Відкрито: photo-2.jpg")
check("оновлене читає", (await score()).notes === photo.notes)

// ── видалення; немає зв'язку ────────────────────────────────────────────────
await win.evaluate(() => window.nota.addons.remove("reader"))
check("видалено: файлів розпізнавання немає", !readerFiles().length && !(await list()).find((a) => a.id === "reader")?.installed, readerFiles().join(", "))
await open(another("photo.jpg", "photo-3.jpg"))
await card().getByRole("button", { name: /^Завантажити/ }).waitFor({ timeout: 60_000 })
lib.how.down = ["library", "site"]
await card().getByRole("button", { name: /^Завантажити/ }).click()
const offline = await said("Не вдалося відкрити файл", 60_000)
check("немає зв'язку — сказано про зв'язок", /Немає зв'язку|Зв'язок .*обірвався/.test(offline), offline)
await shot("немає-звязку")
lib.how.down = []
const want = size([...next.reader.files, next.reader.code])
const again = (await list()).find((a) => a.id === "reader")
check("у «Доповненнях» видно розмір повного завантаження", again?.download === want, `${again?.download} і ${want}`)
check("без помилок сторінки", !errors.filter((e) => !/Setting up fake worker|Indexing all PDF|InvalidPDF|Розпізнавання:/.test(e)).length, errors.join(" | "))
const boxes = await app.evaluate(() => globalThis.__asked)
check("без зайвих вікон із питаннями", !boxes.filter((b) => !/Зберегти зміни/.test(b)).length, boxes.join(" | "))

await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
lib.close()
rmSync(TMP, { recursive: true, force: true })
console.log(failed ? `Не пройдено: ${failed}` : "Усе гаразд")
process.exit(failed ? 1 : 0)
