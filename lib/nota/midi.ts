/**
 * Nota → MIDI: для прослуховування в синтезаторі й для вивантаження файлом.
 *
 * Кожна партія (а в хорі — кожен голос: сопрано, альт, тенор, бас) — окремий
 * канал зі своїм інструментом, тож у програвачі кожну можна вимкнути,
 * виділити чи замінити інструмент. Звучання — «як грав би музикант», а не
 * механічно: гучність іде за динамікою (pp…ff) і плавно росте чи спадає у
 * вилках, ноти під лігою звучать зв'язно, стакато — коротко, на фермату
 * темп затримується, повтори й вольти розгортаються.
 *
 * Разом із файлом повертається часова шкала: коли звучить кожна нота — щоб
 * підсвічувати її в нотах під час гри й перемотувати натиском на ноту.
 */

import { drumKey, kitKey, rollKey } from "./drums"
import { baseProgram, bankOfProgram, brassSection, choirSection, reedSection, voiceSection, doublingOf, doublingTranspose, instrumentLabel, lineSounds, meaningfulName, LEGATO_TWIN, GUITAR_STRINGS, GUITAR_BY_STRING, TECHNIQUE_KINDS, AUTO_TECHNIQUES, RECORDED_VIBRATO_MIN, techniqueProgram, techniqueVolume, type PhraseHint, type Technique } from "./instruments"
import { onsetLeadMs } from "./onset-lead"
import { KEY_MECHANICS, mechanicsChannels, mechanicsSounds, type PedalMove, type Struck } from "./key-mechanics"
import { isNotesVariant, liveCovers, livePack, notesProgram, notesVariant } from "./live/packs"
import type { PluckTarget } from "./live/pluck"
import { GUITAR_OPEN, targets, voices, type RouteNote } from "./live/route"
import type { Target } from "./live/engine"
import { toNum, parsePitch, parseDur, midiOf, formatPitch, beatValue, measureLength, keyAlter, type Pitch } from "./music"
import { measureContexts, flattenVoice, eventId, staffOwner, type MeasureContext } from "./score"
import { frettedKind, tabKey, tabPositions, type TabPos } from "./guitar"
import { chordsOf, fifthOf, guitarShape, shapeFifth, shapeKeys, voiceChord, type ChordSymbol } from "./chord-play"
import { autoPedal, organInstrument, pedalInstrument, perform } from "./perform"
import { directionsOf, discoOf, instrumentChange, measureNavigation, navigationOf, swingOf, wordTempo, type Direction } from "./directions"
export { discoOf, swingOf } from "./directions"
import type { NotaDoc, NotaEvent, NotaMeasure, NoteEvent, Tempo } from "./types"
import { ensembleMix } from "./mix"
import { measureRepeat } from "./types"

export const PPQ = 480
const WHOLE = PPQ * 4

export type SoundLine = {
  /** Канал MIDI (0…15, крім 9 — там ударні). */
  channel: number
  /** Підпис для людей: «Сопрано», «Партія 2». */
  label: string
  /** Роль у хорі (S, A, T, B…) або "". */
  role: string
  staff: number
  part: number
  program: number
  /** Ударна установка: канал 10, program — набір ударних. */
  kit?: boolean
  /** На скільки октав нижче звучить партія (NotaPart.sounds). */
  sounds?: number
  /** Строй транспонуючого інструмента, півтонів (NotaPart.transpose). */
  transpose?: number
  /**
   * Канал легато-двійника (п. 66): ноти всередині зв'язної фрази грає двійник інструмента
   * (LEGATO_TWIN) на цьому каналі. Мікшер (гучність, «соло», вимкнення) — на обидва канали.
   */
  twinChannel?: number
  /**
   * Гітара по струнах (п. 70, GUITAR_STRINGS): канали струн 1–6 (перша — channel) і канал приглушених
   * нот (P.M.). Немає — партія грає одним каналом. Першій гітарі — вільні канали першого порту; другій і далі —
   * канали наступних портів MIDI (номери від 16, як у прийомів гри: порт = канал / 16, у байтах подій — канал % 16).
   */
  stringChannels?: number[]
  mutedChannel?: number
  /**
   * Канали прийомів гри (стакато/спікато, тремоло, піцикато, сурдина — lib/nota/instruments.ts TECHNIQUES): ноти з
   * прийомом грає його пресет на своєму каналі. Номери — від 16: наступні порти MIDI (порт = канал / 16), у байтах
   * подій — канал % 16. Мікшер — на всі канали рядка.
   */
  techChannels?: Partial<Record<Technique, number>>
  /**
   * Рядок буквених акордів (власник 26.11, lib/nota/chord-play.ts): гітара, що грає букви над нотами. Нотам
   * нотоносців він не дістається (staff −1, part −1); у мікшері — як партія: увімкнути, інструмент, гучність.
   */
  chords?: boolean
  /**
   * Інструмент, який музикант партії бере замість свого за словом над нотами (програма GM; instruments.ts DOUBLINGS):
   * пікколо третьої флейти. Ноти нотоносця від «Piccolo» до «Flute» грає цей рядок, решту — основний; у мікшері —
   * окремий рядок (свій інструмент, гучність, «соло»).
   */
  double?: number
  /**
   * Вибрано варіант «окремі ноти» (lib/nota/live/packs.ts, 9000 + програма): рядок грає банком записів окремих нот,
   * а не живими нотами. program тут — уже звичайна програма (40), з усіма її двійниками й прийомами.
   */
  notes?: boolean
}

/**
 * Номер інструмента рядка таким, як його вибрано: «окремі ноти» скрипки — 9040, а не 40 (у рядку — звичайна програма й
 * позначка notes). Мікшер бере його з нот саме так: із самим 40 вибір, записаний у файлі, губився, і рядок після
 * відкриття знову грав живою грою (27.12).
 */
export const chosenProgram = (l: SoundLine): number => (l.notes ? notesVariant(l.program) : l.program)

/**
 * Рядок, звичайні ноти якого грає рушій живих нот (lib/nota/live), а не синтезатор: у MIDI їх немає. Ноти з прийомом
 * гри (піцикато, тремоло, сурдина, стакато записом) лишаються в MIDI — їх грають записи прийомів.
 */
export type LiveLine = {
  /** Індекс рядка в Timeline.lines. */
  line: number
  label: string
  channel: number
  program: number
  /** Гучність каналу (CC 7) і панорама (CC 10) — ті самі, що дістав би канал синтезатора. */
  volume: number
  pan: number
  /**
   * Одноголосі партії рядка (divisi, акорди — кілька): ноти в секундах п'єси. У гітари — її струни, від найнижчої
   * (LivePack.strings): рушій складає їх цілими ударами.
   */
  voices: (Target | PluckTarget)[][]
}

/**
 * Звучання події в одному рядку (партії, голосі хору): line — індекс у Timeline.lines, keys —
 * клавіші, що звучать (уже зі зсувом «Як звучить»: контрабас — октавою нижче запису).
 */
export type TimelineEvent = { id: string; start: number; end: number; measure: number; line: number; keys: number[] }

export type Timeline = {
  /** Кожне звучання події (з повторами — кілька разів), за часом початку. */
  events: TimelineEvent[]
  /** Такти в порядку звучання; pass — котрий куплет (прохід п'єси) звучить, з 0. */
  measures: { index: number; start: number; end: number; pass: number }[]
  /** Скільки разів звучить п'єса (куплетів). */
  passes: number
  duration: number
  lines: SoundLine[]
  /** Темп на початку, ударів (чвертей) на хвилину. */
  qpm: number
}

export type MidiOptions = {
  /**
   * Живі ноти (lib/nota/live): звичайні ноти інструментів, що мають пакет записів живих виконань (LIVE_PACKS), у MIDI
   * не пишуться — їх повертає `live`, і грає рушій живих нот. Типово ні (файл MIDI, перевірки) — лише програвач і
   * звук у файл, коли рушій готовий. Перелік програм — лише ті інструменти, чиї пакети є (player.ts liveAvailable).
   */
  live?: boolean | readonly number[]
  /** Розгортати повтори й вольти (типово так). */
  repeats?: boolean
  /** Скільки разів програти всю п'єсу; не задано — за куплетами (versePlan). */
  passes?: number
  /**
   * Куплети: кілька рядків слів під нотами — це куплети, і п'єса звучить стільки разів,
   * скільки куплетів, щоразу зі словами свого (типово так; false — один раз).
   */
  verses?: boolean
  /** Метроном на кожну долю (канал 10). */
  metronome?: boolean
  /** Такт відліку перед початком. */
  countIn?: boolean
  /** Інструменти за партіями/голосами поверх записаних у партитурі: ключ — label рядка. */
  programs?: Record<string, number>
  /** Невеликі «людські» відхилення гучності (детерміновані). */
  humanize?: boolean
  /** Записати слова як події lyric (для караоке-програм). */
  lyrics?: boolean
  /** «Виконавець» (lib/nota/perform.ts): фраза, вдих, легато, сповільнення в кінці. Типово — як humanize. */
  perform?: boolean
  /**
   * Гра за правилами інструментів (журнал, п. 60): орган легато, повторена нота відділена… Типово ввімкнено
   * (власник сказав «так» на демо 30.09); false — гра, як до того.
   */
  instrumentRules?: boolean
  /**
   * Педаль фортепіано сама — лише ввімкнена вручну (кнопка «Педаль» програвача). Власник 25.11: «педаль має бути не
   * скрізь, а лише там, де вона передбачена, або за ручним увімкненням». Типово ні: педаль звучить лише там, де її
   * позначено в нотах (Ped. / *). Так — і в партіях фортепіано, де її не позначено: міняється з гармонією, а в паузах
   * тримає останній акорд (lib/nota/perform.ts autoPedal). З 30.09 до 25.11 вона була ввімкнена завжди.
   */
  pedal?: boolean
  /** Старе ім'я `pedal`. */
  autoPedal?: boolean
  /** Для порівнянь і перевірок: false — педаль у паузах знята там, де скінчились ноти (як до 25.11). */
  pedalRests?: boolean
  /**
   * Ноти без знаків тягнуться, як у свого інструмента (п. 66): спів і смичок — зв'язно, духові —
   * язиком. Типово — CONNECTED_PLAY (увімкнено 30.09 після демо власнику).
   */
  connected?: boolean
  /**
   * Одна лінія на зв'язну фразу (п. 66, варіант Б): гучність (CC 11) — однією дугою на всю зв'язну
   * фразу, а не на кожну ноту (нота за нотою голос «пульсував»); наступна нота в зв'язній фразі
   * вступає м'якше, без удару; перекриття — 40 мс. Типово — CONNECTED_PLAY.
   */
  legatoLine?: boolean
  /** Перекриття нот у зв'язній фразі, мс (для замірів і настройки; типово 40). */
  legatoOverlapMs?: number
  /**
   * Ноти всередині зв'язної фрази — легато-двійником інструмента (LEGATO_TWIN) на окремому
   * каналі: без записаного вступання (п. 66). Типово — CONNECTED_PLAY.
   */
  legatoTwins?: boolean
  /**
   * Прийоми гри записами (TECHNIQUES): нота з прийомом — пресетом прийому на його каналі (порти MIDI). Типово так;
   * false — усе одним каналом, як раніше (файл MIDI для інших програм: порти вони читають по-різному).
   */
  techniques?: boolean
  /**
   * Механіка клавішних (key-mechanics.ts): стук клавіші, відгук струни під демпфером, педаль — записами на каналах прийомів.
   * Типово — разом із ними й «людською» грою (humanize); false — без неї (порівняння, заміри).
   */
  mechanics?: boolean
  /**
   * Нота записаного інструмента береться трохи раніше — щоб ЗВУЧАЛА в долю (lib/nota/onset-lead.ts: запис флейти,
   * хору чи органа розгортається 50–200 мс, рояль — 10; живий музикант теж бере подих раніше). Типово так, разом із
   * «виконавцем»; false — ноти точно в долю (файл MIDI для інших програм: там інші записи й інші затримки).
   */
  onsetLead?: boolean
  /** Гітара по струнах (п. 70); не задано — GUITAR_BY_STRING. */
  guitarStrings?: boolean
  /**
   * Вібрато гобоя, фагота й кларнета, як у живих музикантів (колесо модуляції, CC 1). Типово
   * ввімкнено (власник сказав «так» на демо 30.09); частоту вібрато задає банк (freqVibLFO, банки
   * v3), без неї — 8,2 Гц. Варіанти 1068, 1070, 1071 — рівний звук, без вібрато.
   */
  vibrato?: boolean
  /**
   * Буквені акорди звучать (власник 26.11: «усі знаки й позначки в нотах мають впливати на гру»): окремий рядок
   * «Акорди» грає гармонію, записану буквами, — як гітарист за буквами над піснею (chordAccompaniment). Типово так;
   * false — букви лише малюються, як до 26.11 (рядок у мікшері лишається, але мовчить).
   */
  chords?: boolean
  /** Зведення складу (lib/nota/mix.ts): поп-оркестр — ритм-секція гучніша за оркестр. Типово так. */
  mix?: boolean
}

/**
 * Файл MIDI для інших програм — на сайті й у програмі: без легато-двійників, прийомів гри й механіки клавішних (їхніх банків
 * там немає, а при імпорті з'явились би зайві партії й порти), ноти — точно в долю. До 29.12 програма писала файл із прийомами.
 */
export const MIDI_FILE: MidiOptions = { lyrics: true, legatoTwins: false, techniques: false, onsetLead: false }

/**
 * Динаміка → сила удару (рівень, що діє до наступної динаміки). Складені (sfp, fp, sfzp, sp…) —
 * рівень після удару: «sfp» — удар (DYN_ACCENT), далі тихо. n (niente) — до тиші (п. 67, етап 3).
 * Гучність у банку від сили удару — 40·lg(v/127) дБ (крива SF2), тож сходинки — рівні в децибелах: ~4 дБ між
 * сусідніми (pp → p — 5). Було p 50, mp 64, mf 78, f 92, ff 106: угорі шкали mf → f давало 2,9 дБ, f → ff — 2,5,
 * і твір у f/ff звучав рівно, «подобие игры шарманки» (власник 15.12 про «Dancing Queen»).
 */
const DYN_VELOCITY: Record<string, number> = {
  n: 4,
  pppppp: 10,
  ppppp: 13,
  pppp: 18,
  ppp: 24,
  pp: 32,
  p: 43,
  mp: 54,
  mf: 68,
  f: 86,
  ff: 108,
  fff: 120,
  ffff: 124,
  fffff: 126,
  ffffff: 127,
  fp: 43,
  sfp: 43,
  sfpp: 32,
  sfzp: 43,
  sp: 43,
  spp: 32,
  pf: 68,
}

/**
 * Сила удару на db дБ гучніша (від'ємне — тихіша): у банку гучність від сили удару — 40·lg(v/127) дБ. Гучніше — не
 * вище cap, але й не тихіше, ніж була (fffff — 126, маркато — до 126).
 */
function louder(v: number, db: number, cap = 124): number {
  const top = db >= 0 ? Math.max(cap, Math.min(127, v)) : 127
  return Math.max(1, Math.min(top, Math.round(v * 10 ** (db / 40))))
}
/** Назви прийомів гри в назвах доріжок MIDI. */
const TECHNIQUE_LABEL: Record<Technique, string> = { short: "стакато", trem: "тремоло", pizz: "піцикато", mute: "сурдина", vib: "вібрато", vibleg: "вібрато, легато" }

/** Прикраси, що граються кількома відрізками (ornament). */
const ORNAMENT_KINDS = new Set(["trill", "shake", "mordent", "prall", "prallprall", "mordentLong", "turn", "iturn", "delayedTurn", "schleifer"])

/** На скільки тихіша нота з такою голівкою: хрестик — приглушено, ромб (флажолет) і в дужках («примарна») — тихіше. */
const headSoft = (h: string | null | undefined) => (h === "x" ? 12 : h === "diamond" ? 8 : h === "paren" ? 15 : 0)

/** У скільки разів довша нота під ферматою — за її видом (коротка кутаста … дуже довга). */
const FERMATA_FACTOR: Record<string, number> = { vshort: 1.3, short: 1.5, normal: 1.8, long: 2.4, vlong: 3 }

/**
 * Удар на самій ноті (сфорцандо, форте-піано, рінфорцандо) — понад рівень, дБ. Було +24…+30 сили удару: на f
 * це 2,5–3,5 дБ, на p — 6–7; тепер на будь-якому рівні однаково чутно.
 */
const DYN_ACCENT: Record<string, number> = { sf: 6, sfz: 6, fz: 6, sff: 7.5, sffz: 7.5, fp: 5, sfp: 6, sfpp: 6, sfzp: 6, rf: 4, rfz: 4 }
/** «Удар, далі тихо» (fp, sfp…): рівень після них тихий, а удар — від f (на 3 дБ менше за свій акцент), не від тихого рівня. */
const STRIKE_THEN_SOFT = new Set(["fp", "sfp", "sfpp", "sfzp"])
const DEFAULT_VELOCITY = 72

const ROLE_LABEL: Record<string, string> = {
  S: "Сопрано",
  A: "Альт",
  T: "Тенор",
  B: "Бас",
  S1: "Сопрано I",
  S2: "Сопрано II",
  A1: "Альт I",
  A2: "Альт II",
  T1: "Тенор I",
  T2: "Тенор II",
  B1: "Бас I",
  B2: "Бас II",
  Bar: "Баритон",
  Mel: "Мелодія",
}

export function roleLabel(role: string): string {
  return ROLE_LABEL[role] ?? role
}

/**
 * Інструмент рядка буквених акордів (у мікшері — будь-який): жива акустична гітара — справжні удари гітариста
 * (lib/nota/live/pluck.ts). До 29.12 — нейлонова, окремими нотами банку.
 */
export const CHORD_PROGRAM = 25
/** Назва рядка буквених акордів (мікшер, назва доріжки MIDI). */
export const CHORD_LINE = "Акорди"
/**
 * Гучність каналу рядка акордів (CC 7, у партій — 100): акомпанемент — під мелодією. Удари на кожну долю по 4–5
 * струн виходили лише на 1,6 дБ тихіші за мелодію (замір 26.11, «О Тебе я петь желаю»: −38,7 і −37,1 LUFS); 75 —
 * ще на 5 дБ тихіше, разом близько −7 дБ. Під хором (кілька партій) записи хору значно гучніші за гітару: з 75
 * акорди йшли на 13 дБ нижче хору («Не смогли ни костры»: −40,1 і −27,2 LUFS) — майже нечутно; там 100, близько
 * −8 дБ. Мікшер діє поверх.
 */
const CHORD_VOLUME = 75
const CHORD_VOLUME_ENSEMBLE = 100
/** Жива гітара на тих самих акордах на 5,4 дБ гучніша за нейлонову з банку (12 пісень, замір 29.12) — настільки й тихіше. */
const CHORD_VOLUME_LIVE = 0.73

/**
 * Чи грає окремий рядок буквені акорди: букви в нотах є, а гітари чи баса з нотами немає. Букви над партією
 * гітари (Guitar Pro, табулатура) — підпис до того, що гітарист і так грає нотами: другу гітару він не додає.
 */
export function chordsPlayable(doc: NotaDoc): boolean {
  const fretted = new Set<number>()
  let staff = 0
  for (const p of doc.parts)
    for (const st of p.staves) {
      if (!p.kit && (frettedKind(p.program) || st.tab)) fretted.add(staff)
      staff++
    }
  let found = false
  let played = false
  const walk = (list: NotaEvent[], s: number) => {
    for (const e of list) {
      if ("tup" in e) walk(e.e, s)
      else {
        if (e.h?.trim()) found = true
        if (fretted.has(s) && "n" in e && !e.cue) played = true
      }
    }
  }
  for (const m of doc.measures) m.s.forEach((sm, s) => sm?.v.forEach((v) => walk(v, s)))
  return found && !played
}

/**
 * Нотоносці, музикант яких бере інший інструмент за словом над нотами (directions.ts instrumentChange; пари —
 * instruments.ts DOUBLINGS): нотоносець → програма того інструмента. «Piccolo» над третьою флейтою «Dancing Queen» — 72.
 */
export function staffDoublings(doc: NotaDoc): Map<number, number> {
  const out = new Map<number, number>()
  doc.measures.forEach((m) =>
    m.s.forEach((st, s) => {
      if (out.has(s)) return
      const part = doc.parts[staffOwner(doc, s).part]
      if (!part || part.kit || part.program === undefined) return
      for (const v of st?.v ?? [])
        for (const top of v)
          for (const e of "tup" in top ? top.e : [top]) {
            const d = e.txt ? doublingOf(notesProgram(part.program), instrumentChange(e.txt)) : undefined
            if (d !== undefined && !out.has(s)) out.set(s, d)
          }
    }),
  )
  return out
}

/** Які прийоми гри трапляються в нотах кожного нотоносця: стакато/спікато, тремоло від трьох рисок, pizz., con sord. */
export function staffTechniques(doc: NotaDoc): Map<number, Set<Technique>> {
  const out = new Map<number, Set<Technique>>()
  const add = (s: number, k: Technique) => (out.get(s) ?? out.set(s, new Set<Technique>()).get(s)!).add(k)
  for (const m of doc.measures)
    m.s.forEach((st, s) => {
      for (const v of st.v)
        for (const top of v)
          for (const e of "tup" in top ? top.e : [top]) {
            if (e.txt) for (const d of directionsOf(e.txt)) if (d.kind === "technique" && (d.mode === "pizz" || d.mode === "mute")) add(s, d.mode)
            if (!("n" in e)) continue
            if (e.art?.some((a) => a === "staccato" || a === "staccatissimo" || a === "spiccato")) add(s, "short")
            if ((e.trem ?? 0) >= 3) add(s, "trem")
          }
    })
  return out
}

/**
 * Чи змінить щось кнопка «Педаль» програвача (toMidi `pedal`): у нотах є партія фортепіано (з інструментами мікшера —
 * programs), де педаль не позначено. Де позначено, звучить позначена — з кнопкою чи без.
 */
export function pedalChoice(doc: NotaDoc, programs: Record<string, number> = {}): boolean {
  const marked = new Set<number>()
  doc.measures.forEach((m) =>
    m.s.forEach((sm, s) => {
      const has = sm.v.some((v) => v.some((e) => ("tup" in e ? e.e.some((x) => !!x.ped) : !!e.ped)))
      if (has) marked.add(staffOwner(doc, s).part)
    }),
  )
  return soundLines(doc, programs).some((l) => !l.kit && pedalInstrument(l.program) && !marked.has(l.part))
}

/** Рядки звучання: партія/нотоносець, а в хорі — кожен голос окремо. */
/**
 * Останній канал програвача: 8 портів MIDI по 16 каналів. Синтезатор (spessasynth) додає порт, щойно той трапився в
 * нотах. Було 4 порти (63): в оркестрі на 30 партій канали партій займають два порти, і на записане вібрато
 * смичковим (вони в партитурі останні) каналів уже не лишалось.
 */
const LAST_CHANNEL = 127

export function soundLines(doc: NotaDoc, programs: Record<string, number> = {}, guitarStrings = GUITAR_BY_STRING, ports = true): SoundLine[] {
  const lines: SoundLine[] = []
  let channel = 0
  let staff = 0
  // Мікшер і вибір інструментів ведуться за назвою рядка — однакові назви (дві «Voice») розрізняємо.
  const used = new Map<string, number>()
  const unique = (label: string) => {
    const n = (used.get(label) ?? 0) + 1
    used.set(label, n)
    return n > 1 ? `${label} ${n}` : label
  }
  // У першому порту для партій 15 каналів (десятий — ударні). Більший склад (оркестр: 30 партій) — на наступних портах
  // MIDI (порт = канал / 16), як і прийоми гри; без портів (ports = false: файл MIDI для інших програм) зайві рядки
  // ділять 15-й канал, як раніше. До 14.12 так було й у програвачі: в оркестровій партитурі «Dancing Queen» 16 рядків
  // (литаври, голоси, гітара, фортепіано, бас-гітара, арфа, усі смичкові) грали одним каналом — одним інструментом.
  const lastChannel = ports ? LAST_CHANNEL : 15
  const nextChannel = () => {
    const c = channel++
    if (channel % 16 === 9) channel++
    return c > lastChannel ? lastChannel : c
  }
  // Ударні: кожна установка — свій канал ударних (десятий канал порту: 9, 25, 41, 57), обидва нотоносці однієї партії —
  // один канал. Оркестрова перкусія й установка гурту на одному каналі грали одним набором: програвач ставить каналу
  // інструмент рядка, і перемагав останній. Без портів — усі на 9-му.
  const kitChannels = new Map<number, number>()
  const kitChannel = (pi: number) => {
    if (!kitChannels.has(pi)) kitChannels.set(pi, ports ? Math.min(57, 9 + 16 * kitChannels.size) : 9)
    return kitChannels.get(pi)!
  }
  const doublings = staffDoublings(doc)
  doc.parts.forEach((part, pi) => {
    part.staves.forEach((st, local) => {
      const roles = st.voices?.length ? st.voices : [""]
      for (const role of roles) {
        const base = meaningfulName(part.name) || (part.kit ? "Ударні" : part.program != null ? instrumentLabel(part.program) : `Партія ${pi + 1}`)
        const label = unique(role ? roleLabel(role) : part.staves.length > 1 ? `${base} (${local + 1})` : base)
        // Хор: жіночі голоси — жіночим хором, чоловічі — чоловічим (п. 64); мідь у духовому оркестрі —
        // групою (п. 61), якщо інструмент не вибирала людина (instruments.ts choirSection,
        // brassSection); «Голос (соло)» тенора чи баса — чоловічим голосом (voiceSection); вибране в
        // мікшері — понад усе.
        // Партія кларнета з назвою «Bass Clarinet» — бас-кларнетом (reedSection).
        const chosen = programs[label] ?? choirSection(doc, part, st, role) ?? voiceSection(part, st, role) ?? brassSection(doc, part) ?? reedSection(part) ?? part.program ?? 0
        // «Окремі ноти» (9040) — та сама програма 40 з усіма її записами, лише без живих нот.
        const program = notesProgram(chosen)
        // Не вказано (чи типове) — за інструментом, що грає (контрабас і бас-гітари звучать
        // октавою нижче запису); ноти з MIDI — як записано (lib/nota/instruments.ts lineSounds).
        const sounds = lineSounds(part, program)
        lines.push({
          // Ударні — 10-й канал порту (9 з нуля): там кожна клавіша — свій ударний.
          channel: part.kit ? kitChannel(pi) : nextChannel(),
          label,
          role,
          staff,
          part: pi,
          program,
          ...(part.kit ? { kit: true } : {}),
          ...(sounds ? { sounds } : {}),
          ...(part.transpose && !part.kit ? { transpose: part.transpose } : {}),
          ...(isNotesVariant(chosen) ? { notes: true } : {}),
        })
      }
      // Інструмент, який музикант бере за словом над нотами (пікколо третьої флейти), — свій рядок одразу за основним:
      // свій канал, свій звук (живе пікколо) і своє звучання відносно запису (пікколо — октавою вище записаного).
      const dbl = roles.length === 1 && !part.kit ? doublings.get(staff) : undefined
      if (dbl !== undefined) {
        const base = meaningfulName(part.name) || instrumentLabel(part.program ?? 0)
        const label = unique(`${part.staves.length > 1 ? `${base} (${local + 1})` : base} — ${instrumentLabel(dbl)}`)
        const chosen = programs[label] ?? dbl
        const program = notesProgram(chosen)
        const sounds = lineSounds(part, program)
        const transpose = part.concert ? 0 : doublingTranspose(dbl)
        lines.push({ channel: nextChannel(), label, role: "", staff, part: pi, program, double: dbl, ...(sounds ? { sounds } : {}), ...(transpose ? { transpose } : {}), ...(isNotesVariant(chosen) ? { notes: true } : {}) })
      }
      staff++
    })
  })
  // Буквені акорди — окремим рядком, після партій (індекси й канали партій ті самі, що й без нього).
  if (chordsPlayable(doc)) {
    const label = unique(CHORD_LINE)
    lines.push({ channel: nextChannel(), label, role: "", staff: -1, part: -1, program: programs[label] ?? CHORD_PROGRAM, chords: true })
  }
  // Канали легато-двійників — з вільних, по порядку рядків; не вистачило — рядок грає без двійника.
  // Кожному рядку, а не лише тим, де є двійник: тоді канали ті самі за будь-якого вибору інструментів
  // у мікшері (програвач керує ними за soundLines без вибору, MIDI збирається з вибором).
  const busy = new Set(lines.map((l) => l.channel))
  // Гітара по струнах: струна 1 — канал партії, струни 2–6 і приглушені — з вільних (за програмою самої
  // партії, не мікшера: програвач налаштовує канали за soundLines без вибору). Не вистачило — одним каналом. «Окремі
  // ноти» (9027) — та сама гітара: до 29.12 такий вибір у самій партії губив струни, легато й приглушення долонею.
  if (guitarStrings) {
    for (const l of lines) {
      const part = doc.parts[l.part]
      if (l.kit || !part || part.program == null || !GUITAR_STRINGS[notesProgram(part.program)]) continue
      const free: number[] = []
      for (let c = 0; c < 11 && free.length < 6; c++) if (c !== 9 && !busy.has(c)) free.push(c)
      if (free.length < 6) continue
      for (const c of free) busy.add(c)
      l.stringChannels = [l.channel, ...free.slice(0, 5)]
      l.mutedChannel = free[5]
    }
  }
  // Канали гітар і прийомів — після каналів партій на наступних портах.
  let tc = ports ? Math.max(16, channel) : 16
  // Гітари, яким не вистачило каналів першого порту (друга й третя гітара табулатури: у рок-табі дві гітари, бас і
  // ударні — звичайна річ), — теж по струнах: канали струн 2–6 і приглушених беремо на наступних портах, перед
  // каналами прийомів (гра по струнах — основний звук гітари, прийоми — окремі ноти). Без цього перша гітара
  // дзвеніла струнами, а друга грала одним каналом — на 5 дБ тихіше й без накладання струн. ports = false (файл
  // MIDI для інших програм) — лише перший порт, як раніше.
  if (guitarStrings && ports) {
    for (const l of lines) {
      const part = doc.parts[l.part]
      if (l.kit || l.stringChannels || !part || part.program == null || !GUITAR_STRINGS[notesProgram(part.program)]) continue
      const got: number[] = []
      let c = tc
      while (got.length < 6 && c <= LAST_CHANNEL) {
        if (c % 16 !== 9) got.push(c)
        c++
      }
      if (got.length < 6) break
      tc = c
      l.stringChannels = [l.channel, ...got.slice(0, 5)]
      l.mutedChannel = got[5]
    }
  }
  for (const l of lines) {
    if (l.kit || l.stringChannels || l.chords) continue
    // Канали 11–15 — проба й демонстрація інструментів (lib/nota/preview-notes.ts): туди не сідаємо.
    let free = -1
    for (let c = 0; c < 11 && free < 0; c++) if (c !== 9 && !busy.has(c)) free = c
    if (free < 0) break
    busy.add(free)
    l.twinChannel = free
  }
  // Канали прийомів гри — на наступних портах MIDI (кожен порт — ще 16 каналів; мета-подія 0x21 у доріжці), щоб не
  // забирати канали партій і двійників. Канал — кожному прийому, що трапляється в нотах нотоносця, хоч би який
  // інструмент обрано (канали ті самі за будь-якого вибору в мікшері); чи є в інструмента запис прийому — вирішує
  // toMidi. Десятий канал кожного порту — ударні: його минаємо.
  const techOf = staffTechniques(doc)
  for (const l of lines) {
    if (l.kit || l.stringChannels || l.chords) continue
    for (const k of TECHNIQUE_KINDS) {
      if (!techOf.get(l.staff)?.has(k)) continue
      if (tc % 16 === 9) tc++
      if (tc > LAST_CHANNEL) break
      ;(l.techChannels ??= {})[k] = tc++
    }
  }
  // Записане вібрато витриманих нот (AUTO_TECHNIQUES) у нотах не позначають — його вибирає «виконавець» за довжиною
  // ноти. Канали — кожному рядку, після каналів позначених прийомів (тим — першість, коли каналів забракне: тоді
  // вібрато дає колесо модуляції, як раніше). Спершу — рядкам, у чийого інструмента такий запис є (за нотами, а не
  // за вибором у мікшері: канали мають бути ті самі): у великому складі на всіх каналів не стає, і фортепіано, арфа
  // чи голоси, яким записане вібрато не потрібне, забирали їх у смичкових.
  const recorded = (l: SoundLine) => AUTO_TECHNIQUES.some((k) => techniqueProgram(notesProgram(doc.parts[l.part]?.program ?? 0), k) !== undefined)
  for (const l of [...lines.filter(recorded), ...lines.filter((l) => !recorded(l))]) {
    if (l.kit || l.stringChannels || l.chords) continue
    for (const k of AUTO_TECHNIQUES) {
      if (tc % 16 === 9) tc++
      if (tc > LAST_CHANNEL) break
      ;(l.techChannels ??= {})[k] = tc++
    }
  }
  return lines
}

