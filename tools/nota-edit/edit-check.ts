/**
 * Перевірка правок нотного редактора (lib/nota/edit.ts) без вікна: сценарії й випадкові ланцюжки правок.
 *   node tools/scan-ts/run.mjs ../nota-edit/edit-check.ts [кроків=20000] [зерно=1]
 * Після кожної правки: кожен голос кожного такту рівно такої довжини, як такт (затакт і неповний такт — за
 * найдовшим голосом), виділення вказує на подію, документ зберігається й читається назад тим самим.
 * Знайдене — з ланцюжком правок, що до нього привів.
 */
import * as E from "@/lib/nota/edit"
import { eventAt, measureContexts, type EventPath } from "@/lib/nota/score"
import { parseNota, stringifyNota } from "@/lib/nota/nota-json"
import { frac, fromDiatonic, parsePitch } from "@/lib/nota/music"
import type { NotaDoc, NotaEvent } from "@/lib/nota/types"

const STEPS = Number(process.argv[2] ?? 20000)
let seed = Number(process.argv[3] ?? 1)
const rnd = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
  return seed / 0x7fffffff
}
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]

let failures = 0
/** Знахідки за видами: «правка: що зламано» → скільки й найкоротший приклад. */
const kinds = new Map<string, { n: number; trail: string[]; what: string; doc?: NotaDoc }>()
const fail = (what: string, trail: string[], doc?: NotaDoc) => {
  failures++
  const kind = what.replace(/\d+/g, "#").replace(/\{[^}]*\}/g, "{…}").slice(0, 110)
  const k = kinds.get(kind)
  if (!k) kinds.set(kind, { n: 1, trail: [...trail], what, doc })
  else {
    k.n++
    if (trail.length < k.trail.length) Object.assign(k, { trail: [...trail], what, doc })
  }
}

/** Ноти голосу підряд через такти (тріолі — розгорнуто, форшлаги — ні): для перевірки ліг. */
function voiceStream(doc: NotaDoc, s: number, v: number): { m: number; e: NotaEvent }[] {
  const out: { m: number; e: NotaEvent }[] = []
  doc.measures.forEach((mm, m) => {
    for (const e of mm.s[s]?.v[v] ?? []) {
      if ("tup" in e) for (const x of e.e) out.push({ m, e: x })
      else if (!("n" in e && e.grace)) out.push({ m, e })
    }
  })
  return out
}
/** Ліга без продовження: нота з «~», а наступна в голосі — не та сама висота (чи пауза, чи кінець). */
function danglingTies(doc: NotaDoc): string[] {
  const out: string[] = []
  const staves = doc.measures[0]?.s.length ?? 0
  for (let s = 0; s < staves; s++) {
    const voices = Math.max(...doc.measures.map((m) => m.s[s]?.v.length ?? 0))
    for (let v = 0; v < voices; v++) {
      const st = voiceStream(doc, s, v)
      st.forEach((x, k) => {
        if (!("n" in x.e)) return
        for (const t of x.e.n) {
          if (!t.endsWith("~")) continue
          const next = st[k + 1]?.e
          const want = t.slice(0, -1).replace("!", "")
          if (!next || !("n" in next) || !next.n.some((u) => u.replace(/[!~]/g, "") === want)) out.push(`такт ${x.m + 1}, нотоносець ${s + 1}: ліга з ${want} нікуди`)
        }
      })
    }
  }
  return out
}
let tieFindings = 0
const tieKinds = new Map<string, { n: number; trail: string[] }>()

/** Порушення цілісності документа (порожньо — усе гаразд). */
function problems(doc: NotaDoc, sel: E.Selection | null): string[] {
  const out: string[] = []
  for (const p of E.checkMeasures(doc)) {
    const m = doc.measures[p.m]
    // у неповному такті голос може бути коротшим (паузи «на весь такт» довжини не задають) — лише довший — біда
    if (m.pickup && p.text === "закороткий") continue
    out.push(`такт ${p.m + 1}, нотоносець ${p.s + 1}, голос ${p.v + 1}: ${p.text}`)
  }
  if (sel && !sel.after && !sel.range && !eventAt(doc, sel.path)) out.push(`виділення вказує в порожнечу: ${JSON.stringify(sel.path)}`)
  try {
    const back = parseNota(stringifyNota(doc))
    if (JSON.stringify(back.measures) !== JSON.stringify(doc.measures)) out.push("після збереження й читання такти інші")
  } catch (e) {
    out.push(`не зберігається: ${(e as Error).message}`)
  }
  return out
}

