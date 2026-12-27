#!/bin/sh
# Духові й мідь із гам University of Iowa MIS: кожна нота — свій запис, три сили (pp/mf/ff) — README.md поруч.
#
#   sh build.sh [лише: flute oboe …]
#
# Змінні (типові — як на робочому Mac):
#   SRC   — теки MIS* з aif (fetch.py поруч)          WORK — проміжні файли (нарізка, SFZ, пресети)
#   TOOLS — копія tools/soundfont сайту (sfz_to_sf2.mjs …; node_modules → desktop/node_modules)
#   OUT   — куди класти готові банки (public/soundfonts)   PY — python з numpy і soundfile
#
# Кожен інструмент — новий файл банку (нова версія: старий файл браузери й програма тримають у кеші):
#   0:P   — новий звук (Айова, 3 шари сили, кожна клавіша — свій запис, висоту виправлено);
#   5:P   — попередній звук (пресет 0:P старого файлу) — варіант «попередній запис» у переліку (5000 + P);
#   20:P… — прийоми гри старого файлу (стакато тощо) як були.
# Гучність нового звуку зводиться до попереднього (loudness_check.mjs, сила 90): у суміші партій нічого не
# випинається й не губиться.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../.." && pwd)
SRC=${SRC:-$HOME/Documents/nota-omr/sound/src/iowa}
WORK=${WORK:-$HOME/Documents/nota-omr/sound/iowa-build}
TOOLS=${TOOLS:-$HOME/Documents/nota-omr/sound/sftools}
OUT=${OUT:-$REPO/public/soundfonts}
PY=${PY:-$HOME/Documents/nota-omr/fadenv/bin/python}
CR="University of Iowa Electronic Music Studios — Musical Instrument Samples (theremin.music.uiowa.edu; may be used for any projects without restrictions); sliced, tuned, looped and re-levelled for Nota"
mkdir -p "$WORK"
ONLY="$*"
want() { [ -z "$ONLY" ] || echo " $ONLY " | grep -q " $1 "; }

# Звести гучність нового звуку до попереднього: зібрати з --gain, заміряти ще раз і поправити (до двох разів). Піки не
# зрізаються: --headroom -0.7 (копія sfz_to_sf2.mjs у $TOOLS, README.md) — запис, що вийшов би за поріг м'якого обмеження
# (0,88), тишиться цілком, тож форма хвилі лишається чистою; тому замір після збірки може відійти від цілі — поправка.
level_to() {
  for pass in 1 2 3; do
    (cd "$TOOLS" && node sfz_to_sf2.mjs "$WORK/$name/$name.sfz" "$WORK/$name-main.sf3" --program "$prog" --name "$name iowa" \
      --vel all --match --gain "$gain" --headroom -0.7 --sf3 0.45 --credit "$CR" "$@" | grep -v "^ *$" | tail -2)
    [ "$pass" = 3 ] && break
    left=$(cd "$TOOLS" && node loudness_check.mjs "$OUT/$old" "$WORK/$name-main.sf3" "$prog" "$keys" | sed -n 's/.*в середньому: \(.*\) дБ.*/\1/p')
    if awk -v d="$left" 'BEGIN{exit !(d < 0.4 && d > -0.4)}'; then break; fi
    gain=$(awk -v g="$gain" -v d="$left" 'BEGIN{printf "%.1f", g - d}')
    echo "   після збірки різниця $left дБ → --gain $gain"
  done
}

