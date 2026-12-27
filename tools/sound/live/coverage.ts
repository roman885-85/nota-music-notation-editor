// Скільки нот партитури грають живі ноти, а скільки лишається банкам — і чому (26.12).
//   node tools/scan-ts/run.mjs $PWD/tools/sound/live/coverage.ts <файл.nota> [ще файли…]
// Для кожного рядка з інструментом, що має пакет живих нот: усього нот, з них живих, з прийомом гри (їх грають записи
// прийомів), поза записаним діапазоном (LivePack.lo…hi ± тон) і тих, кому не знайшлось голосу.
import { readFileSync } from "node:fs"
import { parseNota } from "@/lib/nota/nota-json"
import { soundLines, toMidi } from "@/lib/nota/midi"
import { LIVE_REACH, livePack } from "@/lib/nota/live/packs"

for (const path of process.argv.slice(2)) {
  const doc = parseNota(readFileSync(path, "utf8"))
  const lines = soundLines(doc, {})
  const plain = toMidi(doc, { live: false })
  const live = toMidi(doc, { live: true })
  console.log(`\n${path.split("/").pop()}: рядків ${lines.length}, живих ${live.live.length}`)
  let all = 0
  let got = 0
  for (const l of live.live) {
    const pack = livePack(l.program)!
    const keys = l.voices.flatMap((v) => v.map((n) => n.p))
    const n = keys.length
    // усі ноти рядка — з розкладу без живих нот (timeline.events рядка)
    const total = plain.timeline.events.filter((e) => e.line === l.line).reduce((a, e) => a + e.keys.length, 0)
    const lo = Math.min(...keys)
    const hi = Math.max(...keys)
    all += total
    got += n
    console.log(`  ${String(l.line).padStart(2)} ${l.label.padEnd(22).slice(0, 22)} ${pack.inst.padEnd(10)} нот ${String(total).padStart(5)}, живих ${String(n).padStart(5)} (${total ? Math.round((100 * n) / total) : 0}%), голосів ${l.voices.length}, клавіші живих ${lo}–${hi}; пакет ${pack.lo - LIVE_REACH}–${pack.hi + LIVE_REACH}`)
  }
  // рядки з пакетом, де жодна нота не стала живою
  for (const [i, line] of lines.entries()) {
    if (line.kit || line.chords || !livePack(line.program) || live.live.some((l) => l.line === i)) continue
    const total = plain.timeline.events.filter((e) => e.line === i).reduce((a, e) => a + e.keys.length, 0)
    all += total
    console.log(`  ${String(i).padStart(2)} ${line.label.padEnd(22).slice(0, 22)} ${livePack(line.program)!.inst.padEnd(10)} нот ${String(total).padStart(5)}, живих     0`)
  }
  console.log(`  разом: ${got} із ${all} нот рядків з живими інструментами (${all ? Math.round((100 * got) / all) : 0}%)`)
}
