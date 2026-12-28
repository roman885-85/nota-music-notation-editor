/**
 * Чи правильно рахує відеокарта. Драйвери WebGPU бувають із помилками: сторінка читалась би казна-як, і ніхто не
 * зрозумів би чому. Тож перед читанням обидві моделі рахують на ній одну відому картинку, і відповідь звіряється з
 * тією, що дає процесор (probe.json — пише node lab/run.mjs probe.ts після зміни моделей). Не збіглось — читає процесор.
 */
import type { Image } from "../homr-web/homr/image.ts"
import type { Tensor } from "../homr-web/homr/onnx.ts"
import type { TileReader } from "../homr-web/homr/segmentation/inferenceSegnet.ts"
import EXPECTED from "./probe.json"

/** Уривок нотоносця: п'ять ліній, головки зі штилями, риски — на кожному пристрої той самий. */
function drawn(width: number, height: number, unit: number) {
  const data = new Uint8Array(width * height).fill(255)
  const ink = (x: number, y: number, w: number, h: number) => {
    for (let yy = Math.max(0, Math.round(y)); yy < Math.min(height, Math.round(y + h)); yy++) data.fill(0, yy * width + Math.max(0, Math.round(x)), yy * width + Math.min(width, Math.round(x + w)))
  }
  const top = height / 2 - 2 * unit
  for (let k = 0; k < 5; k++) ink(0, top + k * unit, width, 2)
  for (let i = 0; 3 * unit * i < width; i++) {
    const x = unit * (1.5 + 3 * i)
    if (i % 5 === 4) {
      ink(x, top, 3, 4 * unit)
      continue
    }
    const y = top + (unit / 2) * ((i * 3) % 9)
    for (let d = -0.5; d <= 0.5; d += 1 / unit) ink(x - 0.65 * unit * Math.sqrt(1 - 4 * d * d), y + d * unit, 1.3 * unit * Math.sqrt(1 - 4 * d * d), 1)
    if (y > top + 2 * unit) ink(x + 0.5 * unit, y - 3.5 * unit, 2, 3.5 * unit)
    else ink(x - 0.65 * unit, y, 2, 3.5 * unit)
  }
  return { width, height, channels: 1 as const, data }
}

/** Квадратики 16 × 16 плитки: якого знака в кожному найбільше (0 — порожньо). */
const classesOf = (all: Uint8Array) =>
  Array.from({ length: 400 }, (_, i) => {
    const counts = new Uint16Array(10)
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) counts[all[(Math.floor(i / 20) * 16 + y) * 320 + (i % 20) * 16 + x]]++
    counts[0] = 8
    return counts.indexOf(Math.max(...counts))
  }).join("")
/** 64 числа з прочитаного картинкою нотоносця — рівномірно. */
const valuesOf = (all: Float32Array) => Array.from({ length: 64 }, (_, i) => Math.round(all[Math.floor(((i + 0.5) * all.length) / 64)] * 1000) / 1000)

type Card = { tile: TileReader; encode: (image: Image) => Promise<Tensor> }

export async function answers({ tile, encode }: Card): Promise<{ classes: string; values: number[] }> {
  const classes = classesOf(await tile(drawn(320, 320, 16).data))
  return { classes, values: valuesOf((await encode(drawn(1280, 256, 14))).data as Float32Array) }
}

/** Наскільки відповіді різняться: частка точок з іншим класом і середня різниця чисел (частка від їхньої величини). */
export function apart(got: Awaited<ReturnType<typeof answers>>, want: Awaited<ReturnType<typeof answers>> = EXPECTED): { classes: number; values: number } {
  const other = [...want.classes].filter((c, i) => got.classes[i] !== c).length / want.classes.length
  const size = want.values.reduce((n, v) => n + Math.abs(v), 0)
  return { classes: other, values: got.values.reduce((n, v, i) => n + (Number.isFinite(v) ? Math.abs(v - want.values[i]) : size), 0) / size }
}

/** Кидає помилку, коли моделі на відеокарті рахують не те. */
export async function probe(card: Card): Promise<void> {
  const d = apart(await answers(card))
  if (d.classes > 0.05 || d.values > 0.1) throw new Error(`The graphics card computes wrong: ${(100 * d.classes).toFixed(0)}% of the classes, ${(100 * d.values).toFixed(0)}% of the values`)
}
