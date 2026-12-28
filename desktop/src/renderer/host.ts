/**
 * Редактор у програмі на комп'ютері: файли — через програму (справжні вікна
 * «Відкрити» / «Зберегти», запис на диск), меню програми — команди редактору.
 */

import type { EditorCommand, EditorHost, OpenedFile } from "@/components/nota/host"
import type { Preparing } from "@/components/nota/preparing"
import { fileBase, openFile, printHtml } from "@/components/nota/file-io"
import { stringifyNota } from "@/lib/nota/nota-json"
import { toMusicXml, toMxl } from "@/lib/nota/musicxml-export"
import { toMidi } from "@/lib/nota/midi"
import type { FilePayload, NotaBridge } from "../shared/ipc"

const SOFTWARE = "Nota (baptist.com.ua)"

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

export function createDesktopHost(bridge: NotaBridge, pending?: FilePayload): EditorHost {
  let waiting = pending ?? null
  /** Розібрати файл з диска; лише вдалий — стає файлом цього вікна. */
  const parse = async (f: FilePayload, steps: Preparing): Promise<OpenedFile> => {
    const doc = await openFile(new File([f.data as BlobPart], f.name), steps)
    bridge.adopt(f.path)
    return { doc, name: f.name }
  }

  return {
    kind: "desktop",
    ...(pending ? { opening: { name: pending.name, size: pending.data.byteLength } } : {}),
    open: async (steps) => {
      const f = await bridge.open()
      return f ? parse(f, steps) : null
    },
    openDropped: async (file, steps) => {
      const path = bridge.pathForFile(file)
      if (path) {
        const f = await bridge.openPath(path)
        return f ? parse(f, steps) : null
      }
      return { doc: await openFile(file, steps), name: file.name }
    },
    newDocument: () => bridge.newDocument(),
    save: async (doc, opts) => {
      const r = await bridge.save({ text: stringifyNota(doc), title: doc.meta.title, as: !!opts?.as })
      return r ? { name: r.name } : null
    },
    exportAs: async (doc, kind) => {
      const name = fileBase(doc)
      if (kind === "nota") {
        const r = await bridge.save({ text: stringifyNota(doc), title: doc.meta.title, as: true })
        return r?.name
      }
      if (kind === "pdf") {
        const out = await bridge.print({ html: await printHtml(doc), name, mode: "pdf" })
        return out ? baseName(out) : undefined
      }
      const data =
        kind === "musicxml"
          ? toMusicXml(doc, { software: SOFTWARE })
          : kind === "mxl"
            ? toMxl(doc, { software: SOFTWARE })
            : toMidi(doc, { lyrics: true, legatoTwins: false }).bytes
      const out = await bridge.exportFile({ kind, name, data })
      return out ? baseName(out) : undefined
    },
    saveAudio: async (doc, data, format) => {
      const out = await bridge.exportFile({ kind: format, name: fileBase(doc), data })
      return out ? baseName(out) : undefined
    },
    print: async (doc) => {
      await bridge.print({ html: await printHtml(doc), name: fileBase(doc), mode: "print" })
    },
    setState: (state) => bridge.setState(state),
    autosave: (doc) => bridge.autosave(doc ? stringifyNota(doc) : null),
    onCommand: (handler) => bridge.onCommand((cmd) => handler(cmd as EditorCommand)),
    onOpenFile: (handler, steps) => {
      const open = (f: FilePayload) => void parse(f, steps).then(handler, (err: Error) => handler({ error: err.message }))
      // Файл, з яким запустили вікно: відкривається вже в редакторі — видно хід (а в PDF і фото — ще й «Скасувати»).
      if (waiting) {
        open(waiting)
        waiting = null
      }
      return bridge.onOpenFile(open)
    },
  }
}
