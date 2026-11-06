import { flachDrehung, netzAuflage } from "./flach.ts";
import { transformieren as netzTransformieren } from "../netz/netz.ts";
// Gelesenes einfügen (F0-2): Einheit/Maßstab/Achse anwenden, ablegen, je Datei EIN Verlaufsschritt. Körper (Kern):
// Maßstab und Achse über „einbacken“, je Solid ein Körper als starre Einheit. Netze: in mm/Z oben umgerechnet, über die
// Netz-API aus T1 (netzVorbereiten → exakt verschweißt, Bericht) je Teil ein Netzkörper oder alle in einem. Kurven: je
// Linie/Bogen/Kreis/Polylinie/Spline eine Kurve des Kerns auf der gewählten Ebene, als Gruppe. Bilder: Referenzbild
// (Überlagerung, kein Szene-Objekt) oder später ins Bild-Relief (ablauf.ts).

import type { Kontext } from "../befehle/rahmen.ts";
import type { Box } from "../daten/ablage.ts";
import { huelle } from "../daten/ablage.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import type { Handle, Info, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { maengelMeldung, netzObjekt, netzVorbereiten } from "../netz/objekte.ts";
import type { NetzBericht } from "../netz/typen.ts";
import { mitObjekt, neueId, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { EINS, matMal, verschiebung, anwenden } from "../werkzeuge/mathe.ts";
import { ablageVersatz, fehler, importName, importNamen, r6, zahl } from "./hilfen.ts";
import { aufEbene, EBENEN, type EbenenWahl, type Kurve2D, kurvenBox, type P2 } from "./kurven.ts";
import type { Gelesen } from "./lesen.ts";
import { boxVereinen, dreieckAnzahl, type NetzTeil, teilBox, umrechnen, zusammenfassen } from "./netzteile.ts";
import { faktor, type ImportOptionen } from "./optionen.ts";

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
  return `flachste stabile Lage: ${achse >= 0 ? `achse = ${"xyz"[achse]}` : `normale = [${n.map(r6).join(",")}]`}`;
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
      const b = boxUmrechnen(huelle(g.teile.map((t) => t.info)), f, o.achse);
      const m = bild3(b);
      return { masse: m, text: mm(m) };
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
  k: Pick<Kontext, "kern" | "zustand" | "uebernehmen" | "belegen" | "signal">;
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
export async function koerperEinfuegen(u: Umfeld, g: Extract<Gelesen, { art: "koerper" }>, o: ImportOptionen): Promise<Eingefuegt> {
  const f = faktor(o, null);
  let teile = g.teile;
  const auflage = teile.flatMap((t) => t.info.flaechen).filter((f) => f.typ === "eben" && f.ebene).sort((a,b) => b.flaeche-a.flaeche)[0];
  if (f !== 1 || o.achse === "y" || o.achse === "flach") {
    const m = o.achse === "flach" && auflage?.ebene ? matMal(achsMatrix(f,"z"),flachDrehung(auflage.ebene.normale)) : achsMatrix(f, o.achse);
    const neu: { handle: Handle; info: Info }[] = [];
    for (const [i, t] of teile.entries()) {
      u.fortschritt(`„${u.name}“: Körper ${i + 1} von ${teile.length} umrechnen …`);
      const h = (await u.k.kern.anfrage("einbacken", { handle: t.handle, matrix: m }, { signal: u.k.signal })).handle;
      u.k.belegen(h);
      neu.push({ handle: h, info: await u.info(h) });
    }
    u.weiter();
    teile = neu;
  }
  const warnungen: string[] = [];
  const ungueltig = teile.filter((t) => !t.info.gueltig).length;
  if (ungueltig) warnungen.push(`${ungueltig} Körper laut Prüfung fehlerhaft – vor dem Export prüfen`);
  // Der Import ist eine starre Einheit (Baugruppe bleibt, wie sie war)
  const gruppe = huelle(teile.map((t) => t.info));
  const platzierung = verschiebung(ablageVersatz(gruppe, u.szene, { ablage: o.ablage, aufsBett: o.aufsBett, abstand: STARTWERTE.ablage.abstand }));
  const z = u.k.zustand();
  const namen = importNamen(belegteNamen(z), importName(u.name), teile.length);
  let szene = z.szene;
  const koerper: ImportKoerper[] = [];
  for (const [i, t] of teile.entries()) {
    const ob: Koerper = { id: neueId(), name: namen[i], art: "koerper", handle: t.handle, platzierung, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] };
    szene = mitObjekt(szene, ob);
    koerper.push({ id: ob.id, name: ob.name, volumen: r6(t.info.volumen), min:anwenden(platzierung,t.info.min), max:anwenden(platzierung,t.info.max), lageHinweis:lageHinweis(t.info.flaechen.filter((f) => f.typ === "eben" && f.ebene).sort((a,b) => b.flaeche-a.flaeche)[0]?.ebene?.normale) });
  }
  u.k.uebernehmen(`Import ${u.name}`, { szene, auswahl: { objekte: koerper.map((x) => x.id), teile: [] } });
  const volumen = koerper.reduce((s, x) => s + x.volumen, 0);
  return {
    koerper,
    objekte: koerper.map((x) => ({ ...x, art: "koerper" as const })),
    text: `„${u.name}“ importiert – ${koerper.length} Körper, ${zahl(volumen)} mm³`,
    warnungen,
    zeichnen: koerper.map((x, i) => ({ id: x.id, handle: teile[i].handle })),
  };
}

