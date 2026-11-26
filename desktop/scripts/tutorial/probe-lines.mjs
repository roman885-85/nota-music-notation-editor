// «Рядки як у нотах» (власник 26.11, варіант 2): кнопка на панелі набору, рядки як записано, підказка при новому
// переносі. Запуск: node scripts/tutorial/probe-lines.mjs (після npm run build)
import { recordLesson } from "./lib.mjs"

const q = (n) => ({ d: "4", n: [n] })
const DOC = {
  nota: 1,
  meta: { title: "Переноси" },
  parts: [{ id: "P1", name: "Мелодія", program: 0, staves: [{ clef: "G" }] }],
  // 12 тактів, записані переноси після 2-го, 5-го й 8-го (як рядки в книзі)
  measures: Array.from({ length: 12 }, (_, k) => ({ ...(k === 0 ? { key: 0, time: "4/4" } : {}), ...([1, 4, 7].includes(k) ? { brk: "line" } : {}), s: [{ v: [[q("C5"), q("D5"), q("E5"), q("F5")]] }] })),
}
let ok = 0
let bad = 0
const say = (cond, text) => {
  console.log(`${cond ? "✓" : "✗"} ${text}`)
  cond ? ok++ : bad++
}
await recordLesson({
  id: "probe-lines",
  doc: DOC,
  outDir: process.env.PROBE_OUT ?? "/tmp",
  cacheDir: "/tmp",
  run: async (t) => {
    // рядки нот: скільки тактів у кожному (класи Verovio .system / .measure)
    const rows = () => t.win.evaluate(() => [...document.querySelectorAll(".nota-score g.system")].map((s) => s.querySelectorAll("g.measure").length))
    const btn = () => t.win.evaluate(() => {
      const b = [...document.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") || x.title || "").startsWith("Рядки як у нотах"))
      return b ? { pressed: b.getAttribute("aria-pressed"), cls: b.className.includes("bg-primary") || b.className.includes("border-primary") } : null
    })
    await t.sleep(800)
    const before = await rows()
    const b0 = await btn()
    say(!!b0, `кнопка «Рядки як у нотах» є (переноси записано): ${JSON.stringify(b0)}`)
    await t.win.evaluate(() => [...document.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") || x.title || "").startsWith("Рядки як у нотах"))?.click())
    await t.sleep(1500)
    const on = await rows()
    say(JSON.stringify(on) === "[2,3,3,4]" && JSON.stringify(before) !== "[2,3,3,4]", `рядки: вимкнено ${JSON.stringify(before)} → увімкнено ${JSON.stringify(on)} (як записано: [2,3,3,4])`)
    if (process.env.PROBE_OUT) await t.win.screenshot({ path: `${process.env.PROBE_OUT}/ryadky-yak-u-notakh.png` })
    await t.win.evaluate(() => [...document.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") || x.title || "").startsWith("Рядки як у нотах"))?.click())
    await t.sleep(1500)
    const off = await rows()
    say(JSON.stringify(off) === JSON.stringify(before), `вимкнули — знову під ширину вікна ${JSON.stringify(off)}`)
    // Новий перенос при вимкнених «Рядках»: підказка, де кнопка (сама кнопка не вмикається).
    await t.click('.nota-score [data-id="e10_0_0_0"] .notehead')
    await t.sleep(400)
    await t.win.evaluate(() => [...document.querySelectorAll("button")].find((x) => (x.title || x.getAttribute("aria-label") || "") === "Новий рядок після такту")?.click())
    await t.sleep(900)
    const toast = await t.win.evaluate(() => [...document.querySelectorAll("[role=status], [aria-live]")].map((e) => e.textContent.trim()).filter(Boolean).join(" | "))
    const after = await btn()
    say(/Рядки як у нотах/.test(toast) && after?.pressed !== "true", `новий перенос при вимкнених рядках — підказка: «${toast.slice(0, 120)}»`)
    console.log(`разом: ${ok} так, ${bad} ні`)
  },
})
