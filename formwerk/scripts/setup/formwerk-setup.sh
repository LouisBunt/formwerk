#!/bin/sh
# Formwerk-Setup – selbstentpackender Installer für Linux (Kopf von Formwerk-Setup-<version>.run).
# Gebaut von scripts/setup-bauen.mjs: dieser Kopf + Nutzlast (tar mit AppImage, pacman-Paket, Icons, Desktop-Datei,
# CLI-Bündel, Lizenzen). Braucht nur sh, coreutils und tar; grafisch über kdialog (KDE) oder zenity,
# sonst Fragen im Terminal.
#
#   sh Formwerk-Setup-<v>.run                     Einrichtung mit Dialogen
#   sh Formwerk-Setup-<v>.run --still [--art nutzer|system] [--starten] [--erzwingen]
#   sh Formwerk-Setup-<v>.run --deinstallieren [--still] [--art nutzer|system]
#   sh Formwerk-Setup-<v>.run --pruefen | --entpacken <ordner> | --version | --hilfe
#   weitere: --oberflaeche kdialog|zenity|terminal, --nicht-starten
#
# Installationsarten:
#   nutzer (Standard, ohne Passwort): ~/.local/opt/Formwerk/ (AppImage, CLI-Bündel, Lizenzen, installation.txt),
#          Starter ~/.local/bin/formwerk, formwerk-cli, formwerk-deinstallieren, Startmenü-Einträge, Icons (hicolor),
#          Projekte (.3mf, model/3mf) öffnen mit Formwerk, Plugin-Pakete (.fwplugin) als eigener Dateityp
#          application/x-formwerk-plugin (~/.local/share/mime/packages/formwerk.xml) – Doppelklick installiert nach
#          Rückfrage. installation.txt listet jede Datei – Deinstallieren entfernt genau diese (und leere Ordner, die das
#          Setup angelegt hat). Einstellungen (~/.config/Formwerk) bleiben immer.
#   system: das mitgelieferte pacman-Paket nach /opt/Formwerk – erst nach ausdrücklicher Bestätigung per
#          pkexec pacman -U (Polkit fragt nach dem Passwort, nicht dieses Skript).
# Rückgabe: 0 fertig · 1 Fehler · 2 abgebrochen · 3 Nutzlast beschädigt (Prüfsumme/Inhalt)
# Testhaken (nur in Test-Builds, setupBauen({testhaken: true}), und nur mit FORMWERK_SETUP_TEST=1):
# FORMWERK_SETUP_PKEXEC, FORMWERK_SETUP_PACMAN, FORMWERK_SETUP_PACMAN_DB, FORMWERK_SETUP_START. Im Release-Setup fehlt der
# Block ganz – dort gibt es keinen anderen Weg als /usr/bin/pkexec und /usr/bin/pacman.
set -u
umask 022

VERSION="@@VERSION@@"
NUTZLAST_SHA256="@@NUTZLAST_SHA256@@"
NUTZLAST_BYTES=@@NUTZLAST_BYTES@@
PAKET_SHA256="@@PAKET_SHA256@@"
KOPF_BYTES=@@KOPF_BYTES@@
APPIMAGE_NAME="Formwerk-$VERSION.AppImage"
PAKET_NAME="formwerk-$VERSION-x86_64.pacman"

# ── Pfade ────────────────────────────────────────────────────────────────────────────────────────────────────────
[ -n "${HOME:-}" ] && [ -d "$HOME" ] || { echo "Formwerk-Setup: HOME fehlt" >&2; exit 1; }
HEIM=$(cd "$HOME" && pwd -P)
# XDG_DATA_HOME nur, wenn absolut und unter HOME (sonst könnte ein Manifest Dateien woanders löschen lassen)
DATEN="$HEIM/.local/share"
case "${XDG_DATA_HOME:-}" in
  "$HEIM"/*) case "$XDG_DATA_HOME" in */../*|*/./*|*/..|*/.) ;; *) DATEN="${XDG_DATA_HOME%/}" ;; esac ;;
esac
ZIEL="$HEIM/.local/opt/Formwerk"
BIN="$HEIM/.local/bin"
APPS="$DATEN/applications"
ICONS="$DATEN/icons/hicolor"
MIME="$DATEN/mime"
MANIFEST="$ZIEL/installation.txt"
EINSTELLUNGEN="${XDG_CONFIG_HOME:-$HEIM/.config}/Formwerk"

PKEXEC=/usr/bin/pkexec
PACMAN=/usr/bin/pacman
PACMAN_DB=/var/lib/pacman/local
TEST=""
# >>> TESTHAKEN (setup-bauen.mjs lässt diesen Block im Release-Setup weg – nur Test-Builds haben ihn)
if [ "${FORMWERK_SETUP_TEST:-}" = 1 ]; then
  TEST=1
  # Im Test nie das echte pkexec: ohne Attrappe gibt es keins
  PKEXEC="${FORMWERK_SETUP_PKEXEC:-/nonexistent/pkexec}"
  PACMAN="${FORMWERK_SETUP_PACMAN:-$PACMAN}"
  PACMAN_DB="${FORMWERK_SETUP_PACMAN_DB:-$PACMAN_DB}"
fi
# <<< TESTHAKEN

# Läuft als root (pkexec /bin/sh -c "$ROOT_SKRIPT" formwerk-setup <paket> <sha256> <pacman>): kopiert das Paket in
# einen frischen root-eigenen Ordner (mktemp -d), prüft dort SHA-256 und installiert genau diese Kopie – kein Programm
# des Nutzers kann es zwischen Prüfung und Passworteingabe tauschen. Gleiche Zeichenfolge wie ROOT_SKRIPT in
# electron/updater.cjs (Test prüft das). 3: Prüfsumme falsch, 4: Kopie gescheitert, sonst Code von pacman.
ROOT_SKRIPT='set -u
d=$(mktemp -d) || exit 4
cat -- "$1" > "$d/formwerk.pacman" || { rm -rf -- "$d"; exit 4; }
ist=$(sha256sum "$d/formwerk.pacman" | cut -d " " -f 1)
if [ "$ist" != "$2" ]; then rm -rf -- "$d"; echo "Formwerk: Prüfsumme der Paketkopie stimmt nicht – nichts installiert" >&2; exit 3; fi
"$3" -U --noconfirm "$d/formwerk.pacman"
rc=$?
rm -rf -- "$d"
exit "$rc"'

