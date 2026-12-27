/**
 * Числова частина «живих нот» (lib/nota/live/engine.ts): фільтр гулу, зміна висоти на кілька центів, пошук місця стику
 * й саме склеювання. Усе — рівно ті самі дії, що в пробі tools/sound/live/proto.py (numpy / scipy), звук якої власник
 * почув і схвалив 26.12: перевірка збігу — tools/sound/live/parity.ts.
 *
 * Нічого тут не «створює» звук: фільтр зрізає гул кімнати нижче ноти, сплайн переставляє ті самі зразки запису на
 * частки семпла (стрій, сусідня клавіша), стик — коротке перехресне згасання двох місць ТОГО САМОГО запису.
 */

export type Sos = { b0: number; b1: number; b2: number; a1: number; a2: number }[]

/** Баттерворт 4-го порядку, верхніх частот: дві ланки другого порядку (scipy.signal.butter(4, f, 'highpass', output='sos')). */
export function butterHighpass4(f: number, sr: number): Sos {
  const w = (2 * Math.PI * f) / sr
  const c = Math.cos(w)
  const s = Math.sin(w)
  // Добротності ланок: 1 / (2·cos(π/8)) і 1 / (2·cos(3π/8)); спершу та, чиї полюси далі від кола (як у scipy).
  return [0.541196100146197, 1.3065629648763766].map((q) => {
    const alpha = s / (2 * q)
    const a0 = 1 + alpha
    return { b0: (1 + c) / 2 / a0, b1: -(1 + c) / a0, b2: (1 + c) / 2 / a0, a1: (-2 * c) / a0, a2: (1 - alpha) / a0 }
  })
}

/**
 * Фільтр без зсуву в часі: туди й назад (scipy.signal.sosfiltfilt — краї продовжено непарним відбиттям на 15 зразків,
 * початковий стан — усталений). Повертає новий масив тієї самої довжини.
 */
export function sosfiltfilt(sos: Sos, x: ArrayLike<number>): Float64Array {
  const n = x.length
  const edge = 3 * (2 * sos.length + 1)
  if (n <= edge) return Float64Array.from(x as ArrayLike<number>)
  const y = new Float64Array(n + 2 * edge)
  for (let i = 0; i < edge; i++) y[i] = 2 * x[0] - x[edge - i]
  for (let i = 0; i < n; i++) y[edge + i] = x[i]
  for (let i = 0; i < edge; i++) y[edge + n + i] = 2 * x[n - 1] - x[n - 2 - i]
  // Усталений стан кожної ланки для сталого входу 1 (sosfilt_zi): друга й далі — з урахуванням підсилення попередніх.
  const zi: [number, number][] = []
  let scale = 1
  for (const q of sos) {
    const z0 = (q.b1 + q.b2 - (q.a1 + q.a2) * q.b0) / (1 + q.a1 + q.a2)
    const z1 = q.b2 - q.a2 * q.b0 - q.a2 * z0
    zi.push([scale * z0, scale * z1])
    scale *= (q.b0 + q.b1 + q.b2) / (1 + q.a1 + q.a2)
  }
  const m = y.length
  const x0 = y[0]
  for (let s = 0; s < sos.length; s++) {
    const { b0, b1, b2, a1, a2 } = sos[s]
    let z0 = zi[s][0] * x0
    let z1 = zi[s][1] * x0
    for (let i = 0; i < m; i++) {
      const v = y[i]
      const o = b0 * v + z0
      z0 = b1 * v - a1 * o + z1
      z1 = b2 * v - a2 * o
      y[i] = o
    }
  }
  const y0 = y[m - 1]
  for (let s = 0; s < sos.length; s++) {
    const { b0, b1, b2, a1, a2 } = sos[s]
    let z0 = zi[s][0] * y0
    let z1 = zi[s][1] * y0
    for (let i = m - 1; i >= 0; i--) {
      const v = y[i]
      const o = b0 * v + z0
      z0 = b1 * v - a1 * o + z1
      z1 = b2 * v - a2 * o
      y[i] = o
    }
  }
  return y.subarray(edge, edge + n)
}

/** Зрізати все нижче f Гц (гул кімнати під нотою); короткий уривок лишається як є (proto.py prep.highpass). */
export function highpass(x: Float64Array, f: number, sr: number): Float64Array {
  return x.length > 64 ? sosfiltfilt(butterHighpass4(f, sr), x) : x
}

