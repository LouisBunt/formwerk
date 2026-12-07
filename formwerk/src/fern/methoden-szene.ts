import type { Teilauswahl as SzTeilauswahl } from "../szene/szene.ts";
import { weltHuelle } from "../skizze/skizze.ts";
import { transformieren as netzTransformieren } from "../netz/netz.ts";
// Fern-Methoden rund um Szene, Auswahl, Verlauf, Projekt, Export und Meldungen (Fern-MVP ohne befehl.* – das sind
// die Fern-Befehle). DOM-frei: läuft in der Oberfläche und in Node-Tests gegen den WASM-Kern.
// Abbilder sind reine Daten (protokoll.ts): keine Handles, Weltkoordinaten in mm, auf 1e-6 gerundet; die kurzen
// Formen (ergebnisse.ts) baut kurzform.ts. Druckerfrei (v2): keine Bettmaße, keine Druckprüfung, keine Profile.
//
// Vorrang des Nutzers: Läuft gerade ein Befehl, antworten Verlauf, Auswahl und Projekt mit „belegt“ – sonst bräche
// z. B. rueckgaengig() den Befehl still ab (zustand.ts). Lesen, Kamera und Bild gehen immer.
//
// Seit 0.8.7: szene.lesen mit Delta seit einem Stand (ereignisse.ts), Namensmuster, Gruppen und Referenzbildern;
// Verlauf-Liste mit Quelle, Marken, Undo/Redo bis Stand oder Marke; ereignisse.warten; Projekt einfügen, zuletzt,
// wiederherstellen; Export mit Umfang und einer Datei je Objekt. Direkte Änderungen der Fernsteuerung tragen ihren
// Client im Verlauf (mitHerkunft).

import { effect } from "@preact/signals";
import { z } from "zod";
import { fangpunkteWelt } from "../app/ansicht/fang.ts";
import { ebenenAktuell } from "../app/ebenen.ts";
import { infoVon } from "../app/infos.ts";
import { alsZustand, gespeicherterZustand, nachEntscheidungen, neuereVersion, ohneBezugText, ohneBezugVon, projektGeneration, projektLesen, projektMeldung, projektName, projektPfad, projektSchreiben, wiederhergestelltSichern, wiederherstellung, wiederherstellungErledigen, zuletztListe } from "../app/projekt.ts";
import { type Region, regionen, regionenAktuell } from "../app/regionen.ts";
import { fernClientMelden, k, kannVor, kannZurueck, kernBereit, laden, markeHolen, markeSetzen, mitHerkunft, neu, rueckgaengig, schrittName, stand, uebernehmen, verlaufEintraege, verlaufStand, zurueckspulen, wiederholen, zustand } from "../app/zustand.ts";
import { referenzbilder } from "../import/referenzbild.ts";
import { aktiv, anforderung, meldung } from "../befehle/rahmen.ts";
import { alleBefehle, type Befehl, befehl, suchen } from "../befehle/register.ts";
import { KernFehler, type Matrix4 } from "../kern2/protokoll.ts";
import { speicherOptionen } from "../plattform.ts";
import { type Auswahl, neueId, type Szene, type SzObjekt, unterschied, type Zustand } from "../szene/szene.ts";
import { instanzBlaetter } from "../szene/komponenten.ts";
import { szeneAufBasis } from "../baugruppe/explosion.ts";
import { SPERRE_STATTDESSEN, sperreVerletzung } from "../szene/sperre.ts";
import { exportErstellen } from "../werkzeuge/export.ts";
import { zeichnungErstellen } from "../export/zeichnung.ts";
import { masseInGramm } from "../daten/werkstoffe.ts";
import { variablenAufloesen } from "../parameter/parameter.ts";
import { stuecklisteBerechnen, stuecklisteCsv, stuecklisteMarkdown } from "../werkzeuge/stueckliste.ts";
import { vollcadMethodenAnmelden } from "./methoden-vollcad.ts";
import { elementeAbfragen, elementPruefen, skizzenInfo } from "./skizzen.ts";
import { anwenden, EINS, invers } from "../werkzeuge/mathe.ts";
import { belegung } from "../zustand/einstellungen.ts";
import { editierDistanz } from "./aliase.ts";
import { felder, felderText } from "./schema-kurz.ts";
import { anforderungBild } from "./antwort.ts";
import { deltaSeit, ereignisMelden, ereignisseStarten, ereignisseWarten } from "./ereignisse.ts";
import { liveLesen } from "./live.ts";
import { abstandZuFlaeche, abstandZuKante, knickArt, netzPruefungVon, rollenVon, selbstueberschneidungen, type Topologie, topologieVon } from "./topologie.ts";
import { fernHerkunft, probelauf, zurueckZurMarke } from "./marken.ts";
import { type BefehleKurz, type BefehlEintrag, grad, type ObjektInfoKurz, type SzeneKurz, type TeileKurz, type TeileKurzform, mm, mm2, mm3, richtungKurz, vecMm } from "./ergebnisse.ts";
import { abbildung, ebeneBild, erzeugerAusgabe, erzeugerKurz, flaecheBild, flaecheKurz, geometrieBild, huelle, importAusgabe, internSchluessel, kanteBild, kanteKurz, objekteKurz, r6, seite, v6 } from "./kurzform.ts";
import { erzeugerDef } from "../erzeuger/registry.ts";
import {
  type AuswahlBild,
  type BefehlBeschreibung,
  type BefehlLaufBild,
  endungVon,
  FORMAT_VON_ENDUNG,
  type FlaechenBild,
  type GeometrieBild,
  istMethode,
  type KantenBild,
  type KernBild,
  type Meldung,
  type NetzInfoBild,
  type ObjektBild,
  type ObjektInfoBild,
  type OberflaechenStatus,
  PARAM_GRENZEN,
  type Params,
  type ProjektBild,
  type RegionBild,
  type SkriptHilfe,
  type TeilBezug,
  type TeileErgebnis,
  type TeilFilter,
  type TeilTreffer,
  type Teilauswahl,
  type Vec3,
  type VerlaufBild,
  VORGABEN,
  WELT,
  filterPassend,
  NAECHSTE_MM,
} from "./protokoll.ts";
import { bearbeitungAnmelden, FernFehler, fernBelegt, type FernKontext, fernOffenBild, internAnmelden, methodeAnmelden, paramsGeprueft } from "./verteiler.ts";
import { REZEPT_GRENZEN } from "../daten/rezept.ts";

const KERN_WARTEN_MS = 8000; // so lange warten Methoden mit Kern auf den Start (danach nicht_bereit)
const KERN_STATUS_MS = 500; // _intern.status wartet nicht hinter einer langen Kern-Rechnung
const KANDIDATEN_MAX = 5;

// ── Kleine Helfer ────────────────────────────────────────────────────────────────────────────────────────

const einheit = (v: readonly number[]): Vec3 => {
  const l = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
  return [v[0]! / l, v[1]! / l, v[2]! / l];
};
const skalar = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const winkelGrad = (a: readonly number[], b: readonly number[]) => (Math.acos(Math.min(1, Math.max(-1, skalar(einheit(a), einheit(b))))) * 180) / Math.PI;
const schlafen = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((erfuellen, verwerfen) => {
    if (signal?.aborted) return verwerfen(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", ab);
      erfuellen();
    }, ms);
    const ab = () => (clearTimeout(t), verwerfen(signal!.reason));
    signal?.addEventListener("abort", ab, { once: true });
  });

// Ähnliche Objekte zu einem unbekannten Bezug (Name oder Id) – für nicht_gefunden
function kandidaten(ref: string): { id: string; name: string }[] {
  const r = ref.toLowerCase();
  return [...zustand.peek().szene.objekte.values()]
    .map((o) => ({ o, d: Math.min(editierDistanz(r, o.name.toLowerCase()), editierDistanz(r, o.id.toLowerCase()), o.name.toLowerCase().includes(r) || r.includes(o.name.toLowerCase()) ? 1 : Infinity) }))
    .filter((x) => x.d <= Math.max(2, Math.floor(r.length / 3)))
    .sort((a, b) => a.d - b.d)
    .slice(0, KANDIDATEN_MAX)
    .map((x) => ({ id: x.o.id, name: x.o.name }));
}

const nichtGefunden = (id: string) => {
  if (id.startsWith("region:")) return new FernFehler("nicht_gefunden", `Region „${id}“ gibt es nicht (mehr) – Regionen ändern sich mit ihren Kurven, szene.lesen zeigt die aktuellen`, { was: "region", id });
  // Ein Gruppenname, wo Objekte gemeint sind: sagen, dass es eine Gruppe ist, statt „gibt es nicht“
  const gruppen = zustand.peek().szene.gruppen.filter((g) => g.id === id || g.name === id || g.name.toLowerCase() === id.toLowerCase());
  if (gruppen.length) {
    const wer = gruppen.length > 1 ? `heißen ${gruppen.length} Gruppen (${gruppen.slice(0, KANDIDATEN_MAX).map((g) => g.id).join(", ")})` : `ist eine Gruppe (${gruppen[0]!.id})`;
    return new FernFehler("nicht_gefunden", `„${id}“ ${wer} – hier sind Objekte gemeint: die Teile der Gruppe nennen (szene.lesen zeigt je Objekt die gruppe)`, { was: "objekt", id, gruppen: gruppen.slice(0, 20).map((g) => ({ id: g.id, name: g.name })) });
  }
  const k = kandidaten(id);
  return new FernFehler("nicht_gefunden", `Objekt „${id}“ gibt es nicht${k.length ? ` – ähnlich: ${k.map((x) => `${x.name} (${x.id})`).join(", ")}` : " (szene.lesen zeigt Ids und Namen)"}`, {
    was: "objekt",
    id,
    ...(k.length && { kandidaten: k }),
  });
};

// Objekt über Id oder eindeutigen Namen: erst die Id, dann der Name genau, dann ohne Groß/klein. Mehrere
// gleichnamige → mehrdeutig mit den Kandidaten. Regionen gehen nur über ihre Id.
export function objektRef(ref: string): SzObjekt {
  const objekte = zustand.peek().szene.objekte;
  const o = objekte.get(ref);
  if (o) return o;
  if (ref.startsWith("region:")) throw new FernFehler("nicht_gefunden", `„${ref}“ ist eine Region – hier sind nur Objekte gemeint (Regionen stehen in szene.lesen)`, { was: "region", id: ref });
  const alle = [...objekte.values()];
  let gleich = alle.filter((x) => x.name === ref);
  if (!gleich.length) gleich = alle.filter((x) => x.name.toLowerCase() === ref.toLowerCase());
  if (gleich.length === 1) return gleich[0]!;
  if (gleich.length > 1) {
    throw new FernFehler("mehrdeutig", `„${ref}“ heißen ${gleich.length} Objekte – Id nehmen: ${gleich.slice(0, KANDIDATEN_MAX).map((x) => x.id).join(", ")}`, {
      name: ref,
      kandidaten: gleich.slice(0, 20).map((x) => ({ id: x.id, name: x.name, art: x.art })),
    });
  }
  throw nichtGefunden(ref);
}
export const objektId = (ref: string): string => objektRef(ref).id;

// Id eines Objekts oder einer Region aus einem Bezug: Regionen bleiben, wie sie sind (idsPruefen prüft sie)
export const idAusRef = (ref: string): string => (ref.startsWith("region:") || zustand.peek().szene.objekte.has(ref) ? ref : objektId(ref));

// Objekt der Szene (keine Region), über Id oder Namen
export function objektHolen(id: string): SzObjekt {
  return objektRef(id);
}

// Methoden mit Kern warten kurz auf seinen Start (die Oberfläche verbindet sich vor ihm)
export async function kernNoetig(kx: FernKontext): Promise<void> {
  if (kernBereit.peek()) return;
  await new Promise<void>((erfuellen, verwerfen) => {
    let aus: (() => void) | null = null;
    const ende = (f: () => void) => {
      clearTimeout(uhr);
      kx.signal.removeEventListener("abort", ab);
      queueMicrotask(() => aus?.());
      f();
    };
    const uhr = setTimeout(() => ende(() => verwerfen(new FernFehler("nicht_bereit", "Der Geometriekern startet noch – gleich noch einmal versuchen", { hinweis: "status meldet bereit: true, sobald er läuft" }))), KERN_WARTEN_MS);
    const ab = () => ende(() => verwerfen(kx.signal.reason));
    kx.signal.addEventListener("abort", ab, { once: true });
    aus = kernBereit.subscribe((b) => b && ende(erfuellen));
  });
}

export function standPruefen(erwartet: number | undefined): void {
  if (erwartet !== undefined && erwartet !== stand.peek()) {
    throw new FernFehler("stand_veraltet", `Stand ${erwartet} ist veraltet (jetzt ${stand.peek()}) – erst szene.lesen, dann neu entscheiden`, { stand: stand.peek() });
  }
}

// Abbruch (Client, Frist) nach einer langen Rechnung: vor dem synchronen Übernehmen prüfen – sonst änderte ein schon
// abgebrochener Aufruf die Szene doch noch
export function abbruchPruefen(kx: FernKontext): void {
  if (kx.signal.aborted) throw kx.signal.reason ?? new FernFehler("abgebrochen", "Aufruf abgebrochen", { durch: "client" });
}

// Läuft ein Befehl (Nutzer oder Fern), ändern Fern-Aufrufe weder Verlauf noch Auswahl noch Projekt
export function befehlFrei(was: string): void {
  const a = aktiv.peek();
  if (!a) return;
  const hinweis = a.quelle === "nutzer" ? "Der Nutzer bedient gerade einen Befehl – warten oder nachfragen" : "Ein Fernbefehl ist offen – erst befehl.antworten oder befehl.abbrechen";
  throw new FernFehler("belegt", `„${a.name}“ läuft gerade – ${was} geht erst danach`, { befehl: { id: a.id, name: a.name, quelle: a.quelle }, hinweis });
}

// ── Abbilder ─────────────────────────────────────────────────────────────────────────────────────────────

