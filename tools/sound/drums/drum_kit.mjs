// Ударні установки зі справжніх записів (власник 03.10: «досі немає ударних інструментів (барабани)», а те, що
// грало з загального банку, — синтетика: великий барабан там 0,14 с одного запису, малий — 0,7 с; і того ж дня:
// «враховувати різні стилі гри й різні методи, це стосується всіх інструментів»).
//
//   node drum_kit.mjs <набір> <тека джерел> ../../public/soundfonts/nota-gm-v1.sf3 <out.sf3> [--gain дБ] [--quality 0.45]
//       [--timpani <nota-timpani-v4.sf3>]   (оркестровий набір: звідки взяти литаври)
//
// Набори (стиль = окрема записана установка, програма на 10-му каналі — як у General MIDI):
//   pearl    0  Black Pearl (AVL Drumkits, CC BY-SA 3.0) — звичайна установка, природний звук
//   zeppelin 8  Red Zeppelin (AVL) — велика «кімнатна» рок-установка
//   muldjord 16 MuldjordKit (DrumGizmo, зведення FreePats, CC BY 4.0) — щільна рок-установка, стерео
//   bop      32 Blonde Bop (AVL) — джазова (TAMA Club Jam, клен), палички
//   rods     40 Blonde Bop HR (AVL) — та сама джазова, м'які палички-пучки (hot rods) — замість щіток
//   hand     60 Buskman's Holiday (AVL) — ручна перкусія: кахон, конги, шейкери, бубни, оплески
//   legacy   64 набір «Standard» загального банку як був — «попередній звук» у переліку
//   orchestra 48 оркестрові ударні VCSL (CC0): великий і малий барабани, тарілки парні й підвісна, гонг, бубон,
//             трикутник, коробочка, бубонці, дзвіночки — і дріб (клавіші 96–100; у нотах — тремоло)
//
// Прийоми гри, записані в джерелах, лягають на клавіші General MIDI, а яким клавіші немає — на вільні 88–95
// (lib/nota/drums.ts): удар по ободу (37), по краю малого — римшот (40), хет закритий/педаллю/відкритий (42/44/46)
// і напіввідкритий (91), райд — кінчиком (51), по дзвону (53), плечем палички по краю (59), заглушені рукою креш
// і райд (88–90), томи по краю (92, 93). Чого в установці немає (у 4-барабанній — один том і один підлоговий),
// те дає сусідній барабан, перелаштований на 2 півтони. Решта клавіш General MIDI (трикутник, бонги, гуїро…) — як
// були, з набору загального банку (GeneralUser GS) з тією ж програмою: жодна клавіша не замовкає.
//
// MuldjordKit: у джерелі на кожну силу удару (1–127) своя зона й до 16 записів на барабан, гучність природна
// (velocity=127 вимикає приглушення за силою). Тут лишаються 3–8 шарів, розклад сил удару — як у джерелі, зведений
// до залишених шарів (сусідні сили чергують сусідні шари — повтори не звучать «кулеметом»), хвости тарілок
// обрізано із загасанням (5 с замість 9–21), стерео збережено — інакше банк важив би 55 МБ.
// Установки AVL: моно, 5 шарів сили удару, панорама й взаємне глушіння (хет, заглушені тарілки) — як у джерелі.
//
// Версія 2 наборів (26.12.2026, власник: «используй высококачественные семплы настоящих инструментов… никаких
// исскуственных ситнтезирований», «ударные… (все инструменты)»). У v1 клавіші, яких записана установка не має
// (оплески, бубон, коровий дзвоник, трикутник, шейкер, бонги, конги, агого, кабаса, гуїро, клавес, коробочка — нею
// ж клацає метроном, — вібраслеп, бубонці, свисток), грав загальний банк. Тепер вони — справжні записи:
//   EXTRAS  — окремі записи VCSL (CC0): 2–3 сили удару, і де джерело має два записи того самого удару (rr1, rr2),
//             вони чергуються за силою удару (непарна — перший, парна — другий): повтори не звучать «кулеметом»;
//   BORROW  — палички для відліку (31) й тарілка-сплеш (55) з установок AVL, якщо своїх набір не має;
//   оркестрові: литаври набору (41–48, 50 — фа…ре, як у General MIDI) — той самий інструмент, що програма 47
//             (--timpani: nota-timpani-v4.sf3, записи VCSL «Timpani 1»; perc_bank.mjs), кожна клавіша — своя висота.
// Із загального банку лишаються тільки клавіші, яким вільного запису немає: 27–30, 32–34 (електронні клацання),
// 65–66 (тимбалес), 78–79 (куїка), 85 (кастаньєти), 86–87 (сурдо).
// Гучність доданих записів зведено до тієї, з якою ці клавіші звучали досі (kitlevel.ts поруч; поле att, дБ).
import fs from 'node:fs'
import path from 'node:path'
import { BasicSoundBank, BasicInstrument, BasicSample, Modulator, ModulatorSource, SoundBankLoader, GeneratorTypes as G, SampleTypes } from 'spessasynth_core'
import { encodeVorbis } from './vorbis.mjs'

const [kitName, srcDir, gmPath, outPath, ...rest] = process.argv.slice(2)
const opt = { quality: 0.45, gain: 0 }
for (let i = 0; i < rest.length; i++)
  if (rest[i].startsWith('--')) {
    const k = rest[i].slice(2)
    const v = rest[++i]
    opt[k] = k === 'timpani' ? v : Number(v)
  }

/**
 * Установки AVL (4 барабани): клавіша General MIDI ← клавіша джерела; shift — півтони; далі — прийоми на 88–93.
 * Палички для відліку (31) — для всіх наборів однакові, з Blonde Bop (BORROW нижче).
 */
const AVL = [
  [35, 36], [36, 36], [37, 37], [38, 38], [39, 39], [40, 40],
  [41, 41, -2], [43, 41], [45, 45, -2], [47, 45], [48, 45, 1], [50, 45, 2],
  [42, 42], [44, 44], [46, 48], [49, 49], [57, 57], [55, 55], [52, 60],
  [51, 51], [53, 53], [59, 59], [54, 54], [56, 56], [70, 61], [82, 61],
  [88, 50], [89, 58], [90, 52], [91, 46], [92, 47], [93, 43],
]
/** Ручна перкусія на місцях установки: будь-який рисунок ударних звучить кахоном, конгами й шейкерами. */
const HAND = [
  [35, 52], [36, 36], [37, 37], [38, 40], [39, 39], [40, 38],
  [41, 41], [43, 43], [45, 45], [47, 47], [48, 45, 2], [50, 47, 2], [62, 45], [63, 47], [64, 43],
  [42, 42], [44, 44], [46, 46], [54, 46], [69, 42], [70, 42], [82, 42],
  [49, 49], [57, 49], [55, 49], [52, 49], [51, 49], [53, 50], [59, 50],
  [56, 51], [75, 48], [31, 35], [84, 54], [94, 55], [95, 53],
  // Прийоми установки (88–93) у ручній перкусії — найближче за змістом, щоб жодна клавіша не мовчала.
  [88, 49], [89, 49], [90, 50], [91, 46], [92, 45], [93, 43],
]
/**
 * MuldjordKit: клавіша General MIDI ← клавіша джерела. keep — скільки шарів сили удару лишити; len — секунд звуку
 * (далі загасання); shift — півтони; top — частка шарів знизу (хет педаллю — лише тихі удари); excl — клас
 * взаємного глушіння; att — приглушення, дБ.
 */
