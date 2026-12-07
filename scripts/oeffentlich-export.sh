#!/usr/bin/env bash
# Formwerk öffentlich machen: sauberer Export ohne Historie.
#
# Das Skript
#   1. packt einen Stand (Vorgabe: main) mit `git archive` aus und entpackt ihn in ein neues, leeres Verzeichnis – ohne
#      die Pfade, die eine .gitattributes mit export-ignore auslässt,
#   2. vergleicht den Export mit der erwarteten Dateiliste, prüft ihn auf Privates, Zugangsdaten, Unfertiges und
#      Verweise ins Leere und bricht ab, wenn es etwas findet oder etwas nicht prüfen kann,
#   3. legt im Zielverzeichnis ein git-Repo mit Branch main und genau EINEM Commit „Formwerk <Version>“ an und
#      vergleicht dessen Inhalt Datei für Datei mit dem erwarteten Stand.
# Geprüft wird immer ein Commit, nie der Arbeitsbaum. Das Quell-Repo bleibt unverändert; geschrieben wird nur ins
# Zielverzeichnis – auch beim Prüflauf, der dort den geprüften Export hinterlässt. Das Skript pusht nicht und legt kein
# Remote an; am Ende druckt es die nächsten Schritte.
#
# Geprüft wird in Text- und Binärdateien, im Inhalt von ZIP-Behältern (3MF …) und in allen Namen (Pfade, Einträge in
# ZIP-Behältern, Ziele von Symlinks): Zugangsdaten (private Schlüssel, Token-Formate, Passwörter mit Wert),
# E-Mail-Adressen (außer noreply- und Beispiel-Adressen), Heimatpfade, der Platzhalter in Großbuchstaben, der Name des
# alten privaten Repos, private IP-Adressen, die alte Schrift und eigene verbotene Wörter. Dazu: verbotene Dateinamen,
# Dateien über 5 MB, gepackte Dateien, in die das Skript nicht hineinsieht, Symlinks, die aus dem Export hinaus oder
# ins Leere zeigen, Verweise in Textdateien auf ausgelassene Pfade, tote relative Links in Markdown und fehlende
# Pflichtdateien. Was in Ordnung ist, steht in scripts/oeffentlich-ausnahmen.txt.
# Was sich nicht prüfen lässt (Lesefehler, kaputter, verschlüsselter oder zu großer ZIP-Behälter, fehlendes „unzip“),
# blockiert den Export ebenso wie eine Abweichung von der erwarteten Dateiliste – dafür gibt es keine Ausnahme.
#
# Aufruf:
#   bash scripts/oeffentlich-export.sh --nur-pruefen [--ref <ref>] <zielverzeichnis>
#   FW_OEFFENTLICH_NAME=<GitHub-Name> FW_OEFFENTLICH_MAIL=<id>+<name>@users.noreply.github.com \
#     bash scripts/oeffentlich-export.sh [--ref <ref>] <zielverzeichnis>
#
# Schalter:
#   --nur-pruefen        nur exportieren und prüfen, kein Repo anlegen (schreibt nur ins Zielverzeichnis)
#   --ref <ref>          Branch, Tag oder Commit, der exportiert wird (Vorgabe: main)
#   --ausnahmen <datei>  andere Ausnahmeliste als scripts/oeffentlich-ausnahmen.txt
#   --alle               alle Fundstellen zeigen (sonst höchstens drei je Datei und Prüfung)
#
# Umgebung:
#   FW_OEFFENTLICH_NAME      Autor und Committer des Start-Commits (Pflicht ohne --nur-pruefen)
#   FW_OEFFENTLICH_MAIL      dessen Adresse; muss auf @users.noreply.github.com enden (Pflicht ohne --nur-pruefen)
#   FW_OEFFENTLICH_VERBOTEN  wahlweise: eigene Wörter, die nie öffentlich werden sollen (Rechnername, Nachname …),
#                            als erweiterter regulärer Ausdruck, Groß/Klein egal; gilt auch für Datei- und
#                            Eintragsnamen. Sie stehen bewusst nicht im Repo.
#
# Rückgabe: 0 = alles gut, 1 = Funde, Ungeprüftes oder abweichender Inhalt, 2 = falscher Aufruf oder fehlende
# Voraussetzung.

set -euo pipefail
set -o errtrace
trap 'printf "Abbruch: unerwarteter Fehler in Zeile %s.\n" "$LINENO" >&2; exit 2' ERR

if ((BASH_VERSINFO[0] < 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] < 4))); then
  echo "Abbruch: dieses Skript braucht bash 4.4 oder neuer." >&2
  exit 2
fi
# Nichts aus der Umgebung darf git auf ein anderes Repo oder andere Attribute lenken (etwa beim Aufruf aus einem Hook)
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR \
  GIT_NAMESPACE GIT_PREFIX GIT_ATTR_SOURCE
# Keine systemweite Attributdatei; die eigene schaltet git_quelle und git_ziel ab (core.attributesFile)
export GIT_ATTR_NOSYSTEM=1

readonly OEFFENTLICHES_REPO="LouisBunt/formwerk"
readonly MAX_BYTES=$((5 * 1024 * 1024))
# So viel wird aus einem ZIP-Behälter höchstens ausgepackt und geprüft (Schutz vor Zip-Bomben in Testdaten).
# Wer mehr enthält, gilt als ungeprüft.
readonly ZIP_MAX_BYTES=$((256 * 1024 * 1024))
# Kennwort für verschlüsselte ZIP-Einträge: ein falsches, damit unzip nicht nachfragt – solche Einträge scheitern und
# gelten als ungeprüft
readonly ZIP_KENNWORT="x"
readonly BEISPIELE_JE_DATEI=3

