/**
 * Ноти рядка партитури → одноголосі партії для рушія живих нот (engine.ts).
 *
 * Запис живого музиканта — один голос: скрипаль в одну мить тягне одну ноту (подвійні ноти — рідкість, і в записах
 * їх немає). Тож рядок, де звучить кілька нот одразу (divisi, акорд, два голоси на нотоносці), розкладається на голоси,
 * і кожен грається окремою партією — як грали б кілька музикантів.
 */
import type { Target } from "./engine"

/** Відкриті струни гітари (клавіші): перша — найтонша. */
export const GUITAR_OPEN = [64, 59, 55, 50, 45, 40]

/** Нота рядка в секундах п'єси: вступ, кінець звуку, кінець за нотами (без «повітря»), клавіша, сила. */
export type RouteNote = { t0: number; t1: number; due: number; p: number; v: number }

/** Найбільше голосів у рядку; решта нот лишається банку. */
export const MAX_VOICES = 8

/** Нота в одноголосій партії не коротша за це, с (рушієві потрібна довжина). */
const SHORTEST = 0.03

/**
 * Розкласти ноти рядка на голоси. Голос вільний, коли його остання нота за нотами вже скінчилась (звук зв'язної
 * ноти трохи заходить на наступну — це не двоголосся). Ноти, що вступають разом, розходяться зверху вниз: верхня —
 * першому вільному голосу. Повертає голоси (ноти за часом) і ноти, яким голосу не знайшлось.
 */
export function voices<T extends RouteNote>(notes: T[]): { voices: T[][]; rest: T[] } {
  const sorted = [...notes].sort((a, b) => a.t0 - b.t0 || b.p - a.p)
  const out: T[][] = []
  const rest: T[] = []
  /** Коли голос звільняється. */
  const free: number[] = []
  let i = 0
  while (i < sorted.length) {
    // ноти однієї миті (акорд)
    let j = i + 1
    while (j < sorted.length && sorted[j].t0 - sorted[i].t0 < 0.001) j++
    const taken = new Set<number>()
    for (let k = i; k < j; k++) {
      const n = sorted[k]
      let v = -1
      for (let q = 0; q < out.length; q++) {
        if (!taken.has(q) && free[q] <= n.t0 + 0.03) {
          v = q
          break
        }
      }
      if (v < 0) {
        if (out.length >= MAX_VOICES) {
          rest.push(n)
          continue
        }
        v = out.push([]) - 1
      }
      taken.add(v)
      out[v].push(n)
      free[v] = Math.min(n.t1, n.due)
    }
    i = j
  }
  return { voices: out, rest }
}

/**
 * Гітарі без табулатури (проба й демонстрація інструмента) — ноти кожної струни, від найнижчої: кожна нота на найтоншій
 * вільній струні, де її можна взяти; нова нота на струні обриває попередню.
 */
export function onStrings(notes: Target[]): Target[][] {
  const out: Target[][] = GUITAR_OPEN.map(() => [])
  const sorted = [...notes].sort((a, b) => a.t - b.t || a.p - b.p)
  for (let i = 0; i < sorted.length; ) {
    const used = new Set<number>()
    let j = i
    for (; j < sorted.length && sorted[j].t - sorted[i].t < 0.02; j++) {
      const n = sorted[j]
      let s = GUITAR_OPEN.findIndex((open, k) => !used.has(k) && n.p >= open)
      if (s < 0) s = [5, 4, 3, 2, 1, 0].find((k) => !used.has(k)) ?? 5
      used.add(s)
      const list = out[5 - s]
      const last = list[list.length - 1]
      if (last && last.t + last.d > n.t) last.d = Math.max(SHORTEST, n.t - last.t)
      list.push({ ...n })
    }
    i = j
  }
  return out
}

/** Голос → ноти для рушія: кожна — до свого кінця, але не далі вступу наступної. */
export function targets(voice: RouteNote[]): Target[] {
  return voice.map((n, i) => {
    const next = voice[i + 1]
    const end = next ? Math.min(n.t1, next.t0) : n.t1
    return { t: n.t0, d: Math.max(SHORTEST, end - n.t0), p: n.p, v: n.v }
  })
}
