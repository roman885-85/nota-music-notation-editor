import { writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// Уроки: ноти для кожного й кроки (озвучка — тим, хто співає в хорі й уперше відкрив Nota; числа — словами, бо голос
// Edge читає цифри перед іменниками в хибному відмінку). Підписи на екрані — той самий текст.
const n = (d, p, more = {}) => ({ d, n: p.split(" "), ...more })
const r = (d) => ({ d, r: true })

/** Хорал на чотири голоси, два нотоносці, слова під сопрано. */
export const CHORALE = {
  nota: 1,
  meta: { title: "Хвала Тобі" },
  parts: [
    { id: "P1", name: "Жіночі голоси", program: 52, staves: [{ clef: "G", voices: ["S", "A"] }] },
    { id: "P2", name: "Чоловічі голоси", program: 52, staves: [{ clef: "F", voices: ["T", "B"] }] },
  ],
  measures: [
    {
      time: "3/4",
      key: 1,
      tempo: { bpm: 84, beat: "4" },
      s: [
        { v: [[n("4", "G4", { l: ["Хва-"] }), n("4", "A4", { l: ["ла"] }), n("4", "B4", { l: ["То-"] })], [n("4", "D4"), n("4", "D4"), n("4", "G4")]] },
        { v: [[n("4", "B3"), n("4", "C4"), n("4", "D4")], [n("4", "G3"), n("4", "F#3"), n("4", "G3")]] },
      ],
    },
    {
      s: [
        { v: [[n("2", "C5", { l: ["бі,"] }), n("4", "B4", { l: ["Гос-"] })], [n("2", "E4"), n("4", "D4")]] },
        { v: [[n("2", "C4"), n("4", "D4")], [n("2", "C3"), n("4", "G3")]] },
      ],
    },
    {
      s: [
        { v: [[n("4", "A4", { l: ["по-"] }), n("4", "G4", { l: ["ди,"] }), n("4", "A4", { l: ["хва-"] })], [n("4", "D4"), n("4", "D4"), n("4", "F#4")]] },
        { v: [[n("4", "C4"), n("4", "B3"), n("4", "C4")], [n("4", "D3"), n("4", "G3"), n("4", "D3")]] },
      ],
    },
    {
      s: [
        { v: [[n("2", "B4", { l: ["ла"] }), n("4", "B4", { l: ["на-"] })], [n("2", "G4"), n("4", "G4")]] },
        { v: [[n("2", "D4"), n("4", "D4")], [n("2", "G3"), n("4", "G3")]] },
      ],
    },
    {
      s: [
        { v: [[n("4", "C5", { l: ["ві-"] }), n("4", "B4", { l: ["ки."] }), n("4", "A4", { l: ["А-"] })], [n("4", "E4"), n("4", "D4"), n("4", "D4")]] },
        { v: [[n("4", "C4"), n("4", "D4"), n("4", "C4")], [n("4", "A3"), n("4", "G3"), n("4", "D3")]] },
      ],
    },
    {
      bar: "final",
      s: [
        { v: [[n("2.", "G4", { l: ["мінь."] })], [n("2.", "D4")]] },
        { v: [[n("2.", "B3")], [n("2.", "G2")]] },
      ],
    },
  ],
}

export const LESSONS = [
  {
    id: "1-znaiomstvo",
    title: "Знайомство з Nota",
    sub: "Нотний редактор церкви «Відродження»",
    spoken: "Знайомство з Нотою",
    doc: CHORALE,
    async run(t) {
      await t.step("Нота — нотний редактор нашої церкви. Те саме вікно відкривається на сайті й у програмі для комп'ютера.", async () => {
        await t.move({ x: 300, y: 200 }, 30)
        await t.move({ x: 1000, y: 520 }, 40)
      })
      await t.step("Угорі — кнопки набору: тривалості нот, ноти від до до сі, пауза й знаки.", async () => {
        await t.move(await t.byText("до"), 30)
        await t.move(await t.byText("сі"), 30)
      })
      await t.step("Під ними — клавіатура фортепіано: натиск на клавішу ставить ноту.", async () => {
        await t.move('[aria-label="до4"]', 30)
      })
      await t.step("Посередині — самі ноти. Натисніть на ноту — вона виділиться й прозвучить.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_2"] .notehead')
      })
      await t.step("Праворуч — усе про виділене: нота, позначки, слова, такт і партії.", async () => {
        await t.move('aside[aria-label="Властивості"]', 30)
      })
      await t.step("Унизу — програвач. Кнопка «Грати» чи пробіл — послухати; нота, що звучить, підсвічується.", async () => {
        const play = await t.win.evaluate(() => {
          const b = [...document.querySelectorAll('[aria-label="Грати"]')].sort((a, c) => c.getBoundingClientRect().top - a.getBoundingClientRect().top)[0]
          const q = b?.getBoundingClientRect()
          return q && { x: q.left + q.width / 2, y: q.top + q.height / 2 }
        })
        await t.click(play)
        await t.sleep(3500)
        await t.click('[aria-label="Стоп"]')
      })
      await t.step("Поруч — темп, тональність, метроном і кожна партія окремо.", async () => {
        await t.move('[aria-label="Швидше"]', 25)
        await t.move('[aria-label="Повільніше"]', 15)
      })
      await t.step("Далі в уроках — набір нот, правка мишею, знаки, слова і збереження.")
    },
  },
]

// ── Ноти для уроків 2–5 ──
const melody = (title, measures, key = 0) => ({
  nota: 1,
  meta: { title },
  parts: [{ id: "P1", name: "Мелодія", program: 0, staves: [{ clef: "G" }] }],
  measures: measures.map((v, k) => ({ ...(k === 0 ? { time: "4/4", key } : {}), ...(Array.isArray(v) ? { s: [{ v: [v] }] } : v) })),
})
const EMPTY = melody("Нова мелодія", [[r("m")], [r("m")], [r("m")], [r("m")]])
const EDIT = melody("Правка", [
  [n("4", "C5"), r("4"), n("4", "E5"), n("4", "F5")],
  [n("2", "G5"), n("4", "E5"), n("4", "C5")],
  [n("4", "D5"), n("4", "D5"), r("2")],
  [n("1", "C5")],
])
const SIGNS = melody(
  "Знаки",
  [
    [n("4", "G4", { dyn: "p", sl: "(" }), n("4", "A4"), n("4", "B4"), n("4", "C5", { sl: ")" })],
    [n("4", "D5", { art: ["staccato"] }), n("4", "D5", { art: ["staccato"] }), n("2", "B4")],
    [n("4", "C5", { hp: "<" }), n("4", "A4"), n("4", "F#4"), n("4", "A4", { hp: "!" })],
    [n("1", "G4")],
  ],
  1,
)
const LYRICS = melody("Слова", [[n("4", "G4"), n("4", "G4"), n("4", "A4"), n("4", "B4")], [n("4", "C5"), n("4", "B4"), n("2", "A4")], [n("1", "G4")]], 1)

/** Точка на нотоносці (такт m, нотоносець s): steps — на скільки ступенів нижче верхньої лінії; x — середина події. */
const staffPoint = (t, m, s, steps, eventSel) =>
  t.win.evaluate(
    ([m, s, steps, eventSel]) => {
      const st = [...document.querySelectorAll(".nota-score g.staff")].find((g) => [...g.querySelectorAll("[data-id^='e']")].some((e) => (e.getAttribute("data-id") ?? "").startsWith(`e${m}_${s}_`)))
      const ys = st ? [...st.querySelectorAll(":scope > path")].map((p) => { const r = p.getBoundingClientRect(); return r.top + r.height / 2 }).sort((a, b) => a - b) : []
      const ev = document.querySelector(eventSel)?.getBoundingClientRect()
      if (ys.length !== 5 || !ev) return null
      return { x: ev.left + ev.width / 2, y: ys[0] + (steps * (ys[4] - ys[0])) / 8 }
    },
    [m, s, steps, eventSel],
  )
/** Точка на самій лінії знака (ліга, вилка): середина рамки — порожнеча під дугою. */
const strokePoint = (t, sel) =>
  t.win.evaluate((sel) => {
    const p = document.querySelector(sel)?.querySelector("path, polyline")
    if (!p?.getTotalLength) return null
    const pt = p.getPointAtLength(p.getTotalLength() / 4)
    const m = p.getScreenCTM()
    return { x: m.a * pt.x + m.c * pt.y + m.e, y: m.b * pt.x + m.d * pt.y + m.f }
  }, sel)
/** Пункт відкритого меню нот (текст пункту чи підказка кнопки ряду). */
const menuItem = (t, text) =>
  t.win.evaluate((text) => {
    const b = [...document.querySelectorAll("[data-score-menu] button")].find((x) => (x.textContent ?? "").trim().startsWith(text) || (x.getAttribute("title") ?? "").startsWith(text))
    const r = b?.getBoundingClientRect()
    return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }, text)
const esc = async (t) => {
  await t.win.keyboard.press("Escape")
  await t.sleep(300)
}

LESSONS.push(
  {
    id: "2-nabir",
    title: "Набір нот",
    sub: "З клавіатури й мишею",
    doc: EMPTY,
    async run(t) {
      await t.step("Натисніть на перший такт — там стане курсор набору: наступна нота ляже сюди.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"]')
      })
      await t.step("Спершу виберіть тривалість — кнопкою вгорі чи цифрою. П'ять — чверть.", async () => {
        await t.key("5", ["5"])
      })
      await t.step("Тепер ноти: латинські літери Це, Де, Е — це до, ре, мі.", async () => {
        await t.key("c", ["C"])
        await t.key("d", ["D"])
        await t.key("e", ["E"])
      }, { cap: "Ноти — латинські літери: C, D, E… — це до, ре, мі…" })
      await t.step("Октава береться найближча до попередньої ноти. Нуль — пауза.", async () => {
        await t.key("0", ["0"])
      })
      await t.step("Шість — половинна, крапка подовжує ноту наполовину.", async () => {
        await t.key("6", ["6"])
        await t.key(".", ["."])
        await t.key("g", ["G"])
      })
      await t.step("Щоб зробити акорд, виділіть ноту й натисніть Шифт із літерою — нова нота стане над верхньою.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_0"] .notehead')
        await t.key("Shift+b", ["Shift", "B"])
      }, { cap: "Щоб зробити акорд, виділіть ноту й натисніть Shift + літеру — нова нота стане над верхньою." })
      await t.step("Помилилися — Контрол і Зет відміняють останню дію; на Маку — Команд і Зет.", async () => {
        await t.win.evaluate((k) => window.__tut.keys(k), ["Ctrl / ⌘", "Z"])
        await t.appMenu("Правка", "Відмінити")
        await t.sleep(900)
        await t.win.evaluate(() => window.__tut.keys([]))
      }, { cap: "Помилилися — Ctrl + Z відміняє останню дію (на Mac — ⌘ + Z)." })
      await t.step("Ноти можна ставити й мишею: кнопки «до» — «сі» вгорі чи клавіші фортепіано.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_1"]')
        await t.key("5", ["5"])
        await t.clickText("ля")
        await t.click('[aria-label="соль4"]')
      })
      await t.step("Пробіл — послухати, що вийшло.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"] .notehead')
        await t.key(" ", ["Пробіл"])
        await t.sleep(3000)
        await t.key(" ", ["Пробіл"])
      })
    },
  },
  {
    id: "3-pravka",
    title: "Правка мишею",
    sub: "Перетягування й меню правою кнопкою",
    doc: EDIT,
    async run(t) {
      await t.step("Ноту можна перетягнути: угору чи вниз — змінюється висота, на сходинку за кожну лінію чи проміжок.", async () => {
        const p = await t.move('.nota-score [data-id="e0_0_0_2"] .notehead')
        const space = await t.win.evaluate(() => {
          const ys = [...document.querySelector(".nota-score g.staff").querySelectorAll(":scope > path")].map((x) => x.getBoundingClientRect().top).sort((a, b) => a - b)
          return (ys[4] - ys[0]) / 4
        })
        await t.sleep(300)
        await t.win.mouse.down()
        for (let k = 1; k <= 12; k++) await t.win.mouse.move(p.x, p.y - (space * k) / 12)
        await t.sleep(250)
        await t.win.mouse.up()
        await t.sleep(400)
      })
      await t.step("Вліво чи вправо — нота стає туди, де починається інша нота: так вирівнюють ноти після розпізнавання.")
      await t.step("Права кнопка відкриває меню. На паузі — «Поставити сюди ноту»: висота там, де курсор.", async () => {
        const p = await staffPoint(t, 0, 0, 2, '.nota-score [data-id="e0_0_0_1"]')
        await t.click(p, { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Поставити сюди ноту"), { wait: 600 })
      })
      await t.step("На ноті — видалити її, вставити паузу перед нею, посунути раніше чи пізніше.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_1"] .notehead', { button: "right", wait: 900 })
        for (const item of ["Видалити ноту", "Вставити паузу перед нею", "Нота → пауза"]) await t.move(await menuItem(t, item), 16)
      })
      await t.step("Рядок значків змінює тривалість: восьма — і нота вдвічі коротша.", async () => {
        await t.click(await menuItem(t, "Восьма"), { wait: 700 })
      })
      await t.step("Біля пунктів меню — клавіші: наступного разу можна швидше. На телефоні меню відкривається довгим натисканням.", async () => {
        await t.click('.nota-score [data-id="e2_0_0_0"] .notehead', { button: "right", wait: 900 })
        await t.move(await menuItem(t, "Видалити ноту"), 18)
        await t.sleep(1500)
      })
      await t.step("Відмінити — внизу меню чи Контрол і Зет, на Маку — Команд і Зет. Усе повертається, як було.", async () => {
        await t.click(await menuItem(t, "Відмінити"), { wait: 700 })
      }, { cap: "Відмінити — внизу меню чи Ctrl + Z (на Mac — ⌘ + Z). Усе повертається, як було." })
    },
  },
  {
    id: "4-znaky",
    title: "Знаки в нотах",
    sub: "Властивості знаків і нотна грамота",
    doc: SIGNS,
    async run(t) {
      await t.step("У кожного знака — свої властивості. Натисніть на знаку правою кнопкою.", async () => {
        await t.click('.nota-score [data-id="Zdyn-e0_0_0_0"] use', { button: "right", wait: 900 })
      })
      await t.step("Динаміка: виберіть іншу — скажімо, мецо-форте.", async () => {
        await t.click(await menuItem(t, "mf"), { wait: 700 })
      }, { cap: "Динаміка: виберіть іншу — скажімо, mf (мецо-форте)." })
      await t.step("На фразувальній лізі — прибрати її разом з кінцем.", async () => {
        await t.click(await strokePoint(t, '.nota-score [data-id="Zsl-e0_0_0_0"]'), { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Прибрати фразувальну лігу"), { wait: 700 })
      })
      await t.step("На ключових знаках — тональність, на тактовій рисці — вид риски й повтори.", async () => {
        await t.click(".nota-score g.keySig use", { button: "right", wait: 1500 })
        await esc(t)
      })
      await t.step("А на ноті — розділи: динаміка, штрихи, ліги, знак при ноті, педаль і все інше.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_2"] .notehead', { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Штрихи"), { wait: 800 })
        await t.click(await menuItem(t, "Акцент"), { wait: 700 })
      })
      await t.step("Не знаєте, що означає знак, — кнопка «Знаки»: коротка нотна грамота з прикладами.", async () => {
        await t.clickText("Знаки", { wait: 1500 })
        await t.win.mouse.move(640, 420, { steps: 20 })
        await t.win.mouse.wheel(0, 700)
        await t.sleep(1500)
        await t.win.mouse.wheel(0, 900)
        await t.sleep(1200)
        await esc(t)
      })
    },
  },
  {
    id: "5-slova",
    title: "Слова під нотами",
    sub: "Куплети й склади",
    doc: LYRICS,
    async run(t) {
      await t.step("Натисніть на першу ноту, під якою почнуться слова.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"] .notehead')
      })
      await t.step("Праворуч, у розділі «Слова», — кнопка «Слова куплетів цілком».", async () => {
        await t.clickText("Слова куплетів цілком", { wait: 900 })
      })
      await t.step("Вставте чи наберіть текст куплету, як у збірці.", async () => {
        await t.click('textarea[placeholder="Текст 1-го куплету"]', { wait: 300 })
        await t.type("Хвала Тобі, Господи,", 60)
      })
      await t.step("«Розставити під ноти» — слова самі поділяться на склади й ляжуть під ноти.", async () => {
        await t.clickText("Розставити під ноти", { wait: 1200 })
      })
      await t.step("Склад можна виправити: права кнопка на складі — «Правити склад».", async () => {
        await t.click('.nota-score [data-id="Ye0_0_0_2v0"]', { button: "right", wait: 1600 })
        await esc(t)
      })
      await t.step("Дефіс ділить слово інакше, підкреслення — розспів на кілька нот. Наступний куплет — так само.")
    },
  },
  {
    id: "6-zvuk",
    title: "Звук, збереження й друк",
    short: "Звук і збереження",
    sub: "Програвач, файли, друк",
    doc: CHORALE,
    async run(t) {
      await t.step("Пробіл — грати з виділеної ноти; натиск на ноту під час гри — грати звідти.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_0"] .notehead')
        await t.key(" ", ["Пробіл"])
        await t.sleep(2200)
        await t.click('.nota-score [data-id="e4_0_0_0"] .notehead')
        await t.sleep(2200)
        await t.key(" ", ["Пробіл"])
      })
      await t.step("Темп — швидше чи повільніше; тональність переносить ноти вище чи нижче.", async () => {
        await t.click('[aria-label="Швидше"]')
        await t.click('[aria-label="Повільніше"]')
        const up = await t.win.evaluate(() => {
          const b = [...document.querySelectorAll('[aria-label="На півтон вище"]')].sort((a, c) => c.getBoundingClientRect().top - a.getBoundingClientRect().top)[0]
          const q = b?.getBoundingClientRect()
          return q && { x: q.left + q.width / 2, y: q.top + q.height / 2 }
        })
        await t.click(up, { wait: 1200 })
        const down = await t.win.evaluate(() => {
          const b = [...document.querySelectorAll('[aria-label="На півтон нижче"]')].sort((a, c) => c.getBoundingClientRect().top - a.getBoundingClientRect().top)[0]
          const q = b?.getBoundingClientRect()
          return q && { x: q.left + q.width / 2, y: q.top + q.height / 2 }
        })
        await t.click(down, { wait: 600 })
      })
      await t.step("Кожну партію можна вимкнути, послухати окремо чи вибрати їй інший інструмент.", async () => {
        await t.move('[aria-label^="Вимкнути"]', 25)
        await t.move('[aria-label^="Інструмент:"]', 20)
      })
      await t.step("Зберегти — Контрол і Ес, на Маку — Команд і Ес: файл нот. У меню «Файл» — формати для інших нотних програм, міді, PDF і звук.", async () => {
        await t.clickText("Файл", { wait: 900 })
        for (const item of ["Зберегти як", "Для інших програм", "Звукова доріжка"]) {
          const p = await t.byText(item, '[role="menuitem"], [role="menu"] button')
          if (p) await t.move(p, 14)
        }
        await t.sleep(800)
        await esc(t)
      }, { cap: "Зберегти — Ctrl + S (на Mac — ⌘ + S): файл нот. У меню «Файл» — MusicXML для інших програм, MIDI, PDF і звук." })
      await t.step("Друк — там само: ноти на аркуші з усіма куплетами.")
      await t.step("Незбережене програма береже сама й поверне після збою, а про нові версії питає сама.")
      await t.step("Ось і все. Приємної праці з нотами!")
    },
  },
)