const MULDJORD = [
  { gm: 36, src: 49, keep: 8, len: 1.2, name: 'Kick' },
  { gm: 35, src: 48, keep: 8, len: 1.2, name: 'Kick2' },
  { gm: 38, src: 50, keep: 8, len: 2.0, name: 'Snare' },
  { gm: 40, src: 50, keep: 8, len: 2.0, name: 'Snare' },
  { gm: 37, src: 65, keep: 5, len: 1.0, name: 'Stick' },
  { gm: 42, src: 52, keep: 8, len: 0.8, name: 'HHcl', excl: 1 },
  { gm: 44, src: 52, keep: 4, len: 0.22, name: 'HHped', excl: 1, top: 0.6, att: 3 },
  { gm: 46, src: 53, keep: 6, len: 1.6, name: 'HHop', excl: 1 },
  { gm: 91, src: 53, keep: 4, len: 0.45, name: 'HHsemi', excl: 1, top: 0.7 },
  { gm: 50, src: 61, keep: 5, len: 2.5, name: 'Tom1' },
  { gm: 48, src: 62, keep: 5, len: 2.5, name: 'Tom2', shift: 1 },
  { gm: 47, src: 62, keep: 5, len: 2.5, name: 'Tom2' },
  { gm: 45, src: 63, keep: 5, len: 2.5, name: 'Tom3' },
  { gm: 43, src: 64, keep: 5, len: 3.0, name: 'Tom4' },
  { gm: 41, src: 64, keep: 5, len: 3.0, name: 'Tom4', shift: -2 },
  { gm: 49, src: 58, keep: 4, len: 5.0, name: 'Crash1', excl: 2 },
  { gm: 88, src: 58, keep: 3, len: 0.35, name: 'Crash1ch', excl: 2 },
  { gm: 57, src: 59, keep: 4, len: 5.0, name: 'Crash2', excl: 4 },
  { gm: 89, src: 59, keep: 3, len: 0.35, name: 'Crash2ch', excl: 4 },
  { gm: 52, src: 60, keep: 4, len: 4.0, name: 'China' },
  { gm: 51, src: 56, keep: 5, len: 5.0, name: 'Ride1' },
  { gm: 90, src: 56, keep: 3, len: 0.4, name: 'Ride1ch' },
  { gm: 59, src: 54, keep: 3, len: 5.0, name: 'Ride2' },
  { gm: 53, src: 57, keep: 4, len: 4.0, name: 'Bell' },
  // Томів по краю в джерелі немає — ті самі томи (записи спільні з 47 і 43), щоб клавіші 92 і 93 не мовчали.
  { gm: 92, src: 62, keep: 5, len: 2.5, name: 'Tom2' },
  { gm: 93, src: 64, keep: 5, len: 3.0, name: 'Tom4' },
]
/**
 * Оркестрові ударні — окремі записи VCSL (Versilian Community Sample Library, CC0; тека «vcsl» у джерелах):
 * клавіша ← записи за силою удару [назва файлу без .wav, верхня сила шару]; len — скільки секунд лишити.
 * roll — дріб (у нотах — тремоло від трьох рисок, lib/nota/drums.ts ROLL_KEYS): звучить, доки триває нота, і
 * гасне за 0,35 с після неї; решта — як удар: дозвучує сама.
 */