SELBST=$(readlink -f "$0" 2>/dev/null || echo "$0")
TMPD=""
aufraeumen() { [ -n "$TMPD" ] && rm -rf "$TMPD"; TMPD=""; }
trap aufraeumen EXIT
trap 'aufraeumen; exit 2' INT TERM HUP

# ── Argumente ────────────────────────────────────────────────────────────────────────────────────────────────────
STILL="" MODUS=installieren ART="" OBERFLAECHE="${FORMWERK_SETUP_OBERFLAECHE:-auto}" STARTEN=frage ERZWINGEN="" ENTPACKEN_NACH=""
while [ $# -gt 0 ]; do
  case "$1" in
    --still) STILL=1 ;;
    --deinstallieren) MODUS=deinstallieren ;;
    --pruefen) MODUS=pruefen ;;
    --entpacken) MODUS=entpacken; ENTPACKEN_NACH="${2:-}"; [ $# -ge 2 ] && shift ;;
    --entpacken=*) MODUS=entpacken; ENTPACKEN_NACH="${1#*=}" ;;
    --art) ART="${2:-}"; [ $# -ge 2 ] && shift ;;
    --art=*) ART="${1#*=}" ;;
    --oberflaeche) OBERFLAECHE="${2:-}"; [ $# -ge 2 ] && shift ;;
    --oberflaeche=*) OBERFLAECHE="${1#*=}" ;;
    --starten) STARTEN=ja ;;
    --nicht-starten) STARTEN=nein ;;
    --erzwingen) ERZWINGEN=1 ;;
    --version) echo "$VERSION"; exit 0 ;;
    -h|--hilfe|--help) awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$SELBST"; exit 0 ;;
    *) echo "Formwerk-Setup: unbekanntes Argument „$1“ (--hilfe zeigt alle)" >&2; exit 1 ;;
  esac
  shift
done
case "$ART" in ""|nutzer|system) ;; *) echo "Formwerk-Setup: --art nutzer oder --art system" >&2; exit 1 ;; esac
[ -n "$STILL" ] && OBERFLAECHE=still

# ── Oberfläche: kdialog, zenity, Terminal oder still ─────────────────────────────────────────────────────────────
TITEL="Formwerk $VERSION – Einrichtung"
UI=""
oberflaeche_waehlen() {
  case "$OBERFLAECHE" in
    still|terminal) UI=$OBERFLAECHE; return ;;
    kdialog|zenity) command -v "$OBERFLAECHE" >/dev/null 2>&1 && { UI=$OBERFLAECHE; return; } ;;
  esac
  if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    case "${XDG_CURRENT_DESKTOP:-}" in *KDE*) reihe="kdialog zenity" ;; *) reihe="zenity kdialog" ;; esac
    for p in $reihe; do
      if command -v "$p" >/dev/null 2>&1; then UI=$p; return; fi
    done
  fi
  UI=terminal
}

# Terminal: Antworten von stdin; ohne Eingabe (EOF) gilt „Abbrechen“
frage_terminal() { # $1 Text, $2 Ja-Wort, $3 Nein-Wort → 0 = ja
  printf '\n%s\n' "$1"
  while :; do
    printf '[j] %s   [n] %s > ' "$2" "$3"
    IFS= read -r antwort || { echo; return 1; }
    case "$antwort" in j|J|ja|Ja|y|Y) return 0 ;; n|N|nein|Nein) return 1 ;; esac
  done
}

meldung() { # Info mit OK
  case "$UI" in
    kdialog) kdialog --title "$TITEL" --msgbox "$1" ;;
    zenity) zenity --info --title="$TITEL" --width=520 --text="$1" ;;
    *) printf '%s\n' "$1" ;;
  esac
}
fehler() {
  case "$UI" in
    kdialog) kdialog --title "$TITEL" --error "$1" ;;
    zenity) zenity --error --title="$TITEL" --width=520 --text="$1" ;;
    *) printf 'Fehler: %s\n' "$1" >&2 ;;
  esac
}
frage() { # $1 Text, $2 Ja-Knopf, $3 Nein-Knopf → 0 = ja; still: immer ja (die Entscheidung steckt in den Argumenten)
  case "$UI" in
    kdialog) kdialog --title "$TITEL" --yes-label "$2" --no-label "$3" --yesno "$1" ;;
    zenity) zenity --question --title="$TITEL" --width=520 --ok-label="$2" --cancel-label="$3" --text="$1" ;;
    terminal) frage_terminal "$1" "$2" "$3" ;;
    *) return 0 ;;
  esac
}
textseite() { # $1 Datei, $2 Überschrift → 0 = weiter
  case "$UI" in
    kdialog) kdialog --title "$TITEL – $2" --textbox "$1" 760 520 ;; # nur „OK“; Schließen per X = Abbrechen
    zenity) zenity --text-info --title="$TITEL – $2" --width=760 --height=520 --filename="$1" --ok-label="Weiter" --cancel-label="Abbrechen" ;;
    terminal) printf '\n── %s ──\n' "$2"; cat "$1"; frage_terminal "Weiter?" "Weiter" "Abbrechen" ;;
    *) return 0 ;;
  esac
}
# Auswahl: $1 Text, $2 Vorgabe, dann Paare „Kennung Beschreibung“ → Kennung auf stdout, 1 = abgebrochen
auswahl() {
  text=$1 vorgabe=$2; shift 2
  case "$UI" in
    kdialog)
      # kdialog --radiolist <text> kennung beschreibung on|off …
      eval "set -- $(auswahl_argumente kdialog "$vorgabe" "$@")"
      kdialog --title "$TITEL" --radiolist "$text" "$@" ;;
    zenity)
      eval "set -- $(auswahl_argumente zenity "$vorgabe" "$@")"
      zenity --list --radiolist --title="$TITEL" --width=640 --height=300 --text="$text" --column="" --column="Kennung" --column="Art" --hide-column=2 --print-column=2 "$@" ;;
    terminal) # Menü auf stderr – stdout ist die Antwort (Aufruf in $(…))
      printf '\n%s\n' "$text" >&2
      i=0
      while [ $# -ge 2 ]; do
        i=$((i + 1)); markierung=" "; [ "$1" = "$vorgabe" ] && markierung="*"
        printf '  %s %d) %s\n' "$markierung" "$i" "$2" >&2
        eval "wahl_$i=\$1"; shift 2
      done
      while :; do
        printf 'Nummer (Enter = *, a = abbrechen) > ' >&2
        IFS= read -r antwort || { echo >&2; return 1; }
        case "$antwort" in
          "") echo "$vorgabe"; return 0 ;;
          a|A) return 1 ;;
          *[!0-9]*) ;;
          *) [ "$antwort" -ge 1 ] && [ "$antwort" -le "$i" ] && { eval "echo \"\$wahl_$antwort\""; return 0; } ;;
        esac
      done ;;
    *) echo "$vorgabe" ;;
  esac
}
# Argumentliste (geschützt für eval) für kdialog bzw. zenity
auswahl_argumente() {
  wer=$1 vorg=$2; shift 2
  while [ $# -ge 2 ]; do
    an=off; [ "$1" = "$vorg" ] && an=on
    if [ "$wer" = zenity ]; then
      [ "$an" = on ] && printf 'TRUE ' || printf 'FALSE '
      printf '%s %s ' "$(sq "$1")" "$(sq "$2")"
    else
      printf '%s %s %s ' "$(sq "$1")" "$(sq "$2")" "$an"
    fi
    shift 2
  done
}

# ── Hilfen ───────────────────────────────────────────────────────────────────────────────────────────────────────
sq() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; } # für sh in einfache Anführungszeichen
desktop_pfad() { printf '"%s"' "$(printf '%s' "$1" | sed 's/\\/\\\\\\\\/g; s/"/\\\\"/g; s/`/\\\\`/g; s/\$/\\\\$/g; s/%/%%/g')"; } # Exec= nach Desktop-Spezifikation
# @EXEC@ in einer Vorlage ersetzen – ohne sed, damit | & \ im Pfad nichts anrichten
einsetzen() { # $1 Vorlage, $2 Wert
  while IFS= read -r z || [ -n "$z" ]; do
    case "$z" in *@EXEC@*) printf '%s%s%s\n' "${z%%@EXEC@*}" "$2" "${z#*@EXEC@}" ;; *) printf '%s\n' "$z" ;; esac
  done < "$1"
}
abbruch() { [ -n "$1" ] && fehler "$1"; exit "${2:-1}"; }

