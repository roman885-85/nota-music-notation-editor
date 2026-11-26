// Перевірка правок Nota (lib/nota/edit.ts): npx tsx scripts/check-nota-edit.mts
// Кожна перевірка — маленька партитура, дія і очікуваний запис тактів.
import * as E from "../lib/nota/edit"
import { lyricSyllables, syllabify } from "../lib/nota/syllables"
import { verseText, setVerseText, lyricVoices, verseCount } from "../lib/nota/lyrics"
import { repairVerses, repairSyllables, buildLexicon, syllableKind, brokenSyllables } from "../lib/nota/lyrics-repair"
import { repairBars, spellKey } from "../lib/nota/bar-repair"
import { repairStored } from "../lib/nota/stored-repair"
import { postProcess } from "../lib/nota/omr-post"
import { transposeBySemitones, transposeChord, parseInterval } from "../lib/nota/transpose"
import { toMei } from "../lib/nota/mei"
import { toMusicXml } from "../lib/nota/musicxml-export"
import { importMusicXml } from "../lib/nota/musicxml-import"
import { importMei } from "../lib/nota/mei-import"
import { importAbc, importAbcMapped } from "../lib/nota/abc-import"
import { importNwcText } from "../lib/nota/nwc-import"
import { importMscx } from "../lib/nota/musescore-import"
import { toMidi } from "../lib/nota/midi"
import { chooseInstruments, fitInstrumentRange, songMelodyInstrument } from "../lib/nota/auto-instruments"
import type { NotaDoc, NotaEvent, NotaMeasure } from "../lib/nota/types"

let failed = 0
function check(name: string, got: unknown, want: unknown) {
  const g = typeof got === "string" ? got : JSON.stringify(got)
  const w = typeof want === "string" ? want : JSON.stringify(want)
  if (g === w) console.log(`✓ ${name}`)
  else {
    failed++
    console.log(`✗ ${name}\n    є:    ${g}\n    треба: ${w}`)
  }
}

/** Такти одного голосу коротко: «C4/4 D4/8 r/8 | …». */
function show(doc: NotaDoc, s = 0, v = 0): string {
  const ev = (e: NotaEvent): string => {
    if ("tup" in e) return `[${e.e.map(ev).join(" ")}]`
    if ("r" in e) return `${e.hide ? "h" : "r"}/${e.d}`
    return `${e.n.join("+")}/${e.d}${e.l ? `«${e.l.join("|")}»` : ""}`
  }
  return doc.measures.map((m) => (m.s[s]?.v[v] ?? []).map(ev).join(" ")).join(" | ")
}

const P = (m: number, i: number, s = 0, v = 0) => ({ path: { m, s, v, i } })

// Набір нот
let d = E.newScore({ template: "melody", measures: 2, time: "4/4" })
let r = E.enterStep(d, P(0, 0), 0, { dur: "4" })
r = E.enterStep(r.doc, r.sel!, 1, { dur: "8" })
r = E.enterStep(r.doc, r.sel!, 2, { dur: "8" })
check("набір: до ре мі", show(r.doc), "C5/4 D5/8 E5/8 r/2 | r/m")
check("курсор після набору", r.sel!.path, { m: 0, s: 0, v: 0, i: 3 })
r = E.enterStep(r.doc, r.sel!, 4, { dur: "2." })
check("нота через риску — під лігою", show(r.doc), "C5/4 D5/8 E5/8 G5~/2 | G5/4 r/4 r/2")
check("курсор у наступному такті", r.sel!.path, { m: 1, s: 0, v: 0, i: 1 })
r = E.enterStep(r.doc, r.sel!, 4, { dur: "1" })
check("ціла через риску — новий такт сам", show(r.doc), "C5/4 D5/8 E5/8 G5~/2 | G5/4 G5~/2. | G5/4 r/4 r/2")
r = E.enterStep(r.doc, r.sel!, 0, { dur: "2." })
check("курсор за кінцем", r.sel!.after, true)
r = E.enterStep(r.doc, r.sel!, 0, { dur: "4" })
check("за останнім тактом додається новий", [r.doc.measures.length, show(r.doc).split(" | ")[3]], [4, "C6/4 r/4 r/2"])

// Тривалість, крапка, пауза
d = E.newScore({ template: "melody", measures: 1 })
r = E.enter(d, P(0, 0), [{ step: 0, alter: 0, octave: 4 }], { dur: "4" })
r = E.enter(r.doc, r.sel!, [{ step: 1, alter: 0, octave: 4 }], { dur: "4" })
r = E.enter(r.doc, r.sel!, [{ step: 2, alter: 0, octave: 4 }], { dur: "4" })
r = E.enter(r.doc, r.sel!, [{ step: 3, alter: 0, octave: 4 }], { dur: "4" })
check("чотири чверті", show(r.doc), "C4/4 D4/4 E4/4 F4/4")
let x = E.setDuration(r.doc, P(0, 0), "2")
check("довша тривалість з'їдає наступну", show(x.doc), "C4/2 E4/4 F4/4")
x = E.setDuration(r.doc, P(0, 1), "8")
check("коротша — доповнюється паузою", show(x.doc), "C4/4 D4/8 r/8 E4/4 F4/4")
x = E.toggleDot(r.doc, P(0, 0))
check("крапка (хвіст наступної — пауза)", show(x.doc), "C4/4. r/8 E4/4 F4/4")
x = E.remove(r.doc, P(0, 2))
check("видалення → пауза", show(x.doc), "C4/4 D4/4 r/4 F4/4")
x = E.semitone(r.doc, P(0, 0), 1)
check("півтон вгору: до → до♯", show(x.doc), "C#4/4 D4/4 E4/4 F4/4")
x = E.semitone(x.doc, P(0, 0), 1)
check("до♯ → ре", show(x.doc), "D4/4 D4/4 E4/4 F4/4")
x = E.semitone(r.doc, P(0, 3), -1)
check("фа → мі", show(x.doc), "C4/4 D4/4 E4/4 E4/4")
x = E.diatonic(r.doc, P(0, 0), 2)
check("на терцію по гамі", show(x.doc), "E4/4 D4/4 E4/4 F4/4")
x = E.addInterval(r.doc, P(0, 0), 3)
x = E.addInterval(x.doc, P(0, 0), 3)
check("акорд терціями", show(x.doc), "C4+E4+G4/4 D4/4 E4/4 F4/4")
x = E.remove(x.doc, { path: { m: 0, s: 0, v: 0, i: 0 }, note: 1 })
check("видалити ноту акорду", show(x.doc), "C4+G4/4 D4/4 E4/4 F4/4")
x = E.makeTuplet(r.doc, P(0, 1))
check("тріоль", show(x.doc), "C4/4 [D4/8 r/8 r/8] E4/4 F4/4")

