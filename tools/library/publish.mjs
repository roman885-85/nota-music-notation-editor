// Викласти бібліотеку — записи інструментів, розпізнавання сканів (tools/omr), тексти ліцензій і каталог — у випуск
// «library» на GitHub. Програма бере каталог звідти сама, тож нове з'являється у вікні «Доповнення» без нової версії Nota.
//
//   node tools/library/publish.mjs --files    лише файли, яких там ще немає (каталог лишається старий)
//   node tools/library/publish.mjs            файли, ліцензії й каталог
//   node tools/library/publish.mjs --sounds   те саме, але без розпізнавання: ні його файлів, ні рядка про нього в
//                                             каталозі. Його збірка — під AGPL: до людей вона йде лише тоді, коли її код
//                                             (tools/omr) уже у відкритому репозиторії, тобто після випуску програми
//   node tools/library/publish.mjs --dry      показати, що зробив би
//
// Викладений файл не міняється ніколи: у людей він уже звірений за сумою. Новий запис — нова назва (…-v2 → …-v3).
import { spawnSync } from "node:child_process"
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { CATALOG, RELEASE, REPOSITORY, catalog, libraryFiles, place, readerFiles, repo, sha256 } from "./files.mjs"

const DRY = process.argv.includes("--dry")
const ONLY_FILES = process.argv.includes("--files")
const ONLY_SOUNDS = process.argv.includes("--sounds")

function gh(args, { quiet = false } = {}) {
  const r = spawnSync("gh", args, { encoding: "utf8", maxBuffer: 1 << 28 })
  if (r.status !== 0 && !quiet) throw new Error(`gh ${args.slice(0, 3).join(" ")}…: ${r.stderr.trim()}`)
  return r.status === 0 ? r.stdout : null
}

// Каталог має відповідати файлам і таблицям коду — інакше люди отримають інструмент, який не грає.
const check = spawnSync(process.execPath, [join(repo, "tools/library/build.mjs"), "--check"], { stdio: "inherit" })
if (check.status !== 0) process.exit(1)

const files = new Map([...libraryFiles(), ...(ONLY_SOUNDS ? [] : readerFiles())])
let release = gh(["api", `repos/${REPOSITORY}/releases/tags/${RELEASE}`], { quiet: true })
if (!release) {
  console.log(`випуску «${RELEASE}» ще немає — створюю`)
  if (!DRY) {
    // Не «latest»: останнім випуском лишається сама програма.
    gh(["release", "create", RELEASE, "--repo", REPOSITORY, "--latest=false", "--title", "Бібліотека інструментів Nota", "--notes-file", join(repo, "tools/library/RELEASE.md")])
    release = gh(["api", `repos/${REPOSITORY}/releases/tags/${RELEASE}`])
  }
}
const id = release ? JSON.parse(release).id : null
/** Що вже викладено: назва → { size, sha256 }. */
const assets = () =>
  new Map(
    (id ? gh(["api", "--paginate", `repos/${REPOSITORY}/releases/${id}/assets?per_page=100`, "--jq", '.[] | [.name, .size, .state, (.digest // "")] | @tsv']) : "")
      .split("\n")
      .filter(Boolean)
      .map((l) => l.split("\t"))
      .filter(([, , state]) => state === "uploaded")
      .map(([name, size, , digest]) => [name, { size: Number(size), sha256: digest.replace(/^sha256:/, "") }]),
  )

const there = assets()
const changed = [...files].filter(([n, f]) => there.has(n) && (there.get(n).size !== f.size || (there.get(n).sha256 && there.get(n).sha256 !== f.sha256)))
if (changed.length) throw new Error(`ці файли вже викладено, але іншими — дайте новій версії нову назву: ${changed.map(([n]) => n).join(", ")}`)
const todo = [...files].filter(([n]) => !there.has(n))
console.log(`файлів у каталозі ${files.size}, уже викладено ${files.size - todo.length}, викласти ${todo.length} (${Math.round(todo.reduce((s, [, f]) => s + f.size, 0) / 1e6)} МБ)`)
if (!DRY) {
  let n = 0
  for (const [name, f] of todo) {
    if ((await sha256(place(name))) !== f.sha256) throw new Error(`${name}: файл не той, що в каталозі`)
    for (let attempt = 1; ; attempt++) {
      try {
        // --clobber: недовантажений слід попередньої спроби (готового файла тут немає — перевірено вище).
        gh(["release", "upload", RELEASE, place(name), "--repo", REPOSITORY, "--clobber"])
        break
      } catch (err) {
        if (attempt >= 4) throw err
        console.log(`  … ${name}: ще раз (${err.message.slice(0, 120)})`)
        await new Promise((r) => setTimeout(r, attempt * 5000))
      }
    }
    console.log(`  ✓ ${++n}/${todo.length} ${name}`)
  }
  const now = assets()
  const bad = [...files].filter(([name, f]) => now.get(name)?.size !== f.size || (now.get(name).sha256 && now.get(name).sha256 !== f.sha256))
  if (bad.length) throw new Error(`викладено не те: ${bad.map(([name]) => name).join(", ")}`)
}
if (!ONLY_FILES) {
  // Умови записів — поруч із самими записами.
  const licenses = [
    ...readdirSync(join(repo, "public/soundfonts")).filter((f) => f.endsWith(".LICENSE.txt")).map((f) => join(repo, "public/soundfonts", f)),
    join(repo, "public/live/nota-live.LICENSE.txt"),
    ...["CC0-1.0.txt", "GeneralUser-GS-LICENSE.txt"].map((f) => join(repo, "desktop/licenses", f)),
  ]
  console.log(`ліцензії: ${licenses.map((f) => basename(f)).join(", ")}`)
  const { reader, ...sounds } = catalog()
  console.log(`каталог: ${sounds.date}, наборів ${sounds.items.length}${ONLY_SOUNDS || !reader ? "" : `, розпізнавання ${reader.version}`}`)
  let file = CATALOG
  if (ONLY_SOUNDS) {
    file = join(mkdtempSync(join(tmpdir(), "nota-library-")), basename(CATALOG))
    writeFileSync(file, JSON.stringify(sounds, null, 1) + "\n")
  }
  if (!DRY) gh(["release", "upload", RELEASE, ...licenses, file, "--repo", REPOSITORY, "--clobber"])
}
console.log(DRY ? "(лише показано)" : `✓ https://github.com/${REPOSITORY}/releases/tag/${RELEASE}`)
