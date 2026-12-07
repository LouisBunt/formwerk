// Greifen, Verschieben: Übernehmen eines Zugs aus der Ansicht (Gizmo-Pfeile, Körper
// ziehen) als EIN Verlaufsschritt, dazu Auf den Boden legen. Vereinen/Abziehen/Schneiden mit einem Klick stehen
//  in verbinden.ts und werden hier mit angemeldet.
//
// Drehen (R, Drehring) und Skalieren (S, Würfel) als Mausfolge-Befehle wie G:
// - transform.drehen: Drehpunkt = Mitte der Welt-Hülle (b wählt einen anderen per Fang), Achse = Ring bzw. Z (x/y/z
//   wechselt). Winkel = Bildwinkel des Zeigers um den projizierten Drehpunkt seit dem Start, fortlaufend (auch über
//   360°), Vorzeichen sign(Achse · Blick) – die Drehung folgt sichtbar der Maus. Raster winkelRaster (15°), Umschalt
//   fein (1°-Schritte bei 1/10 der Maus, ohne Sprung), Strg frei; Feld Winkel (Ausdrücke wie 90/4). Lag die Auswahl
//   auf dem Boden und dreht um X oder Y, wird in derselben Matrix um −min z nachgesetzt („auf dem Boden gehalten“) – schon
//   die Vorschau hält sie dort (aus den Anzeige-Netzen, „· auf dem Boden“ am Zeiger), das Ergebnis rechnet der Kern exakt.
//   P = T(c) · R · T(−c) · P₀ (saeubern): Körper bekommen nur die Platzierung (Erzeuger bleiben bearbeitbar), Kurven und
//   fixierte Ebenen werden eingebacken bzw. mitgedreht.
// - transform.skalieren: nur gleichmäßig, Bezug = Mitte der Unterseite (Boden bleibt), b wählt einen anderen. Faktor =
//   Bildabstand zum Bezug relativ zum Start, Raster 0,05, fein 0,01, Strg frei; Felder Faktor (auch „150%“) und
//   Breite/Tiefe/Höhe der Hülle (ein getipptes Maß ergibt neu/alt). f ≤ 0,001 → abgelehnt, f = 1 → kein Schritt.
//   Erzeuger sind danach gesperrt, Ebenen mit Bezug folgen.
// Vorschau nur über Matrizen (vorschauBewegung), ein Schritt („Drehen Z +90°“, „Skalieren ×2“), Esc ohne Reste.

