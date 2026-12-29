/**
 * Бібліотека інструментів на диску: що завантажено, чого бракує, що замінили новіші записи. Без Electron і без мережі —
 * щоб перевірити окремо (desktop/scripts/library-logic.mts); завантажує й записує addons.ts.
 *
 * Каталог (lib/nota/sound-library.ts) каже, що є; стан — що лежить у <userData>/addons/sounds. Записи, завантажені
 * попередніми версіями програми (до 1.0.36 — набори сайту: «Гітари й баси», «Дзвони й інше»…), не пропадають: файл, що
 * ввійшов у бібліотеку таким самим, стає встановленим набором без завантаження, а решта грає далі, доки людина не
 * завантажить новіший запис того самого інструмента.
 */
import { downloadSize, itemPrograms, itemSize, liveFiles, type Library, type LibraryItem, type LibraryLive, type LibraryOverlay, type LibraryText, type Need, type SoundItem } from "@/lib/nota/sound-library"

/** Завантажений набір бібліотеки: усе, щоб грати ним і показати його, навіть коли в каталозі його вже немає. */
export type InstalledItem = {
  files: Record<string, string>
  overlays: LibraryOverlay[]
  live?: LibraryLive[]
  title: LibraryText
  group: string
  date: string
  credit?: string
  base?: true
  previous?: true
}

/** Набір, завантажений програмою до 1.0.36 (сайт, /api/nota/sounds). */
export type OldPack = { files: Record<string, string>; overlays: { program: number; file: string }[] }

export type SoundState = {
  library: Record<string, InstalledItem>
  sounds: Record<string, OldPack>
  /** Завантажені й перевірені файли наборів, які ще не готові (обірвався зв'язок): наступна спроба качає лише решту. */
  loose?: Record<string, string>
}

/** Чи лежить файл на диску. */
type Has = (name: string) => boolean

/** Файли, яких бракує набору: не завантажені або не ті. */
export function lacking(item: Pick<LibraryItem, "files">, state: SoundState, has: Has): LibraryItem["files"] {
  const sums = knownSums(state)
  return item.files.filter((f) => sums.get(f.name) !== f.sha256 || !has(f.name))
}

const packFiles = (state: SoundState): [string, string][] => [...Object.values(state.sounds), ...Object.values(state.library)].flatMap((p) => Object.entries(p.files))

/** Контрольні суми файлів, які ми самі завантажили й перевірили. */
function knownSums(state: SoundState): Map<string, string> {
  return new Map([...Object.entries(state.loose ?? {}), ...packFiles(state)])
}

export const installedItem = (item: LibraryItem): InstalledItem => ({
  files: Object.fromEntries(item.files.map((f) => [f.name, f.sha256])),
  overlays: item.overlays,
  ...(item.live ? { live: item.live } : {}),
  title: item.title,
  group: item.group,
  date: item.date,
  ...(item.credit ? { credit: item.credit } : {}),
  ...(item.base ? { base: true as const } : {}),
  ...(item.previous ? { previous: true as const } : {}),
})

/**
 * Набори, усі файли яких уже лежать на диску (завантажила попередня версія програми чи інший набір), — встановлені.
 * Опис встановленого (межі, гучність, назва) — завжди з каталогу: він міг змінитись і без нових файлів.
 */
export function adopt(library: Library, state: SoundState, has: Has): boolean {
  let changed = false
  for (const item of library.items) {
    if (lacking(item, state, has).length) continue
    const next = installedItem(item)
    if (JSON.stringify(state.library[item.id]) === JSON.stringify(next)) continue
    state.library[item.id] = next
    changed = true
  }
  return changed
}

/** Інструменти, які грають набори бібліотеки. */
function covered(state: SoundState): Set<number> {
  return new Set(Object.values(state.library).flatMap(itemPrograms))
}

/**
 * Старі файли, які вже нічим не потрібні: усі їхні інструменти грає бібліотека. Прибирає їх зі стану й повертає назви тих,
 * що можна стерти з диска.
 */
