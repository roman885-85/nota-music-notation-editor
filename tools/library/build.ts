/**
 * Каталог бібліотеки інструментів: tools/library/library.json — з описів (items.ts), таблиць звучання
 * (lib/nota/instruments.ts NOTA_OVERLAYS, lib/nota/live/packs.ts LIVE_PACKS) і самих файлів (public/soundfonts,
 * public/live), і розпізнавання сканів (tools/omr → public/omr). Програма бере його з випуску «library» на GitHub.
 *
 *   node tools/library/build.mjs           записати library.json
 *   node tools/library/build.mjs --check   лише звірити
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { NOTA_OVERLAYS } from "@/lib/nota/instruments"
import { LIVE_PACKS, packUrls, type LivePack } from "@/lib/nota/live/packs"
import { OMR_PROTOCOL } from "@/lib/nota/omr-protocol"
import { itemPrograms, liveFiles, parseLibrary, type Library, type LibraryFile, type LibraryItem, type LibraryLive, type LibraryReader } from "@/lib/nota/sound-library"
import { GROUPS, ITEMS } from "./items"

const OUT = "tools/library/library.json"
const check = process.argv.includes("--check")
const errors: string[] = []
const name = (url: string) => url.split("/").pop()!

const was: Library | null = existsSync(OUT) ? parseLibrary(JSON.parse(readFileSync(OUT, "utf8"))) : null
const known = new Map([...(was?.items ?? []).flatMap((i) => i.files), ...(was?.reader ? [was.reader.code, ...was.reader.files] : [])].map((f) => [f.name, f] as const))

const path = (file: string) => (file.endsWith(".nlp") ? `public/live/${file}` : file.startsWith("nota-omr-") ? `public/omr/${file}` : `public/soundfonts/${file}`)
const file = (n: string): LibraryFile => {
  const p = path(n)
  if (!existsSync(p)) {
    // На іншому комп'ютері записів може не бути — тоді звіряємо решту, а розмір і суму беремо з минулого каталогу.
    const old = known.get(n)
    if (old && check) return old
    errors.push(`немає файла ${p}`)
    return { name: n, size: 1, sha256: "0".repeat(64) }
  }
  const bytes = readFileSync(p)
  const f = { name: n, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }
  const old = known.get(n)
  // Назва файла — з версією: програми, що вже мають цей файл, інакше не дізнались би, що запис інший.
  if (old && old.sha256 !== f.sha256) errors.push(`${n} змінився, а назва та сама — новому файлу потрібна нова версія`)
  return f
}

/** Що рушій програми має вміти, щоб грати цим пакетом, — за заголовком самого пакета (lib/nota/live/pack.ts PackHead). */
const heads = new Map<string, string[] | undefined>()
const needsOf = (n: string): string[] | undefined => {
  if (!heads.has(n)) {
    const p = path(n)
    if (existsSync(p)) {
      const b = readFileSync(p)
      const { mode } = JSON.parse(b.subarray(12, 12 + b.readUInt32LE(4)).toString("utf8")) as { mode?: string }
      heads.set(n, mode ? [mode] : undefined)
    } else heads.set(n, was?.items.flatMap((i) => i.live ?? []).find((l) => l.file === n)?.needs)
  }
  return heads.get(n)
}

const liveOf = (program: number, p: LivePack): LibraryLive => {
  const needs = needsOf(name(p.url))
  return {
    program, file: name(p.url), inst: p.inst, gain: p.gain, lo: p.lo, hi: p.hi,
    ...(p.groups ? { groups: [...p.groups] } : {}),
    ...(p.reach !== undefined ? { reach: p.reach } : {}),
    ...(p.strings ? { strings: true } : {}),
    ...(p.seats ? { seats: p.seats.map(({ url, best, pans, ...seat }) => ({ ...seat, file: name(url), best: [best[0], best[1]] as [number, number], pans: [...pans] })) } : {}),
    ...(needs ? { needs } : {}),
  }
}

/** Файли, які набір має сам (решту — пакети груп — бере в інших наборів). */
const ownFiles = (s: (typeof ITEMS)[number]) => [...s.banks, ...(s.live ?? []).map((l) => `nota-live-${l}.nlp`)]