// Слова
x = E.fillLyrics(r.doc, P(0, 0).path, 0, "Слава Богу")
check("слова по нотах", show(x.doc), "C4/4«Сла-» D4/4«ва» E4/4«Бо-» F4/4«гу»")
x = E.fillLyrics(r.doc, P(0, 0).path, 0, "Сла-ва _ Бо-гу")
check("розспів «_»", show(x.doc), "C4/4«Сла-» D4/4«ва_» E4/4«_» F4/4«Бо-»")
check("склади", ["Христос", "Господи", "Іісус", "серце", "Божий", "сильний", "п'ять", "воскрес", "Милості", "сонце", "Алилуя"].map((w) => syllabify(w).join("-")), [
  "Хри-стос",
  "Го-спо-ди",
  "І-і-сус",
  "сер-це",
  "Бо-жий",
  "силь-ний",
  "п'ять",
  "во-скрес",
  "Ми-ло-сті",
  "сон-це",
  "А-ли-лу-я",
])
check("склади тексту", lyricSyllables("Святий Бог, свя-тий кріпкий"), ["Свя-", "тий", "Бог,", "свя-", "тий", "крі-", "пкий"])
check("склади з «ь» перед голосною", ["пенье", "благословенье", "семья", "любовью", "сильный", "объявил"].map((w) => syllabify(w).join("-")), [
  "пе-нье",
  "бла-го-сло-ве-нье",
  "се-мья",
  "лю-бо-вью",
  "силь-ный",
  "о-бъя-вил",
])

// Слова куплетами цілком
{
  let v = E.fillLyrics(r.doc, P(0, 0).path, 0, "Сла-ва _ Бо-гу").doc
  check("текст куплету з нот (слово обірвалось — дефіс лишається)", verseText(v, 0, 0, 0), "Сла-ва _ Бо-")
  v = setVerseText(v, 0, 0, 0, "Свя-тий _ Бо-же").doc
  check("текст куплету назад у ноти", show(v), "C4/4«Свя-» D4/4«тий_» E4/4«_» F4/4«Бо-»")
  v = setVerseText(v, 0, 0, 1, "А-_-мінь * так").doc
  check("розспів і пропуск усередині слова", [verseText(v, 0, 0, 1), show(v)], ["А-_-мінь", "C4/4«Свя-|А-» D4/4«тий_|_» E4/4«_|мінь» F4/4«Бо-»"])
  check("голоси зі словами", lyricVoices(v).map((x) => `${x.staff}:${x.voice}`), ["0:0"])
}

// Такти й розмір
x = { doc: E.setTime(r.doc, 0, "3/4"), sel: null }
check("зміна розміру переставляє ноти", show(x.doc), "C4/4 D4/4 E4/4 | F4/4 r/4 r/4")
x = { doc: E.insertMeasures(r.doc, 1, 1), sel: null }
check("вставити такт", show(x.doc), "C4/4 D4/4 E4/4 F4/4 | r/m")
x = { doc: E.deleteMeasures(x.doc, 0, 0), sel: null }
check("видалити такт (розмір лишається)", [show(x.doc), x.doc.measures[0].time], ["r/m", "4/4"])
let two = E.setTime(r.doc, 0, "2/4")
two = E.setTime(two, 0, "4/4")
check("розмір туди й назад", show(two), "C4/4 D4/4 E4/4 F4/4")

// Другий голос
x = E.addVoice(r.doc, 0, 0)
x = E.enter(x.doc, x.sel!, [{ step: 0, alter: 0, octave: 3 }], { dur: "2" })
check("другий голос", show(x.doc, 0, 1), "C3/2 h/2")
// Голос, доданий не туди, — прибрати (кнопка «− голос», меню правою кнопкою); раніше — лише відміною (уроки 25.11).
{
  const gone = E.removeVoice(x.doc, 0, 0, 1)
  const pair = E.insertMeasures(r.doc, 1, 1)
  const two = E.addVoice(E.addVoice(pair, 0, 0).doc, 1, 0).doc
  const both = E.removeVoice(two, 0, 0, 1, 1).doc
  check("прибрати другий голос: у такті — один голос, перший незмінний; перший голос не прибирається; два такти разом", [gone.doc.measures[0].s[0].v.length, show(gone.doc), E.removeVoice(x.doc, 0, 0, 0).doc === x.doc, two.measures.map((m) => m.s[0].v.length).join(","), both.measures.map((m) => m.s[0].v.length).join(",")], [1, show(r.doc), true, "2,2", "1,1"])
}