import { batch } from "@preact/signals";
import { feinAnker1, type WinkelAnker, winkelFortlaufend, winkelRastern } from "../app/ansicht/zugmathe.ts";
import { folgtFehler } from "../app/ansicht/ziehen.ts";
import { anzeigeMinZ, bildPunkt, blickRichtung, drehSektor, vorschauBewegung, zugAnzeige } from "../app/hilfen.ts";
import { infoVon } from "../app/infos.ts";
import { weltHuelle as skizzenHuelle } from "../skizze/skizze.ts";
import { skizzeAbbilden } from "../skizze/abbilden.ts";
import { k as kern, uebernehmen, zustand } from "../app/zustand.ts";
import { type Anforderung, type Feld, type Kontext, meldung, type Punkt, type WahlOption } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import type { Ebene, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { mitObjekt, type Szene, type SzObjekt } from "../szene/szene.ts";
import { einstellungen } from "../zustand/einstellungen.ts";
import { anwenden, drehung, einheit, kreuz, laenge, mal, matMal, minus, plus, punkt, richtungAnwenden, saeubern, skalierung, verschiebung } from "./mathe.ts";
import { verbindenAnmelden, weltMitHistorie } from "./verbinden.ts";
import { anordnenAnmelden } from "./anordnen.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
const z3 = (v: number) => Math.round(v * 1000) / 1000;

// Körper bekommen nur eine neue Platzierung (sofort, kein Kern); Kurven werden eingebacken, weil Regionen sie in
// Weltkoordinaten brauchen. Liefert false, wenn nichts übernommen wurde.
// Übernahmen laufen der Reihe nach: ein zweiter Zug, losgelassen während der erste noch einbackt, setzt auf dessen
// Ergebnis auf (sonst startete er vom selben Zustand und ginge verloren). Wird eine Übernahme verworfen, weil sich
// die Szene inzwischen geändert hat, verfallen die Züge mit, die währenddessen dahinter eingereiht wurden – sie
// bauten auf der verworfenen Lage auf. Ohne Kurven bleibt alles synchron (die Ansicht verlässt sich darauf).
type Ausgang = "uebernommen" | "nichts" | "verworfen";
let laufend: Promise<Ausgang> | null = null; // letzte noch offene Übernahme (Ende der Reihe)
let rechnet = false; // eine Übernahme wartet gerade auf den Kern (einbacken)
export function verschiebenUebernehmen(ids: string[], d: Vec3): Promise<boolean> {
  const vor = laufend;
  const lauf: Promise<Ausgang> = vor ? vor.then((a) => (a === "verworfen" ? "verworfen" : verschiebenJetzt(ids, d)), () => "verworfen" as const) : verschiebenJetzt(ids, d);
  // Synchron fertig (nur Körper)? Dann reiht sich nichts dahinter ein – der nächste Zug bleibt ebenfalls synchron
  if (vor || rechnet) {
    laufend = lauf;
    const fertig = () => void (laufend === lauf && (laufend = null));
    lauf.then(fertig, fertig);
  }
  return lauf.then((a) => a === "uebernommen");
}

async function verschiebenJetzt(gezogen: string[], d: Vec3): Promise<Ausgang> {
  const z = zustand.peek();
  let s = z.szene;
  for (const id of gezogen) {
    const o = s.objekte.get(id);
    if (!o || o.gesperrt) continue;
    if (o.art === "kurve") {
      const anfrage = kern().anfrage("einbacken", { handle: o.handle, matrix: verschiebung(d) });
      rechnet = true;
      const r = await anfrage.finally(() => (rechnet = false));
      const ebene = o.ebene ? { ...o.ebene, ursprung: plus(o.ebene.ursprung, d) } : undefined;
      s = { ...s, objekte: new Map(s.objekte).set(id, { ...o, handle: r.handle, ebene, erzeuger: undefined }) };
    } else if (o.art === "skizze" || o.art === "ebene") {
      if (!o.bezug) s = mitObjekt(s, { ...o, ebene: { ...o.ebene, ursprung: plus(o.ebene.ursprung, d) } } as SzObjekt);
    } else s = mitObjekt(s, { ...o, platzierung: matMal(verschiebung(d), o.platzierung) } as SzObjekt);
  }
  if (s === z.szene) return "nichts";
  // Nur eine geänderte SZENE verwirft den Zug (Rückgängig, Befehl, Fernsteuerung während des Einbackens) – eine
  // bloße Auswahländerung nicht; die gilt dann auch im übernommenen Schritt
  const jetzt = zustand.peek();
  if (jetzt.szene !== z.szene) {
    meldung.value = { text: tr("Verschieben verworfen – die Szene hat sich inzwischen geändert"), art: "info" };
    return "verworfen";
  }
  uebernehmen(tr`Verschieben ${z3(d[0])} / ${z3(d[1])} / ${z3(d[2])}`, { szene: s, auswahl: jetzt.auswahl });
  return "uebernommen";
}

// Gewählte Körper
function gewaehlteKoerper(k: Kontext): Koerper[] {
  const z = k.zustand();
  const aus = new Map<string, Koerper>();
  for (const id of z.auswahl.objekte) {
    const o = z.szene.objekte.get(id);
    if (o?.art === "koerper") aus.set(o.id, o);
  }
  return [...aus.values()];
}

// Auf den Boden legen: tiefster Punkt auf Z = 0. Gemessen am Körper in Weltlage (eingebacken): die Ecken des lokalen
// Hüllquaders zu drehen überschätzt die Tiefe gedrehter Körper – eine um 45° gekippte Kugel (r 10) schwebte 4,1 mm.
async function aufBett(k: Kontext) {
  const koerper = gewaehlteKoerper(k);
  if (koerper.length === 0) throw fehler(tr("Erst Körper wählen"));
  let s = k.zustand().szene;
  for (const o of koerper) {
    const i = await k.kern.anfrage("info", { handle: (await weltMitHistorie(k, o)).handle }, { signal: k.signal });
    const minZ = i.min[2];
    if (Math.abs(minZ) > 1e-9) s = mitObjekt(s, { ...o, platzierung: matMal(verschiebung([0, 0, -minZ]), o.platzierung) });
  }
  if (s === k.zustand().szene) return void (meldung.value = { text: tr("Liegt schon auf dem Boden"), art: "info" });
  k.uebernehmen(tr("Auf den Boden legen"), { szene: s, auswahl: k.zustand().auswahl });
}

// ── Drehen und Skalieren ───────────────────────────────────────────────────────────────────────────────

export const DREHEN_ID = "transform.drehen";
export const SKALIEREN_ID = "transform.skalieren";
type Achse = "x" | "y" | "z";
const ACHSE: Readonly<Record<Achse, Vec3>> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
type Bild = { x: number; y: number };
// Was die Ansicht am Gizmo mitgibt (bindung2.ts): die Objekte, der Ring, die Druckstelle (Startwinkel bzw.
// Startabstand), für den Ring die Mitte der angezeigten Hülle – damit steht die erste Frage ohne Kern sofort, der
// genaue Drehpunkt (Kern-Hülle) ersetzt sie, sobald er da ist. zahl = Klick ohne Zug (nur die Eingabe).
export interface DrehParameter {
  ids?: string[];
  griff?: "rx" | "ry" | "rz";
  mitte?: Vec3;
  start?: Bild;
  zahl?: boolean;
}
export interface SkalierParameter {
  ids?: string[];
  start?: Bild;
  zahl?: boolean;
}
const NAH_PX = 4; // Start näher am Drehpunkt/Bezug: Winkel bzw. Faktor wären Rauschen – die nächste Stelle gilt
const BETT_TOL = 0.05 + 1e-9; // „auf dem Boden“: min z = 0 ± 0,05

// Was gedreht bzw. skaliert wird: Körper, Netzkörper, Kurven, fixierte Ebenen; Gesperrtes bleibt
export function transformIds(s: Szene, ids: readonly string[]): string[] {
  const aus = new Set<string>();
  for (const id of ids) {
    const ziel = s.objekte.get(id);
    if (!ziel || ziel.gesperrt) continue;
    if (ziel.art === "koerper" || ziel.art === "netz" || ziel.art === "kurve" || ((ziel.art === "ebene" || ziel.art === "skizze") && !ziel.bezug)) aus.add(ziel.id);
  }
  return [...aus];
}
function idsFuer(k: Kontext, p: { ids?: unknown } | undefined): string[] {
  const z = k.zustand();
  const roh = Array.isArray(p?.ids) && p.ids.every((x) => typeof x === "string") ? (p.ids as string[]) : z.auswahl.objekte;
  const gewaehlt = roh.filter((id) => z.szene.objekte.has(id));
  if (gewaehlt.length === 0) throw fehler(tr("Erst Objekte auswählen"));
  const ids = transformIds(z.szene, gewaehlt);
  if (ids.length === 0) throw folgtFehler(z.szene, gewaehlt) ?? fehler(tr("Gesperrt – nichts zu ändern"));
  return ids;
}
const bildOk = (b: unknown): b is Bild => !!b && typeof b === "object" && Number.isFinite((b as Bild).x) && Number.isFinite((b as Bild).y);
const vecOk = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));

