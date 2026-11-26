/**
 * Слова під нотами після автоматичного переведення: що в них зламано і що
 * можна виправити без людини. Три частини:
 *
 * 0. Словник (Lexicon) — слова й склади з точних джерел (караоке, ABC, текст
 *    пісенника). Не щоб вгадувати слова, а щоб не зашкодити: не прибрати з
 *    нот уривок зі справжніх слів і не «виправити» склад на нісенітницю.
 * 1. Куплети (repairVerses) — куплети-сміття: рядки знаків, уривки з
 *    розпізнавання, порожні номери.
 * 2. Склади (repairSyllables) — склади всередині куплету: знаки замість
 *    складів, слово, розкладене не по складах, латинські двійники, номер
 *    куплету посеред куплету, написи-повтори.
 *
 * Обидві доводки — чисті функції: вхідний документ не змінюється, повертають
 * новий, перелік змін для журналу (changes) і те, що лишено людині (left).
 * Потрібні і переведенню (lib/nota/omr-post.ts, lib/nota-convert.ts), і
 * доводці вже збережених творів (lib/nota/stored-repair.ts), і перевірці
 * якості (lib/nota/audit.ts).
 */

import { cloneDoc } from "./score"
import { syllabify, syllableText } from "./syllables"
import { isNote, isTuplet, type NotaDoc, type NotaEvent, type NoteEvent } from "./types"

// ══ 0. Спільне й словник ════════════════════════════════════════════════════════

const VOWEL = /[aeiouyаеєиіїоуюяыэё]/i
const CYR_VOWEL = /[аеєиіїоуюяыэё]/i
const LAT = /[a-z]/i
const CYR = /[Ѐ-ӿ]/
const PUNCT_ONLY = /^[\p{P}\p{S}\s]+$/u
const EDGES = /^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu
/** Слова з однієї приголосної: прийменники й сполучники, частки («ж», «б», «ль»). */
const CONSONANT_WORD = /^(?:[вкзсйжб]|ль)$/i
/** Частки, після яких буває розділовий знак («где ж,», «если б.»); після прийменника — ні. */
const PARTICLE_WORD = /^(?:[жб]|ль)$/i
/** Розділовий знак, що належить до попереднього слова. */
const TEXT_PUNCT = /^(?:[,.;:!?]|…|\.{3}|[!?]{2,3}|[»”"’][,.;:!?]?|[,.;:!?][»”"’])$/

/** Склад, що справді співається (не порожньо й не продовження розспіву «_»). */
function sung(x: string | null | undefined): x is string {
  return !!x && x !== "_"
}

/** Чи є голосна: з наголосами й діакритикою латиниці («èd», «Mariä»), але «й» — приголосна. */
export function hasVowel(s: string): boolean {
  return VOWEL.test(s.replace(/[йЙ]/g, "").normalize("NFD").replace(/\p{M}/gu, ""))
}

/** Ноти одного голосу (нотоносець s, голос v) через усі такти — з номером такту. */
type Slot = { ev: NoteEvent; m: number }

function streams(doc: NotaDoc): Slot[][] {
  const map = new Map<string, Slot[]>()
  doc.measures.forEach((meas, m) =>
    meas.s.forEach((sm, s) =>
      sm.v.forEach((voice, v) => {
        const key = `${s}:${v}`
        let list = map.get(key)
        if (!list) map.set(key, (list = []))
        const walk = (evs: NotaEvent[]) => {
          for (const e of evs) {
            if (isTuplet(e)) walk(e.e)
            else if (isNote(e)) list!.push({ ev: e, m })
          }
        }
        walk(voice)
      }),
    ),
  )
  return [...map.values()]
}

/**
 * Словник точних джерел: слово (склад) → у скількох різних джерелах (файлах)
 * трапилось. Одне джерело — ще не доказ: одруківка караоке («жи- нь») теж
 * потрапляє сюди, але лише з одного файлу.
 */
export type Lexicon = { words: Map<string, number>; syllables: Map<string, number> }

/** Латинські двійники — кирилицею (лише для порівняння зі словником). */
const LEX_LOOKALIKE: Record<string, string> = { a: "а", c: "с", e: "е", o: "о", p: "р", x: "х", y: "у", b: "в", h: "н", k: "к", m: "м", t: "т", i: "і" }

/**
 * Ключ для словника: лише літери, малими, «ё» як «е». У кириличному тексті
 * слово з самих латинських двійників читається кирилицею («He» — «не»).
 */
export function lexKey(s: string, cyrillic = true): string {
  const k = s.normalize("NFC").replace(/[^\p{L}]/gu, "").toLowerCase().replace(/ё/g, "е")
  if (!cyrillic || !/[a-z]/.test(k)) return k
  const mapped = [...k].map((c) => LEX_LOOKALIKE[c] ?? c).join("")
  return /[a-z]/.test(mapped) ? k : mapped
}

/**
 * Слова рядка складів: «Ду-», «хом», «Свя-», «тым» → «духом», «святым».
 * whole — слово закінчилось (останній склад без дефіса); перше слово рядка
 * може бути хвостом слова, що почалося раніше, — словник це й відсіє.
 */
export function syllableWords(syl: string[], cyrillic = true): { word: string; whole: boolean }[] {
  const out: { word: string; whole: boolean }[] = []
  let cur = ""
  for (const raw of syl) {
    const parts = syllableText(raw).split(/\s+/).filter(Boolean)
    parts.forEach((p, k) => {
      cur += p
      if (k < parts.length - 1 || !/-$/.test(raw)) {
        const word = lexKey(cur, cyrillic)
        if (word) out.push({ word, whole: true })
        cur = ""
      }
    })
  }
  const tail = lexKey(cur, cyrillic)
  if (tail) out.push({ word: tail, whole: false })
  return out
}

/**
 * Словник зі слів творів точних джерел. source — чим відрізняти джерела
 * (nota_scores.source_file: два записи з того самого файлу — одне джерело).
 * Передавати лише твори, де слова набрано, а не розпізнано.
 */