export function objektBild(o: SzObjekt): ObjektBild {
  const b: ObjektBild = { id: o.id, art: o.art, name: o.name, sichtbar: o.sichtbar, gesperrt: o.gesperrt, platzierung: [...o.platzierung] };
  if (o.gruppe !== undefined) b.gruppe = o.gruppe;
  if (o.farbe !== undefined) b.farbe = o.farbe;
  const e = "erzeuger" in o ? o.erzeuger : undefined;
  // v2: ohne Profil-Schnappschuss – die Werte stehen als Parameter im Erzeuger
  const erzeuger = e ? { art: e.art, version: e.version, parameter: { ...e.parameter }, ...(e.satz && { satz: { id: e.satz.id, rolle: e.satz.rolle, partner: [...e.satz.partner] } }), ...(e.bezugsFlaechen && { bezugsFlaechen: e.bezugsFlaechen.map((b) => ({ tag: b.tag, rolle: b.rolle })) }), ...((e as Record<string, unknown>).vonHand === true && { vonHand: true as const }) } : undefined;
  switch (o.art) {
    case "koerper":
    case "netz":
      b.druckbar = o.druckbar;
      // 1.1 (additiv): Hüllkörper-Darstellung und Herkunft aus einem Import – vorher nur schreibbar bzw. gar nicht lesbar
      if (o.darstellung) b.darstellung = o.darstellung;
      if (o.art === "koerper" && o.herkunft) b.herkunft = { datei: o.herkunft.datei, ...(o.herkunft.pfad && { pfad: [...o.herkunft.pfad] }), ...(o.herkunft.bearbeitet && { bearbeitet: true as const }) };
      break;
    case "kurve":
      if (o.ebene) b.ebene = ebeneBild(o.ebene);
      break;
    case "skizze":
    case "ebene":
      b.ebene = ebeneBild(o.ebene);
      if (o.art === "ebene" && o.groesse !== undefined) b.groesse = o.groesse;
      if (o.bezug) b.bezug = { art: o.bezug.art, ziele: o.bezug.ziele.map((z) => ({ objekt: z.objekt, ...(z.tag !== undefined && { tag: z.tag }), ...(z.rolle && { rolle: z.rolle }) })), ...(o.bezug.versatz !== undefined && { versatz: o.bezug.versatz }), ...(o.bezug.winkel !== undefined && { winkel: o.bezug.winkel }) };
      if (o.verwaist) b.verwaist = true;
      break;
    case "instanz":
      b.komponente = o.komponente;
      break;
    case "mass":
      b.mass = { art: o.massArt, wert: o.wert, ziele: o.ziele.map((z) => ({ objekt: z.objekt, ...(z.tag !== undefined && { tag: z.tag }), ...(z.punkt && { punkt: v6(z.punkt) }) })) };
      break;
  }
  if (erzeuger) b.erzeuger = erzeuger;
  return b;
}

export const regionBild = (r: Region): RegionBild => ({ id: r.id, ebene: ebeneBild(r.ebene), kurven: [...r.kurven] });
// Teile der Auswahl für die Fernsteuerung – auch Skizzenelemente (art „element“, tag = Nummer)
export const koerperTeile = (ts: readonly SzTeilauswahl[]): Teilauswahl[] => ts.map((t) => ({ objekt: t.objekt, art: t.art, tag: t.tag }));
export const auswahlBild = (a: Auswahl): AuswahlBild => ({ objekte: [...a.objekte], teile: koerperTeile(a.teile).map((t) => ({ objekt: t.objekt, art: t.art, tag: t.tag })) });

// Teile als Kurzform {objekt, art, tags} – je Objekt und Art eine Zeile, Reihenfolge wie gegeben
export function teileKurzform(teile: readonly Teilauswahl[]): TeileKurzform[] {
  const je = new Map<string, TeileKurzform>();
  for (const t of teile) {
    const s = `${t.objekt}|${t.art}`;
    const da = je.get(s);
    if (da) da.tags.push(t.tag);
    else je.set(s, { objekt: t.objekt, art: t.art, tags: [t.tag] });
  }
  return [...je.values()];
}

export function befehlLaufBild(): BefehlLaufBild | null {
  const a = aktiv.peek();
  return a && { id: a.id, name: a.name, quelle: a.quelle };
}

export function verlaufBild(): VerlaufBild {
  const n = schrittName.peek();
  return { kannZurueck: kannZurueck.peek(), kannVor: kannVor.peek(), zurueck: n.zurueck, vor: n.vor, stand: stand.peek() };
}

// Wie die Titelleiste (Kopf.tsx): eine leere Szene gilt nie als ungespeichert
export const ungespeichert = () => gespeicherterZustand.peek()?.szene !== zustand.peek().szene && zustand.peek().szene.objekte.size > 0;

export function projektBild(): ProjektBild {
  return { name: projektName.peek(), pfad: projektPfad.peek(), ungespeichert: ungespeichert() };
}

// ── Geometrie in Welt- oder lokalen Koordinaten ──────────────────────────────────────────────────────────

// Info je Handle: gemeinsamer Zwischenspeicher (app/infos.ts) – hier weiter exportiert für methoden-befehl und Import
export { infoVon };

// Weltabbild eines Objekts für Befehlsergebnisse und objekt.info (null: ohne Shape)
export async function objektGeometrie(o: SzObjekt, koordinaten: "welt" | "lokal" = "welt", mitFlaechen = false, mitKanten = false): Promise<GeometrieBild | null> {
  if (o.art === "netz") {
    const p = await netzPruefungVon(koordinaten === "welt" ? netzTransformieren(o.netz,o.platzierung) : o.netz);
    return { art:"sonstige", volumen:Math.abs(p.volumen), flaeche:p.flaeche, min:p.min, max:p.max, gueltig:p.geschlossen, koerper:p.teile, flaechenAnzahl:0, kantenAnzahl:0 };
  }
  if (o.art === "skizze") {
    // Hülle aus dem Modell (Welt); Flächen bilden erst die Regionen
    const h = weltHuelle(o, (e) => !e.hilfs);
    return h && { art: "kurve", volumen: 0, flaeche: 0, min: h.min, max: h.max, gueltig: true, koerper: 0, flaechenAnzahl: 0, kantenAnzahl: o.modell.elemente.filter((e) => !e.hilfs).length };
  }
  if (o.art === "instanz") {
    const blaetter = instanzBlaetter(zustand.peek().szene, koordinaten === "welt" ? o : { ...o, platzierung: [...EINS] });
    let volumen = 0, flaeche = 0, koerper = 0, flaechenAnzahl = 0, kantenAnzahl = 0, gueltig = true, hat = false;
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (const b of blaetter) {
      let g: GeometrieBild | null = null;
      if (b.objekt.art === "koerper") {
        g = geometrieBild(await infoVon(b.objekt.handle), abbildung(b.platzierung), false, false);
      } else if (b.objekt.art === "netz") {
        const p = await netzPruefungVon(netzTransformieren(b.objekt.netz, b.platzierung));
        g = { art: "sonstige", volumen: Math.abs(p.volumen), flaeche: p.flaeche, min: p.min, max: p.max, gueltig: p.geschlossen, koerper: p.teile, flaechenAnzahl: 0, kantenAnzahl: 0 };
      }
      if (!g) continue;
      hat = true;
      volumen += g.volumen;
      flaeche += g.flaeche;
      koerper += g.koerper;
      flaechenAnzahl += g.flaechenAnzahl;
      kantenAnzahl += g.kantenAnzahl;
      gueltig &&= g.gueltig;
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], g.min[i]);
        max[i] = Math.max(max[i], g.max[i]);
      }
    }
    return hat ? { art: "koerper", volumen, flaeche, min, max, gueltig, koerper, flaechenAnzahl, kantenAnzahl } : null;
  }
  if (!("handle" in o)) return null;
  return geometrieBild(await infoVon(o.handle), abbildung(koordinaten === "welt" ? o.platzierung : null), mitFlaechen, mitKanten);
}

// ── Auswahl ──────────────────────────────────────────────────────────────────────────────────────────────

const teilSchluessel = (t: SzTeilauswahl) => `${t.objekt}|${t.art}|${t.tag}`;
export const eindeutigeTeile = (ts: readonly SzTeilauswahl[]) => [...new Map(koerperTeile(ts).map((t) => [teilSchluessel(t), { objekt: t.objekt, art: t.art, tag: t.tag }])).values()];
const gleicheAuswahl = (a: Auswahl, b: Auswahl) => a.objekte.length === b.objekte.length && a.teile.length === b.teile.length && a.objekte.every((x, i) => x === b.objekte[i]) && a.teile.every((t, i) => teilSchluessel(t) === teilSchluessel(b.teile[i]!));

// Eigener Auswahl-Schritt im Verlauf (folgende Auswahl-Schritte fasst der Verlauf zusammen); gleich → nichts. kx: im
// Namen dieses Clients (Verlauf-Quelle)
export function auswahlUebernehmen(neu: Auswahl, kx?: FernKontext): void {
  const z = zustand.peek();
  if (gleicheAuswahl(z.auswahl, neu)) return;
  const schritt = () => uebernehmen("Auswahl", { ...z, auswahl: neu }, true);
  if (kx) mitHerkunft(fernHerkunft(kx), schritt);
  else schritt();
}

// Objekt- und Regions-Ids prüfen; Regionen rechnen kurz nach, falls gerade Kurven geändert wurden
export async function idsPruefen(ids: readonly string[]): Promise<void> {
  const da = (id: string, rs: readonly Region[]) => zustand.peek().szene.objekte.has(id) || rs.some((r) => r.id === id);
  let rs = regionen.peek();
  if (ids.some((id) => !da(id, rs)) && kernBereit.peek() && ids.some((id) => id.startsWith("region:"))) rs = await regionenAktuell();
  const fehlt = ids.find((id) => !da(id, rs));
  if (fehlt !== undefined) throw nichtGefunden(fehlt);
}

// Bezüge (Ids, Namen, Regions-Ids) → Ids, geprüft
export async function refsAufloesen(refs: readonly string[]): Promise<string[]> {
  const ids = refs.map(idAusRef);
  await idsPruefen(ids);
  return ids;
}

export async function teilPruefen(t: Teilauswahl): Promise<void> {
  const o = objektHolen(t.objekt);
  if (t.art === "element") return elementPruefen(o, t.tag);
  const info = "handle" in o ? await infoVon(o.handle) : null;
  const liste = t.art === "flaeche" ? info?.flaechen : info?.kanten;
  if (!liste?.some((x) => x.tag === t.tag))
    throw new FernFehler("nicht_gefunden", `${t.art === "flaeche" ? "Fläche" : "Kante"} ${t.tag} gibt es an „${o.name}“ (${o.id}) nicht – Tags ändern sich mit jeder Bearbeitung: eine Abfrage (filter) nehmen oder teile.suchen neu lesen`, { was: "tag", id: o.id, tag: t.tag });
}

// ── Abfragen über Flächen und Kanten (teile.suchen, TeilBezug mit filter) ────────────────────────────────
// dazu Rollen, Knick, Nachbarschaft und Löcher aus der Topologie (topologie.ts), Länge, Fläche,
// Achse, das nächste Teil, nicht/oder und Sortierung. Je Teil gilt jede Angabe; oder vereinigt, nicht nimmt heraus
// (beide über dieselbe Menge), danach wirken extrem, naechsteZu und sortieren – über alle Objekte zusammen.

const EXTREM: Record<NonNullable<TeilFilter["extrem"]>, [number, number]> = {
  oben: [2, 1],
  unten: [2, -1],
  vorne: [1, -1],
  hinten: [1, 1],
  links: [0, -1],
  rechts: [0, 1],
};

interface Kandidat {
  objekt: string;
  tag: number;
  mitte: Vec3;
  treffer: TeilTreffer;
  flaeche?: FlaechenBild;
  kante?: KantenBild;
}

// Was eine Abfrage je Objekt braucht: Weltabbildung, Kern-Info, Rollen und – nur wenn eine Angabe sie braucht – die
// Topologie aus dem Netz
interface AbfrageObjekt {
  o: SzObjekt & { handle: number };
  matrix: Matrix4; // Platzierung (welt) bzw. EINS (lokal)
  welt: ReturnType<typeof abbildung>;
  info: Awaited<ReturnType<typeof infoVon>>;
  flaechen: Kandidat[];
  kanten: Kandidat[];
  topo?: Topologie;
}
type Abfrage = Map<string, AbfrageObjekt>;

const brauchtTopologie = (f: TeilFilter | undefined): boolean =>
  !!f && (f.kante !== undefined || f.angrenzend !== undefined || f.loch !== undefined || brauchtTopologie(f.nicht) || (f.oder ?? []).some(brauchtTopologie));

// Filter passend zur Art (wie die Prüfung von teile.suchen) – auch in Auswahl und Befehlen, wo das Schema die Art nicht kennt
function filterPruefen(art: "flaeche" | "kante", f: TeilFilter, pfad: (string | number)[] = ["filter"]): void {
  const probleme: { pfad: string; text: string }[] = [];
  filterPassend(art, f, { addIssue: (i: { message?: string; path?: PropertyKey[] }) => probleme.push({ pfad: (i.path ?? []).map(String).join("."), text: i.message ?? "passt nicht" }) } as unknown as z.RefinementCtx, pfad);
  if (probleme.length) throw new FernFehler("params", `Filter passt nicht zu ${art === "flaeche" ? "Flächen" : "Kanten"} – ${probleme.map((p) => `${p.pfad}: ${p.text}`).join("; ")}`, { probleme });
}

const bereichPasst = (wert: number | undefined, soll: number | [number, number] | undefined, tol: number) =>
  soll === undefined || (wert !== undefined && (typeof soll === "number" ? Math.abs(wert - soll) <= tol : wert >= soll[0] - tol && wert <= soll[1] + tol));
const parallel = (a: readonly number[], b: readonly number[], wtol: number) => Math.min(winkelGrad(a, b), 180 - winkelGrad(a, b)) <= wtol;

