/**
 * Збірка розпізнавання для браузера → public/omr/:
 *   node build.mjs [тека моделей] [--write]
 *
 * worker.js і його частини — цей код; opencv-…js, pdfjs-…/ — готові збірки з npm; nota-omr-….gz — рушій моделей (npm) і
 * самі моделі (тека моделей, див. README.md), стиснені: воркер розпаковує їх сам. Їхні розміри й суми — у files.json;
 * --write — записати їх наново, коли моделі змінились (тоді й назві потрібна нова версія). Без теки моделей лишаються
 * файли, що вже лежать у public/omr (node tools/library/fetch.mjs --omr бере їх з випуску «library»).
 *
 * nota-omr-code-….tar.gz — усе, крім моделей і рушія, одним файлом: ним програма на комп'ютері отримує новий код
 * розпізнавання без своєї нової версії. Його версія — у package.json.
 */
import { createHash } from "node:crypto"
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { gzipSync } from "node:zlib"
import { build } from "esbuild"

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, "../..")
const OUT = join(ROOT, "public/omr")
const NPM = join(HERE, "node_modules")
const LIST = join(HERE, "files.json")
const json = (file) => JSON.parse(readFileSync(file, "utf8"))
const version = (name) => json(join(NPM, name, "package.json")).version
const sum = (bytes) => createHash("sha256").update(bytes).digest("hex")
const FILES = json(LIST)
const write = process.argv.includes("--write")
const models = process.argv.slice(2).filter((a) => a !== "--write")[0]
mkdirSync(OUT, { recursive: true })

// ── моделі й рушій ───────────────────────────────────────────────────────────

const ort = version("onnxruntime-web")
/** Ключ у files.json → назва файлу для завантаження і звідки він береться. */
const FROM = {
  runtime: [`ort-${ort}.wasm`, join(NPM, "onnxruntime-web/dist/ort-wasm-simd-threaded.wasm")],
  runtimeGpu: [`ort-${ort}-gpu.wasm`, join(NPM, "onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm")],
  segmentation: ["segmentation-v1.onnx", "segmentation.onnx"],
  encoder: ["encoder-v1.onnx", "encoder.onnx"],
  decoder: ["decoder-v1.onnx", "decoder.onnx"],
  staffRelations: ["staff-relations-v1.onnx", "staff-relations.onnx"],
  staffPieces: ["staff-pieces-v1.onnx", "staff-pieces.onnx"],
  numbers: ["numbers-v1.onnx", "numbers.onnx"],
  text: ["text-eslav-v1.onnx", "text-eslav.onnx"],
}
let bad = 0
for (const [key, [title, from]] of Object.entries(FROM)) {
  const name = `nota-omr-${title}.gz`
  const to = join(OUT, name)
  const right = () => FILES[key]?.name === name && existsSync(to) && statSync(to).size === FILES[key].bytes && sum(readFileSync(to)) === FILES[key].sha256
  if (!write && right()) continue
  const source = from.endsWith(".wasm") ? from : models && join(resolve(models), from)
  if (source && existsSync(source)) {
    const raw = readFileSync(source)
    const packed = gzipSync(raw, { level: 9 })
    if (write) {
      if (FILES[key]?.name === name && FILES[key].sha256 !== sum(packed)) throw new Error(`${name} змінився, а назва та сама — новому файлу потрібна нова версія (-vN)`)
      FILES[key] = { name, bytes: packed.length, sha256: sum(packed), size: raw.length }
    }
    writeFileSync(to, packed)
  }
  if (!right()) {
    console.log(`✗ ${name}: немає файлу з потрібною сумою`)
    bad++
  }
}
if (write) writeFileSync(LIST, `{\n${Object.keys(FROM).map((k) => `  "${k}": { ${Object.entries(FILES[k]).map(([p, v]) => `"${p}": ${JSON.stringify(v)}`).join(", ")} }`).join(",\n")}\n}\n`)
// Код збирається наново щоразу; з важкого лишається тільки потрібне цій збірці.
const wanted = new Set(Object.values(FILES).map((f) => f.name))
for (const f of readdirSync(OUT)) if (!wanted.has(f)) rmSync(join(OUT, f), { recursive: true })

// ── код ──────────────────────────────────────────────────────────────────────

