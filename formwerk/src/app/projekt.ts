// Projektformat 3: ein 3MF-Container, den Slicer direkt öffnen können.
//   3D/3dmodel.model           Slicer-Netz: je Exporteinheit ein Objekt (sichtbar mit „Im Export“, ohne Inlays,
//                              Feinheit normal; werkzeuge/export.ts slicerNetz)
//   Metadata/formwerk.json     Szene + Manifest (Schema: daten/schema.ts, beim Lesen mit zod geprüft)
//   Formwerk/shapes/<hash>.brep B-Rep je Shape (auch `basis` der Merkmale), inhaltsadressiert, Tags im JSON
//   Formwerk/netze/<hash>.bin  Netz je Netzkörper (Format netz-f32, unten), inhaltsadressiert
// Seit 0.8.6 ohne Drucker: Format-2-Dateien (0.8.x) hebt daten/migration.ts beim Lesen auf 3 (Erzeuger umgestellt,
// Druckhilfen entfernt, Probestücke flach); die Meldung dazu zeigt der Aufrufer, sobald er das Öffnen festschreibt
// (projektMeldung nach laden), nicht schon beim Lesen.
// Dateien aus einer neueren Formwerk-Version (gleiches Format, aber Felder oder Container-Dateien, die diese Version
// nicht kennt): projektLesen merkt, was beim Speichern verloren ginge. Ist die Szene geladen, steht der Hinweis in
// `neuereVersion` – projektMeldung nennt ihn beim Öffnen, und vor dem ersten Überschreiben der Datei wird gefragt
// (ueberschreibenKlaeren; „Speichern unter …“ lässt das Original stehen). Still verworfen wird nichts.

import { signal } from "@preact/signals";
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { migrationsText, projektMigrieren } from "../daten/migration.ts";
import { neuerHinweis } from "../daten/projektformat.ts";
import { HAUT_FORMAT, HAUT_FORMAT_GETEILT, hautDekodieren, hautKodieren, hautKodierenGeteilt, hautSkelettVerweise, skelettDekodieren, skelettKodieren } from "../netz/haut-format.ts";
import { hautPruefen, hautSetzen, hautVon, type Knochen, skelettPruefen } from "../netz/haut.ts";
import { masseOhneBezug, type NetzRef, Objekt, ohneAltlasten, type Projekt, PROJEKT_VERSION, projektPruefen, type ShapeRef, VERWORFEN_GRENZE, verworfeneFelder } from "../daten/schema.ts";
import { erzeugerDef } from "../erzeuger/registry.ts";
import { type ZipArchiv, ZipFehler, zipOeffnen } from "../import/zip.ts";
import type { Handle } from "../kern2/protokoll.ts";
import { brauchtBasis, LEERE_AUSWAHL, leereSzene, type NetzDaten, type Szene, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { VERLAUF_DATEI, verlaufSchreiben, verlaufVermerken, verlaufVerworfen, verlaufVormerken } from "../szene/verlauf-datei.ts";
import { VERSION } from "../version.ts";
import { slicerNetz } from "../werkzeuge/export.ts";
import { merkmalArt } from "../werkzeuge/merkmale.ts";
import { ebenenAktuell } from "./ebenen.ts";
import { beiSchritt, k, verlaufZu, zustand } from "./zustand.ts";
// App-Rahmen: Ungespeichert, Zuletzt geöffnet, Vorschaubild, Autosave – Abschnitt am Ende der Datei
import { computed, effect, untracked } from "@preact/signals";
import { aktiv, anforderung, meldung, starten } from "../befehle/rahmen.ts";
import type { ZuletztEintrag } from "../daten/schema.ts";
import { type Ablauf, laufendeAblaeufe, verwerfendeAblaeufe } from "../fern/marken.ts";
import { fernBelegt } from "../fern/verteiler.ts";
import { projektDaten, rahmenPlattform, type SitzungDatei, type SitzungStand, speicherOptionen } from "../plattform.ts";
import { einstellen, einstellungen } from "../zustand/einstellungen.ts";
import { kernBereit, laden, stand, verlaufEintraege } from "./zustand.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const projektName = signal(tr("Neues Projekt"));
export const projektPfad = signal<string | null>(null);
export const gespeicherterZustand = signal<Zustand | null>(null); // für „ungespeichert“-Anzeige

const APP = `Formwerk ${VERSION}`;
const SHAPES = "Formwerk/shapes/"; // sprache: fest
const NETZE = "Formwerk/netze/"; // Netzkörper (Schema 2.1), inhaltsadressiert wie die Shapes · sprache: fest
const HAEUTE = "Formwerk/haut/"; // Skelett und Hautgewichte eines Netzes (NetzRef.haut), ebenso inhaltsadressiert · sprache: fest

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
  if (!Number.isInteger(punkte) || punkte < 1) return tr("Punktzahl");
  if (indizes.length % 3 !== 0 || indizes.length < 3) return tr("Dreieckszahl");
  for (let i = 0; i < positionen.length; i++) if (!Number.isFinite(positionen[i])) return tr("Punkt ist keine endliche Zahl");
  for (let i = 0; i < indizes.length; i++) if (!(indizes[i] < punkte)) return tr("Index außerhalb");
  return null;
}

export function netzKodieren(n: NetzDaten): Uint8Array {
  const fehler = netzPruefen(n.positionen, n.indizes);
  if (fehler) throw new Error(tr`Netz ungültig: ${fehler}`);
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
  const kaputt = (was: string) => new Error(tr`Netz ist beschädigt (${was})`);
  if (d.byteLength < KOPF) throw kaputt(tr("zu kurz"));
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  if (dv.getUint32(0, true) !== NETZ_KENNUNG) throw kaputt(tr("Kennung"));
  const punkte = dv.getUint32(4, true);
  const dreiecke = dv.getUint32(8, true);
  if (d.byteLength !== KOPF + 12 * punkte + 12 * dreiecke) throw kaputt(tr("Länge"));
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
  return tr`${liste.length === 1 ? tr("1 Maß ohne Bezug wurde") : tr`${liste.length} Maße ohne Bezug wurden`} nicht gespeichert: ${namen}${rest > 0 ? tr` und ${rest} ${rest === 1 ? "weiteres" : "weitere"}` : ""}`;
}

// Speichern von Hand (werkzeuge/datei.ts) hinterlegt hier, was es als Warnung gemeldet hat – Maße ohne Bezug stehen
// nicht in der Datei, die Sicherungskopie der bisherigen Datei ließ sich nicht anlegen (sonst null) – die
// Ungespeichert-Nachfrage (ungespeichertKlaeren) macht damit nicht sofort weiter
let vonHandOhneBezug: string | null = null;
export function vonHandOhneBezugMerken(text: string | null): void {
  vonHandOhneBezug = text;
}

export async function projektSchreiben(z: Zustand = zustand.peek(), erstellt?: string): Promise<Uint8Array> {
  // Speichern (von Hand, per Fern): wie alt der Stand ist, gilt ab hier fest (gespeichertAlter, unten)
  if (!fuerAutosave) gespeichertAlter.set(z, standVon.get(z) ?? stand.peek());
  // der Verlauf gehört nur dazu, wenn z gerade der jetzige Zustand ist – vor dem ersten Warten festhalten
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
  // Skelette (netz/haut-format.ts): eines, das mehrere Netze der Szene tragen (die Teile einer FBX), steht nur einmal
  // im Projekt („haut-fwh2“ mit eigener Skelett-Datei) – sonst wüchse jede Datei und jeder Autosave mit Teile × Knochen.
  // Das Skelett eines einzelnen Netzes bleibt in dessen Haut-Datei („haut-fwh1“, wie bisher). Gezählt werden die Netze
  // der Szene und aller Verlaufsschritte – netzRef schreibt auch diese, sonst stünde ein Skelett, das nur noch im Verlauf
  // mehrere Teile trägt, dort wieder in jeder Haut-Datei.
  const skelette = new Map<readonly Knochen[], { hash: string; daten: Uint8Array }>();
  const skelett = async (ks: readonly Knochen[]) => {
    let s = skelette.get(ks);
    if (!s) {
      const daten = skelettKodieren(ks);
      skelette.set(ks, (s = { hash: await sha256(daten), daten }));
    }
    return s;
  };
  const skelettNutzer = new Map<string, number>();
  const gezaehlt = new Set<NetzDaten>();
  const szenen = [z.szene, ...(verlauf?.eintraege.map((e) => e.zustand.szene) ?? [])];
  for (const sz of szenen)
    for (const o of sz.objekte.values()) {
      if (o.art !== "netz" || gezaehlt.has(o.netz)) continue;
      gezaehlt.add(o.netz);
      const h = hautVon(o.netz);
      if (!h || hautPruefen(h, o.netz.positionen.length / 3)) continue;
      const { hash } = await skelett(h.knochen);
      skelettNutzer.set(hash, (skelettNutzer.get(hash) ?? 0) + 1);
    }
  const netzRefs = new Map<NetzDaten, NetzRef>();
  const netzRef = async (n: NetzDaten): Promise<NetzRef> => {
    let ref = netzRefs.get(n);
    if (!ref) {
      const d = netzKodieren(n);
      const hash = await sha256(d);
      dateien[`${NETZE}${hash}.bin`] = d;
      ref = { hash, format: "netz-f32", punkte: n.positionen.length / 3, dreiecke: n.indizes.length / 3 };
      // Haut (netz/haut.ts): hautSetzen lässt nur Stimmiges zu; sonst bliebe sie weg, statt das Speichern scheitern zu lassen
      const h = hautVon(n);
      if (h && !hautPruefen(h, ref.punkte)) {
        const s = await skelett(h.knochen);
        const geteilt = (skelettNutzer.get(s.hash) ?? 0) >= 2 && (!h.ursprung || !skelettPruefen(h.ursprung.knochen));
        let hd: Uint8Array;
        if (geteilt) {
          dateien[`${HAEUTE}${s.hash}.bin`] = s.daten;
          const u = h.ursprung && (await skelett(h.ursprung.knochen));
          if (u) dateien[`${HAEUTE}${u.hash}.bin`] = u.daten;
          hd = hautKodierenGeteilt(h, s.hash, u?.hash);
        } else hd = hautKodieren(h);
        const hh = await sha256(hd);
        dateien[`${HAEUTE}${hh}.bin`] = hd;
        ref = { ...ref, haut: { hash: hh, format: geteilt ? HAUT_FORMAT_GETEILT : HAUT_FORMAT, knochen: h.knochen.length, punkte: ref.punkte } };
      }
      netzRefs.set(n, ref);
    }
    return ref;
  };
  const objekte: Objekt[] = [];
  // Konstruktionsebenen: gespeichert wird die aktuell abgeleitete Lage; ist der Bezug nicht mehr ableitbar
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
      // basis wie shape: inhaltsadressiert, gleiches Handle nur einmal. Gebraucht von Merkmalen und den
      // Magnettaschen (sie rechnen aus der Basis neu – 0.8 schrieb sie dort nicht, alte Taschen lassen sich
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
    ...(z.szene.gelenke?.length && { gelenke: [...z.szene.gelenke] }),
    ...(z.szene.explosion && { explosion: z.szene.explosion }),
  };
  projektPruefen(projekt); // nie etwas schreiben, das wir selbst nicht wieder lesen könnten
  // Verlauf im Projekt (szene/verlauf-datei.ts) – Shapes und Netze inhaltsadressiert bei denen der Szene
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
  // Vorschaubild (Metadata/thumbnail.png wie bei den Slicern – Startfenster, Slicer und Dateimanager zeigen es)
  const bild = await vorschaubildHolen();
  if (bild) vorschaubildEintragen(basis, bild);
  // Häute ungepackt: Gewichte sind so gleichförmig (meist 1 und 0), dass sie gepackt über die Aufblähgrenze beim Lesen
  // (import/zip.ts, 100-fach) kämen – die Haut ginge dann beim Öffnen verloren
  const eintraege: Zippable = { ...basis, ...dateien, "Metadata/formwerk.json": strToU8(JSON.stringify(projekt, null, 1)) };
  for (const name of Object.keys(dateien)) if (name.startsWith(HAEUTE)) eintraege[name] = [dateien[name], { level: 0 }];
  const aus = zipSync(eintraege);
  projektDaten.add(aus); // plattform.speichern legt dafür Sicherungskopien an
  if (ohne.length) weggelassen.set(aus, ohne.map((o) => ({ id: o.id, name: o.name })));
  return aus;
}