/**
 * Ті самі зразки з кроком k (k = 1 — як є; 1,06 — на півтон вище й коротше): кубічний сплайн через усі зразки
 * (scipy.interpolate.CubicSpline, краї «not-a-knot»), помножений на gain. Довжина — як np.arange(0, (n − 2) / k).
 */
export function splineResample(x: Float64Array, k: number, gain = 1): Float64Array {
  const n = x.length
  const N = Math.max(0, Math.ceil((n - 2) / k))
  const out = new Float64Array(N)
  if (n <= 8) {
    for (let j = 0; j < N; j++) {
      const t = j * k
      const i = Math.min(n - 2, Math.floor(t))
      out[j] = (x[i] + (x[i + 1] - x[i]) * (t - i)) * gain
    }
    return out
  }
  // Похідні в кожному зразку: тридіагональна система, прогонка.
  const s = new Float64Array(n)
  const c = new Float64Array(n)
  const m0 = x[1] - x[0]
  const m1 = x[2] - x[1]
  c[0] = 2
  s[0] = (5 * m0 + m1) / 2
  for (let i = 1; i < n - 1; i++) {
    const den = 4 - c[i - 1]
    c[i] = 1 / den
    s[i] = (3 * (x[i + 1] - x[i - 1]) - s[i - 1]) / den
  }
  const ma = x[n - 2] - x[n - 3]
  const mb = x[n - 1] - x[n - 2]
  s[n - 1] = ((ma + 5 * mb) / 2 - 2 * s[n - 2]) / (1 - 2 * c[n - 2])
  for (let i = n - 2; i >= 0; i--) s[i] -= c[i] * s[i + 1]
  for (let j = 0; j < N; j++) {
    const t = j * k
    const i = Math.floor(t)
    const u = t - i
    const m = x[i + 1] - x[i]
    out[j] = (x[i] + u * (s[i] + u * (3 * m - 2 * s[i] - s[i + 1] + u * (s[i] + s[i + 1] - 2 * m)))) * gain
  }
  return out
}

/**
 * Точна мить біля q (у межах періоду хвилі), де хвиля найближча до хвилі біля p. Повертає [мить, схожість 0…1].
 * m — уривок запису, f — частота ноти.
 */
export function seam(m: Float32Array, sr: number, f: number, p: number, q: number): [number, number] {
  const w = Math.trunc(0.02 * sr)
  const r = Math.trunc((0.55 * sr) / f) + 1
  if (p - w < 0 || p + w > m.length || q - w - r < 0 || q + w + r > m.length) return [q, 0]
  const a0 = p - w
  const z0 = q - w - r
  const len = 2 * w
  let aa = 0
  for (let j = 0; j < len; j++) aa += m[a0 + j] * m[a0 + j]
  // енергія вікна в z — ковзна сума
  let zz = 0
  for (let j = 0; j < len; j++) zz += m[z0 + j] * m[z0 + j]
  let best = -Infinity
  let at = 0
  const lags = 2 * r + 1
  for (let k = 0; k < lags; k++) {
    if (k) zz += m[z0 + k + len - 1] * m[z0 + k + len - 1] - m[z0 + k - 1] * m[z0 + k - 1]
    let c = 0
    const zk = z0 + k
    for (let j = 0; j < len; j++) c += m[zk + j] * m[a0 + j]
    const v = c / (Math.sqrt(Math.max(0, zz) * aa) + 1e-12)
    if (v > best) {
      best = v
      at = k
    }
  }
  return [q - r + at, best]
}

/** Для перевірок: true — шукати стики по одному (як проба), а не пачкою; результат має бути той самий. */
export const SLOW = { on: false }

/**
 * Те саме, що seam() для низки місць p0, p0 + step, … із тим самим зсувом D (q = p + D), але разом: добутки відліків
 * рахуються один раз на блок, а не наново для кожного місця (вікна сусідніх місць перекриваються на 4/5). У 5 разів
 * швидше; числа ті самі з точністю до порядку додавання.
 */
