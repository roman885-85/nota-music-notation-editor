/** Скрипт .ts цієї теки в Node:  node lab/run.mjs <скрипт.ts> [аргументи] */
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const HERE = dirname(fileURLToPath(import.meta.url))
const [script, ...args] = process.argv.slice(2)
const dir = mkdtempSync(join(tmpdir(), "nota-omr-lab-"))
const outfile = join(dir, "run.mjs")
await build({ entryPoints: [join(HERE, script)], bundle: true, platform: "node", format: "esm", target: "node22", outfile, define: { LAB: JSON.stringify(HERE) }, logLevel: "warning", external: ["onnxruntime-node", "@napi-rs/canvas", "@techstark/opencv-js"] })
const r = spawnSync(process.execPath, [outfile, ...args], { stdio: "inherit" })
rmSync(dir, { recursive: true, force: true })
process.exit(r.status ?? 1)