export function buildLexicon(entries: Iterable<{ doc: NotaDoc; source: string }>): Lexicon {
  const words = new Map<string, Set<string>>()
  const syllables = new Map<string, Set<string>>()
  const put = (map: Map<string, Set<string>>, k: string, src: string) => {
    let set = map.get(k)
    if (!set) map.set(k, (set = new Set()))
    set.add(src)
  }
  for (const { doc, source } of entries)
    for (const list of streams(doc)) {
      const verses = Math.max(0, ...list.map((x) => x.ev.l?.length ?? 0))
      for (let v = 0; v < verses; v++) {
        const syl = list.map((x) => x.ev.l?.[v]).filter(sung)
        for (const s of syl) {
          const k = lexKey(syllableText(s), false)
          if (k) put(syllables, k, source)
        }
        for (const w of syllableWords(syl, false)) if (w.whole) put(words, w.word, source)
      }
    }
  const count = (m: Map<string, Set<string>>) => new Map([...m].map(([k, s]) => [k, s.size] as [string, number]))
  return { words: count(words), syllables: count(syllables) }
}

/** Чи є слово в словнику (щонайменше з min різних джерел). */
export function knows(map: Map<string, number>, key: string, min = 1): boolean {
  return (map.get(key) ?? 0) >= min
}

/**
 * Початки складів (приголосні перед голосною), що бувають у російських і
 * українських словах, — з набраного тексту караоке (щонайменше з трьох
 * файлів). Без словника ними перевіряємо, чи склад узагалі можливий: «Нро»,
 * «хсу» — ні.
 */
const ONSETS = new Set(
  (
    "б бв бл бн бр в вб вбл вв вг вгл вгр вд вдв вдн вдр вж вз взв взг взгл взд взн вк вкн вкр вл вм вмр вн вп впл впр " +
    "вр вс всв вск всл всм всп вср вст встр вт втв втр вх вхв вхр вц вч вш г гв гд гл гн гр д дв дл дн др дт дц ж жг " +
    "жд жн з зв зд зк зл зм зн зр к кб кбл кв кг кгр кд кж кз кзл кк кл км кмл кн кп кпр кр кс ксв ксл ксм ксп ксч кт " +
    "ктв ктр кхр кц кч л льн м мгл мгн мл мн мр мч н п пл пн пр пс пт пш р рв с сб сбр св сг сгр сд сж сз ск скв скл " +
    "скр сл см сн сп спл спр ср сс ссв сст ст ств стл стн стр сх схв схр сц сч т тв тд тк ткн ткр тл тн тр тс тц тч тщ " +
    "ф фл х хв хл хм хр ц цв ч чн чр чт чш ш шк шл шн шт щ щн"
  ).split(" "),
)

/** Кириличний склад, що може бути в слові: є голосна, а приголосні перед нею — звичний початок. */
function phonotactic(key: string): boolean {
  const k = key.replace(/[ьъ']/g, "")
  const i = k.search(CYR_VOWEL)
  if (i < 0) return false
  return i === 0 || ONSETS.has(k.slice(0, i))
}

// ══ 1. Куплети ══════════════════════════════════════════════════════════════════

/**
 * Куплети-сміття в словах під нотами.
 *
 * Розпізнавання (Audiveris) нумерує рядки слів у кожній системі окремо, згори
 * донизу. Тому в слова потрапляє те, що куплетом не є:
 *
 * - рядок «слів» із самих знаків — головки нот, ліги, тактові риски,
 *   прочитані як текст: «‚і ) ) ) І ) )», «J J J J», «З- Ч й- З»;
 * - уривок: шматок справжнього рядка, що дістав окремий номер (рядок у
 *   системі трохи перекошений чи зсунутий) і став «куплетом 9» з одним
 *   складом «да-» на триста нот. Справжній куплет він тільки псує: на сайті
 *   це зайвий рядок слів під кількома нотами;
 * - порожні номери: куплет, у якому не лишилося жодного складу (або лише
 *   «_» розспіву), — на сторінці це пустий рядок між куплетами.
 *
 * Частково розпізнаний СПРАВЖНІЙ куплет лишається: від уривка його відрізняє
 * розмір — він порівнянний з іншими куплетами твору. Уривок зі справжніх слів
 * («Ес-ли Ан-гел сам», «мой Спа-си-тель,») теж лишається на місці — це
 * шматок куплету, якому розпізнавання дало не той номер; куди його
 * перенести, вирішить людина (left). Прибирається лише уривок, у якому слів
 * немає («да-», «mm по-»), і дубль рядка, що вже стоїть під тими самими
 * нотами в іншому куплеті. Прибраний текст не губиться мовчки: він іде в
 * журнал (changes), щоб людина в редакторі могла вписати його руками.
 *
 * Уривки прибираються лише в словах із розпізнавання: у ABC, MusicXML, MIDI
 * слова точні, і коротенький куплет там справжній («A-men» окремим рядком).
 * Рядок самих знаків і склад без жодної літери («)», «:‖») — сміття звідки
 * завгодно.
 */

export type VerseRepairOptions = {
  /** Слова з розпізнавання PDF/скану (а не з точного файлу): уривки тоді — сміття. */
  recognized?: boolean
  /**
   * Словник точних джерел: уривок, у якому є його слова, лишається людині.
   * Без словника (переведення) — за виглядом: слово з голосною й звичним
   * початком складу теж вважається справжнім (обережніше).
   */
  lexicon?: Lexicon
  /**
   * Не перенумеровувати куплети. Для творів, де давня доводка викинула
   * справжній куплет: пропуск на його місці має лишитися видимим (такий твір
   * переводять наново).
   */
  keepGaps?: boolean
}

export type VerseRepairResult = { doc: NotaDoc; changes: string[]; left: string[] }

/** Уривок — менше стількох складів… */
const FRAGMENT_MAX = 8
/** …і не більше такої частки найбільшого куплету твору. */
const FRAGMENT_SHARE = 0.25
/** Рядок, у якому схожих на склад менше за цю частку, — не слова. */
const WORDLIKE_MIN = 0.5

const CYR_VOWELS = /[аеёиоуыэюяіїє]/i
const LAT_VOWELS = /[aeiouy]/i
/** Однолітерні слова: прийменники, сполучники, частки («в», «с», «к», «и», «я»…). */
const CYR_ONE = new Set("в к с з у о а и я і й ж б".split(" "))
/** Латинська літера, що в кириличному тексті може бути однолітерним словом («a» — «а», «B» — «В»). */
const LAT_LOOKALIKE_ONE = new Set(["a", "o", "y", "c", "k", "B", "K", "A", "O", "Y", "C"])

function allNotes(doc: NotaDoc): NoteEvent[] {
  const out: NoteEvent[] = []
  const walk = (list: NotaEvent[]) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e)
      else if ("n" in e) out.push(e)
    }
  }
  for (const m of doc.measures) for (const sm of m.s) for (const v of sm.v) walk(v)
  return out
}