/**
 * Проба нот при введенні (набір, клавіатура фортепіано): що ЗВУЧАТИМЕ в програвачі, а
 * не записана висота. Контрабас і бас-гітари пишуться октавою вище, ніж звучать
 * (NotaPart.sounds, типово — defaultSounds): без цього проба грала ноту на октаву вище,
 * ніж потім у програвачі. Ударні — клавіша ударного (на 10-му каналі), як у toMidi.
 *
 * programs — інструменти з мікшера (як у toMidi): проба звучить тим, що вибрано там, а не
 * інструментом із нот; voice — голос нотоносця (у хорі на одному нотоносці — свій рядок).
 */
export function previewKeys(
  doc: NotaDoc,
  staff: number,
  pitches: Pitch[],
  programs: Record<string, number> = {},
  voice = 0,
): { program: number; keys: number[]; kit: boolean } {
  // Рядок інструмента, який партія бере словом (double), — не голос нотоносця: проба звучить основним.
  const lines = soundLines(doc, programs).filter((l) => l.staff === staff && l.double === undefined)
  // Так само, як програвач роздає ноти голосам (assign): голос vi — рядку vi.
  const line = lines[Math.min(Math.max(0, voice), lines.length - 1)]
  const part = doc.parts[staffOwner(doc, staff).part]
  const program = line?.program ?? part?.program ?? 0
  if (line?.kit ?? part?.kit) return { program, keys: pitches.map((p) => kitKey(drumKey(formatPitch({ ...p, tie: undefined, force: undefined })), program)), kit: true }
  const shift = 12 * (line ? (line.sounds ?? 0) : lineSounds(part, program)) + (line ? (line.transpose ?? 0) : (part?.transpose ?? 0))
  return { program, keys: pitches.map((p) => Math.max(0, Math.min(127, midiOf(p) + shift))), kit: false }
}

/**
 * Де звучить партія нотоносця staff — для проби інструмента в мікшері й у властивостях
 * партії (instrumentPhrase): записані висоти її нот рівно так, як програвач роздає їх
 * рядкам (у хорі — лише голосу role, з акордів — його нота), і що про її звучання каже
 * партія (sounds, program, concert). Зсув на октави рахує вже instrumentPhrase — для того
 * інструмента, який пробують (у мікшері він може бути іншим, ніж у нотах).
 */
/**
 * MIDI для проби — один на партитуру. Партитура після кожної правки — новий об'єкт, тож
 * кеш за самим об'єктом ніколи не застаріє. Раніше кожне «Послухати» й кожна стрілка в
 * списку інструментів мікшера збирали весь MIDI наново (до 0,2 с на великих партитурах).
 */
const hintBuilt = new WeakMap<NotaDoc, ReturnType<typeof toMidi> | null>()
function hintMidi(doc: NotaDoc): ReturnType<typeof toMidi> | null {
  if (!hintBuilt.has(doc)) {
    let built: ReturnType<typeof toMidi> | null = null
    try {
      built = toMidi(doc, { humanize: false, repeats: false, verses: false })
    } catch {
      built = null
    }
    hintBuilt.set(doc, built)
  }
  return hintBuilt.get(doc) ?? null
}

export function phraseHint(doc: NotaDoc, staff: number, role?: string): PhraseHint {
  const part = doc.parts[staffOwner(doc, staff).part]
  const hint: PhraseHint = {
    ...(part?.sounds !== undefined ? { sounds: part.sounds } : {}),
    ...(part?.program !== undefined ? { partProgram: part.program } : {}),
    ...(part?.concert ? { concert: true } : {}),
    ...(part?.soundsSet ? { soundsSet: true } : {}),
    ...(part?.staves[0]?.clef ? { clef: part.staves[0].clef } : {}),
    ...(role ? { role } : {}),
  }
  if (!part || part.kit) return hint
  const built = hintMidi(doc)
  // Ноти, які програвач не збере, — проба все одно звучить (у регістрі інструмента).
  if (!built) return hint
  const written: number[] = []
  built.timeline.lines.forEach((l, i) => {
    if (l.staff !== staff || (role && l.role !== role)) return
    for (const k of built.sounding[i]) written.push(k - 12 * (l.sounds ?? 0))
  })
  if (written.length) hint.written = written
  return hint
}

/**
 * Порядок тактів зі знаками повтору, вольтами й переходами (docs/nota/ЗНАКИ.md, п. 67). Звірено з
 * еталонами MuseScore (його тести repeat_tests.cpp): спершу розгортаються репризи й вольти, потім
 * накладаються переходи.
 *
 * Репризи: «:||» веде до найближчого «||:» перед ним (немає — на початок розділу); кожен «:||» грає
 * стільки разів, скільки на ньому написано (типово 2), а в вольті — ще й поки попереду є вольта з
 * більшим номером («1.–3. :|| 4.» — чотири проходи навіть без числа). Вольта грається на проходах
 * зі своїми номерами.
 *
 * Переходи: D.C./D.S. спрацьовує, коли такт звучить востаннє (усередині реприз — на останньому
 * проході). Далі — від початку чи від найближчого сеньо перед переходом; уже зіграні репризи
 * звучать раз, з останньою вольтою (якщо не jumpRep); «al Fine» — до Fine, «al Coda» — до «To
 * Coda», звідти до коди; просто D.C./D.S., коли в розділі є Fine, — до Fine. Пройшовши місце
 * переходу, музика йде далі, як ішла, — з усіма репризами. Кожен перехід — один раз.
 *
 * Розділи (brk "section") — окремі твори: повтори й переходи — в межах свого розділу.
 */
export function playOrder(doc: NotaDoc, repeats = true): number[] {
  const n = doc.measures.length
  if (!repeats) return Array.from({ length: n }, (_, i) => i)
  // Переходи, записані простим текстом («D.S. al Fine» ремаркою), грають так само, як знаки.
  const ms = doc.measures.map((m) => {
    const nav = measureNavigation(m)
    return nav.jump || nav.segno || nav.coda || nav.fine || nav.toCoda
      ? { ...m, jump: nav.jump, jumpRep: nav.rep, segno: nav.segno, coda: nav.coda, fine: nav.fine, toCoda: nav.toCoda }
      : m
  })
  const order: number[] = []
  let from = 0
  for (let i = 0; i < n; i++) {
    if (ms[i].brk !== "section" && i < n - 1) continue
    order.push(...sectionOrder(ms, from, i + 1))
    from = i + 1
  }
  return order
}

/** Суміжні такти з вольтами навколо такту i: [перший, останній]. */
function voltaGroup(ms: NotaMeasure[], i: number, a: number, b: number): [number, number] {
  let g = i
  let h = i
  while (g > a && ms[g - 1].ending?.length) g--
  while (h < b - 1 && ms[h + 1].ending?.length) h++
  return [g, h]
}

/** Такт i — в останній вольті своєї групи (так грається останній прохід). */
function lastVolta(ms: NotaMeasure[], i: number, a: number, b: number): boolean {
  const [g, h] = voltaGroup(ms, i, a, b)
  const max = Math.max(...ms.slice(g, h + 1).flatMap((m) => m.ending ?? []))
  return !!ms[i].ending?.includes(max)
}

/**
 * Такт i — справді у вольті: біля його групи вольт є знак «:‖». Без нього (помилка набору чи розпізнавання) такт
 * звичайний і грається — інакше такти «другої вольти» не звучали б ніколи (власник 13.12).
 */
function inVolta(ms: NotaMeasure[], i: number, a: number, b: number): boolean {
  if (!ms[i].ending?.length) return false
  const [g, h] = voltaGroup(ms, i, a, b)
  return ms.slice(Math.max(a, g - 1), h + 1).some((m) => !!m.repEnd)
}

/** Останній прохід від такту from: кожна реприза раз, з вольт — остання. До кінця розділу b. */
function finalPass(ms: NotaMeasure[], from: number, a: number, b: number): number[] {
  const out: number[] = []
  for (let i = from; i < b; i++) if (!inVolta(ms, i, a, b) || lastVolta(ms, i, a, b)) out.push(i)
  return out
}

/** Репризи й вольти розділу [a, b), розгорнуті від такту from (лічильники — з нуля). */
function unroll(ms: NotaMeasure[], a: number, b: number, from: number): number[] {
  const startOf = (e: number) => {
    for (let k = e; k > a; k--) if (ms[k].repStart) return k
    return a
  }
  // Прохід вольти рахується для «||:» перед групою вольт (такт вольти може й сам починати нову репризу).
  const voltaStart = (i: number) => {
    const [g] = voltaGroup(ms, i, a, b)
    return g > a ? startOf(g - 1) : a
  }
  // «Місцева» реприза: проста «:||» (без вольти), після якої — до наступного «||:» — стоїть група вольт із тим
  // самим «||:» («||: A :|| B [1, 2] :|| [3]»: куплет — A двічі, далі приспів; вольти нумерують куплети). Вона
  // звучить двічі в КОЖНОМУ проході й сама проходів не рахує: інакше перша вольта звучала б на раз менше, а
  // в дальших куплетах A — лише раз. У MuseScore такого запису немає; де вольт далі немає — усе як у нього.
  const local = (i: number, s: number) => {
    for (let k = i + 1; k < b; k++) {
      if (ms[k].repStart) return false
      if (ms[k].ending?.length) return voltaStart(k) === s
    }
    return false
  }
  const count = new Map<number, number>()
  const pass = new Map<number, number>()
  const out: number[] = []
  let i = from
  let guard = 0
  while (i < b && guard++ < 100000) {
    const m = ms[i]
    if (m.ending?.length && inVolta(ms, i, a, b)) {
      const p = pass.get(voltaStart(i)) ?? 1
      // Вольта одразу після «:‖», без свого «:‖», до якої повтор уже не дійде (усі її номери менші за
      // прохід), — остання: так буває, коли розпізнавання приписало «1.» не тому такту («1» над
      // останнім тактом після «:‖»), — інакше кінець п'єси пропав би.
      const [g, h] = voltaGroup(ms, i, a, b)
      const group = ms.slice(g, h + 1)
      const orphan = g > a && !!ms[g - 1].repEnd && !group.some((x) => x.repEnd) && group.every((x) => (x.ending ?? []).every((e) => e < p))
      if (!m.ending.includes(p) && !orphan) {
        i++
        continue
      }
    }
    out.push(i)
    if (m.repEnd) {
      const c = (count.get(i) ?? 0) + 1
      count.set(i, c)
      const s = m.ending?.length ? voltaStart(i) : startOf(i)
      const p = pass.get(s) ?? 1
      let more = c < Math.max(2, m.repEnd)
      if (!more && m.ending?.length) {
        const [g, h] = voltaGroup(ms, i, a, b)
        more = ms.slice(g, h + 1).some((x) => (x.ending ?? []).some((e) => e > p))
      }
      if (more) {
        if (!m.ending?.length && local(i, s)) {
          i = s
          continue
        }
        pass.set(s, p + 1)
        if (m.ending?.length) {
          const [g] = voltaGroup(ms, i, a, b)
          for (let k = s; k < g; k++) if (ms[k].repEnd && !ms[k].ending?.length && local(k, s)) count.delete(k)
        }
        i = s
        continue
      }
    }
    i++
  }
  return out
}

function sectionOrder(ms: NotaMeasure[], a: number, b: number): number[] {
  const hasFine = ms.slice(a, b).some((m) => m.fine)
  const hasSegno = ms.slice(a, b).some((m) => m.segno)
  const lastIndex = (seq: number[]) => {
    const at = new Map<number, number>()
    seq.forEach((x, k) => at.set(x, k))
    return at
  }
  const segnoFor = (i: number) => {
    for (let k = i; k >= a; k--) if (ms[k].segno) return k
    for (let k = i + 1; k < b; k++) if (ms[k].segno) return k
    return a
  }

  // Кода для переходу з такту i: перша після нього (два переходи з однією «To Coda» ведуть кожен
  // до своєї коди); немає — остання перед ним.
  const codaFor = (i: number) => {
    for (let k = i + 1; k < b; k++) if (ms[k].coda) return k
    for (let k = i; k >= a; k--) if (ms[k].coda) return k
    return -1
  }
  const out: number[] = []
  const used = new Set<number>()
  let seq = unroll(ms, a, b, a)
  let lastAt = lastIndex(seq)
  let until: "fine" | "coda" | null = null
  let coda = -1
  let k = 0
  let guard = 0
  while (k < seq.length && guard++ < 100000) {
    const i = seq[k]
    const m = ms[i]
    out.push(i)
    // Fine і «To Coda» діють, коли такт звучить востаннє (з повторами після переходу — на останньому проході).
    const final = lastAt.get(i) === k
    if (until === "fine" && m.fine && final) break
    if (until === "coda" && m.toCoda && final) {
      until = null
      if (coda < 0) break
      const q = seq.indexOf(coda, k + 1)
      if (q >= 0) k = q
      else {
        seq = finalPass(ms, coda, a, b)
        lastAt = lastIndex(seq)
        k = 0
      }
      continue
    }
    // Перехід без цілі не виконується (як у MuseScore): D.S., коли в розділі немає сеньо, й «al Fine»
    // без Fine — так буває, коли розпізнавання загубило знак; тоді музика йде далі, як написано.
    const aimless = !!m.jump && ((m.jump.startsWith("D.S.") && !hasSegno) || (m.jump.endsWith("al Fine") && !hasFine))
    if (m.jump && !used.has(i) && final && !aimless) {
      used.add(i)
      const target = m.jump.startsWith("D.S.") ? segnoFor(i) : a
      until = m.jump.endsWith("al Fine") ? "fine" : m.jump.endsWith("al Coda") ? "coda" : hasFine ? "fine" : null
      coda = codaFor(i)
      if (m.jumpRep) seq = unroll(ms, a, b, target)
      else {
        // До місця переходу — останнім проходом; далі — як ішла музика (з репризами після переходу).
        const replay = finalPass(ms, target, a, b)
        const cut = replay.findIndex((x) => x > i)
        const next = cut >= 0 ? replay[cut] : -1
        const q = next >= 0 ? seq.indexOf(next, k + 1) : -1
        seq = cut < 0 ? replay : [...replay.slice(0, cut), ...(q >= 0 ? seq.slice(q) : replay.slice(cut))]
      }
      lastAt = lastIndex(seq)
      k = 0
      continue
    }
    k++
  }
  return out
}

/**
 * Повтор такту (%): такт із mrpt звучить як попередні 1, 2 чи 4 такти (п. 67). Для гри — копія
 * документа, де такі такти мають ноти тих тактів; малюється ж знак повтору (lib/nota/mei.ts).
 */
export function resolveMeasureRepeats(doc: NotaDoc): NotaDoc {
  if (!doc.measures.some((m) => measureRepeat(m))) return doc
  const out: NotaDoc = { ...doc, measures: doc.measures.map((m) => ({ ...m })) }
  out.measures.forEach((m, i) => {
    const k = measureRepeat(m)
    if (!k) return
    // Такт i з повтором N тактів: береться такт на N раніше (для 2-тактового — i−2, i−1 по черзі).
    // Слова — ні: склади звучать і показуються там, де написані.
    const src = out.measures[i - k]
    if (src) m.s = JSON.parse(JSON.stringify(src.s, (key, v) => (key === "l" ? undefined : v)))
  })
  return out
}

/**
 * Куплети (правило власника 29.09.2026): «у нотах буває слова в кілька рядків — це куплети,
 * кожен рядок — куплет». Грається п'єса стільки разів, скільки куплетів, щоразу зі словами
 * свого. Куплети під знаками повтору вже «з'їдає» сам повтор (перший раз — 1-й куплет,
 * повтор — 2-й), тож проходів тоді менше. Приспів — один рядок — звучить у кожному проході.
 */
export type VersePlan = {
  /** Скільки разів грати всю п'єсу. */
  passes: number
  /** Справжніх рядків слів (куплетів). */
  verses: number
  /** Скільки разів за прохід звучить такт (повтори): індекс такту → разів. */
  times: Map<number, number>
  /** Справжні рядки слів на ноті (індекси в NoteEvent.l): один — приспів, більше — куплети. */
  linesAt: (note: NoteEvent) => number[]
  /**
   * Рядок слів (індекс у NoteEvent.l), що звучить на ноті такту mi: прохід pass (з 0), occ — котрий раз
   * за прохід звучить такт; passes — скільки проходів грається (типово — за планом). null — без слів.
   */
  lineFor: (note: NoteEvent, mi: number, pass: number, occ: number, passes?: number) => number | null
  /** Такти, що звучать лише в останньому проході: куплет, виписаний окремо після спільних рядків. */
  lastOnly: Set<number>
  /**
   * Скільки перших тактів гри (playOrder) пропустити в другому й дальших проходах: п'єса «приспів — куплети —
   * D.C. al Fine» щоразу кінчається приспівом, тож наступний куплет починається одразу після Fine.
   */
  head: number
  /**
   * Такти, що звучать іще раз після останнього проходу: п'єса «приспів … Fine — куплети» без знака повернення
   * (D.C. не надруковано) кінчається приспівом — від початку до Fine.
   */
  tail: number[]
  /**
   * Де в останньому такті tail кінець (частка цілої ноти від початку такту): Fine стоїть над нотою посеред
   * такту, а далі в ньому — затакт до куплету, який наприкінці вже не звучить. null — такт звучить цілий.
   */
  tailCut: number | null
  /**
   * З котрого такту гри (playOrder) починається останній прохід: останній куплет надруковано лише під другою
   * частиною нот — його співають одразу після попереднього, не граючи першу частину без слів. 0 — з початку.
   */
  lastFrom: number
  /**
   * Затакт окремо виписаного куплету, що стоїть у кінці останнього спільного такту («…ди-мы. | 3. Путь»): до
   * останнього проходу він не звучить — після приспіву йде затакт наступного куплету з початку п'єси. from — де
   * він починається (частка цілої ноти від початку такту); cut — такт на ньому обривається (п'єса починається
   * затактом тієї самої довжини), інакше його ноти мовчать, а такт лишається повним. null — такого затакту немає.
   */
  lateLead: { mi: number; from: number; cut: boolean } | null
}

/**
 * Такт звучання: прохід (куплет), котрий раз за прохід він звучить, де обривається (cut — VersePlan.tailCut чи
 * lateLead) і звідки в ньому мовчать ноти (mute — lateLead без затакту на початку п'єси).
 */
export type Sounding = { mi: number; pass: number; occ: number; cut?: number; mute?: number }

/** Усі такти звучання по порядку: one — порядок одного проходу (playOrder), passes — скільки проходів грати. */
export function soundingOrder(one: number[], plan: VersePlan, passes: number): Sounding[] {
  const order: Sounding[] = []
  let seen = new Map<number, number>()
  for (let p = 0; p < passes; p++) {
    seen = new Map<number, number>()
    for (const [at, mi] of one.entries()) {
      // Куплет, виписаний окремо після спільних рядків, звучить лише в останньому проході.
      if (p < passes - 1 && plan.lastOnly.has(mi)) continue
      // Приспів на початку п'єси з D.C. al Fine звучить лише раз: дальші проходи — від куплету.
      if (p > 0 && at < plan.head) continue
      // Останній куплет, надрукований лише під другою частиною нот, починається з неї.
      if (p > 0 && p === plan.passes - 1 && at < plan.lastFrom) continue
      const occ = seen.get(mi) ?? 0
      seen.set(mi, occ + 1)
      order.push({ mi, pass: p, occ })
    }
    // Затакт окремо виписаного куплету в кінці проходу: до останнього проходу не звучить.
    const end = order[order.length - 1]
    const lead = plan.lateLead
    if (lead && p < passes - 1 && end && end.pass === p && end.mi === lead.mi) {
      if (lead.cut) end.cut = lead.from
      else end.mute = lead.from
    }
  }
  // Fine без знака повернення: після останнього куплету — ще раз від початку до Fine.
  plan.tail.forEach((mi, k) => {
    const occ = seen.get(mi) ?? 0
    seen.set(mi, occ + 1)
    order.push({ mi, pass: passes - 1, occ, ...(k === plan.tail.length - 1 && plan.tailCut !== null ? { cut: plan.tailCut } : {}) })
  })
  return order
}

/** Склад куплету на ноті (не порожній і не розспів «_»). */
function sung(x: string | null | undefined): boolean {
  return !!x && x !== "_" && !!x.replace(/[-_\u2010]$/, "").trim()
}

export function versePlan(doc: NotaDoc, repeats = true): VersePlan {
  const one = playOrder(doc, repeats)
  const times = new Map<number, number>()
  for (const mi of one) times.set(mi, (times.get(mi) ?? 0) + 1)
  // Справжні рядки — ті, де хоч три склади й хоч п'ята частина складів найповнішого рядка: поодинокі
  // склади на п'ятому рядку (чи сміттєвий «рядок» над куплетами) — розпізнавання, а не куплет.
  const count: number[] = []
  const notesOf = (list: NotaEvent[], out: NoteEvent[] = []): NoteEvent[] => {
    for (const e of list) {
      if ("tup" in e) notesOf(e.e, out)
      else if ("n" in e) out.push(e)
    }
    return out
  }
  const all: { mi: number; note: NoteEvent }[] = []
  doc.measures.forEach((m, mi) => m.s.forEach((sm) => sm.v.forEach((v) => notesOf(v).forEach((note) => all.push({ mi, note })))))
  for (const { note } of all) note.l?.forEach((x, k) => {
    if (sung(x)) count[k] = (count[k] ?? 0) + 1
  })
  // Порожній рядок посередині (куплет 2 не підписано, 3-й є) — «дірка» в масиві: рахуємо циклом.
  let most = 0
  for (let k = 0; k < count.length; k++) most = Math.max(most, count[k] ?? 0)
  const real = new Set<number>()
  for (let k = 0; k < count.length; k++) if ((count[k] ?? 0) >= Math.max(3, most / 5)) real.add(k)
  const verses = real.size
  const linesAt = (note: NoteEvent) => (note.l ?? []).flatMap((x, k) => (real.has(k) && sung(x) ? [k] : []))
  // Куплетів поза повторами — стільки й проходів; усі куплети під повтором — повтор їх і грає.
  let outside = 0
  let inside = 0
  let repeat = 1
  for (const { mi, note } of all) {
    const t = times.get(mi) ?? 1
    repeat = Math.max(repeat, t)
    if (t > 1) inside = Math.max(inside, linesAt(note).length)
    else outside = Math.max(outside, linesAt(note).length)
  }
  const passes = Math.min(8, Math.max(1, outside >= 2 ? outside : inside > repeat ? Math.ceil(inside / repeat) : 1))

  // Котрий рядок звучить на ноті — рахується за рядками КУПЛЕТІВ ЦЬОГО МІСЦЯ, а не за тим, скільки рядків
  // на самій ноті: де в одному куплеті складу немає (розспів), рядків на ноті менше, і лік «котрий на ноті»
  // зсував усі дальші куплети (у 1-му куплеті звучав склад 2-го, останній не звучав ніколи).
  const n = doc.measures.length
  /** Рядки-суперники такту: ті, що стоять на одній ноті з іншим рядком. */
  const comp: Set<number>[] = doc.measures.map(() => new Set<number>())
  for (const { mi, note } of all) {
    const here = linesAt(note)
    if (here.length > 1) for (const k of here) comp[mi].add(k)
  }
  const sameEnding = (x: number, y: number) => (doc.measures[x].ending ?? []).join() === (doc.measures[y].ending ?? []).join()
  /** Сусідні такти x, y однієї будови: стільки ж звучань, та сама вольта, між ними немає знаків повтору й межі розділу. */
  const sameStep = (x: number, y: number) =>
    (times.get(x) ?? 1) === (times.get(y) ?? 1) && sameEnding(x, y) && !doc.measures[x].repEnd && !doc.measures[y].repStart && doc.measures[x].brk !== "section"
  const sameSpan = (x: number, y: number) => {
    for (let k = x; k < y; k++) if (!sameStep(k, k + 1)) return false
    return true
  }
  const joined = (x: number, y: number) => comp[x].size > 0 && comp[y].size > 0 && sameStep(x, y) && [...comp[y]].some((k) => comp[x].has(k))
  /** Ноти зі словами кожного голосу по порядку (at — такт і місце в ньому): для сусідів ноти й «хвоста» групи тактів. */
  type Sung = { note: NoteEvent; mi: number; at: number; rows: number[] }
  const voices: Sung[][] = []
  const sungIn: Sung[][] = doc.measures.map(() => [])
  const ctx = measureContexts(doc)
  doc.measures[0]?.s.forEach((_, si) => {
    for (let vi = 0; vi < 8; vi++) {
      const seq: Sung[] = []
      doc.measures.forEach((m, mi) => {
        const voice = m.s[si]?.v[vi]
        if (!voice) return
        for (const f of flattenVoice(voice, ctx[mi].length, { m: mi, s: si, v: vi })) {
          if (!("n" in f.ev)) continue
          const rows = linesAt(f.ev)
          if (!rows.length) continue
          const x = { note: f.ev, mi, at: mi * 1000 + toNum(f.onset), rows }
          seq.push(x)
          sungIn[mi].push(x)
        }
      })
      if (seq.length) voices.push(seq)
    }
  })
  /** Рядки куплетів для такту: спільні для суміжних тактів однієї будови, чиї рядки перетинаються. */
  const rowsAt: number[][] = new Array(n)
  // Затакт до НАСТУПНОГО куплету в кінці повторюваного відтинку (під вольтою «1, 2»: останній склад 1-го й 2-го
  // куплетів, а далі — затакти 2-го й 3-го): на таких нотах рядки зсунуті на один. Лише там, де такт звучить
  // кілька разів за прохід: у п'єсі без повторів нота без першого рядка в кінці — це розспів у першому куплеті.
  const shifted = new Set<NoteEvent>()
  for (let from = 0, mi = 1; mi <= n; mi++) {
    if (mi < n && joined(mi - 1, mi)) continue
    const rows = new Set<number>()
    for (let k = from; k < mi; k++) for (const r of comp[k]) rows.add(r)
    const list = [...rows].sort((x, y) => x - y)
    for (let k = from; k < mi; k++) rowsAt[k] = list
    if (list.length) {
      // «Хвіст» — після останньої ноти з першим рядком у БУДЬ-ЯКОМУ голосі (у другого голосу слова можуть
      // скінчитись раніше — це не кінець відтинку).
      const inside = sungIn.slice(from, mi).flat()
      const lastFirst = Math.max(-1, ...inside.filter((x) => x.rows.includes(list[0])).map((x) => x.at))
      for (const x of inside) {
        if (lastFirst >= 0 && x.at > lastFirst + 1e-9 && (times.get(x.mi) ?? 1) > 1 && x.rows.length < list.length && x.rows.every((r) => rows.has(r))) shifted.add(x.note)
      }
    }
    from = mi
  }
  // Одинокий рядок на ноті — або спільний текст (приспів, затакт до нього, слова вольти): звучить щоразу; або
  // склади, що є лише в одному куплеті (в інших тут розспів чи пауза): звучать лише у своєму. Свої — це:
  // • склади, зв'язані переносом із сусідньою нотою, де цей рядок стоїть серед куплетів («Е-ди-|но-» першого
  //   куплету; затакт «Хва-» перед «|ли», коли інші куплети починаються без затакту);
  // • одинока нота поруч із нотою з куплетами;
  // • у такті з куплетами — будь-який рядок, крім першого з них (спільний текст друкують у першому).
  const specific = new Map<NoteEvent, number[]>()
  const hyphen = (x: Sung, row: number) => /[-\u2010]$/.test(x.note.l?.[row] ?? "")
  for (const seq of voices)
    for (let i = 0; i < seq.length; ) {
      let j = i
      while (j + 1 < seq.length && seq[j + 1].rows.length === 1 && seq[i].rows.length === 1 && seq[j + 1].rows[0] === seq[i].rows[0]) j++
      if (seq[i].rows.length === 1) {
        const row = seq[i].rows[0]
        const prev = i > 0 && seq[i - 1].rows.length > 1 ? seq[i - 1] : null
        const next = j + 1 < seq.length && seq[j + 1].rows.length > 1 ? seq[j + 1] : null
        // Перенос зв'язує лише в межах одного відтинку: слово з вольти продовжується вже в іншому рядку (приспів).
        const linkNext = !!next && next.rows.includes(row) && hyphen(seq[j], row) && sameSpan(seq[j].mi, next.mi)
        const linkPrev = !!prev && prev.rows.includes(row) && hyphen(prev, row) && sameSpan(prev.mi, seq[i].mi)
        const lone = j === i && (!!prev || !!next)
        for (let k = i; k <= j; k++) {
          const own = rowsAt[seq[k].mi]
          const list = own.length ? own : linkNext ? rowsAt[next!.mi] : linkPrev ? rowsAt[prev!.mi] : own
          if (!list.includes(row)) continue
          if (linkNext || linkPrev || (own.length > 0 && (lone || row !== list[0]))) specific.set(seq[k].note, list)
        }
      }
      i = j + 1
    }
  // Куплет, виписаний окремо після спільних рядків (свій номер, своя музика): хвіст п'єси, де всі слова —
  // у рядках, яких раніше не було й які йдуть далі за куплети. Він звучить раз — в останньому проході.
  const lastOnly = new Set<number>()
  const lateRows = new Set<number>()
  if (passes > 1) {
    const rowsOf = (mi: number) => {
      const out = new Set<number>()
      for (const sm of doc.measures[mi].s) for (const v of sm.v) for (const note of notesOf(v)) for (const k of linesAt(note)) out.add(k)
      return out
    }
    const per = doc.measures.map((_, mi) => rowsOf(mi))
    let last = n - 1
    while (last >= 0 && !comp[last].size) last--
    const body = new Set<number>()
    for (let mi = 0; mi <= last; mi++) for (const k of comp[mi]) body.add(k)
    const top = Math.max(-1, ...body)
    // Хвіст — такти до кінця п'єси, де немає жодного складу з рядків куплетів. Новий рядок може початись на такт
    // раніше (затакт окремого куплету в останньому такті спільних); якщо ж він почався ще раніше, а далі знову
    // йдуть рядки куплетів — це не окремий куплет, а щось складніше: тоді нічого не чіпаємо.
    let tail = n
    for (let mi = n - 1; mi > last; mi--) {
      if ([...per[mi]].some((k) => k <= top)) break
      tail = mi
    }
    let firstLate = n
    for (let mi = n - 1; mi >= 0; mi--) if ([...per[mi]].some((k) => k > top)) firstLate = mi
    const late = new Set<number>()
    for (let mi = tail; mi < n; mi++) for (const k of per[mi]) late.add(k)
    if (late.size === 1 && last >= 0 && tail - firstLate <= 1) {
      for (let mi = tail; mi < n; mi++) lastOnly.add(mi)
      for (const k of late) lateRows.add(k)
    }
  }
  // Затакт цього куплету — у кінці останнього спільного такту: усі його ноти зі словами — лише з рядка окремого
  // куплету й стоять після останньої ноти зі словами куплетів. У попередніх проходах він не звучить (раніше перед
  // другим куплетом звучали два затакти поспіль — чужий і свій). Довжина затакту початку п'єси та сама — такт
  // обривається на ньому; ні — ноти мовчать, а такт лишається повним (лік не збивається).
  let lateLead: VersePlan["lateLead"] = null
  if (lastOnly.size) {
    const mi = Math.min(...lastOnly) - 1
    if (mi >= 0) {
      const isLate = (x: Sung) => x.rows.every((r) => lateRows.has(r))
      const lates = sungIn[mi].filter(isLate).map((x) => x.at - mi * 1000)
      const lastOther = Math.max(-1, ...sungIn[mi].filter((x) => !isLate(x)).map((x) => x.at - mi * 1000))
      if (lates.length && lates.every((t) => t > lastOther + 1e-9) && sungIn[mi].some((x) => !isLate(x))) {
        const from = Math.min(...lates)
        const first = one[0]
        const cut = first !== undefined && first !== mi && Math.abs(toNum(ctx[first].length) - (toNum(ctx[mi].length) - from)) < 1e-9
        lateLead = { mi, from, cut }
      }
    }
  }
  // «Приспів — куплети — D.C. al Fine»: гра кінчається поверненням на початок і приспівом до Fine. Якби кожен
  // прохід починався з початку, приспів між куплетами звучав би двічі поспіль (кінець одного проходу й початок
  // наступного). Тому дальші проходи починаються після першого Fine. Лише коли повернена частина — спільний
  // текст (у ній немає рядків куплетів): де куплети стоять і в ній, порядок інший, і ми його не чіпаємо.
  let head = 0
  if (passes > 1 && one.length > 1) {
    const end = one[one.length - 1]
    let back = one.length - 1
    while (back > 0 && one[back - 1] < one[back]) back--
    const first = one.indexOf(end)
    const jumped = back > 0 && !!measureNavigation(doc.measures[one[back - 1]]).jump && one[back] === one[0]
    if (jumped && first >= 0 && first < back && one.slice(0, first + 1).every((mi) => !comp[mi].size)) head = first + 1
  }
  // «Приспів … Fine — куплети» без знака повернення. Слово Fine посеред п'єси каже, де кінець, а «D.C.» не
  // надруковано: музикант після останнього куплету грає з початку до Fine. MuseScore такого Fine не виконує,
  // тому це не в playOrder, а лише в грі з куплетами. Тільки найпростіший випадок: один розділ, одне Fine не
  // в останньому такті, жодного переходу чи знака (D.C., D.S., сеньо, кода), а до Fine — спільний текст.
  let tail: number[] = []
  let tailCut: number | null = null
  if (repeats && n > 1 && !doc.measures.some((m, mi) => m.brk === "section" && mi < n - 1)) {
    const navs = doc.measures.map((m) => measureNavigation(m))
    const fines = navs.flatMap((nav, mi) => (nav.fine ? [mi] : []))
    if (fines.length === 1 && fines[0] < n - 1 && !navs.some((nav) => nav.jump || nav.segno || nav.coda || nav.toCoda)) {
      const f = fines[0]
      const fm = doc.measures[f]
      // Fine над нотою посеред такту: кінець — де кінчається ця нота (далі в такті — затакт до куплету).
      let cut: number | null = null
      if (!fm.fine && !navigationOf(fm.text)?.fine) {
        let end = 0
        fm.s.forEach((sm, si) =>
          sm.v.forEach((voice, vi) => {
            for (const x of flattenVoice(voice, ctx[f].length, { m: f, s: si, v: vi }))
              if ("txt" in x.ev && navigationOf(x.ev.txt)?.fine) end = Math.max(end, toNum(x.onset) + toNum(x.dur))
          }),
        )
        if (end > 0 && end < toNum(ctx[f].length) - 1e-9) cut = end
      }
      const before = (x: Sung) => x.mi < f || (x.mi === f && (cut === null || x.at - f * 1000 < cut - 1e-9))
      if (voices.every((seq) => seq.every((x) => !before(x) || x.rows.length <= 1))) {
        const measures = doc.measures.map((m, mi) => (mi === n - 1 ? { ...m, jump: "D.C. al Fine" as const } : m))
        const sim = playOrder({ ...doc, measures }, true)
        if (sim.length > one.length && one.every((mi, k) => sim[k] === mi) && sim[sim.length - 1] === f) {
          tail = sim.slice(one.length)
          tailCut = cut
        }
      }
    }
  }
  // Рядки, яких у такті немає «відтинком»: рядок куплету лежить між рядками такту, але його немає ні тут, ні
  // в сусідніх тактах (хоча б у трьох поспіль) — приспів із двома текстами, а не розспів в одному такті.
  const gapRows: Set<number>[] = doc.measures.map(() => new Set<number>())
  for (let mi = 0; mi < n; mi++) {
    if (comp[mi].size < 2) continue
    const lo = Math.min(...comp[mi])
    const hi = Math.max(...comp[mi])
    for (const r of rowsAt[mi]) {
      if (comp[mi].has(r) || r < lo || r > hi) continue
      let from = mi
      let to = mi
      while (from > 0 && comp[from - 1].size > 0 && !comp[from - 1].has(r) && sameStep(from - 1, from)) from--
      while (to + 1 < n && comp[to + 1].size > 0 && !comp[to + 1].has(r) && sameStep(to, to + 1)) to++
      if (to - from + 1 >= 3) gapRows[mi].add(r)
    }
  }
  // Рядки куплетів усієї п'єси (коли проходів стільки, скільки куплетів поза повторами): найповніший набір рядків
  // серед тактів, що звучать раз за прохід. За ним у місцях, де рядків менше, рядок зберігає свій номер.
  let verseSlots: number[] = []
  if (outside >= 2) for (let mi = 0; mi < n; mi++) if ((times.get(mi) ?? 1) === 1 && rowsAt[mi].length > verseSlots.length) verseSlots = rowsAt[mi]
  // Останній куплет лише під другою частиною нот: під першою половиною пісні — рядки куплетів 1…k−1, під другою —
  // ще й k-й («Мы с тобой даны друг другу Богом…» четвертим рядком під приспівною половиною). Це заключний текст:
  // його співають одразу після попереднього куплету. Раніше останній прохід грав усю першу половину без слів.
  // Лише в п'єсі без повторів і переходів, де проходи — це куплети, і не для куплету, виписаного окремо (lastOnly).
  let lastFrom = 0
  if (passes > 1 && outside >= 2 && !lastOnly.size && verseSlots.length === passes && one.length === n && one.every((mi, k) => mi === k)) {
    const row = verseSlots[passes - 1]
    const has = (mi: number) => sungIn[mi].some((x) => x.rows.includes(row))
    let first = 0
    while (first < n && !has(first)) first++
    if (first > 0 && first < n && comp.slice(0, first).some((c) => c.size > 0)) lastFrom = first
  }
  const lineFor = (note: NoteEvent, mi: number, pass: number, occ: number, total = passes): number | null => {
    const here = linesAt(note)
    if (!here.length) return null
    if (here.length === 1 && !specific.has(note)) return lateRows.has(here[0]) && pass < total - 1 ? null : here[0]
    const rows = specific.get(note) ?? (rowsAt[mi]?.length ? rowsAt[mi] : here)
    // Місце, де рядків менше, ніж куплетів (такт звучить раз за прохід): звучить рядок СВОГО куплету, а не
    // «котрий за ліком». Приспів із двома текстами — «після 1-го й 2-го куплету» та «після 3-го» (набрані на
    // висоті рядків 1 і 3) — у другому куплеті співає перший текст: діє той, що почався раніше.
    if (total > 1 && (times.get(mi) ?? 1) === 1 && rows.length < verseSlots.length && rows.every((r) => verseSlots.includes(r))) {
      const v = verseSlots[pass]
      if (v === undefined) return null
      const row = rows.includes(v) ? v : v > rows[0] && v < rows[rows.length - 1] ? [...rows].reverse().find((r) => r < v) : undefined
      return row !== undefined && here.includes(row) ? row : null
    }
    // Рядок зберігає свій номер серед куплетів цього місця: де в якомусь куплеті складу немає (розспів), нота
    // в його проході мовчить. Затакти наступних куплетів (у кінці відтинку) — на один рядок далі.
    const v = verseFor(rows.length, pass, occ, times.get(mi) ?? 1, total)
    if (v === null) return null
    let row: number | undefined = rows[v + (shifted.has(note) ? 1 : 0)]
    // Рядка цього куплету немає в усьому відтинку (а не лише на цій ноті) — діє текст, що почався раніше.
    if (row !== undefined && !here.includes(row) && gapRows[mi].has(row)) row = [...comp[mi]].filter((r) => r < row!).sort((x, y) => y - x)[0]
    return row !== undefined && here.includes(row) ? row : null
  }
  return { passes, verses, times, linesAt, lineFor, lastOnly, head, tail, tailCut, lastFrom, lateLead }
}

