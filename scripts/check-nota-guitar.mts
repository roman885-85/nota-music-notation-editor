// Перевірка гітари й табулатури Nota (п. 70, docs/nota/ЗАУВАЖЕННЯ.md): де на грифі кожна нота
// (lib/nota/guitar.ts), рисунок табулатури (lib/nota/mei.ts), MusicXML туди й назад.
//   npx tsx scripts/check-nota-guitar.mts
// Звук по струнах перевіряє scripts/check-nota-sound.mts (розділ «П. 70»).
import { tabPositions, tabKey, foldTabStaves, openStrings, tuningLabel, withGuitarTab, fretOnString, shiftString, frettedKind } from "../lib/nota/guitar"
import { toMei } from "../lib/nota/mei"
import { toMusicXml } from "../lib/nota/musicxml-export"
import { importMusicXml } from "../lib/nota/musicxml-import"
import { importMscx } from "../lib/nota/musescore-import"
import { enter, pitchOfMidi, setFretPosition, setStaffTab } from "../lib/nota/edit"
import { chordPosition } from "../components/nota/chord-diagrams"
import chordsDb from "@tombatossals/chords-db/lib/guitar.json"
import { eventId } from "../lib/nota/score"
import { clefForProgram, lineSounds } from "../lib/nota/instruments"
import { notesProgram, notesVariant } from "../lib/nota/live/packs"
import { toMidi } from "../lib/nota/midi"
import { parseMidi } from "../lib/nota/midi-import"
import type { NotaDoc, NotaEvent, NotaMeasure, NoteEvent, StaffDef } from "../lib/nota/types"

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

const G = (measures: NotaMeasure[], staff: Partial<StaffDef> = {}, program = 24): NotaDoc => ({
  nota: 1,
  meta: { title: "гітара" },
  parts: [{ id: "P1", name: "Гітара", program, staves: [{ clef: "G8", ...staff }] }],
  measures,
})
const bar = (v: NotaEvent[], extra: Partial<NotaMeasure> = {}): NotaMeasure => ({ time: "4/4", ...extra, s: [{ v: [v] }] })
/** Струна/лад кожної висоти першого голосу по порядку: «5/3». */
const frets = (doc: NotaDoc) => {
  const pos = tabPositions(doc, 0)
  const out: string[] = []
  doc.measures.forEach((m, mi) =>
    m.s[0].v[0].forEach((e, i) => {
      if (!("n" in e)) return
      out.push(e.n.map((_, k) => (p => (p ? `${p.string}/${p.fret}` : "—"))(pos.get(tabKey(eventId({ m: mi, s: 0, v: 0, i }), k)))).join(" "))
    }),
  )
  return out
}