// ── Уроки 7–14: загальні теми й складні місця (власник 25.11: «больше видеоуроков с различными сложными моментами и
// деталями, а также уроков на общие темы») ──
const RHYTHM = melody("Ритм", [[n("4", "C5"), r("4"), r("4"), r("4")], [r("4"), r("4"), r("4"), r("4")], [r("m")]])
const TWO_VOICES = {
  nota: 1,
  meta: { title: "Два голоси" },
  parts: [{ id: "P1", name: "Жіночі голоси", program: 52, staves: [{ clef: "G", voices: ["S", "A"] }] }],
  measures: [
    { time: "4/4", key: 0, s: [{ v: [[n("4", "E5"), n("4", "D5"), n("2", "C5")]] }] },
    { s: [{ v: [[n("4", "D5"), n("4", "E5"), n("2", "D5")]] }] },
    { s: [{ v: [[n("1", "C5")]] }] },
  ],
}
const VERSES = melody("Куплети", [[n("4", "G4"), n("4", "G4"), n("4", "A4"), n("4", "B4")], [n("4", "C5"), n("4", "B4"), n("4", "A4"), n("4", "A4")], [n("1", "G4")]], 1)
/** Розпізнане з помилками: пропущена нота (пауза), не та висота, не та тривалість, зайва нота. */
const RECOGNIZED = melody(
  "Розпізнане",
  [
    [n("4", "G4"), n("4", "A4"), n("4", "B4"), n("8", "C5"), r("8")],
    [n("4", "D5"), r("4"), n("4", "D5"), n("4", "C5")],
    [n("4", "B4"), n("4", "F4"), n("8", "G4"), n("8", "G4"), r("4")],
    [n("2.", "G4")],
  ],
  1,
)
const PDF = process.env.TUT_PDF ?? `${process.env.HOME}/Documents/nota-omr/pdf-all/nb-boh-moy-pastyr.pdf`
const lowest = (t, sel) =>
  t.win.evaluate((sel) => {
    const b = [...document.querySelectorAll(sel)].sort((a, c) => c.getBoundingClientRect().top - a.getBoundingClientRect().top)[0]
    const q = b?.getBoundingClientRect()
    return q && { x: q.left + q.width / 2, y: q.top + q.height / 2 }
  }, sel)
/** Вибрати в списку (select) значення за текстом пункту — курсор над списком, сам список системний (на відео не видно). */
const pickOption = async (t, hasOption, label) => {
  const id = await t.win.evaluate(
    ([hasOption, label]) => {
      const s = [...document.querySelectorAll('[role="dialog"] select')].find((x) => [...x.options].some((o) => o.text.includes(hasOption)))
      if (!s) return null
      s.id ||= `tut-${Math.random().toString(36).slice(2)}`
      return { id: s.id, value: [...s.options].find((o) => o.text.trim().startsWith(label))?.value }
    },
    [hasOption, label],
  )
  if (!id?.value) throw new Error(`немає в списку: ${label}`)
  await t.move(`#${id.id}`, 18)
  await t.sleep(300)
  await t.win.selectOption(`#${id.id}`, id.value)
  await t.sleep(500)
}
/** Шаблон у вікні «Нові ноти» — за назвою (кнопка починається зі значків нотоносців). */
const template = (t, title) =>
  t.win.evaluate((title) => {
    const b = [...document.querySelectorAll('[role="dialog"] button[aria-pressed]')].find((x) => x.querySelector(".font-semibold")?.textContent?.trim() === title)
    if (!b) return null
    let r = b.getBoundingClientRect()
    if (r.bottom > innerHeight || r.top < 0) {
      b.scrollIntoView({ block: "center", behavior: "instant" })
      r = b.getBoundingClientRect()
    }
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }, title)
/** Ноти крупніше: кнопка «Крупніше» (по 10 %) — до заставки, курсор не рухається. */
const zoom = async (t, times) => {
  for (let k = 0; k < times; k++) {
    await t.win.evaluate(() => document.querySelector('[aria-label="Крупніше"]')?.click())
    await t.sleep(150)
  }
  await t.sleep(600)
}
/** Плавно прокрутити сторінку, щоб елемент став посередині вікна. */
const scrollTo = async (t, sel) => {
  await t.win.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: "center", behavior: "smooth" }), sel)
  await t.sleep(900)
}
/** Плавно прокрутити сторінку так, щоб початок елемента став під прилиплою панеллю набору. */
const reveal = async (t, sel) => {
  await t.win.evaluate((sel) => {
    const r = document.querySelector(sel)?.getBoundingClientRect()
    let el = document.querySelector('[aria-label="Додати голос у цей такт"]')
    while (el && getComputedStyle(el).position !== "sticky") el = el.parentElement
    const top = el ? el.getBoundingClientRect().bottom : 0
    if (r) window.scrollBy({ top: r.top - top - 12, behavior: "smooth" })
  }, sel)
  await t.sleep(900)
}
const scrollScoreTop = (t) => reveal(t, ".nota-score")
/** «Грати» й «Стоп» угорі (панель не ховається під час прокручування). */
const PLAY = 'button[title^="Грати з виділеної ноти"]'
const STOP = '[aria-label="Стоп"]'
const menuSub = async (t, text) => {
  await t.click(await menuItem(t, text), { wait: 700 })
}

