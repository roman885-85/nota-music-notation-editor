/**
 * Буквені акорди звучать (власник 26.11: «усі знаки й позначки на нотоносці, крім самих нот, мають впливати на гру —
 * як грав би живий музикант, дотримуючись усього, що написано»). Буква над нотою чи паузою (NoteEvent.h, RestEvent.h)
 * — вказівка акомпаніаторові: гітарист грає цю гармонію, доки не з'явиться наступна буква. У нотах сайту букви є в
 * 920 творах із 1010 (вибірка 07.10), і досі вони лише малювалися.
 *
 * Тут — розбір букви (основа, бас, звуки) і розкладка акорду для гітари; коли й як бити — toMidi (lib/nota/midi.ts).
 *
 * Запис букв — англійський: «B» — сі, «Bb» — сі-бемоль; німецьке «H» — лише показ (meta.chordNames), а «H» у
 * записі теж читається як сі. Так записано й у нотах сайту: у творах із показом «H» буква «B» стоїть у дієзних
 * тональностях (соль-мажор, мі-мінор — 526 разів), «Bb» — у бемольних. Позначення наших збірок: «-9» — мала нона
 * з септимою (A-9 = A7♭9: над акордом у нотах стоїть сі-бемоль), «m7-5» — напівзменшений, «-5» — знижена квінта,
 * «+5» — збільшений, «7sus» — септакорд із квартою, «dim» — зменшений тризвук, «dim7» — зменшений септакорд.
 */

const ROOT: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11, H: 11 }

/** Акорд за буквою: основа (0 — до … 11 — сі), бас (для «C/E» — мі; без риски — основа), звуки — півтони від основи. */
export type ChordSymbol = { root: number; bass: number; tones: number[] }

function pitchClass(l: string, acc: string | undefined): number {
  const a = acc === "#" ? 1 : acc === "##" ? 2 : acc === "b" ? -1 : acc === "bb" ? -2 : 0
  return ((((ROOT[l] ?? 0) + a) % 12) + 12) % 12
}

/**
 * Одна буква: «Am7», «D7/F#», «H7», «Bb», «A-9», «Dm7-5», «Gsus», «C9», «N.C.» (без акорду — акомпанемент мовчить).
 * null — не акорд (запис не розібрано): тоді краще мовчати, ніж грати не ту гармонію.
 */
