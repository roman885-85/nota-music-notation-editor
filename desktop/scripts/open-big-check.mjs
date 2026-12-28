// Велика партитура відкривається без завмирання (власник 28.12: «при открытии больших партий, экран программы зависает,
// нужно, чтобы было оповещение о подготовке нот и шел ползунок загрузки»): картка «Готуємо ноти…» з'являється одразу,
// смужка весь час іде вперед, рядки стають на сторінку в міру готовності, а «Відкрито» — коли ноти видно. Далі: правка
// міняє лише свій рядок, масштаб не ховає нот, гра починається; другий файл — у новому вікні, з ходом від першої миті, а
// посеред читання першого — замість нього; битий лишає попередні ноти.
//   npm run build && node scripts/open-big-check.mjs [<файл нот>]      (SHOTS=<папка> — знімки екрана)
import { _electron as electron } from "playwright-core"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const TMP = mkdtempSync(join(tmpdir(), "nota-big-"))
const SHOTS = process.env.SHOTS
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
/** Скільки сторінка може стояти (мс). На повільних машинах GitHub — більше. */
const FREEZE = Number(process.env.FREEZE ?? 260)

/** Оркестр: parts партій, bars тактів по вісім нот. */
function orchestra(title, parts, bars, seed) {
  let x = seed
  const rnd = (n) => (x = (x * 48271) % 2147483647) % n
  const steps = ["C", "D", "E", "F", "G", "A", "B"]
  const programs = [40, 41, 42, 73, 68, 71, 56, 57, 60, 0]
  return {
    nota: 1,
    meta: { title },
    parts: Array.from({ length: parts }, (_, p) => ({ id: `P${p + 1}`, name: `Партія ${p + 1}`, program: programs[p % programs.length], staves: [{ clef: p % 3 === 2 ? "F" : "G" }] })),
    measures: Array.from({ length: bars }, (_, m) => ({
      ...(m ? {} : { time: "4/4", key: 1 }),
      s: Array.from({ length: parts }, (_, p) => ({
        v: [Array.from({ length: 8 }, () => (rnd(9) ? { d: "8", n: [`${steps[rnd(7)]}${rnd(12) ? "" : "#"}${p % 3 === 2 ? 3 : 5}`] } : { d: "8", r: true }))],
      })),
    })),
  }
}
const given = process.argv[2] && resolve(process.argv[2])
const big = given ?? join(TMP, "велика.nota")
if (!given) writeFileSync(big, JSON.stringify(orchestra("Велика", 26, 60, 11)))
const other = join(TMP, "інша.nota")
writeFileSync(other, JSON.stringify(orchestra("Інша", 22, 40, 5)))

let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra !== "" ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}

let app
async function start(...files) {
  const userData = mkdtempSync(join(TMP, "user-"))
  writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
  app = await electron.launch({
    executablePath: join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
    // Вікно перевірки буває під іншими — кадри мають іти однаково.
    args: ["--no-sandbox", `--user-data-dir=${userData}`, "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", DESK, ...files],
    cwd: DESK,
    env: withSounds(),
  })
  // Стежимо за сторінкою з першого кадру: коли що видно, чи йде смужка, скільки стояв екран.
  await app.context().addInitScript(() => {
    const log = (globalThis.__log = [])
    const gaps = (globalThis.__gaps = [])
    // Доки редактора на сторінці немає, вона лише вантажиться — це не «завмерла».
    let last = NaN
    const frame = (t) => {
      // Час першого кадру (t) браузер інколи дає нульовим, хоч би малював його пізніше, — тож за годинником.
      const at = performance.now()
      if (at - last > 100) gaps.push([Math.round(last), Math.round(at - last)])
      last = document.querySelector(".nota-score") ? at : NaN
      const card = document.querySelector(".nota-preparing")
      const bar = card?.querySelector("[aria-hidden] > div")
      const seen = card ? Number(getComputedStyle(card).opacity) : 0
      const share = bar ? new DOMMatrix(getComputedStyle(bar).transform).a : null
      const box = document.querySelector(".nota-score [aria-busy]")
      log.push({
        t: Math.round(t),
        seen: Math.round(seen * 100) / 100,
        share: share === null ? null : Math.round(share * 10000) / 10000,
        text: card ? card.innerText.replace(/\s+/g, " ").trim() : "",
        rows: document.querySelectorAll(".nota-score .nota-page:not([hidden])").length,
        busy: box?.getAttribute("aria-busy") === "true",
        said: [...document.querySelectorAll("[role=status]")].map((e) => e.innerText).find((s) => /^(Відкрито|Не вдалося)/.test(s.trim())) ?? "",
      })
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  app.on("window", (w) => w.on("pageerror", (e) => errors.push(e.message)))
  const win = await app.firstWindow()
  win.on("pageerror", (e) => errors.push(e.message))
  await quiet()
  // Перше вікно відкрилось раніше за стеження — ще раз, спочатку (файл, з яким його запущено, воно прочитає знову).
  await win.reload()
  return win
}
const quiet = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true)))
const quit = () => app.evaluate(({ app }) => app.exit(0)).catch(() => {})
const errors = []
const menu = (label) =>
  app.evaluate(({ Menu }, label) => {
    const walk = (items) => {
      for (const i of items) {
        if (i.label === label) return i
        const r = i.submenu && walk(i.submenu.items)
        if (r) return r
      }
    }
    walk(Menu.getApplicationMenu().items).click()
  }, label)
