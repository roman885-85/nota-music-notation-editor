// Самоперевірка живих нот у зібраній програмі (lib/nota/live): відкриває партитуру, грає її і записує окремо звук
// синтезатора й звук живих рядків — тим самим потоком відліків, тож видно, чи йдуть вони разом. У колонки звук не
// виходить (вихід заглушено). Дані людини не чіпає: своя тимчасова тека налаштувань, партитура — копія.
//   npm run build && node scripts/live-check.mjs <файл.nota> <вихід без розширення> [--sec 14] [--no-live] [--seek 100] [--tempo] [--site]
// --seek S — посеред гри перемотати на S секунд і грати далі; --tempo — потім ще сповільнити гру до 80 %.
// Миті цих дій (секунди запису) — у <вихід>-app.json, поле marks.
// --no-live — та сама гра без живих нот (усе банками, як було): для порівняння навантаження й пам'яті.
// --site — файли звуку приходять, як із сайту (site-net.mjs): шматками, із затримкою (--latency 60, мс) і обмеженою
// швидкістю (--rate 4, МБ/с), — програвач качає лише потрібні записи. Показує, скільки чого скачано.
// Лише незапакована збірка (dist/).
// Виходи: <вихід>-app.f32 — 4 канали впереміш (синтезатор Л, П; живі рядки Л, П), частота — у <вихід>-app.json
// разом із журналом живих нот (стани звукового потоку, готовність, помилки).
import { spawnSync } from "node:child_process"
import { _electron as electron } from "playwright-core"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { siteNet, traffic } from "./site-net.mjs"
import { withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const [docPath, outBase] = args
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d)
const FROM = Number(opt("--from", "0"))
const SEC = Number(opt("--sec", "14"))
if (!docPath || !outBase) {
  console.error("node scripts/live-check.mjs <файл.nota> <вихід без розширення> [--from 0] [--sec 14]")
  process.exit(2)
}
const TMP = mkdtempSync(join(tmpdir(), "nota-live-check-"))
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))
const doc = join(TMP, basename(docPath))
copyFileSync(docPath, doc)