// Je Teil: alle Angaben außer oder/nicht/extrem/naechsteZu/sortieren
function passtFilter(art: "flaeche" | "kante", f: TeilFilter, k: Kandidat, ao: AbfrageObjekt, angrenzend: Set<number> | null): boolean {
  const tol = f.toleranz ?? VORGABEN.toleranz;
  const wtol = f.winkelToleranz ?? VORGABEN.winkelToleranz;
  const zPasst = (z: number) => (f.z === undefined ? true : typeof f.z === "number" ? Math.abs(z - f.z) <= tol : z >= f.z[0] - tol && z <= f.z[1] + tol);
  const imQuader = (m: Vec3) => !f.in || [0, 1, 2].every((i) => m[i]! >= f.in!.min[i]! - tol && m[i]! <= f.in!.max[i]! + tol);
  if (angrenzend && !angrenzend.has(k.tag)) return false;
  if (art === "flaeche") {
    const y = k.flaeche!;
    // Radius nur für Flächen mit eindeutigem Radius (beim Torus wäre unklar, welcher gemeint ist)
    const radius = y.typ === "zylinder" || y.typ === "kegel" ? y.achse?.radius : y.typ === "kugel" ? y.kugel?.radius : undefined;
    if (f.typ && y.typ !== f.typ) return false;
    if (f.normale && !(y.ebene && winkelGrad(y.ebene.normale, f.normale) <= wtol)) return false;
    if (!zPasst(y.mitte[2]) || !imQuader(y.mitte) || !bereichPasst(radius, f.radius, tol)) return false;
    if (!bereichPasst(y.flaeche, f.flaeche, Math.max(tol, 0.05))) return false;
    if (f.achse && !(y.achse && parallel(y.achse.richtung, f.achse, wtol))) return false;
    if (f.rolle !== undefined) {
      const rollen = rollenVon(ao.o);
      const namen = typeof f.rolle === "string" ? [f.rolle] : f.rolle;
      if (!namen.some((r) => rollen.get(r)?.includes(k.tag))) return false;
    }
    if (f.loch !== undefined && ao.topo!.loecher.has(k.tag) !== f.loch) return false;
    return true;
  }
  const y = k.kante!;
  const d: Vec3 = [y.b[0] - y.a[0], y.b[1] - y.a[1], y.b[2] - y.a[2]];
  if (f.typ && y.typ !== f.typ) return false;
  if (f.richtung && !(y.typ === "linie" && Math.hypot(...d) > 1e-9 && parallel(d, f.richtung, wtol))) return false;
  if (!zPasst(y.a[2]) || !zPasst(y.b[2]) || !imQuader(y.mitte) || !bereichPasst(y.kreis?.radius, f.radius, tol)) return false;
  if (!bereichPasst(y.laenge, f.laenge, tol)) return false;
  if (f.achse && !(y.kreis && parallel(y.kreis.normale, f.achse, wtol))) return false;
  const t = ao.topo?.kanten.get(k.tag);
  if (f.kante !== undefined && (!t || knickArt(t.knick) !== f.kante)) return false;
  if (f.loch !== undefined && (y.typ === "kreis" && !!t && t.flaechen.some((x) => ao.topo!.loecher.has(x))) !== f.loch) return false;
  return true;
}

// extrem wirkt zuletzt: es bleiben die Teile, deren Mitte am weitesten in diese Richtung liegt (± toleranz)
function extremAnwenden<T extends { mitte: Vec3 }>(liste: T[], f: TeilFilter): T[] {
  if (!f.extrem || !liste.length) return liste;
  const tol = f.toleranz ?? VORGABEN.toleranz;
  const [achse, vorzeichen] = EXTREM[f.extrem];
  const wert = (m: Vec3) => m[achse]! * vorzeichen;
  const best = Math.max(...liste.map((x) => wert(x.mitte)));
  return liste.filter((x) => wert(x.mitte) >= best - tol);
}

function trefferVon(objekt: string | undefined, art: "flaeche" | "kante", x: FlaechenBild | KantenBild): TeilTreffer {
  if (art === "flaeche") {
    const y = x as FlaechenBild;
    const radius = y.typ === "zylinder" || y.typ === "kegel" ? y.achse?.radius : y.typ === "kugel" ? y.kugel?.radius : undefined;
    return { ...(objekt && { objekt }), tag: y.tag, typ: y.typ, mitte: y.mitte, flaeche: y.flaeche, ...(y.ebene && { normale: y.ebene.normale }), ...(radius !== undefined && { radius }) };
  }
  const y = x as KantenBild;
  return { ...(objekt && { objekt }), tag: y.tag, typ: y.typ, mitte: y.mitte, laenge: y.laenge, a: y.a, b: y.b, ...(y.kreis && { radius: y.kreis.radius }) };
}

// Körper, die eine Abfrage absucht: ein bestimmtes Objekt oder alle sichtbaren Körper (Szenenreihenfolge)
function abfrageObjekte(ref: string | undefined): SzObjekt[] {
  if (ref !== undefined) {
    const o = objektRef(ref);
    if (!("handle" in o)) throw new FernFehler("nicht_gefunden", `„${o.name}“ (${o.id}) hat keine Flächen oder Kanten${o.art === "netz" ? " – ein Netzkörper hat nur Dreiecke (objekt_info zeigt seine Maße)" : ""}`, { was: "objekt", id: o.id });
    return [o];
  }
  return [...zustand.peek().szene.objekte.values()].filter((o) => o.sichtbar && o.art === "koerper" && "handle" in o);
}

async function abfrageAufbauen(objekte: readonly SzObjekt[], mitTopologie: boolean, lokal = false): Promise<Abfrage> {
  const aus: Abfrage = new Map();
  for (const o of objekte) {
    if (!("handle" in o)) continue;
    const matrix = (lokal ? EINS : o.platzierung) as Matrix4;
    const welt = abbildung(matrix);
    const info = await infoVon(o.handle);
    const flaechen = info.flaechen.map((f) => flaecheBild(f, welt)).map((x) => ({ objekt: o.id, tag: x.tag, mitte: x.mitte, treffer: trefferVon(o.id, "flaeche", x), flaeche: x }));
    const kanten = info.kanten.map((e) => kanteBild(e, welt)).map((x) => ({ objekt: o.id, tag: x.tag, mitte: x.mitte, treffer: trefferVon(o.id, "kante", x), kante: x }));
    aus.set(o.id, { o: o as AbfrageObjekt["o"], matrix, welt, info, flaechen, kanten, ...(mitTopologie && { topo: await topologieVon(o.handle, info) }) });
  }
  return aus;
}

// Tags, an die „angrenzend“ in diesem Objekt grenzt: Kanten an diesen Flächen bzw. Flächen an diesen Kanten (bzw. neben
// diesen Flächen). Ein Bezug auf ein anderes Objekt trifft hier nichts.
async function angrenzendTags(art: "flaeche" | "kante", a: NonNullable<TeilFilter["angrenzend"]>, ao: AbfrageObjekt): Promise<Set<number>> {
  const topo = ao.topo!;
  let bezug: { art: "flaeche" | "kante"; tags: number[] };
  if (!("art" in a)) {
    const rollen = rollenVon(ao.o);
    bezug = { art: "flaeche", tags: (typeof a.rolle === "string" ? [a.rolle] : a.rolle).flatMap((r) => rollen.get(r) ?? []) };
  } else if (a.art === "element") throw new FernFehler("params", "angrenzend nimmt Flächen, Kanten oder Rollen – keine Skizzenelemente", { was: "filter" });
  else if (a.objekt !== undefined && objektId(a.objekt) !== ao.o.id) return new Set();
  else if ("tag" in a) bezug = { art: a.art, tags: [a.tag] };
  else if ("tags" in a) bezug = { art: a.art, tags: a.tags };
  else bezug = { art: a.art, tags: (await filtern(a.art, a.filter, a.art === "flaeche" ? ao.flaechen : ao.kanten, new Map([[ao.o.id, ao]]))).map((k) => k.tag) };
  const aus = new Set<number>();
  if (art === "kante") {
    for (const f of bezug.tags) for (const e of topo.flaechenKanten.get(f) ?? []) aus.add(e);
  } else if (bezug.art === "kante") {
    for (const e of bezug.tags) for (const f of topo.kanten.get(e)?.flaechen ?? []) aus.add(f);
  } else {
    const selbst = new Set(bezug.tags);
    for (const f of bezug.tags) for (const e of topo.flaechenKanten.get(f) ?? []) for (const g of topo.kanten.get(e)?.flaechen ?? []) if (!selbst.has(g)) aus.add(g);
  }
  return aus;
}

// Eine Menge von Kandidaten (über mehrere Objekte) filtern
async function filtern(art: "flaeche" | "kante", f: TeilFilter, menge: readonly Kandidat[], abfrage: Abfrage): Promise<Kandidat[]> {
  const angrenzend = new Map<string, Set<number>>();
  if (f.angrenzend) for (const [id, ao] of abfrage) angrenzend.set(id, await angrenzendTags(art, f.angrenzend, ao));
  let aus = menge.filter((k) => passtFilter(art, f, k, abfrage.get(k.objekt)!, f.angrenzend ? angrenzend.get(k.objekt)! : null));
  if (f.oder) {
    const vereint = new Set<Kandidat>();
    for (const g of f.oder) for (const k of await filtern(art, g, menge, abfrage)) vereint.add(k);
    aus = aus.filter((k) => vereint.has(k));
  }
  if (f.nicht) {
    const weg = new Set(await filtern(art, f.nicht, menge, abfrage));
    aus = aus.filter((k) => !weg.has(k));
  }
  aus = extremAnwenden(aus, f);
  if (f.naechsteZu) aus = naechstes(art, f.naechsteZu, aus, abfrage);
  if (f.sortieren && f.sortieren !== "tag") {
    const wert = (k: Kandidat) => (f.sortieren === "z" ? k.mitte[2] : f.sortieren === "flaeche" ? -(k.flaeche?.flaeche ?? 0) : f.sortieren === "laenge" ? -(k.kante?.laenge ?? 0) : Math.hypot(...k.mitte));
    aus = [...aus].sort((a, b) => wert(a) - wert(b));
  }
  return aus;
}

// naechsteZu: genau das Teil, das dem Punkt am nächsten liegt (Abstand zur Fläche bzw. Kante im Netz, Welt-mm)
function naechstes(art: "flaeche" | "kante", p: Vec3, liste: readonly Kandidat[], abfrage: Abfrage): Kandidat[] {
  let best: { k: Kandidat; d: number } | null = null;
  for (const k of liste) {
    const ao = abfrage.get(k.objekt)!;
    const lokal = anwenden(invers(ao.matrix), p);
    const d = (art === "flaeche" ? abstandZuFlaeche(ao.topo!.netz, k.tag, lokal) : abstandZuKante(ao.topo!.netz, k.tag, lokal)) * ao.welt.s;
    if (!best || d < best.d) best = { k, d };
  }
  if (!best || best.d > NAECHSTE_MM) {
    const p6 = p.map((x) => String(Math.round(x * 1000) / 1000).replace(".", ",")).join("; ");
    throw new FernFehler("nicht_gefunden", `Kein${art === "flaeche" ? "e Fläche" : "e Kante"} liegt höchstens ${NAECHSTE_MM} mm neben (${p6})${best ? ` – die nächste ist ${String(Math.round(best.d * 1000) / 1000).replace(".", ",")} mm entfernt` : ""}`, { was: "tag", treffer: 0 });
  }
  return [best.k];
}

// Alle Treffer einer Abfrage, sortiert nach Objekt (Szenenreihenfolge) und Tag (bzw. nach sortieren); extrem, nächstes
// und Sortierung wirken über alle Objekte zusammen
// Skizzenelemente (Punkte, Linien, Kreise, Bögen) – aus dem Modell, ohne Kern
function elementTreffer(ref: string | undefined, filter: TeilFilter = {}): { objekt: string; tag: number; treffer: TeilTreffer }[] {
  const probleme: { pfad: string; text: string }[] = [];
  filterPassend("element", filter, { addIssue: (i: { message?: string; path?: PropertyKey[] }) => probleme.push({ pfad: (i.path ?? ["filter"]).map(String).join("."), text: i.message ?? "passt nicht" }) } as unknown as z.RefinementCtx, ["filter"]);
  if (probleme.length) throw new FernFehler("params", `Filter passt nicht zu Skizzenelementen – ${probleme.map((p) => `${p.pfad}: ${p.text}`).join("; ")}`, { probleme });
  return elementeAbfragen(ref === undefined ? undefined : objektRef(ref), zustand.peek().szene.objekte.values(), filter);
}

export async function abfragen(ref: string | undefined, art: "flaeche" | "kante", filter: TeilFilter = {}): Promise<{ objekte: SzObjekt[]; treffer: Kandidat[] }> {
  filterPruefen(art, filter);
  const objekte = abfrageObjekte(ref);
  const abfrage = await abfrageAufbauen(objekte, brauchtTopologie(filter) || filter.naechsteZu !== undefined || hatNaechste(filter));
  const reihe = new Map(objekte.map((o, i) => [o.id, i]));
  const alle = [...abfrage.values()].flatMap((ao) => (art === "flaeche" ? ao.flaechen : ao.kanten));
  alle.sort((a, b) => reihe.get(a.objekt)! - reihe.get(b.objekt)! || a.tag - b.tag);
  const treffer = await filtern(art, filter, alle, abfrage);
  // ohne objekt im Aufruf tragen die Treffer ihr Objekt
  return { objekte, treffer: ref === undefined ? treffer : treffer.map((k) => ({ ...k, treffer: ohneObjekt(k.treffer) })) };
}
const ohneObjekt = ({ objekt: _o, ...rest }: TeilTreffer): TeilTreffer => rest;
const hatNaechste = (f: TeilFilter | undefined): boolean => !!f && (f.naechsteZu !== undefined || hatNaechste(f.nicht) || (f.oder ?? []).some(hatNaechste));

const anzahlText = (a: number | [number, number]) => (typeof a === "number" ? String(a) : `${a[0]}–${a[1]}`);

// Flächen einer oder mehrerer Rollen eines Objekts – fehlt eine, nennt der Fehler die vorhandenen
export function rollenFlaechen(o: SzObjekt, rolle: string | string[]): number[] {
  const rollen = rollenVon(o);
  const namen = typeof rolle === "string" ? [rolle] : rolle;
  const tags: number[] = [];
  for (const r of namen) {
    const t = rollen.get(r);
    if (!t?.length) {
      const da = [...rollen.keys()];
      throw new FernFehler("nicht_gefunden", `„${o.name}“ (${o.id}) hat keine Rolle „${r}“${da.length ? ` – vorhanden: ${da.slice(0, 12).join(", ")}` : " – dieses Objekt hat keine Rollen (Erzeuger-Teile haben welche); eine Abfrage (filter) nehmen"}`, { was: "rolle", id: o.id, ...(da.length && { rollen: da.slice(0, 30) }) });
    }
    tags.push(...t);
  }
  return [...new Set(tags)];
}

