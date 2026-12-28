// Властивості кожного знака в контекстному меню (власник 25.11: «кожна нота й знак у партитурі мають мати свої
// властивості, які редагуються в контекстному меню»). Ноти з усіма видами знаків; права кнопка — на самому знаку
// (динаміка, вилка, фразувальна ліга, ліга, штрих, фермата, темп, ремарка, акорд, педаль, ключові знаки, розмір,
// ключ, риска, вольта, сеньо, склад, тріоль, знак альтерації) — меню відкривається саме його сторінкою, правка з неї
// лягає в ноти. Стан — із збереженого .nota.
//   npm run build && node scripts/signs-check.mjs        (SHOT=<файл.png> — знімок меню динаміки)
import { _electron as electron } from "playwright-core"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const TMP = mkdtempSync(join(tmpdir(), "nota-signs-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
const doc = {
  nota: 1,
  meta: { title: "Перевірка знаків" },
  parts: [{ id: "P1", name: "Фортепіано", program: 0, staves: [{ clef: "G" }, { clef: "F" }] }],
  measures: [
    {
      time: "4/4",
      key: 1,
      tempo: { bpm: 90, beat: "4", text: "Помірно" },
      text: "Приспів",
      reh: "A",
      segno: true,
      bar: "double",
      s: [
        {
          v: [
            [
              { d: "4", n: ["G4"], dyn: "p", hp: "<", sl: "(", l: ["Ра-"] },
              { d: "4", n: ["A4~"] },
              { d: "4", n: ["A4"], art: ["staccato"] },
              { d: "4", n: ["B4"], sl: ")", hp: "!", ped: "d", txt: "rit.", h: "G" },
            ],
          ],
        },
        { v: [[{ d: "2", n: ["G2"] }, { d: "2", n: ["D3"], art: ["fermata"] }]] },
      ],
    },
    {
      repStart: true,
      ending: [1],
      repEnd: 2,
      s: [{ v: [[{ tup: [3, 2], e: [{ d: "8", n: ["C5"] }, { d: "8", n: ["D5"] }, { d: "8", n: ["E5"] }] }, { d: "4", n: ["F5"] }, { d: "2", r: true }]] }, { v: [[{ d: "1", n: ["G2"] }]] }],
    },
    { ending: [2], fine: true, s: [{ v: [[{ d: "1", n: ["G4"] }]] }, { v: [[{ d: "1", n: ["G2"] }]] }] },
  ],
}
const file = join(TMP, "знаки.nota")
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
if (process.env.DEBUG) win.on("console", (m) => m.text().startsWith("[ctx]") && console.log("   ", m.text()))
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
await app.evaluate(({ dialog }, [open]) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [open] })
}, [file])
await appMenu("Файл", "Відкрити…")
await win.waitForFunction(() => !!document.querySelector('.nota-score [data-id="e2_1_0_0"]') && !document.querySelector('.nota-score [data-id^="e3_"]'), null, { timeout: 30_000 })
await win.waitForTimeout(1500)
const docNow = async () => {
  const before = existsSync(file) ? statSync(file).mtimeMs : 0
  await appMenu("Файл", "Зберегти")
  for (let k = 0; k < 60 && !(existsSync(file) && statSync(file).mtimeMs > before); k++) await win.waitForTimeout(250)
  await win.waitForTimeout(150)
  return JSON.parse(readFileSync(file, "utf8"))
}
/**
 * Куди натиснути на знак (селектор усередині .nota-score): "centre" — середина рамки; "glyph" — середина першого знака
 * шрифту чи тексту в ньому; "stroke" — точка на самій лінії (ліга, вилка: середина рамки — порожнє місце під дугою).
 */
