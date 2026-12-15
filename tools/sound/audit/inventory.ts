// Перелік інструментів: з чого кожен звучить, скільки в нього шарів сили удару й скільки нот записано (15.12).
// Власник 15.12: «Перепроверь все инструменты на достаточное количество слоев и качество». Не на слух, а з самого банку:
//   шари — скільки різних записів по черзі звучить на одній клавіші від сили 1 до 127 (середина регістру й краї);
//   записані ноти — скільки різних записів (за висотою запису) на весь регістр інструмента і на скільки півтонів
//   найдальша клавіша зсунута від свого запису (0–1 — кожна нота своя; 4–6 — один запис тягнеться на пів октави, тембр
//   «пливе»: Манчжурія низьких нот, «бляшаний» верх);
//   петля — чи довга нота тягнеться (а не обривається, коли запис скінчився).
//
//   node tools/scan-ts/run.mjs $PWD/tools/sound/audit/inventory.ts [вихід.tsv]
import { readFileSync, writeFileSync } from "node:fs"
import { INSTRUMENTS, NOTA_OVERLAYS, LEGACY_SOUNDS, TECHNIQUES, LEGATO_TWIN, instrumentRegister, bankOfProgram, baseProgram, isLiveInstrument } from "../../../lib/nota/instruments"
// @ts-expect-error — без типів
import { BasicSoundBank, SoundBankLoader } from "spessasynth_core"

const REPO = process.cwd() + "/" // запуск — із кореня сховища (run.mjs збирає скрипт у тимчасову теку)
await BasicSoundBank.isSF3DecoderReady
const cache = new Map<string, any>()
const load = (p: string) => {
  if (!cache.has(p)) {
    const b = readFileSync(REPO + p)
    cache.set(p, SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)))
  }
  return cache.get(p)
}
const GM = "public/soundfonts/nota-gm-v1.sf3"
const SAMPLE_MODES = 54
const ROOT_KEY = 58

function presetOf(program: number): { p: any; src: string } {
  const bank = bankOfProgram(program)
  const prog = baseProgram(program) & 0x7f
  const ov = (NOTA_OVERLAYS as { program: number; url: string; bank?: number }[]).find((o) => o.program === program)
  if (ov) {
    const fb = bank - (ov.bank ?? 0)
    const p = load(`public${ov.url}`).presets.find((x: any) => x.bankMSB === fb && x.program === prog && !x.isGMGSDrum)
    if (p) return { p, src: `${ov.url.split("/").pop()} ${fb}:${prog}` }
  }
  const presets = load(GM).presets
  const p = presets.find((x: any) => x.bankMSB === bank && x.program === prog && !x.isGMGSDrum) ?? presets.find((x: any) => x.bankMSB === 0 && x.program === prog && !x.isGMGSDrum)
  return { p, src: `nota-gm-v1.sf3 ${p?.bankMSB}:${prog}` }
}

/** Свій номер кожного запису: у банках Айови три шари однієї ноти — три записи з ОДНАКОВОЮ назвою. */
const ids = new WeakMap<object, number>()
let nextId = 0
const sampleId = (sample: object) => {
  if (!ids.has(sample)) ids.set(sample, nextId++)
  return ids.get(sample)!
}

/** Шари на клавіші: скільки разів від сили 1 до 127 змінюється набір записів, що звучить; межі — сили, де змінюється. */
function layersAt(p: any, key: number): { n: number; bounds: number[] } {
  let prev: string | null = null
  let n = 0
  const bounds: number[] = []
  for (let v = 1; v <= 127; v++) {
    const sig = p.getVoiceParameters(key, v).map((x: any) => sampleId(x.sample)).sort((a: number, b: number) => a - b).join("|")
    if (sig === prev) continue
    if (sig) {
      n++
      if (prev !== null) bounds.push(v)
    }
    prev = sig
  }
  return { n, bounds }
}

const rows: string[][] = [["програма", "назва", "група", "вид", "звідки", "шари (низ/середина/верх)", "межі шарів (середина)", "записів на регістр", "регістр", "найбільший зсув, пт", "петля", "прийоми", "двійник"]]
const seen = new Set<number>()
for (const inst of INSTRUMENTS) {
  const program = inst.program
  if (seen.has(program) || program >= 128000) continue
  seen.add(program)
  const { p, src } = presetOf(program)
  if (!p) {
    rows.push([String(program), inst.label, inst.group, "?", "немає пресета"])
    continue
  }
  const reg = instrumentRegister(program)
  const mid = layersAt(p, reg.root)
  const lo = layersAt(p, Math.min(reg.low + 2, reg.root))
  const hi = layersAt(p, Math.max(reg.high - 2, reg.root))
  const roots = new Set<string>()
  let stretch = 0
  let looped = 0
  let keys = 0
  for (let k = reg.low; k <= reg.high; k++) {
    const vs = p.getVoiceParameters(k, 80)
    if (!vs.length) continue
    keys++
    for (const v of vs) {
      const root = v.generators[ROOT_KEY] >= 0 ? v.generators[ROOT_KEY] : v.sample.originalKey
      roots.add(`${v.sample.name}@${root}`)
      stretch = Math.max(stretch, Math.abs(k - root))
      if (v.generators[SAMPLE_MODES] & 1) looped++
    }
  }
  const legacy = LEGACY_SOUNDS.some((v) => v.program === program)
  const kind = legacy || /попередн/.test(inst.label) ? "варіант" : isLiveInstrument(program) ? "запис" : "загальний банк"
  const distinctNotes = new Set([...roots].map((r) => r.split("@")[1])).size
  rows.push([
    String(program),
    inst.label,
    inst.group,
    kind,
    src,
    `${lo.n}/${mid.n}/${hi.n}`,
    mid.bounds.join(","),
    String(distinctNotes),
    `${reg.low}–${reg.high} (${keys} кл.)`,
    String(stretch),
    looped ? "так" : "ні",
    Object.keys((TECHNIQUES as Record<number, object>)[program] ?? {}).join(","),
    LEGATO_TWIN[program] !== undefined ? "так" : "",
  ])
}
const tsv = rows.map((r) => r.join("\t")).join("\n") + "\n"
if (process.argv[2]) writeFileSync(process.argv[2], tsv)
console.log(tsv)
