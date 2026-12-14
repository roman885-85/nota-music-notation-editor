/**
 * Словесні вказівки в нотах — як їх розуміє музикант (запит власника 29.09: «логіку програвання
 * переглянути залежно від нот і коментарів до них — іноді в нотах є опис гри»).
 *
 * Що зустрічається в нотах сайту (усі твори, 29.09): слова темпу без числа (Andante, «Умеренно»,
 * Adagio, Lento, «Медленно», Maestoso…), rit./rall./ritard./allarg., a tempo і «темп 1»,
 * cresc./dim. словами, характер (cantabile, dolce, «выразительно», «напевно», «сдержанно»,
 * «энергично», «подвижно»…). Раніше слово темпу без числа грало 96 ударів — Adagio звучало
 * як Allegretto, — а решту слів програвач не бачив зовсім.
 *
 * Російські, українські, італійські й англійські слова; у квадратних дужках — переклад
 * («Andante [не спеша]»), тож беремо перше, що впізнали.
 */

import type { Jump, NotaEvent, NotaMeasure } from "./types"

/** Темп за словом: чвертей на хвилину (для «доля — чверть»). null — не слово темпу. */
const TEMPO_WORDS: [RegExp, number][] = [
  [/\bgrave\b/i, 40],
  [/\blarghetto\b/i, 60],
  [/\blargo\b|ларго/i, 50],
  [/\blento\b|ленто/i, 56],
  [/\badagio\b|адажіо|адажио/i, 66],
  [/\bandantino\b|андантино/i, 84],
  [/\bandante\b|анданте/i, 76],
  [/\ballegretto\b/i, 112],
  [/\bmoderato\b|модерато|\bmoderate\b/i, 100],
  // Allegro vivace (molto, assai) — швидше за allegro: «(Opt. accel. to) Allegro Vivace» після ♩ = 150 у «Waterloo».
  [/\ballegro\s+(vivace|molto|assai)\b/i, 160],
  [/\ballegro\b|аллегро|алегро/i, 132],
  [/\bvivace\b/i, 150],
  [/\bvivo\b/i, 140],
  [/\bpresto\b/i, 170],
  [/maestoso|торжеств|урочист|велича|велич/i, 72],
  [/медленн|повільн|протяжн|\bslow\b/i, 60],
  [/не спеша|не поспіша|неспішн|неторопл/i, 72],
  [/спокойн|спокійн|нежн|ніжн|сдержанн|стриман|\bcalm/i, 72],
  // Слова характеру, якими в друкованих збірниках позначено темп без числа (звірка сканера 07.10: у 77 творах
  // стояло слово, якого тут не було, і твір ішов типовим темпом): стримані — до «умеренно», жваві — після «con moto».
  [/\bsostenuto\b|\bmeditamente\b|\btranquillo\b/i, 72],
  [/con dolore|\bdoloroso\b/i, 63],
  [/умеренн|помірн/i, 92],
  [/con moto|с движением|з рухом|подвижн|рухлив|\bmosso\b/i, 108],
  [/оживл|жвав|animato|con a[nm]i[nm]a|радостн|радісн|бодр|бадьор/i, 116],
  [/быстр|швидк|energico|энергичн|енергійн|risoluto|решительн|рішуч/i, 124],
  [/\bgioioso\b|\bleggi?ero\b/i, 116],
  [/\bvigoroso\b|(^|[^а-яё])живо([^а-яё]|$)/i, 120],
  [/\bagitato\b/i, 126],
  [/\bsemplice\b|\brubato\b|\brecitando\b|\brecitativo\b/i, 84],
  [/напевн|співуч|cantabile|выразительн|виразн|espressiv|espression|с чувством|з почуттям|сердечн|dolce|dolente/i, 80],
]

export function wordTempo(text: string | undefined): number | null {
  if (!text) return null
  const t = text.trim()
  for (const [re, qpm] of TEMPO_WORDS) if (re.test(t)) return qpm
  return null
}

