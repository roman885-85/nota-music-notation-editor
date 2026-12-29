// Самоперевірка «Інтерактивних нот» сайту (components/nota/{nota-score,score-player}.tsx): колонка з інструментами й
// налаштуваннями поруч із нотами, а в вузькому місці й на телефоні — поверх нот. Власник 27.12: «при проигрывании
// партитуры очень сложно спуститься вниз к инструментам и настройкам… применить все для плеера на сайте».
//   node scripts/viewer-check.mjs <файл.nota> <вихід без розширення> [--only wide,small,phone] [--dark] [--ru] [--webkit]
//       — на порожній сторінці desktop/test/viewer (сервер Vite піднімає сама)
//   node scripts/viewer-check.mjs --url <адреса сторінки сайту> <вихід> [--open "текст кнопки"] [--only …]
//       — та сама перевірка на справжній сторінці; --open — натиснути, щоб з'явились ноти («З нотами»)
// --app — сторінка у вікні застосунку (WebView з каналом NotaApp, components/nota/app-window.ts): файли й «не гасити екран» —
// через застосунок.
// Google Chrome без вікна й без звуку, з порожнім профілем: даних людини не чіпає. --webkit — рушій Safari (iPhone, iPad,
// Mac; один раз: npx playwright-core install webkit). --slow 4 — від показаних нот сторінка вчетверо повільніша (недорогий
// телефон; лише Chrome). Знімки — <вихід>-<місце>*.png.
import { chromium, webkit } from "playwright-core"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const REPO = dirname(DESK)
const args = process.argv.slice(2)
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined)
const url = opt("--url")
const plain = args.filter((a, i) => !a.startsWith("--") && !["--url", "--open", "--only", "--slow"].includes(args[i - 1]))
const [docPath, out] = url ? [null, plain[0]] : plain
if (!out) {
  console.error("node scripts/viewer-check.mjs <файл.nota> <вихід> | --url <адреса> <вихід>")
  process.exit(2)
}
/** Місця, де стоять ноти: вікно, ширина місця для нот (лише для порожньої сторінки), палець. */
const PLACES = {
  wide: { w: 1920, h: 931, width: 1528 },
  laptop: { w: 1280, h: 720, width: 896 },
  small: { w: 1280, h: 720, width: 768 },
  tablet: { w: 820, h: 1180, touch: true },
  phone: { w: 390, h: 844, touch: true },
  mini: { w: 360, h: 640, touch: true },
}
const only = opt("--only")?.split(",") ?? Object.keys(PLACES)
const inApp = args.includes("--app")
/**
 * Chrome без вікна вважає, що внизу екрана 88 px зайняв він сам: рух пальця, початий там, гортає сторінку, а не те, що під
 * пальцем (так і на порожній сторінці, 28.12). На справжньому телефоні цього немає — просто не починаємо звідти.
 */
const LOST = 100

let server
let base = url
if (!url) {
  const { createServer } = await import("vite")
  server = await createServer({ configFile: join(DESK, "vite.config.ts"), root: DESK, publicDir: join(REPO, "public"), logLevel: "error", server: { port: 5199, strictPort: false, hmr: false, watch: null, fs: { allow: [REPO] } } })
  await server.listen()
  base = `${server.resolvedUrls.local[0]}test/viewer/index.html`
}
const safari = args.includes("--webkit")
const browser = await (safari ? webkit.launch() : chromium.launch({ channel: "chrome", args: ["--mute-audio", "--autoplay-policy=user-gesture-required"] }))
let failed = 0
const stop = async (code) => {
  // Браузер із дотиками часом не закривається до кінця — довше трьох секунд не чекаємо.
  setTimeout(() => process.exit(code), 3000)
  await browser.close().catch(() => {})
  await server?.close().catch(() => {})
  process.exit(code)
}
const watchdog = setTimeout(() => {
  console.log("✗ перевірка не вклалась у 8 хвилин")
  void stop(3)
}, 480_000)

const REGION = '[role="region"][aria-label="Інтерактивні ноти"], [role="region"][aria-label="Интерактивные ноты"]'
const TOGGLE = 'button[aria-label$="колонку з інструментами й налаштуваннями"], button[aria-label$="колонку с инструментами и настройками"]'
const SEEK = 'input[aria-label="Перемотати"], input[aria-label="Перемотать"]'

