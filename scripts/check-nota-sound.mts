// Перевірка звучання нот (запускати після правок lib/nota/midi*.ts, instruments.ts, імпортів):
//   npx tsx scripts/check-nota-sound.mts
//
// Що звучить, а не що записано: контрабас і бас-гітари пишуться октавою вище, ніж
// звучать (NotaPart.sounds, типово defaultSounds), а в MIDI і MuseScore висоти — уже
// звучання, тож там партія «звучить як записано». Проба інструмента й демонстрація —
// у власному регістрі інструмента; проба нот при введенні — звучання, як у програвачі.
import { importMidi, parseMidi, soundsAsWritten } from "../lib/nota/midi-import"
import { importMscx } from "../lib/nota/musescore-import"
import { importMei } from "../lib/nota/mei-import"
import { importNwcText } from "../lib/nota/nwc-import"
import { importMusicXml } from "../lib/nota/musicxml-import"
import { toMusicXml } from "../lib/nota/musicxml-export"
import { toMidi, previewKeys, phraseHint, pedalChoice, soundLines, chosenProgram, staffTechniques, versePlan, playOrder, chordsPlayable, CHORD_LINE } from "../lib/nota/midi"
import { parseChord, voiceChord } from "../lib/nota/chord-play"
import { navigationOf, directionsOf, wordTempo } from "../lib/nota/directions"
import { repairNavigation } from "../lib/nota/nav-repair"
import library from "../tools/library/library.json"
import { NOTA_OVERLAYS, defaultSounds, soundVersion, GUITAR_STRINGS, LEGATO_TWIN, TECHNIQUES, techniqueProgram, techniqueChannelPrograms, guitarChannelPrograms, kitOverlayProgram, instrumentPhrase, demoVoices, instrumentRegister, INSTRUMENTS, isLiveInstrument, isPreviousSound, soundPackOf, choirSection, voiceSection, bankOfProgram, baseProgram, clefForProgram, FEMALE_CHOIR, MALE_CHOIR, MALE_VOICE, PREVIOUS_FEMALE_CHOIR, PREVIOUS_MALE_CHOIR } from "../lib/nota/instruments"
import { bowedByName, lineChannels } from "../lib/nota/instruments"
import type { Target } from "../lib/nota/live/engine"
import { LIVE_PACKS, LIVE_REACH, notesProgram, notesVariant, packUrls } from "../lib/nota/live/packs"
import { auditionVoices, lineSpecs } from "../lib/nota/live/seats"
import { pedalInstrument } from "../lib/nota/perform"
import { parsePitch, midiOf } from "../lib/nota/music"
import { drumKey, drumPos, drumsOfKit, kitKey, rollKey, DRUM_KITS, HAND_KIT, LEGACY_KIT, LEGACY_ORCHESTRA_KIT, ORCHESTRA_KIT, RECORDED_KITS } from "../lib/nota/drums"
import { PreviewPlayer, tryNotes, demoNotes, kitNotes, KIT_CHANNEL, TRY_CHANNEL, type PreviewSynth } from "../lib/nota/preview-notes"
import { addPart, setPart, setPartKit, enterDrum, toggleDrum, newScore, explicitSounds, setHairpin } from "../lib/nota/edit"
import { parseNota, stringifyNota } from "../lib/nota/nota-json"
import type { Articulation, FermataKind, NotaDoc, NotaEvent, NotaMeasure, NotaPart, NoteEvent } from "../lib/nota/types"
import { settleGraces } from "../lib/nota/types"
import { toMei } from "../lib/nota/mei"
import { tabKey, tabPositions } from "../lib/nota/guitar"
import { eventId, hairpinSpans } from "../lib/nota/score"
import { existsSync } from "node:fs"

/**
 * Записів у git немає — вони в бібліотеці (tools/library): у щойно клонованому репозиторії спершу завантажте їх
 * (node tools/library/fetch.mjs). Попередніх записів на вибір може й не бути — тоді їхній вміст тут пропускаємо; бракує
 * лише частини — файли загубились, і перевірки це скажуть.
 */
const own = new Set(library.items.filter((i) => !("previous" in i)).flatMap((i) => i.files.map((f) => `/soundfonts/${f.name}`)))
const previous = [...new Set(NOTA_OVERLAYS.map((o) => o.url))].filter((url) => !own.has(url))
const fresh = !previous.some((url) => existsSync(`public${url}`))
const notHere = (url: string) => fresh && !own.has(url) && !existsSync(`public${url}`)
if (fresh) console.log(`Свіжа копія: ${previous.length} попередніх записів тут немає — їхній вміст не перевірено.`)

let failed = 0
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got)
  const w = JSON.stringify(want)
  if (g === w) console.log(`✓ ${name}: ${g}`)
  else {
    failed++
    console.log(`✗ ${name}\n    є:    ${g}\n    треба: ${w}`)
  }
}

/** Клавіші нот, що звучать у зібраному toMidi, по порядку. */
function sounding(doc: NotaDoc): number[] {
  return parseMidi(toMidi(doc, { humanize: false }).bytes).notes.sort((a, b) => a.start - b.start || a.key - b.key).map((n) => n.key)
}

/** MIDI-файл (формат 0, 480 на чверть): програма й ноти чвертями на 1-му каналі. */
function smf(program: number, keys: number[]): Uint8Array {
  const ev: number[] = [0x00, 0xc0, program]
  for (const k of keys) ev.push(0x00, 0x90, k, 80, 0x83, 0x60, 0x80, k, 0) // 480 тіків = 0x83 0x60
  ev.push(0x00, 0xff, 0x2f, 0x00)
  const len = ev.length
  return new Uint8Array([
    ...[0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0],
    ...[0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255],
    ...ev,
  ])
}

/** Партитура з однієї партії: ноти чвертями в тактах 4/4. */
function oneStaff(part: Omit<NotaPart, "id" | "name" | "staves">, clef: "G" | "F", notes: string[]): NotaDoc {
  const measures: NotaMeasure[] = []
  for (let i = 0; i < notes.length; i += 4) {
    const bar: NotaEvent[] = notes.slice(i, i + 4).map((n) => ({ d: "4", n: [n] }))
    while (bar.length < 4) bar.push({ d: "4", r: true })
    measures.push({ ...(i === 0 ? { key: 0, time: "4/4" } : {}), s: [{ v: [bar] }] })
  }
  return { nota: 1, meta: { title: "т" }, parts: [{ id: "P1", name: "", ...part, staves: [{ clef }] }], measures }
}

// ── (a) MIDI: висоти — звучання, партія не зсувається вдруге ────────────────────
const bassLine = [28, 33, 40, 45]
const fromMidi = importMidi(smf(33, bassLine), { title: "бас" })
check("MIDI → Nota: партія бас-гітари «звучить як записано»", fromMidi.parts.map((p) => [p.program, p.sounds]), [[33, 0]])
check("MIDI → Nota → MIDI: бас 28 33 40 45 звучить як у файлі", sounding(fromMidi), bassLine)
for (const program of [32, 34, 43]) check(`MIDI → Nota → MIDI, програма ${program}`, sounding(importMidi(smf(program, bassLine))), bassLine)

// Твори з MIDI, збережені на сайті до правки: у партій немає sounds.
const oldDoc: NotaDoc = { ...fromMidi, parts: fromMidi.parts.map(({ sounds: _s, concert: _c, ...p }) => p) }
check("старий твір з MIDI без правки грав на октаву нижче (E0 = 16)", sounding(oldDoc), [16, 21, 28, 33])
const fixed = soundsAsWritten(oldDoc)
check("старий твір з MIDI після soundsAsWritten (як читає сайт)", sounding(fixed), bassLine)
check("soundsAsWritten не чіпає явно задане", soundsAsWritten({ ...fromMidi, parts: [{ ...fromMidi.parts[0], sounds: -1 }] }).parts[0].sounds, -1)
check("soundsAsWritten не чіпає ударні", soundsAsWritten(oneStaff({ kit: true, program: 0 }, "G", ["C5"])).parts[0].sounds, undefined)
// Явний 0 переживає MusicXML туди й назад (контрабас без <transpose> → sounds: 0).
check("MIDI → MusicXML → Nota: sounds 0 лишається", importMusicXml(toMusicXml(fromMidi)).parts.map((p) => p.sounds), [0])

// ── (b) Ноти, набрані вручну: контрабас пишеться октавою вище, ніж звучить ─────────
const cb = oneStaff({ program: 43 }, "F", ["C3"])
check("контрабас, записано C3 → звучить C2 (36)", sounding(cb), [36])
check("контрабас «звучить як записано» (sounds 0) → 48", sounding(oneStaff({ program: 43, sounds: 0 }, "F", ["C3"])), [48])
check("віолончель, записано C3 → 48", sounding(oneStaff({ program: 42 }, "F", ["C3"])), [48])
check("MusicXML: контрабас з <transpose> −1 октава", sounding(importMusicXml(toMusicXml(cb))), [36])

// ── MuseScore: <pitch> — концертна висота ───────────────────────────────────────
const mscx = `<?xml version="1.0" encoding="UTF-8"?>
<museScore version="3.02"><Score><Division>480</Division>
<Part><Staff id="1"><StaffType group="pitched"><name>stdNormal</name></StaffType><defaultClef>F8vb</defaultClef></Staff>
<trackName>Contrabass</trackName>
<Instrument><longName>Contrabass</longName><trackName>Contrabass</trackName>
<transposeDiatonic>-7</transposeDiatonic><transposeChromatic>-12</transposeChromatic><clef>F8vb</clef>
<Channel><program value="43"/></Channel></Instrument></Part>
<Staff id="1"><Measure><voice><TimeSig><sigN>4</sigN><sigD>4</sigD></TimeSig>
<Chord><durationType>quarter</durationType><Note><pitch>28</pitch><tpc>18</tpc></Note></Chord>
<Chord><durationType>quarter</durationType><Note><pitch>33</pitch><tpc>17</tpc></Note></Chord>
<Chord><durationType>quarter</durationType><Note><pitch>40</pitch><tpc>18</tpc></Note></Chord>
<Chord><durationType>quarter</durationType><Note><pitch>45</pitch><tpc>17</tpc></Note></Chord>
</voice></Measure></Staff></Score></museScore>`
const fromMscx = importMscx(mscx)
check("MuseScore: контрабас «звучить як записано»", fromMscx.parts.map((p) => [p.program, p.sounds]), [[43, 0]])
check("MuseScore → MIDI: контрабас звучить 28 33 40 45", sounding(fromMscx), bassLine)

// ── MEI: @trans.semi ────────────────────────────────────────────────────────────
const mei = (trans: string) => `<?xml version="1.0" encoding="UTF-8"?>
<mei xmlns="http://www.music-encoding.org/ns/mei"><music><body><mdiv><score>
<scoreDef meter.count="4" meter.unit="4"><staffGrp>
<staffDef n="1" lines="5" clef.shape="F" clef.line="4" ${trans} label="Contrabass"><instrDef midi.instrnum="43"/></staffDef>
</staffGrp></scoreDef>
<section><measure n="1"><staff n="1"><layer n="1"><note pname="c" oct="3" dur="1"/></layer></staff></measure></section>
</score></mdiv></body></music></mei>`
check("MEI: trans.semi −12 → звучить C2", sounding(importMei(mei(`trans.semi="-12" trans.diat="-7"`))), [36])
check("MEI: без trans.semi — як записано, C3", sounding(importMei(mei(""))), [48])

// ── NoteWorthy (.nwctxt): Trans ─────────────────────────────────────────────────
const nwc = (trans: number) => `!NoteWorthyComposer(2.75)
|SongInfo|Title:"t"
|AddStaff|Name:"Bass"
|StaffInstrument|Name:"Acoustic Bass"|Patch:32|Trans:${trans}|DynVel:10,30,45,60,75,92,108,127
|Clef|Type:Bass
|TimeSig|Signature:4/4
|Note|Dur:Whole|Pos:0
!NoteWorthyComposer-End
`
for (const trans of [0, -12]) {
  const d = importNwcText(nwc(trans))
  const written = midiOf(parsePitch((d.measures[0].s[0].v[0][0] as { n: string[] }).n[0])!)
  check(`NoteWorthy: Trans ${trans} → звучить запис ${trans ? "−12" : "як є"}`, sounding(d), [written + trans])
}

// ── (c) Проба інструмента — у його регістрі ────────────────────────────────────
const phrase = (program: number) => {
  const { run, chord } = instrumentPhrase(program)
  return [...run, ...chord]
}
for (const program of [32, 33, 34, 43, 58]) {
  const all = phrase(program)
  check(`проба ${program}: басовий регістр (усе ≤ G2 = 43)`, [Math.max(...all) <= 43, all], [true, all])
}
for (const program of [40, 73]) {
  const all = phrase(program)
  check(`проба ${program}: високий регістр (усе ≥ G3 = 55)`, [Math.min(...all) >= 55, all], [true, all])
}
check("проба віолончелі (42): від C2", instrumentPhrase(42).run[0], 36)
check("проба флейти (73): від C5", instrumentPhrase(73).run[0], 72)
// Проба для партії — там, де її заграє програвач: на медіані її звучання (E1–A2 → від G1).
// З MIDI-контрабасом (sounds 0, ноти E1–A2) — там же; набраний (sounds −1, записано E2–A3) — теж там.
const midiCb = importMidi(smf(43, bassLine))
check("проба для партії контрабаса з MIDI — на медіані E1–A2", instrumentPhrase(43, phraseHint(midiCb, 0)).run, [31, 35, 38])
check("проба для набраної партії контрабаса (записано E2–A3) — там само", instrumentPhrase(43, phraseHint(oneStaff({ program: 43 }, "F", ["E2", "A2", "E3", "A3"]), 0)).run, [31, 35, 38])
// Партія в скрипковому ключі (фортепіано), яку в мікшері грає контрабас: програвач заграє її
// октавою нижче запису (G3–C4) — проба там само, а не в «регістрі контрабаса» E1–E2.
check("контрабас для партії в скрипковому ключі — там, де заграє програвач (G3)", instrumentPhrase(43, phraseHint(oneStaff({ program: 0 }, "G", ["G4", "A4", "B4", "C5"]), 0)).run, [55, 59, 62])
const empty = (sounds?: number) => ({ ...oneStaff({ program: 43, ...(sounds !== undefined ? { sounds } : {}) }, "F", []), measures: [{ key: 0, time: "4/4", s: [{ v: [[{ d: "m", r: true as const }]] }] }] })
check("порожня партія контрабаса — E1", instrumentPhrase(43, phraseHint(empty(), 0)).run[0], 28)
check("порожня партія контрабаса «як записано» (sounds 0) — на октаву вище, E2", instrumentPhrase(43, phraseHint(empty(0), 0)).run[0], 40)
check("хор «а-а»: сопрано вище баса", instrumentPhrase(52, { role: "S" }).run[0] > instrumentPhrase(52, { role: "B" }).run[0], true)
check("хор «а-а»: бас — від F2 до G#2", instrumentPhrase(52, { role: "B" }).run[0], 44)

// Демонстрація: хто який голос і в якій октаві.
const demoCb = demoVoices([43])[0].notes
check("демонстрація: сам контрабас — у своєму регістрі", [Math.max(...demoCb) <= 48, demoCb], [true, demoCb])
const demoBf = demoVoices([43, 73])
check("демонстрація: контрабас (обраний першим) — бас, флейта — мелодія", demoBf.map((v) => v.notes), [
  [36, 41, 43, 36],
  [72, 74, 76, 72],
])
check("демонстрація: хор на чотири голоси — без перенесень", demoVoices([52, 52, 52, 52]).map((v) => v.notes[0]), [72, 67, 64, 48])
for (const program of [32, 33, 34, 43, 58, 40, 73, 70, 71]) {
  const reg = instrumentRegister(program)
  const notes = demoVoices([program])[0].notes
  check(`демонстрація ${program} у межах інструмента`, notes.every((n) => n >= reg.low && n <= reg.high), true)
}

// ── (d) Проба нот при введенні — звучання ───────────────────────────────────────
const C3 = [parsePitch("C3")!]
check("введення: контрабас, записано C3 → 36", previewKeys(oneStaff({ program: 43 }, "F", ["C3"]), 0, C3), { program: 43, keys: [36], kit: false })
check("введення: бас-гітара з MIDI (sounds 0), C3 → 48", previewKeys(oneStaff({ program: 33, sounds: 0 }, "F", ["C3"]), 0, C3), { program: 33, keys: [48], kit: false })
check("введення: фортепіано, C3 → 48", previewKeys(oneStaff({ program: 0 }, "F", ["C3"]), 0, C3), { program: 0, keys: [48], kit: false })
check("введення: партія «на октаву вище» (sounds 1), C3 → 60", previewKeys(oneStaff({ program: 42, sounds: 1 }, "F", ["C3"]), 0, C3), { program: 42, keys: [60], kit: false })
check("введення: ударні — клавіша ударного", previewKeys(oneStaff({ kit: true, program: 0 }, "G", ["C5"]), 0, [parsePitch("C5")!]), { program: 0, keys: [drumKey("C5")], kit: true })

// Інструмент із мікшера (не з нот): партію фортепіано в мікшері грає контрабас — і проба ним.
{
  const doc = oneStaff({ program: 0 }, "F", ["C3"])
  const mix = { [soundLines(doc)[0].label]: 43 }
  const inPlayer = parseMidi(toMidi(doc, { humanize: false, programs: mix }).bytes).notes.map((n) => n.key)
  check("введення: у мікшері контрабас — звучить ним і там, де в програвачі", previewKeys(doc, 0, C3, mix), { program: 43, keys: inPlayer, kit: false })
}

// ── (e) Проба не лишає нот, що звучать (PreviewPlayer) ─────────────────────────
// Синтезатор, що рахує ноти, як SpessaSynth: кожен noteOn — новий екземпляр, noteOff гасить
// один (найстаріший), CC 123 / 120 — усі на каналі. Таймер — свій, за часом.
{
  const alive = new Map<number, number>()
  let doubled = 0
  const cc = new Set<string>()
  const synth: PreviewSynth = {
    noteOn(ch, key) {
      const slot = ch * 128 + key
      if (alive.get(slot)) doubled++
      alive.set(slot, (alive.get(slot) ?? 0) + 1)
    },
    noteOff(ch, key) {
      const slot = ch * 128 + key
      if (alive.get(slot)) alive.set(slot, alive.get(slot)! - 1)
    },
    controllerChange(ch, controller) {
      cc.add(`${ch}:${controller}`)
      for (const slot of [...alive.keys()]) if (slot >> 7 === ch) alive.set(slot, 0)
    },
  }
  let now = 0
  let serial = 0
  const queue: { t: number; id: number; fn: () => void }[] = []
  const clock = {
    set: (fn: () => void, ms: number) => {
      const e = { t: now + ms, id: ++serial, fn }
      queue.push(e)
      return e.id
    },
    clear: (id: unknown) => {
      const i = queue.findIndex((e) => e.id === id)
      if (i >= 0) queue.splice(i, 1)
    },
  }
  const runUntil = (t: number) => {
    for (;;) {
      queue.sort((a, b) => a.t - b.t || a.id - b.id)
      if (!queue.length || queue[0].t > t) break
      const e = queue.shift()!
      now = e.t
      e.fn()
    }
    now = t
  }
  const at = (t: number, fn: () => void) => {
    runUntil(t)
    fn()
  }
  const sounding = () => [...alive.values()].reduce((s, n) => s + n, 0)
  const pv = new PreviewPlayer(synth, clock)
  const organ = instrumentPhrase(19)
  // «Послухати» тричі (друга перебиває першу посеред пробіжки), нота введення тією ж клавішею
  // посеред акорду, швидке введення однієї ноти, демонстрація, яку перебиває проба, і гра.
  at(0, () => pv.play(tryNotes(organ.run, organ.chord)))
  at(300, () => pv.play(tryNotes(organ.run, organ.chord)))
  at(1000, () => pv.note(TRY_CHANNEL, organ.chord[0], 90, 450))
  for (let i = 0; i < 6; i++) at(1100 + i * 100, () => pv.note(TRY_CHANNEL, 60, 90, 450))
  at(2600, () => pv.play(tryNotes(organ.run, organ.chord)))
  runUntil(8000)
  check("проба: після «послухати» не звучить жодна нота (було: 2–3 ноти без кінця)", sounding(), 0)
  check("проба: наприкінці — «усі ноти геть» і «увесь звук геть» на її каналі", [cc.has(`${TRY_CHANNEL}:123`), cc.has(`${TRY_CHANNEL}:120`)], [true, true])
  at(9000, () => pv.play(demoNotes(demoVoices([19, 48, 52, 0]))))
  at(10000, () => pv.play(tryNotes(organ.run, organ.chord)))
  runUntil(16000)
  at(16000, () => pv.play(demoNotes(demoVoices([52, 52, 43]))))
  runUntil(24000)
  check("демонстрація: після неї й після перерваної не звучить жодна нота", sounding(), 0)
  at(25000, () => pv.play(tryNotes(organ.run, organ.chord)))
  at(25800, () => pv.stop())
  check("гра почалась посеред проби (stop): тиша одразу", sounding(), 0)
  check("жодного другого noteOn тієї самої клавіші без noteOff", doubled, 0)
}

// ── (f) Проба для партії — там, де її заграє програвач ─────────────────────────
// Хор на чотири партії з редактора: партію «Бас» у мікшері грає бас-гітара чи контрабас.
// Було: проба G#2–C4 (44–60), а програвач — F1–C2 (29–36), на 15–24 півтони нижче.
{
  const bar = (ns: string[]): NotaEvent[] => ns.map((n) => ({ d: "4", n: [n] }))
  const doc = newScore({ template: "choir4", measures: 2 })
  doc.measures[0].s[3].v = [bar(["C3", "F2", "G2", "C3"])]
  doc.measures[1].s[3].v = [bar(["G2", "A2", "G2", "C3"])]
  const label = soundLines(doc).find((l) => l.role === "B")!.label
  for (const program of [33, 43]) {
    const mix = { [label]: program }
    const ch = soundLines(doc, mix).find((l) => l.label === label)!.channel
    const played = parseMidi(toMidi(doc, { humanize: false, programs: mix }).bytes).notes.filter((n) => n.channel === ch).map((n) => n.key)
    const { run } = instrumentPhrase(program, phraseHint(doc, 3, "B"))
    check(`проба «Бас» хору, у мікшері ${program}: пробіжка в межах того, що грає програвач (${Math.min(...played)}–${Math.max(...played)}, до квінти вгору)`, run[0] >= Math.min(...played) && run[2] <= Math.max(...played) + 7, true)
  }
}

// ── (g) Демонстрація: голоси не перехрещуються, кожна нота — у межах інструмента ─
{
  const shape = (l: number[]) => l.map((x) => x - l[0]).join(",")
  const ROLES = [[72, 74, 76, 72], [67, 69, 67, 67], [64, 65, 62, 64], [48, 53, 55, 48]].map(shape)
  const progs = [...new Set(INSTRUMENTS.map((i) => i.program))]
  let combos = 0
  let crossing = 0
  let outside = 0
  // Двоє дзвонів разом (новий і попередній запис, обидва 60–77) із третім інструментом: розкладу без перехрещень у межах
  // усіх трьох немає — нота виходить за дзвони чи за третього на 1–3 півтони (27.12). Решта сполучень — у межах.
  const twoBells = (list: number[]) => list.filter((p) => baseProgram(p) === 14).length > 1
  const test = (list: number[]) => {
    if (twoBells(list)) return
    combos++
    const v = demoVoices(list)
    const byRole = v.map((x, i) => ({ x, i, role: ROLES.indexOf(shape(x.notes)) })).sort((a, b) => a.role - b.role)
    if (byRole.some((r) => r.role < 0) || byRole.some((r, k) => k > 0 && r.x.notes.some((n, s) => n > byRole[k - 1].x.notes[s]))) crossing++
    if (v.some((x, i) => x.notes.some((n) => n < instrumentRegister(list[i]).low || n > instrumentRegister(list[i]).high))) outside++
  }
  for (const a of progs) for (const b of progs) if (a !== b) test([a, b])
  for (let a = 0; a < progs.length; a++) for (let b = a + 1; b < progs.length; b++) for (let c = b + 1; c < progs.length; c++) test([progs[a], progs[b], progs[c]])
  check(`демонстрація: ${combos} сполучень — перехрещень голосів і нот поза межами немає (було 7,8 % перехрещень)`, [crossing, outside], [0, 0])
  // Хор, голос і скрипка: скрипка не опускається нижче G3, тож бас — від G#3, а вся фраза
  // на велику терцію нижче (раніше скрипку підіймало над тенором: 60 65 67 60 під 64 65 62 64).
  check("демонстрація [52, 53, 40]: мелодія ≥ тенор ≥ бас (скрипка)", demoVoices([52, 53, 40]).map((x) => x.notes), [
    [80, 82, 84, 80],
    [72, 73, 70, 72],
    [56, 61, 63, 56],
  ])
}

// ── (h) Партія, додана руками до твору з MIDI, звучить так само й після збереження ─
// Було: контрабас (записано E2–A3) до збереження грав 28 33 40 45, а після — 40 45 52 57:
// при читанні твору з MIDI партія без sounds вважалась перекладеною з MIDI.
{
  let doc = importMidi(smf(0, [60, 64, 67, 72]), { title: "т" })
  doc = addPart(doc, { name: "Бас", program: 42, staves: [{ clef: "F" }] })
  doc = setPart(doc, 1, { program: 43 })
  doc.measures[0].s[1].v = [[{ d: "4", n: ["E2"] }, { d: "4", n: ["A2"] }, { d: "4", n: ["E3"] }, { d: "4", n: ["A3"] }]]
  const keysOf = (d: NotaDoc) => {
    const ch = soundLines(d).find((l) => l.part === 1)!.channel
    return parseMidi(toMidi(d, { humanize: false }).bytes).notes.filter((n) => n.channel === ch).map((n) => n.key)
  }
  const reread = soundsAsWritten(parseNota(stringifyNota(explicitSounds(doc))))
  check("додана руками партія має явне «Як звучить»", doc.parts[1].sounds, -1)
  check("додана руками до твору з MIDI: до збереження й після — те саме", [keysOf(doc), keysOf(reread)], [[28, 33, 40, 45], [28, 33, 40, 45]])
  // Партія з MIDI лишається «як записано» і з іншим інструментом.
  const fromMidiCb = setPart(importMidi(smf(0, [40, 45, 52, 57])), 0, { program: 43 })
  check("партія з MIDI, інструмент змінили на контрабас — звучить як у файлі", sounding(fromMidiCb), [40, 45, 52, 57])
  check("нова партитура з редактора — «Як звучить» явно в кожній партії", newScore({ template: "band" }).parts.every((p) => p.kit || p.sounds !== undefined), true)
}

// ── (i) «Як звучить», обране навмисно, переживає зміну інструмента туди-назад ──────────
// Було (раунд 2): контрабас із MuseScore «звучить як записано» (43, sounds 0) після 43 → 42 → 43
// грав октавою нижче; віолончель «на октаву нижче» після 42 → 43 → 42 — октавою вище.
{
  const one = (program: number, sounds?: number): NotaDoc => ({
    nota: 1,
    meta: { title: "т" },
    parts: [{ id: "P1", name: "x", program, ...(sounds !== undefined ? { sounds } : {}), staves: [{ clef: "F" }] }],
    measures: [{ key: 0, time: "4/4", s: [{ v: [[{ d: "4", n: ["E2"] }, { d: "4", n: ["A2"] }, { d: "4", n: ["E3"] }, { d: "4", n: ["A3"] }]] }] }],
  } as NotaDoc)
  const via = (d: NotaDoc, path: number[]) => path.reduce((x, program) => setPart(x, 0, { program }), d)
  check("контрабас «як записано» (з файлу): 43 → 42 → 43 — те саме", sounding(via(one(43, 0), [42, 43])), [40, 45, 52, 57])
  check("віолончель «на октаву нижче»: 42 → 43 → 42 — те саме", sounding(via(one(42, -1), [43, 42])), [28, 33, 40, 45])
  // Бас-гітара, де людина вибрала «Звучить як записано», — по сусідніх гітарах і назад.
  const chosen = setPart(one(33, -1), 0, { sounds: 0 })
  check("бас-гітара, «як записано» вибрано людиною: 33 → 32 → 31 → 32 → 33 — те саме", sounding(via(chosen, [32, 31, 32, 33])), [40, 45, 52, 57])
  // Без навмисного вибору «Як звучить» іде за інструментом, як і було.
  check("віолончель без вибору → контрабас: октавою нижче", sounding(via(one(42), [43])), [28, 33, 40, 45])
  check("контрабас із типовим → віолончель: як записано", sounding(via(one(43, -1), [42])), [40, 45, 52, 57])
  // Хоровий бас, людина явно вибрала «Звучить як записано», у мікшері — контрабас: як записано.
  const choir = setPart(oneStaff({ program: 52 }, "F", ["C3", "F2", "G2", "C3"]), 0, { sounds: 0 })
  const label = soundLines(choir)[0].label
  const keys = parseMidi(toMidi(choir, { humanize: false, programs: { [label]: 43 } }).bytes).notes.map((n) => n.key)
  check("хоровий бас «як записано» (вибрано людиною), у мікшері контрабас — як записано", keys, [48, 41, 43, 48])
  const plain = oneStaff({ program: 52 }, "F", ["C3", "F2", "G2", "C3"])
  const label2 = soundLines(plain)[0].label
  const keys2 = parseMidi(toMidi(plain, { humanize: false, programs: { [label2]: 43 } }).bytes).notes.map((n) => n.key)
  check("хоровий бас без вибору, у мікшері контрабас — октавою нижче", keys2, [36, 29, 31, 36])
}

