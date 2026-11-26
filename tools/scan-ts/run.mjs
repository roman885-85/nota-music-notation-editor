// Запуск перевірочних скриптів переносу сканера (tools/scan-ts/*.ts) без tsx: збирає esbuild-ом із desktop/node_modules
// у тимчасовий файл і виконує node-ом. Приклад: node tools/scan-ts/run.mjs check-shapes.ts <слаг> <еталон.json>
import { build } from "../../desktop/node_modules/esbuild/lib/main.js"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, "..", "..")
const [script, ...rest] = process.argv.slice(2)
if (!script) {
  console.error("Який скрипт запустити? node tools/scan-ts/run.mjs <скрипт.ts> …")
  process.exit(2)
}
const out = mkdtempSync(join(tmpdir(), "scan-ts-"))
const outfile = join(out, "script.mjs")
await build({
  entryPoints: [resolve(here, script)],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile,
  alias: { "@": repo, "pdfjs-dist": join(repo, "desktop/node_modules/pdfjs-dist") },
  // Бібліотеки — з програми (desktop/node_modules): інших у репозиторії немає.
  nodePaths: [join(repo, "desktop/node_modules")],
  logLevel: "warning",
  legalComments: "none",
  // pdf.js тягне canvas лише як необов'язкову залежність
  external: ["canvas", "path2d"],
})
const r = spawnSync(process.execPath, ["--stack-size=4000", outfile, ...rest], { stdio: "inherit" })
rmSync(out, { recursive: true, force: true })
process.exit(r.status ?? 1)
