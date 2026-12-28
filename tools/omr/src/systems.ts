/** Що моделі зв'язку нотоносців (homr-web/homr/staffRelations.ts) не дається у великих партитурах — поправляється тут. */
import type { Image } from "../homr-web/homr/image.ts"
import type { Staff } from "../homr-web/homr/model.ts"
import type { NdArray } from "../homr-web/homr/ndarray.ts"

const [SEPARATE, SAME, GRAND] = [0, 1, 2]
/** Від скількох нотоносців система — партитура ансамблю чи оркестру. */
export const LARGE = 8
/**
 * У ній пара нотоносців на одну партію (фортепіано, арфа) — лише коли модель не вагається між «пара» й «просто сусіди»:
 * дужку групи вона плутає з фігурною.
 */
const SURE_GRAND = 0.97

/** Чи є між нотоносцями зліва суцільна риска (початок системи, дужка): темний шлях згори вниз, хай і похилий. */
export function linked(page: Image, upper: Staff, lower: Staff): boolean {
  const unit = (upper.averageUnitSize + lower.averageUnitSize) / 2
  const first = upper.grid[0]
  const second = lower.grid[0]
  const from = Math.round(first.y[first.y.length - 1] + 0.3 * unit)
  const to = Math.round(second.y[0] - 0.3 * unit)
  const left = Math.max(1, Math.round(Math.min(first.x, second.x) - 1.5 * unit))
  const right = Math.min(page.width - 2, Math.round(Math.max(first.x, second.x) + 1.5 * unit))
  if (to <= from || right <= left) return false
  let cost = new Float64Array(right - left + 1)
  for (let y = from; y < to; y++) {
    const next = new Float64Array(cost.length)
    for (let i = 0; i < cost.length; i++) {
      const best = Math.min(cost[i], i ? cost[i - 1] : Infinity, i + 1 < cost.length ? cost[i + 1] : Infinity)
      next[i] = best + (page.data[y * page.width + left + i] < 140 ? 0 : 1)
    }
    cost = next
  }
  return Math.min(...cost) <= 1 + 0.04 * (to - from)
}

/** Поправляє ймовірності зв'язку сусідніх нотоносців (рядок на пару: окремо, разом, пара на одну партію) на місці. */
export function settleRelations(staffs: Staff[], pairs: [number, number][], probabilities: NdArray, page: Image): void {
  const p = probabilities.data as Float32Array
  const systemOf = staffs.map((_, i) => i)
  const find = (i: number): number => (systemOf[i] === i ? i : find(systemOf[i]))
  const size = (i: number) => staffs.filter((_, k) => find(k) === find(i)).length
  pairs.forEach(([i, j], k) => {
    if (p[k * 3 + SEPARATE] < 0.5) systemOf[find(j)] = find(i)
  })
  // Модель роз'єднала велику систему, а риска зліва суцільна — це одна система.
  pairs.forEach(([i, j], k) => {
    if (find(i) === find(j) || size(i) + size(j) < LARGE || !linked(page, staffs[i], staffs[j])) return
    p[k * 3 + SEPARATE] = 0
    p[k * 3 + SAME] = 1 - p[k * 3 + GRAND]
    systemOf[find(j)] = find(i)
  })
  pairs.forEach(([i], k) => {
    if (size(i) < LARGE || p[k * 3 + SEPARATE] >= 0.5 || p[k * 3 + GRAND] >= SURE_GRAND * (p[k * 3 + GRAND] + p[k * 3 + SAME])) return
    p[k * 3 + SAME] = 1 - p[k * 3 + SEPARATE]
    p[k * 3 + GRAND] = 0
  })
}
