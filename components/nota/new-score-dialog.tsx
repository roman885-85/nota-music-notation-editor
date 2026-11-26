"use client"

import { useState } from "react"
import { Volume2 } from "lucide-react"
import { useT } from "@/components/i18n/lang-provider"
import * as E from "@/lib/nota/edit"
import { INSTRUMENTS, instrumentOption } from "@/lib/nota/instruments"
import { keyName } from "@/lib/nota/music"
import type { Mode, NotaDoc } from "@/lib/nota/types"
import { Dialog, cx, inputBase, primaryButton, secondaryButton } from "./ui"

type Template = NonNullable<E.NewScoreOptions["template"]>

const TEMPLATES: { id: Template; title: string; text: string; staves: string[] }[] = [
  { id: "choir", title: "Хор на двох нотоносцях", text: "Сопрано й альт — угорі, тенор і бас — унизу. Як у більшості наших збірок.", staves: ["𝄞 С+А", "𝄢 Т+Б"] },
  { id: "choir4", title: "Хор на чотирьох нотоносцях", text: "Кожен голос окремо — зручно для розучування партій.", staves: ["𝄞 С", "𝄞 А", "𝄞 Т", "𝄢 Б"] },
  { id: "melody", title: "Мелодія", text: "Один нотоносець — пісня зі словами, партія інструмента.", staves: ["𝄞"] },
  { id: "melody-piano", title: "Мелодія з фортепіано", text: "Спів чи соло й акомпанемент.", staves: ["𝄞", "𝄞 ф-но", "𝄢 ф-но"] },
  { id: "guitar", title: "Гітара — ноти й табулатура", text: "Гітарний режим: табулатура під нотами, строй і каподастр, гриф (клік по ладу — нота звідти), схеми акордів.", staves: ["𝄞 гітара", "TAB"] },
  { id: "drums", title: "Ударна установка", text: "Барабани й тарілки на нотоносці з ударним ключем: місце ноти — інструмент. Набір (звичайний, джазовий…) обирається в партії.", staves: ["𝄥 уд."] },
  { id: "piano", title: "Фортепіано", text: "Два нотоносці з фігурною дужкою.", staves: ["𝄞", "𝄢"] },
  { id: "solo", title: "Один інструмент", text: "Партія обраного інструмента — ключ ставиться сам.", staves: ["𝄞"] },
  { id: "solo-piano", title: "Інструмент і фортепіано", text: "Соло з акомпанементом.", staves: ["𝄞", "𝄞 ф-но", "𝄢 ф-но"] },
  { id: "strings4", title: "Струнний квартет", text: "Дві скрипки, альт, віолончель.", staves: ["𝄞 Скр. I", "𝄞 Скр. II", "𝄞 Альт", "𝄢 Влч."] },
  { id: "brass4", title: "Мідні духові", text: "Дві труби, валторна, тромбон.", staves: ["𝄞 Тр. I", "𝄞 Тр. II", "𝄞 Валт.", "𝄢 Трб."] },
  { id: "band", title: "Гурт з ударними", text: "Мелодія, фортепіано, бас-гітара й ударна установка.", staves: ["𝄞 Мел.", "𝄞 ф-но", "𝄢 ф-но", "𝄢 Бас", "𝄥 Уд."] },
  { id: "winds4", title: "Дерев'яні духові", text: "Флейта, гобой, кларнет, фагот.", staves: ["𝄞 Фл.", "𝄞 Гоб.", "𝄞 Клар.", "𝄢 Фаг."] },
]
const TIMES = ["4/4", "3/4", "2/4", "6/8", "3/2", "C", "C|", "9/8", "12/8"]