// Bezüge auf Flächen/Kanten → einzelne Teile (Tag, Tags, Abfrage, Rolle), geprüft. Wirft nicht_gefunden mit Hinweis.
export async function teileAufloesen(bezuege: readonly TeilBezug[], kx: FernKontext): Promise<Teilauswahl[]> {
  if (!bezuege.length) return [];
  await kernNoetig(kx);
  const aus: Teilauswahl[] = [];
  for (const b of bezuege) {
    if ("rolle" in b) {
      const o = objektRef(b.objekt);
      for (const tag of rollenFlaechen(o, b.rolle)) {
        const t = { objekt: o.id, art: "flaeche" as const, tag };
        await teilPruefen(t);
        aus.push(t);
      }
    } else if ("filter" in b) {
      const treffer = b.art === "element" ? elementTreffer(b.objekt, b.filter) : (await abfragen(b.objekt, b.art, b.filter)).treffer;
      const n = treffer.length;
      const ok = b.anzahl === undefined ? n > 0 : typeof b.anzahl === "number" ? n === b.anzahl : n >= b.anzahl[0] && n <= b.anzahl[1];
      if (!ok) {
        const was = b.art === "flaeche" ? "Flächen" : b.art === "kante" ? "Kanten" : "Skizzenelemente";
        throw new FernFehler("nicht_gefunden", `Abfrage traf ${n} ${was}${b.anzahl !== undefined ? `, erwartet ${anzahlText(b.anzahl)}` : ""}${b.objekt ? ` an „${b.objekt}“` : ""} – Filter prüfen (teile.suchen zeigt, was er trifft)`, {
          was: "tag",
          treffer: n,
          ...(b.anzahl !== undefined && { erwartet: b.anzahl }),
        });
      }
      for (const t of treffer) aus.push({ objekt: t.objekt, art: b.art, tag: t.tag });
    } else {
      const id = objektId(b.objekt);
      const tags = "tags" in b ? b.tags : [b.tag];
      for (const tag of tags) {
        const t = { objekt: id, art: b.art, tag };
        await teilPruefen(t);
        aus.push(t);
      }
    }
  }
  return eindeutigeTeile(aus);
}

// ── Befehle ──────────────────────────────────────────────────────────────────────────────────────────────

// Ob ein Befehl über befehl.ausfuehren geht, sagt allein seine Skript-Hilfe (skript.fern: false + stattdessen in
// src/befehle/skript.ts) – dieselbe Quelle, nach der methoden-befehl.ts „verboten“ antwortet
function befehlBeschreibung(b: Befehl, mitSkript: boolean): BefehlBeschreibung {
  const skript = (b as Befehl & { skript?: SkriptHilfe }).skript;
  const stattdessen = skript?.fern === false ? skript.stattdessen : undefined;
  const taste = belegung.peek().find((t) => t.befehl === b.id && t.ebene !== "befehl")?.taste;
  return {
    id: b.id,
    name: b.name,
    gruppe: b.gruppe,
    beschreibung: b.beschreibung,
    suchbegriffe: [...b.suchbegriffe],
    rolle: b.typ,
    braucht: [...(b.braucht ?? [])],
    ...(taste !== undefined && { taste }),
    art: b.ausfuehren ? "ablauf" : b.direkt ? "direkt" : "fehlt",
    fern: skript?.fern !== false,
    ...(stattdessen && { stattdessen }),
    ...(mitSkript && skript && { skript }),
    // Befehle mit „parameter“ (befehl.ausfuehren): die Felder als Kurztext – Name, Typ, Pflicht/Vorgabe, Grenzen
    ...(mitSkript && b.parameterSchema && { felder: felderText(felder(z.toJSONSchema(b.parameterSchema, { io: "input", unrepresentable: "any" }))) }),
  } as BefehlBeschreibung;
}

