# Fahrplan / Roadmap

Ehrlich vorweg: Formwerk wird **zuerst für Linux** gebaut und geprüft. Alles andere ist Hilfe-Gesucht-Gebiet.
Was in einer Version schon drin ist, steht im [CHANGELOG](CHANGELOG.md).

_English: Formwerk is Linux-first. This page lists what works today, what is in progress, where help is wanted and the
known limits. The project and its UI are German; issues in English are welcome._

## Geht heute

- Direktmodellieren auf echten Körpern (OpenCascade), Skizzen mit Bedingungen, Normteile, Booleans, Rundung, Fase, Schale.
- Parametrische Erzeuger als Plugins (Gehäuse, Gridfinity, Stapelboxen, Lochwand, Deko, Vase, Drehknopf …).
- Netz-Werkstatt: STL prüfen, zerlegen, STL → Körper.
- Import und Export: 3MF (auch als Projektformat), STL, STEP, OBJ, DXF, SVG u. a.
- Fernsteuerung mit `formwerk-cli` und MCP-Server ([docs/fernsteuerung.md](docs/fernsteuerung.md)).
- Pakete für Linux: AppImage, pacman-Paket und das Setup `Formwerk-Setup-<version>.run`.

## In Arbeit / geplant für 1.3

- **Update-Hinweis über GitHub-Releases:** Die App meldet selbst, wenn eine neue Version erschienen ist.
- **Release-Workflow in GitHub Actions:** Pakete werden bei einem Versions-Tag automatisch gebaut und an das Release gehängt.
- Weiteres wird als Issue mit dem Label `wunsch` gesammelt.

## Hilfe gesucht

Hier ist jede Hilfe willkommen (siehe [CONTRIBUTING.md](CONTRIBUTING.md); vorher bitte im Issue absprechen):

- **Windows-Paket:** `npm run paket:win` ist vorbereitet, aber nicht erprobt. Gebraucht: Test auf echtem Windows,
  Fehlerberichte, Anpassungen (Pfade, Abschottung des Rechenkerns, Fernsteuerung).
- **Englische Oberfläche:** Oberfläche, Hilfe und Bezeichner sind deutsch. Gebraucht: ein Konzept für Übersetzungen und
  eine erste englische Fassung der Texte.
- **macOS:** bisher weder gebaut noch getestet.
- Fehlerberichte mit Schritten zum Nachstellen und Tests, die einen Fehler festnageln.

## Bekannte Grenzen

- Linux zuerst: Entwickelt und getestet wird unter Linux (CI: Ubuntu 24.04). Windows und macOS sind nicht erprobt.
- Die Abschottung des Rechenkerns für fremde Dateien gibt es nur unter Linux.
- Das Windows-Setup wäre nicht signiert (SmartScreen würde warnen).
- Update-Hinweise gibt es bis 1.3 nur über einen selbst gewählten Ordner, nicht über GitHub.
- Bedienung und Handbücher sind deutsch.
