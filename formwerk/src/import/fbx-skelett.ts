// Skelett und Hautgewichte aus einer Binär-FBX (für das Anpassen von Rüstungen an die Gliederpuppe).
//
// Der FBX-Lader von three.js bekommt die Formänderer (Skins, Cluster) nie zu sehen (fbxBereinigt in drei.ts: er baute
// daraus je Verbindung Gewichtstabellen und Knochen ohne Grenze). Darum liest dieses Modul sie selbst aus der Datei,
// nachdem fbxVorpruefen sie geprüft hat (Aufbau bis zum Fuß, jedes gepackte Feld entpackt höchstens so groß wie
// angegeben) – und ordnet die Gewichte über die Kontrollpunkte den Punkten zu, die der Lader liefert:
//   Model (Mesh) ─ Geometry (Vertices) ─ Deformer „Skin“ ─ Deformer „Cluster“ (Indexes, Weights, TransformLink) ─ Model (LimbNode)
// Ein Punkt des Laders ist ein Kontrollpunkt der Geometrie, als Float32 (bei Geometrie-Verschiebung, -Drehung oder
// -Skalierung im Modell: danach). Er wird über seine Bits gefunden; ein Punkt ohne Gegenstück bleibt ohne Knochen
// (gemeldet). Je Kontrollpunkt zählen die vier größten Gewichte, auf Summe 1 gebracht – wie beim Lader.
// Aufwand linear in der Datei: je Cluster einmal seine Indizes, je Punkt des Laders ein Nachschlagen. Auch eine absichtlich
// gebaute Datei kommt nicht darüber: jedes gepackte Feld wird einmal entpackt (zusammen höchstens wie in fbxVorpruefen),
// je Geometrie zählt ein Skin, je Cluster ein Skin, und Kontrollpunkte zum Nachschlagen werden je Geometrie und Lage nur
// einmal angelegt (zusammen begrenzt) – alle Teile teilen die Gewichte ihrer Geometrie und dieselbe Knochenliste.
// Text-FBX: nicht gelesen (Hinweis, falls sie Skins enthält).

import { unzlibSync } from "fflate";
import { Euler, Matrix4 as M4, Vector3 } from "three";
import type { Matrix4 } from "../kern2/protokoll.ts";
import { HAUT_JE_PUNKT, HAUT_KNOCHEN_MAX, type Haut, type Knochen, PunktSuche } from "../netz/haut.ts";
import { ZIP_GESAMT_FAKTOR, ZIP_GESAMT_SOCKEL } from "./zip.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

type Wert = number | string | Feld;
interface Feld {
  typ: string;
  laenge: number;
  kodierung: number;
  daten: Uint8Array;
}
interface FbxKnoten {
  name: string;
  props: Wert[];
  kinder: FbxKnoten[];
}

const KENNUNG = "Kaydara FBX Binary  \0"; // sprache: fest
const FEST: Readonly<Record<string, number>> = { C: 1, Y: 2, F: 4, I: 4, D: 8, L: 8 };
const BYTES: Readonly<Record<string, number>> = { b: 1, c: 1, i: 4, f: 4, d: 8, l: 8 };

// Text bis zum ersten Nullbyte (FBX-Namen: „Name\0\x01Model“)
function text(d: Uint8Array, an: number, n: number): string {
  let b = d.subarray(an, Math.min(an + n, d.byteLength));
  const nul = b.indexOf(0);
  if (nul >= 0) b = b.subarray(0, nul);
  return new TextDecoder().decode(b);
}

// Wie viel die gepackten Felder einer FBX entpackt höchstens ergeben dürfen: das ZIP_GESAMT_FAKTOR-Fache der Datei,
// mindestens ZIP_GESAMT_SOCKEL, nie mehr als FBX_ENTPACKT_MAX (begründet in drei.ts bei fbxVorpruefen)
export const FBX_ENTPACKT_MAX = 1024 * 1024 * 1024;
export const fbxEntpacktGrenze = (dateiBytes: number) => Math.min(FBX_ENTPACKT_MAX, Math.max(ZIP_GESAMT_SOCKEL, ZIP_GESAMT_FAKTOR * dateiBytes));

