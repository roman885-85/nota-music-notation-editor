"use client"

import { useSyncExternalStore } from "react"

/**
 * Що звучить зараз — окремо від стану програвача: ноти змінюються десятки разів на секунду, і через стан React
 * перемальовувався б увесь редактор. Слухають лише ті, хто це показує (клавіатура, гриф).
 */
export type Sounding = {
  /** Ідентифікатори подій, що звучать зараз. */
  ids: string[]
  /**
   * Клавіші, що звучать зараз, з партією (індекс у lines): для клавіатури — кожна партія своїм кольором. Лише чутні
   * партії (вимкнені в мікшері й заглушені «соло» інших — ні).
   */
  keys: { key: number; line: number }[]
}

const SILENCE: Sounding = { ids: [], keys: [] }

export class SoundingStore {
  private now = SILENCE
  private listeners = new Set<() => void>()

  get = (): Sounding => this.now

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  set(next: Sounding): void {
    const { ids, keys } = this.now
    if (
      ids.length === next.ids.length &&
      keys.length === next.keys.length &&
      ids.every((id, i) => id === next.ids[i]) &&
      keys.every((k, i) => k.key === next.keys[i].key && k.line === next.keys[i].line)
    )
      return
    this.now = next
    for (const listener of this.listeners) listener()
  }

  clear(): void {
    this.set(SILENCE)
  }
}

/** Що звучить зараз — з оновленням компонента. */
export function useSounding(player: { sounding: SoundingStore }): Sounding {
  return useSyncExternalStore(player.sounding.subscribe, player.sounding.get, () => SILENCE)
}
