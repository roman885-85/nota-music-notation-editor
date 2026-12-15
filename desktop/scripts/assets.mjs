// Файли, які сторінка програми бере «з сайту»: рушій нот, звуковий банк,
// обробник звуку, шрифт нот — копії з ../public у .assets/ (Vite кладе їх у
// збірку як є). Плюс ліцензії всього вільного, що їде всередині програми.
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

const copies = [
  ["verovio", "verovio"],
  ["spessasynth", "spessasynth"],
  ["fonts/tinos", "fonts/tinos"],
  // Зі звуків — лише основний банк і простір церкви: програма встановлюється легкою, а живі
  // інструменти людина вибирає сама у вікні «Доповнення» (src/main/addons.ts).
  ["soundfonts/nota-gm-v1.sf3", "soundfonts/nota-gm-v1.sf3"],
  ["soundfonts/nota-church-ir-v2.wav", "soundfonts/nota-church-ir-v2.wav"],
  // Флейта-пікколо (0,6 МБ) — у самій програмі: у наборах доповнень на сайті її ще немає, а третя флейта оркестру
  // бере її за словом «Piccolo» (src/main/main.ts BUNDLED_OVERLAYS).
  ["soundfonts/nota-piccolo-v1.sf3", "soundfonts/nota-piccolo-v1.sf3"],
  // Оркестр із записів University of Iowa MIS (15.12, ~60 МБ): нові версії смичкових і духових — у самій програмі,
  // бо сайту немає, а записи «живіші» за набори доповнень (src/main/main.ts IOWA_FILES, tools/sound/iowa/README.md).
  // Смичкові v7 і альт (15.12): звичайний звук — з живим вібрато (GeneralUser GS), Айова й VSCO — варіантами в тих самих
  // файлах (tools/sound/iowa/rebank-strings.sh). Флейта v7: звичайний звук — попередній запис v5, Айова — варіантом
  // (tools/sound/iowa/rebank-winds.sh). Туба v5: звичайний звук — знову v3 (VSCO), v4 (TinySOL) — варіантом
  // (tools/sound/rebank-tuba.sh). Гобой v6 (15.12, вечір): звичайний звук — загальний банк, Айова — варіантом
  // (tools/sound/iowa/rebank-oboe.sh).
  ...["violin-v7", "viola-v7", "cello-v7", "contrabass-v9", "trumpet-v4", "trombone-v4", "oboe-v6", "clarinet-v6", "flute-v7", "tuba-v5"].map(
    (f) => [`soundfonts/nota-${f}.sf3`, `soundfonts/nota-${f}.sf3`],
  ),
  // Сольний голос із записів співаків VocalSet (15.12, 0,6 МБ): жіночий і чоловічий, попередній синтезатор — у тому
  // самому файлі (src/main/main.ts VOICE_FILE, tools/sound/vocalset/README.md).
  ["soundfonts/nota-voice-v1.sf3", "soundfonts/nota-voice-v1.sf3"],
  // Хор жіночий і чоловічий v3 (15.12, 5,1 МБ): записи SSO, а низ альтів і верх тенорів — партії живого хору Choral
  // Singing Dataset; попередній v2 — у тих самих файлах (src/main/main.ts CHOIR_FILES, tools/sound/csd/README.md).
  ["soundfonts/nota-choir-female-v3.sf3", "soundfonts/nota-choir-female-v3.sf3"],
  ["soundfonts/nota-choir-male-v3.sf3", "soundfonts/nota-choir-male-v3.sf3"],
  // Овердрайв і дисторшн v5 (15.12, 12 МБ): звичайний звук — загальний банк, записи EG-IPT v4 — варіантом
  // (src/main/main.ts GUITAR_FILES, tools/sound/rebank-guitars.sh).
  ["soundfonts/nota-guitar-overdrive-v5.sf3", "soundfonts/nota-guitar-overdrive-v5.sf3"],
  ["soundfonts/nota-guitar-distortion-v5.sf3", "soundfonts/nota-guitar-distortion-v5.sf3"],
  // Бас пальцями v6 (15.12): звичайний звук — «Thunderbird», AB-95 v5 — варіантом (tools/sound/rebank-bass.sh).
  ["soundfonts/nota-bass-finger-v6.sf3", "soundfonts/nota-bass-finger-v6.sf3"],
  // Саксофон сопрано v3 (15.12, вечір, 1,9 МБ): звичайний звук — загальний банк, записи MTG v2 — варіантом
  // (src/main/main.ts SAX_FILES, tools/sound/rebank-sax-soprano.sh). Сопрано v2 є й у наборі доповнень «Саксофони» —
  // вбудований v3 стоїть над ним (overlays.ts mergeOverlays).
  ["soundfonts/nota-sax-soprano-v3.sf3", "soundfonts/nota-sax-soprano-v3.sf3"],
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
// тексти ліцензій записів для звукових доповнень (самі набори завантажуються з сайту)
for (const f of ["nota-guitar-egipt.LICENSE.txt", "nota-guitar-steel-v3.LICENSE.txt", "nota-guitar-steel-v4.LICENSE.txt", "nota-tinysol.LICENSE.txt", "nota-iowa.LICENSE.txt", "nota-vocalset.LICENSE.txt", "nota-csd.LICENSE.txt"]) await cp(join(pub, "soundfonts", f), join(lic, f))
// шрифти URW (точне читання PDF за набором — для шрифтів, не вкладених у PDF; tools/scan/urw)
await cp(join(here, "..", "tools/scan/urw/OFL.txt"), join(lic, "URW-fonts-OFL.txt"))
for (const pkg of packages) {
  const dir = join(here, "node_modules", pkg)
  const file = (await readdir(dir)).find((f) => /^licen[cs]e/i.test(f))
  if (file) await cp(join(dir, file), join(lic, `${pkg.replace(/[@/]/g, "_").replace(/^_/, "")}-LICENSE.txt`))
}
const notes = `Nota — нотний редактор церкви «Відродження» (https://baptist.com.ua)

Усередині програми — вільні програми, шрифти й звуки:

- Verovio 6.3 — малювання нот. LGPL-3.0-or-later (LGPL-3.0.txt, GPL-3.0.txt).
  Код: https://github.com/rism-digital/verovio
- SpessaSynth (spessasynth_lib 4.3.14, spessasynth_core 4.3.22) — синтезатор. Apache-2.0.
- GeneralUser GS 2.0.3 (S. Christian Collins) — звуковий банк. GeneralUser-GS-LICENSE.txt.
- Доповнення «Розпізнавання без інтернету» (завантажується окремо, за бажанням): Audiveris 5.11,
  AGPL-3.0, https://github.com/Audiveris/audiveris (код — там само), зі своєю Java (Eclipse Temurin,
  GPL-2.0 with Classpath Exception) і мовними даними Tesseract (Apache-2.0).
- Живі інструменти (доповнення: орган, струнні, духові, арфа, литаври, дзвони, клавесин, вібрафон, блокфлейта,
  оркестрові ударні, рояль Kawai, піаніно Yamaha) — записи Versilian Studios: VS Chamber Orchestra 2 Community
  Edition (Sam Gossner, Simon Dalzell; орган записав Simon Dalzell, Ivy Audio) і VCSL. CC0 1.0 (CC0-1.0.txt).
  https://github.com/sgossner/VCSL, https://github.com/sgossner/VSCO-2-CE
- Флейта-пікколо (у самій програмі) — записи VS Chamber Orchestra 2 Community Edition (Versilian Studios). CC0 1.0
  (CC0-1.0.txt). https://github.com/sgossner/VSCO-2-CE (змінено: петлі, коротший подих на початку однієї ноти,
  стиснено; попередній звук пікколо — з GeneralUser GS 2.0.3).
- Оркестр (у самій програмі: скрипка, альт, віолончель, контрабас, флейта, гобой, кларнет, труба, тромбон, туба) —
  кларнет, труба, тромбон і варіанти скрипки, віолончелі, контрабаса, флейти й гобоя — University of Iowa Electronic
  Music Studios, MIS: «may be used for any projects, without restrictions» (nota-iowa.LICENSE.txt).
  theremin.music.uiowa.edu/MIS.html. Звичайний звук смичкових і гобоя — GeneralUser GS 2.0.3 (GeneralUser-GS-LICENSE.txt),
  флейти, туби й попередні смичкові — VS Chamber Orchestra 2 Community Edition (CC0 1.0); попередня туба v4 — TinySOL
  (CC BY 4.0, nota-tinysol.LICENSE.txt).
- Голос (соло; у самій програмі) — VocalSet (Julia Wilkins, Prem Seetharaman, Alison Wahl, Bryan Pardo; ISMIR 2018).
  CC BY 4.0 (nota-vocalset.LICENSE.txt), https://zenodo.org/records/1442513 (змінено: ноти одного співака
  вирізано з гам і довгих нот, висоту виправлено, петлі, два шари сили, стиснено; попередній голос — GeneralUser GS).
- Рояль (доповнення) — Salamander Grand Piano V3 (Yamaha C5), записав Alexander Holm. CC BY 3.0,
  https://creativecommons.org/licenses/by/3.0/ — archive.org/details/SalamanderGrandPianoV3
  (змінено: 5 шарів сили удару з 16, записи вкорочено до 6 с, стиснено).
- Хор (доповнення) — хор-ансамбль із записів «Concert Choir» банку GeneralUser GS 2.0.3 (S. Christian
  Collins; змінено: сусідні записи шарами, розстройка, панорама, еквалайзер). GeneralUser-GS-LICENSE.txt.
- Хор жіночий і чоловічий (у самій програмі) — записи хорових груп Sonatina Symphonic Orchestra (Mattias
  Westlund). CC Sampling Plus 1.0, https://creativecommons.org/licenses/sampling+/1.0/ — github.com/peastman/sso
  (змінено: клацання прибрано, свої петлі, еквалайзер; у попередньому хорі v2 ноти поза записаним діапазоном
  добудовано зі збереженням формант). Низ альтів і верх тенорів — Choral Singing Dataset (H. Cuesta, E. Gómez,
  A. Martorell, F. Loáiciga; ICMPC 2018). CC BY 4.0 (nota-csd.LICENSE.txt), https://zenodo.org/records/1286570
  (змінено: місця, де партія тримає одну ноту, вирізано й зведено по чотири разом, висоту виправлено, петлі,
  еквалайзер, стиснено).
- Гітари й баси (доповнення) — записи FreePats і Discord SFZ GM Bank (металева гітара Martin HD28 —
  Jeff Learman; бас пальцями «Killer Bass» — Karoryfer Samples). CC0 1.0. Бас-гітара пальцями й медіатором —
  Black And Blue Basses (Karoryfer Samples, D. Smolken), CC0 1.0: «Thunderbird» (медіатор; ним же звучить бас
  пальцями v6, у самій програмі), Washburn AB-95 (попередній бас пальцями v5).
- Класична гітара (нейлон, доповнення) — University of Iowa Electronic Music Studios, MIS (гітара Raimundo 118):
  «may be used for any projects, without restrictions». theremin.music.uiowa.edu/MIS.html
- Металева гітара (Taylor) і дванадцятиструнна — набір AG-PT-set (D. Stefani, L. Turchet;
  doi:10.5281/zenodo.10159492). CC BY 4.0 (nota-guitar-steel-v4.LICENSE.txt). Металева гітара (Fender) —
  Ella Gitauru 5 (Malaclypse the Younger). MIT (nota-guitar-steel-v3.LICENSE.txt). Електрогітари, овердрайв і
  дисторшн — набір EG-IPT (M. Fiorini, N. Brochec, J. Borg, R. Pasini; doi:10.5281/zenodo.15205644). CC BY 4.0
  (nota-guitar-egipt.LICENSE.txt). Овердрайв і дисторшн v5 (у самій програмі): звичайний звук обох — запис овердрайву
  GeneralUser GS 2.0.3, приглушення долонею, флажолети й попередній звук v4 — записи EG-IPT.
- Ударні установки (доповнення) — AVL Drumkits (Glen MacArthur; github.com/x42/avldrums.lv2), CC BY-SA 3.0, і
  MuldjordKit (DrumGizmo, FreePats), CC BY 4.0.
- Саксофони (доповнення) — MTG Solo Saxophones (Music Technology Group, Universitat Pompeu Fabra;
  github.com/sfzinstruments/MTG.SoloSax). CC BY 4.0. Саксофон сопрано v3 (у самій програмі): звичайний звук —
  GeneralUser GS 2.0.3, попередній v2 — записи MTG.
- Акордеон, баян, туба й група туб (доповнення) — TinySOL: записи Ircam (Studio On Line, 1996–1999); набір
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
`
await writeFile(join(lic, "README.txt"), notes)
console.log("assets →", out, (await readdir(lic)).length, "ліцензій")