/**
 * Котрий рядок слів звучить на ноті: прохід pass (з 0), occ — котрий раз за прохід звучить
 * її такт (повтор), times — скільки разів він звучить за прохід, lines — рядків на ноті.
 * null — у цьому проході нота без слів.
 */
export function verseFor(lines: number, pass: number, occ: number, times: number, passes: number): number | null {
  if (lines <= 1) return lines ? 0 : null
  // Один прохід: куплети розбирає повтор — по рядку на звучання; звучань більше, ніж рядків (повернення
  // D.S., реприза всередині репризи) — рядки йдуть по колу.
  if (passes <= 1) return times > 1 ? occ % lines : 0
  const k = pass * times + occ
  // Рядків стільки, скільки звучань за всі проходи (чи більше): по рядку на звучання.
  if (lines >= passes * times) return k < lines ? k : null
  // Рядків стільки, скільки проходів: кожен прохід — свій куплет, на повторі ті самі слова.
  if (lines === passes) return pass
  // Рядків стільки, скільки разів звучить такт: «перший раз — другий раз», у кожному проході однаково.
  if (lines === times) return occ
  // Рядків більше, ніж проходів, але не на всі звучання (три рядки під повтором у два проходи): підряд, решта — без слів.
  if (lines > passes) return k < lines ? k : null
  return pass < lines ? pass : null
}

// ── Запис MIDI ───────────────────────────────────────────────────────────────

type MidiEv = { tick: number; order: number; bytes: number[] }

function vlq(n: number): number[] {
  const out = [n & 0x7f]
  n >>= 7
  while (n > 0) {
    out.unshift((n & 0x7f) | 0x80)
    n >>= 7
  }
  return out
}

function textBytes(s: string): number[] {
  return [...new TextEncoder().encode(s)]
}

function trackChunk(events: MidiEv[]): number[] {
  // Тіки бувають дробові: «виконавець» зсуває ноти на мілісекунди. Округлюємо кожну подію окремо —
  // дельта з дробом у vlq втрачала частку тіку, втрати накопичувались, і за твір партії
  // розходились на долі й такти (у кожної доріжки — своя кількість подій, тож і своє відставання).
  for (const e of events) e.tick = Math.max(0, Math.round(e.tick))
  events.sort((a, b) => a.tick - b.tick || a.order - b.order)
  const body: number[] = []
  let last = 0
  for (const e of events) {
    body.push(...vlq(e.tick - last), ...e.bytes)
    last = e.tick
  }
  body.push(0, 0xff, 0x2f, 0)
  const len = body.length
  return [0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff, ...body]
}

function meta(type: number, data: number[]): number[] {
  return [0xff, type, ...vlq(data.length), ...data]
}

/** Тривалість долі темпу в чвертях: "4." → 1,5. */
function beatQuarters(beat: string | undefined): number {
  const d = parseDur(beat ?? "4")
  if (!d) return 1
  return (d.base === 0 ? 8 : 4 / d.base) * (2 - 1 / 2 ** d.dots)
}

/**
 * Тік у свінгу: у кожній чверті перша вісімка розтягується до ratio долі, друга стискається (лінійно в обох
 * половинах; долі — від кінця такту, тож і затакт стоїть на сітці). Сильні долі й темп не міняються.
 */
export function swingTick(t: number, spans: { start: number; end: number; ratio: number }[]): number {
  let lo = 0
  let hi = spans.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const sp = spans[mid]
    if (t < sp.start) hi = mid - 1
    else if (t >= sp.end) lo = mid + 1
    else {
      const pos = (((t - sp.end) % PPQ) + PPQ) % PPQ
      const base = t - pos
      const half = PPQ / 2
      const at = sp.ratio * PPQ
      return Math.round(base + (pos <= half ? (pos / half) * at : at + ((pos - half) / half) * (PPQ - at)))
    }
  }
  return t
}

function tempoQpm(t: Tempo | undefined): number | null {
  if (!t) return null
  // Лише слово («Andante», «Умеренно») — темп за словом (lib/nota/directions.ts); раніше 96.
  if (!t.bpm) return wordTempo(t.text)
  return t.bpm * beatQuarters(t.beat)
}

/** Слово темпу в першому такті, записане вказівкою над нотою, а не темпом («Moderate», «Напевно»). */
function firstWordTempo(doc: NotaDoc): number | null {
  const first = doc.measures[0]
  if (!first) return null
  for (const sm of first.s) {
    for (const v of sm.v) {
      for (const e of v) {
        const txt = "tup" in e ? undefined : e.txt
        const q = wordTempo(txt)
        if (q) return q
      }
    }
  }
  return null
}

/** Невеликий детермінований «шум» для гучності. */
function jitter(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453
  return (x - Math.floor(x)) * 2 - 1
}

/**
 * Смичкові, духові й голоси на довгій ноті не стоять рівно, як електроорган: звук трохи
 * розквітає й під кінець сходить. Тут — легка «дуга» гучності (CC11) на нотах від чверті:
 * початок трохи тихіше, найгучніше на третині, під кінець знову тихіше. Клавішні, орган,
 * арфа й ударні звучать як є; акордеон, баян і губна гармоніка — дихають (міх, подих).
 */
export function breathes(program: number): boolean {
  program = baseProgram(program)
  // 21–23 — акордеон, губна гармоніка, баян: міх і подих ведуть фразу так само, як смичок (04.10).
  return (program >= 21 && program <= 23) || (program >= 40 && program <= 44) || (program >= 48 && program <= 54) || (program >= 56 && program <= 79) || program === 85
}

/**
 * Джазові прийоми (п. 67, етап 3) — вигином висоти каналу (pitch bend, типово ±2 півтони):
 * scoop — під'їзд знизу (з −1 півтону за 120 мс), plop — падіння згори (з +1 за 100 мс), doit —
 * злет наприкінці (до +2 за 150 мс), falloff — спад наприкінці (до −2 за 200 мс). Після ноти — назад.
 */
function bends(played: Played[], ch: number, tempos: { tick: number; qpm: number }[]): MidiEv[] {
  const out: MidiEv[] = []
  const pb = (tick: number, cents: number) => {
    const v = Math.max(0, Math.min(16383, 8192 + Math.round((cents / 200) * 8192)))
    out.push({ tick: Math.max(0, Math.round(tick)), order: 8, bytes: [0xe0 | ch, v & 0x7f, (v >> 7) & 0x7f] })
  }
  const tempo = tempoReader(tempos)
  const ms = (tick: number, m: number) => (m / 60000) * tempo(tick) * PPQ
  for (const p of played) {
    // Підтяжка й вібрато (гітарні знаки на будь-якому інструменті): у межах ±2 півтонів каналу.
    if (p.gbend || p.vib) {
      for (const pt of bendShape(p, ms)) pb(pt.tick, Math.max(-200, Math.min(200, pt.semis * 100)))
      pb(p.end + 1, 0)
      continue
    }
    if (!p.bend) continue
    const steps = 6
    if (p.bend === "scoop" || p.bend === "plop") {
      const from = p.bend === "scoop" ? -100 : 100
      const span = ms(p.start, p.bend === "scoop" ? 120 : 100)
      for (let k = 0; k <= steps; k++) pb(p.start + (span * k) / steps - (k === 0 ? 1 : 0), from * (1 - k / steps))
    } else {
      const to = p.bend === "doit" ? 200 : -200
      const span = Math.min(ms(p.end, p.bend === "doit" ? 150 : 200), (p.end - p.start) / 2)
      for (let k = 0; k <= steps; k++) pb(p.end - span + (span * k) / steps, (to * k) / steps)
    }
    pb(p.end + 1, 0)
  }
  return out
}

/**
 * Підтяжка струни й вібрато ноти (п. 70) — точки вигину висоти в півтонах від записаної ноти.
 * Підтяжка: після удару (≈40 мс) за третину ноти (60–250 мс) звук піднімається на bend; з поверненням —
 * в останній третині опускається назад; pre-bend — підтягнуто ще до удару (перша точка — на самому
 * ударі, раніше за ноту). Вібрато: після п'ятої частини ноти — ±¼ тону, 5,5 разу на секунду.
 */
function bendShape(n: Played, ms: (tick: number, m: number) => number): { tick: number; semis: number }[] {
  const len = Math.max(1, n.end - n.start)
  const g = n.gbend
  const amount = g ? g.amount : 0
  const up0 = n.start + Math.min(ms(n.start, 40), len * 0.1)
  const upSpan = Math.max(1, Math.min(ms(n.start, 250), Math.max(ms(n.start, 60), len * 0.3)))
  const relFrom = n.start + len * 0.6
  const relSpan = Math.max(1, len * 0.3)
  const off = (t: number): number => {
    if (!g) return 0
    const released = (v: number) => (!g.rel || t < relFrom ? v : t < relFrom + relSpan ? v * (1 - (t - relFrom) / relSpan) : 0)
    if (g.pre) return released(amount)
    return released(t < up0 ? 0 : t < up0 + upSpan ? amount * ((t - up0) / upSpan) : amount)
  }
  // Слайд на струні без сусідньої ноти (у табулатурі — риска до ноти чи від неї; у нотах — scoop / plop / doit /
  // falloff): в'їзд — із двох ладів нижче чи вище за 110 мс, з'їзд — наприкінці ноти на два лади вгору чи три вниз.
  const inSpan = Math.max(1, Math.min(ms(n.start, 110), len * 0.5))
  const outSpan = Math.max(1, Math.min(ms(n.end, 160), len * 0.4))
  const slide = (t: number): number => {
    if (n.bend === "scoop" || n.bend === "plop") return t < n.start + inSpan ? (n.bend === "scoop" ? -2 : 2) * (1 - (t - n.start) / inSpan) : 0
    if (n.bend === "doit" || n.bend === "falloff") return t > n.end - outSpan ? (n.bend === "doit" ? 2 : -3) * ((t - (n.end - outSpan)) / outSpan) : 0
    return 0
  }
  const vibFrom = n.start + Math.max(ms(n.start, 80), len * 0.2)
  const period = Math.max(2, ms(n.start, 1000 / 5.5))
  const step = Math.max(1, Math.round(ms(n.start, 20)))
  const out: { tick: number; semis: number }[] = [{ tick: n.start, semis: off(n.start) + slide(n.start) }]
  for (let t = n.start + step; t < n.end; t += step) out.push({ tick: Math.round(t), semis: off(t) + slide(t) + (n.vib && t >= vibFrom ? 0.25 * Math.sin((2 * Math.PI * (t - vibFrom)) / period) : 0) })
  return out
}

/**
 * Метрична вага ноти, дБ (до сили удару): pos — місце в повному такті (тіки; затакт — його останні долі), len — довжина.
 * Перша доля +1,5; середина такту на чотири (шість, вісім) долі +0,6; решта долей — 0; між долями −1 (половина долі,
 * у складних розмірах — третина) чи −1,5 (дрібніше); синкопа — нота з-поміж доль, що тягнеться через наступну долю, —
 * +0,8, з натиском. Складені розміри (6/8, 9/8, 12/8) — доля з трьох восьмих. Так грають живі: без цього кожна нота
 * однакова, і такту не чути.
 */
function metricDb(pos: number, len: number, time: { beats: number; unit: number }, full: number): number {
  const compound = time.unit >= 8 && time.beats % 3 === 0 && time.beats > 3
  const beat = Math.round(((compound ? 3 : 1) * WHOLE) / time.unit)
  if (beat <= 0 || full <= 0) return 0
  const eps = Math.max(1, Math.round(beat / 48))
  const near = (x: number, grid: number) => Math.abs(x - Math.round(x / grid) * grid) <= eps
  if (pos <= eps) return 1.5
  if (near(pos, beat)) {
    const beats = Math.round(full / beat)
    return beats >= 4 && beats % 2 === 0 && Math.abs(pos - full / 2) <= eps ? 0.6 : 0
  }
  if (pos + len > Math.ceil(pos / beat) * beat + eps) return 0.8
  return near(pos, beat / (compound ? 3 : 2)) ? -1 : -1.5
}

/** Експортовано для перевірки інструментів за еталоном (tools/sound/audit/play-notes.ts). */
export function swells(played: Played[], ch: number, phrases = false): MidiEv[] {
  const out: MidiEv[] = []
  const cc = (tick: number, value: number) => out.push({ tick: Math.round(tick), order: 6, bytes: [0xb0 | ch, 11, value] })
  // Акорд у голосі — одна дуга на найдовшу ноту з тих, що починаються разом.
  const byStart = new Map<number, Played>()
  for (const p of played) {
    const cur = byStart.get(p.start)
    if (!cur || p.end > cur.end) byStart.set(p.start, p)
  }
  const starts = [...byStart.keys()].sort((a, b) => a - b)
  if (phrases) {
    // Зв'язна фраза — ноти, що доходять одна до одної (щілина менша за 1/16 чверті): одна дуга на
    // всю фразу — 100 → 122 (на двох п'ятих) → 104 (було 104 → 120 → 108: 2,5 дБ угору, фраза ледь «дихала»).
    // Окрема нота — своєю дугою, як раніше.
    const groups: number[][] = []
    for (const start of starts) {
      const g = groups[groups.length - 1]
      const prev = g ? byStart.get(g[g.length - 1])! : null
      const cur = byStart.get(start)!
      // Нота з м'яким акцентом чи з вилкою над нею самою — окремо: у неї своя дуга всередині. Щілина язика духових
      // (TONGUE_GAP_MS) фразу не рве: нота за нотами доходить до наступної, дуга — одна на фразу.
      const reach = prev && prev.tongue ? Math.max(prev.end, prev.due) : prev?.end ?? 0
      if (g && prev && !prev.soft && !prev.fade && !cur.soft && !cur.fade && reach >= start - PPQ / 16) g.push(start)
      else groups.push([start])
    }
    const single: number[] = []
    for (const g of groups) {
      if (g.length === 1) {
        single.push(g[0])
        continue
      }
      const from = g[0]
      const to = byStart.get(g[g.length - 1])!.end
      const span = to - from
      const steps = Math.min(96, Math.max(6, Math.round(span / (PPQ / 4))))
      for (let k = 0; k <= steps; k++) {
        const t = k / steps
        const v = t < 0.4 ? 100 + (22 * t) / 0.4 : 122 - (18 * (t - 0.4)) / 0.6
        cc(from + t * span * 0.98, Math.round(v))
      }
    }
    starts.splice(0, starts.length, ...single)
  }
  starts.forEach((start, i) => {
    const p = byStart.get(start)!
    const end = Math.min(p.end, starts[i + 1] ?? p.end)
    const len = end - start
    if (len < PPQ && !p.soft) return void cc(start, 112)
    const steps = Math.min(p.fade ? 24 : 12, Math.max(4, Math.round(len / (PPQ / 4))))
    // Швидко вгору до третини, повільно вниз: 96 → 122 → 100 (було 100 → 120 → 102). М'який акцент <> — 92 → 124 → 92
    // посередині.
    // Вилка над самою нотою: затихання — 114 і рівно вниз до 56; наростання — 84 → 124.
    const arc = (t: number): number => {
      if (p.fade === ">") return t < 0.12 ? 114 : 114 - (58 * (t - 0.12)) / 0.88
      if (p.fade === "<") return 84 + 40 * t
      if (p.soft) return t < 0.5 ? 92 + (32 * t) / 0.5 : 124 - (32 * (t - 0.5)) / 0.5
      return t < 0.33 ? 96 + (26 * t) / 0.33 : 122 - (22 * (t - 0.33)) / 0.67
    }
    for (let k = 0; k <= steps; k++) {
      const t = k / steps
      cc(start + t * len * 0.98, Math.round(arc(t)))
    }
  })
  return out
}

/**
 * Вібрато духових (docs/nota/ИНСТРУМЕНТЫ.md, 30.09). Записи VSCO гобоя, фагота й кларнета —
 * рівним звуком: вібрато помітне (від ±8 центів) у 0–22 % нот. Живі музиканти в церквах і на
 * концертах ведуть витримані ноти з вібрато: гобой — у 30–68 % нот (±8…±10 ц), фагот — у 76–100 %
 * (±12…±16 ц), кларнет — у 17–81 % (±4…±14 ц), 4–6 Гц. Тут — колесо модуляції (CC 1, до 50 центів
 * на 127) на кожну витриману ноту: початок рівний, за 0,1–0,4 с вібрато розгортається до своєї
 * глибини (довша нота — глибше), наступна нота — знову з рівного. Частота — з банку.
 */
/**
 * Глибина (центи на піку) і найкоротша нота з вібрато (с). Замір згладжує пік (~0,8).
 *
 * 26.12 — власник: «используй высококачественные семплы настоящих инструментов и они должны играть, никаких
 * искусственных синтезирований» (і раніше, про генератор тремтіння: «нужны не генераторы а живые звуки»). Вібрато
 * колесом модуляції — це генератор синтезатора, що хитає запис, а не гра музиканта, тож зі звичайних звуків його
 * знято: гобой (тепер — живі ноти з їхнім власним вібрато), блокфлейта й саксофони (записи рівним звуком — так вони
 * й звучать; тенор із записаним вібрато — варіант 2066). Було: гобой ±14 ц від 0,3 с, блокфлейта ±10 ц від 0,6 с,
 * саксофони ±6 ц від 0,6 с (баритон — 0,65 с). Лишилось тільки в попередніх варіантах гобоя й кларнета (5068, 5071):
 * вони в переліку для того, щоб звучати, як звучали.
 */
export const VIBRATO: Record<number, { cents: number; min: number }> = {
  5068: { cents: 14, min: 0.3 },
  5071: { cents: 11, min: 0.4 },
}

export function vibratos(played: Played[], ch: number, program: number, tempos: { tick: number; qpm: number }[], toSec: (tick: number) => number): MidiEv[] {
  const v = VIBRATO[program] ?? (bankOfProgram(program) === 0 ? VIBRATO[baseProgram(program)] : undefined)
  if (!v) return []
  const tempo = tempoReader(tempos)
  const out: MidiEv[] = []
  const cc = (tick: number, value: number) => out.push({ tick: Math.round(tick), order: 6, bytes: [0xb0 | ch, 1, value] })
  const byStart = new Map<number, Played>()
  for (const p of played) {
    const cur = byStart.get(p.start)
    if (!cur || p.end > cur.end) byStart.set(p.start, p)
  }
  const starts = [...byStart.keys()].sort((a, b) => a - b)
  let on = false
  starts.forEach((start, i) => {
    const p = byStart.get(start)!
    const end = Math.min(p.end, starts[i + 1] ?? p.end)
    const sec = toSec(end) - toSec(start)
    if (sec < v.min || p.novib) {
      if (on) cc(start, 0)
      on = false
      return
    }
    const perSec = (tempo(start) / 60) * PPQ
    const depth = v.cents * Math.min(1, 0.85 + (0.15 * (sec - v.min)) / 0.6) * (1 + 0.15 * jitter(start * 0.37 + p.pitch))
    const target = Math.max(1, Math.min(127, Math.round((depth / 50) * 127)))
    const delay = Math.min(0.12, sec * 0.15) * perSec
    const ramp = Math.min(0.25, sec * 0.3) * perSec
    cc(start, 0)
    for (let k = 1; k <= 4; k++) cc(start + delay + (ramp * k) / 4, Math.round((target * k) / 4))
    on = true
  })
  return out
}

/** Сусідня нота за ладом (з ключовими знаками): вгору (+1) чи вниз (−1) на ступінь. */
function neighbor(p: Pitch, dir: 1 | -1, key: number): Pitch {
  let step = p.step + dir
  let octave = p.octave
  if (step > 6) {
    step = 0
    octave++
  } else if (step < 0) {
    step = 6
    octave--
  }
  return { step, alter: keyAlter(key, step), octave }
}

/**
 * Прикраси (lib/nota/types.ts, Articulation) — як їх грає музикант: відрізки звучання однієї
 * ноти. offset і length — у тіках від початку ноти; seg — скільки коротеньких нот (piece).
 * - трель: нота й верхня сусідня по черзі тридцять другими (не швидше за 60 мс), закінчується нотою;
 * - мордент: нота — нижня — нота; пральтриллер: нота — верхня — нота (перші дві — по 65 мс);
 * - групето: верхня — нота — нижня — нота; обернене — навпаки (перші три — до 90 мс).
 */
function ornament(kind: string, p: Pitch, key: number, len: number, msTicks: (ms: number) => number, trillAlter?: number): { offset: number; length: number; pitch: Pitch }[] | null {
  if (len < 4) return null
  const up0 = neighbor(p, 1, key)
  // Знак над треллю — допоміжна нота з ним (♯, ♭, ♮), а не за тональністю.
  const up = trillAlter !== undefined && (kind === "trill" || kind === "shake") ? { ...up0, alter: trillAlter } : up0
  const down = neighbor(p, -1, key)
  if (kind === "trill" || kind === "shake") {
    // Шейк — удвічі швидша трель.
    const step = kind === "shake" ? Math.max(WHOLE / 64, msTicks(35)) : Math.max(WHOLE / 32, msTicks(60))
    const count = Math.max(3, Math.floor(len / step) | 1)
    const each = len / count
    return Array.from({ length: count }, (_, i) => ({ offset: Math.round(i * each), length: Math.round(each), pitch: i % 2 ? up : p }))
  }
  if (kind === "mordent" || kind === "prall") {
    const q = Math.min(len / 4, msTicks(65))
    const other = kind === "mordent" ? down : up
    return [
      { offset: 0, length: Math.round(q), pitch: p },
      { offset: Math.round(q), length: Math.round(q), pitch: other },
      { offset: Math.round(2 * q), length: Math.round(len - 2 * q), pitch: p },
    ]
  }
  if (kind === "prallprall" || kind === "mordentLong") {
    // Два обертання: нота — сусідня — нота — сусідня — нота.
    const q = Math.min(len / 6, msTicks(60))
    const other = kind === "mordentLong" ? down : up
    return [0, 1, 2, 3].map((i) => ({ offset: Math.round(i * q), length: Math.round(q), pitch: i % 2 ? other : p })).concat([{ offset: Math.round(4 * q), length: Math.round(len - 4 * q), pitch: p }])
  }
  if (kind === "schleifer") {
    // Дві ноти знизу (на терцію й на секунду нижче) на долю, потім основна.
    const q = Math.min(len / 4, msTicks(70))
    const low = neighbor(down, -1, key)
    return [
      { offset: 0, length: Math.round(q), pitch: low },
      { offset: Math.round(q), length: Math.round(q), pitch: down },
      { offset: Math.round(2 * q), length: Math.round(len - 2 * q), pitch: p },
    ]
  }
  if (kind === "delayedTurn") {
    // Нота звучить, а в останній чверті — групето: верхня, нота, нижня, нота.
    const q = Math.min(len / 8, msTicks(80))
    const from = Math.round(len - 4 * q)
    return [
      { offset: 0, length: from, pitch: p },
      { offset: from, length: Math.round(q), pitch: up },
      { offset: Math.round(from + q), length: Math.round(q), pitch: p },
      { offset: Math.round(from + 2 * q), length: Math.round(q), pitch: down },
      { offset: Math.round(from + 3 * q), length: Math.round(len - from - 3 * q), pitch: p },
    ]
  }
  if (kind === "turn" || kind === "iturn") {
    const q = Math.min(len / 6, msTicks(90))
    const [a, b] = kind === "turn" ? [up, down] : [down, up]
    return [
      { offset: 0, length: Math.round(q), pitch: a },
      { offset: Math.round(q), length: Math.round(q), pitch: p },
      { offset: Math.round(2 * q), length: Math.round(q), pitch: b },
      { offset: Math.round(3 * q), length: Math.round(len - 3 * q), pitch: p },
    ]
  }
  return null
}

