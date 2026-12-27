// Файли, які сторінка програми бере «з сайту»: рушій нот, звуковий банк,
// обробник звуку, шрифт нот — копії з ../public у .assets/ (Vite кладе їх у
// збірку як є). Плюс ліцензії всього вільного, що їде всередині програми.
//
//   node scripts/assets.mjs
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { BANKS, ensurePacks } from "./live-packs.mjs"

const here = dirname(dirname(fileURLToPath(import.meta.url)))
const pub = join(here, "..", "public")
const out = join(here, ".assets")

await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })
// У щойно клонованому репозиторії (і на GitHub) пакетів живих нот і частини банків немає — вони у випуску даних.
await ensurePacks()

const copies = [
  ["verovio", "verovio"],
  ["spessasynth", "spessasynth"],
  ["fonts/tinos", "fonts/tinos"],
  // Звуки — усі, якими інструменти грають на сайті (28.12): основний банк, простір церкви й записи справжніх
  // інструментів нижче. У вікні «Доповнення» (src/main/addons.ts) — лише попередні записи, на вибір.
  ["soundfonts/nota-gm-v1.sf3", "soundfonts/nota-gm-v1.sf3"],
  ["soundfonts/nota-church-ir-v2.wav", "soundfonts/nota-church-ir-v2.wav"],
  // Флейта-пікколо (0,6 МБ) — у самій програмі: у наборах доповнень на сайті її ще немає, а третя флейта оркестру
  // бере її за словом «Piccolo» (src/main/bundled.ts BUNDLED_OVERLAYS).
  ["soundfonts/nota-piccolo-v1.sf3", "soundfonts/nota-piccolo-v1.sf3"],
  // Оркестр із записів University of Iowa MIS (15.12, ~60 МБ): нові версії смичкових і духових — у самій програмі,
  // бо сайту немає, а записи «живіші» за набори доповнень (src/main/bundled.ts IOWA_FILES, tools/sound/iowa/README.md).
  // Смичкові v7 і альт (15.12): звичайний звук — з живим вібрато (GeneralUser GS), Айова й VSCO — варіантами в тих самих
  // файлах (tools/sound/iowa/rebank-strings.sh). Флейта v7: звичайний звук — попередній запис v5, Айова — варіантом
  // (tools/sound/iowa/rebank-winds.sh). Туба v5: звичайний звук — знову v3 (VSCO), v4 (TinySOL) — варіантом
  // (tools/sound/rebank-tuba.sh).
  // Смичкові v8 і контрабас v10 (26.12): звичайний звук банку — довгі записи окремих нот TinySOL (кожна клавіша, три
  // сили, живе вібрато музиканта); попередні звуки — варіантами в тих самих файлах (tools/sound/live/README.md).
  // Бас-кларнет v1 (26.12): окремий інструмент — записи Айови (tools/sound/iowa/build.sh bassclarinet).
  // Піцикато скрипки, альта, віолончелі (у тих самих файлах) і контрабас щипком v4 (27.12, +25 МБ): записи Айови, кожна
  // нота, три сили щипка (tools/sound/real/build-pizz.sh).
  ...["violin-v8", "viola-v8", "cello-v8", "contrabass-v10", "contrabass-pizz-v4", "trumpet-v4", "trombone-v4", "oboe-v5", "clarinet-v6", "bass-clarinet-v1", "english-horn-v2", "flute-v7", "tuba-v5"].map(
    (f) => [`soundfonts/nota-${f}.sf3`, `soundfonts/nota-${f}.sf3`],
  ),
  // Сольний голос із записів співаків VocalSet (15.12, 0,6 МБ): жіночий і чоловічий, попередній синтезатор — у тому
  // самому файлі (src/main/bundled.ts VOICE_FILE, tools/sound/vocalset/README.md).
  ["soundfonts/nota-voice-v1.sf3", "soundfonts/nota-voice-v1.sf3"],
  // Хор жіночий і чоловічий v3 (15.12, 5,1 МБ): записи SSO, а низ альтів і верх тенорів — партії живого хору Choral
  // Singing Dataset; попередній v2 — у тих самих файлах (src/main/bundled.ts CHOIR_FILES, tools/sound/csd/README.md).
  ["soundfonts/nota-choir-female-v3.sf3", "soundfonts/nota-choir-female-v3.sf3"],
  ["soundfonts/nota-choir-male-v3.sf3", "soundfonts/nota-choir-male-v3.sf3"],
  // Електрогітари (26.12, 44 МБ): овердрайв і дисторшн v6 — ноти через справжні педалі (EGFxSet), пресет загального
  // банку v5 і записи EG-IPT v4 — варіантами в тих самих файлах; чиста й джазова v5, «приглушена» v3 — приглушення
  // долонею записами цілком, без петлі (src/main/bundled.ts GUITAR_FILES, tools/sound/real/build-guitars.sh).
  ...["overdrive-v6", "distortion-v6", "clean-v5", "jazz-v5", "muted-v3"].map((f) => [`soundfonts/nota-guitar-${f}.sf3`, `soundfonts/nota-guitar-${f}.sf3`]),
  // Роялі, піаніно й арфа v3 (26.12, ~118 МБ): записи цілком — нота звучить, скільки звучала струна; рояль — 9 шарів
  // сили удару, «світле фортепіано» — ті самі ноти, вдарені сильніше, піаніно — Knight (45 записаних нот), арфа — дві
  // сили щипка. Попередні записи v2 — варіантами в тих самих файлах (src/main/bundled.ts KEYS_FILES,
  // tools/sound/real/build-keys.sh).
  ...["piano-v3", "piano-upright-v3", "piano-kawai-v3", "harp-v3"].map((f) => [`soundfonts/nota-${f}.sf3`, `soundfonts/nota-${f}.sf3`]),
  // Вібрафон, дзвіночки й дзвони v2 (27.12, ~27 МБ): кожна пластина своїм записом, дві сили удару, нота тане сама;
  // попередні записи v1 — варіантами в тих самих файлах (src/main/bundled.ts MALLET_FILES, tools/sound/real/build-keys.sh).
  ...["vibraphone-v2", "glockenspiel-v2", "bells-v2"].map((f) => [`soundfonts/nota-${f}.sf3`, `soundfonts/nota-${f}.sf3`]),
  // Бас пальцями v6 (15.12): звичайний звук — «Thunderbird», AB-95 v5 — варіантом (tools/sound/rebank-bass.sh).
  ["soundfonts/nota-bass-finger-v6.sf3", "soundfonts/nota-bass-finger-v6.sf3"],
  // Ударні v2, литаври v4, дерев'яна коробочка (26.12, ~48 МБ) — у самій програмі: клавіші установок, які досі грав
  // загальний банк, — тепер справжні записи; литаври — три сили удару й повтори; коробочка — записи замість 0,04 с
  // загального банку (src/main/bundled.ts DRUM_FILES, tools/sound/drums/README.md). Попередні набори загального банку
  // (64, 65) — теж тут: без них вибір «попередній звук» узяв би перший-ліпший записаний набір.
  ...["drums-pearl-v2", "drums-zeppelin-v2", "drums-muldjord-v2", "drums-bop-v2", "drums-rods-v2", "drums-hand-v2", "drums-orchestra-v2", "drums-legacy-v1", "drums-legacy-orch-v1", "timpani-v4", "woodblock-v1", "legacy-perc-v1"].map(
    (f) => [`soundfonts/nota-${f}.sf3`, `soundfonts/nota-${f}.sf3`],
  ),
  // Решта живих інструментів (28.12, ~95 МБ): орган, фісгармонія, акордеон, саксофони, акустичні гітари… — досі їх
  // завантажували наборами з сайту, і без набору вони грали загальним банком (src/main/bundled.ts MORE_FILES).
  ...BANKS.map((f) => [`soundfonts/${f}`, `soundfonts/${f}`]),
  // мініатюри відеоуроків для довідки «Відеоуроки й посібник» (самі відео — на сайті); ~2 МБ
  ["media/nota/thumbs", "media/nota/thumbs"],
]
for (const [from, to] of copies) {
  const src = join(pub, from)
  if (!existsSync(src)) throw new Error(`немає ${src}`)
  await mkdir(dirname(join(out, to)), { recursive: true })
  await cp(src, join(out, to), { recursive: true })
}
// Таблиця вбудованих інструментів (src/main/bundled.ts) і файли в збірці — ті самі: інструмент без файла мовчки грав би
// загальним банком, а файл без інструмента — лише зайві мегабайти.
{
  const named = new Set((await readFile(join(here, "src/main/bundled.ts"), "utf8")).match(/nota-[\w-]+\.sf3/g))
  const put = (await readdir(join(out, "soundfonts"))).filter((f) => f.endsWith(".sf3") && f !== "nota-gm-v1.sf3")
  const bad = [...[...named].filter((f) => !put.includes(f)).map((f) => `${f} — немає у збірці`), ...put.filter((f) => !named.has(f)).map((f) => `${f} — немає в bundled.ts`)]
  if (bad.length) throw new Error(`вбудовані інструменти не сходяться: ${bad.join("; ")}`)
}
// Живі ноти (26.12, власник: «Встраивай»; lib/nota/live): пакети записів живих виконань (~330 МБ), звуковий модуль і
// перелік пакетів — у самій програмі, бо сайту з доповненнями немає. Перелік пишеться з того, що справді поклали:
// інструмент, чийого пакета немає, грає банком, як раніше (lib/nota/live/player.ts liveAvailable).
{
  const live = join(pub, "live")
  await mkdir(join(out, "live"), { recursive: true })
  const packs = (await readdir(live)).filter((f) => /^nota-live-[a-z]+-v\d+\.nlp$/.test(f)).sort()
  if (!packs.length) throw new Error(`немає пакетів живих нот у ${live} (tools/sound/live/README.md)`)
  for (const f of [...packs, ...(await readdir(live)).filter((f) => /^nota-live-processor-v\d+\.js$/.test(f))]) await cp(join(live, f), join(out, "live", f))
  await writeFile(join(out, "live", "index.json"), JSON.stringify({ packs }))
}
await cp(join(here, "build", "icon.png"), join(out, "icon.png"))

