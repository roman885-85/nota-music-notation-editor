// Оточення для перевірок незібраної програми. Звуків у програмі немає — вона завантажує їх із бібліотеки; щоб перевірка
// гри, позначки чи списків не качала сотні мегабайтів, записи беруться просто з репозиторію (public/soundfonts,
// public/live; немає — node tools/library/fetch.mjs). Саме завантаження перевіряють library-check.mjs і smoke.mjs.
import { execFileSync } from "node:child_process"
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs"
import { createServer } from "node:http"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

export const REPO = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

/** Усі записи репозиторію — ніби завантажені. */
export const withSounds = (more = {}) => ({ NOTA_SOUNDS: join(REPO, "public"), ...process.env, NOTA_DEBUG: "1", ...more })

/**
 * Доповнення, встановлені на цьому Mac (розпізнавання, звуки), — для пробної теки даних. Лише КОПІЯ, ніколи не посилання:
 * програма зводить цю теку з каталогом — стирає замінені файли й переписує state.json, і перевірка через посилання
 * стерла б звуки справжньої програми. cp -c — копія APFS: миттєва й місця не займає.
 */
export function copyAddons(userData) {
  const real = join(homedir(), "Library", "Application Support", "Nota", "addons")
  if (existsSync(real)) execFileSync("cp", ["-Rc", real, join(userData, "addons")])
}

/** Каталог бібліотеки, з яким збирається програма (tools/library). */
export const libraryCatalog = () => JSON.parse(readFileSync(join(REPO, "tools/library/library.json"), "utf8"))

/**
 * Пробна бібліотека й сайт на цьому комп'ютері: /library/… — як випуск на GitHub, /site/… — як сайт церкви. Файли — з
 * репозиторію. how можна міняти на ходу: speed — байтів за секунду на файл, down — «library» чи «site» не відповідає,
 * break — обірвати файл після стількох байтів (один раз), catalog — інший каталог, latest — відповідь про версію,
 * files — свої файли замість файлів репозиторію (назва → шлях).
 */
export async function startLibrary(how = {}) {
  const asked = []
  const broken = new Set()
  const server = createServer((req, res) => {
    const url = decodeURIComponent(req.url ?? "")
    asked.push(url)
    const json = (body) => {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify(body))
    }
    const side = url.startsWith("/library/") ? "library" : "site"
    if (how.down?.includes(side)) return res.writeHead(503).end()
    if (url === "/library/library.json") return json(how.catalog ?? libraryCatalog())
    if (url.startsWith("/site/api/nota-desktop/latest")) return json(how.latest ?? { version: "0.0.1", notes: "", page: "" })
    const name = url.split("/").pop()
    const path = how.files?.[name] ?? join(REPO, "public", name.endsWith(".nlp") ? "live" : name.startsWith("nota-omr-") ? "omr" : "soundfonts", name)
    if (!/^nota-[\w.-]+\.(sf3|nlp|wav|gz)$/.test(name) || !existsSync(path)) return res.writeHead(404).end()
    const size = statSync(path).size
    const from = Number(/^bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0)
    res.writeHead(from ? 206 : 200, { "Content-Length": size - from, "Accept-Ranges": "bytes", ...(from ? { "Content-Range": `bytes ${from}-${size - 1}/${size}` } : {}) })
    const stream = createReadStream(path, { start: from, highWaterMark: 64 * 1024 })
    let sent = 0
    stream.on("data", (chunk) => {
      sent += chunk.length
      res.write(chunk)
      if (how.break && !from && !broken.has(name) && sent > how.break) {
        broken.add(name)
        stream.destroy()
        return res.destroy()
      }
      if (how.speed) {
        stream.pause()
        setTimeout(() => stream.resume(), (chunk.length / how.speed) * 1000)
      }
    })
    stream.on("end", () => res.end())
    res.on("close", () => stream.destroy())
  })
  await new Promise((r) => server.listen(0, "127.0.0.1", r))
  const base = `http://127.0.0.1:${server.address().port}`
  return { how, asked, library: `${base}/library`, site: `${base}/site`, close: () => server.close() }
}
