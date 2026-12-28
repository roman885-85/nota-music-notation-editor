// Сенсорний екран у самій програмі (власник 29.11: «нужна поддержка сенсорных экранов»). Пальцем — через дотики CDP
// (Input.dispatchTouchEvent, той самий шлях, що й у справжнього екрана): режим «Сенсорний екран» сам і вимикається,
// клавіатура фортепіано (провести — прокрутка, а не нота; торкнутися — нота; два пальці — акорд; «у ту саму долю»),
// «Виділяти кілька тактів» без Shift, підказка довгим натиском, великі пункти меню нот, щипок — масштаб нот,
// перетягування виділеної ноти пальцем поруч із нею, меню «Файл» закривається дотиком поза ним. Стан — із .nota.
//   npm run build && node scripts/touch-check.mjs        (SHOT=<тека> — знімки)
import { _electron as electron } from "playwright-core"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const TMP = mkdtempSync(join(tmpdir(), "nota-touch-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
const SHOT = process.env.SHOT
if (SHOT) mkdirSync(SHOT, { recursive: true })
const q = (n) => ({ d: "4", n: [n] })
const doc = {
  nota: 1,
  meta: { title: "Перевірка дотиків" },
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
  args: ["--no-sandbox", "--mute-audio", `--user-data-dir=${userData}`, DESK],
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
await app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows().forEach((w) => {
    w.webContents.setAudioMuted(true)
    w.setSize(1280, 900)
  }),
)
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}
const sleep = (ms) => win.waitForTimeout(ms)
const shot = async (name) => SHOT && (await win.screenshot({ path: join(SHOT, `${name}.png`) }))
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
const menuChecked = (top, label) =>
  app.evaluate(({ Menu }, [top, label]) => {
    const i = Menu.getApplicationMenu()
      .items.find((x) => x.label === top)
      ?.submenu.items.find((x) => x.label === label)
    return i ? i.checked : null
  }, [top, label])

// Дотики — як справжній сенсорний екран: емуляція дотику ввімкнена ще до завантаження сторінки (режим «сам»).
const cdp = await win.context().newCDPSession(win)
await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 })
await win.reload()
await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
await app.evaluate(({ dialog }, [open, save]) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [open] })
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: save })
}, [file, file])
await appMenu("Файл", "Відкрити…")
await sleep(2500)

const pts = (list) => list.map((p, i) => ({ x: Math.round(p.x), y: Math.round(p.y), id: p.id ?? i, radiusX: 6, radiusY: 6, force: 1 }))
const touch = (type, list) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts(list) })
const tap = async (p, after = 350) => {
  await touch("touchStart", [p])
  await sleep(60)
  await touch("touchEnd", [])
  await sleep(after)
}
const longPress = async (p, ms = 800) => {
  await touch("touchStart", [p])
  await sleep(ms)
  await touch("touchEnd", [])
  await sleep(400)
}
const swipe = async (a, b, steps = 12) => {
  await touch("touchStart", [a])
  for (let k = 1; k <= steps; k++) {
    await sleep(16)
    await touch("touchMove", [{ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps }])
  }
  await sleep(30)
  await touch("touchEnd", [])
  await sleep(400)
}
const pinch = async (c, d0, d1, steps = 12) => {
  const two = (d) => [{ x: c.x - d / 2, y: c.y, id: 0 }, { x: c.x + d / 2, y: c.y, id: 1 }]
  await touch("touchStart", two(d0))
  for (let k = 1; k <= steps; k++) {
    await sleep(20)
    await touch("touchMove", two(d0 + ((d1 - d0) * k) / steps))
  }
  await sleep(40)
  await touch("touchEnd", [])
  await sleep(2500) // ноти перемальовуються в новому масштабі
}

/** Подія на екрані: середина (голівки ноти чи знака паузи). */
const at = (id) =>
  win.evaluate((id) => {
    const g = document.querySelector(`.nota-score [data-id="${id}"]`)
    const h = g?.querySelector(".notehead") ?? g
    const r = h?.getBoundingClientRect()
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width } : null
  }, id)
const settle = async (id) => {
  let prev = ""
  for (let k = 0; k < 60; k++) {
    const now = JSON.stringify(await at(id))
    if (now === prev && now !== "null") return
    prev = now
    await sleep(300)
  }
}
/** Середина елемента за селектором (нижня частина — для білих клавіш, щоб не влучити в чорну). */
const centerOf = (sel, fy = 0.5) =>
  win.evaluate(([sel, fy]) => {
    const el = document.querySelector(sel)
    if (!el) return null
    el.scrollIntoView({ block: "nearest", inline: "nearest" })
    const r = el.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height * fy }
  }, [sel, fy])