// ── Де на грифі ──
const chord = (n: string[]): NotaEvent => ({ d: "1", n })
check("акорди у відкритій позиції: C, G, D, F (баре)", frets(G([bar([chord(["C3", "E3", "G3", "C4", "E4"])]), bar([chord(["G2", "B2", "D3", "G3", "B3", "G4"])]), bar([chord(["D3", "A3", "D4", "F#4"])]), bar([chord(["F2", "C3", "F3", "A3", "C4", "F4"])])])), [
  "5/3 4/2 3/0 2/1 1/0",
  "6/3 5/2 4/0 3/0 2/0 1/3",
  "4/0 3/2 2/3 1/2",
  "6/1 5/3 4/3 3/2 2/1 1/1",
])
const q = (n: string, extra: Partial<NoteEvent> = {}): NotaEvent => ({ d: "4", n: [n], ...extra })
check("гама: у першій позиції, вище — на першій струні", frets(G([bar([q("C4"), q("D4"), q("E4"), q("F4")]), bar([q("G4"), q("A4"), q("B4"), q("C5")])])), ["2/1", "2/3", "1/0", "1/1", "1/3", "1/5", "1/7", "1/8"])
check("hammer-on і слайд — на тій самій струні", frets(G([bar([q("A4", { hopo: true }), q("B4"), q("C5", { gl: true }), q("E5")])])), ["1/5", "1/7", "1/8", "1/12"])
check("струна задана в нотах — так і є (C4 на третій, 5-й лад)", frets(G([bar([q("C4", { strNo: [3] }), { d: "2.", r: true }])])), ["3/5"])
check("лад заданий без струни — струна, де цей лад дає цю висоту", frets(G([bar([q("E4", { fret: [5] }), { d: "2.", r: true }])])), ["2/5"])
check("Drop D: D2 — відкрита шоста", frets(G([bar([{ d: "1", n: ["D2"] }])], { tab: { tuning: ["E4", "B3", "G3", "D3", "A2", "D2"] } })), ["6/0"])
check("каподастр на II: лади від нього (A4 → 3-й)", frets(G([bar([{ d: "1", n: ["A4"] }])], { tab: { capo: 2 } })), ["1/3"])
check("нижче за найнижчу струну — місця немає", frets(G([bar([{ d: "1", n: ["C2"] }])])), ["—"])
// Бас: записано октавою вище, звучить нижче (sounds −1) — лади з того, як звучить.
const bass: NotaDoc = { ...G([bar([q("E2"), q("G2"), q("A2"), q("C3")])], {}, 33), parts: [{ id: "P1", name: "Бас", program: 33, sounds: -1, staves: [{ clef: "F", tab: {} }] }] }
check("бас (звучить октавою нижче запису): E G A C", frets(bass), ["4/0", "4/3", "3/0", "3/3"])
check("строй баса й гітари", [openStrings(undefined, 33), openStrings(undefined, 24)], [[43, 38, 33, 28], [64, 59, 55, 50, 45, 40]])
check("строй коротко (від басової струни)", tuningLabel(["D4", "A3", "F#3", "D3", "A2", "D2"]), "D A D F♯ A D")
// Бас під мелодією: звенить на своїй струні — мелодію не ставимо на неї.
const two = G([{ time: "3/4", s: [{ v: [[q("B3"), q("C4"), q("D4")], [{ d: "2.", n: ["G2"] }]] }] }])
const pos2 = tabPositions(two, 0)
const bassString = pos2.get(tabKey(eventId({ m: 0, s: 0, v: 1, i: 0 }), 0))!.string
check("бас звенить — мелодія на інших струнах", [0, 1, 2].map((i) => pos2.get(tabKey(eventId({ m: 0, s: 0, v: 0, i }), 0))!.string !== bassString), [true, true, true])
// Ліга: продовження — та сама струна й лад.
check("продовження ліги — та сама струна", frets(G([bar([{ d: "2", n: ["G4~"] }, { d: "2", n: ["G4"] }])])), ["1/3", "1/3"])

