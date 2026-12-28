/**
 * Бібліотека інструментів — логіка без програми й мережі (src/main/library.ts, lib/nota/sound-library.ts): що встановлене,
 * чого бракує, що замінило старе, чого не можна стерти, що пропонує «Грати».
 *
 *   node ../tools/scan-ts/run.mjs ../../desktop/scripts/library-logic.mts     (з desktop/)
 */
import { missingSounds, parseLibrary, type Library, type LibraryItem } from "@/lib/nota/sound-library"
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
  check("…і у вікні — «є оновлення» на 100 байтів", views(L, s, has).find((v) => v.item.id === "flute")!.download === 100 && views(L, s, has).find((v) => v.item.id === "flute")!.update)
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
  check("флейта: є новіший запис", v.update && !v.installed && v.download === 200)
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
  check("новий запис у каталозі: оновлення, а старий поки грає", v.installed && v.update && v.download === 300 && playing(s, has).overlays[0].url.endsWith("piano-v3.sf3"))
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
// ── Каталог для новішої програми ──
{
  const raw = JSON.parse(JSON.stringify(lib([base, { ...piano, needs: ["майбутнє"] }, { ...flute, live: [{ ...flute.live![0], needs: ["майбутнє"] }] }])))
  raw.items.push({ id: "битий" })
  const l = parseLibrary(raw)!
  check("набір, якого ця програма ще не вміє, — не показано, битий — теж", same(l.items.map((i) => i.id), ["base", "flute"]))
  check("жива гра, якої ще не вміє: інструмент лишається окремими нотами, зайвий файл не качається", !l.items[1].live?.length && same(l.items[1].files.map((f) => f.name), ["flute-v7.sf3"]))
  check("чужий формат — не каталог", parseLibrary({ format: 2, items: [] }) === null && parseLibrary("…") === null && parseLibrary(null) === null)
}
console.log(failed ? `Не пройдено: ${failed}` : "Усе гаразд")
process.exit(failed ? 1 : 0)
