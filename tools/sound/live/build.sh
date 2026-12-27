#!/bin/sh
# Смичкові з довгих живих записів (26.12): TinySOL (IRCAM) → банки. Опис — tools/sound/live/README.md.
#   sh tools/sound/live/build.sh [інструмент …]      (з кореня сховища; W=тека роботи)
# Гучність (--level) підібрано за level.ts до попередніх банків (сила 100): скрипка, альт, віолончель, контрабас.
set -e
W=${W:-$HOME/Documents/nota-omr/sound/live-build}
CR="TinySOL — recordings made at Ircam (Studio On Line, 1996–1999), dataset by C.-E. Cella, D. Ghisi, V. Lostanlen, F. Lévy, J. Fineberg, Y. Maresz; CC BY 4.0"
one() {
  node tools/scan-ts/run.mjs "$PWD/tools/sound/live/bank.ts" "$W/$1-try.sf3" "$2" "$3" "$W/$1" --level "$4" --release "$5" --twin 10 --credit "$CR"
}
for n in ${@:-violin viola cello contrabass}; do
  case $n in
    violin) one violin 40 "Violin live" -8.4 0.25 & ;;
    viola) one viola 41 "Viola live" -13.4 0.25 & ;;
    cello) one cello 42 "Cello live" -10 0.28 & ;;
    contrabass) one contrabass 43 "Contrabass live" -13 0.3 & ;;
  esac
done
wait

# Файли інструментів: звичайний звук — живі записи (0 і двійник 10), попередній загальний банк — варіантом (7), VSCO (5, 15),
# Айова (6, 16) і прийоми гри (20, 21) — як були; піцикато (22) — записи Айови (спершу tools/sound/real/build-pizz.sh). OUT=тека — зібрати туди, а не в public/soundfonts.
F=public/soundfonts
O=${OUT:-$F}
PZ=${PZ:-$HOME/Documents/nota-omr/sound/real-build/pizz}
rebank() { node tools/scan-ts/run.mjs "$PWD/tools/sound/rebank.ts" "$@"; }
for n in ${@:-violin viola cello contrabass}; do
  case $n in
    violin) rebank $O/nota-violin-v8.sf3 "$W/violin-try.sf3:0:40" "$W/violin-try.sf3:10:40" $F/nota-violin-v7.sf3:0:40=7 \
      $F/nota-violin-v7.sf3:5:40 $F/nota-violin-v7.sf3:15:40 $F/nota-violin-v7.sf3:6:40 $F/nota-violin-v7.sf3:16:40 \
      $F/nota-violin-v7.sf3:20:40 $F/nota-violin-v7.sf3:21:40 $PZ/violin.sf3:22:40 --name "Nota — скрипка v8" & ;;
    viola) rebank $O/nota-viola-v8.sf3 "$W/viola-try.sf3:0:41" "$W/viola-try.sf3:10:41" $F/nota-viola-v7.sf3:0:41=7 \
      $F/nota-viola-v7.sf3:5:41 $F/nota-viola-v7.sf3:15:41 \
      $F/nota-viola-v7.sf3:20:41 $F/nota-viola-v7.sf3:21:41 $PZ/viola.sf3:22:41 --name "Nota — альт v8" & ;;
    cello) rebank $O/nota-cello-v8.sf3 "$W/cello-try.sf3:0:42" "$W/cello-try.sf3:10:42" $F/nota-cello-v7.sf3:0:42=7 \
      $F/nota-cello-v7.sf3:5:42 $F/nota-cello-v7.sf3:15:42 $F/nota-cello-v7.sf3:6:42 $F/nota-cello-v7.sf3:16:42 \
      $F/nota-cello-v7.sf3:20:42 $F/nota-cello-v7.sf3:21:42 $PZ/cello.sf3:22:42 --name "Nota — віолончель v8" & ;;
    contrabass) rebank $O/nota-contrabass-v10.sf3 "$W/contrabass-try.sf3:0:43" "$W/contrabass-try.sf3:10:43" $F/nota-contrabass-v9.sf3:0:43=7 \
      $F/nota-contrabass-v9.sf3:5:43 $F/nota-contrabass-v9.sf3:15:43 $F/nota-contrabass-v9.sf3:6:43 $F/nota-contrabass-v9.sf3:16:43 \
      $F/nota-contrabass-v9.sf3:20:43 $F/nota-contrabass-v9.sf3:21:43 --name "Nota — контрабас v10" & ;;
  esac
done
wait
