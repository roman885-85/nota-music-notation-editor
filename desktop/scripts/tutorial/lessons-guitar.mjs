// Гітарний курс Nota — уроки 39–62 (власник 26.11: «Нужны ещё столько же уроков по работе с гитарой»): гітара до пісні,
// які бувають гітари, строї, каподастр, семиструнна, бас; набір з грифа й клавіатури, акорди, струни, два голоси,
// перебір, бій, пісня з акордами; хамер-он і пул-оф, слайди, підтяжки, вібрато й P.M., флажолети, мертві ноти,
// аплікатура; Guitar Pro, розучування, дві гітари. Ноти гітари тут — у ключі з вісімкою (G8): висоти як звучать,
// шоста відкрита — E2. Уроки зі звуком (sound) знімають і звук програми з живими інструментами (lib.mjs, TUT_SOUNDS).
import { writeFileSync } from "node:fs"
import { CHORALE, LESSONS, NOTE_SEC, PLAY, SEC, STOP, choose, esc, ev, fill, fromTemplate, fretPoint, hover, mark, menuItem, menuSub, modKey, n, r, reveal, see, shiftClick, stubDialogs, tap, urokTmp, viaMenu, zoom } from "./lessons.mjs"

const MARKS = SEC("Позначки")
const PARTS = SEC("Партії")

/** Ноти для гітари: одна партія (чи parts), ключ з вісімкою, табулатура під нотами. */
const guitar = (title, measures, { program = 24, time = "4/4", key = 0, bpm, tab = {}, name = "Гітара", parts, meta = {} } = {}) => ({
  nota: 1,
  meta: { title, ...meta },
  parts: parts ?? [{ id: "P1", name, abbr: "Гіт.", program, staves: [{ clef: "G8", tab }] }],
  measures: measures.map((v, k) => ({ ...(k === 0 ? { time, key, ...(bpm ? { tempo: { bpm, beat: "4" } } : {}) } : {}), ...(Array.isArray(v) ? { s: [{ v: [v] }] } : v) })),
})
/** Акорд зі струнами: chord("8", "G2 B2 D3", [6, 5, 4]). */
const chord = (d, p, strNo, more = {}) => n(d, p, { strNo, ...more })
/** Те саме кілька разів (бій вісімками). */
const times = (k, e) => Array.from({ length: k }, () => JSON.parse(JSON.stringify(e)))

/** Точка відкритої струни на грифі — лівіше порожка (клік там — лад 0). */
const openPoint = (t, string) =>
  t.win.evaluate((string) => {
    const svg = document.querySelector("svg .strings")?.closest("svg")
    if (!svg) return null
    const ys = [...svg.querySelectorAll(".strings line")].map((l) => { const r = l.getBoundingClientRect(); return r.top + r.height / 2 }).sort((a, b) => a - b)
    const xs = [...svg.querySelectorAll(".frets line")].map((l) => { const r = l.getBoundingClientRect(); return r.left + r.width / 2 }).sort((a, b) => a - b)
    if (ys.length < string || !xs.length) return null
    return { x: xs[0] - 12, y: ys[string - 1] }
  }, string)
/** Лад на грифі: 0 — відкрита струна. */
const fret = (t, string, f) => (f === 0 ? openPoint(t, string) : fretPoint(t, string, f))
/** Клацнути лади по черзі: [[струна, лад], …] — курсор набору йде далі сам. */
const frets = async (t, list, wait = 420) => {
  for (const [s, f] of list) await t.click(await fret(t, s, f), { wait, steps: 10 })
}
/** Акорд із грифа: перша нота — клік, решта — із Shift. */
const chordOnBoard = async (t, [[s0, f0], ...rest]) => {
  await t.click(await fret(t, s0, f0), { wait: 350, steps: 10 })
  for (const [s, f] of rest) await shiftClick(t, await fret(t, s, f))
}
/** Знак у нотах за ідентифікатором (Zgtr-e0_0_0_0-hopo, Zgl-e0_0_0_0…) чи цифра табулатури. */
const sign = (id) => `.nota-score [data-id="${id}"]`
const digit = (id, k = 0) => `.nota-score [data-id="Y${id}f${k}"]`
/** Напис у нотах (над табулатурою «Capo II», «⑥ = D», «scoop»…) — середина першого, що містить text. */
const textAt = (t, text) =>
  t.win.evaluate((text) => {
    const el = [...document.querySelectorAll(".nota-score svg text")].find((x) => (x.textContent ?? "").includes(text))
    const r = el?.getBoundingClientRect()
    return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null
  }, text)
/** Послухати: (виділити ноту from) — «Грати» вгорі — sec секунд — «Стоп». */
const listen = async (t, sec, from) => {
  // Слухати — після слів диктора (дія кроку йде під час фрази).
  await t.quiet?.()
  if (from) await t.click(ev(from), { wait: 300 })
  await t.click(PLAY, { wait: 200 })
  await t.sleep(sec * 1000)
  await t.click(STOP, { wait: 500 })
}
/** Клавіші швидко одна за одною (Alt+1, Alt+2 — дванадцятий лад: між ними менше 0,8 с), значки — разом. */
const quickKeys = async (t, combos, badges) => {
  await t.win.evaluate((k) => window.__tut.keys(k), badges)
  for (const c of combos) {
    await t.win.keyboard.press(c)
    await t.sleep(220)
  }
  await t.sleep(650)
  await t.win.evaluate(() => window.__tut.keys([]))
  await t.sleep(150)
}
/**
 * Показати місце в панелі «Властивості»: вона прокручується сама (прилипає під панеллю набору), тож гортати треба її,
 * а не сторінку — плавно, щоб елемент став угорі панелі.
 */
const showInAside = async (t, sel) => {
  await t.win.evaluate((sel) => {
    const el = document.querySelector(sel)
    const aside = el?.closest("aside")
    if (!el || !aside) return
    aside.scrollBy({ top: el.getBoundingClientRect().top - aside.getBoundingClientRect().top - 8, behavior: "smooth" })
  }, sel)
  await t.sleep(900)
}
/** Ряд «Гітара» в «Позначках». */
const guitarRow = (t) => showInAside(t, `${MARKS} [title^="Легато лівою рукою"]`)

// ── Ноти уроків ──
const AM_ARP = [
  [n("8", "A2"), n("8", "E3"), n("8", "A3"), n("8", "C4"), n("8", "E4"), n("8", "C4"), n("8", "A3"), n("8", "E3")],
  [n("8", "E2"), n("8", "B2"), n("8", "E3"), n("8", "G#3"), n("8", "B3"), n("8", "G#3"), n("8", "E3"), n("8", "B2")],
  [n("8", "A2"), n("8", "E3"), n("8", "A3"), n("8", "C4"), n("8", "E4"), n("8", "A4"), n("4", "E4")],
  [chord("1", "A2 E3 A3 C4 E4", [5, 4, 3, 2, 1])],
]
const SOUNDS = guitar("Звук гітари", AM_ARP, { bpm: 96 })
const RIFF = guitar("Строї", [
  [n("4", "E2"), n("4", "E2"), n("4", "G2"), n("4", "A2")],
  [chord("2", "E2 B2 E3", [6, 5, 4]), chord("2", "A2 E3 A3", [5, 4, 3])],
  [n("4", "D3"), n("4", "E3"), n("4", "G3"), n("4", "B3")],
  [chord("1", "E2 B2 E3 G3 B3 E4", [6, 5, 4, 3, 2, 1])],
])
// Ре-мажор формою до-мажору (з каподастром на другому ладу): струни задано — «до» з каподастром, «ре» без нього.
const CAPO = guitar("Каподастр", [
  [chord("2", "D3 F#3 A3 D4 F#4", [5, 4, 3, 2, 1], { h: "D" }), chord("2", "D3 F#3 A3 D4 F#4", [5, 4, 3, 2, 1])],
  [chord("2", "A2 E3 A3 C#4 E4", [6, 5, 4, 3, 1], { h: "A" }), chord("2", "B2 F#3 B3 D4 F#4", [5, 4, 3, 2, 1], { h: "Bm" })],
  [chord("1", "D3 F#3 A3 D4 F#4", [5, 4, 3, 2, 1], { h: "D" })],
], { program: 25, key: 2, bpm: 80 })
const SEVEN = guitar("Семиструнна", [
  [n("8", "G2"), n("8", "D3"), n("8", "G3"), n("8", "B3"), n("8", "D4"), n("8", "B3"), n("8", "G3"), n("8", "D3")],
  [n("8", "G2"), n("8", "D3"), n("8", "G3"), n("8", "B3"), n("4", "G4"), n("4", "D4")],
  [chord("1", "G2 D3 G3 B3 D4", [6, 4, 3, 2, 1])],
], { time: "4/4", key: 1, bpm: 90 })