for (const place of only) {
  const { w, h, width, touch } = PLACES[place]
  const check = (name, ok, extra = "") => {
    console.log(`${ok ? "✓" : "✗"} ${place}: ${name}${extra ? ` — ${extra}` : ""}`)
    if (!ok) failed++
  }
  const context = await browser.newContext({
    viewport: { width: w, height: h },
    hasTouch: !!touch,
    isMobile: !!touch,
    deviceScaleFactor: touch ? 2 : 1,
    colorScheme: args.includes("--dark") ? "dark" : "light",
    locale: args.includes("--ru") ? "ru" : "uk",
    // Справжній сайт не пускає «HeadlessChrome» — кажемо те саме, що звичайний Chrome.
    ...(url && !safari && !touch ? { userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version().split(".")[0]}.0.0.0 Safari/537.36` } : {}),
    ...(url && !safari && touch ? { userAgent: `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version().split(".")[0]}.0.0.0 Mobile Safari/537.36` } : {}),
  })
  // Замість динаміків — німий вихід (Safari без вікна сам звук не глушить) і вимірювач: чути, чи справді грає.
  await context.addInitScript((inApp) => {
    window.__files = []
    // Журнал живих нот і гри (lib/nota/live/player.ts liveDebug): чому гра стояла, видно з нього.
    window.__notaLiveLog = []
    if (inApp)
      window.NotaApp = {
        postMessage: (text) => {
          const { screen, save } = JSON.parse(text)
          if (screen !== undefined) window.__awake = screen ? 1 : 0
          if (save) window.__files.push({ name: save.name, type: save.type, head: atob(save.data.slice(0, 40)), size: Math.round(save.data.length * 0.75) })
        },
      }
    // iPhone дозволяє звук лише просто в обробнику натискання: у цю мить window.event є, після першого ж завантаження — ні.
    // Браузери без вікна цього правила не мають, тож питаємо саме про мить (28.12: на iPhone програвач лишався на «Готуємо…»).
    const Real = window.AudioContext
    window.AudioContext = class extends Real {
      constructor(...options) {
        super(...options)
        window.__born = window.event?.type ?? "після завантаження"
        window.__sound = this
      }
    }
    // Екран телефона: скільки прохань не гасити його зараз діє.
    window.__awake = 0
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        request: async () => {
          window.__awake++
          const lock = { released: false, release: async () => void (lock.released || ((lock.released = true), window.__awake--)) }
          return lock
        },
      },
    })
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (dest, ...rest) {
      if (!(dest instanceof AudioDestinationNode) || !(dest.context instanceof AudioContext)) return connect.call(this, dest, ...rest)
      const ctx = dest.context
      if (!ctx.__mute) {
        ctx.__mute = ctx.createGain()
        ctx.__mute.gain.value = 0
        connect.call(ctx.__mute, dest)
        const meter = ctx.createAnalyser()
        meter.fftSize = 4096
        connect.call(ctx.__mute.__in = ctx.createGain(), meter)
        connect.call(ctx.__mute.__in, ctx.__mute)
        const x = new Float32Array(4096)
        window.__levels = []
        setInterval(() => {
          meter.getFloatTimeDomainData(x)
          let s = 0
          for (const v of x) s += v * v
          window.__levels.push({ at: performance.now(), rms: Math.sqrt(s / x.length) })
          if (window.__levels.length > 4000) window.__levels.splice(0, 2000)
        }, 50)
      }
      return connect.call(this, ctx.__mute.__in, ...rest)
    }
  }, inApp)
  const page = await context.newPage()
  const errors = []
  page.on("pageerror", (e) => errors.push(e.message))
  if (docPath) await page.route("**/doc.nota", (r) => r.fulfill({ body: readFileSync(docPath, "utf8"), contentType: "application/json" }))
  try {
    const q = new URLSearchParams({ ...(width ? { width } : {}), ...(args.includes("--ru") ? { lang: "ru" } : {}), ...(args.includes("--dark") ? { dark: 1 } : {}) })
    await page.goto(url ?? `${base}?${q}`, { waitUntil: "domcontentloaded" })
    // Кнопка чи перемикач («Слова / З нотами»); сторінка могла ще не ожити — тоді тиснемо ще раз.
    if (opt("--open")) {
      const open = page.getByRole("button", { name: opt("--open"), exact: true }).or(page.getByRole("radio", { name: opt("--open"), exact: true })).first()
      for (let k = 0; k < 10 && !(await page.locator(".nota-view").count()); k++) {
        await open.click()
        await page.waitForTimeout(1500)
      }
    }
    await page.waitForSelector(".nota-view .nota-score g.measure", { timeout: 60_000, state: "attached" })
    const drawn = () => page.waitForFunction(() => document.querySelector(".nota-view .nota-score g.measure") && !document.querySelector(".nota-view svg.animate-spin"), null, { timeout: 60_000 })
    await drawn()
    if (opt("--slow") && !safari) await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: Number(opt("--slow")) })
    // Як людина: гортає до нот — програвач упритул під шапкою.
    await page.evaluate(() => {
      const root = document.querySelector(".nota-view")
      const top = parseFloat(getComputedStyle(root).getPropertyValue("--nota-top")) || 0
      window.scrollTo(0, root.getBoundingClientRect().top + scrollY - top - 8)
    })
    await page.waitForTimeout(700)

    await page.evaluate(
      ({ REGION, SEEK }) => {
        window.__watch = []
        let frame = 0
        let last = performance.now()
        const beat = () => {
          const n = performance.now()
          frame = Math.max(frame, n - last)
          last = n
          requestAnimationFrame(beat)
        }
        requestAnimationFrame(beat)
        setInterval(() => {
          const region = document.querySelector(REGION)
          const box = region?.querySelector(".nota-view-score")
          if (!box) return
          const line = region.querySelector(".nota-cursor")
          const s = line?.getBoundingClientRect()
          const b = box.getBoundingClientRect()
          const op = line ? Number(getComputedStyle(line).opacity) : 0
          window.__watch.push({
            t: Math.round(performance.now()), at: Number(region.querySelector(SEEK)?.value ?? -1), y: s ? Math.round(s.top - b.top) : null, x: s ? Math.round(s.left - b.left) : null, loud: window.__levels?.at(-1)?.rms ?? 0,
            line: !line ? "немає" : op > 0.5 ? "є" : "згасла", vis: s && op > 0.5 ? Math.min(s.bottom, b.bottom, innerHeight) - Math.max(s.top, b.top, 0) : 0,
            playing: [...region.querySelectorAll("button")].some((x) => /^Пауза$/.test(x.textContent.trim())),
            rows: region.querySelectorAll(".nota-score g.system").length, busy: !!region.querySelector("svg.animate-spin"), sound: window.__sound?.state, frame: Math.round(Math.max(frame, performance.now() - last)),
          })
          frame = 0
          if (window.__watch.length > 1000) window.__watch.splice(0, 400)
        }, 100)
      },
      { REGION, SEEK },
    )

    const look = () =>
      page.evaluate(
        ({ REGION, TOGGLE, SEEK }) => {
          const rect = (e) => {
            const r = e?.getBoundingClientRect()
            return r && { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }
          }
          const region = document.querySelector(REGION)
          const box = region.querySelector(".nota-view-score")
          const col = region.querySelector(".nota-view-side")
          const sheet = region.querySelector(".nota-view-sheet")
          const pane = col?.querySelector(".overflow-y-auto") ?? sheet
          const line = region.querySelector(".nota-cursor")
          const s = line?.getBoundingClientRect()
          const b = box.getBoundingClientRect()
          const shown = s && Number(getComputedStyle(line).opacity) > 0.5 ? Math.min(s.bottom, b.bottom, innerHeight) - Math.max(s.top, b.top, 0) : 0
          return {
            top: parseFloat(region.querySelector(".nota-view").style.getPropertyValue("--nota-top")),
            bottom: innerHeight - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--mobile-nav-h")) || 0),
            col: rect(col),
            sheet: rect(sheet),
            pane: pane && { top: Math.round(pane.scrollTop), max: pane.scrollHeight - pane.clientHeight },
            box: rect(box),
            notes: { top: Math.round(box.scrollTop), max: box.scrollHeight - box.clientHeight },
            piano: rect(region.querySelector(".nota-view-score ~ div")),
            seek: rect(region.querySelector(SEEK)),
            seeks: region.querySelectorAll(SEEK).length,
            toggle: rect(region.querySelector(TOGGLE)),
            open: region.querySelector(TOGGLE)?.getAttribute("aria-expanded"),
            page: Math.round(scrollY),
            wide: document.documentElement.scrollWidth - innerWidth,
            win: [innerWidth, innerHeight],
            at: Number(region.querySelector(SEEK)?.value ?? -1),
            playing: [...region.querySelectorAll("button")].some((x) => /^Пауза$/.test(x.textContent.trim())),
            strip: Math.round(shown),
            x: s ? Math.round(s.left * 10) + Math.round(s.top) * 1e6 : 0,
          }
        },
        { REGION, TOGGLE, SEEK },
      )
    const press = (loc) => (touch ? loc.tap() : loc.click())
    /** Гучність за останні ms мілісекунд і найдовша тиша в них. */
    const heard = (ms) =>
      page.evaluate((ms) => {
        const l = (window.__levels ?? []).filter((x) => x.at > performance.now() - ms)
        let gap = 0
        let since = null
        for (const x of l) {
          if (x.rms > 1e-4) since = null
          else gap = Math.max(gap, x.at - (since ??= x.at))
        }
        return { rms: Math.sqrt(l.reduce((s, x) => s + x.rms * x.rms, 0) / Math.max(1, l.length)), gap: Math.round(gap) }
      }, ms)
    const alive = async (name, ms = 6000) => {
      const a = await look()
      const t0 = Date.now()
      let b
      do {
        await page.waitForTimeout(100)
        b = await look()
      } while (!(b.strip > 20 && b.at !== a.at) && Date.now() - t0 < ms)
      check(`${name}: гра йде, риску видно`, b.playing && b.at !== a.at && b.strip > 20, `${a.at.toFixed(1)} → ${b.at.toFixed(1)} с, риска ${b.strip} px`)
      if (Date.now() - t0 > 1500) await explain(Date.now() - t0)
      return b
    }
    /** Чекали на риску довго — що тим часом було на сторінці: чи йшла гра, чи видно риску, чи йшли кадри. */
    const explain = async (ms) => {
      const s = await page.evaluate((ms) => window.__watch.filter((x) => x.t > performance.now() - ms - 500), ms)
      const t0 = s[0]?.t ?? 0
      const steps = []
      for (const x of s) {
        const key = `${x.playing ? "грає" : "стоїть"}, риска ${x.line}${x.vis > 20 ? "" : " (не видно)"}, рядів ${x.rows}${x.busy ? ", малюється" : ""}, звук ${x.sound}`
        const last = steps.at(-1)
        const ride = last && x.x !== last.x ? 1 : 0
        if (last?.key === key) Object.assign(last, { to: x.t, at: x.at, y: x.y, x: x.x, n: last.n + 1, rides: last.rides + ride, loud: last.loud + (x.loud > 1e-4 ? 1 : 0), frame: Math.max(last.frame, x.frame) })
        else steps.push({ key, from: x.t, to: x.t, first: x.at, at: x.at, y: x.y, x0: x.x, x: x.x, n: 1, rides: 0, loud: x.loud > 1e-4 ? 1 : 0, frame: x.frame })
      }
      const log = await page.evaluate((from) => {
        const out = []
        let was = ""
        for (const { at, what, m } of window.__notaLiveLog ?? []) {
          const text = what === "status" ? `${m.playing ? "двигун грає" : "двигун стоїть"}${m.under ? ", бракує живих" : ""}` : `${what} ${JSON.stringify(m).slice(0, 160)}`
          if (what === "status" && text === was) continue
          if (what === "status") was = text
          if (at >= from) out.push(`${Math.round(at - from)} мс ${text}${what === "status" ? `, наперед ${m.ahead?.toFixed?.(1)} с, місце ${m.pos?.toFixed?.(1)}` : ""}`)
        }
        return out
      }, t0)
      console.log(`  ${place}: чекали ${ms} мс:`)
      if (log.length) console.log(`    журнал: ${log.slice(0, 30).join(" | ")}`)
      for (const x of steps) console.log(`    ${x.from - t0}…${x.to - t0} мс: ${x.key}; повзунок ${x.first} → ${x.at}; риска ${x.x0} → ${x.x} px (зсувів ${x.rides} з ${x.n}), верх ${x.y}; звук ${x.loud} з ${x.n}; найдовший кадр ${x.frame} мс`)
    }
    const shot = (name) => page.screenshot({ path: `${out}-${place}${name}.png` })
    const region = page.locator(REGION)

    // ── Розкладка ──
    let g = await look()
    const column = !!g.col
    check("сторінка не ширша за екран", g.wide <= 0, `зайвих ${g.wide} px`)
    check("програвач один", g.seeks === 1 && !!g.toggle)
    if (column) {
      check("колонка ліворуч від нот", g.col.r < g.box.l && g.col.w >= 290 && g.box.w >= 520, `колонка ${g.col.l}…${g.col.r}, ноти ${g.box.l}…${g.box.r}`)
      check("колонка, ноти й клавіатура — у вікні", g.col.t >= g.top && g.col.b <= g.bottom && g.box.b <= g.bottom && g.piano.b <= g.bottom && Math.abs(g.col.b - g.piano.b) <= 1, `від ${g.top} до ${g.bottom}: колонка ${g.col.t}…${g.col.b}, ноти до ${g.box.b}, клавіатура до ${g.piano.b}`)
    } else {
      check("над нотами — «Грати» й перемотка, ноти у вікні", g.seek.b <= g.box.t && g.box.b <= g.bottom, `перемотка до ${g.seek.b}, ноти ${g.box.t}…${g.box.b}, місця до ${g.bottom}`)
      check("нотам лишається більша частина екрана", g.box.h >= (g.bottom - g.top) * 0.5, `${g.box.h} з ${g.bottom - g.top} px`)
    }
    await shot("")

    // ── Гра ──
    const asked = Date.now()
    await press(region.locator('button[aria-label="Грати"], button[aria-label="Играть"]').first())
    await page.waitForFunction((R) => [...document.querySelector(R).querySelectorAll("button")].some((x) => x.textContent.trim() === "Пауза"), REGION, { timeout: 90_000 })
    const waited = (Date.now() - asked) / 1000
    g = await alive("гра", 15_000)
    console.log(`  ${place}: до звуку ${waited.toFixed(1)} с`)
    await page.waitForTimeout(1500)
    const loud = await heard(1500)
    check("звук справді є", loud.rms > 1e-3, `${(20 * Math.log10(loud.rms + 1e-9)).toFixed(1)} дБ, найдовша тиша ${loud.gap} мс`)
    const born = await page.evaluate(() => window.__born)
    check("звук вмикає сам дотик (інакше iPhone мовчить)", born === "click", born)
    check("екран не гасне, поки грає", (await page.evaluate(() => window.__awake)) === 1)
    const home = g.page
    await page.evaluate(() => {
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
    if (!column) {
      const was = g
      await press(region.locator(TOGGLE))
      await page.waitForTimeout(250)
      g = await look()
      check("кнопка відкриває колонку поверх нот", !!g.sheet && g.open === "true" && g.sheet.l >= g.box.l - 1 && g.sheet.r <= g.box.r + 1 && g.sheet.t >= g.box.t - 1 && g.sheet.b <= g.bottom, `колонка ${g.sheet?.l}…${g.sheet?.r} × ${g.sheet?.t}…${g.sheet?.b}`)
      check("…і нічого не зсуває", g.box.t === was.box.t && g.box.h === was.box.h && g.page === was.page && g.seek.t === was.seek.t)
      await shot("-open")
    }
    // Колонка гортається сама, до останньої партії; сторінка й ноти стоять.
    const pane = region.locator(column ? ".nota-view-side .overflow-y-auto" : ".nota-view-sheet")
    const a = await look()
    if (safari) await pane.evaluate((el) => (el.scrollTop = el.scrollHeight)) // пальця й коліщатка Safari без вікна не має
    else if (touch) {
      const cdp = await context.newCDPSession(page)
      const x = (a.sheet.l + a.sheet.r) / 2
      const swipe = async (from, to) => {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: from }] })
        for (let k = 1; k <= 10; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: from + ((to - from) * k) / 10 }] })
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
        await page.waitForTimeout(350)
      }
      for (let k = 0; k < 40 && (await look()).pane.top < a.pane.max - 2; k++) await swipe(Math.min(a.sheet.b - 30, h - LOST), a.sheet.t + 60)
    } else {
      const c = a.col ?? a.sheet
      await page.mouse.move((c.l + c.r) / 2, c.b - 100)
      for (let k = 0; k < Math.ceil(a.pane.max / 200) + 2; k++) {
        if ((await look()).pane.top >= a.pane.max - 2) break
        await page.mouse.wheel(0, 200)
        await page.waitForTimeout(60)
      }
    }
    await page.waitForTimeout(300)
    g = await look()
    check("колонка гортається до останньої партії", g.pane.top >= g.pane.max - 2, `${a.pane.top} → ${g.pane.top} з ${g.pane.max}`)
    check("…а сторінка, ноти й «Пауза» стоять", g.page === a.page && g.box.t === a.box.t && g.seek.t === a.seek.t, `сторінка ${a.page} → ${g.page}`)

    // ── Партія внизу списку: вимкнути, лише вона, гучність, інший інструмент ──
    const last = (sel) => pane.locator(sel).last()
    const mute = last('button[aria-pressed][title="Вимкнути"], button[aria-pressed][title="Увімкнути"], button[aria-pressed][title="Выключить"], button[aria-pressed][title="Включить"]')
    await press(mute)
    const off = (await mute.getAttribute("aria-pressed")) === "false"
    await press(mute)
    check("вимкнути й увімкнути партію", off && (await mute.getAttribute("aria-pressed")) === "true")
    const pick = last('button[aria-haspopup="dialog"]')
    const had = (await pick.textContent()).trim()
    await press(pick)
    await page.waitForSelector('[role="dialog"]')
    await page.waitForTimeout(250)
    const dialog = await page.evaluate(() => {
      const r = document.querySelector('[role="dialog"]').getBoundingClientRect()
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 200))
      return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), onTop: !!at?.closest('[role="dialog"]') }
    })
    check("вибір інструмента — на екрані й поверх усього", dialog.onTop && dialog.l >= 0 && dialog.r <= g.win[0] && dialog.t >= 0 && dialog.b <= g.win[1], `${dialog.l}…${dialog.r} × ${dialog.t}…${dialog.b}`)
    await shot("-pick")
    // Місце гри в кожному кадрі, поки міняється інструмент: повзунок не має стрибати на початок.
    await page.evaluate((SEEK) => {
      window.__at = []
      const t0 = performance.now()
      const loop = () => {
        window.__at.push(Number(document.querySelector(SEEK)?.value ?? -1))
        if (performance.now() - t0 < 4000) requestAnimationFrame(loop)
      }
      loop()
    }, SEEK)
    await press(page.locator('[role="dialog"] button[aria-pressed="false"]').filter({ hasNotText: /^$/ }).first())
    await page.waitForSelector('[role="dialog"]', { state: "detached" })
    await page.waitForTimeout(300)
    check("інший інструмент — під час гри", (await pick.textContent()).trim() !== had, `«${had}» → «${(await pick.textContent()).trim()}»`)
    await alive("з іншим інструментом", 20_000)
    await page.waitForTimeout(3000)
    const path = await page.evaluate(() => window.__at)
    const back = path.reduce((m, v, i) => Math.max(m, i ? path[i - 1] - v : 0), 0)
    check("місце гри при цьому не стрибає назад", back < 0.5 && path.at(-1) > path[0], `${path[0].toFixed(1)} → ${path.at(-1).toFixed(1)} с, найбільше назад ${back.toFixed(1)} с; тиша ${(await heard(4000)).gap} мс`)

    // ── Темп, тональність ──
    await pane.evaluate((el) => (el.scrollTop = 0))
    await press(pane.locator('button[aria-label="Швидше"], button[aria-label="Быстрее"]'))
    check("темп", (await pane.innerText()).includes("110%"))
    const key = () => pane.locator('[role="group"][aria-label="Тональність"], [role="group"][aria-label="Тональность"]').innerText()
    const key0 = await key()
    await press(pane.locator('button[aria-label="На півтон вище"], button[aria-label="На полтона выше"]'))
    await page.waitForTimeout(500)
    await drawn()
    check("тональність", (await key()) !== key0, `«${key0.replace(/\s+/g, " ")}» → «${(await key()).replace(/\s+/g, " ")}»`)
    await alive("в іншій тональності", 20_000)
    if (touch) {
      const small = await page.evaluate((R) => {
        const region = document.querySelector(R)
        return [...region.querySelectorAll(".nota-view button, .nota-view input[type=range]")]
          .filter((b) => b.offsetParent && !b.closest(".nota-score, [data-no-touch-hint]"))
          .map((b) => ({ r: b.getBoundingClientRect(), name: (b.getAttribute("aria-label") || b.textContent).trim().slice(0, 40), range: b.tagName === "INPUT" }))
          .filter(({ r, range }) => (range ? r.height < 24 : r.height < 44 || r.width < 44))
          .map(({ r, name }) => `${name} ${Math.round(r.width)}×${Math.round(r.height)}`)
      }, REGION)
      check("кнопки — під палець (від 44 px)", small.length === 0, [...new Set(small)].slice(0, 8).join("; "))
    }

    // ── Закрити / сховати ──
    if (column) {
      const w0 = g.box.w
      await press(region.locator(TOGGLE))
      await page.waitForTimeout(400)
      g = await look()
      check("сховано: нотам більше місця, «Грати» — над ними", !g.col && g.box.w >= w0 + 300 && g.seeks === 1 && g.seek.b <= g.box.t, `${w0} → ${g.box.w} px`)
      await drawn()
      await alive("без колонки", 15_000)
      await shot("-hidden")
      check("вибір запам'ятано", await page.evaluate(() => JSON.parse(localStorage.getItem("nota:view:v1") ?? "{}").sound === false))
      await press(region.locator(TOGGLE))
      await page.waitForTimeout(400)
      g = await look()
      check("повернуто", !!g.col && g.box.w === w0)
      await drawn()
    } else {
      if (touch) await press(pane.locator('button[aria-label="Закрити"], button[aria-label="Закрыть"]'))
      else {
        await pane.locator('button[aria-label="Швидше"], button[aria-label="Быстрее"]').focus()
        await page.keyboard.press("Escape")
      }
      await page.waitForTimeout(250)
      const focus = await page.evaluate((T) => document.activeElement?.matches(T), TOGGLE)
      g = await look()
      check(touch ? "✕ закриває колонку" : "Esc закриває колонку", !g.sheet && g.open === "false" && focus, `фокус на кнопці: ${focus}`)
    }
    // Ноти самі йдуть за грою, а сторінка стоїть.
    g = await alive("далі", 15_000)
    check("сторінка під час гри стоїть", g.page === home, `${home} → ${g.page}`)
    const seek = await region.locator(SEEK).boundingBox()
    const p = { x: seek.x + seek.width * 0.6, y: seek.y + seek.height / 2 }
    if (touch) await page.touchscreen.tap(p.x, p.y)
    else await page.mouse.click(p.x, p.y)
    await page.waitForTimeout(400)
    const before = g.at
    g = await alive("перемотка", 15_000)
    check("перемотано, ноти доїхали до місця гри", Math.abs(g.at - before) > 3 && g.page === home, `${before.toFixed(1)} → ${g.at.toFixed(1)} с, ноти ${g.notes.top} з ${g.notes.max}`)
    const gaps = await page.evaluate(() => window.__gaps.slice())
    const total = gaps.reduce((x, y) => x + y, 0)
    console.log(`  ${place}: ${((gaps.length / total) * 1000).toFixed(0)} кадрів/с, найдовший кадр ${Math.max(...gaps).toFixed(0)} мс`)
    await shot("-play")
    // Дзвінок чи інша програма забирає звук. Віддали — музика сама йде далі; не віддають — пауза на тому ж місці (а не «Пауза»
    // посеред тиші), і «Грати» вмикає звук знову.
    await page.evaluate(() => window.__sound.suspend())
    await alive("звук забрали й віддали")
    await page.evaluate(() => {
      window.__sound.resume = () => new Promise(() => {})
      return window.__sound.suspend()
    })
    const play = region.locator('button[aria-label="Грати"], button[aria-label="Играть"]').first()
    const paused = await play.waitFor({ timeout: 6000 }).then(() => true, () => false)
    const held = (await look()).at
    check("звук забрали зовсім — пауза", paused, `${held.toFixed(1)} с`)
    await page.evaluate(() => void delete window.__sound.resume)
    if (paused) await press(play)
    g = await alive("«Грати» повертає звук", 15_000)
    check("…і з того самого місця", g.at >= held - 0.3 && g.at < held + 4, `${held.toFixed(1)} → ${g.at.toFixed(1)} с`)
    // Ноти дочитано до кінця — далі гортається сторінка (з нот на весь екран має бути вихід).
    await page.evaluate((R) => {
      const b = document.querySelector(R).querySelector(".nota-view-score")
      b.scrollTop = b.scrollHeight
    }, REGION)
    await press(region.locator('button[aria-label="Пауза"]').first())
    await page.waitForTimeout(500)
    check("на паузі екран гасне, як завжди", (await page.evaluate(() => window.__awake)) === 0)
    await page.evaluate((R) => {
      const b = document.querySelector(R).querySelector(".nota-view-score")
      b.scrollTop = b.scrollHeight
    }, REGION)
    g = await look()
    if (safari) await page.evaluate(() => window.scrollBy(0, 200))
    else if (touch) {
      const cdp = await context.newCDPSession(page)
      const x = (g.box.l + g.box.r) / 2
      const from = Math.min(g.box.b - 60, h - LOST)
      const to = Math.max(g.box.t + 20, from - 400)
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: from }] })
      for (let k = 1; k <= 12; k++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: from + ((to - from) * k) / 12 }] })
        await page.waitForTimeout(16)
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
    } else {
      await page.mouse.move((g.box.l + g.box.r) / 2, (g.box.t + g.box.b) / 2)
      // Перший поворот коліщатка забирає залишок у частку пікселя (висота нот дробова) — сторінку везе вже наступний.
      await page.mouse.wheel(0, 100)
      await page.waitForTimeout(500)
      await page.mouse.wheel(0, 500)
    }
    await page.waitForTimeout(700)
    const after = await look()
    check("за кінцем нот гортається сторінка", after.page > g.page + 50, `${g.page} → ${after.page}`)
    if (inApp) {
      const files = region.locator("xpath=.//span[text()='Забрати ноти:' or text()='Забрать ноты:']/..")
      const names = (await files.locator("button").allInnerTexts()).map((x) => x.trim())
      check("у застосунку: файли, які він уміє віддати", names.join() === "MusicXML,MIDI,Nota,MP3", names.join(", "))
      for (const name of ["MusicXML", "MIDI", "Nota"]) await press(files.getByRole("button", { name, exact: true }))
      await page.waitForFunction(() => window.__files.length >= 3, null, { timeout: 15_000 }).catch(() => {})
      const got = await page.evaluate(() => window.__files)
      const good = (ext, head) => got.some((f) => f.name.endsWith(ext) && f.head.startsWith(head) && f.size > 200)
      check("…і віддає їх застосункові", got.length === 3 && good(".musicxml", "<?xml") && good(".mid", "MThd") && good(".nota", "{"), got.map((f) => `${f.name} (${f.type}, ${f.size} Б)`).join("; "))
      // MP3 на телефоні готується хвилину й більше, а без дотиків екран гасне за пів хвилини — і на iPhone робота завмирає.
      const t0 = Date.now()
      await press(files.getByRole("button", { name: "MP3", exact: true }))
      await page.waitForFunction(() => /Звук… ([1-9]|\d\d)%/.test(document.body.innerText), null, { timeout: 60_000 }).catch(() => {})
      check("екран не гасне, поки готується MP3", (await page.evaluate(() => window.__awake)) === 1)
      await page.waitForFunction(() => window.__files.length >= 4, null, { timeout: 150_000 }).catch(() => {})
      const mp3 = await page.evaluate(() => window.__files[3])
      check("MP3 віддано застосункові", !!mp3 && mp3.name.endsWith(".mp3") && mp3.size > 100_000, mp3 ? `${mp3.name} (${mp3.type}, ${(mp3.size / 1e6).toFixed(1)} МБ) за ${((Date.now() - t0) / 1000).toFixed(0)} с` : "файлу немає")
      await page.waitForTimeout(300)
      check("файл готовий — екран гасне, як завжди", (await page.evaluate(() => window.__awake)) === 0)
    }
    // Друк: лише ноти.
    await page.emulateMedia({ media: "print" })
    const print = await page.evaluate((R) => {
      const region = document.querySelector(R)
      const seen = (e) => !!e && e.getClientRects().length > 0
      const box = region.querySelector(".nota-view-score")
      return { controls: [...region.querySelectorAll(".nota-view button, .nota-view input")].filter(seen).length, cut: box.scrollHeight - box.clientHeight, w: Math.round(box.getBoundingClientRect().width), page: document.documentElement.clientWidth }
    }, REGION)
    await page.emulateMedia({ media: null })
    check("на друк — лише ноти, цілком", print.controls === 0 && print.cut <= 1, `кнопок ${print.controls}, обрізано ${print.cut} px, ширина ${print.w} з ${print.page}`)
  } catch (err) {
    check("перевірка дійшла до кінця", false, String(err?.message ?? err).split("\n").slice(0, 4).join(" "))
    await page.screenshot({ path: `${out}-${place}-error.png` }).catch(() => {})
  }
  check("помилок сторінки немає", errors.length === 0, [...new Set(errors)].slice(0, 3).join(" | "))
  await context.close()
}
clearTimeout(watchdog)
console.log(failed ? `✗ не пройшло: ${failed}` : "✓ інтерактивні ноти працюють")
await stop(failed ? 1 : 0)
