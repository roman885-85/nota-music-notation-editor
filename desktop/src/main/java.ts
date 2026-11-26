/**
 * Java на цьому комп'ютері — щоб не качати її вдруге, якщо людина вже має підходящу: версії 25
 * чи новішої (Audiveris 5.11 зібраний під 25) і під той самий процесор, що й Nota (рідні
 * бібліотеки розпізнавання в доповненні — лише під нього). Шукаємо там, де Java зазвичай
 * стоїть: JAVA_HOME, PATH, /usr/libexec/java_home на Mac, стандартні теки на Windows.
 */

import { execFile } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"

export const MIN_JAVA = 25

const exe = process.platform === "win32" ? "java.exe" : "java"
const wantArch = process.arch === "arm64" ? /^(aarch64|arm64)$/ : /^(amd64|x86_64)$/

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 15_000, windowsHide: true }, (_err, stdout, stderr) => resolve(`${stdout ?? ""}\n${stderr ?? ""}`))
  })
}

/** Версія й процесор цієї java (або null — не та чи не запускається). */
export async function javaInfo(java: string): Promise<{ major: number; arch: string } | null> {
  if (!existsSync(java)) return null
  const out = await run(java, ["-XshowSettings:properties", "-version"])
  const version = /java\.version = (\d+)/.exec(out)?.[1] ?? /version "(\d+)/.exec(out)?.[1]
  const arch = /os\.arch = (\S+)/.exec(out)?.[1] ?? ""
  return version ? { major: Number(version), arch } : null
}

function candidates(): string[] {
  const list: string[] = []
  if (process.env.JAVA_HOME) list.push(join(process.env.JAVA_HOME, "bin", exe))
  for (const dir of (process.env.PATH ?? "").split(process.platform === "win32" ? ";" : ":")) if (dir) list.push(join(dir, exe))
  const roots =
    process.platform === "win32"
      ? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(Boolean).flatMap((pf) => ["Eclipse Adoptium", "Java", "Microsoft", "Zulu", "BellSoft", "Amazon Corretto"].map((v) => join(pf!, v)))
      : process.platform === "darwin"
        ? ["/Library/Java/JavaVirtualMachines", join(process.env.HOME ?? "", "Library/Java/JavaVirtualMachines")]
        : ["/usr/lib/jvm"]
  for (const root of roots) {
    let names: string[] = []
    try {
      names = readdirSync(root)
    } catch {
      continue
    }
    for (const n of names) list.push(process.platform === "darwin" ? join(root, n, "Contents", "Home", "bin", exe) : join(root, n, "bin", exe))
  }
  // Заглушка macOS: без встановленої Java вона не відповідає, а показує вікно «встановіть Java».
  return [...new Set(list)].filter((p) => !(process.platform === "darwin" && p === "/usr/bin/java"))
}

/** Підходяща Java на комп'ютері (шлях до java) або null. */
export async function findSystemJava(): Promise<string | null> {
  const list = candidates()
  if (process.platform === "darwin") {
    const home = (await run("/usr/libexec/java_home", ["-v", `${MIN_JAVA}+`])).split("\n")[0].trim()
    if (home.startsWith("/")) list.unshift(join(home, "bin", exe))
  }
  for (const java of list) {
    const info = await javaInfo(java)
    if (info && info.major >= MIN_JAVA && wantArch.test(info.arch)) return java
  }
  return null
}