export function parseChord(text: string): ChordSymbol | "nc" | null {
  const t = text.trim().replace(/♯/g, "#").replace(/♭/g, "b").replace(/[()]/g, "").replace(/\s+/g, "")
  if (!t) return null
  if (/^n\.?c\.?$/i.test(t)) return "nc"
  const m = /^([A-H])(##|bb|#|b)?(.*?)(?:\/([A-H])(##|bb|#|b)?)?$/.exec(t)
  if (!m) return null
  const root = pitchClass(m[1], m[2])
  let s = m[3]
  let third: number | null = 4
  let fifth: number | null = 7
  let seventh: number | null = null
  let major7 = false
  let dim = false
  const add = new Set<number>()
  const eat = (re: RegExp): RegExpExecArray | null => {
    const x = re.exec(s)
    if (x) s = s.slice(x[0].length)
    return x
  }
  // Рід: великий септакорд (maj7, Δ, M7), мінор (m, min, «-» як у джазі — але «-5», «-9» — це знижені звуки),
  // зменшений (dim, °), збільшений (aug, «+» без цифри), напівзменшений (ø).
  if (eat(/^(maj|Maj|MAJ|Δ)/)) {
    major7 = true
    if (!/^\d/.test(s)) seventh = 11
  } else if (eat(/^M(?=\d)/)) major7 = true
  else if (eat(/^M(?![a-z])/)) {
    /* «CM» — мажор */
  } else if (eat(/^(min|mi|m)(?!aj)/) || eat(/^-(?!5|9|11|13)/)) third = 3
  else if (eat(/^(dim|°|o)(?![a-z])/)) {
    dim = true
    third = 3
    fifth = 6
  } else if (eat(/^(aug|\+)(?![0-9])/)) fifth = 8
  else if (eat(/^ø/)) {
    third = 3
    fifth = 6
    seventh = 10
  }
  const sev = () => {
    seventh ??= major7 ? 11 : dim ? 9 : 10
  }
  for (let guard = 0; s && guard < 12; guard++) {
    if (eat(/^6\/?9/)) {
      add.add(9)
      add.add(14)
    } else if (eat(/^sus2/)) third = 2
    else if (eat(/^sus4?/)) third = 5
    else if (eat(/^add(9|2)/)) add.add(14)
    else if (eat(/^add(11|4)/)) add.add(17)
    else if (eat(/^(b|-)5/)) fifth = 6
    else if (eat(/^(#|\+)5/)) fifth = 8
    else if (eat(/^(b|-)9/)) {
      sev()
      add.add(13)
    } else if (eat(/^(#|\+)9/)) {
      sev()
      add.add(15)
    } else if (eat(/^(#|\+)11/)) {
      sev()
      add.add(18)
    } else if (eat(/^(b|-)13/)) {
      sev()
      add.add(20)
    } else if (eat(/^13/)) {
      sev()
      add.add(21)
    } else if (eat(/^11/)) {
      sev()
      add.add(14)
      add.add(17)
    } else if (eat(/^9/)) {
      sev()
      add.add(14)
    } else if (eat(/^7/)) sev()
    else if (eat(/^6/)) add.add(9)
    else if (eat(/^5/)) third = null
    else if (eat(/^(maj|Maj|Δ|M)7?/)) seventh = 11
    else s = s.slice(1)
  }
  const tones = [...new Set([0, third, fifth, seventh, ...add].filter((x): x is number => x !== null))].sort((a, b) => a - b)
  const bass = m[4] ? pitchClass(m[4], m[5]) : root
  return { root, bass, tones }
}

/** Запис над нотою може мати кілька букв («C G» — зміна гармонії під час довгої ноти): кожна окремо. */
export function chordsOf(text: string): (ChordSymbol | "nc" | null)[] {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((x) => parseChord(x))
}

/** Нижня межа верхніх звуків (соль малої) і верхня (до другої): під мелодією, у середині грифа. */
const UPPER_LOW = 55
const UPPER_HIGH = 72

/**
 * Розкладка для гітари: бас (основа чи нота після риски) — у нижній октаві гітари (мі великої … ре-дієз малої,
 * 40–51), над ним — до чотирьох звуків акорду тісно, у середині грифа. Наступний акорд — найближчою розкладкою до
 * попередньої: пальці переходять мало, як у живого гітариста. Коли звуків більше за чотири (дев'ятий акорд), першою
 * відпадає чиста квінта, далі — основа, якщо вона вже звучить у басі.
 */
export function voiceChord(ch: ChordSymbol, prev?: number[]): { bass: number; upper: number[] } {
  const bass = 40 + ((((ch.bass - 40) % 12) + 12) % 12)
  let pcs = [...new Set(ch.tones.map((iv) => (ch.root + iv) % 12))]
  const drop = (pc: number) => {
    if (pcs.length > 4 && pcs.includes(pc)) pcs = pcs.filter((x) => x !== pc)
  }
  if (ch.tones.includes(7)) drop((ch.root + 7) % 12)
  if (ch.bass === ch.root) drop(ch.root)
  if (pcs.length > 4) pcs = pcs.slice(0, 4)
  // Тісне розташування — звуки по колу висот (до, мі, соль), а розкладки — його обернення.
  pcs.sort((a, b) => a - b)
  let best: number[] = []
  let bestCost = Infinity
  for (let r = 0; r < pcs.length; r++) {
    const order = [...pcs.slice(r), ...pcs.slice(0, r)]
    for (const low of [UPPER_LOW, UPPER_LOW + 5]) {
      const out: number[] = []
      for (const pc of order) {
        const floor = out.length ? out[out.length - 1] + 1 : Math.max(low, bass + 3)
        out.push(floor + ((((pc - floor) % 12) + 12) % 12))
      }
      if (out[out.length - 1] > UPPER_HIGH) continue
      const cost = prev?.length
        ? out.reduce((sum, p) => sum + Math.min(...prev.map((q) => Math.abs(p - q))), 0) + prev.reduce((sum, q) => sum + Math.min(...out.map((p) => Math.abs(p - q))), 0)
        : Math.abs(out.reduce((a, b) => a + b, 0) / out.length - 61)
      if (cost < bestCost) {
        bestCost = cost
        best = out
      }
    }
  }
  if (!best.length) {
    // Жодна розкладка не влізла під до другої (рідкісний широкий акорд): тісно від нижньої межі.
    for (const pc of pcs) {
      const floor = best.length ? best[best.length - 1] + 1 : UPPER_LOW
      best.push(floor + ((((pc - floor) % 12) + 12) % 12))
    }
  }
  return { bass, upper: best }
}

/** Квінта акорду для «перемінного баса» (на третій долі в 4/4): чиста, знижена чи збільшена; немає — основа. */
export function fifthOf(ch: ChordSymbol): number {
  const f = ch.tones.find((iv) => iv === 7) ?? ch.tones.find((iv) => iv === 6 || iv === 8)
  return f === undefined ? ch.root : (ch.root + f) % 12
}