# wind <назва> <програма> <тека MIS> <прийом|-> <старий файл> <новий файл> <ключі для гучності> <опції sfz_to_sf2…>
wind() {
  name=$1 prog=$2 dir=$3 tech=$4 old=$5 new=$6 keys=$7
  shift 7
  echo "── $name ($prog): $dir → $new"
  rm -rf "$WORK/$name"
  if [ "$tech" = "-" ]; then
    "$PY" -I "$HERE/slice.py" "$SRC/$dir" "$WORK/$name" | tail -1
  else
    "$PY" -I "$HERE/slice.py" "$SRC/$dir" "$WORK/$name" --tech "$tech" | tail -1
  fi
  "$PY" -I "$HERE/sfz.py" "$WORK/$name" "$name" ${SFZ_OPTS:-}
  (cd "$TOOLS" && node sfz_to_sf2.mjs "$WORK/$name/$name.sfz" "$WORK/$name-main.sf3" --program "$prog" --name "$name iowa" \
    --vel all --match --gain 0 --sf3 0.45 --credit "$CR" "$@" | tail -1)
  diff=$(cd "$TOOLS" && node loudness_check.mjs "$OUT/$old" "$WORK/$name-main.sf3" "$prog" "$keys" | sed -n 's/.*в середньому: \(.*\) дБ.*/\1/p')
  gain=$(awk -v d="$diff" 'BEGIN{printf "%.1f", -d}')
  echo "   гучність проти $old: $diff дБ → --gain $gain"
  level_to "$@"
  (cd "$TOOLS" && node fix_coverage.mjs "$WORK/$name-main.sf3" | tail -1)
  (cd "$TOOLS" && node renumber_preset.mjs "$OUT/$old" "$WORK/$name-old.sf3" "0:$prog" "5:$prog" | tail -1)
  (cd "$TOOLS" && node merge_bank.mjs "$OUT/$new" "$WORK/$name-main.sf3" "$WORK/$name-old.sf3" | tail -1)
  (cd "$TOOLS" && node loudness_check.mjs "$OUT/$old" "$OUT/$new" "$prog" "$keys" | tail -1)
  (cd "$TOOLS" && node layers_check.mjs "$OUT/$new" "$prog" | tail -1)
  (cd "$TOOLS" && node key_check.mjs "$OUT/$new" | tail -1)
}

# bowed <назва> <програма> <тека MIS> <відкриті струни> <старий файл> <новий файл> <ключі для гучності> <опції…>
# Смичкові 2012 року — стерео (декка), кожна нота на кількох струнах; дубль вибирає sfz.py (--strings). Ще:
#   10:P — легато-двійник нового звуку (legato_twin.mjs: ноти всередині зв'язної фрази — без вступання смичка);
#   15:P — двійник попереднього звуку (був 10:P старого файлу; записи ті самі, лише номер).
bowed() {
  name=$1 prog=$2 dir=$3 opens=$4 old=$5 new=$6 keys=$7
  shift 7
  echo "── $name ($prog): $dir → $new"
  rm -rf "$WORK/$name"
  "$PY" -I "$HERE/slice.py" "$SRC/$dir" "$WORK/$name" --tech arco ${SLICE_OPTS:-} | tail -1
  "$PY" -I "$HERE/sfz.py" "$WORK/$name" "$name" --strings "$opens" ${SFZ_OPTS:-}
  (cd "$TOOLS" && node sfz_to_sf2.mjs "$WORK/$name/$name.sfz" "$WORK/$name-main.sf3" --program "$prog" --name "$name iowa" \
    --vel all --match --gain 0 --sf3 0.45 --credit "$CR" "$@" | tail -1)
  diff=$(cd "$TOOLS" && node loudness_check.mjs "$OUT/$old" "$WORK/$name-main.sf3" "$prog" "$keys" | sed -n 's/.*в середньому: \(.*\) дБ.*/\1/p')
  gain=$(awk -v d="$diff" 'BEGIN{printf "%.1f", -d}')
  echo "   гучність проти $old: $diff дБ → --gain $gain"
  level_to "$@"
  (cd "$TOOLS" && node fix_coverage.mjs "$WORK/$name-main.sf3" | tail -1)
  (cd "$TOOLS" && node legato_twin.mjs "$WORK/$name-main.sf3" "$WORK/$name-twin.sf3" "$prog:0=10" | tail -1)
  (cd "$TOOLS" && node renumber_preset.mjs "$OUT/$old" "$WORK/$name-old1.sf3" "0:$prog" "5:$prog" | tail -1)
  (cd "$TOOLS" && node renumber_preset.mjs "$WORK/$name-old1.sf3" "$WORK/$name-old.sf3" "10:$prog" "15:$prog" | tail -1)
  (cd "$TOOLS" && node merge_bank.mjs "$OUT/$new" "$WORK/$name-twin.sf3" "$WORK/$name-old.sf3" | tail -1)
  (cd "$TOOLS" && node loudness_check.mjs "$OUT/$old" "$OUT/$new" "$prog" "$keys" | tail -1)
  (cd "$TOOLS" && node layers_check.mjs "$OUT/$new" "$prog" | tail -1)
  (cd "$TOOLS" && node key_check.mjs "$OUT/$new" | tail -1)
}

