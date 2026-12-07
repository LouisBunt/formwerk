// Verlauf im Projekt: Beim Speichern wandern die letzten Schritte mit ins Projekt, beim
// Öffnen ist Rückgängig wieder da. Datei `Formwerk/verlauf.json` im 3MF (neben Metadata/formwerk.json – eine ältere
// App lässt sie einfach liegen):
//   { version: 1, aktuell, schritte: [{ name, quelle?, client?, zeit?, nurAuswahl?, objekte?, entfernt?,
//     reihenfolge?, gruppen?, komponenten?, variablen?, rezepte?, rezepteReihe?, rezepteNeu?, auswahl? }] }
// Rezepte: ändert ein Schritt nur einige, stehen die Reihe (Ids) und nur die geänderten in der Datei (rezepteReihe +
// rezepteNeu, eine ältere App lässt beide liegen); die übrigen kommen vom Nachbarn. Ihre Bytes zählen gegen die Grenze.
// Der jetzige Schritt (`aktuell`) ist die Szene aus formwerk.json; jeder andere trägt nur den Unterschied zu seinem
// Nachbarn in Richtung des jetzigen (Undo-Schritte zum nächsten, Redo-Schritte zum vorigen): neue und geänderte Objekte
// ganz, entfernte als Id, die Reihenfolge nur, wenn sie sich nicht von selbst ergibt. Shapes und Netze liegen
// inhaltsadressiert bei denen der Szene (Formwerk/shapes, Formwerk/netze) – gemeinsame also nur einmal.
// Grenzen: höchstens VERLAUF_GRENZEN.schritte Schritte und VERLAUF_GRENZEN.bytes zusätzliche Shape-/Netz-Bytes; was
// darüber liegt, fällt vom fernen Ende weg. Fehlt beim Öffnen ein Shape oder passt ein Schritt nicht zum Schema, fällt
// er samt allen ferneren weg (Hinweis), das Projekt öffnet trotzdem. Zwischenstände von Stapeln (Teilschritte)
// bleiben in der Sitzung.
// Rein bis auf die Hilfen, die projektSchreiben/projektLesen (app/projekt.ts) hereinreichen – kein Kern, keine Signale.

import { z } from "zod";
import { Rezept } from "../daten/rezept.ts";
import { Explosion, Gelenk, Gruppe, Komponente, type NetzRef, Objekt, type ShapeRef, Variable, VERWORFEN_GRENZE, verworfeneFelder } from "../daten/schema.ts";
import type { Handle } from "../kern2/protokoll.ts";
import { type Auswahl, brauchtBasis, LEERE_AUSWAHL, type NetzDaten, type Szene, type SzObjekt, type Zustand } from "./szene.ts";
import type { Eintrag } from "./verlauf.ts";
import { tr } from "../sprache/sprache.ts";

export const VERLAUF_DATEI = "Formwerk/verlauf.json";
const utf8 = new TextEncoder();
// die letzten 30 Schritte, höchstens 64 MB zusätzlich (Tests dürfen die Bytes für den Kürzen-Fall senken)
export const VERLAUF_GRENZEN = { schritte: 30, bytes: 64 * 2 ** 20 };

const Teil = z.object({ objekt: z.string().min(1).max(256), art: z.enum(["flaeche", "kante", "element"]), tag: z.number().int().positive() });
const SchrittDatei = z.object({
  name: z.string().max(500),
  quelle: z.enum(["nutzer", "fern"]).optional(),
  client: z.string().max(100).optional(),
  zeit: z.string().max(40).optional(),
  nurAuswahl: z.literal(true).optional(),
  // Objekte prüft verlaufVormerken einzeln (ein kaputtes kostet nur seinen Schritt), darum hier offen
  objekte: z.array(z.unknown()).optional(),
  entfernt: z.array(z.string().min(1).max(256)).optional(),
  reihenfolge: z.array(z.string().min(1).max(256)).optional(),
  gruppen: z.array(Gruppe).optional(),
  komponenten: z.array(Komponente).optional(),
  variablen: z.array(Variable).optional(),
  rezepte: z.array(Rezept).optional(),
  rezepteReihe: z.array(z.string().min(1).max(64)).optional(),
  rezepteNeu: z.array(Rezept).optional(),
  gelenke: z.array(Gelenk).optional(),
  explosion: Explosion.nullable().optional(),
  auswahl: z.object({ objekte: z.array(z.string().min(1).max(256)), teile: z.array(Teil) }).optional(),
});
type SchrittDatei = z.infer<typeof SchrittDatei>;
const VerlaufDateiSchema = z.object({ version: z.literal(1), aktuell: z.number().int().min(0), schritte: z.array(SchrittDatei).min(1) }).refine((v) => v.aktuell < v.schritte.length, tr("aktuell außerhalb der Schritte"));