LESSONS.push(
  {
    id: "7-shablon",
    title: "Нові ноти з шаблону",
    sub: "Хор, мелодія, фортепіано…",
    doc: null,
    async run(t) {
      await t.step("Меню «Файл» — «Нові ноти».", async () => {
        await t.clickText("Файл", { wait: 700 })
        await t.click(await t.byText("Нові ноти", '[role="menuitem"]'), { wait: 1200 })
        await t.win.waitForSelector('[role="dialog"] button[aria-pressed]', { timeout: 10_000 })
      })
      await t.step("Виберіть шаблон: хор на двох чи чотирьох нотоносцях, мелодія, фортепіано, гітара й інші.", async () => {
        for (const x of ["Хор на чотирьох нотоносцях", "Мелодія", "Фортепіано"]) await t.move(await template(t, x), 18)
        await t.click(await template(t, "Хор на двох нотоносцях"), { wait: 500 })
      })
      await t.step("Назва й автори — одразу: вони стануть над нотами.", async () => {
        await t.click('[role="dialog"] input[placeholder^="Наприклад"]', { wait: 200 })
        await t.type("Хвала Тобі", 70)
      })
      await t.step("Тональність, розмір, темп і скільки тактів.", async () => {
        await pickOption(t, "3/4", "3/4")
        await pickOption(t, "без знаків", "соль мажор")
      })
      await t.step("Позначка «Починається із затакту» — якщо пісня починається не з першої долі.", async () => {
        await t.move(await t.byText("Починається із затакту", '[role="dialog"] label'), 20)
      })
      await t.step("«Створити» — і ноти готові до набору: сопрано й альт угорі, тенор і бас унизу.", async () => {
        await t.clickText("Створити", { scope: '[role="dialog"] button', wait: 1200 })
        await scrollScoreTop(t)
        await t.move({ x: 420, y: 470 }, 25)
      })
    },
  },
  {
    id: "8-rytm",
    title: "Ритм: тріолі, крапки, ліги через такт",
    short: "Ритм",
    sub: "Тріолі, крапки, ліги через такт",
    spoken: "Ритм: тріолі, крапки й ліги через такт",
    doc: RHYTHM,
    async setup(t) {
      await zoom(t, 5)
    },
    async run(t) {
      await t.step("Тріоль — три ноти в часі двох. Виділіть паузу чи ноту й натисніть Контрол і три, на Маку — Команд і три.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_1"]')
        await t.win.evaluate((k) => window.__tut.keys(k), ["Ctrl / ⌘", "3"])
        await t.win.keyboard.press(process.platform === "darwin" ? "Meta+3" : "Control+3")
        await t.sleep(700)
        await t.win.evaluate(() => window.__tut.keys([]))
      }, { cap: "Тріоль — три ноти в часі двох: виділіть паузу чи ноту — Ctrl + 3 (на Mac — ⌘ + 3)." })
      await t.step("Тепер три ноти: вони стануть у тріоль одна за одною.", async () => {
        await t.key("d", ["D"])
        await t.key("e", ["E"])
        await t.key("f", ["F"])
      })
      await t.step("Крапка подовжує ноту наполовину: чверть, крапка — і нота.", async () => {
        await t.key("5", ["5"])
        await t.key(".", ["."])
        await t.key("g", ["G"])
      })
      await t.step("Після ноти з крапкою — знову крапка, щоб вимкнути, і восьма.", async () => {
        await t.key(".", ["."])
        await t.key("4", ["4"])
        await t.key("a", ["A"])
      })
      await t.step("Нота довша, ніж лишилось у такті, сама ділиться лігою через тактову риску.", async () => {
        await t.key("5", ["5"])
        await t.key("g", ["G"])
        await t.key("f", ["F"])
        await t.key("e", ["E"])
        await t.key("6", ["6"])
        await t.key("d", ["D"])
      })
      await t.step("Ліга між однаковими нотами — клавіша Т; фразувальна ліга — Ес.", async () => {
        await t.move('.nota-score [data-id="e2_0_0_0"] .notehead', 22)
      }, { cap: "Ліга між однаковими нотами — клавіша T; фразувальна ліга — S." })
      await t.step("Тріоль можна прибрати правою кнопкою на цифрі три — «Прибрати тріоль».", async () => {
        await t.click('.nota-score [data-id^="Ztup-e0_0_0_1"] .tupletNum', { button: "right", wait: 1400 })
        await esc(t)
      })
    },
  },
  {
    id: "9-holosy",
    title: "Два голоси на нотоносці",
    sub: "Сопрано й альт разом",
    spoken: "Два голоси на одному нотоносці",
    doc: TWO_VOICES,
    async setup(t) {
      await zoom(t, 5)
    },
    async run(t) {
      await t.step("У хорових нотах на одному нотоносці часто співають двоє — сопрано й альт. Тут поки лише сопрано.", async () => {
        await t.move('.nota-score [data-id="e0_0_0_0"] .notehead', 25)
      })
      await t.step("Виділіть ноту такту й натисніть «плюс голос»: з'явиться другий голос — поки невидимою паузою на весь такт.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"] .notehead')
        await t.click('[aria-label="Додати голос у цей такт"]', { wait: 700 })
      })
      await t.step("Набирайте альт: тривалість і ноти — як завжди. Штилі сопрано тепер угору, альту — вниз.", async () => {
        await t.key("5", ["5"])
        await t.key("c", ["C"])
        await t.key("b", ["B"])
        await t.key("6", ["6"])
        await t.key("a", ["A"])
      })
      await t.step("Кнопки «1» і «2» вгорі перемикають голос, який ви набираєте.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"] .notehead')
        await t.move('[aria-label="Голос 1"]', 20)
        await t.move('[aria-label="Голос 2"]', 15)
      })
      // «− голос» (з 26.11): голос, доданий не туди, прибирається кнопкою, а не лише відміною.
      await t.step("Голос додали не в той такт? У другому такті — «плюс голос»…", async () => {
        await t.click('.nota-score [data-id="e1_0_0_0"] .notehead')
        await t.click('[aria-label="Додати голос у цей такт"]', { wait: 700 })
      })
      await t.step("…а поруч «мінус голос»: другий голос зникає з такту разом зі своїми нотами. Так само — правою кнопкою на ноті голосу.", async () => {
        await t.click('[aria-label^="Прибрати голос 2"]', { wait: 700 })
      })
      await t.step("Під програвачем — свій рядок для кожного голосу: сопрано й альт можна слухати окремо.", async () => {
        await scrollTo(t, '[aria-label^="Вимкнути"]')
        await t.move('[aria-label="Вимкнути Сопрано"]', 25)
        await t.move('[aria-label="Вимкнути Альт"]', 18)
      })
    },
  },
  {
    id: "18-takt",
    title: "Такт: тональність, розмір, повтори, вольти",
    short: "Такт",
    sub: "Тональність, розмір, повтори, вольти, затакт",
    spoken: "Такт: тональність, розмір, повтори й вольти",
    doc: CHORALE,
    async run(t) {
      await t.step("Правою кнопкою на ключових знаках — тональність. Висоти нот не змінюються — лише знаки при ключі.", async () => {
        await t.click(".nota-score g.keySig use", { button: "right", wait: 900 })
        await t.click(await menuItem(t, "2♯"), { wait: 900 })
      })
      await t.step("На розмірі — інший розмір; ноти самі перебудуються по тактах.", async () => {
        await t.click(".nota-score g.meterSig use", { button: "right", wait: 1600 })
        await esc(t)
      })
      await t.step("На тактовій рисці — подвійна, кінцева, кінець повтору.", async () => {
        const bar = await t.win.evaluate(() => {
          const a = document.querySelector('.nota-score [data-id="e1_0_0_1"] .notehead')?.getBoundingClientRect()
          const b = document.querySelector('.nota-score [data-id="e2_0_0_0"] .notehead')?.getBoundingClientRect()
          const r = [...document.querySelectorAll(".nota-score g.barLine")].map((g) => g.getBoundingClientRect()).find((r) => r.height > 0 && a && b && r.left > a.right && r.right < b.left)
          return r && { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 20) }
        })
        await t.click(bar, { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Кінець повтору"), { wait: 900 })
      })
      await t.step("Вольти, переходи, напис над тактом і затакт — у розділі «Такт» меню ноти.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_0"] .notehead', { button: "right", wait: 900 })
        await menuSub(t, "Такт 2")
        await menuSub(t, "Вольта")
        await t.click(await menuItem(t, "Вольта 1"), { wait: 900 })
      })
      await t.step("Затакт — пункт у меню першого такту, якщо пісня починається не з першої долі.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"] .notehead', { button: "right", wait: 900 })
        await menuSub(t, "Такт 1")
        await t.move(await menuItem(t, "Затакт"), 18)
        await t.sleep(800)
        await esc(t)
        await esc(t)
      })
    },
  },
  {
    id: "16-kuplety",
    title: "Кілька куплетів і розспів",
    short: "Кілька куплетів",
    sub: "Куплети, розспів, склади",
    doc: VERSES,
    async setup(t) {
      await zoom(t, 5)
    },
    async run(t) {
      await t.step("Виділіть першу ноту й відкрийте «Слова куплетів цілком»: кожен куплет — своє поле.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"] .notehead')
        await t.clickText("Слова куплетів цілком", { wait: 900 })
      })
      await t.step("Підкреслення — розспів: попередній склад тягнеться ще на одну ноту.", async () => {
        await t.click('textarea[placeholder="Текст 1-го куплету"]', { wait: 300 })
        await t.type("Хвала Тобі, Боже, _ Амінь", 55)
      })
      await t.step("«Додати куплет» — поле для наступного.", async () => {
        await t.clickText("Додати куплет", { scope: '[role="dialog"] button', wait: 600 })
        await t.click('textarea[placeholder="Текст 2-го куплету"]', { wait: 300 })
        await t.type("Слава Тобі, Отче, _ Амінь", 55)
      })
      await t.step("«Розставити під ноти» — куплети ляжуть рядками один під одним.", async () => {
        await t.clickText("Розставити під ноти", { wait: 1400 })
      })
      await t.step("Слово поділилося не так — поставте дефіс самі: «Хрис-тос». Зірочка — нота без складу.", async () => {
        await t.move('.nota-score [data-id="Ye1_0_0_1v1"]', 20)
      })
      await t.step("Окремий склад правлять правою кнопкою на ньому — «Правити склад».", async () => {
        await t.click('.nota-score [data-id="Ye1_0_0_1v1"]', { button: "right", wait: 1500 })
        await esc(t)
      })
    },
  },
  {
    id: "34-pdf",
    title: "Ноти з PDF",
    short: "Ноти з PDF і фото",
    sub: "Розпізнавання",
    spoken: "Ноти з PDF і фото",
    doc: null,
    async setup(t) {
      await t.app.evaluate(({ dialog }, pdf) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [pdf] })
        dialog.showMessageBox = async (w, o) => {
          const opts = o ?? w
          return { response: opts?.cancelId ?? (opts?.buttons?.length ?? 1) - 1, checkboxChecked: false }
        }
      }, PDF)
    },
    async run(t) {
      await t.step("Меню «Файл» — «Відкрити файл»: виберіть PDF чи фото нот.", async () => {
        await t.clickText("Файл", { wait: 700 })
        await t.click(await t.byText("Відкрити файл", '[role="menuitem"]'), { wait: 300 })
      })
      await t.step("PDF, набраний у нотній програмі, як ноти нашої збірки, програма читає точно — за секунди й без інтернету.", async () => {
        await t.win.waitForFunction(() => document.querySelectorAll(".nota-score .notehead").length > 20, null, { timeout: 90_000 })
        await t.sleep(600)
        await t.move({ x: 420, y: 430 }, 30)
      })
      await t.step("Прочитано все: ноти, слова кожного куплету, акорди й темп.", async () => {
        await t.move('.nota-score g.tempo', 22)
        await t.move('.nota-score g.harm', 18)
        await t.move('.nota-score g.verse', 18)
      })
      await t.step("Скан чи фото розпізнаються доповненням «Розпізнавання без інтернету» або через сайт церкви — це довше.", async () => {
        await t.move({ x: 470, y: 470 }, 30)
      })
      await t.step("Такти, де нот забагато чи замало, видно вгорі: «Такти з неправильною довжиною» — натисніть, і програма покаже такий такт.", async () => {
        const p = await t.byText("Такти з неправильною довжиною")
        if (p) await t.move(p, 25)
      })
      await t.step("Послухайте й перевірте ноти зі словами, а помилки виправте — про це наступний урок.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_0"] .notehead')
        await t.key(" ", ["Пробіл"])
        await t.sleep(3500)
        await t.key(" ", ["Пробіл"])
      })
    },
  },
  {
    id: "35-vypravlennia",
    title: "Виправлення помилок розпізнавання",
    short: "Виправлення розпізнаного",
    sub: "Пропущені ноти, висота, тривалість",
    doc: RECOGNIZED,
    async setup(t) {
      await zoom(t, 4)
    },
    async run(t) {
      await t.step("Угорі видно, скільки тактів мають неправильну довжину — нот забагато чи замало. Натисніть — і програма покаже такий такт.", async () => {
        await t.clickText("Такти з неправильною довжиною", { wait: 900 })
      })
      await t.step("Тут бракує долі: має бути ціла нота. Права кнопка на ноті — і в рядку тривалостей «Ціла».", async () => {
        await t.click('.nota-score [data-id="e3_0_0_0"] .notehead', { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Ціла"), { wait: 900 })
      })
      await t.step("Пропала нота — на її місці пауза. Права кнопка на висоті ноти — «Поставити сюди ноту».", async () => {
        await see(t)
        const p = await staffPoint(t, 1, 0, 1, '.nota-score [data-id="e1_0_0_1"]')
        await t.click(p, { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Поставити сюди ноту"), { wait: 700 })
      })
      await t.step("Не та висота — перетягніть ноту вгору чи вниз або «Висота сюди» в меню.", async () => {
        await see(t)
        const p = await staffPoint(t, 2, 0, 5, '.nota-score [data-id="e2_0_0_1"]')
        await t.click(p, { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Висота сюди"), { wait: 700 })
      })
      await t.step("Не та тривалість — так само рядком значків у меню: тут має бути чверть.", async () => {
        await see(t)
        await t.click('.nota-score [data-id="e0_0_0_3"] .notehead', { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Чверть"), { wait: 700 })
      })
      await t.step("Зайва нота — «Видалити ноту»; дві восьмі замість половинної — видаліть одну й змініть тривалість.", async () => {
        await see(t)
        await t.click('.nota-score [data-id="e2_0_0_3"] .notehead', { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Видалити ноту"), { wait: 700 })
        await t.click('.nota-score [data-id="e2_0_0_2"] .notehead', { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Половинна"), { wait: 700 })
      })
      await t.step("Нота не на своїй долі — «Раніше» чи «Пізніше» або перетягніть її вліво чи вправо.")
      await t.step("Після кожної правки послухайте такт — пробіл з виділеної ноти.", async () => {
        await see(t)
        await t.click('.nota-score [data-id="e1_0_0_0"] .notehead')
        await t.key(" ", ["Пробіл"])
        await t.sleep(2500)
        await t.key(" ", ["Пробіл"])
      })
    },
  },
  {
    id: "28-partii",
    title: "Партії, голоси й інструменти",
    short: "Партії й інструменти",
    sub: "Мікшер, голоси, звук",
    doc: CHORALE,
    async run(t) {
      await t.step("Під програвачем — список партій. Хор можна слухати голосами: сопрано, альт, тенор і бас.", async () => {
        await scrollTo(t, '[aria-label^="Вимкнути"]')
        await t.move('[aria-label^="Вимкнути"]', 25)
      })
      await t.step("Динамік — вимкнути голос; «Соло» — слухати лише його; повзунок — гучність.", async () => {
        await t.click(await t.byText("Соло"), { wait: 600 })
        await t.click(PLAY)
        await t.sleep(2500)
        await t.click(STOP)
        await t.click(await t.byText("Соло"), { wait: 600 })
      })
      await t.step("Інструмент кожної партії — у списку поруч: хор, орган, фортепіано, струнні й інші.", async () => {
        await t.move('[aria-label^="Інструмент:"]', 20)
      })
      await t.step("«Послухати інструменти» — коротко почути, як звучить кожен.", async () => {
        await t.click(await t.byText("Послухати інструменти"), { wait: 1800 })
        await esc(t)
      })
      await t.step("Праворуч, у розділі «Партії», — назва й інструмент кожної партії, хто співає на кожному нотоносці; тут же — додати партію.", async () => {
        await reveal(t, 'aside[aria-label="Властивості"] [role="group"][aria-label="Партії"]')
        await t.move('aside[aria-label="Властивості"] [role="group"][aria-label="Партії"] h3', 25)
        const add = (await t.byText("+ партія", 'aside[aria-label="Властивості"] button')) ?? (await t.byText("партія (", 'aside[aria-label="Властивості"] button'))
        if (add) await t.move(add, 20)
      })
    },
  },
)

// ── Уроки 10–38: увесь інструментарій програми (власник 25.11: «дополнить еще уроки (еще как минимум 20 разнообразных с
// использованием всего инструментария программы)»). Підписи кнопок і меню — з коду (components/nota, desktop/src/main). ──

/** Розділ панелі «Властивості» праворуч (Section: role=group з назвою). */
const SEC = (name) => `aside[aria-label="Властивості"] [role="group"][aria-label="${name}"]`
/** Розділ «Нота» / «Акорд» / «Пауза» — назва міняється з виділеним. */
const NOTE_SEC = 'aside[aria-label="Властивості"] [role="group"]:is([aria-label="Нота"], [aria-label="Акорд"], [aria-label="Пауза"])'
/**
 * Елемент за текстом, підказкою (title) чи aria-label у межах scope → селектор [data-tut] для курсора (t.move / t.click самі
 * прокрутять до нього, якщо він поза вікном чи під панеллю).
 */
const mark = async (t, scope, text, { kind = "button, [role=button], [role=menuitem], a", exact = false, contains = false, last = false, smallest = false } = {}) => {
  const sel = await t.win.evaluate(
    ([scope, text, kind, exact, contains, last, smallest]) => {
      const roots = scope ? [...document.querySelectorAll(scope)] : [document]
      const norm = (x) => (x ?? "").replace(/\s+/g, " ").trim()
      for (const root of roots) {
        const all = [...root.querySelectorAll(kind)].filter((b) => {
          if (!b.getClientRects().length) return false
          const field = /^(INPUT|TEXTAREA|SELECT)$/.test(b.tagName)
          const vals = [field ? "" : norm(b.textContent), norm(b.getAttribute("title")), norm(b.getAttribute("aria-label")), norm(b.getAttribute("placeholder")), field ? norm(b.closest("label")?.textContent) : ""]
          return vals.some((v) => v && (exact ? v === text : contains ? v.includes(text) : v.startsWith(text)))
        })
        const area = (b) => { const r = b.getBoundingClientRect(); return r.width * r.height }
        const el = smallest ? [...all].sort((a, b) => area(a) - area(b))[0] : last ? all[all.length - 1] : all[0]
        if (el) {
          const k = `t${Math.random().toString(36).slice(2, 9)}`
          el.setAttribute("data-tut", k)
          return `[data-tut="${k}"]`
        }
      }
      return null
    },
    [scope, text, kind, exact, contains, last, smallest],
  )
  if (!sel) throw new Error(`немає «${text}»${scope ? ` у ${scope}` : ""}`)
  return sel
}
const tap = async (t, scope, text, opts = {}) => t.click(await mark(t, scope, text, opts), opts)
const hover = async (t, scope, text, opts = {}) => t.move(await mark(t, scope, text, opts), opts.steps ?? 18)
/**
 * Список (select) за aria-label / title / підписом поруч → вибрати пункт, що починається з option. Курсор — над списком.
 * last — останній такий список (нова партія — унизу «Партій»).
 */
const choose = async (t, scope, label, option, { last = false } = {}) => {
  const r = await t.win.evaluate(
    ([scope, label, option, last]) => {
      const roots = scope ? [...document.querySelectorAll(scope)] : [document]
      const norm = (x) => (x ?? "").replace(/\s+/g, " ").trim()
      for (const root of roots) {
        const list = [...root.querySelectorAll("select")]
        if (last) list.reverse()
        const s = list.find((x) => {
          if (!x.getClientRects().length) return false
          const own = [x.getAttribute("aria-label"), x.getAttribute("title"), x.closest("label")?.textContent].map(norm)
          return own.some((v) => v.startsWith(label)) || [...x.options].some((o) => norm(o.text).startsWith(label))
        })
        if (!s) continue
        const o = [...s.options].find((o) => norm(o.text).startsWith(option))
        if (!o) return { err: `немає пункту «${option}»` }
        const k = `t${Math.random().toString(36).slice(2, 9)}`
        s.setAttribute("data-tut", k)
        return { sel: `[data-tut="${k}"]`, value: o.value }
      }
      return { err: `немає списку «${label}»` }
    },
    [scope, label, option, last],
  )
  if (r.err) throw new Error(r.err)
  await t.move(r.sel, 18)
  await t.sleep(350)
  await t.win.selectOption(r.sel, r.value)
  await t.sleep(600)
}
/**
 * Поле: натиснути, вибрати старий текст, надрукувати, Enter (застосувати). Старий текст вибирає сама сторінка: Ctrl/⌘ + A
 * у програмі — пункт меню «Виділити все» (усі ноти), поле губить фокус, і літери йдуть у ноти (урок 47: «Em» замінило
 * акорд нотою мі).
 */
const fill = async (t, selector, text, { enter = true } = {}) => {
  await t.click(selector, { wait: 250 })
  await t.win.evaluate((sel) => {
    const el = document.querySelector(sel)
    el?.focus()
    el?.select?.()
  }, selector)
  await t.type(text, 70)
  if (enter) await t.win.keyboard.press("Enter")
  await t.sleep(500)
}
/** Клавіша Ctrl (на Mac ⌘) + key — для дій, які сторінка обробляє сама (стрілки, 3). */
const MOD = process.platform === "darwin" ? "Meta" : "Control"
const modKey = (t, k, label) => t.key(`${MOD}+${k}`, ["Ctrl / ⌘", label ?? k])
/** Те, що в програмі йде через меню (копіювати, вставити, виділити все): значки клавіш і сам пункт меню. */
const viaMenu = async (t, top, item, badges) => {
  await t.win.evaluate((k) => window.__tut.keys(k), badges)
  await t.appMenu(top, item)
  await t.sleep(900)
  await t.win.evaluate(() => window.__tut.keys([]))
}
/** Натиск із Shift (значок Shift праворуч). */
const shiftClick = async (t, target) => {
  await t.win.evaluate(() => window.__tut.keys(["Shift"]))
  await t.win.keyboard.down("Shift")
  await t.click(target)
  await t.win.keyboard.up("Shift")
  await t.win.evaluate(() => window.__tut.keys([]))
}
/** Підпис у рядку стану (під клавіатурою), що починається з text. */
const statusChip = (t, text) => mark(t, null, text, { kind: "span, div, p, button" })
/** Ноти без слів (для набору слів самому). */
const noLyrics = (doc) => JSON.parse(JSON.stringify(doc, (k, v) => (k === "l" ? undefined : v)))

const NAV = melody("Переходи", [
  [n("4", "C5"), n("4", "D5"), n("4", "E5"), n("4", "F5")],
  [n("2", "G5"), n("2", "E5")],
  [n("4", "D5"), n("4", "C5"), n("4", "D5"), r("4")],
])
const ALTER = melody("Знаки при нотах", [
  [n("4", "C5"), n("4", "D5"), n("4", "E5"), n("4", "F5")],
  [n("4", "G5"), n("4", "F5"), n("4", "E5"), n("4", "D5")],
  [n("1", "C5")],
])
const CHORDS = melody("Акорди", [[n("2", "C4"), n("2", "F4")], [n("2", "G4"), n("2", "C4")], [n("1", "C4")]])
const MOVE = melody("Посунути", [
  [n("4", "C5"), n("4", "D5"), n("4", "E5"), r("4")],
  [n("2", "G5"), r("2")],
  [n("4", "E5"), n("4", "F5"), r("2")],
  [n("1", "C5")],
])
const RANGE = melody("Виділення", [
  [n("4", "C5"), n("4", "D5"), n("4", "E5"), n("4", "C5")],
  [n("4", "E5"), n("4", "F5"), n("2", "G5")],
  [n("8", "G5"), n("8", "A5"), n("8", "G5"), n("8", "F5"), n("4", "E5"), n("4", "C5")],
  [n("4", "C5"), n("4", "G4"), n("2", "C5")],
  [r("m")],
  [r("m")],
])
const MEAS = melody("Такти", [
  [r("4"), n("4", "G4"), n("4", "G4"), n("4", "A4")],
  [n("4", "B4"), n("4", "B4"), n("4", "A4"), n("4", "A4")],
  [n("1", "G4")],
  [r("m")],
], 1)

LESSONS.push(
  {
    id: "10-klaviatura",
    title: "Клавіатура, режими й масштаб",
    sub: "Стрілки, набір і виділення, кінець нот, масштаб",
    doc: NAV,
    async setup(t) {
      await zoom(t, 3)
    },
    async run(t) {
      await t.step("Стрілки вліво й вправо — сусідня нота; з Контролом — сусідній такт, на Маку — з Командом.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"] .notehead')
        await t.key("ArrowRight", ["→"])
        await t.key("ArrowRight", ["→"])
        await modKey(t, "ArrowRight", "→")
      }, { cap: "← → — сусідня нота; Ctrl + ← → — сусідній такт (на Mac — ⌘ + ← →)." })
      await t.step("Натиск на паузу — режим набору: під клавіатурою написано «наступна нота стане тут».", async () => {
        await t.click('.nota-score [data-id="e2_0_0_3"]')
        await t.move(await statusChip(t, "набір: наступна нота стане тут"), 22)
      })
      await t.step("Натиск на ноту — «виділено»: кнопки й клавіші міняють саме її.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_0"] .notehead')
        await t.move(await statusChip(t, "виділено: кнопки міняють цю ноту"), 22)
      })
      await t.step("Ескейп — зняти виділення.", async () => {
        await t.key("Escape", ["Esc"])
      }, { cap: "Esc — зняти виділення." })
      await t.step("Наприкінці нот набір сам додає такти: під клавіатурою — «кінець нот».", async () => {
        await t.click('.nota-score [data-id="e2_0_0_3"]')
        await t.key("5", ["5"])
        await t.key("e", ["E"])
        const end = await statusChip(t, "кінець нот").catch(() => null)
        if (end) await t.move(end, 20)
        await t.key("d", ["D"])
        await t.key("c", ["C"])
      })
      await t.step("Масштаб — «Крупніше» й «Дрібніше» вгорі; відсоток між ними повертає звичайний розмір.", async () => {
        await t.click('[aria-label="Крупніше"]', { wait: 600 })
        await t.click('[aria-label="Дрібніше"]', { wait: 600 })
        await t.click('button[title="Звичайний розмір"]', { wait: 700 })
      })
      await t.step("Кнопка з клавішами ховає клавіатуру фортепіано — нотам більше місця.", async () => {
        await t.click('[aria-label="Сховати клавіатуру фортепіано"]', { wait: 1200 })
        await t.click('[aria-label="Показати клавіатуру фортепіано"]', { wait: 700 })
      })
    },
  },
  {
    id: "11-alteratsiia",
    title: "Дієзи, бемолі й інше написання",
    short: "Дієзи й бемолі",
    sub: "Знаки при нотах, енгармонізм, дубль-дієз",
    doc: ALTER,
    async setup(t) {
      await zoom(t, 4)
    },
    async run(t) {
      await t.step("Виділіть ноту й натисніть «Дієз»: нота стане на півтон вищою, перед нею — знак.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_3"] .notehead')
        await t.click('[aria-label="Дієз"]', { wait: 700 })
      })
      await t.step("«Бемоль» — на півтон нижче; «Бекар» скасовує знак.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_2"] .notehead')
        await t.click('[aria-label="Бемоль"]', { wait: 700 })
        await t.move('[aria-label="Бекар"]', 16)
      })
      await t.step("Стрілки вгору й униз — на півтон, а знак програма вибирає сама.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_1"] .notehead')
        await t.key("ArrowUp", ["↑"])
      })
      await t.step("До-дієз і ре-бемоль звучать однаково. Кнопка «Інше написання» міняє одне на друге.", async () => {
        await t.click('[aria-label="Інше написання: до♯ ↔ ре♭"]', { wait: 900 })
      })
      await t.step("У меню ноти, в розділі «Знак при ноті», — ще дубль-дієз і дубль-бемоль.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_0"] .notehead', { button: "right", wait: 900 })
        await menuSub(t, "Знак при ноті")
        await t.click(await menuItem(t, "Дубль-дієз"), { wait: 900 })
      })
      await t.step("Права кнопка на самому знаку — його меню, а «Що означає цей знак?» відкриє довідник саме на ньому.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_0"] .accid', { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Що означає цей знак?"), { wait: 2200 })
        await esc(t)
      })
    },
  },
  {
    id: "12-akordy",
    title: "Акорди",
    sub: "«+3», «+5», нота акорду, арпеджіо",
    doc: CHORDS,
    async setup(t) {
      await zoom(t, 4)
    },
    async run(t) {
      await t.step("Виділіть ноту. Праворуч, у розділі «Нота», — «Додати до акорду»: «+3» — терція над верхньою нотою.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"] .notehead')
        await tap(t, NOTE_SEC, "терцію вище", { wait: 800 })
      })
      await t.step("Ще раз «+3» — і акорд до-мажор готовий: до, мі, соль. «+5» — квінта, «+8» — октава, «-3» — терція під нижньою нотою.", async () => {
        await tap(t, NOTE_SEC, "терцію вище", { wait: 800 })
        await hover(t, NOTE_SEC, "квінту вище")
        await hover(t, NOTE_SEC, "октаву вище")
        await hover(t, NOTE_SEC, "терцію нижче")
      })
      await t.step("Розділ тепер називається «Акорд» — у ньому всі ноти акорду.", async () => {
        await t.move(`${SEC("Акорд")} h3`, 20)
      })
      await t.step("Права кнопка на нотоносці — «Додати до акорду» саме ту ноту, де курсор.", async () => {
        const p = await staffPoint(t, 0, 0, 5, '.nota-score [data-id="e0_0_0_1"]')
        await t.click(p, { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Додати до акорду"), { wait: 900 })
      })
      await t.step("Натисніть на одну ноту акорду — меню працює лише з нею: «Видалити цю ноту акорду».", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0n2"] .notehead', { button: "right", wait: 900 })
        await t.move(await menuItem(t, "Видалити цю ноту акорду"), 16)
        await t.sleep(700)
        await esc(t)
      })
      await t.step("Арпеджіо — звуки акорду по черзі знизу вгору: розділ «Прикраси».", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0n0"] .notehead', { button: "right", wait: 900 })
        await menuSub(t, "Прикраси")
        await t.click(await menuItem(t, "Арпеджіо: звуки акорду по черзі знизу вгору"), { wait: 900 })
      })
      await t.step("Пробіл — послухати.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0n0"] .notehead')
        await t.key(" ", ["Пробіл"])
        await t.sleep(2500)
        await t.key(" ", ["Пробіл"])
      })
    },
  },
  {
    id: "13-posunuty",
    title: "Посунути ноту: раніше, пізніше, вставити",
    short: "Раніше, пізніше, вставити",
    sub: "Зсув ноти, вставка паузи й ноти",
    doc: MOVE,
    async setup(t) {
      await zoom(t, 4)
    },
    async run(t) {
      await t.step("«Пізніше» посуває ноту на тривалість, вибрану вгорі, — тут на чверть; перед нею стає пауза.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_0"] .notehead')
        await t.click('[aria-label="Пізніше"]', { wait: 900 })
      })
      await t.step("«Раніше» — назад. З клавіатури — Альт зі стрілкою вліво чи вправо.", async () => {
        await t.key("Alt+ArrowLeft", ["Alt", "←"])
      }, { cap: "«Раніше» — назад. З клавіатури — Alt + ← →." })
      await t.step("«Вставити паузу» — пауза перед нотою; ноти за нею посуваються, а місце береться з паузи в кінці такту.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_1"] .notehead')
        await t.click('[aria-label="Вставити паузу"]', { wait: 1100 })
      })
      await t.step("Права кнопка на нотоносці над нотою — «Вставити перед нею ноту» тієї висоти, де курсор.", async () => {
        const p = await staffPoint(t, 2, 0, 1, '.nota-score [data-id="e2_0_0_1"]')
        await t.click(p, { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Вставити перед нею ноту"), { wait: 900 })
      })
      await t.step("«Нота → пауза» лишає місце порожнім — ноти після неї не рухаються.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_3"] .notehead', { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Нота → пауза"), { wait: 900 })
      })
      await t.step("Коли вільного місця в такті немає, програма підкаже: спершу приберіть паузу чи ноту в кінці такту.", async () => {
        await t.click('.nota-score [data-id="e3_0_0_0"] .notehead')
        await t.click('[aria-label="Вставити паузу"]', { wait: 1800 })
      })
    },
  },
  {
    id: "14-vydilennia",
    title: "Виділення тактів: копіювати, вставити, вирізати",
    short: "Виділення тактів",
    sub: "Копіювати, вставити, вирізати, очистити",
    doc: RANGE,
    async setup(t) {
      await zoom(t, 1)
    },
    async run(t) {
      await t.step("Натисніть на ноту в першому такті, а потім із Шифтом — у третьому: виділено такти з першого по третій.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"] .notehead')
        await shiftClick(t, '.nota-score [data-id="e2_0_0_0"] .notehead')
        await t.sleep(500)
      }, { cap: "Натисніть на ноту в першому такті, а потім із Shift — у третьому: виділено такти з першого по третій." })
      await t.step("З'являється смужка: «Копіювати», «Очистити», «Видалити такти», «Зняти виділення».", async () => {
        for (const x of ["Очистити", "Видалити такти", "Зняти виділення"]) await hover(t, null, x, { exact: true })
      })
      await t.step("Скопіюйте.", async () => {
        await tap(t, null, "Копіювати", { exact: true, wait: 900 })
      })
      await t.step("Натисніть на паузу в п'ятому такті й вставте — Контрол і Ве, на Маку — Команд і Ве.", async () => {
        await t.click('.nota-score [data-id="e4_0_0_0"]')
        await viaMenu(t, "Правка", "Вставити", ["Ctrl / ⌘", "V"])
        await t.sleep(600)
      }, { cap: "Натисніть на паузу в п'ятому такті й вставте — Ctrl + V (на Mac — ⌘ + V)." })
      await t.step("Права кнопка всередині виділення — меню тактів: вирізати, очистити, видалити, вставити такт.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"] .notehead')
        await shiftClick(t, '.nota-score [data-id="e1_0_0_0"] .notehead')
        await t.click('.nota-score [data-id="e0_0_0_2"] .notehead', { button: "right", wait: 900 })
        for (const x of ["Вирізати такти", "Очистити такти", "Видалити такти"]) await t.move(await menuItem(t, x), 14)
        await t.sleep(600)
        await esc(t)
      })
      await t.step("Одна нота — так само: «Копіювати» й «Вставити» в її меню.", async () => {
        await t.click('.nota-score [data-id="e3_0_0_0"] .notehead', { button: "right", wait: 900 })
        await t.move(await menuItem(t, "Копіювати"), 16)
        await t.sleep(700)
        await esc(t)
      })
      await t.step("Контрол і А — виділити все; Ескейп — зняти виділення.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"] .notehead')
        await viaMenu(t, "Правка", "Виділити все", ["Ctrl / ⌘", "A"])
        await t.key("Escape", ["Esc"])
      }, { cap: "Ctrl + A (на Mac — ⌘ + A) — виділити все; Esc — зняти виділення." })
    },
  },
  {
    id: "15-takty",
    title: "Такти: додати, вставити, видалити",
    short: "Додати й видалити такти",
    sub: "Новий такт, очистити, видалити, затакт",
    doc: MEAS,
    async setup(t) {
      await zoom(t, 2)
    },
    async run(t) {
      await t.step("Кнопка «Додати такт» угорі — новий порожній такт одразу після того, де виділена нота.", async () => {
        await t.click('.nota-score [data-id="e2_0_0_0"] .notehead')
        await t.click('[aria-label="Додати такт"]', { wait: 900 })
      })
      await t.step("Праворуч, у розділі «Такт», — «такт перед», «такт після» і «видалити такт».", async () => {
        await t.click('.nota-score [data-id="e1_0_0_0"] .notehead')
        await hover(t, SEC("Такт 2"), "такт перед")
        await hover(t, SEC("Такт 2"), "видалити такт")
        await tap(t, SEC("Такт 2"), "такт після", { wait: 900 })
        await see(t)
      })
      await t.step("У меню такту — «Очистити такт»: ноти зникають, лишається пауза.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_0"] .notehead', { button: "right", wait: 900 })
        await menuSub(t, "Такт 2")
        await t.click(await menuItem(t, "Очистити такт"), { wait: 900 })
      })
      await t.step("Делейт на паузі цілого такту — і порожній такт зникає.", async () => {
        await t.click('.nota-score [data-id="e1_0_0_0"]')
        await t.key("Delete", ["Delete"])
        await t.sleep(600)
      }, { cap: "Delete на паузі цілого такту — і порожній такт зникає." })
      await t.step("Делейт на першій паузі пісні — перший такт стає затактом, коротшим на цю паузу.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"]')
        await t.key("Delete", ["Delete"])
        await t.sleep(900)
      }, { cap: "Delete на першій паузі пісні — перший такт стає затактом, коротшим на цю паузу." })
      await t.step("Затакт позначено й праворуч, у розділі першого такту.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"] .notehead')
        await hover(t, 'aside[aria-label="Властивості"]', "Затакт", { kind: "label" })
      })
    },
  },
  {
    id: "17-slova-sklady",
    title: "Слова по складах",
    sub: "Клавіша L, розспів, слова під іншою партією",
    spoken: "Слова по складах",
    doc: noLyrics(CHORALE),
    async run(t) {
      await t.step("Натисніть на ноту й клавішу Ел — під нотою з'явиться поле для складу.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"] .notehead')
        await t.key("l", ["L"])
      }, { cap: "Натисніть на ноту й клавішу L — під нотою з'явиться поле для складу." })
      await t.step("Пишіть: дефіс — наступний склад того ж слова, пробіл — нове слово; курсор сам іде до наступної ноти.", async () => {
        await t.type("Хва-ла То-бі, Гос-", 140)
      })
      await t.step("Підкреслення — розспів: склад тягнеться ще на одну ноту. Зірочка — нота без складу.", async () => {
        await t.type("по-ди _", 140)
        await t.key("Escape", ["Esc"])
      })
      await t.step("Слова цілими куплетами — кнопка «Слова куплетів цілком»; там же — «Під якою партією»: скажімо, під тенором.", async () => {
        await t.click('.nota-score [data-id="e0_1_0_0"] .notehead')
        await tap(t, SEC("Слова"), "Слова куплетів цілком", { wait: 1000 })
        await choose(t, '[role="dialog"]', "Під якою партією", "Тенор").catch(() => {})
      })
      await t.step("Зніміть «Ділити слова на склади самому» — і текст ляже так, як ви поділили дефісами.", async () => {
        await hover(t, '[role="dialog"]', "Ділити слова на склади самому", { kind: "label" })
        await esc(t)
      })
      await t.step("Склад правою кнопкою — «Правити склад» чи «Прибрати склад».", async () => {
        await t.click('.nota-score [data-id="Ye0_0_0_1v0"]', { button: "right", wait: 900 })
        await t.move(await menuItem(t, "Прибрати склад"), 16)
        await t.sleep(700)
        await esc(t)
      })
    },
  },
)

