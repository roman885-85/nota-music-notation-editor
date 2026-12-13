/**
 * Вікно програми Nota: той самий редактор, що й на сайті
 * (components/nota/nota-editor.tsx), але файли — на диску комп'ютера.
 */

import "./styles.css"
import { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { NotaEditor } from "@/components/nota/nota-editor"
import { openFile } from "@/components/nota/file-io"
import { SCAN_RE, openedNotice } from "@/components/nota/recognize"
import { warmUp } from "@/components/nota/verovio"
import { parseNota } from "@/lib/nota/nota-json"
import { setOverlays } from "@/lib/nota/instruments"
import type { NotaDoc } from "@/lib/nota/types"
import type { Boot, FilePayload, Lang, NotaBridge } from "../shared/ipc"
import { LangProvider, tFor } from "./shims/lang-provider"
import { createDesktopHost } from "./host"
import { AddonsDialog } from "./addons-dialog"

declare global {
  interface Window {
    nota: NotaBridge
  }
}

type Start = { initial: NotaDoc | null; notice?: { text: string; bad?: boolean; long?: boolean; keep?: boolean }; pending?: FilePayload }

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

async function prepare(boot: Boot, bridge: NotaBridge): Promise<Start> {
  const t = tFor(boot.lang)
  if (boot.recovered) {
    try {
      const initial = parseNota(boot.recovered.text)
      bridge.adopt(boot.recovered.path)
      return { initial, notice: { text: t("Відновлено незбережені ноти після збою — збережіть їх.") } }
    } catch {
      return { initial: null }
    }
  }
  // PDF і фото розпізнаються хвилинами: спершу показати редактор, а файл відкрити вже в ньому. Раніше вікно
  // стояло порожнє, доки не закінчиться розпізнавання.
  if (boot.file && SCAN_RE.test(boot.file.name)) return { initial: null, pending: boot.file }
  if (boot.file) {
    try {
      const initial = await openFile(new File([boot.file.data as BlobPart], boot.file.name))
      bridge.adopt(boot.file.path)
      return { initial, notice: openedNotice(boot.file.name, t) }
    } catch (err) {
      return { initial: null, notice: { text: t("Не вдалося відкрити файл: {a}", { a: (err as Error).message }), bad: true, keep: true } }
    }
  }
  return { initial: null }
}

/**
 * Живі інструменти — лише зі встановлених доповнень (програма віддає їх список): інших файлів
 * звуку в програмі немає, і такий інструмент грає простим звуком основного банку.
 */
async function loadOverlays() {
  try {
    const res = await fetch("/soundfonts/overlays.json", { cache: "no-store" })
    setOverlays(res.ok ? ((await res.json()) as { program: number; url: string }[]) : [])
  } catch {
    setOverlays([])
  }
}

function App({ boot, start, bridge }: { boot: Boot; start: Start; bridge: NotaBridge }) {
  const [lang, setLang] = useState<Lang>(boot.lang)
  const [host] = useState(() => createDesktopHost(bridge, start.pending))
  const [addons, setAddons] = useState(boot.showAddons)
  useEffect(() => bridge.onLanguage(setLang), [bridge])
  useEffect(() => bridge.addons.onShow(() => setAddons(true)), [bridge])
  useEffect(() => bridge.addons.onChanged(() => void loadOverlays()), [bridge])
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
  const [boot] = await Promise.all([bridge.boot(), loadOverlays()])
  document.documentElement.lang = boot.lang
  document.documentElement.dataset.platform = boot.platform
  const start = await prepare(boot, bridge)
  createRoot(document.getElementById("root")!).render(<App boot={boot} start={start} bridge={bridge} />)
}

void main()
