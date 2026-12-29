/**
 * Які інструменти грають «живими нотами» (lib/nota/live/engine.ts) і де лежать їхні пакети записів
 * (public/live/*.nlp, tools/sound/live/pack.py).
 *
 * Власник 26.12: «используй высококачественные семплы настоящих инструментов и они должны играть, никаких
 * искусственных синтезирований» — і на приклади оркестру з нот живих виконань: «Встраивай». Звичайний звук цих
 * інструментів відтоді — фрази справжніх виконань; попередній (окремі ноти з банку) лишився варіантом
 * NOTES_OFFSET + програма.
 */

/**
 * Місце в групі (струнний оркестр, мідна група): який інструмент сидить, до яких нот дістає й скільки там музикантів.
 */
export type LiveSeat = {
  /** Програма інструмента (40 — скрипка): нею зветься місце. */
  program: number
  /** Пакет записів цього інструмента — той самий, яким він грає сам. */
  url: string
  gain: number
  lo: number
  hi: number
  /** Регістр, де цей інструмент грає охочіше за сусідів (seats.ts). */
  best: readonly [number, number]
  /**
   * Де сидить кожен музикант — зсув панорами від місця рядка (одиниці CC 10). Скільки чисел, стільки музикантів грає кожен
   * голос цього місця, і кожен — своїми записами; перший — ближче до середини: на слабшому пристрої лишається він.
   */
  pans: readonly number[]
}

export type LivePack = {
  /** Назва інструмента в пакеті. */
  inst: string
  /** Пакет записів; у групи (seats) — пакет першого місця, усі — packUrls. */
  url: string
  /**
   * На скільки дБ підняти звук записів, щоб партія звучала так само гучно, як ті самі ноти банком окремих нот: тоді
   * склад лишається зведеним, як був, і живі рядки не вистрибують поруч із рештою (ударні, клавіші, гітари, голоси).
   * Заміряно 26.12 на оркестровій партитурі (34 рядки, 90 с із середини; рядки одного інструмента живими нотами й
   * банком, той самий мікшер; гучність, як її чути, — зважування К; медіана різниць по вікнах 0,4 с):
   * tools/sound/live/doctest.ts --only <програма> --old + tools/sound/live/calib.py. Розкид між вікнами — ±1,5 дБ.
   */
  gain: number
  /**
   * Найнижча й найвища клавіші, для яких у пакеті є записані ноти (з заголовка пакета; tools/sound/live/ranges.ts
   * звіряє). Живими нотами грається нота не далі тону від них (liveCovers): далі запис довелося б зсувати так, що
   * інструмент уже не схожий на себе, — таку ноту грає банк окремих нот того самого інструмента.
   */
  lo: number
  hi: number
  /**
   * Чиї записи з пакета співають цю програму (поле grp нот; немає — усі). Хор — один пакет на чотири партії: жіночий хор
   * бере сопрано й альтів, чоловічий — тенорів і басів, мішаний — усіх. Ноту, якої у своїх немає й на тон убік, беруть
   * у сусідів (рушій: «широкий» набір) — високу ноту тенорів доспівують альти, як у живому хорі.
   */
  groups?: readonly string[]
  /**
   * На скільки півтонів за межі записаного можна зсунути ноту (немає — LIVE_REACH). У сольних голосів — більше: ноту поза
   * записами банк однаково брав би найближчу й так само зсував, але співав би її вже інший співак — посеред тієї самої
   * мелодії. Один голос на всю партію важить більше.
   */
  reach?: number
  /**
   * Гітара: кожну струну записано окремо, і рядок грається по струнах цілими ударами (lib/nota/live/pluck.ts; ноти струн
   * готує lib/nota/midi.ts guitarLive).
   */
  strings?: boolean
  /**
   * Група: кожен голос рядка грають кілька музикантів тих інструментів, які для нього природні, — живими нотами самих цих
   * інструментів (seats.ts). gain — поправка всієї групи, lo…hi — до чого дістають усі місця разом.
   */
  seats?: readonly LiveSeat[]
}

