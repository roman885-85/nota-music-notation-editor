// Перевірка кнопок і клавіш нотного редактора в самій програмі (dev-збірка чи NOTA_APP): кожна дія на виділеній ноті
// мусить змінити документ так, як обіцяє, без помилок сторінки. Стан — із самого документа (збереження в .nota).
//   npm run build && node scripts/editor-check.mjs
import { _electron as electron } from "playwright-core"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const TMP = mkdtempSync(join(tmpdir(), "nota-editor-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
const packaged = process.env.NOTA_APP
const app = await electron.launch({
  executablePath: packaged || join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
  args: ["--no-sandbox", "--mute-audio", `--user-data-dir=${userData}`, ...(packaged ? [] : [DESK])],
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
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}
const file = join(TMP, "перевірка.nota")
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
await app.evaluate(({ dialog }, p) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })), file)
const docNow = async () => {
  const before = existsSync(file) ? statSync(file).mtimeMs : 0
  await menu("Файл", "Зберегти")
  // зайнята машина: файл з'являється не одразу — чекаємо, поки оновиться (до 15 с)
  for (let k = 0; k < 60 && !(existsSync(file) && statSync(file).mtimeMs > before); k++) await win.waitForTimeout(250)
  await win.waitForTimeout(150)
  return JSON.parse(readFileSync(file, "utf8"))
}
const clickNth = (sel, k) => win.evaluate(([sel, k]) => document.querySelectorAll(`.nota-score ${sel}`)[k]?.dispatchEvent(new MouseEvent("click", { bubbles: true })), [sel, k])
const ev = (doc, m, i) => doc.measures[m].s[0].v[0][i]
// Повідомлення редактора — лише ті, що справді видно: не під підказкою про незавантажені інструменти.
const toast = () =>
  win.evaluate(() =>
    [...document.querySelectorAll("div.fixed, [role=status]")]
      .filter((d) => {
        if (d.closest(".nota-missing")) return false
        const r = d.getBoundingClientRect()
        return d.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      })
      .map((d) => d.textContent ?? "")
      .join(" ")
      .trim()
      .slice(0, 140),
  )

// набір: два такти по чотири чверті
await clickNth("g.mRest, g.rest", 0)
await win.keyboard.type("cdefgabc")
await win.waitForTimeout(500)
const base = await docNow()
check("набір восьми нот", base.measures[0].s[0].v[0].length === 4 && base.measures[1].s[0].v[0].length === 4, JSON.stringify(base.measures[0].s[0].v[0]).slice(0, 120))