// Bildet die Matrix Quader auf Quader ab (je Spalte genau ein Eintrag ≠ 0: Vertauschen, Spiegeln, 90°-Drehungen,
// gleichmäßig skaliert)? Dann sind die Ecken der lokalen Hülle exakt die Welt-Hülle.
const achsenTreu = (m: Matrix4) => [0, 4, 8].every((c) => [m[c], m[c + 1], m[c + 2]].filter((v) => v !== 0).length === 1);

// Welt-Hülle (exakt, in der Lage nach m): achsentreu aus der lokalen Kern-Hülle (Info je Handle zwischengespeichert),
// sonst eingebacken und gemessen (wie Auf den Boden legen); Netze aus ihren Punkten, fixierte Ebenen als ihr Ursprung
export async function weltHuelle(k: Kontext, ids: readonly string[], m: Matrix4 = EINS): Promise<{ min: Vec3; max: Vec3 }> {
  const s = k.zustand().szene;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const dazu = (p: Vec3) => {
    for (let i = 0; i < 3; i++) (min[i] = Math.min(min[i], p[i])), (max[i] = Math.max(max[i], p[i]));
  };
  for (const id of ids) {
    const o = s.objekte.get(id);
    if (!o) continue;
    const w = matMal(m, o.platzierung);
    if (o.art === "netz") {
      const q = o.netz.positionen;
      for (let i = 0; i + 2 < q.length; i += 3) dazu(anwenden(w, [q[i], q[i + 1], q[i + 2]]));
    } else if (o.art === "ebene") dazu(anwenden(m, o.ebene.ursprung));
    else if (o.art === "skizze") {
      // exakt aus dem Modell, in der Lage nach m (wie matrixAnwenden; abgelehnt: nur die Ebene mitgedreht)
      const r = o.bezug ? null : skizzeAbbilden(o.ebene, o.modell, m);
      const h = skizzenHuelle(r && !("fehler" in r) ? r : { ebene: ebeneMal(m, o.ebene), modell: o.modell });
      if (h) (dazu(h.min), dazu(h.max));
    }
    else if ("handle" in o && achsenTreu(w)) {
      const l = await infoVon(o.handle);
      for (let e = 0; e < 8; e++) dazu(anwenden(w, [e & 1 ? l.max[0] : l.min[0], e & 2 ? l.max[1] : l.min[1], e & 4 ? l.max[2] : l.min[2]]));
    } else if ("handle" in o) {
      const h = (await k.kern.anfrage("einbacken", { handle: o.handle, matrix: w }, { signal: k.signal })).handle;
      k.belegen(h);
      const i = await k.kern.anfrage("info", { handle: h }, { signal: k.signal });
      dazu(i.min);
      dazu(i.max);
    }
    k.signal.throwIfAborted();
  }
  if (![...min, ...max].every(Number.isFinite)) throw fehler(tr("Die Auswahl hat keine Ausdehnung"));
  return { min, max };
}
const EINS: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const huellenMitte = (h: { min: Vec3; max: Vec3 }): Vec3 => [(h.min[0] + h.max[0]) / 2, (h.min[1] + h.max[1]) / 2, (h.min[2] + h.max[2]) / 2];