const centre = async (sel, how = "centre") => {
  // Спершу знак — у видиму частину нот (миттєво: плавна прокрутка зсунула б його вже після заміру).
  await win.evaluate((sel) => document.querySelector(`.nota-score ${sel}`)?.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }), sel)
  await win.waitForTimeout(250)
  return win.evaluate(([sel, how]) => {
    const el = document.querySelector(`.nota-score ${sel}`)
    if (!el) return null
    if (how === "stroke") {
      const p = el.querySelector("path, polyline, polygon, line")
      if (p?.getTotalLength) {
        const pt = p.getPointAtLength(p.getTotalLength() / 4)
        const m = p.getScreenCTM()
        return { x: m.a * pt.x + m.c * pt.y + m.e, y: m.b * pt.x + m.d * pt.y + m.f }
      }
    }
    const g = how === "glyph" ? (el.querySelector("use, text, tspan, path") ?? el) : el
    const r = g.getBoundingClientRect()
    return r.width || r.height ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null
  }, [sel, how])
}
const title = () => win.evaluate(() => document.querySelector("[data-score-menu] p, [data-score-menu] [data-menu-back]")?.textContent?.trim() ?? "")
const items = () => win.evaluate(() => [...document.querySelectorAll("[data-score-menu] [role=menuitem], [data-score-menu] [role=menuitemcheckbox]")].map((b) => ({ text: (b.textContent ?? "").trim(), title: b.getAttribute("title") ?? "", on: b.getAttribute("aria-checked") === "true" || b.getAttribute("aria-pressed") === "true" })))
const open = async (sel, what, how = "glyph") => {
  await win.keyboard.press("Escape").catch(() => {})
  await win.waitForTimeout(150)
  const c = await centre(sel, how)
  if (!c) {
    check(`${what}: знак намальовано`, false, sel)
    return false
  }
  if (process.env.DEBUG)
    console.log("  ·", what, Math.round(c.x), Math.round(c.y), await win.evaluate(([x, y]) => document.elementsFromPoint(x, y).slice(0, 4).map((e) => `${e.tagName}.${e.getAttribute("class") ?? ""}[${e.closest("[data-id]")?.getAttribute("data-id") ?? ""}]`).join(" < "), [c.x, c.y]))
  await win.mouse.click(c.x, c.y, { button: "right" })
  await win.waitForTimeout(500)
  return true
}
const choose = async (start, attr = "text") => {
  const ok = await win.evaluate(([start, attr]) => {
    const b = [...document.querySelectorAll("[data-score-menu] button")].find((x) => (attr === "title" ? x.getAttribute("title") ?? "" : (x.textContent ?? "").trim()).startsWith(start))
    b?.click()
    return !!b
  }, [start, attr])
  await win.waitForTimeout(400)
  return ok
}
const submit = async (label, value) => {
  const ok = await win.evaluate(([label, value]) => {
    const form = [...document.querySelectorAll("[data-score-menu] form")].find((f) => (f.textContent ?? "").includes(label))
    const input = form?.querySelector("input")
    if (!input) return false
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set
    set.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
    form.requestSubmit()
    return true
  }, [label, value])
  await win.waitForTimeout(400)
  return ok
}
const ev = (d, m, s, i) => d.measures[m].s[s].v[0][i]

