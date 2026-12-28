// Самоперевірка ударних у зібраній програмі (26.12): набори версії 2, литаври v4 і дерев'яна коробочка мають звучати
// записами, а не загальним банком. У колонки нічого не грає (вихід заглушено). Дані людини не чіпає: своя тимчасова
// тека налаштувань, партитура — згенерована (tools/sound/drums/perc-ref.ts).
//   npm run build && node scripts/perc-check.mjs
// Перевіряє: 1) у списку звуків програми — нові файли, і кожен віддається цілим; 2) усі вони є у вікні «Доповнення»
// — інструментом із розміром своїх файлів; 3) гра: відлік такту (коробочка набору, хоч ударного рядка й немає), литаври, коробочка — звук
// синтезатора, знятий у програмі, збігається з еталоном «із записами» й не збігається з еталоном «загальний банк».
import { _electron as electron } from "playwright-core"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { libraryCatalog, withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const REPO = dirname(DESK)
const TMP = mkdtempSync(join(tmpdir(), "nota-perc-check-"))
const REF = join(TMP, "ref")
const userData = join(TMP, "user-data")
mkdirSync(userData, { recursive: true })
writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true }))

/** Еталон (і партитура) на частоті sr: tools/sound/drums/perc-ref.ts. */
function reference(sr) {
  const r = spawnSync(process.execPath, [join(REPO, "tools/sound/live/run.mjs"), "../drums/perc-ref.ts", REF, "--sr", String(sr)], { cwd: REPO, encoding: "utf8" })
  if (r.status !== 0) throw new Error(`еталон не порахувався: ${r.stderr || r.stdout}`)
  const f32 = (name) => {
    const b = readFileSync(join(REF, name))
    return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
  }
  return { plan: JSON.parse(readFileSync(join(REF, "plan.json"), "utf8")), fresh: f32("ref-new.f32"), old: f32("ref-old.f32") }
}
let ref = reference(48000)
const doc = join(REF, "perc-check.nota")

/** Що в програмі має бути: програма (чи ключ набору) → файл. */
const WANT = {
  128000: "nota-drums-pearl-v2.sf3",
  128008: "nota-drums-zeppelin-v2.sf3",
  128016: "nota-drums-muldjord-v2.sf3",
  128032: "nota-drums-bop-v2.sf3",
  128040: "nota-drums-rods-v2.sf3",
  128060: "nota-drums-hand-v2.sf3",
  128048: "nota-drums-orchestra-v2.sf3",
  128064: "nota-drums-legacy-v1.sf3",
  128065: "nota-drums-legacy-orch-v1.sf3",
  47: "nota-timpani-v4.sf3",
  115: "nota-woodblock-v1.sf3",
  1115: "nota-legacy-perc-v1.sf3",
}

