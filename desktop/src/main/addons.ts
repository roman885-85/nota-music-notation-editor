/**
 * Доповнення програми. У ній самій — редактор; звуки й розпізнавання людина завантажує сама — у вікні «Доповнення» чи
 * просто з програвача, з розміром і поясненням, навіщо це:
 *
 *  - інструменти — записи справжніх інструментів, по набору на інструмент (library.ts). Перелік — не в програмі, а в
 *    каталозі library.json поруч із самими файлами, у випуску «library» на GitHub (tools/library): новий чи кращий запис
 *    з'являється тут без нової версії програми. Не відповідає GitHub — ті самі файли дає сайт церкви;
 *  - «Розпізнавання без інтернету» — Audiveris і мови (omr.ts), архів із релізу програми на
 *    GitHub через сайт (/api/nota-desktop/latest → modules), і Java — окремим архівом звідти ж
 *    (→ java), лише якщо на комп'ютері немає своєї підходящої (java.ts).
 *
 * Нічого не качається без згоди. Раз на добу програма звіряє встановлене з каталогом і, якщо
 * з'явилися оновлення чи нові інструменти, пропонує їх (main.ts). Усе лежить у <userData>/addons:
 *   sounds/<файл>.sf3|.nlp, recognition/<версія>/{app,tessdata}, java/<версія>/bin/java, state.json.
 */