// ── Schreiben ────────────────────────────────────────────────────────────────────────────────────────────

export interface SchreibHilfen {
  shapeRef(h: Handle): Promise<ShapeRef>;
  netzRef(n: NetzDaten): Promise<NetzRef>;
  dateien: Record<string, Uint8Array>; // gemeinsam mit der Szene – was hier neu dazukommt, zählt gegen die Grenze
}

// SzObjekt → Objekt der Datei wie in projektSchreiben (Konstruktionsebenen mit ihrer gespeicherten Lage)
async function alsDatei(o: SzObjekt, h: SchreibHilfen): Promise<Objekt> {
  if (o.art === "netz") return { ...o, netz: await h.netzRef(o.netz) };
  if (!("handle" in o)) return o as Objekt;
  const shape = await h.shapeRef(o.handle);
  if (o.art === "koerper") {
    const { handle: _h, basisHandle, ...rest } = o;
    const basis = basisHandle !== undefined && brauchtBasis(o) ? await h.shapeRef(basisHandle) : undefined; // wie projektSchreiben
    return { ...rest, shape, ...(basis && { basis }) };
  }
  const { handle: _h, ...rest } = o;
  return { ...rest, shape } as Objekt;
}

const gleicheListe = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// Unterschied von N (Nachbar Richtung jetzt) zu S (dieser Schritt) – was man an N anwenden muss, um S zu bekommen
async function deltaSchreiben(s: Zustand, n: Zustand, h: SchreibHilfen): Promise<Omit<SchrittDatei, "name">> {
  const geaendert: SzObjekt[] = [];
  for (const [id, o] of s.szene.objekte) if (n.szene.objekte.get(id) !== o) geaendert.push(o);
  const entfernt = [...n.szene.objekte.keys()].filter((id) => !s.szene.objekte.has(id));
  // So stünde die Reihenfolge nach dem Anwenden: N ohne Entfernte, dann die neuen in S-Reihenfolge
  const von = [...n.szene.objekte.keys()].filter((id) => s.szene.objekte.has(id));
  for (const o of geaendert) if (!n.szene.objekte.has(o.id)) von.push(o.id);
  const ziel = [...s.szene.objekte.keys()];
  const d: Omit<SchrittDatei, "name"> = {};
  if (geaendert.length) d.objekte = await Promise.all(geaendert.map((o) => alsDatei(o, h)));
  if (entfernt.length) d.entfernt = entfernt;
  if (!gleicheListe(von, ziel)) d.reihenfolge = ziel;
  if (s.szene.gruppen !== n.szene.gruppen) d.gruppen = [...s.szene.gruppen];
  if (s.szene.komponenten !== n.szene.komponenten) d.komponenten = [...s.szene.komponenten];
  if (s.szene.variablen !== n.szene.variablen) d.variablen = [...s.szene.variablen];
  if (s.szene.rezepte !== n.szene.rezepte) {
    const liste = s.szene.rezepte ?? [];
    const nachbar = new Map((n.szene.rezepte ?? []).map((r) => [r.id, r]));
    const neu = liste.filter((r) => nachbar.get(r.id) !== r);
    if (neu.length === liste.length) d.rezepte = [...liste];
    else (d.rezepteReihe = liste.map((r) => r.id)), (d.rezepteNeu = neu);
  }
  if (s.szene.gelenke !== n.szene.gelenke) d.gelenke = [...(s.szene.gelenke ?? [])];
  if (s.szene.explosion !== n.szene.explosion) d.explosion = s.szene.explosion ?? null;
  if (s.auswahl.objekte.length || s.auswahl.teile.length) d.auswahl = { objekte: [...s.auswahl.objekte], teile: s.auswahl.teile.map((t) => ({ objekt: t.objekt, art: t.art, tag: t.tag })) };
  return d;
}