const app = await electron.launch({
  executablePath: join(DESK, "node_modules/electron/dist", process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : process.platform === "win32" ? "electron.exe" : "electron"),
  args: ["--no-sandbox", `--user-data-dir=${userData}`, DESK, doc],
  cwd: DESK,
  env: withSounds(),
})
const pid = app.process().pid
const watchdog = setTimeout(() => {
  console.log("✗ перевірка не вклалась у 5 хвилин — програму закрито")
  try {
    process.kill(pid, "SIGKILL")
  } catch {
    // уже закрилась
  }
  process.exit(3)
}, 300_000)
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}
const errors = []
try {
  const win = await app.firstWindow()
  win.on("pageerror", (e) => errors.push(e.message))
  await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
  await win.evaluate(() => {
    // Вихід у колонки — у заглушений вузол; звук синтезатора (вузол звукового потоку з багатьма виходами) — ще й у запис.
    const connect = AudioNode.prototype.connect
    window.__cap = { on: false, chunks: [], sr: 0 }
    AudioNode.prototype.connect = function (dest, ...rest) {
      const ctx = this.context
      if (ctx instanceof AudioContext && !ctx.__sink) {
        ctx.__sink = ctx.createGain()
        ctx.__sink.gain.value = 0
        connect.call(ctx.__sink, ctx.destination)
      }
      if (ctx instanceof AudioContext && this instanceof AudioWorkletNode && this.numberOfOutputs > 1) {
        if (!ctx.__tap) {
          ctx.__tap = ctx.createScriptProcessor(4096, 1, 1)
          connect.call(ctx.__tap, ctx.__sink)
          window.__cap.sr = ctx.sampleRate
          ctx.__tap.onaudioprocess = (e) => {
            if (window.__cap.on) window.__cap.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)))
          }
        }
        connect.call(this, ctx.__tap, rest[0] ?? 0)
      }
      if (ctx instanceof AudioContext && dest === ctx.destination) return connect.call(this, ctx.__sink, ...rest)
      return connect.call(this, dest, ...rest)
    }
  })

  // 1) Список звуків програми й самі файли.
  const served = await win.evaluate(async (want) => {
    const list = await (await fetch("/soundfonts/overlays.json", { cache: "no-store" })).json()
    const out = {}
    for (const [program, file] of Object.entries(want)) {
      const got = list.filter((o) => o.program === Number(program)).map((o) => o.url)
      const res = await fetch(`/soundfonts/${file}`)
      out[program] = { got, status: res.status, size: res.ok ? (await res.arrayBuffer()).byteLength : 0 }
    }
    return out
  }, WANT)
  for (const [program, file] of Object.entries(WANT)) {
    const s = served[program]
    const size = statSync(join(REPO, "public/soundfonts", file)).size
    check(`${program} → ${file}`, s.got.length === 1 && s.got[0] === `/soundfonts/${file}` && s.status === 200 && s.size === size, `у списку: ${s.got.join(", ") || "немає"}; файл ${s.status}, ${s.size} із ${size} байтів`)
  }

  // 2) Вікно «Доповнення»: кожен файл — у якомусь інструменті, і розмір того — разом з усіма файлами.
  const addons = await win.evaluate(async () => (await window.nota.addons.list()).addons.map((a) => ({ id: a.id, disk: a.disk })))
  const items = libraryCatalog().items
  const shown = (i) => addons.find((a) => a.id === `sounds:${i.id}`)
  const lost = Object.values(WANT).filter((f) => !items.some((i) => i.files.some((x) => x.name === f)))
  const wrong = items.filter((i) => i.files.some((x) => Object.values(WANT).includes(x.name))).filter((i) => shown(i)?.disk !== i.files.reduce((s, x) => s + x.size, 0))
  check("у «Доповненнях» — усі ударні, з розміром файлів", !lost.length && !wrong.length, [...lost, ...wrong.map((i) => `${i.id}: ${shown(i)?.disk ?? "немає"}`)].join(", "))

  // 3) Гра з відліком такту: знімаємо звук синтезатора.
  const mixer = await win.evaluate(() => [...document.querySelectorAll('button[aria-haspopup="dialog"][aria-label^="Інструмент: "]')].map((b) => b.getAttribute("aria-label")))
  check("рядки мікшера — литаври й дерев'яна коробочка, обидва записами (♪)", mixer.length >= 2 && /Литаври ♪ v4/.test(mixer[0]) && /коробочка ♪ v1/.test(mixer[1]), mixer.slice(0, 2).join(" | "))
  await win.click('button:has-text("Відлік такту")')
  await win.waitForTimeout(300)
  // «Грати» панелі програвача — з початку, з відліком (кнопка редактора грає з виділеної ноти, без відліку).
  await win.evaluate(() => (window.__cap.on = true))
  await win.click('button[aria-label="Грати"]')
  // Саму «Пауза» шукати не можна: так зветься й кнопка набору паузи.
  await win.waitForSelector('button[aria-label="Грати"]', { state: "detached", timeout: 120_000 })
  // Гра сама доходить до кінця: 14 с нот і хвіст.
  await win.waitForTimeout(16_500)
  const cap = await win.evaluate(() => {
    window.__cap.on = false
    const n = window.__cap.chunks.reduce((s, c) => s + c.length, 0)
    const all = new Float32Array(n)
    let at = 0
    for (const c of window.__cap.chunks) {
      all.set(c, at)
      at += c.length
    }
    const bytes = new Uint8Array(all.buffer)
    let bin = ""
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
    return { sr: window.__cap.sr, b64: btoa(bin) }
  })
  const raw = Buffer.from(cap.b64, "base64")
  const x = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
  // --keep <тека> — лишити знятий звук і еталони (розбиратись, коли не збіглось).
  const keep = process.argv.includes("--keep") ? process.argv[process.argv.indexOf("--keep") + 1] : ""
  if (cap.sr !== ref.plan.sr) ref = reference(cap.sr)
  if (keep) {
    mkdirSync(keep, { recursive: true })
    writeFileSync(join(keep, "capture.f32"), raw)
    for (const f of ["ref-new.f32", "ref-old.f32", "plan.json"]) writeFileSync(join(keep, f), readFileSync(join(REF, f)))
  }
  const SR = cap.sr
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
  check("синтезатор у програмі звучить", peak > 0.003, `знято ${(x.length / SR).toFixed(1)} с, ${SR} Гц, пік ${peak.toFixed(3)}`)

  // Початок гри в знятому звуці: перший удар відліку (еталон починається з нього). Потім кожен удар шукаємо поруч
  // із його місцем (±25 мс: синтезатор бере події на межі блоку) — найбільша нормована кореляція вікна в 80 мс.
  const first = x.findIndex((v) => Math.abs(v) > 0.1 * peak)
  const refFirst = ref.fresh.findIndex((v) => Math.abs(v) > 0.1 * ref.fresh.reduce((m, v) => Math.max(m, Math.abs(v)), 0))
  const W = Math.round(0.08 * SR)
  const LAG = Math.round(0.025 * SR)
  const corr = (r, at) => {
    // r — еталон; at — місце удару в еталоні (відліки).
    let rr = 0
    for (let i = 0; i < W; i++) rr += r[at + i] * r[at + i]
    let best = -1
    for (let lag = -LAG; lag <= LAG; lag++) {
      const s = at - refFirst + first + lag
      if (s < 0 || s + W > x.length) continue
      let xy = 0
      let xx = 0
      for (let i = 0; i < W; i++) {
        xy += r[at + i] * x[s + i]
        xx += x[s + i] * x[s + i]
      }
      const c = xx > 0 && rr > 0 ? xy / Math.sqrt(xx * rr) : 0
      if (c > best) best = c
    }
    return best
  }
  /** Наскільки два еталони самі схожі в цьому місці (той самий запис — тоді розрізнити нічим). */
  const same = (at) => {
    let ab = 0
    let aa = 0
    let bb = 0
    for (let i = 0; i < W; i++) {
      ab += ref.fresh[at + i] * ref.old[at + i]
      aa += ref.fresh[at + i] ** 2
      bb += ref.old[at + i] ** 2
    }
    return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0
  }
  for (const h of ref.plan.hits) {
    const at = Math.round(h.t * SR) + (refFirst - Math.round(ref.plan.hits[0].t * SR))
    const cn = corr(ref.fresh, at)
    const co = corr(ref.old, at)
    check(`${h.t.toFixed(2)} с — ${h.what}: звучить записом, а не загальним банком`, cn >= 0.9 && co < 0.6, `схожість із записом ${cn.toFixed(2)}, із загальним банком ${co.toFixed(2)} (еталони між собою ${same(at).toFixed(2)})`)
  }
  check("помилок сторінки немає", errors.length === 0, errors.slice(0, 3).join(" | "))
} finally {
  clearTimeout(watchdog)
  await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 4000))])
  try {
    process.kill(pid, "SIGKILL")
  } catch {
    // уже закрилась
  }
  rmSync(TMP, { recursive: true, force: true })
}
console.log(failed ? `Не гаразд: ${failed}` : "Усе гаразд")
process.exit(failed ? 1 : 0)