const ebeneMal = (m: Matrix4, e: Ebene): Ebene => ({ ursprung: anwenden(m, e.ursprung), normale: einheit(richtungAnwenden(m, e.normale)), xRichtung: einheit(richtungAnwenden(m, e.xRichtung)) });

// Matrix auf die Objekte anwenden: Körper/Netze nur die Platzierung (saeubern; Erzeuger, Merkmale bleiben), Kurven
// einbacken (Regionen brauchen sie in Weltlage, ihre Ebene geht mit), fixierte Ebenen mitbewegen
async function anwendenAuf(k: Kontext, ids: readonly string[], m: Matrix4): Promise<Szene> {
  return matrixAnwenden(k, k.zustand().szene, ids, m);
}
// dasselbe auf einer gegebenen Szene (Spiegeln/Muster wenden es auf frische Kopien an)
export async function matrixAnwenden(k: Pick<Kontext, "kern" | "signal">, s0: Szene, ids: readonly string[], m: Matrix4): Promise<Szene> {
  let s = s0;
  for (const id of ids) {
    const o = s.objekte.get(id);
    if (!o) continue;
    if (o.art === "kurve") {
      const h = (await k.kern.anfrage("einbacken", { handle: o.handle, matrix: m }, { signal: k.signal })).handle;
      s = mitObjekt(s, { ...o, handle: h, ...(o.ebene && { ebene: ebeneMal(m, o.ebene) }), erzeuger: undefined });
    } else if (o.art === "koerper" || o.art === "netz") s = mitObjekt(s, { ...o, platzierung: saeubern(matMal(m, o.platzierung)) } as SzObjekt);
    else if (o.art === "skizze" && !o.bezug) {
      // freie Skizze: Ebene und Modell exakt abgebildet, ungleichmäßig nur ohne Kreise/Bögen (skizze/abbilden.ts)
      const r = skizzeAbbilden(o.ebene, o.modell, m);
      if ("fehler" in r) throw fehler(`${o.name}: ${r.fehler}`);
      s = mitObjekt(s, { ...o, ...r });
    }
    else if (o.art === "ebene" && !o.bezug) s = mitObjekt(s, { ...o, ebene: ebeneMal(m, o.ebene) });
  }
  return s;
}

const zahl = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString(gebiet(), { maximumFractionDigits: 3 });
const winkelText = (a: Achse, g: number) => `${a.toUpperCase()} ${g < 0 ? "−" : "+"}${zahl(Math.abs(g))}°`;
const zusatzText = (fein: boolean, frei: boolean) => `${fein ? " · fein" : ""}${frei ? " · frei" : ""}`;
const aufraeumen = (k: Kontext) =>
  k.amEnde(() =>
    batch(() => {
      vorschauBewegung.value = null;
      zugAnzeige.value = null;
      drehSektor.value = null;
    }),
  );

// Drehpunkt bzw. Bezugspunkt per Fang wählen (b): Ecke, Mitte, Zentrum, Lochmitte …
async function punktWaehlen(k: Kontext, was: string): Promise<Vec3 | null> {
  const b = await k.frage({ hinweis: tr`${was} wählen (Ecke, Mitte, Zentrum, Lochmitte …)`, punkt: true, felder: [], fertigErlaubt: false });
  return b.art === "punkt" ? b.punkt.p : null;
}

