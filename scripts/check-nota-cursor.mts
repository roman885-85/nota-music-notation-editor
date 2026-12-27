// Перевірка місця гри (власник 27.12: «полоска текущего положения нот постоянно теряется и исчезает, во время игры
// тормозит и не соответствует текущей игре»): годинник гри (lib/nota/seq-clock.ts), котрий такт і які ноти звучать, шлях
// риски (components/nota/play-cursor.ts), місце після перемотування на паузі (public/live/nota-live-processor-v1.js).
//   node tools/sound/live/run.mjs ../../../scripts/check-nota-cursor.mts
// Те саме в живій програмі — з екрана й зі звуком — міряє desktop/scripts/cursor-check.mjs.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { Sequencer } from "spessasynth_lib"
import { CursorGeometry, frameAt, occurrenceAt, planStrip, soundingAt } from "../components/nota/play-cursor"
import type { ScoreIndex } from "../components/nota/score-index"
import { toMidi, type Timeline } from "../lib/nota/midi"
import { honestClock, playClock } from "../lib/nota/seq-clock"
import type { NotaDoc, NotaEvent, NotaMeasure } from "../lib/nota/types"

let failed = 0
function check(name: string, ok: boolean, extra: unknown = "") {
  console.log(`${ok ? "✓" : "✗"} ${name}${extra === "" ? "" : ` — ${typeof extra === "string" ? extra : JSON.stringify(extra)}`}`)
  if (!ok) failed++
}
const near = (name: string, got: number, want: number, by = 0.001) => check(name, Math.abs(got - want) <= by, `${got.toFixed(3)} (треба ${want.toFixed(3)})`)

// ── Годинник гри: справжній секвенсор бібліотеки, а замість звукового потоку — його повідомлення ──
;(globalThis as { window?: unknown }).window ??= { addEventListener: () => {} }
function engine(latency = 0) {
  const ctx = { currentTime: 0, outputLatency: latency, baseLatency: 0 }
  let back: (m: unknown) => void = () => {}
  const synth = {
    get currentTime() {
      return ctx.currentTime
    },
    assignNewSequencer: (cb: (m: unknown) => void) => ((back = cb), 0),
    post: () => {},
    handleMessage: (m: { type: string; data: unknown }) => m.type === "sequencerReturn" && back(m.data),
  }
  const seq = new Sequencer(synth as never, { skipToFirstNoteOn: false })
  honestClock(ctx as never, synth as never, seq)
  return {
    seq,
    at: (t: number) => (ctx.currentTime = t),
    t: () => playClock(ctx as never, seq).t,
    rate: () => playClock(ctx as never, seq).rate,
    /** Звуковий потік сказав це в мить said, а дійшло воно тепер. */
    say: (type: string, data: unknown, said: number) => synth.handleMessage({ type: "sequencerReturn", currentTime: said, data: { type, data, id: 0 } } as never),
  }
}
{
  const e = engine()
  e.at(10)
  e.seq.play()
  e.at(12)
  near("грає: дві секунди від «Грати»", e.t(), 2)
  e.at(14.5)
  e.say("sync", 2, 12)
  near("«мій час 2,0», що чекало в черзі 2,5 с, годинник не відкидає назад", e.t(), 4.5)
  e.say("sync", 3, 13.5)
  e.at(15)
  near("звук справді пішов на пів секунди пізніше — годинник за ним", e.t(), 4.5)
  e.at(20)
  e.seq.currentTime = 60
  near("перемотали — одразу там", e.t(), 60)
  e.at(20.4)
  e.say("sync", 9.4, 19.9)
  near("сказане до перемотування — не про нас", e.t(), 60.4)
  e.at(21)
  e.say("timeChange", { newTime: 60 }, 20.05)
  near("відповідь на перемотування — від миті, коли її сказано", e.t(), 60.95)
  e.at(22)
  e.seq.currentTime = 70
  e.at(22.5)
  e.seq.currentTime = 90
  e.at(22.6)
  e.say("timeChange", { newTime: 70 }, 22.03)
  near("двічі перемотали поспіль — відповідь на перше не вертає туди", e.t(), 90.1)
  e.at(23)
  e.seq.playbackRate = 1.5
  near("темп 150 % — місце те саме", e.t(), 90.5)
  e.at(25)
  e.say("sync", 90.4, 22.9)
  near("темп 150 % — далі в півтора раза швидше", e.t(), 93.5)
  e.seq.play()
  near("друге «Грати» посеред гри нічого не міняє", e.t(), 93.5)
  e.seq.pause()
  e.at(27)
  near("пауза — стоїть", e.t(), 93.5)
  check("пауза — темп 0", e.rate() === 0)
  e.seq.play()
  e.at(27.4)
  e.say("pause", { isFinished: false }, 25.02)
  check("луна «Паузи», що прийшла вже після «Грати», гри не спиняє", !e.seq.paused && Math.abs(e.t() - 94.1) < 0.001, e.t().toFixed(3))
  e.at(30)
  e.say("pause", { isFinished: true }, 29.99)
  check("кінець п'єси — стоїть", e.seq.paused && e.seq.isFinished)
  e.seq.currentTime = 12
  near("перемотали на паузі — там і стоїть", e.t(), 12)
  e.at(31)
  e.seq.play()
  e.at(31.5)
  near("і грає звідти (темп і далі 150 %)", e.t(), 12.75)
  const far = engine(0.2)
  far.at(1)
  far.seq.play()
  far.at(3)
  near("навушники із запізненням 0,2 с: показуємо те, що чути", far.t(), 1.8)
}

