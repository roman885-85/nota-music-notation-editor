// Ударні з висотою — литаври (програма 47) і дерев'яна коробочка (115) — із записів VCSL (Versilian Community
// Sample Library, CC0), окремим банком SF3, що догружається до основного.
//
//   node perc_bank.mjs <timpani|woodblock> <тека джерел> <out.sf3> [--quality 0.45] [--att дБ]
//
// (запускати з теки інструментів банків — там vorbis.mjs і його помічник; тека джерел — та сама, що в drum_kit.mjs:
// записи VCSL лежать у <тека джерел>/vcsl/…)
//
// Чим це відрізняється від попередніх банків (sfz_to_sf2.mjs): беруться ВСІ записи удару — кожен шар сили
// й обидва повтори того самого удару (повтори чергуються за силою удару: сусідні сили — різні записи, тож два удари
// поспіль не звучать однаковісінько), і запис лишається довгим — литавра дозвучує сама.
//
// Висота: «головний тон» кожного запису виміряно (литаври — найсильніша складова поблизу ноти за 0,2–1,2 с;
// коробочка — найсильніша складова удару) — клавіша запису з частками. Запис грає своєю висотою на найближчій
// клавіші й підстроюється до неї на частки півтону; сусідні клавіші — той самий запис, зсунутий як у будь-якому
// банку (для ударного це «той самий барабан, трохи інакше натягнутий» / «така сама коробочка іншого розміру»).
// Гучність: записи одного барабана зведено до однієї гучності удару (найгучніші 50 мс) — найбільшої, за якої жоден
// його запис не виходить за межу; барабани між собою зрівняно приглушенням (att барабана — за виміром kitlevel.ts
// --ch 0, «як чути»). Далі гучність іде за силою удару звичайним правилом SoundFont: шар сили міняє тембр удару,
// не гучність.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { BasicInstrument, BasicPreset, BasicSample, BasicSoundBank, GeneratorTypes as G, SampleTypes } from 'spessasynth_core'
import { encodeVorbis } from './vorbis.mjs'

const args = process.argv.slice(2)
const [setName, srcDir, outPath] = args
const opt = { quality: 0.45, att: null }
for (let i = 3; i < args.length; i++) opt[args[i].replace(/^--/, '')] = Number(args[++i])

const M = 'Membranophones/Struck Membranophones'
const I = 'Idiophones/Struck Idiophones'
const T1 = `${M}/Timpani 1`
const W = `${I}/Woodblock`
const VCSL_CREDIT = 'Versilian Community Sample Library (Versilian Studios), CC0 1.0'
/**
 * Набори: blocks — барабани (коробочки) за клавішами lo–hi; layers — шари сили удару від тихого до сильного,
 * у шарі — повтори того самого удару [назва запису без .wav, виміряний головний тон — клавіша з частками].
 * tops — верхня сила кожного шару; len — скільки секунд запису лишити; release — згасання після кінця ноти, с;
 * scale — на скільки центів зсуває висоту сусідня клавіша (типово 100 — півтон);
 * att — приглушення, дБ: гучність зведено до тієї, з якою інструмент звучав досі (tools/sound/live/banklevel.ts).
 */