const choose = (file) => app.evaluate(({ dialog }, f) => void (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), file)
/** Дочекатись, доки намальовано все; повертає записи кадрів від t0. */
async function whole(win, t0, title) {
  const end = Date.now() + 240_000
  for (;;) {
    const s = await win.evaluate((t0) => ({ last: globalThis.__log.at(-1), some: globalThis.__log.some((f) => f.t > t0 && f.busy), title: document.title }), t0)
    if (s.some && !s.last.busy && s.last.rows && (!title || s.last.said.includes(title))) break
    if (Date.now() > end) throw new Error(`ноти не намальовано: ${JSON.stringify(s)}`)
    await win.waitForTimeout(100)
  }
  // Картка ще мить доходить до кінця.
  await win.waitForTimeout(900)
  return win.evaluate((t0) => ({ log: globalThis.__log.filter((f) => f.t >= t0), gaps: globalThis.__gaps.filter((g) => g[0] + g[1] >= t0) }), t0)
}
const now = (win) => win.evaluate(() => performance.now())

process.on("uncaughtException", async (e) => {
  console.log("✗ збій перевірки:", e?.message ?? e)
  await app?.evaluate(({ app }) => app.exit(0)).catch(() => {})
  process.exit(1)
})

/** Як відкривалась велика партитура: спільне для меню й вікна, відкритого файлом. */
function judge(what, { log, gaps }, t0, name) {
  const at = (f) => (f ? f.t - Math.round(t0) : null)
  const card = log.find((f) => f.seen > 0.9)
  const firstRow = log.find((f) => f.rows > 0 && (!log[0].rows || f.busy) && /Малюємо/.test(f.text))
  const done = log.findLast((f) => f.busy)
  const said = log.find((f) => f.said.startsWith("Відкрито"))
  const during = log.filter((f) => f.t <= (done?.t ?? 0))
  console.log(`  ${what}: картка за ${at(card)} мс, перший рядок — ${at(firstRow)}, усе — ${at(done)}; рядків ${log.at(-1).rows}`)
  check(`${what}: картку «Готуємо ноти…» видно майже одразу`, card && at(card) < 700, `${at(card)} мс`)
  const texts = [...new Set(during.map((f) => f.text.replace(/\d+ ?%/, "").replace(/рядок \d+ з \d+/, "рядок N з M").trim()).filter(Boolean))]
  check(`${what}: сказано, що саме робиться`, texts.some((s) => /Розкладаємо ноти/.test(s)) && texts.some((s) => /Малюємо рядок/.test(s)), texts.join(" | "))
  // Смужка: лише вперед і ніколи не стоїть.
  const shares = during.filter((f) => f.seen > 0.5 && f.share !== null)
  const back = shares.filter((f, i) => i && f.share < shares[i - 1].share - 0.002)
  let still = 0
  let from = shares[0]
  for (const f of shares) {
    if (f.share > from.share + 0.0003) from = f
    else still = Math.max(still, f.t - from.t)
  }
  check(`${what}: смужка не вертається`, back.length === 0, back.slice(0, 3).map((f) => `${at(f)} мс: ${f.share}`).join(", "))
  check(`${what}: смужка не стоїть`, still < 500, `найдовше ${still} мс`)
  check(`${what}: до кінця смужка майже повна`, shares.length > 0 && shares.at(-1).share > 0.8, shares.at(-1)?.share)
  const after = log.find((f) => done && f.t > done.t + 700)
  check(`${what}: картка зникла`, after && after.seen === 0, after ? `${after.seen}` : "кадрів немає")
  const worst = gaps.reduce((m, g) => Math.max(m, g[1]), 0)
  check(`${what}: екран не завмирає`, worst <= FREEZE, `найдовше ${worst} мс${gaps.length ? `; понад 100 мс: ${gaps.map((g) => `${Math.round(g[0] - t0)}+${g[1]}`).join(", ")}` : ""}`)
  check(`${what}: «Відкрито» — коли ноти вже видно`, said && done && said.t >= done.t - 50 && said.said.includes(name), said ? `${at(said)} мс: ${said.said}` : "не сказано")
}

