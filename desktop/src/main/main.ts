/**
 * Nota на комп'ютері — головний процес: вікна, меню, файли на диску, друк і
 * PDF, відновлення незбереженого після збою, оновлення (updater.ts).
 *
 * Сам редактор — той самий, що на сайті (components/nota), сторінка в
 * кожному вікні. Сторінка не бачить ні диска, ні Node: лише функції з
 * preload.ts. Файли сторінки віддає власна адреса app://nota/ (а не file://),
 * щоб звук, малювання нот і шрифти працювали так само, як на сайті.
 */

import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, shell, net, type MenuItemConstructorOptions, type WebContents } from "electron"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises"
import { basename, dirname, extname, join, resolve, sep } from "node:path"
import { randomUUID } from "node:crypto"
import { CH, type AddonResult, type AddonView, type Boot, type DocStatePayload, type RecognizeReply, type ExportRequest, type FilePayload, type Lang, type PrintRequest, type SaveRequest } from "../shared/ipc"
import { systemLang, translator, type Tr } from "./i18n"
import { loadSettings, saveSettings, writeFileSafe, type Settings } from "./settings"
import { addonNews, addonSoundFile, initAddons, installAddon, installedOverlays, listAddons, markKnown, recognitionModule, removeAddon } from "./addons"
import { mergeOverlays } from "./overlays"
import { cancelLocal, localOmrSupported, pdfTextLayer, recognizeLocal } from "./omr"
import { exactReady, readExact, stopExact } from "./scan"
import { canSelfInstall, cleanPartial, download, fetchLatest, hasPending, installedByPkg, installOnQuit, newer, type UpdateInfo } from "./updater"
import { UPDATE_EVERY_MS, addonsDue, briefNotes, shouldAsk, updateDue } from "./update-policy"

// NOTA_SITE — лише для перевірки незібраної програми (npm start) з пробним сайтом.
const SITE = (!app.isPackaged && process.env.NOTA_SITE) || "https://baptist.com.ua"
// Guitar Pro (.gp…) читає components/nota/file-io.ts, як і на сайті; до 25.11 їх не було в цьому переліку — вікно
// «Відкрити…» їх не показувало, перетягнуте у вікно не відкривалось.
const OPENABLE = [".nota", ".json", ".musicxml", ".xml", ".mxl", ".gp", ".gp3", ".gp4", ".gp5", ".gpx", ".mid", ".midi", ".kar", ".abc", ".mscz", ".mscx", ".nwc", ".nwctxt", ".enc", ".mei", ".krn", ".pae", ".esac", ".volpiano"]
/**
 * PDF і картинки (components/nota/recognize.ts): набраний PDF програма читає сама, точно (scan.ts); скан і фото —
 * доповнення «Розпізнавання без інтернету» або сайт (потрібен інтернет).
 */
const SCANS = [".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff"]
const isMac = process.platform === "darwin"
const RENDERER = join(__dirname, "..", "renderer")
const DEV_URL = !app.isPackaged ? process.env.NOTA_DEV_URL : undefined
/** Журнал для самоперевірки (NOTA_DEBUG=1). */
const debug = process.env.NOTA_DEBUG ? (...a: unknown[]) => console.log("[nota]", ...a) : () => {}

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } },
])

// Одна програма — багато вікон: другий запуск (подвійний клік по файлу) передає файли першому.
if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}

type DocWin = {
  win: BrowserWindow
  boot: Boot
  /** Файл на диску, у який пише «Зберегти». */
  path: string | null
  dirty: boolean
  title: string
  empty: boolean
  /** Курсор у текстовому полі — тоді Ctrl+C/V/Z працюють з текстом, а не з нотами. */
  textFocus: boolean
  /** Режим «Сенсорний екран» у цьому вікні (позначка «Перегляд → Сенсорний екран»). */
  touch?: boolean
  /** Закриття вже дозволено (збережено чи «Не зберігати»). */
  closing: boolean
  /** Закрити, щойно збережеться (вибрано «Зберегти» перед закриттям). */
  closeAfterSave: boolean
  /** Запасна копія незбережених нот. */
  recovery: string
  /** Записи й видалення копії — по черзі (інакше запис, що ще йде, «воскрешав» щойно видалену копію). */
  recoveryQueue: Promise<void>
}

const docs = new Map<number, DocWin>()
const printPages = new Map<string, string>()
const pendingFiles: string[] = []
let settings: Settings = { recent: [] }
let lang: Lang = "uk"
let t: Tr = translator("uk")
let ready = false
let quitting = false

// ── Файли ───────────────────────────────────────────────────────────────────

function isOpenable(path: string): boolean {
  const ext = extname(path).toLowerCase()
  return OPENABLE.includes(ext) || SCANS.includes(ext)
}

function filesFromArgv(argv: string[], cwd: string): string[] {
  const out: string[] = []
  for (const arg of argv.slice(1)) {
    if (!arg || arg.startsWith("-")) continue
    const p = resolve(cwd, arg)
    if (isOpenable(p) && existsSync(p)) out.push(p)
  }
  return out
}

async function readPayload(path: string): Promise<FilePayload> {
  const info = await stat(path)
  if (info.size > 60 * 1024 * 1024) throw new Error(t("файл завеликий"))
  const data = await readFile(path)
  return { name: basename(path), path, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }
}

function safeName(name: string): string {
  return (name || t("Без назви")).replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "Nota"
}

function samePath(a: string, b: string): boolean {
  return isMac || process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b
}

function defaultDir(d?: DocWin): string {
  if (d?.path) return dirname(d.path)
  if (settings.lastDir && existsSync(settings.lastDir)) return settings.lastDir
  return app.getPath("documents")
}

function remember(path: string) {
  settings.lastDir = dirname(path)
  settings.recent = [path, ...settings.recent.filter((p) => !samePath(p, path))].slice(0, 10)
  app.addRecentDocument(path)
  void saveSettings(settings)
  buildMenu()
}

// ── Вікна ───────────────────────────────────────────────────────────────────

function pristine(d: DocWin): boolean {
  return !d.dirty && !d.path && d.empty && !d.closing
}

function focusedDoc(): DocWin | undefined {
  const w = BrowserWindow.getFocusedWindow()
  if (w) return docs.get(w.webContents.id)
  return [...docs.values()].at(-1)
}

function docOf(sender: WebContents): DocWin {
  const d = docs.get(sender.id)
  if (!d) throw new Error("unknown window")
  return d
}