const M = 'Membranophones/Struck Membranophones'
const I = 'Idiophones/Struck Idiophones'
const ORCHESTRA = [
  { gm: 36, name: 'BD', dir: `${M}/Bass Drum 2`, len: 4, layers: [['bassdrum_hit_pp1', 40], ['bassdrum_hit_mp1', 62], ['bassdrum_hit_mf1', 84], ['bassdrum_hit_f', 104], ['bassdrum_hit_ff', 127]] },
  { gm: 35, name: 'BD2', dir: `${M}/Bass Drum 2`, len: 4, layers: [['bassdrum_hit_pp2', 40], ['bassdrum_hit_mp2', 62], ['bassdrum_hit_mf2', 84], ['bassdrum_hit_f', 104], ['bassdrum_hit_ff', 127]] },
  { gm: 96, name: 'BDroll', dir: `${M}/Bass Drum 2`, len: 9, roll: true, layers: [['bassdrum_roll_pp', 45], ['bassdrum_roll_mp', 68], ['bassdrum_roll_mf', 96], ['bassdrum_roll_ff', 127]] },
  { gm: 38, name: 'SD', dir: `${M}/Snare Drum, Modern 1`, len: 2, layers: [['Snare2_HitSN_v3_rr1_Mid', 45], ['Snare2_HitSN_v5_rr1_Mid', 64], ['Snare2_HitSN_v6_rr1_Mid', 84], ['Snare2_HitSN_v7_rr1_Mid', 104], ['Snare2_HitSN_v9_rr1_Mid', 127]] },
  { gm: 40, name: 'SDoff', dir: `${M}/Snare Drum, Modern 1`, len: 2, layers: [['Snare2_HitNS_v2_rr1_Mid', 50], ['Snare2_HitNS_v4_rr1_Mid', 78], ['Snare2_HitNS_v5_rr1_Mid', 102], ['Snare2_HitNS_v6_rr1_Mid', 127]] },
  { gm: 37, name: 'SDstick', dir: `${M}/Snare Drum, Modern 1`, len: 1.5, layers: [['Snare2_stick_v1_rr1_Mid', 127]] },
  { gm: 97, name: 'SDroll', dir: `${M}/Snare Drum, Modern 1`, len: 9, roll: true, layers: [['Snare2_rollSN_v2_rr1_Mid', 60], ['Snare2_rollSN_v4_rr1_Mid', 96], ['Snare2_rollSN_v5_rr2_Mid', 127]] },
  { gm: 49, name: 'Clash', dir: `${I}/Clash Cymbals 1`, len: 7, excl: 2, layers: [['cymbal_crash1_pp1', 45], ['cymbal_crash1_mp1', 68], ['cymbal_crash1_mf1', 96], ['cymbal_crash1_ff2', 127]] },
  { gm: 57, name: 'Clash2', dir: `${I}/Clash Cymbals 1`, len: 7, excl: 2, layers: [['cymbal_crash1_pp2', 45], ['cymbal_crash1_mp2', 68], ['cymbal_crash1_mf2', 96], ['cymbal_crash1_ff3', 127]] },
  { gm: 88, name: 'ClashCh', dir: `${I}/Clash Cymbals 1`, len: 2, excl: 2, layers: [['cymbal_crash1_short1', 127]] },
  { gm: 51, name: 'SusStick', dir: `${I}/Suspended Cymbal 1`, len: 7, layers: [['susCymb1_hit_stick_pp1', 50], ['susCymb1_hit_stick_mp1', 84], ['susCymb1_hit_stick_f1', 127]] },
  { gm: 59, name: 'SusSoft', dir: `${I}/Suspended Cymbal 1`, len: 8, layers: [['susCymb1_hit_pp1', 45], ['susCymb1_hit_mp1', 72], ['susCymb1_hit_f1', 100], ['susCymb1_hit_fff1', 127]] },
  { gm: 53, name: 'SusBell', dir: `${I}/Suspended Cymbal 1`, len: 6, layers: [['susCymb1_hit_bell_pp1', 50], ['susCymb1_hit_bell_mf1', 92], ['susCymb1_hit_bell_fff1', 127]] },
  { gm: 98, name: 'SusRoll', dir: `${I}/Suspended Cymbal 1`, len: 9, roll: true, layers: [['susCymb1_roll_mp1_nloop', 68], ['susCymb1_roll_f1_nloop', 100], ['susCymb1_roll_ff2_nloop', 127]] },
  { gm: 52, name: 'Gong', dir: `${I}/Gong 1`, len: 10, layers: [['gong_p', 50], ['gong_mf', 84], ['gong_f', 106], ['gong_fff', 127]] },
  { gm: 54, name: 'Tamb', dir: `${I}/Tambourine 1`, len: 2, layers: [['Tamb1_Hit_v1_rr1_Mid', 72], ['Tamb1_Hit_v2_rr1_Mid', 127]] },
  { gm: 99, name: 'TambRoll', dir: `${I}/Tambourine 1`, len: 6, roll: true, layers: [['Tamb1_Roll_v1_rr1_Mid', 60], ['Tamb1_Roll_v2_rr1_Mid', 96], ['Tamb1_Roll_v3_rr1_Mid', 127]] },
  { gm: 81, name: 'Tri', dir: `${I}/Triangles`, len: 6, excl: 5, layers: [['Triangle1_Hit_v1_rr1_Mid', 78], ['Triangle1_Hit_v2_rr1_Mid', 127]] },
  { gm: 80, name: 'TriMute', dir: `${I}/Triangles`, len: 2, excl: 5, layers: [['Triangle1_HitM_v1_rr2_Mid', 127]] },
  { gm: 100, name: 'TriRoll', dir: `${I}/Triangles`, len: 8, roll: true, excl: 5, layers: [['Triangle1_Roll_rr1_Mid', 127]] },
  { gm: 76, name: 'Wood', dir: `${I}/Woodblock`, len: 1.5, layers: [['wood_click_pp_rr1', 45], ['wood_click_mp', 76], ['wood_click_f_rr1', 104], ['wood_click_ff', 127]] },
  { gm: 77, name: 'Wood2', dir: `${I}/Woodblock`, len: 1.5, layers: [['wood_click2_mp', 127]] },
  { gm: 83, name: 'Sleigh', dir: `${I}/Sleigh Bells`, len: 3, layers: [['Sleighbells_Hit_rr1_Mid', 127]] },
  { gm: 84, name: 'Chimes', dir: `${I}/Mark Trees`, len: 8, layers: [['windchimes_desc1', 127]] },
  { gm: 94, name: 'ChimesUp', dir: `${I}/Mark Trees`, len: 8, layers: [['windchimes_asc1', 127]] },
]

/**
 * Клавіші, яких записана установка не має, — окремі записи VCSL (CC0), для всіх наборів однаково. Шар:
 * [запис або [повтори того самого удару], верхня сила]. att — приглушення, дБ: гучність клавіші зведено до тієї, що
 * була в неї досі (kitlevel.ts).
 */
