/**
 * Знак у рисунку нот — що це й чий він (контекстне меню редактора). Ідентифікатор «Z<вид>-<подія чи m<такт>>[-<уточнення>]»:
 * знакам, які пише lib/nota/mei.ts (динаміка, ліги, темп, вольти…), його дає малювання; ключ, ключові знаки, розмір,
 * тактову риску, лігу, знак альтерації й штрих малює сам Verovio — для них такий самий рядок складає
 * components/nota/score-view.tsx за видом елемента. Повтор з крапкою в кінці («.2») — другий такий знак тієї ж події.
 */
export type SignRef = { kind: string; event?: string; m?: number; extra?: string }

export function parseSign(id: string): SignRef | null {
  const r = /^Z([a-zA-Z]+)-(e[\d_]+(?:n\d+)?|m\d+)(?:-([A-Za-z][A-Za-z0-9]*))?(?:\.\d+)?$/.exec(id)
  if (!r) return null
  return r[2].startsWith("m") ? { kind: r[1], m: Number(r[2].slice(1)), extra: r[3] } : { kind: r[1], event: r[2], extra: r[3] }
}