const items: LibraryItem[] = ITEMS.map((s) => {
  const live = (s.live ?? []).map((l) => `nota-live-${l}.nlp`)
  const packs = Object.entries(LIVE_PACKS)
    .filter(([program, p]) => s.seats?.includes(Number(program)) || packUrls(p).every((url) => live.includes(name(url))))
    .map(([program, p]) => liveOf(Number(program), p))
  const files = [...new Set([...ownFiles(s), ...packs.flatMap(liveFiles)])].map(file)
  const overlays = NOTA_OVERLAYS.filter((o) => s.banks.includes(name(o.url))).map((o) => ({ program: o.program, file: name(o.url), ...(o.bank ? { bank: o.bank } : {}) }))
  if (!s.base && !overlays.length && !packs.length) errors.push(`${s.id}: жодного інструмента`)
  for (const f of live) if (!packs.some((p) => liveFiles(p).includes(f))) errors.push(`${s.id}: пакет ${f} не грає жодного інструмента (LIVE_PACKS)`)
  if (!GROUPS.some((g) => g.id === s.group)) errors.push(`${s.id}: немає групи ${s.group}`)
  const item: LibraryItem = {
    id: s.id,
    group: s.group,
    title: s.title,
    purpose: s.purpose,
    date: s.date,
    credit: s.credit,
    files,
    overlays,
    ...(packs.length ? { live: packs } : {}),
    ...(s.base ? { base: true as const } : {}),
    ...(s.previous ? { previous: true as const } : {}),
    ...(s.needs ? { needs: s.needs } : {}),
  }
  const old = was?.items.find((i) => i.id === s.id)
  const list = (i: LibraryItem) => i.files.map((f) => f.sha256).sort().join()
  if (old && list(old) !== list(item) && old.date === item.date) errors.push(`${s.id}: записи нові, а дата та сама (${item.date})`)
  return item
})

// Кожен інструмент — рівно в одному наборі, і жоден не загубився.
const count = new Map<number, string[]>()
for (const i of items) for (const p of itemPrograms(i)) count.set(p, [...(count.get(p) ?? []), i.id])
for (const [p, ids] of count) if (ids.length > 1) errors.push(`інструмент ${p} — у кількох наборах: ${ids.join(", ")}`)
for (const o of NOTA_OVERLAYS) if (!items.some((i) => i.overlays.some((x) => x.program === o.program && x.file === name(o.url)))) errors.push(`інструмент ${o.program} (${name(o.url)}) не потрапив у жоден набір`)
for (const [p, l] of Object.entries(LIVE_PACKS)) if (!items.some((i) => i.live?.some((x) => x.program === Number(p)))) errors.push(`жива гра ${p} (${l.inst}) не потрапила в жоден набір`)
// Файл належить одному набору; групи інших наборів беруть його звідти.
const owned = ITEMS.flatMap(ownFiles)
for (const n of new Set(owned)) if (owned.filter((x) => x === n).length > 1) errors.push(`файл ${n} — у кількох наборах`)
for (const i of items) for (const f of i.files) if (!owned.includes(f.name)) errors.push(`${i.id}: пакет ${f.name} не належить жодному набору`)
if (items.filter((i) => i.base).length !== 1) errors.push("основний набір має бути рівно один")

const now = new Date()
const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`

// Розпізнавання сканів: код — архівом зі своєю версією (tools/omr/package.json), моделі — з tools/omr/files.json.
const version: string = JSON.parse(readFileSync("tools/omr/package.json", "utf8")).version
const models = Object.values(JSON.parse(readFileSync("tools/omr/files.json", "utf8")) as Record<string, { name: string; bytes: number; sha256: string }>)
const reader: LibraryReader = {
  protocol: OMR_PROTOCOL,
  version,
  date: was?.reader?.version === version ? was.reader.date : day,
  credit:
    "Uses homr (https://github.com/liebharc/homr), licensed under AGPL-3.0; homr model weights by the homr contributors, CC BY-SA 4.0; PP-OCRv5 (PaddlePaddle), Apache-2.0. Code: github.com/roman885-85/nota-music-notation-editor, tools/omr",
  code: file(`nota-omr-code-${version}.tar.gz`),
  files: models.map((m) => {
    const f = file(m.name)
    if (f.size !== m.bytes || f.sha256 !== m.sha256) errors.push(`${m.name}: файл не той, що в tools/omr/files.json`)
    return f
  }),
}

const body = { format: 1 as const, date: was?.date ?? "", groups: GROUPS, items, reader }
if (!parseLibrary(body)?.reader) errors.push("розпізнавання не проходить перевірку, з якою його читає програма")
if (parseLibrary(body)?.items.length !== items.length) errors.push("каталог не проходить перевірку, з якою його читає програма")
if (errors.length) {
  console.error(errors.map((e) => `✗ ${e}`).join("\n"))
  process.exit(1)
}
const same = was && JSON.stringify({ ...was, instruments: undefined }) === JSON.stringify({ ...body, instruments: undefined })
if (check) {
  if (!same) {
    console.error("✗ library.json застарів — node tools/library/build.mjs")
    process.exit(1)
  }
  console.log(`✓ каталог бібліотеки: наборів ${items.length}, файлів ${owned.length}, розпізнавання ${version}`)
} else {
  if (!same) writeFileSync(OUT, `${JSON.stringify({ ...body, date: day }, null, 1)}\n`)
  const mb = (n: number) => (n / 1e6).toFixed(0)
  const size = (list: LibraryItem[]) => mb([...new Map(list.flatMap((i) => i.files).map((f) => [f.name, f.size])).values()].reduce((a, b) => a + b, 0))
  console.log(`${same ? "без змін" : "записано"}: наборів ${items.length}, файлів ${owned.length}; інструменти — ${size(items.filter((i) => !i.previous))} МБ, попередні записи — ${size(items.filter((i) => i.previous))} МБ; розпізнавання ${version} — ${mb([reader.code, ...reader.files].reduce((n, f) => n + f.size, 0))} МБ`)
}
