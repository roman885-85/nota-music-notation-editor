/**
 * Мови розпізнавання тексту (слова під нотами) — за мовою твору.
 *
 * Audiveris читає слова Tesseract-ом, і набір мов вирішує, які літери він узагалі
 * «знає». З набором «rus+ukr+eng» російські слова часто читає українська модель, а в ній
 * немає «ы»: виходить «ьі» («мьі», «сьін»), плутаються й великі та малі літери. Тож коли
 * мова твору відома, даємо лише її (і англійську — для буквених акордів «Am», «D7»):
 * ru → «rus+eng», uk → «ukr+eng», en → «eng». Невідома мова — як було, усі три.
 *
 * Спільне для сервера (lib/nota-omr.ts), редактора (components/nota/recognize.ts) і
 * програми на комп'ютері (desktop/src/main/omr.ts).
 */

/** Набір, коли мова твору невідома. */
export const OCR_LANGS_DEFAULT = "rus+ukr+eng"

/** Мова твору (uk, ru, en, «ru-RU»…) → набір мов Tesseract для Audiveris. */
export function ocrLanguages(lang?: string | null): string {
  const l = (lang ?? "").trim().toLowerCase().slice(0, 2)
  if (l === "ru") return "rus+eng"
  if (l === "uk") return "ukr+eng"
  if (l === "en") return "eng"
  return OCR_LANGS_DEFAULT
}