// Meldung der Migration (Format 2 → 3) je gelesener Szene – bis der Aufrufer das Öffnen festschreibt
const dateiMeldung = new WeakMap<Szene, string>();

// ── Projekt aus einer neueren Formwerk-Version ──
// Was beim Speichern über die Datei verloren ginge, je gelesener Szene (daten/projektformat.ts neuerHinweis)
const dateiNeuer = new WeakMap<Szene, string>();
const neuerGemeldet = new WeakSet<Szene>();
// Der Hinweis zum geladenen Projekt. Gesetzt, sobald eine solche Szene geladen ist (jedes Laden – Öffnen, Neu,
// Wiederherstellen – stellt ihn neu), weg nach dem ersten Speichern: dann stammt die Datei von dieser Version. Ebenso
// gesetzt nach dem Wiederherstellen einer Sicherung, nach der die Projektdatei noch einmal gespeichert wurde
// (dateiNeuerText): auch dann ginge beim Überschreiben ein neuerer Stand verloren.
export const neuereVersion = signal<{ text: string } | null>(null);
// Projekt-Generation: zählt jedes Laden (Öffnen, Neu, Wiederherstellen – auch per Fern). Was vor einem Warten begann
// (Autosave, Speichern per Fern), prüft danach, ob noch dasselbe Projekt geladen ist – sonst gehört sein Ergebnis zu
// einem anderen und ändert weder dessen Autosave noch Pfad, Name oder Hinweis.
let generation = 0;
export const projektGeneration = (): number => generation;
beiSchritt((e) => {
  if (e.art !== "laden") return;
  generation++;
  const text = dateiNeuer.get(e.zustand.szene);
  neuereVersion.value = text ? { text } : null;
});
// Container-Einträge, die projektSchreiben selbst (neu) schreibt: Slicer-Netz (daten/dreimf.ts), Vorschaubild, Projekt,
// Shapes, Netze, Häute und Verlauf – ihr Inhalt kommt beim Speichern aus der Szene, das ist kein Verlust. Alles andere im
// Container (auch außerhalb von Formwerk/, etwa Metadata/zusatz.json) schriebe Speichern nicht zurück.
const SELBST_GESCHRIEBEN = /^(\[Content_Types\]\.xml|_rels\/\.rels|3D\/3dmodel\.model|Metadata\/(formwerk\.json|thumbnail\.png)|Formwerk\/(verlauf\.json|shapes\/[0-9a-f]{64}\.brep|netze\/[0-9a-f]{64}\.bin|haut\/[0-9a-f]{64}\.bin))$/;
// Namen aus dem Inhaltsverzeichnis – dafür wird nichts entpackt
const fremdeDateien = (namen: readonly string[]): string[] => [...new Set(namen.filter((n) => !n.endsWith("/") && !SELBST_GESCHRIEBEN.test(n)))].sort();
// Was am Verlauf der Datei (Formwerk/verlauf.json, szene/verlauf-datei.ts) beim Speichern verloren ginge: was sein
// eigenes Schema abstreift (verlaufVerworfen: an der Wurzel, an Schritten, Gruppen, Komponenten, Variablen, Auswahl …),
// dazu Felder seiner Objekte, die das Objekt-Schema abstreift (dasselbe wie für die Szene – also nur, was eine neuere
// Version geschrieben haben kann; bekannte Altlasten nicht), und der ganze Verlauf, wenn ihn diese Version nicht lesen
// kann (das Schema nimmt ihn nicht an, etwa ein neueres Verlaufsformat) – dann schriebe Speichern ihn nicht zurück.
// Eine kaputte Datei ist kein Hinweis auf eine neuere Version und zählt nicht. Höchstens `grenze`.
function verlaufVerluste(roh: Uint8Array | undefined, grenze = VERWORFEN_GRENZE): string[] {
  if (!roh) return [];
  let v: unknown;
  try {
    v = JSON.parse(strFromU8(roh));
  } catch {
    return [];
  }
  const liste = (x: unknown, k: string): unknown[] => (x && typeof x === "object" && Array.isArray((x as Record<string, unknown>)[k]) ? ((x as Record<string, unknown>)[k] as unknown[]) : []);
  const schritte = liste(v, "schritte");
  const aus = verlaufVerworfen(v, grenze);
  if (!aus) return schritte.length > 1 ? [VERLAUF_DATEI] : [];
  schritte.forEach((s, i) =>
    liste(s, "objekte").forEach((o, j) => {
      const r = aus.length < grenze ? Objekt.safeParse(o) : null;
      if (!r?.success) return; // unlesbar: der Schritt fällt beim Öffnen weg, das meldet der Verlauf selbst
      const ohne = (ohneAltlasten({ objekte: [o] }) as { objekte: unknown[] }).objekte[0];
      for (const f of verworfeneFelder(ohne, r.data, grenze - aus.length)) aus.push(tr`verlauf.schritte[${i}].objekte[${j}].${f}`);
    }),
  );
  return aus;
}

// Vor dem Überschreiben der geöffneten Datei, solange der Hinweis gilt: „Speichern unter …“ (sicher), überschreiben
// oder abbrechen. Die Oberfläche zeigt die Frage (ui/Startfenster.tsx), Speichern von Hand stellt sie (werkzeuge/datei.ts).
export type UeberschreibenWahl = "unter" | "ueberschreiben" | "abbrechen";
export interface UeberschreibenFrage {
  text: string;
  antworten(w: UeberschreibenWahl): void;
}
export const ueberschreibenFrage = signal<UeberschreibenFrage | null>(null);
// weiter: speichern wie gewohnt (kein Hinweis, noch keine Datei oder ausdrücklich „überschreiben“) · unter: unter neuem
// Namen · abbrechen: gar nicht
export async function ueberschreibenKlaeren(): Promise<"weiter" | "unter" | "abbrechen"> {
  const n = neuereVersion.peek();
  if (!n || projektPfad.peek() === null) return "weiter";
  ueberschreibenFrage.peek()?.antworten("abbrechen");
  const w = await new Promise<UeberschreibenWahl>((ok) => {
    ueberschreibenFrage.value = { text: n.text, antworten: (x) => (ueberschreibenFrage.value = null, ok(x)) };
  });
  return w === "ueberschreiben" ? "weiter" : w;
}

// Ein Shape je Inhalt UND Tags: gleiche Bytes mit anderen Tags (z. B. frisch eingebacken) bleiben zwei Handles,
// sonst bekäme ein Objekt die Tags eines anderen
const shapeSchluessel = (r: ShapeRef) => `${r.hash}|${r.flaechenTags.join(",")}|${r.kantenTags.join(",")}`;

