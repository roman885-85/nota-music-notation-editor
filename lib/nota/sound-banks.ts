/**
 * Звучання синтезатора: основний банк (усі інструменти General MIDI) і поверх нього — банки записів справжніх
 * інструментів, лише тих, що є в нотах. Один порядок для гри (lib/songbook-synth.ts) і для звуку у файл
 * (lib/nota/audio-export.ts): файл звучить рівно так, як гра.
 *
 * Сервер дає файли шматками (сайт) — з кожного банку береться лише те, що прозвучить (bank-part.ts): пісні вистачає
 * 4–5 МБ замість сотні. Не дає (програма читає файли з диска) — банки беруться цілими.
 */
import { openBank, presetsOf, standIn, type PartBank, type SoundNotes } from "./bank-part"

/** Банк інструмента: файл і зсув банку (попередні записи — той самий файл старої версії під іншим номером банку). */
export type BankFile = {
  url: string
  bank?: number
  /** Без цього файла все грає (механіка клавішних, instruments.ts LineChannel.optional): не завантажився — не помилка. */
  optional?: boolean
}

/** Хід завантаження: байтів уже є, байтів усього. */
export type Progress = (loaded: number, total: number) => void

/** soon — людина чекає на цей звук (проба інструмента): качати поза чергою. */
export type LoadOptions = { onProgress?: Progress; soon?: boolean }

/** Під цим ім'ям у синтезаторі — основний банк. */
export const MAIN = "main"

type Entry = {
  file: BankFile
  /** Весь банк уже в синтезаторі. */
  whole: boolean
  /** Банк шматками і яка його версія зараз у синтезаторі (0 — ще ніяка). */
  part: PartBank | null
  version: number
  /** Його пресети — під тими номерами банків, що в синтезаторі. */
  presets: ReadonlySet<string>
  failed: boolean
  /** Черга в синтезатор. */
  job: Promise<void>
}

const idOf = (f: BankFile): string => (f.bank ? `${f.url}@${f.bank}` : f.url)

/** Номер пресета зі зсувом банку; ударні (банк 128) не зсуваються — так робить і синтезатор. */
function shifted(preset: string, by: number): string {
  if (!by || preset.startsWith("128:")) return preset
  const at = preset.indexOf(":")
  return `${Number(preset.slice(0, at)) + by}${preset.slice(at)}`
}

/** Ноти в номерах самого файла: зсув банку знято. */
const inFile = (notes: SoundNotes, bank = 0): SoundNotes => (bank ? new Map([...notes].map(([k, v]) => [shifted(k, -bank), v])) : notes)

/** Хід докачування кількох банків разом. */
class Meter {
  private total = 0
  private loaded = 0
  private readonly tell?: Progress
  readonly soon: boolean
  constructor(tell?: Progress, soon = false) {
    this.tell = tell
    this.soon = soon
  }
  expect(bytes: number): void {
    this.total += bytes
  }
  readonly got = (bytes: number): void => {
    this.loaded += bytes
    if (this.total > 0) this.tell?.(Math.min(this.loaded, this.total), this.total)
  }
}

async function wholeFile(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return res.arrayBuffer()
}

export class SoundBanks {
  private readonly own = new Map<string, Entry>()
  /** Основний банк: адреса ("" — ще ніякого); весь чи лише потрібні записи (тоді — яка версія в синтезаторі). */
  main = ""
  mainWhole = false
  private mainVersion = 0
  /** Пресети, які з основного банку вже просили (коли він не весь). */
  private readonly mainHas = new Set<string>()
  private mainJob: Promise<unknown> = Promise.resolve()
  private readonly put: (bytes: ArrayBuffer, id: string, bank: number) => Promise<void>

  /** put — додати банк у синтезатор (те саме ім'я — замінити): банки інструментів — попереду основного. */
  constructor(put: (bytes: ArrayBuffer, id: string, bank: number) => Promise<void>) {
    this.put = put
  }

