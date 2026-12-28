/**
 * Чим грати партії, коли інструмент не вибирала людина (журнал, п. 59; власник 29.09:
 * «автоматичний вибір інструментів за замовчуванням залежно від того, що звучить — це далеко
 * не завжди хор»).
 *
 * Звідки береться «завжди хор»: розпізнавання (Audiveris) кожній партії пише «голос» (53), ABC —
 * без інструмента (грало фортепіано). Тепер за змістом, у такому порядку:
 *  1. підпис партії («Скрипка», «Fl.», «Сопрано»…) — найнадійніше;
 *  2. назва твору («для фортепіано», «органна», «для скрипки», «хор»…) — для партій без підпису;
 *  3. фактура: слова під нотами — хор; у гімні нижній нотоносець без слів — теж хор (тенор і бас);
 *     пара нотоносців без слів після голосу (скрипковий і басовий) — фортепіано; без слів зовсім:
 *     два нотоносці — фортепіано, три — орган, одна мелодія — флейта, один басовий — віолончель,
 *     кілька безіменних — струнні.
 * Вибране тут позначається `auto: true`; людина, міняючи інструмент у редакторі, ставить
 * `auto: false` (lib/nota/edit.ts setPart) — такий вибір автомат більше не чіпає.
 */
import type { NotaDoc, NotaEvent, NotaPart } from "./types"
import { instrumentLabel } from "./instruments"
import { midiOf, parsePitch } from "./music"

/**
 * Ціле слово (кирилиця теж): \b у JavaScript знає лише латиницю — «\bальт» чи «труба\b» не
 * спрацьовували ніколи.
 */
const word = (alt: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt})(?![\\p{L}\\p{N}])`, "u")
/** Основа слова (далі можуть бути будь-які закінчення). */
const stem = (alt: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt})`, "u")

/** Підпис партії → програма General MIDI. Порядок важливий: перше, що впізнали. */
const NAME_RULES: [RegExp, number][] = [
  // Партитури друкують назви італійською, німецькою й французькою («Fagotti», «Posaunen», «Hautbois») — теж упізнаємо.
  [stem("віолонч|виолонч|cello|celli|violoncel"), 42],
  [word("vc|vlc"), 42],
  [stem("контрафагот|contrafagot|kontrafagot|contrabassoon|double bassoon"), 70],
  [stem("контрабас|contrabass|contrabb|kontrabas|kontrabaß|kontrabäss|contrebass|double ?bass"), 43],
  [word("cb"), 43],
  [stem("скрип|violin"), 40],
  [word("vl|vn|vni|violons?"), 40],
  [stem("viola|bratsch"), 41],
  [word("vla|va|viole|violen"), 41],
  [stem("арф|harp|harfe"), 46],
  [word("arpa|arpe"), 46],
  // Партія самої пікколо («Piccolo», «Picc.», «Flauto piccolo», «Флейта-пікколо»); «Fl. 3 (Picc.)» — флейта, що
  // бере пікколо лише місцями (instruments.ts DOUBLINGS).
  [/^(?:flauto )?picc|^ottavino|^(?:флейта[- ]?)?п[іи]кк?оло/u, 72],
  [stem("флейт|flute|flûte|flaut|flöte|piccolo"), 73],
  [word("fl"), 73],
  [stem("гобо|oboe|oboi|hautbois"), 68],
  [word("ob"), 68],
  [stem("кларнет|clarinet|klarinet|bassklarinet"), 71],
  [word("cl"), 71],
  [stem("фагот|bassoon|basson|fagott"), 70],
  [word("fg|bsn"), 70],
  [stem("тромбон|trombon|posaun"), 57],
  [word("tbn|trb"), 57],
  [stem("труб[аиы]|trumpet|tromba|trombe|trompet|корнет|cornet"), 56],
  [word("tpt|tr"), 56],
  [word("туб[аиы]|tuba"), 58],
  [stem("english horn|englischhorn|cor anglais|corno inglese|англійський ріжок|английский рожок"), 69],
  [stem("валторн|french horn|corno|corni|hörner"), 60],
  [word("horns?|hn|cors?"), 60],
  [stem("саксоф|sax"), 65],
  [stem("орган|organ"), 19],
  [word("org"), 19],
  [stem("литавр|timpani|timbales|pauken"), 47],
  // Ударні, прочитані звичайним нотоносцем: коротким стукотом, а не голосом.
  [stem("ударн|percussion|drum|tambourine|бубон"), 115],
  [stem("фортеп|піаніно|пианино|рояль|piano|клавір|клавир|ф-но|ф-п"), 0],
  [word("pf"), 0],
  [stem("бас[- ]?гітар|бас[- ]?гитар|bass guitar|electric bass"), 33],
  // Електрогітара — чиста (у поп- і диско-аранжуваннях — акорди «на рівному» звуці); раніше звучала класичною.
  [stem("електрогітар|электрогитар|electric guitar|elec guitar|el guitar|e gtr|el gtr|elec gtr"), 27],
  [stem("гітар|гитар|guitar"), 24],
  [word("gtr"), 24],
  [stem("баян|акордеон|аккордеон|accordion|гармон"), 21],
  [stem("дзвон|колокол|chimes|bell"), 14],
  [stem("ксилоф|xylophon|glockenspiel|дзвіночк|колокольчик"), 9],
  [stem("хорал|хоров|choir|chorus|голос|voice|vox|вокал|vocal|сопран|soprano|дискант|тенор|tenor|баритон|baritone|мец+о|mezzo|солист|соліст|solo|bkg|backing|trio"), 53],
  [word("хор|chor|cong"), 53],
]

