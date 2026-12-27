// Знімки для опису репозиторію (docs/screenshots/*.png): головне вікно з хоралом на чотири голоси; гітара — ноти з
// табулатурою й грифом; довідка з відеоуроками. Ноти — ті самі, що в уроках (написані для них, без чужих пісень).
// Запуск у теці desktop після npm run build:  node scripts/screenshots.mjs
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { recordLesson } from "./tutorial/lib.mjs"
import { CHORALE } from "./tutorial/lessons.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, "..", "..", "docs", "screenshots")
mkdirSync(out, { recursive: true })
const work = mkdtempSync(join(tmpdir(), "nota-shots-"))
const n = (d, p, more = {}) => ({ d, n: p.split(" "), ...more })

// Пісня з гітарою: мелодія зі словами й перебір акордів G — C, D — G.
const words = ["Хва-", "ла", "То-", "бі,", "Гос-", "по-", "ди,", "А-", "мінь."]
const tune = ["G4", "G4", "A4", "B4", "C5", "B4", "A4", "A4", "G4"].map((p, k) => n(k === 8 ? "1" : "4", p, { l: [words[k]] }))
const arp = (chord, notes, at = {}) => notes.split(" ").map((p, k) => n("8", p, k === 0 && chord ? { h: chord, ...at } : {}))
const SONG = {
  nota: 1,
  meta: { title: "Пісня з гітарою" },
  parts: [
    { id: "P1", name: "Спів", program: 52, staves: [{ clef: "G" }] },
    { id: "P2", name: "Гітара", abbr: "Гіт.", program: 24, staves: [{ clef: "G8", tab: {} }] },
  ],
  measures: [
    { time: "4/4", key: 1, tempo: { bpm: 84, beat: "4" }, s: [{ v: [tune.slice(0, 4)] }, { v: [arp("G", "G2 D3 G3 B3 D4 B3 G3 D3")] }] },
    { s: [{ v: [tune.slice(4, 8)] }, { v: [[...arp("C", "C3 G3 C4 E4"), ...arp("D", "D3 A3 D4 F#4")]] }] },
    { s: [{ v: [tune.slice(8)] }, { v: [[n("1", "G2 B2 D3 G3 B3 G4", { h: "G" })]] }] },
  ],
}

const ready = async (t) => {
  for (let k = 0; k < 120; k++) {
    if (await t.win.evaluate(() => !!document.querySelector(".nota-score g.system") && !document.querySelector(".nota-score .animate-spin"))) break
    await t.sleep(500)
  }
  await t.sleep(1500)
}
// Без навчального курсора й кіл від натисків.
const clean = (t) => t.win.evaluate(() => document.querySelectorAll("#tut-cursor, .tut-ring, #tut-caption").forEach((e) => (e.style.display = "none")))
const shot = async (t, name) => {
  await clean(t)
  await t.sleep(300)
  await t.win.screenshot({ path: join(out, `${name}.png`) })
  console.log(`✓ ${name}.png`)
}

await recordLesson({
  id: "shot-editor",
  doc: CHORALE,
  outDir: work,
  cacheDir: work,
  scale: 2, // чіткі й на звичайному екрані (28.12: на новому комп'ютері виходили вдвічі дрібніші)
  run: async (t) => {
    await ready(t)
    await shot(t, "editor")
    await t.appMenu("Довідка", "Відеоуроки й посібник…")
    for (let k = 0; k < 40; k++) {
      if (await t.win.evaluate(() => [...document.querySelectorAll("[data-lessons-dialog] img")].filter((i) => i.complete && i.naturalWidth > 0).length >= 6)) break
      await t.sleep(250)
    }
    await t.sleep(800)
    await shot(t, "lessons")
  },
})
await recordLesson({
  id: "shot-guitar",
  doc: SONG,
  outDir: work,
  cacheDir: work,
  scale: 2, // чіткі й на звичайному екрані (28.12: на новому комп'ютері виходили вдвічі дрібніші)
  run: async (t) => {
    await ready(t)
    await t.click('[data-id="e0_1_0_0"]')
    await t.sleep(1200)
    await shot(t, "guitar")
  },
})
rmSync(work, { recursive: true, force: true })
