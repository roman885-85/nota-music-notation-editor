"use client"

/**
 * Відкрити й зберегти ноти в браузері: .nota (наш формат), MusicXML
 * (.musicxml, .xml, .mxl), MIDI; вивантаження — .nota, MusicXML, .mxl,
 * MIDI, звук (WAV, MP3) і друк/PDF (сторінки A4 з Verovio).
 */

import { chordPosition, type ChordDb, type ChordPosition } from "@/lib/nota/chords"
import { frettedKind } from "@/lib/nota/guitar"
import { importMusicXml, unzipMxl } from "@/lib/nota/musicxml-import"
import { toMusicXml, toMxl } from "@/lib/nota/musicxml-export"
import { toMidi } from "@/lib/nota/midi"
import { toMei } from "@/lib/nota/mei"
import { restoreTexts } from "@/lib/nota/text-proxy"
import { importMidi } from "@/lib/nota/midi-import"
import { importAbc } from "@/lib/nota/abc-import"
import { importMscx, importMscz } from "@/lib/nota/musescore-import"
import { importMei, verovioInputFormat } from "@/lib/nota/mei-import"
import { importNwc } from "@/lib/nota/nwc-import"
import { parseNota, stringifyNota } from "@/lib/nota/nota-json"
import type { AudioFormat } from "@/lib/nota/audio-export"
import type { NotaDoc } from "@/lib/nota/types"
import { renderMei, toMeiVia } from "./verovio"
import { hasLineBreaks, readViewPrefs } from "./view-prefs"
import { SCAN_ACCEPT, SCAN_RE, recognizeScan } from "./recognize"

export const OPEN_ACCEPT = `.nota,.json,.musicxml,.xml,.mxl,.gp,.gp3,.gp4,.gp5,.gpx,.mid,.midi,.kar,.abc,.mscz,.mscx,.nwc,.nwctxt,.enc,.mei,.krn,.pae,.esac,.volpiano,${SCAN_ACCEPT}`

