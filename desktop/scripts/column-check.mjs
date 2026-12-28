// Самоперевірка колонки «Інструменти й налаштування» в зібраній програмі (components/nota/{nota-editor,player-bar}.tsx).
// Власник 27.12: «при проигрывании партитуры очень сложно спуститься вниз к инструментам и настройкам, так как вместо
// этого листается партитура» — тож під час гри все має бути поруч із нотами й не збивати ні нот, ні сторінки.
//   npm run build && node scripts/column-check.mjs <файл.nota> <вихід без розширення> [--size 1920x931]
// Мишею, як людина: коліщатко над колонкою, вимкнути партію, лише вона, гучність, інший інструмент, темп, перемотка;
// далі колонку сховати й повернути, звузити вікно (там вона поверх нот). Звук заглушено, тека налаштувань тимчасова,
// партитура — копія. Знімки — <вихід>-wide.png, -hidden.png, -narrow.png.
import { _electron as electron } from "playwright-core"
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const [docPath, outBase] = args
if (!docPath || !outBase) {
  console.error("node scripts/column-check.mjs <файл.nota> <вихід без розширення> [--size 1920x931]")
  process.exit(2)
}
const [W, H] = (args.includes("--size") ? args[args.indexOf("--size") + 1] : "1920x931").split("x").map(Number)

