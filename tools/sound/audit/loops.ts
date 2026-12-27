// Де нота перестає бути записом: для кожної клавіші інструмента — довжина запису, початок і довжина петлі, і наскільки
// звук до петлі вже згас (26.12; власник: «используй высококачественные семплы настоящих инструментов … никаких
// исскуственных ситнтезирований»).
//
// Щипкова чи ударна нота (гітара, рояль, арфа) має згаснути сама. Якщо запис короткий, а далі банк крутить по колу
// кілька десятків мілісекунд під обвідною — це вже не запис, а «дотягнута» нота: тембр застигає. Скільки цього чути,
// залежить від рівня в точці петлі: −40 дБ — майже нічого, −10 дБ — більша частина довгої ноти.
//
//   node tools/scan-ts/run.mjs $PWD/tools/sound/audit/loops.ts <програма Nota | файл.sf3 банк:програма> [--all] [--vel 80]
// Без --all — підсумок і по одному рядку на октаву; з --all — кожна клавіша.
import { readFileSync } from "node:fs"
import { NOTA_OVERLAYS, instrumentRegister, bankOfProgram, baseProgram } from "../../../lib/nota/instruments"
// @ts-expect-error — без типів
import { BasicSoundBank, SoundBankLoader } from "spessasynth_core"

await BasicSoundBank.isSF3DecoderReady
const args = process.argv.slice(2)
const flag = (n: string) => args.includes(n)
const opt = (n: string, d: number) => (args.includes(n) ? Number(args[args.indexOf(n) + 1]) : d)
const vel = opt("--vel", 80)
const pos = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--vel")
const load = (p: string) => {
  const b = readFileSync(p)
  return SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
}
let preset: any
let low = 21
let high = 108
if (pos[0].endsWith(".sf3") || pos[0].endsWith(".sf2")) {
  const [bk, pr] = (pos[1] ?? "0:0").split(":").map(Number)
  preset = load(pos[0]).presets.find((x: any) => x.bankMSB === bk && x.program === pr)
  if (pos[2]) [low, high] = pos[2].split("-").map(Number)
} else {
  const program = Number(pos[0])
  const ov = (NOTA_OVERLAYS as { program: number; url: string; bank?: number }[]).find((o) => o.program === program)
  const file = ov ? `public${ov.url}` : "public/soundfonts/nota-gm-v1.sf3"
  const bk = ov ? bankOfProgram(program) - (ov.bank ?? 0) : 0
  preset = load(file).presets.find((x: any) => x.bankMSB === bk && x.program === (baseProgram(program) & 0x7f) && !x.isGMGSDrum)
  const reg = instrumentRegister(program)
  if (reg) [low, high] = [reg.low, reg.high]
  console.log(`${program}: ${file}, пресет ${bk}:${baseProgram(program) & 0x7f} «${preset?.name}», клавіші ${low}–${high}, сила ${vel}`)
}
if (!preset) throw new Error("пресет не знайдено")

const G = { startLoop: 2, endLoop: 3, startLoopCoarse: 45, endLoopCoarse: 50, holdVol: 35, decayVol: 36, sustainVol: 37, releaseVol: 38, sampleModes: 54, rootKey: 58 }
const audio = new WeakMap<object, Float32Array>()
const data = (s: any): Float32Array => (audio.has(s) ? audio.get(s)! : (audio.set(s, s.getAudioData()), audio.get(s)!))
const db = (d: Float32Array, a: number, n: number) => {
  let e = 0
  let c = 0
  for (let i = Math.max(0, a); i < Math.min(d.length, a + n); i++) (e += d[i] * d[i]), c++
  return c ? 10 * Math.log10(e / c + 1e-12) : -120
}
const sec = (tc: number) => 2 ** (tc / 1200)
type Row = { key: number; len: number; loop: boolean; at: number; ms: number; drop: number; tail: number; decay: number; sustain: number; root: number; name: string }
const rows: Row[] = []
for (let k = low; k <= high; k++) {
  const vs = preset.getVoiceParameters(k, vel)
  // найгучніший голос клавіші (у 12-струнних і дублях їх кілька)
  for (const v of vs.slice(0, 1)) {
    const g = v.generators
    const s = v.sample
    const d = data(s)
    const sr = s.sampleRate || 44100
    const w = Math.round(sr * 0.05)
    let pk = -120
    for (let i = 0; i < Math.min(d.length, sr * 0.6); i += w >> 1) pk = Math.max(pk, db(d, i, w))
    const loop = (g[G.sampleModes] & 1) === 1
    const ls = s.loopStart + g[G.startLoop] + g[G.startLoopCoarse] * 32768
    const le = s.loopEnd + g[G.endLoop] + g[G.endLoopCoarse] * 32768
    const end = loop ? le : d.length
    rows.push({
      key: k,
      len: end / sr,
      loop,
      at: ls / sr,
      ms: ((le - ls) / sr) * 1000,
      drop: loop ? db(d, ls, Math.max(le - ls, 64)) - pk : 0,
      tail: db(d, Math.max(0, end - w), w) - pk,
      decay: sec(g[G.decayVol]),
      sustain: g[G.sustainVol] / 10,
      root: g[G.rootKey] >= 0 ? g[G.rootKey] : s.originalKey,
      name: s.name,
    })
  }
}
const N = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
const nn = (k: number) => `${N[k % 12]}${Math.floor(k / 12) - 1}`
const line = (r: Row) =>
  `${nn(r.key).padEnd(4)} ${String(r.key).padStart(3)}  запис ${r.len.toFixed(2).padStart(5)} с  ${r.loop ? `петля з ${r.at.toFixed(2)} с, ${r.ms.toFixed(0).padStart(4)} мс, звук до неї згас на ${(-r.drop).toFixed(0).padStart(2)} дБ; далі обвідна: ${r.decay.toFixed(1)} с до −${r.sustain.toFixed(0)} дБ` : `без петлі, наприкінці запису −${(-r.tail).toFixed(0)} дБ`}  [${r.name}${r.root !== r.key ? `, зсув ${r.key - r.root}` : ""}]`
for (const r of rows) if (flag("--all") || (r.key - low) % 6 === 0) console.log(line(r))
const looped = rows.filter((r) => r.loop)
const med = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : NaN)
console.log(
  `\nклавіш ${rows.length}; з петлею ${looped.length} (${Math.round((100 * looped.length) / Math.max(1, rows.length))} %)` +
    (looped.length ? `; петля починається на ${med(looped.map((r) => r.at)).toFixed(2)} с (від ${Math.min(...looped.map((r) => r.at)).toFixed(2)} до ${Math.max(...looped.map((r) => r.at)).toFixed(2)}), довжина ${med(looped.map((r) => r.ms)).toFixed(0)} мс; звук до петлі згас на ${med(looped.map((r) => -r.drop)).toFixed(0)} дБ (від ${Math.min(...looped.map((r) => -r.drop)).toFixed(0)} до ${Math.max(...looped.map((r) => -r.drop)).toFixed(0)})` : "") +
    `; без петлі: запис ${med(rows.filter((r) => !r.loop).map((r) => r.len)).toFixed(1)} с, наприкінці −${med(rows.filter((r) => !r.loop).map((r) => -r.tail)).toFixed(0)} дБ`,
)
