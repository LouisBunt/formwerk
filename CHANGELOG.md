# Änderungsverlauf / Changelog

Kurz je Version. Die ausführlichen Beschreibungen stehen in [formwerk/LIESMICH.md](formwerk/LIESMICH.md), je Version
unter „Neu in …“. Fertige Pakete: [Releases](https://github.com/LouisBunt/formwerk/releases).

_English: one short entry per version. Details (in German) are in the “Neu in …” sections of
[formwerk/LIESMICH.md](formwerk/LIESMICH.md)._

## 1.2.0

Schwerpunkte: **Plugins**, **Robustheit** und **leichterer Einstieg**.
Ausführlich: [Plugins](formwerk/LIESMICH.md#neu-in-12--plugins),
[Robust gegen Abstürze und Datenverlust](formwerk/LIESMICH.md#neu-in-12--robust-gegen-abstürze-und-datenverlust),
[Leichter anfangen](formwerk/LIESMICH.md#neu-in-12--leichter-anfangen),
[Nachlese](formwerk/LIESMICH.md#neu-in-12--nachlese).

- **Plugins:** Erzeuger kommen als abgeschottete Plugins (Einstellungen → Plugins; eigene als `.fwplugin` teilen).
  Mitgeliefert: Vase, Gridfinity, Drehknopf und neu Deko, Stapelboxen, Lochwand. Anleitung: [docs/plugins.md](docs/plugins.md).
- **Robust:** Speichern übersteht Absturz und Stromausfall; fällt die Berechnung aus, arbeitest du weiter
  (Neustart, letzte Sicherung, eingebauter Rechner). Boolesche Ergebnisse, Rundung und Fase werden geprüft;
  der Rechenkern für fremde Dateien läuft abgeschottet (Linux).
- **Leichter anfangen:** „Ich bin neu / Ich kenne CAD“ beim ersten Start, Übung „Dein erstes Teil“, Loch-Werkzeug,
  Knopf „Für den Slicer speichern“, Alltagssprache auf dem Anfängerweg.
- **Nachlese:** mehrere Maße in einem Feld („40 20“), gelochte Mäntel rund zehnmal schneller, STL-Zerleger vereint
  sich durchdringende Schalen selbst.
- **Geändert:** Updates sucht Formwerk nur in einem Ordner, den du selbst wählst.

## 1.1.1

Fehlerkorrekturen (Nachlese zu 1.1): Speichern scheitert nicht mehr an Maßen ohne Bezug, Stab-Wand und Längsfugen im
STL-Zerleger, Netze weit vom Ursprung werden umgewandelt.
Siehe [Neu in 1.1](formwerk/LIESMICH.md#neu-in-11--große-baugruppen) und den Abschnitt „Nachlese“ oben.

## 1.1.0

Ausführlich: [Große Baugruppen](formwerk/LIESMICH.md#neu-in-11--große-baugruppen),
[Kollisionen prüfen](formwerk/LIESMICH.md#neu-in-11--kollisionen-prüfen),
[STL-Zerleger](formwerk/LIESMICH.md#neu-in-11--stl-zerleger-ø-stufen-mittelebene-versetzte-fugen-stab),
[Stabilitäts-Durchgang](formwerk/LIESMICH.md#neu-in-11--stabilitäts-durchgang-vor-dem-release).

- Große Baugruppen, Kollisionsprüfung, STL-Zerleger mit Ø-Stufen, Mittelebene, versetzten Fugen und Stab,
  STL → Körper mit Kegeln und Tori, Messen, Prüfung gegen Referenzteile.

## 1.0.0

Ausführlich: [Hilfe, Tooltips, Einführung](formwerk/LIESMICH.md#neu-in-10--hilfe-tooltips-einführung),
[Feinschliff, Themen, Kleinkram](formwerk/LIESMICH.md#neu-in-10--feinschliff-themen-kleinkram).

- Erste stabile Version: Hilfe-Fenster, Tooltips und Einführung, frei anordnbare Panels, Themen, Setup-Installer
  (`Formwerk-Setup-<version>.run`), Projekt per Doppelklick öffnen, Lizenzübersicht.

## 0.x – Vorgeschichte

Von 0.4 bis 0.96 wuchs Formwerk vom Fundament (0.4–0.6) über Werkzeugkasten, Präzision und Direktes Anfassen
(0.8.x), Skizzen mit Bedingungen (0.9) und Netz-Werkstatt (0.95) bis zu „STL → echter Körper“ (0.96). Jede Stufe steht
unter „Neu in 0.…“ in [formwerk/LIESMICH.md](formwerk/LIESMICH.md).
