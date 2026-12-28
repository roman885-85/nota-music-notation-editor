/**
 * Оновлення програми: сама качає новий установник із сайту, звіряє розмір і контрольну
 * суму, а ставить його, коли програма закривається (одразу — якщо людина вибрала
 * «Перезапустити зараз»), і відкриває вже нову версію.
 *
 * Без платного підпису Apple/Microsoft готові механізми оновлення (Squirrel, electron-updater
 * на Mac) не працюють, тож ставимо так само, як людина руками:
 *  - Windows — той самий установник NSIS тихо (/S) у ту саму теку; --force-run запускає Nota;
 *  - macOS — образ .dmg підключається, Nota.app копіюється на місце старої (ditto), знімається
 *    позначка карантину, образ відключається, Nota відкривається.
 * Ставить окремий маленький процес, який спершу чекає, поки Nota зовсім закриється.
 */

import { app, net } from "electron"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { constants, createReadStream, createWriteStream, writeFileSync } from "node:fs"
import { access, mkdir, readdir, rename, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"

export type UpdateFile = { name: string; size: number; sha256?: string; url: string }
/** module — доповнення «Розпізнавання без інтернету» для цієї системи (addons.ts). */
export type UpdateInfo = {
  version: string
  notes?: string
  page?: string
  file?: UpdateFile
  /** Установник .pkg (Mac) — для Nota, яку попередній .pkg поставив від імені root. */
  pkg?: UpdateFile
  module?: UpdateFile & { version: string }
  /** Java для модуля — качається, лише якщо на комп'ютері немає своєї. */
  java?: UpdateFile & { version: string }
}

const dir = () => join(app.getPath("userData"), "updates")
/** Три збірки: Windows, Mac з Apple M1 і новіших, Mac з Intel. */
export const platformKey = () => ((!app.isPackaged && process.env.NOTA_PLATFORM) || null) ?? (process.platform === "darwin" ? (process.arch === "arm64" ? "mac-arm64" : "mac-x64") : process.platform === "win32" ? "windows" : null)
export const userAgent = () => `Nota/${app.getVersion()} (${process.platform}; ${process.arch})`

export function newer(a: string, b: string): boolean {
  const pa = a.split(".").map(Number)
  const pb = b.split(".").map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0)
  return false
}