// Ліцензії: власні тексти (licenses/) і ті, що лежать у самих бібліотеках.
const lic = join(out, "licenses")
await cp(join(here, "licenses"), lic, { recursive: true })
const packages = ["react", "react-dom", "lucide-react", "tailwind-merge", "clsx", "spessasynth_core", "@fontsource/jost", "@fontsource/cormorant-garamond", "pdfjs-dist"]
// тексти ліцензій записів — і тих, що в програмі, і попередніх із доповнень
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

Усередині програми — вільні програми, шрифти й звуки:

- Verovio 6.3 — малювання нот. LGPL-3.0-or-later (LGPL-3.0.txt, GPL-3.0.txt).
  Код: https://github.com/rism-digital/verovio
- SpessaSynth (spessasynth_lib 4.3.14, spessasynth_core 4.3.22) — синтезатор. Apache-2.0.
- GeneralUser GS 2.0.3 (S. Christian Collins) — звуковий банк. GeneralUser-GS-LICENSE.txt.
- Доповнення «Розпізнавання без інтернету» (завантажується окремо, за бажанням): Audiveris 5.11,
  AGPL-3.0, https://github.com/Audiveris/audiveris (код — там само), зі своєю Java (Eclipse Temurin,
  GPL-2.0 with Classpath Exception) і мовними даними Tesseract (Apache-2.0).