// Nur die Knoten unter „Objects“ (Model, Geometry, Deformer mit allem darunter) und die Verbindungen „C“ unter
// „Connections“ – alles andere wird übersprungen. Gelesen wird die Datei genau so wie fbxVorpruefen (drei.ts) sie geht:
// einmal von vorn nach hinten, Eigenschaften nach ihrer Anzahl, offene Knoten auf einem Stapel. So sieht dieses Modul nur
// Knoten und Felder, die die Prüfung gezählt hat, und der Aufwand ist linear in der Datei. Anders als die Prüfung
// verlangt es, dass ein Kind in seinem Elternknoten endet und die Kinder genau am Ende des Elternknotens aufhören –
// eine Datei mit überlappenden Knoten gilt als beschädigt (das Skelett fehlt dann, das Netz kommt trotzdem).
function baumLesen(d: Uint8Array): { objekte: FbxKnoten[]; verbindungen: FbxKnoten[] } | null {
  if (d.byteLength < 27 || new TextDecoder("latin1").decode(d.subarray(0, 21)) !== KENNUNG) return null;
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const version = dv.getUint32(23, true);
  if (version < 6400) return null;
  const breit = version >= 7500;
  const ende = d.byteLength;
  // wie BinaryParser.endOfContent (und fbxVorpruefen): dahinter steht nur der Fuß
  const amEnde = (o: number) => (ende % 16 === 0 ? ((o + 160 + 16) & ~0xf) >= ende : o + 160 + 16 >= ende);
  const kaputt = (was = tr("FBX-Knoten unvollständig")) => new Error(was);
  const zahl = (o: number) => (breit ? dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 2 ** 32 : dv.getUint32(o, true));
  const kopf = breit ? 25 : 13;
  const OBJEKTE = new Set(["Model", "Geometry", "Deformer"]); // sprache: fest
  const objekte: FbxKnoten[] = [], verbindungen: FbxKnoten[] = [];
  // offene Knoten: Ende, gelesener Knoten (null: nicht gebraucht) und ob seine Kinder gebraucht werden
  const offen: { ende: number; k: FbxKnoten | null; kinderLesen: boolean; name: string }[] = [];
  let o = 27;
  for (;;) {
    const oben = offen[offen.length - 1];
    if (oben && o >= oben.ende) {
      if (o !== oben.ende) throw kaputt(tr("FBX-Knoten überlappen"));
      offen.pop();
      continue;
    }
    if (!oben && amEnde(o)) break;
    if (o + kopf > ende) throw kaputt();
    const knotenEnde = zahl(o), anzahl = zahl(o + (breit ? 8 : 4));
    const nl = d[o + kopf - 1];
    if (o + kopf + nl > ende) throw kaputt();
    const name = text(d, o + kopf, nl);
    let p = o + kopf + nl;
    if (knotenEnde === 0) {
      // Null-Satz: schließt die Kinderliste (wie bei der Prüfung geht es danach einfach weiter)
      o = p;
      continue;
    }
    if (knotenEnde > ende || knotenEnde <= o || (oben && knotenEnde > oben.ende)) throw kaputt(oben && knotenEnde > oben.ende ? tr("FBX-Knoten überlappen") : undefined);
    // gebraucht: Objekte unter „Objects“ samt allem darunter, „C“ direkt unter „Connections“
    const ebene = offen.length;
    const lesen = oben ? oben.kinderLesen && (oben.k !== null || (oben.name === "Objects" && ebene === 1 && OBJEKTE.has(name)) || (oben.name === "Connections" && ebene === 1 && name === "C")) : false;
    const props: Wert[] = [];
    for (let i = 0; i < anzahl; i++) {
      if (p + 1 > knotenEnde) throw kaputt();
      const typ = String.fromCharCode(d[p++]);
      if (FEST[typ]) {
        if (p + FEST[typ] > knotenEnde) throw kaputt();
        if (lesen) props.push(typ === "L" ? Number(dv.getBigInt64(p, true)) : typ === "D" ? dv.getFloat64(p, true) : typ === "F" ? dv.getFloat32(p, true) : typ === "I" ? dv.getInt32(p, true) : typ === "Y" ? dv.getInt16(p, true) : d[p]);
        p += FEST[typ];
      } else if (typ === "S" || typ === "R") {
        if (p + 4 > knotenEnde) throw kaputt();
        const n = dv.getUint32(p, true);
        if (p + 4 + n > knotenEnde) throw kaputt();
        if (lesen) props.push(typ === "S" ? text(d, p + 4, n) : "");
        p += 4 + n;
      } else if (BYTES[typ]) {
        if (p + 12 > knotenEnde) throw kaputt();
        const laenge = dv.getUint32(p, true), kodierung = dv.getUint32(p + 4, true), gepackt = dv.getUint32(p + 8, true);
        const n = kodierung ? gepackt : laenge * BYTES[typ];
        if (p + 12 + n > knotenEnde) throw kaputt();
        if (lesen) props.push({ typ, laenge, kodierung, daten: d.subarray(p + 12, p + 12 + n) });
        p += 12 + n;
      } else throw kaputt();
    }
    const k: FbxKnoten | null = lesen ? { name, props, kinder: [] } : null;
    if (k) {
      if (oben!.k) oben!.k.kinder.push(k);
      else if (name === "C") verbindungen.push(k);
      else objekte.push(k);
    }
    // Kinder: unter einem gelesenen Objekt alle, unter „Objects“ und „Connections“ (oberste Ebene) die gebrauchten;
    // unter „C“ keine
    const kinderLesen = k ? name !== "C" || oben!.k !== null : ebene === 0 && (name === "Objects" || name === "Connections");
    offen.push({ ende: knotenEnde, k, kinderLesen, name });
    o = p;
  }
  return { objekte, verbindungen };
}

