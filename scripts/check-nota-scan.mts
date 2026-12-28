/**
 * Ноти зі скану: назви інструментів, стрій, прийоми, повтори тактів — усе, що стоїть між читачем (tools/omr) і
 * редактором. Без моделей і без картинок: node tools/sound/live/run.mjs ../../../scripts/check-nota-scan.mts
 */
import { programByName } from "@/lib/nota/auto-instruments"
import { mxlToNota } from "@/lib/nota/omr-join"
import { partKind, transposeFor } from "@/lib/nota/omr-systems"
import { fixScoreName } from "@/lib/nota/score-names"
import { fixTempoWords } from "@/lib/nota/tempo-words"
import type { NotaDoc, NotaEvent } from "@/lib/nota/types"
import { Staff, StaffPoint } from "../tools/omr/homr-web/homr/model.ts"
import { directionsIn, tempoIn } from "../tools/omr/src/marks.ts"
import { wholeStaffs } from "../tools/omr/src/whole-staffs.ts"

let bad = 0
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) bad++
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    є     ${JSON.stringify(got)}\n    треба ${JSON.stringify(want)}`}`)
}

// ── Підписи партій ──
const read = ["Flanti.", "1 Corno imglese.", "Clarimetto basso im B.", "Corni m F.", "Violonello.", "TROMBOHI", "Oboe 1-2", "Bkg. SA", "LE PRIN. IGOR.", "Vio1ini II.", "Флейтн", "Скрипка II", "Електрогітара"]
check("помилка на літеру в назві інструмента виправляється, чужі слова лишаються", read.map(fixScoreName), ["Flauti.", "1 Corno inglese.", "Clarinetto basso in B.", "Corni in F.", "Violoncello.", "TROMBONI", "Oboe 1-2", "Bkg. SA", "LE PRIN. IGOR.", "Violini II.", "Флейта", "Скрипка II", "Електрогітара"])
const names: [string, string | null, number | null, number][] = [
  ["Flauti", "flute", 73, 0], ["Oboi", "oboe", 68, 0], ["Hautbois", "oboe", 68, 0], ["Corno inglese", "english-horn", 69, -7], ["Englischhorn", "english-horn", 69, -7],
  ["Clarinetti in B", "clarinet", 71, -2], ["Klarinetten in A", "clarinet", 71, -3], ["Clarinetto basso in B", "bass-clarinet", 71, -14], ["Fagotti", "bassoon", 70, 0], ["Bassons", "bassoon", 70, 0],
  ["Contrafagotto", "contrabassoon", 70, -12], ["Corni in F", "horn", 60, -7], ["Cors", "horn", 60, -7], ["Trombe in B", "trumpet", 56, -2], ["Trompeten in C", "trumpet", 56, 0], ["Tromboni", "trombone", 57, 0],
  ["Posaunen", "trombone", 57, 0], ["Timpani in B. F.", "timpani", 47, 0], ["Pauken", "timpani", 47, 0], ["Arpa", "harp", 46, 0], ["Violini I", "violin-1", 40, 0], ["Violini II", "violin-2", 40, 0], ["Viole", "viola", 41, 0],
  ["Bratschen", "viola", 41, 0], ["Violoncelli", "cello", 42, 0], ["Contrabassi", "contrabass", 43, 0], ["Kontrabaß", "contrabass", 43, 0],
  // Як і раніше
  ["Fl. 3 (Picc.)", "flute", 73, 0], ["E. Hn.", "english-horn", null, -7], ["Bass Clarinet", "bass-clarinet", 71, -14], ["Bsn. 1-2", "bassoon", 70, 0], ["Trombone 1-2", "trombone", 57, 0], ["Bass Trombone", "bass-trombone", 57, 0],
  ["Trumpet in Bb 1", "trumpet", 56, -2], ["Horn in F 3-4", "horn", 60, -7], ["Violoncello", "cello", 42, 0], ["Contrabass", "contrabass", 43, 0], ["Vla.", "viola", 41, 0], ["Voice", null, 53, 0],
]
check("види інструментів — різними мовами", names.map(([n]) => partKind(n)), names.map((x) => x[1]))
check("чим грають", names.filter((x) => x[2] !== null).map(([n]) => programByName(n, false)), names.filter((x) => x[2] !== null).map((x) => x[2]))
check("у якому строї пишуть", names.map(([n]) => transposeFor(n, "G")), names.map((x) => x[3]))
check("«Bassi»: без співу — контрабаси, у хорі — голос", [programByName("Bassi", false), programByName("Bassi", true)], [43, 53])
check("слова темпу", ["Brlght shuffle", "Allegro vivace", "Amdante"].map(fixTempoWords), ["Bright shuffle", "Allegro vivace", "Andante"])