/** Чи слова твору переважно кирилицею — тоді окрема латинська літера є помилкою читання. */
function cyrillicText(notes: NoteEvent[]): boolean {
  let cyr = 0
  let lat = 0
  for (const n of notes)
    for (const s of n.l ?? []) {
      if (!sung(s)) continue
      cyr += (s.match(/\p{Script=Cyrillic}/gu) ?? []).length
      lat += (s.match(/\p{Script=Latin}/gu) ?? []).length
    }
  return cyr > 0 && cyr >= lat * 1.5
}

/**
 * Чи схожий склад на склад слова. Не схожі: самі знаки («)», «::», «‚»),
 * знаків більше, ніж літер («і)», «|»»), приголосна-одиначка, що словом не
 * буває («Ч», «ъ»), латинські приголосні в кириличному тексті («J», «mm»).
 * Склади з помилками читання («pa», «K0», «тнт») — схожі: це справжні склади.
 */
export function wordLike(s: string, cyrillicDoc = true): boolean {
  const body = syllableText(s).normalize("NFD").replace(/\p{M}/gu, "").trim()
  const letters = body.match(/\p{L}/gu) ?? []
  if (!letters.length) return false
  const noise = body.replace(/[\p{L}\p{N}\s.,!?;:'’`"«»“”„‚…\-–—_‿]/gu, "").length
  if (noise >= letters.length) return false
  const word = letters.join("")
  const cyr = /\p{Script=Cyrillic}/u.test(word)
  const lat = /\p{Script=Latin}/u.test(word)
  if (cyr && lat) return true // склад, прочитаний упереміш: «Хрнс-тос» з латинськими «с»
  if (cyr) return CYR_VOWELS.test(word) || (word.length === 1 ? CYR_ONE.has(word.toLowerCase()) : true)
  if (lat) {
    if (cyrillicDoc && word.length === 1) return LAT_LOOKALIKE_ONE.has(word)
    return LAT_VOWELS.test(word)
  }
  return true // інші письмена не перевіряємо
}

/** Текст куплету для журналу: «Лю- бовь» → «Лю бовь». */
function verseLogText(syl: string[]): string {
  return syl.map((x) => syllableText(x)).join(" ")
}

/** Слово без пропуску ділиться на два словникові («верносло­во» → «верно», «слово»): розпізнавання загубило межу слів. */
function splitKnown(word: string, lex: Lexicon): string[] | null {
  for (let i = 2; i <= word.length - 2; i++) {
    const a = word.slice(0, i)
    const b = word.slice(i)
    if (knows(lex.words, a) && knows(lex.words, b) && (a.length >= 3 || b.length >= 3)) return [a, b]
  }
  return null
}

/**
 * Справжні слова в уривку. Зі словником — слова, що в ньому є (від двох
 * літер), або склеєні без пропуску два словникові. Без словника — слова від
 * трьох літер, що можуть бути словом (голосна, звичний початок складу, одне
 * письмо). Уривок зі справжніх слів — щонайменше одне слово від трьох літер
 * або два слова; інакше порожньо.
 */
function realWords(syl: string[], cyr: boolean, lex?: Lexicon): string[] {
  const found: string[] = []
  for (const w of syllableWords(syl, cyr)) {
    if (!w.whole || w.word.length < 2) continue
    if (lex) {
      if (knows(lex.words, w.word)) found.push(w.word)
      else if (w.word.length >= 5) found.push(...(splitKnown(w.word, lex) ?? []))
    } else if (w.word.length >= 3 && (cyr ? /^[а-яёіїєґ]+$/.test(w.word) && phonotactic(w.word) : /^[a-z]+$/.test(w.word) && LAT_VOWELS.test(w.word))) found.push(w.word)
  }
  return found.some((w) => w.length >= 3) || found.length >= 2 ? found : []
}

/**
 * Прибрати з нот куплети, яких немає: рядки знаків, уривки без слів (для
 * розпізнаного), порожні номери. Чиста функція: вхідний документ не змінюється.
 */
export function repairVerses(input: NotaDoc, opts: VerseRepairOptions = {}): VerseRepairResult {
  const doc = cloneDoc(input)
  const changes: string[] = []
  const left: string[] = []
  const notes = allNotes(doc).filter((n) => n.l?.length)
  if (!notes.length) return { doc, changes, left }
  const cyrDoc = cyrillicText(notes)

  // 1. Склади із самих знаків («)», «::», «‚», «')», «:‖» із тексту пісенника) —
  //    геть: співати там нічого, а на сторінці це сміття під нотою. Розділовий
  //    знак у набраному тексті («,» окремою нотою в караоке) лишаємо складам
  //    (repairSyllables): його дописують до попереднього слова.
  //    Знак, що стояв там, де слово ще тривало («шо-» + «::»), — на місці
  //    складу, який розпізнавання не прочитало: прибираємо, але кажемо людині.
  const removed: string[] = []
  const lost: string[] = []
  for (const list of streams(doc)) {
    const count = Math.max(0, ...list.map((x) => x.ev.l?.length ?? 0))
    for (let v = 0; v < count; v++) {
      let prev: string | null = null
      for (const { ev, m } of list) {
        const s = ev.l?.[v]
        if (!sung(s)) continue
        if (/[\p{L}\p{N}]/u.test(s) || (!opts.recognized && TEXT_PUNCT.test(syllableText(s).trim()))) {
          prev = s
          continue
        }
        removed.push(s)
        if (prev && /-$/.test(prev) && /\p{L}/u.test(prev)) lost.push(`такт ${m + 1}, куплет ${v + 1}: «${prev}» + «${s}»`)
        ev.l![v] = null
      }
    }
  }
  if (removed.length) changes.push(`зі слів прибрано склади-знаки (${removed.length}): ${removed.slice(0, 12).join(" ")}${removed.length > 12 ? " …" : ""}`)
  if (lost.length) left.push(`після складу з дефісом прибрано знаки — склад, мабуть, загублено, вписати (${lost.length}): ${lost.slice(0, 8).join("; ")}${lost.length > 8 ? "…" : ""}`)

  const verses = Math.max(0, ...notes.map((n) => n.l!.length))
  const syllables = (v: number) => notes.map((n) => n.l![v]).filter(sung)
  const clear = (v: number) => {
    for (const n of notes) if (v < n.l!.length) n.l![v] = null
  }

  // 2. Рядок, де складів майже немає — лише знаки: не слова, звідки б не прийшов.
  const junk: string[] = []
  for (let v = 0; v < verses; v++) {
    const syl = syllables(v)
    if (!syl.length) continue
    const like = syl.filter((s) => wordLike(s, cyrDoc)).length
    if (like >= syl.length * WORDLIKE_MIN) continue
    junk.push(`${v + 1}: «${verseLogText(syl)}»`)
    clear(v)
  }
  if (junk.length) changes.push(`прибрано рядки знаків замість слів (${junk.length}): ${junk.join(" / ")}`)

  // 3. Уривки в розпізнаному: кілька складів там, де справжні куплети мають десятки.
  //    Зі справжніми словами — лишаються людині; дубль рядка іншого куплету під
  //    тими самими нотами й уривок без слів — геть.
  if (opts.recognized) {
    const sizes = Array.from({ length: verses }, (_, v) => syllables(v).length)
    const largest = Math.max(0, ...sizes)
    const cut: string[] = []
    const dup: string[] = []
    const kept: string[] = []
    sizes.forEach((size, v) => {
      if (!size || size >= FRAGMENT_MAX || size > largest * FRAGMENT_SHARE) return
      const syl = syllables(v)
      // Дубль: під кожною нотою уривка той самий склад стоїть і в іншому куплеті.
      const at = notes.filter((n) => sung(n.l![v]))
      const twin = Array.from({ length: verses }, (_, u) => u).find(
        (u) => u !== v && syllables(u).length > size && at.every((n) => sung(n.l![u]) && lexKey(n.l![u]!, cyrDoc) === lexKey(n.l![v]!, cyrDoc)),
      )
      if (twin !== undefined) {
        dup.push(`${v + 1} (= куплет ${twin + 1}): «${verseLogText(syl)}»`)
        clear(v)
        return
      }
      const words = realWords(syl, cyrDoc, opts.lexicon)
      if (words.length) {
        kept.push(`${v + 1}: «${verseLogText(syl)}»`)
        return
      }
      cut.push(`${v + 1}: «${verseLogText(syl)}»`)
      clear(v)
    })
    if (dup.length) changes.push(`прибрано дублі рядків інших куплетів (${dup.length}): ${dup.join(" / ")}`)
    if (cut.length) changes.push(`прибрано уривки замість куплетів (${cut.length}) — вписати в редакторі, де треба: ${cut.join(" / ")}`)
    if (kept.length) left.push(`уривки зі справжніх слів лишено на місці — перевірити, до якого куплету вони належать (${kept.length}): ${kept.join(" / ")}`)
  }

  // 4. Порожні номери: розспів «_» без жодного складу — геть, а куплети після
  //    порожнього зсуваються вгору, щоб на сторінці не лишався пустий рядок.
  //    У точних джерелах (ABC…) порожній номер сам не виникає: там його лишила
  //    давня вада переведення (прибирала справжні куплети) — такий твір треба
  //    перевести наново, а не ховати пропуск перенумерацією (так само keepGaps).
  const keep: number[] = []
  let orphans = 0
  for (let v = 0; v < verses; v++) {
    if (syllables(v).length) {
      keep.push(v)
      continue
    }
    for (const n of notes)
      if (v < n.l!.length && n.l![v] != null) {
        n.l![v] = null
        orphans++
      }
  }
  const shifted = !opts.keepGaps && (opts.recognized || junk.length > 0) && keep.some((v, i) => v !== i)
  for (const n of notes) {
    if (shifted) n.l = keep.map((v) => n.l![v] ?? null)
    while (n.l!.length && n.l![n.l!.length - 1] == null) n.l!.pop()
    if (!n.l!.length) delete n.l
  }
  if (shifted) changes.push(`порожні куплети прибрано, решту перенумеровано: ${keep.map((v, i) => (v !== i ? `${v + 1}→${i + 1}` : null)).filter(Boolean).join(", ")}`)
  else if (orphans) changes.push(`розспів «_» без жодного складу прибрано: ${orphans}`)
  return { doc, changes, left }
}

export type VerseIssue = { code: string; detail: string }

/**
 * Вади куплетів, які ця доводка прибирає, — для перевірки до й після:
 * - «слова-уривок» — так само, як у scripts/audit-nota.mts (складів менше 8
 *   і менше 15 % усіх нот);
 * - «рядок-знаків» — рядок, де схожих на склад менше половини;
 * - «порожній-куплет» — номер без жодного складу між куплетами зі словами;
 * - «склад-знак» — склад без жодної літери й цифри («)», «::»).
 */
export function verseIssues(doc: NotaDoc): VerseIssue[] {
  const out: VerseIssue[] = []
  const all = allNotes(doc)
  const notes = all.filter((n) => n.l?.length)
  if (!notes.length) return out
  const cyrDoc = cyrillicText(notes)
  const verses = Math.max(0, ...notes.map((n) => n.l!.length))
  let lastSung = -1
  const sizes: number[] = []
  for (let v = 0; v < verses; v++) {
    const syl = notes.map((n) => n.l![v]).filter(sung)
    sizes.push(syl.length)
    if (!syl.length) continue
    lastSung = v
    if (syl.length < all.length * 0.15 && syl.length < 8) out.push({ code: "слова-уривок", detail: `куплет ${v + 1}: складів ${syl.length} на ${all.length} нот` })
    if (syl.filter((s) => wordLike(s, cyrDoc)).length < syl.length * WORDLIKE_MIN) out.push({ code: "рядок-знаків", detail: `куплет ${v + 1}: «${verseLogText(syl).slice(0, 60)}»` })
    const sign = syl.find((s) => !/[\p{L}\p{N}]/u.test(s))
    if (sign) out.push({ code: "склад-знак", detail: `куплет ${v + 1}: «${sign}»` })
  }
  sizes.forEach((size, v) => {
    if (!size && v < lastSung) out.push({ code: "порожній-куплет", detail: `куплет ${v + 1}` })
  })
  return out
}

// ══ 2. Склади ═══════════════════════════════════════════════════════════════════

/**
 * Склади під нотами після автоматичного переведення: що в них справді
 * зламано і що можна виправити без людини.
 *
 * «Склад без голосної» — не завжди вада: «в», «к», «с», «з», «й», «ж», «б»,
 * «ль» — цілі слова; «bless-èd» пишуть із наголосом (è — голосна); «A-br'm's»
 * і «Church-'s» так надруковано в англійських збірках. Справжні вади:
 * - знаки замість складу («::», «‘», «»», «:‖») — розпізнавання прочитало
 *   крапки, ліги чи знаки повтору як слова, або караоке підписало ними ноту;
 * - «слово» з приголосної зі сміттям («в.», «=в», «С | '») чи з дефісом
 *   («В-»): прийменник не закінчує речення й не ділиться на склади;
 * - обірване слово: склад із дефісом, після якого слово не продовжується
 *   (кінець куплету, або далі — нове речення з великої літери);
 * - слово, розкладене на ноти не по складах («жиз- нь», «fo- r», «во- сл- овить»,
 *   «пень- е») — так буває в караоке, ABC і тексті з пісенника;
 * - латинські двійники кириличних літер («K0-гда», «xpa-» — «Ко-гда», «хра-»);
 * - номер куплету посеред куплету («1. Thou», «$1D$2 Al-») з імпорту ABC;
 * - напис над нотами, що повторює слова під ними;
 * - уривки, яких із розпізнаного тексту не відновити («Хрнс», «тнт», «mm»), і
 *   прийменник на місці загубленого складу («ве- в пол-»).
 *
 * Виправляємо лише однозначне: знаки прибираємо (розділовий знак дописуємо до
 * попереднього слова), слово ділимо наново, коли голосних стільки ж, скільки
 * нот. Хвіст без голосної приєднуємо до слова з розспівом лише тоді, коли
 * виходить слово зі словника («жиз- нь» → «жизнь»), а не одруківка джерела
 * («жи- нь» — «з» загублено в самому караоке: лишаємо людині). Латинських
 * двійників міняємо на кирилицю, коли виходить можливий склад (зі словника,
 * а без нього — з голосною й звичним початком): «Hex-» (з «Неж-») лишається.
 * Решту лишаємо людині — вгадувати слова не можна. Для розпізнаного тексту
 * (omr) — лише те, що не спирається на сусідні склади: там поряд теж уривки.
 */

/**
 * Що зі складом: "ok"; "слово" — ціле слово без голосної («в», «ль»), не вада;
 * решта — вади: "знаки" (лише розділові знаки й символи), "цифри" (цифри
 * серед літер: «K0», «T110»), "латиниця" (латинські літери в кириличному
 * куплеті), "без-голосної" (літери без жодної голосної: «Хрнс», «mm», «нь»,
 * а також «в.», «=в», «В-»), "обірваний" (склад із дефісом, після якого
 * слово не продовжується: «шо-» в кінці куплету чи перед «Ис-»).
 */
export type SyllableKind = "ok" | "слово" | "знаки" | "цифри" | "латиниця" | "без-голосної" | "обірваний"

/** Англійське скорочення: апостроф між літерами («A-br'm's») чи «'s» окремим складом («Church-'s»). */
const ENGLISH_CONTRACTION = /^[a-z]*[a-z]['’ʼ][a-z]+$|^['’ʼ](?:s|d|m|t|ll|re|ve)$/i

export type SyllableContext = {
  /** Куплет кириличний (кириличних літер більше, ніж латинських). */
  cyrillic?: boolean
  /** Попередній склад куплету закінчився дефісом — слово ще не скінчилось. */
  afterHyphen?: boolean
}

/**
 * Прийменник чи частка без сміття: «в», «(в», «ж,». Прийменник не
 * закінчує речення й не ділиться дефісом («в.», «В-» — уривки), знаки
 * посередині («С | '», «=в») — сміття розпізнавання.
 */
function cleanConsonantWord(raw: string, core: string): boolean {
  if (/-$/.test(raw)) return false
  const body = syllableText(raw).trim()
  const after = PARTICLE_WORD.test(core) ? `[,.;:!?…»"”)]*` : `[»"”)]?`
  return new RegExp(`^[«"„“(]?${core}${after}$`, "iu").test(body)
}

export function syllableKind(raw: string | null | undefined, ctx: SyllableContext = {}): SyllableKind {
  const body = syllableText(raw).trim()
  if (!body || body === "*") return "ok"
  if (PUNCT_ONLY.test(body)) return "знаки"
  const core = body.replace(EDGES, "")
  if (/\d/.test(core)) return "цифри"
  if (LAT.test(core) && (CYR.test(core) || ctx.cyrillic)) return "латиниця"
  if (hasVowel(core)) return "ok"
  // Англійське скорочення: «'s» (Church-'s), «A-br'm's».
  if (ENGLISH_CONTRACTION.test(body) && LAT.test(core) && !CYR.test(core)) return "ok"
  // «ве- в» — слово обірвалось: складу, що стояв на цій ноті, немає.
  if (CONSONANT_WORD.test(core)) return !ctx.afterHyphen && cleanConsonantWord(raw!, core) ? "слово" : "без-голосної"
  return "без-голосної"
}

/** Вади (не "ok" і не "слово"). */
export function isBrokenSyllable(kind: SyllableKind): boolean {
  return kind !== "ok" && kind !== "слово"
}

/** Для кожного куплету: чи він кириличний (за всіма складами твору). */
export function cyrillicVerses(doc: NotaDoc): boolean[] {
  const cyr: number[] = []
  const lat: number[] = []
  for (const list of streams(doc))
    for (const { ev } of list)
      ev.l?.forEach((s, v) => {
        if (!s || s === "_") return
        cyr[v] = (cyr[v] ?? 0) + (s.match(/[Ѐ-ӿ]/g) ?? []).length
        lat[v] = (lat[v] ?? 0) + (s.match(/[a-z]/gi) ?? []).length
      })
  return Array.from({ length: Math.max(cyr.length, lat.length) }, (_, v) => (cyr[v] ?? 0) > (lat[v] ?? 0))
}

/**
 * Склад із дефісом, після якого слово не продовжується: наступного складу в
 * куплеті немає, або він починає нове речення (велика літера), а сам склад —
 * не великими літерами. Так лишається «шо-», коли склад після нього був
 * знаками («::») і його прибрано, чи розпізнавання його загубило.
 */
function danglingHyphen(raw: string, next: string | null): boolean {
  if (!/-$/.test(raw)) return false
  const body = syllableText(raw)
  if (!/\p{L}/u.test(body)) return false
  // «full,-» — тире після розділового знака, а не перенос.
  if (/[,.;:!?]$/.test(body)) return false
  if (next === null) return true
  const first = syllableText(next).replace(/^[\p{P}\p{S}\s]+/u, "")[0] ?? ""
  return /\p{Lu}/u.test(first) && body !== body.toUpperCase()
}

/** Зламаний склад у творі — для перевірки якості. */
export type BrokenSyllable = { verse: number; measure: number; text: string; kind: SyllableKind }

/** Усі склади твору, що є вадами (див. SyllableKind). */
export function brokenSyllables(doc: NotaDoc): BrokenSyllable[] {
  const out: BrokenSyllable[] = []
  const cyr = cyrillicVerses(doc)
  for (const list of streams(doc)) {
    const verses = Math.max(0, ...list.map((x) => x.ev.l?.length ?? 0))
    for (let v = 0; v < verses; v++) {
      const row = list.map((x, i) => ({ raw: x.ev.l?.[v], m: x.m, i })).filter((x): x is { raw: string; m: number; i: number } => sung(x.raw))
      row.forEach(({ raw, m }, k) => {
        const prev = k > 0 ? row[k - 1].raw : null
        let kind = syllableKind(raw, { cyrillic: cyr[v], afterHyphen: !!prev && /-$/.test(prev) })
        if (!isBrokenSyllable(kind) && danglingHyphen(raw, row[k + 1]?.raw ?? null)) kind = "обірваний"
        if (isBrokenSyllable(kind)) out.push({ verse: v, measure: m, text: syllableText(raw), kind })
      })
    }
  }
  return out
}

// ── Ремарки, що повторюють слова ──────────────────────────────────────────────

/** Склад для порівняння: без дефіса, розспіву й розділових знаків, малими, «ё» як «е». */
function bare(s: string): string {
  return s.replace(/[^\p{L}]/gu, "").toLowerCase().replace(/ё/g, "е")
}

/**
 * Ремарка над нотою, що слово в слово повторює склади під цією й наступними
 * нотами голосу («Бог ме- ня.» над «Бог», «ме-», «ня.»): розпізнавання
 * прочитало рядок слів двічі — і як слова, і як напис. Такий напис нічого не
 * додає, лише затуляє ноти; прибираємо. Напис, що хоч у чомусь відрізняється,
 * лишається (може, правильний саме він) — його побачить людина.
 * Змінює doc на місці; повертає прибрані написи.
 */
export function dropDuplicateRemarks(doc: NotaDoc): { measure: number; text: string }[] {
  const dropped: { measure: number; text: string }[] = []
  for (const list of streams(doc)) {
    list.forEach(({ ev, m }, i) => {
      if (!ev.txt || !ev.l?.some((x) => x && x !== "_")) return
      const tokens = ev.txt.trim().split(/\s+/).map(bare)
      if (!tokens.length || tokens.some((t) => !t)) return
      const verses = Math.max(0, ...list.slice(i, i + tokens.length).map((x) => x.ev.l?.length ?? 0))
      for (let v = 0; v < verses; v++) {
        // Склади куплету v від цієї ноти (ноти без складу чи з розспівом пропускаємо).
        const row: string[] = []
        for (let k = i; k < list.length && row.length < tokens.length; k++) {
          const s = list[k].ev.l?.[v]
          if (k === i && (!s || s === "_")) break
          if (s && s !== "_") row.push(bare(s))
        }
        if (row.length === tokens.length && row.every((s, k) => s === tokens[k])) {
          dropped.push({ measure: m, text: ev.txt })
          delete ev.txt
          return
        }
      }
    })
  }
  return dropped
}

// ── Виправлення ───────────────────────────────────────────────────────────────

export type SyllableRepairOptions = {
  /**
   * Звідки ноти: "omr" (розпізнавання), "midi", "abc", "musicxml". Для
   * розпізнаного тексту дописувати знаки й хвости до сусідніх складів не
   * можна: там поряд теж уривки, і з них вийшло б нове сміття. Невідоме
   * джерело — як розпізнавання (найобережніше).
   */
  source?: string
  /**
   * Словник точних джерел (buildLexicon). Із ним латиницю міняємо на
   * кирилицю лише тоді, коли склад є в набраних текстах, а хвіст приєднуємо,
   * лише коли виходить слово з них. Без словника — латиницю за виглядом
   * складу, а хвости не чіпаємо зовсім (одруківку від слова не відрізнити).
   */
  lexicon?: Lexicon
}

/**
 * Роди виправлень: напис-повтор, номер куплету в складі, знак до слова, знак
 * прибрано, латиниця → кирилиця, слово поділено наново, хвіст слова, «пень-е» → «пе-нье».
 */
export type SyllableRepairKind = "напис-повтор" | "номер" | "знак-до-слова" | "знак-прибрано" | "латиниця" | "переділ" | "хвіст" | "ь-склад"

export type SyllableRepairResult = {
  doc: NotaDoc
  /** Що змінено: «такт 14, куплет 2: «вой-» + «,» → «вой,»». */
  changes: string[]
  /** Рід кожної зміни — у тому ж порядку, що changes. */
  kinds: SyllableRepairKind[]
  /** Що лишено людині (вгадувати не стали). */
  left: string[]
}

/**
 * Джерело для repairSyllables за рядком nota_scores: якщо слова в MIDI взято з
 * надрукованих нот (addLyricsFromScan у lib/nota-convert.ts, журнал «слова взято
 * з надрукованих нот»), це розпізнаний текст — правила як для розпізнавання.
 */
export function repairSource(row: { source: string; log?: string | null }): string {
  return /слова взято з надрукованих нот/.test(row.log ?? "") ? "omr" : row.source
}

/** Латинські літери, що на письмі не відрізняються від кириличних. */
const LOOKALIKE: Record<string, string> = {
  a: "а", c: "с", e: "е", o: "о", p: "р", x: "х", y: "у",
  A: "А", B: "В", C: "С", E: "Е", H: "Н", K: "К", M: "М", O: "О", P: "Р", T: "Т", X: "Х", Y: "У",
}

/**
 * «K0-» → «Ко-», «xpa-» → «хра-», «B» → «В». null — якщо є літера без двійника
 * (m, J, w, ﬁ…) чи інша цифра, або якщо не виходить склад: у складі під нотою
 * одна голосна, а «Tao-» (з «Тво-»), «ape-» (з «про-») дали б «Тао-», «аре-» —
 * уривок, що лише вдає слово. Такі лишаються людині.
 */
function toCyrillic(raw: string): string | null {
  const chars = [...raw]
  let out = ""
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]
    if (/\p{L}/u.test(c)) {
      const to = LOOKALIKE[c]
      if (!to) return null
      out += to
    } else if (c === "0" && (/[a-z]/i.test(chars[i - 1] ?? "") || /[a-z]/i.test(chars[i + 1] ?? ""))) out += "о"
    else if (/\d/.test(c)) return null
    else out += c
  }
  const core = syllableText(out).replace(EDGES, "")
  const vowels = (core.match(/[аеєиіїоуюяыэё]/gi) ?? []).length
  if (vowels !== 1 && !(vowels === 0 && CONSONANT_WORD.test(core))) return null
  // «HaM» → «Нам», «CKpOM-» → «Скром-»: у слові з малими літерами великою лишається лише перша.
  return /\p{Ll}/u.test(core) ? out.replace(/(?<=\p{L})\p{Lu}/gu, (c) => c.toLowerCase()) : out
}

