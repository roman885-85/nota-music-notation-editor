// Nota обіцяє macOS 11 Big Sur і новіші. Перевірка: жоден виконуваний файл і жодна бібліотека
// (у програмі й у доповненні розпізнавання — Java та рідні бібліотеки з jar-ів) не вимагає
// новішої системи. Мінімальну версію кожного файлу Mach-O показує otool (LC_BUILD_VERSION «minos»
// або старе LC_VERSION_MIN_MACOSX «version»).
//
//   node scripts/macos-min-check.mjs [--warn=<регулярний вираз>] <тека чи файл>…      (лише на Mac)
//
// --warn — файли, для яких новіша система не зупиняє збірку, а лише попереджає: там, де програма
// сама обходиться без них (бібліотеки розпізнавання тексту — див. src/main/omr.ts, OCR_BROKEN).
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, symlinkSync, openSync, readSync, closeSync, readdirSync, lstatSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import os from "node:os"

const LIMIT = [11, 0]
const MAGIC = new Set([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca])

function isMachO(file) {
  const fd = openSync(file, "r")
  try {
    const b = Buffer.alloc(4)
    if (readSync(fd, b, 0, 4, 0) < 4) return false
    const m = b.readUInt32BE(0)
    // 0xcafebabe — і «товстий» Mach-O, і клас Java: клас відсіюємо за розширенням.
    return MAGIC.has(m) && !file.endsWith(".class")
  } finally {
    closeSync(fd)
  }
}

function* walk(p) {
  const st = lstatSync(p)
  if (st.isSymbolicLink()) return
  if (st.isDirectory()) {
    for (const name of readdirSync(p)) yield* walk(join(p, name))
  } else if (st.isFile() && st.size > 4) yield p
}

let links = 0
function minos(file) {
  // otool читає «шлях(член)» як файл усередині архіву — дужки в назві («Nota Helper (GPU)»)
  // збивають його, тож такі файли даємо йому через посилання з простою назвою.
  let target = file
  if (/[()]/.test(file)) {
    target = join(tmp, `link-${links++}`)
    symlinkSync(resolve(file), target)
  }
  const out = execFileSync("otool", ["-l", target], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  const found = [...out.matchAll(/(?:minos|cmd LC_VERSION_MIN_MACOSX[\s\S]*?version)\s+(\d+)\.(\d+)/g)].map((m) => [Number(m[1]), Number(m[2])])
  return found
}

const newer = (a, b) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])

const args = process.argv.slice(2)
const warnRe = args.filter((a) => a.startsWith("--warn=")).map((a) => new RegExp(a.slice(7)))
const bad = []
const warned = []
let checked = 0
const tmp = mkdtempSync(join(os.tmpdir(), "nota-minos-"))
try {
  for (const target of args.filter((a) => !a.startsWith("--"))) {
    for (const file of walk(target)) {
      if (file.endsWith(".jar")) {
        // Рідні бібліотеки всередині jar-ів (Tesseract, Leptonica) — теж перевіряємо.
        const listing = execFileSync("unzip", ["-Z1", file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
        if (!/\.(dylib|jnilib)$/m.test(listing)) continue
        const dir = join(tmp, String(checked++))
        try {
          execFileSync("unzip", ["-qq", "-o", file, "*.dylib", "*.jnilib", "-d", dir], { stdio: "ignore" })
        } catch {
          // unzip повертає помилку, коли одного з видів файлів немає, — те, що є, розпаковано
        }
        if (existsSync(dir)) for (const inner of walk(dir)) if (isMachO(inner)) check(inner, `${file} → ${inner.slice(dir.length + 1)}`)
        continue
      }
      if (isMachO(file)) check(file, file)
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

function check(file, label) {
  checked++
  for (const v of minos(file)) if (newer(v, LIMIT)) (warnRe.some((re) => re.test(label)) ? warned : bad).push(`${label}: macOS ${v.join(".")}`)
}

if (warned.length) {
  console.log(`Попередження (програма обходиться без них на старших системах):\n${[...new Set(warned)].join("\n")}`)
}
if (bad.length) {
  console.error(`Потрібна новіша за macOS ${LIMIT.join(".")} система:\n${[...new Set(bad)].slice(0, 50).join("\n")}`)
  process.exit(1)
}
console.log(`✓ macOS ${LIMIT.join(".")}: перевірено ${checked} файлів — жоден не вимагає новішої системи`)