// Liest ein Projekt (Format 2 wird dabei auf 3 gehoben), ohne etwas zu melden: die Meldung der Migration wird nur
// vorgemerkt. Der Aufrufer prüft danach womöglich noch einmal (Fern: belegt/ungespeichert, weil der Nutzer während
// des Ladens weitergearbeitet hat) – scheitert das, ist nichts geöffnet und es gibt nichts zu melden.
// o.verlauf: false – den Verlauf der Datei nicht lesen (Einfügen in eine bestehende Szene)
export async function projektLesen(daten: Uint8Array, o: { verlauf?: boolean } = {}): Promise<Szene> {
  // Entpackt wird nur, wonach unten gefragt wird – Projekt, Vorschaubild, Verlauf und die Shapes und Netze, auf die sie
  // verweisen; das Slicer-Netz und fremde Einträge bleiben gepackt. Größen und Datenbereiche prüft import/zip.ts, bevor
  // etwas entpackt wird (Zip-Bomben enden mit einer Meldung, statt die Oberfläche einzufrieren).
  let zip: ZipArchiv;
  try {
    zip = zipOeffnen(daten, tr("Die Datei"));
  } catch (f) {
    if (f instanceof ZipFehler && f.art === "grenze") throw f;
    throw new Error(tr("Die Datei ist kein 3MF/Zip-Archiv"));
  }
  const teil = (name: string) => zip.lesen(name);
  const json = teil("Metadata/formwerk.json");
  if (!json) throw new Error(tr("Diese 3MF-Datei enthält kein Formwerk-Projekt (nur ein Netz) – Datei → Importieren liest sie als Netz."));
  const m = projektMigrieren(JSON.parse(strFromU8(json)), erzeugerDef, merkmalArt);
  const p = projektPruefen(m.roh);
  // Vorschaubild fürs Startfenster (Zuletzt geöffnet): erst, wenn feststeht, dass es ein Projekt ist, und vor dem Kern
  // (scheitert es, hängt noch nichts im Kern); gemerkt erst, wenn das Lesen gelungen ist
  const bild = teil(VORSCHAUBILD) ?? null;
  // Was diese Version nicht kennt (das Schema streift es ab, projektSchreiben schriebe es nicht zurück) – ohne die
  // bekannten Altlasten, die sie bewusst verwirft
  const unbekannt = verworfeneFelder(ohneAltlasten(m.roh), p);
  // Netze zuerst (ohne Kern): Prüfsumme, Format, Zahlen wie im NetzRef. Gleicher Hash → dieselben Netzdaten.
  // Die Haut (NetzRef.haut) ist ein Zusatz: ist ihre Datei kaputt, zu kurz, zu groß, von einem unbekannten Format oder
  // passt nicht zum Netz, lädt das Netz trotzdem – ohne Haut und mit einer Meldung (hautMeldungen), nie mit einer Ausnahme.
  const hautMeldungen: string[] = [];
  const netzRoh = new Map<string, NetzDaten>(); // Netz-Hash → Punkte und Dreiecke
  const netze = new Map<string, NetzDaten>(); // Netz-Hash + Haut-Hash → Netzdaten (gleiche Haut ⇒ dieselben Netzdaten)
  const netzHolen = async (r: NetzRef, name?: string): Promise<NetzDaten> => {
    let roh = netzRoh.get(r.hash);
    if (!roh) {
      const d = teil(`${NETZE}${r.hash}.bin`);
      if (!d) throw new Error(tr`Netz ${r.hash.slice(0, 8)} fehlt im Projekt`);
      if ((await sha256(d)) !== r.hash) throw new Error(tr`Netz ${r.hash.slice(0, 8)} ist beschädigt (Prüfsumme)`);
      roh = netzDekodieren(d);
      netzRoh.set(r.hash, roh);
    }
    const schluessel = `${r.hash}|${r.haut?.hash ?? ""}`;
    let n = netze.get(schluessel);
    if (!n) {
      // eigene Netzdaten je Haut: die Haut hängt an ihrer Identität (netz/haut.ts), ein Netz ohne Haut darf keine erben
      n = { positionen: roh.positionen, indizes: roh.indizes };
      if (r.haut) {
        const grund = await hautLesen(r.haut, n);
        if (grund && name !== undefined) hautMeldungen.push(tr`Skelett und Hautgewichte von „${name}“ fehlen: ${grund} – das Netz ist unverändert da`);
      }
      netze.set(schluessel, n);
    }
    return n;
  };
  // Skelette nach dem Hash ihrer Skelett-Datei, je Projekt einmal gelesen: Häute mit gleichem Skelett teilen danach eine
  // Knochenliste – auch die aus „haut-fwh1“, die es je Netz einzeln mitbringen (Projekte vor dem geteilten Skelett)
  const skelette = new Map<string, Promise<readonly Knochen[] | string>>();
  const skelettHolen = (hash: string) => {
    let s = skelette.get(hash);
    if (!s) {
      s = (async () => {
        const d = teil(`${HAEUTE}${hash}.bin`);
        if (!d) return tr("Skelett fehlt im Projekt");
        if ((await sha256(d)) !== hash) return tr("Prüfsumme des Skeletts stimmt nicht (Datei beschädigt)");
        const r = skelettDekodieren(d);
        return "fehler" in r ? tr`Skelett beschädigt (${r.fehler})` : r.knochen;
      })();
      skelette.set(hash, s);
    }
    return s;
  };
  // Haut aus der Datei an die Netzdaten hängen; Rückgabe: der Grund, falls sie fehlt (nie eine Ausnahme)
  const hautLesen = async (r: NonNullable<NetzRef["haut"]>, n: NetzDaten): Promise<string | null> => {
    try {
      if (r.format !== HAUT_FORMAT && r.format !== HAUT_FORMAT_GETEILT) return tr`Format „${r.format.slice(0, 32)}“ kennt diese Version nicht`;
      const d = teil(`${HAEUTE}${r.hash}.bin`);
      if (!d) return tr("Datei fehlt im Projekt");
      if ((await sha256(d)) !== r.hash) return tr("Prüfsumme stimmt nicht (Datei beschädigt)");
      const verweise = hautSkelettVerweise(d);
      if ((r.format === HAUT_FORMAT_GETEILT) !== verweise.length > 0) return tr("Angaben im Projekt passen nicht zur Datei");
      const geladen = new Map<string, readonly Knochen[]>();
      for (const v of verweise) {
        const k = await skelettHolen(v);
        if (typeof k === "string") return k;
        geladen.set(v, k);
      }
      const h = hautDekodieren(d, n.positionen.length / 3, (x) => geladen.get(x));
      if ("fehler" in h) return tr`Datei beschädigt (${h.fehler})`;
      if (h.haut.knochen.length !== r.knochen || r.punkte !== n.positionen.length / 3) return tr("Angaben im Projekt passen nicht zur Datei");
      let haut = h.haut;
      if (!verweise.length) {
        // „haut-fwh1“: gleiches Skelett wie ein schon gelesenes ⇒ dessen Knochenliste
        const hash = await sha256(skelettKodieren(haut.knochen));
        const da = skelette.get(hash);
        if (da) {
          const k = await da;
          if (typeof k !== "string") haut = { ...haut, knochen: k };
        } else skelette.set(hash, Promise.resolve(haut.knochen));
      }
      hautSetzen(n, haut);
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : tr("nicht lesbar");
    }
  };
  for (const o of p.objekte) {
    if (o.art !== "netz") continue;
    const n = await netzHolen(o.netz, o.name);
    if (n.positionen.length !== 3 * o.netz.punkte || n.indizes.length !== 3 * o.netz.dreiecke) throw new Error(tr`Netz ${o.netz.hash.slice(0, 8)} passt nicht zu ${o.id} (Punkt- oder Dreieckszahl)`);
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
    const d = teil(`${SHAPES}${r.hash}.brep`);
    if (!d) throw new Error(tr`Shape ${r.hash.slice(0, 8)} fehlt im Projekt`);
    if (!gepruefte.has(r.hash)) {
      if ((await sha256(d)) !== r.hash) throw new Error(tr`Shape ${r.hash.slice(0, 8)} ist beschädigt (Prüfsumme)`);
      gepruefte.add(r.hash);
    }
    shapes.set(schluessel, { ...r, daten: d });
  };
  for (const o of p.objekte) {
    if (!("shape" in o)) continue;
    await vormerken(o.shape);
    if (o.art === "koerper" && o.basis) await vormerken(o.basis);
  }
  // Shapes des Verlaufs im selben Zug – fehlt eins, fällt nur sein Schritt (samt fernerer) weg
  const verlaufPlan =
    o.verlauf === false
      ? null
      : await verlaufVormerken(teil(VERLAUF_DATEI), {
          vormerken: (r) => vormerken(r).then(() => true, () => false),
          netz: async (r) => {
            try {
              return await netzHolen(r); // Netz kaputt: der Schritt fällt weg; Haut kaputt: der Schritt bleibt ohne Haut
            } catch {
              return null;
            }
          },
        });
  // Dazu, was am Verlauf und im Container verloren ginge (beim Einfügen zählt nur das Projekt selbst)
  const imVerlauf = o.verlauf === false ? [] : verlaufVerluste(teil(VERLAUF_DATEI));
  const neuer = neuerHinweis(m.roh, { app: VERSION, felder: [...unbekannt, ...imVerlauf], mehr: unbekannt.length >= VERWORFEN_GRENZE || imVerlauf.length >= VERWORFEN_GRENZE, dateien: fremdeDateien(zip.namen) });
  // Alle auf einmal (siehe oben), aber jedes Ergebnis abwarten: kann der Kern eines nicht lesen (Bytes kaputt, obwohl
  // die Prüfsumme stimmt), gehen die schon gelesenen gleich zurück – sie gehören zu nichts – und die Meldung nennt das
  // Shape statt des Fehlertexts aus dem Kern
  const gelesen = await Promise.allSettled(
    [...shapes].map(async ([schluessel, s]) => [schluessel, (await k().anfrage("lesen", { daten: s.daten, format: s.format, flaechenTags: s.flaechenTags, kantenTags: s.kantenTags })).handle] as const),
  );
  const kaputt = gelesen.findIndex((r) => r.status === "rejected");
  if (kaputt >= 0) {
    const fertig = gelesen.flatMap((r) => (r.status === "fulfilled" ? [r.value[1]] : []));
    if (fertig.length) await k().anfrage("freigeben", { handles: fertig }).catch(() => {}); // nie übernommen; ein toter Kern hat sie ohnehin nicht mehr
    // Ein abgestürzter Kern oder ein Abbruch bleibt, was er ist – auch wenn ein anderes Shape zuvor an seinen Daten
    // scheiterte. Erst wenn alle Ablehnungen an den Daten liegen, nennt die Meldung das erste kaputte Shape
    const anDaten = (grund: unknown) => {
      const code = (grund as { code?: unknown } | null)?.code;
      return code === "geometrie_fehlgeschlagen" || code === "ungueltige_eingabe";
    };
    const anderes = gelesen.find((r) => r.status === "rejected" && !anDaten(r.reason)) as PromiseRejectedResult | undefined;
    if (anderes) throw anderes.reason;
    const grund = (gelesen[kaputt] as PromiseRejectedResult).reason;
    throw new Error(tr`Shape ${[...shapes.values()][kaputt].hash.slice(0, 8)} lässt sich nicht lesen (beschädigt)`, { cause: grund });
  }
  const handles = new Map<string, Handle>(gelesen.map((r) => (r as PromiseFulfilledResult<readonly [string, Handle]>).value)); // shapeSchluessel → Handle
  const handle = (r: ShapeRef) => handles.get(shapeSchluessel(r))!;
  const objekte = new Map<string, SzObjekt>();
  for (const o of p.objekte) {
    if (o.art === "netz") {
      objekte.set(o.id, { ...o, netz: netze.get(`${o.netz.hash}|${o.netz.haut?.hash ?? ""}`)! });
    } else if (o.art === "koerper") {
      const { shape, basis, ...rest } = o;
      objekte.set(o.id, { ...rest, handle: handle(shape), ...(basis && { basisHandle: handle(basis) }) });
    } else if ("shape" in o) {
      const { shape, ...rest } = o;
      objekte.set(o.id, { ...rest, handle: handle(shape) } as SzObjekt);
    } else objekte.set(o.id, o as SzObjekt);
  }
  const szene: Szene = { ...leereSzene(), objekte, gruppen: p.gruppen, komponenten: p.komponenten, variablen: p.variablen, ...(p.rezepte?.length && { rezepte: p.rezepte }), ...(p.gelenke?.length && { gelenke: p.gelenke }), ...(p.explosion && { explosion: p.explosion }) };
  if (verlaufPlan) verlaufVermerken(szene, verlaufPlan.bauen(szene, handle)); // laden() übernimmt ihn
  const text = [migrationsText(m.bericht), ...hautMeldungen].filter(Boolean).join(" · ");
  if (text) dateiMeldung.set(szene, text);
  if (neuer) dateiNeuer.set(szene, neuer.text);
  letztesBild = bild;
  return szene;
}

