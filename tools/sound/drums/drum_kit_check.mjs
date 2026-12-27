// Перевірка зібраних наборів ударних (drum_kit.mjs). Кожен файл читається, має один пресет ударних зі своєю
// програмою; жодна клавіша General MIDI (27–87) чи прийому (88–100) не мовчить на тихому, середньому й сильному ударі;
// у наборах версії 2 із загального банку (GeneralUser GS) грають ЛИШЕ клавіші, яким вільного запису немає
// (LEFT нижче) — решта справжні записи; повтори того самого удару чергуються (сусідні сили — різні записи);
// литаври оркестрового набору — записи литавр, а не загальний банк.
//   node drum_kit_check.mjs <тека з банками> <nota-gm-v1.sf3>      (запускати з теки інструментів банків)
import fs from 'node:fs'
import path from 'node:path'
import { BasicSoundBank, SoundBankLoader } from 'spessasynth_core'

const [dir, gmPath] = process.argv.slice(2)
if (!dir || !gmPath) {
  console.error('node drum_kit_check.mjs <тека з банками> <nota-gm-v1.sf3>')
  process.exit(1)
}
await BasicSoundBank.isSF3DecoderReady
const load = (f) => {
  const buf = fs.readFileSync(f)
  return { bank: SoundBankLoader.fromArrayBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)), size: buf.length }
}
const gm = load(gmPath).bank
/** Записи, якими грає клавіша: «назва без лічильника|довжина» — так запис загального банку впізнається й у наборі. */
const voices = (preset, key, vel) => preset.getVoiceParameters(key, vel).map((v) => `${v.sample.name.split('~')[0]}|${v.sample.getAudioData().length}`)
// Клавіші, яким вільного справжнього запису немає: електронні клацання й скретчі (27–30, 32–34), тимбалес (65, 66),
// куїка (78, 79), кастаньєти (85), сурдо (86, 87).
const LEFT = [27, 28, 29, 30, 32, 33, 34, 65, 66, 78, 79, 85, 86, 87]
const KITS = [
  ['pearl', 0, 0, 2], ['zeppelin', 8, 8, 2], ['muldjord', 16, 16, 2], ['bop', 32, 32, 2], ['rods', 40, 40, 2], ['hand', 60, 0, 2], ['orchestra', 48, 48, 2],
  ['legacy', 64, 0, 1], ['legacy-orch', 65, 48, 1],
]
for (const [k, prog, gmFrom, version] of KITS) {
  const f = path.join(dir, `nota-drums-${k}-v${version}.sf3`)
  const { bank, size } = load(f)
  const p = bank.presets[0]
  const bad = []
  // Попередній набір (загальний банк) прийомів 88–93 не має — їх там замінює найближчий ударний (kitKey).
  const keys = [...Array.from({ length: 61 }, (_, i) => 27 + i), ...(k.startsWith('legacy') ? [] : k === 'orchestra' ? [88, 94, 96, 97, 98, 99, 100] : k === 'hand' ? [94, 95] : [88, 89, 90, 91, 92, 93])]
  for (const key of keys) for (const v of [20, 80, 120]) if (!p.getVoiceParameters(key, v).length) bad.push(`мовчить ${key}@${v}`)
  if (p.program !== prog || !p.isGMGSDrum || bank.presets.length !== 1) bad.push(`пресет: ударні=${p.isGMGSDrum}, програма ${p.program} (треба ${prog}), пресетів ${bank.presets.length}`)
  let note = ''
  if (version > 1) {
    const std = gm.presets.find((x) => x.isGMGSDrum && x.program === gmFrom)
    const fromGm = []
    for (let key = 27; key <= 87; key++) {
      const old = new Set([20, 80, 120].flatMap((v) => voices(std, key, v)))
      if ([20, 80, 120].some((v) => voices(p, key, v).some((s) => old.has(s)))) fromGm.push(key)
    }
    if (fromGm.join() !== LEFT.join()) bad.push(`із загального банку грають ${fromGm.join(', ')} (мають лише ${LEFT.join(', ')})`)
    // Повтори удару чергуються: бонго (60) на сусідніх силах — різні записи; в описі банку — ті самі клавіші.
    if (voices(p, 60, 99).join() === voices(p, 60, 100).join()) bad.push('повтори удару не чергуються (60: сила 99 і 100 — той самий запис)')
    const info = bank.soundBankInfo.copyright ?? ''
    if (!info.includes(`keys ${LEFT.join(', ')}: GeneralUser GS`)) bad.push(`опис банку не називає клавіші загального банку: ${info.slice(-90)}`)
    if (k === 'orchestra') {
      const timp = [41, 42, 43, 44, 45, 46, 47, 48, 50].filter((key) => !p.getVoiceParameters(key, 100).every((v) => /^Timpani \d\d /.test(v.sample.name)))
      if (timp.length) bad.push(`литаври не з банку литавр: ${timp.join(', ')}`)
      // Кожна клавіша литавр — своя висота: корінь запису плюс зсув клавіші (не «scaleTuning 0» ударного).
      const tuned = [41, 45, 50].map((key) => p.getVoiceParameters(key, 100)[0]).map((v) => v.sample.name).join(' / ')
      note = `; литаври: ${tuned}`
    }
    note += `; із загального банку ${fromGm.length} клавіш`
  }
  if (bad.length) process.exitCode = 1
  console.log(`${bad.length ? '✗' : '✓'} ${k} v${version}: ${(size / 1048576).toFixed(2)} МБ, програма ${p.program}${note}${bad.length ? `\n    ${bad.join('\n    ')}` : ''}`)
}
