#!/bin/sh
# Роялі, піаніно, арфа, вібрафон, дзвіночки й дзвони зі справжніх записів, як вони є (26–27.12; власник: «используй высококачественные семплы настоящих
# инструментов… никаких исскуственных ситнтезирований», «фортепиано, рояль, пианино… (все инструменты)»).
#
#   sh tools/sound/real/build-keys.sh [piano|upright|kawai|harp|vibes|glock|bells|mech|all]   (з кореня сховища; OUT=тека — зібрати туди)
#
# Що було (v2): рояль Salamander — 5 шарів сили удару з 16, кожну ноту вкорочено до 6 с (бас, що дзвенить 18–20 с,
# обривався при −20 дБ); «світле фортепіано» — той самий рояль з еквалайзером; піаніно Yamaha — 14 записаних нот на всю
# клавіатуру; рояль Kawai — 42 ноти, вкорочені; арфа — одна сила щипка.
# Що тепер (v3): нота звучить, скільки звучала струна; звук не змінюється нічим — ні еквалайзера, ні петель:
#   nota-piano-v3         — Salamander Grand Piano V3 (Yamaha C5; Alexander Holm, CC BY 3.0): 30 нот, 9 шарів сили удару;
#                           програма 0 — рояль, 1 — «світле фортепіано» (ті самі ноти, вдарені сильніше);
#   nota-piano-upright-v3 — піаніно Knight (VCSL, CC0): 45 нот, дві сили удару; програма 2000;
#   nota-piano-kawai-v3   — рояль Kawai (VCSL, CC0): 38 нот, три сили удару; програма 3000;
#   nota-harp-v3          — концертна арфа (VCSL, CC0): 23 ноти, дві сили щипка; програма 46;
#   nota-vibraphone-v2    — вібрафон (University of Iowa MIS): кожна з 42 пластин своїм записом, дві сили удару, до 10 с
#                           (було 11 пластин VCSL, 4–6 с, унизу майже без основного тону); смичком — теж кожна пластина;
#                           програми 11, 3011; м'які палички (2011) — VCSL, як були;
#   nota-glockenspiel-v2  — дзвіночки (University of Iowa MIS): 41 пластина, дві сили (було 6 пластин, одна сила, 2,5 с);
#   nota-bells-v2         — дзвони (VCSL Tubular Bells 2, CC0): 11 труб, дві сили, до 16 с (було 4 труби, одна сила, 6 с).
#   nota-…-mech-v1        — механіка рояля, піаніно Knight, рояля Kawai і клавесина (29.12): клавіша падає на місце, струна
#                           відгукується під демпфером, педаль; зводиться за готовими банками нот, тож — після них (keymech.py).
# Гучність: одне число на запис; баланс регістрів — як у рояля v2, до якого слухач звик (звірено level.ts).
# Попередні записи v2 — варіантами в тих самих файлах, байт у байт (tools/sound/rebank.ts): рояль — банк 7 (7000),
# світле фортепіано — банк 7 (7001), піаніно Yamaha — банк 5 (5000), Kawai — банк 6 (6000), арфа — банк 7 (7046);
# записи v1: вібрафон — банк 7 (7011), смичком — банк 8 (8011), дзвіночки — 7009, дзвони — 7014.
set -e
P=${PY:-$HOME/Documents/nota-omr/earenv/bin/python}
S=$HOME/Documents/nota-omr/sound
B=${BUILD:-$S/real-build}
F=public/soundfonts
O=${OUT:-$F}
R=tools/sound/real
V="$S/vcsl-src/Chordophones"
bank() { node tools/scan-ts/run.mjs "$PWD/$R/bank.ts" "$@"; }
rebank() { node tools/scan-ts/run.mjs "$PWD/tools/sound/rebank.ts" "$@"; }
one() { # набір скрипт тека_записів назва_файла «назва банку» пресети… (нові — з $N, попередні — з $F)
  set_=$1; script=$2; src=$3; file=$4; title=$5; shift 5
  N=$B/keys-new/$file.sf3; mkdir -p "$B/keys-new"
  if [ ! -f "$N" ] || [ -n "$REDO" ]; then
    "$P" -I "$R/$script" "$set_" "$src" "$B/$set_-wav" "$B/$set_-map.json"
    bank "$B/$set_-map.json" "$N"
    find "$B/$set_-wav" -name '*.wav' -delete
  fi
  specs=""; for x in "$@"; do case "$x" in new:*) specs="$specs $N:${x#new:}" ;; *) specs="$specs $F/$x" ;; esac; done
  # shellcheck disable=SC2086
  rebank "$O/$file.sf3" $specs --name "$title"
}
case "${1:-all}" in
  piano) one salamander piano.py "$S/src/salamander/SalamanderGrandPiano-SFZ+FLAC-V3+20200602" nota-piano-v3 "Nota — рояль v3" \
    new:0:0 new:0:1 nota-piano-v2.sf3:0:0=7 nota-piano-bright-v2.sf3:0:1=7 ;;
  upright) one knight piano.py "$V/Zithers/Upright Piano, Knight/Sustains" nota-piano-upright-v3 "Nota — піаніно v3" \
    new:2:0 nota-piano-upright-v2.sf3:2:0=5 ;;
  kawai) one kawai piano.py "$V/Zithers/Grand Piano, Kawai/Sustains" nota-piano-kawai-v3 "Nota — рояль Kawai v3" \
    new:3:0 nota-piano-kawai-v2.sf3:3:0=6 ;;
  harp) one harp plucked.py "$V/Composite Chordophones/Concert Harp" nota-harp-v3 "Nota — арфа v3" \
    new:0:46 nota-harp-v2.sf3:0:46=7 ;;
  vibes) one vibes mallets.py "$S/src/iowa/Misvibraphone" nota-vibraphone-v2 "Nota — вібрафон v2" \
    new:0:11 new:3:11 nota-vibraphone-v1.sf3:2:11 nota-vibraphone-v1.sf3:0:11=7 nota-vibraphone-v1.sf3:3:11=8 ;;
  glock) one glock mallets.py "$S/src/iowa/MISbells" nota-glockenspiel-v2 "Nota — дзвіночки v2" \
    new:0:9 nota-glockenspiel-v1.sf3:0:9=7 ;;
  bells) one bells mallets.py "$S/vcsl-src/Idiophones/Struck Idiophones/Tubular Bells 2" nota-bells-v2 "Nota — дзвони v2" \
    new:0:14 nota-bells-v1.sf3:0:14=7 ;;
  mech)
    mech() { # набір файл_sfz назва_файла
      "$P" -I "$R/keymech.py" "$1" "$2" "$B/$1-mech-wav" "$B/$1-mech.json"
      bank "$B/$1-mech.json" "$O/$3.sf3"
      find "$B/$1-mech-wav" -name '*.wav' -delete
    }
    mech salamander "$S/src/salamander/SalamanderGrandPiano-SFZ+FLAC-V3+20200602/SalamanderGrandPiano-V3+20200602.sfz" nota-piano-mech-v1
    mech knight "$V/Zithers/Upright Piano, Knight.sfz" nota-piano-upright-mech-v1
    mech kawai "$V/Zithers/Grand Piano, Kawai.sfz" nota-piano-kawai-mech-v1
    mech harpsichord "$V/Zithers/Harpsichord, Flemish - Full.sfz" nota-harpsichord-mech-v1 ;;
  all) for k in piano upright kawai harp vibes glock bells mech; do sh "$0" $k; done ;;
esac
