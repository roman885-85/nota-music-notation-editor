/**
 * Бібліотека інструментів — логіка без програми й мережі (src/main/library.ts, lib/nota/sound-library.ts): що встановлене,
 * чого бракує, що замінило старе, чого не можна стерти, що пропонує «Грати».
 *
 *   node ../tools/scan-ts/run.mjs ../../desktop/scripts/library-logic.mts     (з desktop/)
 */
import { downloadSize, missingSounds, parseLibrary, type Library, type LibraryItem } from "@/lib/nota/sound-library"
import { moveTo } from "../src/main/files"
import { adopt, dropOld, installedItem, lacking, pageItems, playing, unused, views, type SoundState } from "../src/main/library"

let failed = 0
const check = (name: string, ok: boolean, extra: unknown = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${ok || extra === "" ? "" : ` — ${JSON.stringify(extra)}`}`)
  if (!ok) failed++
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const sum = (c: string) => c.repeat(64)
const text = (uk: string) => ({ uk, ru: uk, en: uk })
const item = (id: string, files: [string, string][], programs: number[], more: Partial<LibraryItem> = {}): LibraryItem => ({
  id, group: "g", title: text(id), purpose: text(""), date: "2026-12-28",
  files: files.map(([name, c]) => ({ name, size: 100, sha256: sum(c) })),
  overlays: programs.map((program) => ({ program, file: files[0][0] })),
  ...more,
})
const lib = (items: LibraryItem[]): Library => ({ format: 1, date: "2026-12-28", groups: [{ id: "g", title: text("Г") }], items })
const disk = new Set<string>()
const has = (n: string) => disk.has(n)
const put = (...names: string[]) => names.forEach((n) => disk.add(n))
const empty = (): SoundState => ({ library: {}, sounds: {} })

const base = item("base", [["gm.sf3", "a"]], [], { base: true })
const piano = item("piano", [["piano-v3.sf3", "b"]], [0, 1])
const flute = item("flute", [["flute-v7.sf3", "c"], ["flute.nlp", "d"]], [73], { live: [{ program: 73, file: "flute.nlp", inst: "flute", gain: 1, lo: 60, hi: 96 }] })
const oldPiano = item("old-piano", [["piano-v2.sf3", "e"]], [70000], { previous: true })
const L = lib([base, piano, flute, oldPiano])

// ── Порожня програма ──
{
  disk.clear()
  const s = empty()
  check("порожньо: бракує всього", lacking(flute, s, has).length === 2 && !adopt(L, s, has))
  check("порожньо: грати нічим", same(playing(s, has), { overlays: [], live: [] }))
  const page = { items: pageItems(L, s, has), playable: new Set<number>() }
  check("«Грати» флейту: флейта, а основний набір — останнім", same(missingSounds([73], page).map((i) => i.id), ["flute", "base"]))
  check("рідкісний інструмент, якого в бібліотеці немає: досить основного набору", same(missingSounds([110], page).map((i) => i.id), ["base"]))
  check("попередній запис пропонується, лише коли вибрали саме його", same(missingSounds([70000], page).map((i) => i.id), ["old-piano", "base"]))
}
// ── Файл є, але не той чи пропав ──
{
  disk.clear()
  put("flute-v7.sf3", "flute.nlp")
  const s = empty()
  check("файли лежать, але ми їх не звіряли — не встановлено", lacking(flute, s, has).length === 2)
  s.library.flute = installedItem(flute)
  check("встановлена флейта грає обома записами", playing(s, has).overlays.length === 1 && playing(s, has).live.length === 1)
  disk.delete("flute.nlp")
  check("людина стерла один файл: бракує саме його, банк грає далі", same(lacking(flute, s, has).map((f) => f.name), ["flute.nlp"]) && playing(s, has).overlays.length === 1 && !playing(s, has).live.length)
  const v = views(L, s, has).find((x) => x.item.id === "flute")!
  check("…і у вікні — «є оновлення» на 100 байтів", downloadSize([v]) === 100 && v.update)
}
// ── Завантажене попередніми версіями ──
{
  disk.clear()
  put("piano-v2.sf3", "piano-v3.sf3", "flute-v5.sf3", "gm.sf3")
  const s: SoundState = {
    library: {},
    sounds: {
      keys: { files: { "piano-v3.sf3": sum("b"), "piano-v2.sf3": sum("e") }, overlays: [{ program: 0, file: "piano-v3.sf3" }, { program: 70000, file: "piano-v2.sf3" }] },
      winds: { files: { "flute-v5.sf3": sum("f") }, overlays: [{ program: 73, file: "flute-v5.sf3" }] },
    },
  }
  check("ті самі файли — встановлені без завантаження", adopt(L, s, has) && !!s.library.piano && !!s.library["old-piano"] && !s.library.flute)
  check("старий набір, увесь у бібліотеці, — зник; його файли потрібні й лишаються", same(dropOld(s), []) && !s.sounds.keys && !!s.sounds.winds)
  const p = playing(s, has)
  check("флейта грає старим записом, доки не оновили", p.overlays.some((o) => o.program === 73 && o.url === "/soundfonts/flute-v5.sf3"))
  const v = views(L, s, has).find((x) => x.item.id === "flute")!
  check("флейта: є новіший запис", v.update && !v.installed && downloadSize([v]) === 200)
  const page = { items: pageItems(L, s, has), playable: new Set(p.overlays.map((o) => o.program)) }
  check("«Грати» старою флейтою не просить завантажувати її", same(missingSounds([73, 0], page).map((i) => i.id), ["base"]))
  put("flute-v7.sf3", "flute.nlp")
  s.library.flute = installedItem(flute)
  check("оновили флейту: старий файл можна стерти", same(dropOld(s), ["flute-v5.sf3"]) && !Object.keys(s.sounds).length)
}
// ── Новий каталог ──
{
  disk.clear()
  put("piano-v3.sf3", "shared.sf3")
  const s = empty()
  s.library.piano = installedItem(piano)
  const next = lib([base, { ...piano, date: "2027-01-05", files: [{ name: "piano-v4.sf3", size: 300, sha256: sum("9") }], overlays: [{ program: 0, file: "piano-v4.sf3" }] }])
  const v = views(next, s, has).find((x) => x.item.id === "piano")!
  check("новий запис у каталозі: оновлення, а старий поки грає", v.installed && v.update && downloadSize([v]) === 300 && playing(s, has).overlays[0].url.endsWith("piano-v3.sf3"))
  const renamed = lib([{ ...piano, title: text("Рояль концертний") }])
  check("нова назва без нових файлів — просто нова назва", adopt(renamed, s, has) && s.library.piano.title.uk === "Рояль концертний" && !views(renamed, s, has)[0].update)
  const gone = views(lib([base]), s, has).find((x) => x.item.id === "piano")!
  check("набір зник із каталогу — в людини лишається, оновлювати нічого", gone.gone === true && gone.installed && !gone.update && playing(s, has).overlays.length === 2)
  s.library.a = installedItem(item("a", [["shared.sf3", "1"]], [5]))
  s.library.b = installedItem(item("b", [["shared.sf3", "1"]], [6]))
  delete s.library.a
  check("спільний файл двох наборів не стирається з першим", same(unused(["shared.sf3"], s), []))
  delete s.library.b
  check("…а з другим — стирається", same(unused(["shared.sf3"], s), ["shared.sf3"]))
}
// ── Групи: струнний оркестр грає записами скрипки й альта (спільні файли) ──
{
  disk.clear()
  const seat = (program: number, file: string) => ({ program, file, gain: 0, lo: 40, hi: 90, best: [50, 80] as [number, number], pans: [0, 5] })
  const violin = item("violin", [["violin.sf3", "2"], ["violin.nlp", "3"]], [40], { live: [{ program: 40, file: "violin.nlp", inst: "violin", gain: 1, lo: 55, hi: 90 }] })
  const strings = item("strings", [["strings.sf3", "4"], ["violin.nlp", "3"], ["viola.nlp", "5"]], [48], {
    live: [{ program: 48, file: "violin.nlp", inst: "strings", gain: 0, lo: 40, hi: 90, seats: [seat(40, "violin.nlp"), seat(41, "viola.nlp")] }],
  })
  const all = lib([base, violin, strings])
  const s = empty()
  const need = () => views(all, s, has)
  check("скрипка й струнний оркестр разом: спільний файл — раз (4 файли, а не 5)", downloadSize(need().filter((v) => v.item.id !== "base")) === 400)
  check("каталог із групою читається", same(parseLibrary(JSON.parse(JSON.stringify(all)))!.items, all.items))
  put("violin.sf3", "violin.nlp", "strings.sf3")
  s.library.violin = installedItem(violin)
  check("скрипка вже є: струнному оркестрові бракує двох файлів", same(lacking(strings, s, has).map((f) => f.name), ["strings.sf3", "viola.nlp"]))
  s.library.strings = installedItem(strings)
  check("немає записів альта — група грає банком, а не половиною оркестру", playing(s, has).overlays.length === 2 && same(playing(s, has).live.map((l) => l.program), [40]))
  put("viola.nlp")
  check("є всі — грає живими партіями", same(playing(s, has).live.map((l) => l.program), [40, 48]))
  delete s.library.violin
  check("видалили скрипку: її записи потрібні оркестрові й лишаються, банк — ні", same(unused(["violin.sf3", "violin.nlp"], s), ["violin.sf3"]))
  delete s.library.strings
  s.loose = { "violin.nlp": sum("3") }
  check("файл, що саме завантажується іншому наборові, не стирається", same(unused(["violin.nlp", "viola.nlp"], s), ["viola.nlp"]))
  const broken = JSON.parse(JSON.stringify(all))
  broken.items[2].files = broken.items[2].files.filter((f: { name: string }) => f.name !== "viola.nlp")
  check("група без файла одного з місць — битий набір", same(parseLibrary(broken)!.items.map((i) => i.id), ["base", "violin"]))
  const later = JSON.parse(JSON.stringify(all))
  later.items[2].live[0].needs = ["майбутнє"]
  check("групи, якої програма ще не вміє, її файлів не качаємо", same(parseLibrary(later)!.items[2].files.map((f) => f.name), ["strings.sf3"]))
}
// ── Каталог для новішої програми ──
{
  const raw = JSON.parse(JSON.stringify(lib([base, { ...piano, needs: ["майбутнє"] }, { ...flute, live: [{ ...flute.live![0], needs: ["майбутнє"] }] }])))
  raw.items.push({ id: "битий" })
  const l = parseLibrary(raw)!
  check("набір, якого ця програма ще не вміє, — не показано, битий — теж", same(l.items.map((i) => i.id), ["base", "flute"]))
  check("жива гра, якої ще не вміє: інструмент лишається окремими нотами, зайвий файл не качається", !l.items[1].live?.length && same(l.items[1].files.map((f) => f.name), ["flute-v7.sf3"]))
  check("чужий формат — не каталог", parseLibrary({ format: 2, items: [] }) === null && parseLibrary("…") === null && parseLibrary(null) === null)
}
// ── Windows: щойно записаний файл ще мить тримає антивірус ──
{
  const held = (times: number, code = "EPERM") => {
    let n = 0
    const move = async () => {
      if (n++ < times) throw Object.assign(new Error(code), { code })
    }
    return { move, tries: () => n }
  }
  const fails = (p: Promise<void>) => p.then(() => "", (e: Error) => e.message)
  const a = held(3)
  check("Windows: файл тримають — пробуємо, доки відпустять", (await fails(moveTo("a", "b", { move: a.move, windows: true }))) === "" && a.tries() === 4, a.tries())
  const b = held(99, "EBUSY")
  check("Windows: не відпускають зовсім — помилка, а не вічне чекання", (await fails(moveTo("a", "b", { move: b.move, windows: true, limit: 300 }))) === "EBUSY" && b.tries() < 9, b.tries())
  const c = held(99, "ENOSPC")
  check("Windows: інша помилка — одразу", (await fails(moveTo("a", "b", { move: c.move, windows: true }))) === "ENOSPC" && c.tries() === 1, c.tries())
  const d = held(99)
  check("Mac і Linux: помилка справжня — одразу", (await fails(moveTo("a", "b", { move: d.move, windows: false }))) === "EPERM" && d.tries() === 1, d.tries())
}
console.log(failed ? `Не пройдено: ${failed}` : "Усе гаразд")
process.exit(failed ? 1 : 0)
