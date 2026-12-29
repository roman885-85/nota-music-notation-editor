/**
 * Бібліотека інструментів: записи справжніх інструментів, які програма на комп'ютері завантажує окремо — у вікні
 * «Доповнення» чи просто з програвача, коли в нотах є інструмент, якого ще немає.
 *
 * Власник 28.12.2026: «все библиотеки инструментов загружаются в дополнениях без сборки приложения» і «все встроенные
 * в последней сборке звуки убрать и перенести их в библиотеку для загрузки». Тож у самій програмі звуків немає, а
 * перелік інструментів — не в коді, а в каталозі (tools/library → випуск «library» на GitHub): новий чи кращий запис —
 * це новий файл і новий каталог, програму для цього не збирають.
 *
 * Тут — вигляд каталогу, його перевірка (він приходить з мережі) і те, що знає про бібліотеку сторінка: чого бракує
 * цим нотам. На сайті бібліотеки немає (null): там записи беруться із сервера самі, лише потрібні ноти.
 */

import { OMR_PROTOCOL } from "./omr-protocol"

/** Мови програми. Тексти каталогу — усіма трьома в самому каталозі: словника для нового інструмента програма не має. */
export type LibraryText = { uk: string; ru: string; en: string }

export type LibraryFile = { name: string; size: number; sha256: string }
/** Який інструмент (номер lib/nota/instruments.ts) яким файлом звучить; bank — зсув банку попередніх записів. */
export type LibraryOverlay = { program: number; file: string; bank?: number }
/** Живі ноти (lib/nota/live/packs.ts LivePack): який інструмент з якого пакета і як його грати. */
export type LibraryLive = {
  program: number
  file: string
  inst: string
  gain: number
  lo: number
  hi: number
  groups?: string[]
  reach?: number
  /** Гітара: кожну струну записано окремо (LivePack.strings). */
  strings?: boolean
  /** Група (LivePack.seats): хто в ній грає і з яких пакетів; file — пакет першого місця. */
  seats?: LibrarySeat[]
  /** Що рушій має вміти, щоб цим грати (LIBRARY_FEATURES). Не вміє — інструмент грає окремими нотами, пакета не качаємо. */
  needs?: string[]
}

/** Місце групи (lib/nota/live/packs.ts LiveSeat): інструмент, пакет, межі, зручний регістр і де сидять музиканти. */
export type LibrarySeat = { program: number; file: string; gain: number; lo: number; hi: number; best: [number, number]; pans: number[] }

/** Файли, без яких жива гра інструмента не звучить: свій пакет, а в групи — кожного місця. */
export const liveFiles = (l: Pick<LibraryLive, "file" | "seats">): string[] => (l.seats ? [...new Set(l.seats.map((s) => s.file))] : [l.file])

export type LibraryItem = {
  id: string
  group: string
  title: LibraryText
  purpose: LibraryText
  /** Від якого дня цей запис (РРРР-ММ-ДД): новіший — «є оновлення». */
  date: string
  /** Чиї це записи й на яких умовах. */
  credit?: string
  /** Той самий файл може бути в кількох наборах: струнний оркестр грає записами скрипки, альта… Завантажується він раз. */
  files: LibraryFile[]
  overlays: LibraryOverlay[]
  live?: LibraryLive[]
  /** Основний набір: без нього не грає нічого, тож він завантажується разом із першим інструментом. */
  base?: true
  /** Записи, які замінили новіші, — лише на вибір. */
  previous?: true
  /** Що програма має вміти, щоб цим грати. Не вміє — набору не показує. */
  needs?: string[]
}

/** Інструмент, якого немає в коді програми: з'являється у списках разом зі своїм записом. group — як в INSTRUMENTS. */
export type LibraryInstrument = { program: number; label: LibraryText; group: string; needs?: string[] }

/**
 * Розпізнавання сканів і фото (tools/omr) — теж звідси: код і моделі, які читають ноти просто на цьому комп'ютері.
 * Новий код чи моделі — нові файли з новими назвами.
 */
export type LibraryReader = {
  /** Якими повідомленнями говорить (lib/nota/omr-protocol.ts OMR_PROTOCOL). */
  protocol: number
  version: string
  date: string
  credit?: string
  /** Увесь код одним архівом (.tar.gz). */
  code: LibraryFile
  /** Моделі й рушій — лежать поруч із кодом. */
  files: LibraryFile[]
}

export type Library = {
  format: 1
  date: string
  groups: { id: string; title: LibraryText }[]
  items: LibraryItem[]
  instruments?: LibraryInstrument[]
  reader?: LibraryReader
}

/** Що ця програма вміє з бібліотеки, крім звичайних банків і живих нот: pluck — щипкові цілими ударами (lib/nota/live/pluck.ts). */
export const LIBRARY_FEATURES: readonly string[] = ["pluck"]