/**
 * Свінг словом над тактом: «Shuffle», «Bright shuffle», «Swing» — вісімки нерівні (перша довша, друга — на третій
 * третині долі); «Straight», «even 8ths», «not shuffle feel» — знову рівні. Повертає частку долі, з якої звучить
 * друга вісімка (2/3 — «тріольний» shuffle, 0,62 — легший свінг), 0 — рівно, undefined — слово не про це.
 * «Dancing Queen – Waterloo» (Alfred): «Bright shuffle ♩ = 150 (♫ = ♩♪)» — раніше грався рівними вісімками.
 */
export function swingOf(text: string | undefined): number | undefined {
  const t = String(text ?? "").toLowerCase()
  if (!t) return undefined
  if (/not\s+(?:a\s+)?(?:shuffle|swing)|straight|even\s*(?:8|eighth)|no\s+swing|без\s+свінг|без\s+свинг|рівн(?:ими|і)\s+вісім|ровн(?:ыми|ые)\s+восьм/.test(t)) return 0
  if (/shuffle|шафл|шаффл/.test(t)) return 2 / 3
  if (/light\s+swing|easy\s+swing|легк(?:ий|ім)\s+свін|легк(?:ий|ом)\s+свин/.test(t)) return 0.6
  if (/swing|свінг|свинг/.test(t)) return 0.64
  return undefined
}

/**
 * Диско (слово в позначенні темпу: «Moderate disco»): хет на слабкій вісімці звучить відкритим. Так диско грають і
 * так пишуть: «+» (закритий) на долі, «o» (відкритий) на «і», пунктирна ліга до наступного закритого («Dancing Queen»
 * в оркестровці Alfred). Значків «+» і «o» розпізнавання (Audiveris) не читає, тож без цього правила весь хет звучав
 * закритим і глухим: хет у звірці з записом оркестру був на 6 дБ тихіший за бочку, ніж треба (14.12.2026).
 * true — диско, false — інший темп словами (стиль змінився: «Bright shuffle»), undefined — слів немає.
 */
export function discoOf(text: string | undefined): boolean | undefined {
  if (!text?.trim()) return undefined
  return /disco|диско/i.test(text)
}

/**
 * Слова темпу чи манери гри — позначення темпу, а не ремарка: «Allegro Vivace», «Bright shuffle», «not shuffle feel»,
 * «Moderate disco». Так розпізнавання (lib/nota/omr-book.ts) відрізняє позначку над системою від інших слів.
 */
export function styleText(text: string | undefined): boolean {
  return wordTempo(text) !== null || swingOf(text) !== undefined || discoOf(text) === true
}

/**
 * Слова зміни інструмента (instrumentChange): вказівка цілком → програма GM інструмента. Повні назви — будь-якими
 * літерами (FULL), скорочення («Picc.», «Fl.», «Ob.», «E.H.») — лише з великої (SHORT): Tesseract читає «fl;» зі
 * сміття біля нот (аркуш 9 «Dancing Queen»), і пікколо через такт ставала флейтою.
 */
const FULL_INSTRUMENT_WORDS: [RegExp, number][] = [
  [/^(?:flauto\s+)?piccolo$|^ottavino$|^kleine\s+fl[oö]te$|^(?:флейта[-\s]?)?п[іи]кколо$/i, 72],
  [/^(?:flute|flauto|fl[oö]te|gro[sß]e\s+fl[oö]te|флейта)$/i, 73],
  [/^(?:english\s+horn|cor\s+anglais|corno\s+inglese|англ(?:ійський|ийский)\s+р[іо]ж(?:ок)?)$/i, 69],
  [/^(?:oboe|hautbois|гобой)$/i, 68],
]
const SHORT_INSTRUMENT_WORDS: [RegExp, number][] = [
  [/^(?:P(?:icc|ICC)\.?|Kl\.\s?Fl\.?)$/, 72],
  [/^(?:F[lL]\.?|Gr\.\s?Fl\.?)$/, 73],
  [/^(?:E\.\s?H\.?|Eng\.\s?H(?:n|rn)\.?|C\.\s?A\.|Cor\.?\s+angl\.?)$/, 69],
  [/^O[bB]\.?$/, 68],
]

