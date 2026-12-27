/**
 * Основи нотного запису для формату Nota: дроби (тривалості рахуємо точно,
 * без округлень — тріолі інакше «пливуть»), висоти, тривалості, розміри й
 * тональності. Без залежностей: працює і в браузері, і на сервері.
 */

// ── Дроби ────────────────────────────────────────────────────────────────────

export type Frac = { n: number; d: number }

function gcd(a: number, b: number): number {
  a = Math.abs(a)
  b = Math.abs(b)
  while (b) [a, b] = [b, a % b]
  return a || 1
}

export function frac(n: number, d = 1): Frac {
  if (d < 0) {
    n = -n
    d = -d
  }
  const g = gcd(n, d)
  return { n: n / g, d: d / g }
}

export const ZERO: Frac = { n: 0, d: 1 }

export function add(a: Frac, b: Frac): Frac {
  return frac(a.n * b.d + b.n * a.d, a.d * b.d)
}

export function sub(a: Frac, b: Frac): Frac {
  return frac(a.n * b.d - b.n * a.d, a.d * b.d)
}

export function mul(a: Frac, b: Frac): Frac {
  return frac(a.n * b.n, a.d * b.d)
}

export function div(a: Frac, b: Frac): Frac {
  return frac(a.n * b.d, a.d * b.n)
}

export function cmp(a: Frac, b: Frac): number {
  return a.n * b.d - b.n * a.d
}

export function toNum(a: Frac): number {
  return a.n / a.d
}

// ── Висоти ───────────────────────────────────────────────────────────────────

export const STEPS = ["C", "D", "E", "F", "G", "A", "B"] as const
export type Step = (typeof STEPS)[number]
/** Півтони натуральних ступенів від до. */
export const STEP_SEMITONES = [0, 2, 4, 5, 7, 9, 11]

export type Pitch = {
  /** 0 — до … 6 — сі. */
  step: number
  /** −2…+2: бемолі й дієзи. */
  alter: number
  /** Октава за науковою нотацією: 4 — перша (до першої октави — C4). */
  octave: number
  /** Нота зв'язана з наступною. */
  tie?: boolean
  /** Показати знак альтерації примусово. */
  force?: boolean
}

