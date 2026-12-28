/**
 * Звуки програми: чим грає сторінка й чого ще немає. У самій програмі звуків немає — інструменти завантажуються з
 * бібліотеки (src/main/addons.ts); тут сторінка дізнається, що вже є, і вміє попросити решту
 * (lib/nota/sound-library.ts). Завантажили чи прибрали набір — усе перечитується без перезапуску.
 */

import { addInstruments, addRecorded, setOverlays } from "@/lib/nota/instruments"
import { setLivePacks } from "@/lib/nota/live/packs"
import { setSoundLibrary, type SoundItem, type SoundLibrary } from "@/lib/nota/sound-library"
import type { NotaBridge } from "../shared/ipc"
import { addWords } from "./shims/lang-provider"

/**
 * Прочитати, що є, і далі стежити за змінами. open — відкрити вікно «Доповнення». Чекати на відповідь до першого
 * показу: інакше перша мить мала б перелік інструментів самого коду, ніби все завантажено.
 */
export async function startSounds(bridge: NotaBridge, open: () => void): Promise<void> {
  let items: readonly SoundItem[] = []
  let playable: ReadonlySet<number> = new Set()
  let progress: SoundLibrary["progress"] = null

  const publish = () => setSoundLibrary({ items, playable, progress, install, cancel: bridge.addons.cancel, open })

  const refresh = async () => {
    try {
      const s = await bridge.sounds()
      addWords(s.instruments.map((i) => i.label))
      addInstruments(s.instruments.map((i) => ({ program: i.program, label: i.label.uk, group: i.group })))
      addRecorded(s.items.filter((i) => !i.base).flatMap((i) => i.programs))
      setOverlays(s.overlays)
      setLivePacks(s.live)
      items = s.items
      playable = new Set([...s.overlays, ...s.live.filter((l) => l.here)].map((x) => x.program))
    } catch {
      // не відповіла програма — лишається, як було
    }
  }

  const install = async (ids: readonly string[]): Promise<string | null> => {
    progress = { all: 0, items: {} }
    publish()
    try {
      const results = await bridge.addons.install(ids.map((id) => `sounds:${id}`))
      await refresh()
      return results.find((r) => r.error)?.error ?? null
    } catch (err) {
      return (err as Error).message
    } finally {
      progress = null
      publish()
    }
  }

  bridge.addons.onProgress((p) => {
    if (!p.id.startsWith("sounds:")) return
    progress = { all: p.all, items: { ...progress?.items, [p.id.slice("sounds:".length)]: p.share } }
    publish()
  })
  bridge.addons.onChanged(() => {
    progress = null
    void refresh().then(publish)
  })
  await refresh()
  publish()
}