const packaged = process.env.NOTA_APP
if (packaged) {
  console.error("Запис звуку працює лише з незапакованою збіркою (dist/): записувач кладеться поруч зі сторінкою.")
  process.exit(2)
}
// Записувач звуку — модуль звукового потоку поруч зі сторінкою (на час перевірки).
const recorder = join(DESK, "dist/renderer/__tap-recorder.js")
writeFileSync(
  recorder,
  `class TapRecorder extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(4 * 4800); this.n = 0 }
  process(inputs) {
    const x = inputs[0]
    const len = x && x[0] ? x[0].length : 128
    for (let i = 0; i < len; i++) for (let c = 0; c < 4; c++) this.buf[this.n++] = x && x[c] ? x[c][i] : 0
    if (this.n + 4 * 128 > this.buf.length) {
      const out = this.buf.slice(0, this.n)
      this.port.postMessage(out, [out.buffer])
      this.n = 0
    }
    return true
  }
}
registerProcessor("tap-recorder", TapRecorder)
`,
)
// Без живих нот: перелік пакетів у зібраній програмі на час перевірки ховаємо (повертається в кінці).
const index = join(DESK, "dist/renderer/live/index.json")
const hidden = `${index}.off`
const NO_LIVE = args.includes("--no-live") && !packaged
if (NO_LIVE && existsSync(index)) renameSync(index, hidden)
const app = await electron.launch({
  executablePath: packaged || join(DESK, "node_modules/electron/dist", process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : process.platform === "win32" ? "electron.exe" : "electron"),
  args: ["--no-sandbox", `--user-data-dir=${userData}`, ...(packaged ? [] : [DESK]), doc],
  cwd: DESK,
  env: withSounds(),
})
// Сторінка зависла — не чекаємо вічно: програму закриваємо самі.
const watchdog = setTimeout(() => {
  console.log("✗ перевірка не вклалась у 5 хвилин — програму закрито")
  try {
    process.kill(app.process().pid, "SIGKILL")
  } catch {
    // уже закрилась
  }
  if (NO_LIVE && existsSync(hidden)) renameSync(hidden, index)
  rmSync(recorder, { force: true })
  process.exit(3)
}, 300_000)
const errors = []
const consoleLog = []
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}
try {
  const win = await app.firstWindow()
  win.on("pageerror", (e) => errors.push(e.message))
  win.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") consoleLog.push(`${m.type()}: ${m.text()}`.slice(0, 300))
  })
  await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
  const net = args.includes("--site") ? await siteNet(app, win, join(DESK, "dist/renderer"), { latency: Number(opt("--latency", "60")), rate: Number(opt("--rate", "4")) * 1e6 }) : null
  // Запис: усе, що йшло б у колонки, йде в заглушений вихід; звук синтезатора й живих рядків — у 4 канали одного запису.
  await win.evaluate(() => {
    const tap = (window.__tap = { sr: 0, chunks: [], on: false, nodes: [] })
    window.__notaLiveLog = []
    const connect = AudioNode.prototype.connect
    const setup = (ctx) => {
      if (ctx.__tap) return ctx.__tap
      tap.sr = ctx.sampleRate
      const sink = ctx.createGain()
      sink.gain.value = 0
      connect.call(sink, ctx.destination)
      const merger = ctx.createChannelMerger(4)
      // Записувач — у звуковому потоці (не губить відліків, коли сторінка зайнята малюванням нот).
      ctx.audioWorklet.addModule("/__tap-recorder.js").then(() => {
        const rec = new AudioWorkletNode(ctx, "tap-recorder", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 4, channelCountMode: "explicit", channelInterpretation: "discrete" })
        connect.call(merger, rec)
        connect.call(rec, sink)
        rec.port.onmessage = (e) => {
          if (tap.on) tap.chunks.push(e.data)
        }
        tap.ready = true
      })
      const group = (first) => {
        const sum = ctx.createGain()
        sum.channelCount = 2
        sum.channelCountMode = "explicit"
        const split = ctx.createChannelSplitter(2)
        connect.call(sum, split)
        connect.call(split, merger, 0, first)
        connect.call(split, merger, 1, first + 1)
        return sum
      }
      return (ctx.__tap = { sink, synth: group(0), live: group(2) })
    }
    AudioNode.prototype.connect = function (dest, ...rest) {
      const ctx = this.context
      if (ctx instanceof AudioContext) {
        const t = setup(ctx)
        if (this instanceof AudioWorkletNode && dest instanceof AudioNode) {
          // живі рядки — один вихід без входів; синтезатор — решта
          const live = this.numberOfInputs === 0 && this.numberOfOutputs === 1
          tap.nodes.push({ live, outputs: this.numberOfOutputs, output: rest[0] ?? 0 })
          connect.call(this, live ? t.live : t.synth, rest[0] ?? 0)
        }
        if (dest === ctx.destination) return connect.call(this, t.sink, ...rest)
      }
      return connect.call(this, dest, ...rest)
    }
  })
  // Справжня пам'ять сторінки на Mac: «робочий набір» Electron не рахує стисненого системою й від запуску до запуску
  // різниться на гігабайт (26.12 — 2,1 ГБ, 27.12 — 3,6 на тих самих нотах).
  const feet = []
  const foot = async (what) => {
    if (process.platform !== "darwin") return
    const pid = await app.evaluate(({ app }) => app.getAppMetrics().find((m) => m.type === "Tab")?.pid)
    const out = spawnSync("footprint", [String(pid)], { encoding: "utf8" }).stdout ?? ""
    const m = /Footprint:\s*([\d.]+)\s*(KB|MB|GB)/.exec(out)
    if (m) feet.push({ what, mb: Math.round(Number(m[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2]]), table: out })
  }
  // Чи встигає сама сторінка: кадри, між якими минуло понад 50 мс.
  await win.evaluate(() => {
    window.__frames = []
    let last = performance.now()
    const loop = () => {
      const now = performance.now()
      if (now - last > 50) window.__frames.push([Math.round(now), Math.round(now - last)])
      last = now
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })
  await win.evaluate(() => (window.__tap.on = true))
  await foot("ноти відкрито")
  const t0 = Date.now()
  // Кнопка гри редактора (у палітрі нот є ще кнопка «Пауза» — це пауза-нота, не гра).
  const PLAY = 'button[title^="Грати з виділеної ноти"]'
  await win.click(PLAY)
  const played = await win
    .waitForSelector(`${PLAY}:has-text("Пауза")`, { timeout: 120_000 })
    .then(() => true)
    .catch(() => false)
  check("гра пішла", played, `${((Date.now() - t0) / 1000).toFixed(1)} с від натискання`)
  if (net) console.log(`до початку гри скачано ${(traffic(await net.log()).total / 1e6).toFixed(2)} МБ`)
  const marks = []
  /** Позначка: скільки секунд звуку вже записано на цю мить. */
  const mark = async (what) => marks.push({ what, at: await win.evaluate(() => window.__tap.chunks.reduce((n, x) => n + x.length, 0) / 4 / window.__tap.sr) })
  await mark("грає")
  await win.waitForTimeout(SEC * 1000)
  if (args.includes("--seek")) {
    const to = Number(opt("--seek", "100"))
    await mark(`перемотка на ${to}`)
    await win.evaluate((v) => {
      const el = document.querySelector('input[aria-label="Перемотати"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(v))
      el.dispatchEvent(new Event("input", { bubbles: true }))
      el.dispatchEvent(new Event("change", { bubbles: true }))
    }, to)
    await win.waitForTimeout(10_000)
  }
  if (args.includes("--tempo")) {
    await mark("темп 80")
    await win.click('button[aria-label="Повільніше"]')
    await win.click('button[aria-label="Повільніше"]')
    await win.waitForTimeout(12_000)
  }
  await mark("пауза")
  const t1 = Date.now()
  const paused = await win
    .click(PLAY, { timeout: 15_000 })
    .then(() => win.waitForSelector(`${PLAY}:has-text("Грати")`, { timeout: 15_000 }))
    .then(() => true)
    .catch(() => false)
  check("«Пауза» спиняє гру", paused, `${((Date.now() - t1) / 1000).toFixed(1)} с`)
  await foot("після гри")
  await win.waitForTimeout(800)
  await win.evaluate(() => (window.__tap.on = false))
  if (net) {
    const t = traffic(await net.log())
    console.log(`скачано ${(t.total / 1e6).toFixed(2)} МБ за ${t.requests} запитів:\n  ${t.lines.slice(0, 12).join("\n  ")}`)
  }
  const info = await win.evaluate(() => ({ sr: window.__tap.sr, blocks: window.__tap.chunks.length, nodes: window.__tap.nodes, log: window.__notaLiveLog, frames: window.__frames }))
  const mem = await app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ type: m.type, mb: Math.round(m.memory.workingSetSize / 1024), cpu: Math.round(m.cpu.percentCPUUsage) })))
  console.log("пам'ять процесів, МБ:", mem.map((m) => `${m.type} ${m.mb}`).join(", "))
  if (feet.length) console.log(`пам'ять сторінки за системою (footprint, разом зі стисненою), МБ: ${feet.map((f) => `${f.what} ${f.mb}`).join(", ")}`)
  const slow = info.frames.filter((f) => f[1] > 250)
  console.log(`кадри сторінки: довших за 50 мс — ${info.frames.length}, за 250 мс — ${slow.length}, найдовший ${Math.max(0, ...info.frames.map((f) => f[1]))} мс`)
  // звук — частинами (великий рядок одним шматком не проходить)
  const parts = []
  for (let i = 0; i < info.blocks; i += 40) {
    const b64 = await win.evaluate(
      ([a, b]) => {
        const blocks = window.__tap.chunks.slice(a, b)
        const n = blocks.reduce((s, x) => s + x.length, 0)
        const all = new Float32Array(n)
        let o = 0
        for (const x of blocks) {
          all.set(x, o)
          o += x.length
        }
        const u8 = new Uint8Array(all.buffer)
        let s = ""
        for (let k = 0; k < u8.length; k += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(k, k + 0x8000))
        return btoa(s)
      },
      [i, i + 40],
    )
    parts.push(Buffer.from(b64, "base64"))
  }
  const audio = Buffer.concat(parts)
  writeFileSync(`${outBase}-app.f32`, audio)
  const statuses = info.log.filter((x) => x.what === "status")
  const last = statuses[statuses.length - 1]?.m
  const unders = statuses.filter((x) => x.m.under).length
  writeFileSync(`${outBase}-app.json`, JSON.stringify({ sr: info.sr, channels: 4, from: FROM, marks, nodes: info.nodes, log: info.log, frames: info.frames, mem, feet, errors, console: consoleLog }, null, 1))
  console.log("позначки, с запису:", marks.map((m) => `${m.what} ${m.at.toFixed(1)}`).join("; "))
  // Партитура без живих рядків (гітари, клавіші, ударні, «окремі ноти»): рушія живих нот немає — і перевіряти в ньому нічого.
  const liveLines = info.log.some((x) => x.what === "score" && x.m.lines > 0)
  if (!NO_LIVE && !liveLines) console.log("живих рядків у цій партитурі немає — усе грає синтезатор")
  if (!NO_LIVE && liveLines) {
    check("звуковий потік живих нот бачить секвенсор", !!last?.hooked, JSON.stringify(last ?? null))
    check("живі рядки складено", info.log.some((x) => x.what === "planned" && x.m.lines.length > 0), info.log.filter((x) => x.what === "planned").map((x) => `${x.m.lines.length} рядків за ${x.m.ms} мс`).join("; "))
    check("помилок робітників немає", !info.log.some((x) => x.what === "error"), info.log.filter((x) => x.what === "error").map((x) => x.m.message).join("; "))
    // Мить між зміною темпу й зупинкою секвенсора — кілька блоків; довше — живі рядки «випали» з музики.
    const starved = last?.starved ?? 0
    check("під час гри звуку вистачало", starved < 0.1, `гра без звуку живих рядків: ${starved.toFixed(3)} с (станів «бракує звуку»: ${unders} із ${statuses.length})`)
    // Погано — коли звуковий потік грає, а сторінка вважає, що гра стоїть, і ніхто її не притримує (луна паузи
    // прийшла після «грати»). Один-два таких стани поспіль — запізнілі повідомлення, далі — розлад.
    const mirror = info.log.filter((x) => x.what === "mirror" && x.m.playing && x.m.paused && x.m.status === "playing" && !x.m.hold && x.m.busy === 0)
    check("сторінка й звуковий потік однаково знають, чи йде гра", mirror.length <= 2, `розбіжностей: ${mirror.length}`)
    const stalled = info.log.filter((x) => x.what === "tick-stalled" || x.what === "tick-foreign")
    check("гру не спинено помилково", stalled.length === 0, stalled.map((x) => `${x.what} ${x.at}`).join("; "))
    const aheads = statuses.filter((x) => x.m.playing).map((x) => x.m.ahead)
    console.log(`запас звуку під час гри, с: найменший ${Math.min(...aheads)}, найбільший ${Math.max(...aheads)}; запитів готовності: ${info.log.filter((x) => x.what === "need").length}`)
  } else if (NO_LIVE) check("живих нот немає (перевірка без них)", !liveLines, `${info.log.length} записів журналу`)
  check("помилок сторінки немає", errors.length === 0, errors.join("; ").slice(0, 400))
  console.log(`запис: ${(audio.length / 16 / info.sr).toFixed(1)} с, ${info.sr} Гц, вузлів: ${JSON.stringify(info.nodes.slice(0, 6))}`)
  const uniq = [...new Set(consoleLog)]
  if (uniq.length) console.log("консоль:", uniq.slice(0, 8).join("\n  "))
} finally {
  // Вікно може спитати «Зберегти зміни?» — не чекаємо: це тимчасова копія.
  const pid = app.process().pid
  await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 4000))])
  try {
    process.kill(pid, "SIGKILL")
  } catch {
    // уже закрилась
  }
  if (NO_LIVE && existsSync(hidden)) renameSync(hidden, index)
  rmSync(recorder, { force: true })
  rmSync(TMP, { recursive: true, force: true })
  clearTimeout(watchdog)
}
process.exit(failed ? 1 : 0)
