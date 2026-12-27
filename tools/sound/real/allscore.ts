// Партитура-перевірка: кожен інструмент, що їде в самій програмі (desktop/src/main/main.ts), грає по одній ноті, одна за
// одною. Разом з appcmp.py показує, що в зібраній програмі звучить саме той запис, який зібрано, а не загальний банк:
//   node tools/scan-ts/run.mjs $PWD/tools/sound/real/allscore.ts <all.nota> <plan.json>
//   node tools/sound/live/run.mjs doctest.ts <all.nota> <вихід> --sec 66                 (розрахунок без програми)
//   cd desktop && npm run build && node scripts/live-check.mjs <all.nota> <вихід> --sec 65      (у програмі)
//   python -I tools/sound/real/appcmp.py <вихід> <plan.json>
// Нота кожного інструмента звучить окремо від інших; живі рядки сюди не входять (їх звіряє tools/sound/live/appsync.py).
import { writeFileSync } from "node:fs"
import { parseNota, stringifyNota } from "@/lib/nota/nota-json"
import { NOTA_OVERLAYS, instrumentLabel, techniqueProgram } from "@/lib/nota/instruments"
import { notesProgram } from "@/lib/nota/live/packs"
import { toMidi } from "@/lib/nota/midi"

const [out, planPath] = process.argv.slice(2)
if (!out || !planPath) {
  console.error("allscore.ts <вихід.nota> <plan.json>")
  process.exit(2)
}
type Line = { program: number; n: string; txt?: string; art?: string[] }
/**
 * Програма, нота (звучання) і прийом. Живим інструментам — «окремі ноти» (9000+, 90000+), прийом або нота поза живими
 * записами (бас-кларнет, до другої октави): їх грає банк.
 */
const LINES: Line[] = [
  { program: 0, n: "C4" }, { program: 1, n: "E4" }, { program: 7000, n: "C4" }, { program: 7001, n: "E4" },
  { program: 2000, n: "G3" }, { program: 5000, n: "G3" }, { program: 3000, n: "D4" }, { program: 6000, n: "D4" },
  { program: 46, n: "A4" }, { program: 7046, n: "A4" },
  { program: 11, n: "F4" }, { program: 2011, n: "F4" }, { program: 3011, n: "C5" }, { program: 7011, n: "F4" },
  { program: 9, n: "G6" }, { program: 7009, n: "G6" }, { program: 14, n: "D5" }, { program: 7014, n: "D5" },
  { program: 32, n: "E2" }, { program: 7032, n: "E2" },
  { program: 40, n: "A4", txt: "pizz." }, { program: 41, n: "D4", txt: "pizz." }, { program: 42, n: "G2", txt: "pizz." }, { program: 43, n: "D2", txt: "pizz." },
  { program: 9040, n: "D5" }, { program: 9041, n: "A3" }, { program: 9042, n: "D3" }, { program: 9043, n: "G1" },
  { program: 9068, n: "A4" }, { program: 9069, n: "C4" }, { program: 9071, n: "G4" }, { program: 2071, n: "C5" }, { program: 9073, n: "D5" }, { program: 72, n: "A6" },
  { program: 9056, n: "C5" }, { program: 9057, n: "F3" }, { program: 9058, n: "C2" },
  { program: 92052, n: "A4" }, { program: 93052, n: "D3" }, { program: 9085, n: "C5" }, { program: 93085, n: "C3" },
  { program: 29, n: "A3" }, { program: 30, n: "D3" }, { program: 27, n: "E4" }, { program: 26, n: "G3" }, { program: 28, n: "C4" },
  { program: 29, n: "E3", art: ["palmMute"] }, { program: 33, n: "A1" },
  { program: 47, n: "D3" }, { program: 115, n: "B4" },
]
const rest = { d: "m", r: true }
// Останній такт порожній: гру спиняють у ньому, і остання нота встигає прозвучати.
const measures = Array.from({ length: Math.ceil(LINES.length / 2) + 1 }, (_, m) => ({
  ...(m === 0 ? { key: 0, mode: "major", time: "4/4" } : {}),
  s: LINES.map((l, i) => {
    if (i >> 1 !== m) return { v: [[rest]] }
    const note = { d: "2", n: [l.n], ...(l.txt ? { txt: l.txt } : {}), ...(l.art ? { art: l.art } : {}) }
    return { v: [i % 2 ? [{ d: "2", r: true }, note] : [note, { d: "2", r: true }]] }
  }),
}))
const doc = parseNota(
  JSON.stringify({
    nota: 1,
    meta: { title: "Перевірка звуків програми" },
    parts: LINES.map((l, i) => ({ id: `P${i + 1}`, name: `${i + 1}. ${l.program}`, abbr: `${i + 1}`, program: l.program, staves: [{ clef: /[0-3]$/.test(l.n) ? "F" : "G", voices: ["S"] }], sounds: 0 })),
    measures,
  }),
)
writeFileSync(out, stringifyNota(doc))
/** Файл програми; пресет прийому (22040) — у файлі свого інструмента. */
const file = (p: number) => {
  const q = notesProgram(p)
  return NOTA_OVERLAYS.find((o) => o.program === (q >= 20000 ? q % 1000 : q))?.url.replace("/soundfonts/", "") ?? "загальний банк"
}
/** Коли звучить нота кожного рядка, с від початку п'єси. */
const timeline = toMidi(doc, { humanize: true }).timeline
const at = LINES.map((_, i) => timeline.events.find((e) => e.line === i)?.start ?? -1)
writeFileSync(
  planPath,
  JSON.stringify(LINES.map((l, i) => ({ t: at[i], program: l.program, note: l.n, what: `${instrumentLabel(l.program)}${l.txt ? `, ${l.txt}` : ""}${l.art ? ", приглушення" : ""}`, file: file(l.txt ? (techniqueProgram(l.program, "pizz") ?? l.program) : l.program) })), null, 1),
)
console.log(`${out}: рядків ${LINES.length}, тактів ${measures.length}, ${timeline.duration.toFixed(1)} с`)
