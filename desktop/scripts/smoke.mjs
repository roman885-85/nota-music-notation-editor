// Самоперевірка зібраної програми (Linux, віртуальний екран):
//   npm run build && xvfb-run -a node scripts/smoke.mjs
//   NOTA_APP=release/linux-unpacked/nota xvfb-run -a node scripts/smoke.mjs   (упакована)
//   Mac: NOTA_APP=release/mac-universal/Nota.app/Contents/MacOS/Nota node scripts/smoke.mjs
//   Windows: NOTA_APP=release/win-unpacked/Nota.exe node scripts/smoke.mjs
// Запускає Nota, набирає ноти, зберігає, відкриває MusicXML, вивантажує
// MusicXML / MIDI / PDF, «падає» й перевіряє, що незбережене повернулося,
// і закриває вікно з питанням «Зберегти зміни?». Вікна вибору файлів
// підмінено — усе пишеться в тимчасову теку.
// Звук: у самій програмі його немає — «Грати» пропонує завантажити інструменти, і програма качає їх зі справжньої
// бібліотеки на GitHub (випуск «library», tools/library), ~40 МБ. Докладно — library-check.mjs.
import { _electron as electron } from "playwright-core"
import { execSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const TMP = mkdtempSync(join(tmpdir(), "nota-smoke-"))
const userData = join(TMP, "user-data")
// Мова — українська (перевірка шукає пункти меню за назвами), незалежно від мови системи.
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}

const packaged = process.env.NOTA_APP
const mainLog = []
const launch = () =>
  electron.launch({
    executablePath: packaged || join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
    args: ["--no-sandbox", "--mute-audio", `--user-data-dir=${userData}`, ...(packaged ? [] : [DESK])],
    cwd: DESK,
    env: { ...process.env, NOTA_DEBUG: "1" },
  }).then((a) => {
    a.process().stdout?.on("data", (d) => mainLog.push(String(d).trim()))
    return a
  })

// Playwright зрідка губить зв'язок із головним процесом саме тоді, коли програма відкриває нове вікно (Mac Intel на
// GitHub, 23.11: «Execution context was destroyed» посеред очікування другого PDF). Читання (заголовки вікон) тоді
// повторюємо; дії (меню, збереження) — ні, щоб не виконати двічі. Не відновився за 8 спроб — перевірка падає, як і була.
const again = async (read) => {
  for (let i = 1; ; i++) {
    try {
      return await read()
    } catch (err) {
      if (i >= 8 || !/context was destroyed/i.test(String(err?.message ?? err))) throw err
      console.log(`  (зв'язок із головним процесом перервався — спроба ${i + 1})`)
      await new Promise((r) => setTimeout(r, 500))
    }
  }
}
const titles = (app) => again(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle())))
// Незбережене: на Mac — крапка в кнопці закриття вікна, деінде — «●» у заголовку.
const dirtyTitles = (app) =>
  again(() =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => (process.platform === "darwin" ? (w.isDocumentEdited() ? "● " : "") + w.getTitle() : w.getTitle())),
    ),
  )
const menu = (app, top, label) =>
  app.evaluate(({ Menu }, [top, label]) => {
    const walk = (items) => {
      for (const i of items) {
        if (i.label === label) return i
        const r = i.submenu && walk(i.submenu.items)
        if (r) return r
      }
    }
    const item = walk(Menu.getApplicationMenu().items.find((i) => i.label === top).submenu.items)
    if (!item) throw new Error(`немає пункту меню «${label}»`)
    item.click()
  }, [top, label])
const saveTo = (app, path) => app.evaluate(({ dialog }, p) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })), path)
const waitFile = async (path) => {
  for (let i = 0; i < 80 && !existsSync(path); i++) await new Promise((r) => setTimeout(r, 250))
  await new Promise((r) => setTimeout(r, 400))
  return existsSync(path) ? statSync(path).size : 0
}

const errors = []
let app = await launch()
let win = await app.firstWindow()
win.on("pageerror", (e) => errors.push(e.message))
await win.waitForSelector(".nota-score svg", { timeout: 90_000 })
check("вікно й ноти намальовано", true, (await titles(app)).join(", "))

// Набір нот і збереження
await win.evaluate(() => document.querySelector(".nota-score g.mRest, .nota-score g.rest")?.dispatchEvent(new MouseEvent("click", { bubbles: true })))
await win.keyboard.type("cdefgabc")
await win.waitForTimeout(600)
check("набір позначає незбережене", (await dirtyTitles(app))[0].startsWith("●"))
const saved = join(TMP, "проба.nota")
await saveTo(app, saved)
await menu(app, "Файл", "Зберегти")
const savedSize = await waitFile(saved)
check("збережено в .nota", savedSize > 200 && JSON.parse(readFileSync(saved, "utf8")).measures?.length > 0, `${savedSize} Б`)
check("заголовок — назва файлу", (await titles(app))[0] === "проба.nota — Nota")