LESSONS.push(
  {
    id: "39-hitara-do-pisni",
    title: "Гітара до пісні",
    sub: "Партія гітари до хору: інструмент, табулатура, акомпанемент",
    sound: true,
    doc: CHORALE,
    async run(t) {
      await t.step("Додамо до хору гітару. Праворуч, у розділі «Партії», — кнопка «партія».", async () => {
        await showInAside(t, PARTS)
        await tap(t, PARTS, "партія (скрипковий)", { wait: 900 })
      })
      await t.step("Нова партія — унизу. Інструмент — «Гітара (нейлон)».", async () => {
        await choose(t, PARTS, "Інструмент", "Гітара (нейлон)", { last: true })
        await t.sleep(1800)
      })
      await t.step("З'явилися списки гітари. Табулатура — «під нотами»; назва партії — «Гітара».", async () => {
        await choose(t, PARTS, "Табулатура", "табулатура під нотами", { last: true })
        await fill(t, await mark(t, PARTS, "Назва партії", { kind: "input", last: true }), "Гітара")
      })
      await t.step("Під хором з'явився нотоносець гітари, а під ним — табулатура.", async () => {
        await see(t)
        await reveal(t, '.nota-score [data-id="e0_1_0_0"]')
        await t.move('.nota-score [data-id="e0_2_0_0"]', 22)
        const p = await t.win.evaluate(() => {
          const r = document.querySelector('.nota-score [data-id="e0_2_0_0"]')?.getBoundingClientRect()
          return r && { x: r.left + r.width / 2, y: r.bottom + 70 }
        })
        if (p) await t.move(p, 16)
      })
      await t.step("Натисніть на паузу гітари — замість клавіатури з'явиться гриф.", async () => {
        await t.click('.nota-score [data-id="e0_2_0_0"]', { wait: 700 })
        await t.move("svg .strings", 22)
      })
      await t.step("Шістка — половинна: бас соль, шоста струна, третій лад. Потім п'ятірка — четвертна — і акорд: перша нота кліком, решта — із Шифтом.", async () => {
        await t.key("6", ["6"])
        await t.click(await fret(t, 6, 3), { wait: 450, steps: 10 })
        await t.key("5", ["5"])
        await chordOnBoard(t, [[4, 0], [3, 0], [2, 0]])
      }, { cap: "6 — половинна: бас соль (6-та струна, 3-й лад). Потім 5 — четвертна — і акорд: перша нота кліком, решта — із Shift." })
      await t.step("Другий такт — бас до на п'ятій струні й акорд до-мажор.", async () => {
        await t.key("6", ["6"])
        await t.click(await fret(t, 5, 3), { wait: 450, steps: 10 })
        await t.key("5", ["5"])
        await chordOnBoard(t, [[4, 2], [3, 0], [2, 1]])
      })
      await t.step("«Грати» — хор і гітара разом: ноти, що звучать, підсвічуються.", async () => {
        await see(t)
        await listen(t, 5, "e0_0_0_0")
      })
    },
  },
  {
    id: "40-yaka-hitara",
    title: "Які бувають гітари",
    sub: "Нейлон, метал, дванадцятиструнна, електрогітари",
    doc: SOUNDS,
    async run(t) {
      await t.step("Інструмент партії — у розділі «Партії». Тут — класична гітара з нейлоновими струнами: м'який, теплий звук.", async () => {
        await showInAside(t, PARTS)
        await hover(t, PARTS, "Інструмент", { kind: "select" })
      })
      await t.step("Металеві струни — звук яскравіший і дзвінкіший.", async () => {
        await choose(t, PARTS, "Інструмент", "Гітара (метал)")
      })
      await t.step("Дванадцятиструнна: кожна струна подвоєна, звук наче хор.", async () => {
        await choose(t, PARTS, "Інструмент", "Гітара 12-струнна")
      })
      await t.step("Електрогітари: чиста — для перебору й акордів…", async () => {
        await choose(t, PARTS, "Інструмент", "Електрогітара (чиста)")
      })
      await t.step("…з овердрайвом чи дисторшном — для року.", async () => {
        await choose(t, PARTS, "Інструмент", "Електрогітара (овердрайв)")
      })
      await t.step("Кнопка з гучномовцем — коротка проба інструмента. Ноти від вибору інструмента не змінюються.", async () => {
        await hover(t, PARTS, "Послухати інструмент")
      })
      await t.step("Записи справжніх гітар — доповнення «Живі інструменти»: меню «Файл», «Доповнення».")
    },
  },
  {
    id: "41-stroi",
    title: "Строї гітари",
    sub: "Drop D, відкриті строї, на півтону нижче",
    doc: RIFF,
    async run(t) {
      await t.step("Строй — це те, як настроєні відкриті струни. Він — у розділі «Партії», поруч із табулатурою. Типовий — стандартний: мі, ля, ре, соль, сі, мі.", async () => {
        await showInAside(t, PARTS)
        await hover(t, PARTS, "Строй", { kind: "select" })
      })
      await t.step("Дроп ді: шосту струну опущено на тон, до ре.", async () => {
        await choose(t, PARTS, "Строй", "Drop D")
      }, { cap: "Drop D: шосту струну опущено на тон, до ре." })
      await t.step("Над табулатурою з'явилося: шоста струна — ре. Ноти ті самі, а лади змінилися: мі тепер на другому ладу.", async () => {
        await see(t)
        const p = await textAt(t, "= D")
        if (p) await t.move(p, 22)
        await t.move(digit("e0_0_0_0"), 20)
      })
      await t.step("Гриф унизу теж перестроєно.", async () => {
        await t.move("svg .strings", 22)
      })
      await t.step("Відкриті строї — соль, ре чи мі: відкриті струни разом звучать акордом.", async () => {
        await showInAside(t, PARTS)
        await choose(t, PARTS, "Строй", "Відкритий G")
      }, { cap: "Відкриті строї — G, D чи E: відкриті струни разом звучать акордом." })
      await t.step("«На півтону нижче» — так грають багато гуртів. Повернути стандартний — у тому самому списку.", async () => {
        await choose(t, PARTS, "Строй", "На півтону нижче")
        await see(t)
        await t.move(digit("e0_0_0_0"), 20)
        await t.sleep(400)
        await showInAside(t, PARTS)
        await choose(t, PARTS, "Строй", "Стандартний")
      })
    },
  },
  {
    id: "42-kapodastr",
    title: "Каподастр",
    sub: "Лади від каподастра; каподастр чи інша тональність",
    sound: true,
    doc: CAPO,
    async run(t) {
      await t.step("Каподастр притискає всі струни на одному ладу: гітара звучить вище, а пальці ставлять звичні акорди. Ось ре-мажор без каподастра — незручна форма.", async () => {
        await t.move(digit("e0_0_0_0", 0), 22)
        await t.move(digit("e0_0_0_0", 4), 18)
      })
      await t.step("У «Партіях» — «каподастр: другий лад».", async () => {
        await showInAside(t, PARTS)
        await choose(t, PARTS, "Каподастр", "каподастр: 2 лад")
      }, { cap: "У «Партіях» — «каподастр: 2 лад»." })
      await t.step("Над табулатурою — «Капо два», а лади рахуються від каподастра: ре-мажор став знайомою формою до-мажору.", async () => {
        await see(t)
        const p = await textAt(t, "Capo")
        if (p) await t.move(p, 22)
        await t.move(digit("e0_0_0_0", 0), 20)
      }, { cap: "Над табулатурою — «Capo II», а лади рахуються від каподастра: ре-мажор став знайомою формою до-мажору." })
      await t.step("Гриф — так само: нуль — це лад каподастра. А звук не змінився: ноти ті самі.", async () => {
        await t.move("svg .strings", 22)
      })
      await t.step("Можна й навпаки: без каподастра опустити тональність. Програвач, «Тональність» — мінус двічі.", async () => {
        await showInAside(t, PARTS)
        await choose(t, PARTS, "Каподастр", "без каподастра")
        // «На півтон нижче» є й на панелі набору (нота) — потрібна кнопка програвача, вона нижча на сторінці.
        const down = await mark(t, null, "На півтон нижче", { last: true })
        await reveal(t, down)
        await t.click(down, { wait: 700 })
        await t.click(down, { wait: 900 })
      })
      await t.step("Ре-мажор став до-мажором — ті самі лади, але звучить на тон нижче, зручніше для співу.", async () => {
        await see(t)
        await t.move(digit("e0_0_0_0", 0), 20)
        await t.move(digit("e0_0_0_0", 4), 16)
      })
    },
  },
  {
    id: "43-semystrunna",
    title: "Семиструнна гітара",
    sub: "Російський строй, сім ліній табулатури, сьома струна",
    sound: true,
    doc: SEVEN,
    async run(t) {
      await t.step("Семиструнна гітара — у списку строїв: «Російська семиструнна» — ре, соль, сі, ре, соль, сі, ре.", async () => {
        await showInAside(t, PARTS)
        await choose(t, PARTS, "Строй", "Російська семиструнна")
      })
      await t.step("Табулатура тепер на сім ліній, а гриф — на сім струн.", async () => {
        await see(t)
        await t.move(digit("e0_0_0_0"), 22)
        await t.move("svg .strings", 22)
      })
      await t.step("Відкриті струни разом звучать соль-мажором: у табулатурі — самі нулі. На цьому й тримаються романси та бардівські пісні.", async () => {
        await t.move(digit("e0_0_0_2"), 18)
        await t.move(digit("e0_0_0_4"), 16)
      })
      await t.step("Сьома струна — як і решта: виділіть ноту й виберіть «струна сім» — лад порахується сам.", async () => {
        await t.click(ev("e2_0_0_0n0"), { wait: 500 })
        await guitarRow(t)
        await choose(t, MARKS, "Струна", "струна 7")
        await see(t)
        await t.move(digit("e2_0_0_0", 0), 20)
      }, { cap: "Сьома струна — як і решта: виділіть ноту й виберіть «струна 7» — лад порахується сам.", capTop: true })
      await t.step("Семиструнна з низьким сі — у тому самому списку строїв.", async () => {
        await showInAside(t, PARTS)
        await choose(t, PARTS, "Строй", "Семиструнна (B E A D G B E)")
        await see(t)
      })
    },
  },
  {
    id: "44-bas-hitara",
    title: "Бас-гітара",
    sub: "Табулатура на чотири струни, басовий гриф, строї баса",
    sound: true,
    doc: null,
    async setup(t) {
      await fromTemplate(t, "Гурт з ударними", "Гурт", "4")
    },
    async run(t) {
      await t.step("Шаблон «Гурт з ударними»: мелодія, фортепіано, бас-гітара й ударні. Під басом — табулатура на чотири струни.", async () => {
        await t.move('.nota-score [data-id="e0_3_0_0"]', 22)
        await t.move('.nota-score [data-id="Ye0_3_0_0f0"], .nota-score [data-id="e0_3_0_0"]', 14)
      })
      await t.step("Натисніть на паузу баса — замість клавіатури з'явиться басовий гриф.", async () => {
        await t.click('.nota-score [data-id="e0_3_0_0"]', { wait: 700 })
        await t.move("svg .strings", 22)
      })
      await t.step("Четвертні — п'ятірка. Клацайте: мі, мі, соль, ля — курсор іде далі сам.", async () => {
        await t.key("5", ["5"])
        await frets(t, [[4, 0], [4, 0], [4, 3], [3, 0]])
      }, { cap: "Четвертні — 5. Клацайте: мі, мі, соль, ля — курсор іде далі сам." })
      await t.step("Бас пишуть на октаву вище, ніж він звучить: у «Партіях» уже стоїть «На октаву нижче».", async () => {
        await showInAside(t, PARTS)
        await hover(t, PARTS, "Як звучить", { kind: "select", last: true })
      })
      await t.step("Строй баса — чотири струни, п'ять чи Дроп ді.", async () => {
        await choose(t, PARTS, "Строй", "Бас п'ятиструнний")
        await see(t)
        await t.move("svg .strings", 20)
      }, { cap: "Строй баса — чотири струни, п'ять чи Drop D." })
      await t.step("«Грати» — на грифі видно, які лади звучать.", async () => {
        await listen(t, 3.5, "e0_3_0_0")
      })
    },
  },
)