// Sektor in der Ebene ⟂ Achse um c als Strecken: Bogen vom Start (Richtung u0) über den Winkel, beide Schenkel,
// Teilstriche je Rasterschritt (höchstens 72, sonst je 15°)
export function sektorStrecken(c: Vec3, achse: Vec3, u0: Vec3, grad: number, r: number, schritt: number): Vec3[] {
  const a = einheit(achse);
  const u = einheit(minus(u0, mal(a, punkt(u0, a))));
  const v = kreuz(a, u);
  const pt = (g: number, rr: number): Vec3 => {
    const w = (g * Math.PI) / 180;
    return plus(c, plus(mal(u, rr * Math.cos(w)), mal(v, rr * Math.sin(w))));
  };
  const aus: Vec3[] = [c, pt(0, r), c, pt(grad, r)];
  const n = Math.max(2, Math.ceil(Math.abs(grad) / 3));
  for (let i = 0; i < n; i++) aus.push(pt((grad * i) / n, r), pt((grad * (i + 1)) / n, r));
  const st = schritt > 0 && Math.abs(grad) / schritt > 72 ? 15 : schritt;
  if (st > 0) for (let g = st; g < Math.abs(grad) - 1e-9; g += st) aus.push(pt(Math.sign(grad) * g, r * 0.88), pt(Math.sign(grad) * g, r));
  return aus;
}

// Bildwinkel (Grad, mathematisch: gegen den Uhrzeiger positiv) von q um c in Fensterkoordinaten (y nach unten)
const bildWinkel = (q: Bild, c: Bild) => (Math.atan2(-(q.y - c.y), q.x - c.x) * 180) / Math.PI;

