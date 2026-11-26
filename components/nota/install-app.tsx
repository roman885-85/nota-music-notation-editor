"use client"

import { useEffect, useState } from "react"
import { AppWindow } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

/**
 * «Встановити Nota як програму» — редактор з сайту окремим вікном з іконкою Nota (додатково до
 * програми для комп'ютера). Chrome й Edge ставлять одним натиском; у Safari на Mac — підказка
 * «Файл → Додати в Dock». Уже встановлене (вікно без рядка адреси) — нічого не показує.
 */
export function InstallNotaApp() {
  const t = useT()
  const [prompt, setPrompt] = useState<InstallEvent | null>(null)
  const [safariMac, setSafariMac] = useState(false)
  const [installed, setInstalled] = useState(false)

  useEffect(() => {
    if (window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: window-controls-overlay)").matches) {
      setInstalled(true)
      return
    }
    const ua = navigator.userAgent
    setSafariMac(/Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|Edg\//.test(ua))
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setPrompt(e as InstallEvent)
    }
    const onInstalled = () => setInstalled(true)
    window.addEventListener("beforeinstallprompt", onPrompt)
    window.addEventListener("appinstalled", onInstalled)
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt)
      window.removeEventListener("appinstalled", onInstalled)
    }
  }, [])

  if (installed) return null
  if (prompt)
    return (
      <button
        type="button"
        onClick={() => {
          void prompt.prompt()
          void prompt.userChoice.then(() => setPrompt(null))
        }}
        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-sm font-medium text-foreground hover:border-primary/40"
      >
        <AppWindow className="h-4 w-4 text-primary" aria-hidden="true" />
        {t("Встановити як програму")}
      </button>
    )
  if (safariMac)
    return (
      <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
        <AppWindow className="h-4 w-4 text-primary" aria-hidden="true" />
        {t("Як окрема програма: у Safari меню «Файл» → «Додати в Dock».")}
      </span>
    )
  return null
}