- Орган, струнний оркестр і його піцикато, фагот, валторна, мідна група й групи труб, тромбонів і валторн, губна
  гармоніка, блокфлейта, клавесин, тенор-саксофон із живим вібрато (у самій програмі) і попередні записи струнних,
  духових, арфи й литавр (доповнення) — записи Versilian Studios: VS Chamber Orchestra 2 Community Edition (Sam
  Gossner, Simon Dalzell; орган записав Simon Dalzell, Ivy Audio) і VCSL. CC0 1.0 (CC0-1.0.txt).
  https://github.com/sgossner/VCSL, https://github.com/sgossner/VSCO-2-CE
- Флейта-пікколо (у самій програмі) — записи VS Chamber Orchestra 2 Community Edition (Versilian Studios). CC0 1.0
  (CC0-1.0.txt). https://github.com/sgossner/VSCO-2-CE (змінено: петлі, коротший подих на початку однієї ноти,
  стиснено; попередній звук пікколо — з GeneralUser GS 2.0.3).
- Жива гра (у самій програмі: скрипка, альт, віолончель, контрабас, флейта, гобой, англійський ріжок, кларнет,
  бас-кларнет, фагот, саксофони альт і баритон, валторна, труба, тромбон, туба) — ноти з записів живих виконань:
  URMP (B. Li, X. Liu, K. Dinesh, Z. Duan, G. Sharma; University of Rochester), CC0 1.0, doi:10.5061/dryad.ng3r749;
  ChoraleBricks (S. Balke, A. Berndt, M. Müller; TISMIR 2025), CC BY 4.0, doi:10.5281/zenodo.20849469
  (nota-live.LICENSE.txt). Змінено: записи нарізано на ноти, зведено в моно, стиснено Opus; нічого не синтезується.