// ── Сценарії: паузи ─────────────────────────────────────────────────────────────

function doc44(measures: NotaEvent[][][][]): NotaDoc {
  const d = E.newScore({ template: "choir", measures: measures.length, time: "4/4" })
  d.measures = measures.map((ss, k) => ({ ...(k === 0 ? { time: "4/4", key: 0 } : {}), s: ss.map((vs) => ({ v: vs })) }))
  return d
}
const n = (d: string, p = "C5"): NotaEvent => ({ d, n: [p] })
const r = (d: string, extra: Record<string, unknown> = {}): NotaEvent => ({ d, r: true, ...extra }) as NotaEvent
const at = (m: number, s: number, v: number, i: number): E.Selection => ({ path: { m, s, v, i } })
let scen = 0
const expect = (name: string, ok: boolean, info = "") => {
  scen++
  console.log(`${ok ? "✓" : "✗"} ${name}${info ? ` — ${info}` : ""}`)
  if (!ok) failures++
}
const voice = (d: NotaDoc, m: number, s: number, v = 0) => d.measures[m].s[s].v[v].map((e) => ("r" in e ? `r${e.d}${e.hide ? "h" : ""}` : "n" in e ? `${e.n.join("+")}:${e.d}` : "tup")).join(" ")

{
  // затакт, який розпізнавання доповнило тишею: половинна пауза + дві чверті в усіх голосах
  const d = doc44([
    [[[r("2", { tempo: { bpm: 80 } }), n("4"), n("4", "D5")], [r("2"), n("4", "A4"), n("4", "B4")]], [[r("2"), n("4", "E3"), n("4", "F3")], [r("2"), n("4", "C3"), n("4", "D3")]]],
    [[[n("1")], [n("1", "A4")]], [[n("1", "E3")], [n("1", "C3")]]],
    [[[n("2"), r("2")], [n("2", "A4"), r("2")]], [[n("2", "E3"), r("2")], [n("2", "C3"), r("2")]]],
  ])
  const res = E.remove(d, at(0, 0, 0, 0))
  const len = measureContexts(res.doc)[0].length
  expect("пауза на початку першого такту → затакт", !!res.doc.measures[0].pickup && len.n === 1 && len.d === 2 && voice(res.doc, 0, 1, 1) === "C3:4 D3:4", `${voice(res.doc, 0, 0)} | бас ${voice(res.doc, 0, 1, 1)}, довжина ${len.n}/${len.d}`)
  expect("темп із прибраної паузи — на першій ноті", JSON.stringify((res.doc.measures[0].s[0].v[0][0] as { tempo?: unknown }).tempo) === JSON.stringify({ bpm: 80 }))
  expect("…і такти цілі", problems(res.doc, res.sel).length === 0, problems(res.doc, res.sel).join("; "))
  const last = E.remove(res.doc, at(2, 0, 0, 1))
  expect("пауза в кінці останнього такту → неповний такт", !!last.doc.measures[2].pickup && measureContexts(last.doc)[2].length.n === 1 && measureContexts(last.doc)[2].length.d === 2, voice(last.doc, 2, 0))
  expect("…і такти цілі", problems(last.doc, last.sel).length === 0, problems(last.doc, last.sel).join("; "))
}
{
  const d = doc44([[[[n("4"), r("4", { dyn: "p" }), n("4", "D5"), n("4", "E5")]], [[n("1", "C3")]]], [[[n("1")]], [[n("1", "C3")]]]])
  const res = E.remove(d, at(0, 0, 0, 1))
  expect("пауза посеред такту — ноти посуваються, пауза в кінці", voice(res.doc, 0, 0) === "C5:4 D5:4 E5:4 r4", voice(res.doc, 0, 0))
  expect("динаміка з паузи — на наступній ноті", (res.doc.measures[0].s[0].v[0][1] as { dyn?: string }).dyn === "p")
  const tail = E.remove(res.doc, at(0, 0, 0, 3))
  expect("пауза в кінці звичайного такту лишається з поясненням", tail.doc === res.doc && !!tail.hint, tail.hint)
}
{
  const d = doc44([[[[n("1")]], [[n("1", "C3")]]], [[[r("m")]], [[r("m")]]], [[[n("1")]], [[n("1", "C3")]]]])
  const res = E.remove(d, at(1, 0, 0, 0))
  expect("порожній такт видаляється", res.doc.measures.length === 2, `тактів ${res.doc.measures.length}`)
  const only = E.remove(doc44([[[[r("m")]], [[r("m")]]]]), at(0, 0, 0, 0))
  expect("єдиний порожній такт лишається", only.doc.measures.length === 1 && !!only.hint)
}
{
  const d = doc44([[[[n("1")], [n("2", "A4"), r("2")]], [[n("1", "C3")]]], [[[n("1")]], [[n("1", "C3")]]]])
  const res = E.remove(d, at(0, 0, 1, 1))
  expect("пауза в другому голосі ховається", voice(res.doc, 0, 0, 1) === "A4:2 r2h", voice(res.doc, 0, 0, 1))
}
{
  const d = doc44([[[[{ tup: [3, 2], e: [n("8"), r("8"), n("8", "D5")] } as NotaEvent, n("4"), n("2")]], [[n("1", "C3")]]]])
  const res = E.remove(d, { path: { m: 0, s: 0, v: 0, i: 0, t: 1 } })
  expect("пауза в тріолі — з поясненням, без змін", res.doc === d && !!res.hint)
}
{
  // басу є що грати на першу долю — тиша не спільна, затакту немає: ноти сопрано посуваються
  const d = doc44([[[[r("2"), n("4"), n("4", "D5")]], [[n("1", "C3")]]], [[[n("1")]], [[n("1", "C3")]]]])
  const res = E.remove(d, at(0, 0, 0, 0))
  expect("тиша лише в одному голосі — не затакт", !res.doc.measures[0].pickup && voice(res.doc, 0, 0) === "C5:4 D5:4 r2", voice(res.doc, 0, 0))
}

