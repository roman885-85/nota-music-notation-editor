#!/bin/zsh
# Еталони для перевірки інструментів (15.12): живі музиканти грають ВІДОМІ ноти — наш банк грає ті самі ноти, «вухо»
# порівнює. Власник 15.12: «За эталон брать игру реального инструмента с такими же параметрами игры».
# Лише для замірів: записи з ліцензіями NC у програму, демо й на сайт не йдуть (так само, як MAESTRO раніше).
#   MDB Drums + MusicDelta (C. Southall та ін., 2017; MedleyDB, R. Bittner та ін., 2014; CC BY-NC-SA 4.0;
#     https://github.com/CarlSouthall/MDBDrums) — 23 жанри (рок, джаз, фанк, латино, кантри, регі, метал, госпел):
#     барабани з розміткою ударів і окремі доріжки баса, контрабаса, гітар, рояля, саксофонів, труби, флейти,
#     кларнета, голосів.
#   TRIOS (J. Fritsch, 2012; CC BY-NC-SA 2.0 UK; https://doi.org/10.5281/zenodo.6797837) — п'ять тріо з вирівняним
#     MIDI: рояль, валторна, труба, фагот, кларнет, альт, скрипка, віолончель, саксофон, барабани (Take Five).
#   PHENICX-Anechoic (M. Miron та ін., 2016; розмітка CC BY-NC-SA 4.0; звук — Aalto, J. Pätynen, V. Pulkki, T. Lokki,
#     2008; https://doi.org/10.5281/zenodo.1289821) — Моцарт, Бетховен, Брукнер, Малер: кожен оркестровий голос
#     окремо в безлунній камері, з розміткою нот.
#   Aalto, Брукнер і Малер у mp3 (ті самі записи, усі партії) — тромбони, туба, литаври, пікколо, яких немає в PHENICX.
#   GuitarSet (Q. Xi та ін., 2018; CC BY 4.0; https://doi.org/10.5281/zenodo.3371780) — гітара в п'яти стилях.
#   Aalto, Бетховен — литаври; Freesound — живі соло сопрано-саксофона, гобоя, литавр і губної гармоніки (15.12, вечір).
#   REF=<тека> (типово ~/Documents/nota-omr/sound/ref); уже скачане не качає вдруге.
set -u
setopt null_glob
REF=${REF:-$HOME/Documents/nota-omr/sound/ref}
mkdir -p $REF
get() { # get <url> <файл>
  [[ -s $2 && ! -e $2.part ]] && { print "є: $2"; return 0 }
  print "качаю: $2"
  touch $2.part
  curl -L --fail --retry 5 --retry-delay 5 -C - -s -S -o $2 "$1" && rm -f $2.part || print "НЕ ВДАЛОСЯ: $1"
}
unz() { # unz <zip> <тека>: розпакувати й прибрати архів (місця на диску мало)
  [[ -f $1 && ! -e $1.part ]] || return 0
  mkdir -p $2 && unzip -q -o $1 -d $2 && rm -f $1
}

