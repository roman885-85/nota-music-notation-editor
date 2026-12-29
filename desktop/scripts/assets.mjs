// Файли, які сторінка програми бере «з сайту»: рушій нот, обробник звуку, шрифт нот — копії з ../public у .assets/ (Vite
// кладе їх у збірку як є). Плюс ліцензії всього вільного, що їде всередині програми чи завантажується нею.
//
// Звуків тут немає жодного (власник 28.12: «все встроенные в последней сборке звуки убрать и перенести их в библиотеку
// для загрузки»): і основний набір, і кожен інструмент програма завантажує з бібліотеки — вікно «Доповнення»,
// src/main/addons.ts, tools/library. Новий запис не потребує нової збірки.
//
//   node scripts/assets.mjs
import { cp, mkdir, readdir, rm, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(dirname(fileURLToPath(import.meta.url)))
const pub = join(here, "..", "public")
const out = join(here, ".assets")

await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })

/** Звуковий модуль живих нот (lib/nota/live) — код, а не звук: він їде в програмі, пакети записів — у бібліотеці. */
const processors = (await readdir(join(pub, "live"))).filter((f) => /^nota-live-processor-v\d+\.js$/.test(f))
if (!processors.length) throw new Error(`немає звукового модуля живих нот у ${join(pub, "live")}`)

const copies = [
  ["verovio", "verovio"],
  ["spessasynth", "spessasynth"],
  ["fonts/tinos", "fonts/tinos"],
  ...processors.map((f) => [`live/${f}`, `live/${f}`]),
  // мініатюри відеоуроків для довідки «Відеоуроки й посібник» (самі відео — на сайті); ~2 МБ
  ["media/nota/thumbs", "media/nota/thumbs"],
]
for (const [from, to] of copies) {
  const src = join(pub, from)
  if (!existsSync(src)) throw new Error(`немає ${src}`)
  await mkdir(dirname(join(out, to)), { recursive: true })
  await cp(src, join(out, to), { recursive: true })
}
await cp(join(here, "build", "icon.png"), join(out, "icon.png"))

