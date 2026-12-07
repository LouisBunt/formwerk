// Konstruktionsebenen in der App: Ableiten aus der Kern-Info (app/infos.ts, je Handle zwischengespeichert),
// Anzeige-Daten und der Haken fürs Nachführen in uebernehmen (app/zustand.ts, wie regionen.ts als Zwischenspeicher).
//
// - quelleFuer: liefert dem reinen Ableiten (szene/ebenen.ts) Flächen und Kanten in Weltlage – aus der Info des Handles,
//   ohne Info aus den Bezugsrahmen des Erzeugers (bezugsFlaechen), sonst „unbekannt“. Bei Winkel-Ebenen sagt das
//   Anzeige-Netz, auf welcher Seite der Kante die Bezugsfläche liegt (seitenPunkt – der Schwerpunkt läge bei L- und
//   U-förmigen Flächen oft jenseits der Kante).
// - ebenenAnzeige (Signal): je sichtbarer Ebene die gezeigte Lage (abgeleitet bzw. gespeichert), verwaist samt Grund,
//   Rechteckmitte (Projektion des Flächenschwerpunkts) und Größe (`groesse` bzw. 1,2 × größte Ausdehnung der
//   Bezugsfläche(n), 20–400 mm). Fehlt eine Info oder ein Netz, rechnet sie nach, sobald es da ist.
// - Die zuletzt abgeleitete Lage je Ebene merkt sie sich: der Haken friert damit ein, wenn der Bezug verloren geht.
// - ebenenAktuell: wartet die Infos ab und liefert die abgeleiteten Lagen – Speichern und Fern sehen so eine gültige Ebene.

import { effect, signal } from "@preact/signals";
import type { Ebene, Handle, Info, Matrix4, Netz, Tag, Vec3 } from "../kern2/protokoll.ts";
import { type AbleitQuelle, BETT_EBENE, ebeneAbleiten, type EbenenBezug, type EbenenObjekt, lageAus, type NachfuehrHilfe } from "../szene/ebenen.ts";
import type { Szene } from "../szene/szene.ts";
import { anwenden, aufEbene, ausEbene, einheit, invers, kreuz, mal, minus, plus, punkt, richtungAnwenden } from "../werkzeuge/mathe.ts";
import { infoFertig, infosHalten, infoVon } from "./infos.ts";
import { ebenenHilfeSetzen, k, kernBereit, zustand } from "./zustand.ts";
import { tr } from "../sprache/sprache.ts";

export interface EbenenAnzeige {
  ebene: Ebene;
  mitte: Vec3; // Rechteckmitte (in der Ebene)
  groesse: number; // Kantenlänge des Rechtecks, mm
  verwaist?: string; // Grund (gespeichert verwaist oder Bezug gerade nicht ableitbar)
  folgt?: string; // Name des Bezugsobjekts („folgt ‚Platte‘“)
}
export const ebenenAnzeige = signal<ReadonlyMap<string, EbenenAnzeige>>(new Map());

export const GROESSE_MIN = 20;
export const GROESSE_MAX = 400;
const GROESSE_OHNE = 100; // fixierte Ebene ohne gespeicherte Größe, oder solange das Netz fehlt
const BODEN_ANZEIGE = 200; // Ebenen mit Bezug „Boden“ (früher „Bett“): seit 0.8.6 ohne Druckbett fest 200 mm
const groesseAus = (ausdehnung: number) => Math.min(GROESSE_MAX, Math.max(GROESSE_MIN, 1.2 * ausdehnung));

// ── Quelle für das Ableiten ────────────────────────────────────────────────────────────────────────────────────────

const weltEbene = (m: Matrix4, e: Ebene): Ebene => ({ ursprung: anwenden(m, e.ursprung), normale: einheit(richtungAnwenden(m, e.normale)), xRichtung: einheit(richtungAnwenden(m, e.xRichtung)) });