function reveal(win: BrowserWindow) {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function updateTitle(d: DocWin) {
  if (d.win.isDestroyed()) return
  const name = d.path ? basename(d.path) : d.title.trim() || t("Без назви")
  d.win.setTitle(`${!isMac && d.dirty ? "● " : ""}${name} — Nota`)
  if (isMac) {
    d.win.setDocumentEdited(d.dirty)
    d.win.setRepresentedFilename(d.path ?? "")
  }
}

/**
 * Запропонувати малювати без відеокарти й перезапуститись. Викликається, коли
 * вікно за 12 секунд так і не намалювалось: на таких машинах відеокарту
 * Electron використати не може, і без цього режиму програма марна.
 */
/**
 * Віртуальна машина: малювати без відеокарти одразу.
 *
 * Власник: на Windows у віртуалці видно лише шапку вікна, усередині порожньо.
 * Сторож, що чекав на перший малюнок, тут не рятує — сторінка ТАКИ
 * малюється, просто порожня. Тому дивимось на саму відеокарту: у VMware,
 * VirtualBox, Parallels, Hyper-V і при програмному малюванні (llvmpipe,
 * SwiftShader, Basic Display) вона підписана впізнавано. Знайшли таку —
 * запам'ятовуємо й перезапускаємось без відеокарти. Один раз, мовчки.
 */
const VIRTUAL_GPU = /vmware|virtualbox|vbox|parallels|hyper-?v|microsoft basic|llvmpipe|swiftshader|software adapter|remote display|qemu|virgl|generic pnp/i

/**
 * Коди виробників віртуальних відеокарт. Назву картки Windows віддає не
 * завжди, а от код — завжди: VMware 0x15AD, VirtualBox 0x80EE, Hyper-V і
 * «Microsoft Basic Render» 0x1414, Parallels 0x1AB8, QEMU/virtio 0x1AF4.
 */
const VIRTUAL_VENDORS = new Set([0x15ad, 0x80ee, 0x1414, 0x1ab8, 0x1af4])

async function useSoftwareInVirtualMachine(): Promise<boolean> {
  // Уже вирішено — чи то нами, чи людиною галочкою в меню: не перечити їй.
  if (settings.softwareRendering !== undefined || process.platform !== "win32") return false
  try {
    const info = (await app.getGPUInfo("complete")) as {
      gpuDevice?: { vendorId?: number; active?: boolean }[]
      auxAttributes?: Record<string, unknown>
    }
    const text = JSON.stringify(info.auxAttributes ?? {})
    const byName = VIRTUAL_GPU.test(text)
    const byVendor = (info.gpuDevice ?? []).some((d) => d.vendorId != null && VIRTUAL_VENDORS.has(d.vendorId))
    debug("gpu", byName ? "віртуальна (за назвою)" : byVendor ? "віртуальна (за кодом)" : "звичайна", (info.gpuDevice ?? []).map((d) => d.vendorId).join(","))
    if (!byName && !byVendor) return false
    settings.softwareRendering = true
    await saveSettings(settings)
    app.relaunch()
    app.exit(0)
    return true
  } catch (err) {
    debug("gpu check failed", (err as Error).message)
    return false
  }
}

/** Перемкнути малювання без відеокарти й перезапуститись (виклик із меню). */
async function toggleSoftwareRendering() {
  settings.softwareRendering = !settings.softwareRendering
  await saveSettings(settings)
  const parent = focusedDoc()?.win
  const dirty = [...docs.values()].some((d) => d.dirty)
  if (dirty) {
    const r = await (parent ? dialog.showMessageBox(parent, {
      type: "warning",
      buttons: [t("Перезапустити"), t("Скасувати")],
      defaultId: 1,
      cancelId: 1,
      message: t("Є незбережені ноти"),
      detail: t("Щоб змінити спосіб малювання, програму треба перезапустити."),
    }) : { response: 0 })
    if (r.response !== 0) {
      settings.softwareRendering = !settings.softwareRendering
      await saveSettings(settings)
      buildMenu()
      return
    }
  }
  app.relaunch()
  app.exit(0)
}

async function offerSoftwareRendering(win: BrowserWindow, painted: () => boolean) {
  if (painted() || win.isDestroyed() || settings.softwareRendering) return
  const r = await dialog.showMessageBox(win, {
    type: "warning",
    buttons: [t("Перезапустити"), t("Залишити як є")],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
    message: t("Вікно лишається порожнім"),
    detail: t("Схоже, цей комп'ютер не дає малювати через відеокарту. Перезапустити Nota в режимі без відеокарти? Це трохи повільніше, зате все видно."),
  })
  if (r.response !== 0) return
  settings.softwareRendering = true
  await saveSettings(settings)
  app.relaunch()
  app.exit(0)
}

function createWindow(opts: { file?: FilePayload | null; recovered?: Boot["recovered"]; newScore?: boolean } = {}): DocWin {
  const from = BrowserWindow.getFocusedWindow()
  const size = settings.bounds ?? { width: 1400, height: 920 }
  const win = new BrowserWindow({
    width: size.width,
    height: size.height,
    minWidth: 760,
    minHeight: 560,
    ...(from ? { x: from.getBounds().x + 28, y: from.getBounds().y + 28 } : {}),
    show: false,
    title: "Nota",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1c1b1a" : "#f7f3ec",
    ...(process.platform === "linux" ? { icon: join(RENDERER, "icon.png") } : {}),
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      // Музика грає й тоді, коли вікно позаду інших.
      backgroundThrottling: false,
    },
  })
  const d: DocWin = {
    win,
    boot: {
      lang,
      platform: process.platform,
      version: app.getVersion(),
      file: opts.file ?? null,
      recovered: opts.recovered ?? null,
      newScore: !!opts.newScore,
      showAddons: false,
    },
    path: null,
    dirty: !!opts.recovered,
    title: "",
    empty: !opts.file && !opts.recovered,
    textFocus: false,
    closing: false,
    closeAfterSave: false,
    recovery: join(app.getPath("userData"), "recovery", `${randomUUID()}.json`),
    recoveryQueue: Promise.resolve(),
  }
  const id = win.webContents.id
  docs.set(id, d)
  if (!from && settings.bounds?.maximized) win.maximize()
  let painted = false
  win.once("ready-to-show", () => {
    painted = true
    win.show()
  })
  /**
   * Вікно, яке так і не намалювалось. На частині машин (найчастіше у
   * віртуалках) Electron не може малювати через відеокарту: вікно є, шапка з
   * назвою є, а всередині порожньо — і незрозуміло, що робити. Через 12 секунд
   * пропонуємо перемкнутись на малювання без відеокарти й перезапуститись;
   * вибір запам'ятовується, тож наступного разу питання не буде.
   */
  if (!settings.softwareRendering) {
    const watch = setTimeout(() => void offerSoftwareRendering(win, () => painted), 12_000)
    win.once("closed", () => clearTimeout(watch))
    win.webContents.once("did-finish-load", () => {
      // Сторінка завантажилась, але жодного разу не намалювалась — теж привід.
      if (!painted) setTimeout(() => void offerSoftwareRendering(win, () => painted), 4_000)
    })
  }
  win.webContents.on("did-fail-load", (_e, code, reason, url) => {
    if (code === -3) return // скасовано самою сторінкою — не помилка
    debug("did-fail-load", code, reason, url)
    void dialog.showMessageBox(win, {
      type: "error",
      message: t("Не вдалося відкрити редактор"),
      detail: `${reason} (${code})\n${url}`,
    })
  })
  win.webContents.on("render-process-gone", (_e, details) => {
    debug("render-process-gone", details.reason)
    void dialog.showMessageBox(win, {
      type: "error",
      message: t("Редактор несподівано закрився"),
      detail: String(details.reason),
    })
  })
  // Заголовок вікна — назва файлу (updateTitle), а не <title> сторінки.
  win.on("page-title-updated", (e) => e.preventDefault())
  win.on("close", (e) => onClose(d, e))
  win.on("closed", () => {
    docs.delete(id)
    buildMenu()
    // Вихід із програми: вікна закриваються по одному (кожне спершу прибирає свою копію).
    if (quitting) {
      const next = [...docs.values()][0]
      if (next) next.win.close()
      else app.quit()
    }
  })
  win.on("resize", () => rememberBounds(win))
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: "deny" }
  })
  win.webContents.on("will-navigate", (e, url) => {
    if (url.startsWith("app://nota/") || (DEV_URL && url.startsWith(DEV_URL))) return
    e.preventDefault()
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
  })
  void win.loadURL(DEV_URL ?? "app://nota/index.html")
  updateTitle(d)
  buildMenu()
  return d
}

let boundsTimer: NodeJS.Timeout | null = null
function rememberBounds(win: BrowserWindow) {
  if (boundsTimer) clearTimeout(boundsTimer)
  boundsTimer = setTimeout(() => {
    if (win.isDestroyed() || win.isFullScreen()) return
    const maximized = win.isMaximized()
    const b = maximized ? (settings.bounds ?? win.getNormalBounds()) : win.getBounds()
    settings.bounds = { width: b.width, height: b.height, maximized }
    void saveSettings(settings)
  }, 600)
}

/**
 * Закрити вікно без збереження: спершу прибрати запасну копію (і дочекатися записів, що ще
 * йдуть), лише потім закрити. Інакше останнє вікно закривало програму раніше, ніж копія
 * зникала, — і наступного запуску «відновлювались» відкинуті ноти.
 */
function closeWithoutSaving(d: DocWin) {
  d.closing = true
  void clearRecovery(d).then(() => {
    if (!d.win.isDestroyed()) d.win.close()
  })
}

function onClose(d: DocWin, e: Electron.Event) {
  if (d.closing) return
  e.preventDefault()
  if (!d.dirty) return closeWithoutSaving(d)
  reveal(d.win)
  const name = d.path ? basename(d.path) : d.title.trim() || t("Без назви")
  const choice = dialog.showMessageBoxSync(d.win, {
    type: "warning",
    buttons: [t("Зберегти"), t("Не зберігати"), t("Скасувати")],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
    message: t("Зберегти зміни в «{a}»?", { a: name }),
    detail: t("Якщо не зберегти, зміни пропадуть."),
  })
  if (choice === 2) {
    quitting = false
    return
  }
  if (choice === 1) return closeWithoutSaving(d)
  d.closeAfterSave = true
  d.win.webContents.send(CH.command, "save")
}

/** Відкрити файли: у порожньому вікні (якщо таке є) або в нових. Уже відкритий — просто показати. */
async function openPaths(paths: string[], prefer?: DocWin): Promise<FilePayload | null> {
  let forPrefer: FilePayload | null = null
  for (const path of paths) {
    const open = [...docs.values()].find((d) => d.path && samePath(d.path, path))
    if (open) {
      reveal(open.win)
      continue
    }
    let payload: FilePayload
    try {
      payload = await readPayload(path)
    } catch (err) {
      dialog.showErrorBox(t("Не вдалося відкрити файл"), `${path}\n\n${(err as Error).message}`)
      continue
    }
    remember(path)
    if (prefer && !forPrefer && pristine(prefer)) {
      forPrefer = payload
      continue
    }
    const empty = [...docs.values()].find(pristine)
    if (empty) {
      empty.empty = false
      empty.win.webContents.send(CH.openFile, payload)
      reveal(empty.win)
    } else createWindow({ file: payload })
  }
  return forPrefer
}

async function showOpenDialog(d?: DocWin): Promise<string[]> {
  const options: Electron.OpenDialogOptions = {
    title: t("Відкрити ноти"),
    defaultPath: defaultDir(d),
    properties: ["openFile", "multiSelections"],
    filters: [
      { name: t("Ноти, PDF і фото нот"), extensions: [...OPENABLE, ...SCANS].map((x) => x.slice(1)) },
      { name: t("Ноти (Nota, MusicXML, MuseScore, Guitar Pro, NoteWorthy, Encore, MIDI, ABC, MEI)"), extensions: OPENABLE.map((x) => x.slice(1)) },
      { name: t("PDF і фото нот"), extensions: SCANS.map((x) => x.slice(1)) },
      { name: t("Усі файли"), extensions: ["*"] },
    ],
  }
  const r = d ? await dialog.showOpenDialog(d.win, options) : await dialog.showOpenDialog(options)
  return r.canceled ? [] : r.filePaths
}

function newDocument(d?: DocWin) {
  if (d && pristine(d)) {
    d.win.webContents.send(CH.command, "new")
    reveal(d.win)
  } else createWindow({ newScore: true })
}

// ── Запасні копії (після збою) ─────────────────────────────────────────────

function recoveryOp(d: DocWin, op: () => Promise<unknown>): Promise<void> {
  d.recoveryQueue = d.recoveryQueue.then(op).then(
    () => {},
    () => {},
  )
  return d.recoveryQueue
}

function writeRecovery(d: DocWin, text: string): Promise<void> {
  // Вікно вже закривається (збережено чи «Не зберігати») — копія не потрібна.
  return recoveryOp(d, async () => {
    debug("recovery write", basename(d.recovery), d.closing ? "(skipped: closing)" : "")
    if (!d.closing) await writeFileSafe(d.recovery, JSON.stringify({ path: d.path, text, at: Date.now() }))
  })
}

function clearRecovery(d: DocWin): Promise<void> {
  return recoveryOp(d, async () => {
    debug("recovery clear", basename(d.recovery))
    await rm(d.recovery, { force: true })
  })
}