const PITCH_RE = /^([A-Ga-g])(##|#|x|bb|b|n)?(-?\d)(!)?(~)?$/

export function parsePitch(text: string): Pitch | null {
  const m = PITCH_RE.exec(text.trim())
  if (!m) return null
  const acc = m[2] ?? ""
  const alter = acc === "#" ? 1 : acc === "##" || acc === "x" ? 2 : acc === "b" ? -1 : acc === "bb" ? -2 : 0
  return {
    step: STEPS.indexOf(m[1].toUpperCase() as Step),
    alter,
    octave: Number(m[3]),
    tie: m[5] === "~" || undefined,
    force: m[4] === "!" || undefined,
  }
}

export function accidentalText(alter: number): string {
  return alter === 1 ? "#" : alter === 2 ? "##" : alter === -1 ? "b" : alter === -2 ? "bb" : ""
}

export function formatPitch(p: Pitch): string {
  return `${STEPS[p.step]}${accidentalText(p.alter)}${p.octave}${p.force ? "!" : ""}${p.tie ? "~" : ""}`
}

export function midiOf(p: Pitch): number {
  return 12 * (p.octave + 1) + STEP_SEMITONES[p.step] + p.alter
}

/** Номер ступеня від до субконтроктави — щоб міряти відстані по нотоносцю. */
export function diatonicOf(p: Pitch): number {
  return p.octave * 7 + p.step
}

export function fromDiatonic(index: number, alter = 0): Pitch {
  const octave = Math.floor(index / 7)
  return { step: index - octave * 7, alter, octave }
}

/** Та сама нота без ліги й примусового знака — для порівнянь. */
export function samePitch(a: Pitch, b: Pitch): boolean {
  return a.step === b.step && a.alter === b.alter && a.octave === b.octave
}

/** Назва для людей: «до», «фа♯» (сольфеджо) чи «C», «F♯». */
const SOLFEGE = ["до", "ре", "мі", "фа", "соль", "ля", "сі"]
export function pitchLabel(p: Pitch, style: "solfege" | "letters" = "solfege"): string {
  const acc = p.alter === 1 ? "♯" : p.alter === 2 ? "𝄪" : p.alter === -1 ? "♭" : p.alter === -2 ? "𝄫" : ""
  return `${style === "solfege" ? SOLFEGE[p.step] : STEPS[p.step]}${acc}`
}

// ── Тривалості ───────────────────────────────────────────────────────────────

export type Dur = {
  /** 1 — ціла, 2 — половинна, 4 — чверть… 0 — бревіс. */
  base: number
  dots: number
  /** Пауза на весь такт. */
  measure?: boolean
}

export const BASES = [0, 1, 2, 4, 8, 16, 32, 64] as const

export function parseDur(text: string): Dur | null {
  const t = String(text ?? "").trim()
  if (t === "m") return { base: 1, dots: 0, measure: true }
  const m = /^(0|1|2|4|8|16|32|64)(\.{0,3})$/.exec(t)
  if (!m) return null
  return { base: Number(m[1]), dots: m[2].length }
}

export function formatDur(d: Dur): string {
  if (d.measure) return "m"
  return `${d.base}${".".repeat(d.dots)}`
}

/** Довжина в цілих нотах (без урахування тріолей). */
export function durValue(d: Dur): Frac {
  const base = d.base === 0 ? frac(2) : frac(1, d.base)
  // крапки: 1 + 1/2 + 1/4 … = 2 − 1/2^dots
  const factor = frac(2 ** (d.dots + 1) - 1, 2 ** d.dots)
  return mul(base, factor)
}

/**
 * Записати довжину однією тривалістю з крапками, якщо можна: 3/8 → "4.".
 * Не вийшло — null (тоді довжину ділять на кілька нот, зв'язаних лігою).
 */
export function durOfValue(value: Frac): Dur | null {
  for (const base of BASES) {
    for (let dots = 0; dots <= 3; dots++) {
      if (cmp(durValue({ base, dots }), value) === 0) return { base, dots }
    }
  }
  return null
}

/**
 * Розкласти довжину на тривалості (від більших до менших) — для пауз і нот,
 * що не вміщаються однією: 5/8 → ["2", "8"].
 */
export function splitValue(value: Frac): Dur[] {
  const out: Dur[] = []
  let rest = value
  let guard = 0
  while (cmp(rest, ZERO) > 0 && guard++ < 32) {
    const one = durOfValue(rest)
    if (one) {
      out.push(one)
      break
    }
    // найбільша проста тривалість, що вміщається
    let picked: Dur | null = null
    for (const base of BASES) {
      const v = durValue({ base, dots: 0 })
      if (cmp(v, rest) <= 0) {
        picked = { base, dots: 0 }
        break
      }
    }
    if (!picked) break
    out.push(picked)
    rest = sub(rest, durValue(picked))
  }
  return out
}

// ── Розмір ───────────────────────────────────────────────────────────────────

/** Розмір; parts — складений розмір («3+2/8»: 5 восьмих, групами 3 і 2). */
export type TimeSig = { beats: number; unit: number; sym?: "common" | "cut"; parts?: number[] }

export function parseTime(text: string | undefined): TimeSig {
  const t = String(text ?? "4/4").trim()
  if (t === "C") return { beats: 4, unit: 4, sym: "common" }
  if (t === "C|") return { beats: 2, unit: 2, sym: "cut" }
  // Складений розмір: «3+2/8», «2+2+3/8».
  const add = /^(\d{1,2}(?:\+\d{1,2})+)\/(\d{1,2})$/.exec(t)
  if (add) {
    const parts = add[1].split("+").map(Number)
    return { beats: parts.reduce((a, b) => a + b, 0), unit: Math.max(1, Number(add[2])), parts }
  }
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(t)
  if (!m) return { beats: 4, unit: 4 }
  return { beats: Math.max(1, Number(m[1])), unit: Math.max(1, Number(m[2])) }
}

export function formatTime(ts: TimeSig): string {
  if (ts.sym === "common") return "C"
  if (ts.sym === "cut") return "C|"
  if (ts.parts?.length) return `${ts.parts.join("+")}/${ts.unit}`
  return `${ts.beats}/${ts.unit}`
}

export function measureLength(ts: TimeSig): Frac {
  return frac(ts.beats, ts.unit)
}

/** Складний розмір (6/8, 9/8, 12/8): доля — четвертна з крапкою. */
export function isCompound(ts: TimeSig): boolean {
  return ts.unit >= 8 && ts.beats % 3 === 0 && ts.beats > 3
}

/** Тривалість долі — для метронома й відліку. */
export function beatValue(ts: TimeSig): Frac {
  return isCompound(ts) ? frac(3, ts.unit) : frac(1, ts.unit)
}

// ── Тональність ──────────────────────────────────────────────────────────────

/** Порядок дієзів: фа, до, соль, ре, ля, мі, сі (номери ступенів). */
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]