export async function openFile(file: File): Promise<NotaDoc> {
  const name = file.name.toLowerCase()
  // PDF чи скан — розпізнати на сервері сайту (хід показує редактор, див. recognize.ts).
  if (SCAN_RE.test(name) || file.type === "application/pdf" || file.type.startsWith("image/")) return recognizeScan(file)
  const buf = await file.arrayBuffer()
  const bytes = new Uint8Array(buf)
  // Guitar Pro (п. 70): .gp (7–8) і .gpx — теж архіви, тож до перевірки .mxl; читає alphaTab (окремим шматком).
  if (/\.(gp|gp3|gp4|gp5|gpx)$/.test(name)) return (await import("@/lib/nota/guitarpro-import")).importGuitarPro(bytes)
  // MuseScore .mscz — теж zip, тож до перевірки .mxl.
  if (name.endsWith(".mscz")) return importMscz(buf)
  if (name.endsWith(".mscx")) return importMscx(new TextDecoder().decode(bytes))
  // NoteWorthy: стиснений [NWZ], старий [NoteWorthy…] чи текстовий !NoteWorthyComposer (часто Windows-1251).
  if (name.endsWith(".nwc") || name.endsWith(".nwctxt") || /^(\[NWZ\]|\[NoteWorthy|!NoteWorthy)/.test(String.fromCharCode(...bytes.slice(0, 20)))) return importNwc(buf)
  // Encore (Passport/GVOX): за розширенням чи підписом SCOW/SCO5…; читач — окремим шматком, як Guitar Pro.
  // Назва твору, якщо в файлі її нема, — з імені файлу.
  if (name.endsWith(".enc") || /^(SCOW|SCOR|MTIW|SCO5|MTIM|SCOS|ZBO[T6P])$/.test(String.fromCharCode(...bytes.slice(0, 4)))) {
    const enc = await import("@/lib/nota/encore-import")
    if (name.endsWith(".enc") || enc.isEncore(bytes)) return enc.importEncore(bytes, { title: file.name.replace(/\.[^.]+$/, "") })
  }
  if (name.endsWith(".mxl") || (bytes[0] === 0x50 && bytes[1] === 0x4b)) return importMusicXml(await unzipMxl(buf))
  if (name.endsWith(".mid") || name.endsWith(".midi") || name.endsWith(".kar") || (bytes[0] === 0x4d && bytes[1] === 0x54)) {
    return importMidi(bytes, { title: file.name.replace(/\.[^.]+$/, "") })
  }
  const text = new TextDecoder().decode(bytes)
  if (name.endsWith(".abc") || /^X:\s*\d/m.test(text.slice(0, 2000))) return importAbc(text)
  if (name.endsWith(".nota") || name.endsWith(".json") || text.trimStart().startsWith("{")) return parseNota(text)
  if (/^\s*(<\?xml[^>]*>\s*)?<museScore/.test(text.slice(0, 500))) return importMscx(text)
  // MEI читаємо самі; Humdrum, Plaine & Easie, EsAC, CMME, Volpiano — через Verovio в MEI.
  const fmt = verovioInputFormat(name, text)
  if (fmt === "mei") return importMei(text)
  if (fmt && fmt !== "abc" && fmt !== "xml") return importMei(await toMeiVia(text, fmt))
  return importMusicXml(text)
}

export function fileBase(doc: NotaDoc): string {
  return (doc.meta.title || "ноти").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "ноти"
}

export function download(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement("a")
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

/**
 * Звукова доріжка у файл. Самі зразки рахує програвач (player.exportAudio) —
 * лише він знає темп, увімкнені партії, гучність та інструменти.
 */
export function downloadAudio(doc: NotaDoc, data: Uint8Array, format: AudioFormat): string {
  const name = `${fileBase(doc)}.${format}`
  download(data as BlobPart, name, format === "wav" ? "audio/wav" : "audio/mpeg")
  return name
}

export type ExportKind = "nota" | "musicxml" | "mxl" | "midi" | "pdf"

export async function exportDoc(doc: NotaDoc, kind: ExportKind): Promise<void> {
  const base = fileBase(doc)
  if (kind === "nota") return download(stringifyNota(doc), `${base}.nota`, "application/json")
  if (kind === "musicxml") return download(toMusicXml(doc, { software: "Nota (baptist.com.ua)", chordFrame: await chordFrames(doc) }), `${base}.musicxml`, "application/vnd.recordare.musicxml+xml")
  if (kind === "mxl") return download(toMxl(doc, { software: "Nota (baptist.com.ua)" }) as BlobPart, `${base}.mxl`, "application/vnd.recordare.musicxml")
  // Файл MIDI для інших програм — без легато-двійників (їхніх банків там немає, а при імпорті з'явились би зайві партії).
  if (kind === "midi") return download(toMidi(doc, { lyrics: true, legatoTwins: false, techniques: false, onsetLead: false }).bytes as BlobPart, `${base}.mid`, "audio/midi")
  return printDoc(doc)
}

/** Сторінка для друку: аркуші A4 із заголовком і авторами (і для PDF у програмі на комп'ютері). */
export async function printHtml(doc: NotaDoc, origin = location.origin): Promise<string> {
  const texts = new Map<string, string>()
  // Рядки — як на екрані: увімкнено «Рядки як у нотах» — аркуші з переносами, як у книзі.
  const lines = readViewPrefs().lines === true && hasLineBreaks(doc)
  const pages = (await renderMei(toMei(doc, { header: true, texts }), { width: 2100, paged: true, lines })).map((svg) => restoreTexts(svg, texts))
  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(doc.meta.title)}</title>` +
    `<style>${scoreFontCss(origin)}@page{size:A4;margin:0}html,body{margin:0;background:#fff}.p{width:210mm;height:297mm;page-break-after:always;overflow:hidden}.p:last-child{page-break-after:auto}.p svg{width:100%;height:100%}.p svg text{font-family:"Nota Tinos","Times New Roman",Times,serif}` +
    `@media screen{body{background:#e9e5df;padding:12px 0}.p{margin:0 auto 12px;background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.15)}}</style>` +
    `</head><body>${pages.map((p) => `<div class="p">${p}</div>`).join("")}</body></html>`
  )
}

/** Друк (і «Зберегти як PDF» у вікні друку браузера). */
export async function printDoc(doc: NotaDoc): Promise<void> {
  const win = window.open("", "_blank")
  if (!win) throw new Error("Браузер не дав відкрити вікно друку")
  win.document.write(`<!doctype html><meta charset="utf-8"><title>${escapeHtml(doc.meta.title)}</title><p style="font:16px sans-serif">…</p>`)
  const html = await printHtml(doc)
  win.document.open()
  win.document.write(html)
  win.document.close()
  // Друкуємо, коли шрифт нот уже завантажився (інакше слова можуть вийти іншим шрифтом).
  const ready = win.document.fonts?.ready ?? Promise.resolve()
  void Promise.race([ready, new Promise((r) => setTimeout(r, 2500))]).then(() => setTimeout(() => win.print(), 150))
}

/**
 * Шрифт тексту в нотах — Tinos (вільний, SIL OFL), ширини літер як у Times, за
 * якими Verovio розставляє слова. Ті самі правила — в app/globals.css.
 */
export function scoreFontCss(origin: string): string {
  const face = (subset: string, weight: number, style: string, range: string) =>
    `@font-face{font-family:"Nota Tinos";font-style:${style};font-weight:${weight};font-display:swap;src:url(${origin}/fonts/tinos/tinos-${subset}-${weight}-${style}.woff2) format("woff2");unicode-range:${range}}`
  const CYR = "U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116"
  const LAT = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD"
  return [
    face("cyrillic", 400, "normal", CYR),
    face("latin", 400, "normal", LAT),
    face("cyrillic", 700, "normal", CYR),
    face("latin", 700, "normal", LAT),
    face("cyrillic", 400, "italic", CYR),
    face("latin", 400, "italic", LAT),
  ].join("")
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)
}

/** Аплікатури для <frame> у MusicXML — лише коли в нотах є гітара й буквені акорди (базу chords-db вантажимо тоді). */
async function chordFrames(doc: NotaDoc): Promise<((name: string) => ChordPosition | undefined) | undefined> {
  const guitar = doc.parts.some((p) => !p.kit && (frettedKind(p.program) || p.staves.some((s) => s.tab)))
  const chords = doc.measures.some((m) => m.s.some((s) => s.v.some((v) => v.some((e) => "h" in e && !!e.h))))
  if (!guitar || !chords) return undefined
  const mod = await import("@tombatossals/chords-db/lib/guitar.json")
  const db = ((mod as { default?: ChordDb }).default ?? mod) as ChordDb
  return (name) => chordPosition(db, name)
}
