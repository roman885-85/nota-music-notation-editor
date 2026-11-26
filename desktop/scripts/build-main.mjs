// Головний процес і міст (preload) — в один файл кожен (CommonJS для Electron); фоновий потік точного читання PDF
// (src/main/scan-worker.ts) — окремим файлом, і поруч — його словники й шрифти URW (dist/scan).
//   node scripts/build-main.mjs
import { build } from "esbuild"
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { gzipSync } from "node:zlib"

const here = dirname(dirname(fileURLToPath(import.meta.url)))
const repo = join(here, "..")

const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  // pdf.js імпортується зі спільного коду (lib/nota/pdf-text.ts, поза desktop/): на складанні GitHub
  // ставляться лише залежності програми — показуємо дорогу до своєї копії явно (як lamejs у vite).
  alias: { "@": repo, "pdfjs-dist": join(here, "node_modules/pdfjs-dist") },
  logLevel: "warning",
  legalComments: "none",
}

await build({ ...common, entryPoints: [join(here, "src/main/main.ts")], outfile: join(here, "dist/main/main.cjs") })
await build({ ...common, entryPoints: [join(here, "src/main/preload.ts")], outfile: join(here, "dist/main/preload.cjs") })
// pdf.js тягне canvas лише як необов'язкову залежність (малювання сторінок; сканерові не потрібне)
await build({ ...common, external: ["electron", "canvas", "path2d", "@napi-rs/canvas"], entryPoints: [join(here, "src/main/scan-worker.ts")], outfile: join(here, "dist/main/scan-worker.cjs") })

// Словники сканера (tools/scan/dict): контури Corel, підписи «за рисунком» і поправки до них, знаки нотного шрифту,
// поправки до знаків, які MuPDF бачить із хинтингом (glyph-fix) — стиснені; шрифти URW (tools/scan/urw, як у MuPDF) — для шрифтів, не вкладених у PDF (lib/nota/scan/urw.ts).
const scan = join(here, "dist/scan")
await rm(scan, { recursive: true, force: true })
await mkdir(scan, { recursive: true })
for (const name of ["corel.json", "fonts.json", "picture-fix.json", "glyph-fix.json"]) {
  await writeFile(join(scan, `${name}.gz`), gzipSync(await readFile(join(repo, "tools/scan/dict", name)), { level: 9 }))
}
await cp(join(repo, "tools/scan/dict/corel-picture.json.gz"), join(scan, "corel-picture.json.gz"))
await mkdir(join(scan, "urw"))
const urw = (await readdir(join(repo, "tools/scan/urw"))).filter((f) => f.endsWith(".cff"))
if (urw.length !== 14) throw new Error(`шрифтів URW ${urw.length}, а треба 14 (tools/scan/urw)`)
for (const f of urw) await cp(join(repo, "tools/scan/urw", f), join(scan, "urw", f))
console.log("main → dist/main, сканер → dist/scan")
