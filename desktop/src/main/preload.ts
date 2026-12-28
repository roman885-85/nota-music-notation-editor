/**
 * Міст між сторінкою редактора й програмою: сторінка не має доступу ні до
 * диска, ні до Node — лише до цих кількох функцій (window.nota).
 */

import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron"
import { CH, type NotaBridge } from "../shared/ipc"

function listen<T>(channel: string, cb: (value: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, value: T) => cb(value)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

const bridge: NotaBridge = {
  boot: () => ipcRenderer.invoke(CH.boot),
  open: () => ipcRenderer.invoke(CH.open),
  openPath: (path) => ipcRenderer.invoke(CH.openPath, path),
  pathForFile: (file) => webUtils.getPathForFile(file),
  adopt: (path) => ipcRenderer.send(CH.adopt, path),
  newDocument: () => ipcRenderer.send(CH.newDocument),
  save: (req) => ipcRenderer.invoke(CH.save, req),
  exportFile: (req) => ipcRenderer.invoke(CH.export, req),
  print: (req) => ipcRenderer.invoke(CH.print, req),
  setState: (state) => ipcRenderer.send(CH.state, state),
  autosave: (text) => ipcRenderer.send(CH.autosave, text),
  textFocus: (on) => ipcRenderer.send(CH.textFocus, on),
  openExternal: (url) => ipcRenderer.send(CH.external, url),
  onCommand: (cb) => listen(CH.command, cb),
  onOpenFile: (cb) => listen(CH.openFile, cb),
  onLanguage: (cb) => listen(CH.language, cb),
  sounds: () => ipcRenderer.invoke(CH.soundsState),
  addons: {
    list: () => ipcRenderer.invoke(CH.addonsList),
    install: (ids) => ipcRenderer.invoke(CH.addonsInstall, ids),
    remove: (id) => ipcRenderer.invoke(CH.addonsRemove, id),
    cancel: () => ipcRenderer.send(CH.addonsCancel),
    seen: (ids) => ipcRenderer.send(CH.addonsSeen, ids),
    onProgress: (cb) => listen(CH.addonsProgress, cb),
    onShow: (cb) => listen(CH.addonsShow, cb),
    onChanged: (cb) => listen(CH.addonsChanged, cb),
  },
  recognize: (req) => ipcRenderer.invoke(CH.recognize, req),
  recognizeCancel: () => ipcRenderer.send(CH.recognizeCancel),
  onRecognizeProgress: (cb) => listen(CH.recognizeProgress, cb),
}

contextBridge.exposeInMainWorld("nota", bridge)
