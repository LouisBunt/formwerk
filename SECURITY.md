# Sicherheit

_English: please report vulnerabilities privately via GitHub's “Report a vulnerability” (Security tab), never in a
public issue. Only the latest release is supported._

## Unterstützte Versionen

Formwerk ist jung; Sicherheitskorrekturen gibt es nur für die **neueste Version**. Bitte vor einer Meldung auf die
neueste Version aktualisieren und prüfen, ob das Problem auf `main` noch besteht.

| Version | Unterstützt |
| --- | --- |
| neueste Version | ✅ |
| ältere Versionen | ❌ |

## Eine Lücke melden

Bitte **kein öffentliches Issue**. Melde sie privat über GitHub: im Repository unter **Security** →
**Report a vulnerability** (`https://github.com/LouisBunt/formwerk/security/advisories/new`).

Bitte angeben: was du gefunden hast, die Schritte zum Nachstellen (Projektdatei, Befehlsfolge, CLI- oder MCP-Aufruf),
Version und Betriebssystem, und was ein Angreifer damit gewinnt. Du bekommst so bald wie möglich eine Rückmeldung,
wirst im Advisory auf dem Laufenden gehalten und beim Fix genannt, wenn du das möchtest.

## Was als Sicherheitslücke zählt

Wenn jemand etwas bekommt, was er nicht haben sollte, ohne schon Zugriff auf deinen Rechner oder dein Konto zu haben,
zum Beispiel:

- eine fremde Projekt-, STL-, STEP-, 3MF- oder SVG-Datei führt beim Öffnen Code aus oder liest bzw. überschreibt
  Dateien, die sie nichts angehen
- eine Webseite oder ein anderer Rechner erreicht oder steuert Formwerk (die Fernsteuerung ist ein Unix-Socket nur für
  dich, Rechte 0600, ohne Netzwerk-Port)
- der Renderer kommt aus seiner Sandbox (Electron: contextIsolation, sandbox, kein Node im Renderer)
- ein Update, das Setup oder ein Paket lässt sich unterwegs verändern (der Updater prüft gegen `SHA256SUMS`), oder
  das Setup bzw. der Updater lässt sich zu Root-Rechten missbrauchen (`pkexec`)
- ein Agent kommt über MCP an einer Abfrage vorbei, die versprochen hat, erst zu fragen

## Was ein normaler Fehler ist

Bitte als [Issue](https://github.com/LouisBunt/formwerk/issues/new/choose) melden:

- alles, was ein Programm voraussetzt, das schon unter deinem Benutzer läuft – es kann ohnehin, was du kannst
  (z. B. den Fern-Socket benutzen)
- Abstürze, Hänger, hoher Speicher- oder CPU-Verbrauch ohne einen der Punkte oben
- Probleme, die nur in einer absichtlich ungewöhnlichen Einrichtung auftreten

## Bevor du meldest

- **Nachstellen.** Mit der neuesten Version ausprobieren. Hast du nur den Code gelesen, sag es dazu.
- **Selbst prüfen.** Hat ein Scanner oder ein KI-Agent es gefunden, lies den Code und bestätige es vorher; solche
  Werkzeuge überschätzen ihre Funde oft.
- **Gewinn benennen.** Was braucht ein Angreifer, und was bekommt er? Die Einstufung legen die Maintainer fest.