// ── Рисунок (MEI для Verovio) ──
const meiOf = (doc: NotaDoc) => {
  const texts = new Map<string, string>()
  return { mei: toMei(doc, { texts }), texts }
}
const tech = G(
  [
    bar([q("A4", { hopo: true }), q("B4"), q("D5", { bend: 2, art: ["vibrato"] }), q("F#4", { head: "x" })]),
    bar([q("E3", { art: ["palmMute"] }), q("E3", { art: ["palmMute"] }), q("E5", { head: "diamond" }), { d: "4", n: ["G4~"] }]),
    bar([q("G4"), { d: "2.", r: true }]),
  ],
  { tab: { capo: 2, tuning: ["E4", "B3", "G3", "D3", "A2", "D2"] } },
)
const t1 = meiOf(tech)
check("табулатура під нотами: два нотоносці, ключ TAB, 6 ліній", [(t1.mei.match(/<staffDef /g) ?? []).length, /<staffDef n="2" lines="6" notationtype="tab.guitar">.*?<clef shape="TAB"/.test(t1.mei)], [2, true])
check("строй у табулатурі (course 6 — D2)", /<course n="6" pname="d" oct="2"\/>/.test(t1.mei), true)
check("каподастр і строй над першим тактом", /Capo II {3}⑥ = D/.test(t1.mei), true)
check("H над цифрами, підтяжка, P.M., вібрато", [/>H<\/rend><\/dir>/.test(t1.mei), /↗ full/.test(t1.mei), /extender="true" lform="dashed"[^>]*>.*?P\.M\./.test(t1.mei), /glyph.name="wiggleTrill"/.test(t1.mei)], [true, true, true, true])
const tiedFret = tabPositions(tech, 0).get(tabKey(eventId({ m: 1, s: 0, v: 0, i: 3 }), 0))!.fret
check("мертва нота X, флажолет <10>, продовження ліги — лад у дужках", [...t1.texts.values()].filter((v) => /^(X|<\d+>|\(\d+\))$/.test(v)), ["X", "<10>", `(${tiedFret})`])
check("під нотами — пауза в табулатурі не малюється", /<staff n="2"><layer n="1">[^]*?<space dur="2" dots="1"\/>/.test(t1.mei), true)
// Жива гра (lib/nota/live/pluck.ts): щипок, легато лівою рукою й підтяжку грає живий гітарист; «мертву» ноту, приглушення
// долонею й флажолет — записи прийомів, і жодна нота не звучить двічі. «Окремі ноти» — усе, як до 29.12.
const alive = (program: number, live: boolean): unknown => {
  const m = toMidi({ ...tech, parts: tech.parts.map((p) => ({ ...p, program })) }, { humanize: false, live })
  return [m.live.map((l) => [notesProgram(l.program), l.voices.flatMap((v) => v.map((n) => n.p)).sort((a, b) => a - b)]), parseMidi(m.bytes).notes.length]
}
for (const p of [25, 26, 27]) check(`жива гітара ${p}: приглушені, «мертві» й флажолети — записами прийомів`, alive(p, true), [[[p, [67, 69, 71, 74]]], 4])
const midiOf27 = (program: number, live: boolean): string => JSON.stringify(parseMidi(toMidi({ ...tech, parts: tech.parts.map((p) => ({ ...p, program })) }, { humanize: false, live }).bytes).notes)
check("варіант «окремі ноти» в самій партії — нота в ноту попередній звук гітари: струни, легато, приглушення", [25, 26, 27].map((p) => midiOf27(notesVariant(p), true) === midiOf27(p, false) && midiOf27(p, false) !== midiOf27(p, true)), [true, true, true])
const only = meiOf(G(tech.measures, { tab: { only: true } }))
check("лише табулатура: один нотоносець, ритм і паузи, подія з нашим ідентифікатором", [(only.mei.match(/<staffDef /g) ?? []).length, /<tabDurSym\/>/.test(only.mei), /<rest xml:id="e2_0_0_1" dur="2" dots="1"\/>/.test(only.mei), /<tabGrp xml:id="e0_0_0_0"/.test(only.mei)], [1, true, true, true])
const plain = G(tech.measures)
check("без табулатури — один нотоносець, ні TAB, ні цифр", [(toMei(plain).match(/<staffDef /g) ?? []).length, /tab\./.test(toMei(plain))], [1, false])

// ── MusicXML туди й назад ──
const round = (doc: NotaDoc) => importMusicXml(toMusicXml(doc))
const back = round(tech)
check("MusicXML: табулатура — другим нотоносцем, строй, каподастр", [/<staves>2<\/staves>/.test(toMusicXml(tech)), /<sign>TAB<\/sign>/.test(toMusicXml(tech)), /<capo>2<\/capo>/.test(toMusicXml(tech))], [true, true, true])
check("MusicXML назад: табулатура знову під нотами (не другий нотоносець)", back.parts[0].staves, [{ clef: "G8", tab: { tuning: ["E4", "B3", "G3", "D3", "A2", "D2"], capo: 2 } }])
const bev = back.measures.flatMap((m) => m.s[0].v[0]).filter((e): e is NoteEvent => "n" in e)
check("MusicXML назад: струни й лади, H/P, підтяжка, вібрато, P.M., X", [bev[0].strNo, bev[0].fret, bev[0].hopo, bev[2].bend, bev[2].art, bev[4].art, bev[3].head], [[1], [3], true, 2, ["vibrato"], ["palmMute"], "x"])
check("MusicXML назад, лише табулатура", round(G(tech.measures, { tab: { only: true } })).parts[0].staves, [{ clef: "G8", tab: { only: true } }])
check("MusicXML: вібрато — не хвилястою лінією (MuseScore грав би трель)", /wavy-line/.test(toMusicXml(tech)), false)
// Табулатура окремим нотоносцем без пари (інші ноти) — лишається «лише табулатурою».
const lone = foldTabStaves({
  nota: 1,
  meta: { title: "x" },
  parts: [{ id: "P1", name: "Гітара", program: 24, staves: [{ clef: "G8" }, { clef: "G8", tab: { only: true, tuning: ["E4", "B3", "G3", "D3", "A2", "E2"] } }] }],
  measures: [{ time: "4/4", s: [{ v: [[{ d: "1", n: ["C4"] }]] }, { v: [[{ d: "1", n: ["E2"] }]] }] }],
})
check("табулатура без пари лишається окремо; типовий строй не пишеться", lone.parts[0].staves, [{ clef: "G8" }, { clef: "G8", tab: { only: true } }])