const SETS = {
  // Литаври: 5 барабанів VCSL «Timpani 1» (ті самі записи, що були в nota-timpani-v3 з VSCO 2 CE, але всі три шари
  // й обидва повтори, і 7 с замість 3,5). Межі клавіш — посередині між сусідніми барабанами.
  timpani: {
    program: 47, name: 'Timpani', title: 'литаври', len: 7, release: 1.0, att: 0, tops: [55, 89, 127],
    blocks: [
      { lo: 0, hi: 44, dir: T1, att: 1.4, layers: [[['Timpani1_Hit_v2_rr1_Sum', 41.45], ['Timpani1_Hit_v2_rr2_Sum', 41.45]], [['Timpani1_Hit_v3_rr3_Sum', 41.48], ['Timpani1_Hit_v3_rr4_Sum', 41.5]], [['Timpani1_Hit_v4_rr1_Sum', 41.52], ['Timpani1_Hit_v4_rr2_Sum', 41.51]]] },
      { lo: 45, hi: 48, dir: T1, layers: [[['Timpani2_Hit_v2_rr1_Sum', 46.79], ['Timpani2_Hit_v2_rr2_Sum', 46.78]], [['Timpani2_Hit_v3_rr1_Sum', 46.81], ['Timpani2_Hit_v3_rr2_Sum', 46.82]], [['Timpani2_Hit_v4_rr1_Sum', 46.83], ['Timpani2_Hit_v4_rr2_Sum', 46.78]]] },
      { lo: 49, hi: 50, dir: T1, att: 2, layers: [[['Timpani3_Hit_v2_rr1_Sum', 49.45], ['Timpani3_Hit_v2_rr2_Sum', 49.47]], [['Timpani3_Hit_v3_rr1_Sum', 49.49], ['Timpani3_Hit_v3_rr2_Sum', 49.48]], [['Timpani3_Hit_v4_rr1_Sum', 49.55], ['Timpani3_Hit_v4_rr2_Sum', 49.53]]] },
      { lo: 51, hi: 53, dir: T1, layers: [[['Timpani4_Hit_v2_rr1_Sum', 52.47], ['Timpani4_Hit_v2_rr2_Sum', 52.42]], [['Timpani4_Hit_v3_rr1_Sum', 52.42], ['Timpani4_Hit_v3_rr2_Sum', 52.41]], [['Timpani4_Hit_v4_rr1_Sum', 52.48], ['Timpani4_Hit_v4_rr2_Sum', 52.49]]] },
      { lo: 54, hi: 127, dir: T1, layers: [[['Timpani5_Hit_v2_rr1_Sum', 54.53], ['Timpani5_Hit_v2_rr2_Sum', 54.62]], [['Timpani5_Hit_v3_rr1_Sum', 54.56], ['Timpani5_Hit_v3_rr2_Sum', 54.63]], [['Timpani5_Hit_v4_rr1_Sum', 54.63], ['Timpani5_Hit_v4_rr2_Sum', 54.61]]] },
    ],
  },
  // Дерев'яна коробочка: дві коробочки VCSL. Середня — чотири сили удару з повторами — звучить своєю висотою на
  // клавіші 71 (сі першої октави: середня лінійка скрипкового ключа, куди лягає партія ударного на одній лінійці);
  // мала (один запис) — своєю висотою на клавіші 96. Сусідні клавіші зсувають висоту на чверть тону (scale: 50),
  // як було в загальному банку: партія, записана на різних лінійках, звучить коробочками трохи різного розміру.
  woodblock: {
    program: 115, name: 'Wood Block', title: "дерев'яна коробочка", len: 1.0, release: 1.0, att: 0, scale: 50, tops: [50, 80, 108, 127],
    blocks: [
      { lo: 0, hi: 89, dir: W, layers: [[['wood_click_pp_rr1', 71], ['wood_click_pp_rr2', 71], ['wood_click_pp_rr3', 71]], [['wood_click_mp', 71]], [['wood_click_f_rr1', 71], ['wood_click_f_rr2', 71]], [['wood_click_ff', 71]]] },
      { lo: 90, hi: 127, dir: W, layers: [[['wood_click2_mp', 96]]] },
    ],
  },
}
const def = SETS[setName]
if (!def || !srcDir || !outPath) {
  console.error(`node perc_bank.mjs <${Object.keys(SETS).join('|')}> <тека джерел> <out.sf3> [--quality 0.45] [--att дБ]`)
  process.exit(1)
}