export function seams(m: Float32Array, sr: number, f: number, p0: number, step: number, count: number, D: number): { q: Int32Array; c: Float64Array } {
  const w = Math.trunc(0.02 * sr)
  const r = Math.trunc((0.55 * sr) / f) + 1
  const q = new Int32Array(count)
  const c = new Float64Array(count)
  const len = m.length
  if (SLOW.on || step <= 0 || (2 * w) % step !== 0 || count < 3) {
    for (let j = 0; j < count; j++) {
      const p = p0 + j * step
      const [qq, cc] = seam(m, sr, f, p, p + D)
      q[j] = qq
      c[j] = cc
    }
    return { q, c }
  }
  const per = (2 * w) / step
  // придатні місця — ті, де обидва вікна вміщаються в уривок; вони йдуть підряд
  let jLo = count
  let jHi = 0
  for (let j = 0; j < count; j++) {
    const p = p0 + j * step
    q[j] = p + D
    if (p - w < 0 || p + w > len || p + D - w - r < 0 || p + D + w + r > len) continue
    if (j < jLo) jLo = j
    jHi = j + 1
  }
  if (jLo >= jHi) return { q, c }
  const T0 = p0 - w
  const nb = jHi + per - 1
  // енергія: суми квадратів від початку (для вікна біля q) і по блоках (для вікна біля p)
  const eLo = p0 + jLo * step + D - w - r
  const eHi = p0 + (jHi - 1) * step + D + w + r
  const E = new Float64Array(eHi - eLo + 1)
  for (let t = eLo; t < eHi; t++) E[t - eLo + 1] = E[t - eLo] + m[t] * m[t]
  const B = new Float64Array(nb)
  for (let i = jLo; i < nb; i++) {
    let s = 0
    const a = T0 + i * step
    for (let t = a; t < a + step; t++) s += m[t] * m[t]
    B[i] = s
  }
  const aa = new Float64Array(count)
  for (let j = jLo; j < jHi; j++) {
    let s = 0
    for (let i = j; i < j + per; i++) s += B[i]
    aa[j] = s
  }
  const best = new Float64Array(count).fill(-Infinity)
  const at = new Int32Array(count)
  const lags = 2 * r + 1
  for (let k = 0; k < lags; k++) {
    const l = D - r + k
    for (let i = jLo; i < nb; i++) {
      let s = 0
      const a = T0 + i * step
      const b = a + step
      for (let t = a; t < b; t++) s += m[t] * m[t + l]
      B[i] = s
    }
    for (let j = jLo; j < jHi; j++) {
      let cc = 0
      for (let i = j; i < j + per; i++) cc += B[i]
      const z0 = p0 + j * step + l - w - eLo
      const zz = E[z0 + 2 * w] - E[z0]
      const v = cc / (Math.sqrt(Math.max(0, zz) * aa[j]) + 1e-12)
      if (v > best[j]) {
        best[j] = v
        at[j] = k
      }
    }
  }
  for (let j = jLo; j < jHi; j++) {
    q[j] = p0 + j * step + D - r + at[j]
    c[j] = best[j]
  }
  return { q, c }
}

/** Гучність біля зразка c (±20 мс), дБ. */
export function level(m: Float32Array, sr: number, c: number): number {
  const w = Math.trunc(0.02 * sr)
  const a = Math.max(0, c - w)
  const b = Math.min(m.length, c + w)
  if (b <= a) return -140
  let e = 0
  for (let i = a; i < b; i++) e += m[i] * m[i]
  return 10 * Math.log10(e / (b - a) + 1e-14)
}

export type Parts = [number, number][]

/** Довжина того, що поверне glue() (без самих зразків) — щоб знати місце ноти в партії, ще не склеюючи її. */
export function glueLength(len: number, parts: Parts, X: number): number {
  const h = Math.floor(X / 2)
  let out = -1
  for (let i = 0; i < parts.length; i++) {
    const [a, b] = parts[i]
    const a1 = i ? a - h : a
    const b1 = i + 1 < parts.length ? b + h : b
    const z = Math.max(0, Math.min(b1, len) - Math.max(0, a1))
    if (out < 0) out = z
    else out += z - Math.min(2 * h, z, out)
  }
  return Math.max(0, out)
}

