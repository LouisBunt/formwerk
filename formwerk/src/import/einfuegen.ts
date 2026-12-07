import { flachDrehung, netzAuflage } from "./flach.ts";
import { transformieren as netzTransformieren } from "../netz/netz.ts";
// Gelesenes einfügen: Einheit/Maßstab/Achse anwenden, ablegen, je Datei EIN Verlaufsschritt. Körper (Kern):
// Maßstab und Achse über „einbacken“, je Solid ein Körper als starre Einheit. Netze: in mm/Z oben umgerechnet, über die
// Netz-API (netzVorbereiten → exakt verschweißt, Bericht) je Teil ein Netzkörper oder alle in einem. Kurven: je
// Linie/Bogen/Kreis/Polylinie/Spline eine Kurve des Kerns auf der gewählten Ebene, als Gruppe. Bilder: Referenzbild
// (Überlagerung, kein Szene-Objekt) oder später ins Bild-Relief (ablauf.ts).

import type { Kontext } from "../befehle/rahmen.ts";
import type { Box } from "../daten/ablage.ts";
import { huelle } from "../daten/ablage.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import type { Handle, Info, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { maengelMeldung, netzObjekt, netzVorbereiten } from "../netz/objekte.ts";
import { hautSetzen, hautTransformieren, hautVerschweissen } from "../netz/haut.ts";
import type { NetzBericht } from "../netz/typen.ts";
import { mitObjekt, neueId, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { eckenTreu, gemeinsameHuelle } from "../werkzeuge/masse.ts";
import { EINS, matMal, verschiebung, anwenden, invers, einheit, richtungAnwenden, plus, minus } from "../werkzeuge/mathe.ts";
import { sicherFreigeben } from "../werkzeuge/werkzeugbau.ts";
import { ablageVersatz, fehler, importName, importNamen, r6, zahl } from "./hilfen.ts";
import { aufEbene, EBENEN, type EbenenWahl, type Kurve2D, kurvenBox, type P2 } from "./kurven.ts";
import type { Gelesen } from "./lesen.ts";
import { boxVereinen, dreieckAnzahl, type NetzTeil, teilBox, umrechnen, zusammenfassen } from "./netzteile.ts";
import { faktor, type ImportOptionen } from "./optionen.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter: ein Netz aus STL, OBJ, 3MF, PLY, glTF … ist ein
// „Netzkörper“, und der Kern rechnet. „Geführt“ sagt „STL-Teil“ und „Formwerk“ (befehle/fassung.ts). Die
// Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  gegensinnig: tr("innere Doppelflächen (gegensinnige Duplikate) – Netz reparieren entfernt sie"),
  aufbereiten: (name: string, i: number, n: number) => tr`„${name}“: Netz ${i} von ${n} aufbereiten …`,
  importiert: (n: number) => (n === 1 ? tr("1 Netzkörper") : tr`${n} Netzkörper`),
  alleAbgelehnt: (name: string, n: number) => tr`„${name}“: der Kern lehnte alle ${n} Kurven ab`,
  abgelehnt: (n: number) => tr`${n} Kurven vom Kern abgelehnt (entartet)`,
} as const;

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
type Kurve = Extract<SzObjekt, { art: "kurve" }>;

export const MAX_KURVEN = 20_000;

export interface ImportKoerper {
  id: string;
  name: string;
  min?: Vec3; max?: Vec3; lageHinweis?: string;
  volumen: number; // mm³
}
export interface ImportObjekt {
  id: string;
  name: string;
  art: "koerper" | "netz" | "kurve" | "referenzbild";
  min?: Vec3; max?: Vec3; lageHinweis?: string;
}
export interface Eingefuegt {
  koerper: ImportKoerper[]; // Körper und Netzkörper mit Volumen
  objekte: ImportObjekt[];
  text: string; // Kurzbericht für die Meldung
  warnungen: string[];
  zeichnen: { id: string; handle: Handle }[]; // Körper für „nicht darstellbar“ (nachZeichnen)
}

