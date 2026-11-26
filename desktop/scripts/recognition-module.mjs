// Доповнення «Розпізнавання без інтернету» для однієї платформи — архів, який програма качає
// за згодою людини (src/main/addons.ts) і запускає (src/main/omr.ts):
//
//   node scripts/recognition-module.mjs <windows|mac-arm64|mac-x64> [тека-виходу]
//
// Бере офіційний установник Audiveris 5.11 (AGPL-3.0) під цю платформу — .msi для Windows
// (лише на Windows: msiexec), .dmg для Mac (лише на Mac: hdiutil), — дістає з нього програму
// й Java, додає мови Tesseract (eng, rus, ukr) і пакує двома архівами:
//   Nota-recognition-<версія модуля>-<платформа>.tar.gz  —  app/ tessdata/ README.txt
//   Nota-java-<версія Java>-<платформа>.tar.gz           —  сама Java (bin/, lib/ …)
// Java окремо: програма качає її, лише якщо на комп'ютері немає своєї підходящої.
// Потім перевіряє: розпізнає test/score-sample.pdf (recognition-check.mjs), а для Mac —
// що ніщо не вимагає новішої за macOS 11 системи (macos-min-check.mjs).
import { spawnSync } from "node:child_process"
import { cpSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, renameSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { fileURLToPath } from "node:url"
import os from "node:os"

/** Версія модуля: версія Audiveris і номер нашої збірки (мови, обрізання тощо). */
export const MODULE_VERSION = "5.11.0-1"
const AUDIVERIS = "5.11.0"
const REL = `https://github.com/Audiveris/audiveris/releases/download/${AUDIVERIS}`
const INSTALLERS = {
  windows: `${REL}/Audiveris-${AUDIVERIS}-windowsConsole-x86_64.msi`,
  "mac-arm64": `${REL}/Audiveris-${AUDIVERIS}-macosx-arm64.dmg`,
  "mac-x64": `${REL}/Audiveris-${AUDIVERIS}-macosx-x86_64.dmg`,
}
/** Рідні бібліотеки в jar-ах Audiveris (Tesseract, Leptonica): лишаємо лише свою платформу. */
const NATIVE = { windows: "windows-x86_64", "mac-arm64": "macosx-arm64", "mac-x64": "macosx-x86_64" }
const TESS = "https://raw.githubusercontent.com/tesseract-ocr/tessdata/main"

const here = dirname(dirname(fileURLToPath(import.meta.url)))
const platform = process.argv[2]
if (!INSTALLERS[platform]) {
  console.error("Платформа: windows, mac-arm64 або mac-x64")
  process.exit(2)
}
const outDir = resolve(process.argv[3] || join(here, "release"))
const work = join(os.tmpdir(), `nota-recognition-${platform}-${process.pid}`)
const mod = join(work, "module")
const jre = join(work, "java")
mkdirSync(mod, { recursive: true })
mkdirSync(outDir, { recursive: true })

/**
 * Завантаження з повторами: GitHub зрідка обриває з'єднання посеред файлу (26.11: ECONNRESET на rus.traineddata — випуск
 * 1.0.24 упав на установнику Mac Intel, хоча сама програма зібралась). Чотири спроби з паузою 10, 20, 30 с.
 */
async function download(url, file) {
  for (let attempt = 1; ; attempt++) {
    console.log(`Завантаження ${url}${attempt > 1 ? ` (спроба ${attempt})` : ""}`)
    try {
      const res = await fetch(url)
      if (!res.ok || !res.body) throw new Error(`${res.status} ${url}`)
      await pipeline(Readable.fromWeb(res.body), createWriteStream(file))
      return
    } catch (err) {
      if (attempt >= 4) throw err
      console.log(`  не вийшло (${err?.cause?.code ?? err?.message ?? err}) — ще раз за ${attempt * 10} с`)
      await new Promise((r) => setTimeout(r, attempt * 10_000))
    }
  }
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", ...opts })
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} → ${r.status}`)
}

/** Тека з Audiveris.cfg (програма jpackage) — у розпакованому установнику. */
function findApp(root, depth = 0) {
  if (depth > 6) return null
  for (const e of readdirSync(root, { withFileTypes: true })) {
    const p = join(root, e.name)
    if (e.isFile() && e.name === "Audiveris.cfg") return root
    if (e.isDirectory() && !e.isSymbolicLink()) {
      const found = findApp(p, depth + 1)
      if (found) return found
    }
  }
  return null
}

/** Java поруч із програмою: <корінь>/runtime (Windows) чи Contents/runtime/Contents/Home (Mac). */
function findRuntime(appDir) {
  for (const c of [join(dirname(appDir), "runtime", "Contents", "Home"), join(dirname(appDir), "runtime")]) {
    if (existsSync(join(c, "bin", "java")) || existsSync(join(c, "bin", "java.exe"))) return c
  }
  throw new Error(`Не знайдено Java поруч із ${appDir}`)
}

const installer = join(work, INSTALLERS[platform].split("/").pop())
await download(INSTALLERS[platform], installer)

let source
let detach = null
if (platform === "windows") {
  // Адміністративне встановлення — просто розпакувати .msi в теку, нічого не ставлячи в систему.
  source = join(work, "msi")
  run("msiexec", ["/a", installer, "/qn", `TARGETDIR=${source}`], { shell: false })
} else {
  source = join(work, "mnt")
  mkdirSync(source, { recursive: true })
  // Образ Audiveris показує ліцензію (AGPL) і чекає згоди — відповідаємо «Y».
  run("hdiutil", ["attach", "-nobrowse", "-noautoopen", "-readonly", "-mountpoint", source, installer], { input: "Y\n", stdio: ["pipe", "inherit", "inherit"] })
  detach = () => spawnSync("hdiutil", ["detach", source, "-force"], { stdio: "inherit" })
}

try {
  // msiexec інколи повертається раніше, ніж допише файли, — чекаємо до трьох хвилин.
  let app = findApp(source)
  for (let i = 0; !app && i < 90; i++) {
    spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 2000)"])
    app = findApp(source)
  }
  if (!app) throw new Error("В установнику немає Audiveris.cfg")
  const runtime = findRuntime(app)
  console.log(`Програма: ${app}\nJava: ${runtime}`)
  cpSync(app, join(mod, "app"), { recursive: true, verbatimSymlinks: true })
  cpSync(runtime, jre, { recursive: true, verbatimSymlinks: true })
} finally {
  detach?.()
}

// Чужі платформи з jar-ів — геть (лише якщо своя на місці).
const jars = readdirSync(join(mod, "app"))
const native = /-(linux|macosx|windows)-(arm64|x86_64|x86|armhf|ppc64le)\.jar$/
if (jars.some((j) => j.includes(`-${NATIVE[platform]}.jar`))) {
  for (const j of jars) if (native.test(j) && !j.includes(`-${NATIVE[platform]}.jar`)) rmSync(join(mod, "app", j))
}

mkdirSync(join(mod, "tessdata"), { recursive: true })
for (const lang of ["eng", "rus", "ukr"]) await download(`${TESS}/${lang}.traineddata`, join(mod, "tessdata", `${lang}.traineddata`))

writeFileSync(
  join(mod, "README.txt"),
  `Nota — доповнення «Розпізнавання без інтернету» (${MODULE_VERSION}, ${platform})

Audiveris ${AUDIVERIS} — розпізнавання нот. GNU AGPL-3.0. Код і ліцензія:
  https://github.com/Audiveris/audiveris (тег ${AUDIVERIS}); файл установника: ${INSTALLERS[platform]}
Java — окремим архівом Nota-java-…, з установника Audiveris; ліцензії — у ньому, legal/.
Мовні дані Tesseract (tessdata/: eng, rus, ukr) — Apache-2.0, https://github.com/tesseract-ocr/tessdata

Модуль не змінено — лише розпаковано з офіційного установника й прибрано бібліотеки інших систем.
`,
)

const javaVersion = /JAVA_VERSION="([^"]+)"/.exec(readFileSync(join(jre, "release"), "utf8"))?.[1]?.replace(/[^\w.+-]/g, "")
if (!javaVersion) throw new Error("Не видно версії Java (release)")

/** tar пишемо в теку-джерело й лише потім переносимо: GNU tar у Git Bash плутає «C:\\…» з адресою сервера. */
function pack(dir, name, items) {
  run("tar", ["-czf", name, ...items], { cwd: dir })
  const out = join(outDir, name)
  rmSync(out, { force: true })
  try {
    renameSync(join(dir, name), out)
  } catch {
    cpSync(join(dir, name), out)
    rmSync(join(dir, name))
  }
  console.log(`${out} — ${(statSync(out).size / 1024 / 1024).toFixed(1)} МБ`)
}
pack(mod, `Nota-recognition-${MODULE_VERSION}-${platform}.tar.gz`, ["app", "tessdata", "README.txt"])
pack(jre, `Nota-java-${javaVersion}-${platform}.tar.gz`, readdirSync(jre))

run(process.execPath, [join(here, "scripts", "recognition-check.mjs"), mod, jre])
// Nota — для macOS 11 і новіших: Java й рідні бібліотеки модуля теж мусять там працювати.
// Бібліотеки тексту (Tesseract, Leptonica) зібрані авторами під macOS 15 — програма без них розпізнає
// самі ноти (src/main/omr.ts), тож це попередження, а не зупинка.
if (platform !== "windows") run(process.execPath, [join(here, "scripts", "macos-min-check.mjs"), "--warn=/(tesseract|leptonica)-[^/]*\\.jar ", mod, jre])
rmSync(work, { recursive: true, force: true })