- Живий спів (у самій програмі): хор — Choral Singing Dataset (H. Cuesta, E. Gómez, A. Martorell, F. Loáiciga; ICMPC
  2018), CC BY 4.0, doi:10.5281/zenodo.1286570; голос (соло) — VocalSet (J. Wilkins, P. Seetharaman, A. Wahl, B. Pardo;
  ISMIR 2018), CC BY 4.0, doi:10.5281/zenodo.1442513 (nota-live.LICENSE.txt). Змінено так само; чотирьох співаків
  кожної хорової партії зведено разом. Живі ноти розпаковує opus-decoder (MIT, opus-decoder-LICENSE.txt) з бібліотекою
  libopus (BSD, Xiph.Org).
- Оркестр, окремі ноти (у самій програмі: скрипка, альт, віолончель, контрабас, флейта, гобой, кларнет, бас-кларнет,
  труба, тромбон, туба) — гобой, кларнет, бас-кларнет, труба, тромбон, піцикато скрипки, альта й віолончелі, контрабас
  щипком і варіанти скрипки, віолончелі, контрабаса й флейти — University of Iowa Electronic Music Studios, MIS: «may be used for any projects, without restrictions»
  (nota-iowa.LICENSE.txt). theremin.music.uiowa.edu/MIS.html. Звичайний звук смичкових — довгі окремі ноти TinySOL
  (CC BY 4.0, nota-tinysol.LICENSE.txt); попередні звуки смичкових — GeneralUser GS 2.0.3
  (GeneralUser-GS-LICENSE.txt) і VS Chamber Orchestra 2 Community Edition (CC0 1.0), якою звучать і флейта з тубою;
  попередня туба v4 — TinySOL.
- Голос (соло; у самій програмі) — VocalSet (Julia Wilkins, Prem Seetharaman, Alison Wahl, Bryan Pardo; ISMIR 2018).
  CC BY 4.0 (nota-vocalset.LICENSE.txt), https://zenodo.org/records/1442513 (змінено: ноти одного співака
  вирізано з гам і довгих нот, висоту виправлено, петлі, два шари сили, стиснено; попередній голос — GeneralUser GS).
- Рояль і світле фортепіано (у самій програмі) — Salamander Grand Piano V3 (Yamaha C5), записав Alexander Holm;
  зведення FLAC — FreePats. CC BY 3.0, https://creativecommons.org/licenses/by/3.0/ —
  freepats.zenvoid.org/Piano/acoustic-grand-piano.html (nota-piano.LICENSE.txt; змінено: 9 шарів сили удару з 16,
  тиша перед ударом обрізана, кінець ноти — із затиханням, гучність записів зведено, стиснено; попередній запис v2 —
  5 шарів, ноти вкорочено до 6 с, у світлому фортепіано — еквалайзер).
- Рояль Kawai, піаніно Knight і концертна арфа (у самій програмі) — Versilian Community Sample Library (Versilian
  Studios), CC0 1.0 (CC0-1.0.txt): записи як є (nota-piano.LICENSE.txt); попереднє піаніно v2 — Yamaha (VCSL).
- Вібрафон і дзвіночки (у самій програмі) — University of Iowa Electronic Music Studios, MIS: «may be used for any
  projects, without restrictions» (nota-iowa.LICENSE.txt); дзвони, вібрафон м'якими паличками й попередні записи всіх
  трьох — Versilian Community Sample Library (Versilian Studios), CC0 1.0 (CC0-1.0.txt). Змінено: нарізано на ноти,
  зрізано інфразвук кімнати, підстроєно, зведено гучність, стиснено; нічого не синтезується.
- Хор ансамблем (у самій програмі) — хор-ансамбль із записів «Concert Choir» банку GeneralUser GS 2.0.3 (S. Christian
  Collins; змінено: сусідні записи шарами, розстройка, панорама, еквалайзер). GeneralUser-GS-LICENSE.txt.