/** Усі пакети записів, якими грає інструмент: свій, а в групи — кожного місця. */
export const packUrls = (p: LivePack): string[] => (p.seats ? [...new Set(p.seats.map((s) => s.url))] : [p.url])

/**
 * Те з пакета, що потрібне рядкові партитури (lib/nota/live/score.ts LineSpec): адреса, гучність, чиї записи. Рядок
 * цілком, і групи теж, — seats.ts lineSpecs.
 */
export const lineSource = (p: LivePack): { url: string; gain: number; groups?: string[] } => ({ url: p.url, gain: p.gain, ...(p.groups ? { groups: [...p.groups] } : {}) })

/** Модуль звукового потоку живих нот; у назві версія — зміна коду дає нову адресу. */
export const LIVE_PROCESSOR = "/live/nota-live-processor-v1.js"
/** Перелік пакетів, що є в програмі: { "packs": ["nota-live-violin-v1.nlp", …] } (desktop/scripts/assets.mjs). */
export const LIVE_INDEX = "/live/index.json"

/** Версія пакетів: у назвах файлів; новий запис — нова версія (старі файли програма тоді не чіпає). */
const LIVE_VERSION = 1

/** Версія запису — з назви його файла (nota-live-violin-v1.nlp → «v1»). */
export const packVersion = (p: LivePack): string | null => /-(v\d+)\.nlp$/.exec(p.url)?.[1] ?? null

/** Бас-кларнет — окремий інструмент у переліку: банк 2 програми кларнета (lib/nota/instruments.ts). */
export const BASS_CLARINET = 2071

/** Жіночий і чоловічий хор — банки 2 і 3 програми 52, чоловічий сольний голос — банк 3 програми 85 (lib/nota/instruments.ts). */
const FEMALE_CHOIR = 2052
const MALE_CHOIR = 3052
const MALE_VOICE = 3085

const pack = (inst: string, gain: number, lo: number, hi: number, groups?: readonly string[]): LivePack => ({
  inst, url: `/live/nota-live-${inst}-v${LIVE_VERSION}.nlp`, gain, lo, hi, ...(groups ? { groups } : {}),
})

/**
 * Програма General MIDI → пакет живих нот. Таблиця коду — для сайту й каталогу бібліотеки (tools/library/build.ts);
 * програма на комп'ютері замінює її тим, що каже каталог (setLivePacks).
 */
