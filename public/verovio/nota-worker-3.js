/*
 * Рушій нот Verovio (LGPL-3.0, github.com/rism-digital/verovio) в окремому
 * потоці браузера: малювання не гальмує сторінку. Використання:
 * components/nota/verovio.ts. Файл рушія — поруч, verovio-toolkit-wasm-6.3.0.js
 * (копія з npm verovio@6.3.0, dist/verovio-toolkit-wasm.js). Нова версія
 * рушія чи цього файлу — нова назва (кеш браузерів і service worker).
 *
 * Повідомлення: { id, cmd: "render", data, options } → { id, pages: [svg…] }
 *               { id, cmd: "draw", data, options, first } → { id, laid: рядків, ms }, далі на кожен рядок —
 *                 { id, row: номер, svg } (спершу номер first і далі, тоді ті, що перед ним), наприкінці { id, done: true, ms }
 *               { id, cmd: "cancel" }                 → нічого: рядків того завдання більше не буде
 *               { id, cmd: "mei", data, options }     → { id, mei }
 *               { id, cmd: "version" }                → { id, version }
 *
 * "draw" — ноти на екран: велика партитура малюється секундами, тож сторінка бачить хід (скільки рядків буде й котрий
 * готовий) і ставить рядки в міру готовності. Рисунок — без зайвого (див. lean).
 *
 * "mei" — перетворення чужого формату на MEI (далі його читає
 * lib/nota/mei-import.ts): options.inputFrom — "pae", "abc", "volpiano",
 * "cmme.xml", "xml" (MusicXML), "humdrum", "esac" (див. verovioInputFormat).
 * Humdrum і EsAC основна збірка рушія не читає — для них вантажиться
 * збірка з Humdrum (12 МБ, лише коли справді треба): копії з npm verovio@6.3.0
 * dist/verovio-module-hum.mjs і dist/verovio.mjs під назвами нижче.
 */
/* global importScripts, verovio */
importScripts("/verovio/verovio-toolkit-wasm-6.3.0.js")

const HUM_MODULE = "/verovio/verovio-module-hum-6.3.0.mjs"
const HUM_WRAPPER = "/verovio/verovio-esm-6.3.0.mjs"
const NEEDS_HUM = new Set(["humdrum", "esac", "musedata", "md", "musicxml-hum", "mei-hum"])

let toolkit = null
const ready = new Promise((resolve) => {
  verovio.module.onRuntimeInitialized = () => {
    toolkit = new verovio.toolkit()
    resolve()
  }
})

let humReady = null
function humToolkit() {
  humReady ??= (async () => {
    const [{ default: createModule }, { VerovioToolkit }] = await Promise.all([import(HUM_MODULE), import(HUM_WRAPPER)])
    return new VerovioToolkit(await createModule())
  })().catch((err) => {
    humReady = null
    throw new Error(`Humdrum і EsAC цей рушій не читає (${String((err && err.message) || err)})`)
  })
  return humReady
}

/** Humdrum без явного формату: **kern чи !!! на початку. */
function looksHumdrum(data) {
  return typeof data === "string" && /^\s*(\*\*|!!)/.test(data)
}

/**
 * Рисунок рядка без зайвого — сторінці розбирати вдвічі менше:
 *  - ознаки data-class (ті самі слова є в class) і випадкові номери, які Verovio дає своїм елементам (наші — «e0_1_0_0»,
 *    «m5», «Y…», «Z…», lib/nota/mei.ts), сторінці не потрібні; у ліги, що тягнеться з попереднього рядка, номер — у class
 *    («id-…»). Випадковий номер буває й «m262020» — тактів стільки не буває;
 *  - <style> — той самий у кожному рядку, а правила його — на всю сторінку: на партитурі з 70 рядків браузер звіряв із
 *    ними кожен елемент 70 разів. Тепер вони раз на всі рядки в components/nota/nota.css (.nota-page);
 *  - у назв знаків у <defs> хвіст теж випадковий — стає «@», а своє ім'я кожен рядок дістає вже на сторінці
 *    (components/nota/score-rows.ts): ті самі ноти дають той самий рисунок, тож рядок, якого правка не зачепила,
 *    лишається на екрані як був.
 */
