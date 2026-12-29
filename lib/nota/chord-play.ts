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

/** Відкриті струни гітари (клавіші) від шостої, найнижчої. */
const STRINGS = [40, 45, 50, 55, 59, 64]

/**
 * Аплікатури, які знає кожен гітарист (лади від шостої струни, x — не грати), за родом акорду — звуками від основи.
 * Три рухомі форми записано від відкритих струн: мі (основа — на шостій струні), ля (на п'ятій), ре (на четвертій); на
 * інших ладах та сама форма — баре. open — відкриті акорди, яких рухомими формами не взяти, за основою (0 — до).
 */
type Shapes = { e?: string; a?: string; d?: string; open?: Record<number, string> }
const SHAPES: Record<string, Shapes> = {
  "0,4,7": { e: "022100", a: "x02220", d: "xx0232", open: { 0: "x32010", 7: "320003" } },
  "0,3,7": { e: "022000", a: "x02210", d: "xx0231" },
  "0,4,7,10": { e: "020100", a: "x02020", d: "xx0212", open: { 0: "x32310", 7: "320001", 11: "x21202" } },
  "0,3,7,10": { e: "020000", a: "x02010", d: "xx0211", open: { 11: "x20202" } },
  "0,4,7,11": { e: "021100", a: "x02120", d: "xx0222", open: { 0: "x32000", 5: "xx3210", 7: "320002" } },
  "0,3,7,11": { e: "021000", a: "x02110", d: "xx0221" },
  "0,5,7": { e: "022200", a: "x02230", d: "xx0233", open: { 0: "x33011", 7: "330013" } },
  "0,2,7": { a: "x02200", d: "xx0230", open: { 0: "x30013" } },
  "0,5,7,10": { e: "020200", a: "x02030", d: "xx0213" },
  "0,4,7,9": { e: "022120", a: "x02222", d: "xx0202", open: { 0: "x32210", 7: "320000" } },
  "0,3,7,9": { e: "022020", a: "x02212", d: "xx0201" },
  "0,2,4,7": { e: "022102", a: "x02420", open: { 0: "x32030", 7: "320203" } },
  "0,2,4,7,10": { e: "020102", a: "x02423", open: { 0: "x32330" } },
  "0,2,3,7,10": { e: "020002", a: "x02413" },
  "0,1,4,7,10": { e: "020131", a: "x02323" },
  "0,3,6": { a: "x0121x", d: "xx0131" },
  "0,3,6,9": { a: "x01212", d: "xx0101" },
  "0,3,6,10": { a: "x01013", d: "xx0111" },
  "0,4,8": { e: "032110", a: "x03221", d: "xx0332", open: { 0: "x32110" } },
  "0,4,8,10": { e: "0x0110", a: "x03021" },
  "0,4,6,10": { e: "010130", a: "x01023" },
  "0,7": { e: "022xxx", a: "x022xx", d: "xx023x" },
}

const fretsOf = (shape: string, at: number): number[] => [...shape].map((c) => (c === "x" ? -1 : Number(c) + at))

/**
 * Акорд так, як його бере гітарист: лад кожної струни від шостої (−1 — не звучить). Живі записи гітари
 * (lib/nota/live/pluck.ts) — справжні удари по таких самих акордах, тож і ноти для них мають бути гітарні, а не тісна
 * розкладка voiceChord. prev — попередня аплікатура: рука переходить недалеко. Порожньо — такого акорду тут немає.
 */
export function guitarShape(ch: ChordSymbol, prev?: number[]): number[] {
  // Надбудови, яких серед форм немає (тринадцятий, одинадцятий), відпадають по одній, починаючи з найвищої.
  let shapes: Shapes | undefined
  for (const tones = [...ch.tones].sort((a, b) => a - b); tones.length > 1 && !shapes; tones.pop()) shapes = SHAPES[[...new Set(tones.map((x) => x % 12))].sort((a, b) => a - b).join()]
  if (!shapes) return []
  const was = prev?.length ? lowFret(prev) : 0
  let best: number[] = []
  let cost = Infinity
  const offer = (frets: number[], z: number) => {
    const c = z + 0.1 * Math.abs(lowFret(frets) - was)
    if (c < cost) {
      cost = c
      best = frets
    }
  }
  if (shapes.open?.[ch.root]) offer(fretsOf(shapes.open[ch.root], 0), 0)
  // Баре — на вищих ладах важче й глухіше; форма ре далі від відкритих струн — рідкість: у ній лише чотири струни.
  for (const [shape, open, own, far] of [[shapes.e, 4, 0, 1.2], [shapes.a, 9, 0.4, 1.2], [shapes.d, 2, 0.8, 3]] as const) {
    if (!shape) continue
    const at = (((ch.root - open) % 12) + 12) % 12
    offer(fretsOf(shape, at), own + (at ? far : 0) + 0.35 * at)
  }
  if (ch.bass === ch.root) return best
  // «D/F#»: бас — на найнижчій струні, де його дістає рука; струни під ним мовчать, над ним — як в акорді.
  const pcs = new Set(ch.tones.map((iv) => (ch.root + iv) % 12))
  const low = lowFret(best)
  for (let s = 0; s < 4; s++) {
    const f = (((ch.bass - STRINGS[s]) % 12) + 12) % 12
    if (f > Math.max(3, low + 3) || (f && low > 4 && f < low - 1)) continue
    return best.map((x, k) => (k < s ? -1 : k === s ? f : x < 0 && k < 3 && pcs.has(STRINGS[k] % 12) ? 0 : x))
  }
  return best
}

/** Де стоїть рука: найнижчий притиснутий лад (0 — усі струни відкриті). */
const lowFret = (frets: number[]): number => Math.min(...frets.filter((f) => f > 0), 99) % 99

/** Струна (1 — найтонша), лад і клавіша. */
export type Fretted = { string: number; fret: number; key: number }
const fretted = (s: number, fret: number): Fretted => ({ string: 6 - s, fret, key: STRINGS[s] + fret })

/** Що звучить на струнах аплікатури, від найнижчої. */
export const shapeKeys = (frets: number[]): Fretted[] => frets.flatMap((f, s) => (f < 0 ? [] : [fretted(s, f)]))

/**
 * Перемінний бас: на середині такту — квінта акорду під рукою: на нижчій струні поруч (C — соль на шостій, D — відкрита
 * ля) або та, що вже є в аплікатурі вище (G — відкрита ре, F — до на п'ятій). Акорд із чужим басом (D/F#) тримає свій.
 */
export function shapeFifth(frets: number[], ch: ChordSymbol): Fretted {
  const s = frets.findIndex((f) => f >= 0)
  const own = fretted(s, frets[s])
  if (ch.bass !== ch.root) return own
  const pc = fifthOf(ch)
  if (s > 0) for (let f = Math.max(0, frets[s] - 1); f <= frets[s] + 1; f++) if ((STRINGS[s - 1] + f) % 12 === pc) return fretted(s - 1, f)
  for (let k = s + 1; k < 4; k++) if (frets[k] >= 0 && (STRINGS[k] + frets[k]) % 12 === pc) return fretted(k, frets[k])
  return own
}