# Versionen wie der Updater: 0.95 = 0.95.0 < 0.95.1 < 0.96 < 1.0 · Ausgabe -1/0/1, unlesbar → leer
version_ok() { case "$1" in ""|.*|*.|*..*|*[!0-9.]*|0[0-9]*|*.0[0-9]*) return 1 ;; esac; return 0; } # wie der Updater: keine führenden Nullen
vergleich() {
  version_ok "$1" && version_ok "$2" || return 1
  a=$1 b=$2
  while [ -n "$a$b" ]; do
    x=${a%%.*} y=${b%%.*}
    if [ "$a" = "$x" ]; then a=""; else a=${a#*.}; fi
    if [ "$b" = "$y" ]; then b=""; else b=${b#*.}; fi
    x=$((${x:-0} + 0)) y=$((${y:-0} + 0))
    [ "$x" -gt "$y" ] && { echo 1; return 0; }
    [ "$x" -lt "$y" ] && { echo -1; return 0; }
  done
  echo 0
}

manifest_wert() { # $1 Schlüssel → erster Wert
  [ -f "$MANIFEST" ] || return 1
  sed -n "s/^$1=//p" "$MANIFEST" | head -n 1
}
nutzer_version() { v=$(manifest_wert version 2>/dev/null) && [ "$(manifest_wert art)" = nutzer ] && version_ok "$v" && echo "$v"; }
system_version() { # aus der pacman-Datenbank lesen (kein pacman-Aufruf): formwerk-<pkgver>-<pkgrel>
  for d in "$PACMAN_DB"/formwerk-[0-9]*; do
    [ -d "$d" ] || continue
    v=${d##*/formwerk-}; v=${v%-*}; v=${v#*:}
    version_ok "$v" && { echo "$v"; return 0; }
  done
  return 1
}
laeuft_formwerk() { command -v pgrep >/dev/null 2>&1 && pgrep -f "$1" >/dev/null 2>&1; }

# ── Nutzlast ─────────────────────────────────────────────────────────────────────────────────────────────────────
# Erst die Nutzlast in eine private Datei kopieren und dort Größe und SHA-256 prüfen, dann die Liste ansehen (nur
# normale Dateien und Ordner unter nutzlast/, keine absoluten Pfade, kein ..), erst dann entpacken – ohne Besitzer und
# Rechte aus dem Archiv. Die Prüfsumme steht im selben Kopf: sie erkennt Beschädigung, keine absichtliche Änderung
# (dafür bräuchte es eine Signatur).
NL=""
liste_pruefen() { # $1 tar-Datei → 0 = in Ordnung
  LC_ALL=C tar -t -v -f "$1" > "$TMPD/liste.v" 2>/dev/null || return 1
  LC_ALL=C tar -t -f "$1" > "$TMPD/liste" 2>/dev/null || return 1
  [ -s "$TMPD/liste" ] && [ "$(wc -l < "$TMPD/liste")" -eq "$(wc -l < "$TMPD/liste.v")" ] || return 1
  # Art aus „tar -tv“: - Datei, d Ordner; alles andere (l Symlink, h Hardlink, c/b Gerät, p FIFO) nicht
  cut -c 1 "$TMPD/liste.v" | grep -qv '^[-d]$' && return 1
  while IFS= read -r n; do
    case "$n" in nutzlast/*) ;; *) return 1 ;; esac
    case "/$n/" in */../*|*/./*) return 1 ;; esac
  done < "$TMPD/liste"
  return 0
}
nutzlast_entpacken() { # $1 Zielordner (leer) · 0 gut, 3 beschädigt/unzulässig, 1 sonstiger Fehler (Platz)
  groesse=$(wc -c < "$SELBST" | tr -d ' ')
  [ "$groesse" -eq $((KOPF_BYTES + NUTZLAST_BYTES)) ] || return 3
  kopie="$TMPD/nutzlast.tar"
  tail -c +$((KOPF_BYTES + 1)) "$SELBST" > "$kopie" 2>/dev/null || { rm -f "$kopie"; return 1; }
  [ "$(wc -c < "$kopie" | tr -d ' ')" -eq "$NUTZLAST_BYTES" ] || { rm -f "$kopie"; return 3; }
  ist=$(sha256sum "$kopie" | cut -d ' ' -f 1)
  [ "$ist" = "$NUTZLAST_SHA256" ] || { rm -f "$kopie"; return 3; }
  liste_pruefen "$kopie" || { rm -f "$kopie"; return 3; }
  tar -x -f "$kopie" -C "$1" --no-same-owner --no-same-permissions 2>"$TMPD/tar.fehler"
  tar_rc=$?
  rm -f "$kopie"
  if [ "$tar_rc" -ne 0 ]; then cat "$TMPD/tar.fehler" >&2; rm -rf "$1"; return 1; fi
  [ -f "$1/nutzlast/$APPIMAGE_NAME" ] && [ -f "$1/nutzlast/$PAKET_NAME" ] || { rm -rf "$1"; return 3; }
  return 0
}
nutzlast_holen() {
  [ -n "$NL" ] && return 0
  [ -z "$TMPD" ] && { TMPD=$(mktemp -d "${TMPDIR:-/tmp}/formwerk-setup.XXXXXX") || abbruch "Kein temporärer Ordner"; }
  [ "$UI" = terminal ] && printf 'Prüfe die Setup-Datei (SHA-256) …\n'
  mkdir "$TMPD/n" || abbruch "Kein temporärer Ordner"
  nutzlast_entpacken "$TMPD/n"
  rc=$?
  [ $rc -eq 3 ] && abbruch "Die Setup-Datei ist beschädigt (Prüfsumme oder Inhalt der Nutzlast stimmt nicht) – nichts installiert.
Bitte Formwerk-Setup-$VERSION.run neu kopieren." 3
  [ $rc -ne 0 ] && abbruch "Die Setup-Datei ließ sich nicht entpacken (Platz in ${TMPDIR:-/tmp}?) – nichts installiert."
  NL="$TMPD/n/nutzlast"
}

# ── Installation „Für mich“ ──────────────────────────────────────────────────────────────────────────────────────
NEU_MANIFEST="" LAUF=""
# Jede Datei bzw. jeder Ordner wird gemerkt, BEVOR er entsteht: im Manifest (fortlaufend – ein Abbruch mittendrin
# hinterlässt nichts, was formwerk-deinstallieren nicht kennt) und in der Liste dieses Laufs
merke() {
  printf '%s=%s\n' "$1" "$2" >> "$NEU_MANIFEST" || abbruch "installation.txt lässt sich nicht schreiben"
  [ -n "$LAUF" ] && printf '%s=%s\n' "$1" "$2" >> "$LAUF"
  return 0
}
# Ordner anlegen und jeden neu angelegten (unter $HEIM) merken – Deinstallieren entfernt sie, wenn sie leer sind
ordner() {
  d=$1 neu=""
  while [ ! -d "$d" ] && [ "$d" != "$HEIM" ] && [ "$d" != / ]; do neu="$d
$neu"; d=$(dirname "$d"); done
  printf '%s' "$neu" > "$TMPD/neu.ordner"
  while IFS= read -r x; do [ -n "$x" ] && merke ordner "$x"; done < "$TMPD/neu.ordner"
  mkdir -p "$1" || abbruch "Ordner $1 lässt sich nicht anlegen"
}
# Datei atomar ablegen: erst daneben schreiben, dann umbenennen ($1 Quelle oder -, $2 Ziel, $3 Rechte)
ablegen() {
  merke datei "$2"
  tmp="$(dirname "$2")/.$(basename "$2").neu-$$"
  if [ "$1" = - ]; then cat > "$tmp"; else cp -f "$1" "$tmp"; fi || { rm -f "$tmp"; abbruch "$2 lässt sich nicht schreiben (Platz?)"; }
  chmod "$3" "$tmp" && mv -f "$tmp" "$2" || { rm -f "$tmp"; abbruch "$2 lässt sich nicht ersetzen"; }
}

manifest_kopf() { # $1 = unvollstaendig (während der Installation) oder leer
  echo "# Formwerk-Setup – Installation „Für mich“. Gelesen von formwerk-deinstallieren und vom Updater in Formwerk."
  echo "# Einstellungen liegen in $EINSTELLUNGEN und gehören nicht zur Installation."
  echo "art=nutzer"
  echo "version=$VERSION"
  echo "installiert=$(date -Iseconds 2>/dev/null || date)"
  echo "ziel=$ZIEL"
  [ -n "${1:-}" ] && echo "unvollstaendig=ja"
  return 0
}
installieren_nutzer() {
  nutzlast_holen
  ALT="$TMPD/alt.txt" LAUF="$TMPD/lauf.txt"
  : > "$ALT"; : > "$LAUF"
  [ -f "$MANIFEST" ] && grep -E '^(datei|ordner)=' "$MANIFEST" > "$ALT"
  # Programmordner zuerst (dessen neue Ordner kommen in eine Vorab-Liste), dann sofort das Manifest: alte Einträge +
  # neue Ordner; ab hier hängt jedes merke direkt an
  NEU_MANIFEST="$TMPD/vorab.txt"; : > "$NEU_MANIFEST"
  ordner "$ZIEL"
  { manifest_kopf unvollstaendig; cat "$ALT" "$NEU_MANIFEST"; echo "datei=$MANIFEST"; } > "$TMPD/manifest.neu" || abbruch "Temp-Ordner voll?"
  ablegen_still "$TMPD/manifest.neu" "$MANIFEST"
  NEU_MANIFEST="$MANIFEST"

  ordner "$ZIEL/fern"; ordner "$ZIEL/lizenzen"; ordner "$BIN"; ordner "$APPS"
  ablegen "$NL/$APPIMAGE_NAME" "$ZIEL/Formwerk.AppImage" 755
  ablegen "$NL/fern/formwerk-cli.mjs" "$ZIEL/fern/formwerk-cli.mjs" 644
  head -c "$KOPF_BYTES" "$SELBST" > "$TMPD/stueck" && ablegen "$TMPD/stueck" "$ZIEL/formwerk-setup.sh" 755 || abbruch "Schreiben im Temp-Ordner fehlgeschlagen"
  # Lizenzen: alte weg, neue rein
  [ -d "$ZIEL/lizenzen" ] && find "$ZIEL/lizenzen" -mindepth 1 -delete 2>/dev/null
  (cd "$NL/lizenzen" && find . -mindepth 1 -type d) > "$TMPD/lizenz.ordner"
  (cd "$NL/lizenzen" && find . -type f) > "$TMPD/lizenz.dateien"
  while IFS= read -r d; do ordner "$ZIEL/lizenzen/${d#./}"; done < "$TMPD/lizenz.ordner"
  while IFS= read -r f; do ablegen "$NL/lizenzen/${f#./}" "$ZIEL/lizenzen/${f#./}" 644; done < "$TMPD/lizenz.dateien"

  # Starter. Ohne FUSE (libfuse2) startet das AppImage entpackt (langsamer, geht aber).
  fuse='if [ -z "${APPIMAGE_EXTRACT_AND_RUN:-}" ] && { [ ! -e /dev/fuse ] || ! command -v fusermount >/dev/null 2>&1 || ! ldconfig -p 2>/dev/null | grep -q "libfuse\.so\.2"; }; then export APPIMAGE_EXTRACT_AND_RUN=1; fi'
  {
    echo '#!/bin/sh'
    echo "# Formwerk $VERSION starten (Formwerk-Setup, Installation „Für mich“)"
    echo "$fuse"
    echo "exec $(sq "$ZIEL/Formwerk.AppImage") \"\$@\""
  } > "$TMPD/stueck" && ablegen "$TMPD/stueck" "$BIN/formwerk" 755 || abbruch "Schreiben im Temp-Ordner fehlgeschlagen"
  {
    echo '#!/bin/sh'
    echo "# Formwerk-Fernsteuerung (CLI + MCP) mit dem Node im Formwerk-AppImage – ohne System-Node."
    echo "# Ohne Nutzer-Namensräume hängt AppRun --no-sandbox an, das Node nicht kennt: dann System-Node."
    echo "$fuse"
    echo "app=$(sq "$ZIEL/Formwerk.AppImage")"
    echo "cli=$(sq "$ZIEL/fern/formwerk-cli.mjs")"
    echo 'export FORMWERK_APP="${FORMWERK_APP:-$app}"'
    echo 'if unshare -Ur true 2>/dev/null; then ELECTRON_RUN_AS_NODE=1 exec "$app" "$cli" "$@"; fi'
    echo 'command -v node >/dev/null 2>&1 && exec node "$cli" "$@"'
    echo 'echo "formwerk-cli: ohne Nutzer-Namensräume braucht die CLI ein Node im PATH" >&2; exit 1'
  } > "$TMPD/stueck" && ablegen "$TMPD/stueck" "$BIN/formwerk-cli" 755 || abbruch "Schreiben im Temp-Ordner fehlgeschlagen"
  {
    echo '#!/bin/sh'
    echo "# Formwerk deinstallieren (Installation „Für mich“); Einstellungen in ~/.config/Formwerk bleiben"
    echo "exec $(sq "$ZIEL/formwerk-setup.sh") --deinstallieren \"\$@\""
  } > "$TMPD/stueck" && ablegen "$TMPD/stueck" "$BIN/formwerk-deinstallieren" 755 || abbruch "Schreiben im Temp-Ordner fehlgeschlagen"

  # Icons (hicolor)
  for png in "$NL"/icons/*x*.png; do
    [ -f "$png" ] || continue
    gr=$(basename "$png" .png)
    ordner "$ICONS/$gr/apps"
    ablegen "$png" "$ICONS/$gr/apps/formwerk.png" 644
  done

  # Dateityp für Plugin-Pakete: *.fwplugin = application/x-formwerk-plugin (Unterart von application/zip), der
  # Startmenü-Eintrag nennt ihn in MimeType. Die Datenbank daraus schreibt update-mime-database (auffrischen) –
  # was davon beim Deinstallieren weg darf, regelt mime_aufraeumen. Nur wenn $MIME wirklich in HOME liegt.
  if wirklich_im_heim "$MIME/packages"; then
    ordner "$MIME/packages"
    ablegen "$NL/formwerk-mime.xml" "$MIME/packages/formwerk.xml" 644
  fi

  # Startmenü (Formwerk öffnet .3mf-Projekte und .fwplugin-Pakete, Exec … %F)
  exe=$(desktop_pfad "$BIN/formwerk")
  einsetzen "$NL/formwerk.desktop" "$exe" > "$TMPD/stueck" && ablegen "$TMPD/stueck" "$APPS/formwerk.desktop" 644 || abbruch "Schreiben im Temp-Ordner fehlgeschlagen"
  exe=$(desktop_pfad "$BIN/formwerk-deinstallieren")
  einsetzen "$NL/formwerk-deinstallieren.desktop" "$exe" > "$TMPD/stueck" && ablegen "$TMPD/stueck" "$APPS/formwerk-deinstallieren.desktop" 644 || abbruch "Schreiben im Temp-Ordner fehlgeschlagen"

  # Dateien der alten Installation, die es nicht mehr gibt, entfernen; dann das Manifest sauber neu schreiben
  echo "datei=$MANIFEST" >> "$LAUF"
  sed -n 's/^datei=//p' "$ALT" > "$TMPD/alt.dateien"
  while IFS= read -r alt; do grep -qxF "datei=$alt" "$LAUF" || entfernen_datei "$alt"; done < "$TMPD/alt.dateien"
  {
    manifest_kopf
    { grep '^ordner=' "$ALT"; grep '^ordner=' "$LAUF"; } | awk '!gesehen[$0]++'
    grep '^datei=' "$LAUF" | awk '!gesehen[$0]++'
  } > "$TMPD/manifest.neu" || abbruch "Temp-Ordner voll?"
  ablegen_still "$TMPD/manifest.neu" "$MANIFEST"
  LAUF=""
  auffrischen
}
# wie ablegen, ohne merke (für das Manifest selbst)
ablegen_still() {
  tmp="$(dirname "$2")/.$(basename "$2").neu-$$"
  cp -f "$1" "$tmp" && chmod 644 "$tmp" && mv -f "$tmp" "$2" || { rm -f "$tmp"; abbruch "$2 lässt sich nicht schreiben"; }
}

# Startmenü, MIME-Datenbanken (mimeinfo.cache, $MIME) und Icons neu einlesen lassen (fehlende Werkzeuge sind kein
# Fehler; ohne packages/ bricht update-mime-database ab, dann gibt es nichts einzulesen)
auffrischen() {
  [ -d "$APPS" ] && command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q "$APPS" >/dev/null 2>&1
  [ -d "$MIME/packages" ] && wirklich_im_heim "$MIME" && command -v update-mime-database >/dev/null 2>&1 && update-mime-database "$MIME" >/dev/null 2>&1
  [ -d "$ICONS" ] && touch "$ICONS" 2>/dev/null
  if [ -z "$TEST" ] && command -v kbuildsycoca6 >/dev/null 2>&1; then kbuildsycoca6 >/dev/null 2>&1 & fi
  return 0
}

# Nur unter $HEIM (DATEN liegt dort, siehe oben), keine ./ und ../, und der echte Elternordner (Symlinks aufgelöst)
# muss ebenfalls unter $HEIM liegen – nie etwas anderes
im_heim() {
  case "$1" in */../*|*/./*) return 1 ;; esac
  case "$1" in "$HEIM"/*) ;; *) return 1 ;; esac
  eltern=$(cd "$(dirname "$1")" 2>/dev/null && pwd -P) || return 1
  case "$eltern/" in "$HEIM"/*) return 0 ;; esac
  return 1
}
entfernen_datei() { im_heim "$1" && { [ -f "$1" ] || [ -L "$1" ]; } && rm -f "$1"; return 0; }
# Liegt $1 – bzw. sein nächster vorhandener Vorfahr, solange es $1 noch nicht gibt – wirklich unter $HEIM (Symlinks
# aufgelöst)? Eine MIME-Datenbank hinter einem Symlink nach draußen gehört jemand anderem: dort legt das Setup nichts
# ab und lässt nichts neu einlesen
wirklich_im_heim() {
  wo=$1
  while [ ! -d "$wo" ]; do wo=$(dirname "$wo"); done
  wo=$(cd "$wo" 2>/dev/null && pwd -P) || return 1
  case "$wo/" in "$HEIM"/*) return 0 ;; esac
  return 1
}

# MIME-Datenbank „Für mich“ ($MIME): update-mime-database schreibt aus $MIME/packages/*.xml die Cache-Dateien
# MIME_ERZEUGT nach $MIME und je Typ eine Kopie nach $MIME/<medientyp>/ (bei uns application/x-formwerk-plugin.xml).
# Abgelegt und neu eingelesen wird nur, wenn $MIME wirklich unter HOME liegt (wirklich_im_heim).
# Regel beim Deinstallieren (wie bei mimeinfo.cache: nie rekursiv, gelöscht werden nur feste Namen):
#   1. packages/formwerk.xml steht im Manifest und geht wie jede andere Datei; auffrischen liest danach neu ein.
#   2. Hat das Setup $MIME selbst angelegt (ordner= im Manifest) und liegt dort jetzt nur noch Erzeugtes – kein
#      packages/ mehr (war leer, die Schleife hat es schon per rmdir entfernt), nur Dateien aus MIME_ERZEUGT und ein
#      application/, das leer ist oder nur noch unsere Typ-Kopie enthält (update-mime-database inzwischen weg) –,
#      gehen genau diese Dateien weg, die Ordner per rmdir.
#   3. Sonst bleibt die Datenbank, nur aufgefrischt: fremde packages/*.xml, andere Typen, irgendetwas Unbekanntes,
#      oder $MIME gab es schon vor dem Setup.
MIME_ERZEUGT="aliases generic-icons globs globs2 icons magic mime.cache subclasses treemagic types version XMLnamespaces"
mime_nur_erzeugt() { # 0 = in $MIME liegt nur noch Erzeugtes (Regel 2)
  [ -d "$MIME" ] && [ ! -L "$MIME" ] || return 1
  ls -A "$MIME" > "$TMPD/mime.inhalt" || return 1
  while IFS= read -r x; do
    if [ "$x" = application ]; then
      [ -d "$MIME/application" ] && [ ! -L "$MIME/application" ] || return 1
      case "$(ls -A "$MIME/application")" in ""|x-formwerk-plugin.xml) ;; *) return 1 ;; esac
    else
      bekannt=""
      for n in $MIME_ERZEUGT; do [ "$x" = "$n" ] && bekannt=1; done
      [ -n "$bekannt" ] && [ -f "$MIME/$x" ] && [ ! -L "$MIME/$x" ] || return 1
    fi
  done < "$TMPD/mime.inhalt"
  return 0
}
mime_aufraeumen() { # für den vom Setup angelegten $MIME, nach auffrischen (Schleife in deinstallieren_nutzer)
  mime_nur_erzeugt || return 0
  for x in $MIME_ERZEUGT application/x-formwerk-plugin.xml; do entfernen_datei "$MIME/$x"; done
  rmdir "$MIME/application" 2>/dev/null
  return 0
}

deinstallieren_nutzer() {
  [ -f "$MANIFEST" ] || return 1
  # Manifest gehört zu diesem Programmordner? (ziel= muss passen)
  [ "$(manifest_wert ziel)" = "$ZIEL" ] || abbruch "installation.txt nennt einen anderen Programmordner – nichts entfernt." 1
  liste="$TMPD/dateien"
  sed -n 's/^datei=//p' "$MANIFEST" > "$liste"
  ordnerliste=$(sed -n 's/^ordner=//p' "$MANIFEST" | awk '{ print length($0) "\t" $0 }' | sort -rn | cut -f 2-)
  while IFS= read -r f; do [ "$f" = "$MANIFEST" ] || entfernen_datei "$f"; done < "$liste"
  # Reste eines abgebrochenen Updates/Setups
  for f in "$ZIEL"/.*.neu-* "$ZIEL"/fern/.*.neu-*; do entfernen_datei "$f"; done
  [ -d "$ZIEL/lizenzen" ] && find "$ZIEL/lizenzen" -depth -type d -empty -delete 2>/dev/null
  entfernen_datei "$MANIFEST"
  auffrischen
  # Vom Setup angelegte Ordner: nur leere (bzw. nur mit den erzeugten Caches mimeinfo.cache/intent.cache oder einer MIME-
  # Datenbank nur aus Erzeugtem, siehe mime_aufraeumen) – nie rekursiv. Längste Pfade zuerst: packages/ vor $MIME.
  printf '%s\n' "$ordnerliste" | while IFS= read -r d; do
    [ -n "$d" ] && im_heim "$d" && [ -d "$d" ] || continue
    # Was update-desktop-database selbst schreibt: mimeinfo.cache, seit desktop-file-utils 0.29 auch intent.cache
    if [ "$d" = "$APPS" ]; then
      case "$(ls -A "$APPS" | tr '\n' ' ')" in
        "mimeinfo.cache "|"intent.cache "|"intent.cache mimeinfo.cache "|"mimeinfo.cache intent.cache ") rm -f "$APPS/mimeinfo.cache" "$APPS/intent.cache" ;;
      esac
    fi
    [ "$d" = "$MIME" ] && mime_aufraeumen
    rmdir "$d" 2>/dev/null
  done
  return 0
}

# ── Installation „Systemweit“ (pacman) ───────────────────────────────────────────────────────────────────────────
pkexec_da() {
  [ -x "$PKEXEC" ] && [ -x "$PACMAN" ] && return 0
  fehler "Systemweit geht nur mit pacman und Polkit ($PKEXEC, $PACMAN) – bitte „Für mich“ wählen."
  return 1
}
rc_melden() { # $1 Rückgabe von pkexec
  rc=$1
  case $rc in
    0) return 0 ;;
    3) fehler "Die Paketkopie hatte beim Installieren eine andere Prüfsumme als geprüft – nichts installiert." ;;
    4) fehler "Das Paket ließ sich für die Installation nicht kopieren – nichts installiert." ;;
    126) fehler "Abgebrochen – die Passwortabfrage wurde abgebrochen oder abgelehnt. Nichts geändert." ;;
    127) fehler "Keine Anmeldung möglich (kein Polkit-Agent aktiv?). Nichts geändert." ;;
    *) fehler "pacman meldet einen Fehler (Code $rc)." ;;
  esac
  return $rc
}
pacman_ausfuehren() { # $@ pacman-Argumente (nur ohne Datei, z. B. -R); Rückgabe: Code von pkexec
  pkexec_da || return 1
  "$PKEXEC" "$PACMAN" "$@"
  rc_melden $?
}
# Paket als root kopieren, prüfen, installieren (ROOT_SKRIPT) – $1 Paketdatei, Soll-Prüfsumme aus dem Kopf
paket_installieren() {
  pkexec_da || return 1
  "$PKEXEC" /bin/sh -c "$ROOT_SKRIPT" formwerk-setup "$1" "$PAKET_SHA256" "$PACMAN"
  rc_melden $?
}

installieren_system() {
  nutzlast_holen
  nv=$(nutzer_version)
  if [ -z "$STILL" ]; then
    text="Formwerk $VERSION systemweit installieren (nach /opt/Formwerk, für alle Nutzer)?

Dafür führt das Setup aus:
  pkexec pacman -U --noconfirm $PAKET_NAME
(root kopiert das Paket vorher in einen eigenen Ordner und prüft dort die Prüfsumme.)
Das System fragt nach deinem Passwort (Polkit) – nicht dieses Setup."
    [ -n "$nv" ] && text="$text

Die Installation „Für mich“ ($nv) wird danach entfernt, damit das Startmenü die systemweite zeigt. Einstellungen bleiben."
    laeuft_formwerk /opt/Formwerk/formwerk && text="$text

Formwerk läuft gerade – bitte vorher speichern und schließen."
    frage "$text" "Systemweit installieren" "Abbrechen" || exit 2
  fi
  [ "$UI" = terminal ] || [ "$UI" = still ] && echo "pkexec pacman -U --noconfirm $PAKET_NAME"
  paket_installieren "$NL/$PAKET_NAME" || exit 1
  [ -n "$nv" ] && deinstallieren_nutzer
  return 0
}

# ── Abläufe ──────────────────────────────────────────────────────────────────────────────────────────────────────
starten() { # $1 Programm
  if [ -n "$TEST" ] && [ -n "${FORMWERK_SETUP_START:-}" ]; then "$FORMWERK_SETUP_START" "$1"; return; fi
  [ -n "$TEST" ] && return 0
  if command -v setsid >/dev/null 2>&1; then setsid -f "$1" >/dev/null 2>&1 < /dev/null
  else nohup "$1" >/dev/null 2>&1 < /dev/null & fi
}

ablauf_installieren() {
  nv=$(nutzer_version) sv=$(system_version)
  # Willkommen
  stand=""
  [ -n "$nv" ] && stand="$stand
• Schon installiert „Für mich“: Formwerk $nv"
  [ -n "$sv" ] && stand="$stand
• Schon installiert systemweit (pacman): Formwerk $sv"
  [ -n "$stand" ] && stand="
$stand
Einstellungen und Projekte bleiben erhalten."
  frage "Willkommen! Dieses Setup installiert Formwerk $VERSION – CAD für den 3D-Druck.
$stand" "Weiter" "Abbrechen" || exit 2
  # Erst prüfen, dann weiter: eine beschädigte Datei kommt gar nicht bis zur Auswahl
  nutzlast_holen
  textseite "$NL/lizenzen/HINWEISE.txt" "Lizenzhinweise" || exit 2

  # still ohne --art: immer „Für mich“ – systemweit nur ausdrücklich
  [ -n "$STILL" ] && [ -z "$ART" ] && ART=nutzer
  if [ -z "$ART" ]; then
    vorgabe=nutzer; [ -n "$sv" ] && [ -z "$nv" ] && vorgabe=system
    ART=$(auswahl "Wie soll Formwerk $VERSION installiert werden?" "$vorgabe" \
      nutzer "Für mich (empfohlen) – ohne Passwort, nach ~/.local/opt/Formwerk" \
      system "Systemweit – pacman-Paket nach /opt/Formwerk, fragt nach dem Passwort") || exit 2
    case "$ART" in nutzer|system) ;; *) exit 2 ;; esac
  fi

  # Ältere Version über eine neuere? Nur nach Nachfrage bzw. mit --erzwingen
  if [ "$ART" = nutzer ]; then alt=$nv; else alt=$sv; fi
  if [ -n "$alt" ] && [ "$(vergleich "$alt" "$VERSION")" = 1 ]; then
    if [ -n "$STILL" ]; then
      [ -n "$ERZWINGEN" ] || abbruch "Formwerk $alt ist neuer als $VERSION – mit --erzwingen trotzdem installieren." 1
    else
      frage "Installiert ist Formwerk $alt – neuer als $VERSION. Trotzdem die ältere Version installieren?" "Ältere installieren" "Abbrechen" || exit 2
    fi
  fi

  if [ "$ART" = system ]; then
    installieren_system
    programm=/opt/Formwerk/formwerk
    fertig="Formwerk $VERSION ist systemweit installiert (/opt/Formwerk)."
  else
    installieren_nutzer
    programm="$BIN/formwerk"
    fertig="Formwerk $VERSION ist installiert – im Startmenü unter „Formwerk“, im Terminal als formwerk.
Ordner: $ZIEL · Einstellungen: $EINSTELLUNGEN"
    case ":${PATH:-}:" in *":$BIN:"*) ;; *) fertig="$fertig
Hinweis: $BIN steht nicht im PATH – im Terminal mit vollem Pfad starten." ;; esac
    if [ -n "$sv" ]; then fertig="$fertig
Die systemweite Installation ($sv) bleibt; das Startmenü zeigt jetzt diese hier."; fi
    laeuft_formwerk "$ZIEL/Formwerk.AppImage" && fertig="$fertig
Formwerk läuft noch in der alten Version – bitte neu starten."
  fi

  if [ -n "$STILL" ]; then
    echo "$fertig"
    [ "$STARTEN" = ja ] && starten "$programm"
    return 0
  fi
  case "$STARTEN" in
    ja) meldung "$fertig"; starten "$programm" ;;
    nein) meldung "$fertig" ;;
    *) if frage "$fertig" "Formwerk jetzt starten" "Schließen"; then starten "$programm"; fi ;;
  esac
  return 0
}

ablauf_deinstallieren() {
  nv=$(nutzer_version) sv=$(system_version)
  # still ohne --art: nur „Für mich“ – systemweit (pkexec) nur ausdrücklich
  if [ -n "$STILL" ] && [ -z "$ART" ]; then
    [ -n "$nv" ] && ART=nutzer
    [ -z "$nv" ] && [ -n "$sv" ] && abbruch "Nur systemweit installiert ($sv) – zum Entfernen --art system angeben." 1
  fi
  if [ -z "$ART" ]; then
    if [ -n "$nv" ] && [ -n "$sv" ]; then
      ART=$(auswahl "Welche Installation von Formwerk soll entfernt werden?" nutzer \
        nutzer "Für mich ($nv, in ~/.local)" system "Systemweit ($sv, pacman – fragt nach dem Passwort)") || exit 2
    elif [ -n "$nv" ]; then ART=nutzer
    elif [ -n "$sv" ]; then ART=system
    else abbruch "Formwerk ist nicht installiert (weder „Für mich“ noch systemweit)." 1
    fi
  fi
  if [ "$ART" = nutzer ]; then
    [ -n "$nv" ] || abbruch "Keine Installation „Für mich“ gefunden ($MANIFEST)." 1
    frage "Formwerk $nv (Installation „Für mich“) entfernen?

Weg sind danach: $ZIEL, die Starter in $BIN, Startmenü-Einträge, Icons und der Dateityp für .fwplugin.
Bleiben: Einstellungen ($EINSTELLUNGEN) und alle Projekte." "Entfernen" "Abbrechen" || exit 2
    deinstallieren_nutzer
    meldung "Formwerk ist entfernt. Einstellungen liegen weiter in $EINSTELLUNGEN."
  else
    [ -n "$sv" ] || abbruch "Keine systemweite Installation gefunden." 1
    frage "Formwerk $sv (systemweit) entfernen?

Dafür führt das Setup aus:
  pkexec pacman -R --noconfirm formwerk
Das System fragt nach deinem Passwort (Polkit). Einstellungen und Projekte bleiben." "Entfernen" "Abbrechen" || exit 2
    pacman_ausfuehren -R --noconfirm formwerk || exit 1
    meldung "Formwerk (systemweit) ist entfernt. Einstellungen bleiben."
  fi
  return 0
}

hat_nutzlast() { [ "$(wc -c < "$SELBST" | tr -d ' ')" -gt "$KOPF_BYTES" ]; }

oberflaeche_waehlen
case "$MODUS" in
  pruefen)
    TMPD=$(mktemp -d "${TMPDIR:-/tmp}/formwerk-setup.XXXXXX") || exit 1
    mkdir "$TMPD/n"; nutzlast_entpacken "$TMPD/n"; rc=$?
    [ $rc -eq 0 ] && echo "Formwerk-Setup $VERSION: Nutzlast in Ordnung (SHA-256 $NUTZLAST_SHA256)" || echo "Formwerk-Setup $VERSION: Nutzlast beschädigt (Prüfsumme oder Inhalt)" >&2
    exit $rc ;;
  entpacken)
    [ -n "$ENTPACKEN_NACH" ] || abbruch "--entpacken <ordner>"
    mkdir -p "$ENTPACKEN_NACH" && [ -z "$(ls -A "$ENTPACKEN_NACH")" ] || abbruch "$ENTPACKEN_NACH muss ein leerer Ordner sein"
    TMPD=$(mktemp -d "${TMPDIR:-/tmp}/formwerk-setup.XXXXXX") || exit 1
    nutzlast_entpacken "$ENTPACKEN_NACH"; rc=$?
    [ $rc -eq 0 ] && echo "Entpackt nach $ENTPACKEN_NACH/nutzlast" || echo "Nutzlast beschädigt (Prüfsumme oder Inhalt)" >&2
    exit $rc ;;
  deinstallieren)
    TMPD=$(mktemp -d "${TMPDIR:-/tmp}/formwerk-setup.XXXXXX") || exit 1
    ablauf_deinstallieren ;;
  *)
    hat_nutzlast || abbruch "Diese Datei enthält keine Nutzlast (installiertes Setup) – zum Installieren Formwerk-Setup-<version>.run nehmen; hier geht nur --deinstallieren." 1
    ablauf_installieren ;;
esac
exit 0
