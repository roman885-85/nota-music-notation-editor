/**
 * Модель шляху MuPDF (fz_path) — щоб контури з pdf.js виходили такими ж, як їх бачив PyMuPDF у Python-сканері.
 *
 * MuPDF не зберігає шлях як є: moveto після moveto зливає, відрізок нульової довжини відкидає (крім першого після
 * moveto — він лишається «виродженим»), криву з опорними точками на кінцях записує відрізком, closepath — ознакою
 * останньої ланки. Обхід (fz_walk_path) розгортає це назад у moveto/lineto/curveto/closepath, а квадратичну криву
 * (у гліфах шрифтів) — у кубічну за правилом третин. Усе з source/fitz/path.c MuPDF 1.28 (AGPL — лише як опис
 * поведінки; код тут свій).
 */

type Cmd = "M" | "L" | "D" | "H" | "V" | "C" | "CV" | "CY" | "Q" | "R"

type Entry = { cmd: Cmd; close: boolean; a: number[] }

export type Walker = {
  moveto(x: number, y: number): void
  lineto(x: number, y: number): void
  curveto(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void
  closepath(): void
  /** Є лише в SVG-пристрою: квадратична крива як є (інакше — кубічною). */
  quadto?(x1: number, y1: number, x2: number, y2: number): void
}

export class FzPath {
  readonly cmds: Entry[] = []
  private cx = 0
  private cy = 0
  private bx = 0
  private by = 0

  get isEmpty(): boolean {
    return this.cmds.length === 0
  }

  private last(): Entry | null {
    return this.cmds.length ? this.cmds[this.cmds.length - 1] : null
  }

  moveto(x: number, y: number) {
    const l = this.last()
    if (l && l.cmd === "M" && !l.close) {
      // moveto за moveto — один
      l.a[0] = x
      l.a[1] = y
    } else this.cmds.push({ cmd: "M", close: false, a: [x, y] })
    this.cx = x
    this.cy = y
    this.bx = x
    this.by = y
  }

  lineto(x: number, y: number) {
    if (!this.cmds.length) return
    const x0 = this.cx
    const y0 = this.cy
    const l = this.last()!
    const afterMove = l.cmd === "M" && !l.close
    // (що завгодно, крім moveto) + відрізок у те саме місце — нічого
    if (!afterMove && x0 === x && y0 === y) return
    if (x0 === x) {
      if (y0 === y) {
        if (!afterMove) return
        this.cmds.push({ cmd: "D", close: false, a: [] })
      } else this.cmds.push({ cmd: "V", close: false, a: [y] })
    } else if (y0 === y) this.cmds.push({ cmd: "H", close: false, a: [x] })
    else this.cmds.push({ cmd: "L", close: false, a: [x, y] })
    this.cx = x
    this.cy = y
  }

  curveto(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) {
    if (!this.cmds.length) return
    const x0 = this.cx
    const y0 = this.cy
    const l = this.last()!
    const afterMove = l.cmd === "M" && !l.close
    if (x0 === x1 && y0 === y1) {
      if (x2 === x3 && y2 === y3) {
        if (x1 === x2 && y1 === y2 && !afterMove) return
        this.lineto(x3, y3)
      } else if (x1 === x2 && y1 === y2) this.lineto(x3, y3)
      else {
        this.cmds.push({ cmd: "CV", close: false, a: [x2, y2, x3, y3] })
        this.cx = x3
        this.cy = y3
      }
      return
    }
    if (x2 === x3 && y2 === y3) {
      if (x1 === x2 && y1 === y2) this.lineto(x3, y3)
      else {
        this.cmds.push({ cmd: "CY", close: false, a: [x1, y1, x3, y3] })
        this.cx = x3
        this.cy = y3
      }
      return
    }
    this.cmds.push({ cmd: "C", close: false, a: [x1, y1, x2, y2, x3, y3] })
    this.cx = x3
    this.cy = y3
  }

  /** Оператор v: перша опорна точка — поточна (fz_curvetov; після виродженого відрізка MuPDF усе одно пише криву). */
  curvetov(x2: number, y2: number, x3: number, y3: number) {
    if (!this.cmds.length) return
    const x0 = this.cx
    const y0 = this.cy
    const l = this.last()!
    const afterMove = l.cmd === "M" && !l.close
    if (x2 === x3 && y2 === y3) {
      if (x0 === x2 && y0 === y2 && !afterMove) return
      this.lineto(x3, y3)
    } else if (x0 === x2 && y0 === y2) this.lineto(x3, y3)
    this.cmds.push({ cmd: "CV", close: false, a: [x2, y2, x3, y3] })
    this.cx = x3
    this.cy = y3
  }

  /** Оператор y: друга опорна точка — кінець (fz_curvetoy). */
  curvetoy(x1: number, y1: number, x3: number, y3: number) {
    if (!this.cmds.length) return
    const x0 = this.cx
    const y0 = this.cy
    const l = this.last()!
    const afterMove = l.cmd === "M" && !l.close
    if (x1 === x3 && y1 === y3) {
      if (x0 === x1 && y0 === y1 && !afterMove) return
      this.lineto(x3, y3)
    }
    this.cmds.push({ cmd: "CY", close: false, a: [x1, y1, x3, y3] })
    this.cx = x3
    this.cy = y3
  }

  quadto(x1: number, y1: number, x2: number, y2: number) {
    if (!this.cmds.length) return
    const x0 = this.cx
    const y0 = this.cy
    // вироджені випадки — як у fz_quadto: опорна точка на одному з кінців — відрізок
    if ((x0 === x1 && y0 === y1) || (x1 === x2 && y1 === y2)) {
      const l = this.last()!
      if (x0 === x2 && y0 === y2 && !(l.cmd === "M" && !l.close)) return
      this.lineto(x2, y2)
      return
    }
    this.cmds.push({ cmd: "Q", close: false, a: [x1, y1, x2, y2] })
    this.cx = x2
    this.cy = y2
  }

  closepath() {
    const l = this.last()
    if (!l) return
    if (l.cmd === "R" || l.close) return
    l.close = true
    this.cx = this.bx
    this.cy = this.by
  }

  rectto(x1: number, y1: number, x2: number, y2: number) {
    const l = this.last()
    if (l && l.cmd === "M" && !l.close) this.cmds.pop()
    this.cmds.push({ cmd: "R", close: false, a: [x1, y1, x2, y2] })
    this.cx = this.bx
    this.cy = this.by
  }

  /** Обхід, як fz_walk_path: H/V/D — відрізки, CV/CY — повні криві, Q — кубічна, якщо обхідник не має quadto. */
  walk(w: Walker) {
    let x = 0
    let y = 0
    let sx = 0
    let sy = 0
    for (const e of this.cmds) {
      const a = e.a
      switch (e.cmd) {
        case "M":
          w.moveto(a[0], a[1])
          x = sx = a[0]
          y = sy = a[1]
          break
        case "L":
          w.lineto(a[0], a[1])
          x = a[0]
          y = a[1]
          break
        case "H":
          w.lineto(a[0], y)
          x = a[0]
          break
        case "V":
          w.lineto(x, a[0])
          y = a[0]
          break
        case "D":
          w.lineto(x, y)
          break
        case "C":
          w.curveto(a[0], a[1], a[2], a[3], a[4], a[5])
          x = a[4]
          y = a[5]
          break
        case "CV":
          w.curveto(x, y, a[0], a[1], a[2], a[3])
          x = a[2]
          y = a[3]
          break
        case "CY":
          w.curveto(a[0], a[1], a[2], a[3], a[2], a[3])
          x = a[2]
          y = a[3]
          break
        case "Q":
          if (w.quadto) w.quadto(a[0], a[1], a[2], a[3])
          else {
            let c2x = a[0] * 2
            let c2y = a[1] * 2
            const c1x = (x + c2x) / 3
            const c1y = (y + c2y) / 3
            c2x = (c2x + a[2]) / 3
            c2y = (c2y + a[3]) / 3
            w.curveto(c1x, c1y, c2x, c2y, a[2], a[3])
          }
          x = a[2]
          y = a[3]
          break
        case "R":
          w.moveto(a[0], a[1])
          w.lineto(a[2], a[1])
          w.lineto(a[2], a[3])
          w.lineto(a[0], a[3])
          w.closepath()
          x = sx = a[0]
          y = sy = a[1]
          break
      }
      if (e.close && e.cmd !== "R") {
        w.closepath()
        x = sx
        y = sy
      }
    }
  }
}

/** Ланка контуру PyMuPDF: 'l' (p0, p1), 'c' (p0, p1, p2, p3), 're' (x0, y0, x1, y1), 'qu' (ul, ur, lr, ll). */
export type TraceItem = { k: "l" | "c" | "re" | "qu"; p: number[] }

export type Traced = { items: TraceItem[]; rect: [number, number, number, number] | null; closePath: boolean }

/**
 * Трасувальник PyMuPDF (jm_lineart: trace_moveto/lineto/curveto/close): точки вже в координатах сторінки.
 * Рамка — перша точка moveto й кінці ланок (замикальний відрізок і дальші moveto її не розширюють);
 * три відрізки й замикання — прямокутник 're' (перший відрізок горизонтальний); в обведенні чотири відрізки
 * в замкнений многокутник — 'qu'.
 */
export function trace(path: FzPath, isFill: boolean, xf: (x: number, y: number) => [number, number] = (x, y) => [x, y]): Traced {
  const items: TraceItem[] = []
  let rect: [number, number, number, number] | null = null
  let lastX = 0
  let lastY = 0
  let firstX = 0
  let firstY = 0
  let havemove = false
  let linecount = 0
  let closePath = false
  const include = (x: number, y: number) => {
    if (!rect) rect = [x, y, x, y]
    else {
      if (x < rect[0]) rect[0] = x
      if (x > rect[2]) rect[2] = x
      if (y < rect[1]) rect[1] = y
      if (y > rect[3]) rect[3] = y
    }
  }
  const checkrect = (): boolean => {
    linecount = 0
    const n = items.length
    const l0 = items[n - 3].p
    const l2 = items[n - 1].p
    const [llx, lly, lrx, lry] = l0
    const [urx, ury, ulx, uly] = l2
    if (lly !== lry || llx !== ulx || ury !== uly || urx !== lrx) return false
    const r = uly < lry ? [ulx, uly, lrx, lry] : [llx, lly, urx, ury]
    // PyMuPDF віддає Rect унормованим: x0 ≤ x1, y0 ≤ y1
    items.splice(n - 3, 3, { k: "re", p: [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])] })
    return true
  }
  const checkquad = (): boolean => {
    const n = items.length
    const f: number[] = []
    let lpx = 0
    let lpy = 0
    for (let i = 0; i < 4; i++) {
      const p = items[n - 4 + i].p
      f.push(p[0], p[1])
      lpx = p[2]
      lpy = p[3]
    }
    if (lpx !== f[0] || lpy !== f[1]) return false
    linecount = 0
    // ul = f0, ur = f6, ll = f2, lr = f4 — у порядку path_geometry: ul, ur, lr, ll
    items.splice(n - 4, 4, { k: "qu", p: [f[0], f[1], f[6], f[7], f[4], f[5], f[2], f[3]] })
    return true
  }
  path.walk({
    moveto(ux, uy) {
      const [x, y] = xf(ux, uy)
      lastX = x
      lastY = y
      if (!rect) rect = [x, y, x, y]
      firstX = x
      firstY = y
      havemove = true
      linecount = 0
    },
    lineto(ux, uy) {
      const [x, y] = xf(ux, uy)
      include(x, y)
      items.push({ k: "l", p: [lastX, lastY, x, y] })
      lastX = x
      lastY = y
      linecount += 1
      if (linecount === 4 && !isFill) checkquad()
    },
    curveto(ux1, uy1, ux2, uy2, ux3, uy3) {
      const [x1, y1] = xf(ux1, uy1)
      const [x2, y2] = xf(ux2, uy2)
      const [x3, y3] = xf(ux3, uy3)
      linecount = 0
      include(x1, y1)
      include(x2, y2)
      include(x3, y3)
      items.push({ k: "c", p: [lastX, lastY, x1, y1, x2, y2, x3, y3] })
      lastX = x3
      lastY = y3
    },
    closepath() {
      if (linecount === 3 && checkrect()) return
      linecount = 0
      if (havemove) {
        if (firstX !== lastX || firstY !== lastY) {
          items.push({ k: "l", p: [lastX, lastY, firstX, firstY] })
          lastX = firstX
          lastY = firstY
        }
        havemove = false
        closePath = false
      } else closePath = true
    },
  })
  return { items, rect, closePath }
}