const NAME = /^[\w-][\w.-]*\.(sf2|sf3|nlp|wav)$/i
const READER_NAME = /^nota-omr-[\w.-]+\.gz$/
const isText = (t: unknown): t is LibraryText => !!t && typeof t === "object" && (["uk", "ru", "en"] as const).every((l) => typeof (t as LibraryText)[l] === "string")
const isNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n)

const isFile = (f: LibraryFile, name: RegExp) => name.test(f?.name) && isNumber(f.size) && f.size > 0 && /^[0-9a-f]{64}$/.test(f.sha256)

const isReader = (r: LibraryReader | undefined): r is LibraryReader =>
  r?.protocol === OMR_PROTOCOL && /^[\w.-]+$/.test(r.version) && typeof r.date === "string" && isFile(r.code, READER_NAME) && Array.isArray(r.files) && r.files.every((f) => isFile(f, READER_NAME))

const isSeat = (s: LibrarySeat) =>
  typeof s?.file === "string" && Array.isArray(s.best) && s.best.length === 2 && Array.isArray(s.pans) && s.pans.length > 0 && [s.program, s.gain, s.lo, s.hi, ...s.best, ...s.pans].every(isNumber)

function isItem(i: LibraryItem): boolean {
  if (typeof i?.id !== "string" || !/^[\w-]+$/.test(i.id) || typeof i.group !== "string" || !isText(i.title) || !isText(i.purpose) || typeof i.date !== "string") return false
  if (!Array.isArray(i.files) || !i.files.length || !Array.isArray(i.overlays) || (i.live !== undefined && !Array.isArray(i.live))) return false
  if (!i.files.every((f) => isFile(f, NAME))) return false
  const names = new Set(i.files.map((f) => f.name))
  return (
    i.overlays.every((o) => isNumber(o?.program) && names.has(o.file) && (o.bank === undefined || isNumber(o.bank))) &&
    (i.live ?? []).every(
      (l) =>
        isNumber(l?.program) && typeof l.inst === "string" && [l.gain, l.lo, l.hi].every(isNumber) &&
        (l.seats === undefined || (Array.isArray(l.seats) && l.seats.length > 0 && l.seats.every(isSeat))) &&
        [l.file, ...liveFiles(l)].every((f) => names.has(f)),
    )
  )
}

/** Набір — лише з тим, що ця програма вміє грати: живі ноти, яких рушій не розуміє, і їхні файли відпадають. */
function forFeatures(item: LibraryItem, able: (needs?: string[]) => boolean): LibraryItem {
  const live = (item.live ?? []).filter((l) => able(l.needs))
  if (live.length === (item.live ?? []).length) return item
  const used = new Set([...item.overlays.map((o) => o.file), ...live.flatMap(liveFiles)])
  const dropped = new Set((item.live ?? []).flatMap(liveFiles).filter((f) => !used.has(f)))
  const { live: _, ...rest } = item
  return { ...rest, files: item.files.filter((f) => !dropped.has(f.name)), ...(live.length ? { live } : {}) }
}

/**
 * Каталог з мережі: лише те, що справді можна завантажити й зіграти. Набір, який ця програма не розуміє (needs) чи
 * записаний з помилкою, пропускається — решта працює. null — це взагалі не каталог.
 */
export function parseLibrary(raw: unknown, features: readonly string[] = LIBRARY_FEATURES): Library | null {
  const l = raw as Library
  if (!l || typeof l !== "object" || l.format !== 1 || !Array.isArray(l.items) || !Array.isArray(l.groups)) return null
  const able = (needs?: string[]) => (needs ?? []).every((n) => features.includes(n))
  const items = l.items.filter((i) => isItem(i) && able(i.needs)).map((i) => forFeatures(i, able)).filter((i) => i.files.length)
  if (!items.length) return null
  return {
    format: 1,
    date: typeof l.date === "string" ? l.date : "",
    groups: l.groups.filter((g) => typeof g?.id === "string" && isText(g.title)),
    items,
    instruments: (Array.isArray(l.instruments) ? l.instruments : []).filter((i) => isNumber(i?.program) && isText(i.label) && typeof i.group === "string" && able(i.needs)),
    ...(isReader(l.reader) ? { reader: l.reader } : {}),
  }
}

/** Усі інструменти набору — номери lib/nota/instruments.ts. */
export const itemPrograms = (i: Pick<LibraryItem, "overlays" | "live">): number[] => [...new Set([...i.overlays.map((o) => o.program), ...(i.live ?? []).map((l) => l.program)])]

export const itemSize = (i: Pick<LibraryItem, "files">): number => i.files.reduce((n, f) => n + f.size, 0)

/** Що завантажити наборові: файл → байтів. */
export type Need = Record<string, number>
/** Скільки завантажити кільком наборам разом: спільний файл — один раз. */
export const downloadSize = (items: Iterable<{ need: Need }>): number => {
  const files: Need = {}
  for (const i of items) Object.assign(files, i.need)
  return Object.values(files).reduce((a, b) => a + b, 0)
}

// ── Сторінка ────────────────────────────────────────────────────────────────

