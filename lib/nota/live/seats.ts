/**
 * Рядок партитури → партії для рушія живих нот (score.ts LineSpec).
 *
 * Звичайний інструмент — один рядок: його голоси. Група (LivePack.seats: струнний оркестр, мідна група) — по рядку на
 * кожного музиканта: голос віддається інструментові, якому він природний (верх — скрипкам, низ — контрабасам), і кожен
 * музикант того місця грає його своїми записами: рушій не дає двом партіям того самого пакета того самого уривка
 * одночасно (score.ts doubled). Різниця між музикантами — та, що була в записах; навмисно тут нічого не розладнується.
 */
import type { Target } from "./engine"
import type { PluckTarget } from "./pluck"
import { bowedByName } from "../instruments"
import { LIVE_REACH, lineSource, livePack, type LivePack, type LiveSeat } from "./packs"
import { onStrings, targets, voices } from "./route"
import type { LineSpec } from "./score"

/** Номер партії музиканта групи: рядок + крок × який за ліком (перший — номер самого рядка). */
const PLAYER_STEP = 1000

/** Паузи, довшої за це (с), досить, щоб мелодію далі повів інший інструмент; без неї — лише як цей уже не дістає. */
const BREATH = 0.4
const SWAP = { sung: 25, rested: 2 }

/** Партія одного музиканта: що грати й де він сидить (CC 10). */
export type PlayerSpec = LineSpec & { pan: number }

/**
 * Місце групи для цього рядка. guest — рядок названо за іншим інструментом: це місце бере лише ноти, до яких той не дістає;
 * число — котрим воно сидить від нього (ноту, зависоку віолончелям, радше зіграють альти, ніж скрипки).
 */
type Seat = LiveSeat & { guest?: number }
/** Дорожче за зміну інструмента посеред мелодії: гість не затримується. */
const GUEST = 40

/**
 * Котре місце групи грає кожну ноту голосу. Сусідні ноти — той самий інструмент, доки він до них дістає; далеко від
 * зручного регістру чи після паузи — той, кому нота ближча.
 */
export function seating(voice: readonly Target[], seats: readonly Seat[]): number[] {
  if (seats.length === 1 || !voice.length) return voice.map(() => 0)
  const outside = (p: number, lo: number, hi: number) => Math.max(0, lo - p, p - hi)
  const price = (n: Target, s: Seat) => 1000 * outside(n.p, s.lo - LIVE_REACH, s.hi + LIVE_REACH) + outside(n.p, s.best[0], s.best[1]) + GUEST * (s.guest ?? 0)
  let cost = seats.map((s) => price(voice[0], s))
  const back: number[][] = []
  for (let i = 1; i < voice.length; i++) {
    const swap = voice[i].t - (voice[i - 1].t + voice[i - 1].d) > BREATH ? SWAP.rested : SWAP.sung
    const from = seats.map((_, a) => cost.reduce((best, c, b) => (c + (a === b ? 0 : swap) < cost[best] + (a === best ? 0 : swap) ? b : best), a))
    cost = seats.map((s, a) => cost[from[a]] + (from[a] === a ? 0 : swap) + price(voice[i], s))
    back.push(from)
  }
  let k = cost.indexOf(Math.min(...cost))
  const out = new Array<number>(voice.length)
  for (let i = voice.length - 1; i >= 0; i--) {
    out[i] = k
    if (i) k = back[i - 1][k]
  }
  return out
}

/**
 * Місця групи для рядка. Названий за інструментом («Violas») грає цей інструмент, а сусіди беруть лише ноти поза його
 * діапазоном; такий рядок уже стоїть на своєму місці сцени (lib/nota/mix.ts), тож музиканти сідають довкола нього.
 */
function seatsFor(pack: LivePack, label: string): readonly Seat[] {
  const all = pack.seats!
  const own = all.findIndex((s) => s.program === bowedByName(label))
  if (own < 0) return all
  const around = ({ pans }: LiveSeat) => pans.map((p) => p - pans.reduce((a, b) => a + b, 0) / pans.length)
  return all.map((s, i) => ({ ...s, pans: around(s), guest: Math.abs(i - own) }))
}

/**
 * Партії рядка (LiveLine з lib/nota/midi.ts): в інструмента — одна, у групи — по одній на музиканта. most — не більше
 * стількох музикантів на голос (player.ts: телефон стільки, скільки комп'ютер, не встигає). Немає пакета — порожньо.
 */
export function lineSpecs(l: { line: number; program: number; label?: string; pan: number; voices: (Target | PluckTarget)[][] }, most = Infinity): PlayerSpec[] {
  const pack = livePack(l.program)
  if (!pack) return []
  if (!pack.seats) return [{ id: l.line, ...lineSource(pack), voices: l.voices, pan: l.pan }]
  const seats = seatsFor(pack, l.label ?? "")
  const parts: Target[][][] = seats.map(() => [])
  for (const voice of l.voices) {
    const who = seating(voice, seats)
    seats.forEach((_, k) => {
      const mine = voice.filter((_, i) => who[i] === k)
      if (mine.length) parts[k].push(mine)
    })
  }
  const out: PlayerSpec[] = []
  seats.forEach((s, k) => {
    if (!parts[k].length) return
    const players = s.pans.slice(0, Math.max(1, most))
    // Кілька музикантів разом гучніші за одного — група лишається такою, як була.
    const gain = pack.gain + s.gain - 10 * Math.log10(players.length)
    for (const pan of players) out.push({ id: l.line + PLAYER_STEP * out.length, url: s.url, gain, voices: parts[k], pan: Math.max(0, Math.min(127, l.pan + pan)) })
  })
  return out
}

/**
 * Голоси фрази проби чи демонстрації (use-nota-player.ts): гітарі — по струнах, групі — акорд на всі місця, решті — один
 * голос: живий музикант веде одну мелодію.
 */
export function auditionVoices(program: number, notes: Target[]): Target[][] {
  const pack = livePack(program)
  if (pack?.strings) return onStrings(notes)
  if (!pack?.seats) return [notes]
  return voices(notes.map((n) => ({ t0: n.t, t1: n.t + n.d, due: n.t + n.d, p: n.p, v: n.v ?? 68 }))).voices.map(targets)
}
