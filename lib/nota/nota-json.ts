/**
 * Файл .nota: читання з перевіркою й запис у читабельному вигляді (кожен
 * такт — окремий рядок, щоб файл можна було переглянути й порівняти).
 */

import { programByName } from "./auto-instruments"
import { NOTA_VERSION, type NotaDoc, type NotaEvent, type NotaMeasure } from "./types"
import { parseDur, parsePitch } from "./music"

export class NotaFormatError extends Error {}

function fail(msg: string): never {
  throw new NotaFormatError(msg)
}

function checkEvent(e: unknown, where: string): NotaEvent {
  if (!e || typeof e !== "object") fail(`${where}: подія має бути об'єктом`)
  const ev = e as Record<string, unknown>
  if (Array.isArray(ev.e) && Array.isArray(ev.tup)) {
    ;(ev.e as unknown[]).forEach((x, i) => checkEvent(x, `${where}, тріоль ${i + 1}`))
    return ev as unknown as NotaEvent
  }
  if (typeof ev.d !== "string" || !parseDur(ev.d)) fail(`${where}: незрозуміла тривалість ${JSON.stringify(ev.d)}`)
  if (ev.r === true) return ev as unknown as NotaEvent
  if (!Array.isArray(ev.n) || !ev.n.length) fail(`${where}: нота без висоти`)
  for (const p of ev.n as unknown[]) if (typeof p !== "string" || !parsePitch(p)) fail(`${where}: незрозуміла висота ${JSON.stringify(p)}`)
  return ev as unknown as NotaEvent
}

/** Прочитати .nota; помилка — з поясненням, де саме. */
export function parseNota(text: string): NotaDoc {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    fail(`Це не файл .nota (JSON): ${(err as Error).message}`)
  }
  const doc = raw as NotaDoc
  if (!doc || typeof doc !== "object" || doc.nota === undefined) fail("Це не файл .nota: немає поля «nota»")
  if (doc.nota > NOTA_VERSION) fail(`Файл новішої версії формату (${doc.nota}); оновіть сторінку`)
  if (!Array.isArray(doc.parts) || !doc.parts.length) fail("У файлі немає партій")
  if (!Array.isArray(doc.measures) || !doc.measures.length) fail("У файлі немає тактів")
  doc.meta = doc.meta && typeof doc.meta === "object" ? doc.meta : { title: "" }
  doc.meta.title ||= "Без назви"
  const staves = doc.parts.reduce((n, p) => n + (Array.isArray(p.staves) ? p.staves.length : 0), 0)
  if (!staves) fail("У партій немає нотоносців")
  doc.measures.forEach((m: NotaMeasure, mi) => {
    if (!Array.isArray(m.s)) m.s = []
    while (m.s.length < staves) m.s.push({ v: [[{ d: "m", r: true }]] })
    m.s = m.s.slice(0, staves)
    m.s.forEach((sm, s) => {
      if (!sm || !Array.isArray(sm.v) || !sm.v.length) m.s[s] = sm = { ...(sm ?? {}), v: [[{ d: "m", r: true }]] }
      sm.v.forEach((v, vi) => {
        if (!Array.isArray(v)) fail(`Такт ${mi + 1}, нотоносець ${s + 1}: голос ${vi + 1} має бути списком`)
        v.forEach((e, i) => checkEvent(e, `Такт ${mi + 1}, нотоносець ${s + 1}, голос ${vi + 1}, подія ${i + 1}`))
      })
    })
  })
  // Імпорт до 30.09 лишав партії «Guitar», «Piano»… голосом «у-у» (програма-заглушка Voice Oohs у файлі,
  // lib/nota/musicxml-import.ts): інструмент — за назвою партії, якщо людина його не вибирала.
  for (const p of doc.parts) {
    if (p.kit || p.auto === false || (p.program !== 52 && p.program !== 53 && p.program !== 54)) continue
    const named = programByName(`${p.name ?? ""} ${p.abbr ?? ""}`, false)
    if (named !== null && named !== 53) {
      p.program = named
      p.auto = true
    }
  }
  doc.nota = NOTA_VERSION
  return doc
}

/** Записати .nota: заголовок і партії — як є, такти — по одному в рядку. */
export function stringifyNota(doc: NotaDoc): string {
  const head = JSON.stringify({ nota: doc.nota, meta: doc.meta, parts: doc.parts }, null, 2)
  const measures = doc.measures.map((m) => `    ${JSON.stringify(m)}`).join(",\n")
  return `${head.slice(0, -2)},\n  "measures": [\n${measures}\n  ]\n}\n`
}