// Відміна
let h = E.historyOf(r.doc)
h = E.commit(h, E.remove(h.present.doc, P(0, 0)))
h = E.commit(h, E.remove(h.present.doc, P(0, 1)))
check("дві правки", show(h.present.doc), "r/4 r/4 E4/4 F4/4")
h = E.undo(h)
check("відміна", show(h.present.doc), "r/4 D4/4 E4/4 F4/4")
h = E.redo(h)
check("повтор", show(h.present.doc), "r/4 r/4 E4/4 F4/4")

// Копіювання
const clip = E.copyEvents(r.doc, P(0, 0).path, P(0, 1).path)
x = E.paste(r.doc, P(0, 2), clip)
check("вставити дві ноти", show(x.doc), "C4/4 D4/4 C4/4 D4/4")

// Транспонування акордів
const iv = parseInterval("M2")!
// Запис букв — англійський за будь-якого показу: «B» — сі (у нотах сайту з показом «H» так записано B7 у мі-мінорі),
// «Bb» — сі-бемоль, «H» — теж сі. Раніше в нотах із показом «H» «B» транспонувалось як сі-бемоль (B + тон = C).
check("акорди: H-нотація", ["Am", "H7", "B", "Bb", "F#m/C#"].map((c) => transposeChord(c, iv, "H")), ["Bm", "C#7", "C#", "C", "G#m/D#"])
// Кілька акордів в одному записі («A7 Dm» — гармонія міняється під час довгої ноти): транспонується кожен.
// Раніше мінявся лише перший («A7 Dm» на тон угору ставало «B7 Dm»).
check("акорди: два в одному записі транспонуються обидва", transposeChord("A7 Dm/F", iv, "B"), "B7 Em/G")
// Буквений акорд над паузою (гармонія міняється, коли мелодія мовчить): редактор, рисунок, транспонування,
// MusicXML і MEI туди й назад. Раніше акорд міг стояти лише біля ноти: сканер переносив його на наступну ноту,
// читання MusicXML і MEI — губило.
{
  const base = {
    nota: 1,
    meta: { title: "т" },
    parts: [{ id: "P1", name: "Голос", staves: [{ clef: "G" }] }],
    measures: [
      { key: 0, time: "4/4", s: [{ v: [[{ d: "4", r: true, h: "Am" }, { d: "4", n: ["C5"], h: "F G7" }, { d: "2", n: ["D5"] }]] }] },
      { s: [{ v: [[{ d: "m", r: true, h: "A7" }]] }] },
    ],
  } as unknown as NotaDoc
  const hs = (d: NotaDoc) => d.measures.map((m) => m.s[0].v[0].map((e) => ("tup" in e ? "" : (e.h ?? "-"))).join("|")).join(" / ")
  const mei = toMei(base)
  check("акорд над паузою: у рисунку три написи, над паузою на весь такт — з початку такту", [(mei.match(/<harm /g) ?? []).length, /<harm [^>]*tstamp="1"[^>]*>A7</.test(mei)], [3, true])
  check("акорд над паузою транспонується (і обидва акорди над однією нотою)", hs(transposeBySemitones(base, 2)), "Bm|G A7|- / B7")
  check("акорд над паузою: MusicXML туди й назад", hs(importMusicXml(toMusicXml(base))), "Am|F G7|- / A7")
  check("акорд над паузою: MEI туди й назад", hs(importMei(mei)), "Am|F G7|- / A7")
  const set = E.setChordSymbol(base, { path: { m: 0, s: 0, v: 0, i: 0 } } as never, "Dm")
  check("редактор ставить акорд над паузою", hs(set.doc), "Dm|F G7|- / A7")
}
const up = transposeBySemitones(r.doc, 1)
check("на півтон вгору від до мажору — ре♭ мажор", [up.measures[0].key, show(up)], [-5, "Db4/4 Eb4/4 F4/4 Gb4/4"])

// Знаки нотного письма з інспектора: тремоло, педаль, 8va, глісандо, прикраси.
x = E.setTremolo(r.doc, P(0, 0), 2)
x = E.setPedal(x.doc, P(0, 0), "d")
x = E.setOttava(x.doc, P(0, 1), 1)
x = E.toggleGliss(x.doc, P(0, 1))
x = E.toggleArticulation(x.doc, P(0, 2), "trill")
x = E.setPedal(x.doc, P(0, 3), "u")
const marked = x.doc.measures[0].s[0].v[0] as (NotaEvent & { trem?: number; gl?: boolean })[]
check("тремоло, педаль, 8va, глісандо, трель", [marked[0].trem, marked[0].ped, marked[1].ott, marked[1].gl, marked[2].art, marked[3].ped], [2, "d", 1, true, ["trill"], "u"])
const mei = toMei(x.doc)
check("знаки видно в MEI", ['stem.mod="2slash"', "<pedal", "<octave", "<gliss", "<trill"].map((k) => mei.includes(k)), [true, true, true, true, true])
x = E.setTremolo(x.doc, P(0, 0), 2)
x = E.setOttava(x.doc, P(0, 1), 1)
x = E.toggleGliss(x.doc, P(0, 1))
const cleared = x.doc.measures[0].s[0].v[0] as (NotaEvent & { trem?: number; gl?: boolean })[]
check("той самий знак ще раз — прибрано", [cleared[0].trem, cleared[1].ott, cleared[1].gl], [undefined, undefined, undefined])
check("MusicXML зі знаками туди й назад", JSON.stringify(importMusicXml(toMusicXml(E.setTremolo(E.setOttava(r.doc, P(0, 1), 1).doc, P(0, 0), 3).doc)).measures[0].s[0].v[0].map((e) => [(e as { trem?: number }).trem ?? 0, e.ott ?? 0])), JSON.stringify([[3, 0], [0, 1], [0, 0], [0, 0]]))

