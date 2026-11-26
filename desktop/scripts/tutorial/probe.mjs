// Перевірка кроку уроку без запису: node scripts/tutorial/probe.mjs <id уроку> <крок, з якого показати меню>
//   TUT_FAST=1 — урок іде до кроку N (рахунок з 1), далі друкуються пункти відкритого меню нот і підказки (toast).
import { recordLesson } from "./lib.mjs"
import { LESSONS } from "./lessons.mjs"
import "./lessons-guitar.mjs"

const [id, upto] = process.argv.slice(2)
const lesson = LESSONS.find((l) => l.id === id)
let k = 0
const stop = Number(upto)
await recordLesson({
  id: `probe-${id}`,
  doc: lesson.doc,
  setup: lesson.setup,
  outDir: process.env.PROBE_OUT ?? "/tmp",
  cacheDir: "/tmp",
  run: async (t) => {
    const step = t.step
    const info = () =>
      t.win.evaluate(() => ({
        menu: [...document.querySelectorAll("[data-score-menu] button")].map((b) => `${(b.textContent ?? "").trim()}${b.title ? ` [${b.title}]` : ""}`),
        toast: [...document.querySelectorAll('[role="status"]')].map((x) => (x.textContent ?? "").trim()).filter(Boolean),
        sel: document.querySelector(".nota-sel")?.closest("[data-id]")?.getAttribute("data-id"),
        sections: [...document.querySelectorAll("aside [role=group]")].map((g) => g.getAttribute("aria-label")),
        inputs: [...document.querySelectorAll("aside input, aside select, aside textarea")].map((i) => `${i.tagName}:${i.getAttribute("aria-label") ?? ""}|${i.getAttribute("placeholder") ?? ""}|${(i.closest("label")?.textContent ?? "").trim().slice(0, 30)}`).join(" ; "),
        chips: [...document.querySelectorAll("aside [role=group] button")].slice(0, 60).map((b) => (b.textContent ?? "").trim()).filter(Boolean).join("|"),
      }))
    t.step = async (say, act, opts) => {
      k++
      const wrapped = act && (async () => {
        try {
          await act()
        } catch (e) {
          console.log(`крок ${k} впав: ${e.message.split("\n")[0]}`, JSON.stringify(await info()))
          throw e
        }
      })
      await step(say, wrapped, opts)
      if (k === stop - 1 || k === stop) {
        const x = await t.win.evaluate(() => ({
          menu: [...document.querySelectorAll("[data-score-menu] button")].map((b) => `${(b.textContent ?? "").trim()}${b.title ? ` [${b.title}]` : ""}`),
          toast: [...document.querySelectorAll('[role="status"]')].map((x) => (x.textContent ?? "").trim()).filter(Boolean),
          sel: document.querySelector(".nota-sel")?.closest("[data-id]")?.getAttribute("data-id"),
        }))
        console.log(`крок ${k}:`, JSON.stringify(x))
      }
    }
    try {
      await lesson.run(t)
    } catch (e) {
      console.log("впало:", e.message.split("\n")[0])
    }
  },
})
