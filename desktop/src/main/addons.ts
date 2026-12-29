/**
 * Доповнення програми. У ній самій — редактор; звуки й розпізнавання людина завантажує сама — у вікні «Доповнення» чи
 * просто з програвача, з розміром і поясненням, навіщо це:
 *
 *  - інструменти — записи справжніх інструментів, по набору на інструмент (library.ts). Перелік — не в програмі, а в
 *    каталозі library.json поруч із самими файлами, у випуску «library» на GitHub (tools/library): новий чи кращий запис
 *    з'являється тут без нової версії програми. Не відповідає GitHub — ті самі файли дає сайт церкви;
 *  - розпізнавання сканів і фото — з тієї ж бібліотеки (tools/omr): код і моделі, які читають ноти у вікні програми
 *    (components/nota/scan-here.ts), без сервера.
 * Програма до 1.0.36 читала скани доповненням з Audiveris і Java (omr.ts). Кому воно лишилося, той може прочитати ним,
 * доки не завантажив нового, і видалити його; іншим його не пропонуємо.
 *
 * Нічого не качається без згоди. Раз на добу програма звіряє встановлене з каталогом і, якщо
 * з'явилися оновлення чи нові інструменти, пропонує їх (main.ts). Усе лежить у <userData>/addons:
 *   sounds/<файл>.sf3|.nlp, reader/{files/<модель>.gz, <версія>/worker.js…}, recognition/<версія>/{app,tessdata},
 *   java/<версія>/bin/java, state.json.
 */