// ── Перемотування на паузі у звуковому потоці ──
{
  type Core = { setTimeTo: (time: number, ticks?: number) => boolean; pausedTime?: number; paused: boolean; currentTime: number }
  const made: Record<string, new () => { process: (...a: unknown[]) => boolean; core: { sequencers: Core[] } }> = {}
  const sandbox: Record<string, unknown> = {
    registerProcessor: (name: string, ctor: never) => (made[name] = ctor),
    AudioWorkletProcessor: class {
      port = { postMessage: () => {} }
    },
    currentFrame: 0,
    sampleRate: 48000,
  }
  sandbox.globalThis = sandbox
  runInNewContext(readFileSync(join(process.cwd(), "public/live/nota-live-processor-v1.js"), "utf8"), sandbox)
  // Як у бібліотеці: стає на найближчу подію не раніше за потрібну мить (тут події — кожні дві секунди).
  const seq: Core = {
    paused: true,
    currentTime: 0,
    setTimeTo(time) {
      const event = Math.ceil(time / 2) * 2
      if (seq.paused) seq.pausedTime = event
      return true
    },
  }
  ;(sandbox.registerProcessor as (name: string, ctor: unknown) => void)(
    "synth",
    class {
      core = { sequencers: [seq] }
      process() {
        return true
      }
    },
  )
  new made.synth().process([], [], {})
  seq.setTimeTo(5.3)
  near("перемотали на паузі між нотами — секвенсор стоїть саме там, а не на наступній ноті", seq.pausedTime ?? NaN, 5.3)
}