// Мелодія вгорі грифа: табулатура сама бере її на першій струні (уроки 48, 61).
const HIGH = guitar("Позиції", [
  [n("4", "G4"), n("4", "A4"), n("4", "B4"), n("4", "C5")],
  [n("4", "D5"), n("4", "C5"), n("4", "B4"), n("4", "A4")],
  [n("1", "G4")],
], { program: 27, bpm: 90 })
// Мелодія для двох голосів (урок 49): бас допише людина.
const TWO = guitar("Два голоси", [
  [n("4", "E4"), n("4", "D4"), n("4", "C4"), n("4", "B3")],
  [n("4", "A3"), n("4", "B3"), n("4", "C4"), n("4", "E4")],
  [n("1", "A3")],
], { bpm: 80 })

LESSONS.push(
  {
    id: "45-melodiia-z-hryfa",
    title: "Мелодія з грифа",
    sub: "Тривалість, лади, відкриті струни, крапка, правка",
    sound: true,
    doc: null,
    async setup(t) {
      await fromTemplate(t, "Гітара — ноти й табулатура", "Ода до радості", "4")
      await zoom(t, 1)
    },
    async run(t) {
      await t.step("Натисніть на першу паузу — це курсор набору. Тривалість — цифрою: п'ять — четвертна.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"]', { wait: 500 })
        await t.key("5", ["5"])
      }, { cap: "Натисніть на першу паузу — це курсор набору. Тривалість — цифрою: 5 — четвертна." })
      await t.step("Клацайте по ладах: відкрита струна — лівіше першого ладу. Ноти стають одна за одною.", async () => {
        await frets(t, [[1, 0], [1, 0], [1, 1], [1, 3], [1, 3], [1, 1], [1, 0], [2, 3]])
      })
      await t.step("Далі — до, до, ре, мі.", async () => {
        await frets(t, [[2, 1], [2, 1], [2, 3], [1, 0]])
      })
      await t.step("Крапка подовжує ноту наполовину: крапка й мі, потім четвірка — восьма ре, і шістка — половинна ре.", async () => {
        await t.key(".", ["."])
        await frets(t, [[1, 0]])
        await t.key(".", ["."])
        await t.key("4", ["4"])
        await frets(t, [[2, 3]])
        await t.key("6", ["6"])
        await frets(t, [[2, 3]])
      }, { cap: "Крапка подовжує ноту наполовину: «.» і мі, потім 4 — восьма ре, і 6 — половинна ре." })
      await t.step("Помилились чи хочете іншу позицію — виділіть ноту й клацніть лад: нота переїде туди. Ре — тепер на третій струні, сьомий лад.", async () => {
        await t.key("Escape", ["Esc"])
        await t.click(ev("e1_0_0_3"), { wait: 500 })
        await t.click(await fret(t, 3, 7), { wait: 700, steps: 12 })
        await t.move(digit("e1_0_0_3"), 18)
      })
      await t.step("Пробіл — грати: ноти підсвічуються, а гриф показує лади.", async () => {
        await t.click(ev("e0_0_0_0"), { wait: 300 })
        await t.key(" ", ["Пробіл"])
        await t.sleep(5500)
        await t.key(" ", ["Пробіл"])
      })
    },
  },
  {
    id: "46-klaviatura-hitarysta",
    title: "Гітарист за клавіатурою",
    short: "Гітара з клавіатури",
    sub: "Літери, Alt + цифри, Alt + стрілки, акорд із Shift",
    sound: true,
    doc: null,
    async setup(t) {
      await fromTemplate(t, "Гітара — ноти й табулатура", "Клавіатура", "4")
      await zoom(t, 1)
    },
    async run(t) {
      await t.step("Ноти набирають і літерами — як для будь-якого інструмента: це, ді, і. Табулатура сама вибирає, де їх брати.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"]', { wait: 500 })
        await t.key("5", ["5"])
        for (const k of ["c", "d", "e"]) await t.key(k, [k.toUpperCase()])
      }, { cap: "Ноти набирають і літерами — як для будь-якого інструмента: C, D, E. Табулатура сама вибирає, де їх брати." })
      await t.step("Виділіть ноту: Альт і цифра — лад на її струні. Альт і п'ять — п'ятий лад.", async () => {
        await t.click(ev("e0_0_0_0"), { wait: 500 })
        await t.key("Alt+5", ["Alt", "5"])
        await t.move(digit("e0_0_0_0"), 16)
      }, { cap: "Виділіть ноту: Alt + цифра — лад на її струні (на Mac — ⌥ + цифра). Alt + 5 — п'ятий лад." })
      await t.step("Дві цифри швидко одна за одною — лади від десятого: Альт, один, два — дванадцятий.", async () => {
        await t.click(ev("e0_0_0_1"), { wait: 500 })
        await quickKeys(t, ["Alt+1", "Alt+2"], ["Alt", "1", "2"])
        await t.move(digit("e0_0_0_1"), 16)
      }, { cap: "Дві цифри швидко одна за одною — лади від десятого: Alt + 1, 2 — дванадцятий." })
      await t.step("Альт і стрілка — та сама нота на сусідній струні: мі з першої струни — на другу, потім на третю.", async () => {
        await t.click(ev("e0_0_0_2"), { wait: 500 })
        await t.key("Alt+ArrowDown", ["Alt", "↓"])
        await t.move(digit("e0_0_0_2"), 14)
        await t.key("Alt+ArrowDown", ["Alt", "↓"])
        await t.move(digit("e0_0_0_2"), 14)
      }, { cap: "Alt + ↓ ↑ — та сама нота на сусідній струні: мі з першої струни — на другу, потім на третю." })
      await t.step("Стрілки вгору й униз — на півтон, Контрол зі стрілкою — на октаву. Лад перерахується сам.", async () => {
        await t.key("ArrowUp", ["↑"])
        await modKey(t, "ArrowDown", "↓")
        await t.move(digit("e0_0_0_2"), 14)
      }, { cap: "↑ ↓ — на півтон, Ctrl + ↑ ↓ (на Mac — ⌘) — на октаву. Лад перерахується сам." })
      await t.step("Стрілка вправо — до паузи. Шифт і літера — нота в акорд до щойно набраної: ля, а з Шифтом до й мі — ля-мінор.", async () => {
        await t.key("ArrowRight", ["→"])
        await t.key("a", ["A"])
        await t.key("Shift+c", ["Shift", "C"])
        await t.key("Shift+e", ["Shift", "E"])
        await t.move(digit("e0_0_0_3", 0), 14)
      }, { cap: "→ — до паузи. Shift + літера — нота в акорд до щойно набраної: A, потім Shift + C і Shift + E — ля-мінор." })
    },
  },
  {
    id: "47-akordy-z-hryfa",
    title: "Акорди з грифа",
    sub: "Shift і «у ту саму долю», струни акорду, схеми",
    sound: true,
    doc: null,
    async setup(t) {
      await fromTemplate(t, "Гітара — ноти й табулатура", "Акорди", "4")
      await zoom(t, 1)
    },
    async run(t) {
      await t.step("Акорд із грифа: першу ноту — звичайним кліком, решту — із Шифтом. Половинна — шістка. Мі-мінор: усі шість струн.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"]', { wait: 500 })
        await t.key("6", ["6"])
        await chordOnBoard(t, [[6, 0], [5, 2], [4, 2], [3, 0], [2, 0], [1, 0]])
      }, { cap: "Акорд із грифа: першу ноту — звичайним кліком, решту — із Shift. 6 — половинна. Мі-мінор: усі шість струн." })
      await t.step("Або ввімкніть «у ту саму долю» — тоді ноти з грифа йдуть в акорд і без Шифта. До-мажор: бас — кліком, далі — кнопка й лади.", async () => {
        await t.click(await fret(t, 5, 3), { wait: 450, steps: 10 })
        await tap(t, null, "у ту саму долю", { exact: true, wait: 400 })
        await frets(t, [[4, 2], [3, 0], [2, 1], [1, 0]], 450)
        await tap(t, null, "у ту саму долю", { exact: true, wait: 400 })
      }, { cap: "Або ввімкніть «у ту саму долю» — тоді ноти з грифа йдуть в акорд і без Shift. До-мажор: бас — кліком, далі — кнопка й лади." })
      await t.step("Табулатура — точно як ви клацали: кожен звук на своїй струні.", async () => {
        await t.move(digit("e0_0_0_1", 0), 20)
        await t.move(digit("e0_0_0_1", 4), 16)
      })
      await t.step("Букви акордів над нотами — «Позначки», «Акорд буквами». Тоді вгорі панелі з'являться схеми аплікатури.", async () => {
        await t.key("Escape", ["Esc"])
        await see(t)
        await t.click(ev("e0_0_0_0n0"), { wait: 500 })
        await fill(t, await mark(t, MARKS, "Am, D7/F#", { kind: "input" }), "Em")
        await see(t)
        await t.click(ev("e0_0_0_1n0"), { wait: 500 })
        await fill(t, await mark(t, MARKS, "Am, D7/F#", { kind: "input" }), "C")
        await showInAside(t, SEC("Акорди твору — аплікатура"))
        await t.move(`${SEC("Акорди твору — аплікатура")} svg`, 20)
      })
    },
  },
  {
    id: "48-struny",
    title: "Та сама нота — на іншій струні",
    short: "Струна для ноти",
    sub: "Струна й лад ноти, Alt + стрілки, меню «Гітара»",
    doc: HIGH,
    async run(t) {
      await t.step("Одну й ту саму ноту на гітарі можна взяти на кількох струнах. Табулатура вибирає сама — так, щоб рука менше їздила грифом.", async () => {
        await t.move(digit("e0_0_0_0"), 20)
        await t.move(digit("e1_0_0_0"), 20)
      })
      await t.step("Виділіть ноту — у «Позначках», у ряду «Гітара», видно, де вона зараз: струна й лад.", async () => {
        await t.click(ev("e0_0_0_1"), { wait: 500 })
        await guitarRow(t)
        await hover(t, MARKS, "1 струна", { kind: "span" })
      })
      await t.step("Інша струна — список «струна»: лад порахується сам. Ля — тепер на другій струні, десятий лад.", async () => {
        await choose(t, MARKS, "Струна", "струна 2")
        await see(t)
        await t.move(digit("e0_0_0_1"), 18)
      })
      await t.step("З клавіатури — Альт і стрілка: на третю струну.", async () => {
        await t.click(ev("e0_0_0_1"), { wait: 400 })
        await t.key("Alt+ArrowDown", ["Alt", "↓"])
        await t.move(digit("e0_0_0_1"), 18)
      }, { cap: "З клавіатури — Alt + ↓ (на Mac — ⌥ + ↓): на третю струну." })
      await t.step("Права кнопка на ноті — розділ «Гітара», ряд «Струна»: номер одним кліком.", async () => {
        await t.click(ev("e0_0_0_2"), { button: "right", wait: 900 })
        await menuSub(t, "Гітара")
        await t.click(await menuItem(t, "струна 2"), { wait: 800 })
        await esc(t)
      })
      await t.step("«Сама» — повернути вибір табулатурі.", async () => {
        await t.click(ev("e0_0_0_1"), { wait: 400 })
        await guitarRow(t)
        await choose(t, MARKS, "Струна", "струна: сама")
        await see(t)
        await t.move(digit("e0_0_0_1"), 18)
      })
    },
  },
  {
    id: "49-bas-i-melodiia",
    title: "Бас і мелодія — два голоси",
    short: "Два голоси на гітарі",
    sub: "Другий голос, бас з грифа, табулатура обох голосів",
    sound: true,
    doc: TWO,
    async setup(t) {
      await zoom(t, 1)
    },
    async run(t) {
      await t.step("Класичну гітару пишуть двома голосами: мелодія — штилями вгору, бас — униз.", async () => {
        await t.move(ev("e0_0_0_0"), 22)
      })
      await t.step("Виділіть першу ноту й натисніть угорі «голос»: у такті з'явиться другий голос.", async () => {
        await t.click(ev("e0_0_0_0"), { wait: 500 })
        await tap(t, null, "Додати голос у цей такт", { wait: 800 })
      })
      await t.step("Половинні — шістка. Бас з грифа: ля на п'ятій струні, потім мі на шостій.", async () => {
        await t.key("6", ["6"])
        await frets(t, [[5, 0], [6, 0]], 500)
      }, { cap: "Половинні — 6. Бас з грифа: ля на п'ятій струні, потім мі на шостій." })
      await t.step("Другий такт — так само: ля й до.", async () => {
        await t.key("Escape", ["Esc"])
        await t.click(ev("e1_0_0_0"), { wait: 500 })
        await tap(t, null, "Додати голос у цей такт", { wait: 800 })
        await t.key("6", ["6"])
        await frets(t, [[5, 0], [5, 3]], 500)
      })
      await t.step("Табулатура показує обидва голоси разом — як це зіграти однією рукою.", async () => {
        await t.key("Escape", ["Esc"])
        await t.move(digit("e0_0_0_0"), 20)
        await t.move(digit("e0_0_1_0"), 20)
      })
      await t.step("Голос перший чи другий — кнопками вгорі.", async () => {
        await t.click(ev("e0_0_0_0"), { wait: 500 })
        await hover(t, null, "Голос 1")
        await hover(t, null, "Голос 2")
      })
    },
  },
  {
    id: "50-perebir",
    title: "Перебір",
    sub: "Вісімки з грифа, l.v., копія такту, інший бас",
    sound: true,
    doc: null,
    async setup(t) {
      await fromTemplate(t, "Гітара — ноти й табулатура", "Перебір", "4")
      await zoom(t, 1)
    },
    async run(t) {
      await t.step("Перебір — звуки акорду по черзі. Натисніть на першу паузу; вісімки — четвірка.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"]', { wait: 500 })
        await t.key("4", ["4"])
      }, { cap: "Перебір — звуки акорду по черзі. Натисніть на першу паузу; вісімки — 4." })
      await t.step("Бас на п'ятій струні, далі струни вгору — і назад: ля-мінор.", async () => {
        await frets(t, [[5, 0], [4, 2], [3, 2], [2, 1], [1, 0], [2, 1], [3, 2], [4, 2]], 380)
      })
      await t.step("Бас нехай звучить, поки грають інші, — «ель ве»: звук не глушиться до кінця такту.", async () => {
        await t.key("Escape", ["Esc"])
        await t.click(ev("e0_0_0_0"), { wait: 500 })
        await tap(t, NOTE_SEC, "l.v.", { exact: true, wait: 700 })
      }, { cap: "Бас нехай звучить, поки грають інші, — «l.v.»: звук не глушиться до кінця такту." })
      await t.step("Скопіюйте такт: перша нота, потім із Шифтом — остання, і «Копіювати».", async () => {
        await see(t)
        await t.click(ev("e0_0_0_0"), { wait: 400 })
        await shiftClick(t, ev("e0_0_0_7"))
        await tap(t, null, "Копіювати", { exact: true, wait: 800 })
      }, { cap: "Скопіюйте такт: перша нота, потім із Shift — остання, і «Копіювати».", capTop: true })
      await t.step("Натисніть на паузу в наступному такті й вставте — Контрол і Ве, на Маку — Команд і Ве.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_0"]', { wait: 400 })
        await viaMenu(t, "Правка", "Вставити", ["Ctrl / ⌘", "V"])
      }, { cap: "Натисніть на паузу в наступному такті й вставте — Ctrl + V (на Mac — ⌘ + V)." })
      await t.step("Інший бас: виділіть ноту й клацніть шосту струну, третій лад — соль. Ля-мінор із басом соль.", async () => {
        await t.click(ev("e1_0_0_0"), { wait: 500 })
        await t.click(await fret(t, 6, 3), { wait: 700, steps: 12 })
      })
      await t.step("«Грати» — на грифі видно, як рука перебирає струни.", async () => {
        await listen(t, 6, "e0_0_0_0")
      })
    },
  },
)