/** «Альт» — і голос, і смичковий: у творі зі словами — голос, без слів — альт (41). */
const ALTO = word("альт|alto|a")
/** «Бас» — і голос, і контрабас/бас-гітара: зі словами — голос; без слів — не вгадуємо. */
const BASS_VOICE = word("бас|баси|басы|bass|basso|bassi|b")

/** Підказка з назви твору — для партій без підпису. */
const TITLE_RULES: { re: RegExp; hint: "piano" | "organ" | "violin" | "flute" | "choir" }[] = [
  { re: stem("орган|organ"), hint: "organ" },
  { re: stem("фортеп|рояль|піаніно|пианино|piano|клавір|клавир"), hint: "piano" },
  { re: stem("скрипк|скрипич|violin"), hint: "violin" },
  { re: stem("флейт|flute"), hint: "flute" },
  { re: new RegExp(`${word("хор").source}|${stem("хорал|хоров|choir|chorus|a cappella|акапел|сатб|satb").source}`, "u"), hint: "choir" },
]

type PartInfo = { index: number; staves: number; clefs: string[]; lyrics: number; notes: number; name: string }

function normalize(s: string | undefined): string {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[.·:,;()«»"'’]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function describe(doc: NotaDoc): PartInfo[] {
  let base = 0
  return doc.parts.map((p, index) => {
    let lyrics = 0
    let notes = 0
    const walk = (list: NotaEvent[]) => {
      for (const e of list) {
        if ("tup" in e) walk(e.e)
        else if ("n" in e) {
          notes++
          if (e.l?.some((x) => x && x !== "_" && /\p{L}/u.test(x))) lyrics++
        }
      }
    }
    for (const m of doc.measures) for (let s = base; s < base + p.staves.length; s++) for (const v of m.s[s]?.v ?? []) walk(v)
    const info = { index, staves: p.staves.length, clefs: p.staves.map((st) => String(st.clef ?? "G")), lyrics, notes, name: normalize(`${p.name ?? ""} ${p.abbr ?? ""}`) }
    base += p.staves.length
    return info
  })
}

/** Програма за підписом партії; null — підпис нічого не каже. */
export function programByName(name: string, vocal: boolean): number | null {
  const n = normalize(name)
  if (!n) return null
  // Спершу назва інструмента: «Bass Clarinet», «Bass Trombone», «Alto Sax» — не голос, хоч і з «bass», «alto».
  for (const [re, program] of NAME_RULES) if (re.test(n)) return program
  if (ALTO.test(n)) return vocal ? 53 : 41
  if (vocal && BASS_VOICE.test(n)) return 53
  // «Bassi» окремою партією без співу — контрабаси.
  if (!vocal && word("bassi").test(n)) return 43
  return null
}

export type AutoContext = {
  /** Назва (і підзаголовок) твору — підказка для партій без підпису. */
  title?: string
  /** Підписи нотоносців з оригіналу (текстовий шар PDF), по порядку партій. */
  labels?: string[]
}

/**
 * Інструменти партій за змістом. Змінює лише партії, які можна: без інструмента, з «голосом»
 * розпізнавання (53) чи вже вибрані автоматично (`auto`); ударні й вибране людиною не чіпає.
 * changes — що вирішено (для журналу перекладу).
 */
export function chooseInstruments(doc: NotaDoc, ctx: AutoContext = {}): { doc: NotaDoc; changes: string[] } {
  const parts = describe(doc)
  // Вільні: не ударні, не вибрані людиною (auto: false), і інструмент — без нього, «голос»
  // розпізнавання (53) чи вже автоматичний.
  const free = (p: NotaPart) => !p.kit && p.auto !== false && (p.program === undefined || p.program === 53 || p.auto === true)
  if (!doc.parts.some(free)) return { doc, changes: [] }
  const vocal = parts.some((p) => p.lyrics >= 8)
  const title = normalize(`${ctx.title ?? doc.meta?.title ?? ""} ${doc.meta?.subtitle ?? ""}`)
  const hint = TITLE_RULES.find((r) => r.re.test(title))?.hint ?? null
  const pick = new Map<number, { program: number; why: string }>()

  // 1. Підписи.
  parts.forEach((p) => {
    const byName = programByName(`${p.name} ${ctx.labels?.[p.index] ?? ""}`, vocal)
    if (byName !== null) pick.set(p.index, { program: byName, why: "за підписом" })
  })
  const rest = parts.filter((p) => !pick.has(p.index))
  // 2–3. Фактура (з підказкою назви).
  if (vocal) {
    // Пара нотоносців без слів наприкінці, після голосу: скрипковий і басовий — фортепіано.
    const tail: PartInfo[] = []
    for (let i = parts.length - 1; i >= 0 && parts[i].lyrics < 8; i--) tail.unshift(parts[i])
    const accompaniment = new Set<number>()
    const firstVoice = parts.findIndex((p) => p.lyrics >= 8)
    if (tail.length && tail[0].index > firstVoice) {
      const grand = tail.some((p) => p.staves >= 2) || (tail.length >= 2 && tail.some((p) => p.clefs[0]?.startsWith("G")) && tail.some((p) => p.clefs.includes("F")))
      // Гімн на двох нотоносцях: слова під верхнім, нижній (басовий) — тенор і бас, це хор.
      const hymnLower = tail.length === 1 && tail[0].staves === 1 && tail[0].clefs[0] === "F" && parts.length === 2
      if (grand && !hymnLower) for (const p of tail) accompaniment.add(p.index)
    }
    for (const p of rest) {
      if (accompaniment.has(p.index)) pick.set(p.index, hint === "organ" ? { program: 19, why: "супровід (органний за назвою)" } : { program: 0, why: "супровід (два нотоносці без слів)" })
      else pick.set(p.index, { program: 53, why: p.lyrics >= 8 ? "слова під нотами — хор" : "голос хору без підписаних слів" })
    }
  } else if (rest.length) {
    const single = rest.every((p) => p.staves === 1)
    for (const p of rest) {
      let program: number
      let why: string
      if (hint === "organ") [program, why] = [19, "органний твір (за назвою)"]
      else if (hint === "choir") [program, why] = [53, "хоровий твір (за назвою)"]
      else if (p.staves >= 3) [program, why] = [19, "три нотоносці — орган"]
      else if (p.staves === 2) [program, why] = [0, "два нотоносці без слів — фортепіано"]
      else if (hint === "piano") [program, why] = [0, "фортепіанний твір (за назвою)"]
      else if (single && rest.length === 2 && rest.some((q) => q.clefs[0]?.startsWith("G")) && rest.some((q) => q.clefs[0] === "F"))
        [program, why] = [0, "скрипковий і басовий нотоносці без слів — фортепіано"]
      else if (rest.length === 1 && p.clefs[0] === "F") [program, why] = [42, "мелодія в басовому ключі — віолончель"]
      else if (rest.length === 1) [program, why] = hint === "violin" ? [40, "мелодія — скрипка (за назвою)"] : [73, "мелодія без слів — флейта"]
      else [program, why] = [48, "кілька безіменних нотоносців — струнні"]
      pick.set(p.index, { program, why })
    }
  }

  // Оркестр (3 смичкові партії й більше поруч із 4 духовими й більше): «Violin I», «Viola», «Violoncello» — це групи
  // музикантів, а не солісти; грає запис групи (48: VSCO 2 CE, групи скрипок, альтів, віолончелей). Сольна скрипка
  // на партії перших скрипок — «одним смичком», не як оркестр (запит власника 14.12: «Dancing Queen» має звучати,
  // як живий оркестр). Контрабас лишається своїм записом (43): у групи низ — той самий тембр, а свій запис глибший.
  const picked = [...pick.values()].map((c) => c.program)
  const strings = picked.filter((p) => p >= 40 && p <= 43).length
  const winds = picked.filter((p) => p >= 56 && p <= 79).length
  if (strings >= 3 && winds >= 4)
    for (const [i, c] of pick) if (c.program >= 40 && c.program <= 42) pick.set(i, { program: 48, why: `${c.why}: оркестрова група` })

  const out: NotaDoc = { ...doc, parts: doc.parts.map((p) => ({ ...p })) }
  const changes: string[] = []
  out.parts.forEach((p, i) => {
    const choice = pick.get(i)
    if (!choice || !free(doc.parts[i])) return
    if (p.program !== choice.program) changes.push(`партія ${i + 1}${p.name ? ` («${p.name}»)` : ""}: ${choice.why}`)
    p.program = choice.program
    p.auto = true
  })
  return { doc: out, changes }
}

/**
 * Пісня пісенника з караоке: мелодія — флейтою, як у програвачі пісенника (обрав власник 29.09,
 * DEFAULT_MELODY_PROGRAM); у файлах там каліопа, тромбон, акордеон… Мелодія — окрема доріжка;
 * після імпорту (партії — від найвищої) це перша партія не фортепіано. Слова імпорт кладе під
 * фортепіано (права рука грає ту саму мелодію й краще збігається зі складами за часом) — тож за
 * словами мелодію не шукаємо.
 */
export function songMelodyInstrument(doc: NotaDoc, program = 73): { doc: NotaDoc; changes: string[] } {
  const index = doc.parts.findIndex((p) => !p.kit && p.program !== undefined && p.program !== 0)
  if (index < 0) return { doc, changes: [] }
  const p = doc.parts[index]
  // Вибране людиною (auto: false) не чіпаємо; флейта вже — нічого робити.
  if (p.auto === false || p.program === program) return { doc, changes: [] }
  const out: NotaDoc = { ...doc, parts: doc.parts.map((q, i) => (i === index ? { ...q, program, auto: true } : q)) }
  return { doc: out, changes: [`мелодія пісні — флейта (у файлі — програма ${p.program})`] }
}

/**
 * Партія мелодії пісні з караоке (мелодія й фортепіано) — та, що не фортепіано, як і в songMelodyInstrument;
 * −1 — окремої мелодії нема (без фортепіано чи саме фортепіано). У «Мінусі» її можна вимкнути.
 */
export function songMelodyPart(doc: NotaDoc): number {
  if (!doc.parts.some((p) => !p.kit && p.program === 0)) return -1
  return doc.parts.findIndex((p) => !p.kit && p.program !== undefined && p.program !== 0)
}

/** Найвища нота туби (фа першої октави): вище записів немає й справжня туба так не грає. */
const TUBA_TOP = 65

/**
 * Інструмент, якому партія не по діапазону (04.10). У MIDI нотного розділу мелодію пісні буває віддано «тубі»
 * (GM 58): ноти до1…фа2 (60–77), а туба вище фа1 не грає — запис довелося б тягнути на октаву вгору, і звучить це
 * «синтезатором» (у базі сайту таких творів було 18 із 46 з тубою). Партія з тубою, чиї ноти здебільшого вище її
 * діапазону, грає іншим інструментом:
 *  - за підписом, коли він називає інший інструмент («Труба В» з програмою туби — труба);
 *  - поруч із фортепіано (мелодія пісні) — флейтою, як у пісеннику (songMelodyInstrument; обрав власник 29.09);
 *  - інакше (духовий склад) — валторною: найближчий м'який мідний у цьому регістрі.
 * Підпис «Туба», який дав сам імпорт за номером програми, міняється на назву нового інструмента; свій підпис
 * лишається. Вибране людиною (auto: false) не чіпаємо.
 */
export function fitInstrumentRange(doc: NotaDoc): { doc: NotaDoc; changes: string[] } {
  const changes: string[] = []
  const hasPiano = doc.parts.some((p) => !p.kit && (p.program === 0 || p.program === 1))
  let base = 0
  const parts = doc.parts.map((p, index) => {
    const from = base
    base += p.staves.length
    if (p.kit || p.program !== 58 || p.auto === false) return p
    let total = 0
    let above = 0
    let top = 0
    const walk = (list: NotaEvent[]) => {
      for (const e of list) {
        if ("tup" in e) walk(e.e)
        else if ("n" in e)
          for (const name of e.n) {
            const pitch = parsePitch(name)
            if (!pitch) continue
            const key = midiOf(pitch) + (p.sounds ?? 0)
            total++
            if (key > TUBA_TOP) above++
            top = Math.max(top, key)
          }
      }
    }
    for (const m of doc.measures) for (let st = from; st < from + p.staves.length; st++) for (const v of m.s[st]?.v ?? []) walk(v)
    // Окремі високі ноти туба ще «дотягне» сусіднім записом; не по діапазону — коли вище фа1 чверть партії.
    if (!total || top <= TUBA_TOP + 2 || above < total / 4) return p
    const named = programByName(`${p.name ?? ""} ${p.abbr ?? ""}`, false)
    const program = named !== null && named !== 58 ? named : hasPiano ? 73 : 60
    const name = named === 58 ? instrumentLabel(program) : p.name
    changes.push(`партія ${index + 1} («${p.name ?? ""}»): туба не грає так високо (до ${top}, вище фа1 — ${Math.round((above / total) * 100)} % нот) — ${instrumentLabel(program).toLowerCase()}`)
    return { ...p, program, auto: true, ...(name !== undefined ? { name } : {}) }
  })
  return changes.length ? { doc: { ...doc, parts }, changes } : { doc, changes }
}
