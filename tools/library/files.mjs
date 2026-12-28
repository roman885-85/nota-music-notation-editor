// Файли бібліотеки інструментів: де вони лежать тут і де — у світі. У git їх немає (понад 900 МБ): список, розміри й
// контрольні суми — у library.json, самі файли — у випуску «library» цього ж репозиторію на GitHub.
import { createHash } from "node:crypto"
import { createReadStream, createWriteStream, existsSync, readFileSync, statSync } from "node:fs"
import { mkdir, rename, rm } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { fileURLToPath } from "node:url"

export const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")
export const REPOSITORY = "roman885-85/nota-music-notation-editor"
export const RELEASE = "library"
export const URL_BASE = `https://github.com/${REPOSITORY}/releases/download/${RELEASE}`
export const CATALOG = join(repo, "tools", "library", "library.json")

export const catalog = () => JSON.parse(readFileSync(CATALOG, "utf8"))

/** Де файл лежить у репозиторії. */
export const place = (name) => join(repo, "public", name.endsWith(".nlp") ? "live" : name.startsWith("nota-omr-") ? "omr" : "soundfonts", name)

const byName = (files) => new Map(files.map((f) => [f.name, { size: f.size, sha256: f.sha256 }]))
/** Усі записи інструментів: назва → { size, sha256 }. */
export const libraryFiles = () => byName(catalog().items.flatMap((i) => i.files))
/** Файли розпізнавання сканів: моделі й рушій, а з ними й код (архівом). */
export const readerFiles = () => byName([catalog().reader.code, ...catalog().reader.files])

export async function sha256(file) {
  const hash = createHash("sha256")
  await pipeline(createReadStream(file), hash)
  return hash.digest("hex")
}

export const here = (name, { size }) => existsSync(place(name)) && statSync(place(name)).size === size

async function fetchOne(base, name, { size, sha256: want }) {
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

/** Чого бракує (усього чи з переліку names) — завантажити, по чотири разом, і звірити. Повертає, скільки завантажено. */
export async function ensureFiles({ files = libraryFiles(), names, base = process.env.NOTA_LIBRARY || URL_BASE, log = console.log } = {}) {
  const unknown = (names ?? []).filter((n) => !files.has(n))
  if (unknown.length) throw new Error(`немає в каталозі: ${unknown.join(", ")}`)
  const todo = [...files].filter(([name, f]) => (!names || names.includes(name)) && !here(name, f))
  if (!todo.length) return 0
  for (const dir of ["live", "soundfonts", "omr"]) await mkdir(join(repo, "public", dir), { recursive: true })
  log(`бібліотека: бракує файлів ${todo.length} (${Math.round(todo.reduce((n, [, f]) => n + f.size, 0) / 1e6)} МБ) — качаю з ${base}`)
  const queue = [...todo]
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        await fetchOne(base, ...next)
        log(`  ✓ ${next[0]}`)
      }
    }),
  )
  return todo.length
}
