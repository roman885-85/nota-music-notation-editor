/**
 * Ударна установка в Nota. Партія з `kit: true` пишеться на нотоносці з ударним
 * ключем, і місце ноти на нотоносці означає інструмент — як у MuseScore і в
 * звичному записі для барабанщиків: великий барабан унизу (F4), малий посередині
 * (C5), тарілки й хет — угорі хрестиками. Звучить на 10-му каналі MIDI (9 з нуля),
 * де кожна клавіша — свій ударний (General MIDI).
 *
 * Висоти в нотах лишаються звичайними ("C5", "G5") — так працює увесь редактор
 * (набір, стрілки, копіювання). Якщо в ударних із MIDI трапився інструмент, якого
 * немає в таблиці, його клавіша зберігається в ноті окремо (NoteEvent.dk), а нота
 * стоїть на місці найближчого за родом інструмента.
 */
import { diatonicOf, parsePitch, type Pitch } from "./music"

export type DrumHead = "normal" | "x" | "circle-x" | "triangle"

export type DrumGroup = "drums" | "cymbals" | "more"

export type Drum = {
  /** Клавіша General MIDI на 10-му каналі. */
  key: number
  /** Місце на нотоносці (як висота в скрипковому ключі). */
  pos: string
  name: string
  head: DrumHead
  /** Де стоїть у переліку редактора: барабани, тарілки й хет, інше. */
  group: DrumGroup
}

/**
 * Ударні, що стоять на нотоносці. Перший у переліку з таким місцем — той, що звучить, коли нота просто стоїть там
 * (великий барабан на F4, малий на C5…); решта з того самого місця — прийоми гри й сусідні інструменти, їхня
 * клавіша зберігається в ноті (dk): удар по ободу й по краю малого, дзвін і край райда, сплеш, чайна.
 */
export const DRUMS: Drum[] = [
  { key: 36, pos: "F4", name: "Великий барабан", head: "normal", group: "drums" },
  { key: 38, pos: "C5", name: "Малий барабан", head: "normal", group: "drums" },
  { key: 42, pos: "G5", name: "Хет закритий", head: "x", group: "cymbals" },
  { key: 46, pos: "B5", name: "Хет відкритий", head: "circle-x", group: "cymbals" },
  { key: 44, pos: "D4", name: "Хет педаллю", head: "x", group: "cymbals" },
  { key: 49, pos: "A5", name: "Тарілка (креш)", head: "x", group: "cymbals" },
  { key: 51, pos: "F5", name: "Тарілка (райд)", head: "x", group: "cymbals" },
  { key: 50, pos: "E5", name: "Том високий", head: "normal", group: "drums" },
  { key: 47, pos: "D5", name: "Том середній", head: "normal", group: "drums" },
  { key: 45, pos: "B4", name: "Том низький", head: "normal", group: "drums" },
  { key: 43, pos: "A4", name: "Том підлоговий", head: "normal", group: "drums" },
  { key: 41, pos: "G4", name: "Том підлоговий низький", head: "normal", group: "drums" },
  { key: 35, pos: "E4", name: "Великий барабан 2", head: "normal", group: "drums" },
  { key: 37, pos: "C5", name: "Удар по ободу", head: "x", group: "drums" },
  { key: 40, pos: "C5", name: "Малий по краю (римшот)", head: "circle-x", group: "drums" },
  { key: 39, pos: "D5", name: "Оплески", head: "x", group: "more" },
  { key: 54, pos: "C6", name: "Бубон", head: "x", group: "more" },
  { key: 81, pos: "D6", name: "Трикутник", head: "triangle", group: "more" },
  { key: 56, pos: "E6", name: "Коровий дзвоник", head: "triangle", group: "more" },
  { key: 53, pos: "G5", name: "Райд (дзвін)", head: "circle-x", group: "cymbals" },
  { key: 59, pos: "F5", name: "Райд (край)", head: "circle-x", group: "cymbals" },
  { key: 57, pos: "B5", name: "Тарілка (креш 2)", head: "x", group: "cymbals" },
  { key: 55, pos: "A5", name: "Тарілка (сплеш)", head: "circle-x", group: "cymbals" },
  { key: 52, pos: "C6", name: "Тарілка (чайна)", head: "circle-x", group: "cymbals" },
  { key: 82, pos: "C4", name: "Шейкер", head: "x", group: "more" },
  { key: 31, pos: "B3", name: "Палички (відлік)", head: "x", group: "more" },
  // Прийоми гри, яким General MIDI клавіші не дав, — на вільних клавішах 88–93 записаних установок
  // (tools/soundfont/drum_kit.mjs). У наборі без таких записів звучить найближче (TECHNIQUE_FALLBACK).
  { key: 91, pos: "G5", name: "Хет напіввідкритий", head: "circle-x", group: "cymbals" },
  { key: 88, pos: "A5", name: "Креш, заглушений рукою", head: "x", group: "cymbals" },
  { key: 89, pos: "B5", name: "Креш 2, заглушений рукою", head: "x", group: "cymbals" },
  { key: 90, pos: "F5", name: "Райд, заглушений рукою", head: "x", group: "cymbals" },
  { key: 92, pos: "D5", name: "Том по краю", head: "x", group: "drums" },
  { key: 93, pos: "A4", name: "Том підлоговий по краю", head: "x", group: "drums" },
]