// ── Netze ─────────────────────────────────────────────────────────────────────────────────────────────────
function berichtText(b: NetzBericht[]): string[] {
  const s = (k: keyof NetzBericht["aufbereitung"]) => b.reduce((x, y) => x + y.aufbereitung[k], 0);
  const aus: string[] = [];
  const t = (n: number, text: string) => n && aus.push(`${n.toLocaleString("de-DE")} ${text}`);
  t(s("verschweisst"), "Punkte verschweißt");
  t(s("degeneriert") + s("doppelt"), "entartete/doppelte Dreiecke entfernt");
  t(s("nichtEndlich") + s("indexFehler"), "ungültige Dreiecke verworfen");
  t(s("gegensinnig"), "innere Doppelflächen (gegensinnige Duplikate) – Netz reparieren entfernt sie");
  return aus;
}

export async function netzEinfuegen(u: Umfeld, g: Extract<Gelesen, { art: "netz" }>, o: ImportOptionen): Promise<Eingefuegt> {
  const f = faktor(o, g.mmJeEinheit);
  let teile: NetzTeil[] = g.teile.map((t) => umrechnen(t, f, o.achse));
  if (o.achse === "flach") {
    const n = netzAuflage(teile);
    if (n) teile = teile.map((t) => ({...t,...netzTransformieren({positionen:t.positionen,indizes:t.indizes ?? Uint32Array.from({length:t.positionen.length/3},(_,i) => i)},flachDrehung(n))}));
  }
  if (o.teile === "zusammen" && teile.length > 1) teile = [zusammenfassen(teile, "")];
  const gesamt = teile.reduce((s, t) => s + dreieckAnzahl(t), 0);
  const vorbereitet: { netz: Awaited<ReturnType<typeof netzVorbereiten>>["netz"]; bericht: NetzBericht; name: string }[] = [];
  for (const [i, t] of teile.entries()) {
    u.fortschritt(teile.length > 1 ? `„${u.name}“: Netz ${i + 1} von ${teile.length} aufbereiten …` : `„${u.name}“: ${gesamt.toLocaleString("de-DE")} Dreiecke aufbereiten …`);
    let r;
    try {
      r = await netzVorbereiten(t.positionen, t.indizes, { signal: u.k.signal });
    } catch (e) {
      u.weiter();
      const code = (e as { code?: unknown } | null)?.code;
      if (code === "abgebrochen") throw e;
      // Netz-Fehler („leer“, „zu-gross“ …) mit dem Dateinamen
      throw fehler(`„${u.name}“${teile.length > 1 ? `, Teil ${i + 1}` : ""}: ${e instanceof Error ? e.message : String(e)}`, typeof code === "string" ? code : "ungueltige_eingabe");
    }
    u.weiter();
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
  u.k.uebernehmen(`Import ${u.name}`, { szene, auswahl: { objekte: koerper.map((x) => x.id), teile: [] } });
  const warnungen = [...berichtText(vorbereitet.map((v) => v.bericht))];
  for (const [i, v] of vorbereitet.entries()) {
    const m = maengelMeldung(namen[i], v.bericht);
    if (m) warnungen.push(m);
  }
  const dreiecke = vorbereitet.reduce((s, v) => s + v.bericht.dreiecke, 0);
  const volumen = koerper.reduce((s, x) => s + x.volumen, 0);
  return {
    koerper,
    objekte: koerper.map((x) => ({ ...x, art: "netz" as const })),
    text: `„${u.name}“ importiert – ${koerper.length === 1 ? "1 Netzkörper" : `${koerper.length} Netzkörper`}, ${dreiecke.toLocaleString("de-DE")} Dreiecke, ${zahl(volumen)} mm³`,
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
  if (g.kurven.length > MAX_KURVEN) throw fehler(`„${u.name}“ hat ${g.kurven.length.toLocaleString("de-DE")} Kurven – höchstens ${MAX_KURVEN.toLocaleString("de-DE")} gehen auf einmal`, "zu_gross");
  const f = faktor(o, g.mmJeEinheit);
  const b0 = kurvenBox(g.kurven)!;
  const b: { min: P2; max: P2 } = { min: [b0.min[0] * f, b0.min[1] * f], max: [b0.max[0] * f, b0.max[1] * f] };
  const versatz = kurvenVersatz(b, u.szene, o.ebene, o);
  const ebene = EBENEN[o.ebene].ebene;
  const handles: { h: Handle; k: Kurve2D }[] = [];
  let abgelehnt = 0;
  for (const [i, kv] of g.kurven.entries()) {
    if (i % 200 === 0) u.fortschritt(`„${u.name}“: Kurve ${i + 1} von ${g.kurven.length} …`);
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
  if (!handles.length) throw fehler(`„${u.name}“: der Kern lehnte alle ${g.kurven.length} Kurven ab`, "geometrie_fehlgeschlagen");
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
  u.k.uebernehmen(`Import ${u.name}`, { szene, auswahl: { objekte: objekte.map((x) => x.id), teile: [] } });
  const warnungen = abgelehnt ? [`${abgelehnt} Kurven vom Kern abgelehnt (entartet)`] : [];
  const m = [b.max[0] - b.min[0], b.max[1] - b.min[1]];
  return {
    koerper: [],
    objekte,
    text: `„${u.name}“ importiert – ${objekte.length} Kurven auf ${EBENEN[o.ebene].name}, ${m.map((x) => zahl(x)).join(" × ")} mm`,
    warnungen,
    zeichnen: [],
  };
}
