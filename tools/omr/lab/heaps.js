/**
 * Лише для замірів: той самий воркер, але кожної пів секунди каже, скільки пам'яті взяли його модулі WebAssembly
 * (вона ніколи не зменшується — це і є головна витрата). lab/browser.mjs --heaps
 */
const mem = []
const keep = (r) => {
  const i = r.instance ?? r
  for (const v of Object.values(i.exports)) if (v instanceof WebAssembly.Memory && !mem.includes(v)) mem.push(v)
  return r
}
const { instantiate, Memory } = WebAssembly
WebAssembly.instantiate = async (...a) => keep(await instantiate(...a))
WebAssembly.Memory = function (d) {
  const m = new Memory(d)
  mem.push(m)
  return m
}
WebAssembly.Memory.prototype = Memory.prototype
const id = Math.random().toString(36).slice(2, 5)
const channel = new BroadcastChannel("heaps")
setInterval(() => channel.postMessage({ id, at: Date.now(), mb: mem.map((m) => Math.round(m.buffer.byteLength / 2 ** 20)) }), 250)
const early = []
const hold = (e) => {
  early.push(e.data)
  e.stopImmediatePropagation()
}
self.addEventListener("message", hold)
await import("/omr/worker.js")
self.removeEventListener("message", hold)
for (const data of early) self.dispatchEvent(new MessageEvent("message", { data }))
