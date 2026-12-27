// Що в кожному інструменті справжній запис, а що «домальовано» банком (26.12).
// Власник 26.12: «используй высококачественные семплы настоящих инструментов и они должны играть, никаких
// искусственных синтезирований» — і того ж дня: «ударные, гитары, фортепиано, рояль, пианино и другие (все инструменты)».
// Перевіряємо не на слух, а з самого банку — на кожній клавіші регістру й трьох силах удару (40, 80, 120):
//   записи     — скільки різних записаних нот на регістр і на скільки півтонів найдальша клавіша зсунута від свого
//                запису (0–1 — кожна нота своя; понад 3 — один запис тягнеться, тембр «пливе»);
//   шари       — скільки записів різної сили на клавіші (низ/середина/верх);
//   петля      — частка клавіш, де нота тягнеться петлею, і довжина петлі (мс): коротка петля (менша за ~300 мс) —
//                «заморожений» звук, якого живий інструмент не дає; довга — справжній відтинок гри по колу;
//   довжина    — скільки секунд запису до кінця петлі (чи до кінця запису): нота, що згасає сама (рояль, гітара),
//                має бути довгою без петлі;
//   LFO        — генератори банку, що хитають звук «з коду»: висоту (вібрато), гучність (тремоло), фільтр;
//                стовпчик каже, чи вони діють самі (щоразу) чи лише за колесом модуляції (CC 1);
//   обвідна    — обвідна модуляції на висоту чи фільтр (синтезаторний прийом);
//   фільтр     — зріз фільтра нижчий за відкритий (запис «притемнено» банком);
//   колесо     — чи програвач додає цьому інструментові вібрато колесом модуляції (таблиця VIBRATO, lib/nota/midi.ts).
//
//   node tools/scan-ts/run.mjs $PWD/tools/sound/audit/realness.ts [вихід.tsv] [--all]
// Без --all — лише звичайний звук кожного інструмента (варіанти «попередній…» пропускаємо) і набори ударних.
import { readFileSync, writeFileSync } from "node:fs"
import { INSTRUMENTS, NOTA_OVERLAYS, LEGACY_SOUNDS, instrumentRegister, bankOfProgram, baseProgram, kitOverlayProgram } from "../../../lib/nota/instruments"
import { DRUM_KITS } from "../../../lib/nota/drums"
import { VIBRATO } from "../../../lib/nota/midi"
import { livePack } from "../../../lib/nota/live/packs"
// @ts-expect-error — без типів
import { BasicSoundBank, SoundBankLoader } from "spessasynth_core"

const REPO = process.cwd() + "/"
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
// генератори SoundFont 2
const G = { modLfoToPitch: 5, vibLfoToPitch: 6, modEnvToPitch: 7, filterFc: 8, modLfoToFilter: 10, modEnvToFilter: 11, modLfoToVolume: 13, chorus: 15, reverb: 16, releaseVol: 38, sampleModes: 54, rootKey: 58 }

function presetOf(program: number): { p: any; src: string } {
  const bank = bankOfProgram(program)
  const prog = baseProgram(program) & 0x7f
  const ov = (NOTA_OVERLAYS as { program: number; url: string; bank?: number }[]).find((o) => o.program === program)
  if (ov) {
    const fb = bank - (ov.bank ?? 0)
    const p = load(`public${ov.url}`).presets.find((x: any) => x.bankMSB === fb && x.program === prog && !x.isGMGSDrum)
    if (p) return { p, src: ov.url.split("/").pop()! }
  }
  const presets = load(GM).presets
  const p = presets.find((x: any) => x.bankMSB === bank && x.program === prog && !x.isGMGSDrum) ?? presets.find((x: any) => x.bankMSB === 0 && x.program === prog && !x.isGMGSDrum)
  return { p, src: "nota-gm-v1.sf3 (загальний банк)" }
}
function kitOf(kit: number): { p: any; src: string } {
  const ov = (NOTA_OVERLAYS as { program: number; url: string }[]).find((o) => o.program === kitOverlayProgram(kit))
  if (ov) {
    const p = load(`public${ov.url}`).presets.find((x: any) => x.isGMGSDrum || x.bankMSB === 128 || x.bankLSB === 128) ?? load(`public${ov.url}`).presets[0]
    if (p) return { p, src: ov.url.split("/").pop()! }
  }
  const p = load(GM).presets.find((x: any) => x.isGMGSDrum && x.program === kit) ?? load(GM).presets.find((x: any) => x.isGMGSDrum)
  return { p, src: "nota-gm-v1.sf3 (загальний банк)" }
}