/** «Нові ноти»: шаблон (хор, мелодія, фортепіано), назва, тональність, розмір, темп. */
export function NewScoreDialog({
  onCreate,
  onClose,
  current,
  onTryInstrument,
}: {
  onCreate: (doc: NotaDoc) => void
  onClose: () => void
  current?: NotaDoc
  onTryInstrument?: (program: number) => void
}) {
  const t = useT()
  const [template, setTemplate] = useState<Template>("choir")
  const [program, setProgram] = useState(73)
  const [title, setTitle] = useState("")
  const [composer, setComposer] = useState("")
  const [lyricist, setLyricist] = useState("")
  const [key, setKey] = useState("0:major")
  const [time, setTime] = useState("4/4")
  const [bpm, setBpm] = useState("80")
  const [measures, setMeasures] = useState("16")
  const [pickup, setPickup] = useState(false)

  const create = () => {
    const [k, mode] = key.split(":")
    let doc = E.newScore({
      template,
      title: title.trim() || t("Без назви"),
      key: Number(k),
      mode: mode as Mode,
      time,
      program,
      bpm: Number(bpm) || undefined,
      measures: Math.max(1, Math.min(400, Number(measures) || 16)),
    })
    doc = E.setMeta(doc, { composer: composer.trim(), lyricist: lyricist.trim() })
    if (pickup) doc = E.setPickup(doc, true, time.endsWith("/8") ? "8" : "4")
    onCreate(doc)
  }

  return (
    <Dialog
      title={t("Нові ноти")}
      onClose={onClose}
      wide
      footer={
        <>
          {current && <span className="mr-auto text-xs text-muted-foreground">{t("Поточні ноти закриються — збережіть їх, якщо потрібні.")}</span>}
          <button type="button" className={secondaryButton} onClick={onClose}>
            {t("Скасувати")}
          </button>
          <button type="button" className={primaryButton} onClick={create}>
            {t("Створити")}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-2 sm:grid-cols-2">
          {TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => setTemplate(tpl.id)}
              className={cx(
                "flex items-start gap-3 rounded-xl border p-3 text-left transition-colors",
                template === tpl.id ? "border-primary bg-primary/8 ring-2 ring-primary/25" : "border-border bg-background hover:border-primary/40",
              )}
              aria-pressed={template === tpl.id}
            >
              <span className="mt-0.5 flex w-14 shrink-0 flex-col gap-0.5 rounded-md border border-border bg-white px-1.5 py-1 font-serif text-[11px] leading-tight text-neutral-700">
                {tpl.staves.map((s, i) => (
                  <span key={i} className="truncate border-b border-neutral-200 last:border-0">
                    {t(s)}
                  </span>
                ))}
              </span>
              <span className="min-w-0">
                <span className="block font-semibold text-foreground">{t(tpl.title)}</span>
                <span className="block text-xs leading-snug text-muted-foreground">{t(tpl.text)}</span>
              </span>
            </button>
          ))}
        </div>
        {(template === "solo" || template === "solo-piano") && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">{t("Інструмент")}</span>
            <div className="flex items-center gap-2">
              <select
                value={program}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  setProgram(n)
                  onTryInstrument?.(n)
                }}
                className={cx(inputBase, "min-w-0 flex-1")}
              >
                {INSTRUMENTS.map((i) => (
                  <option key={i.program} value={i.program}>
                    {instrumentOption(t(i.label), i.program)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:text-foreground"
                onClick={() => onTryInstrument?.(program)}
                title={t("Послухати інструмент")}
                aria-label={t("Послухати інструмент")}
              >
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </label>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm sm:col-span-2">
            <span className="text-muted-foreground">{t("Назва")}</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputBase} placeholder={t("Наприклад: Слава Богу на висотах")} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">{t("Музика")}</span>
            <input value={composer} onChange={(e) => setComposer(e.target.value)} className={inputBase} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">{t("Слова")}</span>
            <input value={lyricist} onChange={(e) => setLyricist(e.target.value)} className={inputBase} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">{t("Тональність")}</span>
            <select value={key} onChange={(e) => setKey(e.target.value)} className={inputBase}>
              {(["major", "minor"] as const).flatMap((mode) =>
                Array.from({ length: 15 }, (_, i) => i - 7).map((k) => (
                  <option key={`${k}:${mode}`} value={`${k}:${mode}`}>
                    {t(keyName(k, mode))} ({k > 0 ? `${k}♯` : k < 0 ? `${-k}♭` : t("без знаків")})
                  </option>
                )),
              )}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">{t("Розмір")}</span>
            <select value={time} onChange={(e) => setTime(e.target.value)} className={inputBase}>
              {TIMES.map((x) => (
                <option key={x} value={x}>
                  {x === "C" ? t("C (4/4)") : x === "C|" ? t("C| (2/2)") : x}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">{t("Темп (♩ за хвилину)")}</span>
            <input value={bpm} inputMode="numeric" onChange={(e) => setBpm(e.target.value.replace(/\D/g, ""))} className={inputBase} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">{t("Скільки тактів")}</span>
            <input value={measures} inputMode="numeric" onChange={(e) => setMeasures(e.target.value.replace(/\D/g, ""))} className={inputBase} />
          </label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={pickup} onChange={(e) => setPickup(e.target.checked)} className="h-4 w-4 accent-primary" />
            {t("Починається із затакту (неповного такту)")}
          </label>
        </div>
      </div>
    </Dialog>
  )
}