// Nach laden(alsZustand(szene)): die Meldung der Migration („Aus 0.8 übernommen: …“) und der Hinweis auf Angaben aus
// einer neueren Formwerk-Version, wenn genau diese Szene jetzt geladen ist, und nur einmal; sonst null. Oberfläche
// (meldung – als Warnung, solange neuereVersion gilt) und Fern (meldungAufnehmen) zeigen sie an.
export function projektMeldung(szene: Szene): string | null {
  if (zustand.peek().szene !== szene) return null;
  const migration = dateiMeldung.get(szene);
  dateiMeldung.delete(szene);
  const neuer = neuerGemeldet.has(szene) ? undefined : dateiNeuer.get(szene);
  neuerGemeldet.add(szene);
  return [migration, neuer].filter(Boolean).join(" · ") || null;
}

export const alsZustand = (s: Szene): Zustand => ({ szene: s, auswahl: LEERE_AUSWAHL });

// ── App-Rahmen: Ungespeichert, Zuletzt geöffnet, Vorschaubild, Autosave + Wiederherstellen ─────────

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
export const vorschaubildZuletzt = (): Uint8Array | null => letztesBild; // für Tests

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
// `vorher`: der Zustand, für den schon gefragt wurde – hat der Nutzer während des Lesens weitergearbeitet, wird erneut
// gefragt (Abbruch → OeffnenAbgebrochen, nichts geladen).
// `text`: die Meldung nach dem Öffnen (Zahl der Objekte → Text); dahinter stehen Migration und der Hinweis auf eine
// neuere Version (projektMeldung) – als Warnung, wenn beim Speichern etwas verloren ginge. `neuer`: der Hinweis gilt
// für diesen Stand weiter (Wiederherstellen eines Autosaves, der zu einem solchen Projekt gehört).
export class OeffnenAbgebrochen extends Error {}
export async function projektOeffnenAus(d: { name: string; pfad: string; daten: Uint8Array }, o: { gespeichert?: boolean; vorher?: Zustand; text?: (objekte: number) => string; neuer?: string } = {}): Promise<number> {
  let szene = await projektLesen(d.daten);
  // Hat der Nutzer während des Lesens weitergearbeitet, wird gefragt. Solange die Nachfrage offen ist (und beim Speichern
  // auf ihre Antwort hin), stehen die gelesenen Handles in keinem Verlauf – das Kern-Aufräumen gäbe sie frei und das
  // geöffnete Projekt zeigte auf tote Shapes. Darum nach einer wirklich gestellten Nachfrage neu lesen und ohne
  // weiteres Warten laden; ändert sich die Szene beim zweiten Lesen wieder, noch einmal fragen. Die Handles des
  // verworfenen Lesens räumt das nächste Aufräumen weg.
  for (let stand = o.vorher; stand && zustand.peek() !== stand; ) {
    const gefragt = ungespeichert.peek();
    if (!(await ungespeichertKlaeren(tr("Öffnen")))) throw new OeffnenAbgebrochen(tr("Öffnen abgebrochen"));
    if (!gefragt) break; // nichts zu verlieren: keine Nachfrage, kein Warten
    stand = zustand.peek();
    szene = await projektLesen(d.daten);
  }
  laden(alsZustand(szene));
  if (o.neuer) neuereVersion.value = { text: o.neuer };
  const zusatz = projektMeldung(szene) ?? o.neuer;
  projektPfad.value = d.pfad || null;
  projektName.value = d.name.replace(/\.3mf$/i, "");
  gespeicherterZustand.value = o.gespeichert === false ? null : zustand.peek();
  const text = [o.text?.(szene.objekte.size), zusatz].filter(Boolean).join(" · ");
  if (text) meldung.value = { text, art: neuereVersion.peek() ? "warnung" : "info" };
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
  if (w === "abbrechen") {
    // Eine neue Nachfrage löst die offene ab (oben): das ist kein Abbruch des Nutzers, die neue steht ja noch da
    if (!nachfrage.peek()) meldung.value = { text: tr("Abgebrochen – dein Teil ist noch da."), art: "info" };
    return false;
  }
  if (w === "verwerfen") return true;
  vonHandOhneBezugMerken(null);
  await starten("datei.speichern");
  if (ungespeichert.peek()) return false; // Dialog abgebrochen oder Fehler → nicht weiter
  // Gespeichert, aber mit einer Warnung (Maße ohne Bezug stehen nicht in der Datei, die Sicherungskopie fehlt): einmal
  // anhalten. Sonst ginge das Fenster zu (Beenden, Update) oder die Szene wäre weg (Neu, Öffnen), bevor die Warnung zu
  // lesen ist – die Maße gingen still verloren. Der Stand gilt als gespeichert; dasselbe noch einmal macht ohne
  // Nachfrage weiter.
  const ohne = vonHandOhneBezug;
  if (ohne) meldung.value = { text: tr`${ohne} – „${was}“ angehalten, noch einmal wählen macht weiter`, art: "warnung" };
  return !ohne;
}

// ── Autosave + Wiederherstellen nach Absturz ──
// Der Autosave der laufenden Sitzung und die Wiederherstellungen, über die noch nicht entschieden ist, liegen getrennt
// (Hauptprozess: electron/sitzung.cjs). Ein Autosave ersetzt deshalb nie eine wartende Wiederherstellung; weg nimmt sie
// erst „Wiederherstellen“ oder „Verwerfen“ (wiederherstellungErledigen) – danach wird die nächste wartende angeboten.
export interface SitzungInfo {
  name: string;
  pfad: string | null;
  zeit: string;
  objekte: number;
  // info.json der Sicherung fehlte oder war unlesbar: Name aus dem Dateinamen, Zeit von der Datei, Objekte gezählt
  unvollstaendig?: true;
  // der Stand gehört zu einem Projekt aus einer neueren Formwerk-Version (neuereVersion): gilt nach dem Wiederherstellen weiter
  neuer?: string;
}
export interface Wiederherstellung {
  info: SitzungInfo;
  daten: Uint8Array;
  kennung?: string; // für die Entscheidung im Hauptprozess; fehlt bei einem älteren Hauptprozess
  weitere?: number; // so viele warten außer dieser noch
  // der eigene Autosave dieser Sitzung, beiseitegelegt, als eine andere Sicherung wiederhergestellt wurde
  beiseite?: true;
  // die Projektdatei unter info.pfad wurde nach dieser Sicherung gespeichert (ihre Änderungszeit)
  dateiNeuer?: string;
}
export const wiederherstellung = signal<Wiederherstellung | null>(null);

export function sitzungInfoLesen(json: string): SitzungInfo | null {
  try {
    const x = JSON.parse(json) as Partial<SitzungInfo>;
    if (typeof x.zeit !== "string" || typeof x.name !== "string") return null;
    return { name: x.name.slice(0, 200), pfad: typeof x.pfad === "string" && x.pfad ? x.pfad : null, zeit: x.zeit, objekte: typeof x.objekte === "number" ? x.objekte : 0, ...(typeof x.neuer === "string" && x.neuer && { neuer: x.neuer.slice(0, 2000) }) };
  } catch {
    return null;
  }
}
// Ohne brauchbare info.json: was die Datei selbst hergibt – ihr Name, ihre Änderungszeit, die Zahl ihrer Objekte
export function sitzungInfoAusDatei(d: { daten: Uint8Array; datei?: string; zeit?: string }): SitzungInfo {
  let objekte = 0;
  try {
    const json = zipOeffnen(d.daten, tr("Die Sicherung")).lesen("Metadata/formwerk.json");
    const liste: unknown = json && (JSON.parse(strFromU8(json)) as { objekte?: unknown }).objekte;
    if (Array.isArray(liste)) objekte = liste.length;
  } catch {
    /* kein lesbares Projekt: das zeigt sich beim Wiederherstellen */
  }
  return { name: (d.datei ?? tr("Sicherung")).replace(/\.3mf$/i, "") || tr("Sicherung"), pfad: null, zeit: d.zeit ?? "", objekte, unvollstaendig: true };
}
// beiseite und dateiZeit liefert die Sitzungsablage (electron/sitzung.cjs) zusätzlich zum Angebot
function angebotAus(s: SitzungDatei & { beiseite?: unknown; dateiZeit?: unknown }): Wiederherstellung {
  const info = (typeof s.info === "string" ? sitzungInfoLesen(s.info) : null) ?? sitzungInfoAusDatei(s);
  const datei = typeof s.dateiZeit === "string" ? new Date(s.dateiZeit).getTime() : NaN;
  const dateiNeuer = info.pfad !== null && datei > new Date(info.zeit).getTime() ? new Date(datei).toISOString() : undefined;
  return {
    info,
    daten: s.daten,
    ...(s.kennung !== undefined && { kennung: s.kennung }),
    ...(s.weitere ? { weitere: s.weitere } : {}),
    ...(s.beiseite === true && { beiseite: true as const }),
    ...(dateiNeuer && { dateiNeuer }),
  };
}
// Wurde die Projektdatei nach der Sicherung w gespeichert, gilt nach dem Wiederherstellen dasselbe wie für ein Projekt aus
// einer neueren Version (neuereVersion): die Meldung warnt, vor dem ersten Überschreiben wird gefragt (auch per Fern)
export function dateiNeuerText(w: Wiederherstellung): string | null {
  if (!w.dateiNeuer || !w.info.pfad) return null;
  const name = w.info.pfad.split(/[\\/]/).pop();
  return tr`Die Datei „${name}“ wurde nach dieser Sicherung noch einmal gespeichert (${new Date(w.dateiNeuer).toLocaleString(gebiet())}). Speichern über die Datei ersetzt diesen neueren Stand. „Speichern unter …“ lässt sie unverändert.`;
}
function wiederherstellenHinweis(w: Wiederherstellung): string | undefined {
  const datei = dateiNeuerText(w);
  const teile = [w.info.neuer, datei && !w.info.neuer?.includes(datei) ? datei : null].filter(Boolean);
  return teile.length ? teile.join(" ") : undefined;
}

// Marke der Sitzungsablage (electron/sitzung.cjs): kommt mit sitzungLesen und jeder Entscheidung, ein Autosave nennt
// sie. Mit einer veralteten (ein Autosave, der vor dem Wiederherstellen begann) schreibt der Hauptprozess nichts.
// undefined: älterer Hauptprozess oder noch nicht gelesen – dann prüft er nicht.
let sitzungMarke: number | undefined;
const markeMerken = (s: SitzungStand) => void (s.marke !== undefined && (sitzungMarke = s.marke));