{
  // «0» у наборі в порожньому такті: пауза на долю лишається, курсор — на наступну долю, ноти йдуть за нею
  const d = doc44([[[[r("m")]], [[r("m")]]], [[[r("m")]], [[r("m")]]]])
  const rest = E.enter(d, at(0, 0, 0, 0), [], { dur: "4", rest: true })
  const onset = rest.sel ? E.onsetOf(rest.doc, rest.sel.path) : null
  expect("«0» у порожньому такті — пауза-четверть, курсор на другій долі", voice(rest.doc, 0, 0) === "r4 r4 r2" && !!rest.sel && rest.sel.path.m === 0 && onset?.n === 1 && onset?.d === 4, `${voice(rest.doc, 0, 0)}, курсор ${JSON.stringify(rest.sel?.path)}`)
  let cur = rest
  for (const p of ["C5", "D5", "E5"]) cur = E.enter(cur.doc, cur.sel!, [parsePitch(p)!], { dur: "4" })
  expect("…далі ноти: пауза й три чверті в тому ж такті", voice(cur.doc, 0, 0) === "r4 C5:4 D5:4 E5:4" && voice(cur.doc, 1, 0) === "rm", `${voice(cur.doc, 0, 0)} | ${voice(cur.doc, 1, 0)}`)
  const wipe = E.remove(cur.doc, at(0, 0, 0, 0))
  expect("…а Delete на ній робить такт затактом", !!wipe.doc.measures[0].pickup && voice(wipe.doc, 0, 0) === "C5:4 D5:4 E5:4", voice(wipe.doc, 0, 0))
  const two = E.enter(d, at(0, 0, 0, 0), [], { dur: "2", rest: true })
  expect("«0» з половинною — дві половинні паузи, такт цілий", voice(two.doc, 0, 0) === "r2 r2" && problems(two.doc, two.sel).length === 0, voice(two.doc, 0, 0))
}