import { app, net } from "electron"
import { existsSync } from "node:fs"
import { mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { itemPrograms, parseLibrary, type Library, type LibraryFile, type LibraryLive, type LibraryText } from "@/lib/nota/sound-library"
import { SOUND_PACKS } from "@/lib/nota/instruments"
import type { AddonResult, AddonView, SoundsState } from "../shared/ipc"
import snapshot from "../../../tools/library/library.json"
import { findSystemJava, javaInfo, MIN_JAVA } from "./java"
import { adopt, dropOld, installedItem, lacking, pageItems, playing, unused, views, type SoundState } from "./library"
import { localOmrSupported, MAC_OMR_MIN, omrReady, type OmrModule } from "./omr"
import { untarGz } from "./untar"
import { downloadFile, fetchLatest, userAgent, type UpdateFile } from "./updater"

/** Випуск бібліотеки: каталог і файли. NOTA_LIBRARY — лише для перевірки незібраної програми. */
const LIBRARY = (!app.isPackaged && process.env.NOTA_LIBRARY) || "https://github.com/roman885-85/nota-music-notation-editor/releases/download/library"

type RecognitionInfo = UpdateFile & { version: string }
/** Java доповнення: своя (завантажена, версія) чи та, що вже була на комп'ютері (шлях). */
type JavaChoice = { own?: string; system?: string }

type State = SoundState & {
  recognition?: { version: string; java: JavaChoice }
  /** Доповнення, про які людина вже знає (щоб про нове сказати лише раз). */
  known: string[]
  /** Людина вже бачила список інструментів: відтоді те, чого в ньому не було, — «нове». */
  seen?: boolean
  /** Каталог бібліотеки з останньої відповіді — щоб показати список і без інтернету. */
  catalog?: unknown
  /** Остання відповідь сайту про розпізнавання. packs — набори звуків до 1.0.36: звідти назви завантаженого раніше. */
  cache?: { packs?: { id: string; title: string }[]; recognition?: RecognitionInfo; java?: RecognitionInfo }
}

const root = () => join(app.getPath("userData"), "addons")
const soundsDir = () => join(root(), "sounds")
const recognitionRoot = () => join(root(), "recognition")
const javaRoot = () => join(root(), "java")
const javaExe = process.platform === "win32" ? "java.exe" : "java"
const ownJava = (version: string) => join(javaRoot(), version, "bin", javaExe)
const stateFile = () => join(root(), "state.json")

/** Скільки розпаковане займає відносно архіву: Audiveris з мовами й окремо Java. */
const MODULE_RATIO = 1.55
const JAVA_RATIO = 2.9

/** Java на комп'ютері шукаємо раз за запуск програми (це кілька запусків java -version). */
let systemJava: Promise<string | null> | null = null
function localJava(): Promise<string | null> {
  systemJava ??= findSystemJava().catch(() => null)
  return systemJava
}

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

const placesOf = (site: string, name: string) => [`${LIBRARY}/${encodeURIComponent(name)}`, `${site}/${name.endsWith(".nlp") ? "live" : "soundfonts"}/${encodeURIComponent(name)}`]

/** Один файл бібліотеки: з GitHub, а не вийде — із сайту. */
async function fetchSound(site: string, f: LibraryFile, onProgress: (share: number) => void, signal: AbortSignal): Promise<void> {
  let last: unknown = null
  for (const url of placesOf(site, f.name)) {
    try {
      await downloadFile({ ...f, url }, join(soundsDir(), f.name), onProgress, signal, { tries: 3 })
      return
    } catch (err) {
      if (signal.aborted) throw err
      last = err
    }
  }
  throw last
}

/** Скільки файлів качати разом: наборів багато, файли невеликі — по одному довше чекали б на відповіді, ніж качали. */
const AT_ONCE = 3

/**
 * Завантажити набори бібліотеки. Основний набір (без нього не грає нічого) додається сам. Кожен набір стає
 * встановленим, щойно готові всі його файли: скасували чи обірвався зв'язок — уже завантажене лишається.
 */
export async function installSounds(site: string, ids: string[], onProgress: (id: string, share: number, all: number) => void, signal: AbortSignal): Promise<AddonResult[]> {
  const s = await load()
  const online = await refreshLibrary(site)
  const base = library().items.find((i) => i.base)
  const want = [...new Set([...(base && !s.library[base.id] ? [base.id] : []), ...ids])]
  const results = new Map<string, AddonResult>(want.map((id) => [id, { id: `sounds:${id}` }]))
  const jobs = want.flatMap((id) => {
    const item = library().items.find((i) => i.id === id)
    if (!item) {
      results.set(id, { id: `sounds:${id}`, error: "Цього набору в бібліотеці вже немає" })
      return []
    }
    const files = lacking(item, s, hasSound)
    return [{ item, files, left: files.length, total: files.reduce((n, f) => n + f.size, 0), got: new Map<string, number>(), failed: null as string | null }]
  })
  const total = jobs.reduce((n, j) => n + j.total, 0)
  if (total > 0 && !online) return want.map((id) => ({ id: `sounds:${id}`, error: "Немає зв'язку з бібліотекою — спробуйте, коли буде інтернет" }))
  const free = await freeSpace()
  if (free !== null && free < total + 200e6) return want.map((id) => ({ id: `sounds:${id}`, error: "На диску замало місця" }))
  const all = () => (total ? jobs.reduce((n, j) => n + [...j.got.values()].reduce((a, b) => a + b, 0), 0) / total : 1)
  const finish = async (j: (typeof jobs)[number]) => {
    const { item } = j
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
  const queue = jobs.flatMap((j) => j.files.map((f) => ({ j, f })))
  const worker = async () => {
    for (;;) {
      const next = queue.shift()
      if (!next) return
      const { j, f } = next
      if (signal.aborted || j.failed) continue
      try {
        await fetchSound(site, f, (x) => {
          j.got.set(f.name, x * f.size)
          onProgress(`sounds:${j.item.id}`, [...j.got.values()].reduce((a, b) => a + b, 0) / j.total, all())
        }, signal)
        ;(s.loose ??= {})[f.name] = f.sha256
        if (--j.left === 0) await finish(j)
      } catch (err) {
        j.failed = signal.aborted ? "Скасовано" : (err as Error).message
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
  for (const j of jobs) if (j.left > 0 || j.failed) results.set(j.item.id, { id: `sounds:${j.item.id}`, error: j.failed ?? "Скасовано" })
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

const liveView = ({ program, file, inst, gain, lo, hi, groups, reach }: LibraryLive) => ({ program, inst, url: `/live/${file}`, gain, lo, hi, ...(groups ? { groups } : {}), ...(reach !== undefined ? { reach } : {}) })

// ── Розпізнавання ───────────────────────────────────────────────────────────

/** Що пропонує сайт для розпізнавання (без інтернету — з кешу). */
type Offer = { recognition?: RecognitionInfo; java?: RecognitionInfo; recognitionOnline: boolean }

async function fetchOffer(site: string): Promise<Offer> {
  const s = await load()
  const latest = await fetchLatest(site).catch(() => null)
  if (latest) {
    s.cache = { ...s.cache, recognition: latest.module, java: latest.java }
    await save()
  }
  return { recognition: latest ? latest.module : s.cache?.recognition, java: latest ? latest.java : s.cache?.java, recognitionOnline: !!latest }
}

const same = (uk: string): LibraryText => ({ uk, ru: "", en: "" })

/** Список доповнень для вікна: інструменти й розпізнавання, з розмірами й станом. */
export async function listAddons(site: string): Promise<{ addons: AddonView[]; groups: Library["groups"]; online: boolean }> {
  const s = await load()
  const [online, offer] = await Promise.all([refreshLibrary(site), fetchOffer(site)])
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
      download: v.download,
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
    addons.push({ id: `old:${id}`, kind: "sounds", title: same(title), purpose: same(""), group: "old", download: 0, disk: installedDisk, installed: true, installedDisk, update: false, available: false, programs: pack.overlays.map((o) => o.program) })
  }
  const rec = offer.recognition
  const mod = recognitionModule()
  if (rec || mod) {
    const sys = await localJava()
    const mine = s.recognition
    const ownVersion = mine?.java.own
    // Своя Java потрібна, лише якщо на комп'ютері немає підходящої.
    const needJava = !sys
    const javaOutdated = needJava && !!offer.java && ownVersion !== offer.java.version
    const moduleOutdated = !!rec && mine?.version !== rec.version
    const installedDisk = mod ? (await sizeOf(mod.dir)) + (ownVersion ? await sizeOf(join(javaRoot(), ownVersion)) : 0) : 0
    const javaSize = needJava ? (offer.java?.size ?? 0) : 0
    addons.push({
      id: "recognition",
      kind: "recognition",
      title: same("Розпізнавання без інтернету"),
      purpose: same(
        "Відкриває PDF і фото нот просто на комп'ютері, без сайту й інтернету: ноти, слова під ними, кілька сторінок. Без цього доповнення PDF і фото розпізнає сайт церкви (потрібен інтернет).",
      ),
      download: mod ? (moduleOutdated ? (rec?.size ?? 0) : 0) + (javaOutdated || (needJava && !ownVersion) ? javaSize : 0) : (rec?.size ?? 0) + javaSize,
      disk: Math.round((rec?.size ?? 0) * MODULE_RATIO + javaSize * JAVA_RATIO),
      installed: !!mod,
      installedDisk,
      update: !!mod && (moduleOutdated || javaOutdated || (needJava && !ownVersion)),
      available: localOmrSupported() && !!rec && offer.recognitionOnline && (!needJava || !!offer.java),
      note: !localOmrSupported()
        ? "Працює лише на macOS {v} і новіших. На цьому Mac PDF і фото розпізнає сайт церкви — там працює все, ноти й слова (потрібен інтернет)."
        : sys
        ? "Java вже є на комп'ютері — завантажувати її не треба."
        : "Разом із Java {v} — без неї розпізнавання не працює; на комп'ютері підходящої Java не знайшлося.",
      noteVars: { v: localOmrSupported() ? MIN_JAVA : MAC_OMR_MIN },
    })
  }
  return { addons, groups: library().groups, online: online || offer.recognitionOnline }
}

/** Встановити чи оновити розпізнавання. Хід — частка від 0 до 1. */
export async function installRecognition(site: string, onProgress: (share: number) => void, signal?: AbortSignal): Promise<void> {
  const s = await load()
  const offer = await fetchOffer(site)
  if (!localOmrSupported()) throw new Error(`Розпізнавання без інтернету працює лише на macOS ${MAC_OMR_MIN} і новіших`)
  if (!offer.recognitionOnline) throw new Error("Немає зв'язку із сайтом — спробуйте, коли буде інтернет")
  const rec = offer.recognition
  if (!rec) throw new Error("Для цієї системи доповнення ще немає")
  const sys = await localJava()
  const javaPack = sys ? undefined : offer.java
  if (!sys && !javaPack) throw new Error("Для цієї системи ще немає Java для доповнення")
  const needModule = s.recognition?.version !== rec.version || !omrReady(join(recognitionRoot(), rec.version))
  const needJava = !!javaPack && (s.recognition?.java.own !== javaPack.version || !existsSync(ownJava(javaPack.version)))
  const total = (needModule ? rec.size : 0) + (needJava ? javaPack!.size : 0) || 1
  let base = 0
  const step = (size: number) => (x: number) => onProgress((base + x * size) / total)
  await rm(join(root(), "tmp"), { recursive: true, force: true })
  if (needModule) {
    await fetchAndUnpack(rec, join(recognitionRoot(), rec.version), step(rec.size), signal, (dir) => omrReady(dir))
    base += rec.size
    for (const name of await readdir(recognitionRoot()).catch(() => [] as string[])) {
      if (name !== rec.version) await rm(join(recognitionRoot(), name), { recursive: true, force: true }).catch(() => {})
    }
  }
  if (needJava) {
    await fetchAndUnpack(javaPack!, join(javaRoot(), javaPack!.version), step(javaPack!.size), signal, (dir) => existsSync(join(dir, "bin", javaExe)))
    base += javaPack!.size
    const info = await javaInfo(ownJava(javaPack!.version))
    if (!info || info.major < MIN_JAVA) throw new Error("Завантажена Java не запускається на цьому комп'ютері")
  }
  // Своя Java більше не потрібна (на комп'ютері з'явилась своя) чи застаріла — прибрати.
  const keepJava = javaPack?.version
  for (const name of await readdir(javaRoot()).catch(() => [] as string[])) {
    if (name !== keepJava) await rm(join(javaRoot(), name), { recursive: true, force: true }).catch(() => {})
  }
  s.recognition = { version: rec.version, java: sys ? { system: sys } : { own: javaPack!.version } }
  if (!s.known.includes("recognition")) s.known.push("recognition")
  await save()
  onProgress(1)
}

export async function removeAddon(id: string): Promise<void> {
  const s = await load()
  if (id === "recognition") {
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

/** Встановлене доповнення розпізнавання: тека Audiveris і java (або null — немає чи неповне). */
export function recognitionModule(): OmrModule | null {
  const r = state?.recognition
  if (!r) return null
  const dir = join(recognitionRoot(), r.version)
  const java = r.java.own ? ownJava(r.java.own) : r.java.system
  return java && existsSync(java) && omrReady(dir) ? { dir, java } : null
}

/** Завантажити архів, розпакувати в target (через target.part) і перевірити, що все на місці. */
async function fetchAndUnpack(pack: UpdateFile, target: string, onProgress: (share: number) => void, signal: AbortSignal | undefined, ok: (dir: string) => boolean) {
  const archive = join(root(), "tmp", pack.name)
  await downloadFile(pack, archive, (x) => onProgress(x * 0.75), signal)
  const part = `${target}.part`
  await rm(part, { recursive: true, force: true })
  let done = 0
  await untarGz(archive, part, (n) => {
    done += n
    onProgress(0.75 + 0.25 * Math.min(1, done / pack.size))
  })
  await rm(archive, { force: true })
  if (!ok(part)) {
    await rm(part, { recursive: true, force: true })
    throw new Error("Архів доповнення неповний — спробуйте ще раз")
  }
  await rm(target, { recursive: true, force: true })
  await rename(part, target)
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
}