// transform.drehen (R, Drehring)
async function drehen(k: Kontext) {
  const p = (k.parameter ?? undefined) as DrehParameter | undefined;
  const ids = idsFuer(k, p);
  const zahlModus = p?.zahl === true;
  let achse: Achse = p?.griff === "rx" ? "x" : p?.griff === "ry" ? "y" : "z";
  const raster = einstellungen.peek().winkelRaster;
  // Genaue Hülle (Kern) – am Ring steht die Frage schon vorher mit der Mitte der angezeigten Hülle
  const huelle = weltHuelle(k, ids);
  huelle.catch(() => {});
  let gewaehlt = false; // b: eigener Drehpunkt
  let mitte: Vec3 = vecOk(p?.mitte) ? p.mitte : huellenMitte(await huelle);
  let r = 20; // Sektor-Radius (mm)
  aufraeumen(k);
  // Mausfolge: Startstelle im Bild, fortlaufender Bildwinkel, Anker (Raster/fein), angezeigter Winkel
  let start: Bild | null = bildOk(p?.start) ? p.start : null;
  let startWinkel: number | null = null;
  let letzt: number | null = null;
  let rohVorher = 0;
  let anker: WinkelAnker = { roh: 0, wert: 0 };
  let fein = false, frei = false;
  let theta = 0;
  let u0: Vec3 | null = null;
  let tipp: number | null = null;
  // Zug am Ring: das Loslassen beantwortet die Frage – auch nach x/y/z mitten im Zug (wie Ziehen); erst „b“ (ein
  // Klick wählt den Drehpunkt) beendet ihn
  let zug = !!start && !zahlModus;
  let vorbei = false;
  k.amEnde(() => (vorbei = true));
  const quer = (): Vec3 => {
    const a = ACHSE[achse];
    return einheit(kreuz(a, laenge(kreuz(a, [0, 0, 1])) > 1e-6 ? [0, 0, 1] : [1, 0, 0]));
  };
  // Lag die Auswahl auf dem Boden, hält schon die Vorschau sie dort (um X/Y): Anzeige-Netze statt Kern, das Ergebnis
  // setzt drehenUebernehmen exakt. Bis die Kern-Hülle da ist, sagt die Anzeige, ob sie auf dem Boden lag.
  const aufBettZ = anzeigeMinZ(ids, EINS);
  let aufBett = aufBettZ !== null && Math.abs(aufBettZ) <= BETT_TOL;
  const zeigen = () => {
    const g = tipp ?? theta;
    let m = drehung(ACHSE[achse], g, mitte);
    const z = achse !== "z" && aufBett && Math.abs(g) > 1e-9 ? anzeigeMinZ(ids, m) : null;
    const dz = z !== null && Math.abs(z) > 1e-9 ? -z : 0;
    if (dz) m = matMal(verschiebung([0, 0, dz]), m);
    batch(() => {
      vorschauBewegung.value = Math.abs(g) > 1e-9 ? { ids, matrix: m } : null;
      zugAnzeige.value = { text: `${winkelText(achse, g)}${tipp !== null ? "" : zusatzText(fein, frei)}${dz ? tr(" · auf dem Boden") : ""}`, fein: tipp === null && fein, frei: tipp === null && frei, getippt: tipp !== null };
      drehSektor.value = { achse, strecken: sektorStrecken(plus(mitte, [0, 0, dz]), ACHSE[achse], u0 ?? quer(), g, r, frei && tipp === null ? 0 : fein && tipp === null ? 1 : raster) };
    });
  };
  void huelle.then(
    (h) => {
      r = Math.max(5, 0.6 * laenge(minus(h.max, h.min)));
      if (!gewaehlt) mitte = huellenMitte(h);
      aufBett = Math.abs(h.min[2]) <= BETT_TOL;
      if (!vorbei) zeigen();
    },
    () => {},
  );
  const neuAnsetzen = () => {
    startWinkel = null;
    letzt = null;
    anker = { roh: 0, wert: 0 };
    theta = 0;
    u0 = null;
    start = null;
  };
  const bewegen = (pt: Punkt) => {
    if (!pt.bildschirm) return;
    const c = bildPunkt(mitte);
    if (!c) return;
    if (!start || Math.hypot(start.x - c.x, start.y - c.y) < NAH_PX) {
      start = pt.bildschirm;
      startWinkel = null;
    }
    if (Math.hypot(start.x - c.x, start.y - c.y) < NAH_PX) return void (start = null);
    if (startWinkel === null) {
      startWinkel = bildWinkel(start, c);
      letzt = startWinkel;
      rohVorher = 0;
      if (pt.roh) u0 = minus(pt.roh, mitte);
    }
    const w = winkelFortlaufend(letzt, bildWinkel(pt.bildschirm, c));
    letzt = w;
    const blick = blickRichtung();
    const vz = blick && punkt(ACHSE[achse], blick) < 0 ? -1 : 1; // die Drehung folgt sichtbar der Maus
    const roh = (w - startWinkel) * vz;
    const pf = !!pt.fein;
    if (pf !== fein) anker = feinAnker1(rohVorher, theta); // Umschalt: am sichtbaren Wert weiter, ohne Sprung
    fein = pf;
    frei = !!pt.frei;
    rohVorher = roh;
    theta = winkelRastern(anker, roh, fein, frei, raster, 1);
  };
  zeigen();
  for (;;) {
    const frage: Omit<Anforderung, "beantworten"> = {
      hinweis: zahlModus
        ? tr`Drehen um ${achse.toUpperCase()}: Winkel tippen, Enter übernimmt (x/y/z Achse)`
        : tr`Drehen um ${achse.toUpperCase()} – Maus dreht${zug ? "" : tr(", Klick setzt")} · Winkel tippen · x/y/z Achse · b Drehpunkt · Umschalt fein · Strg frei`,
      punkt: !zahlModus,
      felder: [{ id: "Winkel", name: tr("Winkel"), einheit: "°" } satisfies Feld],
      fertigErlaubt: true,
      achsen: true,
      ...(!zahlModus && {
        wahl: [{ wert: "basis", name: tr("Drehpunkt"), taste: "b", hinweis: tr("Einen anderen Drehpunkt wählen (Fang: Ecke, Zentrum, Lochmitte …)") }] satisfies WahlOption[],
        fang: [], // die Maus misst nur den Bildwinkel
        zugEbene: { ursprung: mitte, normale: ACHSE[achse], xRichtung: quer() },
        zug,
        fangOhne: [...ids],
      }),
      beiBewegung: (pt) => {
        bewegen(pt);
        zeigen();
      },
      beiEingabe: (w) => {
        tipp = w[0] !== null && w[0] !== undefined && Number.isFinite(w[0]) ? w[0] : null;
        zeigen();
      },
    };
    const a = await k.frage(frage);
    if (a.art === "achse") {
      achse = a.achse;
      neuAnsetzen(); // ein getippter Winkel bleibt (dasselbe Feld) und gilt um die neue Achse
      zeigen();
      continue;
    }
    if (a.art === "wahl") {
      if (a.wert === "basis") {
        zug = false;
        batch(() => {
          vorschauBewegung.value = null;
          drehSektor.value = null;
        });
        const q = await punktWaehlen(k, tr("Drehpunkt"));
        if (q) {
          mitte = q;
          gewaehlt = true;
        }
        neuAnsetzen();
        tipp = null;
        zeigen();
      }
      continue;
    }
    let g = theta;
    if (a.art === "werte") g = a.werte[0];
    else if (a.art === "punkt") {
      if (tipp !== null) g = tipp; // nach dem Tippen übernimmt ein Klick genau den getippten Wert
      else if (!a.punkt.bildschirm) {
        k.ablehnen(tr("Winkel tippen (z. B. 90 oder 90/4) – „b“ wählt den Drehpunkt"));
        continue;
      } else {
        bewegen(a.punkt);
        g = theta;
      }
    } else if (a.art === "fertig") g = tipp ?? theta;
    if (!Number.isFinite(g)) {
      k.ablehnen(tr("Kein gültiger Winkel"));
      continue;
    }
    batch(() => {
      vorschauBewegung.value = null;
      drehSektor.value = null;
    });
    if (Math.abs(g) < 1e-9) return; // nichts gedreht: kein Schritt
    if (!gewaehlt) mitte = huellenMitte(await huelle); // der genaue Drehpunkt (am Ring: bis eben die angezeigte Hülle)
    return drehenUebernehmen(k, ids, achse, g, mitte);
  }
}

