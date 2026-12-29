// Звірка таблиці живих пакетів (lib/nota/live/packs.ts: lo, hi) із самими пакетами (public/live/*.nlp): найнижча й
// найвища клавіші записаних нот, найбільша «дірка» всередині діапазону й кількість нот по краях. За цими межами
// програвач вирішує, яку ноту партії грати живою нотою, а яку — банком (liveCovers), тож розбіжність — помилка.
//   node tools/scan-ts/run.mjs $PWD/tools/sound/live/ranges.ts        вихід 1 — є розбіжність
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Blocks, Pack, type Decoder } from "@/lib/nota/live/pack"
import { LIVE_PACKS, LIVE_REACH } from "@/lib/nota/live/packs"

const pub = join(process.cwd(), "public")
// Звук тут не розпаковується — лише заголовки.
const decoder: Decoder = { decode: () => new Float32Array(0) }
let bad = 0
for (const [program, lp] of Object.entries(LIVE_PACKS)) {
  if (lp.seats) {
    // Група складена з рядків цієї ж таблиці: межі її місць перевірено там, тут — чи не лишається між ними дірки.
    const seats = [...lp.seats].sort((x, y) => x.lo - y.lo)
    const own = seats.every((s) => LIVE_PACKS[s.program]?.url === s.url && LIVE_PACKS[s.program].lo === s.lo && LIVE_PACKS[s.program].hi === s.hi)
    let top = seats[0].hi
    let gap = 0
    for (const s of seats) {
      gap = Math.max(gap, s.lo - top - 1)
      top = Math.max(top, s.hi)
    }
    const ok = own && lp.lo === seats[0].lo && lp.hi === top && gap <= 2 * LIVE_REACH
    if (!ok) bad++
    console.log(`${ok ? "✓" : "✗"} ${program.padStart(4)} ${lp.inst.padEnd(11)} група ${lp.lo}–${lp.hi}: ${lp.seats.map((s) => `${LIVE_PACKS[s.program].inst} ×${s.pans.length}`).join(", ")}`)
    continue
  }
  const b = readFileSync(join(pub, lp.url))
  const pack = new Pack(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), decoder, new Blocks(), lp.url)
  // Межі — за всіма нотами пакета: рушій бере ноту з основного набору (prior 0), а коли там немає клавіші не далі
  // тону — з усіх нот (engine.ts, pick).
  // Щипкові (mode «pluck») — ті самі правила: клавіша струни й музикант удару (pluck.ts Pluck).
  const units: { p: number; prior: number; grp: string }[] = pack.plucks.length ? pack.plucks.map((u) => ({ p: u.p, prior: 0, grp: u.grp })) : pack.units
  const main = units.filter((u) => u.prior === 0).map((u) => u.p)
  const count = new Map<number, number>()
  for (const u of units) count.set(u.p, (count.get(u.p) ?? 0) + 1)
  const keys = [...count.keys()].sort((x, y) => x - y)
  const lo = keys[0]
  const hi = keys[keys.length - 1]
  let hole = 0
  for (let i = 1; i < keys.length; i++) hole = Math.max(hole, keys[i] - keys[i - 1] - 1)
  // Програма, що бере з пакета лише своїх «музикантів» (хор: groups), може мати ширші межі, ніж їхні ноти, — решту
  // доспівують сусідні партії того самого пакета; але не ширші за сам пакет і не вужчі за своїх.
  const own = lp.groups ? units.filter((u) => lp.groups!.includes(u.grp)).map((u) => u.p) : null
  const ok = own
    ? own.length > 0 && lp.lo >= lo && lp.hi <= hi && lp.lo <= Math.min(...own) && lp.hi >= Math.max(...own) && hole <= 2 * LIVE_REACH
    : lo === lp.lo && hi === lp.hi && hole <= 2 * LIVE_REACH
  if (!ok) bad++
  console.log(
    `${ok ? "✓" : "✗"} ${String(program).padStart(4)} ${lp.inst.padEnd(11)} у пакеті ${lo}–${hi}, у таблиці ${lp.lo}–${lp.hi}; нот ${units.length}` +
      (main.length && main.length < units.length ? ` (основний набір ${main.length}: ${Math.min(...main)}–${Math.max(...main)})` : "") +
      (own ? ` (свої — ${lp.groups!.join(", ")}: ${own.length} нот, ${Math.min(...own)}–${Math.max(...own)})` : "") +
      `, ` +
      `клавіш ${keys.length}, найбільша дірка ${hole}; на краях: ${lo} — ${count.get(lo)}, ${hi} — ${count.get(hi)}`,
  )
}
if (bad) {
  console.log(`розбіжностей: ${bad}`)
  process.exit(1)
}