// Flächen und Kanten der Szene `s` in Weltlage. `info` liefert die Kern-Info eines Handles, sofern schon da.
export function quelleFuer(s: Szene, info: (h: Handle) => Info | undefined = infoFertig): AbleitQuelle {
  return {
    flaeche(objekt, tag) {
      const o = s.objekte.get(objekt);
      if (o?.art !== "koerper") return "fehlt";
      const i = info(o.handle);
      if (!i) {
        // Ohne Info: der Bezugsrahmen des Erzeugers (n = u × v nach außen) beschreibt die Fläche genau
        const r = o.erzeuger?.bezugsFlaechen?.find((b) => b.tag === tag)?.rahmen;
        if (!r) return null;
        const n = einheit(kreuz(r.u, r.v));
        return { ebene: weltEbene(o.platzierung, { ursprung: r.ursprung, normale: n, xRichtung: einheit(r.u) }), mitte: anwenden(o.platzierung, r.ursprung) };
      }
      const f = i.flaechen.find((x) => x.tag === tag);
      if (!f) return "fehlt";
      if (f.typ !== "eben" || !f.ebene) return "uneben";
      return { ebene: weltEbene(o.platzierung, f.ebene), mitte: anwenden(o.platzierung, f.mitte) };
    },
    kante(objekt, tag) {
      const o = s.objekte.get(objekt);
      if (o?.art !== "koerper") return "fehlt";
      const i = info(o.handle);
      if (!i) return null;
      const e = i.kanten.find((x) => x.tag === tag);
      if (!e) return "fehlt";
      if (e.typ !== "linie") return "krumm";
      return { a: anwenden(o.platzierung, e.a), b: anwenden(o.platzierung, e.b) };
    },
    lage(objekt) {
      const o = s.objekte.get(objekt);
      return o?.art === "koerper" ? lageAus(o.platzierung) : null;
    },
    ebene(objekt) {
      const o = s.objekte.get(objekt);
      return o?.art === "ebene" ? o.ebene : null;
    },
    // Seite der Bezugsfläche an der Kante (Winkel) aus dem Anzeige-Netz; ohne Kern gilt der Schwerpunkt
    seite(objekt, tag, a, b) {
      const o = s.objekte.get(objekt);
      if (o?.art !== "koerper") return null;
      const n = netzVon(o.handle);
      if (!n) return kernBereit.peek() ? undefined : null;
      return seitenPunkt(n, o.platzierung, tag, a, b);
    },
  };
}

// Ein Punkt der ebenen Fläche `tag` dicht an der geraden Kante a–b (Welt, Netz lokal unter m): das Dreieck der Fläche,
// das mit einer Seite auf der Kante liegt, liefert seine dritte Ecke – sie liegt sicher auf der Flächenseite. null:
// kein solches Dreieck, die Fläche grenzt also nicht an die Kante (eine nur koplanare Fläche woanders am Körper).
export function seitenPunkt(n: Pick<Netz, "positionen" | "indizes" | "flaechen">, m: Matrix4, tag: Tag, a: Vec3, b: Vec3): Vec3 | null {
  const f = n.flaechen.find((x) => x.tag === tag);
  if (!f) return null;
  const inv = invers(m);
  const al = anwenden(inv, a), bl = anwenden(inv, b);
  const u = minus(bl, al), l2 = punkt(u, u);
  if (!(l2 > 0)) return null;
  const tol = Math.max(1e-3, 1e-6 * Math.max(Math.hypot(...al), Math.hypot(...bl))); // Netz in Float32
  const aufKante = (p: Vec3) => {
    const s = punkt(minus(p, al), u) / l2;
    return s >= -1e-6 && s <= 1 + 1e-6 && Math.hypot(...minus(p, plus(al, mal(u, s)))) <= tol;
  };
  for (let i = f.start; i + 2 < f.start + f.anzahl; i += 3) {
    const ecken = [0, 1, 2].map((j) => {
      const q = n.indizes[i + j] * 3;
      return [n.positionen[q], n.positionen[q + 1], n.positionen[q + 2]] as Vec3;
    });
    const auf = ecken.map(aufKante);
    if (auf.filter(Boolean).length === 2) return anwenden(m, ecken[auf.indexOf(false)]);
  }
  return null;
}

// Handles, deren Info ein Bezug braucht
const bezugsHandles = (s: Szene, b: EbenenBezug): Handle[] =>
  b.ziele.flatMap((z) => {
    const o = s.objekte.get(z.objekt);
    return o?.art === "koerper" ? [o.handle] : [];
  });

// ── Zwischenspeicher: zuletzt abgeleitete Lage, Netze für die Ausdehnung ───────────────────────────────────────────
const letzte = new Map<string, Ebene>();
export const letzteLage = (id: string): Ebene | undefined => letzte.get(id);

const netze = new Map<Handle, Promise<Netz>>();
const fertigeNetze = new Map<Handle, Netz>();
function netzVon(h: Handle): Netz | undefined {
  const da = fertigeNetze.get(h);
  if (da || !kernBereit.peek()) return da;
  if (!netze.has(h)) {
    const p = k().anfrage("tessellieren", { handle: h, qualitaet: "anzeige" });
    netze.set(h, p);
    p.then(
      (n) => {
        fertigeNetze.set(h, n);
        if (fertigeNetze.size > 64) {
          const alt = fertigeNetze.keys().next().value!;
          fertigeNetze.delete(alt);
          netze.delete(alt);
        }
        nachrechnen();
      },
      () => netze.delete(h),
    );
  }
  return undefined;
}
// Das Netz abwarten (Winkel-Befehl, Speichern, Fern); undefined: ohne Kern bzw. fehlgeschlagen
export function netzHolen(h: Handle): Promise<Netz | undefined> {
  const da = netzVon(h);
  const p = netze.get(h);
  return da ? Promise.resolve(da) : p ? p.then((n) => n, () => undefined) : Promise.resolve(undefined);
}