# MDB Drums: розмітка, барабани окремо, опис доріжок; потім доріжки інших інструментів (без барабанів, синтезатора,
# оплесків і електропіаніно — за описом).
M=$REF/mdb && mkdir -p $M
RAW=https://raw.githubusercontent.com/CarlSouthall/MDBDrums/master
fetch_list() { # шляхи зі списку $1 у теку $M
  while IFS= read -r p; do
    out=$M/${p#MDB Drums/}
    mkdir -p ${out:h}
    get "$RAW/$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1]))' $p)" $out
  done < $1
}
curl -s --retry 3 "https://api.github.com/repos/CarlSouthall/MDBDrums/git/trees/master?recursive=1" > $M/tree.json
python3 -c '
import json, sys
for e in json.load(open(sys.argv[1]))["tree"]:
    p = e["path"]
    if e["type"] == "blob" and ("/annotations/" in p or "/audio/drum_only/" in p or p.endswith("_METADATA.yaml")):
        print(p)
' $M/tree.json > $M/files1.txt
fetch_list $M/files1.txt
python3 - $M <<'PY' > $M/files2.txt
import sys, json, re, os
root = sys.argv[1]
skip = ("drum set", "synthesizer", "claps", "electric piano")
for e in json.load(open(f"{root}/tree.json"))["tree"]:
    p = e["path"]
    m = re.search(r"/(MusicDelta_\w+?)_STEMS/\1_STEM_(\d\d)\.wav$", p)
    if not m: continue
    y = f"{root}/audio/multi-tracks/{m.group(1)}/{m.group(1)}_METADATA.yaml"
    t = open(y).read()
    inst = dict(re.findall(r"S(\d\d):\s*\n(?:\s+.*\n)*?\s+instrument:\s*(.*)", t))
    if inst.get(m.group(2), "").strip() not in skip:
        print(p)
PY
fetch_list $M/files2.txt

# TRIOS
mkdir -p $REF/trios && get "https://zenodo.org/api/records/6797837/files/TRIOS%20Dataset.zip/content" $REF/trios/trios.zip && unz $REF/trios/trios.zip $REF/trios
# PHENICX-Anechoic
mkdir -p $REF/phenicx && get "https://zenodo.org/api/records/1289821/files/PHENICX-Anechoic_1.zip/content" $REF/phenicx/phenicx.zip && unz $REF/phenicx/phenicx.zip $REF/phenicx
# Aalto: Брукнер і Малер (тромбони, туба, литаври, пікколо)
for w in bruckner mahler; do
  mkdir -p $REF/aalto/$w && get "https://mediatech.aalto.fi/images/research/virtualacoustics/recordings/${w}_mp3.zip" $REF/aalto/$w/$w.zip && unz $REF/aalto/$w/$w.zip $REF/aalto/$w
done
# Aalto: Бетховен — лише литаври (15.12, вечір: дособрати литаври; решта партій є в PHENICX)
B=$REF/aalto/beethoven && mkdir -p $B
if [[ ! -s $B/beethoven_timp_6.mp3 ]]; then
  get "https://mediatech.aalto.fi/images/research/virtualacoustics/recordings/beethoven_mp3.zip" $B/b.zip &&
    unzip -q -o -j $B/b.zip '*timp*' -d $B && rm -f $B/b.zip
fi
# Freesound (15.12, вечір: дособрати литаври, губну гармоніку, гобой, сопрано-саксофон) — живі соло, CC0, CC BY і
# CC BY-NC; mp3 128 кбіт/с (превʼю, без входу на сайт). Перелік і автори — FREESOUND у refnotes.py.
FS=$REF/freesound && mkdir -p $FS
for p in 171/171198_828209 91/91779_1491361 46/46688_37253 46/46695_37253 323/323041_3874114 668/668439_6611666 \
         224/224002_82274 196/196565_1823830 245/245091_2284034 132/132712_2422953 403/403104_7814793 403/403113_7814793 \
         391/391886_7352821 371/371903_6832358 2/2634_5150; do
  id=${p#*/}
  get "https://cdn.freesound.org/previews/$p-hq.mp3" $FS/${id%%_*}.mp3
done
# Wikimedia Commons (клавесин, орган, акордеон, гармоніка, саксофони…) — refnotes.py commons качає сам.
# GuitarSet: розмітка і мікрофон
G=$REF/guitarset && mkdir -p $G
get "https://zenodo.org/api/records/3371780/files/annotation.zip/content" $G/annotation.zip && unz $G/annotation.zip $G/annotation
get "https://zenodo.org/api/records/3371780/files/audio_mono-mic.zip/content" $G/mic.zip && unz $G/mic.zip $G/mic
du -sh $REF/* 2>/dev/null
print "готово"