/** Тактова риска між двома нотами (за їхніми голівками: рамка ноти зі словом ширша за риску). */
const barBetween = (t, aSel, bSel) =>
  t.win.evaluate(
    ([aSel, bSel]) => {
      const a = document.querySelector(`${aSel} .notehead`)?.getBoundingClientRect()
      const b = document.querySelector(`${bSel} .notehead`)?.getBoundingClientRect()
      const r = [...document.querySelectorAll(".nota-score g.barLine")].map((g) => g.getBoundingClientRect()).find((r) => r.height > 0 && a && b && r.left > a.right && r.right < b.left)
      return r && { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 20) }
    },
    [aSel, bSel],
  )
/** Поле в меню нот (сторінка «Ремарка, акорд, темп» тощо): натиснути, надрукувати, Enter. */
const menuInput = async (t, label, text) => {
  const sel = await t.win.evaluate((label) => {
    const norm = (x) => (x ?? "").replace(/\s+/g, " ").trim()
    const input = [...document.querySelectorAll("[data-score-menu] input")].find((i) => {
      const near = [i.getAttribute("aria-label"), i.getAttribute("placeholder"), i.closest("label")?.textContent, i.closest("form")?.textContent].map(norm)
      return near.some((v) => v.startsWith(label) || v.includes(label))
    })
    if (!input) return null
    const k = `t${Math.random().toString(36).slice(2, 9)}`
    input.setAttribute("data-tut", k)
    return `[data-tut="${k}"]`
  }, label)
  if (!sel) throw new Error(`немає поля «${label}» у меню`)
  await t.click(sel, { wait: 250 })
  await t.type(text, 80)
  await t.win.keyboard.press("Enter")
  await t.sleep(700)
}
const ev = (id) => `.nota-score [data-id="${id}"] .notehead`
/**
 * Повернути сторінку до нот (після дії в панелі «Властивості», яка прокрутила сторінку вниз) — на самий верх: там
 * браузер не підсовує сторінку, коли панель міняє висоту (зсув закрив би щойно відкрите меню правою кнопкою).
 */