// Größte Ausdehnung einer Fläche in der Ebene `e` (mm) aus dem Netz – null, solange es fehlt
function ausdehnung(s: Szene, objekt: string, tag: Tag, e: Ebene): number | null {
  const o = s.objekte.get(objekt);
  if (o?.art !== "koerper") return null;
  const n = netzVon(o.handle);
  if (!n) return null;
  const f = n.flaechen.find((x) => x.tag === tag);
  if (!f) return null;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let i = f.start; i < f.start + f.anzahl; i++) {
    const j = n.indizes[i] * 3;
    const [u, v] = aufEbene(e, anwenden(o.platzierung, [n.positionen[j], n.positionen[j + 1], n.positionen[j + 2]]));
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  return u0 <= u1 ? Math.max(u1 - u0, v1 - v0) : null;
}

const aufEbeneLot = (e: Ebene, p: Vec3): Vec3 => ausEbene(e, ...aufEbene(e, p));

// Mitte und Größe des Rechtecks für eine (abgeleitete) Ebene mit diesem Bezug
export function rechteckFuer(s: Szene, e: Ebene, b: EbenenBezug | undefined, groesse: number | undefined, anzeige: ReadonlyMap<string, EbenenAnzeige> = ebenenAnzeige.peek()): { mitte: Vec3; groesse: number } {
  const q = quelleFuer(s);
  if (!b) return { mitte: e.ursprung, groesse: groesse ?? GROESSE_OHNE };
  if (b.art === "bett") return { mitte: aufEbeneLot(e, BETT_EBENE.ursprung), groesse: groesse ?? groesseAus(BODEN_ANZEIGE) };
  if (b.art === "ebene") {
    const z = anzeige.get(b.ziele[0]?.objekt ?? "");
    return { mitte: z ? aufEbeneLot(e, z.mitte) : e.ursprung, groesse: groesse ?? z?.groesse ?? GROESSE_OHNE };
  }
  // Flächen: bei Winkel nur die Bezugsfläche (Ziel 1), sonst alle
  const flaechen = b.art === "winkel" ? b.ziele.slice(1) : b.ziele;
  const mitten: Vec3[] = [];
  let aus = 0;
  let fehlt = false;
  for (const z of flaechen) {
    if (z.tag === undefined) continue;
    const f = q.flaeche(z.objekt, z.tag);
    if (f && typeof f === "object") mitten.push(aufEbeneLot(e, f.mitte));
    const a = ausdehnung(s, z.objekt, z.tag, e);
    if (a === null) fehlt = true;
    else aus = Math.max(aus, a);
  }
  const mitte = mitten.length ? mal(mitten.reduce((x, y) => plus(x, y), [0, 0, 0] as Vec3), 1 / mitten.length) : e.ursprung;
  return { mitte, groesse: groesse ?? (fehlt || aus === 0 ? GROESSE_OHNE : groesseAus(aus)) };
}

// ── Anzeige ableiten ───────────────────────────────────────────────────────────────────────────────────────────────
let szeneJetzt: Szene | null = null;
// die Infos aller Bezugskörper zugleich halten (infos.ts) – sonst verdrängten sich große Körper und
// das Nachrechnen fragte sie im Kreis
const HALTER = {};
function rechnen(s: Szene) {
  const q = quelleFuer(s);
  const aus = new Map<string, EbenenAnzeige>();
  const alt = ebenenAnzeige.peek();
  // Ketten: eine Ebene als Bezug zuerst (sie liefert Lage und Rechteck)
  const ebenen = [...s.objekte.values()].filter((o): o is EbenenObjekt => o.art === "ebene");
  infosHalten(HALTER, ebenen.flatMap((o) => (o.bezug && !o.verwaist ? bezugsHandles(s, o.bezug) : [])));
  const fertig = new Set<string>();
  const lage = new Map<string, Ebene>();
  const quelle: AbleitQuelle = { ...q, ebene: (id) => lage.get(id) ?? q.ebene(id) };
  for (let runde = 0; runde <= ebenen.length && fertig.size < ebenen.length; runde++)
    for (const o of ebenen) {
      if (fertig.has(o.id)) continue;
      const b = o.bezug;
      if (b?.art === "ebene" && b.ziele[0] && !fertig.has(b.ziele[0].objekt) && ebenen.some((x) => x.id === b.ziele[0].objekt) && runde < ebenen.length) continue;
      fertig.add(o.id);
      let ebene = o.ebene;
      let verwaist: string | undefined;
      if (b && !o.verwaist) {
        const r = ebeneAbleiten(b, quelle);
        if (r && "ebene" in r) {
          ebene = r.ebene;
          letzte.set(o.id, ebene);
        } else if (r) verwaist = r.grund;
        else for (const h of bezugsHandles(s, b)) if (!infoFertig(h) && kernBereit.peek()) void infoVon(h).then(nachrechnen, () => {});
      } else if (b && o.verwaist) verwaist = tr("Bezug verloren – neu anhängen oder fixieren");
      lage.set(o.id, ebene);
      const ziel = b?.ziele[0] ? s.objekte.get(b.ziele[0].objekt) : undefined;
      const r = rechteckFuer(s, ebene, b, o.groesse, new Map([...alt, ...aus]));
      aus.set(o.id, { ebene, ...r, ...(verwaist && { verwaist }), ...(b && ziel && { folgt: ziel.name }), ...(b?.art === "bett" && { folgt: tr("Boden") }) });
    }
  ebenenAnzeige.value = aus;
}
function nachrechnen() {
  const s = zustand.peek().szene;
  if (s === szeneJetzt || szeneJetzt === null) rechnen(s);
}