// Die letzte Sitzungsprüfung (true: gelesen – die Marke gilt; ein älterer Hauptprozess hat keine) und ihr Ergebnis.
// Jeder Autosave wartet auf sie, auch die Notsicherung (ui/Fehlergrenze.tsx), und Aufräumen gibt es erst danach: bis
// der Hauptprozess den Autosave der vorigen Oberfläche beiseitegelegt hat, ersetzte oder löschte ihn sonst die leere
// Szene. Scheitert das Lesen, gibt es keinen Autosave (der nächste Versuch liest noch einmal).
let sitzungGelesen: Promise<boolean> | null = null;
let sitzungOk = false;
// „Die automatische Sicherung ist aus“ ist gemeldet – bis eine Prüfung wieder gelingt; scheitert danach erneut eine,
// kommt die Meldung noch einmal
let sitzungAusGemeldet = false;
// Beim Start: liegt noch ein Autosave, ist die letzte Sitzung nicht sauber zu Ende gegangen
export function sitzungPruefen(): Promise<void> {
  sitzungOk = false;
  const p = rahmenPlattform.sitzungLesen().then(
    (s) => {
      // Eine spätere Prüfung hat inzwischen neu gelesen: deren Marke und Angebot gelten, nicht die überholten von hier
      if (sitzungGelesen !== p) return true;
      sitzungMarke = s.marke;
      if (s.angebot) wiederherstellung.value = angebotAus(s.angebot);
      sitzungOk = true;
      sitzungAusGemeldet = false;
      return true;
    },
    (f: unknown) => {
      const grund = f instanceof Error ? f.message : String(f);
      // Überholt: eine spätere Prüfung hat inzwischen neu gelesen – ihr Ergebnis gilt, für die Marke wie fürs Melden.
      // Sonst hieße es „Die automatische Sicherung ist aus“, obwohl die spätere gelungen ist und gesichert wird
      if (sitzungGelesen !== p) {
        console.warn(`Überholte Sitzungsprüfung gescheitert – es gilt die spätere: ${grund}`);
        return false;
      }
      sitzungMarke = undefined;
      console.warn(`Sitzung nicht gelesen – keine automatische Sicherung: ${grund}`);
      if (!sitzungAusGemeldet) {
        sitzungAusGemeldet = true;
        meldung.value = { text: tr("Die automatische Sicherung ist aus: die letzte Sitzung ließ sich nicht prüfen – bitte von Hand speichern."), art: "warnung" };
      }
      return false;
    },
  );
  sitzungGelesen = p;
  return p.then(() => {});
}
// Gilt die Marke? Wartet auf die laufende Prüfung; gab es keine oder scheiterte sie, liest es noch einmal
async function sitzungGueltig(): Promise<boolean> {
  if (sitzungGelesen && (await sitzungGelesen)) return sitzungOk;
  await sitzungPruefen();
  return sitzungOk;
}
// Aufträge an den Hauptprozess, die den Autosave auf dem Datenträger bestimmen (Schreiben, Löschen, Entscheiden),
// gezählt beim Absenden: in dieser Reihenfolge führt er sie aus (electron/sitzung.cjs, eine Kette). autosaveAuftrag ist
// der Auftrag, nach dem autosaveStand zuletzt gesetzt wurde – die Antwort auf einen früheren ändert ihn nicht mehr:
// sonst löschte etwa ein verspätet beantwortetes Wegräumen einen Autosave, der danach geschrieben wurde.
let auftraege = 0;
let autosaveAuftrag = 0;
function autosaveSetzen(auftrag: number, wert: { generation: number; info: SitzungInfo; daten: Uint8Array } | null): boolean {
  if (auftrag <= autosaveAuftrag) return false;
  autosaveAuftrag = auftrag;
  autosaveStand.value = wert;
  return true;
}
// Den Autosave dieser Sitzung wegräumen – nur mit gültiger Marke. Danach ist auch die zuletzt gesicherte Szene nicht
// mehr gesichert (autosaveSzene): kommt sie per Rückgängig wieder, hält der Takt sie sonst für gesichert
async function autosaveWegraeumen(): Promise<void> {
  if (!sitzungOk) return;
  const auftrag = ++auftraege;
  await rahmenPlattform.sitzungLoeschen(sitzungMarke);
  if (autosaveSetzen(auftrag, null)) autosaveSzene = null;
}

// Fristen in ms (für Tests einstellbar).
// entscheidung: so lange wartet eine Entscheidung über eine Wiederherstellung – und was in der Kette danach den
//   Hauptprozess fragt (Aufräumen) – höchstens auf seine Antwort. Bleibt sie aus, scheitert die Entscheidung sichtbar
//   (die Sicherung wartet weiter), und die Kette geht weiter. Kommt die Antwort doch noch, gilt von ihr nur, was der
//   Hauptprozess getan hat: ihre Marke und eine Meldung (spaetBeantwortet) – das Angebot bleibt bis zur nächsten
//   Entscheidung. Der Hauptprozess führt eine Entscheidung, die erst nach seiner kürzeren Frist drankommt, gar nicht
//   mehr aus (electron/sitzung.cjs ENTSCHEIDEN_FRIST_MS, 20 s) – begann sie rechtzeitig, kann ihre Antwort trotzdem
//   später kommen (Durchschreiben, Lesen der nächsten Sicherung).
// schliessenWarten: so lange wartet das Schließen höchstens auf eine laufende Entscheidung (Lesen eines großen
//   Projekts per Fern); danach schließt es ohne Aufräumen – der Autosave bleibt und wird beim nächsten Start angeboten.
export const fristen = { entscheidung: 30_000, schliessenWarten: 5_000 };
// Die Antwort des Hauptprozesses blieb über die Frist aus
class KeineAntwort extends Error {}
// `spaet`: bekommt die Antwort, die erst nach der Frist kam
function mitFrist<T>(p: Promise<T>, spaet?: (wert: T) => void): Promise<T> {
  const ms = fristen.entscheidung;
  let uhr: ReturnType<typeof setTimeout> | undefined;
  let abgelaufen = false;
  const ablauf = new Promise<never>((_, nein) => {
    uhr = setTimeout(() => {
      abgelaufen = true;
      nein(new KeineAntwort(tr`keine Antwort binnen ${ms >= 1000 ? `${Math.round(ms / 1000)} s` : `${ms} ms`}`));
    }, ms);
  });
  if (spaet) void p.then((w) => void (abgelaufen && spaet(w)), () => {});
  return Promise.race([p, ablauf]).finally(() => clearTimeout(uhr));
}
// Die Antwort auf die Entscheidung über w kam erst nach der Frist – für die Oberfläche ist sie gescheitert, das Angebot
// bleibt. Was der Hauptprozess getan hat, gilt trotzdem: seine Marke (sonst wiese er jeden weiteren Autosave als veraltet
// ab), und die Meldung sagt es. Hat er die Sicherung zum Autosave dieser Sitzung gemacht (neue Marke), wird der Stand
// von jetzt gleich mit ihr gesichert – der Ersatz-Autosave kam mit der alten an.
function spaetBeantwortet(w: Wiederherstellung, wahl: "wiederherstellen" | "verwerfen", s: SitzungStand): void {
  const vorher = sitzungMarke;
  markeMerken(s);
  const text =
    wahl === "verwerfen"
      ? tr`Die Sicherung „${w.info.name}“ wurde doch noch verworfen – die Antwort kam erst nach der Frist`
      : tr`Die Sicherung „${w.info.name}“ wurde doch noch übernommen – die Antwort kam erst nach der Frist; sie ist jetzt die automatische Sicherung dieser Sitzung${s.warnung ? `. ${s.warnung}` : ""}`;
  meldung.value = { text, art: s.warnung ? "warnung" : "info" };
  if (sitzungMarke !== vorher && ungespeichert.peek()) void autosaveAnstossen();
}