{
  // нота через риску під лігою: висота міняється цілою
  const d = doc44([[[[n("2"), n("2", "C5~")]], [[n("1", "C3")]]], [[[n("2"), n("2", "E5")]], [[n("1", "C3")]]]])
  const up = E.semitone(d, at(0, 0, 0, 1), 1)
  expect("півтон на залигованій ноті — і її продовження", voice(up.doc, 0, 0) === "C5:2 C#5~:2" && voice(up.doc, 1, 0) === "C#5:2 E5:2", `${voice(up.doc, 0, 0)} | ${voice(up.doc, 1, 0)}`)
  const down = E.octave(up.doc, at(1, 0, 0, 0), -1)
  expect("октава на кінці ліги — і її початок", voice(down.doc, 0, 0) === "C5:2 C#4~:2" && voice(down.doc, 1, 0) === "C#4:2 E5:2", `${voice(down.doc, 0, 0)} | ${voice(down.doc, 1, 0)}`)
  const h = E.commit(E.historyOf(d, at(1, 0, 0, 0)), E.remove(d, at(1, 0, 0, 0))).present.doc
  expect("видалена нота — ліга до неї знімається", voice(h, 0, 0) === "C5:2 C5:2", voice(h, 0, 0))
}
{
  const d = doc44([[[[n("4"), n("4", "D5"), n("2", "E5")]], [[n("1", "C3")]]]])
  const g = E.toggleGrace(d, at(0, 0, 0, 1))
  const g2 = E.toggleGrace(g.doc, at(0, 0, 0, 1))
  const g3 = E.toggleGrace(g2.doc, at(0, 0, 0, 1))
  expect("форшлаг: додається перед нотою, довгий, прибирається", JSON.stringify(g.doc.measures[0].s[0].v[0][1]) === JSON.stringify({ d: "8", n: ["D5"], grace: true }) && (g2.doc.measures[0].s[0].v[0][1] as { grace?: unknown }).grace === "long" && voice(g3.doc, 0, 0) === voice(d, 0, 0), `${voice(g.doc, 0, 0)} → ${voice(g3.doc, 0, 0)}`)
  expect("…і такт той самий", problems(g.doc, g.sel).length === 0 && problems(g3.doc, g3.sel).length === 0)
}

{
  // пропущена пауза в розпізнаному: ноти з'їхали вліво, такт доповнено паузою в кінці — вставити паузу перед нотою
  const d = doc44([[[[n("4"), n("4", "D5"), n("4", "E5"), r("4")]], [[n("1", "C3")]]]])
  const res = E.insertRest(d, at(0, 0, 0, 1), "4")
  expect("Shift+0: пауза перед нотою, ноти посунулись, місце — з паузи в кінці", voice(res.doc, 0, 0) === "C5:4 r4 D5:4 E5:4", voice(res.doc, 0, 0))
  const full = E.insertRest(res.doc, at(0, 0, 0, 0), "4")
  expect("…а в повному такті — без змін, з поясненням", full.doc === res.doc && !!full.hint, full.hint)
  const back = E.remove(res.doc, at(0, 0, 0, 1))
  expect("Delete на вставленій паузі — назад як було", voice(back.doc, 0, 0) === voice(d, 0, 0), voice(back.doc, 0, 0))
}

{
  const d = doc44([[[[n("2"), n("4"), n("4", "D5")]], [[n("1", "C3")]]]])
  const tie = E.toggleTie(d, at(0, 0, 0, 0))
  expect("ліга між однаковими нотами — ставиться", voice(tie.doc, 0, 0) === "C5~:2 C5:4 D5:4", voice(tie.doc, 0, 0))
  const bad = E.toggleTie(d, at(0, 0, 0, 1))
  expect("ліга до іншої ноти — не ставиться, з поясненням", bad.doc === d && !!bad.hint, bad.hint)
}

