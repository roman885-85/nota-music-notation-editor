// Бібліотека інструментів у незібраній програмі (власник 28.12: «все библиотеки инструментов загружаются в дополнениях
// без сборки приложения», «все встроенные… звуки убрать и перенести их в библиотеку для загрузки»). Бібліотека й сайт —
// пробні, на цьому комп'ютері (test-env.mjs), файли — справжні, з репозиторію.
//
//  - порожня програма: під час першого запуску відкривається «Доповнення»; набрана нота питає про записи один раз;
//    «Грати» пропонує саме те, чого бракує, і грає, щойно завантажилось; схожим синтезатором мовчки не грає;
//  - обрив, недоступний GitHub (сайт — запас), скасування, видалення;
//  - записи, завантажені попередніми версіями: такі самі файли не качаються вдруге, старі грають, доки не оновлено;
//  - новий каталог: програма сама каже про оновлення й нові інструменти, і новий інструмент — якого немає в її коді —
//    з'являється у «Доповненнях» і в списку інструментів без нової версії програми.
//
//   npm run build && node scripts/library-check.mjs [тека для знімків]
import { _electron as electron } from "playwright-core"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { libraryCatalog, REPO, startLibrary } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const TMP = mkdtempSync(join(tmpdir(), "nota-library-"))
const SHOTS = process.argv[2]
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}
const catalog = libraryCatalog()
const item = (id) => catalog.items.find((i) => i.id === id)
const lib = await startLibrary()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function start(name, { settings = {}, state = null, files = [], env = {} } = {}) {
  const userData = join(TMP, name)
  const sounds = join(userData, "addons", "sounds")
  mkdirSync(sounds, { recursive: true })
  writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], ...settings }))
  if (state) writeFileSync(join(userData, "addons", "state.json"), JSON.stringify(state))
  for (const [from, to] of files) copyFileSync(from, join(sounds, to))
  const app = await electron.launch({
    executablePath: join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
    args: ["--no-sandbox", "--mute-audio", `--user-data-dir=${userData}`, DESK],
    cwd: DESK,
    env: { ...process.env, NOTA_DEBUG: "1", NOTA_LIBRARY: lib.library, NOTA_SITE: lib.site, NOTA_SOUNDS: "", ...env },
  })
  const win = await app.firstWindow()
  const errors = []
  win.on("pageerror", (e) => errors.push(e.message))
  await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
  await win.setViewportSize({ width: 1280, height: 860 }).catch(() => {})
  const card = win.locator(".nota-missing")
  const dialog = win.getByRole("dialog", { name: "Доповнення" })
  return {
    app, win, errors, card, dialog, sounds, userData,
    shot: async (n) => SHOTS && (await win.screenshot({ path: join(SHOTS, `${name}-${n}.png`) })),
    here: () => readdirSync(sounds).filter((f) => !f.endsWith(".part")).sort(),
    // Кнопка «Грати» стала «Пауза» (саму «Пауза» шукати не можна: так зветься й кнопка набору ♩-паузи).
    playing: (ms = 30_000) => win.waitForSelector('button[aria-label="Грати"]', { state: "detached", timeout: ms }).then(() => true, () => false),
    list: async () => (await win.evaluate(() => window.nota.addons.list())).addons,
    state: () => win.evaluate(() => window.nota.sounds()),
    menu: (label) =>
      app.evaluate(({ Menu }, label) => {
        const walk = (items) => {
          for (const i of items) {
            if (i.label === label) return i
            const r = i.submenu && walk(i.submenu.items)
            if (r) return r
          }
        }
        walk(Menu.getApplicationMenu().items).click()
      }, label),
    close: () => app.evaluate(({ app }) => app.exit(0)).catch(() => {}),
  }
}
process.on("uncaughtException", (e) => {
  console.log("✗ збій перевірки:", e?.stack ?? e)
  process.exit(1)
})

/** Лише один розділ — ONLY=нова, стара чи каталог (коли правиш саме його). */
const run = (name) => !process.env.ONLY || process.env.ONLY === name