// ── Октава гітарних нот і інструмент із назви (власник 30.09: «Ночь в Гранаде» грала голосом «у-у» і октавою вище) ──
const xmlGuitar = (clef: string, program = 54, name = "Guitar") =>
  `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>${name}</part-name><score-instrument id="P1-I1"><instrument-name>Voice Oohs</instrument-name></score-instrument><midi-instrument id="P1-I1"><midi-program>${program}</midi-program></midi-instrument></score-part></part-list>` +
  `<part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>3</beats><beat-type>4</beat-type></time>${clef}</attributes><note><pitch><step>E</step><octave>3</octave></pitch><duration>3</duration><type>half</type><dot/></note></measure></part></score-partwise>`
const gDoc = importMusicXml(xmlGuitar("<clef><sign>G</sign><line>2</line></clef>"))
check("партія «Guitar» з Voice Oohs у файлі — гітара (за назвою)", [gDoc.parts[0].program, gDoc.parts[0].auto], [24, true])
check("«Soprano» з Voice Oohs — лишається голосом", importMusicXml(xmlGuitar("<clef><sign>G</sign><line>2</line></clef>", 54, "Soprano")).parts[0].program, 53)
check("гітара в скрипковому ключі — звучить октавою нижче запису (E3 → E2)", lineSounds(gDoc.parts[0], 24), -1)
const g8 = importMusicXml(xmlGuitar("<clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>"))
check("гітара в ключі з вісімкою — як записано", [g8.parts[0].staves[0].clef, lineSounds(g8.parts[0], 24)], ["G8", 0])
check("«звучить як записано», обране людиною, — як обрано", lineSounds({ program: 24, sounds: 0, soundsSet: true, staves: [{ clef: "G" }] }, 24), 0)
check("ноти з MIDI (concert) — як записано", lineSounds({ program: 24, concert: true, staves: [{ clef: "G" }] }, 24), 0)
check("мелодія хору, яку грає гітара в мікшері, — як і раніше", lineSounds({ program: 53, staves: [{ clef: "G" }] }, 24), 0)
check("MusicXML: гітара в скрипковому ключі пишеться з <transpose> на октаву", /<octave-change>-1<\/octave-change>/.test(toMusicXml(gDoc)), true)
check("нова партія гітари — ключ з вісімкою", clefForProgram(24), "G8")

// ── MuseScore: табулатура окремим нотоносцем (ті самі ноти з <string>/<fret>) — назад до нот ──
const note = (pitch: number, tpc: number, tab?: [number, number]) => `<Chord><durationType>half</durationType><Note><pitch>${pitch}</pitch><tpc>${tpc}</tpc>${tab ? `<fret>${tab[1]}</fret><string>${tab[0]}</string>` : ""}</Note></Chord>`
const staffXml = (id: number, tab: boolean) =>
  `<Staff id="${id}"><Measure><voice><TimeSig><sigN>4</sigN><sigD>4</sigD></TimeSig>${note(69, 17, tab ? [0, 5] : undefined)}${note(62, 16, tab ? [2, 7] : undefined)}</voice></Measure></Staff>`
