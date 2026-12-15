#!/bin/sh
# Смичкові v7 (15.12): звичайний звук — смичкові загального банку (GeneralUser GS), записи Айови й VSCO — варіантами.
#
# Перевірка за живим еталоном (tools/sound/audit/README.md, власник 15.12: «За эталон брать игру реального инструмента с
# такими же параметрами игры»): ті самі ноти, що грали живі скрипалі, альтисти, віолончелісти й контрабасисти (TRIOS,
# PHENICX — Моцарт, Бетховен, Брукнер, Малер), Nota грала кожним варіантом. Айова (рівний звук, без вібрато) — найдальша
# від живих у кожному творі; GeneralUser GS (живе вібрато в записі, окремий запис удару смичка) — найближчий.
#
#   sh tools/sound/iowa/rebank-strings.sh          (з кореня сховища; OUT=тека — зібрати туди, не в public/soundfonts)
#
# Банки нових файлів: 0 — звичайний звук (GeneralUser GS), 10 — його легато-двійник; 5 і 15 — попередній запис
# (VSCO 2 CE, як був), 6 і 16 — записи Айови (як були в v6/v8); 20–22 — прийоми гри (як були).
# Двійник банку 10 у файлі є, але звичайний звук ним не грає: без двійника ближче до живих (LEGATO_TWIN у
# lib/nota/instruments.ts; скрипка й альт — ще й без випередження атаки, NO_LEAD у scripts/nota-onset-table.mts).
#
# Двійник легато загального банку — без записаного удару смичка (legato_twin.mjs --drop-oneshot): у GeneralUser GS
# удар записано окремою короткою зоною без петлі поверх тягнутого звуку, а в зв'язній фразі смичок не вступає наново.
set -e
F=public/soundfonts
O=${OUT:-$F}
T=${TMPDIR:-/tmp}/nota-rebank
mkdir -p "$T"
TWIN=${SFTOOLS:-$HOME/Documents/nota-omr/sound/sftools}/legato_twin.mjs
rebank() { node tools/scan-ts/run.mjs "$PWD/tools/sound/rebank.ts" "$@"; }

rebank "$T/violin.sf3" $F/nota-gm-v1.sf3:0:40=0 \
  $F/nota-violin-v6.sf3:5:40 $F/nota-violin-v6.sf3:15:40 \
  $F/nota-violin-v6.sf3:0:40=6 $F/nota-violin-v6.sf3:10:40=16 \
  $F/nota-violin-v6.sf3:20:40 $F/nota-violin-v6.sf3:21:40 $F/nota-violin-v6.sf3:22:40 --name "Nota — скрипка v7"
node "$TWIN" "$T/violin.sf3" $O/nota-violin-v7.sf3 40:0=10 --drop-oneshot

rebank "$T/cello.sf3" $F/nota-gm-v1.sf3:0:42=0 \
  $F/nota-cello-v6.sf3:5:42 $F/nota-cello-v6.sf3:15:42 \
  $F/nota-cello-v6.sf3:0:42=6 $F/nota-cello-v6.sf3:10:42=16 \
  $F/nota-cello-v6.sf3:20:42 $F/nota-cello-v6.sf3:21:42 $F/nota-cello-v6.sf3:22:42 --name "Nota — віолончель v7"
node "$TWIN" "$T/cello.sf3" $O/nota-cello-v7.sf3 42:0=10 --drop-oneshot

rebank "$T/contrabass.sf3" $F/nota-gm-v1.sf3:0:43=0 \
  $F/nota-contrabass-v8.sf3:5:43 $F/nota-contrabass-v8.sf3:15:43 \
  $F/nota-contrabass-v8.sf3:0:43=6 $F/nota-contrabass-v8.sf3:10:43=16 \
  $F/nota-contrabass-v8.sf3:20:43 $F/nota-contrabass-v8.sf3:21:43 --name "Nota — контрабас v9"
node "$TWIN" "$T/contrabass.sf3" $O/nota-contrabass-v9.sf3 43:0=10 --drop-oneshot

# Альт: Айову не брали й раніше (README, «Заміри»; її файл build.sh так і зве — nota-viola-v6, тож цей — v7);
# попередній VSCO v5 (банк 0 і двійник 10) — у банк 5 і 15.
rebank "$T/viola.sf3" $F/nota-gm-v1.sf3:0:41=0 \
  $F/nota-viola-v5.sf3:0:41=5 $F/nota-viola-v5.sf3:10:41=15 \
  $F/nota-viola-v5.sf3:20:41 $F/nota-viola-v5.sf3:21:41 $F/nota-viola-v5.sf3:22:41 --name "Nota — альт v7"
node "$TWIN" "$T/viola.sf3" $O/nota-viola-v7.sf3 41:0=10 --drop-oneshot