// Zahlenfeld als Zahlen (entpackt höchstens so groß wie angegeben). Jedes Feld wird nur einmal entpackt (`schon`),
// und alle zusammen höchstens so viel wie `budget.rest` (dieselbe Grenze wie in fbxVorpruefen) – auch wenn viele Skins
// dasselbe Feld nennen.
interface Entpacken {
  rest: number;
  schon: Map<Feld, ArrayLike<number> | null>;
}
function zahlen(w: Wert | undefined, e: Entpacken): ArrayLike<number> | null {
  if (!w || typeof w !== "object") return null;
  if (e.schon.has(w)) return e.schon.get(w)!;
  const bytes = w.laenge * BYTES[w.typ];
  if (bytes > e.rest) throw new Error(tr("Die gepackten Felder des Skeletts ergäben zusammen zu viel"));
  e.rest -= bytes;
  let aus: ArrayLike<number> | null = null;
  const roh = w.kodierung ? unzlibSync(w.daten, { out: new Uint8Array(bytes) }) : w.daten.slice();
  if (roh.byteLength >= bytes) {
    const puffer = roh.buffer.slice(roh.byteOffset, roh.byteOffset + bytes);
    aus = w.typ === "d" ? new Float64Array(puffer) : w.typ === "f" ? new Float32Array(puffer) : w.typ === "i" ? new Int32Array(puffer) : w.typ === "l" ? Array.from(new BigInt64Array(puffer), Number) : new Uint8Array(puffer);
  }
  e.schon.set(w, aus);
  return aus;
}
const kind = (k: FbxKnoten, name: string) => k.kinder.find((c) => c.name === name);
const kindZahlen = (k: FbxKnoten, name: string, e: Entpacken) => zahlen(kind(k, name)?.props[0], e);
// Properties70 → P "Name" … Werte
function eigenschaft(k: FbxKnoten, name: string): number[] | null {
  const p70 = kind(k, "Properties70");
  const p = p70?.kinder.find((c) => c.name === "P" && c.props[0] === name);
  return p ? (p.props.slice(4).filter((x) => typeof x === "number") as number[]) : null;
}

