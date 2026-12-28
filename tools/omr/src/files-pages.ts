/**
 * Сторінки файлів: PDF і звичайні картинки малює homr-web (pages.ts), TIFF — ця частина: браузери (крім Safari) його
 * не відкривають, а старі скани часто саме такі, та ще й багатосторінкові.
 */
import UTIF from "utif2"
import { ReadError } from "../homr-web/errors.ts"
import { countPages as countOne, type DrawnPage, drawPages as drawOne, fitted, LIMITS } from "../homr-web/pages.ts"

type Options = { assets: string }

async function isTiff(blob: Blob): Promise<boolean> {
  const b = new Uint8Array(await blob.slice(0, 4).arrayBuffer())
  return (b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a)
}

/** Сторінки TIFF; дрібні картинки-мініатюри поруч зі сторінкою — не сторінки. */
function tiffPages(bytes: ArrayBuffer) {
  const all = UTIF.decode(bytes)
  const size = (i: (typeof all)[number]) => Number((i.t256 as number[])?.[0] ?? 0) * Number((i.t257 as number[])?.[0] ?? 0)
  const most = Math.max(...all.map(size))
  return all.filter((i) => size(i) > most * 0.2)
}

export async function countPages(files: Blob[], options: Options): Promise<number> {
  let n = 0
  for (const blob of files) {
    if (await isTiff(blob)) {
      try {
        n += tiffPages(await blob.arrayBuffer()).length
      } catch {
        n++
      }
    } else n += await countOne([blob], options)
  }
  return n
}

export async function* drawPages(files: Blob[], options: Options): AsyncGenerator<DrawnPage> {
  for (const [i, blob] of files.entries()) {
    if (blob.size > LIMITS.fileBytes) throw new ReadError("too-large", "The file is larger than 200 MB")
    if (!(await isTiff(blob))) {
      for await (const page of drawOne([blob], options)) yield { ...page, file: i + 1 }
      continue
    }
    const bytes = await blob.arrayBuffer()
    let pages: ReturnType<typeof tiffPages>
    try {
      pages = tiffPages(bytes)
    } catch (error) {
      throw new ReadError("unreadable", `This TIFF can't be opened: ${(error as Error).message}`)
    }
    for (const [k, ifd] of pages.entries()) {
      let rgba: Uint8Array
      try {
        UTIF.decodeImage(bytes, ifd)
        rgba = UTIF.toRGBA8(ifd)
      } catch (error) {
        throw new ReadError("unreadable", `Page ${k + 1} of this TIFF can't be opened: ${(error as Error).message}`, k + 1)
      }
      if (ifd.width * ifd.height > LIMITS.sourcePixels) throw new ReadError("too-large", "The picture is too large", k + 1)
      const [width, height, scaled] = fitted(ifd.width, ifd.height)
      const canvas = new OffscreenCanvas(ifd.width, ifd.height)
      canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba), ifd.width, ifd.height), 0, 0)
      let png: Blob = await canvas.convertToBlob({ type: "image/png" })
      if (scaled) {
        const small = new OffscreenCanvas(width, height)
        const g = small.getContext("2d")!
        g.imageSmoothingQuality = "high"
        g.drawImage(canvas, 0, 0, width, height)
        png = await small.convertToBlob({ type: "image/png" })
      }
      for await (const page of drawOne([png], options)) yield { ...page, file: i + 1, page: k + 1 }
    }
  }
}
