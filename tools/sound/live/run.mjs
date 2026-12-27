// Запуск перевірок «живих нот» (tools/sound/live/*.ts) без tsx — як tools/scan-ts/run.mjs, але з розпаковувачем Opus:
// його пакунок тягне «робітника» браузера, якого в node немає, — тут він підмінений порожнім модулем.
//   node tools/sound/live/run.mjs <скрипт.ts> …
import { build } from "../../../desktop/node_modules/esbuild/lib/main.js"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, "..", "..", "..")
const [script, ...rest] = process.argv.slice(2)
if (!script) {
  console.error("Який скрипт запустити? node tools/sound/live/run.mjs <скрипт.ts> …")
  process.exit(2)
}
const out = mkdtempSync(join(tmpdir(), "nota-live-"))
const outfile = join(out, "script.mjs")
const stub = join(out, "worker-stub.mjs")
writeFileSync(stub, "export default globalThis.Worker ?? class {}\n")
await build({
  entryPoints: [resolve(here, script)],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile,
  alias: { "@": repo, "@eshaz/web-worker": stub },
  nodePaths: [join(repo, "desktop/node_modules")],
  logLevel: "warning",
  legalComments: "none",
})
const r = spawnSync(process.execPath, ["--stack-size=4000", outfile, ...rest], { stdio: "inherit" })
rmSync(out, { recursive: true, force: true })
process.exit(r.status ?? 1)