/** Wie die Kontrollpunkte eines Modells an den Knochen hängen: über ein Skin (je Punkt bis zu vier) oder starr an einem. */
export interface ModellHaut {
  geometrie: number;
  matrix: M4 | null; // Geometrie-Transformation des Modells (null: keine)
  indizes?: Uint16Array; // Skin: je Kontrollpunkt HAUT_JE_PUNKT Knochennummern und Gewichte – geteilt von allen
  gewichte?: Float32Array; //   Modellen derselben Geometrie
  starr?: number; // ohne Skin unter einem Knochen: dieser Knochen
}

/** Was aus einer FBX für die Haut gebraucht wird: Knochen und je Modell (Id wie beim Lader), wie seine Punkte daran hängen. */
export interface FbxSkelett {
  knochen: Knochen[];
  modelle: Map<number, ModellHaut>;
  hinweise: string[];
  /** Kontrollpunkte eines Modells zum Nachschlagen (gemerkt je Geometrie und Matrix); null über der Grenze. */
  suche(m: ModellHaut): PunktSuche | null;
}

// Kontrollpunkte, die zum Nachschlagen höchstens angelegt werden: jede Geometrie zweimal (etwa in zwei Lagen), mindestens
// SUCHE_SOCKEL. Viele Modelle, die eine große Geometrie in je eigener Lage nutzen, kosteten sonst Modelle × Punkte.
const SUCHE_FAKTOR = 2;
const SUCHE_SOCKEL = 4_000_000;

// Geometrie-Transformation eines Modells, wie der Lader sie vor die Punkte setzt (Verschiebung · Drehung · Skalierung)
function geometrieMatrix(modell: FbxKnoten | undefined): M4 | null {
  if (!modell) return null;
  const t = eigenschaft(modell, "GeometricTranslation"), r = eigenschaft(modell, "GeometricRotation"), s = eigenschaft(modell, "GeometricScaling");
  if (!t && !r && !s) return null;
  const ordnung = ["ZYX", "YZX", "XZY", "ZXY", "YXZ", "XYZ"][eigenschaft(modell, "RotationOrder")?.[0] ?? 0] ?? "ZYX";
  const grad = Math.PI / 180;
  const m = new M4();
  if (t) m.multiply(new M4().makeTranslation(t[0], t[1], t[2]));
  if (r) m.multiply(new M4().makeRotationFromEuler(new Euler(r[0] * grad, r[1] * grad, r[2] * grad, ordnung as "XYZ")));
  if (s) m.multiply(new M4().makeScale(s[0], s[1], s[2]));
  return m;
}

