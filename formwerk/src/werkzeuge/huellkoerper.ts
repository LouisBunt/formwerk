// Befehl „Hüllkörper zeigen“ (1.1, große Baugruppen): gewählte Körper und Netzkörper als Hüllquader oder grobe konvexe
// Hülle zeigen – zwölf statt Zehntausender Dreiecke je Teil. Nur Anzeige (Feld `darstellung`, schema.ts): Export,
// Projekt-Netz, Messen per Fern und Kern rechnen mit der echten Form; ein Messen-Klick auf den Hüllkörper ist ein freier
// Punkt auf dem Gezeigten (messen.ts). Gespeichert wird die Wahl mit dem Projekt. Ein Schritt.
// Gruppen: im Szenenbaum die Gruppe wählen (wählt ihre Mitglieder), dann den Befehl.
// Die Anzeige-Netze baut die Ansicht (bindung2.ts) über quaderNetz/konvexNetz – je Handle bzw. Netz einmal, damit
// gleiche Teile wieder ein gemeinsames Netz teilen.

import * as THREE from "three";
import { ConvexHull } from "three/addons/math/ConvexHull.js";
import { type Kontext, meldung, type WahlOption } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import type { Netz, Vec3 } from "../kern2/protokoll.ts";
import { mitObjekt, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { tr } from "../sprache/sprache.ts";

export const HUELLKOERPER_ID = "ansicht.huellkoerper";
export type HuellArt = "quader" | "konvex";
const NAMEN: Readonly<Record<HuellArt | "normal", string>> = { quader: tr("Hüllquader"), konvex: tr("Konvexe Hülle"), normal: tr("Normal") };
// So viele Netzpunkte gehen höchstens in die konvexe Hülle (gleichmäßig ausgedünnt) – grob genügt, und so bleibt sie
// auch bei Tausenden Teilen schnell
export const KONVEX_PUNKTE = 1500;
// Werkstatt, Werkbank und Klassisch behalten ihre Wörter (Netzkörper, Netz, Szenenbaum), „Geführt“ sagt es in
// Alltagssprache (befehle/fassung.ts). Die Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache
// liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  normal: tr("Das echte Netz"),
  nichts: tr("Hüllkörper: erst Körper oder Netzkörper wählen (eine Gruppe im Szenenbaum wählt ihre Teile)"),
} as const;
// Hinweis an der Wahl „Normal“: die gezeigte Form ist die echte
export const normalHinweis = () => (inGefuehrt() ? tr("Die echte Form") : WERKSTATT_TEXTE.normal);

type Teil = Extract<SzObjekt, { art: "koerper" | "netz" }>;
const istTeil = (o: SzObjekt | undefined): o is Teil => o?.art === "koerper" || o?.art === "netz";

// Körper und Netzkörper der Auswahl (auch die Objekte gewählter Flächen und Kanten)
export function huellZiele(z: Zustand): Teil[] {
  const ids = [...new Set([...z.auswahl.objekte, ...z.auswahl.teile.map((t) => t.objekt)])];
  return ids.map((id) => z.szene.objekte.get(id)).filter(istTeil);
}

// Darstellung setzen (null = normal); Rückgabe: Name des Schritts und neuer Zustand, oder null wenn nichts zu tun ist
export function darstellungSetzen(z: Zustand, ziele: readonly Teil[], art: HuellArt | null): { name: string; zustand: Zustand } | null {
  let s = z.szene;
  let n = 0;
  for (const o of ziele) {
    if ((o.darstellung ?? null) === art) continue;
    const { darstellung: _d, ...rest } = o;
    s = mitObjekt(s, (art ? { ...rest, darstellung: art } : rest) as SzObjekt);
    n++;
  }
  if (!n) return null;
  const wer = n === 1 ? `„${ziele.find((o) => (o.darstellung ?? null) !== art)!.name}“` : tr`${n} Körper`;
  return { name: art ? `${NAMEN[art]}: ${wer}` : tr`Normal zeigen: ${wer}`, zustand: { ...z, szene: s } };
}

async function huellkoerper(k: Kontext) {
  const z = k.zustand();
  const ziele = huellZiele(z);
  if (!ziele.length) throw Object.assign(new Error(inGefuehrt() ? tr("Hüllkörper: erst Körper oder STL-Teil wählen (eine Gruppe in der Teileliste wählt ihre Teile)") : WERKSTATT_TEXTE.nichts), { code: "ungueltige_eingabe" });
  // Vorgabe: sind schon alle Hüllkörper, wieder normal – sonst Hüllquader (Enter schaltet also um)
  const vorgabe: HuellArt | "normal" = ziele.every((o) => o.darstellung) ? "normal" : "quader";
  const opt = (wert: HuellArt | "normal", hinweis: string): WahlOption => ({ wert, name: NAMEN[wert], an: wert === vorgabe, hinweis });
  const a = await k.frage({
    hinweis: tr`${ziele.length === 1 ? `„${ziele[0].name}“` : tr`${ziele.length} Körper`} zeigen als – Enter: ${NAMEN[vorgabe]}`,
    punkt: false,
    felder: [],
    gruppen: [{ id: "art", name: tr("Zeigen als"), optionen: [opt("quader", tr("Quader um das Teil – am schnellsten")), opt("konvex", tr("Grobe konvexe Hülle – Form erkennbar")), opt("normal", normalHinweis())] }],
    fertigErlaubt: true,
  });
  const wahl = a.art === "wahl" ? a.wert : a.art === "fertig" ? vorgabe : null;
  if (wahl !== "quader" && wahl !== "konvex" && wahl !== "normal") throw Object.assign(new Error(tr("Hüllkörper: „quader“, „konvex“ oder „normal“")), { code: "ungueltige_eingabe" });
  const r = darstellungSetzen(k.zustand(), huellZiele(k.zustand()), wahl === "normal" ? null : wahl);
  if (!r) {
    meldung.value = { text: tr`Schon so gezeigt (${NAMEN[wahl]})`, art: "info" };
    return;
  }
  k.uebernehmen(r.name, r.zustand);
  // ein Messen-Klick trifft den gezeigten Hüllkörper – er misst dort als freier Punkt und sagt es
  // (werkzeuge/messen.ts wahlAus); Messen per Fern und an gewählten Flächen nimmt die echte Form
  meldung.value = { text: tr`${r.name} – nur Anzeige: Export und Rechnen nehmen die echte Form, ein Messen-Klick trifft den Hüllkörper`, art: "info" };
}