// ── З меню, у порожньому вікні ──
let win = await start()
await win.waitForSelector(".nota-score .nota-page", { timeout: 120_000 })
await win.waitForTimeout(1500)
await choose(big)
let t0 = await now(win)
await menu("Відкрити…")
if (SHOTS)
  for (const [k, ms] of [["1-початок", 500], ["2-далі", 900], ["3-рядки", 1600]]) {
    await win.waitForTimeout(ms)
    await win.screenshot({ path: join(SHOTS, `відкриття-${k}.png`) })
  }
judge("меню", await whole(win, t0, basename(big)), t0, basename(big))
if (SHOTS) await win.screenshot({ path: join(SHOTS, "відкрито.png") })

// ── Правка: лише свій рядок, решта — ті самі ──
await win.evaluate(() => document.querySelectorAll(".nota-score .nota-page").forEach((el) => (el.__was = true)))
const note = await win.evaluate(async () => {
  const g = document.querySelector(".nota-score g.note[data-id^=e], .nota-score g.chord[data-id^=e]")
  const h = g.querySelector(".notehead") ?? g
  h.scrollIntoView({ block: "center" })
  await new Promise((r) => setTimeout(r, 500))
  const r = h.getBoundingClientRect()
  return { id: g.getAttribute("data-id"), x: r.left + r.width / 2, y: r.top + r.height / 2 }
})
await win.mouse.click(note.x, note.y)
await win.waitForTimeout(400)
const picked = await win.evaluate(() => [...document.querySelectorAll(".nota-score .nota-sel")].map((e) => e.getAttribute("data-id")))
check("натиск вибирає ноту", picked.includes(note.id), `${note.id} — ${picked}`)
t0 = await now(win)
await win.keyboard.press("Delete")
let r = await whole(win, t0)
const kept = await win.evaluate(() => {
  const all = [...document.querySelectorAll(".nota-score .nota-page")]
  return { all: all.length, kept: all.filter((el) => el.__was).length, sel: document.querySelectorAll(".nota-score .nota-sel").length }
})
check("після правки незмінені рядки — ті самі", kept.kept >= kept.all - 2 && kept.kept < kept.all, `${kept.kept} з ${kept.all}`)
check("вибране лишається вибраним", kept.sel > 0)
console.log(`  правка: на екрані за ${r.log.findLast((f) => f.busy).t - Math.round(t0)} мс; екран стояв найдовше ${r.gaps.reduce((m, g) => Math.max(m, g[1]), 0)} мс`)
check("правка: ноти весь час на екрані", r.log.every((f) => f.rows > 0))
check("правка: екран не завмирає", r.gaps.every((g) => g[1] <= FREEZE), r.gaps.map((g) => g[1]).join(", "))

// ── Масштаб ──
t0 = await now(win)
await menu("Крупніше")
if (SHOTS) {
  await win.waitForTimeout(1500)
  await win.screenshot({ path: join(SHOTS, "масштаб.png") })
}
r = await whole(win, t0)
check("масштаб: ноти весь час на екрані", r.log.every((f) => f.rows > 0))
check("масштаб: хід видно", r.log.some((f) => f.seen > 0.9 && /Готуємо/.test(f.text)), r.log.find((f) => f.seen > 0.9)?.text ?? "картки не було")
check("масштаб: екран не завмирає", r.gaps.every((g) => g[1] <= FREEZE), r.gaps.map((g) => g[1]).join(", "))