{
  // розпізнавання доповнило короткий перший такт паузою В КІНЦІ — Delete на ній теж робить затакт
  const d = doc44([[[[n("4"), n("4", "D5"), r("2")]], [[n("4", "C3"), n("4", "D3"), r("2")]]], [[[n("1")]], [[n("1", "C3")]]]])
  const res = E.remove(d, at(0, 0, 0, 2))
  const len = measureContexts(res.doc)[0].length
  expect("пауза в кінці першого такту → затакт", !!res.doc.measures[0].pickup && len.n === 1 && len.d === 2 && voice(res.doc, 0, 1) === "C3:4 D3:4", `${voice(res.doc, 0, 0)} | ${voice(res.doc, 0, 1)}`)
}

{
  // Перетягування ноти в часі (власник 25.11): розпізнана нота стоїть не на своїй долі.
  const q = frac(1, 4)
  const e8 = frac(1, 8)
  const d = doc44([[[[n("4"), n("4", "D5"), r("4", { dyn: "p" }), n("4", "E5")]], [[n("1", "C3")]]]])
  const later = E.moveInTime(d, at(0, 0, 0, 1), q)
  expect("пізніше на долю: за нотою пауза — рухається лише вона", voice(later.doc, 0, 0) === "C5:4 r4 D5:4 E5:4" && later.sel?.path.i === 2, `${voice(later.doc, 0, 0)}, виділено ${later.sel?.path.i}`)
  expect("…динаміка з паузи лишилась у такті", later.doc.measures[0].s[0].v[0].some((e) => (e as { dyn?: string }).dyn === "p"))
  const back = E.moveInTime(later.doc, later.sel!, frac(-1, 4))
  expect("і назад раніше — як було", voice(back.doc, 0, 0) === voice(d, 0, 0), voice(back.doc, 0, 0))
  const half = E.moveInTime(d, at(0, 0, 0, 1), e8)
  expect("пізніше на восьму — пауза ділиться, такт цілий", voice(half.doc, 0, 0) === "C5:4 r8 D5:4 r8 E5:4" && problems(half.doc, half.sel).length === 0, voice(half.doc, 0, 0))
  const blocked = E.moveInTime(d, at(0, 0, 0, 1), frac(-1, 4))
  expect("раніше, коли перед нею нота, — ні, з поясненням", blocked.doc === d && !!blocked.hint, blocked.hint)
  const first = E.moveInTime(d, at(0, 0, 0, 0), frac(-1, 8))
  expect("раніше за початок такту — ні", first.doc === d && !!first.hint, first.hint)
  // За нотою нота: посувається все далі, місце — з тиші в кінці такту.
  const d2 = doc44([[[[n("4"), n("4", "D5"), n("4", "E5"), r("4")]], [[n("1", "C3")]]]])
  const push = E.moveInTime(d2, at(0, 0, 0, 0), q)
  expect("пізніше, коли за нею нота, — посуваються й наступні, пауза з кінця такту", voice(push.doc, 0, 0) === "r4 C5:4 D5:4 E5:4", voice(push.doc, 0, 0))
  const full = E.moveInTime(push.doc, at(0, 0, 0, 1), q)
  expect("…а в повному такті — ні, з поясненням", full.doc === push.doc && !!full.hint, full.hint)
  const onset = E.moveToOnset(d2, at(0, 0, 0, 2), frac(3, 4))
  expect("на місце іншої події (onset 3/4) — пауза перед нотою", voice(onset.doc, 0, 0) === "C5:4 D5:4 r4 E5:4", voice(onset.doc, 0, 0))
  const rest = E.moveInTime(d, at(0, 0, 0, 2), q)
  expect("паузу не посуваємо — з поясненням", rest.doc === d && !!rest.hint, rest.hint)
  // Ліга до наступної ноти: після зсуву вона висіла б — commit її знімає.
  const d3 = doc44([[[[n("4"), n("4"), r("2")]], [[n("1", "C3")]]]])
  const tied = E.toggleTie(d3, at(0, 0, 0, 0))
  const h = E.commit(E.historyOf(tied.doc, at(0, 0, 0, 1)), E.moveInTime(tied.doc, at(0, 0, 0, 1), q))
  expect("ліга в ноту, яку посунули, — знята", voice(h.present.doc, 0, 0) === "C5:4 r4 C5:4 r4", voice(h.present.doc, 0, 0))
  // Другий голос з невидимими паузами: вони й лишаються невидимими.
  const d4 = doc44([[[[n("1")], [n("4", "A4"), r("4", { hide: true }), r("2", { hide: true })]], [[n("1", "C3")]]]])
  const hid = E.moveInTime(d4, at(0, 0, 1, 0), q)
  expect("другий голос: невидимі паузи лишаються невидимими", voice(hid.doc, 0, 0, 1) === "r4h A4:4 r2h", voice(hid.doc, 0, 0, 1))
}

