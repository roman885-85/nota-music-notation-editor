/**
 * На скільки нота кожного записаного інструмента ЗАПІЗНЮЄТЬСЯ — таблиця для «виконавця» (lib/nota/onset-lead.ts).
 *
 *   npx tsx scripts/nota-onset-table.mts            — виміряти файли з NOTA_OVERLAYS, які змінились (за розміром), і
 *                                                     переписати таблицю; решта рядків лишається з попередньої
 *   npx tsx scripts/nota-onset-table.mts --all      — виміряти все наново
 *   npx tsx scripts/nota-onset-table.mts --file steel — наново лише файли з цим словом у назві (кілька — через кому)
 *   npx tsx scripts/nota-onset-table.mts --print 73 — показати виміри одного пресета (банк × 1000 + програма)
 *
 * Окремо записана нота флейти, кларнета, хору, органа, смичкових починається з розгону — подих, смичок, труба
 * органа набирають звук 50–200 мс (у деяких нот — до 400). Рояль і гітара звучать за 10 мс. Програвач бере всі
 * ноти точно в долю — і духовий чи хор ВІДСТАЄ від рояля, а всередині партії ноти з повільнішим записом відстають
 * від сусідніх: ритм «пливе». Живий музикант це знає й бере подих (веде смичок) трохи раніше — нота ЗВУЧИТЬ у долю.
 * Тут міряється кожна клавіша кожного пресета кожного файлу (у межах записаних нот ± квінта): час від натискання до
 * половини сталої гучності (0,35–0,8 с), за трьох сил удару (50, 72, 100 — тихий, середній і гучний шари).
 * Випередження = цей час − 10 мс (стільки ж має рояль), округлене до 10 мс; менше 30 мс не чути — такі пресети в
 * таблицю не йдуть. Запис: рядок символів, один на клавішу (0–9, a–p → 0–250 мс).
 */
import { readFileSync, writeFileSync, statSync, existsSync } from "node:fs"
import { spawn } from "node:child_process"
// @ts-expect-error — без типів
import { BasicSoundBank, SoundBankLoader, SpessaSynthProcessor } from "spessasynth_core"
import { NOTA_OVERLAYS, DRUM_BANK } from "../lib/nota/instruments"

const SR = 44100
const VELS = [50, 72, 100]
const print = process.argv.includes("--print") ? Number(process.argv[process.argv.indexOf("--print") + 1]) : undefined
const all = process.argv.includes("--all")
/** --file steel — виміряти наново файли, у назві яких є це слово (хоч розмір і не змінився); кілька слів — через кому. */
const force = process.argv.includes("--file") ? process.argv[process.argv.indexOf("--file") + 1].split(",") : undefined
/** --measure <файл> — виміряти один файл і надрукувати рядки (так головний запуск міряє кілька файлів разом, 26.12). */
const only = process.argv.includes("--measure") ? process.argv[process.argv.indexOf("--measure") + 1] : undefined
await BasicSoundBank.isSF3DecoderReady

/** b — межі шарів сили удару пресета [останній тихий, останній середній], коли вони не 56 і 85 (записи Айови — 48 і 80). */
type Row = { k: number; v: string[]; b?: [number, number] }
const BOUNDS: [number, number] = [56, 85]
const table = new Map<number, Row>()
const files: Record<string, number> = {}
const presetsOf: Record<string, number[]> = {}
const code = (ms: number) => "0123456789abcdefghijklmnop"[Math.max(0, Math.min(25, Math.round(ms / 10)))]
/**
 * Пресети без випередження (15.12, перевірка за живим еталоном — tools/sound/audit/README.md): скрипка й альт v7
 * (загальний банк, GeneralUser GS). Ті самі ноти, що грали живі скрипалі й альтисти (TRIOS, PHENICX), без
 * випередження ближчі до них (0,142 → 0,133 і 0,158 → 0,137; ближче в 6 записах із 9 і в усіх 6). Віолончелі й
 * контрабасу v7 випередження допомагає (0,130 → 0,126; контрабас — нарівні, ближче в 3 записах із 4) — лишилось.
 */