const lageHinweis = (n: Vec3 | null | undefined) => {
  if (!n) return undefined;
  const achse = n.map(Math.abs).findIndex((v) => v > 0.999999);
  return tr`flachste stabile Lage: ${achse >= 0 ? `achse = ${"xyz"[achse]}` : `normale = [${n.map(r6).join(",")}]`}`;
};

// Achsenmatrix (spaltenweise): Y oben → Z oben ist (x, y, z) ↦ (x, −z, y); dazu der Faktor
export function achsMatrix(f: number, achse: "z" | "y" | "flach"): Matrix4 {
  return achse === "y" ? [f, 0, 0, 0, 0, 0, f, 0, 0, -f, 0, 0, 0, 0, 0, 1] : [f, 0, 0, 0, 0, f, 0, 0, 0, 0, f, 0, 0, 0, 0, 1];
}
// Box unter der Achsenmatrix (Faktor > 0)
export function boxUmrechnen(b: Box, f: number, achse: "z" | "y" | "flach"): Box {
  if (achse !== "y") return { min: [b.min[0] * f, b.min[1] * f, b.min[2] * f], max: [b.max[0] * f, b.max[1] * f, b.max[2] * f] };
  return { min: [b.min[0] * f, -b.max[2] * f, b.min[1] * f], max: [b.max[0] * f, -b.min[2] * f, b.max[1] * f] };
}

const bild3 = (b: Box) => [0, 1, 2].map((a) => b.max[a] - b.min[a]) as Vec3;

// Ergebnis-Hülle für den Dialog („ergibt 120 × 80 × 30 mm“) – ohne etwas anzulegen
export function vorschauMasse(g: Gelesen, o: ImportOptionen): { masse: number[]; text: string } | null {
  const f = faktor(o, g.art === "netz" || g.art === "kurven" ? g.mmJeEinheit : null);
  const mm = (w: number[]) => w.map((x) => zahl(x, x < 10 ? 2 : 1)).join(" × ") + " mm";
  switch (g.art) {
    case "koerper": {
      const b = boxUmrechnen(huelle(g.teile.map((t) => (t.lage ? boxUnter(t.info, t.lage) : t.info))), f, o.achse);
      const m = bild3(b);
      // Schräg liegende Instanzen einer Baugruppe: ohne Kern nur die Obergrenze (gedrehte Ecken der lokalen Hülle)
      const ungenau = g.teile.some((t) => t.lage && !eckenTreu(t.lage));
      return { masse: m, text: `${ungenau ? tr("höchstens ") : ""}${mm(m)}` };
    }
    case "netz": {
      const b = boxVereinen(g.teile.map(teilBox));
      if (!b) return null;
      const m = bild3(boxUmrechnen(b, f, o.achse));
      return { masse: m, text: mm(m) };
    }
    case "kurven": {
      const b = kurvenBox(g.kurven);
      if (!b) return null;
      const m = [(b.max[0] - b.min[0]) * f, (b.max[1] - b.min[1]) * f];
      return { masse: m, text: mm(m) };
    }
    case "bild": {
      const [w, h] = bildMasse(g.kopf, o);
      return { masse: [w, h], text: mm([w, h]) };
    }
  }
}

// Breite × Höhe eines Referenzbilds in mm: gewählte Breite, sonst aus der DPI der Datei, sonst 100 mm breit
export function bildMasse(kopf: { breite: number; hoehe: number; pxJeMm: number | null }, o: Pick<ImportOptionen, "bildBreite" | "massstab">): [number, number] {
  const breite = (o.bildBreite > 0 ? o.bildBreite : kopf.pxJeMm ? kopf.breite / kopf.pxJeMm : 100) * (o.bildBreite > 0 ? 1 : o.massstab);
  return [breite, (breite * kopf.hoehe) / kopf.breite];
}

