/**
 * Покажчик намальованих нот: ідентифікатор → його елементи в рисунку. Один прохід після малювання замість пошуку по
 * всьому рисунку на кожну ноту: у партитурі на 34 партії 172 тисячі елементів, і лише пошук нот, що звучать, з'їдав
 * понад половину часу сторінки (27.12 — «во время игры тормозит»).
 */
export class ScoreIndex {
  private byId = new Map<string, Element[]>()
  /** Цифри табулатури (lib/nota/mei.ts: «Y{подія}f{номер у акорді}») — за подією: світяться разом із нотою. */
  private frets = new Map<string, { n: string; el: Element }[]>()
  /** Рядки нот згори донизу. */
  readonly systems: Element[]

  constructor(root: Element) {
    this.systems = [...root.querySelectorAll("g.system")]
    for (const el of root.querySelectorAll('[data-id^="e"], [data-id^="m"], [data-id^="Ye"]')) {
      const id = el.getAttribute("data-id")!
      const fret = /^Y(e[\d_]+)f(\d+)$/.exec(id)
      if (fret) push(this.frets, fret[1], { n: fret[2], el })
      // Решту на «e» й «m» назвав сам Verovio (випадкові літери) — вона не потрібна.
      else if (/^(e\d+_|m\d+$)/.test(id)) push(this.byId, id, el)
    }
    // Рисунок без data-id (давніший рушій нот) — за звичайними id.
    if (!this.byId.size) for (const el of root.querySelectorAll('g[id^="e"], g[id^="m"]')) push(this.byId, el.id, el)
  }

  /** Елементи події, ноти акорду («…n2») чи такту («m5»). */
  find(id: string): Element[] {
    const own = this.byId.get(id) ?? []
    const at = id.indexOf("n")
    const frets = this.frets.get(at < 0 ? id : id.slice(0, at))
    if (!frets) return own
    return [...own, ...frets.filter((f) => at < 0 || f.n === id.slice(at + 1)).map((f) => f.el)]
  }

  /** Рядок нот, у якому намальовано такт. */
  systemOf(measure: number): Element | null {
    return this.byId.get(`m${measure}`)?.[0]?.closest("g.system") ?? null
  }
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}