// Ліцензії: власні тексти (licenses/) і ті, що лежать у самих бібліотеках.
const lic = join(out, "licenses")
await cp(join(here, "licenses"), lic, { recursive: true })
const packages = ["react", "react-dom", "lucide-react", "tailwind-merge", "clsx", "spessasynth_core", "@fontsource/jost", "@fontsource/cormorant-garamond", "pdfjs-dist"]
// тексти ліцензій записів бібліотеки: завантажені записи грають і без інтернету — їхні умови теж мають бути тут
for (const f of ["nota-guitar-egipt.LICENSE.txt", "nota-guitar-egfx.LICENSE.txt", "nota-piano.LICENSE.txt", "nota-guitar-steel-v3.LICENSE.txt", "nota-guitar-steel-v4.LICENSE.txt", "nota-tinysol.LICENSE.txt", "nota-iowa.LICENSE.txt", "nota-vocalset.LICENSE.txt", "nota-csd.LICENSE.txt", "nota-drums.LICENSE.txt"]) await cp(join(pub, "soundfonts", f), join(lic, f))
// живі ноти: чиї записи й що з ними зроблено
await cp(join(pub, "live", "nota-live.LICENSE.txt"), join(lic, "nota-live.LICENSE.txt"))
// шрифти URW (точне читання PDF за набором — для шрифтів, не вкладених у PDF; tools/scan/urw)
await cp(join(here, "..", "tools/scan/urw/OFL.txt"), join(lic, "URW-fonts-OFL.txt"))
for (const pkg of packages) {
  const dir = join(here, "node_modules", pkg)
  const file = (await readdir(dir)).find((f) => /^licen[cs]e/i.test(f))
  if (file) await cp(join(dir, file), join(lic, `${pkg.replace(/[@/]/g, "_").replace(/^_/, "")}-LICENSE.txt`))
}
const notes = `Nota — нотний редактор церкви «Відродження» (https://baptist.com.ua)

Усередині програми — вільні програми й шрифти:

- Verovio 6.3 — малювання нот. LGPL-3.0-or-later (LGPL-3.0.txt, GPL-3.0.txt).
  Код: https://github.com/rism-digital/verovio
- SpessaSynth (spessasynth_lib 4.3.14, spessasynth_core 4.3.22) — синтезатор. Apache-2.0.
- pdf.js 4.10 (Mozilla) — читання PDF: точне читання нот за набором і текстовий шар. Apache-2.0
  (pdfjs-dist-LICENSE.txt).
- Шрифти URW: Nimbus Roman, Nimbus Sans, Nimbus Mono PS, Standard Symbols PS, Dingbats — © (URW)++ Design &
  Development. SIL Open Font License 1.1 (URW-fonts-OFL.txt). Копії з MuPDF 1.28.2 (resources/fonts/urw, без змін):
  ними точне читання PDF малює текст, набраний невкладеним шрифтом (Times New Roman, Arial…), — так само, як
  сканер сайту. https://github.com/ArtifexSoftware/mupdf/tree/1.28.2/resources/fonts/urw
- Словники форм нот і букв для точного читання PDF — зібрані з нот сайту церкви «Відродження».
- Tinos (шрифт нот), Jost і Cormorant Garamond (шрифти інтерфейсу) — SIL Open Font License 1.1.
- React, lucide-react, tailwind-merge, clsx — MIT / ISC (тексти поруч).
- Electron (MIT) і Chromium — ліцензії в теці програми (LICENSE, LICENSES.chromium.html).

Завантажується окремо, за бажанням (вікно «Доповнення»):

- Розпізнавання сканів і фото нот — окрема програма, яку Nota запускає у фоновому потоці вікна. Код з усіма змінами:
  https://github.com/roman885-85/nota-music-notation-editor, тека tools/omr; повний перелік частин і ліцензій — у
  NOTICE.md поруч із нею.
  Uses homr (https://github.com/liebharc/homr), licensed under AGPL-3.0 (переклад на TypeScript — homr-web, Claudia
  Matosa, https://github.com/claudiamatosa/homr-web).
  homr model weights by the homr contributors, https://github.com/liebharc/homr, licensed under CC BY-SA 4.0 (змінено:
  ваги цілими числами; цикл читання — всередині моделі).
  Слова — eslav_PP-OCRv5_rec_mobile (PaddlePaddle Authors, https://github.com/PaddlePaddle/PaddleOCR), Apache-2.0;
  ONNX Runtime Web (Microsoft), MIT; OpenCV.js і PDF.js, Apache-2.0; UTIF.js, MIT.
- Попереднє розпізнавання, якщо воно лишилося від Nota до 1.0.36: Audiveris 5.11, AGPL-3.0,
  https://github.com/Audiveris/audiveris (код — там само), зі своєю Java (Eclipse Temurin, GPL-2.0 with Classpath
  Exception) і мовними даними Tesseract (Apache-2.0).

Бібліотека інструментів — звуків у самій програмі немає, записи справжніх інструментів завантажує людина; у вікні
«Доповнення» біля кожного інструмента теж написано, чиї це записи:

- GeneralUser GS 2.0.3 (S. Christian Collins) — основний набір. GeneralUser-GS-LICENSE.txt.
- Орган, струнний оркестр і його піцикато, фагот, валторна, мідна група й групи труб, тромбонів і валторн, губна
  гармоніка, блокфлейта, клавесин, тенор-саксофон із живим вібрато і попередні записи струнних,
  духових, арфи й литавр — записи Versilian Studios: VS Chamber Orchestra 2 Community Edition (Sam
  Gossner, Simon Dalzell; орган записав Simon Dalzell, Ivy Audio) і VCSL. CC0 1.0 (CC0-1.0.txt).
  https://github.com/sgossner/VCSL, https://github.com/sgossner/VSCO-2-CE
- Флейта-пікколо — записи VS Chamber Orchestra 2 Community Edition (Versilian Studios). CC0 1.0
  (CC0-1.0.txt). https://github.com/sgossner/VSCO-2-CE (змінено: петлі, коротший подих на початку однієї ноти,
  стиснено; попередній звук пікколо — з GeneralUser GS 2.0.3).
- Жива гра (скрипка, альт, віолончель, контрабас, флейта, гобой, англійський ріжок, кларнет,
  бас-кларнет, фагот, саксофони альт і баритон, валторна, труба, тромбон, туба) — ноти з записів живих виконань:
  URMP (B. Li, X. Liu, K. Dinesh, Z. Duan, G. Sharma; University of Rochester), CC0 1.0, doi:10.5061/dryad.ng3r749;
  ChoraleBricks (S. Balke, A. Berndt, M. Müller; TISMIR 2025), CC BY 4.0, doi:10.5281/zenodo.20849469
  (nota-live.LICENSE.txt). Змінено: записи нарізано на ноти, зведено в моно, стиснено Opus; нічого не синтезується.
- Жива гра гітари й баса: гітара з металевими струнами — удари гітариста з записів GuitarSet (Q. Xi, R. Bittner,
  J. Pauwels, X. Ye, J. P. Bello; ISMIR 2018), CC BY 4.0, doi:10.5281/zenodo.3371780; чиста й джазова електрогітари — ті
  самі записи зі звукознімачів через відгук справжніх підсилювачів із мікрофоном, виміряний за Guitar-TECHS (H. Pedroza,
  T. Taheri, W. Abreu, R. Corey, I. R. Roman; ICASSP 2025), CC BY 4.0, https://zenodo.org/records/14963133; бас-гітара —
  AlbumDB (T. McKenzie, E. Moliner Juanpere, A. Wright; 2026), CC BY 4.0, doi:10.5281/zenodo.19683001
  (nota-live.LICENSE.txt). Змінено: записи розкладено на струни й удари, зведено в моно, стиснено Opus.
- Живий спів: хор — Choral Singing Dataset (H. Cuesta, E. Gómez, A. Martorell, F. Loáiciga; ICMPC
  2018), CC BY 4.0, doi:10.5281/zenodo.1286570; голос (соло) — VocalSet (J. Wilkins, P. Seetharaman, A. Wahl, B. Pardo;
  ISMIR 2018), CC BY 4.0, doi:10.5281/zenodo.1442513 (nota-live.LICENSE.txt). Змінено так само; чотирьох співаків
  кожної хорової партії зведено разом. Живі ноти розпаковує opus-decoder (MIT, opus-decoder-LICENSE.txt) з бібліотекою
  libopus (BSD, Xiph.Org).
- Оркестр, окремі ноти (скрипка, альт, віолончель, контрабас, флейта, гобой, кларнет, бас-кларнет,
  труба, тромбон, туба) — гобой, кларнет, бас-кларнет, труба, тромбон, піцикато скрипки, альта й віолончелі, контрабас
  щипком і варіанти скрипки, віолончелі, контрабаса й флейти — University of Iowa Electronic Music Studios, MIS: «may be used for any projects, without restrictions»
  (nota-iowa.LICENSE.txt). theremin.music.uiowa.edu/MIS.html. Звичайний звук смичкових — довгі окремі ноти TinySOL
  (CC BY 4.0, nota-tinysol.LICENSE.txt); попередні звуки смичкових — GeneralUser GS 2.0.3
  (GeneralUser-GS-LICENSE.txt) і VS Chamber Orchestra 2 Community Edition (CC0 1.0), якою звучать і флейта з тубою;
  попередня туба v4 — TinySOL.
- Голос (соло) — VocalSet (Julia Wilkins, Prem Seetharaman, Alison Wahl, Bryan Pardo; ISMIR 2018).
  CC BY 4.0 (nota-vocalset.LICENSE.txt), https://zenodo.org/records/1442513 (змінено: ноти одного співака
  вирізано з гам і довгих нот, висоту виправлено, петлі, два шари сили, стиснено; попередній голос — GeneralUser GS).
- Рояль і світле фортепіано — Salamander Grand Piano V3 (Yamaha C5), записав Alexander Holm;
  зведення FLAC — FreePats. CC BY 3.0, https://creativecommons.org/licenses/by/3.0/ —
  freepats.zenvoid.org/Piano/acoustic-grand-piano.html (nota-piano.LICENSE.txt; змінено: 9 шарів сили удару з 16,
  тиша перед ударом обрізана, кінець ноти — із затиханням, гучність записів зведено, стиснено; стук клавіш, відгук струн
  і педаль — записи того самого набору, на 6 дБ гучніші; попередній запис v2 — 5 шарів, ноти вкорочено до 6 с, у світлому
  фортепіано — еквалайзер).
- Рояль Kawai, піаніно Knight і концертна арфа — Versilian Community Sample Library (Versilian
  Studios), CC0 1.0 (CC0-1.0.txt): записи як є, звук відпускання клавіш — теж (nota-piano.LICENSE.txt); попереднє
  піаніно v2 — Yamaha (VCSL).
- Вібрафон і дзвіночки — University of Iowa Electronic Music Studios, MIS: «may be used for any
  projects, without restrictions» (nota-iowa.LICENSE.txt); дзвони, вібрафон м'якими паличками й попередні записи всіх
  трьох — Versilian Community Sample Library (Versilian Studios), CC0 1.0 (CC0-1.0.txt). Змінено: нарізано на ноти,
  зрізано інфразвук кімнати, підстроєно, зведено гучність, стиснено; нічого не синтезується.
- Хор ансамблем — хор-ансамбль із записів «Concert Choir» банку GeneralUser GS 2.0.3 (S. Christian
  Collins; змінено: сусідні записи шарами, розстройка, панорама, еквалайзер). GeneralUser-GS-LICENSE.txt.
- Хор жіночий і чоловічий — записи хорових груп Sonatina Symphonic Orchestra (Mattias
  Westlund). CC Sampling Plus 1.0, https://creativecommons.org/licenses/sampling+/1.0/ — github.com/peastman/sso
  (змінено: клацання прибрано, свої петлі, еквалайзер; у попередньому хорі v2 ноти поза записаним діапазоном
  добудовано зі збереженням формант). Низ альтів і верх тенорів — Choral Singing Dataset (H. Cuesta, E. Gómez,
  A. Martorell, F. Loáiciga; ICMPC 2018). CC BY 4.0 (nota-csd.LICENSE.txt), https://zenodo.org/records/1286570
  (змінено: місця, де партія тримає одну ноту, вирізано й зведено по чотири разом, висоту виправлено, петлі,
  еквалайзер, стиснено).
- Попередні гітари й баси — записи FreePats і Discord SFZ GM Bank (металева гітара Martin HD28 —
  Jeff Learman; бас пальцями «Killer Bass» — Karoryfer Samples). CC0 1.0. Бас-гітара пальцями й медіатором — Black And Blue Basses (Karoryfer Samples, D. Smolken), CC0 1.0: «Thunderbird», Washburn AB-95 (попередній
  бас пальцями v5). Акустична гітара арктоп — Shinyguitar (Karoryfer Samples, D. Smolken), CC0 1.0.
- Класична гітара (нейлон) — University of Iowa Electronic Music Studios, MIS (гітара Raimundo 118):
  «may be used for any projects, without restrictions». theremin.music.uiowa.edu/MIS.html
- Металева гітара (Taylor) і дванадцятиструнна — набір AG-PT-set (D. Stefani, L. Turchet;
  doi:10.5281/zenodo.10159492). CC BY 4.0 (nota-guitar-steel-v4.LICENSE.txt). Металева гітара (Fender) —
  Ella Gitauru 5 (Malaclypse the Younger). MIT (nota-guitar-steel-v3.LICENSE.txt). Електрогітари, овердрайв і
  дисторшн — набір EG-IPT (M. Fiorini, N. Brochec, J. Borg, R. Pasini; doi:10.5281/zenodo.15205644). CC BY 4.0
  (nota-guitar-egipt.LICENSE.txt). Овердрайв і дисторшн v6: звичайний звук — ноти через справжні
  педалі Boss BD-2 і ProCo RAT 2 з набору EGFxSet (H. Pedroza, G. Meza, I. R. Roman, 2022; doi:10.5281/zenodo.7044411),
  CC BY 4.0 (nota-guitar-egfx.LICENSE.txt; змінено: додано виміряний відгук колонки з мікрофонами, ноту, довшу за
  запис, продовжено її останньою секундою, зведено гучність, стиснено); приглушення долонею, флажолети й попередній
  звук v4 — записи EG-IPT; попередній звук v5 — запис овердрайву GeneralUser GS 2.0.3.
- Ударні (установки, ручна перкусія, оркестрові ударні, литаври, дерев'яна коробочка) —
  AVL Drumkits (Glen MacArthur; github.com/x42/avldrums.lv2), CC BY-SA 3.0,
  https://creativecommons.org/licenses/by-sa/3.0/ (файли наборів із цими записами поширюються на тих самих умовах);
  MuldjordKit (Lars Muldjord, DrumGizmo; зведення FreePats), CC BY 4.0; перкусія, оркестрові ударні, литаври й
  коробочка — Versilian Community Sample Library (Versilian Studios), CC0 1.0 (CC0-1.0.txt). Клавіші, яким вільного
  запису немає (27–30, 32–34, 65–66, 78–79, 85–87), — GeneralUser GS 2.0.3. Що з записами зроблено —
  nota-drums.LICENSE.txt. Нічого не синтезується.
- Саксофони — MTG Solo Saxophones (Music Technology Group, Universitat Pompeu Fabra;
  github.com/sfzinstruments/MTG.SoloSax). CC BY 4.0.
- Акордеон, баян і група туб — TinySOL: записи Ircam (Studio On Line, 1996–1999); набір
  C.-E. Cella, D. Ghisi, V. Lostanlen, F. Lévy, J. Fineberg, Y. Maresz. CC BY 4.0 (nota-tinysol.LICENSE.txt),
  https://zenodo.org/records/3685367
- Фісгармонія — Euterpea Studio Harmonium, CC0 1.0; мандоліна — G-Town Church Sampling Project (Tobias
  Marberger; SFZ — S. Christian Collins), CC Sampling Plus 1.0; англійський ріжок — Sonatina Symphonic Orchestra
  (Mattias Westlund), CC Sampling Plus 1.0.
- Усі записи змінено для програми: нарізка на ноти, петлі, шари сили, тембр і гучність (tools/soundfont).
- Простір церкви (nota-church-ir-v2.wav) — виміряний відгук церкви з бази HybridReverb2,
  Ruhr-Universität Bochum (Christian Borß, Rainer Martin); змінено (укорочено хвіст, канали хвоста
  розведено — tools/soundfont/ir_decorrelate.py). CC BY-SA 4.0 (змінений файл — теж CC BY-SA 4.0),
  https://creativecommons.org/licenses/by-sa/4.0/ — github.com/jpcima/HybridReverb2-impulse-response-database
`
await writeFile(join(lic, "README.txt"), notes)
console.log("assets →", out, (await readdir(lic)).length, "ліцензій")