// ── (j) Куплети: кілька рядків слів — п'єса звучить стільки разів, щоразу зі своїми словами ──
// Правило власника 29.09: «слова в кілька рядків — це куплети, кожен рядок — куплет».
{
  /** Слова подій lyric (FF 05) у MIDI по порядку. */
  const lyricsOf = (bytes: Uint8Array): string[] => {
    const out: string[] = []
    for (let i = 0; i + 3 < bytes.length; i++) {
      if (bytes[i] !== 0xff || bytes[i + 1] !== 0x05) continue
      const len = bytes[i + 2]
      out.push(new TextDecoder().decode(bytes.subarray(i + 3, i + 3 + len)))
      i += 2 + len
    }
    return out
  }
  const hymn = (verses: string[][], opts: { repeat?: boolean; chorus?: string[] } = {}): NotaDoc => {
    const bar = (syl: (string | null)[][]) => ({ s: [{ v: [syl.map((l) => ({ d: "4", n: ["C4"], l }))] }] })
    const byNote = (row: string[][]) => row[0].map((_, k) => row.map((v) => v[k] ?? null))
    const measures: NotaMeasure[] = [{ key: 0, time: "4/4", ...bar(byNote(verses)), ...(opts.repeat ? { repStart: true, repEnd: 2 } : {}) } as NotaMeasure]
    if (opts.chorus) measures.push(bar(byNote([opts.chorus])) as NotaMeasure)
    return { nota: 1, meta: { title: "т" }, parts: [{ id: "P1", name: "Голос", program: 52, staves: [{ clef: "G" }] }], measures }
  }
  const v3 = [["Сла-", "ва", "Бо-", "гу"], ["Хва-", "ла", "Хри-", "сту"], ["Честь", "і", "ша-", "на"]]
  const d1 = hymn(v3)
  check("три рядки слів — три проходи", versePlan(d1).passes, 3)
  check("три проходи — 12 нот", parseMidi(toMidi(d1, { humanize: false }).bytes).notes.length, 12)
  check("слова кожного куплету — у своєму проході", lyricsOf(toMidi(d1, { humanize: false, lyrics: true }).bytes), ["Сла", "ва", "Бо", "гу", "Хва", "ла", "Хри", "сту", "Честь", "і", "ша", "на"])
  check("«Усі куплети» вимкнено — один раз", parseMidi(toMidi(d1, { humanize: false, verses: false }).bytes).notes.length, 4)
  const d2 = hymn(v3, { chorus: ["А-", "ле-", "лу-", "я"] })
  check("приспів одним рядком — звучить у кожному куплеті", lyricsOf(toMidi(d2, { humanize: false, lyrics: true }).bytes).filter((x) => x === "А").length, 3)
  const d3 = hymn([["Сла-", "ва", "Бо-", "гу"], ["Хва-", "ла", "Хри-", "сту"]], { repeat: true })
  check("два куплети під знаком повтору — повтор їх і грає: один прохід", versePlan(d3).passes, 1)
  check("під повтором: перший раз — 1-й куплет, повтор — 2-й", lyricsOf(toMidi(d3, { humanize: false, lyrics: true }).bytes), ["Сла", "ва", "Бо", "гу", "Хва", "ла", "Хри", "сту"])
  const gap = hymn([["Сла-", "ва", "Бо-", "гу"], ["", "", "", ""], ["Хва-", "ла", "Хри-", "сту"]])
  check("порожній рядок між куплетами — два куплети, слова 1-го й 3-го рядка", [versePlan(gap).passes, lyricsOf(toMidi(gap, { humanize: false, lyrics: true }).bytes)], [2, ["Сла", "ва", "Бо", "гу", "Хва", "ла", "Хри", "сту"]])
  const d4 = hymn([["Сла-", "ва", "Бо-", "гу"], ["ю", "", "", ""]])
  check("рядок з одного складу (сміття розпізнавання) — не куплет", versePlan(d4).passes, 1)
  const tl = toMidi(d1, { humanize: false }).timeline
  check("часова шкала знає куплет кожного такту", [tl.passes, tl.measures.map((m) => m.pass)], [3, [0, 1, 2]])

  // Звірка сканера 06.10: куплети в п'єсах із друку — розспів, куплети під повтором, вольти з затактами.
  const words = (d: NotaDoc) => lyricsOf(toMidi(d, { humanize: false, lyrics: true }).bytes)
  const row = (text: (string | null)[][]) => ({ s: [{ v: [text.map((l) => ({ d: "4", n: ["C4"], l }))] }] })
  const doc = (measures: object[]): NotaDoc => ({ nota: 1, meta: { title: "т" }, parts: [{ id: "P1", name: "Голос", program: 52, staves: [{ clef: "G" }] }], measures: measures as NotaMeasure[] })
  const mel = hymn([["Сла-", "", "Бо-", "гу"], ["Хва-", "ла", "Хри-", "сту"], ["Честь", "і", "ша-", "на"]])
  check("розспів у першому куплеті: на ноті без його складу він мовчить, а не співає склад другого", words(mel), ["Сла", "Бо", "гу", "Хва", "ла", "Хри", "сту", "Честь", "і", "ша", "на"])
  const three = doc([
    { key: 0, time: "4/4", repStart: true, repEnd: 3, ...row([["а1", "а2", "а3"], ["б1", "б2", "б3"], ["в1", "в2", "в3"]]) },
    row([[null, null, null, "г4"], [null, null, null, "д4"], [null, null, null, "е4"]]),
  ])
  check("три куплети під повтором «тричі» й четвертий, виписаний окремо: один прохід", versePlan(three).passes, 1)
  check("… куплети 1–3 по черзі, четвертий — раз наприкінці", words(three), ["а1", "б1", "в1", "а2", "б2", "в2", "а3", "б3", "в3", "г4", "д4", "е4"])
  const apart = doc([
    { key: 0, time: "4/4", ...row([["а1", "а2"], ["б1", "б2"], ["в1", "в2"]]) },
    row([[null, null, "г3"], [null, null, "д3"], [null, null, "е3"]]),
  ])
  check("два куплети й третій, виписаний окремо: два проходи, третій — лише в останньому", [versePlan(apart).passes, words(apart)], [2, ["а1", "б1", "в1", "а2", "б2", "в2", "г3", "д3", "е3"]])
  const volta = doc([
    { key: 0, time: "4/4", repStart: true, ...row([["а1", "а2", "а3"], ["б1", "б2", "б3"], ["в1", "в2", "в3"]]) },
    { ending: [1, 2], repEnd: 2, ...row([["к1", "к2"], [null, "з2", "з3"]]) },
    { ending: [3], ...row([["к3"]]) },
  ])
  check("вольта «1, 2» із затактами наступних куплетів: кінець свого куплету й затакт наступного", words(volta), ["а1", "б1", "в1", "к1", "з2", "а2", "б2", "в2", "к2", "з3", "а3", "б3", "в3", "к3"])
  const nested = doc([
    { key: 0, time: "4/4", repStart: true, repEnd: 2, ...row([["а"]]) },
    row([["б"]]),
    { ending: [1, 2], repEnd: 2, ...row([["в"]]) },
    { ending: [3], ...row([["г"]]) },
  ])
  check("реприза всередині репризи з вольтами звучить двічі в кожному проході, вольта «1, 2» — двічі", playOrder(nested), [0, 0, 1, 2, 0, 0, 1, 2, 0, 0, 1, 3])
  const ds = doc([
    { key: 0, time: "4/4", segno: true, repStart: true, repEnd: 2, toCoda: true, ...row([["а1", "а2"], ["б1", "б2"], ["в1", "в2"]]) },
    { jump: "D.S. al Coda", ...row([["г"]]) },
    { coda: true, ...row([["д"]]) },
  ])
  const variants = doc([
    { key: 0, time: "4/4", ...row([["а1", "а2", "а3"], ["б1", "б2", "б3"], ["в1", "в2", "в3"]]) },
    row([["г1", null, "г3"]]),
    row([["д1", null, "д3"]]),
    row([["е1", null, "е3"]]),
  ])
  check("приспів із двома текстами (на висоті 1-го й 3-го рядків): у другому куплеті — перший текст, у третьому — другий", words(variants), ["а1", "б1", "в1", "г1", "д1", "е1", "а2", "б2", "в2", "г1", "д1", "е1", "а3", "б3", "в3", "г3", "д3", "е3"])
  const melisma2 = doc([
    { key: 0, time: "4/4", ...row([["а1", "а2", "а3"], ["б1", null, "б3"], ["в1", "в2", "в3"], ["г1", "г2", "г3"]]) },
  ])
  check("розспів у другому куплеті на одній ноті — нота мовчить, а не співає склад першого", words(melisma2), ["а1", "б1", "в1", "г1", "а2", "в2", "г2", "а3", "б3", "в3", "г3"])
  const pickup = doc([
    { key: 0, time: "4/4", ...row([["Хва-"]]) },
    row([["ли", "Бог", "Кто"], ["ду-", "наш", "на"], ["ша", "свят", "Нём"]]),
  ])
  check("затакт лише першого куплету («Хва-|ли»; інші починаються без затакту) у дальших куплетах мовчить", words(pickup), ["Хва", "ли", "ду", "ша", "Бог", "наш", "свят", "Кто", "на", "Нём"])
  const odd = hymn([["а1", "б1", "в1"], ["а2", "б2", "в2"], ["а3", "б3", "в3"]], { repeat: true })
  check("три рядки під повтором «двічі»: два проходи, рядки поспіль — 1, 2, потім 3 і без слів", [versePlan(odd).passes, words(odd)], [2, ["а1", "б1", "в1", "а2", "б2", "в2", "а3", "б3", "в3"]])
  const refrainFirst = doc([
    { key: 0, time: "4/4", fine: true, ...row([["при"], ["спів"], ["наш"]]) },
    { jump: "D.C. al Fine", ...row([["а1", "а2", "а3"], ["б1", "б2", "б3"], ["в1", "в2", "в3"]]) },
  ])
  check("приспів — куплети — D.C. al Fine: приспів між куплетами звучить раз, а не двічі поспіль", words(refrainFirst), ["при", "спів", "наш", "а1", "б1", "в1", "при", "спів", "наш", "а2", "б2", "в2", "при", "спів", "наш", "а3", "б3", "в3", "при", "спів", "наш"])
  check("два куплети під повтором і повернення D.S.: утретє слова йдуть по колу, а не обриваються", words(ds), ["а1", "б1", "в1", "а2", "б2", "в2", "г", "а1", "б1", "в1", "д"])
  // Fine без знака повернення (друк «Озарилось небо»): приспів … Fine над нотою посеред такту, далі в такті — затакт куплету.
  const fineBar = (fine: object) => ({
    key: 0,
    time: "4/4",
    s: [{ v: [[{ d: "4", n: ["C4"], l: ["при"] }, { d: "4", n: ["C4"], l: ["спів"] }, { d: "4", n: ["C4"], l: ["наш"], ...fine }, { d: "4", n: ["D4"], l: ["з1", "з2", "з3"] }]] }],
  })
  const verses3 = row([["а1", "а2", "а3"], ["б1", "б2", "б3"], ["в1", "в2", "в3"]])
  const fineMid = doc([fineBar({ txt: "Fine" }), verses3])
  const once = ["при", "спів", "наш"]
  check(
    "приспів … Fine — куплети без знака повернення: наприкінці ще раз приспів до Fine, без затакту куплету",
    [words(fineMid), parseMidi(toMidi(fineMid, { humanize: false }).bytes).notes.length, playOrder(fineMid)],
    [[...once, "з1", "а1", "б1", "в1", ...once, "з2", "а2", "б2", "в2", ...once, "з3", "а3", "б3", "в3", ...once], 24, [0, 1]],
  )
  const fineTl = toMidi(fineMid, { humanize: false }).timeline.measures
  check("… останній такт обривається на Fine: три чверті замість чотирьох", [fineTl.length, (fineTl[6].end - fineTl[6].start) / (fineTl[0].end - fineTl[0].start)], [7, 0.75])
  check("… без повторів (repeats: false) повернення немає", parseMidi(toMidi(fineMid, { humanize: false, repeats: false }).bytes).notes.length, 21)
  check("Fine в останньому такті — лише позначка кінця: нічого не додається", parseMidi(toMidi(doc([verses3, fineBar({ txt: "Fine" })]), { humanize: false }).bytes).notes.length, 21)
  const fineVerses = doc([{ fine: true, ...verses3 }, fineBar({})])
  check("Fine після куплетів (до нього — рядки куплетів) без переходу — порядок не вгадуємо", versePlan(fineVerses).tail, [])
  check("Fine і D.C. разом — усе за знаками, без додаткового повернення", versePlan(refrainFirst).tail, [])
  // Четвертий рядок лише під другою половиною нот (друк «В этот день так много пожеланий»): заключний текст.
  const lateVerse = doc([
    { key: 0, time: "4/4", ...verses3 },
    row([["г1", "г2", "г3", "г4"], ["д1", "д2", "д3", "д4"], ["е1", "е2", "е3", "е4"]]),
  ])
  check(
    "останній куплет лише під другою частиною нот: співається одразу після попереднього, без першої частини без слів",
    [versePlan(lateVerse).passes, words(lateVerse), parseMidi(toMidi(lateVerse, { humanize: false }).bytes).notes.length],
    [4, ["а1", "б1", "в1", "г1", "д1", "е1", "а2", "б2", "в2", "г2", "д2", "е2", "а3", "б3", "в3", "г3", "д3", "е3", "г4", "д4", "е4"], 21],
  )
  check("… а коли грають менше куплетів, ніж є, — усі з початку", parseMidi(toMidi(lateVerse, { humanize: false, passes: 2 }).bytes).notes.length, 12)
  // Ліга лише для частини куплетів: у першому куплеті нота тягнеться, у другому на залігованій ноті свій склад.
  const tieVerse = doc([
    { key: 0, time: "4/4", s: [{ v: [[{ d: "4", n: ["C4"], l: ["а1", "а2"] }, { d: "4", n: ["D4~"], l: ["б1", "б2"] }, { d: "4", n: ["D4"], l: [null, "в2"] }, { d: "4", n: ["E4"], l: ["г1", "г2"] }]] }] },
  ])
  // усього нот — 3 у першому куплеті (ре тягнеться) й 4 у другому; «ре» береться тричі: раз і двічі
  const tieNotes = parseMidi(toMidi(tieVerse, { humanize: false }).bytes).notes
  check("ліга лише для частини куплетів: у куплеті зі своїм складом на залігованій ноті її беруть заново", [tieNotes.length, tieNotes.filter((n) => n.key === 62).length, words(tieVerse)], [7, 3, ["а1", "б1", "г1", "а2", "б2", "в2", "г2"]])
  // Та сама ліга у двох голосах під спільним текстом (у друці пунктир над сопрано й під альтом, слова — в сопрано):
  // у куплеті зі складом ноту заново беруть обидва голоси; голос зі своєю, справжньою лігою без пари — тягне.
  const tieTwo = doc([
    {
      key: 0,
      time: "4/4",
      s: [{ v: [
        [{ d: "4", n: ["C5"], l: ["а1", "а2"] }, { d: "4", n: ["D5~"], l: ["б1", "б2"] }, { d: "4", n: ["D5"], l: [null, "в2"] }, { d: "4", n: ["E5"], l: ["г1", "г2"] }],
        [{ d: "4", n: ["E4"] }, { d: "4", n: ["F4~"] }, { d: "4", n: ["F4"] }, { d: "4", n: ["G4"] }],
      ] }],
    },
  ])
  const tieTwoNotes = parseMidi(toMidi(tieTwo, { humanize: false }).bytes).notes
  check("ліга для частини куплетів у двох голосах під одним текстом: голос без слів рве її разом із голосом тексту", [tieTwoNotes.filter((n) => n.key === 74).length, tieTwoNotes.filter((n) => n.key === 65).length], [3, 3])
  const tieOwn = doc([
    {
      key: 0,
      time: "4/4",
      s: [{ v: [
        [{ d: "4", n: ["C5"], l: ["а1", "а2"] }, { d: "4", n: ["D5"], l: ["б1", "б2"] }, { d: "4", n: ["D5"], l: ["в1", "в2"] }, { d: "4", n: ["E5"], l: ["г1", "г2"] }],
        [{ d: "4", n: ["E4"] }, { d: "4", n: ["F4~"] }, { d: "4", n: ["F4"] }, { d: "4", n: ["G4"] }],
      ] }],
    },
  ])
  check("… а свою лігу, якої в голосі тексту немає, голос без слів тягне в усіх куплетах (витримана нота під рухомим голосом)", parseMidi(toMidi(tieOwn, { humanize: false }).bytes).notes.filter((n) => n.key === 65).length, 2)
  // Те саме, коли в голосі тексту склад на другій ноті є лише в одному куплеті, а ліги в нього немає: голос без слів тягне.
  const tieMelisma = doc([
    {
      key: 0,
      time: "4/4",
      s: [{ v: [
        [{ d: "4", n: ["C5"], l: ["а1", "а2"] }, { d: "4", n: ["D5"], l: ["б1", "б2"] }, { d: "4", n: ["E5"], l: [null, "в2"] }, { d: "4", n: ["F5"], l: ["г1", "г2"] }],
        [{ d: "4", n: ["E4"] }, { d: "4", n: ["F4~"] }, { d: "4", n: ["F4"] }, { d: "4", n: ["G4"] }],
      ] }],
    },
  ])
  check("ліга голосу без слів, коли голос тексту рухається без ліги: тягнеться в обох куплетах", parseMidi(toMidi(tieMelisma, { humanize: false }).bytes).notes.filter((n) => n.key === 65).length, 2)
  // … а ПУНКТИРНУ лігу (tieDash) він рве в куплеті, де голос тексту в цю мить починає склад (друк «дар_ни_ми» двома
  // нотами, а в іншому куплеті розспів: тенори з басами тягнуть лише в ньому).
  const tieDashed = JSON.parse(JSON.stringify(tieMelisma)) as NotaDoc
  ;(tieDashed.measures[0].s[0].v[1][1] as { tieDash?: boolean }).tieDash = true
  check("пунктирна ліга голосу без слів під рухомим голосом тексту: у куплеті зі складом ноту беруть заново, в іншому тягнуть", parseMidi(toMidi(tieDashed, { humanize: false }).bytes).notes.filter((n) => n.key === 65).length, 3)
  // Пунктирні ліги (зв'язувальна й фразувальна) переживають MusicXML туди й назад; фразувальна — окремо від звичайної.
  const dashBoth = doc([
    { key: 0, time: "4/4", s: [{ v: [[{ d: "4", n: ["C4~"], tieDash: true, sl: "(" }, { d: "4", n: ["C4"], slDash: "(" }, { d: "4", n: ["D4"], slDash: ")" }, { d: "4", n: ["E4"], sl: ")" }]] }] },
  ])
  const dashPick = (d: NotaDoc) => d.measures[0].s[0].v[0].map((e) => ("n" in e ? [e.n.join(","), e.tieDash ?? null, e.sl ?? null, e.slDash ?? null] : null))
  check("пунктирні ліги (tieDash, slDash) — MusicXML туди-назад", dashPick(importMusicXml(toMusicXml(dashBoth))), dashPick(dashBoth))
  // Нижній нотоносець хору без слів (текст — між станами) іде за верхнім; нотоносець інструмента — ні.
  const tieChoir = doc([
    {
      key: 0,
      time: "4/4",
      s: [
        { v: [[{ d: "4", n: ["C5"], l: ["а1", "а2"] }, { d: "4", n: ["D5~"], l: ["б1", "б2"] }, { d: "4", n: ["D5"], l: [null, "в2"] }, { d: "4", n: ["E5"], l: ["г1", "г2"] }]] },
        { v: [[{ d: "4", n: ["E3"] }, { d: "4", n: ["F3~"] }, { d: "4", n: ["F3"] }, { d: "4", n: ["G3"] }]] },
      ],
    },
  ])
  tieChoir.parts = [{ id: "P1", name: "S, A", staves: [{ clef: "G" }] }, { id: "P2", name: "T, B", program: 52, staves: [{ clef: "F" }] }]
  const tiePiano = JSON.parse(JSON.stringify(tieChoir)) as NotaDoc
  tiePiano.parts[1] = { id: "P2", name: "Piano", program: 0, staves: [{ clef: "F" }] }
  check("нижній стан хору без слів рве лігу разом із текстом верхнього; стан рояля свою лігу тягне", [parseMidi(toMidi(tieChoir, { humanize: false }).bytes).notes.filter((n) => n.key === 53).length, parseMidi(toMidi(tiePiano, { humanize: false }).bytes).notes.filter((n) => n.key === 53).length], [3, 2])
  // Пунктирна ліга нижнього стану хору, коли у верхнього в ці миті різні ноти без ліги; стан рояля пунктирну теж тягне.
  const dashChoir = JSON.parse(JSON.stringify(tieChoir)) as NotaDoc
  dashChoir.measures[0].s[0].v[0] = [{ d: "4", n: ["C5"], l: ["а1", "а2"] }, { d: "4", n: ["D5"], l: ["б1", "б2"] }, { d: "4", n: ["E5"], l: [null, "в2"] }, { d: "4", n: ["F5"], l: ["г1", "г2"] }]
  ;(dashChoir.measures[0].s[1].v[0][1] as { tieDash?: boolean }).tieDash = true
  const dashPiano = JSON.parse(JSON.stringify(dashChoir)) as NotaDoc
  dashPiano.parts[1] = { id: "P2", name: "Piano", program: 0, staves: [{ clef: "F" }] }
  check("пунктирна ліга нижнього стану хору під рухомим текстом верхнього: рветься в куплеті зі складом; у рояля — тягнеться", [parseMidi(toMidi(dashChoir, { humanize: false }).bytes).notes.filter((n) => n.key === 53).length, parseMidi(toMidi(dashPiano, { humanize: false }).bytes).notes.filter((n) => n.key === 53).length], [3, 2])
  // Затакт окремо виписаного куплету в кінці останнього спільного такту (друк «Господь благой в любви»: «…ди-мы. | 3. Путь»).
  const ev = (d: string, n: string, l?: (string | null)[]) => ({ d, n: [n], ...(l ? { l } : {}) })
  const common = [
    { s: [{ v: [[ev("4", "C4", ["а1", "а2"]), ev("4", "D4", ["б1", "б2"]), ev("2", "E4", ["в1", "в2"])]] }] },
    { s: [{ v: [[ev("2", "F4", ["при"]), { d: "4", r: true }, ev("4", "A4", [null, null, "за3"])]] }] },
    { s: [{ v: [[ev("4", "D4", [null, null, "а3"]), ev("4", "E4", [null, null, "б3"]), ev("2", "F#4", [null, null, "в3"])]] }] },
    { s: [{ v: [[ev("2.", "G4", [null, null, "кі"])]] }] },
  ]
  const leadCut = doc([{ key: 0, time: "4/4", pickup: true, s: [{ v: [[ev("4", "G4", ["за1", "за2"])]] }] }, ...common])
  const leadTl = toMidi(leadCut, { humanize: false }).timeline.measures
  check(
    "затакт окремо виписаного куплету до останнього проходу не звучить: перед другим куплетом — лише його власний затакт",
    [versePlan(leadCut).lateLead, words(leadCut), parseMidi(toMidi(leadCut, { humanize: false }).bytes).notes.length],
    [{ mi: 2, from: 0.75, cut: true }, ["за1", "а1", "б1", "в1", "при", "за2", "а2", "б2", "в2", "при", "за3", "а3", "б3", "в3", "кі"], 15],
  )
  check("… такт обривається на цьому затакті (п'єса починається затактом тієї ж довжини): три чверті, а в останньому проході — повний", [leadTl[2], leadTl[5]].map((m) => (m.end - m.start) / (leadTl[1].end - leadTl[1].start)), [0.75, 1])
  const leadMute = doc([{ key: 0, time: "4/4", ...common[0] }, ...common.slice(1)])
  const muteTl = toMidi(leadMute, { humanize: false }).timeline.measures
  check(
    "… п'єса без затакту на початку: ноти мовчать, а такт лишається повним (лік не збивається)",
    [versePlan(leadMute).lateLead, parseMidi(toMidi(leadMute, { humanize: false }).bytes).notes.length, (muteTl[1].end - muteTl[1].start) / (muteTl[0].end - muteTl[0].start)],
    [{ mi: 1, from: 0.75, cut: false }, 13, 1],
  )
  check("… без повторів і проходів (passes: 1) звучить усе, як надруковано", parseMidi(toMidi(leadCut, { humanize: false, passes: 1 }).bytes).notes.length, 10)
}

// ── (k) «Виконавець»: вдих на комі, повторена нота відділена, легато, сповільнення в кінці ──
{
  const notes = (d: NotaDoc, o: Parameters<typeof toMidi>[1]) =>
    parseMidi(toMidi(d, o).bytes).notes.sort((a, b) => a.start - b.start || a.key - b.key)
  const bar = (evs: { n: string; l?: string; sl?: "(" | ")" }[], first = false) =>
    ({ ...(first ? { key: 0, time: "4/4" } : {}), s: [{ v: [evs.map((e) => ({ d: "4", n: [e.n], ...(e.l ? { l: [e.l] } : {}), ...(e.sl ? { sl: e.sl } : {}) }))] }] }) as NotaMeasure
  const doc: NotaDoc = {
    nota: 1,
    meta: { title: "т" },
    parts: [{ id: "P1", name: "Голос", program: 52, staves: [{ clef: "G" }] }],
    measures: [
      bar([{ n: "C4", l: "Сла-" }, { n: "D4", l: "ва," }, { n: "E4", l: "сла-" }, { n: "E4", l: "ва" }], true),
      bar([{ n: "F4", l: "Бо-", sl: "(" }, { n: "G4" }, { n: "A4", sl: ")" }, { n: "G4", l: "гу." }]),
      bar([{ n: "C4", l: "А-" }, { n: "D4", l: "мінь" }, { n: "E4" }, { n: "C4" }]),
    ],
  }
  const plain = notes(doc, { humanize: true, perform: false })
  const played = notes(doc, { humanize: true, perform: true })
  const len = (list: typeof plain, i: number) => list[i].end - list[i].start
  check("вдих на комі: нота «ва,» коротша, ніж рівно по сітці", len(played, 1) < len(plain, 1), true)
  check("повторена нота («сла-ва» на E4) відділена від наступної", played[3].start - played[2].end > 0, true)
  check("під лігою ноти з'єднані (наступна вступає до кінця попередньої)", played[4].end >= played[5].start, true)
  const tl = (o: Parameters<typeof toMidi>[1]) => toMidi(doc, o).timeline.duration
  check("наприкінці сповільнення: твір трохи довший", tl({ humanize: true, perform: true }) > tl({ humanize: true, perform: false }), true)
  check("з метрономом темп рівний (вправа)", Math.abs(tl({ humanize: true, perform: true, metronome: true }) - tl({ humanize: true, perform: false, metronome: true })) < 0.01, true)
  check("перевірки й проба (humanize: false) — рівно по сітці, як і було", notes(doc, { humanize: false }).map((n) => n.end - n.start).slice(0, 2), notes(doc, { humanize: false, perform: false }).map((n) => n.end - n.start).slice(0, 2))
}

