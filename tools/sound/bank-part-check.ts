// Банк шматками (lib/nota/bank-part.ts) проти цілого: для кожного банку, яким грає програма, — випадкові ноти кожного
// пресета; з докачаних записів складається менший банк, і синтезатор має знайти в ньому для тих самих нот ті самі
// записи (байт у байт) з тими самими налаштуваннями й модуляторами. Докачується двома кроками — як у житті: пісня, потім
// ще одна. Мережі немає: замість сервера — файли public/ із відповіддю 206 на запит Range.
//   node tools/sound/live/run.mjs ../bank-part-check.ts [--notes 60] [--only <частина назви>]
import { readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { BasicSoundBank, SoundBankLoader } from "spessasynth_core"
import { NOTA_BANKS, NOTA_OVERLAYS } from "@/lib/nota/instruments"
import { addNote, PartBank, presetKey, presetsOf, type SoundNotes } from "@/lib/nota/bank-part"

const args = process.argv.slice(2)
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : d)
const NOTES = Number(opt("--notes", "60"))
const ONLY = opt("--only", "")
const pub = join(process.cwd(), "public")

let sent = 0
let asked = 0
globalThis.fetch = (async (url: string, init?: { headers?: Record<string, string> }) => {
  const b = readFileSync(join(pub, url))
  const m = /bytes=(\d+)-(\d+)/.exec(init?.headers?.Range ?? "")
  asked++
  if (!m) {
    sent += b.length
    return new Response(new Uint8Array(b))
  }
  const part = b.subarray(Number(m[1]), Math.min(b.length, Number(m[2]) + 1))
  sent += part.length
  return new Response(new Uint8Array(part), { status: 206, headers: { "content-range": `bytes ${m[1]}-${Number(m[1]) + part.length - 1}/${b.length}`, etag: `W/"${b.length}"` } })
}) as typeof fetch

let seed = 7
const rnd = (n: number) => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff
  return Math.floor((seed / 0x80000000) * n)
}
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.prototype.every.call(a, (x: number, i: number) => x === b[i])
type Sample = { name: string; sampleRate: number; originalKey: number; pitchCorrection: number; loopStart: number; loopEnd: number; sampleType: number; getRawData(v: boolean): Uint8Array }

await BasicSoundBank.isSF3DecoderReady
let bad = 0
let cases = 0
const urls = [...new Set([NOTA_BANKS[0], ...NOTA_OVERLAYS.map((o) => o.url)])].filter((u) => u.includes(ONLY))
for (const url of urls) {
  const size = statSync(join(pub, url)).size
  const buf = readFileSync(join(pub, url))
  const full = SoundBankLoader.fromArrayBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
  sent = 0
  asked = 0
  const part = await PartBank.open(url)
  const name = url.slice(url.lastIndexOf("/") + 1).padEnd(32)
  if (part instanceof ArrayBuffer) {
    const ok = same(new Uint8Array(part), buf)
    if (!ok) bad++
    console.log(`${name} ${(size / 1e6).toFixed(1).padStart(5)} МБ — цілим${ok ? "" : "  БАЙТИ НЕ ТІ"}`)
    continue
  }
  const presets = full.presets
  const keys = (l: string[]) => [...l].sort().join(" ")
  if (keys(part.keys) !== keys(presets.map((p) => presetKey(p.bankMSB, p.program, p.isGMGSDrum))) || keys(part.keys) !== keys(presetsOf(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer))) bad++
  // Ноти двох «пісень»: друга докачує своє до вже наявного.
  const songs: { notes: SoundNotes; list: { p: number; k: number; v: number }[] }[] = [0, 1].map(() => {
    const notes: SoundNotes = new Map()
    const list: { p: number; k: number; v: number }[] = []
    presets.forEach((p, i) => {
      if (rnd(3) === 0 && presets.length > 1) return // цього пресета в пісні немає
      for (let n = 0; n < NOTES / 2; n++) {
        const k = rnd(128)
        const v = 1 + rnd(127)
        addNote(notes, presetKey(p.bankMSB, p.program, p.isGMGSDrum), k, v)
        list.push({ p: i, k, v })
      }
    })
    return { notes, list }
  })
  let wrong = 0
  const seen: { p: number; k: number; v: number }[] = []
  let small = 0
  for (const s of songs) {
    const before = part.version
    const had = part.enough(s.notes, before)
    await part.load(s.notes)
    seen.push(...s.list)
    if (part.missing(s.notes) !== 0 || !part.enough(s.notes, part.version) || part.enough(s.notes, before) !== had) wrong++
    const built = part.build()
    small = built.byteLength
    const got = SoundBankLoader.fromArrayBuffer(built)
    for (const { p, k, v } of seen) {
      const f = presets[p]
      const g = got.presets.find((x) => x.bankMSB === f.bankMSB && x.bankLSB === f.bankLSB && x.program === f.program && x.isGMGSDrum === f.isGMGSDrum)
      cases++
      const a = f.getVoiceParameters(k, v)
      const b = g?.getVoiceParameters(k, v)
      const ok =
        b !== undefined &&
        a.length === b.length &&
        a.every((x, i) => {
          const s0 = x.sample as unknown as Sample
          const s1 = b[i].sample as unknown as Sample
          return (
            same(x.generators, b[i].generators) &&
            JSON.stringify(x.modulators) === JSON.stringify(b[i].modulators) &&
            s0.name === s1.name && s0.sampleRate === s1.sampleRate && s0.originalKey === s1.originalKey && s0.pitchCorrection === s1.pitchCorrection &&
            s0.loopStart === s1.loopStart && s0.loopEnd === s1.loopEnd && same(s0.getRawData(true), s1.getRawData(true))
          )
        })
      if (!ok) wrong++
    }
  }
  if (wrong) bad++
  console.log(`${name} ${(size / 1e6).toFixed(1).padStart(5)} МБ, пресетів ${String(presets.length).padStart(3)}: докачано ${(sent / 1e6).toFixed(2).padStart(6)} МБ за ${String(asked).padStart(3)} запитів, банк ${(small / 1e6).toFixed(2)} МБ${wrong ? `  НЕ ЗБІГЛОСЬ ${wrong}` : ""}`)
}
console.log(bad ? `Банків із помилками: ${bad}` : `Усе збіглося: банків ${urls.length}, нот звірено ${cases}`)
process.exit(bad ? 1 : 0)