// Бій вісімками (урок 51): соль, до, ре, соль — акорди зі струнами, як їх ставить рука.
const G_CH = ["G2 B2 D3 G3 B3 G4", [6, 5, 4, 3, 2, 1]]
const C_CH = ["C3 E3 G3 C4 E4", [5, 4, 3, 2, 1]]
const D_CH = ["D3 A3 D4 F#4", [4, 3, 2, 1]]
const STRUM = guitar("Бій", [
  times(8, chord("8", ...G_CH)),
  times(8, chord("8", ...C_CH)),
  times(8, chord("8", ...D_CH)),
  [chord("1", ...G_CH)],
], { program: 25, bpm: 92 })
// Пісня (урок 52): мелодія зі словами й гітара, на якій ще нічого не написано.
const HYMN = (() => {
  const words = ["Хва-", "ла", "То-", "бі,", "Гос-", "по-", "ди,", "А-", "мінь."]
  const ps = ["G4", "G4", "A4", "B4", "C5", "B4", "A4", "A4", "G4"]
  const ds = ["4", "4", "4", "4", "4", "4", "4", "4", "1"]
  const notes = ps.map((p, k) => n(ds[k], p, { l: [words[k]] }))
  const bars = [notes.slice(0, 4), notes.slice(4, 8), notes.slice(8)]
  return {
    nota: 1,
    meta: { title: "Пісня з акордами" },
    parts: [
      { id: "P1", name: "Спів", program: 52, staves: [{ clef: "G" }] },
      { id: "P2", name: "Гітара", abbr: "Гіт.", program: 24, staves: [{ clef: "G8", tab: {} }] },
    ],
    measures: bars.map((v, k) => ({ ...(k === 0 ? { time: "4/4", key: 1, tempo: { bpm: 84, beat: "4" } } : {}), s: [{ v: [v] }, { v: [[r("m")]] }] })),
  }
})()
// Легато (урок 53): на третій струні.
const LEGATO = guitar("Легато", [
  [n("4", "A3", { strNo: [3] }), n("4", "C4", { strNo: [3] }), n("4", "A3", { strNo: [3] }), n("4", "G3", { strNo: [3] })],
  [n("8", "E3", { strNo: [4] }), n("8", "G3", { strNo: [4] }), n("8", "A3", { strNo: [3] }), n("8", "C4", { strNo: [3] }), n("2", "D4", { strNo: [3] })],
  [n("1", "E4", { strNo: [2] })],
], { program: 27, bpm: 76 })
const SLIDES = guitar("Слайди", [
  [n("2", "A3", { strNo: [3] }), n("2", "D4", { strNo: [3] })],
  [n("4", "C4", { strNo: [3] }), n("4", "D4", { strNo: [3] }), n("2", "E4", { strNo: [2] })],
  [n("1", "G4", { strNo: [2] })],
], { program: 27, bpm: 76 })
const BENDS = guitar("Підтяжки", [
  [n("2", "D4", { strNo: [3] }), n("2", "D4", { strNo: [3] })],
  [n("2", "A4", { strNo: [1] }), n("2", "G4", { strNo: [1] })],
  [n("1", "E4", { strNo: [1] })],
], { program: 29, bpm: 72 })
const MUTE = guitar("Приглушення", [
  [n("8", "E2"), n("8", "E2"), n("8", "E2"), n("8", "E2"), n("8", "G2"), n("8", "E2"), n("8", "A2"), n("8", "E2")],
  [n("2", "A3", { strNo: [3] }), n("2", "E4", { strNo: [2] })],
  [chord("1", "E2 B2 E3", [6, 5, 4])],
], { program: 30, bpm: 100 })