export const LIVE_PACKS: Record<number, LivePack> = {
  // Гітари (29.12, власник: «не вижу обновленных инструментов гитар»): справжні удари гітариста GuitarSet, кожна струна
  // окремо (pluck.ts). 25 — з мікрофона; 26 і 27 — ті самі виконання зі звукознімачів кожної струни крізь виміряний відгук
  // справжніх гітарних підсилювачів. 33 — бас-гітара з альбому AlbumDB. Гучність — середина між щільним перебором (жива
  // гітара гучніша за банк на 2–4 дБ) і довгими нотами (тихіша на 1–3: справжня струна згасає швидше).
  25: { ...pack("guitarsteel", -2, 40, 81), strings: true },
  26: { ...pack("guitarjazz", 0.5, 40, 81), strings: true },
  27: { ...pack("guitarclean", 0.5, 40, 81), strings: true },
  33: pack("bassfinger", 0.7, 28, 59),
  40: pack("violin", 4, 55, 89),
  41: pack("viola", -4, 48, 77),
  42: pack("cello", 0.5, 36, 65),
  43: pack("doublebass", 0, 33, 57),
  56: pack("trumpet", -1.5, 51, 82),
  57: pack("trombone", -6, 40, 67),
  58: pack("tuba", -9.5, 28, 55),
  60: pack("horn", 4, 47, 71),
  // Саксофони альт і баритон, англійський ріжок, бас-кларнет (26.12, власник: «перепроверь остальные существующие
  // инструменты и выполни ту же работу»): хорали ChoraleBricks, альт — ще й ансамблі URMP.
  65: pack("saxalto", -4.5, 50, 81),
  67: pack("saxbaritone", -14, 40, 66),
  68: pack("oboe", 2, 58, 86),
  69: pack("englishhorn", -16.5, 55, 71),
  70: pack("bassoon", -2.5, 43, 67),
  71: pack("clarinet", 1.5, 50, 81),
  73: pack("flute", 4.5, 62, 94),
  [BASS_CLARINET]: pack("bassclarinet", -10, 40, 62),
  // Хор (26.12, «…и другие (все инструменты)»): партії живого хору Choral Singing Dataset — шістнадцять співаків, по
  // четверо на партію, три твори a cappella. Нота партії — нота, яку четверо проспівали разом: зі складом тих творів,
  // подихом і переходом до наступної. Межі — з запасом на сусідні партії (groups): жіночий хор нижче соль малої
  // доспівують тенори, чоловічий вище мі першої — альти.
  // Гучність — проти хорів банку на хорових рядках партитури з оркестром (calib.py, 232 с): +1,1 / +0,7 / +1,0 дБ.
  52: pack("choir", 1, 41, 79),
  53: pack("choir", 1, 41, 79),
  [FEMALE_CHOIR]: pack("choir", 1, 48, 79, ["soprano", "alto"]),
  [MALE_CHOIR]: pack("choir", 0.5, 41, 70, ["tenor", "bass"]),
  // Сольні голоси (26.12): по одному співакові VocalSet — сопрано female8 і тенор male3: гами, арпеджіо й довгі ноти на
  // «а», кожна нота — зі своїм вступом, вібрато й переходом. Чому саме ці двоє — tools/sound/live/README.md.
  85: { ...pack("voicefemale", -3.5, 60, 79), reach: 12 },
  [MALE_VOICE]: { ...pack("voicemale", -9.5, 47, 67), reach: 12 },
}

/** Місце групи: інструмент із таблиці вище, його зручний регістр і хто де сидить. */
const seat = (program: number, best: readonly [number, number], pans: readonly number[], gain = 0): LiveSeat => {
  const { url, gain: own, lo, hi } = LIVE_PACKS[program]
  return { program, url, gain: own + gain, lo, hi, best, pans }
}
const group = (inst: string, gain: number, seats: readonly LiveSeat[]): LivePack => ({
  inst, url: seats[0].url, gain, lo: Math.min(...seats.map((s) => s.lo)), hi: Math.max(...seats.map((s) => s.hi)), seats,
})
/**
 * Групи (29.12, власник: «Уверен и остальные многие тоже не обновлены»): «Струнний оркестр» і мідні групи складаються з
 * кількох живих партій — своїх у кожного музиканта, — тими самими записами, що й солісти. До того їх грав банк окремих
 * нот групи, і «вухо» чуло в ньому синтезатор: 0,00–0,08 проти 0,28–0,96 у справжніх груп оркестру (tools/sound/live/README.md,
 * «Групи»). Розсадка — як на сцені: скрипки ліворуч, контрабаси праворуч.
 */
const STRING_ORCHESTRA = group("strings", -2.5, [
  seat(40, [60, 86], [-16, -28]),
  seat(41, [52, 62], [2, -8]),
  seat(42, [38, 53], [16, 26]),
  seat(43, [28, 38], [28]),
])
Object.assign(LIVE_PACKS, {
  48: STRING_ORCHESTRA,
  49: STRING_ORCHESTRA,
  61: group("brass", 0, [seat(56, [60, 79], [-6, 8]), seat(60, [53, 62], [-26, -16]), seat(57, [44, 57], [14, 24]), seat(58, [28, 43], [26])]),
  2056: group("trumpets", 0, [seat(56, [55, 79], [-7, 7])]),
  2057: group("trombones", 1, [seat(57, [44, 64], [-7, 7])]),
  2058: group("tubas", 3, [seat(58, [32, 52], [-5, 5])]),
  2060: group("horns", -1, [seat(60, [50, 68], [-7, 7])]),
} satisfies Record<number, LivePack>)

