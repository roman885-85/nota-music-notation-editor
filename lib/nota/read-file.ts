/**
 * Файл нот → партитура: усі формати, крім PDF і фото (їх розпізнає components/nota/recognize.ts). Нічого зі сторінки тут
 * немає: великі файли читає потік-робітник (score-worker.ts), щоб екран не завмирав.
 */

import { importAbc } from "./abc-import"
import { importMei, verovioInputFormat } from "./mei-import"
import { importMidi } from "./midi-import"
import { importMscx, importMscz } from "./musescore-import"
import { importMusicXml, unzipMxl } from "./musicxml-import"
import { parseNota } from "./nota-json"
import { importNwc } from "./nwc-import"
import type { NotaDoc } from "./types"

/** toMei — чужі формати через рушій Verovio (Humdrum, Plaine & Easie, EsAC, CMME, Volpiano): він є лише в сторінки. */
export async function readScore(fileName: string, bytes: Uint8Array, toMei: (data: string, format: string) => Promise<string>): Promise<NotaDoc> {
  const name = fileName.toLowerCase()
  const buf = () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  const title = fileName.replace(/\.[^.]+$/, "")
  // Guitar Pro (п. 70): .gp (7–8) і .gpx — теж архіви, тож до перевірки .mxl; читає alphaTab (окремим шматком).
  if (/\.(gp|gp3|gp4|gp5|gpx)$/.test(name)) return (await import("./guitarpro-import")).importGuitarPro(bytes)
  // MuseScore .mscz — теж zip, тож до перевірки .mxl.
  if (name.endsWith(".mscz")) return importMscz(buf())
  if (name.endsWith(".mscx")) return importMscx(new TextDecoder().decode(bytes))
  // NoteWorthy: стиснений [NWZ], старий [NoteWorthy…] чи текстовий !NoteWorthyComposer (часто Windows-1251).
  if (name.endsWith(".nwc") || name.endsWith(".nwctxt") || /^(\[NWZ\]|\[NoteWorthy|!NoteWorthy)/.test(String.fromCharCode(...bytes.slice(0, 20)))) return importNwc(buf())
  // Encore (Passport/GVOX): за розширенням чи підписом SCOW/SCO5…; читач — окремим шматком, як Guitar Pro.
  // Назва твору, якщо в файлі її нема, — з імені файлу.
  if (name.endsWith(".enc") || /^(SCOW|SCOR|MTIW|SCO5|MTIM|SCOS|ZBO[T6P])$/.test(String.fromCharCode(...bytes.slice(0, 4)))) {
    const enc = await import("./encore-import")
    if (name.endsWith(".enc") || enc.isEncore(bytes)) return enc.importEncore(bytes, { title })
  }
  if (name.endsWith(".mxl") || (bytes[0] === 0x50 && bytes[1] === 0x4b)) return importMusicXml(await unzipMxl(buf()))
  if (name.endsWith(".mid") || name.endsWith(".midi") || name.endsWith(".kar") || (bytes[0] === 0x4d && bytes[1] === 0x54)) return importMidi(bytes, { title })
  const text = new TextDecoder().decode(bytes)
  if (name.endsWith(".abc") || /^X:\s*\d/m.test(text.slice(0, 2000))) return importAbc(text)
  if (name.endsWith(".nota") || name.endsWith(".json") || text.trimStart().startsWith("{")) return parseNota(text)
  if (/^\s*(<\?xml[^>]*>\s*)?<museScore/.test(text.slice(0, 500))) return importMscx(text)
  // MEI читаємо самі; Humdrum, Plaine & Easie, EsAC, CMME, Volpiano — через Verovio в MEI.
  const fmt = verovioInputFormat(name, text)
  if (fmt === "mei") return importMei(text)
  if (fmt && fmt !== "abc" && fmt !== "xml") return importMei(await toMei(text, fmt))
  return importMusicXml(text)
}