// ── Котрий такт і які ноти ──
const q = (n: string, d = "4"): NotaEvent => ({ d, n: [n] })
const rest = (d = "m"): NotaEvent => ({ d, r: true })
const bar = (a: NotaEvent[], b: NotaEvent[], extra: Partial<NotaMeasure> = {}): NotaMeasure => ({ ...extra, s: [{ v: [a] }, { v: [b] }] })
const doc: NotaDoc = {
  nota: 1,
  meta: { title: "проба" },
  parts: [
    { id: "P1", name: "Флейта", program: 73, staves: [{ clef: "G" }] },
    { id: "P2", name: "Віолончель", program: 42, staves: [{ clef: "F" }] },
  ],
  measures: [
    bar([q("C5"), q("D5"), q("E5"), q("F5")], [q("C3", "1")], { time: "4/4", tempo: { bpm: 120, beat: "4" } }),
    bar([q("G5", "2"), rest("2")], [rest("4"), q("G3", "2."), ], { repStart: true }),
    bar([rest()], [q("E3", "2"), q("D3", "2")]),
    bar([q("C5", "1")], [q("C3", "1")], { repEnd: 2 }),
    bar([q("E5", "2"), q("D5", "2")], [q("G2", "1")]),
    bar([q("C5", "1")], [q("C3", "1")], { bar: "final" }),
  ],
}
const timeline: Timeline = toMidi(doc, { humanize: true }).timeline
check("повтор розгорнуто", timeline.measures.map((m) => m.index).join(" ") === "0 1 2 3 1 2 3 4 5", timeline.measures.map((m) => m.index))
{
  let bad = 0
  for (let t = -0.5; t < timeline.duration + 1; t += 0.037) {
    let k = 0
    timeline.measures.forEach((m, i) => m.start <= t && (k = i))
    if (occurrenceAt(timeline, t) !== k) bad++
  }
  check("такт у кожну мить — той, що й перебором", bad === 0)
  check("порожня шкала — такту немає", occurrenceAt({ ...timeline, measures: [] }, 1) === -1)
  bad = 0
  for (const linger of [0, 0.15])
    for (let t = -0.5; t < timeline.duration + 1; t += 0.037) {
      const want = timeline.events.filter((e) => e.start <= t && e.end + linger > t)
      if (soundingAt(timeline, t, linger).map((e) => `${e.id}@${e.start}`).join() !== want.map((e) => `${e.id}@${e.start}`).join()) bad++
    }
  check("ноти, що звучать, у кожну мить — ті, що й перебором", bad === 0)
}