const see = async (t) => {
  await t.win.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }))
  await t.sleep(900)
}

const JUMPS = melody("Переходи", [
  [n("4", "C5"), n("4", "D5"), n("4", "E5"), n("4", "C5")],
  [n("4", "E5"), n("4", "F5"), n("2", "G5")],
  [n("4", "E5"), n("4", "F5"), n("2", "G5")],
  [n("4", "G5"), n("4", "E5"), n("2", "C5")],
  [n("4", "D5"), n("4", "E5"), n("2", "D5")],
  [n("1", "C5")],
])
const CLEFS_DOC = melody("Ключі", [
  [n("4", "G4"), n("4", "A4"), n("4", "B4"), n("4", "C5")],
  [n("2", "D5"), n("2", "B4")],
  [n("4", "C5"), n("4", "B4"), n("2", "A4")],
  [n("4", "G4"), n("4", "A4"), n("2", "B4")],
  [n("4", "A4"), n("4", "F#4"), n("2", "G4")],
  [n("1", "G4")],
], 1)
const DYN = melody("Динаміка", [
  [n("4", "C5"), n("4", "D5"), n("4", "E5"), n("4", "F5")],
  [n("4", "G5"), n("4", "A5"), n("4", "B5"), n("4", "C6")],
  [n("4", "C6"), n("4", "G5"), n("2", "E5")],
  [n("4", "E5"), n("4", "D5"), n("4", "C5"), n("4", "C5")],
])
const ORN = melody("Прикраси", [
  [n("4", "C5"), n("4", "D5"), n("4", "E5"), n("4", "F5")],
  [n("4", "G5"), n("4", "E5"), n("2", "C5")],
  [n("2", "D5"), n("2", "G5")],
  [n("1", "C5")],
])
const SLURS = melody("Ліги", [
  [n("4", "E5"), n("4", "D5"), n("4", "C5"), n("4", "D5")],
  [n("4", "E5"), n("4", "E5"), n("2", "E5")],
  [n("4", "D5"), n("4", "D5"), n("2", "D5")],
  [n("4", "E5"), n("4", "G5"), n("2", "G5")],
])
const LOOK = melody("Вигляд нот", [
  [n("4", "C5"), n("4", "D5"), n("4", "E5"), n("4", "F5")],
  [n("8", "G5"), n("8", "F5"), n("8", "E5"), n("8", "D5"), n("2", "C5")],
  [n("2", "E5"), n("2", "D5")],
  [n("1", "C5")],
])
const TEXTS = melody("Приспів", [
  [n("4", "E5"), n("4", "E5"), n("4", "F5"), n("4", "G5")],
  [n("4", "G5"), n("4", "F5"), n("4", "E5"), n("4", "D5")],
  [n("4", "C5"), n("4", "C5"), n("4", "D5"), n("4", "E5")],
  [n("4.", "E5"), n("8", "D5"), n("2", "D5")],
])
const PIANO = {
  nota: 1,
  meta: { title: "Педаль" },
  parts: [{ id: "P1", name: "Фортепіано", program: 0, staves: [{ clef: "G" }, { clef: "F" }] }],
  measures: [
    { time: "4/4", key: 0, s: [{ v: [[n("2", "E5 G5 C6"), n("2", "D5 G5 B5")]] }, { v: [[n("1", "C3 G3")]] }] },
    { s: [{ v: [[n("2", "C5 F5 A5"), n("2", "C5 E5 G5")]] }, { v: [[n("2", "F2 C3"), n("2", "C3 G3")]] }] },
    { s: [{ v: [[n("2", "B4 D5 G5"), n("2", "B4 D5 F5")]] }, { v: [[n("2", "G2 D3"), n("2", "G2 D3")]] }] },
    { s: [{ v: [[n("1", "C5 E5 C6")]] }, { v: [[n("1", "C2 C3")]] }] },
  ],
}
const STRINGS_BRASS = {
  nota: 1,
  meta: { title: "Прийоми" },
  parts: [
    { id: "P1", name: "Скрипка", program: 40, staves: [{ clef: "G" }] },
    { id: "P2", name: "Труба", program: 56, staves: [{ clef: "G" }] },
  ],
  measures: [
    { time: "4/4", key: 0, s: [{ v: [[n("4", "G4"), n("4", "D5"), n("4", "B4"), n("4", "G5")]] }, { v: [[n("2", "C5"), n("2", "E5")]] }] },
    { s: [{ v: [[n("4", "A5"), n("4", "F5"), n("4", "D5"), n("4", "B4")]] }, { v: [[n("4", "D5"), n("4", "E5"), n("2", "F5")]] }] },
    { s: [{ v: [[n("1", "C5")]] }, { v: [[n("1", "E5")]] }] },
  ],
}

