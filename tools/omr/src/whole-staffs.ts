/**
 * Нотоносці всі й на всю ширину. Рушій збирає нотоносець з уривків ліній і часом губить його початок чи кінець (густі такти,
 * дрібний набір): модель тоді не бачить ключа й читає рядок із середини. Лінії на сторінці при цьому є, тож ідемо по них
 * від знайденого краю далі — доки видно всі п'ять. А рядка, де нема за що зачепитись (косі риски замість нот, самі паузи),
 * часом не знаходить зовсім — такий шукаємо в проміжку між сусідами.
 */
import type { Image } from "../homr-web/homr/image.ts"
import { Staff, StaffPoint } from "../homr-web/homr/model.ts"
import { median } from "../homr-web/homr/python.ts"

/** Наскільки лінія темніша за проміжок біля неї, щоб вважатися лінією (0…255). */
const CONTRAST = 28
/** Яка частка стовпчиків має показати лінії і скільки кроків підряд їх може не бути видно (риска, головки, пляма). */
const SEEN = 0.6
const BLIND = 3
/** Незнайдений нотоносець: у середньому видно SEEN ліній, а кожну з п'яти окремо (крайню закривають ребра) — стільки. */
const EACH = 0.4

/** Яка частка точок від x на width праворуч — справді лінії на висотах ys. */
function seen(page: Image, x: number, width: number, ys: number[], unit: number): number {
  const at = (xx: number, y: number) => page.data[Math.min(page.height - 1, Math.max(0, Math.round(y))) * page.width + xx]
  let hits = 0
  let all = 0
  for (let xx = Math.max(0, Math.round(x)); xx < Math.min(page.width, x + width); xx++)
    for (let k = 0; k < ys.length; k++) {
      const y = ys[k]
      all++
      const line = Math.min(at(xx, y - 0.7), at(xx, y), at(xx, y + 0.7))
      if (Math.max(at(xx, y - unit / 2), at(xx, y + unit / 2)) - line >= CONTRAST) hits++
    }
  return all ? hits / all : 0
}

/** Де насправді п'ять ліній біля краю: уривок міг закінчитися зсунутим на пів проміжку або з чужою лінією. */
function settled(page: Image, x: number, width: number, ys: number[], unit: number, usual: number): number[] {
  const middle = ys.reduce((a, b) => a + b, 0) / ys.length
  let best = ys
  let share = seen(page, x, width, ys, unit)
  for (const u of [unit, usual])
    for (let d = -unit; d <= unit; d += 0.5) {
      const moved = ys.map((_, i) => middle + d + (i - (ys.length - 1) / 2) * u)
      const s = seen(page, x, width, moved, u)
      if (s > share + 0.05) [best, share] = [moved, s]
    }
  return best
}

function further(
  staff: Staff,
  way: -1 | 1,
  limit: number,
  page: Image,
  others: Staff[],
  usual: number,
): StaffPoint[] {
  const grid = way < 0 ? staff.grid : [...staff.grid].reverse()
  if (grid.length < 3 || (limit - grid[0].x) * way <= 0) return []
  const unit = staff.averageUnitSize
  const step = Math.abs(grid[1].x - grid[0].x)
  const middle = (p: StaffPoint) => p.y.reduce((a, b) => a + b, 0) / p.y.length
  const far = grid[Math.min(grid.length - 1, 25)]
  let slope = (middle(grid[0]) - middle(far)) / (grid[0].x - far.x)
  let { x } = grid[0]
  let y = settled(page, way < 0 ? x - 3 * step : x, 3 * step, grid[0].y, unit, usual)
  const out: StaffPoint[] = []
  let good = 0
  let blind = 0
  while ((x + way * step - limit) * way <= 0) {
    const next = x + way * step
    // У тому ж рядку далі — інший знайдений шматок: з'єднувати їх чи ні, вирішує модель (joinPiecesWithModel).
    if (others.some((o) => next >= o.minX && next <= o.maxX && o.maxY > Math.min(...y) && o.minY < Math.max(...y))) break
    const ahead = y.map((v) => v + slope * way * step)
    let best = ahead
    let share = seen(page, Math.min(x, next), step, ahead, unit)
    for (const d of [0.5, -0.5, 1, -1, 1.5, -1.5]) {
      const moved = ahead.map((v) => v + d)
      const s = seen(page, Math.min(x, next), step, moved, unit)
      if (s > share + 0.02) [best, share] = [moved, s]
    }
    x = next
    if (share >= SEEN) {
      slope += (0.15 * way * (best[0] - ahead[0])) / step
      y = best
      blind = 0
    } else {
      y = ahead
      if (++blind > BLIND) break
    }
    out.push(new StaffPoint(x, y, grid[0].angle))
    if (!blind) good = out.length
  }
  return out.slice(0, good)
}