/**
 * Чи склад після заміни латиниці можливий у слові. Зі словником — такий
 * склад (чи ціле слово) є в набраних текстах щонайменше двох файлів: «Нех»,
 * «Нер», «Вох» (з «Неж», «Нес», «Вся»…) там не трапляються. Без словника —
 * голосна й звичний початок складу: «Нро», «хсу» — ні.
 */
function plausibleSyllable(fixed: string, lex?: Lexicon): boolean {
  const key = lexKey(syllableText(fixed), false)
  if (!key) return false
  if (CONSONANT_WORD.test(key)) return true
  if (lex) return knows(lex.syllables, key, 2) || knows(lex.words, key, 2)
  return phonotactic(key)
}

/**
 * Слово, що лежить на нотах from…to (склади з дефісами), наново по складах —
 * коли одна з нот дістала лише приголосні. Голосних стільки ж, скільки нот, —
 * ділимо слово заново («сла- во- сл- овить» → «сла- во- сло- вить», «в см- ир-
 * енье» → «в сми- ре- нье»). Голосних менше, а без голосної лише остання
 * нота — хвіст приєднуємо до слова, а нота тягне склад («жиз- нь» → «жизнь_ _»,
 * «la- mb» → «lamb_ _»). Інакше (одруківка: «Пт- ок», «т- гда») — null.
 * word — слово цілком (для перевірки словником), для хвоста.
 */
