/**
 * Розпакувати .tar.gz потоком (модуль розпізнавання — сотні мегабайт, у пам'ять цілком не
 * беремо). Звичайні файли, теки, символьні посилання, довгі імена (GNU «L» і pax «path»),
 * права доступу (на Mac виконувані файли Java мусять лишитись виконуваними). Шляхи за межі
 * цільової теки не пускаємо.
 */

import { closeSync, createReadStream, mkdirSync, openSync, symlinkSync, writeSync, chmodSync } from "node:fs"
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path"
import { createGunzip } from "node:zlib"

function inside(root: string, name: string): string {
  const clean = normalize(name).replace(/^(\.[\\/])+/, "")
  const target = resolve(root, clean)
  if (isAbsolute(clean) || relative(root, target).startsWith("..") || (target !== root && !target.startsWith(root + sep))) {
    throw new Error(`недозволений шлях в архіві: ${name}`)
  }
  return target
}

function str(b: Buffer, from: number, len: number): string {
  const s = b.subarray(from, from + len)
  const end = s.indexOf(0)
  return s.subarray(0, end < 0 ? s.length : end).toString("utf8")
}

function octal(b: Buffer, from: number, len: number): number {
  // Великі розміри GNU пише двійково (старший біт першого байта).
  if (b[from] & 0x80) {
    let n = 0
    for (let i = from + 1; i < from + len; i++) n = n * 256 + b[i]
    return n
  }
  const s = str(b, from, len).trim()
  return s ? parseInt(s, 8) : 0
}

export async function untarGz(file: string, into: string, onBytes?: (n: number) => void): Promise<void> {
  const root = resolve(into)
  mkdirSync(root, { recursive: true })
  let buf: Buffer = Buffer.alloc(0)
  // Поточний запис: скільки ще байтів даних і куди їх писати.
  let left = 0
  let pad = 0
  let fd: number | null = null
  let collect: Buffer[] | null = null
  let collectKind: "L" | "x" | null = null
  let longName: string | null = null
  let ended = false

  const header = (h: Buffer) => {
    if (h.every((x) => x === 0)) {
      ended = true
      return
    }
    let name = str(h, 0, 100)
    const prefix = str(h, 345, 155)
    if (prefix) name = `${prefix}/${name}`
    if (longName) {
      name = longName
      longName = null
    }
    const mode = octal(h, 100, 8) & 0o7777
    const size = octal(h, 124, 12)
    const type = String.fromCharCode(h[156] || 48)
    const link = str(h, 157, 100)
    left = size
    pad = (512 - (size % 512)) % 512
    if (type === "L" || type === "x") {
      collect = []
      collectKind = type
      return
    }
    if (type === "g") {
      collect = []
      collectKind = null
      return
    }
    if (!name || name === "." || name === "./") return
    const target = inside(root, name)
    if (type === "5") {
      mkdirSync(target, { recursive: true })
      return
    }
    mkdirSync(dirname(target), { recursive: true })
    if (type === "2") {
      // Посилання — лише всередину розпакованого.
      inside(root, join(relative(root, dirname(target)), link))
      symlinkSync(link, target)
      return
    }
    if (type === "0" || type === "7") {
      fd = openSync(target, "w", mode || 0o644)
      if (size === 0) {
        closeSync(fd)
        fd = null
        if (mode && process.platform !== "win32") chmodSync(target, mode)
      } else if (mode && process.platform !== "win32") chmodSync(target, mode)
      return
    }
    // Інші види записів (пристрої тощо) пропускаємо.
  }

  const pump = () => {
    while (!ended) {
      if (left > 0) {
        if (!buf.length) return
        const n = Math.min(left, buf.length)
        const part = buf.subarray(0, n)
        if (fd !== null) writeSync(fd, part)
        else if (collect) collect.push(Buffer.from(part))
        buf = buf.subarray(n)
        left -= n
        if (left === 0) {
          if (fd !== null) {
            closeSync(fd)
            fd = null
          }
          if (collect) {
            const data = Buffer.concat(collect).toString("utf8")
            if (collectKind === "L") longName = data.replace(/\0+$/, "")
            else if (collectKind === "x") {
              const m = /\d+ path=([^\n]*)\n/.exec(data)
              if (m) longName = m[1]
            }
            collect = null
            collectKind = null
          }
        }
        continue
      }
      if (pad > 0) {
        if (buf.length < pad) return
        buf = buf.subarray(pad)
        pad = 0
        continue
      }
      if (buf.length < 512) return
      const h = buf.subarray(0, 512)
      buf = buf.subarray(512)
      header(h)
    }
  }

  await new Promise<void>((done, fail) => {
    const input = createReadStream(file)
    const gz = createGunzip()
    input.on("data", (c) => onBytes?.(c.length))
    input.on("error", fail)
    gz.on("error", fail)
    gz.on("data", (chunk: Buffer) => {
      try {
        buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
        pump()
      } catch (err) {
        gz.destroy()
        input.destroy()
        fail(err)
      }
    })
    gz.on("end", () => {
      if (fd !== null) closeSync(fd)
      if (left > 0 && !ended) fail(new Error("архів обірвався"))
      else done()
    })
    input.pipe(gz)
  })
}
