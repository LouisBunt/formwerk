# Live-Modus

Arbeitest du im **Fenster des Nutzers** (Standard), sieht er zu: ein violetter Zeiger „Claude“ fährt zum Werkzeug (oder zur
Suche), zeigt die Teile, tippt die Zahlen in die Felder – dann läuft der Befehl. Unten erscheint die Leiste „Claude
arbeitet: …“ mit Pause/Weiter, Stopp, Tempo und der Liste deiner Schritte (jeder mit ↶ „bis hier zurück“). Du musst
dafür nichts tun – außer den Auftrag zu benennen.

- **Auftrag:** `formwerk_live {auftrag: "Handyhalter 78 mm"}` zu Beginn, `{fertig: true}` am Ende (der Nutzer sieht
  „Alles zurück“). `notiz` (≤ 120 Zeichen) an formwerk_befehl, formwerk_stapel (auch je Schritt), formwerk_objekt und
  formwerk_erzeuger erscheint unter dem Schritt.
- **Tempo/Zeiger/Kamera** (`tempo`, `zeiger`, `kameraFolgen`) nur auf Wunsch des Nutzers – was er in der Leiste selbst
  gewählt hat, ändert dein Aufruf nicht (`ignoriert` im Ergebnis). Das Vorspiel kostet höchstens 2,5 s je Aufruf
  (Stapel ≤ 8 s), die Antwort wartet ehrlich darauf.
- **Der Nutzer hat Vorrang:** Ein Klick oder eine Taste von ihm, während Claude etwas vorspielt oder wartet, hält dich an
  („Pausiert – du bist dran“) – bis er „Weiter“ drückt, auch ohne Änderung. Ein ändernder Aufruf wartet dann bis zu
  30 s, sonst Fehler `pausiert`: `formwerk_warten {bis: "weiter"}`, danach wiederholen. Hat er inzwischen etwas
  geändert, nennt das Ergebnis es unter `warnungen` (auch im Fehler) – Bezüge prüfen. Esc bricht ab: der Nutzer übernimmt,
  ein Stapel bleibt, so weit er kam (`zurueckgesetzt: false`).
- **Stopp:** Der laufende Aufruf endet mit `gestoppt` – ein Stapel oder Rezept ist dann ganz zurückgesetzt. Danach lehnt
  jeder ändernde Aufruf mit `gestoppt` ab (auch `app.beenden`); lesen geht immer, eine Aufnahme lässt sich mit
  `rezept.beenden {verwerfen: true}` verwerfen. Nicht weitermachen, erst den Nutzer fragen. `formwerk_live {freigeben: true}` fragt ihn in Formwerk selbst („Claude möchte weitermachen –
  erlauben?“ in der Leiste, bis 2 min); Nein oder keine Antwort: weiter `gestoppt`. Oder er drückt „Claude darf weiter“.
- **Unsichtbar** (`formwerk_app {unsichtbar: true}`): der Nutzer sieht nichts, Zeiger und Leiste fehlen, jedes ändernde Ergebnis
  trägt „⧉ unsichtbar“. Das Ergebnis zeigst du mit `formwerk_projekt {aktion: "uebergeben"}`: der Nutzer wählt in seiner
  Leiste (oder im Chat) „In meine Szene einfügen“, „Als eigenes Projekt öffnen“ oder „Später“. `danach: "fenster"` beendet die
  unsichtbare Instanz. Ungespeichertes landet beim Sitzungsende unter ~/.local/state/formwerk/unsichtbar-sicherung/.