const key = (name) => centerOf(`[aria-label="Клавіатура фортепіано"] button[aria-label="${name}"]`, 0.82)
const pressed = (sel) => win.evaluate((sel) => document.querySelector(sel)?.getAttribute("aria-pressed") ?? null, sel)
const docNow = async () => {
  const before = existsSync(file) ? statSync(file).mtimeMs : 0
  await appMenu("Файл", "Зберегти")
  for (let k = 0; k < 60 && !(existsSync(file) && statSync(file).mtimeMs > before); k++) await sleep(250)
  await sleep(150)
  return JSON.parse(readFileSync(file, "utf8"))
}
const line = (d, m, s = 0) => d.measures[m].s[s].v[0].map((e) => (e.r ? `r${e.d}` : `${e.n.join("+")}:${e.d}`)).join(" ")
const menuOpen = () => win.evaluate(() => !!document.querySelector("[data-score-menu]"))
const menuTitle = () => win.evaluate(() => document.querySelector("[data-score-menu] p")?.textContent ?? "")
const away = () => tap({ x: 8, y: 890 }, 400)
const TOUCH = 'button[aria-label^="Сенсорний екран"]'
const RANGE = 'button[aria-label^="Виділяти кілька тактів"]'
const PIANO_CHORD = "[data-nota-piano] button[aria-pressed]"

await settle("e0_0_0_2")

// 1. Режим «Сенсорний екран» — сам, бо екран сенсорний; на виду — кнопка в панелі й пункт меню «Перегляд».
check("сенсорний екран — режим увімкнувся сам", await win.evaluate(() => document.documentElement.classList.contains("nota-touch")))
check("…кнопка «Сенсорний екран» у панелі — натиснута", (await pressed(TOUCH)) === "true", String(await pressed(TOUCH)))
check("…пункт «Перегляд → Сенсорний екран» — з позначкою", (await menuChecked("Перегляд", "Сенсорний екран")) === true, String(await menuChecked("Перегляд", "Сенсорний екран")))
await shot("1-rezhym")

// 2. Клавіатура фортепіано: провести пальцем — не нота (прокрутка), торкнутися — нота.
const rest = await at("e0_0_0_2")
await tap(rest)
const k1 = await key("ре4")
if (k1) await swipe(k1, { x: k1.x + 160, y: k1.y })
let saved = await docNow()
check("провести пальцем по клавішах — нота не ставиться", line(saved, 0) === "C5:4 D5:4 r4 E5:4", line(saved, 0))
const g4 = await key("соль4")
if (g4) await tap(g4)
saved = await docNow()
check("торкнутися клавіші — нота (соль)", line(saved, 0) === "C5:4 D5:4 G4:4 E5:4", line(saved, 0))

// 3. Два пальці разом на клавішах — акорд.
const c4 = await key("до4")
const e4 = await key("мі4")
if (c4 && e4) {
  await touch("touchStart", [{ ...c4, id: 0 }, { ...e4, id: 1 }])
  await sleep(90)
  await touch("touchEnd", [])
  await sleep(500)
}
saved = await docNow()
check("два пальці на клавішах — акорд до+мі", line(saved, 0) === "C5:4 D5:4 G4:4 C4+E4:4", line(saved, 0))

// 4. «у ту саму долю» над клавіатурою — без Shift: наступна клавіша — в той самий акорд; вимкнути — знову далі.
const chordBtn = await centerOf(PIANO_CHORD)
if (chordBtn) await tap(chordBtn)
check("«у ту саму долю» біля клавіатури — є й вмикається", (await pressed(PIANO_CHORD)) === "true", String(await pressed(PIANO_CHORD)))
const a4 = await key("ля4")
if (a4) await tap(a4)
if (chordBtn) await tap(chordBtn)
check("…і вимикається", (await pressed(PIANO_CHORD)) === "false", String(await pressed(PIANO_CHORD)))
const b4 = await key("сі4")
if (b4) await tap(b4)
saved = await docNow()
check("…ля — в той самий акорд", line(saved, 0) === "C5:4 D5:4 G4:4 C4+E4+A4:4", line(saved, 0))
check("…після вимкнення сі — на наступну долю", line(saved, 1) === "B4:4 D5:4 E5:4 r4", line(saved, 1))

// 5. «Виділяти кілька тактів» — Shift для пальця.
await settle("e1_0_0_1")
const rangeBtn = await centerOf(RANGE)
if (rangeBtn) await tap(rangeBtn)
check("«Виділяти кілька тактів» — є й вмикається", (await pressed(RANGE)) === "true", String(await pressed(RANGE)))
await tap(await at("e0_0_0_0"))
await tap(await at("e1_0_0_1"))
await longPress(await at("e1_0_0_1"))
check("…два дотики — такти 1–2 (меню тактів)", (await menuTitle()).toLowerCase().includes("такти 1–2"), await menuTitle())
await away()
const rangeBtn2 = await centerOf(RANGE)
if (rangeBtn2) await tap(rangeBtn2)
check("…і вимикається", (await pressed(RANGE)) === "false", String(await pressed(RANGE)))