// Усе, що наробили, малюється, звучить і вивантажується.
const big = E.fillLyrics(E.addVoice(r.doc, 0, 0).doc, P(0, 0).path, 0, "А-мінь а-мінь").doc
check("MEI", toMei(big).includes("<syl"), true)
check("MusicXML туди й назад", show(importMusicXml(toMusicXml(big))), show(big))
check("MIDI", toMidi(big).bytes.length > 50, true)

// Інструменти за змістом (журнал, п. 59): не завжди хор.
{
  const staff = (clef: string, lyrics: boolean, pitch = clef === "F" ? "C3" : "C5") =>
    Array.from({ length: 12 }, (_, k) => ({ d: "4", n: [pitch], ...(lyrics ? { l: [`сло${k}-`] } : {}) }))
  const docOf = (parts: { name?: string; clefs: string[]; lyrics: boolean[]; program?: number; auto?: boolean }[], title = "Твір") => {
    const measures = [0, 1, 2].map((mi) => ({
      s: parts.flatMap((p) => p.clefs.map((c, k) => ({ v: [staff(c, p.lyrics[k] ?? false).slice(mi * 4, mi * 4 + 4)] }))),
    }))
    return {
      nota: 1,
      meta: { title },
      parts: parts.map((p, i) => ({ id: `P${i}`, name: p.name ?? "", staves: p.clefs.map((c) => ({ clef: c })), ...(p.program !== undefined ? { program: p.program } : {}), ...(p.auto !== undefined ? { auto: p.auto } : {}) })),
      measures,
    } as unknown as NotaDoc
  }
  const progs = (d: NotaDoc) => chooseInstruments(d).doc.parts.map((p) => p.program)
  check("гімн: слова під верхнім, нижній (басовий) без слів — обидва хор", progs(docOf([{ clefs: ["G"], lyrics: [true], program: 53 }, { clefs: ["F"], lyrics: [false], program: 53 }])), [53, 53])
  check("скрипковий і басовий без слів — фортепіано", progs(docOf([{ clefs: ["G"], lyrics: [false], program: 53 }, { clefs: ["F"], lyrics: [false], program: 53 }])), [0, 0])
  check("одна мелодія без слів — флейта", progs(docOf([{ clefs: ["G"], lyrics: [false], program: 53 }])), [73])
  check("голос і фортепіано (два нотоносці) — хор і фортепіано", progs(docOf([{ clefs: ["G"], lyrics: [true], program: 53 }, { clefs: ["G", "F"], lyrics: [false, false], program: 53 }])), [53, 0])
  check("підпис «Скрипка» без слів — скрипка", progs(docOf([{ name: "Скрипка", clefs: ["G"], lyrics: [false], program: 53 }])), [40])
  check("«Альт» у творі зі словами — голос, без слів — альт", [progs(docOf([{ name: "Альт", clefs: ["G"], lyrics: [true], program: 53 }]))[0], progs(docOf([{ name: "Альт", clefs: ["G"], lyrics: [false], program: 53 }]))[0]], [53, 41])
  check("органний твір за назвою — орган", chooseInstruments(docOf([{ clefs: ["G", "F"], lyrics: [false, false], program: 53 }], "Органна прелюдія")).doc.parts.map((p) => p.program), [19])
  check("вибране людиною не чіпається", progs(docOf([{ clefs: ["G"], lyrics: [false], program: 53, auto: false }])), [53])
  const song = songMelodyInstrument(docOf([{ name: "Acoustic Bass", clefs: ["G"], lyrics: [false], program: 82 }, { name: "Grand Piano", clefs: ["G"], lyrics: [true], program: 0 }]))
  check("пісня з караоке: флейтою — мелодія (каліопа), фортепіано лишається", song.doc.parts.map((p) => p.program), [73, 0])
  // Інструмент не по діапазону (04.10): «туба» з мелодією пісні (до1…фа2) — не туба.
  const line = (pitches: string[]) => [0, 1, 2].map((mi) => pitches.slice(mi * 4, mi * 4 + 4).map((x) => ({ d: "4", n: [x] })))
  const ranged = (parts: { name: string; program: number; pitches: string[]; auto?: boolean }[]) =>
    ({
      nota: 1,
      meta: { title: "Твір" },
      parts: parts.map((p, i) => ({ id: `P${i}`, name: p.name, program: p.program, staves: [{ clef: "G" }], ...(p.auto !== undefined ? { auto: p.auto } : {}) })),
      measures: [0, 1, 2].map((mi) => ({ s: parts.map((p) => ({ v: [line(p.pitches)[mi]] })) })),
    }) as unknown as NotaDoc
  const HIGH = ["C4", "E4", "G4", "C5", "E5", "F5", "D5", "B4", "A4", "G4", "F4", "E4"]
  const LOW = ["F1", "A1", "C2", "F2", "A2", "C3", "E3", "F3", "D3", "C3", "A2", "F2"]
  const PIANO = ["C4", "E4", "G4", "C4", "E4", "G4", "C4", "E4", "G4", "C4", "E4", "G4"]
  const fit = (d: NotaDoc) => fitInstrumentRange(d).doc.parts.map((p) => [p.program, p.name])
  check("туба з мелодією пісні (до1…фа2) і фортепіано — флейта, з підписом «Флейта»", fit(ranged([{ name: "Туба", program: 58, pitches: HIGH }, { name: "Фортепіано", program: 0, pitches: PIANO }])), [[73, "Флейта"], [0, "Фортепіано"]])
  check("«Труба В» з програмою туби й нотами труби — труба, підпис лишається", fit(ranged([{ name: "Труба В", program: 58, pitches: HIGH }, { name: "Тромбон", program: 57, pitches: LOW }])), [[56, "Труба В"], [57, "Тромбон"]])
  check("туба високо без фортепіано й без іншого підпису — валторна", fit(ranged([{ name: "Tuba", program: 58, pitches: HIGH }, { name: "Тромбон", program: 57, pitches: LOW }]))[0], [60, "Валторна"])
  check("туба у своєму діапазоні (фа контроктави…фа малої) — лишається тубою", fit(ranged([{ name: "Туба", program: 58, pitches: LOW }, { name: "Фортепіано", program: 0, pitches: PIANO }]))[0], [58, "Туба"])
  check("тубу, вибрану людиною, не чіпаємо навіть із високими нотами", fit(ranged([{ name: "Туба", program: 58, pitches: HIGH, auto: false }, { name: "Фортепіано", program: 0, pitches: PIANO }]))[0], [58, "Туба"])
  check("у журнал — що й чому", fitInstrumentRange(ranged([{ name: "Туба", program: 58, pitches: HIGH }, { name: "Фортепіано", program: 0, pitches: PIANO }])).changes, ["партія 1 («Туба»): туба не грає так високо (до 77, вище фа1 — 67 % нот) — флейта"])
  const human = E.setPart(docOf([{ clefs: ["G"], lyrics: [false], program: 53, auto: true }]), 0, { program: 71 })
  check("зміна інструмента в редакторі — вибір людини (auto: false)", [human.parts[0].program, human.parts[0].auto], [71, false])
}

