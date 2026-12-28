// Сама перевірка оновлень (desktop/src/main/update-policy.ts) у незібраній програмі з пробним сайтом: власник 25.11 —
// «nota не обновилась в программах» (до 1.0.21 — лише під час запуску й раз на 20 год). Перевіряє: під час запуску
// програма питає сайт і показує нову версію; поки відкрита — питає знову (тут — кожні 3 с замість 3 год); після
// «Пізніше» сама про ту саму версію не питає, з меню «Перевірити оновлення…» — питає; «Пропустити цю версію» — теж.
// Довгий опис випуску (кілька екранів) у вікні-питанні — лише коротка частина. Доповнення — library-check.mjs.
//   npm run build && node scripts/update-check.mjs
import { _electron as electron } from "playwright-core"
import { createServer } from "node:http"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const TMP = mkdtempSync(join(tmpdir(), "nota-update-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
// Минула перевірка — дві години тому: під час запуску програма має спитати сайт.
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true, lastUpdateCheck: Date.now() - 2 * 3600_000, lastAddonCheck: Date.now() }))

const NOTES = `Коротко: пробна **версія**,\nперенесений рядок.\n\n- перший пункт\n\n### Докладно\n\n${"- дуже довгий опис\n".repeat(400)}`

// Пробний сайт: нова версія без файлів (незібрана програма сама себе не ставить — питання «Завантажити / Пізніше / Пропустити»).
let hits = 0
const server = createServer((req, res) => {
  if (req.url?.startsWith("/api/nota-desktop/latest")) {
    hits++
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ version: "9.9.9", notes: NOTES, page: "https://baptist.com.ua/notes/desktop" }))
    return
  }
  res.writeHead(404)
  res.end()
})
await new Promise((r) => server.listen(0, "127.0.0.1", r))
const site = `http://127.0.0.1:${server.address().port}`

const app = await electron.launch({
  executablePath: join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
  args: ["--no-sandbox", `--user-data-dir=${userData}`, DESK],
  cwd: DESK,
  env: { ...process.env, NOTA_SITE: site, NOTA_LIBRARY: `${site}/library`, NOTA_UPDATE_CHECK: "1", NOTA_UPDATE_EVERY_MS: "3000", NOTA_UPDATE_GAP_MS: "0" },
})
process.on("uncaughtException", async (e) => {
  console.log("✗ збій перевірки:", e?.message ?? e)
  await app.close().catch(() => {})
  server.close()
  process.exit(1)
})
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}
// Вікна-питання програми: записуємо й відповідаємо «Пізніше» (1), доки не скажемо інше.
await app.evaluate(({ dialog }) => {
  globalThis.__asked = []
  globalThis.__answer = 1
  const fake = async (...args) => {
    const o = args.find((a) => a && typeof a === "object" && "message" in a)
    globalThis.__asked.push(String(o?.message ?? ""))
    globalThis.__detail = String(o?.detail ?? "")
    return { response: globalThis.__answer, checkboxChecked: false }
  }
  dialog.showMessageBox = fake
})
const asked = () => app.evaluate(() => globalThis.__asked.filter((m) => /нова версія Nota/.test(m)).length)
const answer = (n) => app.evaluate((_, n) => (globalThis.__answer = n), n)
const settings = () => JSON.parse(readFileSync(join(userData, "settings.json"), "utf8"))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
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

const win = await app.firstWindow()
await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
// Перевірка — за 8 с після запуску.
for (let k = 0; k < 40 && (await asked()) === 0; k++) await wait(500)
check("під час запуску програма спитала сайт і показала нову версію", (await asked()) === 1, `питань ${await asked()}, звернень ${hits}`)
const detail = await app.evaluate(() => globalThis.__detail)
check("у питанні — коротка частина опису, без розмітки й рваних рядків", detail.includes("Коротко: пробна версія, перенесений рядок.\n\n- перший пункт") && !detail.includes("Докладно") && detail.length < 400, `${detail.length} знаків`)
const s1 = settings()
check("«Пізніше» запам'ятовано (версія й час)", s1.laterVersion === "9.9.9" && s1.laterAt > Date.now() - 60_000, JSON.stringify({ laterVersion: s1.laterVersion, laterAt: s1.laterAt }))
const before = hits
await wait(7000)
check("поки відкрита — питає сайт знову (тут кожні 3 с)", hits >= before + 2, `звернень було ${before}, стало ${hits}`)
check("після «Пізніше» сама про ту саму версію не питає", (await asked()) === 1, `питань ${await asked()}`)
// З меню — питає завжди. Тепер — «Пропустити цю версію».
await answer(2)
const isMac = process.platform === "darwin"
await menu(isMac ? "Nota" : "Довідка", "Перевірити оновлення…")
for (let k = 0; k < 20 && (await asked()) < 2; k++) await wait(300)
check("з меню «Перевірити оновлення…» — питає, хоч і «Пізніше»", (await asked()) === 2, `питань ${await asked()}`)
await wait(400)
check("«Пропустити цю версію» запам'ятовано", settings().skipVersion === "9.9.9", String(settings().skipVersion))
await answer(1)
await wait(7000)
check("пропущену версію сама більше не пропонує", (await asked()) === 2, `питань ${await asked()}`)
check("остання перевірка записана", Date.now() - (settings().lastUpdateCheck ?? 0) < 10_000)

await app.close()
server.close()
console.log(failed ? `НЕ ГАРАЗД: ${failed}` : "усе гаразд")
process.exit(failed ? 1 : 0)
