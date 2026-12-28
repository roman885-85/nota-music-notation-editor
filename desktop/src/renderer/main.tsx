/**
 * Вікно програми Nota: той самий редактор, що й на сайті
 * (components/nota/nota-editor.tsx), але файли — на диску комп'ютера.
 */

import "./styles.css"
import { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { NotaEditor } from "@/components/nota/nota-editor"
import { warmUp } from "@/components/nota/verovio"
import { parseNota } from "@/lib/nota/nota-json"
import type { NotaDoc } from "@/lib/nota/types"
import type { Boot, Lang, NotaBridge } from "../shared/ipc"
import { LangProvider, tFor } from "./shims/lang-provider"
import { createDesktopHost } from "./host"
import { AddonsDialog } from "./addons-dialog"
import { startSounds } from "./sounds"

declare global {
  interface Window {
    nota: NotaBridge
  }
}

type Start = { initial: NotaDoc | null; notice?: { text: string } }

/** Темна тема — як у системі (папір нот лишається білим). */
function followSystemTheme() {
  const mq = window.matchMedia("(prefers-color-scheme: dark)")
  const apply = () => document.documentElement.classList.toggle("dark", mq.matches)
  apply()
  mq.addEventListener("change", apply)
}

/** Курсор у текстовому полі — меню «Правка» працює з текстом, а не з нотами. */
function trackTextFocus(bridge: NotaBridge) {
  const isText = (el: EventTarget | null) =>
    el instanceof HTMLElement &&
    (el.isContentEditable || el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !["checkbox", "radio", "range", "button", "color", "file"].includes(el.type)))
  document.addEventListener("focusin", (e) => bridge.textFocus(isText(e.target)))
  document.addEventListener("focusout", (e) => {
    if (!isText(e.relatedTarget)) bridge.textFocus(false)
  })
}

/** Ноти, з яких починає вікно: порожні чи врятовані після збою. */
function prepare(boot: Boot, bridge: NotaBridge): Start {
  if (!boot.recovered) return { initial: null }
  try {
    const initial = parseNota(boot.recovered.text)
    bridge.adopt(boot.recovered.path)
    return { initial, notice: { text: tFor(boot.lang)("Відновлено незбережені ноти після збою — збережіть їх.") } }
  } catch {
    return { initial: null }
  }
}

/** Відкрити «Доповнення» зі сторінки (програвач: бракує інструментів) — вікно живе в App. */
let showAddons = () => {}

function App({ boot, start, bridge }: { boot: Boot; start: Start; bridge: NotaBridge }) {
  const [lang, setLang] = useState<Lang>(boot.lang)
  // Файл, з яким відкрито вікно, читає вже редактор: видно хід — чи то «Готуємо ноти…», чи розпізнавання PDF. Раніше
  // вікно стояло порожнє, доки файл не прочитано.
  const [host] = useState(() => createDesktopHost(bridge, (!boot.recovered && boot.file) || undefined))
  const [addons, setAddons] = useState(boot.showAddons)
  useEffect(() => bridge.onLanguage(setLang), [bridge])
  useEffect(() => bridge.addons.onShow(() => setAddons(true)), [bridge])
  useEffect(() => {
    showAddons = () => setAddons(true)
  }, [])
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  return (
    <LangProvider lang={lang}>
      <main className="min-h-screen px-3 pb-6 pt-3 lg:px-4">
        <NotaEditor
          initial={start.initial}
          noDraft
          host={host}
          startDialog={boot.newScore ? "new" : undefined}
          startDirty={!!boot.recovered}
          notice={start.notice}
        />
        {addons && <AddonsDialog bridge={bridge} onClose={() => setAddons(false)} />}
      </main>
    </LangProvider>
  )
}

async function main() {
  const bridge = window.nota
  followSystemTheme()
  trackTextFocus(bridge)
  warmUp()
  const [boot] = await Promise.all([bridge.boot(), startSounds(bridge, () => showAddons())])
  document.documentElement.lang = boot.lang
  document.documentElement.dataset.platform = boot.platform
  const start = prepare(boot, bridge)
  createRoot(document.getElementById("root")!).render(<App boot={boot} start={start} bridge={bridge} />)
}

void main()
