// Перевірка дрібниць інтерфейсу програми, знайдених під час уроків (26.11): Ctrl/⌘ + A у текстовому полі, клік по
// паузі, контрабас щипком (програма 32) без табулатури. Запуск: node scripts/tutorial/probe-ui.mjs
import { recordLesson } from "./lib.mjs"

const MOD = process.platform === "darwin" ? "Meta" : "Control"
const q = (n, x = {}) => ({ d: "4", n: [n], ...x })
const DOC = {
  nota: 1,
  meta: { title: "Проба" },
  parts: [
    { id: "P1", name: "Мелодія", program: 0, staves: [{ clef: "G" }] },
    { id: "P2", name: "Контрабас", program: 32, staves: [{ clef: "F" }] },
  ],
  measures: [
    { key: 0, time: "4/4", s: [{ v: [[q("C5", { h: "C" }), { d: "4", r: true }, q("E5"), q("F5")]] }, { v: [[{ d: "1", n: ["C3"] }]] }] },
    { s: [{ v: [[q("G5"), q("A5"), { d: "2", r: true }]] }, { v: [[{ d: "1", n: ["G2"] }]] }] },
  ],
}
let ok = 0
let bad = 0
const say = (cond, text) => {
  console.log(`${cond ? "✓" : "✗"} ${text}`)
  cond ? ok++ : bad++
}
await recordLesson({
  id: "probe-ui",
  doc: DOC,
  outDir: process.env.PROBE_OUT ?? "/tmp",
  cacheDir: "/tmp",
  run: async (t) => {
    const sel = () => t.win.evaluate(() => [...document.querySelectorAll(".nota-score .nota-sel")].map((e) => e.closest("[data-id]")?.getAttribute("data-id")).filter(Boolean).join(","))
    // 1. Пауза-четверть: клік у середину знака (зигзаг — посередині порожньо).
    const box = await t.win.evaluate(() => {
      const r = document.querySelector('.nota-score [data-id="e0_0_0_1"]')?.getBoundingClientRect()
      return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null
    })
    if (box) {
      await t.win.mouse.click(box.x, box.y)
      await t.sleep(500)
    }
    say((await sel()).includes("e0_0_0_1"), `клік у середину паузи-четверті виділяє її (виділено: ${await sel()})`)
    // 2. Ctrl/⌘ + A у полі назви — виділяє текст поля, а не ноти; надрукований текст іде в поле.
    const title = await t.win.$('input[aria-label="Назва"], header input, input')
    await title.click()
    await t.sleep(300)
    await t.win.keyboard.press(`${MOD}+A`)
    await t.sleep(300)
    const st = await t.win.evaluate(() => {
      const a = document.activeElement
      return { tag: a?.tagName, start: a?.selectionStart, end: a?.selectionEnd, len: a?.value?.length, notes: document.querySelectorAll(".nota-score .nota-sel").length }
    })
    say(st.tag === "INPUT" && st.start === 0 && st.end === st.len, `⌘/Ctrl + A у полі назви — виділено текст поля (${JSON.stringify(st)})`)
    await t.win.keyboard.type("Нова назва", { delay: 30 })
    await t.sleep(300)
    const after = await t.win.evaluate(() => ({ title: document.activeElement?.value, heads: document.querySelectorAll(".nota-score .notehead").length }))
    say(after.title === "Нова назва", `надруковане пішло в поле назви (${JSON.stringify(after)})`)
    await t.win.keyboard.press("Escape")
    // 3. Контрабас щипком (32) — без табулатури й грифа (у нього немає ладів).
    const tab = await t.win.evaluate(() => ({ digits: document.querySelectorAll('.nota-score [data-id^="Y"]').length, fret: !!document.querySelector('section[aria-label="Гітара"]') }))
    say(tab.digits === 0, `контрабас щипком — без табулатури (${JSON.stringify(tab)})`)
    // 4. «− голос»: доданий голос прибирається кнопкою (до 26.11 — лише відміною).
    await t.click('.nota-score [data-id="e1_0_0_0"] .notehead')
    await t.click('[aria-label="Додати голос у цей такт"]', { wait: 600 })
    const added = await t.win.evaluate(() => !!document.querySelector('[aria-label^="Прибрати голос 2"]'))
    await t.click('[aria-label^="Прибрати голос 2"]', { wait: 600 })
    const left = await t.win.evaluate(() => ({ minus: !!document.querySelector('[aria-label^="Прибрати голос 2"]'), voice2: !!document.querySelector('[aria-label="Голос 2"]') }))
    say(added && !left.minus && !left.voice2, `«− голос» з'являється в другому голосі й прибирає його (${JSON.stringify({ added, ...left })})`)
    // 5. Буквені акорди звучать: кнопка «Акорди» у програвачі (увімкнено), рядок «Акорди» в мікшері; вимикається.
    const chordBtn = () => t.win.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Акорди")?.getAttribute("aria-pressed") ?? null)
    const before = await chordBtn()
    const row = await t.win.evaluate(() => !!document.querySelector('select[aria-label="Інструмент: Акорди"]'))
    await t.win.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Акорди")?.click())
    await t.sleep(400)
    const off = await chordBtn()
    await t.win.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Акорди")?.click())
    await t.sleep(400)
    say(before === "true" && row && off === "false" && (await chordBtn()) === "true", `кнопка «Акорди» і рядок мікшера; вимикається й вмикається (${JSON.stringify({ before, row, off })})`)
    // 6. Довідка «Відеоуроки й посібник» (26.11): мініатюри, назви й описи всіх уроків (мініатюри — у самій програмі),
    // пошук, вкладка «Посібник»; урок відкривається своєю сторінкою на сайті (у браузері, не у вікні програми).
    await t.appMenu("Довідка", "Відеоуроки й посібник…")
    await t.sleep(1200)
    const help = await t.win.evaluate(async () => {
      const box = document.querySelector("[data-lessons-dialog]")
      if (!box) return null
      const imgs = [...box.querySelectorAll("img")].slice(0, 6)
      await Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => i.addEventListener("load", r, { once: true }) || setTimeout(r, 3000)))))
      const first = box.querySelector("a[id^='urok-']")
      return {
        cards: box.querySelectorAll("a[id^='urok-']").length,
        thumbs: imgs.filter((i) => i.naturalWidth === 640).length,
        href: first?.getAttribute("href"),
        target: first?.getAttribute("target"),
        text: first?.innerText.split("\n")[0],
      }
    })
    if (process.env.PROBE_OUT) await t.win.screenshot({ path: `${process.env.PROBE_OUT}/dovidka-uroky.png` })
    say(help && help.cards === 62 && help.thumbs === 6 && /^https:\/\/baptist\.com\.ua\/notes\/guide\/1-/.test(help.href ?? "") && help.target === "_blank", `довідка: 62 уроки з мініатюрами, посилання на сайт (${JSON.stringify(help)})`)
    const search = await t.win.$('[data-lessons-dialog] input[type="search"]')
    await search.click()
    await t.win.keyboard.type("Каподастр", { delay: 20 })
    await t.sleep(400)
    const found = await t.win.evaluate(() => [...document.querySelectorAll("[data-lessons-dialog] a[id^='urok-']")].map((a) => a.innerText.split("\n")[0]))
    await t.win.evaluate(() => [...document.querySelectorAll("[data-lessons-dialog] [role=tab]")].find((b) => b.textContent.includes("Посібник"))?.click())
    await t.sleep(400)
    const manual = await t.win.evaluate(() => ({ sections: document.querySelectorAll("[data-lessons-dialog] h3").length, links: document.querySelectorAll("[data-lessons-dialog] a[href*='/notes/guide/']").length }))
    // Пошук шукає й в описах: «Каподастр» — урок 42 і урок 31 (у його описі є каподастр).
    say(found.some((x) => x.includes("Урок 42. Каподастр")) && found.length <= 3 && manual.sections >= 10 && manual.links > 40, `пошук і вкладка «Посібник» (${JSON.stringify({ found, ...manual })})`)
    await t.win.keyboard.press("Escape")
    await t.sleep(300)
    say(!(await t.win.evaluate(() => !!document.querySelector("[data-lessons-dialog]"))), "Esc закриває довідку")
    console.log(`разом: ${ok} так, ${bad} ні`)
  },
})