# Флейта: з вібрато (так грають у оркестрі); верх на ff у записі вищий на 30–60 центів — виправлено (tune).
want flute && wind flute 73 MISflute vib nota-flute-v5.sf3 nota-flute-v6.sf3 60,67,72,79,84,91 \
  --keep 6 --loop 1.6 --level 0.4 --xfade 0.5 --attack 0.01 --release 0.25 --low 57 --high 99 \
  --lead 0.02 --settle 0.08 --settleslow 0.4
want oboe && wind oboe 68 MISoboe - nota-oboe-v4.sf3 nota-oboe-v5.sf3 60,64,67,72,76,79,84 \
  --keep 6 --loop 1.6 --level 0.4 --xfade 0.5 --attack 0.01 --release 0.25 --low 57 --high 93 \
  --lead 0.02 --settle 0.08 --settleslow 0.4
want clarinet && wind clarinet 71 MISBbclarinet - nota-clarinet-v5.sf3 nota-clarinet-v6.sf3 55,60,64,67,72,79,84 \
  --keep 6 --loop 1.6 --level 0.4 --xfade 0.5 --attack 0.01 --release 0.25 --low 48 --high 96 \
  --lead 0.02 --settle 0.08 --settleslow 0.4
want bassoon && wind bassoon 70 MISbassoon - nota-bassoon-v5.sf3 nota-bassoon-v6.sf3 41,48,53,55,60,64,67 \
  --keep 6 --loop 1.6 --level 0.4 --xfade 0.5 --attack 0.01 --release 0.25 --low 34 --high 77 \
  --lead 0.02 --settle 0.08 --settleslow 0.4
# Мідь — рівним звуком, без вібрато (так грає оркестр і духовий оркестр).
want trumpet && wind trumpet 56 MISBbtrumpet novib nota-trumpet-v3.sf3 nota-trumpet-v4.sf3 60,64,67,72,76,79 \
  --keep 6 --loop 1.6 --level 0.4 --xfade 0.5 --attack 0.01 --release 0.25 --low 52 --high 94 \
  --lead 0.02 --settle 0.08 --settleslow 0.4
want horn && wind horn 60 MISFrenchhorn - nota-horn-v3.sf3 nota-horn-v4.sf3 48,53,57,60,64,67,72 \
  --keep 6 --loop 1.6 --level 0.4 --xfade 0.5 --attack 0.02 --release 0.3 --low 34 --high 77 \
  --lead 0.02 --settle 0.08 --settleslow 0.4
want trombone && wind trombone 57 MIStenortrombone - nota-trombone-v3.sf3 nota-trombone-v4.sf3 45,48,53,57,60,65,69 \
  --keep 6 --loop 1.6 --level 0.4 --xfade 0.5 --attack 0.02 --release 0.3 --low 34 --high 77 \
  --lead 0.02 --settle 0.08 --settleslow 0.4
# Смичкові: розгін смичка підтягується за 0,12–0,15 с (--settle, як у v5: інакше нота запізнюється), вібрато лишається.
want violin && bowed violin 40 MISviolin2012 55,62,69,76 nota-violin-v5.sf3 nota-violin-v6.sf3 60,67,72,79,84 \
  --keep 8 --loop 2.6 --level 0.4 --xfade 0.5 --attack 0.06 --release 0.35 --low 55 --high 105 --even 1 \
  --lead 0.02 --settle 0.12 --settleslow 0.4
