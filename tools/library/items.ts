/**
 * Бібліотека інструментів — що в кожному наборі (власник 28.12.2026: «все библиотеки инструментов загружаются в
 * дополнениях без сборки приложения»). Один інструмент — один набір: живі ноти, окремі ноти для прийомів гри й проби
 * та попередній звук того самого файла — разом.
 *
 * Нове чи кращий запис: файл — у public/soundfonts чи public/live, рядок — тут, далі
 *   node tools/library/build.mjs            каталог library.json (розміри, sha256, перевірка)
 *   node tools/library/publish.mjs          файли й каталог — у випуск «library» на GitHub
 * Програму для цього не збирають: вона бере каталог звідти сама.
 *
 * Чим який інструмент звучить (програма → файл, зсув банку), написано в lib/nota/instruments.ts NOTA_OVERLAYS, а живі
 * ноти (гучність, межі) — у lib/nota/live/packs.ts LIVE_PACKS: з тих самих таблиць грає сайт. Тут — лише назви файлів.
 */
import type { LibraryText } from "@/lib/nota/sound-library"

const t = (uk: string, ru: string, en: string): LibraryText => ({ uk, ru, en })

export const GROUPS: { id: string; title: LibraryText }[] = [
  { id: "base", title: t("Основне", "Основное", "Essentials") },
  { id: "keys", title: t("Клавішні", "Клавишные", "Keyboards") },
  { id: "guitars", title: t("Гітари й баси", "Гитары и басы", "Guitars and basses") },
  { id: "strings", title: t("Струнні", "Струнные", "Strings") },
  { id: "woodwinds", title: t("Дерев'яні духові", "Деревянные духовые", "Woodwinds") },
  { id: "brass", title: t("Мідні духові", "Медные духовые", "Brass") },
  { id: "voices", title: t("Хор і голоси", "Хор и голоса", "Choir and voices") },
  { id: "drums", title: t("Ударні", "Ударные", "Drums") },
  { id: "bells", title: t("Дзвони й інше", "Колокола и другое", "Bells and more") },
  { id: "previous", title: t("Попередні записи", "Предыдущие записи", "Earlier recordings") },
]

export type ItemSource = {
  id: string
  group: string
  title: LibraryText
  purpose: LibraryText
  date: string
  /** Чиї це записи й на яких умовах — показує вікно «Доповнення» (ліцензії CC BY цього вимагають). */
  credit: string
  /** Банки: public/soundfonts/<назва>. */
  banks: string[]
  /** Живі ноти: public/live/nota-live-<назва>.nlp. */
  live?: string[]
  /**
   * Групи (програми LIVE_PACKS із seats), які грають записами інших наборів: струнний оркестр — скрипки, альта… Їхні пакети
   * входять і до цього набору; спільний файл завантажується раз.
   */
  seats?: number[]
  base?: true
  previous?: true
  needs?: string[]
}

// Чиї записи й на яких умовах; повні тексти — public/soundfonts/*.LICENSE.txt і public/live/nota-live.LICENSE.txt.
const VSCO = "VS Chamber Orchestra 2 CE (Versilian Studios) — CC0 1.0"
const VCSL = "Versilian Community Sample Library (Versilian Studios) — CC0 1.0"
const IOWA = "University of Iowa Electronic Music Studios, MIS"
const TINYSOL = "TinySOL (Ircam; C.-E. Cella, D. Ghisi, V. Lostanlen, F. Lévy, J. Fineberg, Y. Maresz) — CC BY 4.0"
const GUGS = "GeneralUser GS 2.0.3 (S. Christian Collins)"
const CHURCH = "HybridReverb2 (Ruhr-Universität Bochum; C. Borß, R. Martin) — CC BY-SA 4.0"
const URMP = "URMP (University of Rochester; B. Li, X. Liu, K. Dinesh, Z. Duan, G. Sharma) — CC0 1.0"
const BRICKS = "ChoraleBricks (S. Balke, A. Berndt, M. Müller) — CC BY 4.0"
const CSD = "Choral Singing Dataset (H. Cuesta, E. Gómez, A. Martorell, F. Loáiciga) — CC BY 4.0"
const VOCALSET = "VocalSet (J. Wilkins, P. Seetharaman, A. Wahl, B. Pardo) — CC BY 4.0"
const SSO = "Sonatina Symphonic Orchestra (Mattias Westlund) — CC Sampling Plus 1.0"
const SALAMANDER = "Salamander Grand Piano V3 (Alexander Holm) — CC BY 3.0"
const MTG = "MTG Solo Saxophones (Music Technology Group, Universitat Pompeu Fabra) — CC BY 4.0"
const EGIPT = "EG-IPT (M. Fiorini, N. Brochec, J. Borg, R. Pasini) — CC BY 4.0"
const EGFX = "EGFxSet (H. Pedroza, G. Meza, I. R. Roman) — CC BY 4.0"
const AGPT = "AG-PT-set (D. Stefani, L. Turchet) — CC BY 4.0"
const KARORYFER = "Karoryfer Samples (D. Smolken) — CC0 1.0"
const AVL = "AVL Drumkits (Glen MacArthur) — CC BY-SA 3.0"
const MULDJORD = "MuldjordKit (Lars Muldjord) — CC BY 4.0"
const GTOWN = "G-Town Church Sampling Project (Tobias Marberger) — CC Sampling Plus 1.0"
const EUTERPEA = "Euterpea Studio Harmonium — CC0 1.0"
const FREEPATS = "FreePats — CC0 1.0"
const LEARMAN = "Discord SFZ GM Bank, Martin HD28 (Jeff Learman) — CC0 1.0"
const GITAURU = "Ella Gitauru 5 (Malaclypse the Younger) — MIT"
const GUITARSET = "GuitarSet (Q. Xi, R. Bittner, J. Pauwels, X. Ye, J. P. Bello) — CC BY 4.0"
const TECHS = "Guitar-TECHS (H. Pedroza, T. Taheri, W. Abreu, R. Corey, I. R. Roman) — CC BY 4.0"
const ALBUMDB = "AlbumDB (T. McKenzie, E. Moliner Juanpere, A. Wright) — CC BY 4.0"
const by = (...list: string[]) => list.join("; ")

