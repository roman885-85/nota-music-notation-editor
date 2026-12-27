import { readFileSync } from "node:fs"
// @ts-expect-error
import { BasicSoundBank, SoundBankLoader } from "spessasynth_core"
await BasicSoundBank.isSF3DecoderReady
for (const f of process.argv.slice(2)) {
  const b = readFileSync(f)
  const bank = SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
  console.log(f.replace(/^.*\//, ""), "пресетів", bank.presets.length, "записів", bank.samples.length)
  for (const p of [...bank.presets].sort((a: any, b: any) => a.bankMSB - b.bankMSB || a.program - b.program)) {
    const zs = p.zones.flatMap((z: any) => (z.instrument?.zones ?? []).map((iz: any) => iz))
    const ks = zs.map((z: any) => [z.keyRange.min, z.keyRange.max])
    const loops = zs.filter((z: any) => (z.getGenerator?.(54, 0) ?? 0) & 1).length
    const rel = [...new Set(zs.map((z: any) => z.getGenerator?.(38, null)).filter((v: any) => v != null))].slice(0, 4)
    console.log(`  ${p.bankMSB}:${p.program} «${p.name}» інстр. ${p.zones.map((z: any) => z.instrument?.name).join(",").slice(0, 40)} зон ${zs.length} клавіші ${Math.min(...ks.map((k: number[]) => k[0]))}–${Math.max(...ks.map((k: number[]) => k[1]))} з петлею ${loops} release ${rel}`)
  }
}
