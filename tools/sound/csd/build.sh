#!/bin/sh
# Хор жіночий і чоловічий v3: записи хорових груп SSO там, де їх записано, і партії живого хору з Choral Singing
# Dataset (CC BY 4.0) там, де ноти SSO були добудовані зсувом (низ альтів, верх тенорів) — README.md поруч.
#
#   sh tools/sound/csd/build.sh
#
# nota-choir-female-v3.sf3: 2:52 — жіночий хор (клавіші до 66 — CSD, від 67 — SSO), 12:52 — його легато-двійник,
#   5:52 і 15:52 — попередній хор v2 (SSO з добудованими нотами) з двійником, як був.
# nota-choir-male-v3.sf3: 3:52 — чоловічий хор (до 64 — SSO, від 65 — CSD), 13:52 — двійник, 6:52 і 16:52 — попередній v2.
# Записи SSO в обох файлах спільні для нового й попереднього пресета: варіант майже нічого не важить.
#
# Змінні (типові — як на робочому Mac):
#   SRC  — тека з ChoralSingingDataset-v1286570.zip (zenodo.org/records/1286570, 0,9 ГБ)   WORK — проміжні файли
#   TOOLS — копія tools/soundfont сайту (sfz_to_sf2.mjs …)   OUT — public/soundfonts (там же хори v2)
#   PY — python з librosa, scipy і panns_inference (модель ~/panns_data/Cnn14_mAP=0.431.pth)
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../.." && pwd)
SRC=${SRC:-$HOME/Documents/nota-omr/sound/src/csd}
WORK=${WORK:-$HOME/Documents/nota-omr/sound/csd-build}
TOOLS=${TOOLS:-$HOME/Documents/nota-omr/sound/sftools}
OUT=${OUT:-$REPO/public/soundfonts}
PY=${PY:-$HOME/Documents/nota-omr/fadenv/bin/python}
CR="Choral Singing Dataset (H. Cuesta, E. Gómez, A. Martorell, F. Loáiciga, ICMPC 2018; zenodo.org/records/1286570), CC BY 4.0"
X="$SRC/x/ChoralSingingDataset"
mkdir -p "$WORK"

# 1. Окремі голоси трьох творів (16 співаків, 1,2 ГБ WAV).
[ -d "$X" ] || (cd "$SRC" && unzip -q -o ChoralSingingDataset-v1286570.zip '*/Individual voices/*' -d x)
# 2. Де партія (четверо співаків разом) тримає одну ноту (pyin; ~10 хв на 12 ядрах).
[ -s "$WORK/notes.json" ] || "$PY" -I "$HERE/survey.py" "$X" "$WORK/notes.json"
# 3. На кожну клавішу — до чотирьох таких відрізків (16 голосів), «вухо» PANNs вибирає між наборами (~15 хв;
# готові ноти беруться як є — наново: FRESH=1).
if [ -n "$FRESH" ] || [ ! -s "$WORK/female/choir_f.sfz" ] || [ ! -s "$WORK/male/choir_m.sfz" ]; then
  rm -rf "$WORK/female" "$WORK/male"
  "$PY" -I "$HERE/choir.py" "$X" "$WORK/notes.json" "$WORK/female" choir_f --sections alto,soprano --range 53-84
  "$PY" -I "$HERE/choir.py" "$X" "$WORK/notes.json" "$WORK/male" choir_m --sections tenor,bass --range 36-70
fi

# 4. У банк (тимчасово банк 40). Тембр і гучність — під SSO на межі (README.md, «Заміри»): записи CSD зроблено
# мікрофоном біля рота — більше низу й менше «польоту» 2–5 кГц, ніж у залі SSO; і на 4 дБ гучніші (з −5,5 нижні ноти
# альтів були на 2,5–3 дБ тихіші за першу записану ноту SSO — соль першої октави, loudness_check).
O="--program 52 --bank 40 --keep 3.5 --loop 1.2 --xfade 0.25 --width 0.7 --gain -4 --sf3 0.6"
(cd "$TOOLS" && node sfz_to_sf2.mjs "$WORK/female/choir_f.sfz" "$WORK/csd-f.sf3" --name "Female Choir CSD" --low 36 --high 96 \
  --eq "ls250:-7,2200:5:1.2,3600:-4:1.4,5000:5:1.5" --credit "$CR" $O | tail -1)
(cd "$TOOLS" && node sfz_to_sf2.mjs "$WORK/male/choir_m.sfz" "$WORK/csd-m.sf3" --name "Male Choir CSD" --low 28 --high 84 \
  --eq "300:4:1,2200:6:1.2,3800:-3:1.4,5000:5:1.5" --credit "$CR" $O | tail -1)

# 5. Хор v2 → попередній варіант (банки 5/15 і 6/16), новий пресет — частини двох (--combine), записи CSD вище
# межі й без пресета прибираються (--prune), легато-двійник — як у v2.
build() { # v2 банк-v2 банк-попер. combine вихід
  (cd "$TOOLS" && node renumber_preset.mjs "$OUT/$1" "$WORK/a.sf3" "$2:52" "$3:52" | tail -1)
  (cd "$TOOLS" && node renumber_preset.mjs "$WORK/a.sf3" "$WORK/b.sf3" "$(($2 + 10)):52" "$(($3 + 10)):52" | tail -1)
  (cd "$TOOLS" && node merge_bank.mjs "$WORK/c.sf3" "$WORK/b.sf3" "$WORK/csd-$6.sf3" --combine "$2:52=$4" --drop 40:52 --prune | tail -1)
  (cd "$TOOLS" && node legato_twin.mjs "$WORK/c.sf3" "$OUT/$5" "52:$2=$(($2 + 10))" | tail -1)
  rm -f "$WORK/a.sf3" "$WORK/b.sf3" "$WORK/c.sf3"
}
build nota-choir-female-v2.sf3 2 5 "40:52@0-66+5:52@67-127" nota-choir-female-v3.sf3 f
build nota-choir-male-v2.sf3 3 6 "6:52@0-64+40:52@65-127" nota-choir-male-v3.sf3 m

for g in "female 2052 55,57,60,62,64,66,67,72" "male 3052 50,55,60,64,65,67,69"; do
  set -- $g
  echo "── гучність $1 проти v2: $(cd "$TOOLS" && node loudness_check.mjs "$OUT/nota-choir-$1-v2.sf3" "$OUT/nota-choir-$1-v3.sf3" $2 $3 | tail -1)"
done
(cd "$TOOLS" && node key_check.mjs "$OUT/nota-choir-female-v3.sf3" "$OUT/nota-choir-male-v3.sf3")
echo готово