LESSONS.push(
  {
    id: "51-biy",
    title: "Бій: удари вниз і вгору",
    short: "Бій",
    sub: "Напрям удару, арпеджіо, расгеадо",
    sound: true,
    doc: STRUM,
    async run(t) {
      await t.step("Бій — акорд, що повторюється в ритмі. Вісімки програма грає ударом униз, а дрібніші шістнадцяті між ними — угору.", async () => {
        await t.move(ev("e0_0_0_0n0"), 22)
        await t.move(ev("e0_0_0_7n0"), 30)
      })
      await t.step("Звичний бій «униз — угору» вісімками: виділіть другий акорд — у ряду «Гітара» «удар угору». Те саме — четвертий.", async () => {
        for (const id of ["e0_0_0_1n0", "e0_0_0_3n0"]) {
          await see(t)
          await t.click(ev(id), { wait: 500 })
          await guitarRow(t)
          await tap(t, MARKS, "Удар угору", { wait: 600 })
        }
      })
      await t.step("Над акордами — знаки: дужка — униз, галочка — угору. Це ті самі знаки, що смичок у скрипки.", async () => {
        await see(t)
        await t.move(sign("Zart-e0_0_0_1-upBow"), 20)
        await t.move(sign("Zart-e0_0_0_3-upBow"), 16)
      })
      await t.step("Хвиляста лінія — арпеджіо: повільний удар, звук за звуком. Розділ «Прикраси».", async () => {
        await t.click(ev("e3_0_0_0n0"), { wait: 500 })
        await showInAside(t, `${MARKS} [title^="Арпеджіо: звуки"]`)
        await tap(t, MARKS, "Арпеджіо: звуки", { wait: 700 })
      })
      await t.step("Расгеадо — іспанський дріб пальцями: напишіть «расг.» у ремарці над акордом.", async () => {
        await see(t)
        await t.click(ev("e2_0_0_0n0"), { wait: 500 })
        await fill(t, await mark(t, MARKS, "rit., a tempo", { kind: "input" }), "rasg.")
      }, { cap: "Расгеадо — іспанський дріб пальцями: напишіть «rasg.» у ремарці над акордом." })
    },
  },
  {
    id: "52-pisnia-z-akordamy",
    title: "Пісня з акордами",
    sub: "Акорди над словами, схеми, акорд із басом, сі як H",
    doc: HYMN,
    async run(t) {
      await t.step("Над мелодією підпишемо акорди — під них співають із гітарою. Виділіть першу ноту.", async () => {
        await t.click(ev("e0_0_0_0"), { wait: 500 })
      })
      await t.step("У «Позначках» — поле «Акорд буквами»: латинська G — соль-мажор — і Enter.", async () => {
        await fill(t, await mark(t, MARKS, "Am, D7/F#", { kind: "input" }), "G")
      })
      await t.step("Далі — C над першою нотою другого такту і D — над останньою. І знову G наприкінці.", async () => {
        for (const [id, ch] of [["e1_0_0_0", "C"], ["e1_0_0_3", "D"], ["e2_0_0_0", "G"]]) {
          await see(t)
          await t.click(ev(id), { wait: 400 })
          await fill(t, await mark(t, MARKS, "Am, D7/F#", { kind: "input" }), ch)
        }
      })
      await t.step("Акорд із басом — через риску: соль із басом сі пишуть G/B.", async () => {
        await see(t)
        await t.click(ev("e1_0_0_2"), { wait: 400 })
        await fill(t, await mark(t, MARKS, "Am, D7/F#", { kind: "input" }), "G/B")
      })
      await t.step("Угорі панелі — схеми аплікатури для кожного акорду твору.", async () => {
        await showInAside(t, SEC("Акорди твору — аплікатура"))
        await t.move(`${SEC("Акорди твору — аплікатура")} svg`, 22)
      })
      await t.step("Сі як H, як у наших збірниках: розділ «Про твір», «Акорди буквами: сі як» — H. Над нотами тепер G/H.", async () => {
        await showInAside(t, SEC("Про твір"))
        await choose(t, SEC("Про твір"), "Акорди буквами", "H")
        await see(t)
        const p = await textAt(t, "G/H")
        if (p) await t.move(p, 20)
      })
    },
  },
  {
    id: "53-lehato",
    title: "Хамер-он і пул-оф",
    sub: "H/P: легато лівою рукою, меню позначки",
    sound: true,
    doc: LEGATO,
    async run(t) {
      await t.step("Хамер-он — другу ноту беруть ударом пальця по ладу, без щипка. Пул-оф — палець зривається зі струни, і звучить нижча нота.", async () => {
        await t.move(digit("e0_0_0_0"), 20)
        await t.move(digit("e0_0_0_1"), 16)
      })
      await t.step("Виділіть першу ноту — у ряду «Гітара» натисніть «Ейч-Пі».", async () => {
        await t.click(ev("e0_0_0_0"), { wait: 500 })
        await guitarRow(t)
        await tap(t, MARKS, "H/P", { exact: true, wait: 800 })
      }, { cap: "Виділіть першу ноту — у ряду «Гітара» натисніть «H/P»." })
      await t.step("Наступна нота вища — тож над табулатурою «H», а в нотах — ліга.", async () => {
        await see(t)
        await t.move(sign("Zgtr-e0_0_0_0-hopo"), 20)
      })
      await t.step("Друга й третя ноти — теж «Ейч-Пі»: далі звук іде вниз, тому «P».", async () => {
        for (const id of ["e0_0_0_1", "e0_0_0_2"]) {
          await see(t)
          await t.click(ev(id), { wait: 400 })
          await guitarRow(t)
          await tap(t, MARKS, "H/P", { exact: true, wait: 600 })
        }
        await see(t)
        await t.move(sign("Zgtr-e0_0_0_2-hopo"), 18)
      }, { cap: "Друга й третя ноти — теж «H/P»: далі звук іде вниз, тому «P»." })
      await t.step("Так програвач і грає: після першого удару ноти звучать без нового щипка.", async () => {
        await t.move(digit("e0_0_0_1"), 18)
        await t.move(digit("e0_0_0_3"), 18)
      })
      await t.step("Права кнопка на букві — меню цієї позначки: розділ «Гітара», де легато знімається галочкою.", async () => {
        await t.click(sign("Zgtr-e0_0_0_0-hopo"), { button: "right", wait: 900 })
        await t.move(await menuItem(t, "Легато лівою рукою"), 16)
        await t.sleep(900)
        await esc(t)
      })
    },
  },
  {
    id: "54-slaidy",
    title: "Слайди",
    sub: "Слайд до ноти, в'їзд і з'їзд",
    sound: true,
    doc: SLIDES,
    async run(t) {
      await t.step("Слайд — палець ковзає струною від ноти до ноти, не відриваючись. Виділіть першу ноту — у ряду «Гітара» «слайд».", async () => {
        await t.click(ev("e0_0_0_0"), { wait: 500 })
        await guitarRow(t)
        await tap(t, MARKS, "слайд", { exact: true, wait: 800 })
      })
      await t.step("У нотах і в табулатурі — коса риска між нотами.", async () => {
        await see(t)
        await t.move(sign("Zgl-e0_0_0_0"), 20)
      })
      await t.step("В'їзд — коли на ноту ковзають здалеку: знизу чи згори. Список поруч, у тому самому ряду.", async () => {
        await t.click(ev("e1_0_0_2"), { wait: 500 })
        await guitarRow(t)
        await choose(t, MARKS, "В'їзд на ноту", "↗• в'їзд знизу")
      })
      await t.step("З'їзд — палець наприкінці ноти зісковзує вниз.", async () => {
        await see(t)
        await t.click(ev("e2_0_0_0"), { wait: 500 })
        await guitarRow(t)
        await choose(t, MARKS, "В'їзд на ноту", "•↘ з'їзд униз")
      })
      await t.step("У нотах ці позначки підписано словами: скуп — в'їзд знизу, фол — з'їзд униз; так їх розуміють і інші нотні програми.", async () => {
        await see(t)
        const p = await textAt(t, "scoop")
        if (p) await t.move(p, 20)
        const q = await textAt(t, "fall")
        if (q) await t.move(q, 20)
      }, { cap: "У нотах ці позначки підписано словами: scoop — в'їзд знизу, fall — з'їзд униз; так їх розуміють і інші нотні програми." })
    },
  },
  {
    id: "55-pidtiazhky",
    title: "Підтяжки",
    sub: "На скільки, з поверненням, pre-bend",
    sound: true,
    doc: BENDS,
    async run(t) {
      await t.step("Підтяжка — струну тягнуть пальцем убік, і звук піднімається. Виділіть ноту — у ряду «Гітара» список «Підтяжка».", async () => {
        await t.click(ev("e0_0_0_0"), { wait: 500 })
        await guitarRow(t)
        await hover(t, MARKS, "Підтяжка", { kind: "select" })
      })
      await t.step("На скільки: на чверть тону, на пів тону, на тон, на півтора чи на два. Виберемо тон — фул.", async () => {
        await choose(t, MARKS, "Підтяжка", "↗ full")
      }, { cap: "На скільки: ¼, ½, тон (full), 1½ чи 2 тони. Виберемо тон — full." })
      await t.step("«З поверненням» — підтягнути й опустити назад.", async () => {
        await tap(t, MARKS, "з поверненням", { wait: 700 })
        await see(t)
        await t.move(sign("Zgtr-e0_0_0_0-bend"), 20)
      })
      await t.step("Пре-бенд — струну підтягнуто ще до удару: звук одразу вищий і опускається.", async () => {
        await t.click(ev("e1_0_0_0"), { wait: 500 })
        await guitarRow(t)
        await choose(t, MARKS, "Підтяжка", "↗ ½")
        await tap(t, MARKS, "pre-bend", { exact: true, wait: 500 })
        await tap(t, MARKS, "з поверненням", { wait: 700 })
      }, { cap: "Pre-bend — струну підтягнуто ще до удару: звук одразу вищий і опускається." })
      await t.step("Права кнопка на стрілці — те саме в меню: розділ «Гітара», ряд «Підтяжка».", async () => {
        await t.click(sign("Zgtr-e0_0_0_0-bend"), { button: "right", wait: 900 })
        await t.move(await menuItem(t, "↗ ½"), 14)
        await t.move(await menuItem(t, "↗ 1½"), 14)
        await t.sleep(700)
        await esc(t)
      })
    },
  },
  {
    id: "56-vibrato-pm",
    title: "Вібрато, P.M. і l.v.",
    sub: "Приглушення долонею, вібрато, нехай звучить",
    sound: true,
    doc: MUTE,
    async run(t) {
      await t.step("Приглушення долонею — ребро долоні лежить на струнах біля підставки: звук короткий і глухий.", async () => {
        await t.move(ev("e0_0_0_0"), 22)
        await t.move(ev("e0_0_0_3"), 22)
      })
      await t.step("Виділіть ноту — у ряду «Гітара» «Пі-Ем». Так — кожну ноту рифу.", async () => {
        for (const id of ["e0_0_0_0", "e0_0_0_1", "e0_0_0_2", "e0_0_0_3"]) {
          await see(t)
          await t.click(ev(id), { wait: 350 })
          await guitarRow(t)
          await tap(t, MARKS, "P.M.", { exact: true, wait: 400 })
        }
      }, { cap: "Виділіть ноту — у ряду «Гітара» «P.M.». Так — кожну ноту рифу." })
      await t.step("Над нотами — «P.M.» і пунктир до останньої приглушеної.", async () => {
        await see(t)
        await t.move(sign("Zgtr-e0_0_0_0-pm"), 20)
      })
      await t.step("Вібрато — висота дрібно коливається; над нотою — хвиляста лінія.", async () => {
        await t.click(ev("e1_0_0_0"), { wait: 500 })
        await guitarRow(t)
        await tap(t, MARKS, "вібрато", { exact: true, wait: 700 })
      })
      await t.step("«Ель ве» — нехай звучить: нота не глушиться до кінця такту.", async () => {
        await see(t)
        await t.click(ev("e1_0_0_1"), { wait: 500 })
        await tap(t, NOTE_SEC, "l.v.", { exact: true, wait: 700 })
      }, { cap: "«l.v.» — нехай звучить: нота не глушиться до кінця такту." })
    },
  },
)