function readWav(file) {
  const b = fs.readFileSync(file)
  let at = 12
  let fmt = null
  let data = null
  while (at + 8 <= b.length) {
    const id = b.toString('latin1', at, at + 4)
    const size = b.readUInt32LE(at + 4)
    if (id === 'fmt ') fmt = { format: b.readUInt16LE(at + 8), channels: b.readUInt16LE(at + 10), rate: b.readUInt32LE(at + 12), bits: b.readUInt16LE(at + 22) }
    else if (id === 'data') data = b.subarray(at + 8, Math.min(b.length, at + 8 + size))
    at += 8 + size + (size & 1)
  }
  if (!fmt || !data) throw new Error(`не WAV: ${file}`)
  // WAVE_FORMAT_EXTENSIBLE: справжній формат — у підформаті (1 — цілі, 3 — дробові).
  if (fmt.format === 0xfffe) fmt.format = fmt.bits === 32 ? 3 : 1
  const bytes = fmt.bits / 8
  const frames = Math.floor(data.length / (bytes * fmt.channels))
  const ch = Array.from({ length: fmt.channels }, () => new Float32Array(frames))
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < fmt.channels; c++) {
      const o = (i * fmt.channels + c) * bytes
      ch[c][i] = fmt.format === 3 ? data.readFloatLE(o) : fmt.bits === 16 ? data.readInt16LE(o) / 32768 : fmt.bits === 24 ? (((data[o] | (data[o + 1] << 8) | (data[o + 2] << 16)) << 8) >> 8) / 8388608 : data.readInt32LE(o) / 2147483648
    }
  return { rate: fmt.rate, ch }
}
// Записи лежать у підтеках інструмента — шукаємо за назвою файлу.
const found = new Map()
const fileOf = (dir, name) => {
  const root = path.join(srcDir, 'vcsl', dir)
  if (!found.has(root)) {
    const index = new Map()
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(d, e.name))
        else if (e.name.toLowerCase().endsWith('.wav')) index.set(e.name.slice(0, -4), path.join(d, e.name))
      }
    }
    walk(root)
    found.set(root, index)
  }
  const file = found.get(root).get(name)
  if (!file) throw new Error(`немає запису ${name}.wav у ${root}`)
  return file
}
/** Найгучніші 50 мс запису (середнє каналів) — «гучність удару». */
const hitLevel = (w) => {
  const n = w.ch[0].length
  const win = Math.min(n, Math.round(0.05 * w.rate))
  let sum = 0
  let best = 0
  const sq = (i) => {
    let m = 0
    for (const x of w.ch) m += x[i]
    m /= w.ch.length
    return m * m
  }
  for (let i = 0; i < n; i++) {
    sum += sq(i)
    if (i >= win) sum -= sq(i - win)
    if (i >= win - 1) best = Math.max(best, sum / win)
  }
  return Math.sqrt(best)
}

await BasicSoundBank.isSF3DecoderReady
const bank = new BasicSoundBank()
const inst = new BasicInstrument()
inst.name = def.name
inst.globalZone.setGenerator(G.sampleModes, 0)
inst.globalZone.setGenerator(G.releaseVolEnv, Math.round(1200 * Math.log2(def.release)))
const att = opt.att ?? def.att
if (att) inst.globalZone.setGenerator(G.initialAttenuation, Math.round(att * 25))
if (def.scale != null) inst.globalZone.setGenerator(G.scaleTuning, def.scale)

// Усі записи: рівень удару й пік.
const loaded = new Map()
for (const b of def.blocks)
  for (const layer of b.layers)
    for (const [name] of layer) {
      const file = fileOf(b.dir, name)
      const w = readWav(file)
      let top = 0
      for (const x of w.ch) for (let i = 0; i < x.length; i++) top = Math.max(top, Math.abs(x[i]))
      loaded.set(file, { w, top, level: hitLevel(w) })
    }