/**
 * Зміна інструмента словом над нотами: музикант партії бере інший інструмент — флейтист пікколо («Piccolo», «Picc.»,
 * «To Picc.», «Muta in Piccolo»; назад — «Flute», «Fl.», «To Fl.»), гобоїст англійський ріжок («E.H.», «Eng. Hn.»).
 * Програма GM того, на кого переходить, або undefined. Лише вказівка цілком: «Flute solo» чи назва партії
 * «Flute 3 (Picc.)» — не зміна. Чи справді партія так переходить, вирішує програвач (instruments.ts DOUBLINGS).
 */
export function instrumentChange(text: string | undefined): number | undefined {
  const t = String(text ?? "")
    .trim()
    .replace(/^(?:to|muta\s+in|change\s+to|switch\s+to|take|на|→)\s+/i, "")
    .replace(/\s*[:;!,]$/, "")
    .trim()
  if (!t || t.length > 24) return undefined
  const word = t.replace(/\.$/, "")
  for (const [re, program] of FULL_INSTRUMENT_WORDS) if (re.test(word)) return program
  for (const [re, program] of SHORT_INSTRUMENT_WORDS) if (re.test(t)) return program
  return undefined
}

/** Що вказівка каже програвачу. */
export type Direction =
  /** Поступово сповільнювати (rit., rall., ritard., allarg., «замедляя»). */
  | { kind: "rit"; to: number }
  /** Поступово прискорювати (accel., «ускоряя»). */
  | { kind: "accel"; to: number }
  /** Одразу трохи повільніше / швидше (meno mosso, «сдержанно»; più mosso, «подвижно»). */
  | { kind: "tempo-mod"; factor: number }
  /** Повернутись до темпу (a tempo, Tempo I, «темп 1», «в темпе»). */
  | { kind: "a-tempo"; primo: boolean }
  /**
   * «Нота = нота» при зміні розміру («♩ = ♩.»): попередня тривалість дорівнює новій, тобто чверті стають у
   * factor разів швидші (♩ = ♩. → 1,5: частка лишається, вісімки біжать швидше). Це новий темп, а не відтінок.
   */
  | { kind: "tempo-eq"; factor: number }
  /** Поступово гучніше / тихіше словом (cresc., dim.). */
  | { kind: "hairpin"; form: "<" | ">" }
  /**
   * Характер гри до наступної вказівки: legato (cantabile, espressivo), detached (staccato, marcato), light
   * (leggiero), dolce — зв'язно й м'якше, heavy (pesante) — вагомо, кожна нота трохи окремо, nonlegato — окремо без
   * удару, normal (ord.) — як записано.
   */
  | { kind: "character"; mode: "legato" | "detached" | "light" | "normal" | "dolce" | "heavy" | "nonlegato" }
  /**
   * Динаміка словами чи знаком у ремарці («p subito», «sempre pp», «sotto voce» — p, «mezza voce» — mp, «тихо» — p,
   * «громко» — f, «sf»): як динаміка під нотою (рівень з цієї миті; sf, sfz, rfz — удар на ноті).
   */
  | { kind: "dynamic"; value: string }
  /** «più f», «meno p» — на ступінь гучніше чи тихіше за рівень, що діє (steps: +1 / −1). */
  | { kind: "dyn-step"; steps: number }
  /** «lunga» над ферматою — дуже довга зупинка. */
  | { kind: "lunga" }
  /** «ten.», «tenuto» словом — нота витримана повністю й трохи вагоміша. */
  | { kind: "tenuto" }
  /** «senza vibrato» — рівний звук без вібрато до «vibrato», «ord.»; «con vibrato» — знову з ним. */
  | { kind: "vibrato"; on: boolean }
  /**
   * Тембр смичком: «sul tasto», «flautando» — над грифом, тихо й глухо (темніший звук); «sul pont.» — біля
   * підставки (тут — лише тихіше: «склянистих» верхів у записах інструментів немає); «ord.», «nat.» — звичайно.
   */
  | { kind: "timbre"; mode: "tasto" | "pont" | "ord" }
  /** «gliss.» словом — глісандо до наступної ноти; «arpegg.» — акорд по черзі знизу вгору. */
  | { kind: "gliss" }
  | { kind: "arpeggio" }
  /** «una corda» / «tre corde» словом — ліва педаль фортепіано. */
  | { kind: "una-corda"; down: boolean }
  /**
   * Прийом гри до наступної вказівки: «pizz.» — щипком, «arco» — знову смичком; «con sord.» — із сурдиною,
   * «senza sord.» — без неї. Грається записом прийому, якщо в інструмента він є (lib/nota/instruments.ts TECHNIQUES).
   */
  | { kind: "technique"; mode: "pizz" | "arco" | "mute" | "open" }