type Played = {
  line: SoundLine
  pitch: number
  start: number
  end: number
  /** Кінець за нотами (без «повітря» й артикуляції) — для меж фраз (lib/nota/perform.ts). */
  due: number
  velocity: number
  id: string
  measure: number
  /** Прохід (куплет), з 0. */
  pass: number
  /** Склад куплету, що звучить у цьому проході. */
  syl?: string
  /** Під фразувальною лігою. */
  legato?: boolean
  /** Звичайна нота співу чи смичка: тягнеться до наступної (п. 66). */
  connect?: boolean
  /** Звичайна нота духових: язик укоротив її на щілину (TONGUE_GAP_MS) — для «дихання» фрази вона доходить до наступної. */
  tongue?: boolean
  /** Після ноти — навмисна перерва (цезура, знак вдиху): педаль фортепіано знімається разом із нотою. */
  stop?: boolean
  /** М'який акцент <>: своя дуга гучності всередині ноти. */
  soft?: boolean
  /** Вилка над одним цим звуком: гучність іде вгору чи вниз усередині ноти (дуга CC 11), а не від ноти до ноти. */
  fade?: "<" | ">"
  /** Джаз: під'їзд/падіння на початку, злет/спад у кінці — вигином висоти (pitch bend). */
  bend?: "scoop" | "plop" | "doit" | "falloff"
  lyric?: string
  /** Гітара по струнах (п. 70): струна з табулатури (1 — найтонша); немає — вибере guitarTracks. */
  string?: number
  /** Бій: «down» — від баса до тонких (⊓), «up» — навпаки (V). */
  strum?: "down" | "up"
  /** Приглушення долонею (P.M.). */
  muted?: boolean
  /** Флажолет (art «harmonic» чи ромбоподібна голівка): у банку з флажолетами по струнах — їхнім пресетом. */
  harm?: boolean
  /** «Мертва» нота гітари (голівка-хрестик): на каналі приглушених, коротко. */
  dead?: boolean
  /** Прийом гри, що має свій запис у цього інструмента: нота звучить його пресетом на каналі прийому. */
  tech?: Technique
  /** Проміжна нота пробіжки глісандо — у гітари по струнах замість неї слайд (вигин висоти). */
  glissRun?: boolean
  /** Нота, до якої з'їхали слайдом з попередньої (гітара по струнах): без нового щипка. */
  slideFrom?: Played
  /** Фразувальна ліга (не «legato» словом): «start» — перша нота ліги, «in» — наступні під нею. */
  slur?: "start" | "in"
  /** Нота, з якої сюди прийшли легато лівою рукою (hammer-on / pull-off): без нового щипка. */
  hopoFrom?: Played
  /** Лад (з табулатури): 0 — відкрита струна (дзвенить, поки її не зачеплять знову). */
  fret?: number
  /** Нота на сітці бою (strumGrid: вісімки — сітка чвертей, шістнадцяті — восьмих) — бій униз; між ними — угору. */
  onGrid?: boolean
  /** Коротко (стакато, приглушено) — струна глушиться одразу, не дзвенить далі. */
  damped?: boolean
  /** Після ноти в голосі — пауза (тиша в нотах): струну глушать на ній. */
  restAt?: number
  /**
   * Інструмент без демпферів (арфа, дзвіночки, ксилофон… — RING_SECONDS): на стільки тіків звук триває після кінця
   * ноти — до паузи в голосі чи нового удару тієї самої клавіші. Лише у звуці (pushNotes); підсвічування — за нотами.
   */
  ring?: number
  /** Расгеадо: акорд — дріб'ю ударів пальцями (гра по струнах, guitarTracks). */
  rasg?: boolean
  /** Бій у іспанській манері (на нотоносці є расгеадо): повторені короткі акорди — суцільною дріб'ю. */
  rasgCtx?: boolean
  /** Підтяжка струни (NoteEvent.bend): на скільки півтонів, з поверненням, заздалегідь. */
  gbend?: { amount: number; rel?: boolean; pre?: boolean }
  /** Вібрато: висота дрібно коливається (після початку ноти). */
  vib?: boolean
  /** «senza vibrato»: рівний звук — без колеса модуляції й без записаного вібрато витриманих нот. */
  novib?: boolean
  /** Новий рух смичка (⊓ чи V над нотою): попередня нота не заходить на цю, і ця вступає з атакою (lib/nota/perform.ts). */
  bow?: boolean
}

/**
 * Як тягнуть ноту без знаків (п. 66, «перетікання з ноти в ноту, як у живій грі й хорі»): голос і
 * смичок — зв'язно, до наступної ноти (вдихи, паузи, повторена нота — окремо, lib/nota/perform.ts);
 * духові — язиком: щілина, як у живих (TONGUE_GAP_MS); фортепіано й інші клавішні з демпферами — легато пальцями (до
 * наступної ноти з малим перекриттям); решта (щипкові, ударні — звук і так згасає) — як раніше.
 */
// Власник 30.09 на демо: «стало трохи краще» (А), потім «звук став кращим», «варіант В теж дуже непогано звучить».
export const CONNECTED_PLAY = true

/**
 * Щілина язика духових перед вступом наступної ноти, мс (нота без знаків, не під лігою). Власник 15.12 про гру Nota:
 * «ужасная интерпретация … ужасный искусственный звук». Як грають живі: на стику двох нот гобоїста, кларнетиста,
 * флейтиста, фаготиста (PHENICX, TRIOS — ноти за партитурою) гучність провалюється на ~8 дБ на 50–60 мс
 * (tools/sound/ear/templates.py), бо язик зупиняє тростину чи губи. Досі — 30 мс до долі (не більше 10 % ноти), а нота
 * ще й вступає раніше на розгін запису (onset-lead): з відзвуком (0,25 с) ноти зливались, і «вухо» (класифікатор живе /
 * Nota, tools/sound/ear) чуло їх як синтезатор. З 70 мс до вступу наступної ноти (на коротких — не більше 40 % ноти) ті
 * самі ноти, із залом програми, ближче до живих (шкала «живе»): кларнет 0,26 → 0,54 (живі — 0,83), труба 0,44 → 0,60
 * (0,69) — у 7 записах із 7; флейта 0,20 → 0,28, гобой 0,04 → 0,15 — у 4 із 4; фагот 0,21 → 0,26, саксофон. 120 мс —
 * не краще за 70.
 */
export const TONGUE_GAP_MS = 70
/**
 * Валторна — як було: до 30 мс до долі наступної ноти, не більше 10 % ноти. Живі валторністи (PHENICX, TRIOS — Брамс)
 * ведуть ноти м'якше, і з 70 мс «вухо» чує її далі від живої (із залом програми 0,63 → 0,60, ближче лише в 1 записі
 * з 8; живі — 0,77).
 */
const softTongue = (program?: number) => program !== undefined && baseProgram(program) === 60
/** Наскільки язик укорочує ноту тривалістю lenMs (мс): TONGUE_GAP_MS, але не більше 40 % ноти (валторна — softTongue). */
export function tongueGapMs(lenMs: number, program?: number): number {
  if (softTongue(program)) return Math.min(30, lenMs * 0.1)
  return Math.min(TONGUE_GAP_MS, lenMs * 0.4)
}

export function articulationOf(program: number): "connect" | "tongue" | "keys" | "pluck" | "ring" | "plain" {
  const p = baseProgram(program)
  if ((p >= 52 && p <= 54) || p === 85) return "connect"
  if ((p >= 40 && p <= 44) || (p >= 48 && p <= 51)) return "connect"
  if (p >= 56 && p <= 79) return "tongue"
  // Фортепіано, електропіано, клавесин, челеста (GM 0–8), вібрафон (демпфер і педаль): пальці грають зв'язно — клавіша
  // відпускається, коли наступну вже натиснуто (власник 12.12: «при швидкій грі попередня не повинна одразу згасати — на
  // живому інструменті так не буває»). Досі — 8 % тиші перед кожною нотою: non legato, демпфер падав раніше наступної.
  if (p <= 8 || p === 11) return "keys"
  // Без демпферів (власник 12.12: «нюанс перебору клавіш стосується й гітари та інших інструментів зі схожою фізикою»):
  // струна арфи, пластина дзвіночків, ксилофона, маримби, дзвони, цимбали, калімба, литаври звучать, доки згаснуть самі
  // (RING_SECONDS).
  if (RING_SECONDS[p] !== undefined) return "ring"
  // Щипкові, де струну глушить рука гравця (гітара не по струнах, бас-гітара, контрабас і струнні щипком, банджо,
  // мандоліна / домра, ситар, сямісен): за живою грою — GuitarSet (PLUCK_OVERLAP).
  if ((p >= 24 && p <= 39) || p === 45 || (p >= 104 && p <= 107)) return "pluck"
  return "plain"
}

/**
 * Скільки ще звучить нота інструмента без демпферів після свого записаного кінця (с) — доки сама не згасне; глушить її
 * лише пауза в голосі (як у гітари по струнах) чи новий удар тієї самої клавіші. Арфу звірено з живим записом
 * (freesound 831519, парагвайська арфа, арпеджіо): попередня нота в мить наступної −0,7 дБ, через 0,25 с −9, через 0,5 с
 * −10, через 1 с −28 дБ. У нас було −15 / −43 / −65 / −85 (8 % тиші й затухання банку 0,8 с — обривалась одразу), з 1,2 с
 * дзвону — близько до живої (tools/nota-live/ring.py, notes-render.mjs; docs/nota/ЗАУВАЖЕННЯ.md, 12.12).
 */
export const RING_SECONDS: Record<number, number> = {
  // Живі ноти Iowa MIS (по ноті, що дзвенить сама; від удару до −40 дБ): маримба 1,0–1,65 с, ксилофон 0,43 с,
  // дзвіночки 5–8 с, угорі 1,5–2,5 с. Наші банки, нота без відпускання: маримба 1,38 с, ксилофон 0,28 с, дзвіночки v2 —
  // самі ті записи, дзвони v2 5–15 с, арфа 3,0 с, калімба 1,0 с — дзвін має дати їм дозвучати (далі звук обмежує сам
  // запис банку). До 27.12 дзвіночки й дзвони були обрізані (2,3 і 5,4 с), тож і дзвін їхній тут був 3 і 4 с.
  9: 6, // дзвіночки (глокеншпіль)
  10: 2, // музична скринька
  12: 1.2, // маримба
  13: 0.5, // ксилофон
  14: 8, // дзвони
  15: 2, // цимбали
  46: 1.2, // арфа
  47: 1, // литаври
  108: 1.2, // калімба
  112: 1.5, // дзвоник
  114: 1, // стил-драм
}

/**
 * Щипкові, яких глушить рука (GuitarSet: 360 записів живої гри на акустичній гітарі, по струнах — 62 тис. нот): нота на
 * ІНШІЙ струні після швидкої (до 0,15 с) звучить ще 47 мс (соло) — 106 мс (акомпанемент, медіани) після удару наступної;
 * між 0,15 і 0,3 с — кінчається разом з ударом наступної (−7…+10 мс); повільні гравець глушить сам раніше за наступну
 * (−42…−313 мс) — як і досі (8 % тиші). Повертає, скільки тіків додати до записаної довжини (null — лишити як було).
 */
function pluckLength(len: number, ms: (x: number) => number): number | null {
  if (len < ms(150)) return len + Math.round(ms(75))
  if (len < ms(300)) return len
  return null
}