const ids = new WeakMap<object, number>()
let nextId = 0
const sid = (s: object) => (ids.has(s) ? ids.get(s)! : (ids.set(s, nextId++), nextId - 1))
const med = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0)

type Row = Record<string, string>
function measure(p: any, low: number, high: number, drum: boolean): Row {
  const roots = new Set<string>()
  let stretch = 0
  let keys = 0
  let looped = 0
  const loopMs: number[] = []
  const lenS: number[] = []
  const layers: number[] = []
  const flags = { vibP: 0, modP: 0, modV: 0, modF: 0, envP: 0, envF: 0, filt: 0, chorus: 0, reverb: 0 }
  const wheel = { pitch: 0, vol: 0, filt: 0 }
  let voicesSeen = 0
  for (let k = low; k <= high; k++) {
    const sigs = new Set<string>()
    let any = false
    for (const vel of [20, 40, 60, 80, 100, 120]) {
      const vs = p.getVoiceParameters(k, vel)
      if (!vs.length) continue
      any = true
      sigs.add(vs.map((x: any) => sid(x.sample)).sort((a: number, b: number) => a - b).join("|"))
      if (vel !== 80) continue
      let keyLoop = false
      for (const v of vs) {
        voicesSeen++
        const g = v.generators
        const root = g[G.rootKey] >= 0 ? g[G.rootKey] : v.sample.originalKey
        roots.add(`${v.sample.name}@${root}`)
        if (!drum) stretch = Math.max(stretch, Math.abs(k - root))
        const sr = v.sample.sampleRate || 44100
        if (g[G.sampleModes] & 1) {
          keyLoop = true
          loopMs.push(((v.sample.loopEnd - v.sample.loopStart) / sr) * 1000)
        }
        lenS.push(v.sample.loopEnd / sr)
        if (g[G.vibLfoToPitch]) flags.vibP++
        if (g[G.modLfoToPitch]) flags.modP++
        if (g[G.modLfoToVolume]) flags.modV++
        if (g[G.modLfoToFilter]) flags.modF++
        if (g[G.modEnvToPitch]) flags.envP++
        if (g[G.modEnvToFilter]) flags.envF++
        if (g[G.filterFc] < 13000) flags.filt++
        if (g[G.chorus] > 0) flags.chorus++
        if (g[G.reverb] > 0) flags.reverb++
        // модулятори: колесо модуляції (CC 1) → куди
        for (const m of v.modulators ?? []) {
          const src = m.primarySource ?? m.sourceEnum ?? m
          const isCC = src?.isCC ?? m.isCC
          const index = src?.index ?? m.sourceIndex
          if (!(isCC && index === 1) || !m.transformAmount) continue
          const d = m.destination
          if (d === G.vibLfoToPitch || d === G.modLfoToPitch) wheel.pitch++
          else if (d === G.modLfoToVolume) wheel.vol++
          else if (d === G.modLfoToFilter) wheel.filt++
        }
      }
      if (keyLoop) looped++
    }
    if (any) {
      keys++
      layers.push(sigs.size)
    }
  }
  const part = (n: number) => (voicesSeen ? Math.round((100 * n) / voicesSeen) : 0)
  const lfo = [flags.vibP ? `висота (віб.) ${part(flags.vibP)}%` : "", flags.modP ? `висота ${part(flags.modP)}%` : "", flags.modV ? `гучність ${part(flags.modV)}%` : "", flags.modF ? `фільтр ${part(flags.modF)}%` : ""].filter(Boolean).join(", ")
  // Колесо → висота є в кожному банку SoundFont (типовий модулятор, 50 центів): показуємо лише додане понад нього.
  const wheelTo = [wheel.vol ? "гучність" : "", wheel.filt ? "фільтр" : ""].filter(Boolean).join("+")
  return {
    keys: String(keys),
    notes: String(new Set([...roots].map((r) => r.split("@")[1])).size),
    samples: String(roots.size),
    stretch: String(stretch),
    layers: layers.length ? `${Math.min(...layers)}–${Math.max(...layers)} (типово ${med(layers)})` : "",
    loop: keys ? `${Math.round((100 * looped) / keys)}%` : "",
    loopMs: loopMs.length ? `${Math.round(Math.min(...loopMs))}–${Math.round(Math.max(...loopMs))} (типово ${Math.round(med(loopMs))})` : "",
    lenS: lenS.length ? `${Math.min(...lenS).toFixed(1)}–${Math.max(...lenS).toFixed(1)} (типово ${med(lenS).toFixed(1)})` : "",
    lfo,
    env: [flags.envP ? `висота ${part(flags.envP)}%` : "", flags.envF ? `фільтр ${part(flags.envF)}%` : ""].filter(Boolean).join(", "),
    filter: flags.filt ? `${part(flags.filt)}%` : "",
    fx: [flags.chorus ? `хорус ${part(flags.chorus)}%` : "", flags.reverb ? `реверб ${part(flags.reverb)}%` : ""].filter(Boolean).join(", "),
    wheelTo,
  }
}

