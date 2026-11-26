// Öffentliche Fläche für Erzeuger-Plugins – Kataloge, Startwerte, Alt-Migrationshelfer, Schema-Bausteine.
// Nur Re-Exporte. Erzeuger importieren aus dem Kern ausschließlich über src/api/ (scripts/grenze-test.ts, docs/plugins.md#was-im-kern-bleibt).

export { EINBAUTEILE, EINBAUTEIL_IDS, einbauteil, gewindeBereich, istEinbauteilId, lochImModell, randFrei, wertText } from "../daten/einbauteile.ts";
export { altInlayK, altRaster, altRasterOderStandard, altSchichtMax, altWert, altZRaster, altZugabe, uebernommenJson, uebernommenListe } from "../daten/migration.ts";
export type { MigrationsKontext } from "../daten/migration.ts";
export { NORMTEILE, NormFehler, groesseText, lochMasse, zahl } from "../daten/normteile.ts";
export type { Groesse, LochMasse, Zugabe } from "../daten/normteile.ts";
export { kanonischesJson, listenJson } from "../daten/schema.ts";
export type { Einlage, Merkmal } from "../daten/schema.ts";
export { STARTWERTE, startZugabe } from "../daten/startwerte.ts";
export { vorgabenMerken } from "../zustand/einstellungen.ts";