// 6. Пункти меню нот — під палець (не нижчі за 44 px).
await longPress(await at("e0_0_0_0"))
const itemH = await win.evaluate(() => Math.min(...[...document.querySelectorAll("[data-score-menu] [data-menu-item]")].map((b) => b.getBoundingClientRect().height)))
await shot("2-menu")
check("пункти меню нот — не нижчі за 44 px", itemH >= 44, `${Math.round(itemH)} px`)
await away()

// 7. Довгий натиск на кнопку — підказка, а сама кнопка не натискається.
const dotSel = 'button[aria-label="Крапка"]'
const dotBefore = await pressed(dotSel)
await touch("touchStart", [await centerOf(dotSel)])
await sleep(900)
const hint = await win.evaluate(() => document.querySelector("[data-touch-hint]")?.textContent ?? "")
await shot("3-pidkazka")
await touch("touchEnd", [])
await sleep(500)
check("довгий натиск на «Крапку» — підказка з поясненням", hint.includes("Крапка"), hint)
check("…і крапка не перемкнулася", (await pressed(dotSel)) === dotBefore, `${dotBefore} → ${await pressed(dotSel)}`)

// 8. Щипок двома пальцями по нотах — масштаб нот (кнопки «%» на смузі).
const zoomNow = () => win.evaluate(() => Number([...document.querySelectorAll("button")].map((b) => b.textContent?.trim() ?? "").find((s) => /^\d+%$/.test(s))?.replace("%", "") ?? 0))
const scoreMid = await win.evaluate(() => {
  const r = document.querySelector(".nota-score")?.getBoundingClientRect()
  return r ? { x: r.left + r.width / 2, y: r.top + Math.min(r.height, 300) / 2 } : null
})
const z0 = await zoomNow()
await pinch(scoreMid, 80, 220)
const z1 = await zoomNow()
check("щипок — ноти більші", z1 > z0, `${z0}% → ${z1}%`)
await pinch(scoreMid, 220, 110)
const z2 = await zoomNow()
check("…зведені пальці — менші", z2 < z1, `${z1}% → ${z2}%`)
await shot("4-shchypok")

// 9. Виділену ноту можна тягнути пальцем, торкнувшись поруч (голівка дрібна для пальця).
await settle("e1_0_0_1")
await tap(await at("e1_0_0_1"))
const d5 = await at("e1_0_0_1")
const space = await win.evaluate(() => {
  const st = document.querySelector(".nota-score g.staff")
  const ys = st ? [...st.querySelectorAll(":scope > path")].map((p) => p.getBoundingClientRect().top).sort((a, b) => a - b) : []
  return ys.length === 5 ? (ys[4] - ys[0]) / 4 : 10
})
const from = { x: d5.x + Math.max(14, d5.w), y: d5.y + 2 }
await swipe(from, { x: from.x, y: from.y - space }, 10)
saved = await docNow()
check("тягнути виділену ноту пальцем поруч із нею — на два ступені вгору", line(saved, 1) === "B4:4 F5:4 E5:4 r4", line(saved, 1))

// 10. Меню «Файл» закривається будь-яким дотиком поза ним — і тоді, коли палець гортає ноти.
const fileBtn = await win.evaluate(() => {
  const b = [...document.querySelectorAll("button[aria-expanded]")].find((x) => (x.textContent ?? "").includes("Файл"))
  const r = b?.getBoundingClientRect()
  return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null
})
await tap(fileBtn)
const fileOpen = () => win.evaluate(() => !!document.querySelector(".nota-editor [role=menu]"))
check("меню «Файл» відкривається дотиком", await fileOpen())
await swipe({ x: scoreMid.x, y: scoreMid.y + 60 }, { x: scoreMid.x, y: scoreMid.y }, 8)
check("…і закривається, коли палець гортає ноти", !(await fileOpen()))

// 11. Вимикач: «Сенсорний екран» у панелі вимикає режим (і пункт меню знімає позначку), і вмикає знову.
await tap(await centerOf(TOUCH))
await sleep(400)
check("кнопка «Сенсорний екран» вимикає режим", !(await win.evaluate(() => document.documentElement.classList.contains("nota-touch"))))
check("…і «Перегляд → Сенсорний екран» без позначки", (await menuChecked("Перегляд", "Сенсорний екран")) === false, String(await menuChecked("Перегляд", "Сенсорний екран")))
await appMenu("Перегляд", "Сенсорний екран")
await sleep(500)
check("пункт меню «Сенсорний екран» вмикає знову", await win.evaluate(() => document.documentElement.classList.contains("nota-touch")))
check("помилок сторінки немає", errors.length === 0, errors.slice(0, 3).join(" | "))

await app.close()
console.log(failed ? `✗ не так: ${failed}` : "✓ дотики — усе гаразд")
process.exit(failed ? 1 : 0)
