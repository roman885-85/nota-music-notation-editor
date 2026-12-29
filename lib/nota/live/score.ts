/**
 * Живі партії цілої партитури: для кожного рядка (LiveLine з lib/nota/midi.ts) — його голоси, складені з нот живих
 * виконань (engine.ts), і звук будь-якого шматка рядка. Те саме рахує і гра (потік-робітник, worker.ts), і звук у файл.
 */
import { Corpus, LIVE, Part, pick, TUNING, type Target, type Unit } from "./engine"
import type { Pack } from "./pack"
import { choose, PluckCorpus, PluckPart, type Pluck, type PluckOptions, type PluckTarget } from "./pluck"

/** Рядок: чиї записи, яка гучність і голоси (ноти в секундах п'єси за записаного темпу). */
export type LineSpec = {
  /** Номер рядка в партитурі — ним звук рядка впізнає програвач. */
  id: number
  /** Адреса пакета записів інструмента. */
  url: string
  /** Поправка гучності пакета, дБ (LivePack.gain). */
  gain: number
  /** Чиї записи з пакета грають рядок (LivePack.groups); немає — усі. */
  groups?: string[]
  /** Голоси рядка; у гітари по струнах — ноти кожної струни (0 — найнижча). */
  voices: (Target | PluckTarget)[][]
}

/** Гучність ноти за силою (як у банках: 40·lg; сила 68 — mf — як записано). */
export const levelOf = (v: number): number => 40 * Math.log10(Math.max(1, Math.min(127, v)) / 68)

/** Струни одного удару в нотах починаються разом; далі одна від одної за стільки секунд п'єси — уже окремі щипки. */
const TOGETHER = 0.02

/** Довгі паузи партії: тиша кімнати — 4 с після ноти й 2 с перед наступною, якщо пауза довша за 10 с. */
const GAP = { max: 10, tail: 4, lead: 2 }

/**
 * Ноти інструмента, розкладені за клавішами, — одні на пакет і на перелік «музикантів» (groups: партії хору). Свої —
 * основний набір; решта пакета — «широкий»: звідти береться лише нота, якої у своїх немає й на тон убік.
 */
const corpora = new WeakMap<Pack, Map<string, Corpus>>()
function corpusOf(pack: Pack, groups?: string[]): Corpus {
  const key = groups ? groups.join("|") : ""
  const mine = corpora.get(pack) ?? corpora.set(pack, new Map()).get(pack)!
  let c = mine.get(key)
  if (!c) {
    const own = groups ? pack.units.filter((u) => groups.includes(u.grp)) : pack.units
    const main = own.filter((u) => u.prior === 0)
    c = new Corpus(main.length ? main : own.length ? own : pack.units, pack.units)
    mine.set(key, c)
  }
  return c
}

const plucks = new WeakMap<Pack, PluckCorpus>()
const plucksOf = (pack: Pack): PluckCorpus => plucks.get(pack) ?? plucks.set(pack, new PluckCorpus(pack.plucks)).get(pack)!

type Line = { spec: LineSpec; pack: Pack; parts: (Part | PluckPart)[]; gain: number }

export class LiveScore {
  readonly lines: Line[] = []
  /** Частота виходу й довжина п'єси у відліках виходу. */
  readonly SR: number
  readonly length: number

