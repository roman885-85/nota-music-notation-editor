#!/bin/sh
# Електрогітари зі справжніх записів (26.12; власник: «используй высококачественные семплы настоящих инструментов и они
# должны играть, никаких исскуственных ситнтезирований», «гитары… (все инструменты)»).
#
#   sh tools/sound/real/build-guitars.sh            (з кореня сховища; OUT=тека — зібрати туди, не в public/soundfonts)
#
# Що було не так (tools/sound/audit/loops.ts):
#   - овердрайв (29) і дисторшн (30) v5 — пресет загального банку: уся нота після 0,69 с — петля 22 мс, тобто та сама
#     хвиля по колу без жодного згасання;
#   - приглушення долонею всіх електрогітар (банки 60–66) і вся «приглушена» (28): запис ноти обрізано на 0,14 с, далі —
#     петля, що «дотягувала» звук обвідною (sfz_to_sf2.mjs --ringcut).
# Що тепер:
#   - 29 і 30 — EGFxSet (CC BY 4.0): Stratocaster, кожен лад кожної струни (138 нот по 5 с) через справжні педалі
#     Boss BD-2 Blues Driver (овердрайв, звукознімач біля підставки) і ProCo RAT 2 (дисторшн, середній + грифовий), далі —
#     виміряний відгук справжньої колонки з мікрофонами (cab.py, tone.py; готові відгуки — tools/sound/real/ir).
#     Перші 3,65 с ноти — запис, як зіграно. Запис триває 5 с, і перевантажена нота басових струн за цей час не
#     стихає, тож довша нота ДОЗВУЧУЄ останньою секундою свого запису з тим згасанням, яким стихала (pedal.py ring) —
#     інакше акорд, довший за 5 с, обривався б на повній гучності. Ноти, що за 5 с відзвучали самі, — запис до кінця;
#   - приглушення долонею — ті самі записи EG-IPT (CC BY 4.0), що й були, але цілком, як зіграно (0,3–0,65 с), без петлі.
#     Гучність — як у v4 (build_egipt.sh): найгучніша нота струни — на повну шкалу мінус поправка струни, решта нот
#     тихіші настільки, наскільки тихіше їх зіграв гітарист (звірено level.ts --hold 0.25).
#
# Банки файлів 29 і 30 (lib/nota/instruments.ts GUITAR_STRINGS):
#   0 і 41–46 (струни 1–6) — звичайний звук: записи через педаль;
#   60, 61–66 — приглушення долонею, 80–86 — флажолети (EG-IPT через знімок лампового підсилювача, як у v4);
#   5 і 47–52 — запис v4 (варіант 5029, 5030); 7 і 53–58 — пресет загального банку, яким грав v5 (варіант 7029, 7030).
# Чиста (27), джазова (26): усе, як у v4, крім приглушень 60–66. «Приглушена» (28): усі банки — приглушення, як зіграно.
set -e
P=${PY:-$HOME/Documents/nota-omr/earenv/bin/python}
S=$HOME/Documents/nota-omr/sound
B=${BUILD:-$S/real-build}
F=public/soundfonts
O=${OUT:-$F}
R=tools/sound/real
bank() { node tools/scan-ts/run.mjs "$PWD/$R/bank.ts" "$@"; }
rebank() { node tools/scan-ts/run.mjs "$PWD/tools/sound/rebank.ts" "$@"; }
EGIPT='EG-IPT (Gibson SG, EVH 5150 III) — M. Fiorini, N. Brochec, J. Borg, R. Pasini, 2025, CC BY 4.0, doi:10.5281/zenodo.15205644'
EGFX='EGFxSet (Fender Stratocaster through real pedals) — H. Pedroza, G. Meza, I. R. Roman, 2022, CC BY 4.0, doi:10.5281/zenodo.7044411'

# Приглушення й флажолети, як зіграно: чиста (мікрофон C414 біля колонки), джазова (стрічковий мікрофон, грифовий
# звукознімач), перевантажені (лінійний вихід через знімок підсилювача — tools/soundfont/reamp.py).
mutes() { # тека_набору мітка_файлів тека_виходу
  mkdir -p "$B/$3"
  for k in muted harmonics; do "$P" -I $R/mutes.py "$1" $k "$B/$3"; done
}
if [ ! -f "$B/clean/notes-muted.json" ] || [ -n "$REDO" ]; then
  sh "$B/links.sh"
  mutes "$B/clean/src/wav" - clean; mutes "$B/jazz/src/wav" - jazz
  mutes "$S/egipt/overdrive/wav" - odm; mutes "$S/egipt/distortion/wav" - dsm