# ── Muster ──
# Die Muster sind so geschrieben, dass sie ihren eigenen Text in dieser Datei nicht treffen (eckige Klammern mitten
# im Wort) – sonst meldete das Skript sich selbst, sobald es mit exportiert wird (die .gitattributes lässt es aus).
# Gesucht wird byteweise (LC_ALL=C).
#
# E-Mail-Adressen. In Binärdateien und gepackten Inhalten gilt die strengere Form (mindestens drei Zeichen vor dem @,
# zwei im Namen dahinter): zufällige Bytes sehen sonst gelegentlich wie eine Adresse aus.
readonly MAIL_MUSTER='[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}'
readonly MAIL_MUSTER_BINAER='[A-Za-z0-9][A-Za-z0-9._%+-]{2,}@[A-Za-z0-9][A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}'
# Heimatpfade unter Linux, macOS und Windows; ein Stück des Pfads dahinter kommt mit in die Meldung
readonly HEIMAT_MUSTER='(/home/[A-Za-z0-9._-]+/|/Users/[A-Za-z0-9._-]+/|[A-Za-z]:\\+Users\\)[A-Za-z0-9._/\\-]{0,60}'
# Private IPv4-Bereiche: 192.168/16 (auch ohne letzte Stelle), 10/8, 172.16/12 und 100.64/10 (Adressen hinter
# Anbieter-NAT und in VPN-Netzen). Davor und dahinter darf keine weitere Zahl hängen (Versionsnummern).
readonly IP_MUSTER='(^|[^0-9.])(192\.168\.[0-9]{1,3}(\.[0-9]{1,3})?|10(\.[0-9]{1,3}){3}|172\.(1[6-9]|2[0-9]|3[01])(\.[0-9]{1,3}){2}|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])(\.[0-9]{1,3}){2})($|[^0-9.]|\.($|[^0-9]))'
# Unfertiges: das Wort für „hier fehlt noch etwas“ in Großbuchstaben, als ganzes Wort (nicht als Teil eines Bezeichners)
readonly PLATZHALTER_MUSTER='PLATZ[H]ALTER'
# Name des alten privaten Repos
readonly PRIVAT_REPO_MUSTER='formwerk[-]cad'
# Die alte, nicht freie Schrift – als Text und als Dateiname
readonly SCHRIFT_MUSTER='another[ _-]?tag'
# Zugangsdaten mit fester Form (Groß/Klein zählt): private Schlüssel (PEM, OpenSSH, PGP), Tokens von GitHub, GitLab,
# npm, Slack, AWS, Google, Stripe und Hugging Face, sk-…-Schlüssel von KI-Diensten (die nur, wenn sie nach Zufall
# aussehen, siehe treffer)
readonly ZUGANG_MUSTER='-----BEGIN ([A-Z0-9]+ )*PRIVAT[E] KEY|gh[pousr]_[A-Za-z0-9]{36}|github_pa[t]_[A-Za-z0-9_]{22,}|glpa[t]-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36}|xox[abposr]-[A-Za-z0-9-]{10,}|(^|[^A-Za-z0-9])(AKIA|ASIA)[A-Z0-9]{16}($|[^A-Za-z0-9])|AIza[0-9A-Za-z_-]{35}|[rs]k_live_[0-9A-Za-z]{16,}|hf_[A-Za-z]{34}|(^|[^A-Za-z0-9_-])sk-[A-Za-z0-9_-]{32,}'
# Zugangsdaten als Zuweisung (Groß/Klein egal): Anmeldung in .npmrc (ohne ${…}), Passwort mit Wert, Adresse mit
# Name und Passwort vor dem @
readonly ZUGANG_MUSTER_ZUWEISUNG='(_authToken|_auth|_password)[[:space:]]*=[[:space:]]*[^[:space:]$]|(password|passwort|passwd|kennwort)["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"']?[A-Za-z0-9!#%&*+./:=?@^_|~-]{4,}|[a-z][a-z0-9+.-]*://[^/[:space:]:@]+:[^/[:space:]@]+@'

readonly -a ORDNUNG=(ungeprueft abweichung zugang mail heimatpfad platzhalter privat-repo ip schrift verboten leer
  dateiname gross gepackt symlink pflicht)
declare -A TITEL=(
  [ungeprueft]="nicht geprüft – solange etwas ungeprüft ist, gilt der Export als nicht veröffentlichbar (keine Ausnahme)"
  [abweichung]="Export weicht von der erwarteten Dateiliste ab (keine Ausnahme)"
  [zugang]="Zugangsdaten: private Schlüssel, Tokens, Passwörter mit Wert (gekürzt angezeigt)"
  [mail]="E-Mail-Adressen (erlaubt sind nur noreply- und Beispiel-Adressen)"
  [heimatpfad]="Heimatpfade (/home/<name>/, /Users/<name>/, Windows-Benutzerordner)"
  [platzhalter]="Platzhalter in Großbuchstaben – ersetzen oder die Stelle entfernen"
  [privat-repo]="Name des alten privaten Repos"
  [ip]="private IP-Adressen"
  [schrift]="die alte, nicht freie Schrift (Dateiname oder Text)"
  [verboten]="eigene verbotene Wörter (FW_OEFFENTLICH_VERBOTEN)"
  [leer]="Verweise ins Leere: auf Pfade, die der Export auslässt, und tote relative Links in Markdown"
  [dateiname]="verbotene Dateinamen (Notizen, Schlüssel, Zugangsdaten: GPT-*.md, prompt-*.md, .env*, *.pem, *.key, id_rsa …)"
  [gross]="Dateien über 5 MB"
  [gepackt]="gepackte Dateien, in die das Skript nicht hineinsieht (gzip, xz, 7z …) – selbst prüfen"
  [symlink]="Symlinks mit absolutem Ziel, aus dem Export hinaus oder ins Leere"
  [pflicht]="Pflichtdateien"
)
readonly TITEL

abbruch() {
  printf 'Abbruch: %s\n' "$*" >&2
  exit 2
}

hilfe() {
  cat <<'HILFE'
Formwerk: sauberer Export für das öffentliche Repo

  bash scripts/oeffentlich-export.sh --nur-pruefen [--ref <ref>] <zielverzeichnis>
  FW_OEFFENTLICH_NAME=<GitHub-Name> FW_OEFFENTLICH_MAIL=<id>+<name>@users.noreply.github.com \
    bash scripts/oeffentlich-export.sh [--ref <ref>] <zielverzeichnis>

  --nur-pruefen        nur exportieren und prüfen, kein Repo anlegen
  --ref <ref>          Branch, Tag oder Commit (Vorgabe: main)
  --ausnahmen <datei>  andere Ausnahmeliste als scripts/oeffentlich-ausnahmen.txt
  --alle               alle Fundstellen zeigen (sonst höchstens drei je Datei und Prüfung)
  --hilfe              diese Hilfe

Exportiert und geprüft wird ein Commit, nicht der Arbeitsbaum. Das Zielverzeichnis muss neu oder leer sein und
außerhalb des Repos liegen. Geschrieben wird nur dorthin (auch beim Prüflauf, er hinterlässt den geprüften Export);
das Quell-Repo bleibt unverändert, gepusht wird nichts.
HILFE
}

# ── Aufruf lesen ──
REF="main"
NUR_PRUEFEN=0
AUSNAHMEN_DATEI=""
ZIEL=""
BEISPIELE=$BEISPIELE_JE_DATEI
while (($# > 0)); do
  case "$1" in
    --nur-pruefen) NUR_PRUEFEN=1 ;;
    --alle) BEISPIELE=1000000000 ;;
    --ref)
      (($# >= 2)) || abbruch "--ref braucht einen Wert."
      REF=$2
      shift
      ;;
    --ref=*) REF=${1#--ref=} ;;
    --ausnahmen)
      (($# >= 2)) || abbruch "--ausnahmen braucht eine Datei."
      AUSNAHMEN_DATEI=$2
      shift
      ;;
    --ausnahmen=*) AUSNAHMEN_DATEI=${1#--ausnahmen=} ;;
    -h | --hilfe | --help)
      hilfe
      exit 0
      ;;
    -*) abbruch "Unbekannter Schalter: $1 (Hilfe: --hilfe)" ;;
    *)
      [[ -z $ZIEL ]] || abbruch "Bitte genau ein Zielverzeichnis angeben."
      ZIEL=$1
      ;;
  esac
  shift
done
if [[ -z $ZIEL ]]; then
  hilfe >&2
  exit 2
fi
[[ -n $REF ]] || abbruch "--ref ist leer."

for werkzeug in git tar grep find sed wc od readlink head; do
  command -v "$werkzeug" >/dev/null 2>&1 || abbruch "Das Programm „$werkzeug“ fehlt."
done
HAT_UNZIP=0
if command -v unzip >/dev/null 2>&1; then HAT_UNZIP=1; fi

# ── Quelle: das Repo, in dem dieses Skript liegt ──
SKRIPT_ORDNER=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
QUELLE=$(git -C "$SKRIPT_ORDNER" rev-parse --show-toplevel 2>/dev/null) || abbruch "Das Skript liegt nicht in einem git-Repo."
COMMIT=$(git -C "$QUELLE" rev-parse --verify --quiet "${REF}^{commit}") || abbruch "Den Stand „$REF“ gibt es in diesem Repo nicht."
AUSNAHMEN_GENANNT=0
if [[ -n $AUSNAHMEN_DATEI ]]; then
  AUSNAHMEN_GENANNT=1
else
  AUSNAHMEN_DATEI="$SKRIPT_ORDNER/oeffentlich-ausnahmen.txt"
fi

# git in der Quelle: nur lesend, Attribute nur aus dem Repo (keine eigene Attributdatei, die den Export still verändert)
git_quelle() {
  git -C "$QUELLE" -c core.attributesFile=/dev/null -c core.autocrlf=false "$@"
}