/** Живі ноти — однаковими словами в усіх описах. */
const LIVE = t(
  "Жива гра: партія складається з нот, які зіграли музиканти у справжніх виконаннях, — з їхнім подихом, вібрато й переходами.",
  "Живая игра: партия складывается из нот, которые сыграли музыканты в настоящих исполнениях, — с их дыханием, вибрато и переходами.",
  "Live playing: the part is built from notes musicians played in real performances — with their breath, vibrato and transitions.",
)
/** Жива гітара: не ноти поодинці, а цілі удари гітариста (lib/nota/live/pluck.ts). */
const LIVE_GUITAR = t(
  "Жива гра: акорди й перебір складаються з ударів, які гітарист зіграв у справжніх виконаннях, — разом із шурхотом пальців, послабленням струн і природним згасанням.",
  "Живая игра: аккорды и перебор складываются из ударов, которые гитарист сыграл в настоящих исполнениях, — вместе с шорохом пальцев, глушением струн и естественным затуханием.",
  "Live playing: strums and picking are built from strokes a guitarist played in real performances — with finger noise, damping and the natural decay of the strings.",
)
/** Група з живих партій: чиї записи — після цих слів. */
const LIVE_GROUP = t(
  "Жива гра: кожен голос ведуть кілька музикантів, і кожен — своїми нотами зі справжніх виконань.",
  "Живая игра: каждый голос ведут несколько музыкантов, и каждый — своими нотами из настоящих исполнений.",
  "Live playing: several players carry every voice, each with their own notes from real performances.",
)
const plus = (a: LibraryText, b: LibraryText): LibraryText => ({ uk: `${a.uk} ${b.uk}`, ru: `${a.ru} ${b.ru}`, en: `${a.en} ${b.en}` })