import { app, net } from "electron"
import { existsSync } from "node:fs"
import { mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from "node:fs/promises"
import { join, resolve, sep } from "node:path"
import { downloadSize, itemPrograms, parseLibrary, type Library, type LibraryFile, type LibraryItem, type LibraryLive, type LibraryReader, type LibraryText, type Need } from "@/lib/nota/sound-library"
import { SOUND_PACKS } from "@/lib/nota/instruments"
import type { AddonResult, AddonView, SoundsState } from "../shared/ipc"
import snapshot from "../../../tools/library/library.json"
import { adopt, dropOld, installedItem, lacking, pageItems, playing, unused, views, type SoundState } from "./library"
import { omrReady, type OmrModule } from "./omr"
import { untarGz } from "./untar"
import { downloadFile, userAgent } from "./updater"

/** Випуск бібліотеки: каталог і файли. NOTA_LIBRARY — лише для перевірки незібраної програми. */
const LIBRARY = (!app.isPackaged && process.env.NOTA_LIBRARY) || "https://github.com/roman885-85/nota-music-notation-editor/releases/download/library"

type State = SoundState & {
  /** Audiveris попередніх версій програми і Java до нього: своя (завантажена, версія) чи та, що була на комп'ютері (шлях). */
  recognition?: { version: string; java: { own?: string; system?: string } }
  /** Розпізнавання сканів: версія коду і його файли (назва → сума). */
  reader?: { version: string; files: Record<string, string> }
  /** Доповнення, про які людина вже знає (щоб про нове сказати лише раз). */
  known: string[]
  /** Людина вже бачила список інструментів: відтоді те, чого в ньому не було, — «нове». */
  seen?: boolean
  /** Каталог бібліотеки з останньої відповіді — щоб показати список і без інтернету. */
  catalog?: unknown
  /** Набори звуків до 1.0.36: звідти назви завантаженого раніше. */
  cache?: { packs?: { id: string; title: string }[] }
}

const root = () => join(app.getPath("userData"), "addons")
const soundsDir = () => join(root(), "sounds")
const readerRoot = () => join(root(), "reader")
const readerFiles = () => join(readerRoot(), "files")
const recognitionRoot = () => join(root(), "recognition")
const javaRoot = () => join(root(), "java")
const ownJava = (version: string) => join(javaRoot(), version, "bin", process.platform === "win32" ? "java.exe" : "java")
const stateFile = () => join(root(), "state.json")

let state: State | null = null

/**
 * Записи просто з репозиторію (public/soundfonts, public/live) — лише для перевірок незібраної програми: усе, що там
 * лежить, вважається завантаженим (desktop/scripts/test-env.mjs).
 */
const REPO_SOUNDS = app.isPackaged ? "" : (process.env.NOTA_SOUNDS ?? "")

/** Де лежить файл звуку (null — його немає). */
function soundPath(name: string): string | null {
  const places = [join(soundsDir(), name), ...(REPO_SOUNDS ? [join(REPO_SOUNDS, name.endsWith(".nlp") ? "live" : "soundfonts", name)] : [])]
  return places.find((p) => existsSync(p)) ?? null
}
const hasSound = (name: string) => soundPath(name) !== null

/** Те саме з розпізнаванням сканів: зібране в репозиторії (public/omr) — ніби встановлене. */
const REPO_READER = app.isPackaged ? "" : (process.env.NOTA_READER ?? "")

async function load(): Promise<State> {
  if (state) return state
  try {
    state = JSON.parse(await readFile(stateFile(), "utf8")) as State
  } catch {
    state = { library: {}, sounds: {}, known: [] }
  }
  state.library ??= {}
  state.sounds ??= {}
  state.known ??= []
  return state
}

let saving: Promise<void> = Promise.resolve()
/** Записати стан. По черзі: набори завантажуються разом і закінчуються, коли котрий. */
function save(): Promise<void> {
  saving = saving
    .catch(() => {})
    .then(async () => {
      if (!state) return
      await mkdir(root(), { recursive: true })
      await writeFile(`${stateFile()}.tmp`, JSON.stringify(state))
      await rename(`${stateFile()}.tmp`, stateFile())
    })
  return saving
}

async function sizeOf(path: string): Promise<number> {
  try {
    const st = await stat(path)
    if (!st.isDirectory()) return st.size
    let n = 0
    for (const name of await readdir(path)) n += await sizeOf(join(path, name))
    return n
  } catch {
    return 0
  }
}

// ── Каталог інструментів ────────────────────────────────────────────────────

let catalog: Library | null = null
/** Каталог, який знаємо без мережі: з останньої відповіді чи той, з яким зібрано програму, — новіший із двох. */
function library(): Library {
  if (catalog) return catalog
  const own = parseLibrary(snapshot)
  const last = parseLibrary(state?.catalog)
  if (!own && !last) throw new Error("немає каталогу інструментів")
  catalog = !own || (last && last.date >= own.date) ? last! : own
  return catalog
}

/** Каталог, як він є зараз; false — немає зв'язку, лишається той, що був. */
async function refreshLibrary(site: string): Promise<boolean> {
  const s = await load()
  let reached = false
  // Сайт — запас: GitHub подекуди закритий, а ті самі файли лежать і там.
  for (const url of [`${LIBRARY}/library.json`, `${site}/soundfonts/library.json`]) {
    try {
      const res = await net.fetch(url, { headers: { "User-Agent": userAgent() }, cache: "no-store", signal: AbortSignal.timeout(20_000) })
      reached = true
      if (!res.ok) continue
      const raw: unknown = await res.json()
      const next = parseLibrary(raw)
      if (!next) continue
      catalog = next
      s.catalog = raw
      await settle()
      return true
    } catch {
      // наступна адреса
    }
  }
  return reached
}

/** Звести стан із каталогом: що вже лежить на диску — встановлене, що більше не потрібне — стерти. */
async function settle(): Promise<void> {
  const s = await load()
  // Записи репозиторію (перевірки) — ніби завантажені щойно.
  if (REPO_SOUNDS) for (const f of library().items.flatMap((i) => i.files)) if (hasSound(f.name)) (s.loose ??= {})[f.name] = f.sha256
  adopt(library(), s, hasSound)
  const old = dropOld(s)
  await save()
  await eraseSounds(old)
}

async function eraseSounds(names: string[]): Promise<void> {
  for (const n of names) await rm(join(soundsDir(), n), { force: true }).catch(() => {})
}

/** Вільне місце на диску, байтів (null — система не сказала). */
async function freeSpace(): Promise<number | null> {
  try {
    await mkdir(soundsDir(), { recursive: true })
    const f = await statfs(soundsDir())
    return f.bavail * f.bsize
  } catch {
    return null
  }
}

const placesOf = (site: string, name: string) => [
  `${LIBRARY}/${encodeURIComponent(name)}`,
  `${site}/${name.endsWith(".nlp") ? "live" : name.startsWith("nota-omr-") ? "omr" : "soundfonts"}/${encodeURIComponent(name)}`,
]

/** Один файл бібліотеки: з GitHub, а не вийде — із сайту. */
async function fetchFile(site: string, f: LibraryFile, dir: string, onProgress: (share: number) => void, signal: AbortSignal): Promise<void> {
  let last: unknown = null
  for (const url of placesOf(site, f.name)) {
    try {
      await downloadFile({ ...f, url }, join(dir, f.name), onProgress, signal, { tries: 3 })
      return
    } catch (err) {
      if (signal.aborted) throw err
      last = err
    }
  }
  // Зіпсований файл чи диск — сказати, як є; решта — зв'язок: людині досить знати це, а не «HTTP 503» чи «net::ERR_…».
  if (/^(контрольна сума|не вдалося записати файл)/.test((last as Error)?.message ?? "")) throw last
  console.error("Бібліотека:", f.name, last)
  throw new Error("Зв'язок із бібліотекою обірвався — спробуйте ще раз: завантажене не пропало")
}

/** Скільки файлів качати разом: наборів багато, файли невеликі — по одному довше чекали б на відповіді, ніж качали. */
const AT_ONCE = 3

const needOf = (files: readonly LibraryFile[]): Need => Object.fromEntries(files.map((f) => [f.name, f.size]))

/**
 * Завантажити набори бібліотеки. Основний набір (без нього не грає нічого) додається сам. Кожен набір стає
 * встановленим, щойно готові всі його файли: скасували чи обірвався зв'язок — уже завантажене лишається. Файл, спільний
 * для кількох наборів, качається раз.
 */
export async function installSounds(site: string, ids: string[], onProgress: (id: string, share: number, all: number) => void, signal: AbortSignal): Promise<AddonResult[]> {
  const s = await load()
  const online = await refreshLibrary(site)
  const base = library().items.find((i) => i.base)
  const want = [...new Set([...(base && !s.library[base.id] ? [base.id] : []), ...ids])]
  const results = new Map<string, AddonResult>(want.map((id) => [id, { id: `sounds:${id}` }]))
  type Job = { item: LibraryItem; need: Need; files: LibraryFile[]; done: boolean; failed: string | null }
  const jobs = want.flatMap((id): Job[] => {
    const item = library().items.find((i) => i.id === id)
    if (!item) {
      results.set(id, { id: `sounds:${id}`, error: "Цього набору в бібліотеці вже немає" })
      return []
    }
    const files = lacking(item, s, hasSound)
    return [{ item, files, need: needOf(files), done: false, failed: null }]
  })
  const total = downloadSize(jobs)
  if (total > 0 && !online) return want.map((id) => ({ id: `sounds:${id}`, error: "Немає зв'язку з бібліотекою — спробуйте, коли буде інтернет" }))
  const free = await freeSpace()
  if (free !== null && free < total + 200e6) return want.map((id) => ({ id: `sounds:${id}`, error: "На диску замало місця" }))
  /** Скільки кожного файла вже тут, байтів. */
  const got: Need = {}
  const all = () => (total ? Object.values(got).reduce((a, b) => a + b, 0) / total : 1)
  const finish = async (j: Job) => {
    const { item } = j
    j.done = true
    const before = s.library[item.id]
    s.library[item.id] = installedItem(item)
    for (const f of item.files) delete s.loose?.[f.name]
    if (!s.known.includes(`sounds:${item.id}`)) s.known.push(`sounds:${item.id}`)
    // Записи, які цей набір замінив: його ж попередня версія й завантажене старішою програмою.
    const old = [...unused(Object.keys(before?.files ?? {}), s), ...dropOld(s)]
    await save()
    await eraseSounds(old)
    onProgress(`sounds:${item.id}`, 1, all())
  }
  for (const j of jobs) if (!j.files.length) await finish(j)
  const queue = [...new Map(jobs.flatMap((j) => j.files).map((f) => [f.name, f])).values()]
  const ready = new Set<string>()
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const { name, size, sha256 } = f
      const users = jobs.filter((j) => name in j.need && !j.failed)
      if (signal.aborted || !users.length) continue
      try {
        const step = (x: number) => {
          got[name] = x * size
          for (const j of users) onProgress(`sounds:${j.item.id}`, j.files.reduce((n, x) => n + (got[x.name] ?? 0), 0) / downloadSize([j]), all())
        }
        await fetchFile(site, f, soundsDir(), step, signal)
        ;(s.loose ??= {})[name] = sha256
        ready.add(name)
        for (const j of users) if (!j.failed && !j.done && j.files.every((x) => ready.has(x.name))) await finish(j)
      } catch (err) {
        for (const j of users) j.failed = signal.aborted ? "Скасовано" : (err as Error).message
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
  for (const j of jobs) if (!j.done || j.failed) results.set(j.item.id, { id: `sounds:${j.item.id}`, error: j.failed ?? "Скасовано" })
  return [...results.values()]
}

/** Чим грає сторінка і чого бракує — без мережі, з того, що вже знаємо. */
export async function soundsState(): Promise<SoundsState> {
  const s = await load()
  const lib = library()
  const now = playing(s, hasSound)
  const here = new Set(now.live.map((l) => l.program))
  const live = [
    ...now.live.map((l) => ({ ...liveView(l), here: true })),
    ...lib.items.flatMap((i) => i.live ?? []).filter((l) => !here.has(l.program)).map((l) => ({ ...liveView(l), here: false })),
  ]
  return { overlays: now.overlays, live, items: pageItems(lib, s, hasSound), instruments: lib.instruments ?? [] }
}

/** Те саме, що lib/nota/live/packs.ts LivePack: замість назв файлів — адреси. */
const liveView = ({ file, seats, needs: _, ...l }: LibraryLive) => ({ ...l, url: `/live/${file}`, ...(seats ? { seats: seats.map(({ file, ...s }) => ({ ...s, url: `/live/${file}` })) } : {}) })

// ── Розпізнавання сканів і фото (tools/omr) ─────────────────────────────────

const workerOf = (version: string) => join(readerRoot(), version, "worker.js")

/** Чого бракує: код — архівом (розпакований він у теці своєї версії), моделі — файлами. */
function readerLacking(r: LibraryReader): LibraryFile[] {
  const sums = { ...state?.loose, ...state?.reader?.files }
  const files = r.files.filter((f) => sums[f.name] !== f.sha256 || !existsSync(join(readerFiles(), f.name)))
  return existsSync(workerOf(r.version)) ? files : [r.code, ...files]
}

/** Чи є чим читати скани просто зараз (хай і не найновішим). */
export function readerReady(): boolean {
  if (REPO_READER) return true
  const r = state?.reader
  return !!r && existsSync(workerOf(r.version)) && Object.keys(r.files).every((n) => existsSync(join(readerFiles(), n)))
}

/** Скільки завантажити, щоб читати скани (0 — усе є). null — завантажити ні звідки: немає зв'язку з бібліотекою. */
export async function readerMissing(site: string): Promise<number | null> {
  await load()
  if (readerReady()) return 0
  const online = await refreshLibrary(site)
  const r = library().reader
  return online && r ? readerLacking(r).reduce((n, f) => n + f.size, 0) : null
}

/** Файл розпізнавання для сторінки (app://nota/omr/…): моделі — спільні для версій, код — своєї. */
export function readerFile(path: string): string | null {
  const r = state?.reader
  const dir = REPO_READER || (path.endsWith(".gz") ? readerFiles() : r ? join(readerRoot(), r.version) : "")
  if (!dir) return null
  const file = resolve(dir, path)
  return file.startsWith(resolve(dir) + sep) && existsSync(file) ? file : null
}

/** Завантажити чи оновити розпізнавання сканів. Обірвалось — завантажене лишається, наступного разу качається решта. */
export async function installReader(site: string, onProgress: (share: number) => void, signal: AbortSignal): Promise<void> {
  const s = await load()
  const online = await refreshLibrary(site)
  const r = library().reader
  if (!r) throw new Error("Розпізнавання в бібліотеці зараз немає")
  const need = readerLacking(r)
  const total = need.reduce((n, f) => n + f.size, 0)
  if (total && !online) throw new Error("Немає зв'язку з бібліотекою — спробуйте, коли буде інтернет")
  const free = await freeSpace()
  if (free !== null && free < total * 2 + 200e6) throw new Error("На диску замало місця")
  const got = new Map<string, number>()
  await mkdir(readerFiles(), { recursive: true })
  for (const f of need) {
    await fetchFile(site, f, readerFiles(), (x) => {
      got.set(f.name, x * f.size)
      onProgress(([...got.values()].reduce((a, b) => a + b, 0) / total) * 0.98)
    }, signal)
    ;(s.loose ??= {})[f.name] = f.sha256
    await save()
  }
  const archive = join(readerFiles(), r.code.name)
  if (!existsSync(workerOf(r.version))) {
    const dir = join(readerRoot(), r.version)
    await rm(`${dir}.part`, { recursive: true, force: true })
    await untarGz(archive, `${dir}.part`)
    if (!existsSync(join(`${dir}.part`, "worker.js"))) throw new Error("Архів доповнення неповний — спробуйте ще раз")
    await rm(dir, { recursive: true, force: true })
    await rename(`${dir}.part`, dir)
  }
  s.reader = { version: r.version, files: Object.fromEntries(r.files.map((f) => [f.name, f.sha256])) }
  for (const f of [r.code, ...r.files]) delete s.loose?.[f.name]
  if (!s.known.includes("reader")) s.known.push("reader")
  await save()
  // Код і моделі попередніх версій — геть.
  for (const n of await readdir(readerFiles())) if (!(n in s.reader.files)) await rm(join(readerFiles(), n), { force: true }).catch(() => {})
  for (const n of await readdir(readerRoot())) if (n !== "files" && n !== r.version) await rm(join(readerRoot(), n), { recursive: true, force: true }).catch(() => {})
  onProgress(1)
}

// ── Список ──────────────────────────────────────────────────────────────────

const same = (uk: string): LibraryText => ({ uk, ru: "", en: "" })

/** Список доповнень для вікна: інструменти й розпізнавання, з розмірами й станом. */
export async function listAddons(site: string): Promise<{ addons: AddonView[]; groups: Library["groups"]; online: boolean }> {
  const s = await load()
  const online = await refreshLibrary(site)
  const addons: AddonView[] = []
  for (const v of views(library(), s, hasSound)) {
    const { item } = v
    const installedDisk = v.installed ? (await Promise.all(Object.keys(s.library[item.id].files).map((n) => sizeOf(join(soundsDir(), n))))).reduce((a, b) => a + b, 0) : 0
    addons.push({
      id: `sounds:${item.id}`,
      kind: "sounds",
      title: item.title,
      purpose: item.purpose,
      group: item.group,
      need: v.need,
      disk: v.gone ? installedDisk : item.files.reduce((n, f) => n + f.size, 0),
      installed: v.installed,
      installedDisk,
      update: v.update,
      available: online && !v.gone,
      programs: itemPrograms(item),
      live: !!item.live?.length,
      date: item.date,
      ...(item.credit ? { credit: item.credit } : {}),
      ...(item.base ? { base: true } : {}),
      ...(item.previous ? { previous: true } : {}),
      // Перший показ бібліотеки: усе в ній нове, тож позначати нема чого.
      ...(s.seen && !v.installed && !s.known.includes(`sounds:${item.id}`) ? { fresh: true } : {}),
    })
  }
  // Записи, завантажені програмою до 1.0.36, яких бібліотека ще не замінила, — щоб їх можна було прибрати.
  for (const [id, pack] of Object.entries(s.sounds)) {
    const installedDisk = (await Promise.all(Object.keys(pack.files).map((n) => sizeOf(join(soundsDir(), n))))).reduce((a, b) => a + b, 0)
    const title = SOUND_PACKS.find((p) => p.id === id)?.title ?? s.cache?.packs?.find((p) => p.id === id)?.title ?? id
    addons.push({ id: `old:${id}`, kind: "sounds", title: same(title), purpose: same(""), group: "old", need: {}, disk: installedDisk, installed: true, installedDisk, update: false, available: false, programs: pack.overlays.map((o) => o.program) })
  }
  const reader = library().reader
  if (reader || s.reader) {
    const need = reader ? readerLacking(reader) : []
    const ready = readerReady()
    const size = (files: readonly LibraryFile[]) => files.reduce((n, f) => n + f.size, 0)
    addons.push({
      id: "reader",
      kind: "recognition",
      title: same("Розпізнавання сканів і фото нот"),
      purpose: same("Читає скани, фото й PDF просто на цьому комп'ютері: ноти, слова під ними, кілька сторінок. Файл нікуди не надсилається, інтернет не потрібен."),
      need: needOf(need),
      disk: reader ? size([...reader.files, reader.code]) + reader.code.size * 3 : 0,
      installed: ready,
      installedDisk: ready ? await sizeOf(readerRoot()) : 0,
      update: ready && need.length > 0,
      available: online && !!reader,
      ...(reader?.credit ? { credit: reader.credit } : {}),
    })
  }
  if (s.recognition) {
    const installedDisk = (await sizeOf(recognitionRoot())) + (await sizeOf(javaRoot()))
    addons.push({
      id: "recognition",
      kind: "recognition",
      title: same("Попереднє розпізнавання (Audiveris)"),
      purpose: same("Ним Nota читала скани до версії 1.0.36. Нове розпізнавання точніше, тож це можна видалити."),
      need: {},
      disk: installedDisk,
      installed: true,
      installedDisk,
      update: false,
      available: false,
    })
  }
  return { addons, groups: library().groups, online }
}

export async function removeAddon(id: string): Promise<void> {
  const s = await load()
  if (id === "reader") {
    for (const n of Object.keys(s.loose ?? {})) if (n.startsWith("nota-omr-")) delete s.loose![n]
    delete s.reader
    await rm(readerRoot(), { recursive: true, force: true })
  } else if (id === "recognition") {
    await rm(recognitionRoot(), { recursive: true, force: true })
    await rm(javaRoot(), { recursive: true, force: true })
    delete s.recognition
  } else {
    const key = id.replace(/^(sounds|old):/, "")
    const from: Record<string, { files: Record<string, string> }> = id.startsWith("old:") ? s.sounds : s.library
    const files = Object.keys(from[key]?.files ?? {})
    delete from[key]
    await eraseSounds(unused(files, s))
  }
  await save()
}

/** Попереднє розпізнавання, якщо воно лишилося: тека Audiveris і java (null — немає чи неповне). */
export function recognitionModule(): OmrModule | null {
  const r = state?.recognition
  if (!r) return null
  const dir = join(recognitionRoot(), r.version)
  const java = r.java.own ? ownJava(r.java.own) : r.java.system
  return java && existsSync(java) && omrReady(dir) ? { dir, java } : null
}

/** Файл звуку з бібліотеки (протокол app://nota/soundfonts/… і /live/… бере його звідти: у самій програмі звуків немає). */
export function addonSoundFile(name: string): string | null {
  return /^[\w.-]+$/.test(name) ? soundPath(name) : null
}

/** Що варто запропонувати: оновлення встановленого й нові інструменти, про які людина ще не чула. */
export async function addonNews(site: string): Promise<{ updates: AddonView[]; fresh: AddonView[] }> {
  const { addons, online } = await listAddons(site)
  if (!online) return { updates: [], fresh: [] }
  return { updates: addons.filter((a) => a.update && a.available), fresh: addons.filter((a) => a.fresh && a.available) }
}

/** Людина побачила список — нові інструменти вже не «нові». */
export async function markKnown(ids: string[]) {
  const s = await load()
  for (const id of ids) if (!s.known.includes(id)) s.known.push(id)
  s.seen = true
  await save()
}

/** Прочитати стан на старті (щоб recognitionModule і soundsState працювали одразу) і звести його з каталогом. */
export async function initAddons() {
  const s = await load()
  // Файли набору, який минулого разу так і не довантажився, — лише зайве місце на диску.
  const loose = Object.keys(s.loose ?? {})
  delete s.loose
  await eraseSounds(unused(loose, s))
  await settle().catch(() => {})
  await rm(join(root(), "tmp"), { recursive: true, force: true }).catch(() => {})
  for (const name of await readdir(soundsDir()).catch(() => [] as string[])) {
    if (name.endsWith(".part")) await rm(join(soundsDir(), name), { force: true }).catch(() => {})
  }
  for (const name of await readdir(readerFiles()).catch(() => [] as string[])) {
    if (!(name in (s.reader?.files ?? {}))) await rm(join(readerFiles(), name), { force: true }).catch(() => {})
  }
}
