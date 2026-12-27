/**
 * Меню вибору інструмента: спершу тип, потім інструмент (власник 12.12: «одним великим списком
 * дуже незручно вибирати»). Попередні записи та інші звучання («Рояль — загальний банк…»)
 * ховаються під своїм інструментом. Без React — щоб перевіряти окремо.
 */
import { INSTRUMENTS, baseProgram } from "./instruments"

export type MenuItem = { program: number; label: string }
export type MenuFamily = MenuItem & { variants: MenuItem[] }
export type MenuCategory = { id: string; label: string; families: MenuFamily[] }

/** Типи по порядку: ключ — група в INSTRUMENTS, label — назва вкладки. */
const CATEGORIES: { id: string; label: string; order: number[] }[] = [
  { id: "Клавішні", label: "Клавішні", order: [0, 1, 3000, 2000, 19, 16, 20, 6, 21, 23] },
  { id: "Струнні", label: "Струнні", order: [40, 41, 42, 43, 32, 48, 49, 45, 46, 107] },
  { id: "Гітари", label: "Гітари", order: [24, 25, 2025, 26, 27, 28, 29, 30, 33, 34] },
  { id: "Дерев'яні духові", label: "Дерев'яні духові", order: [73, 74, 68, 69, 71, 70, 64, 65, 66, 67, 22] },
  { id: "Мідні духові", label: "Мідні духові", order: [56, 57, 60, 58, 61] },
  { id: "Голоси", label: "Голоси", order: [52, 53, 85, 54] },
  { id: "Інше", label: "Дзвони й інше", order: [14, 9, 11, 47] },
]

const DASH = " — "

/** Тип інструмента (ключ групи) за номером програми; варіанти — за тим, чий це варіант. */
export function categoryOf(program: number): string {
  const found = INSTRUMENTS.find((i) => i.program === program) ?? INSTRUMENTS.find((i) => baseProgram(i.program) === baseProgram(program))
  return found?.group ?? "Інше"
}

/** Перелік (типово всі інструменти) — по типах і родинах. */
export function instrumentMenu(items: readonly MenuItem[] = INSTRUMENTS): MenuCategory[] {
  const mains = items.filter((i) => !i.label.includes(DASH))
  const families = new Map<number, MenuFamily>()
  for (const m of mains) families.set(m.program, { program: m.program, label: m.label, variants: [] })
  const alone: MenuFamily[] = []
  for (const item of items) {
    if (!item.label.includes(DASH)) continue
    // Варіант — під інструментом, чию назву несе перед тире («Рояль Kawai — попередній запис v2 (м'якший)» — під
    // роялем Kawai, а не під першим роялем списку; «Хор жіночий — …» — під жіночим хором); інакше — під першим
    // інструментом тієї самої програми.
    const prefix = item.label.slice(0, item.label.indexOf(DASH))
    const same = mains.filter((m) => baseProgram(m.program) === baseProgram(item.program))
    const main = same.find((m) => m.label === prefix) ?? same[0]
    if (main) families.get(main.program)!.variants.push({ program: item.program, label: item.label })
    else alone.push({ program: item.program, label: item.label, variants: [] })
  }
  const all = [...families.values(), ...alone]
  return CATEGORIES.map((c) => {
    // Немає в переліку (12-струнна, жіночий хор) — одразу після інструмента тієї самої програми.
    const rank = (f: MenuFamily) => {
      const i = c.order.indexOf(f.program)
      if (i >= 0) return i
      const near = c.order.indexOf(baseProgram(f.program))
      return near >= 0 ? near + 0.5 : c.order.length
    }
    return { id: c.id, label: c.label, families: all.filter((f) => categoryOf(f.program) === c.id).sort((a, b) => rank(a) - rank(b)) }
  }).filter((c) => c.families.length)
}

/** Коротка назва варіанта: те, що після « — », з великої літери. */
export function variantName(label: string): string {
  const i = label.indexOf(DASH)
  const rest = i < 0 ? label : label.slice(i + DASH.length)
  return rest.charAt(0).toUpperCase() + rest.slice(1)
}