// Die gezeigte Lage einer Ebene (Zeichnen auf ihr, Fern): abgeleitet, sonst gespeichert
export function ebeneJetzt(id: string): Ebene | undefined {
  const a = ebenenAnzeige.peek().get(id);
  if (a) return a.ebene;
  const o = zustand.peek().szene.objekte.get(id);
  return o?.art === "ebene" ? o.ebene : undefined;
}

// Alle Infos abwarten, dann ableiten: Lage und Zustand je Ebene mit Bezug (Speichern, Fern)
export async function ebenenAktuell(s: Szene = zustand.peek().szene): Promise<Map<string, { ebene: Ebene; grund?: string }>> {
  const hs = new Set<Handle>();
  const netzHs = new Set<Handle>(); // Winkel: die Seite der Bezugsfläche kommt aus ihrem Netz
  for (const o of s.objekte.values())
    if (o.art === "ebene" && o.bezug && !o.verwaist) {
      for (const h of bezugsHandles(s, o.bezug)) hs.add(h);
      if (o.bezug.art === "winkel") for (const h of bezugsHandles(s, { ...o.bezug, ziele: o.bezug.ziele.slice(1) })) netzHs.add(h);
    }
  const infos = new Map<Handle, Info>();
  await Promise.all([...[...hs].map(async (h) => infos.set(h, await infoVon(h))), ...[...netzHs].map(netzHolen)]);
  const q = quelleFuer(s, (h) => infos.get(h) ?? infoFertig(h));
  const aus = new Map<string, { ebene: Ebene; grund?: string }>();
  const lage = new Map<string, Ebene>();
  const quelle: AbleitQuelle = { ...q, ebene: (id) => lage.get(id) ?? q.ebene(id) };
  const ebenen = [...s.objekte.values()].filter((o): o is EbenenObjekt => o.art === "ebene");
  for (let runde = 0; runde <= ebenen.length && aus.size < ebenen.length; runde++)
    for (const o of ebenen) {
      if (aus.has(o.id)) continue;
      const b = o.bezug;
      if (b?.art === "ebene" && b.ziele[0] && !aus.has(b.ziele[0].objekt) && ebenen.some((x) => x.id === b.ziele[0].objekt) && runde < ebenen.length) continue;
      const r = b && !o.verwaist ? ebeneAbleiten(b, quelle) : null;
      const e = r && "ebene" in r ? r.ebene : o.ebene;
      lage.set(o.id, e);
      aus.set(o.id, { ebene: e, ...(r && "grund" in r && { grund: r.grund }) });
    }
  return aus;
}

// Der Haken für uebernehmen (szene/ebenen.ts ebenenNachfuehren): Quelle aus den schon geholten Infos, eingefroren wird
// die zuletzt abgeleitete Lage
export const nachfuehrHilfe: NachfuehrHilfe = { quelle: (s) => quelleFuer(s), letzte: letzteLage };

let stopp: (() => void) | null = null;
export function ebenenStarten() {
  ebenenHilfeSetzen(nachfuehrHilfe);
  stopp?.();
  stopp = effect(() => {
    void kernBereit.value;
    const s = zustand.value.szene;
    szeneJetzt = s;
    rechnen(s);
  });
}

// Tests: Zwischenspeicher leeren
export function ebenenVergessen() {
  letzte.clear();
  netze.clear();
  fertigeNetze.clear();
}

// Punkt auf die Ebene loten (Klick auf eine Konstruktionsebene)
export const aufDieEbene = (e: Ebene, p: Vec3): Vec3 => minus(p, mal(e.normale, punkt(minus(p, e.ursprung), e.normale)));
