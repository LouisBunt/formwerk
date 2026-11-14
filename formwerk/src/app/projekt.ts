// Projektformat 3 (Fahrplan Abschnitt 2, F13 §1.3): ein 3MF-Container, den Slicer direkt öffnen können.
//   3D/3dmodel.model           Slicer-Netz: je Exporteinheit ein Objekt (sichtbar mit „Im Export“, ohne Inlays,
//                              Feinheit normal; werkzeuge/export.ts slicerNetz, E1)
//   Metadata/formwerk.json     Szene + Manifest (Schema: daten/schema.ts, beim Lesen mit zod geprüft)
//   Formwerk/shapes/<hash>.brep B-Rep je Shape (auch `basis` der Merkmale), inhaltsadressiert, Tags im JSON
//   Formwerk/netze/<hash>.bin  Netz je Netzkörper (Format netz-f32, unten), inhaltsadressiert
// Seit 0.8.6 ohne Drucker: Format-2-Dateien (0.8.x) hebt daten/migration.ts beim Lesen auf 3 (Erzeuger umgestellt,
// Druckhilfen entfernt, Probestücke flach); die Meldung dazu zeigt der Aufrufer, sobald er das Öffnen festschreibt
// (projektMeldung nach laden), nicht schon beim Lesen.

import { signal } from "@preact/signals";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { migrationsText, projektMigrieren } from "../daten/migration.ts";
import { masseOhneBezug, type NetzRef, type Objekt, type Projekt, PROJEKT_VERSION, projektPruefen, type ShapeRef } from "../daten/schema.ts";
import { erzeugerDef } from "../erzeuger/registry.ts";
import type { Handle } from "../kern2/protokoll.ts";
import { brauchtBasis, LEERE_AUSWAHL, leereSzene, type NetzDaten, type Szene, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { VERLAUF_DATEI, verlaufSchreiben, verlaufVermerken, verlaufVormerken } from "../szene/verlauf-datei.ts";
import { VERSION } from "../version.ts";
import { slicerNetz } from "../werkzeuge/export.ts";
import { merkmalArt } from "../werkzeuge/merkmale.ts";
import { ebenenAktuell } from "./ebenen.ts";
import { k, verlaufZu, zustand } from "./zustand.ts";
// App-Rahmen (F0-4): Ungespeichert, Zuletzt geöffnet, Vorschaubild, Autosave – Abschnitt am Ende der Datei
import { computed, effect, untracked } from "@preact/signals";
import { aktiv, meldung, starten } from "../befehle/rahmen.ts";
import type { ZuletztEintrag } from "../daten/schema.ts";
import { projektDaten, rahmenPlattform, speicherOptionen } from "../plattform.ts";
import { einstellen, einstellungen } from "../zustand/einstellungen.ts";
import { kernBereit, laden } from "./zustand.ts";

export const projektName = signal("Neues Projekt");
export const projektPfad = signal<string | null>(null);
export const gespeicherterZustand = signal<Zustand | null>(null); // für „ungespeichert“-Anzeige

const APP = `Formwerk ${VERSION}`;
const SHAPES = "Formwerk/shapes/";
const NETZE = "Formwerk/netze/"; // Netzkörper (Schema 2.1), inhaltsadressiert wie die Shapes

async function sha256(d: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", d as BufferSource);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ── Netz-Format „netz-f32“ (NetzRef in schema.ts) ─────────────────────────────────────────────────────────
// Kopf: „FWN1“, Punktzahl, Dreieckszahl (je uint32); dann Float32 x y z je Punkt und Uint32 a b c je Dreieck,
// alles little-endian. Gleiches Netz ⇒ gleiche Bytes ⇒ gleicher Hash.
const NETZ_KENNUNG = 0x314e5746; // „FWN1“ little-endian gelesen
const KOPF = 12;
const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

function netzPruefen(positionen: ArrayLike<number>, indizes: ArrayLike<number>): string | null {
  const punkte = positionen.length / 3;
  if (!Number.isInteger(punkte) || punkte < 1) return "Punktzahl";
  if (indizes.length % 3 !== 0 || indizes.length < 3) return "Dreieckszahl";
  for (let i = 0; i < positionen.length; i++) if (!Number.isFinite(positionen[i])) return "Punkt ist keine endliche Zahl";
  for (let i = 0; i < indizes.length; i++) if (!(indizes[i] < punkte)) return "Index außerhalb";
  return null;
}

export function netzKodieren(n: NetzDaten): Uint8Array {
  const fehler = netzPruefen(n.positionen, n.indizes);
  if (fehler) throw new Error(`Netz ungültig: ${fehler}`);
  const aus = new Uint8Array(KOPF + n.positionen.byteLength + n.indizes.byteLength);
  const dv = new DataView(aus.buffer);
  dv.setUint32(0, NETZ_KENNUNG, true);
  dv.setUint32(4, n.positionen.length / 3, true);
  dv.setUint32(8, n.indizes.length / 3, true);
  if (LITTLE_ENDIAN) {
    aus.set(new Uint8Array(n.positionen.buffer, n.positionen.byteOffset, n.positionen.byteLength), KOPF);
    aus.set(new Uint8Array(n.indizes.buffer, n.indizes.byteOffset, n.indizes.byteLength), KOPF + n.positionen.byteLength);
  } else {
    let o = KOPF;
    for (const x of n.positionen) dv.setFloat32((o += 4) - 4, x, true);
    for (const i of n.indizes) dv.setUint32((o += 4) - 4, i, true);
  }
  return aus;
}

export function netzDekodieren(d: Uint8Array): NetzDaten {
  const kaputt = (was: string) => new Error(`Netz ist beschädigt (${was})`);
  if (d.byteLength < KOPF) throw kaputt("zu kurz");
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  if (dv.getUint32(0, true) !== NETZ_KENNUNG) throw kaputt("Kennung");
  const punkte = dv.getUint32(4, true);
  const dreiecke = dv.getUint32(8, true);
  if (d.byteLength !== KOPF + 12 * punkte + 12 * dreiecke) throw kaputt("Länge");
  const positionen = new Float32Array(3 * punkte);
  const indizes = new Uint32Array(3 * dreiecke);
  if (LITTLE_ENDIAN) {
    new Uint8Array(positionen.buffer).set(d.subarray(KOPF, KOPF + positionen.byteLength)); // kopiert: Ausrichtung egal
    new Uint8Array(indizes.buffer).set(d.subarray(KOPF + positionen.byteLength));
  } else {
    for (let i = 0; i < positionen.length; i++) positionen[i] = dv.getFloat32(KOPF + 4 * i, true);
    for (let i = 0; i < indizes.length; i++) indizes[i] = dv.getUint32(KOPF + positionen.byteLength + 4 * i, true);
  }
  const fehler = netzPruefen(positionen, indizes);
  if (fehler) throw kaputt(fehler);
  return { positionen, indizes };
}

// Maße ohne Bezug, die projektSchreiben für ein Paket weggelassen hat (unten) – wer das Paket schreibt, meldet sie
const weggelassen = new WeakMap<Uint8Array, readonly { id: string; name: string }[]>();
export const ohneBezugVon = (daten: Uint8Array): readonly { id: string; name: string }[] => weggelassen.get(daten) ?? [];
// „2 Maße ohne Bezug wurden nicht gespeichert: „Maß 3“, „Maß 5““ (Namen, sonst Ids; gekürzt) – null: nichts fehlt
export function ohneBezugText(daten: Uint8Array): string | null {
  const liste = ohneBezugVon(daten);
  if (!liste.length) return null;
  const kurz = (t: string) => (t.length > 40 ? `${t.slice(0, 39)}…` : t);
  const namen = liste.slice(0, 3).map((m) => `„${kurz(m.name.trim() || m.id)}“`).join(", ");
  const rest = liste.length - 3;
  return `${liste.length === 1 ? "1 Maß ohne Bezug wurde" : `${liste.length} Maße ohne Bezug wurden`} nicht gespeichert: ${namen}${rest > 0 ? ` und ${rest} ${rest === 1 ? "weiteres" : "weitere"}` : ""}`;
}

// Speichern von Hand (werkzeuge/datei.ts) hinterlegt hier, was es gemeldet hat, wenn Maße ohne Bezug nicht in der Datei
// stehen (sonst null) – die Ungespeichert-Nachfrage (ungespeichertKlaeren) macht damit nicht sofort weiter
let vonHandOhneBezug: string | null = null;
export function vonHandOhneBezugMerken(text: string | null): void {
  vonHandOhneBezug = text;
}

export async function projektSchreiben(z: Zustand = zustand.peek(), erstellt?: string): Promise<Uint8Array> {
  // F12 B3: der Verlauf gehört nur dazu, wenn z gerade der jetzige Zustand ist – vor dem ersten Warten festhalten
  const verlauf = einstellungen.peek().verlaufImProjekt ? verlaufZu(z) : null;
  const status = await k().anfrage("status", {});
  const format = status.kern === "nativ" ? "brep-bin" : "brep-text";
  const dateien: Record<string, Uint8Array> = {};
  const refs = new Map<Handle, ShapeRef>();
  const shapeRef = async (h: Handle): Promise<ShapeRef> => {
    let ref = refs.get(h);
    if (!ref) {
      const s = await k().anfrage("schreiben", { handle: h, format });
      const hash = await sha256(s.daten);
      dateien[`${SHAPES}${hash}.brep`] = s.daten;
      ref = { hash, format: s.format as ShapeRef["format"], flaechenTags: s.flaechenTags, kantenTags: s.kantenTags };
      refs.set(h, ref);
    }
    return ref;
  };
  const netzRefs = new Map<NetzDaten, NetzRef>();
  const netzRef = async (n: NetzDaten): Promise<NetzRef> => {
    let ref = netzRefs.get(n);
    if (!ref) {
      const d = netzKodieren(n);
      const hash = await sha256(d);
      dateien[`${NETZE}${hash}.bin`] = d;
      ref = { hash, format: "netz-f32", punkte: n.positionen.length / 3, dreiecke: n.indizes.length / 3 };
      netzRefs.set(n, ref);
    }
    return ref;
  };
  const objekte: Objekt[] = [];
  // Konstruktionsebenen (F11 A2): gespeichert wird die aktuell abgeleitete Lage; ist der Bezug nicht mehr ableitbar
  // (Fläche weg, nicht eben), verwaist sie in der Datei – so lässt sich ein Projekt immer speichern und lesen
  const lagen = [...z.szene.objekte.values()].some((o) => o.art === "ebene" && o.bezug && !o.verwaist) ? await ebenenAktuell(z.szene) : null;
  for (const o of z.szene.objekte.values()) {
    if (o.art === "netz") {
      objekte.push({ ...o, netz: await netzRef(o.netz) });
      continue;
    }
    if (o.art === "ebene") {
      const l = o.bezug && !o.verwaist ? lagen?.get(o.id) : undefined;
      objekte.push((l ? { ...o, ebene: l.ebene, ...(l.grund && { verwaist: true }) } : o) as Objekt);
      continue;
    }
    if (!("handle" in o)) {
      objekte.push(o as Objekt);
      continue;
    }
    const shape = await shapeRef(o.handle);
    if (o.art === "koerper") {
      // basis (G12) wie shape: inhaltsadressiert, gleiches Handle nur einmal. Gebraucht von Merkmalen und den
      // Magnettaschen (sie rechnen aus der Basis neu – F13-Befund: 0.8 schrieb sie dort nicht, alte Taschen lassen sich
      // nach dem Öffnen nicht mehr ändern). Sonst ist sie bedeutungslos (flach() hat sie vergessen) – dann nicht
      // schreiben, statt das Speichern scheitern zu lassen
      const { handle: _h, basisHandle, ...rest } = o;
      const basis = basisHandle !== undefined && brauchtBasis(o) ? await shapeRef(basisHandle) : undefined;
      objekte.push({ ...rest, shape, ...(basis && { basis }) });
    } else {
      const { handle: _h, ...rest } = o;
      objekte.push({ ...rest, shape } as Objekt);
    }
  }
  // Maße ohne Bezug (ihr Ziel fehlt oder trägt den Tag nicht mehr – schema.ts masseOhneBezug, dieselbe Bedingung wie
  // in der Prüfung unten) kommen nicht in die Datei: sonst ginge weder Speichern noch die automatische Sicherung, bis
  // jemand das Maß von Hand löscht. Die Szene im Programm bleibt, wie sie ist (Rückgängig geht weiter); wer das Paket
  // schreibt, meldet sie (ohneBezugText). Komponenten verlieren in der Datei die Verweise, sonst nichts.
  const ohne = masseOhneBezug(objekte);
  const weg = new Set(ohne.map((o) => o.id));
  const komponenten = z.szene.komponenten.some((x) => x.objekte.some((id) => weg.has(id))) ? z.szene.komponenten.map((x) => ({ ...x, objekte: x.objekte.filter((id) => !weg.has(id)) })) : z.szene.komponenten;
  const jetzt = new Date().toISOString();
  const projekt: Projekt = {
    manifest: { format: "formwerk-projekt", version: PROJEKT_VERSION, app: APP, kern: `${status.kern} ${status.version}`, erstellt: erstellt ?? jetzt, geaendert: jetzt },
    einheit: "mm",
    objekte: weg.size ? objekte.filter((o) => !weg.has(o.id)) : objekte,
    gruppen: [...z.szene.gruppen],
    komponenten: [...komponenten],
    variablen: [...z.szene.variablen],
    ...(z.szene.rezepte?.length && { rezepte: [...z.szene.rezepte] }),
  };
  projektPruefen(projekt); // nie etwas schreiben, das wir selbst nicht wieder lesen könnten
  // F12 B3: Verlauf im Projekt (szene/verlauf-datei.ts) – Shapes und Netze inhaltsadressiert bei denen der Szene
  // Die Nachbarschritte stehen als Unterschied zum jetzigen in der Datei – also zu dem, was oben wirklich geschrieben
  // wird: ohne die weggelassenen Maße. Sonst fehlten sie nach dem Öffnen auch in den Schritten davor, in denen ihr Bezug
  // noch da war. Die Schritte selbst bleiben, wie sie waren (der Verlauf wird beim Lesen je Objekt geprüft, nicht gegen
  // die Bezüge) – wer dorthin zurückgeht und speichert, bekommt dieselbe Behandlung.
  const geschrieben: Zustand = weg.size ? { ...z, szene: { ...z.szene, objekte: new Map([...z.szene.objekte].filter(([id]) => !weg.has(id))), komponenten } } : z;
  const verlaufDaten = verlauf && (await verlaufSchreiben(weg.size ? { aktuell: verlauf.aktuell, eintraege: verlauf.eintraege.map((e, i) => (i === verlauf.aktuell ? { ...e, zustand: geschrieben } : e)) } : verlauf, { shapeRef, netzRef, dateien }));
  if (verlaufDaten) dateien[VERLAUF_DATEI] = verlaufDaten;
  // Das Netz-Modell liefert der Export als eigenes Zip (je Exporteinheit ein Objekt) – seine Teile übernehmen und um
  // unsere ergänzen
  const basis = unzipSync(await slicerNetz(z.szene));
  // F0-4: Vorschaubild (Metadata/thumbnail.png wie bei den Slicern – Startfenster, Slicer und Dateimanager zeigen es)
  const bild = await vorschaubildHolen();
  if (bild) vorschaubildEintragen(basis, bild);
  const aus = zipSync({ ...basis, ...dateien, "Metadata/formwerk.json": strToU8(JSON.stringify(projekt, null, 1)) });
  projektDaten.add(aus); // plattform.speichern legt dafür Sicherungskopien an
  if (ohne.length) weggelassen.set(aus, ohne.map((o) => ({ id: o.id, name: o.name })));
  return aus;
}

// Meldung der Migration (Format 2 → 3) je gelesener Szene – bis der Aufrufer das Öffnen festschreibt
const dateiMeldung = new WeakMap<Szene, string>();

// Ein Shape je Inhalt UND Tags: gleiche Bytes mit anderen Tags (z. B. frisch eingebacken) bleiben zwei Handles,
// sonst bekäme ein Objekt die Tags eines anderen
const shapeSchluessel = (r: ShapeRef) => `${r.hash}|${r.flaechenTags.join(",")}|${r.kantenTags.join(",")}`;

// Liest ein Projekt (Format 2 wird dabei auf 3 gehoben), ohne etwas zu melden: die Meldung der Migration wird nur
// vorgemerkt. Der Aufrufer prüft danach womöglich noch einmal (Fern: belegt/ungespeichert, weil Louis während des
// Ladens weitergearbeitet hat) – scheitert das, ist nichts geöffnet und es gibt nichts zu melden.
// o.verlauf: false – den Verlauf der Datei nicht lesen (Einfügen in eine bestehende Szene, F12 B6)
export async function projektLesen(daten: Uint8Array, o: { verlauf?: boolean } = {}): Promise<Szene> {
  let teile: Record<string, Uint8Array>;
  try {
    teile = unzipSync(daten);
  } catch {
    throw new Error("Die Datei ist kein 3MF/Zip-Archiv");
  }
  letztesBild = teile[VORSCHAUBILD] ?? null; // F0-4: fürs Startfenster (Zuletzt geöffnet)
  const json = teile["Metadata/formwerk.json"];
  if (!json) throw new Error("Diese 3MF-Datei enthält kein Formwerk-2.0-Projekt (nur ein Netz). Netz-Import kommt in Abschnitt D.");
  const m = projektMigrieren(JSON.parse(strFromU8(json)), erzeugerDef, merkmalArt);
  const p = projektPruefen(m.roh);
  // Netze zuerst (ohne Kern): Prüfsumme, Format, Zahlen wie im NetzRef. Gleicher Hash → dieselben Netzdaten.
  const netze = new Map<string, NetzDaten>();
  for (const o of p.objekte) {
    if (o.art !== "netz") continue;
    let n = netze.get(o.netz.hash);
    if (!n) {
      const d = teile[`${NETZE}${o.netz.hash}.bin`];
      if (!d) throw new Error(`Netz ${o.netz.hash.slice(0, 8)} fehlt im Projekt`);
      if ((await sha256(d)) !== o.netz.hash) throw new Error(`Netz ${o.netz.hash.slice(0, 8)} ist beschädigt (Prüfsumme)`);
      n = netzDekodieren(d);
      netze.set(o.netz.hash, n);
    }
    if (n.positionen.length !== 3 * o.netz.punkte || n.indizes.length !== 3 * o.netz.dreiecke) throw new Error(`Netz ${o.netz.hash.slice(0, 8)} passt nicht zu ${o.id} (Punkt- oder Dreieckszahl)`);
  }
  // Erst jedes Shape prüfen, dann alle auf einmal an den Kern: zwischen zwei „lesen“ darf keine Lücke ohne offene
  // Anfrage entstehen (früher: sha256 dazwischen) – sonst gibt das Kern-Aufräumen (zustand.ts, aufraeumenPlanen)
  // ein schon gelesenes Handle frei, bevor laden() es in den Verlauf bringt. Gleicher Inhalt mit gleichen Tags →
  // ein Handle, auch zwischen shape und basis.
  const shapes = new Map<string, ShapeRef & { daten: Uint8Array }>();
  const gepruefte = new Set<string>(); // Hashes mit gültiger Prüfsumme
  const vormerken = async (r: ShapeRef) => {
    const schluessel = shapeSchluessel(r);
    if (shapes.has(schluessel)) return;
    const d = teile[`${SHAPES}${r.hash}.brep`];
    if (!d) throw new Error(`Shape ${r.hash.slice(0, 8)} fehlt im Projekt`);
    if (!gepruefte.has(r.hash)) {
      if ((await sha256(d)) !== r.hash) throw new Error(`Shape ${r.hash.slice(0, 8)} ist beschädigt (Prüfsumme)`);
      gepruefte.add(r.hash);
    }
    shapes.set(schluessel, { ...r, daten: d });
  };
  for (const o of p.objekte) {
    if (!("shape" in o)) continue;
    await vormerken(o.shape);
    if (o.art === "koerper" && o.basis) await vormerken(o.basis);
  }
  // F12 B3: Shapes des Verlaufs im selben Zug – fehlt eins, fällt nur sein Schritt (samt fernerer) weg
  const verlaufPlan =
    o.verlauf === false
      ? null
      : await verlaufVormerken(teile[VERLAUF_DATEI], {
          vormerken: (r) => vormerken(r).then(() => true, () => false),
          netz: async (r) => {
            const d = teile[`${NETZE}${r.hash}.bin`];
            if (!d || (await sha256(d)) !== r.hash) return null;
            try {
              return netze.get(r.hash) ?? netzDekodieren(d);
            } catch {
              return null;
            }
          },
        });
  const handles = new Map<string, Handle>( // shapeSchluessel → Handle
    await Promise.all(
      [...shapes].map(async ([schluessel, s]) => [schluessel, (await k().anfrage("lesen", { daten: s.daten, format: s.format, flaechenTags: s.flaechenTags, kantenTags: s.kantenTags })).handle] as const),
    ),
  );
  const handle = (r: ShapeRef) => handles.get(shapeSchluessel(r))!;
  const objekte = new Map<string, SzObjekt>();
  for (const o of p.objekte) {
    if (o.art === "netz") {
      objekte.set(o.id, { ...o, netz: netze.get(o.netz.hash)! });
    } else if (o.art === "koerper") {
      const { shape, basis, ...rest } = o;
      objekte.set(o.id, { ...rest, handle: handle(shape), ...(basis && { basisHandle: handle(basis) }) });
    } else if ("shape" in o) {
      const { shape, ...rest } = o;
      objekte.set(o.id, { ...rest, handle: handle(shape) } as SzObjekt);
    } else objekte.set(o.id, o as SzObjekt);
  }
  const szene: Szene = { ...leereSzene(), objekte, gruppen: p.gruppen, komponenten: p.komponenten, variablen: p.variablen, ...(p.rezepte?.length && { rezepte: p.rezepte }) };
  if (verlaufPlan) verlaufVermerken(szene, verlaufPlan.bauen(szene, handle)); // laden() übernimmt ihn
  const text = migrationsText(m.bericht);
  if (text) dateiMeldung.set(szene, text);
  return szene;
}

// Nach laden(alsZustand(szene)): die Meldung der Migration („Aus 0.8 übernommen: …“), wenn genau diese Szene jetzt
// geladen ist, und nur einmal; sonst null. Oberfläche (meldung) und Fern (meldungAufnehmen) zeigen sie an.
export function projektMeldung(szene: Szene): string | null {
  const t = dateiMeldung.get(szene);
  if (!t || zustand.peek().szene !== szene) return null;
  dateiMeldung.delete(szene);
  return t;
}

export const alsZustand = (s: Szene): Zustand => ({ szene: s, auswahl: LEERE_AUSWAHL });

// ── App-Rahmen (F0-4, Plan §11): Ungespeichert, Zuletzt geöffnet, Vorschaubild, Autosave + Wiederherstellen ─────────

// Ungespeichert: die Szene ist nicht die gespeicherte – und es gibt etwas zu verlieren (Objekte oder eine Datei)
export const ungespeichert = computed(() => {
  const z = zustand.value;
  return gespeicherterZustand.value?.szene !== z.szene && (z.szene.objekte.size > 0 || projektPfad.value !== null);
});

// ── Vorschaubild ──
export const VORSCHAUBILD = "Metadata/thumbnail.png";
const VORSCHAU_GROESSE = 256;
// Die Oberfläche (App2) meldet hier, wie sie ein Bild der Szene macht; ohne Oberfläche (Node-Tests) gibt es keins
export const vorschaubildQuelle: { holen: ((groesse: number) => Promise<Uint8Array | null>) | null } = { holen: null };
let letztesBild: Uint8Array | null = null; // zuletzt geschrieben oder gelesen – fürs Startfenster

async function vorschaubildHolen(): Promise<Uint8Array | null> {
  const holen = vorschaubildQuelle.holen;
  if (!holen) return null;
  let uhr: ReturnType<typeof setTimeout> | undefined;
  try {
    // Ein hängendes Bild darf das Speichern nicht aufhalten
    const bild = await Promise.race([holen(VORSCHAU_GROESSE), new Promise<null>((ok) => (uhr = setTimeout(() => ok(null), 3000)))]);
    if (bild) letztesBild = bild;
    return bild;
  } catch (f) {
    console.warn(`Vorschaubild fehlt: ${f instanceof Error ? f.message : String(f)}`);
    return null;
  } finally {
    clearTimeout(uhr);
  }
}

// Bild als Teil des 3MF-Pakets: Inhaltstyp png und die Thumbnail-Beziehung (OPC), damit strenge Leser es annehmen
export function vorschaubildEintragen(teile: Record<string, Uint8Array>, bild: Uint8Array) {
  teile[VORSCHAUBILD] = bild;
  const typen = teile["[Content_Types].xml"] && strFromU8(teile["[Content_Types].xml"]);
  if (typen && !/Extension="png"/i.test(typen)) teile["[Content_Types].xml"] = strToU8(typen.replace("</Types>", '  <Default Extension="png" ContentType="image/png"/>\n</Types>'));
  const rels = teile["_rels/.rels"] && strFromU8(teile["_rels/.rels"]);
  if (rels && !rels.includes(VORSCHAUBILD))
    teile["_rels/.rels"] = strToU8(rels.replace("</Relationships>", `  <Relationship Target="/${VORSCHAUBILD}" Id="relVorschau" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/>\n</Relationships>`));
}

// Kleine Kopie (JPEG-Daten-URL) je Pfad für das Startfenster – eigener Speicher, nicht in den Einstellungen
const BILDER_SCHLUESSEL = "formwerk.vorschaubilder";
function bilderLesen(): Record<string, string> {
  try {
    const roh = JSON.parse(localStorage.getItem(BILDER_SCHLUESSEL) ?? "{}");
    return typeof roh === "object" && roh && !Array.isArray(roh) ? Object.fromEntries(Object.entries(roh).filter(([, v]) => typeof v === "string" && v.startsWith("data:image/"))) as Record<string, string> : {};
  } catch {
    return {};
  }
}
export const vorschaubilder = signal<Readonly<Record<string, string>>>(bilderLesen());
function bilderSchreiben(b: Record<string, string>) {
  vorschaubilder.value = b;
  try {
    localStorage.setItem(BILDER_SCHLUESSEL, JSON.stringify(b));
  } catch {
    /* Speicher voll: Bilder gelten nur für diese Sitzung */
  }
}
async function verkleinern(png: Uint8Array, kante = 160): Promise<string | null> {
  if (typeof createImageBitmap === "undefined" || typeof document === "undefined") return null;
  try {
    const bmp = await createImageBitmap(new Blob([png as BlobPart], { type: "image/png" }));
    const c = Object.assign(document.createElement("canvas"), { width: kante, height: kante });
    const g = c.getContext("2d");
    if (!g) return null;
    const s = Math.min(kante / bmp.width, kante / bmp.height);
    g.fillStyle = "#080a0d";
    g.fillRect(0, 0, kante, kante);
    g.drawImage(bmp, (kante - bmp.width * s) / 2, (kante - bmp.height * s) / 2, bmp.width * s, bmp.height * s);
    bmp.close();
    return c.toDataURL("image/jpeg", 0.82);
  } catch {
    return null;
  }
}

// ── Zuletzt geöffnet ──
// Neuer Eintrag vorne; gleicher Pfad rückt nach vorn; höchstens `anzahl`. Rein (Test: rahmen-ui-test).
export function zuletztEinreihen(liste: readonly ZuletztEintrag[], e: ZuletztEintrag, anzahl: number): ZuletztEintrag[] {
  return [e, ...liste.filter((x) => x.pfad !== e.pfad)].slice(0, Math.max(0, anzahl));
}
// Gespeichert steht die Liste älteste zuerst (robusteListe behält bei Überlänge die letzten) – angezeigt neueste zuerst
export const zuletztListe = computed<readonly ZuletztEintrag[]>(() => {
  const e = einstellungen.value;
  return [...e.zuletztGeoeffnet].reverse().slice(0, e.zuletztAnzahl);
});
export async function zuletztMerken(pfad: string, name: string, bild: Uint8Array | null = null) {
  const e = einstellungen.peek();
  const neu = zuletztEinreihen(zuletztListe.peek(), { pfad, name, zeit: new Date().toISOString() }, e.zuletztAnzahl);
  einstellen("zuletztGeoeffnet", neu.reverse());
  const behalten = new Set(neu.map((x) => x.pfad));
  const klein = bild ? await verkleinern(bild) : null;
  const b = Object.fromEntries(Object.entries(vorschaubilder.peek()).filter(([p]) => behalten.has(p)));
  if (klein) b[pfad] = klein;
  bilderSchreiben(b);
}
export function zuletztEntfernen(pfad: string) {
  const e = einstellungen.peek();
  einstellen("zuletztGeoeffnet", e.zuletztGeoeffnet.filter((x) => x.pfad !== pfad));
  const { [pfad]: _weg, ...rest } = vorschaubilder.peek();
  bilderSchreiben(rest);
}
// Gespeichert oder geöffnet (beides setzt gespeicherterZustand nach dem Pfad) → in die Liste. Nur in der Desktop-App:
// nur dort lässt sich ein Pfad wieder öffnen.
effect(() => {
  if (!gespeicherterZustand.value) return;
  const pfad = projektPfad.peek();
  // untracked: zuletztMerken schreibt die Einstellungen (einstellen liest sie) – sonst hinge der Effekt an ihnen (Zyklus)
  if (pfad && rahmenPlattform.zuletztMoeglich) untracked(() => void zuletztMerken(pfad, projektName.peek(), letztesBild));
});

// Projekt aus Datei-Daten öffnen (Zuletzt-Liste, Wiederherstellen): wie Datei → Öffnen
// `vorher`: der Zustand, für den schon gefragt wurde – hat Louis während des Lesens weitergearbeitet, wird erneut
// gefragt (Abbruch → OeffnenAbgebrochen, nichts geladen).
export class OeffnenAbgebrochen extends Error {}
export async function projektOeffnenAus(d: { name: string; pfad: string; daten: Uint8Array }, o: { gespeichert?: boolean; vorher?: Zustand } = {}): Promise<number> {
  let szene = await projektLesen(d.daten);
  // Hat Louis während des Lesens weitergearbeitet, wird gefragt. Solange die Nachfrage offen ist (und beim Speichern
  // auf ihre Antwort hin), stehen die gelesenen Handles in keinem Verlauf – das Kern-Aufräumen gäbe sie frei und das
  // geöffnete Projekt zeigte auf tote Shapes. Darum nach einer wirklich gestellten Nachfrage neu lesen und ohne
  // weiteres Warten laden; ändert sich die Szene beim zweiten Lesen wieder, noch einmal fragen. Die Handles des
  // verworfenen Lesens räumt das nächste Aufräumen weg.
  for (let stand = o.vorher; stand && zustand.peek() !== stand; ) {
    const gefragt = ungespeichert.peek();
    if (!(await ungespeichertKlaeren("Öffnen"))) throw new OeffnenAbgebrochen("Öffnen abgebrochen");
    if (!gefragt) break; // nichts zu verlieren: keine Nachfrage, kein Warten
    stand = zustand.peek();
    szene = await projektLesen(d.daten);
  }
  laden(alsZustand(szene));
  const text = projektMeldung(szene);
  projektPfad.value = d.pfad || null;
  projektName.value = d.name.replace(/\.3mf$/i, "");
  gespeicherterZustand.value = o.gespeichert === false ? null : zustand.peek();
  if (text) meldung.value = { text, art: "info" };
  return szene.objekte.size;
}

// ── Ungespeichert-Nachfrage (Neu, Öffnen, Schließen) ──
export type NachfrageWahl = "speichern" | "verwerfen" | "abbrechen";
export interface Nachfrage {
  was: string; // „Neues Projekt“, „Öffnen“, „Beenden“
  antworten(w: NachfrageWahl): void;
}
export const nachfrage = signal<Nachfrage | null>(null);
// true: weitermachen (gespeichert, verworfen oder nichts zu verlieren); false: abgebrochen
export async function ungespeichertKlaeren(was: string): Promise<boolean> {
  if (!ungespeichert.peek()) return true;
  nachfrage.peek()?.antworten("abbrechen");
  const w = await new Promise<NachfrageWahl>((ok) => {
    nachfrage.value = { was, antworten: (x) => (nachfrage.value = null, ok(x)) };
  });
  if (w === "abbrechen") return false;
  if (w === "verwerfen") return true;
  vonHandOhneBezugMerken(null);
  await starten("datei.speichern");
  if (ungespeichert.peek()) return false; // Dialog abgebrochen oder Fehler → nicht weiter
  // Gespeichert, aber Maße ohne Bezug stehen nicht in der Datei: einmal anhalten. Sonst ginge das Fenster zu (Beenden,
  // Update) oder die Szene wäre weg (Neu, Öffnen), bevor Louis die Warnung lesen kann – er verlöre die Maße still. Der
  // Stand gilt als gespeichert; dasselbe noch einmal macht ohne Nachfrage weiter.
  const ohne = vonHandOhneBezug;
  if (ohne) meldung.value = { text: `${ohne} – „${was}“ angehalten, noch einmal wählen macht weiter`, art: "warnung" };
  return !ohne;
}

// ── Autosave + Wiederherstellen nach Absturz ──
export interface SitzungInfo {
  name: string;
  pfad: string | null;
  zeit: string;
  objekte: number;
}
export const wiederherstellung = signal<{ info: SitzungInfo; daten: Uint8Array } | null>(null);

export function sitzungInfoLesen(json: string): SitzungInfo | null {
  try {
    const x = JSON.parse(json) as Partial<SitzungInfo>;
    if (typeof x.zeit !== "string" || typeof x.name !== "string") return null;
    return { name: x.name.slice(0, 200), pfad: typeof x.pfad === "string" && x.pfad ? x.pfad : null, zeit: x.zeit, objekte: typeof x.objekte === "number" ? x.objekte : 0 };
  } catch {
    return null;
  }
}

// Beim Start: liegt noch ein Autosave, ist die letzte Sitzung nicht sauber zu Ende gegangen
export async function sitzungPruefen(): Promise<void> {
  const s = await rahmenPlattform.sitzungLesen().catch(() => null);
  const info = s && sitzungInfoLesen(s.info);
  if (s && info) wiederherstellung.value = { info, daten: s.daten };
}
// false: Louis hat bei der Ungespeichert-Nachfrage abgebrochen (Angebot bleibt)
export async function wiederherstellen(): Promise<boolean> {
  const w = wiederherstellung.peek();
  if (!w) return false;
  if (!(await ungespeichertKlaeren("Wiederherstellen"))) return false;
  let n: number;
  try {
    n = await projektOeffnenAus({ name: w.info.name, pfad: w.info.pfad ?? "", daten: w.daten }, { gespeichert: false, vorher: zustand.peek() });
  } catch (f) {
    if (f instanceof OeffnenAbgebrochen) return false;
    throw f;
  }
  wiederherstellung.value = null;
  meldung.value = { text: `Wiederhergestellt: ${w.info.name} – ${n} Objekte (Stand ${new Date(w.info.zeit).toLocaleString("de-DE")}). Noch nicht gespeichert.`, art: "info" };
  return true;
}
export function wiederherstellungVerwerfen() {
  wiederherstellung.value = null;
  if (!ungespeichert.peek()) void rahmenPlattform.sitzungLoeschen();
}

// Fällig? Alle `minuten`, nur wenn sich seit dem letzten Autosave etwas geändert hat (rein, für Tests)
export function autosaveFaellig(o: { an: boolean; minuten: number; jetzt: number; zuletzt: number; geaendert: boolean; ungespeichert: boolean }): boolean {
  return o.an && o.geaendert && o.ungespeichert && o.jetzt - o.zuletzt >= o.minuten * 60_000;
}

let autosaveSzene: unknown = null;
let autosaveZeit = Date.now();
let autosaveLaeuft = false;
let autosaveFehler: unknown = null; // Szene, für die der Fehlschlag schon gemeldet ist
let autosaveOhneBezug: unknown = null; // Szene, für die die weggelassenen Maße schon gemeldet sind
export async function autosaveJetzt(): Promise<boolean> {
  if (autosaveLaeuft || !kernBereit.peek() || aktiv.peek() || !rahmenPlattform.sitzungMoeglich) return false;
  const z = zustand.peek();
  // Name und Pfad gehören zu genau diesem Stand – vor dem ersten await festhalten (Öffnen/Neu während des Schreibens)
  const info: SitzungInfo = { name: projektName.peek(), pfad: projektPfad.peek(), zeit: new Date().toISOString(), objekte: z.szene.objekte.size };
  autosaveLaeuft = true;
  try {
    const daten = await projektSchreiben(z);
    // die Zahl fürs Startfenster nennt, was in der Sicherung steht – ohne die weggelassenen Maße ohne Bezug
    await rahmenPlattform.sitzungSchreiben(daten, JSON.stringify({ ...info, objekte: info.objekte - ohneBezugVon(daten).length }));
    autosaveSzene = z.szene;
    // Maße ohne Bezug stehen nicht in der Sicherung (projektSchreiben) – sichtbar melden, je Stand einmal
    const ohne = ohneBezugText(daten);
    if (ohne && autosaveOhneBezug !== z.szene) {
      autosaveOhneBezug = z.szene;
      meldung.value = { text: `Automatische Sicherung: ${ohne}`, art: "warnung" };
    }
    // Inzwischen gespeichert oder ein anderes Projekt sauber geöffnet: dieser Autosave ist überholt
    if (!ungespeichert.peek() && !wiederherstellung.peek()) await rahmenPlattform.sitzungLoeschen();
    return true;
  } catch (f) {
    const text = f instanceof Error ? f.message : String(f);
    console.warn(`Autosave fehlgeschlagen: ${text}`);
    // Sichtbar melden, je Stand einmal: sonst gäbe es ab hier still keine Sicherung mehr (Abbruch ist kein Fehlschlag)
    if (autosaveFehler !== z.szene && !(f instanceof Error && f.name === "AbortError")) {
      autosaveFehler = z.szene;
      meldung.value = { text: `Automatische Sicherung fehlgeschlagen – dieser Stand ist nicht gesichert: ${text.split("\n").slice(0, 2).join(" ")}`, art: "warnung" };
    }
    return false;
  } finally {
    autosaveZeit = Date.now();
    autosaveLaeuft = false;
  }
}

// Startet Autosave, Nachfrage beim Schließen und das Aufräumen; Rückgabe beendet alles (App2). Erst nach dem Blick
// auf einen liegengebliebenen Autosave – sonst räumte „nichts ungespeichert“ ihn weg, bevor er angeboten wurde.
export function rahmenStarten(): () => void {
  let aus = false;
  let stop = () => {};
  void sitzungPruefen().finally(() => {
    if (!aus) stop = rahmenEinrichten();
  });
  return () => {
    aus = true;
    stop();
  };
}
function rahmenEinrichten(): () => void {
  const uhr = setInterval(() => {
    const e = einstellungen.peek();
    const z = zustand.peek();
    if (autosaveFaellig({ an: e.autosave, minuten: e.autosaveMinuten, jetzt: Date.now(), zuletzt: autosaveZeit, geaendert: z.szene !== autosaveSzene, ungespeichert: ungespeichert.peek() })) void autosaveJetzt();
  }, 10_000);
  const los: (() => void)[] = [
    // Sicherungskopien beim Speichern (plattform.speichern)
    effect(() => void (speicherOptionen.sicherungen = einstellungen.value.sicherungen)),
    // Hauptprozess wissen lassen, ob er beim Schließen fragen muss; gespeichert → Autosave weg (außer eine
    // Wiederherstellung wartet noch auf Louis)
    effect(() => {
      const u = ungespeichert.value;
      rahmenPlattform.ungespeichertMelden(u);
      if (!u && !wiederherstellung.value) {
        autosaveSzene = zustand.peek().szene;
        void rahmenPlattform.sitzungLoeschen().catch(() => {});
      }
    }),
  ];
  // Im Browser (ohne Desktop-Brücke) fragt der Browser selbst beim Schließen des Tabs – in Electron nicht: dort
  // hielte beforeunload das Fenster still offen, die Nachfrage kommt über den Hauptprozess
  const vorEntladen = (e: BeforeUnloadEvent) => {
    if (ungespeichert.peek() && !rahmenPlattform.sitzungMoeglich) e.preventDefault();
  };
  if (typeof window !== "undefined" && !window.formwerk) window.addEventListener("beforeunload", vorEntladen);
  los.push(() => {
    if (typeof window !== "undefined") window.removeEventListener("beforeunload", vorEntladen);
  });
  rahmenPlattform.beiSchliessenAnfrage(() => {
    void ungespeichertKlaeren("Beenden").then(async (weiter) => {
      if (!weiter) return;
      // Bewusst beendet: Autosave weg – außer eine Wiederherstellung wartet noch (dann bleibt sie fürs nächste Mal)
      if (!wiederherstellung.peek()) await rahmenPlattform.sitzungLoeschen().catch(() => {});
      rahmenPlattform.schliessenBestaetigt();
    });
  });
  return () => {
    clearInterval(uhr);
    for (const f of los) f();
  };
}
