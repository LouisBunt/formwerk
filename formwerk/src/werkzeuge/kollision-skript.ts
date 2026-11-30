// Skript-Hilfe für „messen.kollisionen“ (Kollisionen prüfen, 1.1) – rein, ohne Oberfläche (skript.ts hängt sie an den
// Befehl). Die Beispiele laufen in scripts/fern-befehl-test.ts gegen den echten Kern: zwei Würfel 10 × 10 × 10, der
// zweite 0,3 mm daneben (Abstand 0,3 < Mindestabstand 0,5 → „1 zu nah“) bzw. 2 mm hinein (→ „1 Kollision“).
import type { SkriptHilfe } from "../fern/protokoll.ts";
import { tr } from "../sprache/sprache.ts";

const wuerfel = (ecke: string) => ({ id: "koerper.quader", antworten: [ecke, "10 10", "10"], auswaehlen: false });

export const KOLLISION_SKRIPT: SkriptHilfe = {
  vorher: tr("Ohne Auswahl prüft der Befehl alles gegen alles; zwei und mehr gewählte Teile untereinander, eins gegen den Rest (umfang=alle|auswahl|rest ändert das)"),
  ablauf: [
    "Optional mindestabstand=<mm> (Standard 0 = nur Kollisionen), toleranz=<mm> (Berührtoleranz, Standard 0,01), umfang=alle|auswahl|rest, Schalter exakt=ja|nein, gruppenAuslassen, gesperrteAuslassen, ausgeblendete – dann „fertig“",
    tr("Ergebnis in meldung („2 Kollisionen, 1 zu nah · 12 Teile, 30 nahe Paare · …“) und in daten (befunde mit a, b, art, abstand, volumen); per Fern endet der Befehl dort – nichts wird geändert"),
  ],
  hinweise: [
    tr("Strukturiert mit Punktpaaren, Tiefe, Bereich und Text-Bericht: Methode kollisionen.pruefen (MCP formwerk_kollisionen, CLI `formwerk-cli kollisionen`)"),
    tr("Berührungen bis zur Toleranz zählen nicht (gewollte Anlagen, Passungen) – mit einem Mindestabstand über der Toleranz sind sie „zu nah“ (Abstand 0); exakt bestätigt der Kern Abstand und Volumen der gefundenen Paare – ohne exakt gilt das feine Netz (± Sehnenfehler)"),
  ],
  beispiele: [
    { aufbau: [wuerfel("@0,0,0"), wuerfel("@10.3,0,0")], antworten: ["mindestabstand=0,5", "fertig"], ergebnis: tr("Zwei Würfel 0,3 mm auseinander: zu nah"), erwartet: { neu: 0, meldung: tr("1 zu nah") } },
    { aufbau: [wuerfel("@0,0,0"), wuerfel("@8,0,0")], antworten: ["fertig"], ergebnis: tr("Zwei Würfel 2 mm ineinander: Kollision (Volumen 200 mm³)"), erwartet: { neu: 0, meldung: "1 Kollision" } },
  ],
};