const all = process.argv.includes("--all")
const out = process.argv.slice(2).find((a) => !a.startsWith("--"))
const head = ["програма", "назва", "група", "файл", "жива гра", "клавіш", "записаних нот", "записів", "найбільший зсув", "шари сили", "петля, клавіш", "петля, мс", "запис, с", "LFO банку (самі)", "обвідна модуляції", "фільтр", "ефекти банку", "колесо CC1 у банку →", "вібрато колесом (програвач)"]
const rows: string[][] = [head]
const seen = new Set<number>()
for (const inst of INSTRUMENTS) {
  const program = inst.program
  if (seen.has(program) || program >= 128000) continue
  seen.add(program)
  const variant = LEGACY_SOUNDS.some((v) => v.program === program) || /попередн|окремі ноти/.test(inst.label)
  if (variant && !all) continue
  const { p, src } = presetOf(program)
  if (!p) {
    rows.push([String(program), inst.label, inst.group, "немає пресета"])
    continue
  }
  const reg = instrumentRegister(program)
  const m = measure(p, reg.low, reg.high, false)
  const vib = VIBRATO[program] ?? (bankOfProgram(program) === 0 ? VIBRATO[baseProgram(program)] : undefined)
  rows.push([String(program), inst.label, inst.group, src, livePack(program) ? "так" : "", m.keys, m.notes, m.samples, m.stretch, m.layers, m.loop, m.loopMs, m.lenS, m.lfo, m.env, m.filter, m.fx, m.wheelTo, vib ? `±${vib.cents} ц` : ""])
}
for (const kit of DRUM_KITS) {
  const { p, src } = kitOf(kit.program)
  if (!p) continue
  const m = measure(p, 27, 100, true)
  rows.push([String(128000 + kit.program), kit.label, "Ударні", src, "", m.keys, m.notes, m.samples, "", m.layers, m.loop, m.loopMs, m.lenS, m.lfo, m.env, m.filter, m.fx, m.wheelTo, ""])
}
const tsv = rows.map((r) => r.join("\t")).join("\n") + "\n"
if (out) writeFileSync(out, tsv)
console.log(tsv)