export async function fetchLatest(site: string): Promise<UpdateInfo> {
  const res = await net.fetch(`${site}/api/nota-desktop/latest`, {
    headers: { "User-Agent": userAgent() },
    cache: "no-store",
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const raw = (await res.json()) as {
    version?: string
    notes?: string
    page?: string
    files?: Record<string, Partial<UpdateFile>>
    pkgs?: Record<string, Partial<UpdateFile>>
    modules?: Record<string, Partial<UpdateFile> & { version?: string }>
    java?: Record<string, Partial<UpdateFile> & { version?: string }>
  }
  if (!raw.version || !/^\d+\.\d+\.\d+$/.test(raw.version)) throw new Error("сайт не назвав версію")
  const key = platformKey()
  const file = key ? asFile(raw.files?.[key]) : undefined
  const pkg = key ? asFile(raw.pkgs?.[key]) : undefined
  const m = key ? raw.modules?.[key] : undefined
  const mf = asFile(m)
  const module = mf && typeof m?.version === "string" && /^[\w.-]+$/.test(m.version) ? { ...mf, version: m.version } : undefined
  const j = key ? raw.java?.[key] : undefined
  const jf = asFile(j)
  const java = jf && typeof j?.version === "string" && /^[\w.+-]+$/.test(j.version) ? { ...jf, version: j.version } : undefined
  return { version: raw.version, notes: raw.notes, page: raw.page, file, pkg, module, java }
}

function asFile(f: Partial<UpdateFile> | undefined): UpdateFile | undefined {
  return f && typeof f.url === "string" && (/^https:\/\//.test(f.url) || (!app.isPackaged && /^http:\/\/127\.0\.0\.1[:/]/.test(f.url))) && typeof f.name === "string" && typeof f.size === "number" && f.size > 0
    ? { name: basename(f.name), size: f.size, url: f.url, ...(typeof f.sha256 === "string" && /^[0-9a-f]{64}$/.test(f.sha256) ? { sha256: f.sha256 } : {}) }
    : undefined
}

/**
 * Чи може програма поставити оновлення сама. Ні — на Linux, коли Nota запущена просто з
 * образу (.dmg), коли macOS «перенесла» її в тимчасову теку (AppTranslocation — запуск без
 * перенесення в «Програми») або коли теку програми не можна змінювати.
 */
export async function canSelfInstall(): Promise<boolean> {
  if (!app.isPackaged) return false
  if (process.platform === "win32") return true
  if (process.platform !== "darwin") return false
  const bundle = macBundle()
  if (!bundle.endsWith(".app") || bundle.startsWith("/Volumes/") || bundle.includes("/AppTranslocation/")) return false
  try {
    await access(dirname(bundle), constants.W_OK)
    await access(bundle, constants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Nota лежить у «Програмах», але змінювати її не можна: її поставив установник .pkg
 * від імені root (так було до 1.0.9). Сама себе вона тоді не замінить — оновлювати
 * її треба новим .pkg (звичайний «Інсталятор», пароль Mac один раз; новий установник
 * уже віддає програму людині).
 */
export async function installedByPkg(): Promise<boolean> {
  if (!app.isPackaged || process.platform !== "darwin") return false
  const bundle = macBundle()
  if (!bundle.startsWith("/Applications/") || !bundle.endsWith(".app")) return false
  try {
    await access(bundle, constants.W_OK)
    return false
  } catch {
    return true
  }
}

/** …/Nota.app (сам виконуваний файл — Nota.app/Contents/MacOS/Nota). */
function macBundle(): string {
  return resolve(process.execPath, "..", "..", "..")
}

async function hashOf(path: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest("hex")
}

async function good(path: string, file: UpdateFile): Promise<boolean> {
  try {
    if ((await stat(path)).size !== file.size) return false
    return !file.sha256 || (await hashOf(path)) === file.sha256
  } catch {
    return false
  }
}

/** Завантажити установник (уже завантажений і цілий — не качати вдруге). Хід — від 0 до 1. */
export async function download(version: string, file: UpdateFile, onProgress: (share: number) => void): Promise<string> {
  await mkdir(dir(), { recursive: true })
  const target = join(dir(), `${version}-${file.name}`)
  // Старі установники більше не потрібні.
  for (const name of await readdir(dir()).catch(() => [] as string[])) {
    if (join(dir(), name) !== target) await rm(join(dir(), name), { force: true, recursive: true }).catch(() => {})
  }
  if (await good(target, file)) return target
  await downloadFile(file, target, onProgress)
  return target
}

/** Стільки мілісекунд без жодного байта — з'єднання вважаємо обірваним. */
const STALLED = 45_000

/**
 * Завантажити файл у target: спершу в target.part, звірити розмір і sha256 (якщо сайт його
 * дав), лише тоді перейменувати. Спільне для оновлень і доповнень (addons.ts).
 * tries — скільки разів продовжити з місця, де обірвалось (сервер дає файл шматками).
 */
export async function downloadFile(file: UpdateFile, target: string, onProgress: (share: number) => void, signal?: AbortSignal, { tries = 1 }: { tries?: number } = {}): Promise<void> {
  await mkdir(dirname(target), { recursive: true })
  const part = `${target}.part`
  await rm(part, { force: true })
  for (let left = tries; ; left--) {
    try {
      await fetchInto(file, part, onProgress, signal)
      break
    } catch (err) {
      if (left <= 1 || signal?.aborted || (err as { final?: boolean }).final) {
        await rm(part, { force: true })
        throw err
      }
      await new Promise((r) => setTimeout(r, 1500))
    }
  }
  if (file.sha256 && (await hashOf(part)) !== file.sha256) {
    await rm(part, { force: true })
    throw new Error("контрольна сума не збіглася — файл пошкоджений")
  }
  await rename(part, target)
}

/** Докачати file у part: з того місця, де він зараз. */
async function fetchInto(file: UpdateFile, part: string, onProgress: (share: number) => void, signal?: AbortSignal): Promise<void> {
  let got = await stat(part).then((s) => s.size).catch(() => 0)
  const stalled = new AbortController()
  let timer = setTimeout(() => stalled.abort(), STALLED)
  const alive = () => {
    clearTimeout(timer)
    timer = setTimeout(() => stalled.abort(), STALLED)
  }
  try {
    const res = await net.fetch(file.url, {
      headers: { "User-Agent": userAgent(), ...(got ? { Range: `bytes=${got}-` } : {}) },
      cache: "no-store",
      signal: signal ? AbortSignal.any([signal, stalled.signal]) : stalled.signal,
    })
    // Відповідь «такого немає» повторювати нема чого; решта (перевантажений сервер) — може вдатися за мить.
    if (!res.ok || !res.body) throw Object.assign(new Error(`HTTP ${res.status}`), { final: res.status >= 400 && res.status < 500 && res.status !== 429 })
    // Продовжити сервер не вміє — віддає файл спочатку.
    if (got && res.status !== 206) got = 0
    const out = createWriteStream(part, { flags: got ? "a" : "w" })
    let failed: Error | null = null
    out.on("error", (err) => (failed = err))
    try {
      const reader = res.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done || failed) break
        alive()
        got += value.byteLength
        if (!out.write(value)) await new Promise<void>((r) => out.once("drain", () => r()))
        onProgress(Math.min(1, got / file.size))
      }
    } finally {
      await new Promise<void>((r) => out.end(r))
    }
    if (failed) throw Object.assign(new Error(`не вдалося записати файл: ${(failed as Error).message}`), { final: true })
    if (got !== file.size) throw Object.assign(new Error(`файл обірвався (${got} з ${file.size} байт)`), { final: got > file.size })
  } catch (err) {
    throw stalled.signal.aborted && !signal?.aborted ? new Error("сервер перестав відповідати") : err
  } finally {
    clearTimeout(timer)
  }
}

let pending: string | null = null

/** Поставити завантажене, коли програма закриватиметься. */
export function installOnQuit(installer: string) {
  if (!pending) app.once("will-quit", () => pending && launchInstaller(pending))
  pending = installer
}

export function hasPending(): boolean {
  return !!pending
}

const sq = (s: string) => `'${s.replace(/'/g, "'\\''")}'`
const psq = (s: string) => `'${s.replace(/'/g, "''")}'`

function launchInstaller(installer: string) {
  const pid = process.pid
  if (process.platform === "win32") {
    // Чекаємо, поки Nota вийде, і тихо ставимо в ту саму теку; --force-run — запустити нову.
    const ps = `Wait-Process -Id ${pid} -Timeout 60 -ErrorAction SilentlyContinue; Start-Process -FilePath ${psq(installer)} -ArgumentList '/S','--updated','--force-run'`
    spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps], { detached: true, stdio: "ignore", windowsHide: true }).unref()
    return
  }
  if (process.platform !== "darwin") return
  const app_ = macBundle()
  // Скрипт — у тимчасовій теці: сама Nota.app під час заміни зникає.
  const script = join(tmpdir(), `nota-update-${pid}.sh`)
  const body = macScript(pid, installer, app_)
  // Синхронно: will-quit — останній шанс, асинхронне могло б не встигнути.
  writeFileSync(script, body, { mode: 0o755 })
  spawn("/bin/sh", [script], { detached: true, stdio: "ignore" }).unref()
}

/** Скрипт заміни Nota.app новою з образу (окремо — щоб перевірити без Mac). */
export function macScript(pid: number, installer: string, app_: string): string {
  return `#!/bin/sh
# Оновлення Nota: чекаємо виходу програми, ставимо нову з образу, запускаємо.
PID=${pid}
DMG=${sq(installer)}
APP=${sq(app_)}
i=0
while kill -0 "$PID" 2>/dev/null && [ $i -lt 300 ]; do sleep 0.2; i=$((i+1)); done
MNT=$(mktemp -d /tmp/nota-update.XXXXXX)
if ! hdiutil attach -nobrowse -noautoopen -readonly -mountpoint "$MNT" "$DMG" >/dev/null 2>&1; then
  rmdir "$MNT"; open "$DMG"; exit 1
fi
SRC=$(find "$MNT" -maxdepth 1 -name '*.app' | head -n 1)
NEW="$APP.update-new"
OLD="$APP.update-old"
rm -rf "$NEW" "$OLD"
if [ -n "$SRC" ] && ditto "$SRC" "$NEW"; then
  xattr -dr com.apple.quarantine "$NEW" 2>/dev/null
  if mv "$APP" "$OLD"; then
    if mv "$NEW" "$APP"; then rm -rf "$OLD"; else mv "$OLD" "$APP"; fi
  fi
fi
rm -rf "$NEW"
hdiutil detach "$MNT" -quiet >/dev/null 2>&1 || hdiutil detach "$MNT" -force -quiet >/dev/null 2>&1
rmdir "$MNT" 2>/dev/null
rm -f "$DMG" "$0"
open "$APP"
`
}

/** Прибрати недокачані залишки (виклик на старті). */
export async function cleanPartial() {
  for (const name of await readdir(dir()).catch(() => [] as string[])) {
    if (name.endsWith(".part")) await rm(join(dir(), name), { force: true }).catch(() => {})
  }
}