  /**
   * Усе, що потрібне нотам: банки інструментів (files) і основний банк — перший із mains, який є; у нього — лише те,
   * чого в інструментів немає.
   */
  async load(mains: readonly string[], files: readonly BankFile[], notes: () => SoundNotes, { onProgress, soon }: LoadOptions = {}): Promise<void> {
    const meter = new Meter(onProgress, soon)
    const opening = this.inTurn(() => this.openMain(mains))
    opening.catch(() => {})
    await this.instruments(files, notes, meter)
    const main = await opening
    if (!main) return
    const asked = notes()
    const full = this.withStandIns(asked, main.bank)
    if (full !== asked) await this.instruments(files, () => full, meter)
    await this.inTurn(() => this.fillMain(main, full, meter))
    for (const k of asked.keys()) if (!full.has(k)) this.mainHas.add(k)
  }

  /**
   * Пресета немає ні серед інструментів, ні в основному банку (у MIDI з мережі трапляється: труба, а банк пісенника її не
   * має; «банк 121» із файлів GM2) — синтезатор сам візьме схожий. Тож його ноти — ноти того схожого: їх і докачуємо.
   */
  private withStandIns(notes: SoundNotes, main: PartBank): SoundNotes {
    const keys = new Set([...[...this.own.values()].flatMap((b) => [...b.presets]), ...main.keys])
    const lost = [...notes].filter(([k]) => !keys.has(k))
    if (!lost.length) return notes
    const full: SoundNotes = new Map(notes)
    for (const [k, own] of lost) {
      const other = standIn(keys, k)!
      full.delete(k)
      full.set(other, new Set([...(full.get(other) ?? []), ...own]))
    }
    return full
  }

  /** Банки інструментів; без notes — цілими. Не завантажився — цей інструмент грає основний банк, наступного разу — знову. */
  async instruments(files: readonly BankFile[], notes: (() => SoundNotes) | null, meter = new Meter()): Promise<void> {
    const todo = new Map(files.map((f) => [idOf(f), f]))
    // Банк, що вже в синтезаторі, грає свої пресети в усіх нотах — і тих, що прийшли з іншим переліком.
    if (notes) for (const [id, b] of this.own) if (b.part && !todo.has(id) && [...notes().keys()].some((k) => b.presets.has(k))) todo.set(id, b.file)
    const tables: Promise<unknown>[] = []
    // Чекаємо лише на свої банки: проба інструмента не має чекати, поки докачається вся партитура.
    const jobs: Promise<void>[] = []
    for (const [id, file] of todo) {
      let b = this.own.get(id)
      if (!b) this.own.set(id, (b = { file, whole: false, part: null, version: 0, presets: new Set(), failed: false, job: Promise.resolve() }))
      if (b.whole) continue
      const open = notes ? openBank(file.url) : wholeFile(file.url)
      tables.push(open.catch(() => {}))
      jobs.push(this.bring(id, b, open, notes, tables, meter))
    }
    await Promise.all(jobs)
  }

  /**
   * Качати той самий банк можуть кілька разом (вся партитура й проба інструмента) — кожен своє, не чекаючи на іншого; у
   * синтезатор банк стає по черзі.
   */
  private async bring(id: string, b: Entry, open: Promise<PartBank | ArrayBuffer>, notes: (() => SoundNotes) | null, tables: Promise<unknown>[], meter: Meter): Promise<void> {
    const { bank = 0 } = b.file
    const inTurn = (job: () => Promise<void>): Promise<void> => {
      const p = b.job.catch(() => {}).then(job)
      b.job = p
      return p
    }
    try {
      const got = await open
      if (got instanceof ArrayBuffer) {
        await inTurn(async () => {
          if (b.whole) return
          const presets = presetsOf(got)
          await this.put(got, id, bank)
          b.whole = true
          b.presets = new Set(presets.map((k) => shifted(k, bank)))
        })
      } else {
        const own = inFile(notes!(), bank)
        // Смужка завантаження має знати все наперед — спершу таблиці всіх банків.
        await Promise.all(tables)
        meter.expect(got.missing(own))
        await got.load(own, { onBytes: meter.got, soon: meter.soon })
        await inTurn(async () => {
          if (b.whole) return
          if (!got.enough(own, b.version)) {
            const version = got.version
            await this.put(got.build(), id, bank)
            b.version = version
          }
          b.part = got
          b.presets = new Set(got.keys.map((k) => shifted(k, bank)))
        })
      }
      b.failed = false
    } catch {
      b.failed = true
    }
  }

