// Контекстне меню нот у самій програмі (власник 25.11: «правою кнопкою на партитурі — меню з швидкими діями й
// редагуванням: поставити ноту сюди, видалити паузу, додати паузу та інші важливі й потрібні функції»).
// Права кнопка миші — на паузі й на нотах (висота — за місцем курсора на нотоносці), дії з виділеними тактами,
// клавіатура в меню, довге натискання пальцем (дотик через CDP). Стан — із збереженого .nota.
//   npm run build && node scripts/context-check.mjs        (SHOT=<файл.png> — знімок відкритого меню)
import { _electron as electron } from "playwright-core"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const TMP = mkdtempSync(join(tmpdir(), "nota-menu-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
const q = (n) => ({ d: "4", n: [n] })
const doc = {
  nota: 1,
  meta: { title: "Перевірка меню" },
  parts: [{ id: "P1", name: "Фортепіано", program: 0, staves: [{ clef: "G" }, { clef: "F" }] }],
  measures: [
    { time: "4/4", key: 0, s: [{ v: [[q("C5"), q("D5"), { d: "4", r: true }, q("E5")]] }, { v: [[{ d: "2", n: ["C3"] }, { d: "2", n: ["G2"] }]] }] },
    { s: [{ v: [[q("C5"), q("D5"), q("E5"), { d: "4", r: true }]] }, { v: [[{ d: "1", n: ["C3"] }]] }] },
  ],
}
const file = join(TMP, "ноти.nota")
writeFileSync(file, JSON.stringify(doc))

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
const appMenu = (top, label) =>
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
}, [file, file])
await appMenu("Файл", "Відкрити…")
await win.waitForTimeout(2500)
const docNow = async () => {
  const before = existsSync(file) ? statSync(file).mtimeMs : 0
  await appMenu("Файл", "Зберегти")
  for (let k = 0; k < 60 && !(existsSync(file) && statSync(file).mtimeMs > before); k++) await win.waitForTimeout(250)
  await win.waitForTimeout(150)
  return JSON.parse(readFileSync(file, "utf8"))
}
const line = (d, m, s) => d.measures[m].s[s].v[0].map((e) => (e.r ? `r${e.d}` : `${e.n.join("+")}:${e.d}`)).join(" ")
/** Подія на екрані: середина (голівки ноти чи знака паузи). */
const at = (id) =>
  win.evaluate((id) => {
    const g = document.querySelector(`.nota-score [data-id="${id}"]`)
    const h = g?.querySelector(".notehead") ?? g
    const r = h?.getBoundingClientRect()
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null
  }, id)
/** Верхня лінія й відстань між лініями нотоносця s у такті m. */
const staff = (m, s) =>
  win.evaluate(([m, s]) => {
    const st = [...document.querySelectorAll(".nota-score g.staff")].find((g) => g.querySelector(`[data-id^="e${m}_${s}_"]`))
    const ys = st ? [...st.querySelectorAll(":scope > path")].map((p) => { const r = p.getBoundingClientRect(); return r.top + r.height / 2 }).sort((a, b) => a - b) : []
    return ys.length === 5 ? { top: ys[0], space: (ys[4] - ys[0]) / 4 } : null
  }, [m, s])
/** y для ступеня: на скільки ступенів нижче верхньої лінії (скрипковий: фа другої октави — 0, соль — -1, сі — 4). */
const yAt = (st, steps) => st.top + (steps * st.space) / 2
/** Чекати, поки ноти перестануть рухатися: після відкриття файла вікно ще кілька разів перемальовує ноти. */
const settle = async (id) => {
  let prev = ""
  for (let k = 0; k < 60; k++) {
    const now = JSON.stringify(await at(id))
    if (now === prev && now !== "null") return
    prev = now
    await win.waitForTimeout(300)
  }
}
const menuOpen = () => win.evaluate(() => !!document.querySelector("[data-score-menu]"))
const menuTitle = () => win.evaluate(() => document.querySelector("[data-score-menu] p")?.textContent ?? "")
const items = () => win.evaluate(() => [...document.querySelectorAll("[data-score-menu] button[role=menuitem]")].map((b) => b.textContent?.trim() ?? b.title))
const rightClick = async (x, y) => {
  await win.mouse.click(x, y, { button: "right" })
  await win.waitForTimeout(500) // меню не натискається одразу після відкриття (захист від того самого дотику)
}
const choose = async (start) => {
  const ok = await win.evaluate((start) => {
    const b = [...document.querySelectorAll("[data-score-menu] button[role=menuitem]")].find((x) => (x.textContent ?? "").trim().startsWith(start))
    b?.click()
    return !!b
  }, start)
  await win.waitForTimeout(400)
  return ok
}