// ── Гра одразу після відкриття ──
await win.click('button[aria-label="Грати"]')
await win.waitForSelector('button[aria-label="Грати"]', { state: "detached", timeout: 60_000 })
const lit = await win.waitForSelector(".nota-score .nota-play", { state: "attached", timeout: 60_000 }).then(() => true, () => false)
// Перше «Грати» у вікні: система відкриває звуковий пристрій (new AudioContext) — до пів секунди, і це не про ноти.
t0 = await now(win)
const place = () => win.evaluate(() => Number(document.querySelector('input[type=range][aria-label="Перемотати"]')?.value ?? NaN))
const p0 = await place()
await win.waitForTimeout(2000)
const p1 = await place()
check("гра йде, ноти, що звучать, світяться", lit && p1 - p0 > 1 && p1 - p0 < 4, `${p0} → ${p1}`)
const r2 = await win.evaluate((t0) => globalThis.__gaps.filter((g) => g[0] >= t0), t0)
check("гра: екран не завмирає", r2.every((g) => g[1] <= FREEZE), r2.map((g) => g[1]).join(", "))

// ── Ще один файл посеред гри — у новому вікні: хід видно з першої миті ──
await choose(other)
let opened = app.waitForEvent("window", { timeout: 30_000 })
await menu("Відкрити…")
const second = await opened
await quiet()
judge("нове вікно", await whole(second, 0, basename(other)), await second.evaluate(() => globalThis.__log.find((f) => f.busy || f.text)?.t ?? 0), basename(other))
check("нове вікно: підказок для порожніх нот немає", !(await second.evaluate(() => /З чого почати/.test(document.body.innerText))))
await quit()

// ── Передумали: другий файл, доки перший ще читається ──
win = await start()
await win.waitForSelector(".nota-score .nota-page", { timeout: 120_000 })
await win.waitForTimeout(1200)
await choose(big)
await menu("Відкрити…")
await win.waitForFunction(() => /Читаємо/.test(globalThis.__log.at(-1).text), null, { timeout: 20_000, polling: 20 }).catch(() => {})
await choose(other)
t0 = await now(win)
await menu("Відкрити…")
r = await whole(win, t0, basename(other))
await win.waitForTimeout(3000)
const last = await win.evaluate(() => ({ ...globalThis.__log.at(-1), said: globalThis.__log.map((f) => f.said).filter(Boolean).at(-1), name: document.querySelector(".nota-score .nota-page")?.textContent.match(/Партія \d+/)?.[0] ?? "" }))
check("два файли поспіль: лишився один, картки немає", !last.seen && !last.busy && last.rows > 0, JSON.stringify({ rows: last.rows, said: last.said }))
await quit()

// ── Несправний файл: ноти лишаються ──
win = await start()
await win.waitForSelector(".nota-score .nota-page", { timeout: 120_000 })
await win.waitForTimeout(1200)
const before = await win.evaluate(() => globalThis.__log.at(-1).rows)
const bad = join(TMP, "битий.musicxml")
writeFileSync(bad, "<score-partwise>".padEnd(60_000, " "))
await choose(bad)
t0 = await now(win)
await menu("Відкрити…")
await win.waitForFunction(() => /Не вдалося відкрити/.test(document.body.innerText), null, { timeout: 30_000 })
await win.waitForTimeout(1200)
const left = await win.evaluate(() => ({ ...globalThis.__log.at(-1), dim: getComputedStyle(document.querySelector(".nota-score [aria-busy]")).opacity }))
check("битий файл: сказано, картки немає, ноти на місці", !left.seen && left.rows === before && left.dim === "1", JSON.stringify(left))
await quit()

// ── Програма, запущена файлом ──
win = await start(big)
judge("запуск файлом", await whole(win, 0, basename(big)), await win.evaluate(() => globalThis.__log.find((f) => f.busy || f.text)?.t ?? 0), basename(big))
await quit()

check("помилок сторінки немає", !errors.length, errors.slice(0, 3).join(" | "))
rmSync(TMP, { recursive: true, force: true })
console.log(failed ? `Не гаразд: ${failed}` : "усе гаразд")
process.exit(failed ? 1 : 0)
