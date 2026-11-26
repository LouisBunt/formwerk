// Öffentliche Fläche für Erzeuger-Plugins – Geometrie-Helfer: Konturen, Profile, Bohrungen, Strahlen.
// Nur Re-Exporte. Erzeuger importieren aus dem Kern ausschließlich über src/api/ (scripts/grenze-test.ts, docs/plugins.md#was-im-kern-bleibt).

export { abziehen, alleRinge, ausRingen, bogen3, flaeche, grenzen, kreis, normalisieren, schneiden, splitterEntfernen, teil, vereinfachen, vereinigen, versetzen } from "../geometrie/kontur2d.ts";
export type { Kontur2D, P2, Ring } from "../geometrie/kontur2d.ts";
export { FESTE_GRENZEN, machbarkeit, mindestFaktor, polLabel } from "../geometrie/machbarkeit.ts";
export type { MachbarkeitErgebnis } from "../geometrie/machbarkeit.ts";
export { konturHochziehen } from "../geometrie/profilbau.ts";
export { svgLesen, svgSchreiben } from "../geometrie/svg.ts";
export { SCHAFT_IN_TASCHE, lochAufbau, lochSystem, werkzeug as lochWerkzeug, werkzeuge as lochWerkzeuge } from "../werkzeuge/bohrgeometrie.ts";
export type { Segment, Werkzeug as LochWerkzeug } from "../werkzeuge/bohrgeometrie.ts";
export { KoerperCache, ortAusPunkt } from "../werkzeuge/bohrung-ort.ts";
export type { Koerper } from "../werkzeuge/bohrung-ort.ts";
export { drehprofilAusEcken } from "../werkzeuge/drehprofil.ts";
export type { DrehProfil } from "../werkzeuge/drehprofil.ts";
export { ebenenFase, rundrechteckFlaeche, rundrechteckUmfang } from "../werkzeuge/rundrechteck.ts";
export type { Stueck } from "../werkzeuge/rundrechteck.ts";
export { durchgangsTiefeRing } from "../werkzeuge/strahl.ts";