// Entscheidungen über die angebotenen Wiederherstellungen laufen nacheinander – Startfenster und Fern
// (fern/methoden-szene.ts projekt.wiederherstellen) über dieselbe Kette, vom Prüfen des Angebots bis zur Antwort des
// Hauptprozesses. Jede prüft darin zuerst, ob ihr Angebot noch gilt (angebotGilt): hat eine andere inzwischen darüber
// entschieden, scheitert sie mit „nicht mehr vorhanden“, statt still zu gelingen oder eine andere Sicherung zu treffen.
// Auf den Hauptprozess wartet darin keine länger als fristen.entscheidung (mitFrist) – eine nie beantwortete
// Entscheidung hält die folgenden nicht auf.
let entscheidungen: Promise<unknown> = Promise.resolve();
export function nachEntscheidungen<T>(f: () => Promise<T> | T): Promise<T> {
  const p = entscheidungen.then(f);
  entscheidungen = p.catch(() => {});
  return p;
}
// Über diese Sicherung ist schon entschieden (hier oder – sagt der Hauptprozess – anderswo)
class SicherungWeg extends Error {}
const wegText = (w: Wiederherstellung) => tr`Die Sicherung „${w.info.name}“ ist nicht mehr vorhanden – über sie ist inzwischen entschieden`;
function angebotGilt(w: Wiederherstellung): void {
  if (wiederherstellung.peek() !== w) throw new SicherungWeg(wegText(w));
}
// Über die angebotene Wiederherstellung wird entschieden (in nachEntscheidungen): im Hauptprozess wird sie verworfen
// bzw. zum Autosave dieser Sitzung (der wiederhergestellte Stand ist noch ungespeichert – stürzt die App gleich wieder
// ab, wird er erneut angeboten). Erst wenn der Hauptprozess das bestätigt, geht das Angebot – wartet eine weitere,
// rückt sie nach. Scheitert es – auch ohne Antwort binnen der Frist (KeineAntwort) –, bleibt das Angebot, die Meldung
// sagt es, und der Fehler geht an den Aufrufer (Fern meldet ihn); kennt der Hauptprozess sie nicht mehr („nicht mehr
// vorhanden“, electron/sitzung.cjs), ist das Angebot überholt und geht (SicherungWeg) – was sonst noch wartet, bietet
// der nächste Start an.
// true: entschieden und vom Datenträger bestätigt.
const entscheidungsAuftrag = new WeakMap<Wiederherstellung, number>(); // der Auftrag der letzten Entscheidung über w
export async function wiederherstellungErledigen(w: Wiederherstellung, wahl: "wiederherstellen" | "verwerfen"): Promise<boolean> {
  const hinweis = wiederherstellenHinweis(w);
  if (wahl === "wiederherstellen" && hinweis) neuereVersion.value = { text: hinweis };
  if (w.kennung === undefined) {
    // Älterer Hauptprozess: ein Ordner für alles – verworfen wird er nur, wenn darin nichts Ungespeichertes liegt
    if (wahl === "verwerfen" && !ungespeichert.peek()) await mitFrist((++auftraege, rahmenPlattform.sitzungLoeschen(sitzungMarke))).catch(() => {});
    if (wiederherstellung.peek() === w) wiederherstellung.value = null;
    return true;
  }
  let s: SitzungStand;
  entscheidungsAuftrag.set(w, ++auftraege);
  try {
    s = await mitFrist(rahmenPlattform.sitzungEntscheiden(w.kennung, wahl), (spaet) => spaetBeantwortet(w, wahl, spaet));
  } catch (f) {
    const grund = f instanceof Error ? f.message : String(f);
    if (/nicht mehr vorhanden/.test(grund)) {
      if (wiederherstellung.peek() === w) wiederherstellung.value = null;
      const text = `${wegText(w)}${wahl === "wiederherstellen" ? tr(" – der Stand ist geladen und wird neu gesichert") : ""}`;
      meldung.value = { text, art: "fehler" };
      throw new SicherungWeg(text);
    }
    const text = tr`Die Sicherung „${w.info.name}“ ließ sich nicht ${wahl === "verwerfen" ? tr("verwerfen") : tr("übernehmen")}: ${grund} – sie bleibt und wird weiter angeboten`;
    meldung.value = { text, art: "fehler" };
    throw f instanceof KeineAntwort ? new KeineAntwort(text) : new Error(text);
  }
  markeMerken(s);
  if (wiederherstellung.peek() === w) wiederherstellung.value = s.angebot ? angebotAus(s.angebot) : null;
  // Verschoben, aber vom Datenträger nicht bestätigt: der Stand ist da, die Sicherung nicht sicher – sagen
  if (s.warnung) meldung.value = { text: s.warnung, art: "warnung" };
  // Mit der Marke von jetzt nachholen, was ein Speichern währenddessen mit der alten vergeblich versucht hat (der
  // Hauptprozess weist es ab): ist der jetzige Stand gespeichert, ist der Autosave dieser Sitzung überholt – sonst
  // erschiene er beim nächsten Start als Wiederherstellung
  if (!ungespeichert.peek() && autosaveDarfWeg()) await mitFrist(autosaveWegraeumen()).catch(() => {});
  return !s.warnung;
}
// Den eben geladenen Stand der Sicherung w zum Autosave dieser Sitzung machen (in nachEntscheidungen). Ist das nicht
// bestätigt – die Entscheidung scheiterte, die Sicherung ist nicht mehr vorhanden, der Datenträger hat das Verschieben
// nicht bestätigt –, wird sofort gesichert: sonst fehlte bis zum nächsten Autosave die Absturzsicherung des Stands, der
// jetzt nur noch in der Oberfläche liegt. Ein Fehler der Entscheidung geht danach an den Aufrufer. Abgewartet wird der
// Autosave höchstens fristen.entscheidung – und gar nicht, wenn schon die Entscheidung ohne Antwort blieb: im
// Hauptprozess wartet er dann hinter ihr, die Kette soll es nicht.
export async function wiederhergestelltSichern(w: Wiederherstellung): Promise<void> {
  let bestaetigt = false;
  let ohneAntwort = false;
  // Der Stand ist schon geladen: seine Projekt-Generation (zum Vergleich unten)
  const gen = generation;
  try {
    bestaetigt = await wiederherstellungErledigen(w, "wiederherstellen");
    // Bestätigt liegt die Sicherung jetzt als Autosave dieser Sitzung auf dem Datenträger: als solchen merken, sonst
    // fehlte „Letzte Sicherung öffnen“ (app/berechnung.ts sicherungsZiel), wenn später Körper verloren gehen – bei
    // ausgeschaltetem Autosave dauerhaft. Nur solange es noch dasselbe Projekt ist und kein späterer Auftrag (ein
    // Autosave, das Wegräumen danach) den Autosave schon bestimmt hat; ohne Bestätigung (oder bei älterem Hauptprozess
    // ohne Kennung) gibt es kein Ziel.
    const auftrag = entscheidungsAuftrag.get(w);
    if (bestaetigt && w.kennung !== undefined && gen === generation && auftrag !== undefined) autosaveSetzen(auftrag, { generation: gen, info: w.info, daten: w.daten });
  } catch (f) {
    ohneAntwort = f instanceof KeineAntwort;
    throw f;
  } finally {
    if (!bestaetigt) {
      const gesichert = autosaveAnstossen();
      if (!ohneAntwort) await mitFrist(gesichert).catch(() => false);
    }
  }
}
// false: der Nutzer hat bei der Ungespeichert-Nachfrage abgebrochen (Angebot bleibt). Wirft SicherungWeg, wenn über die
// Sicherung inzwischen anders entschieden ist (nichts geladen).
export async function wiederherstellen(): Promise<boolean> {
  const w = wiederherstellung.peek();
  if (!w) return false;
  if (!(await ungespeichertKlaeren(tr("Wiederherstellen")))) return false;
  // der Stand, für den gefragt wurde: ändert der Nutzer danach etwas (auch während die Kette wartet), fragt
  // projektOeffnenAus noch einmal
  const vorher = zustand.peek();
  return nachEntscheidungen(async () => {
    angebotGilt(w);
    const stand = Number.isNaN(new Date(w.info.zeit).getTime()) ? "" : tr` (Stand ${new Date(w.info.zeit).toLocaleString(gebiet())})`;
    const hinweis = wiederherstellenHinweis(w);
    try {
      await projektOeffnenAus(
        { name: w.info.name, pfad: w.info.pfad ?? "", daten: w.daten },
        { gespeichert: false, vorher, text: (n) => tr`Wiederhergestellt: ${w.info.name} – ${n} Objekte${stand}. Noch nicht gespeichert.`, ...(hinweis && { neuer: hinweis }) },
      );
    } catch (f) {
      if (f instanceof OeffnenAbgebrochen) return false;
      throw f;
    }
    // Der Stand ist da. Ließ sich die Sicherung nicht zum Autosave dieser Sitzung machen, sagt das die Meldung, das
    // Angebot bleibt (wiederherstellungErledigen), und der Stand ist trotzdem gesichert (wiederhergestelltSichern)
    await wiederhergestelltSichern(w).catch(() => {});
    return true;
  });
}
// Startfenster „Verwerfen“: false, wenn es nicht ging (die Meldung sagt es; das Angebot bleibt, außer es ist überholt)
export function wiederherstellungVerwerfen(): Promise<boolean> {
  const w = wiederherstellung.peek();
  if (!w) return Promise.resolve(false);
  return nachEntscheidungen(async () => {
    try {
      angebotGilt(w);
    } catch (f) {
      meldung.value = { text: f instanceof Error ? f.message : String(f), art: "fehler" };
      return false;
    }
    return wiederherstellungErledigen(w, "verwerfen").then(
      () => true,
      () => false,
    );
  });
}

// Fällig? Alle `minuten`, nur wenn sich seit dem letzten Autosave etwas geändert hat (rein, für Tests)
export function autosaveFaellig(o: { an: boolean; minuten: number; jetzt: number; zuletzt: number; geaendert: boolean; ungespeichert: boolean }): boolean {
  return o.an && o.geaendert && o.ungespeichert && o.jetzt - o.zuletzt >= o.minuten * 60_000;
}

// Darf der Autosave der laufenden Sitzung weg? Immer, wenn wartende Wiederherstellungen getrennt liegen – bei einem
// älteren Hauptprozess (ein Ordner für beides) nicht, solange eine wartet
const autosaveDarfWeg = (): boolean => rahmenPlattform.sitzungGetrennt || !wiederherstellung.peek();