interface Umfeld {
  k: Pick<Kontext, "kern" | "zustand" | "uebernehmen" | "belegen" | "freigeben" | "signal">;
  name: string; // Dateiname
  szene: Box | null; // Hülle der Szene vor dem Einfügen
  info: (h: Handle) => Promise<Info>;
  weiter: () => void;
  fortschritt: (text: string, sofort?: boolean) => void;
}

function belegteNamen(z: Zustand) {
  return [...z.szene.objekte.values()].map((o) => o.name);
}

// ── Körper ────────────────────────────────────────────────────────────────────────────────────────────────
// Welt-Hülle einer lokalen Box unter einer Matrix (die acht Ecken)
function boxUnter(b: { min: Vec3; max: Vec3 }, m: Matrix4): Box {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) {
    const w = anwenden(m, [x, y, z]);
    for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], w[a])), (max[a] = Math.max(max[a], w[a]));
  }
  return { min, max };
}

// Genaue Hüllen der Teile in ihrer Lage (vor der Ablage). Instanzen einer Baugruppe teilen das Handle der ersten und
// tragen eine eigene Lage – die gedrehten Ecken der lokalen Hülle sind dann nur eine Obergrenze (ein liegender,
// gerollter Zylinder r 10 wäre ±14,1 statt ±10 breit): die Baugruppe schwebte über dem Bett und die gemeldeten min/max
// stimmten nicht. Genau (einbacken + info) wird nur gerechnet, was die Gruppen-Hülle bestimmen kann (gemeinsameHuelle)
// – und für die Meldung je Körper höchstens GENAU_MEHR weitere; der Rest bleibt null (min/max werden dann nicht
// gemeldet statt falsch). Instanzen mit demselben Handle und derselben Drehung (60 gleich liegende Räder) teilen eine
// Rechnung: die genaue Hülle hängt nur am Drehanteil, die Verschiebung kommt dazu.
const GENAU_MEHR = 48;
async function teilHuellen(u: Umfeld, teile: readonly { handle: Handle; info: Info; lage?: Matrix4 }[]): Promise<{ gruppe: Box; exakt: (Box | null)[] }> {
  const ueber = teile.map((t) => boxUnter(t.info, t.lage ?? EINS));
  const exakt: (Box | null)[] = teile.map((t, i) => (!t.lage || eckenTreu(t.lage) ? ueber[i] : null));
  if (!teile.length) return { gruppe: huelle([]), exakt };
  // Hülle ohne Verschiebung je Handle und Drehanteil (auf 1e-9 gerundet – verfehlt höchstens den Treffer)
  const gemerkt = new Map<string, Box>();
  const schluessel = (i: number) => `${teile[i].handle}|${[0, 1, 2, 4, 5, 6, 8, 9, 10].map((n) => Math.round(teile[i].lage![n] * 1e9)).join(",")}`;
  const ort = (i: number): Vec3 => [teile[i].lage![12], teile[i].lage![13], teile[i].lage![14]];
  const ausGemerkt = (i: number): boolean => {
    const b = gemerkt.get(schluessel(i));
    if (b) exakt[i] = { min: plus(b.min, ort(i)), max: plus(b.max, ort(i)) };
    return !!b;
  };
  let gerechnet = 0;
  const genau = async (i: number) => {
    if (ausGemerkt(i)) return;
    u.fortschritt(tr`„${u.name}“: Hüllen gedrehter Teile messen (${++gerechnet}) …`);
    const h = (await u.k.kern.anfrage("einbacken", { handle: teile[i].handle, matrix: teile[i].lage! }, { signal: u.k.signal })).handle;
    u.k.belegen(h);
    try {
      const info = await u.k.kern.anfrage("info", { handle: h }, { signal: u.k.signal });
      exakt[i] = { min: info.min, max: info.max };
      gemerkt.set(schluessel(i), { min: minus(info.min, ort(i)), max: minus(info.max, ort(i)) });
    } finally {
      u.k.freigeben(h);
      await sicherFreigeben(u.k.kern, [h]).catch(() => []);
    }
  };
  let gruppe: Box | null = null;
  while (!gruppe) {
    const r = gemeinsameHuelle(teile.map((_, i) => (exakt[i] ? { exakt: exakt[i]! } : { ueber: ueber[i] })));
    if ("huelle" in r) gruppe = r.huelle;
    else for (const i of r.fehlt) await genau(i);
    u.weiter();
  }
  // Für die Meldung: was schon gerechnet ist, kostet nichts; darüber hinaus höchstens GENAU_MEHR Kern-Rechnungen
  const vorher = gerechnet;
  for (let i = 0; i < teile.length; i++) if (!exakt[i] && !ausGemerkt(i) && gerechnet - vorher < GENAU_MEHR) await genau(i);
  return { gruppe, exakt };
}

