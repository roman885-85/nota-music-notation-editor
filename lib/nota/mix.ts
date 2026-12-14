/**
 * Зведення складу: як звучить ансамбль разом, а не кожен інструмент сам по собі.
 *
 * Поп-оркестр — ударна установка гурту поруч із оркестром (6 оркестрових партій і більше): аранжування пісень для
 * оркестру з ритм-секцією, біг-бенд. У записах таких аранжувань гурт тримає пісню: заміри 14.12.2026 за дорожками
 * Demucs (scratchpad, analyze.py) — демо оркестру Studio Orchestrations «Dancing Queen»: ударні на 9 дБ тихіші за
 * решту разом, бас — на 7; оригінал ABBA — на 3 і 6. У нас ударні були на 20 дБ тихші за решту, бас — на 18,5:
 * 26 оркестрових партій, кожна на звичайній гучності, накривали установку й бас-гітару (і хет у нотах не
 * розпізнавався). Тепер установка — на KIT_LIFT_DB гучніша, бас-гітара — на BASS_LIFT_DB, оркестр — на
 * ORCHESTRA_CUT_DB тихший, тож різниця між ними — як у записах.
 *
 * Зал: такий склад звучить студійно — відлуння BAND_HALL замість церковного HALL_AMOUNT (хор і орган). У записах
 * поп-оркестру відбитого звуку менше: з 0,42 вісімка «Waterloo» в shuffle розпливалась.
 *
 * Розсадка: в оркестрі (6 оркестрових партій і більше) інструмент, якому панораму не задано (NotaPart.pan), звучить
 * зі свого місця на сцені — перші скрипки ліворуч, віолончелі й контрабаси праворуч, валторни ліворуч, мідь
 * праворуч (американська розсадка, з залу). Усі партії з центру звучали вузько: у записі оркестру різницевий
 * (бічний) сигнал на 7 дБ сильніший, ніж у нас.
 *
 * Присутність: такий склад у записах яскравіший за наші записи інструментів — у демо оркестру на 1–4 кГц на 3–4 дБ
 * більше (октави 2 і 4 кГц: −13,3 і −19,9 дБ від усього; у нас −16,8 і −24,0). Звук усього твору — через «дзвін»
 * EQ на 3 кГц (lib/songbook-synth.ts setPresence). З BAND_PRESENCE_DB (+4) октави 1 і 2 кГц — −7,6 і −13,7 дБ (запис
 * оркестру −7,3 і −13,3), яскравість оркестру (2–8 кГц до 200–800 Гц) — −8,5 дБ (три записи: від −9,2 до −4,3; без
 * присутності −11,8), центроїд — 1647 Гц (записи 1425–2509). З +5 дБ — ще ближче до запису оркестру, але на слух
 * це ще не перевірено, тож узято з запасом.
 *
 * Гучність партії, яку виставила людина (NotaPart.volume), множиться на це — зведення лише вихідне.
 */
import { HAND_KIT, LEGACY_ORCHESTRA_KIT, ORCHESTRA_KIT } from "./drums"
import { baseProgram } from "./instruments"
import type { NotaDoc, NotaPart } from "./types"

/** Ударна установка гурту гучніша, дБ (межа гучності каналу — +4 дБ: CC 7 = 127 при звичайних 100). */
export const KIT_LIFT_DB = 4
/** Бас-гітара гучніша, дБ (з +4 бас був на 2 дБ гучніший, ніж у записах). */
export const BASS_LIFT_DB = 2
/** Оркестр поруч із гуртом — тихший, дБ. */
export const ORCHESTRA_CUT_DB = 6
/** Зал для поп-оркестру (0 — сухо, 1 — «в соборі»). */
export const BAND_HALL = 0.2
/** Присутність поп-оркестру, дБ на 3 кГц (див. угорі). */
export const BAND_PRESENCE_DB = 4
/** Скільки оркестрових партій — уже оркестр (а не гурт із парою духових). */
const ORCHESTRA_MIN = 6

/** Ударна установка гурту: не оркестрові ударні, не ручна перкусія. */
export function bandKit(p: NotaPart): boolean {
  return !!p.kit && p.program !== ORCHESTRA_KIT && p.program !== LEGACY_ORCHESTRA_KIT && p.program !== HAND_KIT
}