const EXTRAS = [
  { gm: 39, name: 'Clap', dir: `${I}/Claps`, len: 1.2, att: 0, layers: [[['Clap_rr1', 'Clap_rr2', 'Clap_rr3', 'Clap_rr4', 'Clap_rr5', 'Clap_rr6'], 127]] },
  { gm: 54, name: 'Tamb', dir: `${I}/Tambourine 1`, len: 2, att: 1.2, layers: [['Tamb1_Hit_v1_rr1_Mid', 72], ['Tamb1_Hit_v2_rr1_Mid', 127]] },
  { gm: 56, name: 'Cowbell', dir: `${I}/Cowbells`, len: 1.5, att: 0, layers: [['Cowbell1_Hit_v2_rr1_Mid', 60], ['Cowbell1_Hit_v3_rr1_Mid', 96], ['Cowbell1_Hit_v4_rr1_Mid', 127]] },
  { gm: 58, name: 'Vibraslap', dir: `${I}/Vibraslap`, len: 2.5, att: 0, layers: [[['vibraslap_rr1', 'vibraslap_rr2', 'vibraslap_rr3', 'vibraslap_rr4'], 127]] },
  { gm: 60, name: 'BongoH', dir: `${M}/Bongos`, len: 1.2, att: 2.8, layers: [[['BongoH_Hit1_v1_rr1_Mid', 'BongoH_Hit1_v1_rr2_Mid'], 56], [['BongoH_Hit1_v2_rr1_Mid', 'BongoH_Hit1_v2_rr2_Mid'], 96], [['BongoH_Hit1_v3_rr1_Mid', 'BongoH_Hit1_v3_rr2_Mid'], 127]] },
  { gm: 61, name: 'BongoL', dir: `${M}/Bongos`, len: 1.2, att: 3.5, layers: [[['BongoL_Hit1_v1_rr1_Mid', 'BongoL_Hit1_v1_rr2_Mid'], 56], [['BongoL_Hit1_v2_rr1_Mid', 'BongoL_Hit1_v2_rr2_Mid'], 96], [['BongoL_Hit1_v3_rr1_Mid', 'BongoL_Hit1_v3_rr2_Mid'], 127]] },
  { gm: 62, name: 'CongaMute', dir: `${M}/Conga`, len: 1.0, att: 4.8, layers: [[['Quinto_HitFM1_v1_rr1_Sum', 'Quinto_HitFM1_v1_rr2_Sum'], 72], [['Quinto_HitFM1_v2_rr1_Sum', 'Quinto_HitFM1_v2_rr2_Sum'], 127]] },
  { gm: 63, name: 'CongaHi', dir: `${M}/Conga`, len: 1.5, att: 0.3, layers: [[['Quinto_HitN_v1_rr1_Sum', 'Quinto_HitN_v1_rr2_Sum'], 56], [['Quinto_HitN_v2_rr1_Sum', 'Quinto_HitN_v2_rr2_Sum'], 96], [['Quinto_HitN_v3_rr1_Sum', 'Quinto_HitN_v3_rr2_Sum'], 127]] },
  { gm: 64, name: 'CongaLo', dir: `${M}/Conga`, len: 1.8, att: 0.9, layers: [[['Tumba_HitN_v1_rr1_Sum', 'Tumba_HitN_v1_rr2_Sum'], 44], [['Tumba_HitN_v2_rr1_Sum', 'Tumba_HitN_v2_rr2_Sum'], 76], [['Tumba_HitN_v3_rr1_Sum', 'Tumba_HitN_v3_rr2_Sum'], 104], [['Tumba_HitN_v4_rr1_Sum', 'Tumba_HitN_v4_rr2_Sum'], 127]] },
  { gm: 67, name: 'AgogoH', dir: `${I}/Agogo Bells`, len: 2, att: 3.5, layers: [['Agogo_High_v1_rr1_Mid', 56], ['Agogo_High_v2_rr1_Mid', 96], ['Agogo_High_v3_rr1_Mid', 127]] },
  { gm: 68, name: 'AgogoL', dir: `${I}/Agogo Bells`, len: 2, att: 3.6, layers: [['Agogo_Low_v1_rr1_Mid', 76], ['Agogo_Low_v2_rr1_Mid', 127]] },
  { gm: 69, name: 'Cabasa', dir: `${I}/Cabasa`, len: 0.8, att: 1.1, layers: [[['Cabasa1_Hit_rr1_Mid', 'Cabasa1_Hit_rr2_Mid'], 127]] },
  { gm: 70, name: 'Maracas', dir: `${I}/Shaker, Small`, len: 0.6, att: 6, layers: [[['Mid_Shaker_Slap_rr1', 'Mid_Shaker_Slap_rr2'], 127]] },
  { gm: 71, name: 'WhistleS', dir: 'Aerophones/Edge-blown Aerophones/Ball Whistle', len: 1.0, att: 9.5, excl: 6, layers: [['Main_BallWhistle_Short-001', 127]] },
  { gm: 72, name: 'WhistleL', dir: 'Aerophones/Edge-blown Aerophones/Ball Whistle', len: 2.5, att: 9.1, excl: 6, layers: [['Main_BallWhistle_Long-001', 127]] },
  { gm: 73, name: 'GuiroS', dir: `${I}/Guiro`, len: 0.6, att: 3.7, excl: 7, layers: [[['Guiro_Hit_rr1_Mid', 'Guiro_Hit_rr2_Mid'], 127]] },
  { gm: 74, name: 'GuiroL', dir: `${I}/Guiro`, len: 1.5, att: 6.8, excl: 7, layers: [['Guiro_Med_rr1_Mid', 127]] },
  { gm: 75, name: 'Claves', dir: `${I}/Claves`, len: 1.0, att: 0, layers: [['Claves1_Hit_v1_rr1_Mid', 56], ['Claves1_Hit_v2_rr1_Mid', 96], ['Claves1_Hit_v3_rr1_Mid', 127]] },
  { gm: 76, name: 'WoodH', dir: `${I}/Woodblock`, len: 1.0, att: 2.8, layers: [[['wood_click_pp_rr1', 'wood_click_pp_rr2', 'wood_click_pp_rr3'], 50], ['wood_click_mp', 80], [['wood_click_f_rr1', 'wood_click_f_rr2'], 108], ['wood_click_ff', 127]] },
  { gm: 77, name: 'WoodL', dir: `${I}/Woodblock`, len: 1.0, att: 6.9, layers: [[['wood_click3_vl1', 'wood_click3_vl2'], 127]] },
  { gm: 80, name: 'TriMute', dir: `${I}/Triangles`, len: 1.5, att: 7, excl: 5, layers: [[['Triangle1_HitM_v1_rr2_Mid', 'Triangle1_HitM_v1_rr4_Mid'], 127]] },
  { gm: 81, name: 'Tri', dir: `${I}/Triangles`, len: 6, att: 5.4, excl: 5, layers: [[['Triangle1_Hit_v1_rr1_Mid', 'Triangle1_Hit_v1_rr2_Mid'], 78], [['Triangle1_Hit_v2_rr1_Mid', 'Triangle1_Hit_v2_rr2_Mid'], 127]] },
  { gm: 82, name: 'Shaker', dir: `${I}/Shaker, Large`, len: 0.8, att: 0, layers: [[['LShaker_Hit_rr1_Mid', 'LShaker_Hit_rr2_Mid'], 127]] },
  { gm: 83, name: 'Sleigh', dir: `${I}/Sleigh Bells`, len: 3, att: 1.2, layers: [[['Sleighbells_Hit_rr1_Mid', 'Sleighbells_Hit_rr2_Mid'], 127]] },
  { gm: 84, name: 'Chimes', dir: `${I}/Mark Trees`, len: 8, att: 8.6, layers: [['windchimes_desc1', 127]] },
]
/**
 * Клавіші, які позичаються з установок AVL, коли своїх записів набір не має: палички для відліку й сплеш.
 * even — шари сили удару зведено до гучності найсильнішого (скільки дозволяє запас до межі), далі гучність іде за
 * силою удару звичайним правилом, як у доданих клавіш: клацання паличок у джерелі на mf на 12 дБ тихіше за звук,
 * яким відлік клацав досі, — його було б ледве чути перед вступом (так — на 7 дБ тихіше: справжні палички й є
 * тихіші за барабан).
 */
const BORROW = [
  { gm: 31, file: 'avl/Blonde_Bop_LV2.sf2', key: 35, name: 'Sticks', even: true },
  { gm: 55, file: 'avl/Red_Zeppelin_4_LV2.sf2', key: 55, name: 'Splash' },
]
const AVL_CREDIT = 'AVL Drumkits © Glen MacArthur (CC BY-SA 3.0)'
const VCSL_CREDIT = 'Versilian Community Sample Library (Versilian Studios), CC0 1.0'