let angemeldet = false;
export function huellkoerperAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(HUELLKOERPER_ID, huellkoerper);
}

// ── Anzeige-Netze ─────────────────────────────────────────────────────────────────────────────────────────────
// Netz für die Ansicht: Dreiecke mit eigenen Ecken je Fläche (harte Kanten), ohne Flächen-Tags (nur als Ganzes
// wählbar); dazu die Kantenstrecken (xyz xyz …)
export interface HuellNetz {
  netz: Netz;
  kanten: Float32Array;
}

function netzAus(dreiecke: readonly (readonly [Vec3, Vec3, Vec3])[], kanten: Float32Array): HuellNetz {
  const positionen = new Float32Array(dreiecke.length * 9);
  const normalen = new Float32Array(dreiecke.length * 9);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  dreiecke.forEach((d, i) => {
    a.set(...d[0]);
    b.set(...d[1]);
    c.set(...d[2]);
    const n = new THREE.Vector3().subVectors(c, b).cross(new THREE.Vector3().subVectors(a, b)).normalize();
    for (let j = 0; j < 3; j++) {
      positionen.set(d[j], i * 9 + j * 3);
      normalen.set([n.x, n.y, n.z], i * 9 + j * 3);
    }
  });
  const indizes = Uint32Array.from({ length: dreiecke.length * 3 }, (_, i) => i);
  return { netz: { positionen, normalen, indizes, flaechen: [], kanten: [], fangpunkte: [], toleranz: 0 }, kanten };
}

// Hüllquader aus einer lokalen Hülle: 12 Dreiecke (außen gegen den Uhrzeigersinn), 12 Kanten
export function quaderNetz(b: { min: Vec3; max: Vec3 }): HuellNetz {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
  const e = (i: number): Vec3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  // je Seite vier Ecken gegen den Uhrzeigersinn von außen gesehen
  const seiten = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const dreiecke: [Vec3, Vec3, Vec3][] = [];
  for (const [p, q, r, s] of seiten) dreiecke.push([e(p), e(q), e(r)], [e(p), e(r), e(s)]);
  const k: number[] = [];
  for (const [p, q] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]) k.push(...e(p), ...e(q));
  return netzAus(dreiecke, Float32Array.from(k));
}

// Grobe konvexe Hülle aus Netzpunkten (xyz…): höchstens KONVEX_PUNKTE gleichmäßig verteilte Punkte; Kanten nur dort,
// wo die Hülle knickt (> 20°). Zu wenige oder flache Punkte → Hüllquader.
export function konvexNetz(positionen: ArrayLike<number>): HuellNetz {
  const n = Math.floor(positionen.length / 3);
  const schritt = Math.max(1, Math.ceil(n / KONVEX_PUNKTE));
  const punkte: THREE.Vector3[] = [];
  for (let i = 0; i < n; i += schritt) punkte.push(new THREE.Vector3(positionen[3 * i], positionen[3 * i + 1], positionen[3 * i + 2]));
  const box = new THREE.Box3().setFromPoints(punkte);
  const quader = () => quaderNetz({ min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] });
  const g = box.getSize(new THREE.Vector3());
  if (punkte.length < 4 || Math.min(g.x, g.y, g.z) <= 1e-9 * Math.max(g.x, g.y, g.z, 1)) return quader();
  let hull: ConvexHull;
  try {
    hull = new ConvexHull().setFromPoints(punkte);
  } catch {
    return quader();
  }
  const dreiecke: [Vec3, Vec3, Vec3][] = [];
  for (const f of hull.faces) {
    const ecken: Vec3[] = [];
    let kante = f.edge;
    do {
      const p = kante.head().point;
      ecken.push([p.x, p.y, p.z]);
      kante = kante.next;
    } while (kante !== f.edge && ecken.length < 64);
    for (let i = 1; i + 1 < ecken.length; i++) dreiecke.push([ecken[0], ecken[i], ecken[i + 1]]);
  }
  if (dreiecke.length < 4) return quader();
  const roh = netzAus(dreiecke, new Float32Array());
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(roh.netz.positionen, 3));
  const kanten = new THREE.EdgesGeometry(geo, 20);
  const k = Float32Array.from((kanten.getAttribute("position") as THREE.BufferAttribute).array as Float32Array);
  geo.dispose();
  kanten.dispose();
  return { netz: roh.netz, kanten: k };
}
