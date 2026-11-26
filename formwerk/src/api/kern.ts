// Öffentliche Fläche für Erzeuger-Plugins – Geometriekern: Protokoll-Typen und Werkzeugbau.
// Nur Re-Exporte. Erzeuger importieren aus dem Kern ausschließlich über src/api/ (scripts/grenze-test.ts, docs/plugins.md#was-im-kern-bleibt).

export { KernFehler } from "../kern2/protokoll.ts";
export type { Ebene, Handle, Info, KernV2, KurvenDef, Matrix4, Netz, Primitiv, TagHistorie, Vec3 } from "../kern2/protokoll.ts";
export { sicherFreigeben, verdraengtFreigeben, werkzeugBauen, werkzeugbauFuer } from "../werkzeuge/werkzeugbau.ts";
export type { BauHilfe, Gebaut, TeilCache, Werkzeug } from "../werkzeuge/werkzeugbau.ts";