const mscx =
  `<?xml version="1.0" encoding="UTF-8"?><museScore version="4.20"><Score><Division>480</Division>` +
  `<Part><Staff id="1"><StaffType group="pitched"><name>stdNormal</name></StaffType><defaultClef>G8vb</defaultClef></Staff>` +
  `<Staff id="2"><StaffType group="tablature"><name>tab6StrCommon</name><lines>6</lines></StaffType></Staff>` +
  `<trackName>Guitar</trackName><Instrument><longName>Guitar</longName><StringData><frets>19</frets><string>38</string><string>45</string><string>50</string><string>55</string><string>59</string><string>64</string></StringData><Channel><program value="24"/></Channel></Instrument></Part>` +
  staffXml(1, false) +
  staffXml(2, true) +
  `</Score></museScore>`
const ms = importMscx(mscx)
const msEv = ms.measures[0].s[0].v[0].filter((e): e is NoteEvent => "n" in e)
check("MuseScore: табулатура злилася з нотами (один нотоносець, звук раз), строй Drop D", [ms.parts[0].staves.length, ms.measures[0].s.length, ms.parts[0].staves[0].tab], [1, 1, { tuning: ["E4", "B3", "G3", "D3", "A2", "D2"] }])
check("MuseScore: струна й лад з табулатури (струна з 0 від тонкої)", msEv.map((e) => [e.n[0], e.strNo?.[0], e.fret?.[0]]), [["A4", 1, 5], ["D4", 3, 7]])
const capoIn = (capo: string) => importMscx(mscx.replace("</TimeSig>", `</TimeSig>${capo}`)).parts[0].staves[0].tab?.capo
check(
  "MuseScore: каподастр <Capo> — у табулатурі (лад 2; без <fretPosition> — 1-й; знятий — немає)",
  [capoIn("<Capo><fretPosition>2</fretPosition><text>Capo 2</text></Capo>"), capoIn("<Capo><text>Capo 1</text></Capo>"), capoIn("<Capo><active>0</active><fretPosition>3</fretPosition></Capo>")],
  [2, 1, undefined],
)

// ── Гриф і аккордові схеми (п. 70, режим гітари в редакторі) ──
const db = chordsDb as unknown as Parameters<typeof chordPosition>[0]
check(
  "аплікатура з chords-db: Am, F (баре), H7 = B7, Bb/D — за Bb (баре без 6-ї)",
  ["Am", "F", "H7", "Bb/D"].map((n) => chordPosition(db, n)?.frets.join(",") ?? "—"),
  ["-1,0,2,2,1,0", "1,3,3,2,1,1", "-1,2,1,2,0,2", "-1,1,3,3,3,1"],
)
const fb = G([bar([{ d: "1", n: ["A4"] }])], { tab: { capo: 2 } })
const sel0 = { path: { m: 0, s: 0, v: 0, i: 0 } }
const picked = (string: number, fret: number, midi: number) => {
  const d = setFretPosition(fb, sel0, 0, string, midi).doc.measures[0].s[0].v[0][0] as NoteEvent
  return `${d.n[0]} s${d.strNo?.[0]}`
}
check("гриф: клік — нота звідти й ця струна (каподастр II: 2-га струна, 5-й лад → F#4; 3-тя, 0 → A3)", [picked(2, 5, 59 + 2 + 5), picked(3, 0, 55 + 2)], ["F#4 s2", "A3 s3"])

check(
  "гітарні ноти відкриваються з табулатурою; вимкнена чи не гітара — як є",
  [withGuitarTab(G([bar([q("A4"), { d: "2.", r: true }])])).parts[0].staves[0].tab, withGuitarTab(G([bar([q("A4"), { d: "2.", r: true }])], { tab: { capo: 3 } })).parts[0].staves[0].tab, withGuitarTab(G([bar([q("A4"), { d: "2.", r: true }])], {}, 53)).parts[0].staves[0].tab],
  [{}, { capo: 3 }, undefined],
)

{
  // Набір із грифа: F#4 на 2-й струні (5-й лад при каподастрі II) — там і лишається, хоч є відкрита перша.
  const d = enter(fb, sel0, [pitchOfMidi(66, 0)], { dur: "4", strNo: 2 }).doc
  check("набір із грифа: нота на тій струні, по якій клацнули (F#4 — 2-га струна, 5-й лад)", frets(d)[0], "2/5")
}

