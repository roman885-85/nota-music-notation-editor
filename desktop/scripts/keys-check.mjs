// Самоперевірка механіки клавішних у зібраній програмі (29.12): стук клавіші, відгук струни під демпфером і педаль мають
// звучати, коли їхні записи є, — і рояль має грати, як грав, коли їх немає (доповнення від Nota до 1.0.36). У колонки
// нічого не грає (вихід заглушено). Дані людини не чіпає: своя тимчасова тека налаштувань, ноти — тут же.
//   npm run build && node scripts/keys-check.mjs [--keep <тека>]
// Перевіряє: 1) з усіма записами гра збігається з еталоном «з механікою» (tools/sound/render.ts, той самий MIDI);
// 2) зі старими записами рояля гра починається без жодних запитань і збігається з еталоном «без механіки» — зайвих нот
// немає; 3) запис у WAV — так само в обох випадках.
import { _electron as electron } from "playwright-core"
import { spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { libraryCatalog, withSounds } from "./test-env.mjs"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const REPO = dirname(DESK)
const TMP = mkdtempSync(join(tmpdir(), "nota-keys-check-"))
const KEEP = process.argv.includes("--keep") ? process.argv[process.argv.indexOf("--keep") + 1] : ""
if (KEEP) mkdirSync(KEEP, { recursive: true })
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}

// Акорд і довга пауза — чути, що лишається після клавіш; далі — з педаллю; і акорд у самому кінці твору. Доля — секунда.
const rest = { d: "2.", r: true }
const doc = {
  nota: 1,
  meta: { title: "Перевірка механіки" },
  parts: [{ id: "P1", name: "Фортепіано", program: 0, auto: false, staves: [{ clef: "G" }, { clef: "F" }] }],
  measures: [
    { time: "4/4", key: 0, tempo: { bpm: 60, beat: "4" }, s: [{ v: [[{ d: "4", n: ["E4", "G4", "C5"], dyn: "f" }, rest]] }, { v: [[{ d: "4", n: ["C3"] }, rest]] }] },
    { s: [{ v: [[{ d: "4", n: ["F4", "A4", "D5"], ped: "d" }, { d: "2", r: true }, { d: "4", r: true, ped: "u" }]] }, { v: [[{ d: "4", n: ["D3"] }, rest]] }] },
    { s: [{ v: [[rest, { d: "4", n: ["E4", "G4", "C5"] }]] }, { v: [[rest, { d: "4", n: ["C3"] }]] }] },
  ],
}
const file = join(TMP, "механіка.nota")
writeFileSync(file, JSON.stringify(doc))

/** Еталон — той самий MIDI через той самий синтезатор без програми: моно, 48 кГц. */
function reference(mechanics) {
  const out = join(TMP, `ref-${mechanics}.f32`)
  const r = spawnSync(process.execPath, [join(REPO, "tools/scan-ts/run.mjs"), "../sound/render.ts", file, out, "--opt", JSON.stringify({ mechanics })], { cwd: REPO, encoding: "utf8" })
  if (r.status !== 0) throw new Error(`еталон не порахувався: ${r.stderr || r.stdout}`)
  const b = readFileSync(out)
  const x = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
  const mono = new Float32Array(x.length / 2)
  for (let i = 0; i < mono.length; i++) mono[i] = (x[2 * i] + x[2 * i + 1]) / 2
  return mono
}
const refs = { with: reference(true), without: reference(false) }

const SR = 48000
/** Тихіше за це (дБ) — тиша: різниця між −100 і −140 нікому не чутна. */
const SILENCE = -90
/**
 * Гучність по 20 мс, дБ. Нуль часу — за 4 секунди до другого акорду: перший у знятому звуці буває без початку (запис
 * вмикається, коли двигун уже грає), а другий завжди цілий.
 */
