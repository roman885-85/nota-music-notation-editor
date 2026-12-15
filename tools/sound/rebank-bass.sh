#!/bin/sh
# Бас-гітара пальцями v6 (15.12): звичайний звук — записи баса «Thunderbird» з того самого набору Black And Blue Basses
# (Karoryfer Samples, D. Smolken; CC0), що й бас медіатором v3; попередній v5 (акустичний бас Washburn AB-95 пальцями)
# — варіантом 5033, зі своїм записаним стакато.
#
# Перевірка за живим еталоном (tools/sound/audit/README.md): ті самі ноти, що грали живі басисти (MusicDelta — рок,
# панк, гранж, кантрі, диско, фанк, регі, госпел, латинський джаз, Beatles, Shadows, «Цепелін» та ін., 18 записів).
# Акустичний AB-95 звучав далі від живої електричної бас-гітари, ніж загальний банк GM, у 14 записах із 18; записи
# «Thunderbird» — ближче за обидва в 17 із 18 (у середньому відстань 0,085 проти 0,134 і 0,120). Записів електричного
# баса пальцями, ближчих до живих, немає — тож бас пальцями й медіатором тепер звучать тим самим записом. М'якший удар
# фільтром пресета не вийшов: програвач не чує initialFilterFc пресета (tools/sound/rebank.ts).
#
#   sh tools/sound/rebank-bass.sh             (з кореня сховища; OUT=тека — зібрати туди, не в public/soundfonts)
#
# Банки (програма 33): 0 — звичайний звук («Thunderbird»); 5 — попередній v5 (AB-95), 25 — його стакато
# (lib/nota/instruments.ts TECHNIQUES[5033]).
set -e
F=public/soundfonts
O=${OUT:-$F}
node tools/scan-ts/run.mjs "$PWD/tools/sound/rebank.ts" "$O/nota-bass-finger-v6.sf3" \
  "$F/nota-bass-pick-v3.sf3:0:34=0:33" "$F/nota-bass-finger-v5.sf3:0:33=5" "$F/nota-bass-finger-v5.sf3:20:33=25" \
  --name "Nota — бас-гітара пальцями v6"