// ── Порожня програма ────────────────────────────────────────────────────────
if (run("нова")) {
  const n = await start("нова")
  const { win, card, dialog } = n
  const play = win.locator('button[aria-label="Грати"]').first()
  await dialog.waitFor({ timeout: 20_000 })
  check("перший запуск: відкрито «Доповнення»", true)
  await win.getByText("Дивимося, що є…").waitFor({ state: "detached", timeout: 30_000 }).catch(() => {})
  await n.shot("1-доповнення")
  const rows = dialog.locator('li[data-addon^="sounds:"]')
  check("у вікні — всі набори каталогу", (await rows.count()) === catalog.items.length, `${await rows.count()} з ${catalog.items.length}`)
  check("позначено лише основний набір", (await dialog.locator('li[data-addon] input:checked').count()) === 1 && (await dialog.locator('li[data-addon="sounds:base"] input:checked').count()) === 1)
  check("нічого не качалося без вибору", !n.here().length && !lib.asked.some((u) => /\.(sf3|nlp|wav)$/.test(u)), lib.asked.join(" "))
  await dialog.locator("ul").last().scrollIntoViewIfNeeded()
  await n.shot("2-доповнення-низ")
  await win.keyboard.press("Escape")
  await dialog.waitFor({ state: "detached" })

  // Набрана нота: невелика підказка внизу, один раз; кнопки редактора вона не закриває.
  await win.evaluate(() => document.querySelector(".nota-score g.mRest, .nota-score g.rest")?.dispatchEvent(new MouseEvent("click", { bubbles: true })))
  await win.keyboard.type("c")
  await card.waitFor({ timeout: 10_000 })
  const hint = (await card.innerText()).replace(/\s+/g, " ")
  check("набрана нота: запропоновано завантажити", hint.includes("Нот поки не чути") && hint.includes("Завантажити"), hint)
  const under = await win.evaluate(() => {
    const c = document.querySelector(".nota-missing").getBoundingClientRect()
    return [...document.querySelectorAll(".nota-tool")].filter((b) => {
      const r = b.getBoundingClientRect()
      return r.width && r.left < c.right && r.right > c.left && r.top < c.bottom && r.bottom > c.top
    }).length
  })
  check("підказка не закриває кнопок редактора", under === 0, `під нею кнопок: ${under}`)
  await n.shot("3-нота")
  await card.getByRole("button", { name: "Закрити" }).click()
  await win.keyboard.type("def")
  await wait(500)
  check("закрили — далі набирається без запитань", !(await card.count()))

  await play.click()
  await card.waitFor({ timeout: 10_000 })
  // Нові ноти — хор на чотири голоси.
  check("«Грати» — просить завантажити саме потрібне, а не грає синтезатором", (await card.innerText()).includes("Хор: мішаний") && (await play.count()) === 1 && !(await card.getByRole("button", { name: "Грати запасними звуками" }).count()))
  lib.how.speed = 6e6
  await card.getByRole("button", { name: /^Завантажити/ }).click()
  await card.getByRole("progressbar").waitFor({ timeout: 10_000 })
  await wait(2500)
  await n.shot("4-завантаження")
  check("видно, скільки завантажено", /Завантажуємо інструменти… \d+%/.test(await card.innerText()), (await card.innerText()).replace(/\s+/g, " "))
  lib.how.speed = 0
  check("завантажилось — і заграло саме", await n.playing(90_000))
  const want = [...item("base").files, ...item("choir").files].map((f) => f.name).sort()
  check("завантажено лише потрібне", JSON.stringify(n.here()) === JSON.stringify(want), n.here().join(", "))
  check("підказка зникла", !(await card.count()))
  await n.shot("5-грає")

  // Посеред гри вибрали інструмент, якого немає.
  const picker = win.locator('button[aria-haspopup="dialog"][aria-label^="Інструмент"]').first()
  await picker.scrollIntoViewIfNeeded()
  await picker.click()
  const pick = win.getByRole("dialog").last()
  await pick.getByRole("tab", { name: /Дерев|Дух/ }).first().click()
  const flute = pick.locator("button[aria-pressed]").filter({ hasText: /^Флейта/ }).first()
  check("у списку видно, що ще не завантажено", (await flute.innerText()).includes("ще не завантажено"), (await flute.innerText()).replace(/\s+/g, " "))
  await n.shot("6-вибір")
  await flute.click()
  await card.waitFor({ timeout: 10_000 })
  check("гра стала й чекає на інструмент", (await play.count()) === 1 && (await card.innerText()).includes("Флейта"), (await card.innerText()).replace(/\s+/g, " "))
  await n.shot("7-посеред-гри")
  await card.getByRole("button", { name: "Грати запасними звуками" }).click()
  check("«Грати запасними звуками» — грає далі", await n.playing())
  await win.locator('button[aria-label="Стоп"]').first().click()

  // Із вікна «Доповнення»: обрив посередині — докачується з того самого місця.
  lib.how.break = 2e6
  await n.menu("Доповнення…")
  await dialog.waitFor()
  const row = dialog.locator('li[data-addon="sounds:flute"]')
  await row.waitFor()
  await row.locator("input").check()
  await dialog.getByRole("button", { name: "Завантажити вибране" }).click()
  await dialog.getByText("Готово: завантажено й встановлено.").waitFor({ timeout: 60_000 })
  lib.how.break = 0
  const again = lib.asked.filter((u) => u.includes("nota-live-flute")).length
  check("обрив посередині — докачано й звірено", again >= 2 && item("flute").files.every((f) => n.here().includes(f.name)), `звернень по файл ${again}`)
  await n.shot("8-готово")
  await win.keyboard.press("Escape")
  await dialog.waitFor({ state: "detached" })
  await play.click()
  check("грає вже флейтою", (await n.playing()) && (await n.state()).live.some((l) => l.program === 73 && l.here))
  await win.locator('button[aria-label="Стоп"]').first().click()

  // GitHub недоступний — ті самі файли дає сайт; не відповідає ніхто — чесно сказано.
  lib.how.down = ["library"]
  const viaSite = await win.evaluate(() => window.nota.addons.install(["sounds:oboe"]))
  check("GitHub недоступний — ті самі файли дав сайт", !viaSite[0]?.error && item("oboe").files.every((f) => n.here().includes(f.name)) && lib.asked.some((u) => u.startsWith("/site/soundfonts/nota-oboe")), JSON.stringify(viaSite))
  lib.how.down = ["library", "site"]
  const nobody = await win.evaluate(() => window.nota.addons.install(["sounds:horn"]))
  check("не відповідає ніхто — помилка, а не «встановлено»", !!nobody[0]?.error && !n.here().some((f) => /horn/.test(f)), JSON.stringify(nobody))
  lib.how.down = []
  // Скасування: те, що вже завантажилось, лишається; недокачане прибрано.
  lib.how.speed = 3e6
  await n.menu("Доповнення…")
  await dialog.waitFor()
  await dialog.locator('li[data-addon="sounds:violin"] input').check()
  await dialog.locator('li[data-addon="sounds:piccolo"] input').check()
  await dialog.getByRole("button", { name: "Завантажити вибране" }).click()
  await wait(2500)
  await n.shot("9-хід")
  await dialog.getByRole("button", { name: "Скасувати" }).click()
  await dialog.locator('li[data-addon="sounds:violin"]').getByText("Скасовано").waitFor({ timeout: 10_000 })
  const after = await n.list()
  check("скасовано: готове лишилось, недокачане — ні", !!after.find((a) => a.id === "sounds:piccolo")?.installed && !after.find((a) => a.id === "sounds:violin")?.installed, JSON.stringify(after.filter((a) => /piccolo|violin/.test(a.id)).map((a) => [a.id, a.installed])))
  lib.how.speed = 0
  // Скрипка й струнний оркестр грають тими самими записами: разом кожен файл качається раз, а видалили скрипку — оркестр
  // грає далі.
  const pair = ["sounds:violin", "sounds:strings"]
  const needs = (await n.list()).filter((a) => pair.includes(a.id)).map((a) => a.need)
  const size = (need) => Object.values(need).reduce((a, b) => a + b, 0)
  const once = size(Object.assign({}, ...needs))
  const from = lib.asked.length
  for (const id of pair) await dialog.locator(`li[data-addon="${id}"] input`).check()
  const footer = (await dialog.getByText(/Вибрано: завантажити/).innerText()).replace(/\s+/g, " ")
  const said = Number(/завантажити ([\d,]+)/.exec(footer)?.[1].replace(",", "."))
  check("спільні записи — в розмірі раз", Math.abs(said - once / 2 ** 20) <= 1 && once < size(needs[0]) + size(needs[1]) - 1e6, footer)
  await dialog.getByRole("button", { name: "Завантажити вибране" }).click()
  await dialog.getByText("Готово: завантажено й встановлено.").waitFor({ timeout: 60_000 })
  const asked = lib.asked.slice(from).filter((u) => /\.(sf3|nlp)$/.test(u))
  check("…і качаються раз", asked.length === new Set(asked).size && asked.some((u) => u.includes("nota-live-violin")), asked.join(" "))
  const live = async () => (await n.state()).live.filter((l) => l.here).map((l) => l.program)
  const playable = await live()
  check("грають обоє", [40, 48, 49].every((p) => playable.includes(p)), playable.join(" "))
  await dialog.locator('li[data-addon="sounds:violin"]').getByRole("button", { name: /Видалити/ }).click()
  await wait(1200)
  check("видалили скрипку — оркестр грає далі, її власних файлів немає", (await live()).includes(48) && !(await live()).includes(40) && n.here().includes("nota-live-violin-v1.nlp") && !n.here().some((f) => /^nota-violin/.test(f)), n.here().join(", "))
  // Видалення.
  await dialog.locator('li[data-addon="sounds:flute"]').getByRole("button", { name: /Видалити/ }).click()
  await wait(1200)
  check("видалено: файлів немає, інструмент знову «не завантажено»", !n.here().some((f) => /flute/.test(f)) && !(await n.state()).overlays.some((o) => o.program === 73), n.here().join(", "))
  await win.keyboard.press("Escape")
  check("без помилок сторінки", !n.errors.length, n.errors.join(" | "))
  await n.close()
}

