#!/bin/bash
# Ставить Nota у теку «Програми» і знімає позначку «завантажено з інтернету» (карантин).
# Говорить мовою системи: українська, російська, інакше англійська.
#
# Навіщо: Nota не має платного підпису Apple, а браузер ставить позначку карантину на все
# завантажене. Через неї macOS не дає програмі запуститись (значок стрибає й гасне) і питає
# дозволу, який на деяких Mac узагалі не працює (macOS 15 через OpenCore Legacy Patcher —
# там падає саме вікно «Усе одно відкрити»). Скрипт ставить Nota й знімає позначку — далі
# вона відкривається звичайним подвійним клацанням і оновлюється сама.
#
# Запуск:
#   - подвійне клацання (відкриється «Термінал»);
#   - якщо macOS не відкриває й сам скрипт: «Термінал» → набрати  sh  і пробіл → перетягнути
#     цей файл у вікно «Термінала» → Enter. Так скрипт працює на будь-якому Mac, без дозволів.
#
# Для перевірки (не для людей): NOTA_INSTALL_DEST=<тека> — куди ставити замість «Програм»,
# NOTA_INSTALL_NO_OPEN=1 — не запускати Nota після встановлення, NOTA_INSTALL_LANG=uk|ru|en.

HERE=$(cd "$(dirname "$0")" && pwd)
SRC="$HERE/Nota.app"

LANG_CODE=${NOTA_INSTALL_LANG:-$(defaults read -g AppleLanguages 2>/dev/null | tr -d ' \n()"' | cut -d, -f1)}
case "$LANG_CODE" in
  uk*) L=uk ;;
  ru* | be*) L=ru ;;
  *) L=en ;;
esac
# t «українською» «по-російськи» «English»
t() { case $L in uk) printf '%s' "$1" ;; ru) printf '%s' "$2" ;; *) printf '%s' "$3" ;; esac; }
say() { printf '  %s\n' "$*"; }
finish() {
  # Подвійне клацання відкриває окреме вікно «Термінала» — нехай людина встигне прочитати.
  if [ -t 0 ] && [ -z "${NOTA_INSTALL_NO_OPEN:-}" ]; then
    printf '\n  %s' "$(t "Натисніть Enter, щоб закрити це вікно." "Нажмите Enter, чтобы закрыть это окно." "Press Enter to close this window.")"
    read -r _
  fi
  exit "$1"
}
fail() {
  printf '\n  ✗ %s\n' "$*"
  finish 1
}

printf '\n  %s\n  ───────────────────\n\n' "$(t "Nota — встановлення" "Nota — установка" "Nota — installation")"

[ -d "$SRC" ] || fail "$(t "Поруч зі скриптом немає Nota.app. Запускайте його з відкритого образу Nota (.dmg)." \
  "Рядом со скриптом нет Nota.app. Запускайте его из открытого образа Nota (.dmg)." \
  "Nota.app is not next to this script. Run it from the opened Nota disk image (.dmg).")"

# Куди ставити: у спільні «Програми», а якщо туди немає доступу — у «Програми» своєї теки.
DEST="${NOTA_INSTALL_DEST:-/Applications}"
if [ ! -w "$DEST" ]; then
  DEST="$HOME/Applications"
  mkdir -p "$DEST" || fail "$(t "Не вдалося створити теку «$DEST»." "Не удалось создать папку «$DEST»." "Could not create the folder \"$DEST\".")"
fi
APP="$DEST/Nota.app"

# Відкрита Nota — закрити по-доброму (незбережені ноти вона запропонує зберегти).
if [ -z "${NOTA_INSTALL_DEST:-}" ] && pgrep -xq Nota; then
  say "$(t "Nota відкрита — закриваю її (незбережені ноти вона запропонує зберегти)…" \
    "Nota открыта — закрываю её (несохранённые ноты она предложит сохранить)…" \
    "Nota is open — closing it (it will offer to save unsaved scores)…")"
  osascript -e 'tell application "Nota" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 60); do pgrep -xq Nota || break; sleep 1; done
  pgrep -xq Nota && fail "$(t "Nota досі відкрита. Закрийте її й запустіть скрипт ще раз." \
    "Nota всё ещё открыта. Закройте её и запустите скрипт ещё раз." \
    "Nota is still open. Quit it and run the script again.")"
fi

if [ -d "$APP" ]; then
  say "$(t "Замінюю встановлену Nota цією версією…" "Заменяю установленную Nota этой версией…" "Replacing the installed Nota with this version…")"
  if ! rm -rf "$APP" 2>/dev/null; then
    if [ "$(stat -f%Su "$APP" 2>/dev/null)" = root ]; then
      # Попередню поставив установник .pkg від імені системи — без пароля її не замінити.
      say "$(t "Попередню Nota ставив установник від імені системи — щоб замінити її, введіть пароль Mac" \
        "Прежнюю Nota ставил установщик от имени системы — чтобы заменить её, введите пароль Mac" \
        "The previous Nota was installed by the system installer — enter your Mac password to replace it")"
      say "$(t "(під час введення символи не видно — так і має бути):" "(при вводе символы не видны — так и должно быть):" "(nothing is shown while you type — that is normal):")"
      sudo rm -rf "$APP" || fail "$(t "Не вдалося замінити попередню Nota." "Не удалось заменить прежнюю Nota." "Could not replace the previous Nota.")"
    else
      fail "$(t "macOS не дала «Терміналу» замінити програму. Системні параметри → Приватність і безпека → Керування програмами → увімкніть «Термінал» і запустіть скрипт ще раз." \
        "macOS не дала «Терминалу» заменить программу. Системные настройки → Конфиденциальность и безопасность → Управление приложениями → включите «Терминал» и запустите скрипт ещё раз." \
        "macOS did not let Terminal replace the app. System Settings → Privacy & Security → App Management → turn on Terminal, then run the script again.")"
    fi
  fi
fi

say "$(t "Копіюю Nota в «$DEST»…" "Копирую Nota в «$DEST»…" "Copying Nota to \"$DEST\"…")"
ditto "$SRC" "$APP" || fail "$(t "Не вдалося скопіювати Nota в «$DEST»." "Не удалось скопировать Nota в «$DEST»." "Could not copy Nota to \"$DEST\".")"

say "$(t "Знімаю позначку «завантажено з інтернету»…" "Снимаю метку «скачано из интернета»…" "Removing the \"downloaded from the internet\" mark…")"
xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true
if xattr -r "$APP" 2>/dev/null | grep -q com.apple.quarantine; then
  fail "$(t "Позначка лишилась. Виконайте в «Терміналі»:" "Метка осталась. Выполните в «Терминале»:" "The mark is still there. Run in Terminal:") xattr -dr com.apple.quarantine \"$APP\""
fi

printf '\n  ✓ %s\n' "$(t "Готово: Nota у «$DEST»." "Готово: Nota в «$DEST»." "Done: Nota is in \"$DEST\".")"
if [ -z "${NOTA_INSTALL_NO_OPEN:-}" ]; then
  say "$(t "Запускаю Nota. Далі вона відкривається звичайно — з «Програм» чи Launchpad — і оновлюється сама." \
    "Запускаю Nota. Дальше она открывается обычно — из «Программ» или Launchpad — и обновляется сама." \
    "Starting Nota. From now on it opens normally — from Applications or Launchpad — and updates itself.")"
  open "$APP" || true
fi
finish 0
