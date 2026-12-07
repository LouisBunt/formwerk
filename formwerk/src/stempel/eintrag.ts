// Stempel-Maker: Katalog-Eintrag ohne Abhängigkeiten (katalog.ts lädt ihn, ohne Schrift, Bild und Kern mitzuziehen)
import type { Befehl } from "../befehle/register.ts";
import { tr } from "../sprache/sprache.ts";

export const STEMPEL_ART = "stempel";
export const STEMPEL_BEFEHL = "erzeuger.stempel";

export const STEMPEL_KATALOG: Befehl = {
  id: STEMPEL_BEFEHL, name: tr("Stempel"), gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "⎚",
  suchbegriffe: ["stempel", "stamp", "namensstempel", "siegel", "wachssiegel", "seifenstempel", "abdruck", "gespiegelt", "logo", "rubber stamp", "wax seal"],
  beschreibung: tr("Text, Bild oder SVG-Kontur als gespiegeltes Relief auf einer Platte mit Griff – der Abdruck liest sich richtig; zu feine Striche und Spalte werden gemeldet"),
};