/** Яку альтерацію дає ключ ступеню: key — кількість знаків (+ дієзи, − бемолі). */
export function keyAlter(key: number, step: number): number {
  if (key > 0) return SHARP_ORDER.slice(0, key).includes(step) ? 1 : 0
  if (key < 0) return FLAT_ORDER.slice(0, -key).includes(step) ? -1 : 0
  return 0
}

/** Тоніка мажору для кількості знаків: 0 → C, 1 → G, −1 → F… */
export function keyTonic(key: number, mode: "major" | "minor" = "major"): Pitch {
  // рух по квінтах від до: кожна квінта — +4 ступені, +7 півтонів
  const steps = (((key * 4) % 7) + 7) % 7
  const semis = (((key * 7) % 12) + 12) % 12
  let tonic: Pitch = { step: steps, alter: semis - STEP_SEMITONES[steps], octave: 4 }
  if (tonic.alter > 6) tonic.alter -= 12
  if (tonic.alter < -6) tonic.alter += 12
  if (mode === "minor") {
    // паралельний мінор — на малу терцію нижче: −2 ступені, −3 півтони
    const step = (tonic.step + 5) % 7
    const semitone = (STEP_SEMITONES[tonic.step] + tonic.alter - 3 + 12) % 12
    let alter = semitone - STEP_SEMITONES[step]
    if (alter > 6) alter -= 12
    if (alter < -6) alter += 12
    tonic = { step, alter, octave: 4 }
  }
  return tonic
}

/** Назва тональності: «соль мажор», «G major» … */
export function keyName(key: number, mode: "major" | "minor" = "major", style: "solfege" | "letters" = "solfege"): string {
  const tonic = keyTonic(key, mode)
  const name = pitchLabel(tonic, style)
  if (style === "letters") return `${name} ${mode === "minor" ? "minor" : "major"}`
  return `${name} ${mode === "minor" ? "мінор" : "мажор"}`
}

/** Назва висоти мовою програми: «ми♭», «E♭». У словнику — самі ступені, знак дописуємо тут. */
export function pitchTitle(t: (text: string) => string, p: Pitch): string {
  return t(SOLFEGE[p.step]) + pitchLabel(p).slice(SOLFEGE[p.step].length)
}

/** Тональність мовою програми: «ми♭ мажор», «E♭ major» (t(keyName(…)) знаходило в словнику лише одну з тридцяти). */
export function keyTitle(t: (text: string) => string, key: number, mode: "major" | "minor" = "major"): string {
  return `${pitchTitle(t, keyTonic(key, mode))} ${t(mode === "minor" ? "мінор" : "мажор")}`
}
