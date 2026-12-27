/**
 * Доповнення програми: живі інструменти їдуть у ній самій (bundled.ts), а решту людина вибирає
 * сама у вікні «Доповнення» — з розміром і поясненням, навіщо це:
 *
 *  - звуки, яких ця версія ще не має: попередні записи на вибір і нові інструменти, що з'явились після випуску, —
 *    ті самі файли, що грає сайт (/soundfonts/…), список і контрольні суми — /api/nota/sounds;
 *  - «Розпізнавання без інтернету» — Audiveris і мови (omr.ts), архів із релізу програми на
 *    GitHub через сайт (/api/nota-desktop/latest → modules), і Java — окремим архівом звідти ж
 *    (→ java), лише якщо на комп'ютері немає своєї підходящої (java.ts).
 *
 * Нічого не качається без згоди. Раз на добу програма звіряє встановлене із сайтом і, якщо
 * з'явилися оновлення чи нові набори, пропонує їх (main.ts). Усе лежить у <userData>/addons:
 *   sounds/<файл>.sf3, recognition/<версія>/{app,tessdata}, java/<версія>/bin/java, state.json.
 */

import { app, net } from "electron"
import { existsSync } from "node:fs"
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { findSystemJava, javaInfo, MIN_JAVA } from "./java"
import { localOmrSupported, MAC_OMR_MIN, omrReady, type OmrModule } from "./omr"
import { filesBesideBundled } from "./overlays"
import { untarGz } from "./untar"
import { downloadFile, fetchLatest, userAgent, type UpdateFile } from "./updater"

export type AddonKind = "sounds" | "recognition"

export type Addon = {
  id: string
  kind: AddonKind
  title: string
  purpose: string
  /** Скільки завантажити (для оновлення — лише змінене). */
  download: number
  /** Скільки займе на диску. */
  disk: number
  installed: boolean
  /** Скільки займає зараз. */
  installedDisk: number
  /** Встановлене, а на сайті новіше. */
  update: boolean
  /** Є на сайті (а не лише в кеші, коли немає інтернету). */
  available: boolean
  /** Пояснення до розміру (наприклад, що Java вже є на комп'ютері). */
  note?: string
  /** Числа для пояснення: {v} — версія Java чи macOS. */
  noteVars?: { v: number }
  /** Набір звуків: які інструменти в ньому (номери lib/nota/instruments.ts). */
  programs?: number[]
}

type SoundsPack = { id: string; title: string; purpose: string; files: { name: string; size: number; sha256: string }[]; overlays: { program: number; file: string }[] }
type RecognitionInfo = UpdateFile & { version: string }
/** Java доповнення: своя (завантажена, версія) чи та, що вже була на комп'ютері (шлях). */
type JavaChoice = { own?: string; system?: string }

