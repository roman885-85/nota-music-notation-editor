"use client"

import { useEffect } from "react"

/**
 * Поки грає музика, екран телефона не гасне: ноти перед очима, а руки — на інструменті. Інакше за пів хвилини без дотиків
 * він темнів, а на iPhone разом із ним спинявся й звук. Просити — ще з натискання «Грати» (поки вантажиться): iPhone
 * може дозволити це лише з дотику. Сторінку сховали — браузер відпускає екран сам, повернулись — просимо знову.
 * Не вміє чи не дозволено (старий Safari, чужа сторінка з нашими нотами, заощадження заряду) — усе, як було.
 */
export function useScreenOn(on: boolean) {
  useEffect(() => {
    if (!on || !navigator.wakeLock) return
    let lock: WakeLockSentinel | null = null
    let asking = false
    let over = false
    const release = () => void lock?.release().catch(() => {})
    const hold = async () => {
      if (asking || document.visibilityState !== "visible" || (lock && !lock.released)) return
      asking = true
      try {
        lock = await navigator.wakeLock.request("screen")
      } catch {
        // екран гасне, як завжди
      }
      asking = false
      if (over) release()
    }
    void hold()
    document.addEventListener("visibilitychange", hold)
    return () => {
      over = true
      document.removeEventListener("visibilitychange", hold)
      release()
    }
  }, [on])
}