const KITS = {
  pearl: { program: 0, file: 'avl/Black_Pearl_4_LV2.sf2', map: AVL, title: 'Black Pearl', credit: 'AVL Drumkits Black Pearl © Glen MacArthur (CC BY-SA 3.0)' },
  zeppelin: { program: 8, velAtt: 640, file: 'avl/Red_Zeppelin_4_LV2.sf2', map: AVL, title: 'Red Zeppelin', credit: 'AVL Drumkits Red Zeppelin © Glen MacArthur (CC BY-SA 3.0)' },
  muldjord: { program: 16, gain: -2, file: 'MuldjordKit-SF2-20201018/MuldjordKit 20201018.sf2', layers: MULDJORD, title: 'MuldjordKit', credit: 'MuldjordKit © Lars Muldjord, DrumGizmo team (CC BY 4.0), SF2 by FreePats' },
  bop: { program: 32, file: 'avl/Blonde_Bop_LV2.sf2', map: AVL, title: 'Blonde Bop', credit: 'AVL Drumkits Blonde Bop © Glen MacArthur (CC BY-SA 3.0)' },
  rods: { program: 40, file: 'avl/Blonde_Bop_HR_LV2.sf2', map: AVL, title: 'Blonde Bop HotRods', credit: 'AVL Drumkits Blonde Bop HR © Glen MacArthur (CC BY-SA 3.0)' },
  // Попередній звук — вибором у переліку (правило власника 29.09: старі інструменти лишаються): набір «Standard»
  // загального банку як був, під вільною програмою 64 (у General MIDI такої немає).
  legacy: { program: 64, gmFrom: 0, map: [], title: 'Standard (GeneralUser GS)', credit: 'GeneralUser GS © S. Christian Collins' },
  legacyorch: { program: 65, gmFrom: 48, map: [], title: 'Orchestral (GeneralUser GS)', credit: 'GeneralUser GS © S. Christian Collins' },
  // Оркестрові ударні: окремі записи VCSL (не SF2); timpani — клавіші литавр (з банку литавр, --timpani).
  orchestra: { program: 48, wavs: ORCHESTRA, wavRoot: 'vcsl', timpani: [41, 42, 43, 44, 45, 46, 47, 48, 50], title: 'Orchestral (VCSL)', credit: 'Versilian Community Sample Library (Versilian Studios), CC0 1.0' },
  hand: { program: 60, gmFrom: 0, velAtt: 0, file: 'avl/Buskmans_Holiday_LV2.sf2', map: HAND, title: "Buskman's Holiday", credit: "AVL Drumkits Buskman's Holiday © Glen MacArthur (CC BY-SA 3.0)" },
}
const def = KITS[kitName]
if (!def || !srcDir || !gmPath || !outPath) {
  console.error(`node drum_kit.mjs <${Object.keys(KITS).join('|')}> <тека джерел> <nota-gm-v1.sf3> <out.sf3> [--gain дБ] [--quality 0.45]`)
  process.exit(1)
}

const load = (file) => {
  const b = fs.readFileSync(file)
  return SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
}
const unique = (bank) => {
  // clonePreset/cloneInstrument зводять записи з однаковою назвою в один — назви робимо різними (як у legacy_bank.mjs).
  const seen = new Map()
  for (const s of bank.samples) {
    const n = seen.get(s.name) ?? 0
    seen.set(s.name, n + 1)
    if (n) s.name = `${s.name.slice(0, 17)}~${n}`
  }
  return bank
}
await BasicSoundBank.isSF3DecoderReady
const src = def.file ? unique(load(path.join(srcDir, def.file))) : null
const gm = unique(load(gmPath))
const span = (r) => [Math.max(0, r.min), r.max < 0 ? 127 : r.max]
// Інструменти джерела AVL за клавішею; клавіші, яких у цій установці немає (палички для відліку є лише в Blonde Bop),
// позичаються (BORROW) — тому перелік замінених клавіш рахуємо вже знаючи джерело.
const byKey = new Map()
if (def.map && src) for (const pz of src.presets[0].zones) byKey.set(span(pz.keyRange)[0], pz.instrument)
const missing = def.map ? def.map.filter(([, from]) => !byKey.has(from)).map(([to, from]) => `${to}←${from}`) : []
const own = new Set((def.map ? def.map.filter(([, from]) => byKey.has(from)) : (def.layers ?? def.wavs)).map((m) => (Array.isArray(m) ? m[0] : m.gm)))
// Попередні набори загального банку (legacy) лишаються як були: вони й є «попередній звук» у переліку.
const plain = !def.file && !def.wavs
const extras = plain ? [] : [...(def.extras ?? []), ...EXTRAS].filter((m, i, all) => !own.has(m.gm) && all.findIndex((x) => x.gm === m.gm) === i)
const borrow = plain ? [] : BORROW.filter((m) => !own.has(m.gm))
if (def.timpani && !opt.timpani) throw new Error('оркестровому набору потрібен банк литавр: --timpani <nota-timpani-v4.sf3>')
const pitched = def.timpani ?? []
const targets = new Set([...own, ...extras.map((m) => m.gm), ...borrow.map((m) => m.gm), ...pitched])

// ── Основа: набір загального банку з тією самою програмою без клавіш, які дають записи ──
const std = gm.presets.find((p) => p.isGMGSDrum && p.program === (def.gmFrom ?? def.program))
if (!std) throw new Error(`у загальному банку немає набору ударних ${def.gmFrom ?? def.program}`)
const bank = new BasicSoundBank()
const kit = bank.clonePreset(std)
let dropped = 0
for (let i = kit.zones.length - 1; i >= 0; i--) {
  const pz = kit.zones[i]
  const [a, b] = span(pz.keyRange)
  const keys = new Set()
  for (const z of pz.instrument.zones) {
    const [c, d] = span(z.keyRange)
    for (let k = Math.max(a, c); k <= Math.min(b, d); k++) keys.add(k)
  }
  const kept = [...keys].filter((k) => !targets.has(k)).sort((x, y) => x - y)
  if (kept.length === keys.size) continue
  if (!kept.length) {
    kit.deleteZone(i)
    dropped++
    continue
  }
  // Частково (China 52 поруч із дзвоником 56 в одному інструменті): кожен суцільний відтинок без замінених клавіш —
  // своя зона пресета з тим самим інструментом.
  const runs = []
  for (const k of kept) {
    const last = runs[runs.length - 1]
    if (last && k === last[1] + 1 && !targets.has(k)) last[1] = k
    else runs.push([k, k])
  }
  pz.keyRange = { min: runs[0][0], max: runs[0][1] }
  for (const [lo, hi] of runs.slice(1)) {
    const more = kit.createZone(pz.instrument)
    more.copyFrom(pz)
    more.keyRange = { min: lo, max: hi }
  }
}
const report = []
// Гучність набору: --gain або типова для набору (MuldjordKit на 2 дБ гучніший за решту на тому самому рисунку).
const gain = opt.gain || def.gain || 0
const att = Math.round(-gain * 25)