/** Ланки → (вид, точки підряд), як vec.path_geometry: 'r' — два кути прямокутника, 'q' — чотири точки. */
export function geometry(items: TraceItem[]): { kind: string; pts: Float64Array } {
  const kind: string[] = []
  const pts: number[] = []
  for (const it of items) {
    if (it.k === "re") {
      kind.push("r")
      pts.push(...it.p)
    } else if (it.k === "qu") {
      kind.push("q")
      pts.push(...it.p)
    } else {
      kind.push(it.k)
      pts.push(...it.p)
    }
  }
  return { kind: kind.join(""), pts: Float64Array.from(pts) }
}

/**
 * Очертання гліфа: шлях → ланки, як fontvec.parse_path читає SVG MuPDF (M/L/C/Q/Z): 'l', 'c' (Q — кубічною),
 * на Z — відрізок до початку, якщо кінець не збігається з ним.
 */
export function glyphGeometry(path: FzPath): { kind: string; pts: Float64Array } {
  const kind: string[] = []
  const pts: number[] = []
  let cx = 0
  let cy = 0
  let sx = 0
  let sy = 0
  path.walk({
    moveto(x, y) {
      cx = sx = x
      cy = sy = y
    },
    lineto(x, y) {
      kind.push("l")
      pts.push(cx, cy, x, y)
      cx = x
      cy = y
    },
    curveto(x1, y1, x2, y2, x3, y3) {
      kind.push("c")
      pts.push(cx, cy, x1, y1, x2, y2, x3, y3)
      cx = x3
      cy = y3
    },
    quadto(x1, y1, x2, y2) {
      // як parse_path: Q → кубічна за правилом 2/3
      const p1x = cx + (2 / 3) * (x1 - cx)
      const p1y = cy + (2 / 3) * (y1 - cy)
      const p2x = x2 + (2 / 3) * (x1 - x2)
      const p2y = y2 + (2 / 3) * (y1 - y2)
      kind.push("c")
      pts.push(cx, cy, p1x, p1y, p2x, p2y, x2, y2)
      cx = x2
      cy = y2
    },
    closepath() {
      if (Math.abs(cx - sx) > 1e-9 || Math.abs(cy - sy) > 1e-9) {
        kind.push("l")
        pts.push(cx, cy, sx, sy)
      }
      cx = sx
      cy = sy
    },
  })
  return { kind: kind.join(""), pts: Float64Array.from(pts) }
}