# Альт Айови 2012 записано 96 кГц, а в заголовках файлів — 44,1 кГц (звучить на 13,5 півтона нижче назви): --rate.
want viola && { SLICE_OPTS="--rate 96000"
  bowed viola 41 MISviola2012 48,55,62,69 nota-viola-v5.sf3 nota-viola-v6.sf3 50,55,62,67,72 \
  --keep 8 --loop 3.2 --level 0.4 --xfade 0.5 --attack 0.08 --release 0.45 --low 45 --high 93 --even 1 \
  --lead 0.02 --settle 0.12 --settleslow 0.4
  SLICE_OPTS=; }
want cello && bowed cello 42 MIScello2012 36,43,50,57 nota-cello-v5.sf3 nota-cello-v6.sf3 38,43,50,57,62 \
  --keep 8 --loop 3.2 --level 0.4 --xfade 0.5 --attack 0.08 --release 0.45 --low 28 --high 84 --even 1 \
  --lead 0.02 --settle 0.12 --settleslow 0.4
want contrabass && bowed contrabass 43 MISdoublebass2012 24,28,33,38,43 nota-contrabass-v7.sf3 nota-contrabass-v8.sf3 28,33,38,43,48 \
  --keep 8 --loop 3.2 --level 0.4 --xfade 0.5 --attack 0.08 --release 0.45 --low 21 --high 72 --even 1 \
  --lead 0.02 --settle 0.15 --settleslow 0.4 --settlewait 0.2 --settlecut 0.06 --settlehf 0.3
# Новий інструмент без попереднього звуку (26.12): банк <банк> програми <програма> у власному файлі; гучність — як у
# спорідненого інструмента <файл-зразок> на спільних клавішах.
# fresh <назва> <програма> <банк> <тека MIS> <файл-зразок> <новий файл> <ключі для гучності> <опції sfz_to_sf2…>
fresh() {
  name=$1 prog=$2 bank=$3 dir=$4 old=$5 new=$6 keys=$7
  shift 7
  echo "── $name ($bank:$prog): $dir → $new"
  rm -rf "$WORK/$name"
  "$PY" -I "$HERE/slice.py" "$SRC/$dir" "$WORK/$name" | tail -1
  "$PY" -I "$HERE/sfz.py" "$WORK/$name" "$name" ${SFZ_OPTS:-}
  (cd "$TOOLS" && node sfz_to_sf2.mjs "$WORK/$name/$name.sfz" "$WORK/$name-main.sf3" --program "$prog" --name "$name iowa" \
    --vel all --match --gain 0 --sf3 0.45 --credit "$CR" "$@" | tail -1)
  diff=$(cd "$TOOLS" && node loudness_check.mjs "$OUT/$old" "$WORK/$name-main.sf3" "$prog" "$keys" | sed -n 's/.*в середньому: \(.*\) дБ.*/\1/p')
  gain=$(awk -v d="$diff" 'BEGIN{printf "%.1f", -d}')
  echo "   гучність проти $old: $diff дБ → --gain $gain"
  level_to "$@"
  (cd "$TOOLS" && node fix_coverage.mjs "$WORK/$name-main.sf3" | tail -1)
  (cd "$TOOLS" && node loudness_check.mjs "$OUT/$old" "$WORK/$name-main.sf3" "$prog" "$keys" | tail -1)
  (cd "$TOOLS" && node layers_check.mjs "$WORK/$name-main.sf3" "$prog" | tail -1)
  (cd "$TOOLS" && node renumber_preset.mjs "$WORK/$name-main.sf3" "$OUT/$new" "0:$prog" "$bank:$prog" | tail -1)
  (cd "$TOOLS" && node key_check.mjs "$OUT/$new" | tail -1)
}
# Бас-кларнет — окремий інструмент (2071 у переліку: банк 2 програми 71): досі його партію грав кларнет, опущений на
# октаву. Записи Айови — від ре-бемоль великої октави (клавіша 37) до сі-бемоль другої (82), три сили.
want bassclarinet && fresh bassclarinet 71 2 MISbassclarinet nota-clarinet-v6.sf3 nota-bass-clarinet-v1.sf3 50,52,55,57 \
  --keep 6 --loop 1.6 --level 0.4 --xfade 0.5 --attack 0.01 --release 0.25 --low 34 --high 84 \
  --lead 0.02 --settle 0.08 --settleslow 0.4
echo готово