const meta = (e: Eintrag): Pick<SchrittDatei, "name" | "quelle" | "client" | "zeit" | "nurAuswahl"> => ({
  name: e.name,
  ...(e.quelle && { quelle: e.quelle }),
  ...(e.client !== undefined && { client: e.client }),
  ...(e.zeit !== undefined && { zeit: new Date(e.zeit).toISOString() }),
  ...(e.nurAuswahl && { nurAuswahl: true as const }),
});

// Verlauf → verlauf.json (null: nichts außer dem jetzigen Schritt). Nächste Schritte zuerst: Undo, dann Redo; was über
// die Grenzen ginge, fällt vom fernen Ende weg – samt den Dateien, die nur dieser Schritt mitgebracht hätte.
export async function verlaufSchreiben(v: { eintraege: readonly Eintrag[]; aktuell: number }, h: SchreibHilfen): Promise<Uint8Array | null> {
  const { eintraege, aktuell } = v;
  const groesse = (keys: Iterable<string>) => [...keys].reduce((s, k) => s + (h.dateien[k]?.byteLength ?? 0), 0);
  let frei = VERLAUF_GRENZEN.schritte;
  let bytes = 0;
  let voll = false; // Bytes reichen nicht bzw. ein Shape ging nicht: danach nichts mehr (auch keine Redo-Seite – die
  //                    Ref-Zuordnung in projektSchreiben kennt die eben wieder entfernten Dateien noch)
  const delta = new Map<number, Omit<SchrittDatei, "name">>();
  // eine Seite: Schritt für Schritt vom jetzigen weg, bis eine Grenze greift
  const seite = async (richtung: -1 | 1) => {
    for (let i = aktuell + richtung; i >= 0 && i < eintraege.length && frei > 0 && !voll; i += richtung) {
      const vorher = new Set(Object.keys(h.dateien));
      let d: Omit<SchrittDatei, "name">;
      try {
        d = await deltaSchreiben(eintraege[i]!.zustand, eintraege[i - richtung]!.zustand, h);
      } catch {
        // ein Shape lässt sich nicht schreiben (z. B. inzwischen aufgeräumt): der Verlauf endet hier, das Projekt
        // speichert trotzdem
        for (const k of Object.keys(h.dateien)) if (!vorher.has(k)) delete h.dateien[k];
        voll = true;
        return;
      }
      const neu = Object.keys(h.dateien).filter((k) => !vorher.has(k));
      const rezeptBytes = d.rezepte?.length || d.rezepteNeu?.length ? utf8.encode(JSON.stringify(d.rezepte ?? d.rezepteNeu)).byteLength : 0;
      if (bytes + groesse(neu) + rezeptBytes > VERLAUF_GRENZEN.bytes) {
        for (const k of neu) delete h.dateien[k];
        voll = true;
        return;
      }
      bytes += groesse(neu) + rezeptBytes;
      delta.set(i, d);
      frei--;
    }
  };
  await seite(-1);
  await seite(1);
  if (!delta.size) return null;
  const von = Math.min(aktuell, ...delta.keys());
  const bis = Math.max(aktuell, ...delta.keys());
  const schritte: SchrittDatei[] = [];
  for (let i = von; i <= bis; i++) schritte.push({ ...meta(eintraege[i]!), ...(i === aktuell ? {} : delta.get(i)) });
  return new TextEncoder().encode(JSON.stringify({ version: 1, aktuell: aktuell - von, schritte }));
}

// ── Lesen ────────────────────────────────────────────────────────────────────────────────────────────────