LESSONS.push(
  {
    id: "19-perekhody",
    title: "Переходи: D.C., D.S., Кода, Fine",
    short: "Переходи",
    sub: "Сеньо, кода, D.S. al Coda, повтор такту",
    spoken: "Переходи: Да капо, Даль сеньо, Кода, Фіне",
    doc: JUMPS,
    async setup(t) {
      await zoom(t, 1)
    },
    async run(t) {
      await t.step("Сеньо — місце, звідки повторювати після «Даль сеньо»: розділ «Такт», ряд «Переходи».", async () => {
        await t.click(ev("e1_0_0_0"))
        await tap(t, SEC("Такт 2"), "Сеньо", { wait: 800 })
        await see(t)
      }, { cap: "Сеньо — місце, звідки повторювати після «D.S.»: розділ «Такт», ряд «Переходи»." })
      await t.step("«To Coda» — звідки стрибати до коди, а знак «Кода» — куди.", async () => {
        await t.click(ev("e3_0_0_0"))
        await tap(t, SEC("Такт 4"), "To Coda", { wait: 800 })
        await t.click(ev("e5_0_0_0"))
        await tap(t, SEC("Такт 6"), "Кода", { wait: 800 })
        await see(t)
      })
      await t.step("Наприкінці такту — сам перехід: «Даль сеньо аль Кода».", async () => {
        await t.click(ev("e4_0_0_0"))
        await choose(t, SEC("Такт 5"), "Перехід наприкінці такту", "D.S. al Coda")
        await see(t)
      }, { cap: "Наприкінці такту — сам перехід: «D.S. al Coda»." })
      await t.step("«Фіне» — тут кінець після повтору; «Да капо» — повторити з початку.", async () => {
        await hover(t, SEC("Такт 5"), "Fine")
      }, { cap: "«Fine» — тут кінець після повтору; «D.C.» — повторити з початку." })
      await t.step("Знак «відсоток» — такт звучить, як попередній.", async () => {
        await t.click(ev("e2_0_0_0"))
        await tap(t, SEC("Такт 3"), "Повтор такту", { wait: 900 })
        await see(t)
      }, { cap: "Знак «%» — такт звучить, як попередній." })
      await t.step("Увімкнено «З повторами» — програвач іде так, як написано переходами.", async () => {
        await hover(t, null, "З повторами")
        await t.click(ev("e0_0_0_0"))
        await t.click(PLAY)
        await t.sleep(3000)
        await t.click(STOP)
      })
    },
  },
  {
    id: "20-kliuchi",
    title: "Ключі, тактові риски й рядки",
    short: "Ключі й риски",
    sub: "Інший ключ, ключ із середини, риски, новий рядок",
    doc: CLEFS_DOC,
    async setup(t) {
      await zoom(t, 1)
    },
    async run(t) {
      await t.step("Права кнопка на ключі — інший ключ: альтовий, теноровий, басовий. Ноти звучать так само.", async () => {
        await t.click(".nota-score g.clef use", { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Альтовий"), { wait: 900 })
      })
      await t.step("Ключ із середини — у меню такту: «Ключ з цього такту».", async () => {
        await t.click(ev("e3_0_0_0"), { button: "right", wait: 900 })
        await menuSub(t, "Такт 4")
        await menuSub(t, "Ключ з цього такту")
        await t.click(await menuItem(t, "Скрипковий"), { wait: 900 })
      })
      await t.step("Права кнопка на тактовій рисці — інша риска: скажімо, подвійна.", async () => {
        await t.click(await barBetween(t, '.nota-score [data-id="e1_0_0_1"]', '.nota-score [data-id="e2_0_0_0"]'), { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Подвійна риска"), { wait: 900 })
      })
      await t.step("Риска штрихами чи крапками — для поділу довгого такту, «без риски» — щоб її не було зовсім.", async () => {
        await t.click(await barBetween(t, '.nota-score [data-id="e2_0_0_2"]', '.nota-score [data-id="e3_0_0_0"]'), { button: "right", wait: 900 })
        await t.click(await menuItem(t, "Риска штрихами"), { wait: 1200 })
      })
      await t.step("«Кінець розділу» — далі ніби новий твір: повтори й «Да капо» не виходять за межі розділу.", async () => {
        await t.click(await barBetween(t, '.nota-score [data-id="e3_0_0_2"]', '.nota-score [data-id="e4_0_0_0"]'), { button: "right", wait: 900 })
        await t.move(await menuItem(t, "Кінець розділу після такту"), 16)
        await t.sleep(900)
        await esc(t)
      }, { cap: "«Кінець розділу» — далі ніби новий твір: повтори й D.C. не виходять за межі розділу." })
    },
  },
  {
    id: "21-dynamika",
    title: "Динаміка й вилки",
    sub: "p, mf, f, sfz, крещендо й димінуендо",
    doc: DYN,
    async setup(t) {
      await zoom(t, 2)
    },
    async run(t) {
      await t.step("Виділіть ноту. У розділі «Позначки» — динаміка: піано, мецо-форте, форте.", async () => {
        await t.click(ev("e0_0_0_0"))
        await tap(t, SEC("Позначки"), "p", { exact: true, wait: 800 })
        await see(t)
      }, { cap: "Виділіть ноту. У розділі «Позначки» — динаміка: p, mf, f…" })
      await t.step("Рідші — у списку «ще»: сфорцандо, форте-піано й інші.", async () => {
        await t.click(ev("e2_0_0_0"))
        await choose(t, SEC("Позначки"), "ще…", "sfz")
        await see(t)
      }, { cap: "Рідші — у списку «ще…»: sfz, fp та інші." })
      await t.step("Вилка: «гучніше» на першій ноті й «кінець» — на останній.", async () => {
        await t.click(ev("e1_0_0_0"))
        await tap(t, SEC("Позначки"), "< гучніше", { wait: 700 })
        await t.click(ev("e1_0_0_3"))
        await tap(t, SEC("Позначки"), "кінець", { exact: true, wait: 800 })
        await see(t)
      }, { cap: "Вилка: «< гучніше» на першій ноті й «кінець» — на останній." })
      await t.step("«Тихіше» — так само, димінуендо.", async () => {
        await t.click(ev("e3_0_0_0"))
        await tap(t, SEC("Позначки"), "> тихіше", { wait: 700 })
        await t.click(ev("e3_0_0_3"))
        await tap(t, SEC("Позначки"), "кінець", { exact: true, wait: 800 })
        await see(t)
      }, { cap: "«> тихіше» — так само, димінуендо." })
      await t.step("Права кнопка на вилці — прибрати її чи змінити.", async () => {
        await t.click(await strokePoint(t, '.nota-score [data-id^="Zhp-e1_0_0_0"]'), { button: "right", wait: 900 })
        await t.move(await menuItem(t, "Прибрати вилку"), 16)
        await t.sleep(800)
        await esc(t)
      })
      await t.step("Програвач грає динаміку: тихі ноти — тихо, вилка — поступово.", async () => {
        await t.click(ev("e0_0_0_0"))
        await t.click(PLAY)
        await t.sleep(3000)
        await t.click(STOP)
      })
    },
  },
  {
    id: "22-prykrasy",
    title: "Фермати, прикраси, тремоло",
    sub: "Фермата, трель, мордент, глісандо, тремоло",
    doc: ORN,
    async setup(t) {
      await zoom(t, 3)
    },
    async run(t) {
      await t.step("Фермата — у розділі «Позначки», ряд «Штрихи»: нота звучить довше.", async () => {
        await t.click(ev("e1_0_0_2"))
        await tap(t, SEC("Позначки"), "Фермата", { exact: true, wait: 800 })
        await see(t)
      })
      await t.step("Нижче з'явився ряд «Фермата»: дуже коротка, коротка, звичайна, довга, дуже довга.", async () => {
        await hover(t, SEC("Позначки"), "коротка", { exact: true })
        await tap(t, SEC("Позначки"), "довга", { exact: true, wait: 800 })
        await see(t)
      })
      await t.step("Трель, мордент, групето — ряд «Прикраси».", async () => {
        await t.click(ev("e0_0_0_1"))
        await tap(t, SEC("Позначки"), "Трель", { wait: 800 })
        await hover(t, SEC("Позначки"), "Мордент")
        await hover(t, SEC("Позначки"), "Групето")
      })
      await t.step("Біля трелі — знак над нею: тр-дієз чи тр-бемоль.", async () => {
        await choose(t, SEC("Позначки"), "tr: за тональністю", "tr ♯")
        await see(t)
      }, { cap: "Біля трелі — знак над нею: tr ♯ чи tr ♭." })
      await t.step("Глісандо — ковзання до наступної ноти.", async () => {
        await t.click(ev("e2_0_0_0"))
        await tap(t, SEC("Позначки"), "Глісандо", { wait: 800 })
        await see(t)
      })
      await t.step("Тремоло — одна, дві чи три риски: нота дрібно повторюється.", async () => {
        await t.click(ev("e3_0_0_0"))
        await tap(t, SEC("Позначки"), "Тремоло: 3", { wait: 900 })
        await see(t)
      })
    },
  },
  {
    id: "23-ligy",
    title: "Ліги: фразувальні, пунктирні, l.v.",
    short: "Ліги",
    sub: "Фраза, довга фраза, ліга, пунктир, l.v.",
    spoken: "Ліги: фразувальні, пунктирні, «ел ве»",
    doc: SLURS,
    async setup(t) {
      await zoom(t, 3)
    },
    async run(t) {
      await t.step("Клавіша Ес чи «фраза» праворуч — фразувальна ліга до наступної ноти.", async () => {
        await t.click(ev("e0_0_0_0"))
        await t.key("s", ["S"])
      }, { cap: "Клавіша S чи «фраза ⌒» праворуч — фразувальна ліга до наступної ноти." })
      await t.step("Довга фраза: у меню «Ліги» — «починається тут» на першій ноті й «закінчується тут» на останній.", async () => {
        await t.click(ev("e0_0_0_2"), { button: "right", wait: 900 })
        await menuSub(t, "Ліги")
        await t.click(await menuItem(t, "Фразувальна ліга починається тут"), { wait: 800 })
        await t.click(ev("e1_0_0_2"), { button: "right", wait: 900 })
        await menuSub(t, "Ліги")
        await t.click(await menuItem(t, "Фразувальна ліга закінчується тут"), { wait: 900 })
      })
      await t.step("«Фраза пунктиром» — для частини куплетів.", async () => {
        await t.click(ev("e2_0_0_0"))
        await tap(t, NOTE_SEC, "фраза ┄", { wait: 800 })
        await see(t)
      }, { cap: "«фраза ┄» — пунктирна: для частини куплетів." })
      await t.step("Ліга між однаковими нотами — клавіша Те.", async () => {
        await t.click(ev("e3_0_0_1"))
        await t.key("t", ["T"])
      }, { cap: "Ліга між однаковими нотами — клавіша T." })
      await t.step("«Ліга пунктиром» — та сама ліга, лише для частини куплетів.", async () => {
        await tap(t, NOTE_SEC, "ліга пунктиром", { wait: 800 })
        await see(t)
      })
      await t.step("«Ел ве» — звук не глушиться до кінця такту, як дзвін чи арфа.", async () => {
        await t.click(ev("e2_0_0_2"))
        await tap(t, NOTE_SEC, "l.v.", { exact: true, wait: 900 })
        await see(t)
      }, { cap: "«l.v.» — звук не глушиться до кінця такту, як дзвін чи арфа." })
    },
  },
  {
    id: "24-vyhliad",
    title: "Вигляд ноти й форшлаги",
    sub: "Голівки, штилі, ребра, підказки, форшлаги",
    doc: LOOK,
    async setup(t) {
      await zoom(t, 3)
    },
    async run(t) {
      await t.step("Форма голівки — меню «Вигляд ноти»: хрестик, ромб, риска чи в дужках.", async () => {
        await t.click(ev("e0_0_0_1"), { button: "right", wait: 900 })
        await menuSub(t, "Вигляд ноти")
        await t.click(await menuItem(t, "хрестик"), { wait: 900 })
      })
      await t.step("Там само — штиль угору чи вниз і ребро: почати нове чи окремо, з прапорцем.", async () => {
        await t.click(ev("e1_0_0_2"), { button: "right", wait: 900 })
        await menuSub(t, "Вигляд ноти")
        await t.click(await menuItem(t, "Почати нове ребро"), { wait: 900 })
      })
      await t.step("Нота-підказка — дрібна й не звучить: підказка з іншої партії.", async () => {
        await t.click(ev("e0_0_0_3"), { button: "right", wait: 900 })
        await menuSub(t, "Вигляд ноти")
        await t.click(await menuItem(t, "Нота-підказка"), { wait: 900 })
      })
      await t.step("Форшлаг — коротка нота перед основною: кнопка «форшлаг» праворуч; ще раз — довгий, ще раз — прибрати.", async () => {
        await t.click(ev("e2_0_0_0"))
        await tap(t, NOTE_SEC, "форшлаг", { exact: true, wait: 900 })
        await see(t)
      })
      await t.step("Висоту форшлагу змінюють стрілками вгору й униз.", async () => {
        await t.key("ArrowUp", ["↑"])
        await t.key("ArrowUp", ["↑"])
      })
    },
  },
  {
    id: "25-teksty",
    title: "Ремарки, акорди буквами й темп",
    short: "Ремарки, акорди й темп",
    sub: "rit., акорди над нотами, темп, напис над тактом",
    spoken: "Ремарки, акорди буквами й темп",
    doc: TEXTS,
    async setup(t) {
      await zoom(t, 2)
    },
    async run(t) {
      await t.step("Акорди буквами — поле «Акорд буквами» в розділі «Позначки».", async () => {
        for (const [id, ch] of [["e0_0_0_0", "C"], ["e1_0_0_0", "G7/B"], ["e2_0_0_0", "Am"], ["e3_0_0_0", "F"]]) {
          await t.click(ev(id))
          await fill(t, await mark(t, SEC("Позначки"), "Am, D7/F#", { kind: "input" }), ch)
        }
        await see(t)
      })
      await t.step("У розділі «Про твір» — як писати сі: B чи H, як у наших збірках.", async () => {
        await choose(t, SEC("Про твір"), "B (англійський запис)", "H (як у наших збірках)")
        await see(t)
      })
      await t.step("Ремарка над нотою — поле «Ремарка»: рітенуто, а темпо, соло.", async () => {
        await t.click(ev("e3_0_0_1"))
        await fill(t, await mark(t, SEC("Позначки"), "rit., a tempo, соло", { kind: "input" }), "rit.")
        await see(t)
      }, { cap: "Ремарка над нотою — поле «Ремарка»: rit., a tempo, соло." })
      await t.step("Темп із будь-якої ноти — у меню «Ремарка, акорд, темп».", async () => {
        await t.click(ev("e2_0_0_0"), { button: "right", wait: 900 })
        await menuSub(t, "Ремарка, акорд, темп")
        await menuInput(t, "Темп з цієї ноти", "72")
        await esc(t)
      })
      await t.step("Напис над тактом і позначка в рамці — розділ «Такт»: «Приспів», «А».", async () => {
        await t.click(ev("e0_0_0_0"))
        await fill(t, await mark(t, SEC("Такт 1"), "Напис над тактом", { kind: "input" }), "Приспів")
        await fill(t, await mark(t, SEC("Такт 1"), "Позначка в рамці", { kind: "input" }), "A")
        await t.click(ev("e0_0_0_1"))
        await see(t)
      })
    },
  },
  {
    id: "26-pedal",
    title: "Педаль фортепіано",
    sub: "Кнопка «Педаль», Ped. і ✱, перебрати",
    doc: PIANO,
    async setup(t) {
      await zoom(t, 1)
    },
    async run(t) {
      await t.step("Коли в нотах фортепіано немає педалі, у програвачі є кнопка «Педаль»: програма натискає її сама, як піаніст.", async () => {
        await hover(t, null, "Педаль", { exact: true })
        await t.sleep(600)
      })
      await t.step("Позначити педаль самому — розділ «Позначки»: «Пед» — натиснути, зірочка — відпустити.", async () => {
        await reveal(t, ".nota-score")
        await t.click(ev("e0_1_0_0"))
        await tap(t, SEC("Позначки"), "Ped.", { exact: true, wait: 800 })
        await t.click(ev("e1_1_0_1"))
        await tap(t, SEC("Позначки"), "✱", { exact: true, wait: 800 })
        await see(t)
      }, { cap: "Позначити педаль самому — розділ «Позначки»: «Ped.» — натиснути, «✱» — відпустити." })
      await t.step("«Перебрати» — відпустити й одразу натиснути: на зміні гармонії.", async () => {
        await t.click(ev("e1_1_0_0"))
        await tap(t, SEC("Позначки"), "перебрати", { exact: true, wait: 800 })
        await see(t)
      })
      await t.step("Середня педаль, состенуто, і ліва, уна корда, — там само.", async () => {
        await hover(t, SEC("Позначки"), "Sost.", { exact: true })
        await hover(t, SEC("Позначки"), "una corda", { exact: true })
      }, { cap: "Середня педаль (Sost.) і ліва (una corda) — там само." })
      await t.step("Права кнопка на знаку педалі — його меню.", async () => {
        await reveal(t, ".nota-score")
        await t.click('.nota-score [data-id^="Zped-e0_1_0_0"]', { button: "right", wait: 1200 })
        await esc(t)
      })
      await t.step("Щойно в нотах є педаль, кнопки «Педаль» у програвачі немає: грається, як позначено.", async () => {
        await reveal(t, '[aria-label="Перемотати"]')
        await t.move('[aria-label="Перемотати"]', 20)
      })
    },
  },
  {
    id: "27-pryiomy",
    title: "Прийоми гри інструментів",
    short: "Прийоми гри",
    sub: "pizz. і arco, смичок, сурдина, 8va, аплікатура",
    spoken: "Прийоми гри інструментів",
    doc: STRINGS_BRASS,
    async setup(t) {
      await zoom(t, 1)
    },
    async run(t) {
      await t.step("Скрипка: у розділі «Позначки» — «піцикато», щипком, і «арко» — знову смичком.", async () => {
        await t.click(ev("e0_0_0_0"))
        await tap(t, SEC("Позначки"), "pizz.", { exact: true, wait: 800 })
        await t.click(ev("e1_0_0_0"))
        await tap(t, SEC("Позначки"), "arco", { exact: true, wait: 800 })
        await see(t)
      }, { cap: "Скрипка: у розділі «Позначки» — «pizz.», щипком, і «arco» — знову смичком." })
      await t.step("Смичок донизу й угору, флажолет — ряд «Прийоми гри».", async () => {
        await t.click(ev("e0_0_0_1"))
        await tap(t, SEC("Позначки"), "Смичок донизу", { wait: 800 })
        await hover(t, SEC("Позначки"), "Смичок угору")
        await hover(t, SEC("Позначки"), "Флажолет")
      })
      await t.step("Труба: «кон сордіно» — із сурдиною.", async () => {
        await t.click(ev("e0_1_0_0"))
        await tap(t, SEC("Позначки"), "con sord.", { exact: true, wait: 800 })
        await see(t)
      }, { cap: "Труба: «con sord.» — із сурдиною." })
      await t.step("Джазові прийоми: під'їзд знизу, падіння, злет і спад наприкінці ноти.", async () => {
        await t.click(ev("e1_1_0_0"))
        await tap(t, SEC("Позначки"), "Під'їзд до ноти знизу", { wait: 800 })
        await hover(t, SEC("Позначки"), "Злет угору наприкінці")
      })
      await t.step("Октавна лінія «вісім ва» — грати октавою вище, ніж написано.", async () => {
        await t.click(ev("e2_0_0_0"))
        await tap(t, SEC("Позначки"), "8va", { exact: true, wait: 900 })
        await see(t)
      }, { cap: "Октавна лінія 8va — грати октавою вище, ніж написано." })
      await t.step("Аплікатура й цифровка — поля нижче: пальці для нот і цифри генерал-баса.", async () => {
        await t.click(ev("e1_0_0_1"))
        await fill(t, await mark(t, SEC("Позначки"), "аплікатура", { kind: "input" }), "2")
        await hover(t, SEC("Позначки"), "цифровка", { kind: "input" })
      })
    },
  },
)

/** Пункт меню програми (системне меню) за назвою — в усіх розділах, якою б мовою не були їхні назви. */
const menuAny = (t, label) =>
  t.app.evaluate(({ Menu }, label) => {
    const walk = (items) => {
      for (const i of items) {
        if (i.label === label) return i
        const r = i.submenu && walk(i.submenu.items)
        if (r) return r
      }
    }
    const item = walk(Menu.getApplicationMenu().items)
    if (!item) throw new Error(`немає пункту меню «${label}»`)
    item.click()
  }, label)
/** Точка ладу на грифі: струна 1 — перша (тонка), лад 1… (між лініями ладів). */
const fretPoint = (t, string, fret) =>
  t.win.evaluate(
    ([string, fret]) => {
      const svg = document.querySelector("svg .strings")?.closest("svg")
      if (!svg) return null
      const ys = [...svg.querySelectorAll(".strings line")].map((l) => { const r = l.getBoundingClientRect(); return r.top + r.height / 2 }).sort((a, b) => a - b)
      const xs = [...svg.querySelectorAll(".frets line")].map((l) => { const r = l.getBoundingClientRect(); return r.left + r.width / 2 }).sort((a, b) => a - b)
      if (ys.length < string || xs.length <= fret) return null
      return { x: (xs[fret - 1] + xs[fret]) / 2, y: ys[string - 1] }
    },
    [string, fret],
  )
/** Нові ноти з шаблону (до заставки): «Файл» → «Нові ноти…» → шаблон, назва, кількість тактів → «Створити». */
const fromTemplate = async (t, name, title, bars = "8") => {
  await t.clickText("Файл", { wait: 500 })
  await t.click(await t.byText("Нові ноти", '[role="menuitem"]'), { wait: 900 })
  await t.win.waitForSelector('[role="dialog"] button[aria-pressed]', { timeout: 10_000 })
  await t.click(await template(t, name), { wait: 300 })
  await t.click('[role="dialog"] input[placeholder^="Наприклад"]', { wait: 150 })
  await t.type(title, 10)
  await fill(t, await mark(t, '[role="dialog"]', "Скільки тактів", { kind: "input" }), bars, { enter: false })
  await t.clickText("Створити", { scope: '[role="dialog"] button', wait: 1500 })
}

const THREE = (() => {
  const v = [
    ["Хва-", "ла", "То-", "бі,", "Гос-", "по-", "ди,", "А-", "мінь."],
    ["Сла-", "ва", "То-", "бі,", "Бо-", "же", "наш,", "А-", "мінь."],
    ["Свя-", "тий,", "Свя-", "тий,", "Свя-", "тий", "є", "Бог", "наш."],
  ]
  const ps = ["G4", "G4", "A4", "B4", "C5", "B4", "A4", "A4", "G4"]
  const ds = ["4", "4", "4", "4", "4", "4", "4", "4", "1"]
  const notes = ps.map((p, k) => n(ds[k], p, { l: v.map((x) => x[k]) }))
  return melody("Три куплети", [notes.slice(0, 4), notes.slice(4, 8), notes.slice(8)], 1)
})()
const SONG = melody("Пісня", [
  [n("4", "E5"), n("4", "D5"), n("4", "C5"), n("4", "D5")],
  [n("4", "E5"), n("4", "E5"), n("2", "E5")],
  [n("1", "C5")],
])

LESSONS.push(
  {
    id: "29-prohravach",
    title: "Програвач докладно: метроном, відлік, куплети",
    short: "Програвач докладно",
    sub: "Перемотування, метроном, відлік, усі куплети",
    doc: THREE,
    async setup(t) {
      await zoom(t, 2)
    },
    async run(t) {
      await t.step("Повзунок у програвачі — перемотати на будь-яке місце.", async () => {
        const p = await t.move('[aria-label="Перемотати"]', 22)
        const w = await t.win.evaluate(() => document.querySelector('[aria-label="Перемотати"]').getBoundingClientRect().width)
        await t.win.mouse.move(p.x - w / 2 + 6, p.y, { steps: 10 })
        await t.win.mouse.down()
        await t.win.mouse.move(p.x - w / 2 + w * 0.4, p.y, { steps: 18 })
        await t.win.mouse.up()
        await t.sleep(400)
      })
      await t.step("«Метроном» клацає долі, а «Відлік такту» — такт клацань перед початком.", async () => {
        await tap(t, null, "Метроном", { exact: true, wait: 500 })
        await tap(t, null, "Відлік такту", { exact: true, wait: 500 })
      })
      await t.step("Куплетів три — увімкнено «Усі куплети»: ноти граються тричі, а програвач показує, який куплет звучить.", async () => {
        await hover(t, null, "Усі куплети")
        await t.click(ev("e0_0_0_0"))
        await t.click(PLAY)
        await t.sleep(3200)
        const pill = await mark(t, null, "Куплет 1 з 3", { kind: "span, div" }).catch(() => null)
        if (pill) await t.move(pill, 18)
      })
      await t.step("Під час гри натисніть на ноту — гра піде звідти.", async () => {
        await t.click(ev("e1_0_0_2"))
        await t.sleep(1800)
        await t.click(STOP)
      })
      await t.step("Те саме — «Грати звідси» в меню ноти.", async () => {
        await t.click(ev("e2_0_0_0"), { button: "right", wait: 900 })
        await t.move(await menuItem(t, "▶ Грати звідси"), 16)
        await t.sleep(700)
        await esc(t)
      })
      await t.step("Біля кожної партії — повзунок гучності.", async () => {
        await t.move('[aria-label^="Гучність:"]', 22)
      })
    },
  },
  {
    id: "30-partii-tvir",
    title: "Партії й відомості про твір",
    short: "Партії й «Про твір»",
    sub: "Додати партію, назва, порядок, голоси, автори",
    doc: SONG,
    async setup(t) {
      await zoom(t, 1)
    },
    async run(t) {
      await t.step("У розділі «Партії» — додати партію: зі скрипковим ключем, з басовим, ударні чи фортепіано.", async () => {
        await t.click(ev("e0_0_0_0"))
        await reveal(t, SEC("Партії"))
        await tap(t, SEC("Партії"), "партія (басовий)", { contains: true, wait: 1000 })
      })
      await t.step("Назва партії — просто впишіть.", async () => {
        await fill(t, await mark(t, SEC("Партії"), "Назва партії", { kind: "input", last: true }), "Бас")
      })
      await t.step("«Вище» й «Нижче» — порядок партій.", async () => {
        await tap(t, SEC("Партії"), "Вище", { exact: true, last: true, wait: 900 })
      })
      await t.step("«Як звучить» — для інструментів, що звучать октавою нижче, ніж записано, як гітара.", async () => {
        await choose(t, SEC("Партії"), "Звучить як записано", "На октаву нижче")
      })
      await t.step("«Голоси нотоносця» — хто на ньому співає: сопрано й альт, тенор і бас. Так програвач слухає кожен голос окремо.", async () => {
        await choose(t, SEC("Партії"), "одна партія", "Тенор + Бас")
      })
      await t.step("У розділі «Про твір» — підзаголовок, автори музики й слів, обробка, переклад, джерело.", async () => {
        await reveal(t, SEC("Про твір"))
        await fill(t, await mark(t, SEC("Про твір"), "Обробка", { kind: "input" }), "для хору")
      })
      await t.step("Партію прибирає кнопка з кошиком — програма перепитає, чи видаляти її разом з нотами.", async () => {
        await reveal(t, SEC("Партії"))
        await hover(t, SEC("Партії"), "Видалити партію", { last: true })
      })
    },
  },
  {
    id: "31-hitara",
    title: "Гітара: табулатура й гриф",
    short: "Гітара: табулатура й гриф",
    sub: "Лади на грифі, Alt + цифра, вид нот, строй, каподастр",
    doc: null,
    async setup(t) {
      await fromTemplate(t, "Гітара — ноти й табулатура", "Гітара", "4")
    },
    async run(t) {
      await t.step("Шаблон «Гітара — ноти й табулатура»: під нотами — табулатура, а замість клавіатури фортепіано — гриф.", async () => {
        await t.move('.nota-score [data-id="e0_0_0_0"]', 22)
        await t.move("svg .strings", 22)
      })
      await t.step("Натисніть на першу паузу, виберіть тривалість — і натискайте лади на грифі: нота стане і в ноти, і в табулатуру.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"]')
        await t.key("5", ["5"])
        for (const [s, f] of [[2, 1], [2, 3], [1, 1], [1, 3]]) await t.click(await fretPoint(t, s, f), { wait: 450 })
      })
      await t.step("Альт і цифра — лад виділеної ноти на її струні; Альт зі стрілкою — та сама нота на сусідній струні.", async () => {
        await see(t)
        await t.click(ev("e0_0_0_0"))
        await t.key("Alt+5", ["Alt", "5"])
        await t.key("Alt+ArrowDown", ["Alt", "↓"])
      }, { cap: "Alt + цифра — лад виділеної ноти на її струні; Alt + ↑ ↓ — та сама нота на сусідній струні." })
      await t.step("Вид нот угорі: «Ноти», «Ноти й табулатура» чи лише табулатура.", async () => {
        await tap(t, null, "TAB", { exact: true, wait: 1200 })
        await tap(t, null, "Ноти + TAB", { exact: true, wait: 900 })
      }, { cap: "Вид нот угорі: «Ноти», «Ноти + TAB» чи «TAB» — лише табулатура." })
      await t.step("У розділі «Партії» — строй і каподастр.", async () => {
        await reveal(t, SEC("Партії"))
        await choose(t, SEC("Партії"), "Стандартний: E A D G B E", "Drop D")
        await choose(t, SEC("Партії"), "без каподастра", "каподастр: 2")
      })
      await t.step("«Сховати гриф» — нотам більше місця; «Показати гриф» — повернути.", async () => {
        await tap(t, null, "Сховати гриф", { wait: 1000 })
        await tap(t, null, "Показати гриф", { wait: 800 })
      })
    },
  },
  {
    id: "32-hitara-pryiomy",
    title: "Гітара: прийоми й схеми акордів",
    short: "Гітарні прийоми й акорди",
    sub: "H/P, слайд, підтяжка, струна, схеми аплікатури",
    doc: null,
    async setup(t) {
      await fromTemplate(t, "Гітара — ноти й табулатура", "Прийоми", "4")
      await t.click('.nota-score [data-id="e0_0_0_0"]')
      await t.win.keyboard.press("5")
      for (const [str, fr] of [[3, 2], [2, 1], [2, 3], [1, 1], [1, 3], [1, 1], [2, 3], [2, 1], [3, 2]]) await t.click(await fretPoint(t, str, fr), { wait: 200, steps: 4 })
      await t.win.keyboard.press("Escape")
      // Гриф — для набору; тут прийоми й акорди в панелі праворуч, а високий гриф закриває її верх.
      await tap(t, null, "Сховати гриф", { wait: 600, steps: 4 })
      await zoom(t, 1)
    },
    async run(t) {
      await t.step("Гітарні прийоми — розділ «Позначки», ряд «Гітара»: хамер-он і пул-оф, слайд, приглушення долонею, вібрато.", async () => {
        await see(t)
        await t.click(ev("e0_0_0_1"))
        await tap(t, SEC("Позначки"), "H/P", { exact: true, wait: 800 })
        await hover(t, SEC("Позначки"), "слайд", { exact: true })
        await hover(t, SEC("Позначки"), "P.M.", { exact: true })
        await hover(t, SEC("Позначки"), "вібрато", { exact: true })
      }, { cap: "Гітарні прийоми — розділ «Позначки», ряд «Гітара»: H/P (хамер-он і пул-оф), слайд, P.M., вібрато." })
      await t.step("Підтяжка — на чверть тону, на пів чи на цілий тон; «з поверненням» — і назад.", async () => {
        await see(t)
        await t.click(ev("e0_0_0_3"))
        await choose(t, SEC("Позначки"), "без підтяжки", "↗ full")
        await tap(t, SEC("Позначки"), "з поверненням", { wait: 800 })
      })
      await t.step("«Струна» — на якій струні грати ноту: табулатура зміниться сама.", async () => {
        await see(t)
        await t.click(ev("e1_0_0_0"))
        await choose(t, SEC("Позначки"), "струна: сама", "струна 3")
      })
      await t.step("Акорди буквами над нотами — і вгорі з'являються схеми аплікатури.", async () => {
        for (const [id, ch] of [["e0_0_0_0", "Em"], ["e1_0_0_0", "C"], ["e2_0_0_0", "Am"]]) {
          await see(t)
          await t.click(ev(id))
          await fill(t, await mark(t, SEC("Позначки"), "Am, D7/F#", { kind: "input" }), ch)
        }
        await reveal(t, SEC("Акорди твору — аплікатура"))
        await t.move(`${SEC("Акорди твору — аплікатура")} h3`, 20)
      })
      await t.step("Цифри табулатури теж натискаються: права кнопка на цифрі — меню цієї ноти.", async () => {
        await reveal(t, ".nota-score")
        await t.click('.nota-score [data-id^="Ye0_0_0_1f"]', { button: "right", wait: 1200 })
        await esc(t)
      })
    },
  },
  {
    id: "33-udarni",
    title: "Ударні",
    sub: "Панель ударних, кілька ударів разом, набори",
    doc: null,
    async setup(t) {
      await fromTemplate(t, "Ударна установка", "Ритм", "4")
      await zoom(t, 3)
    },
    async run(t) {
      await t.step("Шаблон «Ударна установка»: місце ноти на нотоносці — це інструмент, а не висота.", async () => {
        await t.move(".nota-score svg", 22)
      })
      await t.step("Натисніть на паузу — замість клавіатури з'явиться панель ударних. Тривалість — як завжди: четвірка — восьма.", async () => {
        await t.click('.nota-score [data-id="e0_0_0_0"]')
        await t.key("4", ["4"])
      })
      await t.step("Натискайте: хет, великий барабан, хет, малий барабан — курсор іде далі сам.", async () => {
        for (const x of ["Хет закритий", "Великий барабан", "Хет закритий", "Малий барабан"]) await tap(t, null, x, { exact: true, wait: 450 })
      })
      await t.step("«У ту саму долю» чи Шифт — кілька ударів разом.", async () => {
        await tap(t, null, "у ту саму долю", { exact: true, wait: 500 })
        await tap(t, null, "Тарілка (креш)", { exact: true, wait: 600 })
        await tap(t, null, "у ту саму долю", { exact: true, wait: 500 })
      }, { cap: "«у ту саму долю» чи Shift — кілька ударів разом." })
      await t.step("Праворуч — «Ударні в цій долі»: натисніть, щоб додати чи прибрати удар.", async () => {
        await t.click(ev("e0_0_0_1"))
        await reveal(t, NOTE_SEC)
        await t.move(`${NOTE_SEC} h3`, 20)
      })
      await t.step("Набір ударних — розділ «Партії»: джазова установка, рок, ручна перкусія.", async () => {
        await reveal(t, SEC("Партії"))
        await choose(t, SEC("Партії"), "Ударна установка", "Джазова установка")
      })
    },
  },
)

// «Тиха ніч» (Ф. Грубер, 1818; спільне надбання) у записі ABC — урок 36 відкриває її як файл іншої програми.
const SILENT_NIGHT_ABC = `X:1
T:Тиха ніч
C:Ф. Грубер
M:6/8
L:1/8
Q:3/8=56
K:C
G3/2A/2G E3 | G3/2A/2G E3 | d2 d B3 | c2 c G3 |
A2 A c3/2B/2A | G3/2A/2G E3 | A2 A c3/2B/2A | G3/2A/2G E3 |
d2 d f3/2d/2B | c3 e3 | c G E G3/2F/2D | C6 |]
`
const urokTmp = (name) => join(tmpdir(), `nota-urok-${process.pid}-${name}`)
/** Системні вікна (вибір файлу, «Зберегти як», питання) — без вікон: відповіді наперед, на питання — «Скасувати». */
const stubDialogs = (t, open, save) =>
  t.app.evaluate(
    ({ dialog }, [open, save]) => {
      if (open) dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [open] })
      if (save) dialog.showSaveDialog = async () => ({ canceled: false, filePath: save })
      dialog.showMessageBox = async (w, o) => ({ response: (o ?? w)?.cancelId ?? 0, checkboxChecked: false })
    },
    [open, save],
  )