function curve(x, sr) {
  const h = sr / 50
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
  const hit = (from) => {
    for (let i = from; i < x.length; i++) if (Math.abs(x[i]) > 0.05 * peak) return i
    return x.length
  }
  const zero = hit(hit(0) + Math.round(2.5 * sr)) - 4 * sr
  const out = []
  for (let i = 0; zero + (i + 1) * h <= x.length; i++) {
    let s = 0
    for (let k = Math.round(zero + i * h); k < Math.round(zero + (i + 1) * h); k++) s += (x[k] ?? 0) ** 2
    out.push(Math.max(SILENCE, 10 * Math.log10(s / h + 1e-12)))
  }
  return { db: out, peak }
}
const R = { with: curve(refs.with, SR).db, without: curve(refs.without, SR).db }
// Місця, де механіку чути (від другого акорду — 4-та секунда): перший акорд відпущено, педаль унизу, педаль відпущено,
// кінцевий акорд відпущено — твір уже скінчився.
const PLACES = [
  ["після відпущених клавіш", 1.1, 1.6],
  ["педаль унизу", 5.4, 7],
  ["після педалі", 7.24, 7.6],
  // Перед кінцем виконавець сповільнює: клавіші відпущено на 12,8-й секунді.
  ["після кінцевого акорду", 12.86, 13.3],
]
const mean = (db, ref, [a, b]) => {
  let s = 0
  let n = 0
  for (let i = Math.round(a * 50); i < Math.round(b * 50); i++, n++) s += Math.abs((db[i] ?? SILENCE) - ref[i])
  return s / n
}
const louder = (a, b, [from, to]) => {
  let s = 0
  for (let i = Math.round(from * 50); i < Math.round(to * 50); i++) s += a[i] - b[i]
  return s / (Math.round(to * 50) - Math.round(from * 50))
}
for (const [name, a, b] of PLACES) console.log(`  еталони, ${name}: з механікою гучніше на ${louder(R.with, R.without, [a, b]).toFixed(1)} дБ`)

const catalog = libraryCatalog()
const item = (id) => catalog.items.find((i) => i.id === id)
/** Записи, які лишились від попередньої Nota: рояль без механіки. */
function oldSounds(userData) {
  const sounds = join(userData, "addons", "sounds")
  mkdirSync(sounds, { recursive: true })
  const base = item("base")
  const piano = item("piano").files.find((f) => !f.name.includes("mech"))
  for (const f of [...base.files, piano]) copyFileSync(join(REPO, "public/soundfonts", f.name), join(sounds, f.name))
  writeFileSync(
    join(userData, "addons", "state.json"),
    JSON.stringify({
      library: { base: { files: Object.fromEntries(base.files.map((f) => [f.name, f.sha256])), overlays: [], title: base.title, group: base.group, date: base.date, base: true } },
      sounds: { bells: { files: { [piano.name]: piano.sha256 }, overlays: [{ program: 0, file: piano.name }, { program: 1, file: piano.name }] } },
      seen: true,
      known: catalog.items.map((i) => `sounds:${i.id}`),
    }),
  )
}

async function run(name, old) {
  const userData = join(TMP, name)
  mkdirSync(userData, { recursive: true })
  writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true, libraryOffered: true, lastUpdateCheck: Date.now() }))
  if (old) oldSounds(userData)
  const app = await electron.launch({
    executablePath: join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
    args: ["--no-sandbox", `--user-data-dir=${userData}`, DESK, file],
    cwd: DESK,
    // Без мережі: бібліотека — та, з якою зібрано програму.
    env: old ? { ...process.env, NOTA_DEBUG: "1", NOTA_SOUNDS: "", NOTA_LIBRARY: "http://127.0.0.1:9", NOTA_SITE: "http://127.0.0.1:9" } : withSounds(),
  })
  const pid = app.process().pid
  const errors = []
  try {
    const win = await app.firstWindow()
    win.on("pageerror", (e) => errors.push(e.message))
    await win.waitForSelector(".nota-score svg", { timeout: 120_000 })
    await win.evaluate(() => {
      // Вихід у колонки — у заглушений вузол; звук синтезатора — ще й у запис (як у perc-check.mjs).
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
    const s = await win.evaluate(() => window.nota.sounds())
    check(`${name}: рояль — nota-piano-v3, механіка — ${old ? "не завантажена" : "nota-piano-mech-v1"}`, s.overlays.some((o) => o.program === 0 && o.url.endsWith("nota-piano-v3.sf3")) && s.overlays.some((o) => o.program === 25000) === !old, s.overlays.filter((o) => o.program % 1000 < 2).map((o) => `${o.program} ${o.url.split("/").pop()}`).join(", "))
    await win.waitForTimeout(500)
    await win.evaluate(() => (window.__cap.on = true))
    await win.locator('button[aria-label="Грати"]').first().click()
    const playing = await win.waitForSelector('button[aria-label="Грати"]', { state: "detached", timeout: 60_000 }).then(() => true, () => false)
    check(`${name}: «Грати» грає одразу, нічого не питає`, playing && !(await win.locator(".nota-missing").count()))
    await win.waitForTimeout(15_000)
    const cap = await win.evaluate(() => {
      window.__cap.on = false
      const all = new Float32Array(window.__cap.chunks.reduce((n, c) => n + c.length, 0))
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
    if (KEEP) writeFileSync(join(KEEP, `${name}.f32`), raw)
    judge(`${name}, гра`, new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)), cap.sr, old)

    // Запис у файл — той самий звук.
    const out = join(TMP, `${name}.wav`)
    await app.evaluate(({ dialog }, p) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })), out)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("nota:command", "export-wav"))
    let size = -1
    for (let i = 0; i < 120; i++) {
      await win.waitForTimeout(500)
      const now = existsSync(out) ? statSync(out).size : -1
      if (now > 44 && now === size) break
      size = now
    }
    check(`${name}: звук записано у WAV`, size > 44, `${(size / 1e6).toFixed(1)} МБ`)
    if (KEEP && size > 44) copyFileSync(out, join(KEEP, `${name}.wav`))
    check(`${name}: помилок сторінки немає`, !errors.length, errors.slice(0, 3).join(" | "))
    return size > 44 ? out : null
  } finally {
    await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 4000))])
    try {
      process.kill(pid, "SIGKILL")
    } catch {
      // уже закрилась
    }
  }
}