let autosaveSzene: unknown = null;
let autosaveZeit = Date.now();
let autosaveLaeuft = false;
let autosaveLauf: Promise<boolean> | null = null; // der laufende
let autosaveNochmal = false; // angestoßen, während einer lief – gleich nach ihm noch einer
let autosaveFehler: unknown = null; // Szene, für die der Fehlschlag schon gemeldet ist
let autosaveOhneBezug: unknown = null; // Szene, für die die weggelassenen Maße schon gemeldet sind
// Der Autosave dieser Sitzung, wie er zuletzt geschrieben wurde (null: keiner oder weggeräumt) – „Letzte Sicherung
// öffnen“ (app/berechnung.ts) öffnet ihn, solange er zum geladenen Projekt gehört (`generation`)
export const autosaveStand = signal<{ generation: number; info: SitzungInfo; daten: Uint8Array } | null>(null);
// Wann jeder Zustand zuletzt der aktuelle wurde (Zähler `stand`, wächst nur). Damit ist der Stand, den das letzte
// Speichern geschrieben hat, mit dem eines Autosaves vergleichbar – auch beim Speichern per Fern, das seinen Zustand
// vor dem Warten festhält.
const standVon = new WeakMap<Zustand, number>();
beiSchritt((e) => void standVon.set(e.zustand, e.stand));
// Wie alt der Stand eines Speicherns ist – festgehalten, wenn seine Bytes erfasst werden (projektSchreiben fürs Speichern
// von Hand und per Fern), sonst, sobald er als gespeichert gilt (Öffnen). Rückgängig und Wiederholen danach ändern es
// nicht: sonst wirkte ein Stand, der vor einem Autosave erfasst wurde, nach einem Besuch per Rückgängig jünger als dieser.
const gespeichertAlter = new WeakMap<Zustand, number>();
let fuerAutosave = false; // projektSchreiben für den Autosave: das ist kein Speichern
effect(() => {
  const g = gespeicherterZustand.value;
  if (g && !gespeichertAlter.has(g)) gespeichertAlter.set(g, standVon.get(g) ?? stand.peek());
});
// Ist das zuletzt Gespeicherte neuer als der Stand `s`? Dann ist ein Autosave von `s` überholt: er wäre älter als die
// Projektdatei – auch wenn danach schon wieder Ungespeichertes dazukam
function gespeichertNeuerAls(s: number): boolean {
  const g = gespeicherterZustand.peek();
  const gs = g ? gespeichertAlter.get(g) : undefined;
  return gs !== undefined && gs > s;
}
// Rechnet ein Befehl gerade? Wartet er auf eine Eingabe (anforderung), ist der zuletzt übernommene Stand fertig und
// darf gesichert werden – die Vorschau steht nicht im Zustand. Kern-Anfragen, die er dabei für die Vorschau stellt,
// sperren nicht: sie legen neue Handles an und geben nur eigene frei – die des Zustands bleiben, wie sie sind, und
// aufgeräumt wird erst nach dem Befehl (app/zustand.ts aufraeumenPlanen)
const befehlRechnet = (): boolean => aktiv.peek() !== null && anforderung.peek() === null;
// Ein laufender Ablauf (fern/marken.ts: ein Stapel und jedes Abspielen eines Rezepts, ein Probelauf, „Rezept ändern“, die
// Rezept-Prüfung eines Fern-Befehls), der den jetzigen Stand noch verwerfen kann, setzt womöglich gleich zu seiner Marke
// zurück: so ein Stand ist nicht übernommen – nach einem Absturz böte er sich sonst an, ohne dass es ihn je gab. Der jetzige
// Stand wird darum erst gesichert, wenn kein Ablauf ihn mehr verwerfen kann; bis dahin sichert der Autosave den zuletzt
// übernommenen (zuSichern). Das gilt für jeden Ablauf, gleich wer ihn startet: per Fern wie beim eigenen Abspielen des
// Nutzers (Panel, Regal, Direktbearbeitung, Probe beim Beenden einer Aufnahme), das ohne Fern-Aufruf läuft. Was der Nutzer
// währenddessen selbst tut, gilt wie sonst – außer bei seinem eigenen Abspielen, das auch darüber zurücksetzt. In einer Pause
// des Live-Modus gibt der Fern-Aufruf fernBelegt frei (fern/live.ts: der Nutzer ist dran) – dann wird der jetzige gesichert,
// und setzt der Ablauf danach zurück, folgt gleich der zurückgesetzte Stand (unten bei beiSchritt).
const inPause = (a: Ablauf): boolean => a.live && fernBelegt.peek() === null;
const vorlaeufigVon = (): Ablauf[] => verwerfendeAblaeufe().filter((a) => !inPause(a));
// Der zuletzt übernommene Stand: der jetzige – oder, kann ein Ablauf ihn noch verwerfen, der an der frühesten Marke dieser
// Abläufe (dorthin setzen sie schlimmstenfalls zurück)
function uebernommenerStand(): Zustand {
  const anker = vorlaeufigVon().map((a) => a.marke.anker);
  if (!anker.length) return zustand.peek();
  const { eintraege } = verlaufEintraege();
  return anker.reduce((frueh, a) => (eintraege.indexOf(a) < eintraege.indexOf(frueh) ? a : frueh)).zustand;
}
// Liegt der Stand z noch nirgends – weder im Autosave dieser Sitzung noch in der Projektdatei (auch nicht von einem späteren
// Speichern überholt) –, und gibt es an ihm etwas zu verlieren (wie bei ungespeichert)?
function ungesichert(z: Zustand): boolean {
  if (z.szene === autosaveSzene || z.szene === gespeicherterZustand.peek()?.szene) return false;
  if (gespeichertNeuerAls(standVon.get(z) ?? stand.peek())) return false;
  return z.szene.objekte.size > 0 || projektPfad.peek() !== null;
}
// Was der Autosave jetzt sichert – null: nichts, er wird aufgeschoben (autosaveAufgeschoben). Solange ein Befehl rechnet,
// nichts. Kann ein Ablauf den jetzigen Stand noch verwerfen, den zuletzt übernommenen (uebernommenerStand, ohne Verlauf in
// der Datei): die Notsicherung immer, der Takt, solange er noch nicht gesichert ist – sonst verlöre ein Absturz während eines
// langen Ablaufs (ein Stapel per Fern läuft womöglich viele Minuten) die Arbeit davor. Den jetzigen sichert der Autosave nach
// dem Ablauf.
function zuSichern(notfall: boolean): Zustand | null {
  if (befehlRechnet()) return null;
  const z = uebernommenerStand();
  return z === zustand.peek() || notfall || ungesichert(z) ? z : null;
}
// Ein Autosave, der nicht lief oder nur den zuletzt übernommenen Stand schrieb, ist aufgeschoben – „rechnet“: ein Befehl
// rechnete gerade; „ablauf“: ein Ablauf kann den jetzigen Stand noch verwerfen. Er folgt, sobald der Befehl wieder auf eine
// Eingabe wartet oder zu Ende ist und kein Ablauf den Stand mehr verwerfen kann – nicht erst mit dem nächsten fälligen Takt
// (bei einem angestoßenen, etwa nach dem Wiederherstellen, womöglich gar nicht), und mit dem Stand von dann. Läuft nach dem
// Rechnen noch ein Ablauf, sichert er gleich den zuletzt übernommenen, falls der noch nicht gesichert ist (zuSichern), und
// der jetzige bleibt aufgeschoben. Ein Fehlschlag dabei wird erst mit dem nächsten Takt wiederholt, nicht bei jedem Schritt.
let autosaveAufgeschoben: false | "rechnet" | "ablauf" = false;
const aufschieben = (): void => void (autosaveAufgeschoben = befehlRechnet() ? "rechnet" : "ablauf");
effect(() => {
  const rechnet = aktiv.value !== null && anforderung.value === null;
  void laufendeAblaeufe.value; // ein Ablauf endet
  void fernBelegt.value; // eine Pause des Live-Modus beginnt
  if (!autosaveAufgeschoben || rechnet) return;
  if (vorlaeufigVon().length) {
    if (autosaveAufgeschoben !== "rechnet") return;
    autosaveAufgeschoben = "ablauf";
    untracked(() => void autosaveAnstossen());
    return;
  }
  autosaveAufgeschoben = false;
  if (ungespeichert.peek()) untracked(() => void autosaveAnstossen());
});
// Hat ein Zurücksetzen den Stand verworfen, den die letzte Sicherung trägt (oder den der laufende Autosave gerade
// schreibt) – er steht nicht mehr im Verlauf –, wird gleich mit dem Stand von jetzt gesichert: sonst böte ein Absturz bis
// zum nächsten Takt einen Stand an, den es nicht mehr gibt. So kommt es, wenn in einer Pause des Live-Modus gesichert wurde
// und der angehaltene Aufruf danach zurücksetzt (Stopp, Ende der Pause), und wenn zu einer Marke mit Frist zurückgesetzt
// wird, die zwischen den Aufrufen kein Ablauf ist (verlauf.zuruecksetzen, ein offener Befehl mit Rezept-Prüfung).
let autosaveErfasst: unknown = null; // die Szene, die der laufende Autosave schreibt
const nochImVerlauf = (szene: unknown): boolean => verlaufEintraege().eintraege.some((e) => e.zustand.szene === szene || e.teil?.some((t) => t.zustand.szene === szene));
beiSchritt((e) => {
  if (e.art !== "zuruecksetzen" || !ungespeichert.peek()) return;
  const verworfen = (szene: unknown) => szene !== null && szene !== e.zustand.szene && !nochImVerlauf(szene);
  if (verworfen(autosaveSzene) || (autosaveLaeuft && verworfen(autosaveErfasst))) void autosaveAnstossen();
});
// Gleich sichern statt erst nach dem Takt (nach einem Wiederherstellen, dessen Sicherung nicht bestätigt zum Autosave
// wurde). Läuft gerade einer – womöglich für einen älteren Stand, dann schreibt er nichts –, folgt gleich nach ihm ein
// neuer; das Ergebnis ist dann false, ohne zu warten.
function autosaveAnstossen(): Promise<boolean> {
  if (!autosaveLaeuft) return autosaveJetzt();
  autosaveNochmal = true;
  return Promise.resolve(false);
}
// Notsicherung (ui/Fehlergrenze.tsx): läuft schon ein Autosave, erst ihn abwarten (er schreibt womöglich einen älteren
// Stand), dann sichern – sonst gäbe sie gleich auf, und Neu laden oder Schließen brächen den laufenden womöglich ab. Kann
// ein laufender Ablauf den jetzigen Stand noch verwerfen (etwa ein Probelauf, der noch sein Ergebnis baut), wartet sie
// nicht auf ihn: Neu laden und Schließen warten nur kurz (ui/Fehlergrenze.tsx NOTSICHERUNG_FRIST_MS), und was davor
// ungesichert war, ginge sonst verloren. Sie sichert sofort den zuletzt übernommenen Stand – ohne den Ablauf, mit allem
// davor, auch wenn er schon gesichert ist (zuSichern) –, und der jetzige folgt, sobald der Ablauf zu Ende ist. Eine Frist
// für alles setzt der Aufrufer.
export async function autosaveNachsichern(): Promise<boolean> {
  for (let i = 0; i < 10 && autosaveLauf; i++) await autosaveLauf.catch(() => false);
  return autosaveStarten(true);
}
export function autosaveJetzt(): Promise<boolean> {
  return autosaveStarten(false);
}
function autosaveStarten(notfall: boolean): Promise<boolean> {
  if (autosaveLaeuft || !kernBereit.peek() || !rahmenPlattform.sitzungMoeglich) return Promise.resolve(false);
  if (!zuSichern(notfall)) {
    aufschieben();
    return Promise.resolve(false);
  }
  autosaveLaeuft = true;
  const p = autosaveSchreiben(notfall);
  autosaveLauf = p;
  return p;
}
async function autosaveSchreiben(notfall: boolean): Promise<boolean> {
  let z = zustand.peek();
  let marke = sitzungMarke;
  try {
    // Erst nach der Sitzungsprüfung, und ohne gültige Marke gar nicht (sitzungGelesen)
    if (!(await sitzungGueltig())) return false;
    // Währenddessen bekam ein Befehl eine Eingabe und rechnet, oder ein Ablauf hat einen Stand übernommen, den er noch
    // verwerfen kann, und der Stand davor ist schon gesichert: aufgeschoben (autosaveAufgeschoben)
    const ziel = zuSichern(notfall);
    if (!ziel) {
      aufschieben();
      return false;
    }
    // Stand, Name, Pfad, Projekt-Generation und Marke gehören zu genau diesem Stand – vor dem nächsten await festhalten
    // (Öffnen/Neu/Wiederherstellen während des Schreibens). Kann ein Ablauf den jetzigen noch verwerfen, ist es der zuletzt
    // übernommene (ohne Verlauf in der Datei: der gehört nur zum jetzigen Stand); der jetzige folgt, sobald kein Ablauf ihn
    // mehr verwerfen kann
    z = ziel;
    const vorlaeufig = z !== zustand.peek();
    if (vorlaeufig) autosaveAufgeschoben = "ablauf";
    autosaveErfasst = z.szene;
    const standZ = vorlaeufig ? (standVon.get(z) ?? stand.peek()) : stand.peek();
    const gen = generation;
    marke = sitzungMarke;
    const neuer = neuereVersion.peek()?.text;
    const info: SitzungInfo = { name: projektName.peek(), pfad: projektPfad.peek(), zeit: new Date().toISOString(), objekte: z.szene.objekte.size, ...(neuer && { neuer }) };
    fuerAutosave = true;
    const geschrieben = projektSchreiben(z); // hält das Alter synchron fest, also vor dem ersten Warten darin
    fuerAutosave = false;
    const daten = await geschrieben;
    // Inzwischen ein anderes Projekt geladen oder eine Sicherung zum Autosave gemacht (Wiederherstellen): dieser Stand
    // gehört nicht mehr in den Autosave – er ersetzte sonst etwa die eben wiederhergestellte Sicherung, die dann nur
    // noch hier läge. Weiterarbeiten am selben Projekt zählt nicht: dann ist der Stand nur älter, der nächste Autosave
    // holt auf. Kein Fehler, keine Meldung. Ebenso, wenn inzwischen ein neuerer Stand von Hand gespeichert wurde.
    // Verworfen heißt nicht „gesichert“: ist der Stand von jetzt ungespeichert, folgt gleich ein Autosave mit ihm – sonst
    // bliebe er bis zum nächsten Takt ohne Sicherung (der Takt zählt von diesem Lauf an neu)
    if (gen !== generation || marke !== sitzungMarke || gespeichertNeuerAls(standZ)) {
      if (ungespeichert.peek()) autosaveNochmal = true;
      return false;
    }
    // die Zahl fürs Startfenster nennt, was in der Sicherung steht – ohne die weggelassenen Maße ohne Bezug
    const gesichert = { ...info, objekte: info.objekte - ohneBezugVon(daten).length };
    const auftrag = ++auftraege;
    await rahmenPlattform.sitzungSchreiben(daten, JSON.stringify(gesichert), marke);
    // Während des Schreibens kann sich dasselbe geändert haben – dann gehört die Antwort zu einem anderen Projekt bzw.
    // ist sie überholt und ändert hier nichts (Stand, Revision). Auf dem Datenträger ersetzt ihn eine Entscheidung, die
    // danach kam, bzw. der nächste Autosave; ein von Hand überholter wird gleich weggeräumt – er ist älter als die Datei.
    if (marke !== sitzungMarke) return false;
    if (gen !== generation) {
      // Ein anderes Projekt geladen (Öffnen, Neu), ohne dass ein späterer Auftrag den Autosave ersetzt hat: der Stand
      // des vorigen liegt als Autosave auf dem Datenträger und würde nach einem Absturz angeboten. Über ihn ist schon
      // entschieden (die Nachfrage beim Wechsel). Er geht weg; ist das jetzige Projekt ungespeichert, wird es gleich
      // gesichert. Hat ein späterer Auftrag (etwa ein Wiederherstellen, das noch antwortet) den Autosave bestimmt,
      // bleibt es dabei.
      if (auftrag === auftraege) {
        if (autosaveDarfWeg()) await autosaveWegraeumen().catch((f: unknown) => console.warn(`Autosave des vorigen Projekts nicht weggeräumt: ${f instanceof Error ? f.message : String(f)}`));
        if (ungespeichert.peek()) autosaveNochmal = true;
      }
      return false;
    }
    if (gespeichertNeuerAls(standZ)) {
      // Weggeräumt ist danach auch, was zuletzt gesichert war (autosaveWegraeumen): ist der Stand von jetzt
      // ungespeichert, wird er gleich gesichert – sonst gäbe es bis zur nächsten Änderung keine Sicherung
      if (ungespeichert.peek()) autosaveNochmal = true;
      if (autosaveDarfWeg()) await autosaveWegraeumen();
      return false;
    }
    autosaveSzene = z.szene;
    autosaveSetzen(auftrag, { generation: gen, info: gesichert, daten });
    // Maße ohne Bezug stehen nicht in der Sicherung (projektSchreiben) – sichtbar melden, je Stand einmal
    const ohne = ohneBezugText(daten);
    if (ohne && autosaveOhneBezug !== z.szene) {
      autosaveOhneBezug = z.szene;
      meldung.value = { text: tr`Automatische Sicherung: ${ohne}`, art: "warnung" };
    }
    // Inzwischen gespeichert oder ein anderes Projekt sauber geöffnet: dieser Autosave ist überholt
    if (!ungespeichert.peek() && autosaveDarfWeg()) await autosaveWegraeumen();
    return true;
  } catch (f) {
    const text = f instanceof Error ? f.message : String(f);
    console.warn(`Autosave fehlgeschlagen: ${text}`);
    // Abgewiesen, weil inzwischen eine neue Marke gilt (eine Entscheidung, deren Antwort erst nach ihrer Frist kam):
    // kein Fehlschlag des Stands – gleich mit der neuen noch einmal, mit dem Stand von jetzt
    if (marke !== sitzungMarke) {
      autosaveNochmal = true;
      return false;
    }
    // Sichtbar melden, je Stand einmal: sonst gäbe es ab hier still keine Sicherung mehr (Abbruch ist kein Fehlschlag)
    if (autosaveFehler !== z.szene && !(f instanceof Error && f.name === "AbortError")) {
      autosaveFehler = z.szene;
      meldung.value = { text: tr`Automatische Sicherung fehlgeschlagen – dieser Stand ist nicht gesichert: ${text.split("\n").slice(0, 2).join(" ")}`, art: "warnung" };
    }
    return false;
  } finally {
    autosaveZeit = Date.now();
    autosaveLaeuft = false;
    autosaveLauf = null;
    autosaveErfasst = null;
    if (autosaveNochmal) {
      autosaveNochmal = false;
      void autosaveJetzt();
    }
  }
}
// Den Autosave dieser Sitzung öffnen („Letzte Sicherung öffnen“ eines nie gespeicherten Projekts, app/berechnung.ts) –
// mit der Nachfrage bei Ungespeichertem. Der geöffnete Stand ist der des Autosaves: er bleibt das Rettungsziel.
// false: keiner da (für dieses Projekt) oder abgebrochen
export async function autosaveOeffnen(): Promise<boolean> {
  const a = autosaveStand.peek();
  if (!a || a.generation !== generation) return false;
  if (!(await ungespeichertKlaeren(tr("Öffnen")))) return false;
  const vorher = zustand.peek();
  const stand = Number.isNaN(new Date(a.info.zeit).getTime()) ? "" : tr` (Stand ${new Date(a.info.zeit).toLocaleString(gebiet())})`;
  try {
    await projektOeffnenAus(
      { name: a.info.name, pfad: a.info.pfad ?? "", daten: a.daten },
      { gespeichert: false, vorher, text: (n) => tr`Automatisch gesicherter Stand geöffnet: ${a.info.name} – ${n} Objekte${stand}. Noch nicht gespeichert.`, ...(a.info.neuer && { neuer: a.info.neuer }) },
    );
  } catch (f) {
    if (f instanceof OeffnenAbgebrochen) return false;
    throw f;
  }
  if (autosaveStand.peek() === a) autosaveStand.value = { ...a, generation };
  else {
    // Während der Nachfrage hat ein Autosave den verworfenen Stand gesichert, oder ein Speichern hat den Autosave
    // weggeräumt: auf dem Datenträger liegt nicht der geöffnete Stand. Er bleibt das Rettungsziel (seine Daten sind
    // hier) und wird gleich gesichert – sonst böte ein Absturz bis zum nächsten Takt den verworfenen an oder nichts.
    autosaveAuftrag = auftraege;
    autosaveStand.value = { ...a, generation };
    void autosaveAnstossen();
  }
  return true;
}