// ── Записи попередніх версій програми ───────────────────────────────────────
if (run("стара")) {
  const organ = item("organ").files[0]
  const piccolo = item("piccolo").files[0]
  const state = {
    sounds: {
      organ: { files: { [organ.name]: organ.sha256 }, overlays: item("organ").overlays.map(({ program, file }) => ({ program, file })) },
      bells: { files: { "nota-piano-v2.sf3": "0".repeat(64), [piccolo.name]: piccolo.sha256 }, overlays: [{ program: 0, file: "nota-piano-v2.sf3" }, { program: 72, file: piccolo.name }] },
    },
    known: ["sounds:organ", "sounds:bells"],
  }
  const pub = join(REPO, "public/soundfonts")
  // «Старий рояль» — будь-який справжній банк під старою назвою.
  const n = await start("стара", { settings: { addonsOffered: true }, state, files: [[join(pub, organ.name), organ.name], [join(pub, piccolo.name), "nota-piano-v2.sf3"], [join(pub, piccolo.name), piccolo.name]] })
  await n.dialog.waitFor({ timeout: 20_000 })
  check("після оновлення з версії зі звуками — теж відкрито «Доповнення»", true)
  await n.win.getByText("Дивимося, що є…").waitFor({ state: "detached", timeout: 30_000 }).catch(() => {})
  await n.shot("1-доповнення")
  const before = await n.list()
  const get = (l, id) => l.find((a) => a.id === id)
  check("такі самі файли — вже встановлені, без завантаження", get(before, "sounds:organ")?.installed && get(before, "sounds:piccolo")?.installed && !get(before, "sounds:organ").update)
  check("рояль: на комп'ютері старіший запис — «є оновлення»", get(before, "sounds:piano")?.update && !get(before, "sounds:piano").installed && get(before, "old:bells")?.installed)
  check("доки не оновлено — грає старий запис", (await n.state()).overlays.some((o) => o.program === 0 && o.url.endsWith("nota-piano-v2.sf3")))
  const r = await n.win.evaluate(() => window.nota.addons.install(["sounds:piano"]))
  check("оновили рояль", r.every((x) => !x.error), JSON.stringify(r))
  const now = await n.list()
  check("старий запис прибрано з диска й зі списку", !existsSync(join(n.sounds, "nota-piano-v2.sf3")) && !get(now, "old:bells") && (await n.state()).overlays.some((o) => o.program === 0 && o.url.endsWith("nota-piano-v3.sf3")), n.here().join(", "))
  const saved = JSON.parse(readFileSync(join(n.userData, "addons", "state.json"), "utf8"))
  check("стан записано", !Object.keys(saved.sounds).length && !!saved.library.piano && !!saved.library.base, Object.keys(saved.library).join(", "))
  check("без помилок сторінки", !n.errors.length, n.errors.join(" | "))
  await n.close()
}