export async function koerperEinfuegen(u: Umfeld, g: Extract<Gelesen, { art: "koerper" }>, o: ImportOptionen): Promise<Eingefuegt> {
  const f = faktor(o, null);
  let teile = g.teile;
  const auflage = teile.flatMap((t) => t.info.flaechen).filter((f) => f.typ === "eben" && f.ebene).sort((a,b) => b.flaeche-a.flaeche)[0];
  if (f !== 1 || o.achse === "y" || o.achse === "flach") {
    const m = o.achse === "flach" && auflage?.ebene ? matMal(achsMatrix(f,"z"),flachDrehung(auflage.ebene.normale)) : achsMatrix(f, o.achse);
    // Gemeinsame Geometrie (Baugruppe, 1.1) einmal einbacken; die Lage der Instanzen geht mit: m · L · m⁻¹
    const neu = new Map<Handle, { handle: Handle; info: Info }>();
    const einzeln = [...new Set(teile.map((t) => t.handle))];
    for (const [i, h0] of einzeln.entries()) {
      u.fortschritt(tr`„${u.name}“: Körper ${i + 1} von ${einzeln.length} umrechnen …`);
      const h = (await u.k.kern.anfrage("einbacken", { handle: h0, matrix: m }, { signal: u.k.signal })).handle;
      u.k.belegen(h);
      neu.set(h0, { handle: h, info: await u.info(h) });
    }
    u.weiter();
    const mInv = invers(m);
    teile = teile.map((t) => ({ ...t, ...neu.get(t.handle)!, ...(t.lage && { lage: matMal(matMal(m, t.lage), mInv) }) }));
  }
  const warnungen: string[] = [];
  const ungueltig = new Set(teile.filter((t) => !t.info.gueltig).map((t) => t.handle)).size;
  if (ungueltig) warnungen.push(tr`${ungueltig} Körper laut Prüfung fehlerhaft – vor dem Export prüfen`);
  // Der Import ist eine starre Einheit (Baugruppe bleibt, wie sie war)
  const { gruppe, exakt } = await teilHuellen(u, teile);
  const versatz = ablageVersatz(gruppe, u.szene, { ablage: o.ablage, aufsBett: o.aufsBett, abstand: STARTWERTE.ablage.abstand });
  const ablage = verschiebung(versatz);
  const z = u.k.zustand();
  const belegt = belegteNamen(z);
  const datei = importName(u.name);
  // Namen: aus der Baugruppe (gleiche Namen durchnummeriert), sonst „Datei 1 … n“
  const mitNamen = teile.some((t) => t.name);
  const namen = mitNamen ? baugruppenNamen(belegt, teile.map((t) => t.name || datei)) : importNamen(belegt, datei, teile.length);
  // Gruppen je Baugruppen-Instanz (Schlüssel aus baugruppe.ts), zugeklappt; die oberste trägt den Pfad
  let szene = z.szene;
  const gruppen = new Map<string, string>(); // Knoten → Gruppen-Id
  const neueGruppen: { id: string; name: string; eltern?: string; offen: boolean }[] = [];
  for (const t of teile)
    t.knoten?.forEach((kn, i) => {
      if (gruppen.has(kn)) return;
      const id = neueId("g");
      gruppen.set(kn, id);
      const eltern = i > 0 ? gruppen.get(t.knoten![i - 1]) : undefined;
      neueGruppen.push({ id, name: (t.pfad?.[i] || datei).slice(0, 200), ...(eltern && { eltern }), offen: false });
    });
  if (neueGruppen.length) szene = { ...szene, gruppen: [...szene.gruppen, ...neueGruppen] };
  const koerper: ImportKoerper[] = [];
  for (const [i, t] of teile.entries()) {
    const platzierung = t.lage ? matMal(ablage, t.lage) : ablage;
    const gruppenId = t.knoten?.length ? gruppen.get(t.knoten[t.knoten.length - 1]) : undefined;
    const herkunft = { datei: u.name.slice(0, 260), ...(t.pfad?.length && { pfad: t.pfad.slice(0, 32).map((x) => x.slice(0, 200)) }) };
    // Bezug (Teil einer Baugruppe, lesen.ts): ohne „Im Export“ – nicht im Slicer-Netz der Projektdatei und ohne Auswahl
    // nicht im Export; was gedruckt werden soll, schaltet man ein
    const ob: Koerper = { id: neueId(), name: namen[i], art: "koerper", handle: t.handle, platzierung, sichtbar: true, gesperrt: false, druckbar: !g.bezug, flaechenFarben: [], herkunft, ...(gruppenId && { gruppe: gruppenId }) };
    szene = mitObjekt(szene, ob);
    // genaue Hülle in der Lage des Teils, um die Ablage verschoben (fehlt sie, melden wir keine)
    const e = exakt[i];
    const b = e && { min: e.min.map((x, a) => x + versatz[a]) as Vec3, max: e.max.map((x, a) => x + versatz[a]) as Vec3 };
    // Auflage in Weltlage: die Info gehört dem gemeinsamen Handle (Lage der ersten Instanz), die Instanz dreht sie mit
    const auflageLokal = t.info.flaechen.filter((f) => f.typ === "eben" && f.ebene).sort((a, b) => b.flaeche - a.flaeche)[0]?.ebene?.normale;
    koerper.push({ id: ob.id, name: ob.name, volumen: r6(t.info.volumen), ...(b && { min: b.min, max: b.max }), lageHinweis: lageHinweis(auflageLokal && einheit(richtungAnwenden(platzierung, auflageLokal))) });
  }
  u.k.uebernehmen(tr`Import ${u.name}`, { szene, auswahl: { objekte: koerper.map((x) => x.id), teile: [] } });
  const volumen = koerper.reduce((s, x) => s + x.volumen, 0);
  const geometrien = new Set(teile.map((t) => t.handle)).size;
  const bau = [g.baugruppe && tr`${geometrien} verschiedene Teile, ${neueGruppen.length} ${neueGruppen.length === 1 ? tr("Baugruppe") : tr("Baugruppen")}`, g.bezug && tr("Bezug: „Im Export“ aus")].filter(Boolean).join("; ");
  return {
    koerper,
    objekte: koerper.map((x) => ({ ...x, art: "koerper" as const })),
    text: tr`„${u.name}“ importiert – ${koerper.length} Körper${bau ? ` (${bau})` : ""}, ${zahl(volumen)} mm³`,
    warnungen,
    zeichnen: koerper.map((x, i) => ({ id: x.id, handle: teile[i].handle })),
  };
}