// ── Написи над нотами й самі нотоносці (tools/omr) ──
const said = (text: string) => directionsIn([{ text, x0: 0, x1: 40 }] as Parameters<typeof directionsIn>[0], 20, false).found.map((d) => d.text)
check("вказівки — і з помилкою на літеру, але «ALL» над голосами — не «rall.»", ["rall.", "Ra11.", "ctysc.", "izz.", "ALL", "Angel", "Tempo"].map(said), [["rall."], [], ["cresc."], ["pizz."], [], [], []])
/** Рядок над нотами кеглем 20: слова й відстань (у кеглях) перед кожним. */
const above = (...words: [string, number][]) => {
  let x = 100
  const syllables = words.map(([text, gap]) => {
    const x0 = x + gap * 20
    x = x0 + text.length * 10
    return { text, x0, x1: x, at: [], sure: 1, hyphen: false, line: false }
  })
  const mark = tempoIn({ base: 0, size: 20, y: 0, syllables, sure: 1, lead: false } as Parameters<typeof tempoIn>[0], false)?.mark
  return mark ? [mark.text ?? "", mark.bpm ?? 0] : null
}
check("темп: число — і тоді, коли самого «♩ =» не прочитано", [above(["Bright", 0], ["shuffle", 0.4], ["150", 3.6]), above(["Moderate", 0], ["disco", 0.4], ["J", 1], ["=", 0.3], ["100", 0.3])], [["Bright shuffle", 150], ["Moderate disco", 100]])
check("темп: число поруч зі словом чи далеко від нього — не темп", [above(["Andante", 0], ["57", 0.4]), above(["Andante", 0], ["57", 20])], [["Andante", 0], ["Andante", 0]])
/** Сторінка з нотоносцями: [верхня лінія, від, до], проміжок — 10 точок. */
const ruled = (...lines: [number, number, number][]) => {
  const page = { width: 1920, height: 600, channels: 1, data: new Uint8Array(1920 * 600).fill(255) }
  for (const [y, from, to] of lines) for (let k = 0; k < 5; k++) for (let x = from; x <= to; x++) page.data[(y + 10 * k) * page.width + x] = 0
  return page as Parameters<typeof wholeStaffs>[1]
}
const piece = (y: number, from: number, to: number) => new Staff(Array.from({ length: (to - from) / 10 + 1 }, (_, i) => new StaffPoint(from + 10 * i, [0, 1, 2, 3, 4].map((k) => y + 10 * k), 0)))
const spans = (list: Staff[]) => list.map((s) => [s.minX, s.maxX, s.minY])
check("два шматки на тих самих лініях — один нотоносець", spans(wholeStaffs([piece(100, 300, 1480), piece(100, 1460, 1800)], ruled([100, 100, 1800]))), [[300, 1800, 100]])
check("різні нотоносці й кода праворуч лишаються окремо", spans(wholeStaffs([piece(100, 100, 900), piece(100, 960, 1800), piece(300, 100, 1800)], ruled([100, 100, 900], [100, 960, 1800], [300, 100, 1800]))), [[100, 900, 100], [960, 1800, 100], [100, 1800, 300]])