fi

drive() { # назва програма педаль звукознімач рівень поправка_приглушень
  d=$B/$1-pedal; [ "$1" = overdrive ] && m=odm || m=dsm
  "$P" -I $R/pedal.py "$S/src/egfx" "$3" "$4" mix "$R/ir/$3-$4.npz" "$d"
  "$P" -I $R/guitar_map.py "$B/$1-v6.json" --program "$2" --name "$1 guitar" --credit "$EGFX; palm mutes: $EGIPT" \
    --comment 'every fret of every string as recorded; a note held past 3.65 s rings out on the last second of its own recording' \
    --set "$d/notes.json:0:40:$5" --set "$B/$m/notes-muted.json:60:60:raw$6:0.12"
  bank "$B/$1-v6.json" "$B/$1-v6-new.sf3"
  V5=$F/nota-guitar-$1-v5.sf3; N=$B/$1-v6-new.sf3; specs=""
  for b in 0 41 42 43 44 45 46 60 61 62 63 64 65 66; do specs="$specs $N:$b:$2"; done
  for b in 80 81 82 83 84 85 86 5 47 48 49 50 51 52; do specs="$specs $V5:$b:$2"; done
  specs="$specs $V5:0:$2=7"
  for s in 1 2 3 4 5 6; do specs="$specs $V5:$((40 + s)):$2=$((52 + s))"; done
  # shellcheck disable=SC2086
  rebank "$O/nota-guitar-$1-v6.sf3" $specs --name "Nota — електрогітара ($1) v6"
}

clean() { # назва програма тека_приглушень нова_версія стара_версія поправки_приглушень_струн_1…6
  "$P" -I $R/guitar_map.py "$B/$1-pm.json" --program "$2" --name "$1 guitar" --credit "$EGIPT" --comment 'palm mutes as recorded; no loops' \
    --set "$B/$3/notes-muted.json:60:60:raw$6:0.12"
  bank "$B/$1-pm.json" "$B/$1-pm.sf3"
  V4=$F/nota-guitar-$1-v$5.sf3; specs=""
  for b in 0 41 42 43 44 45 46 50 51 52 53 54 55 56 80 81 82 83 84 85 86; do specs="$specs $V4:$b:$2"; done
  for b in 60 61 62 63 64 65 66; do specs="$specs $B/$1-pm.sf3:$b:$2"; done
  # shellcheck disable=SC2086
  rebank "$O/nota-guitar-$1-v$4.sf3" $specs --name "Nota — електрогітара ($1) v$4"
}

muted() { # «приглушена» (28): звичайний звук, легато (ті самі записи через 35 мс після щипка) і приглушення — одні записи
  N=$B/clean/notes-muted.json
  "$P" -I $R/guitar_map.py "$B/muted-v3.json" --program 28 --name 'muted guitar' --credit "$EGIPT" --comment 'palm mutes as recorded; no loops' \
    --set "$N:0:40:raw:0.12" --set "$N:50:50:raw:0.12:0.035:0.006" --set "$N:60:60:raw:0.12"
  bank "$B/muted-v3.json" "$O/nota-guitar-muted-v3.sf3"
}

OD="overdrive 29 BluesDriver Bridge -14.5 -6"
DS="distortion 30 RAT Middle-Neck -14.5 -7.5"
CL="clean 27 clean 5 4 -7.8/-6.3/-5.5/-5.6/-7.6/-6.9"
JZ="jazz 26 jazz 5 4 -4.8/-9/-5.6/-7.7/-8.6/-3.3"
# shellcheck disable=SC2086
case "${1:-all}" in
  drive) drive $OD; drive $DS ;;
  clean) clean $CL; clean $JZ ;;
  muted) muted ;;
  all) drive $OD; drive $DS; clean $CL; clean $JZ; muted ;;
esac