  /**
   * rate — темп програвача (1 — як записано): ноти в рядках — у секундах п'єси, а звук рахується в секундах
   * слухача (п'єса на 80 % темпу триває в 1,25 раза довше, і ноти в ній довші — музикант грав би їх довшими).
   * end — кінець п'єси, с п'єси.
   */
  constructor(packs: Map<string, Pack>, specs: LineSpec[], o0: { SR: number; rate: number; end: number }) {
    this.SR = o0.SR
    const rate = Math.max(0.05, o0.rate)
    this.length = Math.ceil((o0.end / rate) * o0.SR)
    /** Уривки, що вже звучать у партіях того самого інструмента: уривок → коли. */
    const busy = new Map<Pack, Map<Unit | Pluck, [number, number][]>>()
    for (const spec of specs) {
      const pack = packs.get(spec.url)
      if (!pack) continue
      const taken = busy.get(pack) ?? busy.set(pack, new Map()).get(pack)!
      // Той самий уривок одночасно в двох партіях — унісон звучав би одним музикантом, подвоєним із затримкою.
      const doubled = (n: Target, u: Unit | Pluck): number => {
        let z = 0
        const at = taken.get(u)
        if (at) for (const [a, b] of at) if (a < n.t + n.d + 0.3 && b > n.t - 0.3) z += 8
        return z
      }
      const take = (n: Target, u: Unit | Pluck) => {
        const list = taken.get(u) ?? taken.set(u, []).get(u)!
        list.push([n.t, n.t + n.d])
      }
      if (pack.head.mode === "pluck") {
        const corpus = plucksOf(pack)
        const o: PluckOptions = { SR: o0.SR, dyn: levelOf, typ: pack.head.typ ?? [], strings: !!pack.head.strings }
        const voices = spec.voices.map((v) => v.map((n): PluckTarget => ({ ...n, t: n.t / rate, d: n.d / rate, ...("bend" in n && n.bend ? { bend: n.bend.map(([t, s]) => [t / rate, s]) } : {}) })))
        const chosen = choose(voices, corpus, o, TOGETHER / rate, (u, n) => doubled(n, u))
        for (const g of chosen) take(g.want, g.u)
        if (chosen.length) this.lines.push({ spec, pack, parts: [new PluckPart(chosen, corpus, o, pack)], gain: 10 ** (spec.gain / 20) })
        continue
      }
      const corpus = corpusOf(pack, spec.groups)
      const { lev0, base0, low } = pack.head
      const parts: Part[] = []
      for (const voice of spec.voices) {
        const notes: Target[] = voice.map((n) => ({ t: n.t / rate, d: n.d / rate, p: n.p, v: n.v }))
        if (!notes.length) continue
        // Сила ноти: гучніші ноти в нотах — ті, що й музикант зіграв гучніше (вони й звучать яскравіше); mf — без переваг.
        const chosen = pick(notes, corpus, TUNING.mix, (n, u) => doubled(n, u) - 0.03 * levelOf(n.v ?? 68) * Math.max(-10, Math.min(10, u.lev - lev0)), LIVE)
        chosen.forEach((u, i) => take(notes[i], u))
        parts.push(
          new Part(notes, chosen, {
            SR: o0.SR, ...TUNING, lev0, base0, low, end: o0.end / rate, vs: 68, dyn: (v) => levelOf(v), exact: false, rooms: pack.rooms, gap: GAP,
          }, pack),
        )
      }
      if (parts.length) this.lines.push({ spec, pack, parts, gain: 10 ** (spec.gain / 20) })
    }
    // тиша кімнати — спільна для всіх партій пакета; розпаковується один раз (з докачуваного пакета — перед першим звуком)
    for (const l of this.lines) if (!this.silence.has(l.pack)) this.silence.set(l.pack, l.parts[0].roomSpans())
    for (const pack of this.silence.keys()) if (!pack.remote) this.hush(pack)
  }

  /** Паузи кімнати кожного пакета: які відліки записів. */
  private readonly silence = new Map<Pack, [number, number, number][]>()
  private readonly hushed = new Set<Pack>()
  private hush(pack: Pack): void {
    if (this.hushed.has(pack)) return
    this.hushed.add(pack)
    pack.prepare(this.silence.get(pack)!)
  }

  /**
   * Які місця записів потрібні рядкові, щоб порахувати відліки c0…c1 виходу (порожньо — там тиша). Пакет, що докачується
   * (Pack.remote), має спершу їх отримати (Pack.load), тоді — render.
   */
  needs(line: number, c0: number, c1: number): [number, number, number][] {
    if (!this.sounds(line, c0, c1)) return []
    const l = this.lines[line]
    return [
      ...this.silence.get(l.pack)!,
      ...l.parts.flatMap((part) => {
        const [i0, i1] = part.needs(c0, c1)
        return i0 > i1 ? [] : part.spans(i0, i1)
      }),
    ]
  }

  /** Чи може щось звучати в рядку між відліками c0 і c1 (без звуку — щоб не рахувати порожні місця). */
  sounds(line: number, c0: number, c1: number): boolean {
    const l = this.lines[line]
    const a = c0 / this.SR - GAP.tail - 1
    const b = c1 / this.SR + GAP.lead + 1
    return l.parts.some((p) => p.near(a, b))
  }

  /** Скільки байтів записів треба докачати на всю п'єсу. */
  missing(): number {
    const all = new Map<Pack, [number, number, number][]>()
    this.lines.forEach((l, i) => (all.get(l.pack) ?? all.set(l.pack, []).get(l.pack)!).push(...this.needs(i, 0, this.length)))
    return [...all].reduce((n, [pack, spans]) => n + pack.missing(spans), 0)
  }

  /** Звук рядка: відліки c0…c1 виходу, моно. null — тиша. */
  render(line: number, c0: number, c1: number): Float32Array | null {
    if (!this.sounds(line, c0, c1)) return null
    const l = this.lines[line]
    this.hush(l.pack)
    const out = new Float32Array(c1 - c0)
    for (const part of l.parts) {
      const [i0, i1] = part.needs(c0, c1)
      if (i0 > i1) continue
      l.pack.prepare(part.spans(i0, i1))
      const y = part.range(c0, c1)
      for (let j = 0; j < out.length; j++) out[j] += y[j] * l.gain
    }
    return out
  }
}