// Нова партитура — хор
const choir = E.newScore({ template: "choir", measures: 4, key: -1, time: "3/4" })
check("хор: два нотоносці по два голоси", [choir.parts.length, choir.measures[0].s.map((s) => s.v.length)], [2, [2, 2]])

// Куплети-сміття з розпізнавання (lib/nota/lyrics-repair.ts, lib/nota/omr-post.ts)
const tune = (bars: number, staves = 1): NotaDoc => ({
  nota: 1,
  meta: { title: "Проба" },
  parts: [{ id: "P1", name: "", staves: Array.from({ length: staves }, () => ({ clef: "G" as const })) }],
  measures: Array.from({ length: bars }, (_, i) => ({
    ...(i ? {} : { time: "4/4" }),
    s: Array.from({ length: staves }, () => ({ v: [["C4", "D4", "E4", "F4"].map((p) => ({ n: [p], d: "4" }))] })),
  })),
})
const sing = (doc: NotaDoc, verse: number, text: string, m = 0, hyphenate = true) => E.fillLyrics(doc, P(m, 0).path, verse, text, hyphenate).doc
const verses = (doc: NotaDoc) => Array.from({ length: verseCount(doc, 0, 0) }, (_, k) => verseText(doc, 0, 0, k))
const hymn = "Лю-блю, Спа-си-тель, в Кни-ге див-ной сло-ва Тво-и чи-тать всег-да"
const hymn2 = "И ны-не, Спа-си-тель, в Кни-ге див-ной сло-ва Тво-и чи-тать всег-да"
let junkDoc = sing(tune(8), 0, hymn)
junkDoc = sing(junkDoc, 1, "J J ) ) J", 1) // головки нот, прочитані як слова
junkDoc = sing(junkDoc, 2, "да-", 5) // уривок: один склад на всю пʼєсу
junkDoc = sing(junkDoc, 3, hymn2)
let fixedVerses = repairVerses(junkDoc, { recognized: true })
check("розпізнане: рядок знаків і уривок геть, куплети перенумеровано", verses(fixedVerses.doc), [verses(sing(tune(8), 0, hymn))[0], verses(sing(tune(8), 0, hymn2))[0]])
check("прибраний уривок — у журналі", fixedVerses.changes.some((c) => c.includes("«да»")), true)
fixedVerses = repairVerses(sing(sing(tune(8), 0, hymn), 1, "A-men", 7), {})
check("точне джерело: короткий куплет «A-men» лишається", verses(fixedVerses.doc)[1], "A-men")
// Англійський гімн на чотири нотоносці: слова односкладові, дефісів мало — раніше
// такі куплети йшли геть як «написи сторінки» («The First Noel», «Were You There?»).
const english = ["Were you there when they cru-ci-fied my Lord", "Were you there when they nailed Him to the tree", "Were you there when they laid Him in the tomb"]
const hymnDoc = english.reduce((d, t, k) => sing(d, k, t, 0, false), tune(8, 4))
check("ABC: справжні куплети не прибираються", verses(postProcess(hymnDoc, {}, { changes: [] })).length, 3)
// Пісня з розпізнавання: рядок, якого немає в пісеннику, — геть; «‖: :‖» складами не стають.
let songDoc = sing(tune(8), 0, "Ах Ти-ха-я ночь, див-на-я ночь, всё сни-мо")
songDoc = sing(songDoc, 1, "Сло-ва и му-зы-ка Ива-но-ва из-да-тель-ство Ки-ев")
const songOut = postProcess(songDoc, { recognized: true, lyrics: [{ label: "1", kind: "verse", text: "‖: Ти-ха-я ночь, див-на-я ночь, :‖ всё спит кру-гом" }] }, { changes: [] })
check("пісня: лише рядок із пісенника, без знаків повтору", [verses(songOut).length, verses(songOut)[0].includes("‖")], [1, false])