// ── Окремі записи WAV (VCSL): шари за силою удару, повтори того самого удару чергуються ──
const readWav = (file) => {
  const b = fs.readFileSync(file)
  let at = 12
  let fmt = null
  let data = null
  while (at + 8 <= b.length) {
    const id = b.toString('ascii', at, at + 4)
    const size = b.readUInt32LE(at + 4)
    if (id === 'fmt ') fmt = { format: b.readUInt16LE(at + 8), channels: b.readUInt16LE(at + 10), rate: b.readUInt32LE(at + 12), bits: b.readUInt16LE(at + 22) }
    if (id === 'data') data = b.subarray(at + 8, Math.min(b.length, at + 8 + size))
    at += 8 + size + (size & 1)
  }
  if (!fmt || !data) throw new Error(`не WAV: ${file}`)
  // WAVE_FORMAT_EXTENSIBLE: справжній формат — у підформаті (1 — цілі, 3 — дробові).
  if (fmt.format === 0xfffe) fmt.format = fmt.bits === 32 ? 3 : 1
  const bytes = fmt.bits / 8
  const frames = Math.floor(data.length / (bytes * fmt.channels))
  const ch = Array.from({ length: fmt.channels }, () => new Float32Array(frames))
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < fmt.channels; c++) {
      const o = (i * fmt.channels + c) * bytes
      ch[c][i] = fmt.format === 3 ? data.readFloatLE(o) : fmt.bits === 16 ? data.readInt16LE(o) / 32768 : fmt.bits === 24 ? (((data[o] | (data[o + 1] << 8) | (data[o + 2] << 16)) << 8) >> 8) / 8388608 : data.readInt32LE(o) / 2147483648
    }
  return { rate: fmt.rate, ch }
}
// Записи лежать у підтеках інструмента (Sustains, Mid…) — шукаємо за назвою файлу.
const found = new Map()
const fileOf = (dir, name) => {
  const root = path.join(srcDir, 'vcsl', dir)
  if (!found.has(root)) {
    const index = new Map()
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(d, e.name))
        else if (e.name.toLowerCase().endsWith('.wav')) index.set(e.name.slice(0, -4), path.join(d, e.name))
      }
    }
    walk(root)
    found.set(root, index)
  }
  const file = found.get(root).get(name)
  if (!file) throw new Error(`немає запису ${name}.wav у ${root}`)
  return file
}
const takes = (layer) => (Array.isArray(layer[0]) ? layer[0] : [layer[0]])
let serial = 0
/** Найгучніші 50 мс запису (середнє каналів) — «гучність удару», за якою рівняються записи доданих клавіш. */
const hitLevel = (w) => {
  const n = w.ch[0].length
  const win = Math.min(n, Math.round(0.05 * w.rate))
  let sum = 0
  let best = 0
  const sq = (i) => {
    let m = 0
    for (const x of w.ch) m += x[i]
    m /= w.ch.length
    return m * m
  }
  for (let i = 0; i < n; i++) {
    sum += sq(i)
    if (i >= win) sum -= sq(i - win)
    if (i >= win - 1) best = Math.max(best, sum / win)
  }
  return Math.sqrt(best)
}
/**
 * Записи таблиці — окремим інструментом набору. ownLevels — свої записи набору (оркестрові): спільний рівень
 * (найгучніший запис набору — трохи нижче межі, решта — як записано) і гучність лише з запису. Додані клавіші
 * (EXTRAS): записи клавіші зведено до однієї гучності удару (тихий удар джерела записано на 10–20 дБ тихіше за
 * сильний, а повтори того самого удару різняться до 7 дБ — у грі це були б стрибки), а гучність іде за силою удару
 * звичайним правилом SoundFont, як у решти ударних: шар міняє тембр удару, не гучність. att — приглушення клавіші.
 */
function addWavs(table, instName, ownLevels) {
  if (!table.length) return
  const inst = new BasicInstrument()
  inst.name = instName
  inst.globalZone.setGenerator(G.sampleModes, 0)
  if (ownLevels && att) inst.globalZone.setGenerator(G.initialAttenuation, att)
  const loaded = new Map()
  const peak = new Map()
  const level = new Map()
  for (const m of table)
    for (const layer of m.layers)
      for (const name of takes(layer)) {
        const file = fileOf(m.dir, name)
        if (loaded.has(file)) continue
        const w = readWav(file)
        let top = 0
        for (const x of w.ch) for (let i = 0; i < x.length; i++) top = Math.max(top, Math.abs(x[i]))
        loaded.set(file, w)
        peak.set(file, top)
        if (!ownLevels) level.set(file, hitLevel(w))
      }
  const common = Math.max(...peak.values())
  const made = new Map()
  for (const m of table) {
    const files = m.layers.flatMap((layer) => takes(layer).map((name) => fileOf(m.dir, name)))
    // Спільна гучність удару клавіші — найбільша, за якої жоден її запис не виходить за межу.
    const ref = ownLevels ? 0 : Math.min(...files.map((f) => (0.95 * level.get(f)) / peak.get(f)))
    const sampleOf = (file, name) => {
      const norm = ownLevels ? 0.95 / common : ref / level.get(file)
      const id = `${file}|${m.len}`
      let pair = made.get(id)
      if (pair) return pair
      const w = loaded.get(file)
      // Тиша перед ударом у записі — геть (лишаємо 2 мс): удар має звучати точно на своєму місці.
      let onset = 0
      if (!ownLevels) {
        const edge = 0.02 * peak.get(file)
        while (onset < w.ch[0].length && w.ch.every((x) => Math.abs(x[onset]) < edge)) onset++
        onset = Math.max(0, onset - Math.round(0.002 * w.rate))
      }
      const n = Math.min(w.ch[0].length - onset, Math.round(m.len * w.rate))
      const fade = Math.min(Math.round(n * 0.35), Math.round(1.5 * w.rate))
      const cut = (x) => {
        const y = new Float32Array(n)
        for (let i = 0; i < n; i++) y[i] = x[onset + i] * norm
        if (x.length - onset > n) for (let i = 0; i < fade; i++) y[n - fade + i] *= Math.cos((Math.PI / 2) * (i / fade)) ** 2
        return y
      }
      const mk = (x, type, suffix) => {
        const title = ownLevels ? `${m.name} ${name.replace(/^[A-Za-z0-9]+_/, '').slice(0, 10)}${suffix}` : `${m.name.slice(0, 12)} ${++serial}${suffix}`
        const smp = new BasicSample(title.slice(0, 20), w.rate, 60, 0, type, 0, 0)
        smp.setAudioData(cut(x), w.rate)
        bank.addSamples(smp)
        return smp
      }
      if (w.ch.length > 1) {
        pair = [mk(w.ch[0], SampleTypes.leftSample, 'L'), mk(w.ch[1], SampleTypes.rightSample, 'R')]
        pair[0].setLinkedSample(pair[1], SampleTypes.leftSample)
      } else pair = [mk(w.ch[0], SampleTypes.monoSample, '')]
      pair.seconds = n / w.rate
      made.set(id, pair)
      return pair
    }
    const zone = (pair, lo, hi) =>
      pair.forEach((smp, side) => {
        const z = inst.createZone(smp)
        z.keyRange = { min: m.gm, max: m.gm }
        z.velRange = { min: lo, max: hi }
        z.setGenerator(G.overridingRootKey, m.gm - (m.shift ?? 0))
        if (pair.length > 1) z.setGenerator(G.pan, side ? 500 : -500)
        if (ownLevels) {
          // Гучність — природна, із запису; дріб гасне разом із нотою, удар дозвучує сам.
          z.setGenerator(G.velocity, 127)
        } else if (m.att) z.setGenerator(G.initialAttenuation, Math.round(m.att * 25))
        z.setGenerator(G.releaseVolEnv, m.roll ? Math.round(1200 * Math.log2(0.35)) : 7973)
        if (m.excl) z.setGenerator(G.exclusiveClass, m.excl)
      })
    let lo = 0
    let seconds = 0
    const seen = new Set()
    for (const layer of m.layers) {
      const hi = layer[1]
      const list = takes(layer).map((name) => sampleOf(fileOf(m.dir, name), name))
      for (const pair of list) {
        if (!seen.has(pair)) seconds += pair.seconds
        seen.add(pair)
      }
      // Один запис — одна зона на весь шар; кілька — чергуються за силою удару (сусідні сили — різні записи).
      if (list.length === 1) zone(list[0], lo, hi)
      else for (let v = lo; v <= hi; v++) zone(list[v % list.length], v, v)
      lo = hi + 1
    }
    const most = Math.max(...m.layers.map((layer) => takes(layer).length))
    report.push(`${m.gm}←${m.name}(${m.layers.length}${most > 1 ? `×${most}` : ''}${m.roll ? ', дріб' : ''}, ${seconds.toFixed(1)} с)`)
  }
  bank.addInstruments(inst)
  kit.createZone(inst)
}