{
  // Вид «Ноти»: табулатура схована, а каподастр лишається — від нього й розкладка (A4 → 1-ша струна, 3-й лад).
  const hid = G([bar([{ d: "1", n: ["A4"] }])], { tab: { capo: 2, hidden: true } })
  check("вид «Ноти»: табулатури в рисунку немає, каподастр діє", [/tab\.guitar/.test(toMei(hid)), frets(hid)[0]], [false, "1/3"])
}

check("вид «Ноти» зберігається (setStaffTab не губить hidden)", setStaffTab(G([bar([q("A4"), { d: "2.", r: true }])]), 0, 0, { capo: 2, hidden: true }).parts[0].staves[0].tab, { capo: 2, hidden: true })

{
  // Alt+цифри / Alt+↑↓: A4 при каподастрі II — 1-ша струна, 3-й лад; лад 7 на ній — C#5 (73); на 2-гу — 8-й лад.
  const doc = G([bar([{ d: "1", n: ["A4"] }])], { tab: { capo: 2 } })
  const p = { m: 0, s: 0, v: 0, i: 0 }
  check("Alt+цифри й Alt+↑↓: лад на своїй струні, та сама нота на сусідній", [fretOnString(doc, p, 0, 7), shiftString(doc, p, 0, 1), shiftString(doc, p, 0, -1), fretOnString(doc, p, 0, 30)], [{ string: 1, midi: 73 }, { string: 2, fret: 8 }, null, null])
}

check("Alt+↓ в акорді: на струну, зайняту іншою нотою акорду, — ні", shiftString(G([bar([{ d: "1", n: ["E4", "B3"] }])]), { m: 0, s: 0, v: 0, i: 0 }, 0, 1), null)

{
  // MusicXML <frame>: Am — x02210 (струни від першої: 1→0, 2→1, 3→2, 4→2, 5→0), F — баре на 1-му ладу.
  const d = G([bar([{ d: "2", n: ["A3"], h: "Am" }, { d: "2", n: ["F3"], h: "F" }])])
  const xml = toMusicXml(d, { chordFrame: (n) => chordPosition(db, n) })
  const am = /<harmony[^]*?<\/harmony>/.exec(xml)?.[0] ?? ""
  check(
    "MusicXML: схема акорду <frame> (Am: 1-ша відкрита, 2-га — 1-й лад; F — баре від 6-ї до 1-ї)",
    [/<frame-note><string>1<\/string><fret>0<\/fret><\/frame-note>/.test(am), /<string>2<\/string><fret>1<\/fret>/.test(am), /<string>6<\/string><fret>1<\/fret><barre type="start"\/>/.test(xml), /<string>1<\/string><fret>1<\/fret><barre type="stop"\/>/.test(xml)],
    [true, true, true, true],
  )
}