type State = {
  sounds: Record<string, { files: Record<string, string>; overlays: { program: number; file: string }[] }>
  recognition?: { version: string; java: JavaChoice }
  /** Доповнення, про які людина вже знає (щоб про новий набір сказати лише раз). */
  known: string[]
  /** Остання відповідь сайту — щоб показати список і без інтернету. */
  cache?: { packs: SoundsPack[]; recognition?: RecognitionInfo; java?: RecognitionInfo }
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

/** Записи, що їдуть у самій програмі (bundled.ts BUNDLED_OVERLAYS), і файли, що переїхали, — їх у наборах не пропонуємо. */
let bundled: { overlays: { program: number; url: string }[]; renamed: Record<string, string> } = { overlays: [], renamed: {} }

/** Набір без записів, які ця програма вже має (null — нічого нового в ньому немає). */
function besideBundled(p: SoundsPack): SoundsPack | null {
  const keep = filesBesideBundled(p.overlays, bundled.overlays, bundled.renamed)
  const files = p.files.filter((f) => keep.has(f.name))
  return files.length ? { ...p, files, overlays: p.overlays.filter((o) => keep.has(o.file)) } : null
}

/** Ті самі інструменти тими самими файлами — у якому б порядку сайт їх не назвав. */
const sameOverlays = (a: SoundsPack["overlays"], b: SoundsPack["overlays"]) => {
  const key = (l: SoundsPack["overlays"]) => l.map((o) => `${o.program} ${o.file}`).sort().join("\n")
  return key(a) === key(b)
}

async function load(): Promise<State> {
  if (state) return state
  try {
    state = JSON.parse(await readFile(stateFile(), "utf8")) as State
    state.sounds ??= {}
    state.known ??= []
  } catch {
    state = { sounds: {}, known: [] }
  }
  return state
}

async function save() {
  if (!state) return
  await mkdir(root(), { recursive: true })
  await writeFile(`${stateFile()}.tmp`, JSON.stringify(state))
  await rename(`${stateFile()}.tmp`, stateFile())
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

/** Що пропонує сайт зараз (без інтернету — з кешу). */
type Offer = { packs: SoundsPack[]; recognition?: RecognitionInfo; java?: RecognitionInfo; soundsOnline: boolean; recognitionOnline: boolean; online: boolean }

async function fetchSounds(site: string): Promise<SoundsPack[]> {
  const res = await net.fetch(`${site}/api/nota/sounds`, { headers: { "User-Agent": userAgent() }, cache: "no-store" })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const raw = (await res.json()) as { packs?: SoundsPack[] }
  return (raw.packs ?? []).filter(
    (p) => typeof p.id === "string" && /^[\w-]+$/.test(p.id) && Array.isArray(p.files) && p.files.every((f) => /^[\w.-]+\.(sf2|sf3|wav)$/i.test(f.name) && /^[0-9a-f]{64}$/.test(f.sha256)),
  )
}

/** Що пропонує сайт зараз. Звуки й розпізнавання — окремо: одне недоступне — інше працює; без інтернету — з кешу. */
async function fetchOffer(site: string): Promise<Offer> {
  const s = await load()
  const [sounds, latest] = await Promise.all([fetchSounds(site).catch(() => null), fetchLatest(site).catch(() => null)])
  const offer: Offer = {
    packs: sounds ?? s.cache?.packs ?? [],
    recognition: latest ? latest.module : s.cache?.recognition,
    java: latest ? latest.java : s.cache?.java,
    soundsOnline: !!sounds,
    recognitionOnline: !!latest,
    online: !!sounds || !!latest,
  }
  if (sounds || latest) {
    s.cache = { packs: offer.packs, recognition: offer.recognition, java: offer.java }
    await save()
  }
  return { ...offer, packs: offer.packs.map(besideBundled).filter((p): p is SoundsPack => !!p) }
}

function packUrl(site: string, name: string) {
  return `${site}/soundfonts/${encodeURIComponent(name)}`
}

/** Список доповнень для вікна: набори звуків і розпізнавання, з розмірами й станом. */
export async function listAddons(site: string): Promise<{ addons: Addon[]; online: boolean }> {
  const s = await load()
  const offer = await fetchOffer(site)
  const addons: Addon[] = []
  for (const p of offer.packs) {
    const mine = s.sounds[p.id]
    const changed = p.files.filter((f) => mine?.files[f.name] !== f.sha256 || !existsSync(join(soundsDir(), f.name)))
    const installedDisk = mine ? (await Promise.all(Object.keys(mine.files).map((n) => sizeOf(join(soundsDir(), n))))).reduce((a, b) => a + b, 0) : 0
    addons.push({
      id: `sounds:${p.id}`,
      kind: "sounds",
      title: p.title,
      purpose: p.purpose,
      download: (mine ? changed : p.files).reduce((n, f) => n + f.size, 0),
      disk: p.files.reduce((n, f) => n + f.size, 0),
      installed: !!mine,
      installedDisk,
      update: !!mine && (changed.length > 0 || !sameOverlays(mine.overlays, p.overlays)),
      available: offer.soundsOnline,
      programs: p.overlays.map((o) => o.program),
    })
  }
  // Набори, яких на сайті вже немає, але встановлені, — щоб їх можна було прибрати.
  for (const [id, mine] of Object.entries(s.sounds)) {
    if (offer.packs.some((p) => p.id === id)) continue
    const installedDisk = (await Promise.all(Object.keys(mine.files).map((n) => sizeOf(join(soundsDir(), n))))).reduce((a, b) => a + b, 0)
    addons.push({ id: `sounds:${id}`, kind: "sounds", title: id, purpose: "", download: 0, disk: installedDisk, installed: true, installedDisk, update: false, available: false })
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
      title: "Розпізнавання без інтернету",
      purpose:
        "Відкриває PDF і фото нот просто на комп'ютері, без сайту й інтернету: ноти, слова під ними, кілька сторінок. Без цього доповнення PDF і фото розпізнає сайт церкви (потрібен інтернет).",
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
  return { addons, online: offer.online }
}

/** Встановити чи оновити. Хід — частка від 0 до 1. */
export async function installAddon(site: string, id: string, onProgress: (share: number) => void, signal?: AbortSignal): Promise<void> {
  const s = await load()
  const offer = await fetchOffer(site)
  if (id === "recognition") {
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
    if (!s.known.includes(id)) s.known.push(id)
    await save()
    onProgress(1)
    return
  }
  if (!offer.soundsOnline) throw new Error("Немає зв'язку із сайтом — спробуйте, коли буде інтернет")
  const packId = id.replace(/^sounds:/, "")
  const pack = offer.packs.find((p) => p.id === packId)
  if (!pack) throw new Error("Цього набору на сайті вже немає")
  const mine = s.sounds[packId]
  const todo = pack.files.filter((f) => mine?.files[f.name] !== f.sha256 || !existsSync(join(soundsDir(), f.name)))
  const total = todo.reduce((n, f) => n + f.size, 0) || 1
  let done = 0
  for (const f of todo) {
    await downloadFile({ name: f.name, size: f.size, sha256: f.sha256, url: packUrl(site, f.name) }, join(soundsDir(), f.name), (x) => onProgress((done + x * f.size) / total), signal)
    done += f.size
  }
  // Файли, що з набору зникли (замінені новою версією), — прибрати, якщо ними не користується інший набір.
  const keep = new Set(pack.files.map((f) => f.name))
  const others = new Set(Object.entries(s.sounds).filter(([k]) => k !== packId).flatMap(([, v]) => Object.keys(v.files)))
  for (const name of Object.keys(mine?.files ?? {})) if (!keep.has(name) && !others.has(name)) await rm(join(soundsDir(), name), { force: true })
  s.sounds[packId] = { files: Object.fromEntries(pack.files.map((f) => [f.name, f.sha256])), overlays: pack.overlays }
  if (!s.known.includes(id)) s.known.push(id)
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
    const packId = id.replace(/^sounds:/, "")
    const mine = s.sounds[packId]
    delete s.sounds[packId]
    const others = new Set(Object.values(s.sounds).flatMap((v) => Object.keys(v.files)))
    for (const name of Object.keys(mine?.files ?? {})) if (!others.has(name)) await rm(join(soundsDir(), name), { force: true })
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

/** Файл звуку з доповнень (протокол app://nota/soundfonts/… бере спершу його). */
export function addonSoundFile(name: string): string | null {
  if (!/^[\w.-]+$/.test(name)) return null
  const file = join(soundsDir(), name)
  return existsSync(file) ? file : null
}

/** Які інструменти звучать живими записами — лише зі встановлених наборів. */
export function installedOverlays(): { program: number; url: string }[] {
  const out: { program: number; url: string }[] = []
  for (const pack of Object.values(state?.sounds ?? {})) {
    for (const o of pack.overlays) if (existsSync(join(soundsDir(), o.file))) out.push({ program: o.program, url: `/soundfonts/${o.file}` })
  }
  return out
}

/** Що варто запропонувати: оновлення встановленого й нові набори, про які людина ще не чула. */
export async function addonNews(site: string): Promise<{ updates: Addon[]; fresh: Addon[] }> {
  const s = await load()
  const { addons, online } = await listAddons(site)
  if (!online) return { updates: [], fresh: [] }
  return {
    updates: addons.filter((a) => a.update && a.available),
    fresh: addons.filter((a) => !a.installed && a.available && !s.known.includes(a.id)),
  }
}

/** Людина побачила список — нові набори вже не «нові». */
export async function markKnown(ids: string[]) {
  const s = await load()
  for (const id of ids) if (!s.known.includes(id)) s.known.push(id)
  await save()
}

/**
 * Програму оновили, і запис, який людина колись завантажила набором, тепер їде в ній самій (або новіший за завантажений):
 * грає вже він, тож старий файл — лише зайве місце на диску. Прибрати його з набору; решта набору лишається як була.
 */
async function dropBundled() {
  const s = await load()
  const gone = new Set<string>()
  for (const [id, pack] of Object.entries(s.sounds)) {
    const keep = filesBesideBundled(pack.overlays, bundled.overlays, bundled.renamed)
    const old = Object.keys(pack.files).filter((n) => !keep.has(n))
    if (!old.length) continue
    for (const n of old) {
      gone.add(n)
      delete pack.files[n]
    }
    pack.overlays = pack.overlays.filter((o) => keep.has(o.file))
    if (!Object.keys(pack.files).length) delete s.sounds[id]
  }
  if (!gone.size) return
  await save()
  const used = new Set(Object.values(s.sounds).flatMap((p) => Object.keys(p.files)))
  for (const n of gone) if (!used.has(n)) await rm(join(soundsDir(), n), { force: true }).catch(() => {})
}

/** Прочитати стан на старті (щоб recognitionDir і installedOverlays працювали одразу). own — записи самої програми. */
export async function initAddons(own: typeof bundled) {
  bundled = own
  await load()
  await dropBundled()
  await rm(join(root(), "tmp"), { recursive: true, force: true }).catch(() => {})
  for (const name of await readdir(soundsDir()).catch(() => [] as string[])) {
    if (name.endsWith(".part")) await rm(join(soundsDir(), name), { force: true }).catch(() => {})
  }
}
