/**
 * Ноти у вікні іншого застосунку (WebView застосунку церкви на Android): браузерні «не гасити екран» і «зберегти файл» там
 * не діють, тож сторінка просить про це сам застосунок — повідомленням у канал NotaApp, який він дає сторінці:
 *   {"screen": true}                                     — музика грає, екран не гасити; false — далі як завжди;
 *   {"save": {"name": "…", "type": "…", "data": "…"}}    — віддати людині файл (data — base64).
 * Друкувати таке вікно не вміє зовсім, а звук WAV завеликий для повідомлення — цих кнопок там немає.
 */
type App = { postMessage(message: string): void }

export function appWindow(): App | null {
  return typeof window === "undefined" ? null : ((window as { NotaApp?: App }).NotaApp ?? null)
}

/** Сказати застосункові; false — сторінка у звичайному браузері. */
export function tellApp(message: { screen: boolean } | { save: { name: string; type: string; data: string } }): boolean {
  const app = appWindow()
  app?.postMessage(JSON.stringify(message))
  return !!app
}

/** Віддати файл: у браузері — в «Завантаження», у вікні застосунку — через сам застосунок. */
export function download(data: BlobPart, name: string, type: string) {
  const blob = new Blob([data], { type })
  if (appWindow()) {
    const reader = new FileReader()
    // «data:тип;base64,вміст» — лише вміст.
    reader.onload = () => void tellApp({ save: { name, type, data: String(reader.result).replace(/^[^,]*,/, "") } })
    reader.readAsDataURL(blob)
    return
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