- Хор жіночий і чоловічий (у самій програмі) — записи хорових груп Sonatina Symphonic Orchestra (Mattias
  Westlund). CC Sampling Plus 1.0, https://creativecommons.org/licenses/sampling+/1.0/ — github.com/peastman/sso
  (змінено: клацання прибрано, свої петлі, еквалайзер; у попередньому хорі v2 ноти поза записаним діапазоном
  добудовано зі збереженням формант). Низ альтів і верх тенорів — Choral Singing Dataset (H. Cuesta, E. Gómez,
  A. Martorell, F. Loáiciga; ICMPC 2018). CC BY 4.0 (nota-csd.LICENSE.txt), https://zenodo.org/records/1286570
  (змінено: місця, де партія тримає одну ноту, вирізано й зведено по чотири разом, висоту виправлено, петлі,
  еквалайзер, стиснено).
- Попередні гітари й баси (доповнення) — записи FreePats і Discord SFZ GM Bank (металева гітара Martin HD28 —
  Jeff Learman; бас пальцями «Killer Bass» — Karoryfer Samples). CC0 1.0. Бас-гітара пальцями й медіатором (у самій
  програмі) — Black And Blue Basses (Karoryfer Samples, D. Smolken), CC0 1.0: «Thunderbird», Washburn AB-95 (попередній
  бас пальцями v5). Акустична гітара арктоп (у самій програмі) — Shinyguitar (Karoryfer Samples, D. Smolken), CC0 1.0.
- Класична гітара (нейлон, у самій програмі) — University of Iowa Electronic Music Studios, MIS (гітара Raimundo 118):
  «may be used for any projects, without restrictions». theremin.music.uiowa.edu/MIS.html
- Металева гітара (Taylor) і дванадцятиструнна (у самій програмі) — набір AG-PT-set (D. Stefani, L. Turchet;
  doi:10.5281/zenodo.10159492). CC BY 4.0 (nota-guitar-steel-v4.LICENSE.txt). Металева гітара (Fender) —
  Ella Gitauru 5 (Malaclypse the Younger). MIT (nota-guitar-steel-v3.LICENSE.txt). Електрогітари, овердрайв і
  дисторшн — набір EG-IPT (M. Fiorini, N. Brochec, J. Borg, R. Pasini; doi:10.5281/zenodo.15205644). CC BY 4.0
  (nota-guitar-egipt.LICENSE.txt). Овердрайв і дисторшн v6 (у самій програмі): звичайний звук — ноти через справжні
  педалі Boss BD-2 і ProCo RAT 2 з набору EGFxSet (H. Pedroza, G. Meza, I. R. Roman, 2022; doi:10.5281/zenodo.7044411),
  CC BY 4.0 (nota-guitar-egfx.LICENSE.txt; змінено: додано виміряний відгук колонки з мікрофонами, ноту, довшу за
  запис, продовжено її останньою секундою, зведено гучність, стиснено); приглушення долонею, флажолети й попередній
  звук v4 — записи EG-IPT; попередній звук v5 — запис овердрайву GeneralUser GS 2.0.3.
- Ударні (у самій програмі: установки, ручна перкусія, оркестрові ударні, литаври, дерев'яна коробочка) —
  AVL Drumkits (Glen MacArthur; github.com/x42/avldrums.lv2), CC BY-SA 3.0,
  https://creativecommons.org/licenses/by-sa/3.0/ (файли наборів із цими записами поширюються на тих самих умовах);
  MuldjordKit (Lars Muldjord, DrumGizmo; зведення FreePats), CC BY 4.0; перкусія, оркестрові ударні, литаври й
  коробочка — Versilian Community Sample Library (Versilian Studios), CC0 1.0 (CC0-1.0.txt). Клавіші, яким вільного
  запису немає (27–30, 32–34, 65–66, 78–79, 85–87), — GeneralUser GS 2.0.3. Що з записами зроблено —
  nota-drums.LICENSE.txt. Нічого не синтезується.
- Саксофони (у самій програмі) — MTG Solo Saxophones (Music Technology Group, Universitat Pompeu Fabra;
  github.com/sfzinstruments/MTG.SoloSax). CC BY 4.0.
- Акордеон, баян і група туб (у самій програмі) — TinySOL: записи Ircam (Studio On Line, 1996–1999); набір
  C.-E. Cella, D. Ghisi, V. Lostanlen, F. Lévy, J. Fineberg, Y. Maresz. CC BY 4.0 (nota-tinysol.LICENSE.txt),
  https://zenodo.org/records/3685367
- Фісгармонія (у самій програмі) — Euterpea Studio Harmonium, CC0 1.0; мандоліна — G-Town Church Sampling Project (Tobias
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