{
  // Контекстне меню (власник 25.11): «Поставити сюди ноту…», «Висота сюди», «Вставити перед нею ноту…»
  const P = (x: string) => parsePitch(x)!
  const d = doc44([[[[n("4"), r("4"), n("4", "E5"), r("4")]], [[n("1", "C3")]]]])
  const put = E.placeNote(d, at(0, 0, 0, 1), P("G5"))
  expect("меню: пауза → нота цієї висоти тієї ж тривалості", voice(put.doc, 0, 0) === "C5:4 G5:4 E5:4 r4" && put.sel?.path.i === 1, voice(put.doc, 0, 0))
  const pitch = E.placeNote(d, at(0, 0, 0, 2), P("A4"))
  expect("меню: у ноти — лише висота", voice(pitch.doc, 0, 0) === "C5:4 r4 A4:4 r4", voice(pitch.doc, 0, 0))
  const whole = E.placeNote(doc44([[[[r("m")]], [[n("1", "C3")]]]]), at(0, 0, 0, 0), P("F4"))
  expect("меню: пауза на весь такт → нота на весь такт", voice(whole.doc, 0, 0) === "F4:1", voice(whole.doc, 0, 0))
  const chord = doc44([[[[{ d: "2", n: ["C5", "E5"] }, r("2")]], [[n("1", "C3")]]]])
  const top = E.placeNote(chord, { path: { m: 0, s: 0, v: 0, i: 0 }, note: 1 }, P("G5"))
  expect("меню: нота акорду — лише вона", voice(top.doc, 0, 0) === "C5+G5:2 r2", voice(top.doc, 0, 0))
  expect("меню: акорд без вибраної ноти — без змін", E.placeNote(chord, at(0, 0, 0, 0), P("G5")).doc === chord)
  const tied = E.toggleTie(doc44([[[[n("2"), n("2")]], [[n("1", "C3")]]]]), at(0, 0, 0, 0))
  const moved = E.placeNote(tied.doc, at(0, 0, 0, 0), P("D5"))
  expect("меню: залігована нота — разом із продовженням", voice(moved.doc, 0, 0) === "D5~:2 D5:2", voice(moved.doc, 0, 0))
  const ins = E.insertNote(d, at(0, 0, 0, 2), "4", P("D5"))
  expect("меню: вставити ноту перед — наступні посунулись, місце з тиші в кінці", voice(ins.doc, 0, 0) === "C5:4 r4 D5:4 E5:4" && ins.sel?.path.i === 2 && problems(ins.doc, ins.sel).length === 0, `${voice(ins.doc, 0, 0)}, виділено ${ins.sel?.path.i}`)
  const full = E.insertNote(ins.doc, at(0, 0, 0, 0), "4", P("B4"))
  expect("меню: …у повному такті — ні, з поясненням", full.doc === ins.doc && !!full.hint, full.hint)
}

