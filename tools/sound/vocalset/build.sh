#!/bin/sh
# Сольний голос із записів співаків VocalSet (CC BY 4.0) — README.md поруч.
#
#   sh tools/sound/vocalset/build.sh
#
# Файл nota-voice-v1.sf3: 0:85 — жіночий голос (сопрано female7), 3:85 — чоловічий (баритон male5), 10:85 і 13:85 —
# їхні легато-двійники (нота всередині зв'язної фрази «вливається» в попередню), 5:85 — попередній «Голос (соло)»
# (синтезатор загального банку, як був).
#
# Змінні (типові — як на робочому Mac):
#   SRC  — тека з VocalSet11.zip (zenodo.org/records/1442513, 2,1 ГБ)   WORK — проміжні файли
#   TOOLS — копія tools/soundfont сайту (sfz_to_sf2.mjs …)              OUT — public/soundfonts   PY — python з librosa
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../.." && pwd)
SRC=${SRC:-$HOME/Documents/nota-omr/sound/src/vocalset}
WORK=${WORK:-$HOME/Documents/nota-omr/sound/vocalset-build}
TOOLS=${TOOLS:-$HOME/Documents/nota-omr/sound/sftools}
OUT=${OUT:-$REPO/public/soundfonts}
PY=${PY:-$HOME/Documents/nota-omr/fadenv/bin/python}
NEW=nota-voice-v1.sf3
CR="VocalSet: Wilkins, Seetharaman, Wahl, Pardo (ISMIR 2018), CC BY 4.0 — zenodo.org/records/1442513"
mkdir -p "$WORK"

# 1. Голосна «а»: довгі ноти, повільні гами й арпеджіо (~340 МБ з архіву).
if [ ! -d "$SRC/x/FULL" ]; then
  (cd "$SRC" && unzip -q -o VocalSet11.zip 'FULL/*/long_tones/straight/*_a.wav' 'FULL/*/long_tones/forte/*_a.wav' \
    'FULL/*/long_tones/pp/*_a.wav' 'FULL/*/long_tones/messa/*_a.wav' 'FULL/*/scales/slow_forte/*_a.wav' \
    'FULL/*/scales/slow_piano/*_a.wav' 'FULL/*/scales/vibrato/*_a.wav' 'FULL/*/scales/straight/*_a.wav' \
    'FULL/*/arpeggios/slow_forte/*_a.wav' 'FULL/*/arpeggios/slow_piano/*_a.wav' -d x)
fi
# 2. Рівні ділянки нот усіх співаків (pyin; ~5 хв на 12 ядрах).
[ -s "$WORK/notes.json" ] || "$PY" -I "$HERE/survey.py" "$SRC/x" "$WORK/notes.json"
# 3. Ноти одного співака → WAV + SFZ (кожна клавіша — найближча нота того самого голосу).
# Спів із природним вібрато (--prefer): PANNs чує його «співом», рівний тон — «мугиканням» (README.md, «Заміри»).
V="--split 61 --prefer slow_forte,forte,vibrato --maxsd 60"
"$PY" -I "$HERE/voice.py" "$SRC/x/FULL" "$WORK/notes.json" "$WORK/female" voice_f --singers female7 --range 55-84 $V
"$PY" -I "$HERE/voice.py" "$SRC/x/FULL" "$WORK/notes.json" "$WORK/male" voice_m --singers male5 --range 40-69 $V

O="--vel all --match --headroom -0.7 --sf3 0.45 --keep 4 --loop 1.2 --xfade 0.15 --attack 0.04 --release 0.3 --even 1 --lead 0.02"
# 4. Без підсилення (--gain 0): ноти вже зведені за тілом звуку (voice.py), і жоден запис не впирається в поріг. З --gain 1,5
# (до гучності синтезатора 0:85) --headroom тишив 3 записи до −2,2 дБ — і тихий шар на до-дієзі другої октави став на 2,1 дБ
# гучнішим за голосний (layers_check), а гучність виросла лише на 0,4–0,7 дБ. Без підсилення голос на 1,5 дБ тихіший за
# попередній (окремі ноти; у мелодії — на 2,7 LU): живий голос має пік на 9–12 дБ над тілом звуку, синтезатор — менший.
build() { # назва sfz банк вихід
  (cd "$TOOLS" && node sfz_to_sf2.mjs "$2" "$4" --program 85 --bank "$3" --name "$1" --gain 0 --credit "$CR" $O | tail -1)
}
build "voice female" "$WORK/female/voice_f.sfz" 0 "$WORK/female.sf3"
build "voice male" "$WORK/male/voice_m.sfz" 3 "$WORK/male.sf3"
(cd "$TOOLS" && node merge_bank.mjs "$WORK/voices.sf3" "$WORK/female.sf3" "$WORK/male.sf3" | tail -1)
(cd "$TOOLS" && node legato_twin.mjs "$WORK/voices.sf3" "$WORK/voices-twin.sf3" 85:0=10 85:3=13 | tail -1)
# 5. Попередній «Голос (соло)» — пресет 0:85 загального банку → 5:85.
(cd "$TOOLS" && node subset.mjs "$OUT/nota-gm-v1.sf3" "$WORK/gm85.sf3" 85 "GeneralUser GS (S. Christian Collins)" | tail -1)
(cd "$TOOLS" && node renumber_preset.mjs "$WORK/gm85.sf3" "$WORK/gm85-5.sf3" 0:85 5:85 | tail -1)
(cd "$TOOLS" && node merge_bank.mjs "$OUT/$NEW" "$WORK/voices-twin.sf3" "$WORK/gm85-5.sf3" | tail -1)
echo "── гучність проти попереднього (синтезатор 0:85): $(cd "$TOOLS" && node loudness_check.mjs "$OUT/nota-gm-v1.sf3" "$OUT/$NEW" 85 60,64,67,72,76 | tail -1)"
(cd "$TOOLS" && node layers_check.mjs "$OUT/$NEW" 85 | tail -1)
(cd "$TOOLS" && node key_check.mjs "$OUT/$NEW" | tail -1)
echo готово