/** Тривалість знака ноти в чвертях: 𝅗𝅥 ♩ ♪, з крапкою — у півтора раза довша. */
const NOTE_SIGN_QUARTERS: Record<string, number> = { "\u{1D15E}": 2, "\u2669": 1, "\u266A": 0.5 }

/** Знаки динаміки, які пишуть і в ремарках («p subito», «sempre f»): від тихого до гучного й удари на ноті. */
const DYN_TOKENS = ["pppp", "ppp", "pp", "p", "mp", "mf", "f", "ff", "fff", "ffff", "sfz", "sffz", "sf", "sff", "fz", "rfz", "rf", "fp", "sfp"]

/**
 * Динаміка в ремарці: знак окремим словом серед слів-уточнень (subito, sub., sempre, molto, poco, possibile, più, meno,
 * espress., cresc.…) чи словами: «sotto voce» — p, «mezza voce», «вполголоса» — mp, «шёпотом» — pp, «тихо» — p,
 * «очень тихо» — pp, «громко», «голосно» — f, «очень громко» — ff, «piano», «forte», «pianissimo», «fortissimo».
 * «più f», «meno p» — на ступінь від того, що діє. Слова, де знак — частина іншого слова, динамікою не є.
 */
function dynamicWord(t: string): Direction | null {
  if (/sotto\s*voce|под\s*сурдин|шепот|шёпот|пошепки/.test(t)) return { kind: "dynamic", value: /шепот|шёпот|пошепки/.test(t) ? "pp" : "p" }
  if (/mezza\s*voce|mezzo\s*voce|вполголоса|півголосом|вполсилы/.test(t)) return { kind: "dynamic", value: "mp" }
  if (/\bpianissimo\b|(очень|дуже)\s+тихо/.test(t)) return { kind: "dynamic", value: "pp" }
  if (/\bfortissimo\b|(очень|дуже)\s+(громко|голосно|гучно)/.test(t)) return { kind: "dynamic", value: "ff" }
  if (/\bmezzo\s*piano\b/.test(t)) return { kind: "dynamic", value: "mp" }
  if (/\bmezzo\s*forte\b/.test(t)) return { kind: "dynamic", value: "mf" }
  const words = t.replace(/[.,;:!()[\]]/g, " ").split(/\s+/).filter(Boolean)
  const tok = words.filter((w) => DYN_TOKENS.includes(w))
  const rest = words.filter((w) => !DYN_TOKENS.includes(w))
  const filler = /^(subito|sub|sempre|molto|poco|possibile|più|piu|meno|e|ed|ma|non|troppo|espress|espressivo|cresc|dim|marcato|dolce|cantabile|legato|ten|tenuto|il|più|assai|poss|сразу|раптово|внезапно|снова|знову|всё|все|весь)$/
  if (tok.length === 1 && rest.every((w) => filler.test(w))) {
    // «più», «meno» — окремими словами (\b у JS не бачить меж біля «ù»).
    if (words.includes("più") || words.includes("piu")) return { kind: "dyn-step", steps: /p/.test(tok[0]) && !/f/.test(tok[0]) ? -1 : 1 }
    if (words.includes("meno")) return { kind: "dyn-step", steps: /p/.test(tok[0]) && !/f/.test(tok[0]) ? 1 : -1 }
    return { kind: "dynamic", value: tok[0] }
  }
  if (/^(piano|тихо)$/.test(t.trim())) return { kind: "dynamic", value: "p" }
  if (/^(forte|громко|голосно|гучно)$/.test(t.trim())) return { kind: "dynamic", value: "f" }
  if (/^(тише|тихіше)$/.test(t.trim())) return { kind: "dyn-step", steps: -1 }
  if (/^(громче|голосніше|гучніше)$/.test(t.trim())) return { kind: "dyn-step", steps: 1 }
  return null
}