{
  // Контекстне меню на фразувальній лізі: «Прибрати» знімає і початок, і її кінець (вкладена ліга лишається).
  const d = doc44([[[[{ d: "4", n: ["C5"], sl: "(" }, { d: "4", n: ["D5"], sl: "(" }, { d: "4", n: ["E5"], sl: ")" }, { d: "4", n: ["F5"], sl: ")" }]], [[n("1", "C3")]]]])
  const outer = E.removeSlur(d, at(0, 0, 0, 0))
  const marks = (x: NotaDoc) => x.measures[0].s[0].v[0].map((e) => ("sl" in e ? (e.sl ?? "-") : "-")).join(" ")
  expect("меню: прибрати зовнішню фразувальну лігу — її початок і кінець, внутрішня лишилась", marks(outer.doc) === "- ( ) -", marks(outer.doc))
  const inner = E.removeSlur(d, at(0, 0, 0, 1))
  expect("меню: прибрати внутрішню — лише її пару", marks(inner.doc) === "( - - )", marks(inner.doc))
}

// ── Випадкові ланцюжки правок ───────────────────────────────────────────────────

const TEMPLATES = ["choir", "melody", "piano", "melody-piano", "guitar"] as const
const DURS = ["1", "2", "4", "8", "16", "2.", "4.", "8."]
function randomPath(doc: NotaDoc): EventPath | null {
  const m = Math.floor(rnd() * doc.measures.length)
  const ss = doc.measures[m].s
  const s = Math.floor(rnd() * ss.length)
  const vs = ss[s].v
  const v = Math.floor(rnd() * vs.length)
  const evs = vs[v]
  if (!evs.length) return null
  const i = Math.floor(rnd() * evs.length)
  const e = evs[i]
  if ("tup" in e) return { m, s, v, i, t: Math.floor(rnd() * e.e.length) }
  return { m, s, v, i }
}
type Op = { name: string; run: (doc: NotaDoc, sel: E.Selection) => E.EditResult | NotaDoc }
const OPS: Op[] = [
  { name: "нота", run: (d, s) => E.enterStep(d, s, Math.floor(rnd() * 7), { dur: pick(DURS) }) },
  { name: "пауза (0)", run: (d, s) => E.enter(d, s, [], { dur: pick(DURS), rest: true }) },
  { name: "Delete", run: (d, s) => E.remove(d, s) },
  { name: "вставити паузу", run: (d, s) => E.insertRest(d, s, pick(DURS)) },
  // контекстне меню: «Поставити сюди ноту…», «Вставити ноту … перед нею»
  { name: "нота сюди", run: (d, s) => E.placeNote(d, rnd() < 0.3 ? { ...s, note: Math.floor(rnd() * 3) } : s, fromDiatonic(20 + Math.floor(rnd() * 24))) },
  { name: "вставити ноту", run: (d, s) => E.insertNote(d, s, pick(DURS), fromDiatonic(20 + Math.floor(rnd() * 24))) },
  { name: "посунути в часі", run: (d, s) => E.moveInTime(d, s, frac((rnd() < 0.5 ? -1 : 1) * pick([1, 1, 2, 3]), pick([4, 8, 16]))) },
  { name: "тривалість", run: (d, s) => E.setDuration(d, s, pick(DURS)) },
  { name: "крапка", run: (d, s) => E.toggleDot(d, s) },
  { name: "нота↔пауза", run: (d, s) => E.toggleRest(d, s) },
  { name: "тріоль", run: (d, s) => E.makeTuplet(d, s) },
  { name: "без тріолі", run: (d, s) => E.removeTuplet(d, s) },
  { name: "ліга", run: (d, s) => E.toggleTie(d, s) },
  { name: "фраза", run: (d, s) => E.slurToNext(d, s) },
  { name: "прибрати фразу", run: (d, s) => E.removeSlur(d, s) },
  { name: "півтон", run: (d, s) => E.semitone(d, s, rnd() < 0.5 ? 1 : -1) },
  { name: "октава", run: (d, s) => E.octave(d, s, rnd() < 0.5 ? 1 : -1) },
  { name: "інтервал", run: (d, s) => E.addInterval(d, s, pick([3, 5, 8, -3])) },
  { name: "форшлаг", run: (d, s) => E.toggleGrace(d, s) },
  { name: "вставити такт", run: (d, s) => E.insertMeasures(d, s.path.m, 1) },
  { name: "видалити такт", run: (d, s) => (d.measures.length > 1 ? E.deleteMeasures(d, s.path.m, s.path.m) : d) },
  { name: "очистити такт", run: (d, s) => E.clearMeasures(d, s.path.m, s.path.m) },
  { name: "розмір", run: (d, s) => E.setTime(d, s.path.m, pick(["4/4", "3/4", "2/4", "6/8", "3/8", "5/4"])) },
  { name: "затакт", run: (d) => E.setPickup(d, rnd() < 0.7, pick([undefined, "4", "8", "2"])) },
  { name: "голос +", run: (d, s) => E.addVoice(d, s.path.m, s.path.s) },
  { name: "голос −", run: (d, s) => E.removeVoice(d, s.path.m, s.path.s, s.path.v) },
  {
    name: "копія/вставка",
    run: (d, s) => {
      const clip = rnd() < 0.5 ? E.copyMeasures(d, s.path.m, s.path.m) : E.copyEvents(d, s.path, randomPath(d) ?? s.path)
      const to = randomPath(d)
      return to ? E.paste(d, { path: to }, clip) : d
    },
  },
]