/** Програма набору «Ручна перкусія» (у General MIDI такого немає; вільний номер). */
export const HAND_KIT = 60
/**
 * Попередній звук установки — набір «Standard» загального банку під вільною програмою 64 (власник 29.09: «при
 * додаванні нових і перероблених інструментів старі не видаляй зі списку»). Записів прийомів (88–93) не має.
 */
export const LEGACY_KIT = 64
/** Оркестрові ударні (General MIDI — 48) і їхній попередній звук із загального банку (вільна програма 65). */
export const ORCHESTRA_KIT = 48
export const LEGACY_ORCHESTRA_KIT = 65

/** Перелік редактора: групи в порядку показу. */
export const DRUM_GROUPS: { id: DrumGroup; title: string }[] = [
  { id: "drums", title: "Барабани" },
  { id: "cymbals", title: "Тарілки й хет" },
  { id: "more", title: "Інше" },
]

/**
 * Набори ударних (програма на 10-му каналі). Стиль гри — окрема записана установка (власник 03.10: «враховувати
 * різні стилі гри й різні методи»): звичайна, велика, рок, джазова паличками й м'якими паличками-пучками, ручна
 * перкусія. Оркестрові — поки із загального банку (записів немає). Звідки записи — tools/soundfont/drum_kit.mjs.
 */
export const DRUM_KITS: { program: number; label: string }[] = [
  { program: 0, label: "Ударна установка" },
  { program: 8, label: "Установка велика (кімната)" },
  { program: 16, label: "Рок-установка" },
  { program: 32, label: "Джазова установка" },
  { program: 40, label: "Джазова, м'які палички" },
  { program: HAND_KIT, label: "Ручна перкусія (кахон, конги)" },
  { program: ORCHESTRA_KIT, label: "Оркестрові ударні" },
  { program: LEGACY_KIT, label: "Ударна установка — загальний банк (попередня)" },
  { program: LEGACY_ORCHESTRA_KIT, label: "Оркестрові ударні — загальний банк (попередні)" },
]

/** Набори, що звучать записами справжніх установок (NOTA_OVERLAYS, ключ kitOverlayProgram). */
export const RECORDED_KITS = [0, 8, 16, 32, 40, HAND_KIT, ORCHESTRA_KIT]

/** Чим звучить прийом (клавіші 88–100) у наборі без такого запису — найближчий ударний General MIDI. */
const TECHNIQUE_FALLBACK: Record<number, number> = { 88: 49, 89: 57, 90: 51, 91: 46, 92: 47, 93: 43, 94: 84, 95: 77, 96: 36, 97: 38, 98: 51, 99: 54, 100: 81 }
/** Які клавіші прийомів (понад 87) записано в наборі: установки — 88–93 (ручна перкусія ще 94, 95), оркестрові — 88, 94 і дріб 96–100. */
const DRUM_SET_KEYS = [88, 89, 90, 91, 92, 93]
const KIT_TECHNIQUE_KEYS: Record<number, number[]> = {
  0: DRUM_SET_KEYS,
  8: DRUM_SET_KEYS,
  16: DRUM_SET_KEYS,
  32: DRUM_SET_KEYS,
  40: DRUM_SET_KEYS,
  [HAND_KIT]: [...DRUM_SET_KEYS, 94, 95],
  [ORCHESTRA_KIT]: [88, 94, 96, 97, 98, 99, 100],
}

/** Клавіша, яку слати синтезатору: записаний у наборі прийом — як є, решта прийомів — найближчим ударним. */
export function kitKey(key: number, kitProgram: number): number {
  return key > 87 && !KIT_TECHNIQUE_KEYS[kitProgram]?.includes(key) ? (TECHNIQUE_FALLBACK[key] ?? key) : key
}

/**
 * Дріб: тремоло від трьох рисок на ноті ударного — у наборі із записаним дробом звучить ним (одна нота, доки
 * триває), а не частими повторами удару. Оркестрові: великий і малий барабани, підвісна тарілка, бубон, трикутник.
 */
const ROLL_KEYS: Record<number, Record<number, number>> = {
  [ORCHESTRA_KIT]: { 35: 96, 36: 96, 38: 97, 40: 97, 51: 98, 59: 98, 54: 99, 81: 100 },
}
export function rollKey(key: number, kitProgram: number): number | undefined {
  return ROLL_KEYS[kitProgram]?.[key]
}

/**
 * Ручна перкусія стоїть на місцях установки (великий барабан — бас кахона, малий — ляпас, хет — шейкер…): той
 * самий рисунок ударних звучить кахоном і конгами. Тут — як ці клавіші звуться в цьому наборі.
 */
