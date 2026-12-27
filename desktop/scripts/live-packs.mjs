// Пакети живих нот (public/live/*.nlp, ~300 МБ) і частина банків програми (public/soundfonts, BANKS нижче, ~95 МБ) у
// репозиторії не лежать: git для них завеликий. Їхні назви, розміри й контрольні суми — у tools/sound/live/packs.json,
// самі файли — у випуску даних цього ж репозиторію на GitHub (тег live-notes-v1). Чого тут бракує — качається звідти й
// звіряється; так збирає програму і GitHub, і кожен, хто клонував репозиторій (scripts/assets.mjs кличе ensurePacks сам).
//
//   node scripts/live-packs.mjs            # завантажити, чого бракує
//   node scripts/live-packs.mjs --check    # звірити суми всіх файлів, що лежать тут
//   node scripts/live-packs.mjs --write    # записати назви, розміри й суми (після нового збирання пакетів)
import { createHash } from "node:crypto"
import { createReadStream, createWriteStream, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { mkdir, rename, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { fileURLToPath } from "node:url"

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const live = join(repo, "public", "live")
const listFile = join(repo, "tools", "sound", "live", "packs.json")

/**
 * Банки, що їдуть у програмі з 1.0.35 (до того їх завантажували наборами з сайту, src/main/bundled.ts MORE_FILES): орган,
 * фісгармонія, акордеон, баян, губна гармоніка, струнний оркестр і його піцикато, фагот, валторна, мідна група й групи
 * міді, саксофони, блокфлейта, хор-ансамбль, класична й акустичні гітари, бас медіатором, клавесин, мандоліна.
 */
export const BANKS = [
  ...["organ-v2", "harmonium-v1", "accordion-v1", "bayan-v1", "harmonica-v1", "strings-v5", "pizzicato-v2", "choir-ens-v2"],
  ...["bassoon-v5", "horn-v3", "brass-section-v1", "trumpet-sec-v1", "trombone-sec-v1", "tuba-sec-v2", "horn-sec-v1"],
  ...["sax-soprano-v2", "sax-alto-v2", "sax-tenor-v2", "sax-tenor-vib-v1", "sax-baritone-v2", "recorder-v2"],
  ...["guitar-nylon-v3", "guitar-steel-v4", "guitar-archtop-v1", "bass-pick-v3", "harpsichord-v1", "mandolin-v1"],
].map((name) => `nota-${name}.sf3`)

const place = (name) => join(name.endsWith(".nlp") ? live : join(repo, "public", "soundfonts"), name)

export const packList = () => JSON.parse(readFileSync(listFile, "utf8"))

async function sha256(file) {
  const hash = createHash("sha256")
  await pipeline(createReadStream(file), hash)
  return hash.digest("hex")
}

const here = (name, { size }) => existsSync(place(name)) && statSync(place(name)).size === size

async function fetchPack(base, name, { size, sha256: want }) {
  const part = `${place(name)}.part`
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${base}/${name}`)
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
      const hash = createHash("sha256")
      const count = new Transform({
        transform(chunk, _enc, done) {
          hash.update(chunk)
          done(null, chunk)
        },
      })
      await pipeline(Readable.fromWeb(res.body), count, createWriteStream(part))
      if (statSync(part).size !== size || hash.digest("hex") !== want) throw new Error("не та контрольна сума")
      await rename(part, place(name))
      return
    } catch (err) {
      await rm(part, { force: true })
      if (attempt >= 4) throw new Error(`${name}: ${err.message} (${base})`)
      await new Promise((r) => setTimeout(r, attempt * 3000))
    }
  }
}

/** Усі файли з переліку — на місці: чого бракує, качається (по чотири разом) і звіряється. */
export async function ensurePacks({ base = process.env.NOTA_LIVE_PACKS, log = console.log } = {}) {
  const list = packList()
  const from = base || list.url
  const todo = Object.entries(list.files).filter(([name, f]) => !here(name, f))
  if (!todo.length) return 0
  await mkdir(live, { recursive: true })
  log(`живі записи: бракує файлів ${todo.length} (${Math.round(todo.reduce((n, [, f]) => n + f.size, 0) / 1e6)} МБ) — качаю з ${from}`)
  const queue = [...todo]
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        await fetchPack(from, ...next)
        log(`  ✓ ${next[0]}`)
      }
    }),
  )
  return todo.length
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes("--write")) {
    const old = existsSync(listFile) ? packList() : { release: "live-notes-v1" }
    const names = [...readdirSync(live).filter((f) => /^nota-live-[a-z]+-v\d+\.nlp$/.test(f)).sort(), ...BANKS]
    const files = Object.fromEntries(await Promise.all(names.map(async (n) => [n, { size: statSync(place(n)).size, sha256: await sha256(place(n)) }])))
    const url = `https://github.com/roman885-85/nota-music-notation-editor/releases/download/${old.release}`
    writeFileSync(listFile, JSON.stringify({ release: old.release, url, files }, null, 1) + "\n")
    console.log(`записано: ${names.length} файлів, ${Math.round(Object.values(files).reduce((n, f) => n + f.size, 0) / 1e6)} МБ`)
  } else if (process.argv.includes("--check")) {
    const bad = []
    for (const [name, f] of Object.entries(packList().files)) if (!here(name, f) || (await sha256(place(name))) !== f.sha256) bad.push(name)
    console.log(bad.length ? `✗ не ті чи відсутні: ${bad.join(", ")}` : "✓ усі файли на місці, суми сходяться")
    process.exit(bad.length ? 1 : 0)
  } else console.log((await ensurePacks()) ? "✓ завантажено" : "✓ усі файли вже тут")
}
