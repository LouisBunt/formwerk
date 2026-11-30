// STEP-Baugruppe zuordnen (1.1): die Kern-Handles (flach, je Instanz ein Solid) zu den Instanzen der Struktur aus
// step-struktur.ts – mit Namen, Baugruppen-Pfad und gemeinsamer Geometrie: je Definition bleibt EIN Handle, jede weitere
// Instanz bekommt dasselbe Handle mit eigener Platzierung (Wᵢ · W₀⁻¹ aus der Datei). Das spart Kern-Speicher,
// Projektgröße (ein Shape je Definition), Vernetzungen in der Ansicht und – auf dem schnellen Weg – die Kern-Info je
// Duplikat (Druckkopf: 349 statt 2 502 Infos).
//
// Geprüft wird jede benutzte Zuordnung an den Eckpunkten: jede Ecke der Datei (in der erwarteten Lage) muss unter den
// Kantenenden der Kern-Info liegen – auf ECKEN_TOLERANZ genau bzw. auf die Unsicherheit der Datei (höchstens ZELLE).
//   1. Schneller Weg: gleiche Anzahl → Reihenfolge der Struktur annehmen; je Definition die erste Instanz prüfen.
//   2. Sonst (oder wenn eine Prüfung scheitert): jedes Handle über seine Eckpunkte einer Instanz zuordnen – das
//      passendste, nicht das erste: ein Teil bündig in einer gleich großen Tasche (Magnet, Mutter, Einleger) hat alle
//      seine Ecken auch auf dem Tragteil. Passend heißt: am wenigsten Ecken zu viel.
//   3. Passt weniger als die Hälfte, gilt der flache Weg wie bisher (null).

import type { Handle, Info, Matrix4 } from "../kern2/protokoll.ts";
import { mal, starrInvers, type StepInstanz, type StepStruktur } from "./step-struktur.ts";
import { tr } from "../sprache/sprache.ts";

export interface BaugruppenTeil {
  handle: Handle;
  info: Info; // des Handles (bei Duplikaten die der Definition)
  name: string;
  pfad: string[];
  knoten: string[];
  lage: Matrix4; // zusätzliche Platzierung zum Handle (Duplikat: Wᵢ · W₀⁻¹, sonst Eins)
}
export interface BaugruppenZuordnung {
  teile: BaugruppenTeil[];
  weg: "reihenfolge" | "eckpunkte";
  definitionen: number; // verschiedene Geometrien (Handles in der Szene)
  ohneStruktur: number; // Handles, die keiner Instanz zuzuordnen waren (flach übernommen)
}

const EINS: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const ZELLE = 0.05; // mm – Raster für Eckpunkte (Nachbarzellen werden mitgesucht: Toleranzen bis zu einer Zelle)
const zelle = (v: number) => Math.round(v / ZELLE);
const schluessel = (x: number, y: number, z: number) => `${x},${y},${z}`;
// Echte Exporte legen Ecken bis auf ihre Unsicherheit neben die Kurven, der Kern rechnet die Kantenenden auf der Kurve
// (Fusion, Unsicherheit 0,01 mm: USB-Buchse 1,04e-3 mm daneben) – darunter ordnete der schnelle Weg nichts zu
export const ECKEN_TOLERANZ = 0.01; // mm

// Eckpunkte des Handles: die Enden seiner Kanten (Welt der Datei – die Handles tragen die Lage der Instanz).
// Der Kern baut manchmal mehr Ecken als in der Datei stehen (Kugel: beide Pole statt einer VERTEX_LOOP) – geprüft
// wird darum, ob jede Ecke der Datei unter den Ecken des Kerns liegt, nicht Gleichheit. `eindeutig`: verschiedene
// Ecken des Kerns (je Kante zwei Enden, jede Ecke an mehreren Kanten) – für die Wahl unter mehreren passenden Handles.
class Ecken {
  readonly punkte: Float64Array;
  private raster = new Map<string, number[]>();
  readonly toleranz: number;
  readonly eindeutig: number;
  constructor(i: Info, mindest: number) {
    const p: number[] = [];
    for (const k of i.kanten) p.push(...k.a, ...k.b);
    this.punkte = Float64Array.from(p);
    const d = Math.hypot(i.max[0] - i.min[0], i.max[1] - i.min[1], i.max[2] - i.min[2]);
    this.toleranz = Math.min(ZELLE, Math.max(mindest, 1e-6 * (Number.isFinite(d) ? d : 0)));
    let eindeutig = 0;
    for (let j = 0; j < p.length; j += 3) {
      if (!this.hat(p[j], p[j + 1], p[j + 2])) eindeutig++; // vor dem Eintragen: nur frühere Ecken zählen
      const s = schluessel(zelle(p[j]), zelle(p[j + 1]), zelle(p[j + 2]));
      let l = this.raster.get(s);
      if (!l) this.raster.set(s, (l = []));
      l.push(j);
    }
    this.eindeutig = eindeutig;
  }
  hat(x: number, y: number, z: number): boolean {
    const cx = zelle(x), cy = zelle(y), cz = zelle(z);
    const t = this.toleranz;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const j of this.raster.get(schluessel(cx + dx, cy + dy, cz + dz)) ?? [])
            if (Math.abs(this.punkte[j] - x) <= t && Math.abs(this.punkte[j + 1] - y) <= t && Math.abs(this.punkte[j + 2] - z) <= t) return true;
    return false;
  }
}
// Ecken der Datei in der Lage m (Welt der Datei)
function weltEcken(p: Float64Array, m: Matrix4): Float64Array {
  const w = new Float64Array(p.length);
  for (let i = 0; i + 2 < p.length; i += 3) for (let a = 0; a < 3; a++) w[i + a] = m[a] * p[i] + m[4 + a] * p[i + 1] + m[8 + a] * p[i + 2] + m[12 + a];
  return w;
}
// Passt das Handle zur Instanz? null = nicht prüfbar (die Datei nennt keine Ecken)
function passt(w: Float64Array, e: Ecken): boolean | null {
  if (!w.length) return null;
  for (let i = 0; i < w.length; i += 3) if (!e.hat(w[i], w[i + 1], w[i + 2])) return false;
  return true;
}