// ── Дві сторінки партитури: 9 нотоносців, литаври б'ють в одному такті ──
const LIST = ["Flauti.", "Oboi.", "Clarinetti in B.", "Fagotti.", "Corni in F.", "Tromboni.", "Timpani in B. F.", "Violini I.", "Contrabasso."]
const note = (step: string, octave: number, extra = "", type = "whole", duration = 8) => `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${duration}</duration><voice>1</voice><type>${type}</type>${extra}</note>`
const rest = `<note><rest measure="yes"/><duration>8</duration><voice>1</voice></note>`
function page(first: boolean, bars: (part: number, bar: number) => string): string {
  const parts = LIST.map((n, i) => `<score-part id="P${i + 1}"><part-name>${first ? n : "Voice"}</part-name><midi-instrument id="P${i + 1}-I1"><midi-program>54</midi-program></midi-instrument></score-part>`).join("")
  const body = LIST.map((_, i) => {
    const low = [3, 5, 6, 8].includes(i)
    const attributes = `<attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>${low ? "F" : "G"}</sign><line>${low ? 4 : 2}</line></clef><staff-details print-object="yes"/></attributes>`
    return `<part id="P${i + 1}">${[0, 1, 2, 3].map((m) => `<measure number="${m + 1}">${m ? "" : attributes}${bars(i, m)}</measure>`).join("")}</part>`
  }).join("")
  return `<?xml version="1.0"?><score-partwise version="4.0"><movement-title>№ 13</movement-title><identification><encoding><software>homr</software></encoding></identification><part-list>${parts}</part-list>${body}</score-partwise>`
}
const tempo = `<direction placement="above" system="only-top"><direction-type><words>Andante</words></direction-type><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>66</per-minute></metronome></direction-type><sound tempo="66"/></direction>`
const same = (type: string, n = 1) => `<attributes><measure-style><measure-repeat type="${type}">${type === "start" ? n : ""}</measure-repeat></measure-style></attributes>`
const one = page(true, (i, m) => {
  if (i === 6) return m === 1 ? note("F", 2) : rest
  if (i === 0) return `${m ? "" : tempo}${m === 0 ? note("G", 5) : m === 1 ? same("start") + rest : m === 2 ? same("stop") + note("A", 5) : note("B", 5)}`
  return note("C", [3, 5, 8].includes(i) ? 3 : 4)
})
const two = page(false, (i) => (i === 6 ? rest : note("D", [3, 5, 8].includes(i) ? 3 : 4)))
const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer
const doc = await mxlToNota([bytes(one), bytes(two)], "проба.pdf", { chunks: true })
const first = (d: NotaDoc, staff: number, bar: number) => (d.measures[bar].s[staff].v[0] ?? []).flatMap((e: NotaEvent) => ("n" in e ? e.n.map((x) => (typeof x === "string" ? x : (x as { p: string }).p)) : []))
check("сторінки — одна партитура, усі партії на місці", [doc.parts.length, doc.measures.length, doc.parts.map((p) => p.name)], [9, 8, LIST])
check("литаври з одним ударом лишаються литаврами", first(doc, 6, 1).length, 1)
check("стрій — за назвами", doc.parts.map((p) => p.transpose ?? 0), [0, 0, -2, 0, -7, 0, 0, 0, 0])
check("темп над першим тактом", doc.measures[0].tempo, { bpm: 66, beat: "4", text: "Andante" })
check("«%» не в усіх партіях — нотами повтореного такту", [first(doc, 0, 0), first(doc, 0, 1), first(doc, 0, 2)], [first(doc, 0, 0), first(doc, 0, 0), first(doc, 0, 2)])
check("повторів і вольт немає", doc.measures.some((m) => m.repStart || m.repEnd), false)

console.log(bad ? `не пройшло: ${bad}` : "усе гаразд")
process.exit(bad ? 1 : 0)