// Уривок зі справжніх слів лишається на місці (людині), без слів — геть; дубль під тими самими нотами — геть.
const lex = buildLexicon([
  { doc: sing(tune(8), 0, "Ес-ли Ан-гел сам сле-тит с не-бес, хра-ни ме-ня, жизнь мо-я"), source: "a.kar" },
  { doc: sing(tune(8), 0, "Хра-ни ме-ня, Гос-по-ди, жизнь мо-я, ес-ли сам"), source: "b.kar" },
])
let fragDoc = sing(tune(8), 0, hymn)
fragDoc = sing(fragDoc, 1, "Ес-ли сам", 2)
fragDoc = sing(fragDoc, 2, "бо- вью", 5)
fragDoc = sing(fragDoc, 3, hymn2)
const fragOut = repairVerses(fragDoc, { recognized: true, lexicon: lex })
check("уривок зі словника лишається, без слів — геть", [verses(fragOut.doc).length, verses(fragOut.doc)[1], fragOut.left.length > 0], [3, "Ес-ли сам", true])
check("без словника — уривок схожих на слова теж лишається", verses(repairVerses(fragDoc, { recognized: true }).doc).length, 4)
const dupDoc = sing(sing(sing(tune(8), 0, hymn), 1, hymn2), 2, "Лю-блю,")
check("дубль рядка під тими самими нотами — геть", verses(repairVerses(dupDoc, { recognized: true }).doc).length, 2)
check("keepGaps: пропуск не ховається", repairVerses(sing(sing(tune(8), 0, hymn), 2, hymn2), { recognized: true, keepGaps: true }).doc.measures[0].s[0].v[0][0].l?.length, 3)

// Склади: латиниця — лише коли виходить склад зі словника; хвіст — лише коли виходить слово з нього.
const oneVerse = (text: string) => sing(tune(4), 0, text, 0, false)
const latin = repairSyllables(oneVerse("Hex- xpa- ни ме- ня, Гос- по- ди"), { source: "omr", lexicon: lex })
check("латиниця: «xpa-» → «хра-», «Hex-» лишається", [verses(latin.doc)[0], latin.left.length], ["Hex-хра-ни ме-ня, Гос-по-ди", 1])
check("без словника: «Hpo-» (нро) не міняється", verses(repairSyllables(oneVerse("Hpo- ни"), { source: "omr" }).doc)[0], "Hpo-ни")
const tail = repairSyllables(oneVerse("жи- нь жиз- нь мо- я"), { source: "midi", lexicon: lex })
check("хвіст: «жиз- нь» → «жизнь», одруківка «жи- нь» — людині", [tail.changes, tail.left.some((l) => l.includes("жинь"))], [["такт 1, куплет 1: «жиз- нь» → «жизнь_ _» з розспівом"], true])
check(
  "склад-слово: «в» — слово, «в.», «В-», «=в», «'J» — ні",
  ["в", "в.", "В-", "=в", "'J"].map((s) => syllableKind(s, { cyrillic: s !== "'J" })),
  ["слово", "без-голосної", "без-голосної", "без-голосної", "без-голосної"],
)
check("обірване слово в кінці куплету", brokenSyllables(oneVerse("хо- ро- шо-")).map((b) => b.kind), ["обірваний"])

// Такти: розміри-уламки — лише в караоке; явний лад не перекривається; вступні тони дієзом.
const bars = (list: { time?: string; pickup?: boolean; ev: NotaEvent[] }[], key = 0, mode?: "major" | "minor"): NotaDoc => ({
  nota: 1,
  meta: { title: "Такти" },
  parts: [{ id: "P1", name: "", staves: [{ clef: "G" }] }],
  measures: list.map((m, i) => ({ ...(i ? {} : { key, ...(mode ? { mode } : {}) }), ...(m.time ? { time: m.time } : {}), ...(m.pickup ? { pickup: true } : {}), s: [{ v: [m.ev] }] })),
})
const q = (p: string): NotaEvent => ({ n: [p], d: "4" })
const meters = bars([
  { time: "4/4", ev: [q("C4"), q("D4"), q("E4"), q("F4")] },
  { time: "3/4", ev: [q("G4"), q("A4"), q("G4")] },
  { time: "1/4", ev: [q("C4")] },
  { time: "4/4", ev: [q("C4"), q("D4"), q("E4"), q("F4")] },
  { ev: [q("C4"), q("D4"), q("E4"), q("F4")] },
])
const meterText = (d: NotaDoc) => d.measures.map((m) => m.time ?? (m.pickup ? "~" : "")).join(" ")
check("MIDI з нотної програми: зміни розміру лишаються", meterText(repairBars(meters, { source: "midi" }).doc), "4/4 3/4 1/4 4/4 ")
check("караоке: «3/4, 1/4» посеред 4/4 — неповні такти", meterText(repairBars(meters, { source: "midi", karaoke: true }).doc), "4/4 ~ ~  ")
const flats = Array.from({ length: 6 }, () => ({ ev: [q("Bb4"), q("Eb4"), q("Bb4"), q("F4")] }))
check("явний ля мінор (0 знаків, minor) не перекривається", repairBars(bars(flats, 0, "minor"), { source: "midi" }).doc.measures[0].key, 0)
check("вгадана тональність: 2♭", repairBars(bars(flats), { source: "midi" }).doc.measures[0].key, -2)
check(
  "вступні тони дієзом: F# у соль мінорі, C# у фа мажорі, Bb у до мажорі, E# у фа-дієз мінорі",
  [spellKey(66, -2, "minor"), spellKey(61, -1), spellKey(70, 0), spellKey(65, 3, "minor"), spellKey(65, 3)],
  ["F#4", "C#4", "Bb4", "E#4", "F4"],
)
const insert = bars([{ time: "4/4", ev: [q("C4"), q("D4"), q("E4"), q("F4")] }, { pickup: true, ev: [{ d: "m", r: true }] }, { ev: [q("C4"), q("D4"), q("E4"), q("F4")] }])
check("тиша між куплетами — коротка пауза, а не цілий такт", show(repairBars(insert, { source: "midi" }).doc).split(" | ")[1], "r/4")
const lostNote = bars([{ time: "4/4", ev: [q("C4"), q("D4"), { tup: [3, 2], e: [{ n: ["E4"], d: "8" }] }] }, { ev: [q("C4"), q("D4"), q("E4"), q("F4")] }])
const lostOut = repairBars(lostNote, { source: "omr" })
check("розпізнане: такт, де загублено ноту, — людині, без видимих пауз", [show(lostOut.doc) === show(lostNote), lostOut.left.length], [true, 1])