// Вивантаження
for (const [label, name, magic] of [
  ["MusicXML (MuseScore, Finale, Sibelius)…", "проба.musicxml", "<?xml"],
  ["MIDI…", "проба.mid", "MThd"],
  ["Зберегти PDF…", "проба.pdf", "%PDF"],
]) {
  const out = join(TMP, name)
  await saveTo(app, out)
  await menu(app, "Файл", label)
  const size = await waitFile(out)
  check(`вивантаження ${name}`, size > 0 && readFileSync(out).subarray(0, 5).toString().startsWith(magic), `${size} Б`)
}

// Паузи (23.11, скарга власника: «паузу неможливо видалити чи додати»): «0» на виділеній ноті — пауза; Delete на
// паузі на початку першого такту, коли там мовчать усі голоси, — перший такт стає затактом, коротшим на цю паузу,
// з підказкою. Стан — з самого документа (збереження в .nota).
const notaNow = async () => {
  await saveTo(app, saved)
  await menu(app, "Файл", "Зберегти")
  await win.waitForTimeout(700)
  return JSON.parse(readFileSync(saved, "utf8"))
}
const clickFirst = (sel) => win.evaluate((sel) => document.querySelector(`.nota-score ${sel}`)?.dispatchEvent(new MouseEvent("click", { bubbles: true })), sel)
await win.keyboard.press("Escape")
await clickFirst("g.note")
await win.keyboard.press("0")
await win.waitForTimeout(500)
const afterRest = await notaNow()
const first = afterRest.measures[0].s[0].v[0][0]
check("«0» на ноті — пауза", !!first?.r, JSON.stringify(first))
await win.keyboard.press("Escape")
await clickFirst("g.rest")
await win.keyboard.press("Delete")
await win.waitForTimeout(600)
const toastText = await win.evaluate(() => [...document.querySelectorAll("div")].map((d) => d.textContent ?? "").find((t) => /затакт/.test(t) && t.length < 120) ?? "")
const afterDel = await notaNow()
const m0 = afterDel.measures[0]
check("Delete на паузі на початку — перший такт став затактом", !!m0.pickup && !m0.s[0].v[0][0]?.r && !!toastText, `${JSON.stringify(m0.s[0].v[0]).slice(0, 120)} | підказка: «${toastText}»`)

// Відкрити MusicXML: у вікні вже є файл — має відкритися нове вікно
const xml = join(TMP, "інший.musicxml")
writeFileSync(xml, readFileSync(join(TMP, "проба.musicxml")))
await app.evaluate(({ dialog }, p) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })), xml)
await menu(app, "Файл", "Відкрити…")
// нове вікно вантажиться секунду-кілька (в упакованій програмі й на зайнятій машині — довше): чекаємо, поки воно
// стане вікном файлу, — інакше наступна команда меню піде в ще не готове вікно й загубиться
let second = false
for (let i = 0; i < 80 && !second; i++) {
  await win.waitForTimeout(250)
  second = (await titles(app)).some((t) => t.startsWith("інший.musicxml"))
}
check("друге вікно для іншого файлу", second, (await titles(app)).join(" | "))

