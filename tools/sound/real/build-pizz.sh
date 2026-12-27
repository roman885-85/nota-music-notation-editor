#!/bin/sh
# Піцикато смичкових зі справжніх записів, як вони є (27.12; той самий запит власника, що й у build-keys.sh).
#
#   sh tools/sound/real/build-pizz.sh [bass|cello|viola|violin|all]   (з кореня сховища; OUT=тека — зібрати туди)
#
# Що було: по 12–14 нот VSCO 2 на весь діапазон, дві сили щипка (у контрабаса верхня половина — одна), нота обривалась за
# 0,3 с після кінця. Що тепер: University of Iowa MIS, смичкові 2012 року — кожна нота своїм записом, три сили щипка (pp, mf,
# ff), струна тане сама; строй кожного запису виправлено одним числом (pizz.py).
#   nota-contrabass-pizz-v4  — контрабас щипком: програма 32 (він же — піцикато контрабаса смичком, 43); попередній v3 —
#                              варіантом у тому самому файлі (банк 7 → 7032);
#   nota-{violin,viola,cello}-v8 — прийом «піцикато» (банк 22) цих інструментів; решта пресетів — байт у байт.
# Перевірка за живою грою (п'ять джазових партій контрабаса, ear/exp.py, P(живе)): живе 0,98; Айова 0,99; VSCO v3 0,92;
# контрабас Рубнера (D. Smolken, CC0; 11 нот × 3 сили × 4 дублі, знято впритул) — 0,61, тож не він.
set -e
P=${PY:-$HOME/Documents/nota-omr/earenv/bin/python}
S=$HOME/Documents/nota-omr/sound
B=${BUILD:-$S/real-build}
F=public/soundfonts
O=${OUT:-$F}
R=tools/sound/real
rebank() { node tools/scan-ts/run.mjs "$PWD/tools/sound/rebank.ts" "$@"; }
new() { # набір тека_записів
  mkdir -p "$B/pizz"
  if [ ! -f "$B/pizz/$1.sf3" ] || [ -n "$REDO" ]; then
    "$P" -I "$R/pizz.py" "$1" "$S/src/iowa/$2" "$B/pz-$1-wav" "$B/pz-$1-map.json"
    node tools/scan-ts/run.mjs "$PWD/$R/bank.ts" "$B/pz-$1-map.json" "$B/pizz/$1.sf3"
    find "$B/pz-$1-wav" -name '*.wav' -delete
  fi
}
inside() { # інструмент програма «назва» банки… — замінити банк 22 у файлі v8
  i=$1; p=$2; t=$3; shift 3; specs=""
  for b in "$@"; do specs="$specs $F/nota-$i-v8.sf3:$b:$p"; done
  # shellcheck disable=SC2086
  rebank "$B/pizz/nota-$i-v8.sf3" $specs "$B/pizz/$i.sf3:22:$p" --name "$t"
  mv "$B/pizz/nota-$i-v8.sf3" "$O/nota-$i-v8.sf3"
}
case "${1:-all}" in
  bass) new bass MISdoublebass2012
    rebank "$O/nota-contrabass-pizz-v4.sf3" "$B/pizz/bass.sf3:0:32" $F/nota-contrabass-pizz-v3.sf3:0:32=7 --name "Nota — контрабас щипком v4" ;;
  cello) new cello MIScello2012; inside cello 42 "Nota — віолончель v8" 0 10 7 5 15 6 16 20 21 ;;
  viola) new viola MISviola2012; inside viola 41 "Nota — альт v8" 0 10 7 5 15 20 21 ;;
  violin) new violin MISviolin2012; inside violin 40 "Nota — скрипка v8" 0 10 7 5 15 6 16 20 21 ;;
  all) for k in bass cello viola violin; do sh "$0" $k; done ;;
esac