/** П'ять ліній у смузі сторінки між from і to, яких немає серед знайдених нотоносців; like — сусід, форма якого та сама. */
function between(page: Image, like: Staff, from: number, to: number, usual: number): Staff | null {
  const grid = like.grid
  if (grid.length < 60) return null
  const some = grid.filter((_, i) => i % Math.ceil(grid.length / 50) === 0)
  let found: { d: number; u: number; share: number } | null = null
  for (const u of [0.94, 0.97, 1, 1.03, 1.06].map((k) => k * usual))
    for (let d = from - Math.min(...some.map((p) => p.y[0])); d <= to - 4 * u - Math.max(...some.map((p) => p.y[0])); d++) {
      // Видно кожну з п'яти: чотири чужі лінії чи рядок слів — не нотоносець.
      let least = 1
      let sum = 0
      for (let line = 0; line < 5 && least >= EACH; line++) {
        const share = some.reduce((n, p) => n + seen(page, p.x, 2, [p.y[0] + d + line * u], u), 0) / some.length
        least = Math.min(least, share)
        sum += share / 5
      }
      if (least >= EACH && sum >= Math.max(SEEN, found?.share ?? 0)) found = { d, u, share: sum }
    }
  if (!found) return null
  const { d, u } = found
  const middle = grid.length >> 1
  return new Staff(grid.slice(middle - 1, middle + 2).map((p) => new StaffPoint(p.x, [0, 1, 2, 3, 4].map((k) => p.y[0] + d + k * u), p.angle)))
}

/** Нотоносці, яких рушій не знайшов зовсім: шукаємо в кожному проміжку, куди вміщується ще один. */
function lost(staffs: Staff[], page: Image, left: number, right: number, usual: number): Staff[] {
  const out: Staff[] = []
  const rows = [...staffs].sort((a, b) => a.minY - b.minY)
  const add = (like: Staff, from: number, to: number): void => {
    if (to - from < 5 * usual) return
    const seed = between(page, like, from, to, usual)
    if (!seed) return
    const others = [...staffs, ...out]
    const staff = new Staff([
      ...further(seed, -1, left, page, others, usual).reverse(),
      ...seed.grid,
      ...further(seed, 1, right, page, others, usual),
    ])
    if (staff.maxX - staff.minX < 0.5 * (right - left)) return
    out.push(staff)
    add(like, from, staff.minY - 0.5 * usual)
    add(like, staff.maxY + 0.5 * usual, to)
  }
  rows.forEach((staff, i) => {
    if (!i) add(staff, usual, staff.minY - 0.5 * usual)
    const next = rows[i + 1]
    // Поруч у тому ж рядку — друга колонка чи шматок: проміжку між ними немає.
    add(staff, staff.maxY + 0.5 * usual, next ? next.minY - 0.5 * usual : page.height - usual)
  })
  return out
}

/** Чи продовжують (чи вже й перекривають) лінії нотоносця b, що починається правіше, лінії нотоносця a. */
function continues(a: Staff, b: Staff): boolean {
  const unit = Math.min(a.averageUnitSize, b.averageUnitSize)
  if (a.grid.length < 2 || a.grid[0].y.length !== b.grid[0].y.length || b.averageUnitSize > 1.15 * unit || a.averageUnitSize > 1.15 * unit) return false
  if (b.minX - a.maxX > 2 * Math.abs(a.grid[1].x - a.grid[0].x)) return false
  const shared = b.grid.filter((p) => p.x <= a.maxX)
  const pairs = shared.length ? shared.map((p) => [a.getAt(p.x) ?? a.grid[a.grid.length - 1], p]) : [[a.grid[a.grid.length - 1], b.grid[0]]]
  return pairs[0][0].y.every((_, line) => median(pairs.map(([p, q]) => Math.abs(p.y[line] - q.y[line]))) <= 0.35 * unit)
}

/**
 * Шматки, що лежать на тих самих лініях упритул один до одного, — один нотоносець. Чи з'єднувати шматки здалеку, вирішує
 * модель (joinPiecesWithModel), але й таких вона часом не з'єднує — і рядок ставав двома, з хибною тональністю на всіх.
 */
function pieced(staffs: Staff[]): Staff[] {
  const out: Staff[] = []
  for (const staff of [...staffs].sort((a, b) => a.minX - b.minX)) {
    const k = out.findIndex((o) => continues(o, staff))
    if (k < 0) {
      out.push(staff)
      continue
    }
    const before = out[k]
    if (staff.maxX <= before.maxX) continue
    out[k] = new Staff(staff.grid.length > before.grid.length ? [...before.grid.filter((p) => p.x < staff.minX), ...staff.grid] : [...before.grid, ...staff.grid.filter((p) => p.x > before.maxX)])
  }
  return out.length === staffs.length ? staffs : out.sort((a, b) => a.minY - b.minY)
}

/** Дотягнути нотоносці до країв, які є в інших на сторінці, і додати ті, яких не знайдено. */
export function wholeStaffs(staffs: Staff[], page: Image): Staff[] {
  const left = Math.min(...staffs.map((s) => s.minX))
  const right = Math.max(...staffs.map((s) => s.maxX))
  const usual = median(staffs.map((s) => s.averageUnitSize))
  const whole = pieced(
    staffs.map((staff) => {
      const others = staffs.filter((s) => s !== staff)
      const before = further(staff, -1, left, page, others, usual)
      const after = further(staff, 1, right, page, others, usual)
      return before.length || after.length ? new Staff([...before.reverse(), ...staff.grid, ...after]) : staff
    }),
  )
  const more = lost(whole, page, left, right, usual)
  return more.length ? [...whole, ...more].sort((a, b) => a.minY - b.minY) : whole
}
