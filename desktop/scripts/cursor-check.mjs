// Самоперевірка місця гри в зібраній програмі (components/nota/play-strip.ts): чи видно риску весь час, чи стоїть вона
// там, де звучить, і чи встигає сторінка. Власник 27.12: «полоска текущего положения нот постоянно теряется и исчезает,
// во время игры тормозит и не соответствует текущей игре».
//   npm run build && node scripts/cursor-check.mjs <файл.nota> <вихід без розширення> [--sec 20] [--from 0] [--scroll]
//        [--moves] [--away] [--lines] [--size 1440x900] [--trace] [--shot]
// --from S — грати з S секунд; --scroll — посеред гри людина гортає ноти коліщатком (стеження має повернутись);
// --moves — далі ще: пауза, перемотати на паузі, «Грати», перемотати під час гри, темп 150 %, грати з виділеної ноти;
// --away — людина прогорнула ноти далеко: вони не смикаються назад, є кнопка «До місця гри», і вона вертає до риски;
// --lines — з увімкненими «Рядками як у нотах»;
// --trace — запис роботи сторінки (<вихід>-trace.json, відкривається в Chrome: chrome://tracing) і підсумок за видами;
// --shot — знімки вікна під час гри (<вихід>-1.png …).
//
// Що звучить — не зі сторінки, а від самого синтезатора: щосекунди він каже «мій час такий-то» разом із годинником
// звуку (sync), і цей годинник звіряється з тим, що вже вийшло з динаміків (AudioContext.getOutputTimestamp). Де стоїть
// риска — з екрана, після кожного намальованого кадру, а між кадрами — з анімації, якою її веде браузер (вона йде й
// тоді, коли сторінка зайнята); час риски — з відстані між нотами такту. Рахуємо за часом, а не за кадрами.
// У колонки звук не виходить; тека налаштувань тимчасова, партитура — копія.
import { build } from "esbuild"
import { _electron as electron } from "playwright-core"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const REPO = dirname(DESK)
const args = process.argv.slice(2)
const [docPath, outBase] = args
const has = (k) => args.includes(k)
const opt = (k, d) => (has(k) ? args[args.indexOf(k) + 1] : d)
if (!docPath || !outBase) {
  console.error("node scripts/cursor-check.mjs <файл.nota> <вихід без розширення> [--sec 20] [--from 0] [--scroll] [--moves] [--away] [--lines] [--trace] [--shot]")
  process.exit(2)
}
const SEC = Number(opt("--sec", "20"))
const FROM = Number(opt("--from", "0"))
const [W, H] = opt("--size", "1440x900").split("x").map(Number)

