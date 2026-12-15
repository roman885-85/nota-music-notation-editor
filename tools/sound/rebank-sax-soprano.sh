#!/bin/sh
# Саксофон сопрано v3 (15.12, вечір): звичайний звук — загальний банк (GeneralUser GS), попередній запис v2 — варіантом
# 5064, зі своїм легато-двійником (15064).
#
# Перевірка за живим еталоном (tools/sound/audit/README.md): ті самі ноти, що грали живі саксофоністи (MusicDelta —
# ф'южн; Freesound — фанк, джаз, вільна імпровізація; Wikimedia Commons — Телеман), Nota грала кожним варіантом.
# Загальний банк ближчий до живого сопрано в 5 записах із 6 (у середньому відстань 0,128 проти 0,162 у v2); v2 — лише
# в Телемана.
#
#   sh tools/sound/rebank-sax-soprano.sh      (з кореня сховища; OUT=тека — зібрати туди, не в public/soundfonts)
#
# Банки (програма 64): 0 — загальний банк (без двійника); 5 — v2 (5064), 15 — її двійник.
set -e
F=public/soundfonts
O=${OUT:-$F}
node tools/scan-ts/run.mjs "$PWD/tools/sound/rebank.ts" "$O/nota-sax-soprano-v3.sf3" \
  "$F/nota-gm-v1.sf3:0:64" "$F/nota-sax-soprano-v2.sf3:0:64=5" "$F/nota-sax-soprano-v2.sf3:10:64=15" \
  --name "Nota — саксофон сопрано v3"