export async function baugruppeZuordnen(
  s: StepStruktur,
  handles: readonly Handle[],
  info: (h: Handle) => Promise<Info>,
  fortschritt: (text: string) => void = () => {},
): Promise<BaugruppenZuordnung | null> {
  const welt = (x: StepInstanz) => weltEcken(s.definitionen.get(x.definition)?.punkte ?? new Float64Array(), x.matrix);
  const lageZu = (x: StepInstanz, w0: Matrix4) => (w0 === x.matrix ? EINS : mal(x.matrix, starrInvers(w0)));
  const mindest = Math.max(ECKEN_TOLERANZ, s.unsicherheit ?? 0);

  // 1. Reihenfolge
  if (s.instanzen.length === handles.length && handles.length > 0) {
    const erste = new Map<number, { handle: Handle; info: Info; w0: Matrix4 }>();
    let ok = true;
    for (const [i, x] of s.instanzen.entries()) {
      if (erste.has(x.definition)) continue;
      if (erste.size % 25 === 0) fortschritt(tr`Baugruppe: Teil ${erste.size + 1} prüfen …`);
      const inf = await info(handles[i]);
      if (passt(welt(x), new Ecken(inf, mindest)) === false) {
        ok = false;
        break;
      }
      erste.set(x.definition, { handle: handles[i], info: inf, w0: x.matrix });
    }
    if (ok) {
      const teile = s.instanzen.map((x): BaugruppenTeil => {
        const d = erste.get(x.definition)!;
        return { handle: d.handle, info: d.info, name: x.name, pfad: x.pfad, knoten: x.knoten, lage: lageZu(x, d.w0) };
      });
      return { teile, weg: "reihenfolge", definitionen: erste.size, ohneStruktur: 0 };
    }
  }

  // 2. Eckpunkte: alle Handles vermessen, ihre Ecken in ein Raster; je Instanz das freie Handle, unter dessen Ecken
  //    alle Ecken der Instanz liegen und das dabei die wenigsten Ecken zu viel hat (Kandidaten über die erste Ecke)
  const kern: { handle: Handle; info: Info; ecken: Ecken }[] = [];
  const raster = new Map<string, number[]>(); // Zelle → Indizes in kern
  for (const [j, h] of handles.entries()) {
    if (j % 100 === 0) fortschritt(tr`Baugruppe: Körper ${j + 1} von ${handles.length} vermessen …`);
    const inf = await info(h);
    const e = new Ecken(inf, mindest);
    kern.push({ handle: h, info: inf, ecken: e });
    const p = e.punkte;
    for (let i = 0; i + 2 < p.length; i += 3) {
      const k = schluessel(zelle(p[i]), zelle(p[i + 1]), zelle(p[i + 2]));
      let l = raster.get(k);
      if (!l) raster.set(k, (l = []));
      if (l[l.length - 1] !== j) l.push(j);
    }
  }
  const vergeben = new Set<number>();
  const zu = new Map<number, number>(); // Instanz → Index in kern
  for (const [i, x] of s.instanzen.entries()) {
    const w = welt(x);
    if (!w.length) continue;
    const cx = zelle(w[0]), cy = zelle(w[1]), cz = zelle(w[2]);
    const kandidaten = new Set<number>();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) for (const j of raster.get(schluessel(cx + dx, cy + dy, cz + dz)) ?? []) kandidaten.add(j);
    // Ecken zu viel = verschiedene Ecken des Kerns − Ecken der Datei; gleich gut → das frühere Handle (gleiche Teile)
    let beste = -1, zuViel = Infinity;
    for (const j of [...kandidaten].sort((a, b) => a - b)) {
      if (vergeben.has(j) || passt(w, kern[j].ecken) !== true) continue;
      const mehr = kern[j].ecken.eindeutig - w.length / 3;
      if (mehr < zuViel) (beste = j), (zuViel = mehr);
      if (mehr <= 0) break; // genau so viele Ecken: besser wird es nicht
    }
    if (beste < 0) continue;
    vergeben.add(beste);
    zu.set(i, beste);
  }
  if (zu.size * 2 < handles.length) return null;
  const erste = new Map<number, { handle: Handle; info: Info; w0: Matrix4 }>();
  const teile: BaugruppenTeil[] = [];
  for (const [i, x] of s.instanzen.entries()) {
    const j = zu.get(i);
    if (j === undefined) continue;
    let d = erste.get(x.definition);
    if (!d) erste.set(x.definition, (d = { handle: kern[j].handle, info: kern[j].info, w0: x.matrix }));
    teile.push({ handle: d.handle, info: d.info, name: x.name, pfad: x.pfad, knoten: x.knoten, lage: lageZu(x, d.w0) });
  }
  const ohne = kern.filter((_, j) => !vergeben.has(j));
  for (const o of ohne) teile.push({ handle: o.handle, info: o.info, name: "", pfad: [], knoten: [], lage: EINS });
  return { teile, weg: "eckpunkte", definitionen: erste.size + ohne.length, ohneStruktur: ohne.length };
}
