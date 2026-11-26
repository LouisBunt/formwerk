<!-- Titel: welcher Teil von Formwerk sich ändert und was Nutzer jetzt sehen oder können – verständlich ohne Chat, Issue oder Code. -->

## Änderung

Worum geht es, in einfachen Worten: was es tut und für wen. Dann das Problem und das neue Verhalten.
Issue: Fixes #

<!-- „Fixes“ bleibt englisch, auch in einem deutschen Text: Nur so schließt GitHub das Issue beim Merge. -->

Ändert eine Vorgabe: nein

<!-- Pflichtzeile. „nein“ ersetzen, wenn sich etwas ändert, das Nutzer ohne eigenes Zutun bekommen (Standardwert,
Taste, Einstellung, was ein Befehl normalerweise tut, was ein gespeichertes Projekt ergibt):
Ändert eine Vorgabe: ja – <was>, das alte Verhalten bleibt über <Einstellung> -->

## Geprüft

Was hast du laufen lassen, mit welchem Ergebnis? Bei Geometrie Soll- und Istwerte (Volumen, Hülle).

- [ ] `npm run typecheck`
- [ ] `npm run test:ci`, der ganze Lauf – Schlusszeile: …
- [ ] die betroffene E2E-Spec (`npm run e2e -- e2e/<x>.spec.ts`), wenn sich Oberfläche oder Abläufe ändern – die ganze Reihe läuft in der CI
- [ ] mit nativem Kern (`npm run test:alle`) – falls gebaut

Schon ohne diese Änderung rot: keine

<!-- Pflichtzeile. Grün sein muss alles außer Stufen, die auch ohne diese Änderung rot sind. Dann „keine“ ersetzen,
je Stufe mit Name und Gegenprobe auf main (Befehl, Ergebnis), zum Beispiel:
Schon ohne diese Änderung rot: installer-test – auf main mit `npm run test:ci -- --nur=installer` ebenso rot -->

## Screenshots oder Video (bei Sichtbarem)

Bild oder kurzes Video hier im PR-Text, selbst aufgenommen an einem kleinen Beispiel, möglichst vorher/nachher.
Eine Datei im Diff zählt nicht. Ohne sichtbare Änderung: weglassen.

## Hinweise

- Geschützte Bereiche (`formwerk/src/loeser/`, `drittanbieter/skizzenloeser/`, `native/`, `formwerk/src/kern2/protokoll.ts`): abgesprochen in …
- Mit KI-Agent erstellt? Was hast du selbst geprüft?