export function toMidi(input: NotaDoc, opts: MidiOptions = {}): {
  bytes: Uint8Array
  timeline: Timeline
  /** Клавіші, що звучать у кожному рядку (timeline.lines[i]), по порядку нот: для проби інструмента. */
  sounding: number[][]
  /** Рядки, які грає рушій живих нот (opts.live): їхніх звичайних нот у bytes немає. */
  live: LiveLine[]
} {
  // Повтор такту (%) звучить нотами тактів, які він повторює.
  const doc = resolveMeasureRepeats(input)
  const ctx = measureContexts(doc)
  const mix = opts.mix === false ? null : ensembleMix(doc, 0)
  const lines = soundLines(doc, opts.programs, opts.guitarStrings, opts.techniques ?? true)
  /** Рядок буквених акордів (якщо в нотах є букви) і самі букви в порядку звучання — граються після тактів. */
  const chordLine = lines.find((l) => l.chords)
  const chordMarks: ChordMark[] = []
  const chordStops: number[] = []
  const one = playOrder(doc, opts.repeats !== false)
  const plan = versePlan(doc, opts.repeats !== false)
  const passes = Math.max(1, Math.min(8, opts.passes ?? (opts.verses === false ? 1 : plan.passes)))
  // Кожен такт звучання: прохід (куплет) і котрий раз за прохід звучить цей такт.
  const order = soundingOrder(one, plan, passes)

  // Темп: початковий і зміни (за тіками).
  // Складні розміри (6/8, 12/8): слово темпу — про долю з крапкою, тож чверть трохи швидша.
  const compound = !!ctx[0] && ctx[0].time.unit >= 8 && ctx[0].time.beats % 3 === 0 && ctx[0].time.beats > 3
  const firstTempo = tempoQpm(doc.measures[0]?.tempo) ?? firstWordTempo(doc)
  let qpm = firstTempo ? (doc.measures[0]?.tempo?.bpm || !compound ? firstTempo : firstTempo * 1.15) : defaultQpm(ctx[0])
  /** Темп твору на початку — для «Tempo I», «темп 1». */
  const primoQpm = qpm
  /** Поступові зміни темпу словами (rit., accel.): звідки, до якої частки й у котрому проході. */
  const ramps: { from: number; to: number; pass: number }[] = []
  /** Де вказівки міняють темп (a tempo, meno mosso…) — там закінчується попереднє rit./accel. */
  const tempoMarks: number[] = []
  /** Темпові ремарки, що вже подіяли («тік:вид»): та сама на іншому нотоносці вдруге не діє. */
  const tempoSaid = new Set<string>()
  /**
   * Позначення темпу над тактом чи нотою. Число — новий темп. Лише слово: на початку твору — темп за словом; далі
   * відносна вказівка («Più mosso», «Meno mosso», «Animato», «a tempo», «Tempo I») діє щодо записаного темпу — так
   * само, як ремарка над нотою. Раніше слово завжди давало темп «за словом»: «mosso» — 108 чвертей і для «più»,
   * і для «meno mosso» (той самий темп, хоч одне — швидше, друге — повільніше), а «a tempo» не діяло зовсім.
   */
  const sayTempo = (t: Tempo | undefined, at: number, opening: boolean): void => {
    if (!t) return
    // «♩ = ♩.» при зміні розміру: попередня частка дорівнює новій — чверті стають у factor разів швидші, і це
    // новий темп твору (далі «più mosso» рахується вже від нього). Без знака сайт тримає швидкість вісімок, і
    // приспів у 12/8 після куплета в 4/4 звучав би в півтора раза повільніше, ніж надруковано.
    const eq = !t.bpm ? directionsOf(t.text).find((d) => d.kind === "tempo-eq") : undefined
    if (eq?.kind === "tempo-eq") {
      qpm = qpm * eq.factor
      tempos.push({ tick: at, qpm })
      tempoMarks.push(at)
    }
    const rel = !t.bpm && !opening ? directionsOf(t.text).find((d) => d.kind === "tempo-mod" || d.kind === "a-tempo") : undefined
    if (rel?.kind === "tempo-mod") {
      tempos.push({ tick: at, qpm: qpm * rel.factor })
      tempoMarks.push(at)
      return
    }
    if (rel?.kind === "a-tempo") {
      if (rel.primo) qpm = primoQpm
      tempos.push({ tick: at, qpm })
      tempoMarks.push(at)
      return
    }
    if (eq) return
    const q = tempoQpm(t)
    if (!q) return
    qpm = q
    tempos.push({ tick: at, qpm })
    tempoMarks.push(at)
  }
  /** Характер гри нотоносця за словом (legato, staccato, dolce, pesante…) — до наступної вказівки. */
  const character = new Map<number, "legato" | "detached" | "light" | "normal" | "dolce" | "heavy" | "nonlegato">()
  /** Нотоносці, де сказано «senza vibrato» (до «vibrato», «ord.»): рівний звук, без колеса модуляції й записаного вібрато. */
  const noVib = new Set<number>()
  /** Тембр смичком словом (sul tasto, sul pont.) — свій у кожного нотоносця; зміни — подіями яскравості (CC 74). */
  const timbre = new Map<number, "tasto" | "pont" | "ord">()
  const brightness: { tick: number; staff: number; value: number }[] = []
  const setTimbre = (s: number, mode: "tasto" | "pont" | "ord", at: number) => {
    const was = timbre.get(s) ?? "ord"
    timbre.set(s, mode)
    // Над грифом — темніший звук (зріз верхів фільтром синтезатора); біля підставки й звичайно — як записано.
    const value = mode === "tasto" ? 40 : 64
    if ((was === "tasto") !== (mode === "tasto")) brightness.push({ tick: at, staff: s, value })
  }
  /**
   * Темпові слова — один на всіх: та сама вказівка в ту саму мить (над кількома нотоносцями, над тактом і над нотою)
   * діє раз. rit./accel. — поступово (ramps), решта — новий темп з цієї миті.
   */
  const sayWords = (d: Direction, at: number) => {
    if (d.kind !== "rit" && d.kind !== "accel" && d.kind !== "tempo-mod" && d.kind !== "a-tempo" && d.kind !== "tempo-eq") return
    const told = `${at}:${d.kind}`
    if (tempoSaid.has(told)) return
    tempoSaid.add(told)
    if (d.kind === "rit" || d.kind === "accel") ramps.push({ from: at, to: d.to, pass: passNow })
    else if (d.kind === "tempo-mod") {
      tempos.push({ tick: at, qpm: qpm * d.factor })
      tempoMarks.push(at)
    } else if (d.kind === "tempo-eq") {
      qpm = qpm * d.factor
      tempos.push({ tick: at, qpm })
      tempoMarks.push(at)
    } else if (d.kind === "a-tempo") {
      if (d.primo) qpm = primoQpm
      tempos.push({ tick: at, qpm })
      tempoMarks.push(at)
    }
  }
  /** Прохід (куплет), що звучить зараз, — для rit. (сповільнення діє до кінця свого куплету). */
  let passNow = 0
  // Прийом словом до наступної вказівки, у кожного нотоносця свій: «pizz.» … «arco», «con sord.» … «senza sord.».
  const techState = new Map<number, { pizz?: boolean; mute?: boolean }>()
  // Інструмент словом («Piccolo» … «Flute»), у кожного нотоносця свій: true — грає рядок double (soundLines).
  const doubled = new Map<number, boolean>()
  const useTech = opts.techniques ?? true
  // Приглушення долонею словом («P.M.» над нотою): до кінця такту, на своєму нотоносці (гітара по струнах).
  const palmMute = new Set<number>()
  /** Вилки, початі словом (cresc., dim.): закінчуються на наступній динаміці. */
  /** Форшлаги голосу, що чекають на свою ноту: висоти й ідентифікатор події. */
  const pendingGrace = new Map<string, { n: string[]; dk?: (number | null)[]; id: string; long: boolean; hopo?: boolean }[]>()
  /** Глісандо, що чекає на наступну ноту голосу: звідки й хто грає. */
  const pendingGliss = new Map<string, { from: number; played: Played[]; at: number }>()
  /** Легато лівою рукою (hopo), що чекає на наступну ноту голосу: остання нота кожного, хто грає. */
  const pendingHopo = new Map<string, Map<SoundLine, Played>>()
  /** Де на грифі кожна нота (гітара по струнах, lib/nota/guitar.ts) — та сама розкладка, що в табулатурі. */
  const tabPos = new Map<number, Map<string, TabPos>>()
  const posOf = (s: number, id: string, k: number): TabPos | undefined => {
    let map = tabPos.get(s)
    if (!map) {
      map = tabPositions(doc, s)
      tabPos.set(s, map)
    }
    return map.get(tabKey(id, k))
  }
  /** Рядок, який живі ноти грають по струнах (гітара): ноти складаються цілими ударами (lib/nota/live/pluck.ts). */
  const strung = (l: SoundLine): boolean =>
    !!opts.live && (opts.live === true || opts.live.includes(l.program)) && !l.kit && !l.notes && !!livePack(l.program)?.strings
  /** Гітара по струнах — каналами синтезатора чи живими нотами. */
  const byString = (l: SoundLine): boolean => !!l.stringChannels || strung(l)
  /** Останні ноти кожного голосу гітари по струнах — щоб пауза після них заглушила струни. */
  const lastInVoice = new Map<string, Played[]>()
  /**
   * Нотоносці гітари в іспанській манері бою: є короткий акорд (від 4 звуків, до восьмої) з хвилястою
   * лінією — расгеадо. Там повторені короткі акорди грають суцільною дріб'ю (як у «Ночі в Гранаді» в
   * Теслова), а звичайний бій (без расгеадо в нотах) лишається окремими ударами.
   */
  const rasgStaves = new Set<number>()
  doc.measures.forEach((m, mi) =>
    m.s.forEach((sm, s) =>
      sm?.v.forEach((v) => {
        for (const f of flattenVoice(v, ctx[mi].length, { m: mi, s, v: 0 }))
          if ("n" in f.ev && f.ev.n.length >= 4 && f.ev.art?.includes("arpeggio") && toNum(f.dur) <= 1 / 8 + 1e-9) rasgStaves.add(s)
      }),
    ),
  )
  /** Педаль фортепіано: де, що зробити й чия партія. */
  const pedals: { tick: number; kind: "d" | "u" | "c"; part: number }[] = []
  /** Середня (sostenuto, CC 66) і ліва (una corda, CC 67) педалі. */
  const pedals2: { tick: number; cc: 66 | 67; down: boolean; part: number }[] = []
  // Гра за правилами інструментів (п. 60) — лише з «виконавцем».
  const rules = (opts.instrumentRules ?? true) && (opts.perform ?? opts.humanize !== false)
  const tempos: { tick: number; qpm: number }[] = []
  const notes: Played[] = []
  const measureTicks: { index: number; start: number; end: number; pass: number }[] = []
  const countInTicks = opts.countIn && ctx[0] ? Math.round(toNum(measureLength(ctx[0].time)) * WHOLE) : 0
  let tick = countInTicks
  tempos.push({ tick: 0, qpm })

  // Динаміка — своя в кожної партії, тягнеться через такти. Партія на одному нотоносці (голос хору) — свій рівень
  // у нотоносця; партія на кількох (рояль, орган) — спільний: «mp» між станами рояля — обом рукам. Раніше рівень
  // був суто нотоносця, і рука, біля якої динаміку не записано, грала на звичайній гучності.
  const level = new Map<number, number>()
  // Рівень окремого голосу нотоносця («нотоносець:голос»): коли двом голосам в одну мить надруковано РІЗНУ динаміку
  // (тенорові «p» над станом, басові «mp» під ним — бас веде мелодію), кожен тримає свою до наступної динаміки.
  const voiceLevel = new Map<string, number>()
  // Обсяг динаміки й вилок нотоносця — його партія: перший нотоносець партії.
  const scopeOfStaff: number[] = []
  for (const part of doc.parts) {
    const first = scopeOfStaff.length
    for (let k = 0; k < part.staves.length; k++) scopeOfStaff.push(first)
  }
  const scopeOf = (s: number): number => scopeOfStaff[s] ?? s
  const stavesOf = (scope: number): number[] => {
    const out = [scope]
    for (let s = scope + 1; s < scopeOfStaff.length && scopeOfStaff[s] === scope; s++) out.push(s)
    return out
  }
  // Вилки. Позначки нотоносця (початок, кінець, динаміка, cresc./dim. словом) і його ноти збираємо під час гри,
  // а гучність розводимо потім, за часом (applyHairpins): початок вилки буває в одному голосі, кінець — в іншому,
  // а голоси такту йдуть тут один за одним. Раніше вилка «бачила» лише ноти, зіграні між її позначками в порядку
  // голосів: кінець у першому голосі, початок у другому — і вона тяглася до наступної вилки через кілька тактів.
  const hairpinMarks = new Map<number, HairpinMark[]>()
  const hairpinNotes = new Map<number, Played[]>()
  const markHairpin = (s: number, m: HairpinMark) => {
    const list = hairpinMarks.get(s)
    if (list) list.push(m)
    else hairpinMarks.set(s, [m])
  }
  // Ліги між нотами: по голосах — висоти, що тягнуться.
  const tieOpen = new Map<string, Map<number, Played[]>>()
  // Які з цих ліг — пунктирні (tieDash: «лише для частини куплетів»), по голосах.
  const dashOpen = new Map<string, Set<number>>()
  const slurDepth = new Map<string, number>()
  const fermatas: { tick: number; len: number; factor?: number }[] = []
  /** Фермати з усіх нотоносців і голосів: після розгортання зводяться в спільні зупинки (fermatas). */
  const fermataMarks: { tick: number; len: number; factor?: number }[] = []
  // Провідний голос такту — перший згори нотоносець і голос, де в цьому такті є ноти: його паузи — межі фраз для
  // «виконавця». Раніше це завжди був перший голос першого нотоносця: коли той мовчить цілими тактами (стан соліста
  // над хором, голос над вступом фортепіано), «фраза» кінчалась у кожному такті — темп і гучність гойдались потактно.
  const sounds = (list: NotaEvent[]): boolean => list.some((e) => ("tup" in e ? sounds(e.e) : "n" in e && !e.cue && !e.grace))
  const leadOf = doc.measures.map((m) => {
    for (let s = 0; s < m.s.length; s++) for (let v = 0; v < (m.s[s]?.v.length ?? 0); v++) if (sounds(m.s[s].v[v])) return { s, v }
    return { s: 0, v: 0 }
  })
  // Паузи провідного голосу (перший нотоносець, перший голос) — межі фраз для «виконавця».
  const rests: { tick: number; len: number }[] = []
  // Голоси без своїх слів на нотоносцях, що співають (другий голос під спільним рядком тексту; тенори з басами,
  // коли текст надруковано лише між станами): лігу «для частини куплетів» вони рвуть разом із голосом тексту —
  // там, де той у цьому куплеті бере СВОЮ заліговану ноту заново. У друці така ліга — пунктирна, над і під кожною
  // парою нот; раніше в куплеті зі складом ноту заново брав лише голос, у якого записано слова, решта тягнула.
  // Лігу, якої в голосі тексту немає, голос без слів тримає в усіх куплетах: витримана нота під рухомим голосом
  // (сопрано тягне, альт співає слова) — не «ліга для куплету». textStaff: за яким нотоносцем іде голос без слів
  // (свій; коли слів на ньому немає — найближчий вище зі словами, далі нижче).
  const wordless = new Set<string>()
  const textStaff = new Map<number, number>()
  {
    const worded = new Set<string>()
    const hasWords = (list: NotaEvent[]): boolean => list.some((e) => ("tup" in e ? hasWords(e.e) : "n" in e && !!e.l?.some((x) => sung(x))))
    doc.measures.forEach((m) => m.s.forEach((sm, s) => sm?.v.forEach((v, vi) => {
      if (hasWords(v)) worded.add(`${s}:${vi}`)
    })))
    const withWords = new Set([...worded].map((k) => Number(k.split(":")[0])))
    const sings = (s: number) => withWords.has(s) || lines.some((l) => l.staff === s && !l.kit && [52, 53, 54].includes(l.program % 1000))
    const count = Math.max(0, ...doc.measures.map((m) => m.s.length))
    for (let s = 0; s < count; s++) {
      if (!sings(s)) continue
      let src = withWords.has(s) ? s : -1
      for (let k = s - 1; src < 0 && k >= 0; k--) if (withWords.has(k)) src = k
      for (let k = s + 1; src < 0 && k < count; k++) if (withWords.has(k)) src = k
      if (src >= 0) textStaff.set(s, src)
    }
    doc.measures.forEach((m) => m.s.forEach((sm, s) => sm?.v.forEach((_, vi) => {
      if (!worded.has(`${s}:${vi}`) && textStaff.has(s)) wordless.add(`${s}:${vi}`)
    })))
  }

  // Свінг (swingOf): слово над тактом — у позначенні темпу чи ремарці над нотою; діє до слова «рівно».
  const swingWord = doc.measures.map((m) => {
    let said = swingOf(m.tempo?.text)
    const look = (list: NotaEvent[]) => {
      for (const e of list) {
        if (said !== undefined) return
        if ("tup" in e) look(e.e)
        else said = swingOf(e.tempo?.text) ?? swingOf(e.txt)
      }
    }
    for (const sm of m.s) for (const v of sm?.v ?? []) if (said === undefined) look(v)
    return said
  })
  let swing = 0
  const swingSpans: { start: number; end: number; ratio: number }[] = []
  // Диско (discoOf): лише позначення темпу (над тактом чи при ноті), не будь-яка ремарка.
  const discoWord = doc.measures.map((m) => {
    let said = discoOf(m.tempo?.text)
    const look = (list: NotaEvent[]) => {
      for (const e of list) {
        if (said !== undefined) return
        if ("tup" in e) look(e.e)
        else said = discoOf(e.tempo?.text)
      }
    }
    for (const sm of m.s) for (const v of sm?.v ?? []) if (said === undefined) look(v)
    return said
  })
  let disco = false
  for (const { mi, pass, occ, cut, mute } of order) {
    const measure = doc.measures[mi]
    const mc = ctx[mi]
    const mStart = tick
    passNow = pass
    palmMute.clear()
    // Кінець на Fine посеред такту (VersePlan.tailCut) чи перед затактом окремого куплету (lateLead): такт
    // звучить лише до нього. muteLen — те саме, але такт лишається повним: ноти від цього місця мовчать.
    const cutLen = cut === undefined ? undefined : Math.round(cut * WHOLE)
    const muteLen = mute === undefined ? undefined : Math.round(mute * WHOLE)
    const mLen = cutLen ?? Math.round(toNum(mc.length) * WHOLE)
    if (swingWord[mi] !== undefined) swing = swingWord[mi]!
    if (discoWord[mi] !== undefined) disco = discoWord[mi]!
    // У складних розмірах (6/8, 12/8) вісімки й так потрійні — свінгу там немає.
    if (swing && !(mc.time.unit >= 8 && mc.time.beats % 3 === 0)) swingSpans.push({ start: mStart, end: mStart + mLen, ratio: swing })
    // Ноти такту від цього місця мовчать (окремий затакт куплету) — і акорди теж.
    if (muteLen !== undefined && chordLine) chordStops.push(mStart + muteLen)
    sayTempo(measure.tempo, mStart, mi === 0)
    // Динаміка належить партії й діє з миті, де стоїть, — у якому б голосі (і на якому зі станів рояля) її не
    // записано. Голоси такту обходяться по черзі, тож рівень, виставлений просто «на ходу», діяв не за часом: «f»
    // у другого голосу з першої долі перший голос чув лише з наступного такту, а «f» першого голосу з третьої
    // долі другий голос грав уже з першої. Тому позначки динаміки всіх голосів партії в такті збираємо наперед
    // і шукаємо за часом.
    const flatsOf = measure.s.map((sm, s) => (sm?.v ?? []).map((voice, vi) => flattenVoice(voice, mc.length, { m: mi, s, v: vi })))
    const dynOf = new Map<number, { at: number; s: number; vi: number; value: number; steps?: number }[]>()
    const pushDyn = (s: number, vi: number, at: number, value: number, steps?: number) => {
      const list = dynOf.get(scopeOf(s))
      const mark = { at, s, vi, value, ...(steps ? { steps } : {}) }
      if (list) list.push(mark)
      else dynOf.set(scopeOf(s), [mark])
    }
    // Напис над тактом (measure.text) — для всієї системи: «rit.», «cresc.», «p subito», «dolce» над тактом діють,
    // як ремарка над нотою, на всіх нотоносцях (досі він міг бути лише переходом: «D.C.», «Fine», «Кода»).
    const mWords = directionsOf(measure.text)
    const mWordsAt = mStart + (measure.textAt && mc ? Math.round(((measure.textAt - 1) * WHOLE) / mc.time.unit) : 0)
    {
      const d = mWords.find((x) => x.kind === "dynamic" || x.kind === "dyn-step")
      if (d) for (const scope of new Set(measure.s.map((_, s) => scopeOf(s)))) pushDyn(scope, 0, mWordsAt, d.kind === "dynamic" ? (DYN_VELOCITY[d.value] ?? NaN) : NaN, d.kind === "dyn-step" ? d.steps : undefined)
    }
    flatsOf.forEach((flats, s) =>
      flats.forEach((flat, vi) => {
        for (const f of flat) {
          // Динаміка під нотою, а без неї — словами в ремарці над нею («p subito», «sotto voce», «più f»).
          const word = f.ev.dyn ? undefined : directionsOf(f.ev.txt).find((x) => x.kind === "dynamic" || x.kind === "dyn-step")
          const value = f.ev.dyn ? DYN_VELOCITY[f.ev.dyn] : word?.kind === "dynamic" ? DYN_VELOCITY[word.value] : undefined
          const steps = word?.kind === "dyn-step" ? word.steps : undefined
          if (value === undefined && !steps) continue
          const at = mStart + Math.round(toNum(f.onset) * WHOLE)
          if ((cutLen !== undefined && at >= mStart + cutLen) || (muteLen !== undefined && at >= mStart + muteLen)) continue
          pushDyn(s, vi, at, value ?? NaN, steps)
        }
      }),
    )
    for (const list of dynOf.values()) {
      list.sort((a, b) => a.at - b.at || a.s - b.s || a.vi - b.vi)
      // «più f», «meno p» — на ступінь (14) від рівня, що діяв перед ними.
      let prev = level.get(list[0]?.s ?? 0) ?? DEFAULT_VELOCITY
      for (const m of list) {
        if (m.steps) m.value = Math.max(20, Math.min(118, prev + 14 * m.steps))
        if (!Number.isFinite(m.value)) m.value = prev
        prev = m.value
      }
    }
    /** Рівень, заданий у цю мить голосу (знаком чи словом) — для вилок (markHairpin «dyn»). */
    const dynHere = (s: number, vi: number, at: number): number | undefined => dynOf.get(scopeOf(s))?.find((m) => m.at === at && m.s === s && m.vi === vi)?.value
    // Напис над тактом: темп (один раз), характер, тембр, вібрато — усім нотоносцям; cresc./dim. — кожній партії.
    for (const d of mWords) {
      if (d.kind === "character") for (let k = 0; k < measure.s.length; k++) character.set(k, d.mode)
      else if (d.kind === "vibrato") for (let k = 0; k < measure.s.length; k++) noVib[d.on ? "delete" : "add"](k)
      else if (d.kind === "timbre") for (let k = 0; k < measure.s.length; k++) setTimbre(k, d.mode, mWordsAt)
      else if (d.kind === "hairpin") for (const scope of new Set(measure.s.map((_, k) => scopeOf(k)))) markHairpin(scope, { tick: mWordsAt, kind: "word", form: d.form, from: level.get(scope) ?? DEFAULT_VELOCITY })
      else if (d.kind === "technique")
        for (let k = 0; k < measure.s.length; k++) {
          const st = techState.get(k) ?? techState.set(k, {}).get(k)!
          if (d.mode === "pizz" || d.mode === "arco") st.pizz = d.mode === "pizz"
          else st.mute = d.mode === "mute"
        }
      else if (d.kind === "una-corda") for (const part of new Set(measure.s.map((_, k) => staffOwner(doc, k).part))) pedals2.push({ tick: mWordsAt, cc: 67, down: d.down, part })
      else sayWords(d, mWordsAt)
    }
    for (const scope of new Set(measure.s.map((_, k) => scopeOf(k)))) {
      const v = dynOf.get(scope)?.find((m) => m.at === mWordsAt && m.vi === 0 && m.s === scope)
      if (v && mWords.some((x) => x.kind === "dynamic" || x.kind === "dyn-step")) markHairpin(scope, { tick: mWordsAt, kind: "dyn", value: v.value })
    }
    // Рівень голосу в цю мить: остання динаміка партії не пізніше за неї; коли їх тоді кілька й різні — своя
    // (свого голосу, далі — свого нотоносця: правій руці «mf», лівій «p»).
    const levelAt = (s: number, vi: number, at: number): number => {
      const marks = dynOf.get(scopeOf(s)) ?? []
      let last = -1
      for (let k = 0; k < marks.length && marks[k].at <= at; k++) last = k
      if (last < 0) return voiceLevel.get(`${s}:${vi}`) ?? level.get(s) ?? DEFAULT_VELOCITY
      const group = marks.filter((m) => m.at === marks[last].at)
      return (group.find((m) => m.s === s && m.vi === vi) ?? group.find((m) => m.s === s) ?? group[0]).value
    }
    // Миті, де голос зі словами в цьому проході бере заліговану ноту заново (на ній — склад куплету), — за нотоносцями.
    const brokeAt = new Map<number, Set<number>>()
    // Миті, де голос зі словами в цьому проході починає склад (на будь-якій ноті): там голос без слів бере заново
    // ноту, що прийшла ПУНКТИРНОЮ лігою, — і тоді, коли в голосу тексту в цю мить інша нота («дар_ни_ми» двома
    // нотами, а в третьому куплеті розспів: тенори з басами в ньому тягнуть, у перших двох — беруть заново).
    const sylAt = new Map<number, Set<number>>()
    if (wordless.size)
      flatsOf.forEach((flats, s) =>
        flats.forEach((flat, vi) => {
          if (wordless.has(`${s}:${vi}`)) return
          let open = new Set<number>((tieOpen.get(`${s}:${vi}`) ?? new Map<number, Played[]>()).keys())
          for (const f of flat) {
            if (!("n" in f.ev)) {
              open = new Set()
              continue
            }
            const ps = f.ev.n.map((t) => parsePitch(t)).filter((p): p is NonNullable<typeof p> => !!p)
            const verse = plan.lineFor(f.ev, mi, pass, occ, passes)
            if (verse !== null && sung(f.ev.l?.[verse])) {
              const here = mStart + Math.round(toNum(f.onset) * WHOLE)
              ;(sylAt.get(s) ?? sylAt.set(s, new Set()).get(s)!).add(here)
              if (ps.some((p) => open.has(midiOf(p)))) (brokeAt.get(s) ?? brokeAt.set(s, new Set()).get(s)!).add(here)
            }
            open = new Set(ps.filter((p) => p.tie).map((p) => midiOf(p)))
          }
        }),
      )
    measure.s.forEach((sm, s) => {
      const voices = sm?.v ?? []
      const staffLines = lines.filter((l) => l.staff === s && l.double === undefined)
      // Зміна інструмента словом над нотами (будь-якого голосу цього такту): від тієї миті ноти нотоносця грає рядок
      // doubleLine («Piccolo») чи знову основний («Flute»); далі — з такту в такт, доки не скажуть іншого.
      const doubleLine = lines.find((l) => l.staff === s && l.double !== undefined)
      const switches: { at: number; on: boolean }[] = []
      if (doubleLine) {
        const own = baseProgram(doc.parts[doubleLine.part]?.program ?? 0)
        for (const flat of flatsOf[s] ?? [])
          for (const f of flat) {
            const w = f.ev.txt ? instrumentChange(f.ev.txt) : undefined
            const on = w === undefined ? undefined : w === doubleLine.double ? true : w === own ? false : undefined
            if (on !== undefined) switches.push({ at: mStart + Math.round(toNum(f.onset) * WHOLE), on })
          }
        switches.sort((a, b) => a.at - b.at)
      }
      const doubledBefore = doubled.get(s) ?? false
      if (switches.length) doubled.set(s, switches[switches.length - 1].on)
      /** Ноти цієї миті грає рядок doubleLine. */
      const doubledAt = (at: number): boolean => {
        let on = doubledBefore
        for (const w of switches) if (w.at <= at) on = w.on
        return !!doubleLine && on
      }
      const scope = scopeOf(s)
      voices.forEach((voice, vi) => {
        const flat = flatsOf[s][vi]
        const vkey = `${s}:${vi}`
        /**
         * Сітка бою гітари (власник 26.11: знаки й ритм — як грав би живий гітарист): удар на ній — униз, між ними —
         * угору. Гітарист рахує за найдрібнішою тривалістю акордів у такті: вісімки — униз на долю, угору на «і»
         * (сітка — чверть); шістнадцяті — униз на вісімки (сітка — восьма); чверті — усі вниз. Досі сітка була завжди
         * восьма, і бій вісімками звучав увесь униз (угору — лише кнопкою «удар угору»). Складені розміри (6/8, 12/8) —
         * як раніше: сітка — восьма.
         */
        const strumGrid = (() => {
          const time = mc.time
          if (time.unit >= 8 && time.beats % 3 === 0 && time.beats > 3) return 1 / 8
          let shortest = Infinity
          for (const g of flat) if ("n" in g.ev && g.ev.n.length >= 3 && !g.ev.grace) shortest = Math.min(shortest, toNum(g.dur))
          return Number.isFinite(shortest) ? Math.min(1 / 4, Math.max(1 / 32, shortest * 2)) : 1 / 8
        })()
        for (const f of flat) {
          const ev = f.ev
          const at = mStart + Math.round(toNum(f.onset) * WHOLE)
          if (cutLen !== undefined && at >= mStart + cutLen) continue
          if (muteLen !== undefined && at >= mStart + muteLen) continue
          const len = cutLen === undefined ? Math.round(toNum(f.dur) * WHOLE) : Math.min(Math.round(toNum(f.dur) * WHOLE), mStart + cutLen - at)
          {
            const dv = dynHere(s, vi, at)
            if (dv !== undefined) markHairpin(scope, { tick: at, kind: "dyn", value: dv })
          }
          sayTempo(ev.tempo, at, false)
          // Буква акорду (над нотою чи паузою) — для рядка «Акорди»: звучить від цієї миті.
          if (chordLine && ev.h?.trim()) chordMarks.push({ tick: at, len, text: ev.h, scope, id: eventId(f.path), measure: mi, pass })
          // Словесні вказівки над нотою (lib/nota/directions.ts). Темп — один на всіх, тож
          // з першого нотоносця й першого голосу; характер і вилки — свої в кожного нотоносця.
          const said = "txt" in ev ? directionsOf(ev.txt) : []
          if ("txt" in ev && ev.txt && /^\s*p\.?\s?m\.?(\s|$|-)/i.test(ev.txt)) palmMute.add(s)
          for (const d of said) {
            if (d.kind === "character") character.set(s, d.mode)
            if (d.kind === "technique") {
              const st = techState.get(s) ?? techState.set(s, {}).get(s)!
              if (d.mode === "pizz" || d.mode === "arco") st.pizz = d.mode === "pizz"
              else st.mute = d.mode === "mute"
            }
            if (d.kind === "vibrato") noVib[d.on ? "delete" : "add"](s)
            if (d.kind === "timbre") setTimbre(s, d.mode, at)
            if (d.kind === "una-corda") pedals2.push({ tick: at, cc: 67, down: d.down, part: staffOwner(doc, s).part })
            // Темп — один на всіх: ремарка діє, на якому б нотоносці й у якому голосі вона не стояла. У хоровій
            // партитурі «rit.» часто надруковано над нижнім станом чи над другим голосом — раніше бралися лише
            // перший нотоносець і перший голос, і така ремарка не звучала зовсім. Та сама ремарка в ту саму мить
            // на кількох нотоносцях — один раз.
            sayWords(d, at)
          }
          // «lunga» над ферматою — дуже довга зупинка (як фермата «дуже довга»).
          if (ev.art?.includes("fermata")) fermataMarks.push({ tick: at, len, factor: FERMATA_FACTOR[said.some((d) => d.kind === "lunga") ? "vlong" : (ev.fermataKind ?? "normal")] })
          // Цезура: звук обривається, і перед наступною нотою — перерва (як коротка фермата в кінці ноти).
          if (ev.art?.includes("caesura") && vi === 0 && s === 0) fermatas.push({ tick: at + Math.round(len * 0.7), len: Math.round(len * 0.3) })
          if ("r" in ev && vi === leadOf[mi].v && s === leadOf[mi].s) rests.push({ tick: at, len })
          if (ev.ped) pedals.push({ tick: at, kind: ev.ped, part: staffOwner(doc, s).part })
          if (ev.sost) pedals2.push({ tick: at, cc: 66, down: ev.sost === "d", part: staffOwner(doc, s).part })
          if (ev.uc) pedals2.push({ tick: at, cc: 67, down: ev.uc === "d", part: staffOwner(doc, s).part })
          if ("n" in ev && ev.grace) {
            // Форшлаг грається разом зі своєю нотою (на її долю, коротко) — див. нижче.
            const list = pendingGrace.get(vkey) ?? []
            list.push({ n: ev.n, dk: ev.dk, id: eventId(f.path), long: ev.grace === "long", hopo: ev.hopo })
            pendingGrace.set(vkey, list)
            continue
          }
          // Ноти-підказки й ритмічні риски (голівка «slash») лише малюються — звучать, як пауза.
          if (!("n" in ev) || ev.cue || (ev.head === "slash" && !staffLines[0]?.kit)) {
            // Вилка над однією нотою кінчається на паузі за нею: без цього вона тяглася б на всі дальші ноти.
            if (ev.hp === "!") markHairpin(scope, { tick: at, kind: "end" })
            tieOpen.set(vkey, new Map())
            dashOpen.delete(vkey)
            pendingGrace.delete(vkey)
            pendingGliss.delete(vkey)
            pendingHopo.delete(vkey)
            // Пауза в голосі гітари (і арфи, дзвіночків — інструментів без демпферів) — тиша: струни попередніх нот
            // глушать тут (не дзвенять далі).
            if ("r" in ev && !ev.hide) for (const q of lastInVoice.get(vkey) ?? []) q.restAt ??= at
            lastInVoice.delete(vkey)
            continue
          }
          const note = ev as NoteEvent
          let velocity = levelAt(s, vi, at)
          const dynWord = ev.dyn ?? said.find((d): d is Extract<Direction, { kind: "dynamic" }> => d.kind === "dynamic")?.value
          // Акценти — у децибелах, однаково на будь-якому рівні: акцент +5 дБ, маркато +7 (було +14 і +20 сили удару —
          // на f це 2,3 і 3,4 дБ, акцентів у «Dancing Queen» майже не було чути).
          if (dynWord && DYN_ACCENT[dynWord])
            velocity = STRIKE_THEN_SOFT.has(dynWord) ? louder(DYN_VELOCITY.f, DYN_ACCENT[dynWord] - 3) : louder(velocity, DYN_ACCENT[dynWord])
          if (note.art?.includes("accent")) velocity = louder(velocity, 5)
          if (note.art?.includes("marcato")) velocity = louder(velocity, 7, 126)
          if (note.art?.includes("stress")) velocity = louder(velocity, 2.5)
          if (note.art?.includes("unstress")) velocity = louder(velocity, -2.5)
          if (note.art?.includes("spiccato")) velocity = Math.max(1, velocity - 4)
          if (note.art?.includes("softAccent")) velocity = louder(velocity, 1)
          // Прийоми (етап 4): флажолет — тихіше; піцикато Бартока — різко; мідь закрито (+) — приглушено.
          if (note.art?.includes("harmonic")) velocity = Math.max(1, velocity - 10)
          if (note.art?.includes("snapPizz")) velocity = Math.min(124, velocity + 12)
          if (note.art?.includes("stopped")) velocity = Math.max(1, velocity - 8)
          // Смичок (⊓ — униз від колодки, V — угору від кінчика): нота — новим рухом смичка, униз удар вагоміший,
          // угору легший (досі лише малювалися). У гітари це напрям удару (бій, guitarTracks) — сила там та сама.
          const bowVel = note.art?.includes("downBow") ? 5 : note.art?.includes("upBow") ? -3 : 0
          // Голівка: хрестик — приглушено, ромб (флажолет) і в дужках — тихіше (ударних не стосується).
          const shaped = staffLines[0]?.kit ? undefined : note.head
          if (shaped) velocity = Math.max(1, velocity - headSoft(shaped))
          // Ударні: хрестик і кружечок — це сам ударний, а дужки — «примарна» нота (ghost): ледь чутний удар.
          if (staffLines[0]?.kit && note.head === "paren") velocity = Math.max(1, velocity - 30)
          // Метрика (власник 15.12 про «Dancing Queen»: «не слышно использование правил игры нот, слышу только перебор
          // по нотам»): кожна нота була однаково сильною, хоч на першій долі, хоч між долями. Живий музикант тримає такт —
          // metricDb. Ударна установка — своїм грувом (відкритий хет диско — якраз між долями).
          if (opts.humanize !== false && !staffLines[0]?.kit) {
            const full = Math.round(toNum(measureLength(mc.time)) * WHOLE)
            const shift = measure.pickup ? Math.max(0, full - Math.round(toNum(mc.length) * WHOLE)) : 0
            velocity = louder(velocity, metricDb(at - mStart + shift, len, mc.time, full))
          }
          if (opts.humanize !== false) velocity = Math.round(velocity + jitter(at + s * 7 + vi) * 3)

          // Довжина звучання: лига — зв'язно, стакато — коротко, решта — з маленьким повітрям.
          const depth = slurDepth.get(vkey) ?? 0
          if (note.sl === "(" || note.sl === ")(") slurDepth.set(vkey, depth + (note.sl === "(" ? 1 : 0))
          if (note.sl === ")") slurDepth.set(vkey, Math.max(0, depth - 1))
          const legato = depth > 0 || note.sl === "("
          // Орган (за правилами інструментів) — легато: органіст з'єднує ноти; повторена нота все одно
          // відділена (lib/nota/perform.ts, 35 мс).
          const organLegato = rules && !staffLines[0]?.kit && staffLines.length > 0 && staffLines.every((l) => organInstrument(l.program))
          let factor = legato || organLegato ? 1 : 0.92
          if (note.art?.includes("staccato")) factor = 0.5
          if (note.art?.includes("staccatissimo")) factor = 0.3
          if (note.art?.includes("spiccato")) factor = 0.45
          if (note.art?.includes("snapPizz")) factor = Math.min(factor, 0.3)
          if (note.art?.includes("tenuto")) factor = 1
          if (note.art?.includes("breath")) factor = Math.min(factor, 0.8)
          if (note.art?.includes("portato")) factor = Math.min(factor, 0.75)
          if (note.art?.includes("caesura")) factor = Math.min(factor, 0.7)
          // Подвійне й потрійне стакато язиком: кожна нота береться язиком окремо (досі лише малювалися).
          if (note.art?.some((a) => a === "doubleTongue" || a === "tripleTongue")) factor = Math.min(factor, 0.82)
          if (shaped === "x") factor = Math.min(factor, 0.6)
          // Характер словом (cantabile, staccato, leggiero…) — для нот без власних знаків.
          const mood = character.get(s)
          const marked = note.art?.some((a) => a === "staccato" || a === "staccatissimo" || a === "spiccato" || a === "tenuto") || note.sl
          if (mood && !marked) {
            if (mood === "legato") factor = 1
            else if (mood === "dolce") {
              // Ніжно: зв'язно й м'якше.
              factor = 1
              velocity = Math.max(1, velocity - 4)
            } else if (mood === "detached") {
              factor = Math.min(factor, 0.6)
              velocity = Math.min(124, velocity + 6)
            } else if (mood === "light") {
              factor = Math.min(factor, 0.7)
              velocity = Math.max(1, velocity - 6)
            } else if (mood === "heavy") {
              // Pesante: кожна нота вагома й трохи окремо.
              factor = Math.min(factor, 0.88)
              velocity = Math.min(124, velocity + 6)
            } else if (mood === "nonlegato") factor = Math.min(factor, 0.82)
          }
          // «ten.» словом — як знак тенуто: нота повністю й трохи вагоміша.
          if (said.some((d) => d.kind === "tenuto") && !note.art?.some((a) => a === "staccato" || a === "staccatissimo" || a === "spiccato")) {
            factor = 1
            velocity = Math.min(124, velocity + 4)
          }
          // Тембр смичком: над грифом — тихіше (і темніше — brightness), біля підставки — трохи тихіше.
          const tone = timbre.get(s)
          if (tone === "tasto") velocity = Math.max(1, velocity - 6)
          else if (tone === "pont") velocity = Math.max(1, velocity - 4)
          const soundLen = Math.max(10, Math.round(len * factor))
          // Нота без знаків (не стакато, не ліга, не «характер» словом) — тягнеться, як у свого
          // інструмента (п. 66); з правилами інструментів.
          const plainNote = rules && factor === 0.92 && (opts.connected ?? CONNECTED_PLAY)

          /** Скільки звучить нота в рядку: за артикуляцією інструмента, якщо в нотах нічого не сказано. */
          const lengthFor = (line: SoundLine): number => {
            // l.v. — звук не глушиться до кінця такту.
            if (note.lv) return Math.max(len, mStart + mLen - at)
            if (!plainNote || line.kit) return soundLen
            const kind = articulationOf(line.program)
            if (kind === "connect") return len
            // Клавішні — як грають живі піаністи (MAESTRO v3: 1276 виступів на Yamaha Disklavier, датчики клавіш; сусідні
            // ноти гами без педалі, 68 тис. пар — tools/nota-live/kot.py): у швидких ходах (до 0,3 с) клавішу
            // відпускають разом з ударом наступної (медіана −13…−17 мс, звук іще дотихає під демпфером — банки v2), у
            // повільніших тримають на 7 % ноти довше (медіана +23 мс при 0,3–0,6 с, +56 мс при 0,6–1,2 с). Повторена
            // клавіша все одно відпускається перед новим ударом (lib/nota/perform.ts, pushNotes).
            if (kind === "keys") return len < msTicks(300) ? len : len + Math.min(msTicks(120), Math.round(len * 0.07))
            // Гітара по струнах дзвенить своїм правилом (guitarTracks); решта щипкових — за живою грою (pluckLength).
            if (kind === "pluck" && !byString(line)) return pluckLength(len, msTicks) ?? soundLen
            // Язик: щілина як у живих духовиків (TONGUE_GAP_MS; на коротких нотах — не більше 40 % ноти).
            if (kind === "tongue") return Math.max(10, len - Math.round(msTicks(tongueGapMs(len / msTicks(1), line.program))))
            return soundLen
          }
          // Хто співає ноти: у хорі — верхня нота акорду першому голосу, нижні — другому.
          // Склад куплету, що звучить у цьому проході (для вдиху на розділових знаках і слів у MIDI).
          const verse = plan.lineFor(note, mi, pass, occ, passes)
          const sungNow = verse === null ? null : (note.l?.[verse] ?? null)
          const pitches = note.n.map((t) => parsePitch(t)).filter((p): p is NonNullable<typeof p> => !!p)
          const targets = assign(pitches.length, vi, voices.length, staffLines)
          const prevTies = tieOpen.get(vkey) ?? new Map<number, Played[]>()
          const nextTies = new Map<number, Played[]>()
          const added: Played[] = []
          const kit = !!staffLines[0]?.kit
          /** Мілісекунди → тіки за поточного темпу. */
          const msTicks = (ms: number) => (ms / 1000) * (qpm / 60) * PPQ
          // Октавна лінія (8va, 8vb, 15ma): звучить на стільки октав вище записаного.
          const ottava = (note.ott ?? 0) * 12
          // Форшлаги: на долю ноти, по 70 мс (не довше чверті ноти кожен); нота — після них. Довгий
          // (аподжатура, одиночний) — половина основної ноти, у крапкової — дві третини; він трохи
          // вагоміший, а основна (розв'язання) — м'якша.
          const graces = pendingGrace.get(vkey) ?? []
          pendingGrace.delete(vkey)
          let lead = 0
          const appoggiatura = graces.length === 1 && graces[0].long
          if (graces.length && !prevTies.size) {
            const dotted = (parseDur(note.d)?.dots ?? 0) > 0
            const g = appoggiatura ? Math.round(len * (dotted ? 2 / 3 : 1 / 2)) : Math.min(msTicks(70), len / (4 * graces.length))
            graces.forEach((gr, gi) => {
              const mine = new Map<SoundLine, Played>()
              gr.n.forEach((t, gk) => {
                const gp = parsePitch(t)
                if (!gp) return
                const gm = kit ? kitKey(drumKey(t, gr.dk?.[gk]), staffLines[0]?.program ?? 0) : midiOf(gp) + ottava
                const graceDoubled = doubledAt(at)
                for (const line of graceDoubled ? [doubleLine!] : staffLines.slice(0, Math.max(1, staffLines.length))) {
                  if (!graceDoubled && targets.flat().length && !targets.flat().includes(line)) continue
                  const sounding = line.kit ? gm : Math.max(0, Math.min(127, gm + (line.sounds ?? 0) * 12 + (line.transpose ?? 0)))
                  const start = at + Math.round(gi * g)
                  const gv = appoggiatura ? Math.min(124, velocity + 4) : Math.max(1, velocity - 10)
                  const q: Played = { line, pitch: sounding, start, end: start + Math.round(g * 1.05), due: start + Math.round(g), velocity: gv, id: gr.id, measure: mi, pass }
                  if (byString(line)) {
                    const gp = posOf(s, gr.id, gk)
                    q.string = gp?.string
                    q.fret = gp?.fret
                    // Форшлаг — легато лівою рукою з попереднього (hopo): без щипка.
                    const from = pendingHopo.get(vkey)?.get(line)
                    if (from && gk === 0) q.hopoFrom = from
                  }
                  notes.push(q)
                  if (gk === 0) mine.set(line, q)
                }
              })
              if (gr.hopo) pendingHopo.set(vkey, mine)
              else pendingHopo.delete(vkey)
            })
            lead = Math.round(graces.length * g)
            if (appoggiatura) velocity = Math.max(1, velocity - 6)
          }
          // Прикраса (трель, мордент, групето) — кілька коротких відрізків. У акорді вона на верхній ноті: решта звучить, як є
          // (трель над акордом у друці пишеться при верхньому голосі; раніше такий знак мовчав).
          const orn = !kit ? note.art?.find((a) => ORNAMENT_KINDS.has(a)) : undefined
          const ornK = pitches.length === 1 ? 0 : pitches.reduce((best, q, i) => (midiOf(q) > midiOf(pitches[best]) ? i : best), 0)
          const arpeggioDown = pitches.length > 1 && !!note.art?.includes("arpeggioDown")
          const arpeggio = pitches.length > 1 && (note.art?.includes("arpeggio") || arpeggioDown || said.some((d) => d.kind === "arpeggio"))
          // Гітара по струнах: короткий акорд (до восьмої) з хвилястою лінією в бою, чи «rasg.» над ним, — не
          // перебір, а расгеадо: дріб ударів пальцями (у живому записі «Ночі в Гранаді» — 5–6 ударів через
          // 25–35 мс, guitarTracks).
          const rasg =
            pitches.length >= 4 &&
            staffLines.some(byString) &&
            ((arpeggio && !arpeggioDown && len <= WHOLE / 8 + 1) || /(^|\s)rasg/i.test(note.txt ?? ""))
          // Тремоло: нота (акорд) дрібно повторюється — 1 риска восьмими, 2 — шістнадцятими, 3 — тридцять другими.
          const flutter = !note.trem && !!note.art?.includes("flutter")
          const tremStep = note.trem ? WHOLE / 2 ** (Math.min(4, Math.max(1, note.trem)) + 2) : flutter ? Math.max(WHOLE / 64, msTicks(45)) : 0
          // Прийом гри цієї ноти: щипком (словом), тремоло від трьох рисок, коротко (крапка стакато, спікато), із
          // сурдиною (словом). Має інструмент рядка запис прийому й канал — нота звучить ним (pl.tech).
          const said2 = techState.get(s)
          const wanted: Technique | undefined = said2?.pizz
            ? "pizz"
            : (note.trem ?? 0) >= 3
              ? "trem"
              : note.art?.some((a) => a === "staccato" || a === "staccatissimo" || a === "spiccato")
                ? "short"
                : said2?.mute
                  ? "mute"
                  : undefined
          const techFor = (line: SoundLine): Technique | undefined =>
            useTech && wanted && !line.kit && line.techChannels?.[wanted] !== undefined && techniqueProgram(line.program, wanted) !== undefined ? wanted : undefined
          pitches.forEach((p, k) => {
            // Ударні: тремоло від трьох рисок — дріб; у наборі із записаним дробом (оркестрові) звучить ним — одна
            // нота на всю тривалість замість частих повторів удару (lib/nota/drums.ts ROLL_KEYS).
            const kitProgram = staffLines[0]?.program ?? 0
            let struck = kit ? drumKey(note.n[k], note.dk?.[k]) : 0
            // Диско: закритий хет на слабкій вісімці без власної голівки чи ключа — відкритий (discoOf).
            if (disco && struck === 42 && note.dk?.[k] == null && !note.head && !note.heads?.[k] && len <= WHOLE / 8 + 1) {
              const inBeat = (at - mStart) % (WHOLE / 4)
              if (Math.abs(inBeat - WHOLE / 8) < WHOLE / 64) struck = 46
            }
            const roll = kit && useTech && (note.trem ?? 0) >= 3 ? rollKey(struck, kitProgram) : undefined
            const midi = kit ? kitKey(roll ?? struck, kitProgram) : midiOf(p) + ottava
            const receivers = doubledAt(at) ? [doubleLine!] : (targets[k] ?? staffLines.slice(0, 1))
            // Голівка окремої ноти акорду (heads — з Guitar Pro: «примарна» чи мертва лише одна струна) — і сила своя.
            const ownHead = staffLines[0]?.kit ? undefined : (note.heads?.[k] ?? note.head)
            const noteVel = ownHead === shaped ? velocity : Math.max(1, velocity + headSoft(shaped) - headSoft(ownHead))
            // Ліга «лише для частини куплетів»: у куплеті, де на залігованій ноті стоїть свій склад, ноту беруть
            // заново (у друці — пунктирна ліга або склад під другою нотою лише в деяких рядках). Раніше ліга діяла
            // в усіх куплетах, і склад припадав на ноту, що не звучить окремо.
            // Голос без слів: ноту, що прийшла лігою, бере заново разом із голосом тексту (той бере заново СВОЮ
            // заліговану) — а пунктирну лігу рве й там, де голос тексту в цю мить просто починає склад.
            const textFrom = textStaff.get(s) ?? -1
            const again = wordless.has(vkey) && (brokeAt.get(textFrom)?.has(at) || (dashOpen.get(vkey)?.has(midi) && sylAt.get(textFrom)?.has(at)))
            const tied = sung(sungNow) || again ? undefined : prevTies.get(midi)
            if (tied) {
              // продовження ліги — лише подовжуємо вже звучну ноту
              for (const pl of tied) {
                pl.end = at + lengthFor(pl.line)
                pl.due = at + len
              }
              if (p.tie) nextTies.set(midi, tied)
              return
            }
            // Прикраса, арпеджіо, тремоло: кілька відрізків замість однієї ноти (lib/nota/types.ts).
            // Арпеджіо: знизу вгору, «згори вниз» — від верхнього звуку.
            const order = arpeggioDown ? pitches.length - 1 - k : k
            const start0 = at + lead + (arpeggio && !rasg ? Math.round(Math.min(msTicks(40) * order, len / 2)) : 0)
            const body = Math.max(1, (p.tie ? len : soundLen) - lead - (start0 - at - lead))
            const pieces: { offset: number; length: number; key: number; soft: number }[] = []
            const segs = orn && k === ornK && !p.tie ? ornament(orn, p, mc.key, body, msTicks, note.trillAlter) : null
            if (segs) for (const sg of segs) pieces.push({ offset: sg.offset, length: sg.length, key: midiOf(sg.pitch) + ottava, soft: sg.offset ? 6 : 0 })
            else if (tremStep && len - lead >= 2 * tremStep && !p.tie && roll === undefined) {
              // Тремоло заповнює всю тривалість ноти (без «повітря» звичайної ноти).
              for (let o = 0; o + tremStep / 2 <= len - lead; o += tremStep) pieces.push({ offset: Math.round(o), length: Math.round(tremStep * 0.85), key: midi, soft: 0 })
            }
            // Відрізки — від тремоло (не прикраси): інструмент із записаним тремоло грає одну тягнуту ноту ним.
            const tremPieces = !segs && pieces.length > 0
            const played: Played[] = receivers.map((line) => {
              // Партія може звучати нижче, ніж записана (контрабас, туба, бас-гітара).
              const shift = line.kit ? 0 : (line.sounds ?? 0) * 12 + (line.transpose ?? 0)
              const sounding = line.kit ? midi : Math.max(0, Math.min(127, midi + shift))
              const tech = techFor(line)
              if (pieces.length && !(tremPieces && tech === "trem")) {
                // Перший відрізок — «нота» (для ліг, слів, вилок); решта — лише звук.
                const list = pieces.map((pc) => {
                  const q: Played = { line, pitch: Math.max(0, Math.min(127, pc.key + shift)), start: start0 + pc.offset, end: start0 + pc.offset + pc.length, due: start0 + pc.offset + pc.length, velocity: Math.max(1, noteVel - pc.soft), id: eventId(f.path), measure: mi, pass }
                  notes.push(q)
                  added.push(q)
                  return q
                })
                list[list.length - 1].due = at + len
                return list[0]
              }
              // Записане тремоло тягнеться всю ноту (без «повітря» звичайної ноти), як і повтори, що воно замінює.
              const own = p.tie ? body : Math.max(1, (tech === "trem" || roll !== undefined ? len : lengthFor(line)) - lead - (start0 - at - lead))
              const pl: Played = { line, pitch: sounding, start: start0, end: start0 + own, due: at + len, velocity: noteVel, id: eventId(f.path), measure: mi, pass }
              if (tech) pl.tech = tech
              if (legato || ((mood === "legato" || mood === "dolce") && !marked)) pl.legato = true
              // Без демпферів — дзвенить далі (крім стакато, «глушеної» ноти: factor < 0,92).
              if (rules && !tech && !line.kit && factor >= 0.92 && articulationOf(line.program) === "ring") pl.ring = Math.round(msTicks(RING_SECONDS[baseProgram(line.program)] * 1000))
              if (noVib.has(s)) pl.novib = true
              if (legato) pl.slur = note.sl === "(" || note.sl === ")(" ? "start" : "in"
              else if (!tech && plainNote && !line.kit && articulationOf(line.program) === "connect") pl.connect = true
              else if (!p.tie && tech !== "trem" && roll === undefined && !note.lv && plainNote && !line.kit && articulationOf(line.program) === "tongue") pl.tongue = true
              if (note.art?.includes("softAccent")) pl.soft = true
              if (bowVel && !byString(line) && !line.kit) {
                pl.velocity = Math.max(1, Math.min(124, pl.velocity + bowVel))
                pl.bow = true
              }
              if (note.art?.some((a) => a === "caesura" || a === "breath")) pl.stop = true
              if (byString(line)) {
                // Струна — та сама, що в табулатурі (lib/nota/guitar.ts: задана в нотах чи вибрана).
                const pos = posOf(s, eventId(f.path), k)
                pl.string = pos?.string
                pl.fret = pos?.fret
                // Сітка бою (strumGrid): удар на ній — униз, між ними — угору (бій, расгеадо).
                pl.onGrid = Math.abs(toNum(f.onset) / strumGrid - Math.round(toNum(f.onset) / strumGrid)) < 1e-6
                if (note.art?.some((a) => a === "staccato" || a === "staccatissimo" || a === "spiccato")) pl.damped = true
                if (rasg) pl.rasg = true
                if (rasgStaves.has(s) && pitches.length >= 4 && len <= WHOLE / 8 + 1) pl.rasgCtx = true
                if (note.art?.includes("upBow")) pl.strum = "up"
                else if (note.art?.includes("downBow")) pl.strum = "down"
                if (note.art?.includes("palmMute") || palmMute.has(s)) pl.muted = true
                // «Мертва» нота (хрестик у табулатурі): струна притиснута без ладу — глухий короткий удар без
                // тривалого тону. Звучить пресетом приглушення, 70 мс (досі — звичайною нотою, лише тихіше).
                if (ownHead === "x") pl.muted = pl.dead = true
                if (note.art?.includes("harmonic") || ownHead === "diamond") pl.harm = true
                const from = pendingHopo.get(vkey)?.get(line)
                if (from && k === 0) pl.hopoFrom = from
              }
              if (note.bend && !line.kit) pl.gbend = { amount: note.bend, rel: note.bendRel, pre: note.bendPre }
              if (note.art?.includes("vibrato") && !line.kit) pl.vib = true
              const jazz = note.art?.find((a) => a === "scoop" || a === "plop" || a === "doit" || a === "falloff")
              if (jazz && !line.kit) pl.bend = jazz as Played["bend"]
              if (k === 0 && sungNow && sungNow !== "_") {
                pl.syl = sungNow
                // Слова свого куплету: у другому проході — другий рядок (приспів — той самий).
                if (opts.lyrics) pl.lyric = sungNow
              }
              notes.push(pl)
              added.push(pl)
              return pl
            })
            if (p.tie) nextTies.set(midi, played)
          })
          tieOpen.set(vkey, nextTies)
          if (note.tieDash && nextTies.size) dashOpen.set(vkey, new Set(nextTies.keys()))
          else dashOpen.delete(vkey)
          if (added.some((q) => byString(q.line))) lastInVoice.set(vkey, added.filter((q) => byString(q.line)))
          // Інструмент без демпферів: на паузі глушаться всі ноти голосу, що ще дзвенять, — не лише остання.
          else if (added.some((q) => q.ring)) {
            const still = (lastInVoice.get(vkey) ?? []).filter((q) => q.ring && q.end + q.ring > at)
            lastInVoice.set(vkey, [...still, ...added.filter((q) => q.ring)])
          }

          // Глісандо з попередньої ноти голосу до цієї: у другій половині попередньої — пробіжка
          // проміжними звуками (клавішні й арфа — по білих клавішах, решта — хроматично).
          const gl = pendingGliss.get(vkey)
          pendingGliss.delete(vkey)
          const target = pitches[0] ? midiOf(pitches[0]) + ottava : null
          if (gl && target !== null && gl.played.length && Math.abs(target - gl.from) > 1) {
            // Гітара по струнах: слайд — та сама струна їде до цієї ноти вигином висоти (guitarTracks).
            for (const q of gl.played) {
              if (!byString(q.line)) continue
              const to = added.find((a) => a.line === q.line)
              if (to) to.slideFrom = q
            }
          }
          if (gl && target !== null && gl.played.length && Math.abs(target - gl.from) > 1 && !byString(gl.played[0].line)) {
            const line = gl.played[0].line
            const keys = line.program <= 8 || line.program === 46
            const dir = target > gl.from ? 1 : -1
            const run: number[] = []
            for (let m = gl.from + dir; dir > 0 ? m < target : m > target; m += dir) if (!keys || [0, 2, 4, 5, 7, 9, 11].includes(((m % 12) + 12) % 12)) run.push(m)
            const from = gl.played[0]
            const span = Math.max(1, at - Math.round((from.start + at) / 2))
            const startRun = at - span
            for (const q of gl.played) q.end = Math.min(q.end, startRun + 1)
            run.forEach((m, i) => {
              for (const q of gl.played) {
                const shift = q.line.kit ? 0 : (q.line.sounds ?? 0) * 12 + (q.line.transpose ?? 0)
                const st = startRun + Math.round((i * span) / run.length)
                notes.push({ ...q, pitch: Math.max(0, Math.min(127, m + shift)), start: st, end: st + Math.max(1, Math.round(span / run.length)), due: st + Math.round(span / run.length), velocity: Math.max(1, q.velocity - 8), syl: undefined, lyric: undefined })
              }
            })
          }
          // Легато лівою рукою до наступної ноти голосу (hopo): хто й чим закінчив цю ноту.
          if (note.hopo && added.length) {
            const last = new Map<SoundLine, Played>()
            for (const q of added) {
              const cur = last.get(q.line)
              if (!cur || q.start >= cur.start) last.set(q.line, q)
            }
            pendingHopo.set(vkey, last)
          } else if (!prevTies.size || added.length) pendingHopo.delete(vkey)
          if ((note.gl || said.some((d) => d.kind === "gliss")) && pitches[0] && added.length) {
            // Звідки ковзати: останній відрізок цієї ноти в кожного, хто її грає.
            const last = new Map<SoundLine, Played>()
            for (const q of added) {
              const cur = last.get(q.line)
              if (!cur || q.start >= cur.start) last.set(q.line, q)
            }
            pendingGliss.set(vkey, { from: midiOf(pitches[0]) + ottava, played: [...last.values()], at })
          }

          // Вилки: позначки й ноти нотоносця — на потім (applyHairpins).
          // "<!" і ">!" — вилка над однією цією подією: початок і кінець разом.
          const hpForm = note.hp === "<" || note.hp === "<!" ? "<" : note.hp === ">" || note.hp === ">!" ? ">" : null
          if (hpForm) markHairpin(scope, { tick: at, kind: "start", form: hpForm, from: velocity, single: note.hp === "<!" || note.hp === ">!" })
          else {
            const word = said.find((d) => d.kind === "hairpin")
            if (word && word.kind === "hairpin") markHairpin(scope, { tick: at, kind: "word", form: word.form, from: velocity })
          }
          if (note.hp === "!") markHairpin(scope, { tick: at, kind: "end" })
          const heard = hairpinNotes.get(scope)
          if (heard) heard.push(...added)
          else hairpinNotes.set(scope, [...added])
        }
      })
    })
    // Далі, у наступні такти, йде остання динаміка такту: одна — усій партії; різні в одну мить — кожному нотоносцю
    // (і голосу) своя.
    for (const [scope, marks] of dynOf) {
      const group = marks.filter((m) => m.at === marks[marks.length - 1].at)
      for (const s of stavesOf(scope)) {
        for (const key of [...voiceLevel.keys()]) if (key.startsWith(`${s}:`)) voiceLevel.delete(key)
        const own = group.filter((m) => m.s === s)
        level.set(s, (own[0] ?? group[0]).value)
        if (own.some((m) => m.value !== own[0].value)) for (const m of own) voiceLevel.set(`${s}:${m.vi}`, m.value)
      }
    }
    measureTicks.push({ index: mi, start: mStart, end: mStart + mLen, pass })
    tick = mStart + mLen
  }
  // Буквені акорди — гітарою за долями (їхня гучність іде за динамікою й вилками свого нотоносця окремо від мелодії).
  if (chordLine && chordMarks.length && opts.chords !== false)
    notes.push(...chordAccompaniment({ marks: chordMarks, stops: chordStops, bars: measureTicks, ctx, doc, line: chordLine, end: tick, hairpins: hairpinMarks, tempos, humanize: opts.humanize !== false, strung: strung(chordLine) }))
  // Вилки без кінця — до кінця п'єси.
  for (const [s, marks] of hairpinMarks) applyHairpins(marks, hairpinNotes.get(s) ?? [])

  // rit. / accel. словами: поступово до частки темпу — до наступної вказівки темпу (a tempo…)
  // чи до кінця куплету; після — знову записаний темп.
  if (ramps.length) {
    const passEnd = new Map<number, number>()
    for (const m of measureTicks) passEnd.set(m.pass, Math.max(passEnd.get(m.pass) ?? 0, m.end))
    tempos.sort((a, b) => a.tick - b.tick)
    const base = [...tempos]
    for (const r of ramps) {
      const end = Math.min(passEnd.get(r.pass) ?? tick, ...tempoMarks.filter((t) => t > r.from))
      if (end - r.from < PPQ / 2) continue
      const step = Math.max(1, Math.round(PPQ / 4))
      for (let t = r.from; t < end; t += step) tempos.push({ tick: t, qpm: tempoAt(base, t) * (1 + (r.to - 1) * ((t - r.from) / (end - r.from))) })
      if (!tempoMarks.includes(end)) tempos.push({ tick: end, qpm: tempoAt(base, end) })
    }
  }

  // Фермата — одна на всіх, над яким би нотоносцем і голосом вона не стояла: у партитурі її часто надруковано
  // лише там, де в цю мить є нота (перший нотоносець мовчить чи тягне довшу ноту) — раніше така не звучала.
  // Фермати, що накладаються в часі (та сама на кількох нотоносцях; довга нота й кінець фрази над нею), — одна
  // зупинка, і стоять на ній там, де фермати збігаються: довга нота з ферматою в одному голосі й фермата на
  // останній чверті в іншому — це зупинка на останній чверті, а не сповільнення всього такту (раніше бралось
  // об'єднання, і рухомий голос розтягувався від початку довгої ноти).
  fermataMarks.sort((a, b) => a.tick - b.tick || b.len - a.len)
  const held: typeof fermataMarks = []
  for (const f of fermataMarks) {
    const last = held[held.length - 1]
    if (last && f.tick < last.tick + last.len) {
      const end = Math.min(last.tick + last.len, f.tick + f.len)
      last.tick = Math.max(last.tick, f.tick)
      last.len = end - last.tick
    } else held.push({ ...f })
  }
  fermatas.push(...held)
  fermatas.sort((a, b) => a.tick - b.tick)

  // Фермати: темп сповільнюється на час ферматної ноти (усі голоси разом).
  for (const f of fermatas) {
    const before = tempoAt(tempos, f.tick)
    tempos.push({ tick: f.tick, qpm: before / (f.factor ?? 1.8) })
    tempos.push({ tick: f.tick + f.len, qpm: before })
  }
  tempos.sort((a, b) => a.tick - b.tick)

  // Свінг: ноти зсуваються всередині долі (swingTick), темп і сильні долі — ті самі.
  if (swingSpans.length)
    for (const n of notes) {
      n.start = swingTick(n.start, swingSpans)
      n.end = Math.max(n.start + 1, swingTick(n.end, swingSpans))
      n.due = Math.max(n.start + 1, swingTick(n.due, swingSpans))
    }
  const totalTicks = tick
  // «Виконавець» (lib/nota/perform.ts): фраза дихає, вдих на розділових знаках, легато й
  // повторені ноти, наприкінці сповільнення. Лише для гри й файлів «як музиканти»
  // (humanize); перевірки й проба інструмента — рівно по сітці.
  if ((opts.perform ?? opts.humanize !== false) && notes.length) {
    const passTicks: { start: number; end: number }[] = []
    for (const m of measureTicks) {
      const last = passTicks[m.pass]
      if (last) last.end = Math.max(last.end, m.end)
      else passTicks[m.pass] = { start: m.start, end: m.end }
    }
    const beatTicks = ctx[0] ? Math.round(toNum(beatValue(ctx[0].time)) * WHOLE) : PPQ
    const performed = perform({
      notes,
      tempos,
      ppq: PPQ,
      beat: beatTicks,
      passes: passTicks.filter(Boolean),
      fermatas,
      rests,
      total: totalTicks,
      rubato: !opts.metronome && !countInTicks,
      legatoLine: opts.legatoLine ?? CONNECTED_PLAY,
      legatoOverlapMs: opts.legatoOverlapMs,
    })
    tempos.length = 0
    tempos.push(...performed)
  }
  const toSec = secondsFor(tempos)
  const tempoNow = tempoReader(tempos)

  // Педаль фортепіано сама (п. 60), коли в нотах її не позначено, — лише ввімкнена вручну (кнопка «Педаль», власник
  // 25.11). Одна на всі фортепіанні партії: у піаніста педаль одна, а розпізнавання часто ділить обидві руки на дві партії.
  const autoPedals = new Map<number, { tick: number; kind: "d" | "u" }[]>()
  if (rules && (opts.pedal ?? opts.autoPedal ?? false) && notes.length) {
    const beatTicks = ctx[0] ? Math.round(toNum(beatValue(ctx[0].time)) * WHOLE) : PPQ
    const marked = new Set(pedals.map((p) => p.part))
    const parts = new Set(lines.filter((l) => !l.kit && pedalInstrument(l.program) && !marked.has(l.part)).map((l) => l.part))
    const own = notes.filter((n) => parts.has(n.line.part) && !n.line.kit && pedalInstrument(n.line.program))
    // Поки фортепіано мовчить у паузі, акорд під педаллю звучить, доки інша партія не заграє інший звук.
    const mine = new Set(own)
    const others = notes.filter((n) => !n.line.kit && !mine.has(n))
    const events = parts.size ? autoPedal(own, tempos, PPQ, beatTicks, { others, bars: measureTicks, rests: opts.pedalRests }) : []
    if (events.length) for (const part of parts) autoPedals.set(part, events)
  }

  // ── Файл ──
  const conductor: MidiEv[] = []
  let ord = 0
  const title = doc.meta.title
  conductor.push({ tick: 0, order: ord++, bytes: meta(0x03, textBytes(title)) })
  for (const t of dedupeTempos(tempos)) {
    const us = Math.round(60_000_000 / Math.max(10, t.qpm))
    conductor.push({ tick: t.tick, order: ord++, bytes: meta(0x51, [(us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff]) })
  }
  let lastTime = ""
  let lastKey: number | null = null
  const firstTick = new Map<number, number>()
  for (const mt of measureTicks) if (!firstTick.has(mt.index)) firstTick.set(mt.index, mt.start)
  for (const mt of measureTicks) {
    const c = ctx[mt.index]
    if (c.timeText !== lastTime) {
      const den = Math.round(Math.log2(c.time.unit))
      conductor.push({ tick: mt.start, order: ord++, bytes: meta(0x58, [c.time.beats, den, 24, 8]) })
      lastTime = c.timeText
    }
    if (c.key !== lastKey) {
      conductor.push({ tick: mt.start, order: ord++, bytes: meta(0x59, [c.key & 0xff, c.mode === "minor" ? 1 : 0]) })
      lastKey = c.key
    }
  }

  // Жодної ноти (щойно створені ноти): файл без звукових подій секвенсор вважає порожнім і мовчки не завантажує — «Грати»
  // висіло б на «Готуємо…». Нечутна подія в кінці твору — і гра йде порожніми тактами.
  if (!notes.length) conductor.push({ tick: totalTicks, order: ord++, bytes: [0xb0, 123, 0] })

  const tracks: number[][] = [trackChunk(conductor)]
  // Панорама: хор трохи розведений у просторі, як стоять співаки.
  const PAN: Record<string, number> = { S: 50, A: 76, T: 56, B: 72, S1: 44, S2: 54, A1: 72, A2: 82, T1: 52, T2: 60, B1: 68, B2: 78 }
  // Легато-двійники (п. 66): ноти всередині зв'язних фраз — на канал двійника (soundLines).
  const useTwins = opts.legatoTwins ?? CONNECTED_PLAY
  // Є канали прийомів — є порти MIDI. Синтезатор (SpessaSynth) нумерує порти за порядком появи в доріжках: перший
  // названий порт дістає канали 0–15, наступний — 16–31; доріжки без порту беруть найменший названий. Тож основні
  // доріжки рядків самі називають порт 0 — інакше єдиний названий порт 1 став би «першим», і прийоми лягли б на
  // ті самі канали, що й партії.
  const ported = useTech && lines.some((l) => l.techChannels || (l.mutedChannel ?? 0) > 15 || l.channel > 15)
  // Випередження (lib/nota/onset-lead.ts): нота записаного інструмента береться раніше на стільки, скільки її запис
  // розгортається до половини гучності, — тоді вона звучить у долю разом із роялем і сусідніми нотами своєї партії.
  // Не більше MAX_LEAD_MS: довший розгін — уже характер звуку (струнні «повільні»), а не запізнення.
  const useLead = (opts.onsetLead ?? true) && opts.humanize !== false
  const MAX_LEAD_MS = 120
  /**
   * Ноти каналу: натискання — з випередженням; попередня нота тієї самої клавіші відпускається до нового натискання.
   * keys — куди записати зіграні клавіші (механіка клавішних): відпускання остаточні лише тоді, коли всі ноти пройдено.
   */
  const pushNotes = (out: MidiEv[], list: Played[], c: number, preset: number, keys?: { key: number; velocity: number; on: number; off: MidiEv }[]) => {
    const last = new Map<number, { on: number; off: MidiEv }>()
    /** Ноти попередньої миті вступу на каналі й поточної (для щілини язика). */
    let before: { pl: Played; off: MidiEv }[] = []
    let current: { pl: Played; off: MidiEv }[] = []
    let currentStart = -1
    for (const pl of [...list].sort((a, b) => a.start - b.start)) {
      if (pl.start !== currentStart) {
        before = current
        current = []
        currentStart = pl.start
      }
      const v = Math.max(1, Math.min(127, Math.round(pl.velocity)))
      const ms = useLead && preset >= 0 ? Math.min(MAX_LEAD_MS, onsetLeadMs(preset, pl.pitch, v)) : 0
      const on = ms ? Math.max(0, pl.start - Math.round((ms / 1000) * (tempoNow(pl.start) / 60) * PPQ)) : pl.start
      // Язик духових: щілина TONGUE_GAP_MS — до вступу цієї ноти, а не до її долі. Нота береться раніше на розгін свого
      // запису (ms), і щілина без цього зменшувалась на стільки ж (до 10–40 мс у більшості нот); з повною щілиною «вухо»
      // чує духові ближчими до живих: кларнет 0,40 → 0,54, труба 0,54 → 0,60, гобой 0,09 → 0,15 (tools/sound/ear/README.md).
      // Лише нота, що за нотами кінчається там, де ця вступає: довга нота іншого голосу (ціла під чвертями) — не чіпаємо.
      // Валторна — як була: щілина від долі (softTongue).
      for (const b of before) {
        if (!b.pl.tongue || softTongue(preset) || Math.abs(b.pl.due - pl.start) > PPQ / 16) continue
        const perMs = (tempoNow(b.pl.start) / 60) * (PPQ / 1000)
        const written = b.pl.due - b.pl.start
        const gap = Math.round(tongueGapMs(written / perMs, preset) * perMs)
        const limit = Math.max(b.pl.start + Math.round(written * 0.6), on - gap)
        if (b.off.tick > limit) b.off.tick = limit
      }
      const prev = last.get(pl.pitch)
      // (унісон двох голосів рядка — ті самі клавіша й мить — лишається як був)
      if (prev && prev.on < on && prev.off.tick >= on) prev.off.tick = Math.max(prev.on + 1, on - 1)
      out.push({ tick: on, order: 10, bytes: [0x90 | c, pl.pitch & 0x7f, v] })
      // Без демпферів — дзвенить після кінця ноти, доки не пауза в голосі (новий удар тієї самої клавіші — вище).
      const end = pl.ring ? Math.max(pl.end, Math.min(pl.end + pl.ring, pl.restAt ?? Infinity)) : pl.end
      const off: MidiEv = { tick: Math.max(on + 1, end), order: 5, bytes: [0x80 | c, pl.pitch & 0x7f, 0] }
      out.push(off)
      keys?.push({ key: pl.pitch, velocity: v, on, off })
      last.set(pl.pitch, { on, off })
      current.push({ pl, off })
    }
  }
  const live: LiveLine[] = []
  const useMechanics = useTech && (opts.mechanics ?? true) && opts.humanize !== false
  /** Педалі партії — одним переліком, як вони йдуть у MIDI (нижче): права — з нот або «сама», середня — з нот. */
  const pedalMoves = (part: number): PedalMove[] => {
    const out: PedalMove[] = []
    for (const pd of autoPedals.get(part) ?? []) out.push({ tick: pd.tick, cc: 64, down: pd.kind === "d" })
    for (const pd of pedals2) if (pd.part === part && pd.cc === 66) out.push({ tick: pd.tick, cc: 66, down: pd.down })
    for (const pd of pedals) {
      if (pd.part !== part) continue
      if (pd.kind !== "d") out.push({ tick: pd.tick, cc: 64, down: false })
      if (pd.kind !== "u") out.push({ tick: pd.kind === "c" ? pd.tick + Math.round(PPQ / 16) : pd.tick, cc: 64, down: true })
    }
    return out
  }
  for (const line of lines) {
    const own = notes.filter((n) => n.line === line)
    // Гучність і місце в стерео партії з нот (NotaPart.volume / pan; Guitar Pro зводить доріжки сам): гучність
    // каналу CC 7 — 100 × √(частка амплітуди) (крива гучності GM: амплітуда ~ квадрат значення), не вище 127.
    const part = doc.parts[line.part]
    // Зведення складу (lib/nota/mix.ts): у поп-оркестрі ритм-секція гучніша, оркестр тихший — множиться на гучність людини.
    const lineVolume = (base: number) =>
      Math.max(1, Math.min(127, Math.round(base * Math.sqrt(Math.max(0, (part?.volume ?? 1) * (mix?.gains[line.part] ?? 1))))))
    // Панорама: своя в партії; голос хору — за роллю; в оркестрі — місце інструмента на сцені (lib/nota/mix.ts).
    const seatPan = mix?.pans[line.part]
    const linePan =
      part?.pan !== undefined
        ? Math.max(0, Math.min(127, Math.round(64 + part.pan * 63)))
        : (PAN[line.role] ?? (seatPan !== undefined ? Math.round(64 + seatPan * 63) : 64))
    // Гітара по струнах (п. 70): кожна струна — свій канал, легато й слайд — вигином висоти.
    const gcfg = line.stringChannels ? GUITAR_STRINGS[line.program] : undefined
    const guitarTicks: MsTicks = (tick, ms) => Math.round((ms / 1000) * (tempoNow(tick) / 60) * PPQ)
    const chordVolume = (lines.filter((l) => !l.chords && !l.kit).length > 1 ? CHORD_VOLUME_ENSEMBLE : CHORD_VOLUME) * (strung(line) ? CHORD_VOLUME_LIVE : 1)
    const volume = lineVolume(line.chords ? chordVolume : 100)
    /** Гітара живими нотами: у MIDI лишаються приглушені, флажолети й ноти поза записаними. */
    const plucked = strung(line) ? guitarLive(own, line.program, guitarTicks, toSec) : null
    if (plucked?.end) live.push({ line: lines.indexOf(line), label: line.label, channel: line.channel, program: line.program, volume, pan: linePan, voices: plucked.voices })
    if (gcfg) {
      tracks.push(...guitarTracks(line, plucked?.rest ?? own, gcfg, linePan, guitarTicks, ported, volume, plucked?.end))
      continue
    }
    // Живі ноти (opts.live): звичайні ноти рядка грає рушій живих нот — тут, у MIDI, лишаються тільки ноти з прийомом
    // гри (їх грають записи прийомів) і ті, яким не знайшлось голосу. Нота духових «язиком» — до свого кінця за нотами:
    // щілину язика в живому записі зіграв сам музикант, і вкорочувати ноту ще раз не треба.
    let played = plucked?.rest ?? own
    /** Тік, до якого звучать живі ноти рядка (0 — живих нот немає). */
    let liveEnd = plucked?.end ?? 0
    if (!plucked && opts.live && (opts.live === true || opts.live.includes(line.program)) && !line.kit && !line.chords && !line.notes && livePack(line.program)) {
      const mine: (RouteNote & { pl: Played })[] = []
      for (const pl of own) {
        // Нота з прийомом гри (щипком, тремоло, із сурдиною) — запис прийому; нота поза записаним діапазоном живих
        // виконань (бас-кларнет у партії кларнета, найнижчі ноти контрабаса) — банк окремих нот: зсунутий на октаву
        // запис уже не той інструмент. Коротка нота (стакато) — жива: у виконаннях коротких нот вдосталь, а окремий
        // запис стакато з банку серед живих нот звучав би іншим інструментом.
        if ((pl.tech && pl.tech !== "short") || !liveCovers(line.program, pl.pitch)) continue
        let end = pl.end
        if (pl.tongue) {
          const perMs = (tempoNow(pl.start) / 60) * (PPQ / 1000)
          end = Math.max(end, Math.min(pl.due, end + Math.round(tongueGapMs((pl.due - pl.start) / perMs, line.program) * perMs)))
        }
        mine.push({ pl, t0: toSec(pl.start), t1: toSec(Math.max(end, pl.start + 1)), due: toSec(pl.due), p: pl.pitch, v: pl.velocity })
      }
      const split = voices(mine)
      if (split.voices.length) {
        const gone = new Set<Played>()
        for (const v of split.voices) for (const n of v) gone.add(n.pl)
        for (const pl of gone) liveEnd = Math.max(liveEnd, pl.end, pl.due)
        played = own.filter((pl) => !gone.has(pl))
        live.push({ line: lines.indexOf(line), label: line.label, channel: line.channel, program: line.program, volume, pan: linePan, voices: split.voices.map(targets) })
      }
    }
    // Тембр смичком словом (sul tasto — темніший звук): яскравість каналів рядка (CC 74) з миті вказівки.
    const bright = brightness.filter((b) => b.staff === line.staff)
    // Нота вступає, поки ще звучить сусідня іншої висоти, — всередині зв'язної фрази: її грає двійник.
    // Ноти з прийомом гри — на каналах прийомів (своя доріжка з портом); двійник і основний канал — решта.
    const byTech = new Map<Technique, Played[]>()
    for (const pl of played) if (pl.tech) (byTech.get(pl.tech) ?? byTech.set(pl.tech, []).get(pl.tech)!).push(pl)
    const plain = byTech.size ? played.filter((pl) => !pl.tech) : played
    const twinProgram = useTwins && !line.kit ? LEGATO_TWIN[line.program] : undefined
    const glide = new Set<Played>()
    if (twinProgram !== undefined) {
      const sorted = [...plain].sort((a, b) => a.start - b.start)
      let active: Played[] = []
      for (const n of sorted) {
        active = active.filter((p) => p.end >= n.start - 2)
        if (active.some((p) => p.start < n.start && p.pitch !== n.pitch)) glide.add(n)
        active.push(n)
      }
    }
    // Записане вібрато (AUTO_TECHNIQUES): витримана нота без позначеного прийому — пресетом із живим вібрато музиканта,
    // а всередині зв'язної фрази — його двійником без атаки (якщо такий записано; інакше нота лишається двійникові).
    const vibMin = useTech && (opts.vibrato ?? true) && opts.humanize !== false && !line.kit && line.techChannels?.vib !== undefined && techniqueProgram(line.program, "vib") !== undefined ? RECORDED_VIBRATO_MIN[line.program] : undefined
    if (vibMin !== undefined) {
      const smooth = line.techChannels?.vibleg !== undefined && techniqueProgram(line.program, "vibleg") !== undefined
      for (const pl of plain) {
        if (pl.novib || toSec(pl.end) - toSec(pl.start) < vibMin) continue
        const inPhrase = glide.has(pl)
        if (inPhrase && !smooth) continue
        if (inPhrase) glide.delete(pl)
        pl.tech = inPhrase ? "vibleg" : "vib"
        ;(byTech.get(pl.tech) ?? byTech.set(pl.tech, []).get(pl.tech)!).push(pl)
      }
    }
    // Ноти основного каналу й двійника — без тих, що пішли на канали прийомів.
    const sung = vibMin !== undefined ? plain.filter((pl) => !pl.tech) : plain
    const twinCh = glide.size ? (line.twinChannel ?? -1) : -1
    let twinTrack: number[] | null = null
    if (twinCh >= 0 && twinProgram !== undefined) {
      const tev: MidiEv[] = []
      if (ported) tev.push({ tick: 0, order: -1, bytes: meta(0x21, [0]) })
      tev.push({ tick: 0, order: 0, bytes: meta(0x03, textBytes(`${line.label} (легато)`)) })
      tev.push({ tick: 0, order: 1, bytes: [0xb0 | twinCh, 0, bankOfProgram(twinProgram)] })
      tev.push({ tick: 0, order: 1, bytes: [0xc0 | twinCh, baseProgram(twinProgram) & 0x7f] })
      tev.push({ tick: 0, order: 2, bytes: [0xb0 | twinCh, 7, lineVolume(100)] })
      tev.push({ tick: 0, order: 3, bytes: [0xb0 | twinCh, 10, linePan] })
      tev.push({ tick: 0, order: 4, bytes: [0xb0 | twinCh, 91, 48] })
      for (const b of bright) tev.push({ tick: b.tick, order: 6, bytes: [0xb0 | twinCh, 74, b.value] })
      if (opts.humanize !== false && breathes(line.program)) tev.push(...swells(played, twinCh, opts.legatoLine ?? CONNECTED_PLAY))
      // Колесо модуляції — лише нотам, що лишились без записаного вібрато (де запис є, витримані ноти вже на його каналах).
      if ((opts.vibrato ?? true) && opts.humanize !== false) tev.push(...vibratos(vibMin !== undefined ? sung : played, twinCh, line.program, tempos, toSec))
      tev.push(...bends([...glide], twinCh, tempos))
      pushNotes(tev, [...glide], twinCh, twinProgram)
      twinTrack = trackChunk(tev)
    }
    const evs: MidiEv[] = []
    // Канал рядка — на порту channel / 16 (великий склад, soundLines), у байтах подій — channel % 16.
    const ch = line.channel & 15
    if (ported) evs.push({ tick: 0, order: -1, bytes: meta(0x21, [line.channel >> 4]) })
    evs.push({ tick: 0, order: 0, bytes: meta(0x03, textBytes(line.label)) })
    // Банк (CC 0), потім програма: попередні звуки (1000 + програма) — банк 1 (п. 62).
    if (!line.kit) evs.push({ tick: 0, order: 1, bytes: [0xb0 | ch, 0, bankOfProgram(line.program)] })
    evs.push({ tick: 0, order: 1, bytes: [0xc0 | ch, (line.kit ? line.program : baseProgram(line.program)) & 0x7f] })
    evs.push({ tick: 0, order: 2, bytes: [0xb0 | ch, 7, volume] })
    evs.push({ tick: 0, order: 3, bytes: [0xb0 | ch, 10, linePan] })
    evs.push({ tick: 0, order: 4, bytes: [0xb0 | ch, 91, 48] }) // реверберація — простір зали
    // Живі ноти рядка в MIDI не пишуться, а секвенсор грає до останньої події каналів (нота, контролер): щоб він не
    // став раніше, ніж дограють живі партії, — там, де кінчається остання жива нота, та сама гучність каналу ще раз.
    if (liveEnd > 0) evs.push({ tick: liveEnd, order: 9, bytes: [0xb0 | ch, 7, volume] })
    for (const b of bright) evs.push({ tick: b.tick, order: 6, bytes: [0xb0 | ch, 74, b.value] })
    if (opts.humanize !== false && breathes(line.program)) evs.push(...swells(played, ch, opts.legatoLine ?? CONNECTED_PLAY))
    if ((opts.vibrato ?? true) && opts.humanize !== false) evs.push(...vibratos(vibMin !== undefined ? sung : played, ch, line.program, tempos, toSec))
    evs.push(...bends(twinCh >= 0 ? sung.filter((pl) => !glide.has(pl)) : sung, ch, tempos))
    // Педаль фортепіано (CC 64) — для всієї партії, де вона позначена; «перебрати» — відпустити й
    // одразу (за 30 мс) натиснути знову.
    if (!line.kit && pedalInstrument(line.program)) {
      for (const pd of autoPedals.get(line.part) ?? []) evs.push({ tick: pd.tick, order: pd.kind === "d" ? 7 : 4, bytes: [0xb0 | ch, 64, pd.kind === "d" ? 127 : 0] })
    }
    if (!line.kit) {
      for (const pd of pedals2) if (pd.part === line.part) evs.push({ tick: pd.tick, order: pd.down ? 7 : 4, bytes: [0xb0 | ch, pd.cc, pd.down ? 127 : 0] })
      for (const pd of pedals) {
        if (pd.part !== line.part) continue
        if (pd.kind === "d") evs.push({ tick: pd.tick, order: 7, bytes: [0xb0 | ch, 64, 127] })
        else if (pd.kind === "u") evs.push({ tick: pd.tick, order: 4, bytes: [0xb0 | ch, 64, 0] })
        else {
          evs.push({ tick: pd.tick, order: 4, bytes: [0xb0 | ch, 64, 0] })
          evs.push({ tick: pd.tick + Math.round(PPQ / 16), order: 7, bytes: [0xb0 | ch, 64, 127] })
        }
      }
    }
    for (const pl of own) if (pl.lyric) evs.push({ tick: pl.start, order: 5, bytes: meta(0x05, textBytes(pl.lyric.replace(/[-_\u2010]$/, ""))) })
    // Механіка клавішних — за вже зіграними клавішами цього рядка.
    const mechanics = useMechanics && !line.kit ? KEY_MECHANICS[line.program] : undefined
    const keys: { key: number; velocity: number; on: number; off: MidiEv }[] = []
    // Нота двійника — на його каналі (слова лишаються тут: на основній доріжці рядка); нота з прийомом — на своєму.
    pushNotes(evs, played.filter((pl) => !(twinCh >= 0 && glide.has(pl)) && !pl.tech), ch, line.kit ? -1 : line.program, mechanics && keys)
    tracks.push(trackChunk(evs))
    if (mechanics) {
      // Педаль рояля одна на обидві руки, і її шум — раз на партію: на першому рядку, що має його запис.
      const first = lines.find((l) => l.part === line.part && !l.kit && !l.chords && KEY_MECHANICS[l.program]?.pedal) === line
      const struck: Struck[] = keys.map((k) => ({ ...k, off: k.off.tick }))
      const sounds = mechanicsSounds(mechanics, struck, pedalMoves(line.part), toSec, first)
      // Остання подія рядка: педаль, якої так і не відпустили, шумить доти — і твір через неї не довшає.
      const lastTick = evs.reduce((t, e) => Math.max(t, e.tick), 0)
      for (const { channel: full, program } of mechanicsChannels(line, line.program)) {
        const mine = sounds.filter((s) => s.program === program)
        if (!mine.length) continue
        const c = full & 15
        const mev: MidiEv[] = []
        mev.push({ tick: 0, order: -1, bytes: meta(0x21, [full >> 4]) })
        mev.push({ tick: 0, order: 0, bytes: meta(0x03, textBytes(`${line.label} (механіка)`)) })
        mev.push({ tick: 0, order: 1, bytes: [0xb0 | c, 0, bankOfProgram(program)] })
        mev.push({ tick: 0, order: 1, bytes: [0xc0 | c, baseProgram(program) & 0x7f] })
        mev.push({ tick: 0, order: 2, bytes: [0xb0 | c, 7, volume] })
        mev.push({ tick: 0, order: 3, bytes: [0xb0 | c, 10, linePan] })
        mev.push({ tick: 0, order: 4, bytes: [0xb0 | c, 91, 48] })
        for (const s of mine) {
          // На тік раніше за саме відпускання (1–3 мс): на останньому тіку твору синтезатор обробляє лише першу подію й
          // спиняється, і після кінцевого акорду клавіш і педалі не було б чути.
          const at = Math.max(0, s.tick - 1)
          mev.push({ tick: at, order: 10, bytes: [0x90 | c, s.key & 0x7f, s.velocity] })
          // Відпускання — в ту саму мить: запис дограє сам (у зон банку довге згасання), а п'єса не довшає.
          mev.push({ tick: s.until === undefined ? at : Math.max(at, Math.min(s.until, lastTick)), order: 11, bytes: [0x80 | c, s.key & 0x7f, 0] })
        }
        tracks.push(trackChunk(mev))
      }
    }
    if (twinTrack) tracks.push(twinTrack)
    for (const [tech, list] of byTech) {
      const full = line.techChannels?.[tech]
      const program = techniqueProgram(line.program, tech)
      if (full === undefined || program === undefined) continue
      // Канал прийому — на порту full / 16 (мета-подія 0x21 на початку доріжки), у байтах подій — full % 16.
      const c = full & 15
      const tev: MidiEv[] = []
      tev.push({ tick: 0, order: -1, bytes: meta(0x21, [full >> 4]) })
      tev.push({ tick: 0, order: 0, bytes: meta(0x03, textBytes(`${line.label} (${TECHNIQUE_LABEL[tech]})`)) })
      tev.push({ tick: 0, order: 1, bytes: [0xb0 | c, 0, bankOfProgram(program)] })
      tev.push({ tick: 0, order: 1, bytes: [0xc0 | c, baseProgram(program) & 0x7f] })
      tev.push({ tick: 0, order: 2, bytes: [0xb0 | c, 7, lineVolume(techniqueVolume(line.program, tech))] })
      tev.push({ tick: 0, order: 3, bytes: [0xb0 | c, 10, linePan] })
      tev.push({ tick: 0, order: 4, bytes: [0xb0 | c, 91, 48] })
      for (const b of bright) tev.push({ tick: b.tick, order: 6, bytes: [0xb0 | c, 74, b.value] })
      // Дихання фрази — тягнутим прийомам (тремоло, сурдина); короткі й щипок звучать, як записані.
      if (opts.humanize !== false && breathes(line.program) && (tech === "trem" || tech === "mute")) tev.push(...swells(list, c, opts.legatoLine ?? CONNECTED_PLAY))
      // Записане вібрато — частина тієї самої фрази: дуга гучності всього рядка, щоб витримана нота не випадала з неї.
      if (opts.humanize !== false && breathes(line.program) && (tech === "vib" || tech === "vibleg")) tev.push(...swells(played, c, opts.legatoLine ?? CONNECTED_PLAY))
      pushNotes(tev, list, c, program)
      tracks.push(trackChunk(tev))
    }
  }
  if (opts.metronome || countInTicks) {
    const evs: MidiEv[] = []
    const clickTicks = (from: number, c: MeasureContext, len: number, countOnly: boolean) => {
      const beat = Math.round(toNum(beatValue(c.time)) * WHOLE)
      for (let t = 0, k = 0; t < len; t += beat, k++) {
        const note = k === 0 ? 76 : 77
        evs.push({ tick: from + t, order: 10, bytes: [0x99, note, k === 0 ? 110 : 84] })
        evs.push({ tick: from + t + 60, order: 5, bytes: [0x89, note, 0] })
      }
      void countOnly
    }
    if (countInTicks && ctx[0]) clickTicks(0, ctx[0], countInTicks, true)
    if (opts.metronome) for (const mt of measureTicks) clickTicks(mt.start, ctx[mt.index], mt.end - mt.start, false)
    tracks.push(trackChunk(evs))
  }

  // Доріжки — за зростанням порту: синтезатор (spessasynth) дає порту 16 каналів у тому порядку, в якому порт уперше
  // трапився серед доріжок, а програвач і мікшер рахують канал як порт × 16 + канал. Канали прийомів першого рядка
  // (порт 2) йшли б раніше за рядки великого складу на порту 1 — і порти помінялись би місцями.
  const portOf = (t: number[]) => (t[9] === 0xff && t[10] === 0x21 ? t[12] : 0)
  const ordered = ported ? [tracks[0], ...tracks.slice(1).map((t, i) => ({ t, i, p: portOf(t) })).sort((a, b) => a.p - b.p || a.i - b.i).map((x) => x.t)] : tracks
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, ordered.length, (PPQ >> 8) & 0xff, PPQ & 0xff]
  const bytes = new Uint8Array([...header, ...ordered.flat()])

  // ── Часова шкала для підсвічування (ноти) і клавіатури (клавіші кожної партії) ──
  const lineIndex = new Map(lines.map((l, i) => [l, i]))
  const timelineEvents: TimelineEvent[] = []
  const seen = new Map<string, TimelineEvent>()
  for (const pl of notes) {
    const li = lineIndex.get(pl.line) ?? 0
    const key = `${pl.id}@${pl.start}@${li}`
    const had = seen.get(key)
    if (had) {
      if (!had.keys.includes(pl.pitch)) had.keys.push(pl.pitch)
      had.end = Math.max(had.end, toSec(Math.max(pl.end, pl.start + 1)))
      continue
    }
    const ev: TimelineEvent = { id: pl.id, start: toSec(pl.start), end: toSec(Math.max(pl.end, pl.start + 1)), measure: pl.measure, line: li, keys: [pl.pitch] }
    seen.set(key, ev)
    timelineEvents.push(ev)
  }
  timelineEvents.sort((a, b) => a.start - b.start)
  const sounding: number[][] = lines.map(() => [])
  for (const pl of notes) sounding[lineIndex.get(pl.line) ?? 0]?.push(pl.pitch)
  return {
    bytes,
    sounding,
    live,
    timeline: {
      events: timelineEvents,
      measures: measureTicks.map((m) => ({ index: m.index, start: toSec(m.start), end: toSec(m.end), pass: m.pass })),
      passes,
      duration: toSec(totalTicks),
      lines,
      qpm: tempos[0]?.qpm ?? qpm,
    },
  }
}