if (def.wavs) {
  // ── Оркестрові ударні VCSL: природна гучність записів ──
  addWavs(def.wavs, 'Orchestral perc', true)
} else if (def.map) {
  // ── Установка AVL: інструмент на клавішу, 5 шарів сили удару; висота від клавіші не залежить ──
  const cloned = new Map()
  for (const [to, from, shift] of def.map) {
    const srcInst = byKey.get(from)
    if (!srcInst) continue
    let inst = cloned.get(from)
    if (!inst) {
      inst = bank.cloneInstrument(srcInst)
      inst.globalZone.setGenerator(G.overridingRootKey, null)
      inst.globalZone.setGenerator(G.scaleTuning, 0)
      for (const z of inst.zones) z.setGenerator(G.overridingRootKey, null)
      // Приглушення за силою удару слабше за типове (960): записи шарів уже мають природну гучність, а типове
      // правило General MIDI поверх неї робить mf надто тихим. Той самий модулятор у зоні інструмента заступає типовий.
      if (def.velAtt != null) inst.globalZone.addModulators(new Modulator(ModulatorSource.fromSourceEnum(0x0502), ModulatorSource.fromSourceEnum(0), G.initialAttenuation, def.velAtt, 0))
      cloned.set(from, inst)
    }
    const pz = kit.createZone(inst)
    pz.keyRange = { min: to, max: to }
    if (shift) pz.setGenerator(G.coarseTune, shift)
    if (att) pz.setGenerator(G.initialAttenuation, att)
    const first = srcInst.zones[0].sample
    report.push(`${to}←${first.name.replace(/-\d+$/, '')}${shift ? (shift > 0 ? '+' : '') + shift : ''}`)
  }
  if (missing.length) console.log(`у джерелі немає: ${missing.join(', ')}`)
} else if (def.layers) {
  // ── MuldjordKit ──
  const srcInst = src.instruments[0]
  const power = (name) => Number(/^(\d+)-/.exec(name)?.[1] ?? 0)
  const inst = new BasicInstrument()
  inst.name = 'MuldjordKit'
  // Нота ударного — мить: запис має дозвучати сам (у джерелі так само, 100 с).
  inst.globalZone.setGenerator(G.releaseVolEnv, 7973)
  inst.globalZone.setGenerator(G.sampleModes, 0)
  if (att) inst.globalZone.setGenerator(G.initialAttenuation, att)

  /** Шари клавіші джерела за порядком сили й розклад «сила удару → шар». */
  const layersOf = (key) => {
    const left = new Map()
    const layerAt = new Array(128).fill(-1)
    for (const z of srcInst.zones) if (z.keyRange.min === key && /_L$/.test(z.sample.name)) left.set(z.sample.name, z.sample)
    const list = [...left.values()].sort((a, b) => power(a.name) - power(b.name))
    for (const z of srcInst.zones) {
      if (z.keyRange.min !== key || !/_L$/.test(z.sample.name)) continue
      const at = list.indexOf(z.sample)
      for (let v = Math.max(0, z.velRange.min); v <= z.velRange.max; v++) layerAt[v] = at
    }
    for (let v = 1; v < 128; v++) if (layerAt[v] < 0) layerAt[v] = layerAt[v - 1]
    if (layerAt[0] < 0) layerAt[0] = 0
    return { list, layerAt }
  }
  const made = new Map()
  /** Запис шару: обрізаний до len із загасанням, без тиші на початку; лівий і правий зв'язані. */
  const sampleOf = (m, left) => {
    const id = `${m.name}|${left.name}|${m.len}`
    if (made.has(id)) return made.get(id)
    const right = left.linkedSample
    const rate = left.sampleRate
    const L = left.getAudioData()
    const R = right.getAudioData()
    let peak = 0
    for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i] ?? 0))
    let onset = 0
    while (onset < L.length && Math.abs(L[onset]) < 0.02 * peak && Math.abs(R[onset] ?? 0) < 0.02 * peak) onset++
    const start = Math.max(0, onset - Math.round(0.002 * rate))
    const n = Math.min(L.length - start, Math.round(m.len * rate))
    const fade = Math.min(Math.round(n * 0.4), Math.round(1.5 * rate))
    const cut = (x) => {
      const y = new Float32Array(n)
      for (let i = 0; i < n; i++) y[i] = x[start + i] ?? 0
      // Запис довший за потрібне — плавне загасання наприкінці; коротший — його власний кінець.
      if (L.length - start > n) for (let i = 0; i < fade; i++) y[n - fade + i] *= Math.cos((Math.PI / 2) * (i / fade)) ** 2
      return y
    }
    const mk = (x, type, suffix) => {
      const s = new BasicSample(`${m.name} ${power(left.name)}${suffix}`.slice(0, 20), rate, 60, 0, type, 0, 0)
      s.setAudioData(cut(x), rate)
      bank.addSamples(s)
      return s
    }
    const pair = [mk(L, SampleTypes.leftSample, 'L'), mk(R, SampleTypes.rightSample, 'R')]
    pair[0].setLinkedSample(pair[1], SampleTypes.leftSample)
    const out = { pair, seconds: n / rate }
    made.set(id, out)
    return out
  }
  for (const m of def.layers) {
    const { list, layerAt } = layersOf(m.src)
    if (!list.length) throw new Error(`у джерелі немає клавіші ${m.src}`)
    const usable = Math.max(1, Math.round(list.length * (m.top ?? 1)))
    const keep = Math.min(m.keep, usable)
    // Залишені шари — середини рівних груп, останній — найсильніший із доступних.
    const kept = [...new Set(Array.from({ length: keep }, (_, i) => (i === keep - 1 ? usable - 1 : Math.min(usable - 1, Math.floor(((i + 0.5) * usable) / keep)))))]
    const nearest = (v) => {
      const at = layerAt[v] * (m.top ?? 1)
      let best = kept[0]
      for (const k of kept) {
        const d = Math.abs(k - at) - Math.abs(best - at)
        if (d < 0 || (d === 0 && v % 2)) best = k
      }
      return best
    }
    // Сусідні сили удару з тим самим шаром — одна зона.
    const runs = []
    for (let v = 0; v < 128; v++) {
      const k = nearest(v)
      const last = runs[runs.length - 1]
      if (last && last.k === k) last.hi = v
      else runs.push({ k, lo: v, hi: v })
    }
    let seconds = 0
    for (const k of kept) seconds += sampleOf(m, list[k]).seconds
    for (const r of runs) {
      sampleOf(m, list[r.k]).pair.forEach((smp, side) => {
        const z = inst.createZone(smp)
        z.keyRange = { min: m.gm, max: m.gm }
        z.velRange = { min: r.lo, max: r.hi }
        z.setGenerator(G.overridingRootKey, m.gm - (m.shift ?? 0))
        z.setGenerator(G.pan, side ? 500 : -500)
        // Гучність — природна, із запису: додаткового приглушення за силою удару немає.
        z.setGenerator(G.velocity, 127)
        if (m.excl) z.setGenerator(G.exclusiveClass, m.excl)
        if (m.att) z.setGenerator(G.initialAttenuation, Math.round(m.att * 25))
      })
    }
    report.push(`${m.gm}←${m.name}${m.shift ? (m.shift > 0 ? '+' : '') + m.shift : ''}(${kept.length}/${list.length}, ${seconds.toFixed(1)} с)`)
  }
  bank.addInstruments(inst)
  kit.createZone(inst)
}

