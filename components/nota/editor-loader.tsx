"use client"

import { useEffect, useState } from "react"
import { useSearchParams } from "next/navigation"
import { Loader2 } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import { parseNota } from "@/lib/nota/nota-json"
import type { NotaDoc } from "@/lib/nota/types"
import { NotaEditor } from "./nota-editor"

/**
 * Редактор на сторінці /notes/editor: ?score=<id> — відкрити копію нот із
 * сайту (публічне API /api/nota/<id>); без нього — чернетка з браузера.
 */
export function NotaEditorLoader() {
  const t = useT()
  const params = useSearchParams()
  const id = params.get("score")
  const [doc, setDoc] = useState<NotaDoc | null | undefined>(id ? undefined : null)
  const [error, setError] = useState("")
  useEffect(() => {
    if (!id) return
    fetch(`/api/nota/${encodeURIComponent(id)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`${res.status}`)
        const body = (await res.json()) as { doc: unknown }
        setDoc(parseNota(JSON.stringify(body.doc)))
      })
      .catch((err: Error) => {
        setError(err.message)
        setDoc(null)
      })
  }, [id])
  if (doc === undefined)
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {t("Відкриваємо ноти…")}
      </p>
    )
  return (
    <>
      {error && <p className="mb-3 text-sm text-destructive">{t("Ноти не відкрились ({a}) — почніть нові або відкрийте файл.", { a: error })}</p>}
      <NotaEditor initial={doc} noDraft={!!doc} startDialog={params.get("new") ? "new" : undefined} />
    </>
  )
}
