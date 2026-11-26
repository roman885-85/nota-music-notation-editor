// Alt+↑↓ з виділеною нотою — сусідній нотоносець (до 25.11 не працювало: забирала гітарна гілка клавіш).
import { recordLesson } from "./lib.mjs"
import { CHORALE } from "./lessons.mjs"
await recordLesson({
  id: "probe-alt",
  doc: CHORALE,
  outDir: process.env.PROBE_OUT ?? "/tmp",
  cacheDir: "/tmp",
  run: async (t) => {
    const sel = () => t.win.evaluate(() => [...document.querySelectorAll(".nota-score .nota-sel")].map((e) => e.closest("[data-id]")?.getAttribute("data-id")).join(","))
    await t.click('.nota-score [data-id="e1_0_0_0"] .notehead')
    const a = await sel()
    await t.win.keyboard.press("Alt+ArrowDown")
    await t.sleep(500)
    const b = await sel()
    await t.win.keyboard.press("Alt+ArrowUp")
    await t.sleep(500)
    const c = await sel()
    console.log(`до: ${a} → Alt+↓: ${b} → Alt+↑: ${c}`)
    console.log(/^e1_1_/.test(b) && /^e1_0_/.test(c) ? "✓ Alt+↑↓ переходить між нотоносцями" : "✗ не переходить")
  },
})