// ── Додані клавіші: записи VCSL і позичені з установок AVL ──
const credits = [def.credit]
if (extras.length) {
  report.push('| додано:')
  addWavs(extras, 'Nota percussion', false)
  if (!def.credit.includes('Versilian')) credits.push(`${extras.map((m) => m.gm).join(', ')}: ${VCSL_CREDIT}`)
}
const lent = new Map()
for (const b of borrow) {
  if (!lent.has(b.file)) lent.set(b.file, unique(load(path.join(srcDir, b.file))))
  const from = lent.get(b.file).presets[0].zones.find((pz) => span(pz.keyRange)[0] === b.key)?.instrument
  if (!from) throw new Error(`у ${b.file} немає клавіші ${b.key}`)
  // Назви записів — свої: при копіюванні однакові назви з різних установок злились би в один запис.
  from.zones.forEach((z, i) => (z.sample.name = `${b.name} ${i + 1}`))
  const inst = bank.cloneInstrument(from)
  inst.globalZone.setGenerator(G.overridingRootKey, null)
  inst.globalZone.setGenerator(G.scaleTuning, 0)
  for (const z of inst.zones) z.setGenerator(G.overridingRootKey, null)
  const lifts = []
  if (b.even) {
    const own = [...new Set(inst.zones.map((z) => z.sample))].map((smp) => {
      const data = smp.getAudioData()
      let top = 0
      for (const v of data) top = Math.max(top, Math.abs(v))
      return { smp, data, top, level: hitLevel({ ch: [data], rate: smp.sampleRate }) }
    })
    const goal = Math.max(...own.map((o) => o.level))
    for (const o of own) {
      const k = Math.min(goal / o.level, 0.95 / o.top)
      if (k > 1.01) o.smp.setAudioData(o.data.map((v) => v * k), o.smp.sampleRate)
      lifts.push((20 * Math.log10(Math.max(1, k))).toFixed(0))
    }
  }
  const pz = kit.createZone(inst)
  pz.keyRange = { min: b.gm, max: b.gm }
  report.push(`${b.gm}←${b.name}(${path.basename(b.file, '.sf2')}${lifts.length ? `, шари +${lifts.join('/')} дБ` : ''})`)
}
if (borrow.length && !def.credit.includes('AVL Drumkits')) credits.push(`${borrow.map((b) => b.gm).join(', ')}: ${AVL_CREDIT}`)
// ── Литаври оркестрового набору: інструмент програми 47 як є (кожна клавіша — своя висота, шари й повтори ті самі) ──
if (pitched.length) {
  const tb = unique(load(opt.timpani))
  const tp = tb.presets.find((p) => !p.isGMGSDrum && p.bankMSB === 0 && p.program === 47)
  if (!tp) throw new Error(`у ${opt.timpani} немає литавр (0:47)`)
  // Назва — своя: інструмент «Timpani» є й у загальному банку, а копіювання зводить однойменні в один.
  tp.zones[0].instrument.name = 'Nota timpani'
  const inst = bank.cloneInstrument(tp.zones[0].instrument)
  const runs = []
  for (const k of pitched) {
    const last = runs[runs.length - 1]
    if (last && k === last[1] + 1) last[1] = k
    else runs.push([k, k])
  }
  for (const [lo, hi] of runs) {
    const pz = kit.createZone(inst)
    pz.keyRange = { min: lo, max: hi }
    if (def.timpaniAtt) pz.setGenerator(G.initialAttenuation, Math.round(def.timpaniAtt * 25))
  }
  report.push(`| литаври ${runs.map(([lo, hi]) => (lo === hi ? lo : `${lo}–${hi}`)).join(', ')}←${path.basename(opt.timpani)}`)
}
kit.name = `Nota ${def.title}`.slice(0, 20)
kit.program = def.program
kit.isGMGSDrum = true
bank.removeUnusedElements()
bank.flush()

let fresh = 0
let seconds = 0
for (const smp of bank.samples) {
  if (smp.isCompressed) continue
  seconds += smp.getAudioData().length / smp.sampleRate
  await smp.compressSample((audio, sr) => encodeVorbis(audio, sr, opt.quality))
  fresh++
}
// Які клавіші General MIDI лишились із загального банку — у звіт і в опис банку.
const left = []
for (let k = 27; k <= 87; k++) if (!targets.has(k) && kit.getVoiceParameters(k, 100).length) left.push(k)
bank.soundBankInfo.name = `Nota — ударні: ${def.title}`
bank.soundBankInfo.copyright = plain ? def.credit : `${credits.join('; ')}; keys ${left.join(', ')}: GeneralUser GS © S. Christian Collins`
bank.soundBankInfo.comment = `${bank.soundBankInfo.copyright}\nAssembled for Nota (tools/sound/drums/drum_kit.mjs ${kitName}).`
bank.soundBankInfo.version = { major: 3, minor: 0 }
const bin = bank.writeSF2({ software: 'spessasynth_core drum_kit.mjs', writeDefaultModulators: true, writeExtendedLimits: true })
fs.writeFileSync(outPath, new Uint8Array(bin))
console.log(report.join(' '))
console.log(`${outPath}: ${(bin.byteLength / 1048576).toFixed(2)} МБ; набір ${def.program} «${def.title}»; нових записів ${fresh} (${seconds.toFixed(0)} с), усього ${bank.samples.length}; із загального банку лишились клавіші ${left.join(', ') || '—'}`)