function defaultQpm(c: MeasureContext | undefined): number {
  if (!c) return 96
  // Складні розміри (6/8, 12/8) — доля з крапкою ~ 60 на хвилину.
  if (c.time.unit >= 8 && c.time.beats % 3 === 0 && c.time.beats > 3) return 90
  return 96
}

/** Роздати ноти акорду голосам хору: верхня — першому, решта — другому. */
function assign(count: number, voice: number, voiceCount: number, staffLines: SoundLine[]): SoundLine[][] {
  if (staffLines.length <= 1) return Array.from({ length: count }, () => staffLines)
  if (voiceCount > 1) {
    const line = staffLines[Math.min(voice, staffLines.length - 1)]
    return Array.from({ length: count }, () => [line])
  }
  if (count === 1) return [staffLines] // унісон: співають усі голоси нотоносця
  // Акорд: ноти записані від нижньої до верхньої.
  const out: SoundLine[][] = []
  for (let k = 0; k < count; k++) {
    const fromTop = count - 1 - k
    out.push([staffLines[Math.min(fromTop, staffLines.length - 1)]])
  }
  return out
}

/** Буква над подією, як її зібрав toMidi: де (тік), скільки триває подія, чий нотоносець (динаміка) і хто. */
type ChordMark = { tick: number; len: number; text: string; scope: number; id: string; measure: number; pass: number }