LESSONS.push(
  {
    id: "36-faily",
    title: "Файли з інших програм і для них",
    short: "Файли інших програм",
    sub: "MusicXML, MuseScore, Guitar Pro, MIDI, ABC; звук, PDF",
    doc: null,
    async setup(t) {
      const abc = urokTmp("tykha-nich.abc")
      writeFileSync(abc, SILENT_NIGHT_ABC)
      await stubDialogs(t, abc, urokTmp("tykha-nich.musicxml"))
    },
    async run(t) {
      await t.step("«Відкрити файл»: ноти з інших програм — MusicXML з MuseScore, Finale чи Sibelius, файли MuseScore, Guitar Pro, NoteWorthy, MIDI й ABC.", async () => {
        await t.clickText("Файл", { wait: 600 })
        await t.click(await t.byText("Відкрити файл", '[role="menuitem"]'), { wait: 300 })
        await t.win.waitForFunction(() => document.querySelectorAll(".nota-score .notehead").length > 20, null, { timeout: 30_000 })
        await t.sleep(500)
      })
      await t.step("Ось «Тиха ніч» із файлу ABC: назва, розмір і темп прочитано, а автор — у розділі «Про твір».", async () => {
        await t.move({ x: 470, y: 470 }, 25)
        await hover(t, SEC("Про твір"), "Музика", { kind: "input" })
        await t.sleep(900)
        await see(t)
      })
      await t.step("Файл можна й просто перетягнути у вікно програми.")
      await t.step("Віддати ноти іншій програмі — меню «Файл», «Для інших програм»: MusicXML чи MIDI.", async () => {
        await t.clickText("Файл", { wait: 700 })
        await t.move(await t.byText("MIDI", '[role="menuitem"]'), 14)
        await t.click(await t.byText("MusicXML", '[role="menuitem"]'), { wait: 1500 })
      })
      await t.step("Звукова доріжка — WAV чи MP3: послухати чи надіслати тим, у кого немає нотної програми.", async () => {
        await t.clickText("Файл", { wait: 700 })
        await t.move(await t.byText("Звук MP3", '[role="menuitem"]'), 16)
        await t.sleep(600)
      })
      await t.step("«Зберегти PDF» і «Друк» — ноти на аркуші з назвою, авторами й усіма куплетами.", async () => {
        await t.move(await t.byText("Зберегти PDF", '[role="menuitem"]'), 14)
        await t.move(await t.byText("Друк", '[role="menuitem"]'), 12)
        await t.sleep(600)
        await esc(t)
      })
    },
  },
  {
    id: "37-prohrama",
    title: "Програма на комп'ютері: збереження, мова, довідка",
    short: "Програма на комп'ютері",
    sub: "Зберегти, копія після збою, мова, довідка, оновлення",
    doc: CHORALE,
    async setup(t) {
      await stubDialogs(t, null, urokTmp("khvala.nota"))
    },
    async run(t) {
      await t.step("Крапка біля назви — є незбережені зміни.", async () => {
        await t.click(ev("e0_0_0_2"))
        await t.key("ArrowUp", ["↑"])
        await t.move('[aria-label="Є незбережені зміни"]', 20)
      })
      await t.step("Зберегти — Контрол і Ес, на Маку — Команд і Ес. Крапка зникає.", async () => {
        await viaMenu(t, "Файл", "Зберегти", ["Ctrl / ⌘", "S"])
        await t.move({ x: 420, y: 60 }, 16)
      }, { cap: "Зберегти — Ctrl + S (на Mac — ⌘ + S). Крапка зникає." })
      await t.step("«Зберегти як» — під іншою назвою чи в іншу теку; у меню «Файл» програми — ще й «Недавні»: останні відкриті ноти.", async () => {
        await t.clickText("Файл", { wait: 700 })
        await t.move(await t.byText("Зберегти як", '[role="menuitem"]'), 16)
        await t.sleep(600)
        await esc(t)
      })
      await t.step("Незбережене програма береже сама: після збою вікно відкриється знову з нотами й підказкою їх зберегти.")
      await t.step("Мова програми — меню «Перегляд»: українська, російська чи англійська; редактор перемикається одразу.", async () => {
        await menuAny(t, "English")
        await t.sleep(2200)
        await menuAny(t, "Українська")
        await t.sleep(900)
      })
      await t.step("У меню «Довідка» — цей посібник з уроками й довідник «Знаки в нотах».", async () => {
        await menuAny(t, "Знаки в нотах — коротка нотна грамота")
        await t.sleep(1800)
        await esc(t)
      })
      await t.step("Про нові версії програма питає сама — під час запуску й кожні три години.")
    },
  },
  {
    id: "38-dopovnennia",
    title: "Доповнення: розпізнавання й живі інструменти",
    short: "Доповнення",
    sub: "Розпізнавання без інтернету, живі інструменти",
    doc: CHORALE,
    async run(t) {
      await t.step("Меню «Файл» — «Доповнення»: те, що програма може завантажити окремо.", async () => {
        await menuAny(t, "Доповнення…")
        await t.win.waitForSelector('[role="dialog"] input[type="checkbox"]', { timeout: 30_000 })
        await t.sleep(600)
      })
      await t.step("«Розпізнавання без інтернету» — PDF і фото розпізнаються просто на комп'ютері, без сайту.", async () => {
        await hover(t, '[role="dialog"]', "Розпізнавання без інтернету", { kind: "label, div, span, strong, b, p, h3, h4", smallest: true })
      })
      await t.step("«Живі інструменти» — записи справжніх інструментів замість синтезованого звуку.", async () => {
        await hover(t, '[role="dialog"]', "Живі інструменти", { kind: "h3, h4, div, span, p, strong", smallest: true })
      })
      await t.step("Позначте потрібне й натисніть «Завантажити вибране»; непотрібне — «Видалити з комп'ютера».", async () => {
        await hover(t, '[role="dialog"]', "Завантажити вибране", { exact: true })
        await t.sleep(600)
      }, { capTop: true })
      await t.step("Коли вийде нове доповнення, програма скаже сама.", async () => {
        await esc(t)
      })
    },
  },
)

LESSONS.sort((a, b) => Number.parseInt(a.id, 10) - Number.parseInt(b.id, 10))

// Помічники — і для гітарного курсу (lessons-guitar.mjs: уроки 39–62 дописує в LESSONS сам).
export { n, r, ev, see, SEC, NOTE_SEC, mark, tap, hover, choose, fill, menuItem, menuSub, menuInput, viaMenu, menuAny, shiftClick, esc, zoom, reveal, scrollTo, fretPoint, fromTemplate, PLAY, STOP, MOD, modKey, staffPoint, stubDialogs, urokTmp, melody, statusChip }
