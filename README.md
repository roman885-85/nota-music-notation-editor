# Nota — нотний редактор

[☕ Пригостити автора кавою · Buy the author a coffee](https://ko-fi.com/romanbarakov)

[Українська](#nota--нотний-редактор) · [English](#english)

**Nota** — нотний редактор для macOS і Windows: ноти зі словами кількох куплетів, живий звук кожної партії, гітара з
табулатурою й грифом, читання PDF і фото нот, MusicXML, MIDI, Guitar Pro. Той самий редактор працює й у браузері.

![Головне вікно Nota: хорал на чотири голоси зі словами, клавіатура, властивості ноти й програвач](docs/screenshots/editor.png)

**Завантажити:** [останній випуск](../../releases/latest) — macOS 11 і новіші (Apple M1 і новіші та Intel; `.pkg` і
`.dmg`) і Windows 10/11 (`.exe`), близько 0,1 ГБ. Записи інструментів програма завантажує окремо — ті, що потрібні вашим
нотам (вікно «Доповнення»); далі вони грають без інтернету. Оновлення програма пропонує сама, щойно тут з'являється новий
випуск, а нові інструменти приходять просто в «Доповнення», без нової версії програми.

| Коротко | |
| --- | --- |
| Набір | клавіатура комп'ютера, фортепіано на екрані, миша; тривалості, паузи, крапки, тріолі, ліги, форшлаги, акорди, кілька голосів на нотоносці |
| Слова | під нотами, по складах, кілька куплетів; слова куплетів можна вставити цілком |
| Знаки | динаміка й вилки, штрихи, фермати, прикраси, тремоло, повтори й вольти, сеньйо й кода, ремарки й темп, букви акордів |
| Звук | кожна партія своїм інструментом, простір зали; знаки й ремарки звучать, як у живого музиканта; метроном, відлік такту, темп і тональність |
| Гітара | ноти з табулатурою чи сама табулатура, гриф, аплікатура акордів, прийоми гри |
| Відкриває | MusicXML (`.musicxml`, `.xml`, `.mxl`), MIDI (`.mid`, `.kar`), Guitar Pro (`.gp`, `.gp3`–`.gp5`, `.gpx`), MuseScore (`.mscz`, `.mscx`), ABC, NoteWorthy (`.nwc`), MEI, Humdrum, PAE, EsAC, Volpiano; PDF і фото нот |
| Зберігає | `.nota`, MusicXML, MIDI, PDF і друк, звук WAV і MP3 |
| PDF і фото | PDF, набраний у нотній програмі, читається точно, за набором, без інтернету; скани й фото Nota читає сама, на вашому пристрої: ноти й слова під ними |
| Мови | українська, English, русский |
| Довідка | посібник у програмі й 62 короткі [відеоуроки](https://baptist.com.ua/notes/guide) |

## Набір і правка

- Нота — латинськими літерами `C D E F G A B`, кнопками «до»…«сі» чи клавішами фортепіано на екрані; тривалість —
  кнопками чи цифрами (`7` — ціла, `5` — чверть, `4` — восьма…); акорд — `Shift` + літера.
- Мишею: перетягнути ноту на інше місце, меню правою кнопкою, виділення кількох тактів — копіювати, вставити, перенести.
- Акорди, кілька голосів на одному нотоносці, партії на кількох нотоносцях (фортепіано, орган, хор).
- Тональність, розмір, повтори, вольти, переноси рядків; «Рядки як у нотах» — рядки, як у книзі.
- Нічого не губиться: після збою програма відновлює незбережене.

## Звук

- Кожна партія звучить своїм інструментом у просторі зали; гучність і панорама — для кожної партії.
- Знаки звучать: динаміка й вилки, штрихи, фермати, прикраси, ремарки (rit., accel., a tempo, cresc., dim., pizz.
  та інші) — як у живого музиканта, що грає все написане.
- Метроном, відлік такту, повтори й вольти, усі куплети, темп і тональність під час гри.
- Програвач, налаштування й усі партії — колонкою ліворуч від нот: гучність, «слухати лише її», інший інструмент — не
  спиняючи гри.
- Живі інструменти — бібліотекою у вікні «Доповнення»: струнні, духові, гітара й бас-гітара, хор і голос складають партію
  з нот, які зіграли й проспівали живі люди, а струнний оркестр і мідна група — ще й з кількох музикантів кожен; рояль, піаніно, клавесин, орган, акордеон, ударні — записи справжніх
  інструментів, нота за нотою, а в рояля й піаніно чути ще й клавіші, струни під демпфером і педаль. Завантажується лише
  потрібне: «Грати» саме скаже, чого бракує й скільки це мегабайтів. Завантажене грає без інтернету.

## Гітара

![Гітара: ноти з табулатурою, гриф і аплікатура акордів твору](docs/screenshots/guitar.png)

- Ноти з табулатурою, самі ноти чи сама табулатура — перемикач угорі.
- Гриф: клік по ладу — нота звідти; `Alt` + цифри — лад, `Alt` + `↑` `↓` — інша струна; під час гри гриф показує ноти,
  що звучать.
- Акорди твору з аплікатурою; акорд — прямо з грифа.
- Прийоми: легато (hammer-on, pull-off), слайди, підтяжки, вібрато, приглушення долонею, флажолети, «примарні» й мертві
  ноти, удар униз і вгору, расгеадо.
- Файли Guitar Pro відкриваються з усіма партіями, строєм і капо.

## PDF і фото нот

- PDF, набраний у нотній програмі, читається точно — за самими знаками набору, без інтернету.
- Скан чи фото Nota читає сама, просто на вашому пристрої — у програмі й на сайті: файл нікуди не надсилається. Першого
  разу вона запитає, чи завантажити розпізнавання (близько 0,1 ГБ), далі воно працює й без інтернету.
- Так читаються й багатосторінкові партитури оркестру: кожна система окремо, а інструменти зводяться за підписами.
- Ноти, слова під ними й знаки відкриваються для правки.

## Відеоуроки й посібник

![Довідка: відеоуроки з мініатюрами, назвами й описами, пошук; посібник розділами](docs/screenshots/lessons.png)

«Довідка → Відеоуроки й посібник…»: 62 короткі уроки з мініатюрами, назвами й описами, пошук; посібник розділами.
Уроки — без звуку: що робити, написано внизу кадру. Мініатюри лежать у самій програмі, відео — на
[сторінці уроків](https://baptist.com.ua/notes/guide).

## Перший запуск

Платного підпису Apple чи Microsoft немає:
- **macOS** — `.pkg` ставить Nota в «Програми» звичайним установником; якщо macOS питає «Відкрити?», — права кнопка
  на Nota → «Відкрити».
- **Windows** — «Windows захистила ваш ПК» → «Докладніше» → «Виконати все одно».

Оновлення програма шукає сама: під час запуску й поки відкрита. Новий установник вона завантажує сама, звіряє розмір і
SHA-256 і ставить, коли програму закривають. Одразу — «Довідка → Перевірити оновлення…» (Windows) чи «Nota →
Перевірити оновлення…» (macOS).

## Як зібрати

Потрібен Node.js 22.

```sh
cd desktop
npm ci
npm run build        # вікно й головний процес → dist/
npm start            # запустити зібране
npm run typecheck
npm run smoke        # самоперевірка: набір, збереження, вивантаження, збій, закриття (Linux — xvfb-run -a npm run smoke)
npm run dist:mac-arm64   # установники: dist:mac-arm64, dist:mac-x64, dist:win → desktop/release/
```

Перевірки в самій зібраній програмі — `desktop/scripts/*-check.mjs`, з теки `desktop`; як запускати — на початку кожної:

```sh
node scripts/editor-check.mjs                          # кнопки й клавіші редактора
node scripts/open-big-check.mjs [<файл нот>]           # велика партитура: хід «Готуємо ноти…», екран не завмирає
node scripts/library-check.mjs                         # «Доповнення»: завантаження, оновлення, старі набори
node scripts/column-check.mjs <ноти.nota> <вихід>      # колонка «Інструменти й налаштування» під час гри
node scripts/cursor-check.mjs <ноти.nota> <вихід>      # риска місця гри: видно, йде зі звуком, сторінка встигає
node scripts/site-check.mjs <ноти.nota>                # звук шматками, як на сайті: скільки скачано, без мережі, запасні шляхи
node scripts/viewer-check.mjs <ноти.nota> <вихід>      # «Інтерактивні ноти» сайту: комп'ютер, планшет, телефон (--webkit — Safari)
node scripts/viewer-check.mjs --url <адреса> <вихід>   # те саме на справжній сторінці сайту
```

Перевірки редактора й звуку — з кореня репозиторію:

```sh
node tools/scan-ts/run.mjs ../../scripts/check-nota-edit.mts      # правки нот
node tools/scan-ts/run.mjs ../nota-edit/edit-check.ts 40000 1     # 40 000 випадкових правок
node tools/scan-ts/run.mjs ../../scripts/check-nota-guitar.mts    # гітара й табулатура
node tools/sound/live/run.mjs ../../../scripts/check-nota-cursor.mts   # місце гри: годинник, такт, шлях риски
node tools/scan-ts/run.mjs ../../scripts/check-nota-scan.mts      # ноти зі скану: назви, стрій, темп, повтори тактів
node tools/library/fetch.mjs                                      # записи інструментів (0,94 ГБ) — для перевірок звуку
node tools/scan-ts/run.mjs ../../scripts/check-nota-sound.mts     # звук; без них — усе, крім їхнього вмісту
```

**Новий інструмент — без нової версії програми:** покласти запис у `public/soundfonts` чи `public/live`, описати його в
`tools/library/items.ts`, зібрати каталог (`node tools/library/build.mjs`) і викласти (`node tools/library/publish.mjs`):
файли й `library.json` стають у випуск «library», а програми бачать їх у вікні «Доповнення».

**Випуск:** підняти `version` у `desktop/package.json`, дописати зверху розділ у `desktop/CHANGES.md` і закомітити з
`[release]` в описі. GitHub (`.github/workflows/build.yml`) перевірить, збере установники для Mac і Windows і
опублікує випуск `vX.Y.Z` з описом із `CHANGES.md`. `[installers]` — ті самі установники без випуску.

## Як влаштовано

- `components/nota/`, `lib/nota/` — редактор: формат нот (`lib/nota/types.ts`), правка, малювання (Verovio), звук
  (SpessaSynth), читання й запис форматів, точне читання PDF.
- `desktop/` — програма на Electron 37 (остання версія з підтримкою macOS 11): вікна, меню, файли, друк, доповнення,
  оновлення. Докладно — [`desktop/README.md`](desktop/README.md).
- `public/` — рушій нот Verovio, звуковий рушій, шрифт нот, мініатюри уроків; сюди ж `tools/library/fetch.mjs` кладе
  записи інструментів.
- `tools/library/` — бібліотека інструментів і розпізнавання: каталог (`library.json`), збирання й викладання.
- `tools/omr/` — розпізнавання сканів і фото на пристрої людини; окрема програма з власною ліцензією (AGPL-3.0).
- `tools/scan/` — словники форм нот і шрифти URW для точного читання PDF.
- `scripts/`, `tools/nota-edit/` — перевірки.

## Вільні частини всередині

Verovio (LGPL-3.0), SpessaSynth (Apache-2.0), pdf.js (Apache-2.0), звуковий банк GeneralUser GS, шрифти Tinos і URW
(SIL OFL 1.1), записи інструментів (CC0, CC BY, CC BY-SA, CC Sampling Plus). Повний перелік з авторами, адресами й
змінами — [`desktop/scripts/assets.mjs`](desktop/scripts/assets.mjs) (у програмі — `licenses/README.txt`), тексти
ліцензій — [`desktop/licenses`](desktop/licenses).

Розпізнавання сканів — [`tools/omr`](tools/omr): Uses homr (https://github.com/liebharc/homr), licensed under AGPL-3.0;
homr model weights by the homr contributors, licensed under CC BY-SA 4.0; усі частини — у
[`NOTICE.md`](tools/omr/NOTICE.md).

---

## English

**Nota** is a music notation editor for macOS and Windows: notes with lyrics in several verses, realistic playback of
every part, guitar with tablature and a fretboard, reading PDFs and photos of sheet music, MusicXML, MIDI, Guitar Pro.
The same editor also runs in the browser.

**Download:** [latest release](../../releases/latest) — macOS 11 or later (Apple Silicon and Intel; `.pkg` and `.dmg`)
and Windows 10/11 (`.exe`), about 0.1 GB. Recordings of the instruments are downloaded separately, only the ones your
score needs (the *Add-ons* window); after that they play offline. The app offers updates by itself as soon as a new
release appears here, and new instruments simply show up in *Add-ons*, without a new version of the app.

- **Entry:** computer keyboard, on-screen piano, mouse; durations, rests, dots, tuplets, ties, grace notes, chords,
  several voices per staff; lyrics by syllables, several verses.
- **Markings:** dynamics and hairpins, articulations, fermatas, ornaments, tremolo, repeats and voltas, segno and coda,
  text directions and tempo, chord symbols.
- **Sound:** every part has its own instrument in a hall; markings and directions are played like a live musician would;
  metronome, count-in, tempo and key changes. Real instruments come as a downloadable library and then work offline:
  strings, winds, choir and solo voice are put together from notes that live musicians and singers performed; organ,
  piano, guitars, accordion and drums are note-by-note recordings of real instruments.
- **Guitar:** notation with tablature or tablature only, fretboard, chord fingerings, techniques (legato, slides, bends,
  vibrato, palm mute, harmonics, ghost and dead notes, up/down strums, rasgueado); Guitar Pro files open with all
  tracks, tuning and capo.
- **Opens** MusicXML, MIDI, Guitar Pro, MuseScore, ABC, NoteWorthy, MEI, Humdrum, PAE, EsAC, Volpiano, PDFs and photos;
  **saves** `.nota`, MusicXML, MIDI, PDF and print, WAV and MP3.
- **PDF and photos:** a PDF typeset in notation software is read exactly, offline. Scans and photos are read right on
  your device, in the app and in the browser; the file is not sent anywhere. The recognition (about 0.1 GB) is downloaded
  once, when you first need it. Orchestral scores of many pages are read the same way.
- **Languages:** Ukrainian, English, Russian. **Help:** a built-in manual and 62 short silent
  [video lessons](https://baptist.com.ua/en/notes/guide) with captions.

**First run:** there is no paid Apple or Microsoft signature. On macOS, if asked, right-click Nota → *Open*; on Windows,
*Windows protected your PC* → *More info* → *Run anyway*.

**Build:** Node.js 22; `cd desktop && npm ci && npm run build && npm start`. Checks and the release procedure are listed
in the Ukrainian section above (`[release]` in a commit message → `.github/workflows/build.yml` builds the installers
and publishes `vX.Y.Z`). Third-party parts and their licenses: [`desktop/licenses`](desktop/licenses) and
[`desktop/scripts/assets.mjs`](desktop/scripts/assets.mjs).