// Namen aus der Baugruppe: ein Name allein bleibt, mehrfache werden „Name 1 … n“ – an belegten vorbei
function baugruppenNamen(belegt: readonly string[], wunsch: readonly string[]): string[] {
  const anzahl = new Map<string, number>();
  for (const w of wunsch) anzahl.set(w, (anzahl.get(w) ?? 0) + 1);
  const vergeben = new Set(belegt);
  const naechste = new Map<string, number>();
  return wunsch.map((w0) => {
    const w = w0.trim().slice(0, 180) || tr("Teil");
    if (anzahl.get(w0) === 1 && !vergeben.has(w)) {
      vergeben.add(w);
      return w;
    }
    let n = naechste.get(w) ?? 1;
    while (vergeben.has(`${w} ${n}`)) n++;
    naechste.set(w, n + 1);
    vergeben.add(`${w} ${n}`);
    return `${w} ${n}`;
  });
}

// ── Netze ─────────────────────────────────────────────────────────────────────────────────────────────────
function berichtText(b: NetzBericht[]): string[] {
  const s = (k: keyof NetzBericht["aufbereitung"]) => b.reduce((x, y) => x + y.aufbereitung[k], 0);
  const aus: string[] = [];
  const t = (n: number, text: string) => n && aus.push(`${n.toLocaleString(gebiet())} ${text}`);
  t(s("verschweisst"), tr("Punkte verschweißt"));
  t(s("degeneriert") + s("doppelt"), tr("entartete/doppelte Dreiecke entfernt"));
  t(s("nichtEndlich") + s("indexFehler"), tr("ungültige Dreiecke verworfen"));
  t(s("gegensinnig"), inGefuehrt() ? tr("innere Doppelflächen (gegensinnige Duplikate) – das Reparieren des STL-Teils entfernt sie") : WERKSTATT_TEXTE.gegensinnig);
  return aus;
}

