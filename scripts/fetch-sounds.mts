/**
 * Звукові банки для повної перевірки звуку (scripts/check-nota-sound.mts) — з сайту, де їх бере й сама програма
 * (вікно «Доповнення»). Записи, які програма має одразу, лежать у репозиторії або завантажуються під час збирання
 * (desktop/scripts/live-packs.mjs); ця команда докачує решту — попередні записи, 115 МБ — у public/soundfonts (git їх не
 * бачить, .gitignore).
 *
 *   node tools/scan-ts/run.mjs ../../scripts/fetch-sounds.mts [адреса сайту]
 */
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync } from "node:fs"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { NOTA_OVERLAYS } from "../lib/nota/instruments"

const site = (process.argv[2] ?? "https://baptist.com.ua").replace(/\/$/, "")
const urls = [...new Set(NOTA_OVERLAYS.map((o) => o.url))].sort()
// Ліцензії записів лежать поруч із банками — їх перевіряє й check-nota-sound.
mkdirSync("public/soundfonts", { recursive: true })
let got = 0
let have = 0
for (const url of urls) {
  const file = `public${url}`
  if (existsSync(file) && statSync(file).size > 0) {
    have++
    continue
  }
  const res = await fetch(`${site}${url}`)
  if (!res.ok || !res.body) throw new Error(`${url}: ${res.status}`)
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(`${file}.part`))
  renameSync(`${file}.part`, file)
  got++
  console.log(`✓ ${url} (${(statSync(file).size / 1e6).toFixed(1)} МБ)`)
}
console.log(`банків: ${urls.length}; уже були — ${have}, завантажено — ${got}`)