let crashes = 0
for (let run = 0, steps = 0; steps < STEPS; run++) {
  let doc = E.newScore({ template: pick(TEMPLATES), measures: 1 + Math.floor(rnd() * 4), time: pick(["4/4", "3/4", "6/8"]) })
  const trail: string[] = []
  for (let k = 0; k < 40 && steps < STEPS; k++, steps++) {
    const path = randomPath(doc)
    if (!path) break
    const op = pick(OPS)
    const sel: E.Selection = { path }
    trail.push(`${op.name}@${path.m}.${path.s}.${path.v}.${path.i}${path.t !== undefined ? `.${path.t}` : ""}`)
    let res: E.EditResult
    try {
      const r0 = op.run(doc, sel)
      const raw = "doc" in r0 && "sel" in r0 ? (r0 as E.EditResult) : { doc: r0 as NotaDoc, sel }
      // як у редакторі: правка лягає через історію (E.commit)
      res = E.commit(E.historyOf(doc, sel), raw).present
    } catch (e) {
      crashes++
      fail(`помилка в «${op.name}»: ${(e as Error).message}`, trail, doc)
      break
    }
    // ліга, що повисла саме після цієї правки (до неї її не було)
    const before = danglingTies(doc).length
    const after = danglingTies(res.doc)
    if (after.length > before) {
      tieFindings++
      const k = tieKinds.get(op.name) ?? { n: 0, trail: [...trail] }
      k.n++
      if (trail.length < k.trail.length) k.trail = [...trail]
      tieKinds.set(op.name, k)
    }
    const bad = problems(res.doc, res.sel)
    // перевіряємо лише те, що зламала ця правка (до неї все було цілим)
    if (bad.length) {
      fail(`«${op.name}» зламав документ: ${bad.slice(0, 3).join("; ")}`, trail, res.doc)
      break
    }
    doc = res.doc
  }
}
for (const [kind, k] of [...kinds].sort((a, b) => b[1].n - a[1].n)) {
  console.log(`\n✗ ${k.n}× ${kind}`)
  console.log(`   приклад: ${k.what}`)
  console.log(`   ланцюжок: ${k.trail.join(" → ")}`)
  if (k.doc) console.log(`   такти: ${JSON.stringify(k.doc.measures.slice(0, 4)).slice(0, 700)}`)
}
for (const [name, k] of [...tieKinds].sort((a, b) => b[1].n - a[1].n)) console.log(`\n~ ${k.n}× «${name}» лишає лігу без продовження\n   ланцюжок: ${k.trail.join(" → ")}`)
console.log(`\nсценаріїв ${scen}; випадкових правок ${STEPS}; падінь ${crashes}; усього знахідок ${failures}, видів ${kinds.size}`)
process.exit(failures ? 1 : 0)