// 1. Пауза першого такту: права кнопка на висоті соль другої октави (над верхньою лінією).
// відкриті ноти (два такти), а не порожні з шаблону (16 тактів)
await win.waitForFunction(() => !!document.querySelector('.nota-score [data-id="e1_0_0_3"]') && !document.querySelector('.nota-score [data-id^="e2_"]'), null, { timeout: 30_000 })
await settle("e0_0_0_2")
const st0 = await staff(0, 0)
const rest1 = await at("e0_0_0_2")
check("ноти й нотоносець знайдено", !!st0 && !!rest1, JSON.stringify({ st0, rest1 }))
await rightClick(rest1.x, yAt(st0, -1))
check("права кнопка на паузі — меню", await menuOpen(), await menuTitle())
const list1 = await items()
check("…перший пункт — «Поставити сюди ноту соль (друга октава)»", list1[0] === "Поставити сюди ноту соль (друга октава)", list1.slice(0, 4).join(" | "))
check("…є «Видалити паузу» й «Вставити паузу перед нею»", list1.some((x) => x.startsWith("Видалити паузу")) && list1.some((x) => x.startsWith("Вставити паузу перед нею")))
if (process.env.SHOT) await win.screenshot({ path: process.env.SHOT, clip: { x: 0, y: 0, width: 1100, height: 760 } })
await choose("Поставити сюди ноту")
let saved = await docNow()
check("пауза стала нотою соль тієї ж тривалості", line(saved, 0, 0) === "C5:4 D5:4 G5:4 E5:4", line(saved, 0, 0))
check("…меню закрилось", !(await menuOpen()))

// 2. Права кнопка просто на ноті ре — «Видалити ноту».
const d5 = await at("e0_0_0_1")
await rightClick(d5.x, d5.y)
const list2 = await items()
check("на ноті — пункти ноти (без «Висота сюди», бо курсор на ній самій)", list2.some((x) => x.startsWith("Видалити ноту")) && !list2.some((x) => x.startsWith("Висота сюди")), list2.slice(0, 5).join(" | "))
await choose("Видалити ноту")
saved = await docNow()
check("«Видалити ноту» — на її місці пауза", line(saved, 0, 0) === "C5:4 r4 G5:4 E5:4", line(saved, 0, 0))

// 3. «Видалити паузу»: ноти зсуваються вліво, пауза — в кінець такту.
const r2 = await at("e0_0_0_1")
await rightClick(r2.x, r2.y)
await choose("Видалити паузу")
saved = await docNow()
check("«Видалити паузу» — ноти вліво, пауза в кінці", line(saved, 0, 0) === "C5:4 G5:4 E5:4 r4", line(saved, 0, 0))

// 4. На ноті мі, курсор на висоті ля першої октави — «Висота сюди».
const e5 = await at("e0_0_0_2")
await rightClick(e5.x, yAt(st0, 5))
const list4 = await items()
check("курсор нижче ноти — «Висота сюди: ля (перша октава)»", list4[0] === "Висота сюди: ля (перша октава)", list4.slice(0, 3).join(" | "))
await choose("Висота сюди")
saved = await docNow()
check("…мі стала ля", line(saved, 0, 0) === "C5:4 G5:4 A4:4 r4", line(saved, 0, 0))

// 5. «Вставити паузу перед нею» (на соль) — місце з паузи в кінці.
const g5 = await at("e0_0_0_1")
await rightClick(g5.x, g5.y)
await choose("Вставити паузу перед нею")
saved = await docNow()
check("«Вставити паузу перед нею» — ноти вправо, місце з тиші в кінці", line(saved, 0, 0) === "C5:4 r4 G5:4 A4:4", line(saved, 0, 0))