/**
 * Акомпанемент за буквами (власник 26.11; розбір і розкладка — lib/nota/chord-play.ts): гітарист б'є акорд униз на
 * кожну долю, бас — на першу, а в 4/4, 6/4, 12/8 ще й на середину такту — квінтою («перемінний бас»). Акорд звучить
 * від своєї букви до наступної, до «N.C.» чи до кінця п'єси; буква не на долі (синкопа) — удар там, де вона стоїть,
 * із басом. Кілька букв в одному записі («C G») ділять подію порівну. Сила — динаміка нотоносця, де стоїть буква,
 * разом із його вилками, але тихіше за мелодію (акомпанемент): верх — на 12–18, бас — на 6–9 нижче рівня.
 * Струни — униз від баса, по 9 мс; верх дзвенить до наступного удару, бас — до наступного баса.
 */
function chordAccompaniment(a: {
  marks: ChordMark[]
  stops: number[]
  bars: { index: number; start: number; end: number; pass: number }[]
  ctx: MeasureContext[]
  doc: NotaDoc
  line: SoundLine
  end: number
  hairpins: Map<number, HairpinMark[]>
  tempos: { tick: number; qpm: number }[]
  humanize: boolean
  /**
   * Акорди грає жива гітара (lib/nota/live/pluck.ts): аплікатурами гітариста (guitarShape) і так, як вони грають за
   * буквами, — бас на сильну долю, акорд на решту. Струни — однією миттю: як вони розходяться, вирішує справжній удар.
   */
  strung: boolean
}): Played[] {
  // Букви по черзі; та сама мить на кількох нотоносцях — одна (згори).
  type Span = { tick: number; chord: ChordSymbol | null; scope: number; id: string; measure: number; pass: number }
  const spans: Span[] = []
  const sorted = [...a.marks].sort((x, y) => x.tick - y.tick)
  for (const m of sorted) {
    if (spans.length && spans[spans.length - 1].tick === m.tick) continue
    const list = chordsOf(m.text)
    list.forEach((c, i) => {
      const tick = m.tick + Math.round((m.len * i) / list.length)
      if (i > 0 && spans[spans.length - 1]?.tick === tick) return
      spans.push({ tick, chord: c === "nc" ? null : c, scope: m.scope, id: m.id, measure: m.measure, pass: m.pass })
    })
  }
  for (const st of a.stops) spans.push({ tick: st, chord: null, scope: 0, id: "", measure: 0, pass: 0 })
  spans.sort((x, y) => x.tick - y.tick)
  if (!spans.length) return []
  // Сітка долей кожного такту (у порядку звучання): удари й де бас.
  type Beat = { tick: number; bass: boolean; mid: boolean; measure: number; pass: number }
  const beats: Beat[] = []
  for (const bar of a.bars) {
    const c = a.ctx[bar.index]
    if (!c) continue
    const full = Math.round(toNum(measureLength(c.time)) * WHOLE)
    const beat = Math.max(1, Math.round(toNum(beatValue(c.time)) * WHOLE))
    // Долі такту від його початку: складений розмір (3+2/8) — за групами, 5/8 і 7/8 — по дві-три восьмі.
    const at: number[] = []
    if (c.time.parts?.length) {
      let t = 0
      for (const g of c.time.parts) {
        at.push(t)
        t += Math.round((g * WHOLE) / c.time.unit)
      }
    } else if (c.time.unit >= 8 && !(c.time.beats % 3 === 0 && c.time.beats > 3) && c.time.beats > 4) {
      const unit = Math.round(WHOLE / c.time.unit)
      for (let k = 0; k + 1 < c.time.beats; k += 2) at.push(k * unit)
      if (c.time.beats % 2) at.pop(), at.push((c.time.beats - 3) * unit)
    } else for (let t = 0; t < full - 1; t += beat) at.push(t)
    const n = at.length
    // Затакт — останні долі повного такту.
    const offset = a.doc.measures[bar.index]?.pickup ? Math.max(0, full - (bar.end - bar.start)) : 0
    at.forEach((t, k) => {
      const tick = bar.start + t - offset
      if (tick < bar.start || tick >= bar.end) return
      const mid = n >= 4 && n % 2 === 0 && k === n / 2
      beats.push({ tick, bass: k === 0 || mid, mid, measure: bar.index, pass: bar.pass })
    })
  }
  // Рівень гучності нотоносця в мить удару: остання динаміка до неї, далі — його вилки (на «пробних» нотах ударів).
  const levelAt = (scope: number, tick: number): number => {
    let v = DEFAULT_VELOCITY
    for (const m of a.hairpins.get(scope) ?? []) if (m.kind === "dyn" && m.tick <= tick) v = m.value
    return v
  }
  /**
   * Удар: коли, до коли дзвенить верх, бас і весь акорд, чи є бас (і чи квінтою — «перемінний»), вага: 0 — перша доля
   * (чи вступ акорду не на долі, синкопа), 1 — середина такту чи новий акорд на іншій долі, 2 — решта долей.
   */
  type Hit = { tick: number; end: number; bassEnd: number; until: number; chord: ChordSymbol; bass: boolean; fifth: boolean; weight: 0 | 1 | 2; span: Span; probe: Played }
  const hits: Hit[] = []
  spans.forEach((sp, i) => {
    if (!sp.chord) return
    const until = i + 1 < spans.length ? spans[i + 1].tick : a.end
    if (until <= sp.tick) return
    const first = beats.find((b) => b.tick === sp.tick)
    const down = !first || (first.bass && !first.mid)
    const list: { tick: number; bass: boolean; fifth: boolean; weight: 0 | 1 | 2; measure: number; pass: number }[] = [
      { tick: sp.tick, bass: true, fifth: false, weight: down ? 0 : 1, measure: first?.measure ?? sp.measure, pass: first?.pass ?? sp.pass },
      ...beats
        .filter((b) => b.tick > sp.tick && b.tick < until)
        .map((b) => ({ tick: b.tick, bass: b.bass, fifth: b.mid, weight: (b.mid ? 1 : b.bass ? 0 : 2) as 0 | 1 | 2, measure: b.measure, pass: b.pass })),
    ]
    list.forEach((b, k) => {
      const next = list[k + 1]?.tick ?? until
      const nextBass = list.slice(k + 1).find((x) => x.bass)?.tick ?? until
      const probe: Played = { line: a.line, pitch: 0, start: b.tick, end: next, due: next, velocity: levelAt(sp.scope, b.tick), id: "", measure: b.measure, pass: b.pass }
      hits.push({ tick: b.tick, end: next, bassEnd: nextBass, until, chord: sp.chord!, bass: b.bass, fifth: b.fifth, weight: b.weight, span: sp, probe })
    })
  })
  // Вилки нотоносця — на пробних нотах ударів (окремо від мелодії: її гучність лишається, як була).
  const byScope = new Map<number, Played[]>()
  for (const h of hits) (byScope.get(h.span.scope) ?? byScope.set(h.span.scope, []).get(h.span.scope)!).push(h.probe)
  for (const [scope, probes] of byScope) applyHairpins(a.hairpins.get(scope) ?? [], probes)
  const out: Played[] = []
  let prev: number[] | undefined
  let last: ChordSymbol | null = null
  let voiced: { bass: number; upper: number[] } | null = null
  let shape: number[] = []
  for (const [i, h] of hits.entries()) {
    if (h.chord !== last) {
      voiced = voiceChord(h.chord, prev)
      prev = voiced.upper
      if (a.strung) shape = guitarShape(h.chord, shape)
      last = h.chord
    }
    const v = voiced!
    const level = h.probe.velocity
    if (a.strung && shape.length) {
      // «Бас — акорд»: на сильній долі сам бас (на середині такту — квінта), далі верхні струни; усе дзвенить, доки
      // акорд не зміниться. Акорд, що живе одну долю, — одразу всіма струнами. Рівний бій на кожну долю гітаристи так не
      // грають, і живий звук у ньому не рятує: «вухо» (tools/sound/ear) дає йому 0,85, а цьому рисункові — 0,99.
      const keys = shapeKeys(shape)
      const follows = hits[i + 1]?.span === h.span && hits[i + 1].weight === 2
      const struck = h.weight === 2 ? keys.slice(1).slice(-4) : follows ? [h.fifth ? shapeFifth(shape, h.chord) : keys[0]] : keys
      const velocity = Math.max(10, Math.min(110, Math.round(level - (h.weight === 0 ? 8 : h.weight === 1 ? 11 : 12) + (a.humanize ? jitter(h.tick) * 2 : 0))))
      for (const { string, fret, key } of struck)
        out.push({ line: a.line, pitch: key, string, fret, start: h.tick, end: Math.max(h.tick + 1, h.end - 1), due: h.end, restAt: h.until, velocity, id: `Zharm-${h.span.id}`, measure: h.probe.measure, pass: h.probe.pass })
      continue
    }
    const jit = (k: number) => (a.humanize ? jitter(h.tick + k * 13) * 2 : 0)
    const msTicks = (ms: number) => Math.round((ms / 1000) * (tempoAt(a.tempos, h.tick) / 60) * PPQ)
    const id = `Zharm-${h.span.id}`
    let k = 0
    if (h.bass) {
      // Бас — основа чи нота після риски; на середині такту — квінта (у тій самій нижній октаві гітари).
      const f = h.fifth && h.chord.bass === h.chord.root ? fifthOf(h.chord) : h.chord.bass
      const bass = h.fifth ? 40 + ((((f - 40) % 12) + 12) % 12) : v.bass
      const vel = Math.max(10, Math.min(110, Math.round(level - (h.weight === 0 ? 6 : 9) + jit(0))))
      out.push({ line: a.line, pitch: bass, start: h.tick, end: Math.max(h.tick + 1, h.bassEnd - 1), due: h.bassEnd, velocity: vel, id, measure: h.probe.measure, pass: h.probe.pass })
      k++
    }
    const up = Math.max(10, Math.min(110, Math.round(level - (h.weight === 0 ? 12 : h.weight === 1 ? 15 : 18))))
    v.upper.forEach((pitch, i) => {
      const start = h.tick + msTicks(9 * (k + i))
      out.push({ line: a.line, pitch, start, end: Math.max(start + 1, h.end - 1), due: h.end, velocity: Math.max(10, Math.round(up - i + jit(i + 1))), id, measure: h.probe.measure, pass: h.probe.pass })
    })
  }
  return out
}

type Hairpin = { form: "<" | ">"; from: number; to: number | null; notes: Played[] }

/** Позначка нотоносця, від якої залежить вилка: її початок (знаком чи словом), кінець, динаміка. */
type HairpinMark =
  | { tick: number; kind: "start" | "word"; form: "<" | ">"; from: number; single?: boolean }
  | { tick: number; kind: "end" }
  | { tick: number; kind: "dyn"; value: number }

/**
 * Вилки нотоносця за часом. marks — позначки (у довільному порядку), notes — усі ноти нотоносця.
 *  • Вилка знаком охоплює ноти від свого початку до події з «!» включно або до початку наступної вилки
 *    включно (нота, на якій сходяться «< >», — вершина).
 *  • Вилки поспіль: друга починає з гучності, до якої дійшла перша; протилежна за напрямом повертає до тієї,
 *    з якої перша почалась. Окрема вилка — на рівень (±18) і назад до рівня динаміки.
 *  • Динаміка всередині вилки — її мета; вилка словом (cresc., dim.) на цій динаміці кінчається.
 *  • Кінець і початок в один мить: коли вилка вже відкрита, кінець — її, а початок — наступної; інакше це
 *    вилка над однією вертикаллю (початок і кінець — на нотах двох голосів). Так само — початок із single
 *    ("<!", ">!"): вилка над однією подією, гучність іде всередині ноти, наступна нота — на своєму рівні.
 *  • Динаміка не в напрямку вилки («>», а далі f чи той самий рівень; «<», а далі p) — не її мета, а новий
 *    рівень із цієї ноти (subito): вилка кінчається перед нею. Раніше затихання з f на кінці звучало
 *    наростанням до f. Другий голос стану, що вступає посеред вилки зі своїм рівнем і своєю вилкою, починає
 *    її заново — з цієї ноти.
 */
function applyHairpins(marks: HairpinMark[], notes: Played[]) {
  type Open = Hairpin & { tick: number; text: boolean }
  type Done = { goal: number; base: number; form: "<" | ">"; end: number }
  const rank = { dyn: 0, start: 1, word: 1, end: 2 }
  const sorted = [...marks].sort((a, b) => a.tick - b.tick || rank[a.kind] - rank[b.kind])
  // Стан — в об'єкті: замикання close міняє його, а звужень типів змінних TypeScript через замикання не веде.
  const state: { open: Open | null; last: Done | null } = { open: null, last: null }
  const inside = (from: number, to: number) => notes.filter((pl) => pl.start >= from && pl.start <= to)
  const close = (tick: number, inclusive: boolean) => {
    const hp = state.open
    if (!hp) return
    hp.notes = inside(hp.tick, inclusive ? tick : tick - 1)
    const goal = finishHairpin(hp)
    state.last = goal === null ? null : { goal, base: hp.from, form: hp.form, end: Math.max(...hp.notes.map((pl) => pl.end)) }
    state.open = null
  }
  for (let i = 0; i < sorted.length; ) {
    let j = i
    while (j < sorted.length && sorted[j].tick === sorted[i].tick) j++
    const group = sorted.slice(i, j)
    const tick = sorted[i].tick
    i = j
    // Кінець раніше за початок — коли є що закривати; інакше це вилка над однією вертикаллю: початок, тоді кінець.
    const wasOpen = !!state.open
    for (const m of group) {
      if (m.kind !== "dyn") continue
      state.last = null
      const hp = state.open
      if (!hp) continue
      if (hp.text) close(tick, false)
      else if (inside(hp.tick, tick - 1).length) {
        if (hp.form === "<" ? m.value > hp.from : m.value < hp.from) hp.to = m.value
        else {
          close(tick, false)
          state.last = null
        }
      }
    }
    const ends = group.some((m) => m.kind === "end")
    if (ends && wasOpen) close(tick, true)
    // Два початки в один мить (вилка над станом і під ним — у двох голосів) — одна вилка: діє перший, знаком.
    const begin = group.find((m) => m.kind === "start") ?? group.find((m) => m.kind === "word")
    for (const m of begin ? [begin] : []) {
      if (m.kind !== "start" && m.kind !== "word") continue
      if (state.open) close(tick, m.kind === "start")
      const prev = state.last
      const chained = m.kind === "start" && !!prev && tick <= prev.end + PPQ / 2
      state.open = { form: m.form, from: chained && prev ? prev.goal : m.from, to: chained && prev && prev.form !== m.form ? prev.base : null, notes: [], tick, text: m.kind === "word" }
      if (m.kind === "start" && m.single) close(tick, true)
    }
    if (ends && !wasOpen) close(tick, true)
  }
  close(Number.MAX_SAFE_INTEGER, true)
}

/**
 * Вилка: гучність нот усередині плавно йде від початкової до наступної
 * динаміки (якщо її поставлено), а без неї — на ±18 (приблизно на рівень).
 */
function finishHairpin(hp: Hairpin): number | null {
  if (!hp.notes.length) return null
  const goal = hp.to ?? hp.from + (hp.form === "<" ? 18 : -18)
  const first = Math.min(...hp.notes.map((pl) => pl.start))
  const last = Math.max(...hp.notes.map((pl) => pl.start))
  // Вилка над одним звуком (затихання на останньому довгому акорді): від ноти до ноти вести нічого. Раніше такий
  // звук просто брався на рівень тихіше (чи гучніше) — поштовхом. Тепер удар лишається, як був, а гучність іде
  // всередині ноти (swells) — у голосів і інструментів, що тягнуть звук; у фортепіано нота згасає сама.
  if (last === first) {
    for (const pl of hp.notes) pl.fade = hp.form
    return null
  }
  for (const pl of hp.notes) {
    const k = last > first ? (pl.start - first) / (last - first) : 1
    pl.velocity = hp.from + (goal - hp.from) * k
  }
  return goal
}

