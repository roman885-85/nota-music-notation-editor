// Банк шматками (lib/nota/bank-part.ts) проти цілого: для кожного банку, яким грає програма, — випадкові ноти кожного
// пресета; з докачаних записів складається менший банк, і синтезатор має знайти в ньому для тих самих нот ті самі
// записи (байт у байт) з тими самими налаштуваннями й модуляторами. Докачується двома кроками — як у житті: пісня, потім
// ще одна. Мережі немає: замість сервера — файли public/ із відповіддю 206 на запит Range.
// Потім — ноти пресетів, яких у банках немає («банк 121» із MIDI GM2, труба для банку пісенника): замість них має
// прозвучати те саме, що й із цілими банками (standIn проти вибору самого синтезатора).
//   node tools/sound/live/run.mjs ../bank-part-check.ts [--notes 60] [--only <частина назви>] [--also <файл .sf2/.sf3>]…
//   (--also — банк поза public/, наприклад банки пісенника з /uploads/soundfonts сайту)
import { existsSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { BasicSoundBank, MIDIPatchTools, SoundBankLoader, type BasicPreset } from "spessasynth_core"
import { NOTA_BANKS, NOTA_OVERLAYS } from "@/lib/nota/instruments"
import { addNote, PartBank, presetKey, presetsOf, standIn, type SoundNotes } from "@/lib/nota/bank-part"
import { MAIN, SoundBanks } from "@/lib/nota/sound-banks"

const args = process.argv.slice(2)
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : d)
const NOTES = Number(opt("--notes", "60"))
const ONLY = opt("--only", "")
const pub = join(process.cwd(), "public")
const also = args.flatMap((a, i) => (args[i - 1] === "--also" ? [a] : []))
const pathOf = (url: string) => (existsSync(join(pub, url)) ? join(pub, url) : url)

let sent = 0
let asked = 0
globalThis.fetch = (async (url: string, init?: { headers?: Record<string, string> }) => {
  const b = readFileSync(pathOf(url))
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
const urls = [...new Set([NOTA_BANKS[0], ...NOTA_OVERLAYS.map((o) => o.url)])].filter((u) => u.includes(ONLY)).concat(also)
for (const url of urls) {
  const size = statSync(pathOf(url)).size
  const buf = readFileSync(pathOf(url))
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
// ── Пресети, яких немає ──

type Voice = { sample: unknown; generators: ArrayLike<number>; modulators: unknown }
const sameVoices = (a: Voice[], b: Voice[]) =>
  a.length === b.length &&
  a.every((x, i) => same(x.generators, b[i].generators) && JSON.stringify(x.modulators) === JSON.stringify(b[i].modulators) && same((x.sample as Sample).getRawData(true), (b[i].sample as Sample).getRawData(true)))
/** Список пресетів синтезатора з кількох банків — SoundBankManager.generatePresetList: повтори бере перший банк. */
function stack(banks: BasicSoundBank[]): BasicPreset[] {
  const out = new Map<string, BasicPreset>()
  for (const b of banks) for (const p of b.presets) if (!out.has(MIDIPatchTools.toMIDIString(p))) out.set(MIDIPatchTools.toMIDIString(p), p)
  return [...out.values()].sort(MIDIPatchTools.compare.bind(MIDIPatchTools))
}
const patchOf = (k: string) => {
  const [bank, program] = k.split(":").map(Number)
  return bank === 128 ? { bankMSB: 0, bankLSB: 0, program, isGMGSDrum: true } : { bankMSB: bank, bankLSB: 0, program, isGMGSDrum: false }
}
const parse = (path: string) => {
  const b = readFileSync(path)
  return SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
}
const over = (program: number) => NOTA_OVERLAYS.find((o) => o.program === program)!
let lostCases = 0
if (!ONLY)
  for (const main of [NOTA_BANKS[0], ...also]) {
    // Банки інструментів — як у програвача: труба, гобой, флейта, стандартний набір ударних.
    for (const files of [[], [over(56), over(68)], [over(73), over(128000)]]) {
      const whole = stack([...files.map((f) => parse(pathOf(f.url))), parse(pathOf(main))])
      const have = whole.map((p) => presetKey(p.bankMSB, p.program, p.isGMGSDrum))
      const lost = ["121:56", "121:0", "71:73", "0:15", "0:68", "8:40", "128:5", "128:0", "1:99", "0:56"].filter((k) => !have.includes(k))
      const notes: SoundNotes = new Map()
      for (const k of [...lost, "0:0", "0:73"]) for (let n = 0; n < 12; n++) addNote(notes, k, 36 + rnd(50), 1 + rnd(127))
      const put = new Map<string, BasicSoundBank>()
      const banks = new SoundBanks(async (bytes, id) => void put.set(id, SoundBankLoader.fromArrayBuffer(bytes)))
      sent = 0
      await banks.load([main], files, () => notes)
      const part = stack([...[...put].filter(([id]) => id !== MAIN).map(([, b]) => b), ...(put.has(MAIN) ? [put.get(MAIN)!] : [])])
      let wrong = 0
      for (const [k, own] of notes) {
        const [a, b] = [whole, part].map((list) => MIDIPatchTools.selectPatch(list as never, patchOf(k), "gm") as unknown as BasicPreset)
        const key = presetKey(a.bankMSB, a.program, a.isGMGSDrum)
        if (!have.includes(k) && standIn(have, k) !== key) wrong++
        for (const n of own) {
          lostCases++
          if (MIDIPatchTools.toMIDIString(a) !== MIDIPatchTools.toMIDIString(b) || !sameVoices(a.getVoiceParameters(n >> 7, n & 127) as never, b.getVoiceParameters(n >> 7, n & 127) as never)) wrong++
        }
      }
      if (wrong || banks.mainWhole) bad++
      console.log(`${main.slice(main.lastIndexOf("/") + 1).padEnd(24)} + ${files.length} банки: немає ${lost.join(" ")} — ${(sent / 1e6).toFixed(2)} МБ${banks.mainWhole ? "  УЗЯТО ЦІЛИЙ БАНК" : ""}${wrong ? `  НЕ ТЕ ${wrong}` : ""}`)
    }
  }
if (lostCases) console.log(`Замість пресетів, яких немає: нот звірено ${lostCases}`)
console.log(bad ? `Банків із помилками: ${bad}` : `Усе збіглося: банків ${urls.length}, нот звірено ${cases}`)
process.exit(bad ? 1 : 0)