/** Бас-гітара (32 — контрабас щипком у джазі — теж ритм-секція). */
function bandBass(p: NotaPart): boolean {
  const b = baseProgram(p.program ?? 0)
  return !p.kit && b >= 32 && b <= 39
}

/** Оркестрова партія: не ударні, не ритм-секція (гітари, клавішні гурту), не голос. */
function orchestral(p: NotaPart): boolean {
  if (p.kit) return false
  const b = baseProgram(p.program ?? 0)
  return (b >= 40 && b <= 51) || (b >= 56 && b <= 79)
}

/** Смичкова група за назвою партії (у групи струнних програма одна — 48). */
function stringSeat(name: string): number | undefined {
  const n = name.toLowerCase()
  if (/viola|vla\b|альт/.test(n)) return 0.15
  if (/cello|\bvc\b|vlc|віолонч|виолонч/.test(n)) return 0.35
  if (/bass|\bcb\b|контрабас/.test(n)) return 0.5
  if (/(violin|vln|скрипк)\S*\s*(ii|2)\b/.test(n)) return -0.25
  if (/violin|vln|скрипк/.test(n)) return -0.5
  return undefined
}

/** Місце інструмента на сцені з залу: −1 — ліворуч, 1 — праворуч; undefined — у центрі (як без розсадки). */
function seat(p: NotaPart): number | undefined {
  if (p.kit) return p.program === ORCHESTRA_KIT || p.program === LEGACY_ORCHESTRA_KIT ? 0.25 : undefined
  const b = baseProgram(p.program ?? 0)
  const name = p.name ?? ""
  if (b >= 40 && b <= 43) return stringSeat(name) ?? [-0.5, 0.15, 0.35, 0.5][b - 40]
  if (b === 44 || b === 45 || b === 48 || b === 49) return stringSeat(name)
  if (b === 46) return -0.55
  if (b === 56 || b === 59) return 0.2
  if (b === 57) return /bass|бас/i.test(name) ? 0.45 : 0.35
  if (b === 58) return 0.45
  if (b === 60) return -0.35
  if (b === 68) return 0.1
  if (b === 69) return 0.15
  if (b === 70) return 0.2
  if (b === 71) return /bass|бас/i.test(name) ? -0.15 : -0.1
  if (b === 72) return -0.2
  if (b === 73) return -0.15
  // Гурт поруч з оркестром: гітара й фортепіано — обабіч, бас і ударні — у центрі.
  if (b >= 24 && b <= 31) return 0.3
  if (b >= 0 && b <= 7) return -0.25
  return undefined
}

export type Mix = {
  /** Множник гучності (амплітуди) кожної партії, за порядком doc.parts. */
  gains: number[]
  /** Панорама розсадки (−1…1) для партій без своєї; undefined — як без розсадки. */
  pans: (number | undefined)[]
  /** Скільки залу (0…1). */
  hall: number
  /** Присутність, дБ на 3 кГц (0 — як записано). */
  presence: number
  /** Склад — поп-оркестр (гурт з оркестром). */
  band: boolean
}

const db = (x: number) => 10 ** (x / 20)

/** Зведення складу твору (див. угорі). hall — звичайна кількість залу (HALL_AMOUNT). */
export function ensembleMix(doc: NotaDoc, hall: number): Mix {
  const gains = doc.parts.map(() => 1)
  const orchestra = doc.parts.filter(orchestral).length >= ORCHESTRA_MIN
  const pans = doc.parts.map((p) => (orchestra && p.pan === undefined ? seat(p) : undefined))
  const kit = doc.parts.some(bandKit)
  if (!kit || !orchestra) return { gains, pans, hall, presence: 0, band: false }
  doc.parts.forEach((p, i) => {
    if (bandKit(p)) gains[i] = db(KIT_LIFT_DB)
    else if (bandBass(p)) gains[i] = db(BASS_LIFT_DB)
    else if (orchestral(p) || p.kit) gains[i] = db(-ORCHESTRA_CUT_DB)
  })
  return { gains, pans, hall: Math.min(hall, BAND_HALL), presence: BAND_PRESENCE_DB, band: true }
}