/** Склеїти уривки [(від, до), …] одного запису короткими перехресними згасаннями (довжина X зразків). */
export function glue(m: Float32Array, parts: Parts, X: number): Float64Array {
  const h = Math.floor(X / 2)
  const out = new Float64Array(glueLength(m.length, parts, X))
  let at = -1
  for (let i = 0; i < parts.length; i++) {
    const [a, b] = parts[i]
    const a1 = Math.max(0, i ? a - h : a)
    const b1 = Math.min(m.length, i + 1 < parts.length ? b + h : b)
    const zl = Math.max(0, b1 - a1)
    if (at < 0) {
      for (let j = 0; j < zl; j++) out[j] = m[a1 + j]
      at = zl
      continue
    }
    const n = Math.min(2 * h, zl, at)
    for (let j = 0; j < n; j++) {
      const sn = Math.sin(n > 1 ? (j * (Math.PI / 2)) / (n - 1) : 0)
      const g = sn * sn
      out[at - n + j] = out[at - n + j] * (1 - g) + m[a1 + j] * g
    }
    for (let j = n; j < zl; j++) out[at + j - n] = m[a1 + j]
    at += zl - n
  }
  return out
}

/**
 * Уривок потрібної довжини: від початку до rel — рівно need зразків, далі власне закінчення ноти (rel…end). Зайве
 * вирізається з тягнутого звуку, нестача добирається повтором його шматків — щоразу інших, — а стики стоять там, де
 * хвиля й гучність збігаються. Повертає уривки для glue().
 */
export function shape(m: Float32Array, sr: number, f: number, on: number, rel: number, end: number, need: number): Parts {
  const lo = Math.min(on + Math.trunc(0.045 * sr), rel)
  const hi = rel - Math.trunc(0.012 * sr)
  let d = rel - need
  const step = Math.trunc(0.008 * sr)
  if (Math.abs(d) < 0.004 * sr) return [[0, end]]
  if (d > 0) {
    let best: [number, number, number] | null = null
    const count = Math.max(0, Math.ceil((hi - d + 1 - lo) / step))
    const S = seams(m, sr, f, lo, step, count, d)
    for (let j = 0; j < count; j++) {
      const p = lo + j * step
      const z = (1 - S.c[j]) * 6 + 0.25 * Math.abs(level(m, sr, p) - level(m, sr, S.q[j]))
      if (!best || z < best[0]) best = [z, p, S.q[j]]
    }
    if (!best) {
      // нота коротша за атаку уривка: стик — одразу перед закінченням
      const p = Math.max(Math.trunc(0.01 * sr), need - Math.trunc(0.012 * sr))
      best = [0, p, seam(m, sr, f, p, p + d)[0]]
    }
    return [
      [0, best[1]],
      [best[2], end],
    ]
  }
  d = -d
  const room = hi - lo
  if (room < 0.05 * sr) return [[0, end]]
  const k = Math.ceil(d / (0.6 * room))
  const L = Math.trunc(d / k)
  const C: [number, number, number][] = []
  const count = Math.max(0, Math.ceil((hi - lo - L) / step))
  const S = seams(m, sr, f, lo + L, step, count, -L)
  for (let j = 0; j < count; j++) {
    const e1 = lo + L + j * step
    C.push([(1 - S.c[j]) * 6 + 0.25 * Math.abs(level(m, sr, e1) - level(m, sr, S.q[j])), S.q[j], e1])
  }
  if (!C.length) return [[0, end]]
  C.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2])
  const use: [number, number][] = []
  // різні місця, щоб повтор не впізнавався
  for (const [, s1, e1] of C) if (use.length < k && use.every((u) => Math.abs(e1 - u[1]) > 0.04 * sr)) use.push([s1, e1])
  const n = use.length
  for (let i = 0; i < k - n; i++) use.push(use[i % n])
  const parts: Parts = []
  let at = 0
  for (const [s1, e1] of use.map((u, i) => ({ u, i })).sort((x, y) => x.u[1] - y.u[1] || x.i - y.i).map((x) => x.u)) {
    if (e1 > at + 0.02 * sr) {
      parts.push([at, e1])
      at = s1
    }
  }
  parts.push([at, end])
  return parts
}

/** Медіана (numpy.median: для парної кількості — середнє двох середніх). */
export function median(v: number[]): number {
  if (!v.length) return 0
  const s = [...v].sort((a, b) => a - b)
  const h = s.length >> 1
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2
}

/** Округлення, як у Python: половина — до парного. */
export function roundEven(x: number): number {
  const f = Math.floor(x)
  const d = x - f
  if (d < 0.5) return f
  if (d > 0.5) return f + 1
  return f % 2 === 0 ? f : f + 1
}