// Drehung übernehmen: eine Matrix für alle, „auf dem Boden gehalten“ in derselben, ein Schritt
async function drehenUebernehmen(k: Kontext, ids: readonly string[], achse: Achse, g: number, mitte: Vec3) {
  let m = saeubern(drehung(ACHSE[achse], g, mitte));
  let gehalten = false;
  if (achse !== "z") {
    const vorher = (await weltHuelle(k, ids)).min[2];
    if (Math.abs(vorher) <= BETT_TOL) {
      const nachher = (await weltHuelle(k, ids, m)).min[2];
      if (Math.abs(nachher) > 1e-9) m = saeubern(matMal(verschiebung([0, 0, -nachher]), m));
      gehalten = true;
    }
  }
  const s = await anwendenAuf(k, ids, m);
  const vor = meldung.peek();
  k.uebernehmen(tr`Drehen ${winkelText(achse, g)}`, { szene: s, auswahl: k.zustand().auswahl });
  if (gehalten) {
    const regeln = meldung.peek() !== vor ? meldung.peek()?.text : undefined; // Hinweise der Ebenen-Regeln
    meldung.value = { text: [tr("auf dem Boden gehalten"), regeln].filter(Boolean).join(" · "), art: "info" };
  }
}

// transform.skalieren (S, Würfel) – nur gleichmäßig
async function skalieren(k: Kontext) {
  const p = (k.parameter ?? undefined) as SkalierParameter | undefined;
  const ids = idsFuer(k, p);
  const zahlModus = p?.zahl === true;
  const h = await weltHuelle(k, ids);
  let bezug: Vec3 = [(h.min[0] + h.max[0]) / 2, (h.min[1] + h.max[1]) / 2, h.min[2]]; // Mitte der Unterseite
  const masse: Vec3 = [h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]];
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6; // so zeigt die Leiste die Werte (Gleichheitsregel)
  const gezeigt = [1, r6(masse[0]), r6(masse[1]), r6(masse[2])];
  aufraeumen(k);
  let start: Bild | null = bildOk(p?.start) ? p.start : null;
  let rohVorher = 1;
  let anker: WinkelAnker = { roh: 1, wert: 1 };
  let fein = false, frei = false;
  let f = 1;
  let tipp: number | null = null;
  let zug = !!start && !zahlModus; // wie beim Drehen: bis „b“
  // Faktor aus den Feldern: das erste geänderte zählt – Faktor direkt, ein Maß als neu/alt dieser Achse; null: keins
  // geändert, NaN: das Maß ist 0 (flach)
  const ausFeldern = (w: readonly (number | null | undefined)[]): number | null => {
    const i = w.findIndex((v, j) => v !== null && v !== undefined && Number.isFinite(v) && j < gezeigt.length && Math.abs(v - gezeigt[j]) > 1e-9);
    if (i < 0) return null;
    if (i === 0) return w[0]!;
    return masse[i - 1] > 1e-9 ? w[i]! / masse[i - 1] : NaN;
  };
  const tippWert = (w: readonly (number | null | undefined)[]) => {
    const x = ausFeldern(w);
    return x !== null && Number.isFinite(x) ? x : null;
  };
  const zeigen = () => {
    const x = tipp ?? f;
    batch(() => {
      vorschauBewegung.value = x > 1e-3 && Math.abs(x - 1) > 1e-12 ? { ids, matrix: skalierung(x, bezug) } : null;
      zugAnzeige.value = { text: `×${zahl(x)}${tipp !== null ? "" : zusatzText(fein, frei)}`, fein: tipp === null && fein, frei: tipp === null && frei, getippt: tipp !== null };
    });
  };
  const bewegen = (pt: Punkt) => {
    if (!pt.bildschirm) return;
    const c = bildPunkt(bezug);
    if (!c) return;
    if (!start || Math.hypot(start.x - c.x, start.y - c.y) < NAH_PX) start = pt.bildschirm;
    const d0 = Math.hypot(start.x - c.x, start.y - c.y);
    if (d0 < NAH_PX) return void (start = null);
    const roh = Math.hypot(pt.bildschirm.x - c.x, pt.bildschirm.y - c.y) / d0;
    const pf = !!pt.fein;
    if (pf !== fein) anker = feinAnker1(rohVorher, f);
    fein = pf;
    frei = !!pt.frei;
    rohVorher = roh;
    f = winkelRastern(anker, roh, fein, frei, 0.05, 0.01);
  };
  zeigen();
  for (;;) {
    const frage: Omit<Anforderung, "beantworten"> = {
      hinweis: zahlModus
        ? tr("Skalieren: Faktor (auch 150%) oder ein Maß tippen, Enter übernimmt")
        : tr`Skalieren (gleichmäßig) – Maus vom Bezug weg/hin${zug ? "" : tr(", Klick setzt")} · Faktor oder Maß tippen · b Bezugspunkt · Umschalt fein · Strg frei`,
      punkt: !zahlModus,
      felder: [
        { id: "Faktor", name: tr("Faktor"), einheit: "×", wert: 1 },
        { id: "Breite", name: tr("Breite"), einheit: "mm", wert: gezeigt[1] },
        { id: "Tiefe", name: tr("Tiefe"), einheit: "mm", wert: gezeigt[2] },
        { id: "Höhe", name: tr("Höhe"), einheit: "mm", wert: gezeigt[3] },
      ],
      fertigErlaubt: true,
      ...(!zahlModus && {
        wahl: [{ wert: "basis", name: tr("Bezugspunkt"), taste: "b", hinweis: tr("Einen anderen Bezugspunkt wählen – er bleibt stehen") }] satisfies WahlOption[],
        fang: [],
        zugEbene: { ursprung: bezug, normale: [0, 0, 1] as Vec3, xRichtung: [1, 0, 0] as Vec3 },
        zug,
        fangOhne: [...ids],
      }),
      beiBewegung: (pt) => {
        bewegen(pt);
        zeigen();
      },
      beiEingabe: (w) => {
        tipp = tippWert(w);
        zeigen();
      },
    };
    const a = await k.frage(frage);
    if (a.art === "wahl") {
      if (a.wert === "basis") {
        zug = false;
        vorschauBewegung.value = null;
        const q = await punktWaehlen(k, tr("Bezugspunkt"));
        if (q) bezug = q;
        start = null;
        f = 1;
        rohVorher = 1;
        anker = { roh: 1, wert: 1 };
        tipp = null;
        zeigen();
      }
      continue;
    }
    let x: number | null = f;
    if (a.art === "werte") x = ausFeldern(a.werte) ?? 1;
    else if (a.art === "punkt") {
      if (tipp !== null) x = tipp;
      else if (!a.punkt.bildschirm) {
        k.ablehnen(tr("Faktor tippen (z. B. 2 oder 150%) oder ein Maß (breite=80) – „b“ wählt den Bezugspunkt"));
        continue;
      } else {
        bewegen(a.punkt);
        x = f;
      }
    } else if (a.art === "fertig") x = tipp ?? f;
    if (x !== null && Number.isNaN(x)) {
      k.ablehnen(tr("Dieses Maß ist 0 – Faktor oder ein anderes Maß tippen"));
      continue;
    }
    if (x === null || !Number.isFinite(x) || x <= 1e-3) {
      k.ablehnen(tr("Faktor zu klein"));
      continue;
    }
    vorschauBewegung.value = null;
    if (Math.abs(x - 1) < 1e-12) return; // ×1: kein Schritt
    const s = await anwendenAuf(k, ids, saeubern(skalierung(x, bezug)));
    k.uebernehmen(tr`Skalieren ×${zahl(x)}`, { szene: s, auswahl: k.zustand().auswahl });
    return;
  }
}

let angemeldet = false;
export function transformAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  anordnenAnmelden(); // Spiegeln, Muster
  verbindenAnmelden(); // koerper.vereinen/abziehen/schneiden
  ausfuehrungSetzen("transform.aufBett", aufBett);
  ausfuehrungSetzen(DREHEN_ID, drehen);
  ausfuehrungSetzen(SKALIEREN_ID, skalieren);
}