// 26.12: ці записи стали варіантами (7040, 7041); звичайні скрипка й альт (живі записи TinySOL) — з випередженням.
const NO_LEAD = new Set([7040, 7041])

// Попередня таблиця: рядки файлів, що не змінились, беремо з неї.
let prev: { ONSET_FILES: Record<string, number>; ONSET_PRESETS: Record<string, number[]>; ONSET_TABLE: Record<number, Row> } | null = null
if (!all && print === undefined && existsSync("lib/nota/onset-lead.ts")) {
  try {
    prev = await import("../lib/nota/onset-lead")
  } catch {
    prev = null
  }
}

const byUrl = new Map<string, number>()
for (const o of NOTA_OVERLAYS) {
  if (o.program >= DRUM_BANK * 1000) continue
  if (!byUrl.has(o.url)) byUrl.set(o.url, o.bank ?? 0)
}
let measured = 0
const todo: string[] = []
for (const [url, offset] of byUrl) {
  if (only !== undefined && url !== only) continue
  const size = statSync(`public${url}`).size
  files[url] = size
  // Рядки файлу з попередньої таблиці — лише якщо їхні ключі відповідають теперішньому банку файлу. Файл, що став
  // варіантом (попередній запис — банк 104 і т. ін.), мав ключі звичайного звуку (40, 10040…) — і з ними переносився
  // далі, переписуючи рядки теперішнього інструмента (15.12: скрипка, альт, віолончель Айови грали з випередженням v4,
  // туба v4 — з випередженням v3). Такий файл міряється наново.
  const ids = prev?.ONSET_PRESETS?.[url]
  const fresh = !!ids && ids.every((id) => Math.floor(id / 1000) >= offset)
  if (only === undefined && prev && prev.ONSET_FILES[url] === size && ids && fresh && !force?.some((w) => url.includes(w))) {
    presetsOf[url] = ids
    // Рядок, уже знятий з іншого файлу (виміряного наново), не переписується.
    for (const id of ids) if (prev.ONSET_TABLE[id] && !table.has(id)) table.set(id, prev.ONSET_TABLE[id])
    continue
  }
  measured++
  presetsOf[url] = []
  if (only === undefined && print === undefined) {
    todo.push(url)
    continue
  }
  const b = readFileSync(`public${url}`)
  const bank = SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
  const s = new SpessaSynthProcessor(SR, { enableEventSystem: false })
  s.soundBankManager.addSoundBank(bank, "b")
  await s.processorInitialized
  s.setSystemParameter("reverbGain", 0)
  s.setSystemParameter("chorusGain", 0)
  for (const preset of bank.presets) {
    if (preset.isGMGSDrum) continue
    const id = (preset.bankMSB + offset) * 1000 + preset.program
    if (print !== undefined && print !== id) continue
    if (NO_LEAD.has(id)) continue
    let lo = 127
    let hi = 0
    let looped = false
    // Шари сили удару: різні діапазони velRange зон (три шари — свої межі; інакше — типові 56 і 85).
    const layers = new Map<number, number>()
    for (const pz of preset.zones)
      for (const z of pz.instrument.zones) {
        if (!z.sample) continue
        const vr = z.velRange ?? { min: 0, max: 127 }
        if (vr.min >= 0 && vr.max >= vr.min) layers.set(vr.min, Math.max(layers.get(vr.min) ?? 0, vr.max))
        // Межі — за записаними нотами (корені записів) ± квінта: крайні зони розтягнуто до країв клавіатури, там ніхто не грає.
        lo = Math.min(lo, Math.max(0, z.keyRange.min, z.sample.originalKey - 7))
        hi = Math.max(hi, Math.min(127, z.keyRange.max, z.sample.originalKey + 7))
        const mode = z.generators.find((g: { type: number; value: number }) => g.type === 54)?.value ?? pz.instrument.globalZone.generators.find((g: { type: number; value: number }) => g.type === 54)?.value ?? 0
        if (mode & 1) looped = true
      }
    // Щипкові й ударні (без петлі) звучать одразу — не міряємо.
    if (!looped || hi < lo) continue
    const mins = [...layers.keys()].sort((x, y) => x - y)
    const bounds: [number, number] = mins.length === 3 && mins[0] <= 1 ? [mins[1] - 1, mins[2] - 1] : BOUNDS
    // Сила удару для виміру — у своєму шарі: типові 50, 72, 100, якщо вони всередині шару, інакше біля межі.
    const vels = [Math.min(VELS[0], bounds[0]), Math.max(bounds[0] + 1, Math.min(VELS[1], bounds[1])), Math.max(VELS[2], bounds[1] + 1)]
    s.controllerChange(0, 0, preset.bankMSB)
    s.programChange(0, preset.program)
    const rows: number[][] = vels.map(() => [])
    for (let key = lo; key <= hi; key++) {
      vels.forEach((vel, vi) => {
        const n = Math.round(SR * 0.8)
        const L = new Float32Array(n)
        const R = new Float32Array(n)
        s.noteOn(0, key, vel)
        for (let i = 0; i < n; i += 128) s.process(L, R, i, Math.min(128, n - i))
        s.noteOff(0, key)
        s.controllerChange(0, 120, 0)
        // Вікно — 10 мс, для низьких нот — півтора періоду (інакше огинальна «дихає» в такт коливанню).
        const period = SR / (440 * 2 ** ((key - 69) / 12))
        const w = Math.round(Math.max(SR * 0.01, 1.5 * period))
        const hop = Math.round(SR * 0.005)
        const power = (a: number) => {
          let e = 0
          for (let i = a; i < a + w && i < n; i++) e += L[i] * L[i] + R[i] * R[i]
          return e / w
        }
        let hold = 0
        let cnt = 0
        for (let a = Math.round(SR * 0.35); a + w < n; a += hop) {
          hold += power(a)
          cnt++
        }
        hold /= Math.max(1, cnt)
        // Звук, що сам згасає (щипок, приглушення долонею, петля зі згасанням): «сталої» гучності немає — рівень на
        // 0,35–0,8 с набагато нижчий за удар. Такий звучить одразу: випередження 0.
        let peak = 0
        for (let a = 0; a + w < SR * 0.3; a += hop) peak = Math.max(peak, power(a))
        let t50 = 10
        if (hold > 1e-10 && hold >= 0.1 * peak)
          for (let a = 0; a + w < n; a += hop)
            if (power(a) >= 0.25 * hold) {
              // середина вікна
              t50 = ((a + w / 2) / SR) * 1000
              break
            }
        rows[vi].push(Math.max(0, Math.min(250, t50 - 10)))
      })
    }
    if (print === id) {
      console.log(`${url} пресет ${id}: клавіші ${lo}–${hi}`)
      console.log(`  шари сили удару: до ${bounds[0]}, до ${bounds[1]}, вище`)
      vels.forEach((v, vi) => console.log(`  сила ${v}: ${rows[vi].map((x) => Math.round(x)).join(" ")}`))
    }
    const worth = rows.some((r) => {
      const sorted = [...r].sort((x, y) => x - y)
      return sorted[Math.floor(sorted.length / 2)] >= 30 || sorted[Math.floor(sorted.length * 0.8)] >= 45
    })
    if (!worth) continue
    const strs = rows.map((r) => r.map(code).join(""))
    // Однакові шари — одним рядком.
    const v = strs[0] === strs[1] && strs[1] === strs[2] ? [strs[1]] : strs
    table.set(id, v.length > 1 && (bounds[0] !== BOUNDS[0] || bounds[1] !== BOUNDS[1]) ? { k: lo, v, b: bounds } : { k: lo, v })
    presetsOf[url].push(id)
  }
}
if (print !== undefined) process.exit(0)
if (only !== undefined) {
  writeFileSync(1, JSON.stringify(presetsOf[only].map((id) => [id, table.get(id)])))
  process.exit(0)
}
// Змінені файли — разом, по одному процесу на файл (не більше восьми одночасно).
const own = new Set<number>()
const measureFile = (url: string) =>
  new Promise<void>((ok, fail) => {
    const p = spawn(process.execPath, [process.argv[1], "--measure", url], { stdio: ["ignore", "pipe", "inherit"] })
    let text = ""
    p.stdout.on("data", (c) => (text += c))
    p.on("close", (c) => {
      if (c !== 0) return fail(new Error(`${url}: код ${c}`))
      for (const [id, row] of JSON.parse(text) as [number, Row][]) {
        // Той самий пресет у двох змінених файлах — рядок того, що перший у NOTA_OVERLAYS.
        if (!own.has(id) || !table.has(id)) table.set(id, row)
        own.add(id)
        presetsOf[url].push(id)
      }
      ok()
    })
  })