// Точне читання PDF за набором (src/main/scan.ts): ноти з PDF — без інтернету й доповнень, як у сканера сайту.
// Векторний (CorelDRAW) і шрифтові (Finale) PDF із нот сайту церкви; усі «чисті» — програма не має нічого питати.
// Спитала б «як розпізнати» — точне читання не спрацювало. Числа тактів і складів — з еталонів сканера сайту.
// У третьому текст куплетів набрано невкладеним Times New Roman: з шрифтами URW (як у сканера сайту) знаки повтору
// читаються «||:» і «:||», з іншими шрифтами — «: | |» і «: ||» (lib/nota/scan/urw.ts).
await app.evaluate(({ dialog }) => {
  globalThis.__asked = []
  dialog.showMessageBox = async (a, b) => {
    // рахуються лише питання про розпізнавання (пропозиція нових доповнень із сайту — не про це)
    const message = (b ?? a)?.message ?? ""
    if (/розпізна|набору PDF/i.test(message)) globalThis.__asked.push(message)
    return { response: 2, checkboxChecked: false }
  }
})
for (const [pdf, bars, syllables, verses] of [
  ["nb-trudnaya-doroha.pdf", 8, 132],
  ["nb-prohodyat-blahodatnye-hoda.pdf", 20, 40],
  ["nb-uchytel-moy-ne-ostavlyay-menya-2.pdf", 10, 47, ["||:И лишь с Тобой могу я устоять", "В борьбе с волнами жизненного моря.:||"]],
]) {
  const p = join(TMP, pdf)
  writeFileSync(p, readFileSync(join(DESK, "test", pdf)))
  await app.evaluate(({ dialog }, p) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })), p)
  await menu(app, "Файл", "Відкрити…")
  // перше точне читання вантажить словники (на Mac ~5 с, на раннерах GitHub — довше)
  let opened = false
  for (let i = 0; i < 180 && !opened; i++) {
    await new Promise((r) => setTimeout(r, 250))
    opened = (await titles(app)).some((t) => t.startsWith(pdf.replace(/\.pdf$/, "")))
  }
  const asked = await app.evaluate(() => globalThis.__asked.splice(0))
  const out = join(TMP, pdf.replace(/\.pdf$/, ".musicxml"))
  await saveTo(app, out)
  await menu(app, "Файл", "MusicXML (MuseScore, Finale, Sibelius)…")
  const size = await waitFile(out)
  const xml = size ? readFileSync(out, "utf8") : ""
  const nBars = (xml.match(/<measure\b/g) ?? []).length
  const nSyl = (xml.match(/<lyric\b/g) ?? []).length
  // текст куплетів — у документі (.nota), не в MusicXML
  let versesOk = true
  let versesNote = ""
  if (verses) {
    const nota = join(TMP, pdf.replace(/\.pdf$/, ".nota"))
    await saveTo(app, nota)
    await menu(app, "Файл", "Зберегти як…")
    const vs = (await waitFile(nota)) ? String(JSON.parse(readFileSync(nota, "utf8")).meta?.versesText ?? "") : ""
    const lines = vs.split("\n")
    const missing = verses.filter((v) => !lines.includes(v))
    versesOk = !missing.length && !/\| \||: :/.test(vs)
    versesNote = `, куплети: ${versesOk ? "як у сканера сайту" : `немає ${JSON.stringify(missing)} у ${JSON.stringify(vs.slice(0, 300))}`}`
  }
  check(`PDF за набором: ${pdf}`, opened && !asked.length && nBars === bars && nSyl === syllables && versesOk, `тактів ${nBars} з ${bars}, складів ${nSyl} з ${syllables}${versesNote}${asked.length ? `, спитала: ${asked.join("; ")}` : ""} | ${(await titles(app)).join(" | ")}`)
}

// Звук: партії пікколо, фагота, струнних і голосу. Записів на комп'ютері ще немає — «Грати» пропонує завантажити саме їх;
// завантажилось — грає само (банки додаються в синтезатор по одному; разом вони колись «вішали» програвач).
const sound = join(TMP, "звук.musicxml")
const parts = [["Piccolo", 73, "C", 5], ["Bassoon", 71, "G", 3], ["Strings", 49, "C", 4], ["Solo Voice", 86, "E", 5]]
const sets = ["base", "piccolo", "bassoon", "strings", "voice"]
writeFileSync(
  sound,
  `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><part-list>${parts
    .map(([n, p], i) => `<score-part id="P${i}"><part-name>${n}</part-name><midi-instrument id="P${i}-I"><midi-program>${p}</midi-program></midi-instrument></score-part>`)
    .join("")}</part-list>${parts
    .map(([, , step, oct], i) => `<part id="P${i}"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><note><pitch><step>${step}</step><octave>${oct}</octave></pitch><duration>4</duration><type>whole</type></note></measure></part>`)
    .join("")}</score-partwise>`,
)
await app.evaluate(({ dialog }, p) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })), sound)
const soundWin = app.waitForEvent("window")
await menu(app, "Файл", "Відкрити…")
const sw = await soundWin
sw.on("pageerror", (e) => errors.push(e.message))
await sw.waitForSelector(".nota-score svg", { timeout: 60_000 })
const ready = await sw.evaluate(() => window.nota.sounds())
check("звук: у самій програмі записів немає — усі в бібліотеці", !ready.overlays.length && !ready.live.some((l) => l.here) && ready.items.length > 40, `наборів у бібліотеці ${ready.items.length}`)
await sw.click('button[aria-label="Грати"]')
const card = sw.locator(".nota-missing")
await card.waitFor({ timeout: 20_000 })
const offered = (await card.innerText()).replace(/\s+/g, " ")
const titleOf = (id) => ready.items.find((i) => i.id === id)?.title.uk ?? id
check("звук: «Грати» пропонує завантажити саме ці інструменти", sets.every((id) => offered.includes(titleOf(id))), offered)
await card.getByRole("button", { name: /^Завантажити/ }).click()
// Кнопка «Грати» стала «Пауза» (саму «Пауза» шукати не можна: так зветься й кнопка набору паузи).
const played = await sw.waitForSelector('button[aria-label="Грати"]', { state: "detached", timeout: 240_000 }).then(() => true, () => false)
check("звук: завантажено з бібліотеки, і чотири живі інструменти заграли", played, played ? "" : (await card.innerText().catch(() => "підказки немає")).replace(/\s+/g, " "))
// Кожен завантажений запис справді відкривається сторінкою — перші байти файла.
const files = await sw.evaluate(async () => {
  const s = await window.nota.sounds()
  const urls = [...new Set([...s.overlays, ...s.live.filter((l) => l.here)].map((x) => x.url))]
  const bad = []
  for (const url of urls) {
    const res = await fetch(url)
    const reader = res.body?.getReader()
    const first = (await reader?.read())?.value
    await reader?.cancel()
    const head = String.fromCharCode(...(first?.subarray(0, 4) ?? []))
    if (!res.ok || head !== (url.endsWith(".nlp") ? "NLP1" : "RIFF")) bad.push(`${url} (${res.status}, ${head})`)
  }
  return { count: urls.length, bad, installed: s.items.filter((i) => i.installed).map((i) => i.id) }
})
check("звук: завантажені файли відкриваються", files.count >= 6 && !files.bad.length && sets.every((id) => files.installed.includes(id)), files.bad.length ? files.bad.slice(0, 5).join(", ") : `${files.count} файлів; ${files.installed.join(", ")}`)
await sw.click('button[aria-label="Стоп"]').catch(() => {})
await sw.close()

