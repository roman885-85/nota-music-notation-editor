/*
 * Рушій нот Verovio (LGPL-3.0, github.com/rism-digital/verovio) в окремому
 * потоці браузера: малювання не гальмує сторінку. Використання:
 * components/nota/verovio.ts. Файл рушія — поруч, verovio-toolkit-wasm-6.3.0.js
 * (копія з npm verovio@6.3.0, dist/verovio-toolkit-wasm.js). Нова версія
 * рушія — нова назва файлу (кеш браузерів і service worker).
 *
 * Повідомлення: { id, cmd: "render", data, options } → { id, pages: [svg…] }
 *               { id, cmd: "mei", data, options }    → { id, mei }
 *               { id, cmd: "version" }                → { id, version }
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

self.onmessage = async (event) => {
  const { id, cmd, data, options } = event.data || {}
  try {
    await ready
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
  }
}