export function directionsOf(text: string | undefined): Direction[] {
  if (!text) return []
  const t = text.toLowerCase().replace(/ё/g, "е")
  const out: Direction[] = []
  const eq = /(\u{1D15E}|\u2669|\u266A)(\.?)\s*=\s*(\u{1D15E}|\u2669|\u266A)(\.?)/u.exec(text)
  if (eq) {
    const left = NOTE_SIGN_QUARTERS[eq[1]] * (eq[2] ? 1.5 : 1)
    const right = NOTE_SIGN_QUARTERS[eq[3]] * (eq[4] ? 1.5 : 1)
    if (left > 0 && right > 0 && left !== right) out.push({ kind: "tempo-eq", factor: right / left })
  }
  // «poco rit.» — трохи, «molto rit.» — дуже: частка темпу ближче до 1 чи далі від неї (як і «poco accel.»).
  const poco = /\bpoco\b|немного|небагато|трохи|чуть|трішки/.test(t) && !/poco a poco/.test(t)
  const molto = /\bmolto\b|\bassai\b|очень|дуже|сильно/.test(t)
  const scale = (to: number) => Math.round((1 + (to - 1) * (poco ? 0.5 : molto ? 1.6 : 1)) * 1000) / 1000
  // Затихання з уповільненням (morendo, smorzando, calando, perdendosi, «замирая»): і тихіше, і повільніше.
  const dying = /\bmorendo\b|\bsmorz|\bcalando\b|\bperdendo|\bestinguendo\b|замира|завмира|угаса|згаса/.test(t)
  // Пришвидшення з наростанням (stringendo): і швидше, і напруженіше.
  const pressing = /\bstring\.|\bstringendo\b/.test(t)
  if (/\b(a tempo|tempo i|tempo primo|in tempo)\b|темп\s*1|темп\s*i\b|в темпе|у темпі|в темпі|первоначальн/.test(t)) out.push({ kind: "a-tempo", primo: /tempo i|primo|темп\s*1|темп\s*i\b|первоначальн/.test(t) })
  else if (/\bdoppio movimento\b/.test(t)) out.push({ kind: "tempo-eq", factor: 2 })
  else if (/\bdoppio più lento\b|\bdoppio piu lento\b/.test(t)) out.push({ kind: "tempo-eq", factor: 0.5 })
  else if (/\ballarg|allargando|расширяя|розширюючи/.test(t)) out.push({ kind: "rit", to: scale(0.75) })
  // Ritenuto — стримати одразу (а не поступово, як rit.): новий темп до «a tempo».
  else if (/\b(riten|ritenuto|rit\.?\s*ten)\b/.test(t)) out.push({ kind: "tempo-mod", factor: scale(0.88) })
  else if (/\b(rit|ritard|ritardando|rall|rallentando)\b|замедл|сповільн|уповільн|задерживая/.test(t) || dying) out.push({ kind: "rit", to: scale(0.8) })
  else if (/\baccel|accelerando|ускоря|прискор/.test(t) || pressing) out.push({ kind: "accel", to: scale(1.12) })
  else if (/meno mosso|сдержанн|стриман|sostenuto|più lento|piu lento|più adagio|piu adagio|meno allegro|медленнее|повільніше/.test(t)) out.push({ kind: "tempo-mod", factor: /lento|adagio|медленнее|повільніше/.test(t) ? 0.88 : 0.9 })
  else if (/più mosso|piu mosso|подвижн|рухлив|с движением|з рухом|animato|оживл|жвав|più allegro|piu allegro|più vivo|piu vivo|più presto|piu presto|быстрее|швидше|скорее/.test(t)) out.push({ kind: "tempo-mod", factor: /allegro|vivo|presto|быстрее|швидше|скорее/.test(t) ? 1.12 : 1.1 })
  // Слова характеру, що міняють і темп посеред твору: величаво — ширше, спокійно — трохи стриманіше, схвильовано й
  // «з рухом» — трохи жвавіше (на початку твору ці слова — темп за словом, wordTempo).
  else if (/maestoso|largamente|торжествен|урочист|величав|широко/.test(t)) out.push({ kind: "tempo-mod", factor: 0.9 })
  else if (/tranquillo|\bcalmo\b|успокаив|заспокою/.test(t)) out.push({ kind: "tempo-mod", factor: 0.94 })
  else if (/agitato|con fuoco|взволнован|схвильован|тревожн|тривожн|\bcon moto\b/.test(t)) out.push({ kind: "tempo-mod", factor: 1.06 })
  if (/\bcresc|crescendo|крещ|усиливая|посилюючи/.test(t) || pressing) out.push({ kind: "hairpin", form: "<" })
  else if (/\b(dim|decresc|diminuendo|decrescendo)\b|затихая|затихаючи|ослабляя/.test(t) || dying) out.push({ kind: "hairpin", form: ">" })
  if (/\bdolce\b|нежн|ніжн|ласков|лагідн/.test(t)) out.push({ kind: "character", mode: "dolce" })
  else if (/\bnon legato\b/.test(t)) out.push({ kind: "character", mode: "nonlegato" })
  else if (/legato|cantabile|напевн|співуч|выразительн|виразн|espressivo|сердечн|связно|зв'язно|dolente/.test(t)) out.push({ kind: "character", mode: "legato" })
  else if (/\bpesante\b|тяжело|важко|грузно/.test(t)) out.push({ kind: "character", mode: "heavy" })
  else if (/staccato|marcato|energico|энергичн|енергійн|risoluto|решительн|рішуч|отрывисто|уривчасто/.test(t)) out.push({ kind: "character", mode: "detached" })
  else if (/leggiero|легко|лехко/.test(t)) out.push({ kind: "character", mode: "light" })
  else if (/\b(ord|ordinario|normale)\b/.test(t)) out.push({ kind: "character", mode: "normal" })
  const dyn = dynamicWord(t)
  if (dyn) out.push(dyn)
  if (/\blunga\b|\blungo\b|долго|довго|протяжно/.test(t)) out.push({ kind: "lunga" })
  if (/^\s*(ten\.?|tenuto)\s*$/.test(t)) out.push({ kind: "tenuto" })
  if (/\b(senza|non|без|no)\s*vib|без\s*вибрато|без\s*вібрато/.test(t)) out.push({ kind: "vibrato", on: false })
  else if (/\b(con|molto)\s*vib|^\s*vib(rato|\.)?\s*$|с\s*вибрато|з\s*вібрато/.test(t)) out.push({ kind: "vibrato", on: true })
  if (/sul\s*tasto|flautando|\bs\.\s*t\./.test(t)) out.push({ kind: "timbre", mode: "tasto" })
  else if (/sul\s*pont|\bs\.\s*p\./.test(t)) out.push({ kind: "timbre", mode: "pont" })
  else if (/\b(ord|ordinario|nat|naturale|normale)\b/.test(t)) out.push({ kind: "timbre", mode: "ord" })
  if (/^\s*gliss(\.|ando)?\s*$/.test(t)) out.push({ kind: "gliss" })
  if (/^\s*arp(egg?)?(\.|io|iato)?\s*$/.test(t)) out.push({ kind: "arpeggio" })
  if (/\buna corda\b|\bu\.\s*c\./.test(t)) out.push({ kind: "una-corda", down: true })
  else if (/\btre corde\b|\btutte le corde\b|\bt\.\s*c\./.test(t)) out.push({ kind: "una-corda", down: false })
  // Прийоми: «pizz.», «піцикато», «щипком» … «arco», «смичком»; «con sord.», «із сурдиною» … «senza sord.», «без сурдини».
  if (/\barco\b|смичком|смычком|(^|[^а-яіїєґ])арко($|[^а-яіїєґ])/.test(t)) out.push({ kind: "technique", mode: "arco" })
  else if (/\bpizz|піц+икато|пиц+икато|щипком/.test(t)) out.push({ kind: "technique", mode: "pizz" })
  if (/senza\s+sord|без\s+сурдин|via\s+sord/.test(t)) out.push({ kind: "technique", mode: "open" })
  else if (/con\s+sord|\bsord\.|с\s+сурдин|з\s+сурдин|із\s+сурдин/.test(t)) out.push({ kind: "technique", mode: "mute" })
  return out
}

/**
 * Надпис-перехід або мітка (docs/nota/ЗНАКИ.md, таблиця 1): «D.C. al Fine», «Da Capo», «D'al segno al
 * Fine», «Dal S.», «To Coda», «Fine», «Coda», «с начала», «от знака», «з початку», «від знака», «на коду».
 * null — не перехід (звичайна ремарка).
 */
export type Navigation = { jump?: Jump; rep?: boolean; fine?: boolean; toCoda?: boolean; coda?: boolean; segno?: boolean }

/** Напис переходу для нот: «D.S. al Coda», з повторами — «D.S. al Coda con rep.». */
export function jumpText(jump: Jump, rep?: boolean): string {
  return rep ? `${jump} con rep.` : jump
}

export function navigationOf(text: string | undefined): Navigation | null {
  if (!text) return null
  const t = text
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[’`´]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    // Огріхи розпізнавання: «D’al segno а! Fine», «D. C. a1 Fine» — «al» з кирилицею, «!» чи «1».
    .replace(/(^|\s)[аa][l!1|іi](?=\s)/g, "$1al")
  if (!t || t.length > 60) return null
  const dc = /^(d\. ?c\.?|da ?capo|с начала|з початку|сначала|спочатку)(?=$|[\s.,:;!]|al\b|до\b)/.test(t)
  const ds = /^(d\. ?s\.?|dal ?segno|d'al ?segno|dal ?s\.|от знака|від знака|от 𝄋|від 𝄋)(?=$|[\s.,:;!]|al\b|до\b)/.test(t)
  const alFine = /\bal fine\b|до fine|до слова fine|до знака fine|до конца|до кінця/.test(t)
  const alCoda = /\bal coda\b|al ⊕|до коды|до коди|и на коду|і на коду|затем кода|потім кода/.test(t)
  if (dc || ds) {
    const base = dc ? "D.C." : "D.S."
    // «con rep.», «con ripetizione», «с повторами» — після переходу репризи граються знову.
    const rep = /\bcon rep|\bcon ripet|\bwith repeats|с повтор|з повтор|із повтор/.test(t)
    return { jump: (alFine ? `${base} al Fine` : alCoda ? `${base} al Coda` : base) as Jump, ...(rep ? { rep: true } : {}) }
  }
  if (/^fine[.!]?$|^\(fine\)$/.test(t)) return { fine: true }
  if (/^(to coda|al coda|на коду|к коде|до коди)\b/.test(t) || /^⊕ ?(to coda)?$/.test(t)) return { toCoda: true }
  if (/^(coda|кода)[.:!]?$/.test(t)) return { coda: true }
  if (/^(segno|сеньо|знак)$/.test(t) || t === "𝄋" || t === "%") return { segno: true }
  return null
}

/**
 * Переходи й мітки такту разом із записаними простим текстом (п. 67): напис над тактом (text) чи
 * над подією (txt) — «D.S. al Fine», «Fine», «Кода» — музикант виконує так само, як знак. Для гри
 * (lib/nota/midi.ts playOrder) і доводки збережених (lib/nota/nav-repair.ts). Явні поля такту —
 * головніші: напис лише доповнює.
 */
export function measureNavigation(m: NotaMeasure): Navigation {
  const out: Navigation = {}
  const add = (nav: Navigation | null) => {
    if (!nav) return
    if (nav.jump && !out.jump) {
      out.jump = nav.jump
      if (nav.rep) out.rep = true
    }
    if (nav.segno) out.segno = true
    if (nav.coda) out.coda = true
    if (nav.fine) out.fine = true
    if (nav.toCoda) out.toCoda = true
  }
  add({ jump: m.jump, rep: m.jumpRep, segno: m.segno, coda: m.coda, fine: m.fine, toCoda: m.toCoda })
  add(navigationOf(m.text))
  const walk = (list: NotaEvent[]) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e)
      else add(navigationOf(e.txt))
    }
  }
  for (const sm of m.s) for (const v of sm.v) walk(v)
  return out
}