// Tastenwissen gehört in die App, nicht in die Hilfe für Agenten („Strg+Z“, „Taste B“, „(Umschalt+E)“)
const ohneTasten = (t: string) =>
  t
    .replace(/\s*\((?:Taste|Tasten|Strg|Umschalt|Alt|Shift|Ctrl)[^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
const ZWECK_MAX = 120;

function befehlEintrag(b: BefehlBeschreibung, detail: "liste" | "hilfe"): BefehlEintrag {
  const zweck = ohneTasten(b.beschreibung);
  const e: BefehlEintrag = { rolle: b.rolle, id: b.id, name: b.name, zweck: zweck.length > ZWECK_MAX ? `${zweck.slice(0, ZWECK_MAX - 1)}…` : zweck };
  if (b.braucht.length) e.braucht = [...b.braucht];
  if (!b.fern) e.fern = false;
  if (b.stattdessen) e.stattdessen = b.stattdessen;
  if (b.art === "fehlt") e.fehlt = true;
  if (detail === "hilfe" && b.skript) {
    if (b.skript.vorher) e.vorher = ohneTasten(b.skript.vorher);
    e.ablauf = b.skript.ablauf.map(ohneTasten);
    const fz = (b as BefehlBeschreibung & { felder?: string[] }).felder;
    if (fz?.length) e.felder = fz;
    if (b.skript.hinweise?.length) e.hinweise = b.skript.hinweise.map(ohneTasten);
    e.beispiele = b.skript.beispiele.slice(0, 2).map((x) => ({
      ...(x.aufbau?.length && { aufbau: x.aufbau.map((a) => `${a.id} ${JSON.stringify(a.antworten)}`) }),
      antworten: [...x.antworten],
      ergebnis: x.ergebnis,
    }));
  }
  return e;
}

const LISTE_MAX = 12;
function befehleKurz(liste: BefehlBeschreibung[], p: Params<"befehle.liste">, detail: "ids" | "liste" | "hilfe"): BefehleKurz {
  if (detail === "ids") {
    const gruppen: Record<string, string[]> = {};
    for (const b of liste) (gruppen[b.gruppe] ??= []).push(b.id);
    return { gruppen, anzahl: liste.length };
  }
  const max = p.max ?? (detail === "hilfe" ? 3 : LISTE_MAX);
  const teil = liste.slice(0, max);
  return { befehle: teil.map((b) => befehlEintrag(b, detail)), anzahl: liste.length, ...(liste.length > teil.length && { mehr: true as const }) };
}

// ── Meldungen ────────────────────────────────────────────────────────────────────────────────────────────

const meldungen: Meldung[] = [];
// Wie `stand` (zustand.ts) ab der Ladezeit: nach einem Neuladen liegen neue Nummern über jedem alten `seit`
let meldungNr = Date.now();
export function meldungAufnehmen(art: Meldung["art"], quelle: Meldung["quelle"], text: string): void {
  meldungen.push({ nr: ++meldungNr, zeit: new Date().toISOString(), art, quelle, text: String(text).slice(0, 2000) });
  if (meldungen.length > PARAM_GRENZEN.meldungenMax) meldungen.shift();
  ereignisMelden("meldung", quelle === "fern" ? "fern" : "app", text); // ereignisse.warten {arten: ["meldung"]}
}

// ── Projekt ──────────────────────────────────────────────────────────────────────────────────────────────

const projektNameAus = (pfad: string) => pfad.split(/[\\/]/).pop()!.replace(/\.3mf$/i, "");
// _intern.projektDaten → projektGespeichert. generation: welches Projekt geladen war, als das Serialisieren begann
// (app/projekt.ts projektGeneration) – öffnet der Nutzer währenddessen oder während des Schreibens ein anderes, gilt
// die Bestätigung nicht für dieses
let zumSpeichern: { marke: number; zustand: Zustand; ohneBezug: string | null; generation: number } | null = null;

function ungespeichertPruefen(verwerfen: boolean | undefined) {
  if (ungespeichert() && verwerfen !== true) {
    throw new FernFehler("ungespeichert", `„${projektName.peek()}“ hat ungespeicherte Änderungen – erst projekt.speichern oder ausdrücklich verwerfen:true`, { projekt: projektName.peek() });
  }
}

function projektNeu() {
  const direkt = befehl("datei.neu")?.direkt; // derselbe Weg wie Strg+N
  if (direkt) return direkt();
  neu();
  projektName.value = "Neues Projekt";
  projektPfad.value = null;
  gespeicherterZustand.value = zustand.peek();
}

let kernBildZuletzt: KernBild | null = null;
async function kernBild(): Promise<KernBild | null> {
  const frisch = k()
    .anfrage("status", {})
    .then((s) => (kernBildZuletzt = { art: s.kern, version: s.version, handles: s.handles }));
  frisch.catch(() => {});
  return Promise.race([frisch, schlafen(KERN_STATUS_MS).then(() => kernBildZuletzt)]).catch(() => kernBildZuletzt);
}

// ── Szene kurz ───────────────────────────────────────────────────────────────────────────────────────────

// Alles aus EINEM Schnappschuss: Stand, Projekt, Auswahl und Verlauf werden vor dem Warten auf die Kern-Infos gelesen
// – ändert der Nutzer inzwischen etwas, beschreibt die Antwort trotzdem genau den Stand, den sie nennt (erwarteterStand)
async function szeneKurz(p: Params<"szene.lesen">, objekte: SzObjekt[], rs: readonly Region[]): Promise<SzeneKurz> {
  const z = zustand.peek();
  const standJetzt = stand.peek();
  const pr = projektBild();
  const v = verlaufBild();
  const a = befehlLaufBild();
  const kurz = await objekteKurz(objekte);
  const teile = teileKurzform(koerperTeile(z.auswahl.teile));
  const ergebnis: SzeneKurz = {
    stand: standJetzt,
    projekt: { name: pr.name, ...(pr.ungespeichert && { ungespeichert: true as const }), ...(pr.pfad && { pfad: pr.pfad }) },
    welt: { ...WELT },
    objekte: [],
    anzahl: kurz.length,
  };
  if (rs.length) ergebnis.regionen = rs.map((r) => ({ id: r.id, kurven: [...r.kurven] }));
  // Der Kopf steht auf jeder Seite – darum gedeckelt: nach dem Import einer Baugruppe sind alle Teile gewählt und es
  // gibt eine Gruppe je Unterbaugruppe; unbegrenzt fräße das die Seite auf (1 Objekt je Aufruf) und sprengte die
  // 8-KB-Grenze des MCP. Große Auswahl: die ersten Ids + anzahl (alle Ids: szene.lesen mit detail voll).
  const gewaehlt = z.auswahl.objekte;
  if (gewaehlt.length || teile.length)
    ergebnis.auswahl = {
      ...(gewaehlt.length && { objekte: gewaehlt.slice(0, VORGABEN.szeneAuswahlMax) }),
      ...(gewaehlt.length > VORGABEN.szeneAuswahlMax && { anzahl: gewaehlt.length }),
      ...(teile.length && { teile }),
    };
  // Gruppen (Mitglieder tragen gruppe im Objekt; eltern = Hierarchie), Referenzbilder, Verlauf mit der Zahl der
  // Schritte. Viele Gruppen: erst nach der Seite, nur die der gezeigten Objekte (unten)
  const mitglieder = new Map<string, number>();
  for (const o of z.szene.objekte.values()) if (o.gruppe !== undefined) mitglieder.set(o.gruppe, (mitglieder.get(o.gruppe) ?? 0) + 1);
  const gruppeBild = (g: Szene["gruppen"][number]) => ({ id: g.id, name: g.name, anzahl: mitglieder.get(g.id) ?? 0, ...(g.eltern !== undefined && { eltern: g.eltern }) });
  const vieleGruppen = z.szene.gruppen.length > VORGABEN.szeneGruppenMax;
  if (z.szene.gruppen.length && !vieleGruppen) ergebnis.gruppen = z.szene.gruppen.map(gruppeBild);
  // Rezepte des Projekts (Name, Maße, Teile) – die Parameter eines Teils stehen in objekt.info
  if (z.szene.rezepte?.length)
    ergebnis.rezepte = z.szene.rezepte.map((r) => ({
      id: r.id,
      name: r.name,
      parameter: r.parameter.map((p) => p.name),
      teile: [...z.szene.objekte.values()].filter((o) => o.art === "koerper" && o.erzeuger?.art === "rezept" && o.erzeuger.parameter.rezept === r.id).length,
    }));
  const bilder = referenzbilder.peek();
  if (bilder.length) ergebnis.referenzbilder = bilder.map((b) => ({ id: b.id, datei: b.name, ebene: b.ebene }));
  if (z.szene.variablen.length) {
    const auf = variablenAufloesen(z.szene.variablen);
    ergebnis.variablen = z.szene.variablen.map((va) => ({
      name: va.name,
      ausdruck: va.ausdruck,
      ...(auf.werte[va.name] !== undefined && { wert: auf.werte[va.name] }),
    }));
  }
  if (z.szene.komponenten.length) {
    const iz = new Map<string, number>();
    for (const o of z.szene.objekte.values()) if (o.art === "instanz") iz.set(o.komponente, (iz.get(o.komponente) ?? 0) + 1);
    ergebnis.komponenten = z.szene.komponenten.map((komp) => ({ id: komp.id, name: komp.name, instanzen: iz.get(komp.id) ?? 0 }));
  }
  if (z.szene.gelenke?.length) {
    ergebnis.gelenke = z.szene.gelenke.map((g) => ({ id: g.id, name: g.name, art: g.art, a: g.a, b: g.b, wert: g.wert }));
  }
  const schritte = verlaufEintraege().eintraege.length - 1;
  if (v.zurueck || v.vor || schritte) ergebnis.verlauf = { ...(v.zurueck && { zurueck: v.zurueck }), ...(v.vor && { vor: v.vor }), ...(schritte && { schritte }) };
  if (a) ergebnis.befehl = { id: a.id, name: a.name, quelle: a.quelle };
  // Ohne max: die ganze Antwort ≤ VORGABEN.szeneBudget – der Kopf zählt mit (dazu Platz für mehr/weiter); den
  // Objekten bleibt aber immer eine brauchbare Seite
  const budget = p.max === undefined ? Math.max(VORGABEN.szeneObjekteMin, VORGABEN.szeneBudget - JSON.stringify(ergebnis).length - 40) : undefined;
  const s = seite(kurz, { max: p.max, ab: p.ab, budget });
  ergebnis.objekte = s.teil;
  if (vieleGruppen) {
    // die Gruppen der gezeigten Objekte samt Eltern, in Szenen-Reihenfolge
    const eltern = new Map(z.szene.gruppen.map((g) => [g.id, g.eltern]));
    const noetig = new Set<string>();
    for (const o of s.teil) for (let g = o.gruppe; g !== undefined && !noetig.has(g) && eltern.has(g); g = eltern.get(g)) noetig.add(g);
    const gezeigt = z.szene.gruppen.filter((g) => noetig.has(g.id)).slice(0, VORGABEN.szeneGruppenSeite);
    if (gezeigt.length) ergebnis.gruppen = gezeigt.map(gruppeBild);
    ergebnis.gruppenAnzahl = z.szene.gruppen.length;
  }
  if (s.mehr) {
    ergebnis.mehr = true;
    ergebnis.weiter = { ab: s.weiterAb! };
  }
  return ergebnis;
}

// ── objekt.info ──────────────────────────────────────────────────────────────────────────────────────────
// dazu Rollen, Merkmale, Nachbarflächen und Knick der Kanten, Löcher, Netzkörper aus dem Netz-Prüfdienst, Kurven
// mit Länge, das Erzeuger-Schema und mehrere Objekte auf einmal (ids)

type SeitenWahl = boolean | { max?: number; ab?: number; filter?: TeilFilter } | undefined;

// Flächen/Kanten einer Seite – gefiltert über dieselbe Abfrage wie teile.suchen (Koordinaten wie gefragt)
async function teilSeite(art: "flaeche" | "kante", ao: AbfrageObjekt, wahl: SeitenWahl, kurz: boolean): Promise<{ teil: Kandidat[]; weiterAb?: number } | null> {
  if (!wahl) return null;
  const o = wahl === true ? {} : wahl;
  if (o.filter) filterPruefen(art, o.filter, [art === "flaeche" ? "flaechen" : "kanten", "filter"]);
  const alle = art === "flaeche" ? ao.flaechen : ao.kanten;
  const gefiltert = o.filter ? await filtern(art, o.filter, alle, new Map([[ao.o.id, ao]])) : alle;
  // voll ohne Seitenangabe: alle (Bestand); kurz bzw. mit Angabe: Seiten
  if (wahl === true && !kurz) return { teil: gefiltert };
  const s = seite(gefiltert, { max: o.max ?? VORGABEN.seiteMax, ab: o.ab });
  return { teil: s.teil, ...(s.mehr && { weiterAb: s.weiterAb }) };
}

// Flächen/Kanten mit Topologie (Nachbarflächen, Knick, Loch) und Rollen der Flächen
function flaecheMitTopo(f: FlaechenBild, ao: AbfrageObjekt, rollen: Map<string, number[]>): FlaechenBild {
  const r = [...rollen].filter(([, tags]) => tags.includes(f.tag)).map(([name]) => name);
  return { ...f, ...(ao.topo?.loecher.has(f.tag) && { loch: true as const }), ...(r.length && { rollen: r }) };
}
function kanteMitTopo(e: KantenBild, ao: AbfrageObjekt): KantenBild {
  const t = ao.topo?.kanten.get(e.tag);
  return { ...e, ...(t && { flaechen: [...t.flaechen] }), ...(t && t.knick !== null && { knick: r6(t.knick) }) };
}

// Netzkörper: Prüfung aus dem Netz-Prüfdienst (je Netz einmal, Volumen × |det| der Platzierung)
async function netzInfo(o: Extract<SzObjekt, { art: "netz" }>, voll: boolean): Promise<NetzInfoBild> {
  const p = await netzPruefungVon(o.netz);
  const a = abbildung(o.platzierung);
  return {
    dreiecke: p.dreiecke,
    punkte: p.punkte,
    flaeche: r6(p.flaeche * a.s * a.s),
    ...(p.geschlossen && { volumen: r6(Math.abs(p.volumen) * a.detBetrag) }),
    dicht: p.geschlossen,
    offeneKanten: p.offeneKanten,
    mehrfachKanten: p.mehrfachKanten,
    falscheKanten: p.falscheKanten,
    komponenten: p.teile,
    ...(voll && { selbstueberschneidungen: selbstueberschneidungen(o.netz.positionen, o.netz.indizes) }),
  };
}

// Kurve: Länge (Summe der Kanten) und ob sie geschlossen ist (jeder Endpunkt kommt gerade oft vor)
function kurveInfo(info: { kanten: { laenge: number; a: Vec3; b: Vec3 }[] }, s: number): { laenge: number; geschlossen: boolean } {
  const zaehler = new Map<string, number>();
  const schluessel = (p: Vec3) => p.map((x) => Math.round(x * 1e4)).join(",");
  for (const e of info.kanten) for (const p of [e.a, e.b]) zaehler.set(schluessel(p), (zaehler.get(schluessel(p)) ?? 0) + 1);
  return { laenge: r6(info.kanten.reduce((x, e) => x + e.laenge, 0) * s), geschlossen: info.kanten.length > 0 && [...zaehler.values()].every((n) => n % 2 === 0) };
}

// JSON-Schema der Erzeuger-Parameter ohne interne (Typ, Bereich, Bedeutung aus .describe()/.meta())
function erzeugerSchema(o: SzObjekt): Record<string, unknown> | undefined {
  const e = "erzeuger" in o ? o.erzeuger : undefined;
  const def = e && erzeugerDef(e.art);
  if (!e || !def?.schema) return undefined;
  let json: Record<string, unknown>;
  try {
    json = z.toJSONSchema(def.schema as never, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const intern = internSchluessel(e.art);
  const props = { ...((json.properties as Record<string, Record<string, unknown>> | undefined) ?? {}) };
  for (const k0 of intern) delete props[k0];
  const aus: Record<string, unknown> = { type: "object", properties: props };
  const pflicht = ((json.required as string[] | undefined) ?? []).filter((k0) => !intern.has(k0));
  if (pflicht.length) aus.required = pflicht;
  // Platz sparen: ohne Beschreibungen, wenn es zu groß wird (objekt_info ≤ 8 KB)
  if (JSON.stringify(aus).length > 4000) for (const v of Object.values(props)) delete v.description;
  return aus;
}

// Fangarten der Params → Namen wie in der Ansicht (app/ansicht/fang.ts)
const FANG_NAMEN: Readonly<Record<string, string>> = { ecke: "Ecke", kantenmitte: "Mitte", zentrum: "Zentrum" };
const fangpunkteWahl = (w: Params<"objekt.info">["fangpunkte"], kurz: boolean) => (w === undefined ? (kurz ? null : {}) : w === false ? null : w === true ? {} : w);

async function objektInfoEins(o: SzObjekt, p: Params<"objekt.info">, kx: FernKontext, standJetzt: number): Promise<ObjektInfoBild | ObjektInfoKurz> {
  const koordinaten = p.koordinaten ?? "welt";
  const kurz = p.detail === "kurz";
  if ("handle" in o) await kernNoetig(kx);
  const info = "handle" in o ? await infoVon(o.handle) : null;
  const a = abbildung(koordinaten === "welt" ? o.platzierung : null);
  // Topologie nur, wenn Flächen oder Kanten gefragt sind (ein Netz je Handle, zwischengespeichert)
  const ao = info ? (await abfrageAufbauen([o], !!(p.flaechen || p.kanten), koordinaten === "lokal")).get(o.id) : undefined;
  const rollen = rollenVon(o);
  const flaechen = ao ? await teilSeite("flaeche", ao, p.flaechen, kurz) : null;
  const kanten = ao ? await teilSeite("kante", ao, p.kanten, kurz) : null;
  const weiter = { ...(flaechen?.weiterAb !== undefined && { flaechen: flaechen.weiterAb }), ...(kanten?.weiterAb !== undefined && { kanten: kanten.weiterAb }) };
  const mehr = Object.keys(weiter).length > 0;
  // Fangpunkte (Ecke, Mitte, Zentrum) wie in der Ansicht – damit Skripte exakte Punkte finden; {art, max} wählt aus
  const fw = fangpunkteWahl(p.fangpunkte, kurz);
  const mitFang = "handle" in o && (o.art === "koerper" || o.art === "kurve") && fw !== null;
  let fangpunkte = mitFang ? fangpunkteWelt(await k().anfrage("tessellieren", { handle: (o as { handle: number }).handle, qualitaet: "anzeige" }), koordinaten === "welt" ? o.platzierung : EINS) : undefined;
  if (fangpunkte && fw && typeof fw === "object") {
    const arten = fw.art && new Set<string>(fw.art.map((x) => FANG_NAMEN[x]));
    fangpunkte = fangpunkte.filter((f) => !arten || arten.has(f.art)).slice(0, fw.max ?? (kurz ? VORGABEN.seiteMax : undefined));
  }
  const merkmale = o.art === "koerper" && o.merkmale?.length ? o.merkmale.map((m) => ({ id: m.id, art: m.art, ...(m.verwaist && { verwaist: true as const }) })) : undefined;
  const netz = o.art === "netz" ? await netzInfo(o, !kurz) : undefined;
  const kurve = o.art === "kurve" && info ? kurveInfo(info, a.s) : undefined;
  const schema = p.schema ? erzeugerSchema(o) : undefined;
  const fl = flaechen && ao ? flaechen.teil.map((x) => flaecheMitTopo(x.flaeche!, ao, rollen)) : null;
  const ka = kanten && ao ? kanten.teil.map((x) => kanteMitTopo(x.kante!, ao)) : null;
  if (!kurz) {
    let geometrie: GeometrieBild | null = null;
    if (info) {
      geometrie = geometrieBild(info, a, false, false);
      if (fl) geometrie.flaechen = fl;
      if (ka) geometrie.kanten = ka;
    }
    // eine Ebene mit Bezug in ihrer aktuell abgeleiteten Lage (wie beim Speichern) – nach einer Geometrie-
    // änderung, deren Kern-Info beim Übernehmen noch fehlte, trägt die Szene bis zum nächsten Schritt die vorige
    let objekt = objektBild(o);
    if (o.art === "ebene" && o.bezug && !o.verwaist) {
      await kernNoetig(kx);
      const l = (await ebenenAktuell()).get(o.id);
      if (l) objekt = { ...objekt, ebene: ebeneBild(l.ebene), ...(l.grund && { verwaist: true as const }) };
    }
    return {
      objekt,
      koordinaten,
      geometrie,
      ...(fangpunkte && { fangpunkte }),
      ...(mehr && { weiter }),
      ...(o.art === "koerper" && o.rollenVerloren?.length && { rollenVerloren: o.rollenVerloren }),
      ...(rollen.size && { rollen: [...rollen].map(([name, tags]) => ({ name, tags: [...tags] })) }),
      ...(merkmale && { merkmale }),
      ...(netz && { netz }),
      ...(kurve && { kurve }),
      ...(schema && { schema }),
      ...(o.art === "skizze" && { skizze: await skizzenInfo(o, true, PARAM_GRENZEN.seiteMax) }),
    } as ObjektInfoBild;
  }
  const [okurz] = await objekteKurz([o]);
  const { erzeuger: _art, ...ohneArt } = okurz!; // im Detail steht der Erzeuger ausführlich (erzeugerKurz)
  const ergebnis: ObjektInfoKurz = { ...ohneArt, stand: standJetzt };
  if (o.art === "koerper" && o.herkunft) ergebnis.herkunft = { datei: o.herkunft.datei, ...(o.herkunft.pfad && { pfad: [...o.herkunft.pfad] }), ...(o.herkunft.bearbeitet && { bearbeitet: true as const }) };
  if (koordinaten === "lokal" && info) Object.assign(ergebnis, (({ min, max }) => ({ min: vecMm(min), max: vecMm(max) }))(huelle(info, a)));
  // Volumen in den gefragten Koordinaten (lokal: ohne die Skalierung der Platzierung)
  if (info && o.art === "koerper") ergebnis.volumen = mm3(info.volumen * a.detBetrag);
  if (info) {
    ergebnis.flaeche = mm2(info.flaeche * a.s * a.s);
    ergebnis.gueltig = info.gueltig;
    ergebnis.anzahl = { koerper: info.koerper, flaechen: info.flaechen.length, kanten: info.kanten.length };
  }
  if (netz) {
    const { volumen, flaeche, ...rest } = netz;
    Object.assign(ergebnis, { flaeche: mm2(flaeche), ...(volumen !== undefined && { volumen: mm3(volumen) }), ...rest });
    if (!netz.dicht) ergebnis.hinweise = ["offen: kein Volumen – netz.reparieren schließt Lücken"];
  }
  if (kurve) Object.assign(ergebnis, { laenge: mm(kurve.laenge), geschlossen: kurve.geschlossen });
  if (o.art === "skizze") ergebnis.skizze = await skizzenInfo(o, false); // Status, Elemente in Welt, Konflikte
  if (o.art === "koerper" && o.rollenVerloren?.length) ergebnis.rollenVerloren = o.rollenVerloren;
  if (rollen.size) ergebnis.rollen = [...rollen.keys()];
  const e = erzeugerKurz(o, p.parameter === true);
  if (e) ergebnis.erzeuger = e;
  if (merkmale) ergebnis.merkmale = merkmale;
  if (fl) ergebnis.flaechen = fl.map((f) => ({ ...flaecheKurz(f), ...(f.loch && { loch: true as const }), ...(f.rollen && { rollen: f.rollen }) }));
  if (ka) ergebnis.kanten = ka.map((e0) => ({ ...kanteKurz(e0), ...(e0.flaechen && { flaechen: e0.flaechen }), ...(e0.knick !== undefined && { knick: grad(e0.knick) }) }));
  if (fangpunkte) ergebnis.fangpunkte = fangpunkte.map((f) => ({ art: f.art, p: vecMm(f.p), tag: f.tag }));
  if (schema) ergebnis.schema = schema;
  if ((o.art === "koerper" || o.art === "netz") && o.werkstoff) {
    ergebnis.werkstoff = { id: o.werkstoff.id, name: o.werkstoff.name ?? o.werkstoff.id, dichte: o.werkstoff.dichte };
    const volMm3 = o.art === "koerper" ? (info ? info.volumen * a.detBetrag : 0) : (netz?.volumen ?? 0);
    if (volMm3 > 0) ergebnis.masseG = Math.round(masseInGramm(volMm3, o.werkstoff.dichte) * 100) / 100;
  }
  const objGelenke = (zustand.peek().szene.gelenke ?? [])
    .filter((g) => g.a === o.id || g.b === o.id)
    .map((g) => ({ id: g.id, name: g.name, art: g.art, partner: g.a === o.id ? g.b : g.a, wert: g.wert }));
  if (objGelenke.length) ergebnis.gelenke = objGelenke;
  if (mehr) {
    ergebnis.mehr = true;
    ergebnis.weiter = weiter;
  }
  return ergebnis;
}

async function objektInfo(p: Params<"objekt.info">, kx: FernKontext): Promise<unknown> {
  const standJetzt = stand.peek(); // Stand der gelesenen Objekte (sie sind unveränderlich), nicht der nach dem Warten
  if (p.ids === undefined) return objektInfoEins(objektRef(p.id!), p, kx, standJetzt);
  // mehrere – erst alle Bezüge auflösen (ein unbekannter bricht vor jeder Rechnung ab)
  const objekte = [...new Map(p.ids.map((r) => objektRef(r)).map((o) => [o.id, o])).values()];
  const liste: (ObjektInfoBild | ObjektInfoKurz)[] = [];
  for (const o of objekte) liste.push(await objektInfoEins(o, p, kx, standJetzt));
  if (p.detail !== "kurz") return { objekte: liste };
  return { objekte: (liste as ObjektInfoKurz[]).map(({ stand: _s, ...x }) => x), stand: standJetzt };
}

// ── teile.suchen ─────────────────────────────────────────────────────────────────────────────────────────

async function teileSuchen(p: Params<"teile.suchen">, kx: FernKontext): Promise<TeileErgebnis | TeileKurz> {
  await kernNoetig(kx);
  // abfragen löst die Objekte sofort auf (vor dem ersten Warten): die Tags gelten für genau diesen Stand
  const standJetzt = stand.peek();
  const alle = p.art === "element" ? elementTreffer(p.objekt, p.filter) : (await abfragen(p.objekt, p.art, p.filter)).treffer;
  const s = seite(alle, { max: p.max ?? VORGABEN.teileMax, ab: p.ab });
  const id = p.objekt === undefined ? undefined : objektId(p.objekt);
  const teile = teileKurzform(s.teil.map((x) => ({ objekt: x.objekt, art: p.art, tag: x.tag })));
  const weiter = s.mehr ? { weiter: { ab: s.weiterAb! } } : {};
  const detail = p.detail ?? "voll";
  if (detail === "voll") {
    return { ...(id && { objekt: id }), art: p.art, treffer: s.teil.map((x) => x.treffer), tags: s.teil.map((x) => x.tag), teile, anzahl: alle.length, mehr: s.mehr, ...weiter, stand: standJetzt };
  }
  const kurz: TeileKurz = { art: p.art, ...(id && { objekt: id }), teile, anzahl: alle.length, ...(s.mehr && { mehr: true as const }), ...weiter, stand: standJetzt };
  if (detail === "kurz") {
    kurz.treffer = s.teil.map(({ treffer: t }) => ({
      ...(t.objekt && { objekt: t.objekt }),
      tag: t.tag,
      typ: t.typ,
      mitte: vecMm(t.mitte),
      ...(t.normale && { normale: richtungKurz(t.normale) }),
      ...(t.radius !== undefined && { radius: mm(t.radius) }),
      ...(t.laenge !== undefined && { laenge: mm(t.laenge) }),
      ...(t.flaeche !== undefined && { flaeche: mm2(t.flaeche) }),
      ...(t.art && { art: t.art, refs: t.refs }), // Bedingung/Maß einer Skizze
      ...(t.wert !== undefined && { wert: t.wert }),
      ...(t.getrieben && { getrieben: true as const }),
      ...(t.vorschlag && { vorschlag: true as const }), // nur vorgeschlagen
    }));
  }
  return kurz;
}

// ── Projekt einfügen ────────────────────────────────────────────────────────────────────────────────

// Alle Ids einer Szene, die Verweise tragen können: Objekte, Gruppen, Komponenten, Sätze, starre Einheiten, Merkmale,
// Einlagen und ihre Paare
function szenenIds(s: Szene): Set<string> {
  const ids = new Set<string>([...s.objekte.keys(), ...s.gruppen.map((g) => g.id), ...s.komponenten.map((x) => x.id), ...(s.rezepte ?? []).map((r) => r.id), ...(s.gelenke ?? []).map((g) => g.id)]);
  for (const o of s.objekte.values()) {
    const x = o as Record<string, unknown> & { erzeuger?: { satz?: { id: string } }; einheit?: string; merkmale?: { id: string }[]; einlagen?: { id: string; paar?: string }[] };
    if (x.erzeuger?.satz) ids.add(x.erzeuger.satz.id);
    if (typeof x.einheit === "string") ids.add(x.einheit);
    for (const m of x.merkmale ?? []) ids.add(m.id);
    for (const e of x.einlagen ?? []) {
      ids.add(e.id);
      if (e.paar) ids.add(e.paar);
    }
  }
  return ids;
}

// Ids ersetzen, wo immer sie als ganzer Text stehen (Satz-Partner, Maß-Ziele, Ebenen-Bezüge, Gruppen …) – Namen nie,
// Netze und Handles bleiben, wie sie sind
function idsErsetzen<T>(x: T, neu: ReadonlyMap<string, string>): T {
  if (typeof x === "string") return (neu.get(x) ?? x) as T;
  if (Array.isArray(x)) return x.map((y) => idsErsetzen(y, neu)) as T;
  if (!x || typeof x !== "object" || ArrayBuffer.isView(x)) return x;
  const aus: Record<string, unknown> = {};
  for (const [k0, v] of Object.entries(x)) aus[k0] = k0 === "name" || k0 === "netz" ? v : idsErsetzen(v, neu);
  return aus as T;
}

// Die Objekte von `quelle` hinter die von `ziel` (Gruppen, Komponenten und Variablen dazu); jede Id, die es im Ziel
// schon gibt, bekommt eine neue – in allen Verweisen
export function szenenEinfuegen(ziel: Szene, quelleRoh: Szene): { szene: Szene; neu: string[]; umbenannt: number; warnungen: string[] } {
  const quelle = quelleRoh.explosion ? szeneAufBasis(quelleRoh) : quelleRoh;
  const belegt = szenenIds(ziel);
  const neu = new Map<string, string>();
  for (const id of szenenIds(quelle)) if (belegt.has(id)) neu.set(id, neueId(/^[A-Za-z]/.test(id) ? id[0]! : "o"));
  const objekte = new Map(ziel.objekte);
  const eingefuegt: string[] = [];
  for (const o of quelle.objekte.values()) {
    const x = neu.size ? idsErsetzen(o, neu) : o;
    objekte.set(x.id, x);
    eingefuegt.push(x.id);
  }
  const warnungen: string[] = [];
  const variablen = [...ziel.variablen];
  for (const v of quelle.variablen) {
    const da = variablen.find((x) => x.name === v.name);
    if (!da) variablen.push(v);
    else if (da.ausdruck !== v.ausdruck) warnungen.push(`Variable „${v.name}“ gibt es schon (${da.ausdruck}) – die eingefügte (${v.ausdruck}) bleibt draußen`);
  }
  // Rezepte kommen mit (neue Id bei Kollision – die Rezept-Teile zeigen über erzeuger.parameter.rezept darauf –,
  // gleicher Name wird nummeriert, damit er eindeutig bleibt)
  const rezepte = [...(ziel.rezepte ?? [])];
  // Mehr als die Grenze ließe sich nicht mehr speichern (projektPruefen) – dann gar nicht erst einfügen
  if (rezepte.length + (quelle.rezepte?.length ?? 0) > REZEPT_GRENZEN.rezepte) throw new FernFehler("zu_gross", `Zusammen ${rezepte.length + quelle.rezepte!.length} Rezepte – höchstens ${REZEPT_GRENZEN.rezepte} je Projekt; erst Rezepte löschen`, { grenze: REZEPT_GRENZEN.rezepte });
  for (const r of quelle.rezepte ?? []) {
    let name = r.name;
    for (let n = 2; rezepte.some((x) => x.name === name); n++) name = `${r.name.slice(0, 76)} ${n}`;
    if (name !== r.name) warnungen.push(`Rezept „${r.name}“ gibt es schon – das eingefügte heißt „${name}“`);
    rezepte.push({ ...r, id: neu.get(r.id) ?? r.id, name });
  }
  const gelenke = [...(ziel.gelenke ?? []), ...(quelle.gelenke ?? []).map((g) => idsErsetzen(g, neu))];
  return {
    szene: { objekte, gruppen: [...ziel.gruppen, ...quelle.gruppen.map((g) => idsErsetzen(g, neu))], komponenten: [...ziel.komponenten, ...quelle.komponenten.map((x) => idsErsetzen(x, neu))], variablen, ...(rezepte.length && { rezepte }), ...(gelenke.length && { gelenke }), ...(ziel.explosion && { explosion: ziel.explosion }) },
    neu: eingefuegt,
    umbenannt: neu.size,
    warnungen,
  };
}

// ── Anmelden ─────────────────────────────────────────────────────────────────────────────────────────────

export interface SzeneOptionen {
  nachLaden?: () => void; // nach projekt.oeffnen (die Oberfläche passt die Kamera an)
}

let angemeldet = false;
export function methodenSzeneAnmelden(o: SzeneOptionen = {}): void {
  if (angemeldet) return;
  angemeldet = true;
  // Schritte von Fernbefehlen tragen den Client, der gerade ändert; Ringpuffer und Ereignisse laufen mit
  fernClientMelden(() => fernBelegt.peek()?.client);
  ereignisseStarten();
  vollcadMethodenAnmelden();
  effect(() => {
    const m = meldung.value;
    if (m && !m.fluechtig) meldungAufnehmen(m.art, "app", m.text); // Fortschrittszeilen gehören nicht ins Log
  });

  methodeAnmelden("szene.lesen", async (p) => {
    // nur was sich seit dem Stand geändert hat (Ringpuffer, ereignisse.ts) – zu alt: die normale Antwort + voll
    if (p.seit !== undefined) {
      const d = deltaSeit(p.seit);
      const st = stand.peek();
      if (d) {
        if (p.detail === "kurz") return { stand: st, seit: p.seit, neu: await objekteKurz(d.neu), geaendert: await objekteKurz(d.geaendert), entfernt: d.entfernt, schritte: d.schritte } as never;
        return { stand: st, seit: p.seit, neu: d.neu.map(objektBild), geaendert: d.geaendert.map(objektBild), entfernt: d.entfernt, schritte: d.schritte } as never;
      }
    }
    if (kernBereit.peek()) await regionenAktuell(); // frisch nach Kurvenänderungen
    const z = zustand.peek();
    const rs = regionen.peek();
    const ids = p.ids && new Set(p.ids.map((r) => (r.startsWith("region:") ? r : objektId(r))));
    if (ids) {
      const fehlt = [...ids].find((id) => !z.szene.objekte.has(id) && !rs.some((r) => r.id === id));
      if (fehlt !== undefined) throw nichtGefunden(fehlt);
    }
    const arten = p.arten && new Set<string>(p.arten);
    // Namensmuster: * = beliebig, ohne Groß/klein, ganzer Name
    const muster = p.name === undefined ? null : new RegExp(`^${p.name.split("*").map((t) => t.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "i");
    const objekte = [...z.szene.objekte.values()].filter((o) => (!ids || ids.has(o.id)) && (!arten || arten.has(o.art)) && (!muster || muster.test(o.name)));
    const rsGewaehlt = rs.filter((r) => (!ids || ids.has(r.id)) && !muster);
    const zuAlt = p.seit !== undefined ? { voll: true as const } : {};
    if (p.detail === "kurz") return { ...(await szeneKurz(p, objekte, rsGewaehlt)), ...zuAlt } as never;
    const f = anforderung.peek();
    const a = aktiv.peek();
    const voll = seite(objekte, { max: p.max, ab: p.ab });
    return {
      stand: stand.peek(),
      projekt: projektBild(),
      welt: { ...WELT },
      objekte: voll.teil.map(objektBild),
      regionen: rsGewaehlt.map(regionBild),
      auswahl: auswahlBild(z.auswahl),
      verlauf: verlaufBild(),
      befehl: befehlLaufBild(),
      anforderung: f && a ? anforderungBild(f, a.id) : null,
      ...(voll.mehr && voll.weiterAb !== undefined && { mehr: true, weiter: { ab: voll.weiterAb } }),
      ...zuAlt,
    };
  });

  methodeAnmelden("objekt.info", (p, kx) => objektInfo(p, kx) as never);

  // Lesend (v2): sucht, wählt nicht aus – das macht auswahl.setzen bzw. die Auswahl im Befehl mit derselben Abfrage
  methodeAnmelden("teile.suchen", (p, kx) => teileSuchen(p, kx) as never);

  methodeAnmelden("auswahl.setzen", async (p, kx) => {
    standPruefen(p.erwarteterStand);
    befehlFrei("Auswählen");
    const objekte =
      p.objekte === "alle"
        ? [...zustand.peek().szene.objekte.values()].filter((x) => x.sichtbar && (!p.arten || (p.arten as readonly string[]).includes(x.art))).map((x) => x.id)
        : await refsAufloesen(p.objekte ?? []);
    const teile = await teileAufloesen(p.teile ?? [], kx);
    befehlFrei("Auswählen");
    standPruefen(p.erwarteterStand);
    const alt = zustand.peek().auswahl;
    const modus = p.modus ?? "ersetzen";
    const weg = new Set(teile.map(teilSchluessel));
    const neu: Auswahl =
      modus === "leeren"
        ? { objekte: [], teile: [] }
        : modus === "hinzu"
          ? { objekte: [...new Set([...alt.objekte, ...objekte])], teile: eindeutigeTeile([...alt.teile, ...teile]) }
          : modus === "weg"
            ? { objekte: alt.objekte.filter((x) => !objekte.includes(x)), teile: alt.teile.filter((t) => !weg.has(teilSchluessel(t))) }
            : { objekte: [...new Set(objekte)], teile: eindeutigeTeile(teile) };
    auswahlUebernehmen(neu, kx);
    return { auswahl: auswahlBild(zustand.peek().auswahl), stand: stand.peek() };
  });

  methodeAnmelden("befehle.liste", (p) => {
    let liste = p.suche ? suchen(p.suche) : alleBefehle();
    if (p.passend) {
      const z = zustand.peek();
      liste = liste.filter((b) => (b.braucht ?? []).every((art) => art === "kante" || art === "flaeche" ? z.auswahl.teile.some((t) => t.art === art) : z.auswahl.objekte.some((id) => z.szene.objekte.get(id)?.art === (art === "region" ? "kurve" : art))));
    }
    if (p.gruppe) liste = liste.filter((b) => b.gruppe === p.gruppe);
    if (p.ids) {
      const ids = new Set(p.ids);
      liste = liste.filter((b) => ids.has(b.id));
    }
    if (p.detail === "schema") {
      // Mit ids: die gewünschten Befehle, die kein Parameter-Schema haben (sie laufen über Antworten), werden genannt –
      // sonst fehlen sie wortlos in der Liste. Zusätzliches Feld, die übrige Antwort bleibt wie sie war.
      const ohneSchema = p.ids ? liste.filter((b) => !b.parameterSchema).map((b) => b.id) : [];
      const mit = liste.filter((b) => b.parameterSchema);
      // anzahl: das Ausgabeschema von formwerk_befehle (BefehleKurz) verlangt sie – ohne sie scheiterte detail „schema“ im MCP
      return { befehle: mit.map((b) => ({ id: b.id, name: b.name, zweck: b.beschreibung, rolle: b.typ, parameter: z.toJSONSchema(b.parameterSchema!, { io: "input", unrepresentable: "any" }) })), anzahl: mit.length, ...(ohneSchema.length && { ohneSchema }) } as never;
    }
    const detail = p.detail ?? "voll";
    const befehle = liste.map((b) => befehlBeschreibung(b, detail === "hilfe" || (detail === "voll" && p.skript !== false)));
    const gefiltert = p.nurFern ? befehle.filter((b) => b.fern && b.art !== "fehlt") : befehle;
    if (detail === "voll") return { befehle: p.max ? gefiltert.slice(0, p.max) : gefiltert };
    return befehleKurz(gefiltert, p, detail) as never;
  });

  // Objekt-Sperre (szene/sperre.ts): Fern-Verlaufswege dürfen keinen Stand herstellen, der Gesperrtes entfernt, bewegt oder
  // entsperrt – das eigene Rückgängig des Nutzers (Strg+Z, Verlaufsleiste) bleibt frei
  const fernVerlaufSperre = (ziel: Szene | undefined) => {
    const f = ziel ? sperreVerletzung(zustand.peek().szene, ziel) : null;
    if (f) throw new FernFehler("verboten", f.message, { stattdessen: SPERRE_STATTDESSEN, gesperrt: [...f.namen] });
  };
  methodeAnmelden("verlauf.lesen", () => ({ ...verlaufBild(), ...verlaufStand.peek() }));
  methodeAnmelden("verlauf.springen", (p) => {
    befehlFrei("verlauf.springen");
    standPruefen(p.erwarteterStand);
    const v = verlaufStand.peek();
    if (v.epoche !== p.epoche) throw new FernFehler("stand_veraltet", "Verlauf geändert – verlauf.lesen erneut aufrufen", { stand: stand.peek(), erwartetEpoche: p.epoche, epoche: v.epoche });
    if (p.index >= v.liste.length) throw new FernFehler("params", "Verlaufsindex außerhalb der Liste");
    fernVerlaufSperre(verlaufEintraege().eintraege[p.index]?.zustand.szene);
    const gesprungen = zurueckspulen(p.index);
    return { ...verlaufBild(), ...verlaufStand.peek(), gesprungen };
  });
  for (const [m, schritt, was] of [
    ["verlauf.rueckgaengig", rueckgaengig, "Rückgängig"],
    ["verlauf.wiederholen", wiederholen, "Wiederholen"],
  ] as const) {
    methodeAnmelden(m, (p, kx) => {
      befehlFrei(was);
      standPruefen(p.erwarteterStand);
      // bis: Stand eines Eintrags (verlauf.liste) bzw. eine Marke – so viele Schritte, bis er der jetzige ist
      let soll = p.schritte ?? 1;
      if (p.bis !== undefined) {
        const { eintraege, aktuell } = verlaufEintraege();
        const ziel = typeof p.bis === "string" ? markeHolen(p.bis)?.anker : eintraege.find((e) => e.stand === p.bis);
        const i = ziel ? eintraege.indexOf(ziel) : -1;
        if (i < 0) throw new FernFehler("nicht_gefunden", `${typeof p.bis === "string" ? `Marke „${p.bis}“` : `Stand ${p.bis}`} liegt nicht (mehr) im Verlauf – verlauf.liste zeigt die Stände`, { was: "marke", ...(typeof p.bis === "string" && { id: p.bis }) });
        soll = m === "verlauf.rueckgaengig" ? aktuell - i : i - aktuell;
        if (soll < 0) throw new FernFehler("params", `${typeof p.bis === "string" ? "Die Marke" : `Stand ${p.bis}`} liegt ${m === "verlauf.rueckgaengig" ? "vor dem jetzigen – verlauf.wiederholen" : "hinter dem jetzigen – verlauf.rueckgaengig"}`, { probleme: [{ pfad: "bis", text: "andere Richtung" }] });
      }
      // Objekt-Sperre: nur bis zum Stand, der keine Sperre aufhebt, kein Gesperrtes entfernt oder bewegt (sonst nichts)
      const { eintraege, aktuell } = verlaufEintraege();
      const zielIndex = Math.max(0, Math.min(eintraege.length - 1, m === "verlauf.rueckgaengig" ? aktuell - soll : aktuell + soll));
      fernVerlaufSperre(eintraege[zielIndex]?.zustand.szene);
      let ausgefuehrt = 0;
      mitHerkunft(fernHerkunft(kx), () => {
        while (ausgefuehrt < soll && schritt()) ausgefuehrt++;
      });
      return { ...verlaufBild(), ausgefuehrt };
    });
  }

  // der Verlauf als Liste (neueste zuerst) mit Quelle, Client, Zeit, Stand und den geänderten Objekten
  methodeAnmelden("verlauf.liste", (p) => {
    const { eintraege, aktuell } = verlaufEintraege();
    const reihe = [...eintraege.keys()].reverse();
    const ab = Math.min(p.ab ?? 0, reihe.length);
    const teil = reihe.slice(ab, ab + (p.max ?? VORGABEN.verlaufMax));
    const schritte = teil.map((i) => {
      const e = eintraege[i]!;
      const d = i > 0 ? unterschied(eintraege[i - 1]!.zustand.szene, e.zustand.szene) : null;
      return {
        index: i,
        name: e.name,
        ...(e.quelle && { quelle: e.quelle }),
        ...(e.client !== undefined && { client: e.client }),
        ...(e.zeit !== undefined && { zeit: new Date(e.zeit).toISOString() }),
        ...(e.stand !== undefined && { stand: e.stand }),
        objekte: d ? [...d.neu, ...d.geaendert, ...d.entfernt].slice(0, 5) : [],
        ...(e.teil?.length && { teile: e.teil.length }),
        ...(e.nurAuswahl && { nurAuswahl: true as const }),
      };
    });
    const mehr = ab + teil.length < reihe.length;
    return { schritte, aktuell, anzahl: eintraege.length, kannZurueck: kannZurueck.peek(), kannVor: kannVor.peek(), stand: stand.peek(), ...(mehr && { mehr: true as const, weiter: { ab: ab + teil.length } }) };
  });

  // Marke – hält die jetzige Stelle fest (verfällt nach 10 min); kostet nichts, Momentaufnahmen sind unveränderlich
  methodeAnmelden("verlauf.marke", (p) => ({ marke: markeSetzen({ ...(p.name !== undefined && { name: p.name }), dauerMs: VORGABEN.markeMs }).id, stand: stand.peek() }));

  methodeAnmelden("verlauf.zuruecksetzen", (p, kx) => {
    befehlFrei("Zurücksetzen");
    const m = markeHolen(p.marke);
    if (!m) throw new FernFehler("nicht_gefunden", `Marke „${p.marke}“ gibt es nicht (mehr) – Marken verfallen nach 10 min und mit dem Projektwechsel`, { was: "marke", id: p.marke });
    const r = zurueckZurMarke(m, kx, p.auchNutzer === true);
    if (!r.ok) throw new FernFehler("verboten", `Nicht zurückgesetzt: ${r.grund}`, { stattdessen: "Den Nutzer fragen – auchNutzer: true nur auf seinen ausdrücklichen Wunsch", ...(r.schritte.length && { schritte: r.schritte }) });
    return { ...verlaufBild(), zurueckgesetzt: true as const };
  });

  // Long-Poll auf Ereignisse (lesend, frei)
  methodeAnmelden("ereignisse.warten", (p, kx) => ereignisseWarten(p, kx.signal));

  methodeAnmelden("projekt.neu", (p, kx) => {
    befehlFrei("Neues Projekt");
    ungespeichertPruefen(p.verwerfen);
    mitHerkunft(fernHerkunft(kx), projektNeu);
    return { projekt: projektBild(), stand: stand.peek() };
  });

  // zuletzt geöffnete Projekte (≤ 10, neueste zuerst)
  methodeAnmelden("projekt.zuletzt", (p) => ({
    projekte: zuletztListe
      .peek()
      .slice(0, p.max ?? 10)
      .map((e) => ({ pfad: e.pfad, name: e.name ?? projektNameAus(e.pfad), zeit: e.zeit ?? "" })),
  }));

  // die Autosave-Sicherung des Startfensters zurückholen (oder mit verwerfen: true verwerfen). Die Entscheidung im
  // Hauptprozess wird abgewartet: danach ist die nächste wartende schon angeboten (ein gleich folgender Aufruf findet
  // sie), und scheitert sie, kommt das als Fehler zurück – die Sicherung wartet dann weiter (außer sie ist nicht mehr
  // vorhanden). Wiederhergestellt ist der Stand dann trotzdem – und gesichert (app/projekt.ts wiederhergestelltSichern).
  const entscheiden = async (wahl: "wiederherstellen" | "verwerfen", f: () => Promise<unknown>) => {
    try {
      await f();
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      throw new FernFehler("befehl_fehler", wahl === "verwerfen" ? text : `Wiederhergestellt (noch nicht gespeichert), aber: ${text}`, { text, ...(wahl === "wiederherstellen" && { wiederhergestellt: true }) });
    }
  };
  methodeAnmelden("projekt.wiederherstellen", async (p, kx) => {
    befehlFrei("Wiederherstellen");
    const w = wiederherstellung.peek();
    if (!w) throw new FernFehler("nicht_gefunden", "Keine Sicherung zum Wiederherstellen – die letzte Sitzung endete sauber", { was: "sicherung" });
    // Nacheinander mit den Entscheidungen im Startfenster (app/projekt.ts nachEntscheidungen), vom Prüfen bis zur
    // Antwort des Hauptprozesses: entschieden wird über genau die Sicherung, die beim Aufruf angeboten war – ist über
    // sie inzwischen entschieden, ist das ein Fehler, nie eine andere Sicherung
    return nachEntscheidungen(async () => {
      const giltNoch = () => {
        if (wiederherstellung.peek() !== w) throw new FernFehler("nicht_gefunden", `Die Sicherung „${w.info.name}“ ist nicht mehr vorhanden – über sie ist inzwischen entschieden`, { was: "sicherung" });
      };
      // Die Kette kann gewartet haben (eine Entscheidung im Startfenster mit offener Nachfrage): erst jetzt wird
      // entschieden – nicht, wenn der Aufruf inzwischen abgebrochen ist oder ein Befehl läuft
      abbruchPruefen(kx);
      befehlFrei("Wiederherstellen");
      giltNoch();
      if (p.verwerfen === true) {
        await entscheiden("verwerfen", () => wiederherstellungErledigen(w, "verwerfen"));
        return { wiederhergestellt: false, verworfen: true as const, projekt: projektBild(), objekte: zustand.peek().szene.objekte.size, stand: stand.peek() };
      }
      const offen = () => {
        if (ungespeichert()) throw new FernFehler("ungespeichert", `„${projektName.peek()}“ hat ungespeicherte Änderungen – erst speichern (oder neu mit verwerfen), dann wiederherstellen`, { projekt: projektName.peek() });
      };
      offen();
      await kernNoetig(kx);
      let szene: Szene;
      try {
        szene = await projektLesen(w.daten);
      } catch (e) {
        if (e instanceof KernFehler) throw e;
        throw new FernFehler("befehl_fehler", `Die Sicherung lässt sich nicht lesen: ${e instanceof Error ? e.message : String(e)}`, { text: e instanceof Error ? e.message : String(e) });
      }
      abbruchPruefen(kx);
      befehlFrei("Wiederherstellen");
      offen();
      giltNoch();
      mitHerkunft(fernHerkunft(kx), () => laden(alsZustand(szene)));
      projektPfad.value = w.info.pfad;
      projektName.value = w.info.name;
      gespeicherterZustand.value = null;
      // Im Hauptprozess wird die Sicherung zum Autosave dieser Sitzung, dann geht das Angebot (app/projekt.ts, electron/sitzung.cjs)
      await entscheiden("wiederherstellen", () => wiederhergestelltSichern(w));
      meldungAufnehmen("info", "fern", `Wiederhergestellt: ${w.info.name} – ${szene.objekte.size} Objekte, noch nicht gespeichert`);
      return { wiederhergestellt: true, projekt: projektBild(), objekte: szene.objekte.size, stand: stand.peek() };
    });
  });

  // Methoden anderer Module: Namen auflösen, kurze Ausgabe (verteiler.ts bearbeitungAnmelden)
  const holen = (id: string) => zustand.peek().szene.objekte.get(id);
  bearbeitungAnmelden("erzeuger.setzen", {
    vor: (p: Params<"erzeuger.setzen">) => ({ ...p, id: objektId(p.id) }),
    nach: (r: Parameters<typeof erzeugerAusgabe>[0], p: Params<"erzeuger.setzen">) => erzeugerAusgabe(r, p.ausgabe, holen),
    // Probelauf – rechnen, kurz berichten, zurücksetzen
    um: (lauf: () => Promise<unknown>, p: Params<"erzeuger.setzen">, kx: FernKontext) => (p.pruefen === true ? probelauf(kx, lauf) : lauf()),
  });
  bearbeitungAnmelden("_intern.dateiImport", {
    nach: (r: Parameters<typeof importAusgabe>[0], p: { params?: Params<"datei.importieren"> }) => importAusgabe(r, p.params?.ausgabe, holen),
  });

  methodeAnmelden("meldungen.lesen", (p) => {
    const seit = p.seit ?? 0;
    // filter: fehler (Art), fern bzw. kern (Quelle)
    const passt = (m: Meldung) => (p.filter === undefined ? true : p.filter === "fehler" ? m.art === "fehler" : m.quelle === p.filter);
    const neuere = meldungen.filter((m) => m.nr > seit && passt(m));
    return { meldungen: neuere.slice(-(p.max ?? VORGABEN.meldungenMax)), letzte: meldungNr };
  });

  // ── Kleber ⇄ Oberfläche ─────────────────────────────────────────────────────────────────────────────
  const intern = (roh: unknown): Record<string, unknown> => {
    if (!roh || typeof roh !== "object" || Array.isArray(roh)) throw new FernFehler("params", "Interne Nachricht ohne Params-Objekt");
    return roh as Record<string, unknown>;
  };

  internAnmelden("_intern.status", false, async (): Promise<OberflaechenStatus> => ({
    oberflaeche: 2,
    bereit: kernBereit.peek(),
    kern: kernBereit.peek() ? await kernBild() : null,
    projekt: projektBild(),
    befehl: befehlLaufBild(),
    stand: stand.peek(),
    fernOffen: fernOffenBild(),
    live: liveLesen(),
  }));
  // app.beenden fragt vorher hier: Stopp → gestoppt, Pause → warten (LIVE_NUR_FREIGABE im Verteiler); sonst nichts
  internAnmelden("_intern.beendenFreigabe", false, async () => ({}));

  internAnmelden("_intern.pruefen", false, async (roh) => {
    const { methode, params } = intern(roh);
    if (!istMethode(methode)) throw new FernFehler("methode_unbekannt", `Unbekannte Methode ${String(methode)}`);
    paramsGeprueft(methode, params);
    return {};
  });

  internAnmelden("_intern.projektLaden", true, async (roh, kx) => {
    const r = intern(roh);
    const p = paramsGeprueft("projekt.oeffnen", r.params);
    if (!(r.daten instanceof Uint8Array)) throw new FernFehler("params", "Projektdaten fehlen");
    befehlFrei("Öffnen");
    ungespeichertPruefen(p.verwerfen);
    await kernNoetig(kx);
    let szene;
    try {
      szene = await projektLesen(r.daten);
    } catch (e) {
      if (e instanceof KernFehler) throw e; // → kern_fehler mit dem Kern-Code
      throw new FernFehler("befehl_fehler", `${p.pfad} lässt sich nicht öffnen: ${e instanceof Error ? e.message : String(e)}`, { text: e instanceof Error ? e.message : String(e) });
    }
    // Während des Ladens kann der Nutzer etwas begonnen haben – laden() bräche das still ab
    abbruchPruefen(kx);
    befehlFrei("Öffnen");
    ungespeichertPruefen(p.verwerfen);
    mitHerkunft(fernHerkunft(kx), () => laden(alsZustand(szene)));
    // Erst jetzt ist das Öffnen fest: die Meldung der Migration (0.8-Projekt → Format 3) steht in den Meldungen
    const text = projektMeldung(szene);
    if (text) meldungAufnehmen("info", "fern", text);
    projektPfad.value = p.pfad;
    projektName.value = projektNameAus(p.pfad);
    gespeicherterZustand.value = zustand.peek();
    o.nachLaden?.();
    return { projekt: projektBild(), objekte: szene.objekte.size, stand: stand.peek() };
  });

  internAnmelden("_intern.projektDaten", false, async (roh, kx) => {
    paramsGeprueft("projekt.speichern", intern(roh).params); // den Pfad hat der Transport schon geprüft
    await kernNoetig(kx);
    // Der Stand, der geschrieben wird, und alles, was zu seinem Projekt gehört (Generation, Pfad, Name, Hinweis), in
    // EINEM Zug vor dem Warten festhalten: öffnet der Nutzer während des Serialisierens ein anderes Projekt, gehen
    // trotzdem die Bytes von A mit dem Pfad von A an den Hauptprozess – nie unter den Pfad von B
    const z = zustand.peek();
    const marke = stand.peek();
    const ziel = { generation: projektGeneration(), name: projektName.peek(), pfad: projektPfad.peek(), neuer: neuereVersion.peek()?.text ?? null };
    const daten = await projektSchreiben(z);
    // Maße ohne Bezug stehen nicht in der Datei (projektSchreiben) – die Zahl der Objekte nennt, was geschrieben wird
    zumSpeichern = { marke, zustand: z, ohneBezug: ohneBezugText(daten), generation: ziel.generation };
    // neuer: das Projekt stammt aus einer neueren Formwerk-Version – der Hauptprozess ersetzt die eigene Datei dann nur
    // mit ausdrücklichem ueberschreiben:true (electron/fernsteuerung.cjs)
    return { daten, name: ziel.name, pfad: ziel.pfad, objekte: z.szene.objekte.size - ohneBezugVon(daten).length, marke, sicherungen: speicherOptionen.sicherungen, neuer: ziel.neuer };
  });

  internAnmelden("_intern.projektGespeichert", false, async (roh) => {
    const { pfad, marke, warnung } = intern(roh);
    if (typeof pfad !== "string" || !pfad || typeof marke !== "number") throw new FernFehler("params", "projektGespeichert braucht pfad und marke");
    const auftrag = zumSpeichern?.marke === marke ? zumSpeichern : null;
    zumSpeichern = null;
    // Nur, wenn noch dasselbe Projekt geladen ist: hat der Nutzer während des Schreibens ein anderes geöffnet (Neu,
    // Zuletzt, Wiederherstellen), gehören Pfad, Name und Hinweis zu diesem und bleiben – sonst bekäme es den Pfad der
    // eben geschriebenen Datei, und das nächste Speichern ersetzte sie ohne Rückfrage. Die Datei liegt trotzdem da.
    if (auftrag && auftrag.generation === projektGeneration()) {
      projektPfad.value = pfad;
      projektName.value = projektNameAus(pfad);
      neuereVersion.value = null; // die Datei stammt jetzt von dieser Version
      // Gespeichert ist der Zustand beim Schreiben – was seitdem dazukam, bleibt ungespeichert
      gespeicherterZustand.value = auftrag.zustand;
    }
    const ohneBezug = auftrag?.ohneBezug ?? null;
    meldungAufnehmen("info", "fern", `Gespeichert: ${pfad}`);
    // wie Speichern von Hand: in die Meldungszeile (und damit ins Meldungs-Log, das die Fernsteuerung liest) – auch
    // eine Sicherungskopie der bisherigen Datei, die sich nicht anlegen ließ (warnung vom Hauptprozess)
    const warnungen = [ohneBezug, typeof warnung === "string" && warnung ? warnung : null].filter(Boolean).join(" · ");
    if (warnungen) meldung.value = { text: warnungen, art: "warnung" };
    return { projekt: projektBild() };
  });

  internAnmelden("_intern.exportDaten", false, async (roh, kx) => {
    const p = paramsGeprueft("export.datei", intern(roh).params);
    // Die Feinheit (normal/fein/sehr fein) kommt später in den Export – bis dahin ehrlich ablehnen; die Fähigkeit
    // „export.datei.feinheit“ meldet erst die App, die sie kann
    if (p.feinheit !== undefined) throw new FernFehler("nicht_gebaut", "Die Export-Feinheit kommt mit dem neuen Export – ohne feinheit exportieren (Vernetzung wie bisher)", { id: "export.feinheit" });
    const format = p.format ?? FORMAT_VON_ENDUNG[endungVon(p.pfad)];
    const teile = p.ids?.map((ref) => {
      const x = objektRef(ref);
      if (!["koerper", "netz", "kurve", "flaeche", "ebene", "instanz"].includes(x.art)) throw new FernFehler("nicht_gefunden", `„${x.name}“ (${x.id}) lässt sich nicht exportieren – Körper, Netzkörper, Instanzen, Kurven oder Ebenen`, { was: "objekt", id: x.id });
      return x;
    });
    await kernNoetig(kx);
    const szene = zustand.peek().szene;
    const exportZiele = (artErlaubt: (o: SzObjekt) => boolean): readonly string[] | undefined => {
      if (teile) return teile.map((t) => t.id);
      const z = zustand.peek();
      if (p.umfang === "auswahl") return z.auswahl.objekte;
      if (p.umfang === "alle") return [...szene.objekte.keys()];
      if (p.umfang === "sichtbar") return undefined;
      const gew = z.auswahl.objekte.filter((id) => {
        const o = szene.objekte.get(id);
        return o ? artErlaubt(o) : false;
      });
      return gew.length ? gew : undefined;
    };
    // 1.4 Voll-CAD: 2D-Zeichnungsblatt (PDF immer; SVG/DXF wenn zeichnung-Optionen übergeben)
    if (format === "pdf" || ((format === "svg" || format === "dxf") && p.zeichnung !== undefined)) {
      const ziele = exportZiele((o) => o.art === "koerper" || o.art === "instanz");
      const erg = await zeichnungErstellen(k(), szene, { ...p.zeichnung, ziele, signal: kx.signal }).catch((f: unknown) => {
        if (f instanceof Error && (f as { code?: string }).code === "ungueltige_eingabe") throw new FernFehler("nicht_gefunden", f.message, { was: "objekt" });
        throw f;
      });
      const daten = format === "pdf" ? erg.pdf : new TextEncoder().encode(format === "svg" ? erg.svg : erg.dxf);
      const liste = (ziele?.length ? ziele.map((id) => szene.objekte.get(id)).filter((x): x is SzObjekt => !!x) : [...szene.objekte.values()].filter((x) => x.sichtbar)).filter((x) => x.art === "koerper" || x.art === "instanz");
      const koerper = liste.map((x) => x.id);
      const objekte = liste.map((x) => ({ id: x.id, name: x.name }));
      const hinweise = [`Zeichnung ${erg.blattMm[0]}×${erg.blattMm[1]} mm, Maßstab ${erg.massstabText}, ${erg.ansichten} Ansicht(en)${erg.hatSchnitt ? " inkl. Schnitt A–A" : ""}`];
      return { daten, format, koerper, flach: false, hinweise, objekte };
    }
    // 1.4 Voll-CAD: Stückliste / BOM als CSV oder Markdown
    if (format === "csv" || format === "md") {
      const ziele = exportZiele((o) => o.art === "koerper" || o.art === "netz" || o.art === "instanz");
      const bericht = await stuecklisteBerechnen(k(), szene, ziele, kx.signal);
      if (bericht.teileGesamt === 0) throw new FernFehler("nicht_gefunden", "Keine sichtbaren Körper, Netzkörper oder Instanzen für die Stückliste", { was: "objekt" });
      const text = format === "csv" ? stuecklisteCsv(bericht) : stuecklisteMarkdown(bericht);
      const daten = new TextEncoder().encode(text);
      const liste = (ziele?.length ? ziele.map((id) => szene.objekte.get(id)).filter((x): x is SzObjekt => !!x) : [...szene.objekte.values()].filter((x) => x.sichtbar)).filter((x) => x.art === "koerper" || x.art === "netz" || x.art === "instanz");
      const koerper = liste.map((x) => x.id);
      const objekte = liste.map((x) => ({ id: x.id, name: x.name }));
      const hinweise = [`Stückliste: ${bericht.positionen.length} Position(en), ${bericht.teileGesamt} Teil(e)`];
      return { daten, format, koerper, flach: false, hinweise, objekte };
    }
    // Ohne ids wie die Oberfläche (umfang; Standard: Auswahl, sonst alle sichtbaren im Export – Körper UND Netzkörper,
    // Inlays nur gewählt); mit ids genau diese – starre Einheiten kommen dazu. flach: je Einheit flach gelegt
    // (bisher „Druckstellung“), sonst Szenenlage; feinheit: Vernetzung der Netzformate (Vorgabe fein). jeObjekt: je Einheit eine Datei (der Kleber legt sie neben pfad).
    const e = await exportErstellen(format, teile ?? null, { signal: kx.signal, flach: p.flach === true, ...(p.feinheit !== undefined && { feinheit: p.feinheit === "sehr fein" ? ("sehrFein" as const) : p.feinheit }), einheit: p.einheit, ...(p.umfang && { umfang: p.umfang }), ...(p.jeObjekt && { jeObjekt: true }) }).catch((f: unknown) => {
      // nichts da bzw. nur Inlays sichtbar (der allgemeine Export lässt sie weg) – wie „kein Körper“ melden
      if (f instanceof Error && (f as { code?: string }).code === "ungueltige_eingabe") {
        // sichtbare Teile ohne „Im Export“ (Bezugsteile einer importierten Baugruppe) sind der häufigste Grund
        const aus = [...zustand.peek().szene.objekte.values()].filter((o) => (o.art === "koerper" || o.art === "netz") && o.sichtbar && o.druckbar === false).length;
        const grund = aus ? `${aus} sichtbare${aus === 1 ? "s Teil hat" : " Teile haben"} „Im Export“ aus – formwerk_objekt {ids, imExport: true} oder ids angeben` : "ids angeben (Inlays nur mit ids)";
        throw new FernFehler("nicht_gefunden", `${f.message} – ${grund}`, { was: "objekt" });
      }
      throw f;
    });
    const objekte = e.koerper.map((id) => ({ id, name: szene.objekte.get(id)?.name ?? id }));
    return { daten: e.daten, format, koerper: e.koerper, flach: e.flach, hinweise: e.hinweise, objekte, ...(p.jeObjekt && e.dateien.length > 1 && { dateien: e.dateien.map((d) => ({ name: d.name, daten: d.daten })) }) };
  });

  // Objekte eines Projekts samt Erzeugern als EIN Schritt einfügen – neue Ids bei Kollision
  internAnmelden("_intern.projektEinfuegen", true, async (roh, kx) => {
    const r = intern(roh);
    const p = paramsGeprueft("projekt.einfuegen", r.params);
    if (!(r.daten instanceof Uint8Array)) throw new FernFehler("params", "Projektdaten fehlen");
    standPruefen(p.erwarteterStand);
    befehlFrei("Einfügen");
    await kernNoetig(kx);
    let quelle: Szene;
    try {
      quelle = await projektLesen(r.daten, { verlauf: false });
    } catch (e) {
      if (e instanceof KernFehler) throw e;
      throw new FernFehler("befehl_fehler", `${p.pfad} lässt sich nicht einfügen: ${e instanceof Error ? e.message : String(e)}`, { text: e instanceof Error ? e.message : String(e) });
    }
    // ab hier synchron bis zum Übernehmen (die gelesenen Handles hält danach der Verlauf)
    abbruchPruefen(kx);
    befehlFrei("Einfügen");
    standPruefen(p.erwarteterStand);
    const z = zustand.peek();
    const ein = szenenEinfuegen(z.szene, quelle);
    const name = `Einfügen: ${projektNameAus(p.pfad)}`;
    mitHerkunft(fernHerkunft(kx), () => uebernehmen(name, { szene: ein.szene, auswahl: { objekte: ein.neu, teile: [] } }));
    const szene = zustand.peek().szene;
    const da = ein.neu.filter((id) => szene.objekte.has(id));
    if (p.ausgabe === undefined || p.ausgabe === "voll") return { pfad: p.pfad, neu: da, objekte: da.map((id) => objektBild(szene.objekte.get(id)!)), umbenannt: ein.umbenannt, warnungen: ein.warnungen, stand: stand.peek() };
    return {
      ok: true,
      befehl: "projekt.einfuegen",
      status: "fertig",
      schritt: name,
      pfad: p.pfad,
      stand: stand.peek(),
      neu: p.ausgabe === "ids" ? da : await objekteKurz(da.map((id) => szene.objekte.get(id)!)),
      geaendert: [],
      entfernt: [],
      ...(ein.warnungen.length && { warnungen: ein.warnungen }),
    } as never;
  });
}
