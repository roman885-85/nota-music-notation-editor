/**
 * Лише для перевірки: той самий воркер на зіпсованій відеокарті. lab/browser.mjs --bad-gpu wrong — рахує не те
 * (відповіді — нулі); lost — карта зникає посеред роботи; silent — рушій моделей на ній замовкає назавжди. Читати в усіх
 * трьох випадках має процесор.
 */
const how = new URL(self.location.href).searchParams.get("how")
if (how === "wrong") GPUCommandEncoder.prototype.copyBufferToBuffer = () => {}
if (how === "lost" || how === "silent") {
  const { submit } = GPUQueue.prototype
  const { requestDevice } = GPUAdapter.prototype
  let n = 0
  let device
  GPUAdapter.prototype.requestDevice = async function (...a) {
    device = await requestDevice.apply(this, a)
    return device
  }
  GPUQueue.prototype.submit = function (...a) {
    if (++n === 60 && how === "lost") device.destroy()
    if (n > 60 && how === "silent") throw new Error("не відповідає (перевірка)")
    return submit.apply(this, a)
  }
}
const early = []
const hold = (e) => {
  early.push(e.data)
  e.stopImmediatePropagation()
}
self.addEventListener("message", hold)
await import("/omr/worker.js")
self.removeEventListener("message", hold)
for (const data of early) self.dispatchEvent(new MessageEvent("message", { data }))
