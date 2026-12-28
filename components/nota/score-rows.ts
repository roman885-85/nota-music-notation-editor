/**
 * Намальовані ноти на сторінці: рядок за рядком, кожен своїм рисунком (div.nota-page), і покажчик «ідентифікатор → його
 * елементи». Без React: у партитурі на 34 партії 170 тисяч елементів, і вставляти їх усі разом — завмерти на секунду
 * (власник 28.12: «при открытии больших партий, экран программы зависает»). Тут рядки стають на сторінку в міру
 * готовності, а після правки міняються лише ті, що справді інші.
 *
 * Покажчик — свій у кожного рядка й лише коли з нього щось питають: пошук по всьому рисунку на кожну ноту з'їдав понад
 * половину часу сторінки під час гри (27.12).
 */
/** Скільки рядків намальовано на цій сторінці: значки нот (<defs>) у кожного рядка — зі своїми назвами. */
let names = 0

export class ScoreRow {
  readonly el: HTMLElement
  /** Такти рядка. */
  readonly measures: number[]
  private byId: Map<string, Element[]> | null = null
  /** Цифри табулатури (lib/nota/mei.ts: «Y{подія}f{номер у акорді}») — за подією: світяться разом із нотою. */
  private frets = new Map<string, { n: string; el: Element }[]>()
  private own: Element[] | null = null

  constructor(
    svg: string,
    /** Відбиток рисунка: такий самий — рядок не змінився. */
    readonly mark: number,
  ) {
    const el = document.createElement("div")
    el.className = "nota-page"
    // Висота — наперед з розмірів рисунка: рядок за екраном браузер не розкладає (nota.css .nota-page).
    const size = /<svg[^>]*? viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)
    if (size) el.style.aspectRatio = `${size[1]} / ${size[2]}`
    // Дві однакові назви на сторінці — і браузер шукає кожен значок, перебираючи всі елементи: секунди на партитурі.
    el.innerHTML = svg.replace(/( id="(?:\w+-)?| (?:xlink:)?href="#\w+-)@"/g, `$1n${++names}"`)
    this.el = el
    this.measures = [...svg.matchAll(/ (?:data-)?id="m(\d+)"/g)].map((m) => Number(m[1]))
  }

  get systems(): Element[] {
    return (this.own ??= [...this.el.querySelectorAll("g.system")])
  }

  /** Елементи події, ноти акорду («…n2») чи такту («m5»). */
  find(id: string): Element[] {
    if (!this.byId) {
      this.byId = new Map()
      for (const el of this.el.querySelectorAll("[data-id]")) {
        const name = el.getAttribute("data-id")!
        const fret = /^Y(e[\d_]+)f(\d+)$/.exec(name)
        if (fret) push(this.frets, fret[1], { n: fret[2], el })
        else if (/^(e\d+_|m\d+$)/.test(name)) push(this.byId, name, el)
      }
    }
    const own = this.byId.get(id) ?? []
    const at = id.indexOf("n")
    const frets = this.frets.get(at < 0 ? id : id.slice(0, at))
    if (!frets) return own
    return [...own, ...frets.filter((f) => at < 0 || f.n === id.slice(at + 1)).map((f) => f.el)]
  }
}

export class ScoreRows {
  private list: ScoreRow[] = []
  /** Такт → його рядок. */
  private at = new Map<number, ScoreRow>()

  constructor(
    /** Блок нот: рядки — його діти. */
    private root: HTMLElement,
  ) {}

  get length(): number {
    return this.list.length
  }

  /** Рядки згори донизу — елементи сторінки. */
  get elements(): HTMLElement[] {
    return this.list.map((r) => r.el)
  }

  /** Рядок із рисунка svg, що має стати i-м: незмінений лишається той самий. */
  make(svg: string, i: number): ScoreRow {
    const mark = markOf(svg)
    const old = this.list[i]
    return old?.mark === mark ? old : new ScoreRow(svg, mark)
  }

  /** Ще рядок — унизу. */
  append(row: ScoreRow): void {
    this.list.push(row)
    for (const m of row.measures) this.at.set(m, row)
    this.root.append(row.el)
  }

  /** Новий рядок замість i-го, якщо в ньому ті самі такти; false — нічого не змінилось. */
  put(row: ScoreRow, i: number): boolean {
    const was = this.list[i]
    if (!was || was === row || was.measures.join() !== row.measures.join()) return false
    was.el.replaceWith(row.el)
    this.list[i] = row
    for (const m of row.measures) this.at.set(m, row)
    return true
  }

  /**
   * Майбутній i-й рядок — на сторінку, але поки що невидимий: стане видно разом з усіма (swap). Браузер готує значки нот
   * (<use>) кожного рядка, щойно той потрапив на сторінку, — сто рядків одразу були б чвертю секунди без руху.
   */
  prepare(row: ScoreRow, i: number): void {
    if (this.list[i] === row) return
    row.el.hidden = true
    this.root.insertBefore(row.el, this.list[i]?.el ?? null)
  }

  /** Готували, та не знадобилось: ноти знову інші. */
  forget(): void {
    const mine = new Set<Element>(this.elements)
    for (const el of [...this.root.children]) if (!mine.has(el)) el.remove()
  }

  /** Підготовлені рядки (prepare) замість усіх; ті самі лишаються на місці. */
  swap(rows: ScoreRow[]): void {
    this.list.forEach((was, i) => was !== rows[i] && was.el.remove())
    for (const row of rows) row.el.hidden = false
    this.list = rows
    this.at = new Map(rows.flatMap((row) => row.measures.map((m) => [m, row] as const)))
  }

  clear(): void {
    this.swap([])
    this.forget()
  }

  /** Рядки нот згори донизу. */
  get systems(): Element[] {
    return this.list.flatMap((r) => r.systems)
  }

  /** Елементи події, ноти акорду («…n2») чи такту («m5»); нічого — ще (чи вже) не намальовано. */
  find(id: string): Element[] {
    const m = /^[em](\d+)/.exec(id)
    return (m && this.at.get(Number(m[1]))?.find(id)) || []
  }

  /** Рядок нот, у якому намальовано такт. */
  systemOf(measure: number): Element | null {
    return this.find(`m${measure}`)[0]?.closest("g.system") ?? null
  }
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/** Відбиток рисунка (53 біти): тримати самі рисунки заради порівняння — десятки мегабайтів. */
function markOf(s: string): number {
  let a = 0x811c9dc5
  let b = 0x9e3779b9
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x5bd1e995)
  }
  a ^= a >>> 15
  b ^= b >>> 13
  return (b >>> 11) * 4294967296 + (a >>> 0)
}
