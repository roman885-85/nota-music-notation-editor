// Каталог бібліотеки інструментів (build.ts) — без окремого збирання, як перевірки живих нот:
//   node tools/library/build.mjs [--check]
import { spawnSync } from "node:child_process"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")
const r = spawnSync(process.execPath, [join(repo, "tools/sound/live/run.mjs"), join(repo, "tools/library/build.ts"), ...process.argv.slice(2)], { stdio: "inherit", cwd: repo })
process.exit(r.status ?? 1)