function resplitWord(row: (string | null)[], at: number): { pieces: { at: number; text: string }[]; melisma: boolean; word: string } | null {
  const isSyl = (s: string | null | undefined): s is string => !!s && s !== "_"
  let from = at
  while (from > 0 && isSyl(row[from - 1]) && /-$/.test(row[from - 1]!)) from--
  let to = at
  while (/-$/.test(row[to]!) && isSyl(row[to + 1])) to++
  if (to > from && !/-$/.test(row[to]!)) {
    const raws = row.slice(from, to + 1) as string[]
    const bodies = raws.map((r) => syllableText(r))
    const extend = /_$/.test(raws[raws.length - 1])
    // Слова перед останнім пробілом («в см-» — прийменник) і розділові знаки по краях — осторонь.
    const m = /^(.*\s)?([\p{P}\p{S}]*)(.*?)([\p{P}\p{S}]*)$/u.exec(bodies.join(""))!
    const [, lead = "", open, word, close] = m
    const n = raws.length
    // Заново ділимо лише кирилицю: в англійській голосні ходять парами («seest» — один склад).
    const parts = /^[\p{L}'’ʼ]+$/u.test(word) && CYR.test(word) && !LAT.test(word) ? syllabify(word) : []
    if (parts.length === n && parts.every(hasVowel)) {
      const pieces = parts.map((p, k) => ({
        at: from + k,
        text: k === 0 ? `${lead}${open}${p}-` : k === n - 1 ? `${p}${close}${extend ? "_" : ""}` : `${p}-`,
      }))
      if (!pieces.every((p, k) => p.text === raws[k])) return { pieces, melisma: false, word }
    }
  }
  // Хвіст: остання нота слова без голосної, склад перед нею — з голосною. Ноти між
  // ними без складу теж тягнуть слово («bap- ti- * sm,» у ABC).
  if (/-$/.test(row[at]!)) return null
  let p = at - 1
  while (p >= 0 && !isSyl(row[p])) p--
  if (p < 0 || !/-$/.test(row[p]!)) return null
  const head = syllableText(row[p])
  const body = syllableText(row[at])
  // Хвіст — кінець слова: «нь», «ть», «т», «сть», «mb», «sms». Лише «ь» («ввы- ь:») чи
  // збіг, яким слово не закінчується («слу- жть», «вспом- нть»), — там загублена
  // літера, а не хвіст; такі лишаються людині.
  const tail = body.replace(/\p{P}+$/u, "")
  const endsWord = CYR.test(tail) ? tail.length <= 2 || /^(сть|знь)$/i.test(tail) : tail.length <= 3
  if (!hasVowel(head) || CYR.test(head) !== CYR.test(tail) || !/^\p{L}+$/u.test(tail) || /^[ьъ]+$/i.test(tail) || !endsWord) return null
  // Слово цілком: склади від початку слова до хвоста («жиз-» + «нь»).
  let start = p
  while (start > 0 && isSyl(row[start - 1]) && /-$/.test(row[start - 1]!)) start--
  const whole = row.slice(start, p + 1).filter(isSyl).map((s) => syllableText(s)).join("") + tail
  const pieces = [{ at: p, text: `${head}${body}_` }]
  for (let k = p + 1; k <= at; k++) pieces.push({ at: k, text: "_" })
  return { pieces, melisma: true, word: whole.split(/\s+/).pop() ?? whole }
}

/**
 * Виправити склади твору. Чиста функція: вхідний документ не змінюється.
 * changes — що саме змінено (такт, куплет, було → стало), для журналу й
 * ручної перевірки; left — що лишено людині.
 */
export function repairSyllables(input: NotaDoc, opts: SyllableRepairOptions = {}): SyllableRepairResult {
  const doc = cloneDoc(input)
  const changes: string[] = []
  const kinds: SyllableRepairKind[] = []
  const left: string[] = []
  const latinLeft: string[] = []
  const lost: string[] = []
  const note = (kind: SyllableRepairKind, text: string) => {
    changes.push(text)
    kinds.push(kind)
  }
  const typed = opts.source === "midi" || opts.source === "abc" || opts.source === "musicxml"
  const cyr = cyrillicVerses(doc)
  for (const d of dropDuplicateRemarks(doc)) note("напис-повтор", `такт ${d.measure + 1}: прибрано напис «${d.text}» — він повторює слова під нотами`)

  for (const list of streams(doc)) {
    const verses = Math.max(0, ...list.map((x) => x.ev.l?.length ?? 0))
    for (let v = 0; v < verses; v++) {
      const get = (i: number) => list[i]?.ev.l?.[v] ?? null
      const set = (i: number, val: string | null) => {
        const ev = list[i].ev
        ev.l ??= []
        while (ev.l.length <= v) ev.l.push(null)
        ev.l[v] = val
      }
      const where = (i: number) => `такт ${list[i].m + 1}, куплет ${v + 1}`
      /** Попередній склад куплету: між ним і нотою i лише ноти без складу чи з розспівом. */
      const prevSyllable = (i: number): number => {
        for (let k = i - 1; k >= 0; k--) {
          const s = get(k)
          if (s && s !== "_") return k
        }
        return -1
      }

      for (let i = 0; i < list.length; i++) {
        let raw = get(i)
        if (!raw || raw === "_") continue
        // Номер куплету посеред куплету («1. Thou», «$1D$2 Al-» — позначка шрифту
        // abcm2ps): так давав імпорт ABC, коли куплет почався в попередньому рядку нот.
        const unnumbered = raw.replace(/^\d{1,2}[.,)]\s+(?=\S)/, "").replace(/^\$\d[Dd]\$\d\s*/, "").replace(/\$\d/g, "")
        if (unnumbered !== raw && /\p{L}/u.test(unnumbered)) {
          set(i, unnumbered)
          note("номер", `${where(i)}: «${raw}» → «${unnumbered}»`)
          raw = unnumbered
        }
        // «пень- е», «бла-го-сло-вень- е» → «пе- нье»: так ділив текст із пісенника
        // (lib/nota/syllables.ts до виправлення), а в збірках — «пе-нье».
        const soft = /^(.*[аеєиіїоуюяыэё])([бвгґджзклмнпрстфхцчшщ]ь)-$/i.exec(raw)
        const after = get(i + 1)
        if (typed && soft && after && /^[еєёиіїюя]/i.test(after)) {
          const a = `${soft[1]}-`
          const b = `${soft[2]}${after}`
          note("ь-склад", `${where(i)}: «${raw} ${after}» → «${a} ${b}»`)
          set(i, a)
          set(i + 1, b)
          raw = a
        }
        const p = prevSyllable(i)
        const prevRaw = p >= 0 ? get(p) : null
        const kind = syllableKind(raw, { cyrillic: cyr[v], afterHyphen: !!prevRaw && /-$/.test(prevRaw) })
        const body = syllableText(raw).trim()

        if (kind === "знаки") {
          // Розділовий знак — до попереднього слова («вой-» + «,» → «вой,»); решта — геть.
          if (typed && prevRaw && TEXT_PUNCT.test(body) && /\p{L}$/u.test(syllableText(prevRaw))) {
            const joined = /-$/.test(prevRaw)
              ? `${prevRaw.slice(0, -1)}${body}`
              : /_$/.test(prevRaw)
                ? `${prevRaw.slice(0, -1)}${body}_`
                : `${prevRaw}${body}`
            set(p, joined)
            note("знак-до-слова", `${where(i)}: «${prevRaw}» + «${raw}» → «${joined}»`)
          } else {
            note("знак-прибрано", `${where(i)}: прибрано «${raw}»`)
            // Знак стояв там, де слово ще тривало («шо-» + «::»): склад, мабуть, загублено.
            if (prevRaw && /-$/.test(prevRaw) && /\p{L}/u.test(prevRaw)) lost.push(`${where(i)}: «${prevRaw}» + «${raw}»`)
          }
          set(i, null)
          continue
        }

        if ((kind === "латиниця" || kind === "цифри") && cyr[v] && !CYR.test(body)) {
          const fixed = toCyrillic(raw)
          if (fixed && fixed !== raw) {
            if (plausibleSyllable(fixed, opts.lexicon)) {
              set(i, fixed)
              note("латиниця", `${where(i)}: «${raw}» → «${fixed}»`)
            } else latinLeft.push(`«${raw}»`)
          }
          continue
        }

        // Слово, розкладене на ноти не по складах: караоке й ABC підписують
        // ноту приголосною («во- сл- овить», «ве- ли- к- ую», «bap- ti- sm,»).
        if (kind === "без-голосної" && typed) {
          const fix = resplitWord(list.map((x) => x.ev.l?.[v] ?? null), i)
          if (!fix) continue
          const was = fix.pieces.map((k) => get(k.at) ?? "·").join(" ")
          // Хвіст — лише коли виходить слово зі словника (з двох і більше джерел):
          // «жи- нь» → «жинь» сховало б одруківку караоке.
          if (fix.melisma && !(opts.lexicon && knows(opts.lexicon.words, lexKey(fix.word, false), 2))) {
            left.push(`${where(i)}: «${was}» — схоже, одруківка в джерелі («${fix.word}» немає в набраних текстах), не виправлено`)
            continue
          }
          for (const k of fix.pieces) set(k.at, k.text)
          note(fix.melisma ? "хвіст" : "переділ", `${where(i)}: «${was}» → «${fix.pieces.map((k) => k.text).join(" ")}»${fix.melisma ? " з розспівом" : ""}`)
        }
      }
    }
  }

  // Заміна латиниці могла відкрити ще один напис-повтор («B кни,» → «В кни,»).
  for (const d of dropDuplicateRemarks(doc)) note("напис-повтор", `такт ${d.measure + 1}: прибрано напис «${d.text}» — він повторює слова під нотами`)

  // Порожні хвости масивів слів — геть, як після інших доводок.
  for (const list of streams(doc))
    for (const { ev } of list) {
      if (!ev.l) continue
      while (ev.l.length && ev.l[ev.l.length - 1] == null) ev.l.pop()
      if (!ev.l.length) delete ev.l
    }
  if (lost.length) left.push(`після складу з дефісом прибрано знаки — склад, мабуть, загублено, вписати (${lost.length}): ${lost.slice(0, 8).join("; ")}${lost.length > 8 ? "…" : ""}`)
  if (latinLeft.length) left.push(`латиницю не замінено — кирилицею вийшов би склад, якого немає в набраних текстах (${latinLeft.length}): ${latinLeft.slice(0, 10).join(" ")}${latinLeft.length > 10 ? " …" : ""}`)
  return { doc, changes, kinds, left }
}
