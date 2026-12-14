# Флейта-пікколо: public/soundfonts/nota-piccolo-v1.sf3

Записи — [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) (Versilian Studios), CC0 1.0: теки
`Woodwinds/Piccolo/Sus` і `Woodwinds/Piccolo/Stac`. Пресети файлу:

| пресет | що | звідки |
|---|---|---|
| 0:72 «Piccolo» | тягнуті ноти, з петлями | `piccolo.sfz` |
| 20:72 «Piccolo short» | стакато (прийом «коротко», instruments.ts TECHNIQUES) | `piccolo-stac.sfz` |
| 1:72 «Piccolo 72» | попередній звук — пікколо загального банку (GeneralUser GS 2.0.3), варіант 1072 | `nota-gm-v1.sf3` |

Зібрано 14–15.12.2026 інструментами сайту (`tools/soundfont` репозиторію сайту; у `node_modules` — spessasynth_core 4.3):

```sh
CR="VSCO 2 Community Edition (Versilian Studios), CC0 1.0"
node sfz_to_sf2.mjs piccolo.sfz piccolo-main.sf3 --program 72 --name "Piccolo" --keep 8 --loop 2.6 --level 0.4 \
  --xfade 0.5 --attack 0.04 --release 0.25 --low 74 --high 108 --gain -4 --sf3 0.45 --credit "$CR"
node sfz_to_sf2.mjs piccolo-stac.sfz piccolo-short.sf3 --program 72 --bank 20 --name "Piccolo short" --noloop --nopitch \
  --keep 1.5 --attack 0.001 --release 0.2 --low 74 --high 108 --gain 0 --sf3 0.45 --credit "$CR"
node fix_coverage.mjs piccolo-short.sf3
node legacy_bank.mjs legacy-picc.sf3 nota-gm-v1.sf3:72
node merge_bank.mjs nota-piccolo-v1.sf3 piccolo-main.sf3 piccolo-short.sf3 legacy-picc.sf3
node fix_coverage.mjs nota-piccolo-v1.sf3
```

- `.sfz` лежать у корені VSCO-2-CE (шляхи записів — від нього). Файли в теці `Woodwinds/Piccolo` названо записаною
  висотою, а не звучанням; `pitch_keycenter` — заміряна висота звучання (pyin).
- `merge_bank.mjs` сайту зливає однойменні інструменти (cloneInstrument): «Piccolo» загального банку ставав «Piccolo»
  VSCO, і варіант 1072 грав тим самим звуком. Перед злиттям інструменти джерела треба перейменувати, якщо назва вже є
  (у файлі — «Piccolo~0»).
- `vorbisenc_pipe` сайту зібрано під libvorbis із Homebrew; без нього стиснення (`--sf3`) дає ffmpeg із libvorbis
  (`-f f32le -ar <частота> -ac 1 -i pipe:0 -c:a libvorbis -q:a <якість×10> -f ogg pipe:1`).
- Після зміни файлу — `scripts/nota-onset-table.mts` (таблиця випередження, lib/nota/onset-lead.ts) і
  `scripts/check-nota-sound.mts`.

Заміри (15.12.2026): висота кожної клавіші 74–108 усіх трьох пресетів — у межах ±0,15 півтону; тягнуті проти
пікколо загального банку — −0,8 дБ; стакато проти тягнутих — −0,8 дБ (медіана); петлі — повільне коливання гучності
1,1–1,9 дБ, клацань немає (max/p99.9 ≤ 1,75); половина гучності ноти — за 30–76 мс (клавіші 88–93 — 38–50 мс після
обрізаного подиху G5, до того 82–108 мс).