/** Чи звук — як еталон свого випадку, а не як інший. */
function judge(name, x, sr, old) {
  const c = curve(x, sr)
  check(`${name}: звучить`, c.peak > 0.003, `${(x.length / sr).toFixed(1)} с, пік ${c.peak.toFixed(3)}`)
  // Гучність гри й еталона зводимо за другим акордом.
  const shift = R.without.slice(205, 245).reduce((s, v, i) => s + v - (c.db[i + 205] ?? SILENCE), 0) / 40
  const db = c.db.map((v) => Math.max(SILENCE, v + shift))
  const [mine, other] = old ? [R.without, R.with] : [R.with, R.without]
  for (const [place, ...at] of PLACES) {
    const near = mean(db, mine, at)
    const far = mean(db, other, at)
    const apart = Math.abs(louder(R.with, R.without, at)) > 1.5
    check(`${name}: ${place} — ${old ? "без механіки, як раніше" : "з механікою"}`, near < 1.5 && (!apart || far > near + 1), `різниця зі своїм еталоном ${near.toFixed(1)} дБ, з іншим — ${far.toFixed(1)}`)
  }
}

/** WAV → моно. */
function wav(path) {
  const b = readFileSync(path)
  const ch = b.readUInt16LE(22)
  const bits = b.readUInt16LE(34)
  let at = 12
  while (b.toString("latin1", at, at + 4) !== "data") at += 8 + b.readUInt32LE(at + 4) + (b.readUInt32LE(at + 4) & 1)
  const n = Math.floor(Math.min(b.readUInt32LE(at + 4), b.length - at - 8) / ((ch * bits) / 8))
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const p = at + 8 + (i * ch * bits) / 8
    let s = 0
    for (let k = 0; k < ch; k++) s += bits === 16 ? b.readInt16LE(p + 2 * k) / 32768 : bits === 24 ? b.readIntLE(p + 3 * k, 3) / 8388608 : b.readFloatLE(p + 4 * k)
    x[i] = s / ch
  }
  return { x, sr: b.readUInt32LE(24) }
}

try {
  const fresh = await run("нові записи", false)
  const old = await run("записи попередньої Nota", true)
  if (fresh && old) {
    // У файлі — ще й зал, тож порівнюємо два файли між собою: різниця є саме там, де звучить механіка.
    const [a, b] = [fresh, old].map((p) => {
      const w = wav(p)
      return curve(w.x, w.sr).db
    })
    const chord = mean(a, b, [0.1, 0.9])
    check("WAV: сам акорд однаковий в обох", chord < 0.3, `${chord.toFixed(2)} дБ`)
    for (const [place, ...at] of [PLACES[0], PLACES[3]]) {
      const tail = louder(a, b, at)
      check(`WAV: ${place} — з механікою чути більше`, tail > 0.3, `на ${tail.toFixed(1)} дБ`)
    }
  }
} finally {
  rmSync(TMP, { recursive: true, force: true })
}
console.log(failed ? `Не гаразд: ${failed}` : "Усе гаразд")
process.exit(failed ? 1 : 0)