# ── Autor des Start-Commits: früh prüfen, damit der Lauf nicht erst am Ende scheitert ──
NAME=""
MAIL=""
if ((!NUR_PRUEFEN)); then
  NAME=${FW_OEFFENTLICH_NAME:-}
  MAIL=${FW_OEFFENTLICH_MAIL:-}
  [[ -n $NAME ]] || abbruch "FW_OEFFENTLICH_NAME fehlt (Autor des Start-Commits, z. B. dein GitHub-Name)."
  [[ $NAME != *[$'\n\r<>']* ]] || abbruch "FW_OEFFENTLICH_NAME enthält Zeichen, die in einem Autorennamen nicht gehen (<, >, Zeilenumbruch)."
  [[ -n $MAIL ]] || abbruch "FW_OEFFENTLICH_MAIL fehlt (deine GitHub-noreply-Adresse: GitHub → Settings → Emails)."
  [[ $MAIL =~ ^[A-Za-z0-9._+-]+@users\.noreply\.github\.com$ ]] ||
    abbruch "FW_OEFFENTLICH_MAIL muss auf @users.noreply.github.com enden – jede andere Adresse stünde für immer in der öffentlichen Historie."
fi

# ── Ziel: neu oder leer, und nicht im Arbeitsbaum des Repos ──
ist_leer() {
  local -a inhalt
  shopt -s nullglob dotglob
  inhalt=("$1"/*)
  shopt -u nullglob dotglob
  ((${#inhalt[@]} == 0))
}
ZIEL_NEU=0
if [[ -e $ZIEL ]]; then
  [[ -d $ZIEL ]] || abbruch "Das Ziel „$ZIEL“ ist kein Verzeichnis."
  ist_leer "$ZIEL" || abbruch "Das Zielverzeichnis „$ZIEL“ ist nicht leer. Nimm ein neues oder leere es vorher."
else
  mkdir -p -- "$ZIEL"
  ZIEL_NEU=1
fi
ZIEL=$(cd -- "$ZIEL" && pwd -P)
if [[ $ZIEL/ == "$QUELLE"/* ]]; then
  if ((ZIEL_NEU)); then rmdir -- "$ZIEL" 2>/dev/null || true; fi
  abbruch "Das Zielverzeichnis liegt im Repo. Nimm einen Ordner außerhalb."
fi

# ── Ausnahmeliste: Zeilen „Pfad:Muster“ ──
declare -a AUS_PFAD=() AUS_MUSTER=() AUS_ZEILE=() AUS_TREFFER=()
ausnahmen_laden() {
  local zeile nr=0 pfad muster rc
  if [[ ! -f $AUSNAHMEN_DATEI ]]; then
    ((!AUSNAHMEN_GENANNT)) || abbruch "Die Ausnahmeliste „$AUSNAHMEN_DATEI“ gibt es nicht."
    return 0
  fi
  while IFS= read -r zeile || [[ -n $zeile ]]; do
    nr=$((nr + 1))
    zeile=${zeile%$'\r'}
    zeile=${zeile#"${zeile%%[![:space:]]*}"}
    if [[ -z $zeile || $zeile == '#'* ]]; then continue; fi
    [[ $zeile == *:* ]] || abbruch "$AUSNAHMEN_DATEI, Zeile $nr: erwartet „Pfad:Muster“."
    pfad=${zeile%%:*}
    muster=${zeile#*:}
    [[ -n $pfad && -n $muster ]] || abbruch "$AUSNAHMEN_DATEI, Zeile $nr: Pfad und Muster dürfen nicht leer sein."
    rc=0
    [[ "" =~ $muster ]] 2>/dev/null || rc=$?
    ((rc < 2)) || abbruch "$AUSNAHMEN_DATEI, Zeile $nr: „$muster“ ist kein gültiger regulärer Ausdruck."
    AUS_PFAD+=("$pfad")
    AUS_MUSTER+=("$muster")
    AUS_ZEILE+=("$nr")
    AUS_TREFFER+=(0)
  done <"$AUSNAHMEN_DATEI"
}

# ── Funde sammeln ──
declare -a F_KENNUNG=() F_PFAD=() F_ZEILE=() F_TEXT=()
declare -A GESEHEN=()
UEBERGANGEN=0

# ausgenommen <pfad> <text>: wahr, wenn eine Zeile der Ausnahmeliste auf Datei und Fundtext passt
ausgenommen() {
  local pfad=$1 text=$2 i
  for i in "${!AUS_PFAD[@]}"; do
    # Die rechte Seite des Vergleichs ist absichtlich ein Shell-Muster (* und ?), deshalb ohne Anführungszeichen.
    # shellcheck disable=SC2053
    if [[ $pfad == ${AUS_PFAD[i]} && $text =~ ${AUS_MUSTER[i]} ]]; then
      AUS_TREFFER[i]=$((AUS_TREFFER[i] + 1))
      return 0
    fi
  done
  return 1
}

# fund_eintragen <kennung> <pfad> <zeile oder ""> <text> [<zusatz hinter dem Pfad in der Meldung>] [<ausnahme: 1>]:
# jeder Fund einmal; mit 1 am Ende gilt die Ausnahmeliste
fund_eintragen() {
  local kennung=$1 pfad=$2 zeile=$3 text=$4 zusatz=${5:-} mit_ausnahme=${6:-0}
  local schluessel="$kennung|$pfad$zusatz|$zeile|$text"
  if [[ -n ${GESEHEN[$schluessel]:-} ]]; then return 0; fi
  GESEHEN[$schluessel]=1
  if ((mit_ausnahme)) && ausgenommen "$pfad" "$text"; then
    UEBERGANGEN=$((UEBERGANGEN + 1))
    return 0
  fi
  F_KENNUNG+=("$kennung")
  F_PFAD+=("$pfad$zusatz")
  F_ZEILE+=("$zeile")
  F_TEXT+=("$text")
}

# fund <kennung> <pfad> <zeile oder ""> <text> [<zusatz>]: ein Fund, außer die Ausnahmeliste erlaubt ihn
fund() {
  fund_eintragen "$1" "$2" "$3" "$4" "${5:-}" 1
}

# ungeprueft <pfad> <grund>: etwas ließ sich nicht prüfen. Das ist kein „kein Treffer“ – es blockiert den Export.
ungeprueft() {
  fund_eintragen ungeprueft "$1" "" "$2"
}

# Adressen, die niemandem gehören: noreply-Adressen und die für Beispiele reservierten Namen (RFC 2606)
mail_erlaubt() {
  local m=${1,,}
  if [[ $m =~ ^(no[-_.]?reply|do[-_.]?not[-_.]?reply)@ ]]; then return 0; fi
  if [[ $m =~ @([a-z0-9-]+\.)*noreply\.github\.com$ ]]; then return 0; fi
  if [[ $m =~ @([a-z0-9-]+\.)*example\.(com|org|net|edu)$ ]]; then return 0; fi
  if [[ $m =~ \.(example|invalid|test|localhost)$ ]]; then return 0; fi
  return 1
}

# treffer <kennung> <pfad> <zeile> <text> [<zusatz>] [<Anfang des Fundtexts>]: ein Treffer von grep wird zum Fund
# (oder ist erlaubt)
treffer() {
  local kennung=$1 pfad=$2 zeile=$3 text=$4 zusatz=${5:-} anfang=${6:-}
  case "$kennung" in
    mail)
      if mail_erlaubt "$text"; then return 0; fi
      ;;
    ip)
      # das Muster nimmt ein Zeichen davor und dahinter mit – für die Meldung nur die Adresse
      if [[ $text =~ [0-9]+(\.[0-9]+)+ ]]; then text=${BASH_REMATCH[0]}; fi
      ;;
    zugang)
      text=${text#[^[:alnum:]_-]}
      text=${text%[^[:alnum:]_-]}
      # sk-…: nur, was nach Zufall aussieht (Ziffern, Groß- und Kleinbuchstaben) – kein langer Bezeichner
      if [[ $text == sk-* ]] && ! [[ $text == *[[:digit:]]* && $text == *[[:upper:]]* && $text == *[[:lower:]]* ]]; then
        return 0
      fi
      # nie den ganzen Wert zeigen: die Meldung landet im Terminal und in Protokollen
      if [[ $text != -----BEGIN* ]] && ((${#text} > 8)); then text="${text:0:8}…"; fi
      ;;
    leer)
      # das Muster nimmt ein Zeichen davor und dahinter mit – für die Meldung nur der Verweis
      text=${text#[^[:alnum:]_.-]}
      text=${text%[^[:alnum:]_/-]}
      ;;
  esac
  text=${text//[^[:print:]]/?}
  fund "$kennung" "$pfad" "$zeile" "$anfang${text:0:120}" "$zusatz"
}

# ── Erwarteter Inhalt: alles aus dem Commit, was git archive ausgibt ──
# git archive fragt das Attribut export-ignore für jede Datei und jedes Verzeichnis (mit „/“ am Ende) und steigt in
# ein ausgelassenes Verzeichnis nicht hinab. Genauso hier: so steht vorher fest, welche Dateien kommen müssen.
declare -A ERW_MODUS=() ERW_OID=() ERW_SUBST=() EXPORT_NAMEN=()
declare -a IGN_OBEN=() UNTERMODULE=()
declare -A IGN_ANZAHL=()
erwartet_berechnen() {
  local eintrag meta rest pfad modus typ oid fd pid rc frage attr wert vorfahr oben
  local -a reihe_pfad=() reihe_modus=() reihe_typ=() reihe_oid=() fragen=()
  local -A ign=() subst=() ign_verz=()
  exec {fd}< <(git_quelle ls-tree -r -t -z --full-tree "$COMMIT" || exit $?)
  pid=$!
  while IFS= read -r -d '' -u "$fd" eintrag; do
    meta=${eintrag%%$'\t'*}
    pfad=${eintrag#*$'\t'}
    modus=${meta%% *}
    rest=${meta#* }
    typ=${rest%% *}
    oid=${rest#* }
    reihe_pfad+=("$pfad")
    reihe_modus+=("$modus")
    reihe_typ+=("$typ")
    reihe_oid+=("$oid")
    # Verzeichnisse und Untermodule fragt git archive mit „/“ am Ende
    if [[ $typ == tree || $typ == commit ]]; then fragen+=("$pfad/"); else fragen+=("$pfad"); fi
  done
  exec {fd}<&-
  rc=0
  wait "$pid" || rc=$?
  ((rc == 0)) || abbruch "git ls-tree konnte den Stand $COMMIT nicht lesen (Fehler $rc)."
  # Attribute wie git archive: aus den .gitattributes des Stands (und $GIT_DIR/info/attributes)
  if ((${#fragen[@]} > 0)); then
    exec {fd}< <(printf '%s\0' "${fragen[@]}" |
      git_quelle check-attr --source="$COMMIT" -z --stdin export-ignore export-subst || exit $?)
    pid=$!
    while IFS= read -r -d '' -u "$fd" frage && IFS= read -r -d '' -u "$fd" attr &&
      IFS= read -r -d '' -u "$fd" wert; do
      if [[ $wert == set ]]; then
        if [[ $attr == export-ignore ]]; then ign[$frage]=1; else subst[$frage]=1; fi
      fi
    done
    exec {fd}<&-
    rc=0
    wait "$pid" || rc=$?
    ((rc == 0)) || abbruch "git check-attr konnte die Attribute von $COMMIT nicht lesen (Fehler $rc; nötig ist git 2.40 oder neuer)."
  fi
  local i
  for i in "${!reihe_pfad[@]}"; do
    pfad=${reihe_pfad[i]}
    typ=${reihe_typ[i]}
    # liegt der Eintrag in einem ausgelassenen Verzeichnis? (ls-tree -t nennt Verzeichnisse vor ihrem Inhalt)
    oben=''
    vorfahr=$pfad
    while [[ $vorfahr == */* ]]; do
      vorfahr=${vorfahr%/*}
      if [[ -n ${ign_verz[$vorfahr]:-} ]]; then oben=$vorfahr/; fi
    done
    if [[ -n $oben ]]; then
      if [[ $typ != tree ]]; then IGN_ANZAHL[$oben]=$((${IGN_ANZAHL[$oben]:-0} + 1)); fi
      continue
    fi
    if [[ $typ == tree || $typ == commit ]]; then
      if [[ -n ${ign[$pfad/]:-} ]]; then
        ign_verz[$pfad]=1
        IGN_OBEN+=("$pfad/")
        IGN_ANZAHL[$pfad/]=0
      elif [[ $typ == commit ]]; then
        # git archive legt für ein Untermodul nur einen leeren Ordner an – der kommt nicht in den Commit
        UNTERMODULE+=("$pfad")
      fi
      continue
    fi
    if [[ -n ${ign[$pfad]:-} ]]; then
      IGN_OBEN+=("$pfad")
      IGN_ANZAHL[$pfad]=1
      continue
    fi
    ERW_MODUS[$pfad]=${reihe_modus[i]}
    ERW_OID[$pfad]=${reihe_oid[i]}
    if [[ -n ${subst[$pfad]:-} ]]; then ERW_SUBST[$pfad]=1; fi
    # alle Namen im Export (Ordner und Dateien) – für die Verweise ins Leere
    rest=$pfad
    while [[ -n $rest ]]; do
      EXPORT_NAMEN[${rest##*/}]=1
      if [[ $rest == */* ]]; then rest=${rest%/*}; else rest=''; fi
    done
  done
}

# ── Hilfen für die Prüfungen ──
# normal_pfad <pfad>: „.“, „..“ und doppelte „/“ rein textuell auflösen, Ergebnis in NORMAL; Rückgabe 1, wenn der
# Pfad über die Wurzel des Exports hinausführt
NORMAL=''
normal_pfad() {
  local rest=$1 teil
  local -a teile=()
  while [[ -n $rest ]]; do
    teil=${rest%%/*}
    if [[ $rest == */* ]]; then rest=${rest#*/}; else rest=''; fi
    case $teil in
      '' | .) ;;
      ..)
        ((${#teile[@]} > 0)) || return 1
        unset 'teile[-1]'
        ;;
      *) teile+=("$teil") ;;
    esac
  done
  local IFS=/
  NORMAL="${teile[*]}"
}

# ere <text>: der Text als erweiterter regulärer Ausdruck, der genau ihn trifft (Ergebnis in ERE)
ERE=''
ere() {
  local s=$1 i c
  ERE=''
  for ((i = 0; i < ${#s}; i++)); do
    c=${s:i:1}
    if [[ '.[]()*+?{}|^$\' == *"$c"* ]]; then ERE+="\\$c"; else ERE+=$c; fi
  done
}

# muster_gueltig <kennung> <muster> <grep-schalter…>: bricht ab, wenn grep das Muster nicht versteht
muster_gueltig() {
  local kennung=$1 muster=$2 rc=0
  shift 2
  LC_ALL=C grep -q "$@" -e "$muster" </dev/null || rc=$?
  ((rc < 2)) || abbruch "Prüfung „$kennung“: das Muster ist kein gültiger regulärer Ausdruck."
}

# Namen, die mitgeprüft werden: Pfade im Export, Ziele von Symlinks, Einträge in ZIP-Behältern
declare -a NAMEN_TEXT=() NAMEN_PFAD=() NAMEN_ZUSATZ=()
name_merken() {
  NAMEN_PFAD+=("$1")
  NAMEN_TEXT+=("$2")
  NAMEN_ZUSATZ+=("$3")
}

# dateiname_pruefen <pfad> <name> <zusatz> <fundtext>: Namen, die nie veröffentlicht werden (Notizen, Schlüssel,
# Zugangsdaten)
dateiname_pruefen() {
  case "$2" in
    GPT-*.md | prompt-*.md | .env* | *.pem | *.key | *.p12 | *.pfx | *.jks | *.keystore | *.kdbx | id_rsa* | id_dsa* | \
      id_ecdsa* | id_ed25519* | .netrc | .pgpass | .git-credentials | .htpasswd | .pypirc)
      fund dateiname "$1" "" "$4" "$3"
      ;;
  esac
}

# symlink_pruefen <datei> <pfad>: nur relative Ziele innerhalb des Exports, die es auch gibt
symlink_pruefen() {
  local datei=$1 rel=$2 ziel basis=''
  ziel=$(readlink -- "$datei") || {
    ungeprueft "$rel" "Symlink nicht lesbar"
    return 0
  }
  name_merken "$rel" "$ziel" " (Ziel des Symlinks)"
  if [[ $ziel == /* ]]; then
    fund symlink "$rel" "" "symlink auf ${ziel:0:100}"
    return 0
  fi
  if [[ $rel == */* ]]; then basis=${rel%/*}/; fi
  if ! normal_pfad "$basis$ziel"; then
    fund symlink "$rel" "" "symlink aus dem Export hinaus: ${ziel:0:100}"
  elif [[ ! -e $datei ]]; then
    fund symlink "$rel" "" "symlink ins Leere: ${ziel:0:100}"
  fi
}

# ── Inhalt des Exports gegen die erwartete Dateiliste ──
export_vergleichen() {
  local datei pfad fd pid rc
  local -A da=()
  exec {fd}< <(find "$ZIEL" -mindepth 1 \( -type f -o -type l \) -print0 || exit $?)
  pid=$!
  while IFS= read -r -d '' -u "$fd" datei; do
    pfad=${datei#"$ZIEL"/}
    da[$pfad]=1
    if [[ -z ${ERW_MODUS[$pfad]+x} ]]; then
      fund_eintragen abweichung "$pfad" "" "nicht erwartet"
      continue
    fi
    case ${ERW_MODUS[$pfad]} in
      120000) [[ -L $datei ]] || fund_eintragen abweichung "$pfad" "" "sollte ein Symlink sein" ;;
      100755) [[ ! -L $datei && -x $datei ]] || fund_eintragen abweichung "$pfad" "" "sollte eine ausführbare Datei sein" ;;
      *) [[ ! -L $datei && ! -x $datei ]] || fund_eintragen abweichung "$pfad" "" "sollte eine gewöhnliche Datei sein" ;;
    esac
  done
  exec {fd}<&-
  rc=0
  wait "$pid" || rc=$?
  ((rc == 0)) || ungeprueft "." "Dateiliste des Exports unvollständig (find endete mit Fehler $rc)"
  for pfad in "${!ERW_MODUS[@]}"; do
    [[ -n ${da[$pfad]:-} ]] || fund_eintragen abweichung "$pfad" "" "fehlt im Export"
  done
}

# ── Dateien: Namen, Symlinks, Größe, Binärdateien, gepackte Dateien und ZIP-Behälter ──
declare -a BINAER=() ZIPS=()
dateien_pruefen() {
  local datei rel groesse mb pflicht magie fd pid rc
  exec {fd}< <(find "$ZIEL" -mindepth 1 \( -type f -o -type l \) -print0 || exit $?)
  pid=$!
  while IFS= read -r -d '' -u "$fd" datei; do
    rel=${datei#"$ZIEL"/}
    name_merken "$rel" "$rel" ""
    dateiname_pruefen "$rel" "${rel##*/}" "" "dateiname"
    if [[ -L $datei ]]; then
      symlink_pruefen "$datei" "$rel"
    elif [[ ! -r $datei ]]; then
      ungeprueft "$rel" "nicht lesbar"
    fi
  done
  exec {fd}<&-
  rc=0
  wait "$pid" || rc=$?
  ((rc == 0)) || ungeprueft "." "Dateiliste unvollständig (find endete mit Fehler $rc)"

  exec {fd}< <(find "$ZIEL" -type f -size +"${MAX_BYTES}"c -print0 || exit $?)
  pid=$!
  while IFS= read -r -d '' -u "$fd" datei; do
    groesse=$(wc -c <"$datei")
    mb=$(((groesse + 524288) / 1048576))
    fund gross "${datei#"$ZIEL"/}" "" "gross ($mb MB)"
  done
  exec {fd}<&-
  rc=0
  wait "$pid" || rc=$?
  ((rc == 0)) || ungeprueft "." "Größenprüfung unvollständig (find endete mit Fehler $rc)"

  # Binärdateien: was grep -I nicht als Text liest. Darunter die Behälter, erkannt an den ersten Bytes.
  exec {fd}< <(cd -- "$ZIEL" || exit 2; LC_ALL=C grep -r -I -L --null -e '' . || exit $?)
  pid=$!
  while IFS= read -r -d '' -u "$fd" datei; do
    BINAER+=("$datei")
  done
  exec {fd}<&-
  rc=0
  wait "$pid" || rc=$?
  ((rc <= 1)) || ungeprueft "." "Suche nach Binärdateien endete mit Fehler $rc"
  for datei in "${BINAER[@]}"; do
    rel=${datei#./}
    magie=$(LC_ALL=C od -An -tx1 -N8 -- "$ZIEL/$rel") || {
      ungeprueft "$rel" "nicht lesbar"
      continue
    }
    magie=${magie//[[:space:]]/}
    case $magie in
      504b0506*) ;; # leerer ZIP-Behälter: nichts darin
      504b0304* | 504b0708*) ZIPS+=("$rel") ;;
      1f8b* | 425a68* | fd377a585a00* | 28b52ffd* | 377abcaf271c* | 526172211a07* | 4c5a4950* | 4d534346*)
        fund gepackt "$rel" "" "gepackt"
        ;;
    esac
  done
  local -a lesbar=()
  for rel in "${ZIPS[@]}"; do
    if zip_vorpruefen "$rel"; then lesbar+=("$rel"); fi
  done
  ZIPS=("${lesbar[@]}")

  for pflicht in README.md LICENSE-MIT LICENSE-APACHE formwerk/package.json AGENTS.md CONTRIBUTING.md SECURITY.md CODE_OF_CONDUCT.md skills/formwerk-mitmachen/WORKER.md skills/formwerk-plugins/SKILL.md formwerk/plugins/formwerk.d.ts .github/pull_request_template.md .coderabbit.yaml formwerk/NOTICE drittanbieter/DRITTANBIETER-RUST-NATIV.txt; do
    if [[ ! -f $ZIEL/$pflicht ]]; then fund pflicht "$pflicht" "" "fehlt"; fi
  done
}

# zip_vorpruefen <pfad>: Einträge lesen und ihre Namen merken, ausgepackte Größe prüfen. Rückgabe 1, wenn der Inhalt
# nicht geprüft werden kann (dann ist das schon als ungeprüft vermerkt).
zip_vorpruefen() {
  local rel=$1 fd pid rc eintrag zeile
  if ((!HAT_UNZIP)); then
    ungeprueft "$rel" "ZIP-Behälter, aber das Programm „unzip“ fehlt"
    return 1
  fi
  exec {fd}< <(unzip -Z1 "$ZIEL/$rel" 2>/dev/null || exit $?)
  pid=$!
  while IFS= read -r -u "$fd" eintrag; do
    name_merken "$rel" "$eintrag" " (Eintrag im ZIP)"
    dateiname_pruefen "$rel" "${eintrag##*/}" " (Eintrag im ZIP)" "dateiname ${eintrag:0:100}"
  done
  exec {fd}<&-
  rc=0
  wait "$pid" || rc=$?
  if ((rc != 0)); then
    ungeprueft "$rel" "ZIP-Verzeichnis nicht lesbar (unzip-Status $rc)"
    return 1
  fi
  # Summe der ausgepackten Größen laut ZIP-Verzeichnis: „N files, X bytes uncompressed, …“
  zeile=$(unzip -Zt "$ZIEL/$rel" 2>/dev/null) || zeile=''
  if [[ ! $zeile =~ ([0-9]+)\ bytes\ uncompressed ]]; then
    ungeprueft "$rel" "ausgepackte Größe des ZIP-Behälters nicht lesbar"
    return 1
  fi
  if ((BASH_REMATCH[1] > ZIP_MAX_BYTES)); then
    ungeprueft "$rel" "ausgepackt größer als $((ZIP_MAX_BYTES / 1048576)) MB – nicht geprüft"
    return 1
  fi
}

# zip_inhalt <zip> <grep-argumente…>: der ausgepackte Inhalt durch grep. Rückgabe wie grep; 3, wenn unzip scheitert
# (kaputt, verschlüsselt, mehr als ZIP_MAX_BYTES). Läuft als Prozesssubstitution und wertet die Rückgaben selbst aus,
# ohne set -e und die ERR-Falle.
zip_inhalt() {
  set +e +o pipefail
  trap - ERR
  local zip=$1
  shift
  unzip -p -P "$ZIP_KENNWORT" "$zip" 2>/dev/null | head -c "$((ZIP_MAX_BYTES + 1))" | LC_ALL=C grep -a "$@"
  local -a st=("${PIPESTATUS[@]}")
  ((st[0] == 0)) || exit 3
  exit "${st[2]}"
}

# ── Inhalte und Namen durchsuchen ──
# text_pruefen <kennung> <muster> <grep-schalter…>: Textdateien (-I lässt Binärdateien aus)
text_pruefen() {
  local kennung=$1 muster=$2 fd pid rc pfad rest
  shift 2
  exec {fd}< <(cd -- "$ZIEL" || exit 2; LC_ALL=C grep -r -I --null "$@" -e "$muster" . || exit $?)
  pid=$!
  while IFS= read -r -d '' -u "$fd" pfad && IFS= read -r -u "$fd" rest; do
    treffer "$kennung" "${pfad#./}" "${rest%%:*}" "${rest#*:}"
  done
  exec {fd}<&-
  rc=0
  wait "$pid" || rc=$?
  ((rc <= 1)) || ungeprueft "." "Suche „$kennung“ in Textdateien endete mit Fehler $rc"
}

# binaer_pruefen <kennung> <muster> <grep-schalter…>: Binärdateien als Text lesen (-a) – sonst bliebe etwa ein
# Heimatpfad in einer .wasm-Datei unentdeckt
binaer_pruefen() {
  local kennung=$1 muster=$2 fd pid rc pfad rest
  shift 2
  ((${#BINAER[@]} > 0)) || return 0
  exec {fd}< <(cd -- "$ZIEL" || exit 2; LC_ALL=C grep -a -H --null "$@" -e "$muster" -- "${BINAER[@]}" || exit $?)
  pid=$!
  while IFS= read -r -d '' -u "$fd" pfad && IFS= read -r -u "$fd" rest; do
    treffer "$kennung" "${pfad#./}" "" "${rest#*:}" " (binär)"
  done
  exec {fd}<&-
  rc=0
  wait "$pid" || rc=$?
  ((rc <= 1)) || ungeprueft "." "Suche „$kennung“ in Binärdateien endete mit Fehler $rc"
}

# zips_pruefen <kennung> <muster> <grep-schalter…>: ZIP-Behälter (3MF, .fwplugin …) – gepackt sieht grep nichts
zips_pruefen() {
  local kennung=$1 muster=$2 rel fd pid rc rest
  shift 2
  for rel in "${ZIPS[@]}"; do
    exec {fd}< <(zip_inhalt "$ZIEL/$rel" "$@" -e "$muster")
    pid=$!
    while IFS= read -r -u "$fd" rest; do
      treffer "$kennung" "$rel" "" "${rest#*:}" " (gepackter Inhalt)"
    done
    exec {fd}<&-
    rc=0
    wait "$pid" || rc=$?
    case $rc in
      0 | 1) ;;
      3) ungeprueft "$rel" "ZIP-Inhalt nicht vollständig lesbar (kaputt, verschlüsselt oder zu groß)" ;;
      *) ungeprueft "$rel" "Suche im ZIP-Inhalt endete mit Fehler $rc" ;;
    esac
  done
}

# namen_pruefen <kennung> <muster> <grep-schalter…>: Pfade, Symlink-Ziele und Einträge in ZIP-Behältern; ein privater
# Name steht oft nur im Dateinamen
namen_pruefen() {
  local kennung=$1 muster=$2 fd pid rc rest nr
  shift 2
  ((${#NAMEN_TEXT[@]} > 0)) || return 0
  exec {fd}< <(printf '%s\0' "${NAMEN_TEXT[@]}" | LC_ALL=C grep -z "$@" -e "$muster" || exit $?)
  pid=$!
  while IFS= read -r -d '' -u "$fd" rest; do
    nr=${rest%%:*}
    treffer "$kennung" "${NAMEN_PFAD[nr - 1]}" "" "${rest#*:}" "${NAMEN_ZUSATZ[nr - 1]}" "im Namen: "
  done
  exec {fd}<&-
  rc=0
  wait "$pid" || rc=$?
  ((rc <= 1)) || ungeprueft "." "Suche „$kennung“ in den Namen endete mit Fehler $rc"
}

# muster_pruefen <kennung> <grep-schalter oder ""> <muster> [<muster für Binärdateien und gepackte Inhalte>]:
# Textdateien, Binärdateien, ZIP-Inhalte und Namen
muster_pruefen() {
  local kennung=$1 schalter=$2 muster=$3 muster_b=${4:-$3}
  local -a opt=(-n -o -E)
  if [[ -n $schalter ]]; then opt+=("$schalter"); fi
  muster_gueltig "$kennung" "$muster" "${opt[@]}"
  muster_gueltig "$kennung" "$muster_b" "${opt[@]}"
  text_pruefen "$kennung" "$muster" "${opt[@]}"
  binaer_pruefen "$kennung" "$muster_b" "${opt[@]}"
  zips_pruefen "$kennung" "$muster_b" "${opt[@]}"
  namen_pruefen "$kennung" "$muster" "${opt[@]}"
}

# ── Verweise ins Leere ──
# Muster aus den ausgelassenen Pfaden: ein Name, der sonst nirgends im Export vorkommt (Ordner mit „/“, Dateien als
# ganzes Wort), sonst der volle Pfad. Ordnernamen ohne „/“ nur, wenn sie kein gewöhnliches Wort sind (Ziffer,
# Bindestrich …). Punktdateien wie .gitattributes bleiben außen vor: über sie spricht man auch allgemein.
LEER_MUSTER=''
leer_muster_bauen() {
  local eintrag pfad name
  local -a teile=()
  local -r ende='($|[^A-Za-z0-9_-])'
  for eintrag in "${IGN_OBEN[@]}"; do
    pfad=${eintrag%/}
    name=${pfad##*/}
    [[ $name != .* ]] || continue
    if [[ $eintrag == */ ]]; then
      if [[ $pfad == */* ]]; then
        ere "$pfad"
        teile+=("$ERE$ende")
      fi
      if [[ -z ${EXPORT_NAMEN[$name]:-} ]]; then
        ere "$name"
        teile+=("$ERE/")
        if [[ $name == *[!a-z]* ]]; then teile+=("$ERE$ende"); fi
      fi
    elif [[ -z ${EXPORT_NAMEN[$name]:-} ]]; then
      ere "$name"
      teile+=("$ERE$ende")
    elif [[ $pfad == */* ]]; then
      ere "$pfad"
      teile+=("$ERE$ende")
    fi
  done
  ((${#teile[@]} > 0)) || return 0
  local IFS='|'
  LEER_MUSTER="(^|[^A-Za-z0-9_.-])(${teile[*]})"
}

# Tote relative Links in Markdown: [Text](ziel) und [name]: ziel, aufgelöst ab der Datei („/…“ ab der Wurzel, wie
# auf GitHub). Adressen mit Schema (https:, mailto: …), reine Anker und Vorlagen zählen nicht.
links_pruefen() {
  local fd pid rc pfad rest zeile text ziel basis
  exec {fd}< <(cd -- "$ZIEL" || exit 2
    LC_ALL=C grep -r -I --null -n -o -E --include='*.md' \
      -e '\]\([^)[:space:]]+' -e '^[[:space:]]{0,3}\[[^]^][^]]*\]:[[:space:]]*[^[:space:]]+' . || exit $?)
  pid=$!
  while IFS= read -r -d '' -u "$fd" pfad && IFS= read -r -u "$fd" rest; do
    pfad=${pfad#./}
    zeile=${rest%%:*}
    text=${rest#*:}
    if [[ $text == ']('* ]]; then
      ziel=${text#](}
    else
      ziel=${text#*]:}
      ziel=${ziel#"${ziel%%[![:space:]]*}"}
    fi
    ziel=${ziel%%#*}
    ziel=${ziel%%\?*}
    ziel=${ziel//%20/ }
    if [[ -z $ziel || $ziel =~ ^[A-Za-z][A-Za-z0-9+.-]*: || $ziel == '<'* || $ziel == *[\{\$]* ]]; then continue; fi
    basis=''
    if [[ $ziel != /* && $pfad == */* ]]; then basis=${pfad%/*}/; fi
    if ! normal_pfad "$basis$ziel" || [[ -n $NORMAL && ! -e $ZIEL/$NORMAL ]]; then
      ziel=${ziel:0:100}
      fund leer "$pfad" "$zeile" "link ${ziel//[^[:print:]]/?}"
    fi
  done
  exec {fd}<&-
  rc=0
  wait "$pid" || rc=$?
  ((rc <= 1)) || ungeprueft "." "Suche nach Links in Markdown endete mit Fehler $rc"
}

bericht() {
  local kennung i pfad n gesamt
  local -A je_datei gezeigt
  for kennung in "${ORDNUNG[@]}"; do
    je_datei=()
    gezeigt=()
    gesamt=0
    for i in "${!F_KENNUNG[@]}"; do
      if [[ ${F_KENNUNG[i]} == "$kennung" ]]; then
        pfad=${F_PFAD[i]}
        gesamt=$((gesamt + 1))
        n=${je_datei[$pfad]:-0}
        je_datei[$pfad]=$((n + 1))
      fi
    done
    if ((gesamt == 0)); then continue; fi
    printf '\n[%s] %s – %d Fund(e) in %d Datei(en)\n' "$kennung" "${TITEL[$kennung]}" "$gesamt" "${#je_datei[@]}"
    for i in "${!F_KENNUNG[@]}"; do
      if [[ ${F_KENNUNG[i]} != "$kennung" ]]; then continue; fi
      pfad=${F_PFAD[i]}
      n=${gezeigt[$pfad]:-0}
      n=$((n + 1))
      gezeigt[$pfad]=$n
      if ((n <= BEISPIELE)); then
        if [[ -n ${F_ZEILE[i]} ]]; then
          printf '  %s:%s: %s\n' "$pfad" "${F_ZEILE[i]}" "${F_TEXT[i]}"
        else
          printf '  %s: %s\n' "$pfad" "${F_TEXT[i]}"
        fi
      elif ((n == BEISPIELE + 1)); then
        n=${je_datei[$pfad]}
        printf '  %s: … und %d weitere (alle: --alle)\n' "$pfad" "$((n - BEISPIELE))"
      fi
    done
  done
}

# ── 1. Exportieren ──
ausnahmen_laden
echo "Formwerk: Export für das öffentliche Repo"
printf '  Quelle:    %s  (%s = %s)\n' "$QUELLE" "$REF" "${COMMIT:0:12}"
printf '  Ziel:      %s\n' "$ZIEL"
if [[ -f $AUSNAHMEN_DATEI ]]; then
  printf '  Ausnahmen: %s (%d Einträge)\n' "$AUSNAHMEN_DATEI" "${#AUS_PFAD[@]}"
else
  printf '  Ausnahmen: keine Liste (%s fehlt)\n' "$AUSNAHMEN_DATEI"
fi
if [[ $REF != main ]]; then echo "  Hinweis:   exportiert wird „$REF“, nicht main."; fi
if [[ $(git -C "$QUELLE" rev-parse --verify --quiet HEAD 2>/dev/null || true) == "$COMMIT" ]] &&
  [[ -n $(git -C "$QUELLE" --no-optional-locks status --porcelain --untracked-files=no 2>/dev/null || true) ]]; then
  echo "  Hinweis:   Der Arbeitsbaum hat nicht committete Änderungen – sie sind nicht im Export."
fi
INFO_ATTRIBUTE=$(git -C "$QUELLE" rev-parse --git-path info/attributes)
[[ $INFO_ATTRIBUTE == /* ]] || INFO_ATTRIBUTE=$QUELLE/$INFO_ATTRIBUTE
if [[ -s $INFO_ATTRIBUTE ]]; then
  echo "  Hinweis:   $INFO_ATTRIBUTE wirkt mit (nicht im Repo) – export-ignore von dort zählt auch."
fi

erwartet_berechnen
# core.autocrlf=false: sonst schriebe eine entsprechende eigene Einstellung beim Auspacken andere Zeilenenden
git_quelle archive --format=tar "$COMMIT" | tar -x -f - -C "$ZIEL"
ANZAHL=$(find "$ZIEL" -mindepth 1 \( -type f -o -type l \) | wc -l)
printf '  Export:    %d Dateien\n' "$ANZAHL"
((ANZAHL > 0)) || abbruch "Der Export ist leer."
if ((${#IGN_OBEN[@]} > 0)); then
  AUSGELASSEN=0
  LISTE=''
  for eintrag in "${IGN_OBEN[@]}"; do
    AUSGELASSEN=$((AUSGELASSEN + ${IGN_ANZAHL[$eintrag]}))
    if [[ $eintrag == */ ]]; then LISTE+=", $eintrag (${IGN_ANZAHL[$eintrag]})"; else LISTE+=", $eintrag"; fi
  done
  printf '  Ausgelassen (export-ignore): %d Dateien – %s\n' "$AUSGELASSEN" "${LISTE#, }"
fi
for eintrag in "${UNTERMODULE[@]}"; do
  echo "  Hinweis:   Untermodul $eintrag kommt nicht mit (git archive packt es nicht ein)."
done

# ── 2. Prüfen ──
echo "Prüfe …"
export_vergleichen
dateien_pruefen
muster_pruefen zugang "" "$ZUGANG_MUSTER"
muster_pruefen zugang "-i" "$ZUGANG_MUSTER_ZUWEISUNG"
muster_pruefen mail "" "$MAIL_MUSTER" "$MAIL_MUSTER_BINAER"
muster_pruefen heimatpfad "" "$HEIMAT_MUSTER"
muster_pruefen platzhalter "-w" "$PLATZHALTER_MUSTER"
muster_pruefen privat-repo "-i" "$PRIVAT_REPO_MUSTER"
muster_pruefen ip "" "$IP_MUSTER"
muster_pruefen schrift "-i" "$SCHRIFT_MUSTER"
if [[ -n ${FW_OEFFENTLICH_VERBOTEN:-} ]]; then
  muster_gueltig verboten "$FW_OEFFENTLICH_VERBOTEN" -E -i
  rc=0
  [[ "" =~ $FW_OEFFENTLICH_VERBOTEN ]] || rc=$?
  ((rc != 0)) || abbruch "FW_OEFFENTLICH_VERBOTEN trifft schon leeren Text – so fände es überall etwas (leere Alternative?)."
  muster_pruefen verboten "-i" "$FW_OEFFENTLICH_VERBOTEN"
fi
leer_muster_bauen
if [[ -n $LEER_MUSTER ]]; then
  muster_gueltig leer "$LEER_MUSTER" -n -o -E
  text_pruefen leer "$LEER_MUSTER" -n -o -E
fi
links_pruefen

if ((${#AUS_PFAD[@]} > 0)); then
  printf '  Ausnahmen: %d Fund(e) übergangen\n' "$UEBERGANGEN"
  for i in "${!AUS_PFAD[@]}"; do
    if ((AUS_TREFFER[i] == 0)); then
      printf '  Hinweis:   Ausnahme in Zeile %s (%s) trifft nichts mehr – bitte streichen.\n' "${AUS_ZEILE[i]}" "${AUS_PFAD[i]}"
    fi
  done
fi

if ((${#F_KENNUNG[@]} > 0)); then
  bericht
  cat <<ENDE

NICHT veröffentlichbar: ${#F_KENNUNG[@]} Fund(e). Es wurde kein Repo angelegt.
Was tun: die Stellen im Quell-Repo beheben, committen und neu exportieren – geprüft wird der Commit, nicht der
Arbeitsbaum. Ist ein Fund in Ordnung (Testdaten, fremder Lizenztext), eine Zeile „Pfad:Muster“ in
scripts/oeffentlich-ausnahmen.txt eintragen; für [ungeprueft] und [abweichung] gibt es keine Ausnahme.
Der geprüfte Export liegt noch in $ZIEL – für den nächsten Lauf ein neues Verzeichnis nehmen.
ENDE
  exit 1
fi
echo "Keine Funde."

if ((NUR_PRUEFEN)); then
  echo "Nur geprüft – kein Repo angelegt. Der Export liegt in $ZIEL."
  exit 0
fi

# ── 3. Repo mit einem Commit anlegen ──
VERSION=$(sed -n '/^[[:space:]]*"version"[[:space:]]*:/{s/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p;q;}' "$ZIEL/formwerk/package.json")
[[ $VERSION =~ ^[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.+-]+)?$ ]] || abbruch "Die Version in formwerk/package.json ist nicht lesbar („$VERSION“)."

# git im Ziel: ohne die eigene und die systemweite Konfiguration und Attributdatei – keine fremden Hooks,
# Ignorier-Listen, Signaturen, Filter
git_ziel() {
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$ZIEL" \
    -c init.defaultBranch=main -c core.hooksPath=/dev/null -c commit.gpgsign=false -c core.autocrlf=false \
    -c core.attributesFile=/dev/null "$@"
}

git_ziel init --quiet
git_ziel symbolic-ref HEAD refs/heads/main
[[ $(git_ziel rev-parse --show-toplevel) == "$ZIEL" ]] || abbruch "git arbeitet nicht im Zielverzeichnis. Bitte $ZIEL verwerfen."
# --force: auch Dateien, auf die eine .gitignore passt, gehören zum Stand (sie waren in der Quelle versioniert)
git_ziel add --all --force -- .
GIT_AUTHOR_NAME=$NAME GIT_AUTHOR_EMAIL=$MAIL GIT_COMMITTER_NAME=$NAME GIT_COMMITTER_EMAIL=$MAIL \
  git_ziel commit --quiet --no-verify -m "Formwerk $VERSION"

# Nachprüfen, was wirklich entstanden ist
SOLL=$(printf '%s\n%s\n%s\n%s\nFormwerk %s' "$NAME" "$MAIL" "$NAME" "$MAIL" "$VERSION")
IST=$(git_ziel log -1 --format='%an%n%ae%n%cn%n%ce%n%B')
[[ $IST == "$SOLL" ]] || abbruch "Der Commit sieht anders aus als erwartet (Autor, Committer oder Nachricht). Bitte $ZIEL verwerfen."
[[ $(git_ziel rev-list --count HEAD) == 1 ]] || abbruch "Im Ziel liegt mehr als ein Commit. Bitte $ZIEL verwerfen."
[[ $(git_ziel symbolic-ref --short HEAD) == main ]] || abbruch "Der Branch heißt nicht main. Bitte $ZIEL verwerfen."
[[ -z $(git_ziel status --porcelain --ignored) ]] || abbruch "Nicht alle Dateien sind im Commit. Bitte $ZIEL verwerfen."
[[ -z $(git_ziel remote) ]] || abbruch "Im Ziel ist ein Remote eingetragen. Bitte $ZIEL verwerfen."

# Der Start-Commit muss genau den erwarteten Stand enthalten: dieselben Pfade, Arten und Inhalte (Blob-Ids). Nur
# Dateien mit export-subst dürfen im Inhalt abweichen – dort setzt git archive Werte ein.
declare -A IST_MODUS=() IST_OID=()
declare -a ABWEICHUNG=()
exec {fd}< <(git_ziel ls-tree -r -z HEAD || exit $?)
pid=$!
while IFS= read -r -d '' -u "$fd" eintrag; do
  meta=${eintrag%%$'\t'*}
  pfad=${eintrag#*$'\t'}
  rest=${meta#* }
  IST_MODUS[$pfad]=${meta%% *}
  IST_OID[$pfad]=${rest#* }
done
exec {fd}<&-
rc=0
wait "$pid" || rc=$?
((rc == 0)) || abbruch "git ls-tree im Ziel ging nicht (Fehler $rc). Bitte $ZIEL verwerfen."
for pfad in "${!ERW_MODUS[@]}"; do
  if [[ -z ${IST_MODUS[$pfad]+x} ]]; then
    ABWEICHUNG+=("fehlt im Commit: $pfad")
  elif [[ ${IST_MODUS[$pfad]} != "${ERW_MODUS[$pfad]}" ]]; then
    ABWEICHUNG+=("Art ${IST_MODUS[$pfad]} statt ${ERW_MODUS[$pfad]}: $pfad")
  elif [[ -z ${ERW_SUBST[$pfad]:-} && ${IST_OID[$pfad]} != "${ERW_OID[$pfad]}" ]]; then
    ABWEICHUNG+=("anderer Inhalt: $pfad")
  fi
done
for pfad in "${!IST_MODUS[@]}"; do
  [[ -n ${ERW_MODUS[$pfad]+x} ]] || ABWEICHUNG+=("nicht erwartet: $pfad")
done
if ((${#ABWEICHUNG[@]} > 0)); then
  echo
  echo "Der Start-Commit weicht vom erwarteten Stand ab (${#ABWEICHUNG[@]} Pfade):"
  printf '  %s\n' "${ABWEICHUNG[@]:0:20}"
  echo "Abbruch: Bitte $ZIEL verwerfen und die Ursache suchen (Attribute wie eol/filter in einer .gitattributes?)." >&2
  exit 1
fi
BAUM_QUELLE=$(git_quelle rev-parse "${COMMIT}^{tree}")
BAUM_ZIEL=$(git_ziel rev-parse 'HEAD^{tree}')
if [[ $BAUM_QUELLE == "$BAUM_ZIEL" ]]; then
  INHALT="gleich mit $REF (Baum ${BAUM_ZIEL:0:12})"
else
  INHALT="wie erwartet: $REF ohne die ${#IGN_OBEN[@]} Einträge mit export-ignore (${#ERW_MODUS[@]} Dateien, Baum ${BAUM_ZIEL:0:12})"
fi

cat <<ENDE

Fertig. In $ZIEL liegt ein Repo mit Branch main und genau einem Commit:
  $(git_ziel log -1 --format='%h  %s  (%an <%ae>)')
  Inhalt: $INHALT
Gepusht wurde nichts, ein Remote gibt es nicht.

Nächste Schritte – nur mit dem Go des Maintainers, das Skript macht keinen davon:
  1. Ansehen:  git -C "$ZIEL" log --format=fuller && git -C "$ZIEL" ls-files | less
  2. Neues Repo privat anlegen und den Start-Commit pushen:
       gh repo create $OEFFENTLICHES_REPO --private --source "$ZIEL" --remote origin --push
  3. Dort Labels, Einstellungen, ersten CI-Lauf und Branch-Schutz einrichten und ein Release mit den Paketen anlegen
     (README.md und SECURITY.md verweisen darauf) – erst danach öffentlich schalten.
ENDE