const report = []
let serial = 0
let seconds = 0
for (const b of def.blocks) {
  const tones = b.layers.flatMap((layer) => layer.map(([, tone]) => tone)).sort((x, y) => x - y)
  const root = Math.round(tones[Math.floor(tones.length / 2)])
  // Спільна гучність удару барабана — найбільша, за якої жоден його запис не виходить за межу.
  const ref = Math.min(...b.layers.flatMap((layer) => layer.map(([name]) => loaded.get(fileOf(b.dir, name)))).map((r) => (0.95 * r.level) / r.top))
  const lifts = []
  const sampleOf = (name) => {
    const { w, top, level } = loaded.get(fileOf(b.dir, name))
    const norm = ref / level
    lifts.push(20 * Math.log10(norm))
    // Тиша перед ударом — геть (лишаємо 2 мс): удар має звучати точно на своєму місці.
    const edge = 0.02 * top
    let onset = 0
    while (onset < w.ch[0].length && w.ch.every((x) => Math.abs(x[onset]) < edge)) onset++
    onset = Math.max(0, onset - Math.round(0.002 * w.rate))
    const len = b.len ?? def.len
    const n = Math.min(w.ch[0].length - onset, Math.round(len * w.rate))
    const fade = Math.min(Math.round(n * 0.35), Math.round(2 * w.rate))
    const cut = (x) => {
      const y = new Float32Array(n)
      for (let i = 0; i < n; i++) y[i] = x[onset + i] * norm
      // Запис довший за потрібне — плавне загасання наприкінці; коротший — його власний кінець.
      if (x.length - onset > n) for (let i = 0; i < fade; i++) y[n - fade + i] *= Math.cos((Math.PI / 2) * (i / fade)) ** 2
      return y
    }
    const id = ++serial
    const mk = (x, type, suffix) => {
      const smp = new BasicSample(`${def.name.slice(0, 12)} ${root} ${id}${suffix}`.slice(0, 20), w.rate, root, 0, type, 0, 0)
      smp.setAudioData(cut(x), w.rate)
      bank.addSamples(smp)
      return smp
    }
    let pair
    if (w.ch.length > 1) {
      pair = [mk(w.ch[0], SampleTypes.leftSample, 'L'), mk(w.ch[1], SampleTypes.rightSample, 'R')]
      pair[0].setLinkedSample(pair[1], SampleTypes.leftSample)
    } else pair = [mk(w.ch[0], SampleTypes.monoSample, '')]
    seconds += n / w.rate
    return pair
  }
  let lo = 0
  b.layers.forEach((layer, at) => {
    const hi = def.tops[at + (def.tops.length - b.layers.length)]
    const list = layer.map(([name, tone]) => ({ pair: sampleOf(name), cents: Math.round((root - tone) * 100) }))
    const zone = ({ pair, cents }, vlo, vhi) =>
      pair.forEach((smp, side) => {
        const z = inst.createZone(smp)
        z.keyRange = { min: b.lo, max: b.hi }
        z.velRange = { min: vlo, max: vhi }
        z.setGenerator(G.overridingRootKey, root)
        if (cents) z.setGenerator(G.fineTune, cents)
        if (pair.length > 1) z.setGenerator(G.pan, side ? 500 : -500)
        if (b.att) z.setGenerator(G.initialAttenuation, Math.round(b.att * 25))
      })
    // Один запис — одна зона на весь шар; кілька — чергуються за силою удару (сусідні сили — різні записи).
    if (list.length === 1) zone(list[0], lo, hi)
    else for (let v = lo; v <= hi; v++) zone(list[v % list.length], v, v)
    lo = hi + 1
  })
  const most = Math.max(...b.layers.map((layer) => layer.length))
  report.push(`${b.lo}–${b.hi}←${root} (шарів ${b.layers.length}${most > 1 ? `×${most}` : ''}, записи ${lifts.map((d) => (d >= 0 ? '+' : '') + d.toFixed(0)).join('/')} дБ)`)
}
bank.addInstruments(inst)
const preset = new BasicPreset(bank)
preset.name = def.name.slice(0, 20)
preset.program = def.program
preset.bankMSB = 0
preset.bankLSB = 0
preset.createZone(inst)
bank.addPresets(preset)
bank.flush()
for (const smp of bank.samples) await smp.compressSample((audio, sr) => encodeVorbis(audio, sr, opt.quality))
bank.soundBankInfo.name = `Nota — ${def.title}`
bank.soundBankInfo.copyright = VCSL_CREDIT
bank.soundBankInfo.comment = `${VCSL_CREDIT}\nAssembled for Nota (tools/sound/drums/perc_bank.mjs ${setName}).`
bank.soundBankInfo.version = { major: 3, minor: 0 }
const bin = bank.writeSF2({ software: 'spessasynth_core perc_bank.mjs', writeDefaultModulators: true, writeExtendedLimits: true })
fs.writeFileSync(outPath, new Uint8Array(bin))
console.log(report.join('\n'))
console.log(`${outPath}: ${(bin.byteLength / 1048576).toFixed(2)} МБ; програма ${def.program} «${def.name}»; записів ${bank.samples.length} (${seconds.toFixed(0)} с), зон ${inst.zones.length}`)