// 6. Другий такт: на ре, курсор на середній лінії (сі) — «Вставити перед нею ноту сі».
const st1 = await staff(1, 0)
const d5b = await at("e1_0_0_1")
await rightClick(d5b.x, yAt(st1, 4))
const list6 = await items()
check("є «Вставити перед нею ноту сі (перша октава)»", list6.some((x) => x.startsWith("Вставити перед нею ноту сі (перша октава)")), list6.slice(0, 4).join(" | "))
await choose("Вставити перед нею ноту")
saved = await docNow()
check("…сі вставлено перед ре, місце — з паузи в кінці", line(saved, 1, 0) === "C5:4 B4:4 D5:4 E5:4", line(saved, 1, 0))

// 7. «Відмінити» з меню.
const any = await at("e1_0_0_0")
await rightClick(any.x, any.y)
await choose("Відмінити")
saved = await docNow()
check("«Відмінити» з меню — як було", line(saved, 1, 0) === "C5:4 D5:4 E5:4 r4", line(saved, 1, 0))

// 8. Ряд тривалостей: до другого такту — половинна.
await rightClick(any.x, any.y)
await win.evaluate(() => [...document.querySelectorAll("[data-score-menu] button")].find((b) => (b.getAttribute("title") ?? "").startsWith("Половинна"))?.click())
await win.waitForTimeout(400)
saved = await docNow()
check("кнопка «Половинна» в меню — до стала половинною, такт цілий", line(saved, 1, 0).startsWith("C5:2") && saved.measures[1].s[0].v[0].reduce((a, e) => a + 4 / Number(e.d), 0) === 4, line(saved, 1, 0))
await rightClick(any.x, any.y)
await choose("Відмінити")

// 9. Клавіатура: стрілки ходять по пунктах, «c» у відкритому меню не ставить ноту, Escape закриває.
const e5b = await at("e1_0_0_2")
await rightClick(e5b.x, e5b.y)
await win.keyboard.press("ArrowDown")
await win.keyboard.press("ArrowDown")
const focused = await win.evaluate(() => document.activeElement?.closest("[data-score-menu]") ? document.activeElement.textContent?.trim() : null)
check("стрілки — фокус ходить по пунктах меню", !!focused, focused ?? "")
await win.keyboard.press("c")
await win.keyboard.press("Escape")
await win.waitForTimeout(300)
check("Escape закриває меню", !(await menuOpen()))
saved = await docNow()
check("…клавіші в меню не правили ноти", line(saved, 1, 0) === "C5:4 D5:4 E5:4 r4", line(saved, 1, 0))

// 10. Виділені такти (Shift+клацання): меню для тактів.
const c1 = await at("e0_0_0_0")
const c2 = await at("e1_0_0_0")
await win.mouse.click(c1.x, c1.y)
await win.waitForTimeout(200)
await win.keyboard.down("Shift")
await win.mouse.click(c2.x, c2.y)
await win.keyboard.up("Shift")
await win.waitForTimeout(300)
await rightClick(c2.x, c2.y - 4)
check("права кнопка у виділених тактах — меню тактів «Такти 1–2»", (await menuTitle()).toLowerCase().includes("такти 1–2"), await menuTitle())
check("…з «Очистити такти» й «Видалити такти»", (await items()).some((x) => x.startsWith("Очистити такти")) && (await items()).some((x) => x.startsWith("Видалити такти")))
await choose("Вставити такт після")
saved = await docNow()
check("«Вставити такт після» — тактів 3", saved.measures.length === 3, String(saved.measures.length))

// 11. Дотик: довге натискання пальцем на паузу відкриває те саме меню й нічого не натискає.
await win.keyboard.press("Escape")
const cdp = await win.context().newCDPSession(win)
const rest2 = await at("e1_0_0_3")
await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: Math.round(rest2.x), y: Math.round(rest2.y) }] })
await win.waitForTimeout(800)
await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
await win.waitForTimeout(400)
check("довге натискання пальцем — меню", await menuOpen(), await menuTitle())
const before = JSON.stringify(saved.measures)
saved = await docNow()
check("…і той самий дотик нічого в меню не натиснув", JSON.stringify(saved.measures) === before)
await win.mouse.click(5, 5)
await win.waitForTimeout(300)
check("натиск поза меню закриває його", !(await menuOpen()))
check("помилок сторінки немає", errors.length === 0, errors.slice(0, 3).join(" | "))
await app.close()
console.log(failed ? `НЕ ГАРАЗД: ${failed}` : "усе гаразд")
process.exit(failed ? 1 : 0)
