/**
 * «Інтерактивні ноти» сайту (components/nota/nota-score.tsx) на порожній сторінці: у програмі їх немає, тож без цієї
 * сторінки їх не перевіряло б ніщо — ні типи, ні вигляд. До програми не входить; відкриває її scripts/viewer-check.mjs.
 *   ?width=1528 — ширина місця для нот; ?lang=ru; ?dark=1; ?melody=0 — «Мінус» пісні. Ноти — /doc.nota.
 */
import "../../src/renderer/styles.css"
import { useState } from "react"
import { createRoot } from "react-dom/client"
import { NotaScore } from "@/components/nota/nota-score"
import { LangProvider } from "../../src/renderer/shims/lang-provider"
import type { Locale } from "@/lib/i18n"
import { parseNota } from "@/lib/nota/nota-json"
import type { NotaDoc } from "@/lib/nota/types"

const query = new URLSearchParams(location.search)
const lang = (query.get("lang") ?? "uk") as Locale
document.documentElement.classList.toggle("dark", query.has("dark"))

function Page({ doc }: { doc: NotaDoc }) {
  const [melody, setMelody] = useState(query.get("melody") !== "0")
  return (
    <LangProvider lang={lang}>
      <header className="site-top">Сайт</header>
      <main className="site-page" style={{ maxWidth: query.has("width") ? `calc(${Number(query.get("width"))}px + 2rem)` : undefined }}>
        <h1 style={{ fontSize: "2rem", margin: "0 0 .5rem" }}>{doc.meta.title}</h1>
        <p className="site-text">Текст сторінки над нотами: про твір, автора й де його взяти.</p>
        <NotaScore doc={doc} scoreId={1} {...(query.has("melody") ? { melody, onMelody: setMelody } : {})} />
        {Array.from({ length: 12 }, (_, i) => (
          <p key={i} className="site-text" style={{ marginTop: "1.5rem" }}>
            Текст сторінки під нотами, абзац {i + 1}: щоб було куди гортати сторінку далі.
          </p>
        ))}
      </main>
      <nav className="site-nav" aria-label="Розділи">
        <span>Головна</span>
        <span>Ноти</span>
        <span>Ще</span>
      </nav>
    </LangProvider>
  )
}

const doc = parseNota(await (await fetch("/doc.nota")).text())
createRoot(document.getElementById("root")!).render(<Page doc={doc} />)