// Sitzung der Oberfläche (start.tsx, vor App2 – sie läuft weiter, wenn App2 nie einhängt oder nach einem Fehler
// aushängt): die Sitzungsprüfung, „ungespeichert“ an den Hauptprozess (sonst schlösse er ohne zu fragen) und, sobald
// alles gespeichert ist, der Autosave dieser Sitzung weg – das erst nach der Prüfung und nur mit gültiger Marke. Eine
// wartende Wiederherstellung berührt das nicht (sie liegt getrennt, sitzung.cjs). Rückgabe beendet beides.
export function sitzungStarten(): () => void {
  let aus = false;
  const los: (() => void)[] = [effect(() => rahmenPlattform.ungespeichertMelden(ungespeichert.value))];
  void sitzungPruefen().finally(() => {
    if (aus) return;
    los.push(
      effect(() => {
        if (!ungespeichert.value && (rahmenPlattform.sitzungGetrennt || !wiederherstellung.value)) {
          autosaveSzene = zustand.peek().szene;
          void autosaveWegraeumen().catch(() => {});
        }
      }),
    );
  });
  return () => {
    aus = true;
    for (const f of los.splice(0)) f();
  };
}

// Startet Autosave-Takt und Nachfrage beim Schließen (App2); Rückgabe beendet beides. Erst nach dem Blick auf einen
// liegengebliebenen Autosave (der Prüfung von sitzungStarten – ohne sie prüft es selbst).
export function rahmenStarten(): () => void {
  let aus = false;
  let stop = () => {};
  void (sitzungGelesen ?? sitzungPruefen()).finally(() => {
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
    // die Szene, über die gefragt wird (eine andere Auswahl zählt nicht)
    const szene = zustand.peek().szene;
    void ungespeichertKlaeren(tr("Beenden")).then(async (weiter) => {
      if (!weiter) return rahmenPlattform.schliessenAbgebrochen();
      // Bewusst beendet: der Autosave dieser Sitzung weg – eine wartende Wiederherstellung bleibt fürs nächste Mal.
      // Erst nach einer laufenden Entscheidung (höchstens fristen.schliessenWarten): ein Wiederherstellen gibt eine
      // neue Marke, und mit der alten würde das Löschen abgewiesen – dann erschiene der Stand beim nächsten Start wieder.
      // Ist die Szene inzwischen eine andere und ungespeichert (es wird weitergearbeitet, die Entscheidung lädt einen
      // anderen Stand, per Fern geändert), ist über sie nicht gefragt: dann bleiben Fenster und Autosave, und die
      // Meldung sagt, dass noch einmal zu beenden ist – sonst ginge die neue Arbeit mit dem Fenster verloren.
      const geaendert = () => zustand.peek().szene !== szene && ungespeichert.peek();
      let abgebrochen = false;
      const aufraeumen = nachEntscheidungen(async () => {
        if (!abgebrochen && !geaendert() && autosaveDarfWeg()) await mitFrist(autosaveWegraeumen());
      }).catch(() => {});
      let uhr: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([aufraeumen, new Promise<void>((ok) => (uhr = setTimeout(ok, fristen.schliessenWarten)))]);
      clearTimeout(uhr);
      if (geaendert()) {
        abgebrochen = true; // das Aufräumen, falls es noch aussteht, lässt den Autosave stehen
        meldung.value = { text: tr("Nicht beendet: inzwischen hat sich etwas geändert – bitte noch einmal beenden"), art: "warnung" };
        rahmenPlattform.schliessenAbgebrochen();
        return;
      }
      rahmenPlattform.schliessenBestaetigt();
    });
  });
  return () => {
    clearInterval(uhr);
    for (const f of los) f();
  };
}
