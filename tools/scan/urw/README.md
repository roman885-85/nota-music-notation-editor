# Шрифти URW для точного читання PDF

Шрифти, якими MuPDF (а отже, й сканер сайту на Python — PyMuPDF) малює текст PDF, набраний **невкладеним** шрифтом:
Times New Roman → Nimbus Roman, Arial → Nimbus Sans, Courier New → Nimbus Mono PS, Symbol → Standard Symbols PS,
ZapfDingbats → Dingbats (14 базових шрифтів PDF). Так набрано текст куплетів, заголовки й підписи в PDF із Finale.

Сканер у TypeScript (`lib/nota/scan`) читає PDF через pdf.js; той замість невкладених шрифтів бере свої (Foxit,
Liberation Sans) — контури літер у них інші, і текст куплетів читався з іншими пробілами («| |:» замість «||:»).
Тому pdf.js отримує ці самі файли URW (`lib/nota/scan/urw.ts`).

- Звідки: MuPDF 1.28.2, тека `resources/fonts/urw` (https://github.com/ArtifexSoftware/mupdf/tree/1.28.2/resources/fonts/urw),
  без змін; байт у байт ті самі, що зашиті в PyMuPDF 1.28.2 (перевірено `pymupdf.Font(fontname=…).buffer`).
- Ліцензія: SIL Open Font License 1.1, © 2016 (URW)++ Design & Development — `OFL.txt` (так їх поширює MuPDF).
- Оновлювати разом із PyMuPDF сканера сайту: інша версія шрифтів — інші контури.