// ── Новий каталог без нової версії програми ─────────────────────────────────
if (run("каталог")) {
  // Рояль оновився (тут за нього — інший справжній файл), і з'явилась гітара, якої програма не знає.
  const next = libraryCatalog()
  next.date = "2099-01-01"
  const piano = next.items.find((i) => i.id === "piano")
  const fresh = next.items.find((i) => i.id === "piano-upright").files[0]
  next.items = next.items.filter((i) => i.id !== "piano-upright")
  Object.assign(piano, { date: "2099-01-01", files: [fresh], overlays: [{ program: 0, file: fresh.name }, { program: 1, file: fresh.name }] })
  const donor = next.items.find((i) => i.id === "mandolin")
  next.items = next.items.filter((i) => i !== donor)
  next.items.push({ ...donor, id: "guitar-new", group: "guitars", title: { uk: "Гітара пробна", ru: "Гитара пробная", en: "Test guitar" }, purpose: { uk: "Новий запис.", ru: "Новая запись.", en: "A new recording." }, date: "2099-01-01", overlays: [{ program: 96025, file: donor.files[0].name }] })
  next.instruments = [{ program: 96025, label: { uk: "Гітара пробна", ru: "Гитара пробная", en: "Test guitar" }, group: "Гітари" }]
  lib.how.catalog = next
  const was = [...item("base").files, ...item("piano").files]
  const installed = (i) => ({ files: Object.fromEntries(i.files.map((f) => [f.name, f.sha256])), overlays: i.overlays, title: i.title, group: i.group, date: i.date })
  const n = await start("каталог", {
    settings: { addonsOffered: true, libraryOffered: true, lastUpdateCheck: Date.now() - 48 * 3600_000 },
    state: { library: { base: { ...installed(item("base")), base: true }, piano: installed(item("piano")) }, sounds: {}, seen: true, known: catalog.items.map((i) => `sounds:${i.id}`) },
    files: was.map((f) => [join(REPO, "public/soundfonts", f.name), f.name]),
    env: { NOTA_UPDATE_CHECK: "1", NOTA_ADDONS_CHECK: "1", NOTA_UPDATE_EVERY_MS: "600000" },
  })
  await n.app.evaluate(({ dialog }) => {
    globalThis.__asked = []
    dialog.showMessageBox = async (...args) => {
      const o = args.find((a) => a && typeof a === "object" && "message" in a)
      globalThis.__asked.push(`${o.message}\n${o.detail}`)
      return { response: 0, checkboxChecked: false }
    }
  })
  check("вікно «Доповнення» саме вдруге не відкривається", !(await n.dialog.count()))
  await n.dialog.waitFor({ timeout: 40_000 })
  const said = (await n.app.evaluate(() => globalThis.__asked)).join("\n")
  check("програма сама сказала: рояль оновився, є нова гітара", /Рояль.*оновлення/.test(said) && /Гітара пробна — нове/.test(said), said.replace(/\n+/g, " | "))
  await n.win.getByText("Дивимося, що є…").waitFor({ state: "detached", timeout: 30_000 }).catch(() => {})
  await n.shot("1-доповнення")
  const ofNew = n.dialog.locator('li[data-addon="sounds:guitar-new"]')
  check("у вікні: рояль — «є оновлення» й уже позначений, гітара — «нове»", (await n.dialog.locator('li[data-addon="sounds:piano"] input').isChecked()) && (await n.dialog.locator('li[data-addon="sounds:piano"]').innerText()).includes("є оновлення") && (await ofNew.innerText()).includes("нове"))
  await ofNew.locator("input").check()
  await n.dialog.getByRole("button", { name: "Завантажити вибране" }).click()
  await n.dialog.getByText("Готово: завантажено й встановлено.").waitFor({ timeout: 60_000 })
  check("старий запис рояля замінено новим", !n.here().includes(item("piano").files[0].name) && n.here().includes(fresh.name), n.here().join(", "))
  await n.win.keyboard.press("Escape")
  await n.dialog.waitFor({ state: "detached" })
  const picker = n.win.locator('button[aria-haspopup="dialog"][aria-label^="Інструмент"]').first()
  await picker.scrollIntoViewIfNeeded()
  await picker.click()
  const pick = n.win.getByRole("dialog").last()
  await pick.getByRole("tab", { name: "Гітари" }).click()
  const guitar = pick.locator("button[aria-pressed]").filter({ hasText: "Гітара пробна" })
  check("нова гітара — у списку інструментів, без нової версії програми", (await guitar.count()) === 1 && !(await guitar.innerText()).includes("ще не завантажено"))
  await n.shot("2-вибір")
  await guitar.click()
  for (const other of [1, 2, 3]) {
    // решту партій (хор) вимикаємо, щоб заграла сама гітара
    await n.win.locator('button[aria-pressed="true"][aria-label^="Вимкнути"]').nth(other).click().catch(() => {})
  }
  await n.win.locator('button[aria-label="Грати"]').first().click()
  if (await n.card.waitFor({ timeout: 4000 }).then(() => true, () => false)) await n.card.getByRole("button", { name: "Грати запасними звуками" }).click()
  const guitarPlays = await n.playing()
  await n.shot("3-грає")
  check("нею можна грати", guitarPlays, (await n.card.innerText().catch(() => "")).replace(/\s+/g, " "))
  check("без помилок сторінки", !n.errors.length, n.errors.join(" | "))
  lib.how.catalog = null
  await n.close()
}

lib.close()
rmSync(TMP, { recursive: true, force: true })
console.log(failed ? `Не пройдено: ${failed}` : "Усе гаразд")
process.exit(failed ? 1 : 0)