// Уся доводка збереженого: другий прогін нічого не міняє.
const stored = repairStored(junkDoc, { source: "omr", lexicon: lex })
check("доводка збереженого: повторний прогін без змін", [stored.changes.length > 0, repairStored(stored.doc, { source: "omr", lexicon: lex }).changes.length], [true, 0])

// Переповнені такти (п. 65): однаково в усіх нотоносцях — розмір за вмістом, ноти цілі;
// переповнений один нотоносець — обрізка, як раніше (інакше решта партій отримала б паузу).
{
  const bar = (events: NotaEvent[]): NotaMeasure["s"][number] => ({ v: [events] })
  const heads = (d: NotaDoc) => d.measures.reduce((n, m) => n + m.s.reduce((a, sm) => a + sm.v.reduce((b, v) => b + v.filter((e) => "n" in e).length, 0), 0), 0)
  const nineEight = (): NotaEvent[] => [{ d: "2.", n: ["B4"] }, { d: "4.", n: ["A4"] }]
  const threeFour = (): NotaEvent[] => [{ d: "4", n: ["G4"] }, { d: "4", n: ["A4"] }, { d: "4", n: ["B4"] }]
  const guitar: NotaDoc = {
    nota: 1,
    meta: { title: "т" },
    parts: [{ id: "P1", name: "", program: 24, staves: [{ clef: "G" }] }],
    measures: [
      { key: 0, time: "3/4", s: [bar(threeFour())] },
      ...Array.from({ length: 5 }, () => ({ s: [bar(threeFour())] })),
      { s: [bar(nineEight())] },
      { s: [bar(nineEight())] },
      ...Array.from({ length: 3 }, () => ({ s: [bar(threeFour())] })),
    ],
  }
  const g = postProcess(guitar, { recognized: true }, { changes: [] })
  check("переповнені однаково: ноти цілі, розмір 9/8, далі знову 3/4", [heads(g), g.measures.map((m) => m.time ?? "").join(" ")], [heads(guitar), "3/4      9/8  3/4  "])
  const two: NotaDoc = {
    nota: 1,
    meta: { title: "т" },
    parts: [{ id: "P1", name: "", program: 53, staves: [{ clef: "G" }, { clef: "F" }] }],
    measures: [
      { key: 0, time: "3/4", s: [bar(threeFour()), bar(threeFour())] },
      { s: [bar(nineEight()), bar(threeFour())] },
      { s: [bar(threeFour()), bar(threeFour())] },
      { s: [bar(threeFour()), bar(threeFour())] },
    ],
  }
  const t = postProcess(two, { recognized: true }, { changes: [] })
  check("переповнений один нотоносець — обрізка, розмір той самий", t.measures.map((m) => m.time ?? ""), ["3/4", "", "", ""])
}

