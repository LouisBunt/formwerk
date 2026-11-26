// Öffentliche Fläche für Erzeuger-Plugins – App-Zustand, Hilfslinien, Infos, Bewegungsprüfung (Übergang: fällt mit einer späteren Interaktions-API).
// Nur Re-Exporte. Erzeuger importieren aus dem Kern ausschließlich über src/api/ (scripts/grenze-test.ts, docs/plugins.md#was-im-kern-bleibt).

export { bewegungPruefenAsync } from "../analyse/bewegung-start.ts";
export type { BewegungErgebnis } from "../analyse/bewegung.ts";
export { bvhVon, ersterTreffer } from "../analyse/bvh.ts";
export { hilfslinien, hilfspunkte, vorschauErsetztListe, vorschauListe } from "../app/hilfen.ts";
export { ausserhalbWelt, infoFertig, infoVon, lokaleHuelleFertig } from "../app/infos.ts";
export { regionenAktuell } from "../app/regionen.ts";
export { stand, uebernehmen, zustand } from "../app/zustand.ts";
export { inGefuehrt } from "../befehle/fassung.ts";
