// Ported from homr (https://github.com/liebharc/homr), homr/segmentation/inference_segnet.py, AGPL-3.0 with homr's
// exception. Runs the segmentation model over the page in tiles and keeps, for each pixel, the class it found.
import { fromFloat16 } from '../float16.ts';
import type { Image } from '../image.ts';
import { free, type Session, type Tensor } from '../onnx.ts';

export interface ExtractResult {
  staff: Image;
  symbols: Image;
  stemsRests: Image;
  notehead: Image;
  clefsKeys: Image;
}

const WIN_SIZE = 320;

/** Nota: a gray (size, size) tile at (x, y), white where it reaches past the page. */
function extractPatch(image: Image, y: number, x: number, size: number): Uint8Array {
  const out = new Uint8Array(size * size).fill(255);
  const [y0, x0] = [Math.max(y, 0), Math.max(x, 0)];
  const [y1, x1] = [Math.min(y + size, image.height), Math.min(x + size, image.width)];
  for (let yy = y0; yy < y1; yy++) {
    const from = yy * image.width;
    out.set(image.data.subarray(from + x0, from + x1), (yy - y0) * size);
  }
  return out;
}

/** The class with the highest score for each pixel of each tile, the first on ties, as np.argmax. */
function argmax(output: Tensor, tile: number, size: number): Uint8Array {
  const classes = output.dims[1];
  const plane = size * size;
  const result = new Uint8Array(plane);
  const base = tile * classes * plane;
  // Nota: read as an array rather than through a function, which made a number object for each value in V8.
  let values = output.data.subarray(base, base + classes * plane) as Float32Array;
  if (output.type === 'float16') {
    const half = output.data as Uint16Array;
    values = new Float32Array(classes * plane);
    for (let i = 0; i < values.length; i++) values[i] = fromFloat16(half[base + i]);
  }
  for (let p = 0; p < plane; p++) {
    let best = 0;
    let bestValue = values[p];
    for (let c = 1; c < classes; c++) {
      const v = values[c * plane + p];
      if (v > bestValue) {
        bestValue = v;
        best = c;
      }
    }
    result[p] = best;
  }
  return result;
}

/** homr's merge_patches: where tiles overlap, the mean of their classes, cut to a whole number. */
function mergePatches(patches: Uint8Array[], height: number, width: number, size: number, step: number): Uint8Array {
  const sum = new Float32Array(height * width);
  const weight = new Float32Array(height * width);
  let index = 0;
  for (let iy = 0; iy < height; iy += step) {
    const y = Math.min(iy, height - size);
    const [y0, y1] = [Math.max(y, 0), Math.min(y + size, height)];
    for (let ix = 0; ix < width; ix += step) {
      const x = Math.min(ix, width - size);
      const [x0, x1] = [Math.max(x, 0), Math.min(x + size, width)];
      const patch = patches[index++];
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const p = yy * width + xx;
          sum[p] = Math.fround(sum[p] + patch[(yy - y0) * size + (xx - x0)]);
          weight[p] = Math.fround(weight[p] + 1);
        }
    }
  }
  const merged = new Uint8Array(height * width);
  for (let p = 0; p < merged.length; p++) merged[p] = Math.trunc(Math.fround(sum[p] / (weight[p] || 1)));
  return merged;
}

const mask = (merged: Uint8Array, width: number, height: number, value: number): Image => ({
  width,
  height,
  channels: 1,
  data: merged.map((v) => (v === value ? 1 : 0)),
});

/**
 * Nota: reads one gray tile into the class of each of its pixels. Tiles don't depend on each other, so the page may
 * give them to several workers at once; each may run this one, on a session of its own.
 */
export type TileReader = (gray: Uint8Array) => Promise<Uint8Array>;

export const tileReader =
  (session: Session): TileReader =>
  async (gray) => {
    const plane = WIN_SIZE * WIN_SIZE;
    // The gray page in all three channels.
    const data = new Float32Array(3 * plane);
    for (let c = 0; c < 3; c++) data.set(gray, c * plane);
    const { output } = await session.run({ input: { data, dims: [1, 3, WIN_SIZE, WIN_SIZE], type: 'float32' } });
    const classes = argmax(output, 0, WIN_SIZE);
    free(output);
    return classes;
  };

/** homr's extract and inference: the five masks of a gray page. */
export async function extract(
  image: Image,
  read: TileReader,
  { stepSize = -1, onTile }: { stepSize?: number; onTile?: (done: number, total: number) => void } = {},
): Promise<ExtractResult> {
  const size = WIN_SIZE;
  const step = stepSize < 0 ? size >> 1 : stepSize;
  const { width: w, height: h } = image;
  const tiles: Promise<Uint8Array>[] = [];
  let done = 0;
  for (let yLoop = 0; yLoop < Math.max(h, size); yLoop += step) {
    const y = Math.min(yLoop, h - size);
    for (let xLoop = 0; xLoop < Math.max(w, size); xLoop += step)
      tiles.push(
        read(extractPatch(image, y, Math.min(xLoop, w - size), size)).then((classes) => {
          onTile?.(++done, tiles.length);
          return classes;
        }),
      );
  }
  const merged = mergePatches(await Promise.all(tiles), h, w, size, step);
  return {
    stemsRests: mask(merged, w, h, 1),
    notehead: mask(merged, w, h, 2),
    clefsKeys: mask(merged, w, h, 3),
    staff: mask(merged, w, h, 4),
    symbols: mask(merged, w, h, 5),
  };
}