export async function netzEinfuegen(u: Umfeld, g: Extract<Gelesen, { art: "netz" }>, o: ImportOptionen): Promise<Eingefuegt> {
  const f = faktor(o, g.mmJeEinheit);
  let teile: NetzTeil[] = g.teile.map((t) => umrechnen(t, f, o.achse));
  if (o.achse === "flach") {
    const n = netzAuflage(teile);
    if (n) teile = teile.map((t) => ({...t,...netzTransformieren({positionen:t.positionen,indizes:t.indizes ?? Uint32Array.from({length:t.positionen.length/3},(_,i) => i)},flachDrehung(n)),...(t.haut && { haut: hautTransformieren(t.haut, flachDrehung(n)) })}));
  }
  if (o.teile === "zusammen" && teile.length > 1) teile = [zusammenfassen(teile, "")];
  const gesamt = teile.reduce((s, t) => s + dreieckAnzahl(t), 0);
  const vorbereitet: { netz: Awaited<ReturnType<typeof netzVorbereiten>>["netz"]; bericht: NetzBericht; name: string }[] = [];
  const hautWarnungen: string[] = [];
  for (const [i, t] of teile.entries()) {
    u.fortschritt(teile.length > 1 ? (inGefuehrt() ? tr`„${u.name}“: STL-Teil ${i + 1} von ${teile.length} aufbereiten …` : WERKSTATT_TEXTE.aufbereiten(u.name, i + 1, teile.length)) : tr`„${u.name}“: ${gesamt.toLocaleString(gebiet())} Dreiecke aufbereiten …`);
    let r;
    try {
      r = await netzVorbereiten(t.positionen, t.indizes, { signal: u.k.signal });
    } catch (e) {
      u.weiter();
      const code = (e as { code?: unknown } | null)?.code;
      if (code === "abgebrochen") throw e;
      // Netz-Fehler („leer“, „zu-gross“ …) mit dem Dateinamen
      throw fehler(`„${u.name}“${teile.length > 1 ? tr`, Teil ${i + 1}` : ""}: ${e instanceof Error ? e.message : String(e)}`, typeof code === "string" ? code : "ungueltige_eingabe");
    }
    u.weiter();
    // Skelett und Hautgewichte gehen mit den verschweißten Punkten an die Netzdaten (netz/haut.ts)
    // (eine unstimmige Haut aus der Datei – etwa eine Knochennummer außerhalb – bleibt weg, der Import selbst gelingt)
    if (t.haut) {
      try {
        hautSetzen(r.netz, hautVerschweissen(t.positionen, t.haut, r.netz.positionen));
      } catch (e) {
        hautWarnungen.push(tr`„${t.name || u.name}“: Skelett und Hautgewichte nicht übernommen – ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    vorbereitet.push({ ...r, name: t.name });
  }
  const boxen = vorbereitet.map((v) => ({ min: v.bericht.min, max: v.bericht.max }) as Box);
  const gruppe = huelle(boxen);
  const platzierung = verschiebung(ablageVersatz(gruppe, u.szene, { ablage: o.ablage, aufsBett: o.aufsBett, abstand: STARTWERTE.ablage.abstand }));
  const z = u.k.zustand();
  const basis = importName(u.name);
  const belegt = belegteNamen(z);
  // Namen: ein Teil → Dateiname; mehrere → Name aus der Datei (falls eindeutig) sonst „Datei 1 … n“
  const ausDatei = vorbereitet.map((v) => v.name.trim().slice(0, 180));
  const eindeutig = vorbereitet.length > 1 && ausDatei.every((n, i) => n && ausDatei.indexOf(n) === i && !belegt.includes(n));
  const namen = eindeutig ? ausDatei : importNamen(belegt, basis, vorbereitet.length);
  let szene = z.szene;
  const koerper: ImportKoerper[] = [];
  for (const [i, v] of vorbereitet.entries()) {
    const ob = netzObjekt(namen[i], v.netz, { platzierung });
    szene = mitObjekt(szene, ob);
    koerper.push({ id: ob.id, name: ob.name, volumen: r6(v.bericht.volumen), min:anwenden(platzierung,v.bericht.min), max:anwenden(platzierung,v.bericht.max), lageHinweis:lageHinweis(netzAuflage([{...v.netz,name:ob.name}])) });
  }
  u.k.uebernehmen(tr`Import ${u.name}`, { szene, auswahl: { objekte: koerper.map((x) => x.id), teile: [] } });
  const warnungen = [...berichtText(vorbereitet.map((v) => v.bericht)), ...hautWarnungen];
  for (const [i, v] of vorbereitet.entries()) {
    const m = maengelMeldung(namen[i], v.bericht);
    if (m) warnungen.push(m);
  }
  const dreiecke = vorbereitet.reduce((s, v) => s + v.bericht.dreiecke, 0);
  const volumen = koerper.reduce((s, x) => s + x.volumen, 0);
  return {
    koerper,
    objekte: koerper.map((x) => ({ ...x, art: "netz" as const })),
    text: tr`„${u.name}“ importiert – ${inGefuehrt() ? (koerper.length === 1 ? "1 STL-Teil" : tr`${koerper.length} STL-Teile`) : WERKSTATT_TEXTE.importiert(koerper.length)}, ${dreiecke.toLocaleString(gebiet())} Dreiecke, ${zahl(volumen)} mm³`,
    warnungen,
    zeichnen: [],
  };
}

// ── Kurven ────────────────────────────────────────────────────────────────────────────────────────────────
// Versatz in der Ebene (u, v): XY rechts neben die Szene (Lücke 15 mm wie ablageRechts, vorn bündig) bzw. mittig um den
// Ursprung; XZ/YZ: Unterkante auf Z = 0 (auf den Boden), XZ rechts neben die Szene

export function kurvenVersatz(b: { min: P2; max: P2 }, szene: Box | null, wahl: EbenenWahl, o: Pick<ImportOptionen, "ablage" | "aufsBett">, abstand = 15): P2 {
  if (o.ablage === "datei") return [0, wahl !== "xy" && o.aufsBett ? -b.min[1] : 0];
  let u = -(b.min[0] + b.max[0]) / 2;
  let v = -(b.min[1] + b.max[1]) / 2;
  if (o.ablage === "rechts" && szene && wahl !== "yz") {
    u = szene.max[0] + abstand - b.min[0];
    if (wahl === "xy") v = szene.min[1] - b.min[1];
  }
  if (wahl !== "xy") v = o.aufsBett ? -b.min[1] : v;
  return [u + 0, v + 0];
}

export async function kurvenEinfuegen(u: Umfeld, g: Extract<Gelesen, { art: "kurven" }>, o: ImportOptionen): Promise<Eingefuegt> {
  if (g.kurven.length > MAX_KURVEN) throw fehler(tr`„${u.name}“ hat ${g.kurven.length.toLocaleString(gebiet())} Kurven – höchstens ${MAX_KURVEN.toLocaleString(gebiet())} gehen auf einmal`, "zu_gross");
  const f = faktor(o, g.mmJeEinheit);
  const b0 = kurvenBox(g.kurven)!;
  const b: { min: P2; max: P2 } = { min: [b0.min[0] * f, b0.min[1] * f], max: [b0.max[0] * f, b0.max[1] * f] };
  const versatz = kurvenVersatz(b, u.szene, o.ebene, o);
  const ebene = EBENEN[o.ebene].ebene;
  const handles: { h: Handle; k: Kurve2D }[] = [];
  let abgelehnt = 0;
  for (const [i, kv] of g.kurven.entries()) {
    if (i % 200 === 0) u.fortschritt(tr`„${u.name}“: Kurve ${i + 1} von ${g.kurven.length} …`);
    try {
      const h = (await u.k.kern.anfrage("kurve", { def: aufEbene(kv, f, versatz, o.ebene) }, { signal: u.k.signal })).kurve;
      u.k.belegen(h);
      handles.push({ h, k: kv });
    } catch (e) {
      u.weiter();
      if ((e as { code?: unknown } | null)?.code === "abgebrochen") throw e;
      abgelehnt++;
    }
  }
  u.weiter();
  if (!handles.length) throw fehler(inGefuehrt() ? tr`„${u.name}“: Formwerk lehnte alle ${g.kurven.length} Kurven ab` : WERKSTATT_TEXTE.alleAbgelehnt(u.name, g.kurven.length), "geometrie_fehlgeschlagen");
  const z = u.k.zustand();
  const basis = importName(u.name);
  const namen = importNamen(belegteNamen(z), basis, handles.length);
  const gruppenId = handles.length > 1 ? neueId("g") : undefined;
  let szene = z.szene;
  if (gruppenId) szene = { ...szene, gruppen: [...szene.gruppen, { id: gruppenId, name: importNamen(szene.gruppen.map((x) => x.name), basis, 1)[0], offen: false }] };
  const objekte: ImportObjekt[] = [];
  for (const [i, x] of handles.entries()) {
    const ob: Kurve = { id: neueId(), name: namen[i], art: "kurve", handle: x.h, platzierung: EINS, sichtbar: true, gesperrt: false, ebene: { ursprung: [...ebene.ursprung] as Vec3, normale: [...ebene.normale] as Vec3, xRichtung: [...ebene.xRichtung] as Vec3 }, ...(gruppenId && { gruppe: gruppenId }) };
    szene = mitObjekt(szene, ob);
    objekte.push({ id: ob.id, name: ob.name, art: "kurve" });
  }
  u.k.uebernehmen(tr`Import ${u.name}`, { szene, auswahl: { objekte: objekte.map((x) => x.id), teile: [] } });
  const warnungen = abgelehnt ? [inGefuehrt() ? tr`${abgelehnt} Kurven abgelehnt (entartet)` : WERKSTATT_TEXTE.abgelehnt(abgelehnt)] : [];
  const m = [b.max[0] - b.min[0], b.max[1] - b.min[1]];
  return {
    koerper: [],
    objekte,
    text: tr`„${u.name}“ importiert – ${objekte.length} Kurven auf ${EBENEN[o.ebene].name}, ${m.map((x) => zahl(x)).join(" × ")} mm`,
    warnungen,
    zeichnen: [],
  };
}