export const ITEMS: ItemSource[] = [
  {
    id: "base",
    group: "base",
    base: true,
    title: t("Основний набір", "Основной набор", "Basic set"),
    purpose: t(
      "Потрібен програмі для гри: відлуння церкви й прості звуки рідкісних інструментів, яких немає в списку нижче. Завантажується разом із першим інструментом.",
      "Нужен программе для игры: отзвук церкви и простые звуки редких инструментов, которых нет в списке ниже. Загружается вместе с первым инструментом.",
      "Needed for playback: the church reverb and simple sounds for rare instruments that are not listed below. It is downloaded together with the first instrument.",
    ),
    date: "2026-11-26",
    credit: by(GUGS, CHURCH),
    banks: ["nota-gm-v1.sf3", "nota-church-ir-v2.wav"],
  },

  // ── Клавішні ──
  {
    id: "piano",
    group: "keys",
    title: t("Рояль і світле фортепіано", "Рояль и светлое фортепиано", "Grand piano and bright piano"),
    purpose: t(
      "Yamaha C5 (Salamander Grand Piano): дев'ять сил удару, кожна нота звучить стільки, скільки звучала струна. Чути й сам рояль: як вертається клавіша, відгукується струна під демпфером і ходить педаль.",
      "Yamaha C5 (Salamander Grand Piano): девять сил удара, каждая нота звучит столько, сколько звучала струна. Слышен и сам рояль: как возвращается клавиша, отзывается струна под демпфером и ходит педаль.",
      "Yamaha C5 (Salamander Grand Piano): nine velocity layers, every note rings as long as the string did. You also hear the piano itself: keys returning, strings answering under the dampers, the pedal moving.",
    ),
    date: "2026-12-29",
    credit: by(SALAMANDER),
    banks: ["nota-piano-v3.sf3", "nota-piano-mech-v1.sf3"],
  },
  {
    id: "piano-kawai",
    group: "keys",
    title: t("Рояль Kawai", "Рояль Kawai", "Kawai grand"),
    purpose: t(
      "М'якший концертний рояль (Versilian Community Sample Library), записи цілком — і звук клавіші та струни, коли її відпускають.",
      "Более мягкий концертный рояль (Versilian Community Sample Library), записи целиком — и звук клавиши и струны, когда её отпускают.",
      "A softer concert grand (Versilian Community Sample Library), full-length recordings, with the sound of keys and strings being released.",
    ),
    date: "2026-12-29",
    credit: by(VCSL),
    banks: ["nota-piano-kawai-v3.sf3", "nota-piano-kawai-mech-v1.sf3"],
  },
  {
    id: "piano-upright",
    group: "keys",
    title: t("Піаніно", "Пианино", "Upright piano"),
    purpose: t(
      "Піаніно Knight: 45 записаних нот, струна тане сама; чути, як вертаються клавіші й ходить педаль (Versilian Community Sample Library).",
      "Пианино Knight: 45 записанных нот, струна затухает сама; слышно, как возвращаются клавиши и ходит педаль (Versilian Community Sample Library).",
      "A Knight upright: 45 recorded notes with natural decay, the keys returning and the pedal moving (Versilian Community Sample Library).",
    ),
    date: "2026-12-29",
    credit: by(VCSL),
    banks: ["nota-piano-upright-v3.sf3", "nota-piano-upright-mech-v1.sf3"],
  },
  {
    id: "organ",
    group: "keys",
    title: t("Орган (церковний)", "Орган (церковный)", "Church organ"),
    purpose: t("Трубний орган у церкві — записи VS Chamber Orchestra 2.", "Трубный орган в церкви — записи VS Chamber Orchestra 2.", "A pipe organ recorded in a church — VS Chamber Orchestra 2."),
    date: "2026-10-04",
    credit: by(VSCO),
    banks: ["nota-organ-v2.sf3"],
  },
  {
    id: "harmonium",
    group: "keys",
    title: t("Фісгармонія", "Фисгармония", "Reed organ"),
    purpose: t("Euterpea Studio Harmonium: кожна нота своїм записом.", "Euterpea Studio Harmonium: каждая нота своей записью.", "Euterpea Studio Harmonium: every note has its own recording."),
    date: "2026-10-04",
    credit: by(EUTERPEA),
    banks: ["nota-harmonium-v1.sf3"],
  },
  {
    id: "harpsichord",
    group: "keys",
    title: t("Клавесин", "Клавесин", "Harpsichord"),
    purpose: t(
      "Три звучання: регістр 8′, регістр 4′ і обидва разом; чути, як стрибунці вертаються повз струни (Versilian Community Sample Library).",
      "Три звучания: регистр 8′, регистр 4′ и оба вместе; слышно, как прыгунки возвращаются мимо струн (Versilian Community Sample Library).",
      "Three sounds: the 8′ stop, the 4′ stop and both together, with the jacks falling back past the strings (Versilian Community Sample Library).",
    ),
    date: "2026-12-29",
    credit: by(VCSL),
    banks: ["nota-harpsichord-v1.sf3", "nota-harpsichord-mech-v1.sf3"],
  },
  {
    id: "accordion",
    group: "keys",
    title: t("Акордеон", "Аккордеон", "Accordion"),
    purpose: t("Концертний акордеон: кожна нота своїм записом, три сили звуку (TinySOL, IRCAM).", "Концертный аккордеон: каждая нота своей записью, три силы звука (TinySOL, IRCAM).", "A concert accordion: every note recorded at three dynamics (TinySOL, IRCAM)."),
    date: "2026-10-04",
    credit: by(TINYSOL),
    banks: ["nota-accordion-v1.sf3"],
  },
  {
    id: "bayan",
    group: "keys",
    title: t("Баян", "Баян", "Bayan (button accordion)"),
    purpose: t("Кожна нота своїм записом, три сили звуку (TinySOL, IRCAM).", "Каждая нота своей записью, три силы звука (TinySOL, IRCAM).", "Every note recorded at three dynamics (TinySOL, IRCAM)."),
    date: "2026-10-04",
    credit: by(TINYSOL),
    banks: ["nota-bayan-v1.sf3"],
  },

  // ── Гітари й баси ──
  {
    id: "guitar-nylon",
    group: "guitars",
    title: t("Гітара (нейлон)", "Гитара (нейлон)", "Nylon guitar"),
    purpose: t("Класична гітара Raimundo 118: кожен лад кожної струни (University of Iowa).", "Классическая гитара Raimundo 118: каждый лад каждой струны (University of Iowa).", "A Raimundo 118 classical guitar: every fret of every string (University of Iowa)."),
    date: "2026-10-04",
    credit: by(IOWA, FREEPATS),
    banks: ["nota-guitar-nylon-v3.sf3"],
  },
  {
    id: "guitar-steel",
    group: "guitars",
    title: t("Гітара (метал) і 12-струнна", "Гитара (металл) и 12-струнная", "Steel guitar and 12-string"),
    purpose: plus(LIVE_GUITAR, t("Прийоми гри й проба ноти — гітара Taylor, кожен лад кожної струни (AG-PT-set).", "Приёмы игры и проба ноты — гитара Taylor, каждый лад каждой струны (AG-PT-set).", "Techniques and single notes use a Taylor guitar, every fret of every string (AG-PT-set).")),
    date: "2026-12-29",
    credit: by(GUITARSET, AGPT),
    banks: ["nota-guitar-steel-v4.sf3"],
    live: ["guitarsteel-v1"],
  },
  {
    id: "guitar-archtop",
    group: "guitars",
    title: t("Гітара акустична (арктоп)", "Гитара акустическая (арктоп)", "Acoustic guitar (archtop)"),
    purpose: t("Чотири сили удару (Shinyguitar, Karoryfer Samples).", "Четыре силы удара (Shinyguitar, Karoryfer Samples).", "Four dynamic layers (Shinyguitar, Karoryfer Samples)."),
    date: "2026-10-04",
    credit: by(KARORYFER),
    banks: ["nota-guitar-archtop-v1.sf3"],
  },
  {
    id: "guitar-clean",
    group: "guitars",
    title: t("Електрогітара (чиста)", "Электрогитара (чистая)", "Electric guitar (clean)"),
    purpose: plus(LIVE_GUITAR, t("Сигнал звукознімача кожної струни пропущено крізь виміряний відгук справжнього гітарного підсилювача. Приглушення долонею й флажолети — записи EG-IPT.", "Сигнал звукоснимателя каждой струны пропущен через измеренный отклик настоящего гитарного усилителя. Приглушение ладонью и флажолеты — записи EG-IPT.", "Each string's pickup signal goes through the measured response of a real guitar amplifier. Palm mutes and harmonics are EG-IPT recordings.")),
    date: "2026-12-29",
    credit: by(GUITARSET, TECHS, EGIPT),
    banks: ["nota-guitar-clean-v5.sf3"],
    live: ["guitarclean-v1"],
  },
  {
    id: "guitar-jazz",
    group: "guitars",
    title: t("Електрогітара (джаз)", "Электрогитара (джаз)", "Electric guitar (jazz)"),
    purpose: plus(LIVE_GUITAR, t("Сигнал звукознімача кожної струни пропущено крізь виміряний відгук справжнього підсилювача, темнішого за тембром. Приглушення долонею й флажолети — записи EG-IPT.", "Сигнал звукоснимателя каждой струны пропущен через измеренный отклик настоящего усилителя, более тёмного по тембру. Приглушение ладонью и флажолеты — записи EG-IPT.", "Each string's pickup signal goes through the measured response of a real, darker-sounding amplifier. Palm mutes and harmonics are EG-IPT recordings.")),
    date: "2026-12-29",
    credit: by(GUITARSET, TECHS, EGIPT),
    banks: ["nota-guitar-jazz-v5.sf3"],
    live: ["guitarjazz-v1"],
  },
  {
    id: "guitar-muted",
    group: "guitars",
    title: t("Електрогітара (приглушена)", "Электрогитара (приглушённая)", "Electric guitar (muted)"),
    purpose: t("Приглушення долонею — записи цілком (EG-IPT).", "Приглушение ладонью — записи целиком (EG-IPT).", "Palm mutes, full-length recordings (EG-IPT)."),
    date: "2026-12-26",
    credit: by(EGIPT),
    banks: ["nota-guitar-muted-v3.sf3"],
  },
  {
    id: "guitar-overdrive",
    group: "guitars",
    title: t("Електрогітара (овердрайв)", "Электрогитара (овердрайв)", "Electric guitar (overdrive)"),
    purpose: t("Ноти, зіграні через справжню педаль Boss BD-2 (EGFxSet); приглушення й флажолети — EG-IPT.", "Ноты, сыгранные через настоящую педаль Boss BD-2 (EGFxSet); приглушение и флажолеты — EG-IPT.", "Notes played through a real Boss BD-2 pedal (EGFxSet); mutes and harmonics from EG-IPT."),
    date: "2026-12-26",
    credit: by(EGFX, EGIPT, GUGS),
    banks: ["nota-guitar-overdrive-v6.sf3"],
  },
  {
    id: "guitar-distortion",
    group: "guitars",
    title: t("Електрогітара (дисторшн)", "Электрогитара (дисторшн)", "Electric guitar (distortion)"),
    purpose: t("Ноти, зіграні через справжню педаль ProCo RAT 2 (EGFxSet); приглушення й флажолети — EG-IPT.", "Ноты, сыгранные через настоящую педаль ProCo RAT 2 (EGFxSet); приглушение и флажолеты — EG-IPT.", "Notes played through a real ProCo RAT 2 pedal (EGFxSet); mutes and harmonics from EG-IPT."),
    date: "2026-12-26",
    credit: by(EGFX, EGIPT, GUGS),
    banks: ["nota-guitar-distortion-v6.sf3"],
  },
  {
    id: "bass-finger",
    group: "guitars",
    title: t("Бас-гітара (пальцями)", "Бас-гитара (пальцами)", "Bass guitar (fingered)"),
    purpose: t("Жива гра: партія складається з нот, які бас-гітарист зіграв у піснях справжнього альбому. Прийоми гри, проба ноти й верхні лади — бас «Thunderbird» (Karoryfer Samples).", "Живая игра: партия складывается из нот, которые бас-гитарист сыграл в песнях настоящего альбома. Приёмы игры, проба ноты и верхние лады — бас «Thunderbird» (Karoryfer Samples).", "Live playing: the part is built from notes a bassist played in the songs of a real album. Techniques, single notes and the highest frets use a “Thunderbird” bass (Karoryfer Samples)."),
    date: "2026-12-29",
    credit: by(ALBUMDB, KARORYFER),
    banks: ["nota-bass-finger-v6.sf3"],
    live: ["bassfinger-v1"],
  },
  {
    id: "bass-pick",
    group: "guitars",
    title: t("Бас-гітара (медіатором)", "Бас-гитара (медиатором)", "Bass guitar (picked)"),
    purpose: t("Black And Blue Basses (Karoryfer Samples).", "Black And Blue Basses (Karoryfer Samples).", "Black And Blue Basses (Karoryfer Samples)."),
    date: "2026-10-04",
    credit: by(KARORYFER),
    banks: ["nota-bass-pick-v3.sf3"],
  },

  // ── Струнні ──
  {
    id: "violin",
    group: "strings",
    title: t("Скрипка", "Скрипка", "Violin"),
    purpose: plus(LIVE, t("Прийоми гри й проба ноти — окремі записи (TinySOL, University of Iowa).", "Приёмы игры и проба ноты — отдельные записи (TinySOL, University of Iowa).", "Techniques and single notes use separate recordings (TinySOL, University of Iowa).")),
    date: "2026-12-26",
    credit: by(URMP, TINYSOL, IOWA, VSCO, GUGS),
    banks: ["nota-violin-v8.sf3"],
    live: ["violin-v1"],
  },
  {
    id: "viola",
    group: "strings",
    title: t("Альт", "Альт", "Viola"),
    purpose: plus(LIVE, t("Прийоми гри й проба ноти — окремі записи (TinySOL, University of Iowa).", "Приёмы игры и проба ноты — отдельные записи (TinySOL, University of Iowa).", "Techniques and single notes use separate recordings (TinySOL, University of Iowa).")),
    date: "2026-12-26",
    credit: by(URMP, TINYSOL, IOWA, VSCO, GUGS),
    banks: ["nota-viola-v8.sf3"],
    live: ["viola-v1"],
  },
  {
    id: "cello",
    group: "strings",
    title: t("Віолончель", "Виолончель", "Cello"),
    purpose: plus(LIVE, t("Прийоми гри й проба ноти — окремі записи (TinySOL, University of Iowa).", "Приёмы игры и проба ноты — отдельные записи (TinySOL, University of Iowa).", "Techniques and single notes use separate recordings (TinySOL, University of Iowa).")),
    date: "2026-12-26",
    credit: by(URMP, TINYSOL, IOWA, VSCO, GUGS),
    banks: ["nota-cello-v8.sf3"],
    live: ["cello-v1"],
  },
  {
    id: "contrabass",
    group: "strings",
    title: t("Контрабас (смичок і щипок)", "Контрабас (смычок и щипок)", "Double bass (bowed and plucked)"),
    purpose: plus(LIVE, t("Щипок — кожна нота своїм записом, три сили (University of Iowa).", "Щипок — каждая нота своей записью, три силы (University of Iowa).", "Pizzicato: every note recorded at three dynamics (University of Iowa).")),
    date: "2026-12-27",
    credit: by(URMP, TINYSOL, IOWA, VSCO, GUGS),
    banks: ["nota-contrabass-v10.sf3", "nota-contrabass-pizz-v4.sf3"],
    live: ["doublebass-v1"],
  },
  {
    id: "strings",
    group: "strings",
    title: t("Струнний оркестр і піцикато", "Струнный оркестр и пиццикато", "String ensemble and pizzicato"),
    purpose: plus(
      LIVE_GROUP,
      t(
        "Записи — спільні з наборами скрипки, альта, віолончелі й контрабаса: завантажені там, удруге не качаються. Піцикато, тремоло і проба ноти — групи VS Chamber Orchestra 2.",
        "Записи — общие с наборами скрипки, альта, виолончели и контрабаса: загруженные там, второй раз не скачиваются. Пиццикато, тремоло и проба ноты — группы VS Chamber Orchestra 2.",
        "The recordings are shared with the violin, viola, cello and double bass sets, so nothing is downloaded twice. Pizzicato, tremolo and single notes: VS Chamber Orchestra 2 sections.",
      ),
    ),
    date: "2026-12-29",
    credit: by(URMP, VSCO),
    banks: ["nota-strings-v5.sf3", "nota-pizzicato-v2.sf3"],
    seats: [48, 49],
  },
  {
    id: "harp",
    group: "strings",
    title: t("Арфа", "Арфа", "Harp"),
    purpose: t("Концертна арфа: дві сили щипка, струна тане сама (Versilian Community Sample Library).", "Концертная арфа: две силы щипка, струна затухает сама (Versilian Community Sample Library).", "A concert harp: two dynamic layers with natural decay (Versilian Community Sample Library)."),
    date: "2026-12-26",
    credit: by(VCSL),
    banks: ["nota-harp-v3.sf3"],
  },
  {
    id: "mandolin",
    group: "strings",
    title: t("Мандоліна / домра", "Мандолина / домра", "Mandolin / domra"),
    purpose: t("G-Town Church Sampling Project.", "G-Town Church Sampling Project.", "G-Town Church Sampling Project."),
    date: "2026-10-04",
    credit: by(GTOWN),
    banks: ["nota-mandolin-v1.sf3"],
  },

  // ── Дерев'яні духові ──
  {
    id: "piccolo",
    group: "woodwinds",
    title: t("Флейта-пікколо", "Флейта-пикколо", "Piccolo"),
    purpose: t("VS Chamber Orchestra 2; її бере й третя флейта за словом «Piccolo» над нотами.", "VS Chamber Orchestra 2; её берёт и третья флейта по слову «Piccolo» над нотами.", "VS Chamber Orchestra 2; also used by the third flute where the score says “Piccolo”."),
    date: "2026-12-13",
    credit: by(VSCO, GUGS),
    banks: ["nota-piccolo-v1.sf3"],
  },
  { id: "flute", group: "woodwinds", title: t("Флейта", "Флейта", "Flute"), purpose: LIVE, date: "2026-12-26", credit: by(URMP, BRICKS, VSCO, IOWA), banks: ["nota-flute-v7.sf3"], live: ["flute-v1"] },
  {
    id: "recorder",
    group: "woodwinds",
    title: t("Блокфлейта", "Блокфлейта", "Recorder"),
    purpose: t("Versilian Community Sample Library.", "Versilian Community Sample Library.", "Versilian Community Sample Library."),
    date: "2026-11-26",
    credit: by(VCSL),
    banks: ["nota-recorder-v2.sf3"],
  },
  { id: "oboe", group: "woodwinds", title: t("Гобой", "Гобой", "Oboe"), purpose: LIVE, date: "2026-12-26", credit: by(URMP, BRICKS, IOWA, VSCO), banks: ["nota-oboe-v5.sf3"], live: ["oboe-v1"] },
  { id: "english-horn", group: "woodwinds", title: t("Англійський ріжок", "Английский рожок", "English horn"), purpose: LIVE, date: "2026-12-26", credit: by(BRICKS, SSO), banks: ["nota-english-horn-v2.sf3"], live: ["englishhorn-v1"] },
  { id: "clarinet", group: "woodwinds", title: t("Кларнет", "Кларнет", "Clarinet"), purpose: LIVE, date: "2026-12-26", credit: by(URMP, BRICKS, IOWA, VSCO), banks: ["nota-clarinet-v6.sf3"], live: ["clarinet-v1"] },
  { id: "bass-clarinet", group: "woodwinds", title: t("Бас-кларнет", "Бас-кларнет", "Bass clarinet"), purpose: LIVE, date: "2026-12-26", credit: by(BRICKS, IOWA), banks: ["nota-bass-clarinet-v1.sf3"], live: ["bassclarinet-v1"] },
  { id: "bassoon", group: "woodwinds", title: t("Фагот", "Фагот", "Bassoon"), purpose: LIVE, date: "2026-12-26", credit: by(URMP, VSCO), banks: ["nota-bassoon-v5.sf3"], live: ["bassoon-v1"] },
  {
    id: "sax-soprano",
    group: "woodwinds",
    title: t("Саксофон сопрано", "Саксофон сопрано", "Soprano sax"),
    purpose: t("Окремі ноти MTG Solo Saxophones.", "Отдельные ноты MTG Solo Saxophones.", "Single notes from MTG Solo Saxophones."),
    date: "2026-11-26",
    credit: by(MTG),
    banks: ["nota-sax-soprano-v2.sf3"],
  },
  { id: "sax-alto", group: "woodwinds", title: t("Саксофон альт", "Альт-саксофон", "Alto saxophone"), purpose: LIVE, date: "2026-12-26", credit: by(URMP, BRICKS, MTG), banks: ["nota-sax-alto-v2.sf3"], live: ["saxalto-v1"] },
  {
    id: "sax-tenor",
    group: "woodwinds",
    title: t("Саксофон тенор", "Саксофон тенор", "Tenor sax"),
    purpose: t("Окремі ноти MTG Solo Saxophones; варіант із живим вібрато й стакато — Versilian Community Sample Library.", "Отдельные ноты MTG Solo Saxophones; вариант с живым вибрато и стаккато — Versilian Community Sample Library.", "Single notes from MTG Solo Saxophones; a variant with live vibrato and staccato — Versilian Community Sample Library."),
    date: "2026-11-26",
    credit: by(MTG, VCSL),
    banks: ["nota-sax-tenor-v2.sf3", "nota-sax-tenor-vib-v1.sf3"],
  },
  { id: "sax-baritone", group: "woodwinds", title: t("Саксофон баритон", "Саксофон баритон", "Baritone sax"), purpose: LIVE, date: "2026-12-26", credit: by(BRICKS, MTG), banks: ["nota-sax-baritone-v2.sf3"], live: ["saxbaritone-v1"] },
  {
    id: "harmonica",
    group: "woodwinds",
    title: t("Губна гармоніка", "Губная гармошка", "Harmonica"),
    purpose: t("Із живим вібрато (Versilian Community Sample Library).", "С живым вибрато (Versilian Community Sample Library).", "With live vibrato (Versilian Community Sample Library)."),
    date: "2026-10-04",
    credit: by(VCSL),
    banks: ["nota-harmonica-v1.sf3"],
  },

  // ── Мідні духові ──
  { id: "trumpet", group: "brass", title: t("Труба", "Труба", "Trumpet"), purpose: LIVE, date: "2026-12-26", credit: by(URMP, BRICKS, IOWA, VSCO), banks: ["nota-trumpet-v4.sf3", "nota-trumpet-sec-v1.sf3"], live: ["trumpet-v1"] },
  { id: "trombone", group: "brass", title: t("Тромбон", "Тромбон", "Trombone"), purpose: LIVE, date: "2026-12-26", credit: by(URMP, BRICKS, IOWA, VSCO), banks: ["nota-trombone-v4.sf3", "nota-trombone-sec-v1.sf3"], live: ["trombone-v1"] },
  { id: "horn", group: "brass", title: t("Валторна", "Валторна", "French horn"), purpose: LIVE, date: "2026-12-26", credit: by(URMP, BRICKS, VSCO), banks: ["nota-horn-v3.sf3", "nota-horn-sec-v1.sf3"], live: ["horn-v1"] },
  { id: "tuba", group: "brass", title: t("Туба", "Туба", "Tuba"), purpose: LIVE, date: "2026-12-26", credit: by(URMP, BRICKS, VSCO, TINYSOL), banks: ["nota-tuba-v5.sf3", "nota-tuba-sec-v2.sf3"], live: ["tuba-v1"] },
  {
    id: "brass-section",
    group: "brass",
    title: t("Мідна група", "Медная группа", "Brass section"),
    purpose: plus(
      LIVE_GROUP,
      t(
        "Записи — спільні з наборами труби, валторни, тромбона й туби: завантажені там, удруге не качаються. Проба ноти — VS Chamber Orchestra 2.",
        "Записи — общие с наборами трубы, валторны, тромбона и тубы: загруженные там, второй раз не скачиваются. Проба ноты — VS Chamber Orchestra 2.",
        "The recordings are shared with the trumpet, horn, trombone and tuba sets, so nothing is downloaded twice. Single notes: VS Chamber Orchestra 2.",
      ),
    ),
    date: "2026-12-29",
    credit: by(URMP, BRICKS, VSCO),
    banks: ["nota-brass-section-v1.sf3"],
    seats: [61],
  },

  // ── Хор і голоси ──
  {
    id: "choir",
    group: "voices",
    title: t("Хор: мішаний, жіночий, чоловічий", "Хор: смешанный, женский, мужской", "Choir: mixed, female, male"),
    purpose: t(
      "Живий спів: справжній хор, по четверо співаків на партію, — з подихом, переходами й складами творів, які він співав (Choral Singing Dataset).",
      "Живое пение: настоящий хор, по четыре певца на партию, — с дыханием, переходами и слогами произведений, которые он пел (Choral Singing Dataset).",
      "Live singing: a real choir, four singers to a part, with the breath, transitions and syllables of the pieces it sang (Choral Singing Dataset).",
    ),
    date: "2026-12-26",
    credit: by(CSD, SSO, GUGS),
    banks: ["nota-choir-ens-v2.sf3", "nota-choir-female-v3.sf3", "nota-choir-male-v3.sf3"],
    live: ["choir-v1"],
  },
  {
    id: "voice",
    group: "voices",
    title: t("Голос (соло): жіночий і чоловічий", "Голос (соло): женский и мужской", "Solo voice: female and male"),
    purpose: t("Живий спів на «а»: сопрано й тенор (VocalSet).", "Живое пение на «а»: сопрано и тенор (VocalSet).", "Live singing on “ah”: soprano and tenor (VocalSet)."),
    date: "2026-12-26",
    credit: by(VOCALSET, GUGS),
    banks: ["nota-voice-v1.sf3"],
    live: ["voicefemale-v1", "voicemale-v1"],
  },

  // ── Ударні ──
  {
    id: "drums",
    group: "drums",
    title: t("Ударна установка", "Ударная установка", "Drum kit"),
    purpose: t("Установка Black Pearl (AVL Drumkits); нею клацає й метроном.", "Установка Black Pearl (AVL Drumkits); ею щёлкает и метроном.", "The Black Pearl kit (AVL Drumkits); the metronome uses it too."),
    date: "2026-12-26",
    credit: by(AVL, VCSL, GUGS),
    banks: ["nota-drums-pearl-v2.sf3"],
  },
  { id: "drums-room", group: "drums", title: t("Установка велика (кімната)", "Установка большая (комната)", "Big kit (room)"), purpose: t("AVL Drumkits.", "AVL Drumkits.", "AVL Drumkits."), date: "2026-12-26", credit: by(AVL, VCSL, GUGS), banks: ["nota-drums-zeppelin-v2.sf3"] },
  { id: "drums-rock", group: "drums", title: t("Рок-установка", "Рок-установка", "Rock kit"), purpose: t("MuldjordKit.", "MuldjordKit.", "MuldjordKit."), date: "2026-12-26", credit: by(MULDJORD, VCSL, GUGS), banks: ["nota-drums-muldjord-v2.sf3"] },
  { id: "drums-jazz", group: "drums", title: t("Джазова установка", "Джазовая установка", "Jazz kit"), purpose: t("AVL Drumkits.", "AVL Drumkits.", "AVL Drumkits."), date: "2026-12-26", credit: by(AVL, VCSL, GUGS), banks: ["nota-drums-bop-v2.sf3"] },
  { id: "drums-rods", group: "drums", title: t("Джазова, м'які палички", "Джазовая, мягкие палочки", "Jazz kit, hot rods"), purpose: t("AVL Drumkits.", "AVL Drumkits.", "AVL Drumkits."), date: "2026-12-26", credit: by(AVL, VCSL, GUGS), banks: ["nota-drums-rods-v2.sf3"] },
  {
    id: "drums-hand",
    group: "drums",
    title: t("Ручна перкусія (кахон, конги)", "Ручная перкуссия (кахон, конги)", "Hand percussion (cajon, congas)"),
    purpose: t("Versilian Community Sample Library.", "Versilian Community Sample Library.", "Versilian Community Sample Library."),
    date: "2026-12-26",
    credit: by(VCSL, GUGS),
    banks: ["nota-drums-hand-v2.sf3"],
  },
  {
    id: "drums-orchestra",
    group: "drums",
    title: t("Оркестрові ударні", "Оркестровые ударные", "Orchestral percussion"),
    purpose: t("Великий і малий барабани, тарілки, гонг, литаври (Versilian Community Sample Library).", "Большой и малый барабаны, тарелки, гонг, литавры (Versilian Community Sample Library).", "Bass and snare drums, cymbals, gong, timpani (Versilian Community Sample Library)."),
    date: "2026-12-26",
    credit: by(VCSL, GUGS),
    banks: ["nota-drums-orchestra-v2.sf3"],
  },

  // ── Дзвони й інше ──
  {
    id: "timpani",
    group: "bells",
    title: t("Литаври", "Литавры", "Timpani"),
    purpose: t("Три сили удару й повтори (Versilian Community Sample Library).", "Три силы удара и повторы (Versilian Community Sample Library).", "Three dynamic layers with round robins (Versilian Community Sample Library)."),
    date: "2026-12-26",
    credit: by(VCSL),
    banks: ["nota-timpani-v4.sf3"],
  },
  {
    id: "bells",
    group: "bells",
    title: t("Дзвони", "Колокола", "Tubular bells"),
    purpose: t("Оркестрові дзвони: дві сили удару, нота тане сама (Versilian Community Sample Library).", "Оркестровые колокола: две силы удара, нота затухает сама (Versilian Community Sample Library).", "Orchestral bells: two dynamic layers with natural decay (Versilian Community Sample Library)."),
    date: "2026-12-27",
    credit: by(VCSL),
    banks: ["nota-bells-v2.sf3"],
  },
  {
    id: "glockenspiel",
    group: "bells",
    title: t("Дзвіночки", "Колокольчики", "Glockenspiel"),
    purpose: t("Кожна пластина своїм записом, дві сили удару (University of Iowa).", "Каждая пластина своей записью, две силы удара (University of Iowa).", "Every bar recorded at two dynamics (University of Iowa)."),
    date: "2026-12-27",
    credit: by(IOWA, VCSL),
    banks: ["nota-glockenspiel-v2.sf3"],
  },
  {
    id: "vibraphone",
    group: "bells",
    title: t("Вібрафон", "Вибрафон", "Vibraphone"),
    purpose: t("Тверді й м'які палички та смичок: кожна пластина своїм записом (University of Iowa).", "Твёрдые и мягкие палочки и смычок: каждая пластина своей записью (University of Iowa).", "Hard and soft mallets and bowed: every bar has its own recording (University of Iowa)."),
    date: "2026-12-27",
    credit: by(IOWA, VCSL),
    banks: ["nota-vibraphone-v2.sf3"],
  },
  {
    id: "woodblock",
    group: "bells",
    title: t("Дерев'яна коробочка", "Деревянная коробочка", "Woodblock"),
    purpose: t("Versilian Community Sample Library.", "Versilian Community Sample Library.", "Versilian Community Sample Library."),
    date: "2026-12-26",
    credit: by(VCSL),
    banks: ["nota-woodblock-v1.sf3"],
  },

  // ── Попередні записи ──
  {
    id: "previous-general",
    group: "previous",
    previous: true,
    title: t("Загальний банк: рояль, хор, орган, клавесин, ударні…", "Общий банк: рояль, хор, орган, клавесин, ударные…", "General bank: piano, choir, organ, harpsichord, drums…"),
    purpose: t("Прості звуки, якими програма грала спочатку.", "Простые звуки, которыми программа играла вначале.", "The simple sounds the program used at first."),
    date: "2026-10-04",
    credit: by(GUGS, VCSL),
    banks: [
      "nota-legacy-v1.sf3",
      "nota-legacy-keys-v1.sf3",
      "nota-legacy-more-v1.sf3",
      "nota-legacy-reeds-v1.sf3",
      "nota-legacy-sax-v1.sf3",
      "nota-legacy-guitar-v1.sf3",
      "nota-legacy-perc-v1.sf3",
      "nota-drums-legacy-v1.sf3",
      "nota-drums-legacy-orch-v1.sf3",
      "nota-choir-ens-v1.sf3",
    ],
  },
  {
    id: "previous-guitars",
    group: "previous",
    previous: true,
    title: t("Гітари й баси: попередні версії", "Гитары и басы: предыдущие версии", "Guitars and basses: earlier versions"),
    purpose: t("Записи, які замінили новіші, — нейлон v2 і v4, метал v1–v3, електрогітари й баси v1–v3.", "Записи, которые заменили более новые, — нейлон v2 и v4, металл v1–v3, электрогитары и басы v1–v3.", "Recordings replaced by newer ones: nylon v2 and v4, steel v1–v3, electric guitars and basses v1–v3."),
    date: "2026-12-08",
    credit: by(FREEPATS, LEARMAN, GITAURU, IOWA, KARORYFER),
    banks: [
      "nota-guitar-nylon-v2.sf3",
      "nota-guitar-nylon-v4.sf3",
      "nota-guitar-steel-v1.sf3",
      "nota-guitar-steel-v2.sf3",
      "nota-guitar-steel-v3.sf3",
      "nota-guitar-jazz-v1.sf3",
      "nota-guitar-jazz-v3.sf3",
      "nota-guitar-clean-v1.sf3",
      "nota-guitar-clean-v3.sf3",
      "nota-guitar-muted-v1.sf3",
      "nota-guitar-overdrive-v1.sf3",
      "nota-guitar-overdrive-v3.sf3",
      "nota-guitar-distortion-v1.sf3",
      "nota-guitar-distortion-v3.sf3",
      "nota-bass-finger-v1.sf3",
      "nota-bass-finger-v3.sf3",
      "nota-bass-pick-v1.sf3",
    ],
  },
  {
    id: "previous-strings",
    group: "previous",
    previous: true,
    title: t("Струнні, арфа й литаври: попередні версії", "Струнные, арфа и литавры: предыдущие версии", "Strings, harp and timpani: earlier versions"),
    purpose: t("Записи, які замінили новіші.", "Записи, которые заменили более новые.", "Recordings replaced by newer ones."),
    date: "2026-11-26",
    credit: by(VSCO),
    banks: [
      "nota-violin-v2.sf3",
      "nota-violin-v4.sf3",
      "nota-viola-v2.sf3",
      "nota-viola-v4.sf3",
      "nota-cello-v2.sf3",
      "nota-cello-v4.sf3",
      "nota-contrabass-v5.sf3",
      "nota-contrabass-pizz-v1.sf3",
      "nota-strings-v2.sf3",
      "nota-strings-v4.sf3",
      "nota-pizzicato-v1.sf3",
      "nota-harp-v1.sf3",
      "nota-timpani-v1.sf3",
    ],
  },
  {
    id: "previous-winds",
    group: "previous",
    previous: true,
    title: t("Духові: попередні версії", "Духовые: предыдущие версии", "Winds: earlier versions"),
    purpose: t("Записи, які замінили новіші.", "Записи, которые заменили более новые.", "Recordings replaced by newer ones."),
    date: "2026-11-26",
    credit: by(VSCO),
    banks: [
      "nota-flute-v1.sf3",
      "nota-flute-v3.sf3",
      "nota-clarinet-v4.sf3",
      "nota-horn-v1.sf3",
      "nota-trumpet-v1.sf3",
      "nota-trombone-v1.sf3",
      "nota-tuba-v1.sf3",
      "nota-tuba-v3.sf3",
      "nota-tuba-sec-v1.sf3",
    ],
  },
]