async function takeRecovered(): Promise<{ file: string; text: string; path: string | null }[]> {
  const dir = join(app.getPath("userData"), "recovery")
  const out: { file: string; text: string; path: string | null }[] = []
  let names: string[] = []
  try {
    names = await readdir(dir)
  } catch {
    return out
  }
  for (const name of names.filter((n) => n.endsWith(".json"))) {
    const file = join(dir, name)
    try {
      const raw = JSON.parse(await readFile(file, "utf8")) as { text?: unknown; path?: unknown }
      if (typeof raw.text === "string" && raw.text.length) out.push({ file, text: raw.text, path: typeof raw.path === "string" ? raw.path : null })
      else await rm(file, { force: true })
    } catch {
      await rm(file, { force: true }).catch(() => {})
    }
  }
  return out
}

// ── Друк і PDF ──────────────────────────────────────────────────────────────

async function printOrPdf(d: DocWin, req: PrintRequest): Promise<string | null> {
  let out: string | null = null
  if (req.mode === "pdf") {
    const r = await dialog.showSaveDialog(d.win, {
      title: t("Зберегти PDF"),
      defaultPath: join(defaultDir(d), `${safeName(req.name)}.pdf`),
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    })
    if (r.canceled || !r.filePath) return null
    out = r.filePath
  }
  const id = randomUUID()
  printPages.set(id, req.html)
  const pw = new BrowserWindow({
    show: false,
    width: 900,
    height: 1100,
    title: `${t("Друк")} — ${req.name}`,
    backgroundColor: "#e9e5df",
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  try {
    await pw.loadURL(`app://nota/__print/${id}`)
    // Слова в нотах — шрифтом нот: чекаємо, поки він завантажиться.
    await pw.webContents.executeJavaScript("document.fonts.ready.then(() => true)").catch(() => true)
    if (out) {
      const pdf = await pw.webContents.printToPDF({ pageSize: "A4", printBackground: true, preferCSSPageSize: true, margins: { marginType: "none" } })
      await writeFileSafe(out, pdf)
      return out
    }
    pw.show()
    /**
     * Вікно друку на macOS — «шторка» самого вікна: поки живе вікно, живе й
     * вона. Раніше вікно нищилось у finally одразу після виклику, і шторка
     * встигала лише блимнути — надрукувати було неможливо. Тепер чекаємо на
     * відповідь системи, а вікно прибираємо згодом і окремо.
     *
     * print() ще й кидає помилку, коли в системі немає жодного принтера, —
     * раніше це виглядало так само: вікно блимнуло й зникло, без пояснення.
     */
    const result = await new Promise<{ ok: boolean; reason: string }>((done) => {
      try {
        pw.webContents.print({ silent: false, printBackground: true }, (ok, reason) => done({ ok, reason: reason ?? "" }))
      } catch (err) {
        done({ ok: false, reason: (err as Error).message })
      }
    })
    if (!result.ok && result.reason && !/cancel/i.test(result.reason)) {
      debug("print failed", result.reason)
      await dialog.showMessageBox(d.win, {
        type: "warning",
        message: t("Не вдалося надрукувати"),
        detail: /printer/i.test(result.reason) ? t("Схоже, у системі немає жодного принтера. Спробуйте «Зберегти PDF».") : result.reason,
      })
      return null
    }
    return result.ok ? "print" : null
  } finally {
    printPages.delete(id)
    // Дати системі закрити своє вікно друку, перш ніж прибирати наше: якщо
    // знищити його в ту саму мить, шторка друку зникає разом із ним.
    const gone = pw
    setTimeout(() => {
      if (!gone.isDestroyed()) gone.destroy()
    }, 1500)
  }
}

// ── Адреса app://nota/ — файли сторінки ─────────────────────────────────────

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
}

/**
 * Живі інструменти, що їдуть у самій програмі (scripts/assets.mjs), — поки їх немає в наборах доповнень на сайті.
 * Флейта-пікколо: третя флейта оркестру бере її за словом «Piccolo» над нотами (lib/nota/instruments.ts DOUBLINGS);
 * в одному файлі й попередній звук (1072).
 * Оркестр із записів University of Iowa MIS (15.12): смичкові, дерев'яні й мідні духові — нові версії файлів наборів
 * «Струнні» й «Духові»; у кожному файлі й попередній звук (банк 5 — 5000 + програма), а в гобоя, кларнета й фагота —
 * ще й рівний звук (банк 1). Ті самі програми й файли, що в lib/nota/instruments.ts NOTA_OVERLAYS.
 * Смичкові v7 (15.12, перевірка за живим еталоном): звичайний звук — смичкові з живим вібрато (GeneralUser GS),
 * записи Айови — варіантом (6000 + програма), попередній VSCO — як був (5000 + програма); альт — теж у програмі.
 * Флейта v7: звичайний звук — попередній запис v5 (ближчий до живих флейтистів), Айова — варіантом 6073.
 * Туба v5 (15.12, перевірка за живим еталоном): звичайний звук — знову записи v3 (VSCO), v4 (TinySOL) — варіантом 5058.
 * Смичкові v8 і контрабас v10 (26.12): звичайний звук банку — довгі записи окремих нот TinySOL (кожна клавіша, три
 * сили, живе вібрато музиканта); загальний банк v7 — варіантом 7000 + програма. Цими записами звучать прийоми гри,
 * проба ноти при введенні й варіант «окремі ноти»; звичайні ноти смичкових і духових грає рушій живих нот (нижче).
 * Піцикато скрипки, альта й віолончелі (банк 22 тих самих файлів; 27.12) — записи Айови: кожна нота, три сили щипка.
 */
const IOWA_FILES: [string, number[]][] = [
  ["nota-violin-v8.sf3", [40, 5040, 6040, 7040]],
  ["nota-viola-v8.sf3", [41, 5041, 7041]],
  ["nota-cello-v8.sf3", [42, 5042, 6042, 7042]],
  ["nota-contrabass-v10.sf3", [43, 5043, 6043, 7043]],
  // Контрабас щипком v4 (27.12): записи Айови, кожна нота, три сили; він же — піцикато контрабаса. Попередній v3 — 7032.
  ["nota-contrabass-pizz-v4.sf3", [32, 7032]],
  ["nota-trumpet-v4.sf3", [56, 5056]],
  ["nota-trombone-v4.sf3", [57, 5057]],
  ["nota-oboe-v5.sf3", [68, 1068, 5068]],
  ["nota-clarinet-v6.sf3", [71, 1071, 5071]],
  ["nota-flute-v7.sf3", [73, 5073, 6073]],
  ["nota-tuba-v5.sf3", [58, 5058]],
  // Бас-кларнет (26.12) — окремий інструмент 2071: записи Айови, кожна клавіша, три сили (lib/nota/instruments.ts).
  ["nota-bass-clarinet-v1.sf3", [2071]],
  // Англійський ріжок v2 (26.12): ті самі записи на 4 дБ гучніше — на рівні гобоя.
  ["nota-english-horn-v2.sf3", [69]],
]
/**
 * Сольний голос (15.12): записи співаків VocalSet — жіночий (85) і чоловічий (3085); попередній синтезатор (5085) —
 * у тому самому файлі. Ті самі програми, що в lib/nota/instruments.ts NOTA_OVERLAYS.
 */
const VOICE_FILE: [string, number[]] = ["nota-voice-v1.sf3", [85, 3085, 5085]]
/**
 * Хор жіночий (2052) і чоловічий (3052) v3 (15.12): записи хорових груп SSO, а ноти, які v2 добудовував зсувом (низ альтів,
 * верх тенорів), — партії живого хору Choral Singing Dataset; попередній v2 (5052, 6052) — у тих самих файлах. Ті самі
 * програми, що в lib/nota/instruments.ts NOTA_OVERLAYS. Набір доповнень «Хор» з v2 поступається їм (overlays.ts mergeOverlays).
 */
const CHOIR_FILES: [string, number[]][] = [
  ["nota-choir-female-v3.sf3", [2052, 5052]],
  ["nota-choir-male-v3.sf3", [3052, 6052]],
]
/**
 * Електрогітари (26.12, власник: «используй высококачественные семплы настоящих инструментов… никаких исскуственных
 * ситнтезирований»). Овердрайв (29) і дисторшн (30) v6: звичайний звук — ноти, зіграні через справжні педалі (EGFxSet);
 * пресет загального банку v5 — варіантом (7029, 7030), записи EG-IPT v4 — як були (5029, 5030), усе в тих самих файлах.
 * Чиста (27) і джазова (26) v5, «приглушена» (28) v3: приглушення долонею — записи цілком, без петлі. Ті самі програми,
 * що в lib/nota/instruments.ts NOTA_OVERLAYS; набір доповнень «Гітари» з v4 і v2 поступається їм (overlays.ts mergeOverlays).
 */
const GUITAR_FILES: [string, number[]][] = [
  ["nota-guitar-overdrive-v6.sf3", [29, 5029, 7029]],
  ["nota-guitar-distortion-v6.sf3", [30, 5030, 7030]],
  ["nota-guitar-clean-v5.sf3", [27]],
  ["nota-guitar-jazz-v5.sf3", [26]],
  ["nota-guitar-muted-v3.sf3", [28]],
  // Бас пальцями v6 (15.12): звичайний звук — «Thunderbird», попередній AB-95 — варіантом 5033.
  ["nota-bass-finger-v6.sf3", [33, 5033]],
]
/**
 * Ударні (26.12, власник: «ударные… (все инструменты)»): набори версії 2 — клавіші, яких записана установка не має
 * (оплески, бубон, коровий дзвоник, трикутник, шейкери, бонги, конги, агого, гуїро, клавес, коробочка — нею клацає й
 * метроном, — палички, сплеш), тепер справжні записи, а не загальний банк; оркестровий набір — ще й зі справжніми
 * литаврами. Литаври v4 — три сили удару й повтори; дерев'яна коробочка — записи (попередній звук — 1115).
 * Ключ набору — 128000 + програма набору (lib/nota/instruments.ts kitOverlayProgram). Набір доповнень «Ударні» з v1
 * поступається їм (overlays.ts mergeOverlays); попередні набори загального банку (64, 65) — ті самі файли, що в ньому.
 */
const DRUM_FILES: [string, number[]][] = [
  ["nota-drums-pearl-v2.sf3", [128000]],
  ["nota-drums-zeppelin-v2.sf3", [128008]],
  ["nota-drums-muldjord-v2.sf3", [128016]],
  ["nota-drums-bop-v2.sf3", [128032]],
  ["nota-drums-rods-v2.sf3", [128040]],
  ["nota-drums-hand-v2.sf3", [128060]],
  ["nota-drums-orchestra-v2.sf3", [128048]],
  ["nota-drums-legacy-v1.sf3", [128064]],
  ["nota-drums-legacy-orch-v1.sf3", [128065]],
  ["nota-timpani-v4.sf3", [47]],
  ["nota-woodblock-v1.sf3", [115]],
  ["nota-legacy-perc-v1.sf3", [1115]],
]
/**
 * Роялі, піаніно й арфа (26.12, власник: «фортепиано, рояль, пианино и другие (все инструменты)»): записи тих самих
 * інструментів цілком — нота звучить, скільки звучала струна (у v2 кожну вкорочено до 6 с), рояль Salamander — 9 шарів
 * сили удару (було 5), «світле фортепіано» — ті самі ноти, вдарені сильніше (був еквалайзер), піаніно — Knight, 45
 * записаних нот (було Yamaha, 14), арфа — дві сили щипка (була одна). Попередні записи v2 — варіантами в тих самих
 * файлах: 7000, 7001, 5000 (піаніно Yamaha), 6000 (Kawai), 7046. Набори доповнень із v2 поступаються їм
 * (overlays.ts mergeOverlays); «світле фортепіано» переїхало з власного файла у файл рояля — RENAMED_FILES.
 * tools/sound/real/build-keys.sh.
 */
const KEYS_FILES: [string, number[]][] = [
  ["nota-piano-v3.sf3", [0, 1, 7000, 7001]],
  ["nota-piano-upright-v3.sf3", [2000, 5000]],
  ["nota-piano-kawai-v3.sf3", [3000, 6000]],
  ["nota-harp-v3.sf3", [46, 7046]],
]
/**
 * Вібрафон, дзвіночки й дзвони (27.12, той самий запит — «все инструменты»): кожна пластина вібрафона (42) і дзвіночків
 * (41) — своїм записом University of Iowa MIS, дзвони — 11 труб VCSL; дві сили удару, нота тане сама (раніше — 11, 6 і
 * 4 записи, обрізані на 2,5–6 с). Попередні записи v1 — варіантами в тих самих файлах: 7011, 8011, 7009, 7014.
 * tools/sound/real/mallets.py, build-keys.sh.
 */
const MALLET_FILES: [string, number[]][] = [
  ["nota-vibraphone-v2.sf3", [11, 2011, 3011, 7011, 8011]],
  ["nota-glockenspiel-v2.sf3", [9, 7009]],
  ["nota-bells-v2.sf3", [14, 7014]],
]
const RENAMED_FILES: Record<string, string> = { "nota-piano-bright": "nota-piano" }
const BUNDLED_OVERLAYS: { program: number; url: string }[] = [
  { program: 72, url: "/soundfonts/nota-piccolo-v1.sf3" },
  { program: 1072, url: "/soundfonts/nota-piccolo-v1.sf3" },
  ...[...IOWA_FILES, VOICE_FILE, ...CHOIR_FILES, ...GUITAR_FILES, ...KEYS_FILES, ...MALLET_FILES, ...DRUM_FILES].flatMap(([file, programs]) => programs.map((program) => ({ program, url: `/soundfonts/${file}` }))),
]


/**
 * Ті самі вбудовані інструменти — і у вікні «Доповнення» (власник 15.12: «если были использованы живые инструменты,
 * то их не видно в дополнениях»): вони вже в програмі, тож ні встановлювати, ні видаляти.
 */
/**
 * Живі ноти (26.12, власник: «Встраивай»; lib/nota/live): пакети записів живих виконань — у теці live програми
 * (scripts/assets.mjs кладе ті, що є, і пише їхній перелік). Назви — як у lib/nota/live/packs.ts LIVE_PACKS.
 */
const livePackFile = (inst: string): string => `nota-live-${inst}-v1.nlp`
const LIVE_PACK_FILES = ["violin", "viola", "cello", "doublebass", "flute", "oboe", "englishhorn", "clarinet", "bassclarinet", "bassoon", "saxalto", "saxbaritone", "horn", "trumpet", "trombone", "tuba"].map(livePackFile)
/** Живий спів: хор (Choral Singing Dataset) і сольні голоси (VocalSet). */
const LIVE_VOICE_FILES = ["choir", "voicefemale", "voicemale"].map(livePackFile)

const BUNDLED_SOUNDS: { id: string; title: string; purpose: string; files: string[]; dir?: string }[] = [
  {
    id: "live-notes",
    title: "Жива гра: скрипка, альт, віолончель, контрабас, флейта, гобой, англійський ріжок, кларнет, бас-кларнет, фагот, саксофони альт і баритон, валторна, труба, тромбон, туба",
    purpose:
      "Партії цих інструментів складаються з нот, які зіграли живі музиканти у справжніх виконаннях: із їхніми переходами від ноти до ноти, подихом, вібрато й шумами інструмента. Нічого не синтезується й не домальовується — звучать самі записи (URMP, Університет Рочестера; ChoraleBricks, International Audio Laboratories Erlangen). Уже в самій програмі — встановлювати не треба. Попередній звук кожного інструмента лишився вибором у списку («окремі ноти»).",
    files: LIVE_PACK_FILES,
    dir: "live",
  },
  {
    id: "live-voices",
    title: "Живий спів: хор (мішаний, жіночий, чоловічий) і голос (соло)",
    purpose:
      "Партії складаються з нот, які проспівали живі люди. Хор — справжній хор, по четверо співаків на партію (Choral Singing Dataset): із подихом, переходами від ноти до ноти й складами тих творів, які він співав. Голос (соло) — сопрано й тенор набору VocalSet, спів на «а». Нічого не синтезується — звучать самі записи. Уже в самій програмі — встановлювати не треба. Попередній звук лишився вибором у списку («окремі ноти»).",
    files: LIVE_VOICE_FILES,
    dir: "live",
  },
  {
    id: "iowa-orchestra",
    title: "Оркестр, окремі ноти: скрипка, альт, віолончель, контрабас, флейта, гобой, англійський ріжок, кларнет, бас-кларнет, труба, тромбон, туба",
    purpose:
      "Записи окремих нот — ними звучать прийоми гри (піцикато, тремоло, флажолети), проба ноти при введенні й вибір «окремі ноти» у списку. Смичкові — довгі записи окремих нот TinySOL (IRCAM): кожна клавіша, три сили звуку, живе вібрато музиканта; піцикато й контрабас щипком — записи University of Iowa: кожна нота, три сили щипка, струна тане сама. Гобой, кларнет, бас-кларнет, труба й тромбон — записи University of Iowa (MIS): кожна нота окремо, три сили звуку. Флейта й туба — записи VS Chamber Orchestra 2, англійський ріжок — Sonatina Symphonic Orchestra. Уже в самій програмі — встановлювати не треба. Попередній звук кожного інструмента лишився вибором у списку («попередній запис», «записи Айови», «загальний банк»).",
    files: IOWA_FILES.map(([file]) => file),
  },
  {
    id: "voice",
    title: "Голос (соло): окремі ноти",
    purpose:
      "Записи окремих нот співаків VocalSet: спів на «а» з природним вібрато, тихо й голосно, — як звучав сольний голос до живого співу; у списку інструментів — «окремі ноти». Уже в самій програмі — встановлювати не треба.",
    files: [VOICE_FILE[0]],
  },
  {
    id: "choir-sections",
    title: "Хор: окремі ноти",
    purpose:
      "Записи окремих нот хорових груп (Sonatina Symphonic Orchestra), а низ альтів і верх тенорів — партії живого хору (Choral Singing Dataset): як звучав хор до живого співу; у списку інструментів — «окремі ноти» й «попередній запис v2». Уже в самій програмі — встановлювати не треба.",
    files: CHOIR_FILES.map(([file]) => file),
  },
  {
    id: "guitars-bass",
    title: "Електрогітари (чиста, джазова, приглушена, овердрайв, дисторшн) і бас-гітара (пальцями)",
    purpose:
      "Овердрайв і дисторшн — ноти, зіграні на гітарі через справжні педалі Boss BD-2 і ProCo RAT 2 (записи EGFxSet): кожен лад кожної струни. Чиста, джазова й приглушена гітари, приглушення долонею та флажолети — записи EG-IPT, як їх зіграно. Бас пальцями — записи баса «Thunderbird» (Black And Blue Basses). Уже в самій програмі — встановлювати не треба. Попередній звук лишився вибором у списку («загальний банк», «попередній запис v4», «v5»).",
    files: GUITAR_FILES.map(([file]) => file),
  },
  {
    id: "pianos-harp",
    title: "Рояль, світле фортепіано, рояль Kawai, піаніно й арфа",
    purpose:
      "Записи справжніх інструментів цілком: нота звучить, скільки звучала струна, — без петель, еквалайзера й обрізання. Рояль — Yamaha C5 (Salamander Grand Piano), дев'ять сил удару; світле фортепіано — ті самі ноти, вдарені сильніше; рояль Kawai, піаніно Knight і концертна арфа — записи Versilian Community Sample Library. Уже в самій програмі — встановлювати не треба. Попередній звук лишився вибором у списку («попередній запис v2»).",
    files: KEYS_FILES.map(([file]) => file),
  },
  {
    id: "mallets",
    title: "Вібрафон, дзвіночки й дзвони",
    purpose:
      "Кожна пластина вібрафона й дзвіночків — своїм записом (University of Iowa), дзвони — записи Versilian Community Sample Library; дві сили удару, нота тане сама, як на справжньому інструменті. Уже в самій програмі — встановлювати не треба. Попередній звук лишився вибором у списку («попередній запис v1»).",
    files: MALLET_FILES.map(([file]) => file),
  },
  {
    id: "drums",
    title: "Ударні: установки, ручна перкусія, оркестрові ударні, литаври, дерев'яна коробочка",
    purpose:
      "Записи справжніх інструментів: установки AVL Drumkits і MuldjordKit, перкусія, оркестрові ударні, литаври й коробочка — Versilian Community Sample Library. Оплески, бубон, трикутник, шейкери, бонги, конги, клавес, коробочка метронома тепер теж записи, а не синтезатор; повтори того самого удару чергуються. Із загального банку лишились тільки клавіші, яким вільного запису немає (тимбалес, куїка, кастаньєти, сурдо, електронні клацання). Уже в самій програмі — встановлювати не треба.",
    files: DRUM_FILES.map(([file]) => file),
  },
  {
    id: "piccolo",
    title: "Флейта-пікколо",
    purpose: "Живий запис (VSCO 2 CE). Уже в самій програмі — встановлювати не треба: третя флейта бере пікколо за словом «Piccolo» над нотами.",
    files: ["nota-piccolo-v1.sf3"],
  },
]

async function bundledSounds(): Promise<AddonView[]> {
  return Promise.all(
    BUNDLED_SOUNDS.map(async (b) => {
      const sizes = await Promise.all(
        b.files.map((f) =>
          stat(join(RENDERER, b.dir ?? "soundfonts", f))
            .then((x) => x.size)
            .catch(() => 0),
        ),
      )
      const size = sizes.reduce((a, x) => a + x, 0)
      return { id: `builtin:${b.id}`, kind: "sounds" as const, title: b.title, purpose: b.purpose, download: 0, disk: size, installed: true, installedDisk: size, update: false, available: false, builtin: true }
    }),
  )
}

function registerProtocol() {
  protocol.handle("app", async (req) => {
    const url = new URL(req.url)
    if (url.host !== "nota") return new Response("Not found", { status: 404 })
    let p = decodeURIComponent(url.pathname)
    if (p.startsWith("/__print/")) {
      const html = printPages.get(p.slice("/__print/".length))
      return html ? new Response(html, { headers: { "content-type": MIME[".html"] } }) : new Response("Gone", { status: 404 })
    }
    if (p === "/" || p === "") p = "/index.html"
    // Звуки: список живих інструментів — із самої програми й зі встановлених доповнень (для однієї програми — новіший
    // запис, mergeOverlays); файли — спершу з доповнень (у вбудованих і встановлених назви файлів різні: -vN).
    if (p === "/soundfonts/overlays.json") {
      return Response.json(mergeOverlays(installedOverlays(), BUNDLED_OVERLAYS, RENAMED_FILES), { headers: { "cache-control": "no-cache" } })
    }
    if (p.startsWith("/soundfonts/")) {
      const extra = addonSoundFile(p.slice("/soundfonts/".length))
      if (extra) return new Response(new Uint8Array(await readFile(extra)), { headers: { "content-type": "application/octet-stream", "cache-control": "no-cache" } })
    }
    const file = resolve(RENDERER, `.${p}`)
    if (!file.startsWith(RENDERER + sep)) return new Response("Forbidden", { status: 403 })
    try {
      const body = await readFile(file)
      return new Response(new Uint8Array(body), {
        headers: { "content-type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-cache" },
      })
    } catch {
      return new Response("Not found", { status: 404 })
    }
  })
}

// ── Зв'язок зі сторінкою ────────────────────────────────────────────────────

function registerIpc() {
  ipcMain.handle(CH.boot, (e) => docOf(e.sender).boot)

  ipcMain.handle(CH.open, async (e) => {
    const d = docOf(e.sender)
    const paths = await showOpenDialog(d)
    return paths.length ? openPaths(paths, d) : null
  })

  ipcMain.handle(CH.openPath, async (e, path: unknown) => {
    const d = docOf(e.sender)
    if (typeof path !== "string" || !path) return null
    return openPaths([path], d)
  })

  ipcMain.on(CH.adopt, (e, path: unknown) => {
    const d = docs.get(e.sender.id)
    if (!d) return
    d.path = typeof path === "string" && path ? path : null
    if (d.path) d.empty = false
    updateTitle(d)
  })

  ipcMain.on(CH.newDocument, (e) => newDocument(docs.get(e.sender.id)))

  ipcMain.handle(CH.save, async (e, req: SaveRequest) => {
    const d = docOf(e.sender)
    let target = !req.as && d.path && extname(d.path).toLowerCase() === ".nota" ? d.path : null
    if (!target) {
      const base = d.path ? basename(d.path, extname(d.path)) : safeName(req.title)
      const r = await dialog.showSaveDialog(d.win, {
        title: req.as ? t("Зберегти як") : t("Зберегти ноти"),
        defaultPath: join(defaultDir(d), `${base}.nota`),
        filters: [{ name: t("Ноти Nota"), extensions: ["nota"] }],
      })
      if (r.canceled || !r.filePath) {
        d.closeAfterSave = false
        quitting = false
        return null
      }
      target = extname(r.filePath).toLowerCase() === ".nota" ? r.filePath : `${r.filePath}.nota`
    }
    try {
      await writeFileSafe(target, req.text)
    } catch (err) {
      d.closeAfterSave = false
      quitting = false
      throw new Error(t("Не вдалося записати файл: {a}", { a: (err as Error).message }))
    }
    d.path = target
    d.dirty = false
    d.empty = false
    remember(target)
    updateTitle(d)
    await clearRecovery(d)
    if (d.closeAfterSave) {
      d.closing = true
      setImmediate(() => !d.win.isDestroyed() && d.win.close())
    }
    return { name: basename(target), path: target }
  })

  ipcMain.handle(CH.export, async (e, req: ExportRequest) => {
    const d = docOf(e.sender)
    const ext = { musicxml: "musicxml", mxl: "mxl", midi: "mid", wav: "wav", mp3: "mp3" }[req.kind]
    const filter = { musicxml: "MusicXML", mxl: t("MusicXML стиснутий (.mxl)"), midi: "MIDI", wav: t("Звук WAV"), mp3: t("Звук MP3") }[req.kind]
    if (!ext) return null
    const audio = req.kind === "wav" || req.kind === "mp3"
    const r = await dialog.showSaveDialog(d.win, {
      title: audio ? t("Зберегти звукову доріжку") : t("Зберегти для інших програм"),
      defaultPath: join(defaultDir(d), `${safeName(req.name)}.${ext}`),
      filters: [{ name: filter, extensions: [ext] }],
    })
    if (r.canceled || !r.filePath) return null
    await writeFileSafe(r.filePath, typeof req.data === "string" ? req.data : new Uint8Array(req.data))
    settings.lastDir = dirname(r.filePath)
    void saveSettings(settings)
    return r.filePath
  })

  ipcMain.handle(CH.print, (e, req: PrintRequest) => printOrPdf(docOf(e.sender), req))

  ipcMain.on(CH.state, (e, s: DocStatePayload) => {
    const d = docs.get(e.sender.id)
    if (!d) return
    d.dirty = !!s.dirty
    d.title = String(s.title ?? "")
    d.empty = !!s.empty && !d.path
    updateTitle(d)
    // Позначка в меню — за вікном (режим спільний для всіх вікон: сторінки звіряють його через сховище).
    const touch = !!s.touch
    if (d.touch !== touch) {
      d.touch = touch
      buildMenu()
    }
  })

  ipcMain.on(CH.autosave, (e, text: unknown) => {
    const d = docs.get(e.sender.id)
    if (!d || d.closing) return
    if (typeof text === "string" && text) void writeRecovery(d, text)
    else void clearRecovery(d)
  })

  ipcMain.on(CH.textFocus, (e, on: unknown) => {
    const d = docs.get(e.sender.id)
    if (d) d.textFocus = !!on
  })

  ipcMain.on(CH.external, (_e, url: unknown) => {
    if (typeof url === "string" && /^https?:\/\//.test(url)) void shell.openExternal(url)
  })

  // ── Доповнення ──
  ipcMain.handle(CH.addonsList, async () => {
    const list = await listAddons(SITE)
    return { ...list, addons: [...list.addons, ...(await bundledSounds())] }
  })
  ipcMain.handle(CH.addonsInstall, async (e, ids: unknown) => {
    const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []
    const results: AddonResult[] = []
    addonsAbort = new AbortController()
    const signal = addonsAbort.signal
    try {
      for (const id of list) {
        if (signal.aborted) {
          results.push({ id, error: t("Скасовано") })
          continue
        }
        try {
          await installAddon(SITE, id, (share) => {
            if (!e.sender.isDestroyed()) e.sender.send(CH.addonsProgress, { id, share })
            progress(share)
          }, signal)
          results.push({ id })
        } catch (err) {
          results.push({ id, error: signal.aborted ? t("Скасовано") : (err as Error).message })
        }
      }
    } finally {
      addonsAbort = null
      progress(-1)
      addonsChanged()
    }
    return results
  })
  ipcMain.handle(CH.addonsRemove, async (_e, id: unknown) => {
    if (typeof id !== "string") return
    await removeAddon(id)
    addonsChanged()
  })
  ipcMain.on(CH.addonsCancel, () => addonsAbort?.abort())
  ipcMain.on(CH.addonsSeen, (_e, ids: unknown) => {
    if (Array.isArray(ids)) void markKnown(ids.filter((x): x is string => typeof x === "string"))
  })

  // ── Розпізнавання PDF і фото ──
  ipcMain.handle(CH.recognize, async (e, req: { name?: unknown; data?: unknown; lang?: unknown; dpi?: unknown }): Promise<RecognizeReply> => {
    const d = docOf(e.sender)
    const name = typeof req?.name === "string" ? req.name : "score.pdf"
    if (!(req?.data instanceof Uint8Array)) throw new Error("немає файлу")
    // PDF, набраний у нотній програмі (так набрано ноти сайту церкви), спершу читається точно — за самим набором, без
    // інтернету й доповнень (scan.ts). Скан, фото чи PDF, якого сканер не знає, — далі звичайним розпізнаванням.
    if (!req.dpi && extname(name).toLowerCase() === ".pdf" && settings.exactPdf !== false && exactReady()) {
      const exact = await readExact(name, req.data).catch((err: Error) => {
        debug("точне читання не вдалося:", err.message)
        return null
      })
      // Приоритеты владельца (lib/nota/scan/triage.ts): 1 — ноты и их «грамматика», 2 — вид и место нот, 3 — надписи и
      // знаки игры. Если с нотами и их видом всё сошлось, а не вошли лишь надписи и знаки игры, ноты открываются сразу, а
      // перечень пропущенного (с замечаниями) показывается после открытия; на распознавание по картинке такой файл не идёт.
      if (exact?.nota && exact.bars > 0 && !exact.noteIssues.length) return { nota: exact.nota, skipped: exact.skipped }
      // Прочитано, но у нот и их вида есть замечания сканера: людині видно, что саме, — і вибір за нею. Багато знаків нот
      // без місця — це PDF не з нашого набору (інший нотний шрифт): тоді мовчки — звичайним розпізнаванням.
      if (exact?.nota && exact.bars > 0 && exact.leftNotes <= 20 && exact.noteProblems <= 12) {
        const list = exact.noteIssues.slice(0, 6).map((p) => `• ${p}`)
        if (exact.noteIssues.length > 6) list.push(t("…і ще {a}", { a: exact.noteIssues.length - 6 }))
        if (exact.skipped.length) list.push(t("• пропущено надписів і знаків гри: {a} (покажу після відкриття)", { a: exact.skipped.length }))
        const r = await dialog.showMessageBox(d.win, {
          type: "question",
          buttons: [t("Відкрити прочитане"), t("Розпізнати звичайним способом"), t("Скасувати")],
          defaultId: 0,
          cancelId: 2,
          noLink: true,
          message: t("Ноти «{a}» прочитано з набору PDF, але є місця для перевірки", { a: name }),
          detail: `${t("Сканер прочитав ноти за самим набором PDF і просить перевірити ці місця (зауваження — мовою сканера):")}\n\n${list.join("\n")}`,
        })
        if (r.response === 0) return { nota: exact.nota, remarks: exact.noteIssues, skipped: exact.skipped }
        if (r.response === 2) return { cancelled: true }
      }
    }
    const mod = recognitionModule()
    if (mod) {
      // Слова читаємо мовою програми (сторінка передає ту саму): мова твору невідома.
      const textLang = typeof req.lang === "string" && /^(uk|ru|en)$/.test(req.lang) ? req.lang : lang
      const dpi = typeof req.dpi === "number" && req.dpi >= 150 && req.dpi <= 400 ? req.dpi : undefined
      const r = await recognizeLocal(mod, name, req.data, textLang, dpi, (sheet, total, eta) => {
        if (!e.sender.isDestroyed()) e.sender.send(CH.recognizeProgress, { sheet, total, eta })
      })
      if (r.textSkipped)
        void dialog.showMessageBox(d.win, {
          type: "info",
          message: t("Ноти розпізнано без слів"),
          detail: t("На цьому комп'ютері не запрацювало розпізнавання тексту, тож слова під нотами пропущено. Слова можна вписати в редакторі або розпізнати файл на сайті церкви — у нотному редакторі baptist.com.ua (потрібен інтернет)."),
        })
      // Текстовий шар — лише за першим разом (удруге, з 400 dpi, файл той самий).
      return { mxl: r.mxl, original: dpi ? undefined : await pdfTextLayer(name, req.data), skippedPages: r.skipped, large: r.large, chunks: r.chunks, tempos: r.tempos, words: r.words }
    }
    if (settings.recognizeViaSite) return { via: "site" }
    // Старший за macOS 15 Mac: доповнення тут не працює — лише сайт, без пропозиції завантажити.
    // Уперше пояснюємо, чому через сайт (і що там розпізнається все — ноти й слова).
    if (!localOmrSupported()) {
      if (!settings.oldMacOmrNotice) {
        const r = await dialog.showMessageBox(d.win, {
          type: "info",
          buttons: [t("Розпізнати через сайт"), t("Скасувати")],
          defaultId: 0,
          cancelId: 1,
          noLink: true,
          message: t("PDF і фото розпізнає сайт церкви"),
          detail: t("Розпізнавання просто на комп'ютері працює з macOS 15. Зате на сайті все працює повністю — ноти й слова під ними; потрібен лише інтернет."),
        })
        settings.oldMacOmrNotice = true
        void saveSettings(settings)
        if (r.response === 1) return { cancelled: true }
      }
      return { via: "site" }
    }
    const r = await dialog.showMessageBox(d.win, {
      type: "question",
      buttons: [t("Розпізнати через сайт"), t("Завантажити доповнення…"), t("Скасувати")],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
      message: t("Як розпізнати «{a}»?", { a: name }),
      detail: t("Через сайт церкви — потрібен інтернет, файл розпізнає сервер. Або завантажте доповнення «Розпізнавання без інтернету» — тоді PDF і фото розпізнаються просто на цьому комп'ютері."),
      checkboxLabel: t("Завжди через сайт, більше не питати"),
    })
    if (r.response === 0) {
      if (r.checkboxChecked) {
        settings.recognizeViaSite = true
        void saveSettings(settings)
      }
      return { via: "site" }
    }
    if (r.response === 1) d.win.webContents.send(CH.addonsShow)
    return { cancelled: true }
  })
  ipcMain.on(CH.recognizeCancel, () => cancelLocal())
}

let addonsAbort: AbortController | null = null

/** Набори звуків змінилися — кожне вікно оновить список живих інструментів. */
function addonsChanged() {
  for (const d of docs.values()) if (!d.win.isDestroyed()) d.win.webContents.send(CH.addonsChanged)
}

/** Показати вікно «Доповнення» (у вікні, що зараз попереду, або в новому). */
function showAddons() {
  const d = focusedDoc() ?? createWindow()
  reveal(d.win)
  if (d.win.webContents.isLoading()) d.boot.showAddons = true
  else d.win.webContents.send(CH.addonsShow)
}

// ── Меню ────────────────────────────────────────────────────────────────────

function send(cmd: string) {
  const d = focusedDoc()
  if (d) d.win.webContents.send(CH.command, cmd)
}

/** Правка: у текстовому полі — з текстом, інакше — з нотами. */
function textOr(cmd: string, native: (wc: WebContents) => void) {
  return () => {
    const d = focusedDoc()
    if (!d) return
    if (d.textFocus) native(d.win.webContents)
    else d.win.webContents.send(CH.command, cmd)
  }
}

function setLanguage(next: Lang) {
  lang = next
  t = translator(next)
  settings.lang = next
  void saveSettings(settings)
  for (const d of docs.values()) {
    d.boot.lang = next
    d.win.webContents.send(CH.language, next)
    updateTitle(d)
  }
  buildMenu()
}

function showAbout() {
  const d = focusedDoc()
  const options: Electron.MessageBoxOptions = {
    type: "info",
    title: t("Про програму Nota"),
    message: `Nota ${app.getVersion()}`,
    detail: [
      t("Нотний редактор церкви «Відродження» (Дніпро): ноти зі словами, звук кожної партії, MusicXML, MIDI і PDF."),
      "",
      t("Всередині — вільні програми й звуки:"),
      "Verovio (LGPL-3.0), SpessaSynth (Apache-2.0), GeneralUser GS (S. Christian Collins), Tinos (SIL OFL 1.1), Electron (MIT).",
      "",
      SITE,
    ].join("\n"),
    buttons: ["OK", t("Сайт церкви")],
    noLink: true,
  }
  void (d ? dialog.showMessageBox(d.win, options) : dialog.showMessageBox(options)).then((r) => {
    if (r.response === 1) void shell.openExternal(SITE)
  })
}

function sitePage(path: string): string {
  return `${SITE}${lang === "uk" ? "" : `/${lang}`}${path}`
}

function buildMenu() {
  const hasDoc = docs.size > 0
  const recent: MenuItemConstructorOptions[] = settings.recent.length
    ? [
        ...settings.recent.map((p) => ({
          label: basename(p),
          sublabel: dirname(p),
          click: () => {
            const d = focusedDoc()
            void openPaths([p], d).then((f) => {
              if (f && d && !d.win.isDestroyed()) d.win.webContents.send(CH.openFile, f)
            })
          },
        })),
        { type: "separator" as const },
        {
          label: t("Очистити список"),
          click: () => {
            settings.recent = []
            app.clearRecentDocuments()
            void saveSettings(settings)
            buildMenu()
          },
        },
      ]
    : [{ label: t("Порожньо"), enabled: false }]

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: "Nota",
            submenu: [
              { label: t("Про програму Nota"), click: showAbout },
              { label: t("Перевірити оновлення…"), click: () => void checkUpdates(true) },
              { type: "separator" },
              { role: "services", label: t("Служби") },
              { type: "separator" },
              { role: "hide", label: t("Сховати Nota") },
              { role: "hideOthers", label: t("Сховати інші") },
              { role: "unhide", label: t("Показати всі") },
              { type: "separator" },
              { role: "quit", label: t("Вийти з Nota") },
            ],
          } as MenuItemConstructorOptions,
        ]
      : []),
    {
      label: t("Файл"),
      submenu: [
        { label: t("Нові ноти…"), accelerator: "CmdOrCtrl+N", click: () => newDocument(focusedDoc()) },
        {
          label: t("Відкрити…"),
          accelerator: "CmdOrCtrl+O",
          click: () => {
            const d = focusedDoc()
            if (d) send("open")
            else void showOpenDialog().then((paths) => openPaths(paths))
          },
        },
        { label: t("Недавні"), submenu: recent },
        { type: "separator" },
        { label: t("Доповнення…"), click: showAddons },
        {
          label: t("Розпізнавання PDF і фото"),
          submenu: [
            {
              // PDF, набраний у нотній програмі, — за самим набором (scan.ts): ноти точно, без інтернету.
              label: t("Спершу читати PDF за набором (точно)"),
              type: "checkbox",
              checked: settings.exactPdf !== false,
              click: (item) => {
                settings.exactPdf = item.checked
                void saveSettings(settings)
              },
            },
            {
              // Знімає й «Завжди через сайт, більше не питати» з вікна вибору.
              label: t("Скани й фото — завжди через сайт"),
              type: "checkbox",
              checked: !!settings.recognizeViaSite,
              click: (item) => {
                settings.recognizeViaSite = item.checked
                void saveSettings(settings)
              },
            },
          ],
        },
        { type: "separator" },
        { label: t("Зберегти"), accelerator: "CmdOrCtrl+S", enabled: hasDoc, click: () => send("save") },
        { label: t("Зберегти як…"), accelerator: "Shift+CmdOrCtrl+S", enabled: hasDoc, click: () => send("save-as") },
        {
          label: t("Для інших програм"),
          enabled: hasDoc,
          submenu: [
            { label: t("MusicXML (MuseScore, Finale, Sibelius)…"), click: () => send("export-musicxml") },
            { label: t("MusicXML стиснутий (.mxl)…"), click: () => send("export-mxl") },
            { label: t("MIDI…"), click: () => send("export-midi") },
          ],
        },
        {
          // Звук рахує сама сторінка (той самий синтезатор, що грає), тож
          // беруться поточні темп, тональність, партії й інструменти.
          label: t("Звукова доріжка"),
          enabled: hasDoc,
          submenu: [
            { label: t("WAV (без стиснення)…"), click: () => send("export-wav") },
            { label: t("MP3…"), click: () => send("export-mp3") },
          ],
        },
        { label: t("Зберегти PDF…"), enabled: hasDoc, click: () => send("export-pdf") },
        { type: "separator" },
        { label: t("Друк…"), accelerator: "CmdOrCtrl+P", enabled: hasDoc, click: () => send("print") },
        { type: "separator" },
        { role: "close", label: t("Закрити вікно") },
        ...(isMac ? [] : [{ type: "separator" } as MenuItemConstructorOptions, { role: "quit", label: t("Вийти") } as MenuItemConstructorOptions]),
      ],
    },
    {
      label: t("Правка"),
      submenu: [
        { label: t("Відмінити"), accelerator: "CmdOrCtrl+Z", click: textOr("undo", (wc) => wc.undo()) },
        { label: t("Повторити"), accelerator: isMac ? "Shift+Cmd+Z" : "Ctrl+Y", click: textOr("redo", (wc) => wc.redo()) },
        { type: "separator" },
        { label: t("Вирізати"), accelerator: "CmdOrCtrl+X", click: textOr("cut", (wc) => wc.cut()) },
        { label: t("Копіювати"), accelerator: "CmdOrCtrl+C", click: textOr("copy", (wc) => wc.copy()) },
        { label: t("Вставити"), accelerator: "CmdOrCtrl+V", click: textOr("paste", (wc) => wc.paste()) },
        { label: t("Виділити все"), accelerator: "CmdOrCtrl+A", click: textOr("select-all", (wc) => wc.selectAll()) },
        { type: "separator" },
        { label: t("Слова куплетів…"), enabled: hasDoc, click: () => send("verses") },
      ],
    },
    {
      label: t("Перегляд"),
      submenu: [
        { label: t("Крупніше"), accelerator: "CmdOrCtrl+=", click: () => send("zoom-in") },
        { label: t("Дрібніше"), accelerator: "CmdOrCtrl+-", click: () => send("zoom-out") },
        { label: t("Звичайний розмір"), accelerator: "CmdOrCtrl+0", click: () => send("zoom-reset") },
        { type: "separator" },
        { label: t("Клавіатура фортепіано"), click: () => send("piano") },
        { label: t("Інструменти й налаштування"), click: () => send("sound") },
        {
          // Власник 29.11: «нужна поддержка сенсорных экранов». Сам — коли екран сенсорний; тут — вимикач.
          label: t("Сенсорний екран"),
          type: "checkbox",
          checked: [...docs.values()].some((x) => x.touch),
          enabled: hasDoc,
          click: () => send("touch"),
        },
        { role: "togglefullscreen", label: t("На весь екран") },
        { type: "separator" },
        {
          // Вихід на випадок, якщо вікно порожнє: у деяких віртуальних машин і
          // зі старими драйверами малювати через відеокарту не виходить, і
          // всередині вікна нічого немає. Один щиглик — і програма
          // перезапускається без відеокарти.
          label: t("Малювати без відеокарти"),
          type: "checkbox",
          checked: !!settings.softwareRendering,
          click: () => void toggleSoftwareRendering(),
        },
        { type: "separator" },
        {
          label: t("Мова / Language"),
          submenu: (["uk", "ru", "en"] as Lang[]).map((l) => ({
            label: { uk: "Українська", ru: "Русский", en: "English" }[l],
            type: "radio" as const,
            checked: lang === l,
            click: () => setLanguage(l),
          })),
        },
        ...(!app.isPackaged ? [{ type: "separator" } as MenuItemConstructorOptions, { role: "toggleDevTools" } as MenuItemConstructorOptions] : []),
      ],
    },
    {
      label: t("Звук"),
      submenu: [
        { label: t("Грати / пауза"), ...(isMac ? {} : { accelerator: "Space", registerAccelerator: false }), enabled: hasDoc, click: () => send("play") },
        { label: t("Стоп"), enabled: hasDoc, click: () => send("stop") },
      ],
    },
    ...(isMac ? [{ role: "windowMenu", label: t("Вікно") } as MenuItemConstructorOptions] : []),
    {
      role: "help",
      label: t("Довідка"),
      submenu: [
        // Власник 26.11: «в программу сделать справку с ссылками на видеоматериалы» — вікно з мініатюрами уроків і
        // посібником (components/nota/lessons-guide.tsx); кожен урок відкривається своєю сторінкою на сайті.
        { label: t("Відеоуроки й посібник…"), enabled: hasDoc, click: () => send("lessons") },
        { label: t("Знаки в нотах — коротка нотна грамота"), enabled: hasDoc, click: () => send("guide") },
        { label: t("Уроки й посібник на сайті"), click: () => void shell.openExternal(sitePage("/notes/guide")) },
        { type: "separator" },
        { label: t("Що таке формат Nota"), click: () => void shell.openExternal(sitePage("/notes/nota-format")) },
        { label: t("Ноти на сайті церкви"), click: () => void shell.openExternal(sitePage("/notes")) },
        { label: t("Сайт церкви"), click: () => void shell.openExternal(sitePage("/")) },
        ...(isMac
          ? []
          : [
              { type: "separator" } as MenuItemConstructorOptions,
              { label: t("Перевірити оновлення…"), click: () => void checkUpdates(true) },
              { label: t("Про програму Nota"), click: showAbout },
            ]),
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ── Оновлення ───────────────────────────────────────────────────────────────

let updating = false

/** Хід завантаження — на значку в доку / панелі задач. */
function progress(share: number) {
  for (const d of docs.values()) if (!d.win.isDestroyed()) d.win.setProgressBar(share)
}

/**
 * Раз на добу (і з меню) питає сайт, чи є новіша версія. Є — сама качає установник і
 * пропонує перезапуститись; «Пізніше» — оновлення стане, коли програму закриють
 * (див. updater.ts). Де поставити саму не можна (Linux, запуск просто з образу) —
 * як раніше, веде на сторінку завантаження.
 */
async function checkUpdates(manual = false) {
  // Сама — лише в зібраній програмі (NOTA_UPDATE_CHECK — для перевірки незібраної) і не частіше, ніж раз на годину.
  if (!manual && (!(app.isPackaged || process.env.NOTA_UPDATE_CHECK) || !updateDue(settings, Date.now(), testGap()))) return
  const parent = () => focusedDoc()?.win
  const box = (o: Electron.MessageBoxOptions) => {
    const p = parent()
    return p ? dialog.showMessageBox(p, o) : dialog.showMessageBox(o)
  }
  if (updating || hasPending()) {
    if (manual) await box({ type: "info", message: updating ? t("Оновлення Nota вже завантажується…") : t("Оновлення вже завантажене — стане, коли закриєте Nota.") })
    return
  }
  let info: UpdateInfo
  try {
    info = await fetchLatest(SITE)
    settings.lastUpdateCheck = Date.now()
    void saveSettings(settings)
  } catch (err) {
    if (manual) await box({ type: "warning", message: t("Не вдалося перевірити оновлення"), detail: (err as Error).message })
    return
  }
  if (!newer(info.version, app.getVersion())) {
    if (manual) await box({ type: "info", message: t("У вас найновіша версія Nota ({a}).", { a: app.getVersion() }) })
    return
  }
  const page = info.page && /^https:\/\//.test(info.page) ? info.page : sitePage("/notes/desktop")
  const notes = [t("У вас версія {a}.", { a: app.getVersion() }), briefNotes(info.notes ?? "")].filter(Boolean).join("\n\n")

  const viaPkg = isMac && !!info.pkg && (!info.file || !(await canSelfInstall())) && (await installedByPkg())
  if (viaPkg) return updateWithPkg(info, notes, page, manual, box)

  if (!info.file || !(await canSelfInstall())) {
    if (!shouldAsk(settings, info.version, Date.now(), manual)) return
    const r = await box({
      type: "info",
      buttons: [t("Завантажити"), t("Пізніше"), t("Пропустити цю версію")],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
      message: t("Вийшла нова версія Nota — {a}", { a: info.version }),
      detail: [notes, isMac ? t("Щоб Nota оновлювалась сама, перенесіть її в теку «Програми».") : ""].filter(Boolean).join("\n\n"),
    })
    if (r.response === 0) void shell.openExternal(page)
    if (r.response === 1) later(info.version)
    if (r.response === 2) {
      settings.skipVersion = info.version
      void saveSettings(settings)
    }
    return
  }

  updating = true
  if (manual) void box({ type: "info", message: t("Завантажую Nota {a}…", { a: info.version }), detail: t("Коли завантажиться, Nota запропонує перезапуститись. Працювати можна далі.") })
  let installer: string
  try {
    installer = await download(info.version, info.file, progress)
  } catch (err) {
    debug("update download failed", err)
    if (manual) {
      const r = await box({
        type: "warning",
        buttons: [t("Відкрити сторінку завантаження"), t("Закрити")],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
        message: t("Не вдалося завантажити оновлення"),
        detail: (err as Error).message,
      })
      if (r.response === 0) void shell.openExternal(page)
    }
    return
  } finally {
    updating = false
    progress(-1)
  }
  installOnQuit(installer)
  const r = await box({
    type: "info",
    buttons: [t("Перезапустити зараз"), t("Пізніше")],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
    message: t("Nota {a} завантажена й готова", { a: info.version }),
    detail: [notes, t("Нова версія стане сама, щойно Nota закриється. Незбережені ноти програма запропонує зберегти.")].join("\n\n"),
  })
  if (r.response === 0) app.quit()
}

/**
 * Оновлення Nota, яку поставив установник .pkg від імені root (до 1.0.9): сама себе вона
 * не замінить. Качаємо новий .pkg (завантажене програмою не має позначки «з інтернету»,
 * тож Gatekeeper не втручається) і відкриваємо його «Інсталятором» — людина натискає
 * «Продовжити → Встановити» й вводить пароль Mac. Новий установник віддає програму
 * людині, тож наступні оновлення знову ставляться самі, без пароля.
 */
async function updateWithPkg(
  info: UpdateInfo,
  notes: string,
  page: string,
  manual: boolean,
  box: (o: Electron.MessageBoxOptions) => Promise<Electron.MessageBoxReturnValue>,
) {
  if (!shouldAsk(settings, info.version, Date.now(), manual)) return
  const ask = await box({
    type: "info",
    buttons: [t("Завантажити й встановити"), t("Пізніше"), t("Пропустити цю версію")],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
    message: t("Вийшла нова версія Nota — {a}", { a: info.version }),
    detail: [notes, t("Nota завантажить установник і відкриє його: «Продовжити» → «Встановити», пароль Mac. Далі оновлення ставитимуться самі.")].join("\n\n"),
  })
  if (ask.response === 1) later(info.version)
  if (ask.response === 2) {
    settings.skipVersion = info.version
    void saveSettings(settings)
  }
  if (ask.response !== 0) return
  updating = true
  let pkg: string
  try {
    pkg = await download(info.version, info.pkg!, progress)
  } catch (err) {
    const r = await box({
      type: "warning",
      buttons: [t("Відкрити сторінку завантаження"), t("Закрити")],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
      message: t("Не вдалося завантажити оновлення"),
      detail: (err as Error).message,
    })
    if (r.response === 0) void shell.openExternal(page)
    return
  } finally {
    updating = false
    progress(-1)
  }
  const failed = await shell.openPath(pkg)
  if (failed) {
    await box({ type: "warning", message: t("Не вдалося відкрити установник"), detail: `${failed}\n${pkg}` })
    return
  }
  // «Інсталятор» замінює Nota.app — програма має бути закрита (незбережене вона запропонує зберегти).
  app.quit()
}

/** «Пізніше» на питання про нову версію: сама програма не питає про неї ще добу. */
function later(version: string) {
  settings.laterVersion = version
  settings.laterAt = Date.now()
  void saveSettings(settings)
}

/** Перевірка незібраної програми: NOTA_UPDATE_GAP_MS — інший проміжок між перевірками (типово година). */
function testGap(): number | undefined {
  const v = Number(process.env.NOTA_UPDATE_GAP_MS)
  return !app.isPackaged && Number.isFinite(v) && v >= 0 && process.env.NOTA_UPDATE_GAP_MS !== undefined ? v : undefined
}

/** Сама перевірка: нова версія (не частіше, ніж раз на годину) і раз на добу — доповнення. */
async function periodicCheck() {
  const addons = addonsDue(settings, Date.now())
  await checkUpdates(false)
  if (!addons) return
  settings.lastAddonCheck = Date.now()
  void saveSettings(settings)
  await checkAddonNews()
}

/**
 * Раз на добу (разом з оновленням програми): чи є на сайті оновлення встановлених доповнень
 * або нові набори звуків. Є — питаємо, чи показати «Доповнення»; нічого не качаємо без згоди.
 */
async function checkAddonNews() {
  if (!app.isPackaged && !process.env.NOTA_ADDONS_CHECK) return
  const { updates, fresh } = await addonNews(SITE).catch(() => ({ updates: [], fresh: [] }))
  if (!updates.length && !fresh.length) return
  const lines = [
    ...updates.map((a) => `• ${t(a.title)} — ${t("оновлення")}`),
    ...fresh.map((a) => `• ${t(a.title)} — ${t("нове")}`),
  ]
  const parent = focusedDoc()?.win
  const o: Electron.MessageBoxOptions = {
    type: "info",
    buttons: [t("Показати"), t("Пізніше")],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
    message: updates.length ? t("Є оновлення доповнень Nota") : t("На сайті з'явилися нові доповнення"),
    detail: [...lines, "", t("Що це й скільки займає — у вікні «Доповнення». Без вашої згоди нічого не завантажується.")].join("\n"),
  }
  const r = parent ? await dialog.showMessageBox(parent, o) : await dialog.showMessageBox(o)
  if (r.response === 0) showAddons()
  else await markKnown(fresh.map((a) => a.id))
}

// ── Запуск ──────────────────────────────────────────────────────────────────

app.on("open-file", (e, path) => {
  e.preventDefault()
  if (ready) void openPaths([path])
  else pendingFiles.push(path)
})

app.on("second-instance", (_e, argv, cwd) => {
  const files = filesFromArgv(argv, cwd)
  if (files.length) void openPaths(files)
  else {
    const d = focusedDoc()
    if (d) reveal(d.win)
    else createWindow()
  }
})

app.on("before-quit", () => {
  quitting = true
  stopExact()
})

/**
 * Закрили останнє вікно — програма закривається. На macOS заведено, що
 * програма лишається в доку й без вікон, але для редактора нот це збиває з
 * пантелику: вікна немає, а значок горить, і незрозуміло, працює вона чи ні.
 * Тому виходимо скрізь однаково.
 */
app.on("window-all-closed", () => {
  app.quit()
})

app.on("activate", () => {
  if (ready && docs.size === 0) createWindow()
})

/**
 * Віртуальна машина на Windows — упізнаємо ДО готовності програми, за записом
 * BIOS у реєстрі (reg.exe, десятки мілісекунд): Parallels, VMware, VirtualBox,
 * QEMU/KVM, Xen, Hyper-V («Virtual Machine»). Там малювання через відеокарту
 * дає порожнє вікно з самою шапкою (зауваження власника), а вимкнути
 * відеокарту можна лише до старту — тож робимо це одразу, без перезапуску.
 * Серед таких машин — і збирачі GitHub (Hyper-V): самоперевірка йде тим самим шляхом.
 */
function windowsVirtualMachine(): string | null {
  if (process.platform !== "win32") return null
  try {
    const out = execFileSync("reg", ["query", "HKLM\\HARDWARE\\DESCRIPTION\\System\\BIOS"], { encoding: "utf8", timeout: 4000, windowsHide: true })
    const val = (name: string) => new RegExp(`^\\s*${name}\\s+REG_SZ\\s+(.*)$`, "mi").exec(out)?.[1]?.trim() ?? ""
    const product = val("SystemProductName")
    const all = [val("SystemManufacturer"), product, val("BIOSVendor")].join(" | ")
    if (/parallels|vmware|virtualbox|innotek|qemu|kvm|xen|bochs/i.test(all) || /^virtual machine$/i.test(product)) return all
  } catch {
    // реєстр не прочитався — звичайний шлях (сторож першого малюнка нижче)
  }
  return null
}

// Режим без відеокарти вмикається ДО готовності програми — пізніше пізно.
// Налаштування читаються тут ще раз (швидко, це маленький файл), бо основне
// читання відбувається вже після app.whenReady(). Вибір людини (галочка
// «Малювати без відеокарти», true чи false) — головніший за здогад про ВМ.
let savedSoftware: boolean | undefined
try {
  savedSoftware = (JSON.parse(readFileSync(join(app.getPath("userData"), "settings.json"), "utf8")) as Settings).softwareRendering
} catch {
  // немає налаштувань — перший запуск
}
const startedInVm = savedSoftware === undefined ? windowsVirtualMachine() : null
if (savedSoftware === true || startedInVm) {
  app.disableHardwareAcceleration()
  app.commandLine.appendSwitch("disable-gpu-compositing")
}

void app.whenReady().then(async () => {
  settings = await loadSettings()
  if (startedInVm && settings.softwareRendering === undefined) {
    debug("віртуальна машина:", startedInVm, "— малюємо без відеокарти")
    settings.softwareRendering = true
    await saveSettings(settings)
  }
  // Віртуальну відеокарту не впізнано за BIOS, але видно за кодом виробника — перезапуск без неї.
  if (await useSoftwareInVirtualMachine()) return
  lang = settings.lang ?? systemLang()
  t = translator(lang)
  await initAddons({ overlays: BUNDLED_OVERLAYS, renamed: RENAMED_FILES })
  registerProtocol()
  registerIpc()
  buildMenu()
  await mkdir(join(app.getPath("userData"), "recovery"), { recursive: true }).catch(() => {})

  // Незбережене після збою — кожне у своєму вікні.
  for (const r of await takeRecovered()) {
    const d = createWindow({ recovered: { text: r.text, path: r.path } })
    debug("recovered", basename(r.file), "→", basename(d.recovery))
    await recoveryOp(d, () => rename(r.file, d.recovery))
  }
  const files = [...pendingFiles.splice(0), ...filesFromArgv(process.argv, process.cwd())]
  if (files.length) await openPaths(files)
  if (docs.size === 0) createWindow()
  // Перший запуск після встановлення — одразу вікно «Доповнення»: що ще можна завантажити.
  if (!settings.addonsOffered) {
    const first = [...docs.values()][0]
    if (first) first.boot.showAddons = true
    settings.addonsOffered = true
    void saveSettings(settings)
  }
  ready = true
  void cleanPartial()
  // Нова версія — під час запуску (раз на годину) і кожні 3 години, поки програма відкрита (update-policy.ts);
  // доповнення й набори звуків — раз на добу.
  setTimeout(() => {
    void periodicCheck()
    setInterval(() => void periodicCheck(), Number(process.env.NOTA_UPDATE_EVERY_MS) > 0 && !app.isPackaged ? Number(process.env.NOTA_UPDATE_EVERY_MS) : UPDATE_EVERY_MS)
  }, 8000)
})
