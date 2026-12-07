// manifold-3d (Apache-2.0, Version in package.json festgenagelt) als Netz-Kern: Booleans, Ebenen-Schnitt, Volumen.
// Schema nach dem Vorbild von Blender (nur die Idee): je Eingang ein Mesh mit numProp 3, Fehler JE OPERAND mit
// Reparatur-Angebot, kein stiller Rückfall auf einen anderen Rechenweg; status() erst nach getMesh() lesen; jedes
// WASM-Objekt nach Gebrauch freigeben (delete), sonst wächst der Heap.
// Läuft im Netz-Worker (worker.ts lädt das WASM über eine Vite-URL) und in Node (Tests: Standard-Pfad).

import Module from "manifold-3d";
import { aufbereiten, istEinheit, maengelText, pruefen, transformieren } from "./netz.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { type BooleanNetzArt, NetzFehler, type NetzDaten, type NetzEbene, type NetzOperand } from "./typen.ts";
import { tr } from "../sprache/sprache.ts";

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt „STL-Teil“ (befehle/fassung.ts). Die
// Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  netz: tr("Das Netz"),
  eingang: (n: number) => tr`Eingang ${n}`,
  zuGross: tr("Das Ergebnis ist zu groß für den Netz-Kern"),
  speicher: tr("Der Speicher des Netz-Kerns reicht nicht – kleinere Netze verwenden oder die App neu starten"),
  unbekannt: (was: string) => tr`Netz-Kern: ${was}`,
  zuWenige: tr("Ein Boolean braucht mindestens zwei Netze"),
  getrennt: tr("Die Netze überschneiden sich nicht – das Ergebnis wäre leer"),
  normale: tr("Die Schnittebene braucht eine Normale"),
} as const;

export type ManifoldModul = Awaited<ReturnType<typeof Module>>;
type Manifold = InstanceType<ManifoldModul["Manifold"]>;

let modul: Promise<ManifoldModul> | null = null;
export function manifoldLaden(wasmUrl?: string): Promise<ManifoldModul> {
  modul ??= Module(wasmUrl ? { locateFile: () => wasmUrl } : undefined).then((m) => {
    m.setup();
    return m;
  });
  modul.catch(() => (modul = null));
  return modul;
}

// Fehler aus manifold-3d (ManifoldError mit code) bzw. dem WASM (Speicher) in NetzFehler übersetzen
export function fehlerUebersetzen(e: unknown, operand?: number, netz?: NetzDaten): NetzFehler {
  if (e instanceof NetzFehler) return e;
  const code = (e as { code?: string } | null)?.code;
  const wer = inGefuehrt() ? (operand === undefined ? tr("Das STL-Teil") : tr`Teil ${operand + 1}`) : operand === undefined ? WERKSTATT_TEXTE.netz : WERKSTATT_TEXTE.eingang(operand + 1);
  if (code === "NotManifold") {
    const m = netz ? maengelText(pruefen(netz)) : "";
    return new NetzFehler("nicht-manifold", tr`${wer} ist nicht geschlossen${m ? ` (${m})` : ""} – reparieren und erneut versuchen`, { operand, reparierbar: true });
  }
  if (code === "NonFiniteVertex" || code === "VertexOutOfBounds") return new NetzFehler("ungueltig", tr`${wer} enthält ungültige Punkte (${code})`, { operand, reparierbar: true });
  if (code === "ResultTooLarge") return new NetzFehler("zu-gross", inGefuehrt() ? tr("Das Ergebnis ist zu groß zum Rechnen mit STL-Teilen") : WERKSTATT_TEXTE.zuGross, { reparierbar: false });
  const text = e instanceof Error ? e.message : String(e);
  if (e instanceof RangeError || /memory|OOM|Aborted/i.test(text)) return new NetzFehler("speicher", inGefuehrt() ? tr("Der Speicher reicht nicht für die Rechnung – kleinere STL-Teile verwenden oder Formwerk neu starten") : WERKSTATT_TEXTE.speicher, { reparierbar: false });
  return new NetzFehler("unbekannt", inGefuehrt() ? tr`Rechnung mit STL-Teilen fehlgeschlagen: ${code ?? text}` : WERKSTATT_TEXTE.unbekannt(code ?? text), { operand, reparierbar: false });
}

// Netz → Manifold. `nahVerschweissen`: offene Kanten vor dem Bauen innerhalb der manifold-Toleranz zusammenlegen
// (Mesh.merge) – für tessellierte Körper, deren Flächennetze nicht bitgleich aneinanderstoßen. Netzkörper nicht:
// deren Mängel meldet der Fehler, und die Reparatur entscheidet der Nutzer.
export function alsManifold(M: ManifoldModul, netz: NetzDaten, o: { operand?: number; nahVerschweissen?: boolean } = {}): Manifold {
  const mesh = new M.Mesh({ numProp: 3, vertProperties: netz.positionen, triVerts: netz.indizes });
  try {
    return new M.Manifold(mesh);
  } catch (e) {
    if (o.nahVerschweissen && (e as { code?: string })?.code === "NotManifold" && mesh.merge()) {
      try {
        return new M.Manifold(mesh);
      } catch {
        // unten melden
      }
    }
    throw fehlerUebersetzen(e, o.operand, netz);
  }
}