// ── Guitar Pro: ударні, напрям удару, «мертві» ноти (04.10) ──
// Файл Guitar Pro збираємо самі: alphaTex → модель alphaTab → запис у формат Guitar Pro 7 → наш імпорт.
{
  const at = await import("@coderline/alphatab")
  const { importGuitarPro } = await import("../lib/nota/guitarpro-import")
  const { toMidi, soundLines } = await import("../lib/nota/midi")
  const { parseMidi } = await import("../lib/nota/midi-import")
  const tex = `\\title "Перевірка"
\\tempo 120
\\track "Гітара" \\instrument 30
(0.6 2.5 2.4).4 {bd} (0.6 2.5 2.4).4 {bu} x.5.8 x.5.8 3.6{pm}.4 |
\\track "Ударні" \\instrument percussion
\\articulation defaults
(KickHit HiHatClosed).4 SnareHit.4 (KickHit CrashMediumHit).4 SnareSideStick.4 |
`
  const imp = new at.importer.AlphaTexImporter()
  const settings = new at.Settings()
  imp.initFromString(tex, settings)
  const bytes = new at.exporter.Gp7Exporter().export(imp.readScore(), settings)
  const gp = await importGuitarPro(bytes)
  check("Guitar Pro: доріжка ударних стає партією ударних (раніше пропускалась)", gp.parts.map((p) => [p.name, !!p.kit, p.program, p.staves[0].clef]), [["Гітара", false, 30, "G8"], ["Ударні", true, 0, "perc"]])
  const gtr = gp.measures[0].s[0].v[0] as NoteEvent[]
  check("Guitar Pro: удар униз і вгору (⊓ / V), «мертва» нота (хрестик), приглушення долонею", gtr.map((e) => [e.art ?? null, e.head ?? null]), [[["downBow"], null], [["upBow"], null], [null, "x"], [null, "x"], [["palmMute"], null]])
  const drums = gp.measures[0].s[1].v[0] as NoteEvent[]
  check("Guitar Pro: удари — місця на нотоносці ударних, клавіша ударного там, де на місці їх кілька (креш 2, удар по ободу)", drums.map((e) => [e.n, e.dk ?? null]), [[["E4", "G5"], null], [["C5"], null], [["E4", "B5"], [null, 57]], [["C5"], [37]]])
  const line = soundLines(gp)[0]
  const played = parseMidi(toMidi(gp, { humanize: false }).bytes).notes
  check("звучать ті самі ударні: великий барабан, хет, малий, креш 2, удар по ободу", played.filter((n) => n.channel === 9).sort((a, b) => a.start - b.start || a.key - b.key).map((n) => n.key), [35, 42, 38, 35, 57, 37])
  // Дисторшн v4 має записане приглушення по струнах: «мертві» й приглушені ноти грають на каналі своєї струни
  // (п'ята й шоста) пресетом приглушення, а не на каналі приглушених.
  const dead = played.filter((n) => [line.stringChannels![4], line.stringChannels![5]].includes(n.channel) && n.start >= 960).sort((a, b) => a.start - b.start)
  check("«мертві» ноти — на каналі своєї струни пресетом приглушення, по 70 мс (чверть = 480 тіків, 120 за хвилину: 67 тіків); приглушена долонею — довша", [dead.length, dead.slice(0, 2).map((n) => n.end - n.start), dead[2].end - dead[2].start > 200, played.some((n) => n.channel === line.mutedChannel)], [3, [67, 67], true, false])
}

// ── MIDI: ударні з одного місця нотоносця лишаються собою (04.10) ──
{
  const { importMidi, parseMidi } = await import("../lib/nota/midi-import")
  const { toMidi } = await import("../lib/nota/midi")
  const keys = [36, 38, 42, 46, 57, 37, 53, 55, 52, 40, 49, 51, 59, 44, 35, 41]
  const ev: number[] = []
  for (const k of keys) ev.push(0x00, 0x99, k, 80, 0x83, 0x60, 0x89, k, 0)
  ev.push(0x00, 0xff, 0x2f, 0x00)
  const len = ev.length
  const bytes = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0, 0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255, ...ev])
  const doc = importMidi(bytes, { title: "ударні" })
  const out = parseMidi(toMidi(doc, { humanize: false }).bytes).notes.filter((n) => n.channel === 9).sort((a, b) => a.start - b.start).map((n) => n.key)
  check("MIDI → Nota → MIDI: кожен ударний лишається собою (креш 2 не стає відкритим хетом, «чайна» — бубном)", out, keys)
}

// «Контрабас (щипком)» (32) — без ладів: ні табулатури, ні грифа; бас-гітари — 33–39 (знайдено на уроках 25.11).
check("контрабас щипком — не гітара й не бас-гітара; бас-гітара пальцями — бас; гітара — гітара", [frettedKind(32), frettedKind(33), frettedKind(24)], [null, "bass", "guitar"])

// Номери струн у кружечках у режимі «Ноти» (табулатуру сховано): позиції з табулатури — струна в кожної ноти (Guitar Pro,
// MusicXML з табулатурою) — не малюються (власник 26.11, «Two Candles»: «что это за поломанное отображение нот???»);
// окрема позначка «на такій-то струні» в кількох нотах — малюється.
{
  const circles = (doc: NotaDoc) => (toMei(doc).match(/[\u2460-\u2473]/g) ?? []).length
  const placed = (n: string, str: number, fret: number) => q(n, { strNo: [str], fret: [fret] })
  const tabEverywhere = G([bar([placed("E4", 1, 0), placed("B3", 2, 0), placed("G3", 3, 0), placed("D3", 4, 0)])], { tab: { hidden: true } as StaffDef["tab"] })
  const oneMark = G([bar([q("E4"), q("B3"), q("C4", { strNo: [3], fret: [5] }), q("D4")])], { tab: { hidden: true } as StaffDef["tab"] })
  check("«Ноти» без табулатури: струна в кожної ноти (з табулатури) — кружечків немає; одна позначка — є", [circles(tabEverywhere), circles(oneMark)], [0, 1])
}