const TMP = mkdtempSync(join(tmpdir(), "nota-column-check-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
const doc = join(TMP, basename(docPath))
copyFileSync(docPath, doc)

const app = await electron.launch({
  executablePath: process.env.NOTA_APP || join(DESK, "node_modules/electron/dist", process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : process.platform === "win32" ? "electron.exe" : "electron"),
  args: ["--no-sandbox", "--mute-audio", `--user-data-dir=${userData}`, ...(process.env.NOTA_APP ? [] : [DESK]), doc],
  cwd: DESK,
  env: withSounds(),
})
const watchdog = setTimeout(() => {
  console.log("✗ перевірка не вклалась у 4 хвилини — програму закрито")
  try {
    process.kill(app.process().pid, "SIGKILL")
  } catch {
    // уже закрилась
  }
  process.exit(3)
}, 240_000)
const errors = []
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}
const COL = "aside.nota-column"
const TOGGLE = 'button[aria-label$="колонку з інструментами й налаштуваннями"]'
const SEEK = 'input[aria-label="Перемотати"]'

try {
  const win = await app.firstWindow()
  win.on("pageerror", (e) => errors.push(e.message))
  const size = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h])
  const drawn = () => win.waitForFunction(() => document.querySelector(".nota-score g.measure") && !document.querySelector(".nota-score > svg.animate-spin"), null, { timeout: 120_000 })
  await size(W, H)
  await win.waitForSelector(".nota-score g.measure", { timeout: 120_000, state: "attached" })
  await win.waitForTimeout(800)
  await drawn()

  /** Де що на екрані. */
  const look = () =>
    win.evaluate((COL) => {
      const rect = (e) => {
        const r = e?.getBoundingClientRect()
        return r && { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width) }
      }
      const col = document.querySelector(COL)
      const box = document.querySelector(".nota-room")
      const line = document.querySelector(".nota-cursor")
      const s = line?.getBoundingClientRect()
      const b = box.getBoundingClientRect()
      const shown = s && Number(getComputedStyle(line).opacity) > 0.5 ? Math.min(s.bottom, b.bottom, innerHeight) - Math.max(s.top, b.top, 0) : 0
      return {
        col: rect(col),
        colTop: col?.scrollTop ?? -1,
        colMax: col ? col.scrollHeight - col.clientHeight : -1,
        head: rect(col?.querySelector('input[aria-label="Перемотати"]')),
        box: rect(box),
        side: rect(document.querySelectorAll(".nota-room")[1]),
        bar: rect(document.querySelector(".nota-editor > .sticky")),
        page: Math.round(scrollY),
        wide: document.documentElement.scrollWidth - innerWidth,
        inner: [innerWidth, innerHeight],
        at: Number(document.querySelector('input[aria-label="Перемотати"]')?.value ?? -1),
        playing: [...document.querySelectorAll("button")].some((x) => x.textContent.trim() === "Пауза"),
        strip: Math.round(shown),
        // Колонку сховано — повзунка немає: чи йде гра, видно з самої риски.
        x: s ? Math.round(s.left * 10) + Math.round(s.top) * 1e6 : 0,
        bars: document.querySelectorAll('input[aria-label="Перемотати"]').length,
      }
    }, COL)
  /** Чи грає далі й чи видно риску (дати їй стати на місце); і скільки на це пішло. */
  const alive = async (name, ms = 6000) => {
    const a = await look()
    const t0 = Date.now()
    let b = a
    do {
      await win.waitForTimeout(100)
      b = await look()
    } while (!(b.strip > 20 && (b.at !== a.at || b.x !== a.x)) && Date.now() - t0 < ms)
    check(`${name}: гра йде, риску видно`, b.playing && (b.at !== a.at || b.x !== a.x) && b.strip > 20, `${a.at.toFixed(1)} → ${b.at.toFixed(1)} с за ${((Date.now() - t0) / 1000).toFixed(1)} с, риска ${b.strip} px`)
    return b
  }
  /** Гра стоїть: риска там само перед очима — одразу й після того, як ноти перемалювали. */
  const still = async (name) => {
    await win.waitForTimeout(250)
    const a = await look()
    await win.waitForTimeout(400)
    await drawn()
    await win.waitForTimeout(700)
    const b = await look()
    check(`${name}: риску видно`, a.strip > 20 && b.strip > 20 && !b.playing, `одразу ${a.strip} px, після малювання ${b.strip} px`)
  }

  // ── Розкладка ──
  let g = await look()
  const [iw, ih] = g.inner
  check("колонка ліворуч, далі ноти, далі властивості", !!g.col && g.col.r < g.box.l && g.box.r < g.side.l, `колонка ${g.col?.l}…${g.col?.r}, ноти ${g.box.l}…${g.box.r}, властивості ${g.side.l}…${g.side.r}`)
  check("усе — в межах вікна", g.col.t >= g.bar.b && g.col.b <= ih && g.box.b <= ih && g.side.b <= ih && g.wide <= 0, `вікно ${iw}×${ih}, низ: колонка ${g.col.b}, ноти ${g.box.b}, властивості ${g.side.b}`)
  check("програвач — в одному місці", g.bars === 1)

  // ── Гра — з колонки ──
  await win.click(`${COL} button[aria-label="Грати"]`)
  await win.waitForFunction(() => [...document.querySelectorAll("button")].some((x) => x.textContent.trim() === "Пауза"), null, { timeout: 90_000 })
  await alive("гра", 15_000)

  // Коліщатко над колонкою: гортається вона, а ноти й сторінка — ні; плавність — за кадрами.
  await win.evaluate(() => {
    window.__wheel = 0
    document.querySelector(".nota-room").addEventListener("wheel", () => window.__wheel++, { passive: true })
    const f = (window.__gaps = [])
    let last = performance.now()
    const loop = () => {
      const now = performance.now()
      f.push(now - last)
      last = now
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })
  const before = await look()
  await win.mouse.move((before.col.l + before.col.r) / 2, before.col.b - 120)
  await win.evaluate(() => (window.__gaps.length = 0))
  const steps = Math.ceil(before.colMax / 240) + 6
  for (let k = 0; k < steps; k++) {
    await win.mouse.wheel(0, 240)
    await win.waitForTimeout(60)
  }
  await win.waitForTimeout(500)
  const gaps = await win.evaluate(() => window.__gaps.slice())
  const total = gaps.reduce((a, b) => a + b, 0)
  g = await look()
  const strayed = await win.evaluate(() => window.__wheel)
  check("коліщатко над колонкою гортає її до кінця", before.colMax <= 0 || g.colTop >= g.colMax - 2, `${before.colTop} → ${g.colTop} з ${g.colMax}`)
  check("…а сторінка й ноти від нього стоять", g.page === before.page && strayed === 0, `сторінка ${before.page} → ${g.page}`)
  check("«Пауза» й перемотка лишаються вгорі колонки", g.head.t === before.head.t, `${before.head.t} → ${g.head.t}`)
  check("плавно", Math.max(...gaps) < 500, `${((gaps.length / total) * 1000).toFixed(0)} кадрів/с, найдовший ${Math.max(...gaps).toFixed(0)} мс`)
  await alive("після гортання колонки")

  // ── Партія внизу списку ──
  const card = await win.evaluate((COL) => {
    const list = [...document.querySelectorAll(`${COL} input[aria-label^="Гучність: "]`)]
    return { count: list.length, name: list.at(-1).getAttribute("aria-label").slice("Гучність: ".length) }
  }, COL)
  const mute = win.locator(`${COL} button[aria-label$=" ${card.name}"][aria-pressed]`).last()
  await mute.click()
  check(`вимкнути партію «${card.name}» (${card.count}-та)`, (await mute.getAttribute("aria-pressed")) === "false")
  await mute.click()
  const solo = win.locator(`${COL} button[title="Слухати лише цю партію"]`).last()
  await solo.click()
  check("слухати лише її", (await solo.getAttribute("aria-pressed")) === "true")
  await alive("лише одна партія")
  await solo.click()
  const vol = win.locator(`${COL} input[aria-label="Гучність: ${card.name}"]`)
  const v = await vol.boundingBox()
  const was = Number(await vol.inputValue())
  await win.mouse.click(v.x + v.width * 0.2, v.y + v.height / 2)
  const now = Number(await vol.inputValue())
  check("гучність повзунком", now < was && now > 0 && v.width > 100, `${was} → ${now}, повзунок ${Math.round(v.width)} px`)
  const pick = win.locator(`${COL} button[aria-haspopup="dialog"]`).last()
  const had = (await pick.textContent()).trim()
  await pick.click()
  await win.waitForSelector('[role="dialog"]')
  const other = win.locator('[role="dialog"] button[aria-pressed="false"]').filter({ hasNotText: /^$/ }).first()
  const chosen = (await other.textContent()).trim()
  await other.click()
  await win.waitForSelector('[role="dialog"]', { state: "detached" })
  await win.waitForTimeout(300)
  const got = (await pick.textContent()).trim()
  check("інший інструмент — під час гри", got !== had, `«${had}» → «${got}» (обрано «${chosen}»)`)
  await alive("з іншим інструментом", 20_000)

  // ── Налаштування й перемотка ──
  await win.mouse.move((g.col.l + g.col.r) / 2, g.col.b - 120)
  await win.mouse.wheel(0, -100_000)
  await win.waitForTimeout(400)
  await win.click(`${COL} button[aria-label="Швидше"]`)
  check("темп", (await win.locator(COL).innerText()).includes("110%"))
  const met = win.locator(`${COL} button`, { hasText: "Метроном" })
  await met.click()
  check("метроном", (await met.getAttribute("aria-pressed")) === "true")
  await alive("темп 110 % і метроном", 15_000)
  const seek = await win.locator(`${COL} ${SEEK}`).boundingBox()
  const at = (await look()).at
  await win.mouse.click(seek.x + seek.width * 0.5, seek.y + seek.height / 2)
  await win.waitForTimeout(300)
  g = await alive("перемотка повзунком", 15_000)
  check("перемотано до середини", Math.abs(g.at - at) > 5 && seek.width > 180, `${at.toFixed(1)} → ${g.at.toFixed(1)} с, повзунок ${Math.round(seek.width)} px`)
  await win.screenshot({ path: `${outBase}-wide.png` })

  // ── Сховати й повернути ──
  const w0 = g.box.w
  await win.click(`${COL} button[aria-label^="Сховати колонку"]`)
  await win.waitForTimeout(300)
  g = await look()
  check("сховано: нотам більше місця", !g.col && g.box.w > w0 + 200 && g.bars === 0, `${w0} → ${g.box.w} px`)
  check("вибір запам'ятано", await win.evaluate(() => JSON.parse(localStorage.getItem("nota:prefs:v1") ?? "{}").sound === false))
  await drawn()
  await alive("без колонки", 15_000)
  await win.screenshot({ path: `${outBase}-hidden.png` })
  await win.click(TOGGLE)
  await win.waitForTimeout(300)
  g = await look()
  check("кнопкою вгорі — повернуто", !!g.col && g.box.w === w0)
  await drawn()
  await alive("знову з колонкою", 15_000)

  // ── Те саме на паузі: ноти перемальовуються, а місце лишається перед очима ──
  await win.click(`${COL} button[aria-label="Пауза"]`)
  await win.waitForTimeout(400)
  await win.click(TOGGLE)
  await still("на паузі без колонки")
  await win.click(TOGGLE)
  await still("на паузі з колонкою")
  await win.click(`${COL} button[aria-label="Грати"]`)
  await alive("далі", 15_000)

  // ── Вузьке вікно: колонка поверх нот ──
  await size(1000, 760)
  await win.waitForTimeout(600)
  await drawn()
  await alive("вузьке вікно", 15_000)
  g = await look()
  check("вузьке вікно: програвач під нотами", !g.col && g.bars === 1)
  await win.click(TOGGLE)
  await win.waitForTimeout(200)
  g = await look()
  check("кнопка відкриває колонку поверх нот", !!g.col && g.col.l <= g.box.l + 4 && g.col.t >= g.bar.b && g.col.b <= g.inner[1] && g.bars === 1, `колонка ${g.col?.l}…${g.col?.r}, до ${g.col?.b} з ${g.inner[1]}`)
  await win.mouse.move((g.col.l + g.col.r) / 2, g.col.b - 120)
  await win.mouse.wheel(0, 400)
  await win.waitForTimeout(400)
  const n = await look()
  check("коліщатко гортає її, а не сторінку", (n.colMax <= 0 || n.colTop > g.colTop) && n.page === g.page)
  await win.screenshot({ path: `${outBase}-narrow.png` })
  await win.click(TOGGLE)
  await win.waitForTimeout(200)
  g = await look()
  check("та сама кнопка її ховає", !g.col && g.bars === 1 && g.playing)
} catch (err) {
  check("перевірка дійшла до кінця", false, String(err?.message ?? err).split("\n").slice(0, 4).join(" "))
} finally {
  clearTimeout(watchdog)
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
  try {
    rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch {
    // тимчасова тека — приберe система
  }
}
check("помилок сторінки немає", errors.length === 0, errors.slice(0, 3).join(" | "))
console.log(failed ? `✗ не пройшло: ${failed}` : "✓ колонка працює під час гри")
process.exit(failed ? 1 : 0)