// Netz und Haut bestimmen die Netzdaten: dasselbe Netz mit anderer (oder ohne) Haut sind andere Netzdaten (netz/haut.ts)
const netzSchluessel = (r: NetzRef) => `${r.hash}|${r.haut?.hash ?? ""}`;

export interface LeseHilfen {
  vormerken(r: ShapeRef): Promise<boolean>; // Shape da und heil → im gemeinsamen Lesen dabei
  netz(r: NetzRef): Promise<NetzDaten | null>;
}

export interface VerlaufPlan {
  bauen(szene: Szene, handle: (r: ShapeRef) => Handle): { eintraege: Eintrag[]; aktuell: number; hinweis?: string };
}

// verlauf.json prüfen und alle Shapes vormerken, die seine Schritte brauchen – vor dem gemeinsamen Lesen der Shapes
// (projektLesen liest Szene und Verlauf in EINEM Zug an den Kern, sonst könnte das Aufräumen dazwischen freigeben).
// null: kein (lesbarer) Verlauf.
export async function verlaufVormerken(roh: Uint8Array | undefined, h: LeseHilfen): Promise<VerlaufPlan | null> {
  if (!roh) return null;
  let datei: z.infer<typeof VerlaufDateiSchema>;
  try {
    const r = VerlaufDateiSchema.safeParse(JSON.parse(new TextDecoder().decode(roh)));
    if (!r.success) return null;
    datei = r.data;
  } catch {
    return null;
  }
  const { aktuell, schritte } = datei;
  const objekte = new Map<number, Objekt[]>();
  const netze = new Map<string, NetzDaten>();
  // Ein Schritt ist brauchbar, wenn jedes Objekt zum Schema passt und seine Shapes/Netze da sind
  const brauchbar = async (i: number): Promise<boolean> => {
    const liste: Objekt[] = [];
    for (const x of schritte[i]!.objekte ?? []) {
      const r = Objekt.safeParse(x);
      if (!r.success) return false;
      const o = r.data;
      if (o.art === "netz") {
        const schluessel = netzSchluessel(o.netz);
        const n = netze.get(schluessel) ?? (await h.netz(o.netz));
        if (!n) return false;
        netze.set(schluessel, n);
      } else if ("shape" in o) {
        if (!(await h.vormerken(o.shape))) return false;
        if (o.art === "koerper" && o.basis && !(await h.vormerken(o.basis))) return false;
      }
      liste.push(o);
    }
    objekte.set(i, liste);
    return true;
  };
  let von = aktuell;
  while (von > 0 && (await brauchbar(von - 1))) von--;
  let bis = aktuell;
  while (bis < schritte.length - 1 && (await brauchbar(bis + 1))) bis++;
  const fehlen = von + (schritte.length - 1 - bis);
  if (von === bis && !fehlen) return null; // nur der jetzige Schritt – fehlt etwas, kommt wenigstens der Hinweis
  return {
    bauen(szene, handle) {
      const sz = (o: Objekt): SzObjekt => {
        if (o.art === "netz") return { ...o, netz: netze.get(netzSchluessel(o.netz))! };
        if (o.art === "koerper") {
          const { shape, basis, ...rest } = o;
          return { ...rest, handle: handle(shape), ...(basis && { basisHandle: handle(basis) }) };
        }
        if ("shape" in o) {
          const { shape, ...rest } = o;
          return { ...rest, handle: handle(shape) } as SzObjekt;
        }
        return o as SzObjekt;
      };
      const anwenden = (n: Zustand, i: number): Zustand => {
        const s = schritte[i]!;
        let m = new Map(n.szene.objekte);
        for (const id of s.entfernt ?? []) m.delete(id);
        for (const o of objekte.get(i) ?? []) m.set(o.id, sz(o));
        if (s.reihenfolge) m = new Map(s.reihenfolge.filter((id) => m.has(id)).map((id) => [id, m.get(id)!]));
        let rezepte = s.rezepte ?? n.szene.rezepte;
        if (!s.rezepte && s.rezepteReihe) {
          const neu = new Map([...(n.szene.rezepte ?? []), ...(s.rezepteNeu ?? [])].map((r) => [r.id, r]));
          rezepte = s.rezepteReihe.flatMap((id) => neu.get(id) ?? []);
        }
        const gelenke = s.gelenke ?? n.szene.gelenke;
        const explosion = s.explosion === undefined ? n.szene.explosion : (s.explosion ?? undefined);
        const szeneNeu: Szene = { objekte: m, gruppen: s.gruppen ?? n.szene.gruppen, komponenten: s.komponenten ?? n.szene.komponenten, variablen: s.variablen ?? n.szene.variablen, ...(rezepte?.length && { rezepte }), ...(gelenke?.length && { gelenke }), ...(explosion && { explosion }) };
        const auswahl: Auswahl = s.auswahl ? { objekte: s.auswahl.objekte.filter((id) => m.has(id)), teile: s.auswahl.teile.filter((t) => m.has(t.objekt)) } : LEERE_AUSWAHL;
        return { szene: szeneNeu, auswahl };
      };
      const zustaende = new Map<number, Zustand>([[aktuell, { szene, auswahl: LEERE_AUSWAHL }]]);
      for (let i = aktuell - 1; i >= von; i--) zustaende.set(i, anwenden(zustaende.get(i + 1)!, i));
      for (let i = aktuell + 1; i <= bis; i++) zustaende.set(i, anwenden(zustaende.get(i - 1)!, i));
      const eintraege: Eintrag[] = [];
      for (let i = von; i <= bis; i++) {
        const s = schritte[i]!;
        const zeit = s.zeit ? Date.parse(s.zeit) : NaN;
        eintraege.push({ name: s.name, zustand: zustaende.get(i)!, nurAuswahl: s.nurAuswahl === true, nr: 0, ...(s.quelle && { quelle: s.quelle }), ...(s.client !== undefined && { client: s.client }), ...(Number.isFinite(zeit) && { zeit }) });
      }
      return { eintraege, aktuell: aktuell - von, ...(fehlen && { hinweis: tr`Verlauf: ${fehlen} ${fehlen === 1 ? tr("Schritt fehlt") : tr("Schritte fehlen")} in der Datei (Shapes oder Daten beschädigt) – Rückgängig reicht nur bis davor` }) };
    },
  };
}