// Manifold → Netz (Kopien, eigene Puffer – übertragbar). Leeres Ergebnis bleibt leer (der Aufrufer entscheidet).
export function ausManifold(m: Manifold): NetzDaten {
  const mesh = m.getMesh();
  const status = m.status(); // erst nach getMesh gültig
  if (status !== "NoError") throw fehlerUebersetzen({ code: status });
  const np = mesh.numProp;
  let positionen: Float32Array;
  if (np === 3) positionen = new Float32Array(mesh.vertProperties);
  else {
    const n = mesh.vertProperties.length / np;
    positionen = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) positionen.set(mesh.vertProperties.subarray(i * np, i * np + 3), 3 * i);
  }
  return { positionen, indizes: new Uint32Array(mesh.triVerts) };
}

// Ein Eingang in gemeinsamer Lage, verschweißt (Körper-Tessellierungen sind meist je Fläche getrennt). Aufgetrennte
// Kanten eines reparierten Netzes bleiben dabei getrennt (netz.ts aufbereiten): manifold-3d braucht je Kante genau
// zwei Dreiecke über die Indizes – bitgleiche, getrennte Kopien sind dafür genau richtig. Der Netz-Schnitt
// (netzEbenenSchnitt) nimmt das gespeicherte Netz unverändert, ohne neu zu schweißen.
function eingang(o: NetzOperand): NetzDaten {
  const n = istEinheit(o.matrix) ? o.netz : transformieren(o.netz, o.matrix!);
  return aufbereiten(n.positionen, n.indizes).netz;
}

// Boolean über beliebig viele Eingänge: vereinen/schneiden über alle, abziehen = erster minus alle übrigen
// (BatchBoolean). `koerper[i]`: Eingang i ist ein tessellierter Körper (darf nah verschweißt werden).
export function netzBoolean(M: ManifoldModul, art: BooleanNetzArt, operanden: readonly NetzOperand[], koerper: readonly boolean[] = []): NetzDaten {
  if (operanden.length < 2) throw new NetzFehler("ungueltig", inGefuehrt() ? tr("Zum Verbinden oder Abziehen braucht es mindestens zwei STL-Teile") : WERKSTATT_TEXTE.zuWenige, { reparierbar: false });
  const ms: Manifold[] = [];
  let ergebnis: Manifold | null = null;
  try {
    operanden.forEach((o, i) => ms.push(alsManifold(M, eingang(o), { operand: i, nahVerschweissen: !!koerper[i] })));
    ergebnis = art === "vereinen" ? M.Manifold.union(ms) : art === "abziehen" ? M.Manifold.difference(ms) : M.Manifold.intersection(ms);
    const n = ausManifold(ergebnis);
    if (n.indizes.length === 0) throw new NetzFehler("leer", art === "schneiden" ? (inGefuehrt() ? tr("Die STL-Teile überschneiden sich nicht – das Ergebnis wäre leer") : WERKSTATT_TEXTE.getrennt) : tr("Das Ergebnis ist leer"), { reparierbar: false });
    return n;
  } catch (e) {
    throw fehlerUebersetzen(e);
  } finally {
    for (const m of ms) m.delete();
    ergebnis?.delete();
  }
}

// Ebenen-Schnitt: beide Hälften geschlossen (Schnittfläche gedeckelt); eine leere Hälfte ist null
export function netzEbenenSchnitt(M: ManifoldModul, netz: NetzDaten, ebene: NetzEbene): { oben: NetzDaten | null; unten: NetzDaten | null } {
  const l = Math.hypot(...ebene.normale);
  if (!(l > 0)) throw new NetzFehler("ungueltig", inGefuehrt() ? tr("Die Schnittebene braucht eine Richtung") : WERKSTATT_TEXTE.normale, { reparierbar: false });
  const m = alsManifold(M, netz, { operand: 0 });
  let teile: Manifold[] = [];
  try {
    teile = m.splitByPlane(ebene.normale, ebene.abstand / l);
    const [o, u] = teile.map((x) => ausManifold(x));
    return { oben: o.indizes.length ? o : null, unten: u.indizes.length ? u : null };
  } catch (e) {
    throw fehlerUebersetzen(e);
  } finally {
    m.delete();
    for (const t of teile) t.delete();
  }
}

// Gegenprobe mit manifold-3d (Volumen, Geschlecht): nur für geschlossene Netze
export function manifoldMasse(M: ManifoldModul, netz: NetzDaten): { volumen: number; flaeche: number; geschlecht: number } {
  const m = alsManifold(M, netz);
  try {
    return { volumen: m.volume(), flaeche: m.surfaceArea(), geschlecht: m.genus() };
  } finally {
    m.delete();
  }
}