  /** Основний банк — по одному: проба інструмента й «Грати» можуть просити його разом. */
  private inTurn<T>(job: () => Promise<T>): Promise<T> {
    const p = this.mainJob.catch(() => {}).then(job)
    this.mainJob = p
    return p
  }

  /** Відкрити основний банк; null — він уже весь у синтезаторі. */
  private async openMain(mains: readonly string[]): Promise<{ url: string; bank: PartBank } | null> {
    let last: unknown = null
    for (const url of mains) {
      if (this.main === url && this.mainWhole) return null
      try {
        const bank = await openBank(url)
        if (!(bank instanceof ArrayBuffer)) return { url, bank }
        await this.wholeMain(url, bank)
        return null
      } catch (err) {
        last = err
      }
    }
    throw last ?? new Error("немає основного банку")
  }

  /** Основний банк цілком. */
  async wholeMain(url: string, bytes: ArrayBuffer): Promise<void> {
    await this.put(bytes, MAIN, 0)
    this.main = url
    this.mainWhole = true
  }

  /** Ноти, яких немає кому зіграти серед банків інструментів, — основним банком. */
  private async fillMain({ url, bank }: { url: string; bank: PartBank }, notes: SoundNotes, meter: Meter): Promise<void> {
    if (this.main === url && this.mainWhole) return
    const rest: SoundNotes = new Map()
    for (const [k, v] of notes) if (![...this.own.values()].some((b) => b.presets.has(k))) rest.set(k, v)
    // Записи нового місця не докачались, а банк цього інструмента вже грає: ці ноти мовчали б — краще сказати.
    for (const b of this.own.values()) if (b.failed && !b.file.optional && b.part && !b.part.enough(inFile(notes, b.file.bank), b.version)) throw new Error("записи інструмента не завантажились")
    // Синтезатор без жодного банку не грає взагалі — хоч одна нота (порожні ноти, «Грати»).
    if (!rest.size && !this.main && ![...this.own.values()].some((b) => b.whole || b.version)) rest.set("0:0", new Set([60 * 128 + 80]))
    meter.expect(bank.missing(rest))
    await bank.load(rest, { onBytes: meter.got, soon: meter.soon })
    const version = this.main === url ? this.mainVersion : 0
    if (!bank.enough(rest, version)) {
      this.mainVersion = bank.version
      await this.put(bank.build(), MAIN, 0)
      this.main = url
      this.mainWhole = false
      for (const k of rest.keys()) this.mainHas.add(k)
    } else if (!this.main) {
      this.main = url
      this.mainVersion = version
    }
  }

  /**
   * Чи грає вже інструмент записами свого банку: банк у синтезаторі й записи цих нот у ньому є. true — і тоді, коли банк
   * не завантажився (грає основний). false — ще в дорозі: до того часу каналові краще лишити попередній інструмент.
   */
  ready(file: BankFile, notes: () => SoundNotes): boolean {
    const b = this.own.get(idOf(file))
    if (!b) return false
    return b.whole || b.failed || (b.part !== null && b.part.enough(inFile(notes(), file.bank), b.version))
  }

  /**
   * Чи записи цих нот справді в синтезаторі: на відміну від ready, банк, що не завантажився, — ні. Для звуків, яким схожого
   * в основному банку немає (механіка клавішних): без свого файла канал має мовчати.
   */
  loaded(file: BankFile, notes: () => SoundNotes): boolean {
    const b = this.own.get(idOf(file))
    if (!b || b.failed) return false
    return b.whole || (b.part !== null && b.part.enough(inFile(notes(), file.bank), b.version))
  }

  /** Те саме для інструмента, якого грає основний банк. */
  mainReady(preset: string): boolean {
    return this.mainWhole || this.mainHas.has(preset)
  }
}