/** Діапазон вигину висоти на каналах струн (RPN 0): легато й слайд до 12 півтонів — без нового щипка. */
const GUITAR_BEND = 12

/**
 * Гітара по струнах (п. 70): ноти партії — по шести каналах-струнах (у кожної свій запис і тембр,
 * GUITAR_STRINGS). Струна — з табулатури (Played.string), для слайду — та, з якої їхали, для легато під
 * лігою — та сама, що в попередньої ноти; решта — акорд за акордом у першій позиції (нижчий звук — на
 * товщу струну). На струні звучить одна нота: наступна глушить попередню, а сусідні струни дзвенять.
 * Hammer-on і pull-off (ліга між різними звуками на одній струні) — стрибок висоти без щипка; слайд —
 * плавний вигин; акорд із трьох і більше звуків — бій: струни по черзі (⊓ — від баса, V — від тонких).
 * Приглушені (P.M.) — окремим каналом зі звуком приглушення.
 */
/**
 * Бій гітари по струнах (п. 70) — параметри, підібрані за живим записом (власник 30.09: «порівняй з
 * еталоном», «Ніч у Гранаді» Шафранського, Д. Теслов; docs/nota/ЗАУВАЖЕННЯ.md).
 */
export const GUITAR_STRUM = {
  /** Мілісекунд на струну: униз / угору (у еталона весь акорд — 0–16 мс). */
  down: 3,
  up: 2.5,
  /** Наскільки сильніше за записане б'ють акорди (0 — як записано). */
  boost: 0,
  /** Шум нігтя по струнах: 0 — без нього (синтезований шум звучав шипінням — власник: «жахливо»). */
  nail: 0,
  /** Дріб расгеадо (коротка хвиляста лінія): мс між ударами (0 — просто удар), скільки ударів, сила першого. */
  rollGap: 35,
  rollStrokes: 4,
  rollVel: 0.45,
  /** Суцільне расгеадо на коротких акордах бою (іспанська манера): мс між дрібними ударами, їх сила (частка). */
  tremolo: 55,
  tremoloVel: 0.5,
  /**
   * Удари бою не глушать попередній звук струни (1) — накладаються; 0 — попередній згасає за 0,6 с (відпускання
   * запису). Накладання збирало до 350 голосів (межа синтезатора — телефон не витягне), відпускання — 72.
   */
  overlap: 0,
  /** Бас великим пальцем (окрема нота на 5–6-й струні): наскільки сильніше за записане. */
  thumb: 30,
}

type MsTicks = (tick: number, ms: number) => number

/** Удари партії гітари (ноти, що почались майже разом — до 30 мс) і струна кожної ноти (1 — найтонша). list — за часом. */
function layStrings(list: Played[], open: number[], msTicks: MsTicks): { groups: Played[][]; stringOf: Map<Played, number> } {
  const openOf = (s: number) => open[s - 1]
  const firstPos = (pitch: number) => {
    for (let s = 1; s <= 6; s++) if (pitch >= openOf(s)) return s
    return 6
  }
  const playable = (s: number, pitch: number) => pitch >= openOf(s) && pitch - openOf(s) <= 15
  // Записи кожної струни — від відкритої до 18-го ладу (шоста — донизу, перша — угору на всю клавіатуру):
  // струна з табулатури, на якій цієї висоти не записано (інший строй, високий лад), мовчала б.
  const sampled = (s: number, pitch: number) => pitch >= (s === 6 ? 21 : openOf(s)) && pitch <= (s === 1 ? 108 : openOf(s) + 18)
  // Акорди: ноти, що почались майже разом (до 30 мс).
  const groups: Played[][] = []
  for (const n of list) {
    const g = groups[groups.length - 1]
    if (g && n.start - g[0].start <= msTicks(n.start, 30)) g.push(n)
    else groups.push([n])
  }
  const stringOf = new Map<Played, number>()
  let prev: Played | null = null
  for (const g of groups) {
    const used = new Set<number>()
    for (const n of g) if (n.string && !sampled(n.string, n.pitch)) n.string = undefined
    for (const n of g) if (n.string) used.add(n.string)
    for (const n of [...g].sort((a, b) => a.pitch - b.pitch)) {
      let s = n.string ?? (n.slideFrom ? stringOf.get(n.slideFrom) : n.hopoFrom ? stringOf.get(n.hopoFrom) : undefined)
      // Легато під лігою (одноголосся): на струні попередньої ноти, якщо дотягнеться.
      if (!s && g.length === 1 && n.slur === "in" && prev?.slur && stringOf.has(prev) && Math.abs(n.pitch - prev.pitch) <= 5 && playable(stringOf.get(prev)!, n.pitch)) s = stringOf.get(prev)
      if (!s) {
        s = firstPos(n.pitch)
        while (s < 6 && (used.has(s) || !playable(s, n.pitch))) s++
        if (used.has(s)) s = firstPos(n.pitch)
      }
      used.add(s)
      stringOf.set(n, s)
    }
    prev = g[g.length - 1]
  }
  return { groups, stringOf }
}

/** Чи б'є рука цей акорд угору: як написано (⊓, V), інакше — за сіткою бою; расгеадо — униз. */
const strumsUp = (g: Played[]): boolean => !g.some((n) => n.rasg) && (g.some((n) => n.strum === "up") || (!g.some((n) => n.strum === "down") && g.every((n) => n.onGrid === false)))

/**
 * Доки струна дзвенить після щипка (гітара не глушить ноту сама, як клавішні): відкрита — до наступного
 * щипка тієї ж струни чи паузи в голосі (до 3 с довше за записане); притиснута — доки рука тримає лад:
 * до першої ноти, для якої рука мусить відійти (лад далі ніж на 3 від цього), до щипка тієї ж струни,
 * паузи в голосі — до 1,5 с довше за записане. Стакато й приглушене — як записано.
 */
function ringOf(list: Played[], stringOf: Map<Played, number>, msTicks: MsTicks): (n: Played) => number {
  const byStart = [...list].sort((a, b) => a.start - b.start)
  return (n) => {
    if (n.damped || n.muted || n.fret === undefined) return n.end
    let cut = n.end + msTicks(n.end, n.fret === 0 ? 3000 : 1500)
    if (n.restAt !== undefined) cut = Math.min(cut, Math.max(n.end, n.restAt))
    const s = stringOf.get(n)
    let lo = 0
    let hi = byStart.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (byStart[mid].start <= n.start) lo = mid + 1
      else hi = mid
    }
    for (let i = lo; i < byStart.length; i++) {
      const m = byStart[i]
      if (m.start >= cut) break
      if (stringOf.get(m) === s) {
        cut = m.start
        break
      }
      if (n.fret > 0 && m.fret !== undefined && m.fret > 0 && Math.abs(m.fret - n.fret) > 3) {
        cut = m.start
        break
      }
    }
    return Math.max(n.end, cut)
  }
}

function guitarTracks(
  line: SoundLine,
  own: Played[],
  cfg: { open: number[]; strings: number; muted: number; mutedStrings?: number; harmonicStrings?: number },
  pan: number,
  msTicks: MsTicks,
  ported = false,
  volume = 100,
  /** Тік, до якого рядок грають ще й живі ноти (guitarLive): секвенсор має дійти до нього. */
  liveEnd = 0,
): number[][] {
  const chans = line.stringChannels!
  const program = line.program
  const list = own.filter((n) => !n.glissRun).sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const { groups, stringOf } = layStrings(list, cfg.open, msTicks)
  /** Додаткові удари дробу расгеадо (ті самі струни) і удари нігтя (шум) — тік, клавіша, сила. */
  const extra: Played[] = []
  const nails: { tick: number; key: number; velocity: number }[] = []
  for (const g of groups) {
    // Бій: акорд із трьох і більше звуків, узятих разом (не арпеджіо), — струни по черзі, майже разом
    // (GUITAR_STRUM: мс на струну). Напрям — як б'є гітарист: на сітці бою (toMidi strumGrid: вісімки — чверть,
    // шістнадцяті — восьма) — униз (від баса), між ними — угору (від тонких); ⊓/V — як написано. Угору пальці чіпляють передусім тонкі струни: басові тихше.
    // Расгеадо (коротка хвиляста лінія) — дріб ударів; суцільне расгеадо — дрібні удари на всю тривалість.
    if (g.length >= 3 && g.every((n) => n.start === g[0].start)) {
      const cfg2 = GUITAR_STRUM
      const t0 = g[0].start
      const up = strumsUp(g)
      const orderOf = (dirUp: boolean) => [...g].sort((a, b) => (dirUp ? stringOf.get(a)! - stringOf.get(b)! : stringOf.get(b)! - stringOf.get(a)!))
      const order = orderOf(up)
      const stepOf = (dirUp: boolean) => msTicks(t0, dirUp ? cfg2.up : cfg2.down)
      const loud = (v: number) => Math.max(1, Math.min(127, v + cfg2.boost))
      const top = Math.max(...g.map((n) => n.velocity))
      /**
       * Ще один удар по всіх струнах акорду (дріб, суцільне расгеадо): копії нот на тих самих струнах. Останній
       * удар (ring) не глушиться: акорд дзвенить далі, як у живій грі (у еталона — і під басом наступного такту).
       */
      const stroke = (at: number, until: number, dirUp: boolean, scale: number, ring = false) => {
        const st = stepOf(dirUp)
        orderOf(dirUp).forEach((n, i) => {
          const copy: Played = { ...n, start: at + i * st, end: Math.max(at + i * st + 1, until), due: until, velocity: Math.max(1, Math.round(loud(n.velocity) * scale - (dirUp && i >= 3 ? 10 * (i - 2) : 0))), rasg: false, damped: ring ? n.damped : true, fret: n.fret }
          extra.push(copy)
          stringOf.set(copy, stringOf.get(n)!)
        })
        if (cfg2.nail) nails.push({ tick: at, key: dirUp ? 2 : 1, velocity: Math.round(loud(top) * scale * cfg2.nail) })
      }
      let from = t0
      if (g.some((n) => n.rasg) && cfg2.rollGap > 0) {
        // Дріб: перші удари — тихіші, останній — повний; звук акорду тягнеться від останнього.
        const gap = msTicks(t0, cfg2.rollGap)
        for (let k = 0; k < cfg2.rollStrokes - 1; k++) stroke(t0 + k * gap, t0 + (k + 1) * gap + msTicks(t0, cfg2.overlap), false, cfg2.rollVel + ((1 - cfg2.rollVel) * k) / Math.max(1, cfg2.rollStrokes - 1))
        from = t0 + (cfg2.rollStrokes - 1) * gap
      }
      const st = stepOf(up)
      order.forEach((n, i) => {
        n.start = from + i * st
        n.end = Math.max(n.end, n.start + 1)
        n.velocity = loud(n.velocity)
        if (up && i >= 3) n.velocity = Math.max(1, n.velocity - 10 * (i - 2))
      })
      if (cfg2.nail) nails.push({ tick: from, key: up ? 2 : 1, velocity: Math.round(loud(top) * cfg2.nail) })
      // Суцільне расгеадо: короткий акорд у бою в іспанській манері — дрібні удари (униз-угору) до наступного.
      if (cfg2.tremolo > 0 && g.some((n) => n.rasgCtx) && g[0].due - t0 <= msTicks(t0, 320)) {
        const gap = msTicks(t0, cfg2.tremolo)
        let k = 1
        for (let at = from + gap; at < g[0].due - gap * 0.5; at += gap, k++) stroke(at, at + gap + msTicks(t0, cfg2.overlap), k % 2 === 1 ? !up : up, cfg2.tremoloVel, at + gap >= g[0].due - gap * 0.5)
      }
    }
    // Бас великим пальцем: окрема нота на 5–6-й струні — гучніше (у еталона бас лише на 3 дБ тихший за акорд
    // бою, у нас був на 12: GUITAR_STRUM.thumb).
    if (g.length === 1 && (stringOf.get(g[0]) ?? 0) >= 5) g[0].velocity = Math.min(127, g[0].velocity + GUITAR_STRUM.thumb)
  }
  list.push(...extra)
  list.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  // full — номер каналу з портом (порт = full / 16); у байтах подій — full % 16. Є порти в файлі — кожна доріжка
  // називає свій (і нульовий теж: неназвана доріжка дістає найменший названий порт).
  const setup = (evs: MidiEv[], full: number, bank: number, label: string) => {
    const ch = full & 15
    if (ported) evs.push({ tick: 0, order: -1, bytes: meta(0x21, [full >> 4]) })
    evs.push({ tick: 0, order: 0, bytes: meta(0x03, textBytes(label)) })
    evs.push({ tick: 0, order: 1, bytes: [0xb0 | ch, 0, bank] })
    evs.push({ tick: 0, order: 1, bytes: [0xc0 | ch, baseProgram(program) & 0x7f] })
    evs.push({ tick: 0, order: 2, bytes: [0xb0 | ch, 7, volume] })
    evs.push({ tick: 0, order: 3, bytes: [0xb0 | ch, 10, pan] })
    evs.push({ tick: 0, order: 4, bytes: [0xb0 | ch, 91, 48] })
    // Діапазон вигину висоти — 12 півтонів (RPN 0).
    evs.push({ tick: 0, order: 4, bytes: [0xb0 | ch, 101, 0] }, { tick: 0, order: 4, bytes: [0xb0 | ch, 100, 0] })
    evs.push({ tick: 0, order: 4, bytes: [0xb0 | ch, 6, GUITAR_BEND] }, { tick: 0, order: 4, bytes: [0xb0 | ch, 38, 0] })
    evs.push({ tick: 0, order: 4, bytes: [0xb0 | ch, 101, 127] }, { tick: 0, order: 4, bytes: [0xb0 | ch, 100, 127] })
  }
  const bendBytes = (ch: number, semis: number) => {
    const v = Math.max(0, Math.min(16383, Math.round(8192 + (semis / GUITAR_BEND) * 8191)))
    return [0xe0 | ch, v & 0x7f, (v >> 7) & 0x7f]
  }
  const ringUntil = ringOf(list, stringOf, msTicks)
  const tracks: number[][] = []
  const mutedEvs: MidiEv[] = []
  const mutedNotes: Played[] = []
  const mutedCh = (line.mutedChannel ?? 0) & 15
  // Приглушена долонею нота звучить до наступного приглушеного удару (але не довше ніж 250 мс після записаного
  // кінця): долоня лежить на струнах, і гасить звук вона, а не відпускання ноти. Досі нота кінчалась на записаній
  // довжині — у рифі восьмими перед кожним ударом звук провалювався на 13–17 дБ; у живого перевантаженого рифу з
  // приглушенням між ударами лише −6…−8 дБ («Distorted guitar palm mute rythm», Commons). Скільки звучати — вирішує
  // згасання самого пресета приглушення (чиста гітара стихає за чверть секунди, перевантажена тягне).
  const allMuted = list.filter((n) => n.muted).sort((a, b) => a.start - b.start)
  const mutedOff = (n: Played): number => {
    if (n.dead) return n.start + Math.max(1, msTicks(n.start, 70))
    let lo = 0
    let hi = allMuted.length
    const from = n.start + msTicks(n.start, 30)
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (allMuted[mid].start <= from) lo = mid + 1
      else hi = mid
    }
    const next = lo < allMuted.length ? allMuted[lo].start : Infinity
    return Math.max(n.start + 1, n.end, Math.min(next, n.end + msTicks(n.end, 250)))
  }
  for (let s = 1; s <= 6; s++) {
    const ch = chans[s - 1] & 15
    const evs: MidiEv[] = []
    setup(evs, chans[s - 1], cfg.strings + s, s === 1 ? line.label : `${line.label} — струна ${s}`)
    const onString = list.filter((n) => stringOf.get(n) === s).sort((a, b) => a.start - b.start)
    // Звучне: нота, що щипнули (pluck), і та, до якої дійшли легато/слайдом (cur).
    let pluck: Played | null = null
    let cur: Played | null = null
    let bent = 0
    let offAt = 0
    const release = () => {
      if (!pluck) return
      evs.push({ tick: Math.max(pluck.start + 1, offAt), order: 5, bytes: [0x80 | ch, pluck.pitch & 0x7f, 0] })
      pluck = null
      cur = null
    }
    /** Підтяжка й вібрато ноти — навколо base (півтони від щипнутої); повертає, де висота наприкінці. */
    const shaped = (n: Played, base: number): number => {
      if (!n.gbend && !n.vib && !n.bend) return base
      const pts = bendShape(n, msTicks)
      for (const pt of pts) evs.push({ tick: pt.tick, order: pt.tick === n.start ? 7 : 6, bytes: bendBytes(ch, base + pt.semis) })
      return base + pts[pts.length - 1].semis
    }
    // Пресет каналу струни зараз — звичайний (банк strings + s), приглушення долонею (mutedStrings + s) чи флажолет
    // (harmonicStrings + s): перемикається перед нотою, коли їй потрібен інший.
    let bankNow = cfg.strings + s
    const use = (tick: number, bank: number) => {
      if (bank === bankNow) return
      evs.push({ tick, order: 8, bytes: [0xb0 | ch, 0, bank] }, { tick, order: 9, bytes: [0xc0 | ch, baseProgram(program) & 0x7f] })
      bankNow = bank
    }
    for (let i = 0; i < onString.length; i++) {
      const n = onString[i]
      if (n.lyric) evs.push({ tick: n.start, order: 5, bytes: meta(0x05, textBytes(n.lyric.replace(/[-_\u2010]$/, ""))) })
      if (n.muted) {
        // Приглушена нота глушить струну.
        if (pluck && offAt > n.start) offAt = n.start
        release()
        if (cfg.mutedStrings === undefined) {
          // У банку приглушення не по струнах — окремим каналом (один пресет на всі струни).
          mutedNotes.push(n)
          continue
        }
        // Приглушення ЗАПИСАНЕ на кожному ладу кожної струни: нота звучить на каналі своєї струни пресетом
        // приглушення (на струні одна нота за раз — пресет каналу міняється між нотами, звук попередньої дозвучує).
        use(n.start, cfg.mutedStrings + s)
        if (bent !== 0) {
          evs.push({ tick: n.start, order: 7, bytes: bendBytes(ch, 0) })
          bent = 0
        }
        const nextSame = onString[i + 1]?.start ?? Infinity
        const off = Math.min(mutedOff(n), Math.max(n.start + 1, nextSame))
        evs.push({ tick: n.start, order: 10, bytes: [0x90 | ch, n.pitch & 0x7f, Math.max(1, Math.min(127, Math.round(n.velocity)))] })
        evs.push({ tick: off, order: 5, bytes: [0x80 | ch, n.pitch & 0x7f, 0] })
        offAt = off
        continue
      }
      const sounding = pluck && offAt > n.start - msTicks(n.start, 40)
      // Слайд: палець не відпускає струну — «повітря» перед наступною нотою тут немає.
      const legato = !!cur && !!pluck && (n.slideFrom === cur || n.hopoFrom === cur || (!!sounding && n.slur === "in" && !!cur.slur && n.pitch !== cur.pitch))
      if (legato && pluck && Math.abs(n.pitch - pluck.pitch) <= GUITAR_BEND) {
        const target = n.pitch - pluck.pitch
        if (n.slideFrom === cur) {
          // Слайд: плавно за ~120 мс (не довше половини попередньої ноти), кінець — на цій ноті.
          const span = Math.min(msTicks(n.start, 120), Math.max(1, Math.round((n.start - cur!.start) / 2)))
          const steps = 8
          for (let i = 1; i <= steps; i++) evs.push({ tick: n.start - span + Math.round((span * i) / steps), order: 6, bytes: bendBytes(ch, bent + ((target - bent) * i) / steps) })
        } else evs.push({ tick: n.start, order: 6, bytes: bendBytes(ch, target) })
        bent = shaped(n, target)
        cur = n
        offAt = Math.max(offAt, ringUntil(n))
        continue
      }
      // Новий щипок: попередня нота на цій струні замовкає. У суцільному бої (та сама висота, дрібні удари)
      // — не глушимо: новий удар звучить поверх, як жива струна, яку б'ють знову (overlap).
      const blend = GUITAR_STRUM.overlap > 0 && !!pluck && pluck.pitch === n.pitch && (n.damped === true || pluck.damped === true)
      if (!blend) {
        if (pluck && offAt > n.start) offAt = n.start
        release()
      }
      if (bent !== 0) {
        evs.push({ tick: n.start, order: 7, bytes: bendBytes(ch, 0) })
        bent = 0
      }
      // Флажолет — записом флажолета цієї струни, коли він є в банку (інакше — звичайною нотою, лише тихіше).
      use(n.start, n.harm && cfg.harmonicStrings !== undefined ? cfg.harmonicStrings + s : cfg.strings + s)
      const v = Math.max(1, Math.min(127, Math.round(n.velocity)))
      evs.push({ tick: n.start, order: 10, bytes: [0x90 | ch, n.pitch & 0x7f, v] })
      pluck = n
      cur = n
      offAt = blend ? Math.max(offAt, ringUntil(n)) : ringUntil(n)
      bent = shaped(n, 0)
    }
    release()
    if (bent !== 0) evs.push({ tick: offAt + 1, order: 7, bytes: bendBytes(ch, 0) })
    if (s === 1 && liveEnd > 0) evs.push({ tick: liveEnd, order: 9, bytes: [0xb0 | ch, 7, volume] })
    tracks.push(trackChunk(evs))
  }
  mutedNotes.sort((a, b) => a.start - b.start)
  mutedNotes.forEach((n) => {
    const off = mutedOff(n)
    const v = Math.max(1, Math.min(127, Math.round(n.velocity)))
    mutedEvs.push({ tick: n.start, order: 10, bytes: [0x90 | mutedCh, n.pitch & 0x7f, v] })
    mutedEvs.push({ tick: off, order: 5, bytes: [0x80 | mutedCh, n.pitch & 0x7f, 0] })
  })
  // Шум нігтя по струнах (бій) — на каналі приглушених, клавіші 1–3 (банк гітари: guitar_strings.mjs --nail).
  if (line.mutedChannel !== undefined)
    for (const nl of nails) {
      mutedEvs.push({ tick: nl.tick, order: 10, bytes: [0x90 | mutedCh, nl.key, Math.max(1, Math.min(127, nl.velocity))] })
      mutedEvs.push({ tick: nl.tick + msTicks(nl.tick, 80), order: 5, bytes: [0x80 | mutedCh, nl.key, 0] })
    }
  if (mutedEvs.length && line.mutedChannel !== undefined) {
    const evs: MidiEv[] = []
    setup(evs, line.mutedChannel, cfg.muted, `${line.label} — приглушено`)
    evs.push(...mutedEvs)
    tracks.push(trackChunk(evs))
  }
  return tracks
}

/**
 * Гітара живими нотами (lib/nota/live/pluck.ts): ноти кожної струни — рушієві, що складає їх зі справжніх ударів живих
 * гітаристів. Розбіжність струн у бої, силу баса й тонких струн, шум нігтя вже зіграно в записах, тож тут, на відміну
 * від guitarTracks, їх не додаємо: лише яка струна, коли, доки дзвенить і як узято — щипком, лівою рукою, ударом угору,
 * з підтяжкою. Приглушені, «мертві», флажолети й ноти поза записаними лишаються банку (rest); струну вони глушать.
 */
function guitarLive(own: Played[], program: number, msTicks: MsTicks, toSec: (tick: number) => number): { voices: PluckTarget[][]; rest: Played[]; end: number } {
  const inBank = (n: Played): boolean => !!(n.muted || n.dead || n.harm) || !liveCovers(program, n.pitch)
  // Копії: миті й сили нот партитури (підсвічування, банк) лишаються, як були.
  const copies = new Map(own.filter((n) => !n.glissRun).map((n) => [n, { ...n }]))
  for (const c of copies.values()) {
    if (c.slideFrom) c.slideFrom = copies.get(c.slideFrom)
    if (c.hopoFrom) c.hopoFrom = copies.get(c.hopoFrom)
  }
  const list = [...copies.values()].sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const { groups, stringOf } = layStrings(list, GUITAR_OPEN, msTicks)
  for (const n of list) if (n.fret === undefined || n.string !== stringOf.get(n)) n.fret = Math.max(0, n.pitch - GUITAR_OPEN[stringOf.get(n)! - 1])
  const up = new Map<Played, boolean>()
  const extra: Played[] = []
  for (const g of groups) {
    // Струни одного удару — однією миттю: як вони розходяться, вирішує справжній удар.
    const t0 = g[0].start
    for (const n of g) n.start = t0
    if (g.length < 3) continue
    const way = strumsUp(g)
    const stroke = (at: number, until: number, dirUp: boolean, scale: number, ring = false) => {
      for (const n of g) {
        const copy: Played = { ...n, start: at, end: Math.max(at + 1, until), due: until, velocity: Math.max(1, Math.round(n.velocity * scale)), damped: ring ? n.damped : true, slideFrom: undefined, hopoFrom: undefined }
        extra.push(copy)
        stringOf.set(copy, stringOf.get(n)!)
        up.set(copy, dirUp)
      }
    }
    if (g.some((n) => n.rasg) && GUITAR_STRUM.rollGap > 0) {
      const gap = msTicks(t0, GUITAR_STRUM.rollGap)
      const k = GUITAR_STRUM.rollStrokes - 1
      for (let i = 0; i < k; i++) stroke(t0 + i * gap, t0 + (i + 1) * gap, false, GUITAR_STRUM.rollVel + ((1 - GUITAR_STRUM.rollVel) * i) / Math.max(1, k))
      for (const n of g) n.start = Math.min(n.end - 1, t0 + k * gap)
    }
    if (GUITAR_STRUM.tremolo > 0 && g.some((n) => n.rasgCtx) && g[0].due - t0 <= msTicks(t0, 320)) {
      const gap = msTicks(t0, GUITAR_STRUM.tremolo)
      let k = 1
      for (let at = g[0].start + gap; at < g[0].due - gap * 0.5; at += gap, k++) stroke(at, at + gap, k % 2 === 1 ? !way : way, GUITAR_STRUM.tremoloVel, at + gap >= g[0].due - gap * 0.5)
    }
    for (const n of g) up.set(n, way)
  }
  list.push(...extra)
  list.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const ringUntil = ringOf(list, stringOf, msTicks)
  const voices: PluckTarget[][] = GUITAR_OPEN.map(() => [])
  let end = 0
  for (let s = 1; s <= 6; s++) {
    let sounding: { q: PluckTarget; n: Played } | null = null
    let cur: Played | null = null
    /** Де висота зараз (півтони від щипнутої) і доки дзвенить струна. */
    let bent = 0
    let offAt = 0
    const stop = (at: number) => {
      if (!sounding) return
      const off = Math.max(sounding.n.start + 1, Math.min(offAt, at))
      sounding.q.d = Math.max(0.03, toSec(off) - sounding.q.t)
      voices[6 - s].push(sounding.q)
      end = Math.max(end, off)
      sounding = null
      cur = null
    }
    const bendTo = (q: PluckTarget, tick: number, semis: number) => {
      const x = Math.max(0, toSec(tick) - q.t)
      const list = (q.bend ??= x > 0 ? [[0, 0]] : [])
      // стале — двома точками, а не низкою однакових
      if (list.length > 1 && list[list.length - 1][1] === semis && list[list.length - 2][1] === semis) list[list.length - 1][0] = x
      else list.push([x, semis])
    }
    const shaped = (q: PluckTarget, n: Played, base: number): number => {
      if (!n.gbend && !n.bend) return base
      const pts = bendShape({ ...n, vib: false }, msTicks)
      for (const pt of pts) bendTo(q, pt.tick, base + pt.semis)
      return base + pts[pts.length - 1].semis
    }
    for (const n of list) {
      if (stringOf.get(n) !== s) continue
      if (inBank(n)) {
        stop(n.start)
        continue
      }
      const at: { q: PluckTarget; n: Played } | null = sounding
      const from: Played | null = cur
      const slide = !!from && n.slideFrom === from
      const legato = !!at && !!from && (slide || n.hopoFrom === from || (offAt > n.start - msTicks(n.start, 40) && n.slur === "in" && !!from.slur && n.pitch !== from.pitch))
      if (at && from && slide && Math.abs(n.pitch - at.n.pitch) <= GUITAR_BEND) {
        // Слайд: палець їде струною, що вже звучить, — та сама нота запису з ходом висоти.
        const to = n.pitch - at.n.pitch
        bendTo(at.q, n.start - Math.min(msTicks(n.start, 120), Math.max(1, Math.round((n.start - from.start) / 2))), bent)
        bendTo(at.q, n.start, to)
        bent = shaped(at.q, n, to)
        cur = n
        offAt = Math.max(offAt, ringUntil(n))
        continue
      }
      stop(n.start)
      const way = up.get(n)
      const q: PluckTarget = { t: toSec(n.start), d: 0, p: n.pitch, v: n.velocity, ...(legato ? { soft: true } : {}), ...(way === undefined ? {} : { up: way }), ...(n.vib ? { vib: true } : {}) }
      sounding = { q, n }
      cur = n
      offAt = ringUntil(n)
      bent = shaped(q, n, 0)
    }
    stop(Infinity)
  }
  const rest: Played[] = []
  for (const [n, c] of copies) {
    if (!inBank(n)) continue
    n.string ??= stringOf.get(c)
    rest.push(n)
  }
  return { voices, rest, end }
}

function tempoAt(tempos: { tick: number; qpm: number }[], tick: number): number {
  let q = tempos[0]?.qpm ?? 96
  for (const t of tempos) if (t.tick <= tick) q = t.qpm
  return q
}

/** Темп на тіку — те саме, що tempoAt, для готового списку (за зростанням; далі не змінюється): швидко (див. finder). */
function tempoReader(tempos: { tick: number; qpm: number }[]): (tick: number) => number {
  const at = finder(tempos)
  return (tick) => tempos[at(tick)]?.qpm ?? 96
}

function dedupeTempos(tempos: { tick: number; qpm: number }[]) {
  const out: { tick: number; qpm: number }[] = []
  for (const t of tempos) {
    const last = out[out.length - 1]
    if (last && last.tick === t.tick) last.qpm = t.qpm
    else out.push({ ...t })
  }
  return out
}

/** Тік → секунди з урахуванням змін темпу. */
function secondsFor(tempos: { tick: number; qpm: number }[]): (tick: number) => number {
  const list = dedupeTempos([...tempos].sort((a, b) => a.tick - b.tick))
  const starts: number[] = []
  let sec = 0
  for (let i = 0; i < list.length; i++) {
    starts.push(sec)
    const next = list[i + 1]
    if (next) sec += ((next.tick - list[i].tick) / PPQ) * (60 / list[i].qpm)
  }
  const at = finder(list)
  return (tick: number) => {
    const i = at(tick)
    return starts[i] + ((tick - list[i].tick) / PPQ) * (60 / list[i].qpm)
  }
}

/**
 * Місце в списку миттєвостей (за зростанням тіків), що діє на тіку: остання, не пізніша за нього, а раніше за всі — перша.
 * Двійковим пошуком: «виконавець» ставить темп кілька разів на такт, і перебір списку на кожну ноту партитури на 34
 * партії забирав половину всього розрахунку гри (28.12).
 */
function finder(list: { tick: number }[]): (tick: number) => number {
  return (tick) => {
    let lo = 0
    let hi = list.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (list[mid].tick <= tick) lo = mid + 1
      else hi = mid
    }
    return Math.max(0, lo - 1)
  }
}