/**
 * Варіант «окремі ноти» інструмента, що має живі ноти: NOTES_OFFSET + програма (9040 — скрипка банком записів окремих
 * нот, як грала до 26.12). Банку 9 у файлах немає — це лише позначка: звучить та сама програма банку 0, але без
 * живих нот (notesProgram).
 */
export const NOTES_OFFSET = 9000
/**
 * Те саме для інструментів, що самі є варіантом банку (жіночий хор 2052 → 92052): 9000 + 2052 зайняв би номер чужого
 * банку (11052 — банк 11), тож їхня позначка — 90000 + програма. Банків 90–99 у файлах немає.
 */
export const NOTES_OFFSET_WIDE = 90000

/** Номер варіанта «окремі ноти» для програми з живими нотами: 40 → 9040, 2052 → 92052. */
export const notesVariant = (program: number): number => (program < 1000 ? NOTES_OFFSET : NOTES_OFFSET_WIDE) + program

/** Чи це варіант «окремі ноти» (9040, 92052). */
export const isNotesVariant = (program: number): boolean =>
  (program >= NOTES_OFFSET && program < NOTES_OFFSET + 128 && LIVE_PACKS[program - NOTES_OFFSET] !== undefined) ||
  (program >= NOTES_OFFSET_WIDE + 1000 && program < 2 * NOTES_OFFSET_WIDE && LIVE_PACKS[program - NOTES_OFFSET_WIDE] !== undefined)

/** Програма, якою варіант звучить у синтезаторі: 9040 → 40, 92052 → 2052; решта — як є. */
export const notesProgram = (program: number): number => (isNotesVariant(program) ? program - (program < NOTES_OFFSET_WIDE ? NOTES_OFFSET : NOTES_OFFSET_WIDE) : program)

let here: number[] | null = null
const watchers = new Set<() => void>()
/**
 * Живі ноти бібліотеки (програма на комп'ютері, lib/nota/sound-library.ts): який інструмент чим грає і чи завантажено
 * його пакет (here). Таблиця стає рівно такою: чого в каталозі немає, того немає й тут.
 */
export function setLivePacks(list: readonly (LivePack & { program: number; here: boolean })[]) {
  for (const p of Object.keys(LIVE_PACKS)) if (!list.some((l) => l.program === Number(p))) delete LIVE_PACKS[Number(p)]
  for (const { program, here: _, ...pack } of list) LIVE_PACKS[program] = pack
  here = list.filter((l) => l.here).map((l) => l.program)
  for (const cb of [...watchers]) cb()
}
/** Нинішня таблиця — передати потоку-робітнику (score-work.ts): у нього свій примірник цього коду. */
export const livePackList = (): (LivePack & { program: number })[] => Object.entries(LIVE_PACKS).map(([program, p]) => ({ ...p, program: Number(program) }))
/** Програми, чиї пакети завантажено (null — про це каже сервер: LIVE_INDEX). */
export const livePacksHere = (): number[] | null => here
/** Склад живих нот змінився (завантажено чи прибрано набір). */
export function onLivePacks(cb: () => void): () => void {
  watchers.add(cb)
  return () => {
    watchers.delete(cb)
  }
}

/** Пакет живих нот програми (варіант «окремі ноти» його не має). */
export const livePack = (program: number): LivePack | undefined => LIVE_PACKS[program]

/** На скільки півтонів запис можна зсунути, щоб інструмент лишився собою (тон — як у виборі уривків рушія). */
export const LIVE_REACH = 2

/** Чи зіграє пакет програми цю клавішу живою нотою (є запис не далі тону; у сольних голосів — reach). */
export function liveCovers(program: number, key: number): boolean {
  const p = LIVE_PACKS[program]
  const reach = p?.reach ?? LIVE_REACH
  return p !== undefined && key >= p.lo - reach && key <= p.hi + reach
}