/** Дія на третій ноті (ми, такт 1): кнопка за підписом чи клавіша; що змінилось — порівнюється з початковим. */
async function act(name, how, expectFn) {
  // назад до набраного: відміна до початкового стану (дії не накопичуються)
  await win.keyboard.press("Escape")
  await clickNth("g.note", 2)
  await win.waitForTimeout(200)
  if (how.button) await win.getByRole("button", { name: how.button, exact: true }).first().click()
  else await win.keyboard.press(how.key)
  await win.waitForTimeout(400)
  // підказку — до збереження (після нього підказкою стає «Збережено»)
  const msg = await toast()
  const doc = await docNow()
  let ok = false
  let info = ""
  try {
    ;[ok, info] = expectFn(doc, msg)
  } catch (e) {
    info = String(e)
  }
  check(name, ok && !errors.length, `${info}${errors.length ? ` | помилки: ${errors.join("; ")}` : ""}`)
  errors.length = 0
  // повернути документ до початкового: відмінити (кнопка меню «Відмінити»), поки не збігся
  for (let k = 0; k < 4; k++) {
    const now = await docNow()
    if (JSON.stringify(now.measures) === JSON.stringify(base.measures)) break
    await menu("Правка", "Відмінити")
    await win.waitForTimeout(300)
  }
}
const n2 = (doc) => ev(doc, 0, 2)
await act("Крапка", { button: "Крапка" }, (d) => [n2(d)?.d === "4.", JSON.stringify(n2(d))])
await act("Пауза (кнопка) — тієї ж тривалості, крапка з попередньої дії не прилипла", { button: "Пауза" }, (d) => [!!n2(d)?.r && n2(d)?.d === "4", JSON.stringify(n2(d))])
await act("Вставити паузу (кнопка) — у повному такті місця немає", { button: "Вставити паузу" }, (d, t) => [JSON.stringify(d.measures) === JSON.stringify(base.measures) && /місця/.test(t), t])
await act("Дієз", { button: "Дієз" }, (d) => [n2(d)?.n?.[0] === "E#4" || n2(d)?.n?.[0] === "E#5", JSON.stringify(n2(d))])
await act("Бемоль", { button: "Бемоль" }, (d) => [/^Eb/.test(n2(d)?.n?.[0] ?? ""), JSON.stringify(n2(d))])
await act("На півтон вище", { button: "На півтон вище" }, (d) => [/^(F|E#)/.test(n2(d)?.n?.[0] ?? ""), JSON.stringify(n2(d))])
await act("На октаву вище", { button: "На октаву вище" }, (d) => [Number((n2(d)?.n?.[0] ?? "").slice(-1)) === Number(ev(base, 0, 2).n[0].slice(-1)) + 1, JSON.stringify(n2(d))])
await act("Ліга до іншої ноти (мі → фа) — не ставиться, з поясненням", { button: "Ліга між однаковими нотами" }, (d, t) => [JSON.stringify(d.measures) === JSON.stringify(base.measures) && /однакові/.test(t), t])
await act("Видалити (нота → пауза)", { button: "Видалити" }, (d) => [!!n2(d)?.r, JSON.stringify(n2(d))])
await act("Додати такт", { button: "Додати такт" }, (d) => [d.measures.length === base.measures.length + 1, `тактів ${d.measures.length}`])
await act("клавіша Delete (нота → пауза)", { key: "Delete" }, (d) => [!!n2(d)?.r, JSON.stringify(n2(d))])
await act("клавіша 0", { key: "0" }, (d) => [!!n2(d)?.r && n2(d)?.d === "4", JSON.stringify(n2(d))])
await act("клавіша . (крапка)", { key: "." }, (d) => [n2(d)?.d === "4.", JSON.stringify(n2(d))])
await act("клавіша ↑ (півтон)", { key: "ArrowUp" }, (d) => [n2(d)?.n?.[0] !== ev(base, 0, 2).n[0], JSON.stringify(n2(d))])
await act("клавіша t (ліга до іншої ноти) — з поясненням", { key: "t" }, (d, t) => [JSON.stringify(d.measures) === JSON.stringify(base.measures) && /однакові/.test(t), t])
await act("клавіша 6 (половинна)", { key: "6" }, (d) => [n2(d)?.d === "2", JSON.stringify(n2(d))])
await act("Ctrl/Cmd+3 (тріоль)", { key: process.platform === "darwin" ? "Meta+3" : "Control+3" }, (d) => [!!ev(d, 0, 2)?.tup, JSON.stringify(ev(d, 0, 2)).slice(0, 80)])

// пауза посеред такту: Delete — ноти посуваються; Shift+0 — назад (тривалість набору — чверть)
await win.keyboard.press("Escape")
await clickNth("g.note", 0)
await win.keyboard.press("Escape")
await win.getByRole("button", { name: "Чверть", exact: true }).first().click().catch(() => {})
await clickNth("g.note", 1)
await win.keyboard.press("0")
await win.waitForTimeout(300)
await win.keyboard.press("Escape")
await clickNth("g.rest", 0)
await win.keyboard.press("Delete")
await win.waitForTimeout(400)
const shifted = await docNow()
check("Delete на паузі посеред такту — ноти посунулись", shifted.measures[0].s[0].v[0].map((e) => (e.r ? "r" : e.n[0])).join(" ") === "C5 E5 F5 r".replace(/5/g, base.measures[0].s[0].v[0][0].n[0].slice(-1)), shifted.measures[0].s[0].v[0].map((e) => (e.r ? `r${e.d}` : e.n[0])).join(" "))
await clickNth("g.note", 1)
await win.keyboard.press("Shift+0")
await win.waitForTimeout(400)
const inserted = await docNow()
check("Shift+0 — пауза перед нотою, ноти посунулись назад", inserted.measures[0].s[0].v[0].map((e) => (e.r ? "r" : "n")).join("") === "nrnn", inserted.measures[0].s[0].v[0].map((e) => (e.r ? `r${e.d}` : e.n[0])).join(" "))

// «0» у наборі в порожньому такті (третій такт, верхній нотоносець): пауза на долю лишається, нота стає за нею.
// До 1.0.19 пауза згорталась назад у паузу на весь такт, а набір перескакував у наступний такт.
await win.keyboard.press("Escape")
await win.evaluate(() => document.querySelectorAll(".nota-score g.measure")[2]?.querySelector("g.staff g.mRest")?.dispatchEvent(new MouseEvent("click", { bubbles: true })))
await win.waitForTimeout(200)
await win.keyboard.press("0")
await win.keyboard.type("c")
await win.waitForTimeout(400)
const third = await docNow()
const m3 = third.measures[2].s[0].v[0].map((e) => (e.r ? `r${e.d}` : `n${e.d}`)).join(" ")
check("«0» у наборі в порожньому такті — пауза на долю, нота за нею", m3 === "r4 n4 r2", m3)

await app.close()
console.log(failed ? `НЕ ГАРАЗД: ${failed}` : "усе гаразд")
process.exit(failed ? 1 : 0)