const TMP = mkdtempSync(join(tmpdir(), "nota-cursor-check-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
const doc = join(TMP, basename(docPath))
copyFileSync(docPath, doc)

// Шкала часу п'єси — тим самим кодом, що й у програмі.
const entry = join(TMP, "timeline.ts")
writeFileSync(entry, `export { toMidi } from "@/lib/nota/midi"\nexport { parseNota } from "@/lib/nota/nota-json"\n`)
await build({ entryPoints: [entry], bundle: true, platform: "node", format: "esm", outfile: join(TMP, "timeline.mjs"), alias: { "@": REPO }, nodePaths: [join(DESK, "node_modules")], logLevel: "warning" })
const { toMidi, parseNota } = await import(pathToFileURL(join(TMP, "timeline.mjs")).href)
const { timeline } = toMidi(parseNota(readFileSync(docPath, "utf8")), { humanize: true, live: true })

const app = await electron.launch({
  executablePath: process.env.NOTA_APP || join(DESK, "node_modules/electron/dist", process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : process.platform === "win32" ? "electron.exe" : "electron"),
  args: ["--no-sandbox", `--user-data-dir=${userData}`, ...(process.env.NOTA_APP ? [] : [DESK]), doc],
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
const PLAY = 'button[title^="Грати з виділеної ноти"]'
try {
  const win = await app.firstWindow()
  win.on("pageerror", (e) => errors.push(e.message))
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [W, H])
  await win.waitForSelector(".nota-score g.measure", { timeout: 120_000, state: "attached" })
  await win.evaluate(() => {
    const log = (window.__cur = { frames: [], sync: [], loaf: [], ctx: null, on: false })
    // Звук — у заглушений вихід, але справжнім пристроєм (його затримка — частина перевірки).
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (dest, ...rest) {
      const ctx = this.context
      if (ctx instanceof AudioContext && dest === ctx.destination) {
        if (!ctx.__mute) {
          ctx.__mute = ctx.createGain()
          ctx.__mute.gain.value = 0
          connect.call(ctx.__mute, ctx.destination)
        }
        return connect.call(this, ctx.__mute, ...rest)
      }
      return connect.call(this, dest, ...rest)
    }
    const Node = window.AudioWorkletNode
    window.AudioWorkletNode = class extends Node {
      constructor(ctx, name, o) {
        super(ctx, name, o)
        if (!/spessa/i.test(name)) return
        log.ctx = ctx
        this.port.addEventListener("message", (e) => {
          const m = e.data
          if (m?.type === "sequencerReturn" && m.data?.type === "sync") log.sync.push([m.currentTime, m.data.data, performance.now(), ctx.currentTime])
        })
      }
    }
    let line = null
    let box = null
    // Анімації риски: номер, ключові кадри (частка часу, x) і початок — за ними видно, де риска між кадрами сторінки.
    const seen = new WeakMap()
    log.anims = []
    const animOf = () => {
      const a = line?.getAnimations?.()[0]
      if (!a || a.playState === "idle" || a.startTime === null) return [-1, 0]
      if (!seen.has(a)) {
        seen.set(a, log.anims.length)
        const e = a.effect
        log.anims.push({ dur: e.getComputedTiming().duration, keys: e.getKeyframes().map((k) => [k.computedOffset, Number(/translate\(([-\d.]+)px/.exec(k.transform)?.[1] ?? NaN)]) })
      }
      return [seen.get(a), a.startTime]
    }
    const sample = (raf) => {
      if (!log.on) return
      if (!line?.isConnected) {
        line = document.querySelector(".nota-cursor")
        box = null
        for (let p = line?.parentElement; p && !box; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) box = p
      }
      const ts = log.ctx?.getOutputTimestamp?.()
      const r = line?.getBoundingClientRect()
      const f = line?.parentElement.getBoundingClientRect()
      const b = box?.getBoundingClientRect()
      const top = Math.max(0, b?.top ?? 0)
      const bottom = Math.min(innerHeight, b?.bottom ?? innerHeight)
      const shown = r ? Math.max(0, Math.min(r.bottom, bottom) - Math.max(r.top, top)) : 0
      log.frames.push([
        raf,
        performance.now(),
        ts?.contextTime ?? 0,
        ts?.performanceTime ?? 0,
        log.ctx?.currentTime ?? 0,
        r ? r.left + r.width / 2 - f.left : -1,
        r ? r.top - f.top : -1,
        r ? r.height : 0,
        line ? Number(getComputedStyle(line).opacity) : 0,
        shown,
        bottom - top,
        r && b ? (r.right > b.left && r.left < b.right ? 1 : 0) : 1,
        ...animOf(),
      ])
    }
    const after = new MessageChannel()
    after.port1.onmessage = (e) => sample(e.data)
    const loop = (ts) => {
      requestAnimationFrame(loop)
      after.port2.postMessage(ts)
    }
    requestAnimationFrame(loop)
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) {
          if (!log.on) continue
          log.loaf.push({ at: e.startTime, ms: e.duration, render: e.renderStart ? e.startTime + e.duration - e.renderStart : 0, style: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0, scripts: (e.scripts ?? []).map((s) => [Math.round(s.duration), Math.round(s.forcedStyleAndLayoutDuration), s.invoker, s.sourceFunctionName, (s.sourceURL ?? "").split("/").pop()]) })
        }
      }).observe({ type: "long-animation-frame", buffered: false })
    } catch {
      // старіший Chromium — без розбору
    }
  })
  if (has("--lines")) {
    const before = await win.evaluate(() => document.querySelectorAll(".nota-score g.system").length)
    await win.click('button[aria-label^="Рядки як у нотах: показати"], button[title^="Рядки як у нотах: показати"]')
    await win.waitForFunction((n) => document.querySelectorAll(".nota-score g.system").length !== n, before, { timeout: 60_000 }).catch(() => {})
    await win.waitForFunction(() => !document.querySelector(".nota-score > svg.animate-spin"), null, { timeout: 60_000 })
    console.log(`«Рядки як у нотах»: рядків було ${before}`)
  }
  const dom = await win.evaluate(() => ({ nodes: document.querySelectorAll(".nota-page svg *").length, svgs: document.querySelectorAll(".nota-page > svg").length, systems: document.querySelectorAll(".nota-score g.system").length, measures: document.querySelectorAll(".nota-score g.measure").length, sys: [...document.querySelectorAll(".nota-score g.system")].slice(0, 4).map((s) => Math.round(s.getBoundingClientRect().height)) }))
  console.log(`ноти: ${dom.nodes} елементів у ${dom.svgs} малюнках, рядків ${dom.systems} (висота ${dom.sys.join(", ")} px), тактів ${dom.measures}; вікно ${W}×${H}`)
  const seekTo = (to) =>
    win.evaluate((v) => {
      const el = document.querySelector('input[aria-label="Перемотати"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(v))
      el.dispatchEvent(new Event("input", { bubbles: true }))
      el.dispatchEvent(new Event("change", { bubbles: true }))
    }, to)
  /** Відрізки гри: від якої миті (годинник сторінки, мс), звідки в п'єсі й у якому темпі; rate 0 — стоїть. */
  const parts = []
  const now = () => win.evaluate(() => performance.now())
  const part = async (name, from, rate, at) => parts.push({ name, from, rate, at: at ?? (await now()) })
  const playing = (yes) => win.waitForSelector(`${PLAY}:has-text("${yes ? "Пауза" : "Грати"}")`, { timeout: 120_000 })
  const t0 = Date.now()
  await win.evaluate(() => (window.__cur.on = true))
  await win.click(PLAY)
  await playing(true)
  console.log(`гра пішла за ${((Date.now() - t0) / 1000).toFixed(1)} с`)
  await part("від початку", 0, 1)
  await win.waitForTimeout(1500)
  if (FROM) {
    const at = await now()
    await seekTo(FROM)
    await part(`з ${FROM} с`, FROM, 1, at)
    await win.waitForTimeout(2500)
  }
  if (has("--trace"))
    await app.evaluate(({ contentTracing }) => contentTracing.startRecording({ included_categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "blink.user_timing", "cc", "disabled-by-default-v8.cpu_profiler", "v8.execute", "toplevel"], excluded_categories: ["*"] }))
  const steadyFrom = await now()
  const half = (SEC * 1000) / 2
  await win.waitForTimeout(half)
  if (has("--shot")) await win.screenshot({ path: `${outBase}-1.png` })
  let scrolled = 0
  if (has("--scroll")) {
    // Коліщатко над нотами: людина дивиться нижні партії того самого рядка. Низький рядок — на стільки, щоб риску ще було
    // видно (далі — інша поведінка, --away: ноти не вертаються, є кнопка «До місця гри»).
    const [x, y, by] = await win.evaluate(() => {
      const b = document.querySelector(".nota-score").getBoundingClientRect()
      const line = document.querySelector(".nota-cursor")
      let box = null
      for (let p = line.parentElement; p && !box; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) box = p
      const top = Math.max(box?.getBoundingClientRect().top ?? 0, 0)
      return [b.left + b.width / 2, Math.max(b.top, top) + 200, Math.max(20, Math.min(260, line.getBoundingClientRect().bottom - top - 60))]
    })
    await win.mouse.move(x, y)
    await win.mouse.wheel(0, by)
    scrolled = await win.evaluate(() => performance.now())
  }
  await win.waitForTimeout(half)
  if (has("--shot")) await win.screenshot({ path: `${outBase}-2.png` })
  const steadyTo = await now()
  if (has("--trace")) await app.evaluate(({ contentTracing }, p) => contentTracing.stopRecording(p), `${outBase}-trace.json`)
  // Чи відповідає програма людині: від натискання «Пауза» до зупинки.
  const t1 = Date.now()
  await win.click(PLAY, { timeout: 60_000 })
  await playing(false)
  const pauseMs = Date.now() - t1
  await part("пауза", null, 0)
  if (has("--moves")) {
    // Повзунок ходить по 0,1 с.
    const place = (k) => Math.round(timeline.duration * k * 10) / 10
    await win.waitForTimeout(1200)
    await part("перемотали на паузі", place(0.6), 0, await now())
    await seekTo(place(0.6))
    await win.waitForTimeout(1500)
    const p1 = await now()
    await win.click(PLAY)
    await playing(true)
    await part("грати далі", place(0.6), 1, p1)
    await win.waitForTimeout(4000)
    const p2 = await now()
    await seekTo(place(0.3))
    await part("перемотали під час гри", place(0.3), 1, p2)
    await win.waitForTimeout(5000)
    const p3 = await now()
    for (let i = 0; i < 5; i++) await win.evaluate(() => document.querySelector('button[aria-label="Швидше"]').click())
    await part("темп 150 %", null, 1.5, p3)
    // Живі партії складаються під новий темп — чекаємо, доки музика піде, і ще трохи.
    await win.waitForFunction(() => {
      const [a, b] = window.__cur.sync.slice(-2)
      return Math.abs((b[1] - a[1]) / (b[0] - a[0]) - 1.5) < 0.02
    }, undefined, { timeout: 20_000 }).catch(() => {})
    await win.waitForTimeout(3000)
    if (has("--shot")) await win.screenshot({ path: `${outBase}-3.png` })
    await win.click(PLAY)
    await playing(false)
    await part("друга пауза", null, 0)
    // Виділили іншу ноту — «Грати» з неї: з того разу, що найближчий до риски (повтори, куплети).
    const id = await win.evaluate(() => {
      const band = document.querySelector(".nota-cursor").getBoundingClientRect()
      const box = [...document.querySelectorAll(".nota-score g.notehead")].map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width && r.top > 330 && r.bottom < innerHeight - 40 && r.left > 60 && Math.abs(r.left - band.left) > 60)
      // Від середини видимих: та, на яку справді можна натиснути (не під лігою, словами чи іншою нотою).
      const from = Math.floor(box.length / 2)
      for (const { r } of [...box.slice(from), ...box.slice(0, from)]) {
        const [x, y] = [r.left + r.width / 2, r.top + r.height / 2]
        const hit = document.elementFromPoint(x, y)?.closest?.("[data-id^='e'], [id^='e']")
        const id = hit && (hit.getAttribute("data-id") ?? hit.id).replace(/n\d+$/, "")
        if (id && /^e\d+(_\d+){3}$/.test(id)) return { id, x, y }
      }
      return null
    })
    if (id) {
      await win.mouse.click(id.x, id.y)
      await win.waitForTimeout(1200)
      const near = await win.evaluate(() => Number(document.querySelector('input[aria-label="Перемотати"]').value))
      const at = timeline.events.filter((e) => e.id === id.id).map((e) => e.start - 0.02)
      const from = at.length ? Math.max(0, at.reduce((a, b) => (Math.abs(b - near) < Math.abs(a - near) ? b : a))) : null
      const p4 = await now()
      await win.click(PLAY)
      await playing(true)
      await part(`з виділеної ноти ${id.id}`, from, 1.5, p4)
      await win.waitForTimeout(4000)
      await win.click(PLAY)
      await playing(false)
      check("«Грати» — з виділеної ноти", from !== null, from === null ? `ноти ${id.id} у п'єсі нема` : "")
    } else check("«Грати» — з виділеної ноти", false, "на екрані не знайшлося ноти")
    await part("кінець", null, 0)
  }
  if (has("--away")) {
    const seen = () =>
      win.evaluate(() => {
        const line = document.querySelector(".nota-cursor")
        const r = line.getBoundingClientRect()
        let box = null
        for (let p = line.parentElement; p && !box; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) box = p
        const b = box?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight }
        const back = [...document.querySelectorAll(".nota-score button")].find((e) => /місця гри/.test(e.textContent))
        const k = back?.getBoundingClientRect()
        return { strip: Math.round(Math.min(r.bottom, b.bottom, innerHeight) - Math.max(r.top, b.top, 0)), top: Math.round(box ? box.scrollTop : scrollY), back: k?.width ? [Math.round(k.left + k.width / 2), Math.round(k.top + k.height / 2)] : null }
      })
    const p5 = await now()
    await win.click(PLAY)
    await playing(true)
    await part("далеко від риски", null, 1, p5)
    await win.waitForTimeout(800)
    const at = await win.evaluate(() => {
      const b = document.querySelector(".nota-score").getBoundingClientRect()
      return [b.left + b.width / 2, Math.max(b.top, 0) + 480]
    })
    await win.mouse.move(at[0], Math.min(at[1], H - 60))
    const first = await seen()
    // Далі, ніж висота рядка: угору чи вниз — куди є місце.
    const dir = await win.evaluate(() => {
      const b = [...document.querySelectorAll("*")].find((e) => e.querySelector(".nota-score") && /auto|scroll/.test(getComputedStyle(e).overflowY)) ?? document.documentElement
      return b.scrollHeight - b.clientHeight - b.scrollTop > 6000 || b.scrollTop < 6000 ? 1 : -1
    })
    for (let i = 0; i < 8; i++) {
      await win.mouse.wheel(0, dir * 700)
      await win.waitForTimeout(40)
    }
    await win.waitForTimeout(500)
    const far = await seen()
    await win.waitForTimeout(1500)
    const later = await seen()
    check("прогорнули далеко — ноти не смикаються назад", Math.abs(later.top - far.top) < 3 && later.strip < 24, `прокрутка ${first.top} → ${far.top} → ${later.top}`)
    check("і є кнопка «До місця гри»", !!later.back && !first.back, later.back ? `у точці ${later.back.join(", ")}` : "немає")
    if (has("--shot")) await win.screenshot({ path: `${outBase}-4.png` })
    if (later.back) {
      await win.mouse.click(...later.back)
      await win.waitForTimeout(900)
      const again = await seen()
      check("кнопка вертає до риски й зникає", again.strip > 40 && !again.back, JSON.stringify(again))
    }
    await win.click(PLAY)
    await playing(false)
    await part("останній кінець", null, 0)
  }
  await win.waitForTimeout(300)
  await win.evaluate(() => (window.__cur.on = false))
  const data = await win.evaluate(() => {
    const root = document.querySelector(".nota-score")
    const f = root.getBoundingClientRect()
    const ms = {}
    const xs = {}
    for (const el of root.querySelectorAll("svg [data-id], svg [id]")) {
      const id = el.getAttribute("data-id") ?? el.id
      if (/^m\d+$/.test(id) && !ms[id]) {
        // Межі такту — лінії нотоносців: рамка групи ширша (ліги тягнуться в наступні такти).
        const lines = [...el.querySelectorAll(":scope > g.staff > path")].map((p) => p.getBoundingClientRect()).filter((r) => r.width > 0)
        const all = lines.length ? lines : [el.getBoundingClientRect()]
        const left = Math.min(...all.map((r) => r.left)) - f.left
        // Де на початку рядка кінчаються ключ, знаки й розмір.
        const head = [...el.querySelectorAll(":scope > g.staff > g.clef, :scope > g.staff > g.keySig, :scope > g.staff > g.meterSig")].map((h) => h.getBoundingClientRect().right - f.left)
        ms[id] = { left, right: Math.max(...all.map((r) => r.right)) - f.left, head: Math.max(left, ...head), sys: [...document.querySelectorAll(".nota-score g.system")].indexOf(el.closest("g.system")), top: Math.min(...all.map((r) => r.top)) - f.top, bottom: Math.max(...all.map((r) => r.bottom)) - f.top }
      } else if (/^e\d+_\d+_\d+_\d+/.test(id)) {
        if (el.closest("[data-id^='Y']")) continue
        const r = (el.querySelector(".notehead") ?? el).getBoundingClientRect()
        if (!r.width) continue
        const x = r.left - f.left + r.width / 2
        if (xs[id] === undefined || x < xs[id]) xs[id] = x
      }
    }
    const { frames, sync, loaf, anims } = window.__cur
    return { frames, sync, loaf, anims, ms, xs }
  })
  writeFileSync(`${outBase}-cursor.json`, JSON.stringify({ ...data, parts, steadyFrom, steadyTo, scrolled }))

  // ── Де риска, а де музика ──
  const { frames, sync, anims, ms, xs } = data
  sync.sort((a, b) => a[0] - b[0])
  /** Останній кадр не пізніше миті p. */
  const frameOf = (p) => {
    let lo = 0
    let hi = frames.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (frames[mid][1] <= p) lo = mid + 1
      else hi = mid
    }
    return Math.max(0, lo - 1)
  }
  /** Годинник звуку, що виходить із динаміків у мить p (годинник сторінки, мс). */
  const ctxAt = (p) => {
    const f = frames[frameOf(p)]
    return f[3] ? f[2] + (p - f[3]) / 1000 : f[4]
  }
  /** Час п'єси, який чути в мить p відрізка гри: за словами синтезатора в цьому ж відрізку; до першого звуку — місце старту. */
  const heardIn = (part, until, before) => {
    if (!part.rate) return () => null
    const own = sync.filter((s) => s[0] > ctxAt(part.at) - 0.05 && s[0] < ctxAt(until) + 0.3)
    // Стоїть (звук ще рахується) — час не йде: беремо лише ті пари, між якими п'єса йшла в цьому темпі.
    const live = own.filter((s, i) => [own[i - 1], own[i + 1]].some((n) => n && Math.abs((n[1] - s[1]) / (n[0] - s[0]) - part.rate) < 0.02))
    if (!live.length) return () => null
    // Темп змінили посеред гри: пішла з місця, де стояла, поки рахувався звук.
    part.from ??= own.find((s, i) => own[i + 1]?.[1] === s[1])?.[1] ?? before
    part.silence = live[0][0] - (live[0][1] - part.from) / part.rate - ctxAt(part.at)
    return (p) => {
      const c = ctxAt(p)
      let s = live[0]
      for (const x of live) if (x[0] <= c) s = x
      return Math.max(part.from, s[1] + (c - s[0]) * part.rate)
    }
  }
  const boxes = timeline.measures.map((m) => ms[`m${m.index}`] ?? null)
  const tracks = timeline.measures.map((m, mi) => {
    const box = boxes[mi]
    if (!box) return null
    const at = new Map()
    for (const e of timeline.events) {
      if (e.start >= m.end) break
      if (e.start < m.start - 1e-6 || e.measure !== m.index || xs[e.id] === undefined) continue
      const k = Math.round(e.start * 1000)
      if (!at.has(k) || xs[e.id] < at.get(k)) at.set(k, xs[e.id])
    }
    const notes = [...at.entries()].sort((a, b) => a[0] - b[0]).map(([k, x]) => ({ t: k / 1000, x }))
    for (let i = 1; i < notes.length; i++) notes[i].x = Math.max(notes[i].x, notes[i - 1].x)
    const pad = Math.min(10, (box.right - box.left) * 0.06)
    const start = (box.head > box.right - pad ? box.left : box.head) + pad
    const pts = []
    if (!notes.length || notes[0].t > m.start + 0.02) pts.push({ t: m.start, x: notes.length ? Math.min(notes[0].x, start) : start })
    pts.push(...notes, { t: m.end, x: Math.max(box.right - pad, notes[notes.length - 1]?.x ?? 0) })
    return { box, pts }
  })
  // Наступний такт одразу праворуч — риска їде до його першої ноти, не спиняючись перед рискою.
  tracks.forEach((tr, i) => {
    const next = tracks[i + 1]
    if (tr && next && next.box.sys === tr.box.sys && Math.abs(next.box.left - tr.box.right) < 40) tr.pts[tr.pts.length - 1].x = Math.max(tr.pts[tr.pts.length - 1].x, next.pts[0].x)
  })
  /** Який час показує риска: найближчий до справжнього з усіх місць п'єси, де вона могла б так стояти. */
  const shownTime = (x, top, height, near) => {
    let best = null
    tracks.forEach((tr) => {
      // Риска стоїть на весь рядок: від верхнього нотоносця до нижнього.
      if (!tr || top > tr.box.top + 2 || top + height < tr.box.bottom - 2 || x < tr.box.left - 12 || x > tr.box.right + 60) return
      for (let i = 0; i + 1 < tr.pts.length; i++) {
        const a = tr.pts[i]
        const b = tr.pts[i + 1]
        const lo = Math.min(a.x, b.x) - 2.5
        const hi = Math.max(a.x, b.x) + 2.5
        if (x < lo || x > hi) continue
        const k = b.x === a.x ? 0 : Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x)))
        // Риска стоїть на місці, поки час іде (нота за нотою в одній точці), — будь-який час цього відрізка.
        const t = b.x - a.x < 1 ? Math.max(a.t, Math.min(b.t, near)) : a.t + (b.t - a.t) * k
        if (best === null || Math.abs(t - near) < Math.abs(best - near)) best = t
      }
    })
    return best
  }
  /** Де на екрані риска в мить p: анімацію веде браузер (картинка на екрані — кадром пізніше), без неї — як у кадрі. */
  const stripAt = (p) => {
    const f = frames[frameOf(p)]
    const a = anims?.[f[12]]
    if (!a) return f[5]
    const k = Math.max(0, Math.min(1, (p - 16.7 - f[13]) / a.dur))
    let i = 0
    while (i + 2 < a.keys.length && a.keys[i + 1][0] <= k) i++
    const [u, v] = [a.keys[i], a.keys[i + 1]]
    return u[1] + (v[1] - u[1]) * (v[0] > u[0] ? Math.max(0, Math.min(1, (k - u[0]) / (v[0] - u[0]))) : 1) + 1.5
  }
  const measure = (from, to) => {
    const m = { err: [], errAt: [], hidden: 0, away: 0, lost: 0, total: 0, back: 0, awayAt: [] }
    let before = 0
    parts.forEach((part, i) => {
      const until = parts[i + 1]?.at ?? frames[frames.length - 1][1]
      const heard = heardIn(part, until, before)
      before = heard(until) ?? part.from ?? before
      let last = null
      for (let p = Math.max(from, part.at); p < Math.min(to, until); p += 16.7) {
        const f = frames[frameOf(p)]
        m.total++
        if (!(f[8] > 0.05 && f[7] > 0)) {
          m.hidden++
          continue
        }
        if (f[9] < 40 || !f[11]) {
          m.away++
          m.awayAt.push(p)
        }
        const h = heard(p)
        if (h === null) continue
        const x = stripAt(p)
        // Назад у тому самому рядку риска не їде (повтор — виняток: тоді назад іде й музика).
        if (last && last.top === f[6] && x < last.x - 2 && h > last.h) m.back++
        last = { top: f[6], x, h }
        const t = shownTime(x, f[6], f[7], h)
        if (t === null) m.lost++
        else {
          m.err.push(t - h)
          m.errAt.push([p, t - h])
        }
      }
    })
    m.abs = m.err.map(Math.abs).sort((a, b) => a - b)
    m.q = (k) => m.abs[Math.min(m.abs.length - 1, Math.floor(m.abs.length * k))] ?? NaN
    m.share = (n) => `${((100 * n) / Math.max(1, m.total)).toFixed(1)} %`
    m.over = (s) => m.abs.filter((x) => x > s).length
    return m
  }
  const steady = measure(steadyFrom, steadyTo)
  const shot = frames.filter((f) => f[1] >= steadyFrom && f[1] <= steadyTo)
  const gaps = shot.slice(1).map((f, i) => f[1] - shot[i][1])
  const span = (shot[shot.length - 1][1] - shot[0][1]) / 1000
  console.log(`кадрів за секунду ${(gaps.length / span).toFixed(1)}; сторінка стояла довше 100 мс — ${gaps.filter((g) => g > 100).length} разів, довше 250 мс — ${gaps.filter((g) => g > 250).length}, найдовше ${Math.round(Math.max(...gaps))} мс`)
  console.log(`риска й музика: половина часу — у межах ${(steady.q(0.5) * 1000).toFixed(0)} мс, 90 % — ${(steady.q(0.9) * 1000).toFixed(0)} мс, найгірше ${(steady.q(1) * 1000).toFixed(0)} мс; середній зсув ${((1000 * steady.err.reduce((a, b) => a + b, 0)) / Math.max(1, steady.err.length)).toFixed(0)} мс (мінус — риска позаду)`)
  check("риску видно весь час", steady.hidden + steady.away <= steady.total * 0.005, `схована ${steady.share(steady.hidden)}, поза видимою частиною нот ${steady.share(steady.away)}`)
  check("риска там, де звучить (до 0,1 с)", steady.err.length > 0 && steady.over(0.1) + steady.lost <= steady.total * 0.03, `далі ніж 0,1 с — ${steady.share(steady.over(0.1))}, 0,25 с — ${steady.share(steady.over(0.25))}, 1 с — ${steady.share(steady.over(1))}; не на своєму місці — ${steady.share(steady.lost)}`)
  check("риска не смикається назад", steady.back === 0, steady.back ? `${steady.back} разів` : "")
  check("сторінка встигає", gaps.filter((g) => g > 250).length === 0)
  check("«Пауза» слухається одразу", pauseMs < 400, `${pauseMs} мс`)
  // Кожен відрізок від самого початку: старт, перемотування, пауза, темп.
  parts.forEach((part, i) => {
    const until = parts[i + 1]?.at ?? frames[frames.length - 1][1]
    // Там риски й не має бути видно (--away перевіряє своє сам).
    if (part.name === "далеко від риски") return
    // Перші миті після перемотування сторінка ще гортає ноти до риски.
    const m = measure(part.at + 700, until)
    if (m.total < 10) return
    // Синтезатор каже свій час раз на секунду: коротший відрізок звіряти нема з чим.
    if (part.rate && !m.err.length && until - part.at < 2600) return
    const first = measure(part.at, Math.min(part.at + 1500, until))
    /** За скільки після дії людини риска стала на місце (поки сторінка не відповіла, вона ще на старому); один кадр на стику рядків — не затримка. */
    const settled = first.errAt.reduce((ms, [p, e], i, all) => (Math.abs(e) > 0.1 && Math.abs(all[i + 1]?.[1] ?? 0) > 0.1 ? p - part.at + 34 : ms), 0)
    // Людина натиснула — риска має бути на новому місці до першого звуку звідти (чи за чверть секунди, якщо звук раніше).
    const prompt = settled <= Math.max(250, (part.silence ?? 0) * 1000)
    if (has("--trace") && part.rate) console.log(`  ${part.name}: ${first.errAt.filter((_, i) => i % 3 === 0).map(([p, e]) => `${Math.round(p - part.at)}:${Math.round(e * 1000)}`).join(" ")}`)
    const say = part.rate ? `звук за ${part.silence?.toFixed(1)} с, риска на місці за ${settled.toFixed(0)} мс, далі 90 % — у межах ${(m.q(0.9) * 1000).toFixed(0)} мс` : `стоїть`
    let still = true
    if (!part.rate) {
      const xs = frames.filter((f) => f[1] > part.at + 700 && f[1] < until).map((f) => `${f[5].toFixed(1)} ${f[6].toFixed(1)}`)
      still = new Set(xs).size <= 1
      if (!still) console.log(`  ${part.name}: риска стояла в кількох місцях — ${[...new Set(xs)].slice(0, 6).join(" | ")}`)
      if (part.from !== null) {
        const f = frames[frameOf(until - 1)]
        const t = shownTime(f[5], f[6], f[7], part.from)
        still &&= t !== null && Math.abs(t - part.from) < 0.05
        if (!still) console.log(`  ${part.name}: риска показує ${t?.toFixed(3)} с, синтезатор стоїть на ${part.from.toFixed(3)} с`)
      }
    }
    check(`  ${part.name}`, still && (!part.rate || m.err.length > 0) && m.hidden + m.away <= m.total * 0.02 && m.over(0.1) + m.lost <= m.total * 0.05 && prompt, `${say}; не видно ${m.share(m.hidden + m.away)}`)
  })
  if (scrolled) {
    const after = frames.filter((f) => f[1] > scrolled + 300 && f[1] < steadyTo)
    console.log(`після гортання коліщатком риску видно в ${after.filter((f) => f[9] >= 40 && f[8] > 0.05).length} із ${after.length} кадрів`)
  }
  // Куди йде час довгих кадрів.
  const loaf = data.loaf.filter((e) => e.at >= steadyFrom && e.at <= steadyTo)
  if (loaf.length) {
    const sum = (k) => Math.round(loaf.reduce((a, e) => a + e[k], 0))
    const by = new Map()
    for (const e of loaf) for (const [d, , inv, fn, url] of e.scripts) by.set(`${inv || "?"} ${fn || ""} ${url || ""}`, (by.get(`${inv || "?"} ${fn || ""} ${url || ""}`) ?? 0) + d)
    console.log(`довгих кадрів ${loaf.length}, разом ${sum("ms")} мс за ${span.toFixed(1)} с: стиль, розкладка й малювання ${sum("style")} мс, скрипти ${[...by.values()].reduce((a, b) => a + b, 0)} мс`)
    for (const [k, v] of [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)) console.log(`   ${v} мс — ${k}`)
  }
  check("помилок сторінки немає", errors.length === 0, errors.join(" | ").slice(0, 400))
} catch (e) {
  console.log("✗ перевірка впала:", String(e.stack ?? e).slice(0, 700))
  failed++
} finally {
  clearTimeout(watchdog)
  await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 8000))])
  try {
    process.kill(app.process().pid, "SIGKILL")
  } catch {
    // уже закрилась
  }
  rmSync(TMP, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
