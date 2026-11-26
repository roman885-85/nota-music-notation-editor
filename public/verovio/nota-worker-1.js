/*
 * Рушій нот Verovio (LGPL-3.0, github.com/rism-digital/verovio) в окремому
 * потоці браузера: малювання не гальмує сторінку. Використання:
 * components/nota/verovio.ts. Файл рушія — поруч, verovio-toolkit-wasm-6.3.0.js
 * (копія з npm verovio@6.3.0, dist/verovio-toolkit-wasm.js). Нова версія
 * рушія — нова назва файлу (кеш браузерів і service worker).
 *
 * Повідомлення: { id, cmd: "render", data, options } → { id, pages: [svg…] }
 *               { id, cmd: "midi", data, options }   → { id, midi: base64 }
 */
/* global importScripts, verovio */
importScripts("/verovio/verovio-toolkit-wasm-6.3.0.js")

let toolkit = null
const ready = new Promise((resolve) => {
  verovio.module.onRuntimeInitialized = () => {
    toolkit = new verovio.toolkit()
    resolve()
  }
})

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
    if (cmd === "version") {
      self.postMessage({ id, version: toolkit.getVersion() })
      return
    }
    throw new Error(`невідома команда ${cmd}`)
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) })
  }
}