const queue = [...todo]
await Promise.all(Array.from({ length: 8 }, async () => { for (let u = queue.shift(); u; u = queue.shift()) await measureFile(u) }))

const ids = [...table.keys()].sort((a, b) => a - b)
const out = `// ЗГЕНЕРОВАНО scripts/nota-onset-table.mts — руками не правити. Опис — там само і в docs/nota/ЗАУВАЖЕННЯ.md (04.10).
//
// На скільки мілісекунд раніше «виконавець» бере ноту записаного інструмента, щоб вона ЗВУЧАЛА в долю: час до половини
// сталої гучності запису мінус 10 мс (стільки має рояль). Ключ — пресет (банк × 1000 + програма), k — перша клавіша,
// v — рядки по клавішах (символ 0–9, a–p → 0–250 мс): один — для всіх сил удару, три — тихий (до 56), середній
// (57–85), гучний (від 86) шари; b — інші межі шарів пресета (записи Айови: до 48, 49–80, від 81).

/** Розміри файлів банків, з яких знято таблицю: змінився файл — таблицю зняти наново (перевіряє check-nota-sound). */
export const ONSET_FILES: Record<string, number> = ${JSON.stringify(files, null, 2)}

/** Які пресети таблиці з якого файлу (щоб наступного разу міряти лише змінені файли). */
export const ONSET_PRESETS: Record<string, number[]> = ${JSON.stringify(presetsOf)}

export const ONSET_TABLE: Record<number, { k: number; v: string[]; b?: [number, number] }> = {
${ids.map((id) => `  ${id}: { k: ${table.get(id)!.k}, v: ${JSON.stringify(table.get(id)!.v)}${table.get(id)!.b ? `, b: ${JSON.stringify(table.get(id)!.b)}` : ""} },`).join("\n")}
}

/** Випередження ноти, мс: пресет каналу (банк × 1000 + програма), клавіша, сила удару. Немає в таблиці — 0. */
export function onsetLeadMs(preset: number, key: number, velocity: number): number {
  const row = ONSET_TABLE[preset]
  if (!row) return 0
  const [b1, b2] = row.b ?? [56, 85]
  const s = row.v.length === 1 ? row.v[0] : row.v[velocity <= b1 ? 0 : velocity <= b2 ? 1 : 2]
  const c = s.charCodeAt(Math.max(0, Math.min(s.length - 1, key - row.k)))
  return (c >= 97 ? c - 87 : c - 48) * 10
}
`
writeFileSync("lib/nota/onset-lead.ts", out)
console.log(`lib/nota/onset-lead.ts: пресетів ${ids.length}; файлів ${byUrl.size}, виміряно наново ${measured}; ${(out.length / 1024).toFixed(1)} КБ`)
for (const id of ids) {
  const r = table.get(id)!
  const vals = r.v[Math.min(1, r.v.length - 1)].split("").map((c) => (c.charCodeAt(0) >= 97 ? c.charCodeAt(0) - 87 : c.charCodeAt(0) - 48) * 10)
  const sorted = [...vals].sort((a, b) => a - b)
  console.log(`  ${String(id).padStart(6)}: медіана ${sorted[Math.floor(sorted.length / 2)]} мс, від ${sorted[0]} до ${sorted[sorted.length - 1]} (клавіші ${r.k}–${r.k + vals.length - 1}${r.v.length > 1 ? ", три шари" : ""})`)
}
