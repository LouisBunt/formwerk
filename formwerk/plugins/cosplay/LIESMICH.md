# Cosplay

„Cosplay-Gliederpuppe“ baut eine Figur aus deinen Körpermaßen. Kopf, Hals, Rumpf, Schulteransätze,
Arme, Hände, Beine, Füße und Kugelgelenke sind eigene Teile. Blende einzelne Teile in der Teileliste aus.
Die Figur steht auf dem Boden, vorne ist −Y und links an der Figur +X. Die Startstellung ist eine A-Pose.

Miss Körpergröße, Brust-, Taillen-, Hüft- und Kopfumfang, Schulterbreite, Armlänge von Schulter bis
Handgelenk und Schritthöhe vom Boden bis zum Schritt. Alle Längen sind in mm. Bei den neun Zusatzmaßen
bedeutet 0 „schätzen“. Sie gelten in beiden Vorlagen gleich. Die Schätzungen sind eine grobe Orientierung;
miss besonders die später von einer Rüstung bedeckten Stellen nach.

„Cosplay-Rüstungsschale“ nimmt dieselben Körpermaße. Wähle den Körperbereich, Abstand zur Haut und
Wand. Beginn und Ende sind Prozent der Bereichslänge (bei Armen und Beinen ab dem oberen Gelenk).
Brust/Rücken umfassen den oberen Rumpf, Bauch den mittleren Rumpf. Brust und Bauch liegen vorne,
Rücken hinten. Arm-/Beinschalen und Helm können hinten offen sein. Der Helm ist oben geschlossen,
die übrigen Schalen sind oben und unten offen. „Hinten offen“ wirkt bei Brust/Rücken/Bauch nicht.

Die Formen entstehen als glatte anatomische Spline-Lofts (mit rundem Drehkörper als Rückfall für ältere Kerne).
Abstand und Wand sind radiale Zugaben; an schrägen Stellen ist der senkrechte Abstand kleiner. Die Vorlage ersetzt
keine Passprobe am Körper.

„Cosplay-Schattenrüstung“ baut eine 14-teilige dunkle Plattenrüstung (Kronenhelm, Runen-Brustharnisch, Rückenpanzer,
Stachel-Schulterplatten, Runengürtel, Hüftplatten, Stulpen-Armschienen, Oberschenkelplatten und Kniekachel-Beinschienen)
direkt aus denselben Körpermaßen und Gelenkwinkeln. Über „Auslage“ schaltest du zwischen „An der Figur“ (exakt auf der
Gliederpuppe) und „Auf dem Druckbett“ (flache Kanten auf Z = 0, Stacheln nach oben) um; „Stachel- und Kronenhöhe (%)“
und „Runengravur“ steuern Zacken und Verzierungen.

„In Druckstücke teilen“ schneidet zu große Schalen an waagrechten und radialen Ebenen. Jede Kante
eines Druckstücks bleibt innerhalb der eingestellten Größe, jedes Stück liegt auf Z=0. Die Schnittseiten
tragen außen verstärkte Lager mit passenden Löchern: 3,2 mm Durchmesser, je Seite 6 mm tief.
Verbinde sie mit 12 mm langen Stiften passenden Durchmessers, z. B. aus Holz oder Filament; dünnes
Filament braucht Spielausgleich/Klebstoff. Zum Drucken Stützen vorsehen. Zuerst eine kleine Passprobe bauen.
Die Figur selbst ist eine Anpassungshilfe und wird nicht als druckbares Teil ausgewiesen.

## Maßprofil „Louis“ oder „Olli“: ganze Figur speichern und abrufen

Ein Maßprofil ist ein Rezept (Anleitung: [Rezepte](../../../docs/fernsteuerung.md#rezepte)): Es hält die Maße als
benannte Zahlen und baut die ganze Figur mit allen 29 Teilen neu, sobald du ein Maß änderst. Ein Rezept darf bis zu
64 Ergebnisse haben, die Figur passt also hinein. Das Plugin selbst schreibt keine Dateien.

Anlegen, über die Fernsteuerung (`rezept.anlegen`):

1. Name „Louis“, dazu die Maße als Parameter, etwa `koerpergroesse` (1750), `brustumfang` und weitere; alle
   Körpermaß-Schlüssel des Plugins sind möglich (bis 30 Parameter).
2. Ein Schritt `{"erzeuger": {"art": "cosplay--figur", "als": "$figur", "parameter": {"koerpergroesse": "${koerpergroesse}", ...}}}`.
   Jedes Maß steht als Ausdruck im Schritt, nicht als feste Zahl.
3. `ergebnis`: für jedes der 29 Teile ein Alias mit seiner Rolle, `"$figur.kopf"`, `"$figur.unterarm-links"` und so weiter.
   Die Rollen stehen im Bauplan der Figur (`teile[].rolle`).

Abrufen:

- `rezept.ablegen {"id":"Louis"}` legt das Profil ins Regal (für alle Projekte); `rezept.regal {}` zeigt es.
- In einem neuen Projekt: `rezept.anlegen {"aus":"regal:<id>"}` baut die Figur mit den gespeicherten Maßen.
- Maße ändern: Teil wählen und Umschalt+E, oder `rezept.setzen {"id":"<Teil>","parameter":{"koerpergroesse":1850}}`.
  Das ganze Profil baut sich neu. Erneutes Ablegen mit `ueberschreiben:true` aktualisiert das Regal.
- Für Olli: ein zweites Rezept „Olli“ mit seinen Maßen anlegen und ablegen.
- Auch eine einzelne Rüstungsschale lässt sich so speichern: Schritt `cosplay--schale`, `teilen:false` und nur ein Ergebnis.

Ein eigener Profilknopf im Plugin-Dialog fehlt noch.

Die Proportionen orientieren sich an Winters „Biomechanics and Motor Control of Human Movement“
(4. Auflage, Abb. 4.1) und dem NASA „Anthropometric Source Book“. Umfangschätzungen und ovale
Breite/Tiefe-Verhältnisse sind ausdrücklich Modellannahmen; Quellen und Zahlen stehen im Kopf von `plugin.js`.