function lean(svg) {
  const own = /<svg\b[^>]*? id="([^"]+)"/.exec(svg)?.[1]
  // Лише в назвах: «#E0A4-хвіст"» і «id="хвіст"».
  if (own) svg = svg.replace(new RegExp(`([-"])${own}"`, "g"), '$1@"')
  return svg
    .replace(/<style\b[\s\S]*?<\/style>/, "")
    .replace(/ data-class="[^"]*"/g, "")
    .replace(/ data-id="(?!e\d+_|m\d{1,4}"|Y|Z)[^"]*"/g, "")
    .replace(/(<g class="[^"]*?) id-(?!e\d+_|m\d{1,4}[" ]|Y|Z)[\w-]+/g, "$1")
    .replace(/(<g class="\w+MilestoneEnd) \w+"/g, '$1"')
}

/** Дати дорогу повідомленням, що прийшли тим часом (скасування). */
const breath = (() => {
  const channel = new MessageChannel()
  let go = null
  channel.port1.onmessage = () => go && go()
  return () =>
    new Promise((resolve) => {
      go = resolve
      channel.port2.postMessage(0)
    })
})()

/** Скасовані завдання. */
const dropped = new Set()

async function draw({ id, data, options, first = 0 }) {
  let t = performance.now()
  toolkit.setOptions(options || {})
  if (!toolkit.loadData(data)) throw new Error("Verovio не прочитав ноти")
  const rows = toolkit.getPageCount()
  self.postMessage({ id, laid: rows, ms: performance.now() - t })
  let ms = 0
  for (let k = 0; k < rows; k++) {
    await breath()
    if (dropped.has(id)) return
    t = performance.now()
    const row = (Math.min(first, rows - 1) + k) % rows
    const svg = lean(toolkit.renderToSVG(row + 1))
    ms += performance.now() - t
    self.postMessage({ id, row, svg })
  }
  self.postMessage({ id, done: true, ms })
}

async function run(job) {
  const { id, cmd, data, options } = job
  try {
    await ready
    if (dropped.has(id)) return
    if (cmd === "draw") return await draw(job)
    if (cmd === "render") {
      toolkit.setOptions(options || {})
      if (!toolkit.loadData(data)) throw new Error("Verovio не прочитав ноти")
      const pages = []
      const count = toolkit.getPageCount()
      for (let p = 1; p <= count; p++) pages.push(toolkit.renderToSVG(p))
      self.postMessage({ id, pages })
      return
    }
    if (cmd === "mei") {
      const opts = options || {}
      const from = opts.inputFrom || "auto"
      const tk = NEEDS_HUM.has(from) || (from === "auto" && looksHumdrum(data)) ? await humToolkit() : toolkit
      try {
        tk.setOptions(opts)
        if (!tk.loadData(data)) {
          const log = String((tk.getLog && tk.getLog()) || "").trim()
          throw new Error(`Verovio не прочитав ноти${log ? `: ${log.slice(0, 300)}` : ""}`)
        }
        self.postMessage({ id, mei: tk.getMEI() })
      } finally {
        // Рушій пам'ятає налаштування — наступне малювання чекає MEI.
        tk.setOptions({ inputFrom: "mei" })
      }
      return
    }
    if (cmd === "version") {
      self.postMessage({ id, version: toolkit.getVersion() })
      return
    }
    throw new Error(`невідома команда ${cmd}`)
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) })
  } finally {
    dropped.delete(id)
  }
}

/** Завдання — по черзі: рушій тримає лише одні ноти, а «draw» між рядками дає дорогу повідомленням. */
let tail = Promise.resolve()
self.onmessage = (event) => {
  const job = event.data || {}
  if (job.cmd === "cancel") dropped.add(job.id)
  else tail = tail.then(() => run(job))
}