// Збій: незбережене має повернутися після перезапуску
await win.bringToFront()
await win.evaluate(() => document.querySelector(".nota-score g.note")?.dispatchEvent(new MouseEvent("click", { bubbles: true })))
await win.keyboard.press("ArrowUp")
await win.waitForTimeout(2600)
check("запасна копія записана", readdirSync(join(userData, "recovery")).length > 0)
const beforeKill = readdirSync(join(userData, "recovery"))
// «Збій»: уся програма зникає разом із дочірніми процесами (на Windows їх треба вбити окремо —
// інакше новий запуск думає, що програма ще відкрита).
const pid = app.process().pid
if (process.platform === "win32") execSync(`taskkill /pid ${pid} /T /F`, { stdio: "ignore" })
else app.process().kill("SIGKILL")
await new Promise((r) => setTimeout(r, 2500))
for (let attempt = 1; ; attempt++) {
  try {
    app = await launch()
    break
  } catch (err) {
    if (attempt >= 4) throw err
    await new Promise((r) => setTimeout(r, 3000))
  }
}
win = await app.firstWindow()
win.on("pageerror", (e) => errors.push(e.message))
await win.waitForSelector(".nota-score svg", { timeout: 90_000 })
await win.waitForTimeout(1200)
check("після збою ноти відновлено", (await dirtyTitles(app)).some((t) => t.startsWith("● проба.nota")), (await dirtyTitles(app)).join(" | "))

// Закриття «брудного» вікна: «Не зберігати»
const beforeClose = readdirSync(join(userData, "recovery"))
await app.evaluate(({ dialog }) => (dialog.showMessageBoxSync = () => 1))
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.close()))
await new Promise((r) => setTimeout(r, 1500))
check("вікна закрито без збереження", (await titles(app).catch(() => [])).length === 0)
for (let i = 0; i < 20 && readdirSync(join(userData, "recovery")).length; i++) await new Promise((r) => setTimeout(r, 250))
const left = readdirSync(join(userData, "recovery"))
const describe = (f) => {
  try {
    const j = JSON.parse(readFileSync(join(userData, "recovery", f), "utf8"))
    return `${f}: path=${j.path}, ${((Date.now() - j.at) / 1000).toFixed(1)} с тому`
  } catch (e) {
    return `${f}: ${e.message}`
  }
}
check(
  "запасні копії прибрано",
  left.length === 0,
  `${left.map(describe).join("; ")} | до збою: ${beforeKill.join(", ")} | до закриття: ${beforeClose.join(", ")} | ${mainLog.filter((l) => l.includes("[nota]")).join(" / ")}`,
)
check("без помилок сторінки", errors.length === 0, errors.join("; "))

await app.close().catch(() => {})
rmSync(TMP, { recursive: true, force: true })
console.log(failed ? `Не пройдено: ${failed}` : "Усе гаразд")
process.exit(failed ? 1 : 0)