// Was beim Speichern vom Verlauf der Datei verloren ginge, außer an seinen Objekten (die prüft der Aufrufer je Objekt
// mit dem Objekt-Schema, app/projekt.ts): Speichern schreibt den Verlauf neu aus der Sitzung, also nur, was dieses
// Schema kennt – an der Wurzel, an Schritten, Gruppen, Komponenten, Variablen, Rezepten und der Auswahl. `roh`: der
// gelesene, noch ungeprüfte Inhalt von verlauf.json. Liefert die Pfade („verlauf.schritte[2].gruppen[0].farbe“,
// höchstens `grenze`) – null, wenn das Schema den Verlauf nicht annimmt (kaputt oder ein neueres Verlaufsformat: dann
// liest ihn diese Version gar nicht, das ist Sache des Aufrufers).
export function verlaufVerworfen(roh: unknown, grenze = VERWORFEN_GRENZE): string[] | null {
  const r = VerlaufDateiSchema.safeParse(roh);
  return r.success ? verworfeneFelder(roh, r.data, grenze).map((f) => `verlauf.${f}`) : null;
}

// projektLesen merkt den gelesenen Verlauf an seiner Szene vor; laden() (app/zustand.ts) holt ihn einmal ab
const geladen = new WeakMap<Szene, { eintraege: Eintrag[]; aktuell: number; hinweis?: string }>();
export const verlaufVermerken = (szene: Szene, v: { eintraege: Eintrag[]; aktuell: number; hinweis?: string }): void => void geladen.set(szene, v);
export function verlaufAusDatei(szene: Szene): { eintraege: Eintrag[]; aktuell: number; hinweis?: string } | null {
  const v = geladen.get(szene);
  if (!v) return null;
  geladen.delete(szene);
  return v;
}