/** Набір, як його знає сторінка. */
export type SoundItem = {
  id: string
  title: LibraryText
  /** Скільки завантажити, байтів; кількома наборами разом — downloadSize. */
  size: number
  need: Need
  installed: boolean
  base: boolean
  programs: number[]
}

/** Бібліотека для сторінки: що є, чого немає і як завантажити (desktop/src/renderer/sounds.ts). */
export type SoundLibrary = {
  /** Той самий масив, доки склад не змінився: хід завантаження його не чіпає. */
  items: readonly SoundItem[]
  /** Інструменти, які вже мають чим грати (і записами з попередніх версій програми теж). */
  playable: ReadonlySet<number>
  /** Що завантажується зараз: частка всього й кожного набору, 0…1; null — нічого. */
  progress: { all: number; items: Readonly<Record<string, number>> } | null
  /** Завантажити набори; текст — чому не вийшло, null — усе гаразд. */
  install: (ids: readonly string[]) => Promise<string | null>
  cancel: () => void
  /** Відкрити вікно «Доповнення». */
  open: () => void
}

let library: SoundLibrary | null = null
const listeners = new Set<() => void>()
const tell = () => {
  for (const cb of [...listeners]) cb()
}

/** Бібліотека змінилась (програма); на сайті її немає — null. */
export function setSoundLibrary(next: SoundLibrary | null) {
  library = next
  tell()
}

export const soundLibrary = (): SoundLibrary | null => library

/** Змінилась бібліотека чи прохання (soundRequest) — для useSyncExternalStore. */
export function onSoundLibrary(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export const soundItems = (): readonly SoundItem[] | null => library?.items ?? null

/**
 * Чого бракує, щоб зіграти ці інструменти записами: набори, яких ще не завантажено. Основного набору немає — бракує й
 * його (без нього не грає нічого). Інструмент, запису якого в бібліотеці немає взагалі (рідкісний), грає основний набір.
 */
export function missingSounds(programs: Iterable<number>, from: Pick<SoundLibrary, "items" | "playable"> | null = library): SoundItem[] {
  if (!from) return []
  const out = new Set<SoundItem>()
  for (const p of programs) {
    if (from.playable.has(p)) continue
    const item = from.items.find((i) => i.programs.includes(p))
    if (item && !item.installed) out.add(item)
  }
  const base = from.items.find((i) => i.base && !i.installed)
  return base ? [...[...out].filter((i) => i !== base), base] : [...out]
}

/** Чи завантажено запис інструмента. null — бібліотеки тут немає (сайт) чи в ній такого інструмента немає. */
export function soundInstalled(program: number, from: Pick<SoundLibrary, "items" | "playable"> | null = library): boolean | null {
  if (!from) return null
  if (from.playable.has(program)) return true
  return from.items.find((i) => i.programs.includes(program))?.installed ?? null
}

// ── Прохання завантажити ────────────────────────────────────────────────────

/**
 * Людина хоче щось почути, а записів ще немає: які набори потрібні й що зіграти, щойно вони з'являться. quiet — вона
 * не просила грати, а набирає ноти: про це лише невелика підказка внизу, щоб не закривати кнопок редактора.
 */
export type SoundRequest = { items: readonly string[]; go: () => void; quiet?: boolean }

let request: SoundRequest | null = null
/** Набори, замість яких людина згодилась чути запасні звуки основного (доки програму не закрито). */
const spared = new Set<string>()
/** Про що вже питали, коли набирали ноти: удруге — лише як натиснуть «Грати». */
const asked = new Set<string>()

export const soundRequest = (): SoundRequest | null => request

export function dropSoundRequest() {
  if (!request) return
  request = null
  tell()
}

/**
 * Перш ніж грати: чи є записи цих інструментів. true — бракує, і людину вже спитано (components/nota/missing-sounds.tsx);
 * грати зараз не треба: go покличуть, коли завантажиться. Схожим синтезаторним звуком мовчки не підміняємо ніколи
 * (власник 26.12: «никаких исскуственных ситнтезирований»). quiet — нота при введенні: про те саме питаємо лише раз.
 */
export function askSounds(programs: Iterable<number>, go: () => void, quiet = false): boolean {
  const items = missingSounds(programs)
    .filter((i) => i.base || !spared.has(i.id))
    .map((i) => i.id)
  if (!items.length) {
    if (!quiet) dropSoundRequest()
    return false
  }
  if (quiet && (request || items.every((id) => asked.has(id)))) return true
  for (const id of items) asked.add(id)
  request = { items, go, quiet }
  tell()
  return true
}

/** «Грати запасними звуками»: інструменти, яких бракує, зіграє основний набір. */
export function spareSounds() {
  const r = request
  if (!r) return
  for (const id of r.items) spared.add(id)
  dropSoundRequest()
  r.go()
}

/** Інструменти відкритих нот — щоб вікно «Доповнення» показало, що саме потрібне їм. */
let needed: readonly number[] = []
export function setNeededSounds(programs: readonly number[]) {
  needed = programs
}
export const neededSounds = (): readonly number[] => needed