/** Skelett und Gewichte aus einer Binär-FBX; null, wenn sie keine Skins enthält (oder eine Text-FBX ist). */
export function fbxSkelettLesen(d: Uint8Array): FbxSkelett | null {
  const baum = baumLesen(d);
  if (!baum) return null;
  const e: Entpacken = { rest: fbxEntpacktGrenze(d.byteLength), schon: new Map() };
  const id = (k: FbxKnoten) => (typeof k.props[0] === "number" ? k.props[0] : NaN);
  const art = (k: FbxKnoten) => (typeof k.props[2] === "string" ? k.props[2] : "");
  const modelle = new Map<number, FbxKnoten>(), geometrien = new Map<number, FbxKnoten>(), formaender = new Map<number, FbxKnoten>();
  for (const k of baum.objekte) (k.name === "Model" ? modelle : k.name === "Geometry" ? geometrien : formaender).set(id(k), k);
  const skins = [...formaender.values()].filter((k) => art(k) === "Skin");
  if (!skins.length) return null;
  // Verbindungen „OO“ Kind → Eltern
  // Doppelte Verbindungen zählen einmal: sonst liefe eine gebaute Datei mit vielen gleichen Zeilen „Cluster → Skin“
  // für jede Wiederholung erneut über alle Gewichte des Clusters
  const eltern = new Map<number, number[]>(), kinder = new Map<number, number[]>();
  const gesehen = new Map<number, Set<number>>();
  for (const c of baum.verbindungen) {
    if (c.props[0] !== "OO" || typeof c.props[1] !== "number" || typeof c.props[2] !== "number") continue;
    const [von, nach] = [c.props[1], c.props[2]];
    const schonNach = gesehen.get(von) ?? gesehen.set(von, new Set()).get(von)!;
    if (schonNach.has(nach)) continue;
    schonNach.add(nach);
    (eltern.get(von) ?? eltern.set(von, []).get(von)!).push(nach);
    (kinder.get(nach) ?? kinder.set(nach, []).get(nach)!).push(von);
  }
  const hinweise: string[] = [];
  // Je Cluster nur der erste Skin, der ihn nennt (in echten Dateien gehört er zu genau einem): eine Datei mit vielen
  // Skins auf demselben Cluster kostet so nicht Skins × Indizes
  const clusterSkin = new Map<number, number>();
  for (const skin of skins) for (const c of kinder.get(id(skin)) ?? []) if (!clusterSkin.has(c)) clusterSkin.set(c, id(skin));
  const clusterVon = (skin: FbxKnoten) => (kinder.get(id(skin)) ?? []).filter((c) => clusterSkin.get(c) === id(skin));
  // Knochen: jedes Modell, an dem ein Cluster hängt – in der Reihenfolge der Cluster, Name und Bindepose vom ersten
  const knochenNr = new Map<number, number>();
  const knochen: { name: string; modell: number; bindung: Matrix4 }[] = [];
  const clusterKnochen = new Map<number, number>();
  knochenSuche: for (const skin of skins)
    for (const c of clusterVon(skin)) {
      const cl = formaender.get(c);
      if (!cl || art(cl) !== "Cluster") continue;
      const modell = (kinder.get(c) ?? []).find((m) => modelle.has(m));
      if (modell === undefined) continue;
      let nr = knochenNr.get(modell);
      if (nr === undefined) {
        const link = kindZahlen(cl, "TransformLink", e);
        if (!link || link.length < 16) continue;
        if (knochen.length >= HAUT_KNOCHEN_MAX) {
          hinweise.push(tr`Mehr als ${HAUT_KNOCHEN_MAX.toLocaleString(gebiet())} Knochen – der Rest wird nicht gelesen.`);
          break knochenSuche;
        }
        nr = knochen.length;
        knochenNr.set(modell, nr);
        knochen.push({ name: String(modelle.get(modell)!.props[1] ?? ""), modell, bindung: Array.from(link).slice(0, 16) });
      }
      clusterKnochen.set(c, nr);
    }
  // Nächster Knochen über einem Modell (−1: keiner, auch bei einer Schleife). Gemerkt je Modell: jede Kette wird nur
  // einmal gegangen – eine Datei mit langen Ketten aus Nicht-Knochen kostet so linear statt quadratisch
  const elternModell = (m: number) => (eltern.get(m) ?? []).find((x) => modelle.has(x));
  const darueber = new Map<number, number>();
  const knochenDarueber = (start: number): number => {
    const weg: number[] = [], besucht = new Set<number>();
    let e = -1;
    for (let m: number | undefined = start; m !== undefined; ) {
      const bekannt = darueber.get(m);
      if (bekannt !== undefined) {
        e = bekannt;
        break;
      }
      if (besucht.has(m)) break;
      besucht.add(m);
      weg.push(m);
      const p = elternModell(m);
      const nr = p === undefined ? undefined : knochenNr.get(p);
      if (nr !== undefined) {
        e = nr;
        break;
      }
      m = p;
    }
    for (const x of weg) darueber.set(x, e);
    return e;
  };
  // Eckpunkte je Geometrie nur einmal entpacken (mehrere Modelle können eine Geometrie teilen)
  const eckenJe = new Map<number, ArrayLike<number> | null>();
  const eckenVon = (g: number) => {
    if (!eckenJe.has(g)) eckenJe.set(g, kindZahlen(geometrien.get(g)!, "Vertices", e)); // sprache: fest
    return eckenJe.get(g)!;
  };
  // Eltern: nächstes Modell darüber, das selbst ein Knochen ist
  const liste: Knochen[] = knochen.map((k) => ({ name: k.name, eltern: knochenDarueber(k.modell), bindung: k.bindung }));
  // Je Geometrie der erste Skin (wie der Lader) – ihre Gewichte gelten für alle Modelle dieser Geometrie
  const aus = new Map<number, ModellHaut>();
  const mitSkin = new Set<number>();
  for (const skin of skins) {
    const geoId = (eltern.get(id(skin)) ?? []).find((g) => geometrien.has(g));
    if (geoId === undefined || mitSkin.has(geoId)) continue;
    const ecken = eckenVon(geoId);
    if (!ecken) continue;
    mitSkin.add(geoId);
    const n = Math.floor(ecken.length / 3);
    // je Kontrollpunkt die vier größten Gewichte
    const ind = new Uint16Array(n * HAUT_JE_PUNKT), gew = new Float32Array(n * HAUT_JE_PUNKT);
    for (const c of clusterVon(skin)) {
      const nr = clusterKnochen.get(c);
      if (nr === undefined) continue;
      const cl = formaender.get(c)!;
      const ix = kindZahlen(cl, "Indexes", e), w = kindZahlen(cl, "Weights", e); // sprache: fest
      if (!ix || !w) continue;
      for (let j = 0; j < Math.min(ix.length, w.length); j++) {
        const p = ix[j], g = w[j];
        if (!(p >= 0 && p < n) || !(g > 0)) continue;
        // in die vier Plätze einsortieren (absteigend)
        const an = p * HAUT_JE_PUNKT;
        let k = HAUT_JE_PUNKT - 1;
        if (g <= gew[an + k]) continue;
        while (k > 0 && gew[an + k - 1] < g) {
          gew[an + k] = gew[an + k - 1];
          ind[an + k] = ind[an + k - 1];
          k--;
        }
        gew[an + k] = g;
        ind[an + k] = nr;
      }
    }
    for (let i = 0; i < n; i++) {
      const a = i * HAUT_JE_PUNKT;
      const s = gew[a] + gew[a + 1] + gew[a + 2] + gew[a + 3];
      if (s > 0) for (let k = 0; k < HAUT_JE_PUNKT; k++) gew[a + k] /= s;
    }
    for (const m of eltern.get(geoId) ?? []) if (modelle.has(m) && !aus.has(m)) aus.set(m, { geometrie: geoId, matrix: geometrieMatrix(modelle.get(m)), indizes: ind, gewichte: gew });
  }
  // Starre Anbauteile (Schulterplatte, Waffe …): ein Netz-Modell ohne Skin, das unter einem Knochen hängt, folgt ganz
  // diesem Knochen – Gewicht 1 an jedem Kontrollpunkt
  for (const [mid, modell] of modelle) {
    if (aus.has(mid) || art(modell) !== "Mesh") continue;
    const nr = knochenDarueber(mid);
    const geoId = (kinder.get(mid) ?? []).find((g) => geometrien.has(g));
    if (nr < 0 || geoId === undefined || !eckenVon(geoId)) continue;
    aus.set(mid, { geometrie: geoId, matrix: geometrieMatrix(modell), starr: nr });
  }
  // Nachschlagen: je Geometrie und Matrix einmal, zusammen höchstens SUCHE_FAKTOR × alle Kontrollpunkte
  let alle = 0;
  for (const g of new Set([...aus.values()].map((m) => m.geometrie))) alle += Math.floor(eckenVon(g)!.length / 3);
  let suchRest = Math.max(SUCHE_SOCKEL, SUCHE_FAKTOR * alle);
  const suchen = new Map<string, PunktSuche | null>();
  let gemeldet = false;
  const suche = (m: ModellHaut): PunktSuche | null => {
    const schluessel = `${m.geometrie}|${m.matrix ? m.matrix.elements.join(",") : ""}`;
    let s = suchen.get(schluessel);
    if (s !== undefined) return s;
    const ecken = eckenVon(m.geometrie)!;
    const n = Math.floor(ecken.length / 3);
    if (n > suchRest) {
      if (!gemeldet) hinweise.push(tr("Viele Teile nutzen dieselbe Form in verschiedenen Lagen – einige davon kommen ohne Knochen."));
      gemeldet = true;
      s = null;
    } else {
      suchRest -= n;
      s = new PunktSuche(kontrollpunkte(ecken, m.matrix));
    }
    suchen.set(schluessel, s);
    return s;
  };
  return { knochen: liste, modelle: aus, hinweise, suche };
}