// ── (l) Словесні вказівки: темп словом, rit. і a tempo, cresc. словом, характер ──
{
  const q = (n: string, txt?: string) => ({ d: "4", n: [n], ...(txt ? { txt } : {}) })
  const piece = (tempo: NotaMeasure["tempo"], bars: ReturnType<typeof q>[][]): NotaDoc =>
    ({
      nota: 1,
      meta: { title: "т" },
      parts: [{ id: "P1", name: "Скрипка", program: 40, staves: [{ clef: "G" }] }],
      measures: bars.map((b, i) => ({ ...(i === 0 ? { key: 0, time: "4/4", ...(tempo ? { tempo } : {}) } : {}), s: [{ v: [b] }] })),
    }) as NotaDoc
  const four = (txt?: string) => [q("C5", txt), q("D5"), q("E5"), q("F5")]
  const dur = (d: NotaDoc) => toMidi(d, { humanize: false }).timeline.duration
  check("«Adagio» без числа — 66 чвертей на хвилину, а не 96", Math.round(dur(piece({ text: "Adagio" }, [four()])) * 10) / 10, Math.round((4 * 60 / 66) * 10) / 10)
  check("«Умеренно» без числа — 92", Math.round(dur(piece({ text: "Умеренно" }, [four()])) * 10) / 10, Math.round((4 * 60 / 92) * 10) / 10)
  const rit = dur(piece({ bpm: 96 }, [four(), four("rit."), four("a tempo"), four()]))
  const plain = dur(piece({ bpm: 96 }, [four(), four(), four(), four()]))
  check("rit. сповільнює, a tempo повертає: довше лише на такт сповільнення", rit > plain && rit - plain < 0.5, true)
  // Відносний темп над тактом чи нотою: «Meno mosso» — повільніше записаного, «Più mosso» — швидше, «a tempo» — назад.
  const withTempo = (text: string, onNote = false): NotaDoc => {
    const d = piece({ bpm: 96 }, [four(), four(), four()])
    if (onNote) (d.measures[1].s[0].v[0][2] as { tempo?: object }).tempo = { text }
    else d.measures[1].tempo = { text }
    return d
  }
  const base3 = dur(piece({ bpm: 96 }, [four(), four(), four()]))
  check("«Meno mosso» над тактом — повільніше, «Più mosso» — швидше (раніше обидва давали 108)", [dur(withTempo("Meno mosso")) > base3, dur(withTempo("Più mosso")) < base3], [true, true])
  check("… над нотою посеред такту — діє з цієї ноти: менше, ніж з початку такту", dur(withTempo("Meno mosso", true)) > base3 && dur(withTempo("Meno mosso", true)) < dur(withTempo("Meno mosso")), true)
  const back = piece({ bpm: 96 }, [four(), four(), four()])
  back.measures[1].tempo = { text: "Meno mosso" }
  back.measures[2].tempo = { text: "a tempo" }
  check("«a tempo» над тактом повертає записаний темп", Math.round((dur(back) - base3) * 1000) > 0 && dur(back) < dur(withTempo("Meno mosso")), true)
  // «♩ = ♩.» при зміні розміру: попередня чверть дорівнює новій чверті з крапкою — такт 12/8 триває стільки ж,
  // скільки такт 4/4 (чотири частки), а без знака — у півтора раза довше (вісімки тримають свою швидкість).
  const e8 = (p: string): NotaEvent => ({ d: "8", n: [p] }) as NotaEvent
  const twelve = (): NotaEvent[] => Array.from({ length: 12 }, () => e8("C5"))
  const meter = (eq: boolean): NotaDoc => {
    const d = piece({ bpm: 60 }, [four(), twelve()])
    d.measures[1].time = "12/8"
    if (eq) d.measures[1].tempo = { text: "\u2669 = \u2669." }
    return d
  }
  check("«♩ = ♩.» при зміні 4/4 → 12/8: такт 12/8 триває як такт 4/4 (4 с при 60), без знака — 6 с", [Math.round(dur(meter(true))), Math.round(dur(meter(false)))], [8, 10])
  check("знак «нота = нота» читається з надпису темпу: ♩ = ♩. → 1,5; ♩. = ♩ → 2/3; ♪ = ♪ — не зміна", [directionsOf("\u2669 = \u2669.").find((x) => x.kind === "tempo-eq"), directionsOf("Meno mosso \u2669. = \u2669").find((x) => x.kind === "tempo-eq"), directionsOf("\u266A = \u266A").some((x) => x.kind === "tempo-eq")], [{ kind: "tempo-eq", factor: 1.5 }, { kind: "tempo-eq", factor: 1 / 1.5 }, false])
  check("слово темпу на початку твору — темп за словом, як і було («Vivo» тепер теж слово темпу)", [Math.round(dur(piece({ text: "Con moto" }, [four()])) * 10) / 10, dur(piece({ text: "Vivo" }, [four()])) < dur(piece({ text: "Moderato" }, [four()]))], [Math.round((4 * 60 / 108) * 10) / 10, true])
  // Темп — один на всіх: «rit.» над другим нотоносцем чи в другому голосі звучить так само (звірка сканера 06.10).
  const duo = (lower: ReturnType<typeof q>[][], second?: ReturnType<typeof q>[][]): NotaDoc =>
    ({
      nota: 1,
      meta: { title: "т" },
      parts: [{ id: "P1", name: "S", program: 52, staves: [{ clef: "G" }] }, { id: "P2", name: "A", program: 52, staves: [{ clef: "G" }] }],
      measures: lower.map((b, i) => ({ ...(i === 0 ? { key: 0, time: "4/4", tempo: { bpm: 96 } } : {}), s: [{ v: second ? [four(), second[i]] : [four()] }, { v: [b] }] })),
    }) as NotaDoc
  const lowerRit = dur(duo([four(), four("rit."), four("a tempo"), four()]))
  const voiceRit = dur(duo([four(), four(), four(), four()], [four(), four("rit."), four("a tempo"), four()]))
  const bothRit = dur({ ...duo([four(), four("rit."), four("a tempo"), four()]), measures: duo([four(), four("rit."), four("a tempo"), four()]).measures.map((m, i) => (i === 1 ? { ...m, s: [{ v: [four("rit.")] }, m.s[1]] } : m)) } as NotaDoc)
  check("rit. над другим нотоносцем і в другому голосі звучить, як над першим; на двох одразу — один раз", [lowerRit, voiceRit, bothRit].map((x) => Math.round((x - rit) * 1000)), [0, 0, 0])
  // Фермата — одна на всіх: лише над другим нотоносцем — та сама зупинка; над обома — одна, не дві.
  const held = (art: boolean) => [q("C5"), q("D5"), q("E5"), { ...q("F5"), ...(art ? { art: ["fermata"] } : {}) } as ReturnType<typeof q>]
  const two = (upper: boolean, lower: boolean): NotaDoc => ({ ...duo([held(lower)]), measures: duo([held(lower)]).measures.map((m) => ({ ...m, s: [{ v: [held(upper)] }, m.s[1]] })) }) as NotaDoc
  const fUp = dur(two(true, false))
  check("фермата над другим нотоносцем звучить, як над першим; над обома — один раз", [dur(two(false, false)) < fUp, Math.round((dur(two(false, true)) - fUp) * 1000), Math.round((dur(two(true, true)) - fUp) * 1000)], [true, 0, 0])
  // Довга нота з ферматою у верхньому голосі, а в нижньому — рух і фермата на останній чверті (друк «Новый год —
  // особый праздник»): зупинка — на останній чверті; такт довший рівно настільки, як від однієї фермати на чверті.
  const longTop: NotaDoc = { ...duo([held(true)]), measures: duo([held(true)]).measures.map((m) => ({ ...m, s: [{ v: [[q("C5"), { d: "2.", n: ["D5"], art: ["fermata"] } as unknown as ReturnType<typeof q>]] }, m.s[1]] })) } as NotaDoc
  check("фермата на довгій ноті й на останній чверті іншого голосу — зупинка там, де вони збігаються, а не на всю довгу ноту", Math.round((dur(longTop) - fUp) * 1000), 0)
  // Фермата над паузою (сканер тепер її записує): витримана тиша — так само довша, як і нота з ферматою.
  const restHold = (art: boolean) => dur(piece({ bpm: 96 }, [[q("C5"), q("D5"), q("E5"), { d: "4", r: true, ...(art ? { art: ["fermata"] } : {}) } as unknown as ReturnType<typeof q>], four()]))
  check("фермата над паузою подовжує паузу", restHold(true) > restHold(false) + 0.2, true)
  // Провідний голос — перший, де є ноти: порожній стан соліста над хором не рве фразу в кожному такті.
  const tune = [four(), four(), four(), four()]
  const silentTop = { ...duo(tune), measures: duo(tune).measures.map((m) => ({ ...m, s: [{ v: [[{ d: "m", r: true }]] }, m.s[1]] })) } as NotaDoc
  const alone = { ...duo(tune), parts: duo(tune).parts.slice(1), measures: duo(tune).measures.map((m) => ({ ...m, s: [m.s[1]] })) } as NotaDoc
  const played = (d: NotaDoc) => Math.round(toMidi(d, { humanize: true, perform: true }).timeline.duration * 1000)
  check("порожній верхній нотоносець не міняє фразування: тривалість та сама, що й без нього", played(silentTop), played(alone))
  const vel = (d: NotaDoc) => parseMidi(toMidi(d, { humanize: false }).bytes).notes.map((n) => n.velocity)
  const v = vel(piece({ bpm: 96 }, [four("cresc."), [q("C5"), q("D5"), q("E5"), { d: "4", n: ["F5"], dyn: "f" } as ReturnType<typeof q>]]))
  check("cresc. словом — гучність росте до наступної динаміки", v[0] < v[3] && v[3] < v[6], true)
  // Вилки поспіль («< >»): вершина — на ноті, де вони сходяться; друга повертає гучність до початкової.
  const h = (n: string, hp?: "<" | ">" | "!") => ({ d: "4", n: [n], ...(hp ? { hp } : {}) }) as ReturnType<typeof q>
  const rel = (bars: ReturnType<typeof q>[][]) => {
    const list = vel(piece({ bpm: 96 }, bars))
    return list.map((x) => Math.round(x - list[0]))
  }
  check("вилки поспіль «< >» (кінець першої й початок другої на одній ноті): вершина на цій ноті, далі — назад до початкової гучності", rel([[h("C5", "<"), h("D5"), h("E5", ">"), h("F5")], [h("G5", "!"), q("A5"), q("B5"), q("C6")]]), [0, 9, 18, 9, 0, 0, 0, 0])
  check("… те саме, коли кінець першої записано окремо («!» на ноті перед другою)", rel([[h("C5", "<"), h("D5", "!"), h("E5", ">"), h("F5")], [h("G5", "!"), q("A5"), q("B5"), q("C6")]]), [0, 18, 18, 9, 0, 0, 0, 0])
  check("… окрема вилка — як і раніше: на рівень униз і назад", rel([[h("C5", ">"), h("D5"), h("E5", "!"), h("F5")]]), [0, -9, -18, 0])
  check("… вилки, між якими минув такт, не зчеплені: друга знову від рівня динаміки", rel([[h("C5", "<"), h("D5", "!"), q("E5"), q("F5")], four(), [h("C5", ">"), h("D5", "!"), q("E5"), q("F5")]]).slice(8, 10), [0, -18])
  // Початок вилки в одному голосі, кінець — в іншому (так стоять знаки в хорових нотах: два голоси на нотоносці).
  const twoVoices = (up: ReturnType<typeof q>[], low: ReturnType<typeof q>[]): NotaDoc =>
    ({
      nota: 1,
      meta: { title: "т" },
      parts: [{ id: "P1", name: "Хор", program: 52, staves: [{ clef: "G" }] }],
      measures: [
        { key: 0, time: "4/4", tempo: { bpm: 96 }, s: [{ v: [up, low] }] },
        { s: [{ v: [four(), four().map((x) => ({ ...x, n: ["C4"] }))] }] },
      ],
    }) as NotaDoc
  const byBeat = (d: NotaDoc) => {
    const list = parseMidi(toMidi(d, { humanize: false }).bytes).notes.sort((a, b) => a.start - b.start || a.key - b.key)
    return list.map((n) => Math.round(n.velocity - list[list.length - 1].velocity))
  }
  check(
    "початок вилки в другому голосі, кінець — у першому (в тому ж такті): обидва голоси ростуть до ноти з «!», далі — звичайна гучність",
    byBeat(twoVoices([h("C5"), h("D5"), h("E5", "!"), h("F5")], [h("C4", "<"), h("D4"), h("E4"), h("F4")])),
    [0, 0, 9, 9, 18, 18, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  )
  check(
    "… вилка над станом і під ним (два початки й два кінці в один мить) — одна вилка, а не «вилка над однією нотою»",
    byBeat(twoVoices([h("C5", "<"), h("D5"), h("E5", "!"), h("F5")], [h("C4", "<"), h("D4"), h("E4", "!"), h("F4")])),
    [0, 0, 9, 9, 18, 18, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  )
  // Вилка над однією нотою кінчається на паузі за нею (сканер: затихання на останньому довгому звуці фрази).
  const hpRest = vel(piece({ bpm: 96 }, [[{ d: "4", n: ["C5"], hp: ">" } as ReturnType<typeof q>, { d: "4", r: true, hp: "!" } as unknown as ReturnType<typeof q>, q("D5"), q("E5")], four()]))
  check("вилка, що кінчається на паузі, далі не тягнеться: усі ноти — на звичайній гучності (удар ноти під вилкою той самий)", new Set(hpRest).size, 1)
  // …а сама вилка над одним звуком веде гучність усередині ноти (CC 11): у голосу — спад до тихого, у фортепіано — нічого.
  const fadeDoc = (program: number, hp: "<" | ">"): NotaDoc =>
    ({
      nota: 1,
      meta: { title: "т" },
      parts: [{ id: "P1", name: "Голос", program, staves: [{ clef: "G" }] }],
      measures: [
        { key: 0, time: "4/4", s: [{ v: [[q("C5"), q("D5"), q("E5"), q("F5")]] }] },
        { s: [{ v: [[{ d: "2.", n: ["G5"], hp }, { d: "4", r: true, hp: "!" }]] }] },
      ],
    }) as NotaDoc
  const cc11 = (d: NotaDoc) => {
    const bytes = toMidi(d, { humanize: true }).bytes
    const out: number[] = []
    for (let i = 0; i + 2 < bytes.length; i++) if ((bytes[i] & 0xf0) === 0xb0 && bytes[i + 1] === 11 && bytes[i + 2] < 128) out.push(bytes[i + 2])
    return out
  }
  const down = cc11(fadeDoc(52, ">"))
  const up = cc11(fadeDoc(52, "<"))
  check("вилка над одним довгим звуком у хору: гучність усередині ноти спадає до тихого (CC 11 кінчається нижче 60)", [down[down.length - 1] < 60, Math.max(...down.slice(-20)) >= 110], [true, true])
  check("… а наростання — росте до кінця ноти", up[up.length - 1] > 118, true)
  check("… у фортепіано дуг гучності немає — нота згасає сама", cc11(fadeDoc(0, ">")).length, 0)
  // «>!» / «<!» — вилка над однією цією нотою (сканер: вилка над однією вертикаллю). Раніше її кінець ставився на
  // наступну подію: наступна нота звучала на рівень тихіше, а гучність усередині самої ноти не йшла.
  const single = (hp: "<!" | ">!") => ({ d: "4", n: ["C5"], hp }) as unknown as ReturnType<typeof q>
  check("вилка над однією нотою («>!»): наступні ноти — на звичайній гучності", new Set(vel(piece({ bpm: 96 }, [[single(">!"), q("D5"), q("E5"), q("F5")], four()]))).size, 1)
  const fadeOne = { ...fadeDoc(52, ">"), measures: [fadeDoc(52, ">").measures[0], { s: [{ v: [[{ d: "2.", n: ["G5"], hp: ">!" }, q("A5")]] }] }] } as unknown as NotaDoc
  const downOne = cc11(fadeOne)
  check("… гучність усередині неї спадає до тихого, а на наступній ноті повертається", [Math.min(...downOne) < 60, downOne[downOne.length - 1] >= 100], [true, true])
  const mark = (n: string, extra: object) => ({ d: "4", n: [n], ...extra }) as unknown as ReturnType<typeof q>
  // «a tempo» над паузою (після фермати й паузи; над паузою соліста, коли хор бере затакт) — сканер пише її на
  // паузі: попередній темп вертається з паузи, а не з ноти перед нею.
  const backDoc = piece({ bpm: 96 }, [
    [mark("C5", { txt: "rit." }), q("D5"), q("E5"), q("F5")],
    [{ d: "2", n: ["G5"] } as unknown as ReturnType<typeof q>, { d: "2", r: true, txt: "a tempo" } as unknown as ReturnType<typeof q>],
    four(),
  ])
  const backTempos = parseMidi(toMidi(backDoc, { humanize: false }).bytes).tempos
  const atRest = backTempos.filter((t) => t.tick === 6 * 480)
  const before = backTempos.filter((t) => t.tick < 6 * 480 && t.tick > 0)
  check("«a tempo» на паузі: темп вертається з паузи, до неї — сповільнення", [atRest.length > 0 && Math.round(60000000 / atRest[atRest.length - 1].usPerQuarter), before.length > 0 && before.every((t) => 60000000 / t.usPerQuarter <= 96.01)], [96, true])
  // Затихання, на кінці якого стоїть f (subito): f — не мета вилки. Раніше ноти під «затиханням» росли до f.
  const sub = vel(piece({ bpm: 96 }, [[mark("C5", { dyn: "mf" }), h("D5", ">"), h("E5"), h("F5")], [mark("G5", { dyn: "f", hp: "!" }), q("A5"), q("B5"), q("C6")]]))
  check("затихання, а на його кінці f: ноти під вилкою тихішають, f — з ноти, де він стоїть", [sub[2] < sub[1], sub[3] < sub[2], sub[4] > sub[1], sub[5] === sub[4]], [true, true, true, true])
  // Другий голос вступає посеред наростання зі своїм рівнем (тим самим) і своєю вилкою — наростання не глухне.
  const enter = parseMidi(toMidi(twoVoices([mark("C5", { dyn: "mp", hp: "<" }), h("D5"), h("E5"), h("F5", "!")], [{ d: "4", r: true } as unknown as ReturnType<typeof q>, mark("D4", { dyn: "mp", hp: "<" }), h("E4"), h("F4", "!")]), { humanize: false }).bytes)
    .notes.filter((n) => n.start < 4 * 480)
    .sort((a, b) => a.start - b.start || a.key - b.key)
  check("вступ другого голосу посеред наростання (той самий рівень і своя вилка): до кінця вилки гучність росте", [enter[enter.length - 1].velocity > enter[1].velocity, enter[enter.length - 2].velocity > enter[2].velocity], [true, true])
  // Динаміка діє на весь нотоносець із миті, де стоїть, у якому б голосі її не записано. Голоси такту обходяться
  // по черзі, і рівень «на ходу» діяв не за часом: «f» другого голосу перший чув лише з наступного такту, а «f»
  // першого голосу з третьої долі другий грав уже з першої.
  const byVoice = (d: NotaDoc) => {
    const n = parseMidi(toMidi(d, { humanize: false }).bytes).notes.sort((x, y) => x.start - y.start || y.key - x.key)
    return [n.filter((x) => x.key >= 72).map((x) => x.velocity), n.filter((x) => x.key < 72).map((x) => x.velocity)]
  }
  const lowLine = (extra: object) => [q("C4"), q("C4"), mark("C4", extra), q("C4")]
  const lowF = byVoice(twoVoices(four(), lowLine({ dyn: "f" })))
  check("f у другого голосу з третьої долі: обидва голоси стану гучнішають із третьої долі", [lowF[0].slice(0, 4), lowF[1].slice(0, 4)], [[72, 72, 86, 86], [72, 72, 86, 86]])
  const upF = byVoice(twoVoices([q("C5"), q("D5"), mark("E5", { dyn: "f" }), q("F5")], lowLine({})))
  check("f у першого голосу з третьої долі: другий голос до неї грає на попередньому рівні", upF[1].slice(0, 4), [72, 72, 86, 86])
  // Двом голосам стану в одну мить надруковано різне (тенорові «p» над станом, басові «mf» під ним): кожному своє.
  const split = byVoice(twoVoices([mark("C5", { dyn: "p" }), q("D5"), q("E5"), q("F5")], [mark("C4", { dyn: "mf" }), q("C4"), q("C4"), q("C4")]))
  check("двом голосам стану в одну мить різна динаміка (p і mf): кожен тримає свою й у наступному такті", [new Set(split[0]).size, split[0][0], new Set(split[1]).size, split[1][0]], [1, 43, 1, 68])
  // Рояль — одна партія на двох станах: динаміка й вилка, надруковані між станами (записані біля ноти одного з
  // них), — обом рукам. Раніше рука, біля якої їх не записано, грала на звичайній гучності.
  const grand = (right: object[], left: object[], next?: [object[], object[]]): NotaDoc =>
    ({
      nota: 1,
      meta: { title: "т" },
      parts: [{ id: "P1", name: "Piano", program: 0, staves: [{ clef: "G" }, { clef: "F" }] }],
      measures: [
        { key: 0, time: "4/4", tempo: { bpm: 96 }, s: [{ v: [right] }, { v: [left] }] },
        { s: [{ v: [next?.[0] ?? four()] }, { v: [next?.[1] ?? [q("C3"), q("C3"), q("C3"), q("C3")]] }] },
      ],
    }) as unknown as NotaDoc
  const hands = (d: NotaDoc) => {
    const n = parseMidi(toMidi(d, { humanize: false }).bytes).notes.sort((x, y) => x.start - y.start || y.key - x.key)
    return [n.filter((x) => x.key >= 60).map((x) => x.velocity), n.filter((x) => x.key < 60).map((x) => x.velocity)]
  }
  const leftP = hands(grand(four(), [mark("C3", { dyn: "p" }), q("C3"), q("C3"), q("C3")]))
  check("рояль: «p», записане біля лівої руки, — обом рукам", [new Set(leftP[0]).size, leftP[0][0], leftP[1][0]], [1, 43, 43])
  const both = hands(grand([mark("C5", { dyn: "mf" }), q("D5"), q("E5"), q("F5")], [mark("C3", { dyn: "p" }), q("C3"), q("C3"), q("C3")]))
  check("рояль: правій руці «mf», лівій «p» в одну мить — кожній своє, і в наступному такті", [new Set(both[0]).size, both[0][0], new Set(both[1]).size, both[1][0]], [1, 68, 1, 43])
  const swell = hands(grand(four(), [mark("C3", { dyn: "p", hp: "<" }), q("C3"), q("C3"), q("C3")], [[mark("C5", { dyn: "f" }), q("D5"), q("E5"), q("F5")], [mark("C3", { hp: "!" }), q("C3"), q("C3"), q("C3")]]))
  check("рояль: наростання, записане біля лівої руки, — в обох руках, до f", [swell[0][3] > swell[0][0], swell[1][3] > swell[1][0], swell[0][4], swell[1][4]], [true, true, 86, 86])
  const lens = (d: NotaDoc) => parseMidi(toMidi(d, { humanize: false }).bytes).notes.map((n) => n.end - n.start)
  const st = lens(piece({ bpm: 96 }, [four("staccato")]))
  const lg = lens(piece({ bpm: 96 }, [four("cantabile")]))
  check("«staccato» словом — ноти коротші, «cantabile» — зв'язні", st[1] < lg[1] && lg[1] >= 480, true)
}

// ── (m) Знаки нотного письма: форшлаг, трель, мордент, групето, арпеджіо, тремоло, 8va, педаль,
//        глісандо, цезура, портато — звучать так, як їх грає музикант ─────────────────────────
{
  const one = (ev: Record<string, unknown>, program = 0, next?: Record<string, unknown>): NotaDoc =>
    ({
      nota: 1,
      meta: { title: "т" },
      parts: [{ id: "P1", name: "Рояль", program, staves: [{ clef: "G" }] }],
      measures: [{ key: 0, time: "4/4", tempo: { bpm: 60 }, s: [{ v: [[{ d: "2", n: ["C5"], ...ev }, ...(next ? [{ d: "2", n: ["C5"], ...next }] : [{ d: "2", r: true }])]] }] }],
    }) as NotaDoc
  const keysOf = (d: NotaDoc) => parseMidi(toMidi(d, { humanize: false }).bytes).notes.sort((a, b) => a.start - b.start || a.key - b.key)
  check("трель: до-ре-до-ре… закінчується до", (() => { const k = keysOf(one({ art: ["trill"] })).map((n) => n.key); return [k[0], k[1], k[k.length - 1], k.length >= 7] })(), [72, 74, 72, true])
  check("мордент: до-сі-до; пральтриллер: до-ре-до", [keysOf(one({ art: ["mordent"] })).map((n) => n.key), keysOf(one({ art: ["prall"] })).map((n) => n.key)], [[72, 71, 72], [72, 74, 72]])
  check("групето: ре-до-сі-до", keysOf(one({ art: ["turn"] })).map((n) => n.key), [74, 72, 71, 72])
  const arp = keysOf(one({ n: ["C4", "E4", "G4"], art: ["arpeggio"] }))
  check("арпеджіо: звуки акорду по черзі знизу вгору", [arp.map((n) => n.key), arp[0].start < arp[1].start && arp[1].start < arp[2].start], [[60, 64, 67], true])
  check("тремоло 3 риски на половинній (60 уд/хв): тридцять другі — 16 ударів", keysOf(one({ trem: 3 })).length, 16)
  check("8va: звучить октавою вище", keysOf(one({ ott: 1 })).map((n) => n.key), [84])
  const grace = one({}, 0)
  grace.measures[0].s[0].v[0].unshift({ d: "8", n: ["D5"], grace: true } as never)
  const g = keysOf(grace)
  check("форшлаг звучить перед нотою (раніше його не було чути)", [g.map((n) => n.key), g[0].start < g[1].start], [[74, 72], true])
  const ped = parseMidi(toMidi(one({ ped: "d" }, 0, { ped: "u" }), { humanize: false }).bytes)
  void ped
  const pedBytes = toMidi(one({ ped: "d" }, 0, { ped: "u" }), { humanize: false }).bytes
  let cc64 = 0
  for (let i = 0; i + 2 < pedBytes.length; i++) if ((pedBytes[i] & 0xf0) === 0xb0 && pedBytes[i + 1] === 64) cc64++
  check("педаль: натиснути й відпустити (CC 64)", cc64, 2)
  const gl = keysOf(({ ...one({ gl: true }, 40, { n: ["G5"] }) } as NotaDoc))
  check("глісандо скрипки до5 → соль5: пробіжка хроматично між ними", gl.map((n) => n.key), [72, 73, 74, 75, 76, 77, 78, 79])
  const dur = (d: NotaDoc) => toMidi(d, { humanize: false }).timeline.duration
  check("цезура: перед наступною нотою перерва (твір довший)", dur(one({ art: ["caesura"] }, 0, {})) > dur(one({}, 0, {})), true)
  const len = (d: NotaDoc) => keysOf(d).map((n) => n.end - n.start)[0]
  check("портато: коротше за звичайну, довше за стакато", len(one({ art: ["portato"] })) < len(one({})) && len(one({ art: ["portato"] })) > len(one({ art: ["staccato"] })), true)
}

// ── Партії йдуть разом (29.09, власник: «партії розбалансовані по тактах») ──────────────
// «Виконавець» зсуває ноти на дробові тіки; дельти з дробом губили частки тіку в кожній події,
// і за твір доріжки розходились на долі й такти. Кожна нота файлу — там, де її показує шкала.
{
  const doc = newScore({ template: "choir", measures: 64, time: "4/4" })
  const tunes = [
    ["C5", "D5", "E5", "D5"],
    ["E4", "F4", "G4", "F4"],
    ["G3", "A3", "C4", "B3"],
    ["C3", "D3", "C3", "G2"],
  ]
  doc.measures.forEach((m, mi) => {
    m.s.forEach((sm, s) => {
      sm.v = [0, 1].map((v) => tunes[s * 2 + v].map((n, k) => ({ d: "4", n: [n], ...(s === 0 && v === 0 ? { l: [k === 3 && mi % 2 ? "Бог," : "сла-"] } : {}) }))) as never
    })
  })
  // Шкала (підсвічування) — мить, коли нота ЗВУЧИТЬ; у файлі з випередженням (lib/nota/onset-lead.ts) нота хору
  // береться раніше — до 120 мс; без випередження — точно там, де її показує шкала.
  const drift = (onsetLead: boolean) => {
  const midi = toMidi(doc, { humanize: true, perform: true, verses: true, onsetLead })
  const parsed = parseMidi(midi.bytes)
  const tempos = [...parsed.tempos].sort((a, b) => a.tick - b.tick)
  const sec = (tick: number) => {
    let s = 0
    let prev = 0
    let us = 500000
    for (const t of tempos) {
      if (t.tick > tick) break
      s += ((t.tick - prev) / parsed.division) * (us / 1e6)
      prev = t.tick
      us = t.usPerQuarter
    }
    return s + ((tick - prev) / parsed.division) * (us / 1e6)
  }
  // Рядок ноти — за каналом (легато-двійник рядка грає на своєму каналі, п. 66).
  const lineOfCh = new Map<number, number>()
  soundLines(doc).forEach((l, i) => {
    lineOfCh.set(l.channel, i)
    if (l.twinChannel !== undefined) lineOfCh.set(l.twinChannel, i)
  })
  let late = 0
  let early = 0
  for (const n of parsed.notes) {
    const line = lineOfCh.get(n.channel) ?? -1
    const at = sec(n.start)
    let best = Infinity
    for (const e of midi.timeline.events) if (e.line === line && Math.abs(e.start - at) < Math.abs(best)) best = at - e.start
    late = Math.max(late, best)
    early = Math.max(early, -best)
  }
  return { late, early }
  }
  const exact = drift(false)
  const worst = Math.max(exact.late, exact.early)
  check("64 такти хору: кожна нота кожної партії у файлі — вчасно (±30 мс)", worst <= 0.03 ? "так" : `ні, розійшлось на ${Math.round(worst * 1000)} мс`, "так")
  const led = drift(true)
  check("64 такти хору з випередженням: ноти не пізніше за шкалу (до 30 мс) і не раніше ніж на 150 мс", [led.late <= 0.03, led.early <= 0.15, led.early > 0.03], [true, true, true])
}

// ── Педаль фортепіано (п. 60; власник 25.11: «педаль має бути не скрізь, а лише там, де вона передбачена, або за ручним
// увімкненням» і «у паузах має звучати остання нота») ───────────────────────────────────────────────────────────────
{
  const pianoDoc = (program: number, art?: "staccato", explicit = false) => {
    const doc = newScore({ template: "piano", measures: 8, time: "4/4" })
    doc.parts.forEach((p) => (p.program = program))
    const chords = [["C4", "E4", "G4"], ["F4", "A4", "C5"], ["G4", "B4", "D5"], ["C4", "E4", "G4"]]
    const basses = ["C3", "F2", "G2", "C3"]
    doc.measures.forEach((m, mi) => {
      m.s[0].v = [[0, 1, 2, 3].map((k) => ({ d: "4", n: chords[(mi + (k >> 1)) % 4], ...(art ? { art: [art] } : {}), ...(explicit && mi === 0 && k === 0 ? { ped: "d" } : {}) }))] as never
      m.s[1].v = [[{ d: "2", n: [basses[mi % 4]] }, { d: "2", n: [basses[(mi + 1) % 4]] }]] as never
    })
    return doc
  }
  const cc64 = (bytes: Uint8Array) => {
    const out: number[] = []
    for (let i = 0; i + 2 < bytes.length; i++) if ((bytes[i] & 0xf0) === 0xb0 && bytes[i + 1] === 64 && (bytes[i + 2] === 0 || bytes[i + 2] === 127)) out.push(bytes[i + 2])
    return out
  }
  /** Події CC 64 з тіками (розбір доріжок файлу); ch — канал (обидві руки фортепіано — та сама педаль на двох). */
  const pedalAt = (bytes: Uint8Array) => {
    const out: { tick: number; down: boolean; ch: number }[] = []
    let p = 14
    while (p + 8 <= bytes.length) {
      const len = (bytes[p + 4] << 24) | (bytes[p + 5] << 16) | (bytes[p + 6] << 8) | bytes[p + 7]
      let q = p + 8
      const end = q + len
      let tick = 0
      let status = 0
      const vlq = () => {
        let v = 0
        for (;;) {
          const b = bytes[q++]
          v = (v << 7) | (b & 0x7f)
          if (!(b & 0x80)) return v
        }
      }
      while (q < end) {
        tick += vlq()
        let b = bytes[q]
        if (b >= 0x80) q++
        else b = status
        if (b === 0xff) {
          q++
          const n = vlq()
          q += n
        } else if (b === 0xf0 || b === 0xf7) {
          const n = vlq()
          q += n
        } else {
          status = b
          const kind = b & 0xf0
          const d1 = bytes[q++]
          const d2 = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[q++]
          if (kind === 0xb0 && d1 === 64) out.push({ tick, down: d2 >= 64, ch: b & 15 })
        }
      }
      p = end
    }
    return out.sort((a, b) => a.tick - b.tick)
  }
  const on = { humanize: true, perform: true }
  const auto = cc64(toMidi(pianoDoc(0), { ...on, pedal: true }).bytes)
  const alternating = auto.every((v, i) => (i % 2 === 0 ? v === 127 : v === 0))
  check("кнопка «Педаль»: педаль сама — змінюється з гармонією, натиснути/відпустити по черзі", [auto.length >= 16, alternating], [true, true])
  check("типово (власник 25.11) — педалі немає там, де її не позначено в нотах", cc64(toMidi(pianoDoc(0), on).bytes).length, 0)
  check("autoPedal — старе ім'я кнопки «Педаль»", cc64(toMidi(pianoDoc(0), { ...on, autoPedal: true }).bytes).length, auto.length)
  check("педаль позначено в нотах — звучить і без кнопки", cc64(toMidi(pianoDoc(0, undefined, true), on).bytes).length > 0, true)
  check("педаль у нотах позначено — з кнопкою лише вона (автоматичної немає)", cc64(toMidi(pianoDoc(0, undefined, true), { ...on, pedal: true }).bytes).length <= 4, true)
  check("стакато — без педалі", cc64(toMidi(pianoDoc(0, "staccato"), { ...on, pedal: true }).bytes).length, 0)
  check("рівна сітка (без «виконавця») — без педалі", cc64(toMidi(pianoDoc(0), { humanize: false, pedal: true }).bytes).length, 0)
  check("вимкнено правила інструментів (instrumentRules: false) — без педалі", cc64(toMidi(pianoDoc(0), { ...on, instrumentRules: false, pedal: true }).bytes).length, 0)
  check("не фортепіано (орган) — без педалі", cc64(toMidi(pianoDoc(19), { ...on, pedal: true }).bytes).length, 0)

  // Пауза у фразі: такт 1 — акорд соль на дві долі, далі пауза на дві долі (обидві руки), такт 2 — до мажор.
  const T = 480
  const BAR = 4 * T
  const restDoc = (opt: { art?: Articulation; longRest?: boolean; melody?: string } = {}) => {
    const doc = newScore({ template: opt.melody ? "melody-piano" : "piano", measures: 6, time: "4/4" })
    const pianoStaff = opt.melody ? 1 : 0
    if (opt.melody) doc.parts[0].program = 73
    const rh = (n: string[], d: string, art?: Articulation) => ({ d, n, ...(art ? { art: [art] } : {}) })
    const rows: [NotaEvent[], NotaEvent[]][] = [
      [[rh(["C4", "E4", "G4"], "4"), rh(["C4", "E4", "G4"], "4"), rh(["D4", "F4", "A4"], "4"), rh(["D4", "F4", "A4"], "4")], [rh(["C3"], "2"), rh(["D3"], "2")]],
      [[rh(["B3", "D4", "G4"], "2", opt.art), { d: "2", r: true } as NotaEvent], [rh(["G2"], "2", opt.art), { d: "2", r: true } as NotaEvent]],
      ...(opt.longRest ? [[[{ d: "m", r: true } as NotaEvent], [{ d: "m", r: true } as NotaEvent]] as [NotaEvent[], NotaEvent[]]] : []),
      [[rh(["C4", "E4", "G4"], "4"), rh(["C4", "E4", "G4"], "4"), rh(["E4", "G4", "C5"], "4"), rh(["E4", "G4", "C5"], "4")], [rh(["C3"], "2"), rh(["C3"], "2")]],
      [[rh(["F4", "A4", "C5"], "2"), rh(["G4", "B4", "D5"], "2")], [rh(["F2"], "2"), rh(["G2"], "2")]],
      [[rh(["E4", "G4", "C5"], "1")], [rh(["C3"], "1")]],
    ]
    doc.measures = doc.measures.slice(0, rows.length)
    doc.measures.forEach((m, mi) => {
      m.s[pianoStaff].v = [rows[mi][0]] as never
      m.s[pianoStaff + 1].v = [rows[mi][1]] as never
      if (opt.melody) m.s[0].v = [mi === 1 ? [{ d: "2", r: true }, { d: "4", r: true }, { d: "4", n: [opt.melody] }] : [{ d: "m", r: true }]] as never
    })
    return doc
  }
  /** Де педаль знято вперше після акорду перед паузою (такт 1, доля 1). */
  const liftAfterChord = (doc: NotaDoc, extra: object = {}) => pedalAt(toMidi(doc, { ...on, pedal: true, ...extra }).bytes).find((e) => !e.down && e.tick > BAR + T / 2)?.tick ?? -1
  const near = (tick: number, want: number) => Math.abs(tick - want) <= T / 8
  const plain = liftAfterChord(restDoc())
  check("кнопка «Педаль»: у паузі акорд звучить — педаль знято лише з новим акордом (такт 2), а не там, де скінчились ноти", near(plain, 2 * BAR) ? "з новим акордом" : `на ${(plain - BAR) / T} долі такту 1`, "з новим акордом")
  check("… як до 25.11 (pedalRests: false) — знято там, де скінчились ноти (доля 3 такту 1)", near(liftAfterChord(restDoc(), { pedalRests: false }), BAR + 2 * T), true)
  check("… ноти перед паузою — стакато: педаль знято разом із ними", near(liftAfterChord(restDoc({ art: "staccato" })), BAR + 2 * T), true)
  check("… перед паузою цезура: педаль знято разом із нотою", near(liftAfterChord(restDoc({ art: "caesura" })), BAR + 2 * T), true)
  check("… перед паузою знак вдиху: педаль знято разом із нотою", near(liftAfterChord(restDoc({ art: "breath" })), BAR + 2 * T), true)
  check("… тиша довша за такт: акорд звучить такт, далі педаль знято (доля 3 такту 2)", near(liftAfterChord(restDoc({ longRest: true })), 2 * BAR + 2 * T), true)
  check("… у паузі флейта грає фа (не з акорду соль): педаль знято на її ноті (доля 4)", near(liftAfterChord(restDoc({ melody: "F5" })), BAR + 3 * T), true)
  check("… у паузі флейта грає ре (з акорду соль): педаль тримається до нового акорду", near(liftAfterChord(restDoc({ melody: "D5" })), 2 * BAR), true)
  const all = pedalAt(toMidi(restDoc(), { ...on, pedal: true }).bytes)
  const seq = all.filter((e) => e.ch === all[0]?.ch)
  check("… натиснути/відпустити по черзі, у кінці — відпущено", [seq.every((e, i) => e.down === (i % 2 === 0)), seq[seq.length - 1]?.down], [true, false])
  check("без кнопки в нотах із паузою — педалі немає", pedalAt(toMidi(restDoc(), on).bytes).length, 0)

  // Кнопку видно лише там, де вона щось змінює.
  check("кнопка «Педаль»: фортепіано без позначеної педалі — потрібна", pedalChoice(pianoDoc(0)), true)
  check("… педаль позначено в нотах — не потрібна (звучить позначена)", pedalChoice(pianoDoc(0, undefined, true)), false)
  check("… хор — не потрібна", pedalChoice(newScore({ template: "choir", measures: 2 })), false)
  check("… хор, а в мікшері вибрано рояль — потрібна", pedalChoice(newScore({ template: "choir", measures: 2 }), { Сопрано: 0 }), true)
}

// ── Орган легато (п. 60, «гра за правилами інструментів») ───────────────────────────────
{
  const organ = oneStaff({ program: 19 }, "G", ["C4", "E4", "G4", "C5"])
  const lens = (rules: boolean) => {
    const p = parseMidi(toMidi(organ, { humanize: true, perform: true, instrumentRules: rules, onsetLead: false }).bytes)
    const ns = [...p.notes].sort((a, b) => a.start - b.start)
    return ns.slice(0, 3).map((n, i) => (ns[i + 1].start - n.end) / p.division)
  }
  check("орган за правилами — легато (без «повітря» між нотами)", lens(true).every((g) => g <= 0.02), true)
  // Два нотоносці: нижній голос «виконавець» вступає на 4–14 мс пізніше (кожна нота — по-своєму),
  // легато й там — щілина між сусідніми нотами не більша за різницю цих зсувів.
  const two = oneStaff({ program: 19 }, "G", ["C4", "E4", "G4", "C5", "B4", "A4", "G4", "F4"])
  two.parts.push({ id: "P2", name: "", program: 19, staves: [{ clef: "F" }] })
  const low = ["C3", "D3", "E3", "F3", "G3", "A3", "B3", "C4"]
  two.measures.forEach((m, i) => m.s.push({ v: [low.slice(i * 4, i * 4 + 4).map((n) => ({ d: "4", n: [n] }))] }))
  const lowGaps = (rules: boolean) => {
    const p = parseMidi(toMidi(two, { humanize: true, perform: true, instrumentRules: rules, onsetLead: false }).bytes)
    const ns = p.notes.filter((n) => n.key < 60).sort((a, b) => a.start - b.start)
    return ns.slice(0, -1).map((n, i) => (ns[i + 1].start - n.end) / p.division)
  }
  check("орган легато й у нижньому голосі (вступає пізніше)", lowGaps(true).every((g) => g <= 0.02), true)
  check("без правил — нижній голос з «повітрям»", lowGaps(false).every((g) => g > 0.02), true)
  check("без правил — як раніше, з «повітрям»", lens(false).every((g) => g > 0.05), true)
  const lensDefault = (() => {
    const p = parseMidi(toMidi(organ, { humanize: true, perform: true }).bytes)
    const ns = [...p.notes].sort((a, b) => a.start - b.start)
    return ns.slice(0, 3).map((n, i) => (ns[i + 1].start - n.end) / p.division)
  })()
  check("орган типово — легато (власник сказав «так» 30.09)", lensDefault.every((g) => g <= 0.02), true)
}

// ── Вібрато духових (п. 61, 30.09): колесо модуляції на витриманих нотах ─────────────────
{
  const cc1 = (bytes: Uint8Array) => {
    const out: number[] = []
    for (let i = 0; i + 2 < bytes.length; i++) if ((bytes[i] & 0xf0) === 0xb0 && bytes[i + 1] === 1) out.push(bytes[i + 2])
    return out
  }
  const tune = ["C5", "E5", "G5", "C6", "B5", "A5", "G5", "F5"]
  const oboe = oneStaff({ program: 68 }, "G", tune)
  // 26.12 (власник: «никаких исскуственных ситнтезирований»): вібрато колесом модуляції — генератор синтезатора, що
  // хитає запис; зі звичайних звуків його знято (lib/nota/midi.ts VIBRATO). Лишилось у попередніх варіантах 5068 і
  // 5071 — вони в переліку, щоб звучати, як звучали; на них і перевіряється сам механізм.
  check("гобой, саксофони й блокфлейта: вібрато колесом модуляції знято — звучить лише записане", [68, 64, 65, 66, 67, 74].map((pr) => cc1(toMidi(oneStaff({ program: pr }, "G", tune), { humanize: true, perform: true, vibrato: true }).bytes).length), [0, 0, 0, 0, 0, 0])
  const old = oneStaff({ program: 5068 }, "G", tune)
  const on = cc1(toMidi(old, { humanize: true, perform: true, vibrato: true }).bytes)
  // Кожна нота: 0 на початку й чотири кроки вгору до глибини ~14 центів (36 з 127, ±15 %).
  check("попередній гобой (5068) з вібрато: на кожну четвертну — рівний початок і розгортання", [on.filter((v) => v === 0).length, on.length], [8, 40])
  check("попередній гобой: глибина 12–16 центів (CC 1 = 30–42)", Math.max(...on) >= 30 && Math.max(...on) <= 42, true)
  check("типово — з вібрато (власник сказав «так» 30.09)", cc1(toMidi(old, { humanize: true, perform: true }).bytes).length, on.length)
  check("вимкнено (vibrato: false) — колеса модуляції немає", cc1(toMidi(old, { humanize: true, perform: true, vibrato: false }).bytes).length, 0)
  check("гобой рівним звуком (1068, попередній) — без вібрато", cc1(toMidi(oneStaff({ program: 1068 }, "G", tune), { humanize: true, perform: true }).bytes).length, 0)
  check("рівні гобой, кларнет і фагот — у наборі «Духові» (той самий файл)", [soundPackOf(1068), soundPackOf(1070), soundPackOf(1071), soundPackOf(1052)], ["winds", "winds", "winds", "legacy"])
  check("рівна сітка (без «виконавця») — без вібрато", cc1(toMidi(old, { humanize: false, vibrato: true }).bytes).length, 0)
  check("фортепіано — без вібрато", cc1(toMidi(oneStaff({ program: 0 }, "G", tune), { humanize: true, perform: true, vibrato: true }).bytes).length, 0)
  const fast = oneStaff({ program: 71 }, "G", tune)
  for (const m of fast.measures) for (const e of m.s[0].v[0]) e.d = "16"
  check("кларнет шістнадцятими — без вібрато", cc1(toMidi(fast, { humanize: true, perform: true, vibrato: true }).bytes).filter((v) => v > 0).length, 0)
  // Фагот і кларнет — рівним звуком (15.12, перевірка за живим еталоном: живі оркестрові ведуть ноту рівно).
  check("фагот і кларнет — без вібрато колесом (як живі в оркестрі)", [
    Math.max(0, ...cc1(toMidi(oneStaff({ program: 70 }, "F", ["C3", "E3", "G3", "C4"]), { humanize: true, perform: true, vibrato: true }).bytes)),
    Math.max(0, ...cc1(toMidi(oneStaff({ program: 71 }, "G", tune), { humanize: true, perform: true, vibrato: true }).bytes)),
  ], [0, 0])
  // Попередні гобой і фагот (VSCO, банк 5 файлів Айови, 15.12) — з вібрато, як грали; новий звук Айови — теж рівним звуком.
  const depth = (program: number, clef: "G" | "F", notes: string[]) => Math.max(0, ...cc1(toMidi(oneStaff({ program }, clef, notes), { humanize: true, perform: true }).bytes))
  check("попередні гобой і кларнет (VSCO, 5068, 5071) грають з вібрато, як грали", [depth(5068, "G", tune) === Math.max(...on), depth(5071, "G", ["C5", "E5", "G5", "C6"]) > 0], [true, true])
  void oboe
}

// ── Мідь групою в партитурі духового оркестру (п. 61, «так» власника 30.09) ────────────
{
  const band = (programs: number[], auto?: boolean): NotaDoc => ({
    nota: 1,
    meta: { title: "оркестр" },
    parts: programs.map((program, i) => ({ id: `P${i + 1}`, name: "", program, ...(auto === false && i === 0 ? { auto: false } : {}), staves: [{ clef: program === 58 || program === 57 ? "F" as const : "G" as const }] })),
    measures: [{ key: 0, time: "4/4", s: programs.map(() => ({ v: [[{ d: "1", n: ["C4"] }]] })) }],
  })
  const playing = (d: NotaDoc) => soundLines(d).map((l) => l.program)
  check("духовий оркестр: труба, тромбон, туба, валторна — групою", playing(band([56, 57, 58, 60])), [2056, 2057, 2058, 2060])
  check("дві мідні партії з фортепіано — солісти", playing(band([56, 57, 0])), [56, 57, 0])
  check("інструмент вибрала людина — лишається солістом", playing(band([56, 57, 58], false)), [56, 2057, 2058])
  check("група — живий запис, у наборі «Духові»", [isLiveInstrument(2056), soundPackOf(2056), soundPackOf(2060)], [true, "winds", "winds"])
}

// ── Переходи й повтор такту (п. 67, docs/nota/ЗНАКИ.md, таблиця 1) ─────────────────────
{
  /** Партитура з N тактів по одній ноті (такт k — нота k-го ступеня), з властивостями тактів. */
  const bars = (props: Partial<NotaMeasure>[]): NotaDoc => ({
    nota: 1,
    meta: { title: "переходи" },
    parts: [{ id: "P1", name: "", program: 0, staves: [{ clef: "G" }] }],
    measures: props.map((p, k) => ({ ...(k === 0 ? { key: 0, time: "4/4" } : {}), ...p, s: [{ v: [[{ d: "1", n: [["C4", "D4", "E4", "F4", "G4", "A4", "B4", "C5", "D5", "E5"][k] ?? "C4"] }]] }] })),
  })
  const seq = (d: NotaDoc) => playOrder(d).map((i) => i + 1).join(" ")
  // «Казнили Христа» (флейта): сеньо на 2-му такті, Fine на 4-му, реприза з вольтами, D.S. al Fine в кінці.
  check("D.S. al Fine: до сеньо й до Fine, репризи вдруге не повторюються", seq(bars([{}, { segno: true }, {}, { fine: true }, { repStart: true }, { ending: [1], repEnd: 2 }, { ending: [2], jump: "D.S. al Fine" }])), "1 2 3 4 5 6 5 7 2 3 4")
  check("D.C.: з початку до кінця", seq(bars([{}, {}, { jump: "D.C." }])), "1 2 3 1 2 3")
  check("D.C., коли є Fine, — до Fine", seq(bars([{}, { fine: true }, { jump: "D.C." }])), "1 2 3 1 2")
  check("D.S. al Coda: від сеньо до To Coda, далі кода", seq(bars([{}, { segno: true }, { toCoda: true }, { jump: "D.S. al Coda" }, { coda: true }, {}])), "1 2 3 4 2 3 5 6")
  check("To Coda на першому проході не стрибає", seq(bars([{ }, { toCoda: true }, { jump: "D.C. al Coda" }, { coda: true }])), "1 2 3 1 2 4")
  check("після D.C. з вольт — остання", seq(bars([{ repStart: true }, { ending: [1], repEnd: 2 }, { ending: [2] }, { jump: "D.C." }])), "1 2 1 3 4 1 3 4")
  // Повтор такту: звучить нотами попереднього.
  const rep = bars([{}, { mrpt: 1 }])
  rep.measures[1].s = [{ v: [[{ d: "m", r: true }]] }]
  check("повтор такту (%) звучить як попередній", parseMidi(toMidi(rep, { humanize: false }).bytes).notes.map((n) => n.key), [60, 60])
  check("надписи: «D'al segno al Fine», «Da Capo», «To Coda», «Fine»", [navigationOf("D'al segno al Fine")?.jump, navigationOf("Da Capo")?.jump, navigationOf("To Coda")?.toCoda, navigationOf("Fine")?.fine], ["D.S. al Fine", "D.C.", true, true])

  // Порядок, як у MuseScore: ті самі випадки, що в його еталонах (src/engraving/tests/repeat_tests.cpp,
  // номер — у дужках), записані нашими тактами. Звірка з самими файлами — scripts/nota-musescore-repeats.mts.
  const S = true
  const cases: [string, Partial<NotaMeasure>[], string][] = [
    ["||: :|| (01)", [{}, { repStart: S }, { repEnd: 2 }, {}, {}, {}], "1 2 3 2 3 4 5 6"],
    [":|| без ||: — з початку (03)", [{}, { repEnd: 2 }, {}, {}, {}, {}], "1 2 1 2 3 4 5 6"],
    ["другий :|| — до того ж ||: (04)", [{}, { repStart: S }, { repEnd: 2 }, { repEnd: 2 }, {}, {}], "1 2 3 2 3 4 2 3 4 5 6"],
    ["×3, далі :|| (05)", [{}, { repStart: S }, { repEnd: 3 }, { repEnd: 2 }, {}, {}], "1 2 3 2 3 2 3 4 2 3 4 5 6"],
    ["вольти (06)", [{}, { repStart: S }, { ending: [1], repEnd: 2 }, { ending: [2] }, {}, {}], "1 2 3 2 4 5 6"],
    [
      "три вольти, третя з :|| — ще прохід без вольт (10)",
      [{ repStart: S }, {}, { ending: [1] }, { ending: [1], repEnd: 2 }, { ending: [2] }, { ending: [2] }, { ending: [2] }, { ending: [2], repEnd: 2 }, { ending: [3] }, { ending: [3], repEnd: 2 }, {}, {}],
      "1 2 3 4 1 2 5 6 7 8 1 2 9 10 1 2 11 12",
    ],
    ["вольти між сеньо й D.S. (12)", [{}, { segno: S }, { repStart: S }, { ending: [1], repEnd: 2 }, { ending: [2] }, { jump: "D.S." }, {}], "1 2 3 4 3 5 6 2 3 5 6 7"],
    ["перехід у репризі — на останньому проході (16)", [{}, { fine: S }, {}, { repStart: S, repEnd: 2, jump: "D.C. al Fine" }], "1 2 3 4 4 1 2"],
    ["після місця переходу репризи — як завжди (22)", [{}, { segno: S }, { jump: "D.S." }, {}, { repStart: S, repEnd: 3 }, {}], "1 2 3 2 3 4 5 5 5 6"],
    ["D.S. усередині репризи (24)", [{}, { segno: S }, { repStart: S }, { jump: "D.S." }, { repEnd: 2 }, {}], "1 2 3 4 5 3 4 2 3 4 5 6"],
    ["вольти 1.3. і 2.4. (39)", [{}, { repStart: S }, { ending: [1, 3], repEnd: 3 }, { ending: [2, 4] }, { ending: [2, 4], repEnd: 3 }, {}], "1 2 3 2 4 5 2 3 2 4 5 2 6"],
    [
      "перехід із вольти (44)",
      [{ toCoda: S }, {}, { repStart: S }, { ending: [1, 3], jump: "D.C. al Coda" }, { ending: [1, 3], repEnd: 3 }, { ending: [2], repEnd: 2 }, { coda: S }],
      "1 2 3 4 5 3 6 3 4 1 7",
    ],
    ["D.S. з повторами (con rep.) (49)", [{}, {}, { segno: S, repEnd: 2 }, { toCoda: S }, {}, { jump: "D.S. al Coda", jumpRep: S }, { coda: S }], "1 2 3 1 2 3 4 5 6 3 1 2 3 4 7"],
    [
      "два переходи з однією «To Coda» — кожен до своєї коди (51)",
      [{}, {}, { segno: S }, { toCoda: S }, {}, { jump: "D.S. al Coda" }, { coda: S }, {}, { jump: "D.S. al Coda" }, { coda: S }, {}],
      "1 2 3 4 5 6 3 4 7 8 9 3 4 10 11",
    ],
    [
      "два сеньо — до найближчого перед переходом (54)",
      [{ segno: S, toCoda: S }, {}, { jump: "D.S. al Coda" }, { coda: S }, { segno: S }, { fine: S }, {}, { jump: "D.S. al Fine" }],
      "1 2 3 1 4 5 6 7 8 5 6",
    ],
    [
      "вольта й новий ||: на одному такті (56)",
      [{}, { repStart: S }, { ending: [1] }, { ending: [1], repEnd: 2 }, { repStart: S, ending: [2] }, {}, { repEnd: 2 }, {}],
      "1 2 3 4 2 5 6 7 5 6 7 8",
    ],
    ["перехід у кінці вольти з :|| (65)", [{}, { repStart: S }, { ending: [1, 2] }, { ending: [1, 2], repEnd: 3, jump: "D.C." }, { ending: [3] }], "1 2 3 4 2 3 4 1 2 5"],
    ["розділ: D.C. — на початок розділу (28)", [{}, { repStart: S, repEnd: 2, jump: "D.C.", brk: "section" }, {}], "1 2 2 1 2 3"],
    ["«1.–3. :|| 4.» без числа — чотири проходи", [{ repStart: S }, { ending: [1, 2, 3], repEnd: 2 }, { ending: [4] }], "1 2 1 2 1 2 1 3"],
    // Стійкість до огріхів розпізнавання («Дивный Спаситель Христос», ПВ-800 №318: «1» — над останнім тактом).
    ["«1.» одразу після «:‖» — остання вольта, кінець не губиться", [{}, { repStart: S }, { repEnd: 2 }, { ending: [1] }], "1 2 3 2 3 4"],
    ["D.S. без сеньо не виконується (сеньо загублено)", [{}, {}, { jump: "D.S. al Fine" }, {}], "1 2 3 4"],
    ["«al Fine» без Fine не виконується", [{}, {}, { jump: "D.C. al Fine" }, {}], "1 2 3 4"],
    ["«al Coda» без коди — до «To Coda» (як MuseScore)", [{}, { toCoda: S }, { jump: "D.C. al Coda" }, {}], "1 2 3 1 2"],
  ]
  for (const [name, props, want] of cases) check(`порядок: ${name}`, seq(bars(props)), want)

  // Переходи простим текстом (так їх зберегло давнє розпізнавання): грають так само, а доводка
  // робить з них знаки.
  const said = bars([{}, { text: "Fine" }, {}, {}])
  ;(said.measures[1].s[0].v[0][0] as { txt?: string }).txt = "%"
  ;(said.measures[3].s[0].v[0][0] as { txt?: string }).txt = "D’al segno а! Fine"
  check("«D’al segno а! Fine» ремаркою грає як D.S. al Fine", seq(said), "1 2 3 4 2")
  const fixed = repairNavigation(said)
  check(
    "доводка: ремарки й напис — знаки, тексту більше немає",
    [fixed.doc.measures[1].fine, fixed.doc.measures[1].segno, fixed.doc.measures[3].jump, fixed.doc.measures[1].text, (fixed.doc.measures[3].s[0].v[0][0] as { txt?: string }).txt, fixed.changes.length],
    [true, true, "D.S. al Fine", undefined, undefined, 3],
  )
  check("доводка вдруге нічого не міняє", repairNavigation(fixed.doc).changes.length, 0)
  check("con rep. з напису", [navigationOf("D.S. al Coda con rep.")?.rep, navigationOf("D.C. al Fine")?.rep], [true, undefined])
}

// ── Перетікання з ноти в ноту (п. 66): спів і смичок — зв'язно, духові — язиком ─────────────
{
  /** Щілини між сусідніми нотами рядка (у тіках; мінус — перекриття) і довжина чверті. */
  const gapsOf = (doc: NotaDoc, connected: boolean) => {
    const midi = parseMidi(toMidi(doc, { connected, vibrato: false, onsetLead: false }).bytes)
    const list = [...midi.notes].sort((a, b) => a.start - b.start)
    return list.slice(1).map((n, i) => ({ gap: n.start - list[i].end, same: n.key === list[i].key }))
  }
  const sung = oneStaff({ program: 52 }, "G", ["C4", "D4", "E4", "F4", "G4", "A4", "A4", "B4"])
  ;["Сла-", "ва", "Бо-", "гу,", "ми", "спі-", "ва-", "єм"].forEach((syl, i) => {
    const ev = sung.measures[Math.floor(i / 4)].s[0].v[0][i % 4] as { l?: string[] }
    ev.l = [syl]
  })
  const before = gapsOf(sung, false)
  const after = gapsOf(sung, true)
  check("хор: без зв'язної гри — як було (щілина між нотами)", before.filter((g) => !g.same).every((g) => g.gap > 0), true)
  // Переходи: 1→2, 2→3, 3→4 (кома — вдих), 4→5, 5→6, 6→7 (та сама нота), 7→8.
  const joined = after.filter((g, i) => !g.same && i !== 3).every((g) => g.gap <= 0)
  check("хор зв'язно: ноти доходять до наступних (перекриття, без тиші)", joined, true)
  check("хор зв'язно: на комі — вдих (тиша лишається)", after[3].gap > 0, true)
  check("хор зв'язно: повторена нота відділена", after[5].same && after[5].gap > 0, true)
  const strings = gapsOf(oneStaff({ program: 48 }, "G", ["C4", "D4", "E4", "F4"]), true)
  check("смичкові зв'язно: без тиші між нотами", strings.every((g) => g.gap <= 0), true)
  const brassDoc = oneStaff({ program: 56 }, "G", ["C4", "D4", "E4", "F4"])
  const brass = gapsOf(brassDoc, true)
  const brassWas = gapsOf(brassDoc, false)
  // 15.12: щілина язика — як у живих духовиків (TONGUE_GAP_MS, 70 мс; на коротких нотах — до 40 % ноти), не 8 % довжини.
  // Щілина в мілісекундах — за картою темпу файлу (правила виконання трохи міняють темп).
  const brassMidi = parseMidi(toMidi(brassDoc, { connected: true, vibrato: false, onsetLead: false }).bytes)
  const tempoMap = [...brassMidi.tempos].sort((a, b) => a.tick - b.tick)
  const msAt = (tick: number) => {
    let ms = 0
    tempoMap.forEach((t, i) => {
      const from = t.tick
      const to = Math.min(tick, tempoMap[i + 1]?.tick ?? Infinity)
      if (to > from) ms += (((to - from) / brassMidi.division) * t.usPerQuarter) / 1000
    })
    return ms + (tempoMap.length && tempoMap[0].tick > 0 ? (Math.min(tick, tempoMap[0].tick) / brassMidi.division) * 500 : 0)
  }
  const brassNotes = [...brassMidi.notes].sort((a, b) => a.start - b.start)
  const brassMs = brassNotes.slice(1).map((n, i) => msAt(n.start) - msAt(brassNotes[i].end))
  check("мідь: язиком — щілина, як у живих (~70 мс на чвертях)", brassMs.every((ms) => ms > 60 && ms < 85), true)
  // Валторна — м'якше, як було: до 30 мс (живі валторністи ведуть ноти м'якше; tools/sound/ear/README.md).
  const hornMidi = parseMidi(toMidi(oneStaff({ program: 60 }, "G", ["C4", "D4", "E4", "F4"]), { connected: true, vibrato: false, onsetLead: false }).bytes)
  const hornNotes = [...hornMidi.notes].sort((a, b) => a.start - b.start)
  const hornTicks = hornNotes.slice(1).map((n, i) => n.start - hornNotes[i].end)
  check("валторна: язиком м'якше — щілина коротша, ніж у труби", hornTicks.every((g, i) => g > 0 && g < (brassNotes[i + 1].start - brassNotes[i].end) / 2), true)
  check("мідь: без зв'язної гри — як було (8 % ноти)", brassWas.every((g) => g.gap > 0), true)
  // Два голоси на нотоносці флейти: ціла в першому, чверті в другому. Щілина язика — лише перед наступною нотою свого
  // голосу: ціла звучить майже всю довжину, а не вкорочується, коли рушає другий голос.
  const twoVoices: NotaDoc = {
    nota: 1,
    meta: { title: "два голоси" },
    parts: [{ id: "P1", name: "", program: 73, staves: [{ clef: "G" }] }],
    measures: [{ key: 0, time: "4/4", s: [{ v: [[{ d: "1", n: ["C6"] }], ["E5", "F5", "G5", "A5"].map((n) => ({ d: "4", n: [n] }))] }] }],
  }
  const tvMidi = parseMidi(toMidi(twoVoices, { connected: true }).bytes)
  const whole = tvMidi.notes.find((n) => n.key === 84)
  const quarters = [...tvMidi.notes].filter((n) => n.key !== 84).sort((a, b) => a.start - b.start)
  check("два голоси: ціла звучить майже всю довжину, хоч другий голос рушає", !!whole && (whole.end - whole.start) / (4 * tvMidi.division) > 0.9, true)
  check("два голоси: чверті другого голосу — з щілиною язика", quarters.slice(1).every((n, i) => n.start > quarters[i].end), true)
  // Щілина язика не рве фрази: гучність (CC 11) — однією дугою на всю фразу (100 → 122 → 104), а не дугою на кожну ноту
  // (нота за нотою «пульсувало б», п. 66, варіант Б).
  const rises = (doc: NotaDoc) => {
    const bytes = toMidi(doc, { connected: true }).bytes
    const v: number[] = []
    for (let i = 0; i + 2 < bytes.length; i++) if ((bytes[i] & 0xf0) === 0xb0 && bytes[i + 1] === 11 && bytes[i + 2] < 128) v.push(bytes[i + 2])
    let n = 0
    let low = true
    for (const x of v) {
      if (low && x >= 120) (n++, (low = false))
      else if (x <= 100) low = true
    }
    return n
  }
  check("духові язиком: фраза з чотирьох чвертей дихає однією дугою", [56, 68, 71, 73].map((p) => rises(oneStaff({ program: p }, "G", ["C5", "D5", "E5", "F5"]))), [1, 1, 1, 1])
  const piano = gapsOf(oneStaff({ program: 0 }, "G", ["C4", "D4", "E4", "F4"]), true)
  const pianoWas = gapsOf(oneStaff({ program: 0 }, "G", ["C4", "D4", "E4", "F4"]), false)
  // Власник 12.12: «попередня не повинна одразу згасати — на живому інструменті так не буває». Як у живих піаністів
  // (MAESTRO): чверті (0,5 с) — клавіша до наступної й на 7 % довше; без зв'язної гри — як було (щілина).
  check("фортепіано без зв'язної гри — як було (щілина)", pianoWas.every((g) => g.gap > 0), true)
  check("фортепіано зв'язно: клавіша тримається до наступної, перекриття невелике", piano.every((g) => g.gap < 0 && g.gap > -pianoWas[0].gap), true)
  // Без демпферів (арфа, маримба…): попередня нота дзвенить і після наступної; щипкові на повільних нотах — як було.
  const harp = gapsOf(oneStaff({ program: 46 }, "G", ["C4", "D4", "E4", "F4"]), true)
  check("арфа: попередня струна дзвенить і після наступної (довше за ноту)", harp.every((g) => g.gap < -pianoWas[0].gap * 5), true)
  const bass = gapsOf(oneStaff({ program: 33 }, "F", ["C3", "D3", "E3", "F3"]), true)
  const bassWas = gapsOf(oneStaff({ program: 33 }, "F", ["C3", "D3", "E3", "F3"]), false)
  check("бас-гітара, чверті: глушиться перед наступною, як було", bass.map((g) => g.gap), bassWas.map((g) => g.gap))
  // Легато-двійник (варіант В): ноти всередині зв'язної фрази — на каналі двійника рядка.
  const twinDoc = oneStaff({ program: 48 }, "G", ["C4", "D4", "E4", "E4", "F4", "G4"])
  const twinLines = soundLines(twinDoc)
  const tch = twinLines[0].twinChannel
  check("канал двійника: є, не 9 і не 11–15 (там проба інструментів)", tch !== undefined && tch !== 9 && tch < 11 && tch !== twinLines[0].channel, true)
  const chOf = (opts: Parameters<typeof toMidi>[1]) =>
    [...parseMidi(toMidi(twinDoc, { ...opts }).bytes).notes].sort((a, b) => a.start - b.start).map((n) => (n.channel === tch ? "Д" : "О"))
  check("без двійників — усе на основному каналі", chOf({ legatoTwins: false }).join(""), "ОООООО")
  check("типово (після «так» власника) — двійником", chOf({}).join(""), "ОДДОДД")
  // C D E (зв'язно) E (повторена — заново) F G.
  check("двійник: перша нота фрази й повторена — основним, решта — двійником", chOf({ connected: true, legatoLine: true, legatoTwins: true }).join(""), "ОДДОДД")
  const staccato = oneStaff({ program: 52 }, "G", ["C4", "D4", "E4", "F4"])
  for (const ev of staccato.measures[0].s[0].v[0]) (ev as { art?: string[] }).art = ["staccato"]
  check("стакато в хорі — коротко й зі знаком", gapsOf(staccato, true).every((g) => g.gap > 0), true)
}

// ── Форшлаги: короткий (акчакатура) і довгий (аподжатура) (п. 67, етап 2) ──────────────────
{
  const withGrace = (grace: true | "long", main = "2"): NotaDoc => ({
    nota: 1,
    meta: { title: "форшлаг" },
    parts: [{ id: "P1", name: "", program: 0, staves: [{ clef: "G" }] }],
    measures: [{ key: 0, time: "4/4", s: [{ v: [[{ d: "8", n: ["D5"], grace }, { d: main, n: ["C5"] }, { d: main === "2" ? "2" : "4", r: true }]] }] }],
  })
  const starts = (doc: NotaDoc) => {
    const midi = parseMidi(toMidi(doc, { humanize: false }).bytes)
    return [...midi.notes].sort((a, b) => a.start - b.start).map((n) => n.start)
  }
  const half = 2 * 480
  const [gs, ms] = starts(withGrace("long"))
  check("довгий форшлаг перед половинною — половина її (чверть)", (ms - gs) / half, 0.5)
  const [gs2, ms2] = starts(withGrace("long", "2."))
  check("довгий форшлаг перед половинною з крапкою — дві третини (половинна)", Math.round(((ms2 - gs2) / (half * 1.5)) * 100) / 100, 0.67)
  const [gs3, ms3] = starts(withGrace(true))
  check("короткий форшлаг — коротко (до 70 мс), основна майже на долю", ms3 - gs3 < 0.25 * 480, true)
  const two: NotaDoc = withGrace("long")
  two.measures[0].s[0].v[0].unshift({ d: "16", n: ["E5"], grace: "long" })
  settleGraces(two.measures[0].s[0].v[0])
  check("два форшлаги поспіль — обидва короткі", two.measures[0].s[0].v[0].slice(0, 2).map((e) => (e as { grace?: unknown }).grace), [true, true])
  for (const kind of [true, "long"] as const) {
    const back = importMusicXml(toMusicXml(withGrace(kind)))
    const backMei = importMei(toMei(withGrace(kind)))
    const g = (d: NotaDoc) => (d.measures[0].s[0].v[0][0] as { grace?: unknown }).grace
    check(`форшлаг ${kind === true ? "короткий" : "довгий"} — MusicXML і MEI туди-назад`, [g(back), g(backMei)], [kind, kind])
  }
}

// ── l.v., ноти-підказки, форми голівок (п. 67, етап 2) ───────────────────────────────────
{
  const four = (patch: Partial<NoteEvent>, program = 0): NotaDoc => {
    const d = oneStaff({ program }, "G", ["C4", "D4", "E4", "F4"])
    Object.assign(d.measures[0].s[0].v[0][1], patch)
    return d
  }
  const notesOf = (d: NotaDoc) => [...parseMidi(toMidi(d, { humanize: false }).bytes).notes].sort((a, b) => a.start - b.start)
  const plain = notesOf(four({}))
  const lv = notesOf(four({ lv: true }))
  check("l.v.: друга нота звучить до кінця такту (три чверті)", Math.round((lv[1].end - lv[1].start) / 480), 3)
  check("нота-підказка не звучить", notesOf(four({ cue: true })).map((n) => n.key), [60, 64, 65])
  check("голівка-риска (лише ритм) не звучить", notesOf(four({ head: "slash" })).map((n) => n.key), [60, 64, 65])
  const x = notesOf(four({ head: "x" }))
  check("хрестик — тихіше й коротше", [x[1].velocity < plain[1].velocity, x[1].end - x[1].start < plain[1].end - plain[1].start], [true, true])
  check("у дужках — тихіше", notesOf(four({ head: "paren" }))[1].velocity < plain[1].velocity, true)
  // Туди-назад: MusicXML і MEI.
  const all = four({ lv: true, head: "diamond" })
  Object.assign(all.measures[0].s[0].v[0][2], { cue: true, head: "paren" })
  const pick = (d: NotaDoc) => d.measures[0].s[0].v[0].slice(1, 3).map((e) => { const n = e as NoteEvent; return [n.lv ?? false, n.cue ?? false, n.head ?? ""] })
  check("l.v., підказка, голівки — MusicXML туди-назад", pick(importMusicXml(toMusicXml(all))), pick(all))
  check("l.v., підказка, голівки — MEI туди-назад", pick(importMei(toMei(all))), pick(all))
}

// ── Етап 3 п. 67: динаміка, фермати, штрихи, прикраси, джаз ─────────────────────────────
{
  const one = (ev: Partial<NoteEvent>, n = ["C5"], program = 0): NotaDoc => ({
    nota: 1,
    meta: { title: "е3" },
    parts: [{ id: "P1", name: "", program, staves: [{ clef: "G" }] }],
    measures: [{ key: 0, time: "4/4", s: [{ v: [[{ d: "2", n, ...ev }, { d: "2", n: ["C5"] }]] }] }],
  })
  const midiOf = (d: NotaDoc) => parseMidi(toMidi(d, { humanize: false }).bytes)
  const sorted = (d: NotaDoc) => [...midiOf(d).notes].sort((a, b) => a.start - b.start || a.key - b.key)
  // Динаміка: рівні й удари.
  const vel = (dyn: string) => sorted(one({ dyn }))[0].velocity
  check("pppp тихіше за ppp, ffff гучніше за fff", [vel("pppp") < vel("ppp"), vel("ffff") > vel("fff")], [true, true])
  check("sfp: удар, далі тихо", [vel("sfp") > vel("p"), sorted(one({ dyn: "sfp" }))[1].velocity === sorted(one({ dyn: "p" }))[1].velocity], [true, true])
  check("sffz сильніший за sfz", vel("sffz") > vel("sfz"), true)
  check("n (niente) — майже тиша", vel("n") <= 10, true)
  // Фермати: довша — довше (темп сповільнюється на ноту).
  const secs = (kind?: FermataKind) => {
    const m = toMidi(one({ art: ["fermata"], ...(kind ? { fermataKind: kind } : {}) }), { humanize: false })
    return m.timeline.events[1].start - m.timeline.events[0].start
  }
  check("фермати: дуже коротка < коротка < звичайна < довга < дуже довга", [secs("vshort") < secs("short"), secs("short") < secs(), secs() < secs("long"), secs("long") < secs("vlong")], [true, true, true, true])
  // Штрихи.
  const len0 = (art: Articulation[]) => { const n = sorted(one({ art }))[0]; return n.end - n.start }
  check("спікато коротше за стакато, довше за стакатисимо", [len0(["spiccato"]) < len0(["staccato"]), len0(["spiccato"]) > len0(["staccatissimo"])], [true, true])
  const v0 = (art: Articulation[]) => sorted(one({ art }))[0].velocity
  check("наголос гучніше, без наголосу тихіше", [v0(["stress"]) > v0([]), v0(["unstress"]) < v0([])], [true, true])
  // Прикраси.
  const keysOf = (art: Articulation[], extra: Partial<NoteEvent> = {}) => sorted(one({ art, ...extra })).filter((n) => n.start < 960).map((n) => n.key)
  check("шейк — удвічі частіше за трель", keysOf(["shake"]).length > keysOf(["trill"]).length * 1.5, true)
  check("шлейфер: дві ноти знизу — A4, B4, C5", keysOf(["schleifer"]), [69, 71, 72])
  const dt = keysOf(["delayedTurn"])
  check("відкладене групето: нота, потім D5 C5 B4 C5 наприкінці", dt, [72, 74, 72, 71, 72])
  check("подвійний пральтриллер: C D C D C", keysOf(["prallprall"]), [72, 74, 72, 74, 72])
  check("трель зі знаком ♯ над нею: D♯5 (75) замість D5", keysOf(["trill"], { trillAlter: 1 }).includes(75) && !keysOf(["trill"], { trillAlter: 1 }).includes(74), true)
  const arpUp = sorted(one({ art: ["arpeggio"] }, ["C4", "E4", "G4"])).slice(0, 3)
  const arpDown = [...midiOf(one({ art: ["arpeggioDown"] }, ["C4", "E4", "G4"])).notes].filter((n) => n.key < 70).sort((a, b) => a.start - b.start)
  check("арпеджіо вгору: C E G; униз: G E C", [arpUp.map((n) => n.key), arpDown.map((n) => n.key)], [[60, 64, 67], [67, 64, 60]])
  // Джаз — вигин висоти (pitch bend) на ноті.
  /** Скільки подій вигину висоти (pitch bend) у файлі — чесним розбором доріжок SMF. */
  const bendCount = (bytes: Uint8Array) => {
    let n = 0
    let p = 14
    while (p + 8 <= bytes.length) {
      const len = (bytes[p + 4] << 24) | (bytes[p + 5] << 16) | (bytes[p + 6] << 8) | bytes[p + 7]
      let q = p + 8
      const end = q + len
      let status = 0
      while (q < end) {
        while (bytes[q++] & 0x80); // дельта
        let b = bytes[q]
        if (b & 0x80) q++
        else b = status
        if (b === 0xff) {
          q++
          let l = 0
          do l = (l << 7) | (bytes[q] & 0x7f)
          while (bytes[q++] & 0x80)
          q += l
          continue
        }
        if (b === 0xf0 || b === 0xf7) {
          let l = 0
          do l = (l << 7) | (bytes[q] & 0x7f)
          while (bytes[q++] & 0x80)
          q += l
          continue
        }
        status = b
        if ((b & 0xf0) === 0xe0) n++
        q += (b & 0xf0) === 0xc0 || (b & 0xf0) === 0xd0 ? 1 : 2
      }
      p = end
    }
    return n
  }
  const hasBend = (art: Articulation[]) => bendCount(toMidi(one({ art }), { humanize: false }).bytes) > 0
  check("scoop, doit — вигин висоти є; без них — немає", [hasBend(["scoop"]), hasBend(["doit"]), hasBend([])], [true, true, false])
  // Туди-назад.
  const arts: Articulation[] = ["spiccato", "stress", "unstress", "softAccent", "scoop", "doit", "shake", "schleifer", "delayedTurn", "prallprall", "mordentLong"]
  for (const a of arts) {
    const doc = one({ art: [a] })
    const xml = importMusicXml(toMusicXml(doc)).measures[0].s[0].v[0][0].art ?? []
    const mei = importMei(toMei(doc)).measures[0].s[0].v[0][0].art ?? []
    check(`«${a}» — MusicXML і MEI туди-назад`, [xml.includes(a), mei.includes(a)], [true, true])
  }
  const f = one({ art: ["fermata", "trill"], fermataKind: "long", trillAlter: -1 })
  const fx = importMusicXml(toMusicXml(f)).measures[0].s[0].v[0][0] as NoteEvent
  const fm = importMei(toMei(f)).measures[0].s[0].v[0][0] as NoteEvent
  check("довга фермата й трель з ♭ — MusicXML і MEI туди-назад", [fx.fermataKind, fx.trillAlter, fm.fermataKind, fm.trillAlter], ["long", -1, "long", -1])
  const ad = one({ art: ["arpeggioDown"] }, ["C4", "E4", "G4"])
  check("арпеджіо вниз — MusicXML і MEI туди-назад", [importMusicXml(toMusicXml(ad)).measures[0].s[0].v[0][0].art, importMei(toMei(ad)).measures[0].s[0].v[0][0].art], [["arpeggioDown"], ["arpeggioDown"]])
}

// ── Етап 4а п. 67: педалі sostenuto й una corda, прийоми гри, аплікатура ─────────────────────
{
  const one = (ev: Partial<NoteEvent>, n = ["C5"], program = 0): NotaDoc => ({
    nota: 1,
    meta: { title: "е4" },
    parts: [{ id: "P1", name: "", program, staves: [{ clef: "G" }] }],
    measures: [{ key: 0, time: "4/4", s: [{ v: [[{ d: "2", n, ...ev }, { d: "2", n: ["C5"] }]] }] }],
  })
  /** Контролери (номер → значення) у файлі — чесним розбором SMF. */
  const ccs = (bytes: Uint8Array) => {
    const out: [number, number][] = []
    let p = 14
    while (p + 8 <= bytes.length) {
      const len = (bytes[p + 4] << 24) | (bytes[p + 5] << 16) | (bytes[p + 6] << 8) | bytes[p + 7]
      let q = p + 8
      const end = q + len
      let status = 0
      while (q < end) {
        while (bytes[q++] & 0x80);
        let b = bytes[q]
        if (b & 0x80) q++
        else b = status
        if (b === 0xff || b === 0xf0 || b === 0xf7) {
          if (b === 0xff) q++
          let l = 0
          do l = (l << 7) | (bytes[q] & 0x7f)
          while (bytes[q++] & 0x80)
          q += l
          continue
        }
        status = b
        if ((b & 0xf0) === 0xb0) out.push([bytes[q], bytes[q + 1]])
        q += (b & 0xf0) === 0xc0 || (b & 0xf0) === 0xd0 ? 1 : 2
      }
      p = end
    }
    return out
  }
  const cc = (ev: Partial<NoteEvent>) => ccs(toMidi(one(ev), { humanize: false }).bytes)
  check("sostenuto: CC 66 127; una corda: CC 67 127", [cc({ sost: "d" }).some(([c, v]) => c === 66 && v === 127), cc({ uc: "d" }).some(([c, v]) => c === 67 && v === 127)], [true, true])
  const first = (ev: Partial<NoteEvent>, program = 0) => [...parseMidi(toMidi(one(ev, ["C5"], program), { humanize: false }).bytes).notes].sort((a, b) => a.start - b.start)[0]
  const plainV = first({}).velocity
  check("флажолет тихіше; мідь закрито — тихіше; піцикато Бартока — гучніше й коротко", [first({ art: ["harmonic"] }).velocity < plainV, first({ art: ["stopped"] }, 56).velocity < first({}, 56).velocity, first({ art: ["snapPizz"] }, 45).velocity > first({}, 45).velocity], [true, true, true])
  const flut = [...parseMidi(toMidi(one({ art: ["flutter"] }), { humanize: false }).bytes).notes].filter((n) => n.start < 960)
  check("фрулато — нота дрібно повторюється", flut.length >= 8, true)
  // Туди-назад.
  const tech: Articulation[] = ["upBow", "downBow", "harmonic", "snapPizz", "stopped", "open", "flutter", "doubleTongue", "tripleTongue", "heel", "toe"]
  for (const a of tech) {
    const doc = one({ art: [a] })
    const xml = importMusicXml(toMusicXml(doc)).measures[0].s[0].v[0][0].art ?? []
    const mei = importMei(toMei(doc)).measures[0].s[0].v[0][0].art ?? []
    check(`«${a}» — MusicXML і MEI туди-назад`, [xml.includes(a), mei.includes(a)], [true, true])
  }
  const f = one({ fing: ["1", "3", "5"], strNo: [3, 2, 1], fret: [0, 1, 0], sost: "d", uc: "d" }, ["C4", "E4", "G4"])
  const fx = importMusicXml(toMusicXml(f)).measures[0].s[0].v[0][0] as NoteEvent
  // MEI — те, що намальовано. Струна з ладом у кожної ноти — позиції табулатури: у «Нотах» кружечками не малюються
  // (власник 26.11, «Two Candles»), видно їх у табулатурі. Окрема позначка струни (без ладу) малюється й вертається.
  const fm = importMei(toMei(one({ fing: ["1", "3", "5"], strNo: [3, 2, 1], sost: "d", uc: "d" }, ["C4", "E4", "G4"]))).measures[0].s[0].v[0][0] as NoteEvent
  check("аплікатура, струни, лад, sostenuto, una corda — MusicXML туди-назад", [fx.fing, fx.strNo, fx.fret, fx.sost, fx.uc], [["1", "3", "5"], [3, 2, 1], [0, 1, 0], "d", "d"])
  check("аплікатура, струни, sostenuto, una corda — MEI туди-назад", [fm.fing, fm.strNo, fm.sost, fm.uc], [["1", "3", "5"], [3, 2, 1], "d", "d"])
}

// ── Етап 5 п. 67: ключі, складений розмір, риски, лінії стану, репетиційні позначки, цифровка ──
{
  const doc5 = (clef: NotaDoc["parts"][number]["staves"][number]["clef"], extra: Partial<NotaMeasure> = {}, lines?: number, ev: Partial<NoteEvent> = {}): NotaDoc => ({
    nota: 1,
    meta: { title: "е5" },
    parts: [{ id: "P1", name: "", program: 0, staves: [{ clef, ...(lines ? { lines } : {}) }] }],
    measures: [
      { key: 0, time: "4/4", ...extra, s: [{ v: [[{ d: "1", n: ["C4"], ...ev }]] }] },
      { s: [{ v: [[{ d: "1", n: ["D4"] }]] }] },
    ],
  })
  for (const clef of ["C1", "C2", "C3", "C4", "C5", "F3", "G8va", "F8"] as const) {
    const d = doc5(clef)
    check(`ключ ${clef} — MusicXML і MEI туди-назад`, [importMusicXml(toMusicXml(d)).parts[0].staves[0].clef, importMei(toMei(d)).parts[0].staves[0].clef], [clef, clef])
  }
  // Складений розмір: 3+2/8 — такт 5/8, групами 3 і 2.
  const add: NotaDoc = { nota: 1, meta: { title: "3+2" }, parts: [{ id: "P1", name: "", program: 0, staves: [{ clef: "G" }] }], measures: [{ key: 0, time: "3+2/8", s: [{ v: [[{ d: "4.", n: ["C4"] }, { d: "4", n: ["D4"] }]] }] }] }
  check("3+2/8: довжина такту — 5 восьмих; MusicXML і MEI туди-назад", [toMidi(add, { humanize: false }).timeline.duration > 0, importMusicXml(toMusicXml(add)).measures[0].time, importMei(toMei(add)).measures[0].time], [true, "3+2/8", "3+2/8"])
  for (const bar of ["heavy", "dotted"] as const) {
    const d = doc5("G", { bar })
    check(`риска «${bar}» — MusicXML і MEI туди-назад`, [importMusicXml(toMusicXml(d)).measures[0].bar, importMei(toMei(d)).measures[0].bar], [bar, bar])
  }
  const one = doc5("perc", {}, 1)
  check("однолінійний стан — MusicXML і MEI туди-назад", [importMusicXml(toMusicXml(one)).parts[0].staves[0].lines, importMei(toMei(one)).parts[0].staves[0].lines], [1, 1])
  const rh = doc5("G", { reh: "A", text: "Приспів" })
  check("репетиційна позначка й напис — MusicXML і MEI туди-назад", [importMusicXml(toMusicXml(rh)).measures[0].reh, importMusicXml(toMusicXml(rh)).measures[0].text, importMei(toMei(rh)).measures[0].reh, importMei(toMei(rh)).measures[0].text], ["A", "Приспів", "A", "Приспів"])
  const fb = doc5("F", {}, undefined, { fb: "6 4" })
  check("цифровка — MusicXML і MEI туди-назад", [(importMusicXml(toMusicXml(fb)).measures[0].s[0].v[0][0] as NoteEvent).fb, (importMei(toMei(fb)).measures[0].s[0].v[0][0] as NoteEvent).fb], ["6 4", "6 4"])
}

// ── Попередні звуки лишаються у списках (п. 62): 1000 + програма, банк 1 ──────────────────
{
  const doc = oneStaff({ program: 1019 }, "G", ["C4", "E4", "G4", "C5"])
  const bytes = toMidi(doc, { humanize: false }).bytes
  let bank = -1
  let prog = -1
  for (let i = 0; i + 2 < bytes.length; i++) {
    if ((bytes[i] & 0xf0) === 0xb0 && bytes[i + 1] === 0 && bytes[i + 2] <= 1) bank = bytes[i + 2]
    if ((bytes[i] & 0xf0) === 0xc0 && prog < 0 && bytes[i + 1] < 128) prog = bytes[i + 1]
  }
  check("«Орган — перший запис» (1019): у MIDI банк 1 і програма 19", [bank, prog], [1, 19])
  check("попередній рояль (1000) — теж фортепіано: педаль, як у рояля", [pedalInstrument(1000), pedalInstrument(1019)], [true, false])
  check("живий запис (♪): перший орган — так, хор загального банку — ні", [isLiveInstrument(1019), isLiveInstrument(1052), isLiveInstrument(52)], [true, false, true])
  check("попередні звуки — окремий набір доповнень", [soundPackOf(1052), soundPackOf(52)], ["legacy", "choir"])
  check("у списку інструментів — і новий, і попередній", [INSTRUMENTS.some((i) => i.program === 52), INSTRUMENTS.some((i) => i.program === 1052), INSTRUMENTS.some((i) => i.program === 1019)], [true, true, true])
}

// ── Хор окремо жіночий і чоловічий (п. 64): хто співає рядок хорової партії ──────────────────
{
  const F = FEMALE_CHOIR
  const M = MALE_CHOIR
  const part = (name: string, clef: NotaPart["staves"][number]["clef"], extra: Partial<NotaPart> = {}): NotaPart => ({ id: name || clef, name, program: 53, staves: [{ clef }], ...extra })
  const docOf = (parts: NotaPart[]): NotaDoc => ({ nota: 1, meta: { title: "t" }, parts, measures: [] } as unknown as NotaDoc)
  const sections = (doc: NotaDoc, enabled = true) => doc.parts.flatMap((p) => p.staves.flatMap((st) => (st.voices?.length ? st.voices : [""]).map((r) => choirSection(doc, p, st, r, enabled) ?? p.program)))
  // Гімн: два нотоносці без ролей (розпізнані ноти) — верхній жіночий, нижній чоловічий.
  check("гімн (скрипковий + басовий, без ролей): жіночий і чоловічий", sections(docOf([part("", "G"), part("", "F")])), [F, M])
  check("альтовий ключ угорі (розпізнавання «Господь моє бажання»)", sections(docOf([part("", "C3"), part("", "F")])), [F, M])
  // Ролі на нотоносцях: сопрано й альт, тенор і бас.
  const roles = docOf([part("Жіночі голоси", "G", { staves: [{ clef: "G", voices: ["S", "A"] }] }), part("Чоловічі голоси", "F", { staves: [{ clef: "F", voices: ["T", "B"] }] })])
  check("ролі S, A, T, B", sections(roles), [F, F, M, M])
  // ABC ставив роль «S» і басовому нотоносцю — тоді за ключем.
  check("«сопрано» на басовому ключі — помилка імпорту, за ключем", sections(docOf([part("", "G", { staves: [{ clef: "G", voices: ["S"] }] }), part("", "F", { staves: [{ clef: "F", voices: ["S"] }] })])), [F, M])
  // Чотири партії з підписами; тенор у скрипковому ключі — за підписом, а не за ключем.
  check("підписи «Сопрано, Альт, Тенор (скрипковий), Бас»", sections(docOf([part("Сопрано", "G"), part("Альт", "G"), part("Тенор", "G"), part("Бас", "F")])), [F, F, M, M])
  check("скорочення «S.A.» і «T.B.»", sections(docOf([part("S.A.", "G"), part("T.B.", "F")])), [F, M])
  check("тенор у ключі з вісімкою — чоловічий", sections(docOf([part("", "G"), part("", "G8"), part("", "F")])), [F, M, M])
  // Що лишається як було.
  check("одна мелодія без ролі — хор, як у нотах", sections(docOf([part("", "G")])), [53])
  check("«Мелодія» (роль Mel) — хор, як у нотах", sections(docOf([part("Мелодія", "G", { staves: [{ clef: "G", voices: ["Mel"] }] }), part("", "F")])), [53, M])
  check("інструмент вибрала людина (auto: false) — не чіпаємо", sections(docOf([part("", "G", { auto: false }), part("", "F", { auto: false, program: 52 })])), [53, 52])
  check("орган і фортепіано — не хор", sections(docOf([part("", "G", { program: 19 }), part("", "F", { program: 0 })])), [19, 0])
  check("поки власник не сказав «так» — усе як було", sections(docOf([part("", "G"), part("", "F")]), false), [53, 53])
  check("банк і програма: жіночий 2/52, чоловічий 3/52", [bankOfProgram(F), baseProgram(F), bankOfProgram(M), baseProgram(M)], [2, 52, 3, 52])
  check("ключ за замовчуванням: жіночий — скрипковий, чоловічий — басовий", [clefForProgram(F), clefForProgram(M)], ["G", "F"])
  check("регістр проби: жіночий — з мі першої, чоловічий — з до малої", [instrumentRegister(F).root, instrumentRegister(M).root], [64, 48])
  check("набір доповнень — «Хор»", [soundPackOf(F), soundPackOf(M)], ["choir", "choir"])
  // У MIDI рядок, якому в мікшері дали жіночий хор, — вибір банку 2 і програма 52.
  const doc = oneStaff({ program: 53 }, "G", ["C4", "E4", "G4", "C5"])
  const label = soundLines(doc)[0].label
  const bytes = toMidi(doc, { humanize: false, programs: { [label]: F } }).bytes
  // Вибір банку й програма в ту саму мить (дельта 0): Bn 00 банк 00 Cn програма.
  let pair: number[] = []
  for (let i = 0; i + 5 < bytes.length && !pair.length; i++)
    if ((bytes[i] & 0xf0) === 0xb0 && bytes[i + 1] === 0 && bytes[i + 3] === 0 && (bytes[i + 4] & 0xf0) === 0xc0 && (bytes[i] & 0x0f) === (bytes[i + 4] & 0x0f)) pair = [bytes[i + 2], bytes[i + 5]]
  check("жіночий хор у MIDI: банк 2, програма 52", pair, [2, 52])
}

// ── П. 70: гітара по струнах ──────────────────────────────────────────────────────────────────
{
  const G = (measures: NotaMeasure[]): NotaDoc => ({
    nota: 1,
    meta: { title: "гітара" },
    parts: [{ id: "P1", name: "Гітара", program: 24, staves: [{ clef: "G8" }] }],
    measures,
  })
  const bar = (v: NotaEvent[], extra: Partial<NotaMeasure> = {}): NotaMeasure => ({ key: 0, time: "4/4", ...extra, s: [{ v: [v] }] })
  const play = (doc: NotaDoc) => parseMidi(toMidi(doc, { humanize: false, guitarStrings: true }).bytes).notes
  const chord = G([bar([{ d: "1", n: ["C3", "E3", "G3", "C4", "E4"] }])])
  const line = soundLines(chord, {}, true)[0]
  check("гітара по струнах: 6 каналів струн і канал приглушених", [line.stringChannels?.length, line.mutedChannel !== undefined], [6, true])
  check("без режиму по струнах — як раніше: один канал", [soundLines(chord, {}, false)[0].stringChannels, new Set(parseMidi(toMidi(chord, { humanize: false, guitarStrings: false }).bytes).notes.map((n) => n.channel)).size], [undefined, 1])
  const stringOf = (ch: number) => line.stringChannels!.indexOf(ch) + 1
  const cn = play(chord)
  check("акорд до мажор — струни 5 4 3 2 1 (відкрита позиція)", [48, 52, 55, 60, 64].map((k) => stringOf(cn.find((n) => n.key === k)!.channel)), [5, 4, 3, 2, 1])
  const starts = [48, 52, 55, 60, 64].map((k) => cn.find((n) => n.key === k)!.start)
  check("бій униз: від баса до тонких, по черзі", starts.every((t, i) => i === 0 || t > starts[i - 1]), true)
  const up = play(G([bar([{ d: "1", n: ["C3", "E3", "G3", "C4", "E4"], art: ["upBow"] }])]))
  const upStarts = [48, 52, 55, 60, 64].map((k) => up.find((n) => n.key === k)!.start)
  check("бій угору (V): від тонких до баса", upStarts.every((t, i) => i === 0 || t < upStarts[i - 1]), true)
  // Табулатура: до першої октави на третій струні (5-й лад), а не на другій.
  const tab = play(G([bar([{ d: "1", n: ["C4"], strNo: [3] }])]))
  check("струна з табулатури: C4 на третій", stringOf(tab[0].channel), 3)
  // Одна нота на струні: l.v. тягнеться, але наступна нота на тій самій струні її глушить.
  const lv = play(G([bar([{ d: "4", n: ["E4"], lv: true }, { d: "4", n: ["F4"] }, { d: "2", r: true }])]))
  const e4 = lv.find((n) => n.key === 64)!
  const f4 = lv.find((n) => n.key === 65)!
  check("на струні одна нота: l.v. замовкає, коли на тій самій струні нова", [stringOf(e4.channel) === stringOf(f4.channel), e4.end <= f4.start], [true, true])
  // Hammer-on під лігою: другий звук — без щипка (вигин висоти на тій самій струні).
  const ho = G([bar([{ d: "4", n: ["E4"], sl: "(" }, { d: "4", n: ["F4"], sl: ")" }, { d: "2", r: true }])])
  const hoNotes = play(ho)
  const bends = (bytes: Uint8Array) => bendList(bytes).length
  /** Усі вигини висоти файлу: канал і значення (8192 — рівно). */
  const bendList = (bytes: Uint8Array) => {
    const out: { ch: number; v: number }[] = []
    let p = 14
    while (p + 8 <= bytes.length) {
      const len = (bytes[p + 4] << 24) | (bytes[p + 5] << 16) | (bytes[p + 6] << 8) | bytes[p + 7]
      let q = p + 8
      const end = q + len
      let status = 0
      while (q < end) {
        while (bytes[q++] & 0x80);
        let b = bytes[q]
        if (b & 0x80) q++
        else b = status
        if (b === 0xff || b === 0xf0 || b === 0xf7) {
          if (b === 0xff) q++
          let l = 0
          do l = (l << 7) | (bytes[q] & 0x7f)
          while (bytes[q++] & 0x80)
          q += l
          continue
        }
        status = b
        if ((b & 0xf0) === 0xe0) out.push({ ch: b & 0x0f, v: bytes[q] | (bytes[q + 1] << 7) })
        q += (b & 0xf0) === 0xc0 || (b & 0xf0) === 0xd0 ? 1 : 2
      }
      p = end
    }
    return out
  }
  check("hammer-on (ліга E4→F4): один щипок і вигин висоти", [hoNotes.length, bends(toMidi(ho, { humanize: false, guitarStrings: true }).bytes) > 0], [1, true])
  // Слайд (глісандо) E4 → G4: теж без другого щипка, вигин поступовий (кілька подій).
  const sl = G([bar([{ d: "4", n: ["E4"], gl: true }, { d: "4", n: ["G4"] }, { d: "2", r: true }])])
  check("слайд E4→G4: один щипок, вигин кількома кроками", [play(sl).length, bends(toMidi(sl, { humanize: false, guitarStrings: true }).bytes) >= 8], [1, true])
  // Приглушення долонею: «P.M.» над нотою — ноти такту грають пресетом приглушення. У банку з приглушенням ПО СТРУНАХ
  // (нейлонова, електрогітари v4: записано кожен лад кожної струни) — на каналі своєї струни: перед нотою канал
  // перемикається на банк приглушення цієї струни (60 + струна), перед звичайною нотою — назад (40 + струна).
  /** Вибори банку (CC 0) на каналі — по порядку у файлі. */
  const bankSelects = (bytes: Uint8Array, ch: number) => {
    const out: number[] = []
    let p = 14
    while (p + 8 <= bytes.length) {
      const len = (bytes[p + 4] << 24) | (bytes[p + 5] << 16) | (bytes[p + 6] << 8) | bytes[p + 7]
      let q = p + 8
      const end = q + len
      let status = 0
      while (q < end) {
        while (bytes[q++] & 0x80);
        let b = bytes[q]
        if (b & 0x80) q++
        else b = status
        if (b === 0xff || b === 0xf0 || b === 0xf7) {
          if (b === 0xff) q++
          let l = 0
          do l = (l << 7) | (bytes[q] & 0x7f)
          while (bytes[q++] & 0x80)
          q += l
          continue
        }
        status = b
        if ((b & 0xf0) === 0xb0 && (b & 0x0f) === ch && bytes[q] === 0) out.push(bytes[q + 1])
        q += (b & 0xf0) === 0xc0 || (b & 0xf0) === 0xd0 ? 1 : 2
      }
      p = end
    }
    return out
  }
  const pmDoc = G([bar([{ d: "4", n: ["E2"], txt: "P.M." }, { d: "4", n: ["E2"] }, { d: "2", r: true }]), bar([{ d: "1", n: ["E2"] }])])
  const pm = play(pmDoc)
  const s6 = line.stringChannels![5]
  check("P.M.: ноти до кінця такту — на каналі своєї струни пресетом приглушення (банк 66), далі — знову звичайним (46)", [pm.map((n) => n.channel === s6), bankSelects(toMidi(pmDoc, { humanize: false, guitarStrings: true }).bytes, s6 & 15)], [[true, true, true], [46, 66, 46]])
  const pmArt = G([bar([{ d: "1", n: ["A2"], art: ["palmMute"] }])])
  check("приглушення долонею (palmMute) — окремий прийом: п'ята струна, банк 65", [play(pmArt).map((n) => n.channel === line.stringChannels![4]), bankSelects(toMidi(pmArt, { humanize: false, guitarStrings: true }).bytes, line.stringChannels![4] & 15)], [[true], [45, 65]])
  // У банку без приглушення по струнах (Martin: пресети струн ведуть на той самий інструмент) — як раніше, окремим
  // каналом приглушених.
  const pmSteel: NotaDoc = { ...pmArt, parts: [{ ...pmArt.parts[0], program: 57025 }] }
  const steelLine = soundLines(pmSteel, {}, true)[0]
  check("приглушення в банку без записів по струнах (Martin) — на каналі приглушених", parseMidi(toMidi(pmSteel, { humanize: false, guitarStrings: true }).bytes).notes.map((n) => n.channel === steelLine.mutedChannel), [true])
  check("електрогітари v4 (і перевантажені), нейлонова, металева v4 і дванадцятиструнна мають приглушення по струнах; Martin і FreePats-варіанти — ні", [24, 26, 27, 28, 29, 30, 25, 106025, 57025, 57029, 57030].map((p) => GUITAR_STRINGS[p]?.mutedStrings), [60, 60, 60, 60, 60, 60, 11, 117, undefined, undefined, undefined])

  // Табулатура й звук — одна розкладка (lib/nota/guitar.ts): кожна нота грає на тій струні, що в табулатурі.
  const tri = (a: string, b: string, c: string): NotaEvent => ({ tup: [3, 2], e: [{ d: "8", n: [a] }, { d: "8", n: [b] }, { d: "8", n: [c] }] })
  const romance = G([
    { key: 1, mode: "minor", time: "3/4", s: [{ v: [[tri("B4", "G3", "B3"), tri("A4", "G3", "B3"), tri("G4", "G3", "B3")], [{ d: "2.", n: ["E2"] }]] }] },
    { s: [{ v: [[tri("C5", "A3", "C4"), tri("B4", "A3", "C4"), tri("A4", "A3", "C4")], [{ d: "2.", n: ["A2"] }]] }] },
  ])
  const pos = tabPositions(romance, 0)
  const want: number[] = []
  romance.measures.forEach((m, mi) =>
    m.s[0].v.forEach((v, vi) => {
      let i = 0
      for (const e of v) {
        const list = "tup" in e ? e.e.map((x, t) => ({ x, t })) : [{ x: e, t: undefined }]
        for (const { t } of list) want.push(pos.get(tabKey(eventId({ m: mi, s: 0, v: vi, i, t }), 0))!.string)
        i++
      }
    }),
  )
  const got = play(romance)
    .sort((a, b) => a.start - b.start || b.key - a.key)
    .map((n) => stringOf(n.channel))
  check("табулатура й звук — одні струни: мелодія на першій, бас на шостій і п'ятій", [got.filter((x) => x === 1).length, got.includes(6), got.includes(5), want.length === got.length], [6, true, true, true])
  check("табулатура й звук — одна розкладка (набір струн)", [...got].sort().join(""), [...want].sort().join(""))
  // Hammer-on / pull-off знаком (hopo): один щипок, вигин висоти на ±2 півтони (діапазон струни — 12).
  const semis = (v: number) => Math.round(((v - 8192) / 8191) * 12 * 10) / 10
  const hoUp = G([bar([{ d: "4", n: ["A4"], hopo: true }, { d: "4", n: ["B4"], hopo: true }, { d: "4", n: ["A4"] }, { d: "4", r: true }])])
  const hoB = bendList(toMidi(hoUp, { humanize: false, guitarStrings: true }).bytes).map((b) => semis(b.v))
  check("hammer-on і pull-off (hopo): один щипок, висота +2 і назад 0", [play(hoUp).length, hoB.includes(2), hoB.includes(0)], [1, true, true])
  const gr = G([bar([{ d: "8", n: ["A4"], grace: true, hopo: true }, { d: "2", n: ["B4"] }, { d: "2", r: true }])])
  check("форшлаг із hammer-on: один щипок", play(gr).length, 1)
  // Підтяжка: на тон угору (full); з поверненням — наприкінці знову рівно.
  const bendUp = bendList(toMidi(G([bar([{ d: "2", n: ["G4"], bend: 2 }, { d: "2", r: true }])]), { humanize: false, guitarStrings: true }).bytes).map((b) => semis(b.v))
  check("підтяжка full: висота доходить до +2 півтонів", Math.max(...bendUp), 2)
  // Слайд без сусідньої ноти (Guitar Pro: в'їзд у ноту, з'їзд із ноти): на струні — вигином висоти.
  const slideIn = bendList(toMidi(G([bar([{ d: "2", n: ["G4"], art: ["scoop"] }, { d: "2", r: true }])]), { humanize: false, guitarStrings: true }).bytes).map((b) => semis(b.v))
  check("в'їзд у ноту знизу: починається на два лади нижче й доходить до ноти", [slideIn[0], Math.min(...slideIn), slideIn.includes(0), Math.max(...slideIn)], [-2, -2, true, 0])
  const slideOut = bendList(toMidi(G([bar([{ d: "2", n: ["G4"], art: ["falloff"] }, { d: "2", r: true }])]), { humanize: false, guitarStrings: true }).bytes).map((b) => semis(b.v))
  check("з'їзд із ноти вниз: початок рівно, наприкінці — донизу (до трьох ладів), потім висота повертається", [slideOut[0], Math.min(...slideOut) < -2, slideOut[slideOut.length - 1]], [0, true, 0])
  const bendRel = bendList(toMidi(G([bar([{ d: "2", n: ["G4"], bend: 1, bendRel: true }, { d: "2", r: true }])]), { humanize: false, guitarStrings: true }).bytes).map((b) => semis(b.v))
  check("підтяжка ½ з поверненням: до +1 і назад до 0", [Math.max(...bendRel), bendRel[bendRel.length - 1]], [1, 0])
  const pre = bendList(toMidi(G([bar([{ d: "2", n: ["G4"], bend: 2, bendPre: true, bendRel: true }, { d: "2", r: true }])]), { humanize: false, guitarStrings: true }).bytes)
  check("pre-bend: ще до удару +2, потім донизу", [semis(pre.find((b) => b.v !== 8192)!.v), semis(pre[pre.length - 1].v)], [2, 0])
  const vib = bendList(toMidi(G([bar([{ d: "1", n: ["G4"], art: ["vibrato"] }])]), { humanize: false, guitarStrings: true }).bytes).map((b) => semis(b.v))
  check("вібрато: висота то вище, то нижче (±¼ тону)", [Math.max(...vib) > 0.1, Math.min(...vib) < -0.1, Math.max(...vib) <= 0.3], [true, true, true])
  // Не гітара: підтяжка й вібрато — вигином каналу (±2 півтони).
  const piano: NotaDoc = { nota: 1, meta: { title: "ф" }, parts: [{ id: "P1", name: "Фортепіано", program: 0, staves: [{ clef: "G" }] }], measures: [bar([{ d: "2", n: ["G4"], bend: 1 }, { d: "2", n: ["A4"], art: ["vibrato"] }])] }
  const pb = bendList(toMidi(piano, { humanize: false }).bytes).map((b) => Math.round(((b.v - 8192) / 8192) * 200))
  check("фортепіано: підтяжка ½ — +100 центів, вібрато — в обидва боки", [Math.max(...pb), Math.min(...pb) < 0], [100, true])
  // Інший строй і каподастр: звук — з табулатури, і нота, якої на цій струні не записано, не мовчить.
  const dropD = G([bar([{ d: "2", n: ["D2"] }, { d: "2", n: ["G2"] }])])
  dropD.parts[0].staves[0].tab = { tuning: ["E4", "B3", "G3", "D3", "A2", "D2"] }
  const dd = play(dropD)
  check("Drop D: D2 і G2 — на шостій струні", dd.map((n) => stringOf(n.channel)), [6, 6])
  // Бій як у гітариста (расгеадо): на сітці восьмих — униз (від баса), між ними — угору (від тонких).
  const em: NotaEvent = { d: "16", n: ["B2", "E3", "G3", "B3", "E4"] }
  const rasg = play(G([{ time: "3/8", s: [{ v: [[{ d: "8", n: ["E2"] }, em, em, em, em]] }] }]))
  const firstOf = (t0: number) => rasg.filter((n) => n.key !== 40 && n.start >= t0).sort((a, b) => a.start - b.start)[0]
  const q16 = 120
  check("расгеадо: удари униз-угору-униз-угору (перша струна чи п'ята першою)", [0, 1, 2, 3].map((i) => stringOf(firstOf(240 + i * q16).channel)), [5, 1, 5, 1])
  // Бій вісімками — як у гітариста: униз на долю, угору на «і» (сітка — чверть); чвертями — усі вниз; шістнадцятими —
  // униз на вісімки (власник 26.11; досі вісімки звучали всі вниз).
  const emChord = (d: string): NotaEvent => ({ d, n: ["E2", "B2", "E3", "G3", "B3", "E4"] }) as NotaEvent
  const firstString = (ns: ReturnType<typeof play>, t0: number) => stringOf(ns.filter((n) => n.start >= t0 - 2).sort((a, b) => a.start - b.start)[0].channel)
  const eighths = play(G([bar(Array.from({ length: 8 }, () => emChord("8")))]))
  check("бій вісімками: униз-угору по черзі (перша — шоста струна, потім перша)", Array.from({ length: 8 }, (_, i) => firstString(eighths, i * 240)), [6, 1, 6, 1, 6, 1, 6, 1])
  const quarters = play(G([bar(Array.from({ length: 4 }, () => emChord("4")))]))
  check("бій чвертями — усі вниз", Array.from({ length: 4 }, (_, i) => firstString(quarters, i * 480)), [6, 6, 6, 6])
  const sixteenths = play(G([bar([...Array.from({ length: 4 }, () => emChord("16")), emChord("4"), emChord("2")])]))
  check("бій шістнадцятими — униз на вісімки, угору між ними (як раніше)", Array.from({ length: 4 }, (_, i) => firstString(sixteenths, i * 120)), [6, 1, 6, 1])
  // Відкрита басова струна дзвенить під акордами (до наступного щипка шостої), а не восьму.
  const bassNote = rasg.find((n) => n.key === 40)!
  check("відкритий бас дзвенить під акордами: до кінця такту, не восьму", bassNote.end >= 3 * 240 - 5, true)
  // Пауза в голосі — струну глушать; стакато — теж коротко.
  const rested = play(G([bar([{ d: "4", n: ["E2"] }, { d: "4", r: true }, { d: "2", r: true }])]))
  check("пауза після ноти глушить струну", rested[0].end <= 480 + 2, true)
  const stac = play(G([bar([{ d: "4", n: ["E2"], art: ["staccato"] }, { d: "4", n: ["G3"] }, { d: "2", r: true }])]))
  check("стакато — не дзвенить далі", stac.find((n) => n.key === 40)!.end < 480, true)
  // Притиснута нота дзвенить, доки рука тримає лад, — рука поїхала далеко (лад 10 після 1-го) — глушиться.
  const hand = play(G([bar([{ d: "8", n: ["F3"], strNo: [4] }, { d: "8", n: ["C4"], strNo: [2] }, { d: "8", n: ["G4"], strNo: [2] }, { d: "8", n: ["D5"], strNo: [2] }, { d: "2", r: true }])]))
  const f3 = hand.find((n) => n.key === 53)!
  check("притиснута нота дзвенить, поки рука на місці, і глушиться, коли рука поїхала", [f3.end > 240, f3.end <= hand.find((n) => n.key === 74)!.start + 2], [true, true])
  const openG = G([bar([{ d: "1", n: ["G2"], strNo: [5] }])])
  openG.parts[0].staves[0].tab = { tuning: ["D4", "B3", "G3", "D3", "G2", "D2"] }
  check("відкритий G: G2 на п'ятій (записів нижче ля там немає) — грає шоста, не тиша", stringOf(play(openG)[0].channel), 6)
}

// ── Ударні установки зі справжніх записів (власник 03.10): набір — стиль, прийоми — клавіші ──
{
  check("набір ударних — ключ банку записів (банк 128 × 1000 + програма)", [kitOverlayProgram(0), kitOverlayProgram(32), kitOverlayProgram(HAND_KIT)], [128000, 128032, 128060])
  check("кожен записаний набір має свій файл, і він у наборі доповнень «Ударні установки»", RECORDED_KITS.map((k) => [isLiveInstrument(kitOverlayProgram(k)), soundPackOf(kitOverlayProgram(k))]), RECORDED_KITS.map(() => [true, "drums"]))
  check("файли наборів різні (записані й два попередні)", new Set(NOTA_OVERLAYS.filter((o) => o.program >= 128000).map((o) => o.url)).size, RECORDED_KITS.length + 2)
  check("попередня установка (загальний банк) лишилась вибором: свій файл, без позначки ♪, у переліку, прийоми — найближчим ударним", [NOTA_OVERLAYS.some((o) => o.program === kitOverlayProgram(LEGACY_KIT)), isLiveInstrument(kitOverlayProgram(LEGACY_KIT)), DRUM_KITS.some((d) => d.program === LEGACY_KIT), kitKey(88, LEGACY_KIT)], [true, false, true, 49])
  check("усі записані набори — у переліку наборів", RECORDED_KITS.every((k) => DRUM_KITS.some((d) => d.program === k)), true)
  check("ключ набору не збігається з жодним інструментом (0 — рояль, 128000 — установка)", [isLiveInstrument(0), kitOverlayProgram(0) === 0], [true, false])
  // Прийоми гри.
  check("римшот — клавіша 40 на місці малого барабана, у ноті — явна клавіша", [drumPos(40), drumKey("C5", 40), drumKey("C5")], [{ pos: "C5", dk: 40 }, 40, 38])
  check("заглушений креш — клавіша 88 на місці креша", [drumPos(88), drumKey("A5", 88)], [{ pos: "A5", dk: 88 }, 88])
  check("прийом у записаному наборі — своєю клавішею, у наборі без такого запису — найближчим ударним", [kitKey(88, 0), kitKey(91, 32), kitKey(88, LEGACY_ORCHESTRA_KIT), kitKey(91, 48), kitKey(92, 48), kitKey(38, 48)], [88, 91, 49, 46, 47, 38])
  const choke = (program: number): NotaDoc => {
    const d = oneStaff({ kit: true, program }, "G", ["A5", "C5"])
    ;(d.measures[0].s[0].v[0][0] as NoteEvent).dk = [88]
    d.parts[0].staves[0].clef = "perc"
    return d
  }
  check("гра: заглушений креш у звичайній установці — клавіша 88, у попередніх оркестрових (без запису) — 49", [sounding(choke(0)), sounding(choke(LEGACY_ORCHESTRA_KIT))], [[88, 38], [49, 38]])
  check("введення: заглушений креш у наборі без запису чути кришем", previewKeys(choke(LEGACY_ORCHESTRA_KIT), 0, [parsePitch("A5")!]).kit, true)
  // Ручна перкусія: ті самі клавіші, свої назви.
  check("ручна перкусія: великий барабан — бас кахона, малий — ляпас, хет — шейкер", [36, 38, 42].map((k) => drumsOfKit(HAND_KIT).find((d) => d.key === k)?.name), ["Кахон (бас)", "Кахон (ляпас правою)", "Шейкер"])
  check("установка: у переліку — всі ударні таблиці", drumsOfKit(0).length > 25, true)
  // Ударні — у переліку інструментів: партія стає ударною й назад.
  const g = newScore({ template: "solo", program: 24, measures: 1 })
  const asKit = setPartKit(g, 0, 32)
  check("інструмент → ударні: ключ ударний, набір джазовий, без «Як звучить»", [asKit.parts[0].kit, asKit.parts[0].program, asKit.parts[0].staves[0].clef, asKit.parts[0].sounds, asKit.parts[0].name], [true, 32, "perc", undefined, "Ударні"])
  const back = setPartKit(asKit, 0, null, 73)
  check("ударні → інструмент: флейта в скрипковому ключі", [back.parts[0].kit, back.parts[0].program, back.parts[0].staves[0].clef, back.parts[0].name], [undefined, 73, "G", "Флейта"])
  const named = setPartKit({ ...g, parts: [{ ...g.parts[0], name: "Моя партія" }] }, 0, 0)
  check("власну назву партії не чіпаємо", named.parts[0].name, "Моя партія")
  check("шаблон «Ударна установка»: одна ударна партія", newScore({ template: "drums" }).parts.map((p) => [p.kit, p.staves[0].clef]), [[true, "perc"]])
  // Оркестрові ударні: записи VCSL; дріб — тремоло від трьох рисок.
  check("оркестрові ударні — записами; попередній набір (65) лишився вибором без ♪", [isLiveInstrument(kitOverlayProgram(ORCHESTRA_KIT)), isLiveInstrument(kitOverlayProgram(LEGACY_ORCHESTRA_KIT)), DRUM_KITS.some((d) => d.program === LEGACY_ORCHESTRA_KIT)], [true, false, true])
  check("оркестрові: свої назви клавіш (великий барабан концертний, тарілки парою, гонг)", [36, 49, 52].map((k) => drumsOfKit(ORCHESTRA_KIT).find((d) => d.key === k)?.name), ["Великий барабан (концертний)", "Тарілки (удар парою)", "Гонг"])
  const rollDoc = (program: number, trem: number): NotaDoc => {
    const d = oneStaff({ kit: true, program }, "G", ["F4", "C5"])
    ;(d.measures[0].s[0].v[0][0] as NoteEvent).trem = trem
    ;(d.measures[0].s[0].v[0][0] as NoteEvent).d = "2"
    d.measures[0].s[0].v[0].splice(2)
    d.parts[0].staves[0].clef = "perc"
    return d
  }
  check("оркестрові: тремоло трьома рисками на великому барабані — одна нота записаного дробу (клавіша 96)", sounding(rollDoc(ORCHESTRA_KIT, 3)), [96, 38])
  check("оркестрові: дві риски — рівні повтори удару, як і раніше", sounding(rollDoc(ORCHESTRA_KIT, 2)).filter((k) => k === 36).length, 8)
  check("звичайна установка: дробу не записано — тремоло повторами удару", [sounding(rollDoc(0, 3)).includes(96), sounding(rollDoc(0, 3)).filter((k) => k === 36).length > 4], [false, true])
  check("прийом, якого в наборі немає, — найближчим ударним: дріб у джазовій установці → удар, заглушений креш в оркестрових — є", [kitKey(96, 32), kitKey(89, ORCHESTRA_KIT), kitKey(88, ORCHESTRA_KIT), kitKey(98, ORCHESTRA_KIT)], [36, 57, 88, 98])
  check("клавіша дробу: великий барабан → 96, малий → 97, підвісна тарілка → 98, бубон → 99, трикутник → 100", [36, 38, 51, 54, 81].map((k) => rollKey(k, ORCHESTRA_KIT)), [96, 97, 98, 99, 100])
  // Набір з панелі ударних: удар на курсор і далі; «у ту саму долю» — до щойно введеного.
  const blank = newScore({ template: "drums", measures: 1 })
  const hit1 = enterDrum(blank, { path: { m: 0, s: 0, v: 0, i: 0 } }, 37, { dur: "8" })
  const first = hit1.doc.measures[0].s[0].v[0][0] as NoteEvent
  check("панель ударних: удар по ободу восьмою — місце малого барабана, клавіша в ноті; курсор пішов далі", [first.d, first.n, first.dk, hit1.sel?.path.i], ["8", ["C5"], [37], 1])
  const kick = enterDrum(blank, { path: { m: 0, s: 0, v: 0, i: 0 } }, 36, { dur: "4" })
  check("великий барабан — без явної клавіші (місце його)", [(kick.doc.measures[0].s[0].v[0][0] as NoteEvent).n, (kick.doc.measures[0].s[0].v[0][0] as NoteEvent).dk], [["F4"], undefined])
  const both = toggleDrum(kick.doc, { path: { m: 0, s: 0, v: 0, i: 0 } }, 42)
  check("у ту саму долю: до великого барабана — закритий хет", sounding(both.doc).slice(0, 2), [36, 42])
  // Проба набору: усе на 10-му каналі, чути барабани й тарілки.
  const kn = kitNotes()
  check("проба набору — на 10-му каналі: великий, малий, хет, томи, креш", [kn.every((n) => n.ch === KIT_CHANNEL), [36, 38, 42, 46, 50, 47, 43, 49].every((k) => kn.some((n) => n.key === k))], [true, true])
}

// ── Саксофони зі справжніх записів (власник 03.10) ──
{
  const saxes = [64, 65, 66, 67]
  check("сопрано, альт, тенор, баритон — у переліку, записами, у наборі «Духові»", saxes.map((p) => [INSTRUMENTS.some((i) => i.program === p), isLiveInstrument(p), soundPackOf(p)]), saxes.map(() => [true, true, "winds"]))
  check("попередній альт (загальний банк) лишився вибором: у переліку, без ♪, у «Попередніх звуках», грає банком 1", [INSTRUMENTS.some((i) => i.program === 1065), isLiveInstrument(1065), soundPackOf(1065), bankOfProgram(1065), baseProgram(1065)], [true, false, "legacy", 1, 65])
  // Ноти під лігою — двійником без атаки (банк 10) на окремому каналі; без ліги — язиком, звичайним пресетом.
  const slur = oneStaff({ program: 65 }, "G", ["G4", "A4", "B4", "C5"])
  ;(slur.measures[0].s[0].v[0][0] as NoteEvent).sl = "("
  ;(slur.measures[0].s[0].v[0][3] as NoteEvent).sl = ")"
  const midi = parseMidi(toMidi(slur, { humanize: false }).bytes)
  const line = soundLines(slur)[0]
  check("саксофон під лігою: перша нота — звичайним пресетом, наступні — двійником на своєму каналі", [line.twinChannel !== undefined, midi.notes.filter((n) => n.channel === line.channel).map((n) => n.key), midi.notes.filter((n) => n.channel === line.twinChannel).map((n) => n.key)], [true, [67], [69, 71, 72]])
  const plain = parseMidi(toMidi(oneStaff({ program: 65 }, "G", ["G4", "A4", "B4", "C5"]), { humanize: false }).bytes)
  check("саксофон без ліги — усі ноти язиком (звичайний пресет)", plain.notes.every((n) => n.channel === line.channel), true)
}

// ── Клавесин, вібрафон, блокфлейта із записів; регістри й палички — варіантами (03.10) ──
{
  const fresh = [6, 2006, 3006, 11, 2011, 3011, 74, 69]
  check("клавесин (8′, 8′+4′, 4′), вібрафон (тверді, м'які палички, смичком), блокфлейта, англійський ріжок — у переліку й записами", fresh.map((p) => [INSTRUMENTS.some((i) => i.program === p), isLiveInstrument(p)]), fresh.map(() => [true, true]))
  check("варіанти грають своїм банком тієї самої програми", [2006, 3006, 2011, 3011].map((p) => [bankOfProgram(p), baseProgram(p)]), [[2, 6], [3, 6], [2, 11], [3, 11]])
  check("попередні звуки (загальний банк) лишились вибором, без ♪, у наборі «Попередні звуки»", [1006, 1011, 1074, 1069].map((p) => [INSTRUMENTS.some((i) => i.program === p), isLiveInstrument(p), soundPackOf(p)]), [1006, 1011, 1074, 1069].map(() => [true, false, "legacy"]))
  check("набори доповнень: клавесин і вібрафон — «Клавішні, дзвони й інше», блокфлейта — «Духові»", [soundPackOf(6), soundPackOf(2006), soundPackOf(3011), soundPackOf(74)], ["bells", "bells", "bells", "winds"])
}

// ── Прийоми гри записами: стакато/спікато, тремоло, піцикато, сурдина (власник 03.10) ──
{
  /** Доріжки MIDI: порт (мета 0x21), банк і програма з початку доріжки, клавіші взятих нот. */
  const tracksOf = (bytes: Uint8Array) => {
    const out: { port: number; bank: number; banks: number[]; channel: number; program: number; keys: number[] }[] = []
    let p = 14
    while (p + 8 <= bytes.length) {
      const len = (bytes[p + 4] << 24) | (bytes[p + 5] << 16) | (bytes[p + 6] << 8) | bytes[p + 7]
      const end = p + 8 + len
      let i = p + 8
      let status = 0
      const tr = { port: 0, bank: 0, banks: [] as number[], channel: -1, program: -1, keys: [] as number[] }
      while (i < end) {
        while (bytes[i++] & 0x80);
        let st = bytes[i]
        if (st & 0x80) i++
        else st = status
        if (st === 0xff) {
          const type = bytes[i++]
          let n = 0
          let c
          do {
            c = bytes[i++]
            n = (n << 7) | (c & 0x7f)
          } while (c & 0x80)
          if (type === 0x21) tr.port = bytes[i]
          i += n
          continue
        }
        status = st
        const kind = st & 0xf0
        if (kind !== 0xf0 && tr.channel < 0) tr.channel = st & 0x0f
        if (kind === 0xc0) tr.program = bytes[i++]
        else if (kind === 0xd0) i++
        else {
          const a = bytes[i++]
          const b = bytes[i++]
          if (kind === 0x90 && b > 0) tr.keys.push(a)
          if (kind === 0xb0 && a === 0) {
            tr.bank = b
            tr.banks.push(b)
          }
        }
      }
      out.push(tr)
      p = end
    }
    return out.filter((t) => t.program >= 0)
  }
  check("слова прийомів: pizz. / arco / con sord. / senza sord.; «жарко» — не арко", ["pizz.", "arco", "con sord.", "senza sord.", "піцикато", "з сурдиною", "жарко"].map((x) => directionsOf(x).filter((d) => d.kind === "technique").map((d) => (d as { mode: string }).mode).join()), ["pizz", "arco", "mute", "open", "pizz", "mute", ""])
  const violin = oneStaff({ program: 40 }, "G", ["A4", "B4", "C5", "D5", "E5", "F5", "G5", "A5"])
  const ev = (i: number) => violin.measures[Math.floor(i / 4)].s[0].v[0][i % 4] as NoteEvent
  ev(0).art = ["staccato"]
  ev(2).trem = 3
  ev(3).txt = "pizz."
  ev(5).txt = "arco"
  const vl = soundLines(violin)[0]
  check("скрипка: прийоми нот нотоносця й канали прийомів на наступному порту", [[...(staffTechniques(violin).get(0) ?? [])].sort(), vl.techChannels], [["pizz", "short", "trem"], { short: 16, trem: 17, pizz: 18, vib: 19, vibleg: 20 }])
  const vt = tracksOf(toMidi(violin, { humanize: false }).bytes)
  const find = (bank: number) => vt.find((t) => t.bank === bank && t.port === 1)
  check("скрипка: стакато — пресетом спікато (банк 20, порт 1)", find(20)?.keys, [69])
  check("скрипка: тремоло трьома рисками — одна тягнута нота пресетом тремоло (банк 21), а не повтори", find(21)?.keys, [72])
  check("скрипка: від «pizz.» до «arco» — щипком (банк 22)", find(22)?.keys, [74, 76])
  check("скрипка: решта нот — звичайним пресетом на основному каналі", vt.filter((t) => t.port === 0).flatMap((t) => t.keys).sort((a, b) => a - b), [71, 77, 79, 81])
  const flat = tracksOf(toMidi(violin, { humanize: false, techniques: false }).bytes)
  check("файл MIDI для інших програм (techniques: false): без портів, тремоло — повторами", [flat.every((t) => t.port === 0), flat.flatMap((t) => t.keys).filter((k) => k === 72).length > 4], [true, true])
  const piano = oneStaff({ program: 0 }, "G", ["A4", "B4"])
  ;(piano.measures[0].s[0].v[0][0] as NoteEvent).art = ["staccato"]
  check("рояль: записів прийомів немає — стакато, як раніше, на основному каналі", tracksOf(toMidi(piano, { humanize: false }).bytes).map((t) => [t.port, t.bank]), [[0, 0]])
  const orch = oneStaff({ program: 48 }, "G", ["A4", "B4"])
  ;(orch.measures[0].s[0].v[0][0] as NoteEvent).txt = "pizz."
  const ot = tracksOf(toMidi(orch, { humanize: false }).bytes).find((t) => t.port === 1)
  check("струнний оркестр: піцикато — окремим інструментом «Піцикато» (програма 45)", [ot?.bank, ot?.program, ot?.keys], [0, 45, [69, 71]])
  const trumpet = oneStaff({ program: 56 }, "G", ["A4", "B4", "C5", "D5"])
  ;(trumpet.measures[0].s[0].v[0][1] as NoteEvent).txt = "con sord."
  ;(trumpet.measures[0].s[0].v[0][3] as NoteEvent).txt = "senza sord."
  const tt = tracksOf(toMidi(trumpet, { humanize: false }).bytes)
  check("труба: від «con sord.» до «senza sord.» — із сурдиною (банк 23)", [tt.find((t) => t.bank === 23)?.keys, tt.filter((t) => t.port === 0).flatMap((t) => t.keys)], [[71, 72], [69, 74]])
  check("мікшер: канали прийомів рядка — пресети прийомів вибраного інструмента (флейта не має тремоло — грає звичайним)", [techniqueChannelPrograms(vl, 40), techniqueChannelPrograms(vl, 73)], [[{ channel: 16, program: 20040 }, { channel: 17, program: 21040 }, { channel: 18, program: 22040 }, { channel: 19, program: 40 }, { channel: 20, program: 40 }], [{ channel: 16, program: 20073 }, { channel: 17, program: 73 }, { channel: 18, program: 73 }, { channel: 19, program: 73 }, { channel: 20, program: 73 }]])
  check("кожен пресет прийому — у файлі свого інструмента або окремим інструментом зі своїм файлом", Object.entries(TECHNIQUES).every(([p, t]) => Object.values(t).every((x) => (x! >= 20000 ? baseProgram(x!) === baseProgram(Number(p)) : isLiveInstrument(x!)))), true)
  check("попередні записи й групи прийомів не мають (грають, як раніше)", [techniqueProgram(70040, "short"), techniqueProgram(2056, "short"), techniqueProgram(1068, "short")], [undefined, undefined, undefined])
  // Файли банків справді мають пресети прийомів (банк × 1000 + програма), а звичайний пресет і двійник — на місці.
  const { SoundBankLoader, BasicSoundBank } = await import("spessasynth_core")
  await BasicSoundBank.isSF3DecoderReady
  const { readFileSync } = await import("node:fs")
  const presetsOf = new Map<string, { has: (preset: string) => boolean }>()
  const presets = (url: string) => {
    if (notHere(url)) return { has: () => true }
    if (!presetsOf.has(url)) {
      const b = readFileSync(`public${url}`)
      const bank = SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
      presetsOf.set(url, new Set(bank.presets.map((x: { bankMSB: number; program: number }) => `${x.bankMSB}:${x.program}`)))
    }
    return presetsOf.get(url)!
  }
  const missing: string[] = []
  for (const [p, techs] of Object.entries(TECHNIQUES)) {
    const url = NOTA_OVERLAYS.find((o) => o.program === Number(p) && !o.bank)?.url
    if (!url) {
      missing.push(`${p}: немає файлу`)
      continue
    }
    const has = presets(url)
    if (!has.has(`${bankOfProgram(Number(p))}:${baseProgram(Number(p))}`)) missing.push(`${p}: немає звичайного пресета в ${url}`)
    for (const [k, tp] of Object.entries(techs)) if (tp! >= 20000 && !has.has(`${Math.floor(tp! / 1000)}:${tp! % 1000}`)) missing.push(`${p} ${k}: немає пресета ${tp} у ${url}`)
    const twin = LEGATO_TWIN[Number(p)]
    if (twin !== undefined && !has.has(`10:${p}`)) missing.push(`${p}: зник легато-двійник`)
    if (Number(p) >= 1000 && !INSTRUMENTS.some((i) => i.program === Number(p))) missing.push(`${p}: варіанта немає в переліку`)
  }
  check("у файлах інструментів є пресети всіх прийомів, звичайний пресет і легато-двійник", missing, [])
  // ── Акордеон, баян, губна гармоніка із записів; записане вібрато витриманих нот (04.10) ──
  check("акордеон, баян, губна гармоніка — у переліку, записами, у своєму наборі", [21, 23, 22].map((p) => [INSTRUMENTS.some((i) => i.program === p), isLiveInstrument(p), soundPackOf(p)]), [[true, true, "reeds"], [true, true, "reeds"], [true, true, "reeds"]])
  check("попередні акордеон, баян і гармоніка (загальний банк) лишились вибором: у переліку, без ♪, у «Попередніх звуках»", [1021, 1023, 1022].map((p) => [INSTRUMENTS.some((i) => i.program === p), isLiveInstrument(p), soundPackOf(p), bankOfProgram(p), baseProgram(p)]), [[true, false, "legacy", 1, 21], [true, false, "legacy", 1, 23], [true, false, "legacy", 1, 22]])
  check("орган і фісгармонія лишились у наборі «Орган»", [soundPackOf(19), soundPackOf(20), soundPackOf(16)], ["organ", "organ", "organ"])
  // Губна гармоніка: чверті при 120 — по 0,5 с, половинна — 1 с; найкоротша нота з вібрато — 0,5 с звучання.
  const harm = oneStaff({ program: 22 }, "G", ["C5", "D5", "E5", "F5"])
  harm.measures[0].tempo = { bpm: 120, beat: "4" }
  ;(harm.measures[0].s[0].v[0] as NoteEvent[]).splice(0, 4, { d: "8", n: ["C5"] } as NoteEvent, { d: "8", n: ["D5"] } as NoteEvent, { d: "8", n: ["E5"], art: ["staccato"] } as NoteEvent, { d: "8", n: ["F5"] } as NoteEvent, { d: "2", n: ["G5"] } as NoteEvent)
  const hl = soundLines(harm)[0]
  check("канали записаного вібрато — кожному рядку (у нотах його не пишуть), на наступному порту", [hl.techChannels, [...(staffTechniques(harm).get(0) ?? [])]], [{ short: 16, vib: 17, vibleg: 18 }, ["short"]])
  const ht = tracksOf(toMidi(harm).bytes)
  check("гармоніка: витримана нота — записом із вібрато (банк 24), стакато — записом з акцентом (банк 20), короткі — звичайним", [ht.find((t) => t.bank === 24)?.keys, ht.find((t) => t.bank === 20)?.keys, ht.filter((t) => t.port === 0).flatMap((t) => t.keys)], [[79], [76], [72, 74, 77]])
  check("без «виконавця» (humanize: false) і для файлу MIDI — усе звичайним пресетом, без вібрато-каналу", [tracksOf(toMidi(harm, { humanize: false }).bytes).some((t) => t.bank === 24), tracksOf(toMidi(harm, { techniques: false }).bytes).every((t) => t.port === 0 && t.bank === 0)], [false, true])
  check("вибрано в мікшері інструмент без записаного вібрато (флейта) — витримана нота лишається на основному каналі", tracksOf(toMidi(harm, { programs: { [hl.label]: 73 } }).bytes).some((t) => t.bank === 24), false)
  // ── Нота не запізнюється: випередження за таблицею розгону записів (04.10) ──
  {
    const { ONSET_FILES, onsetLeadMs } = await import("../lib/nota/onset-lead")
    const { statSync } = await import("node:fs")
    const urls = [...new Set(NOTA_OVERLAYS.filter((o) => o.program < 128000).map((o) => o.url))]
    check("таблицю випередження знято з нинішніх файлів банків (змінився файл — npx tsx scripts/nota-onset-table.mts)", urls.filter((u) => !notHere(u) && ONSET_FILES[u] !== statSync(`public${u}`).size), [])
    /** Натискання нот MIDI: доріжка, тік, клавіша. */
    const noteOns = (bytes: Uint8Array) => {
      const out: { track: number; tick: number; key: number; off?: number }[] = []
      let p = 14
      let track = 0
      while (p + 8 <= bytes.length) {
        const len = (bytes[p + 4] << 24) | (bytes[p + 5] << 16) | (bytes[p + 6] << 8) | bytes[p + 7]
        const end = p + 8 + len
        let i = p + 8
        let status = 0
        let tick = 0
        while (i < end) {
          let d = 0
          let c
          do {
            c = bytes[i++]
            d = (d << 7) | (c & 0x7f)
          } while (c & 0x80)
          tick += d
          let st = bytes[i]
          if (st & 0x80) i++
          else st = status
          if (st === 0xff) {
            i++
            let n = 0
            do {
              c = bytes[i++]
              n = (n << 7) | (c & 0x7f)
            } while (c & 0x80)
            i += n
            continue
          }
          status = st
          const kind = st & 0xf0
          if (kind === 0xc0 || kind === 0xd0) i++
          else {
            const a = bytes[i++]
            const b2 = bytes[i++]
            if (kind === 0x90 && b2 > 0) out.push({ track, tick, key: a })
            if (kind === 0x80 || (kind === 0x90 && b2 === 0)) {
              const open = [...out].reverse().find((x) => x.track === track && x.key === a && x.off === undefined)
              if (open) open.off = tick
            }
          }
        }
        track++
        p = end
      }
      return out
    }
    // Флейта й рояль: до, мі, соль першої октави четвертями, темп 120 (чверть = 480 тіків = 0,5 с).
    const duet: NotaDoc = {
      nota: 1,
      meta: { title: "т" },
      parts: [
        { id: "P1", name: "", program: 73, staves: [{ clef: "G" }] },
        { id: "P2", name: "", program: 0, staves: [{ clef: "G" }] },
      ],
      measures: [{ key: 0, time: "4/4", tempo: { bpm: 120, beat: "4" }, s: [{ v: [[{ d: "4", n: ["C4"] }, { d: "4", n: ["E4"] }, { d: "4", n: ["G4"] }, { d: "4", n: ["G4"] }]] }, { v: [[{ d: "4", n: ["C4"] }, { d: "4", n: ["E4"] }, { d: "4", n: ["G4"] }, { d: "4", n: ["G4"] }]] }] }],
    } as NotaDoc
    // «Виконавець» ще й веде темп (тік — не завжди 1/960 с): без нього ноти рівно в долю, випередження — в чистому вигляді.
    const lead = noteOns(toMidi(duet, { perform: false }).bytes)
    const plain = noteOns(toMidi(duet, { perform: false, onsetLead: false }).bytes)
    const fl = (list: typeof lead) => list.filter((x) => x.track === 1)
    const pn = (list: typeof lead) => list.filter((x) => x.track === list[list.length - 1].track)
    const ms = (ticks: number) => Math.round((ticks / 960) * 1000)
    const got = fl(plain).slice(1).map((x, i) => ms(x.tick - fl(lead)[i + 1].tick))
    // Сила удару ноти («виконавець» веде її) — у межах середнього чи гучного шару: випередження — одне з двох.
    const want = [64, 67, 67].map((k) => [72, 100].map((v) => Math.min(120, onsetLeadMs(73, k, v))))
    check("флейта бере ноту раніше — на стільки, скільки її запис розгортається (перша нота твору — з нуля)", got.every((g, i) => want[i].some((w) => Math.abs(w - g) <= 2) && g >= 20), true)
    check("у таблиці є флейта й хор, немає рояля й гітари (звучать одразу)", [onsetLeadMs(73, 64, 78) >= 20, onsetLeadMs(2052, 67, 78) >= 30, onsetLeadMs(0, 60, 78), onsetLeadMs(24, 60, 78)], [true, true, 0, 0])
    check("рояль — точно в долю", pn(lead).map((x) => x.tick), pn(plain).map((x) => x.tick))
    check("повторена нота: попередню відпущено до нового натискання", fl(lead)[2].off! < fl(lead)[3].tick, true)
    check("без «виконавця» — ноти точно в долю (чверть — 480 тіків)", noteOns(toMidi(duet, { humanize: false }).bytes).filter((x) => x.track === 1).map((x) => x.tick), [0, 480, 960, 1440])
    check("файл MIDI для інших програм — без випередження", fl(noteOns(toMidi(duet, { perform: false, lyrics: true, legatoTwins: false, techniques: false, onsetLead: false }).bytes)).map((x) => x.tick), fl(plain).map((x) => x.tick))
  }
  // ── Гітара металева по струнах, арктоп, баси з повного діапазону (04.10) ──
  {
    const steel = oneStaff({ program: 25 }, "G", ["E3", "G3", "B3", "E4"])
    ;(steel.measures[0].s[0].v[0][3] as NoteEvent).art = ["palmMute"]
    const sl = soundLines(steel)[0]
    check("металева гітара грає по струнах: шість каналів струн і канал приглушення", [sl.stringChannels?.length, sl.mutedChannel !== undefined], [6, true])
    const banks = [...new Set(tracksOf(toMidi(steel, { humanize: false }).bytes).map((t) => t.bank))].sort((x, y) => x - y)
    check("металева v4: струни — пресетами банків 5–10, приглушена долонею нота — на каналі своєї струни банком 12–17", [banks.every((x) => (x >= 5 && x <= 10) || (x >= 12 && x <= 17)), banks.some((x) => x >= 12 && x <= 17)], [true, true])
    check("у файлі металевої гітари v4 — шестиструнна (0, 5–10, 11, 12–17) і дванадцятиструнна (106, 107–112, 113, 118–123)", [0, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 106, 107, 108, 109, 110, 111, 112, 113, 118, 119, 120, 121, 122, 123].filter((bk) => !presets("/soundfonts/nota-guitar-steel-v4.sf3").has(`${bk}:25`)), [])
    {
      const twelve = oneStaff({ program: 106025 }, "G", ["E3", "G3", "B3", "E4"])
      ;(twelve.measures[0].s[0].v[0][3] as NoteEvent).art = ["palmMute"]
      const tb = [...new Set(tracksOf(toMidi(twelve, { humanize: false }).bytes).map((t) => t.bank))].sort((x, y) => x - y)
      check("дванадцятиструнна — у переліку, записами; струни — банки 107–112, приглушення по струнах — 118–123", [INSTRUMENTS.some((i) => i.program === 106025), isLiveInstrument(106025), baseProgram(106025), soundPackOf(106025), tb.every((x) => (x >= 107 && x <= 112) || (x >= 118 && x <= 123)), tb.length > 0], [true, true, 25, "guitars", true, true])
    }
    check("ліцензія CC BY 4.0 набору AG-PT-set лежить поруч із файлом металевої гітари v4", [readFileSync("public/soundfonts/nota-guitar-steel-v4.LICENSE.txt", "utf8").includes("Creative Commons Attribution 4.0"), readFileSync("public/soundfonts/nota-guitar-steel-v4.LICENSE.txt", "utf8").includes("10.5281/zenodo.10159492")], [true, true])
    check("у файлі металевої гітари v3 є пресети струн і записаного приглушення (60, 61–66)", [0, 41, 42, 43, 44, 45, 46, 60, 61, 62, 63, 64, 65, 66].filter((bk) => !presets("/soundfonts/nota-guitar-steel-v3.sf3").has(`${bk}:25`)), [])
    check("Martin (v2) лишився варіантом і теж грає по струнах: банки струн 98–103, приглушення 117", [INSTRUMENTS.some((i) => i.program === 57025), isLiveInstrument(57025), baseProgram(57025), soundPackOf(57025), [0, 41, 46, 60].filter((bk) => !presets("/soundfonts/nota-guitar-steel-v2.sf3").has(`${bk}:25`))], [true, true, 25, "guitars", []])
    {
      const old = oneStaff({ program: 57025 }, "G", ["E3", "G3", "B3", "E4"])
      ;(old.measures[0].s[0].v[0][3] as NoteEvent).art = ["palmMute"]
      const ob = [...new Set(tracksOf(toMidi(old, { humanize: false }).bytes).map((t) => t.bank))].sort((x, y) => x - y)
      check("Martin-варіант: струни — банки 98–103, приглушення — 117", [ob.every((x) => (x >= 98 && x <= 103) || x === 117), ob.includes(117)], [true, true])
    }
    check("ліцензія MIT нової металевої гітари лежить поруч із файлом", readFileSync("public/soundfonts/nota-guitar-steel-v3.LICENSE.txt", "utf8").includes("MIT License"), true)
    // 04.10, вечір: типова — Taylor (v4: за «вухом» не далі від живої, ніж Martin; три сили удару, записи по струнах),
    // Martin (v2) — варіант 57025, Fender (v3) — варіант 30025.
    check("типова металева гітара — Taylor (файл v4); Fender (v3) — варіант 30025 у переліку, записами", [NOTA_OVERLAYS.find((o) => o.program === 25)?.url, NOTA_OVERLAYS.find((o) => o.program === 30025)?.url, NOTA_OVERLAYS.find((o) => o.program === 30025)?.bank, INSTRUMENTS.some((i) => i.program === 30025), isLiveInstrument(30025), baseProgram(30025), soundPackOf(30025)], ["/soundfonts/nota-guitar-steel-v4.sf3", "/soundfonts/nota-guitar-steel-v3.sf3", 30, true, true, 25, "guitars"])
    {
      const fender = oneStaff({ program: 30025 }, "G", ["E3", "G3", "B3", "E4"])
      ;(fender.measures[0].s[0].v[0][3] as NoteEvent).art = ["palmMute"]
      const fb = [...new Set(tracksOf(toMidi(fender, { humanize: false }).bytes).map((t) => t.bank))].sort((x, y) => x - y)
      check("Fender-варіант: струни — банки 71–76 (зсув 30), приглушення по струнах — 91–96, усе в межах MIDI", [fb.every((x) => (x >= 71 && x <= 76) || (x >= 91 && x <= 96)), fb.length > 0], [true, true])
    }
    // Електрогітари v4 (набір EG-IPT): у файлах — пресети кожної струни й ЗАПИСАНОГО приглушення кожної струни.
    check("електрогітари v4: у файлах є пресети струн 41–46 і приглушення 60, 61–66", [["jazz-v4", 26], ["clean-v4", 27], ["muted-v2", 28]].map(([f, pr]) => [0, 41, 42, 43, 44, 45, 46, 60, 61, 62, 63, 64, 65, 66].filter((bk) => !presets(`/soundfonts/nota-guitar-${f}.sf3`).has(`${bk}:${pr}`))), [[], [], []])
    check("електрогітари FreePats (v3) лишились варіантами: у переліку, записами, банк 57", [57026, 57027, 57028].map((pr) => [INSTRUMENTS.some((i) => i.program === pr), isLiveInstrument(pr), baseProgram(pr), NOTA_OVERLAYS.find((o) => o.program === pr)?.bank]), [[true, true, 26, 57], [true, true, 27, 57], [true, true, 28, 57]])
    {
      const old = oneStaff({ program: 57027 }, "G", ["E3", "G3", "B3", "E4"])
      ;(old.measures[0].s[0].v[0][3] as NoteEvent).art = ["palmMute"]
      const ob = [...new Set(tracksOf(toMidi(old, { humanize: false }).bytes).map((t) => t.bank))].sort((x, y) => x - y)
      check("чиста FreePats-варіантом: струни — банки 98–103, приглушення — 117", [ob.every((x) => (x >= 98 && x <= 103) || x === 117), ob.includes(117)], [true, true])
    }
    check("ліцензія CC BY 4.0 набору EG-IPT лежить поруч із файлами електрогітар", [readFileSync("public/soundfonts/nota-guitar-egipt.LICENSE.txt", "utf8").includes("Creative Commons Attribution 4.0"), readFileSync("public/soundfonts/nota-guitar-egipt.LICENSE.txt", "utf8").includes("10.5281/zenodo.15205644")], [true, true])
    check("арктоп і попередня металева — у переліку, записами, у наборі гітар", [2025, 70025].map((pr) => [INSTRUMENTS.some((i) => i.program === pr), isLiveInstrument(pr), soundPackOf(pr), baseProgram(pr)]), [[true, true, "guitars", 25], [true, true, "guitars", 25]])
    check("баси: попередні записи лишились вибором (пальцями v1 і v3, медіатором v1)", [70033, 104033, 70034].map((pr) => [INSTRUMENTS.some((i) => i.program === pr), isLiveInstrument(pr), baseProgram(pr)]), [[true, true, 33], [true, true, 33], [true, true, 34]])
    // Бас пальцями v6 (15.12): звичайний звук — «Thunderbird», AB-95 v5 — варіантом 5033 зі своїм стакато (банк 25).
    check(
      "бас пальцями v6: 33 і 5033 — з файлу v6, 5033 у переліку, записом; у файлі банки 0, 5 і 25",
      [[33, 5033].map((pr) => NOTA_OVERLAYS.find((o) => o.program === pr)?.url), INSTRUMENTS.some((i) => i.program === 5033), isLiveInstrument(5033), [0, 5, 25].filter((bk) => !presets("/soundfonts/nota-bass-finger-v6.sf3").has(`${bk}:33`))],
      [["/soundfonts/nota-bass-finger-v6.sf3", "/soundfonts/nota-bass-finger-v6.sf3"], true, true, []],
    )
    const bassOf = (program: number) => {
      const b = oneStaff({ program }, "F", ["E2", "A2", "D3", "G3"])
      ;(b.measures[0].s[0].v[0][1] as NoteEvent).art = ["staccato"]
      return tracksOf(toMidi(b, { humanize: false }).bytes)
    }
    check("бас пальцями: v6 — стакато тим самим звуком; v5 (5033) — записом (банк 25)", [bassOf(33).some((t) => t.bank >= 20), bassOf(5033).find((t) => t.bank === 25)?.keys.length], [false, 1])
  }
  // ── Електрогітари по струнах; друга й третя гітара табулатури — на наступних портах (04.10) ──
  {
    const files: Record<number, string> = { 26: "jazz", 27: "clean", 29: "overdrive", 30: "distortion" }
    check(
      "електрогітари: у файлах є пресети струн (банки 41–46) і приглушення долонею (60)",
      Object.entries(files).flatMap(([pr, name]) => [0, 41, 42, 43, 44, 45, 46, 60].filter((bk) => !presets(`/soundfonts/nota-guitar-${name}-v3.sf3`).has(`${bk}:${pr}`)).map((bk) => `${name} ${bk}`)),
      [],
    )
    check("«приглушена» електрогітара (GM 28) — записом, свій файл; синтезована лишилась вибором (1028)", [presets("/soundfonts/nota-guitar-muted-v1.sf3").has("0:28"), isLiveInstrument(28), INSTRUMENTS.some((i) => i.program === 1028), presets("/soundfonts/nota-legacy-guitar-v1.sf3").has("1:28")], [true, true, true, true])
    // Приглушення долонею: нота звучить до наступного приглушеного удару (гасить її долоня — згасання пресета), а
    // остання — ще чверть секунди після записаного кінця (120 чвертей за хвилину: 250 мс = 240 тіків).
    const pmDoc = oneStaff({ program: 30 }, "G", ["E3", "E3", "G3"])
    for (const e of pmDoc.measures[0].s[0].v[0].slice(0, 3)) (e as NoteEvent).art = ["palmMute"]
    pmDoc.measures[0].tempo = { bpm: 120, beat: "4" }
    const pmLine = soundLines(pmDoc)[0]
    // Приглушення перевантажених гітар v4 — по струнах: ноти на каналах своїх струн (не на каналі приглушених).
    const pmNotes = parseMidi(toMidi(pmDoc, { humanize: false }).bytes).notes.filter((n) => pmLine.stringChannels!.includes(n.channel)).sort((a, b) => a.start - b.start)
    check("P.M.: нота тягнеться до наступного приглушеного удару, остання — на 250 мс довше за записане", [pmNotes.map((n) => n.start), pmNotes[0].end === pmNotes[1].start, pmNotes[1].end === pmNotes[2].start, pmNotes[2].end - pmNotes[2].start > 480 * 0.9 + 200], [[0, 480, 960], true, true, true])
    const eg = oneStaff({ program: 30 }, "G", ["E3", "G3", "B3", "E4"])
    ;(eg.measures[0].s[0].v[0][3] as NoteEvent).art = ["palmMute"]
    const banks = [...new Set(tracksOf(toMidi(eg, { humanize: false }).bytes).map((t) => t.bank))].sort((x, y) => x - y)
    check("дисторшн v4 грає по струнах: банки 41–46, приглушена долонею нота — на каналі своєї струни банком 61–66", [banks.every((x) => (x >= 41 && x <= 46) || (x >= 61 && x <= 66)), banks.some((x) => x >= 61 && x <= 66)], [true, true])
    // Перевантажені гітари v4 (EG-IPT через знімки підсилювачів): у файлах — струни, записане приглушення й флажолети.
    check("овердрайв і дисторшн v4: у файлах є пресети струн 41–46, приглушення 60–66 і флажолетів 80–86", [["overdrive-v4", 29], ["distortion-v4", 30], ["clean-v4", 27], ["jazz-v4", 26]].map(([f, pr]) => [0, 41, 42, 43, 44, 45, 46, 60, 61, 62, 63, 64, 65, 66, 80, 81, 82, 83, 84, 85, 86].filter((bk) => !presets(`/soundfonts/nota-guitar-${f}.sf3`).has(`${bk}:${pr}`))), [[], [], [], []])
    // Овердрайв і дисторшн v6 (26.12): звичайний звук — ноти через справжні педалі (EGFxSet); пресет загального банку
    // v5 і записи v4 — варіантами в тих самих файлах.
    check(
      "овердрайв і дисторшн v6: звичайний звук і струни (0, 41–46), v4 (5, струни 47–52), загальний банк v5 (7, струни 53–58), приглушення (60–66) і флажолети (80–86)",
      [["overdrive-v6", 29], ["distortion-v6", 30]].map(([f, pr]) => [0, 5, 7, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 60, 61, 62, 63, 64, 65, 66, 80, 81, 82, 83, 84, 85, 86].filter((bk) => !presets(`/soundfonts/nota-guitar-${f}.sf3`).has(`${bk}:${pr}`))),
      [[], []],
    )
    check(
      "овердрайв і дисторшн: 29 і 30 — v6; попередні v4 (5029, 5030) і загальний банк v5 (7029, 7030) — у переліку, з того самого файлу, по струнах банками 47–52 і 53–58",
      [29, 30, 5029, 5030, 7029, 7030].map((pr) => [NOTA_OVERLAYS.find((o) => o.program === pr)?.url.replace(/^.*nota-guitar-/, ""), INSTRUMENTS.some((i) => i.program === pr), isLiveInstrument(pr), GUITAR_STRINGS[pr]?.strings]),
      [["overdrive-v6.sf3", true, true, 40], ["distortion-v6.sf3", true, true, 40], ["overdrive-v6.sf3", true, true, 46], ["distortion-v6.sf3", true, true, 46], ["overdrive-v6.sf3", true, false, 52], ["distortion-v6.sf3", true, false, 52]],
    )
    const eg5 = oneStaff({ program: 7029 }, "G", ["E3", "G3", "B3", "E4"])
    check("попередній овердрайв загального банку (7029) грає по струнах банками 53–58", [...new Set(tracksOf(toMidi(eg5, { humanize: false }).bytes).map((t) => t.bank))].every((x) => x >= 53 && x <= 58), true)
    // Роялі, піаніно й арфа v3 (26.12): записи цілком; попередні v2 — варіантами в тих самих файлах.
    {
      const keys: [number, string, string][] = [[0, "piano-v3", "0:0"], [1, "piano-v3", "0:1"], [7000, "piano-v3", "7:0"], [7001, "piano-v3", "7:1"], [2000, "piano-upright-v3", "2:0"], [5000, "piano-upright-v3", "5:0"], [3000, "piano-kawai-v3", "3:0"], [6000, "piano-kawai-v3", "6:0"], [46, "harp-v3", "0:46"], [7046, "harp-v3", "7:46"]]
      check(
        "роялі, піаніно й арфа v3: 0, 1, 2000, 3000, 46 грають новими файлами; попередні v2 (7000, 7001, 5000, 6000, 7046) — з тих самих файлів, у переліку, записами",
        keys.map(([pr, f, preset]) => {
          const url = NOTA_OVERLAYS.find((o) => o.program === pr)?.url ?? ""
          return [pr, url === `/soundfonts/nota-${f}.sf3`, !!url && presets(url).has(preset), INSTRUMENTS.some((i) => i.program === pr), isLiveInstrument(pr), `${bankOfProgram(pr)}:${baseProgram(pr)}` === preset]
        }),
        keys.map(([pr]) => [pr, true, true, true, true, true]),
      )
      check("нові роялі, піаніно й арфа — з позначкою версії v3, попередні — без неї; набір — свого інструмента", [[0, 1, 2000, 3000, 46].map(soundVersion), [7000, 7001, 5000, 6000, 7046].map(soundVersion), [7000, 5000, 6000, 7046].map(soundPackOf)], [["v3", "v3", "v3", "v3", "v3"], [null, null, null, null, null], ["bells", "bells", "bells", "strings"]])
      const { instrumentMenu } = await import("../lib/nota/instrument-menu")
      const family = (pr: number) => instrumentMenu().flatMap((c) => c.families).find((f) => f.variants.some((v) => v.program === pr))?.program
      check("у списку попередній запис стоїть під своїм інструментом: Kawai — під Kawai, піаніно — під піаніно, жіночий хор — під жіночим", [7000, 7001, 6000, 5000, 7046, 5052, 6052, 1000].map(family), [0, 1, 3000, 2000, 46, 2052, 3052, 0])
      // Вібрафон, дзвіночки, дзвони v2 і контрабас щипком v4 (27.12): записи цілком; попередні — у тих самих файлах.
      const more: [number, string, string][] = [[11, "vibraphone-v2", "0:11"], [2011, "vibraphone-v2", "2:11"], [3011, "vibraphone-v2", "3:11"], [7011, "vibraphone-v2", "7:11"], [8011, "vibraphone-v2", "8:11"], [9, "glockenspiel-v2", "0:9"], [7009, "glockenspiel-v2", "7:9"], [14, "bells-v2", "0:14"], [7014, "bells-v2", "7:14"], [32, "contrabass-pizz-v4", "0:32"], [7032, "contrabass-pizz-v4", "7:32"]]
      check(
        "вібрафон, дзвіночки, дзвони v2 і контрабас щипком v4: нові й попередні (7011, 8011, 7009, 7014, 7032) — з нових файлів, у переліку, записами",
        more.map(([pr, f, preset]) => {
          const url = NOTA_OVERLAYS.find((o) => o.program === pr)?.url ?? ""
          return [pr, url === `/soundfonts/nota-${f}.sf3`, !!url && presets(url).has(preset), INSTRUMENTS.some((i) => i.program === pr), isLiveInstrument(pr), `${bankOfProgram(pr)}:${baseProgram(pr)}` === preset]
        }),
        more.map(([pr]) => [pr, true, true, true, true, true]),
      )
      check("попередні вібрафон, дзвіночки, дзвони й контрабас щипком стоять у списку під своїми інструментами", [7011, 8011, 7009, 7014, 7032].map(family), [11, 11, 9, 14, 32])
      check("контрабас щипком і піцикато контрабаса — на октаву нижче запису, у басовому ключі (і попередній запис)", [32, 7032].map((pr) => [defaultSounds(pr), clefForProgram(pr)]), [[-1, "F"], [-1, "F"]])
      check(
        "піцикато: скрипка, альт і віолончель — банком 22 своїх файлів v8, контрабас — «контрабасом щипком» (32), струнний оркестр — «Піцикато» (45)",
        [[40, 41, 42, 43, 48].map((pr) => techniqueProgram(pr, "pizz")), ["violin", "viola", "cello"].map((f, i) => presets(`/soundfonts/nota-${f}-v8.sf3`).has(`22:${40 + i}`))],
        [[22040, 22041, 22042, 32, 45], [true, true, true]],
      )
      check("вібрафон, дзвіночки, дзвони — з позначкою v2, контрабас щипком — v4; попередні — без неї", [[11, 2011, 3011, 9, 14, 32].map(soundVersion), [7011, 8011, 7009, 7014, 7032].map(soundVersion)], [["v2", "v2", "v2", "v2", "v2", "v4"], [null, null, null, null, null]])
    }
    // Чиста й джазова v5, «приглушена» v3 (26.12): приглушення долонею — записи цілком, без петлі.
    check(
      "чиста й джазова v5, «приглушена» v3: 26, 27, 28 грають новими файлами; у них струни 41–46, легато 50–56 і приглушення 60–66",
      [["jazz-v5", 26], ["clean-v5", 27], ["muted-v3", 28]].map(([f, pr]) => [NOTA_OVERLAYS.find((o) => o.program === pr)?.url.replace(/^.*nota-guitar-/, "") === `${f}.sf3`, [0, 41, 42, 43, 44, 45, 46, 50, 51, 52, 53, 54, 55, 56, 60, 61, 62, 63, 64, 65, 66].filter((bk) => !presets(`/soundfonts/nota-guitar-${f}.sf3`).has(`${bk}:${pr}`))]),
      [[true, []], [true, []], [true, []]],
    )
    const eg4 = oneStaff({ program: 5030 }, "G", ["E3", "G3", "B3", "E4"])
    check("попередній дисторшн v4 (5030) грає по струнах банками 47–52", [...new Set(tracksOf(toMidi(eg4, { humanize: false }).bytes).map((t) => t.bank))].every((x) => x >= 47 && x <= 52), true)
    check("овердрайв і дисторшн FreePats (v3) лишились варіантами: у переліку, записами, банк 57", [57029, 57030].map((pr) => [INSTRUMENTS.some((i) => i.program === pr), isLiveInstrument(pr), baseProgram(pr), NOTA_OVERLAYS.find((o) => o.program === pr)?.bank, GUITAR_STRINGS[pr]?.strings, GUITAR_STRINGS[pr]?.muted]), [[true, true, 29, 57, 97, 117], [true, true, 30, 57, 97, 117]])
    {
      // Флажолет — записом флажолета своєї струни: мі другої октави — октавний флажолет першої струни (12-й лад).
      // Гітара звучить октавою нижче записаного: пишемо мі третьої.
      const hDoc = oneStaff({ program: 27 }, "G", ["E6", "E5"])
      ;(hDoc.measures[0].s[0].v[0][0] as NoteEvent).art = ["harmonic"]
      const hl = soundLines(hDoc)[0]
      const hb = tracksOf(toMidi(hDoc, { humanize: false }).bytes)
      const s1 = hb.find((t) => t.channel === (hl.stringChannels![0] & 15) && t.keys.length)
      check("флажолет: нота грає на каналі своєї струни пресетом флажолетів (банк 81), наступна звичайна — знову струною (41)", [s1?.keys, s1?.banks], [[76, 64], [41, 81, 41]])
      check("флажолети по струнах: електрогітари v4 — банки 81–86, металева v4 і дванадцятиструнна — 19–24; нейлонова й Martin — звичайною нотою", [27, 26, 29, 30, 25, 106025, 24, 57025].map((p) => GUITAR_STRINGS[p]?.harmonicStrings), [80, 80, 80, 80, 18, 18, undefined, undefined])
      check("у файлі металевої гітари v4 є пресети флажолетів 18, 19–24", [18, 19, 20, 21, 22, 23, 24].filter((bk) => !presets("/soundfonts/nota-guitar-steel-v4.sf3").has(`${bk}:25`)), [])
    }
    // Рок-таб: дві гітари, бас, ударні. Першій гітарі — вільні канали першого порту, другій — канали наступного.
    const bar = (notes: string[]): NotaEvent[] => notes.map((n) => ({ d: "4", n: [n] }))
    const band: NotaDoc = {
      nota: 1,
      meta: { title: "т" },
      parts: [
        { id: "P1", name: "", program: 30, staves: [{ clef: "G" }] },
        { id: "P2", name: "", program: 27, staves: [{ clef: "G" }] },
        { id: "P3", name: "", program: 33, staves: [{ clef: "F" }] },
        { id: "P4", name: "", program: 25, staves: [{ clef: "G" }] },
      ],
      measures: [{ key: 0, time: "4/4", s: [{ v: [bar(["E3", "G3", "B3", "E4"])] }, { v: [bar(["E4", "B3", "G3", "E3"])] }, { v: [bar(["E2", "E2", "A2", "A2"])] }, { v: [bar(["A3", "C4", "E4", "A4"])] }] }],
    } as NotaDoc
    const bl = soundLines(band)
    check("дві гітари: перша — струни на першому порту, друга й третя — на наступних (без десятих каналів)", [bl[0].stringChannels, bl[0].mutedChannel, bl[1].stringChannels, bl[1].mutedChannel, bl[3].stringChannels, bl[3].mutedChannel], [[0, 4, 5, 6, 7, 8], 10, [1, 16, 17, 18, 19, 20], 21, [3, 22, 23, 24, 26, 27], 28])
    check("бас поруч із гітарами: двійник і прийоми — після каналів струн", [bl[2].stringChannels, bl[2].techChannels], [undefined, { vib: 29, vibleg: 30 }])
    const bt = tracksOf(toMidi(band, { humanize: false }).bytes)
    const guitar2 = bt.filter((t) => t.program === 27)
    check("друга гітара звучить по струнах (октавою нижче запису): кожна нота — пресетом своєї струни, доріжки струн 2–6 — на порту 1", [guitar2.flatMap((t) => t.keys).sort((x, y) => x - y), guitar2.every((t) => t.bank >= 41 && t.bank <= 46), guitar2.filter((t) => t.bank !== 41).every((t) => t.port === 1), guitar2.filter((t) => t.bank === 41).every((t) => t.port === 0)], [[40, 43, 47, 52], true, true, true])
    check("третя гітара — теж по струнах (порт 1; у металевої v4 струни — банки 5–10)", bt.filter((t) => t.program === 25 && t.keys.length).every((t) => t.bank >= 5 && t.bank <= 10), true)
    check("мікшер: канали струн другої гітари — пресети струн її інструмента", guitarChannelPrograms(bl[1], 27).map((g) => [g.channel, g.program]), [[1, 41027], [16, 42027], [17, 43027], [18, 44027], [19, 45027], [20, 46027], [21, 60027]])
    // Файл MIDI для інших програм: портів немає — друга гітара одним каналом, як раніше.
    const flatLines = soundLines(band, {}, true, false)
    const flatTracks = tracksOf(toMidi(band, { humanize: false, techniques: false }).bytes)
    check("файл MIDI (без портів): по струнах лише перша гітара, решта — одним каналом; портів у файлі немає", [flatLines.map((l) => !!l.stringChannels), flatTracks.every((t) => t.port === 0)], [[true, false, false, false], true])
  }
  // ── Смичкові v5 (04.10): попередні v4 лишились вибором; прийоми — у нових файлах ──
  {
    const prev = [104040, 104041, 104042, 104048, 104049]
    check("смичкові: попередні записи v4 — у переліку, записами, у наборі струнних", prev.map((pr) => [INSTRUMENTS.some((i) => i.program === pr), isLiveInstrument(pr), soundPackOf(pr), baseProgram(pr), bankOfProgram(pr)]), prev.map((pr) => [true, true, "strings", pr % 1000, 104]))
    // Смичкові v7 (15.12, перевірка за живим еталоном, tools/sound/audit/README.md): у файлі звичайний звук (0, смичкові
    // GeneralUser GS із живим вібрато) і його двійник (10), попередній v5 (5) і його двійник (15), записи Айови (6 і 16; в
    // альта Айови немає — її не брали й раніше), прийоми v5 (20–22). Оркестр (48, 49) — v5.
    // Смичкові v8 і контрабас v10 (26.12): звичайний звук банку (0) і двійник (10) — довгі записи окремих нот TinySOL
    // (кожна клавіша, три сили, вібрато самого музиканта); звук v7 (загальний банк) — варіантом (банк 7); решта — як у v7.
    const files: Record<number, string> = { 40: "violin-v8", 41: "viola-v8", 42: "cello-v8", 48: "strings-v5", 49: "strings-v5" }
    check(
      "смичкові: у файлах є легато-двійник (банк 10), спікато (20), тремоло (21); у скрипки, альта й віолончелі — піцикато (22), попередній запис v5 з двійником (5, 15) і звук v7 (7); у скрипки й віолончелі — записи Айови з двійником (6, 16)",
      Object.entries(files).flatMap(([pr, name]) => [0, 10, 20, 21, ...(Number(pr) < 48 ? [22, 5, 15, 7] : []), ...([40, 42].includes(Number(pr)) ? [6, 16] : [])].filter((bk) => !presets(`/soundfonts/nota-${name}.sf3`).has(`${bk}:${pr}`)).map((bk) => `${name} ${bk}:${pr}`)),
      [],
    )
    check(
      "смичкові v8, контрабас v10: звичайний звук, попередні (5000, 6000) і звук v7 (7000 + програма) — з одного файлу; v7 — у переліку",
      ([["violin-v8", 40, [0, 5, 6, 7]], ["viola-v8", 41, [0, 5, 7]], ["cello-v8", 42, [0, 5, 6, 7]], ["contrabass-v10", 43, [0, 5, 6, 7]]] as [string, number, number[]][]).flatMap(([name, pr, banks]) =>
        banks.filter((bk) => NOTA_OVERLAYS.find((o) => o.program === bk * 1000 + pr)?.url !== `/soundfonts/nota-${name}.sf3` || !INSTRUMENTS.some((i) => i.program === bk * 1000 + pr)).map((bk) => `${name} ${bk * 1000 + pr}`),
      ),
      [],
    )
    check(
      "попередні смичкові v5 (5040–5043) і записи Айови (6040, 6042, 6043) — у переліку й меню, записами, з тих самих файлів, що й звичайний звук; двійник — банк + 10",
      [5040, 5041, 5042, 5043, 6040, 6042, 6043].map((pr) => [INSTRUMENTS.some((i) => i.program === pr), isLiveInstrument(pr), NOTA_OVERLAYS.find((o) => o.program === pr)?.url === NOTA_OVERLAYS.find((o) => o.program === pr % 1000)?.url, LEGATO_TWIN[pr]]),
      [5040, 5041, 5042, 5043, 6040, 6042, 6043].map((pr) => [true, true, true, pr + 10000]),
    )
    check(
      "контрабас v10: звичайний звук (0) з двійником (10), попередній v7 (5, 15), Айова (6, 16), звук v9 (7), спікато й тремоло (20, 21)",
      ["0:43", "10:43", "5:43", "15:43", "6:43", "16:43", "7:43", "20:43", "21:43"].filter((x) => !presets("/soundfonts/nota-contrabass-v10.sf3").has(x)),
      [],
    )
    check("попередні v4 грають зі своїх файлів (банк 104)", prev.map((pr) => presets(`/soundfonts/nota-${files[pr % 1000].replace(/-v\d+$/, "")}-v4.sf3`).has(`0:${pr % 1000}`)), prev.map(() => true))
    check(
      "флейта v7: звичайний звук — запис v5 (банк 0 і, як був, 5073), Айова — 6073 з того самого файлу; v4 прибрано, v3 і v1 лишились вибором",
      [[73, 5073, 6073].map((pr) => NOTA_OVERLAYS.find((o) => o.program === pr)?.url), ["0:73", "5:73", "6:73", "20:73"].filter((x) => !presets("/soundfonts/nota-flute-v7.sf3").has(x)), NOTA_OVERLAYS.some((o) => o.url.includes("flute-v4")), [5073, 6073, 70073, 104073].map((pr) => INSTRUMENTS.some((i) => i.program === pr) && isLiveInstrument(pr))],
      [["/soundfonts/nota-flute-v7.sf3", "/soundfonts/nota-flute-v7.sf3", "/soundfonts/nota-flute-v7.sf3"], [], false, [true, true, true, true]],
    )
    // Оркестр Айови (15.12): кожен файл — новий звук (0), попередній (5); гобой і кларнет — і рівний звук (1).
    // Альт, фагот і валторну Айови «вухо» (PANNs, у залі) чує гірше за попередні — лишились попередні (tools/sound/iowa/README.md).
    const iowa: [string, number][] = [["violin-v8", 40], ["cello-v8", 42], ["contrabass-v10", 43], ["trumpet-v4", 56], ["trombone-v4", 57], ["oboe-v5", 68], ["clarinet-v6", 71], ["flute-v7", 73]]
    check(
      "оркестр Айови: програма й попередній запис (5000 + програма) — з нового файлу, у файлі обидва пресети; гобой, кларнет і фагот — ще й рівний звук (банк 1)",
      iowa.flatMap(([name, pr]) => {
        const url = `/soundfonts/nota-${name}.sf3`
        const want = [pr, 5000 + pr, ...([68, 70, 71].includes(pr) ? [1000 + pr] : [])]
        return want.filter((x) => NOTA_OVERLAYS.find((o) => o.program === x)?.url !== url || !presets(url).has(`${Math.floor(x / 1000)}:${pr}`)).map((x) => `${name} ${x}`)
      }),
      [],
    )
    check("оркестр Айови: ліцензія записів лежить поруч і згадує кожен файл", iowa.filter(([name]) => !readFileSync("public/soundfonts/nota-iowa.LICENSE.txt", "utf8").includes(`nota-${name}.sf3`)), [])
    check(
      "бас-кларнет (26.12) — окремий інструмент 2071 із записів Айови: свій файл, пресет 2:71, у переліку, записом; ліцензія його згадує",
      [NOTA_OVERLAYS.find((o) => o.program === 2071)?.url, presets("/soundfonts/nota-bass-clarinet-v1.sf3").has("2:71"), INSTRUMENTS.some((i) => i.program === 2071), isLiveInstrument(2071), readFileSync("public/soundfonts/nota-iowa.LICENSE.txt", "utf8").includes("nota-bass-clarinet-v1.sf3")],
      ["/soundfonts/nota-bass-clarinet-v1.sf3", true, true, true, true],
    )
    // ── Ударні (26.12): набори v2, литаври v4, дерев'яна коробочка — записами (tools/sound/drums/README.md) ──
    {
      const kitFile = (k: number) => NOTA_OVERLAYS.find((o) => o.program === kitOverlayProgram(k))?.url ?? ""
      check("записані набори ударних — версії 2, попередні (загальний банк) — як були", [RECORDED_KITS.map(kitFile).filter((u) => !/^\/soundfonts\/nota-drums-[a-z]+-v2\.sf3$/.test(u)), kitFile(LEGACY_KIT), kitFile(LEGACY_ORCHESTRA_KIT)], [[], "/soundfonts/nota-drums-legacy-v1.sf3", "/soundfonts/nota-drums-legacy-orch-v1.sf3"])
      // У кожному файлі набору — один пресет ударних зі своєю програмою, і в описі названо клавіші загального банку.
      const kitInfo = (k: number) => {
        const b = readFileSync(`public${kitFile(k)}`)
        const bank = SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
        const drums = bank.presets.filter((x: { isGMGSDrum?: boolean }) => x.isGMGSDrum)
        return [drums.length, drums[0]?.program, /27, 28, 29, 30, 32, 33, 34, 65, 66, 78, 79, 85, 86, 87: GeneralUser GS/.test(String(bank.soundBankInfo?.copyright ?? ""))]
      }
      check("файл набору v2: один пресет ударних зі своєю програмою; опис називає клавіші, що лишились із загального банку", RECORDED_KITS.map(kitInfo), RECORDED_KITS.map((k) => [1, k, true]))
      check(
        "литаври v4: удари (0:47) і дріб (21:47) — в одному файлі; попередній запис v1 (70047) лишився вибором",
        [NOTA_OVERLAYS.find((o) => o.program === 47)?.url, ["0:47", "21:47"].filter((x) => !presets("/soundfonts/nota-timpani-v4.sf3").has(x)), INSTRUMENTS.some((i) => i.program === 70047), soundVersion(47)],
        ["/soundfonts/nota-timpani-v4.sf3", [], true, "v4"],
      )
      check(
        "дерев'яна коробочка — записом (115, свій файл, ♪ v1); загальний банк — вибором (1115, без ♪, у «Попередніх звуках»)",
        [NOTA_OVERLAYS.find((o) => o.program === 115)?.url, presets("/soundfonts/nota-woodblock-v1.sf3").has("0:115"), isLiveInstrument(115), soundVersion(115), NOTA_OVERLAYS.find((o) => o.program === 1115)?.url, presets("/soundfonts/nota-legacy-perc-v1.sf3").has("1:115"), isLiveInstrument(1115), soundPackOf(1115), [115, 1115].map((pr) => INSTRUMENTS.some((i) => i.program === pr))],
        ["/soundfonts/nota-woodblock-v1.sf3", true, true, "v1", "/soundfonts/nota-legacy-perc-v1.sf3", true, false, "legacy", [true, true]],
      )
      const lic = readFileSync("public/soundfonts/nota-drums.LICENSE.txt", "utf8")
      check(
        "ударні: ліцензії записів (AVL — CC BY-SA 3.0, MuldjordKit — CC BY 4.0, VCSL — CC0) лежать поруч і згадують кожен файл",
        [[...RECORDED_KITS.map(kitFile), "/soundfonts/nota-timpani-v4.sf3", "/soundfonts/nota-woodblock-v1.sf3"].filter((u) => !lic.includes(u.split("/").pop()!)), ["Attribution-ShareAlike 3.0", "Attribution 4.0", "Creative Commons Zero 1.0", "GeneralUser GS"].filter((x) => !lic.includes(x))],
        [[], []],
      )
      // Метроном і відлік клацають коробочкою 10-го каналу: без ударного рядка програвач довантажує набір 0 (use-nota-player.ts).
      const click = parseMidi(toMidi(oneStaff({ program: 0 }, "G", ["C5", "D5", "E5", "F5"]), { humanize: false, countIn: true }).bytes).notes.filter((n) => n.channel === 9)
      check("відлік такту — клавіші коробочки (76 — сильна доля, 77 — решта) на 10-му каналі", click.map((n) => [n.key, n.velocity]), [[76, 110], [77, 84], [77, 84], [77, 84]])
    }
    // Сольний голос (15.12): записи співаків VocalSet — жіночий (85) і чоловічий (MALE_VOICE) з одного файлу; у ньому ж
    // їхні легато-двійники (банки 10 і 13) і попередній синтезатор загального банку (5085, без ♪).
    {
      const url = "/soundfonts/nota-voice-v1.sf3"
      check(
        "сольний голос: 85, чоловічий і попередній (5085) — з одного файлу; у файлі пресети 0, 3, 5, 10 і 13 програми 85",
        [[85, MALE_VOICE, 5085].map((pr) => NOTA_OVERLAYS.find((o) => o.program === pr)?.url), ["0:85", "3:85", "5:85", "10:85", "13:85"].filter((x) => !presets(url).has(x))],
        [[url, url, url], []],
      )
      check(
        "сольний голос: жіночий і чоловічий — у переліку, записами (♪); попередній синтезатор — у переліку, без ♪",
        [85, MALE_VOICE, 5085].map((pr) => [INSTRUMENTS.some((i) => i.program === pr), isLiveInstrument(pr)]),
        [[true, true], [true, true], [true, false]],
      )
      check(
        "сольний голос: легато-двійники 10085 і 13085; чоловічий — басовий ключ, проба з до малої, набір «Хор»",
        [LEGATO_TWIN[85], LEGATO_TWIN[MALE_VOICE], clefForProgram(MALE_VOICE), instrumentRegister(MALE_VOICE).root, soundPackOf(85), soundPackOf(MALE_VOICE)],
        [10085, 13085, "F", 48, "choir", "choir"],
      )
      const solo = (name: string, clef: NotaPart["staves"][number]["clef"], extra: Partial<NotaPart> = {}): NotaPart => ({ id: name || clef, name, program: 85, staves: [{ clef }], ...extra })
      const sung = (parts: NotaPart[]) => parts.flatMap((p) => p.staves.flatMap((st) => (st.voices?.length ? st.voices : [""]).map((r) => voiceSection(p, st, r) ?? p.program)))
      check(
        "«Голос (соло)»: скрипковий ключ — жіночий; басовий, G8, C4, підпис «Тенор» чи «Бас», роль T — чоловічий; «Сопрано» — жіночий",
        sung([solo("", "G"), solo("", "F"), solo("", "G8"), solo("", "C4"), solo("Тенор", "G"), solo("Бас", "G"), solo("", "G", { staves: [{ clef: "G", voices: ["T"] }] }), solo("Сопрано", "F")]),
        [85, MALE_VOICE, MALE_VOICE, MALE_VOICE, MALE_VOICE, MALE_VOICE, MALE_VOICE, 85],
      )
      check("вибраний чоловічий голос і попередній синтезатор — як вибрано, і в басовому ключі", sung([solo("", "G", { program: MALE_VOICE }), solo("", "F", { program: 5085 })]), [MALE_VOICE, 5085])
      const bass = oneStaff({ program: 85 }, "F", ["C3", "E3", "G3", "C4"])
      check("у програвачі партія «Голос (соло)» у басовому ключі співає чоловічим голосом (банк 3, програма 85)", [soundLines(bass)[0].program, bankOfProgram(MALE_VOICE), baseProgram(MALE_VOICE)], [MALE_VOICE, 3, 85])
      const lic = readFileSync("public/soundfonts/nota-vocalset.LICENSE.txt", "utf8")
      check("ліцензія CC BY 4.0 записів VocalSet лежить поруч і згадує файл", [lic.includes("Creative Commons Attribution 4.0"), lic.includes("nota-voice-v1.sf3")], [true, true])
    }
    // Хор v3 (15.12): жіночий і чоловічий — записи SSO, а низ альтів і верх тенорів — партії живого хору Choral Singing
    // Dataset (tools/sound/csd/README.md); попередній v2 (5052, 6052) — у тих самих файлах, зі своїми двійниками.
    {
      const f = "/soundfonts/nota-choir-female-v3.sf3"
      const m = "/soundfonts/nota-choir-male-v3.sf3"
      check(
        "хор v3: жіночий і попередній жіночий — з одного файлу (пресети 2, 5, 12, 15 програми 52), чоловічий і попередній — з іншого (3, 6, 13, 16)",
        [
          [FEMALE_CHOIR, PREVIOUS_FEMALE_CHOIR, MALE_CHOIR, PREVIOUS_MALE_CHOIR].map((pr) => NOTA_OVERLAYS.find((o) => o.program === pr)?.url),
          ["2:52", "5:52", "12:52", "15:52"].filter((x) => !presets(f).has(x)),
          ["3:52", "6:52", "13:52", "16:52"].filter((x) => !presets(m).has(x)),
        ],
        [[f, f, m, m], [], []],
      )
      check(
        "хор v3: попередні v2 — у переліку записами (♪), з двійниками, у наборі «Хор»; чоловічий — басовий ключ і регістр чоловічого хору",
        [
          [PREVIOUS_FEMALE_CHOIR, PREVIOUS_MALE_CHOIR].map((pr) => [INSTRUMENTS.some((i) => i.program === pr), isLiveInstrument(pr), LEGATO_TWIN[pr], soundPackOf(pr)]),
          clefForProgram(PREVIOUS_MALE_CHOIR),
          instrumentRegister(PREVIOUS_MALE_CHOIR).root,
          instrumentRegister(PREVIOUS_FEMALE_CHOIR).root,
        ],
        [[[true, true, 15052, "choir"], [true, true, 16052, "choir"]], "F", 48, 64],
      )
      const lic = readFileSync("public/soundfonts/nota-csd.LICENSE.txt", "utf8")
      check(
        "ліцензія CC BY 4.0 записів Choral Singing Dataset (версія 1286570) лежить поруч і згадує обидва файли",
        ["Creative Commons Attribution 4.0", "zenodo.1286570", "nota-choir-female-v3.sf3", "nota-choir-male-v3.sf3"].map((x) => lic.includes(x)),
        [true, true, true, true],
      )
    }
    // Туба v4 (04.10): TinySOL — кожна нота записана; попередня (VSCO v3) — варіантом на банку 104.
    // Туба v5 (15.12, перевірка за живим еталоном): звичайний звук — знову записи v3, v4 — варіантом 5058.
    check("туба — v5; v4, v3 і v1 лишились вибором", [NOTA_OVERLAYS.find((o) => o.program === 58)?.url, NOTA_OVERLAYS.find((o) => o.program === 5058)?.url, NOTA_OVERLAYS.find((o) => o.program === 104058)?.url, NOTA_OVERLAYS.find((o) => o.program === 104058)?.bank, [70058, 104058, 5058].map((pr) => INSTRUMENTS.some((i) => i.program === pr) && isLiveInstrument(pr))], ["/soundfonts/nota-tuba-v5.sf3", "/soundfonts/nota-tuba-v5.sf3", "/soundfonts/nota-tuba-v3.sf3", 104, [true, true, true]])
    check("у файлі туби v5 — звичайний пресет (v3), v4 (банк 5) і її коротка нота (25); у туби v5 записаної короткої ноти немає", [["0:58", "5:58", "25:58", "20:58"].map((x) => presets("/soundfonts/nota-tuba-v5.sf3").has(x)), techniqueProgram(58, "short"), techniqueProgram(5058, "short")], [[true, true, true, false], undefined, 25058])
    check("група туб — v2 із записів туби v4; попередня група — варіантом 106058 (банк файла 2 + зсув 104)", [NOTA_OVERLAYS.find((o) => o.program === 2058)?.url, NOTA_OVERLAYS.find((o) => o.program === 106058)?.url, NOTA_OVERLAYS.find((o) => o.program === 106058)?.bank, INSTRUMENTS.some((i) => i.program === 106058), presets("/soundfonts/nota-tuba-sec-v2.sf3").has("2:58"), presets("/soundfonts/nota-tuba-sec-v1.sf3").has("2:58")], ["/soundfonts/nota-tuba-sec-v2.sf3", "/soundfonts/nota-tuba-sec-v1.sf3", 104, true, true, true])
    check("у файлі туби v4 — звичайний пресет і коротка нота (банк 20)", ["0:58", "20:58"].map((x) => presets("/soundfonts/nota-tuba-v4.sf3").has(x)), [true, true])
    check("ліцензія CC BY 4.0 набору TinySOL лежить поруч із тубою", [readFileSync("public/soundfonts/nota-tinysol.LICENSE.txt", "utf8").includes("Creative Commons Attribution 4.0"), readFileSync("public/soundfonts/nota-tinysol.LICENSE.txt", "utf8").includes("nota-tuba-v4.sf3")], [true, true])
  }
  // ── Гучність і місце в стерео партії з нот (NotaPart.volume / pan; 04.10) ──
  {
    // Перші значення CC 7 і CC 10 кожного каналу (канал у байті події; порти тут не потрібні — одна партія на канал).
    const firstCc = (bytes: Uint8Array, cc: number) => {
      const out = new Map<number, number>()
      for (let i = 0; i + 2 < bytes.length; i++) if ((bytes[i] & 0xf0) === 0xb0 && bytes[i + 1] === cc && bytes[i + 2] < 128 && bytes[i - 1] === 0 && !out.has(bytes[i] & 15)) out.set(bytes[i] & 15, bytes[i + 2])
      return out
    }
    const mix: NotaDoc = {
      nota: 1,
      meta: { title: "т" },
      parts: [
        { id: "P1", name: "", program: 73, staves: [{ clef: "G" }] },
        { id: "P2", name: "", program: 0, volume: 0.25, pan: -1, staves: [{ clef: "G" }] },
        { id: "P3", name: "", program: 71, volume: 1.6, pan: 0.5, staves: [{ clef: "G" }] },
      ],
      measures: [{ key: 0, time: "4/4", s: [0, 1, 2].map(() => ({ v: [[{ d: "1", n: ["C4"] }]] })) }],
    } as NotaDoc
    const mb = toMidi(mix, { humanize: false }).bytes
    const ml = soundLines(mix)
    check("гучність партії з нот: CC 7 = 100 × √частки (0,25 → 50; 1,6 → 126; не задано → 100)", ml.map((l) => firstCc(mb, 7).get(l.channel)), [100, 50, 126])
    check("місце в стерео з нот: CC 10 (−1 → 1, 0,5 → 96, не задано → 64)", ml.map((l) => firstCc(mb, 10).get(l.channel)), [64, 1, 96])
  }
  {
    // Буквений акорд ноти нижнього стану (сопрано мовчить, вступають баси) малюється над верхнім станом системи,
    // як у друці, і лишається при ноті, до якої прив'язаний.
    const two = {
      nota: 1,
      meta: { title: "т" },
      parts: [
        { id: "P1", name: "S", staves: [{ clef: "G" }] },
        { id: "P2", name: "B", staves: [{ clef: "F" }] },
      ],
      measures: [{ key: 0, time: "4/4", s: [{ v: [[{ d: "1", r: true }]] }, { v: [[{ d: "1", n: ["C3"], h: "Am" }]] }] }],
    } as unknown as NotaDoc
    const xml = toMei(two)
    const back = importMei(xml).measures[0].s[1].v[0][0] as NoteEvent
    check("акорд ноти нижнього стану малюється над верхнім станом і лишається при своїй ноті", [/<harm staff="1"[^>]*>Am</.test(xml), /<harm staff="2"/.test(xml), back.h], [true, false, "Am"])
  }
  {
    // Другий рядок слів (lb: «луна» альта під довгою нотою сопрано) малюється рядком нижче основного тексту, а не в
    // тому самому рядку; напис розділу — над долею, над якою він стоїть у друку (textAt).
    const echo = {
      nota: 1,
      meta: { title: "т" },
      parts: [{ id: "P1", name: "S", staves: [{ clef: "G" }] }],
      measures: [
        {
          key: 0,
          time: "4/4",
          text: "Приспів",
          textAt: 4,
          s: [
            {
              v: [
                [{ d: "2", n: ["C5~"], l: ["мья,"] }, { d: "4", n: ["C5"] }, { d: "4", n: ["F4"], l: ["се-"] }],
                [{ d: "8", r: true }, { d: "8", n: ["F4"], l: ["Се-"], lb: true }, { d: "8", n: ["F4"], l: ["мья,"], lb: true }, { d: "8", r: true }, { d: "2", r: true }],
              ],
            },
          ],
        },
      ],
    } as unknown as NotaDoc
    const xml = toMei(echo)
    check(
      "другий рядок слів (lb) — рядком нижче основного; напис розділу — над своєю долею (textAt)",
      [(xml.match(/<verse n="1"/g) ?? []).length, (xml.match(/<verse n="2"/g) ?? []).length, /<dir staff="1" tstamp="4"[^>]*><rend fontweight="bold" halign="right">Приспів</.test(xml)],
      [2, 2, true],
    )
  }
  {
    // Вилка стосується стану: її кінець буває на ноті першого голосу, а початок — на ноті другого в ту саму мить.
    // Малюнок читає позначки за часом, як і гра: (1) над однією вертикаллю («!» у першому голосі, «>» у другому,
    // відкритої вилки немає) — вилка над своєю нотою, а не до наступної вилки через кілька тактів; (2) кінець
    // попередньої й початок наступної в одну мить (початок — у першому голосі) — перша кінчається тут, друга
    // тягнеться до свого «!».
    const two = (a: object[], b: object[]) => ({ s: [{ v: [a, b] }] })
    const pins = {
      nota: 1,
      meta: { title: "Вилки" },
      parts: [{ id: "P1", name: "Хор", staves: [{ clef: "F" }] }],
      measures: [
        { key: 0, time: "4/4", ...two([{ d: "1", n: ["A3"], hp: "!" }], [{ d: "1", n: ["F3"], hp: ">" }]) },
        two([{ d: "1", n: ["A3"] }], [{ d: "1", n: ["F3"] }]),
        two([{ d: "2", n: ["A3"], hp: ">" }, { d: "2", n: ["A3"], hp: "<" }], [{ d: "2", n: ["F3"] }, { d: "2", n: ["F3"], hp: "!" }]),
        two([{ d: "1", n: ["A3"], hp: "!" }], [{ d: "1", n: ["F3"] }]),
      ],
    } as unknown as NotaDoc
    const spans = hairpinSpans(pins, undefined, true)
    const at = (m: number, v: number, i: number) => eventId({ m, s: 0, v, i })
    check(
      "вилки за часом: над однією вертикаллю — над своєю нотою; кінець і початок в одну мить — кожна своя",
      [spans.get(at(0, 1, 0)) === at(0, 1, 0), spans.get(at(2, 0, 0)) === at(2, 1, 1), spans.get(at(2, 0, 1)) === at(3, 0, 0), spans.size],
      [true, true, true, 3],
    )
    const mei = toMei(pins)
    check("вилки за часом: намальовано три, жодна не тягнеться до наступної", [(mei.match(/<hairpin /g) ?? []).length, /<hairpin [^>]*tstamp2="0m\+/.test(mei)], [3, true])
    // Де стоять динаміка, вилка й акцент: у вокального стану (під ним слова) — над станом; в інструментального —
    // під ним; у рояля (партія на двох станах) — між станами. Вокальний і стан без власних слів, якщо в нього є
    // ролі голосів (альти під сопрано: слова — між станами, записані у верхнього).
    const marked = (lyric: boolean, extra: object = {}) =>
      ({
        nota: 1,
        meta: { title: "т" },
        parts: [{ id: "P1", name: "Голос", staves: [{ clef: "G", ...extra }] }],
        measures: [{ key: 0, time: "4/4", s: [{ v: [[{ d: "4", n: ["C5"], ...(lyric ? { l: ["ля"] } : {}), dyn: "p", hp: "<", art: ["accent"] }, { d: "4", n: ["D5"], hp: "!" }, { d: "2", r: true }]] }] }],
      }) as unknown as NotaDoc
    const where = (xml: string) => [/<dynam [^>]*place="(\w+)"/.exec(xml)?.[1], /<hairpin [^>]*place="(\w+)"/.exec(xml)?.[1], /<artic artic="acc"( place="(\w+)")?/.exec(xml)?.[2] ?? "сам"]
    check("вокальний стан: динаміка, вилка й акцент — над станом", where(toMei(marked(true))), ["above", "above", "above"])
    check("… і стан без власних слів, але з ролями голосів", where(toMei(marked(false, { voices: ["A"] }))), ["above", "above", "above"])
    check("інструментальний стан: динаміка й вилка — під станом, акцент — де поставить рисувальник", where(toMei(marked(false))), ["below", "below", "сам"])
    const pianoDoc = {
      nota: 1,
      meta: { title: "т" },
      parts: [{ id: "P1", name: "Piano", program: 0, staves: [{ clef: "G" }, { clef: "F" }] }],
      measures: [{ key: 0, time: "4/4", s: [{ v: [[{ d: "1", n: ["C5"], dyn: "mf" }]] }, { v: [[{ d: "1", n: ["C3"], dyn: "p", hp: "<" }]] }] }],
    } as unknown as NotaDoc
    const pianoMei = toMei(pianoDoc)
    check("рояль: динаміка й вилка — між станами (під верхнім, над нижнім)", [/<dynam staff="1"[^>]*place="(\w+)"/.exec(pianoMei)?.[1], /<dynam staff="2"[^>]*place="(\w+)"/.exec(pianoMei)?.[1], /<hairpin staff="2"[^>]*place="(\w+)"/.exec(pianoMei)?.[1]], ["below", "above", "above"])
    // «>!» — вилка над однією подією: у нотах — над своєю нотою (попередню відкриту вилку закриває), наступна
    // вилка — своя; у MusicXML — початок перед нотою й кінець одразу за нею, і назад читається тим самим знаком.
    const one = {
      ...pins,
      measures: [
        { key: 0, time: "4/4", s: [{ v: [[{ d: "2", n: ["A3"], hp: "<" }, { d: "2", n: ["A3"], hp: ">!" }]] }] },
        { s: [{ v: [[{ d: "2", n: ["A3"] }, { d: "2", n: ["A3"], hp: "<" }]] }] },
        { s: [{ v: [[{ d: "1", n: ["A3"], hp: "!" }]] }] },
      ],
    } as unknown as NotaDoc
    const os = hairpinSpans(one, undefined, true)
    const id1 = (m: number, i: number) => eventId({ m, s: 0, v: 0, i })
    check("вилка над однією подією («>!»): над своєю нотою, сусідні вилки — свої", [os.get(id1(0, 0)) === id1(0, 1), os.get(id1(0, 1)) === id1(0, 1), os.get(id1(1, 1)) === id1(2, 0), os.size], [true, true, true, 3])
    const back = importMusicXml(toMusicXml(one))
    const hps = back.measures.flatMap((m) => m.s[0].v[0].map((e) => ("hp" in e ? e.hp : undefined))).filter(Boolean)
    check("… MusicXML туди й назад: «>!» лишається вилкою над однією нотою", hps, ["<", ">!", "<", "!"])
    const tog = (d: NotaDoc, hp: "<" | ">" | "!") => setHairpin(d, { path: { m: 0, s: 0, v: 0, i: 1 } }, hp).doc
    const e1 = (d: NotaDoc) => (d.measures[0].s[0].v[0][1] as NoteEvent).hp
    check("… у редакторі: «кінець» на ноті з початком робить вилку над однією нотою, удруге — знімає; зміна напрямку її лишає", [e1(tog(one, "!")), e1(tog(one, "<")), e1(tog(tog(one, "!"), "!")), e1(tog(one, ">"))], [">", "<!", ">!", undefined])
  }
  // Знаки, які сканер ставить на ноти (трель, мордент, тенуто), мають звучати: трель/мордент — кілька відрізків замість однієї ноти
  // (у акорді — на верхній ноті), тенуто — повна довжина (довше за звичайну ноту). Довжина MIDI-запису росте з числом подій.
  const mk = (art?: string[], n: string[] = ["C5"]) =>
    ({ nota: 1, meta: { title: "" }, parts: [{ id: "P1", name: "", staves: [{ clef: "G" }] }], measures: [{ key: 0, time: "4/4", s: [{ v: [[{ d: "1", n, ...(art ? { art } : {}) }]] }] }] }) as unknown as NotaDoc
  const size = (d: NotaDoc) => toMidi(d).bytes.length
  check("трель на ноті: більше подій, ніж без знака", size(mk(["trill"])) > size(mk()), true)
  check("мордент на ноті: більше подій, ніж без знака", size(mk(["mordent"])) > size(mk()), true)
  check("трель над акордом: звучить на верхній ноті (раніше мовчала)", size(mk(["trill"], ["C5", "E5"])) > size(mk(undefined, ["C5", "E5"])), true)
  // Знак альтерации над «tr» (trillAlter): верхняя вспомогательная нота берёт его — звук отличается от трели по тональности.
  const withAlter = mk(["trill"]) as unknown as { measures: { s: { v: { trillAlter?: number }[][] }[] }[] }
  withAlter.measures[0].s[0].v[0][0].trillAlter = 1
  const hex = (d: NotaDoc) => Array.from(toMidi(d).bytes).join(",")
  check("трель со знаком альтерации над tr: звучит иначе, чем по тональности", hex(withAlter as unknown as NotaDoc) !== hex(mk(["trill"])), true)
  // Строй транспонуючого інструмента (NotaPart.transpose, півтонів): кларнет в B пишеться «до», звучить «си-бемоль» (−2); сам запис не змінюється.
  const trDoc = (transpose?: number) => {
    const d = mk(undefined, ["C5"]) as unknown as { parts: { transpose?: number }[] }
    if (transpose !== undefined) d.parts[0].transpose = transpose
    return d as unknown as NotaDoc
  }
  const notesOf = (d: NotaDoc) => parseMidi(toMidi(d, { humanize: false }).bytes).notes.map((n) => n.key)
  check("строй −2 (кларнет в B): C5 (72) звучить як B♭4 (70)", [notesOf(trDoc()), notesOf(trDoc(-2))], [[72], [70]])
  check("строй −14 (тенор в B): на дев'яту нижче запису; поруч з октавами sounds — додається", notesOf(trDoc(-14)), [58])
  check("проба нот при введенні грає з тим самим строєм", [previewKeys(trDoc(), 0, [parsePitch("C5")!]).keys, previewKeys(trDoc(-2), 0, [parsePitch("C5")!]).keys], [[72], [70]])
  {
    const xml = toMusicXml(trDoc(-2))
    const back = importMusicXml(xml)
    check("MusicXML: <transpose><chromatic>−2 туди-назад, ноти ті самі", [xml.includes("<chromatic>-2</chromatic>"), back.parts[0].transpose, JSON.stringify(back.measures[0].s[0].v[0])], [true, -2, JSON.stringify(trDoc(-2).measures[0].s[0].v[0])])
    const xml14 = toMusicXml(trDoc(-14))
    const back14 = importMusicXml(xml14)
    check("MusicXML: строй −14 → <chromatic>−2 + октава −1 туди-назад (звучання −14)", [back14.parts[0].transpose, back14.parts[0].sounds, notesOf(back14)], [-2, -1, [58]])
  }
  // Редактор: «Строй інструмента» у властивостях партії — setPart({ transpose }); нуль прибирає поле, ударна партія строю не має.
  {
    const withTr = setPart(trDoc(), 0, { transpose: -2 })
    check("редактор: строй −2 пишеться в партію й звучить, 0 прибирає поле", [withTr.parts[0].transpose, notesOf(withTr), "transpose" in setPart(withTr, 0, { transpose: 0 }).parts[0]], [-2, [70], false])
    check("редактор: ударна партія без строю", "transpose" in setPartKit(withTr, 0, 0).parts[0], false)
  }
  check("кожен файл із переліку записів лежить у public/soundfonts", [...new Set(NOTA_OVERLAYS.map((o) => o.url))].filter((u) => !existsSync(`public${u}`) && !notHere(u)), [])
  // ── Зміна інструмента словом: флейтист бере пікколо («Piccolo» … «Flute») ─────────
  {
    // Третя флейта «Dancing Queen»: такт 1 — флейта, з другої ноти такту 2 — пікколо (слово над паузою перед нею), такт 4 —
    // знову флейта. Пікколо пишуть октавою нижче звучання.
    const fl = oneStaff({ program: 73 }, "G", ["E5", "F5", "G5", "A5", "C6", "D6", "E6", "F6", "G5", "A5", "B5", "C6", "E5", "F5", "G5", "A5"])
    fl.parts[0].name = "Fl. 3 (Picc.)"
    const bar2 = fl.measures[1].s[0].v[0]
    bar2[0] = { d: "4", r: true, txt: "Piccolo" }
    ;(bar2[2] as NoteEvent).art = ["staccato"]
    ;(fl.measures[3].s[0].v[0][0] as NoteEvent).txt = "To Fl."
    const ls = soundLines(fl)
    check("«Piccolo» над флейтою: рядок пікколо одразу за основним (програма, октава вгору)", ls.map((l) => [l.label, l.program, l.sounds ?? 0, l.double ?? null]), [
      ["Fl. 3 (Picc.)", 73, 0, null],
      ["Fl. 3 (Picc.) — Флейта-пікколо", 72, 1, 72],
    ])
    const pt = tracksOf(toMidi(fl, { humanize: false }).bytes)
    const keysOf = (pick: (t: (typeof pt)[number]) => boolean) => pt.filter(pick).flatMap((t) => t.keys).sort((a, b) => a - b)
    check("ноти до «Piccolo» і від «To Fl.» — флейтою, як записано", keysOf((t) => t.program === 73 && t.port === 0), [76, 76, 77, 77, 79, 79, 81, 81])
    check("ноти від «Piccolo» до «To Fl.» — пікколо, октавою вище записаного", keysOf((t) => t.program === 72), [91, 93, 95, 96, 98, 100, 101])
    check("стакато пікколо — своїм записом (банк 20, порт 1)", pt.filter((t) => t.program === 72 && t.bank === 20).map((t) => [t.port, t.keys]), [[1, [100]]])
    check("проба нот нотоносця — основним інструментом (флейтою), не пікколо", previewKeys(fl, 0, [parsePitch("C6")!]), { program: 73, keys: [84], kit: false })
    // Без слова, чи слово «Piccolo» над партією, що його не бере (скрипка), — рядка немає.
    const vn = oneStaff({ program: 40 }, "G", ["E5", "F5", "G5", "A5"])
    ;(vn.measures[0].s[0].v[0][0] as NoteEvent).txt = "Piccolo"
    // Гобоїст бере англійський ріжок: його ноти записано в строї фа (на квінту вище звучання).
    const ob = oneStaff({ program: 68 }, "G", ["A4", "B4", "C5", "D5", "A4", "B4", "C5", "D5"])
    ;(ob.measures[1].s[0].v[0][0] as NoteEvent).txt = "E.H."
    const obl = soundLines(ob)
    const obt = tracksOf(toMidi(ob, { humanize: false }).bytes)
    check(
      "«E.H.» над гобоєм: такт 2 — англійським ріжком, на квінту нижче записаного",
      [obl.map((l) => [l.program, l.transpose ?? 0]), obt.filter((t) => t.program === 69).flatMap((t) => t.keys), obt.filter((t) => t.program === 68 && t.port === 0).flatMap((t) => t.keys)],
      [[[68, 0], [69, -7]], [62, 64, 65, 67], [69, 71, 72, 74]],
    )
    check("«Piccolo» над скрипкою, «Flute solo» над флейтою — не зміна інструмента",[soundLines(vn).length, soundLines({ ...fl, measures: fl.measures.map((m, i) => (i === 1 ? { ...m, s: [{ v: [[{ d: "4", r: true, txt: "Flute solo" } as NotaEvent, ...bar2.slice(1)]] }] } : m)).map((m, i) => (i === 3 ? { ...m, s: [{ v: [m.s[0].v[0].map((e) => ({ ...e, txt: undefined }))] }] } : m)) }).length], [1, 1])
    check("партія «Piccolo» — живим пікколо (72); є і живий запис, і попередній звук (1072)", [importMusicXml(`<?xml version="1.0"?><score-partwise><part-list><score-part id="P1"><part-name>Piccolo</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><clef><sign>G</sign><line>2</line></clef></attributes><note><pitch><step>C</step><octave>6</octave></pitch><duration>1</duration><type>quarter</type></note></measure></part></score-partwise>`, { warnings: [] }).parts[0].program, NOTA_OVERLAYS.some((o) => o.program === 72), NOTA_OVERLAYS.some((o) => o.program === 1072)], [72, true, true])
  }
}

// ── (z) Усі знаки й позначки в нотах звучать (власник 26.11: «як грав би живий музикант, дотримуючись усього, що
// написано»): буквені акорди — гітарою, смичок, язик, ремарки (poco/molto rit., riten., morendo, «p subito»…) ──
{
  const tones = (t: string) => {
    const c = parseChord(t)
    return c && c !== "nc" ? [c.root, c.bass, c.tones.join(" ")] : c
  }
  check("букви: A-9 — A7♭9 (наші збірки), Dm7-5 — напівзменшений, B — сі, Bb — сі-бемоль, H7 — сі, G/B — бас сі, N.C. — без акорду", ["A-9", "Dm7-5", "B", "Bb", "H7", "G/B", "Csus", "C9", "N.C.", "Am6"].map(tones), [[9, 9, "0 4 7 10 13"], [2, 2, "0 3 6 10"], [11, 11, "0 4 7"], [10, 10, "0 4 7"], [11, 11, "0 4 7 10"], [7, 11, "0 4 7"], [0, 0, "0 5 7"], [0, 0, "0 4 7 10 14"], "nc", [9, 9, "0 3 7 9"]])
  const vc = (t: string) => {
    const c = parseChord(t)
    return c && c !== "nc" ? voiceChord(c) : null
  }
  check("розкладка: бас у нижній октаві гітари (мі великої … ре-дієз малої), верх — під мелодією, до до другої", ["C", "E7", "F#m7", "Bb9", "D-9sus"].every((t) => {
    const v = vc(t)!
    return v.bass >= 40 && v.bass <= 51 && v.upper.every((x) => x >= 55 && x <= 72) && v.upper.length >= 3
  }), true)
  const song = (bars: object[][], extra: Partial<NotaDoc> = {}): NotaDoc =>
    ({ nota: 1, meta: { title: "п" }, parts: [{ id: "P1", name: "", staves: [{ clef: "G" }] }], measures: bars.map((v, i) => ({ ...(i === 0 ? { key: 0, time: "4/4", tempo: { bpm: 60 } } : {}), s: [{ v: [v] }] })), ...extra }) as NotaDoc
  const withChords = song([[{ d: "2", n: ["E4"], h: "C" }, { d: "2", n: ["G4"] }], [{ d: "1", n: ["A4"], h: "Am" }]])
  check("рядок «Акорди» — лише коли в нотах є букви; гітара з нотами — без нього (букви для неї)", [chordsPlayable(withChords), soundLines(withChords).map((l) => l.label), chordsPlayable(song([[{ d: "1", n: ["E4"] }]])), chordsPlayable({ ...withChords, parts: [{ id: "P1", name: "", program: 24, staves: [{ clef: "G8" }] }] } as NotaDoc)], [true, ["Партія 1", CHORD_LINE], false, false])
  const built = toMidi(withChords, { humanize: false })
  const li = built.timeline.lines.findIndex((l) => l.chords)
  const acc = built.timeline.events.filter((e) => e.line === li)
  const at = (sec: number) => acc.filter((e) => Math.abs(e.start - sec) < 0.06).flatMap((e) => e.keys).sort((a, b) => a - b)
  check("C у 4/4: на першу долю — бас до (48) і акорд, на третю — бас-квінта соль (43), на другу й четверту — лише верх", [at(0)[0], at(1).length, at(2)[0], at(3).length, at(4)[0]], [48, 3, 43, 3, 45])
  check("буква акорду світиться, поки він звучить (подія «Zharm-…» — знак букви в нотах)", acc.every((e) => e.id.startsWith("Zharm-e")), true)
  const notesOf = (d: NotaDoc, o = {}) => parseMidi(toMidi(d, { humanize: false, ...o }).bytes).notes
  const mel = notesOf(withChords).filter((n) => n.channel === 0)
  const chords = notesOf(withChords).filter((n) => n.channel === soundLines(withChords)[1].channel)
  check("акомпанемент тихіший за мелодію (сила удару)", Math.max(...chords.map((n) => n.velocity)) < Math.min(...mel.map((n) => n.velocity)), true)
  check("chords: false — букви лише малюються (рядок мовчить), мелодія та сама", [notesOf(withChords, { chords: false }).filter((n) => n.channel !== 0).length, toMidi(withChords, { humanize: false, chords: false }).timeline.events.filter((e) => e.line === 0).map((e) => e.start).join(), built.timeline.events.filter((e) => e.line === 0).map((e) => e.start).join()], [0, built.timeline.events.filter((e) => e.line === 0).map((e) => e.start).join(), built.timeline.events.filter((e) => e.line === 0).map((e) => e.start).join()])
  const rest = song([[{ d: "2", r: true, h: "G" }, { d: "2", n: ["B4"], h: "N.C." }]])
  const rb = toMidi(rest, { humanize: false })
  const rl = rb.timeline.lines.findIndex((l) => l.chords)
  check("акорд над паузою звучить; «N.C.» — акомпанемент замовкає", [rb.timeline.events.some((e) => e.line === rl && e.start < 0.1), rb.timeline.events.some((e) => e.line === rl && e.start > 1.9)], [true, false])
  const waltz = song([[{ d: "2.", n: ["E4"], h: "C" }]])
  waltz.measures[0].time = "3/4"
  const wb = toMidi(waltz, { humanize: false })
  const wl = wb.timeline.lines.findIndex((l) => l.chords)
  check("3/4: бас лише на першу долю, на другу й третю — акорд", [0, 1, 2].map((b) => wb.timeline.events.filter((e) => e.line === wl && Math.abs(e.start - b) < 0.06).flatMap((e) => e.keys).some((k) => k < 52)), [true, false, false])

  // Ремарки словами
  const kinds = (t: string) => directionsOf(t).map((d) => ("to" in d ? `${d.kind}:${d.to}` : "factor" in d ? `${d.kind}:${d.factor}` : "value" in d ? `${d.kind}:${d.value}` : "steps" in d ? `${d.kind}:${d.steps}` : "mode" in d ? `${d.kind}:${d.mode}` : "form" in d ? `${d.kind}:${d.form}` : "on" in d ? `${d.kind}:${d.on}` : d.kind))
  check("poco rit. — трохи, molto rit. — дуже, riten. — одразу, morendo — тихше й повільніше, string. — швидше й гучніше", ["rit.", "poco rit.", "molto rit.", "riten.", "morendo", "string."].map(kinds), [["rit:0.8"], ["rit:0.9"], ["rit:0.68"], ["tempo-mod:0.88"], ["rit:0.8", "hairpin:>"], ["accel:1.12", "hairpin:<"]])
  check("динаміка словами: p subito, sotto voce, mezza voce, più f, meno f, тихо; P.M. і D.C. al Fine — не динаміка", ["p subito", "sub. pp", "sotto voce", "mezza voce", "più f", "meno f", "тихо", "P.M.", "D.C. al Fine", "sempre f"].map(kinds), [["dynamic:p"], ["dynamic:pp"], ["dynamic:p"], ["dynamic:mp"], ["dyn-step:1"], ["dyn-step:-1"], ["dynamic:p"], [], [], ["dynamic:f"]])
  check("характер і тембр: dolce, pesante, non legato, lunga, ten., senza vibrato, sul tasto, ord.", ["dolce", "pesante", "non legato", "lunga", "ten.", "senza vibrato", "sul tasto", "ord."].map(kinds), [["character:dolce"], ["character:heavy"], ["character:nonlegato"], ["lunga"], ["tenuto"], ["vibrato:false"], ["timbre:tasto"], ["character:normal", "timbre:ord"]])
  check("опечатка розпізнавання «Con amina» — темп «Con anima»", wordTempo("Con amina"), wordTempo("Con anima"))

  const q = (n: string, x: object = {}) => ({ d: "4", n: [n], ...x })
  const solo = (program: number, bars: object[][]): NotaDoc => ({ ...song(bars), parts: [{ id: "P1", name: "", program, staves: [{ clef: "G" }] }] }) as NotaDoc
  const vel = (d: NotaDoc, k: number) => notesOf(d).filter((n) => n.channel === 0).sort((a, b) => a.start - b.start)[k]?.velocity ?? 0
  const loud = solo(0, [[q("C5", { dyn: "f" }), q("D5"), q("E5", { txt: "p subito" }), q("F5")]])
  check("«p subito» у ремарці — тихо з цієї ноти (як динаміка під нотою)", vel(loud, 2) < vel(loud, 1) - 20, true)
  const more = solo(0, [[q("C5", { dyn: "p" }), q("D5"), q("E5", { txt: "più f" }), q("F5")]])
  check("«più f» — на ступінь гучніше за рівень, що діяв", vel(more, 2) > vel(more, 1) + 8, true)
  const ferm = (txt?: string) => toMidi(solo(0, [[q("C5"), q("D5"), q("E5"), { d: "4", n: ["F5"], art: ["fermata"], ...(txt ? { txt } : {}) }], [q("C5"), q("D5"), q("E5"), q("F5")]]), { humanize: false }).timeline.duration
  check("«lunga» над ферматою — зупинка довша", ferm("lunga") > ferm() + 0.3, true)
  const ten = (txt: string) => toMidi(solo(0, [[q("C5", { txt }), q("D5"), q("E5"), q("F5")]]), { humanize: false }).timeline.measures[0].end
  const durOf = (d: NotaDoc) => toMidi(d, { humanize: false }).timeline.duration
  check("«riten.» — повільніше одразу, «poco rit.» — сповільнення менше, ніж «molto rit.»", [ten("riten.") > ten("") + 0.2, durOf(solo(0, [[q("C5", { txt: "poco rit." }), q("D5"), q("E5"), q("F5")], [q("C5", { txt: "a tempo" })]])) < durOf(solo(0, [[q("C5", { txt: "molto rit." }), q("D5"), q("E5"), q("F5")], [q("C5", { txt: "a tempo" })]]))], [true, true])
  const mtext = solo(0, [[q("C5"), q("D5"), q("E5"), q("F5")], [q("C5"), q("D5"), q("E5"), q("F5")], [q("C5", { txt: "a tempo" }), q("D5"), q("E5"), q("F5")]])
  const plainDur = durOf(mtext)
  mtext.measures[1].text = "rit."
  check("напис над тактом «rit.» звучить, як ремарка над нотою", durOf(mtext) > plainDur + 0.2, true)
  // Смичок: ⊓ — удар вагоміший, V — легший; нота зі знаком смичка — новим рухом: попередня на неї не заходить.
  // Скрипка з двійником — попередній запис VSCO (5040): у звичайної скрипки v7 двійника немає (15.12).
  const bow = (art?: string) => solo(5040, [[q("C5"), q("D5", art ? { art: [art] } : {}), q("E5"), q("F5")]])
  check("смичок у скрипки: ⊓ — гучніше, V — тихіше за ноту без знака", [vel(bow("downBow"), 1) > vel(bow(), 1), vel(bow("upBow"), 1) < vel(bow(), 1)], [true, true])
  // Канал другої ноти: без знака вона вступає під кінець першої — легато-двійником (без атаки), зі знаком смичка — на
  // основному каналі, своєю атакою, а перша кінчається раніше, ніж без знака.
  const second = (d: NotaDoc) => {
    const ns = parseMidi(toMidi(d).bytes).notes.filter((n) => n.key === 72 || n.key === 74).sort((a, b) => a.start - b.start)
    return { ch: ns[1]?.channel, firstEnd: ns[0]?.end }
  }
  check("зміна смичка: без знака ноти скрипки перетікають (друга — легато-двійником), з ⊓ — друга своєю атакою, перша коротша", [second(bow()).ch !== 0, second(bow("downBow")).ch, second(bow("downBow")).firstEnd! < second(bow()).firstEnd!], [true, 0, true])
  const tongue = (art?: string) => parseMidi(toMidi(solo(73, [[q("C5", art ? { art: [art] } : {}), q("D5"), q("E5"), q("F5")]]), { humanize: false }).bytes).notes.filter((n) => n.channel === 0).sort((a, b) => a.start - b.start)[0]
  check("подвійне стакато язиком — нота коротша, ніж без знака", (tongue("doubleTongue").end - tongue("doubleTongue").start) < (tongue().end - tongue().start), true)
  // Події CC каналу 0 (рядка партії; двійник і канали прийомів дістають ті самі).
  const ccOf = (bytes: Uint8Array, cc: number) => {
    const out: number[] = []
    for (let i = 0; i + 2 < bytes.length; i++) if (bytes[i] === 0xb0 && bytes[i + 1] === cc && bytes[i + 2] < 128) out.push(bytes[i + 2])
    return out
  }
  check("«sul tasto» — темніший звук (CC 74 = 40), «ord.» — назад (64)", ccOf(toMidi(solo(40, [[q("C5", { txt: "sul tasto" }), q("D5"), q("E5", { txt: "ord." }), q("F5")]])).bytes, 74), [40, 64])
  // Колесо модуляції лишилось тільки в попередніх варіантах (5068): на ньому й перевіряється ремарка.
  const oboe = (txt?: string) => ccOf(toMidi(solo(5068, [[{ d: "1", n: ["A4"], ...(txt ? { txt } : {}) }], [{ d: "1", n: ["B4"] }]])).bytes, 1).filter((v) => v > 0).length
  check("«senza vibrato» у попереднього гобоя (5068) — без колеса модуляції на витриманих нотах", [oboe() > 0, oboe("senza vibrato")], [true, 0])
  // Букви в нотах із показом «H»: запис англійський — у MusicXML «B» лишається сі.
  const hDoc = { ...withChords, meta: { title: "h", chordNames: "H" } } as NotaDoc
  ;(hDoc.measures[0].s[0].v[0][0] as NoteEvent).h = "B7"
  check("MusicXML у нотах із показом «H»: B7 — сі (без root-alter)", /<root-step>B<\/root-step><\/root>/.test(toMusicXml(hDoc)), true)
  // Ударні від Audiveris (15.12, «Dancing Queen»): у midi-unpitched він пише саму клавішу General MIDI (хет закритий — 42),
  // не з одиниці, як велить MusicXML; видно з назв інструментів. З «−1» хет звучав томом, великий барабан — другим.
  const drumXml = (named: boolean) =>
    `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Drums</part-name>` +
    (named ? `<score-instrument id="P1-I42"><instrument-name>Closed_Hi_Hat</instrument-name></score-instrument><score-instrument id="P1-I36"><instrument-name>Bass_Drum_1</instrument-name></score-instrument>` : "") +
    `<midi-instrument id="P1-I42"><midi-channel>10</midi-channel><midi-unpitched>42</midi-unpitched></midi-instrument><midi-instrument id="P1-I36"><midi-channel>10</midi-channel><midi-unpitched>36</midi-unpitched></midi-instrument></score-part></part-list>` +
    `<part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>2</beats><beat-type>4</beat-type></time><clef><sign>percussion</sign></clef></attributes>` +
    `<note><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>1</duration><instrument id="P1-I42"/><type>quarter</type></note>` +
    `<note><unpitched><display-step>F</display-step><display-octave>4</display-octave></unpitched><duration>1</duration><instrument id="P1-I36"/><type>quarter</type></note></measure></part></score-partwise>`
  const drumKeysOf = (xml: string) => parseMidi(toMidi(importMusicXml(xml), { humanize: false }).bytes).notes.sort((a, b) => a.start - b.start).map((n) => n.key)
  check("ударні з назвами General MIDI (Audiveris) — клавіша як є: хет 42, великий барабан 36; без назв — за MusicXML, з одиниці: 41 і 35", [drumKeysOf(drumXml(true)), drumKeysOf(drumXml(false))], [[42, 36], [41, 35]])
  // Порожній такт лише в одній партії (Audiveris «1+1») — не такт: партія відставала б на такт, а в кінці мовчали б усі.
  const qx = (step: string, octave: number) => `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>1</duration><type>quarter</type></note>`
  const attrs = `<attributes><divisions>1</divisions><time><beats>1</beats><beat-type>4</beat-type></time></attributes>`
  const stray = importMusicXml(
    `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>A</part-name></score-part><score-part id="P2"><part-name>B</part-name></score-part></part-list>` +
      `<part id="P1"><measure number="1">${attrs}${qx("C", 5)}</measure><measure number="2">${qx("D", 5)}</measure></part>` +
      `<part id="P2"><measure number="1">${attrs}${qx("C", 4)}</measure><measure number="1+1"/><measure number="2">${qx("D", 4)}</measure></part></score-partwise>`,
  )
  check("порожній такт лише в одній партії (Audiveris «1+1») — викинуто: тактів 2, у другому D5 разом із D4", [stray.measures.length, (stray.measures[1]?.s[1]?.v[0]?.[0] as NoteEvent | undefined)?.n?.[0]], [2, "D4"])
}

// ── Живі ноти й варіант «окремі ноти» (26–27.12) ──────────────────────────────
{
  const tune = (part: Omit<NotaPart, "id" | "name" | "staves">, clef: "G" | "F" = "G") => oneStaff(part, clef, clef === "G" ? ["C5", "D5", "E5", "F5"] : ["C3", "D3", "E3", "F3"])
  /** [живих рядків, нот у MIDI]. */
  const parts = (d: NotaDoc, programs: Record<string, number> = {}) => {
    const m = toMidi(d, { humanize: false, live: true, programs })
    return [m.live.length, parseMidi(m.bytes).notes.length]
  }
  check("скрипка: ноти грає рушій живих нот, у MIDI їх немає; «окремі ноти» (9040) — усі в MIDI", [parts(tune({ program: 40 })), parts(tune({ program: 9040 }))], [[1, 0], [0, 4]])
  // Мікшер бере інструмент рядка з нот і віддає його назад у toMidi (use-nota-player.ts): вибір «окремі ноти», записаний
  // у файлі, губився — рядок після відкриття грав живою грою (27.12, знайдено перевіркою в самій програмі).
  const mixer = (d: NotaDoc) => Object.fromEntries(soundLines(d).map((l) => [l.label, chosenProgram(l)]))
  check("після мікшера: скрипка — жива, «окремі ноти» з файлу — банком, попередній запис (5040) — банком", [40, 9040, 5040].map((p) => parts(tune({ program: p }), mixer(tune({ program: p })))), [[1, 0], [0, 4], [0, 4]])
  const lives = Object.keys(LIVE_PACKS).map(Number)
  check("«окремі ноти» кожного живого інструмента: номер рядка — той, що вибрано", lives.filter((p) => soundLines(tune({ program: notesVariant(p), auto: false })).some((l) => chosenProgram(l) !== notesVariant(p) || l.program !== p)), [])
  check("…і ключ, октава та регістр — свого інструмента", lives.filter((p) => JSON.stringify([clefForProgram(p), defaultSounds(p), instrumentRegister(p)]) !== JSON.stringify([clefForProgram(notesVariant(p)), defaultSounds(notesVariant(p)), instrumentRegister(notesVariant(p))])), [])
  check("«Голос (соло) — окремі ноти» (9085) у басовому ключі — чоловічий голос, у скрипковому — жіночий", [soundLines(tune({ program: 9085 }, "F")), soundLines(tune({ program: 9085 }))].map((ls) => ls.map(chosenProgram)), [[93085], [9085]])
}

// ── Групи з живих партій: струнний оркестр і мідь (lib/nota/live/seats.ts, 29.12) ──────────
{
  const line = (program: number, voices: number[][], label = "Струнні", step = 0.5) => ({ line: 3, program, label, pan: 64, voices: voices.map((v) => v.map((p, i): Target => ({ t: i * step, d: step, p, v: 80 }))) })
  const name = (url: string) => /nota-live-(\w+)-/.exec(url)![1]
  const who = (l: ReturnType<typeof line>, most?: number) => lineSpecs(l, most).map((s) => [name(s.url), s.voices.map((v) => v.map((n) => n.p))])
  // Чотири голоси хоралу: сопрано, альт, тенор, бас.
  const chorale = [[79, 77, 76, 74], [67, 67, 64, 62], [52, 50, 48, 50], [36, 38, 36, 34]]
  const specs = lineSpecs(line(48, chorale))
  check("акорд струнного оркестру: верх — скрипкам, низ — контрабасу, середина — альтам і віолончелям", who(line(48, chorale), 1), [["violin", [chorale[0], chorale[1]]], ["viola", []], ["cello", [chorale[2]]], ["doublebass", [chorale[3]]]].filter(([, v]) => v.length))
  check("кожен голос скрипок, альтів і віолончелей грають двоє, контрабас — один", specs.map((s) => name(s.url)), ["violin", "violin", "cello", "cello", "doublebass"])
  check("…сидять окремо, грають те саме, разом — не гучніше за одного", [specs[0].pan !== specs[1].pan, JSON.stringify(specs[0].voices) === JSON.stringify(specs[1].voices), Math.round((lineSpecs(line(48, chorale), 1)[0].gain - specs[0].gain) * 10) / 10], [true, true, 3])
  check("партії рядка мають різні номери, перша — номер самого рядка (мікшер)", [specs[0].id, new Set(specs.map((s) => s.id)).size], [3, specs.length])
  const lives = Object.keys(LIVE_PACKS).map(Number)
  const groups = lives.filter((p) => LIVE_PACKS[p].seats)
  check("групи: струнний оркестр (48, 49), мідна група, труби, тромбони, туби, валторни", groups, [48, 49, 61, 2056, 2057, 2058, 2060])
  // Гама через увесь діапазон групи: жодна нота не губиться, і кожна — в межах свого інструмента.
  const scale = (p: number) => Array.from({ length: LIVE_PACKS[p].hi - LIVE_PACKS[p].lo + 1 }, (_, i) => LIVE_PACKS[p].lo + i)
  const played = (p: number, label?: string) => lineSpecs(line(p, [scale(p)], label), 1)
  check("гама групи: зіграно кожну ноту по разу", groups.filter((p) => JSON.stringify(played(p).flatMap((s) => s.voices.flat().map((n) => n.p)).sort((a, b) => a - b)) !== JSON.stringify(scale(p))), [])
  const outside = (p: number, label?: string) => played(p, label).flatMap((s) => {
    const seat = LIVE_PACKS[p].seats!.find((x) => x.url === s.url)!
    return s.voices.flat().filter((n) => n.p < seat.lo - LIVE_REACH || n.p > seat.hi + LIVE_REACH)
  })
  check("…і кожен інструмент грає лише те, до чого дістає", groups.filter((p) => outside(p).length || outside(p, "Violoncelli").length), [])
  // Партія, названа за інструментом, грається ним; сусіди — лише там, де він не дістає.
  check("«Violas»: усе альтами, навіть високе", who(line(48, [[72, 74, 76, 74]], "Violas"), 1), [["viola", [[72, 74, 76, 74]]]])
  check("«Celli» з однією зависокою нотою: вона — в альта, решта — у віолончелі", who(line(48, [[60, 62, 74, 62, 60]], "Celli"), 1), [["viola", [[74]]], ["cello", [[60, 62, 62, 60]]]])
  check("назва партії струнних", ["Violin I", "Violas", "Violoncello", "Contrabass", "Violini II", "Viole", "Violoncelli", "Kontrabässe", "Скрипки 2", "Альти", "Віолончелі", "Контрабаси", "Струнні", "Strings"].map(bowedByName), [40, 41, 42, 43, 40, 41, 42, 43, 40, 41, 42, 43, undefined, undefined])
  // Мелодія через межу регістрів: інструмент не міняється на кожній ноті.
  check("мелодія вгору-вниз навколо межі — без метушні між інструментами", who(line(48, [[59, 62, 60, 63, 61, 60, 62, 59]]), 1).length, 1)
  check("звичайний інструмент — одна партія, як і була", lineSpecs(line(40, chorale)), [{ id: 3, url: LIVE_PACKS[40].url, gain: LIVE_PACKS[40].gain, voices: line(40, chorale).voices, pan: 64 }])
  check("проба: група — цілим акордом, скрипка — одним голосом", [48, 40].map((p) => auditionVoices(p, [60, 64, 67].map((k) => ({ t: 0, d: 1, p: k }))).length), [3, 1])
  check("пакети групи — тих самих солістів", packUrls(LIVE_PACKS[48]), [40, 41, 42, 43].map((p) => LIVE_PACKS[p].url))
}

// ── Канали рядка: один перелік для гри, запису у файл і перевірок (lineChannels, 27.12) ──────────
{
  const at = (program: number, more: Partial<NotaPart> = {}) => oneStaff({ program, auto: false, ...more }, "G", ["E4", "F4", "G4", "A4"])
  const overlayOf = (program: number) => NOTA_OVERLAYS.find((o) => o.program === program)?.url
  // Гітара по струнах: файл гітари потрібен кожному її каналу. У записі у WAV/MP3 перелік мав лише програми струн
  // (41029), яких серед файлів немає, — і струни грав загальний банк (знайдено 27.12).
  // «Окремі ноти» живих гітар (9025–9027) — ті самі гітари, теж по струнах (29.12).
  const plain = Object.keys(GUITAR_STRINGS).map(Number)
  const guitars = [...plain, ...plain.filter((p) => LIVE_PACKS[p]).map(notesVariant)]
  const files = (program: number) => soundLines(at(program)).flatMap((l) => lineChannels(l, chosenProgram(l)))
  check("гітара по струнах: кожному каналу — файл самої гітари", guitars.filter((p) => files(p).length < 6 || files(p).some((c) => c.file !== notesProgram(p) || !overlayOf(c.file))), [])
  // Струни не «замикаються» в програмі: пресет на них міняють ноти (приглушення, флажолет) — switches.
  check("…канали струн позначено такими, де інструмент міняють самі ноти", guitars.filter((p) => files(p).some((c) => !c.switches)), [])
  check("…а в решти інструментів таких каналів немає", INSTRUMENTS.map((i) => i.program).filter((p) => !GUITAR_STRINGS[notesProgram(p)] && files(p).some((c) => c.switches)), [])
  // Кожен інструмент списку: серед файлів рядка є файл його власних записів (якщо вони в нього є).
  check("кожен інструмент списку: рядок бере файл своїх записів", INSTRUMENTS.map((i) => i.program).filter((p) => !files(p).some((c) => c.file === notesProgram(p))), [])
  const piz = oneStaff({ program: 48 }, "G", ["E4", "F4", "G4", "A4"])
  ;(piz.measures[0].s[0].v[0][0] as NoteEvent).txt = "pizz."
  check("піцикато струнного оркестру — своїм файлом (45), сам рядок — своїм (48)", [...new Set(soundLines(piz).flatMap((l) => lineChannels(l, l.program)).map((c) => c.file))].sort((a, b) => a - b), [45, 48])
  const kit = soundLines(oneStaff({ program: 0, kit: true } as never, "G", ["E4", "F4", "G4", "A4"]))
  check("ударні — ключем набору", kit.flatMap((l) => (l.kit ? lineChannels(l, l.program).map((c) => c.file === kitOverlayProgram(l.program) && !!c.kit) : [])).every(Boolean), true)
  // Приглушена нота — пресетом приглушення своєї струни (61–66), флажолет — 81–86, наступна відкрита — знову 41–46.
  const riff = at(30)
  const bar = riff.measures[0].s[0].v[0] as NoteEvent[]
  bar[0].art = ["palmMute"]
  bar[2].art = ["harmonic"]
  const bytes = toMidi(riff, { humanize: false }).bytes
  const banks: number[] = []
  for (let i = 0; i + 2 < bytes.length; i++) if ((bytes[i] & 0xf0) === 0xb0 && bytes[i + 1] === 0 && bytes[i + 2] >= 41 && bytes[i + 2] < 127) banks.push(Math.floor((bytes[i + 2] - 1) / 10))
  check("у нотах гітари є перемикання: приглушення (6x), флажолет (8x)", [banks.includes(6), banks.includes(8)], [true, true])
}

// ── Механіка клавішних (29.12): клавіша падає на місце, струна відгукується під демпфером, педаль ──
{
  const { KEY_MECHANICS, isMechanics, mechanicsSounds } = await import("../lib/nota/key-mechanics")
  const { SoundBankLoader, BasicSoundBank } = await import("spessasynth_core")
  await BasicSoundBank.isSF3DecoderReady
  const { readFileSync } = await import("node:fs")
  // Кожен звук, який можуть попросити ноти, у файлі є: усі клавіші від lo до hi за будь-якої сили, обидва рухи педалі.
  const lost: string[] = []
  for (const [program, m] of Object.entries(KEY_MECHANICS)) {
    const url = NOTA_OVERLAYS.find((o) => o.program === m.file)?.url
    if (!url) {
      lost.push(`${program}: файла механіки немає в переліку`)
      continue
    }
    if (notHere(url)) continue
    const b = readFileSync(`public${url}`)
    const bank = SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
    const covers = (preset: number, key: number, velocity: number) => {
      const p = bank.presets.find((x: { bankMSB: number; program: number }) => x.bankMSB === bankOfProgram(preset) && x.program === baseProgram(preset))
      const inside = (r: { min: number; max: number } | undefined, v: number) => !r || r.min < 0 || (r.min <= v && v <= r.max)
      return !!p?.zones.some((z: any) => inside(z.keyRange, key) && z.instrument.zones.some((i: any) => i.sample && inside(i.keyRange, key) && inside(i.velRange, velocity)))
    }
    for (const r of [m.key, m.ring]) if (r) for (let k = r.lo; k <= r.hi; k++) for (const v of [1, 40, 80, 127]) if (!covers(r.program, k, v)) lost.push(`${program}: пресет ${r.program}, клавіша ${k}, сила ${v}`)
    for (const k of [...(m.pedal?.down ?? []), ...(m.pedal?.up ?? [])]) if (!covers(m.pedal!.program, k, 127)) lost.push(`${program}: педаль ${k}`)
  }
  check("записи механіки клавішних є для кожної клавіші, сили й руху педалі", lost, [])
  check("номери файлів механіки — не інструменти: у списках їх немає", INSTRUMENTS.map((i) => i.program).filter(isMechanics), [])

  const at = (program: number) => soundLines(oneStaff({ program, auto: false }, "G", ["E4", "F4", "G4", "A4"]))[0]
  const channels = (program: number) => lineChannels(at(program), program).filter((c) => c.optional).map((c) => [c.program, c.file])
  check("рояль, піаніно, Kawai, клавесин: механіка — на своїх каналах, необов'язковою", [0, 1, 2000, 3000, 6, 2006, 3006].map(channels), [
    [[25000, 25000], [26000, 25000]],
    [[25000, 25000], [26000, 25000]],
    [[27000, 27000]],
    [[28000, 28000]],
    [[25006, 25006]],
    [[26006, 25006]],
    [[27006, 25006]],
  ])
  check("орган, скрипка, попередній рояль — без неї", [19, 40, 7000, 1000, 5000].flatMap(channels), [])
  check("канали рядка не повторюються", [0, 2000, 6, 40, 73].filter((p) => new Set(lineChannels(at(p), p).map((c) => c.channel)).size !== lineChannels(at(p), p).length), [])

  // Правила — на простому часі: тік = мілісекунда.
  const sec = (tick: number) => tick / 1000
  const play = (struck: [key: number, velocity: number, on: number, off: number][], pedal: [tick: number, cc: 64 | 66, down: boolean][] = [], own = true) =>
    mechanicsSounds(KEY_MECHANICS[0], struck.map(([key, velocity, on, off]) => ({ key, velocity, on, off })), pedal.map(([tick, cc, down]) => ({ tick, cc, down })), sec, own)
  const short = (list: ReturnType<typeof play>) => list.map((s) => [s.program, s.tick, s.key])
  check("клавішу відпущено — стук клавіші й відгук струни тієї ж миті", short(play([[60, 80, 0, 500]])), [[25000, 500, 60], [26000, 500, 60]])
  check("під педаллю клавіша стукає одразу, а струна відгукується, коли педаль відпустили", short(play([[60, 80, 0, 500]], [[100, 64, true], [900, 64, false]], false)), [[25000, 500, 60], [26000, 900, 60]])
  check("педаль міняють у ту саму мить — демпфери торкаються струн", short(play([[60, 80, 0, 500]], [[0, 64, true], [900, 64, false], [900, 64, true], [1500, 64, false]], false)), [[25000, 500, 60], [26000, 900, 60]])
  check("середня педаль тримає лише те, що було натиснуте, коли її брали", short(play([[48, 80, 0, 500], [60, 80, 600, 700]], [[300, 66, true], [1500, 66, false]], false)), [[25000, 500, 48], [25000, 700, 60], [26000, 700, 60], [26000, 1500, 48]])
  check("ту саму струну вдарено знову, доки її тримала педаль, — відгук один, стуків два", short(play([[60, 80, 0, 200], [60, 80, 300, 500]], [[0, 64, true], [900, 64, false]], false)), [[25000, 200, 60], [25000, 500, 60], [26000, 900, 60]])
  check("швидке повторення — демпфер не встигає заглушити струну", short(play([[60, 80, 0, 200], [60, 80, 220, 500]])).filter(([p]) => p === 26000), [[26000, 500, 60]])
  check("педаль так і не відпущено — струни дзвенять, відгуку немає", short(play([[60, 80, 0, 500]], [[0, 64, true]], false)), [[25000, 500, 60]])
  check("вгорі демпферів немає: лише стук клавіші", short(play([[100, 80, 0, 500]])), [[25000, 500, 100]])
  const pedals = play([], [[0, 64, true], [500, 64, false], [600, 64, true], [900, 64, false], [1000, 64, true]])
  check("шум педалі: натискання й відпускання чергують записи; натискання звучить, доки педаль унизу", pedals.map((s) => [s.tick, s.key, s.until ?? null]), [[0, 1, 500], [500, 3, null], [600, 2, 900], [900, 4, null], [1000, 1, Infinity]])
  check("шум педалі — лише в одного рядка партії", play([], [[0, 64, true], [500, 64, false]], false), [])
  const ring = (velocity: number, held: number) => play([[60, velocity, 0, held]]).find((s) => s.program === 26000)?.velocity ?? 0
  check("довше тримали чи тихіше вдарили — відгук тихіший, а після довгої ноти його немає", [ring(80, 200) > ring(80, 1500), ring(80, 1500) > ring(40, 1500), ring(80, 6000)], [true, true, 0])

  // У нотах: дві руки рояля з педаллю.
  const hands: NotaDoc = {
    ...oneStaff({ program: 0, auto: false }, "G", ["E5", "D5", "C5", "D5"]),
    parts: [{ id: "p", name: "Фортепіано", program: 0, auto: false, staves: [{ clef: "G" }, { clef: "F" }] } as NotaPart],
  }
  const plain = (n: string) => ({ d: "4", n: [n] }) as NoteEvent
  hands.measures = [{ s: [{ v: [["E5", "D5", "C5", "D5"].map(plain)] }, { v: [["C3", "G3", "E3", "G3"].map(plain)] }] } as unknown as NotaMeasure]
  ;(hands.measures[0].s[1].v[0][0] as NoteEvent).ped = "d"
  ;(hands.measures[0].s[1].v[0][3] as NoteEvent).ped = "u"
  /** Доріжки MIDI: порт і канал, банк, програма, ноти [тік, клавіша, сила, скільки тіків]. */
  const tracks = (bytes: Uint8Array) => {
    const out: { full: number; bank: number; program: number; notes: number[][]; raw: string }[] = []
    let p = 14
    while (p + 8 <= bytes.length) {
      const len = (bytes[p + 4] << 24) | (bytes[p + 5] << 16) | (bytes[p + 6] << 8) | bytes[p + 7]
      const end = p + 8 + len
      const tr = { full: 0, bank: 0, program: -1, notes: [] as number[][], raw: bytes.slice(p, end).join() }
      let i = p + 8
      let tick = 0
      let status = 0
      let port = 0
      const vlq = () => {
        let n = 0
        let c
        do {
          c = bytes[i++]
          n = (n << 7) | (c & 0x7f)
        } while (c & 0x80)
        return n
      }
      while (i < end) {
        tick += vlq()
        if (bytes[i] & 0x80) status = bytes[i++]
        if (status === 0xff) {
          const type = bytes[i++]
          const n = vlq()
          if (type === 0x21) port = bytes[i]
          i += n
          continue
        }
        const kind = status & 0xf0
        const a = bytes[i++]
        const b = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[i++]
        tr.full = port * 16 + (status & 15)
        if (kind === 0xc0) tr.program = a
        if (kind === 0xb0 && a === 0) tr.bank = b
        if (kind === 0x90 && b > 0) tr.notes.push([tick, a, b, -1])
        if (kind === 0x80 || (kind === 0x90 && b === 0)) {
          const on = [...tr.notes].reverse().find((n) => n[1] === a && n[3] < 0)
          if (on) on[3] = tick - on[0]
        }
      }
      out.push(tr)
      p = end
    }
    return out
  }
  const withIt = toMidi(hands)
  const without = toMidi(hands, { mechanics: false })
  const all = tracks(withIt.bytes)
  const extra = all.filter((t) => t.bank === 25 || t.bank === 26)
  const lines = soundLines(hands)
  check("дві руки: у кожного рядка — стук клавіш і відгук струн на його каналах", extra.map((t) => [t.bank, t.program, lines.findIndex((l) => l.techChannels?.vib === t.full || l.techChannels?.vibleg === t.full)]), [[25, 0, 0], [26, 0, 0], [25, 0, 1], [26, 0, 1]])
  // Ре й соль беруть удруге тієї миті, коли педаль відпускають: демпфер цих струн торкнутись не встигає — відгуків по три.
  check("стук — на кожне відпускання, відгук — на кожну заглушену струну; записи дограють самі (нота-імпульс)", extra.map((t) => [t.notes.filter((n) => n[1] > 20).length, t.notes.filter((n) => n[1] > 20).every((n) => n[3] === 0)]), [[4, true], [3, true], [4, true], [3, true]])
  check("педаль одна на обидві руки: її шум — раз, на першому рядку", extra.map((t) => t.notes.filter((n) => n[1] <= 20).map((n) => n[1])), [[1, 3], [], [], []])
  check("відгук струн, узятих із педаллю, — коли її відпустили", new Set(extra.filter((t) => t.bank === 26).flatMap((t) => t.notes.filter((n) => n[0] < 1439))).size, 0)
  // Синтезатор спиняється на першій події останнього тіку: звук кінцевого акорду й педалі має початись раніше.
  const lastOf = (list: ReturnType<typeof tracks>) => Math.max(...list.flatMap((t) => t.notes.map((n) => n[0] + Math.max(0, n[3]))))
  check("клавіші кінцевого акорду чути: їхній звук починається до останньої події твору", extra.filter((t) => t.bank === 25).map((t) => Math.max(...t.notes.map((n) => n[0])) === lastOf(all.filter((x) => x.full === lines[extra.indexOf(t) >> 1].channel)) - 1), [true, true])
  const held = { ...hands, measures: [{ s: [{ v: [["E5", "D5", "C5", "D5"].map(plain)] }, { v: [[{ ...plain("C3"), ped: "d" }, ...["G3", "E3", "G3"].map(plain)]] }] }] as unknown as NotaMeasure[] }
  check("педаль так і не відпустили: шумить до останньої ноти, твір не довший", lastOf(tracks(toMidi(held).bytes)) === lastOf(tracks(toMidi(held, { mechanics: false }).bytes)), true)
  check("решта доріжок — ті самі, байт у байт, і твір не довший", [tracks(without.bytes).filter((t) => !all.some((x) => x.raw === t.raw)).length, withIt.timeline.duration === without.timeline.duration], [0, true])
  const { MIDI_FILE } = await import("../lib/nota/midi")
  check("у файлі MIDI для інших програм і без «виконавця» механіки немає", [toMidi(hands, MIDI_FILE), toMidi(hands, { humanize: false }), toMidi(hands, { techniques: false })].flatMap((b) => tracks(b.bytes).filter((t) => t.bank)), [])
  // «Акорди» роялем — без механіки: каналів прийомів у них немає.
  check("попередній рояль (7000), вибраний у мікшері, грає як раніше", tracks(toMidi(hands, { programs: Object.fromEntries(lines.map((l) => [l.label, 7000])) }).bytes).filter((t) => t.bank === 25 || t.bank === 26).length, 0)
}

// ── Порожні ноти (28.12): «Грати» йде порожніми тактами, а не висить на «Готуємо…» ──
{
  const empty = newScore({ measures: 4 })
  const built = toMidi(empty, { humanize: false })
  const last = [...built.bytes].map((b, i, a) => (b === 0xb0 && a[i + 1] === 123 ? i : -1)).filter((i) => i >= 0)
  check("у порожніх нотах є подія в кінці твору — інакше секвенсор їх не завантажує", [last.length, parseMidi(built.bytes).notes.length, built.timeline.duration > 5], [1, 0, true])
  check("у нотах з нотами зайвої події немає", [...toMidi(oneStaff({ program: 0 }, "G", ["C4"]), { humanize: false }).bytes].some((b, i, a) => b === 0xb0 && a[i + 1] === 123), false)
}

// ── Програма на комп'ютері (28.12): усі звуки — у бібліотеці для завантаження, у самій програмі — жодного ──
{
  const items = library.items as { id: string; base?: true; previous?: true; overlays: { program: number; file: string }[]; live?: { program: number; file: string }[] }[]
  const now = new Set(items.filter((i) => !i.previous).flatMap((i) => i.overlays.map((o) => `${o.program} ${o.file}`)))
  const old = new Set(items.filter((i) => i.previous).flatMap((i) => i.overlays.map((o) => `${o.program} ${o.file}`)))
  const key = (o: { program: number; url: string }) => `${o.program} ${o.url.split("/").pop()}`
  check("усі живі інструменти, крім попередніх записів, — у наборах своїх інструментів", NOTA_OVERLAYS.filter((o) => !now.has(key(o)) && !isPreviousSound(o.program) && isLiveInstrument(o.program)).map(key), [])
  check("попередні записи — у своїх наборах, на вибір", NOTA_OVERLAYS.filter((o) => !now.has(key(o)) && !old.has(key(o))).map(key), [])
  const live = new Set(items.flatMap((i) => (i.live ?? []).map((l) => `${l.program} /live/${l.file}`)))
  check("уся жива гра — у бібліотеці", Object.entries(LIVE_PACKS).filter(([p, l]) => !live.has(`${p} ${l.url}`)).map(([p]) => p), [])
}

if (failed) {
  console.log(`Помилок: ${failed}`)
  process.exit(1)
}
console.log("Усе гаразд.")