// Флажолети на дванадцятому ладу звучать на тій самій висоті, що й притиснута там нота (урок 57).
const HARM = guitar("Флажолети", [
  [n("4", "E5", { strNo: [1] }), n("4", "B4", { strNo: [2] }), n("4", "G4", { strNo: [3] }), n("4", "D4", { strNo: [4] })],
  [n("2", "A3", { strNo: [5] }), n("2", "E3", { strNo: [6] })],
  [chord("1", "E2 B2 E3 G3 B3 E4", [6, 5, 4, 3, 2, 1])],
], { program: 25, bpm: 66 })
// Рифф із мертвими нотами (урок 58): мі-мінорний акорд на трьох струнах.
const E5 = ["E2 B2 E3", [6, 5, 4]]
const DEAD = guitar("Мертві ноти", [
  [chord("8", ...E5), chord("8", ...E5), chord("8", ...E5), chord("8", ...E5), chord("8", ...E5), chord("8", ...E5), chord("8", ...E5), chord("8", ...E5)],
  [chord("8", "A2 E3 A3", [5, 4, 3]), chord("8", "A2 E3 A3", [5, 4, 3]), chord("8", "A2 E3 A3", [5, 4, 3]), chord("8", "A2 E3 A3", [5, 4, 3]), chord("2", ...E5)],
], { program: 27, bpm: 96 })
// Класична гітара (урок 59): мелодія й акорд ля-мінор.
const CLASSIC = guitar("Аплікатура", [
  [n("4", "C4"), n("4", "D4"), n("4", "E4"), n("4", "F4")],
  [chord("2", "A2 E3 A3 C4", [5, 4, 3, 2]), n("2", "E4")],
  [n("1", "A3")],
], { bpm: 72 })
// Свій файл Guitar Pro (урок 60): дві доріжки, строй Drop D у ритм-гітари, прийоми. Збирається з alphaTex (alphaTab).
const PM = "(0.6{pm} 0.5{pm} 0.4{pm}).8"
const GP_TEX = `\\title "Ранок"
\\tempo 96
\\track "Соло" \\instrument 29
\\staff {tabs}
7.3{h}.4 9.3.4 7.3{sl}.4 9.3.4 | 10.2{b (0 4)}.4 10.2.4 8.2{v}.4 7.2.4 | 12.1{nh}.4 12.2{nh}.4 7.3{lr}.2 | 5.1{v}.1 |
\\track "Ритм" \\instrument 25
\\staff {tabs}
\\tuning (e4 b3 g3 d3 a2 d2)
${PM} ${PM} ${PM} x.6.8 (0.6 0.5 0.4).8 x.6.8 (0.6 0.5 0.4).4 | ${PM} ${PM} (5.6 5.5 5.4).4 (3.6 3.5 3.4).4 (5.6 5.5 5.4).4 | (0.6 0.5 0.4 2.3 3.2 2.1).2 {bd} (0.6 0.5 0.4 2.3 3.2 2.1).2 {bu} | (0.6 0.5 0.4 2.3 3.2 2.1).1 |
`
const gpFile = async () => {
  const at = await import("@coderline/alphatab")
  const imp = new at.importer.AlphaTexImporter()
  const settings = new at.Settings()
  imp.initFromString(GP_TEX, settings)
  const bytes = new at.exporter.Gp7Exporter().export(imp.readScore(), settings)
  const file = urokTmp("ranok.gp")
  writeFileSync(file, bytes)
  return file
}
const PRACTICE = guitar("Розучування", AM_ARP, { bpm: 100 })
const BAND = guitar("Дві гітари", [
  { s: [{ v: [[n("4", "E4"), n("4", "G4"), n("4", "A4"), n("4", "B4")]] }, { v: [[chord("2", ...E5), chord("2", ...E5)]] }] },
  { s: [{ v: [[n("2", "D5"), n("4", "B4"), n("4", "A4")]] }, { v: [[chord("2", "D3 A3 D4", [4, 3, 2]), chord("2", "D3 A3 D4", [4, 3, 2])]] }] },
  { s: [{ v: [[n("1", "E4", { art: ["vibrato"] })]] }, { v: [[chord("1", ...E5)]] }] },
], {
  bpm: 96,
  parts: [
    { id: "P1", name: "Соло-гітара", abbr: "Соло", program: 29, staves: [{ clef: "G8", tab: {} }] },
    { id: "P2", name: "Ритм-гітара", abbr: "Ритм", program: 25, staves: [{ clef: "G8", tab: {} }] },
  ],
})