// 1. Динаміка «p» під першою нотою → mf.
if (await open('[data-id="Zdyn-e0_0_0_0"]', "динаміка")) {
  check("динаміка: меню — «Динаміка · Такт 1»", (await title()).startsWith("Динаміка · Такт 1"), await title())
  check("…«p» позначено", (await items()).some((x) => x.title === "p" && x.on))
  if (process.env.SHOT) await win.screenshot({ path: process.env.SHOT, clip: { x: 0, y: 0, width: 1100, height: 760 } })
  await choose("mf", "title")
}
let saved = await docNow()
check("…mf замість p", ev(saved, 0, 0, 0).dyn === "mf", ev(saved, 0, 0, 0).dyn)
// 2. Вилка → прибрати.
if (await open('[data-id="Zhp-e0_0_0_0"]', "вилка", "stroke")) {
  check("вилка: меню «Вилки»", (await title()).startsWith("Вилки"), await title())
  await choose("Прибрати вилку")
}
saved = await docNow()
check("…вилку прибрано", !ev(saved, 0, 0, 0).hp, ev(saved, 0, 0, 0).hp ?? "")
// 3. Фразувальна ліга → прибрати разом із кінцем.
if (await open('[data-id="Zsl-e0_0_0_0"]', "фразувальна ліга", "stroke")) {
  check("фразувальна ліга: меню «Ліги»", (await title()).startsWith("Ліги"), await title())
  await choose("Прибрати фразувальну лігу")
}
saved = await docNow()
check("…ліга знята з обох кінців", !ev(saved, 0, 0, 0).sl && !ev(saved, 0, 0, 3).sl, `${ev(saved, 0, 0, 0).sl ?? "-"} ${ev(saved, 0, 0, 3).sl ?? "-"}`)
// 4. Ліга між ля — малює Verovio.
if (await open("g.tie", "ліга", "stroke")) {
  check("ліга: меню «Ліги», ліга позначена", (await title()).startsWith("Ліги") && (await items())[0]?.on === true, `${await title()} | ${JSON.stringify((await items())[0])}`)
  await choose("Ліга з наступною")
}
saved = await docNow()
check("…лігу знято", ev(saved, 0, 0, 1).n[0] === "A4", ev(saved, 0, 0, 1).n.join(","))
// 5. Стакато → зняти.
if (await open('[data-id="Zart-e0_0_0_2-staccato"]', "стакато")) {
  check("стакато: меню «Штрихи», стакато позначено", (await title()).startsWith("Штрихи") && (await items()).some((x) => x.text.startsWith("Стакато") && x.on), await title())
  await choose("Стакато")
}
saved = await docNow()
check("…стакато знято", !ev(saved, 0, 0, 2).art?.includes("staccato"), JSON.stringify(ev(saved, 0, 0, 2).art ?? []))
// 6. Фермата над басом (атрибут ноти — малює Verovio).
if (await open("g.fermata", "фермата")) check("фермата: меню «Штрихи» басової ноти, фермата позначена", (await title()).startsWith("Штрихи") && (await items()).some((x) => x.text.startsWith("Фермата") && x.on), await title())
// 7. Педаль.
if (await open('[data-id="Zped-e0_0_0_3"]', "педаль")) check("педаль: меню «Педаль», «Натиснути» позначено", (await title()).startsWith("Педаль") && (await items()).some((x) => x.text.startsWith("Натиснути педаль") && x.on), await title())
// 8. Ремарка rit. → a tempo.
if (await open('[data-id="Ztxt-e0_0_0_3"]', "ремарка")) {
  check("ремарка: меню «Ремарка, акорд, темп»", (await title()).startsWith("Ремарка, акорд, темп"), await title())
  check("…поле ремарки — «rit.»", await submit("Ремарка", "a tempo"))
}
saved = await docNow()
check("…ремарка «a tempo»", ev(saved, 0, 0, 3).txt === "a tempo", ev(saved, 0, 0, 3).txt)
// 9. Акорд над нотою.
if (await open('[data-id="Zharm-e0_0_0_3"]', "акорд")) await submit("Акорд буквами", "Em")
saved = await docNow()
check("акорд над нотою: G → Em", ev(saved, 0, 0, 3).h === "Em", ev(saved, 0, 0, 3).h)
// 10. Темп такту 90 → 120.
if (await open('[data-id="Zmtempo-m0"]', "темп")) {
  check("темп: меню «Напис, позначка, темп»", (await title()).startsWith("Напис, позначка, темп"), await title())
  await submit("Темп такту", "120")
}
saved = await docNow()
check("…темп 120, слова лишились", saved.measures[0].tempo?.bpm === 120 && saved.measures[0].tempo?.text === "Помірно", JSON.stringify(saved.measures[0].tempo))
// 11. Сеньо → прибрати.
if (await open('[data-id="Zsegno-m0"]', "сеньо")) {
  check("сеньо: меню «Переходи»", (await title()).startsWith("Переходи"), await title())
  await choose("Сеньо")
}
saved = await docNow()
check("…сеньо прибрано", !saved.measures[0].segno)
// 12. Ключові знаки (1♯) → 2♯.
if (await open("g.keySig", "ключові знаки")) {
  check("ключові знаки: меню «Тональність · Такт 1»", (await title()).startsWith("Тональність · Такт 1"), await title())
  await choose("2♯")
}
saved = await docNow()
check("…тональність 2♯ з першого такту", saved.measures[0].key === 2, String(saved.measures[0].key))
// 13. Розмір — 4/4 позначено.
if (await open("g.meterSig", "розмір")) check("розмір: меню «Розмір», 4/4 позначено", (await title()).startsWith("Розмір") && (await items()).some((x) => x.text === "4/4" && x.on), await title())
// 14. Ключ басового нотоносця → альтовий.
await win.keyboard.press("Escape")
await win.evaluate(() => document.querySelector('.nota-score [data-id="e0_1_0_0"]')?.scrollIntoView({ block: "center", behavior: "instant" }))
await win.waitForTimeout(300)
const bassClef = await win.evaluate(() => {
  const st = [...document.querySelectorAll(".nota-score g.staff")].find((g) => g.querySelector('[data-id^="e0_1_"]'))
  const c = st?.querySelector("g.clef")
  const r = c?.getBoundingClientRect()
  return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null
})
if (process.env.DEBUG && bassClef) console.log("  · ключ", JSON.stringify(bassClef), await win.evaluate(([x, y]) => document.elementsFromPoint(x, y).slice(0, 4).map((e) => `${e.tagName}.${e.getAttribute("class") ?? ""}[${e.closest("[data-id]")?.getAttribute("data-id") ?? ""}]`).join(" < "), [bassClef.x, bassClef.y]))
if (bassClef) {
  await win.keyboard.press("Escape")
  await win.mouse.click(bassClef.x, bassClef.y, { button: "right" })
  await win.waitForTimeout(500)
  check("ключ баса: меню «Ключ», «Басовий» позначено", (await title()).startsWith("Ключ") && (await items()).some((x) => x.text === "Басовий" && x.on), await title())
  await choose("Альтовий")
  saved = await docNow()
  check("…ключ басового нотоносця — альтовий", saved.parts[0].staves[1].clef === "C3", saved.parts[0].staves[1].clef)
} else check("ключ баса намальовано", false)
// 15. Подвійна риска після першого такту → кінцева.
// Межа першого й другого тактів: її риску Verovio малює в другому такті (там початок повтору).
await win.keyboard.press("Escape")
await win.evaluate(() => document.querySelector('.nota-score [data-id="e0_0_0_0"]')?.scrollIntoView({ block: "center", behavior: "instant" }))
await win.waitForTimeout(300)
const bar = await win.evaluate(() => {
  const a = document.querySelector('.nota-score [data-id="e0_0_0_3"]')?.getBoundingClientRect()
  const b = document.querySelector('.nota-score [data-id="e1_0_0_0_0"]')?.getBoundingClientRect()
  if (!a || !b) return null
  const r = [...document.querySelectorAll(".nota-score g.barLine")]
    .map((g) => g.getBoundingClientRect())
    .find((r) => r.height > 0 && r.left > a.right && r.right < b.left && r.top < a.bottom + 40)
  return r ? { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 20) } : null
})
if (process.env.DEBUG) console.log("  · риска", JSON.stringify(bar))
if (bar) {
  await win.keyboard.press("Escape")
  await win.mouse.click(bar.x, bar.y, { button: "right" })
  await win.waitForTimeout(500)
  check("риска: меню «Риска й повтори», «Подвійна риска» позначена", (await title()).startsWith("Риска й повтори") && (await items()).some((x) => x.text === "Подвійна риска" && x.on), await title())
  check("…і «Початок повтору |:» наступного такту позначено", (await items()).some((x) => x.text.startsWith("Початок повтору") && x.on))
  await choose("Кінцева риска")
  saved = await docNow()
  check("…риска кінцева", saved.measures[0].bar === "final", saved.measures[0].bar)
} else check("риска намальована", false)
// 16. Вольта 1 → прибрати.
if (await open('[data-id="Zend-m1"] text', "вольта")) {
  check("вольта: меню «Вольта», «Вольта 1» позначена", (await title()).startsWith("Вольта") && (await items()).some((x) => x.text === "Вольта 1" && x.on), await title())
  await choose("Прибрати вольту")
}
saved = await docNow()
check("…вольту прибрано лише з її такту", !saved.measures[1].ending && JSON.stringify(saved.measures[2].ending) === "[2]", JSON.stringify([saved.measures[1].ending, saved.measures[2].ending]))
// 17. Склад «Ра-».
if (await open('[data-id="Ye0_0_0_0v0"]', "склад")) check("склад: меню «Слова», «Правити склад (куплет 1)»", (await title()).startsWith("Слова") && (await items())[0]?.text.startsWith("Правити склад (куплет 1)"), await title())
// 18. Знак альтерації: фа (бекар у соль мажорі) → дієз.
if (await open('[data-id="e1_0_0_1"] g.accid', "знак альтерації")) {
  check("знак при ноті: меню «Знак при ноті», «Бекар» позначено", (await title()).startsWith("Знак при ноті") && (await items()).some((x) => x.text.startsWith("Бекар") && x.on), await title())
  await choose("Дієз")
}
saved = await docNow()
check("…фа стала фа-дієзом", /^F(#|♯)5$/.test(ev(saved, 1, 0, 1).n[0]), ev(saved, 1, 0, 1).n[0])
// 19. Тріоль → прибрати.
if (await open('[data-id^="Ztup-e1_0_0_0"] .tupletNum', "тріоль")) {
  check("тріоль: меню «Тріоль»", (await title()).startsWith("Тріоль"), await title())
  await choose("Прибрати тріоль")
}
saved = await docNow()
check("…тріоль прибрано", !("tup" in ev(saved, 1, 0, 0)), JSON.stringify(ev(saved, 1, 0, 0)).slice(0, 80))
// 20. Розділи: на ноті — «Динаміка ›», назад стрілкою.
const g4 = await centre('[data-id="e0_0_0_0"] .notehead')
await win.keyboard.press("Escape")
await win.mouse.click(g4.x, g4.y, { button: "right" })
await win.waitForTimeout(500)
const subs = await win.evaluate(() => [...document.querySelectorAll("[data-score-menu] [data-sub]")].map((b) => (b.textContent ?? "").trim()))
check("на ноті — розділи властивостей", ["Динаміка", "Вилки", "Штрихи", "Прикраси", "Ліги", "Знак при ноті", "Ремарка, акорд, темп", "Педаль", "Вигляд ноти", "Прийоми гри", "Такт 1"].every((s) => subs.some((x) => x.startsWith(s))), subs.join(" | "))
await choose("Динаміка")
check("«Динаміка ›» — сторінка динаміки з «назад»", await win.evaluate(() => !!document.querySelector("[data-score-menu] [data-menu-back]")), await title())
await win.keyboard.press("ArrowLeft")
await win.waitForTimeout(250)
check("← — назад до пунктів ноти", await win.evaluate(() => !document.querySelector("[data-score-menu] [data-menu-back]") && !!document.querySelector("[data-score-menu] [data-sub]")))
await win.keyboard.press("Escape")
// 21. Довідник «Знаки в нотах»: з контекстного меню — одразу на знаку; кнопкою «Знаки»; з меню «Довідка».
const GUIDE = "Знаки в нотах — коротка нотна грамота"
const guideOpen = () => win.evaluate(() => !!document.querySelector("[data-notation-guide]"))
/** Скільки карток уже з малюнком (у малюнку Verovio — вкладені svg, тож лічимо картки); чекаємо до 30 с. */
const examples = async () => {
  const count = () => win.evaluate(() => [document.querySelectorAll("[data-notation-guide] article").length, document.querySelectorAll("[data-notation-guide] article:has(svg)").length])
  for (let k = 0; k < 120; k++) {
    const [all, drawn] = await count()
    if (all && drawn === all) return drawn
    await win.waitForTimeout(250)
  }
  return (await count())[1]
}
if (await open('[data-id="Zdyn-e0_0_0_0"]', "динаміка (довідник)")) await choose("Що означає цей знак?")
await win.waitForTimeout(600)
check("«Що означає цей знак?» — відкрито довідник", await guideOpen())
const dynCard = await win.evaluate(() => {
  const c = document.querySelector('[data-notation-guide] [data-guide="dyn"]')
  const r = c?.getBoundingClientRect()
  return { marked: !!c?.className.includes("border-primary"), visible: !!r && r.top >= 0 && r.bottom <= innerHeight }
})
check("…на картці «Динаміка», вона на виду й виділена", dynCard.marked && dynCard.visible, JSON.stringify(dynCard))
const exCount = await examples()
const cards = await win.evaluate(() => document.querySelectorAll("[data-notation-guide] article").length)
const bare = await win.evaluate(() => [...document.querySelectorAll("[data-notation-guide] article")].filter((c) => !c.querySelector("svg")).map((c) => c.getAttribute("data-guide")).join(", "))
check("…приклади намальовано до кожного знака", cards >= 50 && exCount === cards, `карток ${cards}, малюнків ${exCount}${bare ? `; без малюнка: ${bare}` : ""}`)
if (process.env.GUIDE_SHOT) await win.screenshot({ path: process.env.GUIDE_SHOT })
await win.keyboard.press("Escape")
await win.waitForTimeout(300)
check("Escape закриває довідник", !(await guideOpen()))
await win.evaluate((label) => document.querySelector(`[aria-label="${label}"]`)?.click(), GUIDE)
await win.waitForTimeout(500)
check("кнопка «Знаки» на панелі — довідник", await guideOpen())
await win.keyboard.press("Escape")
await win.waitForTimeout(300)
await appMenu("Довідка", GUIDE)
await win.waitForTimeout(500)
check("меню «Довідка → Знаки в нотах» — довідник", await guideOpen())
await win.keyboard.press("Escape")
check("помилок сторінки немає", errors.length === 0, errors.slice(0, 3).join(" | "))
await app.close()
console.log(failed ? `НЕ ГАРАЗД: ${failed}` : "усе гаразд")
process.exit(failed ? 1 : 0)