// Kontrollpunkte als Float32, wie der Lader sie ablegt (bei Geometrie-Transformation: danach)
function kontrollpunkte(ecken: ArrayLike<number>, vorher: M4 | null): Float32Array {
  const n = Math.floor(ecken.length / 3);
  const punkte = new Float32Array(n * 3);
  const v = new Vector3();
  for (let i = 0; i < n; i++) {
    v.set(Math.fround(ecken[3 * i]), Math.fround(ecken[3 * i + 1]), Math.fround(ecken[3 * i + 2]));
    if (vorher) v.applyMatrix4(vorher);
    punkte[3 * i] = v.x;
    punkte[3 * i + 1] = v.y;
    punkte[3 * i + 2] = v.z;
  }
  return punkte;
}

/**
 * Haut für die Punkte eines Lader-Netzes (`roh`: Punkte der Lader-Geometrie vor der Weltmatrix, gleiche Reihenfolge
 * wie das Netzteil). `fehlend`: Punkte ohne Gegenstück unter den Kontrollpunkten. Alle Teile einer Datei teilen
 * dieselbe Knochenliste.
 */
export function hautFuerPunkte(s: FbxSkelett, modellId: number, roh: ArrayLike<number>): { haut: Haut; fehlend: number } | null {
  const m = s.modelle.get(modellId);
  if (!m) return null;
  const suche = s.suche(m);
  if (!suche) return null;
  const n = Math.floor(roh.length / 3);
  const f = new Float32Array(3), fb = new Uint32Array(f.buffer);
  const indizes = new Uint16Array(n * HAUT_JE_PUNKT), gewichte = new Float32Array(n * HAUT_JE_PUNKT);
  let fehlend = 0;
  for (let i = 0; i < n; i++) {
    f[0] = roh[3 * i];
    f[1] = roh[3 * i + 1];
    f[2] = roh[3 * i + 2];
    const j = suche.finden(fb[0], fb[1], fb[2]);
    if (j < 0) {
      fehlend++;
      continue;
    }
    if (m.starr !== undefined) {
      indizes[i * HAUT_JE_PUNKT] = m.starr;
      gewichte[i * HAUT_JE_PUNKT] = 1;
      continue;
    }
    indizes.set(m.indizes!.subarray(j * HAUT_JE_PUNKT, (j + 1) * HAUT_JE_PUNKT), i * HAUT_JE_PUNKT);
    gewichte.set(m.gewichte!.subarray(j * HAUT_JE_PUNKT, (j + 1) * HAUT_JE_PUNKT), i * HAUT_JE_PUNKT);
  }
  return { haut: { knochen: s.knochen, indizes, gewichte }, fehlend };
}