LESSONS.push(
  {
    id: "57-flazholety",
    title: "Флажолети",
    sub: "Флажолет кнопкою, голівкою-ромбом і з меню",
    sound: true,
    doc: HARM,
    async run(t) {
      await t.step("Флажолет — легкий дотик до струни просто над ладом, без притискання: звук дзвінкий і прозорий. Ось ноти на дванадцятому ладу.", async () => {
        await t.move(digit("e0_0_0_0"), 20)
        await t.move(digit("e0_0_0_3"), 18)
      })
      await t.step("Виділіть ноту — у ряду «Прийоми гри» кнопка «флажолет». У табулатурі лад тепер у кутових дужках, над нотою — кружечок.", async () => {
        await t.click(ev("e0_0_0_0"), { wait: 500 })
        await showInAside(t, `${MARKS} [title^="Флажолет: прозоро"]`)
        await tap(t, MARKS, "Флажолет: прозоро", { wait: 700 })
        await see(t)
        await t.move(digit("e0_0_0_0"), 18)
      })
      await t.step("Або голівка-ромб: розділ «Нота», «Форма голівки» — «ромб».", async () => {
        await t.click(ev("e0_0_0_1"), { wait: 500 })
        await choose(t, NOTE_SEC, "Форма голівки", "ромб (флажолет)")
      })
      await t.step("Ще дві — через меню правою кнопкою: «Гітара», «Флажолет».", async () => {
        for (const id of ["e0_0_0_2", "e0_0_0_3"]) {
          await see(t)
          await t.click(ev(id), { button: "right", wait: 800 })
          await menuSub(t, "Гітара")
          await t.click(await menuItem(t, "Флажолет: прозоро"), { wait: 700 })
          await esc(t)
        }
      })
    },
  },
  {
    id: "58-mertvi-noty",
    title: "Мертві й примарні ноти",
    sub: "X у табулатурі, ноти в дужках",
    sound: true,
    doc: DEAD,
    async run(t) {
      await t.step("Мертва нота — струну притиснуто не до ладу: замість звуку — глухий клацаючий удар. Виділіть акорд — «Форма голівки», «хрестик».", async () => {
        await t.click(ev("e0_0_0_2n0"), { wait: 500 })
        await choose(t, NOTE_SEC, "Форма голівки", "хрестик (приглушено)")
      })
      await t.step("У табулатурі замість ладів — X, у нотах — хрестики.", async () => {
        await see(t)
        await t.move(digit("e0_0_0_2", 0), 20)
      })
      await t.step("Ще одна — меню правою кнопкою: «Гітара», «Мертва нота».", async () => {
        await t.click(ev("e0_0_0_5n0"), { button: "right", wait: 800 })
        await menuSub(t, "Гітара")
        await t.click(await menuItem(t, "Мертва нота"), { wait: 700 })
        await esc(t)
      })
      await t.step("Примарна нота — ледь чутна, у дужках: «у дужках».", async () => {
        await see(t)
        await t.click(ev("e1_0_0_1n0"), { wait: 500 })
        await choose(t, NOTE_SEC, "Форма голівки", "у дужках (тихіше)")
        await see(t)
        await t.move(digit("e1_0_0_1", 0), 18)
      })
    },
  },
  {
    id: "59-aplikatura",
    title: "Аплікатура й номери струн",
    short: "Аплікатура",
    sub: "Пальці лівої руки, акорд, струна в кружечку",
    doc: CLASSIC,
    async setup(t) {
      await zoom(t, 1)
    },
    async run(t) {
      await t.step("Для класичної гітари над нотами пишуть пальці лівої руки: один — вказівний, чотири — мізинець. Виділіть ноту — поле «аплікатура».", async () => {
        await t.click(ev("e0_0_0_0"), { wait: 500 })
        await fill(t, await mark(t, MARKS, "аплікатура", { kind: "input" }), "1")
      })
      await t.step("Наступна — третій палець.", async () => {
        await see(t)
        await t.click(ev("e0_0_0_1"), { wait: 500 })
        await fill(t, await mark(t, MARKS, "аплікатура", { kind: "input" }), "3")
      })
      await t.step("В акорді — цифри через кому, знизу вгору: нуль — відкрита струна.", async () => {
        await see(t)
        await t.click(ev("e1_0_0_0n0"), { wait: 500 })
        await fill(t, await mark(t, MARKS, "аплікатура", { kind: "input" }), "0,2,3,1")
        await see(t)
        await t.move(ev("e1_0_0_0n0"), 18)
      })
      await t.step("Номер струни в кружечку — коли табулатуру сховано. Вид нот угорі — «Ноти».", async () => {
        await tap(t, null, "Ноти", { exact: true, wait: 1000 })
      })
      await t.step("Мі — на другій струні: список «струна» в ряду «Гітара». Під нотою — двійка в кружечку.", async () => {
        await t.click(ev("e0_0_0_2"), { wait: 500 })
        await guitarRow(t)
        await choose(t, MARKS, "Струна", "струна 2")
        await see(t)
        await t.move(ev("e0_0_0_2"), 18)
      })
      await t.step("З табулатурою кружечки не потрібні — струну видно в ній.", async () => {
        await tap(t, null, "Ноти + TAB", { exact: true, wait: 1000 })
      }, { cap: "З табулатурою («Ноти + TAB») кружечки не потрібні — струну видно в ній." })
    },
  },
  {
    id: "60-guitar-pro",
    title: "Табулатури Guitar Pro",
    short: "Guitar Pro",
    sub: "Відкрити gp, gp5, gpx; що прочитано; MusicXML для інших програм",
    sound: true,
    doc: null,
    async setup(t) {
      await stubDialogs(t, await gpFile(), urokTmp("ranok.musicxml"))
    },
    async run(t) {
      await t.step("Табулатури Гітар Про — gp, gp5, gpx — відкриваються як будь-які ноти: «Файл», «Відкрити файл».", async () => {
        await t.clickText("Файл", { wait: 600 })
        await t.click(await t.byText("Відкрити файл", '[role="menuitem"]'), { wait: 300 })
        // У файлі доріжки — лише табулатура (так їх і збережено): голівок нот немає, ждемо цифр табулатури.
        await t.win.waitForFunction(() => document.querySelectorAll('.nota-score [data-id^="Ye"]').length > 20, null, { timeout: 30_000 })
        await t.sleep(600)
      }, { cap: "Табулатури Guitar Pro — gp, gp5, gpx — відкриваються як будь-які ноти: «Файл», «Відкрити файл»." })
      await t.step("Кожна доріжка стала партією: «Соло» й «Ритм». Строй — з файлу: у ритм-гітари шоста струна ре.", async () => {
        const p = await textAt(t, "= D")
        if (p) await t.move(p, 22)
        await showInAside(t, PARTS)
        await hover(t, PARTS, "Строй", { kind: "select", last: true })
      })
      await t.step("Прийоми — теж: хамер-он, слайд, підтяжка, вібрато, флажолети, приглушення долонею, мертві ноти.", async () => {
        await see(t)
        await t.move(sign("Zgtr-e0_0_0_0-hopo"), 18)
        await t.move(sign("Zgtr-e1_0_0_0-bend"), 18)
        await t.move(digit("e2_0_0_0"), 18)
      })
      await t.step("Вид — як у файлі: лише табулатура. «Ноти й табулатура» угорі — і над цифрами з'являться ноти.", async () => {
        await tap(t, null, "Ноти + TAB", { exact: true, wait: 1200 })
      }, { cap: "Вид — як у файлі: лише табулатура. «Ноти + TAB» угорі — і над цифрами з'являться ноти." })
      await t.step("Віддати в Гітар Про чи МʼюзСкор — «Файл», «Для інших програм», MusicXML: струни, лади й прийоми збережуться.", async () => {
        await t.clickText("Файл", { wait: 700 })
        await t.move(await t.byText("MusicXML", '[role="menuitem"]'), 16)
        await t.sleep(900)
        await esc(t)
      }, { cap: "Віддати в Guitar Pro чи MuseScore — «Файл», «Для інших програм», MusicXML: струни, лади й прийоми збережуться." })
    },
  },
  {
    id: "61-rozuchuvannia",
    title: "Розучування з програвачем",
    short: "Розучування",
    sub: "Гриф під час гри, повільніше, метроном, відлік",
    sound: true,
    doc: PRACTICE,
    async run(t) {
      await t.step("Під час гри гриф показує, де зараз пальці: точки — на тих ладах, що звучать.", async () => {
        await t.click(ev("e0_0_0_0"), { wait: 300 })
        await t.click(PLAY, { wait: 200 })
        await t.move("svg .strings", 30)
        await t.sleep(4200)
        await t.click(STOP, { wait: 500 })
      })
      await t.step("Повільніше — кнопка «мінус» біля темпу, по десять відсотків.", async () => {
        await reveal(t, '[aria-label="Повільніше"]')
        for (let k = 0; k < 3; k++) await t.click('[aria-label="Повільніше"]', { wait: 450 })
      })
      await t.step("Метроном клацає долі, а «Відлік такту» — такт клацань перед початком: встигнете поставити руку.", async () => {
        await tap(t, null, "Метроном", { exact: true, wait: 500 })
        await tap(t, null, "Відлік такту", { exact: true, wait: 500 })
      })
      await t.step("Грати з потрібного місця — виділіть ноту й натисніть пробіл.", async () => {
        await see(t)
        await t.click(ev("e1_0_0_0"), { wait: 300 })
        await t.key(" ", ["Пробіл"])
        await t.sleep(7000)
        await t.key(" ", ["Пробіл"])
      })
      await t.step("Темп і метроном — лише для гри: ноти не змінюються.", async () => {
        await reveal(t, '[aria-label="Швидше"]')
        for (let k = 0; k < 3; k++) await t.click('[aria-label="Швидше"]', { wait: 350 })
        await tap(t, null, "Метроном", { exact: true, wait: 400 })
        await tap(t, null, "Відлік такту", { exact: true, wait: 400 })
      })
    },
  },
  {
    id: "62-dvi-hitary",
    title: "Дві гітари в гурті",
    short: "Дві гітари",
    sub: "Соло й ритм, гриф для кожної, вид нот, соло в програвачі",
    sound: true,
    doc: BAND,
    async run(t) {
      await t.step("Дві гітари — дві партії: у кожної свій інструмент, строй і табулатура.", async () => {
        await t.move(ev("e0_0_0_0"), 22)
        await t.move(ev("e0_1_0_0n0"), 22)
      })
      await t.step("Гриф показує ту гітару, на чиїй ноті курсор: підпис — над грифом.", async () => {
        await t.click(ev("e0_1_0_0n0"), { wait: 600 })
        await hover(t, 'section[aria-label="Гітара"]', "Гітара — Ритм-гітара", { kind: "span" })
      })
      await t.step("Вид нот угорі — для всіх гітар разом: лише табулатура…", async () => {
        await tap(t, null, "TAB", { exact: true, wait: 1300 })
      }, { cap: "Вид нот угорі — для всіх гітар разом: лише табулатура («TAB»)…" })
      await t.step("…чи ноти з табулатурою.", async () => {
        await tap(t, null, "Ноти + TAB", { exact: true, wait: 1000 })
      })
      await t.step("У програвачі в кожної партії — «Соло» й гучність: із «Соло» грає лише ця партія.", async () => {
        const solo = await mark(t, null, "Слухати лише цю партію", { last: true })
        await reveal(t, solo)
        await t.click(solo, { wait: 800 })
      })
    },
  },
)
