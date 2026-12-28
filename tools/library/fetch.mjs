// Записи інструментів для роботи над звуком і для перевірок (scripts/check-nota-sound.mts) — у щойно клонованому
// репозиторії їх немає. Збирати програму можна й без них: вона завантажує інструменти сама.
//
//   node tools/library/fetch.mjs                     чого бракує в public/soundfonts і public/live
//   node tools/library/fetch.mjs nota-gm-v1.sf3 …    лише ці файли
//   node tools/library/fetch.mjs --omr               моделі розпізнавання сканів — у public/omr (tools/omr/README.md)
//   node tools/library/fetch.mjs --check [--omr]     звірити суми всіх, що лежать тут
import { ensureFiles, here, libraryFiles, place, readerFiles, sha256 } from "./files.mjs"

const names = process.argv.slice(2).filter((a) => !a.startsWith("--"))
const files = process.argv.includes("--omr") ? readerFiles() : libraryFiles()
if (process.argv.includes("--check")) {
  const bad = []
  for (const [name, f] of files) if (!here(name, f) || (await sha256(place(name))) !== f.sha256) bad.push(name)
  console.log(bad.length ? `✗ не ті чи відсутні: ${bad.join(", ")}` : "✓ усі файли на місці, суми сходяться")
  process.exit(bad.length ? 1 : 0)
}
console.log((await ensureFiles({ files, ...(names.length ? { names } : {}) })) ? "✓ завантажено" : "✓ усі файли вже тут")
