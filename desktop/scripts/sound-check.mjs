// Звучать записи нових інструментів у самій програмі: та сама партія — у WAV без наборів і з наборами сайту
// (/api/nota/sounds, перевірка контрольних сум); звук мусить змінитися й не бути тишею.
//   npm run build && node scripts/sound-check.mjs [теку кешу наборів]
//   NOTA_APP=… — упакована програма (як у smoke.mjs)
import { _electron as electron } from "playwright-core"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const DESK = dirname(dirname(fileURLToPath(import.meta.url)))
const SITE = process.env.NOTA_SITE || "https://baptist.com.ua"
const cache = process.argv[2] || join(tmpdir(), "nota-sound-cache")
mkdirSync(cache, { recursive: true })
const TMP = mkdtempSync(join(tmpdir(), "nota-sound-"))
// [назва, програма MusicXML (з 1), нота, октава, набір, файл]
const CASES = [
  ["Accordion", 22, "C", 4, "reeds", "nota-accordion-v1.sf3"],
  ["Bayan", 24, "C", 4, "reeds", "nota-bayan-v1.sf3"],
  ["Harmonica", 23, "C", 5, "reeds", "nota-harmonica-v1.sf3"],
  ["Alto Sax", 66, "D", 4, "winds", "nota-sax-alto-v2.sf3"],
  ["Tenor Sax", 67, "D", 4, "winds", "nota-sax-tenor-v2.sf3"],
  ["Tuba", 59, "C", 3, "winds", "nota-tuba-v4.sf3"],
]
let failed = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`)
  if (!ok) failed++
}

// Набори з сайту — лише потрібні файли, з перевіркою sha256.
const offer = await (await fetch(`${SITE}/api/nota/sounds`)).json()
const files = new Map(offer.packs.flatMap((p) => p.files.map((f) => [f.name, f])))
for (const [, , , , , name] of CASES) {
  const f = files.get(name)
  if (!f) throw new Error(`на сайті немає ${name}`)
  const path = join(cache, name)
  const ok = () => existsSync(path) && createHash("sha256").update(readFileSync(path)).digest("hex") === f.sha256
  if (!ok()) writeFileSync(path, Buffer.from(await (await fetch(`${SITE}/soundfonts/${name}`)).arrayBuffer()))
  if (!ok()) throw new Error(`${name}: контрольна сума не сходиться`)
}

function profile(withSounds) {
  const userData = join(TMP, withSounds ? "with" : "without")
  mkdirSync(join(userData, "addons", "sounds"), { recursive: true })
  writeFileSync(join(userData, "settings.json"), JSON.stringify({ lang: "uk", recent: [], addonsOffered: true }))
  if (withSounds) {
    const sounds = {}
    for (const p of offer.packs) {
      const mine = p.files.filter((f) => CASES.some((c) => c[5] === f.name))
      if (!mine.length) continue
      sounds[p.id] = { files: Object.fromEntries(mine.map((f) => [f.name, f.sha256])), overlays: p.overlays.filter((o) => mine.some((f) => f.name === o.file)) }
      for (const f of mine) writeFileSync(join(userData, "addons", "sounds", f.name), readFileSync(join(cache, f.name)))
    }
    writeFileSync(join(userData, "addons", "state.json"), JSON.stringify({ sounds, known: offer.packs.map((p) => p.id) }))
  } else writeFileSync(join(userData, "addons", "state.json"), JSON.stringify({ sounds: {}, known: offer.packs.map((p) => p.id) }))
  return userData
}

const score = (name, program, step, oct) =>
  `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>${name}</part-name><midi-instrument id="P1-I"><midi-program>${program}</midi-program></midi-instrument></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>${oct < 4 ? "F" : "G"}</sign><line>${oct < 4 ? 4 : 2}</line></clef></attributes>${["", "", "", ""].map((_, i) => `<note><pitch><step>${"CDEFGAB"["CDEFGAB".indexOf(step) + (i % 2) * 2]}</step><octave>${oct}</octave></pitch><duration>1</duration><type>quarter</type></note>`).join("")}</measure></part></score-partwise>`

/** WAV → відліки (16 біт, перший канал). */
function samples(path) {
  const b = readFileSync(path)
  let p = 12
  let fmt = null
  while (p < b.length) {
    const id = b.toString("ascii", p, p + 4)
    const size = b.readUInt32LE(p + 4)
    if (id === "fmt ") fmt = { ch: b.readUInt16LE(p + 10), bits: b.readUInt16LE(p + 22) }
    if (id === "data") {
      const n = Math.floor(size / (fmt.bits / 8) / fmt.ch)
      const out = new Float32Array(n)
      for (let i = 0; i < n; i++) out[i] = fmt.bits === 16 ? b.readInt16LE(p + 8 + i * 2 * fmt.ch) / 32768 : b.readFloatLE(p + 8 + i * 4 * fmt.ch)
      return out
    }
    p += 8 + size + (size % 2)
  }
  throw new Error("немає даних WAV")
}
const rms = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / Math.max(1, a.length))

/** Одна партія — у WAV; кожен випадок — окремим запуском програми (вікна з банками звуку важкі). */
async function render(withSounds, [name, program, step, oct]) {
  const userData = profile(withSounds)
  const app = await electron.launch({
    executablePath: process.env.NOTA_APP || join(DESK, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron"),
    args: ["--no-sandbox", `--user-data-dir=${userData}`, ...(process.env.NOTA_APP ? [] : [DESK])],
    cwd: DESK,
  })
  try {
    const win = await app.firstWindow()
    await win.waitForSelector(".nota-score svg", { timeout: 90_000 })
    const xml = join(TMP, `${name}.musicxml`)
    writeFileSync(xml, score(name, program, step, oct))
    const wav = join(TMP, `${name}-${withSounds ? "with" : "without"}.wav`)
    await app.evaluate(({ dialog }, [x, w]) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [x] })
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: w })
    }, [xml, wav])
    // файл відкривається в порожньому вікні; заголовок — у вікна програми (BrowserWindow), у сторінки він інший
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label === "Файл").submenu.items.find((i) => i.label === "Відкрити…").click())
    let opened = false
    for (let i = 0; i < 240 && !opened; i++) {
      await new Promise((r) => setTimeout(r, 250))
      opened = (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle()))).some((t) => t.startsWith(`${name}.musicxml`))
    }
    if (!opened) return null
    await win.waitForSelector(".nota-score svg", { timeout: 60_000 })
    await app.evaluate(({ Menu }) => {
      const file = Menu.getApplicationMenu().items.find((i) => i.label === "Файл").submenu.items
      file.find((i) => i.label === "Звукова доріжка").submenu.items.find((i) => i.label.startsWith("WAV")).click()
    })
    for (let i = 0; i < 480 && !existsSync(wav); i++) await new Promise((r) => setTimeout(r, 250))
    await new Promise((r) => setTimeout(r, 800))
    return existsSync(wav) && statSync(wav).size > 1000 ? samples(wav) : null
  } finally {
    await app.close().catch(() => {})
  }
}

for (const c of CASES) {
  const name = c[0]
  const a = await render(false, c)
  const b = await render(true, c)
  if (!a || !b) {
    check(name, false, "WAV не записано")
    continue
  }
  const n = Math.min(a.length, b.length)
  const diff = new Float32Array(n)
  for (let i = 0; i < n; i++) diff[i] = a[i] - b[i]
  const ra = rms(a)
  const rb = rms(b)
  const rd = rms(diff)
  check(`${name}: звучить записом набору`, rb > 0.005 && rd > 0.25 * Math.max(ra, rb), `гучність без набору ${ra.toFixed(4)}, з набором ${rb.toFixed(4)}, різниця ${rd.toFixed(4)}`)
}
rmSync(TMP, { recursive: true, force: true })
console.log(failed ? `Не пройдено: ${failed}` : "Усе гаразд")
process.exit(failed ? 1 : 0)
