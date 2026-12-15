import type { NotaDoc, NotaPart, StaffDef } from "./types"

/**
 * Інструменти для прослуховування нот: назви програм General MIDI для
 * людей і звукові банки. Спершу — власний банк нот (повний General MIDI з
 * найкращими вільними записами, tools/soundfont/README.md); поки його немає
 * на сервері — банк пісенника (менше інструментів, але звучить одразу).
 */

/** Спершу власний банк нот (public/soundfonts, приходить разом із кодом); далі — банк пісенника. */
export const NOTA_BANKS = ["/soundfonts/nota-gm-v1.sf3", "/uploads/soundfonts/hymns-sgp-gu-v1.sf3"]

/**
 * «Живі» інструменти — записи справжніх інструментів окремими невеликими банками
 * поверх основного. Вантажаться лише тоді, коли в нотах є ця програма, — щоб не
 * тягнути всім десятки мегабайт. Як зібрано й звідки записи — tools/soundfont/README.md.
 */
/** Зсув банку для попередніх записів інструментів (банк 0 старого файлу → 70; струни гітари — 41–66). */
export const PREVIOUS_BANK = 70
/**
 * Нейлон v4 — окремий варіант поряд із v3 (власник 30.09: «і 4 хай буде теж»; за замовчуванням — v3, демо 5).
 * Файл має розкладку v3 (струни 41–46, приглушені 60–66), тож зсув 57: банки 57, 98–103, 107–113, 117–123 —
 * у межах MIDI (127) і не перетинаються з v3 (0–66) і попереднім v2 (70–96), навіть коли грають разом.
 */
export const NYLON_V4_BANK = 57
/**
 * Металева гітара Martin HD28 (v2, до 04.10) — варіантом поряд із новою (v3, дредноут Fender по струнах): банки файлу
 * 0, 41–46, 60 → 57, 98–103, 117 (у межах MIDI; програма інша, ніж у нейлону v4, тож той самий зсув не заважає).
 */
export const STEEL_V2_BANK = 57
/**
 * Металева гітара Fender DG8S (v3, набір «Ella Gitauru») — варіантом. 04.10 вона пів дня була типовою, але «вухом»
 * (мережа PANNs, навчена на живих записах; ті самі ноти десяти живих записів GuitarSet) виявилась найдальшою від
 * живої гітари: мережа чує в ній фортепіано (0,39) частіше, ніж гітару (0,19), а в Martin — гітару (0,42; у живих
 * записах 0,66); власник: «все звучания гитары с металлическими струнами очень ужасно». Причина — записи набору 16 кГц
 * (нічого вище 8 кГц) і кожен лад — це запис ВІДКРИТОЇ струни, перенесений на висоту ладу.
 * Банки файлу 0, 41–46, 50–56, 60–66 → 30, 71–76, 80–86, 90–96 (у межах MIDI; у програми 25 там більше нічого).
 */
export const STEEL_V3_BANK = 30
/**
 * Електрогітари FreePats (v3, до 04.10 вечора) — варіантами поряд із записами EG-IPT (v4): банки файлів 0, 41–46, 60
 * → 57, 98–103, 117 (програми 26–28 — інші, ніж у нейлону v4 й Martin, тож той самий зсув не заважає).
 */
export const EGUITAR_V3_BANK = 57
/**
 * Металева гітара Taylor 114ce (v4, набір AG-PT-set) — типова з 04.10 (вечір) — і дванадцятиструнна з тих самих
 * записів живуть в одному файлі зі СВОЇМИ номерами банків (без зсуву): шестиструнна — банк 0 («авто»), струни 5–10
 * (STEEL_V4_STRINGS + струна), приглушення 11 і по струнах 12–17, флажолети 18 і 19–24; дванадцятиструнна — 106, 107–112, 113, 118–123
 * (tools/soundfont/guitar_twelve.mjs). Розкладка «41–46 / 60–66 зі зсувом» для програми 25 вичерпана: Martin (+57)
 * і Fender (+30) разом із типовою зайняли б майже всі банки 0–127.
 */
export const STEEL_V4_STRINGS = 4
export const STEEL_12_BANK = 106
/**
 * Другий зсув для попередніх записів — коли інструмент перезібрано вдруге, а перший попередній запис уже стоїть
 * на PREVIOUS_BANK (флейта: v1 — 70073, v3 — 104073). 104: банки файлу 0, 1, 20 → 104, 105, 124 — вільні від
 * нейлону v4 (98–103, 107–113, 117–123) і попередніх (70–96).
 */
export const PREVIOUS_BANK_2 = 104

/**
 * Набір ударних у спільному просторі номерів програм: банк 128 (так ударні позначено у SoundFont) × 1000 +
 * програма набору на 10-му каналі. Лише як ключ банку записів (NOTA_OVERLAYS, набори звуків для програми на
 * комп'ютері) — у нотах ударна партія лишається `kit: true` зі своєю програмою набору.
 */
export const DRUM_BANK = 128
export const kitOverlayProgram = (kitProgram: number): number => DRUM_BANK * 1000 + (kitProgram & 0x7f)