// ── Переходи й повтор такту туди-назад (п. 67, docs/nota/ЗНАКИ.md, таблиця 1) ─────────────
{
  const bars = (props: Partial<NotaMeasure>[]): NotaDoc => ({
    nota: 1,
    meta: { title: "переходи" },
    parts: [{ id: "P1", name: "", program: 73, staves: [{ clef: "G" }] }],
    measures: props.map((p, k) => ({ ...(k === 0 ? { key: 0, time: "4/4" } : {}), ...p, s: [{ v: [[{ d: "1", n: [["C4", "D4", "E4", "F4", "G4", "A4", "B4", "C5"][k] ?? "C4"] }]] }] })),
  })
  const flags = (d: NotaDoc) =>
    d.measures
      .map((m, i) => [m.segno && "segno", m.coda && "coda", m.fine && "fine", m.toCoda && "toCoda", m.jump, m.jumpRep && "rep", m.mrpt && `%${m.mrpt}`].filter(Boolean).map((x) => `${i + 1}:${x}`))
      .flat()
      .join(" ")
  const rep = bars([{}, { mrpt: 1 }, {}])
  rep.measures[1].s = [{ v: [[{ d: "m", r: true }]] }]
  const docs: NotaDoc[] = [
    bars([{}, { segno: true }, {}, { fine: true }, { repStart: true }, { ending: [1], repEnd: 2 }, { ending: [2], jump: "D.S. al Fine" }]),
    bars([{}, { toCoda: true }, { jump: "D.C. al Coda" }, { coda: true }, {}]),
    bars([{ segno: true }, { toCoda: true }, { jump: "D.S. al Coda", jumpRep: true }, { coda: true }]),
    rep,
  ]
  for (const doc of docs) {
    check(`MusicXML туди-назад: ${flags(doc)}`, flags(importMusicXml(toMusicXml(doc))), flags(doc))
    check(`MEI туди-назад: ${flags(doc)}`, flags(importMei(toMei(doc))), flags(doc))
  }
  const abc = importAbc(`X:1
T:t
M:4/4
L:1/4
K:C
C4 | !segno! D4 | E4 !fine!| F4 "^To Coda"| O G4 |]
`)
  check("ABC: !segno!, !fine!, «^To Coda», O — кода", flags(abc), "2:segno 3:fine 4:toCoda 5:coda")
  const abcJump = importAbc(`X:1
T:t
M:4/4
L:1/4
K:C
C4 | D4 | E4 !D.C.alfine! |]
`)
  check("ABC: !D.C.alfine! — до такту перед рискою", flags(abcJump), "3:D.C. al Fine")
  // Ноти ABC малює abcjs, а грає програвач Nota (26.11): звучна подія знаходить свою намальовану ноту за місцем у тексті.
  const abcText = "X:1\r\nT:t\r\nM:3/4\r\nL:1/4\r\nK:G\r\nV:1\r\n\"Em\"G A ^c | (3B/c/d/ [GB]2 | z2 _E |]\r\nV:2\r\nE2 D | D3 | x z2 |]\r\n[V:1] A3 |]\r\n"
  const abcMapped = importAbcMapped(abcText)
  check(
    "ABC: місце кожної події в тексті (\\r\\n, тріоль, акорд, пауза, другий голос, [V:])",
    [...abcMapped.at.entries()].map(([id, a]) => `${id}:${abcText.slice(a, a + 2).trim()}`).join(" "),
    "e0_0_0_0:G e0_0_0_1:A e0_0_0_2:^c e0_1_0_0:E2 e0_1_0_1:D e1_0_0_0_0:B/ e1_0_0_0_1:c/ e1_0_0_0_2:d/ e1_0_0_1:[G e1_1_0_0:D3 e2_0_0_0:z2 e2_0_0_1:_E e2_1_0_0:x e2_1_0_1:z2 e3_0_0_0:A3",
  )
  check("ABC: місця подій не потрапляють у файл .nota", JSON.stringify(abcMapped.doc).includes("__at"), false)
  const nwc = importNwcText(`!NoteWorthyComposer(2.75)
|SongInfo|Title:"t"
|AddStaff|Name:"Staff"
|Clef|Type:Treble
|TimeSig|Signature:4/4
|Note|Dur:Whole|Pos:0
|Bar
|Flow|Style:Segno
|Note|Dur:Whole|Pos:1
|Flow|Style:Fine
|Bar
|Note|Dur:Whole|Pos:3
|Bar
|Flow|Style:DSalFine
|Bar|Style:SectionClose
!NoteWorthyComposer-End
`)
  check("NoteWorthy: Flow Segno, Fine, DSalFine (після риски — до попереднього такту)", flags(nwc), "2:segno 2:fine 3:D.S. al Fine")
  // MuseScore: мітки (Marker) і переходи (Jump) — роль мітки за переходом, який на неї посилається.
  const note = (pitch: number) => `<Chord><durationType>whole</durationType><Note><pitch>${pitch}</pitch><tpc>14</tpc></Note></Chord>`
  const mscx = `<?xml version="1.0" encoding="UTF-8"?><museScore version="4.20"><Score><Division>480</Division>
<Part id="1"><Staff id="1"/><trackName>P</trackName><Instrument id="piano"><Channel><program value="0"/></Channel></Instrument></Part>
<Staff id="1">
<Measure><voice><TimeSig><sigN>4</sigN><sigD>4</sigD></TimeSig>${note(60)}</voice></Measure>
<Measure><Marker><style>Repeat Text Left</style><text><sym>segno</sym></text><label>segno</label></Marker><voice>${note(62)}</voice></Measure>
<Measure><Marker><style>Repeat Text Right</style><text>To Coda</text><label>coda</label></Marker><voice>${note(64)}</voice></Measure>
<Measure><Jump><text>D.S. al Coda</text><jumpTo>segno</jumpTo><playUntil>coda</playUntil><continueAt>codab</continueAt></Jump><voice>${note(65)}</voice></Measure>
<Measure><Marker><text><sym>coda</sym></text><label>codab</label></Marker><voice>${note(67)}</voice></Measure>
<Measure><voice><MeasureRepeat><subtype>1</subtype><durationType>measure</durationType><duration>4/4</duration></MeasureRepeat></voice></Measure>
</Staff></Score></museScore>`
  const ms = importMscx(mscx)
  check("MuseScore: Marker segno/coda/codab, Jump D.S. al Coda, повтор такту", flags(ms), "2:segno 3:toCoda 4:D.S. al Coda 5:coda 6:%1")
}

// Пунктирні ліги: зв'язувальна (tieDash) ставиться лише на ноту з лігою і зникає разом із нею; фразувальна (slDash) — свій знак.
{
  const base: NotaDoc = {
    format: "nota",
    version: 1,
    meta: { title: "" },
    parts: [{ id: "P1", name: "", staves: [{ clef: "G" }] }],
    measures: [{ key: 0, time: "4/4", s: [{ v: [[{ d: "4", n: ["C4"] }, { d: "4", n: ["C4"] }, { d: "4", n: ["D4"] }, { d: "4", n: ["E4"] }]] }] }],
  }
  const flags = (x: NotaDoc) => x.measures[0].s[0].v[0].map((e) => ("n" in e ? `${e.n.join("+")}${e.tieDash ? "┄" : ""}${e.sl ?? ""}${e.slDash ? `[${e.slDash}]` : ""}` : "r")).join(" ")
  const plain = E.toggleNoteFlag(base, P(0, 0), "tieDash").doc
  const tied = E.toggleTie(base, P(0, 0)).doc
  const dashed = E.toggleNoteFlag(tied, P(0, 0), "tieDash").doc
  const untied = E.toggleTie(dashed, P(0, 0)).doc
  const slur = E.slurToNext(E.slurToNext(dashed, P(0, 1), true).doc, P(0, 1)).doc
  check("пунктирна ліга: без ліги не ставиться, з лігою ставиться, разом із лігою зникає; пунктирна фраза — окремо від звичайної", [flags(plain), flags(dashed), flags(untied), flags(slur)], ["C4 C4 D4 E4", "C4~┄ C4 D4 E4", "C4 C4 D4 E4", "C4~┄ C4([(] D4)[)] E4"])
}

if (failed) {
  console.log(`Помилок: ${failed}`)
  process.exit(1)
}