// Версія — у назвах: браузер може тримати ці файли скільки завгодно.
const OPENCV = `opencv-${version("@techstark/opencv-js").replace(/-.*/, "")}.js`
const PDFJS = `pdfjs-${version("pdfjs-dist")}`
const result = await build({
  entryPoints: { worker: join(HERE, "src/worker.ts") },
  outdir: OUT,
  bundle: true,
  splitting: true,
  format: "esm",
  target: "es2022",
  minify: true,
  legalComments: "eof",
  define: { OPENCV: JSON.stringify(OPENCV), PDFJS: JSON.stringify(PDFJS) },
  // Текст набраного PDF читає lib/nota/pdf-text.ts — тим самим pdf.js, що малює сторінки. Збірка — сумісна (legacy):
  // звичайній потрібні браузери 2026 року, і в програмі (Chromium 138) та старших браузерах PDF не відкривались би.
  alias: { "pdfjs-dist/legacy/build/pdf.mjs": join(NPM, "pdfjs-dist/legacy/build/pdf.mjs") },
  chunkNames: "[name]-[hash]",
  metafile: true,
  logLevel: "warning",
})
// Назви частин — із сумою вмісту, тож сума самого worker.js описує весь код: сторінка додає її до адреси.
const code = sum(readFileSync(join(OUT, "worker.js"))).slice(0, 12)
writeFileSync(join(ROOT, "lib/nota/omr-build.ts"), `/** Збірка воркера розпізнавання (public/omr/worker.js) — щоб браузер не взяв старого. Пише tools/omr/build.mjs. */\nexport const OMR_BUILD = "${code}"\n`)

// OpenCV.js — скрипт UMD, чий вміст — обіцянка модуля. Як модуль ES він дає load(): модуль із власним then() не можна
// віддати з обіцянки, тож він загорнутий в об'єкт.
writeFileSync(
  join(OUT, OPENCV),
  `// OpenCV.js ${version("@techstark/opencv-js")} (Apache-2.0), @techstark/opencv-js.\nconst module = { exports: {} };\nconst exports = module.exports;\n${readFileSync(join(NPM, "@techstark/opencv-js/dist/opencv.js"), "utf8")}\nconst ready = module.exports;\nexport const load = () => new Promise((done, fail) => ready.then((cv) => done({ cv }), fail));\n`,
)
for (const d of ["wasm", "cmaps", "standard_fonts", "iccs"]) cpSync(join(NPM, "pdfjs-dist", d), join(OUT, PDFJS, d), { recursive: true })
for (const f of ["LICENSE", "LICENSE_EXCEPTION.md", "LICENSE_WEIGHTS.md", "NOTICE.md"]) cpSync(join(HERE, f), join(OUT, f))

// ── код одним файлом, для програми ───────────────────────────────────────────

const list = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(join(dir, e.name)) : [join(dir, e.name)]))
const files = list(OUT).filter((f) => !f.endsWith(".gz")).sort()
const archive = join(OUT, `nota-omr-code-${json(join(HERE, "package.json")).version}.tar.gz`)
writeFileSync(archive, gzipSync(tar(files.map((f) => [relative(OUT, f).split("\\").join("/"), readFileSync(f)])), { level: 9 }))

/** tar без дат і власників: той самий вміст — той самий файл. */
function tar(entries) {
  const blocks = []
  for (const [name, bytes] of entries) {
    if (Buffer.byteLength(name) > 100) throw new Error(`задовга назва: ${name}`)
    const head = Buffer.alloc(512)
    const put = (text, at) => head.write(text, at, "utf8")
    put(name, 0)
    put("0000644\0" + "0000000\0" + "0000000\0", 100)
    put(`${bytes.length.toString(8).padStart(11, "0")}\0${"0".repeat(11)}\0        0`, 124)
    put("ustar\0" + "00", 257)
    put(`${head.reduce((a, b) => a + b, 0).toString(8).padStart(6, "0")}\0 `, 148)
    blocks.push(head, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512))
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024)])
}

const mb = (n) => (n / 1e6).toFixed(1)
console.log(`public/omr: код ${code}, архівом ${mb(statSync(archive).size)} МБ; моделі й рушій — ${mb(Object.values(FILES).reduce((n, f) => n + f.bytes, 0))} МБ`)
if (process.env.FILES) for (const f of Object.keys(result.metafile.inputs).filter((f) => !f.includes("node_modules")).sort()) console.log(f)
process.exit(bad ? 1 : 0)