// Файли смичкових і духових з 03.10 (-v4/-v3/-v7) — ті самі записи звичайного звуку плюс пресети прийомів гри в
// банках 20–23 (стакато/спікато, тремоло, піцикато, сурдина; TECHNIQUES нижче, tools/soundfont/build_techniques.sh).
export const NOTA_OVERLAYS: { program: number; url: string; bank?: number }[] = [
  // Ударні установки зі справжніх записів (власник 03.10 на демо: «начебто підходить»; tools/soundfont/drum_kit.mjs):
  // кожен набір — своя записана установка, тобто свій стиль гри. Ключ — kitOverlayProgram(програма набору).
  // 0 — Black Pearl, 8 — Red Zeppelin, 32 — Blonde Bop (палички), 40 — Blonde Bop HR (м'які палички-пучки),
  // 60 — Buskman's Holiday (ручна перкусія): AVL Drumkits, Glen MacArthur, CC BY-SA 3.0; 16 — MuldjordKit
  // (DrumGizmo, зведення FreePats, CC BY 4.0). Раніше ударні грав загальний банк: великий барабан — 0,14 с запису.
  { program: 128000, url: "/soundfonts/nota-drums-pearl-v1.sf3" },
  { program: 128008, url: "/soundfonts/nota-drums-zeppelin-v1.sf3" },
  { program: 128016, url: "/soundfonts/nota-drums-muldjord-v1.sf3" },
  { program: 128032, url: "/soundfonts/nota-drums-bop-v1.sf3" },
  { program: 128040, url: "/soundfonts/nota-drums-rods-v1.sf3" },
  { program: 128060, url: "/soundfonts/nota-drums-hand-v1.sf3" },
  // Попередній звук установки («Standard» загального банку) — вибором у переліку наборів (drums.ts LEGACY_KIT).
  { program: 128064, url: "/soundfonts/nota-drums-legacy-v1.sf3" },
  // Оркестрові ударні — окремі записи VCSL (CC0): великий і малий барабани, тарілки парні й підвісна, гонг,
  // бубон, трикутник, коробочка — і записаний дріб (тремоло в нотах). Попередній набір загального банку — 65.
  { program: 128048, url: "/soundfonts/nota-drums-orchestra-v1.sf3" },
  { program: 128065, url: "/soundfonts/nota-drums-legacy-orch-v1.sf3" },
  // Саксофони — MTG Solo Saxophones (записи Music Technology Group, UPF, з Freesound; обрізав і зациклив kinwie;
  // CC BY 4.0): кожна нота — свій запис, сили p і f (у баритона ще m); tools/soundfont/build_sax.sh. Власник 03.10:
  // «деякі завантажені таби намагались підвантажити саксофон, а його в нас немає»; на демо — «місцями не дуже, але
  // для початку піде, потім доробимо». Раніше грав загальний банк (удвічі яскравіший за живий саксофон, з
  // однаковим «зашитим» вібрато на кожній ноті) — він лишився вибором: 1065.
  // v2 саксофонів, блокфлейти (v2), фагота й кларнета (v5) — 04.10: ті самі записи; до вібрато «виконавця» (колесо
  // модуляції хитає лише висоту) додано коливання гучності в такт — як у живого музиканта (±10–16 %;
  // tools/soundfont/vibrato_volume.mjs: CC 1 → modLfoToVolume, другий генератор у фазі з першим).
  // Сопрано v3 (15.12, вечір; tools/sound/rebank-sax-soprano.sh): звичайний звук — загальний банк (GeneralUser GS) —
  // ближчий до живих саксофоністів у 5 записах із 6 (tools/sound/audit/README.md); v2 — варіантом 5064, зі своїм двійником.
  { program: 64, url: "/soundfonts/nota-sax-soprano-v3.sf3" },
  { program: 5064, url: "/soundfonts/nota-sax-soprano-v3.sf3" },
  { program: 65, url: "/soundfonts/nota-sax-alto-v2.sf3" },
  { program: 66, url: "/soundfonts/nota-sax-tenor-v2.sf3" },
  { program: 67, url: "/soundfonts/nota-sax-baritone-v2.sf3" },
  { program: 1065, url: "/soundfonts/nota-legacy-sax-v1.sf3" },
  // Тенор із записаним (не доданим) вібрато і записаним стакато — VCSL «Tenor Saxophone» (CC0), інший саксофоніст:
  // власник 03.10 про саксофони — «місцями не дуже… потім доробимо». Варіантом поруч із першим тенором.
  { program: 2066, url: "/soundfonts/nota-sax-tenor-vib-v1.sf3" },
  // Клавесин, вібрафон, блокфлейта — записи VCSL (Versilian Community Sample Library, CC0); 03.10, «автономно».
  // Клавесин фламандський: регістр 8′ (звичайний), обидва регістри 8′+4′ (2006), лише 4′ (3006).
  // Вібрафон: тверді палички (звичайний), м'які (2011), смичком (3011). Блокфлейта: альт унизу, сопрано вгорі,
  // стакато — записом (банк 20). Раніше всі три грав загальний банк — він лишився вибором (1006, 1011, 1074).
  { program: 6, url: "/soundfonts/nota-harpsichord-v1.sf3" },
  { program: 2006, url: "/soundfonts/nota-harpsichord-v1.sf3" },
  { program: 3006, url: "/soundfonts/nota-harpsichord-v1.sf3" },
  { program: 11, url: "/soundfonts/nota-vibraphone-v1.sf3" },
  { program: 2011, url: "/soundfonts/nota-vibraphone-v1.sf3" },
  { program: 3011, url: "/soundfonts/nota-vibraphone-v1.sf3" },
  { program: 74, url: "/soundfonts/nota-recorder-v2.sf3" },
  { program: 1006, url: "/soundfonts/nota-legacy-more-v1.sf3" },
  { program: 1011, url: "/soundfonts/nota-legacy-more-v1.sf3" },
  { program: 1074, url: "/soundfonts/nota-legacy-more-v1.sf3" },
  // Англійський ріжок — Sonatina Symphonic Orchestra (Mattias Westlund, CC Sampling Plus 1.0): 9 записів із
  // власним вібрато виконавця (3,7 Гц, ±14 ц). Попередній звук загального банку — 1069.
  { program: 69, url: "/soundfonts/nota-english-horn-v1.sf3" },
  // Флейта-пікколо — VSCO 2 Community Edition (Versilian Studios, CC0): п'ять тягнутих записів (соль другої — соль
  // четвертої октави звучання) і стакато записом (банк 20). Попередній звук загального банку — у тому самому файлі
  // (банк 1, 1072). Флейтист партії бере пікколо за словом «Piccolo» над нотами (DOUBLINGS, midi.ts). Програма на
  // комп'ютері везе цей файл у собі (desktop/src/main/main.ts BUNDLED_OVERLAYS): у наборах доповнень його ще немає.
  { program: 72, url: "/soundfonts/nota-piccolo-v1.sf3" },
  { program: 1072, url: "/soundfonts/nota-piccolo-v1.sf3" },
  // Фісгармонія — Euterpea Studio Harmonium (Єльський університет, запис Evan Yerburgh; CC0): кожна нота — свій
  // запис (до–фа, 3,5 октави), верхи пом'якшено (−9 дБ від 3,5 кГц: запис із близького мікрофона «дзижчить»).
  // Грає й у пісеннику (lib/songbook-synth.ts). Попередній звук загального банку — 1020.
  { program: 20, url: "/soundfonts/nota-harmonium-v1.sf3" },
  // Мідна група — з тих самих записів груп, що «Труба — група», «Тромбон — група», «Туба — група» (банк 2):
  // туби внизу (до соль великої октави), тромбони посередині, труби від до-дієз першої октави. Попередня — 1061.
  { program: 61, url: "/soundfonts/nota-brass-section-v1.sf3" },
  // Світле фортепіано — той самий рояль Salamander (Yamaha C5) з піднятими верхами (+5 дБ від 1,2 кГц): заміри
  // 04.10 — другий записаний рояль (Kawai) виявився темнішим за наш, а не світлішим. Раніше грав загальний банк (1001).
  // Рояль Kawai (3000) — VCSL (CC0): м'якший, темніший; 42 записані ноти, три шари сили удару.
  // Піаніно (2000) — Yamaha (VCSL, CC0): 14 записаних нот на три шари.
  { program: 1, url: "/soundfonts/nota-piano-bright-v2.sf3" },
  { program: 3000, url: "/soundfonts/nota-piano-kawai-v2.sf3" },
  { program: 2000, url: "/soundfonts/nota-piano-upright-v2.sf3" },
  // Мандоліна / домра — запис мандоліни (G-Town Church Sampling Project, Tobias Marberger, CC Sampling Plus 1.0;
  // SFZ — S. Christian Collins). Раніше «Домра / балалайка» грала записом кото загального банку (1107).
  { program: 107, url: "/soundfonts/nota-mandolin-v1.sf3" },
  // Акордеон і баян — TinySOL (записи Ircam, Studio On Line, 1996–1999; CC BY 4.0): концертний акордеон, кожна
  // нота — свій запис (мі контроктави — до-дієз п'ятої), три сили звуку (pp, mf, ff). У наборі дублі однієї ноти —
  // різні регістри впереміш; зібрано два шляхи без стрибків тембру (tools/soundfont/tinysol_sfz.py): яскравий —
  // «Акордеон» (як на записах французького хроматичного акордеона), темний — «Баян» (як концертний акордеон у Баха
  // в Ороїца Маїса). Обидва без розливу (сухі), міх «дихає» фразою. Попередні звуки загального банку — 1021, 1023.
  { program: 21, url: "/soundfonts/nota-accordion-v1.sf3" },
  { program: 23, url: "/soundfonts/nota-bayan-v1.sf3" },
  // Губна гармоніка — Hohner Super 64 (VCSL, CC0): рівний звук, запис із вібрато (банк 24 — ним грають витримані
  // ноти, AUTO_TECHNIQUES) і запис з акцентом (банк 20 — стакато). Попередня — 1022.
  { program: 22, url: "/soundfonts/nota-harmonica-v1.sf3" },
  { program: 1021, url: "/soundfonts/nota-legacy-reeds-v1.sf3" },
  { program: 1022, url: "/soundfonts/nota-legacy-reeds-v1.sf3" },
  { program: 1023, url: "/soundfonts/nota-legacy-reeds-v1.sf3" },
  { program: 1001, url: "/soundfonts/nota-legacy-keys-v1.sf3" },
  { program: 1107, url: "/soundfonts/nota-legacy-keys-v1.sf3" },
  { program: 1020, url: "/soundfonts/nota-legacy-keys-v1.sf3" },
  { program: 1061, url: "/soundfonts/nota-legacy-keys-v1.sf3" },
  { program: 1069, url: "/soundfonts/nota-legacy-more-v1.sf3" },
  // Рояль — Salamander Grand Piano V3 (Yamaha C5, Alexander Holm, CC BY 3.0): 5 шарів сили удару
  // з 16 записаних (межі 44|45, 57|58, 85|86, 99|100 — між силами, якими грає Nota), записи через
  // малу терцію, 6 с звуку, стерео; 12,6 МБ. Раніше рояль грав загальний банк (GeneralUser GS).
  // v2 (12.12, усі чотири рояли й піаніно): затухання після відпускання клавіші — за регістром, як у живого роялю
  // (tools/soundfont/piano_release.mjs): бас 1,0→0,5 с, середина 0,5 с, від фа-дієз третьої октави демпферів немає —
  // 3–4 с. У v1 — 0,5 с на всіх клавішах: верхні ноти обривались, басові глохли різко.
  { program: 0, url: "/soundfonts/nota-piano-v2.sf3" },
  // Хор із співаків VocalSet (nota-choir-aah-v1, nota-choir-ooh-v1; tools/soundfont/vocalset_choir.mjs)
  // ВИМКНЕНО 29.09: власник — «новий хор не має нічого спільного зі звучанням хору, старий хоч
  // якось схожий — критична регресія». 3–4 окремі голоси з гам — не хор.
  // Хор-ансамбль (29.09, обрав власник — демо «4б»): записи «Concert Choir» загального банку, ще
  // два шари — сусідні записи хору (різні «співаки»), розстроєні й розведені, без опущених записів
  // у тенорах і басах, еквалайзер за записами живих хорів (tools/soundfont/choir_ensemble.mjs,
  // docs/nota/ХОР.md). І «а-а» (52), і «у-у» (53): голоси з MuseScore й Sibelius — це 53.
  { program: 52, url: "/soundfonts/nota-choir-ens-v2.sf3" },
  { program: 53, url: "/soundfonts/nota-choir-ens-v2.sf3" },
  // Трубний орган — VCSL (CC0); решта — VSCO 2 CE (CC0). Розміри — 0,2–2 МБ.
  // -v2 (29.09) у двошарових (смичкові, духові, литаври, піцикато, чотири електрогітари): межа
  // шарів сили удару з 72|73 (саме стандартна сила нот, ±3 «людського» розкиду — сусідні ноти
  // навмання то тихий запис, то гучний, стрибок 3–12 дБ) перенесена на 56|57, шари зведено за
  // гучністю (tools/soundfont/build_overlays.sh, build2; перевірка — layers_check.mjs).
  // Орган v2 (29.09, обрав власник — демо «3»): ті самі записи (VSCO 2 CE, Simon Dalzell), під
  // басом — флейта 8′, бурдон 16′ і педаль; у v1 суббасу не було зовсім (docs/nota/ОРГАН.md).
  { program: 19, url: "/soundfonts/nota-organ-v2.sf3" },
  // Попередні звуки (п. 62) — банк 1 одного файлу: хор «а-а» і «у-у» та рояль загального банку,
  // перший орган (VCSL). У списках — 1000 + програма.
  { program: 1052, url: "/soundfonts/nota-legacy-v1.sf3" },
  { program: 1053, url: "/soundfonts/nota-legacy-v1.sf3" },
  { program: 1000, url: "/soundfonts/nota-legacy-v1.sf3" },
  { program: 1019, url: "/soundfonts/nota-legacy-v1.sf3" },
  // Легато-двійники (п. 66; власник 30.09 на демо: «звук став кращим», «варіант В теж дуже непогано
  // звучить»): у хорів і смичкових банки з двійниками (tools/soundfont/legato_twin.mjs, банк + 10 у
  // тому самому файлі; записи ті самі) — хор v2, ансамбль v2, смичкові v3, контрабас v6.
  // Хор окремо жіночий і чоловічий (п. 64; власник сказав «так» на демо 30.09): записи хорових груп
  // Sonatina Symphonic Orchestra (CC Sampling Plus 1.0), банки 2 і 3 програми 52. v3 (15.12; власник: «Хоры тоже
  // улучшить»): низ альтів (до фа-дієз першої октави) і верх тенорів (від фа першої) — партії живого хору Choral
  // Singing Dataset (CC BY 4.0; tools/sound/csd/README.md). Там v2 добудовував ноти зсувом із сусідніх записів, і «вухо»
  // PANNs чуло в них сирену, гудок і терменвокс. Попередній v2 — у тих самих файлах (PREVIOUS_FEMALE_CHOIR,
  // PREVIOUS_MALE_CHOIR).
  { program: 2052, url: "/soundfonts/nota-choir-female-v3.sf3" },
  { program: 3052, url: "/soundfonts/nota-choir-male-v3.sf3" },
  { program: 5052, url: "/soundfonts/nota-choir-female-v3.sf3" },
  { program: 6052, url: "/soundfonts/nota-choir-male-v3.sf3" },
  // Сольний голос (15.12; власник: «Большие проблемы со звучанием голосов - они не естественные»): записи співаків
  // VocalSet (CC BY 4.0; tools/sound/vocalset/README.md) — жіночий (сопрано) на 85, чоловічий (баритон) — 3085
  // (MALE_VOICE); усі ноти — того самого співака, спів на «а» з природним вібрато, два шари сили, легато-двійники
  // (банк + 10). «Вухо» (PANNs, у залі) чує спів і а капела (0,01–0,02 «штучності»), а попередній синтезатор
  // загального банку — орган і терменвокс (0,26); він лишився варіантом 5085 у тому самому файлі.
  { program: 85, url: "/soundfonts/nota-voice-v1.sf3" },
  { program: 3085, url: "/soundfonts/nota-voice-v1.sf3" },
  { program: 5085, url: "/soundfonts/nota-voice-v1.sf3" },
  // Смичкові v5 (04.10, tools/soundfont/build_strings.sh): ті самі записи VSCO 2 CE, але (1) на 5–10 дБ ГУЧНІШІ —
  // скрипка, альт і оркестр звучали на 7–10 дБ тихіше за решту інструментів (гучність банку зводилась за піком
  // «чиркання» смичка однієї-двох нот, а стала частина ноти лишалась далеко під ним); (2) нота не запізнюється
  // (--lead, --settle: альт набирав звук 170–510 мс, оркестр у діапазоні скрипок — 230–540); (3) живе вібрато
  // гучності лишилось (--settleslow); (4) сусідні ноти однаково гучні (фа першої октави оркестру було на 6–11 дБ
  // тихіше за сусідні). Прийоми (спікато, тремоло, піцикато) — заново, під нову гучність. Попередні v4 — варіантами.
  { program: 48, url: "/soundfonts/nota-strings-v5.sf3" },
  { program: 49, url: "/soundfonts/nota-strings-v5.sf3" },
  // Оркестр із записів University of Iowa MIS (15.12; власник: «у всех инструментов синтетическое звучание», «качество
  // звучания не хуже клавишных»): кожна клавіша — свій запис, три шари сили (pp, mf, ff; межі 48|80 — p і mp не
  // перескакують у інший шар від метричного наголосу), висоту кожного запису виправлено; смичкові — стерео 2012 року,
  // дубль ноти вибрано по струнах так, щоб тембр не стрибав (tools/sound/iowa/README.md). Попередній звук — банк 5
  // того самого файлу (у списках 5000 + програма), його легато-двійник — банк 15; прийоми гри (банки 20–23) — попередні.
  // Смичкові v7 (15.12; власник: «За эталон брать игру реального инструмента с такими же параметрами игры»): ті самі
  // ноти, що грали живі скрипалі, альтисти, віолончелісти й контрабасисти (TRIOS; PHENICX — Моцарт, Бетховен, Брукнер,
  // Малер), Nota грала кожним варіантом, і «вухо» (PANNs) порівнювало з живим (tools/sound/audit/README.md). Записи
  // Айови (рівний звук, без вібрато) — найдальші від живих у кожному творі; найближчі — смичкові загального банку
  // (GeneralUser GS: вібрато записане, окремий запис удару смичка). Тепер вони — звичайний звук (банк 0 і двійник 10
  // файлу), Айова — варіантом 6000 + програма (банки 6 і 16), VSCO — як був, 5000 + програма (tools/sound/iowa/rebank-strings.sh).
  { program: 40, url: "/soundfonts/nota-violin-v7.sf3" },
  { program: 41, url: "/soundfonts/nota-viola-v7.sf3" },
  { program: 42, url: "/soundfonts/nota-cello-v7.sf3" },
  { program: 5040, url: "/soundfonts/nota-violin-v7.sf3" },
  { program: 5041, url: "/soundfonts/nota-viola-v7.sf3" },
  { program: 5042, url: "/soundfonts/nota-cello-v7.sf3" },
  { program: 6040, url: "/soundfonts/nota-violin-v7.sf3" },
  { program: 6042, url: "/soundfonts/nota-cello-v7.sf3" },
  // v2: артикуляція без вібрато (звучала «не тим інструментом») і два шари сили удару.
  // v3: у v2 усі записи були підписані на октаву нижче (найнижча струна E1 = 28 стояла як 16) —
  // контрабас грав октавою вище й звучав як альт. Виправлено корінь нот (tools/soundfont/harmonic_check.mjs).
  // v4: у v3 межі клавіш лишились старі — клавіші 24–47 брали запис на октаву вищий і опускали
  // його на 10–13 півтонів (глухо, повільна атака). Розмітка з нуля: кожна клавіша — найближчий
  // запис (зсув ≤ ±2, tools/soundfont/zones_check.mjs), нота звучить одразу (--settle).
  // v5: у v4 на повну грало й «чиркання» смичка на початку ноти — тепер підтягується лише тон;
  // межа шарів сили удару була на mp (64|65, стрибок +9…+13 дБ) — тепер 56|57 і шари зведено.
  // v8 (15.12): записи Айови 2012 (п'ятиструнний, до C1) — як решта смичкових вище; v7 — варіантом 5043.
  // v9 (15.12): звичайний звук — загальний банк (GeneralUser GS), як решта смичкових вище; Айова — варіантом 6043.
  { program: 43, url: "/soundfonts/nota-contrabass-v9.sf3" },
  { program: 5043, url: "/soundfonts/nota-contrabass-v9.sf3" },
  { program: 6043, url: "/soundfonts/nota-contrabass-v9.sf3" },
  { program: 45, url: "/soundfonts/nota-pizzicato-v2.sf3" },
  // Арфа v2 (04.10): ті самі записи, але нота ДОЗВУЧУЄ — у v1 запис обрізано на 4,5 с, і довга нота нижньої половини
  // арфи обривалась ще гучною (−22 дБ; tools/soundfont/tail_check.mjs). Тепер 9 с і плавне згасання.
  { program: 46, url: "/soundfonts/nota-harp-v2.sf3" },
  { program: 47, url: "/soundfonts/nota-timpani-v3.sf3" },
  // Труба й тромбон v4 (15.12) — записи Айови, як смичкові вище; v3 — варіантами 5056, 5057. Валторна Айови (без
  // кімнати, раструбом до мікрофонів) «вуху» — тромбон 0,53 / валторна 0,48 (v3 — валторна 0,73): лишилась v3.
  { program: 56, url: "/soundfonts/nota-trumpet-v4.sf3" },
  { program: 57, url: "/soundfonts/nota-trombone-v4.sf3" },
  { program: 5056, url: "/soundfonts/nota-trumpet-v4.sf3" },
  { program: 5057, url: "/soundfonts/nota-trombone-v4.sf3" },
  // Туба v4 (04.10): бас-туба TinySOL — кожна нота записана, три сили; атака як у живої (v3, VSCO: 270 мс проти
  // 50). Попередня — варіантом (PREVIOUS_BANK_2). tools/soundfont/build_tuba.sh.
  // v5 (15.12, перевірка за живим еталоном — tools/sound/audit/README.md): ті самі ноти, що грав живий тубіст (Aalto:
  // Брукнер і Малер), v3 зіграла ближче за v4 в обох записах (0,145 проти 0,182; загальний банк GM — 0,180): повільний
  // вступ v3 програвач тепер бере раніше (lib/nota/onset-lead.ts). Звичайний звук v5 — записи v3 (без записаної короткої
  // ноти: з нею v4 звучала далі від живої), v4 — варіантом 5058 (банк 5, коротка нота — 25; tools/sound/rebank-tuba.sh).
  { program: 58, url: "/soundfonts/nota-tuba-v5.sf3" },
  { program: 5058, url: "/soundfonts/nota-tuba-v5.sf3" },
  { program: 60, url: "/soundfonts/nota-horn-v3.sf3" },
  // Мідь групою (30.09, «так» власника; варіант «групи яскравіше»): ті самі записи VSCO, ще два
  // «музиканти» — сусідні записи, розстроєні на ±5 ц, розведені й трохи пізніші, еквалайзер за
  // живими церковними оркестрами (tools/soundfont/section_ensemble.mjs, docs/nota/ИНСТРУМЕНТЫ.md).
  // Банк 2 тих самих програм; типово — у партитурах духового оркестру (brassSection).
  { program: 2056, url: "/soundfonts/nota-trumpet-sec-v1.sf3" },
  { program: 2057, url: "/soundfonts/nota-trombone-sec-v1.sf3" },
  // Група туб v2 (04.10): із записів туби v4 (TinySOL) — атака 34–42 мс замість 289; попередня — варіантом.
  { program: 2058, url: "/soundfonts/nota-tuba-sec-v2.sf3" },
  { program: 2060, url: "/soundfonts/nota-horn-sec-v1.sf3" },
  // v3 (30.09, «так» власника): ті самі записи, у банку — частота вібрато 5,0–5,3 Гц (freqVibLFO), бо
  // вібрато тепер дає «виконавець» (lib/nota/midi.ts, vibratos); банк 1 того самого файлу — прежній
  // рівний звук (1068, 1070, 1071 у списках; tools/soundfont/vibrato_rate.mjs --legacy).
  // Гобой v5 (15.12) — записи Айови; рівний звук (банк 1) і попередній (банк 5) — у тому самому файлі. Фагот Айови з
  // вібрато «виконавця» «вухо» чує синтезатором (0,31 «штучності» проти 0,16 у v5) — лишився v5.
  // Гобой v6 (15.12, вечір; tools/sound/iowa/rebank-oboe.sh): звичайний звук — загальний банк (GeneralUser GS, вібрато
  // записане разом із диханням) — ближчий до живих гобоїстів у 9 записах із 10 (tools/sound/audit/README.md); записи
  // Айови — варіантом 6068; рівний звук (1068) і v4 (5068) — як були.
  { program: 68, url: "/soundfonts/nota-oboe-v6.sf3" },
  { program: 1068, url: "/soundfonts/nota-oboe-v6.sf3" },
  { program: 5068, url: "/soundfonts/nota-oboe-v6.sf3" },
  { program: 6068, url: "/soundfonts/nota-oboe-v6.sf3" },
  { program: 70, url: "/soundfonts/nota-bassoon-v5.sf3" },
  { program: 1070, url: "/soundfonts/nota-bassoon-v5.sf3" },
  // Кларнет v5 і флейта v5 (04.10): ті самі записи, але нота не запізнюється — відрізано «передмову» запису
  // (подих до тону: у до першої октави флейти звук ішов до половини гучності 225 мс, у кларнета — 120–300 мс; рояль
  // звучить за 10 мс) і вирівняно розгін (sfz_to_sf2.mjs --lead 0.02 --settle 0.08; tools/soundfont/build_onsets.sh).
  // Флейта v4 прожила добу: вирівнювання розгону гасило в ній живе вібрато гучності — у v5 воно як у записі
  // (--settleslow). Попередні записи — варіантами (PREVIOUS_BANK_2).
  // Кларнет v6 і флейта v6 (15.12) — записи Айови (флейта з вібрато, як грають в оркестрі; верх на ff у записі вищий
  // на 30–60 центів — виправлено); v5 — варіантами 5071 і 5073.
  // Флейта v7 (15.12, перевірка за живим еталоном — tools/sound/audit/README.md): ті самі ноти, що грали живі флейтисти
  // (PHENICX, Aalto, MusicDelta), попередня флейта v5 зіграла ближче за Айову в 5 записах із 7 (у середньому 0,113
  // проти 0,124) — вона знову звичайний звук (банк 0 і, як була, 5073), Айова — варіантом 6073
  // (tools/sound/iowa/rebank-winds.sh).
  { program: 71, url: "/soundfonts/nota-clarinet-v6.sf3" },
  { program: 1071, url: "/soundfonts/nota-clarinet-v6.sf3" },
  { program: 5071, url: "/soundfonts/nota-clarinet-v6.sf3" },
  { program: 73, url: "/soundfonts/nota-flute-v7.sf3" },
  { program: 5073, url: "/soundfonts/nota-flute-v7.sf3" },
  { program: 6073, url: "/soundfonts/nota-flute-v7.sf3" },
  { program: 14, url: "/soundfonts/nota-bells-v1.sf3" },
  { program: 9, url: "/soundfonts/nota-glockenspiel-v1.sf3" },
  // Гітари й баси — записи не з VSCO/VCSL (там гітари немає), а з FreePats і Discord SFZ GM
  // Bank; усе теж CC0 1.0. Приглушеної електрогітари (28) серед вільних записів не знайшлося —
  // вона й далі звучить із загального банку. Акустичний бас (32) — контрабас щипком із VSCO.
  // Нейлон v2 (30.09, власник на демо «Романс»: «дуже непогано!»): жива класична гітара Raimundo 118
  // (University of Iowa MIS, без обмежень) — кожна струна записана окремо; у банку струни 41–46, легато
  // 50–56, приглушення 60–66 (tools/soundfont/guitar_strings.mjs, GUITAR_STRINGS); банк 1 — попередній
  // нейлон FreePats (1024 у списках).
  { program: 24, url: "/soundfonts/nota-guitar-nylon-v3.sf3" },
  { program: 1024, url: "/soundfonts/nota-guitar-nylon-v3.sf3" },
  // Металева гітара v2 (04.10): той самий Martin HD28, але нота ДОЗВУЧУЄ — у v1 записи обривались (мі першої октави —
  // на 1,85 с, сі — на 1,15, ре другої — на 0,8: у наборі вони короткі й розраховані на петлю хвоста зі згасанням;
  // sfz_to_sf2.mjs --ring), на 5 дБ гучніша (була на 6,6 дБ тихіша за нейлонову), грає по струнах (пресети струн
  // 41–46 і приглушення долонею 60 — tools/soundfont/preset_alias.mjs; GUITAR_STRINGS).
  // Арктоп (2025) — Shinyguitar (Karoryfer Samples, D. Smolken; CC0): акустична гітара з металевими струнами,
  // записана мікрофоном, чотири сили удару, ноти звучать до кінця (до 8 с).
  // Металева гітара v3 (04.10, tools/soundfont/build_steel.sh): дредноут Fender DG8S із набору «Ella Gitauru»
  // (Malaclypse the Younger, ліцензія MIT — текст поруч із файлом): кожна струна записана окремо, чотири сили удару,
  // ноти звучать до кінця, приглушення долонею — записане. Металева гітара — головний інструмент табулатур власника
  // (20 доріжок із 34), а в v2 було 15 записів на всю гітару й одна сила удару. Martin (v2) — варіантом (STEEL_V2_BANK).
  // 04.10, вечір: типова — Taylor 114ce (v4; набір AG-PT-set, D. Stefani, L. Turchet; CC BY 4.0 — текст поруч із
  // файлом): кожен лад кожної струни записано окремо, три сили удару, приглушення долонею записане; за «вухом»
  // (tools/soundfont/live) — не далі від живої гітари, ніж Martin (0,089 проти 0,095), на табулатурі «Hotel
  // California» ближче до запису. У тому самому файлі — дванадцятиструнна (STEEL_12_BANK): друга струна пари — запис
  // ноти октавою вище з тоншої струни (tools/soundfont/build_taylor.sh). Martin (v2) і Fender (v3) — варіантами.
  { program: 25, url: "/soundfonts/nota-guitar-steel-v4.sf3" },
  { program: STEEL_12_BANK * 1000 + 25, url: "/soundfonts/nota-guitar-steel-v4.sf3" },
  { program: STEEL_V2_BANK * 1000 + 25, url: "/soundfonts/nota-guitar-steel-v2.sf3", bank: STEEL_V2_BANK },
  { program: STEEL_V3_BANK * 1000 + 25, url: "/soundfonts/nota-guitar-steel-v3.sf3", bank: STEEL_V3_BANK },
  { program: 2025, url: "/soundfonts/nota-guitar-archtop-v1.sf3" },
  // Електрогітари v3 (04.10): ті самі записи, що у v2, плюс пресети струн (банки 41–46) і приглушення долонею (60) —
  // гра по струнах, як у нейлонової й металевої (tools/soundfont/build_eguitars.sh, GUITAR_STRINGS). «Приглушена»
  // (GM 28) — свій файл: ті самі записи чистої гітари, що згасають за третину секунди (як жива гра з приглушенням
  // долонею); раніше її грав загальний синтезаторний банк (він лишився вибором — 1028).
  // Електрогітари v4 (04.10, вечір; tools/soundfont/build_egipt.sh): чиста, джазова й «приглушена» — набір EG-IPT
  // (Gibson SG, підсилювач EVH 5150 III, студія; Fiorini, Brochec, Borg, Pasini 2025, CC BY 4.0 — текст поруч із
  // файлами). Кожен лад кожної струни записано окремо — і відкриту ноту, і приглушену долонею: приглушення тепер
  // ЗАПИСАНЕ (власник про v3, де відкрита нота гасилась обвідною: «крайне не приемлемо»). FreePats (v3) — варіантами.
  { program: 26, url: "/soundfonts/nota-guitar-jazz-v4.sf3" },
  { program: 27, url: "/soundfonts/nota-guitar-clean-v4.sf3" },
  { program: 28, url: "/soundfonts/nota-guitar-muted-v2.sf3" },
  { program: EGUITAR_V3_BANK * 1000 + 26, url: "/soundfonts/nota-guitar-jazz-v3.sf3", bank: EGUITAR_V3_BANK },
  { program: EGUITAR_V3_BANK * 1000 + 27, url: "/soundfonts/nota-guitar-clean-v3.sf3", bank: EGUITAR_V3_BANK },
  { program: EGUITAR_V3_BANK * 1000 + 28, url: "/soundfonts/nota-guitar-muted-v1.sf3", bank: EGUITAR_V3_BANK },
  // Овердрайв і дисторшн v4 (04.10, ніч): ті самі студійні записи EG-IPT (лінійний вихід звукознімача біля
  // підставки), пропущені через знімки справжніх лампових підсилювачів із кабінетом (Neural Amp Modeler;
  // tools/soundfont/reamp.py): кожен лад кожної струни, приглушення долонею й флажолети — записи. За «вухом» риф із
  // приглушенням ближчий до живого перевантаженого рифу, ніж у FreePats (0,042 / 0,041 проти 0,062 / 0,056).
  // Овердрайв і дисторшн v5 (15.12, перевірка за живим еталоном — tools/sound/audit/README.md): ті самі ноти, що грали
  // живі гітаристи (MusicDelta: рок 80-х, брит-поп, гранж, Гендрікс, панк, спід-метал та ін., 11 записів), овердрайв
  // загального банку (GeneralUser GS) зіграв ближче за v4 в усіх 11 (0,074 проти 0,131 і 0,115), а дисторшн загального
  // банку (0,118) — не ближче за v4: тож дисторшн v5 теж звучить записом овердрайву загального банку. Звичайний звук v5 — він (банк 0 і струни 41–46), приглушення долонею й флажолети — записи
  // v4, як були (60–66, 80–86); v4 цілком — варіантом 5029, 5030 (банк 5, струни 47–52; tools/sound/rebank-guitars.sh).
  { program: 29, url: "/soundfonts/nota-guitar-overdrive-v5.sf3" },
  { program: 30, url: "/soundfonts/nota-guitar-distortion-v5.sf3" },
  { program: 5029, url: "/soundfonts/nota-guitar-overdrive-v5.sf3" },
  { program: 5030, url: "/soundfonts/nota-guitar-distortion-v5.sf3" },
  { program: EGUITAR_V3_BANK * 1000 + 29, url: "/soundfonts/nota-guitar-overdrive-v3.sf3", bank: EGUITAR_V3_BANK },
  { program: EGUITAR_V3_BANK * 1000 + 30, url: "/soundfonts/nota-guitar-distortion-v3.sf3", bank: EGUITAR_V3_BANK },
  { program: 1028, url: "/soundfonts/nota-legacy-guitar-v1.sf3" },
  // GM 32 «Acoustic Bass» — це і є контрабас щипком. v2: у v1 на одну клавішу звучали два
  // записи разом (C4 — і E2 +20, і B3 +1); тепер один запис (стереопара) на клавішу й силу удару.
  // v3: тихий мі0 гудів під нотою (чулось октавою нижче) — інша черга запису й фільтр; межа
  // шарів сили удару була на mp (64|65, стрибок +11…+15 дБ) — тепер 56|57 і шари зведено.
  { program: 32, url: "/soundfonts/nota-contrabass-pizz-v3.sf3" },
  // v2: Karoryfer «Killer Bass» (CC0, з Discord SFZ GM Bank) — записано до1–ля4, два шари сили
  // удару. У v1 (FreePats) була записана лише одна октава, вище все розтягувалось (до4 = +21).
  // v3: межа шарів у v2 стояла на стандартній силі нот (72|73) — нота навмання ставала на 8 дБ
  // гучнішою; тепер межа 56|57, шари зведено (tools/soundfont/layers_check.mjs).
  // v5 (04.10; v4 прожила пів години: до малої октави в ній звучала 0,3 с — у розмітці набору цій ноті не вказано
  // висоту, tail_check.mjs це зловив): Black And Blue Basses (Karoryfer Samples, D. Smolken; CC0) — Washburn AB-95, пальцями: кожна нота
  // свій запис (сі субконтроктави — мі першої), чотири сили удару, ноти звучать 5 с (у v3 обривались на 2,8–3,8 с,
  // а вище 1 кГц звуку не було зовсім: 1–4 кГц — −42 дБ, у живих басів — −19…−25); стакато — записом (банк 20).
  // v6 (15.12, перевірка за живим еталоном — tools/sound/audit/README.md): ті самі ноти, що грали живі басисти
  // (MusicDelta: рок, панк, гранж, кантрі, диско, фанк, регі, госпел та ін., 18 записів) — акустичний AB-95 звучав далі
  // від живої електричної бас-гітари, ніж загальний банк GM, у 14 із 18. Звичайний звук v6 — записи «Thunderbird» того
  // самого набору, що й бас медіатором v3: ближче за обидва в 17 із 18 (0,085 проти 0,134 і 0,120). Записів баса
  // пальцями, ближчих до живих, немає — бас пальцями й медіатором звучать тим самим записом.
  // AB-95 — варіантом 5033 (банк 5, стакато — банк 25; tools/sound/rebank-bass.sh).
  { program: 33, url: "/soundfonts/nota-bass-finger-v6.sf3" },
  { program: 5033, url: "/soundfonts/nota-bass-finger-v6.sf3" },
  // Медіатором v3 (04.10; v2 — та сама вада, що у v4 баса пальцями): той самий набір Black And Blue Basses — бас «Thunderbird», медіатор, датчик біля
  // підставки: кожна нота свій запис, дві сили удару. У v1 (FreePats) записано лише мі1–мі2, ноти обривались на
  // 0,7–2,9 с.
  { program: 34, url: "/soundfonts/nota-bass-pick-v3.sf3" },  // Попередні записи перероблених інструментів — варіантами (власник 30.09: «у переліку… без v3 — і з іншими
  // виправленими інструментами теж»; правило 29.09: старі звуки лишаються в списках). Файл старої версії
  // вантажиться зі зсувом банку PREVIOUS_BANK (addSoundBank(…, bankOffset)): його банк 0 стає банком 70 —
  // у списках 70000 + програма; копій файлів не треба.
  { program: 70024, url: "/soundfonts/nota-guitar-nylon-v2.sf3", bank: PREVIOUS_BANK },
  { program: NYLON_V4_BANK * 1000 + 24, url: "/soundfonts/nota-guitar-nylon-v4.sf3", bank: NYLON_V4_BANK },
  { program: 70033, url: "/soundfonts/nota-bass-finger-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70025, url: "/soundfonts/nota-guitar-steel-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70034, url: "/soundfonts/nota-bass-pick-v1.sf3", bank: PREVIOUS_BANK },
  { program: PREVIOUS_BANK_2 * 1000 + 33, url: "/soundfonts/nota-bass-finger-v3.sf3", bank: PREVIOUS_BANK_2 },
  { program: 70042, url: "/soundfonts/nota-cello-v2.sf3", bank: PREVIOUS_BANK },
  { program: 70041, url: "/soundfonts/nota-viola-v2.sf3", bank: PREVIOUS_BANK },
  { program: 70040, url: "/soundfonts/nota-violin-v2.sf3", bank: PREVIOUS_BANK },
  { program: 70048, url: "/soundfonts/nota-strings-v2.sf3", bank: PREVIOUS_BANK },
  { program: 70049, url: "/soundfonts/nota-strings-v2.sf3", bank: PREVIOUS_BANK },
  // Смичкові v4 (до 04.10): банки файлу 0, 10, 20–22 → 104, 114, 124–126.
  { program: PREVIOUS_BANK_2 * 1000 + 42, url: "/soundfonts/nota-cello-v4.sf3", bank: PREVIOUS_BANK_2 },
  { program: PREVIOUS_BANK_2 * 1000 + 41, url: "/soundfonts/nota-viola-v4.sf3", bank: PREVIOUS_BANK_2 },
  { program: PREVIOUS_BANK_2 * 1000 + 40, url: "/soundfonts/nota-violin-v4.sf3", bank: PREVIOUS_BANK_2 },
  { program: PREVIOUS_BANK_2 * 1000 + 48, url: "/soundfonts/nota-strings-v4.sf3", bank: PREVIOUS_BANK_2 },
  { program: PREVIOUS_BANK_2 * 1000 + 49, url: "/soundfonts/nota-strings-v4.sf3", bank: PREVIOUS_BANK_2 },
  { program: 70052, url: "/soundfonts/nota-choir-ens-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70053, url: "/soundfonts/nota-choir-ens-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70043, url: "/soundfonts/nota-contrabass-v5.sf3", bank: PREVIOUS_BANK },
  { program: 70032, url: "/soundfonts/nota-contrabass-pizz-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70073, url: "/soundfonts/nota-flute-v1.sf3", bank: PREVIOUS_BANK },
  { program: PREVIOUS_BANK_2 * 1000 + 73, url: "/soundfonts/nota-flute-v3.sf3", bank: PREVIOUS_BANK_2 },
  { program: PREVIOUS_BANK_2 * 1000 + 71, url: "/soundfonts/nota-clarinet-v4.sf3", bank: PREVIOUS_BANK_2 },
  { program: 70026, url: "/soundfonts/nota-guitar-jazz-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70027, url: "/soundfonts/nota-guitar-clean-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70029, url: "/soundfonts/nota-guitar-overdrive-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70030, url: "/soundfonts/nota-guitar-distortion-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70060, url: "/soundfonts/nota-horn-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70057, url: "/soundfonts/nota-trombone-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70056, url: "/soundfonts/nota-trumpet-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70058, url: "/soundfonts/nota-tuba-v1.sf3", bank: PREVIOUS_BANK },
  { program: PREVIOUS_BANK_2 * 1000 + 58, url: "/soundfonts/nota-tuba-v3.sf3", bank: PREVIOUS_BANK_2 },
  // Попередня група туб: пресет файла — банк 2, зі зсувом PREVIOUS_BANK_2 — банк 106.
  { program: (PREVIOUS_BANK_2 + 2) * 1000 + 58, url: "/soundfonts/nota-tuba-sec-v1.sf3", bank: PREVIOUS_BANK_2 },
  { program: 70045, url: "/soundfonts/nota-pizzicato-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70046, url: "/soundfonts/nota-harp-v1.sf3", bank: PREVIOUS_BANK },
  { program: 70047, url: "/soundfonts/nota-timpani-v1.sf3", bank: PREVIOUS_BANK },
]

/**
 * Попередні звуки (журнал, п. 62; власник 29.09: «при додаванні нових і перероблених інструментів
 * старі не видаляй зі списку»). Номер у списках — 1000 + програма GM; грає пресет банку 1 файлу
 * nota-legacy-v1.sf3 (tools/soundfont/legacy_bank.mjs): у MIDI — вибір банку (CC 0 = 1) і звичайна
 * програма (selectProgram). Усе, що залежить від самого інструмента (регістр, октава басових,
 * педаль, дихання), — за baseProgram.
 */
export const LEGACY_OFFSET = 1000
export const LEGACY_SOUNDS: { program: number; label: string; group: string; live: boolean }[] = [
  { program: 1052, label: "Хор «а-а» — загальний банк (попередній)", group: "Голоси", live: false },
  { program: 1053, label: "Голос «у-у» — загальний банк (попередній)", group: "Голоси", live: false },
  { program: 5085, label: "Голос (соло) — попередній (синтезатор)", group: "Голоси", live: false },
  { program: 5052, label: "Хор жіночий — попередній запис v2", group: "Голоси", live: true },
  { program: 6052, label: "Хор чоловічий — попередній запис v2", group: "Голоси", live: true },
  { program: 1000, label: "Рояль — загальний банк (попередній)", group: "Клавішні", live: false },
  { program: 1019, label: "Орган — перший запис (VCSL)", group: "Клавішні", live: true },
  { program: 1065, label: "Саксофон альт — загальний банк (попередній)", group: "Дерев'яні духові", live: false },
  { program: 1006, label: "Клавесин — загальний банк (попередній)", group: "Клавішні", live: false },
  { program: 1011, label: "Вібрафон — загальний банк (попередній)", group: "Інше", live: false },
  { program: 1074, label: "Блокфлейта — загальний банк (попередня)", group: "Дерев'яні духові", live: false },
  { program: 1069, label: "Англійський ріжок — загальний банк (попередній)", group: "Дерев'яні духові", live: false },
  { program: 1072, label: "Флейта-пікколо — загальний банк (попередня)", group: "Дерев'яні духові", live: false },
  { program: 1020, label: "Фісгармонія — загальний банк (попередня)", group: "Клавішні", live: false },
  { program: 1001, label: "Світле фортепіано — загальний банк (попереднє)", group: "Клавішні", live: false },
  { program: 1107, label: "Домра / балалайка — загальний банк (попередня)", group: "Струнні", live: false },
  { program: 1061, label: "Мідна група — загальний банк (попередня)", group: "Мідні духові", live: false },
  { program: 1028, label: "Електрогітара (приглушена) — загальний банк (попередня)", group: "Гітари", live: false },
  { program: 1021, label: "Акордеон — загальний банк (попередній)", group: "Клавішні", live: false },
  { program: 1023, label: "Баян — загальний банк (попередній)", group: "Клавішні", live: false },
  { program: 1022, label: "Губна гармоніка — загальний банк (попередня)", group: "Дерев'яні духові", live: false },
  { program: 1068, label: "Гобой — рівний звук (попередній)", group: "Дерев'яні духові", live: true },
  { program: 1071, label: "Кларнет — рівний звук (попередній)", group: "Дерев'яні духові", live: true },
  { program: 1070, label: "Фагот — рівний звук (попередній)", group: "Дерев'яні духові", live: true },
  { program: 1024, label: "Гітара (нейлон) — FreePats (попередня)", group: "Гітари", live: true },
  { program: 70024, label: "Гітара (нейлон) — попередній запис v2", group: "Гітари", live: true },
  { program: NYLON_V4_BANK * 1000 + 24, label: "Гітара (нейлон) — v4, яскравіша середина (за записом Теслова)", group: "Гітари", live: true },
  { program: STEEL_12_BANK * 1000 + 25, label: "Гітара 12-струнна", group: "Гітари", live: true },
  { program: STEEL_V2_BANK * 1000 + 25, label: "Гітара (метал) — Martin HD28 (попередній запис v2)", group: "Гітари", live: true },
  { program: STEEL_V3_BANK * 1000 + 25, label: "Гітара (метал) — Fender DG8S (запис v3: чотири сили удару, глухіша)", group: "Гітари", live: true },
  { program: EGUITAR_V3_BANK * 1000 + 26, label: "Електрогітара (джаз) — попередній запис v3 (FreePats)", group: "Гітари", live: true },
  { program: EGUITAR_V3_BANK * 1000 + 27, label: "Електрогітара (чиста) — попередній запис v3 (FreePats)", group: "Гітари", live: true },
  { program: EGUITAR_V3_BANK * 1000 + 28, label: "Електрогітара (приглушена) — попередній запис v1 (чиста нота, що швидко згасає)", group: "Гітари", live: true },
  { program: EGUITAR_V3_BANK * 1000 + 29, label: "Електрогітара (овердрайв) — попередній запис v3 (FreePats)", group: "Гітари", live: true },
  { program: EGUITAR_V3_BANK * 1000 + 30, label: "Електрогітара (дисторшн) — попередній запис v3 (FreePats)", group: "Гітари", live: true },
  { program: 5029, label: "Електрогітара (овердрайв) — попередній запис v4 (EG-IPT)", group: "Гітари", live: true },
  { program: 5030, label: "Електрогітара (дисторшн) — попередній запис v4 (EG-IPT)", group: "Гітари", live: true },
  { program: 70025, label: "Гітара (метал) — попередній запис v1 (нота обривається)", group: "Гітари", live: true },
  { program: 70033, label: "Бас-гітара (пальцями) — попередній запис v1", group: "Гітари", live: true },
  { program: PREVIOUS_BANK_2 * 1000 + 33, label: "Бас-гітара (пальцями) — попередній запис v3", group: "Гітари", live: true },
  { program: 5033, label: "Бас-гітара (пальцями) — попередній запис v5 (акустична AB-95)", group: "Гітари", live: true },
  { program: 70034, label: "Бас-гітара (медіатором) — попередній запис v1", group: "Гітари", live: true },
  { program: 5040, label: "Скрипка — попередній запис v5", group: "Струнні", live: true },
  { program: 5041, label: "Альт — попередній запис v5", group: "Струнні", live: true },
  { program: 5042, label: "Віолончель — попередній запис v5", group: "Струнні", live: true },
  { program: 5043, label: "Контрабас (смичок) — попередній запис v7", group: "Струнні", live: true },
  { program: 6040, label: "Скрипка — записи Айови (кожна нота, рівний звук, v6)", group: "Струнні", live: true },
  { program: 6042, label: "Віолончель — записи Айови (кожна нота, рівний звук, v6)", group: "Струнні", live: true },
  { program: 6043, label: "Контрабас (смичок) — записи Айови (кожна нота, рівний звук, v8)", group: "Струнні", live: true },
  { program: 70042, label: "Віолончель — попередній запис v2", group: "Струнні", live: true },
  { program: 70041, label: "Альт — попередній запис v2", group: "Струнні", live: true },
  { program: 70040, label: "Скрипка — попередній запис v2", group: "Струнні", live: true },
  { program: 70048, label: "Струнний оркестр — попередній запис v2", group: "Струнні", live: true },
  { program: 70049, label: "Струнні повільні — попередній запис v2", group: "Струнні", live: true },
  { program: PREVIOUS_BANK_2 * 1000 + 42, label: "Віолончель — попередній запис v4 (тихіша)", group: "Струнні", live: true },
  { program: PREVIOUS_BANK_2 * 1000 + 41, label: "Альт — попередній запис v4 (тихіший, нота починається повільніше)", group: "Струнні", live: true },
  { program: PREVIOUS_BANK_2 * 1000 + 40, label: "Скрипка — попередній запис v4 (тихіша)", group: "Струнні", live: true },
  { program: PREVIOUS_BANK_2 * 1000 + 48, label: "Струнний оркестр — попередній запис v4 (тихіший, нота починається повільніше)", group: "Струнні", live: true },
  { program: PREVIOUS_BANK_2 * 1000 + 49, label: "Струнні повільні — попередній запис v4 (тихіші)", group: "Струнні", live: true },
  { program: 70052, label: "Хор «а-а» — попередній запис v1", group: "Голоси", live: true },
  { program: 70053, label: "Голос «у-у» — попередній запис v1", group: "Голоси", live: true },
  { program: 70043, label: "Контрабас (смичок) — попередній запис v5", group: "Струнні", live: true },
  { program: 70032, label: "Контрабас (щипком) — попередній запис v1", group: "Струнні", live: true },
  { program: 5073, label: "Флейта — попередній запис v5", group: "Дерев'яні духові", live: true },
  { program: 6073, label: "Флейта — записи Айови (v6)", group: "Дерев'яні духові", live: true },
  { program: 5068, label: "Гобой — попередній запис v4", group: "Дерев'яні духові", live: true },
  { program: 6068, label: "Гобой — записи Айови (v5)", group: "Дерев'яні духові", live: true },
  { program: 5064, label: "Саксофон сопрано — попередній запис v2", group: "Дерев'яні духові", live: true },
  { program: 5071, label: "Кларнет — попередній запис v5", group: "Дерев'яні духові", live: true },
  { program: 70073, label: "Флейта — попередній запис v1", group: "Дерев'яні духові", live: true },
  { program: PREVIOUS_BANK_2 * 1000 + 73, label: "Флейта — попередній запис v3 (нота починається повільніше)", group: "Дерев'яні духові", live: true },
  { program: PREVIOUS_BANK_2 * 1000 + 71, label: "Кларнет — попередній запис v4 (нота починається повільніше)", group: "Дерев'яні духові", live: true },
  { program: 70026, label: "Електрогітара (джаз) — попередній запис v1", group: "Гітари", live: true },
  { program: 70027, label: "Електрогітара (чиста) — попередній запис v1", group: "Гітари", live: true },
  { program: 70029, label: "Електрогітара (овердрайв) — попередній запис v1", group: "Гітари", live: true },
  { program: 70030, label: "Електрогітара (дисторшн) — попередній запис v1", group: "Гітари", live: true },
  { program: 5057, label: "Тромбон — попередній запис v3", group: "Мідні духові", live: true },
  { program: 5056, label: "Труба — попередній запис v3", group: "Мідні духові", live: true },
  { program: 70060, label: "Валторна — попередній запис v1", group: "Мідні духові", live: true },
  { program: 70057, label: "Тромбон — попередній запис v1", group: "Мідні духові", live: true },
  { program: 70056, label: "Труба — попередній запис v1", group: "Мідні духові", live: true },
  { program: 70058, label: "Туба — попередній запис v1", group: "Мідні духові", live: true },
  { program: PREVIOUS_BANK_2 * 1000 + 58, label: "Туба — попередній запис v3 (нота починається повільніше)", group: "Мідні духові", live: true },
  { program: 5058, label: "Туба — попередній запис v4 (TinySOL)", group: "Мідні духові", live: true },
  { program: (PREVIOUS_BANK_2 + 2) * 1000 + 58, label: "Туба — група, попередній запис v1 (нота починається повільніше)", group: "Мідні духові", live: true },
  { program: 70045, label: "Піцикато — попередній запис v1", group: "Струнні", live: true },
  { program: 70046, label: "Арфа — попередній запис v1 (довга нота обривається)", group: "Струнні", live: true },
  { program: 70047, label: "Литаври — попередній запис v1", group: "Інше", live: true },
]

/**
 * Варіанти звуку інструмента — номер у списках: банк × 1000 + програма GM (1052 — банк 1,
 * програма 52). Банк 1 — попередні звуки; 2 і 3 — жіночий і чоловічий хор (п. 64).
 */
export const VARIANT_STEP = 1000

/** Програма General MIDI інструмента (для варіантів — та, чий це варіант). */
export function baseProgram(program: number): number {
  return program >= VARIANT_STEP ? program % VARIANT_STEP : program
}

/** Номер банку (CC 0) для програми: звичайні — 0, варіанти — номер тисячі (1052 → банк 1). */
export function bankOfProgram(program: number): number {
  return program >= VARIANT_STEP ? Math.floor(program / VARIANT_STEP) : 0
}

/** Поставити каналу інструмент: вибір банку, потім програма (для попередніх звуків — банк 1). */
export function selectProgram(synth: { controllerChange(channel: number, controller: number, value: number): void; programChange(channel: number, program: number): void }, channel: number, program: number) {
  synth.controllerChange(channel, 0, bankOfProgram(program))
  synth.programChange(channel, baseProgram(program) & 0x7f)
}

/**
 * Хор окремо жіночими й чоловічими голосами (журнал, п. 64; власник 29.09: «для звучання хору
 * додати окремо жіночий і чоловічий»). Записи хорових груп SSO: жіноча — G4–C6, чоловіча — G2–F#4;
 * ноти альтів нижче G4 і тенорів від F4 — з 15.12 партії живого хору Choral Singing Dataset
 * (tools/sound/csd/README.md); до того їх добудовував зсув зі збереженням формант (v2,
 * tools/soundfont/choir_extend.py, docs/nota/ХОР.md) — він лишився варіантом PREVIOUS_*_CHOIR.
 */
export const FEMALE_CHOIR = 2052
export const MALE_CHOIR = 3052
/** Попередні хори v2 (SSO з добудованими нотами) — банки 5 і 6 тих самих файлів v3. */
export const PREVIOUS_FEMALE_CHOIR = 5052
export const PREVIOUS_MALE_CHOIR = 6052
/** Чоловічий сольний голос (15.12): баритон, той самий файл, що й жіночий (85), банк 3. */
export const MALE_VOICE = 3085
/**
 * Чи звучать жіночий і чоловічий хор (власник сказав «так» на демо 30.09): у списках і в хорових
 * партитурах — сопрано й альти жіночим хором, тенори й баси чоловічим. false — усе, як до 30.09.
 */
export const CHOIR_SECTIONS = true

/**
 * Легато-двійники (п. 66, tools/soundfont/legato_twin.mjs): той самий інструмент, але записи
 * починаються з «тіла» звуку, без записаного вступання (80–200 мс, поки співаки чи смичок
 * розгортають звук). Ними грається нота всередині зв'язної фрази — голос не вступає наново з
 * тиші на кожній ноті; першу ноту фрази й повторену ноту — звичайним. Двійник — у тому самому
 * файлі банку, банк + 10.
 */
export const LEGATO_TWIN: Record<number, number> = Object.fromEntries(
  // 64–67 — саксофони (03.10): ноти під лігою — без записаної атаки язиком, зв'язно (у духових двійник грає
  // лише під лігою: ноти без знаків вони беруть язиком, articulationOf у lib/nota/midi.ts).
  // Сопрано v3 (15.12, вечір): звичайний звук — загальний банк, без двійника; двійник v2 — у 5064 (банк 15).
  // 5040–5043 — попередні смичкові (15.12): їхні двійники — банк 15 файлів v6/v8, як і грали до заміни.
  // 15.12: смичкові v7 — 5041 (альт VSCO, банк 15) і записи Айови 6040–6043 (банк 16).
  // Звичайний звук смичкових v7 (40–43, загальний банк) — без двійника (15.12, перевірка за живим еталоном —
  // tools/sound/audit/README.md): ті самі ноти, що грали живі музиканти (TRIOS, PHENICX), без двійника ближчі до них
  // (скрипка 0,149 → 0,142, віолончель 0,140 → 0,126, контрабас 0,122 → 0,114; альт — без двійника й без випередження
  // атаки, 0,158 → 0,137). Двійник (банк 10) у файлах лишився.
  // 85 і MALE_VOICE — сольний голос (15.12): співак, як і хор, не вступає наново на кожній ноті фрази.
  // Попередні хори v2 (15.12) — зі своїми двійниками, як і грали (банки 15 і 16 файлів v3).
  [48, 49, 52, 53, 5064, 65, 66, 67, FEMALE_CHOIR, MALE_CHOIR, PREVIOUS_FEMALE_CHOIR, PREVIOUS_MALE_CHOIR, 85, MALE_VOICE, 5040, 5041, 5042, 5043, 6040, 6042, 6043].map(
    (p) => [p, p + 10000],
  ),
)
/**
 * Прийоми гри, записані окремими пресетами (tools/soundfont/build_techniques.sh; власник 03.10: «враховувати
 * різні стилі гри й різні методи, це стосується всіх інструментів»): «short» — стакато духових і спікато
 * смичкових (справжня коротка нота, а не обрізана тягнута), «trem» — тремоло смичком, «pizz» — щипком,
 * «mute» — із сурдиною. Що саме звучить прийомом, вирішують ноти: крапка стакато чи спікато, три риски тремоло,
 * слова «pizz.» … «arco», «con sord.» … «senza sord.» (lib/nota/directions.ts).
 */
export type Technique = "short" | "trem" | "pizz" | "mute" | "vib" | "vibleg"
export const TECHNIQUE_KINDS: Technique[] = ["short", "trem", "pizz", "mute", "vib", "vibleg"]
/**
 * Прийоми, яких у нотах не пишуть, — їх вибирає «виконавець» (lib/nota/midi.ts): «vib» — витримана нота записом із
 * живим вібрато музиканта, «vibleg» — те саме всередині зв'язної фрази (без записаної атаки, як легато-двійник).
 * Живе вібрато — це не лише висота: гучність і тембр «дихають» разом із нею (у губної гармоніки гучність ходить на
 * 12–36 %, 5 разів на секунду). Колесо модуляції синтезатора (VIBRATO у midi.ts) хитає тільки висоту — саме це й
 * чути як «синтезатор»; тому де в інструмента вібрато записане, витримані ноти граються записом, а короткі —
 * звичайним рівним.
 */
export const AUTO_TECHNIQUES: Technique[] = ["vib", "vibleg"]
/** Банк пресета прийому у файлі інструмента (програма та сама). */
export const TECHNIQUE_BANK: Record<Technique, number> = { short: 20, trem: 21, pizz: 22, mute: 23, vib: 24, vibleg: 34 }
const inFile = (program: number, ...kinds: Technique[]): Partial<Record<Technique, number>> =>
  Object.fromEntries(kinds.map((k) => [k, TECHNIQUE_BANK[k] * 1000 + program]))
/**
 * Яким пресетом грає прийом: програма інструмента → прийом → програма пресета (банк × 1000 + програма).
 * Піцикато струнного оркестру й контрабаса — окремі інструменти (45 і 32, свої файли).
 */
export const TECHNIQUES: Record<number, Partial<Record<Technique, number>>> = {
  40: inFile(40, "short", "trem", "pizz"),
  // Литаври: тремоло (три риски) — записаний дріб.
  47: inFile(47, "trem"),
  41: inFile(41, "short", "trem", "pizz"),
  42: inFile(42, "short", "trem", "pizz"),
  43: { ...inFile(43, "short", "trem"), pizz: 32 },
  48: { ...inFile(48, "short", "trem"), pizz: 45 },
  49: { ...inFile(49, "short", "trem"), pizz: 45 },
  56: inFile(56, "short", "mute"),
  57: inFile(57, "short"),
  // Туба v5 (15.12): звичайний звук — записи v3 без записаної короткої ноти; v4 (5058) — зі своєю, як грала.
  5058: inFile(5058, "short"),
  60: inFile(60, "short", "mute"),
  68: inFile(68, "short"),
  // Записи Айови (6068, звичайний звук гобоя до 15.12, вечір) — зі стакато v4, як і грали.
  6068: { short: 20068 },
  // Фагот — без стакато записом (15.12, перевірка за живим еталоном): у тріо Люсьє (TRIOS) живий фаготист грає
  // багато коротких відривистих нот, і записане стакато віддаляло від нього (0,23 проти 0,17 звичайним звуком,
  // укороченим); у Моцарта (PHENICX) — однаково. Пресет 20:70 лишився у файлі.
  71: inFile(71, "short"),
  72: inFile(72, "short"),
  73: inFile(73, "short"),
  74: inFile(74, "short"),
  // Варіант тенора VCSL (2066): стакато записано тим самим саксофоністом.
  2066: { short: 20066 },
  // Бас-гітара пальцями v5 (AB-95, тепер варіант 5033): стакато — записом. У звичайного звуку v6 («Thunderbird») записаного
  // стакато немає — коротка нота грається тим самим записом, обрізаним (замір: записане стакато AB-95 не наближало до
  // живих басистів).
  5033: inFile(5033, "short"),
  // Губна гармоніка (Hohner Super 64, VCSL): витримані ноти — записом із вібрато, стакато — записом з акцентом.
  22: inFile(22, "short", "vib"),
}
/**
 * Найкоротша нота (с), яку грає запис із живим вібрато (TECHNIQUES.vib): коротші музикант веде рівно.
 * Немає запису — немає й числа (тоді вібрато, якщо є, додає колесо модуляції).
 */
export const RECORDED_VIBRATO_MIN: Record<number, number> = {
  22: 0.5,
}
/**
 * Гучність каналу прийому до звичайного пресета, дБ — там, де прийом грає окремий інструмент зі своєю гучністю
 * (у файлі інструмента прийоми зведено при збиранні: build_techniques.sh). Піцикато оркестру й контрабаса на тій
 * самій фразі звучало на 5 і 1 дБ гучніше за гру смичком (а щипок тихіший: замір 03.10, tools/soundfont) — тут
 * −10 і −6 дБ: щипок на 5 дБ тихіший за смичок, як і в зібраних банках скрипки, альта й віолончелі.
 * 04.10: оркестр v5 став на 9,4 дБ гучнішим (був тихіший за всі інструменти) — піцикато тепер саме на 4,4 дБ тихіше
 * за смичок; до 5 дБ — ще −1.
 */
export const TECHNIQUE_LEVEL_DB: Record<number, Partial<Record<Technique, number>>> = {
  43: { pizz: -6 },
  48: { pizz: -1 },
  49: { pizz: -1 },
}
/** Гучність каналу (CC 7) для прийому: 100 — як у партії; тихіше — за TECHNIQUE_LEVEL_DB (крива гучності GM: 40·lg). */
export function techniqueVolume(program: number, technique: Technique): number {
  const db = TECHNIQUE_LEVEL_DB[program]?.[technique] ?? 0
  return Math.max(1, Math.min(127, Math.round(100 * 10 ** (db / 40))))
}
/** Пресет прийому для інструмента рядка; немає — прийом грається, як раніше (обрізана нота, повтори). */
export function techniqueProgram(program: number, technique: Technique): number | undefined {
  return TECHNIQUES[program]?.[technique]
}
/** Канали прийомів рядка з їхніми пресетами — для мікшера й звукового файлу (той самий інструмент, що в рядку). */
export function techniqueChannelPrograms(line: { techChannels?: Partial<Record<Technique, number>> }, program: number): { channel: number; program: number }[] {
  return TECHNIQUE_KINDS.flatMap((k) => {
    const channel = line.techChannels?.[k]
    return channel === undefined ? [] : [{ channel, program: techniqueProgram(program, k) ?? program }]
  })
}

/**
 * Гітара по струнах (п. 70, tools/soundfont/guitar_strings.mjs): у банку гітари кожна струна — свій
 * пресет (струна s — банк strings + s; у кожної свій тембр, записано окремо), приглушення долонею — банк
 * muted. Програвач дає кожній струні свій канал: нова нота на струні глушить попередню, легато й слайд —
 * вигином висоти на тій самій струні, без нового щипка (lib/nota/midi.ts, guitarTracks). open — висота
 * відкритих струн 1–6 (1 — найтонша).
 * mutedStrings — у банку є приглушення долонею ПО СТРУНАХ (струна s — банк mutedStrings + s): приглушена нота грає
 * на каналі своєї струни цим пресетом — записом саме цього ладу цієї струни (електрогітари v4: набір EG-IPT). Без
 * нього всі приглушені ноти йдуть одним каналом пресетом muted, де нота береться зі струни першої позиції: квінтакорд
 * на 5–7-му ладу басових струн звучав записами тонших струн біля поріжка.
 * harmonicStrings — у банку є ЗАПИСАНІ флажолети по струнах (струна s — банк harmonicStrings + s; клавіша — висота,
 * що звучить): нота з прийомом «флажолет» грає ними. Без нього флажолет — звичайна нота, лише тихіша.
 */
export const GUITAR_STRINGS: Record<number, { open: number[]; strings: number; muted: number; mutedStrings?: number; harmonicStrings?: number }> = {
  24: { open: [64, 59, 55, 50, 45, 40], strings: 40, muted: 60, mutedStrings: 60 },
  // Металева гітара — Taylor (v4): струни — банки 5–10, приглушення долонею записане (11, 12–17). У Martin (v2,
  // варіант STEEL_V2_BANK) записи не по струнах: пресети струн ведуть на той самий інструмент, приглушення — той
  // самий запис, що швидко згасає. Fender (v3, STEEL_V3_BANK): записи відкритих струн, приглушення записане.
  25: { open: [64, 59, 55, 50, 45, 40], strings: STEEL_V4_STRINGS, muted: STEEL_V4_STRINGS + 7, mutedStrings: STEEL_V4_STRINGS + 7, harmonicStrings: STEEL_V4_STRINGS + 14 },
  // Електрогітари v4 (04.10, набір EG-IPT): чиста, джазова, «приглушена», овердрайв і дисторшн — кожен лад кожної
  // струни записано окремо, приглушення долонею (61–66) і флажолети (81–86) теж (tools/soundfont/build_egipt.sh).
  // FreePats (v3, варіанти EGUITAR_V3_BANK): пресети струн на той самий інструмент, приглушення — банк 60.
  26: { open: [64, 59, 55, 50, 45, 40], strings: 40, muted: 60, mutedStrings: 60, harmonicStrings: 80 },
  27: { open: [64, 59, 55, 50, 45, 40], strings: 40, muted: 60, mutedStrings: 60, harmonicStrings: 80 },
  28: { open: [64, 59, 55, 50, 45, 40], strings: 40, muted: 60, mutedStrings: 60 },
  29: { open: [64, 59, 55, 50, 45, 40], strings: 40, muted: 60, mutedStrings: 60, harmonicStrings: 80 },
  30: { open: [64, 59, 55, 50, 45, 40], strings: 40, muted: 60, mutedStrings: 60, harmonicStrings: 80 },
  // Попередні овердрайв і дисторшн v4 (EG-IPT) у файлах v5: струни — банки 47–52, приглушення й флажолети — ті самі.
  5029: { open: [64, 59, 55, 50, 45, 40], strings: 46, muted: 60, mutedStrings: 60, harmonicStrings: 80 },
  5030: { open: [64, 59, 55, 50, 45, 40], strings: 46, muted: 60, mutedStrings: 60, harmonicStrings: 80 },
  [NYLON_V4_BANK * 1000 + 24]: { open: [64, 59, 55, 50, 45, 40], strings: NYLON_V4_BANK + 40, muted: NYLON_V4_BANK + 60, mutedStrings: NYLON_V4_BANK + 60 },
  [STEEL_V2_BANK * 1000 + 25]: { open: [64, 59, 55, 50, 45, 40], strings: STEEL_V2_BANK + 40, muted: STEEL_V2_BANK + 60 },
  [STEEL_V3_BANK * 1000 + 25]: { open: [64, 59, 55, 50, 45, 40], strings: STEEL_V3_BANK + 40, muted: STEEL_V3_BANK + 60, mutedStrings: STEEL_V3_BANK + 60 },
  [STEEL_12_BANK * 1000 + 25]: { open: [64, 59, 55, 50, 45, 40], strings: STEEL_12_BANK, muted: STEEL_12_BANK + 7, mutedStrings: STEEL_12_BANK + 11, harmonicStrings: STEEL_V4_STRINGS + 14 },
  [EGUITAR_V3_BANK * 1000 + 26]: { open: [64, 59, 55, 50, 45, 40], strings: EGUITAR_V3_BANK + 40, muted: EGUITAR_V3_BANK + 60 },
  [EGUITAR_V3_BANK * 1000 + 27]: { open: [64, 59, 55, 50, 45, 40], strings: EGUITAR_V3_BANK + 40, muted: EGUITAR_V3_BANK + 60 },
  [EGUITAR_V3_BANK * 1000 + 29]: { open: [64, 59, 55, 50, 45, 40], strings: EGUITAR_V3_BANK + 40, muted: EGUITAR_V3_BANK + 60 },
  [EGUITAR_V3_BANK * 1000 + 30]: { open: [64, 59, 55, 50, 45, 40], strings: EGUITAR_V3_BANK + 40, muted: EGUITAR_V3_BANK + 60 },
}
/**
 * Чи грає гітара по струнах (власник 30.09 на демо: «дуже непогано!» — docs/nota/ЗАУВАЖЕННЯ.md, «30.09, вечір»).
 * false — як раніше: уся партія одним каналом.
 */
export const GUITAR_BY_STRING = true

/**
 * Інструменти каналів гітари по струнах (програвач, мікшер, звук у файл): канал струни s — банк strings + s
 * (струна 1 — канал самої партії), приглушені — банк muted. Вибрано в мікшері не гітару — на цих каналах
 * той самий інструмент (нот там тоді немає: MIDI без струн).
 */
export function guitarChannelPrograms(line: { stringChannels?: number[]; mutedChannel?: number }, program: number): { channel: number; program: number }[] {
  if (!line.stringChannels) return []
  const cfg = bankOfProgram(program) === 0 ? GUITAR_STRINGS[program] : undefined
  const muted = line.mutedChannel !== undefined ? [line.mutedChannel] : []
  if (!cfg) return [...line.stringChannels.slice(1), ...muted].map((channel) => ({ channel, program }))
  const out = line.stringChannels.map((channel, i) => ({ channel, program: (cfg.strings + i + 1) * VARIANT_STEP + program }))
  for (const channel of muted) out.push({ channel, program: cfg.muted * VARIANT_STEP + program })
  return out
}

export const CHOIR_SECTION_SOUNDS: { program: number; label: string; group: string }[] = [
  { program: FEMALE_CHOIR, label: "Хор жіночий", group: "Голоси" },
  { program: PREVIOUS_FEMALE_CHOIR, label: "Хор жіночий — попередній запис v2", group: "Голоси" },
  { program: MALE_CHOIR, label: "Хор чоловічий", group: "Голоси" },
  { program: PREVIOUS_MALE_CHOIR, label: "Хор чоловічий — попередній запис v2", group: "Голоси" },
]

const LOW_CLEFS = new Set(["F", "F8", "G8", "C4", "C5", "F3"])
const stemOf = (alt: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt})`, "iu")
const FEMALE_NAME = stemOf("сопран|soprano|дискант|альт|alto|меццо|мецо|mezzo|жіноч|женск|women|female|ladies")
const MALE_NAME = stemOf("тенор|tenor|бас(?!-?гіт|-?гит)|bass(?!oon| guitar)|basso|баритон|baritone|чоловіч|мужск|men(?![\\p{L}])|male")
const FEMALE_ABBR = /^(s|a|sa|с|а|са)\.?$|^(s|с)\.\s*(a|а)\.?$/iu
const MALE_ABBR = /^(t|b|tb|т|б|тб)\.?$|^(t|т)\.\s*(b|б)\.?$/iu

/**
 * Хто співає рядок хорової партії: жіночий хор чи чоловічий. Лише для партій, де інструмент не
 * вибирала людина (NotaPart.auto !== false) і це «Хор «а-а»» чи «Голос «у-у»» (52, 53, як пишуть
 * MuseScore, Sibelius і розпізнавання). Порядок:
 *  1. роль голосу на нотоносці (StaffDef.voices): сопрано й альт — жіночий, тенор, баритон і бас —
 *     чоловічий; сопрано на басовому ключі — помилка імпорту (ABC ставив «S» обом нотоносцям),
 *     тоді за ключем;
 *  2. підпис партії: «Сопрано», «Альт», «Жіночі голоси», «S.A.» — жіночий; «Тенор», «Бас», «T.B.» —
 *     чоловічий (тенор часто пишуть у скрипковому ключі — ключ тут не допоможе);
 *  3. ключ — лише в мішаному хорі (є і скрипковий, і басовий хоровий нотоносець): верхній — жіночий,
 *     басовий і тенорові (G8, C4) — чоловічий. Одна мелодія без ролі («Мелодія», пісня) лишається
 *     «хором» — її співають усі.
 * undefined — грати, як у нотах.
 */
export function choirSection(doc: NotaDoc, part: NotaPart, staff: StaffDef, role: string, enabled = CHOIR_SECTIONS): number | undefined {
  if (!enabled || part.kit || part.auto === false) return undefined
  if (part.program !== 52 && part.program !== 53) return undefined
  const r = role.replace(/\d+$/, "")
  if (r === "T" || r === "B" || r === "Bar") return MALE_CHOIR
  if (r === "S" || r === "A") return staff.clef === "F" || staff.clef === "F8" ? MALE_CHOIR : FEMALE_CHOIR
  if (r) return undefined
  const name = part.name.trim()
  const female = FEMALE_NAME.test(name) || FEMALE_ABBR.test(name)
  const male = MALE_NAME.test(name) || MALE_ABBR.test(name)
  if (female !== male) return female ? FEMALE_CHOIR : MALE_CHOIR
  const clefs = doc.parts.filter((p) => !p.kit && (p.program === 52 || p.program === 53)).flatMap((p) => p.staves.map((st) => st.clef))
  const mixed = clefs.some((c) => LOW_CLEFS.has(c)) && clefs.some((c) => !LOW_CLEFS.has(c) && c !== "perc")
  if (!mixed || staff.clef === "perc") return undefined
  return LOW_CLEFS.has(staff.clef) ? MALE_CHOIR : FEMALE_CHOIR
}

/**
 * Хто співає партію «Голос (соло)» (85): чоловік — роль тенора, баритона чи баса на нотоносці, підпис («Тенор», «Бас»,
 * «T.»…) чи низький ключ (басовий, тенорові G8 і C4) — тоді чоловічий голос (MALE_VOICE). Записи співачки — від до
 * першої октави, і басова партія нею звучала б «чудовиськом» (запис, опущений на півтори октави). Назва «Голос (соло)»
 * про стать не каже, тож це діє й тоді, коли інструмент вибрала людина; «Голос (соло) — чоловічий» — завжди чоловічий.
 * undefined — грати, як у нотах.
 */
export function voiceSection(part: NotaPart, staff: StaffDef, role: string): number | undefined {
  if (part.kit || part.program !== 85) return undefined
  const r = role.replace(/\d+$/, "")
  if (r === "T" || r === "B" || r === "Bar") return MALE_VOICE
  if (r === "S" || r === "A") return staff.clef === "F" || staff.clef === "F8" ? MALE_VOICE : undefined
  const name = part.name.trim()
  const female = FEMALE_NAME.test(name) || FEMALE_ABBR.test(name)
  const male = MALE_NAME.test(name) || MALE_ABBR.test(name)
  if (female !== male) return male ? MALE_VOICE : undefined
  return LOW_CLEFS.has(staff.clef) ? MALE_VOICE : undefined
}

/** Мідь, що може грати групою (варіант банку 2): труба, тромбон, туба, валторна. */
const BRASS_SECTION = new Set([56, 57, 58, 60])
/** Мідь для підрахунку, чи це духовий оркестр (з приглушеною трубою й «мідною групою» GM). */
const BRASS = new Set([56, 57, 58, 59, 60, 61])

/** Смичкові (скрипка, альт, віолончель, контрабас, тремоло, струнний оркестр) — ознака симфонічного оркестру. */
const BOWED = new Set([40, 41, 42, 43, 44, 48, 49])

/**
 * Мідь групою в партитурі духового оркестру (30.09, «так» власника): у живому церковному оркестрі
 * на партію грають кілька музикантів. Коли в нотах три й більше мідних партій, труба, тромбон, туба
 * й валторна звучать групою (банк 2 — 2056…2060), якщо інструмент не вибирала людина
 * (NotaPart.auto === false); соло й дует лишаються солістами. undefined — грати, як у нотах.
 * У симфонічному й естрадному оркестрі (є смичкові) кожну мідну партію грає один музикант («Trumpet 1»,
 * «Horn 1-2» — двоє на різних нотах), тож там — солісти: «група» з розстроєних копій того самого запису в
 * «Dancing Queen» звучала синтезатором (власник 15.12: «у всех инструментов синтетическое звучание»).
 */
export function brassSection(doc: NotaDoc, part: NotaPart): number | undefined {
  if (part.kit || part.auto === false || part.program == null || bankOfProgram(part.program) !== 0 || !BRASS_SECTION.has(part.program)) return undefined
  if (doc.parts.some((p) => !p.kit && p.program != null && BOWED.has(baseProgram(p.program)))) return undefined
  const brass = doc.parts.filter((p) => !p.kit && p.program != null && bankOfProgram(p.program) === 0 && BRASS.has(p.program)).length
  return brass >= 3 ? 2000 + part.program : undefined
}

/** Інструменти, які найчастіше потрібні для гімнів і хорових партитур (програма GM з нуля). */
export const INSTRUMENTS: { program: number; label: string; group: string }[] = [
  { program: 52, label: "Хор «а-а»", group: "Голоси" },
  { program: 70052, label: "Хор «а-а» — попередній запис v1", group: "Голоси" },
  { program: 1052, label: "Хор «а-а» — загальний банк (попередній)", group: "Голоси" },
  { program: 53, label: "Голос «у-у»", group: "Голоси" },
  { program: 70053, label: "Голос «у-у» — попередній запис v1", group: "Голоси" },
  { program: 1053, label: "Голос «у-у» — загальний банк (попередній)", group: "Голоси" },
  ...(CHOIR_SECTIONS ? CHOIR_SECTION_SOUNDS : []),
  { program: 54, label: "Синтезований голос", group: "Голоси" },
  { program: 85, label: "Голос (соло)", group: "Голоси" },
  { program: MALE_VOICE, label: "Голос (соло) — чоловічий", group: "Голоси" },
  { program: 5085, label: "Голос (соло) — попередній (синтезатор)", group: "Голоси" },
  { program: 0, label: "Рояль", group: "Клавішні" },
  { program: 1000, label: "Рояль — загальний банк (попередній)", group: "Клавішні" },
  { program: 1, label: "Світле фортепіано", group: "Клавішні" },
  { program: 3000, label: "Рояль Kawai (м'якший)", group: "Клавішні" },
  { program: 1001, label: "Світле фортепіано — загальний банк (попереднє)", group: "Клавішні" },
  { program: 2000, label: "Піаніно (Yamaha)", group: "Клавішні" },
  { program: 19, label: "Орган (церковний)", group: "Клавішні" },
  { program: 1019, label: "Орган — перший запис (VCSL)", group: "Клавішні" },
  { program: 16, label: "Орган (електро)", group: "Клавішні" },
  { program: 20, label: "Фісгармонія", group: "Клавішні" },
  { program: 1020, label: "Фісгармонія — загальний банк (попередня)", group: "Клавішні" },
  { program: 6, label: "Клавесин", group: "Клавішні" },
  { program: 2006, label: "Клавесин — обидва регістри (8′ + 4′)", group: "Клавішні" },
  { program: 3006, label: "Клавесин — регістр 4′ (октавою вище)", group: "Клавішні" },
  { program: 1006, label: "Клавесин — загальний банк (попередній)", group: "Клавішні" },
  { program: 21, label: "Акордеон", group: "Клавішні" },
  { program: 1021, label: "Акордеон — загальний банк (попередній)", group: "Клавішні" },
  { program: 23, label: "Баян", group: "Клавішні" },
  { program: 1023, label: "Баян — загальний банк (попередній)", group: "Клавішні" },
  { program: 40, label: "Скрипка", group: "Струнні" },
  { program: 5040, label: "Скрипка — попередній запис v5", group: "Струнні" },
  { program: 6040, label: "Скрипка — записи Айови (кожна нота, рівний звук, v6)", group: "Струнні" },
  { program: PREVIOUS_BANK_2 * 1000 + 40, label: "Скрипка — попередній запис v4 (тихіша)", group: "Струнні" },
  { program: 70040, label: "Скрипка — попередній запис v2", group: "Струнні" },
  { program: 41, label: "Альт", group: "Струнні" },
  { program: 5041, label: "Альт — попередній запис v5", group: "Струнні" },
  { program: PREVIOUS_BANK_2 * 1000 + 41, label: "Альт — попередній запис v4 (тихіший, нота починається повільніше)", group: "Струнні" },
  { program: 70041, label: "Альт — попередній запис v2", group: "Струнні" },
  { program: 42, label: "Віолончель", group: "Струнні" },
  { program: 5042, label: "Віолончель — попередній запис v5", group: "Струнні" },
  { program: 6042, label: "Віолончель — записи Айови (кожна нота, рівний звук, v6)", group: "Струнні" },
  { program: PREVIOUS_BANK_2 * 1000 + 42, label: "Віолончель — попередній запис v4 (тихіша)", group: "Струнні" },
  { program: 70042, label: "Віолончель — попередній запис v2", group: "Струнні" },
  { program: 43, label: "Контрабас (смичок)", group: "Струнні" },
  { program: 5043, label: "Контрабас (смичок) — попередній запис v7", group: "Струнні" },
  { program: 6043, label: "Контрабас (смичок) — записи Айови (кожна нота, рівний звук, v8)", group: "Струнні" },
  { program: 70043, label: "Контрабас (смичок) — попередній запис v5", group: "Струнні" },
  { program: 32, label: "Контрабас (щипком)", group: "Струнні" },
  { program: 70032, label: "Контрабас (щипком) — попередній запис v1", group: "Струнні" },
  { program: 48, label: "Струнний оркестр", group: "Струнні" },
  { program: PREVIOUS_BANK_2 * 1000 + 48, label: "Струнний оркестр — попередній запис v4 (тихіший, нота починається повільніше)", group: "Струнні" },
  { program: 70048, label: "Струнний оркестр — попередній запис v2", group: "Струнні" },
  { program: 49, label: "Струнні повільні", group: "Струнні" },
  { program: PREVIOUS_BANK_2 * 1000 + 49, label: "Струнні повільні — попередній запис v4 (тихіші)", group: "Струнні" },
  { program: 70049, label: "Струнні повільні — попередній запис v2", group: "Струнні" },
  { program: 45, label: "Піцикато", group: "Струнні" },
  { program: 70045, label: "Піцикато — попередній запис v1", group: "Струнні" },
  { program: 46, label: "Арфа", group: "Струнні" },
  { program: 70046, label: "Арфа — попередній запис v1 (довга нота обривається)", group: "Струнні" },
  { program: 24, label: "Гітара (нейлон)", group: "Гітари" },
  { program: 70024, label: "Гітара (нейлон) — попередній запис v2", group: "Гітари" },
  { program: NYLON_V4_BANK * 1000 + 24, label: "Гітара (нейлон) — v4, яскравіша середина (за записом Теслова)", group: "Гітари" },
  { program: 1024, label: "Гітара (нейлон) — FreePats (попередня)", group: "Гітари" },
  { program: 25, label: "Гітара (метал)", group: "Гітари" },
  { program: STEEL_12_BANK * 1000 + 25, label: "Гітара 12-струнна", group: "Гітари" },
  { program: STEEL_V2_BANK * 1000 + 25, label: "Гітара (метал) — Martin HD28 (попередній запис v2)", group: "Гітари" },
  { program: STEEL_V3_BANK * 1000 + 25, label: "Гітара (метал) — Fender DG8S (запис v3: чотири сили удару, глухіша)", group: "Гітари" },
  { program: 70025, label: "Гітара (метал) — попередній запис v1 (нота обривається)", group: "Гітари" },
  { program: 2025, label: "Гітара акустична (арктоп, чотири сили удару)", group: "Гітари" },
  { program: 26, label: "Електрогітара (джаз)", group: "Гітари" },
  { program: EGUITAR_V3_BANK * 1000 + 26, label: "Електрогітара (джаз) — попередній запис v3 (FreePats)", group: "Гітари" },
  { program: 70026, label: "Електрогітара (джаз) — попередній запис v1", group: "Гітари" },
  { program: 27, label: "Електрогітара (чиста)", group: "Гітари" },
  { program: EGUITAR_V3_BANK * 1000 + 27, label: "Електрогітара (чиста) — попередній запис v3 (FreePats)", group: "Гітари" },
  { program: 70027, label: "Електрогітара (чиста) — попередній запис v1", group: "Гітари" },
  { program: 28, label: "Електрогітара (приглушена)", group: "Гітари" },
  { program: EGUITAR_V3_BANK * 1000 + 28, label: "Електрогітара (приглушена) — попередній запис v1 (чиста нота, що швидко згасає)", group: "Гітари" },
  { program: 1028, label: "Електрогітара (приглушена) — загальний банк (попередня)", group: "Гітари" },
  { program: 29, label: "Електрогітара (овердрайв)", group: "Гітари" },
  { program: 5029, label: "Електрогітара (овердрайв) — попередній запис v4 (EG-IPT)", group: "Гітари" },
  { program: EGUITAR_V3_BANK * 1000 + 29, label: "Електрогітара (овердрайв) — попередній запис v3 (FreePats)", group: "Гітари" },
  { program: 70029, label: "Електрогітара (овердрайв) — попередній запис v1", group: "Гітари" },
  { program: 30, label: "Електрогітара (дисторшн)", group: "Гітари" },
  { program: 5030, label: "Електрогітара (дисторшн) — попередній запис v4 (EG-IPT)", group: "Гітари" },
  { program: EGUITAR_V3_BANK * 1000 + 30, label: "Електрогітара (дисторшн) — попередній запис v3 (FreePats)", group: "Гітари" },
  { program: 70030, label: "Електрогітара (дисторшн) — попередній запис v1", group: "Гітари" },
  { program: 33, label: "Бас-гітара (пальцями)", group: "Гітари" },
  { program: 70033, label: "Бас-гітара (пальцями) — попередній запис v1", group: "Гітари" },
  { program: PREVIOUS_BANK_2 * 1000 + 33, label: "Бас-гітара (пальцями) — попередній запис v3", group: "Гітари" },
  { program: 5033, label: "Бас-гітара (пальцями) — попередній запис v5 (акустична AB-95)", group: "Гітари" },
  { program: 34, label: "Бас-гітара (медіатором)", group: "Гітари" },
  { program: 70034, label: "Бас-гітара (медіатором) — попередній запис v1", group: "Гітари" },
  { program: 107, label: "Мандоліна / домра", group: "Струнні" },
  { program: 1107, label: "Домра / балалайка — загальний банк (попередня)", group: "Струнні" },
  { program: 72, label: "Флейта-пікколо", group: "Дерев'яні духові" },
  { program: 1072, label: "Флейта-пікколо — загальний банк (попередня)", group: "Дерев'яні духові" },
  { program: 73, label: "Флейта", group: "Дерев'яні духові" },
  { program: 5073, label: "Флейта — попередній запис v5", group: "Дерев'яні духові" },
  { program: 6073, label: "Флейта — записи Айови (v6)", group: "Дерев'яні духові" },
  { program: 70073, label: "Флейта — попередній запис v1", group: "Дерев'яні духові" },
  { program: PREVIOUS_BANK_2 * 1000 + 73, label: "Флейта — попередній запис v3 (нота починається повільніше)", group: "Дерев'яні духові" },
  { program: 74, label: "Блокфлейта", group: "Дерев'яні духові" },
  { program: 1074, label: "Блокфлейта — загальний банк (попередня)", group: "Дерев'яні духові" },
  { program: 68, label: "Гобой", group: "Дерев'яні духові" },
  { program: 1068, label: "Гобой — рівний звук (попередній)", group: "Дерев'яні духові" },
  { program: 5068, label: "Гобой — попередній запис v4", group: "Дерев'яні духові" },
  { program: 6068, label: "Гобой — записи Айови (v5)", group: "Дерев'яні духові" },
  { program: 69, label: "Англійський ріжок", group: "Дерев'яні духові" },
  { program: 1069, label: "Англійський ріжок — загальний банк (попередній)", group: "Дерев'яні духові" },
  { program: 71, label: "Кларнет", group: "Дерев'яні духові" },
  { program: 1071, label: "Кларнет — рівний звук (попередній)", group: "Дерев'яні духові" },
  { program: 5071, label: "Кларнет — попередній запис v5", group: "Дерев'яні духові" },
  { program: PREVIOUS_BANK_2 * 1000 + 71, label: "Кларнет — попередній запис v4 (нота починається повільніше)", group: "Дерев'яні духові" },
  { program: 70, label: "Фагот", group: "Дерев'яні духові" },
  { program: 1070, label: "Фагот — рівний звук (попередній)", group: "Дерев'яні духові" },
  { program: 64, label: "Саксофон сопрано", group: "Дерев'яні духові" },
  { program: 5064, label: "Саксофон сопрано — попередній запис v2", group: "Дерев'яні духові" },
  { program: 65, label: "Саксофон альт", group: "Дерев'яні духові" },
  { program: 1065, label: "Саксофон альт — загальний банк (попередній)", group: "Дерев'яні духові" },
  { program: 66, label: "Саксофон тенор", group: "Дерев'яні духові" },
  { program: 2066, label: "Саксофон тенор — живе вібрато й стакато (VCSL)", group: "Дерев'яні духові" },
  { program: 67, label: "Саксофон баритон", group: "Дерев'яні духові" },
  { program: 22, label: "Губна гармоніка", group: "Дерев'яні духові" },
  { program: 1022, label: "Губна гармоніка — загальний банк (попередня)", group: "Дерев'яні духові" },
  { program: 56, label: "Труба", group: "Мідні духові" },
  { program: 5056, label: "Труба — попередній запис v3", group: "Мідні духові" },
  { program: 70056, label: "Труба — попередній запис v1", group: "Мідні духові" },
  { program: 2056, label: "Труба — група", group: "Мідні духові" },
  { program: 57, label: "Тромбон", group: "Мідні духові" },
  { program: 5057, label: "Тромбон — попередній запис v3", group: "Мідні духові" },
  { program: 70057, label: "Тромбон — попередній запис v1", group: "Мідні духові" },
  { program: 2057, label: "Тромбон — група", group: "Мідні духові" },
  { program: 58, label: "Туба", group: "Мідні духові" },
  { program: 70058, label: "Туба — попередній запис v1", group: "Мідні духові" },
  { program: PREVIOUS_BANK_2 * 1000 + 58, label: "Туба — попередній запис v3 (нота починається повільніше)", group: "Мідні духові" },
  { program: 5058, label: "Туба — попередній запис v4 (TinySOL)", group: "Мідні духові" },
  { program: 2058, label: "Туба — група", group: "Мідні духові" },
  { program: (PREVIOUS_BANK_2 + 2) * 1000 + 58, label: "Туба — група, попередній запис v1 (нота починається повільніше)", group: "Мідні духові" },
  { program: 60, label: "Валторна", group: "Мідні духові" },
  { program: 70060, label: "Валторна — попередній запис v1", group: "Мідні духові" },
  { program: 2060, label: "Валторна — група", group: "Мідні духові" },
  { program: 61, label: "Мідна група", group: "Мідні духові" },
  { program: 1061, label: "Мідна група — загальний банк (попередня)", group: "Мідні духові" },
  { program: 14, label: "Дзвони", group: "Інше" },
  { program: 9, label: "Дзвіночки", group: "Інше" },
  { program: 11, label: "Вібрафон", group: "Інше" },
  { program: 2011, label: "Вібрафон — м'які палички", group: "Інше" },
  { program: 3011, label: "Вібрафон — смичком", group: "Інше" },
  { program: 1011, label: "Вібрафон — загальний банк (попередній)", group: "Інше" },
  { program: 47, label: "Литаври", group: "Інше" },
  { program: 70047, label: "Литаври — попередній запис v1", group: "Інше" },
]

/**
 * Як звучить інструмент відносно запису, коли партія цього не каже (NotaPart.sounds): контрабас
 * і бас-гітари за правилами нотного письма пишуться на октаву вище, ніж звучать. Без цього
 * контрабас грав октавою вище — і чувся як альт, а бас-гітара — як звичайна гітара.
 * Флейта-пікколо навпаки — пишеться на октаву нижче звучання (інакше грала б як звичайна флейта).
 */
export function defaultSounds(program: number): number {
  const p = baseProgram(program)
  if (p === 72) return 1
  return (p >= 32 && p <= 39) || p === 43 ? -1 : 0
}

/**
 * Інструменти, які музикант партії бере замість свого за словом над нотами (directions.ts instrumentChange):
 * флейтист — пікколо й назад, гобоїст — англійський ріжок і назад. Лише ці пари: «Flute» над партією скрипки —
 * не зміна інструмента. Ключ і значення — програми GM без варіантів (baseProgram).
 */
export const DOUBLINGS: Record<number, number[]> = { 73: [72], 72: [73], 68: [69], 69: [68] }

/** Програма, на яку переходить партія програми main за словом зі зміною на word; undefined — така зміна не для неї. */
export function doublingOf(main: number, word: number | undefined): number | undefined {
  if (word === undefined) return undefined
  return DOUBLINGS[baseProgram(main)]?.includes(word) ? word : undefined
}

/**
 * Строй інструмента, на який перейшла партія, відносно запису (півтони; октави — defaultSounds): англійський ріжок
 * гобоїст читає в строї фа — на квінту вище звучання; пікколо (октава вгору — у defaultSounds) і флейта — як записано.
 */
export function doublingTranspose(program: number): number {
  return baseProgram(program) === 69 ? -7 : 0
}

/**
 * На скільки октав від запису звучатиме партія, коли її грає інструмент program (той, що в
 * нотах, чи вибраний у мікшері). Одне правило для програвача (soundLines), проби нот при
 * введенні й проби інструмента:
 * - ноти з MIDI (NotaPart.concert) — висоти там уже звучання: як записано, хоч який інструмент;
 * - «Як звучить» не задано або воно типове для інструмента самої партії — типове для того,
 *   хто грає: контрабас у мікшері для басу хору звучить октавою нижче запису, як і раніше;
 * - інакше — задане явно (віолончель «на октаву нижче» лишається такою й з іншим інструментом).
 * Так явно записане типове значення (редактор тепер пише його завжди) звучить так само, як
 * незаписане, і твір після збереження грає те саме, що до нього.
 */
export function lineSounds(
  part: { program?: number; sounds?: number; kit?: boolean; concert?: boolean; soundsSet?: boolean; staves?: { clef: string }[] } | undefined,
  program: number,
): number {
  if (!part) return defaultSounds(program)
  if (part.kit) return 0
  if (part.concert) return part.sounds ?? 0
  // Обране людиною («Звучить як записано» для басу хору) — хоч який інструмент у мікшері.
  if (part.soundsSet && part.sounds !== undefined) return part.sounds
  if (guitarNotation(part) && (part.sounds === undefined || part.sounds === 0)) return -1
  if (part.sounds === undefined || part.sounds === defaultSounds(part.program ?? 0)) return defaultSounds(program)
  return part.sounds
}

/**
 * Гітарні ноти в звичайному скрипковому ключі (без вісімки): так записані всі гітарні ноти — октавою
 * вище, ніж звучить гітара (у живому записі «Ночі в Гранаді» Шафранського найнижча нота — E2, у нотах —
 * E3). Файли цього часто не кажуть (розпізнавання, MusicXML без <transpose>) — і гітара грала октавою
 * вище. Такі ноти звучать октавою нижче запису хоч яким інструментом (як концертна висота
 * транспонуючих); «Звучить як записано», обране людиною (soundsSet), — як обрано. Ключ з вісімкою (G8)
 * — ноти вже як звучать.
 */
export function guitarNotation(part: { program?: number; kit?: boolean; concert?: boolean; staves?: { clef: string }[] }): boolean {
  const p = baseProgram(part.program ?? 0)
  return !part.kit && !part.concert && p >= 24 && p <= 31 && part.staves?.[0]?.clef === "G"
}

// ── Регістр інструмента: де він звучить природно ─────────────────────────────

/**
 * Регістр звучання інструмента (клавіші MIDI того, що ЧУТИ, а не записано):
 * [перша програма, остання, нижня нота проби, найнижча нота, найвища нота].
 *
 * Навіщо: проба «послухати» й демонстрація грали всім до першої октави (C4–C5),
 * і бас-гітара там — це запис D#2, піднятий на 21–33 півтони: чувся як гітара,
 * контрабас — як альт. Інструмент треба пробувати там, де він грає і де лежать
 * його записи: баси й контрабас — E1–E2, віолончель — C2–C3, скрипка — від G3,
 * флейта — C5, туба — F1–F2. Решта програм — у середньому регістрі (C4).
 */
const REGISTERS: [number, number, number, number, number][] = [
  [0, 7, 60, 21, 108], // фортепіано, клавесин
  [8, 8, 72, 60, 108], // челеста
  [9, 9, 84, 79, 108], // дзвіночки: звучать на дві октави вище запису
  [10, 10, 72, 60, 96], // музична скринька
  [11, 11, 60, 53, 89], // вібрафон
  [12, 12, 60, 45, 96], // маримба
  [13, 13, 72, 65, 108], // ксилофон
  [14, 14, 60, 60, 77], // дзвони: C4–F5
  [15, 15, 60, 48, 88], // цимбали
  [16, 23, 60, 36, 96], // органи, фісгармонія, акордеон
  [24, 27, 48, 40, 88], // гітари: найнижча струна E2
  [28, 28, 55, 40, 88], // приглушена — із загального банку: записи там на B2, B3, D#4, E4
  [29, 31, 48, 40, 88],
  [32, 39, 28, 28, 60], // баси: найнижча струна E1
  [40, 40, 55, 55, 100], // скрипка: від G3
  [41, 41, 48, 48, 88], // альт: від C3
  [42, 42, 36, 36, 76], // віолончель: від C2
  [43, 43, 28, 28, 60], // контрабас: E1
  [44, 45, 48, 28, 96], // струнні тремоло, піцикато
  [46, 46, 48, 24, 103], // арфа
  [47, 47, 41, 38, 57], // литаври: D2–A3
  [48, 51, 48, 28, 96], // струнний оркестр
  [52, 54, 60, 40, 84], // хор, голоси
  [55, 55, 60, 36, 96],
  [56, 56, 60, 54, 82], // труба
  [57, 57, 48, 40, 72], // тромбон
  [58, 58, 29, 26, 58], // туба: F1
  [59, 59, 60, 54, 82], // труба із сурдиною
  [60, 60, 53, 35, 77], // валторна
  [61, 63, 60, 36, 84], // мідна група
  [64, 64, 60, 56, 87], // саксофон сопрано
  [65, 65, 55, 49, 80], // саксофон альт
  [66, 66, 48, 44, 76], // саксофон тенор
  [67, 67, 41, 37, 68], // саксофон баритон
  [68, 68, 67, 58, 93], // гобой
  [69, 69, 60, 52, 84], // англійський ріжок
  [70, 70, 43, 34, 75], // фагот
  [71, 71, 60, 50, 94], // кларнет
  [72, 72, 84, 74, 108], // флейта-пікколо
  [73, 73, 72, 60, 96], // флейта: C5
  [74, 79, 72, 60, 98], // блокфлейта, пан-флейта, окарина
  [85, 85, 60, 48, 84], // голос (соло)
  [87, 87, 48, 28, 84], // синтезатор «бас і соло»
  [104, 106, 60, 48, 88], // ситар, банджо, сямісен
  [107, 107, 60, 52, 93], // домра / балалайка (у загальному банку записи на A3 і E4)
  [108, 108, 72, 60, 96], // калімба
  [109, 111, 67, 55, 91], // волинка, фідл, шехнай
  [112, 112, 84, 72, 108], // дзвоник
  [113, 115, 72, 60, 96],
  [116, 118, 48, 36, 72], // тайко, томи
]

/**
 * Хорові голоси (роль у хорі, як у StaffDef.voices): середина теситури, звучання.
 * Хор «а-а» на пробі сопрано звучить як сопрано, а не як «хор загалом».
 */
const VOICE_CENTER: Record<string, number> = { S: 67, A: 62, T: 57, Bar: 53, B: 50, Mel: 67 }

export type Register = {
  /** Нижня нота проби: з неї йдуть три ноти вгору й акорд. */
  root: number
  /** Найнижча й найвища ноти, де інструмент ще звучить природно. */
  low: number
  high: number
}

/** Регістр звучання інструмента (клавіші MIDI звучання). */
export function instrumentRegister(program: number): Register {
  // Жіночий і чоловічий хор — у своєму діапазоні, а не «хору загалом» (C4).
  if (program === FEMALE_CHOIR || program === PREVIOUS_FEMALE_CHOIR) return { root: 64, low: 53, high: 88 }
  if (program === MALE_CHOIR || program === PREVIOUS_MALE_CHOIR) return { root: 48, low: 38, high: 70 }
  // Баритон VocalSet співав від сі великої до соль першої (47–67).
  if (program === MALE_VOICE) return { root: 48, low: 41, high: 67 }
  const base = baseProgram(program)
  const r = REGISTERS.find(([a, b]) => base >= a && base <= b)
  return r ? { root: r[2], low: r[3], high: r[4] } : { root: 60, low: 21, high: 108 }
}

/**
 * Де звучить конкретна партія — щоб проба для неї грала те, що потім заграє програвач
 * (мікшер, властивості партії). Будує lib/nota/midi.ts phraseHint.
 */
export type PhraseHint = {
  /**
   * Записані висоти її нот (клавіші MIDI до зсуву «Як звучить») — усі, як їх роздасть
   * програвач цьому рядку (у хорі — лише цьому голосу); одне число — середня висота.
   * Нот немає — не задано.
   */
  written?: number | number[]
  /** NotaPart.sounds як є в нотах (не задано — типове для інструмента). */
  sounds?: number
  /** Інструмент партії в самих нотах (NotaPart.program): від нього залежить, чи sounds «типове». */
  partProgram?: number
  /** NotaPart.concert: висоти записано як звучать (ноти з MIDI). */
  concert?: boolean
  /** NotaPart.soundsSet: «Як звучить» обрано навмисно. */
  soundsSet?: boolean
  /** Ключ першого нотоносця партії (гітара в скрипковому ключі звучить октавою нижче — guitarNotation). */
  clef?: string
  /** Голос хору (S, A, T, B…). */
  role?: string
}

/** Акорд проби від цієї нижньої ноти (унизу — без терцій: там вони гудуть). */
function chordOf(root: number): number[] {
  if (root < 40) return [root, root + 7, root + 12]
  if (root < 52) return [root, root + 7, root + 12, root + 16]
  return [root, root + 4, root + 7, root + 12]
}

/**
 * Проба інструмента («послухати»): три ноти вгору (чути атаку) й акорд, що тягнеться
 * (чути продовження звуку) — у власному регістрі інструмента.
 *
 * Для конкретної партії (hint) — там, де її заграє програвач: беремо її справжні висоти
 * звучання (записане + «Як звучить» за тим самим правилом, що в програвачі, lineSounds) і
 * ставимо пробу на середину (медіану) того, що вона грає, у межах її власного діапазону.
 * Раніше проба для басу хору з бас-гітарою в мікшері грала G#2–C4, а програвач потім —
 * F1–C2: на 15–24 півтони вище. Регістр інструмента — лише коли в партії ще немає нот:
 * голос хору — у своїй теситурі, решта — там, куди веде її «Як звучить».
 */
export function instrumentPhrase(program: number, hint?: PhraseHint): { run: number[]; chord: number[] } {
  const reg = instrumentRegister(program)
  let root = reg.root
  let low = reg.low
  let high = reg.high
  /** Вище за це (і за октаву від нижньої ноти) акорд не йде: верх партії. */
  let top = 127
  if (hint) {
    const shift = lineSounds({ program: hint.partProgram ?? program, sounds: hint.sounds, concert: hint.concert, soundsSet: hint.soundsSet, staves: hint.clef ? [{ clef: hint.clef }] : undefined }, program)
    const written = (Array.isArray(hint.written) ? hint.written : hint.written !== undefined ? [hint.written] : []).filter((k) => Number.isFinite(k))
    const role = hint.role?.replace(/\d+$/, "")
    if (written.length) {
      // Що звучатиме: ті самі клавіші, що в програвачі. Межі — без крайніх 10 % нот (одна
      // випадкова низька нота не тягне пробу вниз), середина — медіана.
      const keys = written.map((k) => Math.max(0, Math.min(127, Math.round(k + 12 * shift)))).sort((a, b) => a - b)
      const at = (p: number) => keys[Math.round(p * (keys.length - 1))]
      const lo = at(0.1)
      const hi = at(0.9)
      const mid = keys.length % 2 ? keys[keys.length >> 1] : (keys[(keys.length >> 1) - 1] + keys[keys.length >> 1]) / 2
      // Три ноти проби (квінта) — на медіані й не нижче того, що партія грає.
      root = Math.max(lo, Math.min(Math.max(lo, hi - 7), Math.round(mid) - 6))
      // Акорд може вийти за партію хіба що до октави від нижньої ноти (без децими нагорі),
      // а за межі інструмента — лише туди, де партія й сама звучить. Нижче за партію проба не
      // сповзає: зайві верхні ноти акорду просто не беремо.
      low = lo
      high = Math.max(hi, reg.high)
      top = hi
    } else if (role && VOICE_CENTER[role] !== undefined) {
      root = Math.max(reg.low, Math.min(reg.high - 12, VOICE_CENTER[role] + 12 * shift - 6))
    } else {
      root = reg.root + 12 * Math.max(-1, Math.min(1, shift - defaultSounds(program)))
      if (root < reg.low) root += 12
    }
  }
  const chordAt = (r: number) => chordOf(r).filter((n) => n <= Math.max(top, r + 12))
  root = Math.max(0, Math.min(115, root))
  // Увесь акорд — у межах: спершу опускаємо (не нижче low), а що й тоді вище — не беремо.
  while (root > low && Math.max(...chordAt(root)) > high) root--
  return { run: [root, root + 4, root + 7], chord: chordAt(root).filter((n, i) => i === 0 || n <= high) }
}

/**
 * Демонстрація кількох інструментів разом: фраза на чотири голоси (мелодія, альт,
 * тенор, бас — I–II6–V–I до мажору). Голоси роздаються за регістром: найвищий
 * інструмент веде мелодію, найнижчий — бас (раніше перший вибраний завжди грав
 * мелодію — контрабас на C5). Далі кожен голос переноситься на цілі октави (гармонія та
 * сама), щоб інструмент грав у своєму регістрі й у своїх межах, — але так, щоб голоси не
 * перехрещувалися: у кожен момент бас ≤ тенор ≤ альт ≤ мелодія. Раніше межі інструмента
 * виправлялися для кожного окремо, і низький інструмент, що не дістає басу, піднімався над
 * тенором (7,8 % сполучень, напр. [52, 53, 40]: хор, голос і скрипка). Тепер розклад
 * добирається для всіх разом (voiceDemo): голоси ніколи не перехрещуються, кожна нота — у
 * межах свого інструмента; коли так не виходить, уся фраза зсувається (до ±6 півтонів), а
 * вже тоді голос може дістатися не тому інструменту, що за регістром (скрипка з трубою й
 * дзвонами: скрипка не опускається нижче G3, і над таким басом труба з дзвонами вже не
 * вміщуються — мелодію веде скрипка).
 * Один інструмент — просто у свій регістр. Результат — у порядку programs (кожен — на
 * своєму каналі).
 */
export function demoVoices(programs: number[]): { program: number; notes: number[] }[] {
  const list = programs.slice(0, 4)
  const n = list.length
  if (!n) return []
  // Які голоси брати, коли інструментів менше чотирьох: мелодія й бас, потім тенор.
  const pick = n === 1 ? [0] : n === 2 ? [0, 3] : n === 3 ? [0, 2, 3] : [0, 1, 2, 3]
  const lines = pick.map((p) => DEMO_VOICES[p])
  const best = voiceDemo(lines, list.map(instrumentRegister))
  const out: { program: number; notes: number[] }[] = new Array(n)
  best.who.forEach((i, rank) => {
    out[i] = { program: list[i], notes: lines[rank].map((x) => x + 12 * best.k[rank] + best.shift) }
  })
  return out
}

/** Фраза демонстрації на чотири голоси (мелодія, альт, тенор, бас): I–II6–V–I до мажору. */
const DEMO_VOICES = [
  [72, 74, 76, 72],
  [67, 69, 67, 67],
  [64, 65, 62, 64],
  [48, 53, 55, 48],
]

/** Усі перестановки 0…n−1 за порядком (перша — 0, 1, 2…; n ≤ 4 — щонайбільше 24). */
function permutations(n: number): number[][] {
  const out: number[][] = []
  const walk = (head: number[]) => {
    if (head.length === n) out.push(head)
    else for (let i = 0; i < n; i++) if (!head.includes(i)) walk([...head, i])
  }
  walk([])
  return out
}

/**
 * Розклад демонстрації: хто який голос грає (who — номер інструмента для кожного голосу,
 * від мелодії до басу), октава кожного голосу (k) і зсув усієї фрази (shift, півтони).
 *
 * Обов'язково: голоси не перехрещуються — у кожен момент нижчий голос не вище за вищий
 * (з однаковими k так можна завжди: сама фраза їх не перехрещує). Далі, за важливістю:
 * 1) кожна нота — у межах свого інструмента (поза ними — розтягнутий запис);
 * 2) голоси — за регістром: вищий інструмент не грає нижчого голосу, ніж нижчий (інструменти
 *    з однаковим регістром міняються місцями вільно);
 * 3) фраза — без зсуву або з найменшим;
 * 4) кожен голос — ближче до середини проби свого інструмента (root + 6).
 * Ціни підібрано так, що кожен пункт важить більше за всі наступні разом.
 */
function voiceDemo(lines: number[][], regs: Register[]): { who: number[]; k: number[]; shift: number } {
  const n = lines.length
  const OUT = 1e7
  const ORDER = 1e5
  const SHIFT = 1e3
  const mean = lines.map((l) => l.reduce((s, x) => s + x, 0) / l.length)
  // Скільки пар «вищий інструмент — нижчий голос» у розкладі.
  const inversions = (who: number[]) => {
    let c = 0
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (regs[who[a]].root < regs[who[b]].root) c++
    return c
  }
  // Спершу — розклад за регістром (найвищий інструмент — мелодія), за ним — решта.
  const natural = regs.map((r, i) => ({ r, i })).sort((a, b) => b.r.root - a.r.root || a.i - b.i).map((x) => x.i)
  const orders = permutations(n)
    .map((p) => p.map((x) => natural[x]))
    .map((who) => ({ who, cost: inversions(who) * ORDER }))
    .sort((a, b) => a.cost - b.cost)
  const shifts = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]
  let best = { cost: Infinity, who: natural, k: new Array<number>(n).fill(0), shift: 0 }
  for (const { who, cost: orderCost } of orders) {
    for (const shift of shifts) {
      const base = orderCost + Math.abs(shift) * SHIFT
      if (base >= best.cost) continue
      const k = new Array<number>(n).fill(0)
      const walk = (v: number, cost: number) => {
        if (cost >= best.cost) return
        if (v === n) {
          best = { cost, who, k: [...k], shift }
          return
        }
        const reg = regs[who[v]]
        for (let kv = -4; kv <= 4; kv++) {
          const notes = lines[v].map((x) => x + 12 * kv + shift)
          // Нижчий голос не вище за вищий у жоден момент.
          if (v > 0 && notes.some((x, s) => x > lines[v - 1][s] + 12 * k[v - 1] + shift)) continue
          let out = 0
          for (const x of notes) out += Math.max(0, reg.low - x) + Math.max(0, x - reg.high)
          k[v] = kv
          walk(v + 1, cost + out * OUT + Math.abs(mean[v] + 12 * kv + shift - (reg.root + 6)))
        }
      }
      walk(0, base)
    }
  }
  return { who: best.who, k: best.k, shift: best.shift }
}

/**
 * Чи звучить цей інструмент записом справжнього (NOTA_OVERLAYS), а не
 * синтезованим банком. Позначка в списках — щоб людина одразу бачила, який
 * вибір дасть живий звук.
 */
export function isLiveInstrument(program: number): boolean {
  const legacy = LEGACY_SOUNDS.find((v) => v.program === program)
  if (legacy) return legacy.live
  // Попередні набори ударних (128064, 128065) — свої файли, але це набори загального синтезаторного банку, не записи.
  if (program === kitOverlayProgram(64) || program === kitOverlayProgram(65)) return false
  return NOTA_OVERLAYS.some((o) => o.program === program)
}

/** Перелік, з яким прийшов код: звідси setOverlays бере зсув банку попередніх записів. */
const DEFAULT_OVERLAYS = NOTA_OVERLAYS.slice()

/**
 * Замінити список живих інструментів (програма на комп'ютері: лише ті набори, які людина
 * завантажила, і нові з сайту — desktop/src/main/addons.ts). Масив той самий, змінюється вміст.
 * Набори доповнень не знають зсуву банку (bank) — береться з переліку коду для того самого файлу тієї самої
 * програми. Без цього (до 15.12) попередній запис зі зсувом (70040 — скрипка v2, банк 70) вантажився з банком 0
 * і, доданий останнім, грав замість нинішньої скрипки в усіх партіях скрипки.
 */
export function setOverlays(list: { program: number; url: string; bank?: number }[]) {
  NOTA_OVERLAYS.splice(
    0,
    NOTA_OVERLAYS.length,
    ...list.map((o) => {
      if (o.bank != null) return o
      const bank = DEFAULT_OVERLAYS.find((d) => d.program === o.program && d.url === o.url)?.bank
      return bank ? { ...o, bank } : o
    }),
  )
}

/**
 * Набори живих інструментів для програми на комп'ютері — за родинами General MIDI, тож
 * новий запис на сайті сам потрапляє в потрібний набір. Опис — для вікна «Доповнення».
 */
export const SOUND_PACKS: { id: string; title: string; purpose: string; programs: [number, number][] }[] = [
  { id: "organ", title: "Орган", purpose: "Церковний трубний орган — справжній запис замість синтезатора.", programs: [[16, 20]] },
  { id: "reeds", title: "Акордеон, баян, губна гармоніка", purpose: "Концертний акордеон і баян — кожна нота своїм записом, три сили звуку; губна гармоніка з живим вібрато.", programs: [[21, 23]] },
  // Раніше хор потрапляв у «Струнні» (40–55); тепер окремий набір — хор слухають частіше за струнні.
  { id: "choir", title: "Хор", purpose: "Хор ансамблем — «а-а» й «у-у» з записів справжнього хору.", programs: [[52, 54], [FEMALE_CHOIR, FEMALE_CHOIR], [MALE_CHOIR, MALE_CHOIR], [85, 85]] },
  // Рівні гобой, кларнет і фагот (1068, 1070, 1071) — у файлах «Духових», тож і в їхньому наборі; попередній
  // англійський ріжок (1069) — із загального банку, у «Попередніх звуках».
  { id: "legacy", title: "Попередні звуки", purpose: "Звуки, які замінили нові записи: хор і рояль загального банку, перший орган — щоб лишався вибір.", programs: [[LEGACY_OFFSET, LEGACY_OFFSET + 67], [LEGACY_OFFSET + 69, LEGACY_OFFSET + 69], [LEGACY_OFFSET + 72, LEGACY_OFFSET + 127]] },
  { id: "strings", title: "Струнні, арфа й литаври", purpose: "Скрипка, альт, віолончель, контрабас, струнний оркестр, піцикато, арфа, литаври.", programs: [[40, 55]] },
  { id: "winds", title: "Духові", purpose: "Труба, тромбон, валторна, туба, флейта, гобой, кларнет, фагот.", programs: [[56, 79], [LEGACY_OFFSET + 68, LEGACY_OFFSET + 68], [LEGACY_OFFSET + 70, LEGACY_OFFSET + 71], [2056, 2060]] },
  { id: "guitars", title: "Гітари й баси", purpose: "Класична й акустична гітара, електрогітари, бас-гітара, контрабас щипком.", programs: [[24, 39]] },
  { id: "drums", title: "Ударні установки", purpose: "Барабани й тарілки із записів справжніх установок: звичайна, велика, рок, джазова, м'які палички, ручна перкусія (кахон, конги).", programs: [[128000, 128127]] },
  { id: "bells", title: "Дзвони й інше", purpose: "Дзвони, дзвіночки та інші інструменти, яких немає в наборах вище.", programs: [[0, 15], [80, 127]] },
]

export function soundPackOf(program: number): string {
  // Варіанти (1024 FreePats, 57024 нейлон v4, 70000+ попередні записи) — у наборі свого інструмента: раніше
  // вони падали в «Дзвони», і програма не завантажувала їх разом із гітарами.
  // Спершу — сам номер: «попередні звуки» (1000+) мають власний набір; і лише для варіантів, яких немає в жодному
  // переліку (57024, 70000+), — набір їхнього інструмента. 30.09 сюди пішов одразу baseProgram, і набір
  // «Попередні звуки» спорожнів (його файл роз'їхався по наборах інструментів) — це ловить check-nota-sound.
  const has = (n: number) => SOUND_PACKS.find((p) => p.programs.some(([a, b]) => n >= a && n <= b))?.id
  return has(program) ?? has(baseProgram(program)) ?? "bells"
}

/** Назва інструмента зі значком «звучить записом справжнього». */
/**
 * Версія запису живого інструмента — з назви файлу банку (nota-guitar-nylon-v3.sf3 → «v3»). У списках
 * вона стоїть поруч із назвою (власник 30.09: «у переліку інструментів бачу звичайний нейлон без v3 — і з
 * іншими виправленими інструментами теж»): видно, що звук новий. Попередні звуки — окремими варіантами.
 */
export function soundVersion(program: number): string | null {
  if (LEGACY_SOUNDS.some((v) => v.program === program)) return null
  const o = NOTA_OVERLAYS.find((x) => x.program === program)
  const m = o ? /-v(\d+)\.sf[23]$/.exec(o.url) : null
  return m ? `v${m[1]}` : null
}

export function instrumentOption(label: string, program: number): string {
  if (!isLiveInstrument(program)) return label
  const v = soundVersion(program)
  return v ? `${label} ♪ ${v}` : `${label} ♪`
}

/** Англійські назви інструментів General MIDI (без пробілів і знаків, малими). */
const GM_ENGLISH = new Set(["accordion", "acousticbass", "acousticgrandpiano", "acousticguitarnylon", "acousticguitarsteel", "acousticpiano", "agogo", "altosax", "applause", "bagpipe", "banjo", "baritonesax", "bass", "bassoon", "birdtweet", "blownbottle", "brasssection", "breathnoise", "brightacousticpiano", "celesta", "cello", "choir", "choiraahs", "churchorgan", "clarinet", "clavinet", "contrabass", "distortionguitar", "drawbarorgan", "drumkit", "drums", "dulcimer", "electricbassfinger", "electricbasspick", "electricgrandpiano", "electricguitarclean", "electricguitarjazz", "electricguitarmuted", "electricpiano1", "electricpiano2", "englishhorn", "fiddle", "flute", "frenchhorn", "fretlessbass", "fx1rain", "fx2soundtrack", "fx3crystal", "fx4atmosphere", "fx5brightness", "fx6goblins", "fx7echoes", "fx8scifi", "glockenspiel", "grandpiano", "guitar", "guitarfretnoise", "guitarharmonics", "gunshot", "harmonica", "harpsichord", "helicopter", "honkytonkpiano", "kalimba", "koto", "lead1square", "lead2sawtooth", "lead3calliope", "lead4chiff", "lead5charang", "lead6voice", "lead7fifths", "lead8basslead", "marimba", "melodictom", "musicbox", "mutedtrumpet", "oboe", "ocarina", "orchestrahit", "orchestralharp", "organ", "overdrivenguitar", "pad1newage", "pad2warm", "pad3polysynth", "pad4choir", "pad5bowed", "pad6metallic", "pad7halo", "pad8sweep", "panflute", "percussion", "percussiveorgan", "piano", "piccolo", "pizzicatostrings", "recorder", "reedorgan", "reversecymbal", "rockorgan", "seashore", "shakuhachi", "shamisen", "shanai", "sitar", "slapbass1", "slapbass2", "sopranosax", "standard", "standardkit", "steeldrums", "stringensemble", "stringensemble1", "stringensemble2", "strings", "synthbass1", "synthbass2", "synthbrass1", "synthbrass2", "synthchoir", "synthdrum", "synthstrings1", "synthstrings2", "taikodrum", "tangoaccordion", "telephonering", "tenorsax", "timpani", "tinklebell", "tremolostrings", "trombone", "trumpet", "tuba", "tubularbells", "vibraphone", "viola", "violin", "voiceoohs", "whistle", "woodblock", "xylophone"])

/**
 * Назва партії, якщо вона щось каже людині; інакше "" (тоді партію звуть за
 * інструментом). Службові «Track 3», «Instrument2» — не назви, а «??????3» —
 * слід кирилиці, яку втратив той, хто колись зберігав файл (так у частині MIDI
 * Братства: у самому файлі байти «?»).
 */
export function meaningfulName(name: string | undefined): string {
  const n = (name ?? "").replace(/\s+/g, " ").trim()
  // Англійська назва General MIDI («Acoustic Grand Piano») — не назва партії, а
  // підпис, який нотна програма ставить сама, і часто неправдивий (так звалась
  // партія, що звучить віолончеллю). Краще назвати за справжнім інструментом.
  if (GM_ENGLISH.has(n.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "").replace(/\d+$/, ""))) return ""
  if (/^(track|трек|untitled|staff|instrument|инструмент|інструмент)[\s_-]*\d*$/i.test(n)) return ""
  if (/\?{2,}/.test(n) || !/[\p{L}\p{N}]/u.test(n.replace(/\?/g, ""))) return ""
  return n.slice(0, 40)
}

/**
 * Решта інструментів General MIDI — тих, яких немає у списку вибору вище, але
 * які трапляються у файлах (у MIDI Братства — саксофони, піколо, блокфлейта…).
 * Щоб у мікшері стояла назва, а не «Програма 65».
 */
const GM_OTHER: Record<number, string> = {
  2: "Електроакустичне фортепіано",
  3: "Фортепіано «хонкі-тонк»",
  4: "Електропіано (Rhodes)",
  5: "Електропіано (FM)",
  7: "Клавікорд",
  8: "Челеста",
  10: "Музична скринька",
  12: "Маримба",
  13: "Ксилофон",
  15: "Цимбали",
  17: "Орган (перкусійний)",
  18: "Рок-орган",
  22: "Губна гармоніка",
  31: "Гітарні флажолети",
  35: "Бас-гітара безладова",
  36: "Слеп-бас 1",
  37: "Слеп-бас 2",
  38: "Синтезаторний бас 1",
  39: "Синтезаторний бас 2",
  44: "Струнні (тремоло)",
  50: "Синтезаторні струнні 1",
  51: "Синтезаторні струнні 2",
  55: "Оркестровий акорд",
  59: "Труба із сурдиною",
  62: "Синтезаторна мідь 1",
  63: "Синтезаторна мідь 2",
  64: "Саксофон сопрано",
  66: "Саксофон тенор",
  67: "Саксофон баритон",
  72: "Флейта-пікколо",
  74: "Блокфлейта",
  75: "Пан-флейта",
  76: "Свист у пляшку",
  77: "Шакухачі",
  78: "Свист",
  79: "Окарина",
  80: "Синтезатор (квадрат)",
  81: "Синтезатор (пилка)",
  82: "Синтезатор (каліопа)",
  83: "Синтезатор (чіф)",
  84: "Синтезатор (чаранго)",
  86: "Синтезатор (квінти)",
  87: "Синтезатор (бас і соло)",
  88: "Підклад (нью-ейдж)",
  89: "Підклад (теплий)",
  90: "Підклад (полісинт)",
  91: "Підклад (хор)",
  92: "Підклад (смичковий)",
  93: "Підклад (металевий)",
  94: "Підклад (ореол)",
  95: "Підклад (розгортка)",
  96: "Ефект (дощ)",
  97: "Ефект (саундтрек)",
  98: "Ефект (кришталь)",
  99: "Ефект (атмосфера)",
  100: "Ефект (яскравість)",
  101: "Ефект (гобліни)",
  102: "Ефект (відлуння)",
  103: "Ефект (фантастика)",
  104: "Ситар",
  105: "Банджо",
  106: "Сямісен",
  108: "Калімба",
  109: "Волинка",
  110: "Скрипка (фідл)",
  111: "Шехнай",
  112: "Дзвоник",
  113: "Агого",
  114: "Сталеві барабани",
  115: "Дерев'яна коробочка",
  116: "Тайко",
  117: "Мелодичний том",
  118: "Синтезаторний барабан",
  119: "Тарілка навпаки",
  120: "Шум струни",
  121: "Дихання",
  122: "Морський прибій",
  123: "Спів птахів",
  124: "Телефонний дзвінок",
  125: "Гелікоптер",
  126: "Оплески",
  127: "Постріл",
}

/** Назва інструмента за програмою (або «Програма N»). */
export function instrumentLabel(program: number): string {
  return INSTRUMENTS.find((i) => i.program === program)?.label ?? GM_OTHER[program] ?? `Програма ${program + 1}`
}

/**
 * Який ключ ставити інструменту за замовчуванням. Низькі інструменти
 * пишуться в басовому ключі, тенорові — у скрипковому з вісімкою.
 */
const BASS_CLEF = new Set([32, 33, 34, 35, 36, 37, 38, 39, 42, 43, 57, 58, 70, 47, 5])
// Гітари — у скрипковому ключі з вісімкою: ноти пишуться як звучать (сучасне гітарне письмо; той самий
// вигляд, що й звичайний скрипковий ключ «октавою вище», але без двозначності — guitarNotation).
const OCTAVE_CLEF = new Set([60, 65, 71, 24, 25, 26, 27, 28, 29, 30, 31])

export function clefForProgram(program: number): "G" | "F" | "G8" {
  if (program === MALE_CHOIR || program === PREVIOUS_MALE_CHOIR || program === MALE_VOICE) return "F"
  const p = baseProgram(program)
  if (BASS_CLEF.has(p)) return "F"
  if (OCTAVE_CLEF.has(p)) return "G8"
  return "G"
}

/** Готові склади для ансамблів — щоб не збирати партії по одній. */
export const ENSEMBLES: { id: string; title: string; parts: { name: string; program: number; kit?: boolean }[] }[] = [
  {
    id: "strings4",
    title: "Струнний квартет",
    parts: [
      { name: "Скрипка I", program: 40 },
      { name: "Скрипка II", program: 40 },
      { name: "Альт", program: 41 },
      { name: "Віолончель", program: 42 },
    ],
  },
  {
    id: "brass4",
    title: "Мідні духові",
    parts: [
      { name: "Труба I", program: 56 },
      { name: "Труба II", program: 56 },
      { name: "Валторна", program: 60 },
      { name: "Тромбон", program: 57 },
    ],
  },
  {
    id: "winds4",
    title: "Дерев'яні духові",
    parts: [
      { name: "Флейта", program: 73 },
      { name: "Гобой", program: 68 },
      { name: "Кларнет", program: 71 },
      { name: "Фагот", program: 70 },
    ],
  },
  {
    id: "band",
    title: "Гурт",
    parts: [
      { name: "Мелодія", program: 73 },
      { name: "Фортепіано", program: 0 },
      { name: "Бас-гітара", program: 33 },
      { name: "Ударні", program: 0, kit: true },
    ],
  },
]
