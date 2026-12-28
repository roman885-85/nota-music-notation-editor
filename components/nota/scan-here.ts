"use client"

/**
 * Читання сканів і фото нот просто на пристрої людини — на сайті й у програмі: воркер /omr/worker.js (tools/omr) сам
 * малює сторінки, знаходить нотоносці, читає ноти й слова і повертає MusicXML. Файл нікуди не надсилається, сервер не
 * рахує нічого — з нього лише раз завантажуються файли розпізнавання (на сайті браузер їх зберігає, у програмі це
 * доповнення).
 */
import { OMR_BUILD } from "@/lib/nota/omr-build"
import type { OmrAnswer, OmrAsk, OmrErrorKind, OmrResult } from "@/lib/nota/omr-protocol"

export type HereProgress = Extract<OmrAnswer, { type: "load" | "progress" }>

/** Чому не вийшло. kind «old» — браузер застарий для цього. */
export class HereError extends Error {
  constructor(
    readonly kind: OmrErrorKind | "old" | "cancelled",
    message = "",
  ) {
    super(message)
  }
}

/** Тека з файлами розпізнавання — на тому самому сайті (у програмі — app://nota/omr/). */
const base = () => new URL("/omr/", location.href).href

let current: { worker: Worker; fail: (error: Error) => void } | null = null

/** Перервати читання (людина скасувала). */
export function cancelHere() {
  current?.fail(new HereError("cancelled"))
}

function talk<T extends OmrAnswer["type"]>(ask: OmrAsk, end: T, onMessage?: (m: OmrAnswer) => void): Promise<Extract<OmrAnswer, { type: T }>> {
  let worker: Worker
  try {
    worker = new Worker(`${base()}worker.js?${OMR_BUILD}`, { type: "module" })
  } catch {
    return Promise.reject(new HereError("old"))
  }
  return new Promise<Extract<OmrAnswer, { type: T }>>((resolve, reject) => {
    const over = () => {
      worker.terminate()
      if (current?.worker === worker) current = null
    }
    const fail = (error: Error) => {
      over()
      reject(error)
    }
    let heard = false
    current = { worker, fail }
    worker.onmessage = ({ data }: MessageEvent<OmrAnswer>) => {
      heard = true
      if (data.type === end) {
        over()
        resolve(data as Extract<OmrAnswer, { type: T }>)
      } else if (data.type === "error") fail(new HereError(data.kind, data.message))
      else onMessage?.(data)
    }
    worker.onerror = (e) => {
      e.preventDefault()
      // Воркер не почав навіть працювати: файла немає (сайт саме оновлюється, зв'язку немає) або браузер застарий.
      fail(new HereError(heard ? "failed" : typeof WebAssembly === "undefined" || !("OffscreenCanvas" in globalThis) ? "old" : "download", e.message))
    }
    worker.postMessage(ask)
  })
}

/** Скільки байтів ще завантажити (0 — усе вже є). */
export const hereMissing = async (): Promise<number> => (await talk({ type: "size", base: base() }, "size")).missing

/** Прочитати файл. onProgress — завантаження файлів розпізнавання і хід читання. */
export const readHere = async (file: Blob, onProgress: (p: HereProgress) => void): Promise<OmrResult> =>
  (await talk({ type: "read", base: base(), files: [file] }, "done", (m) => (m.type === "load" || m.type === "progress") && onProgress(m))).result