// ── Шлях риски: ноти на екрані — рядки по три такти, такт — 200 px ──
const PER_ROW = 3
/** На скільки прогорнуто ноти: у вікні все стоїть на стільки вище. */
let scrolled = 0
const systems = [0, 1].map((k) => ({ k, getBoundingClientRect: () => ({ left: 100, right: 740, top: 50 + k * 300 - scrolled, bottom: 250 + k * 300 - scrolled, width: 640, height: 200 }), querySelectorAll: () => [] }))
type Fake = { getBoundingClientRect: () => DOMRect; querySelector: () => null; querySelectorAll: () => never[]; closest: (s: string) => unknown }
const shape = (left: number, right: number, sys: (typeof systems)[number]): Fake => ({
  getBoundingClientRect: () => ({ left, right, top: sys.k * 300 + 60 - scrolled, bottom: sys.k * 300 + 240 - scrolled, width: right - left, height: 180 }) as DOMRect,
  querySelector: () => null,
  querySelectorAll: () => [],
  closest: (s) => (s === "g.system" ? sys : null),
})
const barLeft = (m: number) => 140 + (m % PER_ROW) * 200
const find = (id: string): Fake[] => {
  const m = /^m(\d+)$/.exec(id)
  if (m) return Number(m[1]) < doc.measures.length ? [shape(barLeft(Number(m[1])), barLeft(Number(m[1])) + 200, systems[Math.floor(Number(m[1]) / PER_ROW)])] : []
  const e = /^e(\d+)_(\d+)_(\d+)_(\d+)/.exec(id)
  if (!e) return []
  const [mi, s, v, i] = e.slice(1).map(Number)
  // Нота стоїть там, де її доля в такті.
  const whole = (d: string) => (d === "m" ? 1 : (1 / parseInt(d, 10)) * (d.endsWith(".") ? 1.5 : 1))
  const from = doc.measures[mi].s[s].v[v].slice(0, i).reduce((a, x) => a + whole((x as { d: string }).d), 0)
  const x = barLeft(mi) + 20 + from * 170
  return [shape(x - 5, x + 5, systems[Math.floor(mi / PER_ROW)])]
}
const frame = { getBoundingClientRect: () => ({ left: 100, top: -scrolled }) }
const geo = new CursorGeometry({ find } as unknown as ScoreIndex, frame as unknown as Element)
const plans = timeline.measures.map((_, k) => planStrip(geo, timeline, k))
check("шлях є від кожного такту", plans.every(Boolean))
{
  const [first] = plans
  check("рух — у межах рядка нот: такти 1–3, четвертий — уже новий рядок", first!.first === 0 && first!.last === 2, [first!.first, first!.last])
  check("висота — увесь рядок із запасом", first!.top === 42 && first!.height === 216, [first!.top, first!.height])
  let back = 0
  let away = 0
  for (const p of plans) {
    for (let i = 1; i < p!.line.length; i++) {
      const [a, b] = [p!.line[i - 1], p!.line[i]]
      if (b.t < a.t - 1e-9 || (b.x < a.x - 1e-9 && b.t > a.t)) back++
    }
    const box = [p!.bar[0].x, p!.bar[p!.bar.length - 1].x + p!.bar[p!.bar.length - 1].w]
    for (const f of p!.line) if (f.x < Math.min(box[0], 40) - 1 || f.x > 640 + 1) away++
  }
  check("назад риска не їде", back === 0, back)
  check("за рядок не виїздить", away === 0, away)
  // У мить, коли нота вступає, риска стоїть на ній (долі, де грають кілька, — на тій, що вступила першою, до 60 мс).
  const worst = timeline.events.reduce((max, e) => {
    const k = occurrenceAt(timeline, e.start + 0.001)
    const m = timeline.measures[k]
    if (m.index !== e.measure) return max
    const f = frameAt(plans[k]!.line, e.start)
    const r = find(e.id)[0].getBoundingClientRect()
    return Math.max(max, Math.abs(f.x - ((r.left + r.right) / 2 - 100)))
  }, 0)
  check("коли нота вступає, риска на ній", worst <= 4, `найдалі ${worst.toFixed(1)} px`)
  const b = frameAt(plans[1]!.bar, timeline.measures[1].start + 0.5)
  check("підсвічено саме той такт", b.x === 240 && b.w === 200, b)
}
{
  // Повтор: після четвертого такту — знову другий (на рядок вище); після кінця шляху риска чекає в кінці рядка.
  const p = plans[3]!
  check("перед повтором рух кінчається в кінці такту", p.first === 3 && p.last === 3, [p.first, p.last])
  const end = frameAt(p.line, timeline.measures[3].end + 5)
  check("і риска чекає там, а не зникає", end.x === p.line[p.line.length - 1].x && end.x > 200, end)
}
{
  // Оркестр бере долю не мить у мить: десяток нот за 40 мс — одна точка шляху, а не десять ривків.
  const crowd: Timeline = { ...timeline, events: Array.from({ length: 12 }, (_, i) => ({ id: `e0_0_0_${i % 2}`, start: (i % 2) * 0.5 + i * 0.003, end: 1, measure: 0, line: 0, keys: [60] })).sort((a, b) => a.start - b.start), measures: [timeline.measures[0]] }
  const pts = new CursorGeometry({ find } as unknown as ScoreIndex, frame as unknown as Element).track(crowd, 0)
  check("доля, яку беруть не мить у мить, — одна точка", pts.length === 3, pts.map((p) => `${p.t.toFixed(3)}:${p.x.toFixed(0)}`).join(" "))
}
{
  // Грали з третього такту, ноти прогорнулись, а тепер — з першого того самого рядка (28.12: риска ставала на 1276 px нижче).
  const g = new CursorGeometry({ find } as unknown as ScoreIndex, frame as unknown as Element)
  const late = planStrip(g, timeline, 2)!
  scrolled = 500
  const early = planStrip(g, timeline, 0)!
  scrolled = 0
  check("ноти прогорнули — рядок там само, з якого такту не почати", late.top === 42 && early.top === 42 && early.height === 216, [late.top, early.top, early.height])
}
check("такту на рисунку ще немає (ноти щойно змінили) — найближчий перед ним", geo.measure(17)?.left === geo.measure(5)?.left)

console.log(failed ? `\n✗ не пройшло: ${failed}` : "\n✓ усе гаразд")
process.exit(failed ? 1 : 0)