const HAND_DRUMS: [number, string][] = [
  [36, "Кахон (бас)"],
  [38, "Кахон (ляпас правою)"],
  [40, "Кахон (ляпас лівою)"],
  [41, "Конга велика (ліва)"],
  [43, "Конга велика (права)"],
  [45, "Конга мала (ліва)"],
  [47, "Конга мала (права)"],
  [35, "Притуп ногою"],
  [39, "Оплески"],
  [37, "Клацання пальцями"],
  [42, "Шейкер"],
  [44, "Бубон (струс)"],
  [46, "Бубон (удар)"],
  [49, "Тарілка"],
  [53, "Тарілка (дзвін)"],
  [56, "Коровий дзвоник"],
  [31, "Палички (відлік)"],
]
/** Оркестрові ударні: інструменти оркестру на тих самих клавішах (литаври — окремим інструментом у переліку). */
const ORCHESTRA_DRUMS: [number, string, DrumGroup][] = [
  [36, "Великий барабан (концертний)", "drums"],
  [38, "Малий барабан (зі струнами)", "drums"],
  [40, "Малий барабан (без струн)", "drums"],
  [37, "Удар паличкою по ободу", "drums"],
  [49, "Тарілки (удар парою)", "cymbals"],
  [88, "Тарілки, заглушені", "cymbals"],
  [51, "Тарілка підвісна (паличкою)", "cymbals"],
  [59, "Тарілка підвісна (м'якою паличкою)", "cymbals"],
  [53, "Тарілка (купол)", "cymbals"],
  [52, "Гонг", "cymbals"],
  [54, "Бубон", "more"],
  [81, "Трикутник", "more"],
  [39, "Оплески", "more"],
  [56, "Коровий дзвоник", "more"],
]
const KIT_DRUMS: Record<number, [number, string, DrumGroup][]> = {
  [HAND_KIT]: HAND_DRUMS.map(([key, name], i) => [key, name, i < 10 ? "drums" : "more"]),
  [ORCHESTRA_KIT]: ORCHESTRA_DRUMS,
  [LEGACY_ORCHESTRA_KIT]: ORCHESTRA_DRUMS.filter(([key]) => key < 88),
}

/** Перелік ударних для набору: в установці — усі з таблиці; ручна перкусія й оркестрові — свої інструменти зі своїми назвами. */
export function drumsOfKit(kitProgram: number): Drum[] {
  const own = KIT_DRUMS[kitProgram]
  if (!own) return DRUMS
  return own.map(([key, name, group]) => ({ ...byKey.get(key)!, name, group }))
}

/** Назва ударного в наборі (ручна перкусія зве клавіші по-своєму). */
export function drumName(d: Drum, kitProgram: number): string {
  return KIT_DRUMS[kitProgram]?.find(([key]) => key === d.key)?.[1] ?? d.name
}

const byPos = new Map<string, Drum>()
for (const d of DRUMS) if (!byPos.has(d.pos)) byPos.set(d.pos, d)
const byKey = new Map(DRUMS.map((d) => [d.key, d]))

const posName = (p: Pitch) => `${"CDEFGAB"[p.step]}${p.octave}`

/** Який ударний звучить: явна клавіша (dk) або за місцем на нотоносці. */
export function drumKey(pitch: string, dk?: number | null): number {
  if (dk != null && dk >= 27 && dk <= 100) return dk
  const p = parsePitch(pitch)
  if (!p) return 38
  return byPos.get(posName(p))?.key ?? nearest(p).key
}

/** Ударний за місцем на нотоносці (для підпису й голівки ноти). */
export function drumAt(pitch: string, dk?: number | null): Drum {
  if (dk != null && byKey.has(dk)) return byKey.get(dk)!
  const p = parsePitch(pitch)
  if (!p) return DRUMS[1]
  return byPos.get(posName(p)) ?? nearest(p)
}

/** Де писати ударний із клавішею key: місце в таблиці чи найближче за родом. */
export function drumPos(key: number): { pos: string; dk?: number } {
  const d = byKey.get(key)
  if (d) return byPos.get(d.pos)?.key === key ? { pos: d.pos } : { pos: d.pos, dk: key }
  // Невідомі з таблиці: тарілки й дзвоники — угору, барабани — на малий.
  const high = [52, 55, 57, 59, 51, 49].includes(key) || (key >= 69 && key <= 81)
  return { pos: high ? "A5" : key <= 36 ? "F4" : "C5", dk: key }
}

function nearest(p: Pitch): Drum {
  const idx = diatonicOf
  const at = idx(p)
  let best = DRUMS[1]
  let dist = Infinity
  for (const d of byPos.values()) {
    const q = parsePitch(d.pos)
    if (!q) continue
    const dd = Math.abs(idx(q) - at)
    if (dd < dist) {
      dist = dd
      best = d
    }
  }
  return best
}
