// Перевірка модуля розпізнавання: розпізнати test/score-sample.pdf так само, як це робить
// програма (src/main/omr.ts: Java напряму, класи з Audiveris.cfg, мови з tessdata/).
//   node scripts/recognition-check.mjs <тека модуля> <тека Java>
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, copyFileSync } from "node:fs"
import { delimiter, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import os from "node:os"

const here = dirname(dirname(fileURLToPath(import.meta.url)))
const mod = resolve(process.argv[2] || "")
const app = join(mod, "app")
const java = join(resolve(process.argv[3] || join(mod, "runtime")), "bin", process.platform === "win32" ? "java.exe" : "java")
if (!existsSync(java) || !existsSync(join(app, "Audiveris.cfg"))) throw new Error(`Модуль неповний: ${mod}`)

const cp = []
let main = "Audiveris"
const options = []
for (const line of readFileSync(join(app, "Audiveris.cfg"), "utf8").split(/\r?\n/)) {
  const m = /^([\w.-]+)=(.*)$/.exec(line.trim())
  if (!m) continue
  const value = m[2].replace(/\$APPDIR/g, app)
  if (m[1] === "app.classpath" && existsSync(value)) cp.push(value)
  else if (m[1] === "app.mainclass") main = value
  else if (m[1] === "java-options" && !/^-Xm[sx]/.test(value)) options.push(value)
}

const work = mkdtempSync(join(os.tmpdir(), "nota-omr-check-"))
const input = join(work, "score.pdf")
copyFileSync(join(here, "test", "score-sample.pdf"), input)
const t0 = Date.now()
const r = spawnSync(java, [...options, "-Xmx2g", "-Djava.awt.headless=true", main, "-batch", "-transcribe", "-export", "-constant", "org.audiveris.omr.text.Language.defaultSpecification=rus+ukr+eng", "-output", join(work, "out"), "--", input], {
  cwd: app,
  env: { ...process.env, CLASSPATH: cp.join(delimiter), TESSDATA_PREFIX: join(mod, "tessdata") },
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
})
const found = []
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(d, e.name))
    else if (e.name.endsWith(".mxl")) found.push(e.name)
  }
}
if (existsSync(join(work, "out"))) walk(join(work, "out"))
rmSync(work, { recursive: true, force: true })
if (r.status !== 0 || !found.length) {
  console.error(String(r.stdout ?? "").slice(-4000), String(r.stderr ?? "").slice(-4000))
  throw new Error(`Модуль не розпізнав пробний PDF (код ${r.status})`)
}
console.log(`✓ модуль розпізнав пробний PDF за ${Math.round((Date.now() - t0) / 1000)} с: ${found.join(", ")}`)