// Guitar Pro: голівка в кожної ноти своя — «примарна» (у дужках) чи мертва нота лише на одній струні акорду не робить
// такою весь акорд; такт із самих пауз — одна пауза на весь такт (власник 26.11, «Two Candles»).
{
  const at = await import("@coderline/alphatab")
  const { importGuitarPro } = await import("../lib/nota/guitarpro-import")
  const { toMidi } = await import("../lib/nota/midi")
  const { parseMidi } = await import("../lib/nota/midi-import")
  const { setNoteHead } = await import("../lib/nota/edit")
  const tex = `\\title "Голівки"
\\tempo 120
\\track "Гітара" \\instrument 30
(0.1{g} 2.3).4 (x.6 2.5 2.4).4 (0.1{g} 0.2{g}).4 3.3.4 |
r.4 r.2 r.4 |
`
  const imp = new at.importer.AlphaTexImporter()
  const settings = new at.Settings()
  imp.initFromString(tex, settings)
  const gp = await importGuitarPro(new at.exporter.Gp7Exporter().export(imp.readScore(), settings))
  const evs = gp.measures[0].s[0].v[0] as NoteEvent[]
  // Голівка кожної ноти (· — звичайна), за абеткою — порядок нот в акорді тут не важить.
  const look = (e: NoteEvent) => e.n.map((_, k) => e.heads?.[k] ?? e.head ?? "·").sort().join(" ")
  check("Guitar Pro: дужки й хрестик — лише в тієї ноти акорду, де вони записані; однакові в усіх — голівка акорду", evs.map((e) => [look(e), !!e.head, !!e.heads]), [["paren ·", false, true], ["x · ·", false, true], ["paren paren", true, false], ["·", false, false]])
  check("Guitar Pro: такт із самих пауз («чверть, половинна, чверть») — одна пауза на весь такт", gp.measures[1].s[0].v, [[{ d: "m", r: true }]])
  // «Ноти» — табулатуру сховано (як на знімку власника).
  const notesOnly: NotaDoc = { ...gp, parts: gp.parts.map((p) => ({ ...p, staves: p.staves.map((st) => (st.tab ? { ...st, tab: { ...st.tab, hidden: true } } : st)) })) }
  const mei = toMei(notesOnly)
  check("ноти: у дужках — три голівки (одна з акорду й дві з «примарного» акорду), хрестиком — одна", [(mei.match(/head\.mod="paren"/g) ?? []).length, (mei.match(/head\.shape="x"/g) ?? []).length], [3, 1])
  // Звук: «примарна» нота акорду — тихіша за сусідню на 15; мертва — глухий короткий удар (70 мс), сусіди — звичайні.
  const played = parseMidi(toMidi(gp, { humanize: false }).bytes).notes
  const first = played.filter((n) => n.start === 0).map((n) => n.velocity).sort((a, b) => b - a)
  // Акорд гітари звучить ударом по струнах — ноти починаються з невеликим розкидом.
  const second = played.filter((n) => n.start >= 480 && n.start < 540).map((n) => n.end - n.start).sort((a, b) => a - b)
  check("звук: «примарна» нота акорду тихіша за сусідню на 15; мертва нота акорду — 70 мс (67 тіків), решта — звичайні", [first.length, first[0] - first[1], second.length, second[0], second[1] > 200], [2, 15, 3, 67, true])
  // Команда меню — для всього акорду: голівки окремих нот стираються.
  const cmd = setNoteHead(gp, { path: { m: 0, s: 0, v: 0, i: 0 } }, "paren").doc.measures[0].s[0].v[0][0] as NoteEvent
  check("«Примарна нота» з меню — на весь акорд, окремі голівки стерто", [cmd.head, cmd.heads ?? null], ["paren", null])
}

if (failed) {
  console.log(`Помилок: ${failed}`)
  process.exit(1)
}
console.log("Усе гаразд.")
