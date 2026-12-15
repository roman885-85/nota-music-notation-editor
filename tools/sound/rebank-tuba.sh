#!/bin/sh
# Туба v5 (15.12): звичайний звук — знову записи v3 (VS Chamber Orchestra 2 Community Edition, CC0), v4 (TinySOL) —
# варіантом 5058, зі своєю короткою нотою.
#
# Перевірка за живим еталоном (tools/sound/audit/README.md): ті самі ноти, що грав живий тубіст (записи Aalto — Брукнер
# і Малер, заглушена кімната), Nota грала кожною тубою. v3 (з випередженням атаки — lib/nota/onset-lead.ts) ближча до
# живої в обох записах (у середньому відстань 0,145 проти 0,182 у v4; загальний банк GM — 0,180). У v4 повільний вступ
# v3 (270 мс) був причиною заміни (04.10); тепер програвач бере таку ноту раніше на час розгону.
#
#   sh tools/sound/rebank-tuba.sh             (з кореня сховища; OUT=тека — зібрати туди, не в public/soundfonts)
#
# Банки (програма 58): 0 — v3 (без записаної короткої ноти: з нею v4 звучала далі від живої); 5 — v4, 25 — її коротка
# нота (lib/nota/instruments.ts TECHNIQUES[5058]).
set -e
F=public/soundfonts
O=${OUT:-$F}
node tools/scan-ts/run.mjs "$PWD/tools/sound/rebank.ts" "$O/nota-tuba-v5.sf3" \
  "$F/nota-tuba-v3.sf3:0:58" "$F/nota-tuba-v4.sf3:0:58=5" "$F/nota-tuba-v4.sf3:20:58=25" \
  --name "Nota — туба v5"