export function dropOld(state: SoundState): string[] {
  const ours = covered(state)
  const gone = new Set<string>()
  for (const [id, pack] of Object.entries(state.sounds)) {
    for (const name of Object.keys(pack.files)) {
      const programs = pack.overlays.filter((o) => o.file === name).map((o) => o.program)
      if (!programs.every((p) => ours.has(p))) continue
      gone.add(name)
      delete pack.files[name]
      pack.overlays = pack.overlays.filter((o) => o.file !== name)
    }
    if (!Object.keys(pack.files).length) delete state.sounds[id]
  }
  return unused([...gone], state)
}

/** Які з цих файлів не потрібні жодному набору — ні завантаженому, ні тому, що саме завантажується. */
export function unused(names: string[], state: SoundState): string[] {
  const used = new Set([...packFiles(state).map(([name]) => name), ...Object.keys(state.loose ?? {})])
  return names.filter((n) => !used.has(n))
}

/** Чим грає сторінка: банки записів (бібліотека, а де її немає — старі набори) і живі ноти. */
export function playing(state: SoundState, has: Has): { overlays: { program: number; url: string; bank?: number }[]; live: LibraryLive[] } {
  const url = (file: string) => `/soundfonts/${file}`
  const overlays = Object.values(state.library).flatMap((i) => i.overlays.filter((o) => has(o.file)).map((o) => ({ program: o.program, url: url(o.file), ...(o.bank ? { bank: o.bank } : {}) })))
  const ours = new Set(overlays.map((o) => o.program))
  for (const pack of Object.values(state.sounds)) {
    for (const o of pack.overlays) {
      if (ours.has(o.program) || !has(o.file)) continue
      ours.add(o.program)
      overlays.push({ program: o.program, url: url(o.file) })
    }
  }
  return { overlays, live: Object.values(state.library).flatMap((i) => (i.live ?? []).filter((l) => liveFiles(l).every(has))) }
}

/** Набір бібліотеки для вікна «Доповнення». */
export type ItemView = {
  item: LibraryItem
  /** Що завантажити: лише те, чого бракує. */
  need: Need
  installed: boolean
  /** Встановлене, а в каталозі новіше; або на комп'ютері — старіший запис цього інструмента з попередньої версії програми. */
  update: boolean
  /** Є лише в нас: у каталозі такого набору вже немає. */
  gone?: true
}

export function views(library: Library, state: SoundState, has: Has): ItemView[] {
  const old = new Set(Object.values(state.sounds).flatMap((p) => p.overlays.map((o) => o.program)))
  const out: ItemView[] = library.items.map((item) => {
    const need = lacking(item, state, has)
    const mine = state.library[item.id]
    return {
      item,
      need: Object.fromEntries(need.map((f) => [f.name, f.size])),
      installed: !!mine,
      update: mine ? need.length > 0 : !item.previous && itemPrograms(item).some((p) => old.has(p)),
    }
  })
  for (const [id, mine] of Object.entries(state.library)) {
    if (library.items.some((i) => i.id === id)) continue
    const files = Object.entries(mine.files).map(([name, sha256]) => ({ name, sha256, size: 0 }))
    out.push({ item: { ...mine, id, purpose: { uk: "", ru: "", en: "" }, files }, need: {}, installed: true, update: false, gone: true })
  }
  return out
}

/** Те саме для сторінки: що є і що завантажити, щоб зіграти ноти (lib/nota/sound-library.ts missingSounds). */
export function pageItems(library: Library, state: SoundState, has: Has): SoundItem[] {
  return views(library, state, has).map((v) => ({
    id: v.item.id,
    title: v.item.title,
    size: v.installed ? itemSize(v.item) : downloadSize([v]),
    need: v.need,
    installed: v.installed,
    base: !!v.item.base,
    programs: itemPrograms(v.item),
  }))
}
