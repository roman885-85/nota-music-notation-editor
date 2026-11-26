// «Рядки як у нотах», рядок ширший за вікно (власник 26.11: «да, делай» — спершу зменшувати ноти, щоб записаний рядок
// уліз цілком, не дрібніше 0,7; не влазить і так — переносити). Три випадки: 6+6 і 7+5 мають улізти, зменшивши ноти;
// 10+2 не влізе й на 0,7 — ноти не зменшуються даремно, рядок переноситься сам.
// Запуск: node scripts/tutorial/probe-lines-fit.mjs (після npm run build)
import { recordLesson } from "./lib.mjs"

const q = (n) => ({ d: "4", n: [n] })
const docWith = (after) => ({
  nota: 1,
  meta: { title: "Переноси" },
  parts: [{ id: "P1", name: "Мелодія", program: 0, staves: [{ clef: "G" }] }],
  // 12 тактів, записаний перенос після такту № after
  measures: Array.from({ length: 12 }, (_, k) => ({ ...(k === 0 ? { key: 0, time: "4/4" } : {}), ...(k === after - 1 ? { brk: "line" } : {}), s: [{ v: [[q("C5"), q("D5"), q("E5"), q("F5")]] }] })),
})
let ok = 0
let bad = 0
const say = (cond, text) => {
  console.log(`${cond ? "✓" : "✗"} ${text}`)
  cond ? ok++ : bad++
}
const LINES = (x) => (x.getAttribute("aria-label") || x.title || "").startsWith("Рядки як у нотах")

for (const [after, fits] of [[6, true], [7, true], [10, false]]) {
  await recordLesson({
    id: `probe-lines-fit-${after}`,
    doc: docWith(after),
    outDir: process.env.PROBE_OUT ?? "/tmp",
    cacheDir: "/tmp",
    run: async (t) => {
      const rows = () => t.win.evaluate(() => [...document.querySelectorAll(".nota-score g.system")].map((s) => s.querySelectorAll("g.measure").length))
      // розмір нот — висота голівки ноти на екрані
      const size = () => t.win.evaluate(() => { const h = document.querySelector(".nota-score .notehead"); return h ? Math.round(h.getBoundingClientRect().height * 100) / 100 : 0 })
      const toggle = () => t.win.evaluate(`[...document.querySelectorAll("button")].find(${LINES.toString()})?.click()`)
      await t.sleep(800)
      const before = await rows()
      const sizeOff = await size()
      await toggle()
      await t.sleep(2500)
      const on = await rows()
      const sizeOn = await size()
      const want = JSON.stringify([after, 12 - after])
      const tag = `${after}+${12 - after}`
      if (fits) {
        say(JSON.stringify(on) === want, `${tag}: вимкнено ${JSON.stringify(before)} → увімкнено ${JSON.stringify(on)} (як записано: ${want}, без «хвостів»)`)
        say(sizeOn < sizeOff && sizeOn >= sizeOff * 0.69, `${tag}: ноти зменшено, щоб рядок уліз: ×${(sizeOn / sizeOff).toFixed(2)} (не дрібніше 0,7)`)
      } else {
        say(on.length > 2 && sizeOn === sizeOff, `${tag}: не влазить і на 0,7 — ноти не зменшено (×${(sizeOn / sizeOff).toFixed(2)}), рядок переноситься сам: ${JSON.stringify(on)}`)
      }
      if (process.env.PROBE_OUT) await t.win.screenshot({ path: `${process.env.PROBE_OUT}/ryadky-${after}.png` })
      // вибір запам'ятовується — вимкнути, щоб наступний сценарій почався з «вимкнено»
      await toggle()
      await t.sleep(600)
    },
  })
}
console.log(`разом: ${ok} так, ${bad} ні`)
